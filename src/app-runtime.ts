import {
  isLocalAudioPlaybackFailure,
  type LocalAudioEngine,
  type LocalAudioPlaybackFailureReason,
  type PlaybackStartResult
} from './audio/engine';
import { validateLoopCount, validateRestSeconds, validateSegment, validateSemitoneShift, validateTempoRate, type Segment, type ValidationResult } from './domain/models';
import { CatalogCopyError } from './i18n/catalog';
import { queueSemitoneChange, queueTempoChange } from './audio/pitch-shift';
import { PracticeScheduler, type SchedulerEvent } from './practice/scheduler';
import { normalizeReferencePitchEvents, type ReferencePitchEvent } from './practice/reference-pitch';
import type { PracticeTemplate } from './storage/local-store';
import type { LocalPracticeStore } from './storage/local-store';

interface AudioPort {
  load(source: Blob): Promise<number>;
  getWaveformPeaks?(): number[];
}

interface StorePort {
  saveTemplate(template: PracticeTemplate, sourceBlob?: Blob): Promise<void>;
}

// A start or resume that resolves without a result is treated as 'started'.
interface PlaybackPort {
  play(request: { segment: PracticeTemplate['segment']; startSec?: number; semitoneShift: number; tempoRate: number; onEnded: () => void }): Promise<PlaybackStartResult | void>;
  stop(): void;
  pause?(): Promise<void> | void;
  resume?(): Promise<PlaybackStartResult | void> | void;
  onInterrupted?(listener: () => void): void;
}

export type PlaybackFailureReason = LocalAudioPlaybackFailureReason | 'unknown';

export type PracticeProgressEvent = SchedulerEvent
  | { type: 'preparing-shift'; pass: number; semitoneShift: number }
  | { type: 'playback-started'; pass: number }
  | { type: 'playback-failed'; reason: PlaybackFailureReason }
  | { type: 'playback-interrupted' }
  | { type: 'playback-backgrounded' }
  | { type: 'rest-resumed'; nextPass: number };

export interface StartPracticeDependencies {
  audio: AudioPort | LocalAudioEngine;
  store: StorePort | LocalPracticeStore;
  now?: () => number;
  createId?: () => string;
}

export interface PracticeStartInput {
  source: File;
  name?: string;
  semitoneShift?: number;
  tempoRate?: number;
  loopCount?: number;
  restSeconds?: number;
  segmentStartSec?: number | null;
  segmentEndSec?: number | null;
  referencePitches?: readonly ReferencePitchEvent[];
}

type StartPracticeSource = File | PracticeStartInput;
// A moved end plays from this long before it (owner decision 2026-11-28).
const END_MOVE_LEAD_SEC = 5;
const SAME_TIME_SEC = 1e-6;
const MAX_SOURCE_BYTES = 50 * 1024 * 1024;
const MAX_SOURCE_DURATION_SEC = 10 * 60;

export function createStartPracticeHandler(dependencies: StartPracticeDependencies): (input: StartPracticeSource) => Promise<PracticeTemplate> {
  const now = dependencies.now ?? Date.now;
  const createId = dependencies.createId ?? crypto.randomUUID.bind(crypto);
  return async (input) => {
    const start = normalizeStartInput(input);
    const source = start.source;
    if (source.size > MAX_SOURCE_BYTES) {
      throw CatalogCopyError.keyed('source-too-large');
    }
    const durationSec = await dependencies.audio.load(source);
    if (durationSec > MAX_SOURCE_DURATION_SEC) {
      throw CatalogCopyError.keyed('source-too-long');
    }
    const semitoneShift = unwrap(validateSemitoneShift(start.semitoneShift));
    const tempoRate = unwrap(validateTempoRate(start.tempoRate));
    const loopCount = unwrap(validateLoopCount(start.loopCount));
    const restSeconds = unwrap(validateRestSeconds(start.restSeconds));
    const segment = validateStartSegment(start, durationSec);
    const id = createId();
    const createdAt = now();
    const template: PracticeTemplate = {
      id,
      name: start.name || source.name || '새 노래 연습',
      type: 'song',
      source: {
        name: source.name || 'local-audio',
        mimeType: source.type || 'application/octet-stream',
        durationSec,
        sizeBytes: source.size,
        decodeStatus: 'ready',
        blobKey: `${id}:source`,
        waveformPeaks: dependencies.audio.getWaveformPeaks?.()
      },
      segment,
      semitoneShift,
      tempoRate,
      loopCount,
      restSeconds,
      referencePitches: normalizeReferencePitchEvents(start.referencePitches, durationSec),
      createdAt,
      updatedAt: createdAt
    };
    await dependencies.store.saveTemplate(template, source);
    return template;
  };
}

