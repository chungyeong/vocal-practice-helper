/**
 * The web side of the Android app's AppShell plugin (Redesign 2026-11 §9.1, §9.2, §7 R2-2). Calls go through the
 * nativePromise of the Capacitor bridge the Android app injects at document start, so the web entry chunk
 * never contains @capacitor/core (Native app ads 10). In the web build there is no bridge: the shell is
 * unavailable and its calls resolve without doing anything, with no share and no clipboard text.
 */
export interface AppShell {
  readonly available: boolean;
  /** Native BACK reaches the web app as the window event 'vocaldrill:back' only while this is true. */
  setBackHandlerReady(ready: boolean): Promise<void>;
  moveToBackground(): Promise<void>;
  setKeepScreenOn(on: boolean): Promise<void>;
  /**
   * A text shared to the app is announced as the window event 'vocaldrill:share' only while this is true; reporting
   * it true announces a share kept before (redesign §7 R2-2).
   */
  setShareHandlerReady(ready: boolean): Promise<void>;
  /** The one share the plugin keeps, which it forgets as it hands it over; null when it keeps none. */
  takeSharedText(): Promise<string | null>;
  /** Whether the clipboard holds text, asked without reading it, so Android shows no paste notice. */
  hasClipboardText(): Promise<boolean>;
  /** The text on the clipboard, or null; Android may show its paste notice. */
  readClipboardText(): Promise<string | null>;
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

// The plugin leaves the text out when there is none, as JSObject drops a null value.
function textOf(answer: unknown): string | null {
  return typeof answer === 'object' && answer !== null && 'text' in answer && typeof answer.text === 'string' ? answer.text : null;
}

function valueOf(answer: unknown): boolean {
  return typeof answer === 'object' && answer !== null && 'value' in answer && answer.value === true;
}

/** `capacitor` is window.Capacitor: whatever the page has there, including nothing. */
export function createAppShell(capacitor: unknown): AppShell {
  const nativePromise = appShellNativePromise(capacitor);
  // What the plugin answered; undefined without a bridge.
  const ask = async (method: string, options: object): Promise<unknown> => {
    if (!nativePromise) {
      return undefined;
    }
    try {
      return await nativePromise(PLUGIN_NAME, method, options);
    } catch (error) {
      throw new Error(`${PLUGIN_NAME}.${method} failed: ${errorMessage(error)}`, { cause: error });
    }
  };
  const call = async (method: string, options: object): Promise<void> => {
    await ask(method, options);
  };
  return {
    available: nativePromise !== null,
    setBackHandlerReady: (ready) => call('setBackHandlerReady', { ready }),
    moveToBackground: () => call('moveToBackground', {}),
    setKeepScreenOn: (on) => call('setKeepScreenOn', { on }),
    setShareHandlerReady: (ready) => call('setShareHandlerReady', { ready }),
    takeSharedText: async () => textOf(await ask('takeSharedText', {})),
    hasClipboardText: async () => valueOf(await ask('hasClipboardText', {})),
    readClipboardText: async () => textOf(await ask('readClipboardText', {}))
  };
}
