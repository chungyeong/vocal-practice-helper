// Regenerates golden.json for the result-page pitch review.
//
//   node tests/ui/fixtures/result-review-golden/generate.ts
//
// The functions below are a frozen copy of the review implementation in
// src/ui/app.ts and src/ui/pitch-chart.ts at commit d189cd5, before the review
// became linear. They are kept here, unchanged in behaviour, so the golden
// output stays the reference the current implementation must reproduce.
import { writeFileSync } from 'node:fs';

interface GoldenPitch {
  timestampMs?: number;
  note: string;
  cents: number;
  confidence: number;
  voiced: boolean;
}

interface Viewport {
  lowMidi: number;
  highMidi: number;
}

interface TimedPitch extends GoldenPitch {
  timestampMs: number;
}

interface Point {
  x: number;
  y: number;
  timestampMs: number;
  midi: number;
  edge?: 'above' | 'below';
}

const NATURAL_PITCH_CLASSES = [0, 2, 4, 5, 7, 9, 11] as const;

function noteToMidi(note: string): number | null {
  const matched = /^([A-G])([#b]?)(-?\d+)$/.exec(note.replaceAll('♯', '#').replaceAll('♭', 'b'));
  if (!matched) {
    return null;
  }
  const base: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const accidental = matched[2] === '#' ? 1 : matched[2] === 'b' ? -1 : 0;
  return (Number(matched[3]) + 1) * 12 + base[matched[1]] + accidental;
}

function sampleMidi(sample: GoldenPitch): number | null {
  const midi = noteToMidi(sample.note);
  return midi === null ? null : midi + sample.cents / 100;
}

function naturalPitchClassIndex(midi: number): number {
  return NATURAL_PITCH_CLASSES.indexOf(((midi % 12) + 12) % 12 as typeof NATURAL_PITCH_CLASSES[number]);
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

function createPitchViewport(centerMidi = 60): Viewport {
  const lowMidi = naturalMidiAtOrBelow(centerMidi);
  return { lowMidi, highMidi: lowMidi + 12 };
}

function trailingVoicedRun(samples: readonly GoldenPitch[]): readonly GoldenPitch[] {
  const run: GoldenPitch[] = [];
  for (let index = samples.length - 1; index >= 0; index -= 1) {
    const sample = samples[index];
    if (!sample.voiced || sampleMidi(sample) === null) {
      break;
    }
    run.unshift(sample);
  }
  return run;
}

function advancePitchViewport(viewport: Viewport, samples: readonly GoldenPitch[], requiredEdgeFrames = 4): Viewport {
  const run = trailingVoicedRun(samples);
  if (run.length < requiredEdgeFrames) {
    return viewport;
  }
  const recent = run.slice(-requiredEdgeFrames).map(sampleMidi);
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

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function projectPitchWindow(
  samples: readonly TimedPitch[],
  options: { viewport: Viewport; nowMs: number; windowMs: number; width: number; height: number; left: number; top: number }
): { points: Point[] }[] {
  const { width, height, left, top } = options;
  const windowMs = Math.max(1, options.windowMs);
  const windowEndMs = options.nowMs;
  const windowStartMs = windowEndMs - windowMs;
  const segments: { points: Point[] }[] = [];
  let current: Point[] = [];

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
  return segments;
}

function pitchPathMarkup(segments: readonly { points: readonly Point[] }[]): string {
  return segments.map((segment) => {
    if (segment.points.length === 1) {
      const point = segment.points[0];
      if (point.edge) {
        const direction = point.edge === 'above' ? 1 : -1;
        const tip = `${point.x.toFixed(1)},${point.y.toFixed(1)}`;
        const left = `${(point.x - 4).toFixed(1)},${(point.y + 6 * direction).toFixed(1)}`;
        const right = `${(point.x + 4).toFixed(1)},${(point.y + 6 * direction).toFixed(1)}`;
        return `<polygon data-pitch-edge="${point.edge}" points="${tip} ${left} ${right}" fill="currentColor"/>`;
      }
      return `<circle cx="${point.x.toFixed(1)}" cy="${point.y.toFixed(1)}" r="3.5" fill="currentColor"/>`;
    }
    const path = segment.points
      .map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x.toFixed(1)} ${point.y.toFixed(1)}`)
      .join(' ');
    return `<path d="${path}" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>`;
  }).join('');
}

function baseReview(pitches: readonly GoldenPitch[]): { viewports: Viewport[]; curveMarkup: string } {
  const timestamped = pitches.map((pitch, index) => ({ ...pitch, timestampMs: pitch.timestampMs ?? index * 100 }));
  const viewports: Viewport[] = [];
  let viewport = createPitchViewport();
  for (const pitch of timestamped) {
    viewport = advancePitchViewport(viewport, timestamped.slice(0, timestamped.indexOf(pitch) + 1));
    viewports.push(viewport);
  }
  const firstTimestamp = timestamped[0]?.timestampMs ?? 0;
  const lastTimestamp = timestamped.at(-1)?.timestampMs ?? firstTimestamp;
  const segments = projectPitchWindow(timestamped, {
    viewport,
    nowMs: lastTimestamp,
    windowMs: Math.max(1_000, lastTimestamp - firstTimestamp),
    width: 342,
    height: 150,
    left: 48,
    top: 14
  });
  return { viewports, curveMarkup: pitchPathMarkup(segments) };
}

function voiced(timestampMs: number | undefined, note: string, cents = 0): GoldenPitch {
  return { ...(timestampMs === undefined ? {} : { timestampMs }), note, cents, confidence: 0.9, voiced: true };
}

function gap(timestampMs: number | undefined): GoldenPitch {
  return { ...(timestampMs === undefined ? {} : { timestampMs }), note: '—', cents: 0, confidence: 0, voiced: false };
}

// Samples 40 ms apart; with varyCents the cents offset cycles through -8..8.
function timedRun(startMs: number, notes: readonly string[], varyCents = false): GoldenPitch[] {
  return notes.map((note, index) => (
    note === '—' ? gap(startMs + index * 40) : voiced(startMs + index * 40, note, varyCents ? (index % 5) * 4 - 8 : 0)
  ));
}

const fixtures: Record<string, GoldenPitch[]> = {
  empty: [],
  'automatic-up-then-down': timedRun(0, [
    'C4', 'E4', 'G4', 'C5', 'C5', 'C5', 'C5', 'D5', 'D5', 'D5', 'D5', 'E5', '—',
    'G4', 'E4', 'C4', 'A3', 'A3', 'A3', 'A3', 'G3', 'G3', 'G3', 'G3', 'G3', 'F3', 'F3'
  ]),
  'run-broken-within-last-four': timedRun(500, [
    'C5', 'C5', 'C5', '—', 'C5', 'C5', 'C5', 'C5', 'D5', 'D5', 'D5', '—', 'D5', 'D5', 'B2', 'B2', 'B2', '—', 'B2'
  ]),
  'edges-and-jumps': timedRun(1_000, [
    'C4', 'C6', 'D6', 'C4', 'G4', 'C2', 'A#3', 'F#4', 'Bb4', 'C4', 'C#5', 'D#5', 'not-a-note', 'E4'
  ], true),
  'missing-timestamps': [
    voiced(undefined, 'C4'), voiced(undefined, 'E4', 30), gap(undefined), voiced(undefined, 'B4', -20),
    voiced(undefined, 'C5'), voiced(undefined, 'C5'), voiced(undefined, 'C5'), voiced(undefined, 'C5'), voiced(undefined, 'E5')
  ],
  'long-session': timedRun(0, Array.from({ length: 160 }, (_, index) => (
    index % 37 === 36 ? '—' : ['C3', 'E3', 'G3', 'C4', 'E4', 'G4', 'C5', 'E5', 'G5', 'C6'][Math.floor(index / 16) % 10]
  )), true)
};

const golden = Object.fromEntries(
  Object.entries(fixtures).map(([name, samples]) => [name, { samples, ...baseReview(samples) }])
);

writeFileSync(new URL('./golden.json', import.meta.url), `${JSON.stringify(golden, null, 2)}\n`);
