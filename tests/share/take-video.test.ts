import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FREE_TAKE, type LocalRecording } from '../../src/storage/local-store';
import { TAKE_VIDEO_FONTS, takeVideoCrop, type TakeVideoBackground } from '../../src/share/take-video-layout';
import { chooseTakeVideoFormat, renderTakeVideo, type TakeVideoEnvironment } from '../../src/share/take-video';

// redesign-2026-11.md, share revision, take video (12, S2): the renderer, run against fakes of the media element, the canvas, the
// audio graph, the recorder, the frame clock and the page's visibility. Nothing here records a real video.

const log = vi.hoisted(() => [] as string[]);
const draws = vi.hoisted(() => [] as { kind: 'frame' | 'end'; atMs: number; background: unknown }[]);

vi.mock('../../src/share/take-video-layout', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../src/share/take-video-layout')>();
  return {
    ...original,
    drawTakeVideoFrame: vi.fn((_context: unknown, frame: { atMs: number; background: unknown }) => {
      draws.push({ kind: 'frame', atMs: frame.atMs, background: frame.background });
      log.push('draw frame');
    }),
    drawTakeVideoEndCard: vi.fn(() => {
      draws.push({ kind: 'end', atMs: -1, background: null });
      log.push('draw end');
    })
  };
});

const MP4_A = 'video/mp4;codecs=avc1.42E01E,mp4a.40.2';
const MP4_B = 'video/mp4;codecs=avc1,mp4a';
const WEBM_VP9 = 'video/webm;codecs=vp9,opus';
const WEBM_VP8 = 'video/webm;codecs=vp8,opus';
const USED_MS = 4_000;
const TOTAL_MS = USED_MS + 1_500;

function recording(overrides: Partial<LocalRecording> = {}): LocalRecording {
  return {
    id: 'r1',
    templateId: null,
    mimeType: 'audio/webm',
    hasVideo: false,
    width: null,
    height: null,
    frameRate: null,
    audioBitrate: 128_000,
    durationMs: USED_MS,
    createdAt: 1_000,
    blob: new Blob(['take']),
    isFinal: true,
    pitchSamples: [],
    take: FREE_TAKE,
    ...overrides
  };
}

class FakeTrack {
  stopped = false;
  constructor(readonly kind: 'video' | 'audio') {}
  stop() {
    this.stopped = true;
  }
}

class FakeStream {
  constructor(readonly tracks: FakeTrack[]) {}
  getTracks() {
    return this.tracks;
  }
  getVideoTracks() {
    return this.tracks.filter((track) => track.kind === 'video');
  }
  getAudioTracks() {
    return this.tracks.filter((track) => track.kind === 'audio');
  }
}

class FakeElement extends EventTarget {
  muted = true;
  playsInline = false;
  holdMetadata = false;
  private source = '';
  currentTime = 0;
  duration = Infinity;
  paused = true;
  readyState = 0;
  videoWidth = 1080;
  videoHeight = 1920;
  playCalls = 0;
  playResult: () => Promise<void> = () => Promise.resolve();
  get src(): string {
    return this.source;
  }
  set src(value: string) {
    this.source = value;
    // The metadata of a stored video arrives once the source is set, unless the test holds it back.
    if (value !== '' && !this.holdMetadata) {
      void Promise.resolve().then(() => {
        this.readyState = 1;
        this.fire('loadedmetadata');
      });
    }
  }
  play() {
    this.playCalls += 1;
    this.paused = false;
    return this.playResult();
  }
  pause() {
    this.paused = true;
  }
  removeAttribute(name: string) {
    if (name === 'src') {
      this.src = '';
    }
  }
  fire(type: string) {
    this.dispatchEvent(new Event(type));
  }
}

class FakeRecorder extends EventTarget {
  state: 'inactive' | 'recording' = 'inactive';
  startCalls: (number | undefined)[] = [];
  stopCalls = 0;
  chunks: Blob[] = [new Blob(['aaa']), new Blob(['bb'])];
  constructor(
    readonly stream: FakeStream,
    readonly options: MediaRecorderOptions
  ) {
    super();
  }
  start(timeslice?: number) {
    log.push('recorder start');
    this.startCalls.push(timeslice);
    this.state = 'recording';
  }
  stop() {
    log.push('recorder stop');
    this.stopCalls += 1;
    this.state = 'inactive';
    void Promise.resolve().then(() => {
      for (const data of this.chunks) {
        this.dispatchEvent(Object.assign(new Event('dataavailable'), { data }));
      }
      this.dispatchEvent(new Event('stop'));
    });
  }
}

