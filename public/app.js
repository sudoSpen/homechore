/* HomeChore: no build step. State comes from /api/state; every change re-fetches it, and the server pings other phones. */
import { nextDue, nextTurn } from '/due.js';
const $ = (q, el = document) => el.querySelector(q), $$ = (q, el = document) => [...el.querySelectorAll(q)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem('hc.' + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('hc.' + k, JSON.stringify(v)); } catch { /* full or private mode */ } } };
const I = Object.fromEntries(Object.entries({
  today: '<path d="M4 11.5 12 5l8 6.5V20H4z"/><path d="M10 20v-5h4v5"/>', chores: '<rect x="4" y="4" width="16" height="16" rx="4"/><path d="m8.5 12 2.5 2.5 4.5-5"/>', meals: '<rect x="4" y="5.5" width="16" height="14.5" rx="3"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4"/>',
  recipes: '<path d="M12 6.5C10 5 7 4.500 4 5v13.500c3-.5 6 0 8 1.500 2-1.500 5-2 8-1.500V5c-3-.5-6 0-8 1.500zM12 6.500V20"/>', shopping: '<path d="M3.500 5H6l2 10.500h9.500L19.500 8H6.600"/><circle cx="9.500" cy="19" r="1.300"/><circle cx="16" cy="19" r="1.300"/>',
  check: '<path d="m5 12.500 4.500 4.500L19 7.500"/>', plus: '<path d="M12 5v14M5 12h14"/>', x: '<path d="m6 6 12 12M18 6 6 18"/>', left: '<path d="m14.500 5-7 7 7 7"/>', right: '<path d="m9.500 5 7 7-7 7"/>', minus: '<path d="M5 12h14"/>',
  gear: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.200"/><circle cx="9" cy="17" r="2.200"/>', heart: '<path d="M12 20s-7.500-4.700-7.500-10.200A4.300 4.300 0 0 1 12 7.200a4.300 4.300 0 0 1 7.500 2.600C19.500 15.300 12 20 12 20z"/>', edit: '<path d="m4 20 1-4.500L16 4.500l3.500 3.500-11 11z"/>', more: '<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3"/>'
}).map(([k, v]) => [k, `<svg viewBox="0 0 24 24" aria-hidden="true">${v}</svg>`]));

let S = store.get('state', null), me = store.get('me', null), outbox = store.get('outbox', []), waiting = store.get('waiting', {}), online = true; // waiting: chores as they were before check-offs that haven't been sent
let acct = store.get('acct', null), gate = null, known = false, pass = null; // acct: who's signed in. gate: which sign-in screen is up. pass: an invite link's code
const ui = { tab: 'today', whose: {}, chores: 'todo', week: 0, span: store.get('span', 7), store: store.get('store', null), rq: '', rf: 'all', hist: null, scores: null, sheet: null };
const uid = () => crypto.randomUUID ? crypto.randomUUID() : Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');

/* ---------- dates ---------- */
const D = s => new Date(s + 'T00:00:00Z'), fmt = (s, o) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...o }).format(D(s));
const plus = (s, n) => new Date(D(s).getTime() + n * 864e5).toISOString().slice(0, 10), gap = (a, b) => Math.round((D(a) - D(b)) / 864e5);
const near = d => { const n = gap(d, S.today); return n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : n === -1 ? 'Yesterday' : n > 1 && n < 7 ? fmt(d, { weekday: 'long' }) : fmt(d, { weekday: 'short', month: 'short', day: 'numeric' }); };
const agoText = d => { const n = gap(S.today, d); return n < 1 ? 'today' : n === 1 ? 'yesterday' : n < 14 ? n + ' days ago' : n < 60 ? Math.round(n / 7) + ' weeks ago' : Math.round(n / 30) + ' months ago'; };
const weekStart = d => plus(d, -((D(d).getUTCDay() - S.settings.week_start + 7) % 7));
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], weekDays = () => DAYS.map((_, i) => (i + S.settings.week_start) % 7).map(i => [String(i), DAYS[i]]); // in the household's order
const n = (c, w) => `${c} ${w}${c === 1 ? '' : 's'}`;
const mins = m => !m ? '' : m < 60 ? m + ' min' : `${Math.floor(m / 60)} hr${m % 60 ? ' ' + m % 60 + ' min' : ''}`;

/* ---------- people ---------- */
const who = id => S.members.find(m => m.id === id), active = () => S.members.filter(m => m.active);
const face = (id, extra = '') => { const m = who(id); return m ? `<span class="face c${m.color % 8} ${extra}" aria-hidden="true">${m.photo ? `<img src="/images/${esc(m.photo)}" alt="">` : esc([...m.name][0]?.toUpperCase())}</span>` : ''; };
// "Both" is whole faces side by side. "Either" is one circle shared between them, because only one person has to do it.
const together = ids => `<span class="allof" aria-hidden="true">${ids.slice(0, 3).map(id => face(id)).join('')}</span>`;
const sharedFace = ids => ids.length < 2 ? face(ids[0]) : `<span class="split n${Math.min(3, ids.length)}" aria-hidden="true">${ids.slice(0, 3).map(who).map(m => `<span class="part c${m.color % 8}">${m.photo ? `<img src="/images/${esc(m.photo)}" alt="">` : `<b>${esc([...m.name][0]?.toUpperCase())}</b>`}</span>`).join('')}</span>`;
const nameOf = id => id === me ? 'You' : esc(who(id)?.name || 'Someone');

