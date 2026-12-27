// Splits a recipe line into the amount and the ingredient, for the two boxes on the recipe form, and joins them again.
{
  const N = '(?:\\d+\\s+\\d+\\s*\\/\\s*\\d+|\\d+\\s*\\/\\s*\\d+|\\d*\\s?[½⅓⅔¼¾⅛⅜⅝⅞]|\\d+(?:\\.\\d+)?|\\.\\d+)';
  const U = '(?:cups?|c|tbsps?|tablespoons?|tbs|tsps?|teaspoons?|lbs?|pounds?|oz|ounces?|fl oz|fluid ounces?|g|grams?|kg|ml|l|liters?|quarts?|qts?|pints?|gallons?|cans?|jars?|packages?|pkgs?|packs?|packets?|bags?|box(?:es)?|bottles?|containers?|cartons?|cloves?|sticks?|slices?|bunch(?:es)?|heads?|pinch(?:es)?|dash(?:es)?|handfuls?|sprigs?|stalks?|splash(?:es)?)\\b\\.?';
  const AMOUNT = new RegExp(`^((?:about\\s+)?${N}(?:\\s*(?:-|–|to|or)\\s*${N})?(?:\\s*\\([^)]*\\))?(?:\\s*(?:heaping|scant|large|small)(?=\\s+${U}\\s))?(?:\\s*(?:\\d+(?:\\.\\d+)?[-\\s](?:oz|ounce|lb|g)\\.?\\s+)?${U}(?=\\s))?|an?\\s+(?:pinch|dash|handful|splash|bunch)(?=\\s))\\s+(?!%)(\\S.*)$`, 'i');
  const NEEDED = /^(.*\S)\s*(?:,\s*|\s)as needed\s*$/i;
  globalThis.splitIng = line => {
    const s = String(line ?? '').replace(/\s+/g, ' ').trim(), m = s.match(AMOUNT);
    if (m) return [m[1], m[2].replace(/^of /i, '')];
    const n = s.match(NEEDED); return n ? ['As needed', n[1].replace(/,$/, '')] : ['', s];
  };
  globalThis.joinIng = (amount, name) => {
    const a = String(amount ?? '').replace(/\s+/g, ' ').trim(), n = String(name ?? '').replace(/\s+/g, ' ').trim();
    if (!n) return ''; if (/^as needed$/i.test(a)) return NEEDED.test(n) ? n : `${n}, as needed`; return a ? `${a} ${n}` : n;
  };
  // Tapping a unit keeps the number and swaps the word after it: "2 tsp" becomes "2 cups".
  globalThis.withUnit = (amount, unit) => {
    const num = String(amount ?? '').trim().match(new RegExp(`^${N}(?:\\s*(?:-|–|to)\\s*${N})?`)), a = num ? num[0] : '1', many = !/^(1|[½⅓⅔¼¾⅛⅜⅝⅞]|0?\.\d+|\d+\s*\/\s*\d+)$/.test(a);
    return `${a} ${many && ['cup', 'can', 'clove'].includes(unit) ? unit + 's' : unit}`;
  };
}
