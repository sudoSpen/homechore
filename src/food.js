// Ingredient parsing, adding amounts together, and sorting into store sections.
export const SECTIONS = ['Produce', 'Meat & seafood', 'Dairy & eggs', 'Bakery', 'Pantry', 'Spices & baking', 'Frozen', 'Snacks', 'Drinks', 'Household', 'Personal care', 'Other'];

const FR = { '½': .5, '⅓': 1 / 3, '⅔': 2 / 3, '¼': .25, '¾': .75, '⅛': .125, '⅜': .375, '⅝': .625, '⅞': .875, '⅕': .2, '⅖': .4, '⅗': .6, '⅘': .8, '⅙': 1 / 6, '⅚': 5 / 6 };
const UNITS = {
  tsp: ['tsp', 'tsps', 'teaspoon', 'teaspoons'], tbsp: ['tbsp', 'tbsps', 'tbs', 'tablespoon', 'tablespoons'],
  cup: ['cup', 'cups', 'c'], 'fl oz': ['fl oz', 'fluid ounce', 'fluid ounces'], pint: ['pint', 'pints', 'pt'], quart: ['quart', 'quarts', 'qt'], gallon: ['gallon', 'gallons', 'gal'],
  ml: ['ml', 'milliliter', 'milliliters', 'millilitre', 'millilitres'], l: ['l', 'liter', 'liters', 'litre', 'litres'],
  g: ['g', 'gram', 'grams'], kg: ['kg', 'kilogram', 'kilograms'], oz: ['oz', 'ounce', 'ounces'], lb: ['lb', 'lbs', 'pound', 'pounds'],
  clove: ['clove', 'cloves'], can: ['can', 'cans'], jar: ['jar', 'jars'], package: ['package', 'packages', 'pkg', 'pkgs', 'packet', 'packets', 'pack', 'packs'],
  bag: ['bag', 'bags'], box: ['box', 'boxes'], bottle: ['bottle', 'bottles'], bunch: ['bunch', 'bunches'], head: ['head', 'heads'], stalk: ['stalk', 'stalks'], stick: ['stick', 'sticks'],
  slice: ['slice', 'slices'], sprig: ['sprig', 'sprigs'], pinch: ['pinch', 'pinches'], dash: ['dash', 'dashes'], loaf: ['loaf', 'loaves'], dozen: ['dozen'], container: ['container', 'containers'], handful: ['handful', 'handfuls']
};
const UNIT_OF = Object.fromEntries(Object.entries(UNITS).flatMap(([u, names]) => names.map(n => [n, u])));
const UNIT_RE = new RegExp('^(' + Object.keys(UNIT_OF).sort((a, b) => b.length - a.length).join('|') + ')\\b\\.?\\s*(?:of\\s+)?', 'i');
const DIM = { tsp: ['v', 1], tbsp: ['v', 3], 'fl oz': ['v', 6], cup: ['v', 48], pint: ['v', 96], quart: ['v', 192], gallon: ['v', 768], ml: ['v', .202884], l: ['v', 202.884], g: ['w', 1], kg: ['w', 1000], oz: ['w', 28.3495], lb: ['w', 453.592] };

const NUM = '(?:\\d+\\s+\\d+\\s*\\/\\s*\\d+|\\d+\\s*\\/\\s*\\d+|\\d+(?:\\.\\d+)?|\\.\\d+)';
const toNum = s => s.trim().split(/\s+(?=\d+\s*\/)/).reduce((t, p) => { const [a, b] = p.split('/'); return t + (b ? a / b : +a); }, 0);

// Words that describe an ingredient, dropped so "large eggs" and "eggs" are one line on the list. Some are part of a
// name instead: hot dogs, hot sauce, cold cuts, cubed steak. "Hot" only describes things that get heated.
const PREP = 'finely|coarsely|roughly|thinly|thickly|freshly|lightly|well|chopped|diced|minced(?! beef| meat)|sliced|grated|shredded(?! wheat)|peeled|crushed(?! red pepper| chil| ice)|cubed(?! steak)|melted|softened|beaten|divided|drained|rinsed|packed|heaping|scant|halved|quartered|trimmed|cooked|uncooked|toasted|sifted|juiced|zested|cored|seeded|deveined|pitted|torn|mashed|warm|cold(?! brew| cut| smoked)|hot(?= (?:\\w+ ){0,2}(?:water|milk|cream|coffee|espresso|tea|broth|stock|oil|butter|rice|pasta|noodles|spaghetti|mashed potatoes)\\b| cooked| steamed)|chilled|room temperature|large|medium|small(?! curd)|extra-large|extra large|jumbo(?! shells)|fresh|ripe|boneless|skinless|bone-in|skin-on';
const LEAD_PREP = new RegExp('^(?:(?:' + PREP + ')\\b[\\s,]*(?:and\\s+)?)+', 'i');

