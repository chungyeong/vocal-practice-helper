import {
  dropShortReferenceExcursions,
  guideEventsOf,
  hasReferenceNoteInSection,
  heldReferenceAt,
  heldReferenceMidiAt,
  normalizeReferencePitchEvents,
  referenceEventsForSection,
  removeOriginInSection,
  replaceReferenceInSection,
  type GuideNote,
  type ReferencePitchEvent
} from '../../src/practice/reference-pitch';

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

function analysisNote(timeSec: number, midi: number | null): ReferencePitchEvent {
  return { timeSec, midi, origin: 'analysis', confidence: 0.8 };
}

function midis(events: readonly ReferencePitchEvent[]): (number | null)[] {
  return events.map((event) => event.midi);
}

// Times as the store keeps them: rounded to the millisecond.
function cadenceTime(index: number, cadenceSec: number): number {
  return Number((index * cadenceSec).toFixed(3));
}

describe('short automatic-analysis reference excursions (§5-4, §9.6)', () => {
  it('drops a single 0.15 s event 8 semitones above both neighbours and keeps its time and other fields', () => {
    const events = [analysisNote(0, 60), analysisNote(0.15, 68), analysisNote(0.3, 60)];

    expect(dropShortReferenceExcursions(events)).toEqual([
      analysisNote(0, 60),
      { timeSec: 0.15, midi: null, origin: 'analysis', confidence: 0.8 },
      analysisNote(0.3, 60)
    ]);
  });

  it('drops a single event 8 semitones below both neighbours', () => {
    expect(midis(dropShortReferenceExcursions([analysisNote(0, 60), analysisNote(0.15, 52), analysisNote(0.3, 61)]))).toEqual([60, null, 61]);
  });

  it('drops every event of a two-event run lasting 0.29 s', () => {
    const events = [analysisNote(0, 60), analysisNote(0.1, 72), analysisNote(0.2, 73), analysisNote(0.39, 60)];

    expect(midis(dropShortReferenceExcursions(events))).toEqual([60, null, null, 60]);
  });

  it('drops an analysis blip between manual and legacy neighbours', () => {
    const events: ReferencePitchEvent[] = [
      { timeSec: 0, midi: 60, origin: 'manual' },
      analysisNote(0.15, 72),
      { timeSec: 0.3, midi: 60 }
    ];

    expect(midis(dropShortReferenceExcursions(events))).toEqual([60, null, 60]);
  });

  it('keeps an event exactly 7 semitones from a neighbour, above or below', () => {
    for (const events of [
      [analysisNote(0, 60), analysisNote(0.15, 67), analysisNote(0.3, 60)],
      [analysisNote(0, 60), analysisNote(0.15, 53), analysisNote(0.3, 60)],
      [analysisNote(0, 60), analysisNote(0.15, 72), analysisNote(0.3, 65)],
      [analysisNote(0, 65), analysisNote(0.15, 72), analysisNote(0.3, 60)]
    ]) {
      expect(midis(dropShortReferenceExcursions(events)), JSON.stringify(events)).toEqual(midis(events));
    }
  });

  it('keeps a run that lasts 0.3 s, including when the time difference rounds just below 0.3', () => {
    expect(0.7 - 0.4).toBeLessThan(0.3);
    for (const [start, next] of [[0.1, 0.4], [0.4, 0.7], [1.15, 1.45], [0, 0.3]]) {
      const events = [analysisNote(start - 0.05, 60), analysisNote(start, 72), analysisNote(next, 60)];
      expect(midis(dropShortReferenceExcursions(events)), `${start}→${next}`).toEqual([60, 72, 60]);
    }
  });

  it('drops a run just under 0.3 s', () => {
    for (const duration of [0.299, 0.29999]) {
      const events = [analysisNote(0, 60), analysisNote(1, 72), analysisNote(1 + duration, 60)];
      expect(midis(dropShortReferenceExcursions(events)), String(duration)).toEqual([60, null, 60]);
    }
  });

  it('keeps an event far above the previous note but within 7 semitones of the next', () => {
    expect(midis(dropShortReferenceExcursions([analysisNote(0, 60), analysisNote(0.15, 72), analysisNote(0.3, 66)]))).toEqual([60, 72, 66]);
    expect(midis(dropShortReferenceExcursions([analysisNote(0, 66), analysisNote(0.15, 72), analysisNote(0.3, 60)]))).toEqual([66, 72, 60]);
  });

  it('keeps a run whose neighbour is a gap or the start or end of the list', () => {
    for (const events of [
      [analysisNote(0, null), analysisNote(0.15, 72), analysisNote(0.3, 60)],
      [analysisNote(0, 60), analysisNote(0.15, 72), analysisNote(0.3, null)],
      [analysisNote(0, 72), analysisNote(0.15, 60)],
      [analysisNote(0, 60), analysisNote(0.15, 72)]
    ]) {
      expect(midis(dropShortReferenceExcursions(events)), JSON.stringify(events)).toEqual(midis(events));
    }
  });

  it('keeps a run that contains a manual or legacy event', () => {
    for (const events of [
      [analysisNote(0, 60), { timeSec: 0.15, midi: 72, origin: 'manual' as const }, analysisNote(0.3, 60)],
      [analysisNote(0, 60), { timeSec: 0.15, midi: 72 }, analysisNote(0.3, 60)],
      [analysisNote(0, 60), analysisNote(0.1, 72), { timeSec: 0.2, midi: 73, origin: 'manual' as const }, analysisNote(0.25, 60)],
      [analysisNote(0, 60), { timeSec: 0.1, midi: 72 }, analysisNote(0.2, 73), analysisNote(0.25, 60)]
    ]) {
      expect(midis(dropShortReferenceExcursions(events)), JSON.stringify(events)).toEqual(midis(events));
    }
  });

  it('keeps the whole run when one of its events is within 7 semitones of a neighbour', () => {
    // 80 alone is next to 75 and the run [80, 75] ends at 72, where 75 is close, so no run qualifies.
    const events = [analysisNote(0, 60), analysisNote(0.1, 80), analysisNote(0.2, 75), analysisNote(0.25, 72)];

    expect(midis(dropShortReferenceExcursions(events))).toEqual([60, 80, 75, 72]);
  });

  it('drops the shortest qualifying run, not the longest run far from the previous note', () => {
    // 80 alone is far from 60 and from the next note 70, so it is dropped although 70 is far from 60 too.
    const events = [analysisNote(0, 60), analysisNote(0.1, 80), analysisNote(0.2, 70), analysisNote(0.25, 72)];

    expect(midis(dropShortReferenceExcursions(events))).toEqual([60, null, 70, 72]);
  });

  it('on an alternating line drops only the blip whose next note is held', () => {
    // Each 60 inside the line is followed by a 72 within 0.3 s, so it is not held; the last 60 ends the list.
    const events = [analysisNote(0, 60), analysisNote(0.15, 72), analysisNote(0.3, 60), analysisNote(0.45, 72), analysisNote(0.6, 60)];

    expect(midis(dropShortReferenceExcursions(events))).toEqual([60, 72, 60, null, 60]);
  });

  it('keeps the leap note and drops the short spike after it', () => {
    // 84 is not held after 72 (the next 72 comes 0.15 s later), so 72 stays; 84 is then far from 72 and the held 72 after it.
    for (const [events, expected] of [
      [[analysisNote(0, 60), analysisNote(0.15, 72), analysisNote(0.3, 84), analysisNote(0.45, 72)], [60, 72, null, 72]],
      [[analysisNote(0, 60), analysisNote(0.15, 72), analysisNote(0.3, 84), analysisNote(0.45, 72), analysisNote(0.6, 72)], [60, 72, null, 72, 72]]
    ] as const) {
      expect(midis(dropShortReferenceExcursions(events)), JSON.stringify(midis(events))).toEqual(expected);
    }
  });

  it('at 0.15 s cadence keeps a leap up or down and drops only the spike right after it', () => {
    const line = (notes: readonly number[]): ReferencePitchEvent[] =>
      notes.map((midi, index) => analysisNote(cadenceTime(index, 0.15), midi));

    expect(midis(dropShortReferenceExcursions(line([55, 55, 55, 72, 84, 72, 72, 72, 72, 60])))).toEqual([
      55, 55, 55, 72, null, 72, 72, 72, 72, 60
    ]);
    expect(midis(dropShortReferenceExcursions(line([72, 72, 72, 55, 43, 55, 55, 55])))).toEqual([72, 72, 72, 55, null, 55, 55, 55]);
  });

  it('extends the run past a next note that is not held, up to the held note', () => {
    // 84 is followed by 60 0.1 s later, so the run [72, 84] is dropped against the held 60.
    const events = [analysisNote(0, 60), analysisNote(1, 72), analysisNote(1.1, 84), analysisNote(1.2, 60), analysisNote(3, 60)];

    expect(midis(dropShortReferenceExcursions(events))).toEqual([60, null, null, 60, 60]);
  });

  it('needs every event within 0.3 s of the next note to be a note within 7 semitones of it', () => {
    for (const [events, expected] of [
      // a gap inside the window
      [[analysisNote(0, 60), analysisNote(1, 72), analysisNote(1.15, 60), analysisNote(1.3, null), analysisNote(2, 60)], [60, 72, 60, null, 60]],
      // a note 8 semitones away inside the window keeps 72 (68 is then a spike of its own between the 60s)
      [[analysisNote(0, 60), analysisNote(1, 72), analysisNote(1.15, 60), analysisNote(1.4, 68), analysisNote(1.5, 60), analysisNote(3, 60)], [60, 72, 60, null, 60, 60]],
      // a note exactly 7 semitones away inside the window
      [[analysisNote(0, 60), analysisNote(1, 72), analysisNote(1.15, 60), analysisNote(1.4, 67), analysisNote(1.5, 60), analysisNote(3, 60)], [60, null, 60, 67, 60, 60]],
      // a far note or a gap exactly 0.3 s after the next note is outside the window
      [[analysisNote(0, 60), analysisNote(1, 72), analysisNote(1.15, 60), analysisNote(1.45, 72), analysisNote(2, 60)], [60, null, 60, 72, 60]],
      [[analysisNote(0, 60), analysisNote(1, 72), analysisNote(1.15, 60), analysisNote(1.45, null)], [60, null, 60, null]],
      // 0.7 - 0.4 rounds just below 0.3 and still counts as 0.3 s
      [[analysisNote(0, 60), analysisNote(0.25, 72), analysisNote(0.4, 60), analysisNote(0.7, 72)], [60, null, 60, 72]],
      // the window may be cut short by the end of the list
      [[analysisNote(0, 60), analysisNote(1, 72), analysisNote(1.15, 60), analysisNote(1.2, 61)], [60, null, 60, 61]]
    ] as const) {
      expect(midis(dropShortReferenceExcursions(events)), JSON.stringify(midis(events))).toEqual(expected);
    }
  });

  it('at 0.15 s cadence treats the event 0.3 s after the next note as outside its window at every position', () => {
    for (let k = 0; k <= 4000; k += 1) {
      const events = [
        analysisNote(cadenceTime(k, 0.15), 60),
        analysisNote(cadenceTime(k + 1, 0.15), 72),
        analysisNote(cadenceTime(k + 2, 0.15), 60),
        analysisNote(cadenceTime(k + 3, 0.15), 60),
        analysisNote(cadenceTime(k + 4, 0.15), 72)
      ];
      expect(midis(dropShortReferenceExcursions(events)), `k=${k}`).toEqual([60, null, 60, 60, 72]);
    }
  });

  it('drops a short blip at a melodic leap of more than 7 semitones', () => {
    for (const [events, expected] of [
      [[analysisNote(0, 60), analysisNote(1, 80), analysisNote(1.1, 72), analysisNote(3, 72)], [60, null, 72, 72]],
      [[analysisNote(0, 60), analysisNote(1, 84), analysisNote(1.1, 72), analysisNote(3, 72)], [60, null, 72, 72]],
      [[analysisNote(0, 60), analysisNote(1, 80), analysisNote(1.1, 81), analysisNote(1.2, 50), analysisNote(4, 50)], [60, null, null, 50, 50]],
      // Control: a blip that returns to the previous note.
      [[analysisNote(0, 60), analysisNote(1, 72), analysisNote(1.1, 60), analysisNote(3, 60)], [60, null, 60, 60]]
    ] as const) {
      expect(midis(dropShortReferenceExcursions(events)), JSON.stringify(midis(events))).toEqual(expected);
    }
  });

  it('keeps a blip whose next note is not held and drops the short run after it against the held note', () => {
    // 60 after 72 is followed by 70 within 0.3 s, so 72 stays; [60, 60] is then far from 72 and from the held 70 at the end.
    const events = [analysisNote(0, 60), analysisNote(1, 72), analysisNote(1.1, 60), analysisNote(1.2, 60), analysisNote(1.25, 70)];

    expect(midis(dropShortReferenceExcursions(events))).toEqual([60, 72, null, null, 70]);
  });

  it('drops two separate excursions in one list', () => {
    const events = [
      analysisNote(0, 60),
      analysisNote(0.15, 72),
      analysisNote(0.3, 60),
      analysisNote(0.45, 60),
      analysisNote(0.6, 48),
      analysisNote(0.75, 62)
    ];

    expect(midis(dropShortReferenceExcursions(events))).toEqual([60, null, 60, 60, null, 62]);
  });

  it('handles an empty list, a single event and an all-gap list', () => {
    expect(dropShortReferenceExcursions([])).toEqual([]);
    expect(dropShortReferenceExcursions([analysisNote(0, 72)])).toEqual([analysisNote(0, 72)]);
    const gaps = [analysisNote(0, null), analysisNote(0.15, null), analysisNote(0.3, null)];
    expect(dropShortReferenceExcursions(gaps)).toEqual(gaps);
  });

  it('returns a new array of the same length, order and times without mutating the input', () => {
    const events: ReferencePitchEvent[] = [
      { timeSec: 0, midi: 60, origin: 'manual' },
      analysisNote(0.15, 72),
      analysisNote(0.3, 60),
      analysisNote(0.45, null),
      analysisNote(0.6, 64)
    ];
    const before = structuredClone(events);

    const result = dropShortReferenceExcursions(events);

    expect(result).not.toBe(events);
    expect(events).toEqual(before);
    expect(result.map((event) => event.timeSec)).toEqual(before.map((event) => event.timeSec));
    expect(result.map((event) => event.origin)).toEqual(before.map((event) => event.origin));
    // The gap 0.15 s after the second 60 means that 60 is not held, so 72 stays.
    expect(midis(result)).toEqual([60, 72, 60, null, 64]);
  });

  it('never treats an event with a non-finite time as part of a run or as a neighbour', () => {
    for (const badTime of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      for (const events of [
        // non-finite previous note
        [analysisNote(badTime, 60), analysisNote(0.15, 72), analysisNote(0.3, 60)],
        // non-finite next note
        [analysisNote(0, 60), analysisNote(0.15, 72), analysisNote(badTime, 60)],
        // non-finite blip
        [analysisNote(0, 60), analysisNote(badTime, 72), analysisNote(0.3, 60)],
        // a non-finite event ends the run, so its next event is not a finite note
        [analysisNote(0, 60), analysisNote(0.1, 72), analysisNote(badTime, 72), analysisNote(0.2, 60)]
      ]) {
        expect(midis(dropShortReferenceExcursions(events)), `${badTime} ${JSON.stringify(midis(events))}`).toEqual(midis(events));
      }
      // Non-finite times at the tail (the store order) leave an earlier excursion droppable.
      const tail = [analysisNote(0, 60), analysisNote(0.15, 72), analysisNote(0.3, 60), analysisNote(badTime, 72), analysisNote(badTime, 60)];
      expect(midis(dropShortReferenceExcursions(tail)), String(badTime)).toEqual([60, null, 60, 72, 60]);
    }
  });

  it('at 0.15 s cadence drops a one-event blip and keeps a two-event run at every position', () => {
    for (let k = 0; k <= 4000; k += 1) {
      const blip = [
        analysisNote(cadenceTime(k, 0.15), 60),
        analysisNote(cadenceTime(k + 1, 0.15), 72),
        analysisNote(cadenceTime(k + 2, 0.15), 60)
      ];
      const twoEventRun = [
        analysisNote(cadenceTime(k, 0.15), 60),
        analysisNote(cadenceTime(k + 1, 0.15), 72),
        analysisNote(cadenceTime(k + 2, 0.15), 72),
        analysisNote(cadenceTime(k + 3, 0.15), 60)
      ];
      expect(midis(dropShortReferenceExcursions(blip)), `blip at k=${k}`).toEqual([60, null, 60]);
      expect(midis(dropShortReferenceExcursions(twoEventRun)), `run at k=${k}`).toEqual([60, 72, 72, 60]);
    }
  });

  it('at 0.08 s cadence drops runs of up to three events and keeps four', () => {
    for (let k = 0; k <= 4000; k += 1) {
      for (let length = 1; length <= 4; length += 1) {
        const events = [
          analysisNote(cadenceTime(k, 0.08), 60),
          ...Array.from({ length }, (_, offset) => analysisNote(cadenceTime(k + 1 + offset, 0.08), 72)),
          analysisNote(cadenceTime(k + 1 + length, 0.08), 60)
        ];
        const run = Array.from({ length }, () => (length <= 3 ? null : 72));
        expect(midis(dropShortReferenceExcursions(events)), `length ${length} at k=${k}`).toEqual([60, ...run, 60]);
      }
    }
  });

  it('at 0.5 s cadence keeps every one-event blip', () => {
    for (let k = 0; k <= 4000; k += 1) {
      const events = [
        analysisNote(cadenceTime(k, 0.5), 60),
        analysisNote(cadenceTime(k + 1, 0.5), 72),
        analysisNote(cadenceTime(k + 2, 0.5), 60)
      ];
      expect(midis(dropShortReferenceExcursions(events)), `k=${k}`).toEqual([60, 72, 60]);
    }
  });

  it('matches a brute-force reading of the rule on seeded random lists', () => {
    const random = seededRandom(20_261_109);
    for (let trial = 0; trial < 3_000; trial += 1) {
      const events = randomExcursionEvents(random);
      expect(midis(dropShortReferenceExcursions(events)), `trial ${trial} ${JSON.stringify(events)}`).toEqual(
        midis(bruteForceDropShortExcursions(events))
      );
    }
  });
});

