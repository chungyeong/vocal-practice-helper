import type { DetectedPitch } from '../audio/pitch';
import type { SavedSection } from '../domain/sections';
import type { TakeInfo } from '../storage/local-store';
import { noteToMidi } from '../ui/pitch-chart';
import { dropShortReferenceExcursions, heldReferenceAt, type GuideNote, type ReferenceOrigin, type ReferencePitchEvent } from './reference-pitch';
import { resolveFrameTarget, summarizeTake, targetDeviationCents, type TakeFrame } from './target-pitch';

// redesign-2026-11.md §6 "R3-2 구현 기준": what a section take says about the voice against the song. Lengths and
// limits are in source time (the song's own time, so a slower tempo gives the same review); only the gap between
// two frames is in recording time (timestampMs).
const SMOOTHING_WINDOW_SEC = 0.2;
const MAX_FRAME_GAP_MS = 250;
const MIN_VOICED_SEC = 1;
const SPOT_MIN_CENTS = 50;
const SPOT_MIN_SEC = 0.3;
const SEMITONE_MAX_CENTS = 150;
const MAX_LISTED_SPOTS = 3;
const LONG_NOTE_MIN_SEC = 0.8;
// redesign-2026-11.md §6 R3-5: a stretch this long becomes a note of the guide reference made from a take.
const GUIDE_NOTE_MIN_SEC = 0.3;
const MIN_GUIDE_MIDI = 24;
const MAX_GUIDE_MIDI = 108;
const LONG_NOTE_MIN_COVERAGE = 0.6;
const STEADY_BAND_CENTS = 25;
const STEADY_MIN_SHARE = 0.8;
const DROOP_TAIL_SEC = 0.3;
const DROOP_MIN_CENTS = 30;
// Without a reference a long note is a stretch that stays this close to its own median; like the stable stretch of
// Practice (redesign §5-3), a frame farther than this from the median so far starts a new stretch.
const FREE_NOTE_BAND_CENTS = 40;
// Two section ends are the same section when each is within this many seconds.
const SAME_SECTION_SEC = 0.05;
// Absorbs float error in sums of fractional seconds and percentages.
const EPSILON = 1e-9;

export interface ReviewTake {
  id: string;
  createdAt: number;
  templateId: string | null;
  take: TakeInfo;
  pitchSamples: readonly DetectedPitch[];
}

/** A stretch where the voice stayed more than 50 cents off the same target in one direction. */
export interface OffSpot {
  /** The song source time the spot starts at. */
  startSec: number;
  /** startSec minus the section start. */
  offsetSec: number;
  /** Seconds of voice in the spot: the frame lengths added up (short unvoiced gaps inside do not count). */
  durationSec: number;
  /** The song source time the spot's last frame ends at; startSec to endSec is its span, gaps included. */
  endSec: number;
  direction: 'high' | 'low';
  step: 'semitone' | 'other';
  /** The median of the spot's smoothed deviations, signed. */
  medianCents: number;
  /** The target note including the key. */
  targetMidi: number;
}

export interface ReferenceNote {
  startSec: number;
  endSec: number;
  /** Including the key. */
  midi: number;
}

export interface CurvePoint {
  sourceSec: number;
  /** The sung pitch as a MIDI number with the cents as a fraction. */
  midi: number;
}

export interface LongNoteStats {
  /** Long notes the take was sung on for at least 60 % of their length. */
  counted: number;
  steady: number;
  /** The earliest counted note whose end sagged; its start. */
  firstDroop: { startSec: number; offsetSec: number } | null;
}

