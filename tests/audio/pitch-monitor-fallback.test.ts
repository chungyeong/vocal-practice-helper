import { afterEach, describe, expect, it, vi } from 'vitest';
import { LivePitchMonitor, type AudioContextLike } from '../../src/audio/live-pitch-monitor';
import {
  NextLivePitchMonitor,
  PitchWorkletUnavailableError,
  type NextAudioContextLike,
  type WorkerLike,
  type WorkletNodeLike
} from '../../src/audio/next-live-pitch-monitor';
import type { DetectedPitch } from '../../src/audio/pitch';
import {
  FallbackPitchMonitor,
  browserSupportsAudioWorklet,
  type PitchMonitor,
  type RunningPitchPipeline
} from '../../src/audio/pitch-monitor-fallback';

// Redesign 2026-11 §9.4 and practice-reliability-and-ux.md "Practice feedback" 9: the AudioWorklet
// pipeline is the default, YIN takes over when AudioWorklet is missing or the worklet fails to start,
// and a microphone failure is reported as it is without a fallback.

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

/** A pitch monitor whose start the test settles; it records what the wrapper asked of it. */
class FakeMonitor implements PitchMonitor {
  starts = 0;
  stops = 0;
  offsets: number[] = [];
  running = false;
  onPitch: ((pitch: DetectedPitch) => void) | null = null;
  onFailure: ((error: unknown) => void) | null = null;
  private pendingStart: ReturnType<typeof deferred<void>> | null = null;

  /** Makes the next start wait until the test settles it. */
  holdNextStart(): ReturnType<typeof deferred<void>> {
    this.pendingStart = deferred<void>();
    return this.pendingStart;
  }

  async start(onPitch: (pitch: DetectedPitch) => void, onFailure: (error: unknown) => void = () => undefined): Promise<void> {
    this.starts += 1;
    this.onPitch = onPitch;
    this.onFailure = onFailure;
    const pending = this.pendingStart;
    this.pendingStart = null;
    if (pending) {
      await pending.promise;
    }
    // Like the real monitors, a start superseded by stop() resolves without running.
    this.running = this.onPitch !== null;
  }

  async stop(): Promise<void> {
    this.stops += 1;
    this.running = false;
    this.onPitch = null;
    this.onFailure = null;
  }

  setTuningOffsetCents(cents: number): void {
    this.offsets.push(cents);
  }

  emit(pitch: DetectedPitch): void {
    this.onPitch?.(pitch);
  }
}

function voiced(note: string): DetectedPitch {
  return { timestampMs: 1, frequencyHz: 220, note, cents: 0, confidence: 0.9, voiced: true };
}

function createFallback(options: { selection?: 'default' | 'yin'; audioWorkletSupported?: boolean } = {}) {
  const worklet = new FakeMonitor();
  const yin = new FakeMonitor();
  const started: RunningPitchPipeline[] = [];
  const monitor = new FallbackPitchMonitor({
    selection: options.selection ?? 'default',
    audioWorkletSupported: options.audioWorkletSupported ?? true,
    worklet,
    yin,
    onStarted: (pipeline) => started.push(pipeline)
  });
  return { monitor, worklet, yin, started };
}

