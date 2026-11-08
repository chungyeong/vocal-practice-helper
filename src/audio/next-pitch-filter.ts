export interface RawPitchCandidate {
  timestampMs: number;
  frequencyHz: number;
  clarity: number;
  rms: number;
}

export interface FilteredPitchCandidate extends RawPitchCandidate {
  startsNewSegment: boolean;
}

interface CandidateRun {
  anchorFrequencyHz: number;
  latest: RawPitchCandidate;
  count: number;
}

export const NEXT_PITCH_MIN_HZ = 65.406_391;
export const NEXT_PITCH_MAX_HZ = 1_046.502_261;
export const NEXT_PITCH_MIN_CLARITY = 0.9;

const ABSOLUTE_MIN_RMS = 0.006;
const NOISE_FLOOR_MULTIPLIER = 2.5;
const NOISE_FLOOR_ALPHA = 0.2;
const INITIAL_NOISE_FLOOR_RMS = 0.002;
const AGREEMENT_CENTS = 50;
const CONFIRMED_JUMP_CENTS = 300;
const NEW_SEGMENT_CENTS = 500;
const JUMP_BOUNDARY_EPSILON_CENTS = 1e-6;
const STALE_AFTER_MS = 400;

export class NextPitchSequenceFilter {
  private stable: RawPitchCandidate | null = null;
  private onsetRun: CandidateRun | null = null;
  private leapRun: CandidateRun | null = null;
  private lastGatedCandidateMs = Number.NEGATIVE_INFINITY;
  private noiseFloorRms = INITIAL_NOISE_FLOOR_RMS;

  accept(candidate: RawPitchCandidate): FilteredPitchCandidate | null {
    this.expireStaleHistory(candidate.timestampMs);
    if (!this.passesInputGates(candidate)) {
      this.onsetRun = null;
      this.leapRun = null;
      this.learnNoiseFloor(candidate);
      return null;
    }

    this.lastGatedCandidateMs = candidate.timestampMs;
    if (!this.stable) {
      this.onsetRun = extendRun(this.onsetRun, candidate);
      if (this.onsetRun.count < 2) {
        return null;
      }
      this.stable = candidate;
      this.onsetRun = null;
      return { ...candidate, startsNewSegment: true };
    }

    if (
      centsDistance(this.stable.frequencyHz, candidate.frequencyHz)
        < CONFIRMED_JUMP_CENTS - JUMP_BOUNDARY_EPSILON_CENTS
    ) {
      this.stable = candidate;
      this.leapRun = null;
      return { ...candidate, startsNewSegment: false };
    }

    this.leapRun = extendRun(this.leapRun, candidate);
    if (this.leapRun.count < 3) {
      return null;
    }
    const startsNewSegment =
      centsDistance(this.stable.frequencyHz, candidate.frequencyHz)
        >= NEW_SEGMENT_CENTS - JUMP_BOUNDARY_EPSILON_CENTS;
    this.stable = candidate;
    this.leapRun = null;
    return { ...candidate, startsNewSegment };
  }

  reset(): void {
    this.stable = null;
    this.onsetRun = null;
    this.leapRun = null;
    this.lastGatedCandidateMs = Number.NEGATIVE_INFINITY;
    this.noiseFloorRms = INITIAL_NOISE_FLOOR_RMS;
  }

  private passesInputGates(candidate: RawPitchCandidate): boolean {
    return isClearInRangePitch(candidate)
      && Number.isFinite(candidate.rms)
      && candidate.rms >= Math.max(ABSOLUTE_MIN_RMS, this.noiseFloorRms * NOISE_FLOOR_MULTIPLIER);
  }

  private learnNoiseFloor(candidate: RawPitchCandidate): void {
    if (!Number.isFinite(candidate.rms) || candidate.rms < 0) {
      return;
    }
    // Silence, or a clear in-range pitch rejected only by the floor gate, is evidence that the
    // floor overestimates the noise (for example after a loud start transient). Letting it fall
    // keeps a steady clear voice from being locked out; sustained unclear noise raises it again.
    if (
      candidate.rms === 0
      || (isClearInRangePitch(candidate) && candidate.rms >= ABSOLUTE_MIN_RMS)
    ) {
      this.noiseFloorRms += (
        INITIAL_NOISE_FLOOR_RMS - this.noiseFloorRms
      ) * NOISE_FLOOR_ALPHA;
      return;
    }
    if (candidate.clarity >= NEXT_PITCH_MIN_CLARITY) {
      return;
    }
    this.noiseFloorRms += (candidate.rms - this.noiseFloorRms) * NOISE_FLOOR_ALPHA;
  }

  private expireStaleHistory(timestampMs: number): void {
    if (timestampMs - this.lastGatedCandidateMs < STALE_AFTER_MS) {
      return;
    }
    this.stable = null;
    this.onsetRun = null;
    this.leapRun = null;
  }
}

function isClearInRangePitch(candidate: RawPitchCandidate): boolean {
  return Number.isFinite(candidate.frequencyHz)
    && candidate.frequencyHz >= NEXT_PITCH_MIN_HZ
    && candidate.frequencyHz <= NEXT_PITCH_MAX_HZ
    && Number.isFinite(candidate.clarity)
    && candidate.clarity >= NEXT_PITCH_MIN_CLARITY;
}

function extendRun(run: CandidateRun | null, candidate: RawPitchCandidate): CandidateRun {
  if (run && centsDistance(run.anchorFrequencyHz, candidate.frequencyHz) <= AGREEMENT_CENTS) {
    return {
      anchorFrequencyHz: run.anchorFrequencyHz,
      latest: candidate,
      count: run.count + 1
    };
  }
  return {
    anchorFrequencyHz: candidate.frequencyHz,
    latest: candidate,
    count: 1
  };
}

function centsDistance(leftHz: number, rightHz: number): number {
  return Math.abs(1_200 * Math.log2(rightHz / leftHz));
}
