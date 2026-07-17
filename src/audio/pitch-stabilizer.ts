import type { PitchEstimate } from './pitch';

const LARGE_JUMP_SEMITONES = 5;
const SEMITONE_COMPARISON_TOLERANCE = 0.05;
const CANDIDATE_TOLERANCE_SEMITONES = 1;

function semitoneDistance(leftHz: number, rightHz: number): number {
  return Math.abs(12 * Math.log2(rightHz / leftHz));
}

export class PitchStabilizer {
  private stable: PitchEstimate | null = null;
  private candidate: PitchEstimate | null = null;

  accept(estimate: PitchEstimate | null): PitchEstimate | null {
    if (!estimate) {
      this.candidate = null;
      return null;
    }
    if (
      !this.stable
      || semitoneDistance(this.stable.frequencyHz, estimate.frequencyHz)
        < LARGE_JUMP_SEMITONES - SEMITONE_COMPARISON_TOLERANCE
    ) {
      this.stable = estimate;
      this.candidate = null;
      return estimate;
    }
    if (
      this.candidate
      && semitoneDistance(this.candidate.frequencyHz, estimate.frequencyHz) <= CANDIDATE_TOLERANCE_SEMITONES
    ) {
      this.stable = estimate;
      this.candidate = null;
      return estimate;
    }
    this.candidate = estimate;
    return null;
  }

  reset(): void {
    this.stable = null;
    this.candidate = null;
  }
}
