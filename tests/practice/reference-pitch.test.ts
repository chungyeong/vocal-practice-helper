import { heldReferenceMidiAt, normalizeReferencePitchEvents } from '../../src/practice/reference-pitch';

describe('manual reference pitches', () => {
  it('sorts valid events and replaces an earlier event at the same timestamp', () => {
    expect(
      normalizeReferencePitchEvents(
        [
          { timeSec: 4, midi: 69 },
          { timeSec: 1, midi: 67 },
          { timeSec: 4, midi: 71 },
          { timeSec: 11, midi: 60 },
          { timeSec: -1, midi: 60 }
        ],
        10
      )
    ).toEqual([
      { timeSec: 1, midi: 67 },
      { timeSec: 4, midi: 71 }
    ]);
  });

  it('holds the latest event at the source time and applies the active key shift', () => {
    const events = [
      { timeSec: 1, midi: 67 },
      { timeSec: 4, midi: 71 }
    ];

    expect(heldReferenceMidiAt(events, 0.9, -2)).toBeNull();
    expect(heldReferenceMidiAt(events, 3.9, -2)).toBe(65);
    expect(heldReferenceMidiAt(events, 4, -2)).toBe(69);
    expect(heldReferenceMidiAt(events, null, -2)).toBeNull();
  });

  it('keeps a local-analysis gap as a gap instead of holding the preceding estimate', () => {
    const events = normalizeReferencePitchEvents(
      [
        { timeSec: 0, midi: 60, origin: 'analysis', confidence: 0.84 },
        { timeSec: 1, midi: null, origin: 'analysis' }
      ],
      4
    );

    expect(events).toEqual([
      { timeSec: 0, midi: 60, origin: 'analysis', confidence: 0.84 },
      { timeSec: 1, midi: null, origin: 'analysis' }
    ]);
    expect(heldReferenceMidiAt(events, 0.8, 2)).toBe(62);
    expect(heldReferenceMidiAt(events, 1.1, 2)).toBeNull();
  });

  it('keeps legacy manual notes compatible and gives a manual same-time edit priority over analysis', () => {
    expect(
      normalizeReferencePitchEvents(
        [
          { timeSec: 1, midi: 64, origin: 'analysis' },
          { timeSec: 1, midi: 67 }
        ],
        4
      )
    ).toEqual([{ timeSec: 1, midi: 67 }]);
  });
});
