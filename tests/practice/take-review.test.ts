import { describe, expect, it } from 'vitest';
import { reviewTake } from '../../src/practice/take-review';
import { TakeRig } from './fixtures/take-review-rig';

// redesign-2026-11.md §6 "R3-2 구현 기준" 계산: frames, voiced time, off-target spots, details.
const A = 10;

describe('reviewTake voiced time', () => {
  it('is short under 1.0 s and not short at exactly 1.0 s of frame time', () => {
    const exact = new TakeRig().sing(A, A + 1, 60, 0).mark(A + 1);
    const under = new TakeRig().sing(A, A + 1, 60, 0).mark(A + 0.99);
    // The last frame lasts until the next frame: 9 x 0.1 + 0.09 = 0.99.
    expect(reviewTake(exact.take())).toMatchObject({ voicedSec: expect.closeTo(1, 9), shortVoice: false });
    expect(reviewTake(under.take())).toMatchObject({ voicedSec: expect.closeTo(0.99, 9), shortVoice: true });
  });

  it('counts a gap of 250 ms between frames and not one over it', () => {
    const at250 = new TakeRig().sing(A, A + 0.5, 60, 0).frame(A + 0.5, 60, 0).frame(A + 0.75, 60, 0).mark(A + 1);
    const at260 = new TakeRig().sing(A, A + 0.5, 60, 0).frame(A + 0.5, 60, 0).frame(A + 0.76, 60, 0).mark(A + 1);
    // 0.5 s of 0.1 frames, then a frame lasting the whole 250 ms gap, then one lasting 0.25.
    expect(reviewTake(at250.take()).voicedSec).toBeCloseTo(0.5 + 0.25 + 0.25, 9);
    // The frame before the 260 ms gap counts 0; the next one lasts 0.24 s.
    expect(reviewTake(at260.take()).voicedSec).toBeCloseTo(0.5 + 0 + 0.24, 9);
  });

  it('measures the gap in recording time, not in source time', () => {
    // At tempo 0.5 a source step of 0.13 s is 260 ms of recording: a gap; at tempo 1 it is 130 ms: counted.
    const slow = new TakeRig({ rate: 0.5 }).frame(A, 60, 0).frame(A + 0.13, 60, 0).mark(A + 0.23);
    const normal = new TakeRig({ rate: 1 }).frame(A, 60, 0).frame(A + 0.13, 60, 0).mark(A + 0.23);
    expect(reviewTake(slow.take()).voicedSec).toBeCloseTo(0.1, 9);
    expect(reviewTake(normal.take()).voicedSec).toBeCloseTo(0.23, 9);
  });

  it('uses only voiced frames with a target inside A up to B', () => {
    const rig = new TakeRig({ reference: [{ timeSec: A, midi: 60 }, { timeSec: A + 2, midi: null }] });
    rig.frame(A - 0.1, 60, 0); // before A
    rig.sing(A, A + 1, 60, 0); // used: 1.0 s
    rig.mark(A + 1); // unvoiced
    rig.sing(A + 1.1, A + 1.5, 60, 0); // used: 0.4 s
    rig.sing(A + 2, A + 3, 60, 0); // a gap in the reference: no target
    rig.frame(19.95, 60, 0); // no target (reference is a gap from A+2)
    rig.frame(20, 60, 0); // at B: not inside
    rig.frame(20.1, 60, 0);
    const review = reviewTake(rig.take());
    // 1.0 s, then 0.3 s: the last frame of the second stretch is followed by a gap over 250 ms and counts 0.
    expect(review.voicedSec).toBeCloseTo(1.3, 9);
    expect(review.hasReference).toBe(true);
  });

  it('ignores a frame whose source time is unknown', () => {
    const rig = new TakeRig().sing(A, A + 1, 60, 0).mark(A + 1);
    rig.samples.push({ ...rig.samples[0], timestampMs: 5_000, sourceTimeSec: null });
    rig.samples.push({ ...rig.samples[0], timestampMs: 5_100, sourceTimeSec: undefined });
    expect(reviewTake(rig.take()).voicedSec).toBeCloseTo(1, 9);
  });

  it('reads a take without a reference as having none and counts every voiced frame', () => {
    const review = reviewTake(new TakeRig({ reference: [] }).sing(A, A + 1.5, 60, 20).mark(A + 1.5).take());
    expect(review).toMatchObject({ hasReference: false, shortVoice: false, spotCount: 0, spots: [], detail: null });
    expect(review.voicedSec).toBeCloseTo(1.5, 9);
  });
});

