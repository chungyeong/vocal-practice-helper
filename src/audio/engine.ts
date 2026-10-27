import type { Segment } from '../domain/models';
import {
  assessPitchShiftCapability,
  verifyPitchShiftPreflight,
  type PitchShiftCapability,
  type PitchShiftFailureReason
} from './pitch-shift';
import { analyzeLocalReferencePitches, type ReferenceAnalysisOptions } from './reference-analysis';
import type { ReferencePitchEvent } from '../practice/reference-pitch';

const PITCH_SHIFT_TRIAL_SECONDS = 15;
const PITCH_SHIFT_TRIAL_TIMEOUT_MS = 15_000;
const PITCH_SHIFT_RENDER_TIMEOUT_MS = 45_000;
const CONTEXT_RESUME_TIMEOUT_MS = 3_000;

export interface PlaybackSegment {
  startSec: number;
  durationSec: number;
}

export interface WaveformSource {
  numberOfChannels: number;
  length: number;
  getChannelData(channel: number): Float32Array;
}

export interface ShiftRenderSource extends WaveformSource {
  duration: number;
}

export type LocalAudioPlaybackFailureReason = PitchShiftFailureReason | 'source-not-loaded' | 'audio-unavailable';

/**
 * Outcome of a start or resume request. `cancelled` means no audio was started
 * for that request: a later command superseded it, or nothing remained to play.
 */
export type PlaybackStartResult = 'started' | 'cancelled';

export class LocalAudioPlaybackError extends Error {
  constructor(
    readonly reason: LocalAudioPlaybackFailureReason,
    cause?: unknown
  ) {
    super(reason, cause === undefined ? undefined : { cause });
    this.name = 'LocalAudioPlaybackError';
  }
}

export class SupersededSourceLoadError extends Error {
  readonly reason = 'superseded';

  constructor() {
    super('superseded');
    this.name = 'SupersededSourceLoadError';
  }
}

export function isLocalAudioPlaybackFailure(error: unknown): error is { reason: LocalAudioPlaybackFailureReason } {
  if (!error || typeof error !== 'object' || !('reason' in error)) {
    return false;
  }
  const reason = error.reason;
  return reason === 'audio-worklet-unavailable'
    || reason === 'insufficient-memory'
    || reason === 'preflight-failed'
    || reason === 'render-failed'
    || reason === 'source-not-loaded'
    || reason === 'audio-unavailable';
}

export class PreparedShiftCache<T> {
  private entry: { semitoneShift: number; playbackRate: number; segment: PlaybackSegment; value: T } | null = null;

  get(semitoneShift: number, segment: PlaybackSegment, playbackRate = 1): T | null {
    if (
      !this.entry
      || this.entry.semitoneShift !== semitoneShift
      || this.entry.playbackRate !== playbackRate
      || !samePlaybackSegment(this.entry.segment, segment)
    ) {
      return null;
    }
    return this.entry.value;
  }

  set(semitoneShift: number, segment: PlaybackSegment, value: T, playbackRate = 1): void {
    this.entry = { semitoneShift, playbackRate, segment: { ...segment }, value };
  }

  clear(): void {
    this.entry = null;
  }
}

export class PlaybackIntentGate {
  private generation = 0;

  begin(): number {
    this.generation += 1;
    return this.generation;
  }

  cancel(): void {
    this.generation += 1;
  }

  isCurrent(generation: number): boolean {
    return generation === this.generation;
  }
}

export interface PlayRequest {
  segment: Segment | null;
  semitoneShift: number;
  playbackRate?: number;
  onEnded: () => void;
}

interface ActivePlayback {
  source: AudioBufferSourceNode;
  request: PlayRequest;
  segment: PlaybackSegment;
  offsetSec: number;
  startedAtSec: number;
  playbackRate: number;
}

interface PausedPlayback {
  request: PlayRequest;
  segment: PlaybackSegment;
  offsetSec: number;
}

