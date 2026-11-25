import { PLAY_STORE_URL, clearShareCache, createSharePort, type ShareEnvironment, type ShareRequest } from '../../src/share/share-port';

// The share port (redesign 2026-11 share revision, common part S1): the Android path goes through the Capacitor
// bridge's nativePromise to the Filesystem and Share plugins, the web path uses Web Share or a download.

const MIB = 1024 * 1024;

interface NativeCall {
  plugin: string;
  method: string;
  options: Record<string, unknown>;
}

interface FakeBridgeOptions {
  /** Plugins the bridge reports; both by default. */
  plugins?: string[];
  /** Pretend the cache already holds a share folder. */
  existingFolder?: boolean;
  /** Called before each call; its rejection is the call's answer. */
  intercept?: (call: NativeCall) => Promise<void> | void;
}

function bytesToBase64Strict(base64: string): Uint8Array {
  // The plugin decodes each chunk on its own, so every chunk must be valid base64 by itself.
  expect(base64).toMatch(/^[A-Za-z0-9+/]*={0,2}$/);
  expect(base64.length % 4).toBe(0);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

/** A nativePromise that reproduces what the real Filesystem and Share plugins answer. */
function fakeBridge(options: FakeBridgeOptions = {}) {
  const calls: NativeCall[] = [];
  const folders = new Set<string>(options.existingFolder ? ['share'] : []);
  const files = new Map<string, Uint8Array[]>();
  const shared: Array<{ options: Record<string, unknown>; bytes: Uint8Array | null }> = [];
  const plugins = options.plugins ?? ['Filesystem', 'Share'];

  const nativePromise = async (plugin: string, method: string, callOptions: Record<string, unknown>): Promise<unknown> => {
    const call = { plugin, method, options: callOptions };
    calls.push(call);
    await options.intercept?.(call);
    if (plugin === 'Filesystem') {
      expect(callOptions.directory).toBe('CACHE');
      const path = callOptions.path as string;
      if (method === 'rmdir') {
        if (!folders.has(path)) {
          throw new Error(`'rmdir' failed because file at '${path}' does not exist.`);
        }
        folders.delete(path);
        for (const key of [...files.keys()]) {
          if (key.startsWith(`${path}/`)) {
            files.delete(key);
          }
        }
        return undefined;
      }
      if (method === 'writeFile') {
        const parent = path.slice(0, path.lastIndexOf('/'));
        if (!folders.has(parent)) {
          if (callOptions.recursive !== true) {
            throw new Error('Missing parent directory');
          }
          folders.add(parent);
        }
        files.set(path, [bytesToBase64Strict(callOptions.data as string)]);
        return { uri: `file:///data/user/0/com.vocaldrill.app/cache/${path}` };
      }
      if (method === 'appendFile') {
        const chunks = files.get(path);
        if (!chunks) {
          throw new Error(`'appendFile' failed because file at '${path}' does not exist.`);
        }
        chunks.push(bytesToBase64Strict(callOptions.data as string));
        return null;
      }
      throw new Error(`unexpected Filesystem.${method}`);
    }
    if (plugin === 'Share' && method === 'share') {
      const filesToShare = callOptions.files as string[];
      for (const uri of filesToShare) {
        if (!uri.startsWith('file://')) {
          throw new Error('Only file:// urls are supported');
        }
      }
      const path = filesToShare[0].replace('file:///data/user/0/com.vocaldrill.app/cache/', '');
      const chunks = files.get(path);
      shared.push({ options: callOptions, bytes: chunks ? concat(chunks) : null });
      return { activityType: 'x' };
    }
    throw new Error(`unexpected ${plugin}.${method}`);
  };

  return {
    calls,
    files,
    shared,
    capacitor: {
      isPluginAvailable: (name: string) => plugins.includes(name),
      nativePromise
    }
  };
}

function concat(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const all = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    all.set(chunk, offset);
    offset += chunk.length;
  }
  return all;
}

/** Bytes that differ from position to position, so a misplaced chunk shows. */
function patternBytes(length: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(length));
  let state = 12345;
  for (let index = 0; index < length; index += 1) {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    bytes[index] = (state >> 16) & 0xff;
  }
  return bytes;
}