class FakeAudioContext {
  state: 'suspended' | 'running' | 'closed';
  closed = false;
  resumed = false;
  readonly destination = { id: 'speakers' };
  readonly sources: { element: unknown; connections: unknown[] }[] = [];
  readonly destinationNode = { stream: new FakeStream([new FakeTrack('audio')]) };
  constructor(initial: 'suspended' | 'running') {
    this.state = initial;
  }
  createMediaElementSource(element: unknown) {
    const source = {
      element,
      connections: [] as unknown[],
      connect: (target: unknown) => {
        source.connections.push(target);
      }
    };
    this.sources.push(source);
    return source;
  }
  createMediaStreamDestination() {
    return this.destinationNode;
  }
  holdResume = false;
  resume() {
    this.resumed = true;
    if (this.holdResume) {
      return new Promise<void>(() => undefined);
    }
    this.state = 'running';
    return Promise.resolve();
  }
  close() {
    this.closed = true;
    this.state = 'closed';
    return Promise.resolve();
  }
}

interface Harness {
  env: TakeVideoEnvironment;
  elements: FakeElement[];
  contexts: FakeAudioContext[];
  recorders: FakeRecorder[];
  canvasStreams: FakeStream[];
  canvases: unknown[];
  urls: { created: string[]; revoked: string[] };
  supportAsked: string[];
  clock: { now: number };
  document: { visibilityState: 'visible' | 'hidden'; listeners: Set<() => void> };
  fontLoads: string[];
  fonts: { ready: Promise<unknown>; failLoad: boolean; hangLoad: boolean };
  fontsReady: { release: () => void };
  /** Runs the pending animation frame callbacks once (callbacks added while running wait for the next frame). */
  frame: () => void;
  /** Moves the fake wall clock and fires the timers that come due. */
  advance: (ms: number) => void;
  pendingFrames: () => number;
  pendingTimers: () => number;
  hide: () => void;
  element: () => FakeElement;
  recorder: () => FakeRecorder;
  context: () => FakeAudioContext;
}

function harness(options: { supported?: string[]; contextState?: 'suspended' | 'running'; holdFonts?: boolean; holdMetadata?: boolean; holdResume?: boolean; playResult?: () => Promise<void> } = {}): Harness {
  const supported = new Set(options.supported ?? [MP4_A, MP4_B, WEBM_VP9, WEBM_VP8]);
  const elements: FakeElement[] = [];
  const contexts: FakeAudioContext[] = [];
  const recorders: FakeRecorder[] = [];
  const canvasStreams: FakeStream[] = [];
  const canvases: unknown[] = [];
  const urls = { created: [] as string[], revoked: [] as string[] };
  const supportAsked: string[] = [];
  const clock = { now: 10_000 };
  const document = { visibilityState: 'visible' as 'visible' | 'hidden', listeners: new Set<() => void>() };
  const fontLoads: string[] = [];
  let release: () => void = () => undefined;
  const fonts = {
    ready: options.holdFonts
      ? new Promise<unknown>((resolve) => {
          release = () => resolve(undefined);
        })
      : Promise.resolve(undefined),
    failLoad: false,
    hangLoad: false
  };
  let nextHandle = 1;
  const frames = new Map<number, () => void>();
  const timers = new Map<number, { due: number; callback: () => void }>();

  const env: TakeVideoEnvironment = {
    createMediaElement: () => {
      const element = new FakeElement();
      elements.push(element);
      element.holdMetadata = options.holdMetadata ?? false;
      if (options.playResult) {
        element.playResult = options.playResult;
      }
      return element as unknown as HTMLVideoElement;
    },
    createCanvas: (width, height) => {
      const track = new FakeTrack('video');
      const stream = new FakeStream([track]);
      canvasStreams.push(stream);
      const canvas = { width, height, getContext: () => ({ id: 'ctx' }), captureStream: (fps: number) => Object.assign(stream, { fps }) };
      canvases.push(canvas);
      return canvas as unknown as HTMLCanvasElement;
    },
    createAudioContext: () => {
      const context = new FakeAudioContext(options.contextState ?? 'running');
      context.holdResume = options.holdResume ?? false;
      contexts.push(context);
      return context as unknown as AudioContext;
    },
    createMediaStream: (tracks) => new FakeStream(tracks as unknown as FakeTrack[]) as unknown as MediaStream,
    createRecorder: (stream, recorderOptions) => {
      const recorder = new FakeRecorder(stream as unknown as FakeStream, recorderOptions);
      recorders.push(recorder);
      return recorder as unknown as MediaRecorder;
    },
    isTypeSupported: (mimeType) => {
      supportAsked.push(mimeType);
      return supported.has(mimeType);
    },
    createObjectURL: (blob) => {
      const url = `blob:take-${urls.created.length}-${blob.size}`;
      urls.created.push(url);
      return url;
    },
    revokeObjectURL: (url) => {
      urls.revoked.push(url);
    },
    requestAnimationFrame: (callback) => {
      const handle = nextHandle++;
      frames.set(handle, callback);
      return handle;
    },
    cancelAnimationFrame: (handle) => {
      frames.delete(handle);
    },
    setTimeout: (callback, delayMs) => {
      const handle = nextHandle++;
      timers.set(handle, { due: clock.now + delayMs, callback });
      return handle;
    },
    clearTimeout: (handle) => {
      timers.delete(handle);
    },
    now: () => clock.now,
    document: {
      get visibilityState() {
        return document.visibilityState;
      },
      fonts: {
        load: (font: string) => {
          fontLoads.push(font);
          log.push('fonts.load');
          if (fonts.hangLoad) {
            return new Promise<FontFace[]>(() => undefined);
          }
          return fonts.failLoad ? Promise.reject(new Error('no font')) : Promise.resolve([]);
        },
        get ready() {
          log.push('fonts.ready');
          return fonts.ready as Promise<FontFaceSet>;
        }
      },
      addEventListener: (_type, listener) => {
        document.listeners.add(listener);
      },
      removeEventListener: (_type, listener) => {
        document.listeners.delete(listener);
      }
    }
  };

  return {
    env,
    elements,
    contexts,
    recorders,
    canvasStreams,
    canvases,
    urls,
    supportAsked,
    clock,
    document,
    fontLoads,
    fonts,
    fontsReady: { release },
    frame: () => {
      const due = [...frames.entries()];
      frames.clear();
      for (const [, callback] of due) {
        callback();
      }
    },
    advance: (ms) => {
      clock.now += ms;
      for (const [handle, timer] of [...timers.entries()]) {
        if (timer.due <= clock.now && timers.has(handle)) {
          timers.delete(handle);
          timer.callback();
        }
      }
    },
    pendingFrames: () => frames.size,
    pendingTimers: () => timers.size,
    hide: () => {
      document.visibilityState = 'hidden';
      for (const listener of [...document.listeners]) {
        listener();
      }
    },
    element: () => elements[0],
    recorder: () => recorders[0],
    context: () => contexts[0]
  };
}