describe('FallbackPitchMonitor', () => {
  it('starts the worklet pipeline by default when AudioWorklet is supported', async () => {
    const { monitor, worklet, yin, started } = createFallback();
    const received: DetectedPitch[] = [];

    await monitor.start((pitch) => received.push(pitch));
    worklet.emit(voiced('A3'));

    expect(worklet.starts).toBe(1);
    expect(yin.starts).toBe(0);
    expect(started).toEqual(['worklet']);
    expect(received).toEqual([voiced('A3')]);
  });

  it('starts YIN without trying the worklet when pitchPipeline=yin forces it', async () => {
    const { monitor, worklet, yin, started } = createFallback({ selection: 'yin' });
    const received: DetectedPitch[] = [];

    await monitor.start((pitch) => received.push(pitch));
    yin.emit(voiced('A3'));

    expect(worklet.starts).toBe(0);
    expect(yin.starts).toBe(1);
    expect(started).toEqual(['yin']);
    expect(received).toEqual([voiced('A3')]);
  });

  it('starts YIN without trying the worklet when the browser has no AudioWorklet', async () => {
    const { monitor, worklet, yin, started } = createFallback({ audioWorkletSupported: false });
    const onFailure = vi.fn();
    const received: DetectedPitch[] = [];

    await monitor.start((pitch) => received.push(pitch), onFailure);
    yin.emit(voiced('A3'));

    expect(worklet.starts).toBe(0);
    expect(yin.starts).toBe(1);
    expect(started).toEqual(['yin']);
    expect(received).toEqual([voiced('A3')]);
    expect(onFailure).not.toHaveBeenCalled();
  });

  it('falls back to YIN once when the worklet reports itself unavailable at start', async () => {
    const { monitor, worklet, yin, started } = createFallback();
    worklet.holdNextStart().reject(new PitchWorkletUnavailableError(new Error('addModule failed')));
    const onFailure = vi.fn();
    const received: DetectedPitch[] = [];

    await expect(monitor.start((pitch) => received.push(pitch), onFailure)).resolves.toBeUndefined();
    yin.emit(voiced('A3'));

    expect(worklet.starts).toBe(1);
    expect(yin.starts).toBe(1);
    expect(started).toEqual(['yin']);
    expect(received).toEqual([voiced('A3')]);
    expect(onFailure).not.toHaveBeenCalled();
  });

  it('reports any other worklet start failure as it is, without starting YIN', async () => {
    const { monitor, worklet, yin, started } = createFallback();
    const denied = new DOMException('Permission denied', 'NotAllowedError');
    worklet.holdNextStart().reject(denied);

    await expect(monitor.start(vi.fn())).rejects.toBe(denied);

    expect(yin.starts).toBe(0);
    expect(started).toEqual([]);
  });

  it('reports a YIN start failure after the fallback as it is', async () => {
    const { monitor, worklet, yin, started } = createFallback();
    worklet.holdNextStart().reject(new PitchWorkletUnavailableError(new Error('no worklet')));
    const denied = new DOMException('Permission denied', 'NotAllowedError');
    yin.holdNextStart().reject(denied);

    await expect(monitor.start(vi.fn())).rejects.toBe(denied);
    expect(started).toEqual([]);
  });

  it('decides the fallback again on every start', async () => {
    const { monitor, worklet, yin, started } = createFallback();
    worklet.holdNextStart().reject(new PitchWorkletUnavailableError(new Error('no worklet')));
    await monitor.start(vi.fn());
    await monitor.stop();

    await monitor.start(vi.fn());

    expect(worklet.starts).toBe(2);
    expect(yin.starts).toBe(1);
    expect(yin.stops).toBe(1);
    expect(started).toEqual(['yin', 'worklet']);
  });

  it('leaves nothing running when stop() comes while the worklet is starting', async () => {
    const { monitor, worklet, yin, started } = createFallback();
    const workletStart = worklet.holdNextStart();
    const starting = monitor.start(vi.fn());

    await monitor.stop();
    workletStart.resolve();
    await starting;

    expect(worklet.stops).toBe(1);
    expect(worklet.running).toBe(false);
    expect(yin.starts).toBe(0);
    expect(started).toEqual([]);
  });

  it('starts no YIN when stop() comes before an unavailable worklet start settles', async () => {
    const { monitor, worklet, yin, started } = createFallback();
    const workletStart = worklet.holdNextStart();
    const starting = monitor.start(vi.fn());

    await monitor.stop();
    workletStart.reject(new PitchWorkletUnavailableError(new Error('no worklet')));
    await expect(starting).resolves.toBeUndefined();

    expect(yin.starts).toBe(0);
    expect(started).toEqual([]);
  });

  it('leaves nothing running when stop() comes while the fallback YIN is starting', async () => {
    const { monitor, worklet, yin, started } = createFallback();
    worklet.holdNextStart().reject(new PitchWorkletUnavailableError(new Error('no worklet')));
    const yinStart = yin.holdNextStart();
    const onPitch = vi.fn();
    const starting = monitor.start(onPitch);
    await vi.waitFor(() => expect(yin.starts).toBe(1));

    await monitor.stop();
    yinStart.resolve();
    await starting;
    yin.emit(voiced('A3'));

    expect(yin.stops).toBe(1);
    expect(yin.running).toBe(false);
    expect(started).toEqual([]);
    expect(onPitch).not.toHaveBeenCalled();
  });

  it('joins a start made during the fallback and gives the frames to the latest callback', async () => {
    const { monitor, worklet, yin, started } = createFallback();
    const workletStart = worklet.holdNextStart();
    const firstPitch = vi.fn();
    const latestPitch = vi.fn();

    const first = monitor.start(firstPitch);
    const second = monitor.start(latestPitch);
    workletStart.reject(new PitchWorkletUnavailableError(new Error('no worklet')));
    await Promise.all([first, second]);
    yin.emit(voiced('A3'));

    expect(worklet.starts).toBe(1);
    expect(yin.starts).toBe(1);
    expect(started).toEqual(['yin']);
    expect(firstPitch).not.toHaveBeenCalled();
    expect(latestPitch).toHaveBeenCalledWith(voiced('A3'));
  });

  it('keeps the running pipeline and swaps the callbacks when start is called again', async () => {
    const { monitor, worklet, started } = createFallback();
    const firstPitch = vi.fn();
    const latestPitch = vi.fn();
    await monitor.start(firstPitch);

    await monitor.start(latestPitch);
    worklet.emit(voiced('A3'));

    expect(worklet.starts).toBe(1);
    expect(started).toEqual(['worklet']);
    expect(firstPitch).not.toHaveBeenCalled();
    expect(latestPitch).toHaveBeenCalledWith(voiced('A3'));
  });

  it('gives the running monitor a tuning offset set before and after a fallback', async () => {
    const { monitor, worklet, yin } = createFallback();
    worklet.holdNextStart().reject(new PitchWorkletUnavailableError(new Error('no worklet')));

    monitor.setTuningOffsetCents(12);
    await monitor.start(vi.fn());
    monitor.setTuningOffsetCents(-30);

    expect(yin.offsets).toEqual([12, -30]);
    expect(worklet.offsets).toEqual([12, -30]);
  });

  it('gives YIN a tuning offset set while the fallback is starting', async () => {
    const { monitor, worklet, yin } = createFallback();
    const workletStart = worklet.holdNextStart();
    const starting = monitor.start(vi.fn());

    monitor.setTuningOffsetCents(25);
    workletStart.reject(new PitchWorkletUnavailableError(new Error('no worklet')));
    await starting;

    expect(yin.offsets).toEqual([25]);
  });

  it('reports a runtime failure of the running pipeline and selects again on the next start', async () => {
    const { monitor, worklet, started } = createFallback();
    const onFailure = vi.fn();
    await monitor.start(vi.fn(), onFailure);
    const runtimeFailure = new Error('Pitch capture processor failed.');

    worklet.onFailure?.(runtimeFailure);
    await monitor.start(vi.fn());

    expect(onFailure).toHaveBeenCalledWith(runtimeFailure);
    expect(worklet.starts).toBe(2);
    expect(started).toEqual(['worklet', 'worklet']);
  });

  it('ignores frames and failures from a stopped start after the next start', async () => {
    const { monitor, worklet, started } = createFallback();
    await monitor.start(vi.fn(), vi.fn());
    const staleOnPitch = worklet.onPitch;
    const staleOnFailure = worklet.onFailure;
    if (!staleOnPitch || !staleOnFailure) {
      throw new Error('The first start did not hand callbacks to the worklet monitor.');
    }
    await monitor.stop();
    const latestPitch = vi.fn();
    const latestFailure = vi.fn();
    await monitor.start(latestPitch, latestFailure);

    staleOnPitch(voiced('C4'));
    staleOnFailure(new Error('Stale capture failure.'));
    worklet.emit(voiced('A3'));

    expect(latestFailure).not.toHaveBeenCalled();
    expect(latestPitch.mock.calls).toEqual([[voiced('A3')]]);
    expect(worklet.starts).toBe(2);
    expect(started).toEqual(['worklet', 'worklet']);
  });
});

