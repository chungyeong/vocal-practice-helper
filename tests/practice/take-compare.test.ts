import { describe, expect, it } from 'vitest';
import { changeLines, compareCard, compareGraph, overlapSec, thenChoices } from '../../src/practice/take-compare';
import { compareDefault, olderComparable, pickPreviousTake, reviewTake, sungInRange, type ReviewTake } from '../../src/practice/take-review';
import { TakeRig, type RigOptions } from './fixtures/take-review-rig';

// redesign-2026-11.md §6 R3-3: the lines under the graph, the earlier takes to choose from, the card numbers.
const A = 10;

/** A take sung as given: [from, to, deviation] stretches in seconds after A, a silent gap before each one. */
function stretches(parts: ReadonlyArray<readonly [number, number, number]>, options: RigOptions = {}): ReviewTake {
  const rig = new TakeRig(options);
  for (const [from, to, deviation] of parts) {
    rig.sing(A + from, A + to, 60, deviation).mark(A + to);
  }
  return rig.sing(A + 8, A + 9.2, 60, 0).mark(A + 9.2).take();
}

const NOTE_REFERENCE = [{ timeSec: A, midi: 60 }, { timeSec: A + 2, midi: 62 }, { timeSec: A + 4, midi: 64 }, { timeSec: A + 6, midi: 66 }, { timeSec: A + 8, midi: null }];

/** Four notes of 2 s: 'ok' is steady, 'low' and 'high' start with 0.6 s of 90 cents off (a spot, and not steady). */
function notes(kinds: readonly ('ok' | 'low' | 'high')[], options: RigOptions = {}): ReviewTake {
  const rig = new TakeRig({ reference: NOTE_REFERENCE, endSec: A + 8, ...options });
  kinds.forEach((kind, index) => {
    const target = 60 + index * 2;
    const start = A + index * 2;
    const off = kind === 'ok' ? 0 : kind === 'low' ? -90 : 90;
    rig.sing(start, start + 0.6, target, off).sing(start + 0.6, start + 2, target, 0).mark(start + 2);
  });
  return rig.take();
}

describe('the spots that count as the same place', () => {
  const spot = (startSec: number, durationSec: number, endSec = startSec + durationSec) => ({ startSec, endSec, offsetSec: 0, durationSec, direction: 'low' as const, step: 'semitone' as const, medianCents: -90, targetMidi: 60 });

  it('is the seconds the two spots share on the song time axis', () => {
    expect(overlapSec(spot(11, 1), spot(11.7, 1))).toBeCloseTo(0.3, 9);
    expect(overlapSec(spot(11, 1), spot(13, 1))).toBe(0);
    expect(overlapSec(spot(11, 3), spot(12, 0.5))).toBeCloseTo(0.5, 9);
  });

  it('measures a spot from its first frame to its last frame, the short unvoiced gaps inside included (SDD 세부 결정 4)', () => {
    // 0.5 s of frames over a span of 1.2 s: the gaps count.
    expect(overlapSec(spot(11, 0.5, 12.2), spot(11.9, 0.5, 12.4))).toBeCloseTo(0.3, 9);
    expect(overlapSec(spot(11, 0.5, 12.2), spot(12.3, 0.5, 12.8))).toBe(0);
  });
});

