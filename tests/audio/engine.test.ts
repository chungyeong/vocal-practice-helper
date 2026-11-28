import { processOffline } from '@soundtouchjs/audio-worklet';
import * as audioEngine from '../../src/audio/engine';
import { LocalAudioEngine, PlaybackIntentGate, PreparedShiftCache, isUsableShiftRender, resolvePlaybackOffset, resolvePlaybackSegment } from '../../src/audio/engine';
import type { Segment } from '../../src/domain/models';
import { LocalPracticeSession } from '../../src/app-runtime';
import type { PracticeTemplate } from '../../src/storage/local-store';

vi.mock('@soundtouchjs/audio-worklet', () => ({
  processOffline: vi.fn(
    async (options: {
      input: { numberOfChannels: number; length: number; sampleRate: number };
      playbackRate?: number;
    }) => {
      const rate = options.playbackRate ?? 1;
      const length = Math.ceil(options.input.length / rate);
      const channels = Array.from({ length: options.input.numberOfChannels }, () => new Float32Array(length));
      return {
        numberOfChannels: options.input.numberOfChannels,
        length,
        sampleRate: options.input.sampleRate,
        duration: length / options.input.sampleRate,
        getChannelData: (channel: number) => {
          const data = channels.at(channel);
          if (!data) {
            throw new Error(`missing rendered channel ${channel}`);
          }
          return data;
        }
      };
    }
  )
}));

vi.mock('@soundtouchjs/audio-worklet/processor?url', () => ({ default: 'stub-processor-url' }));

describe('local source playback segments', () => {
  it('uses the complete decoded source when a template has no segment', () => {
    expect(resolvePlaybackSegment(null, 180)).toEqual({ startSec: 0, durationSec: 180 });
  });

  it('uses a validated practice range without extending beyond source duration', () => {
    expect(
      resolvePlaybackSegment({ startSec: 40, endSec: 50, sourceDurationSec: 180 }, 180)
    ).toEqual({ startSec: 40, durationSec: 10 });
  });

  it('rejects a segment that would overrun the decoded source', () => {
    expect(() => resolvePlaybackSegment({ startSec: 170, endSec: 190, sourceDurationSec: 190 }, 180)).toThrow(
      '연습 구간이 원곡 길이를 벗어났습니다.'
    );
  });

  it('preserves the elapsed offset within a paused practice segment', () => {
    expect(resolvePlaybackOffset({ offsetSec: 4, startedAtSec: 10, nowSec: 13.25, durationSec: 12 })).toBeCloseTo(7.25);
    expect(resolvePlaybackOffset({ offsetSec: 4, startedAtSec: 10, nowSec: 30, durationSec: 12 })).toBe(12);
  });

  it('exposes the active source-song position from the current practice segment only while playing', () => {
    const engine = new LocalAudioEngine() as unknown as {
      context: { currentTime: number } | null;
      activePlayback: { segment: { startSec: number; durationSec: number }; offsetSec: number; startedAtSec: number } | null;
      playbackPositionSec: number | null;
    };
    engine.context = { currentTime: 13.25 };
    engine.activePlayback = { segment: { startSec: 40, durationSec: 12 }, offsetSec: 0, startedAtSec: 10 };

    expect(engine.playbackPositionSec).toBeCloseTo(43.25);

    engine.activePlayback = null;
    expect(engine.playbackPositionSec).toBeNull();
  });

  // Redesign §5-5 "파형"(2026-11-28): the waveform shows how loud each part is, not its peak, so a song mastered to full
  // scale still shows its chorus taller than its verse.
  const waveform = (channels: number[][]) => ({
    numberOfChannels: channels.length,
    length: channels[0]!.length,
    getChannelData: (channel: number) => new Float32Array(channels[channel]!)
  });

  it('draws a loud part taller than a quiet part whose peaks also reach full scale', () => {
    const loud = Array.from({ length: 100 }, (_, index) => (index % 2 === 0 ? 0.9 : -0.9));
    const quietWithSpikes = Array.from({ length: 100 }, (_, index) => (index % 25 === 0 ? 1 : index % 2 === 0 ? 0.1 : -0.1));
    const levels = audioEngine.createWaveformPeaks(waveform([[...loud, ...quietWithSpikes]]), 2);
    expect(levels[0]).toBe(1);
    expect(levels[1]).toBeLessThan(0.6);
    expect(levels[1]).toBeGreaterThan(0);
  });

  it('maps 18 dB below the loudest part to the floor, linearly in decibels, over every channel', () => {
    const levels = audioEngine.createWaveformPeaks(waveform([
      [0.8, 0.8, 0.4, 0.4, 0.8 / 8, 0.8 / 8, 0.8 / 16, 0.8 / 16],
      [-0.8, -0.8, -0.4, -0.4, -0.8 / 8, -0.8 / 8, -0.8 / 16, -0.8 / 16]
    ]), 4);
    // Half the amplitude is 6.02 dB down; an eighth is 18.06 dB down (below the floor); a sixteenth is further down.
    expect(levels).toEqual([1, Number((1 - (20 * Math.log10(2)) / 18).toFixed(4)), 0, 0]);
  });

  it('leaves a sample that is not a finite number out of its bucket', () => {
    const steady = (bad: number) => Array.from({ length: 40 }, (_, index) => (index === 5 ? bad : 0.5));
    expect(audioEngine.createWaveformPeaks(waveform([steady(Number.POSITIVE_INFINITY)]), 4)).toEqual([1, 1, 1, 1]);
    expect(audioEngine.createWaveformPeaks(waveform([steady(Number.NaN)]), 4)).toEqual([1, 1, 1, 1]);
  });

  it('gives silence no height, and a silent song no height anywhere', () => {
    expect(audioEngine.createWaveformPeaks(waveform([[0.5, 0.5, 0, 0]]), 2)).toEqual([1, 0]);
    expect(audioEngine.createWaveformPeaks(waveform([[0, 0, 0, 0]]), 2)).toEqual([0, 0]);
  });

  it('keeps only the current local shifted render and rejects an invalid render before playback', () => {
    const cache = new PreparedShiftCache<object>();
    const segment = { startSec: 12, durationSec: 8 };
    const rendered = {};

    cache.set(-2, segment, rendered);
    expect(cache.get(-2, segment)).toBe(rendered);
    expect(cache.get(-1, segment)).toBeNull();

    expect(isUsableShiftRender({ duration: 8, numberOfChannels: 1, length: 4, getChannelData: () => new Float32Array([0, 0.1, -0.1, 0]) }, 8)).toBe(true);
    expect(isUsableShiftRender({ duration: 8, numberOfChannels: 1, length: 4, getChannelData: () => new Float32Array([0, Number.NaN, 0, 0]) }, 8)).toBe(false);
  });

  it('invalidates a deferred local render after pause or navigation so stale audio cannot start', () => {
    const intents = new PlaybackIntentGate();
    const deferredRender = intents.begin();

    intents.cancel();

    expect(intents.isCurrent(deferredRender)).toBe(false);
    expect(intents.isCurrent(intents.begin())).toBe(true);
  });

  it('rejects app-owned playback failures with a finite structured reason', async () => {
    const engine = new LocalAudioEngine();

    await expect(engine.play({
      segment: null,
      semitoneShift: 0,
      onEnded: vi.fn()
    })).rejects.toMatchObject({ reason: 'source-not-loaded' });
  });

  it('preserves a typed pitch-shift reason when capability blocks shifted rendering', async () => {
    const engine = new LocalAudioEngine() as unknown as {
      preflightCapability: { enabled: boolean; reason: string; standardPlaybackEnabled: true };
      prepareShiftedSegment(segment: { startSec: number; durationSec: number }, semitoneShift: number): Promise<unknown>;
    };
    engine.preflightCapability = {
      enabled: false,
      reason: 'render-failed',
      standardPlaybackEnabled: true
    };

    await expect(engine.prepareShiftedSegment({ startSec: 0, durationSec: 1 }, -2))
      .rejects.toMatchObject({ reason: 'render-failed' });
  });
});