export interface TakeReview {
  hasReference: boolean;
  /** A counted frame was judged against an automatic-analysis reference. */
  estimate: boolean;
  /** Frame time of the counted frames, in source seconds. */
  voicedSec: number;
  /** Under 1.0 s of voice: nothing else is said about the take. */
  shortVoice: boolean;
  /** All spots found; `spots` is at most three of them in time order. */
  spotCount: number;
  spots: OffSpot[];
  /** Every spot found, in time order (the comparison with another take uses all of them, not the listed three). */
  allSpots: OffSpot[];
  longNotes: LongNoteStats | null;
  detail: { onTargetPercent: number; meanDeviationCents: number } | null;
  referenceNotes: ReferenceNote[];
  /** The sung pitch inside the section, one run per stretch of connected voiced frames. */
  curve: CurvePoint[][];
}

interface ReviewFrame {
  sourceSec: number;
  timeMs: number;
  /** Source seconds until the next sample, 0 across a gap over 250 ms. */
  lengthSec: number;
  pitchMidi: number;
  /** Null when the take has no reference. */
  target: { midi: number; origin: ReferenceOrigin } | null;
  deviation: number | null;
  /** The deviation (the sung cent pitch without a reference) averaged over the last 0.2 s of source time. */
  smoothed: number;
}

/** Judges one saved section take on its own. */
export function reviewTake(input: ReviewTake): TakeReview {
  const { take } = input;
  const section = take.section;
  const reference = dropShortReferenceExcursions(sortedReference(take.reference));
  const hasReference = take.reference.some((event) => event.midi !== null);
  const frames = section ? usedFrames(input.pitchSamples, section, reference, hasReference, take.semitones) : [];
  const voicedSec = frames.reduce((sum, frame) => sum + frame.lengthSec, 0);
  const shortVoice = voicedSec + EPSILON < MIN_VOICED_SEC;
  applySmoothing(frames);
  const spots = shortVoice || !hasReference ? [] : findSpots(frames, section?.startSec ?? 0);
  const referenceNotes = section ? referenceNotesOf(reference, section, take.semitones) : [];
  return {
    hasReference,
    estimate: frames.some((frame) => frame.target?.origin === 'analysis'),
    voicedSec,
    shortVoice,
    spotCount: spots.length,
    spots: pickListedSpots(spots),
    allSpots: spots,
    longNotes: shortVoice ? null : longNoteStats(hasReference ? referencedNotes(frames, referenceNotes) : freeNotes(frames), section?.startSec ?? 0),
    detail: hasReference && !shortVoice && section ? detailOf(input.pitchSamples, section, reference, take.semitones) : null,
    referenceNotes,
    curve: section ? curveOf(input.pitchSamples, section) : []
  };
}

function sortedReference(events: readonly ReferencePitchEvent[]): ReferencePitchEvent[] {
  return events.filter((event) => Number.isFinite(event.timeSec)).sort((left, right) => left.timeSec - right.timeSec);
}

/** The voiced frames inside A up to B that have a target (every voiced frame when the take has no reference). */
function usedFrames(
  samples: readonly DetectedPitch[],
  section: { startSec: number; endSec: number },
  reference: readonly ReferencePitchEvent[],
  hasReference: boolean,
  semitones: number
): ReviewFrame[] {
  const frames: ReviewFrame[] = [];
  for (let index = 0; index < samples.length; index += 1) {
    const sample = samples[index];
    const sourceSec = sample.sourceTimeSec;
    if (!sample.voiced || !Number.isFinite(sample.timestampMs) || typeof sourceSec !== 'number' || !Number.isFinite(sourceSec)) {
      continue;
    }
    if (sourceSec < section.startSec || sourceSec >= section.endSec) {
      continue;
    }
    const sungMidi = noteToMidi(sample.note);
    if (sungMidi === null || !Number.isFinite(sample.cents)) {
      continue;
    }
    const held = hasReference ? heldReferenceAt(reference, sourceSec, semitones) : null;
    if (hasReference && held === null) {
      continue;
    }
    frames.push({
      sourceSec,
      timeMs: sample.timestampMs,
      lengthSec: frameLengthSec(sample, sourceSec, samples[index + 1], section.endSec),
      pitchMidi: sungMidi + sample.cents / 100,
      target: held,
      deviation: held ? targetDeviationCents(sample, held.midi) : null,
      smoothed: 0
    });
  }
  return frames;
}

