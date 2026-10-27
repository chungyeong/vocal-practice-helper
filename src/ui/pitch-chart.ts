import { localizeAppCopy, type AppLocale } from '../i18n/catalog';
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

/** Axis labels named in the locale's note names, each with its letter-octave note. */
export function localizedPitchAxisLabels(viewport: PitchViewport, locale: AppLocale): readonly PitchAxisLabel[] {
  return pitchAxisLabels(viewport).map((label) => ({ ...label, text: localizeAppCopy(locale, label.text) }));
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
