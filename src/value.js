// What a recipe costs and how healthy it is. Both are estimates, worked out from its ingredients.
import { keyOf, parseIngredient, plain } from './food.js'; import { titleCase } from './names.js';

// name | dollars per lb | grams per cup | grams each | kind      (* = U.S. city average, Bureau of Labor Statistics, November 2026)
// Prices without a star are ballpark store prices. A price saved in the app always wins.
const TABLE = `
ground beef*|6.76|225|115|red;lean ground beef*|8.32|225|115|red;ground chuck*|6.73|225|115|red;chuck roast*|9.51|225|1360|red;round roast*|8.53|225|1360|red;roast*|9.37|225|1360|red;beef*|8.35|225|225|red;stew meat*|8.79|225|225|red;steak*|13.04|225|225|red;sirloin*|13.93|225|225|red;flank steak|12.5|225|680|red;brisket|7.5|225|1800|red
chicken breast*|4.02|140|225|lean;chicken*|4.02|140|225|lean;chicken thigh|3.4|140|115|lean;chicken leg*|1.7|140|115|lean;drumstick*|1.7|140|115|lean;whole chicken*|2.01|140|1800|lean;rotisserie chicken|3.2|140|900|lean;ground chicken|4.8|225|115|lean;ground turkey|5|225|115|lean;turkey|4.5|140|225|lean;pork chop*|4.63|225|170|lean;pork tenderloin|4.8|225|450|lean;pork*|3.67|225|225|red;pork shoulder|2.8|225|1800|red;ground pork|4.5|225|115|red
bacon*|6.36|100|28|proc;ham*|5.12|140|225|proc;sausage|5|140|85|proc;italian sausage|5|140|100|proc;chorizo|6|140|85|proc;pepperoni|8|130|2|proc;hot dog|4.5|140|50|proc;deli meat|9|140|28|proc;prosciutto|18|100|15|proc;salami|10|120|10|proc
salmon|11|140|170|fish;salmon fillet|11|140|170|fish;shrimp|9|140|12|fish;tilapia|6|140|115|fish;cod|9.5|140|170|fish;tuna|6.5|150|140|fish;fish|9|140|170|fish;halibut|20|140|170|fish;crab|18|120|170|fish;tofu|2.8|250|400|legume
egg*|1.53|243|50|egg;egg yolk*|1.53|243|18|egg;egg white*|1.53|243|33|egg;milk*|.49|244|244|dairy;buttermilk|.9|244|244|dairy;half and half|1.9|242|15|cream;heavy cream|3.2|240|240|cream;heavy whipping cream|3.2|240|240|cream;whipping cream|3.2|240|240|cream;cream|3.2|240|240|cream;sour cream|2.4|240|240|cream;cream cheese|4.8|232|226|cream;mascarpone|8|232|226|cream;yogurt|2|245|170|dairy;greek yogurt|3|245|170|dairy;butter|3.96|227|14|butter;margarine|2.3|227|14|butter
cheddar cheese*|5.78|113|28|cheese;cheese*|5.78|113|28|cheese;american cheese*|4.78|113|21|cheese;mozzarella|5.5|113|28|cheese;parmesan|10|100|28|cheese;parmesan cheese|10|100|28|cheese;feta|8|150|28|cheese;feta cheese|8|150|28|cheese;ricotta|3.6|246|425|cheese;brie|11|140|226|cheese;swiss cheese|7.5|113|28|cheese;monterey jack|5.8|113|28|cheese;provolone|7|113|21|cheese;gruyere|16|110|28|cheese;cottage cheese|2.8|225|450|dairy;pepper jack|6|113|28|cheese
onion|1.2|160|150|veg;yellow onion|1.2|160|150|veg;red onion|1.6|160|150|veg;green onion|5|100|15|veg;scallion|5|100|15|veg;shallot|4.5|160|40|veg;garlic|4.5|136|5|veg;ginger|4|96|30|veg;carrot|1.1|128|61|veg;celery|1.6|101|40|veg;bell pepper|2.4|149|120|veg;pepper|2.4|149|120|veg;red bell pepper|2.9|149|120|veg;jalapeno|1.8|90|14|veg;tomato*|2.53|180|123|veg;cherry tomato|4|149|17|veg;grape tomato|4|149|10|veg;sun dried tomato|11|54|3|veg;broccoli|2.3|91|300|veg;cauliflower|2|107|600|veg;spinach|4.5|30|280|veg;kale|2.8|67|200|veg;lettuce*|3.75|47|400|veg;romaine*|3.75|47|400|veg;arugula|8|20|140|veg;cabbage|.9|89|900|veg;zucchini|1.8|124|200|veg;squash|1.6|140|600|veg;mushroom|4.5|70|18|veg;asparagus|3.8|134|16|veg;green bean|2.3|125|5|veg;snap pea|4.5|98|3|veg;snow pea|5|98|3|veg;cucumber|1.3|133|300|veg;eggplant|1.8|82|450|veg;brussels sprout|3|88|19|veg;pea|1.7|145|1|veg;corn|1.4|154|100|starch;artichoke|5|168|120|veg;artichoke heart|5|168|12|veg;olive|5.5|135|4|salty;kalamata olive|7.5|135|4|salty;caper|9|136|1|salty;pickle|3|155|65|salty;avocado|3|150|170|fruit;beet|1.7|136|82|veg;pumpkin|1.8|245|425|veg;mixed vegetable|1.8|140|140|veg;vegetable|2|140|140|veg
potato*|.96|150|213|starch;russet potato*|.96|150|300|starch;yukon gold potato|1.3|150|170|starch;baby potato|2|150|40|starch;red potato|1.3|150|100|starch;sweet potato|1.3|133|200|starch;gnocchi|3|150|450|refined
cilantro|9|16|60|spice;parsley|9|60|60|spice;basil|16|24|20|spice;mint|14|25|20|spice;dill|16|9|20|spice;rosemary|16|28|15|spice;thyme|16|38|15|spice;chive|18|48|20|spice;sage|16|30|15|spice
lemon*|2.14|212|85|fruit;lemon juice*|2.14|244|40|fruit;lemon zest|2|96|5|spice;lime|2.6|212|67|fruit;lime juice|3|244|30|fruit;orange|1.6|180|140|fruit;orange juice|1.2|248|248|fruit;apple|1.8|125|182|fruit;banana*|.65|150|118|fruit;strawberry*|4.7|150|12|fruit;blueberry|5.5|148|1|fruit;raspberry|8|123|2|fruit;blackberry|7|144|5|fruit;berry|5.5|145|5|fruit;grape|2.7|151|5|fruit;pineapple|1.4|165|900|fruit;mango|1.8|165|200|fruit;peach|2.4|154|150|fruit;raisin|3.6|145|1|fruit;cranberry|3.5|100|1|fruit;date|5|147|8|fruit;currant|6|144|1|fruit
rice*|1.12|185|185|refined;white rice*|1.12|185|185|refined;jasmine rice|1.7|185|185|refined;basmati rice|2|185|185|refined;brown rice|1.5|185|185|whole;quinoa|4|170|170|whole;pasta*|1.4|100|450|refined;spaghetti*|1.4|100|450|refined;macaroni*|1.4|110|450|refined;penne*|1.4|100|450|refined;rotini*|1.4|90|450|refined;ziti*|1.4|100|450|refined;noodle|1.8|100|340|refined;egg noodle|2.2|50|340|refined;lasagna noodle|2|100|20|refined;orzo|2|170|450|refined;couscous|3|175|280|refined;oat|1.5|90|90|whole;rolled oat|1.5|90|90|whole;flour*|.53|125|8|refined;all purpose flour*|.53|125|8|refined;bread flour|.8|125|8|refined;cake flour|1.6|115|8|refined;whole wheat flour|1|120|8|whole;almond flour|7|96|96|nut;bread*|1.88|45|40|bread;bun|3|60|55|bread;hot dog bun|3|60|55|bread;tortilla|2.8|60|45|bread;corn tortilla|2|60|25|bread;pita|3.8|60|60|bread;naan|5|60|90|bread;biscuit|2.8|60|58|bread;refrigerated biscuit|2.8|60|58|bread;crescent roll|4.5|60|28|bread;pie crust|3.2|100|200|bread;puff pastry|5.5|100|245|bread;phyllo|5|50|15|bread;breadcrumb|2.4|108|108|bread;panko|3.2|60|60|bread;cracker|4|60|4|bread;crouton|6|30|142|bread;cornmeal|1.3|157|157|refined;tortilla chip|4.5|26|2|bread
black bean|1.2|172|425|legume;kidney bean|1.2|177|425|legume;pinto bean|1.2|171|425|legume;white bean|1.3|179|425|legume;cannellini bean|1.4|179|425|legume;bean|1.2|175|425|legume;chickpea|1.3|164|425|legume;garbanzo bean|1.3|164|425|legume;lentil|1.9|192|192|legume;refried bean|1.5|238|450|legume;edamame|3.5|155|155|legume
diced tomato|1.2|240|411|veg;crushed tomato|1.2|240|794|veg;canned tomato|1.2|240|411|veg;tomato sauce|1.3|245|425|sauce;tomato paste|2.7|262|170|sauce;tomato puree|1.3|250|425|sauce;marinara|2.2|250|680|sauce;marinara sauce|2.2|250|680|sauce;pasta sauce|2.2|250|680|sauce;salsa|2.6|259|450|sauce;enchilada sauce|2.4|250|283|sauce;green chile|3.6|139|113|veg;ketchup|2|240|17|sauce
chicken broth|.9|240|411|broth;chicken stock|1|240|411|broth;beef broth|1|240|411|broth;beef stock|1|240|411|broth;vegetable broth|1|240|411|broth;broth|.9|240|411|broth;stock|1|240|411|broth;bouillon|8|200|4|salt;bouillon cube|8|200|4|salt;soy sauce|2.6|255|16|salty;tamari|5|255|16|salty;fish sauce|5|288|18|salty;oyster sauce|4|288|18|salty;hoisin sauce|4.5|280|16|salty;teriyaki sauce|3.6|288|16|salty;worcestershire sauce|4|272|17|salty;hot sauce|4|240|5|salty;sriracha|4|270|6|salty;barbecue sauce|2.2|280|17|sauce;cream of chicken soup|2.2|248|298|broth;cream of mushroom soup|2.2|248|298|broth;onion soup mix|9|150|28|salt;ranch|3|245|15|oil;italian dressing|3|235|15|oil;alfredo sauce|3|250|425|cream
olive oil|7|216|14|oil;extra virgin olive oil|8|216|14|oil;vegetable oil|1.9|218|14|oil;canola oil|1.9|218|14|oil;avocado oil|8|218|14|oil;sesame oil|9|218|14|oil;coconut oil|6|218|14|oil;oil|2.5|218|14|oil;shortening|2.4|205|13|oil;mayonnaise|3|220|14|oil;mayo|3|220|14|oil;coconut milk|2.6|240|383|cream;cooking spray|10|200|1|oil;pesto|8|230|180|oil;tahini|7|240|15|nut
sugar*|.93|200|4|sugar;granulated sugar*|.93|200|4|sugar;brown sugar|1.2|213|4|sugar;powdered sugar|1.3|120|8|sugar;honey|5|340|21|sugar;maple syrup|9|315|20|sugar;corn syrup|2.5|328|20|sugar;jam|3|320|20|sugar;sweetened condensed milk|2.9|306|397|sugar;evaporated milk|2|252|354|dairy;chocolate chip|4.5|170|170|sweet;chocolate|7|170|28|sweet;cocoa powder|7|85|5|spice;cocoa|7|85|5|spice;marshmallow|3|50|7|sugar;caramel|4.5|320|10|sugar
almond|7|143|1|nut;walnut|7|117|4|nut;pecan|9.5|109|2|nut;cashew|9|137|2|nut;peanut|3.2|146|1|nut;peanut butter|2.6|258|16|nut;pine nut|28|135|1|nut;pistachio|11|123|1|nut;sesame seed|7|144|3|nut;nut|7|130|2|nut;coconut flake|5|85|85|nut;coconut|5|85|85|nut
salt|.7|290|1|salt;kosher salt|1.2|240|1|salt;sea salt|2|270|1|salt;garlic salt|6|290|1|salt;seasoned salt|6|250|1|salt;taco seasoning|12|130|28|salt;ranch seasoning|14|130|28|salt;baking powder|4|220|4|spice;baking soda|1.2|230|5|spice;vanilla extract|60|208|4|spice;vanilla|60|208|4|spice;almond extract|50|208|4|spice;cornstarch|1.8|128|8|spice;yeast|12|150|7|spice;gelatin|18|150|7|spice;vinegar|1.2|238|15|spice;balsamic vinegar|5|255|16|spice;red wine vinegar|3|238|15|spice;rice vinegar|3.2|238|15|spice;apple cider vinegar|2|238|15|spice;mustard|2.4|250|5|spice;dijon mustard|4.5|250|5|spice;wine|6.3|236|148|spice;white wine|6.3|236|148|spice;red wine|6.3|236|148|spice;beer*|1.89|236|355|spice;coffee*|9.33|85|5|spice;water|0|237|1|spice;ice|0|140|30|spice`;
const FOODS = new Map();
for (const e of TABLE.trim().split(/[;\n]/)) { const [n, p, cup, each, kind] = e.split('|'); FOODS.set(keyOf(n.replace('*', '')), { price: +p / 453.592, cup: +cup, each: +each, kind }); }
const SPICY = /\b(powder|seasoning|ground|dried|spice|pepper flakes?|paprika|cumin|oregano|cinnamon|nutmeg|clove|allspice|cardamom|coriander|turmeric|cayenne|black pepper|white pepper|bay lea(f|ves)|chili flakes?|italian herbs?|garam masala|curry|extract|zest)\b/i;
const SPICE = { price: 14 / 453.592, cup: 110, each: 1, kind: 'spice' };

