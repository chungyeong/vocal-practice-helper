import { createAppShell } from '../src/app-shell';

// The web side of the Android AppShell plugin (Redesign 2026-11 §9.1, §9.2): calls go through the
// native bridge's nativePromise, and in the web build, where no bridge exists, they do nothing.

interface NativeCall {
  plugin: string;
  method: string;
  options: unknown;
}

function fakeBridge(outcome: (method: string) => Promise<unknown> = async () => undefined) {
  const calls: NativeCall[] = [];
  return {
    calls,
    capacitor: {
      isPluginAvailable: (name: string) => name === 'AppShell',
      nativePromise: (plugin: string, method: string, options?: unknown) => {
        calls.push({ plugin, method, options });
        return outcome(method);
      }
    }
  };
}

describe('createAppShell', () => {
  it.each([
    ['no bridge', undefined],
    ['a bridge without the plugin', { isPluginAvailable: (): boolean => false, nativePromise: (): Promise<unknown> => Promise.reject(new Error('must not be called')) }],
    ['an older bridge without isPluginAvailable', { nativePromise: (): Promise<unknown> => Promise.reject(new Error('must not be called')) }],
    ['a bridge without nativePromise', { isPluginAvailable: (): boolean => true }],
    ['a non-object', 'android']
  ])('is unavailable with %s, and its calls resolve without reaching native', async (_label, capacitor) => {
    const shell = createAppShell(capacitor);

    expect(shell.available).toBe(false);
    await expect(shell.setBackHandlerReady(true)).resolves.toBeUndefined();
    await expect(shell.moveToBackground()).resolves.toBeUndefined();
    await expect(shell.setKeepScreenOn(true)).resolves.toBeUndefined();
    // Redesign §7 R2-2: the web build has no share and no app clipboard.
    await expect(shell.setShareHandlerReady(true)).resolves.toBeUndefined();
    await expect(shell.takeSharedText()).resolves.toBeNull();
    await expect(shell.takeSharedFile()).resolves.toBeNull();
    await expect(shell.hasClipboardText()).resolves.toBe(false);
    await expect(shell.readClipboardText()).resolves.toBeNull();
  });

  it('passes each method and its options to the AppShell plugin', async () => {
    const bridge = fakeBridge();
    const shell = createAppShell(bridge.capacitor);

    expect(shell.available).toBe(true);
    await shell.setBackHandlerReady(true);
    await shell.setBackHandlerReady(false);
    await shell.moveToBackground();
    await shell.setKeepScreenOn(true);
    await shell.setKeepScreenOn(false);

    expect(bridge.calls).toEqual([
      { plugin: 'AppShell', method: 'setBackHandlerReady', options: { ready: true } },
      { plugin: 'AppShell', method: 'setBackHandlerReady', options: { ready: false } },
      { plugin: 'AppShell', method: 'moveToBackground', options: {} },
      { plugin: 'AppShell', method: 'setKeepScreenOn', options: { on: true } },
      { plugin: 'AppShell', method: 'setKeepScreenOn', options: { on: false } }
    ]);
  });

  it('resolves with nothing whatever the plugin resolves with', async () => {
    const shell = createAppShell(fakeBridge(async () => ({ value: 'ignored' })).capacitor);

    await expect(shell.moveToBackground()).resolves.toBeUndefined();
  });

  it('rejects with the method name and the native reason when the plugin rejects', async () => {
    const reason = new Error("setKeepScreenOn requires a boolean 'on' option");
    const shell = createAppShell(fakeBridge(async () => {
      throw reason;
    }).capacitor);

    const failure = await shell.setKeepScreenOn(true).then(() => null, (error: unknown) => error);

    expect(failure).toBeInstanceOf(Error);
    expect(failure).toMatchObject({
      message: "AppShell.setKeepScreenOn failed: setKeepScreenOn requires a boolean 'on' option",
      cause: reason
    });
  });

  it('rejects instead of throwing when the bridge throws synchronously', async () => {
    const shell = createAppShell({
      isPluginAvailable: () => true,
      nativePromise: () => {
        throw new Error('bridge gone');
      }
    });

    const call = shell.moveToBackground();

    await expect(call).rejects.toThrow('AppShell.moveToBackground failed: bridge gone');
  });

  // Redesign 2026-11 §7 "R2-2 구현 기준": the share handed over once, and the clipboard asked without reading it or read.
  describe('the share and the clipboard (redesign §7 R2-2)', () => {
    it('passes the share and clipboard methods and their options to the AppShell plugin', async () => {
      const bridge = fakeBridge();
      const shell = createAppShell(bridge.capacitor);

      await shell.setShareHandlerReady(true);
      await shell.setShareHandlerReady(false);
      await shell.takeSharedText();
      await shell.hasClipboardText();
      await shell.readClipboardText();

      expect(bridge.calls).toEqual([
        { plugin: 'AppShell', method: 'setShareHandlerReady', options: { ready: true } },
        { plugin: 'AppShell', method: 'setShareHandlerReady', options: { ready: false } },
        { plugin: 'AppShell', method: 'takeSharedText', options: {} },
        { plugin: 'AppShell', method: 'hasClipboardText', options: {} },
        { plugin: 'AppShell', method: 'readClipboardText', options: {} }
      ]);
    });

    it('gives the text the plugin answers with, the empty text included', async () => {
      const shell = createAppShell(fakeBridge(async () => ({ text: '' })).capacitor);
      await expect(shell.takeSharedText()).resolves.toBe('');
      await expect(shell.readClipboardText()).resolves.toBe('');

      const shared = createAppShell(fakeBridge(async () => ({ text: 'https://youtu.be/dQw4w9WgXcQ' })).capacitor);
      await expect(shared.takeSharedText()).resolves.toBe('https://youtu.be/dQw4w9WgXcQ');
      await expect(shared.readClipboardText()).resolves.toBe('https://youtu.be/dQw4w9WgXcQ');
    });

    describe('takeSharedFile (redesign §7 R2-2b)', () => {
      const withFile = (answer: unknown, convert: ((path: string) => string) | null = (path) => `https://localhost/_capacitor_file_${path}`) => {
        const bridge = fakeBridge(async () => answer);
        return { bridge, shell: createAppShell(convert ? { ...bridge.capacitor, convertFileSrc: convert } : bridge.capacitor) };
      };

      it('asks the plugin and gives the WebView address of the copy, with its name and type', async () => {
        const { bridge, shell } = withFile({ file: { path: '/data/user/0/app/cache/shared/share-1', name: 'Lyrics].mp4', type: 'video/mp4' } });

        await expect(shell.takeSharedFile()).resolves.toEqual({ url: 'https://localhost/_capacitor_file_/data/user/0/app/cache/shared/share-1', name: 'Lyrics].mp4', type: 'video/mp4', audioOnly: false });
        expect(bridge.calls).toEqual([{ plugin: 'AppShell', method: 'takeSharedFile', options: {} }]);
      });

      it('gives a plain name for a file without one, and an empty type for one without a type', async () => {
        const { shell } = withFile({ file: { path: '/x', name: '' } });

        await expect(shell.takeSharedFile()).resolves.toEqual({ url: 'https://localhost/_capacitor_file_/x', name: 'shared-audio', type: '', audioOnly: false });
      });

      it('says audioOnly only when the plugin answers true for the sound taken out of a large video', async () => {
        const answer = (audioOnly: unknown) => ({ file: { path: '/x', name: 'Lyrics].m4a', type: 'audio/mp4', audioOnly } });

        await expect(withFile(answer(true)).shell.takeSharedFile()).resolves.toMatchObject({ name: 'Lyrics].m4a', type: 'audio/mp4', audioOnly: true });
        await expect(withFile(answer('true')).shell.takeSharedFile()).resolves.toMatchObject({ audioOnly: false });
      });

      it('says too-large for a file past the limit, though it has no path', async () => {
        const { shell } = withFile({ file: { name: 'big.mp4', type: 'video/mp4', tooLarge: true } });

        await expect(shell.takeSharedFile()).resolves.toBe('too-large');
      });

      it.each([
        ['no key', {}],
        ['a null file', { file: null }],
        ['a file without a path', { file: { name: 'a.mp3', type: 'audio/mpeg' } }],
        ['an empty path', { file: { path: '', name: 'a.mp3' } }],
        ['a string file', { file: '/x' }],
        ['no object', undefined]
      ])('reads %s as no file', async (_label, answer) => {
        const { shell } = withFile(answer);

        await expect(shell.takeSharedFile()).resolves.toBeNull();
      });

      it('gives no file when the bridge cannot give a file address', async () => {
        const { shell } = withFile({ file: { path: '/x', name: 'a.mp3', type: 'audio/mpeg' } }, null);

        await expect(shell.takeSharedFile()).resolves.toBeNull();
      });
    });

    // The plugin leaves the key out for no text: JSObject drops a null value.
    it.each([
      ['no key', {}],
      ['a null text', { text: null }],
      ['a number', { text: 5 }],
      ['an object', { text: { value: 'x' } }],
      ['no object', undefined],
      ['a string answer', 'https://youtu.be/dQw4w9WgXcQ']
    ])('reads %s as no text', async (_label, answer) => {
      const shell = createAppShell(fakeBridge(async () => answer).capacitor);

      await expect(shell.takeSharedText()).resolves.toBeNull();
      await expect(shell.readClipboardText()).resolves.toBeNull();
    });

    it('says the clipboard holds text only for a true value', async () => {
      await expect(createAppShell(fakeBridge(async () => ({ value: true })).capacitor).hasClipboardText()).resolves.toBe(true);
      for (const answer of [{ value: false }, { value: 'true' }, { value: 1 }, {}, undefined, true]) {
        await expect(createAppShell(fakeBridge(async () => answer).capacitor).hasClipboardText(), JSON.stringify(answer)).resolves.toBe(false);
      }
    });

    it.each(['setShareHandlerReady', 'takeSharedText', 'hasClipboardText', 'readClipboardText'] as const)(
      'rejects %s with the method name and the native reason when the plugin rejects',
      async (method) => {
        const reason = new Error('plugin gone');
        const shell = createAppShell(fakeBridge(async () => {
          throw reason;
        }).capacitor);

        const failure = await (method === 'setShareHandlerReady' ? shell.setShareHandlerReady(true) : shell[method]()).then(() => null, (error: unknown) => error);

        expect(failure).toMatchObject({ message: `AppShell.${method} failed: plugin gone`, cause: reason });
      }
    );
  });
});