describe('browserSupportsAudioWorklet', () => {
  // Browsers define audioWorklet as an accessor on the context prototype.
  class WithWorklet {}
  Object.defineProperty(WithWorklet.prototype, 'audioWorklet', { get: () => ({}), configurable: true });

  it('needs both AudioWorkletNode and AudioContext.audioWorklet', () => {
    expect(browserSupportsAudioWorklet({ AudioWorkletNode: class {}, AudioContext: WithWorklet })).toBe(true);
    expect(browserSupportsAudioWorklet({ AudioContext: WithWorklet })).toBe(false);
    expect(browserSupportsAudioWorklet({ AudioWorkletNode: class {}, AudioContext: class {} })).toBe(false);
    expect(browserSupportsAudioWorklet({ AudioWorkletNode: class {} })).toBe(false);
    expect(browserSupportsAudioWorklet({})).toBe(false);
  });
});

function createDetectorWorkerFake() {
  return {
    onmessage: null as WorkerLike['onmessage'],
    onerror: null as WorkerLike['onerror'],
    onmessageerror: null as WorkerLike['onmessageerror'],
    postMessage: vi.fn(),
    terminate: vi.fn()
  };
}

/** A detector Worker that ends with `fail` on a later task instead of sending its ready signal. */
function failingDetectorWorker(fail: (worker: WorkerLike) => void): () => WorkerLike {
  return () => {
    const worker = createDetectorWorkerFake();
    setTimeout(() => fail(worker), 0);
    return worker;
  };
}

