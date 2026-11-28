import {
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
