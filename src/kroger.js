// Prices from Kroger's public API, which covers Smith's and its other grocery chains. Each home connects its own free key.
import { keyOf, plain } from './food.js';
const BASE = process.env.KROGER_URL || 'https://api.kroger.com/v1';
export class KrogerError extends Error { constructor(m, kind) { super(m); this.kind = kind; } }

let token = null; // { for, value, until }
export const forget = () => { token = null; };
async function call(url, opts) {
  let r; try { r = await fetch(url, { ...opts, signal: AbortSignal.timeout(15000) }); } catch { throw new KrogerError('Couldn’t reach Kroger. HomeChore will try again later.', 'busy'); }
  if (r.status === 401 || r.status === 403) { token = null; throw new KrogerError('Kroger didn’t accept that ID and secret. Check that the app was registered for Production and includes the Products API.', 'auth'); }
  if (r.status === 429 || r.status >= 500) throw new KrogerError('Kroger is busy right now. HomeChore will try again later.', 'busy');
  const j = await r.json().catch(() => null); if (r.status === 400 && /token/.test(url)) throw new KrogerError('Kroger didn’t accept that ID and secret. Check that both were copied completely.', 'auth');
  if (r.status === 404) return { data: null }; if (!r.ok || !j) throw new KrogerError('Kroger sent back something HomeChore couldn’t read.', 'bad'); return j;
}
async function auth({ id, secret }) {
  if (token?.for === id + secret && token.until > Date.now()) return token.value;
  const j = await call(`${BASE}/connect/oauth2/token`, { method: 'POST', headers: { authorization: 'Basic ' + Buffer.from(`${id}:${secret}`).toString('base64'), 'content-type': 'application/x-www-form-urlencoded' }, body: 'grant_type=client_credentials&scope=product.compact' });
  if (!j.access_token) throw new KrogerError('Kroger didn’t accept that ID and secret.', 'auth');
  token = { for: id + secret, value: j.access_token, until: Date.now() + Math.max(60, (j.expires_in || 1800) - 120) * 1000 }; return token.value;
}
const get = async (key, path, q = {}) => call(`${BASE}${path}?${new URLSearchParams(q)}`, { headers: { accept: 'application/json', authorization: `Bearer ${await auth(key)}` } });