describe('the lines of what changed', () => {
  const then = () => stretches([[1, 2, -90]]);

  it('says a spot of the earlier take is right now when the take was sung there within 50 cents', () => {
    const now = stretches([[1, 2, 0]]);
    expect(changeLines(now, then())).toEqual([{ kind: 'spot-fixed', mark: '✓', startSec: A + 1, targetMidi: 60, step: 'semitone', direction: 'low' }]);
  });

  it('takes the words of a fixed spot from the earlier take and of a spot that stays from this take', () => {
    const lines = changeLines(stretches([[1, 2, 200]]), stretches([[1, 2, -90]]));
    expect(lines).toEqual([{ kind: 'spot-still', mark: '▲', startSec: A + 1, targetMidi: 60, step: 'other', direction: 'high' }]);
  });

  it('counts two spots as the same place from 0.3 s of shared time, not from 0.29 s', () => {
    // The earlier spot lasts from A + 1.0 to A + 2.0.
    const at = (from: number) => changeLines(stretches([[from, from + 1, 90]]), then()).filter((line) => line.kind === 'spot-still');
    expect(at(1.7)).toHaveLength(1);
    expect(at(1.71)).toHaveLength(0);
    expect(at(0.3)).toHaveLength(1);
    expect(at(0.29)).toHaveLength(0);
  });

  it('counts the 0.3 s that float arithmetic gives as 0.29999999999999893 as shared time', () => {
    const earlier = stretches([[0.1, 1.1, -90]]);
    const later = stretches([[0.8, 1.8, 90]]);
    const [earlierSpot] = reviewTake(earlier).allSpots;
    const [laterSpot] = reviewTake(later).allSpots;
    expect(overlapSec(earlierSpot, laterSpot)).toBeLessThan(0.3);
    expect(changeLines(later, earlier).filter((line) => line.kind === 'spot-still')).toHaveLength(1);
  });

  it('keeps a spot that is shared for 0.29999999999999893 s from being called fixed, however well the rest of its stretch was sung', () => {
    const earlier = stretches([[0.2, 1.2, -90]]);
    const rig = new TakeRig();
    rig.sing(A + 0.2, A + 0.8, 60, 0).sing(A + 0.8, A + 2, 60, 90).mark(A + 2);
    const later = rig.sing(A + 8, A + 9.2, 60, 0).mark(A + 9.2).take();
    const [earlierSpot] = reviewTake(earlier).allSpots;
    const [laterSpot] = reviewTake(later).allSpots;
    expect(overlapSec(earlierSpot, laterSpot)).toBeLessThan(0.3);
    const kinds = changeLines(later, earlier).map((line) => line.kind);
    expect(kinds).toContain('spot-still');
    expect(kinds).not.toContain('spot-fixed');
  });

  it('does not call a stretch fixed when its median is outside 50 cents although no run of 0.3 s is, short runs with gaps between', () => {
    const broken = (cents: number) => {
      const rig = new TakeRig();
      for (const from of [1, 1.4, 1.8]) {
        rig.frame(A + from, 60, cents).frame(A + from + 0.1, 60, cents).mark(A + from + 0.2);
      }
      return rig.sing(A + 8, A + 9.2, 60, 0).mark(A + 9.2).take();
    };
    const earlier = stretches([[1, 2, -90]]);
    expect(reviewTake(broken(60)).allSpots).toHaveLength(0);
    expect(changeLines(broken(60), earlier).filter((line) => line.kind === 'spot-fixed')).toHaveLength(0);
    expect(changeLines(broken(40), earlier).filter((line) => line.kind === 'spot-fixed')).toHaveLength(1);
  });

  it('takes the span of a spot with short voicing dropouts from its first to its last frame (SDD 세부 결정 4)', () => {
    const thenRig = new TakeRig({ id: 'then', createdAt: 100 });
    thenRig.sing(A + 0.5, A + 1.0, 60, 0, 0.02);
    for (const [from, to] of [[1.0, 1.2], [1.3, 1.5], [1.6, 1.8], [1.9, 2.2]]) {
      thenRig.sing(A + from, A + to, 60, 100, 0.02);
      if (to < 2.2) {
        for (let at = A + to; at < A + to + 0.1 - 1e-9; at += 0.02) {
          thenRig.mark(at);
        }
      }
    }
    const earlier = thenRig.sing(A + 2.2, A + 3, 60, 0, 0.02).mark(A + 3).take();
    const nowRig = new TakeRig({ id: 'now', createdAt: 200 });
    nowRig.sing(A + 0.5, A + 1.7, 60, 0, 0.02).sing(A + 1.7, A + 2.4, 60, 100, 0.02);
    const now = nowRig.sing(A + 2.4, A + 3, 60, 0, 0.02).mark(A + 3).take();

    const [earlierSpot] = reviewTake(earlier).allSpots;
    expect(earlierSpot.endSec).toBeGreaterThan(A + 2.1);
    expect(earlierSpot.endSec - earlierSpot.startSec).toBeGreaterThan(earlierSpot.durationSec + 0.2);
    expect(changeLines(now, earlier).map((line) => `${line.kind} ${line.mark}`)).toEqual(['spot-still ▲']);
  });

  it('does not call a spot fixed when this take has a fourth spot there that the list of three leaves out', () => {
    const earlier = stretches([[5, 6, -90]]);
    const rig = new TakeRig();
    for (const [from, to, deviation] of [[0.5, 1.5, 120], [2, 3, 120], [3.5, 4.5, 120], [5, 5.6, 0], [5.6, 6.1, 90]] as const) {
      rig.sing(A + from, A + to, 60, deviation).mark(A + to);
    }
    const now = rig.sing(A + 8, A + 9.2, 60, 0).mark(A + 9.2).take();
    expect(reviewTake(now).allSpots).toHaveLength(4);
    expect(reviewTake(now).spots.map((spot) => spot.startSec)).not.toContain(reviewTake(now).allSpots[3].startSec);
    const kinds = changeLines(now, earlier).map((line) => line.kind);
    expect(kinds).toContain('spot-still');
    expect(kinds).not.toContain('spot-fixed');
  });

  it('compares with every spot of the take, not with the listed three', () => {
    const many = stretches([[0.5, 1, 90], [2, 2.5, 90], [3.5, 4, 90], [5, 5.5, 90]]);
    const earlier = stretches([[5, 5.5, -90]]);
    expect(changeLines(many, earlier).filter((line) => line.kind === 'spot-still')).toHaveLength(1);
    const listed = reviewTake(many).spots.map((spot) => spot.startSec);
    expect(listed).toHaveLength(3);
  });

  it('writes one line for a spot of this take that meets two spots of the earlier take', () => {
    const earlier = stretches([[1, 1.5, -90], [1.8, 2.3, -90]]);
    const lines = changeLines(stretches([[1, 2.5, 90]]), earlier);
    expect(lines.filter((line) => line.kind === 'spot-still')).toHaveLength(1);
  });

  it('needs this take to be sung over 60 % of the earlier spot, and within 50 cents of the target', () => {
    // The earlier spot lasts 1.0 s: A + 1.0 to A + 2.0.
    const sungFor = (seconds: number) => changeLines(stretches([[1, 1 + seconds, 0]]), then()).filter((line) => line.kind === 'spot-fixed');
    expect(sungFor(0.6)).toHaveLength(1);
    expect(sungFor(0.59)).toHaveLength(0);
    expect(sungFor(0.5)).toHaveLength(0);
    const within = (deviation: number) => changeLines(stretches([[1, 2, deviation]]), then()).filter((line) => line.kind === 'spot-fixed');
    expect(within(50)).toHaveLength(1);
    expect(within(-50)).toHaveLength(1);
    expect(within(50.1)).toHaveLength(0);
    expect(within(-50.1)).toHaveLength(0);
  });

  it('writes no line for a spot where this take was not sung at all', () => {
    expect(changeLines(stretches([[4, 5, 0]]), then())).toEqual([]);
  });

  it('writes no line when nothing changed', () => {
    expect(changeLines(then(), then())).toEqual([expect.objectContaining({ kind: 'spot-still' })]);
    expect(changeLines(stretches([[1, 2, 0]]), stretches([[1, 2, 0]]))).toEqual([]);
  });

  it('counts the steady long notes: a gain is a check, a loss a triangle, an equal count nothing', () => {
    const lines = (nowKinds: readonly ('ok' | 'low' | 'high')[], thenKinds: readonly ('ok' | 'low' | 'high')[]) => changeLines(notes(nowKinds), notes(thenKinds)).filter((line) => line.kind === 'long-notes');
    expect(lines(['ok', 'ok', 'ok', 'ok'], ['low', 'ok', 'ok', 'ok'])).toEqual([{ kind: 'long-notes', mark: '✓', from: 3, to: 4 }]);
    expect(lines(['low', 'ok', 'ok', 'ok'], ['ok', 'ok', 'ok', 'ok'])).toEqual([{ kind: 'long-notes', mark: '▲', from: 4, to: 3 }]);
    expect(lines(['ok', 'ok', 'ok', 'ok'], ['ok', 'ok', 'ok', 'ok'])).toEqual([]);
    expect(lines(['low', 'ok', 'ok', 'ok'], ['high', 'ok', 'ok', 'ok'])).toEqual([]);
  });

  it('orders fixed spots, the long-note gain, spots that stay, then the long-note loss, and keeps the first three', () => {
    // Earlier: spots on notes 1, 2 and 3, only note 4 steady. Now: note 1 fixed and steady, notes 2 and 3 still off.
    const lines = changeLines(notes(['ok', 'high', 'high', 'ok']), notes(['low', 'low', 'low', 'ok']));
    expect(lines.map((line) => `${line.mark}${line.kind}`)).toEqual(['✓spot-fixed', '✓long-notes', '▲spot-still']);
    expect(lines[0]).toMatchObject({ startSec: A });
    expect(lines[2]).toMatchObject({ startSec: A + 2 });
  });

  it('puts a long-note loss last, after the spots that stay', () => {
    const lines = changeLines(notes(['low', 'low', 'ok', 'ok']), notes(['ok', 'low', 'ok', 'ok']));
    expect(lines.map((line) => `${line.mark}${line.kind}`)).toEqual(['▲spot-still', '▲long-notes']);
  });

  it('gives no spot line when either take has no reference, and still counts the long notes', () => {
    const free = (parts: ReadonlyArray<readonly [number, number, number]>, options: RigOptions = {}) => stretches(parts, { reference: [], ...options });
    // 40 % of the stretch is 36 cents above the rest: still one stretch within 40 cents, but not steady.
    const wobbling = free([[1, 2.8, 0], [2.8, 4, 36]]);
    const steady = free([[1, 4, 0]]);
    const bothFree = changeLines(steady, wobbling);
    expect(bothFree).toEqual([{ kind: 'long-notes', mark: '✓', from: 1, to: 2 }]);
    const mixed = changeLines(stretches([[1, 2, 0]]), free([[1, 2, 0]]));
    expect(mixed.filter((line) => line.kind !== 'long-notes')).toEqual([]);
    expect(changeLines(free([[1, 2, 90]]), then()).filter((line) => line.kind !== 'long-notes')).toEqual([]);
  });

  it('reads a reference of only rests as no reference', () => {
    const rests = stretches([[1, 2, 90]], { reference: [{ timeSec: A, midi: null }] });
    expect(changeLines(rests, then()).filter((line) => line.kind !== 'long-notes')).toEqual([]);
  });

  it('gives the same lines at tempo 0.5 and 1', () => {
    const at = (rate: number) => changeLines(stretches([[1, 2, 90]], { rate }), stretches([[1, 2, -90]], { rate: 1 }));
    expect(at(0.5)).toEqual(at(1));
  });
});

