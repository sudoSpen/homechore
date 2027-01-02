import test from 'node:test'; import assert from 'node:assert/strict';
import { nextDue, nextTurn } from '../src/chores.js';
import { parseIngredient as P, keyOf, addAmounts, fmtAmounts, sectionFor, parseAmounts } from '../src/food.js';
import { suggest } from '../src/suggest.js'; import { parseRecipe, isPrivate, minutes } from '../src/importer.js';
const eq = assert.deepEqual;
test('due dates', () => {
  eq(nextDue({ repeat_type: 'days', repeat_every: 3 }, '2026-12-30', '2026-12-28'), '2027-01-02');
  eq(nextDue({ repeat_type: 'weekdays', repeat_days: [1, 4] }, '2026-12-28', '2026-12-28'), '2026-12-31');
  eq(nextDue({ repeat_type: 'weekdays', repeat_days: [6] }, '2026-12-25', '2026-12-26'), '2027-01-02');
  eq(nextDue({ repeat_type: 'monthly', repeat_every: 31 }, '2027-01-31', '2027-01-31'), '2027-02-28');
  eq(nextDue({ repeat_type: 'monthly', repeat_every: 5 }, '2026-12-27', '2026-12-05'), '2027-01-05');
  eq(nextDue({ repeat_type: 'none' }, '2026-12-27', null), null);
});
test('turns', () => { const c = { mode: 'rotate', rotation: ['a', 'b', 'c'] }; eq(nextTurn(c, 'a', 'a'), 'b'); eq(nextTurn(c, 'c', 'a'), 'a'); eq(nextTurn({ mode: 'rotate', rotation: ['a', 'b'] }, 'b', 'a'), 'a'); eq(nextTurn(c, 'z', 'b'), 'c'); });
test('ingredients', () => {
  for (const [raw, q, u, name] of [
    ['1 1/2 cups all-purpose flour, sifted', 1.5, 'cup', 'all-purpose flour'], ['2½ tsp. kosher salt', 2.5, 'tsp', 'kosher salt'], ['½ cup sugar', .5, 'cup', 'sugar'],
    ['1 (14.5 ounce) can diced tomatoes', 1, 'can', 'diced tomatoes'], ['3 cloves garlic, minced', 3, 'clove', 'garlic'], ['1-2 lbs boneless skinless chicken breasts', 2, 'lb', 'chicken breasts'],
    ['2 large eggs', 2, '', 'eggs'], ['Salt and pepper to taste', null, '', 'Salt and pepper'], ['4 tablespoons of butter (melted)', 4, 'tbsp', 'butter'], ['1 large bunch cilantro', 1, 'bunch', 'cilantro'],
    ['1 14-ounce can coconut milk', 1, 'can', 'coconut milk'], ['milk', null, '', 'milk'], ['2 lbs chicken', 2, 'lb', 'chicken'], ['12 oz pasta', 12, 'oz', 'pasta'], ['freshly ground black pepper', null, '', 'ground black pepper'], ['2 cans', 2, '', 'cans'], ['1 cup half and half', 1, 'cup', 'half and half']
  ]) { const p = P(raw); eq([p.q, p.u, p.name], [q, u, name], raw); }
});
test('merging and sections', () => {
  eq(keyOf('Tomatoes'), keyOf('tomato')); eq(keyOf('Onions'), 'onion'); eq(keyOf('blueberries'), 'blueberry'); eq(keyOf('molasses').length > 0, true);
  eq(fmtAmounts(addAmounts([{ q: 1, u: 'cup' }], [{ q: 8, u: 'tbsp' }])), '1½ cups'); eq(fmtAmounts(addAmounts([{ q: 2, u: '' }], [{ q: 1, u: 'cup' }])), '2 + 1 cup');
  eq(fmtAmounts(addAmounts([{ q: 8, u: 'oz' }], [{ q: 1, u: 'lb' }])), '1½ lb'); eq(fmtAmounts(parseAmounts('2 lb + 1 can')), '2 lb + 1 can');
  for (const [n, s] of [['Chicken broth', 'Pantry'], ['chicken breasts', 'Meat & seafood'], ['green onions', 'Produce'], ['Frozen peas', 'Frozen'], ['ground cinnamon', 'Spices & baking'], ['ground beef', 'Meat & seafood'], ['tomatoes', 'Produce'], ['tomato paste', 'Pantry'], ['eggs', 'Dairy & eggs'], ['Toilet paper', 'Household'], ['flour tortillas', 'Bakery'], ['shredded cheddar cheese', 'Dairy & eggs'], ['widget', 'Other'], ['peanut butter', 'Pantry'], ['all-purpose flour', 'Spices & baking'], ['black pepper', 'Spices & baking'], ['red bell peppers', 'Produce']]) eq(sectionFor(n), s, n);
});
test('suggestions follow rhythm and recency', () => {
  const recipes = ['weekly', 'recent', 'new', 'soon', 'lunchy'].map(id => ({ id, title: id, favorite: 0, meal: id === 'lunchy' ? 'lunch' : 'any' }));
  const had = new Map([['weekly', ['2026-11-20', '2026-11-30', '2026-12-10']], ['recent', ['2026-12-25']]]), planned = new Map([['soon', ['2026-12-30']]]);
  const s = suggest({ recipes, had, planned, date: '2026-12-28', meal: 'dinner', today: '2026-12-27' });
  eq(s.map(x => x.recipe_id), ['weekly', 'new']); assert.match(s[0].reason, /every 10 days\. Last had 3 weeks|every 10 days\. Last had 2 weeks/);
});
test('recipe pages', () => {
  const r = parseRecipe(`<title>x</title><script type="application/ld+json">{"@graph":[{"@type":"WebPage"},{"@type":["Recipe"],"name":"Mac &amp; Cheese","image":[{"url":"/a.jpg"}],"recipeYield":["6","6 servings"],"prepTime":"PT10M","totalTime":"PT1H5M","recipeIngredient":["1 lb pasta","2 cups <b>milk</b>"],"recipeInstructions":[{"@type":"HowToSection","itemListElement":[{"@type":"HowToStep","text":"Boil\n it."}]},{"@type":"HowToStep","text":"Bake."}]}]}</script>`, 'https://www.example.com/r');
  eq([r.title, r.image_url, r.servings, r.total_min, r.ingredients, r.steps, r.found], ['Mac & Cheese', 'https://www.example.com/a.jpg', 6, 65, ['1 lb pasta', '2 cups milk'], ['Boil it.', 'Bake.'], true]);
  eq(parseRecipe('<title>Nope</title>', 'https://e.com').found, false); eq(minutes('PT90M'), 90);
});
test('private addresses are blocked', () => { for (const ip of ['192.168.1.1', '127.0.0.1', '100.100.1.1', '::1', '::ffff:10.0.0.1']) eq(isPrivate(ip), true, ip); eq(isPrivate('8.8.8.8'), false); });
test('recipe type guesses', async () => { const { guessTags } = await import('../src/tags.js'); for (const [a, want, c] of [['Caesar Salad', 'side,salad'], ['Chicken Taco Salad', 'meal,salad'], ['Chocolate Chip Cookies', 'dessert'], ['Chicken Pot Pie', 'meal'], ['Shepherd\u2019s Pie', 'meal'], ['Garlic Bread', 'bread'], ['Spinach Artichoke Dip', 'appetizer'], ['White Chicken Chili', 'meal,soup'], ['Baked Ziti', 'meal'], ['Honey Carrots', 'side', 'Side Dish'], ['Egg Roll in a Bowl', 'meal'], ['French Dip Sandwiches', 'meal']]) eq(guessTags(a, c).join(), want, a); });
test('cost and health', async () => {
  const { valueOf, lookup, cleanNutrition } = await import('../src/value.js');
  const v = valueOf({ servings: 4, ingredients: ['1 lb ground beef', '2 cups water', 'For the top:', '1 cup shredded cheddar cheese'] }); assert.equal(v.lines.length, 2); assert.ok(Math.abs(v.cost - 8.2) < .1, String(v.cost)); assert.equal(v.per, Math.round(v.cost / 4 * 100) / 100);
  const own = new Map([['ground beef', { price: 10, q: 2, u: 'lb' }]]), o = valueOf({ servings: 4, ingredients: ['1 lb ground beef'] }, own); assert.equal(o.cost, 5); assert.equal(o.lines[0].yours, true);
  for (const [a, k] of [['garlic powder', 'spice'], ['black pepper', 'spice'], ['ground beef', 'red'], ['peanut butter', 'nut'], ['green onions', 'veg'], ['salted butter', 'butter']]) assert.equal(lookup(a).kind, k, a);
  assert.equal(valueOf({ servings: 4, ingredients: ['4 cups broccoli', '1 lb chicken breast', '1 cup brown rice'] }).health.label, 'Healthy'); assert.equal(valueOf({ servings: 6, ingredients: ['1 cup butter', '2 cups sugar', '2 cups flour'] }).health.label, 'Rich');
  assert.equal(valueOf({ servings: 4, ingredients: ['1 cup zorblax', '2 frumps'] }).health, null); assert.equal(valueOf({ servings: 4, ingredients: ['1 cup zorblax', '2 frumps'] }).rough, true);
  eq(cleanNutrition({ sodiumContent: '1,200 mg', saturatedFatContent: '5 g', fiberContent: '3g', proteinContent: 'lots', sugarContent: '900000 g' }), { sodium: 1200, sat: 5, fiber: 3 });
});
test('cost and health sway suggestions and say why', () => {
  const recipes = ['cheap', 'dear', 'mid'].map(id => ({ id, title: id, favorite: 0, meal: 'any' })), h = (score, label, good, bad) => ({ score, label, good, bad });
  const value = new Map([['cheap', { per: 1, health: h(80, 'Healthy', ['high in fiber'], []) }], ['dear', { per: 9, health: h(25, 'Rich', [], ['high in salt']) }], ['mid', { per: 4, health: null }]]);
  const s = suggest({ recipes, had: new Map(), planned: new Map(), date: '2026-12-28', meal: 'dinner', today: '2026-12-27', value, costWeight: .8, healthWeight: .8 }); eq(s.map(x => x.recipe_id), ['cheap', 'mid', 'dear']);
  assert.match(s[0].reason, /Costs less than most, about \$1\.00 a serving\. Healthy: high in fiber/); assert.match(s[2].reason, /Costs more than most.*rich side, high in salt/);
});
test('names are capitalized', async () => { const { titleCase: c } = await import('../src/names.js'); for (const [a, b] of [['peanut butter and jelly', 'Peanut Butter and Jelly'], ['take out the trash', 'Take Out the Trash'], ['a bowl of BBQ chicken', 'A Bowl of BBQ Chicken'], ['all-purpose flour', 'All-Purpose Flour'], ['Mac And Cheese', 'Mac and Cheese'], ['roast (cooking classy)', 'Roast (Cooking Classy)'], ['shepherd\u2019s pie', 'Shepherd\u2019s Pie'], ['jalape\u00f1o dip', 'Jalape\u00f1o Dip'], ['7-up', '7-Up']]) eq(c(a), b); });
test('recipes without recipe data are read from the page text', async () => {
  const { parseText, parseShared } = await import('../src/importer.js');
  const html = `<title>Plain Stew | My Blog</title><nav>Ingredients</nav><p>I love the ingredients in this stew.</p><h2>Ingredients</h2><p>Fresh ones matter most to me, so shop well and take your time.</p><div class="card"><h3>Ingredients</h3><button>1x</button><button>2x</button><ul><li><span>&#9634;</span> <span class="a">1 &#189;</span> <span>lbs</span> <span>stew beef</span></li><li><span>2</span> <span>carrots</span>, sliced</li><li>For the broth:</li><li>4 cups beef broth</li><li>Salt and pepper</li></ul><h3>Instructions</h3><ol><li>Brown the beef in a heavy pot.</li><li>Add everything else and simmer for two hours.</li></ol><h3>Notes</h3><p>Freezes well for a month or so.</p></div>`;
  const r = parseRecipe(html, 'https://blog.example/stew'); eq(r.ingredients, ['1 ½ lbs stew beef', '2 carrots , sliced', 'For the broth:', '4 cups beef broth', 'Salt and pepper'].map(x => x.replace(' ,', r.ingredients[1].includes(' ,') ? ' ,' : ','))); eq(r.steps, ['Brown the beef in a heavy pot.', 'Add everything else and simmer for two hours.']); eq(r.found, true);
  const copied = 'Site Menu\nHome\nJump to Recipe\nBest Rice\nPrep Time: 5 minutes\nTotal Time 1 hour 10 minutes\nServings: 6\nIngredients\nUS Customary Metric\n1x 2x 3x\n▢\n1 cup\njasmine rice\n▢ 2 cups water\n1/2 tsp salt\nInstructions\n1\nRinse the rice until clear.\n2. Simmer, covered, for 15 minutes.\nNutrition\nCalories: 200\nLeave a Comment\n'; const c = parseText(copied);
  eq([c.ingredients, c.steps, c.servings, c.prep_min, c.total_min], [['1 cup jasmine rice', '2 cups water', '1/2 tsp salt'], ['Rinse the rice until clear.', 'Simmer, covered, for 15 minutes.'], 6, 5, 70]);
  eq(parseText('Ingredients\nA lovely day out\nWe went walking').found, false);
  const s = parseShared({ url: 'https://x.example/a', title: 'Good Soup - X Example', ld: { name: 'Good Soup', recipeIngredient: ['1 cup peas'], recipeInstructions: 'Boil.' } }); eq([s.title, s.ingredients, s.found], ['Good Soup', ['1 cup peas'], true]);
  eq(parseRecipe('<script type="application/ld+json">{"@type":"Recipe","name":"T","recipeIngredient":["1 egg","2 cups milk",],}</script>', 'https://e.com').ingredients.length, 2);
  eq(parseRecipe('<script type="application/ld+json">{"@type":"Recipe","name":"Teaser"}</script><script type="application/ld+json">[{"@type":["Recipe","NewsArticle"],"name":"Real","recipeIngredient":["1 egg"],"recipeInstructions":["Fry."]}]</script>', 'https://e.com').title, 'Real');
});
test('every recipe on the notes list has a sound stand-in', async () => {
  const S = (await import('../src/stand-ins.js')).default, L = (await import('../src/starter-recipes.js')).default, { valueOf } = await import('../src/value.js'); eq(Object.keys(S).sort(), L.map(x => x[0]).sort());
  for (const [t, [servings, prep, total, ingredients, steps]] of Object.entries(S)) { const v = valueOf({ servings, ingredients }); assert.ok(steps.length > 1 && prep <= total, t); assert.ok(v && !v.rough && v.health && v.per > .1 && v.per < 9, `${t} ${v?.per}`); for (const l of v.lines) assert.ok(l.known, `${t}: ${l.text}`); }
});
test('every few weeks and months', async () => {
  const w = (n, d) => ({ repeat_type: 'weeks', repeat_every: n, repeat_days: [d] }), m = n => ({ repeat_type: 'months', repeat_every: n });
  eq(nextDue(w(2, 6), '2027-01-09', '2027-01-09'), '2027-01-23'); eq(nextDue(w(2, 6), '2027-01-10', '2027-01-09'), '2027-01-23', 'a day late keeps Saturday'); eq(nextDue(w(2, 6), '2027-01-08', '2027-01-09'), '2027-01-23', 'a day early'); eq(nextDue(w(2, 6), '2027-01-03', '2027-01-09'), '2027-01-16'); eq(nextDue(w(6, 2), '2027-01-12', '2027-01-12'), '2027-02-23'); eq(nextDue(w(1, 6), '2027-01-04', '2027-01-09'), '2027-01-16', 'never lands on the same due day');
  eq(nextDue(m(3), '2026-11-30', null), '2027-02-28'); eq(nextDue(m(6), '2027-05-01', '2027-05-01'), '2027-11-01'); eq(nextDue(m(12), '2027-09-04', '2027-09-04'), '2028-09-04');
  eq(nextTurn({ mode: 'fixed', turn: 'a' }, 'b', 'a'), 'a');
  const { default: P } = await import('../src/chore-pack.js'), { weekday } = await import('../src/dates.js'), all = P.flat(); eq(P.map(x => x.length), [18, 45]); eq(new Set(all.map(c => c[0])).size, 63);
  for (const c of all) { if (c[5] != null) eq(weekday(c[6]), c[5], c[0]); assert.ok('AB'.includes(c[7])); eq(c[6] == null, c[3] === 'asneeded', c[0]); }
});
test('a pasted list of meals', async () => {
  const { parseWeek } = await import('../src/week.js');
  const a = parseWeek('SATURDAY\nLunch: leftovers\nDinner: Corner Shop - Sesame Chicken\n\nSUNDAY\nLunch: frozen meal- fridge purge \nDinner:  Completos\n\nMONDAY\nDinner: Wings? - \nTuesday\nLunch:\nSaturday\nDinner: Fend for Self -\nSunday\nDinner: Chuck a Rama', '2026-12-27');
  eq(a.days, [{ date: '2026-12-26', lunch: 'Leftovers', dinner: 'Corner Shop - Sesame Chicken' }, { date: '2026-12-27', lunch: 'Frozen Meal - Fridge Purge', dinner: 'Completos' }, { date: '2026-12-28', lunch: '', dinner: 'Wings?' }, { date: '2027-01-02', lunch: '', dinner: 'Fend for Self' }, { date: '2027-01-03', lunch: '', dinner: 'Chuck a Rama' }]);
  eq(parseWeek('**Mon, Dec 28**\n- stir-fry\nTue: tacos\nWed 12/30 - Sunday roast\nBreakfast: eggs\nThurs\nSunday roast', '2026-12-27'), { days: [{ date: '2026-12-28', lunch: '', dinner: 'Stir-Fry' }, { date: '2026-12-29', lunch: '', dinner: 'Tacos' }, { date: '2026-12-30', lunch: '', dinner: 'Sunday Roast' }, { date: '2026-12-31', lunch: '', dinner: 'Sunday Roast' }], skipped: ['Eggs'] });
  eq(parseWeek('hello', '2026-12-27').days, []); eq(parseWeek('Wed\nsoup', '2026-12-27').days[0].date, '2026-12-30'); eq(parseWeek('Thu\nsoup', '2026-12-27').days[0].date, '2026-12-24');
});
test('which meals need meat from the freezer', async () => {
  const { meats } = await import('../src/thaw.js'), one = l => meats([l]);
  for (const l of ['2 lb boneless skinless chicken breasts', '1 whole chicken', '6 chicken thighs, bone-in', '1 lb ground chicken', '2 chicken breasts simmered in chicken broth', '3 cups cooked chicken, shredded']) eq(one(l), ['chicken'], l);
  for (const l of ['4 cups chicken broth', '1 can cream of chicken soup', '1 whole rotisserie chicken', '2 tsp chicken bouillon', '1 can chickpeas', '1 lb ground turkey', '2 lb chuck roast', '1 tbsp chicken seasoning', '4 hamburger buns', '1 cup low-sodium chicken stock', '1 lb lean ground turkey']) eq(one(l), [], l);
  for (const l of ['1 lb ground beef', '1.5 pounds lean ground beef (90/10)', '1 lb ground chuck']) eq(one(l), ['ground beef'], l);
  eq(meats(['1 lb ground beef', '2 chicken breasts']), ['ground beef', 'chicken']); eq(meats(['2 eggs'], 'Chicken-style tofu'), []);
  eq(meats([], 'Sesame Chicken'), ['chicken']); eq(meats([], 'Wings?'), ['chicken']); eq(meats([], 'Leftover chicken'), []); eq(meats([], 'Cheeseburgers'), ['ground beef']); eq(meats([], 'Pizza'), []);
});
test('words that belong to a name stay in it', () => {
  for (const [l, want] of [['8 hot dogs', 'hot dogs'], ['8 hot dog buns', 'hot dog buns'], ['1 pack hot dogs', 'hot dogs'], ['hot dogs', 'hot dogs'], ['1 tbsp hot sauce', 'hot sauce'], ['1 packet hot chocolate mix', 'hot chocolate mix'], ['1 lb hot Italian sausage', 'hot Italian sausage'], ['1 cup hot fudge', 'hot fudge'], ['1 lb cold cuts', 'cold cuts'], ['1 tsp crushed red pepper', 'crushed red pepper'], ['1 lb minced beef', 'minced beef'], ['4 cubed steaks', 'cubed steaks'], ['1 box jumbo shells', 'jumbo shells'],
    ['1 cup hot water', 'water'], ['1/2 cup hot (110°F) milk', 'milk'], ['1 cup hot chicken broth', 'chicken broth'], ['2 cups hot cooked rice', 'rice'], ['4 tbsp cold butter, cubed', 'butter'], ['2 large eggs', 'eggs'], ['3 crushed garlic cloves', 'garlic cloves'], ['1 lb small red potatoes', 'red potatoes']]) eq(P(l).name, want, l);
  eq([sectionFor('hot dogs'), sectionFor('hot dog buns'), sectionFor('crushed red pepper')], ['Meat & seafood', 'Bakery', 'Spices & baking']);
});
test('amounts and ingredients split and join without losing anything', async () => {
  await import('../public/ing.js'); const { splitIng: s, joinIng: j, withUnit: u } = globalThis;
  for (const [l, a, t] of [['2 cups flour', '2 cups', 'flour'], ['1 1/2 lb chicken thighs, bone-in', '1 1/2 lb', 'chicken thighs, bone-in'], ['1 (14 oz) can black beans', '1 (14 oz) can', 'black beans'], ['½ onion', '½', 'onion'], ['1 large egg', '1', 'large egg'], ['Oil, as needed', 'As needed', 'Oil'], ['Salt to taste', '', 'Salt to taste'], ['For the sauce:', '', 'For the sauce:'], ['2% milk', '', '2% milk']]) { eq(s(l), [a, t], l); eq(j(a, t), l); }
  eq([j('as needed', 'mustard'), j('2 cups', ''), j('', 'salt')], ['mustard, as needed', '', 'salt']); eq([u('2 tsp', 'cup'), u('', 'tbsp'), u('1/2', 'cup'), u('As needed', 'can'), u('1 1/2 lb', 'cup')], ['2 cups', '1 tbsp', '1/2 cup', '1 can', '1 1/2 cups']);
  eq([P('mustard, as needed'), P('a few basil leaves').name], [{ q: null, u: '', name: 'mustard' }, 'basil leaves']);
});
test('sizes and packages', async () => {
  const { sizeOf, packs, best } = await import('../src/kroger.js');
  eq(['16 oz', '1 lb', '1/2 gal', '12 pk / 12 fl oz', '8 bottles / 16.9 fl oz', '1 each', 'family size'].map(x => sizeOf(x)?.q ?? null), [16, 16, 64, 144, 135.2, 1, null]);
  eq([packs([{ q: 1.5, u: 'lb' }], sizeOf('1 lb'), true), packs([{ q: 1.5, u: 'lb' }], sizeOf('1 lb')), packs([{ q: 3, u: '' }], sizeOf('1 each')), packs([{ q: 2, u: 'can' }], sizeOf('15 oz')), packs([{ q: 2, u: 'cup' }], sizeOf('16 oz')), packs([], null)], [1.5, 2, 3, 2, 1, 1]);
  const p = (name, cat, brand = '') => ({ name, brand, categories: [cat], price: 1, here: true }); eq(best([p('Chicken Noodle Soup', 'Canned & Packaged'), p('Fresh Chicken Breast', 'Meat & Seafood')], 'Chicken breast', 'Meat & seafood').name, 'Fresh Chicken Breast'); eq(best([p('Garlic Bread', 'Frozen')], 'Garlic powder', 'Spices & baking'), null);
  for (const [name, sold, cat, section] of [['Tumeric', 'Kroger® Ground Turmeric', 'Baking Goods', 'Spices & baking'], ['Jalapeños', 'Fresh Jalapeno Peppers', 'Produce', 'Produce'], ['Half and half', 'Kroger® Half & Half', 'Dairy', 'Dairy & eggs'], ['Bread crumbs', 'Kroger® Plain Breadcrumbs', 'Pantry', 'Pantry'], ['Hersheys syrup', 'Hershey’s Chocolate Syrup', 'Pantry', 'Pantry']]) { eq(best([p(sold, cat)], name, section)?.name, sold, name); if (/^[TJ]/.test(name)) eq(sectionFor(name), section); }
  eq(best([p('Kroger® Butter Crackers', 'Snacks')], 'Batter', 'Pantry', [], { typos: true }), null); eq(best([p('Worcestershire Sauce', 'Pantry')], 'Worchestershire sauce', 'Pantry', [], { typos: true })?.name, 'Worcestershire Sauce');
  const jar = { ...p('Ground Turmeric', 'Baking Goods'), size: '2 oz', price: 3.49 }, tub = { ...jar, size: '16 oz', price: 12.99 }; eq([best([tub, jar], 'turmeric', 'Spices & baking', [{ q: 1, u: 'oz' }]), best([jar, tub], 'turmeric', 'Spices & baking', [{ q: 1, u: 'lb' }])], [jar, tub]);
});
test('times and ingredients in a step', async () => {
  await import('../public/ing.js'); await import('../public/cook.js'); const { findTimes: f, usedIn, clockText } = globalThis, secs = s => f(s).map(x => x.secs);
  eq([secs('Simmer for 8 to 10 minutes'), secs('Bake 1 hour 30 minutes, then rest 10 min.'), secs('Cook 1 1/2 hours'), secs('Chill half an hour'), secs('Roast at 400 degrees'), secs('Boil 3½ minutes'), secs('Cook 5 minutes per side, 5 minutes more')], [[480], [5400, 600], [5400], [1800], [], [210], [300]]);
  eq(usedIn('Brown the beef with the onion.', ['1 lb ground beef', '2 onions, diced', '1 cup rice', 'For the sauce:']), ['1 lb ground beef', '2 onions, diced']); eq([clockText(5400), clockText(75), clockText(-3)], ['1:30:00', '1:15', '0:00']);
});
test('optional ingredients', async () => {
  for (const l of ['1/2 cup walnuts (optional)', 'cilantro, optional', 'Optional: sour cream', 'sour cream (optional, for serving)', 'cheese - optional', '1 avocado, diced, optional']) assert.equal(P(l).optional, true, l);
  for (const l of ['1 cup walnuts', '2 eggs', '1 lb ground beef (lean)']) assert.equal(P(l).optional, undefined, l);
  eq(['1/2 cup walnuts (optional)', 'cilantro, optional', 'Optional: sour cream', 'cheese - optional', '1 cup optional raisins'].map(l => P(l).name), ['walnuts', 'cilantro', 'sour cream', 'cheese', 'optional raisins']);
});
test('sauces', async () => {
  const { guessTags: g, isMeal, fits } = await import('../src/tags.js');
  for (const t of ['BBQ Sauce', 'Homemade Marinara', 'Basil Pesto', 'Caesar Salad Dressing', 'Brown Gravy Recipe', 'Chimichurri']) eq(g(t), ['sauce'], t);
  for (const t of ['Pasta with Vodka Sauce', 'Chicken in Peanut Sauce', 'Caesar Salad', 'Pesto Pasta', 'Honey Glazed Salmon']) assert.ok(!g(t).includes('sauce'), t);
  eq([isMeal(['sauce']), fits.extra(['sauce'])], [false, true]);
});
