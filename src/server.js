// One household: its chores, meals, recipes and shopping. main.js runs a copy of this for each household and handles signing in.
// Run on its own (the tests do), it serves a single home with no logins.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { randomUUID as uid, createHash } from 'node:crypto'; import { parentPort } from 'node:worker_threads';
import { Bad, VERSION, SAFE, send, json, readBody, file, appFile } from './http.js';
import { db, DATA, all, get, run, tx, insert, update, setting, setSetting, backup, ensureAllItems } from './db.js';
import { TZ, isDate, addDays, diffDays, today, clock, weekday, maxDate } from './dates.js';
import { nextDue, nextTurn } from './chores.js';
import { parseIngredient, keyOf, addAmounts, fmtAmounts, parseAmounts, sectionFor, SECTIONS } from './food.js';
import { suggest } from './suggest.js'; import { TAGS, isMeal, fits, cleanTags, guessTags } from './tags.js';
import { importRecipe, parseShared, download, imageExt, safeUrl, ImportError } from './importer.js';
import { titleCase } from './names.js';
import { valueOf, cleanNutrition } from './value.js';
import STARTERS, { SNACKS, OLD_SNACKS } from './starter-recipes.js';
import { meats } from './thaw.js';
import * as kroger from './kroger.js';
import { parseWeek } from './week.js';
import PACKS from './chore-pack.js';
import STAND_INS from './stand-ins.js';
import { publicKey, notify, notifyOthers, listChanged } from './push.js';

const J = JSON.parse, S = JSON.stringify;
const need = (v, m) => { if (!v) throw new Bad(m); return v; };
const text = (v, max = 200) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const long = (v, max = 5000) => String(v ?? '').trim().slice(0, max);
const int = (v, lo, hi, d = null) => { const n = Math.round(Number(v)); return v === '' || v == null || !Number.isFinite(n) ? d : Math.min(hi, Math.max(lo, n)); };
const day = (v, m = 'Pick a valid date.') => { if (!isDate(v)) throw new Bad(m); return v; };
const row = (t, id, m) => { const r = typeof id === 'string' && get(`SELECT * FROM ${t} WHERE id=?`, id); if (!r) throw new Bad(m || 'That no longer exists. It may have been deleted on the other phone.', 404); return r; };
const member = id => row('members', id, 'Pick a person.');
const has = (o, k) => Object.hasOwn(o, k);

/* ---------- live updates ---------- */
const streams = new Set();
let priceSoon; const changed = () => { clearTimeout(priceSoon); priceSoon = setTimeout(() => refreshPrices(), 1500); priceSoon.unref(); for (const r of streams) r.write('event: change\ndata: 1\n\n'); };
setInterval(() => { for (const r of streams) r.write(': keep-alive\n\n'); }, 25000).unref();

/* ---------- shaping rows for the phone ---------- */
const chore = c => ({ ...c, repeat_days: J(c.repeat_days), rotation: J(c.rotation), archived: !!c.archived });
const item = i => ({ ...i, optional: !!i.optional, amounts: J(i.amounts), sources: J(i.sources), amount_text: fmtAmounts(J(i.amounts)), ...pricesFor(i) });
const settings = () => ({ remind_at: setting('remind_at', '09:00'), evening_at: setting('evening_at', '19:30'), thaw_at: setting('thaw_at', '06:15'), thaw_lead: setting('thaw_lead', 0), min_gap: setting('min_gap', 7), week_start: setting('week_start', 1), default_store: setting('default_store', null), house_photo: setting('house_photo', ''), auto_list: setting('auto_list', true), w_cost: setting('w_cost', 1), w_health: setting('w_health', 1), all_store: setting('all_store') });
const activeMembers = () => all('SELECT * FROM members WHERE active=1 ORDER BY position');

/* ---------- what recipes cost and how healthy they are ---------- */
function priceBook(t = today()) {
  const book = new Map();
  for (const p of all("SELECT * FROM prices ORDER BY source='you'")) { // yours last, so it wins
    const promo = p.promo_price != null && (!p.promo_until || p.promo_until >= t), had = book.get(p.key), price = promo ? p.promo_price : p.price;
    if (had?.promo && !promo) continue; book.set(p.key, { price, q: p.q, u: p.u, promo, source: p.source });
  }
  return book;
}
const valueCache = new Map(); let bookKey = '';
function values() { // only recalculated for recipes or prices that changed
  const book = priceBook(), k = S([...book]); if (k !== bookKey) { valueCache.clear(); bookKey = k; }
  const out = new Map();
  for (const r of all("SELECT id,ingredients,servings,nutrition FROM recipes WHERE deleted=0 AND ingredients<>'[]'")) {
    const sig = r.ingredients + r.servings + r.nutrition; let c = valueCache.get(r.id);
    if (c?.sig !== sig) valueCache.set(r.id, c = { sig, v: valueOf({ ingredients: J(r.ingredients), servings: r.servings, nutrition: r.nutrition ? J(r.nutrition) : {} }, book) });
    if (c.v) out.set(r.id, c.v);
  }
  return out;
}
function mealHistory(t = today()) {
  const had = new Map(), planned = new Map();
  for (const p of all('SELECT recipe_id,date FROM plan WHERE recipe_id IS NOT NULL AND skipped=0 ORDER BY date')) {
    const m = p.date <= t ? had : planned; if (!m.has(p.recipe_id)) m.set(p.recipe_id, []); m.get(p.recipe_id).push(p.date);
  }
  return { had, planned };
}
function state() {
  const t = today(), { had, planned } = mealHistory(t), worth = values();
  return {
    version: VERSION, today: t, sections: SECTIONS, tags: TAGS, push_key: publicKey, settings: settings(),
    members: all('SELECT * FROM members ORDER BY position').map(m => ({ ...m, active: !!m.active, notify: { due: true, evening: true, done: true, list: true, thaw: true, ...J(m.notify) } })),
    stores: all('SELECT * FROM stores ORDER BY position'), topics: all('SELECT * FROM topics ORDER BY starts DESC LIMIT 60'),
    items: all('SELECT * FROM items ORDER BY added_at').map(item),
    prices: all("SELECT key,price,q,u FROM prices WHERE source='you'"), drive: driveCopy(), kroger: (k => k ? { store: k.loc || null, store_id: k.store_id || null, error: k.error || '' } : null)(link()), kroger_ready: !!lent,
    known: all("SELECT name,key,store_id,times FROM item_memory WHERE name<>'' ORDER BY times DESC, last_at DESC LIMIT 400"),
    pantry: all('SELECT name FROM pantry ORDER BY name COLLATE NOCASE').map(p => p.name),
    chores: all('SELECT * FROM chores WHERE deleted=0 AND archived=0 ORDER BY next_due, title COLLATE NOCASE').map(listed),
    done_today: doneOn(t), tz: TZ,
    recipes: all(`SELECT id,title,image,source_name,total_min,prep_min,cook_min,servings,meal,favorite,tags,stand_in,(ingredients='[]') empty,(ingredients='[]' AND source_url<>'') bare FROM recipes WHERE deleted=0 ORDER BY title COLLATE NOCASE`).map(r => ({ ...r, tags: J(r.tags), ...(worth.has(r.id) ? (({ per, rough, health }) => ({ per, rough, health: health?.label || null }))(worth.get(r.id)) : {}), stand_in: !!r.stand_in, bare: !!r.bare, empty: !!r.empty, ...(r.empty && !r.bare && r.tags.includes('"snack"') ? { store_id: guess(keyOf(r.title), r.title).store_id } : {}), favorite: !!r.favorite, last_had: had.get(r.id)?.at(-1) || null, times: new Set(had.get(r.id)).size, next_planned: planned.get(r.id)?.[0] || null })),
    chore_pack: (l => l.length ? { count: l.length, who: setting('chore_people', null), ...Object.fromEntries(['A', 'B'].map(p => [p.toLowerCase(), [...new Set(l.filter(c => c[7] === p).map(c => c[0].replace(/^\{.\} /, '')))]])) } : null)(packLeft()),
    importing: job.done < job.total ? { done: job.done, total: job.total } : null,
    plan: all('SELECT plan.*, EXISTS(SELECT 1 FROM plan_items WHERE plan_id=plan.id) linked FROM plan WHERE date>=? ORDER BY date, created_at', addDays(t, -60)).map(p => ({ ...p, skipped: !!p.skipped, extra: !!p.extra, linked: !!p.linked, ...(p.date >= t && p.meal !== 'snack' ? { meats: thawFor(p), thaw_out: p.thaw_out === p.date } : {}) }))
  };
}
function scores() {
  const t = today(), start = addDays(t, -((weekday(t) - setting('week_start', 1) + 7) % 7));
  const since = d => Object.fromEntries(all('SELECT member_id, SUM(points) points, COUNT(*) count FROM completions WHERE removed_at IS NULL AND done_on>=? GROUP BY member_id', d).map(r => [r.member_id, { points: r.points, count: r.count }]));
  return { week: since(start), month: since(t.slice(0, 8) + '01'), all: since('0000-00-00') };
}

// Written by backup-drive.sh, which runs on the server itself and copies everything to a separate drive.
function driveCopy() { try { const d = JSON.parse(fs.readFileSync(path.join(process.env.ROOT_DATA || DATA, 'backup-drive.json'), 'utf8')); return { ok: !!d.ok, message: String(d.message || ''), saved_at: d.saved_at || null, stale: !process.env.NEW_HOME && (!d.saved_at || Date.now() - d.saved_at > 3 * 864e5) }; } catch { return null; } }

