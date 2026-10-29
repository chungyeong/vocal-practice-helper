import type { DetectedPitch, PitchTarget, PitchTargetKind } from '../audio/pitch';
import { midiToNote, noteToMidi } from '../ui/pitch-chart';
import { heldReferenceAt, type ReferencePitchEvent } from './reference-pitch';

// practice-reliability-and-ux.md, Target-note feedback and take summary.
const ON_TARGET_CENTS = 25;
const MAX_FRAME_COUNTED_MS = 250;
const TARGET_CHANGE_WINDOW_MS = 150;
const MIN_SUMMARY_COUNTED_MS = 1_000;
const MIN_SECTION_COUNTED_MS = 500;
const MAX_LISTED_SECTIONS = 5;
// A target is a whole MIDI note; a shifted reference stays within this range.
const MIN_TARGET_MIDI = 0;
const MAX_TARGET_MIDI = 127;
// Absorbs floating-point error in sums of fractional performance.now intervals,
// so an exact whole percent is not rounded down to the one below.
const PERCENT_EPSILON = 1e-9;

export interface FrameTargetInput {
  /** The warm-up note scheduled now, or null outside a scheduled warm-up note. */
  warmupTargetNote: string | null;
  /** The current song's reference events in the order the store returns them. */
  referencePitches: readonly ReferencePitchEvent[];
  /** The song's current source position, or null when it is unknown. */
  sourceTimeSec: number | null;
  /** The key shift the song plays at now, not a queued one. */
  semitoneShift: number;
}

export type TargetVerdict = 'on-target' | 'high' | 'low';

export interface TargetPitchStatus {
  verdict: TargetVerdict;
  /** The target note in the detector's spelling, for example `C♯4`. */
  targetNote: string;
  kind: PitchTargetKind;
}

export interface TakeSection {
  side: 'high' | 'low';
  /** From the take's first pitch frame. */
  startMs: number;
  endMs: number;
}

export type TakeSummary =
  | { kind: 'not-enough' }
  | {
      kind: 'summary';
      onTargetPercent: number;
      meanDeviationCents: number;
      /** At most five, in time order. */
      sections: TakeSection[];
      /** An automatic-analysis estimate target contributed to the summary. */
      againstEstimate: boolean;
    };

export type TakeFrame = Pick<DetectedPitch, 'timestampMs' | 'note' | 'cents' | 'voiced' | 'target'>;

/**
 * Decides a reported frame's target: the scheduled warm-up note, else the
 * song's held reference note at the source position transposed by the active
 * key shift, else none (Target-note feedback 1).
 */
export function resolveFrameTarget(input: FrameTargetInput): PitchTarget | null {
  if (input.warmupTargetNote !== null) {
    const midi = noteToMidi(input.warmupTargetNote);
    if (midi !== null) {
      return { midi, kind: 'warmup' };
    }
  }
  const held = heldReferenceAt(input.referencePitches, input.sourceTimeSec, input.semitoneShift);
  if (!held) {
    return null;
  }
  return { midi: held.midi, kind: held.origin === 'analysis' ? 'estimate' : 'manual' };
}

/**
 * The cents from the target's octave nearest to the sung note and cents, in
 * (−600, 600]; null when the sung note cannot be read (Target-note feedback 2).
 */
export function targetDeviationCents(pitch: Pick<DetectedPitch, 'note' | 'cents'>, targetMidi: number): number | null {
  const sungMidi = noteToMidi(pitch.note);
  if (sungMidi === null || !Number.isFinite(pitch.cents)) {
    return null;
  }
  const raw = (sungMidi - targetMidi) * 100 + pitch.cents;
  const folded = ((raw % 1_200) + 1_200) % 1_200;
  return folded > 600 ? folded - 1_200 : folded;
}

/** The status of a voiced frame against its valid target; null without one. */
export function targetPitchStatus(pitch: Pick<DetectedPitch, 'voiced' | 'note' | 'cents' | 'target'>): TargetPitchStatus | null {
  const target = validTarget(pitch.target);
  if (!pitch.voiced || !target) {
    return null;
  }
  const deviation = targetDeviationCents(pitch, target.midi);
  if (deviation === null) {
    return null;
  }
  return { verdict: verdictOf(deviation), targetNote: midiToNote(target.midi).replace('#', '♯'), kind: target.kind };
}

/**
 * Summarizes a take from its stored frames in one pass (Target-note feedback
 * 3-5). Malformed target fields count as no target.
 */