const EXCURSION_MIDIS = [48, 52, 55, 56, 60, 63, 67, 68, 72, 76, 80, 84];
const EXCURSION_STEPS_SEC = [0, 0.05, 0.08, 0.1, 0.15, 0.2, 0.25, 0.29, 0.299_999, 0.3, 0.31, 0.5, 1];
const NON_FINITE_TIMES = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];

function pick<T>(random: () => number, values: readonly T[]): T {
  return values[Math.floor(random() * values.length)];
}

// Time-ordered events with close and far notes, gaps, every origin, steps around
// the 0.3 s limit and, sometimes, non-finite times at the tail (the store order).
function randomExcursionEvents(random: () => number): ReferencePitchEvent[] {
  const events: ReferencePitchEvent[] = [];
  let timeSec = random() < 0.5 ? 0 : 0.123;
  const count = Math.floor(random() * 15);
  for (let index = 0; index < count; index += 1) {
    timeSec += pick(random, EXCURSION_STEPS_SEC);
    events.push(randomExcursionEvent(random, timeSec));
  }
  const nonFiniteCount = random() < 0.15 ? 1 + Math.floor(random() * 2) : 0;
  for (let index = 0; index < nonFiniteCount; index += 1) {
    events.push(randomExcursionEvent(random, pick(random, NON_FINITE_TIMES)));
  }
  return events;
}

