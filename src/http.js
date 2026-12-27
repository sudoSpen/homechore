// The parts of answering a request that the front door and each household share.
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib'; import { createHash } from 'node:crypto'; import { fileURLToPath } from 'node:url';
export const VERSION = fs.readFileSync(new URL('../VERSION', import.meta.url), 'utf8').trim();
const PUBLIC = fileURLToPath(new URL('../public', import.meta.url));
export class Bad extends Error { constructor(m, code = 400) { super(m); this.code = code; } }
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', avif: 'image/avif', svg: 'image/svg+xml', webmanifest: 'application/manifest+json', woff2: 'font/woff2' };
export const SAFE = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY', 'content-security-policy': "default-src 'self'; img-src 'self' data: blob: https:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'" };
export function send(req, res, code, body, headers = {}) {
  const h = { ...SAFE, ...headers };
  if (body.length > 1200 && /text|json|javascript/.test(h['content-type']) && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) { body = zlib.gzipSync(body); h['content-encoding'] = 'gzip'; h.vary = 'accept-encoding'; }
  res.writeHead(code, { ...h, 'content-length': Buffer.byteLength(body) }); res.end(req.method === 'HEAD' ? undefined : body);
}
export const json = (req, res, code, o, headers = {}) => send(req, res, code, Buffer.from(JSON.stringify(o ?? { ok: true })), { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers });
export const readBody = (req, max = 12e6) => new Promise((ok, no) => {
  let size = 0; const c = [];
  req.on('data', d => { size += d.length; if (size > max) { no(new Bad('That upload is too large.', 413)); req.destroy(); } else c.push(d); });
  req.on('end', () => { try { const v = c.length ? JSON.parse(Buffer.concat(c).toString()) : {}; if (!v || typeof v !== 'object' || Array.isArray(v)) throw 0; ok(v); } catch { no(new Bad('Invalid request.')); } }); req.on('error', no);
});
export function file(req, res, f, cache) {
  let body; try { body = fs.readFileSync(f); } catch { return send(req, res, 404, 'Not found', { 'content-type': 'text/plain' }); }
  const etag = '"' + createHash('sha1').update(body).digest('hex').slice(0, 16) + '"';
  if (req.headers['if-none-match'] === etag) { res.writeHead(304, { etag, 'cache-control': cache }); return res.end(); }
  send(req, res, 200, body, { 'content-type': TYPES[path.extname(f).slice(1)] || 'application/octet-stream', 'cache-control': cache, etag });
}
// The app's own files. They hold no household data, so they're served without signing in.
export function appFile(req, res, p) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(req, res, 405, 'Not allowed', { 'content-type': 'text/plain' });
  const rel = p === '/' ? 'index.html' : p.slice(1);
  if (!/^[\w-]+(\.[\w-]+)+$/.test(rel)) return send(req, res, 404, 'Not found', { 'content-type': 'text/plain' });
  file(req, res, path.join(PUBLIC, rel), 'no-cache');
}
