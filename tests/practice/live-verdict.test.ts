import {
  createLiveVerdictTracker,
  type LiveVerdict,
  type LiveVerdictFrame,
  type LiveVerdictState,
  type LiveVerdictTracker
} from '../../src/practice/live-verdict';

// Redesign 2026-11 §5-3 "R1-2 구현 기준": the Practice live verdict from period-averaged deviations, stable
// segments, the median of their last 0.5 s, four steps and a 0.25 s hold.
const A4 = 'warmup:69';
const B4 = 'warmup:71';

const ON: LiveVerdict = { step: 'on', direction: null };
const SLIGHTLY_HIGH: LiveVerdict = { step: 'slightly', direction: 'high' };
const SLIGHTLY_LOW: LiveVerdict = { step: 'slightly', direction: 'low' };
const SEMITONE_HIGH: LiveVerdict = { step: 'semitone', direction: 'high' };
const SEMITONE_LOW: LiveVerdict = { step: 'semitone', direction: 'low' };
const OTHER_HIGH: LiveVerdict = { step: 'other', direction: 'high' };
const OTHER_LOW: LiveVerdict = { step: 'other', direction: 'low' };

function voiced(timeMs: number, deviationCents: number, targetKey: string | null = A4): LiveVerdictFrame {
  return { timeMs, voiced: true, deviationCents, targetKey };
}

function unvoiced(timeMs: number): LiveVerdictFrame {
  return { timeMs, voiced: false, deviationCents: null, targetKey: A4 };
}

/** Pushes voiced frames every `stepMs` from `fromMs` to `toMs` (both inclusive) and returns each state. */
function feed(
  tracker: LiveVerdictTracker,
  fromMs: number,
  toMs: number,
  stepMs: number,
  deviation: number | ((timeMs: number) => number),
  targetKey: string | null = A4
): LiveVerdictState[] {
  const states: LiveVerdictState[] = [];
  for (let timeMs = fromMs; timeMs <= toMs; timeMs += stepMs) {
    states.push(tracker.push(voiced(timeMs, typeof deviation === 'number' ? deviation : deviation(timeMs), targetKey)));
  }
  return states;
}

/** Pushes the frames in order and returns the verdict after each. */
function verdicts(frames: readonly LiveVerdictFrame[], tracker = createLiveVerdictTracker()): (LiveVerdict | null)[] {
  return frames.map((frame) => tracker.push(frame).verdict);
}

/** Pushes voiced frames 210 ms apart, so each frame is its own 0.2 s average, and returns the verdict after each. */
function every210(cents: readonly number[]): (LiveVerdict | null)[] {
  return verdicts(cents.map((value, index) => voiced(index * 210, value)));
}

/**
 * Pushes frames every 10 ms that alternate between +1000 and −1000 cents. Their 0.2 s averages differ by at
 * least 47 cents from one frame to the next, so every frame starts a new stable segment and none lasts 0.25 s.
 */
function feedUnstable(tracker: LiveVerdictTracker, fromMs: number, toMs: number): LiveVerdictState[] {
  return feed(tracker, fromMs, toMs, 10, (timeMs) => (((timeMs - fromMs) / 10) % 2 === 0 ? 1_000 : -1_000));
}