interface FakeAudioBuffer {
  numberOfChannels: number;
  length: number;
  sampleRate: number;
  duration: number;
  getChannelData(channel: number): Float32Array;
}

function createFakeBuffer(numberOfChannels: number, length: number, sampleRate: number): FakeAudioBuffer {
  const channels = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
  return {
    numberOfChannels,
    length,
    sampleRate,
    duration: length / sampleRate,
    getChannelData: (channel) => {
      const data = channels.at(channel);
      if (!data) {
        throw new Error(`missing channel ${channel}`);
      }
      return data;
    }
  };
}

interface StubBufferSourceNode {
  buffer: FakeAudioBuffer | null;
  connect(destination: object): void;
  disconnect(): void;
  start(when: number, offsetSec?: number, durationSec?: number): void;
  stop(): void;
  addEventListener(type: string, listener: () => void, options?: { once?: boolean }): void;
}

interface StubAudioContext {
  readonly currentTime: number;
  readonly state: string;
  addEventListener(type: string, listener: () => void): void;
  destination: object;
  audioWorklet: object;
  resume(): Promise<void>;
  createBufferSource(): StubBufferSourceNode;
  createBuffer(numberOfChannels: number, length: number, sampleRate: number): FakeAudioBuffer;
}

interface SlowPlayRequest {
  segment: Segment | null;
  startSec?: number;
  semitoneShift: number;
  playbackRate: number;
  onEnded: () => void;
}

interface EngineInternals {
  context: StubAudioContext | null;
  decodedSource: FakeAudioBuffer | null;
  preflightCapability: { enabled: boolean; reason: string | null; standardPlaybackEnabled: true } | null;
  activePlayback: { playbackRate: number } | null;
  pausedPlayback: { offsetSec: number } | null;
  playbackPositionSec: number | null;
  play(request: SlowPlayRequest): Promise<'started' | 'cancelled'>;
  pause(): Promise<void>;
  resume(): Promise<'started' | 'cancelled'>;
}

interface StartCall {
  when: number;
  offsetSec: number | undefined;
  durationSec: number | undefined;
  buffer: FakeAudioBuffer | null;
}

function createSlowPlaybackHarness(sourceDurationSec: number) {
  const sampleRate = 1_000;
  const decodedSource = createFakeBuffer(1, Math.round(sourceDurationSec * sampleRate), sampleRate);
  const startCalls: StartCall[] = [];
  let currentTime = 0;
  const context: StubAudioContext = {
    get currentTime() {
      return currentTime;
    },
    state: 'running',
    addEventListener: vi.fn(),
    destination: {},
    audioWorklet: {},
    resume: vi.fn(async () => undefined),
    createBufferSource: () => {
      const node: StubBufferSourceNode = {
        buffer: null,
        connect: vi.fn(),
        disconnect: vi.fn(),
        start: (when, offsetSec, durationSec) => {
          startCalls.push({ when, offsetSec, durationSec, buffer: node.buffer });
        },
        stop: vi.fn(),
        addEventListener: vi.fn()
      };
      return node;
    },
    createBuffer: (numberOfChannels, length, rate) => createFakeBuffer(numberOfChannels, length, rate)
  };
  const engine = new LocalAudioEngine() as unknown as EngineInternals;
  engine.context = context;
  engine.decodedSource = decodedSource;
  return {
    engine,
    decodedSource,
    startCalls,
    advanceSec: (seconds: number) => {
      currentTime += seconds;
    }
  };
}