/** Lets every pending promise step run; the fakes use only microtasks. */
async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

interface Run {
  promise: Promise<unknown>;
  progress: number[];
  controller: AbortController;
  outcome: () => Promise<{ ok: true; value: Awaited<ReturnType<typeof renderTakeVideo>> } | { ok: false; error: unknown }>;
}

function start(h: Harness, recordingOverrides: Partial<LocalRecording> = {}, signal?: AbortController): Run {
  const controller = signal ?? new AbortController();
  const progress: number[] = [];
  const promise = renderTakeVideo(
    { recording: recording(recordingOverrides), title: 'Song', subtitle: 'A to B', locale: 'en' },
    { signal: controller.signal, onProgress: (percent) => progress.push(percent) },
    h.env
  );
  promise.catch(() => undefined);
  return {
    promise,
    progress,
    controller,
    outcome: () => promise.then((value) => ({ ok: true as const, value }), (error: unknown) => ({ ok: false as const, error }))
  };
}

/** Starts a render and brings it to the first `playing` event. */
async function startPlaying(h: Harness, recordingOverrides: Partial<LocalRecording> = {}): Promise<Run> {
  const run = start(h, recordingOverrides);
  await settle();
  h.element().fire('playing');
  return run;
}

/** Plays the take part to its end and the end card to its end, returning once the render has resolved. */
async function playThrough(h: Harness, run: Run): Promise<void> {
  h.element().currentTime = USED_MS / 1_000;
  h.frame();
  h.advance(1_500);
  await run.outcome();
}

function expectCleaned(h: Harness): void {
  expect(h.pendingFrames()).toBe(0);
  expect(h.pendingTimers()).toBe(0);
  expect(h.document.listeners.size).toBe(0);
  for (const element of h.elements) {
    expect(element.paused).toBe(true);
    expect(element.src).toBe('');
  }
  expect(h.urls.revoked).toEqual(h.urls.created);
  for (const stream of h.canvasStreams) {
    expect(stream.tracks.every((track) => track.stopped)).toBe(true);
  }
  for (const context of h.contexts) {
    expect(context.closed).toBe(true);
    expect(context.destinationNode.stream.tracks.every((track) => track.stopped)).toBe(true);
  }
}

function expectAbort(result: Awaited<ReturnType<Run['outcome']>>): void {
  expect(result.ok).toBe(false);
  expect(result.ok === false && result.error).toBeInstanceOf(DOMException);
  expect(result.ok === false && (result.error as DOMException).name).toBe('AbortError');
}

