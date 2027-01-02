import test, { after } from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hc-')); process.env.PORT = '0'; process.env.HOST = '127.0.0.1'; process.env.TZ = 'America/Denver'; process.env.ALLOW_PRIVATE_IMPORT = '1'; process.env.STARTER_RECIPES = '0'; process.env.COMMON_STORES = '0';
const fake = krogerFake(); await new Promise(r => fake.srv.listen(0, '127.0.0.1', r)); process.env.KROGER_URL = `http://127.0.0.1:${fake.srv.address().port}`; process.env.KROGER_GAP_MS = '1'; process.env.TIMER_GRACE_MS = '1';
const { server, tick } = await import('../src/server.js'); const { today, addDays, clock } = await import('../src/dates.js');
await new Promise(r => server.listening ? r() : server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`; let me = '';
const api = async (m, p, b, want = 200) => { const r = await fetch(base + '/api' + p, { method: m, headers: { 'x-homechore': '1', 'x-member': me, 'content-type': 'application/json' }, body: b && JSON.stringify(b) }); const j = await r.json(); assert.equal(r.status, want, `${m} ${p}: ${JSON.stringify(j)}`); return j; };
const low = x => x.toLowerCase();
const st = () => api('GET', '/state'); let A, B; const t = today();
after(() => { server.closeAllConnections(); server.close(); fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); setTimeout(() => process.exit(), 50); });

test('setup once', async () => { await api('POST', '/setup', { names: ['Ann', 'Bob'] }); await api('POST', '/setup', { names: ['X'] }, 409); [A, B] = (await st()).members.map(m => m.id); me = A; });
test('other websites cannot make changes', async () => { const r = await fetch(base + '/api/items', { method: 'POST', body: '{"text":"x"}' }); assert.equal(r.status, 403); });
test('false completion is fully reversible', async () => {
  const { id } = await api('POST', '/chores', { title: 'Trash', points: 3, repeat_type: 'days', repeat_every: 7, mode: 'rotate', rotation: [A, B], turn: A, next_due: t });
  const find = async () => (await st()).chores.find(c => c.id === id);
  const k = await api('POST', `/chores/${id}/complete`, {}); let c = await find(); assert.deepEqual([c.next_due, c.turn], [addDays(t, 7), B]);
  assert.equal((await api('GET', '/scores')).week[A].points, 3);
  await api('PATCH', '/completions/' + k.id, { member_id: B, done_on: addDays(t, -1) }); c = await find(); assert.deepEqual([c.next_due, c.turn], [addDays(t, 6), A]); assert.equal((await api('GET', '/scores')).all[B].points, 3);
  me = B; await api('DELETE', '/completions/' + k.id, {}); c = await find(); assert.deepEqual([c.next_due, c.turn], [t, A]); assert.deepEqual((await api('GET', '/scores')).all, {}); me = A;
  const h = (await api('GET', '/completions')).rows[0]; assert.equal(h.removed_by, B);
  await api('POST', `/chores/${id}/complete`, { done_on: addDays(t, 1) }, 400); await api('POST', `/chores/${id}/skip`, {}); assert.equal((await find()).next_due, addDays(t, 7));
});
test('one-time chore comes back when undone', async () => { const { id } = await api('POST', '/chores', { title: 'Fix door', repeat_type: 'none' }); const k = await api('POST', `/chores/${id}/complete`, {}); assert.ok(!(await st()).chores.some(c => c.id === id)); await api('POST', `/chores/${id}/complete`, {}, 409); await api('DELETE', '/completions/' + k.id, {}); assert.ok((await st()).chores.some(c => c.id === id)); });
test('chore validation', async () => { await api('POST', '/chores', { title: '' }, 400); await api('POST', '/chores', { title: 'x', mode: 'rotate', rotation: [A] }, 400); await api('POST', '/chores', { title: 'x', repeat_type: 'weekdays', repeat_days: [] }, 400); });
test('recipe import, plan, combined shopping list', async () => {
  const site = http.createServer((q, s) => { s.setHeader('content-type', 'text/html'); s.end(`<script type="application/ld+json">${JSON.stringify({ '@type': 'Recipe', name: 'Tacos', recipeYield: '4', totalTime: 'PT25M', recipeIngredient: ['1 lb ground beef', '1 onion, diced', '1 tsp salt', '8 tbsp salsa'], recipeInstructions: 'Cook.\nServe.' })}</script>`); }).listen(0); const url = `http://127.0.0.1:${site.address().port}/tacos`;
  const { recipe } = await api('POST', '/recipes/import', { url }); assert.equal(recipe.title, 'Tacos'); const tacos = (await api('POST', '/recipes', recipe)).id; assert.equal((await api('GET', '/recipes/' + tacos)).source_url, url); assert.equal((await api('POST', '/recipes/import', { url: url + '/' })).duplicate.id, tacos); site.close();
  const soup = (await api('POST', '/recipes', { title: 'Soup', servings: 2, ingredients: '2 onions\n1/2 cup salsa' })).id;
  await api('PATCH', '/settings', { auto_list: false });
  await api('POST', '/plan', { date: t, meal: 'dinner', recipe_id: tacos, servings: 8 }); await api('POST', '/plan', { date: addDays(t, 1), meal: 'lunch', recipe_id: soup });
  const g = await api('GET', `/ingredients?from=${t}&to=${addDays(t, 6)}`), by = Object.fromEntries(g.lines.map(l => [l.key, l])); assert.equal(by.onion.amount_text, '4'); assert.equal(by['ground beef'].amount_text, '2 lb'); assert.equal(by.salsa.amount_text, '1½ cups'); assert.equal(by.salt.pantry, true);
  await api('POST', '/items/bulk', { lines: g.lines.filter(l => !l.pantry), plan_ids: g.entries.map(e => e.id) }); assert.equal((await st()).items.length, 3); assert.equal((await api('GET', `/ingredients?from=${t}&to=${addDays(t, 6)}`)).lines.length, 0);
  await api('PATCH', '/settings', { auto_list: true });
  await api('POST', '/recipes/import', { url: 'ftp://x' }, 422); await api('POST', '/recipes', { title: 'Bad', source_url: 'javascript:alert(1)' }, 400);
});
test('shopping: merge, retry, stores, memory', async () => {
  const id = 'aaaaaaaa-1111'; await api('POST', '/items', { id, text: '2 lb chicken' }); await api('POST', '/items', { id, text: '2 lb chicken' }); await api('POST', '/items', { text: '1 lb Chicken' });
  const find = async n => (await st()).items.filter(i => low(i.name) === low(n)); assert.equal((await find('Chicken'))[0].amount_text, '3 lb');
  const costco = (await api('POST', '/stores', { name: 'Costco' })).id; await api('PATCH', '/items/' + id, { store_id: costco, section: 'Frozen' }); await api('PATCH', '/items/' + id, { checked: true }); await api('POST', '/items/clear', { store_id: costco });
  await api('POST', '/items', { text: 'chicken' }); const c = (await find('Chicken'))[0]; assert.deepEqual([c.store_id, c.section], [costco, 'Frozen']);
  await api('DELETE', '/stores/' + costco, {}); assert.notEqual((await find('Chicken'))[0].store_id, costco);
});
test('fill open dinners and undo', async () => { for (const n of ['A', 'B', 'C']) await api('POST', '/recipes', { title: n }); const r = await api('POST', '/plan/fill', { from: t, to: addDays(t, 6) }); assert.ok(r.ids.length >= 3); const p = (await st()).plan.filter(x => r.ids.includes(x.id)); assert.equal(new Set(p.map(x => x.recipe_id)).size, p.length); await api('POST', '/plan/undo-fill', { ids: r.ids }); });
test('leaving keeps history and fixes turns', async () => { await api('DELETE', '/members/' + B, {}); const c = (await st()).chores.find(x => low(x.title) === low('Trash')); assert.equal(c.mode, 'anyone'); await api('DELETE', '/members/' + A, {}, 400); });
test('backup and paths', async () => { const r = await fetch(base + '/api/backup'); assert.equal(Buffer.from(await r.arrayBuffer()).subarray(0, 15).toString(), 'SQLite format 3'); assert.equal((await fetch(base + '/..%2fpackage.json')).status, 404); tick(); });
test('photos, examples and upgrades', async () => {
  const s = await st(); assert.ok(s.chores.filter(c => c.example).length >= 5, 'examples are added at setup'); const ex = s.chores.find(c => c.example && c.repeat_type === 'days');
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  await api('PATCH', '/members/' + A, { photo_data: png }); await api('PATCH', '/settings', { house_data: png }); const p = await st(); const name = p.members.find(m => m.id === A).photo; assert.match(name, /\.png$/); assert.equal(p.settings.house_photo, name); assert.equal((await fetch(base + '/images/' + name)).status, 200);
  await api('PATCH', '/members/' + A, { photo_data: 'data:image/png;base64,AAAA' }, 400); await api('PATCH', '/members/' + A, { photo_data: '' });
  await api('PATCH', '/chores/' + ex.id, { points: 7, emoji: '🧦' }); const other = (await st()).chores.find(c => c.example); await api('POST', `/chores/${other.id}/complete`, {});
  await api('POST', '/chores/examples', {}, 409); await api('POST', '/chores/examples/clear', {}); const z = await st(); assert.ok(!z.chores.some(c => c.example)); assert.equal(z.chores.find(c => c.id === ex.id).points, 7); assert.ok(!(await api('GET', '/completions')).rows.some(r => r.chore_id === other.id));
});
test('sides are kept out of meal suggestions but can join a meal', async () => {
  const main = (await api('POST', '/recipes', { title: 'Pot roast', tags: ['main', 'nonsense'] })).id, side = (await api('POST', '/recipes', { title: 'Green beans', tags: ['side'] })).id, day = addDays(t, 40);
  assert.deepEqual((await api('GET', '/recipes/' + main)).tags, ['main']);
  const ids = async k => (await api('GET', `/suggestions?date=${day}&meal=dinner${k}`)).map(x => x.recipe_id);
  let m = await ids(''), x = await ids('&kind=extra'); assert.ok(m.includes(main) && !m.includes(side)); assert.ok(x.includes(side) && !x.includes(main));
  await api('POST', '/plan', { date: day, meal: 'dinner', recipe_id: side }); assert.equal((await st()).plan.find(p => p.date === day).extra, true);
  const f = await api('POST', '/plan/fill', { from: day, to: day }); assert.equal(f.ids.length, 1); assert.equal((await st()).plan.filter(p => p.date === day).length, 2);
});
test('planning shops, changing and removing keep the list right', async () => {
  for (const i of (await st()).items) await api('DELETE', '/items/' + i.id, {});
  const a = (await api('POST', '/recipes', { title: 'Curry', servings: 4, ingredients: '2 onions\n1 lb chicken thighs\n1 tsp salt' })).id, b = (await api('POST', '/recipes', { title: 'Stew', servings: 4, ingredients: '1 onion\n2 lb beef chuck' })).id;
  const find = async n => (await st()).items.find(i => low(i.name) === low(n)), D = addDays(t, 50);
  const pa = await api('POST', '/plan', { date: D, meal: 'dinner', recipe_id: a }), pb = await api('POST', '/plan', { date: D, meal: 'lunch', recipe_id: b });
  assert.equal(pa.listed, 2); assert.equal((await st()).items.length, 3); assert.equal((await find('Onions')).amount_text, '3'); assert.deepEqual((await find('Onions')).sources, ['Curry', 'Stew']);
  await api('POST', '/items', { text: '1 onion' }); assert.equal((await find('Onions')).amount_text, '4');
  await api('PATCH', '/plan/' + pa.id, { servings: 8 }); assert.equal((await find('Onions')).amount_text, '6'); assert.equal((await find('Chicken thighs')).amount_text, '2 lb');
  await api('DELETE', '/plan/' + pa.id, {}); assert.equal((await find('Onions')).amount_text, '2'); assert.equal(await find('Chicken thighs'), undefined);
  await api('PATCH', '/items/' + (await find('Beef chuck')).id, { checked: true }); await api('DELETE', '/plan/' + pb.id, {}); assert.ok((await find('Beef chuck')).checked_at, 'bought things stay'); assert.equal((await find('Onions')).amount_text, '1');
  assert.equal((await api('POST', '/plan', { date: t, meal: 'dinner', recipe_id: a, had: true })).listed, 0);
});
test('all items covers every store', async () => {
  const every = (await st()).settings.all_store, find = async n => (await st()).items.find(i => low(i.name) === low(n)); assert.equal((await st()).stores[0].name, 'All Items');
  await api('POST', '/items', { text: 'batteries', store_id: every }); assert.equal((await find('Batteries')).store_id, every);
  const target = (await api('POST', '/stores', { name: 'Target' })).id; await api('POST', '/items', { text: '2 batteries', store_id: target }); const b = await find('Batteries'); assert.deepEqual([b.store_id, b.amount_text, (await st()).items.filter(i => i.key === 'battery').length], [target, '3', 1]);
  await api('PATCH', '/stores/' + every, { name: 'x' }, 400); await api('DELETE', '/stores/' + every, {}, 400); await api('DELETE', '/stores/' + target, {}); assert.equal((await find('Batteries')).store_id, every);
  await api('PATCH', '/items/' + b.id, { checked: true }); await api('POST', '/items/clear', { store_id: every }); assert.equal(await find('Batteries'), undefined);
});
test('a pasted notes list imports in the background, and failures keep their link', async () => {
  let broken = true; const site = http.createServer((q, s) => { if (q.url === '/b' && broken) { s.statusCode = 403; return s.end(); } s.end(`<script type="application/ld+json">${JSON.stringify([{ '@type': 'Recipe', name: 'Site name ' + q.url, recipeIngredient: ['1 cup rice'], recipeInstructions: [{ '@type': 'HowToStep', text: 'Cook.' }] }])}</script>`); }).listen(0), u = `http://127.0.0.1:${site.address().port}`;
  const idle = async () => { for (let i = 0; i < 100; i++) { const s = await st(); if (!s.importing) return s; await new Promise(r => setTimeout(r, 30)); } throw new Error('stuck'); };
  const r = await api('POST', '/recipes/import-list', { text: `These are ours\n\nRice One \n${u}/a#jump-1\n\nPair\n${u}/b\n${u}/c\n` }); assert.equal(r.adding, 3); let s = await idle();
  const by = Object.fromEntries(s.recipes.map(x => [x.title, x])); assert.equal(by['Rice One'].bare, false); assert.equal(by.Pair.bare, true); assert.ok(by['Pair (127.0.0.1)']); assert.equal((await api('GET', '/recipes/' + by.Pair.id)).source_url, u + '/b');
  assert.equal((await api('POST', '/plan', { date: addDays(t, 60), meal: 'dinner', recipe_id: by.Pair.id })).listed, 0);
  broken = false; await api('POST', '/recipes/retry', { id: by.Pair.id }); s = await idle(); assert.deepEqual((await api('GET', '/recipes/' + by.Pair.id)).ingredients, ['1 cup rice']);
  assert.deepEqual(await api('POST', '/recipes/import-list', { text: `${u}/a` }), { adding: 0, already: 1 }); await api('POST', '/recipes/import-list', { text: 'nothing here' }, 400); site.close();
});
test('sides sit under a main and follow it; snacks belong to the week', async () => {
  const D = addDays(t, 70), E = addDays(t, 71), P = async id => (await st()).plan.find(p => p.id === id);
  const side = await api('POST', '/plan', { date: D, meal: 'dinner', title: 'Slaw', extra: true }); assert.equal((await P(side.id)).main_id, null);
  const main = await api('POST', '/plan', { date: D, meal: 'dinner', title: 'Ribs' }); assert.equal((await P(side.id)).main_id, main.id, 'a waiting side joins the main');
  await api('PATCH', '/plan/' + main.id, { date: E }); assert.equal((await P(side.id)).date, E); await api('PATCH', '/plan/' + main.id, { skipped: true }); assert.equal((await P(side.id)).skipped, true);
  await api('DELETE', '/plan/' + main.id, {}); assert.equal((await P(side.id)).main_id, null);
  const nut = (await api('POST', '/recipes', { title: 'Trail mix', ingredients: '1 cup cashews' })).id; assert.deepEqual((await api('GET', '/recipes/' + nut)).tags, ['snack']);
  const ids = async q => (await api('GET', `/suggestions?date=${D}&${q}`)).map(x => x.recipe_id); assert.ok((await ids('meal=snack')).includes(nut)); assert.ok(!(await ids('meal=dinner')).includes(nut)); assert.ok(!(await ids('meal=dinner&kind=extra')).includes(nut));
  const a = await api('POST', '/plan', { date: D, meal: 'snack', recipe_id: nut }), b = await api('POST', '/plan', { date: D, meal: 'snack', title: '2 boxes granola bars' }); assert.deepEqual([a.listed, b.listed], [1, 1]);
  const bars = (await st()).items.find(i => low(i.name) === low('Granola bars')); assert.equal(bars.amount_text, '2 boxes'); await api('DELETE', '/plan/' + b.id, {}); assert.ok(!(await st()).items.some(i => i.id === bars.id));
});
test('items and their stores are remembered', async () => {
  const store = (await api('POST', '/stores', { name: 'Sprouts' })).id, find = async () => (await st()).items.find(i => low(i.name) === low('Garlic')), known = async () => (await st()).known.find(k => k.key === 'garlic');
  for (const i of (await st()).items) await api('DELETE', '/items/' + i.id, {});
  await api('POST', '/items', { text: 'garlic' }); await api('PATCH', '/items/' + (await find()).id, { store_id: store }); await api('PATCH', '/items/' + (await find()).id, { checked: true }); await api('POST', '/items/clear', {});
  assert.equal((await known()).times, 1); assert.equal((await known()).store_id, store);
  await api('POST', '/items', { text: '2 garlic' }); assert.equal((await find()).store_id, store); const id = (await find()).id; await api('PATCH', '/items/' + id, { checked: true }); await api('PATCH', '/items/' + id, { checked: false }); assert.equal((await known()).times, 1); await api('DELETE', '/items/' + id, {});
  const r = (await api('POST', '/recipes', { title: 'Garlic pasta', ingredients: '3 cloves garlic, minced' })).id; await api('POST', '/plan', { date: addDays(t, 80), meal: 'dinner', recipe_id: r }); assert.equal((await find()).store_id, store, 'planned meals use the remembered store');
  await api('POST', '/items/forget', { key: 'garlic' }); assert.equal(await known(), undefined);
});
test('every snack reaches the shopping list', async () => {
  const D = addDays(t, 90), plain = (await api('POST', '/recipes', { title: 'Mystery bites', tags: ['snack'] })).id, has = async n => (await st()).items.some(i => low(i.name) === low(n));
  await api('PATCH', '/settings', { auto_list: false }); const a = await api('POST', '/plan', { date: D, meal: 'snack', recipe_id: plain }); await api('POST', '/plan', { date: D, meal: 'snack', title: 'Pretzels' }); await api('POST', '/plan', { date: D, meal: 'dinner', title: 'Eating out' });
  assert.ok(await has('Mystery bites')); assert.ok(await has('Pretzels')); assert.ok(!(await has('Eating out'))); await api('DELETE', '/plan/' + a.id, {}); assert.ok(!(await has('Mystery bites'))); await api('PATCH', '/settings', { auto_list: true });
});
test('typed snacks are saved as items to buy', async () => {
  const D = addDays(t, 100), lib = async n => (await st()).recipes.filter(r => low(r.title) === low(n)), store = (await api('POST', '/stores', { name: 'Smiths' })).id;
  await api('POST', '/plan', { date: D, meal: 'snack', title: '2 boxes fig bars' }); assert.equal((await lib('Fig bars')).length, 1); let s = await st(); assert.equal(s.items.find(i => low(i.name) === low('Fig bars')).amount_text, '2 boxes'); assert.equal(s.plan.find(p => p.date === D).title, '2 Boxes Fig Bars');
  await api('POST', '/plan', { date: addDays(D, 7), meal: 'snack', title: 'fig bar' }); assert.equal((await lib('Fig bars')).length, 1, 'no duplicate');
  const { id } = await api('POST', '/snacks', { name: 'Cheese puffs', store_id: store }); assert.equal((await lib('Cheese puffs'))[0].store_id, store);
  await api('POST', '/plan', { date: D, meal: 'snack', recipe_id: id }); assert.equal((await st()).items.find(i => low(i.name) === low('Cheese puffs')).store_id, store);
});
test('your own prices are used, and promos count while they last', async () => {
  const id = (await api('POST', '/recipes', { title: 'Beef bowls', servings: 2, ingredients: '1 lb ground beef', nutrition: { sodiumContent: '900 mg', fiberContent: '2 g', proteinContent: '40 g' } })).id, val = async () => (await api('GET', '/recipes/' + id)).value;
  assert.equal((await val()).cost, 6.76); assert.equal((await val()).health.site, true);
  await api('POST', '/prices', { name: 'ground beef', price: '$4.00', amount: '1 lb' }); assert.equal((await val()).per, 2); assert.equal((await st()).recipes.find(r => r.id === id).per, 2);
  const { run } = await import('../src/db.js'); run("INSERT INTO prices(key,source,name,price,q,u,promo_price,promo_until,updated_at) VALUES('ground beef','kroger','Ground beef',5,1,'lb',3,?,0)", t); assert.equal((await val()).cost, 3);
  run("UPDATE prices SET promo_until=? WHERE source='kroger'", addDays(t, -1)); assert.equal((await val()).cost, 4); await api('POST', '/prices', { name: 'ground beef', price: '' }); assert.equal((await val()).cost, 5);
  await api('POST', '/prices', { name: 'x', price: 'free' }, 400); await api('PATCH', '/recipes/' + id, { ingredients: '2 lb ground beef' }); assert.equal((await val()).health?.site, false);
});
test('staples are added and removed one at a time', async () => {
  const has = async n => (await st()).pantry.includes(n); await api('POST', '/pantry', { name: 'soy sauce' }); await api('POST', '/pantry', { name: 'Soy Sauce' }); assert.equal((await st()).pantry.filter(p => p === 'Soy Sauce').length, 1);
  const r = (await api('POST', '/recipes', { title: 'Noodles', ingredients: '8 oz noodles\n2 tbsp soy sauce' })).id; assert.equal((await api('POST', '/plan', { date: addDays(t, 110), meal: 'dinner', recipe_id: r })).listed, 1);
  await api('POST', '/pantry/remove', { name: 'Soy Sauce' }); assert.ok(!(await has('Soy Sauce'))); const { id } = await api('POST', '/items', { text: 'cumin' }); await api('POST', '/pantry', { name: 'Cumin', item_id: id }); assert.ok(await has('Cumin')); assert.ok(!(await st()).items.some(i => i.id === id)); await api('POST', '/pantry', { name: ' ' }, 400);
});
test('as-needed chores never come due and never leave', async () => {
  const { id } = await api('POST', '/chores', { title: 'Wipe counters', points: 2, repeat_type: 'asneeded', next_due: t }), find = async () => (await st()).chores.find(c => c.id === id);
  assert.equal((await find()).next_due, null); const a = await api('POST', `/chores/${id}/complete`, {}); await api('POST', `/chores/${id}/complete`, {}); let c = await find(); assert.ok(c); assert.equal(c.next_due, null); assert.equal(c.last_done, t);
  assert.equal((await api('GET', '/completions')).rows.filter(r => r.chore_id === id).length, 2); await api('DELETE', '/completions/' + a.id, {}); assert.ok(await find()); await api('POST', `/chores/${id}/skip`, {}, 400);
  await api('PATCH', '/chores/' + id, { repeat_type: 'days', repeat_every: 7 }); assert.equal((await find()).next_due, t); await api('PATCH', '/chores/' + id, { repeat_type: 'asneeded', next_due: t }); assert.equal((await find()).next_due, null);
});
test('one check-off finishes a chore for everyone, whoever it belongs to', async () => {
  const b = (await api('POST', '/members', { name: 'Helper', join: false })).id, a = (await st()).members.find(m => m.active && m.id !== b).id;
  for (const mode of ['anyone', 'each', 'rotate', 'fixed']) for (const o of [{ repeat_type: 'days', repeat_every: 1 }, { repeat_type: 'asneeded' }, { repeat_type: 'none' }]) {
    const { id } = await api('POST', '/chores', { title: 'One and done', next_due: t, mode, rotation: [a, b], turn: a, ...o }), r = await api('POST', `/chores/${id}/complete`, { member_id: b }), s = await st(), c = s.chores.find(x => x.id === id), what = `${mode} ${o.repeat_type}`;
    assert.ok(o.repeat_type === 'none' ? !c && r.chore === null : !c.next_due || c.next_due > t, what); if (c) assert.deepEqual(r.chore, c, what);
    assert.deepEqual(r.done, s.done_today.filter(d => d.chore_id === id), what); assert.equal(r.done.length, mode === 'each' ? 2 : 1, what); await api('DELETE', '/chores/' + id);
  }
  await api('DELETE', `/members/${b}`);
});
test('a chore finished yesterday can be logged today', async () => {
  const y = addDays(t, -1), mk = o => api('POST', '/chores', { title: 'Late one', points: 2, next_due: y, ...o }), due = async id => (await st()).chores.find(c => c.id === id).next_due;
  const daily = (await mk({ repeat_type: 'days', repeat_every: 1 })).id; await api('POST', `/chores/${daily}/complete`, { done_on: y }); assert.equal(await due(daily), t, 'today still needs doing');
  const weekly = (await mk({ repeat_type: 'days', repeat_every: 7 })).id, k = await api('POST', `/chores/${weekly}/complete`, {}); assert.equal(await due(weekly), addDays(t, 7)); await api('PATCH', '/completions/' + k.id, { done_on: y }); assert.equal(await due(weekly), addDays(y, 7));
  assert.equal((await api('GET', '/completions')).rows.find(r => r.id === k.id).done_on, y);
});
test('a pasted page completes a link-only recipe', async () => {
  const site = http.createServer((q, s) => { if (q.url === '/loop' && !/seen=1/.test(q.headers.cookie || '')) { s.writeHead(302, { 'set-cookie': 'seen=1; Path=/', location: '/loop' }); return s.end(); } if (q.url === '/loop') return s.end('<h2>Ingredients</h2><ul><li>1 cup oats</li><li>2 cups milk</li></ul><h2>Directions</h2><p>Simmer the oats slowly.</p>'); s.statusCode = 403; s.end(); }).listen(0), u = `http://127.0.0.1:${site.address().port}`;
  const idle = async () => { for (let i = 0; i < 100; i++) { const s = await st(); if (!s.importing) return s; await new Promise(r => setTimeout(r, 30)); } };
  await api('POST', '/recipes/import-list', { text: `Blocked Bake\n${u}/no\nCookie Oats\n${u}/loop` }); let s = await idle(); const b = s.recipes.find(r => r.title === 'Blocked Bake'); assert.equal(b.bare, true); assert.equal(s.recipes.find(r => r.title === 'Cookie Oats').bare, false);
  assert.match((await api('GET', '/recipes/' + b.id)).import_error, /blocks apps/);
  const page = 'Ingredients\n2 cups flour\n1 cup sugar\nDirections\nBake until golden brown.'; const p = await api('POST', '/recipes/parse', { id: b.id, text: page }); assert.equal(p.recipe.title, 'Blocked Bake'); await api('PATCH', '/recipes/' + b.id, { ...p.recipe, tags: undefined });
  const d = await api('GET', '/recipes/' + b.id); assert.deepEqual([d.ingredients.length, d.steps.length, d.import_error], [2, 1, '']); assert.equal((await api('POST', '/recipes/parse', { url: u + '/no', text: page })).duplicate.id, b.id); await api('POST', '/recipes/parse', { text: 'hello' }, 422); site.close();
});
test('AI recipes stay marked until replaced or cooked', async () => {
  const { run } = await import('../src/db.js'), mk = async t => { const { id } = await api('POST', '/recipes', { title: t, ingredients: '1 cup rice' }); run('UPDATE recipes SET stand_in=1 WHERE id=?', id); return id; }, marked = async id => (await st()).recipes.find(r => r.id === id).stand_in;
  const a = await mk('Ai One'), b = await mk('Ai Two'); assert.equal(await marked(a), true); await api('PATCH', '/recipes/' + a, { ingredients: '2 cups rice' }); assert.equal(await marked(a), true, 'edits keep the label');
  await api('PATCH', '/recipes/' + a, { ingredients: '3 cups rice', from_page: true }); assert.equal(await marked(a), false); await api('PATCH', '/recipes/' + b, { tested: true }); assert.equal(await marked(b), false);
});
test('chores from the old app are added once, for the right people', async () => {
  process.env.CHORE_PACK = '1'; if ((await st()).members.filter(m => m.active).length < 2) await api('POST', '/members', { name: 'Cee' }); const m = (await st()).members.filter(x => x.active), [x, y] = [m[1].id, m[0].id];
  assert.equal((await st()).chore_pack.count, 63); const r = await api('POST', '/chores/pack', { a: x, b: y, mode: 'fixed' }); assert.equal(r.added, 63); let s = await st(); assert.equal(s.chore_pack, null);
  const mop = s.chores.find(c => c.title === 'Mopping'), food = s.chores.find(c => c.title === 'Check Food Storage'); assert.deepEqual([mop.turn, mop.points, mop.next_due, mop.mode, food.turn, food.repeat_every], [x, 4, '2027-01-09', 'fixed', y, 12]);
  const k = await api('POST', `/chores/${mop.id}/complete`, { member_id: y }); assert.equal((await st()).chores.find(c => c.id === mop.id).turn, x, 'stays theirs'); await api('DELETE', '/completions/' + k.id, {}); const back = (await st()).chores.find(c => c.id === mop.id); assert.deepEqual([back.turn, back.next_due], [x, '2027-01-09']);
  const nm = id => s.members.find(q => q.id === id).name, by = t => s.chores.find(c => c.title === t), t = by(nm(y) + ' Flossing'); assert.deepEqual([t.turn, t.mode, t.next_due >= s.today, by('Grocery Run').last_done, by('Trimming Furnitures').last_done, by('Praying').next_due, by('Clean & Cut Cats').next_due], [y, 'fixed', true, '2026-12-24', null, null, '2026-12-20']);
  assert.equal((await api('POST', '/chores/pack', { a: x, b: y })).added, 0); await api('POST', '/chores', { title: 'x', mode: 'fixed' }, 400); delete process.env.CHORE_PACK;
});
test('new people can join as you go, and come back', async () => {
  const ids = (await st()).members.filter(m => m.active).map(m => m.id), all = (await api('POST', '/chores', { title: 'All share', mode: 'rotate', rotation: ids, turn: ids[0] })).id, d = (await api('POST', '/members', { name: 'Dee' })).id, get = async id => (await st()).chores.find(c => c.id === id);
  assert.deepEqual((await get(all)).rotation, [...ids, d]); const some = (await api('POST', '/chores', { title: 'Some share', mode: 'rotate', rotation: ids, turn: ids[0] })).id, e = (await api('POST', '/members', { name: 'Eve', join: false })).id;
  assert.ok(!(await get(all)).rotation.includes(e)); await api('POST', '/members', { name: 'dee' }, 409); const f = (await api('POST', '/members', { name: 'Fay' })).id; assert.ok(!(await get(some)).rotation.includes(f), 'partly shared chores are left alone');
  await api('DELETE', '/members/' + d, {}); assert.ok(!(await get(all)).rotation.includes(d)); assert.equal((await api('POST', '/members', { name: 'Dee' })).id, d); assert.equal((await st()).members.filter(m => m.name === 'Dee').length, 1);
});
test('pasted meals keep what is planned unless told to replace it', async () => {
  await api('POST', '/plan/parse', { text: 'nothing here' }, 422); const d = '2031-03-03', at = async m => (await st()).plan.filter(p => p.date === d && p.meal === m).map(p => p.title), r = (await api('POST', '/recipes', { title: 'Paste Test Pie', ingredients: ['2 cups flour'] })).id;
  const go = (meals, replace) => api('POST', '/plan/paste', { meals: meals.map(([meal, title]) => ({ date: d, meal, title })), replace });
  assert.deepEqual(await go([['lunch', 'leftovers'], ['dinner', 'paste test pie'], ['dinner', '']]), { added: 2, kept: 0 }); assert.equal((await st()).plan.find(p => p.date === d && p.meal === 'dinner').recipe_id, r);
  assert.deepEqual(await go([['lunch', 'Leftovers'], ['dinner', 'Soup']]), { added: 0, kept: 2 }); assert.deepEqual(await at('dinner'), ['Paste Test Pie']);
  assert.deepEqual(await go([['lunch', 'Leftovers'], ['dinner', 'Soup']], true), { added: 1, kept: 1 }); assert.deepEqual(await at('dinner'), ['Soup']);
});
test('the evening reminder lists only unfinished chores', async () => {
  const webpush = (await import('web-push')).default, real = webpush.sendNotification, sent = []; webpush.sendNotification = async (s, p) => { sent.push([s.endpoint.split('/').at(-1), JSON.parse(p)]); };
  const [A, B] = (await st()).members.filter(m => m.active).map(m => m.id);
  const keep = me, key = Buffer.alloc(65, 4).toString('base64url'), on = async (who, m, p, b) => { me = who; try { return await api(m, p, b); } finally { me = keep; } };
  for (const m of [A, B]) await on(m, 'POST', '/push/subscribe', { subscription: { endpoint: 'https://push.example/' + m, keys: { p256dh: key, auth: 'AAAAAAAAAAAAAAAAAAAAAA' } } });
  const due = (await st()).chores.filter(c => c.next_due); for (const c of due) await api('PATCH', '/chores/' + c.id, { next_due: '2040-01-01' });
  const add = async (title, turn) => (await api('POST', '/chores', { title, repeat_type: 'days', repeat_every: 1, next_due: t, ...(turn ? { mode: 'fixed', turn } : {}) })).id, ids = [await add('Evening Dishes'), await add('Evening Trash', A)];
  // The moment it's that time in Denver, whether or not daylight saving is on.
  const moment = (n, hm) => ['-07:00', '-06:00'].map(z => new Date(`${addDays(t, n)}T${hm}:00${z}`)).find(d => clock(d) === hm);
  const at = async (n, hm) => { sent.length = 0; tick(moment(n, hm)); await new Promise(r => setTimeout(r, 30)); return Object.fromEntries(sent.filter(x => x[1].tag === 'due').map(x => [x[0], x[1]])); };
  assert.equal((await st()).settings.evening_at, '19:30'); assert.equal((await st()).members[0].notify.evening, true, 'on until someone turns it off');
  assert.deepEqual(await at(1, '19:29'), {}); let n = await at(1, '19:30');
  assert.deepEqual([n[A].title, n[A].body], ['2 chores left today', 'Evening Dishes, Evening Trash']); assert.deepEqual([n[B].title, n[B].body], ['1 chore left today', 'Evening Dishes']); assert.deepEqual(await at(1, '19:31'), {}, 'only once');
  assert.equal((await at(2, '09:00'))[A].title, '2 chores due today', 'the morning one still comes'); assert.deepEqual(await at(2, '21:30'), {}, 'too late in the evening');
  await api('POST', `/chores/${ids[1]}/skip`, {}); await api('PATCH', '/chores/' + ids[1], { next_due: '2040-01-01' }); await on(B, 'PATCH', '/members/' + B, { notify: { evening: false } }); n = await at(3, '19:30'); assert.deepEqual(Object.keys(n), [A], 'switched off for one person'); assert.equal(n[A].body, 'Evening Dishes');
  await api('PATCH', '/chores/' + ids[0], { next_due: '2040-01-01' }); assert.deepEqual(await at(4, '19:30'), {}, 'nothing when everything is done');
  await api('PATCH', '/chores/' + ids[0], { next_due: t }); await api('PATCH', '/settings', { evening_at: '20:15' }); assert.deepEqual(await at(5, '19:30'), {}); assert.ok((await at(5, '20:15'))[A]); await api('PATCH', '/settings', { evening_at: '25:00' }, 400);
  await api('PATCH', '/settings', { evening_at: '19:30' }); await on(B, 'PATCH', '/members/' + B, { notify: { evening: true } }); for (const id of ids) await api('DELETE', '/chores/' + id); for (const c of due) await api('PATCH', '/chores/' + c.id, { next_due: c.next_due });
  webpush.sendNotification = real; for (const m of [A, B]) await on(m, 'POST', '/push/unsubscribe', { endpoint: 'https://push.example/' + m });
});
test('freezer reminders go to everyone once, at the chosen time', async () => {
  const webpush = (await import('web-push')).default, real = webpush.sendNotification, sent = []; webpush.sendNotification = async (s, p) => { sent.push([s.endpoint, JSON.parse(p)]); };
  const d = '2032-05-10', at = (day, hm) => new Date(`${day}T${hm}:00-06:00`), thaw = () => sent.splice(0).filter(x => x[1].tag === 'thaw'), keep = me;
  const ms = (await st()).members.filter(m => m.active).slice(0, 2), key = Buffer.alloc(65, 4).toString('base64url'); for (const m of ms) { me = m.id; await api('POST', '/push/subscribe', { subscription: { endpoint: 'https://push.example/' + m.id, keys: { p256dh: key, auth: 'AAAAAAAAAAAAAAAAAAAAAA' } } }); } me = keep;
  const go = async (day, hm) => { tick(at(day, hm)); await new Promise(r => setTimeout(r, 30)); return thaw(); };
  assert.equal((await st()).members[0].notify.thaw, true, 'shows as on until someone turns it off');
  assert.deepEqual([(await st()).settings.thaw_at, (await st()).settings.thaw_lead], ['06:15', 0]);
  const r = (await api('POST', '/recipes', { title: 'Freezer Chili', ingredients: '1 lb ground beef\n1 can beans' })).id, id = (await api('POST', '/plan', { date: d, meal: 'dinner', recipe_id: r })).id; await api('POST', '/plan', { date: d, meal: 'lunch', title: 'Pizza' });
  assert.equal((await go(d, '06:14')).length, 0); let n = await go(d, '06:15'); assert.deepEqual(n.map(x => x[0]).sort(), ms.map(m => 'https://push.example/' + m.id).sort()); assert.equal(n[0][1].title, 'Take the ground beef out of the freezer'); assert.match(n[0][1].body, /tonight’s dinner, Freezer Chili/); assert.doesNotMatch(n[0][1].body, /Pizza/); assert.equal((await go(d, '06:16')).length, 0, 'only once');
  await api('PATCH', '/plan/' + id, { date: '2032-05-12' }); assert.equal((await go('2032-05-11', '09:00')).length, 0); await api('PATCH', '/settings', { thaw_lead: 1 }); assert.match((await go('2032-05-11', '09:00'))[0][1].body, /tomorrow’s dinner/); await api('PATCH', '/settings', { thaw_lead: 0 });
  await api('PATCH', '/plan/' + id, { date: '2032-05-14' }); await api('PATCH', '/plan/' + id, { thaw: false }); assert.equal((await go('2032-05-14', '07:00')).length, 0, 'switched off'); await api('PATCH', '/plan/' + id, { thaw: true }); await api('POST', '/plan/thawed', { ids: [id] }); assert.equal((await go('2032-05-14', '07:00')).length, 0, 'already out');
  await api('PATCH', '/plan/' + id, { date: '2032-05-15' }); assert.equal((await go('2032-05-15', '17:00')).length, 0, 'too late to help'); me = ms[0].id; await api('PATCH', '/members/' + me, { notify: { thaw: false } }); assert.equal((await go('2032-05-15', '07:00')).length, 1); me = keep;
  webpush.sendNotification = real; for (const m of ms) { me = m.id; await api('POST', '/push/unsubscribe', { endpoint: 'https://push.example/' + m.id }); } me = keep;
});
test('bought items clear themselves after 12 hours', async () => {
  await api('POST', '/items', { text: 'Clearing test soap' }); await api('POST', '/items', { text: 'Clearing test foil' }); const f = async n => (await st()).items.find(i => low(i.name) === low(n)), soap = await f('Clearing test soap'), h = 3600e3;
  await api('PATCH', '/items/' + soap.id, { checked: true }); const at = (await f('Clearing test soap')).checked_at;
  tick(new Date(at + 11.9 * h)); assert.ok(await f('Clearing test soap'), 'still there before 12 hours'); tick(new Date(at + 12 * h)); assert.equal(await f('Clearing test soap'), undefined); assert.ok(await f('Clearing test foil'), 'unbought things stay');
});
// A stand-in for Kroger's API, shaped like its documentation. No real calls are made in tests.
function krogerFake() { const calls = [], P = (id, name, size, regular, promo, cat, brand = 'Kroger', soldBy = 'UNIT') => ({ productId: id, description: name, brand, categories: [cat], aisleLocations: [{ description: 'AISLE 12' }], items: [{ size, soldBy, price: { regular, promo }, fulfillment: { instore: true } }] });
  const shelf = [P('1', 'Hershey’s Milk Chocolate Bar', '1.55 oz', 1.79, 0, 'Candy', 'Hershey’s'), P('2', 'Kroger® 2% Reduced Fat Milk', '1 gal', 3.29, 2.49, 'Dairy'), P('3', 'Kroger® Onion Powder', '3 oz', 1.99, 0, 'Baking Goods'), P('4', 'Fresh Yellow Onion', '1 lb', 1.29, 0, 'Produce', '', 'WEIGHT'), P('5', 'Organic Valley Whole Milk', '0.5 gal', 5.99, 0, 'Dairy', 'Organic Valley'), P('6', 'Kroger® Turmeric', '2 oz', 3.49, 0, 'Baking Goods'), P('7', 'Fresh Garlic', '1 each', .79, 0, 'Produce', ''), P('8', 'Garlic Bread', '10 oz', 2.5, 0, 'Frozen'), P('9', 'Fresh Green Onions', '1 each', .99, 0, 'Produce', '')], opt = { ok: true };
  const srv = http.createServer((q, r) => { const u = new URL(q.url, 'http://x'); calls.push(u.pathname + u.search); const send = (c, j) => { r.writeHead(c, { 'content-type': 'application/json' }); r.end(JSON.stringify(j)); };
    if (u.pathname.endsWith('/token')) return Buffer.from((q.headers.authorization || '').slice(6), 'base64').toString() === 'good-id:good-secret' && opt.ok ? send(200, { access_token: 'tok', expires_in: 1800 }) : send(401, { error: 'x' });
    if (q.headers.authorization !== 'Bearer tok' || !opt.ok) return send(401, {}); if (u.pathname === '/locations') return send(200, { data: [{ locationId: '70600100', chain: 'SMITHS', name: 'Smiths - Test Street', address: { addressLine1: '1 Test St', city: 'Testville' } }, { locationId: '9', chain: 'SMITHS', name: 'Smiths Fuel Center', address: {} }] });
    const one = u.pathname.match(/^\/products\/(.+)/); if (one) { const p = shelf.find(x => x.productId === one[1]); return p ? send(200, { data: p }) : send(404, {}); } const t = u.searchParams.get('filter.term'); assert.equal(u.searchParams.get('filter.locationId'), '70600100'); send(200, { data: shelf.filter(p => t.split(' ').some(w => p.description.toLowerCase().includes(w.replace(/s$/, '')))) }); });
  return { srv, calls, shelf, opt }; }
