// NGdrop service worker: stores the whole app on the device so it opens with no internet.
const CACHE = 'ngdrop-v2';
const FILES = [
  './', 'index.html', 'app.js', 'style.css', 'manifest.webmanifest',
  'fx.js', 'vendor/qrcode.js', 'vendor/jsQR.js', 'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Same-origin files: serve from the cache first (works offline), refresh it in the background when online.
// Other origins (the internet-check URLs) are never touched, so the check stays honest.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const key = url.pathname.endsWith('/') ? './' : e.request;
      const cached = await cache.match(e.request, { ignoreSearch: true }) || await cache.match(key);
      const fresh = fetch(e.request).then((res) => {
        if (res.ok) cache.put(e.request, res.clone());
        return res;
      }).catch(() => null);
      return cached || (await fresh) || new Response('Offline', { status: 503 });
    })
  );
});