/* ---------- talking to the server ---------- */
class Offline extends Error {}
async function api(method, path, body, ms = 15000) {
  let r;
  try { r = await fetch('/api' + path, { method, signal: AbortSignal.timeout(ms), headers: { 'x-homechore': '1', 'x-app': '2', 'x-member': me || '', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body) }); }
  catch { throw new Offline("Can't reach the server. Check that Tailscale is connected."); }
  const j = await r.json().catch(() => null);
  if (!j) throw new Offline("Can't reach the server. Try again in a moment.");
  if (r.status === 401 && !path.startsWith('/account')) { known = false; gate ||= { is: 'login' }; setTimeout(refresh); } // signed out somewhere else
  if (!r.ok) throw Object.assign(new Error(j.error || 'Something went wrong.'), { status: r.status });
  return j;
}
let refreshing = null, again = false;
function refresh() {
  if (refreshing) { again = true; return refreshing; }
  return refreshing = (async () => {
    try {
      do { again = false; if (!known) await checkAccount(); if (gate) break; await flush(); const s = await api('GET', '/state', null, 8000); S = s; waiting = {}; replay(); store.set('waiting', waiting); setOnline(true); if (S.members.length) store.set('state', S); } while (again);
      if (!gate && ui.tab === 'chores') await loadChoreTab();
    } catch (e) { if (e instanceof Offline) setOnline(false); else if (e.status !== 401) toast(e.message); }
    finally { refreshing = null; }
    render();
  })();
}
function setOnline(v) {
  online = v; if (!v) newDay(); const o = $('#offline'); o.hidden = v; const c = outbox.filter(x => x[1].startsWith('/chores/')).length, s = outbox.filter(x => x[1].startsWith('/items')).length;
  o.textContent = v ? '' : c + s ? `Offline. ${[c && n(c, 'finished chore'), s && n(s, 'shopping change')].filter(Boolean).join(' and ')} will sync when you reconnect.` : 'Offline. Showing your last saved copy.';
}
// The server says what day it is. Without it, go by this device's clock in the household's time zone, so yesterday's chores come up again today.
function newDay() {
  const t = new Intl.DateTimeFormat('en-CA', { timeZone: S?.tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  if (S?.today && t > S.today) { S.today = t; S.done_today = []; store.set('state', S); }
}
// Shopping and checking off chores keep working without signal: changes wait here, then go out in order.
let sending = null;
async function flush() {
  while (outbox.length) {
    const [m, p, b] = sending = outbox[0];
    try { await api(m, p, b, 8000); } catch (e) { if (e.status === 401) throw e; if (e instanceof Offline || e.status >= 500) throw e instanceof Offline ? e : new Offline(e.message); } finally { sending = null; }
    outbox.shift(); store.set('outbox', outbox);
  }
}
function replay() { for (const [m, p, b] of outbox) applyLocal(m, p, b); }
function applyLocal(m, p, b) {
  if (p.startsWith('/chores/')) return finishLocal(p.split('/')[2], b);
  if (p.startsWith('/completions/')) return unfinishLocal(p.split('/')[2]);
  const id = p.split('/')[2], i = S.items.find(x => x.id === id);
  if (m === 'POST' && !S.items.some(x => x.id === b.id)) S.items.push({ id: b.id, name: b.text, amounts: [], amount_text: b.amount || (/^\d|as needed/i.test(b.text) ? '' : '1'), section: 'Other', store_id: b.store_id, sources: [], added_by: me, checked_at: null });
  if (m === 'PATCH' && i) { i.checked_at = b.checked ? Date.now() : null; i.checked_by = me; }
}
function shop(m, p, b) { outbox.push([m, p, b]); store.set('outbox', outbox); applyLocal(m, p, b); store.set('state', S); render(); refresh(); }
// The same thing the server will do with a check-off, so the lists are right until it can. "was" is the chore as it stood, for Undo.
function finishLocal(id, b) {
  const c = S.chores.find(x => x.id === id); if (!c || S.done_today.some(d => d.id === b.id)) return;
  const on = b.done_on || S.today, now = { ...c, last_done: c.last_done > on ? c.last_done : on, ...(c.last_done > on ? {} : { next_due: nextDue(c, on, c.next_due), turn: nextTurn(c, b.member_id, c.turn) }) };
  S.chores = S.chores.flatMap(x => x !== c ? [x] : c.repeat_type === 'none' ? [] : [now]);
  if (on === S.today) S.done_today.push(...(c.mode === 'each' ? [b.member_id, ...c.rotation.filter(m => m !== b.member_id)].filter(m => c.rotation.includes(m)) : [b.member_id]).map((m, i) => ({ id: i ? uid() : b.id, of: b.id, chore_id: id, title: c.title, member_id: m, points: c.points })));
  waiting[b.id] = c; store.set('waiting', waiting);
}
function unfinishLocal(id) {
  const c = waiting[id]; if (!c) return;
  S.chores = S.chores.some(x => x.id === c.id) ? S.chores.map(x => x.id === c.id ? c : x) : [...S.chores, c]; S.done_today = S.done_today.filter(d => d.of !== id);
  delete waiting[id]; store.set('waiting', waiting);
}
function later(m, p, b) { outbox.push([m, p, b]); store.set('outbox', outbox); if (S) { applyLocal(m, p, b); store.set('state', S); } setOnline(online); }
// Takes back a check-off that was saved for later. It may have reached the server after all, so the server is told too.
function takeBack(id) { const i = outbox.findIndex(x => x[2]?.id === id); if (i >= 0 && outbox[i] !== sending) outbox.splice(i, 1); later('DELETE', '/completions/' + id, { together: true }); render(); }
async function act(method, path, body, done) {
  try { const r = await api(method, path, body); await refresh(); if (done) toast(done); return r; }
  catch (e) { if (e instanceof Offline) setOnline(false); toast(e.message); return null; }
}

/* ---------- signing in ---------- */
async function checkAccount() {
  const link = pass; let a; try { a = await api('GET', '/account', null, 8000); } catch (e) { if (e.status !== 404) throw e; acct = null; known = true; return; } // a home running without logins
  setOnline(true); if (a.in) await enter(a); else { known = true; }
  if (link) {
    if (a.in) { gate = null; return void setTimeout(() => toast(`You’re already signed in as ${a.username}. To use that link, sign out and open it again.`)); }
    try { gate = { is: 'join', ...await api('POST', '/account/invite/check', { token: link }) }; } catch (e) { if (e instanceof Offline) throw e; pass = null; gate = { is: 'login', note: e.message }; }
  } else if (!a.in) gate = gate?.is === 'setup' && a.setup || gate?.is === 'login' && !a.setup ? gate : { is: a.setup ? 'setup' : 'login' };
}
async function enter(a) {
  if (!S?.members?.some(m => m.id === a.member_id)) await forget(); // what's saved here belongs to another household
  acct = a; me = a.member_id; store.set('acct', a); store.set('me', me); gate = null; known = true; pass = null;
}
// Clears this device's copy of the household. The light or dark choice stays.
async function forget() {
  try { for (const k of Object.keys(localStorage)) if (k.startsWith('hc.') && k !== 'hc.theme') localStorage.removeItem(k); } catch { /* storage unavailable */ }
  S = null; acct = null; me = null; outbox = []; waiting = {}; timers = []; drawTimers(); Object.assign(ui, { whose: {}, hist: null, scores: null, store: null, rf: 'all', rq: '', week: 0 });
  try { for (const k of await caches.keys()) { const c = await caches.open(k); for (const r of await c.keys()) if (new URL(r.url).pathname.startsWith('/images/')) await c.delete(r); } await (await (await navigator.serviceWorker?.getRegistration())?.pushManager?.getSubscription())?.unsubscribe(); } catch { /* nothing saved */ }
}
const loginFields = fresh => `<label class="f">Username<input name="username" required minlength="3" maxlength="60" autocomplete="username" autocapitalize="off" autocorrect="off" spellcheck="false"></label>${passField('password', 'Password', fresh)}`;
const passField = (name, label, fresh) => `<div class="f"><label for="pw-${name}">${label}</label><span class="pw"><input id="pw-${name}" name="${name}" type="password" required ${fresh ? 'minlength="8" autocomplete="new-password"' : 'autocomplete="current-password"'} maxlength="200" autocapitalize="off" autocorrect="off" spellcheck="false"><button type="button" data-act="show-password" aria-controls="pw-${name}" aria-label="Show ${label.toLowerCase()}">Show</button></span>${fresh ? '<small>At least 8 characters. A few words together works well.</small>' : ''}</div>`;
const gateEnd = label => `<p class="err" role="alert"></p><button class="btn main wide">${label}</button></form>`;
const nameField = '<label class="f">Your first name<input name="name" required maxlength="30" autocomplete="given-name"></label>', houseField = '<label class="f">Name your household<input name="household" required maxlength="40" placeholder="Like The Oak Street House" autocomplete="off"></label>';
const GATES = {
  login: g => ['Welcome home', g.note ? esc(g.note) : 'Sign in to see your household.', `<form id="login-form">${loginFields()}${gateEnd('Sign in')}<p class="soft">New here, or forgot your password? Ask the person who runs your HomeChore for a link.</p>`],
  setup: g => !g.people ? ['Set up logins', 'HomeChore now has accounts. Type the setup code that showed on the server after the update.', `<form id="code-form"><label class="f">Setup code<input name="code" required maxlength="20" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false"></label>${gateEnd('Continue')}`]
    : ['Make your account', g.people.length ? 'Everything you already have stays right where it is.' : 'You’ll run this HomeChore and can invite everyone else.', `<form id="first-form">${g.people.length ? `<div class="f" role="group" aria-label="Who are you">Which one is you?${picks('member_id', g.people.map(p => [p.id, p.name]), '')}</div>` : nameField}${houseField}${loginFields(1)}${gateEnd('Create account')}`],
  join: g => g.kind === 'reset' ? ['Choose a new password', `For ${esc(g.username)}. Your other devices will need to sign in again.`, `<form id="join-form"><input type="hidden" name="username" value="${esc(g.username)}" autocomplete="username">${passField('password', 'New password', 1)}${gateEnd('Save password')}`]
    : g.kind === 'home' ? ['Start your household', 'You get your own chores, meals, recipes and shopping lists. Nobody outside your household sees them in the app.', `<form id="join-form">${nameField}${houseField}${loginFields(1)}${gateEnd('Start household')}<p class="soft">Your information is kept on the home server of the person who invited you.</p>`]
    : [`Join ${esc(g.household)}`, g.name ? `Hi ${esc(g.name)}! Make a login and you’re in.` : 'Make a login and you’re in.', `<form id="join-form">${g.name ? '' : nameField}${loginFields(1)}${gateEnd('Join')}`]
};
function drawGate() {
  const key = JSON.stringify(gate); $('#tabs').hidden = true; if (sheet.open) closeSheet(); document.body.dataset.tab = 'today'; document.body.classList.add('out');
  if ($('#gate')?.dataset.key === key) return; // don't wipe what's being typed
  const [title, words, body] = GATES[gate.is](gate); $('#view').innerHTML = `<div class="welcome" id="gate"><img src="/icon-192.png" alt=""><div><h1>${title}</h1><p>${words}</p></div>${body}</div>`; $('#gate').dataset.key = key;
}
async function goIn(a, msg) { await enter(a); $('#view').innerHTML = ''; await refresh(); route(); listen(); if (msg) toast(msg); if (/iPhone|iPad/.test(navigator.userAgent) && !navigator.standalone) homeScreenSheet(); }
const homeScreenSheet = () => openSheet('Put it on your Home Screen', '<ol class="steps" style="margin-bottom:18px"><li>Tap the <b>Share</b> button in Safari.</li><li>Choose <b>Add to Home Screen</b>, then <b>Add</b>.</li><li>Open HomeChore from the new icon and sign in once more.</li></ol><p class="soft" style="margin-bottom:18px">Reminders only work from the Home Screen icon.</p><button class="btn main wide" data-act="close">Got it</button>');

/* ---------- toast and sheets ---------- */
let toastTimer;
function toast(msg, label, fn, person, extra) {
  const t = $('#toast'); const d = document.createElement('div'); d.innerHTML = person ? face(person) : ''; d.append(msg);
  if (extra) { const b = document.createElement('button'); b.textContent = extra[0]; b.onclick = () => { t.replaceChildren(); extra[1](); }; d.append(b); d.classList.add('two-up'); }
  if (label) { const b = document.createElement('button'); b.textContent = label; b.onclick = () => { t.replaceChildren(); fn(); }; d.append(b); }
  t.replaceChildren(d); (sheet.open ? sheet : document.body).append(t); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.replaceChildren(), extra ? 10000 : label ? 7000 : 3800);
}
const sheet = $('#sheet'), sheetBody = $('#sheet-body');
function openSheet(title, html, tools = '') {
  if (ui.cook) leaveCook();
  if (ui.onRecipe && sheet.open) ui.back = { ...ui.onRecipe, serv: ui.serv, top: sheetBody.scrollTop }; ui.onRecipe = null;
  sheetBody.innerHTML = `<div class="sh"><h2 id="sheet-title">${esc(title)}</h2>${tools}<button class="icon" data-act="close" aria-label="Close">${I.x}</button></div>${html}`;
  sheet.setAttribute('aria-labelledby', 'sheet-title'); if (!sheet.open) { hideKeyboard(); sheet.showModal(); } document.documentElement.classList.add('locked'); sheetBody.scrollTop = 0; ui.sheet = null;
}
// Closing also puts the keyboard away. Closing a dialog hands focus back to where it was, which could reopen it.
const hideKeyboard = () => { const f = document.activeElement; if (f?.matches?.('input, textarea, select')) f.blur(); };
// Anything opened from a recipe goes back to that recipe when it's closed, at the same spot.
const goBack = async () => { const b = ui.back; if (!b || ui.cook) return closeSheet(); hideKeyboard(); ui.back = null; await recipeSheet(b.id, b.serv); if (ui.onRecipe?.id === b.id) sheetBody.scrollTop = b.top; else closeSheet(); };
sheet.addEventListener('cancel', e => { if (ui.back && !ui.cook) { e.preventDefault(); goBack(); } });
const closeSheet = () => { ui.back = ui.onRecipe = null; if (!sheet.open) return; hideKeyboard(); sheet.close(); hideKeyboard(); };
sheet.addEventListener('close', () => { ui.sheet = null; if (!sheet.open) ui.back = ui.onRecipe = null; if (ui.cook && !sheet.open) leaveCook(); document.body.append($('#timers')); if (!sheet.open) ui.forMeal = null; hideKeyboard(); sheet.classList.remove('kb'); document.documentElement.classList.remove('locked'); document.body.append($('#toast')); wake(false); sheetBody.innerHTML = ''; });
sheet.addEventListener('click', e => { if (e.target === sheet) goBack(); });
// With the keyboard up, an iPhone shrinks and slides the visible area without telling the layout.
// Pin the sheet to what can actually be seen, so its top and the X never slide out of reach.
if (window.visualViewport) {
  const vv = visualViewport, fit = () => {
    const up = sheet.open && document.documentElement.clientHeight - vv.height > 120; sheet.classList.toggle('kb', up);
    if (up) { sheet.style.setProperty('--vt', vv.offsetTop + 'px'); sheet.style.setProperty('--vh', vv.height + 'px'); }
  };
  vv.addEventListener('resize', fit); vv.addEventListener('scroll', fit); sheet.addEventListener('focusin', () => setTimeout(fit, 60));
}

/* ---------- shared pieces ---------- */
const guessFrom = (list, t, d) => { const s = String(t).toLowerCase(); for (const [re, e] of list) if (re.test(s)) return e; return d; };
const FOOD = [[/taco|fajita|burrito|enchilada|quesadilla|nacho/, '🌮'], [/pizza/, '🍕'], [/burger|sloppy/, '🍔'], [/ziti|pasta|spaghetti|lasagna|noodle|mac |macaroni|alfredo|ravioli|gnocchi/, '🍝'], [/ramen|pho|udon/, '🍜'], [/grilled cheese|sandwich|panini|\bblt\b|sub\b/, '🥪'], [/soup|chili|stew|chowder/, '🍲'], [/curry|tikka|masala/, '🍛'], [/salmon|fish|cod|tuna|tilapia/, '🐟'], [/shrimp|prawn/, '🍤'], [/sushi|poke/, '🍣'], [/salad/, '🥗'], [/chicken|turkey|wing/, '🍗'], [/steak|beef|roast|pork|rib/, '🥩'], [/bacon/, '🥓'], [/egg|omelet|quiche|frittata/, '🍳'], [/pancake|waffle|french toast/, '🥞'], [/rice|bowl|stir/, '🍚'], [/bread|roll/, '🍞'], [/cake/, '🍰'], [/cookie|brownie|dessert/, '🍪'], [/buns?\b/, '🥯'], [/brie|cheese|\bdip\b/, '🧀'], [/leftover/, '🍱'], [/popcorn/, '🍿'], [/goldfish/, '🐠'], [/granola|protein bar/, '🍫'], [/grape/, '🍇'], [/gummy|fruit snack|candy/, '🍬'], [/ice cream/, '🍨'], [/apple/, '🍎'], [/trail mix|nuts|almond/, '🥜'], [/yogurt|berr/, '🍓'], [/hummus|veggie|carrot/, '🥕'], [/fruit/, '🍇'], [/chip|pretzel|cracker/, '🥨'], [/eating out|restaurant|takeout/, '🥡'], [/fend/, '🥣'], [/potato/, '🥔']];
const JOBS = [[/dish/, '🍽️'], [/trash|garbage|bins?\b|recycl/, '🗑️'], [/vacuum|sweep|broom/, '🧹'], [/mop|floor/, '🪣'], [/laundry|clothes|fold/, '🧺'], [/toilet/, '🚽'], [/bath|shower|tub/, '🛁'], [/plant|garden|water/, '🪴'], [/dog|walk/, '🐶'], [/cat\b|litter/, '🐱'], [/fridge|freezer/, '🧊'], [/air ?fry/, '🍟'], [/pantry|food storage/, '🥫'], [/closet/, '👕'], [/blind|window/, '🪟'], [/garage/, '🚗'], [/office|desk/, '🖥️'], [/storage/, '📦'], [/bed|sheet/, '🛏️'], [/cook|dinner|kitchen|stove|oven/, '🍳'], [/grocer|shop/, '🛒'], [/car\b|oil/, '🚗'], [/lawn|mow|yard|leaves|weed/, '🌿'], [/snow|shovel/, '❄️'], [/window|mirror|dust|wipe|clean/, '🧽'], [/bill|pay|budget/, '💸'], [/mail|package/, '📬'], [/filter|fix|repair|hang|assemble/, '🔧'], [/baby|diaper|kid/, '🍼'], [/fridge/, '🧊']];
const EMOJI = [...new Set([...JOBS.map(x => x[1]), '🖼️', '🧼', '🪟', '🐟', '📚', '🎁', '⭐', '🧦'])];
const jobIcon = c => c.emoji || guessFrom(JOBS, c.title, '⭐');
const plate = (r, cls = '') => `<span class="plate ${cls}" aria-hidden="true">${r?.image ? `<img src="/images/${esc(r.image)}" alt="" loading="lazy">` : guessFrom(FOOD, r?.title, '🍴')}</span>`;
const hue = id => { let h = 0; for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % 5; };
const stepper = (name, v) => `<div class="step"><button type="button" data-act="bump" data-id="-1" aria-label="One less">${I.minus}</button><input name="${name}" type="number" inputmode="numeric" min="0" max="100" value="${v}" aria-label="Points"><button type="button" data-act="bump" data-id="1" aria-label="One more">${I.plus}</button></div>`;
const isItem = r => r.empty && !r.bare && r.tags.includes('snack'), storeName = id => id && id !== S.settings.all_store ? S.stores.find(s => s.id === id)?.name : '';
const cash = v => '$' + (v >= 100 ? Math.round(v) : v.toFixed(2)), worth = r => (r.stand_in ? '<b class="inked">AI made, not tested</b> ' : '') + (r.per ? ` <b class="tag">${r.rough ? 'About ' : ''}${cash(r.per)} each</b>` : '') + (r.health ? ` <b class="tag ${r.health.toLowerCase()}">${r.health}</b>` : '');
// A round rubber stamp with a chef's hat in the middle.
const OPT = '<b class="inked opt">Optional</b>', isOpt = l => /\([^)]*\boptional\b[^)]*\)|[,;–—-]\s*optional\b|\boptional\s*[.*]*$|^\W*optional\b/i.test(l);
// Shows the stamp in place of the word, keeping anything else that was in the brackets.
const optLine = l => isOpt(l) && !/:\s*$/.test(l) ? `${esc(l.replace(/[,;–—-]?\s*\boptional\b[\s:,;–—-]*/i, m => m.trim().length > 8 ? ' ' : ' ').replace(/\(\s*[,;]?\s*\)/g, '').replace(/\(\s+/g, '(').replace(/\s+\)/g, ')').replace(/\s+/g, ' ').trim())} ${OPT}` : esc(l);
const STAMP = `<svg class="stamp" viewBox="0 0 200 200" aria-hidden="true"><defs><path id="st-top" d="M34 100a66 66 0 0 1 132 0"/><path id="st-bot" d="M23 100a77 77 0 0 0 154 0"/></defs><circle cx="100" cy="100" r="94" stroke-width="6"/><circle cx="100" cy="100" r="85" stroke-width="2.5"/><circle cx="100" cy="100" r="53" stroke-width="2.5"/><g class="st-text"><text><textPath href="#st-top" startOffset="50%" text-anchor="middle">MADE BY AI</textPath></text><text><textPath href="#st-bot" startOffset="50%" text-anchor="middle">NOT TESTED YET</textPath></text></g><g stroke-width="5"><path d="M76 112c-15-1-20-22-6-28 3-3 7-3 9-2 4-16 38-16 42 0 2-1 6-1 9 2 14 6 9 27-6 28v18H76z"/><path d="M76 120h48M91 98v10M109 98v10"/></g></svg>`;
const secName = s => s.replace(/ [a-z]/g, m => m.toUpperCase());
const recipe = id => S.recipes.find(r => r.id === id);
const planFor = (d, m) => S.plan.filter(p => p.date === d && p.meal === m).sort((a, b) => a.extra - b.extra), hasMain = (d, m) => planFor(d, m).some(p => !p.extra);
const TAG = { meal: ['Full Meal', 'Full Meals'], main: ['Main Dish', 'Main Dishes'], side: ['Side', 'Sides'], salad: ['Salad', 'Salads'], soup: ['Soup', 'Soups'], sauce: ['Sauce', 'Sauces'], appetizer: ['Appetizer', 'Appetizers'], bread: ['Bread', 'Breads'], dessert: ['Dessert', 'Desserts'], drink: ['Drink', 'Drinks'], snack: ['Snack', 'Snacks'] };
const isMeal = r => !r.tags.length || r.tags.includes('meal') || r.tags.includes('main'), tagText = r => r.tags.map(t => TAG[t][0]).join(', ');
// Checked off today and not due again yet: it's finished, whoever did it, so it leaves the to-do groups until tomorrow.
// As-needed chores can be done several times a day, so they stay under Whenever.
const doneEntry = c => c.repeat_type === 'asneeded' || c.next_due && c.next_due <= S.today ? undefined : S.done_today.findLast(d => d.chore_id === c.id);
const dueChores = () => S.chores.filter(c => c.next_due && c.next_due <= S.today);
const repeatText = c => c.repeat_type === 'weeks' ? `Every ${c.repeat_every === 1 ? 'week' : c.repeat_every === 2 ? 'other week' : c.repeat_every + ' weeks'} on ${DAYS[c.repeat_days[0]]}` : c.repeat_type === 'months' ? (c.repeat_every === 12 ? 'Yearly' : c.repeat_every === 1 ? 'Every month' : `Every ${c.repeat_every} months`) : c.repeat_type === 'asneeded' ? 'As needed' : c.repeat_type === 'days' ? (c.repeat_every === 1 ? 'Every day' : c.repeat_every === 7 ? 'Weekly' : c.repeat_every % 7 === 0 ? `Every ${c.repeat_every / 7} weeks` : `Every ${c.repeat_every} days`) : c.repeat_type === 'weekdays' ? c.repeat_days.map(d => DAYS[d]).join(', ') : c.repeat_type === 'monthly' ? `Monthly on day ${c.repeat_every || Number(c.next_due?.slice(8))}` : 'One time';
// "Either" gives credit to whoever did it. "Both" is done together: one check-off counts for everyone on it.
const eitherText = () => active().length === 2 ? 'Either of you' : active().length > 2 ? 'Anyone' : 'Yours';
const bothText = c => active().length === 2 ? 'Both of you' : !c || c.rotation.length >= active().length ? 'Everyone' : c.rotation.map(id => id === me ? 'You' : who(id)?.name).join(', ');
const isFor = (c, id) => c.mode === 'each' ? c.rotation.includes(id) : !c.turn || c.turn === id;
const WHO = () => [...(active().length > 1 ? [['each', bothText(), together(active().map(m => m.id))]] : []), ['anyone', eitherText(), active().length > 1 ? sharedFace(active().map(m => m.id)) : ''], ...(active().length > 1 ? [['rotate', 'Take turns']] : []), ['fixed', 'Always the same person']];
const WHOHELP = { each: 'You do it together. When one person checks it off, it’s done for everyone and you all get the points.', anyone: 'It’s on everyone’s list. Whoever does it checks it off and gets the points.', rotate: 'One person at a time. The turn passes on when it’s done.', fixed: 'It’s only ever on one person’s list.' };
const turnText = c => c.mode === 'fixed' ? (c.turn === me ? 'Yours' : `${esc(who(c.turn)?.name || '')}’s`) : c.mode === 'rotate' ? (c.turn === me ? 'Your turn' : `${esc(who(c.turn)?.name || '')}’s turn`) : c.mode === 'each' ? esc(bothText(c)) : eitherText();
const doneRow = c => { const d = doneEntry(c); return `<div class="li card finished h${hue(c.id)}"><span class="blob" aria-hidden="true">${esc(jobIcon(c))}</span><button class="check on" data-act="undone" data-id="${c.id}" aria-label="${esc(c.title)} is done. Put it back"><i>${I.check}</i></button><button class="grow" data-act="chore" data-id="${c.id}"><span class="t">${esc(c.title)}</span><span class="soft">${c.mode === 'each' ? 'Done together' : `Done by ${nameOf(d.member_id).replace('You', 'you')}`}${c.next_due ? `, due again ${near(c.next_due).replace('Tomorrow', 'tomorrow')}` : ''}${waiting[d.of] ? '. Not sent yet' : ''}</span></button>${c.mode === 'each' ? together(c.rotation) : face(d.member_id)}</div>`; };
const choreRow = c => { const late = c.next_due && c.next_due < S.today; return `<div class="li card ${c.next_due > S.today ? 'later' : ''} h${hue(c.id)}"><span class="blob" aria-hidden="true">${esc(jobIcon(c))}</span><button class="check" data-act="done" data-id="${c.id}" aria-label="Mark ${esc(c.title)} done"><i>${I.check}</i></button><button class="grow" data-act="chore" data-id="${c.id}"><span class="t">${esc(c.title)}</span><span class="soft">${turnText(c)}, ${c.repeat_type === 'asneeded' ? (c.last_done ? `last done ${agoText(c.last_done)}` : 'as needed') : late ? `<span class="late">due ${agoText(c.next_due)}</span>` : c.next_due > S.today ? 'due ' + near(c.next_due).replace('Tomorrow', 'tomorrow') : repeatText(c).toLowerCase().replace(/\b(sun|mon|tue|wed|thu|fri|sat)\b/g, x => x[0].toUpperCase() + x.slice(1))}</span></button>${c.points ? `<span class="pts" aria-label="${n(c.points, 'point')}">+${c.points}</span>` : ''}${c.turn ? face(c.turn) : active().length > 1 ? (c.mode === 'each' ? together(c.rotation) : sharedFace(active().map(m => m.id))) : ''}</div>`; };
/* ---------- research topic: one at a time, usually for two weeks ---------- */
const topicNow = () => S.topics.find(t => t.starts <= S.today && t.ends >= S.today), topicNext = () => S.topics.filter(t => t.starts > S.today).at(-1), topicsPast = () => S.topics.filter(t => t.ends < S.today);
const topicDays = t => `${fmt(t.starts, { month: 'short', day: 'numeric' })} to ${fmt(t.ends, { month: 'short', day: 'numeric' })}`;
const topicLeft = t => { const d = gap(t.ends, S.today); return d === 0 ? 'Last day' : `${n(d, 'day')} left`; };
const topicBlock = () => {
  const t = topicNow(), next = topicNext(), open = (x, soft) => `<button class="li flat" data-act="topic" data-id="${x.id}"><span class="grow"><span class="t">${esc(x.title)}</span><span class="soft">${soft}</span></span>${I2('right')}</button>`;
  return block('Research topic', `${t || next ? `<div class="list topic">${t ? open(t, `Through ${fmt(t.ends, { weekday: 'short', month: 'short', day: 'numeric' })}, ${topicLeft(t).toLowerCase()}`) : ''}${next && (!t || gap(t.ends, S.today) < 4) ? open(next, `Next up, starts ${near(next.starts).replace('Tomorrow', 'tomorrow')}`) : ''}</div>` : ''}${!t && !next ? `<button class="btn wide" data-act="new-topic">${S.topics.length ? 'Pick the next topic' : 'Pick a topic for the next two weeks'}</button>` : t && !next && gap(t.ends, S.today) < 4 ? '<button class="btn wide" style="margin-top:10px" data-act="new-topic">Pick the next topic</button>' : ''}`);
};
const withLinks = s => esc(s).replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)]/g, u => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u.replace(/^https?:\/\/(www\.)?/, '').slice(0, 60)}</a>`);
const topicSheet = t => { const now = topicNow() === t, next = topicNext(), past = topicsPast().filter(x => x !== t); openSheet(t.title, `<p class="soft" style="margin-bottom:14px">${topicDays(t)}${now ? `, ${topicLeft(t).toLowerCase()}` : ''}</p>${t.notes ? `<p class="topicnotes">${withLinks(t.notes)}</p>` : '<p class="soft">No notes yet. Add questions to look into, links, or what you find out.</p>'}<button class="btn main wide" style="margin:18px 0 10px" data-act="edit-topic" data-id="${t.id}">${t.notes ? 'Edit topic and notes' : 'Add notes'}</button>
  ${now ? next ? `<button class="btn wide" data-act="topic" data-id="${next.id}">Next up: ${esc(next.title)}</button>` : '<button class="btn wide" data-act="new-topic">Pick the next topic</button>' : ''}${past.length ? `<div style="margin-top:26px">${block('Past topics', `<div class="list">${past.map(x => `<button class="li" data-act="topic" data-id="${x.id}"><span class="grow"><span class="t">${esc(x.title)}</span><span class="soft">${topicDays(x)}</span></span>${I2('right')}</button>`).join('')}</div>`)}</div>` : ''}`); };
const topicForm = t => { const last = S.topics[0], e = t || (s => ({ title: '', notes: '', starts: s, ends: plus(s, 13) }))(last && last.ends >= S.today ? plus(last.ends, 1) : S.today); openSheet(t ? 'Edit topic' : topicNow() ? 'Next topic' : 'New topic', `<form id="topic-form" data-id="${t?.id || ''}"><label class="f">Topic<input name="title" required maxlength="120" value="${esc(e.title)}" placeholder="What do you want to learn about?" autocomplete="off"></label><div class="two"><label class="f">First day<input type="date" name="starts" required value="${e.starts}"></label><label class="f">Last day<input type="date" name="ends" required value="${e.ends}"></label></div><label class="f">Notes<textarea name="notes" rows="7" maxlength="8000" placeholder="Questions, links, what you find out">${esc(e.notes)}</textarea></label><p class="err" role="alert"></p><button class="btn main wide">Save topic</button>${t ? `<button type="button" class="btn wide danger" data-act="del-topic" data-id="${t.id}">Delete topic</button>` : ''}</form>`); };
// Moving the first day keeps the same number of days.
document.addEventListener('change', e => { const f = e.target.form; if (f?.id !== 'topic-form' || e.target.name !== 'starts' || !e.target.value) return; const was = e.target.defaultValue; if (f.ends.value) f.ends.value = plus(e.target.value, gap(f.ends.value, was)); e.target.defaultValue = e.target.value; });
const block = (title, body, right = '') => `<section class="block"><header><h2>${title}</h2>${right}</header>${body}</section>`;
const picks = (name, opts, sel, type = 'radio') => `<div class="picks">${opts.map(([v, l, pic = '']) => `<label><input type="${type}" name="${name}" value="${esc(v)}" ${[].concat(sel).map(String).includes(String(v)) ? 'checked' : ''}><span>${pic}${esc(l)}</span></label>`).join('')}</div>`;
const options = (opts, sel) => opts.map(([v, l]) => `<option value="${esc(v)}" ${v === sel ? 'selected' : ''}>${esc(l)}</option>`).join('');
const top = (t, right = '', extra = '') => { const h = ui.tab === 'today' && S.settings.house_photo; return `<header class="band ${h ? 'photo' : ''}" ${h ? `style="--photo:url(/images/${esc(h)})"` : ''}><div class="top"><h1>${t}</h1>${right}</div>${extra}</header>`; };

// Whose chores to show. Starts on whoever is using this device.
const whose = (list, any = list.length) => {
  const all = active(), want = ui.whose[ui.tab], pick = want === 'all' || all.some(m => m.id === want) ? want : me, order = [me, ...all.map(m => m.id).filter(id => id !== me)], of = id => id === 'all' ? list : list.filter(c => isFor(c, id)), label = id => id === me ? 'Yours' : esc(who(id).name);
  const chips = all.length > 1 && any ? `<div class="chips" role="group" aria-label="Whose chores">${[...order.map(id => [id, label(id), face(id)]), ['all', 'Everyone', '']].map(([id, l, f]) => `<button class="chip whose" data-act="whose" data-id="${id}" aria-pressed="${id === pick}">${f}${l} <span>${of(id).length}</span></button>`).join('')}</div>` : '';
  return { pick, order, label, chips, shown: of(pick), all };
};
// Today's chores for one person, theirs first and then ones anyone can do. "Everyone" groups them by person.
const todayChores = due => {
  const { pick, order, label, chips, all } = whose(due), p = who(pick);
  const cards = l => `<div class="cards">${l.map(choreRow).join('')}</div>`, list = pick === 'all' ? due : [...due.filter(c => c.turn === pick), ...due.filter(c => c.mode === 'each' && isFor(c, pick)), ...due.filter(c => !c.turn && c.mode !== 'each')], done = S.done_today.filter(d => pick === 'all' || d.member_id === pick).length;
  const body = !list.length ? `<div class="allclear"><span aria-hidden="true">${S.chores.length ? '🎉' : '🧹'}</span><p>${!S.chores.length ? 'No chores yet. Add your first one from the Chores tab.' : !due.length ? 'All clear! Nothing left for today.' : pick === me ? 'You’re all done for today!' : `${esc(p.name)} is all done for today!`}</p></div>`
    : pick !== 'all' ? cards(list) : [...order.map(id => [label(id), list.filter(c => c.turn === id)]), [bothText(), list.filter(c => c.mode === 'each')], [eitherText(), list.filter(c => c.mode !== 'each' && (!c.turn || !all.some(m => m.id === c.turn)))]].filter(([, l]) => l.length).map(([t, l]) => `<h3 class="whosehd">${t}</h3>${cards(l)}`).join('');
  return block('Chores', chips + body, done ? `<span class="soft">${done} done today</span>` : '');
};
const thawPrompt = () => { const l = S.plan.filter(p => p.meats?.length && !p.thaw_out && !p.skipped && p.date <= plus(S.today, S.settings.thaw_lead)); return l.length ? `<div class="prompt"><span class="grow">Take the ${[...new Set(l.flatMap(p => p.meats))].join(' and ')} out of the freezer for ${esc(l.map(p => p.title).join(' and '))}</span><button class="btn" data-act="thawed" data-ids="${l.map(p => p.id).join(' ')}">It’s out</button></div>` : ''; };

/* ---------- store prices ---------- */
const storeOf = id => esc(S.stores.find(s => s.id === id)?.name || 'Smith’s'), linked = () => S.kroger?.store ? S.kroger.store_id : null;
// Live prices are only for the connected store, so items meant for another store show none.
const priceOf = i => i.shelf?.price && [S.settings.all_store, linked()].includes(i.store_id) ? i.shelf : null;
const priceTag = p => p.was ? `<b class="tag sale">Sale ${cash(p.price)}</b> <s>${cash(p.was)}</s>` : `<b>${cash(p.price)}</b>`;
const priceLine = i => { const p = priceOf(i); return p ? `<span class="prices">${priceTag(p)}${p.size ? ` <span>for ${esc(p.size)}</span>` : ''}</span>` : ''; };
// Amazon has no prices we can show, so this opens its own search for the item.
const amazonUrl = name => 'https://www.amazon.com/s?k=' + encodeURIComponent(name.trim());
const amazonLink = (i, cls) => `<a class="${cls}" data-amazon href="${esc(amazonUrl(i.name))}" target="_blank" rel="noopener noreferrer" aria-label="Find ${esc(i.name)} on Amazon">Find on Amazon</a>`;
const atAmazon = i => /amazon/i.test(S.stores.find(s => s.id === i.store_id)?.name || '');
const priceBlock = i => {
  if (!linked()) return ''; const h = i.shelf, name = storeOf(linked()) === 'All Items' ? 'Smith’s' : storeOf(linked());
  return `<div class="f">Price at ${name}<div class="list"><div class="li flat"><span class="grow"><span class="soft">${h?.price ? `${esc(h.name)}${h.size ? `, ${esc(h.size)}` : ''}${h.aisle ? `. ${esc(h.aisle)}` : ''}` : h?.none ? 'No clear match. Pick the product you buy.' : 'Looking up the price…'}</span>${h?.price ? `<span class="prices">${priceTag(h)}</span>` : ''}</span><button type="button" class="btn" data-act="match" data-id="${i.id}">${h?.price ? 'Change' : 'Pick'}</button></div></div></div>`;
};
async function matchSheet(i, look = i.name) {
  openSheet(i.name, '<p class="soft">Looking at what the store carries…</p>'); const mark = ui.sheet = { match: 1 }; let l; try { l = (await api('POST', '/kroger/choices', { name: look }, 25000)).products; } catch (e) { return openSheet(i.name, `<p>${esc(e.message)}</p>`); }
  if (ui.sheet !== mark) return; openSheet('Which one do you buy?', `<form id="match-form" data-key="${esc(i.key)}" data-name="${esc(i.name)}"><label class="f">Search the store<input name="look" type="search" required maxlength="120" autocomplete="off" enterkeyhint="search" value="${esc(look)}"></label><p class="err" role="alert"></p><button class="btn wide" style="margin-bottom:16px">Search</button></form>` + (l.length ? `<div class="list">${l.map(p => `<button class="li" data-act="pick-match" data-id="${esc(p.id)}" data-key="${esc(i.key)}"><span class="grow"><span class="t">${esc(p.name)}</span><span class="soft">${esc(p.size)}</span></span><span class="prices">${p.sale ? `<b class="tag sale">${cash(p.sale)}</b> <s>${cash(p.price)}</s>` : `<b>${cash(p.price)}</b>`}</span></button>`).join('')}</div><p class="soft" style="margin-top:12px">HomeChore remembers this for “${esc(i.name)}”.</p>` : `<p>The store has nothing for “${esc(look)}”. Try a simpler or different name.</p>`));
}
const krogerSheet = () => openSheet('Connect Smith’s', `<p style="margin-bottom:12px">Smith’s belongs to Kroger, which shares its prices for free. You need your own key, and it takes about five minutes.</p><ol class="steps" style="margin-bottom:18px"><li>Go to <a href="https://developer.kroger.com" target="_blank" rel="noopener">developer.kroger.com</a> and make a free account.</li><li>Open <b>Manage</b>, then <b>Apps</b>, then <b>Register</b>. The name can’t include “Kroger”. Pick <b>Production</b> as the environment.</li><li>Include the <b>Products</b> and <b>Locations</b> APIs.</li><li>Copy the Client ID and Client Secret into the boxes here. The secret is only shown once.</li></ol>
  <form id="kroger-form"><label class="f">Client ID<input name="client_id" required autocomplete="off" autocapitalize="off" spellcheck="false"></label><label class="f">Client Secret<input name="client_secret" type="password" required autocomplete="off"></label><label class="f">ZIP code<input name="zip" inputmode="numeric" pattern="\\d{5}" maxlength="5" required autocomplete="postal-code"></label><p class="err" role="alert"></p><button class="btn main wide">Find my store</button><p class="soft">These stay on your server.</p></form>`);
const zipSheet = () => openSheet('Pick your Smith’s', `<p style="margin-bottom:12px">Prices are already connected on this server. Just find the store you shop at.</p><form id="kroger-form"><label class="f">ZIP code<input name="zip" inputmode="numeric" pattern="\\d{5}" maxlength="5" required autocomplete="postal-code"></label><p class="err" role="alert"></p><button class="btn main wide">Find my store</button></form>`);
const storesSheet = l => openSheet('Which store do you use?', `<div class="list">${l.map(x => `<button class="li" data-act="use-store" data-id="${esc(x.id)}" data-name="${esc(x.name)}" data-chain="${esc(x.chain)}" data-address="${esc(x.address)}"><span class="grow"><span class="t">${esc(x.name)}</span><span class="soft">${esc(x.address)}</span></span>${I2('right')}</button>`).join('')}</div>`);

/* ---------- screens ---------- */
const V = {
  today() {
    const din = planFor(S.today, 'dinner').filter(p => !p.skipped), lun = planFor(S.today, 'lunch').filter(p => !p.skipped), needMain = din.length && din[0].extra, sides = din.slice(1).map(p => esc(p.title)).join(', ').replace(/, ([^,]*)$/, ' and $1'), due = dueChores(), open = S.items.filter(i => !i.checked_at).length;
    const main = din[0], r = main && recipe(main.recipe_id);
    const hero = main ? `<button class="tonight-btn" data-act="meal" data-id="${main.id}" aria-label="Tonight: ${esc(main.title)}">${r?.image ? plate(r) : `<span class="plate named">${esc(main.title)}</span>`}</button><div><p class="soft">Tonight’s dinner</p>${r?.image ? `<h2>${esc(main.title)}</h2>` : ''}${sides ? `<p class="with">with ${sides}</p>` : ''}${r?.total_min ? `<p class="soft">Takes ${mins(r.total_min)}</p>` : ''}</div><button class="btn" data-act="pick" data-date="${S.today}" data-meal="dinner">${needMain ? 'Pick a main meal' : 'Add a side'}</button>`
      : `<button data-act="pick" data-date="${S.today}" data-meal="dinner" class="plate empty">What’s for<br>dinner?</button><button class="btn main" data-act="pick" data-date="${S.today}" data-meal="dinner">Pick tonight’s dinner</button>`;
    return top(fmt(S.today, { weekday: 'long', month: 'short', day: 'numeric' }), `<button class="icon" data-act="settings" aria-label="Settings">${I.gear}</button>`, `<div class="crew">${active().slice(0, 5).map(m => face(m.id)).join('')}${active().length > 5 ? `<b class="face more">+${active().length - 5}</b>` : ''}<span>${hello(due)}</span></div>`) +
      (!store.get('noprompt') && (!who(me).photo || !S.settings.house_photo) ? `<div class="prompt"><span class="grow">Make it yours</span>${who(me).photo ? '' : '<button class="btn" data-act="photo" data-kind="me">Add your photo</button>'}${S.settings.house_photo ? '' : '<button class="btn" data-act="photo" data-kind="house">Add a house photo</button>'}<button class="icon" data-act="noprompt" aria-label="Hide this">${I.x}</button></div>` : '') +
      (S.drive?.stale ? `<div class="prompt"><span class="grow">HomeChore hasn’t been copied to the backup drive in over 3 days. ${esc(S.drive.ok ? 'Check that the server is on at night.' : S.drive.message)}</span></div>` : '') + thawPrompt() + `<div class="home"><div><div class="tonight">${hero}</div>${topicBlock()}</div><div>` +
      todayChores(due) +
      block('Also today', `<div class="list"><button class="li flat" ${lun[0] ? `data-act="meal" data-id="${lun[0].id}"` : `data-act="pick" data-date="${S.today}" data-meal="lunch"`}><span class="grow"><span class="t">Lunch</span><span class="soft">${lun.length ? lun.map(p => esc(p.title)).join(' and ') : 'Nothing planned'}</span></span>${I2('right')}</button><a class="li flat" href="#shopping" style="color:inherit;text-decoration:none"><span class="grow"><span class="t">Shopping list</span><span class="soft">${open ? n(open, 'item') + ' to buy' : 'Empty'}</span></span>${I2('right')}</a></div>`) + '</div></div>';
  },
  chores() {
    const seg = `<div class="seg">${[['todo', 'To do'], ['history', 'History'], ['scores', 'Scores']].map(([k, l]) => `<button data-act="ctab" data-id="${k}" aria-pressed="${ui.chores === k}">${l}</button>`).join('')}</div>`;
    let body, picker = '';
    if (ui.chores === 'todo') {
      const w = whose(S.chores.filter(c => !doneEntry(c)), S.chores.length), fin = S.chores.filter(c => { const d = doneEntry(c); return d && (w.pick === 'all' || isFor(c, w.pick) || d.member_id === w.pick); }); picker = w.chips;
      const g = [['Overdue', c => c.next_due && c.next_due < S.today], ['Today', c => c.next_due === S.today], ['Whenever', c => !c.next_due], ['Tomorrow', c => c.next_due === plus(S.today, 1)], ['Coming up', c => c.next_due > plus(S.today, 1)]].map(([t, f]) => [t, w.shown.filter(f)]).filter(([, l]) => l.length);
      body = !g.length && !fin.length && S.chores.length ? `<div class="empty-note"><h2>Nothing here</h2><p>${w.pick === me ? 'You don’t' : `${esc(who(w.pick).name)} doesn’t`} have any chores. Tap Everyone to see the rest.</p></div>` : g.length || fin.length ? g.map(([t, l]) => block(t, `<div class="cards">${l.map(choreRow).join('')}</div>`)).join('') + (fin.length ? block('Done today', `<div class="cards">${fin.map(doneRow).join('')}</div>`) : '') : `<div class="empty-note"><h2>No chores yet</h2><p>Add things like dishes, trash or laundry, and choose how often each one comes back.</p><button class="btn main" data-act="new-chore">Add a chore</button><br><button class="btn" data-act="examples">Try some examples</button></div>`;
    } else if (ui.chores === 'history') body = !ui.hist ? '<p class="soft">Loading…</p>' : !ui.hist.rows.length ? '<div class="empty-note"><h2>Nothing finished yet</h2><p>Finished chores show up here. You can fix or remove any of them.</p></div>' :
      '<p class="soft" style="margin-bottom:16px">Tap an entry to change who did it, or to remove it.</p>' + [...new Set(ui.hist.rows.map(r => r.done_on))].map(d => block(near(d), `<div class="list">${ui.hist.rows.filter(r => r.done_on === d).map(r => r.removed_at ? `<div class="li gone">${face(r.member_id)}<span class="grow"><span class="t">${esc(r.title)}</span><span class="soft">Removed by ${nameOf(r.removed_by).replace('You', 'you')}</span></span></div>` : `<button class="li" data-act="entry" data-id="${r.id}">${face(r.member_id)}<span class="grow"><span class="t">${esc(r.title)}</span><span class="soft">${nameOf(r.member_id)}${r.edited_at ? `, changed by ${nameOf(r.edited_by).replace('You', 'you')}` : r.logged_by && r.logged_by !== r.member_id ? `, logged by ${nameOf(r.logged_by).replace('You', 'you')}` : ''}</span></span>${r.points ? `<span class="pts">+${r.points}</span>` : ''}</button>`).join('')}</div>`)).join('') + (ui.hist.next ? '<button class="btn wide" data-act="more-hist">Show older</button>' : '');
    else body = !ui.scores ? '<p class="soft">Loading…</p>' : [['This week', 'week'], ['This month', 'month'], ['All time', 'all']].map(([t, k]) => {
      const sc = ui.scores[k], max = Math.max(1, ...Object.values(sc).map(x => x.points));
      return block(t, `<div class="list">${S.members.filter(m => m.active || sc[m.id]).sort((a, b) => (sc[b.id]?.points || 0) - (sc[a.id]?.points || 0)).map(m => `<div class="score"><div><span class="who">${face(m.id)}${sc[m.id]?.points && sc[m.id].points === max && Object.values(sc).filter(x => x.points === max).length === 1 ? '<em aria-label="In the lead">👑</em>' : ''}</span><span>${esc(m.name)} <span class="soft">${n(sc[m.id]?.count || 0, 'chore')}</span></span><strong>${sc[m.id]?.points || 0}</strong></div><div class="bar"><i class="c${m.color % 8}" style="width:${(sc[m.id]?.points || 0) / max * 100}%"></i></div></div>`).join('')}</div>`);
    }).join('');
    return top('Chores', `<button class="icon fill" data-act="new-chore" aria-label="Add a chore">${I.plus}</button>`) + seg + (S.chore_pack && ui.chores === 'todo' ? `<div class="prompt"><span class="grow">${n(S.chore_pack.count, 'chore')} from Flatastic ready to add</span><button class="btn" data-act="pack">Add them</button></div>` : '') + (S.chores.some(c => c.example) && ui.chores === 'todo' ? '<div class="prompt"><span class="grow">Some of these are examples to play with. Ones you edit become yours.</span><button class="btn" data-act="clear-examples">Clear examples</button></div>' : '') + (ui.chores === 'history' ? body : `${picker}<div class="cols">${body}</div>`);
  },
  meals() {
    const from = plus(weekStart(S.today), ui.week * 7), to = plus(from, ui.span - 1), days = Array.from({ length: ui.span }, (_, i) => plus(from, i));
    const inRange = S.plan.filter(p => p.date >= S.today && p.date >= from && p.date <= to && !p.skipped), unlisted = inRange.filter(p => p.recipe_id && !p.listed_at && !recipe(p.recipe_id)?.empty);
    const row = p => `<button class="meal ${p.skipped ? 'skip' : ''} ${p.extra ? 'extra' : ''}" data-act="meal" data-id="${p.id}">${plate(recipe(p.recipe_id) || p)}<span>${esc(p.title)}</span>${p.listed_at ? `<span class="tick" role="img" aria-label="On the shopping list">${I.check}</span>` : ''}</button>`;
    const spend = S.plan.filter(p => p.date >= from && p.date <= to && !p.skipped).reduce((t, p) => { const r = recipe(p.recipe_id); return t + (r?.per ? r.per * (p.servings || r.servings || 4) : 0); }, 0);
    const snacks = S.plan.filter(p => p.meal === 'snack' && p.date >= from && p.date <= to), slot = (d, m) => { const ps = planFor(d, m), mains = ps.filter(p => !p.extra); return `<div class="slot"><span class="soft">${m === 'lunch' ? 'Lunch' : 'Dinner'}</span><div class="meals">${mains.map(p => row(p) + `<div class="subs">${ps.filter(x => x.extra && (x.main_id === p.id || (p === mains[0] && !mains.some(y => y.id === x.main_id)))).map(row).join('')}<button class="addside" data-act="side" data-date="${d}" data-meal="${m}" data-main="${p.id}" aria-label="Add a side to ${esc(p.title)}">Add a side</button></div>`).join('') || (ps.length ? `<button class="addmeal" data-act="pick" data-date="${d}" data-meal="${m}">Pick a main meal</button><div class="subs">${ps.map(row).join('')}</div>` : '') || `<button class="addmeal" data-act="pick" data-date="${d}" data-meal="${m}" aria-label="Add ${m} for ${near(d)}">Add</button>`}</div></div>`; };
    const openDinner = days.some(d => d >= S.today && !hasMain(d, 'dinner'));
    return top('Meals', `<div class="seg" style="margin:0;width:164px">${[[7, '1 week'], [14, '2 weeks']].map(([v, l]) => `<button data-act="span" data-id="${v}" aria-pressed="${ui.span === v}">${l}</button>`).join('')}</div>`) +
      `<div class="pager"><button class="icon" data-act="week" data-id="-1" aria-label="Earlier">${I.left}</button><h2>${fmt(from, { month: 'short', day: 'numeric' })} to ${fmt(to, { month: 'short', day: 'numeric' })}</h2><button class="icon" data-act="week" data-id="1" aria-label="Later">${I.right}</button></div>${spend ? `<p class="spend">About <b>${cash(spend)}</b> planned for ${ui.span === 7 ? 'this week' : 'these two weeks'}</p>` : ''}` +
      `<div class="week">${days.map(d => `<section class="day ${d === S.today ? 'now' : d < S.today ? 'past' : ''}"><h3>${fmt(d, { weekday: 'long' })} <span>${d === S.today ? 'today' : fmt(d, { month: 'short', day: 'numeric' })}</span></h3>${slot(d, 'lunch')}${slot(d, 'dinner')}</section>`).join('')}<section class="day snacks"><h3>Snacks <span>for ${ui.span === 7 ? 'the week' : 'both weeks'}</span></h3><div class="snacklist">${snacks.map(row).join('')}</div><button class="addmeal" data-act="pick" data-date="${plus(from, 6)}" data-meal="snack">Add a snack</button></section></div>` +
      `<div class="foot">${unlisted.length ? `<button class="btn main wide" data-act="list-week" data-from="${from < S.today ? S.today : from}" data-to="${to}">Add ingredients for ${n(unlisted.length, 'recipe')}</button>` : ''}${openDinner && to >= S.today ? `<button class="btn wide" data-act="fill" data-from="${from}" data-to="${to}">Suggest dinners for open days</button>` : ''}</div>`;
  },
  recipes() {
    const F = { all: () => true, fav: r => r.favorite, new: r => !r.times, old: r => r.last_had && gap(S.today, r.last_had) >= 30, quick: r => r.total_min && r.total_min <= 30, ai: r => r.stand_in, bare: r => r.bare, cheap: r => r.per && !r.rough && r.per <= mid * .8 && isMeal(r), healthy: r => r.health === 'Healthy', ...Object.fromEntries(S.tags.map(t => [t, r => r.tags.includes(t)])) }, bare = S.recipes.filter(r => r.bare).length, pers = S.recipes.filter(r => r.per && !r.rough && isMeal(r)).map(r => r.per).sort((a, b) => a - b), mid = pers[pers.length >> 1] || 0, inUse = S.tags.filter(t => S.recipes.some(r => r.tags.includes(t))), q = ui.rq.toLowerCase();
    if (ui.rf === 'bare' && !bare) ui.rf = 'all'; const list = S.recipes.filter(F[ui.rf] || F.all).filter(r => !q || (r.title + ' ' + r.source_name).toLowerCase().includes(q));
    return top('Recipes', `<button class="icon fill" data-act="new-recipe" aria-label="Add a recipe">${I.plus}</button>`) +
      (S.importing ? `<div class="prompt" role="status"><span class="grow">Getting recipes from the web: ${S.importing.done} of ${S.importing.total}</span></div>` : bare && ui.rf !== 'bare' ? `<div class="prompt"><span class="grow">${n(bare, 'recipe')} couldn’t be read from ${bare === 1 ? 'its website' : 'their websites'}. The ${bare === 1 ? 'link is' : 'links are'} saved.</span><button class="btn" data-act="rf" data-id="bare">Show</button><button class="btn" data-act="retry-recipes">Try again</button></div>` : '') +
      (S.recipes.length ? `<input type="search" id="rq" placeholder="Search ${n(S.recipes.length, 'recipe')}" aria-label="Search recipes" value="${esc(ui.rq)}" style="margin-bottom:12px" autocomplete="off"><div class="chips">${[['all', 'All'], ...inUse.map(t => [t, TAG[t][1]]), ['fav', 'Favorites'], ['old', 'Not in a month'], ['new', 'Never had'], ['healthy', 'Healthy'], ['cheap', 'Costs less'], ['quick', '30 min or less'], ...(S.recipes.some(r => r.stand_in) ? [['ai', 'AI recipes']] : []), ...(bare ? [['bare', 'Link only']] : [])].map(([k, l]) => `<button class="chip" data-act="rf" data-id="${k}" aria-pressed="${ui.rf === k}">${l}</button>`).join('')}</div>` : '') +
      (list.length ? `<div class="list rgrid">${list.map(r => `<button class="li" data-act="recipe" data-id="${r.id}">${plate(r)}<span class="grow"><span class="t">${esc(r.title)}</span><span class="soft">${isItem(r) ? `<b class="tag">Snack</b> ${storeName(r.store_id) ? 'From ' + esc(storeName(r.store_id)) : 'Just buy it'}` : ''}${isItem(r) ? '' : isMeal(r) ? '' : `<b class="tag">${tagText(r)}</b> `}${isItem(r) ? '' : r.last_had ? 'Last had ' + agoText(r.last_had) : 'Never had'}${r.total_min ? ', takes ' + mins(r.total_min) : ''}${worth(r) ? `<span class="worth">${worth(r)}</span>` : ''}</span></span>${r.favorite ? `<span class="late" role="img" aria-label="Favorite">${I2('heart', 'fill:currentColor')}</span>` : ''}</button>`).join('')}</div>`
        : S.recipes.length ? '<div class="empty-note"><h2>No matches</h2><p>Try a different search or filter.</p></div>' : `<div class="empty-note"><h2>Your recipe box is empty</h2><p>Paste a link from a recipe website and HomeChore pulls in the ingredients and steps.</p><button class="btn main" data-act="new-recipe">Add a recipe</button></div>`);
  },
  shopping() {
    const every = S.settings.all_store, sum = l => { const k = l.filter(i => priceOf(i)); return k.length ? `<p class="spend">About <b>${cash(k.reduce((t, i) => t + priceOf(i).cost, 0))}</b>${k.length < l.length ? ` for ${k.length} of ${n(l.length, 'item')}` : ` for ${n(l.length, 'item')}`}</p>` : ''; }; if (!S.stores.some(s => s.id === ui.store)) ui.store = every;
    const inList = id => i => id === every || i.store_id === id, mine = S.items.filter(inList(ui.store)), open = mine.filter(i => !i.checked_at), got = mine.filter(i => i.checked_at).sort((a, b) => b.checked_at - a.checked_at);
    const li = i => `<div class="li ${i.checked_at ? 'bought' : ''}${!i.checked_at && atAmazon(i) ? ' withlink' : ''}"><button class="check sq ${i.checked_at ? 'on' : ''}" data-act="tick" data-id="${i.id}" role="checkbox" aria-checked="${!!i.checked_at}" aria-label="${esc(i.name)}"><i>${I.check}</i></button><button class="grow" data-act="item" data-id="${i.id}"><span class="t">${esc(i.name)}${i.optional ? ' ' + OPT : ''}${ui.store === every && i.store_id !== every ? ` <b class="tag">${esc(S.stores.find(s => s.id === i.store_id)?.name)}</b>` : ''}</span>${i.sources.length && !i.checked_at ? `<span class="soft">For ${i.sources.map(esc).join(', ')}</span>` : ''}${i.checked_at ? '' : priceLine(i)}</button><button class="amt" data-act="item" data-id="${i.id}" aria-label="Change amount of ${esc(i.name)}">${esc(i.amount_text) || (i.checked_at ? '' : '<i>Amount</i>')}</button>${!i.checked_at && atAmazon(i) ? amazonLink(i, 'findit') : ''}</div>`;
    return top('Shopping') + `<div class="chips" role="group" aria-label="Store">${S.stores.map(s => { const c = S.items.filter(i => inList(s.id)(i) && !i.checked_at).length; return `<button class="chip" data-act="store" data-id="${s.id}" aria-pressed="${s.id === ui.store}">${esc(s.name)}${c ? ` (${c})` : ''}</button>`; }).join('')}<button class="chip" data-act="new-store">Add store</button></div>` +
      `<form class="add" id="quick" style="display:flex"><input id="qi" name="text" placeholder="Add an item, like 2 lb chicken" aria-label="Add an item" autocomplete="off" enterkeyhint="done" maxlength="160"><button class="btn main" aria-label="Add items">${I.plus}</button></form><div id="again">${againHtml($('#qi')?.value || '')}</div>${sum(open)}` +
      (open.length ? `<div class="cols">${S.sections.map(sec => [sec, open.filter(i => i.section === sec)]).filter(([, l]) => l.length).map(([sec, l]) => block(esc(secName(sec)), `<div class="list">${l.map(li).join('')}</div>`)).join('')}</div>` : `<div class="empty-note"><h2>${got.length ? 'All done here' : 'Nothing on this list'}</h2><p>${got.length ? 'Clear the bought items when you’re home.' : 'Type an item above, or plan a meal and its ingredients show up here.'}</p></div>`) +
      (got.length ? block('In the cart', `<div class="list">${got.map(li).join('')}</div><button class="btn wide" style="margin-top:10px" data-act="clear">Clear ${n(got.length, 'bought item')}</button><p class="soft" style="margin-top:8px;text-align:center">These clear themselves after 12 hours.</p>`) : '');
  }
};
// The plus button: something new on top, everything bought before underneath. It stays open so several can go on at once.
const addSheet = () => {
  openSheet('Add to the list', `<form id="add-form"><label class="f">Item<input id="aq" name="name" maxlength="120" placeholder="Search or type something new" autocomplete="off" enterkeyhint="done"></label><div class="f" role="group" aria-label="Amount">Amount<div class="addamt"><div class="step mini"><button type="button" data-act="bump" data-id="-1" aria-label="One less">${I.minus}</button><input name="qty" type="number" inputmode="decimal" min="0" max="999" step="any" value="1" aria-label="Amount"><button type="button" data-act="bump" data-id="1" aria-label="One more">${I.plus}</button></div><select name="unit" aria-label="Unit">${options(UNITS.map(u => [u, u || 'No unit']), '')}</select></div></div><p class="err" role="alert"></p><button class="btn main wide">Add to the list</button></form><div id="past"></div>`);
  ui.sheet = { add: 1 }; drawPast();
};
function drawPast() {
  const box = $('#past'); if (!box) return; const t = $('#aq').value.trim().toLowerCase(), every = S.settings.all_store, open = new Map(S.items.filter(i => !i.checked_at).map(i => [i.key || i.name.toLowerCase(), i]));
  const hits = (S.known || []).filter(k => t ? k.name.toLowerCase().includes(t) : k.times > 0).slice(0, t ? 20 : 80), shop = id => id !== every && S.stores.find(s => s.id === id)?.name;
  box.innerHTML = hits.length ? `<h3 style="margin:26px 2px 10px">${t ? 'You’ve had these before' : 'Bought before'}</h3><div class="list">${hits.map(k => { const i = open.get(k.key) || open.get(k.name.toLowerCase()), plain = i && !i.sources.length && i.amounts.length === 1 && !i.amounts[0].u;
    return `<div class="li flat"><span class="grow"><span class="t">${esc(k.name)}</span>${i ? `<span class="soft">On the list${plain ? '' : i.amount_text ? `, ${esc(i.amount_text)}` : ''}</span>` : shop(k.store_id) ? `<span class="soft">${esc(shop(k.store_id))}</span>` : ''}</span>${plain ? `<span class="step mini"><button type="button" data-act="past-n" data-id="${i.id}" data-n="${i.amounts[0].q - 1}" aria-label="One less ${esc(k.name)}">${I.minus}</button><b>${esc(i.amount_text)}</b><button type="button" data-act="past-n" data-id="${i.id}" data-n="${i.amounts[0].q + 1}" aria-label="One more ${esc(k.name)}">${I.plus}</button></span>` : i ? `<span class="soft" aria-hidden="true">${I2('check')}</span>` : `<button type="button" class="btn" data-act="past" data-id="${esc(k.key)}" aria-label="Add ${esc(k.name)}">Add</button>`}</div>`; }).join('')}</div>` : t ? '' : '<p class="soft" style="margin-top:22px">Things you buy show up here, ready to add again.</p>';
}
// Things you've bought before: matches while typing, regulars when the box is empty.
function againHtml(q) {
  const t = q.trim().toLowerCase().replace(/^[\d\s./½¼¾]+/, ''), on = new Set(S.items.filter(i => !i.checked_at).map(i => i.key)), every = S.settings.all_store, shop = id => S.stores.find(s => s.id === id && id !== every)?.name;
  const hits = (S.known || []).filter(k => !on.has(k.key) && (t ? k.name.toLowerCase().split(' ').some(w => w.startsWith(t)) || k.name.toLowerCase().startsWith(t) : k.times > 0 && (ui.store === every || k.store_id === ui.store))).slice(0, t ? 5 : 8);
  if (!hits.length) return '';
  return t ? `<div class="list matches">${hits.map(k => `<button class="li flat" data-act="again" data-id="${esc(k.key)}"><span class="grow t">${esc(k.name)}</span>${shop(k.store_id) ? `<b class="tag">${esc(shop(k.store_id))}</b>` : ''}${I2('plus')}</button>`).join('')}</div>` : `<div class="againrow"><h3>Buy again</h3><div class="chips">${hits.map(k => `<button class="chip" data-act="again" data-id="${esc(k.key)}">${esc(k.name)}</button>`).join('')}</div></div>`;
}
function I2(k, st = '') { return I[k].replace('<svg', `<svg width="20" height="20" style="flex:none;${st}"`); }

const hello = due => { const mine = due.filter(c => isFor(c, me)).length; return mine ? `${n(mine, 'chore')} waiting for you` : S.done_today.length ? 'Look at this place shine' : 'Nothing on your plate'; };
function render() {
  if (gate) return drawGate(); $('#gate')?.remove(); document.body.classList.remove('out');
 if (ui.sheet?.add) drawPast();
  if (shared && S?.members.length && who(me)?.active) setTimeout(() => shared && openShared());
  if (ui.hold) { ui.dirty = true; return; } // let a finishing chore take its bow first
  document.body.dataset.tab = S?.members.length && who(me)?.active ? ui.tab : 'today';
  const v = $('#view'), nav = $('#tabs');
  if (!S) { nav.hidden = true; v.innerHTML = `<div class="welcome"><img src="/icon-192.png" alt=""><h1>HomeChore</h1><p>${online ? 'Loading…' : 'Can’t reach your home server. Check that Tailscale is connected, then try again.'}</p>${online ? '' : '<button class="btn main" data-act="retry">Try again</button>'}</div>`; return; }
  if (!S.members.length) { nav.hidden = true; if (!$('#setup')) v.innerHTML = `<div class="welcome"><img src="/icon-192.png" alt=""><h1>Who lives here?</h1><p class="soft">Chores, turns and points go by name. You can add more people later in settings.</p><form id="setup"><label class="f">Your name<input name="names" required maxlength="30" autocomplete="off"></label><label class="f">Who else?<input name="names" maxlength="30" autocomplete="off"></label><button type="button" class="btn" data-act="another">Add another person</button><p class="err" role="alert"></p><button class="btn main">Start using HomeChore</button></form></div>`; return; }
  if (!who(me)?.active) { nav.hidden = true; v.innerHTML = `<div class="welcome"><img src="/icon-192.png" alt=""><h1>Who’s using this device?</h1>${active().map(m => `<button class="btn big" data-act="iam" data-id="${m.id}">${face(m.id)}${esc(m.name)}</button>`).join('')}<button class="btn big" data-act="new-me"><span class="face more">${I.plus}</span>Someone new</button></div>`; return; }
  nav.hidden = false;
  const late = dueChores().filter(c => isFor(c, me)).length, buy = S.items.filter(i => !i.checked_at).length;
  nav.innerHTML = [['today', 'Today'], ['chores', 'Chores', late, 'hot'], ['meals', 'Meals'], ['recipes', 'Recipes'], ['shopping', 'Shopping', buy]].map(([k, l, c, cl]) => `<a href="#${k}" ${ui.tab === k ? 'aria-current="page"' : ''}>${I[k]}<span>${l}</span>${c ? `<b class="${cl || ''}">${c > 99 ? '99+' : c}</b>` : ''}</a>`).join('');
  // Redraws can arrive from the other phone, so never lose what's being typed.
  const f = document.activeElement, keep = f && v.contains(f) && f.id ? { id: f.id, v: f.value, s: f.selectionStart, e: f.selectionEnd } : null, qi = $('#qi')?.value, chips = $$('.chips').map(c => c.scrollLeft);
  v.innerHTML = V[ui.tab]();
  if (qi && $('#qi')) $('#qi').value = qi;
  $$('.chips').forEach((c, i) => { if (chips[i]) c.scrollLeft = chips[i]; });
  if (keep && $('#' + keep.id)) { const el = $('#' + keep.id); el.value = keep.v; el.focus({ preventScroll: true }); try { el.setSelectionRange(keep.s, keep.e); } catch { /* not a text field */ } }
}
async function loadChoreTab() {
  try { if (ui.chores === 'history') { const h = await api('GET', '/completions'); ui.hist = h; } if (ui.chores === 'scores') ui.scores = await api('GET', '/scores'); } catch (e) { toast(e.message); }
}
function route() {
  if (location.hash.startsWith('#join=')) { pass = location.hash.slice(6); history.replaceState(null, '', '/'); known = false; refresh(); }
  if (location.hash.startsWith('#import=')) { try { shared = JSON.parse(decodeURIComponent(location.hash.slice(8))); } catch { toast('That recipe didn’t come through. Try again.'); } history.replaceState(null, '', '/#recipes'); }
  const t = location.hash.slice(1); ui.tab = V[t] ? t : 'today'; closeSheet(); render(); scrollTo(0, 0);
  if (ui.tab === 'chores' && S?.members.length) loadChoreTab().then(render);
}

/* ---------- sheets ---------- */
const packSheet = () => { const k = S.chore_pack, m = active(), was = (p, d) => m.some(x => x.id === k.who?.[p]) ? k.who[p] : d, pick = (name, l, d) => !l.length ? `<input type="hidden" name="${name}" value="${d}">` : `<div class="f" role="group" aria-label="Whose are these">Who has these next?<small>${esc(l.join(', '))}</small>${picks(name, m.map(x => [x.id, x.name]), d)}</div>`;
  openSheet(`Add ${n(k.count, 'chore')}`, `<form id="pack-form">${pick('a', k.a, was('a', m[0].id))}${pick('b', k.b, was('b', (m[1] || m[0]).id))}${m.length > 1 ? `<div class="f" role="group" aria-label="Who does them">Who does them${picks('mode', WHO(), 'anyone')}<small>Brushing and flossing are always each person’s own. You can change any chore later.</small></div>` : ''}<p class="err" role="alert"></p><button class="btn main wide">Add them</button><button type="button" class="btn wide" data-act="pack-skip">No thanks</button></form>`); };
const pasteWeek = () => openSheet('Paste a list of meals', `<form id="paste-week"><label class="f">Your list<textarea name="text" rows="9" placeholder="Monday&#10;Lunch: leftovers&#10;Dinner: tacos" required></textarea><small>Put each day on its own line, with its meals under it.</small></label><p class="err" role="alert"></p><button class="btn main wide">Next</button></form>`);
// Shows what was read, so it can be corrected before anything is added.
const weekSheet = r => { const clash = (d, m) => S.plan.find(p => p.date === d && p.meal === m && !p.extra), first = r.days[0].date;
  const box = (d, i, m) => { const c = clash(d.date, m), known = d[m] && S.recipes.some(x => !x.tags.includes('snack') && x.title.toLowerCase() === d[m].toLowerCase()); return `<label class="wk"><span>${m === 'lunch' ? 'Lunch' : 'Dinner'}</span><span class="grow"><input data-day="${i}" data-meal="${m}" value="${esc(d[m])}" maxlength="120" autocomplete="off">${known ? '<small>Uses your saved recipe</small>' : ''}${c && c.title.toLowerCase() !== d[m].toLowerCase() && d[m] ? `<small>Already planned: ${esc(c.title)}</small>` : ''}</span></label>`; };
  const clashes = r.days.some(d => ['lunch', 'dinner'].some(m => d[m] && clash(d.date, m) && clash(d.date, m).title.toLowerCase() !== d[m].toLowerCase()));
  openSheet('Check your meals', `<form id="week-form"><label class="f">First day<input type="date" id="wk-first" value="${first}" required></label>${r.days.map((d, i) => `<h3 class="wkday" data-gap="${gap(d.date, first)}">${fmt(d.date, { weekday: 'long', month: 'short', day: 'numeric' })}</h3>${box(d, i, 'lunch')}${box(d, i, 'dinner')}`).join('')}${r.skipped.length ? `<p class="soft">Left out: ${esc(r.skipped.join(', '))}</p>` : ''}${clashes ? `<div class="list"><label class="sw"><span>Replace meals already planned</span><input type="checkbox" role="switch" name="replace" value="1"></label></div>` : ''}<p class="err" role="alert"></p><button class="btn main wide">Add these meals</button></form>`);
  ui.pasted = r; $('#wk-first').addEventListener('change', e => { if (!e.target.value) return; const by = gap(e.target.value, r.days[0].date), now = [...document.querySelectorAll('#week-form [data-meal]')]; now.forEach(x => { r.days[x.dataset.day][x.dataset.meal] = x.value; }); weekSheet({ ...r, days: r.days.map(d => ({ ...d, date: plus(d.date, by) })) }); }); };
const doneSheet = c => openSheet('Who did it?', `<div class="job h${hue(c.id)}"><span class="blob" aria-hidden="true">${esc(jobIcon(c))}</span><span class="grow"><h3>${esc(c.title)}</h3><span class="soft">${turnText(c)}, ${repeatText(c).replace(/^\w/, x => x.toLowerCase())}${c.points ? ', ' + n(c.points, 'point') : ''}</span></span></div>
  <div class="f" id="when" role="group" aria-label="When">When${picks('when', [['today', 'Today'], [plus(S.today, -1), 'Yesterday'], ['other', 'Another day']], 'today')}<input type="date" id="when-date" aria-label="Which day" max="${S.today}" value="${plus(S.today, -2)}" hidden></div>
  <div class="doers">${c.mode === 'each' ? `<button class="doer" data-act="done-by" data-id="${c.id}" data-who="${c.rotation.includes(me) ? me : c.rotation[0]}"><span class="allof">${c.rotation.slice(0, 3).map(face).join('')}</span><span>${c.rotation.includes(me) ? 'We did it' : 'They did it'}</span></button>` : [...active()].sort((a, b) => (b.id === me) - (a.id === me)).map(m => `<button class="doer" data-act="done-by" data-id="${c.id}" data-who="${m.id}">${face(m.id)}<span>${m.id === me ? 'I did it' : `${esc(m.name)} did it`}</span>${c.turn === m.id ? `<small>${m.id === me ? 'Your' : 'Their'} turn</small>` : ''}</button>`).join('')}</div>
  ${c.notes ? `<p style="white-space:pre-wrap;margin-bottom:20px">${esc(c.notes)}</p>` : ''}
  ${!['none', 'asneeded'].includes(c.repeat_type) ? `<button class="btn wide" data-act="skip" data-id="${c.id}">Skip this time</button>` : ''}<button class="btn wide" style="margin-top:10px" data-act="edit-chore" data-id="${c.id}">Edit chore</button>`);
function choreSheet(c) {
  const e = c || { title: '', notes: '', points: 1, repeat_type: 'days', repeat_every: 7, repeat_days: [], mode: 'anyone', rotation: active().map(m => m.id), turn: me, next_due: S.today };
  const rot = e.rotation?.length ? e.rotation : active().map(m => m.id);
  openSheet(c ? 'Edit chore' : 'New chore', `<form id="chore-form" data-id="${c?.id || ''}">
    <label class="f">Name<input name="title" required maxlength="100" value="${esc(e.title)}" placeholder="Take out the trash" autocomplete="off"></label>
    <label class="f">Repeats<select name="repeat">${options([['none', 'One time'], ['asneeded', 'As needed, no due date'], ['d1', 'Every day'], ['weekdays', 'On certain days of the week'], ['d7', 'Weekly'], ['d14', 'Every 2 weeks'], ['weeks', 'Every few weeks, on a set day'], ['monthly', 'Monthly'], ['months', 'Every few months'], ['yearly', 'Yearly'], ['days', 'Every so many days']], e.repeat_type === 'months' && e.repeat_every === 12 ? 'yearly' : e.repeat_type === 'days' ? ({ 1: 'd1', 7: 'd7', 14: 'd14' }[e.repeat_every] || 'days') : e.repeat_type)}</select><small data-show="asneeded">Stays under Whenever, ready to check off as often as you do it.</small><small data-show="d1 d7 d14 days months yearly">Counted from the day it was last done.</small></label>
    <div class="two" data-show="weeks"><label class="f">Weeks between<input name="weeks" type="number" inputmode="numeric" min="1" max="52" value="${e.repeat_type === 'weeks' ? e.repeat_every : 2}"></label><label class="f">Day<select name="wday">${options(weekDays(), String(e.repeat_type === 'weeks' ? e.repeat_days[0] : 6))}</select></label></div>
    <label class="f" data-show="months">Months between<input name="months" type="number" inputmode="numeric" min="1" max="36" value="${e.repeat_type === 'months' ? e.repeat_every : 3}"></label>
    <label class="f" data-show="days">Days between<input name="every" type="number" inputmode="numeric" min="1" max="365" value="${e.repeat_type === 'days' ? e.repeat_every : 3}"></label>
    <div class="f" data-show="weekdays" role="group" aria-label="Days">Days${picks('days', weekDays(), (e.repeat_days || []).map(String), 'checkbox')}</div>
    <label class="f" data-show="none d1 d7 d14 days weekdays weeks monthly months yearly"><span data-due>Next due</span><input name="next_due" type="date" value="${e.next_due || ''}"></label>
    <div class="f" role="group" aria-label="Who does it">Who does it${picks('mode', WHO(), e.mode)}<small data-who-help></small></div>
    <div class="f" data-rot role="group" aria-label="Which people"><span data-rot-label>Taking turns</span>${picks('rotation', active().map(m => [m.id, m.name]), rot, 'checkbox')}</div>
    <div class="f" data-turn role="group" aria-label="Whose turn is next"><span data-turn-label>Whose turn is next</span>${picks('turn', active().map(m => [m.id, m.name]), e.turn || rot[0])}</div>
    <div class="f" role="group" aria-label="Points">Points${stepper('points', e.points)}</div>
    <div class="f" role="group" aria-label="Picture">Picture<div class="picks emoji">${[['', 'Auto'], ...EMOJI.map(x => [x, x])].map(([v, l]) => `<label><input type="radio" name="emoji" value="${v}" ${(e.emoji || '') === v ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div></div>
    <label class="f">Notes<textarea name="notes" maxlength="1000" style="min-height:76px">${esc(e.notes)}</textarea></label>
    <p class="err" role="alert"></p><button class="btn main wide">${c ? 'Save chore' : 'Add chore'}</button>
    ${c ? `<button type="button" class="btn danger wide" data-act="del-chore" data-id="${c.id}">Delete chore</button>` : ''}</form>`);
  choreForm();
}
function choreForm() {
  const f = $('#chore-form'); if (!f) return; const r = f.repeat.value;
  $$('[data-show]', f).forEach(x => x.hidden = !x.dataset.show.split(' ').includes(r)); $$('[data-rot]', f).forEach(x => x.hidden = !(f.mode.value === 'rotate' || (f.mode.value === 'each' && active().length > 2))); $('[data-rot-label]', f).textContent = f.mode.value === 'each' ? 'Who has to do it' : 'Taking turns'; $('[data-who-help]', f).textContent = WHOHELP[f.mode.value] || ''; $('[data-turn]', f).hidden = ['anyone', 'each'].includes(f.mode.value); $('[data-turn-label]', f).textContent = f.mode.value === 'fixed' ? 'Who' : 'Whose turn is next';
  $('[data-due]', f).textContent = r === 'none' ? 'Due date (optional)' : 'Next due';
}
const entrySheet = r => openSheet('Fix this entry', `<form id="entry-form" data-id="${r.id}"><h3>${esc(r.title)}</h3>
  <div class="f" role="group" aria-label="Who did it">Who did it${picks('member_id', S.members.filter(m => m.active || m.id === r.member_id).map(m => [m.id, m.name]), r.member_id)}</div>
  <label class="f">When<input type="date" name="done_on" required max="${S.today}" value="${r.done_on}"></label>
  <div class="f" role="group" aria-label="Points">Points${stepper('points', r.points)}</div>
  <p class="err" role="alert"></p><button class="btn main wide">Save changes</button>
  <button type="button" class="btn danger wide" data-act="unlog" data-id="${r.id}">It wasn’t done, remove it</button><p class="soft">Removing takes the points back. If this was the latest time, the chore goes back on the to-do list.</p></form>`);

