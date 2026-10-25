/* TabCraft — Service Worker (オフライン動作＆PCアプリインストール対応) */
const CACHE_NAME = 'tabcraft-desktop-v2.8';
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './manifest.json',
  './js/model.js',
  './js/render.js',
  './js/audio.js',
  './js/samples.js',
  './js/cloud.js',
  './js/app.js',
  './js/layout.js',
  './assets/icon-192.png',
  './assets/icon-512.png',
  './assets/icon.ico'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  event.respondWith(
    fetch(event.request, { cache: 'no-store' })
      .then(res => {
        if (res && res.status === 200 && res.type === 'basic') {
          const clone = res.clone();
          caches.open(CACHE_NAME).then(c => c.put(event.request, clone)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(event.request))
  );
});