describe('slow practice playback (tempo-preserving rate)', () => {
  beforeEach(() => {
    vi.mocked(processOffline).mockClear();
    vi.stubGlobal('navigator', { deviceMemory: 8 });
    vi.stubGlobal('window', {
      setTimeout: (handler: () => void, timeoutMs?: number) => globalThis.setTimeout(handler, timeoutMs),
      clearTimeout: (timer: ReturnType<typeof globalThis.setTimeout>) => globalThis.clearTimeout(timer)
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('re-renders when the tempo rate changes even for the same segment and shift', () => {
    const cache = new PreparedShiftCache<object>();
    const segment = { startSec: 12, durationSec: 8 };
    const slowRender = {};
    const normalRender = {};

    // B5: the cache key is (semitoneShift, playbackRate, segment); the rate argument
    // trails so existing rate-1 call sites stay source-compatible.
    cache.set(-2, segment, slowRender, 0.5);
    expect(cache.get(-2, segment, 0.5)).toBe(slowRender);
    expect(cache.get(-2, segment, 1)).toBeNull();
    expect(cache.get(-2, segment, 0.75)).toBeNull();

    // The single-entry policy still holds across rates.
    cache.set(-2, segment, normalRender, 1);
    expect(cache.get(-2, segment, 1)).toBe(normalRender);
    expect(cache.get(-2, segment, 0.5)).toBeNull();
  });

  it('validates a slow render against the rate-scaled expected duration (input / rate, ±2%)', () => {
    const renderOf = (duration: number) => ({
      duration,
      numberOfChannels: 1,
      length: 4,
      getChannelData: () => new Float32Array([0, 0.1, -0.1, 0])
    });

    // B6: at rate 0.5 an 8 s input must render to ~16 s.
    expect(isUsableShiftRender(renderOf(16), 8, 0.5)).toBe(true);
    expect(isUsableShiftRender(renderOf(15.7), 8, 0.5)).toBe(true);
    expect(isUsableShiftRender(renderOf(16.5), 8, 0.5)).toBe(false);
    // A stale rate-agnostic gate would accept the unscaled length — it must fail.
    expect(isUsableShiftRender(renderOf(8), 8, 0.5)).toBe(false);
    // Rate 1 keeps the legacy expectation.
    expect(isUsableShiftRender(renderOf(8), 8, 1)).toBe(true);
  });

  it('maps real elapsed seconds through the tempo rate for the source-song position', () => {
    const engine = new LocalAudioEngine() as unknown as {
      context: { currentTime: number } | null;
      activePlayback: {
        segment: { startSec: number; durationSec: number };
        offsetSec: number;
        startedAtSec: number;
        playbackRate: number;
      } | null;
      playbackPositionSec: number | null;
    };

    // B7: 4 wall-clock seconds at rate 0.5 advance the source position by 2 seconds.
    engine.context = { currentTime: 14 };
    engine.activePlayback = { segment: { startSec: 40, durationSec: 12 }, offsetSec: 0, startedAtSec: 10, playbackRate: 0.5 };
    expect(engine.playbackPositionSec).toBeCloseTo(42);

    // Rate 1 keeps the existing numeric behaviour.
    engine.context = { currentTime: 13.25 };
    engine.activePlayback = { segment: { startSec: 40, durationSec: 12 }, offsetSec: 0, startedAtSec: 10, playbackRate: 1 };
    expect(engine.playbackPositionSec).toBeCloseTo(43.25);
  });

  it('scales the paused offset by the tempo rate and clamps at the segment end', () => {
    // B7: source offset = stored offset + wall-clock elapsed × rate.
    expect(
      resolvePlaybackOffset({ offsetSec: 4, startedAtSec: 10, nowSec: 14, durationSec: 12, playbackRate: 0.5 })
    ).toBeCloseTo(6);
    expect(
      resolvePlaybackOffset({ offsetSec: 4, startedAtSec: 10, nowSec: 60, durationSec: 12, playbackRate: 0.5 })
    ).toBe(12);
    // Rate 1 keeps the existing numeric behaviour.
    expect(
      resolvePlaybackOffset({ offsetSec: 4, startedAtSec: 10, nowSec: 13.25, durationSec: 12, playbackRate: 1 })
    ).toBeCloseTo(7.25);
  });

  it('keeps the unmodulated playback path when rate is 1.0 and shift is 0', async () => {
    const harness = createSlowPlaybackHarness(30);

    await harness.engine.play({
      segment: { startSec: 10, endSec: 18, sourceDurationSec: 30 },
      semitoneShift: 0,
      playbackRate: 1,
      onEnded: vi.fn()
    });

    // B4: both controls at their defaults must never touch the render path.
    expect(vi.mocked(processOffline)).not.toHaveBeenCalled();
    expect(harness.startCalls).toHaveLength(1);
    expect(harness.startCalls[0]?.buffer).toBe(harness.decodedSource);
    expect(harness.startCalls[0]?.when).toBe(0);
    expect(harness.startCalls[0]?.offsetSec).toBe(10);
    expect(harness.startCalls[0]?.durationSec).toBe(8);
    expect(harness.engine.activePlayback?.playbackRate).toBe(1);
  });

  it('pre-renders through the offline processor when only the tempo differs from 1.0', async () => {
    const harness = createSlowPlaybackHarness(30);

    await harness.engine.play({
      segment: { startSec: 10, endSec: 18, sourceDurationSec: 30 },
      semitoneShift: 0,
      playbackRate: 0.75,
      onEnded: vi.fn()
    });

    // B4: rate ≠ 1.0 alone must enter the pre-render path with the requested rate.
    expect(vi.mocked(processOffline)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(processOffline)).toHaveBeenCalledWith(expect.objectContaining({ playbackRate: 0.75 }));
    // B2: tempo-only playback must not shift pitch.
    const renderOptions = vi.mocked(processOffline).mock.calls.at(-1)?.[0];
    expect(renderOptions?.pitchSemitones ?? 0).toBe(0);
    expect(harness.startCalls[0]?.buffer?.duration).toBeCloseTo(8 / 0.75, 2);
    expect(harness.startCalls[0]?.offsetSec).toBe(0);
    expect(harness.startCalls[0]?.durationSec).toBeCloseTo(8 / 0.75, 2);
    expect(harness.engine.activePlayback?.playbackRate).toBe(0.75);
  });

  it('keeps rate-1.0 shifted playback on the existing key-shift behaviour', async () => {
    const harness = createSlowPlaybackHarness(30);

    await harness.engine.play({
      segment: { startSec: 10, endSec: 18, sourceDurationSec: 30 },
      semitoneShift: -2,
      playbackRate: 1,
      onEnded: vi.fn()
    });

    // B4 regression identity: rate 1 with a shift behaves exactly like the legacy key-shift path.
    expect(vi.mocked(processOffline)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(processOffline)).toHaveBeenCalledWith(expect.objectContaining({ pitchSemitones: -2 }));
    expect(harness.startCalls[0]?.buffer?.duration).toBeCloseTo(8);
    expect(harness.startCalls[0]?.offsetSec).toBe(0);
    expect(harness.startCalls[0]?.durationSec).toBeCloseTo(8);
    expect(harness.engine.activePlayback?.playbackRate).toBe(1);
  });

  it('resumes a slow pass at the same source position with buffer offset = source offset / rate', async () => {
    const harness = createSlowPlaybackHarness(30);

    await harness.engine.play({
      segment: { startSec: 10, endSec: 18, sourceDurationSec: 30 },
      semitoneShift: 0,
      playbackRate: 0.5,
      onEnded: vi.fn()
    });

    // The stretched render (16 s) is scheduled in render-buffer time.
    expect(harness.startCalls[0]?.buffer?.duration).toBeCloseTo(16);
    expect(harness.startCalls[0]?.offsetSec).toBe(0);
    expect(harness.startCalls[0]?.durationSec).toBeCloseTo(16);

    // 4 wall-clock seconds at rate 0.5 = 2 source seconds.
    harness.advanceSec(4);
    await harness.engine.pause();
    expect(harness.engine.pausedPlayback?.offsetSec).toBeCloseTo(2);

    await harness.engine.resume();
    // Same source point: render-buffer offset = source offset / rate = 2 / 0.5 = 4.
    expect(harness.startCalls[1]?.offsetSec).toBeCloseTo(4);
    expect(harness.startCalls[1]?.durationSec).toBeCloseTo(12);
    // Resume reuses the cached (shift, rate, segment) render instead of re-rendering.
    expect(vi.mocked(processOffline)).toHaveBeenCalledTimes(1);

    // 2 more wall-clock seconds = 1 more source second → position = 10 + 2 + 1.
    harness.advanceSec(2);
    expect(harness.engine.playbackPositionSec).toBeCloseTo(13);
  });

  it('renders the first shifted pass directly, with no processing trial before it (redesign §4 R1-4 곡 바로 열기)', async () => {
    const harness = createSlowPlaybackHarness(30);
    harness.engine.preflightCapability = null;

    await harness.engine.play({
      segment: { startSec: 10, endSec: 18, sourceDurationSec: 30 },
      semitoneShift: -3,
      playbackRate: 0.5,
      onEnded: vi.fn()
    });

    // The only offline processing is the requested render: not a 15 s +12 semitone / rate 0.5 trial.
    expect(vi.mocked(processOffline)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(processOffline)).toHaveBeenCalledWith(
      expect.objectContaining({ pitchSemitones: -3, playbackRate: 0.5 })
    );
    const input = vi.mocked(processOffline).mock.calls[0]?.[0].input as unknown as FakeAudioBuffer;
    expect(input.duration).toBeCloseTo(8);
    expect(harness.startCalls).toHaveLength(1);
  });
});

interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
}

function createDeferred<T>(): Deferred<T> {
  const handlers: { resolve: (value: T) => void; reject: (error: unknown) => void } = {
    resolve: () => undefined,
    reject: () => undefined
  };
  const promise = new Promise<T>((resolve, reject) => {
    handlers.resolve = resolve;
    handlers.reject = reject;
  });
  return { promise, resolve: (value) => handlers.resolve(value), reject: (error) => handlers.reject(error) };
}

interface LifecycleSourceNode {
  buffer: FakeAudioBuffer | null;
  started: boolean;
  stopped: boolean;
  startArgs: { when: number; offsetSec: number | undefined; durationSec: number | undefined } | null;
  connect(destination: object): void;
  disconnect(): void;
  start(when: number, offsetSec?: number, durationSec?: number): void;
  stop(): void;
  addEventListener(type: string, listener: () => void): void;
  end(): void;
}

interface LifecycleEngine {
  context: unknown;
  decodedSource: FakeAudioBuffer | null;
  preflightCapability: { enabled: boolean; reason: string | null; standardPlaybackEnabled: true } | null;
  pausedPlayback: { offsetSec: number } | null;
  preparedShift: PreparedShiftCache<FakeAudioBuffer>;
  durationSec: number | null;
  playbackPositionSec: number | null;
  play(request: SlowPlayRequest): Promise<'started' | 'cancelled'>;
  pause(): Promise<void>;
  resume(): Promise<'started' | 'cancelled'>;
  stop(): void;
  dispose(): void;
  load(source: Blob): Promise<number>;
  getPitchShiftCapability(): { enabled: boolean; reason: string | null };
  prepareShiftedSegment(segment: { startSec: number; durationSec: number }, semitoneShift: number, playbackRate?: number): Promise<FakeAudioBuffer>;
  onInterrupted(listener: () => void): void;
}

const LIFECYCLE_SAMPLE_RATE = 1_000;
const TEN_SECOND_SEGMENT = { startSec: 0, durationSec: 10 };

function createMarkedBuffer(durationSec: number, marker: number): FakeAudioBuffer {
  const buffer = createFakeBuffer(1, durationSec * LIFECYCLE_SAMPLE_RATE, LIFECYCLE_SAMPLE_RATE);
  buffer.getChannelData(0).fill(marker);
  return buffer;
}

function createLifecycleHarness(options: { initialState?: string } = {}) {
  const sources: LifecycleSourceNode[] = [];
  const stateListeners: Array<() => void> = [];
  let currentTime = 0;
  let state = options.initialState ?? 'running';
  const setState = (next: string) => {
    if (state === next) {
      return;
    }
    state = next;
    for (const listener of [...stateListeners]) {
      listener();
    }
  };
  const context = {
    get currentTime() {
      return currentTime;
    },
    get state() {
      return state;
    },
    destination: {},
    audioWorklet: {},
    resume: vi.fn(async () => {
      setState('running');
    }),
    // Like a real context, suspend() fires statechange, so an engine that
    // suspended its own context would see the same transition as an interruption.
    suspend: vi.fn(async () => {
      setState('suspended');
    }),
    close: vi.fn(async () => {
      setState('closed');
    }),
    addEventListener: (type: string, listener: () => void) => {
      if (type === 'statechange') {
        stateListeners.push(listener);
      }
    },
    decodeAudioData: vi.fn(async (_encoded: ArrayBuffer): Promise<FakeAudioBuffer> => createMarkedBuffer(30, 0)),
    createBufferSource: () => {
      const endedListeners: Array<() => void> = [];
      const node: LifecycleSourceNode = {
        buffer: null,
        started: false,
        stopped: false,
        startArgs: null,
        connect: vi.fn(),
        disconnect: vi.fn(),
        start: (when, offsetSec, durationSec) => {
          node.started = true;
          node.startArgs = { when, offsetSec, durationSec };
        },
        stop: () => {
          node.stopped = true;
        },
        addEventListener: (type, listener) => {
          if (type === 'ended') {
            endedListeners.push(listener);
          }
        },
        end: () => {
          node.stopped = true;
          for (const listener of endedListeners) {
            listener();
          }
        }
      };
      sources.push(node);
      return node;
    },
    createBuffer: (numberOfChannels: number, length: number, rate: number) => createFakeBuffer(numberOfChannels, length, rate)
  };
  const engine = new LocalAudioEngine() as unknown as LifecycleEngine;
  engine.context = context;
  engine.decodedSource = createMarkedBuffer(30, 0.5);
  return {
    engine,
    context,
    setState,
    advanceSec: (seconds: number) => {
      currentTime += seconds;
    },
    startedSources: () => sources.filter((node) => node.started),
    audibleSources: () => sources.filter((node) => node.started && !node.stopped),
    deferNextResume: () => {
      const pending = createDeferred<void>();
      context.resume.mockImplementationOnce(() => pending.promise.then(() => setState('running')));
      return pending;
    }
  };
}

function songRequest(overrides: Partial<SlowPlayRequest> = {}): SlowPlayRequest {
  return {
    segment: { startSec: 0, endSec: 10, sourceDurationSec: 30 },
    semitoneShift: 0,
    playbackRate: 1,
    onEnded: vi.fn(),
    ...overrides
  };
}

function deferNextRender(): Deferred<FakeAudioBuffer> {
  const pending = createDeferred<FakeAudioBuffer>();
  vi.mocked(processOffline).mockImplementationOnce(() => pending.promise as unknown as ReturnType<typeof processOffline>);
  return pending;
}

async function waitForRenderCalls(count: number): Promise<void> {
  await vi.waitFor(() => expect(vi.mocked(processOffline)).toHaveBeenCalledTimes(count));
}

describe('playback lifecycle commands in any order (Playback lifecycle 10)', () => {
  beforeEach(() => {
    vi.mocked(processOffline).mockClear();
    vi.stubGlobal('navigator', { deviceMemory: 8 });
    vi.stubGlobal('window', globalThis);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('cancels a start whose context.resume() is still pending when Pause arrives, then resumes from the retained offset', async () => {
    const harness = createLifecycleHarness({ initialState: 'suspended' });
    const pendingResume = harness.deferNextResume();

    const playing = harness.engine.play(songRequest());
    await harness.engine.pause();
    pendingResume.resolve();

    await expect(playing).resolves.toBe('cancelled');
    expect(harness.startedSources()).toHaveLength(0);
    expect(harness.engine.pausedPlayback?.offsetSec).toBe(0);

    await expect(harness.engine.resume()).resolves.toBe('started');
    expect(harness.startedSources()).toHaveLength(1);
    expect(harness.startedSources()[0]?.startArgs?.offsetSec).toBe(0);
  });

  it('cancels a resume whose context.resume() is pending when Pause arrives and keeps the paused offset', async () => {
    const harness = createLifecycleHarness();
    await expect(harness.engine.play(songRequest())).resolves.toBe('started');
    harness.advanceSec(3);
    await harness.engine.pause();

    const pendingResume = harness.deferNextResume();
    const resuming = harness.engine.resume();
    await harness.engine.pause();
    pendingResume.resolve();

    await expect(resuming).resolves.toBe('cancelled');
    expect(harness.audibleSources()).toHaveLength(0);
    expect(harness.engine.pausedPlayback?.offsetSec).toBeCloseTo(3);

    await expect(harness.engine.resume()).resolves.toBe('started');
    expect(harness.audibleSources()).toHaveLength(1);
    expect(harness.audibleSources()[0]?.startArgs?.offsetSec).toBeCloseTo(3);
  });

  it('starts exactly one source for a rapid Resume, Pause, Resume sequence', async () => {
    const harness = createLifecycleHarness();
    await harness.engine.play(songRequest());
    harness.advanceSec(2);
    await harness.engine.pause();

    const firstResumeContext = harness.deferNextResume();
    const firstResume = harness.engine.resume();
    await harness.engine.pause();
    const secondResume = harness.engine.resume();

    await expect(secondResume).resolves.toBe('started');
    firstResumeContext.resolve();
    await expect(firstResume).resolves.toBe('cancelled');
    expect(harness.startedSources()).toHaveLength(2);
    expect(harness.audibleSources()).toHaveLength(1);
    expect(harness.audibleSources()[0]?.startArgs?.offsetSec).toBeCloseTo(2);
  });

  it('starts nothing when Stop lands while play() waits for context.resume()', async () => {
    const harness = createLifecycleHarness({ initialState: 'suspended' });
    const pendingResume = harness.deferNextResume();

    const playing = harness.engine.play(songRequest());
    harness.engine.stop();
    pendingResume.resolve();

    await expect(playing).resolves.toBe('cancelled');
    expect(harness.startedSources()).toHaveLength(0);
    expect(harness.engine.pausedPlayback).toBeNull();
  });

  it('never starts a shifted render for a start paused while the context resumes', async () => {
    const harness = createLifecycleHarness({ initialState: 'suspended' });
    const pendingResume = harness.deferNextResume();

    const playing = harness.engine.play(songRequest({ semitoneShift: -2 }));
    await harness.engine.pause();
    pendingResume.resolve();

    await expect(playing).resolves.toBe('cancelled');
    expect(vi.mocked(processOffline)).not.toHaveBeenCalled();
    expect(harness.startedSources()).toHaveLength(0);
  });
});

describe('failed resume is a playback failure (Playback lifecycle 10 and 7)', () => {
  beforeEach(() => {
    vi.mocked(processOffline).mockClear();
    vi.stubGlobal('navigator', { deviceMemory: 8 });
    vi.stubGlobal('window', globalThis);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('rejects a resume whose context.resume() rejects with the audio-unavailable reason', async () => {
    const harness = createLifecycleHarness();
    await harness.engine.play(songRequest());
    await harness.engine.pause();
    harness.context.resume.mockRejectedValueOnce(new Error('NotAllowedError'));

    await expect(harness.engine.resume()).rejects.toMatchObject({ reason: 'audio-unavailable' });
    expect(harness.audibleSources()).toHaveLength(0);
  });

  it('treats a context.resume() that does not settle within 3 s as audio-unavailable', async () => {
    vi.useFakeTimers();
    const harness = createLifecycleHarness();
    const started = harness.engine.play(songRequest());
    await vi.advanceTimersByTimeAsync(0);
    await expect(started).resolves.toBe('started');
    await harness.engine.pause();
    harness.context.resume.mockImplementationOnce(() => new Promise<void>(() => undefined));

    const resuming = harness.engine.resume();
    let settled = false;
    const outcome = resuming.then(
      () => 'resolved',
      (error: unknown) => {
        settled = true;
        return error;
      }
    );
    await vi.advanceTimersByTimeAsync(2_999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    await expect(outcome).resolves.toMatchObject({ reason: 'audio-unavailable' });
    expect(harness.audibleSources()).toHaveLength(0);
  });

  it('treats a context that stays suspended after resume() resolves as audio-unavailable', async () => {
    const harness = createLifecycleHarness({ initialState: 'suspended' });
    harness.context.resume.mockImplementationOnce(async () => undefined);

    await expect(harness.engine.play(songRequest())).rejects.toMatchObject({ reason: 'audio-unavailable' });
    expect(harness.startedSources()).toHaveLength(0);
  });

  it('ignores a context.resume() rejection that belongs to a resume superseded by Pause', async () => {
    const harness = createLifecycleHarness();
    await harness.engine.play(songRequest());
    harness.advanceSec(1);
    await harness.engine.pause();
    const pendingResume = harness.deferNextResume();

    const resuming = harness.engine.resume();
    await harness.engine.pause();
    pendingResume.reject(new Error('late NotAllowedError'));

    await expect(resuming).resolves.toBe('cancelled');
    expect(harness.engine.pausedPlayback?.offsetSec).toBeCloseTo(1);
  });

  it('rejects a resume whose shared render fails, after a single render, and disables shifted playback for that source', async () => {
    const harness = createLifecycleHarness();
    const render = deferNextRender();
    const prepare = vi.spyOn(harness.engine, 'prepareShiftedSegment');

    const playing = harness.engine.play(songRequest({ semitoneShift: -2 }));
    await waitForRenderCalls(1);
    await harness.engine.pause();
    const resuming = harness.engine.resume();
    // Keep the render pending until the resume asks for it, so only a shared in-flight render passes.
    await vi.waitFor(() => expect(prepare).toHaveBeenCalledTimes(2));
    render.reject(new Error('worklet crashed'));

    await expect(playing).resolves.toBe('cancelled');
    await expect(resuming).rejects.toMatchObject({ reason: 'render-failed' });
    expect(vi.mocked(processOffline)).toHaveBeenCalledTimes(1);
    expect(harness.engine.getPitchShiftCapability()).toMatchObject({ enabled: false, reason: 'render-failed' });
    expect(harness.startedSources()).toHaveLength(0);
  });
});

describe('decoding a source gives up after 60 seconds (redesign §4 R1-4 곡 바로 열기)', () => {
  beforeEach(() => {
    vi.mocked(processOffline).mockClear();
    vi.stubGlobal('navigator', { deviceMemory: 8 });
    vi.stubGlobal('window', globalThis);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('exposes the limit as 60 seconds', () => {
    expect(audioEngine.SOURCE_DECODE_TIMEOUT_MS).toBe(60_000);
  });

  it('rejects a load whose decode is still pending after 60 seconds, and not before', async () => {
    const harness = createLifecycleHarness();
    harness.context.decodeAudioData.mockImplementation(() => new Promise<FakeAudioBuffer>(() => undefined));
    const settled = vi.fn();

    const loading = harness.engine.load(new Blob(['hung']));
    loading.catch(settled);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);

    await expect(loading).rejects.toMatchObject({ key: 'source-open-failed' });
    expect(harness.engine.decodedSource).toBeNull();
    expect(harness.engine.durationSec).toBeNull();
  });

  it('rejects a load whose source cannot be read within 60 seconds', async () => {
    const harness = createLifecycleHarness();
    const unreadable = { arrayBuffer: () => new Promise<ArrayBuffer>(() => undefined) } as unknown as Blob;

    const loading = harness.engine.load(unreadable);
    const rejection = expect(loading).rejects.toMatchObject({ key: 'source-open-failed' });
    await vi.advanceTimersByTimeAsync(60_000);

    await rejection;
    expect(harness.context.decodeAudioData).not.toHaveBeenCalled();
  });

  it('starts no decode for a source whose read ends after the limit', async () => {
    const harness = createLifecycleHarness();
    const lateRead = createDeferred<ArrayBuffer>();
    const slowBlob = { arrayBuffer: () => lateRead.promise } as unknown as Blob;

    const loading = harness.engine.load(slowBlob);
    const rejection = expect(loading).rejects.toMatchObject({ key: 'source-open-failed' });
    await vi.advanceTimersByTimeAsync(60_000);
    await rejection;
    lateRead.resolve(new ArrayBuffer(8));
    await vi.advanceTimersByTimeAsync(0);

    expect(harness.context.decodeAudioData).not.toHaveBeenCalled();
    expect(harness.engine.decodedSource).toBeNull();
  });

  it('starts no decode for a source whose read ends after a newer load began', async () => {
    const harness = createLifecycleHarness();
    const lateRead = createDeferred<ArrayBuffer>();
    const slowBlob = { arrayBuffer: () => lateRead.promise } as unknown as Blob;
    const sourceB = createMarkedBuffer(20, 0.25);
    harness.context.decodeAudioData.mockResolvedValueOnce(sourceB);

    const loadingA = harness.engine.load(slowBlob);
    const rejectionA = expect(loadingA).rejects.toMatchObject({ reason: 'superseded' });
    await expect(harness.engine.load(new Blob(['source-b']))).resolves.toBe(20);
    lateRead.resolve(new ArrayBuffer(8));

    await rejectionA;
    expect(harness.context.decodeAudioData).toHaveBeenCalledTimes(1);
    expect(harness.engine.decodedSource).toBe(sourceB);
  });

  it('never installs a decode that finishes after the limit', async () => {
    const harness = createLifecycleHarness();
    const lateDecode = createDeferred<FakeAudioBuffer>();
    harness.context.decodeAudioData.mockImplementationOnce(() => lateDecode.promise);

    const loading = harness.engine.load(new Blob(['slow']));
    const rejection = expect(loading).rejects.toMatchObject({ key: 'source-open-failed' });
    await vi.advanceTimersByTimeAsync(60_000);
    await rejection;
    lateDecode.resolve(createMarkedBuffer(30, 0.75));
    await vi.advanceTimersByTimeAsync(0);

    expect(harness.engine.decodedSource).toBeNull();
    expect(harness.engine.durationSec).toBeNull();
    await expect(harness.engine.play(songRequest())).rejects.toMatchObject({ reason: 'source-not-loaded' });
  });

  it('lets the next load succeed after a timed-out one, and keeps it when the stale decode ends last', async () => {
    const harness = createLifecycleHarness();
    const lateDecode = createDeferred<FakeAudioBuffer>();
    const sourceB = createMarkedBuffer(20, 0.25);
    harness.context.decodeAudioData.mockImplementationOnce(() => lateDecode.promise);
    const loadingA = harness.engine.load(new Blob(['source-a']));
    const rejectionA = expect(loadingA).rejects.toMatchObject({ key: 'source-open-failed' });
    await vi.advanceTimersByTimeAsync(60_000);
    await rejectionA;

    harness.context.decodeAudioData.mockResolvedValueOnce(sourceB);
    await expect(harness.engine.load(new Blob(['source-b']))).resolves.toBe(20);
    lateDecode.resolve(createMarkedBuffer(30, 0.75));
    await vi.advanceTimersByTimeAsync(0);

    expect(harness.engine.decodedSource).toBe(sourceB);
  });

  it('does not let the timeout of a superseded load touch the load that replaced it', async () => {
    const harness = createLifecycleHarness();
    const sourceB = createMarkedBuffer(20, 0.25);
    harness.context.decodeAudioData.mockImplementationOnce(() => new Promise<FakeAudioBuffer>(() => undefined));
    const loadingA = harness.engine.load(new Blob(['source-a']));
    const settledA = expect(loadingA).rejects.toBeDefined();
    // A's read ends and its decode hangs before B replaces it.
    await vi.advanceTimersByTimeAsync(0);
    expect(harness.context.decodeAudioData).toHaveBeenCalledTimes(1);
    harness.context.decodeAudioData.mockResolvedValueOnce(sourceB);

    await expect(harness.engine.load(new Blob(['source-b']))).resolves.toBe(20);
    await vi.advanceTimersByTimeAsync(60_000);

    await settledA;
    expect(harness.engine.decodedSource).toBe(sourceB);
  });

  it('leaves no timer behind once a decode finishes in time', async () => {
    const harness = createLifecycleHarness();

    await expect(harness.engine.load(new Blob(['source']))).resolves.toBe(30);

    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('source identity for renders and decoding (Playback lifecycle 11, key-shift 2 and 4)', () => {
  beforeEach(() => {
    vi.mocked(processOffline).mockClear();
    vi.stubGlobal('navigator', { deviceMemory: 8 });
    vi.stubGlobal('window', globalThis);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps a render requested for the previous source out of the new source cache and playback', async () => {
    const harness = createLifecycleHarness();
    const renderA = deferNextRender();
    const playingA = harness.engine.play(songRequest({ semitoneShift: -2 }));
    await waitForRenderCalls(1);

    harness.context.decodeAudioData.mockResolvedValueOnce(createMarkedBuffer(20, 0.25));
    await expect(harness.engine.load(new Blob(['source-b']))).resolves.toBe(20);
    renderA.resolve(createMarkedBuffer(10, 0.5));

    await expect(playingA).resolves.toBe('cancelled');
    expect(harness.startedSources()).toHaveLength(0);
    expect(harness.engine.preparedShift.get(-2, TEN_SECOND_SEGMENT, 1)).toBeNull();

    await expect(harness.engine.play(songRequest({
      semitoneShift: -2,
      segment: { startSec: 0, endSec: 10, sourceDurationSec: 20 }
    }))).resolves.toBe('started');
    expect(vi.mocked(processOffline)).toHaveBeenCalledTimes(2);
    const renderInput = vi.mocked(processOffline).mock.calls[1]?.[0].input as unknown as FakeAudioBuffer;
    expect(renderInput.getChannelData(0)[0]).toBe(0.25);
  });

  it('starts a new render for the new source when the same key, segment and tempo is still rendering for the previous source', async () => {
    const harness = createLifecycleHarness();
    const renderA = deferNextRender();
    const playingA = harness.engine.play(songRequest({ semitoneShift: -2 }));
    await waitForRenderCalls(1);

    harness.context.decodeAudioData.mockResolvedValueOnce(createMarkedBuffer(30, 0.25));
    await expect(harness.engine.load(new Blob(['source-b']))).resolves.toBe(30);
    const renderB = deferNextRender();
    const playingB = harness.engine.play(songRequest({ semitoneShift: -2 }));
    await waitForRenderCalls(2);
    const renderInputB = vi.mocked(processOffline).mock.calls[1]?.[0].input as unknown as FakeAudioBuffer;
    expect(renderInputB.getChannelData(0)[0]).toBe(0.25);

    const renderedA = createMarkedBuffer(10, 0.5);
    renderA.resolve(renderedA);
    await expect(playingA).resolves.toBe('cancelled');
    expect(harness.startedSources()).toHaveLength(0);
    expect(harness.engine.preparedShift.get(-2, TEN_SECOND_SEGMENT, 1)).toBeNull();

    const renderedB = createMarkedBuffer(10, 0.75);
    renderB.resolve(renderedB);
    await expect(playingB).resolves.toBe('started');
    expect(harness.startedSources()).toHaveLength(1);
    expect(harness.startedSources()[0]?.buffer).toBe(renderedB);
    expect(harness.engine.preparedShift.get(-2, TEN_SECOND_SEGMENT, 1)).toBe(renderedB);
    expect(vi.mocked(processOffline)).toHaveBeenCalledTimes(2);
  });

  it('keeps shifted playback enabled for the new source when the previous source render fails', async () => {
    const harness = createLifecycleHarness();
    const renderA = deferNextRender();
    const playingA = harness.engine.play(songRequest({ semitoneShift: -2 }));
    await waitForRenderCalls(1);

    harness.context.decodeAudioData.mockResolvedValueOnce(createMarkedBuffer(20, 0.25));
    await harness.engine.load(new Blob(['source-b']));
    renderA.reject(new Error('source A render failed'));

    await expect(playingA).resolves.toBe('cancelled');
    expect(harness.engine.preflightCapability).toBeNull();
    expect(harness.engine.getPitchShiftCapability().enabled).toBe(true);
  });

  it('reports the static device capability after a load and runs no processing for it', async () => {
    const harness = createLifecycleHarness();
    harness.engine.preflightCapability = null;

    await harness.engine.load(new Blob(['source-b']));

    expect(harness.engine.getPitchShiftCapability()).toMatchObject({ enabled: true, reason: null });
    expect(vi.mocked(processOffline)).not.toHaveBeenCalled();
    vi.stubGlobal('navigator', { deviceMemory: 2 });
    expect(harness.engine.getPitchShiftCapability()).toMatchObject({ enabled: false, reason: 'insufficient-memory' });
    expect(vi.mocked(processOffline)).not.toHaveBeenCalled();
  });

  it('records a render failure for the source that is still current', async () => {
    const harness = createLifecycleHarness();
    harness.engine.preflightCapability = null;
    const render = deferNextRender();
    const playing = harness.engine.play(songRequest({ semitoneShift: -2 }));
    await waitForRenderCalls(1);
    render.reject(new Error('render failed'));

    await expect(playing).rejects.toMatchObject({ reason: 'render-failed' });
    expect(harness.engine.getPitchShiftCapability()).toMatchObject({ enabled: false, reason: 'render-failed' });
  });

  it('keeps the latest load as the decoded source when an earlier decode finishes last', async () => {
    const harness = createLifecycleHarness();
    const decodeA = createDeferred<FakeAudioBuffer>();
    const sourceB = createMarkedBuffer(20, 0.25);
    harness.context.decodeAudioData.mockImplementation(async (encoded: ArrayBuffer) => (
      new TextDecoder().decode(encoded) === 'source-a' ? decodeA.promise : sourceB
    ));

    const loadA = harness.engine.load(new Blob(['source-a']));
    const loadB = harness.engine.load(new Blob(['source-b']));
    await expect(loadB).resolves.toBe(20);
    decodeA.resolve(createMarkedBuffer(30, 0.75));

    await expect(loadA).rejects.toMatchObject({ reason: 'superseded' });
    expect(harness.engine.decodedSource).toBe(sourceB);
    expect(harness.engine.durationSec).toBe(20);
  });

  it('keeps the latest load as the decoded source when the earlier decode finishes first', async () => {
    const harness = createLifecycleHarness();
    const decodeB = createDeferred<FakeAudioBuffer>();
    const sourceB = createMarkedBuffer(20, 0.25);
    harness.context.decodeAudioData.mockImplementation(async (encoded: ArrayBuffer) => (
      new TextDecoder().decode(encoded) === 'source-b' ? decodeB.promise : createMarkedBuffer(30, 0.75)
    ));

    const loadA = harness.engine.load(new Blob(['source-a']));
    const loadB = harness.engine.load(new Blob(['source-b']));
    await expect(loadA).rejects.toMatchObject({ reason: 'superseded' });
    decodeB.resolve(sourceB);

    await expect(loadB).resolves.toBe(20);
    expect(harness.engine.decodedSource).toBe(sourceB);
  });

  it('does not let a superseded render (key changed again) disable shifted playback', async () => {
    const harness = createLifecycleHarness();
    const renderMinus2 = deferNextRender();
    const firstRun = harness.engine.play(songRequest({ semitoneShift: -2 }));
    await waitForRenderCalls(1);
    harness.engine.stop();
    const renderMinus4 = deferNextRender();
    const secondRun = harness.engine.play(songRequest({ semitoneShift: -4 }));
    await waitForRenderCalls(2);

    renderMinus2.reject(new Error('superseded render failed'));
    await expect(firstRun).resolves.toBe('cancelled');
    expect(harness.engine.getPitchShiftCapability().enabled).toBe(true);

    const renderedMinus4 = createMarkedBuffer(10, 0.5);
    renderMinus4.resolve(renderedMinus4);
    await expect(secondRun).resolves.toBe('started');
    expect(harness.engine.preparedShift.get(-4, TEN_SECOND_SEGMENT, 1)).toBe(renderedMinus4);
  });

  it('never lets an older render that settles later overwrite the cached current render', async () => {
    const harness = createLifecycleHarness();
    const renderMinus2 = deferNextRender();
    const firstRun = harness.engine.play(songRequest({ semitoneShift: -2 }));
    await waitForRenderCalls(1);
    harness.engine.stop();
    const renderMinus4 = deferNextRender();
    const secondRun = harness.engine.play(songRequest({ semitoneShift: -4 }));
    await waitForRenderCalls(2);

    const renderedMinus4 = createMarkedBuffer(10, 0.5);
    renderMinus4.resolve(renderedMinus4);
    await expect(secondRun).resolves.toBe('started');
    renderMinus2.resolve(createMarkedBuffer(10, 0.5));
    await expect(firstRun).resolves.toBe('cancelled');

    expect(harness.engine.preparedShift.get(-4, TEN_SECOND_SEGMENT, 1)).toBe(renderedMinus4);
    expect(harness.engine.preparedShift.get(-2, TEN_SECOND_SEGMENT, 1)).toBeNull();
    expect(harness.startedSources()).toHaveLength(1);
  });
});

describe('in-flight shifted render sharing (key-shift 2)', () => {
  beforeEach(() => {
    vi.mocked(processOffline).mockClear();
    vi.stubGlobal('navigator', { deviceMemory: 8 });
    vi.stubGlobal('window', globalThis);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders once when Pause lands during the first render and Resume follows', async () => {
    const harness = createLifecycleHarness();
    const render = deferNextRender();
    const prepare = vi.spyOn(harness.engine, 'prepareShiftedSegment');

    const playing = harness.engine.play(songRequest({ semitoneShift: -2 }));
    await waitForRenderCalls(1);
    await harness.engine.pause();
    const resuming = harness.engine.resume();
    // Keep the render pending until the resume asks for it, so only a shared in-flight render passes.
    await vi.waitFor(() => expect(prepare).toHaveBeenCalledTimes(2));
    render.resolve(createMarkedBuffer(10, 0.5));

    await expect(playing).resolves.toBe('cancelled');
    await expect(resuming).resolves.toBe('started');
    expect(vi.mocked(processOffline)).toHaveBeenCalledTimes(1);
    expect(harness.startedSources()).toHaveLength(1);
  });

  it('shares one in-flight promise between concurrent prepares of the same request', async () => {
    const harness = createLifecycleHarness();
    const render = deferNextRender();

    const first = harness.engine.prepareShiftedSegment(TEN_SECOND_SEGMENT, -2, 1);
    const second = harness.engine.prepareShiftedSegment(TEN_SECOND_SEGMENT, -2, 1);
    expect(second).toBe(first);
    await waitForRenderCalls(1);
    const rendered = createMarkedBuffer(10, 0.5);
    render.resolve(rendered);

    await expect(first).resolves.toBe(rendered);
    expect(vi.mocked(processOffline)).toHaveBeenCalledTimes(1);
  });

  it('starts a separate render for a different key', async () => {
    const harness = createLifecycleHarness();

    const minus2 = harness.engine.prepareShiftedSegment(TEN_SECOND_SEGMENT, -2, 1);
    await waitForRenderCalls(1);
    const minus4 = harness.engine.prepareShiftedSegment(TEN_SECOND_SEGMENT, -4, 1);

    expect(minus4).not.toBe(minus2);
    await Promise.allSettled([minus2, minus4]);
    expect(vi.mocked(processOffline)).toHaveBeenCalledTimes(2);
    expect(vi.mocked(processOffline).mock.calls.map((call) => call[0].pitchSemitones)).toEqual([-2, -4]);
  });
});

describe('a moved practice range gets its own render (Practice range fine-tune 3, key-shift 2)', () => {
  const ORIGINAL: Segment = { startSec: 0, endSec: 10, sourceDurationSec: 30 };
  const MOVED: Segment = { startSec: 0, endSec: 9.9, sourceDurationSec: 30 };
  const renderedInputLengths = () => vi.mocked(processOffline).mock.calls.map(([options]) => options.input.length);

  beforeEach(() => {
    vi.mocked(processOffline).mockClear();
    vi.stubGlobal('navigator', { deviceMemory: 8 });
    vi.stubGlobal('window', globalThis);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // Regression guard: green before the range controls existed, since the cache was already keyed by segment.
  it('renders a shifted pass of another range instead of reusing the cached render of the previous range', async () => {
    const harness = createLifecycleHarness();

    await expect(harness.engine.play(songRequest({ semitoneShift: -2, segment: ORIGINAL }))).resolves.toBe('started');
    harness.engine.stop();
    await expect(harness.engine.play(songRequest({ semitoneShift: -2, segment: MOVED }))).resolves.toBe('started');

    expect(vi.mocked(processOffline)).toHaveBeenCalledTimes(2);
    const [originalLength, movedLength] = renderedInputLengths();
    expect(originalLength - movedLength).toBeGreaterThanOrEqual(99);
    expect(originalLength - movedLength).toBeLessThanOrEqual(101);
    const [first, second] = harness.startedSources();
    expect(second?.buffer).not.toBe(first?.buffer);
  });

  it('starts its own render for another range while a render of the previous range is in flight', async () => {
    const harness = createLifecycleHarness();
    const pending = deferNextRender();

    const original = harness.engine.prepareShiftedSegment({ startSec: 0, durationSec: 10 }, -2, 1);
    await waitForRenderCalls(1);
    const moved = harness.engine.prepareShiftedSegment({ startSec: 0, durationSec: 9.9 }, -2, 1);

    expect(moved).not.toBe(original);
    await waitForRenderCalls(2);
    pending.resolve(createMarkedBuffer(10, 0.5));
    await Promise.allSettled([original, moved]);
    const [originalLength, movedLength] = renderedInputLengths();
    expect(originalLength - movedLength).toBeGreaterThanOrEqual(99);
    expect(originalLength - movedLength).toBeLessThanOrEqual(101);
  });

  it('keeps the shifted pass playing on its render and renders the moved range once for the next pass', async () => {
    const harness = createLifecycleHarness();
    const session = new LocalPracticeSession(harness.engine as unknown as LocalAudioEngine);
    const template: PracticeTemplate = {
      id: 'moved-range', name: 'Chorus', type: 'song',
      source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 30, sizeBytes: 1, decodeStatus: 'ready', blobKey: 'moved-range:source' },
      segment: ORIGINAL, semitoneShift: -2, loopCount: 3, restSeconds: 0, createdAt: 1, updatedAt: 1
    };
    session.setTemplate(template);
    await session.start();
    await vi.waitFor(() => expect(harness.startedSources()).toHaveLength(1));

    session.updateSegment(MOVED);

    expect(vi.mocked(processOffline)).toHaveBeenCalledTimes(1);
    expect(harness.audibleSources()).toHaveLength(1);
    harness.startedSources()[0]?.end();
    await vi.waitFor(() => expect(harness.startedSources()).toHaveLength(2));
    expect(vi.mocked(processOffline)).toHaveBeenCalledTimes(2);
    const [originalLength, movedLength] = renderedInputLengths();
    expect(originalLength - movedLength).toBeGreaterThanOrEqual(99);
    expect(originalLength - movedLength).toBeLessThanOrEqual(101);
    expect(harness.startedSources()[1]?.buffer).not.toBe(harness.startedSources()[0]?.buffer);

    // The third pass plays the same moved range from the one cached render.
    harness.startedSources()[1]?.end();
    await vi.waitFor(() => expect(harness.startedSources()).toHaveLength(3));
    expect(vi.mocked(processOffline)).toHaveBeenCalledTimes(2);
    session.stop();
  });
});

describe('a pass played from a point inside its range (a moved range plays right there)', () => {
  const RANGE: Segment = { startSec: 4, endSec: 14, sourceDurationSec: 30 };

  beforeEach(() => {
    vi.mocked(processOffline).mockClear();
    vi.stubGlobal('navigator', { deviceMemory: 8 });
    vi.stubGlobal('window', globalThis);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('starts the source at that point and plays to the end of the range', async () => {
    const harness = createLifecycleHarness();

    await expect(harness.engine.play(songRequest({ segment: RANGE, startSec: 9 }))).resolves.toBe('started');

    expect(harness.startedSources()[0]?.startArgs).toEqual({ when: 0, offsetSec: 9, durationSec: 5 });
  });

  it('reports the position from that point and pauses and resumes there', async () => {
    const harness = createLifecycleHarness();
    await harness.engine.play(songRequest({ segment: RANGE, startSec: 9 }));
    expect(harness.engine.playbackPositionSec).toBeCloseTo(9);

    harness.advanceSec(2);
    await harness.engine.pause();
    await harness.engine.resume();

    expect(harness.audibleSources()[0]?.startArgs?.offsetSec).toBeCloseTo(11);
  });

  it('starts a shifted pass inside its own render, offset from the start of the range', async () => {
    const harness = createLifecycleHarness();

    await harness.engine.play(songRequest({ segment: RANGE, startSec: 9, semitoneShift: -2 }));

    expect(harness.startedSources()[0]?.startArgs?.offsetSec).toBeCloseTo(5);
  });

  it('plays from the start of the range for a point before it, and ends at once for a point after it', async () => {
    const harness = createLifecycleHarness();

    await harness.engine.play(songRequest({ segment: RANGE, startSec: 1 }));
    harness.engine.stop();
    const onEnded = vi.fn();
    await expect(harness.engine.play(songRequest({ segment: RANGE, startSec: 20, onEnded }))).resolves.toBe('cancelled');

    expect(harness.startedSources()).toHaveLength(1);
    expect(harness.startedSources()[0]?.startArgs?.offsetSec).toBe(4);
    expect(onEnded).toHaveBeenCalledOnce();
  });

  it('starts from the start of the range without a point', async () => {
    const harness = createLifecycleHarness();

    await harness.engine.play(songRequest({ segment: RANGE }));

    expect(harness.startedSources()[0]?.startArgs).toEqual({ when: 0, offsetSec: 4, durationSec: 10 });
  });
});

describe('system interruption of the playback context (Playback lifecycle 12)', () => {
  beforeEach(() => {
    vi.mocked(processOffline).mockClear();
    vi.stubGlobal('navigator', { deviceMemory: 8 });
    vi.stubGlobal('window', globalThis);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('silences the active pass, keeps its offset and notifies once when the system suspends the context', async () => {
    const harness = createLifecycleHarness();
    const interrupted = vi.fn();
    harness.engine.onInterrupted(interrupted);
    await harness.engine.play(songRequest());
    harness.advanceSec(4);

    harness.setState('suspended');

    expect(harness.audibleSources()).toHaveLength(0);
    expect(harness.engine.pausedPlayback?.offsetSec).toBeCloseTo(4);
    expect(interrupted).toHaveBeenCalledOnce();

    harness.setState('running');
    expect(harness.audibleSources()).toHaveLength(0);
    expect(interrupted).toHaveBeenCalledOnce();

    await expect(harness.engine.resume()).resolves.toBe('started');
    expect(harness.audibleSources()).toHaveLength(1);
    expect(harness.audibleSources()[0]?.startArgs?.offsetSec).toBeCloseTo(4);
  });

  it('treats the iOS interrupted state like a suspension', async () => {
    const harness = createLifecycleHarness();
    const interrupted = vi.fn();
    harness.engine.onInterrupted(interrupted);
    await harness.engine.play(songRequest());

    harness.setState('interrupted');

    expect(harness.audibleSources()).toHaveLength(0);
    expect(interrupted).toHaveBeenCalledOnce();
  });

  it('notifies once when an interrupted context moves on to suspended', async () => {
    const harness = createLifecycleHarness();
    const interrupted = vi.fn();
    harness.engine.onInterrupted(interrupted);
    await harness.engine.play(songRequest());

    harness.setState('interrupted');
    harness.setState('suspended');

    expect(interrupted).toHaveBeenCalledOnce();
    expect(harness.audibleSources()).toHaveLength(0);
  });

  it('cancels a start whose context.resume() is pending when the system interrupts the context', async () => {
    const harness = createLifecycleHarness();
    const interrupted = vi.fn();
    harness.engine.onInterrupted(interrupted);
    const pendingResume = harness.deferNextResume();

    const playing = harness.engine.play(songRequest());
    harness.setState('suspended');
    pendingResume.resolve();

    await expect(playing).resolves.toBe('cancelled');
    expect(harness.startedSources()).toHaveLength(0);
    expect(harness.engine.pausedPlayback?.offsetSec).toBe(0);
    expect(interrupted).toHaveBeenCalledOnce();
  });

  it('cancels a pass start whose render is pending when the system interrupts the context', async () => {
    const harness = createLifecycleHarness();
    const interrupted = vi.fn();
    harness.engine.onInterrupted(interrupted);
    const render = deferNextRender();

    const playing = harness.engine.play(songRequest({ semitoneShift: -2 }));
    await waitForRenderCalls(1);
    harness.setState('suspended');
    harness.setState('running');
    render.resolve(createMarkedBuffer(10, 0.5));

    await expect(playing).resolves.toBe('cancelled');
    expect(harness.startedSources()).toHaveLength(0);
    expect(harness.engine.pausedPlayback?.offsetSec).toBe(0);
    expect(interrupted).toHaveBeenCalledOnce();
  });

  it('still notifies a system suspension between passes so a resting session can pause', async () => {
    const harness = createLifecycleHarness();
    const interrupted = vi.fn();
    harness.engine.onInterrupted(interrupted);
    await harness.engine.play(songRequest());
    harness.startedSources()[0]?.end();

    harness.setState('suspended');

    expect(interrupted).toHaveBeenCalledOnce();
    expect(harness.audibleSources()).toHaveLength(0);
  });

  it('never reports its own pause, stop or dispose as an interruption', async () => {
    const harness = createLifecycleHarness();
    const interrupted = vi.fn();
    harness.engine.onInterrupted(interrupted);
    await harness.engine.play(songRequest());

    await harness.engine.pause();
    await harness.engine.resume();
    harness.engine.stop();
    harness.engine.dispose();
    await Promise.resolve();

    expect(harness.context.close).toHaveBeenCalledOnce();
    expect(harness.context.suspend).not.toHaveBeenCalled();
    expect(interrupted).not.toHaveBeenCalled();
  });
});
