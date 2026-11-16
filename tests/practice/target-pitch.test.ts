import type { DetectedPitch, PitchTarget } from '../../src/audio/pitch';
import type { ReferencePitchEvent } from '../../src/practice/reference-pitch';
import {
  createOctaveNoticeTracker,
  resolveFrameTarget,
  summarizeTake,
  targetDeviationCents,
  targetPitchStatus,
  type OctaveNotice
} from '../../src/practice/target-pitch';

// Target-note feedback and take summary 1-5. Timestamps start at a raw
// performance.now value so a section time printed from it, not from the take's
// first frame, is caught.
const T0 = 812_400;
const A4: PitchTarget = { midi: 69, kind: 'warmup' };

function frame(offsetMs: number, note: string, cents: number, target: PitchTarget | null = A4, voiced = true): DetectedPitch {
  return { timestampMs: T0 + offsetMs, frequencyHz: 440, note, cents, confidence: voiced ? 0.9 : 0, voiced, target };
}

/** Frames every `stepMs` from `fromMs` (inclusive) to `toMs` (inclusive). */
function run(fromMs: number, toMs: number, stepMs: number, make: (offsetMs: number) => DetectedPitch): DetectedPitch[] {
  const frames: DetectedPitch[] = [];
  for (let offsetMs = fromMs; offsetMs <= toMs; offsetMs += stepMs) {
    frames.push(make(offsetMs));
  }
  return frames;
}

function summary(frames: readonly DetectedPitch[]) {
  const result = summarizeTake(frames);
  if (result.kind !== 'summary') {
    throw new Error(`expected a summary, got ${result.kind}`);
  }
  return result;
}

// Elements each counted Array.prototype call copies or scans, plus every element
// an array iterator yields (the PR2 pattern of tests/ui/pitch-display.test.ts).
type ArrayWorkMeasure = (array: readonly unknown[], args: readonly unknown[], result: unknown) => number;
const COUNTED_ARRAY_WORK: Readonly<Record<string, ArrayWorkMeasure>> = {
  slice: (_array, _args, result) => (result as unknown[]).length,
  map: (array) => array.length,
  filter: (array) => array.length,
  indexOf: (array, _args, result) => (result === -1 ? array.length : (result as number) + 1),
  unshift: (array, args) => array.length - args.length
};

function countArrayElementWork(work: () => void): number {
  const prototype = Array.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
  const originals = new Map<string, (...args: unknown[]) => unknown>();
  const originalIterator = Array.prototype[Symbol.iterator];
  let elements = 0;
  try {
    for (const [name, measure] of Object.entries(COUNTED_ARRAY_WORK)) {
      const original = prototype[name];
      originals.set(name, original);
      prototype[name] = function countedArrayCall(this: unknown[], ...args: unknown[]) {
        const result = original.apply(this, args);
        elements += measure(this, args, result);
        return result;
      };
    }
    Array.prototype[Symbol.iterator] = function countedArrayIterator(this: unknown[]) {
      const iterator = originalIterator.call(this);
      const counted = {
        next: () => {
          const step = iterator.next();
          elements += step.done ? 0 : 1;
          return step;
        },
        [Symbol.iterator]: () => counted
      };
      return counted as unknown as ReturnType<typeof originalIterator>;
    };
    work();
  } finally {
    Array.prototype[Symbol.iterator] = originalIterator;
    originals.forEach((original, name) => {
      prototype[name] = original;
    });
  }
  return elements;
}

function countIndexReads<T>(items: readonly T[]): { items: readonly T[]; reads: () => number } {
  let reads = 0;
  const proxy = new Proxy(items, {
    get(target, property, receiver) {
      if (typeof property === 'string' && /^\d+$/.test(property)) {
        reads += 1;
      }
      return Reflect.get(target, property, receiver);
    }
  });
  return { items: proxy, reads: () => reads };
}