function expectPlainFailure(result: Awaited<ReturnType<Run['outcome']>>): void {
  expect(result.ok).toBe(false);
  const error = result.ok === false ? result.error : null;
  expect(error).toBeInstanceOf(Error);
  expect((error as Error).name).not.toBe('AbortError');
}

beforeEach(() => {
  log.length = 0;
  draws.length = 0;
});

describe('chooseTakeVideoFormat', () => {
  it.each([
    [[MP4_A, MP4_B, WEBM_VP9, WEBM_VP8], MP4_A, 'mp4'],
    [[MP4_B, WEBM_VP9, WEBM_VP8], MP4_B, 'mp4'],
    [[WEBM_VP9, WEBM_VP8], WEBM_VP9, 'webm'],
    [[WEBM_VP8], WEBM_VP8, 'webm']
  ] as const)('picks the first supported format of the order (%#)', (supported, mimeType, extension) => {
    expect(chooseTakeVideoFormat((candidate) => supported.includes(candidate as never))).toEqual({ mimeType, extension });
  });

  it('never picks MP4 when only a bare video/mp4 is supported, and never asks for it', () => {
    const asked: string[] = [];
    const picked = chooseTakeVideoFormat((candidate) => {
      asked.push(candidate);
      return candidate === 'video/mp4';
    });
    expect(picked).toBeNull();
    expect(asked).not.toContain('video/mp4');
    expect(asked).toEqual([MP4_A, MP4_B, WEBM_VP9, WEBM_VP8]);
  });

  it('is null when nothing is supported', () => {
    expect(chooseTakeVideoFormat(() => false)).toBeNull();
  });
});

describe('renderTakeVideo setup', () => {
  it('rejects with a plain error and creates nothing when no format is supported', async () => {
    const h = harness({ supported: ['video/mp4'] });
    const result = await start(h).outcome();
    expectPlainFailure(result);
    expect(h.elements).toHaveLength(0);
    expect(h.contexts).toHaveLength(0);
    expect(h.recorders).toHaveLength(0);
    expect(h.canvases).toHaveLength(0);
    expect(h.urls.created).toHaveLength(0);
    expect(h.fontLoads).toHaveLength(0);
  });

  it('makes no element when the signal is already aborted', async () => {
    const h = harness();
    const controller = new AbortController();
    controller.abort();
    const result = await start(h, {}, controller).outcome();
    expectAbort(result);
    expect(h.elements).toHaveLength(0);
    expect(h.contexts).toHaveLength(0);
    expect(h.urls.created).toHaveLength(0);
  });

  it('loads every font of the frames and waits for them before the first draw, also when a load rejects', async () => {
    const h = harness({ holdFonts: true });
    h.fonts.failLoad = true;
    const run = start(h);
    await settle();
    expect(h.fontLoads).toEqual([...TAKE_VIDEO_FONTS]);
    expect(h.elements).toHaveLength(0);
    h.fontsReady.release();
    await settle();
    expect(h.elements).toHaveLength(1);
    h.element().fire('playing');
    expect(log.indexOf('fonts.ready')).toBeGreaterThanOrEqual(0);
    expect(log.indexOf('fonts.ready')).toBeLessThan(log.indexOf('draw frame'));
    expect(log.lastIndexOf('fonts.load')).toBeLessThan(log.indexOf('draw frame'));
    await playThrough(h, run);
    expect(draws.at(0)?.kind).toBe('frame');
  });

  it('goes on after 10 s when the fonts never become ready, and not before', async () => {
    const h = harness({ holdFonts: true });
    const run = start(h);
    await settle();
    h.advance(9_999);
    await settle();
    expect(h.elements).toHaveLength(0);
    expect(h.pendingTimers()).toBe(1);

    h.advance(1);
    await settle();
    expect(h.elements).toHaveLength(1);
    expect(h.pendingTimers()).toBe(1);
    h.element().fire('playing');
    await playThrough(h, run);
    const result = await run.outcome();
    expect(result.ok).toBe(true);
    expectCleaned(h);
  });

  it('goes on after 10 s when a font load never settles', async () => {
    const h = harness();
    h.fonts.hangLoad = true;
    const run = start(h);
    await settle();
    expect(h.elements).toHaveLength(0);

    h.advance(10_000);
    await settle();
    expect(h.elements).toHaveLength(1);
    h.element().fire('playing');
    await playThrough(h, run);
    expect((await run.outcome()).ok).toBe(true);
    expectCleaned(h);
  });

  it('does not leave the 10 s font timer behind when the fonts are ready in time', async () => {
    const h = harness();
    const run = start(h);
    await settle();
    expect(h.pendingTimers()).toBe(1);
    h.element().fire('playing');
    expect(h.pendingTimers()).toBe(0);
    await playThrough(h, run);
  });

  it('makes a fresh element with the sound on, inline, from an object URL of the take blob', async () => {
    const h = harness();
    const run = start(h, { blob: new Blob(['12345']) });
    await settle();
    expect(h.elements).toHaveLength(1);
    expect(h.element().muted).toBe(false);
    expect(h.element().playsInline).toBe(true);
    expect(h.urls.created).toHaveLength(1);
    expect(h.element().src).toBe(h.urls.created[0]);
    expect(h.element().playCalls).toBe(1);
    run.controller.abort();
    await run.outcome();
  });

  it('uses the card background for a sound take and the cropped video for a video take', async () => {
    const sound = harness();
    const soundRun = await startPlaying(sound);
    expect(draws[0].background).toEqual({ kind: 'card', title: 'Song', subtitle: 'A to B' } satisfies TakeVideoBackground);
    await playThrough(sound, soundRun);

    draws.length = 0;
    const video = harness();
    const run = start(video, { hasVideo: true });
    await settle();
    video.element().videoWidth = 1080;
    video.element().videoHeight = 1920;
    video.element().fire('playing');
    expect(draws[0].background).toEqual({ kind: 'video', source: video.element(), crop: takeVideoCrop(1080, 1920) });
    await playThrough(video, run);
  });

  it('takes the crop from the size of the element, not from the width and height stored with the take', async () => {
    const h = harness({ holdMetadata: true });
    const run = start(h, { hasVideo: true, width: 960, height: 540 });
    await settle();
    h.element().videoWidth = 1280;
    h.element().videoHeight = 720;
    h.element().readyState = 1;
    h.element().fire('loadedmetadata');
    await settle();
    h.element().fire('playing');

    expect(draws[0].background).toEqual({ kind: 'video', source: h.element(), crop: takeVideoCrop(1280, 720) });
    expect(takeVideoCrop(1280, 720)).not.toEqual(takeVideoCrop(960, 540));
    await playThrough(h, run);
  });

  it('waits for the metadata of a video take before it computes the crop', async () => {
    const h = harness({ holdMetadata: true });
    const run = start(h, { hasVideo: true });
    await settle();
    expect(h.elements).toHaveLength(1);
    expect(h.contexts).toHaveLength(0);
    h.element().videoWidth = 1280;
    h.element().videoHeight = 720;
    h.element().readyState = 1;
    h.element().fire('loadedmetadata');
    await settle();
    expect(h.contexts).toHaveLength(1);
    h.element().fire('playing');
    expect(draws[0].background).toEqual({ kind: 'video', source: h.element(), crop: takeVideoCrop(1280, 720) });
    await playThrough(h, run);
  });
});

