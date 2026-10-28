import { isRangeLongEnough } from '../domain/models';
import type { ReferencePitchEvent } from '../practice/reference-pitch';

export interface AnalysisAudioBuffer {
  sampleRate: number;
  length: number;
  numberOfChannels: number;
  getChannelData(channel: number): Float32Array;
}

export interface ReferenceAnalysisProgress {
  completedFrames: number;
  totalFrames: number;
  ratio: number;
}

export interface ReferenceAnalysisOptions {
  startSec?: number;
  endSec?: number;
  cadenceSec?: number;
  yieldEveryFrames?: number;
  onProgress?: (progress: ReferenceAnalysisProgress) => void;
  yieldToEventLoop?: () => Promise<void>;
  signal?: AbortSignal;
}

const ANALYSIS_SAMPLE_RATE = 4_000;
const FRAME_SIZE = 384;
const MIN_FREQUENCY_HZ = 85;
const MAX_FREQUENCY_HZ = 650;
const MIN_RMS = 0.008;
const MIN_PERIODICITY = 0.58;
const MIN_MIDI = 24;
const MAX_MIDI = 108;

/**
 * Returns an on-device dominant-pitch estimate. This does not isolate vocals:
 * the strongest periodic accompaniment component can be selected in a dense mix.
 */
export async function analyzeLocalReferencePitches(
  source: AnalysisAudioBuffer,
  options: ReferenceAnalysisOptions = {}
): Promise<ReferencePitchEvent[]> {
  if (!isUsableSource(source)) {
    throw new Error('분석할 수 있는 원곡 파일을 먼저 불러와야 합니다.');
  }
  throwIfAborted(options.signal);

  const cadenceSec = clamp(options.cadenceSec ?? 0.15, 0.08, 0.5);
  const yieldEveryFrames = Math.min(8, Math.max(1, Math.floor(options.yieldEveryFrames ?? 8)));
  const durationSec = source.length / source.sampleRate;
  const halfFrameSec = FRAME_SIZE / ANALYSIS_SAMPLE_RATE / 2;
  const scope = resolveAnalysisScope(durationSec, halfFrameSec, cadenceSec, options);
  const channelViews = Array.from(
    { length: source.numberOfChannels },
    (_, channel) => source.getChannelData(channel)
  );
  const events: ReferencePitchEvent[] = [];

  for (let frameIndex = 0; frameIndex < scope.totalFrames; frameIndex += 1) {
    throwIfAborted(options.signal);
    const timeSec = scope.firstCenterSec + frameIndex * scope.frameCadenceSec;
    const estimate = estimateFrameMidi(source, channelViews, timeSec);
    events.push({
      timeSec: Number(timeSec.toFixed(6)),
      midi: estimate?.midi ?? null,
      origin: 'analysis',
      ...(estimate ? { confidence: Number(estimate.confidence.toFixed(3)) } : {})
    });
    const completedFrames = frameIndex + 1;
    const completedBatch = completedFrames % yieldEveryFrames === 0;
    const completedAnalysis = completedFrames === scope.totalFrames;
    if (completedBatch || completedAnalysis) {
      options.onProgress?.({
        completedFrames,
        totalFrames: scope.totalFrames,
        ratio: completedFrames / scope.totalFrames
      });
    }
    if (!completedAnalysis && completedBatch) {
      await (options.yieldToEventLoop?.() ?? yieldToEventLoop());
      throwIfAborted(options.signal);
    }
  }

  return events;
}

