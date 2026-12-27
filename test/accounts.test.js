// Signing in, invites, and keeping households apart, through the real front door.
import test, { after } from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawn, execFileSync } from 'node:child_process'; import { DatabaseSync } from 'node:sqlite';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hc-acc-')), PORT = 18000 + process.pid % 2000, base = `http://127.0.0.1:${PORT}`, ROOT = path.dirname(import.meta.dirname);
import http from 'node:http'; const kroger = http.createServer((q, s) => { q.resume(); kroger.auth = q.headers.authorization || kroger.auth; s.setHeader('content-type', 'application/json'); s.end(JSON.stringify(q.method === 'POST' ? { access_token: 't', expires_in: 1800 } : q.url.startsWith('/locations') ? { data: [{ locationId: '7', chain: 'SMITHS', name: 'Smiths - Test' }] } : { data: [] })); }); await new Promise(r => kroger.listen(0, '127.0.0.1', r));
const env = { ...process.env, DATA_DIR: dir, PORT, HOST: '127.0.0.1', TZ: 'America/Denver', STARTER_RECIPES: '0', KROGER_URL: `http://127.0.0.1:${kroger.address().port}`, KROGER_GAP_MS: '1' };
let srv; const boot = async (file = 'main.js') => { srv = spawn('node', [path.join(ROOT, 'src', file)], { env, stdio: ['ignore', 'ignore', 'pipe'] }); srv.err = ''; srv.stderr.on('data', d => { srv.err += d; }); for (let i = 0; i < 80; i++) { try { await fetch(base + '/api/health'); return; } catch { await new Promise(r => setTimeout(r, 100)); } } throw new Error('did not start: ' + srv.err); };
const halt = () => new Promise(r => { srv.once('exit', r); srv.kill('SIGTERM'); });
after(async () => { await halt(); kroger.close(); fs.rmSync(dir, { recursive: true, force: true }); });
class Phone { // one browser: keeps its own cookie
  cookie = ''; ip = '10.0.0.' + Math.ceil(Math.random() * 250);
  async raw(m, p, b, h = {}) { const r = await fetch(base + p, { method: m, headers: { 'x-homechore': '1', 'x-app': '2', 'x-forwarded-for': this.ip, 'content-type': 'application/json', ...(this.cookie ? { cookie: this.cookie } : {}), ...h }, body: b && JSON.stringify(b) }), c = r.headers.get('set-cookie'); if (c) { this.set = c; this.cookie = c.split(';')[0]; } return r; }
  async api(m, p, b, want = 200, h) { const r = await this.raw(m, '/api' + p, b, h), j = await r.json(); assert.equal(r.status, want, `${m} ${p}: ${JSON.stringify(j)}`); return j; }
}
const token = r => r.path.split('#join=')[1], a = new Phone(), b = new Phone(), c = new Phone(), out = new Phone(), PW = 'three brown foxes';
let A, B;

// A home made by 1.x, with things in it.
await boot('server.js'); await out.api('POST', '/setup', { names: ['Ann', 'Bob'] }); [A, B] = (await out.api('GET', '/state')).members.map(m => m.id); await out.api('POST', '/items', { text: 'secret sauce' }); await halt(); await boot();

