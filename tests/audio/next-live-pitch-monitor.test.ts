import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  LatestFrameDetectorQueue,
  NextLivePitchMonitor,
  PitchWorkletUnavailableError,
  selectNextPitchCaptureConfig,
  type CapturedPitchFrame,
  type NextAudioContextLike,
  type PitchDetection,
  type PitchDetectorExecutor,
  type WorkletNodeLike
} from '../../src/audio/next-live-pitch-monitor';
import type { DetectedPitch } from '../../src/audio/pitch';

function frame(timestampMs: number, marker = 0): CapturedPitchFrame {
  const samples = new Float32Array(2_048);
  samples[0] = marker;
  return { timestampMs, samples };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function createHarness(overrides: {
  sampleRate?: number;
  currentTime?: number;
  addModule?: (moduleUrl: string) => Promise<void>;
  executor?: PitchDetectorExecutor | null;
  extraOptions?: Record<string, unknown>;
} = {}) {
  const trackStop = vi.fn();
  const track = {
    stop: trackStop,
    onended: null as ((event: Event) => void) | null
  };
  const stream = { getTracks: () => [track] } as unknown as MediaStream;
  const source = { connect: vi.fn(), disconnect: vi.fn() };
  const port = {
    onmessage: null as ((event: MessageEvent) => void) | null,
    onmessageerror: null as ((event: MessageEvent) => void) | null,
    postMessage: vi.fn(),
    close: vi.fn(),
    start: vi.fn()
  };
  const worklet: WorkletNodeLike & {
    onprocessorerror: ((event: Event) => void) | null;
  } = {
    port,
    onprocessorerror: null,
    connect: vi.fn(),
    disconnect: vi.fn()
  };
  const muted = {
    gain: { value: 1 },
    connect: vi.fn(),
    disconnect: vi.fn()
  };
  const addModule = overrides.addModule ?? vi.fn().mockResolvedValue(undefined);
  const context: NextAudioContextLike = {
    sampleRate: overrides.sampleRate ?? 48_000,
    currentTime: overrides.currentTime ?? 0,
    state: 'running',
    onstatechange: null,
    destination: {},
    audioWorklet: { addModule },
    createMediaStreamSource: vi.fn(() => source),
    createGain: vi.fn(() => muted),
    close: vi.fn().mockResolvedValue(undefined)
  };
  const executor = overrides.executor ?? {
    detect: vi.fn(async (captured: CapturedPitchFrame) => ({
      timestampMs: captured.timestampMs,
      frequencyHz: captured.samples[0],
      clarity: captured.samples[1],
      rms: captured.samples[2]
    })),
    dispose: vi.fn()
  };
  const fetchResource = vi.fn(async () => ({
    ok: true,
    status: 200,
    blob: async () => new Blob(['module'])
  }));
  let nextBlobUrl = 0;
  const createObjectUrl = vi.fn(() => `blob:resource-${++nextBlobUrl}`);
  const revokeObjectUrl = vi.fn();
  const createWorkletNode = vi.fn(() => worklet);
  const getUserMedia = vi.fn().mockResolvedValue(stream);
  const monitorOptions = {
    mediaDevices: { getUserMedia },
    createAudioContext: () => context,
    createWorkletNode,
    workletModuleUrl: '/pitch-frame-capture.worklet.js',
    fetchResource,
    createObjectUrl,
    revokeObjectUrl,
    now: () => 1_000,
    ...(overrides.executor === null
      ? {}
      : { createDetectorExecutor: () => executor }),
    ...overrides.extraOptions
  } as unknown as ConstructorParameters<typeof NextLivePitchMonitor>[0];
  const monitor = new NextLivePitchMonitor(monitorOptions);
  return {
    monitor,
    context,
    addModule,
    executor,
    createWorkletNode,
    port,
    track,
    source,
    worklet,
    muted,
    trackStop,
    fetchResource,
    createObjectUrl,
    revokeObjectUrl,
    getUserMedia
  };
}

function createWorkerFake() {
  return {
    onmessage: null as ((event: MessageEvent) => void) | null,
    onerror: null as ((event: ErrorEvent) => void) | null,
    onmessageerror: null as ((event: MessageEvent) => void) | null,
    postMessage: vi.fn(),
    terminate: vi.fn()
  };
}

/** Hands out the Worker fake and has it send the ready signal once its module would have evaluated. */
function sendingReady<T extends ReturnType<typeof createWorkerFake>>(worker: T): T {
  queueMicrotask(() => worker.onmessage?.({ data: { type: 'ready' } } as MessageEvent));
  return worker;
}

function createReadyWorkerFake() {
  return sendingReady(createWorkerFake());
}

function createWorkerHarness(createWorker: () => ReturnType<typeof createWorkerFake>, extra: Record<string, unknown> = {}) {
  return createHarness({
    executor: null,
    extraOptions: { detectorWorkerModuleUrl: '/pitch-detector.worker.js', createWorker: vi.fn(createWorker), ...extra }
  });
}

function captureFrame(harness: ReturnType<typeof createHarness>, frameId: number): void {
  harness.port.onmessage?.({
    data: { frameId, timestampMs: frameId * 11, samples: new Float32Array(2_048) }
  } as MessageEvent);
}

describe('next pitch capture configuration', () => {
  it('uses 2048/512 through 48 kHz and 4096/1024 above 48 kHz', () => {
    expect(selectNextPitchCaptureConfig(44_100)).toEqual({ frameSize: 2_048, hopSize: 512 });
    expect(selectNextPitchCaptureConfig(48_000)).toEqual({ frameSize: 2_048, hopSize: 512 });
    expect(selectNextPitchCaptureConfig(96_000)).toEqual({ frameSize: 4_096, hopSize: 1_024 });
  });
});

describe('LatestFrameDetectorQueue', () => {
  it('keeps one in-flight frame and replaces the single waiting frame with the latest', async () => {
    const pending: Array<ReturnType<typeof deferred<PitchDetection>>> = [];
    const detectedMarkers: number[] = [];
    const executor: PitchDetectorExecutor = {
      detect: vi.fn((captured) => {
        detectedMarkers.push(captured.samples[0]);
        const result = deferred<PitchDetection>();
        pending.push(result);
        return result.promise;
      }),
      dispose: vi.fn()
    };
    const queue = new LatestFrameDetectorQueue(executor, vi.fn(), vi.fn());

    queue.submit(frame(0, 1));
    queue.submit(frame(11, 2));
    queue.submit(frame(22, 3));
    expect(detectedMarkers).toEqual([1]);

    pending[0].resolve({ timestampMs: 0, frequencyHz: 220, clarity: 0.98, rms: 0.08 });
    await vi.waitFor(() => expect(detectedMarkers).toEqual([1, 3]));

    queue.dispose();
    expect(executor.dispose).toHaveBeenCalledOnce();
  });
});

describe('NextLivePitchMonitor', () => {
  it('loads a continuous worklet and emits filtered status no faster than 25 Hz', async () => {
    const harness = createHarness();
    const received: DetectedPitch[] = [];

    await harness.monitor.start((pitch) => received.push(pitch));

    expect(harness.addModule).toHaveBeenCalledWith('blob:resource-1');
    expect(harness.createWorkletNode).toHaveBeenCalledWith(
      harness.context,
      'pitch-frame-capture',
      { processorOptions: { frameSize: 2_048, hopSize: 512 } }
    );
    expect(harness.source.connect).toHaveBeenCalledWith(harness.worklet);
    expect(harness.worklet.connect).toHaveBeenCalledWith(harness.muted);
    expect(harness.muted.gain.value).toBe(0);
    expect(harness.muted.connect).toHaveBeenCalledWith(harness.context.destination);

    for (const [frameIndex, timestampMs] of [0, 11, 22, 41, 52].entries()) {
      const samples = new Float32Array(2_048);
      samples[0] = 220;
      samples[1] = 0.98;
      samples[2] = 0.08;
      harness.port.onmessage?.({
        data: { frameId: frameIndex + 1, timestampMs, samples }
      } as MessageEvent);
      await vi.waitFor(() =>
        expect(harness.executor.detect).toHaveBeenCalledTimes(timestampMs === 0 ? 1 : [0, 11, 22, 41, 52].indexOf(timestampMs) + 1)
      );
    }
    await vi.waitFor(() => expect(received).toHaveLength(2));
    expect(harness.port.postMessage).toHaveBeenCalledTimes(5);
    expect(harness.port.postMessage).toHaveBeenLastCalledWith({
      type: 'ack',
      frameId: 5
    });

    expect(received).toEqual([
      expect.objectContaining({
        timestampMs: 1_000,
        voiced: false,
        frequencyHz: 0,
        note: '—',
        cents: 0,
        confidence: 0
      }),
      expect.objectContaining({ timestampMs: 1_041, voiced: true, note: 'A3' })
    ]);
    expect(received[0].inputLevel).toBeCloseTo(0.08);
    expect(received[1].timestampMs - received[0].timestampMs).toBeGreaterThanOrEqual(40);

    await harness.monitor.stop();
    expect(harness.revokeObjectUrl).toHaveBeenCalledWith('blob:resource-1');
  });

  it('loads default Worklet and Worker sources through fetched Blob URLs and revokes both', async () => {
    const worker = createWorkerFake();
    const createWorker = vi.fn(() => sendingReady(worker));
    const harness = createHarness({
      executor: null,
      extraOptions: {
        detectorWorkerModuleUrl: '/pitch-detector.worker.js',
        createWorker
      }
    });

    await harness.monitor.start(vi.fn());

    expect(harness.fetchResource).toHaveBeenNthCalledWith(
      1,
      '/pitch-frame-capture.worklet.js'
    );
    expect(harness.fetchResource).toHaveBeenNthCalledWith(
      2,
      '/pitch-detector.worker.js'
    );
    expect(harness.addModule).toHaveBeenCalledWith('blob:resource-1');
    expect(createWorker).toHaveBeenCalledWith('blob:resource-2');

    await harness.monitor.stop();

    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(harness.revokeObjectUrl.mock.calls).toEqual([
      ['blob:resource-1'],
      ['blob:resource-2']
    ]);
  });

  it('maps AudioContext currentTime onto the monitor clock without double-counting', async () => {
    const harness = createHarness({ currentTime: 2 });
    const received: DetectedPitch[] = [];

    await harness.monitor.start((pitch) => received.push(pitch));
    const samples = new Float32Array(2_048);
    samples[2] = 0.08;
    harness.port.onmessage?.({
      data: { frameId: 1, timestampMs: 2_000, samples }
    } as MessageEvent);

    await vi.waitFor(() => expect(received).toHaveLength(1));
    expect(received[0].timestampMs).toBe(1_000);
    await harness.monitor.stop();
  });

  it('releases media, worklet, port, detector, nodes, and context on stop', async () => {
    const harness = createHarness({ sampleRate: 96_000 });

    await harness.monitor.start(vi.fn());
    await harness.monitor.stop();

    expect(harness.createWorkletNode).toHaveBeenCalledWith(
      harness.context,
      'pitch-frame-capture',
      { processorOptions: { frameSize: 4_096, hopSize: 1_024 } }
    );
    expect(harness.port.start).toHaveBeenCalledOnce();
    expect(harness.port.close).toHaveBeenCalledOnce();
    expect(harness.executor.dispose).toHaveBeenCalledOnce();
    expect(harness.source.disconnect).toHaveBeenCalledOnce();
    expect(harness.worklet.disconnect).toHaveBeenCalledOnce();
    expect(harness.muted.disconnect).toHaveBeenCalledOnce();
    expect(harness.trackStop).toHaveBeenCalledOnce();
    expect(harness.context.close).toHaveBeenCalledOnce();
    expect(harness.revokeObjectUrl).toHaveBeenCalledWith('blob:resource-1');
    expect(harness.track.onended).toBeNull();
    expect(harness.context.onstatechange).toBeNull();
  });

  it('reports a worklet module load failure as unavailable without asking for the microphone', async () => {
    const loadFailure = new Error('worklet load failed');
    const harness = createHarness({
      addModule: vi.fn().mockRejectedValue(loadFailure)
    });

    const failure = await harness.monitor.start(vi.fn()).then(() => null, (error: unknown) => error);

    expect(failure).toBeInstanceOf(PitchWorkletUnavailableError);
    expect(failure).toMatchObject({
      message: 'Pitch worklet is unavailable: worklet load failed',
      cause: loadFailure
    });
    expect(harness.getUserMedia).not.toHaveBeenCalled();
    expect(harness.trackStop).not.toHaveBeenCalled();
    expect(harness.context.close).toHaveBeenCalledOnce();
    expect(harness.revokeObjectUrl).toHaveBeenCalledWith('blob:resource-1');
  });

  it('revokes the loaded Worklet URL when the default Worker source fetch fails', async () => {
    const fetchResource = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        blob: async () => new Blob(['worklet'])
      })
      .mockRejectedValueOnce(new Error('offline worker cache miss'));
    const harness = createHarness({
      executor: null,
      extraOptions: {
        detectorWorkerModuleUrl: '/pitch-detector.worker.js',
        fetchResource
      }
    });

    await expect(harness.monitor.start(vi.fn())).rejects.toThrow(
      'offline worker cache miss'
    );

    expect(harness.revokeObjectUrl).toHaveBeenCalledTimes(1);
    expect(harness.revokeObjectUrl).toHaveBeenCalledWith('blob:resource-1');
    expect(harness.getUserMedia).not.toHaveBeenCalled();
    expect(harness.context.close).toHaveBeenCalledOnce();
  });

  it('prepares the Worklet, its node and the detector Worker before it asks for the microphone', async () => {
    const createWorker = vi.fn(() => createReadyWorkerFake());
    const harness = createHarness({
      executor: null,
      extraOptions: { detectorWorkerModuleUrl: '/pitch-detector.worker.js', createWorker }
    });

    await harness.monitor.start(vi.fn());

    const microphoneOrder = harness.getUserMedia.mock.invocationCallOrder[0];
    for (const step of [
      harness.fetchResource.mock.invocationCallOrder[0],
      harness.fetchResource.mock.invocationCallOrder[1],
      vi.mocked(harness.addModule).mock.invocationCallOrder[0],
      harness.createWorkletNode.mock.invocationCallOrder[0],
      createWorker.mock.invocationCallOrder[0]
    ]) {
      expect(step).toBeLessThan(microphoneOrder);
    }
    expect(harness.getUserMedia).toHaveBeenCalledOnce();
    expect(vi.mocked(harness.context.createMediaStreamSource).mock.invocationCallOrder[0])
      .toBeGreaterThan(microphoneOrder);
    await harness.monitor.stop();
  });

  it.each([
    ['the Worklet module is not served', {
      extraOptions: {
        fetchResource: vi.fn(async () => ({ ok: false, status: 404, blob: async () => new Blob([]) }))
      }
    }],
    ['the AudioWorkletNode cannot be created', {
      extraOptions: {
        createWorkletNode: () => {
          throw new DOMException('The node could not be created.', 'InvalidStateError');
        }
      }
    }],
    ['the detector Worker cannot be created', {
      executor: null,
      extraOptions: {
        detectorWorkerModuleUrl: '/pitch-detector.worker.js',
        createWorker: () => {
          throw new DOMException('Worker blocked.', 'SecurityError');
        }
      }
    }]
  ] as const)('reports the worklet as unavailable, before any microphone request, when %s', async (_case, overrides) => {
    const harness = createHarness(overrides);

    await expect(harness.monitor.start(vi.fn())).rejects.toBeInstanceOf(PitchWorkletUnavailableError);

    expect(harness.getUserMedia).not.toHaveBeenCalled();
    expect(harness.context.close).toHaveBeenCalledOnce();
  });

  it('reports the worklet as unavailable when the AudioContext has no audioWorklet', async () => {
    const harness = createHarness();
    Reflect.deleteProperty(harness.context, 'audioWorklet');

    await expect(harness.monitor.start(vi.fn())).rejects.toBeInstanceOf(PitchWorkletUnavailableError);

    expect(harness.getUserMedia).not.toHaveBeenCalled();
    expect(harness.context.close).toHaveBeenCalledOnce();
  });

  it('reports a denied microphone as it is and releases the prepared worklet', async () => {
    const harness = createHarness();
    const denied = new DOMException('Permission denied', 'NotAllowedError');
    harness.getUserMedia.mockRejectedValueOnce(denied);

    await expect(harness.monitor.start(vi.fn())).rejects.toBe(denied);

    expect(harness.getUserMedia).toHaveBeenCalledOnce();
    expect(harness.port.close).toHaveBeenCalledOnce();
    expect(harness.executor.dispose).toHaveBeenCalledOnce();
    expect(harness.context.close).toHaveBeenCalledOnce();
    expect(harness.revokeObjectUrl).toHaveBeenCalledWith('blob:resource-1');
  });

  it('reports an AudioContext that does not resume after the microphone as it is', async () => {
    const harness = createHarness();
    harness.context.state = 'suspended';
    harness.context.resume = vi.fn().mockRejectedValue(new Error('resume refused'));

    const failure = await harness.monitor.start(vi.fn()).then(() => null, (error: unknown) => error);

    expect(failure).not.toBeInstanceOf(PitchWorkletUnavailableError);
    expect(failure).toMatchObject({ message: 'resume refused' });
    expect(harness.getUserMedia).toHaveBeenCalledOnce();
    expect(harness.trackStop).toHaveBeenCalledOnce();
    expect(harness.context.close).toHaveBeenCalledOnce();
  });

  it('asks for no microphone when stopped while the worklet is being prepared', async () => {
    const moduleLoad = deferred<void>();
    const harness = createHarness({ addModule: vi.fn(() => moduleLoad.promise) });

    const starting = harness.monitor.start(vi.fn());
    await vi.waitFor(() => expect(harness.addModule).toHaveBeenCalledOnce());
    await harness.monitor.stop();
    moduleLoad.resolve();
    await starting;

    expect(harness.getUserMedia).not.toHaveBeenCalled();
    expect(harness.createWorkletNode).not.toHaveBeenCalled();
    expect(harness.context.close).toHaveBeenCalledOnce();
    expect(harness.revokeObjectUrl).toHaveBeenCalledWith('blob:resource-1');
  });

  it('cleans every resource and reports a detector runtime failure once', async () => {
    const executor: PitchDetectorExecutor = {
      detect: vi.fn().mockRejectedValue(new Error('worker detection failed')),
      dispose: vi.fn()
    };
    const harness = createHarness({ executor });
    const onFailure = vi.fn();

    await harness.monitor.start(vi.fn(), onFailure);
    harness.port.onmessage?.({
      data: { frameId: 1, timestampMs: 0, samples: new Float32Array(2_048) }
    } as MessageEvent);

    await vi.waitFor(() => expect(onFailure).toHaveBeenCalledOnce());
    expect(onFailure).toHaveBeenCalledWith(expect.objectContaining({
      message: 'worker detection failed'
    }));
    expect(harness.trackStop).toHaveBeenCalledOnce();
    expect(harness.port.close).toHaveBeenCalledOnce();
    expect(executor.dispose).toHaveBeenCalledOnce();
    expect(harness.context.close).toHaveBeenCalledOnce();
  });

  it('treats an ended microphone track as a runtime failure and clears the handler', async () => {
    const harness = createHarness();
    const onFailure = vi.fn();

    await harness.monitor.start(vi.fn(), onFailure);
    harness.track.onended?.(new Event('ended'));
    harness.track.onended?.(new Event('ended'));

    await vi.waitFor(() => expect(onFailure).toHaveBeenCalledOnce());
    expect(onFailure).toHaveBeenCalledWith(expect.objectContaining({
      message: 'Microphone track ended.'
    }));
    expect(harness.track.onended).toBeNull();
    expect(harness.trackStop).toHaveBeenCalledOnce();
    expect(harness.executor.dispose).toHaveBeenCalledOnce();
    expect(harness.context.close).toHaveBeenCalledOnce();
  });

  it('treats AudioContext leaving running as a runtime failure and clears the handler', async () => {
    const harness = createHarness();
    const onFailure = vi.fn();

    await harness.monitor.start(vi.fn(), onFailure);
    harness.context.state = 'suspended';
    harness.context.onstatechange?.(new Event('statechange'));
    harness.context.onstatechange?.(new Event('statechange'));

    await vi.waitFor(() => expect(onFailure).toHaveBeenCalledOnce());
    expect(onFailure).toHaveBeenCalledWith(expect.objectContaining({
      message: 'AudioContext stopped running: suspended'
    }));
    expect(harness.context.onstatechange).toBeNull();
    expect(harness.trackStop).toHaveBeenCalledOnce();
    expect(harness.executor.dispose).toHaveBeenCalledOnce();
    expect(harness.context.close).toHaveBeenCalledOnce();
  });

  it('cleans every resource and reports an AudioWorklet processor failure once', async () => {
    const harness = createHarness();
    const onFailure = vi.fn();

    await harness.monitor.start(vi.fn(), onFailure);
    harness.worklet.onprocessorerror?.(new Event('processorerror'));
    harness.worklet.onprocessorerror?.(new Event('processorerror'));

    await vi.waitFor(() => expect(onFailure).toHaveBeenCalledOnce());
    expect(onFailure).toHaveBeenCalledWith(expect.objectContaining({
      message: 'Pitch capture processor failed.'
    }));
    expect(harness.worklet.onprocessorerror).toBeNull();
    expect(harness.trackStop).toHaveBeenCalledOnce();
    expect(harness.port.close).toHaveBeenCalledOnce();
    expect(harness.executor.dispose).toHaveBeenCalledOnce();
    expect(harness.source.disconnect).toHaveBeenCalledOnce();
    expect(harness.worklet.disconnect).toHaveBeenCalledOnce();
    expect(harness.muted.disconnect).toHaveBeenCalledOnce();
    expect(harness.context.close).toHaveBeenCalledOnce();
  });

  it('treats a visible callback exception as a runtime failure and cleans up', async () => {
    const harness = createHarness();
    const onFailure = vi.fn();

    await harness.monitor.start(() => {
      throw new Error('pitch consumer failed');
    }, onFailure);
    const samples = new Float32Array(2_048);
    samples[2] = 0.08;
    harness.port.onmessage?.({
      data: { frameId: 1, timestampMs: 0, samples }
    } as MessageEvent);

    await vi.waitFor(() => expect(onFailure).toHaveBeenCalledOnce());
    expect(onFailure).toHaveBeenCalledWith(expect.objectContaining({
      message: 'pitch consumer failed'
    }));
    expect(harness.trackStop).toHaveBeenCalledOnce();
    expect(harness.executor.dispose).toHaveBeenCalledOnce();
    expect(harness.context.close).toHaveBeenCalledOnce();
  });
});