describe('the period average (smoothed deviation)', () => {
  it('averages the same-target voiced deviations of the last 0.2 s, a frame at exactly now − 200 ms included', () => {
    const tracker = createLiveVerdictTracker();
    tracker.push(voiced(0, 100));

    expect(tracker.push(voiced(200, 0)).smoothedCents).toBe(50);
  });

  it('leaves out a frame 201 ms before the current one', () => {
    const tracker = createLiveVerdictTracker();
    tracker.push(voiced(0, 100));

    expect(tracker.push(voiced(201, 0)).smoothedCents).toBe(0);
  });

  it('averages only frames of the same target', () => {
    const tracker = createLiveVerdictTracker();
    tracker.push(voiced(0, 100, A4));

    expect(tracker.push(voiced(100, 0, B4)).smoothedCents).toBe(0);
  });

  it('keeps the voiced frames of the window across an unvoiced frame, which adds nothing to it', () => {
    const tracker = createLiveVerdictTracker();
    tracker.push(voiced(0, 100));

    expect(tracker.push(unvoiced(50)).smoothedCents).toBeNull();
    expect(tracker.push(voiced(100, 0)).smoothedCents).toBe(50);
  });

  it('has no smoothed deviation for an unvoiced, untargeted or unreadable frame', () => {
    const tracker = createLiveVerdictTracker();

    expect(tracker.push(unvoiced(0)).smoothedCents).toBeNull();
    expect(tracker.push(voiced(10, 0, null)).smoothedCents).toBeNull();
    expect(tracker.push({ timeMs: 20, voiced: true, deviationCents: null, targetKey: A4 }).smoothedCents).toBeNull();
  });

  it.each([5, 6, 7])('judges a ±60 cents vibrato at %i Hz around +10 cents as on pitch', (rateHz) => {
    const tracker = createLiveVerdictTracker();
    const states = feed(tracker, 0, 1_500, 10, (timeMs) => 10 + 60 * Math.sin((2 * Math.PI * rateHz * timeMs) / 1_000));

    // A raw-frame verdict never stabilises: the swing is 120 cents wide, wider than ±40 around any median.
    expect(states.at(-1)?.verdict).toEqual(ON);
    expect(states.slice(100).every((state) => Math.abs((state.smoothedCents ?? Number.NaN) - 10) <= 20)).toBe(true);
    expect(states.slice(100).every((state) => state.verdict?.step === 'on')).toBe(true);
  });
});

describe('the stable segment', () => {
  it('never gives a verdict for a 600 cents per second glide', () => {
    const states = feed(createLiveVerdictTracker(), 0, 2_000, 10, (timeMs) => -600 + 0.6 * timeMs);

    expect(states.every((state) => state.verdict === null)).toBe(true);
  });

  it('keeps a smoothed deviation exactly 40 cents from the segment median inside the segment', () => {
    // Frames 210 ms apart are each their own 0.2 s average; the frame at 250 ms averages 210 and 250.
    expect(verdicts([voiced(0, 0), voiced(210, 40), voiced(250, 40)]).at(-1)).toEqual(SLIGHTLY_HIGH);
  });

  it('measures the band from the median of every smoothed deviation so far, not from the first one', () => {
    // [−10, 30] has the median 10, so 50 is within 40 cents of it; the candidate of [−10, 30, 50] is 30.
    expect(every210([-10, 30, 50]).at(-1)).toEqual(SLIGHTLY_HIGH);
  });

  it('centres the band on the median, not on the mean', () => {
    // [0, 0, 40] has the median 0, so 45 starts a new segment whose candidate (slightly high) first exists at
    // 1050 ms and has not held 0.25 s; around the mean (13.3) 45 would stay in the segment and replace "on" by then.
    expect(every210([0, 0, 40, 45, 45, 45])).toEqual([null, null, ON, ON, ON, ON]);
  });

  it('takes the median of the sorted values, not of the time order', () => {
    // Sorted, [0, 40, −5] is [−5, 0, 40] with the median 0, so 45 starts a new segment at 630 ms whose
    // candidate (slightly high) first exists at 1050 ms. In time order the middle value would be 40: 45 would
    // stay in the segment, its slightly-high candidate from 630 ms would replace "on" at 1050 ms.
    expect(every210([0, 40, -5, 45, 45, 30])).toEqual([null, null, ON, ON, ON, ON]);
  });

  it('starts a new segment at a smoothed deviation 40.1 cents from the segment median', () => {
    expect(verdicts([voiced(0, 0), voiced(210, 40.1), voiced(250, 40.1)]).at(-1)).toBeNull();
  });

  it('keeps the segment across a 250 ms gap between frames and breaks it after a 251 ms gap', () => {
    const across = (gapMs: number) => {
      const tracker = createLiveVerdictTracker();
      feed(tracker, 0, 300, 50, 0);
      return tracker.push(voiced(300 + gapMs, 0)).verdict;
    };

    expect(across(250)).toEqual(ON);
    // The gap is an event that breaks the segment and clears the verdict at once; the frame starts a new one.
    expect(across(251)).toBeNull();
  });

  it.each([
    ['an unvoiced frame', unvoiced(350)],
    ['a frame without a target', voiced(350, 0, null)],
    ['a frame without a readable deviation', { timeMs: 350, voiced: true, deviationCents: null, targetKey: A4 }],
    ['a frame of another target', voiced(350, 0, B4)]
  ])('clears the verdict at once on %s', (_name, interruption) => {
    const tracker = createLiveVerdictTracker();
    feed(tracker, 0, 300, 50, 0);

    expect(tracker.push(interruption).verdict).toBeNull();
  });

  it('needs a whole new 0.25 s for a target that changed, without carrying the earlier one over', () => {
    const tracker = createLiveVerdictTracker();
    feed(tracker, 0, 500, 50, 30, A4);

    const afterChange = feed(tracker, 550, 800, 50, -100, B4);

    expect(afterChange.slice(0, -1).every((state) => state.verdict === null)).toBe(true);
    expect(afterChange.at(-1)?.verdict).toEqual(SEMITONE_LOW);
  });

  it('clears a pending change when the target changes mid-hold', () => {
    const tracker = createLiveVerdictTracker();
    feed(tracker, 0, 300, 10, 0, A4);
    // 210 ms on, the 0.2 s average holds only the +100 frames: a new segment whose candidate (semitone high)
    // exists from 760 ms and waits for its 0.25 s hold.
    feed(tracker, 510, 860, 10, 100, A4);

    const states = feed(tracker, 870, 1_120, 10, 100, B4);

    expect(states[0]?.verdict).toBeNull();
    // B4 shows its first candidate as soon as it has one, not after a hold carried from A4.
    expect(states.at(-2)?.verdict).toBeNull();
    expect(states.at(-1)?.verdict).toEqual(SEMITONE_HIGH);
  });
});

