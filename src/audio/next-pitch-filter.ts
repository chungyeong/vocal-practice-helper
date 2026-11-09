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
// The floor moves at a rate in time: NOISE_FLOOR_ALPHA per 512-sample hop at 48 kHz, scaled by
// the time since the previous candidate, so frames the detector queue drops slow neither its
// rise nor its decay. The first candidate counts as one hop, and a longer gap as at most four.
const NOISE_FLOOR_STEP_MS = 512 / 48;
const MAX_NOISE_FLOOR_STEP_MS = 4 * NOISE_FLOOR_STEP_MS;
// Frames whose 2,048-sample window straddles a pitch change start within three hops of the last
// frame before it, or four hops of the last delivered one when the detector queue drops every
// other frame. The bound sits half a hop past four of the longest hop (512 samples at 44.1 kHz),
// so it never falls on a frame boundary: 52.2 ms, short of five 48 kHz hops (53.3 ms).
const VOICE_TRANSITION_MS = 4.5 * (512 / 44.1);
// The window opens only after this many successive accepted candidates, and counts from the last
// of them, so noise that reads clear now and then cannot keep reopening it after the voice ends.
const CONFIRMED_VOICE_FRAMES = 3;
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
  private acceptedRunCount = 0;
  private confirmedVoiceEndMs = Number.NEGATIVE_INFINITY;
  private noiseFloorRms = INITIAL_NOISE_FLOOR_RMS;
  private lastCandidateMs: number | null = null;

  accept(candidate: RawPitchCandidate): FilteredPitchCandidate | null {
    const floorAlpha = this.noiseFloorAlpha(candidate.timestampMs);
    this.expireStaleHistory(candidate.timestampMs);
    if (!this.passesInputGates(candidate)) {
      // A clear in-range pitch too quiet for the gate means the voice has stopped, so a later
      // gated frame must confirm a new onset rather than continue it on its own.
      if (isClearInRangePitch(candidate)) {
        this.stable = null;
      }
      this.onsetRun = null;
      this.leapRun = null;
      this.acceptedRunCount = 0;
      this.learnNoiseFloor(candidate, floorAlpha);
      return null;
    }

    this.lastGatedCandidateMs = candidate.timestampMs;
    const output = this.acceptGated(candidate);
    this.acceptedRunCount = output ? this.acceptedRunCount + 1 : 0;
    if (this.acceptedRunCount >= CONFIRMED_VOICE_FRAMES) {
      this.confirmedVoiceEndMs = candidate.timestampMs;
    }
    return output;
  }

  reset(): void {
    this.stable = null;
    this.onsetRun = null;
    this.leapRun = null;
    this.lastGatedCandidateMs = Number.NEGATIVE_INFINITY;
    this.acceptedRunCount = 0;
    this.confirmedVoiceEndMs = Number.NEGATIVE_INFINITY;
    this.noiseFloorRms = INITIAL_NOISE_FLOOR_RMS;
    this.lastCandidateMs = null;
  }

  private acceptGated(candidate: RawPitchCandidate): FilteredPitchCandidate | null {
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

  private noiseFloorAlpha(timestampMs: number): number {
    const elapsedMs = this.lastCandidateMs === null ? NOISE_FLOOR_STEP_MS : timestampMs - this.lastCandidateMs;
    this.lastCandidateMs = timestampMs;
    const stepMs = Number.isFinite(elapsedMs)
      ? Math.min(Math.max(elapsedMs, 0), MAX_NOISE_FLOOR_STEP_MS)
      : NOISE_FLOOR_STEP_MS;
    return 1 - (1 - NOISE_FLOOR_ALPHA) ** (stepMs / NOISE_FLOOR_STEP_MS);
  }

  private passesInputGates(candidate: RawPitchCandidate): boolean {
    return isClearInRangePitch(candidate)
      && Number.isFinite(candidate.rms)
      && candidate.rms >= Math.max(ABSOLUTE_MIN_RMS, this.noiseFloorRms * NOISE_FLOOR_MULTIPLIER);
  }

  private learnNoiseFloor(candidate: RawPitchCandidate, alpha: number): void {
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
      this.noiseFloorRms += (INITIAL_NOISE_FLOOR_RMS - this.noiseFloorRms) * alpha;
      return;
    }
    if (candidate.clarity >= NEXT_PITCH_MIN_CLARITY || this.isVoiceTransition(candidate)) {
      return;
    }
    this.noiseFloorRms += (candidate.rms - this.noiseFloorRms) * alpha;
  }

  // Unclear frames right after a confirmed voice are that voice changing pitch (a leap's
  // transition frames mix both notes at the voice's own level), not a noise bed, so they must not
  // raise the floor above the voice and hold back the new note. Later unclear input is learned.
  private isVoiceTransition(candidate: RawPitchCandidate): boolean {
    return this.stable !== null
      && candidate.timestampMs - this.confirmedVoiceEndMs < VOICE_TRANSITION_MS;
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