function randomExcursionEvent(random: () => number, timeSec: number): ReferencePitchEvent {
  const midi = random() < 0.15 ? null : pick(random, EXCURSION_MIDIS);
  const originRoll = random();
  if (originRoll < 0.1) {
    return { timeSec, midi, origin: 'manual' };
  }
  return originRoll < 0.2 ? { timeSec, midi } : { timeSec, midi, origin: 'analysis' };
}

// The §9.6 rule read literally: for each start whose previous event is a kept
// finite-time note, drop the smallest end such that every event from the start
// to it is a finite-time analysis note more than 7 semitones from the previous
// note, the run was under 0.3 s at every end tried so far, the next event is a
// finite-time note more than 7 semitones from every event of the run, and that
// next note is held: every later finite-time event less than 0.3 s after it is
// a note within 7 semitones of it.
function bruteForceDropShortExcursions(events: readonly ReferencePitchEvent[]): ReferencePitchEvent[] {
  const isFiniteNote = (event: ReferencePitchEvent): boolean => Number.isFinite(event.timeSec) && event.midi !== null;
  const far = (left: number | null, right: number | null): boolean =>
    left !== null && right !== null && Math.abs(left - right) > 7;
  const isHeld = (nextIndex: number): boolean => {
    const next = events[nextIndex];
    return events.every(
      (event, index) =>
        index <= nextIndex
        || !Number.isFinite(event.timeSec)
        || !(event.timeSec - next.timeSec < 0.3 - 1e-6)
        || (event.midi !== null && !far(event.midi, next.midi))
    );
  };
  const dropped = events.map(() => false);
  for (let start = 1; start < events.length; start += 1) {
    const previous = events[start - 1];
    if (dropped[start - 1] || !isFiniteNote(previous)) {
      continue;
    }
    for (let end = start; end + 1 < events.length; end += 1) {
      const indices = Array.from({ length: end - start + 1 }, (_, offset) => start + offset);
      const next = events[end + 1];
      const qualifies =
        indices.every((index) => events[index].origin === 'analysis' && isFiniteNote(events[index]) && far(events[index].midi, previous.midi))
        && indices.every((index) => events[index + 1].timeSec - events[start].timeSec < 0.3 - 1e-6)
        && isFiniteNote(next)
        && indices.every((index) => far(events[index].midi, next.midi))
        && isHeld(end + 1);
      if (qualifies) {
        indices.forEach((index) => {
          dropped[index] = true;
        });
        break;
      }
    }
  }
  return events.map((event, index) => (dropped[index] ? { ...event, midi: null } : event));
}

