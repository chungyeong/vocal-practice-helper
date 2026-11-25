import type { AppLocale } from '../i18n/catalog';
import type { LocalRecording } from '../storage/local-store';
import {
  TAKE_VIDEO_END_MS,
  TAKE_VIDEO_FONTS,
  TAKE_VIDEO_FPS,
  TAKE_VIDEO_HEIGHT,
  TAKE_VIDEO_WIDTH,
  drawTakeVideoEndCard,
  drawTakeVideoFrame,
  takeVideoCrop,
  takeVideoTimeline,
  type TakeVideoBackground
} from './take-video-layout';

// redesign-2026-11.md, share revision, take video (12, S2): the renderer. It plays the take's own recording in real time, draws each
// frame of it on a 720×1280 canvas and records that canvas together with the take's sound (and nothing else) into MP4 or WebM.

export interface TakeVideoInput {
  recording: LocalRecording;
  title: string;
  subtitle: string | null;
  locale: AppLocale;
}

export interface TakeVideoResult {
  blob: Blob;
  mimeType: string;
  extension: 'mp4' | 'webm';
}

/** What the renderer needs from the browser, so a test can run it with fakes. The default reads the window globals. */
export interface TakeVideoEnvironment {
  createMediaElement: () => HTMLVideoElement;
  createCanvas: (width: number, height: number) => HTMLCanvasElement;
  createAudioContext: () => AudioContext;
  createMediaStream: (tracks: MediaStreamTrack[]) => MediaStream;
  createRecorder: (stream: MediaStream, options: MediaRecorderOptions) => MediaRecorder;
  isTypeSupported: (mimeType: string) => boolean;
  createObjectURL: (blob: Blob) => string;
  revokeObjectURL: (url: string) => void;
  requestAnimationFrame: (callback: () => void) => number;
  cancelAnimationFrame: (handle: number) => void;
  setTimeout: (callback: () => void, delayMs: number) => number;
  clearTimeout: (handle: number) => void;
  now: () => number;
  document: {
    readonly visibilityState: DocumentVisibilityState;
    readonly fonts: Pick<FontFaceSet, 'load' | 'ready'>;
    addEventListener: (type: 'visibilitychange', listener: () => void) => void;
    removeEventListener: (type: 'visibilitychange', listener: () => void) => void;
  };
}

// The first format the device can record wins. A bare `video/mp4` is never asked for: Chromium would put VP9 in it and players refuse that.
const FORMATS: readonly { mimeType: string; extension: 'mp4' | 'webm' }[] = [
  { mimeType: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', extension: 'mp4' },
  { mimeType: 'video/mp4;codecs=avc1,mp4a', extension: 'mp4' },
  { mimeType: 'video/webm;codecs=vp9,opus', extension: 'webm' },
  { mimeType: 'video/webm;codecs=vp8,opus', extension: 'webm' }
];

const VIDEO_BITS_PER_SECOND = 2_500_000;
const AUDIO_BITS_PER_SECOND = 128_000;
const TIMESLICE_MS = 1_000;
const PLAYING_TIMEOUT_MS = 10_000;
const FONTS_TIMEOUT_MS = 10_000;
const HAVE_METADATA = 1;

export function chooseTakeVideoFormat(isTypeSupported: (mimeType: string) => boolean): { mimeType: string; extension: 'mp4' | 'webm' } | null {
  const format = FORMATS.find((candidate) => isTypeSupported(candidate.mimeType));
  return format ? { ...format } : null;
}

function defaultEnvironment(): TakeVideoEnvironment {
  return {
    createMediaElement: () => document.createElement('video'),
    createCanvas: (width, height) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      return canvas;
    },
    createAudioContext: () => new AudioContext(),
    createMediaStream: (tracks) => new MediaStream(tracks),
    createRecorder: (stream, options) => new MediaRecorder(stream, options),
    isTypeSupported: (mimeType) => MediaRecorder.isTypeSupported(mimeType),
    createObjectURL: (blob) => URL.createObjectURL(blob),
    revokeObjectURL: (url) => URL.revokeObjectURL(url),
    requestAnimationFrame: (callback) => window.requestAnimationFrame(() => callback()),
    cancelAnimationFrame: (handle) => window.cancelAnimationFrame(handle),
    setTimeout: (callback, delayMs) => window.setTimeout(callback, delayMs),
    clearTimeout: (handle) => window.clearTimeout(handle),
    now: () => performance.now(),
    document
  };
}

