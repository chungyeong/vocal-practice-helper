const CACHE_NAME = 'vocal-practice-shell-v2';
const APP_SHELL = ['/', '/manifest.webmanifest', '/fonts/NanumSquareNeo-Variable.woff2', '/icon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const requestUrl = new URL(request.url);
  if (request.method !== 'GET' || requestUrl.origin !== self.location.origin || requestUrl.protocol !== 'https:') {
    return;
  }
  const isAppAsset = requestUrl.pathname === '/'
    || requestUrl.pathname === '/manifest.webmanifest'
    || requestUrl.pathname === '/sw.js'
    || requestUrl.pathname === '/icon.svg'
    || requestUrl.pathname.startsWith('/assets/')
    || requestUrl.pathname.startsWith('/fonts/');
  if (!isAppAsset) {
    return;
  }
  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) {
        return cached;
      }
      return fetch(request).then((response) => {
        if (!response.ok) {
          return response;
        }
        return caches.open(CACHE_NAME).then((cache) => {
          cache.put(request, response.clone());
          return response;
        });
      });
    })
  );
});