describe('reference events over a section (R3-1 take.reference)', () => {
  const events: ReferencePitchEvent[] = [
    { timeSec: 1, midi: 60 },
    { timeSec: 4, midi: 62, origin: 'analysis', confidence: 0.8 },
    { timeSec: 6, midi: null, origin: 'analysis' },
    { timeSec: 8, midi: 64 },
    { timeSec: 10, midi: 65 },
    { timeSec: 12, midi: 67 }
  ];

  it('keeps the note held at the start and every event inside the section, in time order, at the original pitch', () => {
    expect(referenceEventsForSection(events, { startSec: 5, endSec: 10.5 })).toEqual([
      { timeSec: 4, midi: 62, origin: 'analysis', confidence: 0.8 },
      { timeSec: 6, midi: null, origin: 'analysis' },
      { timeSec: 8, midi: 64 },
      { timeSec: 10, midi: 65 }
    ]);
  });

  it('takes an event exactly at the start as the held one and leaves the one before it out', () => {
    expect(referenceEventsForSection(events, { startSec: 4, endSec: 7 })).toEqual([
      { timeSec: 4, midi: 62, origin: 'analysis', confidence: 0.8 },
      { timeSec: 6, midi: null, origin: 'analysis' }
    ]);
  });

  it('leaves out an event exactly at the end, and the ones after it', () => {
    expect(referenceEventsForSection(events, { startSec: 7, endSec: 10 }).map((event) => event.timeSec)).toEqual([6, 8]);
  });

  it('keeps a gap held at the start as the held event', () => {
    expect(referenceEventsForSection(events, { startSec: 6.5, endSec: 7 })).toEqual([{ timeSec: 6, midi: null, origin: 'analysis' }]);
  });

  it('has no held event before the first event, and keeps only the events inside', () => {
    expect(referenceEventsForSection(events, { startSec: 0, endSec: 5 }).map((event) => event.timeSec)).toEqual([1, 4]);
  });

  it('is empty for a section with no reference at or before it and none inside, and for no events', () => {
    expect(referenceEventsForSection(events, { startSec: 0, endSec: 0.5 })).toEqual([]);
    expect(referenceEventsForSection([], { startSec: 0, endSec: 10 })).toEqual([]);
  });

  it('ignores non-finite times, which the store keeps last', () => {
    const withBroken: ReferencePitchEvent[] = [...events, { timeSec: Number.NaN, midi: 70 }, { timeSec: Number.POSITIVE_INFINITY, midi: 71 }, { timeSec: Number.NEGATIVE_INFINITY, midi: 72 }];

    expect(referenceEventsForSection(withBroken, { startSec: 11, endSec: 20 }).map((event) => event.timeSec)).toEqual([10, 12]);
  });

  it('hands out copies, so changing the result changes neither the input nor a later result', () => {
    const first = referenceEventsForSection(events, { startSec: 5, endSec: 9 });
    first[0].midi = 99;
    first.pop();

    expect(events[1].midi).toBe(62);
    expect(referenceEventsForSection(events, { startSec: 5, endSec: 9 })[0].midi).toBe(62);
  });
});