/* ---------- store prices ---------- */
const KEEP = 48 * 3600e3; // older prices aren't shown
// The first home's key also works for the others, which only pick a store. It's never saved in their data.
let lent = null; const shareKey = () => { if (!process.env.NEW_HOME) { const k = setting('kroger', null); parentPort?.postMessage({ kroger: k?.id ? { id: k.id, secret: k.secret } : null }); } };
const link = () => { const k = setting('kroger', null); return !k || k.id ? k : lent ? { ...k, ...lent, lent: true } : null; };
const saveLink = k => { if (k?.lent) { const { id, secret, lent: _, ...own } = k; k = own; } setSetting('kroger', k); shareKey(); };
const shelfOf = (key, amounts) => {
  const m = link()?.loc && get('SELECT * FROM matches WHERE key=?', key); if (!m || m.checked_at <= Date.now() - KEEP) return {}; if (!m.price) return { shelf: { none: true } };
  const now = m.sale || m.price, piece = /\b(clove|leaf|sprig|stalk|slice|zest)$/.test(key) && !amounts[0]?.u, n = piece ? 1 : kroger.packs(amounts, kroger.sizeOf(m.size), m.weight); // "2 garlic cloves" is part of one head
  return { shelf: { price: now, was: m.sale ? m.price : null, name: m.name, size: m.size, aisle: m.aisle, cost: Math.round(now * n * 100) / 100, packs: n } };
};
const pricesFor = i => shelfOf(i.key, J(i.amounts));
const saveMatch = (key, p, picked = 0) => run('INSERT OR REPLACE INTO matches(key,product_id,picked,name,size,aisle,weight,price,sale,checked_at) VALUES(?,?,?,?,?,?,?,?,?,?)', key, p?.id || null, picked ? 1 : 0, p?.name || '', p?.size || '', p?.aisle || '', p?.weight ? 1 : 0, p?.price || null, p?.sale || null, Date.now());
// false means the store was disconnected or changed meanwhile, so nothing was saved.
async function priceItem(k, { key, name, section, amounts }) {
  const old = get('SELECT * FROM matches WHERE key=?', key); let p = old?.product_id ? await kroger.product(k, k.loc.id, old.product_id) : null;
  if (!p?.price && !old?.picked) p = await kroger.find(k, k.loc.id, { name, section, amounts });
  if (S(link()) !== S(k)) return false; const now = get('SELECT * FROM matches WHERE key=?', key); if (now?.picked && now.product_id !== old?.product_id) return true; // someone picked one meanwhile
  saveMatch(key, p || (old?.picked ? { id: old.product_id, name: old.name, size: old.size } : null), old?.picked); return true;
}
// What buying a whole recipe's ingredients would ring up as: full packages, leaving out the staples you always have.
async function checkout(recipe_id, servings) {
  const k = link(); if (!k?.loc) throw new Bad('Pick your store first.'); const every = gather([{ recipe_id, servings }]), need = every.filter(l => !l.pantry), todo = need.filter(l => !shelfOf(l.key, l.amounts).shelf);
  await krogerCall(() => Promise.all([0, 1, 2, 3].map(async () => { for (let l; (l = todo.shift());) if (!await priceItem(k, l)) return; })));
  const lines = need.map(l => ({ key: l.key, name: l.name, amount_text: l.amount_text, ...shelfOf(l.key, l.amounts) })), priced = lines.filter(l => l.shelf?.price);
  return { lines, total: Math.round(priced.reduce((t, l) => t + l.shelf.cost, 0) * 100) / 100, priced: priced.length, have: every.filter(l => l.pantry).map(l => l.name) };
}
let pricing = false, waitUntil = 0;
// Looks up anything on the list that's new or hasn't been checked in most of a day, one at a time.
async function refreshPrices() {
  const k = link(); if (pricing || !k?.loc || k.error || Date.now() < waitUntil) return; pricing = true; let news = false;
  try {
    for (const i of all('SELECT i.key, i.name, i.section, i.amounts FROM items i LEFT JOIN matches m ON m.key=i.key WHERE i.checked_at IS NULL AND (m.key IS NULL OR m.checked_at<?) GROUP BY i.key LIMIT 300', Date.now() - 20 * 3600e3)) {
      if (!await priceItem(k, { ...i, amounts: J(i.amounts) })) return; news = true; await new Promise(r => setTimeout(r, Number(process.env.KROGER_GAP_MS || 250)).unref());
    }
  } catch (e) { if (e.kind === 'auth') saveLink({ ...k, error: e.message }); else waitUntil = Date.now() + 15 * 60e3; news = true; console.error('Store prices:', e.message); }
  finally { pricing = false; if (news) changed(); }
}
const krogerCall = async fn => { try { return await fn(); } catch (e) { if (e instanceof kroger.KrogerError) throw new Bad(e.message, 422); throw e; } };

/* ---------- shopping ---------- */
const allStore = () => setting('all_store');
const defaultStore = () => { const d = setting('default_store'); return (d && get('SELECT id FROM stores WHERE id=?', d)?.id) || allStore(); };
function guess(key, name) {
  const m = get('SELECT * FROM item_memory WHERE key=?', key);
  return { section: m?.section || sectionFor(name), store_id: (m?.store_id && get('SELECT id FROM stores WHERE id=?', m.store_id)?.id) || defaultStore() };
}
const learn = (key, section, store) => run('INSERT INTO item_memory(key,section,store_id) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET section=COALESCE(excluded.section,section), store_id=COALESCE(excluded.store_id,store_id)', key, section, store);
// Work out an item's amount again from what was typed plus what planned meals need.
function recount(id) {
  const i = get('SELECT * FROM items WHERE id=?', id); if (!i || i.checked_at) return; // already bought: leave it be
  const parts = all('SELECT * FROM plan_items WHERE item_id=? ORDER BY rowid', id);
  if (!i.manual && !parts.length) return run('DELETE FROM items WHERE id=?', id);
  update('items', id, { amounts: S(parts.reduce((t, p) => addAmounts(t, J(p.amounts)), J(i.base))), sources: S([...new Set([...J(i.base_sources), ...parts.map(p => p.title)])]), optional: (!i.manual || i.base_optional) && parts.every(p => p.optional) ? 1 : 0 });
}
function addItem({ id, name, amounts = [], section, store_id, sources = [], actor, plan, optional = false }) {
  if (id && get('SELECT id FROM items WHERE id=?', id)) return id; // a retry from a phone that lost signal
  const key = keyOf(name), g = guess(key, name), chosen = store_id && store_id !== allStore() ? row('stores', store_id).id : null, store = chosen || g.store_id;
  // One line per item. A specific store wins over "any store".
  const open = chosen ? get('SELECT * FROM items WHERE key=? AND checked_at IS NULL AND store_id IN (?,?) ORDER BY store_id=? DESC', key, chosen, allStore(), chosen) : get('SELECT * FROM items WHERE key=? AND checked_at IS NULL ORDER BY store_id=? DESC', key, store);
  if (open) { id = open.id; if (open.store_id !== store && open.store_id === allStore()) update('items', id, { store_id: store }); }
  else { id ||= uid(); insert('items', { id, name, key, section: SECTIONS.includes(section) ? section : g.section, store_id: store, added_by: actor || null, added_at: Date.now(), manual: plan ? 0 : 1, base_optional: !plan && optional ? 1 : 0 }); }
  if (plan) {
    const had = get('SELECT amounts, optional FROM plan_items WHERE plan_id=? AND item_id=?', plan.id, id);
    run('INSERT OR REPLACE INTO plan_items(plan_id,item_id,title,amounts,optional) VALUES(?,?,?,?,?)', plan.id, id, plan.title, S(addAmounts(had ? J(had.amounts) : [], amounts)), optional && (!had || had.optional) ? 1 : 0);
  } else { const i = get('SELECT base,base_sources,manual,base_optional FROM items WHERE id=?', id); update('items', id, { manual: 1, base_optional: optional && (!i.manual || i.base_optional) ? 1 : 0, base: S(addAmounts(J(i.base), amounts)), base_sources: S([...new Set([...J(i.base_sources), ...sources])]) }); }
  recount(id); if (!plan) remember(key, name);
  if (chosen && chosen !== g.store_id) learn(key, null, chosen);
  return id;
}
// Every item typed in or bought is remembered by name; buying it counts toward "buy again".
const remember = (key, name, bought = 0) => run('INSERT INTO item_memory(key,name,times,last_at) VALUES(?,?,?,?) ON CONFLICT(key) DO UPDATE SET name=excluded.name, times=MAX(0,times+?), last_at=excluded.last_at', key, name, Math.max(0, bought), Date.now(), bought);
const upFirst = titleCase;
// Planning a meal shops for it, except for pantry staples.
function listMeal(p, actor) {
  // Snacks always go on the list, even with automatic shopping for meals turned off.
  if (p.date < today() || (p.meal !== 'snack' && !setting('auto_list', true))) return 0;
  const every = p.recipe_id ? gather([p]) : [], need = every.filter(l => !l.pantry);
  if (!need.length) { // nothing to buy by ingredient: a snack goes on by name, but "Eating out" for dinner doesn't
    if (p.meal !== 'snack') { if (every.length) update('plan', p.id, { listed_at: Date.now() }); return 0; }
    const i = parseIngredient(p.title); addItem({ name: upFirst(i.name), amounts: i.q == null ? [] : [{ q: i.q, u: i.u }], actor, plan: { ...p, title: 'Snacks' } });
    listChanged(actor, i.name, 'added'); update('plan', p.id, { listed_at: Date.now() }); return 1;
  }
  for (const l of need) { addItem({ name: upFirst(l.name), amounts: l.amounts, section: l.section, actor, plan: p, optional: l.optional }); listChanged(actor, l.name, 'added'); }
  update('plan', p.id, { listed_at: Date.now() }); return need.length;
}
function removeMeal(id) {
  const ids = all('SELECT item_id FROM plan_items WHERE plan_id=?', id).map(r => r.item_id);
  run('UPDATE plan SET main_id=NULL WHERE main_id=?', id); run('DELETE FROM plan WHERE id=?', id); ids.forEach(recount); return ids.length;
}

