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