// redesign-2026-11.md §6 R3-5: a take as the guide reference of a section, written as events of origin 'take'.
describe("the 'take' origin of a reference event", () => {
  it('is a valid origin that normalising keeps, while another origin is still dropped', () => {
    const kept = normalizeReferencePitchEvents([
      { timeSec: 1, midi: 60, origin: 'take' },
      { timeSec: 2, midi: 62, origin: 'bogus' as unknown as 'take' },
      { timeSec: 3, midi: null, origin: 'take' }
    ], 10);
    expect(kept).toEqual([{ timeSec: 1, midi: 60, origin: 'take' }, { timeSec: 3, midi: null, origin: 'take' }]);
  });

  it('is held with its origin, and a take event beats an analysis event at the same time', () => {
    expect(heldReferenceAt([{ timeSec: 1, midi: 60, origin: 'take' }], 2, 3)).toEqual({ midi: 63, origin: 'take' });
    expect(normalizeReferencePitchEvents([{ timeSec: 1, midi: 60, origin: 'take' }, { timeSec: 1, midi: 61, origin: 'analysis' }], 10)).toEqual([{ timeSec: 1, midi: 60, origin: 'take' }]);
  });
});

describe('the guide events of the notes of a take', () => {
  const section = { startSec: 10, endSec: 20 };
  const note = (startSec: number, endSec: number, midi: number): GuideNote => ({ startSec, endSec, midi });

  it('puts a note event and a rest at its end, and a rest at A when the first note starts later', () => {
    expect(guideEventsOf([note(11, 12, 60), note(13, 14, 62)], section)).toEqual([
      { timeSec: 10, midi: null, origin: 'take' },
      { timeSec: 11, midi: 60, origin: 'take' },
      { timeSec: 12, midi: null, origin: 'take' },
      { timeSec: 13, midi: 62, origin: 'take' },
      { timeSec: 14, midi: null, origin: 'take' }
    ]);
  });

  it('has no rest at A when a note starts at A, and no rest between notes that follow each other at once', () => {
    expect(guideEventsOf([note(10, 11, 60), note(11, 12, 62)], section)).toEqual([
      { timeSec: 10, midi: 60, origin: 'take' },
      { timeSec: 11, midi: 62, origin: 'take' },
      { timeSec: 12, midi: null, origin: 'take' }
    ]);
  });

  it('cuts the end of a note at the start of the next one so that notes never overlap', () => {
    expect(guideEventsOf([note(11, 13, 60), note(12.5, 14, 62)], section)).toEqual([
      { timeSec: 10, midi: null, origin: 'take' },
      { timeSec: 11, midi: 60, origin: 'take' },
      { timeSec: 12.5, midi: 62, origin: 'take' },
      { timeSec: 14, midi: null, origin: 'take' }
    ]);
  });

  it('rounds the times to a millisecond like every reference event, and has nothing for no notes', () => {
    expect(guideEventsOf([note(11.0004, 12.0006, 60)], section).map((event) => event.timeSec)).toEqual([10, 11, 12.001]);
    expect(guideEventsOf([], section)).toEqual([]);
  });
});

