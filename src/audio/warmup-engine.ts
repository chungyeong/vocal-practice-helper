import { buildWarmup, type WarmupOptions } from '../domain/music';

export interface WarmupScheduleNote {
  pass: number;
  targetNote: string;
  frequencyHz: number;
  startSec: number;
  durationSec: number;
  sample: WarmupSample;
}

export type WarmupProgressEvent =
  | {
      type: 'pass-start';
      pass: number;
      totalPasses: number;
    }
  | {
      type: 'complete';
      pass: number;
      totalPasses: number;
    }
  | {
      // The system suspended or interrupted the warm-up audio context mid-run.
      type: 'interrupted';
    }
  | {
      // The document became hidden while a run was active.
      type: 'backgrounded';
    };

export interface WarmupSample {
  id: string;
  path: string;
  sourceMidi: number;
  playbackRate: number;
}

interface PianoSource {
  id: string;
  path: string;
  midi: number;
}

// The level of a guide note, and the time the app damps it at the end of its beat. Before that the recording rings
// with its own piano decay (redesign 2026-11 guide tone amendment, owner feedback 3).
const PIANO_NOTE_GAIN = 0.82;
const PIANO_DAMPER_SEC = 0.08;

const PIANO_SOURCES: readonly PianoSource[] = [
  { id: 'C2', path: './audio/piano/kawai-c2.mp3', midi: 36 },
  { id: 'F♯2', path: './audio/piano/kawai-fs2.mp3', midi: 42 },
  { id: 'C3', path: './audio/piano/kawai-c3.mp3', midi: 48 },
  { id: 'F♯3', path: './audio/piano/kawai-fs3.mp3', midi: 54 },
  { id: 'C4', path: './audio/piano/kawai-c4.mp3', midi: 60 },
  { id: 'F♯4', path: './audio/piano/kawai-fs4.mp3', midi: 66 },
  { id: 'C5', path: './audio/piano/kawai-c5.mp3', midi: 72 },
  { id: 'F♯5', path: './audio/piano/kawai-fs5.mp3', midi: 78 },
  { id: 'C6', path: './audio/piano/kawai-c6.mp3', midi: 84 }
];

export function selectWarmupSample(targetMidi: number): WarmupSample {
  const source = PIANO_SOURCES.reduce((closest, candidate) => (
    Math.abs(candidate.midi - targetMidi) < Math.abs(closest.midi - targetMidi) ? candidate : closest
  ));
  return {
    id: source.id,
    path: source.path,
    sourceMidi: source.midi,
    playbackRate: 2 ** ((targetMidi - source.midi) / 12)
  };
}

export function createWarmupSchedule(options: WarmupOptions & { restSeconds: number }): WarmupScheduleNote[] {
  const warmup = buildWarmup(options);
  const notes: WarmupScheduleNote[] = [];
  let startSec = 0;
  for (let pass = 0; pass < options.passes; pass += 1) {
    for (const note of warmup.notes) {
      notes.push({
        pass: pass + 1,
        targetNote: note.label,
        frequencyHz: 440 * 2 ** ((note.midi - 69) / 12),
        startSec,
        durationSec: warmup.noteDurationSec,
        sample: selectWarmupSample(note.midi)
      });
      startSec += warmup.noteDurationSec;
    }
    if (pass < options.passes - 1) {
      startSec += options.restSeconds;
    }
  }
  return notes;
}

interface ScheduledNote {
  source: AudioScheduledSourceNode;
  nodes: AudioNode[];
}

interface WarmupRunCallbacks {
  onTargetNote?: (note: string) => void;
  onProgress?: (event: WarmupProgressEvent) => void;
  onRest?: () => void;
}

export class WarmupAudioEngine {
  private context: AudioContext | null = null;
  private activeNotes: ScheduledNote[] = [];
  private targetTimers: number[] = [];
  private progressTimers: number[] = [];
  private runGeneration = 0;
  private activeRun: { generation: number; onProgress?: (event: WarmupProgressEvent) => void } | null = null;
  private readonly sampleBuffers = new Map<string, AudioBuffer>();
  private readonly observedContextStates = new WeakMap<AudioContext, string>();

  /**
   * Plays the warm-up. `onRest` reports each pass rest as it begins; a
   * warm-up without rest has none.
   */
  async play(
    options: WarmupOptions & { restSeconds: number },
    onTargetNote?: (note: string) => void,
    onProgress?: (event: WarmupProgressEvent) => void,
    onRest?: () => void
  ): Promise<void> {
    this.stop();
    const generation = this.runGeneration;
    const context = this.getContext();
    const schedule = createWarmupSchedule(options);
    // The run is active only once it can start; a play that throws before this leaves none.
    this.activeRun = { generation, onProgress };
    try {
      await this.loadSampleBuffers(context, schedule);
      if (generation !== this.runGeneration) {
        return;
      }
      await context.resume();
    } catch (error: unknown) {
      if (this.activeRun?.generation === generation) {
        this.activeRun = null;
      }
      throw error;
    }
    if (generation !== this.runGeneration) {
      return;
    }
    this.startRun(context, schedule, generation, options, { onTargetNote, onProgress, onRest });
  }

