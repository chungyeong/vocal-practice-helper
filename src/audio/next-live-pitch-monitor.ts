import { frequencyToDetectedPitch, type DetectedPitch } from './pitch';
import { NextPitchSequenceFilter } from './next-pitch-filter';
import type { MediaDevicesLike } from '../media/recording';
import detectorWorkerModuleUrl from './pitch-detector.worker?worker&url';

export interface CapturedPitchFrame {
  frameId?: number;
  timestampMs: number;
  samples: Float32Array;
}

export interface PitchDetection {
  timestampMs: number;
  frequencyHz: number;
  clarity: number;
  rms: number;
}

export interface PitchDetectorExecutor {
  detect(frame: CapturedPitchFrame): Promise<PitchDetection>;
  dispose(): void;
}

export interface AudioNodeLike {
  connect(destination: unknown): unknown;
  disconnect(): void;
}

export interface MessagePortLike {
  onmessage: ((event: MessageEvent) => void) | null;
  onmessageerror: ((event: MessageEvent) => void) | null;
  postMessage(message: unknown): void;
  start?(): void;
  close?(): void;
}

export interface WorkletNodeLike extends AudioNodeLike {
  port: MessagePortLike;
  onprocessorerror: ((event: Event) => void) | null;
}

export interface GainNodeLike extends AudioNodeLike {
  gain: { value: number };
}

export interface NextAudioContextLike {
  sampleRate: number;
  currentTime?: number;
  state?: string;
  onstatechange?: ((event: Event) => void) | null;
  destination: unknown;
  audioWorklet: {
    addModule(moduleUrl: string): Promise<void>;
  };
  createMediaStreamSource(stream: MediaStream): AudioNodeLike;
  createGain(): GainNodeLike;
  resume?(): Promise<void>;
  close(): Promise<void>;
}

export interface NextPitchCaptureConfig {
  frameSize: number;
  hopSize: number;
}