// Millions of bytes: a byte-wise toEqual would be slow, so the arrays are compared as buffers.
function expectSameBytes(actual: Uint8Array | null, expected: Uint8Array): void {
  expect(actual).not.toBeNull();
  expect(Buffer.from(actual ?? new Uint8Array(0)).equals(Buffer.from(expected))).toBe(true);
}

function requestOf(blob: Blob, overrides: Partial<ShareRequest> = {}): ShareRequest {
  return { file: blob, fileName: 'vocal-drill-range-20261125.png', mimeType: 'image/png', text: `내 음역 ${PLAY_STORE_URL}`, title: '내 음역', ...overrides };
}

function androidEnvironment(capacitor: unknown): ShareEnvironment {
  return {
    capacitor,
    navigator: {},
    document: { createElement: () => { throw new Error('the Android path must not touch the document'); }, body: { append: () => undefined } },
    url: { createObjectURL: () => { throw new Error('the Android path must not make an object URL'); }, revokeObjectURL: () => undefined },
    setTimeout: () => 0
  } as unknown as ShareEnvironment;
}

function names(calls: NativeCall[]): string[] {
  return calls.map((call) => `${call.plugin}.${call.method}`);
}

describe('PLAY_STORE_URL', () => {
  it('is the Play Store address of the app', () => {
    expect(PLAY_STORE_URL).toBe('https://play.google.com/store/apps/details?id=com.vocaldrill.app');
  });
});

