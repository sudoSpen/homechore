import test, { after } from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hc-')); process.env.PORT = '0'; process.env.HOST = '127.0.0.1'; process.env.TZ = 'America/Denver'; process.env.ALLOW_PRIVATE_IMPORT = '1';
const { server, tick } = await import('../src/server.js'); const { today, addDays } = await import('../src/dates.js');
await new Promise(r => server.listening ? r() : server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`; let me = '';
const api = async (m, p, b, want = 200) => { const r = await fetch(base + '/api' + p, { method: m, headers: { 'x-homechore': '1', 'x-member': me, 'content-type': 'application/json' }, body: b && JSON.stringify(b) }); const j = await r.json(); assert.equal(r.status, want, `${m} ${p}: ${JSON.stringify(j)}`); return j; };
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
  const find = async n => (await st()).items.filter(i => i.name === n); assert.equal((await find('Chicken'))[0].amount_text, '3 lb');
  const costco = (await api('POST', '/stores', { name: 'Costco' })).id; await api('PATCH', '/items/' + id, { store_id: costco, section: 'Frozen' }); await api('PATCH', '/items/' + id, { checked: true }); await api('POST', '/items/clear', { store_id: costco });
  await api('POST', '/items', { text: 'chicken' }); const c = (await find('Chicken'))[0]; assert.deepEqual([c.store_id, c.section], [costco, 'Frozen']);
  await api('DELETE', '/stores/' + costco, {}); assert.notEqual((await find('Chicken'))[0].store_id, costco);
});
test('fill open dinners and undo', async () => { for (const n of ['A', 'B', 'C']) await api('POST', '/recipes', { title: n }); const r = await api('POST', '/plan/fill', { from: t, to: addDays(t, 6) }); assert.ok(r.ids.length >= 3); const p = (await st()).plan.filter(x => r.ids.includes(x.id)); assert.equal(new Set(p.map(x => x.recipe_id)).size, p.length); await api('POST', '/plan/undo-fill', { ids: r.ids }); });
test('leaving keeps history and fixes turns', async () => { await api('DELETE', '/members/' + B, {}); const c = (await st()).chores.find(x => x.title === 'Trash'); assert.equal(c.mode, 'anyone'); await api('DELETE', '/members/' + A, {}, 400); });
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
  const find = async n => (await st()).items.find(i => i.name === n), D = addDays(t, 50);
  const pa = await api('POST', '/plan', { date: D, meal: 'dinner', recipe_id: a }), pb = await api('POST', '/plan', { date: D, meal: 'lunch', recipe_id: b });
  assert.equal(pa.listed, 2); assert.equal((await st()).items.length, 3); assert.equal((await find('Onions')).amount_text, '3'); assert.deepEqual((await find('Onions')).sources, ['Curry', 'Stew']);
  await api('POST', '/items', { text: '1 onion' }); assert.equal((await find('Onions')).amount_text, '4');
  await api('PATCH', '/plan/' + pa.id, { servings: 8 }); assert.equal((await find('Onions')).amount_text, '6'); assert.equal((await find('Chicken thighs')).amount_text, '2 lb');
  await api('DELETE', '/plan/' + pa.id, {}); assert.equal((await find('Onions')).amount_text, '2'); assert.equal(await find('Chicken thighs'), undefined);
  await api('PATCH', '/items/' + (await find('Beef chuck')).id, { checked: true }); await api('DELETE', '/plan/' + pb.id, {}); assert.ok((await find('Beef chuck')).checked_at, 'bought things stay'); assert.equal((await find('Onions')).amount_text, '1');
  assert.equal((await api('POST', '/plan', { date: t, meal: 'dinner', recipe_id: a, had: true })).listed, 0);
});
test('all items covers every store', async () => {
  const every = (await st()).settings.all_store, find = async n => (await st()).items.find(i => i.name === n); assert.equal((await st()).stores[0].name, 'All items');
  await api('POST', '/items', { text: 'batteries', store_id: every }); assert.equal((await find('Batteries')).store_id, every);
  const target = (await api('POST', '/stores', { name: 'Target' })).id; await api('POST', '/items', { text: '2 batteries', store_id: target }); const b = await find('Batteries'); assert.deepEqual([b.store_id, b.amount_text, (await st()).items.filter(i => i.key === 'battery').length], [target, '2', 1]);
  await api('PATCH', '/stores/' + every, { name: 'x' }, 400); await api('DELETE', '/stores/' + every, {}, 400); await api('DELETE', '/stores/' + target, {}); assert.equal((await find('Batteries')).store_id, every);
  await api('PATCH', '/items/' + b.id, { checked: true }); await api('POST', '/items/clear', { store_id: every }); assert.equal(await find('Batteries'), undefined);
});
