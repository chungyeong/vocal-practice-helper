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
  /**
   * The one shared audio or video file the plugin keeps (redesign §7 R2-2b), which it forgets as it hands it over: the
   * address the WebView reads its copy at, or 'too-large' past the size limit; null when it keeps none.
   */
  takeSharedFile(): Promise<SharedFile | null>;
  /** Whether the clipboard holds text, asked without reading it, so Android shows no paste notice. */
  hasClipboardText(): Promise<boolean>;
  /** The text on the clipboard, or null; Android may show its paste notice. */
  readClipboardText(): Promise<string | null>;
}

/** audioOnly: the copy is the sound of a shared video past the size limit, taken out of it (redesign §7 R2-2b). */
export type SharedFile = { readonly url: string; readonly name: string; readonly type: string; readonly audioOnly: boolean } | 'too-large';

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

// window.Capacitor.convertFileSrc: the WebView's address for a file of the app's storage; null without it.
function fileSource(capacitor: unknown): ((path: string) => string) | null {
  if (typeof capacitor !== 'object' || capacitor === null || !('convertFileSrc' in capacitor) || typeof capacitor.convertFileSrc !== 'function') {
    return null;
  }
  const convert = capacitor.convertFileSrc;
  return (path) => String(convert.call(capacitor, path));
}

// {file: {path, name, type, audioOnly?}} or {file: {name, type, tooLarge: true}}; anything else is no file.
function sharedFileOf(answer: unknown, toUrl: ((path: string) => string) | null): SharedFile | null {
  if (typeof answer !== 'object' || answer === null || !('file' in answer) || typeof answer.file !== 'object' || answer.file === null) {
    return null;
  }
  const file = answer.file as Record<string, unknown>;
  if (file.tooLarge === true) {
    return 'too-large';
  }
  if (typeof file.path !== 'string' || file.path === '' || toUrl === null) {
    return null;
  }
  return {
    url: toUrl(file.path),
    name: typeof file.name === 'string' && file.name !== '' ? file.name : 'shared-audio',
    type: typeof file.type === 'string' ? file.type : '',
    audioOnly: file.audioOnly === true
  };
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
    takeSharedFile: async () => sharedFileOf(await ask('takeSharedFile', {}), fileSource(capacitor)),
    hasClipboardText: async () => valueOf(await ask('hasClipboardText', {})),
    readClipboardText: async () => textOf(await ask('readClipboardText', {}))
  };
}
