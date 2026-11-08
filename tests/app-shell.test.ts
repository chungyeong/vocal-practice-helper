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
});