/* ---------- chores ---------- */
// A starter set to try the app with. Editing one keeps it; the rest can be cleared together.
function addExamples() {
  const t = today();
  const list = [['Dishes', '🍽️', 1, 'days', 1, 0], ['Water the plants', '🪴', 1, 'days', 3, 0], ['Take out the trash', '🗑️', 2, 'days', 7, 0], ['Vacuum the living room', '🧹', 3, 'days', 7, -1], ['Laundry', '🧺', 3, 'days', 4, 1], ['Clean the bathroom', '🛁', 5, 'days', 14, 2], ['Hang the picture frame', '🖼️', 4, 'none', null, null]];
  tx(() => list.forEach(([title, emoji, points, repeat_type, repeat_every, due]) => insert('chores', { id: uid(), title: titleCase(title), emoji, points, repeat_type, repeat_every, mode: 'anyone', rotation: '[]', turn: null, next_due: due == null ? null : addDays(t, due), example: 1, created_at: Date.now() })));
}
// Every home gets lists for these to begin with. Ones it already has are left alone, and ones it removes stay removed.
function commonStores() {
  if (process.env.COMMON_STORES === '0' || !activeMembers().length || setting('common_stores')) return;
  const plain = s => s.toLowerCase().replace(/[^a-z]/g, ''), have = all('SELECT name FROM stores').map(s => plain(s.name)), n = get('SELECT COALESCE(MAX(position),0) n FROM stores').n;
  tx(() => { ['Smith’s', 'Costco', 'Amazon'].forEach((name, i) => { if (!have.some(h => h.startsWith(plain(name)))) insert('stores', { id: uid(), name, position: n + 1 + i }); }); setSetting('common_stores', 1); });
}
function firstExamples() { if (activeMembers().length && !setting('examples_offered')) { setSetting('examples_offered', true); if (!get('SELECT id FROM chores')) addExamples(); } }
function choreFields(b, old) {
  const o = {};
  if (!old || has(b, 'title')) o.title = titleCase(need(text(b.title, 100), 'Give the chore a name.'));
  if (has(b, 'notes')) o.notes = long(b.notes, 1000);
  if (has(b, 'emoji')) o.emoji = text(b.emoji, 16);
  if (old?.example) o.example = 0;
  if (has(b, 'points')) o.points = int(b.points, 0, 100, 1);
  if (has(b, 'repeat_type')) o.repeat_type = ['none', 'asneeded', 'days', 'weekdays', 'weeks', 'months', 'monthly'].includes(b.repeat_type) ? b.repeat_type : 'none';
  const type = o.repeat_type ?? old?.repeat_type;
  if (has(b, 'repeat_every')) o.repeat_every = int(b.repeat_every, 1, { monthly: 31, weeks: 52, months: 36 }[type] || 365);
  if (has(b, 'repeat_days')) o.repeat_days = S([...new Set(b.repeat_days)].map(Number).filter(d => d >= 0 && d < 7).sort());
  if (['weekdays', 'weeks'].includes(type) && !J(o.repeat_days ?? old?.repeat_days ?? '[]').length) throw new Bad('Pick at least one day of the week.');
  if (has(b, 'mode')) o.mode = ['rotate', 'fixed', 'each'].includes(b.mode) ? b.mode : 'anyone'; // anyone: whoever gets there first. each: done together, so one check-off counts for everyone in it.
  if (has(b, 'rotation')) o.rotation = S([...new Set(b.rotation)].filter(id => get('SELECT id FROM members WHERE id=? AND active=1', id)));
  if ((o.mode ?? old?.mode) === 'fixed') { const who = b.turn ?? old?.turn; if (!get('SELECT id FROM members WHERE id=? AND active=1', String(who || ''))) throw new Bad('Pick who does it.'); o.turn = who; }
  else if ((o.mode ?? old?.mode) === 'rotate') {
    const r = J(o.rotation ?? old?.rotation ?? '[]');
    if (r.length < 2) throw new Bad('Taking turns needs at least two people.');
    const turn = b.turn ?? old?.turn; o.turn = r.includes(turn) ? turn : r[0];
  } else if ((o.mode ?? old?.mode) === 'each') {
    o.turn = null; if (!J(o.rotation ?? old?.rotation ?? '[]').length) o.rotation = S(activeMembers().map(m => m.id));
    if (J(o.rotation ?? old.rotation).length < 2) throw new Bad('That needs at least two people.'); if (old && old.mode !== 'each') o.round = old.round + 1; // entries from before stay on their own
  } else o.turn = null;
  if (has(b, 'next_due')) o.next_due = b.next_due ? day(b.next_due) : null;
  if (type === 'asneeded') o.next_due = null; // always there, never due
  else if (type !== 'none' && !(o.next_due ?? old?.next_due)) o.next_due = today();
  return o;
}
const listed = c => ({ ...chore(c), last_done: latest(c.id)?.done_on || c.done_before || null });
const doneOn = d => all('SELECT id,chore_id,title,member_id,points FROM completions WHERE done_on=? AND removed_at IS NULL ORDER BY logged_at, rowid', d);
const latest = id => get('SELECT * FROM completions WHERE chore_id=? AND removed_at IS NULL ORDER BY done_on DESC, logged_at DESC, rowid DESC LIMIT 1', id);
const afterDone = (c, memberId, doneOn, dueBefore, turnBefore) => ({ next_due: nextDue(c, doneOn, dueBefore), turn: nextTurn(c, memberId, turnBefore), archived: c.repeat_type === 'none' ? 1 : 0 });
// A phone that was offline sends its check-offs later, with the time of the tap (at) and the due date it was showing (due).
// It's the same check-off if someone else had already finished the chore by then, so it isn't counted twice.
const beaten = (c, b, on) => !!b.offline && isDate(b.due) && c.next_due !== b.due && c.next_due > on && !!get('SELECT 1 FROM completions WHERE chore_id=? AND removed_at IS NULL AND due_before>=? AND done_on<=?', c.id, b.due, on);
const tapped = at => Number.isFinite(at) && at > 0 && at < Date.now() ? today(new Date(at)) : today();
function complete(id, b, actor) {
  const mine = /^[\w-]{8,64}$/.test(b.id || '') ? b.id : uid(), result = () => { const now = row('chores', id); return { id: mine, chore: now.archived ? null : listed(now), done: doneOn(today()).filter(d => d.chore_id === id) }; };
  if (get('SELECT 1 FROM completions WHERE id=?', mine)) return result(); // sent twice because the first answer got lost
  const c = chore(row('chores', id)); if (c.deleted) throw new Bad('That chore was deleted.', 404);
  const who = member(b.member_id || actor), on = b.done_on ? day(b.done_on) : tapped(b.at);
  if (on > today()) throw new Bad("You can't log a chore for a future day.");
  if (c.archived) throw new Bad('That chore is already done.', 409);
  if (beaten(c, b, on)) return result();
  const last = latest(id), cid = mine, us = c.mode === 'each' ? [who.id, ...c.rotation.filter(m => m !== who.id)].filter(m => c.rotation.includes(m)) : [who.id];
  tx(() => {
    us.forEach((m, n) => insert('completions', { id: n ? uid() : cid, chore_id: id, title: c.title, member_id: m, done_on: on, points: c.points, logged_by: actor || who.id, logged_at: Date.now(), due_before: c.next_due, turn_before: c.turn, round: c.mode === 'each' ? c.round : null }));
    if (!last || on >= last.done_on) update('chores', id, afterDone(c, who.id, on, c.next_due, c.turn));
    if (c.mode === 'each') update('chores', id, { round: c.round + 1 });
  });
  notifyOthers(actor || who.id, 'done', { title: 'Chore done', body: us.length > 1 ? `“${c.title}” is done, counted for ${us.length === 2 ? 'both of you' : 'everyone on it'}` : who.id === (actor || who.id) ? `${who.name} finished “${c.title}”` : `“${c.title}” was logged for ${who.name}`, url: '/#chores', tag: 'done-' + cid });
  return result();
}

/* ---------- recipes ---------- */
const lines = v => (Array.isArray(v) ? v : String(v ?? '').split('\n')).map(s => text(s, 1000)).filter(Boolean).slice(0, 200);
function recipeFields(b, old) {
  const o = {};
  if (!old || has(b, 'title')) o.title = titleCase(need(text(b.title, 200), 'Give the recipe a name.'));
  if (has(b, 'source_url')) { try { o.source_url = b.source_url ? safeUrl(b.source_url).href : ''; } catch { throw new Bad('The recipe link should start with https://'); } }
  if (has(b, 'source_name')) o.source_name = text(b.source_name, 100);
  if (o.source_url && !o.source_name && !old?.source_name) o.source_name = new URL(o.source_url).hostname.replace(/^www\./, '');
  for (const [k, hi] of [['servings', 99], ['prep_min', 9999], ['cook_min', 9999], ['total_min', 9999]]) if (has(b, k)) o[k] = int(b[k], 1, hi);
  if (has(b, 'ingredients')) { o.ingredients = S(lines(b.ingredients)); if (old && old.ingredients !== o.ingredients && old.ingredients !== '[]') o.nutrition = '{}'; } // the website's numbers no longer describe it
  if (has(b, 'nutrition')) o.nutrition = S(cleanNutrition(b.nutrition));
  if (has(b, 'steps')) o.steps = S(lines(b.steps));
  if (has(b, 'notes')) o.notes = long(b.notes);
  if (has(b, 'meal')) o.meal = ['lunch', 'dinner', 'any'].includes(b.meal) ? b.meal : 'any';
  if (has(b, 'tags')) o.tags = S(cleanTags(b.tags)); else if (!old) o.tags = S(guessTags(o.title));
  if (o.ingredients && o.ingredients !== '[]' && o.ingredients !== old?.ingredients) { o.import_error = ''; }
  // Written by AI stays marked through edits, until the original replaces it or someone cooks it and says it's good.
  if (old?.stand_in && (b.from_page || b.tested)) { o.stand_in = 0; o.import_error = ''; }
  if (has(b, 'favorite')) o.favorite = b.favorite ? 1 : 0;
  return o;
}
function storeImage(buf) {
  const ext = imageExt(buf); if (!ext) return '';
  const name = createHash('sha256').update(buf).digest('hex').slice(0, 24) + '.' + ext;
  fs.writeFileSync(path.join(DATA, 'images', name), buf); return name;
}
async function imageFrom(b) {
  if (b.image_data) { const m = /^data:image\/\w+;base64,([\s\S]+)$/.exec(b.image_data); const n = m && storeImage(Buffer.from(m[1], 'base64')); if (!n) throw new Bad("That photo couldn't be read. Try another one."); return n; }
  if (b.image_url) try { return storeImage((await download(b.image_url, { max: 8e6, accept: 'image/webp,image/jpeg,image/png' })).body); } catch (e) { console.warn('Recipe photo skipped:', e.message); }
  return '';
}
const sameUrl = u => { const x = new URL(u); return (x.hostname.replace(/^www\./, '') + x.pathname.replace(/\/+$/, '')).toLowerCase(); };
const recipe = id => { const r = row('recipes', id); const { had, planned } = mealHistory(); return { ...r, favorite: !!r.favorite, tags: J(r.tags), ingredients: J(r.ingredients), steps: J(r.steps), nutrition: undefined, value: values().get(id) || null, had: [...new Set(had.get(id) || [])].reverse(), planned: planned.get(id) || [] }; };

