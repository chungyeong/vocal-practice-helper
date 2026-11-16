import { heldReferenceMidiAt, type ReferencePitchEvent } from '../practice/reference-pitch';

export interface PitchChartSample {
  timestampMs: number;
  note: string;
  cents: number;
  voiced: boolean;
}

export interface PitchViewport {
  lowMidi: number;
  highMidi: number;
}

export interface PitchAxisLabel {
  midi: number;
  note: string;
  text: string;
}

export interface PitchChartPoint {
  x: number;
  y: number;
  timestampMs: number;
  midi: number;
  edge?: 'above' | 'below';
}

export interface PitchChartProjection {
  segments: readonly { points: readonly PitchChartPoint[] }[];
  windowStartMs: number;
  windowEndMs: number;
}

export interface SourceTimedPitchSample extends PitchChartSample {
  sourceTimeSec: number | null;
}

export interface PitchChartOptions {
  viewport: PitchViewport;
  nowMs: number;
  windowMs: number;
  width?: number;
  height?: number;
  left?: number;
  top?: number;
}

export interface PitchRangeSummary {
  lowNote: string | null;
  highNote: string | null;
}

const NATURAL_PITCH_CLASSES = [0, 2, 4, 5, 7, 9, 11] as const;
const NATURAL_LABELS = ['도', '레', '미', '파', '솔', '라', '시'] as const;

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

// A pitch must stay at a viewport edge for this many voiced frames to move it.
const VIEWPORT_EDGE_FRAMES = 4;

export function createPitchViewport(centerMidi = 60): PitchViewport {
  const lowMidi = naturalMidiAtOrBelow(centerMidi);
  return { lowMidi, highMidi: lowMidi + 12 };
}

export function createFixedPitchViewport(highestMidi: number): PitchViewport {
  const chartTopMidi = naturalMidiAtOrBelow(highestMidi);
  return { lowMidi: chartTopMidi - 12, highMidi: chartTopMidi };
}

export function advancePitchViewport(
  viewport: PitchViewport,
  samples: readonly PitchChartSample[],
  requiredEdgeFrames = VIEWPORT_EDGE_FRAMES
): PitchViewport {
  const run = trailingVoicedRun(samples, requiredEdgeFrames);
  if (run.length < requiredEdgeFrames) {
    return viewport;
  }
  const recent = run.map(sampleMidi);
  if (recent.some((midi) => midi === null)) {
    return viewport;
  }
  const midi = recent as number[];
  if (midi.every((value) => value >= viewport.highMidi)) {
    const lowMidi = nextNaturalMidi(viewport.lowMidi);
    return { lowMidi, highMidi: lowMidi + 12 };
  }
  if (midi.every((value) => value <= viewport.lowMidi)) {
    const lowMidi = previousNaturalMidi(viewport.lowMidi);
    return { lowMidi, highMidi: lowMidi + 12 };
  }
  return viewport;
}

/**
 * Replays the automatic viewport over a recording and returns the viewport
 * after each sample. Each step sees only the last frames that can move the
 * viewport, so the replay is linear in the number of samples.
 */
export function replayPitchViewports(
  samples: readonly PitchChartSample[],
  initial: PitchViewport = createPitchViewport()
): PitchViewport[] {
  const viewports: PitchViewport[] = [];
  let viewport = initial;
  for (let index = 0; index < samples.length; index += 1) {
    viewport = advancePitchViewport(viewport, samples.slice(Math.max(0, index + 1 - VIEWPORT_EDGE_FRAMES), index + 1));
    viewports.push(viewport);
  }
  return viewports;
}

export function fitPitchViewportToMidi(viewport: PitchViewport, midi: number): PitchViewport {
  let lowMidi = viewport.lowMidi;
  while (midi < lowMidi) {
    lowMidi = previousNaturalMidi(lowMidi);
  }
  while (midi > lowMidi + 12) {
    lowMidi = nextNaturalMidi(lowMidi);
  }
  return { lowMidi, highMidi: lowMidi + 12 };
}

export function pitchAxisLabels(viewport: PitchViewport): readonly PitchAxisLabel[] {
  const labels: PitchAxisLabel[] = [];
  let midi = naturalMidiAtOrBelow(viewport.lowMidi);
  for (let index = 0; index < 8; index += 1) {
    labels.push({ midi, note: midiToNote(midi), text: NATURAL_LABELS[naturalPitchClassIndex(midi)] });
    midi = nextNaturalMidi(midi);
  }
  return labels;
}