function normalizeStartInput(input: StartPracticeSource): Required<Omit<PracticeStartInput, 'name' | 'segmentStartSec' | 'segmentEndSec'>> & Pick<PracticeStartInput, 'name' | 'segmentStartSec' | 'segmentEndSec'> {
  if (input instanceof Blob) {
    return {
      source: input as File,
      name: input instanceof File ? input.name : undefined,
      semitoneShift: 0,
      tempoRate: 1,
      loopCount: 3,
      restSeconds: 2,
      segmentStartSec: null,
      segmentEndSec: null,
      referencePitches: []
    };
  }
  return {
    source: input.source,
    name: input.name?.trim() || input.source.name,
    semitoneShift: input.semitoneShift ?? 0,
    tempoRate: input.tempoRate ?? 1,
    loopCount: input.loopCount ?? 3,
    restSeconds: input.restSeconds ?? 2,
    segmentStartSec: input.segmentStartSec ?? null,
    segmentEndSec: input.segmentEndSec ?? null,
    referencePitches: input.referencePitches ?? []
  };
}

function validateStartSegment(input: PracticeStartInput, sourceDurationSec: number): Segment | null {
  return validateSegmentSelection(input.segmentStartSec ?? null, input.segmentEndSec ?? null, sourceDurationSec);
}

function validateSegmentSelection(startSec: number | null, endSec: number | null, sourceDurationSec: number): Segment | null {
  const hasStart = startSec !== null;
  const hasEnd = endSec !== null;
  if (!hasStart && !hasEnd) {
    return null;
  }
  if (!hasStart || !hasEnd) {
    throw CatalogCopyError.keyed('segment-times-required');
  }
  return unwrap(
    validateSegment({
      startSec: startSec as number,
      endSec: endSec as number,
      sourceDurationSec
    })
  );
}

function unwrap<T>(result: ValidationResult<T>): T {
  if (!result.ok) {
    throw result.key ? CatalogCopyError.keyed(result.key) : new Error(result.message);
  }
  return result.value;
}

/**
 * Where a pass plays from after the range moved from `before` to `after` (owner decision 2026-11-28): the new A when A
 * moved, also with B; five seconds before the new B, not before A, when only B moved. Null when the range is the same.
 * No range is the whole source, of the length the other range carries.
 */
export function rangeMoveStartSec(before: Segment | null, after: Segment | null): number | null {
  const known = before ?? after;
  if (!known) {
    return null;
  }
  const beforeStartSec = before?.startSec ?? 0;
  const beforeEndSec = before?.endSec ?? known.sourceDurationSec;
  const afterStartSec = after?.startSec ?? 0;
  const afterEndSec = after?.endSec ?? known.sourceDurationSec;
  if (Math.abs(beforeStartSec - afterStartSec) > SAME_TIME_SEC) {
    return afterStartSec;
  }
  return Math.abs(beforeEndSec - afterEndSec) > SAME_TIME_SEC ? Math.max(afterStartSec, afterEndSec - END_MOVE_LEAD_SEC) : null;
}

