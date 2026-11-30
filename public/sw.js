/* Vocalizor service worker. Deliberately conservative:
 *  - Only same-origin GET requests are ever touched. Supabase, fonts and every other origin go straight to the network,
 *    so authenticated API responses are never cached here.
 *  - Page navigations: network first; if offline, serve the cached app shell (the single-page app handles the route).
 *  - Hashed build assets (/assets/*) and icons: cache first, filled on first use.
 *  - Bump VERSION to invalidate every cache on the next activation. */
const VERSION = 'v1';
const PREFIX = 'vocalizor-';
const SHELL_CACHE = PREFIX + 'shell-' + VERSION;
const ASSET_CACHE = PREFIX + 'assets-' + VERSION;
const SHELL_URL = '/';

self.addEventListener('install', (event) => {
  event.waitUntil(
    // A failed precache (e.g. offline during install) must not block installation.
    caches.open(SHELL_CACHE).then((cache) => cache.add(new Request(SHELL_URL, { cache: 'reload' }))).catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(names.filter((n) => n.startsWith(PREFIX) && n !== SHELL_CACHE && n !== ASSET_CACHE).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});

function isCacheable(response) {
  if (!response || !response.ok || response.type !== 'basic') return false;   // no errors, no opaque cross-origin responses
  const cc = (response.headers.get('Cache-Control') || '').toLowerCase();
  return !cc.includes('no-store');
}

function isStaticAsset(url) {
  return url.pathname.startsWith('/assets/') || /\.(?:png|svg|ico|woff2?|webmanifest)$/.test(url.pathname);
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === '/sw.js') return;                                        // always fetch the worker itself fresh

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).then((response) => {
        if (isCacheable(response)) { const copy = response.clone(); event.waitUntil(caches.open(SHELL_CACHE).then((c) => c.put(SHELL_URL, copy))); }
        return response;
      }).catch(() =>
        caches.match(SHELL_URL).then((cached) => cached || new Response('You are offline and the app has not been cached yet. Reconnect and reload.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })),
      ),
    );
    return;
  }

  if (isStaticAsset(url)) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (isCacheable(response)) { const copy = response.clone(); event.waitUntil(caches.open(ASSET_CACHE).then((c) => c.put(request, copy))); }
          return response;
        });
      }),
    );
  }
  // Anything else: default network behaviour.
});