export function projectPitchWindow(
  samples: readonly PitchChartSample[],
  options: PitchChartOptions
): PitchChartProjection {
  const width = options.width ?? 320;
  const height = options.height ?? 180;
  const left = options.left ?? 0;
  const top = options.top ?? 0;
  const windowMs = Math.max(1, options.windowMs);
  const windowEndMs = options.nowMs;
  const windowStartMs = windowEndMs - windowMs;
  const segments: { points: PitchChartPoint[] }[] = [];
  let current: PitchChartPoint[] = [];

  for (const sample of samples) {
    if (sample.timestampMs < windowStartMs || sample.timestampMs > windowEndMs) {
      continue;
    }
    const midi = sampleMidi(sample);
    if (!sample.voiced || midi === null) {
      if (current.length > 0) {
        segments.push({ points: current });
        current = [];
      }
      continue;
    }
    const x = left + ((sample.timestampMs - windowStartMs) / windowMs) * width;
    if (midi < options.viewport.lowMidi || midi > options.viewport.highMidi) {
      if (current.length > 0) {
        segments.push({ points: current });
        current = [];
      }
      const edge = midi > options.viewport.highMidi ? 'above' : 'below';
      segments.push({
        points: [{
          x: clamp(x, left, left + width),
          y: edge === 'above' ? top : top + height,
          timestampMs: sample.timestampMs,
          midi,
          edge
        }]
      });
      continue;
    }
    const previousMidi = current.at(-1)?.midi;
    if (previousMidi !== undefined && Math.abs(midi - previousMidi) >= 5) {
      segments.push({ points: current });
      current = [];
    }
    const normalized = (midi - options.viewport.lowMidi) / (options.viewport.highMidi - options.viewport.lowMidi);
    const y = top + height - normalized * height;
    current.push({ x: clamp(x, left, left + width), y: clamp(y, top, top + height), timestampMs: sample.timestampMs, midi });
  }
  if (current.length > 0) {
    segments.push({ points: current });
  }
  return { segments, windowStartMs, windowEndMs };
}

export function projectReferencePitchLine(
  samples: readonly SourceTimedPitchSample[],
  events: readonly ReferencePitchEvent[],
  semitoneShift: number,
  options: PitchChartOptions
): PitchChartProjection {
  const width = options.width ?? 320;
  const height = options.height ?? 180;
  const left = options.left ?? 0;
  const top = options.top ?? 0;
  const windowMs = Math.max(1, options.windowMs);
  const windowEndMs = options.nowMs;
  const windowStartMs = windowEndMs - windowMs;
  const segments: { points: PitchChartPoint[] }[] = [];
  let current: PitchChartPoint[] = [];

  for (const sample of samples) {
    if (sample.timestampMs < windowStartMs || sample.timestampMs > windowEndMs) {
      continue;
    }

    const midi = heldReferenceMidiAt(events, sample.sourceTimeSec, semitoneShift);
    if (midi === null) {
      if (current.length > 0) {
        segments.push({ points: current });
        current = [];
      }
      continue;
    }

    const x = left + ((sample.timestampMs - windowStartMs) / windowMs) * width;
    const normalized = (midi - options.viewport.lowMidi) / (options.viewport.highMidi - options.viewport.lowMidi);
    const y = top + height - normalized * height;
    current.push({ x: clamp(x, left, left + width), y: clamp(y, top, top + height), timestampMs: sample.timestampMs, midi });
  }

  if (current.length > 0) {
    segments.push({ points: current });
  }
  return { segments, windowStartMs, windowEndMs };
}

