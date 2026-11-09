import type { DetectedPitch } from './pitch';
import { PitchWorkletUnavailableError } from './next-live-pitch-monitor';
import type { PitchPipelineSelection } from '../pitch-pipeline-preview';

export interface PitchMonitor {
  start(onPitch: (pitch: DetectedPitch) => void, onFailure?: (error: unknown) => void): Promise<void>;
  stop(): Promise<void>;
  setTuningOffsetCents(cents: number): void;
}

export type RunningPitchPipeline = 'worklet' | 'yin';

export interface FallbackPitchMonitorOptions {
  selection: PitchPipelineSelection;
  audioWorkletSupported: boolean;
  worklet: PitchMonitor;
  yin: PitchMonitor;
  /** Called with the pipeline that runs once a start succeeds. */
  onStarted: (pipeline: RunningPitchPipeline) => void;
}

/** Whether the browser has AudioWorkletNode and an audioWorklet on its AudioContext. */
export function browserSupportsAudioWorklet(scope: { AudioWorkletNode?: unknown; AudioContext?: unknown }): boolean {
  const context = scope.AudioContext;
  return typeof scope.AudioWorkletNode === 'function'
    && typeof context === 'function'
    && 'audioWorklet' in context.prototype;
}

/**
 * Starts the AudioWorklet pipeline by default and YIN when AudioWorklet is missing, `?pitchPipeline=yin`
 * forces it, or the worklet reports itself unavailable at start (Redesign 2026-11 §9.4). Any other start
 * failure, such as a denied microphone, is reported as it is. The choice is made again on every start.
 */
export class FallbackPitchMonitor implements PitchMonitor {
  private active: PitchMonitor | null = null;
  private running = false;
  private generation = 0;
  private startPromise: Promise<void> | null = null;
  private onPitch: ((pitch: DetectedPitch) => void) | null = null;
  private onFailure: ((error: unknown) => void) | null = null;

  constructor(private readonly options: FallbackPitchMonitorOptions) {}

  setTuningOffsetCents(cents: number): void {
    this.options.worklet.setTuningOffsetCents(cents);
    this.options.yin.setTuningOffsetCents(cents);
  }

  start(
    onPitch: (pitch: DetectedPitch) => void,
    onFailure: (error: unknown) => void = () => undefined
  ): Promise<void> {
    this.onPitch = onPitch;
    this.onFailure = onFailure;
    if (this.running) {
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
    this.running = false;
    this.onPitch = null;
    this.onFailure = null;
    const active = this.active;
    this.active = null;
    await active?.stop();
  }

  private async startInternal(generation: number): Promise<void> {
    const { selection, audioWorkletSupported, worklet, yin } = this.options;
    if (selection === 'default' && audioWorkletSupported) {
      try {
        await this.startMonitor(generation, worklet, 'worklet');
        return;
      } catch (error) {
        if (!(error instanceof PitchWorkletUnavailableError)) {
          throw error;
        }
        if (generation !== this.generation) {
          return;
        }
      }
    }
    await this.startMonitor(generation, yin, 'yin');
  }

  private async startMonitor(generation: number, monitor: PitchMonitor, pipeline: RunningPitchPipeline): Promise<void> {
    this.active = monitor;
    try {
      await monitor.start(
        (pitch) => {
          if (generation === this.generation) {
            this.onPitch?.(pitch);
          }
        },
        (error) => this.handleRuntimeFailure(generation, error)
      );
    } catch (error) {
      // A failed start released its own resources.
      if (generation === this.generation) {
        this.active = null;
      }
      throw error;
    }
    if (generation !== this.generation) {
      return;
    }
    this.running = true;
    this.options.onStarted(pipeline);
  }

  private handleRuntimeFailure(generation: number, error: unknown): void {
    if (generation !== this.generation) {
      return;
    }
    // The monitor stopped itself; the next start chooses the pipeline again.
    const onFailure = this.onFailure;
    this.generation += 1;
    this.running = false;
    this.active = null;
    this.onPitch = null;
    this.onFailure = null;
    onFailure?.(error);
  }
}
