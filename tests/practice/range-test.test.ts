import { describe, expect, it } from 'vitest';
import type { ReferencePitchEvent } from '../../src/practice/reference-pitch';
import {
  appendRangeTest,
  buildRangeTest,
  createNoteHoldTracker,
  currentRangeTest,
  frameOfPitch,
  MAX_RANGE_TESTS,
  recommendKey,
  searchKeyOf,
  referenceExtent,
  summarizeStage,
  type NoteHoldTracker,
  type RangeFrame,
  type RangeTest
} from '../../src/practice/range-test';

// redesign-2026-11.md §6 R3-4: the note hold tracker, the two stages, the range, the recommended key.
const voiced = (timestampMs: number, midi: number, cents = 0): RangeFrame => ({ timestampMs, midi, cents, voiced: true });
const silent = (timestampMs: number): RangeFrame => ({ timestampMs, midi: null, cents: 0, voiced: false });

/** Pushes frames of one note every 10 ms from `from` to `to` (both included). */
function sing(tracker: NoteHoldTracker, midi: number, from: number, to: number, cents = 0): void {
  for (let at = from; at <= to; at += 10) {
    tracker.push(voiced(at, midi, cents));
  }
}

const bestMs = (tracker: NoteHoldTracker, midi: number): number | undefined => tracker.best().get(midi);