describe('how much of a stretch was sung', () => {
  it('adds the source seconds of the used frames inside the range and cuts the last frame at the range end', () => {
    const take = stretches([[1, 2, 0]]);
    expect(sungInRange(take, A + 1, A + 2).coveredSec).toBeCloseTo(1, 9);
    expect(sungInRange(take, A + 1.5, A + 1.95).coveredSec).toBeCloseTo(0.45, 9);
    expect(sungInRange(take, A + 4, A + 5).coveredSec).toBe(0);
  });

  it('leaves out a frame that begins exactly at the end of the range from the median', () => {
    const rig = new TakeRig();
    rig.frame(A + 1, 60, 0).frame(A + 1.1, 60, 90).frame(A + 1.2, 60, 90).mark(A + 1.3);
    const take = rig.sing(A + 8, A + 9.2, 60, 0).mark(A + 9.2).take();
    const inside = sungInRange(take, A + 1, A + 1.2).medianCents;
    const wider = sungInRange(take, A + 1, A + 1.3).medianCents;
    expect(inside).not.toBeNull();
    expect(wider).not.toBeNull();
    expect(wider).toBeGreaterThan(inside ?? 0);
  });

  it('gives the median of the smoothed deviations of the frames inside, null without frames or a reference', () => {
    const take = stretches([[1, 2, 40]]);
    expect(sungInRange(take, A + 1, A + 2).medianCents).toBeCloseTo(40, 6);
    expect(sungInRange(take, A + 4, A + 5).medianCents).toBeNull();
    expect(sungInRange(stretches([[1, 2, 40]], { reference: [] }), A + 1, A + 2).medianCents).toBeNull();
  });
});

