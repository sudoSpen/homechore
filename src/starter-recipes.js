// The household's own notes list, loaded once so there is something to plan with. [name, tags, link]
export default [
  ['Cookies', ['dessert'], 'https://joyfoodsunshine.com/the-most-amazing-chocolate-chip-cookies/#wprm-recipe-container-8678'],
  ['Mashed Potatoes', ['side'], 'https://www.spendwithpennies.com/how-to-make-mashed-potatoes/#wprm-recipe-container-122497'],
  ['Hot Cross Buns', ['bread'], 'https://sallysbakingaddiction.com/hot-cross-buns/#tasty-recipes-69444'],
  ['Biscuit Chicken Pot Pie', ['meal'], 'https://thecozycook.com/chicken-pot-pie-with-biscuits/#wprm-recipe-container-37785'],
  ['Tuscany Chicken', ['main'], 'https://realsimplegood.com/creamy-tuscan-chicken/'],
  ['Stir Fry', ['meal'], 'https://www.eatingonadime.com/chicken-peppers-stir-fry-recipe/#wprm-recipe-container-22255'],
  ['Berry Chantilly Cake', ['dessert'], 'https://www.thepioneerwoman.com/food-cooking/recipes/a64447551/berry-chantilly-cake-recipe/'],
  ['Pasta Salad', ['side', 'salad'], 'https://www.countryliving.com/food-drinks/a36343569/italian-pasta-salad-recipe/'],
  ['Greek Salad', ['side', 'salad'], 'https://www.loveandlemons.com/greek-salad/#wprm-recipe-container-43127'],
  ['Herb Crusted Salmon', ['main'], 'https://littleferrarokitchen.com/herb-and-citrus-roasted-salmon/#wprm-recipe-container-7689'],
  ['Moroccan Chicken', ['meal'], 'https://www.ambitiouskitchen.com/sheet-pan-moroccan-chicken/'],
  ['Artichoke Dip', ['appetizer'], 'https://www.cookingclassy.com/spinach-artichoke-dip/'],
  ['Chili', ['meal', 'soup'], 'https://www.spendwithpennies.com/the-best-chili-recipe/'],
  ['Gnocchi Soup', ['meal', 'soup'], 'https://www.saltandlavender.com/creamy-italian-sausage-gnocchi-soup/'],
  ['Parmesan Steak Sauce', ['main'], 'https://www.delish.com/cooking/nutrition/a30212536/keto-pork-chops-recipe/'],
  ['Greek Chicken', ['meal'], 'https://downshiftology.com/recipes/greek-sheet-pan-chicken/'],
  ['Roast (Lemons & Zest)', ['meal'], 'https://lemonsandzest.com/perfect-pot-roast-slow-cooker/#wprm-recipe-container-22382'],
  ['Roast (Cooking Classy)', ['meal'], 'https://www.cookingclassy.com/slow-cooker-pot-roast/#recipe'],
  ['Brie Bites', ['appetizer'], 'https://www.wellplated.com/brie-bites/#wprm-recipe-container-44657'],
  ['Crispy Sesame Chicken', ['main'], 'https://www.delish.com/cooking/recipe-ideas/a53445/shortcut-sesame-chicken-recipe/'],
  ['Coconut Rice', ['side'], 'https://www.recipetineats.com/fluffy-coconut-rice/#h-what-to-serve-with-coconut-rice']
];

// Snacks are mostly things you buy, so most are just a name. A recipe works too.
export const SNACKS = [
  ...['Granola bars', 'Goldfish crackers', 'String cheese', 'Tortilla chips', 'Pretzels', 'Fruit snacks', 'Yogurt cups', 'Grapes', 'Bagged popcorn'].map(title => ({ title })),
  { title: 'Apple slices and peanut butter', servings: 2, total_min: 5, ingredients: ['2 apples', '4 tbsp peanut butter'], steps: ['Slice the apples and serve with peanut butter for dipping.'] }
];
// Version 1.5.0 started people off with these; they come out if nobody used them.
export const OLD_SNACKS = ['Trail mix', 'Stovetop popcorn', 'Hummus and veggies', 'Yogurt and berries', 'Cheese and crackers'];