describe('replacing the reference inside a section', () => {
  const section = { startSec: 10, endSec: 20 };
  const guide = (): ReferencePitchEvent[] => guideEventsOf([{ startSec: 11, endSec: 12, midi: 60 }], section);

  it('keeps every event before A and from B on as the very same objects, whatever its origin, and drops those from A to before B', () => {
    const before: ReferencePitchEvent = { timeSec: 5, midi: 70, origin: 'manual' };
    const atB: ReferencePitchEvent = { timeSec: 20, midi: 64, origin: 'analysis' };
    const after: ReferencePitchEvent = { timeSec: 30, midi: 66 };
    const events: ReferencePitchEvent[] = [before, { timeSec: 10, midi: 61, origin: 'manual' }, { timeSec: 15, midi: 62, origin: 'analysis' }, { timeSec: 19.999, midi: 63, origin: 'take' }, atB, after];

    const result = replaceReferenceInSection(events, section, guide());

    expect(result.filter((event) => event.timeSec < 10 || event.timeSec >= 20)).toEqual([before, atB, after]);
    expect(result[0]).toBe(before);
    expect(result.find((event) => event.timeSec === 20)).toBe(atB);
    expect(result.filter((event) => event.timeSec >= 10 && event.timeSec < 20).map((event) => [event.timeSec, event.midi, event.origin])).toEqual([[10, null, 'take'], [11, 60, 'take'], [12, null, 'take']]);
  });

  it('puts no rest at B when nothing was held there, and never overwrites or duplicates an event that sits at B', () => {
    const noEventAtB = replaceReferenceInSection([{ timeSec: 25, midi: 64, origin: 'manual' }], section, guide());
    expect(noEventAtB.map((event) => [event.timeSec, event.midi])).toEqual([[10, null], [11, 60], [12, null], [25, 64]]);
    const atB: ReferencePitchEvent = { timeSec: 20, midi: 64, origin: 'manual' };
    const withEventAtB = replaceReferenceInSection([atB], section, guide());
    expect(withEventAtB.filter((event) => event.timeSec === 20)).toEqual([atB]);
    expect(withEventAtB.find((event) => event.timeSec === 20)).toBe(atB);
  });

  it('treats an event just before A that rounds onto A as inside the section, which the rest at A then replaces', () => {
    const justBefore: ReferencePitchEvent = { timeSec: 9.9996, midi: 70, origin: 'manual' };
    const result = replaceReferenceInSection([justBefore], section, guide());
    expect(result).not.toContain(justBefore);
    // It was the note held through B, so what is heard from B on is put back at B.
    expect(result.map((event) => [event.timeSec, event.midi, event.origin])).toEqual([[10, null, 'take'], [11, 60, 'take'], [12, null, 'take'], [20, 70, 'manual']]);
  });

  it('keeps events after B whatever the length of the video: nothing is trimmed with a length of 0, unknown or shorter than B', () => {
    const late: ReferencePitchEvent = { timeSec: 300, midi: 65, origin: 'manual' };
    const result = replaceReferenceInSection([late], section, guide());
    expect(result).toContain(late);
    expect(result.at(-1)).toBe(late);
  });

  it('is the same result when it is done twice, and sorted by time', () => {
    const events: ReferencePitchEvent[] = [{ timeSec: 40, midi: 60 }, { timeSec: 2, midi: 58, origin: 'manual' }];
    const once = replaceReferenceInSection(events, section, guide());
    expect(replaceReferenceInSection(once, section, guide())).toEqual(once);
    expect(once.map((event) => event.timeSec)).toEqual([...once.map((event) => event.timeSec)].sort((a, b) => a - b));
  });

  it('asks nothing of the events when the song has none', () => {
    expect(replaceReferenceInSection([], section, guide())).toEqual(guide());
  });
});

describe('the notes inside a section', () => {
  const section = { startSec: 10, endSec: 20 };

  it('counts a note of any origin from A to before B, and not a rest or an event outside', () => {
    expect(hasReferenceNoteInSection([{ timeSec: 10, midi: 60 }], section)).toBe(true);
    expect(hasReferenceNoteInSection([{ timeSec: 19.9, midi: 60, origin: 'analysis' }], section)).toBe(true);
    expect(hasReferenceNoteInSection([{ timeSec: 15, midi: null, origin: 'take' }], section)).toBe(false);
    expect(hasReferenceNoteInSection([{ timeSec: 9.99, midi: 60 }, { timeSec: 20, midi: 60 }], section)).toBe(false);
    expect(hasReferenceNoteInSection([{ timeSec: 15, midi: 60, origin: 'take' }], section, 'take')).toBe(true);
    expect(hasReferenceNoteInSection([{ timeSec: 15, midi: 60, origin: 'manual' }], section, 'take')).toBe(false);
  });

  it('removes only the events of that origin from A to before B', () => {
    const events: ReferencePitchEvent[] = [
      { timeSec: 9, midi: 60, origin: 'take' }, { timeSec: 10, midi: null, origin: 'take' }, { timeSec: 12, midi: 62, origin: 'take' },
      { timeSec: 13, midi: 63, origin: 'manual' }, { timeSec: 14, midi: 64, origin: 'analysis' }, { timeSec: 15, midi: 65 }, { timeSec: 20, midi: 66, origin: 'take' }
    ];
    // The take note at 9 runs into A, so a rest of that origin at A ends it.
    expect(removeOriginInSection(events, section, 'take')).toEqual([events[0], { timeSec: 10, midi: null, origin: 'take' }, events[3], events[4], events[5], events[6]]);
  });
});