describe('the audio graph', () => {
  it('has one source that is connected only to the stream destination, never to the speakers', async () => {
    const h = harness();
    const run = await startPlaying(h);
    const context = h.context();
    expect(context.sources).toHaveLength(1);
    expect(context.sources[0].element).toBe(h.element());
    expect(context.sources[0].connections).toEqual([context.destinationNode]);
    expect(context.sources[0].connections).not.toContain(context.destination);
    await playThrough(h, run);
  });

  it('resumes a suspended context and leaves a running one alone', async () => {
    const suspended = harness({ contextState: 'suspended' });
    const first = await startPlaying(suspended);
    expect(suspended.context().resumed).toBe(true);
    await playThrough(suspended, first);

    const running = harness({ contextState: 'running' });
    const second = await startPlaying(running);
    expect(running.context().resumed).toBe(false);
    await playThrough(running, second);
  });

  it('closes the context after success', async () => {
    const h = harness();
    const run = await startPlaying(h);
    await playThrough(h, run);
    expect(h.context().closed).toBe(true);
  });
});

describe('the recorder', () => {
  it('records the canvas video track and the destination audio track at the chosen bitrates', async () => {
    const h = harness();
    const run = await startPlaying(h);
    const recorder = h.recorder();
    expect(h.canvasStreams[0]).toBeDefined();
    expect((h.canvasStreams[0] as unknown as { fps: number }).fps).toBe(30);
    expect((h.canvases[0] as { width: number; height: number }).width).toBe(720);
    expect((h.canvases[0] as { width: number; height: number }).height).toBe(1280);
    expect(recorder.stream.tracks).toEqual([h.canvasStreams[0].tracks[0], h.context().destinationNode.stream.tracks[0]]);
    expect(recorder.options).toEqual({ mimeType: MP4_A, videoBitsPerSecond: 2_500_000, audioBitsPerSecond: 128_000 });
    expect(recorder.startCalls).toEqual([1_000]);
    await playThrough(h, run);
  });

  it('starts only at the playing event, after one drawn frame', async () => {
    const h = harness();
    const run = start(h);
    await settle();
    expect(h.recorder().state).toBe('inactive');
    expect(h.recorder().startCalls).toEqual([]);
    expect(draws).toHaveLength(0);
    h.element().fire('playing');
    expect(h.recorder().startCalls).toHaveLength(1);
    expect(log.indexOf('draw frame')).toBeGreaterThanOrEqual(0);
    expect(log.indexOf('draw frame')).toBeLessThan(log.indexOf('recorder start'));
    await playThrough(h, run);
  });

  it('gives a WebM result when only WebM is supported', async () => {
    const h = harness({ supported: [WEBM_VP8] });
    const run = await startPlaying(h);
    expect(h.recorder().options.mimeType).toBe(WEBM_VP8);
    await playThrough(h, run);
    const result = await run.outcome();
    expect(result.ok && result.value.extension).toBe('webm');
    expect(result.ok && result.value.mimeType).toBe('video/webm');
  });

  it('resolves the joined chunks as a blob of the chosen type', async () => {
    const h = harness();
    const run = await startPlaying(h);
    await playThrough(h, run);
    const result = await run.outcome();
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.extension).toBe('mp4');
      expect(result.value.mimeType).toBe('video/mp4');
      expect(result.value.blob.type).toBe('video/mp4');
      expect(result.value.blob.size).toBe(5);
    }
    expectCleaned(h);
  });
});