async function pickSheet(date, meal, extra, main = '') {
  const snack = meal === 'snack'; extra = !snack && (extra ?? hasMain(date, meal)); const under = extra && (S.plan.find(p => p.id === main) || planFor(date, meal).find(p => !p.extra));
  openSheet(snack ? 'Add a snack' : under ? `With ${under.title}` : `${near(date)} ${meal}`, `<div class="seg" ${snack ? 'hidden' : ''}>${[[0, 'Main meal'], [1, 'Sides and extras']].map(([v, l]) => `<button data-act="kind" data-id="${v}" data-date="${date}" data-meal="${meal}" aria-pressed="${!!v === extra}">${l}</button>`).join('')}</div><form id="own-form" data-date="${date}" data-meal="${meal}" data-extra="${extra ? 1 : ''}" data-main="${under?.id || ''}"><input type="search" id="pq" name="title" placeholder="Search recipes or type a ${snack ? 'snack' : extra ? 'side' : 'meal'}" aria-label="Search recipes or type a ${snack ? 'snack' : extra ? 'side' : 'meal'}" autocomplete="off" maxlength="120"></form>${snack ? '' : `<button class="btn main wide" style="margin-top:12px" data-act="new-meal">${I.plus} Make a new ${extra ? 'side' : 'meal'}</button>`}<div id="picks" style="margin-top:18px"><p class="soft">Loading suggestions…</p></div>`);
  ui.forMeal = null; const mark = ui.sheet = { pick: 1 }; ui.sug = null; let sug = [];
  try { sug = await api('GET', `/suggestions?date=${date}&meal=${meal}${extra ? '&kind=extra' : ''}`); } catch { /* the full list still works */ }
  if (ui.sheet === mark) { ui.sug = sug; pickList(); }
}
function pickList() {
  const box = $('#picks'), q = $('#pq').value.trim(), { date, meal, extra } = $('#own-form').dataset, li = (r, s) => `<button class="li" data-act="plan" data-id="${r.id}" data-date="${date}" data-meal="${meal}">${plate(r)}<span class="grow"><span class="t">${esc(r.title)}</span><span class="soft">${s}${worth(r) ? `<span class="worth">${worth(r)}</span>` : ''}</span></span></button>`;
  const last = r => isItem(r) ? (storeName(r.store_id) ? 'From ' + esc(storeName(r.store_id)) : 'Just buy it') : (isMeal(r) ? '' : tagText(r) + '. ') + (r.last_had ? 'Last had ' + agoText(r.last_had) : 'Never had');
  if (q) { const hits = S.recipes.filter(r => r.title.toLowerCase().includes(q.toLowerCase())); box.innerHTML = `<div class="list"><button class="li flat" data-act="plan-own" data-date="${date}" data-meal="${meal}"><span class="grow"><span class="t">${meal === 'snack' ? 'Add' : 'Just write'} “${esc(q)}”</span><span class="soft">${meal === 'snack' ? 'Goes on the shopping list and is saved for next time' : 'No recipe needed'}</span></span></button>${hits.map(r => li(r, last(r))).join('')}</div>`; return; }
  const sug = (ui.sug || []).map(s => [recipe(s.recipe_id), s.reason]).map(([r, why]) => [r, r && isItem(r) && !r.last_had ? last(r) : why]).filter(([r]) => r).slice(0, meal === 'snack' ? 12 : 6), ids = new Set(sug.map(([r]) => r.id)), snack = meal === 'snack', rest = S.recipes.filter(r => !ids.has(r.id) && (snack ? r.tags.some(t => ['snack', 'dessert', 'appetizer', 'bread', 'drink'].includes(t)) : extra ? !isMeal(r) && r.tags.some(t => t !== 'snack') : isMeal(r)));
  box.innerHTML = (sug.length ? block('Suggested', `<div class="list">${sug.map(([r, s]) => li(r, esc(s))).join('')}</div>`) : '') +
    (snack ? '' : block('Quick choices', `<div class="row-btns">${(extra ? ['Salad', 'Bread', 'Fruit', 'Veggies'] : ['Leftovers', 'Eating out', 'Fend for yourself']).map(t => `<button class="btn" data-act="plan-own" data-title="${t}" data-date="${date}" data-meal="${meal}">${t}</button>`).join('')}</div>`)) +
    (rest.length ? block(snack ? 'More snack ideas' : extra ? 'All other sides and extras' : 'All other meals', `<div class="list">${rest.map(r => li(r, last(r))).join('')}</div>`) : '') + (sug.length || rest.length ? '' : `<p class="soft">${snack ? 'Type a snack above and it’s saved here for next time.' : extra ? 'Tag a recipe as a side, salad, appetizer or dessert and it shows up here.' : 'Add recipes and HomeChore will start suggesting them here.'}</p>`);
}
function mealSheet(p) {
  const past = p.date < S.today, r = recipe(p.recipe_id);
  openSheet(p.title, `<form id="meal-form" data-id="${p.id}">
    ${r ? `<button type="button" class="btn main wide" data-act="recipe" data-id="${r.id}" data-servings="${p.servings || ''}">Open recipe</button>` : ''}
    ${p.meal === 'snack' ? '' : `<div class="two"><label class="f">Day<input type="date" name="date" required value="${p.date}"></label><label class="f">Meal<select name="meal">${options([['lunch', 'Lunch'], ['dinner', 'Dinner']], p.meal)}</select></label></div>${p.extra ? '' : S.plan.some(x => x.main_id === p.id) ? '<p class="soft">Its sides move with it.</p>' : ''}`}
    ${r ? `<label class="f">Servings<input type="number" inputmode="numeric" name="servings" min="1" max="99" value="${p.servings || ''}"><small>${p.listed_at && !p.linked ? 'The ingredients are already on the shopping list, so changing this won’t update them.' : 'Shopping amounts adjust to match.'}</small></label>` : ''}
    ${p.meats ? `<div class="list"><label class="sw"><span>Freezer reminder<small class="soft" style="display:block">${p.meats.length && p.meats[0] !== 'meat' ? `This needs ${p.meats.join(' and ')}.` : 'Turn on if this needs meat from the freezer.'}</small></span><input type="checkbox" role="switch" data-thaw="${p.id}" ${p.meats.length ? 'checked' : ''}></label></div>` : ''}
    <p class="err" role="alert"></p>${p.meal === 'snack' && !r ? '' : `<button class="btn main wide">Save ${p.meal === 'snack' ? 'snack' : p.extra ? 'side' : 'meal'}</button>`}
    ${p.extra || p.meal === 'snack' ? '' : `<button type="button" class="btn wide" data-act="side" data-date="${p.date}" data-meal="${p.meal}" data-main="${p.id}">Add a side</button>`}
    ${p.date <= S.today ? `<button type="button" class="btn wide" data-act="skip-meal" data-id="${p.id}" data-v="${p.skipped ? '' : 1}">${p.skipped ? 'We did have this' : 'We didn’t have this'}</button>` : ''}
    <button type="button" class="btn danger wide" data-act="unplan" data-id="${p.id}">Remove from plan</button></form>`);
}
const storePick = sel => `<label class="f">Store<select name="store_id">${options(S.stores.map(s => [s.id, s.id === S.settings.all_store ? 'Any store' : s.name]), sel || S.settings.all_store)}</select></label>`;
const snackSheet = r => openSheet(r ? r.title : 'Add a snack', `${r ? `<div class="row-btns" style="margin-bottom:22px"><button class="btn main" data-act="snack-week" data-id="${r.id}">Add to this week</button><button class="btn" data-act="snack-buy" data-id="${r.id}">Just the shopping list</button></div>` : ''}<form id="snack-form" data-id="${r?.id || ''}"><label class="f">Snack<input name="name" required maxlength="120" value="${esc(r?.title)}" placeholder="Granola bars" autocomplete="off"></label>${storePick(r?.store_id)}<p class="err" role="alert"></p><button class="btn ${r ? '' : 'main'} wide">${r ? 'Save changes' : 'Save snack'}</button>
  ${r ? `<button type="button" class="btn wide" data-act="snack-recipe" data-id="${r.id}">We make this, add a recipe</button><button type="button" class="btn danger wide" data-act="del-recipe" data-id="${r.id}">Delete snack</button>` : ''}</form>`);