/** The plotting area of the practice lane, in the lane's own pixels. */
export interface LaneFrame {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The share of the lane width left of the now line, where the voice so far is drawn (redesign §5-1 R1-1). */
const LANE_NOW_RATIO = 2 / 3;
/** The wall-clock time the lane shows left of the now line. */
export const LANE_PAST_MS = 6_000;
/** The wall-clock time the lane shows right of the now line: the next 3 s (redesign §5-1, "the next 2–3 s"). */
export const LANE_FUTURE_MS = 3_000;

export function laneNowX(frame: LaneFrame): number {
  return frame.left + frame.width * LANE_NOW_RATIO;
}

/** A held reference note drawn right of the now line. */
export interface UpcomingReferenceBlock {
  x: number;
  y: number;
  width: number;
  midi: number;
  edge?: 'above' | 'below';
}

export interface UpcomingReferenceOptions {
  /** The source position playing now. */
  sourceTimeSec: number;
  /** The section end: the blocks stop there instead of wrapping to the section start. */
  rangeEndSec: number;
  /** The key the transport plays at now, not a queued one. */
  semitoneShift: number;
  /** The tempo the transport plays at now: source seconds per wall-clock second. */
  tempoRate: number;
  viewport: PitchViewport;
  frame: LaneFrame;
}

/**
 * Projects the reference notes held in the next LANE_FUTURE_MS of playback right of the now line, one block
 * per held note. A note holds from its event until the next event, and consecutive events of the same note
 * (an analysis reference repeats its note every frame) make one block; a gap event (no MIDI) draws nothing. The
 * source time covered is the wall-clock window times the tempo, cut at the section end. A note outside the
 * viewport is drawn at the chart edge and marked with that edge. Events must be in time order with any
 * non-finite times after the finite ones (the order the store returns); the note held now is found by a
 * binary search and only the events inside the window are read after it.
 */
export function projectUpcomingReferenceBlocks(
  events: readonly ReferencePitchEvent[],
  options: UpcomingReferenceOptions
): UpcomingReferenceBlock[] {
  const { frame, viewport, sourceTimeSec, tempoRate } = options;
  if (!Number.isFinite(sourceTimeSec) || !(tempoRate > 0)) {
    return [];
  }
  const nowX = laneNowX(frame);
  const pixelsPerSourceSec = (frame.left + frame.width - nowX) / (LANE_FUTURE_MS / 1_000) / tempoRate;
  const windowEndSec = Math.min(sourceTimeSec + (LANE_FUTURE_MS / 1_000) * tempoRate, options.rangeEndSec);
  const blocks: UpcomingReferenceBlock[] = [];
  // The note the previous event drew, whose block the next event extends when it holds the same note.
  let drawnMidi: number | null = null;
  let index = Math.max(0, lastEventIndexAtOrBefore(events, sourceTimeSec));
  let timeSec = events[index]?.timeSec ?? Number.NaN;
  while (index < events.length && Number.isFinite(timeSec) && timeSec < windowEndSec) {
    const event = events[index];
    const nextTimeSec = events[index + 1]?.timeSec ?? Number.POSITIVE_INFINITY;
    const startSec = Math.max(timeSec, sourceTimeSec);
    const endSec = Math.min(Number.isFinite(nextTimeSec) ? nextTimeSec : Number.POSITIVE_INFINITY, windowEndSec);
    const midi = event.midi === null ? null : event.midi + options.semitoneShift;
    const previous = blocks.at(-1);
    if (midi === null || endSec <= startSec) {
      drawnMidi = null;
    } else if (previous && drawnMidi === midi) {
      previous.width += (endSec - startSec) * pixelsPerSourceSec;
    } else {
      const normalized = (midi - viewport.lowMidi) / (viewport.highMidi - viewport.lowMidi);
      const edge = midi > viewport.highMidi ? 'above' : midi < viewport.lowMidi ? 'below' : undefined;
      blocks.push({
        x: nowX + (startSec - sourceTimeSec) * pixelsPerSourceSec,
        y: clamp(frame.top + frame.height - normalized * frame.height, frame.top, frame.top + frame.height),
        width: (endSec - startSec) * pixelsPerSourceSec,
        midi,
        ...(edge ? { edge } : {})
      });
      drawnMidi = midi;
    }
    index += 1;
    timeSec = nextTimeSec;
  }
  return blocks;
}

export interface ReviewGraphInput {
  /** The section A and B in song source seconds: the x axis runs from A to B. */
  startSec: number;
  endSec: number;
  /** Reference notes of the take with the key added, clipped to the section. */
  referenceNotes: readonly { startSec: number; endSec: number; midi: number }[];
  /** The sung pitch, one array per connected stretch. */
  curve: readonly (readonly { sourceSec: number; midi: number }[])[];
  /** The off-target spots whose start gets a circle. */
  spots: readonly { startSec: number; medianCents: number; targetMidi: number; direction: 'high' | 'low' }[];
}

export interface ReviewGraphGeometry {
  lowMidi: number;
  highMidi: number;
  xAt(sourceSec: number): number;
  yAt(midi: number): number;
  referenceBars: { x: number; y: number; width: number; height: number; midi: number }[];
  curve: { points: { x: number; y: number }[] }[];
  spotMarks: { x: number; y: number; direction: 'high' | 'low' }[];
  /** Up to four natural notes to label on the vertical axis. */
  axis: { midi: number; y: number }[];
}

const REVIEW_MIN_SPAN_SEMITONES = 6;
const REVIEW_MAX_AXIS_LABELS = 4;

/**
 * Lays out the take review graph (redesign §6 R3-2): the section time from A across the frame, a vertical range
 * that holds the curve, the reference bars and the spot marks with a semitone of room, at least six semitones tall.
 */
export function projectReviewGraph(input: ReviewGraphInput, frame: LaneFrame): ReviewGraphGeometry {
  const spotMidis = input.spots.map((spot) => spot.targetMidi + spot.medianCents / 100);
  const midis = [...input.curve.flat().map((point) => point.midi), ...input.referenceNotes.flatMap((note) => [note.midi - 0.5, note.midi + 0.5]), ...spotMidis];
  const { lowMidi, highMidi } = reviewGraphRange(midis);
  const durationSec = Math.max(1e-9, input.endSec - input.startSec);
  const xAt = (sourceSec: number) => frame.left + clamp((sourceSec - input.startSec) / durationSec, 0, 1) * frame.width;
  const yAt = (midi: number) => frame.top + frame.height - ((midi - lowMidi) / (highMidi - lowMidi)) * frame.height;
  return {
    lowMidi,
    highMidi,
    xAt,
    yAt,
    referenceBars: input.referenceNotes.map((note) => ({
      x: xAt(note.startSec),
      y: yAt(note.midi + 0.5),
      width: xAt(note.endSec) - xAt(note.startSec),
      height: yAt(note.midi - 0.5) - yAt(note.midi + 0.5),
      midi: note.midi
    })),
    curve: input.curve.map((run) => ({ points: run.map((point) => ({ x: xAt(point.sourceSec), y: yAt(point.midi) })) })),
    spotMarks: input.spots.map((spot) => ({ x: xAt(spot.startSec), y: yAt(spot.targetMidi + spot.medianCents / 100), direction: spot.direction })),
    axis: reviewGraphAxis(lowMidi, highMidi, yAt)
  };
}

export interface CompareGraphInput {
  startSec: number;
  endSec: number;
  referenceNotes: readonly { startSec: number; endSec: number; midi: number }[];
  nowCurve: readonly (readonly { sourceSec: number; midi: number }[])[];
  thenCurve: readonly (readonly { sourceSec: number; midi: number }[])[];
}

export interface CompareGraphGeometry extends Omit<ReviewGraphGeometry, 'curve' | 'spotMarks'> {
  nowCurve: { points: { x: number; y: number }[] }[];
  thenCurve: { points: { x: number; y: number }[] }[];
}

/**
 * Lays out the comparison of two takes (redesign §6 R3-3): the same axes as the take review graph, with both curves
 * placed by their own song times so a different tempo still puts the same place of the song at the same x.
 */
export function projectCompareGraph(input: CompareGraphInput, frame: LaneFrame): CompareGraphGeometry {
  const laid = projectReviewGraph({ startSec: input.startSec, endSec: input.endSec, referenceNotes: input.referenceNotes, curve: [...input.nowCurve, ...input.thenCurve], spots: [] }, frame);
  const { curve, spotMarks: _marks, ...axes } = laid;
  return { ...axes, nowCurve: curve.slice(0, input.nowCurve.length), thenCurve: curve.slice(input.nowCurve.length) };
}

/** A whole-semitone range around the pitches, a semitone of room each side, at least six semitones tall. */
function reviewGraphRange(midis: readonly number[]): { lowMidi: number; highMidi: number } {
  const finite = midis.filter(Number.isFinite);
  if (finite.length === 0) {
    return { lowMidi: 57, highMidi: 63 };
  }
  let lowMidi = Math.floor(Math.min(...finite)) - 1;
  let highMidi = Math.ceil(Math.max(...finite)) + 1;
  const missing = REVIEW_MIN_SPAN_SEMITONES - (highMidi - lowMidi);
  if (missing > 0) {
    lowMidi -= Math.floor(missing / 2);
    highMidi += Math.ceil(missing / 2);
  }
  return { lowMidi, highMidi };
}

function reviewGraphAxis(lowMidi: number, highMidi: number, yAt: (midi: number) => number): { midi: number; y: number }[] {
  const naturals: number[] = [];
  for (let midi = Math.ceil(lowMidi); midi <= highMidi; midi += 1) {
    if (naturalPitchClassIndex(midi) !== -1) {
      naturals.push(midi);
    }
  }
  let step = 1;
  while (Math.ceil(naturals.length / step) > REVIEW_MAX_AXIS_LABELS) {
    step += 1;
  }
  return naturals.filter((_, index) => index % step === 0).map((midi) => ({ midi, y: yAt(midi) }));
}

/** The index of the last finite-time event at or before the time, or -1 when every event is later. */
function lastEventIndexAtOrBefore(events: readonly ReferencePitchEvent[], timeSec: number): number {
  let low = 0;
  let high = events.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    const eventTimeSec = events[middle].timeSec;
    if (Number.isFinite(eventTimeSec) && eventTimeSec <= timeSec) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low - 1;
}

export function summarizePitchRange(samples: readonly PitchChartSample[]): PitchRangeSummary {
  const voiced = samples
    .map((sample) => ({ sample, midi: sampleMidi(sample) }))
    .filter((entry): entry is { sample: PitchChartSample; midi: number } => entry.sample.voiced && entry.midi !== null);
  if (voiced.length === 0) {
    return { lowNote: null, highNote: null };
  }
  let low = voiced[0];
  let high = voiced[0];
  for (const entry of voiced.slice(1)) {
    if (entry.midi < low.midi) {
      low = entry;
    }
    if (entry.midi > high.midi) {
      high = entry;
    }
  }
  return { lowNote: low.sample.note, highNote: high.sample.note };
}

export function midiToNote(midi: number): string {
  const rounded = Math.round(midi);
  return `${NOTE_NAMES[((rounded % 12) + 12) % 12]}${Math.floor(rounded / 12) - 1}`;
}

export function noteToMidi(note: string): number | null {
  const matched = /^([A-G])([#b]?)(-?\d+)$/.exec(note.replaceAll('♯', '#').replaceAll('♭', 'b'));
  if (!matched) {
    return null;
  }
  const base: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const accidental = matched[2] === '#' ? 1 : matched[2] === 'b' ? -1 : 0;
  return (Number(matched[3]) + 1) * 12 + base[matched[1]] + accidental;
}

// The trailing voiced run, up to its last `limit` samples.
function trailingVoicedRun(samples: readonly PitchChartSample[], limit: number): readonly PitchChartSample[] {
  const run: PitchChartSample[] = [];
  for (let index = samples.length - 1; index >= 0 && run.length < limit; index -= 1) {
    const sample = samples[index];
    if (!sample.voiced || sampleMidi(sample) === null) {
      break;
    }
    run.unshift(sample);
  }
  return run;
}

function sampleMidi(sample: PitchChartSample): number | null {
  const midi = noteToMidi(sample.note);
  return midi === null ? null : midi + sample.cents / 100;
}

function naturalMidiAtOrBelow(midi: number): number {
  let naturalMidi = Math.floor(midi);
  while (naturalPitchClassIndex(naturalMidi) === -1) {
    naturalMidi -= 1;
  }
  return naturalMidi;
}

function nextNaturalMidi(midi: number): number {
  const naturalMidi = naturalMidiAtOrBelow(midi);
  const index = naturalPitchClassIndex(naturalMidi);
  const nextPitchClass = NATURAL_PITCH_CLASSES[(index + 1) % NATURAL_PITCH_CLASSES.length];
  const octave = Math.floor(naturalMidi / 12);
  return (index === NATURAL_PITCH_CLASSES.length - 1 ? octave + 1 : octave) * 12 + nextPitchClass;
}

function previousNaturalMidi(midi: number): number {
  const naturalMidi = naturalMidiAtOrBelow(midi);
  const index = naturalPitchClassIndex(naturalMidi);
  const previousPitchClass = NATURAL_PITCH_CLASSES[(index + NATURAL_PITCH_CLASSES.length - 1) % NATURAL_PITCH_CLASSES.length];
  const octave = Math.floor(naturalMidi / 12);
  return (index === 0 ? octave - 1 : octave) * 12 + previousPitchClass;
}

function naturalPitchClassIndex(midi: number): number {
  return NATURAL_PITCH_CLASSES.indexOf(((midi % 12) + 12) % 12 as typeof NATURAL_PITCH_CLASSES[number]);
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
