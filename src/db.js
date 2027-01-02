import { DatabaseSync } from 'node:sqlite'; import fs from 'node:fs'; import path from 'node:path'; import { guessTags } from './tags.js'; import { titleCase } from './names.js';
export const DATA = process.env.DATA_DIR || path.resolve('data');
for (const d of ['', 'images', 'backups']) fs.mkdirSync(path.join(DATA, d), { recursive: true });
export const db = new DatabaseSync(path.join(DATA, 'homechore.db'));
db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS members(id TEXT PRIMARY KEY, name TEXT NOT NULL, color INTEGER NOT NULL DEFAULT 0, notify TEXT NOT NULL DEFAULT '{}', active INTEGER NOT NULL DEFAULT 1, position INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS stores(id TEXT PRIMARY KEY, name TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS items(id TEXT PRIMARY KEY, name TEXT NOT NULL, key TEXT NOT NULL, amounts TEXT NOT NULL DEFAULT '[]', section TEXT NOT NULL, store_id TEXT NOT NULL REFERENCES stores(id), sources TEXT NOT NULL DEFAULT '[]', added_by TEXT, added_at INTEGER NOT NULL, checked_by TEXT, checked_at INTEGER);
CREATE TABLE IF NOT EXISTS item_memory(key TEXT PRIMARY KEY, section TEXT, store_id TEXT);
CREATE TABLE IF NOT EXISTS pantry(key TEXT PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS chores(id TEXT PRIMARY KEY, title TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '', points INTEGER NOT NULL DEFAULT 1, repeat_type TEXT NOT NULL DEFAULT 'none', repeat_every INTEGER, repeat_days TEXT NOT NULL DEFAULT '[]', mode TEXT NOT NULL DEFAULT 'anyone', rotation TEXT NOT NULL DEFAULT '[]', turn TEXT, next_due TEXT, archived INTEGER NOT NULL DEFAULT 0, deleted INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS completions(id TEXT PRIMARY KEY, chore_id TEXT NOT NULL REFERENCES chores(id), title TEXT NOT NULL, member_id TEXT NOT NULL REFERENCES members(id), done_on TEXT NOT NULL, points INTEGER NOT NULL, logged_by TEXT, logged_at INTEGER NOT NULL, due_before TEXT, turn_before TEXT, edited_by TEXT, edited_at INTEGER, removed_by TEXT, removed_at INTEGER);
CREATE INDEX IF NOT EXISTS comp_day ON completions(done_on);
CREATE TABLE IF NOT EXISTS recipes(id TEXT PRIMARY KEY, title TEXT NOT NULL, source_url TEXT NOT NULL DEFAULT '', source_name TEXT NOT NULL DEFAULT '', image TEXT NOT NULL DEFAULT '', servings INTEGER, prep_min INTEGER, cook_min INTEGER, total_min INTEGER, ingredients TEXT NOT NULL DEFAULT '[]', steps TEXT NOT NULL DEFAULT '[]', notes TEXT NOT NULL DEFAULT '', meal TEXT NOT NULL DEFAULT 'any', favorite INTEGER NOT NULL DEFAULT 0, deleted INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS plan(id TEXT PRIMARY KEY, date TEXT NOT NULL, meal TEXT NOT NULL, recipe_id TEXT REFERENCES recipes(id), title TEXT NOT NULL, servings INTEGER, listed_at INTEGER, skipped INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS plan_day ON plan(date);
CREATE TABLE IF NOT EXISTS push_subs(endpoint TEXT PRIMARY KEY, member_id TEXT NOT NULL, sub TEXT NOT NULL, created_at INTEGER NOT NULL);`);
// Upgrades for databases made by earlier versions. Each runs once.
const addColumn = (t, c, def) => { if (!db.prepare(`PRAGMA table_info(${t})`).all().some(x => x.name === c)) db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${def}`); };
// What the household is reading up on, usually two weeks at a time. The dates of two topics never overlap.
db.exec("CREATE TABLE IF NOT EXISTS topics(id TEXT PRIMARY KEY, title TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '', starts TEXT NOT NULL, ends TEXT NOT NULL)");
addColumn('members', 'photo', "TEXT NOT NULL DEFAULT ''");
addColumn('chores', 'emoji', "TEXT NOT NULL DEFAULT ''");
// For chores done together: one check-off logs an entry for each person, and entries from the same time share a round.
addColumn('chores', 'round', 'INTEGER NOT NULL DEFAULT 0'); addColumn('completions', 'round', 'INTEGER');
addColumn('chores', 'done_before', "TEXT NOT NULL DEFAULT ''"); // last done in the old app, before this one kept history
addColumn('chores', 'example', 'INTEGER NOT NULL DEFAULT 0');
addColumn('plan', 'extra', 'INTEGER NOT NULL DEFAULT 0');
// Freezer reminders: thaw is null to decide from the ingredients, or 0/1 once someone chooses. The other two hold the
// meal's date when the reminder went out or the meat came out, so moving the meal to another day starts over.
addColumn('plan', 'thaw', 'INTEGER'); addColumn('plan', 'thaw_sent', "TEXT NOT NULL DEFAULT ''"); addColumn('plan', 'thaw_out', "TEXT NOT NULL DEFAULT ''");
// Things bought before, so they can be offered again with the right store.
if (!db.prepare('PRAGMA table_info(item_memory)').all().some(x => x.name === 'name')) {
  addColumn('item_memory', 'name', "TEXT NOT NULL DEFAULT ''"); addColumn('item_memory', 'times', 'INTEGER NOT NULL DEFAULT 0'); addColumn('item_memory', 'last_at', 'INTEGER NOT NULL DEFAULT 0');
  db.exec("INSERT INTO item_memory(key,name,last_at) SELECT key,name,added_at FROM items WHERE 1 ON CONFLICT(key) DO UPDATE SET name=excluded.name");
}
// Known prices by item. source is 'you' for ones typed in; a store feed (Kroger is planned) can add its own rows,
// with promo_price counting until promo_until. Your own price wins over a feed, except while a promo is on.
db.exec(`CREATE TABLE IF NOT EXISTS prices(key TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'you', name TEXT NOT NULL, price REAL NOT NULL, q REAL NOT NULL, u TEXT NOT NULL DEFAULT '', promo_price REAL, promo_until TEXT, updated_at INTEGER NOT NULL, PRIMARY KEY(key, source))`);
// The store product each list item was matched to, with its latest price. "picked" means a person chose it.
db.exec("CREATE TABLE IF NOT EXISTS matches(key TEXT PRIMARY KEY, product_id TEXT, picked INTEGER NOT NULL DEFAULT 0, name TEXT NOT NULL DEFAULT '', size TEXT NOT NULL DEFAULT '', aisle TEXT NOT NULL DEFAULT '', weight INTEGER NOT NULL DEFAULT 0, price REAL, sale REAL, checked_at INTEGER NOT NULL)");
// 2.5.0 matches more names and picks small jars for spices, so the app's own earlier choices are made again. Yours stay.
if (!db.prepare("SELECT 1 FROM settings WHERE key='match_rules'").get()) db.exec("DELETE FROM matches WHERE picked=0; INSERT INTO settings VALUES('match_rules','2')");
addColumn('recipes', 'nutrition', "TEXT NOT NULL DEFAULT ''"); // '' means the website hasn't been asked yet
addColumn('recipes', 'stand_in', 'INTEGER NOT NULL DEFAULT 0'); // our own version, until the linked one can be read
addColumn('recipes', 'import_error', "TEXT NOT NULL DEFAULT ''");
// Sides belong to a main dish, so they move with it.
if (!db.prepare('PRAGMA table_info(plan)').all().some(x => x.name === 'main_id')) {
  addColumn('plan', 'main_id', 'TEXT');
  db.exec('UPDATE plan SET main_id=(SELECT m.id FROM plan m WHERE m.date=plan.date AND m.meal=plan.meal AND m.extra=0 ORDER BY m.created_at LIMIT 1) WHERE extra=1');
}
// What each planned meal put on the shopping list, so removing the meal can take it back off.
// An item's amount is what people typed (base) plus what meals need (plan_items).
db.exec(`CREATE TABLE IF NOT EXISTS plan_items(plan_id TEXT NOT NULL REFERENCES plan(id) ON DELETE CASCADE, item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE, title TEXT NOT NULL, amounts TEXT NOT NULL, PRIMARY KEY(plan_id, item_id)); CREATE INDEX IF NOT EXISTS plan_items_item ON plan_items(item_id)`);
addColumn('items', 'manual', 'INTEGER NOT NULL DEFAULT 1');
// An item is optional only while everything asking for it says so. base_optional is for what was added by hand.
addColumn('items', 'optional', 'INTEGER NOT NULL DEFAULT 0'); addColumn('items', 'base_optional', 'INTEGER NOT NULL DEFAULT 0'); addColumn('plan_items', 'optional', 'INTEGER NOT NULL DEFAULT 0');
if (!db.prepare('PRAGMA table_info(items)').all().some(x => x.name === 'base')) {
  addColumn('items', 'base', "TEXT NOT NULL DEFAULT '[]'"); addColumn('items', 'base_sources', "TEXT NOT NULL DEFAULT '[]'");
  db.exec('UPDATE items SET base=amounts, base_sources=sources');
}
if (!db.prepare('PRAGMA table_info(recipes)').all().some(x => x.name === 'tags')) {
  addColumn('recipes', 'tags', "TEXT NOT NULL DEFAULT '[]'");
  const set = db.prepare('UPDATE recipes SET tags=? WHERE id=?');
  for (const r of db.prepare('SELECT id,title FROM recipes').all()) set.run(JSON.stringify(guessTags(r.title)), r.id);
}
const cache = new Map();
const st = sql => { let s = cache.get(sql); if (!s) cache.set(sql, s = db.prepare(sql)); return s; };
export const all = (sql, ...a) => st(sql).all(...a);
export const get = (sql, ...a) => st(sql).get(...a);
export const run = (sql, ...a) => st(sql).run(...a);
export function tx(fn) { db.exec('BEGIN IMMEDIATE'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } }
export const insert = (t, o) => run(`INSERT INTO ${t}(${Object.keys(o)}) VALUES(${Object.keys(o).map(() => '?')})`, ...Object.values(o));
export const update = (t, id, o) => Object.keys(o).length && run(`UPDATE ${t} SET ${Object.keys(o).map(k => k + '=?')} WHERE id=?`, ...Object.values(o), id);
export const setting = (k, d) => { const r = get('SELECT value FROM settings WHERE key=?', k); return r ? JSON.parse(r.value) : d; };
export const setSetting = (k, v) => run('INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', k, JSON.stringify(v));
// "All items" is a list that shows every store's items; things with no particular store live in it.
export function ensureAllItems() {
  if (!get('SELECT id FROM members') || get('SELECT id FROM stores WHERE id=?', setting('all_store', ''))) return;
  const old = get("SELECT id FROM stores WHERE name='Grocery store' ORDER BY position LIMIT 1"), id = old?.id || crypto.randomUUID();
  if (old) run("UPDATE stores SET name='All Items', position=-1 WHERE id=?", id); else insert('stores', { id, name: 'All Items', position: -1 });
  setSetting('all_store', id); if (setting('default_store') === id) setSetting('default_store', null);
}
ensureAllItems();
if (setting('names_cased') !== 1) tx(() => { // tidy names saved before capitals were automatic
  for (const [t, c] of [['items', 'name'], ['recipes', 'title'], ['chores', 'title'], ['completions', 'title'], ['plan', 'title'], ['plan_items', 'title'], ['item_memory', 'name'], ['prices', 'name'], ['stores', 'name'], ['pantry', 'name']])
    for (const r of db.prepare(`SELECT rowid id, ${c} v FROM ${t}`).all()) { const v = titleCase(r.v); if (v !== r.v) db.prepare(`UPDATE ${t} SET ${c}=? WHERE rowid=?`).run(v, r.id); }
  for (const r of db.prepare('SELECT rowid id, sources, base_sources FROM items').all()) db.prepare('UPDATE items SET sources=?, base_sources=? WHERE rowid=?').run(JSON.stringify(JSON.parse(r.sources).map(titleCase)), JSON.stringify(JSON.parse(r.base_sources).map(titleCase)), r.id);
  setSetting('names_cased', 1);
});
export function backup(day) {
  const dir = path.join(DATA, 'backups'), f = path.join(dir, `homechore-${day}.db`);
  fs.rmSync(f, { force: true }); db.prepare('VACUUM INTO ?').run(f);
  for (const old of fs.readdirSync(dir).filter(x => /^homechore-[\d-]+\.db$/.test(x)).sort().slice(0, -14)) fs.rmSync(path.join(dir, old));
  return f;
}