describe('NextLivePitchMonitor detector Worker readiness (§9.4)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('asks for the microphone only after the detector Worker sends its ready signal', async () => {
    const worker = createWorkerFake();
    const harness = createWorkerHarness(() => worker);

    const starting = harness.monitor.start(vi.fn());
    await vi.waitFor(() => expect(worker.onmessage).not.toBeNull());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(harness.getUserMedia).not.toHaveBeenCalled();

    worker.onmessage?.({ data: { type: 'ready' } } as MessageEvent);
    await starting;

    expect(harness.getUserMedia).toHaveBeenCalledOnce();
    await harness.monitor.stop();
  });

  it.each([
    ['its script fails to load or evaluate', (worker: ReturnType<typeof createWorkerFake>) =>
      worker.onerror?.({ error: null, message: '' } as unknown as ErrorEvent)],
    ['its first message cannot be decoded', (worker: ReturnType<typeof createWorkerFake>) =>
      worker.onmessageerror?.({} as MessageEvent)]
  ] as const)('reports the worklet as unavailable, before any microphone request, when the detector Worker ends before it is ready because %s', async (_case, fail) => {
    const worker = createWorkerFake();
    const harness = createWorkerHarness(() => {
      setTimeout(() => fail(worker), 0);
      return worker;
    });
    const onFailure = vi.fn();

    await expect(harness.monitor.start(vi.fn(), onFailure)).rejects.toBeInstanceOf(PitchWorkletUnavailableError);

    expect(harness.getUserMedia).not.toHaveBeenCalled();
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(harness.context.close).toHaveBeenCalledOnce();
    expect(harness.revokeObjectUrl.mock.calls).toEqual([['blob:resource-1'], ['blob:resource-2']]);
    expect(onFailure).not.toHaveBeenCalled();
  });

  it('reports the worklet as unavailable when the detector Worker is not ready within 5 s', async () => {
    vi.useFakeTimers();
    const worker = createWorkerFake();
    const harness = createWorkerHarness(() => worker);
    const starting = harness.monitor.start(vi.fn());
    const outcome = starting.then(() => 'started', (error: unknown) => error);

    await vi.advanceTimersByTimeAsync(4_999);
    expect(harness.getUserMedia).not.toHaveBeenCalled();
    expect(worker.terminate).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(await outcome).toBeInstanceOf(PitchWorkletUnavailableError);
    expect(harness.getUserMedia).not.toHaveBeenCalled();
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(harness.context.close).toHaveBeenCalledOnce();
  });

  it('fails the start as it is when the detector Worker dies while the microphone is being requested', async () => {
    const worker = createWorkerFake();
    const harness = createWorkerHarness(() => sendingReady(worker));
    const microphone = deferred<MediaStream>();
    harness.getUserMedia.mockReturnValueOnce(microphone.promise);
    const onFailure = vi.fn();
    const failure = new Error('worker script threw');

    const starting = harness.monitor.start(vi.fn(), onFailure);
    await vi.waitFor(() => expect(harness.getUserMedia).toHaveBeenCalledOnce());
    worker.onerror?.({ error: failure, message: failure.message } as ErrorEvent);
    microphone.resolve({ getTracks: () => [harness.track] } as unknown as MediaStream);

    await expect(starting).rejects.toBe(failure);
    expect(harness.getUserMedia).toHaveBeenCalledOnce();
    expect(harness.trackStop).toHaveBeenCalledOnce();
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(harness.context.close).toHaveBeenCalledOnce();
    expect(onFailure).not.toHaveBeenCalled();
  });

  it('reports a detector Worker error after start as a runtime failure once, without waiting for a frame', async () => {
    const worker = createWorkerFake();
    const harness = createWorkerHarness(() => sendingReady(worker));
    const onFailure = vi.fn();
    const failure = new Error('worker crashed');

    await harness.monitor.start(vi.fn(), onFailure);
    worker.onerror?.({ error: failure, message: failure.message } as ErrorEvent);

    await vi.waitFor(() => expect(onFailure).toHaveBeenCalledOnce());
    expect(onFailure).toHaveBeenCalledWith(failure);
    expect(harness.trackStop).toHaveBeenCalledOnce();
    expect(harness.port.close).toHaveBeenCalledOnce();
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(harness.context.close).toHaveBeenCalledOnce();
    expect(harness.port.onmessage).toBeNull();
    expect(worker.onerror).toBeNull();
  });

  it('fails the detection in flight once when the Worker dies after start and starts again with a working detector', async () => {
    const workers: ReturnType<typeof createWorkerFake>[] = [];
    const harness = createWorkerHarness(() => {
      const worker = createReadyWorkerFake();
      workers.push(worker);
      return worker;
    });
    const onFailure = vi.fn();

    await harness.monitor.start(vi.fn(), onFailure);
    captureFrame(harness, 1);
    captureFrame(harness, 2);
    expect(workers[0].postMessage).toHaveBeenCalledOnce();
    workers[0].onmessageerror?.({} as MessageEvent);
    await vi.waitFor(() => expect(onFailure).toHaveBeenCalledOnce());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(onFailure).toHaveBeenCalledOnce();

    const received: DetectedPitch[] = [];
    await harness.monitor.start((pitch) => received.push(pitch), onFailure);
    captureFrame(harness, 1);
    expect(workers).toHaveLength(2);
    expect(workers[1].postMessage).toHaveBeenCalledOnce();
    const request = workers[1].postMessage.mock.calls[0][0] as { id: number; timestampMs: number };
    workers[1].onmessage?.({
      data: { id: request.id, timestampMs: request.timestampMs, frequencyHz: 0, clarity: 0, rms: 0 }
    } as MessageEvent);

    await vi.waitFor(() => expect(received).toHaveLength(1));
    expect(onFailure).toHaveBeenCalledOnce();
    await harness.monitor.stop();
  });
});