// "walnuts (optional)", "cilantro, optional", "Optional: sour cream"
export const isOptional = line => /\([^)]*\boptional\b[^)]*\)|[,;–—-]\s*optional\b|\boptional\s*[.*]*$|^\W*optional\b/i.test(String(line || ''));
export function parseIngredient(raw) {
  const optional = isOptional(raw); raw = String(raw || '').replace(/^(\W*)optional\b[\s:,–—-]*(?=\S)/i, '$1');
  let s = String(raw || '').replace(/[\u00a0\s]+/g, ' ').replace(/⁄/g, '/').trim();
  s = s.replace(/(\d)?\s*([½⅓⅔¼¾⅛⅜⅝⅞⅕⅖⅗⅘⅙⅚])/g, (_, d, f) => {
    const v = (d ? +d : 0) + FR[f]; return String(Math.round(v * 1000) / 1000) + ' ';
  }).replace(/^[-•*▢☐]\s*/, '').trim();
  let q = null, u = '';
  const m = s.match(new RegExp('^(?:about|approximately|approx\\.?)?\\s*(' + NUM + ')(?:\\s*(?:-|–|to|or)\\s*(' + NUM + '))?\\s*[x×]?\\s*', 'i'));
  if (m && !/^\d+%/.test(s)) {
    q = toNum(m[2] || m[1]); s = s.slice(m[0].length); // buy enough for the top of a range
    s = s.replace(/^\([^)]*\)\s*/, '');                 // "1 (14 oz) can"
    s = s.replace(/^\d+(?:\.\d+)?[-\s](?:oz|ounce|g|lb|pound|inch)\.?\s+(?=(?:can|jar|package|pkg|bag|box|bottle|container)s?\b)/i, '');
  } else if (/^(a|an)\s+(pinch|dash|handful|bunch|can|clove|splash)\b/i.test(s)) { q = 1; s = s.replace(/^an?\s+/i, ''); }
  if (q !== null) {
    let um = s.replace(LEAD_PREP, '').match(UNIT_RE);
    const base = um && !UNIT_RE.test(s) ? s.replace(LEAD_PREP, '') : s;
    um = base.match(UNIT_RE);
    if (um && base.length > um[0].length) { u = UNIT_OF[um[1].toLowerCase()]; s = base.slice(um[0].length); }
  }
  if (q === null) s = s.replace(/^(?:a few|a little|a couple(?: of)?|some)\s+(?=\S)/i, '');
  let name = s.replace(/\([^)]*\)/g, ' ').replace(/\s*[,;–—]\s.*$/, '').replace(/,.*$/, '')
    .replace(/\s+(?:to taste|for (?:serving|garnish|frying|greasing|dusting|the pan).*|as needed|plus more.*|or more.*|optional)\s*$/i, '')
    .replace(/^\+\s*/, '').replace(/\s+[-–—]\s*$/, '').replace(/\s+/g, ' ').trim();
  if (!['can', 'jar'].includes(u)) name = name.replace(LEAD_PREP, '') || name; // "diced tomatoes" in a can is its own product
  name = name.replace(/\s+(?:chopped|diced|minced|sliced|grated|shredded|melted|softened)$/i, '').trim() || String(raw).trim();
  return { q, u, name: name.slice(0, 120), ...(optional ? { optional } : {}) };
}

// Accents and the usual misspelling of turmeric, so a name finds its store section and product however it was typed.
export const plain = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\btumeric\b/gi, 'turmeric');

export function keyOf(name) {
  return String(name).toLowerCase().replace(/[^a-z0-9&% ]+/g, ' ').replace(/\s+/g, ' ').trim().split(' ').map((w, i, a) => {
    if (i < a.length - 1 || w.length < 4) return w;
    if (/(ss|us|is|hummus)$/.test(w)) return w;
    if (/ies$/.test(w)) return w.slice(0, -3) + (w === 'cookies' || w === 'brownies' || w === 'smoothies' ? 'ie' : 'y');
    if (/(tomato|potato)es$/.test(w) || /(ch|sh|x|ss)es$/.test(w)) return w.slice(0, -2);
    if (/leaves$/.test(w)) return 'leaf';
    return w.replace(/s$/, '');
  }).join(' ');
}