/* ---------- importing many at once, in the background ---------- */
const job = { done: 0, total: 0, queue: [], working: 0 };
const fromLink = u => { const w = decodeURIComponent(new URL(u).pathname).split('/').filter(x => /[a-z]{3}/i.test(x)).at(-1) || new URL(u).hostname; return upFirst(w.replace(/\.\w+$/, '').replace(/[-_]+/g, ' ').replace(/ recipe$/i, '').trim()); };
// Reads a pasted notes list: a name on one line, its link (or links) underneath.
function readList(raw) {
  const out = []; let label = '', used = 0;
  for (const line of String(raw || '').split('\n').map(l => l.trim()).filter(Boolean)) {
    const links = line.match(/https?:\/\/[^\s<>)\]]+/g), words = text(line.replace(/https?:\/\/\S+/g, '').replace(/^[-*•\d.\s]+(?=[A-Za-z])/, '').replace(/[-:–([\])]+$/, ''), 120);
    if (words) { label = words; used = 0; }
    for (const url of links || []) { let u; try { u = safeUrl(url).href; } catch { continue; } if (out.some(x => sameUrl(x.url) === sameUrl(u))) continue; out.push({ title: label ? (used++ ? `${label} (${new URL(u).hostname.replace(/^www\./, '')})` : label) : '', url: u }); }
    if (links && !words && !label) used = 0;
  }
  return out.slice(0, 80);
}
async function importOne({ id, title, tags, url }) {
  let r = null, why = ''; try { r = await importRecipe(url); if (!r.found) why = 'No recipe was found on that page.'; } catch (e) { why = e instanceof ImportError ? e.message : 'That page couldn’t be read.'; }
  if (why) console.warn(`Recipe not imported (${url}): ${why}`);
  const image = r?.image_url ? await imageFrom({ image_url: r.image_url }) : '';
  if (id) { // another try at one that only had its link
    const old = get('SELECT * FROM recipes WHERE id=? AND deleted=0', id); if (!old || (old.ingredients !== '[]' && !old.stand_in)) return; if (!r?.found) return void run('UPDATE recipes SET import_error=? WHERE id=?', why, id);
    const o = recipeFields({ ingredients: r.ingredients, nutrition: r.nutrition || {}, from_page: true }, old); if (old.steps === '[]' || old.stand_in) o.steps = S(lines(r.steps)); if (!old.image && image) o.image = image;
    for (const k of ['servings', 'prep_min', 'cook_min', 'total_min']) if ((!old[k] || old.stand_in) && r[k]) o[k] = int(r[k], 1, 9999); return update('recipes', id, o);
  }
  const name = title || r?.title || fromLink(url), o = recipeFields({ ...(r || {}), title: name, source_url: url, tags: tags || r?.tags || guessTags(name) }); insert('recipes', { id: uid(), created_at: Date.now(), ...o, image, import_error: why });
}
function enqueue(list) {
  if (job.done >= job.total) job.done = job.total = 0;
  job.queue.push(...list); job.total += list.length;
  while (job.working < 2 && job.queue.length) { job.working++; (async () => { while (job.queue.length) { try { await importOne(job.queue.shift()); } catch (e) { console.error(e); } job.done++; changed(); } job.working--; if (!job.working) { if (starting) { starting = false; setSetting('starters_loaded', true); } useStandIns(); } })(); }
}
// Recipes imported before health ratings existed: ask each website once, slowly, for its nutrition facts.
async function fillNutrition() {
  if (process.env.STARTER_RECIPES === '0') return;
  for (const { id, source_url } of all("SELECT id,source_url FROM recipes WHERE deleted=0 AND nutrition='' AND stand_in=0 AND source_url<>'' AND ingredients<>'[]'")) {
    let n = {}; try { n = (await importRecipe(source_url)).nutrition || {}; } catch { /* the estimate from ingredients still works */ }
    run("UPDATE recipes SET nutrition=? WHERE id=? AND nutrition=''", S(n), id); changed(); await new Promise(r => setTimeout(r, 3000).unref());
  }
}
// Links on the notes list that couldn't be read get HomeChore's own version, clearly marked as one.
function useStandIns() {
  if (job.working || process.env.STARTER_RECIPES === '0') return; let n = 0;
  for (const r of all("SELECT id,source_url FROM recipes WHERE deleted=0 AND ingredients='[]' AND source_url<>''")) {
    const s = STAND_INS[STARTERS.find(x => sameUrl(x[2]) === sameUrl(r.source_url))?.[0]]; if (!s) continue; const [servings, prep_min, total_min, ing, steps] = s;
    update('recipes', r.id, { servings, prep_min, total_min, ingredients: S(ing), steps: S(steps), nutrition: '{}', stand_in: 1 }); n++;
  }
  if (n) changed();
}
let starting = false;
// Safe to run again if the server restarts halfway: links already in the library, or deleted from it, are skipped.
function loadStarters() {
  if (process.env.NEW_HOME || process.env.STARTER_RECIPES === '0' || !activeMembers().length) return;
  if (setting('starter_snacks') !== 2) tx(() => {
    if (setting('starter_snacks')) for (const t of OLD_SNACKS) run("DELETE FROM recipes WHERE title=? AND source_url='' AND favorite=0 AND tags='[\"snack\"]' AND id NOT IN (SELECT recipe_id FROM plan WHERE recipe_id IS NOT NULL)", t);
    setSetting('starter_snacks', 2); for (const r of SNACKS) if (!get('SELECT id FROM recipes WHERE title=? COLLATE NOCASE', r.title)) insert('recipes', { id: uid(), created_at: Date.now(), ...recipeFields({ ...r, tags: ['snack'] }), stand_in: r.ingredients ? 1 : 0 }); });
  if (starting || setting('starters_loaded')) return;
  const have = new Set(all("SELECT source_url FROM recipes WHERE source_url<>''").map(r => sameUrl(r.source_url))), list = STARTERS.filter(([, , u]) => !have.has(sameUrl(u))).map(([title, tags, url]) => ({ title, tags, url }));
  if (!list.length) return setSetting('starters_loaded', true); starting = true; enqueue(list);
}

/* ---------- meals ---------- */
// What a planned meal needs from the freezer. Someone's own choice for that meal comes first.
function thawFor(p) {
  if (p.thaw === 0) return [];
  const found = meats(p.recipe_id ? J(get('SELECT ingredients FROM recipes WHERE id=?', p.recipe_id)?.ingredients || '[]') : [], p.title);
  return found.length || !p.thaw ? found : ['meat'];
}
// Goes out at the chosen time. A meal planned later than that is caught within minutes, while there's still time to thaw.
function thawReminders(t, now, at) {
  const lead = setting('thaw_lead', 0), clockIn = s => +s.slice(0, 2) * 60 + +s.slice(3); if (at < clockIn(setting('thaw_at', '06:15'))) return;
  const need = all("SELECT * FROM plan WHERE date BETWEEN ? AND ? AND meal IN ('lunch','dinner') AND skipped=0 AND thaw_sent<>date AND thaw_out<>date ORDER BY date, meal DESC", t, addDays(t, lead))
    .filter(p => at < (p.date > t ? 21 : p.meal === 'lunch' ? 11 : 16) * 60 && now - p.created_at >= 120000).map(p => ({ ...p, meats: thawFor(p) })).filter(p => p.meats.length);
  if (!need.length) return;
  for (const p of need) update('plan', p.id, { thaw_sent: p.date });
  const what = [...new Set(need.flatMap(p => p.meats))].join(' and '), when = p => p.date > t ? `tomorrow’s ${p.meal}` : p.meal === 'dinner' ? 'tonight’s dinner' : 'today’s lunch';
  const body = `For ${need.map(p => `${when(p)}, ${p.title}`).join(', and ')}. Thaw it in the fridge${need.some(p => p.date === t) ? ', or in cold water if it’s still frozen later' : ''}.`;
  for (const m of activeMembers()) notify(m.id, 'thaw', { title: `Take the ${what} out of the freezer`, body, url: '/#today', tag: 'thaw' });
  return true;
}
const MEALS = ['lunch', 'dinner', 'snack'];
const mainOf = (date, meal) => get('SELECT id FROM plan WHERE date=? AND meal=? AND extra=0 ORDER BY created_at LIMIT 1', date, meal)?.id || null;
// Saves a planned meal. A side joins its main dish; a new main picks up sides that were waiting for one.
const savePlanAdopt = (id, w) => run('UPDATE plan SET main_id=? WHERE date=? AND meal=? AND extra=1 AND main_id IS NULL', id, w.date, w.meal);
function savePlan(p) { insert('plan', p); if (!p.extra && p.meal !== 'snack') run('UPDATE plan SET main_id=? WHERE date=? AND meal=? AND extra=1 AND main_id IS NULL', p.id, p.date, p.meal); }
// A typed snack is saved to the recipe library by name, ready to pick next time. "2 boxes pretzels" saves as "Pretzels".
function snackItem(typed) {
  const name = upFirst(parseIngredient(typed).name), key = keyOf(name), old = all("SELECT * FROM recipes WHERE deleted=0 AND tags LIKE '%\"snack\"%'").find(r => keyOf(r.title) === key); if (old) return old;
  const id = uid(); insert('recipes', { id, title: name, tags: '["snack"]', created_at: Date.now() }); return row('recipes', id);
}
function planEntry(b) {
  const meal = MEALS.includes(b.meal) ? b.meal : 'dinner', r = b.recipe_id ? row('recipes', b.recipe_id) : meal === 'snack' ? snackItem(need(text(b.title, 120), 'Type a snack.')) : null;
  const extra = meal !== 'snack' && (has(b, 'extra') ? b.extra : r && !isMeal(J(r.tags))) ? 1 : 0, chosen = extra && b.main_id && get('SELECT id FROM plan WHERE id=? AND date=? AND meal=? AND extra=0', String(b.main_id), String(b.date), meal)?.id;
  return { id: uid(), date: day(b.date), meal, recipe_id: r?.id || null, title: titleCase((meal === 'snack' && !b.recipe_id && text(b.title, 120)) || r?.title || need(text(b.title, 120), 'Pick a recipe or type a meal.')), servings: int(b.servings, 1, 99, r?.servings || null), extra, main_id: extra ? chosen || mainOf(day(b.date), meal) : null, created_at: Date.now() };
}
// Sides can come back sooner than whole dinners do.
function suggestions(date, meal, extra = {}, kind = 'main') {
  const { had, planned } = mealHistory();
  return suggest({ recipes: all('SELECT id,title,favorite,meal,tags FROM recipes WHERE deleted=0').filter(r => fits[kind](J(r.tags))), had, planned, date, meal, value: kind === 'snack' ? new Map() : values(), costWeight: [0, .3, .8][setting('w_cost', 1)], healthWeight: [0, .3, .8][setting('w_health', 1)], today: today(), minGap: kind === 'extra' ? 2 : kind === 'snack' ? 6 : setting('min_gap', 7), ...extra });
}
function gather(entries) {
  const pantry = new Set(all('SELECT key FROM pantry').map(p => p.key)), map = new Map();
  for (const e of entries) {
    const r = get('SELECT * FROM recipes WHERE id=?', e.recipe_id); if (!r) continue;
    const scale = e.servings && r.servings ? e.servings / r.servings : 1;
    let extras = false;
    for (const raw of J(r.ingredients)) {
      if (/:\s*$/.test(raw)) { extras = /\boptional\b/i.test(raw); continue; } // "For the sauce:", or "Optional toppings:" which covers the lines under it
      const p = parseIngredient(raw), key = keyOf(p.name); if (!key || key === 'water') continue;
      const l = map.get(key) || { key, name: titleCase(p.name), amounts: [], recipes: [], optional: true }; if (!p.optional && !extras) l.optional = false;
      if (p.q != null) l.amounts = addAmounts(l.amounts, [{ q: p.q * scale, u: p.u }]);
      if (!l.recipes.includes(r.title)) l.recipes.push(r.title);
      map.set(key, l);
    }
  }
  const order = s => SECTIONS.indexOf(s);
  return [...map.values()].map(l => ({ ...l, ...guess(l.key, l.name), amount_text: fmtAmounts(l.amounts), pantry: pantry.has(l.key), on_list: !!get('SELECT id FROM items WHERE key=? AND checked_at IS NULL', l.key) })).sort((a, b) => order(a.section) - order(b.section) || a.name.localeCompare(b.name));
}

