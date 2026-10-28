import { heldReferenceAt, heldReferenceMidiAt, normalizeReferencePitchEvents, type ReferencePitchEvent } from '../../src/practice/reference-pitch';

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

// The linear lookup the sorted lookup replaces, kept as the oracle for finite
// query times.
function linearHeldReferenceMidiAt(
  events: readonly ReferencePitchEvent[],
  sourceTimeSec: number | null,
  semitoneShift: number
): number | null {
  if (sourceTimeSec === null) {
    return null;
  }
  let held: ReferencePitchEvent | null = null;
  for (const event of events) {
    if (event.timeSec > sourceTimeSec) {
      break;
    }
    held = event;
  }
  return !held || held.midi === null ? null : held.midi + semitoneShift;
}

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

// Sorted events on a 0.1 s grid so equal times occur; every event carries a
// distinct MIDI value (or a gap) so the chosen duplicate is observable.
function randomSortedEvents(random: () => number, count: number): ReferencePitchEvent[] {
  const events: ReferencePitchEvent[] = [];
  let timeTenths = Math.floor(random() * 5);
  for (let index = 0; index < count; index += 1) {
    timeTenths += random() < 0.3 ? 0 : 1 + Math.floor(random() * 4);
    events.push({ timeSec: timeTenths / 10, midi: random() < 0.15 ? null : 40 + ((index * 7) % 50) });
  }
  return events;
}

function countIndexReads(events: readonly ReferencePitchEvent[]): { events: readonly ReferencePitchEvent[]; reads: () => number } {
  let reads = 0;
  const proxy = new Proxy(events, {
    get(target, property, receiver) {
      if (typeof property === 'string' && /^\d+$/.test(property)) {
        reads += 1;
      }
      return Reflect.get(target, property, receiver);
    }
  });
  return { events: proxy, reads: () => reads };
}