describe('the note hold tracker', () => {
  it('measures a held note from its first frame to its last frame', () => {
    const tracker = createNoteHoldTracker();
    sing(tracker, 57, 1_000, 1_800);
    expect(tracker.current()).toEqual({ midi: 57, heldMs: 800 });
    expect(bestMs(tracker, 57)).toBe(800);
  });

  it.each([
    [490, false, false],
    [500, true, false],
    [990, true, false],
    [1_000, true, true]
  ])('counts a hold of %i ms as sung %s and comfortable %s (0.5 s and 1.0 s are inclusive)', (heldMs, sung, comfortable) => {
    const tracker = createNoteHoldTracker();
    sing(tracker, 60, 0, heldMs);
    const summary = summarizeStage(tracker.best());
    expect(summary.sung.includes(60)).toBe(sung);
    expect(summary.comfortable.includes(60)).toBe(comfortable);
  });

  it.each([
    [34, true],
    [35, true],
    [-35, true],
    [36, false],
    [-36, false]
  ])('counts a frame %i cents from the semitone as held %s (35 cents is inside)', (cents, counted) => {
    const tracker = createNoteHoldTracker();
    tracker.push(voiced(0, 62, 0));
    for (let at = 10; at <= 600; at += 10) {
      tracker.push(voiced(at, 62, cents));
    }
    // Frames outside the tolerance are gaps: after 250 ms the run is cut, so a long stretch of them never extends it.
    expect(bestMs(tracker, 62)).toBe(counted ? 600 : 0);
  });

  it('keeps a run through an unvoiced gap of 250 ms and cuts it at 251 ms', () => {
    const kept = createNoteHoldTracker();
    sing(kept, 60, 0, 400);
    kept.push(silent(500));
    kept.push(voiced(650, 60));
    expect(kept.current()).toEqual({ midi: 60, heldMs: 650 });
    const joined = createNoteHoldTracker();
    sing(joined, 60, 0, 400);
    joined.push(voiced(650, 60));
    expect(bestMs(joined, 60)).toBe(650);
    const cut = createNoteHoldTracker();
    sing(cut, 60, 0, 400);
    cut.push(voiced(651, 60));
    expect(cut.current()).toEqual({ midi: 60, heldMs: 0 });
    expect(bestMs(cut, 60)).toBe(400);
  });

  it('treats a voiced frame beyond 35 cents of the same semitone like an unvoiced gap: 250 ms continues, 251 ms cuts', () => {
    const continues = createNoteHoldTracker();
    sing(continues, 64, 0, 400);
    continues.push(voiced(450, 64, 36));
    continues.push(voiced(650, 64, -40));
    continues.push(voiced(650, 64, 0));
    expect(bestMs(continues, 64)).toBe(650);
    const cuts = createNoteHoldTracker();
    sing(cuts, 64, 0, 400);
    cuts.push(voiced(450, 64, 36));
    cuts.push(voiced(651, 64, 0));
    expect(bestMs(cuts, 64)).toBe(400);
    expect(cuts.current()).toEqual({ midi: 64, heldMs: 0 });
  });

  it('treats a voiced frame beyond 35 cents of ANOTHER semitone as a gap as well, whatever its nearest semitone: it neither cuts the hold nor starts a count', () => {
    const tracker = createNoteHoldTracker();
    sing(tracker, 67, 0, 500);
    // G#4 sung 40 cents flat of its own semitone for 200 ms in the middle of a G4 hold.
    for (let at = 510; at <= 700; at += 10) {
      tracker.push(voiced(at, 68, 40));
    }
    sing(tracker, 67, 710, 1_100);
    expect(bestMs(tracker, 67)).toBe(1_100);
    expect(bestMs(tracker, 68)).toBeUndefined();
    expect(tracker.current()).toEqual({ midi: 67, heldMs: 1_100 });
  });

  it('cuts the hold when frames of another semitone beyond 35 cents last longer than the gap, and counts nothing for that semitone', () => {
    const tracker = createNoteHoldTracker();
    sing(tracker, 67, 0, 500);
    for (let at = 510; at <= 760; at += 10) {
      tracker.push(voiced(at, 68, -45));
    }
    sing(tracker, 67, 770, 1_100);
    expect(bestMs(tracker, 67)).toBe(500);
    expect(bestMs(tracker, 68)).toBeUndefined();
    expect(tracker.current()).toEqual({ midi: 67, heldMs: 330 });
  });

  it('starts a new count at the frame of another semitone that is within 35 cents, the first note not joined when it returns', () => {
    const tracker = createNoteHoldTracker();
    sing(tracker, 67, 0, 500);
    tracker.push(voiced(510, 68, 35));
    sing(tracker, 68, 520, 700);
    expect(bestMs(tracker, 68)).toBe(190);
    expect(tracker.current()).toEqual({ midi: 68, heldMs: 190 });
    expect(bestMs(tracker, 67)).toBe(500);
  });

  it('adds an unvoiced stretch and an out-of-tolerance stretch up to one gap: 250 ms together continues, 251 ms cuts', () => {
    const together = createNoteHoldTracker();
    sing(together, 64, 0, 400);
    together.push(silent(420));
    together.push(voiced(450, 64, 40));
    together.push(voiced(650, 64));
    expect(bestMs(together, 64)).toBe(650);
    const over = createNoteHoldTracker();
    sing(over, 64, 0, 400);
    over.push(silent(420));
    over.push(voiced(450, 64, 40));
    over.push(voiced(651, 64));
    expect(bestMs(over, 64)).toBe(400);
  });

  it('starts a new count at another semitone and does not join the old run when the first note comes back', () => {
    const tracker = createNoteHoldTracker();
    sing(tracker, 60, 0, 300);
    sing(tracker, 61, 310, 500);
    sing(tracker, 60, 510, 600);
    expect(bestMs(tracker, 60)).toBe(300);
    expect(bestMs(tracker, 61)).toBe(190);
    expect(tracker.current()).toEqual({ midi: 60, heldMs: 90 });
  });

  it('records for a note its longest run, not the sum or the latest', () => {
    const tracker = createNoteHoldTracker();
    sing(tracker, 60, 0, 700);
    sing(tracker, 60, 2_000, 2_300);
    expect(bestMs(tracker, 60)).toBe(700);
  });

  it('shows no current note once the voice is gone for more than 250 ms, and a silent frame keeps it within 250 ms', () => {
    const tracker = createNoteHoldTracker();
    sing(tracker, 60, 0, 600);
    tracker.push(silent(800));
    expect(tracker.current()).toEqual({ midi: 60, heldMs: 600 });
    tracker.push(silent(851));
    expect(tracker.current()).toBeNull();
    expect(bestMs(tracker, 60)).toBe(600);
  });

  it('does not count an unvoiced frame even when it carries a note on pitch', () => {
    const tracker = createNoteHoldTracker();
    for (let at = 0; at <= 1_200; at += 10) {
      tracker.push({ timestampMs: at, midi: 60, cents: 0, voiced: false });
    }
    expect(tracker.best().size).toBe(0);
    expect(tracker.current()).toBeNull();
  });

  it('ignores frames that are out of order, not finite, or have no note, and a reset forgets everything', () => {
    const tracker = createNoteHoldTracker();
    sing(tracker, 60, 1_000, 1_600);
    tracker.push(voiced(900, 60));
    tracker.push(voiced(Number.NaN, 60));
    tracker.push({ timestampMs: 1_700, midi: 60, cents: Number.NaN, voiced: true });
    tracker.push({ timestampMs: 1_700, midi: null, cents: 0, voiced: true });
    tracker.push(voiced(1_600, 60));
    expect(bestMs(tracker, 60)).toBe(600);
    tracker.reset();
    expect(tracker.best().size).toBe(0);
    expect(tracker.current()).toBeNull();
  });

  it('ends the hold on an interrupt, keeps the notes held so far, and joins nothing across it even within a gap', () => {
    const tracker = createNoteHoldTracker();
    sing(tracker, 60, 0, 700);
    tracker.interrupt();
    expect(tracker.current()).toBeNull();
    sing(tracker, 60, 800, 1_000);
    expect(bestMs(tracker, 60)).toBe(700);
    expect(tracker.current()).toEqual({ midi: 60, heldMs: 200 });
    // Time may start again from zero after an interrupt (a new session of the clock).
    tracker.interrupt();
    sing(tracker, 62, 0, 300);
    expect(bestMs(tracker, 62)).toBe(300);
  });

  it('does not let a frame that is not on a note extend a run beyond the gap', () => {
    const tracker = createNoteHoldTracker();
    sing(tracker, 60, 0, 300);
    for (let at = 310; at <= 900; at += 10) {
      tracker.push(silent(at));
    }
    tracker.push(voiced(910, 60));
    expect(bestMs(tracker, 60)).toBe(300);
  });
});