  /** Loads the samples the notes need, so a call of the warm-up program does not wait for them later. */
  async preloadNotes(midis: readonly number[]): Promise<void> {
    await this.loadSampleBuffers(this.getContext(), midis.map((midi) => this.scheduleNoteOf({ midi, startSec: 0, durationSec: 0 })));
  }

  /**
   * Plays notes of the warm-up program (piano samples, `startSec` from the first note) and answers, once they are
   * scheduled, when the first note is heard and when the last one ends in `performance.now()` milliseconds: the audio
   * clock plus the output latency of the device. A load of samples that takes long moves both times. Answers null when
   * it was stopped before it could schedule. A system interruption or the background is reported to `onProgress`.
   */
  async playNotes(
    notes: readonly { midi: number; startSec: number; durationSec: number }[],
    onProgress?: (event: WarmupProgressEvent) => void
  ): Promise<{ startsAtMs: number; endsAtMs: number } | null> {
    this.stop();
    const generation = this.runGeneration;
    const context = this.getContext();
    const schedule = notes.map((note) => this.scheduleNoteOf(note));
    this.activeRun = { generation, onProgress };
    try {
      await this.loadSampleBuffers(context, schedule);
      if (generation !== this.runGeneration) {
        return null;
      }
      await context.resume();
    } catch (error: unknown) {
      if (this.activeRun?.generation === generation) {
        this.activeRun = null;
      }
      throw error;
    }
    if (generation !== this.runGeneration) {
      return null;
    }
    const leadSec = 0.05;
    const latencySec = context.outputLatency || context.baseLatency || 0;
    const startsAtMs = performance.now() + (leadSec + latencySec) * 1_000;
    const lengthSec = schedule.reduce((end, item) => Math.max(end, item.startSec + item.durationSec), 0);
    for (const item of schedule) {
      this.scheduleSampleNote(context, item, context.currentTime + leadSec + item.startSec);
    }
    this.progressTimers = [this.setRunTimer(generation, (leadSec + lengthSec) * 1_000, () => {
      this.activeRun = null;
    })];
    return { startsAtMs, endsAtMs: startsAtMs + lengthSec * 1_000 };
  }

  private scheduleNoteOf(note: { midi: number; startSec: number; durationSec: number }): WarmupScheduleNote {
    return {
      pass: 1,
      targetNote: '',
      frequencyHz: 440 * 2 ** ((note.midi - 69) / 12),
      startSec: note.startSec,
      durationSec: note.durationSec,
      sample: selectWarmupSample(note.midi)
    };
  }

  stop(): void {
    this.runGeneration += 1;
    this.activeRun = null;
    for (const timer of this.targetTimers) {
      window.clearTimeout(timer);
    }
    this.targetTimers = [];
    for (const timer of this.progressTimers) {
      window.clearTimeout(timer);
    }
    this.progressTimers = [];
    for (const { source, nodes } of this.activeNotes) {
      try {
        source.stop();
      } catch {
        // A source that has already ended has no remaining audio to stop.
      }
      source.disconnect();
      for (const node of nodes) {
        node.disconnect();
      }
    }
    this.activeNotes = [];
  }

  /**
   * A warm-up has no pause: going to the background stops an active run,
   * including one still loading its samples or resuming its context, and
   * reports it once. Without an active run nothing happens.
   */
  stopForBackground(): void {
    const run = this.activeRun;
    if (!run) {
      return;
    }
    this.stop();
    run.onProgress?.({ type: 'backgrounded' });
  }

  private startRun(
    context: AudioContext,
    schedule: readonly WarmupScheduleNote[],
    generation: number,
    options: WarmupOptions & { restSeconds: number },
    callbacks: WarmupRunCallbacks
  ): void {
    const { onTargetNote } = callbacks;
    const scheduledBaseTime = context.currentTime + 0.05;
    for (const item of schedule) {
      this.scheduleSampleNote(context, item, scheduledBaseTime + item.startSec);
    }
    const timerRegistrationContextTime = context.currentTime;
    const scheduledStartDelayMs = Math.max(0, scheduledBaseTime - timerRegistrationContextTime) * 1_000;
    this.targetTimers = schedule.map((item) => this.setRunTimer(generation, scheduledStartDelayMs + item.startSec * 1_000, () => {
      onTargetNote?.(item.targetNote);
    }));
    this.progressTimers = this.setProgressTimers(schedule, generation, options, scheduledStartDelayMs, callbacks);
  }

