import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import {
  LatestFrameDetectorQueue,
  NextLivePitchMonitor,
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
  const monitorOptions = {
    mediaDevices: { getUserMedia: vi.fn().mockResolvedValue(stream) },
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
    revokeObjectUrl
  };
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
    const worker = {
      onmessage: null as ((event: MessageEvent) => void) | null,
      onerror: null as ((event: ErrorEvent) => void) | null,
      onmessageerror: null as ((event: MessageEvent) => void) | null,
      postMessage: vi.fn(),
      terminate: vi.fn()
    };
    const createWorker = vi.fn(() => worker);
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

  it('cleans acquired resources when worklet startup fails', async () => {
    const harness = createHarness({
      addModule: vi.fn().mockRejectedValue(new Error('worklet load failed'))
    });

    await expect(harness.monitor.start(vi.fn())).rejects.toThrow('worklet load failed');

    expect(harness.trackStop).toHaveBeenCalledOnce();
    expect(harness.context.close).toHaveBeenCalledOnce();
    expect(harness.executor.dispose).not.toHaveBeenCalled();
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
    expect(harness.trackStop).toHaveBeenCalledOnce();
    expect(harness.context.close).toHaveBeenCalledOnce();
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

describe('next pitch worker assets', () => {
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