export function lookup(name) {
  name = plain(name); const raw = name.toLowerCase(), words = keyOf(name).split(' ').map(w => keyOf(w));
  for (let len = Math.min(5, words.length); len > 0; len--) for (let i = words.length - len; i >= 0; i--) {
    const hit = FOODS.get(words.slice(i, i + len).join(' ')); if (!hit) continue;
    // "Garlic powder" and "black pepper" are spices, not garlic and bell peppers.
    if (len < words.length && SPICY.test(raw) && !/ground (beef|pork|turkey|chicken|chuck|sausage|lamb)/.test(raw) && !['salt', 'lean', 'red', 'fish', 'cheese'].includes(hit.kind)) return SPICE;
    return hit;
  }
  return SPICY.test(raw) ? SPICE : null;
}
const GRAMS = { g: 1, kg: 1000, oz: 28.35, lb: 453.6 }, CUPS = { tsp: 1 / 48, tbsp: 1 / 16, 'fl oz': 1 / 8, cup: 1, pint: 2, quart: 4, gallon: 16, ml: 1 / 236.6, l: 4.227 };
function grams({ q, u }, f) {
  if (GRAMS[u]) return q * GRAMS[u]; if (CUPS[u]) return q * CUPS[u] * f.cup;
  const pack = Math.max(f.each, 0), by = { can: f.each > 100 ? f.each : 411, jar: f.each > 150 ? f.each : 450, package: Math.max(pack, 280), bag: Math.max(pack, 280), box: Math.max(pack, 400), bottle: Math.max(pack, 450), container: Math.max(pack, 280), loaf: 560, stick: f.kind === 'butter' ? 113 : f.each, dozen: 12 * f.each, slice: ['cheese', 'proc', 'bread'].includes(f.kind) ? f.each : 20, bunch: f.kind === 'fruit' ? 700 : Math.max(f.each, 80), head: f.each < 20 ? 50 : Math.max(f.each, 300), sprig: 1, pinch: .4, dash: .6, handful: 30, clove: 5 };
  return q * (by[u] ?? f.each);
}