test('nothing is readable without signing in', async () => {
  assert.equal((await out.raw('GET', '/')).status, 200); for (const p of ['/api/state', '/api/scores', '/api/events', '/api/backup', '/images/abc.jpg', '/api/account/people', '/api/%73tate', '/api/account/../state']) assert.ok([401, 404].includes((await out.raw('GET', p)).status), p);
  await out.api('POST', '/items', { text: 'x' }, 401); await out.api('GET', '/state', null, 401, { 'x-member': A }); for (const p of ['households', 'accounts', 'backup?home=.']) await out.api('GET', '/server/' + p, null, 403); await out.api('GET', '/server/accounts', null, 403, { authorization: 'Bearer nope' });
  const old = await fetch(base + '/api/items', { method: 'POST', headers: { 'x-homechore': '1' }, body: '{}' }); assert.equal(old.status, 503, 'a 1.x phone keeps its unsent changes');
  assert.ok(fs.existsSync(path.join(dir, 'backups', 'before-2.0.db')), 'the old home was copied first');
});
test('the first account needs the setup code and keeps everything', async () => {
  assert.deepEqual(await a.api('GET', '/account'), { in: false, setup: true }); await a.api('POST', '/account/setup/check', { code: 'AAAAA-AAAAA' }, 403); await a.api('POST', '/account/setup', { username: 'ann', password: PW, member_id: A }, 403);
  const code = fs.readFileSync(path.join(dir, 'setup-code.txt'), 'utf8').trim(); assert.deepEqual((await a.api('POST', '/account/setup/check', { code: code.toLowerCase().replace('-', '') })).people.map(p => p.name), ['Ann', 'Bob']);
  await a.api('POST', '/account/setup', { code, username: 'ann', password: 'short', member_id: A }, 400); await a.api('POST', '/account/setup', { code, username: 'ann', password: 'password1', member_id: A }, 400); await a.api('POST', '/account/setup', { code, username: 'ann', password: PW, member_id: 'nope' }, 400);
  const me = await a.api('POST', '/account/setup', { code, username: 'Ann', password: PW, member_id: A, household: 'Oak House' }); assert.deepEqual([me.member_id, me.owner, me.household.name], [A, true, 'Oak House']);
  assert.match(a.set, /HttpOnly; SameSite=Lax/); const s = await a.api('GET', '/state'); assert.ok(s.items.some(i => i.name === 'Secret Sauce')); assert.deepEqual(s.stores.map(x => x.name), ['All Items', 'Smith’s', 'Costco', 'Amazon']);
  assert.ok(!fs.existsSync(path.join(dir, 'setup-code.txt'))); await out.api('POST', '/account/setup', { code, username: 'eve', password: PW, member_id: B }, 409);
});
test('a partner joins through a link that works once', async () => {
  const t = token(await a.api('POST', '/account/invites', { kind: 'join', member_id: B })); assert.deepEqual(await b.api('POST', '/account/invite/check', { token: t }), { kind: 'join', household: 'Oak House', name: 'Bob' });
  await b.api('POST', '/account/invite/accept', { token: t, username: 'ANN', password: PW }, 409); const me = await b.api('POST', '/account/invite/accept', { token: t, username: 'bob', password: PW }); assert.deepEqual([me.member_id, me.owner], [B, false]);
  await out.api('POST', '/account/invite/accept', { token: t, username: 'eve', password: PW }, 410); await a.api('POST', '/account/invites', { kind: 'join', member_id: B }, 409); await b.api('POST', '/account/invites', { kind: 'home' }, 403); await b.api('POST', '/account/invites', { kind: 'reset', user_id: 'x' }, 403); assert.equal((await b.api('GET', '/account/people')).households, undefined);
  // Who you are comes from the login, not from what a phone claims.
  const k = await b.api('POST', '/items', { text: 'eggs' }, 200, { 'x-member': A, 'x-gate': 'x' }); assert.equal((await b.api('GET', '/state')).items.find(i => i.id === k.id || i.name === 'Eggs').added_by, B);
});
let homeC;
test('a second household is completely separate', async () => {
  const t = token(await a.api('POST', '/account/invites', { kind: 'home' })); const two = await Promise.all([c, out].map((p, i) => p.raw('POST', '/api/account/invite/accept', { token: t, username: 'cal' + i, password: PW, name: 'Cal', household: 'Elm House' }))); assert.deepEqual(two.map(r => r.status).sort(), [200, 410], 'two taps make one household');
  if (two[1].status === 200) c.cookie = out.cookie; out.cookie = ''; const s = await c.api('GET', '/state'); assert.deepEqual(s.members.map(m => m.name), ['Cal']); assert.equal(s.items.length + s.recipes.length, 0); assert.equal(s.chore_pack, null); assert.deepEqual(s.stores.map(x => x.name), ['All Items', 'Smith’s', 'Costco', 'Amazon']); assert.ok(!JSON.stringify(s).includes('Secret'));
  await c.api('POST', '/items', { text: 'purple paint' }); assert.ok(!JSON.stringify(await a.api('GET', '/state')).includes('Purple')); await c.api('GET', '/state', null, 200, { 'x-member': A }); await c.api('PATCH', '/members/' + A, { name: 'Hacked' }, 404); await c.api('DELETE', '/members/' + A, {}, 404); await c.api('POST', '/account/invites', { kind: 'join', member_id: A }, 400); await c.api('POST', '/account/invites', { kind: 'home' }, 403);
  const secret = (await a.api('GET', '/state')).items[0].id; await c.api('PATCH', '/items/' + secret, { checked: true }, 404); homeC = (await c.api('GET', '/account')).household.id; assert.ok(fs.existsSync(path.join(dir, 'households', homeC, 'homechore.db')));
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='; await a.api('PATCH', '/members/' + A, { photo_data: png }); const photo = (await a.api('GET', '/state')).members[0].photo; assert.equal((await a.raw('GET', '/images/' + photo)).status, 200); assert.equal((await c.raw('GET', '/images/' + photo)).status, 404);
  const copy = Buffer.from(await (await c.raw('GET', '/api/backup')).arrayBuffer()); assert.ok(copy.includes('Purple Paint') && !copy.includes('Secret Sauce'));
});
test('the Smith’s key is lent but never shown or saved elsewhere', async () => {
  await a.api('POST', '/kroger/connect', { client_id: 'the-id', client_secret: 'the-hidden-key', zip: '84000' }); await new Promise(r => setTimeout(r, 200)); const s = await c.api('GET', '/state'); assert.equal(s.kroger_ready, true); assert.equal(s.kroger, null);
  const { stores } = await c.api('POST', '/kroger/connect', { zip: '84111' }); await c.api('POST', '/kroger/store', stores[0]); const n = await c.api('GET', '/state'); assert.equal(n.kroger.store.id, '7'); assert.equal(n.stores.length, 4); assert.ok(!JSON.stringify(n).includes('hidden'));
  await new Promise(r => setTimeout(r, 200)); const copy = Buffer.from(await (await c.raw('GET', '/api/backup')).arrayBuffer()); assert.ok(!copy.includes('the-hidden-key') && !copy.includes('the-id'));
  await a.api('POST', '/kroger/disconnect', {}); await new Promise(r => setTimeout(r, 200)); assert.equal((await c.api('GET', '/state')).kroger, null);
});
test('live updates reach only the same household, and end at sign-out', async () => {
  const listen = async p => { const ac = new AbortController(), r = await fetch(base + '/api/events', { headers: { cookie: p.cookie }, signal: ac.signal }), o = { got: '', done: false, stop: () => ac.abort() }; (async () => { try { for await (const x of r.body) o.got += Buffer.from(x); } catch { /* closed */ } o.done = true; })(); return o; };
  const [lb, lc] = [await listen(b), await listen(c)]; await a.api('POST', '/items', { text: 'milk' }); await new Promise(r => setTimeout(r, 200)); assert.match(lb.got, /change/); assert.doesNotMatch(lc.got, /change/);
  await c.api('POST', '/account/logout', {}); await new Promise(r => setTimeout(r, 200)); assert.equal(lc.done, true); await c.api('GET', '/state', null, 401); lb.stop();
});
test('passwords: guessing slows down, changing one signs others out', async () => {
  const g = new Phone(); await g.api('POST', '/account/login', { username: 'nobody', password: PW }, 403); for (let i = 0; i < 5; i++) await g.api('POST', '/account/login', { username: 'bob', password: 'wrong' + i }, 403); await g.api('POST', '/account/login', { username: 'bob', password: PW }, 429);
  const b2 = new Phone(); b2.ip = '10.9.9.9'; await b2.api('POST', '/account/login', { username: 'BOB', password: PW }); await b2.api('POST', '/account/password', { current: 'nope', password: 'a new long one' }, 403); await b2.api('POST', '/account/password', { current: PW, password: 'a new long one' }); await b2.api('GET', '/state'); await b.api('GET', '/state', null, 401);
  const id = (await a.api('GET', '/account/people')).households[0].users.find(u => u.username === 'bob').id, t = token(await a.api('POST', '/account/invites', { kind: 'reset', user_id: id })); await b.api('POST', '/account/invite/accept', { token: t, password: 'another good one' }); await b.api('GET', '/state'); await b2.api('GET', '/state', null, 401);
  const db = new DatabaseSync(path.join(dir, 'accounts.db'), { readOnly: true }), dump = JSON.stringify([...db.prepare('SELECT * FROM users').all(), ...db.prepare('SELECT * FROM sessions').all(), ...db.prepare('SELECT * FROM invites').all()]); db.close(); for (const x of [PW, 'another good one', t, b.cookie.slice(3)]) assert.ok(!dump.includes(x), 'nothing usable is stored');
  const r = execFileSync('node', [path.join(ROOT, 'src/reset.js'), 'ann'], { env, stdio: ['ignore', 'pipe', 'ignore'] }).toString(); assert.match(r, /#join=[\w-]{40}/);
});
test('other websites cannot act for someone signed in', async () => { const r = await fetch(base + '/api/items', { method: 'POST', headers: { cookie: a.cookie }, body: '{"text":"x"}' }); assert.equal(r.status, 403); });
test('removing someone ends their login; the owner stays', async () => {
  await b.api('DELETE', '/members/' + A, {}, 400); await a.api('DELETE', '/members/' + B + '?x=1', {}); await b.api('GET', '/state', null, 401); const x = new Phone(); x.ip = '10.8.8.8'; await x.api('POST', '/account/login', { username: 'bob', password: 'another good one' }, 403);
});
test('backups cover every household, and a restart changes nothing', async () => {
  const h = { headers: { authorization: 'Bearer ' + fs.readFileSync(path.join(dir, 'backup-token'), 'utf8').trim() } }, list = (await (await fetch(base + '/api/server/households', h)).text()).trim().split('\n'); assert.deepEqual(list, ['.', 'households/' + homeC]);
  for (const x of list) assert.equal(Buffer.from(await (await fetch(`${base}/api/server/backup?home=${encodeURIComponent(x)}`, h)).arrayBuffer()).subarray(0, 15).toString(), 'SQLite format 3'); assert.equal((await fetch(`${base}/api/server/backup?home=../..`, h)).status, 404); assert.equal((await fetch(base + '/api/server/accounts', h)).status, 200);
  await halt(); await boot(); await a.api('GET', '/state'); const again = await a.api('GET', '/state'); assert.equal(again.stores.length, 4); assert.doesNotMatch(srv.err, /TypeError|ReferenceError/);
});