// redesign-2026-11.md §6 R3-5 세부 결정 3: times compare after the rounding the stored times have, and a save or a release
// leaves what is heard from B on as it was.
describe('replacing and releasing with the rounding of stored times and the state from B on', () => {
  const heldMidi = (events: readonly ReferencePitchEvent[], at: number): number | null => heldReferenceAt(events, at, 0)?.midi ?? null;

  it('keeps the note sung from A when A does not sit on a whole millisecond and rounds down', () => {
    const stored: ReferencePitchEvent[] = [{ timeSec: 10, midi: 56, origin: 'take' }, { timeSec: 20, midi: null, origin: 'take' }];
    const section = { startSec: 12.4824, endSec: 14.4824 };
    const guide = guideEventsOf([{ startSec: 12.4824, endSec: 13.4624, midi: 67 }], section);

    const result = replaceReferenceInSection(stored, section, guide);

    expect(heldMidi(result, 12.6)).toBe(67);
    expect(heldMidi(result, 13.6)).toBeNull();
  });

  it('keeps the rest at A when A rounds down, so a note held in from before A does not run into the section', () => {
    const stored: ReferencePitchEvent[] = [{ timeSec: 10, midi: 60, origin: 'take' }, { timeSec: 30, midi: null, origin: 'take' }];
    const section = { startSec: 10.3454, endSec: 12.3454 };

    const result = replaceReferenceInSection(stored, section, guideEventsOf([{ startSec: 11, endSec: 11.8, midi: 67 }], section));

    expect(heldMidi(result, 10.6)).toBeNull();
    expect(heldMidi(result, 11.2)).toBe(67);
  });

  it('treats an A made of float steps like the whole millisecond it rounds to', () => {
    const stored: ReferencePitchEvent[] = [{ timeSec: 0, midi: 60, origin: 'take' }, { timeSec: 30, midi: null, origin: 'take' }];
    const section = { startSec: 0.1 + 0.2, endSec: 5 };

    const result = replaceReferenceInSection(stored, section, guideEventsOf([{ startSec: 1, endSec: 2, midi: 67 }], section));

    expect(heldMidi(result, 0.5)).toBeNull();
  });

  it('counts a stored note on the rounded A as inside, and one on the rounded B as outside', () => {
    const section = { startSec: 12.4824, endSec: 14.4824 };
    expect(hasReferenceNoteInSection([{ timeSec: 12.482, midi: 60, origin: 'take' }], section)).toBe(true);
    expect(hasReferenceNoteInSection([{ timeSec: 14.482, midi: 60, origin: 'take' }], section)).toBe(false);
    expect(hasReferenceNoteInSection([{ timeSec: 14.4816, midi: 60, origin: 'take' }], section)).toBe(false);
  });

  it('leaves a note held from before A through B sounding from B on after a save', () => {
    const stored: ReferencePitchEvent[] = [{ timeSec: 5, midi: 70, origin: 'manual' }];
    const section = { startSec: 10, endSec: 20 };

    const result = replaceReferenceInSection(stored, section, guideEventsOf([{ startSec: 12, endSec: 15, midi: 60 }], section));

    expect(heldMidi(result, 20.5)).toBe(70);
    expect(heldReferenceAt(result, 20.5, 0)?.origin).toBe('manual');
    expect(result.filter((event) => event.timeSec === 20)).toEqual([{ timeSec: 20, midi: 70, origin: 'manual' }]);
    expect(heldMidi(result, 16)).toBeNull();
  });

  it('puts a note of the section that is held past B back at B with its origin', () => {
    const stored: ReferencePitchEvent[] = [{ timeSec: 15, midi: 72, origin: 'analysis', confidence: 0.8 }, { timeSec: 25, midi: null, origin: 'analysis' }];
    const section = { startSec: 10, endSec: 20 };

    const result = replaceReferenceInSection(stored, section, guideEventsOf([{ startSec: 11, endSec: 13, midi: 60 }], section));

    expect(heldMidi(result, 20.5)).toBe(72);
    expect(heldReferenceAt(result, 20.5, 0)?.origin).toBe('analysis');
    expect(heldMidi(result, 25.5)).toBeNull();
  });

  it('adds no event at B when what is heard from B on did not change', () => {
    const section = { startSec: 10, endSec: 20 };
    const none = replaceReferenceInSection([], section, guideEventsOf([{ startSec: 12, endSec: 15, midi: 60 }], section));
    expect(none.map((event) => event.timeSec)).toEqual([10, 12, 15]);
    const rest = replaceReferenceInSection([{ timeSec: 5, midi: null, origin: 'manual' }], section, guideEventsOf([{ startSec: 12, endSec: 15, midi: 60 }], section));
    expect(rest.map((event) => event.timeSec)).toEqual([5, 10, 12, 15]);
  });

  it('removes a take release range with no take note left in it, a rest at A for a take note held in, and B as it was', () => {
    const saved = { startSec: 10, endSec: 20 };
    const stored = replaceReferenceInSection([], saved, guideEventsOf([
      { startSec: 10.5, endSec: 12.8, midi: 60 }, { startSec: 13, endSec: 13.9, midi: 62 }, { startSec: 15, endSec: 19, midi: 64 }
    ], saved));
    const range = { startSec: 12.3, endSec: 14.3 };
    const beforeB = heldMidi(stored, 14.35);

    const result = removeOriginInSection(stored, range, 'take');

    expect(result.filter((event) => event.midi !== null && event.origin === 'take' && event.timeSec >= 12.3 && event.timeSec < 14.3)).toEqual([]);
    expect(heldMidi(result, 13.5)).toBeNull();
    expect(heldMidi(result, 14.35)).toBe(beforeB);
    expect(heldMidi(result, 15.5)).toBe(64);
  });

  it('puts a take note of the released range that is held past B back at B', () => {
    const stored: ReferencePitchEvent[] = [{ timeSec: 12, midi: 62, origin: 'take' }, { timeSec: 25, midi: null, origin: 'take' }];

    const result = removeOriginInSection(stored, { startSec: 10, endSec: 20 }, 'take');

    expect(heldMidi(result, 20.5)).toBe(62);
    expect(heldMidi(result, 15)).toBeNull();
    expect(heldMidi(result, 25.5)).toBeNull();
  });

  it('reads what was held before B like the player does: of two events on one millisecond the later one in the list', () => {
    const stored: ReferencePitchEvent[] = [{ timeSec: 5, midi: null, origin: 'manual' }, { timeSec: 5, midi: 70, origin: 'manual' }];
    const section = { startSec: 10, endSec: 20 };

    const result = replaceReferenceInSection(stored, section, guideEventsOf([{ startSec: 11, endSec: 13, midi: 60 }], section));

    expect(heldMidi(result, 20.5)).toBe(70);
  });

  it('adds no event at B when one already sits there, even one that is not on a whole millisecond', () => {
    const atB: ReferencePitchEvent = { timeSec: 20.0004, midi: 64, origin: 'manual' };
    const section = { startSec: 10, endSec: 20 };

    const result = replaceReferenceInSection([{ timeSec: 5, midi: 70, origin: 'manual' }, atB], section, guideEventsOf([{ startSec: 11, endSec: 13, midi: 60 }], section));

    expect(result.filter((event) => Math.round(event.timeSec) === 20)).toEqual([atB]);
  });

  it('puts no rest at A for what the release leaves alone: a note of another origin, a rest, or an event already at A', () => {
    const section = { startSec: 10, endSec: 20 };
    const atA = (events: ReferencePitchEvent[]) => removeOriginInSection(events, section, 'take').filter((event) => event.timeSec === 10);

    expect(atA([{ timeSec: 5, midi: 70, origin: 'manual' }, { timeSec: 12, midi: 62, origin: 'take' }])).toEqual([]);
    expect(atA([{ timeSec: 5, midi: 60, origin: 'take' }, { timeSec: 7, midi: null, origin: 'take' }, { timeSec: 12, midi: 62, origin: 'take' }])).toEqual([]);
    const manualAtA: ReferencePitchEvent = { timeSec: 10, midi: 55, origin: 'manual' };
    expect(atA([{ timeSec: 8, midi: 50, origin: 'take' }, manualAtA, { timeSec: 12, midi: 62, origin: 'take' }])).toEqual([manualAtA]);
  });

  it('keeps an event whose time is not a finite number untouched, after the ordered events, in a save and in a release', () => {
    const broken: ReferencePitchEvent = { timeSec: Number.NaN, midi: 61, origin: 'manual' };
    const section = { startSec: 10, endSec: 20 };

    const saved = replaceReferenceInSection([broken, { timeSec: 5, midi: 70, origin: 'manual' }], section, guideEventsOf([{ startSec: 12, endSec: 15, midi: 60 }], section));
    const released = removeOriginInSection([{ timeSec: 12, midi: 62, origin: 'take' }, broken], section, 'take');

    expect(saved.at(-1)).toBe(broken);
    expect(released.at(-1)).toBe(broken);
    expect(released.filter((event) => Number.isFinite(event.timeSec)).every((event) => event.timeSec >= 20)).toBe(true);
  });

  it('keeps the other origins of the released range and the rest of the reference as the very same objects', () => {
    const manual: ReferencePitchEvent = { timeSec: 13, midi: 63, origin: 'manual' };
    const outside: ReferencePitchEvent = { timeSec: 30, midi: 50, origin: 'take' };

    const result = removeOriginInSection([{ timeSec: 12, midi: 62, origin: 'take' }, manual, outside], { startSec: 10, endSec: 20 }, 'take');

    expect(result).toContain(manual);
    expect(result).toContain(outside);
  });
});

