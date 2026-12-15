// Cooldown service worker: makes the app installable and lets it work offline after the first visit.
// App files: network first, so a new deploy shows up at once. Libraries and the face model: cache first.
const VERSION = 'cooldown-1.2.1';
const APP_FILES = [
  './', './index.html', './manifest.webmanifest', './css/app.css',
  './js/app.js', './js/arcade.js', './js/body.js', './js/coach.js', './js/config.js', './js/cooldown.js', './js/energy.js', './js/engine.js', './js/game.js', './js/overlay.js', './js/progress.js',
  './js/readiness.js', './js/sensors.js',
  './js/arcade/kit.js', './js/arcade/edge.js', './js/arcade/sweep.js', './js/arcade/storm.js', './js/arcade/memory.js',
  './js/arcade/clash.js', './js/arcade/pilot.js', './js/arcade/balloon.js', './js/sim.js', './js/store.js', './js/ui.js', './js/vision.js',
  './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png',
];
const LIBRARIES = [
  'https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css',
  'https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/js/bootstrap.bundle.min.js',
  'https://cdn.jsdelivr.net/npm/bootstrap-icons@1.11.3/font/bootstrap-icons.min.css',
];
// Hosts whose files never change at a given URL. WebLLM's model hosts are left alone: WebLLM caches them itself.
const CACHE_FIRST = ['cdn.jsdelivr.net', 'storage.googleapis.com', 'fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(VERSION);
      await cache.addAll(APP_FILES);
      await Promise.all(LIBRARIES.map((url) => cache.add(new Request(url, { mode: 'cors' })).catch(() => {})));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key !== VERSION) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // docs/ holds the README's screenshots and demo video: not part of the app, so never cache them.
  if (url.origin === self.location.origin && url.pathname.includes('/docs/')) return;
  if (url.origin === self.location.origin) {
    event.respondWith(networkFirst(req));
  } else if (CACHE_FIRST.includes(url.hostname)) {
    event.respondWith(cacheFirst(req));
  }
});

async function networkFirst(req) {
  const cache = await caches.open(VERSION);
  try {
    // no-cache: always check with the server (a cheap 304 when unchanged), so a new deploy is never hidden.
    const res = await fetch(req, { cache: 'no-cache' });
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch {
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    if (req.mode === 'navigate') return (await cache.match('./index.html')) || Response.error();
    return Response.error();
  }
}

async function cacheFirst(req) {
  const cache = await caches.open(VERSION);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok || res.type === 'opaque') cache.put(req, res.clone());
  return res;
}