describe('the clock', () => {
  it('draws each frame at the element currentTime', async () => {
    const h = harness();
    const run = await startPlaying(h);
    for (const seconds of [0.5, 1.25, 2.5]) {
      h.element().currentTime = seconds;
      h.frame();
    }
    expect(draws.map((draw) => draw.atMs)).toEqual([0, 500, 1_250, 2_500]);
    await playThrough(h, run);
  });

  it('ends the take part at the stored length although the element duration is Infinity', async () => {
    const h = harness();
    const run = await startPlaying(h);
    expect(h.element().duration).toBe(Infinity);
    h.element().currentTime = 3.999;
    h.frame();
    expect(h.element().paused).toBe(false);
    expect(draws.at(-1)?.kind).toBe('frame');
    h.element().currentTime = 4;
    h.frame();
    expect(h.element().paused).toBe(true);
    expect(draws.at(-1)?.kind).toBe('end');
    await playThrough(h, run);
  });

  it.each([
    ['a finite element duration of 90 s is longer than a stored 70 s take: the take part ends at 60 s', 70_000, 90, 60],
    ['a finite element duration of 90 s is longer than a stored 30 s take: the take part ends at 30 s', 30_000, 90, 30]
  ])('ends the take part at the stored length, not the element duration: %s', async (_name, durationMs, elementDurationSec, endSec) => {
    const h = harness();
    const run = await startPlaying(h, { durationMs });
    h.element().duration = elementDurationSec;
    h.element().currentTime = endSec - 0.1;
    h.frame();
    expect(h.element().paused).toBe(false);
    expect(draws.at(-1)?.kind).toBe('frame');
    h.element().currentTime = endSec;
    h.frame();
    expect(h.element().paused).toBe(true);
    expect(draws.at(-1)?.kind).toBe('end');
    h.advance(1_500);
    expect((await run.outcome()).ok).toBe(true);
  });

  it('caps a long take at 60 s', async () => {
    const h = harness();
    const run = await startPlaying(h, { durationMs: 90_000 });
    h.element().currentTime = 59.9;
    h.frame();
    expect(draws.at(-1)?.kind).toBe('frame');
    h.element().currentTime = 60;
    h.frame();
    expect(draws.at(-1)?.kind).toBe('end');
    h.advance(1_500);
    expect((await run.outcome()).ok).toBe(true);
  });

  it('also ends the take part when the element ends before the stored length', async () => {
    const h = harness();
    const run = await startPlaying(h);
    h.element().currentTime = 1;
    h.frame();
    h.element().fire('ended');
    expect(h.element().paused).toBe(true);
    expect(draws.at(-1)?.kind).toBe('end');
    h.advance(1_500);
    const result = await run.outcome();
    expect(result.ok).toBe(true);
  });

  it('draws the end card for 1500 ms with the element paused, keeps the frames coming, then stops the recorder', async () => {
    const h = harness();
    const run = await startPlaying(h);
    h.element().currentTime = 4;
    h.frame();
    expect(h.recorder().stopCalls).toBe(0);
    const endDraws = () => draws.filter((draw) => draw.kind === 'end').length;
    const before = endDraws();
    h.advance(700);
    h.frame();
    h.advance(700);
    h.frame();
    expect(endDraws()).toBe(before + 2);
    expect(h.element().paused).toBe(true);
    expect(h.recorder().stopCalls).toBe(0);
    h.advance(100);
    expect(h.recorder().stopCalls).toBe(1);
    expect(h.recorder().state).toBe('inactive');
    expect((await run.outcome()).ok).toBe(true);
    expect(draws.filter((draw) => draw.kind === 'frame').at(-1)?.atMs).toBeLessThan(4_000);
  });

  it('does not draw again after the recorder was told to stop', async () => {
    const h = harness();
    const run = await startPlaying(h);
    await playThrough(h, run);
    const count = draws.length;
    h.frame();
    expect(draws).toHaveLength(count);
  });
});