export async function locations(key, zip) {
  const j = await get(key, '/locations', { 'filter.zipCode.near': zip, 'filter.radiusInMiles': '25', 'filter.limit': '20' });
  return (j.data || []).filter(l => l.locationId && !/fuel|pharmacy only|\bdistribution\b/i.test(l.name || '')).map(l => ({ id: l.locationId, chain: l.chain || '', name: l.name || l.chain || 'Store', address: [l.address?.addressLine1, l.address?.city].filter(Boolean).join(', ') }));
}
const shape = p => {
  const i = (p.items || []).find(x => x.price?.regular) || p.items?.[0] || {}, regular = Number(i.price?.regular) || null, promo = Number(i.price?.promo) || null; // promo is 0 when there's no sale
  const a = p.aisleLocations?.[0], aisle = a && (a.description || (a.number ? `Aisle ${a.number}` : ''));
  return { id: String(p.productId || p.upc), name: String(p.description || ''), brand: p.brand || '', categories: p.categories || [], size: i.size || '', weight: /weight/i.test(i.soldBy || ''), price: regular, sale: promo && regular && promo < regular ? promo : null, aisle: aisle ? aisle.toLowerCase().replace(/\b[a-z]/, c => c.toUpperCase()) : '', here: i.fulfillment?.instore !== false };
};
const termOf = name => plain(name).toLowerCase().replace(/’/g, "'").replace(/\([^)]*\)/g, ' ').replace(/[^a-z0-9%&' ]+/g, ' ').trim().split(/\s+/).slice(0, 8).join(' ');
export async function search(key, loc, name) {
  const term = termOf(name); if (term.length < 3) return [];
  return ((await get(key, '/products', { 'filter.term': term, 'filter.locationId': loc, 'filter.limit': '50' })).data || []).map(shape).filter(p => p.price);
}
export const product = async (key, loc, id) => { const d = (await get(key, '/products/' + encodeURIComponent(id), { 'filter.locationId': loc })).data; return d ? shape(d) : null; };

const AISLE = { Produce: /produce/i, 'Meat & seafood': /meat|seafood|deli/i, 'Dairy & eggs': /dairy|egg|cheese/i, Bakery: /baker|bread/i, Frozen: /frozen/i, Pantry: /pantry|canned|packaged|pasta|condiment|sauce|international|breakfast|natural/i, 'Spices & baking': /baking|spice/i, Snacks: /snack|candy|cookie/i, Drinks: /beverage|drink|coffee|tea/i, Household: /clean|household|paper|laundry|kitchen/i, 'Personal care': /personal|beauty|health/i };
const words = s => plain(s).toLowerCase().replace(/[®™]/g, '').replace(/&/g, ' and ').split(/[^a-z0-9%]+/).filter(Boolean).map(w => keyOf(w));
// The search is loose ("milk" also finds milk chocolate), so the closest plain match wins, and the cheapest for its size when
// several are about as close. A spoonful of a spice takes the cheapest jar instead. null means nothing was close enough.
// "typos" also accepts a long word that is one letter off.
export function best(list, name, section, amounts = [], { typos = false, strict = false } = {}) {
  const want = words(name).filter(w => w !== 's'), scored = []; if (!want.length) return null;
  list.forEach((p, i) => {
    const has = words(p.name), brand = new Set(words(p.brand)), all = [...has, ...brand]; if (!p.price || !want.every((w, n) => found(w, n, want, all, typos))) return;
    if (strict && AISLE[section] && !AISLE[section].test(p.categories.join(' '))) return;
    const extra = has.filter(w => !want.includes(w) && !brand.has(w) && !/^\d|^(oz|lb|ct|fresh|large|kroger|smith|s|the|and|of|in)$/.test(w)).length, main = has.filter(w => !/^\d|^(oz|lb|ct|bag|pack|each)$/.test(w)).pop();
    const score = -extra * .8 - i * .08 + (AISLE[section]?.test(p.categories.join(' ')) ? 4 : 0) + (main === want.at(-1) ? 1.5 : 0) + (/kroger/i.test(p.brand) ? .5 : 0) + (p.here ? 1 : 0);
    scored.push({ p, score, size: sizeOf(p.size) });
  });
  scored.sort((a, b) => b.score - a.score); const top = scored[0]; if (!top) return null; if (!top.size) return top.p; const pinch = section === 'Spices & baking' && amounts.length && amounts.every(little), per = x => (x.p.sale || x.p.price) / (pinch ? 1 : x.size.q);
  return scored.filter(x => x.score > top.score - 1.7 && x.size?.dim === top.size.dim).sort((a, b) => per(a) - per(b))[0].p;
}

// "Bread crumbs" and "breadcrumbs" are the same thing.
const found = (w, n, want, has, typos) => has.includes(w) || has.some((h, i) => h + has[i + 1] === w || (want[n + 1] && h === w + want[n + 1]) || (n && h === want[n - 1] + w) || (typos && oneOff(w, h)));
const oneOff = (a, b) => { // one letter added, missing or different
  if (a.length < 7 || b.length < 6 || a[0] !== b[0] || Math.abs(a.length - b.length) > 1) return false; let i = 0; while (i < a.length && a[i] === b[i]) i++;
  return a.slice(i + (a.length >= b.length)) === b.slice(i + (b.length >= a.length));
};
const little = ({ q, u }) => ['tsp', 'pinch', 'dash'].includes(u) || (u === 'tbsp' && q <= 4) || (u === 'oz' && q <= 2) || (u === 'g' && q <= 60);
// Recipes and labels often call the same thing by different names.
const ALSO = [[/\bscallions?\b/i, 'green onions'], [/\bgarbanzo beans?\b/i, 'chickpeas'], [/\bchick ?peas?\b/i, 'garbanzo beans'], [/^(?:crushed )?red pepper flakes?$|^chill?i flakes?$/i, 'crushed red pepper'], [/\b(?:confectioner['’]?s['’]?|icing) sugar\b/i, 'powdered sugar']];
// Words about how it comes rather than what it is: "garlic cloves" are sold as garlic, and "ground cumin" often just as cumin.
const LOOSE = { Produce: /\b(?:fresh|whole|cloves?|leaves|leaf|bunch(?:es)?|heads?|stalks?|sprigs?|ears?)\b/gi, 'Spices & baking': /\b(?:fresh(?:ly)?|whole|ground|dried|dry)\b/gi };
export async function find(key, loc, { name, section, amounts }) {
  const list = await search(key, loc, name), exact = best(list, name, section, amounts); if (exact) return exact;
  const also = ALSO.find(([re]) => re.test(name)), bare = LOOSE[section] && String(name).replace(LOOSE[section], ' ').replace(/\s+/g, ' ').trim();
  for (const other of [also && name.replace(also[0], also[1]), bare !== name && bare]) { const p = other && best(await search(key, loc, other), other, section, amounts, { strict: true }); if (p) return p; }
  return best(list, name, section, amounts, { typos: true, strict: true });
}

/* Sizes, so prices can be compared: "2 lb" and "24 oz" are both weights. */
const DIM = { oz: ['w', 1], lb: ['w', 16], g: ['w', .035274], kg: ['w', 35.274], 'fl oz': ['v', 1], tsp: ['v', 1 / 6], tbsp: ['v', .5], cup: ['v', 8], pint: ['v', 16], quart: ['v', 32], gallon: ['v', 128], ml: ['v', .033814], l: ['v', 33.814], '': ['n', 1], dozen: ['n', 12] };
const UNIT = { oz: 'oz', ounce: 'oz', ounces: 'oz', lb: 'lb', lbs: 'lb', pound: 'lb', g: 'g', kg: 'kg', 'fl oz': 'fl oz', gal: 'gallon', gallon: 'gallon', qt: 'quart', quart: 'quart', pt: 'pint', pint: 'pint', ml: 'ml', l: 'l', liter: 'l', ct: '', count: '', each: '', ea: '', pk: '', pack: '', dozen: 'dozen', doz: 'dozen' };
const U = Object.keys(UNIT).sort((a, b) => b.length - a.length).join('|'), PART = new RegExp(`^(\\d+\\s*/\\s*\\d+|\\d*\\.?\\d+)?\\s*(${U}|bottles?|cans?)\\b\\.?`);
export function sizeOf(text) {
  const parts = String(text).toLowerCase().split(/\s+\/\s+|\s+x\s+/).map(t => t.trim().match(PART)).filter(Boolean).map(m => { const [a, b] = (m[1] || '1').split('/'), [dim, by] = DIM[UNIT[m[2]] ?? '']; return { dim, q: (b ? a / b : +a) * by }; });
  if (!parts.length) return null; const n = parts.find(p => p.dim === 'n'), x = parts.find(p => p.dim !== 'n'); return n && x ? { dim: x.dim, q: n.q * x.q } : parts[0]; // "12 pk / 12 fl oz"
}
export const amountOf = ({ q, u }) => DIM[u] ? { dim: DIM[u][0], q: q * DIM[u][1] } : null;
// How many packages the list calls for. Meat and produce sold by the pound can be a part of one.
export function packs(amounts, size, weight) {
  const a = amounts?.[0]; if (!a) return 1; if (['can', 'jar', 'bag', 'box', 'package', 'bottle', 'container', 'bunch', 'head', 'loaf'].includes(a.u)) return Math.min(20, Math.max(1, Math.ceil(a.q)));
  const need = amountOf(a); if (!need || !size || need.dim !== size.dim || !size.q) return 1; const n = need.q / size.q; return weight && need.dim === 'w' ? Math.max(.1, n) : Math.min(20, Math.max(1, Math.ceil(n - .05)));
}