/* ---------- routes ---------- */
const R = [];
const on = (m, p, fn) => R.push([m, new RegExp('^/api' + p.replace(/:id/g, '([\\w-]+)') + '$'), fn]);

on('GET', '/state', () => state());
on('GET', '/health', () => ({ ok: true, version: VERSION }));
on('POST', '/setup', ({ b }) => {
  if (get('SELECT id FROM members')) throw new Bad('HomeChore is already set up.', 409);
  const names = (b.names || []).map(n => text(n, 30)).filter(Boolean); need(names.length, 'Add at least one name.');
  tx(() => {
    names.forEach((name, i) => insert('members', { id: uid(), name, color: i, position: i }));
    ensureAllItems();
    for (const n of ['Salt', 'Black Pepper', 'Olive Oil', 'Vegetable Oil']) insert('pantry', { key: keyOf(n), name: n });
  });
  commonStores(); firstExamples(); loadStarters();
});
on('POST', '/members', ({ b }) => tx(() => {
  const name = need(text(b.name, 30), 'Type a name.'), same = all('SELECT * FROM members').find(m => m.name.toLowerCase() === name.toLowerCase()), before = activeMembers().map(m => m.id);
  if (same?.active) throw new Bad(`${same.name} is already here.`, 409);
  let id = same?.id; if (id) update('members', id, { active: 1 }); // someone coming back keeps their history
  else { id = uid(); const n = get('SELECT COUNT(*) n FROM members').n; insert('members', { id, name, color: n, position: n }); }
  // Join the chores everyone was already taking turns on; ones shared by only some people stay as they are.
  if (b.join !== false) for (const c of all("SELECT * FROM chores WHERE mode IN ('rotate','each') AND deleted=0").map(chore)) if (before.every(m => c.rotation.includes(m)) && !c.rotation.includes(id)) update('chores', c.id, { rotation: S([...c.rotation, id]) });
  return { id };
}));
on('PATCH', '/members/:id', async ({ b, id }) => { const m = member(id), o = {}; if (has(b, 'photo_data')) o.photo = b.photo_data ? await imageFrom({ image_data: b.photo_data }) : ''; if (has(b, 'name')) o.name = need(text(b.name, 30), 'Type a name.'); if (b.notify) o.notify = S({ ...J(m.notify), ...Object.fromEntries(['due', 'evening', 'done', 'list', 'thaw'].filter(k => has(b.notify, k)).map(k => [k, !!b.notify[k]])) }); update('members', id, o); });
on('DELETE', '/members/:id', ({ id }) => tx(() => {
  member(id); if (activeMembers().length < 2) throw new Bad('At least one person has to stay.');
  update('members', id, { active: 0 }); run("UPDATE chores SET mode='anyone', turn=NULL WHERE mode='fixed' AND turn=?", id); run('DELETE FROM push_subs WHERE member_id=?', id);
  for (const c of all("SELECT * FROM chores WHERE mode='each' AND deleted=0").map(chore)) if (c.rotation.includes(id)) { const rot = c.rotation.filter(x => x !== id); update('chores', c.id, rot.length > 1 ? { rotation: S(rot) } : { rotation: '[]', mode: 'anyone' }); }
  for (const c of all("SELECT * FROM chores WHERE mode='rotate' AND deleted=0").map(chore)) if (c.rotation.includes(id)) {
    const turn = c.turn === id ? nextTurn(c, id, id) : c.turn, rot = c.rotation.filter(x => x !== id);
    update('chores', c.id, rot.length > 1 ? { rotation: S(rot), turn } : { rotation: '[]', mode: 'anyone', turn: null });
  }
}));
function topicFields(b, old) {
  const o = { title: has(b, 'title') || !old ? need(text(b.title, 120), 'Type the topic.') : old.title, notes: has(b, 'notes') ? String(b.notes ?? '').trim().slice(0, 8000) : old?.notes || '', starts: day(b.starts ?? old?.starts) };
  o.ends = day(b.ends ?? old?.ends ?? addDays(o.starts, 13)); if (o.ends < o.starts) throw new Bad('The last day has to come after the first.');
  const other = get('SELECT * FROM topics WHERE id<>? AND starts<=? AND ends>=? ORDER BY starts', old?.id || '', o.ends, o.starts); if (other) throw new Bad(`Those days overlap with “${other.title}”. Change the days on one of them.`, 409); return o;
}
on('POST', '/topics', ({ b }) => { const id = uid(); insert('topics', { id, ...topicFields(b) }); return { id }; });
on('PATCH', '/topics/:id', ({ b, id }) => { update('topics', id, topicFields(b, row('topics', id))); });
on('DELETE', '/topics/:id', ({ id }) => { row('topics', id); run('DELETE FROM topics WHERE id=?', id); });
on('PATCH', '/settings', async ({ b }) => {
  if (has(b, 'house_data')) setSetting('house_photo', b.house_data ? await imageFrom({ image_data: b.house_data }) : '');
  if (has(b, 'remind_at')) { if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(b.remind_at)) throw new Bad('Pick a valid time.'); setSetting('remind_at', b.remind_at); }
  if (has(b, 'evening_at')) { if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(b.evening_at)) throw new Bad('Pick a valid time.'); setSetting('evening_at', b.evening_at); }
  if (has(b, 'thaw_at')) { if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(b.thaw_at)) throw new Bad('Pick a valid time.'); setSetting('thaw_at', b.thaw_at); }
  if (has(b, 'thaw_lead')) setSetting('thaw_lead', int(b.thaw_lead, 0, 1, 0));
  if (has(b, 'min_gap')) setSetting('min_gap', int(b.min_gap, 1, 60, 7));
  if (has(b, 'week_start')) setSetting('week_start', int(b.week_start, 0, 6, 1));
  if (has(b, 'default_store')) setSetting('default_store', b.default_store ? row('stores', b.default_store).id : null);
  for (const k of ['w_cost', 'w_health']) if (has(b, k)) setSetting(k, int(b[k], 0, 2, 1));
  if (has(b, 'auto_list')) setSetting('auto_list', !!b.auto_list);
});
on('POST', '/stores', ({ b }) => { const id = uid(); insert('stores', { id, name: titleCase(need(text(b.name, 40), 'Type a store name.')), position: get('SELECT COALESCE(MAX(position),0)+1 n FROM stores').n }); return { id }; });
on('PATCH', '/stores/:id', ({ b, id }) => { row('stores', id); if (id === allStore()) throw new Bad('All Items is built in and keeps its name.'); update('stores', id, { name: titleCase(need(text(b.name, 40), 'Type a store name.')) }); });
on('DELETE', '/stores/:id', ({ id }) => tx(() => {
  row('stores', id); if (id === allStore()) throw new Bad('All Items is built in and can’t be removed.');
  run('UPDATE items SET store_id=? WHERE store_id=?', allStore(), id); run('UPDATE item_memory SET store_id=NULL WHERE store_id=?', id); run('DELETE FROM stores WHERE id=?', id);
  if (link()?.store_id === id) saveLink({ ...link(), store_id: allStore() });
}));
on('POST', '/pantry', ({ b }) => tx(() => {
  const name = titleCase(parseIngredient(need(text(b.name, 80), 'Type a staple.')).name), key = keyOf(name); run('INSERT OR IGNORE INTO pantry VALUES(?,?)', key, name);
  // From the shopping list: you have it, so it comes off too.
  if (b.item_id) run('DELETE FROM items WHERE id=?', String(b.item_id)); return { name };
}));
on('POST', '/pantry/remove', ({ b }) => { run('DELETE FROM pantry WHERE key=?', keyOf(text(b.name, 80))); });
on('PUT', '/pantry', ({ b }) => tx(() => { run('DELETE FROM pantry'); for (const n of lines(b.names)) run('INSERT OR IGNORE INTO pantry VALUES(?,?)', keyOf(n), n.slice(0, 80)); }));

on('POST', '/items', ({ b, actor }) => {
  const p = parseIngredient(need(text(b.text, 160), 'Type something to add.')); let amounts = b.amount ? parseAmounts(text(b.amount, 40)) : p.q == null ? [] : [{ q: p.q, u: p.u }];
  // One, unless an amount was given. Something already on the list with an amount keeps it.
  if (!amounts.length && !/as needed/i.test(b.text) && !all('SELECT amounts FROM items WHERE key=? AND checked_at IS NULL', keyOf(p.name)).some(i => J(i.amounts).length)) amounts = [{ q: 1, u: '' }];
  const id = addItem({ id: /^[\w-]{8,64}$/.test(b.id || '') ? b.id : undefined, name: upFirst(p.name), amounts, store_id: b.store_id, actor, optional: !!p.optional });
  listChanged(actor, upFirst(p.name), 'added'); return { id };
});
on('POST', '/items/bulk', ({ b, actor }) => {
  tx(() => {
    for (const l of (b.lines || []).slice(0, 500)) {
      const name = text(l.name, 120); if (!name) continue;
      const amounts = (Array.isArray(l.amounts) ? l.amounts : []).filter(a => Number.isFinite(a?.q)).map(a => ({ q: a.q, u: text(a.u, 20) }));
      addItem({ name: upFirst(name), amounts, section: l.section, store_id: l.store_id, sources: lines(l.recipes), actor, optional: !!l.optional });
    }
    for (const id of b.plan_ids || []) run('UPDATE plan SET listed_at=? WHERE id=?', Date.now(), String(id));
  });
  for (const l of b.lines || []) listChanged(actor, text(l.name, 60), 'added');
});
on('PATCH', '/items/:id', ({ b, id, actor }) => {
  const i = row('items', id), o = {};
  if (has(b, 'checked') && !!b.checked !== !!i.checked_at) remember(i.key, i.name, b.checked ? 1 : -1);
  if (has(b, 'checked')) { o.checked_at = b.checked ? Date.now() : null; o.checked_by = b.checked ? actor || null : null; }
  if (has(b, 'name')) { o.name = titleCase(need(text(b.name, 120), 'Type a name.')); o.key = keyOf(o.name); }
  // Typing a new amount takes over from what the meals added up to.
  if (has(b, 'amount_text') && b.amount_text.trim() !== fmtAmounts(J(i.amounts))) { o.amounts = o.base = S(parseAmounts(b.amount_text)); if (b.amount_text.trim() && o.amounts === '[]') throw new Bad('Write the amount with a number first, like “2 lb”.'); o.manual = 1; o.base_sources = i.sources; run('DELETE FROM plan_items WHERE item_id=?', id); }
  if (has(b, 'section') && SECTIONS.includes(b.section)) o.section = b.section;
  if (has(b, 'store_id')) o.store_id = row('stores', b.store_id).id;
  if (has(b, 'optional') && !!b.optional !== !!i.optional) { o.optional = o.base_optional = b.optional ? 1 : 0; run('UPDATE plan_items SET optional=? WHERE item_id=?', o.optional, id); }
  update('items', id, o);
  if ((o.section && o.section !== i.section) || (o.store_id && o.store_id !== i.store_id)) learn(o.key || i.key, o.section !== i.section ? o.section ?? null : null, o.store_id !== i.store_id ? o.store_id ?? null : null);
});
on('DELETE', '/items/:id', ({ id, actor }) => { const i = row('items', id); run('DELETE FROM items WHERE id=?', id); if (!i.checked_at) listChanged(actor, i.name, 'removed'); });
on('POST', '/prices', ({ b }) => {
  const key = keyOf(need(text(b.name, 120), 'Type an item.')), amount = parseAmounts(b.amount || '1')[0], price = Number(String(b.price ?? '').replace(/[$,\s]/g, ''));
  if (!String(b.price ?? '').trim()) return run("DELETE FROM prices WHERE key=? AND source='you'", key) && {};
  if (!(price > 0 && price < 10000)) throw new Bad('Type the price as a number, like 3.49.'); if (!amount) throw new Bad('Write how much that price is for, like “1 lb”.');
  run("INSERT OR REPLACE INTO prices(key,source,name,price,q,u,updated_at) VALUES(?,'you',?,?,?,?,?)", key, titleCase(text(b.name, 120)), price, amount.q, amount.u, Date.now());
});
on('POST', '/items/forget', ({ b }) => { run("UPDATE item_memory SET name='', times=0, store_id=NULL, section=NULL WHERE key=?", String(b.key)); });
on('POST', '/items/clear', ({ b }) => { b.store_id && b.store_id !== allStore() ? run('DELETE FROM items WHERE checked_at IS NOT NULL AND store_id=?', b.store_id) : run('DELETE FROM items WHERE checked_at IS NOT NULL'); });

