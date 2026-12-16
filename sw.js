// NGdrop service worker: stores the whole app on the device so it opens with no internet.
const CACHE = 'ngdrop-v4';
const FILES = [
  './', 'index.html', 'app.js', 'style.css', 'manifest.webmanifest',
  'fx.js', 'vendor/trystero.js', 'icons/icon-192.png', 'icons/icon-512.png',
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

// Same-origin files: try the network first (so updates show at once), fall back to the saved copy
// when offline or slow. Other origins (IP lookup, relays) are never touched.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const fromCache = async () => (await cache.match(e.request, { ignoreSearch: true })) || (await cache.match('./'));
    try {
      const net = fetch(e.request);
      const res = await Promise.race([net, new Promise((_, rej) => setTimeout(() => rej(new Error('slow')), 3500))]);
      if (res && res.ok) cache.put(e.request, res.clone());
      return res;
    } catch {
      return (await fromCache()) || new Response('Offline', { status: 503 });
    }
  })());
});
