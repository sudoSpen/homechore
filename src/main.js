// The front door. It signs people in, then passes each request to their own household. Every household runs as a separate
// copy of server.js with its own database and photos, so one home's code never has another home's data open.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { Worker } from 'node:worker_threads'; import { randomBytes } from 'node:crypto';
import * as A from './accounts.js'; import { today, clock } from './dates.js'; import { Bad, VERSION, json, send, readBody, appFile } from './http.js';
const GATE = randomBytes(24).toString('base64url'), MOST = 12, text = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max), need = (v, m) => { if (!v) throw new Bad(m); return v; };

/* ---------- households ---------- */
const homes = new Map(); let sharedKey = null, stopping = false; // sharedKey: the first home's Kroger key, lent to the others
function open(h) {
  const first = h.dir === '.', o = { id: h.id, port: 0 }; homes.set(h.id, o);
  o.ready = new Promise(ok => { o.ok = ok; });
  const boot = tries => {
    const w = o.worker = new Worker(new URL('./server.js', import.meta.url), { env: { ...process.env, DATA_DIR: path.resolve(A.ROOT, h.dir), PORT: '0', HOST: '127.0.0.1', GATE, NEW_HOME: first ? '' : '1', ROOT_DATA: A.ROOT } }); const began = Date.now();
    w.on('message', m => {
      if (m.port) { o.port = m.port; if (!first) w.postMessage({ kroger: sharedKey }); o.ok(); }
      if (first && 'kroger' in m) { sharedKey = m.kroger; for (const x of homes.values()) if (x !== o) x.worker.postMessage({ kroger: sharedKey }); }
    });
    w.on('error', e => console.error(`A household stopped (${h.id}):`, e));
    w.on('exit', () => { o.port = 0; if (stopping || homes.get(h.id) !== o) return; const n = Date.now() - began > 6e4 ? 0 : tries; setTimeout(boot, Math.min(6e4, 1000 * 2 ** n), n + 1); });
  };
  boot(0); return o;
}
async function up(id) { const o = homes.get(id); if (o && !o.port) await Promise.race([o.ready, new Promise(r => setTimeout(r, 8000).unref())]); if (!o?.port) throw new Bad('Your household is still starting. Try again in a moment.', 503); return o; }
async function ask(id, method, p, body, member = '') { // the front door's own questions to a household
  const o = await up(id), r = await fetch(`http://127.0.0.1:${o.port}/api${p}`, { method, headers: { 'x-homechore': '1', 'x-gate': GATE, 'x-member': member, 'content-type': 'application/json' }, body: body && JSON.stringify(body) }), j = await r.json();
  if (!r.ok) throw new Bad(j.error, r.status); return j;
}
const people = async id => (await ask(id, 'GET', '/state')).members.filter(m => m.active);

/* ---------- live connections, so signing out ends them ---------- */
const lines = new Map();
const cut = hashes => { for (const h of hashes) { for (const res of lines.get(h) || []) res.destroy(); lines.delete(h); } };
const agent = new http.Agent({ keepAlive: true });
async function pass(req, res, u, p) {
  const going = req.method === 'DELETE' && /^\/api\/members\/([\w-]+)$/.exec(p)?.[1], login = going && A.userFor(u.household_id, going);
  if (login?.owner) throw new Bad('That’s the person who runs this HomeChore, so they can’t be removed.');
  const o = await up(u.household_id), headers = { ...req.headers, 'x-gate': GATE, 'x-member': u.member_id }; delete headers.cookie; delete headers.connection; delete headers.authorization;
  if (u.renew) res.setHeader('set-cookie', cookie(req, req.token));
  await new Promise((ok, no) => {
    const live = p === '/api/events', out = http.request({ host: '127.0.0.1', port: o.port, method: req.method, path: req.url, headers, agent: live ? false : agent }, r => {
      if (login && r.statusCode === 200) { cut(A.endAll(login.id)); A.dropUser(login.id); } // removing someone ends their login too
      const h = { ...r.headers }; delete h.connection; delete h['keep-alive']; res.writeHead(r.statusCode, h); r.pipe(res); r.on('end', ok); r.on('error', no);
    });
    if (live) { const s = lines.get(u.session) || new Set(); s.add(res); lines.set(u.session, s); res.on('close', () => { s.delete(res); if (!s.size && lines.get(u.session) === s) lines.delete(u.session); }); }
    res.on('close', () => { out.destroy(); ok(); }); out.on('error', no); req.pipe(out);
  });
}