/** Source seconds from the sample to the next one (cut at B); 0 when the next one is over 250 ms later or unreadable. */
function frameLengthSec(sample: DetectedPitch, sourceSec: number, next: DetectedPitch | undefined, endSec: number): number {
  if (!next || !Number.isFinite(next.timestampMs)) {
    return 0;
  }
  const gapMs = next.timestampMs - sample.timestampMs;
  const nextSec = next.sourceTimeSec;
  if (gapMs < 0 || gapMs > MAX_FRAME_GAP_MS + EPSILON || typeof nextSec !== 'number' || !Number.isFinite(nextSec)) {
    return 0;
  }
  return Math.max(0, Math.min(nextSec, endSec) - sourceSec);
}

function connected(previous: ReviewFrame, next: ReviewFrame): boolean {
  const gapMs = next.timeMs - previous.timeMs;
  return gapMs >= 0 && gapMs <= MAX_FRAME_GAP_MS + EPSILON;
}

function sameTarget(left: ReviewFrame, right: ReviewFrame): boolean {
  return left.target?.midi === right.target?.midi;
}

/** Sets each frame's smoothed value: its own value averaged with the frames of the last 0.2 s of source time that connect to it on the same target. */
function applySmoothing(frames: readonly ReviewFrame[]): void {
  const valueOf = (frame: ReviewFrame) => frame.deviation ?? frame.pitchMidi * 100;
  frames.forEach((frame, index) => {
    let sum = valueOf(frame);
    let count = 1;
    for (let back = index - 1; back >= 0; back -= 1) {
      const earlier = frames[back];
      if (frame.sourceSec - earlier.sourceSec > SMOOTHING_WINDOW_SEC + EPSILON || !connected(earlier, frames[back + 1]) || !sameTarget(earlier, frame)) {
        break;
      }
      sum += valueOf(earlier);
      count += 1;
    }
    frame.smoothed = sum / count;
  });
}

