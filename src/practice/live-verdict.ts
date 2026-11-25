// redesign-2026-11.md §5-3 "R1-2 구현 기준": the Practice live verdict.
const SMOOTHING_WINDOW_MS = 200;
const STABLE_BAND_CENTS = 40;
const MIN_STABLE_MS = 250;
const CANDIDATE_WINDOW_MS = 500;
const HOLD_MS = 250;
const NO_CANDIDATE_CLEAR_MS = 250;
const MAX_FRAME_GAP_MS = 250;
const ON_CENTS = 20;
const SLIGHTLY_CENTS = 50;
const SEMITONE_CENTS = 150;
// Redesign §5-3 R1-2: a targeted frame whose 0.2 s average is within this many cents is 'on' on the Practice lane curve.
export const LIVE_CURVE_ON_CENTS = 30;
// Frame times are fractional performance.now() milliseconds: a length of exactly 200, 250 or 500 ms between two of
// them can come out a hair short or long, so the time boundaries take a difference this small as the boundary.
const TIME_TOLERANCE_MS = 1e-6;

export type LiveVerdictStep = 'on' | 'slightly' | 'semitone' | 'other';

/** The direction is null exactly when the step is 'on'; 'other' keeps its direction although its words do not. */
export interface LiveVerdict {
  step: LiveVerdictStep;
  direction: 'high' | 'low' | null;
}

export interface LiveVerdictFrame {
  timeMs: number;
  voiced: boolean;
  /** Unfolded cents from the target (§9.5); null when the sung note cannot be read. */
  deviationCents: number | null;
  /** Identifies the target (its kind and MIDI note); null without one. */
  targetKey: string | null;
}

export interface LiveVerdictState {
  /** The verdict to show after this frame. */
  verdict: LiveVerdict | null;
  /** This frame's 0.2 s average deviation; null for a frame without one or one left out of the verdict. */
  smoothedCents: number | null;
}

export interface LiveVerdictTracker {
  /** Takes the next Practice live frame and returns the verdict to show and the frame's smoothed deviation. */
  push(frame: LiveVerdictFrame): LiveVerdictState;
  /** Starts over, when the pitch monitor starts again or Practice stops. */
  reset(): void;
}

interface TimedCents {
  timeMs: number;
  cents: number;
}

interface StableSegment {
  targetKey: string;
  startMs: number;
  /** Every smoothed deviation of the segment in ascending order, for its median. */
  sorted: number[];
  /** The smoothed deviations of the segment's last 0.5 s in time order, for the candidate. */
  recent: TimedCents[];
}

/**
 * Follows the Practice live frames for the verdict: a frame's deviation is averaged over the same-target voiced
 * frames of the last 0.2 s; a stable segment keeps those averages within 40 cents of its median; once a segment
 * lasts 0.25 s the median of its last 0.5 s is the candidate. The first candidate shows at once, a different one
 * after it held 0.25 s, and the verdict clears on an unvoiced, untargeted or unreadable frame, a gap over 250 ms,
 * a target change, a reset, or 0.25 s without a candidate.
 */
export function createLiveVerdictTracker(): LiveVerdictTracker {
  let lastTimeMs: number | null = null;
  let averaged: (TimedCents & { targetKey: string })[] = [];
  let segment: StableSegment | null = null;
  let display = emptyDisplay();
  const clear = () => {
    segment = null;
    display = emptyDisplay();
  };
  return {
    push: (frame) => {
      if (!Number.isFinite(frame.timeMs) || (lastTimeMs !== null && frame.timeMs <= lastTimeMs)) {
        return { verdict: display.shown, smoothedCents: null };
      }
      const gapMs = lastTimeMs === null ? 0 : frame.timeMs - lastTimeMs;
      lastTimeMs = frame.timeMs;
      const { targetKey, deviationCents } = frame;
      if (!frame.voiced || targetKey === null || deviationCents === null) {
        clear();
        return { verdict: null, smoothedCents: null };
      }
      // A break is handled before the frame's own candidate (time and boundary rules).
      if (gapMs > MAX_FRAME_GAP_MS + TIME_TOLERANCE_MS || (segment !== null && segment.targetKey !== targetKey)) {
        clear();
      }
      averaged = averaged.filter((entry) => frame.timeMs - entry.timeMs <= SMOOTHING_WINDOW_MS + TIME_TOLERANCE_MS);
      averaged.push({ timeMs: frame.timeMs, cents: deviationCents, targetKey });
      const smoothedCents = mean(averaged.filter((entry) => entry.targetKey === targetKey).map((entry) => entry.cents));
      segment = extendSegment(segment, targetKey, frame.timeMs, smoothedCents);
      showCandidate(display, candidateOf(segment, frame.timeMs), frame.timeMs);
      return { verdict: display.shown, smoothedCents };
    },
    reset: () => {
      lastTimeMs = null;
      averaged = [];
      clear();
    }
  };
}