describe('the Android path', () => {
  it('clears share/, writes the file into the cache, and shares the uri that writeFile returned', async () => {
    const bridge = fakeBridge({ existingFolder: true });
    const port = createSharePort(androidEnvironment(bridge.capacitor));
    const request = requestOf(new Blob([patternBytes(1000)]));

    await expect(port.share(request)).resolves.toBe('shared');

    expect(bridge.calls).toEqual([
      { plugin: 'Filesystem', method: 'rmdir', options: { path: 'share', directory: 'CACHE', recursive: true } },
      expect.objectContaining({ plugin: 'Filesystem', method: 'writeFile', options: expect.objectContaining({ path: 'share/vocal-drill-range-20261125.png', directory: 'CACHE', recursive: true }) }),
      {
        plugin: 'Share',
        method: 'share',
        options: {
          title: '내 음역',
          text: `내 음역 ${PLAY_STORE_URL}`,
          files: ['file:///data/user/0/com.vocaldrill.app/cache/share/vocal-drill-range-20261125.png'],
          dialogTitle: '내 음역'
        }
      }
    ]);
    expectSameBytes(bridge.shared[0].bytes, patternBytes(1000));
  });

  it('succeeds on a fresh install, where rmdir rejects because share/ does not exist yet', async () => {
    const bridge = fakeBridge({ existingFolder: false });
    const port = createSharePort(androidEnvironment(bridge.capacitor));

    await expect(port.share(requestOf(new Blob([patternBytes(10)])))).resolves.toBe('shared');

    expect(names(bridge.calls)).toEqual(['Filesystem.rmdir', 'Filesystem.writeFile', 'Share.share']);
  });

  it('rethrows an rmdir rejection that is not "does not exist", and shares nothing', async () => {
    const bridge = fakeBridge({
      existingFolder: true,
      intercept: (call) => {
        if (call.method === 'rmdir') {
          throw new Error('Permission denied');
        }
      }
    });
    const port = createSharePort(androidEnvironment(bridge.capacitor));

    await expect(port.share(requestOf(new Blob([patternBytes(10)])))).rejects.toThrow('Permission denied');

    expect(names(bridge.calls)).toEqual(['Filesystem.rmdir']);
  });

  it('keeps the file name inside share/ and replaces the earlier files of a former share', async () => {
    const bridge = fakeBridge({ existingFolder: true });
    bridge.files.set('share/old.png', [new Uint8Array([1])]);
    const port = createSharePort(androidEnvironment(bridge.capacitor));

    await port.share(requestOf(new Blob([patternBytes(10)]), { fileName: 'take.mp4', mimeType: 'video/mp4' }));

    expect([...bridge.files.keys()]).toEqual(['share/take.mp4']);
  });

  describe('chunks of 1 MiB', () => {
    it.each([
      ['exactly 1 MiB', MIB, ['writeFile']],
      ['1 MiB + 1 byte', MIB + 1, ['writeFile', 'appendFile']],
      ['2.5 MiB', Math.floor(2.5 * MIB), ['writeFile', 'appendFile', 'appendFile']],
      ['exactly 2 MiB', 2 * MIB, ['writeFile', 'appendFile']],
      ['one byte', 1, ['writeFile']]
    ])('%s: writes %j and the bytes survive the round trip', async (_label, size, writes) => {
      const bridge = fakeBridge();
      const port = createSharePort(androidEnvironment(bridge.capacitor));
      const bytes = patternBytes(size);

      await expect(port.share(requestOf(new Blob([bytes])))).resolves.toBe('shared');

      expect(bridge.calls.filter((call) => call.plugin === 'Filesystem' && call.method !== 'rmdir').map((call) => call.method)).toEqual(writes);
      for (const call of bridge.calls.filter((entry) => entry.method === 'writeFile' || entry.method === 'appendFile')) {
        expect(call.options.directory).toBe('CACHE');
        expect(call.options.path).toBe('share/vocal-drill-range-20261125.png');
        // A chunk is at most 1 MiB of bytes: base64 of 1,048,576 bytes is 1,398,104 characters.
        expect((call.options.data as string).length).toBeLessThanOrEqual(Math.ceil(MIB / 3) * 4);
      }
      expect(bridge.calls.filter((call) => call.method === 'appendFile').every((call) => call.options.recursive === undefined)).toBe(true);
      expectSameBytes(bridge.shared[0].bytes, bytes);
    });

    it('encodes a 1 MiB chunk, which would throw RangeError if the byte array were spread into fromCharCode', async () => {
      const bytes = patternBytes(MIB);
      expect(() => String.fromCharCode(...bytes)).toThrow(RangeError);
      const bridge = fakeBridge();
      const port = createSharePort(androidEnvironment(bridge.capacitor));

      await expect(port.share(requestOf(new Blob([bytes])))).resolves.toBe('shared');

      expectSameBytes(bridge.shared[0].bytes, bytes);
    });

    it('fails on an empty blob without touching the bridge', async () => {
      const bridge = fakeBridge();
      const port = createSharePort(androidEnvironment(bridge.capacitor));

      await expect(port.share(requestOf(new Blob([])))).rejects.toThrow();

      expect(bridge.calls).toEqual([]);
    });
  });

  describe('cancel', () => {
    it.each([['Share canceled'], ["Can't share while sharing is in progress"]])('gives cancelled when Share rejects "%s"', async (message) => {
      const bridge = fakeBridge({
        intercept: (call) => {
          if (call.plugin === 'Share') {
            throw new Error(message);
          }
        }
      });
      const port = createSharePort(androidEnvironment(bridge.capacitor));

      await expect(port.share(requestOf(new Blob([patternBytes(10)])))).resolves.toBe('cancelled');
    });

    it('gives cancelled when the bridge rejects with a plain object that carries the message', async () => {
      const bridge = fakeBridge({
        intercept: (call) => {
          if (call.plugin === 'Share') {
            throw { message: 'Share canceled' };
          }
        }
      });
      const port = createSharePort(androidEnvironment(bridge.capacitor));

      await expect(port.share(requestOf(new Blob([patternBytes(10)])))).resolves.toBe('cancelled');
    });

    it('does not take a cancel message from a Filesystem call for a cancel', async () => {
      const bridge = fakeBridge({
        intercept: (call) => {
          if (call.method === 'writeFile') {
            throw new Error('Share canceled');
          }
        }
      });
      const port = createSharePort(androidEnvironment(bridge.capacitor));

      await expect(port.share(requestOf(new Blob([patternBytes(10)])))).rejects.toThrow('Share canceled');
    });
  });

  describe('abort', () => {
    it('makes no bridge call and gives cancelled when the signal is aborted before the start', async () => {
      const bridge = fakeBridge();
      const port = createSharePort(androidEnvironment(bridge.capacitor));
      const controller = new AbortController();
      controller.abort();

      await expect(port.share(requestOf(new Blob([patternBytes(10)])), controller.signal)).resolves.toBe('cancelled');

      expect(bridge.calls).toEqual([]);
    });

    it.each([
      ['rmdir', ['Filesystem.rmdir']],
      ['writeFile', ['Filesystem.rmdir', 'Filesystem.writeFile']],
      ['the first appendFile', ['Filesystem.rmdir', 'Filesystem.writeFile', 'Filesystem.appendFile']],
      ['the last appendFile', ['Filesystem.rmdir', 'Filesystem.writeFile', 'Filesystem.appendFile', 'Filesystem.appendFile']]
    ])('stops every later call, Share included, and gives cancelled when aborted during %s', async (during, expected) => {
      const controller = new AbortController();
      const bridge = fakeBridge({
        existingFolder: true,
        intercept: (call) => {
          const seen = names(bridge.calls);
          if (call.method === during || (during === 'the first appendFile' && call.method === 'appendFile' && seen.filter((name) => name === 'Filesystem.appendFile').length === 1) || (during === 'the last appendFile' && call.method === 'appendFile' && seen.filter((name) => name === 'Filesystem.appendFile').length === 2)) {
            controller.abort();
          }
        }
      });
      const port = createSharePort(androidEnvironment(bridge.capacitor));

      await expect(port.share(requestOf(new Blob([patternBytes(Math.floor(2.5 * MIB))])), controller.signal)).resolves.toBe('cancelled');

      expect(names(bridge.calls)).toEqual(expected);
      expect(bridge.shared).toEqual([]);
    });

    it('leaves the folder as it is: no rmdir or deleteFile after an abort', async () => {
      const controller = new AbortController();
      const bridge = fakeBridge({
        intercept: (call) => {
          if (call.method === 'writeFile') {
            controller.abort();
          }
        }
      });
      const port = createSharePort(androidEnvironment(bridge.capacitor));

      await port.share(requestOf(new Blob([patternBytes(10)])), controller.signal);

      expect(names(bridge.calls).filter((name) => name === 'Filesystem.rmdir')).toHaveLength(1);
      expect(names(bridge.calls)).not.toContain('Filesystem.deleteFile');
    });
  });

  describe('failure', () => {
    it.each([['Filesystem'], ['Share']])('throws, and does not fall back to the web path, when the %s plugin is missing', async (missing) => {
      const bridge = fakeBridge({ plugins: ['Filesystem', 'Share'].filter((name) => name !== missing) });
      const environment = androidEnvironment(bridge.capacitor);
      const port = createSharePort(environment);

      await expect(port.share(requestOf(new Blob([patternBytes(10)])))).rejects.toThrow(missing);

      expect(bridge.calls).toEqual([]);
    });

    it('throws, with no bridge call, when the bridge cannot report its plugins', async () => {
      const bridge = fakeBridge();
      // The bridge answers every call normally, so only the missing isPluginAvailable can make the share fail.
      const answering = vi.fn(bridge.capacitor.nativePromise);
      const port = createSharePort(androidEnvironment({ nativePromise: answering }));

      await expect(port.share(requestOf(new Blob([patternBytes(10)])))).rejects.toThrow();

      expect(answering).not.toHaveBeenCalled();
      expect(bridge.shared).toEqual([]);
    });

    it.each([['writeFile'], ['appendFile'], ['share']])('throws the bridge error of %s', async (method) => {
      const bridge = fakeBridge({
        intercept: (call) => {
          if (call.method === method) {
            throw new Error(`boom ${method}`);
          }
        }
      });
      const port = createSharePort(androidEnvironment(bridge.capacitor));

      await expect(port.share(requestOf(new Blob([patternBytes(MIB + 1)])))).rejects.toThrow(`boom ${method}`);
    });

    it('throws when writeFile answers without a uri, and shares nothing', async () => {
      const bridge = fakeBridge();
      const wrapped = {
        isPluginAvailable: bridge.capacitor.isPluginAvailable,
        nativePromise: async (plugin: string, method: string, options: Record<string, unknown>) => {
          const answer = await bridge.capacitor.nativePromise(plugin, method, options);
          return method === 'writeFile' ? {} : answer;
        }
      };
      const port = createSharePort(androidEnvironment(wrapped));

      await expect(port.share(requestOf(new Blob([patternBytes(10)])))).rejects.toThrow();

      expect(bridge.shared).toEqual([]);
    });
  });

  it('never deletes anything after Share', async () => {
    const bridge = fakeBridge({ existingFolder: true });
    const port = createSharePort(androidEnvironment(bridge.capacitor));

    await port.share(requestOf(new Blob([patternBytes(MIB + 5)])));

    const shareIndex = names(bridge.calls).indexOf('Share.share');
    expect(shareIndex).toBe(bridge.calls.length - 1);
    expect(names(bridge.calls).slice(shareIndex + 1)).toEqual([]);
    expect(bridge.files.has('share/vocal-drill-range-20261125.png')).toBe(true);
  });

  it('keeps the file after a cancelled Share as well', async () => {
    const bridge = fakeBridge({
      intercept: (call) => {
        if (call.plugin === 'Share') {
          throw new Error('Share canceled');
        }
      }
    });
    const port = createSharePort(androidEnvironment(bridge.capacitor));

    await port.share(requestOf(new Blob([patternBytes(10)])));

    expect(names(bridge.calls).filter((name) => name === 'Filesystem.rmdir' || name === 'Filesystem.deleteFile')).toEqual(['Filesystem.rmdir']);
    expect(names(bridge.calls).at(-1)).toBe('Share.share');
  });
});