/* ---------- signing in ---------- */
const secure = req => /^https/.test(req.headers['x-forwarded-proto'] || '');
const cookie = (req, token) => `hc=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${token ? A.KEEP / 1000 : 0}${secure(req) ? '; Secure' : ''}`;
const from = req => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress).split(',')[0].trim();
const profile = u => ({ in: true, id: u.id, username: u.username, member_id: u.member_id, owner: !!u.owner, household: (({ id, name }) => ({ id, name }))(A.household(u.household_id)) });
const enter = (c, u) => { c.headers['set-cookie'] = cookie(c.req, A.startSession(u.id)); return profile(u); };
const guard = (key, req) => [[`${key}|${from(req)}`, 5], [key, 30], [`from|${from(req)}`, 40]];
async function tryCode(c) { const g = guard('setup', c.req); A.allow(g); if (!A.needsSetup()) throw new Bad('HomeChore already has its first account. Sign in instead.', 409); if (!A.rightCode(c.b.code)) { A.missed(g); throw new Bad('That isn’t the setup code. It’s shown on the server when you run the update.', 403); } A.passed(g); }
const mine = c => { if (!c.u) throw new Bad('Sign in first.', 401); return c.u; };
const owner = c => { if (!mine(c).owner) throw new Bad('Only the person who runs this HomeChore can do that.', 403); return c.u; };
let settingUp = false;

const R = {
  'GET /account': async c => c.u ? profile(c.u) : { in: false, setup: A.needsSetup() },
  'POST /account/login': async c => {
    const name = String(c.b.username ?? '').trim().slice(0, 60), g = guard('user:' + name.toLowerCase(), c.req); A.allow(g); A.missed(g); // counted first, so a burst of guesses can't slip through together
    const u = await A.signIn(name, String(c.b.password ?? '').slice(0, 200)); if (!u) throw new Bad('That username and password don’t match.', 403); A.passed(g); return enter(c, u);
  },
  'POST /account/logout': async c => { if (c.u) { A.endSession(c.u.session); cut([c.u.session]); } c.headers['set-cookie'] = cookie(c.req, ''); },
  'POST /account/password': async c => {
    const u = mine(c), g = guard('user:' + u.username.toLowerCase(), c.req); A.allow(g); if (!await A.rightPassword(u, String(c.b.current ?? '').slice(0, 200))) { A.missed(g); throw new Bad('Your current password isn’t right.', 403); }
    A.passed(g); cut(await A.setPassword(A.user(u.id), String(c.b.password ?? ''))); return enter(c, A.user(u.id)); // every other phone signs in again
  },
  // The very first account. People already in the home pick who they are.
  'POST /account/setup/check': async c => { await tryCode(c); const h = A.households()[0]; return { people: (await people(h.id)).map(({ id, name }) => ({ id, name })) }; },
  'POST /account/setup': async c => {
    await tryCode(c); if (settingUp) throw new Bad('That’s already being set up.', 409); settingUp = true;
    try {
      const login = A.cleanLogin(c.b), h = A.households()[0], had = await people(h.id); let id;
      if (had.length) id = need(had.find(m => m.id === c.b.member_id), 'Pick who you are.').id; else { await ask(h.id, 'POST', '/setup', { names: [need(text(c.b.name, 30), 'Type your name.')] }); id = (await people(h.id))[0].id; }
      const u = await A.addUser(login, h.id, id, true); A.renameHousehold(h.id, text(c.b.household, 40) || 'Our house'); A.setupCode(); return enter(c, u);
    } finally { settingUp = false; }
  },
  'POST /account/invite/check': async c => {
    const i = A.openInvite(c.b.token); if (i.kind === 'reset') return { kind: 'reset', username: A.user(i.user_id).username };
    if (i.kind === 'home') return { kind: 'home' }; return { kind: 'join', household: A.household(i.household_id).name, name: i.member_id ? (await people(i.household_id)).find(m => m.id === i.member_id)?.name || '' : '' };
  },
  'POST /account/invite/accept': async c => {
    if (c.u) throw new Bad('Sign out first, then open the link again.', 409); const kind = A.openInvite(c.b.token).kind, login = kind === 'reset' ? null : A.cleanLogin(c.b); if (login) A.nameFree(login.username);
    return enter(c, await A.useInvite(c.b.token, async i => {
      if (i.kind === 'reset') { const u = A.user(i.user_id); cut(await A.setPassword(u, String(c.b.password ?? ''))); return A.user(u.id); }
      const name = text(c.b.name, 30);
      if (i.kind === 'join') {
        if (i.member_id) { need((await people(i.household_id)).some(m => m.id === i.member_id), 'That person isn’t in the household anymore. Ask for a new link.'); return A.addUser(login, i.household_id, i.member_id); }
        const { id } = await ask(i.household_id, 'POST', '/members', { name: need(name, 'Type your name.') }); return A.addUser(login, i.household_id, id);
      }
      need(name, 'Type your name.'); if (A.households().length >= MOST) throw new Bad('This HomeChore has as many households as it can hold.');
      const h = A.addHousehold(need(text(c.b.household, 40), 'Name your household.'));
      try { open(h); await ask(h.id, 'POST', '/setup', { names: [name] }); return await A.addUser(login, h.id, (await people(h.id))[0].id); }
      catch (e) { const o = homes.get(h.id); homes.delete(h.id); o?.worker.postMessage({ stop: true }); A.dropHousehold(h.id); throw e; }
    }));
  },
  'POST /account/invites': async c => {
    const u = mine(c), { kind, member_id, user_id } = c.b; let t;
    if (kind === 'join') {
      if (member_id) { need((await people(u.household_id)).some(m => m.id === member_id), 'That person isn’t in your household.'); if (A.userFor(u.household_id, member_id)) throw new Bad('They already have a login.', 409); }
      t = A.invite('join', { household_id: u.household_id, member_id: member_id || null });
    } else if (kind === 'home') { owner(c); t = A.invite('home'); }
    else if (kind === 'reset') { owner(c); t = A.invite('reset', { user_id: need(A.user(String(user_id)), 'That login no longer exists.').id }); }
    else throw new Bad('Pick what the link is for.'); return { path: '/#join=' + t };
  },
  'GET /account/people': async c => {
    const u = mine(c), l = A.usersIn(u.household_id).map(({ username, member_id, owner }) => ({ username, member_id, owner: !!owner }));
    return { people: l, ...(u.owner ? { households: A.households().map(h => ({ id: h.id, name: h.name, mine: h.id === u.household_id, users: A.usersIn(h.id).map(({ id, username }) => ({ id, username })) })) } : {}) };
  },
  'POST /account/household': async c => { const u = mine(c); A.renameHousehold(u.household_id, need(text(c.b.name, 40), 'Name your household.')); return profile(u); }
};