async function recipeSheet(id, servings) {
  const known = recipe(id); if (known && isItem(known)) return snackSheet(known);
  let r; try { r = await api('GET', '/recipes/' + id); } catch (e) { return toast(e.message); }
  ui.r = r; ui.serv = Number(servings) || r.servings || null;
  const web = r.source_url ? `<a href="${esc(r.source_url)}" target="_blank" rel="noopener noreferrer">${esc(r.source_name || 'Original recipe')}</a>` : '';
  openSheet(r.title, `${r.image ? `<img class="hero" src="/images/${esc(r.image)}" alt="">` : ''}
    <div class="facts">${r.tags.length ? `<span>${tagText(r)}</span>` : ''}${web ? `<span>From ${web}</span>` : ''}${r.prep_min ? `<span>Prep ${mins(r.prep_min)}</span>` : ''}${r.cook_min ? `<span>Cook ${mins(r.cook_min)}</span>` : ''}${r.total_min ? `<span>Total ${mins(r.total_min)}</span>` : ''}<span>${r.had.length ? `Had ${n(r.had.length, 'time')}, last ${agoText(r.had[0])}` : 'Never had'}</span></div>
    ${r.value ? `<div class="facts2"><button class="fact" data-act="costs"><b>${r.value.rough ? 'About ' : ''}${cash(r.value.per)}</b><span>a serving${r.value.guessed_servings ? ', if it serves 4' : ''}</span><small>${linked() ? 'See the checkout cost' : 'See the breakdown'}</small></button>${r.value.health ? `<button class="fact ${r.value.health.label.toLowerCase()}" data-act="health"><b>${r.value.health.label}</b><span>${esc([...r.value.health.good, ...r.value.health.bad].slice(0, 2).join(', ') || 'nothing stands out')}</span><small>How it’s rated</small></button>` : ''}</div>` : ''}
    ${r.stand_in ? `<div class="ainote">${STAMP}<div class="aitext"><b>AI-generated, not test-cooked</b><p>Claude wrote this one${r.source_url ? ' because the website couldn’t be read. It isn’t the website’s recipe' : ''}. Use your judgment, especially with baking times.</p></div><div class="row-btns">${r.source_url ? `<a class="btn" href="${esc(r.source_url)}" target="_blank" rel="noopener noreferrer">Open the original</a><button class="btn" data-act="paste-page" data-id="${r.id}">Paste it in</button>` : ''}<button class="btn" data-act="tested" data-id="${r.id}">We made it, it’s good</button></div></div>` : ''}
    ${r.steps.length ? '<button class="btn main wide" style="margin-bottom:10px" data-act="cook">Start cooking</button>' : ''}<div class="row-btns" style="margin-bottom:24px"><button class="btn ${r.steps.length ? '' : 'main'}" data-act="plan-recipe">Plan it</button><button class="btn" data-act="list-recipe">Add to shopping</button><button class="btn" data-act="had">We had this</button></div>
    ${block('Ingredients', '<div id="ing"></div>', ui.serv ? `<span class="stepper"><button class="icon" data-act="serv" data-id="-1" aria-label="Fewer servings">${I.minus}</button><b id="servn"></b><button class="icon" data-act="serv" data-id="1" aria-label="More servings">${I.plus}</button></span>` : '')}
    ${r.steps.length ? block('Steps', `<ol class="steps">${r.steps.map(s => `<li>${esc(s)}</li>`).join('')}</ol>`) : ''}${r.notes ? block('Notes', `<p style="white-space:pre-wrap">${esc(r.notes)}</p>`) : ''}
    ${'wakeLock' in navigator ? '<div class="list"><label class="sw"><span>Keep the screen on while cooking</span><input type="checkbox" id="wake" role="switch"></label></div>' : ''}`,
    `<button class="icon ${r.favorite ? 'late' : ''}" data-act="fav" aria-pressed="${r.favorite}" aria-label="Favorite">${r.favorite ? I.heart.replace('<svg', '<svg style="fill:currentColor"') : I.heart}</button><button class="icon" data-act="edit-recipe" aria-label="Edit recipe">${I.edit}</button>`);
  drawIng(); ui.back = null; ui.onRecipe = { id: r.id };
}
/* ---------- cooking: one big step at a time, with timers ---------- */
let timers = store.get('timers', []).filter(t => t.until > Date.now() - 36e5), ticking = null, sound = null;
const leaveCook = () => { ui.cook = null; sheet.classList.remove('cooking'); wake(false); document.body.append($('#timers')); };
function cookView(r, serv) {
  const old = store.get('cook', null), at = old?.id === r.id && Date.now() - old.at < 6 * 36e5 ? old : { i: 0, got: [] };
  openSheet(r.title, '<div id="cook"></div>'); ui.cook = { r, k: serv && r.servings ? serv / r.servings : 1, i: Math.min(at.i, r.steps.length), got: at.got || [] }; sheet.classList.add('cooking'); if ('wakeLock' in navigator) wake(true, true); drawCook(); drawTimers();
}
function drawCook() {
  const { r, k, i, got } = ui.cook, last = r.steps.length, step = r.steps[i - 1], lines = r.ingredients.map(l => /:\s*$/.test(l) ? l : scaleLine(l, k)); store.set('cook', { id: r.id, i, got, at: Date.now() });
  const uses = step ? usedIn(step, lines) : [], times = step ? findTimes(step) : [];
  $('#cook').innerHTML = `<div class="cookbar"><i style="width:${i / last * 100}%"></i></div><p class="soft" aria-live="polite">${i ? `Step ${i} of ${last}` : 'Before you start'}</p>
    <div class="cookbody">${step ? `<p class="bigstep">${esc(step)}</p>${times.length ? `<div class="cooktimes">${times.map(t => `<button class="btn" data-act="timer" data-secs="${t.secs}" data-id="${i}">Start ${esc(clockText(t.secs))}${times.length > 1 || /to|-|–/.test(t.text) ? `<small>${esc(t.text)}</small>` : ''}</button>`).join('')}</div>` : ''}${uses.length ? `<ul class="uses">${uses.map(l => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}`
      : `<h3 class="bighead">Get everything out</h3>${lines.length ? `<div class="gather">${lines.map((l, n) => /:\s*$/.test(l) ? `<h4>${esc(l)}</h4>` : `<label><input type="checkbox" data-got="${n}" ${got.includes(n) ? 'checked' : ''}><span>${esc(l)}</span></label>`).join('')}</div>` : '<p class="soft">This recipe has no ingredients saved.</p>'}`}
      ${i ? '<details class="owntimer"><summary>Add your own timer (optional)</summary><form id="timer-form"><label for="tmin">Minutes</label><input id="tmin" name="min" type="number" inputmode="numeric" min="1" max="1440" required><button class="btn">Start</button></form></details>' : ''}</div>
    <div class="cooknav"><button class="btn" data-act="cook-go" data-id="-1" ${i ? '' : 'disabled'}>Back</button><button class="btn main" data-act="${i === last ? 'cook-done' : 'cook-go'}" data-id="1">${i === last ? 'All done' : i ? 'Next step' : 'Start'}</button></div>`;
  sheetBody.scrollTop = 0;
}
// iPhones only allow sound after a tap, so the tap that starts a timer also wakes the speaker.
const beep = () => { try { if (!sound) return; for (let i = 0; i < 3; i++) { const o = sound.createOscillator(), g = sound.createGain(), t = sound.currentTime + i * .28; o.frequency.value = [784, 988, 1175][i]; g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(.5, t + .02); g.gain.exponentialRampToValueAtTime(.0001, t + .26); o.connect(g).connect(sound.destination); o.start(t); o.stop(t + .27); } } catch { /* the timer still shows on screen */ } };
const saveTimers = () => store.set('timers', timers);
function startTimer(secs, label) {
  try { sound ||= new (window.AudioContext || window.webkitAudioContext)(); sound.resume(); } catch { /* no sound on this device */ }
  const t = { id: uid(), label, until: Date.now() + secs * 1000 }; timers.push(t); saveTimers(); drawTimers(); api('POST', '/timers', { id: t.id, label, until: t.until }).catch(() => {});
}
const dropTimer = id => { timers = timers.filter(t => t.id !== id); saveTimers(); drawTimers(); api('POST', `/timers/${id}/stop`, {}).catch(() => {}); };
function drawTimers() {
  const box = $('#timers'), now = Date.now(); (ui.cook && sheet.open ? sheet : document.body).append(box); box.hidden = !timers.length; document.body.style.setProperty('--timers', timers.length); clearInterval(ticking); if (!timers.length) { box.replaceChildren(); return; }
  box.innerHTML = [...timers].sort((a, b) => a.until - b.until).map(t => `<div class="timer ${t.until <= now ? 'rang' : ''}" data-until="${t.until}"><span class="grow"><b></b> ${esc(t.label)}</span><button data-act="timer-x" data-id="${t.id}">${t.until <= now ? 'Stop' : 'Cancel'}</button></div>`).join('');
  const tick = () => { let ring = false, turned = false; for (const el of box.children) { const left = (+el.dataset.until - Date.now()) / 1000; $('b', el).textContent = left > 0 ? clockText(left) : 'Done!'; if (left <= 0) { ring = true; if (!el.classList.contains('rang')) turned = true; } }
    if (turned) { for (const t of timers) if (t.until <= Date.now() && !t.told) { t.told = true; if (!document.hidden) api('POST', `/timers/${t.id}/stop`, {}).catch(() => {}); } saveTimers(); return drawTimers(); } if (ring && !document.hidden && Math.floor(Date.now() / 1000) % 2 === 0) beep(); };
  tick(); if (timers.length) ticking = setInterval(tick, 1000);
}
document.addEventListener('visibilitychange', () => { if (document.hidden) return; if (timers.length) drawTimers(); if (ui.cook && 'wakeLock' in navigator) wake(true, true); });
document.addEventListener('keydown', e => { if (!ui.cook || e.target.matches('input')) return; const b = e.key === 'ArrowRight' ? $('.cooknav .main') : e.key === 'ArrowLeft' ? $('.cooknav .btn') : null; if (b && !b.disabled) b.click(); });
function costSheet() {
  const v = ui.r.value; openSheet('What it costs', `${linked() ? '<div id="till"><h3 style="margin-bottom:6px">At checkout</h3><p class="soft" style="margin-bottom:20px">Looking up store prices…</p></div><h3 style="margin-bottom:6px">Used in this meal</h3>' : ''}<p style="margin-bottom:6px"><b>${cash(v.cost)}</b> for ${n(v.servings, 'serving')}, using only the amount each recipe line calls for.</p><p class="soft" style="margin-bottom:16px">These are national averages and estimates until you save your own. Tap a line to set what you pay.</p>
    <div class="list">${[...v.lines].sort((a, b) => b.cost - a.cost).map(l => `<button class="li flat" data-act="price" data-name="${esc(l.name)}" data-key="${esc(l.key)}"><span class="grow"><span class="t cap">${esc(l.name)}</span><span class="soft">${l.yours ? 'Your price' : l.known ? 'Estimate' : 'Rough guess'}</span></span><span class="amt">${l.cost < .005 ? 'Pennies' : cash(l.cost)}</span></button>`).join('')}</div>`);
  if (linked()) till(ui.r, ui.serv);
}
// What it would ring up as if you had to buy everything: whole packages at your store.
async function till(r, serv) {
  const box = $('#till'); let html; try {
    const t = await api('POST', '/kroger/checkout', { id: r.id, servings: serv }, 45000), cost = l => l.shelf?.price ? l.shelf.cost : -1;
    html = `<p style="margin-bottom:6px"><b>${cash(t.total)}</b> ${t.priced < t.lines.length ? `for ${t.priced} of ${n(t.lines.length, 'ingredient')}` : 'for everything'}${serv ? `, making ${n(serv, 'serving')}` : ''}. This counts whole packages, like a full bottle of a spice.</p><p class="soft" style="margin-bottom:16px">${t.have.length ? `Leaves out what you always have: ${esc(t.have.join(', '))}. ` : ''}Tap a line to change the product.</p>
      <div class="list" style="margin-bottom:24px">${t.lines.sort((a, b) => cost(b) - cost(a)).map(l => { const s = l.shelf?.price ? l.shelf : null; return `<button class="li flat" data-act="match" data-name="${esc(l.name)}" data-key="${esc(l.key)}"><span class="grow"><span class="t cap">${esc(l.name)}</span><span class="soft">${s ? esc(`${s.packs > 1 && Number.isInteger(s.packs) ? s.packs + ' × ' : ''}${s.name}${s.size ? ', ' + s.size : ''}`) : 'No clear match. Tap to pick one.'}</span></span><span class="amt">${s ? cash(s.cost) : ''}</span></button>`; }).join('')}</div>`;
  } catch (e) { html = `<p class="soft" style="margin-bottom:20px">${esc(e.message)}</p>`; }
  if (box.isConnected) box.innerHTML = `<h3 style="margin-bottom:6px">At checkout, ${storeOf(linked())}</h3>${html}`;
}
function healthSheet() {
  const h = ui.r.value.health, li = (t, l) => l.length ? `<h3 style="margin:16px 0 6px">${t}</h3><ul class="ing">${l.map(x => `<li class="cap">${esc(x[0].toUpperCase() + x.slice(1))}</li>`).join('')}</ul>` : '';
  openSheet(h.label, `<p>${h.label === 'Healthy' ? 'A good one to have often.' : h.label === 'Balanced' ? 'Fine any night of the week.' : 'Worth it now and then, or with a salad or vegetable on the side.'}</p>${li('In its favor', h.good)}${li('To balance out', h.bad)}
    <p class="soft" style="margin-top:18px">Rated on vegetables, fruit, fiber and protein against saturated fat, salt and added sugar in one serving. “High” follows the FDA’s guide of 20% or more of a day’s amount, with extra room for salt and saturated fat because this is a whole dish. ${h.site ? 'Uses the nutrition facts from the recipe’s website, plus its ingredients.' : 'Estimated from the ingredients, since the recipe came without nutrition facts.'} It’s a rough guide, not medical advice.</p>`);
}
const priceSheet = (name, key) => { const p = S.prices.find(x => x.key === key); openSheet('What you pay', `<form id="price-form" data-name="${esc(name)}"><h3 class="cap">${esc(name)}</h3><div class="two"><label class="f">Price<input name="price" inputmode="decimal" placeholder="3.49" value="${p ? p.price.toFixed(2) : ''}" autocomplete="off"></label><label class="f">For how much<input name="amount" placeholder="1 lb" value="${p ? esc(`${p.q} ${p.u}`.trim()) : ''}" autocomplete="off"></label></div><p class="soft">Used for every recipe with this ingredient. Leave the price empty to go back to the estimate.</p><p class="err" role="alert"></p><button class="btn main wide">Save price</button></form>`); };
// Scales the leading number in each line, so the recipe's own wording stays intact.
const FR = { '½': .5, '⅓': 1 / 3, '⅔': 2 / 3, '¼': .25, '¾': .75, '⅛': .125, '⅜': .375, '⅝': .625, '⅞': .875 };
const nice = q => { const w = Math.floor(q + .02), f = q - w, h = Object.entries(FR).find(([, v]) => Math.abs(v - f) < .03); return Math.abs(f) < .03 ? String(w) : h ? (w || '') + h[0] : String(Math.round(q * 100) / 100); };
const tidyLine = l => l.replace(/^(\d+)?\s*(?:and\s+)?\b(\d)\s*\/\s*(\d)\b/, (m, w, a, b) => { const h = Object.entries(FR).find(([, x]) => Math.abs(x - a / b) < .005); return h ? (w || '') + h[0] : m; });
const scaleLine = (l, k) => k === 1 ? tidyLine(l) : l.replace(/^((?:\d+\s+)?\d+\s*\/\s*\d+|\d*\s?[½⅓⅔¼¾⅛⅜⅝⅞]|\d+(?:\.\d+)?)(\s*(?:-|–|to)\s*((?:\d+\s+)?\d+\s*\/\s*\d+|\d*\s?[½⅓⅔¼¾⅛⅜⅝⅞]|\d+(?:\.\d+)?))?(?!%)/, (m, a, _, b) => { const v = s => { const u = s.match(/[½⅓⅔¼¾⅛⅜⅝⅞]/); if (u) return (parseFloat(s) || 0) + FR[u[0]]; return s.trim().split(/\s+(?=\d+\s*\/)/).reduce((t, p) => { const [x, y] = p.split('/'); return t + (y ? x / y : +x); }, 0); }; return nice(v(a) * k) + (b ? ' to ' + nice(v(b) * k) : ''); });
function drawIng() { const r = ui.r, k = r.servings && ui.serv ? ui.serv / r.servings : 1; $('#ing').innerHTML = r.ingredients.length ? `<ul class="ing">${r.ingredients.map(l => /:\s*$/.test(l) ? `<li class="hd">${esc(l)}</li>` : `<li>${optLine(scaleLine(l, k))}</li>`).join('')}</ul>` : r.source_url ? `<p style="margin-bottom:6px"><b>${esc(r.import_error || 'This website couldn’t be read.')}</b></p><p class="soft" style="margin-bottom:14px">You can still bring it in. Open the page, copy all of it, and paste it here. HomeChore picks out the ingredients and steps.</p><div class="row-btns"><a class="btn main" href="${esc(r.source_url)}" target="_blank" rel="noopener noreferrer">1. Open the page</a><button class="btn main" data-act="paste-page" data-id="${r.id}">2. Paste it</button></div><button class="btn wide" style="margin-top:10px" data-act="retry-recipes" data-id="${r.id}">Try reading it again</button>` : '<p class="soft">No ingredients saved. Edit the recipe to add them.</p>'; if ($('#servn')) $('#servn').textContent = n(ui.serv, 'serving'); }
let lock = null; async function wake(v, auto) { try { if (v) lock = await navigator.wakeLock.request('screen'); else { await lock?.release(); lock = null; } } catch { if (v && !auto) toast('This device wouldn’t keep the screen on.'); } }

const newRecipeSheet = () => openSheet('Add a recipe', `<form id="import-form"><label class="f">Link to a recipe<input name="url" type="url" inputmode="url" required placeholder="https://" autocomplete="off" autocapitalize="off"><small>Works with most recipe websites.</small></label><p class="err" role="alert"></p><button class="btn main wide">Import recipe</button></form><p class="soft" style="text-align:center;margin:18px 0 10px">or</p><div class="row-btns"><button class="btn" data-act="new-snack">Add a snack</button><button class="btn" data-act="paste-page">Paste a page</button></div><div class="row-btns" style="margin-top:10px"><button class="btn" data-act="list-import">Paste a list of links</button><button class="btn" data-act="blank-recipe">Write it in yourself</button></div><button class="btn wide" style="margin-top:10px" data-act="sender">Send recipes from any website</button>`);
// A new recipe started from a day on the plan. Saving it also puts it on that day.
const newMealSheet = () => { const m = ui.forMeal; openSheet(`New ${m.extra ? 'side' : 'meal'} for ${near(m.date).replace(/^(Today|Tomorrow|Yesterday)$/, x => x.toLowerCase())}`, `<form id="import-form"><label class="f">Link to a recipe<input name="url" type="url" inputmode="url" required placeholder="https://" autocomplete="off" autocapitalize="off"><small>Works with most recipe websites.</small></label><p class="err" role="alert"></p><button class="btn main wide">Import recipe</button></form><p class="soft" style="text-align:center;margin:18px 0 10px">or</p><div class="row-btns"><button class="btn" data-act="blank-recipe">Write it in yourself</button><button class="btn" data-act="paste-page">Paste a page</button></div>`); };
const planNew = id => { const { title, ...m } = ui.forMeal; return api('POST', '/plan', { ...m, recipe_id: id }).then(r => `Planned for ${near(m.date)}${shopped(r)}`); };
const haveIt = async r => { if (ui.forMeal) return `You already have this one. ${await planNew(r.id)}`; toast('You already have this one'); recipeSheet(r.id); return false; };
const pasteSheet = r => openSheet('Paste the page', `<ol class="steps" style="margin-bottom:18px"><li>On the recipe page, press and hold any word, then tap <b>Select All</b> and <b>Copy</b>. On a computer, use Ctrl+A, then Ctrl+C.</li><li>Paste it here. Extra text is fine.</li></ol><form id="paste-form" data-id="${r?.id || ''}"><label class="f">The copied page<textarea name="text" rows="7" required></textarea></label>${r ? '' : '<label class="f">Link to it<input name="url" type="url" inputmode="url" placeholder="https://" autocapitalize="off" autocomplete="off"></label>'}<p class="err" role="alert"></p><button class="btn main wide">Find the recipe</button></form>`);
const sendLink = () => 'javascript:' + encodeURIComponent(`(()=>{const f=n=>{if(!n||typeof n!=='object')return null;if(Array.isArray(n)){for(const x of n){const r=f(x);if(r)return r}return null}if([].concat(n['@type']||[]).some(t=>/recipe$/i.test(t)))return n;return f(n['@graph'])||f(n.mainEntity)};let r=null;for(const s of document.querySelectorAll('script[type*="ld+json"]')){try{r=f(JSON.parse(s.textContent))}catch(e){}if(r)break}const k={};if(r)for(const x of ['name','image','recipeYield','prepTime','cookTime','totalTime','recipeIngredient','recipeInstructions','nutrition','recipeCategory'])k[x]=r[x];location.href='${location.origin}/#import='+encodeURIComponent(JSON.stringify({url:location.href,title:document.title,ld:r?k:null,text:r?'':document.body.innerText.slice(0,60000)}))})()`);
const senderSheet = () => openSheet('Send from any website', `<p style="margin-bottom:14px">Add this once as a bookmark. Then, on any recipe page, open the bookmark and the recipe comes to HomeChore.</p>
  ${block('On a computer', `<p class="soft" style="margin-bottom:10px">Drag this button to your bookmarks bar.</p><a class="btn main wide" href="${esc(sendLink())}" data-act="sender-hint">Send to HomeChore</a>`)}
  ${block('On an iPhone', `<ol class="steps"><li>Tap the button below to copy the code.</li><li>In Safari, bookmark any page and name it Send to HomeChore.</li><li>Open Bookmarks, tap Edit, choose that bookmark, clear its address and paste the code in its place.</li></ol><button class="btn wide" style="margin-top:14px" data-act="copy-sender">Copy the code</button>`)}<p class="soft">If a website won’t let the bookmark run, copy and paste the page instead.</p>`);
let shared = null; // a recipe sent over by the bookmark, waiting for the app to be ready
async function openShared() {
  const p = shared; shared = null; try { const r = await api('POST', '/recipes/parse', p); if (r.duplicate) { toast('You already have this one'); return recipeSheet(r.duplicate.id); } recipeForm({ ...r.recipe, from_page: true, ...(r.id ? { id: r.id } : {}) }); } catch (e) { toast(e.message); }
}
const listImportSheet = () => openSheet('Paste a list', `<form id="list-form"><label class="f">Names and links<textarea name="text" rows="10" required placeholder="Chili&#10;https://…&#10;&#10;Greek salad&#10;https://…"></textarea><small>Straight from your notes is fine: a name, then its link underneath.</small></label><p class="err" role="alert"></p><button class="btn main wide">Import them all</button></form>`);
const QUICK_UNITS = ['Optional', 'As needed', 'cup', 'tbsp', 'tsp', 'lb', 'oz', 'can', 'clove'];
const ingRow = line => { const [a, t] = splitIng(line); return `<div class="ing" data-line="${esc(line)}"><input class="amt" value="${esc(a)}" placeholder="2 cups" aria-label="Amount" autocomplete="off" autocapitalize="off" enterkeyhint="next" maxlength="60"><input class="what" value="${esc(t)}" placeholder="flour" aria-label="Ingredient" autocomplete="off" autocapitalize="off" enterkeyhint="next" maxlength="300"><button type="button" class="icon" data-act="del-ing" aria-label="Remove this ingredient">${I.x}</button><div class="units">${QUICK_UNITS.map(u => `<button type="button" data-act="unit" data-id="${u}">${u}</button>`).join('')}</div></div>`; };
const addIng = (line = '', after) => { const box = $('.ings'); (after || box.lastElementChild).insertAdjacentHTML('afterend', ingRow(line)); return after ? after.nextElementSibling : box.lastElementChild; };
// Lines nobody touched are kept exactly as they were.
const readIngs = f => $$('.ing', f).map(x => { const a = $('.amt', x).value, t = $('.what', x).value, was = splitIng(x.dataset.line); if (a === was[0] && t === was[1]) return x.dataset.line.trim(); if (a.trim() && !t.trim()) { $('.what', x).focus(); throw new Error(`What is the “${a.trim()}” for? Type the ingredient next to it.`); } return joinIng(a, t); }).filter(Boolean).join('\n');
sheet.addEventListener('focusin', e => { const row = e.target.closest?.('.ing'); if (row) $$('.ing.on').forEach(x => x !== row && x.classList.remove('on')); if (row && e.target.matches('input')) row.classList.add('on'); });
// Keeps the keyboard up while tapping a unit.
sheet.addEventListener('pointerdown', e => { if (e.target.closest('.units')) e.preventDefault(); });
sheet.addEventListener('keydown', e => { if (e.key !== 'Enter' || !e.target.matches('.ing input')) return; e.preventDefault(); const row = e.target.closest('.ing'); (e.target.matches('.amt') ? $('.what', row) : $('.amt', row.nextElementSibling || addIng())).focus(); });
sheet.addEventListener('paste', e => { if (!e.target.matches('.ing input')) return; const l = (e.clipboardData?.getData('text') || '').split(/\r?\n/).map(x => x.replace(/^[\s•·▪◦▢☐*-]+(?=\S)/, '').trim()).filter(Boolean); if (l.length < 2) return; e.preventDefault(); let row = e.target.closest('.ing'); const empty = !$('.amt', row).value && !$('.what', row).value, first = row; for (const x of l) { row = addIng('', row); const [a, t] = splitIng(x); $('.amt', row).value = a; $('.what', row).value = t; } if (empty) first.remove(); $('.what', row).focus(); toast(`Added ${n(l.length, 'ingredient')}`); });
function recipeForm(r = {}, note = '') {
  ui.photo = null; ui.nutrition = r.nutrition || null; ui.fromPage = !!r.from_page;
  openSheet(r.id ? 'Edit recipe' : r.source_url ? 'Check and save' : 'New recipe', `${note ? `<p class="soft" style="margin-bottom:14px">${esc(note)}</p>` : ''}<form id="recipe-form" data-id="${r.id || ''}" data-image="${esc(r.image_url || '')}">
    <img class="hero" id="photo" alt="" ${r.image || r.image_url ? `src="${r.image ? '/images/' + esc(r.image) : esc(r.image_url)}"` : 'hidden'} style="margin:0" referrerpolicy="no-referrer">
    <label class="f">Name<input name="title" required maxlength="200" value="${esc(r.title)}" autocomplete="off"></label>
    <div class="three"><label class="f">Servings<input name="servings" type="number" inputmode="numeric" min="1" max="99" value="${r.servings ?? ''}"></label><label class="f">Prep min<input name="prep_min" type="number" inputmode="numeric" min="1" value="${r.prep_min ?? ''}"></label><label class="f">Total min<input name="total_min" type="number" inputmode="numeric" min="1" value="${r.total_min ?? ''}"></label></div>
    <div class="f" role="group" aria-label="What is it">What is it?${picks('tags', S.tags.map(t => [t, TAG[t][0]]), r.tags || ['meal'], 'checkbox')}<small>Pick all that fit. Only full meals and main dishes are suggested for lunch and dinner. Snacks go in the snack section, and the rest can be added to a meal.</small></div>
    <div class="f" role="group" aria-label="Good for">Good for${picks('meal', [['any', 'Either'], ['lunch', 'Lunch'], ['dinner', 'Dinner']], r.meal || 'any')}</div>
    <div class="f" role="group" aria-label="Ingredients">Ingredients<div class="ings"><div class="inghead" aria-hidden="true"><span>Amount</span><span>Ingredient</span></div>${[...(r.ingredients || []), ...(r.ingredients?.length ? [''] : ['', '', ''])].map(ingRow).join('')}</div><button type="button" class="btn wide" data-act="add-ing">${I.plus} Add an ingredient</button><small>Have a list already? Paste it into any ingredient box and it fills in the rest.</small></div>
    <label class="f">Steps<textarea name="steps" rows="9">${esc((r.steps || []).join('\n\n'))}</textarea><small>Start a new line for each step.</small></label>
    <label class="f">Notes<textarea name="notes">${esc(r.notes)}</textarea></label>
    <label class="f">Link to the original<input name="source_url" type="url" inputmode="url" value="${esc(r.source_url)}" placeholder="https://" autocapitalize="off"></label><input type="hidden" name="source_name" value="${esc(r.source_name)}">
    <label class="f">${r.image || r.image_url ? 'Replace the photo' : 'Photo'}<input type="file" id="pic" accept="image/*"></label>
    <p class="err" role="alert"></p><button class="btn main wide">${ui.forMeal ? 'Save and add to the plan' : 'Save recipe'}</button>${r.id ? `<button type="button" class="btn danger wide" data-act="del-recipe" data-id="${r.id}">Delete recipe</button>` : ''}</form>`, '<button class="btn main savetop" form="recipe-form">Save</button>');
  $('#photo').onerror = e => { e.target.hidden = true; };
}
async function shrink(file) {
  const u = URL.createObjectURL(file); try { const img = new Image(); img.src = u; await img.decode(); const k = Math.min(1, 1400 / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', .84); } finally { URL.revokeObjectURL(u); }
}
async function ingredientSheet(query, title) {
  let d; try { d = await api('GET', '/ingredients?' + query); } catch (e) { return toast(e.message); }
  if (!d.lines.length) return toast('Those recipes don’t have any ingredients saved.');
  ui.lines = d.lines; ui.entries = d.entries;
  const secs = [...new Set(d.lines.map(l => l.section))];
  openSheet(title, `<p class="soft" style="margin-bottom:16px">${d.entries.length ? `For ${d.entries.map(e => esc(e.title)).join(', ')}. ` : ''}Uncheck anything you already have. Pantry Staples start unchecked.</p><form id="ing-form">${secs.map(s => block(esc(secName(s)), `<div class="list">${d.lines.map((l, i) => l.section !== s ? '' : `<div class="li"><button type="button" class="check sq ${l.pantry ? '' : 'on'}" data-act="line" data-id="${i}" role="checkbox" aria-checked="${!l.pantry}" aria-label="${esc(l.name)}"><i>${I.check}</i></button><span class="grow"><span class="t cap">${esc(l.name)}${l.optional ? ' ' + OPT : ''}</span><span class="soft">${l.pantry ? 'Pantry staple' : l.on_list ? 'Already on the list, this adds more' : l.store_id !== S.settings.all_store ? esc(S.stores.find(x => x.id === l.store_id)?.name) : l.recipes.length > 1 ? 'For ' + l.recipes.map(esc).join(', ') : ''}</span></span><span class="amt">${esc(l.amount_text)}</span></div>`).join('')}</div>`)).join('')}<p class="err" role="alert"></p><button class="btn main wide" id="ing-go" style="position:sticky;bottom:0"></button></form>`);
  d.lines.forEach(l => l.on = !l.pantry); countLines();
}
const countLines = () => { const c = ui.lines.filter(l => l.on).length; $('#ing-go').textContent = c ? `Add ${n(c, 'item')} to shopping` : 'Mark as shopped'; };
// Whole number by plus and minus, fraction by tap, unit from a menu. Nothing to type on a phone.
const PARTS = [[0, 'None'], [.25, '¼'], [1 / 3, '⅓'], [.5, '½'], [2 / 3, '⅔'], [.75, '¾']], UNITS = ['', 'lb', 'oz', 'g', 'cup', 'tbsp', 'tsp', 'can', 'jar', 'bag', 'box', 'bottle', 'package', 'container', 'bunch', 'head', 'clove', 'loaf', 'dozen', 'gallon', 'quart', 'pint', 'fl oz', 'ml', 'l'];
function amountEditor(list) {
  return `<div id="amounts">${(list.length ? list : [{ q: 0, u: '' }]).map(({ q, u }, i) => {
    let whole = Math.floor(q + .02), f = Math.max(0, q - whole); if (f < .02) f = 0; const near = PARTS.find(([v]) => Math.abs(v - f) < .03), opts = near ? PARTS : [...PARTS, [f, nice(f)]].sort((a, b) => a[0] - b[0]);
    return `<div class="amount" data-row="${i}"><div class="amount-top"><div class="step"><button type="button" data-act="bump" data-id="-1" aria-label="One less">${I.minus}</button><input name="whole${i}" type="number" inputmode="numeric" min="0" max="9999" value="${whole}" aria-label="Amount"><button type="button" data-act="bump" data-id="1" aria-label="One more">${I.plus}</button></div><select name="unit${i}" aria-label="Unit">${options([...new Set([...UNITS, u])].map(x => [x, x || 'No unit']), u)}</select></div>${picks('frac' + i, opts, (near || [f])[0])}</div>`; }).join('')}</div>`;
}
const readAmounts = f => $$('.amount', f).map(({ dataset: { row } }) => { const q = (Number(f['whole' + row].value) || 0) + Number(f['frac' + row].value); return q > 0 ? `${Math.round(q * 1000) / 1000} ${f['unit' + row].value}`.trim() : ''; }).filter(Boolean).join(' + ');
const itemSheet = i => openSheet('Edit item', `<form id="item-form" data-id="${i.id}"><label class="f">Item<input name="name" required maxlength="120" value="${esc(i.name)}" autocomplete="off"></label><div class="f" role="group" aria-label="Amount">Amount${amountEditor(i.amounts)}</div>
  <label class="f">Store<select name="store_id">${options(S.stores.map(s => [s.id, s.id === S.settings.all_store ? 'Any store' : s.name]), i.store_id)}</select></label><label class="f">Section<select name="section">${options(S.sections.map(s => [s, secName(s)]), i.section)}</select><small>HomeChore remembers the store and section you choose for next time.</small></label>
  <div class="list" style="margin-bottom:18px"><label class="sw"><span>Optional</span><input type="checkbox" role="switch" name="optional" value="1" ${i.optional ? 'checked' : ''}></label></div>${priceBlock(i)}${i.sources.length ? `<p class="soft">For ${i.sources.map(esc).join(', ')}</p>` : ''}<p class="err" role="alert"></p><button class="btn main wide">Save item</button>${amazonLink(i, 'btn wide')}<button type="button" class="btn wide" data-act="price" data-name="${esc(i.name)}" data-key="${esc(i.key)}">Set what you pay</button><button type="button" class="btn wide" data-act="staple" data-id="${i.id}" data-name="${esc(i.name)}">We always have this</button><button type="button" class="btn danger wide" data-act="del-item" data-id="${i.id}">Remove from list</button>${S.known?.some(k => k.key === i.key) ? `<button type="button" class="btn wide" data-act="forget" data-id="${esc(i.key)}">Stop suggesting this item</button>` : ''}</form>`);

async function pushState() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported';
  const sub = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription(); return sub && Notification.permission === 'granted' ? 'on' : Notification.permission === 'denied' ? 'denied' : 'off';
}
async function settingsSheet() {
  const [p, logins] = await Promise.all([pushState().catch(() => 'unsupported'), acct ? api('GET', '/account/people').catch(() => null) : null]); if (gate) return; ui.logins = logins; const m = who(me), loginOf = id => logins?.people.find(x => x.member_id === id), nt = m.notify, s = S.settings;
  openSheet('Settings', `
    ${acct ? block('Your account', `<div class="list"><div class="li flat">${face(me)}<span class="grow"><span class="t">${esc(m.name)}</span><span class="soft">${esc(acct.username)}</span></span><button class="btn" data-act="sign-out">Sign out</button></div></div><div class="row-btns" style="margin-top:10px"><button class="btn" data-act="photo" data-kind="me">${m.photo ? 'Change photo' : 'Add your photo'}</button><button class="btn" data-act="new-password">Change password</button></div>`) : block('This device', `<div class="list"><div class="li flat">${face(me)}<span class="grow"><span class="t">${esc(m.name)}</span></span><button class="btn" data-act="switch">Switch person</button></div></div><button class="btn wide" style="margin-top:10px" data-act="photo" data-kind="me">${m.photo ? 'Change your photo' : 'Add your photo'}</button>`)}
    ${block('Appearance', picks('theme', [['auto', 'Match device'], ['light', 'Light'], ['dark', 'Dark']], store.get('theme', 'auto')))}
    ${block('House photo', `${s.house_photo ? `<img class="hero" src="/images/${esc(s.house_photo)}" alt="Your house">` : ''}<div class="row-btns"><button class="btn" data-act="photo" data-kind="house">${s.house_photo ? 'Change photo' : 'Add a house photo'}</button>${s.house_photo ? '<button class="btn danger" data-act="no-photo" data-kind="house">Remove photo</button>' : ''}</div>`)}
    ${block('Notifications', p === 'unsupported' ? `<p class="soft">${/iPhone|iPad/.test(navigator.userAgent) ? 'Open HomeChore from its Home Screen icon to turn these on. Safari alone can’t receive them.' : 'This browser can’t receive notifications.'}</p>` : p === 'denied' ? '<p class="soft">Notifications are blocked for HomeChore. Turn them on in your device’s notification settings.</p>' : p === 'off' ? '<button class="btn main wide" data-act="push-on">Turn on notifications</button>' : `<div class="list">${[['due', 'Chores due today'], ['evening', 'Chores still left in the evening'], ['done', 'Someone finishes a chore'], ['list', 'Shopping list changes'], ['thaw', 'Meat to take out of the freezer']].map(([k, l]) => `<label class="sw"><span>${l}</span><input type="checkbox" role="switch" data-notify="${k}" ${nt[k] ? 'checked' : ''}></label>`).join('')}</div><div class="row-btns" style="margin-top:10px"><button class="btn" data-act="push-test">Send a test</button><button class="btn" data-act="push-off">Turn off here</button></div>`)}
    ${block('Household', `<form><div class="two"><label class="f">Chore reminder time<input type="time" data-set="remind_at" value="${s.remind_at}"></label><label class="f">Evening reminder time<input type="time" data-set="evening_at" value="${s.evening_at}"></label></div><div class="two"><label class="f">Freezer reminder time<input type="time" data-set="thaw_at" value="${s.thaw_at}"></label><label class="f">Sent on<select data-set="thaw_lead">${options([['0', 'Same day'], ['1', 'Day before']], String(s.thaw_lead))}</select></label></div><label class="f">Week starts on<select data-set="week_start">${options(DAYS.map((d, i) => [String(i), d]), String(s.week_start))}</select></label><label class="f">Days before a meal is suggested again<input type="number" inputmode="numeric" min="1" max="60" data-set="min_gap" value="${s.min_gap}"></label></form><div class="list" style="margin-top:14px"><label class="sw"><span>Shop for meals as soon as they’re planned<small class="soft" style="display:block">Snacks are always added.</small></span><input type="checkbox" role="switch" id="auto-list" ${s.auto_list ? 'checked' : ''}></label></div><button class="btn wide" style="margin-top:14px" data-act="paste-week">Paste a list of meals</button>${S.chores.some(c => c.example) ? '' : '<button class="btn wide" style="margin-top:14px" data-act="examples">Add example chores to try</button>'}`)}
    ${block('Meal suggestions', `<div class="f" role="group" aria-label="Cost">How much cost matters${picks('w_cost', [[0, 'Not at all'], [1, 'Some'], [2, 'A lot']], s.w_cost)}</div><div class="f" style="margin-top:14px" role="group" aria-label="Health">How much health matters${picks('w_health', [[0, 'Not at all'], [1, 'Some'], [2, 'A lot']], s.w_health)}<small>How often and how recently you’ve had a meal always count.</small></div>`)}
    ${block(acct ? 'People in your household' : 'People', `${acct ? `<div class="list" style="margin-bottom:10px"><div class="li flat"><span class="grow"><span class="t">${esc(acct.household.name)}</span></span><button class="icon" data-act="name-house" aria-label="Rename your household">${I.edit}</button></div></div>` : ''}<div class="list">${active().map(x => `<div class="li">${face(x.id)}<span class="grow"><span class="t">${esc(x.name)}</span>${logins ? `<span class="soft">${loginOf(x.id) ? esc(loginOf(x.id).username) : 'No login yet'}</span>` : ''}</span>${logins && !loginOf(x.id) ? `<button class="btn" data-act="invite" data-kind="join" data-id="${x.id}">Invite</button>` : ''}<button class="icon" data-act="ren" data-kind="members" data-id="${x.id}" aria-label="Edit ${esc(x.name)}">${I.edit}</button></div>`).join('')}</div><button class="btn wide" style="margin-top:10px" data-act="ren" data-kind="members">Add person</button>${acct ? '<p class="soft" style="margin-top:8px">Kids and guests can be on the list without a login.</p>' : ''}`)}
    ${logins?.households ? block('Other households', `<p class="soft" style="margin-bottom:10px">Each one is separate. They can’t see yours, and you can’t see theirs here.</p>${logins.households.length > 1 ? `<div class="list" style="margin-bottom:10px">${logins.households.filter(h => !h.mine).map(h => `<div class="li flat"><span class="grow"><span class="t">${esc(h.name)}</span><span class="soft">${h.users.map(u => esc(u.username)).join(', ')}</span></span></div>`).join('')}</div>` : ''}<button class="btn wide" data-act="invite" data-kind="home">Invite a new household</button><button class="btn wide" style="margin-top:10px" data-act="resets">Reset someone’s password</button>`) : ''}
    ${block('Smith’s prices', S.kroger ? `${S.kroger.error ? `<p class="err" style="margin-bottom:10px">${esc(S.kroger.error)}</p>` : ''}<p style="margin-bottom:10px">${S.kroger.store ? `Using <b>${esc(S.kroger.store.name)}</b>, ${esc(S.kroger.store.address)}. Prices refresh every day.` : 'Connected. Pick your store to start.'}</p><div class="row-btns"><button class="btn" data-act="${S.kroger.error ? 'kroger' : 'kroger-store'}">${S.kroger.error ? 'Connect again' : S.kroger.store ? 'Change store' : 'Pick store'}</button><button class="btn" data-act="kroger-off">Disconnect</button></div>` : '<p class="soft" style="margin-bottom:10px">See prices and sales on your shopping list.</p><button class="btn wide" data-act="kroger">Connect Smith’s</button>')}
    ${block('Stores', `<p class="soft" style="margin-bottom:10px">All Items always shows everything. Add the stores you want separate lists for.</p><div class="list">${S.stores.filter(x => x.id !== s.all_store).map(x => `<div class="li flat"><span class="grow"><span class="t">${esc(x.name)}</span>${s.default_store === x.id ? '<span class="soft">New items go here</span>' : ''}</span><button class="icon" data-act="ren" data-kind="stores" data-id="${x.id}" aria-label="Edit ${esc(x.name)}">${I.edit}</button></div>`).join('')}</div><button class="btn wide" style="margin-top:10px" data-act="ren" data-kind="stores">Add store</button>`)}
    ${block('Pantry Staples', `<button class="li flat list" data-act="pantry"><span class="grow"><span class="t">${n(S.pantry.length, 'staple')}</span><span class="soft">${S.pantry.length ? esc(S.pantry.slice(0, 4).join(', ')) + (S.pantry.length > 4 ? ' and more' : '') : 'Things you always have at home'}</span></span>${I2('right')}</button>`)}
    ${block('Backup', `<p class="soft" style="margin-bottom:10px">The server saves a copy every night and keeps two weeks of them.${S.drive ? '' : ' Copies to a separate drive aren’t set up yet.'}</p>${S.drive ? `<p style="margin-bottom:10px"${S.drive.ok ? '' : ' class="late"'}>${S.drive.ok ? 'Also copied to the backup drive' : esc(S.drive.message)}${S.drive.saved_at ? `${S.drive.ok ? '' : ' Last good copy:'} ${new Date(S.drive.saved_at).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : ''}.</p>` : ''}<a class="btn wide" href="/api/backup" download>Download a backup</a>`)}
    <p class="soft" style="text-align:center">HomeChore ${esc(S.version)}</p>`);
}
function pantrySheet() {
  openSheet('Pantry Staples', `<p class="soft" style="margin-bottom:14px">Things you always have. Planned meals won’t put them on the shopping list.</p><form id="pantry-form"><div class="add" style="margin:0"><input name="name" required placeholder="Add a staple, like flour" aria-label="Add a staple" autocomplete="off" enterkeyhint="done" maxlength="80"><button class="btn main" aria-label="Add">${I.plus}</button></div><p class="err" role="alert"></p></form><div id="staples" style="margin-top:16px"></div>`); pantryList();
}
const pantryList = () => { const box = $('#staples'); if (box) box.innerHTML = S.pantry.length ? `<div class="list">${S.pantry.map(p => `<div class="li flat"><span class="grow t">${esc(p)}</span><button class="icon" data-act="unstaple" data-name="${esc(p)}" aria-label="Remove ${esc(p)}">${I.x}</button></div>`).join('')}</div>` : '<p class="soft">No staples yet. Salt, oil and flour are good ones to start with.</p>'; };
function renameSheet(kind, x) {
  const p = kind === 'members', word = p ? 'person' : 'store', last = p && active().length < 2;
  openSheet(x ? `Edit ${word}` : `Add ${word}`, `${p && x ? `<div class="portrait">${face(x.id)}<div class="row-btns"><button class="btn" data-act="photo" data-kind="${x.id}">${x.photo ? 'Change photo' : 'Add photo'}</button>${x.photo ? `<button class="btn danger" data-act="no-photo" data-kind="${x.id}">Remove photo</button>` : ''}</div></div>` : ''}<form id="ren-form" data-kind="${kind}" data-id="${x?.id || ''}"><label class="f">Name<input name="name" required maxlength="${p ? 30 : 40}" value="${esc(x?.name)}" autocomplete="off"></label>${p && !x && S.chores.some(c => ['rotate', 'each'].includes(c.mode)) ? `<div class="list"><label class="sw"><span>Join the chores everyone does or takes turns on</span><input type="checkbox" role="switch" name="join" value="1" checked></label></div>` : ''}<p class="err" role="alert"></p><button class="btn main wide">${x ? 'Save name' : `Add ${word}`}</button>${x && !p ? `<button type="button" class="btn wide" data-act="def-store" data-id="${S.settings.default_store === x.id ? '' : x.id}">${S.settings.default_store === x.id ? 'Stop putting new items here' : 'Put new items here by default'}</button>` : ''}${x && !last ? `<button type="button" class="btn danger wide" data-act="rm" data-kind="${kind}" data-id="${x.id}">Remove ${word}</button><p class="soft">${p ? 'Their finished chores stay in the history.' : 'Its items stay in All Items.'}</p>` : ''}</form>`);
}
const b64 = s => Uint8Array.from(atob((s + '==='.slice((s.length + 3) % 4)).replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

/* ---------- photos: pick, drag into place, save ---------- */
function photoSheet(kind) {
  const house = kind === 'house', id = kind === 'me' ? me : kind, W = house ? 1600 : 640, H = house ? 1000 : 640;
  openSheet(house ? 'House photo' : id === me ? 'Your photo' : `Photo of ${who(id).name}`, `<form id="photo-form" data-kind="${house ? 'house' : esc(id)}"><label class="btn wide filepick">Choose a photo<input type="file" accept="image/*" id="crop-file"></label>
    <div id="cropper" hidden><canvas id="crop" width="${W}" height="${H}" class="${house ? '' : 'round'}" tabindex="0" aria-label="Drag to position the photo"></canvas><label class="f">Zoom<input type="range" id="zoom" min="1" max="4" step="0.01" value="1"></label><p class="soft">Drag the photo to line it up.</p></div>
    <p class="err" role="alert"></p><button class="btn main wide" disabled>Save photo</button></form>`);
  ui.crop = null;
}
function drawCrop() {
  const c = $('#crop'), p = ui.crop; if (!c || !p) return; const k = Math.max(c.width / p.img.width, c.height / p.img.height) * p.z, w = p.img.width * k, h = p.img.height * k;
  p.x = Math.min(0, Math.max(c.width - w, p.x)); p.y = Math.min(0, Math.max(c.height - h, p.y)); c.getContext('2d').drawImage(p.img, p.x, p.y, w, h);
}
async function loadCrop(file) {
  const u = URL.createObjectURL(file), img = new Image(); img.src = u; await img.decode();
  // Work from a smaller copy so big phone photos stay quick to drag.
  const k = Math.min(1, 2000 / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(u);
  const v = $('#crop'); if (!v) return; const s = Math.max(v.width / c.width, v.height / c.height); ui.crop = { img: c, z: 1, x: (v.width - c.width * s) / 2, y: (v.height - c.height * s) / 2 };
  $('#cropper').hidden = false; $('#zoom').value = 1; $('#photo-form .main').disabled = false; drawCrop();
}
let drag = null;
document.addEventListener('pointerdown', e => { if (e.target.id === 'crop' && ui.crop) { e.target.setPointerCapture(e.pointerId); drag = [e.clientX, e.clientY]; } });
document.addEventListener('pointermove', e => { if (!drag || e.target.id !== 'crop') return; const k = e.target.width / e.target.clientWidth; ui.crop.x += (e.clientX - drag[0]) * k; ui.crop.y += (e.clientY - drag[1]) * k; drag = [e.clientX, e.clientY]; drawCrop(); });
for (const t of ['pointerup', 'pointercancel']) document.addEventListener(t, () => { drag = null; });

/* ---------- celebrating ---------- */
const calm = matchMedia('(prefers-reduced-motion: reduce)'), wait = t => new Promise(r => setTimeout(r, t));
const COLORS = ['#ff5a3c', '#ffc93c', '#2f55e0', '#24b26f', '#ff7eb6', '#48c5f5'];
let bits = [], raf = 0;
function confetti(x, y, { count = 34, emoji = [], rain = false } = {}) {
  if (calm.matches) return; let c = $('#party'); if (!c) { c = document.createElement('canvas'); c.id = 'party'; c.setAttribute('aria-hidden', 'true'); }
  (sheet.open ? sheet : document.body).append(c); const d = Math.min(devicePixelRatio || 1, 2); c.width = innerWidth * d; c.height = innerHeight * d;
  for (let i = 0; i < count; i++) {
    const a = rain ? Math.PI / 2 : -Math.PI / 2 + (Math.random() - .5) * 2.7, v = rain ? 90 + Math.random() * 200 : 230 + Math.random() * 430, em = emoji.length && i % 5 === 0 ? emoji[i / 5 % emoji.length] : null;
    bits.push({ x: rain ? Math.random() * innerWidth : x, y: rain ? -20 - Math.random() * innerHeight * .7 : y, vx: rain ? (Math.random() - .5) * 90 : Math.cos(a) * v, vy: Math.sin(a) * v, r: Math.random() * 6, vr: (Math.random() - .5) * 11, s: em ? 21 + Math.random() * 11 : 5 + Math.random() * 7, c: COLORS[i % COLORS.length], k: i % 3, em, t: 0, life: rain ? 3.2 : .95 + Math.random() * .5, g: rain ? 130 : 900 });
  }
  if (!raf) { let last = performance.now(); const go = now => {
    const dt = Math.min(.04, (now - last) / 1000); last = now; const g = c.getContext('2d'); g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, innerWidth, innerHeight);
    bits = bits.filter(b => (b.t += dt) < b.life && b.y < innerHeight + 40);
    for (const b of bits) {
      b.vy += b.g * dt; b.vx *= 1 - 1.3 * dt; b.x += b.vx * dt; b.y += b.vy * dt; b.r += b.vr * dt;
      g.save(); g.globalAlpha = Math.min(1, (b.life - b.t) * 4); g.translate(b.x, b.y); g.rotate(b.r); g.fillStyle = g.strokeStyle = b.c;
      if (b.em) { g.font = `${b.s}px system-ui`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(b.em, 0, 0); }
      else if (b.k === 0) { g.beginPath(); g.ellipse(0, 0, b.s, b.s * .72, 0, 0, 7); g.fill(); }
      else if (b.k === 1) { g.lineWidth = 3.4; g.beginPath(); g.arc(0, 0, b.s * .8, 0, 7); g.stroke(); }
      else { g.lineWidth = 5; g.lineCap = 'round'; g.beginPath(); g.moveTo(-b.s, 0); g.quadraticCurveTo(0, -b.s, b.s, 0); g.stroke(); }
      g.restore();
    }
    if (bits.length) raf = requestAnimationFrame(go); else { raf = 0; c.remove(); }
  }; raf = requestAnimationFrame(go); }
}
const CHEERS = ['Boom!', 'Nailed it!', 'Nice one!', 'So shiny!', 'Crushed it!', 'Look at you go!'];
function flyPoints(r, p) { if (!p || calm.matches) return; const f = document.createElement('span'); f.className = 'fly'; f.setAttribute('aria-hidden', 'true'); f.textContent = '+' + p; f.style.left = r.left + r.width / 2 + 'px'; f.style.top = r.top + 'px'; document.body.append(f); setTimeout(() => f.remove(), 1100); }
function finale() {
  confetti(0, 0, { rain: true, count: 130, emoji: ['✨', '🎉', '🧼', '⭐'] });
  const d = document.createElement('button'); d.className = 'finale'; d.setAttribute('aria-label', 'All done for today. Tap to close.'); d.innerHTML = `<span class="crew">${active().map(m => face(m.id)).join('')}</span><strong>All done<br>for today!</strong>`;
  d.onclick = () => d.remove(); document.body.append(d); setTimeout(() => d.classList.add('out'), 2500); setTimeout(() => d.remove(), 2850);
}
// No day given means today, and the server knows which day that is. This phone may still be showing yesterday's copy.
async function finishChore(c, by = me, on) {
  const e = $(`#view .check[data-id="${c.id}"]`) || document.createElement('button'), row = e.closest('.li') || e, before = dueChores().length; ui.hold = (ui.hold || 0) + 1; e.disabled = true; e.classList.add('on');
  let r = null, err = null, saved = false; const path = `/chores/${c.id}/complete`, b = { id: uid(), member_id: by, done_on: on, at: Date.now(), due: c.next_due };
  try {
    // No connection: keep it on this device and carry on as if it had been sent.
    try { if (!online) throw new Offline(); r = await api('POST', path, b, 6000); } catch (x) { if (!(x instanceof Offline)) throw x; saved = true; setOnline(false); later('POST', path, { ...b, offline: true }); }
    const at = e.getBoundingClientRect(), box = e.isConnected && at.top > 0 && at.bottom < innerHeight ? at : new DOMRect(innerWidth / 2, innerHeight * .5, 0, 0); confetti(box.left + box.width / 2, box.top + box.height / 2, { emoji: [jobIcon(c), '✨'] }); flyPoints(box, c.points); row.classList.add('yay');
    if (!calm.matches && c.repeat_type === 'asneeded') await wait(700); // it stays on the list
    else if (!calm.matches) { await wait(620); row.style.height = row.offsetHeight + 'px'; row.offsetHeight; row.classList.add('bye'); await wait(300); }
  } catch (x) { err = x; }
  // Finished right away, even if fetching the new list fails.
  if (r) { S.chores = S.chores.flatMap(x => x.id !== c.id ? [x] : r.chore ? [r.chore] : []); S.done_today = [...S.done_today.filter(d => d.chore_id !== c.id), ...r.done]; store.set('state', S); }
  ui.hold--; if (saved) refresh(); else await refresh(); if (!ui.hold) render();
  if (err) { if (err instanceof Offline) setOnline(false); return toast(err.message); }
  const back = !on || on === S.today ? '' : on === plus(S.today, -1) ? ' yesterday' : ` on ${near(on)}`, late = !back && c.next_due && c.next_due < S.today;
  toast(`${CHEERS[Math.floor(Math.random() * CHEERS.length)]} ${c.title} done${c.mode === 'each' ? (c.rotation.length === 2 ? ' for both of you' : ` for all ${c.rotation.length} of you`) : by === me ? '' : ` by ${who(by).name}`}${back}${saved ? '. It’ll sync when you reconnect' : ''}`, 'Undo', () => { if (!saved) return act('DELETE', '/completions/' + r.id, { together: true }, 'Put back'); takeBack(b.id); toast('Put back'); refresh(); }, by,
    // Checked off the morning after? One tap fixes the day.
    late && ['It was yesterday', () => { const y = plus(S.today, -1), said = `${c.title} counted for yesterday`; if (!saved) return act('PATCH', '/completions/' + r.id, { done_on: y }, said); takeBack(b.id); later('POST', path, { ...b, id: uid(), done_on: y, offline: true }); render(); toast(said); refresh(); }]);
  if (before && c.next_due && c.next_due <= S.today && !dueChores().length) finale();
}

/* ---------- taps ---------- */
const shopped = r => r?.listed ? `. ${n(r.listed, 'item')} added to shopping` : '';
const planned = (r, date, meal, extra, offer = true) => { closeSheet(); meal === 'snack' ? toast(`Snack added${shopped(r)}`) : extra ? toast(`Added to ${meal}: ${near(date)}${shopped(r)}`) : offer ? toast(`Planned for ${near(date)}${shopped(r)}`, 'Add a side', () => pickSheet(date, meal, true)) : toast(`Planned for ${near(date)}`); };
const twice = (el, label) => { if (el.dataset.sure) return true; el.dataset.sure = 1; const t = el.textContent; el.textContent = label; setTimeout(() => { delete el.dataset.sure; el.textContent = t; }, 3500); return false; };
const A = {
  close: goBack, retry: () => refresh(), settings: settingsSheet,
  another(e) { const l = document.createElement('label'); l.className = 'f'; l.innerHTML = 'Who else?<input name="names" maxlength="30" autocomplete="off">'; e.before(l); $('input', l).focus(); },
  'new-me': () => renameSheet('members'),
  async 'sign-out'(e) {
    if (!twice(e, 'Tap again to sign out')) return; try { await flush(); } catch { /* checked next */ }
    if (outbox.length) return toast('Some changes haven’t been sent yet. Connect to the server first.');
    await pushOff(); try { await api('POST', '/account/logout', {}); } catch (x) { return toast(x.message); } es?.close(); closeSheet(); await forget(); gate = { is: 'login' }; known = true; render();
  },
  'show-password': el => { const i = el.previousElementSibling, show = i.type === 'password', at = [i.selectionStart, i.selectionEnd]; i.type = show ? 'text' : 'password'; el.textContent = show ? 'Hide' : 'Show'; el.setAttribute('aria-label', el.getAttribute('aria-label').replace(/^\w+/, el.textContent)); if (document.activeElement === i) i.setSelectionRange(...at); },
  'new-password': () => openSheet('Change password', `<form id="pw-form"><input type="hidden" name="username" value="${esc(acct.username)}" autocomplete="username">${passField('current', 'Current password')}${passField('password', 'New password', 1)}<p class="soft">Your other devices will need to sign in again.</p>${gateEnd('Save password')}`),
  'name-house': () => openSheet('Rename your household', `<form id="house-form"><label class="f">Name<input name="name" required maxlength="40" value="${esc(acct.household.name)}" autocomplete="off"></label>${gateEnd('Save name')}`),
  resets: () => openSheet('Reset a password', `<p class="soft" style="margin-bottom:14px">Pick who’s locked out. You’ll get a link to send them that works once, for one day.</p>${ui.logins.households.map(h => block(esc(h.name), `<div class="list">${h.users.map(u => `<button class="li" data-act="invite" data-kind="reset" data-id="${esc(u.id)}" data-name="${esc(u.username)}"><span class="grow t">${esc(u.username)}</span>${I2('right')}</button>`).join('')}</div>`)).join('')}`),
  async invite(e) {
    const { kind, id, name } = e.dataset; e.disabled = true; let r; try { r = await api('POST', '/account/invites', { kind, ...(kind === 'join' ? { member_id: id } : { user_id: id }) }); } catch (x) { e.disabled = false; return toast(x.message); }
    const url = location.origin + r.path, to = kind === 'join' ? who(id)?.name : name;
    openSheet(kind === 'home' ? 'Invite a new household' : kind === 'reset' ? `New password for ${to}` : `Invite ${to}`, `<p style="margin-bottom:14px">${kind === 'home' ? 'Send this to one person. They’ll set up their own household and can invite their family from there.' : kind === 'reset' ? 'Send this only to them. It lets whoever opens it choose the new password.' : `Send this only to ${esc(to)}. It connects their login to the chores and points they already have.`}</p><label class="f">Link<input id="invite-link" readonly value="${esc(url)}"></label><div class="row-btns" style="margin:14px 0">${navigator.share ? `<button class="btn main" data-act="share-link">Send</button>` : ''}<button class="btn${navigator.share ? '' : ' main'}" data-act="copy-link">Copy link</button></div><p class="soft">It works once and expires in ${kind === 'reset' ? 'a day' : '7 days'}. Their phone needs to be on your Tailscale before it will open.</p>`);
  },
  async 'share-link'() { try { await navigator.share({ title: 'HomeChore', url: $('#invite-link').value }); } catch { /* closed without sending */ } },
  async 'copy-link'() { const i = $('#invite-link'); try { await navigator.clipboard.writeText(i.value); } catch { i.select(); document.execCommand('copy'); } toast('Link copied'); },
  iam: e => { ui.whose = {}; me = e.dataset.id; store.set('me', me); route(); }, switch: () => { me = null; store.set('me', null); pushOff().finally(() => { closeSheet(); render(); }); },
  // Your chore or anyone's: one tap. Someone else's turn: ask who really did it.
  done(e) { const c = S.chores.find(x => x.id === e.dataset.id); if (!c) return; isFor(c, me) ? finishChore(c) : doneSheet(c); },
  undone(e) { const c = S.chores.find(x => x.id === e.dataset.id), d = c && doneEntry(c); if (d && waiting[d.of]) { takeBack(d.of); toast(`${c.title} is back on the list`); return void refresh(); } if (d) { e.disabled = true; act('DELETE', '/completions/' + d.id, { together: true }, `${c.title} is back on the list`).then(r => { if (!r) e.disabled = false; }); } },
  'done-by'(e) { const c = S.chores.find(x => x.id === e.dataset.id), by = e.dataset.who, pick = $('#when input:checked')?.value, on = pick === 'other' ? $('#when-date').value : pick === 'today' ? undefined : pick; if (on === '' || on > S.today) return toast('Pick a day that isn’t in the future.'); closeSheet(); if (c) finishChore(c, by, on); },
  'edit-chore': e => choreSheet(S.chores.find(c => c.id === e.dataset.id)),
  bump(e) { const i = $('input', e.parentElement); i.value = Math.min(+i.max || 100, Math.max(0, (Number(i.value) || 0) + +e.dataset.id)); i.dispatchEvent(new Event('change', { bubbles: true })); i.classList.remove('hop'); i.offsetWidth; i.classList.add('hop'); },
  async thawed(e) { await act('POST', '/plan/thawed', { ids: e.dataset.ids.split(' ') }, 'Nice, it’s thawing'); },
  'add-ing': () => $('.amt', addIng()).focus(), 'del-ing': e => { const row = e.closest('.ing'); if ($$('.ing').length > 1) row.remove(); else $$('input', row).forEach(i => { i.value = ''; }); },
  unit(e) { if (e.dataset.id === 'Optional') { const w = $('.what', e.closest('.ing')); w.value = isOpt(w.value) ? w.value.replace(/\s*\(\s*optional\s*\)|[,;–—-]?\s*\boptional\b[\s:]*/i, ' ').replace(/\s+/g, ' ').trim() : `${w.value.trim()} (optional)`.trim(); if (w.value === '(optional)') { w.focus(); w.setSelectionRange(0, 0); } return; }
    const a = $('.amt', e.closest('.ing')), u = e.dataset.id; a.value = u === 'As needed' ? u : withUnit(a.value, u); if (u === 'As needed') $('.what', e.closest('.ing')).focus(); },
  cook: () => cookView(ui.r, ui.serv), 'cook-go'(e) { ui.cook.i = Math.max(0, Math.min(ui.cook.r.steps.length, ui.cook.i + +e.dataset.id)); drawCook(); },
  'cook-done'() { const r = ui.cook.r; store.set('cook', null); closeSheet(); ui.r = r; S.plan.some(p => p.recipe_id === r.id && p.date === S.today) ? toast('Enjoy your meal!') : toast('Enjoy your meal!', 'We had this', () => A.had()); },
  timer: e => startTimer(+e.dataset.secs, `${ui.cook.r.title}, step ${e.dataset.id}`), 'timer-x': e => dropTimer(e.dataset.id),
  'paste-week': pasteWeek, pack: packSheet, async 'pack-skip'() { if (await act('POST', '/chores/pack', { skip: true })) closeSheet(); },
  examples: () => act('POST', '/chores/examples', {}, 'Examples added'), async 'clear-examples'(e) { if (twice(e, 'Tap again to clear')) act('POST', '/chores/examples/clear', {}, 'Examples cleared'); },
  photo: e => photoSheet(e.dataset.kind), async 'no-photo'(e) { const k = e.dataset.kind; if (await act('PATCH', k === 'house' ? '/settings' : '/members/' + k, k === 'house' ? { house_data: '' } : { photo_data: '' }, 'Photo removed')) settingsSheet(); },
  noprompt() { store.set('noprompt', true); render(); },
  chore: e => doneSheet(S.chores.find(c => c.id === e.dataset.id)), 'new-chore': () => choreSheet(),
  async skip(e) { if (await act('POST', `/chores/${e.dataset.id}/skip`, {}, 'Skipped to the next time')) closeSheet(); },
  topic: e => { const t = S.topics.find(x => x.id === e.dataset.id); if (t) topicSheet(t); }, 'new-topic': () => topicForm(), 'edit-topic': e => topicForm(S.topics.find(x => x.id === e.dataset.id)), async 'del-topic'(e) { if (twice(e, 'Tap again to delete') && await act('DELETE', '/topics/' + e.dataset.id, {}, 'Topic deleted')) closeSheet(); },
  async 'del-chore'(e) { if (twice(e, 'Tap again to delete') && await act('DELETE', '/chores/' + e.dataset.id, {}, 'Chore deleted')) closeSheet(); },
  ctab(e) { ui.chores = e.dataset.id; render(); loadChoreTab().then(render); },
  entry: e => entrySheet(ui.hist.rows.find(r => r.id === e.dataset.id)),
  async unlog(e) { if (await act('DELETE', '/completions/' + e.dataset.id, {}, 'Entry removed')) closeSheet(); },
  async 'more-hist'() { try { const h = await api('GET', '/completions?before=' + ui.hist.next); ui.hist = { rows: [...ui.hist.rows, ...h.rows], next: h.next }; render(); } catch (e) { toast(e.message); } },
  span(e) { ui.span = +e.dataset.id; store.set('span', ui.span); render(); }, week(e) { ui.week += +e.dataset.id * ui.span / 7; render(); },
  pick: e => pickSheet(e.dataset.date, e.dataset.meal), kind: e => pickSheet(e.dataset.date, e.dataset.meal, e.dataset.id === '1'), side: e => pickSheet(e.dataset.date, e.dataset.meal, true, e.dataset.main), meal: e => mealSheet(S.plan.find(p => p.id === e.dataset.id)),
  async plan(e) { const { id, date, meal } = e.dataset, extra = !!$('#own-form').dataset.extra; const r = await act('POST', '/plan', { recipe_id: id, date, meal, extra, main_id: $('#own-form').dataset.main }); if (r) planned(r, date, meal, extra); },
  async 'plan-own'(e) { const { date, meal, title } = e.dataset, extra = !!$('#own-form').dataset.extra; const r = await act('POST', '/plan', { title: title || $('#pq').value, date, meal, extra, main_id: $('#own-form').dataset.main }); if (r) planned(r, date, meal, extra, !title || title === 'Leftovers'); },
  async unplan(e) { const r = await act('DELETE', '/plan/' + e.dataset.id, {}); if (r) { closeSheet(); toast(r.unlisted ? 'Removed from plan and shopping' : 'Removed from plan'); } },
  async 'skip-meal'(e) { if (await act('PATCH', '/plan/' + e.dataset.id, { skipped: !!e.dataset.v }, e.dataset.v ? 'Noted, it won’t count as eaten' : 'Counted as eaten')) closeSheet(); },
  async fill(e) { const r = await act('POST', '/plan/fill', { from: e.dataset.from, to: e.dataset.to }); if (!r) return; r.ids.length ? toast(`Added ${n(r.ids.length, 'dinner')}`, 'Undo', () => act('POST', '/plan/undo-fill', { ids: r.ids }, 'Undone')) : toast(S.recipes.length ? 'No recipes left that you haven’t had recently.' : 'Add some recipes first.'); },
  'list-week': e => ingredientSheet(`from=${e.dataset.from}&to=${e.dataset.to}`, 'Add ingredients'),
  whose(e) { ui.whose[ui.tab] = e.dataset.id; render(); }, rf(e) { ui.rf = e.dataset.id; render(); }, recipe: e => recipeSheet(e.dataset.id, e.dataset.servings), 'new-recipe': newRecipeSheet, 'list-import': listImportSheet, async tested(e) { if (await act('PATCH', '/recipes/' + e.dataset.id, { tested: true }, 'Label removed')) recipeSheet(e.dataset.id); }, 'paste-page': e => pasteSheet(e.dataset.id && recipe(e.dataset.id)), sender: senderSheet, 'sender-hint': (e, ev) => { ev.preventDefault(); toast('Drag it up to your bookmarks bar'); },
  async 'copy-sender'() { try { await navigator.clipboard.writeText(sendLink()); toast('Code copied'); } catch { toast('Copying didn’t work. Try from Safari.'); } }, 'new-snack': () => snackSheet(),
  async 'snack-week'(e) { const r = await act('POST', '/plan', { recipe_id: e.dataset.id, meal: 'snack', date: plus(weekStart(S.today), 6) }); if (r) { closeSheet(); toast(`Snack added${shopped(r)}`); } },
  async 'snack-buy'(e) { if (await act('POST', '/items', { text: recipe(e.dataset.id).title }, 'Added to shopping')) closeSheet(); },
  async 'snack-recipe'(e) { try { recipeForm(await api('GET', '/recipes/' + e.dataset.id)); } catch (x) { toast(x.message); } }, async 'retry-recipes'(e) { const r = await act('POST', '/recipes/retry', { id: e.dataset.id }); if (r) { closeSheet(); toast(`Trying ${n(r.trying, 'recipe')} again`); } }, 'blank-recipe': () => recipeForm({ source_url: $('#import-form')?.url.value || '', ...(ui.forMeal ? { title: ui.forMeal.title, tags: [ui.forMeal.extra ? 'side' : 'meal'] } : {}) }), 'new-meal'() { const d = $('#own-form').dataset; ui.forMeal = { date: d.date, meal: d.meal, extra: !!d.extra, main_id: d.main, title: $('#pq').value.trim() }; newMealSheet(); }, 'edit-recipe': () => recipeForm(ui.r),
  serv(e) { ui.serv = Math.min(99, Math.max(1, ui.serv + +e.dataset.id)); drawIng(); },
  async fav() { if (await act('PATCH', '/recipes/' + ui.r.id, { favorite: !ui.r.favorite })) { const s = ui.serv; recipeSheet(ui.r.id, s); } },
  'plan-recipe': () => openSheet('Plan ' + ui.r.title, `<form id="when-form"><div class="f" role="group" aria-label="Meal">Meal${picks('meal', [['dinner', 'Dinner'], ['lunch', 'Lunch'], ['snack', 'Snacks']], ui.r.tags.includes('snack') && !isMeal(ui.r) ? 'snack' : ui.r.meal === 'lunch' ? 'lunch' : 'dinner')}</div><div class="f" role="group" aria-label="Day">Day${picks('date', Array.from({ length: 14 }, (_, i) => plus(S.today, i)).map(d => [d, gap(d, S.today) < 2 ? near(d) : fmt(d, { weekday: 'short', day: 'numeric' })]), [14].flatMap(() => Array.from({ length: 14 }, (_, i) => plus(S.today, i)).find(d => isMeal(ui.r) ? !hasMain(d, 'dinner') : hasMain(d, 'dinner')) || S.today))}</div><p class="err" role="alert"></p><button class="btn main wide">Add to plan</button></form>`),
  'list-recipe': () => ingredientSheet(`recipe=${ui.r.id}&servings=${ui.serv || ''}`, 'Add ingredients'),
  had: () => openSheet('When did you have it?', `<form id="had-form"><h3>${esc(ui.r.title)}</h3><div class="two"><label class="f">Day<input type="date" name="date" required max="${S.today}" value="${S.today}"></label><label class="f">Meal<select name="meal"><option value="dinner">Dinner</option><option value="lunch">Lunch</option></select></label></div><p class="soft">This is how HomeChore learns how often you eat it.</p><p class="err" role="alert"></p><button class="btn main wide">Save</button></form>`),
  async 'del-recipe'(e) { if (twice(e, 'Tap again to delete') && await act('DELETE', '/recipes/' + e.dataset.id, {}, 'Recipe deleted')) closeSheet(); },
  line(e) { const l = ui.lines[e.dataset.id]; l.on = !l.on; e.classList.toggle('on', l.on); e.setAttribute('aria-checked', l.on); countLines(); },
  store(e) { ui.store = e.dataset.id; store.set('store', ui.store); render(); }, 'new-store': () => renameSheet('stores'),
  past(e) { const k = S.known.find(x => x.key === e.dataset.id); shop('POST', '/items', { id: uid(), text: k.name, store_id: S.stores.some(s => s.id === k.store_id) ? k.store_id : ui.store }); drawPast(); },
  async 'past-n'(e) { const v = +e.dataset.n; if (v > 0) await act('PATCH', '/items/' + e.dataset.id, { amount_text: String(Math.round(v * 1000) / 1000) }); else await act('DELETE', '/items/' + e.dataset.id, {}, 'Removed'); drawPast(); },
  again(e) { // keeps an amount you'd started typing, like "2 gar"
    const k = S.known.find(x => x.key === e.dataset.id), qi = $('#qi'), amount = /^[\d\s./½¼¾]+/.exec(qi.value.trim())?.[0] || ''; qi.value = '';
    shop('POST', '/items', { id: uid(), text: amount + k.name, store_id: S.stores.some(s => s.id === k.store_id) ? k.store_id : ui.store });
  },
  tick(e) { const i = S.items.find(x => x.id === e.dataset.id); shop('PATCH', '/items/' + i.id, { checked: !i.checked_at }); }, item: e => itemSheet(S.items.find(i => i.id === e.dataset.id)),
  async forget(e) { if (await act('POST', '/items/forget', { key: e.dataset.id }, 'It won’t be suggested')) closeSheet(); },
  pantry: pantrySheet, async unstaple(e) { const name = e.dataset.name; if (await act('POST', '/pantry/remove', { name })) { pantryList(); toast(`${name} removed`, 'Undo', async () => { await act('POST', '/pantry', { name }); pantryList(); }); } },
  async staple(e) { const r = await act('POST', '/pantry', { name: e.dataset.name, item_id: e.dataset.id }); if (r) { closeSheet(); toast(`${r.name} is a staple now`); } },
  costs: costSheet, health: healthSheet, price: e => priceSheet(e.dataset.name, e.dataset.key), match: e => matchSheet(S.items.find(i => i.id === e.dataset.id) || { key: e.dataset.key, name: e.dataset.name }), async 'pick-match'(e) { if (await act('POST', '/kroger/pick', { key: e.dataset.key, id: e.dataset.id }, 'Got it')) ui.back ? await goBack() : closeSheet(); },
  'kroger': () => S.kroger_ready ? zipSheet() : krogerSheet(), async 'kroger-store'() { try { storesSheet((await api('POST', '/kroger/stores', {}, 25000)).stores); } catch (x) { toast(x.message); } }, async 'use-store'(e) { if (await act('POST', '/kroger/store', { ...e.dataset }, 'Getting prices for your list')) closeSheet(); }, async 'kroger-off'(e) { if (twice(e, 'Tap again to disconnect') && await act('POST', '/kroger/disconnect', {}, 'Disconnected')) closeSheet(); },
  async 'del-item'(e) { if (await act('DELETE', '/items/' + e.dataset.id, {}, 'Removed')) closeSheet(); }, clear: () => act('POST', '/items/clear', { store_id: ui.store }, 'Cleared'),
  ren: e => renameSheet(e.dataset.kind, (e.dataset.kind === 'members' ? S.members : S.stores).find(x => x.id === e.dataset.id)),
  async rm(e) { if (twice(e, 'Tap again to remove') && await act('DELETE', `/${e.dataset.kind}/${e.dataset.id}`, {}, 'Removed')) closeSheet(); }, async 'def-store'(e) { if (await act('PATCH', '/settings', { default_store: e.dataset.id || null }, 'Saved')) closeSheet(); },
  async 'push-on'(e) {
    e.disabled = true;
    try { if (await Notification.requestPermission() !== 'granted') throw new Error('Notifications weren’t allowed.'); const reg = await navigator.serviceWorker.ready, sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(S.push_key) }); await api('POST', '/push/subscribe', { subscription: sub.toJSON() }); toast('Notifications are on'); }
    catch (err) { toast(err.message || 'Notifications couldn’t be turned on.'); } settingsSheet();
  },
  async 'push-off'() { await pushOff(); toast('Notifications are off on this device'); settingsSheet(); },
  async 'push-test'() { try { const r = await api('POST', '/push/test', {}); toast(r.sent ? 'Test sent' : 'The test didn’t go through. Turn notifications off and on again.'); } catch (e) { toast(e.message); } }
};
async function pushOff() { try { const s = await (await navigator.serviceWorker?.getRegistration())?.pushManager?.getSubscription(); if (s) { await api('POST', '/push/unsubscribe', { endpoint: s.endpoint }); await s.unsubscribe(); } } catch { /* nothing to turn off */ } }
document.addEventListener('mousedown', e => { if (e.target.closest('.pw button')) e.preventDefault(); }); // showing a password keeps the phone's keyboard up
document.addEventListener('click', e => { const el = e.target.closest('[data-act]'); if (el && !el.disabled) A[el.dataset.act]?.(el, e); });

/* ---------- forms ---------- */
const vals = f => { const d = new FormData(f), o = Object.fromEntries(d); for (const k of ['days', 'rotation', 'names', 'tags']) if (d.has(k)) o[k] = d.getAll(k); return o; };
const F = {
  async 'login-form'(f, v) { await goIn(await api('POST', '/account/login', v, 20000)); },
  async 'code-form'(f, v) { const r = await api('POST', '/account/setup/check', v, 20000); gate = { is: 'setup', people: r.people }; ui.code = v.code; render(); },
  async 'first-form'(f, v) { if (gate.people.length && !v.member_id) throw new Error('Pick which one is you.'); await goIn(await api('POST', '/account/setup', { ...v, code: ui.code }, 30000), 'Your account is ready'); },
  async 'join-form'(f, v) { const token = pass, reset = gate.kind === 'reset'; await goIn(await api('POST', '/account/invite/accept', { ...v, token }, 30000), reset ? 'New password saved' : `Welcome to ${gate.household || v.household || 'HomeChore'}`); },
  async 'pw-form'(f, v) { await enter(await api('POST', '/account/password', v, 20000)); listen(); return 'Password changed'; },
  async 'house-form'(f, v) { acct = await api('POST', '/account/household', v); store.set('acct', acct); return 'Name saved'; },
  async setup(f, v) { await api('POST', '/setup', { names: v.names.filter(x => x.trim()) }); await refresh(); me = S.members[0].id; store.set('me', me); route(); },
  async 'chore-form'(f, v) {
    const map = { d1: ['days', 1], d7: ['days', 7], d14: ['days', 14], days: ['days', v.every], weekdays: ['weekdays'], weeks: ['weeks', v.weeks], months: ['months', v.months], yearly: ['months', 12], asneeded: ['asneeded'], monthly: ['monthly', v.next_due ? Number(v.next_due.slice(8)) : undefined], none: ['none'] }[v.repeat], old = S.chores.find(c => c.id === f.dataset.id);
    if (v.repeat === 'monthly' && old?.repeat_type === 'monthly' && old.next_due === v.next_due) map[1] = old.repeat_every;
    const b = { title: v.title, notes: v.notes, emoji: v.emoji || '', points: v.points, repeat_type: map[0], repeat_every: map[1] ?? null, repeat_days: v.repeat === 'weeks' ? [v.wday] : v.days || [], mode: v.mode, rotation: v.mode === 'rotate' ? v.rotation || [] : v.mode === 'each' ? (active().length > 2 ? v.rotation || [] : active().map(m => m.id)) : [], turn: v.turn, next_due: v.next_due || null };
    if (['weekdays', 'weeks'].includes(v.repeat) && b.next_due && b.repeat_days.length && !b.repeat_days.includes(String(D(b.next_due).getUTCDay()))) while (!b.repeat_days.includes(String(D(b.next_due).getUTCDay()))) b.next_due = plus(b.next_due, 1);
    f.dataset.id ? await api('PATCH', '/chores/' + f.dataset.id, b) : await api('POST', '/chores', b); return f.dataset.id ? 'Chore saved' : 'Chore added';
  },
  async 'photo-form'(f) { const d = $('#crop').toDataURL('image/jpeg', .87), k = f.dataset.kind; await api('PATCH', k === 'house' ? '/settings' : '/members/' + k, k === 'house' ? { house_data: d } : { photo_data: d }, 45000); return 'Photo saved'; },
  async 'entry-form'(f, v) { await api('PATCH', '/completions/' + f.dataset.id, v); return 'Entry updated'; },
  async 'own-form'(f, v) { if (!v.title.trim()) return false; const { date, meal } = f.dataset, r = S.recipes.find(x => x.title.toLowerCase() === v.title.trim().toLowerCase()); return api('POST', '/plan', { date, meal, title: v.title, recipe_id: r?.id, extra: !!f.dataset.extra, main_id: f.dataset.main }).then(x => (meal === 'snack' ? 'Snack added' : f.dataset.extra ? `Added to ${meal}: ${near(date)}` : `Planned for ${near(date)}`) + shopped(x)); },
  async 'topic-form'(f, v) { await api(f.dataset.id ? 'PATCH' : 'POST', '/topics' + (f.dataset.id ? '/' + f.dataset.id : ''), v); return 'Topic saved'; },
  async 'meal-form'(f, v) { await api('PATCH', '/plan/' + f.dataset.id, v); return 'Meal saved'; }, async 'when-form'(f, v) { if (v.meal === 'snack') v.date = plus(weekStart(v.date), 6); const x = await api('POST', '/plan', { ...v, recipe_id: ui.r.id, servings: ui.serv }); return `${v.meal === 'snack' ? 'Snack added' : `Planned for ${near(v.date)}`}${shopped(x)}`; }, async 'had-form'(f, v) { await api('POST', '/plan', { ...v, recipe_id: ui.r.id, had: true }); return 'Saved'; },
  async 'import-form'(f, v) {
    const r = await api('POST', '/recipes/import', { url: v.url }, 45000);
    if (r.duplicate) return haveIt(r.duplicate);
    recipeForm(r.recipe, r.recipe.found ? '' : 'That page doesn’t share its recipe in a form HomeChore can read. The link is saved here, so you can paste in the ingredients and steps.'); return false;
  },
  'match-form'(f, v) { matchSheet({ key: f.dataset.key, name: f.dataset.name }, v.look); }, async 'kroger-form'(f, v) { storesSheet((await api('POST', '/kroger/connect', v, 30000)).stores); }, async 'price-form'(f, v) { await api('POST', '/prices', { ...v, amount: v.amount || '1', name: f.dataset.name }); return v.price ? 'Price saved' : 'Back to the estimate'; },
  async 'timer-form'(f, v) { const m = Number(v.min); if (m > 0) startTimer(m * 60, `${ui.cook.r.title}, step ${ui.cook.i}`); f.reset(); f.closest('details').open = false; hideKeyboard(); },
  async 'add-form'(f, v) { const name = (v.name || '').trim(), q = Number(v.qty); if (!name) { f.name.focus?.(); throw new Error('Type an item, or tap Add next to one below.'); }
    shop('POST', '/items', { id: uid(), text: name, store_id: ui.store, ...(q > 0 && (q !== 1 || v.unit) ? { amount: `${q} ${v.unit}`.trim() } : {}) }); f.reset(); hideKeyboard(); drawPast(); toast(`Added ${name}`); },
  async 'paste-week'(f, v) { weekSheet(await api('POST', '/plan/parse', { text: v.text })); },
  async 'week-form'(f, v) { const meals = [...f.querySelectorAll('[data-meal]')].map(x => ({ date: ui.pasted.days[x.dataset.day].date, meal: x.dataset.meal, title: x.value.trim() })).filter(x => x.title), r = await api('POST', '/plan/paste', { meals, replace: !!v.replace }); return `Added ${n(r.added, 'meal')}${r.kept ? `, kept ${r.kept} already planned` : ''}`; },
  async 'pack-form'(f, v) { const r = await api('POST', '/chores/pack', v); return `Added ${n(r.added, 'chore')}`; },
  async 'snack-form'(f, v) { await api('POST', '/snacks', { ...v, id: f.dataset.id || undefined }); return 'Snack saved'; },
  async 'paste-form'(f, v) { const r = await api('POST', '/recipes/parse', { text: v.text, url: v.url || undefined, id: f.dataset.id || undefined }, 20000); if (r.duplicate) return haveIt(r.duplicate); recipeForm({ ...r.recipe, from_page: true, ...(f.dataset.id || r.id ? { id: f.dataset.id || r.id } : {}) }, 'Here’s what I found. Fix anything that looks off, then save.'); return false; },
  async 'list-form'(f, v) { const r = await api('POST', '/recipes/import-list', v); return r.adding ? `Getting ${n(r.adding, 'recipe')}${r.already ? `. ${r.already} already saved` : ''}` : 'You already have all of these'; },
  async 'recipe-form'(f, v) { delete v['']; const b = { ...v, ingredients: readIngs(f), ...(ui.fromPage ? { from_page: true } : {}), ...(ui.nutrition ? { nutrition: ui.nutrition } : {}), tags: v.tags || [], image_data: ui.photo || undefined, image_url: ui.photo ? undefined : f.dataset.image || undefined }; if (f.dataset.id) await api('PATCH', '/recipes/' + f.dataset.id, b, 45000); else f.dataset.id = (await api('POST', '/recipes', b, 45000)).id; return ui.forMeal ? planNew(f.dataset.id) : 'Recipe saved'; },
  async 'ing-form'() { const on = ui.lines.filter(l => l.on); await api('POST', '/items/bulk', { lines: on, plan_ids: ui.entries.map(e => e.id) }); return on.length ? `Added ${n(on.length, 'item')}` : 'Marked as shopped'; },
  async 'item-form'(f, v) { const b = { name: v.name, optional: !!v.optional, store_id: v.store_id, section: v.section, ...($('#amounts', f).dataset.touched ? { amount_text: readAmounts(f) } : {}) }, was = S.items.find(i => i.id === f.dataset.id)?.store_id, to = S.stores.find(s => s.id === v.store_id); await api('PATCH', '/items/' + f.dataset.id, b); return was !== v.store_id && v.store_id !== S.settings.all_store ? `Saved. ${v.name} will go to ${to.name} next time too` : 'Item saved'; }, async 'pantry-form'(f, v) { await api('POST', '/pantry', v); await refresh(); pantryList(); f.name.value = ''; f.name.focus(); return false; },
  async 'ren-form'(f, v) { const { kind, id } = f.dataset; if (kind === 'members' && !id) v.join = !f.join || f.join.checked; const r = await api(id ? 'PATCH' : 'POST', `/${kind}${id ? '/' + id : ''}`, v); if (kind === 'members' && !id && !who(me)?.active) { me = r.id; store.set('me', me); } if (kind === 'stores' && !id) { ui.store = r.id; store.set('store', r.id); } return id ? 'Name saved' : kind === 'stores' ? 'Store added' : 'Person added'; }
};
// On the item form, search for the name as it's typed now, not as it was saved.
document.addEventListener('click', e => { const a = e.target.closest('a[data-amazon]'), name = a?.closest('#item-form')?.elements.name.value; if (name?.trim()) a.href = amazonUrl(name); }, true);
document.addEventListener('submit', async e => {
  e.preventDefault(); const f = e.target;
  if (f.id === 'quick') { const t = f.text.value.trim(); if (!t) return addSheet(); f.text.value = ''; $('#again').innerHTML = againHtml(''); shop('POST', '/items', { id: uid(), text: t, store_id: ui.store }); return; }
  const fn = F[f.id], btn = $('button.main', f) || $('button', f), top = $(`.savetop[form="${f.id}"]`), err = $('.err', f); if (!fn || btn?.disabled) return;
  if (err) err.textContent = ''; const label = btn?.innerHTML; if (top) top.disabled = true; if (btn) { btn.disabled = true; if (f.id === 'import-form') btn.textContent = 'Getting the recipe…'; }
  try { const msg = await fn(f, vals(f)); if (typeof msg === 'string') { await refresh(); if (ui.back && ['recipe-form', 'price-form'].includes(f.id)) await goBack(); else closeSheet(); toast(msg); } }
  catch (x) { if (!(x instanceof Offline) && !x.status) console.error(x); if (err) { err.textContent = x.message; err.scrollIntoView({ block: 'nearest' }); } else toast(x.message); }
  finally { if (top) top.disabled = false; if (btn?.isConnected) { btn.disabled = false; if (btn.innerHTML !== label) btn.innerHTML = label; } }
});
document.addEventListener('input', e => { if (e.target.id === 'rq') { ui.rq = e.target.value; render(); } if (e.target.id === 'pq') pickList(); if (e.target.id === 'aq') drawPast(); if (e.target.id === 'qi') $('#again').innerHTML = againHtml(e.target.value); if (e.target.id === 'zoom' && ui.crop) { const c = $('#crop'), p = ui.crop, z = +e.target.value, k = z / p.z; p.x = c.width / 2 - (c.width / 2 - p.x) * k; p.y = c.height / 2 - (c.height / 2 - p.y) * k; p.z = z; drawCrop(); } });
document.addEventListener('change', async e => {
  const t = e.target; if (t.closest('#chore-form')) choreForm();
  if (t.name === 'w_cost' || t.name === 'w_health') act('PATCH', '/settings', { [t.name]: t.value }, 'Saved');
  if (t.name === 'theme') { store.set('theme', t.value); applyTheme(); }
  if (t.name === 'when') $('#when-date').hidden = t.value !== 'other';
  if (t.closest('#amounts')) $('#amounts').dataset.touched = 1;
  if (t.id === 'auto-list') act('PATCH', '/settings', { auto_list: t.checked }, 'Saved');
  if (t.id === 'wake') wake(t.checked);
  if (t.id === 'crop-file' && t.files[0]) loadCrop(t.files[0]).catch(() => { $('#photo-form .err').textContent = 'That photo couldn’t be read. Try another one.'; });
  if (t.id === 'pic' && t.files[0]) try { ui.photo = await shrink(t.files[0]); const p = $('#photo'); p.src = ui.photo; p.hidden = false; } catch { toast('That photo couldn’t be read. Try another one.'); }
  if (t.dataset.got && ui.cook) { const g = +t.dataset.got; ui.cook.got = t.checked ? [...ui.cook.got, g] : ui.cook.got.filter(x => x !== g); store.set('cook', { id: ui.cook.r.id, i: ui.cook.i, got: ui.cook.got, at: Date.now() }); }
  if (t.dataset.thaw) act('PATCH', '/plan/' + t.dataset.thaw, { thaw: t.checked }, t.checked ? 'Freezer reminder on' : 'Freezer reminder off');
  if (t.dataset.notify) act('PATCH', '/members/' + me, { notify: { [t.dataset.notify]: t.checked } });
  if (t.dataset.set && t.value) act('PATCH', '/settings', { [t.dataset.set]: t.value }, 'Saved');
});

/* ---------- start ---------- */
let es, lastEvent = 0;
function listen() { es?.close(); es = new EventSource('/api/events'); es.addEventListener('change', () => { clearTimeout(lastEvent); lastEvent = setTimeout(refresh, 150); }); es.onopen = () => { if (!online) refresh(); }; }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { listen(); refresh(); } else es?.close(); });
addEventListener('online', refresh); addEventListener('hashchange', route);
setInterval(() => { if (document.visibilityState === 'visible' && (!online || outbox.length)) refresh(); }, 10000);
navigator.serviceWorker?.register('/sw.js').catch(() => {});
navigator.serviceWorker?.addEventListener('message', e => { if (e.data?.go) location.hash = e.data.go; });
if (S && !S.members) S = null;
if (S) { S.topics ||= []; if (S.settings) S.settings.evening_at ||= '19:30'; for (const m of S.members) if (m.notify) m.notify.evening ??= true; }
// The copy saved on this device may be from an older version. If it can't be shown, start without it: the server has everything.
try { route(); } catch (e) { console.warn('Starting without the saved copy:', e); S = null; store.set('state', null); try { route(); } catch { /* the refresh below draws the page */ } }
listen(); refresh();
// Coming back to the app starts on your own chores again.
document.addEventListener('visibilitychange', () => { if (document.hidden && Object.keys(ui.whose).length) { ui.whose = {}; if (['today', 'chores'].includes(ui.tab)) render(); } });
drawTimers();