interface WebFakes {
  environment: ShareEnvironment;
  shareCalls: unknown[];
  clicks: Array<{ href: string; download: string }>;
  revoked: string[];
  timers: Array<{ handler: () => void; ms: number }>;
}

function webEnvironment(navigatorFake: Record<string, unknown>, capacitor?: unknown): WebFakes {
  const shareCalls: unknown[] = [];
  const clicks: WebFakes['clicks'] = [];
  const revoked: string[] = [];
  const timers: WebFakes['timers'] = [];
  const environment = {
    capacitor,
    navigator: {
      ...navigatorFake,
      share: navigatorFake.share
        ? async (data: unknown) => {
            shareCalls.push(data);
            return (navigatorFake.share as (data: unknown) => Promise<void>)(data);
          }
        : undefined
    },
    document: {
      createElement: () => {
        const anchor = { href: '', download: '', click: () => clicks.push({ href: anchor.href, download: anchor.download }), remove: () => undefined };
        return anchor;
      },
      body: { append: () => undefined }
    },
    url: { createObjectURL: () => 'blob:fake-url', revokeObjectURL: (url: string) => revoked.push(url) },
    setTimeout: (handler: () => void, ms: number) => {
      timers.push({ handler, ms });
      return timers.length;
    }
  } as unknown as ShareEnvironment;
  return { environment, shareCalls, clicks, revoked, timers };
}