interface VerdictDisplay {
  shown: LiveVerdict | null;
  /** A candidate other than the shown verdict and the time it has been the candidate since. */
  pending: { verdict: LiveVerdict; sinceMs: number } | null;
  /** The time since which no segment has had a candidate. */
  noCandidateSinceMs: number | null;
}

function emptyDisplay(): VerdictDisplay {
  return { shown: null, pending: null, noCandidateSinceMs: null };
}

/**
 * Shows the first candidate at once and a different one once it has been the candidate for 0.25 s, counted
 * again when it changes; clears the verdict after 0.25 s without a candidate.
 */
function showCandidate(display: VerdictDisplay, candidate: LiveVerdict | null, timeMs: number): void {
  if (candidate === null) {
    display.pending = null;
    display.noCandidateSinceMs ??= timeMs;
    if (display.shown !== null && timeMs - display.noCandidateSinceMs >= NO_CANDIDATE_CLEAR_MS - TIME_TOLERANCE_MS) {
      display.shown = null;
    }
    return;
  }
  display.noCandidateSinceMs = null;
  if (display.shown === null || sameVerdict(candidate, display.shown)) {
    display.shown = candidate;
    display.pending = null;
    return;
  }
  if (display.pending === null || !sameVerdict(candidate, display.pending.verdict)) {
    display.pending = { verdict: candidate, sinceMs: timeMs };
  }
  if (timeMs - display.pending.sinceMs >= HOLD_MS - TIME_TOLERANCE_MS) {
    display.shown = candidate;
    display.pending = null;
  }
}

/** Adds a smoothed deviation to the segment, or starts a new segment with it when it is over 40 cents from the median. */
function extendSegment(segment: StableSegment | null, targetKey: string, timeMs: number, smoothedCents: number): StableSegment {
  if (segment === null || Math.abs(smoothedCents - median(segment.sorted)) > STABLE_BAND_CENTS) {
    return { targetKey, startMs: timeMs, sorted: [smoothedCents], recent: [{ timeMs, cents: smoothedCents }] };
  }
  insertSorted(segment.sorted, smoothedCents);
  segment.recent.push({ timeMs, cents: smoothedCents });
  while (timeMs - segment.recent[0].timeMs > CANDIDATE_WINDOW_MS + TIME_TOLERANCE_MS) {
    segment.recent.shift();
  }
  return segment;
}

/** The verdict of the median of the segment's last 0.5 s once the segment has lasted 0.25 s; null before. */
function candidateOf(segment: StableSegment, timeMs: number): LiveVerdict | null {
  if (timeMs - segment.startMs < MIN_STABLE_MS - TIME_TOLERANCE_MS) {
    return null;
  }
  return verdictOf(median(segment.recent.map((entry) => entry.cents).sort((left, right) => left - right)));
}

function verdictOf(deviationCents: number): LiveVerdict {
  const size = Math.abs(deviationCents);
  if (size <= ON_CENTS) {
    return { step: 'on', direction: null };
  }
  const direction = deviationCents > 0 ? 'high' : 'low';
  if (size <= SLIGHTLY_CENTS) {
    return { step: 'slightly', direction };
  }
  return { step: size <= SEMITONE_CENTS ? 'semitone' : 'other', direction };
}

function sameVerdict(left: LiveVerdict, right: LiveVerdict): boolean {
  return left.step === right.step && left.direction === right.direction;
}

function mean(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/** The median of ascending values; the mean of the middle two for an even count. */
function median(sorted: readonly number[]): number {
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * Inserts a value into ascending values after a binary search. A segment lasts as long as a held note, so its
 * median costs a search and one native move per frame rather than a sort of the whole segment.
 */
function insertSorted(sorted: number[], value: number): void {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (sorted[middle] <= value) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  sorted.splice(low, 0, value);
}
