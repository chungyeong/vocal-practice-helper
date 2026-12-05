import { MR_CATALOG_URL } from '../../src/catalog/mr-catalog';
import { registerPwa } from '../../src/pwa';
import { access, readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

type WorkerEventHandler = (event: unknown) => void;

async function loadServiceWorkerHarness(origin = 'https://vocal.test') {
  const worker = await readFile(new URL('../../public/sw.js', import.meta.url), 'utf8');
  const handlers = new Map<string, WorkerEventHandler>();
  const currentResponse = { source: 'current-cache' };
  const supersededResponse = { source: 'superseded-cache' };
  const networkClone = { source: 'network-clone' };
  const networkResponse = {
    source: 'network',
    ok: true,
    clone: vi.fn(() => networkClone)
  };
  const currentCache = {
    addAll: vi.fn(async (_urls: readonly string[]) => undefined),
    match: vi.fn(async (_request: unknown): Promise<typeof currentResponse | undefined> => currentResponse),
    put: vi.fn(async () => undefined)
  };
  const caches = {
    delete: vi.fn(async () => true),
    keys: vi.fn(async () => [
      'vocal-practice-shell-v2',
      'vocal-practice-shell-v3',
      'vocal-practice-shell-v4',
      'vocal-practice-shell-v5',
      'vocal-practice-shell-v6',
      'vocal-practice-shell-v7',
      'vocal-practice-shell-v8',
      'vocal-practice-shell-v9',
      'vocal-practice-shell-v10',
      'third-party-cache'
    ]),
    match: vi.fn(async () => supersededResponse),
    open: vi.fn(async () => currentCache)
  };
  const claim = vi.fn(async () => undefined);
  const fetchMock = vi.fn(async (_request: unknown) => networkResponse);

  runInNewContext(worker, {
    URL,
    caches,
    fetch: fetchMock,
    self: {
      addEventListener: (type: string, handler: WorkerEventHandler) => handlers.set(type, handler),
      clients: { claim },
      location: { origin },
      skipWaiting: vi.fn()
    }
  });

  return {
    caches,
    claim,
    currentCache,
    currentResponse,
    fetchMock,
    handlers,
    networkClone,
    networkResponse
  };
}

type CachedEntry = { source: string };
type CacheKey = string | { url: string };

// Offline worker over real named cache stores, so activation decides which stored entries stay reachable.
async function loadOfflineServiceWorkerWithCaches(
  stored: Record<string, Record<string, CachedEntry>>,
  origin = 'https://vocal.test'
) {
  const worker = await readFile(new URL('../../public/sw.js', import.meta.url), 'utf8');
  const handlers = new Map<string, WorkerEventHandler>();
  const keyOf = (request: CacheKey): string => new URL(typeof request === 'string' ? request : request.url, origin).href;
  const stores = new Map(Object.entries(stored).map(([name, entries]) => [
    name,
    new Map(Object.entries(entries).map(([path, entry]) => [keyOf(path), entry]))
  ]));
  const openStore = (name: string): Map<string, CachedEntry> => {
    const store = stores.get(name) ?? new Map<string, CachedEntry>();
    stores.set(name, store);
    return store;
  };
  const caches = {
    delete: vi.fn(async (name: string) => stores.delete(name)),
    keys: vi.fn(async () => [...stores.keys()]),
    match: vi.fn(async () => undefined),
    open: vi.fn(async (name: string) => {
      const store = openStore(name);
      return {
        addAll: vi.fn(async (_urls: readonly string[]) => undefined),
        match: vi.fn(async (request: CacheKey) => store.get(keyOf(request))),
        put: vi.fn(async (request: CacheKey, response: CachedEntry) => {
          store.set(keyOf(request), response);
        })
      };
    })
  };

  runInNewContext(worker, {
    URL,
    caches,
    fetch: vi.fn(async () => {
      throw new TypeError('offline');
    }),
    self: {
      addEventListener: (type: string, handler: WorkerEventHandler) => handlers.set(type, handler),
      clients: { claim: vi.fn(async () => undefined) },
      location: { origin },
      skipWaiting: vi.fn()
    }
  });

  return { caches, handlers, stores };
}

async function activate(handlers: Map<string, WorkerEventHandler>): Promise<void> {
  let activationWork: Promise<unknown> | undefined;
  handlers.get('activate')?.({
    waitUntil: (work: Promise<unknown>) => {
      activationWork = work;
    }
  });
  expect(activationWork).toBeDefined();
  await activationWork;
}

function dispatchFetch(
  handlers: Map<string, WorkerEventHandler>,
  request: { method: string; mode?: string; url: string }
): Promise<unknown> {
  let responseWork: Promise<unknown> | undefined;
  handlers.get('fetch')?.({
    request,
    respondWith: (work: Promise<unknown>) => {
      responseWork = work;
    }
  });
  expect(responseWork).toBeDefined();
  return responseWork!;
}

const STABLE_APP_REQUESTS = [
  ['shell root', '/'],
  ['shell document', '/index.html'],
  ['service worker', '/sw.js'],
  ['detector Worker', '/assets/pitch-detector.worker.js'],
  ['unhashed asset', '/assets/app.js'],
  ['capture Worklet', '/pitch-frame-capture.worklet.js'],
  ['manifest', '/manifest.webmanifest'],
  ['icon', '/icon.svg'],
  ['piano audio', '/audio/piano/kawai-c3.mp3'],
  ['font', '/fonts/PretendardVariable.woff2'],
  ['privacy policy stylesheet', '/privacy/privacy.css']
] as const;

// Privacy policy page: every path and query form of the static page (specs/local-vocal-practice-pwa.md).
const PRIVACY_PAGE_NAVIGATIONS = [
  '/privacy',
  '/privacy/',
  '/privacy/index.html',
  '/privacy?lang=en',
  '/privacy/?lang=en',
  '/privacy/index.html?lang=en'
] as const;

// Paths that only share the /privacy prefix stay ordinary app routes.
const PRIVACY_LOOKALIKE_NAVIGATIONS = ['/privacyfoo', '/privacy-x'] as const;

describe('PWA registration', () => {
  it('leaves the app usable when service workers are unavailable', async () => {
    await expect(registerPwa(undefined)).resolves.toBe(false);
  });

  it('registers the local service worker when supported', async () => {
    const register = vi.fn(async () => ({} as ServiceWorkerRegistration));

    await expect(registerPwa({ register })).resolves.toBe(true);
    expect(register).toHaveBeenCalledWith('/sw.js', { scope: '/' });
  });

  it('caches only same-origin app shell assets and the fixed piano bank, never user media', async () => {
    const worker = await readFile(new URL('../../public/sw.js', import.meta.url), 'utf8');

    expect(worker).toContain("requestUrl.pathname.startsWith('/assets/')");
    expect(worker).toContain("requestUrl.pathname.startsWith('/audio/piano/')");
    expect(worker).toContain("requestUrl.pathname === '/pitch-frame-capture.worklet.js'");
    expect(worker).toContain("'/pitch-frame-capture.worklet.js'");
    expect(worker).toContain("'/assets/pitch-detector.worker.js'");
    expect(worker).toContain('cache.put(request, response.clone())');
    expect(worker).not.toContain("requestUrl.pathname.startsWith('/audio/')");
    expect(worker).not.toContain('video/');
  });

  it('builds the detector worker at the stable path pre-cached by the app shell', async () => {
    const config = await readFile(new URL('../../vite.config.ts', import.meta.url), 'utf8');

    expect(config).toContain("entryFileNames: 'assets/[name].js'");
  });

  it('precaches index.html and every stable offline dependency during install', async () => {
    const { currentCache, handlers } = await loadServiceWorkerHarness();
    let installWork: Promise<unknown> | undefined;

    handlers.get('install')?.({
      waitUntil: (work: Promise<unknown>) => {
        installWork = work;
      }
    });

    expect(installWork).toBeDefined();
    await installWork;
    expect(currentCache.addAll).toHaveBeenCalledWith(expect.arrayContaining([
      '/',
      '/index.html',
      '/manifest.webmanifest',
      '/fonts/PretendardVariable.woff2',
      '/icon.svg',
      '/pitch-frame-capture.worklet.js',
      '/assets/pitch-detector.worker.js',
      '/audio/piano/kawai-c3.mp3'
    ]));
  });

  it('deletes superseded app-shell caches on activation while preserving current and unrelated caches', async () => {
    const { caches, claim, handlers } = await loadServiceWorkerHarness();
    let activationWork: Promise<unknown> | undefined;
    let resolveDeletion: ((deleted: boolean) => void) | undefined;
    const deletion = new Promise<boolean>((resolve) => {
      resolveDeletion = resolve;
    });
    caches.delete.mockImplementation(() => deletion);

    handlers.get('activate')?.({
      waitUntil: (work: Promise<unknown>) => {
        activationWork = work;
      }
    });

    expect(activationWork).toBeDefined();
    await vi.waitFor(() => expect(caches.delete).toHaveBeenCalledWith('vocal-practice-shell-v2'));
    await vi.waitFor(() => expect(caches.delete).toHaveBeenCalledWith('vocal-practice-shell-v3'));
    await vi.waitFor(() => expect(caches.delete).toHaveBeenCalledWith('vocal-practice-shell-v4'));
    await vi.waitFor(() => expect(caches.delete).toHaveBeenCalledWith('vocal-practice-shell-v5'));
    await vi.waitFor(() => expect(caches.delete).toHaveBeenCalledWith('vocal-practice-shell-v6'));
    await vi.waitFor(() => expect(caches.delete).toHaveBeenCalledWith('vocal-practice-shell-v7'));
    await vi.waitFor(() => expect(caches.delete).toHaveBeenCalledWith('vocal-practice-shell-v8'));
    expect(claim).not.toHaveBeenCalled();
    resolveDeletion?.(true);
    await activationWork;
    expect(caches.delete).toHaveBeenCalledTimes(8);
    expect(caches.delete).toHaveBeenCalledWith('vocal-practice-shell-v2');
    expect(caches.delete).toHaveBeenCalledWith('vocal-practice-shell-v3');
    expect(caches.delete).toHaveBeenCalledWith('vocal-practice-shell-v4');
    expect(caches.delete).toHaveBeenCalledWith('vocal-practice-shell-v5');
    expect(caches.delete).toHaveBeenCalledWith('vocal-practice-shell-v6');
    expect(caches.delete).toHaveBeenCalledWith('vocal-practice-shell-v7');
    expect(caches.delete).toHaveBeenCalledWith('vocal-practice-shell-v8');
    expect(caches.delete).toHaveBeenCalledWith('vocal-practice-shell-v9');
    expect(caches.delete).not.toHaveBeenCalledWith('vocal-practice-shell-v10');
    expect(caches.delete).not.toHaveBeenCalledWith('third-party-cache');
    expect(claim).toHaveBeenCalledOnce();
  });

  it('serves content-hashed assets cache-first only from the current app-shell cache', async () => {
    const {
      caches,
      currentCache,
      currentResponse,
      fetchMock,
      handlers
    } = await loadServiceWorkerHarness();
    const request = {
      method: 'GET',
      url: 'https://vocal.test/assets/app-AbCd1234.js'
    };

    await expect(dispatchFetch(handlers, request)).resolves.toBe(currentResponse);
    expect(caches.open).toHaveBeenCalledWith('vocal-practice-shell-v10');
    expect(currentCache.match).toHaveBeenCalledWith(request);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(caches.match).not.toHaveBeenCalled();
  });

  it('fetches and caches a content-hashed asset after a cache miss', async () => {
    const {
      currentCache,
      fetchMock,
      handlers,
      networkResponse
    } = await loadServiceWorkerHarness();
    const request = {
      method: 'GET',
      url: 'https://vocal.test/assets/app-AbCd1234.css'
    };
    currentCache.match.mockResolvedValueOnce(undefined);

    await expect(dispatchFetch(handlers, request)).resolves.toBe(networkResponse);
    expect(currentCache.match).toHaveBeenCalledWith(request);
    expect(fetchMock).toHaveBeenCalledWith(request);
    expect(currentCache.match.mock.invocationCallOrder[0])
      .toBeLessThan(fetchMock.mock.invocationCallOrder[0]);
    expect(currentCache.put).toHaveBeenCalledWith(request, expect.anything());
  });

  it.each(STABLE_APP_REQUESTS)(
    'revalidates the stable %s request before consulting its cache',
    async (_label, pathname) => {
      const {
        currentCache,
        fetchMock,
        handlers,
        networkResponse
      } = await loadServiceWorkerHarness();
      const request = {
        method: 'GET',
        url: `https://vocal.test${pathname}`
      };

      await expect(dispatchFetch(handlers, request)).resolves.toBe(networkResponse);
      expect(fetchMock).toHaveBeenCalledWith(request);
      expect(currentCache.match).not.toHaveBeenCalled();
      expect(currentCache.put).toHaveBeenCalledWith(request, expect.anything());
    }
  );

  it.each(STABLE_APP_REQUESTS)(
    'falls back to the cached stable %s response when the network fails',
    async (_label, pathname) => {
      const {
        currentCache,
        currentResponse,
        fetchMock,
        handlers
      } = await loadServiceWorkerHarness();
      const request = {
        method: 'GET',
        url: `https://vocal.test${pathname}`
      };
      fetchMock.mockRejectedValueOnce(new TypeError('offline'));

      await expect(dispatchFetch(handlers, request)).resolves.toBe(currentResponse);
      expect(fetchMock).toHaveBeenCalledWith(request);
      expect(currentCache.match).toHaveBeenCalledWith(request);
      expect(fetchMock.mock.invocationCallOrder[0])
        .toBeLessThan(currentCache.match.mock.invocationCallOrder[0]);
    }
  );

  it('serves an offline query-string navigation from cached index.html on local HTTP', async () => {
    const origin = 'http://127.0.0.1:4175';
    const {
      currentCache,
      currentResponse,
      fetchMock,
      handlers
    } = await loadServiceWorkerHarness(origin);
    const request = {
      method: 'GET',
      mode: 'navigate',
      url: `${origin}/?pitchPipeline=next`
    };
    fetchMock.mockRejectedValueOnce(new TypeError('offline'));
    currentCache.match
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(currentResponse);

    await expect(dispatchFetch(handlers, request)).resolves.toBe(currentResponse);
    expect(fetchMock).toHaveBeenCalledWith(request);
    expect(currentCache.match).toHaveBeenNthCalledWith(1, request);
    expect(currentCache.match).toHaveBeenNthCalledWith(2, '/index.html');
    expect(fetchMock.mock.invocationCallOrder[0])
      .toBeLessThan(currentCache.match.mock.invocationCallOrder[0]);
  });

  it('rejects an offline asset-looking navigation without using the app-shell fallback', async () => {
    const {
      currentCache,
      fetchMock,
      handlers
    } = await loadServiceWorkerHarness();
    const request = {
      method: 'GET',
      mode: 'navigate',
      url: 'https://vocal.test/assets/missing.js'
    };
    const networkError = new TypeError('offline');
    fetchMock.mockRejectedValueOnce(networkError);
    currentCache.match.mockResolvedValueOnce(undefined);

    await expect(dispatchFetch(handlers, request)).rejects.toBe(networkError);
    expect(fetchMock).toHaveBeenCalledWith(request);
    expect(currentCache.match).toHaveBeenCalledOnce();
    expect(currentCache.match).toHaveBeenCalledWith(request);
    expect(currentCache.match).not.toHaveBeenCalledWith('/index.html');
  });

  // Redesign 2026-11 §7 R2-3d 앱 읽기: the app reads the popular-song list from the catalog Pages project, and the worker passes it on.
  it('leaves the popular-song list file to the network: the worker answers no request for it and caches none', async () => {
    const { currentCache, fetchMock, handlers } = await loadServiceWorkerHarness();
    let answered = 0;
    const request = { method: 'GET', mode: 'cors', url: MR_CATALOG_URL };

    handlers.get('fetch')?.({ request, respondWith: () => { answered += 1; } });
    handlers.get('fetch')?.({ request: { ...request, url: `${request.url}?v=2` }, respondWith: () => { answered += 1; } });

    expect(answered).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(currentCache.put).not.toHaveBeenCalled();
    // The same harness does answer the app shell, so a worker that answered everything would have shown above.
    expect(dispatchFetch(handlers, { method: 'GET', mode: 'navigate', url: 'https://vocal.test/' })).toBeDefined();
  });

  // Redesign 2026-11 §12-3 AC8: the YouTube thumbnail request (a cross-origin image) is neither answered nor cached by the worker.
  it.each([
    ['the thumbnail url', 'https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg'],
    ['a thumbnail url with a query string', 'https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg?v=2'],
    ['a plain-http thumbnail url', 'http://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg']
  ])('leaves %s to the network: the worker answers no request for it and caches none', async (_name, url) => {
    const { currentCache, fetchMock, handlers } = await loadServiceWorkerHarness();
    let answered = 0;

    handlers.get('fetch')?.({ request: { method: 'GET', mode: 'no-cors', url }, respondWith: () => { answered += 1; } });
    handlers.get('fetch')?.({ request: { method: 'GET', mode: 'cors', url }, respondWith: () => { answered += 1; } });
    // A worker that caches in the background (no respondWith) acts a few promise ticks later, so wait them out.
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(answered).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(currentCache.put).not.toHaveBeenCalled();
    expect(currentCache.addAll).not.toHaveBeenCalled();
    // The same harness does answer the app shell, so a worker that answered everything would have shown above.
    expect(dispatchFetch(handlers, { method: 'GET', mode: 'navigate', url: 'https://vocal.test/' })).toBeDefined();
  });

  it.each(PRIVACY_PAGE_NAVIGATIONS)(
    'passes the online %s navigation to the network for the privacy page itself',
    async (pathname) => {
      const {
        currentCache,
        fetchMock,
        handlers,
        networkClone,
        networkResponse
      } = await loadServiceWorkerHarness();
      const request = {
        method: 'GET',
        mode: 'navigate',
        url: `https://vocal.test${pathname}`
      };

      await expect(dispatchFetch(handlers, request)).resolves.toBe(networkResponse);
      expect(fetchMock).toHaveBeenCalledOnce();
      expect(fetchMock).toHaveBeenCalledWith(request);
      expect(currentCache.match).not.toHaveBeenCalled();
      expect(currentCache.put).toHaveBeenCalledOnce();
      expect(currentCache.put).toHaveBeenCalledWith(request, networkClone);
    }
  );

  it.each(PRIVACY_PAGE_NAVIGATIONS)(
    'serves the cached privacy page for an offline %s navigation',
    async (pathname) => {
      const {
        currentCache,
        currentResponse,
        fetchMock,
        handlers
      } = await loadServiceWorkerHarness();
      const request = {
        method: 'GET',
        mode: 'navigate',
        url: `https://vocal.test${pathname}`
      };
      fetchMock.mockRejectedValueOnce(new TypeError('offline'));

      await expect(dispatchFetch(handlers, request)).resolves.toBe(currentResponse);
      expect(currentCache.match).toHaveBeenCalledWith(request);
      expect(currentCache.match).not.toHaveBeenCalledWith('/index.html');
    }
  );

  it.each(PRIVACY_PAGE_NAVIGATIONS)(
    'serves the privacy page cached at /privacy/ for an offline %s navigation it has not cached itself',
    async (pathname) => {
      const { currentCache, fetchMock, handlers } = await loadServiceWorkerHarness();
      const cachedPage = { source: 'cached-privacy-page' };
      const appShell = { source: 'cached-app-shell' };
      const request = {
        method: 'GET',
        mode: 'navigate',
        url: `https://vocal.test${pathname}`
      };
      fetchMock.mockRejectedValueOnce(new TypeError('offline'));
      currentCache.match.mockImplementation(async (key: unknown) => {
        if (key === '/privacy/') {
          return cachedPage;
        }
        return key === '/index.html' ? appShell : undefined;
      });

      await expect(dispatchFetch(handlers, request)).resolves.toBe(cachedPage);
      expect(currentCache.match).not.toHaveBeenCalledWith('/index.html');
    }
  );

  it.each(PRIVACY_PAGE_NAVIGATIONS)(
    'rejects an offline %s navigation without a cached privacy page instead of answering with the app shell',
    async (pathname) => {
      const { currentCache, fetchMock, handlers } = await loadServiceWorkerHarness();
      const appShell = { source: 'cached-app-shell' };
      const request = {
        method: 'GET',
        mode: 'navigate',
        url: `https://vocal.test${pathname}`
      };
      const networkError = new TypeError('offline');
      fetchMock.mockRejectedValueOnce(networkError);
      currentCache.match.mockImplementation(async (key: unknown) => (
        key === '/index.html' ? appShell : undefined
      ));

      await expect(dispatchFetch(handlers, request)).rejects.toBe(networkError);
      expect(currentCache.match).toHaveBeenCalledWith(request);
      expect(currentCache.match).not.toHaveBeenCalledWith('/index.html');
    }
  );

  // The v8 worker answered /privacy* navigations with the SPA fallback and cached that app shell under the
  // privacy keys; the next cache version must leave none of it reachable.
  it.each(PRIVACY_PAGE_NAVIGATIONS)(
    'never serves an app shell a superseded cache stored under the privacy keys for an offline %s navigation',
    async (pathname) => {
      const appShell = { source: 'superseded-app-shell' };
      const { caches, handlers, stores } = await loadOfflineServiceWorkerWithCaches({
        'vocal-practice-shell-v8': {
          '/': appShell,
          '/index.html': appShell,
          '/privacy': appShell,
          '/privacy/': appShell,
          '/privacy/index.html': appShell,
          [pathname]: appShell
        }
      });

      await activate(handlers);

      expect(caches.delete).toHaveBeenCalledWith('vocal-practice-shell-v8');
      expect(stores.has('vocal-practice-shell-v8')).toBe(false);
      const request = {
        method: 'GET',
        mode: 'navigate',
        url: `https://vocal.test${pathname}`
      };
      await expect(dispatchFetch(handlers, request)).rejects.toThrow('offline');
    }
  );

  it.each(PRIVACY_LOOKALIKE_NAVIGATIONS)(
    'keeps the app-shell fallback for the offline %s navigation that only shares the privacy prefix',
    async (pathname) => {
      const { currentCache, fetchMock, handlers } = await loadServiceWorkerHarness();
      const appShell = { source: 'cached-app-shell' };
      const request = {
        method: 'GET',
        mode: 'navigate',
        url: `https://vocal.test${pathname}`
      };
      fetchMock.mockRejectedValueOnce(new TypeError('offline'));
      currentCache.match.mockImplementation(async (key: unknown) => (
        key === '/index.html' ? appShell : undefined
      ));

      await expect(dispatchFetch(handlers, request)).resolves.toBe(appShell);
      expect(currentCache.match).toHaveBeenNthCalledWith(1, request);
      expect(currentCache.match).toHaveBeenNthCalledWith(2, '/index.html');
      expect(currentCache.match).not.toHaveBeenCalledWith('/privacy/');
    }
  );

  it('declares a local install icon for the standalone PWA', async () => {
    const manifest = JSON.parse(await readFile(new URL('../../public/manifest.webmanifest', import.meta.url), 'utf8')) as {
      name?: string;
      short_name?: string;
      icons?: Array<{ src: string; purpose?: string }>;
    };

    expect(manifest.name).toBe('Vocal Drill');
    expect(manifest.short_name).toBe('Vocal Drill');
    expect(manifest.icons).toEqual(expect.arrayContaining([
      expect.objectContaining({ src: '/icon.svg', purpose: 'any maskable' })
    ]));
  });

  // Redesign 2026-11 §7 R2-2: only the Android app receives shares; the web build is no Web Share Target.
  it('declares no share target for the web app', async () => {
    const manifest = JSON.parse(await readFile(new URL('../../public/manifest.webmanifest', import.meta.url), 'utf8')) as Record<string, unknown>;

    expect(Object.keys(manifest)).not.toContain('share_target');
    expect(JSON.stringify(manifest)).not.toMatch(/share/i);
  });

  it('shows a static local preparation state before asynchronous app bootstrap replaces it', async () => {
    const index = await readFile(new URL('../../index.html', import.meta.url), 'utf8');

    expect(index).toContain('data-boot-screen');
    expect(index).toContain('<title>Vocal Drill</title>');
    expect(index).toContain('<p class="boot-wordmark">Vocal Drill</p>');
    expect(index).toContain('연습을 준비하고 있어요.');
  });

  it('ships a documented CC0 Kawai piano bank without a runtime remote-audio dependency', async () => {
    const pianoRoot = new URL('../../public/audio/piano/', import.meta.url);
    const notice = await readFile(new URL('NOTICE.md', pianoRoot), 'utf8');
    const license = await readFile(new URL('LICENSE-CC0-1.0.txt', pianoRoot), 'utf8');
    const engine = await readFile(new URL('../../src/audio/warmup-engine.ts', import.meta.url), 'utf8');

    expect(notice).toContain('CC0-1.0');
    expect(notice).toContain('dfcf4a4918771eee884b96ad4493de82ef84daf6');
    expect(license).toContain('CC0 1.0 Universal');
    expect(engine).toContain("'./audio/piano/kawai-c3.mp3'");
    expect(engine).not.toContain('http://');
    expect(engine).not.toContain('https://');
    await Promise.all(['c2', 'fs2', 'c3', 'fs3', 'c4', 'fs4', 'c5', 'fs5', 'c6'].map(
      (note) => expect(access(new URL(`kawai-${note}.mp3`, pianoRoot))).resolves.toBeUndefined()
    ));
  });

  it('ships production dependency notices with the deployed application', async () => {
    const notices = await readFile(
      new URL('../../public/THIRD_PARTY_NOTICES.txt', import.meta.url),
      'utf8'
    );

    expect(notices).toContain('Pitchy 4.1.0');
    expect(notices).toContain('Copyright 2018-2021 Ian Johnson');
    expect(notices).toContain('fft.js 4.0.4');
    expect(notices).toContain('Copyright Fedor Indutny, 2017.');
    // MIT texts of Pitchy, fft.js, @capacitor/core and @capacitor-community/admob (Native app ads 10), and of
    // @capacitor/share, @capacitor/filesystem and ionfilesystem-android (redesign 2026-11 share amendment), plus the
    // SIL Open Font License text of Pretendard (redesign §12-1), which carries the same phrase.
    expect(notices.match(/Permission is hereby granted/g)).toHaveLength(8);
    expect(notices).toContain('SIL OPEN FONT LICENSE Version 1.1');
  });
});