interface ShiftRenderRequest {
  sourceGeneration: number;
  segment: PlaybackSegment;
  semitoneShift: number;
  playbackRate: number;
}

export function resolvePlaybackSegment(segment: Segment | null, decodedDurationSec: number): PlaybackSegment {
  if (!segment) {
    return { startSec: 0, durationSec: decodedDurationSec };
  }
  if (segment.startSec < 0 || segment.endSec > decodedDurationSec || segment.endSec <= segment.startSec) {
    throw new Error('연습 구간이 원곡 길이를 벗어났습니다.');
  }
  return { startSec: segment.startSec, durationSec: segment.endSec - segment.startSec };
}

export function resolvePlaybackOffset(input: {
  offsetSec: number;
  startedAtSec: number;
  nowSec: number;
  durationSec: number;
  playbackRate?: number;
}): number {
  const rate = input.playbackRate ?? 1;
  const elapsedSourceSec = Math.max(0, input.nowSec - input.startedAtSec) * rate;
  return Math.max(0, Math.min(input.durationSec, input.offsetSec + elapsedSourceSec));
}

export function isUsableShiftRender(rendered: ShiftRenderSource, expectedSourceDurationSec: number, playbackRate = 1): boolean {
  if (!Number.isFinite(rendered.duration) || rendered.duration <= 0 || rendered.numberOfChannels < 1 || rendered.length < 1) {
    return false;
  }
  const expectedDurationSec = expectedSourceDurationSec / playbackRate;
  const toleranceSec = Math.max(0.15, expectedDurationSec * 0.02);
  if (Math.abs(rendered.duration - expectedDurationSec) > toleranceSec) {
    return false;
  }
  for (let channel = 0; channel < rendered.numberOfChannels; channel += 1) {
    const samples = rendered.getChannelData(channel);
    const stride = Math.max(1, Math.floor(samples.length / 1_024));
    for (let index = 0; index < samples.length; index += stride) {
      if (!Number.isFinite(samples[index])) {
        return false;
      }
    }
    if (!Number.isFinite(samples.at(-1) ?? Number.NaN)) {
      return false;
    }
  }
  return true;
}

export function createWaveformPeaks(source: WaveformSource, peakCount: number): number[] {
  if (!Number.isInteger(peakCount) || peakCount < 1) {
    throw new Error('파형 해상도는 1 이상이어야 합니다.');
  }
  if (source.numberOfChannels < 1 || source.length < 1) {
    return Array.from({ length: peakCount }, () => 0);
  }

  const bucketSize = source.length / peakCount;
  return Array.from({ length: peakCount }, (_, bucket) => {
    const start = Math.floor(bucket * bucketSize);
    const end = Math.max(start + 1, Math.floor((bucket + 1) * bucketSize));
    let peak = 0;
    for (let channel = 0; channel < source.numberOfChannels; channel += 1) {
      const samples = source.getChannelData(channel);
      for (let index = start; index < Math.min(end, samples.length); index += 1) {
        peak = Math.max(peak, Math.abs(samples[index] ?? 0));
      }
    }
    return Number(peak.toFixed(4));
  });
}

export class LocalAudioEngine {
  private context: AudioContext | null = null;
  private decodedSource: AudioBuffer | null = null;
  private activeSource: AudioBufferSourceNode | null = null;
  private activePlayback: ActivePlayback | null = null;
  private pausedPlayback: PausedPlayback | null = null;
  private pendingPlayback: PausedPlayback | null = null;
  private preflightCapability: PitchShiftCapability | null = null;
  private readonly preparedShift = new PreparedShiftCache<AudioBuffer>();
  private readonly playbackIntents = new PlaybackIntentGate();
  // Identity of the source the decoded buffer, preflight and render cache belong to.
  private sourceGeneration = 0;
  // The latest render request for the current source and, while it runs, its shared result.
  private currentRenderRequest: ShiftRenderRequest | null = null;
  private renderInFlight: Promise<AudioBuffer> | null = null;
  private readonly observedContextStates = new WeakMap<AudioContext, string>();
  private readonly interruptionListeners = new Set<() => void>();