describe('the verdict candidate', () => {
  it('needs a stable segment of 0.25 s, measured from its first to its last frame', () => {
    const states = feed(createLiveVerdictTracker(), 0, 250, 10, 0);

    expect(states.slice(0, -1).every((state) => state.verdict === null)).toBe(true);
    expect(states.at(-1)?.verdict).toEqual(ON);
  });

  it.each([
    [0, ON], [20, ON], [-20, ON],
    [20.1, SLIGHTLY_HIGH], [50, SLIGHTLY_HIGH], [-20.1, SLIGHTLY_LOW], [-50, SLIGHTLY_LOW],
    [50.1, SEMITONE_HIGH], [150, SEMITONE_HIGH], [-50.1, SEMITONE_LOW], [-150, SEMITONE_LOW],
    [150.1, OTHER_HIGH], [1_200, OTHER_HIGH], [-150.1, OTHER_LOW], [-1_200, OTHER_LOW]
  ] as const)('gives a held %f cents the verdict %j', (cents, expected) => {
    expect(feed(createLiveVerdictTracker(), 0, 300, 50, cents).at(-1)?.verdict).toEqual(expected);
  });

  it('takes the median of the last 0.5 s of the segment, not of the whole segment', () => {
    const tracker = createLiveVerdictTracker();
    // Two seconds at +35 cents, then 1.2 s at 0: every average stays within 40 cents of the segment median.
    expect(feed(tracker, 0, 2_000, 10, 35).at(-1)?.verdict).toEqual(SLIGHTLY_HIGH);

    expect(feed(tracker, 2_010, 3_200, 10, 0).at(-1)?.verdict).toEqual(ON);
  });

  it.each([
    // Sorted, [0, 40, 10] has the median 10; the middle one in time order would be 40.
    [[0, 40, 10], ON],
    // The median of [0, 25, 30] is 25; the mean would be 18.3.
    [[0, 25, 30], SLIGHTLY_HIGH],
    // The last 0.5 s holds all three frames, median 10; the last 0.3 s would hold only 10 and 35 (22.5).
    [[0, 10, 35], ON],
    // At 1260 ms the last 0.5 s holds only +30 frames; a 1 s window would still hold a 0 at 840 ms (median 0)
    // and at 1050 ms (median 30), so the change would not have held 0.25 s yet.
    [[0, 0, 0, 30, 30, 30, 30], SLIGHTLY_HIGH]
  ] as const)('takes the median of the segment\'s smoothed deviations of the last 0.5 s: %j is %j', (cents, expected) => {
    expect(every210(cents).at(-1)).toEqual(expected);
  });

  it.each([
    // The mean of the middle two of [0, 40] is 20 (on pitch); the upper one alone would be 40.
    [0, 40, ON],
    // The mean of [10, 50] is 30 (slightly high); the lower one alone would be 10.
    [10, 50, SLIGHTLY_HIGH]
  ] as const)('takes the mean of the middle two of an even count: [%f, %f] is %j', (first, second, expected) => {
    // 250 ms apart, each frame is its own 0.2 s average.
    expect(verdicts([voiced(0, first), voiced(250, second)]).at(-1)).toEqual(expected);
  });
});

