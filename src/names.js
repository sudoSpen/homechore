// "peanut butter and jelly" becomes "Peanut Butter and Jelly". Letters someone capitalized on purpose (BBQ, McDonald's) stay.
const SMALL = new Set(['a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'from', 'in', 'nor', 'of', 'on', 'or', 'per', 'the', 'to', 'via', 'with', 'n']);
export const titleCase = s => String(s ?? '').replace(/[^\s\-/(]+/g, (w, at, all) => {
  const first = at === 0 || /[(:]\s*$/.test(all.slice(0, at)), low = w.toLowerCase();
  if (!first && SMALL.has(low) && (w === low || w === low[0].toUpperCase() + low.slice(1))) return low;
  return w.replace(/^(["'“‘]?)(\p{Ll})/u, (_, q, c) => q + c.toUpperCase());
});