function domError(name: string): Error {
  const error = new Error(`${name} happened`);
  error.name = name;
  return error;
}

describe('the web path', () => {
  it('sends the file and the text through Web Share when files can be shared', async () => {
    const fakes = webEnvironment({ canShare: () => true, share: async () => undefined });
    const request = requestOf(new Blob([patternBytes(20)]));

    await expect(createSharePort(fakes.environment).share(request)).resolves.toBe('shared');

    expect(fakes.shareCalls).toHaveLength(1);
    const data = fakes.shareCalls[0] as { files: File[]; text: string; title: string };
    expect(data.text).toBe(request.text);
    expect(data.title).toBe(request.title);
    expect(data.files).toHaveLength(1);
    expect(data.files[0]).toBeInstanceOf(File);
    expect(data.files[0].name).toBe('vocal-drill-range-20261125.png');
    expect(data.files[0].type).toBe('image/png');
    expect(new Uint8Array(await data.files[0].arrayBuffer())).toEqual(patternBytes(20));
    expect(fakes.clicks).toEqual([]);
  });

  it('asks canShare about the file it will send', async () => {
    const asked: unknown[] = [];
    const fakes = webEnvironment({
      canShare: (data: unknown) => {
        asked.push(data);
        return true;
      },
      share: async () => undefined
    });

    await createSharePort(fakes.environment).share(requestOf(new Blob([patternBytes(20)])));

    expect((asked[0] as { files: File[] }).files[0].name).toBe('vocal-drill-range-20261125.png');
  });

  it('gives cancelled on AbortError, without a download', async () => {
    const fakes = webEnvironment({
      canShare: () => true,
      share: async () => {
        throw domError('AbortError');
      }
    });

    await expect(createSharePort(fakes.environment).share(requestOf(new Blob([patternBytes(20)])))).resolves.toBe('cancelled');

    expect(fakes.clicks).toEqual([]);
  });

  it('gives cancelled, with no download and no object URL, when NotAllowedError arrives after an abort', async () => {
    const controller = new AbortController();
    const created: unknown[] = [];
    const fakes = webEnvironment({
      canShare: () => true,
      share: async () => {
        controller.abort();
        throw domError('NotAllowedError');
      }
    });
    const environment: ShareEnvironment = { ...fakes.environment, url: { createObjectURL: (file) => { created.push(file); return 'blob:fake-url'; }, revokeObjectURL: () => undefined } };

    await expect(createSharePort(environment).share(requestOf(new Blob([patternBytes(20)])), controller.signal)).resolves.toBe('cancelled');

    expect(fakes.shareCalls).toHaveLength(1);
    expect(fakes.clicks).toEqual([]);
    expect(created).toEqual([]);
    expect(fakes.timers).toEqual([]);
  });

  it('downloads when Web Share rejects NotAllowedError', async () => {
    const fakes = webEnvironment({
      canShare: () => true,
      share: async () => {
        throw domError('NotAllowedError');
      }
    });

    await expect(createSharePort(fakes.environment).share(requestOf(new Blob([patternBytes(20)])))).resolves.toBe('downloaded');

    expect(fakes.clicks).toEqual([{ href: 'blob:fake-url', download: 'vocal-drill-range-20261125.png' }]);
  });

  it.each<[string, Record<string, unknown>]>([
    ['no canShare', {}],
    ['canShare false', { canShare: () => false, share: async () => undefined }],
    ['canShare without share', { canShare: () => true }]
  ])('downloads with %s', async (_label, navigatorFake) => {
    const fakes = webEnvironment(navigatorFake);

    await expect(createSharePort(fakes.environment).share(requestOf(new Blob([patternBytes(20)])))).resolves.toBe('downloaded');

    expect(fakes.clicks).toEqual([{ href: 'blob:fake-url', download: 'vocal-drill-range-20261125.png' }]);
    expect(fakes.shareCalls).toEqual([]);
  });

  it('throws on any other Web Share error, and does not download', async () => {
    const fakes = webEnvironment({
      canShare: () => true,
      share: async () => {
        throw domError('DataError');
      }
    });

    await expect(createSharePort(fakes.environment).share(requestOf(new Blob([patternBytes(20)])))).rejects.toThrow('DataError happened');

    expect(fakes.clicks).toEqual([]);
  });

  it('releases the object URL only 60 s after the download starts', async () => {
    vi.useFakeTimers();
    try {
      const revoked: string[] = [];
      const fakes = webEnvironment({});
      const environment: ShareEnvironment = {
        ...fakes.environment,
        url: { createObjectURL: () => 'blob:fake-url', revokeObjectURL: (url: string) => revoked.push(url) },
        setTimeout: (handler, ms) => setTimeout(handler, ms)
      };

      await expect(createSharePort(environment).share(requestOf(new Blob([patternBytes(20)])))).resolves.toBe('downloaded');

      expect(fakes.clicks).toHaveLength(1);
      expect(revoked).toEqual([]);
      vi.advanceTimersByTime(59_999);
      expect(revoked).toEqual([]);
      vi.advanceTimersByTime(1);
      expect(revoked).toEqual(['blob:fake-url']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('asks for the 60 s delay through the injected setTimeout', async () => {
    const fakes = webEnvironment({});

    await createSharePort(fakes.environment).share(requestOf(new Blob([patternBytes(20)])));

    expect(fakes.timers.map((timer) => timer.ms)).toEqual([60_000]);
    expect(fakes.revoked).toEqual([]);
  });

  it('shares nothing and gives cancelled when the signal is aborted before the start', async () => {
    const fakes = webEnvironment({ canShare: () => true, share: async () => undefined });
    const controller = new AbortController();
    controller.abort();

    await expect(createSharePort(fakes.environment).share(requestOf(new Blob([patternBytes(20)])), controller.signal)).resolves.toBe('cancelled');

    expect(fakes.shareCalls).toEqual([]);
    expect(fakes.clicks).toEqual([]);
  });

  it('uses the web path when the page has a Capacitor object without a native bridge', async () => {
    const fakes = webEnvironment({ canShare: () => true, share: async () => undefined }, { isNativePlatform: () => false });

    await expect(createSharePort(fakes.environment).share(requestOf(new Blob([patternBytes(20)])))).resolves.toBe('shared');
  });
});

describe('the default environment', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reads window.Capacitor when the bridge is there', async () => {
    const bridge = fakeBridge();
    vi.stubGlobal('window', { Capacitor: bridge.capacitor, setTimeout });
    vi.stubGlobal('navigator', {});
    vi.stubGlobal('document', {});

    await expect(createSharePort().share(requestOf(new Blob([patternBytes(10)])))).resolves.toBe('shared');

    expect(names(bridge.calls)).toEqual(['Filesystem.rmdir', 'Filesystem.writeFile', 'Share.share']);
  });

  it('reads navigator, document, URL and window.setTimeout on the web', async () => {
    const shareCalls: unknown[] = [];
    vi.stubGlobal('window', { setTimeout: (handler: () => void, ms: number) => setTimeout(handler, ms) });
    vi.stubGlobal('document', {});
    vi.stubGlobal('navigator', {
      canShare: () => true,
      share: async (data: unknown) => {
        shareCalls.push(data);
      }
    });

    await expect(createSharePort().share(requestOf(new Blob([patternBytes(10)])))).resolves.toBe('shared');

    expect(shareCalls).toHaveLength(1);
  });
});

describe('clearShareCache (delete all local data removes the cached card)', () => {
  it('removes the share folder of the cache on Android', async () => {
    const bridge = fakeBridge({ existingFolder: true });
    bridge.files.set('share/vocal-drill-range-20261125.png', [patternBytes(10)]);

    await clearShareCache(androidEnvironment(bridge.capacitor));

    expect(bridge.calls).toEqual([{ plugin: 'Filesystem', method: 'rmdir', options: { path: 'share', directory: 'CACHE', recursive: true } }]);
    expect(bridge.files.size).toBe(0);
  });

  it('ignores a folder that does not exist', async () => {
    const bridge = fakeBridge({ existingFolder: false });

    await expect(clearShareCache(androidEnvironment(bridge.capacitor))).resolves.toBeUndefined();

    expect(names(bridge.calls)).toEqual(['Filesystem.rmdir']);
  });

  it('rejects with any other rmdir failure', async () => {
    const bridge = fakeBridge({
      existingFolder: true,
      intercept: () => {
        throw new Error('Permission denied');
      }
    });

    await expect(clearShareCache(androidEnvironment(bridge.capacitor))).rejects.toThrow('Permission denied');
  });

  it('does nothing on the web', async () => {
    const fakes = webEnvironment({ canShare: () => true, share: async () => undefined });

    await expect(clearShareCache(fakes.environment)).resolves.toBeUndefined();

    expect(fakes.shareCalls).toEqual([]);
    expect(fakes.clicks).toEqual([]);
  });

  it('calls nothing when the bridge has no Filesystem plugin, since nothing could have been written', async () => {
    const bridge = fakeBridge({ plugins: ['Share'] });

    await expect(clearShareCache(androidEnvironment(bridge.capacitor))).resolves.toBeUndefined();

    expect(bridge.calls).toEqual([]);
  });

  it('reads window.Capacitor when no environment is given', async () => {
    const bridge = fakeBridge({ existingFolder: true });
    vi.stubGlobal('window', { Capacitor: bridge.capacitor, setTimeout });
    vi.stubGlobal('navigator', {});
    vi.stubGlobal('document', {});
    try {
      await clearShareCache();
    } finally {
      vi.unstubAllGlobals();
    }

    expect(names(bridge.calls)).toEqual(['Filesystem.rmdir']);
  });
});