  /**
   * Decodes a new source. A load superseded by a later load() rejects with
   * SupersededSourceLoadError and never replaces the decoded source.
   */
  async load(sourceBlob: Blob): Promise<number> {
    this.stop();
    this.resetSource();
    const generation = this.sourceGeneration;
    const context = this.getContext();
    const encoded = await sourceBlob.arrayBuffer();
    const decoded = await context.decodeAudioData(encoded);
    if (generation !== this.sourceGeneration) {
      throw new SupersededSourceLoadError();
    }
    this.decodedSource = decoded;
    return decoded.duration;
  }

  /** Stops playback and drops the decoded source; a load() still decoding is superseded. */
  unload(): void {
    this.stop();
    this.resetSource();
  }

  /** Registers a listener for a system suspension or interruption of the playback context. */
  onInterrupted(listener: () => void): void {
    this.interruptionListeners.add(listener);
  }

  get durationSec(): number | null {
    return this.decodedSource?.duration ?? null;
  }

  get playbackPositionSec(): number | null {
    const active = this.activePlayback;
    if (!active || !this.context) {
      return null;
    }
    return active.segment.startSec + resolvePlaybackOffset({
      offsetSec: active.offsetSec,
      startedAtSec: active.startedAtSec,
      nowSec: this.context.currentTime,
      durationSec: active.segment.durationSec,
      playbackRate: active.playbackRate
    });
  }

  getWaveformPeaks(peakCount = 96): number[] {
    if (!this.decodedSource) {
      throw new Error('먼저 원곡 파일을 불러와야 합니다.');
    }
    return createWaveformPeaks(this.decodedSource, peakCount);
  }

  analyzeReferencePitches(options?: ReferenceAnalysisOptions): Promise<ReferencePitchEvent[]> {
    if (!this.decodedSource) {
      throw new Error('먼저 원곡 파일을 불러와야 합니다.');
    }
    return analyzeLocalReferencePitches(this.decodedSource, options);
  }

  getPitchShiftCapability(): PitchShiftCapability {
    if (this.preflightCapability) {
      return this.preflightCapability;
    }
    const context = this.getContext();
    const navigatorWithMemory = navigator as Navigator & { deviceMemory?: number };
    return assessPitchShiftCapability({
      hasAudioWorklet: Boolean(context.audioWorklet),
      deviceMemoryGb: navigatorWithMemory.deviceMemory
    });
  }

  async preflightPitchShift(): Promise<PitchShiftCapability> {
    const generation = this.sourceGeneration;
    const source = this.decodedSource;
    const capability = await verifyPitchShiftPreflight(
      this.pitchShiftEnvironment(),
      () => this.runPitchShiftTrial(source)
    );
    if (generation === this.sourceGeneration) {
      this.preflightCapability = capability;
    }
    return capability;
  }

  async play(request: PlayRequest): Promise<PlaybackStartResult> {
    if (!this.decodedSource) {
      throw new LocalAudioPlaybackError('source-not-loaded');
    }
    this.stop();
    const segment = resolvePlaybackSegment(request.segment, this.decodedSource.duration);
    // The intent and pending playback exist before the first await so a Pause
    // or Stop issued while the context resumes always cancels this start.
    const intent = this.playbackIntents.begin();
    const pending = { request, segment, offsetSec: 0 };
    this.pendingPlayback = pending;
    return this.startWhenAudible(pending, intent);
  }

  async pause(): Promise<void> {
    this.pauseNow();
  }