describe('showing and holding the verdict', () => {
  it('shows the first candidate at once', () => {
    expect(feed(createLiveVerdictTracker(), 0, 250, 50, 100).at(-1)?.verdict).toEqual(SEMITONE_HIGH);
  });

  it('keeps the shown verdict through a jump over 40 cents and changes it after the new candidate held 0.25 s', () => {
    const tracker = createLiveVerdictTracker();
    feed(tracker, 0, 300, 10, 0);

    // 210 ms on, the 0.2 s average holds only the +100 frames: the jump at 510 ms starts a new segment, whose
    // candidate exists from 760 ms and has held 0.25 s at 1010 ms.
    const states = feed(tracker, 510, 1_010, 10, 100);

    expect(states.slice(0, -1).every((state) => state.verdict?.step === 'on')).toBe(true);
    expect(states.at(-1)?.verdict).toEqual(SEMITONE_HIGH);
  });

  it('keeps the shown verdict while a different candidate alternates with it faster than 0.25 s', () => {
    // 210 ms apart, each frame is its own 0.2 s average and the last 0.5 s holds three frames, so the
    // candidate is the middle of the last three: 50 (slightly high) for 50, 50, 60, then 60, 40, 60, 40...
    const tracker = createLiveVerdictTracker();
    const frames = [50, 50, 50, 60, 40, 60, 40, 60, 40, 60, 40, 60].map((cents, index) => voiced(index * 210, cents));

    const shown = verdicts(frames, tracker);

    expect(shown.slice(2)).toEqual(Array(10).fill(SLIGHTLY_HIGH));
  });

  it('counts the hold again from a candidate that changed before the earlier one held 0.25 s', () => {
    // The candidate (middle of the last three frames) after the on-pitch start alternates between slightly
    // high (+30) and slightly low (−30) every 210 ms, all within 40 cents of the segment median of 0.
    const tracker = createLiveVerdictTracker();
    const frames = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 30, -30, 30, -30, 30, -30, 30, -30].map((cents, index) => voiced(index * 210, cents));

    const shown = verdicts(frames, tracker);

    expect(shown.slice(2)).toEqual(Array(16).fill(ON));
  });

  it('counts the hold again for a candidate that comes back after a frame without one', () => {
    // On pitch from 420 ms. 60 starts a new segment at 630 ms whose candidate (a semitone high) exists at
    // 1050 ms; 110 starts another at 1260 ms with no candidate until 1680 ms, when the same step is the
    // candidate again. Counted from 1680 ms it has not held 0.25 s at 1890 ms and has at 2100 ms; counted
    // from 1050 ms it would have replaced "on" at 1680 ms.
    const shown = every210([0, 0, 0, 60, 60, 60, 110, 110, 110, 110, 110]);

    expect(shown.slice(2, -1)).toEqual(Array(8).fill(ON));
    expect(shown.at(-1)).toEqual(SEMITONE_HIGH);
  });

  it('changes to a different candidate held exactly 0.25 s and not one held 0.24 s', () => {
    const changedAfter = (holdMs: number) => {
      const tracker = createLiveVerdictTracker();
      feed(tracker, 0, 300, 10, 0);
      // The new segment starts at 510 ms and has its candidate from 760 ms.
      feed(tracker, 510, 760 + holdMs - 10, 10, 100);
      return tracker.push(voiced(760 + holdMs, 100)).verdict;
    };

    expect(changedAfter(240)).toEqual(ON);
    expect(changedAfter(250)).toEqual(SEMITONE_HIGH);
  });

  it('clears the verdict once no stable candidate has lasted 0.25 s, and not at 0.24 s', () => {
    const tracker = createLiveVerdictTracker();
    feed(tracker, 0, 300, 10, 0);

    const states = feedUnstable(tracker, 310, 560);

    // No candidate from 310 ms: still shown at 550 ms (0.24 s), cleared at 560 ms (0.25 s).
    expect(states.at(-2)?.verdict).toEqual(ON);
    expect(states.at(-1)?.verdict).toBeNull();
  });

  it('shows the first candidate after a clear at once', () => {
    const tracker = createLiveVerdictTracker();
    feed(tracker, 0, 300, 10, 0);
    feedUnstable(tracker, 310, 560);

    // 210 ms after the last unstable frame, so the 0.2 s average holds only the new note.
    const states = feed(tracker, 770, 1_020, 10, 100);

    expect(states.at(-2)?.verdict).toBeNull();
    expect(states.at(-1)?.verdict).toEqual(SEMITONE_HIGH);
  });

  it('compares the direction of "other" too', () => {
    const tracker = createLiveVerdictTracker();
    expect(feed(tracker, 0, 300, 10, 300).at(-1)?.verdict).toEqual(OTHER_HIGH);

    // The −300 candidate exists from 760 ms; as a different verdict it replaces +300 after its hold.
    const states = feed(tracker, 510, 1_010, 10, -300);

    expect(states.at(-2)?.verdict).toEqual(OTHER_HIGH);
    expect(states.at(-1)?.verdict).toEqual(OTHER_LOW);
  });
});

