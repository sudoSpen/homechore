// Who can sign in, and which household they belong to. Lives in data/accounts.db, apart from every household's own data.
import { DatabaseSync } from 'node:sqlite'; import fs from 'node:fs'; import path from 'node:path'; import { randomBytes, randomInt, randomUUID, createHash, scrypt, timingSafeEqual } from 'node:crypto';
import { Bad } from './http.js';
export const ROOT = process.env.DATA_DIR || path.resolve('data'); fs.mkdirSync(path.join(ROOT, 'backups'), { recursive: true });
const FILE = path.join(ROOT, 'accounts.db'), old = path.join(ROOT, 'homechore.db'), DAY = 864e5;
// The first time 2.0 starts, keep a copy of the home exactly as 1.x left it.
const keep = path.join(ROOT, 'backups', 'before-2.0.db');
if (!fs.existsSync(FILE) && fs.existsSync(old) && !fs.existsSync(keep)) { const d = new DatabaseSync(old); d.prepare('VACUUM INTO ?').run(keep); d.close(); }
const db = new DatabaseSync(FILE); fs.chmodSync(FILE, 0o600);
db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
CREATE TABLE IF NOT EXISTS households(id TEXT PRIMARY KEY, name TEXT NOT NULL, dir TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, hash TEXT NOT NULL, household_id TEXT NOT NULL REFERENCES households(id), member_id TEXT NOT NULL, owner INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, UNIQUE(household_id, member_id));
CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at INTEGER NOT NULL, seen_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS invites(hash TEXT PRIMARY KEY, kind TEXT NOT NULL, household_id TEXT REFERENCES households(id), member_id TEXT, user_id TEXT REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL, used_at INTEGER);`);
const all = (q, ...a) => db.prepare(q).all(...a), get = (q, ...a) => db.prepare(q).get(...a), run = (q, ...a) => db.prepare(q).run(...a);
const sha = s => createHash('sha256').update(String(s)).digest('hex'), secret = () => randomBytes(32).toString('base64url');

/* ---------- passwords ---------- */
// scrypt uses 16 MB each time, so they take turns.
let line = Promise.resolve();
const derive = (pw, salt) => { const job = line.then(() => new Promise((ok, no) => scrypt(pw.normalize('NFKC'), salt, 32, { N: 16384, r: 8, p: 5, maxmem: 64e6 }, (e, k) => e ? no(e) : ok(k)))); line = job.catch(() => {}); return job; };
async function hashOf(pw) { const salt = randomBytes(16); return `s1.${salt.toString('base64url')}.${(await derive(pw, salt)).toString('base64url')}`; }
const NOBODY = await hashOf(secret());
async function matches(pw, hash) { const [, salt, key] = hash.split('.'), want = Buffer.from(key, 'base64url'); return timingSafeEqual(await derive(pw, Buffer.from(salt, 'base64url')), want); }
const COMMON = /^(password|passw0rd|12345678|123456789|1234567890|qwertyui|qwerty123|iloveyou|11111111|homechore)\d*!?$/i;
export function cleanLogin(b) {
  const username = String(b.username ?? '').trim(), password = String(b.password ?? '');
  if (!/^[\w.@+-]{3,60}$/.test(username)) throw new Bad('Usernames are 3 or more letters or numbers, with no spaces.');
  checkPassword(password, username); return { username, password };
}
function checkPassword(pw, username) {
  if (pw.length < 8) throw new Bad('Use at least 8 characters for the password.'); if (pw.length > 200) throw new Bad('That password is too long.');
  if (COMMON.test(pw) || pw.toLowerCase() === username.toLowerCase()) throw new Bad('That password is too easy to guess. Try a few words together.');
}
export const nameFree = username => { if (get('SELECT 1 FROM users WHERE username=?', username)) throw new Bad('That username is taken. Try another one.', 409); };

/* ---------- slowing down guesses ---------- */
const fails = new Map(); // key → { n, until, at }
export function allow(keys) { const now = Date.now(), wait = Math.max(0, ...keys.map(([k]) => (fails.get(k)?.until || 0) - now)); if (wait) throw new Bad(`Too many tries. Wait ${wait > 9e4 ? Math.ceil(wait / 6e4) + ' minutes' : 'a minute'} and try again.`, 429); }
export function missed(keys) {
  const now = Date.now(); if (fails.size > 5000) for (const [k, f] of fails) if (now - f.at > 36e5) fails.delete(k);
  for (const [k, free] of keys) { let f = fails.get(k); if (!f || now - f.at > 36e5) f = { n: 0, until: 0 }; f.n++; f.at = now; if (f.n >= free) f.until = now + Math.min(15 * 6e4, 6e4 * 2 ** Math.min(4, f.n - free)); fails.set(k, f); }
}
export const passed = keys => keys.forEach(([k]) => fails.delete(k));

/* ---------- households and people ---------- */
export const households = () => all('SELECT * FROM households ORDER BY created_at');
export const household = id => get('SELECT * FROM households WHERE id=?', id);
if (!households().length) run('INSERT INTO households VALUES(?,?,?,?)', randomUUID(), 'Our house', '.', Date.now()); // the home that was here before accounts
export const addHousehold = name => { const id = randomUUID(); run('INSERT INTO households VALUES(?,?,?,?)', id, name, `households/${id}`, Date.now()); return household(id); };
export const dropHousehold = id => { if (!get('SELECT 1 FROM users WHERE household_id=?', id)) run('DELETE FROM households WHERE id=?', id); };
export const renameHousehold = (id, name) => run('UPDATE households SET name=? WHERE id=?', name, id);
export const usersIn = id => all('SELECT id,username,member_id,owner FROM users WHERE household_id=? ORDER BY created_at', id);
export const user = id => get('SELECT * FROM users WHERE id=?', id);
export const userFor = (home, member) => get('SELECT * FROM users WHERE household_id=? AND member_id=?', home, member);
export async function addUser({ username, password }, home, member, owner = false) {
  const hash = await hashOf(password), id = randomUUID(); nameFree(username); if (userFor(home, member)) throw new Bad('That person already has a login.', 409);
  run('INSERT INTO users VALUES(?,?,?,?,?,?,?)', id, username, hash, home, member, owner ? 1 : 0, Date.now()); return user(id);
}
export const dropUser = id => run('DELETE FROM users WHERE id=?', id);
export async function signIn(username, password) {
  const u = get('SELECT * FROM users WHERE username=?', username); // someone who doesn't exist takes just as long to refuse
  return await matches(password, u?.hash || NOBODY) && u ? u : null;
}
export async function setPassword(u, password) { checkPassword(password, u.username); const hash = await hashOf(password); run('UPDATE users SET hash=? WHERE id=?', hash, u.id); return endAll(u.id); }
export const rightPassword = (u, pw) => matches(pw, u.hash);

/* ---------- staying signed in ---------- */
export const KEEP = 400 * DAY; // the longest browsers allow; it starts over each day the app is used
export function startSession(userId) { const t = secret(), now = Date.now(); run('INSERT INTO sessions VALUES(?,?,?,?)', sha(t), userId, now, now); return t; }
export function session(token) {
  if (!token) return null; const hash = sha(token), s = get('SELECT s.hash, s.seen_at, u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.hash=?', hash); if (!s || Date.now() - s.seen_at > KEEP) return null;
  const renew = Date.now() - s.seen_at > DAY; if (renew) run('UPDATE sessions SET seen_at=? WHERE hash=?', Date.now(), hash); return { ...s, session: hash, renew };
}
export const endSession = hash => run('DELETE FROM sessions WHERE hash=?', hash);
export function endAll(userId) { const l = all('SELECT hash FROM sessions WHERE user_id=?', userId).map(s => s.hash); run('DELETE FROM sessions WHERE user_id=?', userId); return l; }

/* ---------- invites: links that work once ---------- */
export function invite(kind, { household_id = null, member_id = null, user_id = null } = {}) {
  run('DELETE FROM invites WHERE expires_at<?', Date.now() - 30 * DAY);
  if (kind === 'reset') run("DELETE FROM invites WHERE kind='reset' AND user_id=?", user_id); if (member_id) run("DELETE FROM invites WHERE kind='join' AND household_id=? AND member_id=? AND used_at IS NULL", household_id, member_id);
  const t = secret(); run('INSERT INTO invites VALUES(?,?,?,?,?,?,NULL)', sha(t), kind, household_id, member_id, user_id, Date.now() + (kind === 'reset' ? DAY : 7 * DAY)); return t;
}
export function openInvite(token) { const i = get('SELECT * FROM invites WHERE hash=?', sha(token)); if (!i || i.used_at || i.expires_at < Date.now()) throw new Bad('That link has expired or was already used. Ask for a new one.', 410); return i; }
// Taken before the work starts, so two taps can't use one link twice. Given back if the work fails.
export async function useInvite(token, fn) {
  const i = openInvite(token); if (!run('UPDATE invites SET used_at=? WHERE hash=? AND used_at IS NULL', Date.now(), i.hash).changes) throw new Bad('That link was already used.', 410);
  try { return await fn(i); } catch (e) { run('UPDATE invites SET used_at=NULL WHERE hash=?', i.hash); throw e; }
}

/* ---------- the first account ---------- */
const CODE = path.join(ROOT, 'setup-code.txt');
export const needsSetup = () => !get('SELECT 1 FROM users');
export function setupCode() {
  if (!needsSetup()) { fs.rmSync(CODE, { force: true }); return null; }
  try { const c = fs.readFileSync(CODE, 'utf8').trim(); if (c) return c; } catch { /* not made yet */ }
  const abc = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789', c = Array.from({ length: 10 }, () => abc[randomInt(abc.length)]).join('').replace(/^(.{5})/, '$1-'); fs.writeFileSync(CODE, c + '\n', { mode: 0o600 }); return c;
}
export function rightCode(v) { const n = s => sha(String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '')), c = setupCode(); return !!c && timingSafeEqual(Buffer.from(n(v)), Buffer.from(n(c))); }
// backup-drive.sh reads this from the server's disk to ask for copies of every household.
export function backupToken() { const f = path.join(ROOT, 'backup-token'); try { const t = fs.readFileSync(f, 'utf8').trim(); if (t) return t; } catch { /* not made yet */ } const t = secret(); fs.writeFileSync(f, t + '\n', { mode: 0o600 }); return t; }
export function backup(day) {
  const dir = path.join(ROOT, 'backups'), f = path.join(dir, `accounts-${day}.db`); fs.rmSync(f, { force: true }); db.prepare('VACUUM INTO ?').run(f); fs.chmodSync(f, 0o600);
  for (const x of fs.readdirSync(dir).filter(x => /^accounts-[\d-]+\.db$/.test(x)).sort().slice(0, -14)) fs.rmSync(path.join(dir, x)); return f;
}
export const sameText = (a, b) => timingSafeEqual(Buffer.from(sha(a)), Buffer.from(sha(b)));
export const byName = username => get('SELECT * FROM users WHERE username=?', username);
export const close = () => db.close();