describe('reviewTake off-target spots', () => {
  // 1.2 s of on-target voice after every spot, so the take has enough voice to be reviewed.
  const spotsOf = (rig: TakeRig) => reviewTake(rig.sing(A + 8, A + 9.2, 60, 0).mark(A + 9.2).take());

  it('needs more than 50 cents', () => {
    expect(spotsOf(new TakeRig().sing(A, A + 1.2, 60, 50).mark(A + 1.2)).spotCount).toBe(0);
    expect(spotsOf(new TakeRig().sing(A, A + 1.2, 60, 50.1).mark(A + 1.2)).spotCount).toBe(1);
    expect(spotsOf(new TakeRig().sing(A, A + 1.2, 60, -50).mark(A + 1.2)).spotCount).toBe(0);
    expect(spotsOf(new TakeRig().sing(A, A + 1.2, 60, -50.1).mark(A + 1.2)).spotCount).toBe(1);
  });

  it('does not count 20 to 50 cents', () => {
    const review = spotsOf(new TakeRig().sing(A, A + 2, 60, 35).mark(A + 2));
    expect(review.spotCount).toBe(0);
    expect(review.spots).toEqual([]);
  });

  it('needs 0.3 s of frame time in a row, up to float error', () => {
    // Three frames of 0.1 s then an unvoiced frame closing the last one: 0.3 s.
    const exact = new TakeRig().sing(A + 1, A + 1.3, 60, 80).mark(A + 1.3);
    const short = new TakeRig().sing(A + 1, A + 1.3, 60, 80).mark(A + 1.29);
    expect(spotsOf(exact).spotCount).toBe(1);
    expect(spotsOf(short).spotCount).toBe(0);
  });

  it('describes a spot by its start in source time, its length, direction and median', () => {
    const [spot] = spotsOf(new TakeRig({ reference: [{ timeSec: A, midi: 64 }] }).sing(A + 1.5, A + 2.5, 64, -90).mark(A + 2.5)).spots;
    expect(spot).toMatchObject({ direction: 'low', step: 'semitone', targetMidi: 64, medianCents: -90 });
    expect(spot.startSec).toBeCloseTo(A + 1.5, 9);
    expect(spot.offsetSec).toBeCloseTo(1.5, 9);
    expect(spot.durationSec).toBeCloseTo(1, 9);
    const high = spotsOf(new TakeRig().sing(A, A + 1, 60, 90).mark(A + 1)).spots[0];
    expect(high.direction).toBe('high');
  });

  it('separates a semitone-ish spot from another note at 150 cents by the median', () => {
    const at150 = spotsOf(new TakeRig().sing(A, A + 1, 60, 150).mark(A + 1)).spots[0];
    const at151 = spotsOf(new TakeRig().sing(A, A + 1, 60, 151).mark(A + 1)).spots[0];
    const low151 = spotsOf(new TakeRig().sing(A, A + 1, 60, -151).mark(A + 1)).spots[0];
    expect(at150.step).toBe('semitone');
    expect(at151.step).toBe('other');
    expect(low151).toMatchObject({ step: 'other', direction: 'low' });
  });

  it('adds the key to the target note of a spot', () => {
    const [spot] = spotsOf(new TakeRig({ semitones: 3 }).sing(A, A + 1, 60, 90).mark(A + 1)).spots;
    expect(spot.targetMidi).toBe(63);
    expect(spot.medianCents).toBeCloseTo(90, 6);
  });

  // The frames below are 0.25 s apart, so the 0.2 s average of a frame is the frame itself.
  it('splits a spot where the direction changes', () => {
    const rig = new TakeRig().sing(A, A + 0.5, 60, 80, 0.25).sing(A + 0.5, A + 1, 60, -80, 0.25).mark(A + 1);
    const review = spotsOf(rig);
    expect(review.spotCount).toBe(2);
    expect(review.spots.map((spot) => spot.direction)).toEqual(['high', 'low']);
  });

  it('splits a spot where the target changes', () => {
    const rig = new TakeRig({ reference: [{ timeSec: A, midi: 60 }, { timeSec: A + 0.5, midi: 62 }, { timeSec: A + 2, midi: 60 }] })
      .sing(A, A + 0.5, 60, 80, 0.25)
      .sing(A + 0.5, A + 1, 62, 80, 0.25)
      .mark(A + 1);
    const review = spotsOf(rig);
    expect(review.spotCount).toBe(2);
    expect(review.spots.map((spot) => spot.targetMidi)).toEqual([60, 62]);
  });

  it('splits a spot at a gap of over 250 ms and keeps one across 250 ms', () => {
    const gap260 = new TakeRig().sing(A, A + 0.4, 60, 80).frame(A + 0.4, 60, 80).sing(A + 0.66, A + 1.06, 60, 80).mark(A + 1.06);
    const gap250 = new TakeRig().sing(A, A + 0.4, 60, 80).frame(A + 0.4, 60, 80).sing(A + 0.65, A + 1.05, 60, 80).mark(A + 1.05);
    expect(spotsOf(gap260).spotCount).toBe(2);
    expect(spotsOf(gap250).spotCount).toBe(1);
  });

  it('lists the three largest spots in time order, longer first on a tie, earlier first on a second tie', () => {
    const rig = new TakeRig();
    rig.sing(A, A + 1, 60, 60).mark(A + 1); // 60 c, 1.0 s, earliest
    rig.sing(A + 2, A + 3, 60, 100).mark(A + 3); // 100 c
    rig.sing(A + 4, A + 5, 60, 70).mark(A + 5); // 70 c
    rig.sing(A + 6, A + 7.5, 60, 100).mark(A + 7.5); // 100 c, longer
    const review = spotsOf(rig);
    expect(review.spotCount).toBe(4);
    expect(review.spots.map((spot) => Math.round(spot.offsetSec))).toEqual([2, 4, 6]);
    const ties = new TakeRig();
    ties.sing(A, A + 1, 60, 100).mark(A + 1);
    ties.sing(A + 2, A + 3, 60, 100).mark(A + 3);
    ties.sing(A + 4, A + 5, 60, 100).mark(A + 5);
    ties.sing(A + 6, A + 7, 60, 100).mark(A + 7);
    expect(spotsOf(ties).spots.map((spot) => Math.round(spot.offsetSec))).toEqual([0, 2, 4]);
  });

  it('has zero, one and up to three listed spots', () => {
    expect(spotsOf(new TakeRig().sing(A, A + 2, 60, 0).mark(A + 2))).toMatchObject({ spotCount: 0, spots: [] });
    expect(spotsOf(new TakeRig().sing(A, A + 2, 60, 90).mark(A + 2))).toMatchObject({ spotCount: 1 });
    const four = new TakeRig();
    for (let index = 0; index < 4; index += 1) {
      four.sing(A + index * 2, A + index * 2 + 1, 60, 90).mark(A + index * 2 + 1);
    }
    const review = spotsOf(four);
    expect(review.spotCount).toBe(4);
    expect(review.spots).toHaveLength(3);
  });

  it('averages a deviation over 0.2 s before it is judged', () => {
    // Frames alternate 100 and 40 cents: the raw 40-cent frames would cut the spot, but each 0.2 s average is 60 or more.
    const rig = new TakeRig();
    for (let index = 0; index < 10; index += 1) {
      rig.frame(A + index * 0.1, 60, index % 2 === 0 ? 100 : 40);
    }
    rig.mark(A + 1);
    expect(spotsOf(rig).spotCount).toBe(1);
    // The window is 0.2 s of source time: a frame 0.25 s later is not averaged with the 100-cent frames.
    const sparse = new TakeRig().frame(A, 60, 100).frame(A + 0.25, 60, 100).frame(A + 0.5, 60, 20).mark(A + 0.75);
    expect(spotsOf(sparse).spots[0].durationSec).toBeCloseTo(0.5, 9);
  });

  it('measures lengths in source time so the tempo does not change the review', () => {
    const build = (rate: number) => {
      const rig = new TakeRig({ rate });
      rig.sing(A, A + 1.5, 60, 0).sing(A + 1.5, A + 2.5, 60, 90).sing(A + 2.5, A + 3.5, 60, -60).sing(A + 3.5, A + 4, 60, 0).mark(A + 4);
      rig.sing(A + 5, A + 5.29, 60, 120, 0.01).mark(A + 5.29);
      return reviewTake(rig.take());
    };
    const normal = build(1);
    expect(normal.spotCount).toBe(2);
    expect(build(0.5)).toEqual(normal);
    expect(build(0.75)).toEqual(normal);
  });
});