describe('frameOfPitch', () => {
  it('reads the nearest semitone from the note label and keeps the voiced flag and the cents', () => {
    expect(frameOfPitch({ timestampMs: 5, note: 'A4', cents: -12, voiced: true })).toEqual({ timestampMs: 5, midi: 69, cents: -12, voiced: true });
    expect(frameOfPitch({ timestampMs: 5, note: 'C♯3', cents: 4, voiced: false })).toEqual({ timestampMs: 5, midi: 49, cents: 4, voiced: false });
  });

  it('has no note for a label that is not one', () => {
    expect(frameOfPitch({ timestampMs: 5, note: '—', cents: 0, voiced: true }).midi).toBeNull();
  });
});

describe('summarizeStage', () => {
  it('lists the sung and the comfortable notes with the lowest, the highest comfortable and the highest sung', () => {
    const summary = summarizeStage(new Map([[55, 1_200], [57, 700], [60, 1_000], [62, 499], [64, 999], [66, 500], [67, 600]]));
    expect(summary).toEqual({ sung: [55, 57, 60, 64, 66, 67], comfortable: [55, 60], lowestComfortable: 55, highestComfortable: 60, highestSung: 67 });
  });

  it('has nothing for a stage without a note of 0.5 s', () => {
    expect(summarizeStage(new Map([[60, 499]]))).toEqual({ sung: [], comfortable: [], lowestComfortable: null, highestComfortable: null, highestSung: null });
  });
});

describe('buildRangeTest', () => {
  const low = summarizeStage(new Map([[55, 1_200], [57, 1_100]]));
  const highOf = (entries: Array<[number, number]>) => summarizeStage(new Map(entries));

  it('takes the lowest comfortable note of stage 1 and the highest comfortable note of stage 2, with the highest sung note above it as the strain note', () => {
    const result = buildRangeTest(low, highOf([[67, 1_000], [69, 700], [64, 2_000]]), 5_000);
    expect(result).toEqual({ kind: 'ok', test: { comfortLow: 55, comfortHigh: 67, strainHigh: 69, measuredAt: 5_000 } });
  });

  it('has no strain note when the highest sung note is not above the comfortable one', () => {
    const result = buildRangeTest(low, highOf([[67, 1_000], [66, 700]]), 1);
    expect(result).toMatchObject({ kind: 'ok', test: { comfortHigh: 67, strainHigh: null } });
  });

  it('ignores the notes sung in stage 1 above the lowest one and the notes of stage 2 below the highest one', () => {
    const result = buildRangeTest(summarizeStage(new Map([[50, 1_000], [70, 3_000]])), highOf([[48, 3_000], [60, 1_000]]), 1);
    expect(result).toMatchObject({ kind: 'ok', test: { comfortLow: 50, comfortHigh: 60 } });
  });

  it('refuses a stage without a comfortable note, naming the stage', () => {
    const none = highOf([[60, 600]]);
    expect(buildRangeTest(none, highOf([[67, 1_000]]), 1)).toEqual({ kind: 'no-low' });
    expect(buildRangeTest(low, none, 1)).toEqual({ kind: 'no-high' });
  });

  it('refuses a high side below the low side and accepts an equal one', () => {
    expect(buildRangeTest(low, highOf([[54, 1_000]]), 1)).toEqual({ kind: 'inverted' });
    expect(buildRangeTest(low, highOf([[55, 1_000]]), 1)).toMatchObject({ kind: 'ok', test: { comfortLow: 55, comfortHigh: 55 } });
  });
});

