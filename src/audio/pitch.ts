import { frequencyToPitch } from '../domain/music';

/** `estimate` is an automatic-analysis reference note, `manual` a legacy manual one. */
export type PitchTargetKind = 'warmup' | 'estimate' | 'manual';

/** The note a frame is judged against (practice-reliability-and-ux.md, Target-note feedback 1). */
export interface PitchTarget {
  midi: number;
  kind: PitchTargetKind;
}

export interface DetectedPitch {
  timestampMs: number;
  frequencyHz: number;
  note: string;
  cents: number;
  confidence: number;
  voiced: boolean;
  inputLevel?: number;
  /** The frame's target; null when it has none. Frames stored before targets existed lack it. */
  target?: PitchTarget | null;
  /**
   * The frame's time in the song source, in seconds (the engine's time for a file, the player's for YouTube),
   * independent of key and tempo; null when unknown. Frames stored before takes lack it.
   */
  sourceTimeSec?: number | null;
}

export interface PitchEstimate {
  frequencyHz: number;
  confidence: number;
}

export const MIN_SIGNAL_RMS = 0.01;
const YIN_THRESHOLD = 0.15;

export function calculateRms(samples: Float32Array): number {
  let energy = 0;
  for (const sample of samples) {
    energy += sample * sample;
  }
  return Math.sqrt(energy / samples.length);
}

export function estimatePitchYin(samples: Float32Array, sampleRate: number): PitchEstimate | null {
  const halfLength = Math.floor(samples.length / 2);
  if (halfLength < 32) {
    return null;
  }

  if (calculateRms(samples) < MIN_SIGNAL_RMS) {
    return null;
  }

  const difference = new Float32Array(halfLength);
  const cumulativeMean = new Float32Array(halfLength);
  for (let lag = 1; lag < halfLength; lag += 1) {
    let total = 0;
    for (let index = 0; index < halfLength; index += 1) {
      const delta = samples[index] - samples[index + lag];
      total += delta * delta;
    }
    difference[lag] = total;
  }

  cumulativeMean[0] = 1;
  let cumulativeTotal = 0;
  for (let lag = 1; lag < halfLength; lag += 1) {
    cumulativeTotal += difference[lag];
    cumulativeMean[lag] = cumulativeTotal === 0 ? 1 : (difference[lag] * lag) / cumulativeTotal;
  }

  let period = -1;
  for (let lag = 2; lag < halfLength - 1; lag += 1) {
    if (cumulativeMean[lag] < YIN_THRESHOLD) {
      period = lag;
      while (period + 1 < halfLength && cumulativeMean[period + 1] < cumulativeMean[period]) {
        period += 1;
      }
      break;
    }
  }
  if (period < 0) {
    return null;
  }

  const left = cumulativeMean[period - 1];
  const center = cumulativeMean[period];
  const right = cumulativeMean[period + 1];
  const denominator = 2 * (2 * center - left - right);
  const offset = denominator === 0 ? 0 : (right - left) / denominator;
  const refinedPeriod = period + offset;
  return {
    frequencyHz: sampleRate / refinedPeriod,
    confidence: Math.max(0, Math.min(1, 1 - center))
  };
}

export function frequencyToDetectedPitch(
  frequencyHz: number,
  timestampMs: number,
  confidence: number,
  tuningOffsetCents = 0
): DetectedPitch {
  const pitch = frequencyToPitch(frequencyHz * 2 ** (tuningOffsetCents / 1_200));
  return {
    timestampMs,
    frequencyHz,
    note: pitch.note,
    cents: pitch.cents,
    confidence,
    voiced: confidence >= 0.8
  };
}

export function decimatePitchSamples(samples: readonly DetectedPitch[]): DetectedPitch[] {
  const persisted: DetectedPitch[] = [];
  let latestPersistedTimestamp = Number.NEGATIVE_INFINITY;
  for (const sample of samples) {
    if (sample.timestampMs - latestPersistedTimestamp >= 100) {
      persisted.push(sample);
      latestPersistedTimestamp = sample.timestampMs;
    }
  }
  return persisted;
}