export interface WorkerLike {
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  onmessageerror: ((event: MessageEvent) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
  terminate(): void;
}

export interface ModuleResponseLike {
  ok: boolean;
  status: number;
  blob(): Promise<Blob>;
}

export interface NextLivePitchMonitorOptions {
  mediaDevices?: MediaDevicesLike;
  createAudioContext?: () => NextAudioContextLike;
  createWorkletNode?: (
    context: NextAudioContextLike,
    name: string,
    options: AudioWorkletNodeOptions
  ) => WorkletNodeLike;
  createDetectorExecutor?: (
    config: NextPitchCaptureConfig & { sampleRate: number }
  ) => PitchDetectorExecutor;
  createWorker?: (moduleUrl: string) => WorkerLike;
  fetchResource?: (moduleUrl: string) => Promise<ModuleResponseLike>;
  createObjectUrl?: (blob: Blob) => string;
  revokeObjectUrl?: (url: string) => void;
  workletModuleUrl?: string;
  detectorWorkerModuleUrl?: string;
  now?: () => number;
  tuningOffsetCents?: number;
}

const RAW_MICROPHONE_CONSTRAINTS: MediaStreamConstraints = {
  audio: {
    autoGainControl: false,
    channelCount: 1,
    echoCancellation: false,
    noiseSuppression: false
  },
  video: false
};
const WORKLET_PROCESSOR_NAME = 'pitch-frame-capture';
const VISIBLE_INTERVAL_MS = 40;
const WORKER_READY_TIMEOUT_MS = 5_000;

/**
 * The capture Worklet or the detector Worker could not be set up. It is raised before the microphone is
 * requested, so another pipeline can still start (Redesign 2026-11 §9.4).
 */
export class PitchWorkletUnavailableError extends Error {
  constructor(cause: unknown) {
    super(`Pitch worklet is unavailable: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
    this.name = 'PitchWorkletUnavailableError';
  }
}

export function selectNextPitchCaptureConfig(sampleRate: number): NextPitchCaptureConfig {
  return sampleRate <= 48_000
    ? { frameSize: 2_048, hopSize: 512 }
    : { frameSize: 4_096, hopSize: 1_024 };
}

export class LatestFrameDetectorQueue {
  private inFlight = false;
  private pending: CapturedPitchFrame | null = null;
  private disposed = false;

  constructor(
    private readonly executor: PitchDetectorExecutor,
    private readonly onResult: (result: PitchDetection) => void,
    private readonly onError: (error: unknown) => void
  ) {}

  submit(frame: CapturedPitchFrame): void {
    if (this.disposed) {
      return;
    }
    if (this.inFlight) {
      this.pending = frame;
      return;
    }
    this.startDetection(frame);
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.pending = null;
    this.executor.dispose();
  }

  private startDetection(frame: CapturedPitchFrame): void {
    this.inFlight = true;
    void this.executor.detect(frame)
      .then((result) => {
        if (!this.disposed) {
          this.onResult(result);
        }
      })
      .catch((error: unknown) => {
        if (!this.disposed) {
          this.pending = null;
          this.onError(error);
        }
      })
      .finally(() => {
        if (this.disposed) {
          return;
        }
        const next = this.pending;
        this.pending = null;
        if (next) {
          this.startDetection(next);
        } else {
          this.inFlight = false;
        }
      });
  }
}

export class NextLivePitchMonitor {
  private readonly mediaDevices: MediaDevicesLike;
  private readonly createAudioContext: () => NextAudioContextLike;
  private readonly createWorkletNode: NonNullable<NextLivePitchMonitorOptions['createWorkletNode']>;
  private readonly createDetectorExecutor: NextLivePitchMonitorOptions['createDetectorExecutor'];
  private readonly createWorker: NonNullable<NextLivePitchMonitorOptions['createWorker']>;
  private readonly fetchResource: NonNullable<NextLivePitchMonitorOptions['fetchResource']>;
  private readonly createObjectUrl: NonNullable<NextLivePitchMonitorOptions['createObjectUrl']>;
  private readonly revokeObjectUrl: NonNullable<NextLivePitchMonitorOptions['revokeObjectUrl']>;
  private readonly workletModuleUrl: string;
  private readonly detectorWorkerModuleUrl: string;
  private readonly now: () => number;
  private tuningOffsetCents: number;
  private stream: MediaStream | null = null;
  private context: NextAudioContextLike | null = null;
  private source: AudioNodeLike | null = null;
  private worklet: WorkletNodeLike | null = null;
  private mutedOutput: GainNodeLike | null = null;
  private detectorQueue: LatestFrameDetectorQueue | null = null;
  private objectUrls: string[] = [];
  private onPitch: ((pitch: DetectedPitch) => void) | null = null;
  private onFailure: ((error: unknown) => void) | null = null;
  private isRunning = false;
  private runtimeFailurePending = false;
  private generation = 0;
  private startPromise: Promise<void> | null = null;
  private lastVisibleMs = Number.NEGATIVE_INFINITY;
  private readonly filter = new NextPitchSequenceFilter();

  constructor(options: NextLivePitchMonitorOptions = {}) {
    this.mediaDevices = options.mediaDevices ?? navigator.mediaDevices;
    this.createAudioContext = options.createAudioContext
      ?? (() => new AudioContext() as unknown as NextAudioContextLike);
    this.createWorkletNode = options.createWorkletNode
      ?? ((context, name, nodeOptions) =>
        new AudioWorkletNode(
          context as unknown as BaseAudioContext,
          name,
          nodeOptions
        ) as unknown as WorkletNodeLike);
    this.createDetectorExecutor = options.createDetectorExecutor;
    this.createWorker = options.createWorker
      ?? ((moduleUrl) => new Worker(moduleUrl, { type: 'module' }));
    this.fetchResource = options.fetchResource
      ?? ((moduleUrl) => window.fetch(moduleUrl, { cache: 'force-cache' }));
    this.createObjectUrl = options.createObjectUrl ?? URL.createObjectURL.bind(URL);
    this.revokeObjectUrl = options.revokeObjectUrl ?? URL.revokeObjectURL.bind(URL);
    this.workletModuleUrl = options.workletModuleUrl
      ?? new URL('pitch-frame-capture.worklet.js', document.baseURI).toString();
    this.detectorWorkerModuleUrl = options.detectorWorkerModuleUrl
      ?? detectorWorkerModuleUrl;
    this.now = options.now ?? performance.now.bind(performance);
    this.tuningOffsetCents = normalizeTuningOffset(options.tuningOffsetCents ?? 0);
  }

  setTuningOffsetCents(value: number): void {
    this.tuningOffsetCents = normalizeTuningOffset(value);
  }

  start(
    onPitch: (pitch: DetectedPitch) => void,
    onFailure: (error: unknown) => void = () => undefined
  ): Promise<void> {
    this.onPitch = onPitch;
    this.onFailure = onFailure;
    if (this.isRunning) {
      return Promise.resolve();
    }
    if (this.startPromise) {
      return this.startPromise;
    }
    const generation = ++this.generation;
    const starting = this.startInternal(generation).finally(() => {
      if (this.startPromise === starting) {
        this.startPromise = null;
      }
    });
    this.startPromise = starting;
    return starting;
  }

  async stop(): Promise<void> {
    this.generation += 1;
    this.startPromise = null;
    this.isRunning = false;
    this.onPitch = null;
    this.onFailure = null;
    this.lastVisibleMs = Number.NEGATIVE_INFINITY;
    this.filter.reset();
    const resources = this.takeResources();
    await disposeResources(resources);
  }

  private async startInternal(generation: number): Promise<void> {
    const resources: OwnedResources = {
      stream: null,
      context: null,
      source: null,
      worklet: null,
      mutedOutput: null,
      detectorQueue: null,
      objectUrls: [],
      revokeObjectUrl: this.revokeObjectUrl
    };
    // A detector Worker that dies after it is ready but before the start completes fails the start.
    const startupDetectorFailures: unknown[] = [];
    try {
      const context = this.createAudioContext();
      resources.context = context;
      const worklet = await this.prepareCapture(generation, context, resources, (error) => {
        if (this.isRunning) {
          void this.handleRuntimeFailure(generation, error);
        } else {
          startupDetectorFailures.push(error);
        }
      });
      if (!worklet) {
        await disposeResources(resources);
        return;
      }
      resources.stream = await this.mediaDevices.getUserMedia(RAW_MICROPHONE_CONSTRAINTS);
      if (generation !== this.generation) {
        await disposeResources(resources);
        return;
      }
      if (context.state === 'suspended') {
        if (!context.resume) {
          throw new Error('AudioContext cannot resume.');
        }
        await context.resume();
      }
      if (context.state && context.state !== 'running') {
        throw new Error(`AudioContext is not running: ${context.state}`);
      }
      if (generation !== this.generation) {
        await disposeResources(resources);
        return;
      }

      resources.source = context.createMediaStreamSource(resources.stream);
      resources.mutedOutput = context.createGain();
      resources.mutedOutput.gain.value = 0;
      const sessionOriginMs = this.now() - (context.currentTime ?? 0) * 1_000;
      worklet.port.onmessage = (event) => {
        try {
          const captured = parseCapturedFrame(event.data, sessionOriginMs);
          resources.detectorQueue?.submit(captured);
          resources.worklet?.port.postMessage({
            type: 'ack',
            frameId: captured.frameId
          });
        } catch (error) {
          void this.handleRuntimeFailure(generation, error);
        }
      };
      worklet.port.onmessageerror = () => {
        void this.handleRuntimeFailure(generation, new Error('Pitch capture message could not be decoded.'));
      };
      worklet.onprocessorerror = () => {
        void this.handleRuntimeFailure(generation, new Error('Pitch capture processor failed.'));
      };
      for (const track of resources.stream.getTracks()) {
        track.onended = () => {
          void this.handleRuntimeFailure(generation, new Error('Microphone track ended.'));
        };
      }
      context.onstatechange = () => {
        if (context.state && context.state !== 'running') {
          void this.handleRuntimeFailure(
            generation,
            new Error(`AudioContext stopped running: ${context.state}`)
          );
        }
      };
      worklet.port.start?.();
      resources.source.connect(worklet);
      worklet.connect(resources.mutedOutput);
      resources.mutedOutput.connect(context.destination);
      if (generation !== this.generation) {
        await disposeResources(resources);
        return;
      }
      if (startupDetectorFailures.length > 0) {
        throw startupDetectorFailures[0];
      }

      this.stream = resources.stream;
      this.context = resources.context;
      this.source = resources.source;
      this.worklet = resources.worklet;
      this.mutedOutput = resources.mutedOutput;
      this.detectorQueue = resources.detectorQueue;
      this.objectUrls = resources.objectUrls;
      this.lastVisibleMs = Number.NEGATIVE_INFINITY;
      this.filter.reset();
      this.runtimeFailurePending = false;
      this.isRunning = true;
    } catch (error) {
      try {
        await disposeResources(resources);
      } catch (cleanupError) {
        attachSecondaryError(error, cleanupError);
      }
      if (generation === this.generation) {
        this.takeResources();
        this.isRunning = false;
        this.onPitch = null;
        this.onFailure = null;
      }
      throw error;
    }
  }

  /**
   * Loads the capture Worklet, creates its node and the detector before the microphone is requested, and
   * waits for the detector Worker's ready signal; a failure here, including a Worker that ends or stays
   * silent before it is ready, is a PitchWorkletUnavailableError. A later Worker failure goes to
   * `onDetectorFailure`. Resolves null when a stop() superseded the start.
   */
  private async prepareCapture(
    generation: number,
    context: NextAudioContextLike,
    resources: OwnedResources,
    onDetectorFailure: (error: unknown) => void
  ): Promise<WorkletNodeLike | null> {
    try {
      const captureConfig = selectNextPitchCaptureConfig(context.sampleRate);
      const workletBlobUrl = await this.loadModuleBlobUrl(this.workletModuleUrl, resources.objectUrls);
      if (generation !== this.generation) {
        return null;
      }
      await context.audioWorklet.addModule(workletBlobUrl);
      if (generation !== this.generation) {
        return null;
      }
      const worklet = this.createWorkletNode(context, WORKLET_PROCESSOR_NAME, {
        processorOptions: captureConfig
      });
      resources.worklet = worklet;
      const detectorConfig = { ...captureConfig, sampleRate: context.sampleRate };
      let executor: PitchDetectorExecutor;
      let workerExecutor: WorkerPitchDetectorExecutor | null = null;
      if (this.createDetectorExecutor) {
        executor = this.createDetectorExecutor(detectorConfig);
      } else {
        const workerBlobUrl = await this.loadModuleBlobUrl(this.detectorWorkerModuleUrl, resources.objectUrls);
        if (generation !== this.generation) {
          return null;
        }
        workerExecutor = new WorkerPitchDetectorExecutor(
          this.createWorker(workerBlobUrl),
          detectorConfig.sampleRate,
          onDetectorFailure
        );
        executor = workerExecutor;
      }
      resources.detectorQueue = new LatestFrameDetectorQueue(
        executor,
        (result) => this.handleDetection(generation, result),
        (error) => void this.handleRuntimeFailure(generation, error)
      );
      await workerExecutor?.ready;
      if (generation !== this.generation) {
        return null;
      }
      return worklet;
    } catch (error) {
      throw new PitchWorkletUnavailableError(error);
    }
  }

  private handleDetection(generation: number, detection: PitchDetection): void {
    if (!this.isRunning || generation !== this.generation) {
      return;
    }
    const filtered = this.filter.accept(detection);
    if (detection.timestampMs - this.lastVisibleMs < VISIBLE_INTERVAL_MS) {
      return;
    }
    this.lastVisibleMs = detection.timestampMs;
    this.onPitch?.(
      filtered
        ? {
            ...frequencyToDetectedPitch(
              filtered.frequencyHz,
              filtered.timestampMs,
              filtered.clarity,
              this.tuningOffsetCents
            ),
            inputLevel: filtered.rms
          }
        : {
            timestampMs: detection.timestampMs,
            frequencyHz: 0,
            note: '—',
            cents: 0,
            confidence: 0,
            voiced: false,
            inputLevel: detection.rms
          }
    );
  }

  private async handleRuntimeFailure(generation: number, error: unknown): Promise<void> {
    if (generation !== this.generation || this.runtimeFailurePending) {
      return;
    }
    this.runtimeFailurePending = true;
    const onFailure = this.onFailure;
    try {
      await this.stop();
    } catch (cleanupError) {
      attachSecondaryError(error, cleanupError);
    }
    onFailure?.(error);
  }

  private takeResources(): OwnedResources {
    const resources = {
      stream: this.stream,
      context: this.context,
      source: this.source,
      worklet: this.worklet,
      mutedOutput: this.mutedOutput,
      detectorQueue: this.detectorQueue,
      objectUrls: this.objectUrls,
      revokeObjectUrl: this.revokeObjectUrl
    };
    this.stream = null;
    this.context = null;
    this.source = null;
    this.worklet = null;
    this.mutedOutput = null;
    this.detectorQueue = null;
    this.objectUrls = [];
    return resources;
  }

  private async loadModuleBlobUrl(
    moduleUrl: string,
    ownedObjectUrls: string[]
  ): Promise<string> {
    const response = await this.fetchResource(moduleUrl);
    if (!response.ok) {
      throw new Error(`Failed to load local audio module (${response.status}): ${moduleUrl}`);
    }
    const blobUrl = this.createObjectUrl(await response.blob());
    ownedObjectUrls.push(blobUrl);
    return blobUrl;
  }
}

interface OwnedResources {
  stream: MediaStream | null;
  context: NextAudioContextLike | null;
  source: AudioNodeLike | null;
  worklet: WorkletNodeLike | null;
  mutedOutput: GainNodeLike | null;
  detectorQueue: LatestFrameDetectorQueue | null;
  objectUrls: string[];
  revokeObjectUrl: (url: string) => void;
}

async function disposeResources(resources: OwnedResources): Promise<void> {
  const errors: unknown[] = [];
  if (resources.context) {
    resources.context.onstatechange = null;
  }
  for (const track of resources.stream?.getTracks() ?? []) {
    track.onended = null;
  }
  if (resources.worklet) {
    resources.worklet.port.onmessage = null;
    resources.worklet.port.onmessageerror = null;
    resources.worklet.onprocessorerror = null;
  }
  for (const dispose of [
    () => resources.detectorQueue?.dispose(),
    () => resources.worklet?.port.close?.(),
    () => resources.source?.disconnect(),
    () => resources.worklet?.disconnect(),
    () => resources.mutedOutput?.disconnect()
  ]) {
    try {
      dispose();
    } catch (error) {
      errors.push(error);
    }
  }
  for (const track of resources.stream?.getTracks() ?? []) {
    try {
      track.stop();
    } catch (error) {
      errors.push(error);
    }
  }
  if (resources.context) {
    try {
      await resources.context.close();
    } catch (error) {
      errors.push(error);
    }
  }
  for (const objectUrl of resources.objectUrls) {
    try {
      resources.revokeObjectUrl(objectUrl);
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length > 0) {
    throw errors[0];
  }
}

function parseCapturedFrame(value: unknown, sessionOriginMs: number): CapturedPitchFrame {
  if (!value || typeof value !== 'object') {
    throw new Error('Pitch capture emitted an invalid frame.');
  }
  const candidate = value as {
    frameId?: unknown;
    timestampMs?: unknown;
    samples?: unknown;
  };
  if (
    typeof candidate.frameId !== 'number'
    || !Number.isSafeInteger(candidate.frameId)
    || candidate.frameId < 1
    || typeof candidate.timestampMs !== 'number'
    || !Number.isFinite(candidate.timestampMs)
    || !(candidate.samples instanceof Float32Array)
  ) {
    throw new Error('Pitch capture emitted an invalid frame.');
  }
  return {
    frameId: candidate.frameId,
    timestampMs: sessionOriginMs + candidate.timestampMs,
    samples: candidate.samples
  };
}

/**
 * Runs detection in the detector Worker. `ready` settles when the Worker sends its ready signal, and rejects
 * when the Worker ends (an `error` or `messageerror` event) or stays silent for WORKER_READY_TIMEOUT_MS
 * before that. A Worker that ends after it is ready fails the detection in flight and is reported to `onFailure`.
 */
class WorkerPitchDetectorExecutor implements PitchDetectorExecutor {
  readonly ready: Promise<void>;
  private nextId = 0;
  private disposed = false;
  private isReady = false;
  private failed = false;
  private readyTimer: ReturnType<typeof setTimeout> | null = null;
  private settleReady: { resolve: () => void; reject: (error: unknown) => void } | null = null;
  private readonly pending = new Map<number, {
    resolve: (result: PitchDetection) => void;
    reject: (error: unknown) => void;
  }>();

  constructor(
    private readonly worker: WorkerLike,
    private readonly sampleRate: number,
    private readonly onFailure: (error: unknown) => void
  ) {
    this.ready = new Promise<void>((resolve, reject) => {
      this.settleReady = { resolve, reject };
    });
    this.readyTimer = setTimeout(() => {
      this.fail(new Error(`Pitch detector worker was not ready within ${WORKER_READY_TIMEOUT_MS} ms.`));
    }, WORKER_READY_TIMEOUT_MS);
    worker.onmessage = (event) => this.handleMessage(event.data);
    worker.onerror = (event) => this.fail(event.error ?? new Error(event.message || 'Pitch detector worker failed.'));
    worker.onmessageerror = () => this.fail(new Error('Pitch worker message could not be decoded.'));
  }

  detect(frame: CapturedPitchFrame): Promise<PitchDetection> {
    if (this.disposed) {
      return Promise.reject(new Error('Pitch detector worker is disposed.'));
    }
    const id = ++this.nextId;
    return new Promise<PitchDetection>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try {
        const transfer = frame.samples.buffer instanceof ArrayBuffer
          ? [frame.samples.buffer]
          : [];
        this.worker.postMessage({
          id,
          timestampMs: frame.timestampMs,
          sampleRate: this.sampleRate,
          samples: frame.samples
        }, transfer);
      } catch (error) {
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.clearReadyTimer();
    this.worker.onmessage = null;
    this.worker.onerror = null;
    this.worker.onmessageerror = null;
    this.worker.terminate();
    this.failAll(new Error('Pitch detector worker was disposed.'));
  }

  private handleMessage(value: unknown): void {
    if (!this.isReady) {
      if (value && typeof value === 'object' && (value as { type?: unknown }).type === 'ready') {
        this.isReady = true;
        this.clearReadyTimer();
        this.settleReady?.resolve();
      } else {
        this.fail(new Error('Pitch worker sent a message before it was ready.'));
      }
      return;
    }
    if (!value || typeof value !== 'object') {
      this.failAll(new Error('Pitch worker emitted an invalid result.'));
      return;
    }
    const result = value as PitchDetection & { id?: unknown };
    if (
      typeof result.id !== 'number'
      || typeof result.timestampMs !== 'number'
      || typeof result.frequencyHz !== 'number'
      || typeof result.clarity !== 'number'
      || typeof result.rms !== 'number'
    ) {
      this.failAll(new Error('Pitch worker emitted an invalid result.'));
      return;
    }
    const pending = this.pending.get(result.id);
    if (!pending) {
      return;
    }
    this.pending.delete(result.id);
    pending.resolve({
      timestampMs: result.timestampMs,
      frequencyHz: result.frequencyHz,
      clarity: result.clarity,
      rms: result.rms
    });
  }

  /** The Worker ended: before it is ready the start cannot use it, after it the run fails. */
  private fail(error: unknown): void {
    if (this.disposed || this.failed) {
      return;
    }
    this.failed = true;
    this.clearReadyTimer();
    if (!this.isReady) {
      this.settleReady?.reject(error);
      return;
    }
    this.failAll(error);
    this.onFailure(error);
  }

  private clearReadyTimer(): void {
    if (this.readyTimer !== null) {
      clearTimeout(this.readyTimer);
      this.readyTimer = null;
    }
  }

  private failAll(error: unknown): void {
    for (const pending of this.pending.values()) {
      pending.reject(error);
    }
    this.pending.clear();
  }
}

function attachSecondaryError(primary: unknown, secondary: unknown): void {
  if (!(primary instanceof Error)) {
    return;
  }
  try {
    Object.defineProperty(primary, 'cause', {
      configurable: true,
      value: secondary
    });
  } catch {
    // Cleanup diagnostics must not replace the primary failure.
  }
}

function normalizeTuningOffset(value: number): number {
  return Number.isFinite(value) ? Math.max(-100, Math.min(100, Math.round(value))) : 0;
}
