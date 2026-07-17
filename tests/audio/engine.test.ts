import * as audioEngine from '../../src/audio/engine';
import { LocalAudioEngine, PlaybackIntentGate, PreparedShiftCache, isUsableShiftRender, resolvePlaybackOffset, resolvePlaybackSegment } from '../../src/audio/engine';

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