export class LocalPracticeSession {
  private template: PracticeTemplate | null = null;
  private scheduler: PracticeScheduler | null = null;
  private currentShift = 0;
  private queuedShift: number | null = null;
  private currentTempo = 1;
  private queuedTempo: number | null = null;
  private playing = false;
  private paused = false;
  // Identity of the current practice run; results of earlier runs are ignored.
  private runId = 0;
  private currentPass = 0;
  private restNextPass: number | null = null;
  private pauseCause: 'student' | 'interruption' | 'background' = 'student';
  // The range the pass playing now was sent with; a range moved in the middle of the pass waits for the next one.
  private passSegment: Segment | null = null;
  // Identity of the pass sent to the player; a pass played again replaces it, and the replaced one's reports are ignored.
  private passId = 0;
  private resumeRestartsPass: () => boolean = () => false;
  // Where the next pass that is announced plays from instead of the start of its range; it is taken by that pass.
  private nextPassStartSec: number | null = null;

  constructor(
    private readonly audio: PlaybackPort | LocalAudioEngine,
    private readonly onError: (reason: PlaybackFailureReason) => void = () => undefined,
    private readonly onProgress: (event: PracticeProgressEvent) => void = () => undefined
  ) {
    this.audio.onInterrupted?.(() => this.interrupt());
  }

  get playbackState(): 'idle' | 'playing' | 'paused' {
    if (!this.playing) {
      return 'idle';
    }
    return this.paused ? 'paused' : 'playing';
  }

  get activeSemitoneShift(): number {
    return this.currentShift;
  }

  get activeTempoRate(): number {
    return this.currentTempo;
  }

  /** The range of the pass playing now, from the moment the pass is announced until the run ends; null for the whole source or no run. */
  get activePassSegment(): Segment | null {
    return this.passSegment;
  }

  setTemplate(template: PracticeTemplate): void {
    this.stop();
    this.template = template;
    this.currentShift = template.semitoneShift;
    this.queuedShift = null;
    this.currentTempo = template.tempoRate ?? 1;
    this.queuedTempo = null;
    this.paused = false;
  }

  async start(): Promise<void> {
    if (!this.template) {
      throw new Error('연습할 템플릿을 먼저 선택하세요.');
    }
    if (this.playing) {
      return;
    }
    this.runId += 1;
    const run = this.runId;
    this.playing = true;
    this.paused = false;
    const scheduler = new PracticeScheduler(
      { loopCount: this.template.loopCount, restSeconds: this.template.restSeconds },
      (event) => this.handleSchedulerEvent(run, scheduler, event)
    );
    this.scheduler = scheduler;
    scheduler.start();
  }

  private handleSchedulerEvent(run: number, scheduler: PracticeScheduler, event: SchedulerEvent): void {
    if (run !== this.runId) {
      return;
    }
    if (event.type === 'play') {
      if (this.queuedShift !== null) {
        this.currentShift = this.queuedShift;
        this.queuedShift = null;
      }
      if (this.queuedTempo !== null) {
        this.currentTempo = this.queuedTempo;
        this.queuedTempo = null;
      }
      this.currentPass = event.pass;
      this.passSegment = this.template?.segment ?? null;
      this.restNextPass = null;
    }
    if (event.type === 'rest') {
      this.restNextPass = event.nextPass;
    }
    this.onProgress(event.type === 'paused' ? this.pausedEvent() : event);
    if (event.type === 'play') {
      if (this.currentShift !== 0 || this.currentTempo !== 1) {
        this.onProgress({ type: 'preparing-shift', pass: event.pass, semitoneShift: this.currentShift });
      }
      const startSec = this.nextPassStartSec ?? undefined;
      this.nextPassStartSec = null;
      this.playPass(run, scheduler, event.pass, startSec);
    }
    if (event.type === 'complete') {
      this.endRun();
    }
  }