/**
 * The real worklet and YIN monitors behind the wrapper, sharing one microphone: the fallback asks for the
 * microphone once, and a microphone failure is never retried with YIN.
 */
function createRealPipelines(overrides: {
  getUserMedia?: () => Promise<MediaStream>;
  addModule?: () => Promise<void>;
  createWorkletNode?: () => WorkletNodeLike;
  createWorker?: () => WorkerLike;
  fetchWorkletFails?: boolean;
  workletContextState?: AudioContextState;
  resume?: () => Promise<void>;
} = {}) {
  const trackStop = vi.fn();
  const stream = { getTracks: () => [{ stop: trackStop, onended: null }] } as unknown as MediaStream;
  const getUserMedia = vi.fn(overrides.getUserMedia ?? (async () => stream));
  const mediaDevices = { getUserMedia };
  const workletContext: NextAudioContextLike = {
    sampleRate: 48_000,
    currentTime: 0,
    state: overrides.workletContextState ?? 'running',
    onstatechange: null,
    destination: {},
    audioWorklet: { addModule: vi.fn(overrides.addModule ?? (async () => undefined)) },
    ...(overrides.resume === undefined ? {} : { resume: vi.fn(overrides.resume) }),
    createMediaStreamSource: vi.fn(() => ({ connect: vi.fn(), disconnect: vi.fn() })),
    createGain: vi.fn(() => ({ gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() })),
    close: vi.fn().mockResolvedValue(undefined)
  };
  const workletNode: WorkletNodeLike = {
    port: { onmessage: null, onmessageerror: null, postMessage: vi.fn(), close: vi.fn(), start: vi.fn() },
    onprocessorerror: null,
    connect: vi.fn(),
    disconnect: vi.fn()
  };
  const worklet = new NextLivePitchMonitor({
    mediaDevices,
    createAudioContext: () => workletContext,
    createWorkletNode: overrides.createWorkletNode ?? (() => workletNode),
    createWorker: overrides.createWorker ?? (() => {
      const worker = createDetectorWorkerFake();
      queueMicrotask(() => worker.onmessage?.({ data: { type: 'ready' } } as MessageEvent));
      return worker;
    }),
    fetchResource: async (moduleUrl) => {
      if (overrides.fetchWorkletFails && moduleUrl.endsWith('.worklet.js')) {
        throw new TypeError('Failed to fetch');
      }
      return { ok: true, status: 200, blob: async () => new Blob(['module']) };
    },
    createObjectUrl: vi.fn(() => 'blob:module'),
    revokeObjectUrl: vi.fn(),
    workletModuleUrl: '/pitch-frame-capture.worklet.js',
    detectorWorkerModuleUrl: '/pitch-detector.worker.js',
    now: () => 1_000
  });
  const sampleRate = 48_000;
  const analyser = {
    fftSize: 0,
    // A steady 220 Hz tone, so YIN reports A3.
    getFloatTimeDomainData: (array: Float32Array) => {
      for (let index = 0; index < array.length; index += 1) {
        array[index] = 0.4 * Math.sin((2 * Math.PI * 220 * index) / sampleRate);
      }
    },
    connect: vi.fn(),
    disconnect: vi.fn()
  };
  const yinContext: AudioContextLike = {
    sampleRate,
    state: 'running',
    createMediaStreamSource: vi.fn(() => ({ connect: vi.fn(), disconnect: vi.fn() })),
    createAnalyser: () => analyser,
    close: vi.fn().mockResolvedValue(undefined)
  };
  const createYinContext = vi.fn(() => yinContext);
  const yin = new LivePitchMonitor({
    mediaDevices,
    createAudioContext: createYinContext,
    animationFrames: { request: () => 1, cancel: vi.fn() },
    now: () => 1_000
  });
  const started: RunningPitchPipeline[] = [];
  const monitor = new FallbackPitchMonitor({
    selection: 'default',
    audioWorkletSupported: true,
    worklet,
    yin,
    onStarted: (pipeline) => started.push(pipeline)
  });
  return { monitor, getUserMedia, workletContext, createYinContext, trackStop, started };
}