describe('the progress', () => {
  it('follows floor(made / (used + 1500) * 100) with the element clock, then the end card time, and ends at 100', async () => {
    const h = harness();
    const run = await startPlaying(h);
    h.element().currentTime = 1;
    h.frame();
    h.element().currentTime = 2.75;
    h.frame();
    h.element().currentTime = 3.9;
    h.frame();
    expect(run.progress).toEqual([Math.floor((1_000 / TOTAL_MS) * 100), 50, 70]);
    h.element().currentTime = 4;
    h.frame();
    expect(run.progress.at(-1)).toBe(Math.floor((4_000 / TOTAL_MS) * 100));
    h.advance(750);
    h.frame();
    expect(run.progress.at(-1)).toBe(Math.floor((4_750 / TOTAL_MS) * 100));
    h.advance(750);
    await run.outcome();
    expect(run.progress.at(-1)).toBe(100);
    expect(run.progress.filter((percent) => percent === 100)).toHaveLength(1);
  });

  it('never goes back and reports only changes when the currentTime jumps back', async () => {
    const h = harness();
    const run = await startPlaying(h);
    h.element().currentTime = 2.75;
    h.frame();
    h.element().currentTime = 1;
    h.frame();
    h.element().currentTime = 2.75;
    h.frame();
    h.element().currentTime = 3;
    h.frame();
    expect(run.progress).toEqual([50, 54]);
    await playThrough(h, run);
    for (let index = 1; index < run.progress.length; index += 1) {
      expect(run.progress[index]).toBeGreaterThan(run.progress[index - 1]);
    }
    expect(run.progress.every((percent) => percent >= 0 && percent <= 100)).toBe(true);
  });

  it('is clamped to 100 when the element clock runs past the stored length', async () => {
    const h = harness();
    const run = await startPlaying(h);
    h.element().currentTime = 3.99;
    h.frame();
    h.element().currentTime = 99;
    h.frame();
    h.advance(1_500);
    await run.outcome();
    expect(Math.max(...run.progress)).toBe(100);
  });
});

describe('aborting', () => {
  async function expectAbortedClean(h: Harness, run: Run): Promise<void> {
    const drawsAtAbort = draws.length;
    const result = await run.outcome();
    expectAbort(result);
    h.frame();
    h.advance(5_000);
    expect(draws).toHaveLength(drawsAtAbort);
    expect(h.recorders.every((recorder) => recorder.state === 'inactive')).toBe(true);
    expectCleaned(h);
  }

  it('stops while the fonts are loading', async () => {
    const h = harness({ holdFonts: true });
    const run = start(h);
    await settle();
    run.controller.abort();
    await expectAbortedClean(h, run);
    expect(h.elements).toHaveLength(0);
  });

  it('stops before the take starts playing', async () => {
    const h = harness();
    const run = start(h);
    await settle();
    expect(h.recorder().state).toBe('inactive');
    run.controller.abort();
    await expectAbortedClean(h, run);
    expect(h.recorder().startCalls).toEqual([]);
  });

  it('stops while waiting for the metadata of a video take', async () => {
    const h = harness({ holdMetadata: true });
    const run = start(h, { hasVideo: true });
    await settle();
    expect(h.contexts).toHaveLength(0);
    run.controller.abort();
    await expectAbortedClean(h, run);
  });

  it('stops during play without a blob and stops the recorder', async () => {
    const h = harness();
    const run = await startPlaying(h);
    h.element().currentTime = 1;
    h.frame();
    run.controller.abort();
    expect(h.recorder().stopCalls).toBe(1);
    await expectAbortedClean(h, run);
  });

  it('stops during the end card', async () => {
    const h = harness();
    const run = await startPlaying(h);
    h.element().currentTime = 4;
    h.frame();
    h.advance(500);
    h.frame();
    run.controller.abort();
    await expectAbortedClean(h, run);
    expect(h.recorder().stopCalls).toBe(1);
  });

  it('stops while the recorder is finishing and resolves no blob', async () => {
    const h = harness();
    const run = await startPlaying(h);
    h.element().currentTime = 4;
    h.frame();
    h.advance(1_500);
    run.controller.abort();
    await expectAbortedClean(h, run);
  });

  it.each(['before playing', 'during play', 'during the end card'])('stops when the page goes to the background %s', async (when) => {
    const h = harness();
    const run = start(h);
    await settle();
    if (when !== 'before playing') {
      h.element().fire('playing');
      h.element().currentTime = when === 'during play' ? 1 : 4;
      h.frame();
    }
    h.hide();
    await expectAbortedClean(h, run);
  });

  it('does not start when the page is already in the background', async () => {
    const h = harness();
    h.document.visibilityState = 'hidden';
    const result = await start(h).outcome();
    expectAbort(result);
    expect(h.elements).toHaveLength(0);
  });

  it('lets a second render after an abort use a new element and context and succeed', async () => {
    const h = harness();
    const first = await startPlaying(h);
    first.controller.abort();
    expectAbort(await first.outcome());

    const second = start(h);
    await settle();
    expect(h.elements).toHaveLength(2);
    expect(h.contexts).toHaveLength(2);
    expect(h.recorders).toHaveLength(2);
    h.elements[1].fire('playing');
    h.elements[1].currentTime = 4;
    h.frame();
    h.advance(1_500);
    const result = await second.outcome();
    expect(result.ok).toBe(true);
    expect(h.contexts.every((context) => context.closed)).toBe(true);
    expectCleaned(h);
  });
});

