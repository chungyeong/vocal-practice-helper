/**
 * The share port (redesign 2026-11 share revision, common part S1). In the Android app a file goes to the app cache
 * through the Filesystem plugin and is handed to the system share sheet through the Share plugin; both are called through
 * the nativePromise of the Capacitor bridge, so the web entry chunk never contains @capacitor/core or the plugin JS.
 * On the web the file goes through Web Share, or is downloaded where files cannot be shared.
 */
export const PLAY_STORE_URL = 'https://play.google.com/store/apps/details?id=com.vocaldrill.app';

export interface ShareRequest {
  file: Blob;
  fileName: string;
  mimeType: string;
  text: string;
  title: string;
}

/** 'cancelled' is not an error: the user closed the share sheet, or the share was aborted. */
export type ShareOutcome = 'shared' | 'downloaded' | 'cancelled';

export interface SharePort {
  /** Throws when the file cannot be written or shared. An aborted signal gives 'cancelled' and makes no later bridge call. */
  share(request: ShareRequest, signal?: AbortSignal): Promise<ShareOutcome>;
}

/** What the port reads from the page; a test injects fakes. */
export interface ShareEnvironment {
  /** window.Capacitor: whatever the page has there, including nothing. */
  capacitor: unknown;
  navigator: Partial<Pick<Navigator, 'canShare' | 'share'>>;
  document: Pick<Document, 'createElement' | 'body'>;
  url: Pick<typeof URL, 'createObjectURL' | 'revokeObjectURL'>;
  setTimeout: (handler: () => void, milliseconds: number) => unknown;
}

// The plugin decodes every chunk on its own and appends the bytes, so each chunk is base64-encoded separately.
const CHUNK_BYTES = 1024 * 1024;
// Slices small enough to spread into fromCharCode; spreading a whole chunk throws RangeError.
const ENCODE_SLICE_BYTES = 0x2000;
const SHARE_FOLDER = 'share';
const CACHE_DIRECTORY = 'CACHE';
const OBJECT_URL_LIFETIME_MS = 60_000;
const FILESYSTEM = 'Filesystem';
const SHARE = 'Share';

type NativePromise = (pluginName: string, methodName: string, options: object) => Promise<unknown>;

function defaultEnvironment(): ShareEnvironment {
  return {
    capacitor: (window as { Capacitor?: unknown }).Capacitor,
    navigator,
    document,
    url: URL,
    setTimeout: (handler, milliseconds) => window.setTimeout(handler, milliseconds)
  };
}

function messageOf(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'message' in error && typeof error.message === 'string') {
    return error.message;
  }
  return String(error);
}

function nameOf(error: unknown): string {
  return typeof error === 'object' && error !== null && 'name' in error && typeof error.name === 'string' ? error.name : '';
}

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(messageOf(error), { cause: error });
}

// Share's two refusals that are not failures: the user closed the sheet, or a sheet is already open.
function isShareCancel(error: unknown): boolean {
  const message = messageOf(error);
  return message.includes('Share canceled') || message.includes("Can't share while sharing is in progress");
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += ENCODE_SLICE_BYTES) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + ENCODE_SLICE_BYTES));
  }
  return btoa(binary);
}

/** The bridge's nativePromise when the page has a native bridge; null on the web. */
function bridgeOf(capacitor: unknown): { nativePromise: NativePromise; isPluginAvailable: (name: string) => boolean } | null {
  if (typeof capacitor !== 'object' || capacitor === null || !('nativePromise' in capacitor) || typeof capacitor.nativePromise !== 'function') {
    return null;
  }
  const nativePromise = capacitor.nativePromise;
  const isPluginAvailable = 'isPluginAvailable' in capacitor ? capacitor.isPluginAvailable : undefined;
  return {
    nativePromise: async (pluginName, methodName, options) => nativePromise.call(capacitor, pluginName, methodName, options),
    // A bridge that cannot report its plugins cannot be trusted to have them.
    isPluginAvailable: (name) => typeof isPluginAvailable === 'function' && isPluginAvailable.call(capacitor, name) === true
  };
}

/** Removes share/ from the cache; a folder that is not there is not a failure. */
async function removeShareFolder(bridge: NonNullable<ReturnType<typeof bridgeOf>>): Promise<void> {
  try {
    await bridge.nativePromise(FILESYSTEM, 'rmdir', { path: SHARE_FOLDER, directory: CACHE_DIRECTORY, recursive: true });
  } catch (error) {
    if (!messageOf(error).includes('does not exist')) {
      throw asError(error);
    }
  }
}