describe('reviewTake detail', () => {
  it('reports the share within 25 cents and the mean deviation of the counted frames', () => {
    const rig = new TakeRig().sing(A, A + 1, 60, 0).sing(A + 1, A + 2, 60, 100).mark(A + 2);
    expect(reviewTake(rig.take()).detail).toEqual({ onTargetPercent: 50, meanDeviationCents: 50 });
  });

  it('floors the share and keeps an exact whole percent', () => {
    const rig = new TakeRig().sing(A, A + 1.5, 60, 10, 0.1).sing(A + 1.5, A + 2, 60, 100, 0.1).mark(A + 2);
    // 1.5 of 2.0 s is exactly 75 %.
    expect(reviewTake(rig.take()).detail?.onTargetPercent).toBe(75);
  });

  it('has no detail for a short take or a take without a reference', () => {
    expect(reviewTake(new TakeRig().sing(A, A + 0.5, 60, 0).mark(A + 0.5).take()).detail).toBeNull();
    expect(reviewTake(new TakeRig({ reference: [] }).sing(A, A + 2, 60, 0).mark(A + 2).take()).detail).toBeNull();
  });

  it('marks a take against an analysed reference as an estimate', () => {
    const analysed = new TakeRig({ reference: [{ timeSec: A, midi: 60, origin: 'analysis' }] }).sing(A, A + 2, 60, 0).mark(A + 2);
    const manual = new TakeRig({ reference: [{ timeSec: A, midi: 60, origin: 'manual' }] }).sing(A, A + 2, 60, 0).mark(A + 2);
    expect(reviewTake(analysed.take()).estimate).toBe(true);
    expect(reviewTake(manual.take()).estimate).toBe(false);
  });
});