describe('the earlier takes to choose from', () => {
  const takeAt = (id: string, createdAt: number, options: RigOptions = {}) => stretches([[1, 2, 0]], { id, createdAt, ...options });

  it('are the older takes of the same song, section and key, newest first, at most 20', () => {
    const all = Array.from({ length: 25 }, (_, index) => takeAt(`t${index}`, 100 + index));
    const current = takeAt('now', 1_000);
    const found = olderComparable(current, all);
    expect(found).toHaveLength(20);
    expect(found.map((take) => take.id)).toEqual(Array.from({ length: 20 }, (_, index) => `t${24 - index}`));
    expect(olderComparable(current, all, 3)).toHaveLength(3);
  });

  it('leave out another key, another song, another section, newer takes and the take itself', () => {
    const current = takeAt('now', 500);
    const all = [
      takeAt('same', 100),
      takeAt('key', 101, { semitones: 2 }),
      takeAt('song', 102, { templateId: 'song-2' }),
      takeAt('section', 103, { endSec: 20.2 }),
      takeAt('edge', 104, { endSec: 20.05 }),
      takeAt('newer', 900),
      takeAt('same-moment', 500),
      current
    ];
    expect(olderComparable(current, all).map((take) => take.id)).toEqual(['edge', 'same']);
  });

  it('leave out a take with too little voice and a take that does not know when its pass began', () => {
    const current = takeAt('now', 500);
    const short = new TakeRig({ id: 'short', createdAt: 100 }).sing(A + 1, A + 1.5, 60, 0).mark(A + 1.5).take();
    const all = [short, takeAt('no-start', 101, { passStartAudioMs: null }), takeAt('fine', 102)];
    expect(olderComparable(current, all).map((take) => take.id)).toEqual(['fine']);
  });

  it('give at most 20 cards, newest first', () => {
    const all = Array.from({ length: 22 }, (_, index) => takeAt(`t${index}`, 100 + index));
    const cards = thenChoices(takeAt('now', 1_000), all);
    expect(cards).toHaveLength(20);
    expect(cards[0].takeId).toBe('t21');
    expect(cards[19].takeId).toBe('t2');
  });

  it('keep a take without a reference, shown as "no reference"', () => {
    const current = takeAt('now', 500);
    const free = takeAt('free', 100, { reference: [] });
    expect(thenChoices(current, [free])).toEqual([{ takeId: 'free', createdAt: 100, ordinal: 1, spots: null }]);
  });

  it('start with the take the last-take comparison uses', () => {
    const current = takeAt('now', 500);
    const all = [takeAt('old', 100), takeAt('previous', 300), current];
    expect(compareDefault(current, all)?.id).toBe(pickPreviousTake(current, all)?.id);
    expect(compareDefault(current, all)?.id).toBe('previous');
  });

  it('give no first take when the newest one has too little voice, as the last-take comparison gives none', () => {
    const current = takeAt('now', 500);
    const short = new TakeRig({ id: 'short', createdAt: 300 }).sing(A + 1, A + 1.5, 60, 0).mark(A + 1.5).take();
    const all = [takeAt('old', 100), short, current];
    expect(pickPreviousTake(current, all)).toBeNull();
    expect(compareDefault(current, all)).toBeNull();
  });

  it('give no first take when the newest one does not know when its pass began', () => {
    const current = takeAt('now', 500);
    expect(compareDefault(current, [takeAt('previous', 300, { passStartAudioMs: null }), current])).toBeNull();
  });
});

