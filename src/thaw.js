// Works out which planned meals need chicken or ground beef from the freezer.
const CUT = /\b(breasts?|thighs?|drumsticks?|legs?|wings?|tenders?|tenderloins?|cutlets?|whole|ground|boneless|skinless|bone-in|pieces?|cubed|diced)\b/;
const NOT_RAW = /\b(rotisserie|canned|cans?|leftover|pre-?cooked|deli|nuggets?|patties)\b/;
const FLAVOR = /\b(broth|stock|bouillon|base|consomm[eé]|soup|gravy|seasoning|flavou?r(ed|ing)?|granules|powder|sausages?|bacon)\b/;
const BEEF = /\b(ground (beef|chuck|round|sirloin)|minced beef|beef mince|hamburger meat|(lean|extra-lean) ground)\b/;
export function meats(ingredients, title = '') {
  const out = new Set(), lines = (ingredients || []).map(l => String(l).toLowerCase()).filter(l => !/:\s*$/.test(l));
  for (const l of lines) {
    if (BEEF.test(l) && !/turkey|pork|chicken|plant|vegan/.test(l)) out.add('ground beef');
    if (/\bchicken\b/.test(l) && !NOT_RAW.test(l) && (!FLAVOR.test(l) || CUT.test(l.replace(/\bwhole\b/, '')))) out.add('chicken');
  }
  if (lines.length) return [...out];
  // No ingredients to go on, only a name someone typed.
  const t = String(title).toLowerCase(); if (/leftover|frozen|eat(ing)? out|take-?out|restaurant|broth|veggie|vegan|plant|turkey|nugget/.test(t)) return [];
  if (/\bchicken\b|\bwings\b/.test(t)) out.add('chicken');
  if (/ground beef|\b(ham|cheese)?burgers?\b|\bmeatloaf\b/.test(t) && !/chicken/.test(t)) out.add('ground beef');
  return [...out];
}
