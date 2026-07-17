import {
  advancePitchViewport,
  createFixedPitchViewport,
  createPitchViewport,
  fitPitchViewportToMidi,
  pitchAxisLabels,
  projectReferencePitchLine,
  projectPitchWindow,
  summarizePitchRange,
  type PitchChartSample
} from '../../src/ui/pitch-chart';

function sample(overrides: Partial<PitchChartSample> = {}): PitchChartSample {
  return {
    timestampMs: 0,
    note: 'C4',
    cents: 0,
    voiced: true,
    ...overrides
  };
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
});