describe('sorted reference pitch lookup', () => {
  it('matches the linear lookup on seeded sorted lists with duplicate, exact, outside and shifted queries', () => {
    const random = seededRandom(20_261_028);
    for (let trial = 0; trial < 200; trial += 1) {
      const events = randomSortedEvents(random, Math.floor(random() * 40));
      const semitoneShift = Math.floor(random() * 25) - 12;
      const first = events[0]?.timeSec ?? 0;
      const last = events.at(-1)?.timeSec ?? 0;
      const queries = [
        ...events.map((event) => event.timeSec),
        first - 0.05,
        first - 100,
        last + 0.05,
        last + 1_000,
        ...Array.from({ length: 20 }, () => (random() * (last + 2)) - 1)
      ];
      for (const query of queries) {
        expect(heldReferenceMidiAt(events, query, semitoneShift), `trial ${trial} at ${query}`).toBe(
          linearHeldReferenceMidiAt(events, query, semitoneShift)
        );
      }
      expect(heldReferenceMidiAt(events, null, semitoneShift)).toBeNull();
    }
  });

  it('holds the last of several events that share a time', () => {
    const events: ReferencePitchEvent[] = [
      { timeSec: 1, midi: 60 },
      { timeSec: 2, midi: 62 },
      { timeSec: 2, midi: 64 },
      { timeSec: 2, midi: 65 },
      { timeSec: 3, midi: 67 }
    ];

    expect(heldReferenceMidiAt(events, 2, 0)).toBe(65);
    expect(heldReferenceMidiAt(events, 2.5, 1)).toBe(66);
    expect(heldReferenceMidiAt(events, 1.999, 0)).toBe(60);
  });

  it('returns no reference for an empty list or a time before the first event', () => {
    expect(heldReferenceMidiAt([], 3, 0)).toBeNull();
    expect(heldReferenceMidiAt([{ timeSec: 1, midi: 60 }], 0.5, 0)).toBeNull();
  });

  it('shows no reference when the playback position is not finite', () => {
    const events: ReferencePitchEvent[] = [
      { timeSec: 0, midi: 60 },
      { timeSec: 1, midi: 62 }
    ];

    expect(heldReferenceMidiAt(events, Number.NaN, 0)).toBeNull();
    expect(heldReferenceMidiAt(events, Number.POSITIVE_INFINITY, 0)).toBeNull();
    expect(heldReferenceMidiAt(events, Number.NEGATIVE_INFINITY, 0)).toBeNull();
  });

  it('ignores events whose time is not finite, including a negative infinity at the tail', () => {
    const events: ReferencePitchEvent[] = [
      { timeSec: 0, midi: 60 },
      { timeSec: 1, midi: 62 },
      { timeSec: Number.NaN, midi: 70 },
      { timeSec: Number.NEGATIVE_INFINITY, midi: 72 },
      { timeSec: Number.POSITIVE_INFINITY, midi: 74 }
    ];

    expect(heldReferenceMidiAt(events, 0.5, 0)).toBe(60);
    expect(heldReferenceMidiAt(events, 5, 0)).toBe(62);
    expect(heldReferenceMidiAt(events, -1, 0)).toBeNull();
    expect(heldReferenceMidiAt([{ timeSec: Number.NaN, midi: 70 }], 5, 0)).toBeNull();
    // The search probes the tail here: a negative infinity there must not count as "at or before".
    const finiteThenNegativeInfinity: ReferencePitchEvent[] = [
      { timeSec: 0, midi: 60 },
      { timeSec: 1, midi: 62 },
      { timeSec: 2, midi: 64 },
      { timeSec: 3, midi: 65 },
      { timeSec: Number.NEGATIVE_INFINITY, midi: 72 }
    ];
    expect(heldReferenceMidiAt(finiteThenNegativeInfinity, 5, 0)).toBe(65);
    expect(heldReferenceMidiAt(finiteThenNegativeInfinity, 2.5, 0)).toBe(64);
  });

  it('reads at most ceil(log2 n) + 2 events per lookup in a 10 000-event list', () => {
    const events = Array.from({ length: 10_000 }, (_, index): ReferencePitchEvent => ({ timeSec: index / 10, midi: 48 + (index % 24) }));
    const bound = Math.ceil(Math.log2(events.length)) + 2;

    for (const query of [-1, 0, 0.05, 123.4, 500, 999.85, 999.9, 5_000]) {
      const counted = countIndexReads(events);
      const midi = heldReferenceMidiAt(counted.events, query, 0);

      expect(midi).toBe(linearHeldReferenceMidiAt(events, query, 0));
      expect(counted.reads(), `reads at ${query}`).toBeLessThanOrEqual(bound);
    }
  });
});

describe('held reference note with its origin (Target-note feedback 1)', () => {
  const events: ReferencePitchEvent[] = [
    { timeSec: 0, midi: 60, origin: 'analysis', confidence: 0.9 },
    { timeSec: 1, midi: 62 },
    { timeSec: 2, midi: 64, origin: 'manual' },
    { timeSec: 3, midi: null, origin: 'analysis' }
  ];

  it('returns the shifted note and the origin of the held event, a legacy event as manual', () => {
    expect(heldReferenceAt(events, 0.5, 2)).toEqual({ midi: 62, origin: 'analysis' });
    expect(heldReferenceAt(events, 1.5, -1)).toEqual({ midi: 61, origin: 'manual' });
    expect(heldReferenceAt(events, 2, 0)).toEqual({ midi: 64, origin: 'manual' });
  });

  it('returns no reference in a gap, before the first event or at an unknown time', () => {
    for (const sourceTimeSec of [3.5, -1, null, Number.NaN]) {
      expect(heldReferenceAt(events, sourceTimeSec, 0), String(sourceTimeSec)).toBeNull();
    }
  });

  it('agrees with the MIDI-only lookup on seeded sorted lists', () => {
    const seeded = randomSortedEvents(seededRandom(7), 400);
    for (const query of [-1, 0, 3.3, 17.2, 41.0, 1_000]) {
      expect(heldReferenceAt(seeded, query, 3)?.midi ?? null).toBe(heldReferenceMidiAt(seeded, query, 3));
    }
  });
});