on('POST', '/chores', ({ b }) => { const id = uid(); insert('chores', { id, created_at: Date.now(), ...choreFields(b) }); return { id }; });
// Chores brought over from the old app: only lists this home hasn't answered yet, minus any already here (or deleted since).
const packLeft = () => {
  if (process.env.NEW_HOME || (process.env.STARTER_RECIPES === '0' && !process.env.CHORE_PACK)) return []; // these are the first home's own chores
  const left = PACKS.slice(setting('chore_pack', 0)).flat(); if (!left.length) return left;
  const have = new Set(all('SELECT title FROM chores WHERE example=0').map(c => c.title.toLowerCase())); return left.filter(c => !have.has(c[0].toLowerCase()));
};
on('POST', '/chores/pack', ({ b }) => tx(() => {
  const left = packLeft(); if (b.skip) { setSetting('chore_pack', PACKS.length); return { added: 0 }; }
  const people = { A: member(b.a), B: member(b.b) }, ids = activeMembers().map(m => m.id), turns = b.mode === 'rotate' && ids.length > 1, now = today();
  for (const [name, emoji, points, repeat_type, repeat_every, day, due, who, done_before = ''] of left) {
    const own = /\{[AB]\}/.test(name), mode = own || b.mode === 'fixed' ? 'fixed' : turns ? 'rotate' : b.mode === 'each' && ids.length > 1 ? 'each' : 'anyone';
    // A daily chore starts today rather than arriving late.
    insert('chores', { id: uid(), created_at: Date.now(), title: name.replace(/\{([AB])\}/, (_, p) => people[p].name), emoji, points, repeat_type, repeat_every, repeat_days: S(day == null ? [] : [day]), next_due: repeat_type === 'days' ? maxDate(due, now) : due, mode, rotation: S(['rotate', 'each'].includes(mode) ? ids : []), turn: ['anyone', 'each'].includes(mode) ? null : people[who].id, done_before });
  }
  setSetting('chore_pack', PACKS.length); setSetting('chore_people', { a: people.A.id, b: people.B.id }); return { added: left.length };
}));
on('POST', '/chores/examples', () => { if (get('SELECT id FROM chores WHERE example=1 AND deleted=0')) throw new Bad('The examples are already on your list.', 409); addExamples(); });
on('POST', '/chores/examples/clear', () => tx(() => { run('DELETE FROM completions WHERE chore_id IN (SELECT id FROM chores WHERE example=1)'); run('DELETE FROM chores WHERE example=1'); }));
on('PATCH', '/chores/:id', ({ b, id }) => { update('chores', id, choreFields(b, row('chores', id))); });
on('DELETE', '/chores/:id', ({ id }) => { row('chores', id); update('chores', id, { deleted: 1 }); });
on('POST', '/chores/:id/complete', ({ b, id, actor }) => complete(id, b, actor));
on('POST', '/chores/:id/skip', ({ id }) => {
  const c = chore(row('chores', id)); if (['none', 'asneeded'].includes(c.repeat_type)) throw new Bad('This chore has no due date to skip.');
  update('chores', id, { next_due: nextDue(c, maxToday(c.next_due), c.next_due) });
});
const maxToday = d => d && d > today() ? d : today();
on('GET', '/completions', ({ q }) => {
  const before = isDate(q.get('before')) ? q.get('before') : '9999-12-31';
  const days = all('SELECT DISTINCT done_on d FROM completions WHERE done_on<? ORDER BY d DESC LIMIT 14', before).map(r => r.d);
  return { rows: days.length ? all('SELECT * FROM completions WHERE done_on<? AND done_on>=? ORDER BY done_on DESC, logged_at DESC', before, days.at(-1)) : [], next: days.length === 14 ? days.at(-1) : null };
});
// Everyone logged by the same check-off of a chore done together.
const teammates = k => k.round == null ? [] : all('SELECT * FROM completions WHERE chore_id=? AND round=? AND removed_at IS NULL', k.chore_id, k.round);
on('PATCH', '/completions/:id', ({ b, id, actor }) => tx(() => {
  const k = row('completions', id); if (k.removed_at) throw new Bad('That entry was already removed.', 409);
  const wasLast = latest(k.chore_id)?.id === id, o = { edited_by: actor || null, edited_at: Date.now() }, team = teammates(k), wasNewest = team.length && team.some(x => x.id === latest(k.chore_id)?.id);
  if (has(b, 'member_id')) o.member_id = member(b.member_id).id;
  if (has(b, 'done_on')) { o.done_on = day(b.done_on); if (o.done_on > today()) throw new Bad("You can't log a chore for a future day."); }
  if (has(b, 'points')) o.points = int(b.points, 0, 100, k.points);
  update('completions', id, o);
  if (team.length) { // a new day applies to everyone who did it together; a new name or points only to this entry
    if (o.done_on && o.done_on !== k.done_on) { for (const x of team) update('completions', x.id, { done_on: o.done_on }); const c = chore(row('chores', k.chore_id)); if (wasNewest && team.some(x => x.id === latest(c.id)?.id)) update('chores', c.id, { next_due: nextDue(c, o.done_on, k.due_before) }); }
    return;
  }
  const c = chore(row('chores', k.chore_id)), n = { ...k, ...o };
  if (wasLast && latest(k.chore_id).id === id && (n.member_id !== k.member_id || n.done_on !== k.done_on)) update('chores', c.id, afterDone(c, n.member_id, n.done_on, k.due_before, k.turn_before));
}));
on('DELETE', '/completions/:id', ({ b, id, actor }) => tx(() => {
  const k = row('completions', id); if (k.removed_at) return;
  const wasLast = latest(k.chore_id)?.id === id, team = teammates(k), wasNewest = team.some(x => x.id === latest(k.chore_id)?.id);
  if (b?.together) for (const x of team) update('completions', x.id, { removed_by: actor || null, removed_at: Date.now() });
  update('completions', id, { removed_by: actor || null, removed_at: Date.now() });
  // Done together: the chore only comes back once nobody is left on it. Taking one person off just takes back their credit.
  if (team.length) { if (wasNewest && !teammates(k).length) update('chores', k.chore_id, { next_due: k.due_before, archived: 0 }); return; }
  // Taking back the newest entry puts the chore back exactly as it was.
  if (wasLast) { const c = chore(row('chores', k.chore_id)); update('chores', c.id, { next_due: k.due_before, turn: c.mode === 'rotate' ? (c.rotation.includes(k.turn_before) ? k.turn_before : c.turn) : c.mode === 'fixed' ? c.turn : null, archived: 0 }); }
}));
on('GET', '/scores', () => scores());

on('POST', '/recipes/import', async ({ b }) => {
  const url = safeUrl(b.url), dup = all("SELECT id,title,source_url FROM recipes WHERE deleted=0 AND source_url<>''").find(r => sameUrl(r.source_url) === sameUrl(url.href));
  if (dup) return { duplicate: { id: dup.id, title: dup.title } };
  return { recipe: await importRecipe(url.href) };
});
on('POST', '/snacks', ({ b }) => tx(() => {
  const name = titleCase(need(text(b.name, 120), 'Type a snack.')), r = b.id ? row('recipes', b.id) : snackItem(name), title = b.id ? name : r.title;
  if (b.id) { update('recipes', r.id, { title }); run('UPDATE plan SET title=? WHERE recipe_id=? AND date>=?', title, r.id, today()); }
  if (b.store_id) { learn(keyOf(title), null, row('stores', b.store_id).id); } return { id: r.id };
}));
on('POST', '/recipes/parse', ({ b }) => {
  const url = b.url ? safeUrl(b.url).href : '', old = url ? all("SELECT id,title,ingredients FROM recipes WHERE deleted=0 AND source_url<>''").length && all('SELECT * FROM recipes WHERE deleted=0').find(r => r.source_url && sameUrl(r.source_url) === sameUrl(url)) : b.id ? row('recipes', b.id) : null;
  if (old && old.ingredients !== '[]' && !old.stand_in && !b.id) return { duplicate: { id: old.id, title: old.title } };
  const r = parseShared({ url: url || old?.source_url || '', title: text(b.title, 300), ld: b.ld, text: String(b.text || '') });
  if (!r.found) throw new Bad('I couldn’t find a list of ingredients in that. Copy the whole page, including the word “Ingredients”.', 422);
  return { recipe: { ...r, title: old?.title || r.title || (url ? fromLink(url) : '') }, id: old?.id || null };
});
on('POST', '/recipes/import-list', ({ b }) => {
  const list = readList(b.text); if (!list.length) throw new Bad('No links found. Each recipe needs a web address starting with https://');
  const have = new Set(all("SELECT source_url FROM recipes WHERE deleted=0 AND source_url<>''").map(r => sameUrl(r.source_url))), fresh = list.filter(x => !have.has(sameUrl(x.url)));
  enqueue(fresh); return { adding: fresh.length, already: list.length - fresh.length };
});
on('POST', '/recipes/retry', ({ b }) => { const waiting = new Set(job.queue.map(x => x.id)), l = all("SELECT id,source_url url FROM recipes WHERE deleted=0 AND (ingredients='[]' OR stand_in=1) AND source_url<>''").filter(r => (!b.id || r.id === b.id) && !waiting.has(r.id)); enqueue(l); return { trying: l.length }; });
on('POST', '/recipes', async ({ b }) => { const o = recipeFields(b), id = uid(); o.image = await imageFrom(b); insert('recipes', { id, created_at: Date.now(), ...o }); return { id }; });
on('GET', '/recipes/:id', ({ id }) => recipe(id));
on('PATCH', '/recipes/:id', async ({ b, id }) => { const o = recipeFields(b, row('recipes', id)); if (b.image_data || (b.image_url && !row('recipes', id).image)) o.image = await imageFrom(b); update('recipes', id, o); if (o.title) run('UPDATE plan SET title=? WHERE recipe_id=?', o.title, id); });
on('DELETE', '/recipes/:id', ({ id }) => tx(() => { row('recipes', id); update('recipes', id, { deleted: 1 }); for (const p of all('SELECT id FROM plan WHERE recipe_id=? AND date>?', id, today())) removeMeal(p.id); }));