describe('frame order and reset', () => {
  it('leaves out a frame whose time equals or precedes the previous frame', () => {
    const tracker = createLiveVerdictTracker();
    feed(tracker, 0, 300, 50, 0);

    const equal = tracker.push(voiced(300, 500));
    const earlier = tracker.push(unvoiced(250));

    expect(equal).toEqual({ verdict: ON, smoothedCents: null });
    expect(earlier).toEqual({ verdict: ON, smoothedCents: null });
    expect(tracker.push(voiced(350, 0))).toEqual({ verdict: ON, smoothedCents: 0 });
  });

  it('leaves out a frame whose time is not a number', () => {
    const tracker = createLiveVerdictTracker();
    feed(tracker, 0, 300, 50, 0);

    expect(tracker.push(voiced(Number.NaN, 500))).toEqual({ verdict: ON, smoothedCents: null });
    expect(tracker.push(voiced(350, 0)).smoothedCents).toBe(0);
  });

  it('starts over after reset, as when the pitch monitor starts again', () => {
    const tracker = createLiveVerdictTracker();
    feed(tracker, 0, 300, 50, 100);

    tracker.reset();

    // A frame time before the last one is fine after a reset; the window holds none of the earlier frames.
    expect(tracker.push(voiced(100, 0))).toEqual({ verdict: null, smoothedCents: 0 });
    expect(feed(tracker, 150, 350, 50, 0).at(-1)?.verdict).toEqual(ON);
  });
});