const round = n => Math.round(n * 1000) / 1000;
export function addAmounts(a, b) {
  const out = a.map(x => ({ ...x }));
  for (const x of b) {
    if (x.q == null) continue;
    const same = out.find(y => y.u === x.u);
    if (same) { same.q = round(same.q + x.q); continue; }
    const like = DIM[x.u] && out.find(y => DIM[y.u]?.[0] === DIM[x.u][0]);
    if (like) {
      const total = like.q * DIM[like.u][1] + x.q * DIM[x.u][1];
      const u = DIM[like.u][1] >= DIM[x.u][1] ? like.u : x.u;
      like.q = round(total / DIM[u][1]); like.u = u;
    } else out.push({ q: round(x.q), u: x.u });
  }
  return out;
}

const PLURAL = new Set(['cup', 'pint', 'quart', 'gallon', 'clove', 'can', 'jar', 'package', 'bag', 'bottle', 'head', 'stalk', 'stick', 'slice', 'sprig', 'container', 'handful']);
export function fmtQty(q) {
  const whole = Math.floor(q + .02), f = q - whole;
  const near = [[0, ''], [.125, '⅛'], [.25, '¼'], [1 / 3, '⅓'], [.375, '⅜'], [.5, '½'], [.625, '⅝'], [2 / 3, '⅔'], [.75, '¾'], [.875, '⅞']].find(([v]) => Math.abs(v - f) < .025);
  if (!near) return String(Math.round(q * 10) / 10 || Math.round(q * 100) / 100);
  return (whole || !near[1] ? whole : '') + near[1];
}
export const fmtAmounts = a => (a || []).map(({ q, u }) => {
  const plural = q > 1 + .02 ? (PLURAL.has(u) ? u + 's' : { box: 'boxes', bunch: 'bunches', loaf: 'loaves', pinch: 'pinches', dash: 'dashes' }[u]) : null;
  return (fmtQty(q) + ' ' + (plural || u)).trim();
}).join(' + ');
export function parseAmounts(text) {
  return String(text || '').split('+').map(t => t.trim()).filter(Boolean).reduce((all, t) => {
    const p = parseIngredient(t + ' x'); return p.q == null ? all : addAmounts(all, [{ q: p.q, u: p.u }]);
  }, []);
}

