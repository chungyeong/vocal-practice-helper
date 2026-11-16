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
// redesign-2026-11.md §9.5: a deviation within 50 cents of ±1200 held for
// 0.5 s of frame time is an octave off; a gap over 250 ms restarts the count.
const OCTAVE_CENTS = 1_200;
const OCTAVE_BAND_CENTS = 50;
const OCTAVE_NOTICE_MS = 500;
const MAX_OCTAVE_FRAME_GAP_MS = 250;
// Absorbs floating-point error in sums of fractional performance.now intervals,
// so an exact whole percent is not rounded down to the one below.
const PERCENT_EPSILON = 1e-9;
// The same for the voiced time: fractional performance.now intervals do not add up to exactly 1 000 ms.
const VOICED_TOLERANCE_MS = 1e-6;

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

/** Shown in Practice in place of the live verdict for a pitch held an octave off the target (redesign §5-3 R1-2). */
export type OctaveNotice = 'octave-above' | 'octave-below';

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

/**
 * Why a take cannot be summarized (redesign §6 R3-2): under 1.0 s of voice, 1.0 s of voice but under 1.0 s of it
 * against a target (the seconds are the targeted ones), or no frame with a target at all.
 */
export type NotEnoughReason =
  | { reason: 'short-voice'; seconds: number }
  | { reason: 'short-targeted-voice'; seconds: number }
  | { reason: 'no-reference' };

export type TakeSummary =
  | ({ kind: 'not-enough' } & NotEnoughReason)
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
 * The cents of the sung note and cents from the target, without octave
 * folding (C3 against C4 is −1200); null when the sung note cannot be read
 * (Target-note feedback 2).
 */
export function targetDeviationCents(pitch: Pick<DetectedPitch, 'note' | 'cents'>, targetMidi: number): number | null {
  const sungMidi = noteToMidi(pitch.note);
  if (sungMidi === null || !Number.isFinite(pitch.cents)) {
    return null;
  }
  return (sungMidi - targetMidi) * 100 + pitch.cents;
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

export type OctaveNoticeFrame = Pick<DetectedPitch, 'timestampMs' | 'voiced' | 'note' | 'cents' | 'target'>;

export interface OctaveNoticeTracker {
  /**
   * Takes the next Practice live frame and returns the octave notice to show for it, if any. A given deviation
   * (Practice passes the 0.2 s average, redesign §5-3 R1-2) is compared in place of the frame's own; null is a
   * frame without one.
   */
  observe(frame: OctaveNoticeFrame, deviationCents?: number | null): OctaveNotice | null;
  /** Restarts the count, when the pitch monitor starts again or Practice stops. */
  reset(): void;
}

/**
 * Follows the Practice live frames for the octave notice (Target-note feedback
 * 2): once frames within 50 cents of +1200 or −1200 cents from the same target
 * have lasted 0.5 s of frame time, each further such frame gets the notice. A
 * frame outside that band, unvoiced or without a valid target, a target or
 * side change, or a gap over 250 ms between frames restarts the count.
 */
export function createOctaveNoticeTracker(): OctaveNoticeTracker {
  let run: { side: OctaveNotice; target: PitchTarget; startMs: number; lastMs: number } | null = null;
  return {
    observe: (frame, deviationCents) => {
      const target = validTarget(frame.target);
      const deviation = !target ? null : deviationCents === undefined ? targetDeviationCents(frame, target.midi) : deviationCents;
      const side = frame.voiced && target && Number.isFinite(frame.timestampMs) ? octaveSide(deviation) : null;
      if (!side || !target) {
        run = null;
        return null;
      }
      const gapMs = run ? frame.timestampMs - run.lastMs : Number.NaN;
      if (run && run.side === side && sameTarget(target, run.target) && gapMs >= 0 && gapMs <= MAX_OCTAVE_FRAME_GAP_MS) {
        run.lastMs = frame.timestampMs;
      } else {
        run = { side, target, startMs: frame.timestampMs, lastMs: frame.timestampMs };
      }
      return run.lastMs - run.startMs >= OCTAVE_NOTICE_MS ? side : null;
    },
    reset: () => {
      run = null;
    }
  };
}

function octaveSide(deviation: number | null): OctaveNotice | null {
  if (deviation === null || !Number.isFinite(deviation)) {
    return null;
  }
  if (Math.abs(deviation - OCTAVE_CENTS) <= OCTAVE_BAND_CENTS) {
    return 'octave-above';
  }
  return Math.abs(deviation + OCTAVE_CENTS) <= OCTAVE_BAND_CENTS ? 'octave-below' : null;
}

/**
 * Summarizes a take from its stored frames in one pass (Target-note feedback
 * 3-5). Malformed target fields count as no target.
 */
export function summarizeTake(frames: readonly TakeFrame[]): TakeSummary {
  const sections = createSectionCollector();
  const totals: TakeTotals = { countedMs: 0, onTargetMs: 0, weightedDeviation: 0, againstEstimate: false, voicedMs: 0, targetFrames: 0, targetedMs: 0 };
  let takeStartMs: number | null = null;
  let previousTarget: PitchTarget | null = null;
  let windowEndMs = Number.NEGATIVE_INFINITY;
  for (let index = 0; index < frames.length; index += 1) {
    const frame = frames[index];
    const next = index + 1 < frames.length ? frames[index + 1] : undefined;
    const timestampMs = frame.timestampMs;
    totals.voicedMs += voicedFrameMs(frame, next);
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
    totals.targetFrames += 1;
    totals.targetedMs += voicedFrameMs(frame, next);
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
  /** Voiced time with or without a target; a gap over 250 ms to the next frame counts 0. */
  voicedMs: number;
  /** Voiced frames with a valid target and a readable deviation, counted or not. */
  targetFrames: number;
  /** The time of those frames until the next frame, a gap over 250 ms counting 0: what the short-targeted-voice reason shows. */
  targetedMs: number;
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

/** The time a voiced frame lasts until the next frame; 0 for an unvoiced frame, the last frame or a gap over 250 ms. */
function voicedFrameMs(frame: TakeFrame, next: TakeFrame | undefined): number {
  if (!frame.voiced || !next || !Number.isFinite(frame.timestampMs) || !Number.isFinite(next.timestampMs)) {
    return 0;
  }
  const gapMs = next.timestampMs - frame.timestampMs;
  return gapMs >= 0 && gapMs <= MAX_FRAME_COUNTED_MS ? gapMs : 0;
}

function completedSummary(totals: TakeTotals, sections: SectionCollector): TakeSummary {
  if (totals.voicedMs < MIN_SUMMARY_COUNTED_MS - VOICED_TOLERANCE_MS) {
    return { kind: 'not-enough', reason: 'short-voice', seconds: totals.voicedMs / 1_000 };
  }
  if (totals.targetFrames === 0) {
    return { kind: 'not-enough', reason: 'no-reference' };
  }
  if (totals.countedMs < MIN_SUMMARY_COUNTED_MS) {
    return { kind: 'not-enough', reason: 'short-targeted-voice', seconds: totals.targetedMs / 1_000 };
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