// per gram: saturated fat g, sodium mg, added sugar g, fiber g, protein g, counts as fruit or vegetable
const KIND = { veg: [0, .3, 0, .024, .013, 1], fruit: [0, 0, 0, .02, .006, 1], starch: [0, .05, 0, .02, .02, 0], legume: [.003, 2.2, 0, .06, .075, .5], whole: [.01, .05, 0, .09, .12, 0], refined: [.003, .05, 0, .028, .11, 0], bread: [.012, 4.8, .04, .025, .09, 0], lean: [.012, .6, 0, 0, .21, 0], fish: [.015, .8, 0, 0, .2, 0], red: [.07, .7, 0, 0, .19, 0], proc: [.12, 10, .01, 0, .16, 0], cheese: [.18, 7, 0, 0, .23, 0], cream: [.19, .5, 0, 0, .025, 0], butter: [.5, 6, 0, 0, 0, 0], dairy: [.015, .45, 0, 0, .04, 0], egg: [.031, 1.4, 0, 0, .125, 0], oil: [.12, .6, 0, 0, 0, 0], sugar: [0, .1, .95, 0, 0, 0], sweet: [.16, .3, .5, .05, .05, 0], salty: [.005, 32, .04, 0, .03, 0], broth: [.002, 3.4, 0, 0, .008, 0], sauce: [.002, 4.3, .04, .015, .014, .6], nut: [.06, .5, 0, .09, .2, 0], salt: [0, 385, 0, 0, 0, 0], spice: [0, .2, 0, 0, 0, 0] };
const DV = { sat: 20, sodium: 2300, sugar: 50, fiber: 28 }; // FDA daily values; 20% or more in one serving counts as high
const ramp = (v, lo, hi) => Math.min(1, Math.max(0, (v - lo) / (hi - lo)));