describe('failing', () => {
  async function expectFailedClean(h: Harness, run: Run): Promise<void> {
    const drawsAtFailure = draws.length;
    expectPlainFailure(await run.outcome());
    h.frame();
    h.advance(20_000);
    expect(draws).toHaveLength(drawsAtFailure);
    expectCleaned(h);
  }

  it('fails when the element reports an error', async () => {
    const h = harness();
    const run = await startPlaying(h);
    h.element().currentTime = 1;
    h.frame();
    h.element().fire('error');
    await expectFailedClean(h, run);
  });

  it('fails when the element reports an error before it plays', async () => {
    const h = harness();
    const run = start(h);
    await settle();
    h.element().fire('error');
    await expectFailedClean(h, run);
  });

  it('fails when the recorder reports an error', async () => {
    const h = harness();
    const run = await startPlaying(h);
    h.recorder().dispatchEvent(new Event('error'));
    await expectFailedClean(h, run);
    expect(h.recorder().state).toBe('inactive');
  });

  it('fails on an empty result', async () => {
    const h = harness();
    const run = start(h);
    await settle();
    h.recorder().chunks = [new Blob([])];
    h.element().fire('playing');
    h.element().currentTime = 4;
    h.frame();
    h.advance(1_500);
    await expectFailedClean(h, run);
    expect(run.progress.at(-1)).not.toBe(100);
  });

  it('fails when play() rejects, also with an AbortError of its own', async () => {
    const h = harness({ playResult: () => Promise.reject(new DOMException('interrupted', 'AbortError')) });
    const run = start(h);
    await settle();
    await expectFailedClean(h, run);
  });

  it('fails when no playing event comes within 10 s, and not a millisecond earlier', async () => {
    const h = harness();
    const run = start(h);
    let settled = false;
    void run.outcome().then(() => {
      settled = true;
    });
    await settle();
    h.advance(9_999);
    await settle();
    expect(settled).toBe(false);
    expect(h.recorder().startCalls).toEqual([]);
    h.advance(1);
    await settle();
    expect(settled).toBe(true);
    await expectFailedClean(h, run);
  });

  it('fails when a suspended audio context does not resume within 10 s', async () => {
    const h = harness({ contextState: 'suspended', holdResume: true });
    const run = start(h);
    await settle();
    h.advance(9_999);
    expect(h.context().resumed).toBe(true);
    expect(h.pendingTimers()).toBe(1);
    h.advance(1);
    await expectFailedClean(h, run);
  });

  it('fails when the metadata of a video take does not arrive within 10 s', async () => {
    const h = harness({ holdMetadata: true });
    const run = start(h, { hasVideo: true });
    await settle();
    h.advance(9_999);
    expect(h.contexts).toHaveLength(0);
    expect(h.pendingTimers()).toBe(1);
    h.advance(1);
    await expectFailedClean(h, run);
  });

  it('does not time out once playing has come', async () => {
    const h = harness();
    const run = await startPlaying(h);
    h.advance(10_000);
    h.element().currentTime = 4;
    h.frame();
    h.advance(1_500);
    expect((await run.outcome()).ok).toBe(true);
  });
});