  private setProgressTimers(
    schedule: readonly WarmupScheduleNote[],
    generation: number,
    options: WarmupOptions & { restSeconds: number },
    scheduledStartDelayMs: number,
    callbacks: WarmupRunCallbacks
  ): number[] {
    const { onProgress, onRest } = callbacks;
    const passStartTimers = schedule
      .filter((item, index) => index === 0 || schedule[index - 1].pass !== item.pass)
      .map((item) => this.setRunTimer(generation, scheduledStartDelayMs + item.startSec * 1_000, () => {
        onProgress?.({ type: 'pass-start', pass: item.pass, totalPasses: options.passes });
      }));
    const restTimers = options.restSeconds > 0
      ? schedule
          .filter((item, index) => index + 1 < schedule.length && schedule[index + 1].pass !== item.pass)
          .map((item) => this.setRunTimer(generation, scheduledStartDelayMs + (item.startSec + item.durationSec) * 1_000, () => {
            onRest?.();
          }))
      : [];
    const lastItem = schedule.at(-1);
    const completionTimers = lastItem
      ? [this.setRunTimer(generation, scheduledStartDelayMs + (lastItem.startSec + lastItem.durationSec) * 1_000, () => {
          this.activeRun = null;
          onProgress?.({ type: 'complete', pass: lastItem.pass, totalPasses: options.passes });
        })]
      : [];
    return [...passStartTimers, ...restTimers, ...completionTimers];
  }

  /** A timer whose callback runs only while its run is still the current one. */
  private setRunTimer(generation: number, delayMs: number, callback: () => void): number {
    return window.setTimeout(() => {
      if (generation === this.runGeneration) {
        callback();
      }
    }, delayMs);
  }

  private async loadSampleBuffers(context: AudioContext, schedule: readonly WarmupScheduleNote[]): Promise<void> {
    const missingSamples = new Map(
      schedule
        .map((item) => item.sample)
        .filter((sample) => !this.sampleBuffers.has(sample.path))
        .map((sample) => [sample.path, sample])
    );
    await Promise.all([...missingSamples.values()].map(async (sample) => {
      const response = await fetch(new URL(sample.path, document.baseURI));
      if (!response.ok) {
        throw new Error('피아노 기준음 파일을 불러오지 못했습니다.');
      }
      this.sampleBuffers.set(sample.path, await context.decodeAudioData(await response.arrayBuffer()));
    }));
  }

  private scheduleSampleNote(context: AudioContext, item: WarmupScheduleNote, startsAt: number): void {
    const buffer = this.sampleBuffers.get(item.sample.path);
    if (!buffer) {
      throw new Error('피아노 기준음 파일을 준비하지 못했습니다.');
    }
    const endsAt = startsAt + item.durationSec;
    const source = context.createBufferSource();
    const gain = context.createGain();
    source.buffer = buffer;
    source.playbackRate.setValueAtTime(item.sample.playbackRate, startsAt);
    // Held at its level for the beat, then damped so it is silent when it stops at the end of the beat.
    gain.gain.setValueAtTime(PIANO_NOTE_GAIN, startsAt);
    gain.gain.setValueAtTime(PIANO_NOTE_GAIN, Math.max(startsAt, endsAt - PIANO_DAMPER_SEC));
    gain.gain.exponentialRampToValueAtTime(0.0001, endsAt);
    source.connect(gain);
    gain.connect(context.destination);
    this.trackSource(source, [gain]);
    source.start(startsAt);
    source.stop(endsAt);
  }

  private trackSource(source: AudioScheduledSourceNode, nodes: AudioNode[]): void {
    this.activeNotes.push({ source, nodes });
    source.addEventListener('ended', () => {
      source.disconnect();
      for (const node of nodes) {
        node.disconnect();
      }
      this.activeNotes = this.activeNotes.filter((active) => active.source !== source);
    }, { once: true });
  }

  private getContext(): AudioContext {
    if (!this.context) {
      this.context = new AudioContext();
    }
    this.observeContextState(this.context);
    return this.context;
  }

  private observeContextState(context: AudioContext): void {
    if (this.observedContextStates.has(context)) {
      return;
    }
    this.observedContextStates.set(context, context.state);
    context.addEventListener('statechange', () => this.handleContextStateChange(context));
  }

  /**
   * A warm-up has no pause: a system suspension or interruption of an active
   * run stops every scheduled note and timer and reports the interruption.
   */
  private handleContextStateChange(context: AudioContext): void {
    const previous = this.observedContextStates.get(context);
    const next: string = context.state;
    this.observedContextStates.set(context, next);
    const run = this.activeRun;
    if (!run || context !== this.context || previous !== 'running' || (next !== 'suspended' && next !== 'interrupted')) {
      return;
    }
    this.stop();
    run.onProgress?.({ type: 'interrupted' });
  }
}