function abortError(): DOMException {
  return new DOMException('The take video was cancelled.', 'AbortError');
}

function asError(message: string, cause: unknown): Error {
  return new Error(message, { cause });
}

/** Loads the fonts the frames use and waits until they are ready; a font that cannot be loaded is drawn with the fallback. The caller limits the wait. */
async function loadFonts(fonts: Pick<FontFaceSet, 'load' | 'ready'>): Promise<void> {
  await Promise.allSettled(TAKE_VIDEO_FONTS.map(async (font) => fonts.load(font)));
  await fonts.ready;
}

/** A cleanup step must not stop the steps after it, so a failing one is dropped. */
function attempt(step: () => void): void {
  try {
    step();
  } catch {
    // Nothing is left to do for a resource that cannot be released.
  }
}

/**
 * Renders the take video. The recorder starts at the first `playing` event of the take's own element, so the picture and the
 * sound begin together; the take part ends when the element's clock reaches the stored length (min(duration, 60 s)) or the
 * element ends, and a 1.5 s end card follows. An abort (the signal, or the page going to the background) rejects with an
 * `AbortError` and produces no Blob; every other failure rejects with a plain Error. Every exit releases everything it made.
 */
export async function renderTakeVideo(
  input: TakeVideoInput,
  options: { signal: AbortSignal; onProgress: (percent: number) => void },
  environment: TakeVideoEnvironment = defaultEnvironment()
): Promise<TakeVideoResult> {
  const env = environment;
  const { signal, onProgress } = options;
  const { recording } = input;
  if (signal.aborted || env.document.visibilityState === 'hidden') {
    throw abortError();
  }
  const format = chooseTakeVideoFormat((mimeType) => env.isTypeSupported(mimeType));
  if (format === null) {
    throw new Error('This device cannot record a video in MP4 or WebM.');
  }
  const timeline = takeVideoTimeline(recording);
  const usedMs = timeline.usedMs;
  const totalMs = usedMs + TAKE_VIDEO_END_MS;
  const resultMimeType = format.mimeType.split(';')[0];

  let finished = false;
  let phase: 'waiting' | 'take' | 'end' | 'stopping' = 'waiting';
  let lastPercent = 0;
  let endStartedAt = 0;
  let frameHandle: number | null = null;
  let playingTimer: number | null = null;
  let endTimer: number | null = null;
  let fontsTimer: number | null = null;
  let element: HTMLVideoElement | null = null;
  let objectUrl: string | null = null;
  let audioContext: AudioContext | null = null;
  const streams: MediaStream[] = [];
  let recorder: MediaRecorder | null = null;
  const disposers: (() => void)[] = [];
  const chunks: Blob[] = [];

  // The first failure or abort wins; everything awaited is raced against it so the run stops at once.
  let rejectRun: (error: Error) => void = () => undefined;
  const dead = new Promise<never>((_, reject) => {
    rejectRun = reject;
  });
  dead.catch(() => undefined);
  const race = <T>(promise: Promise<T>): Promise<T> => Promise.race([promise, dead]);

  const stopRecorder = () => {
    if (recorder !== null && recorder.state !== 'inactive') {
      const active = recorder;
      attempt(() => active.stop());
    }
  };
  const fail = (error: Error) => {
    if (finished) {
      return;
    }
    finished = true;
    stopRecorder();
    rejectRun(error);
  };
  const listen = (target: EventTarget, type: string, handler: (event: Event) => void) => {
    target.addEventListener(type, handler);
    disposers.push(() => target.removeEventListener(type, handler));
  };
  const once = (target: EventTarget, type: string) =>
    new Promise<void>((resolve) => {
      listen(target, type, () => resolve());
    });
  /** Runs a step of the render driven by an event or a frame; whatever it throws fails the render. */
  const guarded = (step: () => void) => {
    if (finished) {
      return;
    }
    try {
      step();
    } catch (error) {
      fail(error instanceof Error ? error : asError('The take video could not be drawn.', error));
    }
  };

  const report = (madeMs: number) => {
    const percent = Math.min(100, Math.max(0, Math.floor((madeMs / totalMs) * 100)));
    if (percent > lastPercent) {
      lastPercent = percent;
      onProgress(percent);
    }
  };

  try {
    const onAbort = () => fail(abortError());
    signal.addEventListener('abort', onAbort);
    disposers.push(() => signal.removeEventListener('abort', onAbort));
    const onVisibility = () => {
      if (env.document.visibilityState === 'hidden') {
        fail(abortError());
      }
    };
    env.document.addEventListener('visibilitychange', onVisibility);
    disposers.push(() => env.document.removeEventListener('visibilitychange', onVisibility));

    // Fonts that are not ready in time are no failure: the frames are drawn with the fallback font.
    let giveUpOnFonts: () => void = () => undefined;
    const fontsGaveUp = new Promise<void>((resolve) => {
      giveUpOnFonts = resolve;
    });
    fontsTimer = env.setTimeout(() => giveUpOnFonts(), FONTS_TIMEOUT_MS);
    await race(Promise.race([loadFonts(env.document.fonts), fontsGaveUp]));
    env.clearTimeout(fontsTimer);
    fontsTimer = null;

    const media = env.createMediaElement();
    element = media;
    media.muted = false;
    media.playsInline = true;
    listen(media, 'error', () => fail(new Error('The take recording could not be played.')));
    const metadataLoaded = recording.hasVideo ? once(media, 'loadedmetadata') : null;
    objectUrl = env.createObjectURL(recording.blob);
    media.src = objectUrl;

    let background: TakeVideoBackground = { kind: 'card', title: input.title, subtitle: input.subtitle };
    if (metadataLoaded !== null) {
      if (media.readyState < HAVE_METADATA) {
        // A video whose size never arrives must not hang the render: the wait is under the same limit as the start of playback.
        const metadataTimer = env.setTimeout(() => fail(new Error('The take video size did not load in time.')), PLAYING_TIMEOUT_MS);
        try {
          await race(metadataLoaded);
        } finally {
          env.clearTimeout(metadataTimer);
        }
      }
      background = { kind: 'video', source: media, crop: takeVideoCrop(media.videoWidth, media.videoHeight) };
    }

    // The element's sound goes only into a stream destination, never to the speakers: the context's own destination stays unconnected.
    const context = env.createAudioContext();
    audioContext = context;
    const source = context.createMediaElementSource(media);
    const destination = context.createMediaStreamDestination();
    source.connect(destination);
    streams.push(destination.stream);
    if (context.state === 'suspended') {
      // A context that stays suspended must not hang the render: the resume is under the same limit as the start of playback.
      const resumeTimer = env.setTimeout(() => fail(new Error('The audio context did not resume in time.')), PLAYING_TIMEOUT_MS);
      try {
        await race(context.resume());
      } finally {
        env.clearTimeout(resumeTimer);
      }
    }

    const canvas = env.createCanvas(TAKE_VIDEO_WIDTH, TAKE_VIDEO_HEIGHT);
    const canvasContext = canvas.getContext('2d');
    if (canvasContext === null) {
      throw new Error('The take video canvas has no 2D context.');
    }
    const canvasStream = canvas.captureStream(TAKE_VIDEO_FPS);
    streams.push(canvasStream);
    const stream = env.createMediaStream([...canvasStream.getVideoTracks(), ...destination.stream.getAudioTracks()]);
    const activeRecorder = env.createRecorder(stream, {
      mimeType: format.mimeType,
      videoBitsPerSecond: VIDEO_BITS_PER_SECOND,
      audioBitsPerSecond: AUDIO_BITS_PER_SECOND
    });
    recorder = activeRecorder;
    listen(activeRecorder, 'dataavailable', (event) => {
      const data = (event as BlobEvent).data;
      if (!finished && data.size > 0) {
        chunks.push(data);
      }
    });
    listen(activeRecorder, 'error', () => fail(new Error('The recorder failed while making the take video.')));
    const stopped = once(activeRecorder, 'stop');

    const drawTakeFrame = () => {
      drawTakeVideoFrame(canvasContext, { atMs: media.currentTime * 1_000, timeline, background });
    };
    const tick = () => {
      frameHandle = null;
      guarded(() => {
        if (phase === 'take') {
          const atMs = media.currentTime * 1_000;
          if (atMs >= usedMs) {
            endTakePart();
          } else {
            drawTakeFrame();
            report(atMs);
          }
        } else if (phase === 'end') {
          drawTakeVideoEndCard(canvasContext, input.locale);
          report(usedMs + Math.min(TAKE_VIDEO_END_MS, env.now() - endStartedAt));
        }
        if (phase === 'take' || phase === 'end') {
          frameHandle = env.requestAnimationFrame(tick);
        }
      });
    };
    const endTakePart = () => {
      if (phase !== 'take') {
        return;
      }
      media.pause();
      phase = 'end';
      endStartedAt = env.now();
      drawTakeVideoEndCard(canvasContext, input.locale);
      report(usedMs);
      endTimer = env.setTimeout(() => guarded(finishEndCard), TAKE_VIDEO_END_MS);
    };
    const finishEndCard = () => {
      phase = 'stopping';
      activeRecorder.stop();
    };

    listen(media, 'ended', () => guarded(endTakePart));
    listen(media, 'playing', () =>
      guarded(() => {
        if (phase !== 'waiting') {
          return;
        }
        if (playingTimer !== null) {
          env.clearTimeout(playingTimer);
          playingTimer = null;
        }
        // One frame goes in before the recorder starts so that the first encoded frame is not blank.
        drawTakeFrame();
        activeRecorder.start(TIMESLICE_MS);
        phase = 'take';
        frameHandle = env.requestAnimationFrame(tick);
      })
    );
    playingTimer = env.setTimeout(() => fail(new Error('The take recording did not start playing in time.')), PLAYING_TIMEOUT_MS);
    media.play().catch((error: unknown) => fail(asError('The take recording could not start playing.', error)));

    await race(stopped);
    const blob = new Blob(chunks, { type: resultMimeType });
    if (blob.size === 0) {
      throw new Error('The take video came out empty.');
    }
    finished = true;
    onProgress(100);
    return { blob, mimeType: resultMimeType, extension: format.extension };
  } finally {
    finished = true;
    stopRecorder();
    if (frameHandle !== null) {
      const handle = frameHandle;
      attempt(() => env.cancelAnimationFrame(handle));
    }
    for (const timer of [fontsTimer, playingTimer, endTimer]) {
      if (timer !== null) {
        const handle = timer;
        attempt(() => env.clearTimeout(handle));
      }
    }
    for (const dispose of disposers.reverse()) {
      attempt(dispose);
    }
    if (element !== null) {
      const media = element;
      attempt(() => media.pause());
      attempt(() => media.removeAttribute('src'));
    }
    if (objectUrl !== null) {
      const url = objectUrl;
      attempt(() => env.revokeObjectURL(url));
    }
    for (const stream of streams) {
      for (const track of stream.getTracks()) {
        attempt(() => track.stop());
      }
    }
    if (audioContext !== null) {
      const context = audioContext;
      attempt(() => {
        context.close().catch(() => undefined);
      });
    }
  }
}