function medianOf(values: readonly number[]): number {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** Runs of frames on one target whose smoothed deviation stays over 50 cents the same way for at least 0.3 s. */
function findSpots(frames: readonly ReviewFrame[], startSec: number): OffSpot[] {
  const spots: OffSpot[] = [];
  let begin = 0;
  for (let index = 1; index <= frames.length; index += 1) {
    const continues = index < frames.length && continuesSpot(frames, index);
    if (continues) {
      continue;
    }
    const spot = spotOf(frames, begin, index, startSec);
    if (spot) {
      spots.push(spot);
    }
    begin = index;
  }
  return spots;
}

function isOff(value: number): boolean {
  return Math.abs(value) > SPOT_MIN_CENTS + EPSILON;
}

function continuesSpot(frames: readonly ReviewFrame[], index: number): boolean {
  return (
    isOff(frames[index].smoothed)
    && isOff(frames[index - 1].smoothed)
    && Math.sign(frames[index].smoothed) === Math.sign(frames[index - 1].smoothed)
    && sameTarget(frames[index], frames[index - 1])
    && connected(frames[index - 1], frames[index])
  );
}

function spotOf(frames: readonly ReviewFrame[], begin: number, end: number, startSec: number): OffSpot | null {
  if (!isOff(frames[begin].smoothed)) {
    return null;
  }
  const run = frames.slice(begin, end);
  const durationSec = run.reduce((sum, frame) => sum + frame.lengthSec, 0);
  if (durationSec + EPSILON < SPOT_MIN_SEC) {
    return null;
  }
  const medianCents = medianOf(run.map((frame) => frame.smoothed));
  return {
    startSec: run[0].sourceSec,
    offsetSec: run[0].sourceSec - startSec,
    durationSec,
    endSec: run[run.length - 1].sourceSec + run[run.length - 1].lengthSec,
    direction: medianCents > 0 ? 'high' : 'low',
    step: Math.abs(medianCents) <= SEMITONE_MAX_CENTS ? 'semitone' : 'other',
    medianCents,
    targetMidi: run[0].target?.midi ?? 0
  };
}

/** The three biggest spots (by median, then length, then earliness) in time order. */
function pickListedSpots(spots: readonly OffSpot[]): OffSpot[] {
  return [...spots]
    .sort((left, right) => (
      Math.abs(right.medianCents) - Math.abs(left.medianCents)
      || right.durationSec - left.durationSec
      || left.startSec - right.startSec
    ))
    .slice(0, MAX_LISTED_SPOTS)
    .sort((left, right) => left.startSec - right.startSec);
}

/**
 * The share on target and the mean deviation as summarizeTake counts them over the frames inside A up to B, so the sheet
 * says what the take summary says; null where summarizeTake finds too little targeted voice.
 */
function detailOf(
  samples: readonly DetectedPitch[],
  section: { startSec: number; endSec: number },
  reference: readonly ReferencePitchEvent[],
  semitones: number
): TakeReview['detail'] {
  const frames: TakeFrame[] = [];
  for (const sample of samples) {
    const sourceSec = sample.sourceTimeSec;
    if (typeof sourceSec !== 'number' || !Number.isFinite(sourceSec) || sourceSec < section.startSec || sourceSec >= section.endSec) {
      continue;
    }
    const target = resolveFrameTarget({ warmupTargetNote: null, referencePitches: reference, sourceTimeSec: sourceSec, semitoneShift: semitones });
    frames.push({ timestampMs: sample.timestampMs, note: sample.note, cents: sample.cents, voiced: sample.voiced, target });
  }
  const summary = summarizeTake(frames);
  return summary.kind === 'summary' ? { onTargetPercent: summary.onTargetPercent, meanDeviationCents: summary.meanDeviationCents } : null;
}

/** The reference notes inside A up to B with the key added: equal neighbours merged, gaps and dropped notes left out. */
function referenceNotesOf(reference: readonly ReferencePitchEvent[], section: { startSec: number; endSec: number }, semitones: number): ReferenceNote[] {
  const notes: ReferenceNote[] = [];
  reference.forEach((event, index) => {
    const startSec = Math.max(event.timeSec, section.startSec);
    const endSec = Math.min(reference[index + 1]?.timeSec ?? section.endSec, section.endSec);
    if (event.midi === null || endSec <= startSec) {
      return;
    }
    const last = notes.at(-1);
    if (last && last.midi === event.midi + semitones && Math.abs(last.endSec - startSec) <= EPSILON) {
      last.endSec = endSec;
      return;
    }
    notes.push({ startSec, endSec, midi: event.midi + semitones });
  });
  return notes;
}

function curveOf(samples: readonly DetectedPitch[], section: { startSec: number; endSec: number }): CurvePoint[][] {
  const runs: CurvePoint[][] = [];
  let current: CurvePoint[] = [];
  let previous: DetectedPitch | null = null;
  for (const sample of samples) {
    const sourceSec = sample.sourceTimeSec;
    const midi = noteToMidi(sample.note);
    const inside = typeof sourceSec === 'number' && Number.isFinite(sourceSec) && sourceSec >= section.startSec && sourceSec < section.endSec;
    if (!sample.voiced || !inside || midi === null || !Number.isFinite(sample.cents)) {
      current = closeRun(runs, current);
      previous = null;
      continue;
    }
    if (previous && sample.timestampMs - previous.timestampMs > MAX_FRAME_GAP_MS + EPSILON) {
      current = closeRun(runs, current);
    }
    current.push({ sourceSec, midi: midi + sample.cents / 100 });
    previous = sample;
  }
  closeRun(runs, current);
  return runs;
}

function closeRun(runs: CurvePoint[][], current: CurvePoint[]): CurvePoint[] {
  if (current.length > 0) {
    runs.push(current);
  }
  return [];
}

/** A note a take is judged on for steadiness: its time span and the frames sung on it. */
interface SungNote {
  startSec: number;
  endSec: number;
  frames: ReviewFrame[];
}

/** The reference notes of 0.8 s or more, with the frames of the take that fall on them; a note needs 60 % of its length sung. */
function referencedNotes(frames: readonly ReviewFrame[], notes: readonly ReferenceNote[]): SungNote[] {
  return notes
    .filter((note) => note.endSec - note.startSec + EPSILON >= LONG_NOTE_MIN_SEC)
    .map((note) => ({ ...note, frames: frames.filter((frame) => frame.sourceSec >= note.startSec && frame.sourceSec < note.endSec) }))
    .filter((note) => sungSec(note) + EPSILON >= LONG_NOTE_MIN_COVERAGE * (note.endSec - note.startSec));
}

/** Sung seconds of a note: each frame's length, cut at the note's end. */
function sungSec(note: SungNote): number {
  return note.frames.reduce((sum, frame) => sum + Math.max(0, Math.min(frame.sourceSec + frame.lengthSec, note.endSec) - frame.sourceSec), 0);
}

/** Without a reference: stretches of connected frames that stay within 40 cents of the median so far, of 0.8 s or more. */
function freeNotes(frames: readonly ReviewFrame[]): SungNote[] {
  return freeStretches(frames)
    .filter((run) => stretchSec(run) + EPSILON >= LONG_NOTE_MIN_SEC)
    .map((run) => ({ startSec: run[0].sourceSec, endSec: run[run.length - 1].sourceSec + run[run.length - 1].lengthSec, frames: run }));
}

/** The frame lengths of a stretch added up. */
function stretchSec(run: readonly ReviewFrame[]): number {
  return run.reduce((sum, frame) => sum + frame.lengthSec, 0);
}

/** Runs of connected frames where each frame stays within 40 cents of the median of the run so far. */
function freeStretches(frames: readonly ReviewFrame[]): ReviewFrame[][] {
  const runs: ReviewFrame[][] = [];
  let run: ReviewFrame[] = [];
  const close = () => {
    if (run.length > 0) {
      runs.push(run);
    }
    run = [];
  };
  frames.forEach((frame, index) => {
    const breaks = index > 0 && !connected(frames[index - 1], frame);
    if (breaks || (run.length > 0 && Math.abs(frame.smoothed - medianOf(run.map((entry) => entry.smoothed))) > FREE_NOTE_BAND_CENTS + EPSILON)) {
      close();
    }
    run.push(frame);
  });
  close();
  return runs;
}

function longNoteStats(notes: readonly SungNote[], startSec: number): LongNoteStats | null {
  if (notes.length === 0) {
    return null;
  }
  let steady = 0;
  let firstDroop: LongNoteStats['firstDroop'] = null;
  for (const note of notes) {
    const verdict = noteVerdict(note);
    steady += verdict === 'steady' ? 1 : 0;
    firstDroop ??= verdict === 'droop' ? { startSec: note.startSec, offsetSec: note.startSec - startSec } : null;
  }
  return { counted: notes.length, steady, firstDroop };
}

/** 'droop' when the last 0.3 s sits over 30 cents under the median of the note, else 'steady' at 80 % of the frames within 25 cents of it. */
function noteVerdict(note: SungNote): 'steady' | 'droop' | 'unsteady' {
  const median = medianOf(note.frames.map((frame) => frame.smoothed));
  const tail = note.frames.filter((frame) => frame.sourceSec >= note.endSec - DROOP_TAIL_SEC - EPSILON);
  if (tail.length > 0 && median - medianOf(tail.map((frame) => frame.smoothed)) > DROOP_MIN_CENTS + EPSILON) {
    return 'droop';
  }
  const total = note.frames.reduce((sum, frame) => sum + frame.lengthSec, 0);
  const near = note.frames.reduce((sum, frame) => sum + (Math.abs(frame.smoothed - median) <= STEADY_BAND_CENTS + EPSILON ? frame.lengthSec : 0), 0);
  return near + EPSILON >= STEADY_MIN_SHARE * total ? 'steady' : 'unsteady';
}

interface SectionRange {
  startSec: number;
  endSec: number;
}

/**
 * The notes a section take makes as the guide reference (redesign §6 R3-5): the voiced frames inside A up to B read
 * as in a take without a reference (R3-2 smoothing, stretches that stay within 40 cents), one note per stretch of
 * 0.3 s of frame time. A note starts and ends at the source time of the first and last frame of its stretch, sits
 * on the semitone nearest to the median of the smoothed pitch, and is at the original key (the key of the take is
 * subtracted). A note outside MIDI 24 to 108 is dropped. Notes never overlap, as the stretches are in time order.
 */
export function guideNotesOfTake(input: ReviewTake): GuideNote[] {
  const { section, semitones } = input.take;
  if (!section) {
    return [];
  }
  const frames = usedFrames(input.pitchSamples, section, [], false, 0);
  applySmoothing(frames);
  return freeStretches(frames)
    .filter((run) => stretchSec(run) + EPSILON >= GUIDE_NOTE_MIN_SEC)
    .map((run) => ({
      startSec: run[0].sourceSec,
      endSec: run[run.length - 1].sourceSec,
      midi: Math.round(medianOf(run.map((frame) => frame.smoothed)) / 100) - semitones
    }))
    .filter((note) => note.midi >= MIN_GUIDE_MIDI && note.midi <= MAX_GUIDE_MIDI);
}

export type GuideOffer = 'none' | 'button' | 'no-notes';

/**
 * What the review shows about using a take as the guide reference: nothing (not a YouTube section take, or too
 * little voice), the button, or the line that no note was held long enough.
 */
export function guideOffer(input: ReviewTake, review: TakeReview): GuideOffer {
  if (input.take.source !== 'youtube' || input.take.mode !== 'section' || input.take.section === null || review.shortVoice) {
    return 'none';
  }
  return guideNotesOfTake(input).length > 0 ? 'button' : 'no-notes';
}

/** Whether two ranges have the same start and the same end within 0.05 s. */
export function sameSection(left: SectionRange, right: SectionRange): boolean {
  return Math.abs(left.startSec - right.startSec) <= SAME_SECTION_SEC + EPSILON && Math.abs(left.endSec - right.endSec) <= SAME_SECTION_SEC + EPSILON;
}

/** Whether a take is a section take of the same song, section (0.05 s on each end) and key as `cur`. */
function sameGroup(cur: ReviewTake, other: ReviewTake): boolean {
  return (
    other.take.mode === 'section'
    && other.take.section !== null
    && cur.take.section !== null
    && cur.templateId !== null
    && other.templateId === cur.templateId
    && other.take.semitones === cur.take.semitones
    && sameSection(cur.take.section, other.take.section)
  );
}

/**
 * The newest take made before `cur` of the same song, section and key; null when there is none or when that take
 * has too little voice to compare (an older, fuller take is not used instead).
 */
export function pickPreviousTake(cur: ReviewTake, all: readonly ReviewTake[]): ReviewTake | null {
  let newest: ReviewTake | null = null;
  for (const candidate of all) {
    if (candidate.id !== cur.id && candidate.createdAt < cur.createdAt && sameGroup(cur, candidate) && (newest === null || candidate.createdAt > newest.createdAt)) {
      newest = candidate;
    }
  }
  return newest !== null && !reviewTake(newest).shortVoice ? newest : null;
}

/**
 * How much of a stretch of the section the take was sung and how far off it was: the source seconds of the used
 * frames inside the range (a frame's length is cut at the range end) and the median of their smoothed deviations.
 * The median is null without a reference or without a frame in the range.
 */
export function sungInRange(input: ReviewTake, startSec: number, endSec: number): { coveredSec: number; medianCents: number | null } {
  const { take } = input;
  const section = take.section;
  if (!section) {
    return { coveredSec: 0, medianCents: null };
  }
  const reference = dropShortReferenceExcursions(sortedReference(take.reference));
  const hasReference = take.reference.some((event) => event.midi !== null);
  const frames = usedFrames(input.pitchSamples, section, reference, hasReference, take.semitones);
  applySmoothing(frames);
  let coveredSec = 0;
  const inside: number[] = [];
  for (const frame of frames) {
    coveredSec += Math.max(0, Math.min(frame.sourceSec + frame.lengthSec, endSec) - Math.max(frame.sourceSec, startSec));
    if (frame.sourceSec >= startSec && frame.sourceSec < endSec) {
      inside.push(frame.smoothed);
    }
  }
  return { coveredSec, medianCents: hasReference && inside.length > 0 ? medianOf(inside) : null };
}

/**
 * The section takes made before `cur` that a comparison can use, newest first, at most `limit`: the same group as
 * the last-take comparison, with enough voice and a known pass start (the audio cannot be placed without it).
 */
export function olderComparable(cur: ReviewTake, all: readonly ReviewTake[], limit = 20): ReviewTake[] {
  const older = all
    .filter((candidate) => candidate.id !== cur.id && candidate.createdAt < cur.createdAt && sameGroup(cur, candidate) && candidate.take.passStartAudioMs !== null)
    .sort((left, right) => right.createdAt - left.createdAt);
  const found: ReviewTake[] = [];
  for (const candidate of older) {
    if (found.length >= limit) {
      break;
    }
    if (!reviewTake(candidate).shortVoice) {
      found.push(candidate);
    }
  }
  return found;
}

/** The take the comparison screen starts with: the one the last-take comparison uses, when its audio can be placed. */
export function compareDefault(cur: ReviewTake, all: readonly ReviewTake[]): ReviewTake | null {
  const previous = pickPreviousTake(cur, all);
  return previous !== null && previous.take.passStartAudioMs !== null ? previous : null;
}

export interface TakeComparison {
  previousSpotCount: number;
  /** This take's spots minus the previous take's: negative is fewer. */
  delta: number;
}

/** How the number of spots changed; null unless both takes have a reference and enough voice. */
export function compareTakes(cur: TakeReview, prev: TakeReview): TakeComparison | null {
  const comparable = (review: TakeReview) => review.hasReference && !review.shortVoice;
  return comparable(cur) && comparable(prev) ? { previousSpotCount: prev.spotCount, delta: cur.spotCount - prev.spotCount } : null;
}

/** The position of the take among the section takes of its song, section and key: itself and each earlier one, once. */
export function takeOrdinal(cur: ReviewTake, all: readonly ReviewTake[]): number {
  const earlier = new Set<string>();
  for (const other of all) {
    if (other.id !== cur.id && other.createdAt < cur.createdAt && sameGroup(cur, other)) {
      earlier.add(other.id);
    }
  }
  return earlier.size + 1;
}

/** The name of the saved section that has this range (0.05 s on each end), or null. */
export function sectionNameFor(sections: readonly SavedSection[], section: SectionRange): string | null {
  return sections.find((saved) => sameSection(saved, section))?.name ?? null;
}

/** A time as m:ss, rounded down. */
export function formatReviewTime(sec: number): string {
  const whole = Math.max(0, Math.floor(sec + 1e-6));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/** Seconds with one decimal, cut down so a time under 1.0 s is never written 1.0. */
export function shownSeconds(seconds: number): number {
  return Math.floor(seconds * 10 + EPSILON) / 10;
}
