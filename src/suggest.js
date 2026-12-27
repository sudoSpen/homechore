import { diffDays, addDays } from './dates.js';

const median = a => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const jitter = str => { let h = 2166136261; for (const c of str) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return ((h >>> 0) % 1000) / 1000; };
export const money = n => '$' + n.toFixed(2);
const ago = n => n === 0 ? 'today' : n === 1 ? 'yesterday' : n < 14 ? `${n} days ago` : n < 60 ? `${Math.round(n / 7)} weeks ago` : `${Math.round(n / 30)} months ago`;
const every = n => n <= 10 ? `${Math.round(n)} days` : n < 60 ? `${Math.round(n / 7)} weeks` : `${Math.round(n / 30)} months`;

// recipes: [{id,title,favorite,meal}], had: Map id -> sorted past dates, planned: Map id -> upcoming dates
export function suggest({ recipes, had, planned, date, meal, today, minGap = 7, exclude = [], limit = 12, value = new Map(), costWeight = 0, healthWeight = 0 }) {
  const out = [], pers = recipes.map(r => value.get(r.id)).filter(v => v && !v.rough).map(v => v.per), typical = pers.length > 2 ? median(pers) : null;
  for (const r of recipes) {
    if (exclude.includes(r.id) || (meal !== 'snack' && r.meal !== 'any' && r.meal !== meal)) continue;
    if ((planned.get(r.id) || []).some(d => Math.abs(diffDays(d, date)) < minGap)) continue;
    const dates = [...new Set(had.get(r.id) || [])];
    const last = dates.at(-1);
    if (last && Math.abs(diffDays(date, last)) < minGap) continue;
    let score, reason;
    if (!last) { score = 1.05; reason = "You haven't had this yet"; }
    else {
      const since = diffDays(date, last), shown = ago(diffDays(today, last));
      if (dates.length >= 2) {
        const usual = Math.max(3, median(dates.slice(1).map((d, i) => diffDays(d, dates[i]))));
        // Overdue against its own rhythm matters most; regulars get a nudge.
        score = Math.min(since / usual, 2) + .2 * Math.log2(dates.length);
        reason = `You have this about every ${every(usual)}. Last had ${shown}`;
      } else { score = Math.min(since / 30, 1.6); reason = `Had once, ${shown}`; }
    }
    const v = value.get(r.id), more = [];
    if (costWeight && typical && v && !v.rough) {
      const less = (typical - v.per) / typical; score += Math.max(-1, Math.min(1, less)) * costWeight;
      if (less > .2) more.push(`Costs less than most, about ${money(v.per)} a serving`); else if (less < -.3) more.push(`Costs more than most, about ${money(v.per)} a serving`);
    }
    if (healthWeight && v?.health) {
      const h = v.health; score += Math.max(-1, Math.min(1, (h.score - 52) / 30)) * healthWeight;
      if (h.label === 'Healthy') more.push(h.good.length ? `Healthy: ${h.good.slice(0, 2).join(' and ')}` : 'A healthier pick'); else if (h.label === 'Rich' && h.bad.length) more.push(`On the rich side, ${h.bad.slice(0, 2).join(' and ')}`);
    }
    reason = [reason, ...more].join('. ');
    if (r.favorite) score += .35;
    score += jitter(r.id + date) * .3; // keep the list from being identical every day
    out.push({ recipe_id: r.id, title: r.title, reason, score: Math.round(score * 100) / 100 });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, limit);
}
export { addDays };