// redesign-2026-11.md §6 R3-5 세부 결정 3: the copy a section covers reads A and B as the stored times are written.
describe('the reference copy of a section whose A and B are not whole milliseconds', () => {
  const stored: ReferencePitchEvent[] = [
    { timeSec: 10, midi: 50, origin: 'take' },
    { timeSec: 12.483, midi: 67, origin: 'take' },
    { timeSec: 13.9, midi: null, origin: 'take' },
    { timeSec: 14.483, midi: 50, origin: 'take' },
    { timeSec: 16, midi: null, origin: 'take' }
  ];

  it('holds the note that sits on the millisecond A rounds to, and leaves out the event on the millisecond B rounds to', () => {
    const copy = referenceEventsForSection(stored, { startSec: 12.4826, endSec: 14.4826 });

    expect(copy.map((event) => [event.timeSec, event.midi])).toEqual([[12.483, 67], [13.9, null]]);
  });

  it('leaves out the event on the millisecond B rounds to when B itself is a little later', () => {
    const copy = referenceEventsForSection(stored, { startSec: 12.4826, endSec: 14.4834 });

    expect(copy.map((event) => event.timeSec)).toEqual([12.483, 13.9]);
  });

  it('takes the note held before A when A rounds down onto nothing, and the event on the rounded B is outside', () => {
    const copy = referenceEventsForSection(stored, { startSec: 12.4824, endSec: 14.4826 });

    expect(copy.map((event) => event.timeSec)).toEqual([10, 12.483, 13.9]);
  });
});