  /** The scheduler's paused event, reported under the cause of the pause. */
  private pausedEvent(): PracticeProgressEvent {
    if (this.pauseCause === 'interruption') {
      return { type: 'playback-interrupted' };
    }
    if (this.pauseCause === 'background') {
      return { type: 'playback-backgrounded' };
    }
    return { type: 'paused' };
  }

  private playPass(run: number, scheduler: PracticeScheduler, pass: number, startSec?: number): void {
    this.passId += 1;
    const passId = this.passId;
    const current = () => run === this.runId && passId === this.passId;
    void this.audio
      .play({
        segment: this.passSegment,
        startSec,
        semitoneShift: this.currentShift,
        tempoRate: this.currentTempo,
        // The audio engine names the same pre-render rate playbackRate.
        playbackRate: this.currentTempo,
        onEnded: () => {
          if (current()) {
            scheduler.completePass();
          }
        }
      })
      .then(
        (result) => {
          if (current()) {
            this.reportStarted(run, pass, result);
          }
        },
        (error: unknown) => {
          if (current()) {
            this.reportFailure(run, error);
          }
        }
      );
  }

  private reportStarted(run: number, pass: number, result: PlaybackStartResult | void): void {
    if (run !== this.runId || result === 'cancelled' || this.paused) {
      return;
    }
    this.onProgress({ type: 'playback-started', pass });
  }

  /** Handles a start or resume failure of the current run exactly once; ending the run invalidates later results. */
  private reportFailure(run: number, error: unknown): void {
    if (run !== this.runId) {
      return;
    }
    const reason: PlaybackFailureReason = isLocalAudioPlaybackFailure(error) ? error.reason : 'unknown';
    this.endRun();
    this.audio.stop();
    if (reason === 'render-failed') {
      // B8: a failed render demotes playback to the original key and tempo; the song keeps the key and tempo it stores.
      this.currentShift = 0;
      this.queuedShift = null;
      this.currentTempo = 1;
      this.queuedTempo = null;
    }
    this.onProgress({ type: 'playback-failed', reason });
    this.onError(reason);
  }

  private endRun(): void {
    this.runId += 1;
    this.scheduler?.stop();
    this.scheduler = null;
    this.passSegment = null;
    this.playing = false;
    this.paused = false;
  }

  changeSemitone(requestedShift: number): void {
    const next = queueSemitoneChange({
      currentShift: this.currentShift,
      requestedShift,
      isPlaying: this.playing
    });
    this.currentShift = next.currentShift;
    this.queuedShift = next.queuedShift;
  }

  changeTempo(requestedRate: number): void {
    const next = queueTempoChange({
      currentRate: this.currentTempo,
      requestedRate,
      isPlaying: this.playing
    });
    this.currentTempo = next.currentRate;
    this.queuedTempo = next.queuedRate;
  }

  updateRepeatSettings(settings: Pick<PracticeTemplate, 'loopCount' | 'restSeconds'>): void {
    if (!this.template) {
      return;
    }
    this.template = { ...this.template, ...settings };
    this.scheduler?.updateSettings(settings);
  }

  /**
   * A range moved without playing there (a take being recorded, a save that failed and reverted) governs the next pass
   * boundary and every later pass; a pass already playing or paused keeps its range (Practice range fine-tune 3).
   */
  updateSegment(segment: Segment | null): void {
    if (!this.template) {
      return;
    }
    this.template = { ...this.template, segment };
  }

  /**
   * A range the student moved plays right there (owner decision 2026-11-28): see rangeMoveStartSec for the point,
   * measured from the range the session holds, which is the range shown (a temporary range hanging included). With the
   * record mode on the pass plays from A, because it is recorded as a take of the section. A pass playing or paused plays
   * again from the point with the same number, a rest ends and its pass plays, and a stopped session starts pass 1 of a
   * new run. The passes after it play from A. Returns whether it played; a range equal to the held one plays nothing.
   */
  async moveRange(segment: Segment | null): Promise<boolean> {
    if (!this.template) {
      return false;
    }
    const moveStartSec = rangeMoveStartSec(this.template.segment, segment);
    this.template = { ...this.template, segment };
    if (moveStartSec === null) {
      return false;
    }
    this.nextPassStartSec = this.resumeRestartsPass() ? (segment?.startSec ?? 0) : moveStartSec;
    if (!this.playing) {
      await this.start();
      return true;
    }
    const scheduler = this.scheduler;
    this.audio.stop();
    this.paused = false;
    const played = scheduler !== null && (scheduler.isResting ? scheduler.endRest() : scheduler.restartPass());
    this.nextPassStartSec = null;
    return played;
  }