describe('the number on a card', () => {
  it('is the position among the takes of the same group and the number of spots', () => {
    const current = stretches([[1, 2, 90]], { id: 'now', createdAt: 500 });
    const earlier = stretches([[1, 2, -90], [4, 5, -90]], { id: 'earlier', createdAt: 100 });
    expect(compareCard(current, [earlier, current])).toEqual({ takeId: 'now', createdAt: 500, ordinal: 2, spots: 1 });
    expect(compareCard(earlier, [earlier, current])).toEqual({ takeId: 'earlier', createdAt: 100, ordinal: 1, spots: 2 });
  });
});

describe('the graph of two takes', () => {
  it('puts the same sung source second at the same time on both curves whatever the tempo of each take', () => {
    const now = stretches([[1, 2, 0]], { id: 'now', createdAt: 200 });
    const then = stretches([[1, 2, 0]], { id: 'then', createdAt: 100, rate: 0.5 });
    const graph = compareGraph(now, then);
    expect(graph.thenCurve.map((run) => run.map((point) => point.sourceSec))).toEqual(graph.nowCurve.map((run) => run.map((point) => point.sourceSec)));
    expect(graph.nowCurve[0][0].sourceSec).toBeGreaterThanOrEqual(A + 1 - 1e-9);
    expect(graph.nowCurve[0].at(-1)?.sourceSec).toBeLessThanOrEqual(A + 2 + 1e-9);
  });

  it('takes each curve from its own take and the reference notes from this take, with its key', () => {
    const now = stretches([[1, 2, 0]], { id: 'now', createdAt: 200, reference: [{ timeSec: A, midi: 60 }], semitones: 0 });
    const then = stretches([[3, 4, 0], [5, 6, 0]], { id: 'then', createdAt: 100, reference: [{ timeSec: A, midi: 64 }] });
    const graph = compareGraph(now, then);
    expect(graph.nowCurve).toHaveLength(reviewTake(now).curve.length);
    expect(graph.thenCurve).toHaveLength(reviewTake(then).curve.length);
    expect(graph.thenCurve.length).toBeGreaterThan(graph.nowCurve.length);
    expect(graph.referenceNotes.map((note) => note.midi)).toEqual(reviewTake(now).referenceNotes.map((note) => note.midi));
    expect(graph.referenceNotes[0].midi).toBe(60);
  });
});
