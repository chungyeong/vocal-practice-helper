import type { DetectedPitch } from '../audio/pitch';
import { noteToMidi } from '../ui/pitch-chart';
import { dropShortReferenceExcursions, referenceEventsForSection, type ReferencePitchEvent } from './reference-pitch';

// redesign-2026-11.md §6 R3-4 "음역 찾기": the note hold tracker, the two stages, the stored range and the recommended key.

/** A frame is held on a semitone while it is this close to it (cents). */
export const HOLD_TOLERANCE_CENTS = 35;
/** A gap (no voice, or a voiced frame outside the tolerance) up to this long does not cut a hold. */
export const HOLD_GAP_MS = 250;
/** A note held this long (or longer) is a sung note; this long, a comfortable one. */
export const SUNG_MS = 500;
export const COMFORT_MS = 1_000;
export const MAX_RANGE_TESTS = 20;
/** The lowest and highest key a song can be moved to. */
const MAX_KEY = 12;
// Timestamps are floating point milliseconds, so the gap compares with a small allowance.
const GAP_EPSILON_MS = 1e-6;

/** One frame of the live pitch as the tracker reads it: the nearest semitone and how far the frame is from it. */
export interface RangeFrame {
  timestampMs: number;
  midi: number | null;
  cents: number;
  voiced: boolean;
}

export function frameOfPitch(pitch: Pick<DetectedPitch, 'timestampMs' | 'note' | 'cents' | 'voiced'>): RangeFrame {
  return { timestampMs: pitch.timestampMs, midi: noteToMidi(pitch.note), cents: pitch.cents, voiced: pitch.voiced };
}

export interface NoteHold {
  midi: number;
  heldMs: number;
}

export interface NoteHoldTracker {
  push(frame: RangeFrame): void;
  /** The note being held now, or null once the voice has been gone for longer than a gap. */
  current(): NoteHold | null;
  /** For every note that was held, its longest hold in milliseconds. */
  best(): ReadonlyMap<number, number>;
  /** Ends the hold being counted, wherever the next frame comes: the notes held so far are kept. */
  interrupt(): void;
  /** Forgets every hold and every note. */
  reset(): void;
}

interface Run {
  midi: number;
  startMs: number;
  lastMs: number;
}

function isOnNote(frame: RangeFrame): frame is RangeFrame & { midi: number } {
  return frame.voiced && frame.midi !== null && Number.isFinite(frame.cents) && Math.abs(frame.cents) <= HOLD_TOLERANCE_CENTS;
}

/**
 * Counts how long the voice stays on one semitone (within 35 cents of it). A frame off the note, voiced or not, is a
 * gap: a hold continues over a gap of up to 250 ms and a longer one ends it; another semitone starts a new count. The
 * time of a hold is from its first frame to its last, the gaps inside it included. Frames out of order or without a
 * finite time are ignored.
 */
export function createNoteHoldTracker(): NoteHoldTracker {
  let run: Run | null = null;
  let latestMs = Number.NEGATIVE_INFINITY;
  const best = new Map<number, number>();

  const extendsRun = (midi: number, timestampMs: number): boolean => run !== null
    && run.midi === midi
    && timestampMs - run.lastMs <= HOLD_GAP_MS + GAP_EPSILON_MS;

  return {
    push(frame) {
      if (!Number.isFinite(frame.timestampMs) || frame.timestampMs < latestMs) {
        return;
      }
      latestMs = frame.timestampMs;
      if (!isOnNote(frame)) {
        return;
      }
      if (run !== null && extendsRun(frame.midi, frame.timestampMs)) {
        run.lastMs = frame.timestampMs;
      } else {
        run = { midi: frame.midi, startMs: frame.timestampMs, lastMs: frame.timestampMs };
      }
      best.set(run.midi, Math.max(best.get(run.midi) ?? 0, run.lastMs - run.startMs));
    },
    current() {
      if (run === null || latestMs - run.lastMs > HOLD_GAP_MS + GAP_EPSILON_MS) {
        return null;
      }
      return { midi: run.midi, heldMs: run.lastMs - run.startMs };
    },
    best: () => best,
    interrupt() {
      run = null;
      latestMs = Number.NEGATIVE_INFINITY;
    },
    reset() {
      run = null;
      latestMs = Number.NEGATIVE_INFINITY;
      best.clear();
    }
  };
}

export interface StageSummary {
  /** The notes held for 0.5 s or longer, from the lowest. */
  sung: number[];
  /** The notes held for 1.0 s or longer, from the lowest. */
  comfortable: number[];
  lowestComfortable: number | null;
  highestComfortable: number | null;
  highestSung: number | null;
}

