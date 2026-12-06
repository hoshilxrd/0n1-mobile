const CACHE_NAME = '0n1-mobile-shell-v10';
const SHELL_ASSETS = [
  './',
  './index.html',
  './styles.css?v=10',
  './app.js?v=10',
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

  // Never intercept GitHub API calls (handled cleanly by app + IndexedDB)
  if (url.hostname === 'api.github.com') return;

  // Same-origin shell files: bypass GitHub Pages 10-min HTTP cache so UI updates land immediately without reinstalling PWA
  if (url.origin === self.location.origin) {
    const isCode = req.mode === 'navigate' || /\.(html|css|js|webmanifest)(\?|$)/i.test(url.pathname);
    event.respondWith(
      fetch(isCode ? new Request(req, { cache: 'no-cache' }) : req)
        .then(resp => {
          if (resp && resp.ok) {
            const copy = resp.clone();
            caches.open(CACHE_NAME).then(c => c.put(req, copy)).catch(() => {});
          }
          return resp;
        })
        .catch(() => caches.match(req).then(m => m || caches.match('./index.html')))
    );
  }
});
