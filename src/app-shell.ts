/**
 * The web side of the Android app's AppShell plugin (Redesign 2026-11 §9.1, §9.2). Calls go through the
 * nativePromise of the Capacitor bridge the Android app injects at document start, so the web entry chunk
 * never contains @capacitor/core (Native app ads 10). In the web build there is no bridge: the shell is
 * unavailable and its calls resolve without doing anything.
 */
export interface AppShell {
  readonly available: boolean;
  /** Native BACK reaches the web app as the window event 'vocaldrill:back' only while this is true. */
  setBackHandlerReady(ready: boolean): Promise<void>;
  moveToBackground(): Promise<void>;
  setKeepScreenOn(on: boolean): Promise<void>;
}

const PLUGIN_NAME = 'AppShell';

type NativePromise = (pluginName: string, methodName: string, options: object) => unknown;

/** The bridge's nativePromise when the bridge reports the AppShell plugin; null otherwise. */
function appShellNativePromise(capacitor: unknown): NativePromise | null {
  if (typeof capacitor !== 'object' || capacitor === null) {
    return null;
  }
  if (!('isPluginAvailable' in capacitor) || typeof capacitor.isPluginAvailable !== 'function') {
    return null;
  }
  if (!('nativePromise' in capacitor) || typeof capacitor.nativePromise !== 'function') {
    return null;
  }
  if (capacitor.isPluginAvailable(PLUGIN_NAME) !== true) {
    return null;
  }
  const nativePromise = capacitor.nativePromise;
  return (pluginName, methodName, options) => nativePromise.call(capacitor, pluginName, methodName, options);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** `capacitor` is window.Capacitor: whatever the page has there, including nothing. */
export function createAppShell(capacitor: unknown): AppShell {
  const nativePromise = appShellNativePromise(capacitor);
  const call = async (method: string, options: object): Promise<void> => {
    if (!nativePromise) {
      return;
    }
    try {
      await nativePromise(PLUGIN_NAME, method, options);
    } catch (error) {
      throw new Error(`${PLUGIN_NAME}.${method} failed: ${errorMessage(error)}`, { cause: error });
    }
  };
  return {
    available: nativePromise !== null,
    setBackHandlerReady: (ready) => call('setBackHandlerReady', { ready }),
    moveToBackground: () => call('moveToBackground', {}),
    setKeepScreenOn: (on) => call('setKeepScreenOn', { on })
  };
}
