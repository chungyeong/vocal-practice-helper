import type { DetectedPitch } from '../audio/pitch';
import type { TakeInfo } from '../storage/local-store';
import { noteToMidi } from '../ui/pitch-chart';
import { dropShortReferenceExcursions, heldReferenceAt, type ReferencePitchEvent } from './reference-pitch';
import { targetDeviationCents } from './target-pitch';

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
const ON_TARGET_CENTS = 25;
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
  durationSec: number;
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
  target: { midi: number; origin: 'manual' | 'analysis' } | null;
  deviation: number | null;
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
  const smoothed = smoothedValues(frames, (frame) => frame.deviation ?? frame.pitchMidi * 100);
  const spots = shortVoice || !hasReference ? [] : findSpots(frames, smoothed, section?.startSec ?? 0);
  return {
    hasReference,
    estimate: frames.some((frame) => frame.target?.origin === 'analysis'),
    voicedSec,
    shortVoice,
    spotCount: spots.length,
    spots: pickListedSpots(spots),
    detail: hasReference && !shortVoice ? detailOf(frames, voicedSec) : null,
    referenceNotes: section ? referenceNotesOf(reference, section, take.semitones) : [],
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
      deviation: held ? targetDeviationCents(sample, held.midi) : null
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

/** Each frame's value averaged over the frames of the last 0.2 s of source time that connect to it on the same target. */
function smoothedValues(frames: readonly ReviewFrame[], valueOf: (frame: ReviewFrame) => number): number[] {
  return frames.map((frame, index) => {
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
    return sum / count;
  });
}

function medianOf(values: readonly number[]): number {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** Runs of frames on one target whose smoothed deviation stays over 50 cents the same way for at least 0.3 s. */
function findSpots(frames: readonly ReviewFrame[], smoothed: readonly number[], startSec: number): OffSpot[] {
  const spots: OffSpot[] = [];
  let begin = 0;
  for (let index = 1; index <= frames.length; index += 1) {
    const continues = index < frames.length && continuesSpot(frames, smoothed, index);
    if (continues) {
      continue;
    }
    const spot = spotOf(frames, smoothed, begin, index, startSec);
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

function continuesSpot(frames: readonly ReviewFrame[], smoothed: readonly number[], index: number): boolean {
  return (
    isOff(smoothed[index])
    && isOff(smoothed[index - 1])
    && Math.sign(smoothed[index]) === Math.sign(smoothed[index - 1])
    && sameTarget(frames[index], frames[index - 1])
    && connected(frames[index - 1], frames[index])
  );
}

function spotOf(frames: readonly ReviewFrame[], smoothed: readonly number[], begin: number, end: number, startSec: number): OffSpot | null {
  if (!isOff(smoothed[begin])) {
    return null;
  }
  const run = frames.slice(begin, end);
  const durationSec = run.reduce((sum, frame) => sum + frame.lengthSec, 0);
  if (durationSec + EPSILON < SPOT_MIN_SEC) {
    return null;
  }
  const medianCents = medianOf(smoothed.slice(begin, end));
  return {
    startSec: run[0].sourceSec,
    offsetSec: run[0].sourceSec - startSec,
    durationSec,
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

function detailOf(frames: readonly ReviewFrame[], voicedSec: number): TakeReview['detail'] {
  let onTargetSec = 0;
  let weighted = 0;
  for (const frame of frames) {
    const deviation = frame.deviation ?? 0;
    weighted += Math.abs(deviation) * frame.lengthSec;
    if (Math.abs(deviation) <= ON_TARGET_CENTS) {
      onTargetSec += frame.lengthSec;
    }
  }
  return {
    onTargetPercent: Math.floor((100 * onTargetSec) / voicedSec + EPSILON),
    meanDeviationCents: Math.round(weighted / voicedSec)
  };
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
