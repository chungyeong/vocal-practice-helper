import {
  calculateRms,
  estimatePitchYin,
  frequencyToDetectedPitch,
  type DetectedPitch
} from './pitch';
import { PitchStabilizer } from './pitch-stabilizer';
import type { MediaDevicesLike } from '../media/recording';

export interface AudioNodeLike {
  connect(destination: unknown): unknown;
  disconnect(): void;
}

export interface AnalyserLike extends AudioNodeLike {
  fftSize: number;
  getFloatTimeDomainData(array: Float32Array): void;
}

export interface AudioContextLike {
  sampleRate: number;
  state?: string;
  createMediaStreamSource(stream: MediaStream): AudioNodeLike;
  createAnalyser(): AnalyserLike;
  resume?(): Promise<void>;
  close(): Promise<void>;
}

export interface AnimationFrameLike {
  request(callback: FrameRequestCallback): number;
  cancel(handle: number): void;
}

export interface LivePitchMonitorOptions {
  mediaDevices?: MediaDevicesLike;
  createAudioContext?: () => AudioContextLike;
  animationFrames?: AnimationFrameLike;
  now?: () => number;
  tuningOffsetCents?: number;
}

const FRAME_SIZE = 2_048;
const ANALYSIS_INTERVAL_MS = 80;
const RAW_MICROPHONE_CONSTRAINTS: MediaStreamConstraints = {
  audio: {
    autoGainControl: false,
    channelCount: 1,
    echoCancellation: false,
    noiseSuppression: false
  },
  video: false
};

export class LivePitchMonitor {
  private readonly mediaDevices: MediaDevicesLike;
  private readonly createAudioContext: () => AudioContextLike;
  private readonly animationFrames: AnimationFrameLike;
  private readonly now: () => number;
  private tuningOffsetCents: number;
  private stream: MediaStream | null = null;
  private context: AudioContextLike | null = null;
  private source: AudioNodeLike | null = null;
  private analyser: AnalyserLike | null = null;
  private frameHandle: number | null = null;
  private isRunning = false;
  private generation = 0;
  private startPromise: Promise<void> | null = null;
  private onPitch: ((pitch: DetectedPitch) => void) | null = null;
  private onFailure: ((error: unknown) => void) | null = null;
  private readonly frame = new Float32Array(FRAME_SIZE);
  private readonly stabilizer = new PitchStabilizer();
  private lastAnalysisMs = Number.NEGATIVE_INFINITY;

  constructor(options: LivePitchMonitorOptions = {}) {
    this.mediaDevices = options.mediaDevices ?? navigator.mediaDevices;
    this.createAudioContext = options.createAudioContext ?? (() => new AudioContext());
    this.animationFrames = options.animationFrames ?? {
      request: (callback) => requestAnimationFrame(callback),
      cancel: (handle) => cancelAnimationFrame(handle)
    };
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
    this.lastAnalysisMs = Number.NEGATIVE_INFINITY;
    this.stabilizer.reset();
    if (this.frameHandle !== null) {
      this.animationFrames.cancel(this.frameHandle);
      this.frameHandle = null;
    }
    const stream = this.stream;
    const context = this.context;
    const source = this.source;
    const analyser = this.analyser;
    this.stream = null;
    this.context = null;
    this.source = null;
    this.analyser = null;
    await disposeResources(stream, context, source, analyser);
  }

  private async startInternal(generation: number): Promise<void> {
    let stream: MediaStream | null = null;
    let context: AudioContextLike | null = null;
    let source: AudioNodeLike | null = null;
    let analyser: AnalyserLike | null = null;
    try {
      stream = await this.mediaDevices.getUserMedia(RAW_MICROPHONE_CONSTRAINTS);
      if (generation !== this.generation) {
        await disposeResources(stream, null, null, null);
        return;
      }
      context = this.createAudioContext();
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
        await disposeResources(stream, context, null, null);
        return;
      }
      source = context.createMediaStreamSource(stream);
      analyser = context.createAnalyser();
      analyser.fftSize = FRAME_SIZE;
      source.connect(analyser);
      if (generation !== this.generation) {
        await disposeResources(stream, context, source, analyser);
        return;
      }

      this.stream = stream;
      this.context = context;
      this.source = source;
      this.analyser = analyser;
      this.isRunning = true;
      this.lastAnalysisMs = Number.NEGATIVE_INFINITY;
      this.stabilizer.reset();
      this.processSample(true);
    } catch (error) {
      try {
        await disposeResources(stream, context, source, analyser);
      } catch (cleanupError) {
        attachSecondaryError(error, cleanupError);
      }
      if (generation === this.generation) {
        this.stream = null;
        this.context = null;
        this.source = null;
        this.analyser = null;
        this.frameHandle = null;
        this.isRunning = false;
        this.onPitch = null;
        this.onFailure = null;
        this.lastAnalysisMs = Number.NEGATIVE_INFINITY;
        this.stabilizer.reset();
      }
      throw error;
    }
  }

  private sample = (): void => {
    this.processSample(false);
  };

  private processSample(throwOnError: boolean): void {
    try {
      this.sampleFrame();
    } catch (error) {
      if (throwOnError) {
        throw error;
      }
      void this.handleRuntimeFailure(error);
    }
  }

  private sampleFrame(): void {
    if (!this.isRunning || !this.analyser || !this.context) {
      return;
    }
    const nowMs = this.now();
    if (nowMs - this.lastAnalysisMs >= ANALYSIS_INTERVAL_MS) {
      this.lastAnalysisMs = nowMs;
      this.analyser.getFloatTimeDomainData(this.frame);
      const inputLevel = calculateRms(this.frame);
      const estimate = this.stabilizer.accept(estimatePitchYin(this.frame, this.context.sampleRate));
      this.onPitch?.(
        estimate
          ? {
              ...frequencyToDetectedPitch(
                estimate.frequencyHz,
                nowMs,
                estimate.confidence,
                this.tuningOffsetCents
              ),
              inputLevel
            }
          : {
              timestampMs: nowMs,
              frequencyHz: 0,
              note: '—',
              cents: 0,
              confidence: 0,
              voiced: false,
              inputLevel
            }
      );
    }
    this.frameHandle = this.animationFrames.request(this.sample);
  }

  private async handleRuntimeFailure(error: unknown): Promise<void> {
    const onFailure = this.onFailure;
    try {
      await this.stop();
    } catch (cleanupError) {
      attachSecondaryError(error, cleanupError);
    }
    onFailure?.(error);
  }
}

async function disposeResources(
  stream: MediaStream | null,
  context: AudioContextLike | null,
  source: AudioNodeLike | null,
  analyser: AnalyserLike | null
): Promise<void> {
  const errors: unknown[] = [];
  for (const disconnect of [() => source?.disconnect(), () => analyser?.disconnect()]) {
    try {
      disconnect();
    } catch (error) {
      errors.push(error);
    }
  }
  for (const track of stream?.getTracks() ?? []) {
    try {
      track.stop();
    } catch (error) {
      errors.push(error);
    }
  }
  if (context) {
    try {
      await context.close();
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length > 0) {
    throw errors[0];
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
    // Cleanup diagnostics must not replace the startup failure.
  }
}

function normalizeTuningOffset(value: number): number {
  return Number.isFinite(value) ? Math.max(-100, Math.min(100, Math.round(value))) : 0;
}