describe('the target of a reported frame (Target-note feedback 1)', () => {
  const REFERENCE: ReferencePitchEvent[] = [
    { timeSec: 0, midi: 60, origin: 'analysis', confidence: 0.9 },
    { timeSec: 1, midi: null, origin: 'analysis' },
    { timeSec: 2, midi: 64 },
    { timeSec: 3, midi: 67, origin: 'manual' }
  ];

  it('is the scheduled warm-up note, read with the sharp-tolerant note parser', () => {
    expect(resolveFrameTarget({ warmupTargetNote: 'A4', referencePitches: [], sourceTimeSec: null, semitoneShift: 0 }))
      .toEqual({ midi: 69, kind: 'warmup' });
    expect(resolveFrameTarget({ warmupTargetNote: 'C♯4', referencePitches: [], sourceTimeSec: null, semitoneShift: 0 }))
      .toEqual({ midi: 61, kind: 'warmup' });
    expect(resolveFrameTarget({ warmupTargetNote: 'C#4', referencePitches: [], sourceTimeSec: null, semitoneShift: 0 }))
      .toEqual({ midi: 61, kind: 'warmup' });
  });

  it('prefers the warm-up note over a held reference note', () => {
    expect(resolveFrameTarget({ warmupTargetNote: 'D4', referencePitches: REFERENCE, sourceTimeSec: 0.5, semitoneShift: 2 }))
      .toEqual({ midi: 62, kind: 'warmup' });
  });

  it('is the held reference note at the source time transposed by the active shift, an analysis note as an estimate', () => {
    expect(resolveFrameTarget({ warmupTargetNote: null, referencePitches: REFERENCE, sourceTimeSec: 0.5, semitoneShift: 2 }))
      .toEqual({ midi: 62, kind: 'estimate' });
    expect(resolveFrameTarget({ warmupTargetNote: null, referencePitches: REFERENCE, sourceTimeSec: 0.5, semitoneShift: -3 }))
      .toEqual({ midi: 57, kind: 'estimate' });
  });

  it('labels a legacy reference without an origin and a manual one as manual, never as an estimate', () => {
    expect(resolveFrameTarget({ warmupTargetNote: null, referencePitches: REFERENCE, sourceTimeSec: 2.5, semitoneShift: 0 }))
      .toEqual({ midi: 64, kind: 'manual' });
    expect(resolveFrameTarget({ warmupTargetNote: null, referencePitches: REFERENCE, sourceTimeSec: 3.5, semitoneShift: 1 }))
      .toEqual({ midi: 68, kind: 'manual' });
  });

  it('has no target in a reference gap, before the first event, at an unknown or non-finite time, or without either source', () => {
    for (const sourceTimeSec of [1.5, -0.1, null, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(resolveFrameTarget({ warmupTargetNote: null, referencePitches: REFERENCE, sourceTimeSec, semitoneShift: 0 }), String(sourceTimeSec))
        .toBeNull();
    }
    expect(resolveFrameTarget({ warmupTargetNote: null, referencePitches: [], sourceTimeSec: 0.5, semitoneShift: 0 })).toBeNull();
    expect(resolveFrameTarget({ warmupTargetNote: 'not a note', referencePitches: [], sourceTimeSec: null, semitoneShift: 0 })).toBeNull();
  });

  it('reads at most ceil(log2 n) + 2 reference events per frame in a 1 200-event song', () => {
    const events = Array.from({ length: 1_200 }, (_, index): ReferencePitchEvent => ({
      timeSec: index * 0.15, midi: 55 + (index % 12), origin: 'analysis', confidence: 0.9
    }));
    const bound = Math.ceil(Math.log2(events.length)) + 2;

    for (const sourceTimeSec of [0, 0.1, 37.5, 90.01, 179.85, 500]) {
      const counted = countIndexReads(events);
      const target = resolveFrameTarget({ warmupTargetNote: null, referencePitches: counted.items, sourceTimeSec, semitoneShift: 0 });

      expect(target?.kind).toBe('estimate');
      expect(counted.reads(), `reads at ${sourceTimeSec}`).toBeLessThanOrEqual(bound);
    }
  });
});

describe('the deviation from a target (Target-note feedback 2)', () => {
  it('measures the calibrated note and cents, not the raw frequency', () => {
    expect(targetDeviationCents({ note: 'A4', cents: 20 }, 69)).toBe(20);
    expect(targetDeviationCents({ note: 'A#4', cents: -10 }, 69)).toBe(90);
    expect(targetDeviationCents({ note: 'G♯4', cents: 5 }, 69)).toBe(-95);
  });

  it('does not fold octaves: the cents are measured as sung (specs/redesign-2026-11.md §9.5)', () => {
    expect(targetDeviationCents({ note: 'C3', cents: 0 }, 60)).toBe(-1_200);
    expect(targetDeviationCents({ note: 'A3', cents: 0 }, 69)).toBe(-1_200);
    expect(targetDeviationCents({ note: 'A5', cents: -30 }, 69)).toBe(1_170);
    expect(targetDeviationCents({ note: 'D#4', cents: 0 }, 69)).toBe(-600);
    expect(targetDeviationCents({ note: 'D#5', cents: 0 }, 69)).toBe(600);
    expect(targetDeviationCents({ note: 'D#4', cents: 1 }, 69)).toBe(-599);
    expect(targetDeviationCents({ note: 'D#5', cents: 1 }, 69)).toBe(601);
    expect(targetDeviationCents({ note: 'A2', cents: 10 }, 69)).toBe(-2_390);
  });

  it('has no deviation for a note it cannot read', () => {
    expect(targetDeviationCents({ note: '—', cents: 0 }, 69)).toBeNull();
  });

  it('is on target within 25 cents inclusive, high above and low below, naming the target note', () => {
    const status = (note: string, cents: number, target: PitchTarget = A4) => targetPitchStatus({ voiced: true, note, cents, target });

    expect(status('A4', 20)).toEqual({ verdict: 'on-target', targetNote: 'A4', kind: 'warmup' });
    expect(status('A4', 25)?.verdict).toBe('on-target');
    expect(status('A4', -25)?.verdict).toBe('on-target');
    expect(status('A4', 26)?.verdict).toBe('high');
    expect(status('A4', 30)?.verdict).toBe('high');
    expect(status('A4', -26)?.verdict).toBe('low');
    expect(status('A4', -30)?.verdict).toBe('low');
    expect(status('A3', 0)?.verdict).toBe('low');
    expect(status('A5', 0)?.verdict).toBe('high');
    expect(status('C3', 0, { midi: 60, kind: 'warmup' })).toEqual({ verdict: 'low', targetNote: 'C4', kind: 'warmup' });
    expect(status('C♯4', 0, { midi: 61, kind: 'estimate' })).toEqual({ verdict: 'on-target', targetNote: 'C♯4', kind: 'estimate' });
  });

  it('gives no targeted status without a valid target or for an unvoiced frame', () => {
    expect(targetPitchStatus({ voiced: true, note: 'A4', cents: 0 })).toBeNull();
    expect(targetPitchStatus({ voiced: true, note: 'A4', cents: 0, target: null })).toBeNull();
    expect(targetPitchStatus({ voiced: false, note: '—', cents: 0, target: A4 })).toBeNull();
    expect(targetPitchStatus({ voiced: true, note: 'A4', cents: 0, target: { midi: Number.NaN, kind: 'warmup' } })).toBeNull();
    expect(targetPitchStatus({ voiced: true, note: 'A4', cents: 0, target: { midi: 69, kind: 'guess' } as unknown as PitchTarget })).toBeNull();
  });
});

describe('the take summary (Target-note feedback 3-5)', () => {
  it('reports the counted share within ±25 cents, the time-weighted mean deviation and a high section', () => {
    // A4 throughout: the first frame starts the target, so frames before 150 ms
    // are not counted; the last frame has no next frame and counts no time.
    const frames = run(0, 1_900, 100, (offsetMs) => frame(offsetMs, 'A4', offsetMs < 1_200 ? 10 : 40));

    const result = summary(frames);

    // Counted: 200-1100 on (1 000 ms at 10 cents), 1200-1800 high (700 ms at 40 cents).
    expect(result.onTargetPercent).toBe(58);
    expect(result.meanDeviationCents).toBe(22);
    expect(result.sections).toEqual([{ side: 'high', startMs: 1_200, endMs: 1_900 }]);
    expect(result.againstEstimate).toBe(false);
  });

  it('rounds the share down to a whole percent', () => {
    const frames = [
      frame(0, 'A4', 0),
      frame(150, 'A4', 50),
      ...run(160, 2_560, 100, (offsetMs) => frame(offsetMs, 'A4', 0)),
      frame(2_650, 'A4', 0)
    ];

    const result = summary(frames);

    // 10 ms high out of 2 500 ms counted: 99.6 %.
    expect(result.onTargetPercent).toBe(99);
    expect(result.meanDeviationCents).toBe(0);
  });

  it('counts a frame for at most 250 ms after a throttled gap', () => {
    const frames = [
      ...run(0, 1_000, 100, (offsetMs) => frame(offsetMs, 'A4', 0)),
      frame(1_100, 'A4', 60),
      ...run(2_100, 2_400, 100, (offsetMs) => frame(offsetMs, 'A4', 0))
    ];

    const result = summary(frames);

    // Counted 200-1000 on (900 ms), 1100 high (250 ms, not 1 000), 2100-2300 on (300 ms).
    expect(result.onTargetPercent).toBe(Math.floor((100 * 1_200) / 1_450));
    expect(result.meanDeviationCents).toBe(Math.round((60 * 250) / 1_450));
  });

  it('weights frames at 167 ms and at 120 ms spacing by the time until the next frame', () => {
    const at167 = run(0, 167 * 9, 167, (offsetMs) => frame(offsetMs, 'A4', offsetMs >= 167 * 6 ? -40 : 0));
    // Counted: 167-835 on (5 x 167), 1002-1336 low (3 x 167); the last frame, 1503, counts none.
    expect(summary(at167)).toMatchObject({ onTargetPercent: Math.floor((100 * 5) / 8), meanDeviationCents: Math.round((40 * 3) / 8) });

    const at120 = run(0, 120 * 11, 120, (offsetMs) => frame(offsetMs, 'A4', offsetMs >= 120 * 8 ? 40 : 0));
    // 0 and 120 fall in the 150 ms window; counted: 240-840 on (6 x 120), 960-1200 high (3 x 120).
    expect(summary(at120)).toMatchObject({ onTargetPercent: Math.floor((100 * 6) / 9), meanDeviationCents: Math.round((40 * 3) / 9) });
  });

  it('needs 1 s of counted voiced targeted time: 999 ms says not enough, 1 000 ms summarizes', () => {
    const exactlyOneSecond = run(0, 1_200, 100, (offsetMs) => frame(offsetMs, 'A4', 0));
    const justUnder = [...run(0, 1_100, 100, (offsetMs) => frame(offsetMs, 'A4', 0)), frame(1_199, 'A4', 0)];

    expect(summarizeTake(exactlyOneSecond).kind).toBe('summary');
    expect(summarizeTake(justUnder)).toMatchObject({ kind: 'not-enough', reason: 'short-targeted-voice' });
  });

  it('says not enough for a take without frames, without targets, or with only unvoiced targeted frames', () => {
    expect(summarizeTake([])).toEqual({ kind: 'not-enough', reason: 'short-voice', seconds: 0 });
    expect(summarizeTake(run(0, 3_000, 100, (offsetMs): DetectedPitch => ({
      timestampMs: T0 + offsetMs, frequencyHz: 440, note: 'A4', cents: 0, confidence: 0.9, voiced: true
    })))).toEqual({ kind: 'not-enough', reason: 'no-reference' });
    expect(summarizeTake(run(0, 3_000, 100, (offsetMs) => frame(offsetMs, 'A4', 0, null)))).toEqual({ kind: 'not-enough', reason: 'no-reference' });
    expect(summarizeTake(run(0, 3_000, 100, (offsetMs) => frame(offsetMs, '—', 0, A4, false)))).toEqual({ kind: 'not-enough', reason: 'short-voice', seconds: 0 });
  });

  describe('the reason a take cannot be summarized (redesign §6 R3-2)', () => {
    /** Voiced frames every 100 ms from 0 up to but not including `toMs`, then an unvoiced frame at `endMs`. */
    const voicedThenEnd = (toMs: number, endMs: number, target: PitchTarget | null) => [
      ...run(0, toMs - 100, 100, (offsetMs) => frame(offsetMs, 'A4', 0, target)),
      frame(endMs, '—', 0, target, false)
    ];

    it('names short voice with its seconds when the voiced time is under 1.0 s, even without a reference', () => {
      expect(summarizeTake(voicedThenEnd(600, 600, null))).toEqual({ kind: 'not-enough', reason: 'short-voice', seconds: 0.6 });
      expect(summarizeTake(voicedThenEnd(600, 600, A4))).toEqual({ kind: 'not-enough', reason: 'short-voice', seconds: 0.6 });
      expect(summarizeTake(voicedThenEnd(1_000, 999, null))).toMatchObject({ reason: 'short-voice' });
      expect(summarizeTake(voicedThenEnd(1_000, 1_000, null))).toEqual({ kind: 'not-enough', reason: 'no-reference' });
    });

    it('names a missing reference when there is 1.0 s of voice and no frame has a target', () => {
      expect(summarizeTake(voicedThenEnd(1_200, 1_200, null))).toEqual({ kind: 'not-enough', reason: 'no-reference' });
    });

    it('names short targeted voice with the seconds of targeted frames when only part of the voice has a target', () => {
      const frames = [
        ...run(0, 900, 100, (offsetMs) => frame(offsetMs, 'A4', 0, null)),
        ...run(1_000, 1_800, 100, (offsetMs) => frame(offsetMs, 'A4', 0, A4)),
        frame(1_900, '—', 0, A4, false)
      ];
      // The seconds are the time of the targeted frames, 9 of 100 ms; the target change at 1 000 (a 150 ms window) leaves 7 counted.
      expect(summarizeTake(frames)).toEqual({ kind: 'not-enough', reason: 'short-targeted-voice', seconds: 0.9 });
    });

    it('shows the targeted time, not the counted time, over notes that each lose 150 ms to the target change', () => {
      // Four notes of 200 ms: 0.8 s of targeted voice (under 1.0 s), of which 0.2 s count; the voice itself is 1.0 s.
      const notes = [60, 62, 64, 65].flatMap((midi, index) => run(index * 200, index * 200 + 100, 100, (offsetMs) => frame(offsetMs, 'A4', 0, { midi, kind: 'manual' })));
      const frames = [...notes, ...run(800, 1_000, 100, (offsetMs) => frame(offsetMs, 'A4', 0, null)), frame(1_100, '—', 0, null, false)];
      expect(summarizeTake(frames)).toEqual({ kind: 'not-enough', reason: 'short-targeted-voice', seconds: 0.8 });
    });

    it('counts a gap over 250 ms as no voiced time, and a gap of 250 ms as 250', () => {
      const withGap = (gapMs: number) => [
        ...run(0, 800, 100, (offsetMs) => frame(offsetMs, 'A4', 0, null)),
        frame(800 + gapMs, 'A4', 0, null),
        frame(900 + gapMs, '—', 0, null, false)
      ];
      // 8 frames of 100 ms, the frame before the gap, and the frame after it.
      expect(summarizeTake(withGap(251))).toEqual({ kind: 'not-enough', reason: 'short-voice', seconds: 0.9 });
      expect(summarizeTake(withGap(250))).toEqual({ kind: 'not-enough', reason: 'no-reference' });
    });

    it('does not let a malformed timestamp add voiced time', () => {
      const frames = run(0, 800, 100, (offsetMs) => ({ ...frame(offsetMs, 'A4', 0, null), timestampMs: offsetMs === 400 ? Number.NaN : T0 + offsetMs }));
      expect(summarizeTake(frames)).toMatchObject({ reason: 'short-voice' });
    });
  });

  it('excludes unvoiced and untargeted frames from the share, the mean and the 1 s threshold', () => {
    // Every other frame is unvoiced but still carries a detected note far off the target.
    const withUnvoiced = (toMs: number) => run(0, toMs, 100, (offsetMs) => (
      offsetMs % 200 === 0 ? frame(offsetMs, 'A4', 0) : frame(offsetMs, 'A4', 300, A4, false)
    ));

    // Counted: the voiced frames 200-2800, 100 ms each.
    expect(summary(withUnvoiced(3_000))).toMatchObject({ onTargetPercent: 100, meanDeviationCents: 0, sections: [] });
    // Only 900 ms of voiced frames count up to 2 000 ms (the first is in the 150 ms window): not enough; the targeted time is 1.0 s.
    expect(summarizeTake(withUnvoiced(2_000))).toEqual({ kind: 'not-enough', reason: 'short-targeted-voice', seconds: 1 });

    // Every other frame has no target, so each targeted frame starts a target
    // and lies in its own 150 ms window: nothing is counted.
    const withUntargeted = run(0, 3_000, 100, (offsetMs) => (
      offsetMs % 200 === 0 ? frame(offsetMs, 'A4', 0) : frame(offsetMs, 'A4', 300, null)
    ));
    expect(summarizeTake(withUntargeted)).toEqual({ kind: 'not-enough', reason: 'short-targeted-voice', seconds: 1.5 });

    const mixed = [
      ...run(0, 1_500, 100, (offsetMs) => frame(offsetMs, 'A4', 0)),
      frame(1_600, '—', 0, A4, false),
      frame(1_700, 'A4', 300, null),
      frame(1_800, 'A4', 300)
    ];
    // Counted: 200-1500 on (1 400 ms). The unvoiced and untargeted frames add no
    // time and no deviation, and 1 800 lies in the window of its new target.
    expect(summary(mixed)).toMatchObject({ onTargetPercent: 100, meanDeviationCents: 0, sections: [] });
  });

  it('counts frames sung an octave off as off target, low below and high above, like the live status', () => {
    const below = run(0, 1_500, 100, (offsetMs) => frame(offsetMs, 'A3', 0));
    const above = run(0, 1_500, 100, (offsetMs) => frame(offsetMs, 'A5', 0));

    expect(summary(below)).toMatchObject({ onTargetPercent: 0, meanDeviationCents: 1_200, sections: [{ side: 'low', startMs: 200, endMs: 1_500 }] });
    expect(summary(above)).toMatchObject({ onTargetPercent: 0, meanDeviationCents: 1_200, sections: [{ side: 'high', startMs: 200, endMs: 1_500 }] });
  });

  it('measures a tritone below as −600 (low) and one above as +600 (high), unfolded', () => {
    const below = run(0, 1_500, 100, (offsetMs) => frame(offsetMs, 'D#4', 0));
    const above = run(0, 1_500, 100, (offsetMs) => frame(offsetMs, 'D#5', 0));

    expect(summary(below)).toMatchObject({ onTargetPercent: 0, meanDeviationCents: 600, sections: [{ side: 'low', startMs: 200, endMs: 1_500 }] });
    expect(summary(above)).toMatchObject({ onTargetPercent: 0, meanDeviationCents: 600, sections: [{ side: 'high', startMs: 200, endMs: 1_500 }] });
  });

  it('uses the stored note and cents even when the stored frequency disagrees', () => {
    const frames = run(0, 1_500, 100, (offsetMs) => ({ ...frame(offsetMs, 'A4', 0), frequencyHz: 466.16 }));

    expect(summary(frames)).toMatchObject({ onTargetPercent: 100, meanDeviationCents: 0 });
  });

  it('does not restart the window for a frame whose target has the same kind and note', () => {
    // A song estimate whose analysis events arrive every 0.15 s with the same note.
    const estimate: PitchTarget = { midi: 69, kind: 'estimate' };
    const frames = run(0, 1_300, 100, (offsetMs) => frame(offsetMs, 'A4', 0, { ...estimate }));

    const result = summary(frames);

    // Only the first target start is excluded: counted 200-1200 = 1 100 ms.
    expect(result.onTargetPercent).toBe(100);
    expect(summarizeTake(frames.slice(0, -1)).kind).toBe('summary');
    expect(summarizeTake(frames.slice(0, -2)).kind).toBe('not-enough');
  });

  it('excludes the 150 ms after a change of target note or kind, from that frame', () => {
    const toB4: PitchTarget = { midi: 71, kind: 'warmup' };
    const toEstimate: PitchTarget = { midi: 71, kind: 'estimate' };
    const frames = [
      ...run(0, 1_100, 100, (offsetMs) => frame(offsetMs, 'A4', 0)),
      // Target B4 from 1 200: 1 200 and 1 300 fall in its window and are sung low.
      ...run(1_200, 1_300, 100, (offsetMs) => frame(offsetMs, 'A4', 0, toB4)),
      ...run(1_400, 1_700, 100, (offsetMs) => frame(offsetMs, 'B4', 0, toB4)),
      // Same note as an estimate from 1 800: 1 800 and 1 900 are excluded again.
      ...run(1_800, 1_900, 100, (offsetMs) => frame(offsetMs, 'C5', 0, toEstimate)),
      ...run(2_000, 2_200, 100, (offsetMs) => frame(offsetMs, 'B4', 0, toEstimate))
    ];

    const result = summary(frames);

    expect(result).toMatchObject({ onTargetPercent: 100, meanDeviationCents: 0, sections: [], againstEstimate: true });
  });

  it('keeps one section sung high across four 0.5 s notes at 120 BPM: a target change does not end it', () => {
    const notes = ['C4', 'D4', 'E4', 'F4'];
    const frames = notes.flatMap((note, index) => run(index * 500, index * 500 + 400, 100, (offsetMs) => (
      frame(offsetMs, note, 40, { midi: 60 + [0, 2, 4, 5][index], kind: 'warmup' })
    )));
    frames.push(frame(2_000, 'F4', 0, { midi: 65, kind: 'warmup' }));

    const result = summary(frames);

    // Each note's first two frames are in its 150 ms window; 3 x 100 ms counted per note.
    expect(result.sections).toEqual([{ side: 'high', startMs: 200, endMs: 2_000 }]);
    expect(result.meanDeviationCents).toBe(40);
  });

  it('ends a section at an on-target frame, at the other side and at an unvoiced or untargeted frame', () => {
    const highThenLow = [
      ...run(0, 800, 100, (offsetMs) => frame(offsetMs, 'A4', 40)),
      ...run(900, 1_500, 100, (offsetMs) => frame(offsetMs, 'A4', -40)),
      frame(1_600, 'A4', 0),
      frame(1_700, 'A4', 0)
    ];
    expect(summary(highThenLow).sections).toEqual([
      { side: 'high', startMs: 200, endMs: 900 },
      { side: 'low', startMs: 900, endMs: 1_600 }
    ]);

    const brokenByOnTarget = [
      ...run(0, 500, 100, (offsetMs) => frame(offsetMs, 'A4', 40)),
      frame(600, 'A4', 0),
      ...run(700, 1_100, 100, (offsetMs) => frame(offsetMs, 'A4', 40)),
      frame(1_200, 'A4', 0)
    ];
    // 400 ms and 500 ms counted high on either side of the on-target frame.
    expect(summary(brokenByOnTarget).sections).toEqual([{ side: 'high', startMs: 700, endMs: 1_200 }]);

    const brokenByUnvoiced = [
      ...run(0, 1_000, 100, (offsetMs) => frame(offsetMs, 'A4', 40)),
      frame(1_100, '—', 0, A4, false),
      ...run(1_200, 1_500, 100, (offsetMs) => frame(offsetMs, 'A4', 0))
    ];
    expect(summary(brokenByUnvoiced).sections).toEqual([{ side: 'high', startMs: 200, endMs: 1_100 }]);
  });

  it('ends a section at a gap over 250 ms; the same frames without the gap form one section', () => {
    const before = run(0, 600, 100, (offsetMs) => frame(offsetMs, 'A4', 40));
    const withGap = [...before, ...run(1_000, 1_300, 100, (offsetMs) => frame(offsetMs, 'A4', 40)), ...run(1_400, 1_600, 100, (offsetMs) => frame(offsetMs, 'A4', 0))];
    const withoutGap = [...before, ...run(700, 1_000, 100, (offsetMs) => frame(offsetMs, 'A4', 40)), ...run(1_100, 1_300, 100, (offsetMs) => frame(offsetMs, 'A4', 0))];

    // With the gap: 200-600 counts 400 + 250 ms (one section of 650 ms ending at the
    // capped 850 ms), 1000-1300 counts 400 ms (not listed).
    expect(summary(withGap).sections).toEqual([{ side: 'high', startMs: 200, endMs: 850 }]);
    expect(summary(withoutGap).sections).toEqual([{ side: 'high', startMs: 200, endMs: 1_100 }]);
  });

  it('lists a section of exactly 0.5 s counted time and drops one of 499 ms', () => {
    const lead = run(0, 1_000, 100, (offsetMs) => frame(offsetMs, 'A4', 0));
    const fiveHundred = [...lead, ...run(1_100, 1_500, 100, (offsetMs) => frame(offsetMs, 'A4', -40)), frame(1_600, 'A4', 0)];
    const fourNinetyNine = [...lead, ...run(1_100, 1_500, 100, (offsetMs) => frame(offsetMs, 'A4', -40)), frame(1_599, 'A4', 0)];

    expect(summary(fiveHundred).sections).toEqual([{ side: 'low', startMs: 1_100, endMs: 1_600 }]);
    expect(summary(fourNinetyNine).sections).toEqual([]);
  });

  it('keeps the five longest sections and lists them in time order', () => {
    // Seven high sections of 600, 1 000, 500, 900, 700, 800 and 550 ms, each followed by an on-target frame.
    const lengths = [600, 1_000, 500, 900, 700, 800, 550];
    const frames: DetectedPitch[] = [frame(0, 'A4', 0), frame(100, 'A4', 0)];
    let offsetMs = 200;
    const starts: number[] = [];
    for (const length of lengths) {
      starts.push(offsetMs);
      const steps = length / 50;
      for (let step = 0; step < steps; step += 1) {
        frames.push(frame(offsetMs, 'A4', 40));
        offsetMs += 50;
      }
      frames.push(frame(offsetMs, 'A4', 0));
      offsetMs += 100;
    }

    const result = summary(frames);

    expect(result.sections).toEqual([1, 3, 4, 5, 0].sort((left, right) => left - right).map((index) => ({
      side: 'high', startMs: starts[index], endMs: starts[index] + lengths[index]
    })));
  });

  it('says it is measured against an estimate only when an estimate target was counted', () => {
    const estimate: PitchTarget = { midi: 69, kind: 'estimate' };
    const manual: PitchTarget = { midi: 69, kind: 'manual' };
    const warmupOnly = run(0, 1_500, 100, (offsetMs) => frame(offsetMs, 'A4', 0));
    const manualOnly = run(0, 1_500, 100, (offsetMs) => frame(offsetMs, 'A4', 0, manual));
    const withEstimate = run(0, 1_500, 100, (offsetMs) => frame(offsetMs, 'A4', 0, offsetMs < 800 ? A4 : estimate));
    // The estimate frames fall only in their window or are unvoiced, so none contributes.
    const estimateNeverCounted = [
      ...warmupOnly,
      frame(1_600, 'A4', 0, estimate),
      frame(1_700, '—', 0, estimate, false)
    ];

    expect(summary(warmupOnly).againstEstimate).toBe(false);
    expect(summary(manualOnly).againstEstimate).toBe(false);
    expect(summary(withEstimate).againstEstimate).toBe(true);
    expect(summary(estimateNeverCounted).againstEstimate).toBe(false);
  });

  it('treats malformed stored target fields as no target', () => {
    const malformed: unknown[] = [
      { midi: Number.NaN, kind: 'warmup' },
      { midi: Number.POSITIVE_INFINITY, kind: 'estimate' },
      { midi: '69', kind: 'warmup' },
      { midi: 69, kind: 'perfect' },
      { midi: 69 },
      'A4',
      42
    ];
    for (const target of malformed) {
      const frames = run(0, 2_000, 100, (offsetMs) => ({ ...frame(offsetMs, 'A4', 0), target: target as PitchTarget }));
      expect(summarizeTake(frames), JSON.stringify(target)).toEqual({ kind: 'not-enough', reason: 'no-reference' });
    }
    const valid = run(0, 1_500, 100, (offsetMs) => frame(offsetMs, 'A4', 0));
    const withMalformedTail = [...valid, ...run(1_600, 3_000, 100, (offsetMs) => ({ ...frame(offsetMs, 'A4', 300), target: { midi: Number.NaN, kind: 'warmup' } as PitchTarget }))];
    expect(summary(withMalformedTail)).toMatchObject({ onTargetPercent: 100, meanDeviationCents: 0 });
  });

  it('reads each frame a bounded number of times and does no per-frame array copying for 36 000 frames', () => {
    const frameCount = 36_000;
    const frames = Array.from({ length: frameCount }, (_, index) => {
      const target: PitchTarget = { midi: 60 + (Math.floor(index / 20) % 12), kind: index % 3000 < 1500 ? 'warmup' : 'estimate' };
      if (index % 97 === 96) {
        return frame(index * 100, '—', 0, target, false);
      }
      return frame(index * 100, ['C4', 'C#4', 'D4', 'D#4', 'E4', 'F4', 'F#4', 'G4', 'G#4', 'A4', 'A#4', 'B4'][Math.floor(index / 20) % 12], (index % 9) * 10 - 40, target);
    });
    const counted = countIndexReads(frames);
    let result = summarizeTake([]);

    const elements = countArrayElementWork(() => {
      result = summarizeTake(counted.items);
    });

    expect(result.kind).toBe('summary');
    expect(counted.reads(), `${counted.reads()} frame reads for ${frameCount} frames`).toBeLessThanOrEqual(4 * frameCount);
    expect(elements, `${elements} array elements copied, scanned or iterated for ${frameCount} frames`).toBeLessThanOrEqual(4 * frameCount);
  });

  it('counts a MIDI target only as a whole note from 0 to 127, in the summary and in the live status', () => {
    for (const midi of [1e308, 60.5, -1e9, 128, -1]) {
      const frames = run(0, 2_000, 100, (offsetMs) => frame(offsetMs, 'A4', 0, { midi, kind: 'estimate' }));
      expect(summarizeTake(frames), String(midi)).toEqual({ kind: 'not-enough', reason: 'no-reference' });
      expect(targetPitchStatus({ voiced: true, note: 'A4', cents: 0, target: { midi, kind: 'estimate' } }), String(midi)).toBeNull();
    }
    // A reference note shifted to the edges of the MIDI range is still a target.
    const shiftedHigh = run(0, 2_000, 100, (offsetMs) => frame(offsetMs, 'G9', 0, { midi: 127, kind: 'estimate' }));
    const shiftedLow = run(0, 2_000, 100, (offsetMs) => frame(offsetMs, 'C-1', 30, { midi: 0, kind: 'manual' }));
    expect(summary(shiftedHigh)).toMatchObject({ onTargetPercent: 100, meanDeviationCents: 0, againstEstimate: true });
    expect(summary(shiftedLow)).toMatchObject({ onTargetPercent: 0, meanDeviationCents: 30 });
    expect(targetPitchStatus({ voiced: true, note: 'G9', cents: 0, target: { midi: 127, kind: 'estimate' } })?.verdict).toBe('on-target');
  });

  it('keeps the earlier of two sections with equal counted time when a later longer one arrives', () => {
    // Counted 500, 600 @ 0.8 s, 900, 900, 900, 600 @ 4.5 s, 700 ms, high, on target between them.
    const spec: Array<[number, number]> = [[200, 500], [800, 600], [1_500, 900], [2_500, 900], [3_500, 900], [4_500, 600], [5_200, 700]];
    const frames = run(0, 6_000, 50, (offsetMs) => (
      frame(offsetMs, 'A4', spec.some(([start, length]) => offsetMs >= start && offsetMs < start + length) ? 40 : 0)
    ));

    expect(summary(frames).sections.map(({ startMs, endMs }) => [startMs, endMs])).toEqual([
      [800, 1_400], [1_500, 2_400], [2_500, 3_400], [3_500, 4_400], [5_200, 5_900]
    ]);
  });

  it('keeps the earlier five of six sections with equal counted time', () => {
    // Six high sections of 600 ms counted time each, on target between them.
    const starts = [200, 900, 1_600, 2_300, 3_000, 3_700];
    const frames = run(0, 4_500, 50, (offsetMs) => (
      frame(offsetMs, 'A4', starts.some((start) => offsetMs >= start && offsetMs < start + 600) ? 40 : 0)
    ));

    expect(summary(frames).sections.map(({ startMs, endMs }) => [startMs, endMs])).toEqual([
      [200, 800], [900, 1_500], [1_600, 2_200], [2_300, 2_900], [3_000, 3_600]
    ]);
  });

  it('ends a high section at an unvoiced frame and at an untargeted frame followed by more high frames', () => {
    const lead = run(0, 800, 100, (offsetMs) => frame(offsetMs, 'A4', 40));
    const tail = (fromMs: number) => [...run(fromMs, fromMs + 600, 100, (offsetMs) => frame(offsetMs, 'A4', 40)), frame(fromMs + 700, 'A4', 0)];
    const unvoicedBetween = [...lead, frame(900, 'A4', 40, A4, false), ...tail(1_000)];
    const untargetedBetween = [...lead, frame(900, 'A4', 40, null), ...tail(1_000)];

    expect(summary(unvoicedBetween).sections).toEqual([
      { side: 'high', startMs: 200, endMs: 900 },
      { side: 'high', startMs: 1_000, endMs: 1_700 }
    ]);
    // The target restarts at 1 000 ms, so its first two frames are in the window.
    expect(summary(untargetedBetween).sections).toEqual([
      { side: 'high', startMs: 200, endMs: 900 },
      { side: 'high', startMs: 1_200, endMs: 1_700 }
    ]);
  });

  it('measures section times from the very first stored frame, even an untargeted or unvoiced one', () => {
    const body = [...run(1_000, 2_200, 100, (offsetMs) => frame(offsetMs, 'A4', offsetMs >= 1_600 ? 40 : 0)), frame(2_300, 'A4', 0)];
    const untargetedStart = [...run(0, 900, 100, (offsetMs) => frame(offsetMs, 'A4', 0, null)), ...body];
    const unvoicedStart = [...run(0, 900, 100, (offsetMs) => frame(offsetMs, '—', 0, A4, false)), ...body];

    expect(summary(untargetedStart).sections).toEqual([{ side: 'high', startMs: 1_600, endMs: 2_300 }]);
    // The unvoiced lead carries the same target, so the window ends at 150 ms and 1 000 ms counts.
    expect(summary(unvoicedStart).sections).toEqual([{ side: 'high', startMs: 1_600, endMs: 2_300 }]);
  });

  it('rounds a mean deviation with a fractional part of .5 or more up', () => {
    const frames = run(0, 1_800, 100, (offsetMs) => frame(offsetMs, 'A4', offsetMs >= 1_100 ? 41 : 0));

    // Counted 200-1000 on (900 ms) and 1100-1700 at 41 cents (700 ms): 41 x 700 / 1 600 = 17.94.
    expect(summary(frames)).toMatchObject({ onTargetPercent: 56, meanDeviationCents: 18 });
  });

  it('counts a frame 150 ms after a target change but not one at 149 ms', () => {
    const at149 = [frame(0, 'A4', 0), frame(149, 'A4', 40), ...run(249, 1_449, 100, (offsetMs) => frame(offsetMs, 'A4', 0))];
    const at150 = [frame(0, 'A4', 0), frame(150, 'A4', 40), ...run(250, 1_450, 100, (offsetMs) => frame(offsetMs, 'A4', 0))];

    expect(summary(at149)).toMatchObject({ onTargetPercent: 100, meanDeviationCents: 0 });
    // 150 counts 100 ms high out of 1 300 ms.
    expect(summary(at150)).toMatchObject({ onTargetPercent: 92, meanDeviationCents: 3 });
  });

  it('keeps a section across a gap of exactly 250 ms and ends it at 251 ms', () => {
    const take = (gapMs: number) => {
      const resume = 400 + gapMs;
      return [
        ...run(0, 400, 100, (offsetMs) => frame(offsetMs, 'A4', 40)),
        ...run(resume, resume + 200, 100, (offsetMs) => frame(offsetMs, 'A4', 40)),
        ...run(resume + 300, resume + 800, 100, (offsetMs) => frame(offsetMs, 'A4', 0))
      ];
    };

    // 200-400 count 450 ms and the frames after the gap 300 ms: only together do they reach 0.5 s.
    expect(summary(take(250)).sections).toEqual([{ side: 'high', startMs: 200, endMs: 950 }]);
    expect(summary(take(251)).sections).toEqual([]);
  });
});

describe('the octave notice of the Practice live status (Target-note feedback 2, redesign §9.5)', () => {
  /** Feeds the frames in order and returns the notice for each. */
  function notices(frames: readonly DetectedPitch[]): (OctaveNotice | null)[] {
    const tracker = createOctaveNoticeTracker();
    return frames.map((pitch) => tracker.observe(pitch));
  }

  it('shows octave-below once a C3 sung against target C4 has lasted 0.5 s of frame time', () => {
    const C4: PitchTarget = { midi: 60, kind: 'warmup' };
    const result = notices(run(0, 600, 50, (offsetMs) => frame(offsetMs, 'C3', 0, C4)));

    expect(result.slice(0, 10)).toEqual(Array(10).fill(null));
    expect(result.slice(10)).toEqual(['octave-below', 'octave-below', 'octave-below']);
  });

  it('shows octave-above for a pitch an octave above the target', () => {
    expect(notices(run(0, 500, 100, (offsetMs) => frame(offsetMs, 'A5', 10))).at(-1)).toBe('octave-above');
  });

  it('shows the notice at exactly 500 ms and not at 499 ms', () => {
    expect(notices([frame(0, 'A3', 0), frame(499, 'A3', 0)])).toEqual([null, null]);
    expect(notices([frame(0, 'A3', 0), frame(250, 'A3', 0), frame(500, 'A3', 0)])).toEqual([null, null, 'octave-below']);
  });

  it('has no notice after 0.49 s in the octave band', () => {
    expect(notices(run(0, 490, 10, (offsetMs) => frame(offsetMs, 'A3', 0)))).toEqual(Array(50).fill(null));
  });

  it('takes deviations within 50 cents of ±1200 inclusive as the band and nothing beyond', () => {
    const held = (note: string, cents: number) => notices(run(0, 1_000, 100, (offsetMs) => frame(offsetMs, note, cents))).at(-1);

    // Against A4: +1150, +1250, −1150 and −1250 are in the band.
    expect(held('A5', -50)).toBe('octave-above');
    expect(held('A5', 50)).toBe('octave-above');
    expect(held('A3', 50)).toBe('octave-below');
    expect(held('A3', -50)).toBe('octave-below');
    // +1149, +1251, −1149 and −1251 are not.
    expect(held('G#5', 49)).toBeNull();
    expect(held('A#5', -49)).toBeNull();
    expect(held('A#3', -49)).toBeNull();
    expect(held('G#3', 49)).toBeNull();
  });

  it('gives +1149 cents a plain high verdict and never the octave notice', () => {
    expect(targetPitchStatus({ voiced: true, note: 'G#5', cents: 49, target: A4 })?.verdict).toBe('high');
    expect(notices(run(0, 2_000, 100, (offsetMs) => frame(offsetMs, 'G#5', 49))).every((notice) => notice === null)).toBe(true);
  });

  it('restarts the 0.5 s when +1200 turns into −1200 back to back', () => {
    const result = notices([
      ...run(0, 300, 100, (offsetMs) => frame(offsetMs, 'A5', 0)),
      ...run(400, 800, 100, (offsetMs) => frame(offsetMs, 'A3', 0)),
      frame(900, 'A3', 0)
    ]);

    expect(result.slice(0, 9)).toEqual(Array(9).fill(null));
    expect(result[9]).toBe('octave-below');
  });

  // Frames 0-400 are in the band; the frame at 450 is the case under test; 500-800 are in the band again.
  // Without a restart the frame at 800 would be 0.8 s into the run; with one it is 0.3 s into it.
  function restartsAt(interruption: DetectedPitch): (OctaveNotice | null)[] {
    return notices([...run(0, 400, 100, (offsetMs) => frame(offsetMs, 'A3', 0)), interruption, ...run(500, 800, 100, (offsetMs) => frame(offsetMs, 'A3', 0))]);
  }

  it.each([
    ['a frame outside the band', frame(450, 'A4', 0)],
    // The note stays in the band, so only the voiced flag restarts the run.
    ['an unvoiced frame with an in-band note', frame(450, 'A3', 0, A4, false)],
    ['a frame with no target', frame(450, 'A3', 0, null)],
    ['a frame with a malformed target', frame(450, 'A3', 0, { midi: 69.5, kind: 'warmup' })],
    ['an in-band frame whose timestamp is not a number', { ...frame(450, 'A3', 0), timestampMs: Number.NaN }],
    // 350 ms comes after the frame at 400 ms: the run restarts there, so 800 ms is 0.45 s into it.
    ['an in-band frame whose timestamp goes backwards', frame(350, 'A3', 0)]
  ])('restarts at %s', (_name, interruption) => {
    expect(restartsAt(interruption)).toEqual(Array(10).fill(null));
  });

  it('keeps counting across in-band frames of the same target', () => {
    expect(restartsAt(frame(450, 'A3', 30)).at(-1)).toBe('octave-below');
  });

  it('restarts when the target changes its kind or its note', () => {
    const otherKind: PitchTarget = { midi: 69, kind: 'estimate' };
    const otherNote: PitchTarget = { midi: 57, kind: 'warmup' };

    expect(restartsAt(frame(450, 'A3', 0, otherKind)).at(-1)).toBeNull();
    expect(notices([
      ...run(0, 400, 100, (offsetMs) => frame(offsetMs, 'A3', 0)),
      ...run(500, 800, 100, (offsetMs) => frame(offsetMs, 'A2', 0, otherNote))
    ]).at(-1)).toBeNull();
    expect(notices([
      ...run(0, 400, 100, (offsetMs) => frame(offsetMs, 'A3', 0)),
      ...run(500, 1_000, 100, (offsetMs) => frame(offsetMs, 'A2', 0, otherNote))
    ]).at(-1)).toBe('octave-below');
  });

  it('keeps the run across a 250 ms gap between frames and restarts it after 251 ms', () => {
    const withGap = (gapMs: number) => notices([
      ...run(0, 300, 100, (offsetMs) => frame(offsetMs, 'A3', 0)),
      frame(300 + gapMs, 'A3', 0)
    ]).at(-1);

    expect(withGap(250)).toBe('octave-below');
    expect(withGap(251)).toBeNull();
  });

  // Redesign §5-3 "R1-2 구현 기준": Practice measures the octave notice on the smoothed (period-averaged)
  // deviation, so a vibrato that swings past the band frame by frame still gets the notice.
  describe('with a deviation given in place of the frame\'s own', () => {
    it('compares the given deviation with the band, not the frame\'s note and cents', () => {
      const tracker = createOctaveNoticeTracker();
      const result = run(0, 500, 50, (offsetMs) => frame(offsetMs, 'A5', 60)).map((pitch) => tracker.observe(pitch, 1_195));

      // The frame alone is +1260 cents, outside the band; the given +1195 is inside.
      expect(result.at(-1)).toBe('octave-above');
    });

    it('takes a deviation outside the band as one, whatever the frame says', () => {
      const tracker = createOctaveNoticeTracker();

      expect(run(0, 600, 50, (offsetMs) => frame(offsetMs, 'A3', 0)).map((pitch) => tracker.observe(pitch, -1_251)).at(-1)).toBeNull();
    });

    it('restarts at a frame whose given deviation is null', () => {
      const tracker = createOctaveNoticeTracker();
      run(0, 400, 100, (offsetMs) => frame(offsetMs, 'A3', 0)).forEach((pitch) => tracker.observe(pitch, -1_200));
      tracker.observe(frame(450, 'A3', 0), null);

      expect(run(500, 800, 100, (offsetMs) => frame(offsetMs, 'A3', 0)).map((pitch) => tracker.observe(pitch, -1_200))).toEqual(Array(4).fill(null));
    });

    it('still restarts at an unvoiced or untargeted frame', () => {
      for (const interruption of [frame(450, 'A3', 0, A4, false), frame(450, 'A3', 0, null)]) {
        const tracker = createOctaveNoticeTracker();
        run(0, 400, 100, (offsetMs) => frame(offsetMs, 'A3', 0)).forEach((pitch) => tracker.observe(pitch, -1_200));
        tracker.observe(interruption, -1_200);

        expect(run(500, 800, 100, (offsetMs) => frame(offsetMs, 'A3', 0)).map((pitch) => tracker.observe(pitch, -1_200)).at(-1)).toBeNull();
      }
    });
  });

  it('restarts after reset, as when the pitch monitor starts again or Practice stops', () => {
    const tracker = createOctaveNoticeTracker();
    run(0, 400, 100, (offsetMs) => frame(offsetMs, 'A3', 0)).forEach((pitch) => tracker.observe(pitch));

    tracker.reset();

    expect(run(500, 900, 100, (offsetMs) => frame(offsetMs, 'A3', 0)).map((pitch) => tracker.observe(pitch))).toEqual(Array(5).fill(null));
    expect(tracker.observe(frame(1_000, 'A3', 0))).toBe('octave-below');
  });
});
