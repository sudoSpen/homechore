// Fetches a recipe page and reads the structured recipe data most recipe sites publish.
import https from 'node:https'; import http from 'node:http'; import dns from 'node:dns'; import net from 'node:net'; import zlib from 'node:zlib'; import { guessTags } from './tags.js'; import { cleanNutrition } from './value.js';

const block = new net.BlockList();
for (const [a, p] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4]]) block.addSubnet(a, p, 'ipv4');
for (const [a, p] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['64:ff9b::', 96]]) block.addSubnet(a, p, 'ipv6');
export const isPrivate = ip => block.check(ip, net.isIPv6(ip) ? 'ipv6' : 'ipv4');

export class ImportError extends Error {}
// Never let a pasted link reach into the home network.
function safeLookup(host, opts, cb) {
  dns.lookup(host, { all: true }, (err, list) => {
    if (err) return cb(err);
    const ok = list.filter(a => !isPrivate(a.address));
    if (!ok.length) return cb(new ImportError('That link points inside a private network.'));
    opts.all ? cb(null, ok) : cb(null, ok[0].address, ok[0].family);
  });
}
export function safeUrl(u) {
  let url; try { url = new URL(String(u).trim()); } catch { throw new ImportError("That doesn't look like a web link. Paste the full address, starting with https://"); }
  if (!/^https?:$/.test(url.protocol)) throw new ImportError('Only web links (http or https) can be imported.');
  const h = url.hostname.replace(/^\[|\]$/g, '');
  if (!process.env.ALLOW_PRIVATE_IMPORT && (h === 'localhost' || (net.isIP(h) && isPrivate(h)))) throw new ImportError('That link points inside a private network.');
  return url;
}
export function download(u, { max = 10e6, accept = 'text/html,application/xhtml+xml', hops = 6, cookies = {} } = {}) {
  const url = safeUrl(u);
  return new Promise((resolve, reject) => {
    const req = (url.protocol === 'https:' ? https : http).get(url, {
      lookup: process.env.ALLOW_PRIVATE_IMPORT ? undefined : safeLookup,
      headers: { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1', accept: accept + ',*/*;q=0.8', 'accept-language': 'en-US,en;q=0.9', 'accept-encoding': 'gzip, deflate, br', ...(cookies[url.hostname] ? { cookie: cookies[url.hostname] } : {}) }
    }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        if (!hops) return reject(new ImportError('That link redirects too many times.'));
        let next; try { next = new URL(res.headers.location, url).href; } catch { return reject(new ImportError('That link redirects somewhere invalid.')); }
        // Some sites set a cookie and send you back to the same page; without it they'd loop forever.
        const set = (res.headers['set-cookie'] || []).map(c => c.split(';')[0]).join('; '); if (set) cookies = { ...cookies, [url.hostname]: [cookies[url.hostname], set].filter(Boolean).join('; ') };
        return download(next, { max, accept, hops: hops - 1, cookies }).then(resolve, reject);
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new ImportError([401, 402, 403, 429].includes(res.statusCode) ? 'This website blocks apps from reading it.' : `That page didn't load (error ${res.statusCode}). Check the link.`)); }
      const enc = res.headers['content-encoding'];
      const body = enc === 'gzip' ? res.pipe(zlib.createGunzip()) : enc === 'br' ? res.pipe(zlib.createBrotliDecompress()) : enc === 'deflate' ? res.pipe(zlib.createInflate()) : res;
      const chunks = []; let size = 0;
      body.on('data', c => { size += c.length; if (size > max) { req.destroy(); reject(new ImportError('That page is too large to import.')); } else chunks.push(c); });
      body.on('end', () => resolve({ body: Buffer.concat(chunks), type: res.headers['content-type'] || '', url: url.href }));
      body.on('error', () => reject(new ImportError("That page couldn't be read.")));
      res.on('error', () => reject(new ImportError("That page couldn't be read.")));
    });
    const timer = setTimeout(() => { req.destroy(); reject(new ImportError('That site took too long to answer. Try again.')); }, 30000);
    req.on('close', () => clearTimeout(timer));
    req.on('error', e => reject(e instanceof ImportError ? e : new ImportError("Couldn't reach that site. Check the link and the server's internet connection.")));
  });
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', deg: '°', frac12: '½', frac14: '¼', frac34: '¾', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', ndash: '–', mdash: '—', eacute: 'é', egrave: 'è', ntilde: 'ñ', hellip: '…', times: '×', reg: '®', trade: '™' };
const cp = n => { try { return String.fromCodePoint(n); } catch { return ''; } };
const decode = s => s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-z0-9]+));/gi, (m, x, d, n) => x ? cp(parseInt(x, 16)) : d ? cp(+d) : ENT[n] ?? ENT[n.toLowerCase()] ?? m);
export const clean = s => typeof s !== 'string' ? '' : decode(decode(s).replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').replace(/\s+([,.;])/g, '$1').trim();
const arr = x => x == null ? [] : Array.isArray(x) ? x : [x];
const isType = (o, t) => arr(o?.['@type']).some(x => String(x).toLowerCase().replace(/^.*[/:]/, '') === t);
const hasFood = n => arr(n.recipeIngredient ?? n.ingredients).length > 0;
function find(node, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 8) return null;
  if (Array.isArray(node)) { let spare = null; for (const n of node) { const r = find(n, depth + 1); if (r && hasFood(r)) return r; spare ||= r; } return spare; }
  if (isType(node, 'recipe')) return node;
  for (const k of ['@graph', 'mainEntity', 'mainEntityOfPage', 'itemListElement', 'item', 'hasPart']) { const r = find(node[k], depth + 1); if (r) return r; }
  return null;
}
export const minutes = iso => { const m = /^P(?:(\d+)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?)?/i.exec(iso || ''); const n = m ? (+m[1] || 0) * 1440 + (+m[2] || 0) * 60 + (+m[3] || 0) : 0; return n ? Math.round(n) : null; };
function steps(x) {
  if (typeof x === 'string') {
    const parts = /<\/(p|li|div)>/i.test(x) ? x.split(/<\/(?:p|li|div)>/i) : x.split(/\n+/);
    return parts.map(clean).map(s => s.replace(/^(?:step\s*)?\d+[.):]\s+/i, '')).filter(Boolean);
  }
  return arr(x).flatMap(s => typeof s === 'string' ? steps(s) : s?.itemListElement ? steps(s.itemListElement) : steps(s?.text || s?.name || ''));
}
const pickImage = x => { const i = arr(x)[0]; return typeof i === 'string' ? i : i?.url ? pickImage(i.url) : i?.contentUrl || ''; };
const attr = (tag, n) => { const m = new RegExp(`\\b${n}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag); return m ? decode(m[1] ?? m[2]) : ''; };

/* ---------- reading a recipe from plain text: a copied page, or a page with no recipe data ---------- */
const START = /^(?:the |recipe |for the )?(?:ingredients?(?: list)?|what you(?:['’]ll| will)? need|you(?:['’]ll| will) need)\b[^a-z]*(?:\(.*\))?$/i;
const COOK = /^(?:recipe |cooking |step[- ]by[- ]step |the )?(?:instructions?|directions?|method|preparation|steps|how to make (?:it|this|.{3,60}))\s*:?$/i;
const STOP = /^(?:(?:recipe |cook['’]?s? |chef['’]?s? |expert )?(?:notes?|tips?)|nutrition(?:al)?\b.{0,25}|equipment|special equipment|video|storage|make ahead.{0,20}|did you (?:make|try).*|faqs?|frequently asked.*|comments?|\d+ comments?|leave a (?:comment|reply|review).*|reviews?|related.{0,20}|more .{0,30}recipes?|you may also.*|keywords?:?.*|course:?.*|cuisine:?.*|author:?.*|share.{0,20}|rate this.*|filed under.*|calories:?.*|serving size.*|disclaimer.*|advertisement continue.*|save this.*|what to serve.*|substitutions?.*|print(?: recipe)?|about the author.*)\s*:?$/i;
const JUNK = /^(?:[▢☐□•*·–—-]+|(?:\d+(?:\.\d+)?|[½¼])x(?:\s+(?:\d+|[½¼])x)*|scale|us customary.*|metric|us\s*[-–|/]?\s*metric|cook mode.*|prevent your screen.*|advertisement|ad|jump to.*|shop (?:recipe|ingredients)|deselect all|select all|unit(?:s)?|copy (?:to clipboard|ingredients)|\d+ (?:servings?|x)|step \d+|\d+[.)]?|image \d+.*|photo.*|(?:save|pin|email|add to .*|see all.*))$/i;
const AMOUNT = /^(?:about |approximately )?(?:\d|[½⅓⅔¼¾⅛⅜⅝⅞]|a (?:pinch|handful|dash|few|splash)|an? \w+ )/i;
const UNITS = /\b(?:cups?|c\.|tablespoons?|tbsps?|teaspoons?|tsps?|ounces?|oz|pounds?|lbs?|grams?|g|kg|ml|liters?|cloves?|cans?|pinch|sticks?|packages?|pkgs?|slices?|sprigs?|bunch|head|quarts?|pints?|to taste|for (?:garnish|serving))\b/i;
const foodish = l => l.length < 160 && (AMOUNT.test(l) || UNITS.test(l)) && !/^\d+\s*(?:min|minutes|hours?|hrs?|mins|calories|kcal|servings|comments|ratings|votes|reviews)\b/i.test(l);
export function toText(html) {
  return decode(html.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style|noscript|svg|template|nav|footer|button|select)\b[\s\S]*?<\/\1>/gi, ' ').replace(/\s+/g, ' ')
    .replace(/<(?:br|\/?(?:li|p|div|h[1-6]|ul|ol|tr|section|article|header|dd|dt|table|figure|label))\b[^>]*>/gi, '\n').replace(/<[^>]+>/g, ' '));
}
export function parseText(raw) {
  let l = String(raw || '').slice(0, 400000).split(/\n+/).map(x => x.replace(/[\s\u00a0]+/g, ' ').replace(/^\s*(?:[▢☐□•·*]\s*)+/, '').trim()).filter(x => x && !JUNK.test(x));
  // Copying some pages puts "1 cup" and "butter" on separate lines.
  l = l.reduce((out, x) => { const p = out.at(-1); if (p && /^(?:(?:\d+\s+)?\d+\s*\/\s*\d+|\d*\s?[½⅓⅔¼¾⅛⅜⅝⅞]|\d+(?:\.\d+)?)(?:\s*[-–]\s*\d+)?\s*(?:cups?|tablespoons?|tbsp|teaspoons?|tsp|ounces?|oz|pounds?|lbs?|grams?|g|cloves?|cans?|sticks?)?\.?$/i.test(p) && x.length < 100 && !COOK.test(x) && !STOP.test(x)) out[out.length - 1] = p + ' ' + x; else out.push(x); return out; }, []);
  let best = { score: 0, items: [], end: 0 };
  l.forEach((line, i) => {
    if (!START.test(line)) return; const items = []; let score = 0, misses = 0, j = i + 1;
    for (; j < l.length && j < i + 90; j++) {
      const x = l[j]; if (COOK.test(x) || STOP.test(x) || START.test(x)) break;
      if (foodish(x)) { score++; misses = 0; items.push(x); }
      else if (x.length < 70 && !/[.!?]$/.test(x)) { if (++misses > 5) break; items.push(/^(?:for )?(?:the )?[\w &'’-]{3,40}:$/i.test(x) ? x : x); }
      else { if (++misses > 2) break; }
    }
    while (items.length && !foodish(items.at(-1)) && !/salt|pepper|oil|water|parsley|cilantro|cheese|garnish/i.test(items.at(-1))) items.pop();
    if (score > best.score) best = { score, items, end: j };
  });
  if (best.score < 2) return { ingredients: [], steps: [], found: false };
  const how = []; let k = l.findIndex((x, i) => i >= best.end && COOK.test(x));
  if (k >= 0) for (k++; k < l.length && how.length < 40; k++) { const x = l[k]; if (STOP.test(x) || START.test(x)) break; if (x.length >= 12) how.push(x.replace(/^(?:step\s*)?\d+\s*[.):-]\s*/i, '')); }
  const all = l.join('\n'), num = re => { const m = re.exec(all); return m ? +m[1] : null; }, time = name => { const m = new RegExp(name + '\\s*(?:time)?\\s*:?\\s*(?:(\\d+)\\s*(?:hours?|hrs?|h)\\b)?[\\s,]*(?:(\\d+)\\s*(?:minutes?|mins?|m)\\b)?', 'i').exec(all); return m && (m[1] || m[2]) ? (+m[1] || 0) * 60 + (+m[2] || 0) : null; };
  const serves = num(/\b(?:servings?|serves|yields?|makes)\s*:?\s*(?:about\s*)?(\d{1,2})\b/i) || num(/\b(\d{1,2})\s+servings?\b/i);
  return { ingredients: best.items, steps: how, servings: serves, prep_min: time('prep'), cook_min: time('cook'), total_min: time('total'), found: true };
}

function fromData(r, base, abs) {
  const ingredients = arr(r.recipeIngredient ?? r.ingredients).flatMap(x => typeof x === 'string' ? (arr(r.recipeIngredient ?? r.ingredients).length === 1 ? x.split(/\n/) : [x]) : []).map(clean).filter(Boolean);
  const y = arr(r.recipeYield).map(String).map(s => /\d+/.exec(s)?.[0]).find(Boolean);
  const img = pickImage(r.image);
  return { ...base, nutrition: cleanNutrition(r.nutrition), tags: guessTags(clean(r.name) || base.title, arr(r.recipeCategory).filter(x => typeof x === 'string').join(' ')), title: clean(r.name) || base.title, image_url: (img && abs(img)) || base.image_url, servings: y ? Math.min(+y, 99) : null, prep_min: minutes(r.prepTime), cook_min: minutes(r.cookTime), total_min: minutes(r.totalTime), ingredients, steps: steps(r.recipeInstructions), found: ingredients.length > 0 };
}
export function parseRecipe(html, pageUrl) {
  const meta = name => { for (const [t] of html.matchAll(/<meta\b[^>]*>/gi)) if ((attr(t, 'property') || attr(t, 'name')).toLowerCase() === name) return attr(t, 'content'); return ''; };
  const abs = u => { try { const x = new URL(u, pageUrl); return /^https?:$/.test(x.protocol) ? x.href : ''; } catch { return ''; } };
  let r = null;
  for (const m of html.matchAll(/<script\b[^>]*type\s*=\s*["']?application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    const text = m[1].replace(/^\s*<!--|-->\s*$/g, '').replace(/^\s*(?:\/\/)?<!\[CDATA\[|(?:\/\/)?\]\]>\s*$/g, '').replace(/[\u0000-\u001f]+/g, ' ');
    // Some sites publish slightly broken data: stray commas, or quotes written as &quot;
    for (const t of [text, text.replace(/,\s*([}\]])/g, '$1'), decode(text)]) { let hit = null; try { hit = find(JSON.parse(t)); } catch { continue; } if (hit && (!r || hasFood(hit))) r = hit; break; }
    if (r && hasFood(r)) break;
  }
  const site = clean(meta('og:site_name')) || new URL(pageUrl).hostname.replace(/^www\./, '');
  const base = { source_url: pageUrl, source_name: site, title: clean(meta('og:title')) || clean(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] || ''), image_url: abs(meta('og:image')), servings: null, prep_min: null, cook_min: null, total_min: null, ingredients: [], steps: [], found: false };
  if (!r) {
    const items = [...html.matchAll(/<(\w+)\b[^>]*itemprop\s*=\s*["'](?:recipeIngredient|ingredients)["'][^>]*>([\s\S]*?)<\/\1>/gi)].map(m => clean(m[2])).filter(Boolean);
    const how = [...html.matchAll(/<(\w+)\b[^>]*itemprop\s*=\s*["']recipeInstructions["'][^>]*>([\s\S]*?)<\/\1>/gi)].flatMap(m => steps(m[2]));
    if (items.length > 1) return { ...base, tags: guessTags(base.title), ingredients: items, steps: how, found: true };
    const t = parseText(toText(html)); return { ...base, tags: guessTags(base.title), ...t };
  }
  const out = fromData(r, base, abs);
  if (out.found && out.steps.length) return out;
  const t = parseText(toText(html)); return { ...out, ingredients: out.ingredients.length ? out.ingredients : t.ingredients, steps: out.steps.length ? out.steps : t.steps, found: out.found || t.found };
}
// A page the person opened themselves and sent over: its recipe data if it had any, otherwise its text.
export function parseShared({ url = '', title = '', ld = null, text = '' }) {
  const abs = u => { try { const x = new URL(u, url || undefined); return /^https?:$/.test(x.protocol) ? x.href : ''; } catch { return ''; } }, name = clean(title).replace(/\s+[|–—-]\s+[^|–—]{2,40}$/, '');
  const base = { source_url: url, source_name: url ? new URL(url).hostname.replace(/^www\./, '') : '', title: name, image_url: '', servings: null, prep_min: null, cook_min: null, total_min: null, ingredients: [], steps: [], tags: guessTags(name), found: false };
  const r = ld && typeof ld === 'object' ? find(ld) || (hasFood(ld) ? ld : null) : null;
  if (r) { const o = fromData(r, base, abs); if (o.found) return o; }
  return { ...base, ...parseText(text) };
}
export async function importRecipe(u) {
  const page = await download(u);
  return parseRecipe(page.body.toString('utf8'), page.url);
}
export const imageExt = b => b[0] === 0xff && b[1] === 0xd8 ? 'jpg' : b.subarray(0, 4).toString('hex') === '89504e47' ? 'png' : b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP' ? 'webp' : b.subarray(4, 12).toString() === 'ftypavif' ? 'avif' : null;