  private pauseNow(): void {
    const active = this.activePlayback;
    if (!active) {
      if (this.pendingPlayback) {
        this.playbackIntents.cancel();
        this.pausedPlayback = this.pendingPlayback;
        this.pendingPlayback = null;
      }
      return;
    }
    const context = this.getContext();
    this.pausedPlayback = {
      request: active.request,
      segment: active.segment,
      offsetSec: resolvePlaybackOffset({
        offsetSec: active.offsetSec,
        startedAtSec: active.startedAtSec,
        nowSec: context.currentTime,
        durationSec: active.segment.durationSec,
        playbackRate: active.playbackRate
      })
    };
    this.playbackIntents.cancel();
    this.activePlayback = null;
    this.activeSource = null;
    active.source.stop();
    active.source.disconnect();
  }

  async resume(): Promise<PlaybackStartResult> {
    const paused = this.pausedPlayback;
    if (!paused) {
      return 'cancelled';
    }
    this.pausedPlayback = null;
    const intent = this.playbackIntents.begin();
    this.pendingPlayback = paused;
    return this.startWhenAudible(paused, intent);
  }

  private async startWhenAudible(pending: PausedPlayback, intent: number): Promise<PlaybackStartResult> {
    try {
      await this.resumeContext(this.getContext());
    } catch (error: unknown) {
      return this.failCurrentIntent(intent, error);
    }
    if (!this.playbackIntents.isCurrent(intent)) {
      return 'cancelled';
    }
    return this.startPlayback(pending.request, pending.segment, pending.offsetSec, intent);
  }

  private async resumeContext(context: AudioContext): Promise<void> {
    try {
      await withTimeout(context.resume(), CONTEXT_RESUME_TIMEOUT_MS, 'audio-context-resume-timeout');
    } catch (error: unknown) {
      throw new LocalAudioPlaybackError('audio-unavailable', error);
    }
    const state: string = context.state;
    if (state !== 'running') {
      throw new LocalAudioPlaybackError('audio-unavailable');
    }
  }

  /** A failure of a superseded intent is ignored; the current intent rethrows it. */
  private failCurrentIntent(intent: number, error: unknown): PlaybackStartResult {
    if (!this.playbackIntents.isCurrent(intent)) {
      return 'cancelled';
    }
    this.pendingPlayback = null;
    throw error;
  }

  private async startPlayback(request: PlayRequest, segment: PlaybackSegment, offsetSec: number, intent: number): Promise<PlaybackStartResult> {
    const context = this.getContext();
    const remainingDurationSec = segment.durationSec - offsetSec;
    if (remainingDurationSec <= 0) {
      this.pendingPlayback = null;
      request.onEnded();
      return 'cancelled';
    }
    const playbackRate = request.playbackRate ?? 1;
    let buffer = this.decodedSource;
    let sourceOffsetSec = segment.startSec + offsetSec;
    let sourceDurationSec = remainingDurationSec;

    if (request.semitoneShift !== 0 || playbackRate !== 1) {
      let rendered: AudioBuffer;
      try {
        rendered = await this.prepareShiftedSegment(segment, request.semitoneShift, playbackRate);
      } catch (error: unknown) {
        return this.failCurrentIntent(intent, error);
      }
      buffer = rendered;
      // The rendered buffer runs 1/rate times longer than the source segment,
      // so offsets and durations map into render-buffer time.
      sourceOffsetSec = offsetSec / playbackRate;
      sourceDurationSec = Math.min(remainingDurationSec / playbackRate, Math.max(0, rendered.duration - sourceOffsetSec));
    }
    if (!this.playbackIntents.isCurrent(intent)) {
      return 'cancelled';
    }
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);

    this.activeSource = source;
    this.activePlayback = { source, request, segment, offsetSec, startedAtSec: context.currentTime, playbackRate };
    this.pendingPlayback = null;