describe('next pitch worker assets', () => {
  it('sends a ready signal once its module has evaluated, then answers detection requests', async () => {
    const scope = { onmessage: null as ((event: MessageEvent) => void) | null, postMessage: vi.fn() };
    vi.stubGlobal('self', scope);
    vi.resetModules();
    try {
      await import('../../src/audio/pitch-detector.worker');
    } finally {
      vi.unstubAllGlobals();
    }

    expect(scope.postMessage.mock.calls).toEqual([[{ type: 'ready' }]]);
    expect(scope.onmessage).toBeTypeOf('function');
    scope.onmessage?.({
      data: { id: 7, timestampMs: 11, sampleRate: 48_000, samples: new Float32Array(2_048) }
    } as MessageEvent);
    expect(scope.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ id: 7, timestampMs: 11, rms: 0 }));
  });

  it('keeps Pitchy out of the audio rendering callback', () => {
    const worklet = readFileSync(
      new URL('../../public/pitch-frame-capture.worklet.js', import.meta.url),
      'utf8'
    );
    const worker = readFileSync(
      new URL('../../src/audio/pitch-detector.worker.ts', import.meta.url),
      'utf8'
    );

    expect(worklet).not.toMatch(/pitchy|PitchDetector|findPitch/i);
    expect(worklet).toContain('port.postMessage');
    expect(worker).toContain("from 'pitchy'");
    expect(worker).toContain('findPitch');
  });

  it('keeps one Worklet frame outstanding and publishes only the latest pending frame after ACK', () => {
    const source = readFileSync(
      new URL('../../public/pitch-frame-capture.worklet.js', import.meta.url),
      'utf8'
    );
    const published: Array<{ message: { frameId: number }; transfer: Transferable[] }> = [];
    let Processor: new (options: unknown) => {
      port: {
        onmessage: ((event: MessageEvent) => void) | null;
      };
      process(inputs: Float32Array[][]): boolean;
    };
    class FakeAudioWorkletProcessor {
      port = {
        onmessage: null as ((event: MessageEvent) => void) | null,
        postMessage: (message: { frameId: number }, transfer: Transferable[]) => {
          published.push({ message, transfer });
        }
      };
    }
    const context = createContext({
      AudioWorkletProcessor: FakeAudioWorkletProcessor,
      Float32Array,
      currentTime: 1,
      registerProcessor: (
        _name: string,
        constructor: typeof Processor
      ) => {
        Processor = constructor;
      }
    });
    runInContext(source, context);
    const processor = new Processor!({
      processorOptions: { frameSize: 8, hopSize: 2 }
    });

    processor.process([[Float32Array.from([1, 2, 3, 4, 5, 6, 7, 8])]]);
    processor.process([[Float32Array.from([9, 10])]]);
    processor.process([[Float32Array.from([11, 12])]]);
    processor.process([[Float32Array.from([13, 14])]]);

    expect(published.map(({ message }) => message.frameId)).toEqual([1]);
    processor.port.onmessage?.({
      data: { type: 'ack', frameId: 1 }
    } as MessageEvent);
    expect(published.map(({ message }) => message.frameId)).toEqual([1, 4]);
  });
});