export function summarizeStage(best: ReadonlyMap<number, number>): StageSummary {
  const notes = [...best.entries()].sort((left, right) => left[0] - right[0]);
  const sung = notes.filter(([, heldMs]) => heldMs >= SUNG_MS).map(([midi]) => midi);
  const comfortable = notes.filter(([, heldMs]) => heldMs >= COMFORT_MS).map(([midi]) => midi);
  return {
    sung,
    comfortable,
    lowestComfortable: comfortable[0] ?? null,
    highestComfortable: comfortable.at(-1) ?? null,
    highestSung: sung.at(-1) ?? null
  };
}

/** The comfortable range the student found, the highest note that was sung with effort above it, and when. */
export interface RangeTest {
  comfortLow: number;
  comfortHigh: number;
  strainHigh: number | null;
  measuredAt: number;
}

export type RangeTestResult =
  | { kind: 'ok'; test: RangeTest }
  | { kind: 'no-low' }
  | { kind: 'no-high' }
  | { kind: 'inverted' };

/** The range from the two stages: the lowest comfortable note of the low stage and the highest of the high stage. */
export function buildRangeTest(low: StageSummary, high: StageSummary, measuredAt: number): RangeTestResult {
  if (low.lowestComfortable === null) {
    return { kind: 'no-low' };
  }
  if (high.highestComfortable === null) {
    return { kind: 'no-high' };
  }
  if (high.highestComfortable < low.lowestComfortable) {
    return { kind: 'inverted' };
  }
  const strain = high.highestSung !== null && high.highestSung > high.highestComfortable ? high.highestSung : null;
  return { kind: 'ok', test: { comfortLow: low.lowestComfortable, comfortHigh: high.highestComfortable, strainHigh: strain, measuredAt } };
}

/** The tests newest first by the time they were measured (of equal times the one saved later first), at most 20. */
export function appendRangeTest(tests: readonly RangeTest[], test: RangeTest): RangeTest[] {
  return [test, ...tests].sort((left, right) => right.measuredAt - left.measuredAt).slice(0, MAX_RANGE_TESTS);
}

/** The current range: the latest measuredAt, and of equal ones the one saved later (nearer the front). */
export function currentRangeTest(tests: readonly RangeTest[]): RangeTest | null {
  let current: RangeTest | null = null;
  for (const test of tests) {
    if (current === null || test.measuredAt > current.measuredAt) {
      current = test;
    }
  }
  return current;
}

/**
 * The key (-12..12) that puts the notes of a song inside the comfortable range: the smallest |k| of the keys that fit,
 * the lower of two; with none that fits, the key with the fewest semitones over (then the smaller |k|, then the lower).
 */
export function recommendKey(extent: { lowest: number; highest: number } | null, range: Pick<RangeTest, 'comfortLow' | 'comfortHigh'>): number | null {
  if (extent === null) {
    return null;
  }
  let bestKey = 0;
  let bestOver = Number.POSITIVE_INFINITY;
  for (let key = -MAX_KEY; key <= MAX_KEY; key += 1) {
    const over = Math.max(range.comfortLow - (extent.lowest + key), 0) + Math.max(extent.highest + key - range.comfortHigh, 0);
    const closer = Math.abs(key) < Math.abs(bestKey) || (Math.abs(key) === Math.abs(bestKey) && key < bestKey);
    if (over < bestOver || (over === bestOver && closer)) {
      bestKey = key;
      bestOver = over;
    }
  }
  return bestKey;
}

/**
 * The lowest and highest note of the reference inside a section (the whole song without one): the note held at its
 * start and the notes inside it, short analysis excursions left out as the take review does, rests not counted.
 * Null when there is no note.
 */
export function referenceExtent(
  events: readonly ReferencePitchEvent[],
  section: { startSec: number; endSec: number } | null
): { lowest: number; highest: number } | null {
  const ordered = events.filter((event) => Number.isFinite(event.timeSec)).sort((left, right) => left.timeSec - right.timeSec);
  const inSection = section === null ? ordered : referenceEventsForSection(ordered, section);
  let lowest = Number.POSITIVE_INFINITY;
  let highest = Number.NEGATIVE_INFINITY;
  for (const event of dropShortReferenceExcursions(inSection)) {
    if (event.midi !== null && Number.isFinite(event.midi)) {
      lowest = Math.min(lowest, event.midi);
      highest = Math.max(highest, event.midi);
    }
  }
  return lowest > highest ? null : { lowest, highest };
}

/**
 * The key a blocked video is searched at (redesign §6 R3-5): the recommended key of the first saved section that holds a
 * reference note, in the order the sections are stored, or of the whole song when none does. 0 without a measured
 * range or a note.
 */
export function searchKeyOf(
  events: readonly ReferencePitchEvent[],
  sections: readonly { startSec: number; endSec: number }[],
  range: Pick<RangeTest, 'comfortLow' | 'comfortHigh'> | null
): number {
  if (range === null) {
    return 0;
  }
  const extent = sections.map((section) => referenceExtent(events, section)).find((found) => found !== null) ?? referenceExtent(events, null);
  return recommendKey(extent, range) ?? 0;
}