describe('the list of tests', () => {
  const test = (measuredAt: number, comfortLow = 50): RangeTest => ({ comfortLow, comfortHigh: 60, strainHigh: null, measuredAt });

  it('puts a new test first and keeps at most 20, dropping the oldest', () => {
    let list: readonly RangeTest[] = [];
    for (let at = 1; at <= 21; at += 1) {
      list = appendRangeTest(list, test(at));
    }
    expect(MAX_RANGE_TESTS).toBe(20);
    expect(list).toHaveLength(20);
    expect(list[0].measuredAt).toBe(21);
    expect(list.at(-1)?.measuredAt).toBe(2);
  });

  it('makes the latest measuredAt the current one, the later saved one when equal, and not a test saved with an earlier clock', () => {
    expect(currentRangeTest([])).toBeNull();
    const first = test(100, 40);
    const second = test(100, 41);
    expect(currentRangeTest(appendRangeTest([first], second))?.comfortLow).toBe(41);
    const behind = test(50, 42);
    expect(currentRangeTest(appendRangeTest([second, first], behind))?.comfortLow).toBe(41);
    expect(appendRangeTest([second], behind).map((entry) => entry.comfortLow)).toEqual([41, 42]);
    expect(appendRangeTest([second, first], test(100, 43)).map((entry) => entry.comfortLow)).toEqual([43, 41, 40]);
  });
});

describe('recommendKey', () => {
  const range = { comfortLow: 55, comfortHigh: 67 };

  it('is 0 when the song fits as it is', () => {
    expect(recommendKey({ lowest: 57, highest: 60 }, range)).toBe(0);
    expect(recommendKey({ lowest: 55, highest: 67 }, range)).toBe(0);
  });

  it('takes the smallest |k| among the keys that fit', () => {
    // Fits for k from -7 to -2 (and none above): the nearest to 0 is -2.
    expect(recommendKey({ lowest: 62, highest: 69 }, range)).toBe(-2);
    // Fits for k from 5 to 12: the nearest to 0 is +5.
    expect(recommendKey({ lowest: 50, highest: 55 }, range)).toBe(5);
    // A song that fits only one way, by exactly one semitone at each end.
    expect(recommendKey({ lowest: 56, highest: 68 }, range)).toBe(-1);
    expect(recommendKey({ lowest: 54, highest: 66 }, range)).toBe(1);
  });

  it('when nothing fits takes a key of the fewest semitones over, the smallest |k| of those', () => {
    // 14 semitones in a window of 12: two over for every k from -4 to -2, so -2.
    expect(recommendKey({ lowest: 57, highest: 71 }, range)).toBe(-2);
    // The same song one semitone lower: two over for k from -2 to 0, so 0.
    expect(recommendKey({ lowest: 55, highest: 69 }, range)).toBe(0);
    // A window of one note and three notes of song: k from -1 to 1 are all two over, so 0.
    expect(recommendKey({ lowest: 59, highest: 61 }, { comfortLow: 60, comfortHigh: 60 })).toBe(0);
    expect(recommendKey({ lowest: 60, highest: 62 }, { comfortLow: 60, comfortHigh: 60 })).toBe(0);
    // The least-over keys all lie below -10 or at -10 once -12 clamps them: 14 in a window of 10, over 4 for k -14..-10.
    expect(recommendKey({ lowest: 60, highest: 74 }, { comfortLow: 50, comfortHigh: 60 })).toBe(-10);
  });

  it('stays inside -12..12: it takes the end when only it fits or fits best', () => {
    expect(recommendKey({ lowest: 72, highest: 79 }, { comfortLow: 60, comfortHigh: 67 })).toBe(-12);
    expect(recommendKey({ lowest: 48, highest: 55 }, { comfortLow: 60, comfortHigh: 67 })).toBe(12);
    expect(recommendKey({ lowest: 100, highest: 105 }, { comfortLow: 40, comfortHigh: 45 })).toBe(-12);
    expect(recommendKey({ lowest: 20, highest: 25 }, { comfortLow: 70, comfortHigh: 75 })).toBe(12);
  });

  it('is one note of song in one note of window: 0 when equal, the distance otherwise', () => {
    expect(recommendKey({ lowest: 60, highest: 60 }, { comfortLow: 60, comfortHigh: 60 })).toBe(0);
    expect(recommendKey({ lowest: 60, highest: 60 }, { comfortLow: 57, comfortHigh: 57 })).toBe(-3);
  });

  it('has no key without reference notes', () => {
    expect(recommendKey(null, range)).toBeNull();
  });
});