  /**
   * With the record mode on, a resume plays a pass paused in its middle again from A (redesign §6 "R3-1 개정: 녹음
   * 모드"); the predicate says whether the mode is on now. A rest that was paused goes on either way.
   */
  setResumeRestartsPass(predicate: () => boolean): void {
    this.resumeRestartsPass = predicate;
  }

  /**
   * Plays the pass that plays, or is paused in its middle, again from the start of its range with the same number
   * (redesign §6 "R3-1 개정: 녹음 모드"): the pass is stopped, and a key or tempo that waited for the next pass is
   * played. The end and the start report of the pass it replaced are ignored. Nothing happens during a rest or without
   * a run. Returns whether it played the pass again.
   */
  restartPass(): boolean {
    if (!this.playing || !this.scheduler || this.scheduler.isResting) {
      return false;
    }
    this.audio.stop();
    this.paused = false;
    return this.scheduler.restartPass();
  }

  async pause(): Promise<void> {
    if (!this.playing || this.paused) {
      return;
    }
    this.paused = true;
    this.scheduler?.pause();
    await this.audio.pause?.();
  }

  /**
   * Going to the background pauses a playing, starting, or resting run like
   * Pause and reports playback-backgrounded instead of paused; a start or
   * resume still pending never becomes audible. Idle and paused sessions
   * ignore it.
   */
  async pauseForBackground(): Promise<void> {
    if (!this.playing || this.paused) {
      return;
    }
    this.pauseScheduler('background');
    await this.audio.pause?.();
  }

  /**
   * A system interruption pauses a playing, starting, or resting run (the
   * engine has already silenced itself) and reports playback-interrupted
   * instead of paused. Idle and paused sessions ignore it.
   */
  private interrupt(): void {
    if (!this.playing || this.paused) {
      return;
    }
    this.pauseScheduler('interruption');
  }

  private pauseScheduler(cause: 'interruption' | 'background'): void {
    this.paused = true;
    this.pauseCause = cause;
    try {
      this.scheduler?.pause();
    } finally {
      this.pauseCause = 'student';
    }
  }

  async resume(): Promise<void> {
    if (!this.playing || !this.paused) {
      return;
    }
    const run = this.runId;
    const resting = this.scheduler?.isResting ?? false;
    if (!resting && this.resumeRestartsPass()) {
      this.restartPass();
      return;
    }
    this.paused = false;
    if (resting) {
      if (this.restNextPass !== null) {
        this.onProgress({ type: 'rest-resumed', nextPass: this.restNextPass });
      }
      this.scheduler?.resume();
      return;
    }
    this.scheduler?.resume();
    try {
      const result = await this.audio.resume?.();
      this.reportStarted(run, this.currentPass, result);
    } catch (error: unknown) {
      this.reportFailure(run, error);
    }
  }

  /**
   * Ends the run. A key or tempo waiting for the next pass becomes the current
   * one, as a change made while stopped does, so a replay starts with it
   * (redesign §5-1 S4a); opening a template again starts from its saved values.
   */
  stop(): void {
    this.endRun();
    if (this.queuedShift !== null) {
      this.currentShift = this.queuedShift;
      this.queuedShift = null;
    }
    if (this.queuedTempo !== null) {
      this.currentTempo = this.queuedTempo;
      this.queuedTempo = null;
    }
    this.audio.stop();
  }
}
