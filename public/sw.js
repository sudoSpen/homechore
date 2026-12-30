const CACHE = 'homechore-46', SHELL = ['/', '/app.js', '/theme.js', '/due.js', '/ing.js', '/cook.js', '/style.css', '/gabarito.woff2', '/icon-192.png', '/manifest.webmanifest'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  const image = u.pathname.startsWith('/images/');
  e.respondWith((async () => {
    const cache = await caches.open(CACHE), key = e.request.mode === 'navigate' ? '/' : e.request, hit = await cache.match(key);
    if (image && hit) return hit;
    const net = fetch(e.request).then(r => { if (r.status === 200) cache.put(key, r.clone()); return r; });
    if (!hit) return net;
    net.catch(() => {});
    // Fresh copy when the server answers quickly, saved copy when it doesn't.
    return Promise.race([net, new Promise(ok => setTimeout(ok, 2500, hit))]).catch(() => hit);
  })());
});
self.addEventListener('push', e => { let d = {}; try { d = e.data.json(); } catch {} e.waitUntil(registration.showNotification(d.title || 'HomeChore', { body: d.body || '', tag: d.tag, icon: '/icon-192.png', data: { url: d.url || '/' } })); });
self.addEventListener('notificationclick', e => {
  e.notification.close(); const url = new URL(e.notification.data?.url || '/', location.origin).href;
  e.waitUntil(clients.matchAll({ type: 'window' }).then(async ws => { if (ws[0]) { ws[0].postMessage({ go: new URL(url).hash }); return ws[0].focus(); } return clients.openWindow(url); }));
});