// Redesign 2026-11 §5-3 R1-2 "시간과 경계" (2026-11-22): Practice frames are stamped with performance.now(), a
// fractional millisecond, so a whole-millisecond length between two frame times can come out a hair short or long.
describe('frame times in fractional milliseconds', () => {
  // performance.now() values seconds and a day after the page opened. At some of each spread a length of exactly 200,
  // 250 or 500 ms between two of the frame times below is a hair short or long in floating point: every boundary
  // here is hit by at least nine of them.
  const BASES = [
    ...Array.from({ length: 400 }, (_, index) => 1_000 + index * 0.123456789),
    ...Array.from({ length: 400 }, (_, index) => 1_000 + index * 2.3456789),
    ...Array.from({ length: 100 }, (_, index) => 86_400_000 + index * 0.37)
  ];

  interface TimedFrame {
    offsetMs: number;
    cents: number;
  }

  const run = (frames: readonly TimedFrame[], baseMs: number): LiveVerdictState[] => {
    const tracker = createLiveVerdictTracker();
    return frames.map(({ offsetMs, cents }) => tracker.push(voiced(baseMs + offsetMs, cents)));
  };

  /** The states of the frames from 0 ms, after checking that the frames from every fractional base give the same. */
  const atEveryBase = (frames: readonly TimedFrame[]): LiveVerdictState[] => {
    const fromZero = run(frames, 0);
    for (const baseMs of BASES) {
      expect(run(frames, baseMs), `frames from ${baseMs} ms`).toEqual(fromZero);
    }
    return fromZero;
  };

  const at = (offsetsMs: readonly number[], cents: number | readonly number[]): TimedFrame[] =>
    offsetsMs.map((offsetMs, index) => ({ offsetMs, cents: typeof cents === 'number' ? cents : cents[index] }));

  /** Frames every 10 ms from `fromMs` to `toMs`, both included. */
  const every10 = (fromMs: number, toMs: number, cents: (index: number) => number): TimedFrame[] =>
    Array.from({ length: (toMs - fromMs) / 10 + 1 }, (_, index) => ({ offsetMs: fromMs + index * 10, cents: cents(index) }));

  it('gives the verdict of a stable segment of exactly 0.25 s', () => {
    const states = atEveryBase(at([0, 100, 200, 250], 5));

    expect(states.map((state) => state.verdict)).toEqual([null, null, null, ON]);
  });

  it('keeps the segment across a gap of exactly 250 ms', () => {
    const states = atEveryBase(at([0, 250], 5));

    expect(states.map((state) => state.verdict)).toEqual([null, ON]);
  });

  it('averages in a frame exactly 200 ms before', () => {
    const states = atEveryBase(at([0, 200], [100, 0]));

    expect(states.at(-1)?.smoothedCents).toBe(50);
  });

  it('takes a frame exactly 0.5 s before into the median of the candidate', () => {
    // With the 0 ms frame the median at 500 ms is 12 cents (on pitch); without it 21 (a bit high), which would then
    // have held 0.25 s at 750 ms.
    const states = atEveryBase(at([0, 250, 500, 750], [0, 30, 12, 30]));

    expect(states.map((state) => state.verdict)).toEqual([null, ON, ON, ON]);
  });

  it('changes to a different candidate held exactly 0.25 s', () => {
    // The new segment starts at 510 ms and has its candidate from 760 ms.
    const states = atEveryBase([...every10(0, 300, () => 0), ...every10(510, 1_010, () => 100)]);

    expect(states.at(-2)?.verdict).toEqual(ON);
    expect(states.at(-1)?.verdict).toEqual(SEMITONE_HIGH);
  });

  it('clears the verdict after exactly 0.25 s without a candidate', () => {
    const unstable = every10(310, 560, (index) => (index % 2 === 0 ? 1_000 : -1_000));
    const states = atEveryBase([...every10(0, 300, () => 0), ...unstable]);

    expect(states.at(-2)?.verdict).toEqual(ON);
    expect(states.at(-1)?.verdict).toBeNull();
  });

  it('gives no verdict for a stable segment 0.01 ms short of 0.25 s', () => {
    const states = atEveryBase(at([0, 100, 200, 249.99], 5));

    expect(states.at(-1)?.verdict).toBeNull();
  });

  it('breaks the segment after a gap 0.01 ms over 250 ms', () => {
    const states = atEveryBase(at([0, 250.01], 5));

    expect(states.map((state) => state.verdict)).toEqual([null, null]);
  });

  it('leaves out a frame 200.01 ms before', () => {
    const states = atEveryBase(at([0, 200.01], [100, 0]));

    expect(states.at(-1)?.smoothedCents).toBe(0);
  });
});