describe('referenceExtent', () => {
  const event = (timeSec: number, midi: number | null, origin: 'analysis' | 'manual' = 'manual') => ({ timeSec, midi, origin });

  it('is the lowest and highest note of the whole song when there is no section, rests left out', () => {
    expect(referenceExtent([event(0, 60), event(1, null), event(2, 67), event(3, 55)], null)).toEqual({ lowest: 55, highest: 67 });
  });

  it('keeps only the notes of the section, with the note held at its start', () => {
    const events = [event(0, 50), event(4, 62), event(6, 64), event(9, 70), event(12, 40)];
    expect(referenceExtent(events, { startSec: 5, endSec: 10 })).toEqual({ lowest: 62, highest: 70 });
    expect(referenceExtent(events, { startSec: 4, endSec: 6 })).toEqual({ lowest: 62, highest: 62 });
  });

  it('leaves a short analysis spike out as the take review does', () => {
    const events = [event(0, 60, 'analysis'), event(1, 84, 'analysis'), event(1.1, 60, 'analysis'), event(2, 62, 'analysis')];
    expect(referenceExtent(events, null)).toEqual({ lowest: 60, highest: 62 });
  });

  it('is null without a note: no events, only rests, or a section with none', () => {
    expect(referenceExtent([], null)).toBeNull();
    expect(referenceExtent([event(0, null)], null)).toBeNull();
    expect(referenceExtent([event(0, null), event(20, 60)], { startSec: 1, endSec: 5 })).toBeNull();
  });

  it('ignores events with a time that is not finite and unordered input', () => {
    expect(referenceExtent([event(5, 70), event(Number.NaN, 90), event(0, 50)], null)).toEqual({ lowest: 50, highest: 70 });
  });
});

// redesign-2026-11.md §6 R3-5: the key of the search of a blocked video comes from the first saved section with a reference
// note, else from the whole song.
describe('searchKeyOf', () => {
  const range = { comfortLow: 55, comfortHigh: 67 };
  const events: ReferencePitchEvent[] = [
    { timeSec: 10, midi: 60, origin: 'take' },
    { timeSec: 15, midi: 72, origin: 'take' },
    { timeSec: 20, midi: null, origin: 'take' },
    { timeSec: 40, midi: 56, origin: 'manual' },
    { timeSec: 45, midi: 60, origin: 'manual' },
    { timeSec: 50, midi: null, origin: 'manual' }
  ];
  const first = { startSec: 10, endSec: 20 };
  const second = { startSec: 40, endSec: 50 };

  it('takes the key of the first saved section that holds a note, in the order the sections are stored', () => {
    expect(searchKeyOf(events, [first, second], range)).toBe(-5);
    expect(searchKeyOf(events, [second, first], range)).toBe(0);
  });

  it('skips a section without a note and falls back to the whole song when no section holds one', () => {
    const empty = { startSec: 100, endSec: 110 };
    expect(searchKeyOf(events, [empty, first], range)).toBe(-5);
    // The whole song spans 56..72, which no key fits into 55..67: the key with the fewest semitones over, the smaller one.
    expect(searchKeyOf(events, [empty], range)).toBe(-1);
    expect(searchKeyOf(events, [], range)).toBe(-1);
  });

  it('is 0 without a measured range, without a reference note or when the song already fits', () => {
    expect(searchKeyOf(events, [first], null)).toBe(0);
    expect(searchKeyOf([], [first], range)).toBe(0);
    expect(searchKeyOf([{ timeSec: 10, midi: null, origin: 'take' }], [], range)).toBe(0);
    expect(searchKeyOf(events, [second], range)).toBe(0);
  });
});

describe('referenceExtent of a range whose A is not a whole millisecond', () => {
  it('reads the note on the rounded A, not the note held before it', () => {
    const events: ReferencePitchEvent[] = [
      { timeSec: 10, midi: 50, origin: 'take' },
      { timeSec: 12.483, midi: 67, origin: 'take' },
      { timeSec: 13.9, midi: null, origin: 'take' },
      { timeSec: 14.483, midi: 50, origin: 'take' }
    ];

    expect(referenceExtent(events, { startSec: 12.4826, endSec: 14.4826 })).toEqual({ lowest: 67, highest: 67 });
  });
});