export function summarizeTake(frames: readonly TakeFrame[]): TakeSummary {
  const sections = createSectionCollector();
  const totals: TakeTotals = { countedMs: 0, onTargetMs: 0, weightedDeviation: 0, againstEstimate: false };
  let takeStartMs: number | null = null;
  let previousTarget: PitchTarget | null = null;
  let windowEndMs = Number.NEGATIVE_INFINITY;
  for (let index = 0; index < frames.length; index += 1) {
    const frame = frames[index];
    const next = index + 1 < frames.length ? frames[index + 1] : undefined;
    const timestampMs = frame.timestampMs;
    const target = Number.isFinite(timestampMs) ? validTarget(frame.target) : null;
    if (target && !sameTarget(target, previousTarget)) {
      windowEndMs = timestampMs + TARGET_CHANGE_WINDOW_MS;
    }
    previousTarget = target;
    if (Number.isFinite(timestampMs)) {
      takeStartMs ??= timestampMs;
    }
    const deviation = frame.voiced && target ? targetDeviationCents(frame, target.midi) : null;
    if (!target || deviation === null || takeStartMs === null) {
      sections.end();
      continue;
    }
    const gapMs = next && Number.isFinite(next.timestampMs) ? Math.max(0, next.timestampMs - timestampMs) : 0;
    if (timestampMs >= windowEndMs) {
      countFrame(totals, sections, target, deviation, timestampMs - takeStartMs, Math.min(gapMs, MAX_FRAME_COUNTED_MS));
    }
    if (gapMs > MAX_FRAME_COUNTED_MS) {
      sections.end();
    }
  }
  sections.end();
  return completedSummary(totals, sections);
}

interface TakeTotals {
  countedMs: number;
  onTargetMs: number;
  weightedDeviation: number;
  againstEstimate: boolean;
}

type SectionCollector = ReturnType<typeof createSectionCollector>;

/** Adds a counted frame to the totals and to the current section. */
function countFrame(
  totals: TakeTotals,
  sections: SectionCollector,
  target: PitchTarget,
  deviation: number,
  sinceTakeStartMs: number,
  frameMs: number
): void {
  const verdict = verdictOf(deviation);
  totals.countedMs += frameMs;
  totals.weightedDeviation += Math.abs(deviation) * frameMs;
  totals.againstEstimate ||= target.kind === 'estimate';
  if (verdict === 'on-target') {
    totals.onTargetMs += frameMs;
    sections.end();
  } else {
    sections.extend(verdict, sinceTakeStartMs, frameMs);
  }
}

function completedSummary(totals: TakeTotals, sections: SectionCollector): TakeSummary {
  if (totals.countedMs < MIN_SUMMARY_COUNTED_MS) {
    return { kind: 'not-enough' };
  }
  return {
    kind: 'summary',
    onTargetPercent: Math.floor((100 * totals.onTargetMs) / totals.countedMs + PERCENT_EPSILON),
    meanDeviationCents: Math.round(totals.weightedDeviation / totals.countedMs),
    sections: sections.listed(),
    againstEstimate: totals.againstEstimate
  };
}

interface CollectedSection extends TakeSection {
  countedMs: number;
}

/**
 * Collects runs of counted frames on one side and keeps the five with the
 * most counted time, each at least 0.5 s, with constant work per frame.
 */
function createSectionCollector() {
  let open: CollectedSection | null = null;
  const kept: CollectedSection[] = [];
  const end = () => {
    if (open && open.countedMs >= MIN_SECTION_COUNTED_MS) {
      keepSection(kept, open);
    }
    open = null;
  };
  return {
    end,
    extend: (side: TakeSection['side'], startMs: number, frameMs: number) => {
      if (open && open.side !== side) {
        end();
      }
      open ??= { side, startMs, endMs: startMs, countedMs: 0 };
      open.countedMs += frameMs;
      open.endMs = startMs + frameMs;
    },
    listed: (): TakeSection[] => [...kept]
      .sort((left, right) => left.startMs - right.startMs)
      .map(({ side, startMs, endMs }) => ({ side, startMs, endMs }))
  };
}

function keepSection(kept: CollectedSection[], section: CollectedSection): void {
  if (kept.length < MAX_LISTED_SECTIONS) {
    kept.push(section);
    return;
  }
  // The candidate to drop is the shortest kept section; among equally short
  // ones the latest, so on equal counted time the earlier section is kept.
  let shortest = 0;
  for (let index = 1; index < kept.length; index += 1) {
    const candidate = kept[index];
    const current = kept[shortest];
    if (candidate.countedMs < current.countedMs || (candidate.countedMs === current.countedMs && candidate.startMs > current.startMs)) {
      shortest = index;
    }
  }
  // A new section is later than every kept one, so it replaces one only when longer.
  if (section.countedMs > kept[shortest].countedMs) {
    kept[shortest] = section;
  }
}

function verdictOf(deviationCents: number): TargetVerdict {
  if (Math.abs(deviationCents) <= ON_TARGET_CENTS) {
    return 'on-target';
  }
  return deviationCents > 0 ? 'high' : 'low';
}

function validTarget(value: unknown): PitchTarget | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const { midi, kind } = value as { midi?: unknown; kind?: unknown };
  if (typeof midi !== 'number' || !Number.isInteger(midi) || midi < MIN_TARGET_MIDI || midi > MAX_TARGET_MIDI || !isTargetKind(kind)) {
    return null;
  }
  return { midi, kind };
}

function isTargetKind(value: unknown): value is PitchTargetKind {
  return value === 'warmup' || value === 'estimate' || value === 'manual';
}

function sameTarget(left: PitchTarget, right: PitchTarget | null): boolean {
  return right !== null && left.kind === right.kind && left.midi === right.midi;
}