on('GET', '/suggestions', ({ q }) => suggestions(day(q.get('date')), MEALS.includes(q.get('meal')) ? q.get('meal') : 'dinner', {}, q.get('meal') === 'snack' ? 'snack' : q.get('kind') === 'extra' ? 'extra' : 'main'));
on('POST', '/plan', ({ b, actor }) => tx(() => { const p = planEntry(b); savePlan(p); return { id: p.id, listed: b.had ? 0 : listMeal(p, actor) }; }));
on('PATCH', '/plan/:id', ({ b, id }) => tx(() => { const p = row('plan', id), o = {}; if (has(b, 'date')) o.date = day(b.date); if (MEALS.includes(b.meal)) o.meal = b.meal; if (has(b, 'servings')) o.servings = int(b.servings, 1, 99); if (has(b, 'skipped')) o.skipped = b.skipped ? 1 : 0; if (has(b, 'thaw')) o.thaw = b.thaw ? 1 : 0; update('plan', id, o);
  const where = { date: o.date || p.date, meal: o.meal || p.meal }, moved = where.date !== p.date || where.meal !== p.meal;
  if (p.extra && moved) update('plan', id, { main_id: mainOf(where.date, where.meal) });
  // Sides follow their main dish to a new day, and weren't eaten if it wasn't.
  if (!p.extra) { if (moved) run('UPDATE plan SET date=?, meal=? WHERE main_id=?', where.date, where.meal, id); if (has(o, 'skipped')) run('UPDATE plan SET skipped=? WHERE main_id=?', o.skipped, id); if (moved) savePlanAdopt(id, where); }
  const from = p.servings || get('SELECT servings FROM recipes WHERE id=?', p.recipe_id)?.servings;
  if (o.servings && from && o.servings !== from) for (const x of all('SELECT * FROM plan_items WHERE plan_id=?', id)) { run('UPDATE plan_items SET amounts=? WHERE plan_id=? AND item_id=?', S(J(x.amounts).map(a => ({ ...a, q: a.q * o.servings / from }))), id, x.item_id); recount(x.item_id); }
}));
on('DELETE', '/plan/:id', ({ id }) => tx(() => { row('plan', id); return { unlisted: removeMeal(id) }; }));
const mainAt = (date, meal) => get('SELECT * FROM plan WHERE date=? AND meal=? AND extra=0 ORDER BY created_at LIMIT 1', date, meal);
on('POST', '/plan/thawed', ({ b }) => tx(() => { for (const id of (b.ids || []).slice(0, 20)) { const p = row('plan', String(id)); update('plan', p.id, { thaw_out: p.date }); } }));
on('POST', '/plan/parse', ({ b }) => { const r = parseWeek(b.text, today()); if (!r.days.length) throw new Bad('I couldn’t find any days in that. Put each day on its own line, like “Monday”, with its meals under it.', 422); return r; });
// Adds a pasted list. A meal named exactly like a saved recipe uses it. Meals already planned stay unless "replace" is on.
on('POST', '/plan/paste', ({ b }) => tx(() => {
  const meals = (Array.isArray(b.meals) ? b.meals : []).slice(0, 60), recipes = new Map(all('SELECT id,title,tags FROM recipes WHERE deleted=0').filter(r => !J(r.tags).includes('snack')).map(r => [r.title.toLowerCase(), r.id])); let added = 0, kept = 0;
  for (const m of meals) {
    const title = text(m.title, 120), date = day(m.date), meal = m.meal === 'lunch' ? 'lunch' : 'dinner'; if (!title) continue;
    const old = mainAt(date, meal);
    if (old) { if (!b.replace || old.title.toLowerCase() === title.toLowerCase()) { kept++; continue; } removeMeal(old.id); }
    savePlan(planEntry({ date, meal, title, recipe_id: recipes.get(title.toLowerCase()), extra: false })); added++;
  }
  return { added, kept };
}));
on('POST', '/plan/fill', ({ b, actor }) => tx(() => {
  const from = day(b.from) < today() ? today() : b.from, to = day(b.to); if (diffDays(to, from) > 31) throw new Bad('Plan up to a month at a time.');
  const ids = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    if (get("SELECT id FROM plan WHERE date=? AND meal='dinner' AND extra=0", d)) continue;
    const s = suggestions(d, 'dinner', { limit: 1 })[0]; if (!s) continue;
    const p = planEntry({ date: d, meal: 'dinner', recipe_id: s.recipe_id }); savePlan(p); listMeal(p, actor); ids.push(p.id);
  }
  return { ids };
}));
on('POST', '/plan/undo-fill', ({ b }) => tx(() => { for (const id of b.ids || []) removeMeal(String(id)); }));
on('GET', '/ingredients', ({ q }) => {
  if (q.get('recipe')) { const r = row('recipes', q.get('recipe')); return { lines: gather([{ recipe_id: r.id, servings: int(q.get('servings'), 1, 99) }]), entries: [] }; }
  const e = all('SELECT * FROM plan WHERE recipe_id IS NOT NULL AND skipped=0 AND listed_at IS NULL AND date BETWEEN ? AND ? ORDER BY date', day(q.get('from')), day(q.get('to')));
  return { lines: gather(e), entries: e.map(({ id, title, date, meal }) => ({ id, title, date, meal })) };
});

on('POST', '/kroger/connect', async ({ b }) => {
  const borrow = lent && !b.client_id, id = borrow ? lent.id : need(text(b.client_id, 200), 'Paste the Client ID.').trim(), secret = borrow ? lent.secret : need(text(b.client_secret, 300), 'Paste the Client Secret.').trim(), zip = String(b.zip || '').trim(); if (!/^\d{5}$/.test(zip)) throw new Bad('Type your 5-digit ZIP code.');
  kroger.forget(); const list = await krogerCall(() => kroger.locations({ id, secret }, zip)); if (!list.length) throw new Bad('Kroger has no stores near that ZIP code.');
  saveLink({ ...(link()?.id === id ? link() : {}), id, secret, zip, error: undefined, ...(borrow ? { lent: true } : {}) }); return { stores: list };
});
on('POST', '/kroger/stores', async ({ b }) => { const k = link(); if (!k) throw new Bad('Connect to Kroger first.'); return { stores: await krogerCall(() => kroger.locations(k, /^\d{5}$/.test(b.zip) ? b.zip : k.zip)) }; });
on('POST', '/kroger/store', ({ b }) => tx(() => {
  const k = link(); if (!k) throw new Bad('Connect to Kroger first.'); const loc = { id: need(text(b.id, 40), 'Pick a store.'), name: text(b.name, 120), address: text(b.address, 160) }, smiths = /smith/i.test(`${b.chain} ${b.name}`), label = smiths ? 'Smith’s' : titleCase(String(b.chain || b.name || 'Kroger').toLowerCase()).slice(0, 40);
  const norm = s => s.toLowerCase().replace(/[^a-z]/g, ''); let store = all('SELECT * FROM stores').find(s => s.id !== allStore() && (norm(s.name).startsWith(norm(label)) || norm(label).startsWith(norm(s.name))))?.id;
  if (!store) { store = uid(); insert('stores', { id: store, name: label, position: get('SELECT COALESCE(MAX(position),0)+1 n FROM stores').n }); }
  run('UPDATE matches SET checked_at=0, price=NULL, sale=NULL'); waitUntil = 0; saveLink({ ...k, loc, store_id: store, error: undefined }); setTimeout(refreshPrices, 50).unref();
}));
on('POST', '/kroger/disconnect', () => tx(() => { saveLink(null); run('DELETE FROM matches'); kroger.forget(); }));
on('POST', '/kroger/choices', async ({ b }) => { const k = link(); if (!k?.loc) throw new Bad('Pick your store first.'); return { products: (await krogerCall(() => kroger.search(k, k.loc.id, need(text(b.name, 120), 'Type an item.')))).slice(0, 20).map(({ id, name, size, price, sale }) => ({ id, name, size, price, sale })) }; });
on('POST', '/kroger/checkout', ({ b }) => { const r = row('recipes', b.id); return checkout(r.id, b.servings ? int(b.servings, 1, 99, null) : null); });
on('POST', '/kroger/pick', async ({ b }) => { const k = link(); if (!k?.loc) throw new Bad('Pick your store first.'); const p = await krogerCall(() => kroger.product(k, k.loc.id, need(text(b.id, 60), 'Pick a product.'))); if (!p) throw new Bad('Smith’s doesn’t list that product anymore.'); saveMatch(need(text(b.key, 120), 'Pick an item.'), p, 1); });