describe('reviewTake graph data', () => {
  it('returns the sung pitch inside the section as runs cut by unvoiced frames and gaps', () => {
    const rig = new TakeRig().sing(A, A + 0.3, 60, 50).mark(A + 0.3).sing(A + 0.4, A + 0.7, 62, 0).frame(A + 1.5, 64, 0).frame(A + 1.6, 64, 0);
    const { curve } = reviewTake(rig.take());
    expect(curve).toHaveLength(3);
    expect(curve[0].map((point) => point.sourceSec - A)).toEqual([0, 0.1, 0.2].map((value) => expect.closeTo(value, 9)));
    expect(curve[0][0].midi).toBeCloseTo(60.5, 6);
    expect(curve[1][0].midi).toBeCloseTo(62, 6);
    expect(curve[2]).toHaveLength(2);
  });

  it('keeps the reference notes of the section with the key added and clipped to A and B', () => {
    const reference = [{ timeSec: 8, midi: 60 }, { timeSec: 12, midi: 62 }, { timeSec: 15, midi: null }, { timeSec: 16, midi: 64 }];
    const review = reviewTake(new TakeRig({ reference, semitones: 2 }).sing(A, A + 1, 60, 0).mark(A + 1).take());
    expect(review.referenceNotes).toEqual([
      { startSec: 10, endSec: 12, midi: 62 },
      { startSec: 12, endSec: 15, midi: 64 },
      { startSec: 16, endSec: 20, midi: 66 }
    ]);
  });
});