/* ---------- copies for the backup drive ---------- */
async function serverRoute(req, res, url) {
  if (req.method !== 'GET' || !A.sameText(req.headers.authorization || '', 'Bearer ' + A.backupToken())) throw new Bad('Not allowed.', 403);
  if (url.pathname === '/api/server/households') return send(req, res, 200, A.households().map(h => h.dir + '\n').join(''), { 'content-type': 'text/plain' });
  if (url.pathname === '/api/server/accounts') return send(req, res, 200, fs.readFileSync(A.backup(today())), { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' });
  const h = url.pathname === '/api/server/backup' && A.households().find(x => x.dir === url.searchParams.get('home')); if (!h) throw new Bad('Not found.', 404);
  const o = await up(h.id), r = await fetch(`http://127.0.0.1:${o.port}/api/backup`, { headers: { 'x-gate': GATE } }); if (!r.ok) throw new Bad('That household didn’t answer.', 503);
  send(req, res, 200, Buffer.from(await r.arrayBuffer()), { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' });
}

export const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x'), p = url.pathname;
    if (p === '/api/health') return json(req, res, 200, { ok: true, version: VERSION, ...(A.needsSetup() ? { setup: true } : {}) });
    if (!p.startsWith('/api/') && !p.startsWith('/images/')) return appFile(req, res, p);
    if (p.startsWith('/api/server/')) return await serverRoute(req, res, url);
    // Browsers only allow this header from our own page, so other websites can't act for someone who's signed in.
    if (req.method !== 'GET' && req.headers['x-homechore'] !== '1') throw new Bad('Not allowed.', 403);
    req.token = /(?:^|;\s*)hc=([\w-]+)/.exec(req.headers.cookie || '')?.[1]; const u = A.session(req.token);
    if (p.startsWith('/api/account')) {
      const fn = R[`${req.method} ${p.slice(4)}`]; if (!fn) throw new Bad('Not found.', 404);
      const c = { req, u, headers: {}, b: req.method === 'GET' ? {} : await readBody(req, 1e5) }; if (u?.renew) c.headers['set-cookie'] = cookie(req, req.token); const out = await fn(c); return json(req, res, 200, out, c.headers);
    }
    // A phone still running 1.x keeps its unsent shopping changes when the server looks briefly unavailable.
    if (!u) throw req.headers['x-homechore'] === '1' && req.headers['x-app'] !== '2' ? new Bad('HomeChore was updated. Close it all the way, then open it again.', 503) : new Bad('Sign in first.', 401);
    await pass(req, res, u, p);
  } catch (e) {
    if (!(e instanceof Bad) && e.code !== 'ECONNRESET') console.error(e);
    if (!res.headersSent) json(req, res, e instanceof Bad ? e.code : 503, { error: e instanceof Bad ? e.message : 'Something went wrong on the server. Try again.' }); else res.destroy();
  }
});
A.backupToken(); if (A.setupCode()) console.log('HomeChore is waiting for its first account.');
for (const h of A.households()) open(h);
let copied = ''; setInterval(() => { const t = today(new Date()); if (clock(new Date()) >= '03:00' && copied !== t) try { A.backup(t); copied = t; } catch (e) { console.error(e); } }, 6e4).unref();
server.listen(Number(process.env.PORT || 8090), process.env.HOST || '0.0.0.0', () => console.log(`HomeChore ${VERSION} is running on port ${server.address().port}`));
const stop = async () => { if (stopping) return; stopping = true; server.close(); server.closeAllConnections(); setTimeout(() => process.exit(0), 4000).unref(); await Promise.all([...homes.values()].map(o => new Promise(r => { o.worker.once('exit', r); o.worker.postMessage({ stop: true }); }))); A.close(); process.exit(0); };
process.on('SIGTERM', stop); process.on('SIGINT', stop);
