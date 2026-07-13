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
});