// Longest matching phrase wins, so "chicken broth" is Pantry and "chicken" is Meat.
const WORDS = {
  Produce: 'apple,avocado,banana,basil,bean sprout,beet,bell pepper,berry,blueberry,bok choy,broccoli,brussels sprout,cabbage,carrot,cauliflower,celery,cherry tomato,chive,cilantro,clementine,corn on the cob,cucumber,dill,eggplant,fruit,garlic,ginger,grape,grapefruit,green bean,green onion,herb,jalapeno,jalapeño,kale,kiwi,leek,lemon,lemon juice,lettuce,lime,lime juice,mango,melon,mint,mushroom,onion,orange,parsley,peach,pear,pepper flakes fresh,pineapple,plum,poblano,potato,pumpkin,radish,raspberry,romaine,rosemary,salad,salad mix,scallion,serrano,shallot,spinach,squash,strawberry,sweet potato,thyme,tomato,watermelon,yam,zucchini,asparagus,arugula,red pepper,green pepper,yellow pepper,snap pea,snow pea,fennel,edamame,tofu',
  'Meat & seafood': 'bacon,beef,brisket,chicken,chicken breast,chicken thigh,chorizo,cod,crab,ground beef,ground turkey,ham,hot dog,lamb,meat,meatball,pancetta,pepperoni,pork,prosciutto,ribs,roast,salami,salmon,sausage,scallop,shrimp,sirloin,steak,tilapia,turkey,tuna steak,fish,bratwurst,deli meat,halibut,trout',
  'Dairy & eggs': 'butter,buttermilk,cheddar,cheese,cottage cheese,cream,cream cheese,creamer,egg,egg white,egg yolk,feta,ghee,gouda,half and half,half & half,heavy cream,milk,monterey jack,mozzarella,parmesan,pecorino,provolone,ricotta,sour cream,swiss,whipping cream,yogurt,margarine,gruyere,parmigiano reggiano,biscuit dough,crescent roll',
  Bakery: 'bagel,baguette,bread,bun,hot dog bun,ciabatta,croissant,english muffin,muffin,naan,pita,roll,sandwich bread,sourdough,tortilla,cake,donut,dinner roll',
  Pantry: 'alfredo sauce,barbecue sauce,bbq sauce,bean,black bean,bouillon,bread crumb,breadcrumb,broth,beef broth,chicken broth,chicken stock,beef stock,vegetable broth,vegetable stock,canned tomato,cereal,chickpea,coconut milk,couscous,crushed tomato,diced tomato,diced green chile,egg noodle,enchilada sauce,fish sauce,garbanzo,granola,gravy,hoisin sauce,honey,hot sauce,jam,jelly,ketchup,kidney bean,lentil,macaroni,maple syrup,marinara,mayo,mayonnaise,mustard,noodle,oat,oatmeal,oil,olive,olive oil,orzo,oyster sauce,panko,pasta,pasta sauce,peanut butter,penne,pesto,pickle,pinto bean,quinoa,ramen,ranch,refried bean,rice,rice vinegar,salad dressing,salsa,sesame oil,soup,cream of chicken soup,cream of mushroom soup,soy sauce,spaghetti,sriracha,stock,sun-dried tomato,syrup,taco shell,tahini,teriyaki sauce,tomato paste,tomato sauce,tomato puree,tuna,vegetable oil,canola oil,vinegar,worcestershire sauce,lasagna noodle,green chile,artichoke heart,coconut aminos,wine vinegar',
  'Spices & baking': 'allspice,crushed red pepper,crushed red pepper flake,almond extract,baking powder,baking soda,bay leaf,black pepper,brown sugar,cayenne,cayenne pepper,chili powder,chocolate chip,cinnamon,clove ground,cocoa,cocoa powder,coriander,cornmeal,cornstarch,cumin,curry powder,dried basil,dried oregano,dried parsley,dried thyme,dry mustard,evaporated milk,flour,food coloring,frosting,garam masala,garlic powder,garlic salt,ground cinnamon,ground ginger,gelatin,italian seasoning,kosher salt,lemon pepper,nutmeg,onion powder,oregano,paprika,pepper,powdered sugar,pudding mix,red pepper flake,sage,salt,sea salt,seasoning,sesame seed,shortening,sprinkle,sugar,sweetened condensed milk,taco seasoning,turmeric,vanilla,vanilla extract,yeast,cake mix,brownie mix,dried dill,italian herb,cooking spray,walnut,pecan,almond flour,coconut flake',
  Frozen: 'frozen,frozen pea,frozen corn,frozen pizza,ice cream,popsicle,frozen vegetable,frozen fruit,frozen berry,tater tot,hash brown,puff pastry,french fry,waffle,pea,corn',
  Snacks: 'almond,candy,cashew,chip,chocolate,cookie,cracker,fruit snack,granola bar,nut,peanut,popcorn,pretzel,raisin,tortilla chip,trail mix,marshmallow,graham cracker,goldfish,protein bar,dried cranberry',
  Drinks: 'apple juice,coffee,drink,gatorade,juice,lemonade,orange juice,seltzer,soda,sparkling water,tea,water bottle,bottled water,hot chocolate,cider,root beer',
  Household: 'aluminum foil,battery,bleach,cat litter,cat food,dog food,cleaner,dish soap,dishwasher detergent,dishwasher pod,dryer sheet,fabric softener,foil,garbage bag,laundry detergent,light bulb,napkin,paper plate,paper towel,parchment paper,plastic wrap,sponge,toilet paper,trash bag,wipe,ziploc bag,ziploc,wax paper,candle',
  'Personal care': 'band-aid,body wash,conditioner,contact solution,cotton ball,deodorant,diaper,floss,hand soap,lotion,medicine,mouthwash,razor,shampoo,shaving cream,soap,sunscreen,tampon,tissue,toothbrush,toothpaste,vitamin,ibuprofen,baby wipe'
};
const LOOKUP = new Map();
for (const [sec, list] of Object.entries(WORDS)) for (const w of list.split(',')) LOOKUP.set(keyOf(w), sec);
export function sectionFor(name) {
  name = plain(name); const raw = name.toLowerCase();
  if (/\bfrozen\b/.test(raw)) return 'Frozen';
  const w = keyOf(name).split(' ').map((x, i, a) => i < a.length - 1 ? keyOf(x) : x);
  for (let len = Math.min(5, w.length); len > 0; len--)
    for (let i = w.length - len; i >= 0; i--) { const hit = LOOKUP.get(w.slice(i, i + len).join(' ')); if (hit) return hit; }
  if (/\b(ground|dried|powder|seasoning)\b/.test(raw)) return 'Spices & baking';
  return 'Other';
}
