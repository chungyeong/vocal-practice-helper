import {
  advancePitchViewport,
  createFixedPitchViewport,
  createPitchViewport,
  fitPitchViewportToMidi,
  laneNowX,
  localizedPitchAxisLabels,
  pitchAxisLabels,
  projectUpcomingReferenceBlocks,
  projectReferencePitchLine,
  projectPitchWindow,
  replayPitchViewports,
  summarizePitchRange,
  type PitchChartSample,
  type PitchViewport
} from '../../src/ui/pitch-chart';
import type { AppLocale } from '../../src/i18n/catalog';
import type { ReferencePitchEvent } from '../../src/practice/reference-pitch';

function sample(overrides: Partial<PitchChartSample> = {}): PitchChartSample {
  return {
    timestampMs: 0,
    note: 'C4',
    cents: 0,
    voiced: true,
    ...overrides
  };
}

// Frozen copy of advancePitchViewport and its helpers at commit d189cd5 (the
// same base code as fixtures/result-review-golden/generate.ts): the oracle the
// replay must reproduce.
const FROZEN_NATURAL_PITCH_CLASSES = [0, 2, 4, 5, 7, 9, 11] as const;

function frozenNoteToMidi(note: string): number | null {
  const matched = /^([A-G])([#b]?)(-?\d+)$/.exec(note.replaceAll('♯', '#').replaceAll('♭', 'b'));
  if (!matched) {
    return null;
  }
  const base: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const accidental = matched[2] === '#' ? 1 : matched[2] === 'b' ? -1 : 0;
  return (Number(matched[3]) + 1) * 12 + base[matched[1]] + accidental;
}

function frozenSampleMidi(entry: PitchChartSample): number | null {
  const midi = frozenNoteToMidi(entry.note);
  return midi === null ? null : midi + entry.cents / 100;
}

function frozenNaturalPitchClassIndex(midi: number): number {
  return FROZEN_NATURAL_PITCH_CLASSES.indexOf(((midi % 12) + 12) % 12 as typeof FROZEN_NATURAL_PITCH_CLASSES[number]);
}

function frozenNaturalMidiAtOrBelow(midi: number): number {
  let naturalMidi = Math.floor(midi);
  while (frozenNaturalPitchClassIndex(naturalMidi) === -1) {
    naturalMidi -= 1;
  }
  return naturalMidi;
}

function frozenNextNaturalMidi(midi: number): number {
  const naturalMidi = frozenNaturalMidiAtOrBelow(midi);
  const index = frozenNaturalPitchClassIndex(naturalMidi);
  const nextPitchClass = FROZEN_NATURAL_PITCH_CLASSES[(index + 1) % FROZEN_NATURAL_PITCH_CLASSES.length];
  const octave = Math.floor(naturalMidi / 12);
  return (index === FROZEN_NATURAL_PITCH_CLASSES.length - 1 ? octave + 1 : octave) * 12 + nextPitchClass;
}

function frozenPreviousNaturalMidi(midi: number): number {
  const naturalMidi = frozenNaturalMidiAtOrBelow(midi);
  const index = frozenNaturalPitchClassIndex(naturalMidi);
  const previousPitchClass = FROZEN_NATURAL_PITCH_CLASSES[(index + FROZEN_NATURAL_PITCH_CLASSES.length - 1) % FROZEN_NATURAL_PITCH_CLASSES.length];
  const octave = Math.floor(naturalMidi / 12);
  return (index === 0 ? octave - 1 : octave) * 12 + previousPitchClass;
}

function frozenCreatePitchViewport(centerMidi = 60): PitchViewport {
  const lowMidi = frozenNaturalMidiAtOrBelow(centerMidi);
  return { lowMidi, highMidi: lowMidi + 12 };
}

function frozenTrailingVoicedRun(samples: readonly PitchChartSample[]): readonly PitchChartSample[] {
  const run: PitchChartSample[] = [];
  for (let index = samples.length - 1; index >= 0; index -= 1) {
    const entry = samples[index];
    if (!entry.voiced || frozenSampleMidi(entry) === null) {
      break;
    }
    run.unshift(entry);
  }
  return run;
}

function frozenAdvancePitchViewport(viewport: PitchViewport, samples: readonly PitchChartSample[], requiredEdgeFrames = 4): PitchViewport {
  const run = frozenTrailingVoicedRun(samples);
  if (run.length < requiredEdgeFrames) {
    return viewport;
  }
  const recent = run.slice(-requiredEdgeFrames).map(frozenSampleMidi);
  if (recent.some((midi) => midi === null)) {
    return viewport;
  }
  const midi = recent as number[];
  if (midi.every((value) => value >= viewport.highMidi)) {
    const lowMidi = frozenNextNaturalMidi(viewport.lowMidi);
    return { lowMidi, highMidi: lowMidi + 12 };
  }
  if (midi.every((value) => value <= viewport.lowMidi)) {
    const lowMidi = frozenPreviousNaturalMidi(viewport.lowMidi);
    return { lowMidi, highMidi: lowMidi + 12 };
  }
  return viewport;
}

describe('pitch chart projection', () => {
  it('keeps silence as a time-based visual gap instead of connecting unrelated voiced notes', () => {
    const projection = projectPitchWindow([
      sample({ timestampMs: 0, note: 'C4' }),
      sample({ timestampMs: 100, note: '—', voiced: false }),
      sample({ timestampMs: 200, note: 'E4' })
    ], { viewport: createPitchViewport(60), nowMs: 200, windowMs: 1_000 });

    expect(projection.segments).toHaveLength(2);
    expect(projection.segments.every((segment) => segment.points.length === 1)).toBe(true);
  });

  it('starts a new segment across a five-semitone jump', () => {
    const projection = projectPitchWindow([
      sample({ timestampMs: 0, note: 'G4' }),
      sample({ timestampMs: 80, note: 'C5' })
    ], { viewport: createPitchViewport(60), nowMs: 80, windowMs: 1_000 });

    expect(projection.segments.map((segment) => segment.points.length)).toEqual([1, 1]);
  });

  it('renders consecutive out-of-range samples as isolated directional edge markers', () => {
    const projection = projectPitchWindow([
      sample({ timestampMs: 0, note: 'G4' }),
      sample({ timestampMs: 40, note: 'D5' }),
      sample({ timestampMs: 80, note: 'E5' }),
      sample({ timestampMs: 120, note: 'F4' }),
      sample({ timestampMs: 160, note: 'B3' }),
      sample({ timestampMs: 200, note: 'A3' })
    ], {
      viewport: createFixedPitchViewport(72),
      nowMs: 200,
      windowMs: 1_000,
      height: 100,
      top: 10
    });

    expect(projection.segments.map((segment) => segment.points.length)).toEqual([1, 1, 1, 1, 1, 1]);
    expect(projection.segments.map((segment) => segment.points[0]?.edge ?? null)).toEqual([
      null,
      'above',
      'above',
      null,
      'below',
      'below'
    ]);
    expect(projection.segments[1]?.points[0]?.y).toBe(10);
    expect(projection.segments[4]?.points[0]?.y).toBe(110);
  });

  it('projects held, transposed reference notes from source time without bridging unavailable source time', () => {
    const projection = projectReferencePitchLine([
      { ...sample({ timestampMs: 0, note: 'C4' }), sourceTimeSec: 1 },
      { ...sample({ timestampMs: 100, note: '—', voiced: false }), sourceTimeSec: null },
      { ...sample({ timestampMs: 200, note: 'E4' }), sourceTimeSec: 4 }
    ], [
      { timeSec: 0, midi: 60 },
      { timeSec: 3, midi: 64 }
    ], -2, { viewport: createPitchViewport(60), nowMs: 200, windowMs: 1_000 });

    expect(projection.segments).toHaveLength(2);
    expect(projection.segments.map((segment) => segment.points[0]?.midi)).toEqual([58, 62]);
  });

  it('keeps a low-confidence automatic-analysis gap out of the practice reference curve', () => {
    const projection = projectReferencePitchLine([
      { ...sample({ timestampMs: 0 }), sourceTimeSec: 0.05 },
      { ...sample({ timestampMs: 100 }), sourceTimeSec: 0.2 },
      { ...sample({ timestampMs: 200 }), sourceTimeSec: 0.35 }
    ], [
      { timeSec: 0, midi: 60, origin: 'analysis' },
      { timeSec: 0.15, midi: null, origin: 'analysis' },
      { timeSec: 0.3, midi: 64, origin: 'analysis' }
    ], 0, { viewport: createPitchViewport(60), nowMs: 200, windowMs: 1_000 });

    expect(projection.segments).toHaveLength(2);
    expect(projection.segments.map((segment) => segment.points[0]?.midi)).toEqual([60, 64]);
  });

  it('keeps a compact one-octave natural-note axis with semitone ticks', () => {
    const labels = pitchAxisLabels(createPitchViewport(60));

    expect(labels.map((label) => label.text)).toEqual(['도', '레', '미', '파', '솔', '라', '시', '도']);
    expect(labels[0]).toMatchObject({ midi: 60, note: 'C4' });
    expect(labels.at(-1)).toMatchObject({ midi: 72, note: 'C5' });
    expect(labels).toHaveLength(8);
  });

  it('moves the eight-note window by one natural note after a pitch remains at the viewport edge', () => {
    const viewport = createPitchViewport(60);
    const edgeSamples = [0, 100, 200, 300].map((timestampMs) => sample({ timestampMs, note: 'C5' }));

    expect(advancePitchViewport(viewport, edgeSamples)).toEqual({ lowMidi: 62, highMidi: 74 });
    expect(advancePitchViewport(viewport, edgeSamples.slice(0, 3))).toEqual(viewport);
  });

  it('moves the viewport by adjacent natural notes until a transposed reference is visible', () => {
    expect(fitPitchViewportToMidi(createPitchViewport(60), 58)).toEqual({ lowMidi: 57, highMidi: 69 });
  });

  it('places the selected practice high note at the fixed chart top', () => {
    const viewport = createFixedPitchViewport(72);

    expect(viewport).toEqual({ lowMidi: 60, highMidi: 72 });
    expect(pitchAxisLabels(viewport).map((label) => label.note)).toEqual(['C4', 'D4', 'E4', 'F4', 'G4', 'A4', 'B4', 'C5']);
  });

  it('keeps consecutive natural-note labels when the window has moved from do to re', () => {
    const labels = pitchAxisLabels({ lowMidi: 62, highMidi: 74 });

    expect(labels.map((label) => label.text)).toEqual(['레', '미', '파', '솔', '라', '시', '도', '레']);
    expect(labels.map((label) => label.note)).toEqual(['D4', 'E4', 'F4', 'G4', 'A4', 'B4', 'C5', 'D5']);
  });

  it('retains detected low and high notes for the practice and result summaries', () => {
    expect(summarizePitchRange([
      sample({ note: 'G3' }),
      sample({ timestampMs: 100, note: '—', voiced: false }),
      sample({ timestampMs: 200, note: 'D5' })
    ])).toEqual({ lowNote: 'G3', highNote: 'D5' });
  });

  // C4 to C5 as each locale's catalog names the natural notes, always with the
  // letter-octave note beside it.
  const EXPECTED_C4_C5_AXIS: Readonly<Record<AppLocale, readonly string[]>> = {
    ko: ['도', '레', '미', '파', '솔', '라', '시', '도'],
    en: ['C', 'D', 'E', 'F', 'G', 'A', 'B', 'C'],
    ja: ['ド', 'レ', 'ミ', 'ファ', 'ソ', 'ラ', 'シ', 'ド'],
    'zh-CN': ['C', 'D', 'E', 'F', 'G', 'A', 'B', 'C'],
    'zh-TW': ['C', 'D', 'E', 'F', 'G', 'A', 'B', 'C'],
    es: ['Do', 'Re', 'Mi', 'Fa', 'Sol', 'La', 'Si', 'Do']
  };

  it.each(Object.entries(EXPECTED_C4_C5_AXIS) as [AppLocale, readonly string[]][])(
    'names the C4-C5 axis in %s with the letter-octave note',
    (locale, expectedNames) => {
      const labels = localizedPitchAxisLabels(createPitchViewport(60), locale);

      expect(labels.map((label) => label.text)).toEqual(expectedNames);
      expect(labels.map((label) => label.note)).toEqual(['C4', 'D4', 'E4', 'F4', 'G4', 'A4', 'B4', 'C5']);
      expect(labels.map((label) => label.midi)).toEqual([60, 62, 64, 65, 67, 69, 71, 72]);
    }
  );

  it('replays the viewport after every sample exactly like the base code advancing over each growing prefix', () => {
    const notes = ['C4', 'C5', 'C5', 'C5', 'C5', 'D5', 'D5', 'D5', 'D5', '—', 'E5', 'E5', 'E5', 'C3', 'C3', 'C3', 'C3', 'C3', 'A2', 'A2', 'A2', 'A2'];
    const samples = notes.map((note, index) => sample({ timestampMs: index * 50, note, voiced: note !== '—' }));
    const expected: PitchViewport[] = [];
    let viewport = frozenCreatePitchViewport();
    samples.forEach((_, index) => {
      viewport = frozenAdvancePitchViewport(viewport, samples.slice(0, index + 1));
      expected.push(viewport);
    });

    const replayed = replayPitchViewports(samples);

    expect(replayed).toEqual(expected);
    expect(new Set(replayed.map((entry) => entry.lowMidi)).size).toBeGreaterThan(3);
  });

  it('looks up each windowed reference sample in the sorted events instead of scanning them', () => {
    const events = Array.from({ length: 4_096 }, (_, index): ReferencePitchEvent => ({ timeSec: index * 0.05, midi: 55 + (index % 12) }));
    let reads = 0;
    const countedEvents = new Proxy(events, {
      get(target, property, receiver) {
        if (typeof property === 'string' && /^\d+$/.test(property)) {
          reads += 1;
        }
        return Reflect.get(target, property, receiver);
      }
    });
    const samples = Array.from({ length: 64 }, (_, index) => ({
      ...sample({ timestampMs: index * 10 }),
      sourceTimeSec: 150 + index * 0.4
    }));

    const projection = projectReferencePitchLine(samples, countedEvents, 0, { viewport: createPitchViewport(55), nowMs: 630, windowMs: 1_000 });

    expect(projection.segments.flatMap((segment) => segment.points)).toHaveLength(samples.length);
    expect(reads).toBeLessThanOrEqual(samples.length * (Math.ceil(Math.log2(events.length)) + 4));
  });
});

// Redesign 2026-11 §5-1 R1-1 lane: the now line sits at two thirds of the lane width; on its right the next
// 3 s of the transport's time show the reference notes as blocks, at the applied tempo and key, stopping at
// the section end.
describe('the lane future window', () => {
  const frame = { left: 0, top: 0, width: 300, height: 120 };
  const viewport: PitchViewport = { lowMidi: 60, highMidi: 72 };
  const events: ReferencePitchEvent[] = [
    { timeSec: 0, midi: 60 },
    { timeSec: 1, midi: 62 },
    { timeSec: 2.5, midi: 64 },
    { timeSec: 4, midi: null },
    { timeSec: 5, midi: 65 }
  ];
  const project = (overrides: Partial<Parameters<typeof projectUpcomingReferenceBlocks>[1]> = {}) => projectUpcomingReferenceBlocks(events, {
    sourceTimeSec: 0.5,
    rangeEndSec: 10,
    semitoneShift: 0,
    tempoRate: 1,
    viewport,
    frame,
    ...overrides
  });
  const rounded = (blocks: ReturnType<typeof projectUpcomingReferenceBlocks>) => blocks.map((block) => ({
    midi: block.midi,
    x: Number(block.x.toFixed(3)),
    width: Number(block.width.toFixed(3)),
    y: Number(block.y.toFixed(3))
  }));

  it('puts the now line at two thirds of the width', () => {
    expect(laneNowX(frame)).toBe(200);
    expect(laneNowX({ left: 60, top: 8, width: 288, height: 300 })).toBe(252);
  });

  it('draws one block per held note for the next 3 s at tempo 100%', () => {
    expect(rounded(project())).toEqual([
      { midi: 60, x: 200, width: 16.667, y: 120 },
      { midi: 62, x: 216.667, width: 50, y: 100 },
      { midi: 64, x: 266.667, width: 33.333, y: 80 }
    ]);
  });

  it('covers only 1.5 s of the source in the same 3 s at tempo 50%, each note twice as wide', () => {
    expect(rounded(project({ tempoRate: 0.5 }))).toEqual([
      { midi: 60, x: 200, width: 33.333, y: 120 },
      { midi: 62, x: 233.333, width: 66.667, y: 100 }
    ]);
  });

  it('stops at the section end instead of wrapping to its start', () => {
    expect(rounded(project({ rangeEndSec: 1.2 }))).toEqual([
      { midi: 60, x: 200, width: 16.667, y: 120 },
      { midi: 62, x: 216.667, width: 6.667, y: 100 }
    ]);
    expect(project({ sourceTimeSec: 10, rangeEndSec: 10 })).toEqual([]);
  });

  it('shifts the blocks by the applied key and marks a note outside the chart at its edge', () => {
    expect(rounded(project({ semitoneShift: 2 })).map((block) => block.midi)).toEqual([62, 64, 66]);
    const high = project({ semitoneShift: 12 });
    expect(high.map((block) => [block.midi, block.y, block.edge])).toEqual([[72, 0, undefined], [74, 0, 'above'], [76, 0, 'above']]);
  });

  it('draws nothing in a gap and resumes after it', () => {
    expect(rounded(project({ sourceTimeSec: 3.9 })).map((block) => block.midi)).toEqual([64, 65]);
    expect(project({ sourceTimeSec: 4.2 })[0]?.x).toBeCloseTo(200 + (0.8 * 100) / 3, 3);
  });

  // Redesign §5-1 R1-1: one block per note, so an analysis reference that repeats a note at every frame is one block.
  it('joins consecutive events of the same note into one block, but not across a gap or another note', () => {
    const frames: ReferencePitchEvent[] = [
      { timeSec: 0, midi: 60, origin: 'analysis' },
      { timeSec: 0.05, midi: 60, origin: 'analysis' },
      { timeSec: 0.1, midi: 60, origin: 'analysis' },
      { timeSec: 0.6, midi: 62, origin: 'analysis' },
      { timeSec: 0.65, midi: 62, origin: 'analysis' },
      { timeSec: 1, midi: null, origin: 'analysis' },
      { timeSec: 1.2, midi: 62, origin: 'analysis' },
      { timeSec: 1.5, midi: 60, origin: 'analysis' },
      { timeSec: 1.8, midi: 62, origin: 'analysis' }
    ];
    const blocks = projectUpcomingReferenceBlocks(frames, { sourceTimeSec: 0, rangeEndSec: 2, semitoneShift: 0, tempoRate: 1, viewport, frame });

    expect(rounded(blocks)).toEqual([
      { midi: 60, x: 200, width: 20, y: 120 },
      { midi: 62, x: 220, width: 13.333, y: 100 },
      { midi: 62, x: 240, width: 10, y: 100 },
      { midi: 60, x: 250, width: 10, y: 120 },
      { midi: 62, x: 260, width: 6.667, y: 100 }
    ]);
  });
});
