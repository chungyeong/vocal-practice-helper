const CACHE_NAME = 'vocal-practice-shell-v9';
const PITCH_CAPTURE_WORKLET = '/pitch-frame-capture.worklet.js';
const PITCH_DETECTOR_WORKER = '/assets/pitch-detector.worker.js';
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
// The static privacy policy page answers to each of these paths and is never replaced with the app shell.
const PRIVACY_PAGE = '/privacy/';
const PRIVACY_PAGE_PATHS = ['/privacy', PRIVACY_PAGE, '/privacy/index.html'];
const PRIVACY_STYLESHEET = '/privacy/privacy.css';
const APP_SHELL = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/fonts/NanumSquareNeo-Variable.woff2',
  '/icon.svg',
  PITCH_CAPTURE_WORKLET,
  PITCH_DETECTOR_WORKER,
  ...PIANO_SAMPLE_BANK
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((cacheNames) => Promise.all(
        cacheNames
          .filter((cacheName) => cacheName.startsWith('vocal-practice-shell-') && cacheName !== CACHE_NAME)
          .map((cacheName) => caches.delete(cacheName))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const requestUrl = new URL(request.url);
  if (request.method !== 'GET' || requestUrl.origin !== self.location.origin) {
    return;
  }
  const isNavigation = request.mode === 'navigate';
  const isPrivacyPage = PRIVACY_PAGE_PATHS.includes(requestUrl.pathname);
  const isContentHashedAsset =
    /^\/assets\/[^/]+-[A-Za-z0-9_-]{8}\.[A-Za-z0-9]+$/
    .test(requestUrl.pathname);
  const isAssetLookingPath =
    /^\/(?:assets|audio|fonts)\//.test(requestUrl.pathname)
    || /\.[A-Za-z0-9]+$/.test(requestUrl.pathname);
  const isStableAppResource = requestUrl.pathname === '/'
    || requestUrl.pathname === '/index.html'
    || requestUrl.pathname === '/manifest.webmanifest'
    || requestUrl.pathname === '/sw.js'
    || requestUrl.pathname === '/icon.svg'
    || requestUrl.pathname === '/pitch-frame-capture.worklet.js'
    || requestUrl.pathname === PRIVACY_STYLESHEET
    || (requestUrl.pathname.startsWith('/assets/') && !isContentHashedAsset)
    || requestUrl.pathname.startsWith('/fonts/')
    || requestUrl.pathname.startsWith('/audio/piano/');
  if (!isNavigation && !isContentHashedAsset && !isStableAppResource) {
    return;
  }
  event.respondWith(
    caches.open(CACHE_NAME).then((cache) => {
      if (isContentHashedAsset) {
        return cacheFirst(cache, request);
      }
      return networkFirst(cache, request, navigationFallback(isNavigation, isPrivacyPage, isAssetLookingPath));
    })
  );
});

function navigationFallback(isNavigation, isPrivacyPage, isAssetLookingPath) {
  if (!isNavigation) {
    return undefined;
  }
  if (isPrivacyPage) {
    return PRIVACY_PAGE;
  }
  return isAssetLookingPath ? undefined : '/index.html';
}

function cacheFirst(cache, request) {
  return cache.match(request).then((cached) => (
    cached || fetchAndCache(cache, request)
  ));
}

function networkFirst(cache, request, fallbackUrl) {
  return fetchAndCache(cache, request).catch((networkError) => (
    cache.match(request).then((cached) => {
      if (cached) {
        return cached;
      }
      if (!fallbackUrl) {
        throw networkError;
      }
      return cache.match(fallbackUrl).then((fallback) => {
        if (fallback) {
          return fallback;
        }
        throw networkError;
      });
    })
  ));
}

function fetchAndCache(cache, request) {
  return fetch(request).then((response) => {
    if (!response.ok) {
      return response;
    }
    return cache.put(request, response.clone()).then(() => response);
  });
}