const quiet = new Set(['/api/push/subscribe', '/api/push/unsubscribe', '/api/push/test', '/api/recipes/import', '/api/recipes/parse', '/api/plan/parse', '/api/timers', '/api/kroger/connect', '/api/kroger/stores', '/api/kroger/choices', '/api/kroger/checkout']);
on('POST', '/push/subscribe', ({ b, actor }) => {
  member(actor); const s = b.subscription; let u; try { u = new URL(s.endpoint); } catch { throw new Bad('This phone sent an invalid notification address.'); }
  if (u.protocol !== 'https:' || !s.keys?.p256dh || !s.keys?.auth) throw new Bad('This phone sent an invalid notification address.');
  run('INSERT INTO push_subs VALUES(?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET member_id=excluded.member_id, sub=excluded.sub', u.href, actor, S({ endpoint: u.href, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } }), Date.now());
});
on('POST', '/push/unsubscribe', ({ b }) => { run('DELETE FROM push_subs WHERE endpoint=?', String(b.endpoint)); });
// Cooking timers also run here, so a locked phone still gets told. The phone cancels its own when it rings on screen.
const cooking = new Map();
on('POST', '/timers', ({ b, actor }) => {
  const id = need(text(b.id, 60), 'That timer is missing its id.'), who = member(actor).id, wait = Math.round((Number(b.until) || 0) - Date.now()); if (!(wait > 0 && wait <= 864e5)) throw new Bad('Timers can run for up to a day.');
  clearTimeout(cooking.get(id)); if (cooking.size > 200) throw new Bad('Too many timers.');
  cooking.set(id, setTimeout(() => { cooking.delete(id); notify(who, null, { title: 'Timer done', body: text(b.label, 160) || 'Time’s up.', url: '/#today', tag: 'timer-' + id }).catch(() => {}); }, wait + Number(process.env.TIMER_GRACE_MS || 2500)).unref());
});
on('POST', '/timers/:id/stop', ({ id }) => { clearTimeout(cooking.get(id)); cooking.delete(id); });
on('POST', '/push/test', async ({ actor }) => ({ sent: await notify(member(actor).id, null, { title: 'HomeChore', body: 'Notifications work on this phone.', url: '/', tag: 'test' }) }));

/* ---------- HTTP ---------- */
export const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x'), p = url.pathname;
    if (process.env.GATE && req.headers['x-gate'] !== process.env.GATE) throw new Bad('Not allowed.', 403); // only through the front door
    if (p === '/api/events' && req.method === 'GET') {
      res.writeHead(200, { ...SAFE, 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' }); res.write('retry: 3000\n\n');
      streams.add(res); return req.on('close', () => streams.delete(res));
    }
    if (p === '/api/backup' && req.method === 'GET') {
      const f = backup(today()); return send(req, res, 200, fs.readFileSync(f), { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${path.basename(f)}"`, 'cache-control': 'no-store' });
    }
    if (p.startsWith('/api/')) {
      for (const [m, re, fn] of R) {
        const hit = m === req.method && re.exec(p); if (!hit) continue;
        // Browsers only allow this header from our own page, so other websites can't make changes.
        if (m !== 'GET' && req.headers['x-homechore'] !== '1') throw new Bad('Not allowed.', 403);
        const actor = get('SELECT id FROM members WHERE id=? AND active=1', String(req.headers['x-member'] || ''))?.id;
        const out = await fn({ b: m === 'GET' ? {} : await readBody(req), id: hit[1], q: url.searchParams, actor });
        json(req, res, 200, out); if (m !== 'GET' && !quiet.has(p)) changed(); return;
      }
      throw new Bad('Not found.', 404);
    }
    const img = /^\/images\/([\w]+\.(?:jpg|png|webp|avif))$/.exec(p);
    if (img) return file(req, res, path.join(DATA, 'images', img[1]), 'private, max-age=31536000, immutable');
    appFile(req, res, p);
  } catch (e) {
    const known = e instanceof Bad || e instanceof ImportError; if (!known) console.error(e);
    if (!res.headersSent) json(req, res, known ? e.code || 422 : 500, { error: known ? e.message : 'Something went wrong on the server. Try again.' });
  }
});

/* ---------- once a minute: reminders and nightly backup ---------- */
// One message per person with what's due and not done yet. Nothing goes to someone who's finished.
// The evening one shares a tag with the morning one, so it replaces it instead of stacking up.
function choreReminders(t, kind, title) {
  const due = all('SELECT * FROM chores WHERE deleted=0 AND archived=0 AND next_due<=? ORDER BY next_due', t).map(chore);
  for (const m of activeMembers()) {
    const mine = due.filter(x => x.mode === 'each' ? x.rotation.includes(m.id) : !x.turn || x.turn === m.id); if (!mine.length) continue;
    notify(m.id, kind, { title: title(mine.length), body: mine.slice(0, 4).map(x => x.title).join(', ') + (mine.length > 4 ? ` and ${mine.length - 4} more` : ''), url: '/#chores', tag: 'due' });
  }
}
export function tick(now = new Date()) {
  const t = today(now), c = clock(now), mins = s => +s.slice(0, 2) * 60 + +s.slice(3);
  // Each goes out once a day. If the server was off at that time, it still goes out up to two hours late.
  const ready = (at, flag) => { const late = mins(c) - mins(at); if (late < 0 || late >= 120 || setting(flag) === t) return false; setSetting(flag, t); return true; };
  const some = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  if (ready(setting('remind_at', '09:00'), 'reminded_on')) choreReminders(t, 'due', n => n === 1 ? 'Chore due today' : `${some(n, 'chore')} due today`);
  if (ready(setting('evening_at', '19:30'), 'evening_on')) choreReminders(t, 'evening', n => `${some(n, 'chore')} left today`);
  thawReminders(t, now.getTime(), mins(c));
  run('UPDATE matches SET price=NULL, sale=NULL WHERE price IS NOT NULL AND checked_at<?', now.getTime() - KEEP); refreshPrices();
  // Bought things leave the list on their own. What was bought is still remembered for next time.
  if (run('DELETE FROM items WHERE checked_at IS NOT NULL AND checked_at<=?', now.getTime() - 12 * 3600e3).changes) changed();
  if (mins(c) >= 180 && setting('backed_up_on') !== t) { setSetting('backed_up_on', t); backup(t); }
}
const safeTick = () => { try { tick(); } catch (e) { console.error(e); } };
// A better reader deserves another go at recipes it couldn't read before.
const READER = 2;
function rereadBare() {
  if (process.env.STARTER_RECIPES === '0' || setting('reader', 1) >= READER) return; setSetting('reader', READER);
  enqueue(all("SELECT id,source_url url FROM recipes WHERE deleted=0 AND ingredients='[]' AND source_url<>''"));
}
setTimeout(useStandIns, 15000).unref(); // for homes that already had their second try
// For one version, these waited for each person separately. Any that were part way through now count as done together.
if (setting('done_together') !== 1) tx(() => {
  for (const c of all("SELECT * FROM chores WHERE mode='each' AND deleted=0 AND archived=0").map(chore)) {
    const k = get('SELECT * FROM completions WHERE chore_id=? AND round=? AND removed_at IS NULL ORDER BY done_on DESC LIMIT 1', c.id, c.round); if (!k) continue;
    const have = new Set(all('SELECT member_id FROM completions WHERE chore_id=? AND round=? AND removed_at IS NULL', c.id, c.round).map(x => x.member_id));
    for (const m of c.rotation) if (!have.has(m)) insert('completions', { id: uid(), chore_id: c.id, title: k.title, member_id: m, done_on: k.done_on, points: k.points, logged_by: k.logged_by, logged_at: Date.now(), due_before: k.due_before, round: c.round });
    update('chores', c.id, { ...afterDone(c, null, k.done_on, c.next_due, null), round: c.round + 1 });
  }
  setSetting('done_together', 1);
});
// Sauces saved before there was a category for them. Only ones still marked as a plain full meal are moved.
if (setting('sauce_tag') !== 1) tx(() => {
  for (const r of all('SELECT id,title,tags FROM recipes WHERE deleted=0')) if (['', 'meal'].includes(J(r.tags).join()) && guessTags(r.title).join() === 'sauce') update('recipes', r.id, { tags: S(['sauce']) });
  setSetting('sauce_tag', 1);
});
// Chores everyone was taking turns on now belong to everyone at once. Runs one time, so turns chosen later are kept.
if (setting('shared_chores') !== 1) tx(() => {
  const ids = activeMembers().map(m => m.id); for (const c of all("SELECT * FROM chores WHERE mode='rotate'").map(chore)) if (ids.every(m => c.rotation.includes(m))) update('chores', c.id, { mode: 'anyone', turn: null });
  setSetting('shared_chores', 1);
});
// Meals planned before optional ingredients were marked: work it out from their recipes, once.
if (setting('optional_marked') !== 1) tx(() => {
  for (const p of all('SELECT * FROM plan WHERE id IN (SELECT plan_id FROM plan_items) AND recipe_id IS NOT NULL')) for (const l of gather([p])) if (l.optional) for (const x of all('SELECT i.id FROM items i JOIN plan_items x ON x.item_id=i.id WHERE x.plan_id=? AND i.key=?', p.id, l.key)) { run('UPDATE plan_items SET optional=1 WHERE plan_id=? AND item_id=?', p.id, x.id); recount(x.id); }
  setSetting('optional_marked', 1);
});
// Hot dogs were once saved as "Dogs", because "hot" was read as a description.
if (setting('hot_dogs') !== 1) tx(() => {
  for (const [bad, key] of [['dog', 'hot dog'], ['dog bun', 'hot dog bun']]) {
    for (const i of all('SELECT id,name FROM items WHERE key=?', bad)) update('items', i.id, { key, name: `Hot ${i.name}`, section: sectionFor(key) });
    if (!get('SELECT 1 FROM item_memory WHERE key=?', key)) run("UPDATE item_memory SET key=?, section=NULL, name=CASE WHEN name='' THEN '' ELSE 'Hot ' || name END WHERE key=?", key, bad); else run('DELETE FROM item_memory WHERE key=?', bad);
  }
  setSetting('hot_dogs', 1);
});
if (setting('ai_marked') !== 1) { run("UPDATE recipes SET stand_in=1 WHERE title='Apple Slices and Peanut Butter' COLLATE NOCASE AND source_url=''"); setSetting('ai_marked', 1); }
commonStores(); firstExamples(); setTimeout(loadStarters, 3000).unref(); setTimeout(rereadBare, 8000).unref(); setTimeout(() => fillNutrition().catch(console.error), 90000).unref();
const PORT = Number(process.env.PORT || 8090);
server.listen(PORT, process.env.HOST || '0.0.0.0', () => { if (!parentPort) console.log(`HomeChore ${VERSION} is running on port ${server.address().port}`); parentPort?.postMessage({ port: server.address().port }); shareKey(); safeTick(); });
const beat = setInterval(safeTick, 60000); beat.unref();
const stop = () => { clearInterval(beat); for (const r of streams) r.end(); server.close(() => { db.close(); process.exit(0); }); setTimeout(() => process.exit(0), 3000).unref(); };
process.on('SIGTERM', stop); process.on('SIGINT', stop);
parentPort?.on('message', m => { if (m.stop) stop(); if ('kroger' in m) { const was = lent?.id; lent = m.kroger; if (was !== lent?.id) { const k = setting('kroger', null); if (k && !k.id && k.error) setSetting('kroger', { ...k, error: undefined }); changed(); } } });
