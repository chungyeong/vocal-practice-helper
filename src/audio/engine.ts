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

export type LocalAudioPlaybackFailureReason = PitchShiftFailureReason | 'source-not-loaded';

export class LocalAudioPlaybackError extends Error {
  constructor(
    readonly reason: LocalAudioPlaybackFailureReason,
    cause?: unknown
  ) {
    super(reason, cause === undefined ? undefined : { cause });
    this.name = 'LocalAudioPlaybackError';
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
    || reason === 'source-not-loaded';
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

  async load(sourceBlob: Blob): Promise<number> {
    this.stop();
    const context = this.getContext();
    const encoded = await sourceBlob.arrayBuffer();
    this.decodedSource = await context.decodeAudioData(encoded);
    this.preflightCapability = null;
    this.preparedShift.clear();
    return this.decodedSource.duration;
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
    const capability = await verifyPitchShiftPreflight(
      this.pitchShiftEnvironment(),
      () => this.runPitchShiftTrial()
    );
    this.preflightCapability = capability;
    return capability;
  }

  async play(request: PlayRequest): Promise<void> {
    if (!this.decodedSource) {
      throw new LocalAudioPlaybackError('source-not-loaded');
    }
    this.stop();
    const intent = this.playbackIntents.begin();
    const context = this.getContext();
    await context.resume();

    const segment = resolvePlaybackSegment(request.segment, this.decodedSource.duration);
    this.pendingPlayback = { request, segment, offsetSec: 0 };
    await this.startPlayback(request, segment, 0, intent);
  }

  async pause(): Promise<void> {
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

  async resume(): Promise<void> {
    const paused = this.pausedPlayback;
    if (!paused) {
      return;
    }
    const context = this.getContext();
    await context.resume();
    this.pausedPlayback = null;
    const intent = this.playbackIntents.begin();
    this.pendingPlayback = paused;
    await this.startPlayback(paused.request, paused.segment, paused.offsetSec, intent);
  }

  private async startPlayback(request: PlayRequest, segment: PlaybackSegment, offsetSec: number, intent: number): Promise<void> {
    const context = this.getContext();
    const remainingDurationSec = segment.durationSec - offsetSec;
    if (remainingDurationSec <= 0) {
      request.onEnded();
      return;
    }
    const source = context.createBufferSource();
    const playbackRate = request.playbackRate ?? 1;
    let sourceOffsetSec = segment.startSec + offsetSec;
    let sourceDurationSec = remainingDurationSec;

    if (request.semitoneShift !== 0 || playbackRate !== 1) {
      const rendered = await this.prepareShiftedSegment(segment, request.semitoneShift, playbackRate);
      if (!this.playbackIntents.isCurrent(intent)) {
        return;
      }
      source.buffer = rendered;
      // The rendered buffer runs 1/rate times longer than the source segment,
      // so offsets and durations map into render-buffer time.
      sourceOffsetSec = offsetSec / playbackRate;
      sourceDurationSec = Math.min(remainingDurationSec / playbackRate, Math.max(0, rendered.duration - sourceOffsetSec));
    } else {
      source.buffer = this.decodedSource;
    }
    if (!this.playbackIntents.isCurrent(intent)) {
      return;
    }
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
    void this.context?.close();
    this.context = null;
    this.decodedSource = null;
    this.preflightCapability = null;
    this.preparedShift.clear();
  }

  private async prepareShiftedSegment(segment: PlaybackSegment, semitoneShift: number, playbackRate = 1): Promise<AudioBuffer> {
    const cached = this.preparedShift.get(semitoneShift, segment, playbackRate);
    if (cached) {
      return cached;
    }
    const capability = this.preflightCapability ?? await this.preflightPitchShift();
    if (!capability.enabled) {
      throw new LocalAudioPlaybackError(capability.reason ?? 'render-failed');
    }
    const context = this.getContext();
    const input = this.createSegmentBuffer(context, segment);
    try {
      const [{ processOffline }, { default: processorUrl }] = await Promise.all([
        import('@soundtouchjs/audio-worklet'),
        import('@soundtouchjs/audio-worklet/processor?url')
      ]);
      const rendered = await withTimeout(
        processOffline({
          input,
          processorUrl,
          pitchSemitones: semitoneShift,
          playbackRate,
          stretchParameters: { overlapMs: 12, quickSeek: false }
        }),
        PITCH_SHIFT_RENDER_TIMEOUT_MS,
        'key-shift-render-timeout'
      );
      if (!isUsableShiftRender(rendered, input.duration, playbackRate)) {
        throw new Error('key-shift-render-invalid');
      }
      this.preparedShift.set(semitoneShift, segment, rendered, playbackRate);
      return rendered;
    } catch (error: unknown) {
      const reason = 'render-failed';
      this.preflightCapability = {
        enabled: false,
        reason,
        standardPlaybackEnabled: true
      };
      throw new LocalAudioPlaybackError(reason, error);
    }
  }

  private createSegmentBuffer(context: AudioContext, segment: PlaybackSegment): AudioBuffer {
    if (!this.decodedSource) {
      throw new Error('먼저 원곡 파일을 불러와야 합니다.');
    }
    const source = this.decodedSource;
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

  private async runPitchShiftTrial(): Promise<void> {
    if (!this.decodedSource) {
      throw new Error('원곡을 불러온 뒤 키 조절을 검증할 수 있습니다.');
    }
    const context = this.getContext();
    const source = this.createPitchShiftTrialBuffer(context, this.decodedSource);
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
    return this.context;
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