function estimateFrameMidi(
  source: AnalysisAudioBuffer,
  channelViews: readonly Float32Array[],
  centerTimeSec: number
): { midi: number; confidence: number } | null {
  const frame = new Float32Array(FRAME_SIZE);
  const centerSample = Math.round(centerTimeSec * ANALYSIS_SAMPLE_RATE);
  const startSample = centerSample - Math.floor(FRAME_SIZE / 2);
  let mean = 0;
  for (let index = 0; index < FRAME_SIZE; index += 1) {
    const sample = mixedResampledSample(source, channelViews, startSample + index);
    frame[index] = sample;
    mean += sample;
  }
  mean /= FRAME_SIZE;

  let energy = 0;
  for (let index = 0; index < FRAME_SIZE; index += 1) {
    frame[index] -= mean;
    energy += frame[index] * frame[index];
  }
  if (Math.sqrt(energy / FRAME_SIZE) < MIN_RMS) {
    return null;
  }

  const minLag = Math.ceil(ANALYSIS_SAMPLE_RATE / MAX_FREQUENCY_HZ);
  const maxLag = Math.floor(ANALYSIS_SAMPLE_RATE / MIN_FREQUENCY_HZ);
  const candidates: Array<{ lag: number; score: number }> = [];
  let bestScore = -1;
  for (let lag = minLag; lag <= maxLag; lag += 1) {
    let correlation = 0;
    let leftEnergy = 0;
    let rightEnergy = 0;
    for (let index = 0; index < FRAME_SIZE - lag; index += 4) {
      const left = frame[index];
      const right = frame[index + lag];
      correlation += left * right;
      leftEnergy += left * left;
      rightEnergy += right * right;
    }
    const score = leftEnergy > 0 && rightEnergy > 0 ? correlation / Math.sqrt(leftEnergy * rightEnergy) : 0;
    candidates.push({ lag, score });
    bestScore = Math.max(bestScore, score);
  }
  if (bestScore < MIN_PERIODICITY) {
    return null;
  }

  const chosen = candidates.find((candidate) => candidate.score >= Math.max(MIN_PERIODICITY, bestScore - 0.03));
  if (!chosen) {
    return null;
  }
  const frequencyHz = ANALYSIS_SAMPLE_RATE / chosen.lag;
  const midi = Math.round(69 + 12 * Math.log2(frequencyHz / 440));
  if (!Number.isInteger(midi) || midi < MIN_MIDI || midi > MAX_MIDI) {
    return null;
  }
  return { midi, confidence: chosen.score };
}

function mixedResampledSample(
  source: AnalysisAudioBuffer,
  channelViews: readonly Float32Array[],
  targetSample: number
): number {
  if (targetSample < 0) {
    return 0;
  }
  const sourceSample = Math.round((targetSample * source.sampleRate) / ANALYSIS_SAMPLE_RATE);
  if (sourceSample < 0 || sourceSample >= source.length) {
    return 0;
  }
  let sample = 0;
  for (const channelView of channelViews) {
    sample += channelView[sourceSample] ?? 0;
  }
  return sample / channelViews.length;
}

function isUsableSource(source: AnalysisAudioBuffer): boolean {
  return Number.isFinite(source.sampleRate) && source.sampleRate > 0 && Number.isInteger(source.length) && source.length > 0 && source.numberOfChannels > 0;
}

function resolveAnalysisScope(
  durationSec: number,
  halfFrameSec: number,
  cadenceSec: number,
  options: Pick<ReferenceAnalysisOptions, 'startSec' | 'endSec'>
): { firstCenterSec: number; frameCadenceSec: number; totalFrames: number } {
  const hasStart = options.startSec !== undefined;
  const hasEnd = options.endSec !== undefined;
  if (hasStart !== hasEnd) {
    throw invalidAnalysisRange();
  }

  if (!hasStart && !hasEnd) {
    return {
      firstCenterSec: Math.min(durationSec, halfFrameSec),
      frameCadenceSec: cadenceSec,
      totalFrames: Math.max(1, Math.floor(Math.max(0, durationSec - halfFrameSec) / cadenceSec) + 1)
    };
  }

  const startSec = options.startSec as number;
  const endSec = options.endSec as number;
  if (
    !Number.isFinite(startSec)
    || !Number.isFinite(endSec)
    || startSec < 0
    || endSec > durationSec
    || endSec <= startSec
    || !isRangeLongEnough(startSec, endSec)
  ) {
    throw invalidAnalysisRange();
  }

  const halfFrameSamples = FRAME_SIZE / 2;
  const firstFrameSample = Math.ceil(startSec * ANALYSIS_SAMPLE_RATE);
  const lastFrameSample = Math.ceil(endSec * ANALYSIS_SAMPLE_RATE) - FRAME_SIZE;
  const cadenceSamples = Math.max(1, Math.round(cadenceSec * ANALYSIS_SAMPLE_RATE));
  return {
    firstCenterSec: (firstFrameSample + halfFrameSamples) / ANALYSIS_SAMPLE_RATE,
    frameCadenceSec: cadenceSamples / ANALYSIS_SAMPLE_RATE,
    totalFrames: Math.max(1, Math.floor((lastFrameSample - firstFrameSample) / cadenceSamples) + 1)
  };
}

function invalidAnalysisRange(): Error {
  return new Error('분석 구간은 원곡 안에서 0.5초 이상으로 지정해야 합니다.');
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => globalThis.setTimeout(resolve, 0));
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (!signal?.aborted) {
    return;
  }
  throw signal.reason ?? new DOMException('Analysis aborted.', 'AbortError');
}
