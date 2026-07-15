const CACHE_NAME = 'vocal-practice-shell-v3';
const PIANO_SAMPLE_BANK = [
  '/audio/piano/kawai-c2.mp3',
  '/audio/piano/kawai-fs2.mp3',
  '/audio/piano/kawai-c3.mp3',
  '/audio/piano/kawai-fs3.mp3',
  '/audio/piano/kawai-c4.mp3',
  '/audio/piano/kawai-fs4.mp3',
  '/audio/piano/kawai-c5.mp3',
  '/audio/piano/kawai-fs5.mp3',
  '/audio/piano/kawai-c6.mp3'
];
const APP_SHELL = ['/', '/manifest.webmanifest', '/fonts/NanumSquareNeo-Variable.woff2', '/icon.svg', ...PIANO_SAMPLE_BANK];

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
    || requestUrl.pathname.startsWith('/fonts/')
    || requestUrl.pathname.startsWith('/audio/piano/');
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
