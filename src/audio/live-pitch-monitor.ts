import { estimatePitchYin, frequencyToDetectedPitch, type DetectedPitch } from './pitch';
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
  createMediaStreamSource(stream: MediaStream): AudioNodeLike;
  createAnalyser(): AnalyserLike;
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

  async start(onPitch: (pitch: DetectedPitch) => void): Promise<void> {
    await this.stop();
    this.stream = await this.mediaDevices.getUserMedia({ audio: true, video: false });
    this.context = this.createAudioContext();
    this.source = this.context.createMediaStreamSource(this.stream);
    this.analyser = this.context.createAnalyser();
    this.analyser.fftSize = FRAME_SIZE;
    this.source.connect(this.analyser);
    this.isRunning = true;

    const sample = () => {
      if (!this.isRunning || !this.analyser || !this.context) {
        return;
      }
      const frame = new Float32Array(this.analyser.fftSize);
      this.analyser.getFloatTimeDomainData(frame);
      const estimate = estimatePitchYin(frame, this.context.sampleRate);
      onPitch(
        estimate
          ? frequencyToDetectedPitch(estimate.frequencyHz, this.now(), estimate.confidence, this.tuningOffsetCents)
          : { timestampMs: this.now(), frequencyHz: 0, note: '—', cents: 0, confidence: 0, voiced: false }
      );
      this.frameHandle = this.animationFrames.request(sample);
    };

    sample();
  }

  async stop(): Promise<void> {
    this.isRunning = false;
    if (this.frameHandle !== null) {
      this.animationFrames.cancel(this.frameHandle);
      this.frameHandle = null;
    }
    this.source?.disconnect();
    this.analyser?.disconnect();
    this.stream?.getTracks().forEach((track) => track.stop());
    const context = this.context;
    this.stream = null;
    this.context = null;
    this.source = null;
    this.analyser = null;
    if (context) {
      await context.close();
    }
  }
}

function normalizeTuningOffset(value: number): number {
  return Number.isFinite(value) ? Math.max(-100, Math.min(100, Math.round(value))) : 0;
}
