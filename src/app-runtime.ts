import {
  isLocalAudioPlaybackFailure,
  type LocalAudioEngine,
  type LocalAudioPlaybackFailureReason
} from './audio/engine';
import { validateLoopCount, validateRestSeconds, validateSegment, validateSemitoneShift, validateTempoRate, type Segment } from './domain/models';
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

interface PlaybackPort {
  play(request: { segment: PracticeTemplate['segment']; semitoneShift: number; tempoRate: number; onEnded: () => void }): Promise<void>;
  stop(): void;
  pause?(): Promise<void> | void;
  resume?(): Promise<void> | void;
}

export type PlaybackFailureReason = LocalAudioPlaybackFailureReason | 'unknown';

export type PracticeProgressEvent = SchedulerEvent
  | { type: 'preparing-shift'; pass: number; semitoneShift: number }
  | { type: 'playback-started'; pass: number }
  | { type: 'playback-failed'; reason: PlaybackFailureReason };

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

export interface PracticeTemplateUpdateInput {
  name: string;
  semitoneShift: number;
  tempoRate?: number;
  loopCount: number;
  restSeconds: number;
  segmentStartSec: number | null;
  segmentEndSec: number | null;
  referencePitches?: readonly ReferencePitchEvent[];
}

type StartPracticeSource = File | PracticeStartInput;
const MAX_SOURCE_BYTES = 50 * 1024 * 1024;
const MAX_SOURCE_DURATION_SEC = 10 * 60;

export async function inspectLocalSource(
  source: Blob,
  audio: Pick<LocalAudioEngine, 'load' | 'getWaveformPeaks'>
): Promise<{ durationSec: number; waveformPeaks: number[] }> {
  if (source.size > MAX_SOURCE_BYTES) {
    throw new Error('원곡 파일은 50MB 이하만 사용할 수 있습니다.');
  }
  const durationSec = await audio.load(source);
  if (durationSec > MAX_SOURCE_DURATION_SEC) {
    throw new Error('원곡 파일은 10분 이하만 사용할 수 있습니다.');
  }
  return { durationSec, waveformPeaks: audio.getWaveformPeaks() };
}

export function updatePracticeTemplate(
  template: PracticeTemplate,
  input: PracticeTemplateUpdateInput,
  updatedAt: number
): PracticeTemplate {
  const name = input.name.trim();
  if (!name) {
    throw new Error('템플릿 이름을 입력하세요.');
  }
  const referencePitches = input.referencePitches === undefined
    ? template.referencePitches
    : normalizeReferencePitchEvents(input.referencePitches, template.source.durationSec);
  return {
    ...template,
    name,
    semitoneShift: unwrap(validateSemitoneShift(input.semitoneShift)),
    ...(input.tempoRate === undefined ? {} : { tempoRate: unwrap(validateTempoRate(input.tempoRate)) }),
    loopCount: unwrap(validateLoopCount(input.loopCount)),
    restSeconds: unwrap(validateRestSeconds(input.restSeconds)),
    segment: validateSegmentSelection(input.segmentStartSec, input.segmentEndSec, template.source.durationSec),
    ...(referencePitches === undefined ? {} : { referencePitches }),
    updatedAt
  };
}

export function createStartPracticeHandler(dependencies: StartPracticeDependencies): (input: StartPracticeSource) => Promise<PracticeTemplate> {
  const now = dependencies.now ?? Date.now;
  const createId = dependencies.createId ?? crypto.randomUUID.bind(crypto);
  return async (input) => {
    const start = normalizeStartInput(input);
    const source = start.source;
    if (source.size > MAX_SOURCE_BYTES) {
      throw new Error('원곡 파일은 50MB 이하만 사용할 수 있습니다.');
    }
    const durationSec = await dependencies.audio.load(source);
    if (durationSec > MAX_SOURCE_DURATION_SEC) {
      throw new Error('원곡 파일은 10분 이하만 사용할 수 있습니다.');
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
    throw new Error('구간 시작과 끝 시간을 모두 입력하세요.');
  }
  return unwrap(
    validateSegment({
      startSec: startSec as number,
      endSec: endSec as number,
      sourceDurationSec
    })
  );
}

function unwrap<T>(result: { ok: true; value: T } | { ok: false; message: string }): T {
  if (!result.ok) {
    throw new Error(result.message);
  }
  return result.value;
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

  constructor(
    private readonly audio: PlaybackPort | LocalAudioEngine,
    private readonly onError: (reason: PlaybackFailureReason) => void = () => undefined,
    private readonly onProgress: (event: PracticeProgressEvent) => void = () => undefined
  ) {}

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
    this.playing = true;
    this.scheduler = new PracticeScheduler(
      { loopCount: this.template.loopCount, restSeconds: this.template.restSeconds },
      (event) => {
        if (event.type === 'play') {
          if (this.queuedShift !== null) {
            this.currentShift = this.queuedShift;
            this.queuedShift = null;
          }
          if (this.queuedTempo !== null) {
            this.currentTempo = this.queuedTempo;
            this.queuedTempo = null;
          }
        }
        this.onProgress(event);
        if (event.type === 'play') {
          if (this.currentShift !== 0 || this.currentTempo !== 1) {
            this.onProgress({ type: 'preparing-shift', pass: event.pass, semitoneShift: this.currentShift });
          }
          void this.audio
            .play({
              segment: this.template?.segment ?? null,
              semitoneShift: this.currentShift,
              tempoRate: this.currentTempo,
              // The audio engine names the same pre-render rate playbackRate.
              playbackRate: this.currentTempo,
              onEnded: () => this.scheduler?.completePass()
            })
            .then(() => this.onProgress({ type: 'playback-started', pass: event.pass }))
            .catch((error: unknown) => {
              const reason: PlaybackFailureReason = isLocalAudioPlaybackFailure(error) ? error.reason : 'unknown';
              this.scheduler?.stop();
              this.scheduler = null;
              this.playing = false;
              this.paused = false;
              if (reason === 'render-failed') {
                // B8: a failed render demotes playback to the original tempo.
                this.currentTempo = 1;
                this.queuedTempo = null;
              }
              this.onProgress({ type: 'playback-failed', reason });
              this.onError(reason);
            });
        }
        if (event.type === 'complete') {
          this.playing = false;
          this.scheduler = null;
        }
      }
    );
    this.scheduler.start();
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

  async pause(): Promise<void> {
    if (!this.playing || this.paused) {
      return;
    }
    this.scheduler?.pause();
    await this.audio.pause?.();
    this.paused = true;
  }

  async resume(): Promise<void> {
    if (!this.playing || !this.paused) {
      return;
    }
    const resting = this.scheduler?.isResting ?? false;
    this.paused = false;
    this.scheduler?.resume();
    if (!resting) {
      await this.audio.resume?.();
    }
  }

  stop(): void {
    this.scheduler?.stop();
    this.scheduler = null;
    this.playing = false;
    this.paused = false;
    this.queuedShift = null;
    this.queuedTempo = null;
    this.audio.stop();
  }
}
