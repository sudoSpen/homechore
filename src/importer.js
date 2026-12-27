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
export function download(u, { max = 5e6, accept = 'text/html,application/xhtml+xml', hops = 5 } = {}) {
  const url = safeUrl(u);
  return new Promise((resolve, reject) => {
    const req = (url.protocol === 'https:' ? https : http).get(url, {
      lookup: process.env.ALLOW_PRIVATE_IMPORT ? undefined : safeLookup,
      headers: { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1', accept: accept + ',*/*;q=0.8', 'accept-language': 'en-US,en;q=0.9', 'accept-encoding': 'gzip, deflate, br' }
    }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        if (!hops) return reject(new ImportError('That link redirects too many times.'));
        let next; try { next = new URL(res.headers.location, url).href; } catch { return reject(new ImportError('That link redirects somewhere invalid.')); }
        return download(next, { max, accept, hops: hops - 1 }).then(resolve, reject);
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new ImportError([401, 402, 403, 429].includes(res.statusCode) ? "That site doesn't allow importing. You can still add the recipe by hand and keep the link." : `That page didn't load (error ${res.statusCode}). Check the link.`)); }
      const enc = res.headers['content-encoding'];
      const body = enc === 'gzip' ? res.pipe(zlib.createGunzip()) : enc === 'br' ? res.pipe(zlib.createBrotliDecompress()) : enc === 'deflate' ? res.pipe(zlib.createInflate()) : res;
      const chunks = []; let size = 0;
      body.on('data', c => { size += c.length; if (size > max) { req.destroy(); reject(new ImportError('That page is too large to import.')); } else chunks.push(c); });
      body.on('end', () => resolve({ body: Buffer.concat(chunks), type: res.headers['content-type'] || '', url: url.href }));
      body.on('error', () => reject(new ImportError("That page couldn't be read.")));
      res.on('error', () => reject(new ImportError("That page couldn't be read.")));
    });
    const timer = setTimeout(() => { req.destroy(); reject(new ImportError('That site took too long to answer. Try again.')); }, 20000);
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
function find(node, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 8) return null;
  if (Array.isArray(node)) { for (const n of node) { const r = find(n, depth + 1); if (r) return r; } return null; }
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

export function parseRecipe(html, pageUrl) {
  const meta = name => { for (const [t] of html.matchAll(/<meta\b[^>]*>/gi)) if ((attr(t, 'property') || attr(t, 'name')).toLowerCase() === name) return attr(t, 'content'); return ''; };
  const abs = u => { try { const x = new URL(u, pageUrl); return /^https?:$/.test(x.protocol) ? x.href : ''; } catch { return ''; } };
  let r = null;
  for (const m of html.matchAll(/<script\b[^>]*type\s*=\s*["']?application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    const text = m[1].replace(/^\s*<!--|-->\s*$/g, '').replace(/^\s*(?:\/\/)?<!\[CDATA\[|(?:\/\/)?\]\]>\s*$/g, '').replace(/[\u0000-\u001f]+/g, ' ');
    try { r = find(JSON.parse(text)); } catch { /* some sites publish broken blocks; try the next */ }
    if (r) break;
  }
  const site = clean(meta('og:site_name')) || new URL(pageUrl).hostname.replace(/^www\./, '');
  const base = { source_url: pageUrl, source_name: site, title: clean(meta('og:title')) || clean(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] || ''), image_url: abs(meta('og:image')), servings: null, prep_min: null, cook_min: null, total_min: null, ingredients: [], steps: [], found: false };
  if (!r) {
    const items = [...html.matchAll(/<(\w+)\b[^>]*itemprop\s*=\s*["'](?:recipeIngredient|ingredients)["'][^>]*>([\s\S]*?)<\/\1>/gi)].map(m => clean(m[2])).filter(Boolean);
    const how = [...html.matchAll(/<(\w+)\b[^>]*itemprop\s*=\s*["']recipeInstructions["'][^>]*>([\s\S]*?)<\/\1>/gi)].flatMap(m => steps(m[2]));
    return { ...base, tags: guessTags(base.title), ingredients: items, steps: how, found: items.length > 0 };
  }
  const ingredients = arr(r.recipeIngredient ?? r.ingredients).flatMap(x => typeof x === 'string' ? (arr(r.recipeIngredient ?? r.ingredients).length === 1 ? x.split(/\n/) : [x]) : []).map(clean).filter(Boolean);
  const y = arr(r.recipeYield).map(String).map(s => /\d+/.exec(s)?.[0]).find(Boolean);
  const img = pickImage(r.image);
  return { ...base, nutrition: cleanNutrition(r.nutrition), tags: guessTags(clean(r.name) || base.title, arr(r.recipeCategory).filter(x => typeof x === 'string').join(' ')), title: clean(r.name) || base.title, image_url: (img && abs(img)) || base.image_url, servings: y ? Math.min(+y, 99) : null, prep_min: minutes(r.prepTime), cook_min: minutes(r.cookTime), total_min: minutes(r.totalTime), ingredients, steps: steps(r.recipeInstructions), found: ingredients.length > 0 };
}
export async function importRecipe(u) {
  const page = await download(u);
  return parseRecipe(page.body.toString('utf8'), page.url);
}
export const imageExt = b => b[0] === 0xff && b[1] === 0xd8 ? 'jpg' : b.subarray(0, 4).toString('hex') === '89504e47' ? 'png' : b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP' ? 'webp' : b.subarray(4, 12).toString() === 'ftypavif' ? 'avif' : null;