async function shareThroughBridge(bridge: NonNullable<ReturnType<typeof bridgeOf>>, request: ShareRequest, signal: AbortSignal | undefined): Promise<ShareOutcome> {
  if (request.file.size === 0) {
    throw new Error('The file to share is empty');
  }
  for (const plugin of [FILESYSTEM, SHARE]) {
    if (!bridge.isPluginAvailable(plugin)) {
      throw new Error(`The ${plugin} plugin is not available`);
    }
  }
  const path = `${SHARE_FOLDER}/${request.fileName}`;

  // Only the next share clears share/: the share sheet may still be reading the file of the one before.
  await removeShareFolder(bridge);

  let uri: string | null = null;
  for (let offset = 0; offset < request.file.size; offset += CHUNK_BYTES) {
    const data = toBase64(new Uint8Array(await request.file.slice(offset, offset + CHUNK_BYTES).arrayBuffer()));
    if (signal?.aborted) {
      return 'cancelled';
    }
    try {
      if (offset === 0) {
        const answer = await bridge.nativePromise(FILESYSTEM, 'writeFile', { path, directory: CACHE_DIRECTORY, data, recursive: true });
        uri = typeof answer === 'object' && answer !== null && 'uri' in answer && typeof answer.uri === 'string' ? answer.uri : null;
      } else {
        await bridge.nativePromise(FILESYSTEM, 'appendFile', { path, directory: CACHE_DIRECTORY, data });
      }
    } catch (error) {
      throw asError(error);
    }
  }
  if (uri === null) {
    throw new Error('The Filesystem plugin did not return the file address');
  }
  if (signal?.aborted) {
    return 'cancelled';
  }
  try {
    await bridge.nativePromise(SHARE, 'share', { title: request.title, text: request.text, files: [uri], dialogTitle: request.title });
  } catch (error) {
    if (isShareCancel(error)) {
      return 'cancelled';
    }
    throw asError(error);
  }
  return 'shared';
}

function download(environment: ShareEnvironment, file: File): void {
  const url = environment.url.createObjectURL(file);
  const anchor = environment.document.createElement('a');
  anchor.href = url;
  anchor.download = file.name;
  environment.document.body.append(anchor);
  anchor.click();
  anchor.remove();
  // The browser reads the object URL after the click; it is let go once the download has surely begun.
  environment.setTimeout(() => environment.url.revokeObjectURL(url), OBJECT_URL_LIFETIME_MS);
}

async function shareOnWeb(environment: ShareEnvironment, request: ShareRequest, signal: AbortSignal | undefined): Promise<ShareOutcome> {
  const file = new File([request.file], request.fileName, { type: request.mimeType });
  const canShareFiles = environment.navigator.canShare?.({ files: [file] }) === true && typeof environment.navigator.share === 'function';
  if (canShareFiles) {
    try {
      await environment.navigator.share?.({ files: [file], text: request.text, title: request.title });
      return 'shared';
    } catch (error) {
      const name = nameOf(error);
      if (name === 'AbortError') {
        return 'cancelled';
      }
      if (name !== 'NotAllowedError') {
        throw asError(error);
      }
    }
    if (signal?.aborted) {
      return 'cancelled';
    }
  }
  download(environment, file);
  return 'downloaded';
}

/** `environment` is what the page offers; the default reads window.Capacitor, navigator, document, URL and window.setTimeout when a share starts. */
export function createSharePort(environment?: ShareEnvironment): SharePort {
  return {
    async share(request, signal) {
      if (signal?.aborted) {
        return 'cancelled';
      }
      const page = environment ?? defaultEnvironment();
      const bridge = bridgeOf(page.capacitor);
      // A bridge without the plugins is a failure, not a reason to fall back to the web path.
      return bridge ? shareThroughBridge(bridge, request, signal) : shareOnWeb(page, request, signal);
    }
  };
}

/**
 * Removes the cached files of earlier shares (the card holds the range and the date), for "delete all local data".
 * Nothing on the web, where no file is kept; rejects when the cache folder cannot be removed.
 */
export async function clearShareCache(environment?: ShareEnvironment): Promise<void> {
  const bridge = bridgeOf((environment ?? defaultEnvironment()).capacitor);
  // Without the Filesystem plugin nothing could have been written.
  if (bridge?.isPluginAvailable(FILESYSTEM)) {
    await removeShareFolder(bridge);
  }
}