    source.addEventListener(
      'ended',
      () => {
        if (this.activePlayback?.source === source) {
          this.activeSource = null;
          this.activePlayback = null;
          request.onEnded();
        }
      },
      { once: true }
    );
    source.start(0, sourceOffsetSec, sourceDurationSec);
    return 'started';
  }

  stop(): void {
    this.playbackIntents.cancel();
    const source = this.activeSource;
    this.activeSource = null;
    this.activePlayback = null;
    this.pausedPlayback = null;
    this.pendingPlayback = null;
    if (!source) {
      return;
    }
    source.stop();
    source.disconnect();
  }

  dispose(): void {
    this.stop();
    const context = this.context;
    // Its 'closed' statechange is never handled as an interruption: handleContextStateChange
    // only reacts to a running → suspended or interrupted transition.
    this.context = null;
    void context?.close();
    this.resetSource();
  }

  private resetSource(): void {
    this.sourceGeneration += 1;
    this.decodedSource = null;
    this.preflightCapability = null;
    this.preparedShift.clear();
    this.currentRenderRequest = null;
    this.renderInFlight = null;
  }

  /**
   * Returns the cached render, the in-flight render of the same request, or a
   * new render. Concurrent callers of the same request share one promise. The
   * in-flight request always belongs to the current source: resetSource()
   * clears it whenever the source generation changes.
   */
  private prepareShiftedSegment(segment: PlaybackSegment, semitoneShift: number, playbackRate = 1): Promise<AudioBuffer> {
    const cached = this.preparedShift.get(semitoneShift, segment, playbackRate);
    if (cached) {
      return Promise.resolve(cached);
    }
    const current = this.currentRenderRequest;
    if (
      this.renderInFlight
      && current
      && current.semitoneShift === semitoneShift
      && current.playbackRate === playbackRate
      && samePlaybackSegment(current.segment, segment)
    ) {
      return this.renderInFlight;
    }
    const request: ShiftRenderRequest = { sourceGeneration: this.sourceGeneration, segment: { ...segment }, semitoneShift, playbackRate };
    this.currentRenderRequest = request;
    const promise = this.renderShiftedSegment(request);
    this.renderInFlight = promise;
    const settle = () => {
      if (this.renderInFlight === promise) {
        this.renderInFlight = null;
      }
    };
    promise.then(settle, settle);
    return promise;
  }

  /** Only the latest render request for the current source may fill the cache or disable shifting. */
  private isCurrentRender(request: ShiftRenderRequest): boolean {
    return this.currentRenderRequest === request && request.sourceGeneration === this.sourceGeneration;
  }

  private async renderShiftedSegment(request: ShiftRenderRequest): Promise<AudioBuffer> {
    const source = this.decodedSource;
    const capability = this.preflightCapability ?? await this.preflightPitchShift();
    if (!capability.enabled) {
      throw new LocalAudioPlaybackError(capability.reason ?? 'render-failed');
    }
    if (!source) {
      throw new LocalAudioPlaybackError('source-not-loaded');
    }
    if (!this.isCurrentRender(request)) {
      throw new Error('key-shift-render-superseded');
    }
    const context = this.getContext();
    const input = this.createSegmentBuffer(context, source, request.segment);
    let rendered: AudioBuffer;
    try {
      const [{ processOffline }, { default: processorUrl }] = await Promise.all([
        import('@soundtouchjs/audio-worklet'),
        import('@soundtouchjs/audio-worklet/processor?url')
      ]);
      rendered = await withTimeout(
        processOffline({
          input,
          processorUrl,
          pitchSemitones: request.semitoneShift,
          playbackRate: request.playbackRate,
          stretchParameters: { overlapMs: 12, quickSeek: false }
        }),
        PITCH_SHIFT_RENDER_TIMEOUT_MS,
        'key-shift-render-timeout'
      );
      if (!isUsableShiftRender(rendered, input.duration, request.playbackRate)) {
        throw new Error('key-shift-render-invalid');
      }
    } catch (error: unknown) {
      const reason = 'render-failed';
      if (this.isCurrentRender(request)) {
        this.preflightCapability = {
          enabled: false,
          reason,
          standardPlaybackEnabled: true
        };
      }
      throw new LocalAudioPlaybackError(reason, error);
    }
    if (!this.isCurrentRender(request)) {
      throw new Error('key-shift-render-superseded');
    }
    this.preparedShift.set(request.semitoneShift, request.segment, rendered, request.playbackRate);
    return rendered;
  }

  private createSegmentBuffer(context: AudioContext, source: AudioBuffer, segment: PlaybackSegment): AudioBuffer {
    const startFrame = Math.max(0, Math.floor(segment.startSec * source.sampleRate));
    const endFrame = Math.min(source.length, Math.ceil((segment.startSec + segment.durationSec) * source.sampleRate));
    const length = Math.max(1, endFrame - startFrame);
    const segmentBuffer = context.createBuffer(source.numberOfChannels, length, source.sampleRate);
    for (let channel = 0; channel < source.numberOfChannels; channel += 1) {
      segmentBuffer.getChannelData(channel).set(source.getChannelData(channel).subarray(startFrame, endFrame));
    }
    return segmentBuffer;
  }

  private pitchShiftEnvironment() {
    const context = this.getContext();
    const navigatorWithMemory = navigator as Navigator & { deviceMemory?: number };
    return {
      hasAudioWorklet: Boolean(context.audioWorklet),
      deviceMemoryGb: navigatorWithMemory.deviceMemory
    };
  }

  private async runPitchShiftTrial(decodedSource: AudioBuffer | null): Promise<void> {
    if (!decodedSource) {
      throw new Error('원곡을 불러온 뒤 키 조절을 검증할 수 있습니다.');
    }
    const context = this.getContext();
    const source = this.createPitchShiftTrialBuffer(context, decodedSource);
    const [{ processOffline }, { default: processorUrl }] = await Promise.all([
      import('@soundtouchjs/audio-worklet'),
      import('@soundtouchjs/audio-worklet/processor?url')
    ]);
    const startedAt = performance.now();
    // Worst-case trial: +12 semitones at rate 0.5 clears both key and tempo capability at once.
    await withTimeout(
      processOffline({ input: source, processorUrl, pitchSemitones: 12, playbackRate: 0.5 }),
      PITCH_SHIFT_TRIAL_TIMEOUT_MS,
      'key-shift-preflight-timeout'
    );
    if (performance.now() - startedAt > PITCH_SHIFT_TRIAL_TIMEOUT_MS) {
      throw new Error('key-shift-preflight-timeout');
    }
  }

  private createPitchShiftTrialBuffer(context: AudioContext, source: AudioBuffer): AudioBuffer {
    const frames = Math.round(source.sampleRate * PITCH_SHIFT_TRIAL_SECONDS);
    const trial = context.createBuffer(source.numberOfChannels, frames, source.sampleRate);
    for (let channel = 0; channel < source.numberOfChannels; channel += 1) {
      const target = trial.getChannelData(channel);
      target.set(source.getChannelData(channel).subarray(0, frames));
    }
    return trial;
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
   * The engine never suspends its own context, so a running → suspended or
   * interrupted transition is a system interruption: silence active and pending
   * playback (keeping its offset) and notify listeners.
   */
  private handleContextStateChange(context: AudioContext): void {
    const previous = this.observedContextStates.get(context);
    const next: string = context.state;
    this.observedContextStates.set(context, next);
    if (context !== this.context || previous !== 'running' || (next !== 'suspended' && next !== 'interrupted')) {
      return;
    }
    this.pauseNow();
    for (const listener of this.interruptionListeners) {
      listener();
    }
  }
}

function withTimeout<T>(operation: Promise<T>, timeoutMs: number, errorMessage: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(errorMessage)), timeoutMs);
    operation.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        window.clearTimeout(timer);
        reject(error);
      }
    );
  });
}

function samePlaybackSegment(left: PlaybackSegment, right: PlaybackSegment): boolean {
  return left.startSec === right.startSec && left.durationSec === right.durationSec;
}
