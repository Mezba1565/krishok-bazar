// Service worker: makes Krishok Bazar installable and usable on a weak connection.
// Pages, styles and scripts are cached; /api data is never cached (prices and stock must be live).
const VERSION = 'kb-v3-1';
const CORE = [
  '/', '/login', '/register', '/farmer', '/orders', '/about', '/offline',
  '/css/style.css', '/favicon.svg', '/manifest.webmanifest', '/icons/icon-192.png',
  '/js/common.js', '/js/market.js', '/js/auth-page.js', '/js/farmer.js', '/js/orders.js', '/js/about.js', '/js/forecast-view.js',
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(VERSION).then(c => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;

  // Pages: try the network first so content is fresh; fall back to the cache, then the offline page.
  if (req.mode === 'navigate') {
    event.respondWith(fetch(req)
      .then(res => { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); return res; })
      .catch(async () => (await caches.match(req, { ignoreSearch: true })) || caches.match('/offline')));
    return;
  }

  // Styles, scripts, icons: answer from the cache at once and refresh it in the background.
  event.respondWith(caches.match(req).then(cached => {
    const fresh = fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); }
      return res;
    }).catch(() => cached);
    return cached || fresh;
  }));
});