test('store prices: connect, match, sales, and staying private', async () => {
  const f = fake, all = async () => (await st()).items, it = async n => (await all()).find(i => low(i.name) === n && !i.checked_at), until = async (fn, m) => { for (let i = 0; i < 60; i++) { if (await fn()) return; await new Promise(r => setTimeout(r, 50)); } assert.fail(m); };
  await api('POST', '/kroger/connect', { client_id: 'bad', client_secret: 'x', zip: '84101' }, 422); assert.equal((await st()).kroger, null); await api('POST', '/kroger/connect', { client_id: 'good-id', client_secret: 'good-secret', zip: '84' }, 400);
  const { stores } = await api('POST', '/kroger/connect', { client_id: 'good-id', client_secret: 'good-secret', zip: '84101' }); assert.deepEqual(stores.map(s => s.id), ['70600100'], 'no fuel stations'); for (const n of ['1 gallon milk', '3 onions', 'moon rocks']) await api('POST', '/items', { text: n }); await api('POST', '/kroger/store', stores[0]);
  await until(async () => (await it('milk'))?.shelf && (await it('onions'))?.shelf && (await it('moon rocks'))?.shelf, 'prices arrive'); const s = await st(), m = await it('milk'), o = await it('onions'); assert.ok(s.stores.some(x => x.id === s.kroger.store_id && /^Smith/.test(x.name)));
  assert.deepEqual([m.shelf.name, m.shelf.price, m.shelf.was, m.shelf.aisle], ['Kroger® 2% Reduced Fat Milk', 2.49, 3.29, 'Aisle 12']); assert.equal(o.shelf.name, 'Fresh Yellow Onion', 'not onion powder'); assert.deepEqual((await it('moon rocks')).shelf, { none: true });
  assert.ok(!JSON.stringify(s).includes('good-secret') && !JSON.stringify(s).includes('good-id'), 'the key never leaves the server');
  let c;
  const { products } = await api('POST', '/kroger/choices', { name: 'Milk' }); assert.ok(products.some(p => p.id === '5')); await api('POST', '/kroger/pick', { key: 'milk', id: '5' }); c = await it('milk'); assert.equal(c.shelf.name, 'Organic Valley Whole Milk'); assert.equal(c.shelf.packs, 2, 'two half gallons make a gallon'); assert.equal(c.shelf.cost, 11.98);
  const rid = (await api('POST', '/recipes', { title: 'Golden rice', servings: 4, ingredients: '1 oz ground turmeric\n3 cloves garlic\n2 garlic cloves\n1 bunch scallions\n1 tsp salt\n1 cup moon rocks' })).id, till = await api('POST', '/kroger/checkout', { id: rid }), line = k => till.lines.find(l => l.key === k)?.shelf;
  assert.equal((await api('GET', '/recipes/' + rid)).value.lines[0].cost, .88, 'the meal uses an ounce'); assert.deepEqual([line('ground turmeric').cost, line('ground turmeric').name], [3.49, 'Kroger® Turmeric'], 'checkout is the whole jar');
  assert.deepEqual([line('garlic clove').name, line('scallion').name, line('moon rock')], ['Fresh Garlic', 'Fresh Green Onions', { none: true }]); assert.deepEqual([till.have, till.priced, till.lines.length, till.total], [['Salt'], 4, 5, 6.06]);
  const c0 = f.calls.length; await api('POST', '/kroger/checkout', { id: rid, servings: 12 }).then(x => assert.equal(x.lines.find(l => l.key === 'ground turmeric').shelf.cost, 6.98, 'three ounces takes two jars')); assert.equal(f.calls.length, c0, 'remembered prices are reused'); await api('POST', '/kroger/checkout', { id: 'nope' }, 404);
  const n0 = f.calls.length; tick(); await new Promise(r => setTimeout(r, 150)); assert.equal(f.calls.length, n0, 'fresh prices are not asked for again');
  f.shelf[4].items[0].price = { regular: 5.99, promo: 4.5 }; const real = Date.now; Date.now = () => real() + 21 * 3600e3; try { tick(); await until(async () => (await it('milk')).shelf?.price === 4.5, 'refreshed the next day'); assert.equal((await it('milk')).shelf.name, 'Organic Valley Whole Milk', 'keeps the chosen product'); } finally { Date.now = real; }
  f.opt.ok = false; Date.now = () => real() + 80 * 3600e3; try { assert.equal((await it('milk')).shelf, undefined, 'old prices are not shown'); tick(new Date(real())); await until(async () => (await st()).kroger.error, 'a rejected key is reported'); } finally { Date.now = real; f.opt.ok = true; }
  await api('POST', '/kroger/disconnect', {}); assert.equal((await st()).kroger, null); f.srv.close(); f.srv.closeAllConnections();
});
test('cooking timers reach a locked phone, unless stopped', async () => {
  const webpush = (await import('web-push')).default, real = webpush.sendNotification, sent = []; webpush.sendNotification = async (s, p) => { sent.push(JSON.parse(p)); }; const key = Buffer.alloc(65, 4).toString('base64url');
  await api('POST', '/push/subscribe', { subscription: { endpoint: 'https://push.example/cook', keys: { p256dh: key, auth: 'AAAAAAAAAAAAAAAAAAAAAA' } } });
  await api('POST', '/timers', { id: 't1', label: 'Rice, step 2', until: Date.now() + 40 }); await api('POST', '/timers', { id: 't2', label: 'Never', until: Date.now() + 60 }); await api('POST', '/timers/t2/stop', {}); await api('POST', '/timers', { id: 't3', until: 5 }, 400);
  await new Promise(r => setTimeout(r, 200)); assert.deepEqual(sent.map(x => [x.title, x.body]), [['Timer done', 'Rice, step 2']]); webpush.sendNotification = real; await api('POST', '/push/unsubscribe', { endpoint: 'https://push.example/cook' });
});
test('the week runs Monday to Sunday unless changed', async () => {
  assert.equal((await st()).settings.week_start, 1); const t = (await st()).today, { weekday } = await import('../src/dates.js'), back = (weekday(t) + 6) % 7, id = (await api('POST', '/chores', { title: 'Week edge', points: 7, repeat_type: 'asneeded' })).id, week = async () => (await api('GET', '/scores')).week[me]?.points || 0;
  const w0 = await week(); await api('POST', `/chores/${id}/complete`, { member_id: me, done_on: addDays(t, -back) }); assert.equal(await week() - w0, 7, 'Monday counts'); await api('POST', `/chores/${id}/complete`, { member_id: me, done_on: addDays(t, -back - 1) }); assert.equal(await week() - w0, 7, 'the Sunday before does not');
});
test('optional things are listed with a mark, until something needs them', async () => {
  const d = addDays((await st()).today, 3), it = async n => (await st()).items.find(i => low(i.name) === n && !i.checked_at), r = async (title, ingredients) => (await api('POST', '/recipes', { title, ingredients })).id; await api('PATCH', '/settings', { auto_list: true });
  const a = await r('Opt One', '1 cup zucchini noodles\n2 tbsp pumpkin seeds (optional)\nOptional toppings:\n1 radicchio'), b = await r('Opt Two', '3 tbsp pumpkin seeds'); await api('POST', '/plan', { date: d, meal: 'dinner', recipe_id: a });
  assert.deepEqual([(await it('zucchini noodles')).optional, (await it('pumpkin seeds')).optional, (await it('radicchio')).optional], [false, true, true]);
  const p2 = (await api('POST', '/plan', { date: addDays(d, 1), meal: 'dinner', recipe_id: b })).id; assert.equal((await it('pumpkin seeds')).optional, false, 'another meal needs it'); await api('DELETE', '/plan/' + p2, {}); assert.equal((await it('pumpkin seeds')).optional, true, 'optional again');
  await api('POST', '/items', { text: 'radicchio' }); assert.equal((await it('radicchio')).optional, false, 'added by hand means wanted'); await api('PATCH', '/items/' + (await it('radicchio')).id, { optional: true }); assert.equal((await it('radicchio')).optional, true);
});
test('things added by hand start at one', async () => {
  const it = async n => (await st()).items.find(i => low(i.name) === n && !i.checked_at), add = (text, more) => api('POST', '/items', { text, ...more }), amt = async n => (await it(n)).amount_text;
  await add('Parsnips'); assert.equal(await amt('parsnips'), '1'); await add('parsnips'); assert.equal(await amt('parsnips'), '1', 'adding it twice by mistake changes nothing'); await add('2 parsnips'); assert.equal(await amt('parsnips'), '3');
  await add('Sea bass', { amount: '2 lb' }); assert.equal(await amt('sea bass'), '2 lb'); await add('Capers, as needed'); assert.equal(await amt('capers'), ''); await api('PATCH', '/items/' + (await it('parsnips')).id, { amount_text: '5' }); assert.equal(await amt('parsnips'), '5');
});
test('a chore done together: one check-off counts for both', async () => {
  const s0 = await st(), [x, y] = s0.members.filter(m => m.active).map(m => m.id), t = s0.today, get = async id => (await st()).chores.find(c => c.id === id), go = (id, who, on) => api('POST', `/chores/${id}/complete`, { member_id: who, ...(on ? { done_on: on } : {}) }), week = async () => { const w = (await api('GET', '/scores')).all; return [w[x]?.points || 0, w[y]?.points || 0]; };
  const mk = async more => (await api('POST', '/chores', { title: 'Together', points: 2, repeat_type: 'days', repeat_every: 7, mode: 'each', rotation: [x, y], next_due: t, ...more })).id, id = await mk(), w0 = await week(), entries = async () => (await api('GET', '/completions')).rows.filter(k => k.chore_id === id && !k.removed_at), plusW = async () => (await week()).map((v, i) => v - w0[i]);
  const a = await go(id, x); assert.equal((await get(id)).next_due, addDays(t, 7), 'done after one check-off'); assert.deepEqual(await plusW(), [2, 2], 'both get the points'); assert.deepEqual((await entries()).map(k => k.member_id).sort(), [x, y].sort());
  await api('DELETE', '/completions/' + a.id, { together: true }); assert.equal((await get(id)).next_due, t); assert.deepEqual(await plusW(), [0, 0], 'undo takes back both');
  const b = await go(id, y); await api('PATCH', '/completions/' + b.id, { done_on: addDays(t, -1) }); assert.equal((await get(id)).next_due, addDays(t, 6)); assert.ok((await entries()).every(k => k.done_on === addDays(t, -1)), 'a new day moves both');
  await api('DELETE', '/completions/' + b.id, {}); assert.equal((await get(id)).next_due, addDays(t, 6), 'removing one person keeps it done'); assert.deepEqual(await plusW(), [2, 0]); await api('DELETE', '/completions/' + (await entries())[0].id, {}); assert.equal((await get(id)).next_due, t, 'back when nobody is left');
  const e1 = await go(id, x); await go(id, x); await api('DELETE', '/completions/' + e1.id, { together: true }); assert.equal((await entries()).length, 2, 'an older time can go without touching the newest'); assert.equal((await get(id)).next_due, addDays(t, 7), 'weekly counts from the day it was done');
  const once = await mk({ repeat_type: 'none' }), o1 = await go(once, x); assert.equal(await get(once), undefined); await api('DELETE', '/completions/' + o1.id, { together: true }); assert.ok(await get(once), 'a one-time chore comes back');
  await api('POST', '/chores', { title: 'x', mode: 'each', rotation: [x] }, 400); const z = (await api('POST', '/members', { name: 'Gus', join: false })).id, two = await mk({ rotation: [x, z] }); await api('DELETE', '/members/' + z, {}); assert.equal((await get(two)).mode, 'anyone');
});
test('research topics run two weeks and never overlap', async () => {
  const t = (await st()).today, list = async () => (await st()).topics, { id } = await api('POST', '/topics', { title: 'Solar panels', starts: t, notes: 'cost?\nhttps://example.com' });
  assert.deepEqual((await list()).map(x => [x.title, x.starts, x.ends, x.notes]), [['Solar panels', t, addDays(t, 13), 'cost?\nhttps://example.com']]);
  await api('POST', '/topics', { title: 'Too soon', starts: addDays(t, 13) }, 409); await api('POST', '/topics', { title: ' ', starts: addDays(t, 14) }, 400); await api('POST', '/topics', { title: 'x', starts: 'soon' }, 400); await api('POST', '/topics', { title: 'x', starts: addDays(t, 20), ends: addDays(t, 19) }, 400);
  const b = await api('POST', '/topics', { title: 'Compost', starts: addDays(t, 14) }); await api('PATCH', '/topics/' + id, { ends: addDays(t, 14) }, 409); await api('PATCH', '/topics/' + id, { notes: 'found out' }); assert.equal((await list()).find(x => x.id === id).title, 'Solar panels'); await api('DELETE', '/topics/' + b.id, {}); assert.equal((await list()).length, 1);
});
test('check-offs made offline arrive later: right day, never twice', async () => {
  const [x, y] = (await st()).members.filter(m => m.active).map(m => m.id), back = n => addDays(t, -n), noon = d => Date.parse(d + 'T12:00:00-07:00');
  const mk = async more => (await api('POST', '/chores', { title: 'Offline', points: 2, repeat_type: 'days', repeat_every: 1, mode: 'anyone', next_due: back(2), ...more })).id, get = async id => (await st()).chores.find(c => c.id === id);
  const entries = async id => (await api('GET', '/completions')).rows.filter(k => k.chore_id === id && !k.removed_at).map(k => [k.member_id, k.done_on]).sort((a, b) => a[1] < b[1] ? -1 : 1);
  let k = 0; const late = (id, who, on, due, more) => api('POST', `/chores/${id}/complete`, { id: `offline-${++k}`, member_id: who, at: noon(on), due, offline: true, ...more });
  // two days without a connection, sent in order, the first one twice because its answer got lost
  const a = await mk(); await late(a, x, back(2), back(2)); await late(a, x, back(2), back(2), { id: 'offline-1' }); await late(a, x, back(1), back(1));
  assert.deepEqual(await entries(a), [[x, back(2)], [x, back(1)]]); assert.equal((await get(a)).next_due, t);
  // the other person had already done it that day
  const b = await mk({ next_due: back(1) }); await api('POST', `/chores/${b}/complete`, { member_id: y, done_on: back(1) }); await late(b, x, back(1), back(1)); assert.deepEqual(await entries(b), [[y, back(1)]]); assert.equal((await get(b)).next_due, t);
  // a weekly chore done Saturday, then again Sunday by a phone that didn't know, doesn't skip a week
  const w = await mk({ repeat_every: 7, next_due: back(2) }); await api('POST', `/chores/${w}/complete`, { member_id: y, done_on: back(2) }); await late(w, x, back(1), back(2)); assert.equal((await get(w)).next_due, addDays(t, 5)); assert.equal((await entries(w)).length, 1);
  // both really did it, on different days
  const c = await mk({ next_due: back(1) }); await api('POST', `/chores/${c}/complete`, { member_id: y }); await late(c, x, back(1), back(1)); assert.deepEqual(await entries(c), [[x, back(1)], [y, t]]); assert.equal((await get(c)).next_due, addDays(t, 1));
  // early on purpose, as needed, and a phone whose clock runs ahead
  const e = await mk({ next_due: addDays(t, 3), repeat_every: 7 }); await late(e, x, back(1), addDays(t, 3)); assert.equal((await entries(e)).length, 1);
  const n = await mk({ repeat_type: 'asneeded', next_due: null }); await late(n, x, back(1), null); await late(n, x, back(1), null); assert.equal((await entries(n)).length, 2);
  const f = await mk({ next_due: t }); await late(f, x, addDays(t, 3), t); assert.deepEqual(await entries(f), [[x, t]]);
  // taken back before it was sent, or after
  await api('DELETE', '/completions/never-sent-1', { together: true }, 404); await api('DELETE', '/completions/offline-' + k, { together: true }); assert.equal((await get(f)).next_due, t);
  for (const id of [a, b, w, c, e, n, f]) await api('DELETE', '/chores/' + id);
});