// own: Map of key -> { price, q, u } from prices saved in the app
export function valueOf(recipe, own = new Map()) {
  const servings = recipe.servings || 4, lines = [], sum = [0, 0, 0, 0, 0, 0]; let cost = 0, known = 0, counted = 0;
  for (const raw of recipe.ingredients) {
    if (/:\s*$/.test(raw)) continue; const p = parseIngredient(raw), key = keyOf(p.name); if (!key || key === 'water') continue;
    const f = lookup(p.name), words = key.split(' '); let mine = null;
    for (let n = words.length; n > 0 && !mine; n--) for (let i = words.length - n; i >= 0 && !mine; i--) mine = own.get(words.slice(i, i + n).join(' '));
    const base = f || { price: 3.5 / 453.592, cup: 150, each: 100, kind: null }, g = p.q == null ? 0 : grams(p, base), per = mine ? mine.price / Math.max(.01, grams(mine, base)) : base.price, c = g * per;
    const minor = ['spice', 'salt'].includes(base.kind); if (!minor) { counted++; if ((f || mine) && p.q != null) known++; }
    cost += c; if (f && KIND[f.kind]) KIND[f.kind].forEach((x, i) => { sum[i] += x * g / servings; });
    lines.push({ name: titleCase(p.name), key, text: raw, cost: Math.round(c * 100) / 100, yours: !!mine, known: !!(f || mine) && (p.q != null || minor) });
  }
  if (!lines.length) return null;
  let [sat, sodium, sugar, fiber, protein, plants] = sum; const n = recipe.nutrition || {}, site = Object.keys(n).length >= 3;
  if (site) { sat = n.sat ?? sat; sodium = n.sodium ?? sodium; fiber = n.fiber ?? fiber; protein = n.protein ?? protein; if (n.sugar != null) sugar = Math.min(sugar, n.sugar); }
  const score = Math.round(52 + 24 * ramp(plants, 20, 200) + 13 * ramp(fiber / DV.fiber, .05, .3) + 11 * ramp(protein, 8, 28) - 24 * ramp(sat / DV.sat, .12, .6) - 18 * ramp(sodium / DV.sodium, .2, .65) - 26 * ramp(sugar / DV.sugar, .08, .5));
  const good = [plants >= 130 && 'plenty of vegetables or fruit', fiber / DV.fiber >= .2 && 'high in fiber', protein >= 22 && 'good protein'].filter(Boolean), bad = [sugar / DV.sugar >= .2 && 'high in added sugar', sat / DV.sat >= .3 && 'high in saturated fat', sodium / DV.sodium >= .33 && 'high in salt'].filter(Boolean);
  const enough = counted ? known / counted : 0;
  return { cost: Math.round(cost * 100) / 100, per: Math.round(cost / servings * 100) / 100, servings, guessed_servings: !recipe.servings, rough: enough < .7, lines, health: enough < .5 && !site ? null : { score, label: score >= 64 ? 'Healthy' : score >= 46 ? 'Balanced' : 'Rich', good, bad, site } };
}
export function cleanNutrition(n) {
  const out = {}; if (!n || typeof n !== 'object') return out;
  for (const [k, from, mg, max] of [['sat', 'saturatedFatContent', 0, 200], ['sodium', 'sodiumContent', 1, 20000], ['sugar', 'sugarContent', 0, 500], ['fiber', 'fiberContent', 0, 200], ['protein', 'proteinContent', 0, 400]]) {
    const v = n[k] ?? n[from]; if (v == null || v === '') continue; const m = /(\d+(?:\.\d+)?)\s*(mg|milligrams?|g|grams?)?/i.exec(String(v).replace(/,/g, '')); if (!m) continue;
    let x = +m[1]; const unit = (m[2] || (mg ? 'mg' : 'g')).toLowerCase(); if (mg && /^g/.test(unit)) x *= 1000; if (!mg && /^m/.test(unit)) x /= 1000; if (x <= max) out[k] = Math.round(x * 10) / 10;
  }
  return out;
}
