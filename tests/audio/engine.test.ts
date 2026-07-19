import { processOffline } from '@soundtouchjs/audio-worklet';
import * as audioEngine from '../../src/audio/engine';
import { LocalAudioEngine, PlaybackIntentGate, PreparedShiftCache, isUsableShiftRender, resolvePlaybackOffset, resolvePlaybackSegment } from '../../src/audio/engine';
import type { Segment } from '../../src/domain/models';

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

  it('creates stable local waveform peaks from every decoded channel', () => {
    const createWaveformPeaks = (audioEngine as unknown as {
      createWaveformPeaks?: (source: { numberOfChannels: number; length: number; getChannelData(channel: number): Float32Array }, peakCount: number) => number[];
    }).createWaveformPeaks;

    expect(typeof createWaveformPeaks).toBe('function');
    if (!createWaveformPeaks) {
      return;
    }

    const peaks = createWaveformPeaks(
      {
        numberOfChannels: 2,
        length: 8,
        getChannelData: (channel) =>
          channel === 0
            ? new Float32Array([0.1, -0.4, 0.3, 0.2, -0.8, 0.2, 0.1, 0.2])
            : new Float32Array([0.2, 0.1, -0.6, 0.1, 0.5, 0.4, -0.9, 0.3])
      },
      4
    );

    expect(peaks).toEqual([0.4, 0.6, 0.8, 0.9]);
  });

  it('analyzes only the already-decoded local source without loading another file', async () => {
    const sampleRate = 44_100;
    const samples = new Float32Array(sampleRate);
    for (let index = 0; index < samples.length; index += 1) {
      samples[index] = 0.4 * Math.sin((2 * Math.PI * 440 * index) / sampleRate);
    }
    const engine = new LocalAudioEngine() as unknown as {
      decodedSource: { sampleRate: number; length: number; numberOfChannels: number; getChannelData(channel: number): Float32Array } | null;
      analyzeReferencePitches?: () => Promise<Array<{ midi: number | null; origin?: string }>>;
    };
    engine.decodedSource = {
      sampleRate,
      length: samples.length,
      numberOfChannels: 1,
      getChannelData: () => samples
    };

    expect(typeof engine.analyzeReferencePitches).toBe('function');
    if (!engine.analyzeReferencePitches) {
      return;
    }

    const events = await engine.analyzeReferencePitches();

    expect(events.some((event) => event.midi === 69 && event.origin === 'analysis')).toBe(true);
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
  destination: object;
  audioWorklet: object;
  resume(): Promise<void>;
  createBufferSource(): StubBufferSourceNode;
  createBuffer(numberOfChannels: number, length: number, sampleRate: number): FakeAudioBuffer;
}

interface SlowPlayRequest {
  segment: Segment | null;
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
  play(request: SlowPlayRequest): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  preflightPitchShift(): Promise<{ enabled: boolean; reason: string | null }>;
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
  engine.preflightCapability = { enabled: true, reason: null, standardPlaybackEnabled: true };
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

  it('runs the preflight trial with the worst-case +12 semitones at rate 0.5', async () => {
    const harness = createSlowPlaybackHarness(30);
    harness.engine.preflightCapability = null;

    const capability = await harness.engine.preflightPitchShift();

    // B9: a single trial render must cover the worst key+tempo combination.
    expect(capability.enabled).toBe(true);
    expect(vi.mocked(processOffline)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(processOffline)).toHaveBeenCalledWith(
      expect.objectContaining({ pitchSemitones: 12, playbackRate: 0.5 })
    );
  });
});
