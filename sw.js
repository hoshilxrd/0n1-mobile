const CACHE_NAME = '0n1-mobile-shell-v11';
const SHELL_ASSETS = [
  './',
  './index.html',
  './styles.css?v=11',
  './app.js?v=11',
  './manifest.webmanifest',
  './fonts/inter-cyrillic.woff2',
  './fonts/inter-latin.woff2',
  './fonts/jetbrains-mono-cyrillic.woff2',
  './fonts/jetbrains-mono-latin.woff2',
  './icons/icon-180.png?v=3',
  './icons/icon-512.png?v=3'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(SHELL_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Never intercept GitHub API or .shortcut binary downloads
  if (url.hostname === 'api.github.com') return;
  if (url.origin !== self.location.origin) return;
  if (url.pathname.endsWith('.shortcut')) return;

  // 1. Static binary assets (fonts, icons): Cache-First (0ms disk hit)
  if (/\.(woff2|png|svg|ico)$/i.test(url.pathname)) {
    event.respondWith(
      caches.match(req).then(cached => {
        if (cached) return cached;
        return fetch(req).then(resp => {
          if (resp && resp.ok) {
            const copy = resp.clone();
            caches.open(CACHE_NAME).then(c => c.put(req, copy)).catch(() => {});
          }
          return resp;
        });
      })
    );
    return;
  }

  // 2. App Shell (HTML, CSS, JS, manifest): Stale-While-Revalidate (instant <5ms boot + silent background refresh)
  const cacheKey = req.mode === 'navigate' ? new Request('./index.html') : req;
  event.respondWith(
    caches.open(CACHE_NAME).then(cache =>
      cache.match(cacheKey).then(cached => {
        const netPromise = fetch(new Request(req.mode === 'navigate' ? './index.html' : req, { cache: 'no-cache' }))
          .then(resp => {
            if (resp && resp.ok) {
              cache.put(cacheKey, resp.clone()).catch(() => {});
            }
            return resp;
          })
          .catch(() => null);

        if (cached) {
          event.waitUntil(netPromise);
          return cached;
        }
        return netPromise.then(resp => resp || cache.match('./index.html'));
      })
    )
  );
});