describe('FallbackPitchMonitor with the real worklet and YIN monitors', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ['the worklet module fetch fails', { fetchWorkletFails: true }],
    ['addModule rejects', { addModule: async () => { throw new DOMException('Unable to load a worklet', 'AbortError'); } }],
    ['the AudioWorkletNode cannot be created', { createWorkletNode: () => { throw new DOMException('no processor', 'InvalidStateError'); } }],
    ['the detector Worker cannot be created', { createWorker: () => { throw new DOMException('Worker blocked', 'SecurityError'); } }],
    ['the detector Worker script fails to load before it is ready', {
      createWorker: failingDetectorWorker((worker) => worker.onerror?.({ error: null, message: '' } as unknown as ErrorEvent))
    }],
    ['the detector Worker message cannot be decoded before it is ready', {
      createWorker: failingDetectorWorker((worker) => worker.onmessageerror?.({} as MessageEvent))
    }]
  ] as const)('falls back to YIN with one microphone request when %s', async (_case, overrides) => {
    const pipelines = createRealPipelines(overrides);
    const received: DetectedPitch[] = [];
    const onFailure = vi.fn();

    await pipelines.monitor.start((pitch) => received.push(pitch), onFailure);

    expect(pipelines.getUserMedia).toHaveBeenCalledOnce();
    expect(pipelines.createYinContext).toHaveBeenCalledOnce();
    expect(pipelines.workletContext.close).toHaveBeenCalledOnce();
    expect(pipelines.trackStop).not.toHaveBeenCalled();
    expect(pipelines.started).toEqual(['yin']);
    expect(received.at(-1)).toEqual(expect.objectContaining({ voiced: true, note: 'A3' }));
    expect(onFailure).not.toHaveBeenCalled();

    await pipelines.monitor.stop();
    expect(pipelines.trackStop).toHaveBeenCalledOnce();
  });

  it('falls back to YIN with one microphone request when the detector Worker is never ready', async () => {
    vi.useFakeTimers();
    const worker = createDetectorWorkerFake();
    const pipelines = createRealPipelines({ createWorker: () => worker });
    const received: DetectedPitch[] = [];

    const starting = pipelines.monitor.start((pitch) => received.push(pitch));
    await vi.advanceTimersByTimeAsync(5_000);
    await starting;

    expect(pipelines.getUserMedia).toHaveBeenCalledOnce();
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(pipelines.workletContext.close).toHaveBeenCalledOnce();
    expect(pipelines.started).toEqual(['yin']);
    expect(received.at(-1)).toEqual(expect.objectContaining({ voiced: true, note: 'A3' }));
    await pipelines.monitor.stop();
  });

  it('reports a denied microphone after one request and starts no YIN', async () => {
    const denied = new DOMException('Permission denied', 'NotAllowedError');
    const pipelines = createRealPipelines({ getUserMedia: async () => { throw denied; } });

    await expect(pipelines.monitor.start(vi.fn())).rejects.toBe(denied);

    expect(pipelines.getUserMedia).toHaveBeenCalledOnce();
    expect(pipelines.createYinContext).not.toHaveBeenCalled();
    expect(pipelines.workletContext.close).toHaveBeenCalledOnce();
    expect(pipelines.started).toEqual([]);
  });

  it.each([
    ['the microphone cannot be read', () => {
      const failure = new DOMException('Could not start audio source', 'NotReadableError');
      return { failure, overrides: { getUserMedia: async (): Promise<MediaStream> => { throw failure; } } };
    }],
    ['no microphone is found', () => {
      const failure = new DOMException('Requested device not found', 'NotFoundError');
      return { failure, overrides: { getUserMedia: async (): Promise<MediaStream> => { throw failure; } } };
    }],
    ['the suspended AudioContext does not resume', () => {
      const failure = new DOMException('The AudioContext could not resume', 'InvalidStateError');
      return { failure, overrides: { workletContextState: 'suspended' as const, resume: async (): Promise<void> => { throw failure; } } };
    }]
  ] as const)('reports the failure without starting YIN after one microphone request when %s', async (_case, setup) => {
    const { failure, overrides } = setup();
    const pipelines = createRealPipelines(overrides);
    const onFailure = vi.fn();

    await expect(pipelines.monitor.start(vi.fn(), onFailure)).rejects.toBe(failure);

    expect(pipelines.getUserMedia).toHaveBeenCalledOnce();
    expect(pipelines.createYinContext).not.toHaveBeenCalled();
    expect(pipelines.workletContext.close).toHaveBeenCalledOnce();
    expect(pipelines.started).toEqual([]);
    expect(onFailure).not.toHaveBeenCalled();
  });

  it('keeps the worklet running with one microphone request when it starts', async () => {
    const pipelines = createRealPipelines();

    await pipelines.monitor.start(vi.fn());

    expect(pipelines.getUserMedia).toHaveBeenCalledOnce();
    expect(pipelines.createYinContext).not.toHaveBeenCalled();
    expect(pipelines.started).toEqual(['worklet']);
    await pipelines.monitor.stop();
    expect(pipelines.trackStop).toHaveBeenCalledOnce();
  });
});
