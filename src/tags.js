// What a recipe is. Only full meals and main dishes are suggested as lunch or dinner; the rest get added to a meal.
export const TAGS = ['meal', 'main', 'side', 'salad', 'soup', 'sauce', 'appetizer', 'bread', 'dessert', 'drink', 'snack'];
export const isMeal = tags => !tags.length || tags.includes('meal') || tags.includes('main');
// Which list a recipe is offered in when planning.
export const fits = { main: isMeal, extra: t => !isMeal(t) && t.some(x => x !== 'snack'), snack: t => t.includes('snack') };
export const cleanTags = v => TAGS.filter(t => (Array.isArray(v) ? v : [v]).includes(t));

const HEARTY = /chicken|beef|steak|pork|turkey|shrimp|salmon|tuna|taco|cobb|sausage|bacon|\bham\b/;
export function guessTags(title, category = '') {
  const t = String(title).toLowerCase(), c = String(category).toLowerCase(), out = new Set();
  if (/dessert/.test(c) || /\b(cookies?|brownies?|cupcakes?|cheesecake|pudding|ice cream|fudge|cobbler|frosting|truffles?)\b/.test(t) || (/\b(cake|pie)s?\b/.test(t) && !/crab|fish|pot pie|shepherd|cottage|pizza|tamale|potato|rice cake|pancake/.test(t) && !HEARTY.test(t))) out.add('dessert');
  else if (/drink|beverage|cocktail/.test(c) || /\b(smoothies?|lemonade|punch|cocktail|mocktail|hot chocolate|cider)\b/.test(t)) out.add('drink');
  else if (!HEARTY.test(t) && !/\b(with|in|and|&)\b.*\bsauce/.test(t) && (/\b(sauces?|gravy|marinade|dressing|vinaigrette|pesto|aioli|chimichurri|marinara|glaze|tzatziki)$/.test(t.replace(/\s*(recipe|\(.*\))\s*$/, '').trim()) || (/sauce|condiment|dressing|marinade/.test(c) && !/main|dinner|entr/.test(c)))) out.add('sauce');
  else if (/\bsalad\b/.test(t)) { out.add('salad'); out.add(HEARTY.test(t) ? 'meal' : 'side'); }
  else if (/\b(garlic bread|rolls?|biscuits?|cornbread|focaccia|breadsticks?|banana bread|sourdough)\b/.test(t) && !/egg roll|sushi|spring roll|cabbage roll|pot pie|casserole/.test(t) && !HEARTY.test(t)) out.add('bread');
  else if ((/snack/.test(c) && !/appetizer/.test(c)) || /\b(trail mix|popcorn|energy (bites|balls)|granola bars?|snack mix)\b/.test(t)) out.add('snack');
  else if (/appetizer/.test(c) || /\b((?<!french )dips?|salsa|guacamole|hummus|bruschetta|deviled eggs|sliders?|charcuterie)\b/.test(t)) out.add('appetizer');
  else if (/side/.test(c) && !/main|dinner|entr/.test(c)) out.add('side');
  else if (/\b(coleslaw|mashed potatoes|green beans|roasted (vegetables|broccoli|carrots|potatoes|asparagus|brussels sprouts)|baked beans|french fries|side dish)\b/.test(t) && !HEARTY.test(t)) out.add('side');
  else { if (/\b(soup|stew|chili|chowder)\b/.test(t)) out.add('soup'); out.add('meal'); }
  return cleanTags([...out]);
}
