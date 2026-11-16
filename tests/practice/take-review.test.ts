import { describe, expect, it } from 'vitest';
import type { ReferencePitchEvent } from '../../src/practice/reference-pitch';
import { FREE_TAKE } from '../../src/storage/local-store';
import { compareTakes, formatReviewTime, guideNotesOfTake, guideOffer, pickPreviousTake, reviewTake, sectionNameFor, takeOrdinal, type ReviewTake } from '../../src/practice/take-review';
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

  it('counts a spot whose frame time falls a float error short of 0.3 s', () => {
    // The frames at 4, 4.1 and 4.2 and the unvoiced one at 4.3 are 0.2999999999999998 s in doubles: a spot of 0.3 s.
    const rig = new TakeRig({ startSec: 0, endSec: 20 }).frame(4, 60, 80).frame(4.1, 60, 80).frame(4.2, 60, 80).mark(4.3).sing(8, 9.5, 60, 0).mark(9.5);
    expect(spotsOf(rig).spotCount).toBe(1);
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

  it('drops the shortest of four equal spots, not the longest', () => {
    const rig = new TakeRig();
    rig.sing(A, A + 1, 60, 100).mark(A + 1);
    rig.sing(A + 2, A + 3.5, 60, 100).mark(A + 3.5);
    rig.sing(A + 4, A + 6, 60, 100).mark(A + 6);
    rig.sing(A + 7, A + 8.2, 60, 100).mark(A + 8.2);
    const review = spotsOf(rig);
    expect(review.spotCount).toBe(4);
    expect(review.spots.map((spot) => Math.round(spot.offsetSec))).toEqual([2, 4, 7]);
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
    // The details are summarizeTake's, which counts 150 ms of recording time after a target change: not tempo-free.
    const withoutDetail = (rate: number) => ({ ...build(rate), detail: null });
    const normal = withoutDetail(1);
    expect(normal.spotCount).toBe(2);
    expect(withoutDetail(0.5)).toEqual(normal);
    expect(withoutDetail(0.75)).toEqual(normal);
  });
});

describe('reviewTake detail', () => {
  // The details are what summarizeTake says over the frames inside the section (redesign §6 R3-2, 세부 결정 3): it counts
  // no frame for 150 ms after the target changes, so the first two 0.1 s frames of a take are not counted.
  it('reports the share within 25 cents and the mean deviation summarizeTake gives, from the counted frames', () => {
    const rig = new TakeRig().sing(A, A + 1, 60, 0).sing(A + 1, A + 2, 60, 100).mark(A + 2);
    // 8 frames on the note and 10 off by 100 cents are counted: 44 % and a mean of 56 cents.
    expect(reviewTake(rig.take()).detail).toEqual({ onTargetPercent: 44, meanDeviationCents: 56 });
  });

  it('counts the mean without a sign and the band of 25 cents from either side', () => {
    // 1.2 s at -25 cents (the first 0.2 s is not counted: 1.0 s), then 1.0 s at -25.1 cents.
    const rig = new TakeRig().sing(A, A + 1.2, 60, -25).sing(A + 1.2, A + 2.2, 60, -25.1).mark(A + 2.2);
    expect(reviewTake(rig.take()).detail).toEqual({ onTargetPercent: 50, meanDeviationCents: 25 });
  });

  it('floors the share and keeps an exact whole percent', () => {
    const rig = new TakeRig().sing(A, A + 1.7, 60, 10, 0.1).sing(A + 1.7, A + 2.2, 60, 100, 0.1).mark(A + 2.2);
    // 15 of 20 counted frames: exactly 75 %.
    expect(reviewTake(rig.take()).detail?.onTargetPercent).toBe(75);
  });

  it('has no detail where summarizeTake gives no summary: a short take, no reference, or under 1.0 s of counted time', () => {
    expect(reviewTake(new TakeRig().sing(A, A + 0.5, 60, 0).mark(A + 0.5).take()).detail).toBeNull();
    expect(reviewTake(new TakeRig({ reference: [] }).sing(A, A + 2, 60, 0).mark(A + 2).take()).detail).toBeNull();
    // 1.2 s of voice over three notes of 0.4 s: the first 150 ms of each is not counted, 0.75 s are.
    const notes = new TakeRig({ reference: [{ timeSec: A, midi: 60 }, { timeSec: A + 0.4, midi: 62 }, { timeSec: A + 0.8, midi: 64 }, { timeSec: A + 1.2, midi: 65 }] });
    notes.sing(A, A + 0.4, 60, 0).sing(A + 0.4, A + 0.8, 62, 0).sing(A + 0.8, A + 1.2, 64, 0).mark(A + 1.2);
    const review = reviewTake(notes.take());
    expect(review.shortVoice).toBe(false);
    expect(review.detail).toBeNull();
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

describe('reviewTake long notes', () => {
  // A held note of 2.1 s from A, sung in 10 frames 0.21 s apart (no smoothing between frames), followed by the
  // 62 that the take is not counted against: 1.2 s of voice on it, which is under 60 % of the long rest of the section.
  const NOTE_REFERENCE: ReferencePitchEvent[] = [{ timeSec: A, midi: 60 }, { timeSec: A + 2.1, midi: 62 }];

  function noteRig(devs: readonly number[], reference: ReferencePitchEvent[] = NOTE_REFERENCE, rate = 1): TakeRig {
    const rig = new TakeRig({ reference, rate });
    devs.forEach((dev, index) => rig.frame(A + index * 0.21, 60, dev));
    rig.mark(A + devs.length * 0.21);
    rig.sing(A + 2.2, A + 3.4, 62, 0);
    return rig;
  }

  const longNotesOf = (rig: TakeRig) => reviewTake(rig.take()).longNotes;
  const STEADY = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

  it('counts a sung held note of 0.8 s or more as steady', () => {
    expect(longNotesOf(noteRig(STEADY))).toEqual({ counted: 1, steady: 1, firstDroop: null });
  });

  it('has none when no reference note lasts 0.8 s, and none for a take without enough voice', () => {
    const shortNotes = [{ timeSec: A, midi: 60 }, { timeSec: A + 0.7, midi: 62 }, { timeSec: A + 1.4, midi: 64 }, { timeSec: A + 2.1, midi: 62 }];
    expect(longNotesOf(noteRig(STEADY, shortNotes))).toBeNull();
    const shortVoice = new TakeRig({ reference: NOTE_REFERENCE }).sing(A, A + 0.9, 60, 0).mark(A + 0.9);
    expect(reviewTake(shortVoice.take()).longNotes).toBeNull();
  });

  it('cuts a note at 0.8 s after clipping to the end of the section', () => {
    const tail = (startSec: number) => {
      const rig = new TakeRig({ reference: [{ timeSec: A, midi: 60 }, { timeSec: startSec, midi: 62 }] });
      rig.sing(A, A + 1.2, 60, 0);
      for (let sec = startSec; sec < 20 - 1e-9; sec += 0.1) {
        rig.frame(sec, 62, 0);
      }
      return rig.mark(20);
    };
    // The last note lasts 0.80 s up to B and is covered; at 0.79 s it is too short.
    expect(longNotesOf(tail(19.2))).toEqual({ counted: 1, steady: 1, firstDroop: null });
    expect(longNotesOf(tail(19.21))).toBeNull();
  });

  it('measures a note that began before A from A', () => {
    const rig = new TakeRig({ reference: [{ timeSec: A - 5, midi: 60 }, { timeSec: A + 0.5, midi: 62 }] });
    rig.sing(A, A + 0.5, 60, 0).sing(A + 0.5, A + 1.7, 62, 0).mark(A + 1.7);
    expect(longNotesOf(rig)).toBeNull();
  });

  it('merges neighbouring events of the same note into one long note and splits it at a gap', () => {
    const merged = [{ timeSec: A, midi: 60 }, { timeSec: A + 0.5, midi: 60 }, { timeSec: A + 1.0, midi: 60 }, { timeSec: A + 2.1, midi: 62 }];
    expect(longNotesOf(noteRig(STEADY, merged))).toEqual({ counted: 1, steady: 1, firstDroop: null });
    const gap = [{ timeSec: A, midi: 60 }, { timeSec: A + 0.5, midi: null }, { timeSec: A + 0.6, midi: 60 }, { timeSec: A + 2.1, midi: 62 }];
    // 0.5 s and 1.5 s: the second one is long, the 0.1 s hole has no target.
    expect(longNotesOf(noteRig(STEADY, gap))).toMatchObject({ counted: 1 });
    const split = [{ timeSec: A, midi: 60 }, { timeSec: A + 0.7, midi: null }, { timeSec: A + 0.8, midi: 60 }, { timeSec: A + 1.4, midi: null }, { timeSec: A + 1.5, midi: 60 }, { timeSec: A + 2.1, midi: 62 }];
    expect(longNotesOf(noteRig(STEADY, split))).toBeNull();
  });

  it('judges against a reference with a short excursion dropped, like the practice verdict', () => {
    // An analysed 80 for 0.29 s inside a held 60 is dropped: no spot, and the 60 around it is still sung.
    const reference = [
      { timeSec: A, midi: 60, origin: 'analysis' as const },
      { timeSec: A + 0.5, midi: 80, origin: 'analysis' as const },
      { timeSec: A + 0.79, midi: 60, origin: 'analysis' as const },
      { timeSec: A + 2.1, midi: 62, origin: 'analysis' as const }
    ];
    const review = reviewTake(noteRig(STEADY.map(() => 0), reference).take());
    expect(review.spotCount).toBe(0);
    expect(review.referenceNotes.map((note) => [note.startSec, note.midi])).toEqual([[A, 60], [A + 0.79, 60], [A + 2.1, 62]]);
  });

  it('needs the note to be sung for 60 % of its length', () => {
    const covered = (sungSec: number) => {
      const rig = new TakeRig({ reference: [{ timeSec: A, midi: 60 }, { timeSec: A + 1, midi: 62 }] });
      rig.sing(A, A + sungSec, 60, 0).mark(A + sungSec);
      rig.sing(A + 1, A + 2.2, 62, 0).mark(A + 2.2);
      return longNotesOf(rig);
    };
    expect(covered(0.6)).toMatchObject({ counted: 1 });
    expect(covered(0.59)).toBeNull();
  });

  it('calls a note steady at 80 % of its frames within 25 cents of its median, not at 70 %', () => {
    const eighty = [0, 0, 0, 0, 0, 0, 0, 0, -50, 50];
    const seventy = [0, 0, 0, 0, 0, 0, 0, -50, -50, 50];
    expect(longNotesOf(noteRig(eighty))).toMatchObject({ counted: 1, steady: 1 });
    expect(longNotesOf(noteRig(seventy))).toMatchObject({ counted: 1, steady: 0 });
  });

  it('measures the 25 cents from the median of the note, so a steady note off its target is steady', () => {
    expect(longNotesOf(noteRig([30, 30, 30, 30, 30, 30, 30, 30, 30, 30]))).toMatchObject({ steady: 1 });
    expect(longNotesOf(noteRig([0, 0, 0, 0, 0, 0, 0, 25.1, 25.1, 25.1]))).toMatchObject({ steady: 0 });
    expect(longNotesOf(noteRig([0, 0, 0, 0, 0, 0, 0, 25, 25, 25]))).toMatchObject({ steady: 1 });
  });

  it('finds an end that drops over 30 cents under the median of the note, and then the note is not steady', () => {
    const droop = (last: number) => noteRig([0, 0, 0, 0, 0, 0, 0, 0, 0, last]);
    expect(longNotesOf(droop(-31))).toEqual({ counted: 1, steady: 0, firstDroop: { startSec: A, offsetSec: 0 } });
    expect(longNotesOf(droop(-29))).toEqual({ counted: 1, steady: 1, firstDroop: null });
    expect(longNotesOf(droop(-30))).toMatchObject({ steady: 1, firstDroop: null });
    // A raised end is not a droop.
    expect(longNotesOf(droop(31))).toMatchObject({ firstDroop: null });
  });

  it('names the earliest drooping note', () => {
    const rig = new TakeRig({ reference: [{ timeSec: A, midi: 60 }, { timeSec: A + 2.1, midi: 62 }, { timeSec: A + 4.2, midi: 64 }, { timeSec: A + 6.3, midi: 66 }] });
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0].forEach((dev, index) => rig.frame(A + index * 0.21, 60, dev));
    [0, 0, 0, 0, 0, 0, 0, 0, 0, -40].forEach((dev, index) => rig.frame(A + 2.1 + index * 0.21, 62, dev));
    [0, 0, 0, 0, 0, 0, 0, 0, 0, -50].forEach((dev, index) => rig.frame(A + 4.2 + index * 0.21, 64, dev));
    rig.mark(A + 6.3);
    const stats = reviewTake(rig.take()).longNotes;
    expect(stats).toMatchObject({ counted: 3, steady: 1 });
    expect(stats?.firstDroop?.offsetSec).toBeCloseTo(2.1, 9);
    expect(stats?.firstDroop?.startSec).toBeCloseTo(A + 2.1, 9);
  });

  it('gives the same long-note result at tempo 0.5, 0.75 and 1', () => {
    // Frames 0.1 s apart (200 ms of recording at tempo 0.5): the last 0.3 s of the note sags by 60 cents.
    const build = (rate: number) => {
      const rig = new TakeRig({ reference: NOTE_REFERENCE, rate });
      for (let index = 0; index < 21; index += 1) {
        rig.frame(A + index * 0.1, 60, index < 18 ? 0 : -60);
      }
      return reviewTake(rig.mark(A + 2.1).sing(A + 2.2, A + 3.4, 62, 0).take());
    };
    const normal = build(1);
    expect(normal.longNotes).toEqual({ counted: 1, steady: 0, firstDroop: { startSec: A, offsetSec: 0 } });
    expect(build(0.75).longNotes).toEqual(normal.longNotes);
    expect(build(0.5).longNotes).toEqual(normal.longNotes);
  });

  describe('without a reference', () => {
    const sungNotes = (parts: readonly (readonly [number, number, number])[], rate = 1): TakeRig => {
      const rig = new TakeRig({ reference: [], rate });
      for (const [fromSec, toSec, midi] of parts) {
        for (let sec = fromSec; sec < toSec - 1e-9; sec += 0.1) {
          rig.frame(A + sec, midi, 0);
        }
      }
      return rig.mark(A + parts[parts.length - 1][1]);
    };

    it('takes 0.8 s within 40 cents of its own median as a long note', () => {
      expect(longNotesOf(sungNotes([[0, 1.0, 60], [1.0, 2.0, 64]]))).toEqual({ counted: 2, steady: 2, firstDroop: null });
      // Drifting 0.5 semitone every 0.3 s never stays within 40 cents for 0.8 s.
      const drifting = sungNotes([[0, 0.3, 60], [0.3, 0.6, 60.5], [0.6, 0.9, 61], [0.9, 1.2, 61.5], [1.2, 1.5, 62]]);
      expect(longNotesOf(drifting)).toBeNull();
    });

    it('ends a note where the sung pitch stays 45 cents away from its median, not only at 50', () => {
      // Half a second on the pitch, then 45 cents above for 0.7 s: neither part lasts 0.8 s within 40 cents of its median.
      const rig = new TakeRig({ reference: [] });
      for (let index = 0; index < 12; index += 1) {
        rig.frame(A + index * 0.1, 60, index < 5 ? 0 : 45);
      }
      expect(longNotesOf(rig.mark(A + 1.2))).toBeNull();
    });

    it('uses the mean of the sung cent pitch over 0.2 s, so a short wobble does not end the note', () => {
      const rig = new TakeRig({ reference: [] });
      for (let index = 0; index < 12; index += 1) {
        // 0.1 s apart, the pitch alternates 30 cents above and below 60: each 0.2 s average stays within 15 cents.
        rig.frame(A + index * 0.1, 60, index % 2 === 0 ? 30 : -30);
      }
      rig.mark(A + 1.2);
      expect(longNotesOf(rig)).toMatchObject({ counted: 1 });
    });

    it('finds a droop at the end of a sung note', () => {
      const rig = new TakeRig({ reference: [] });
      for (let index = 0; index < 21; index += 1) {
        // 1.1 s on pitch, then 1.0 s at 36 cents under it: within 40 cents of the median, but the end sags over 30.
        rig.frame(A + index * 0.1, 60, index < 11 ? 0 : -36);
      }
      rig.mark(A + 2.1);
      expect(longNotesOf(rig)).toMatchObject({ counted: 1, steady: 0, firstDroop: { offsetSec: 0 } });
    });

    it('gives the same result at tempo 0.5 and 1', () => {
      const parts = [[0, 1.0, 60], [1.0, 2.0, 64]] as const;
      expect(reviewTake(sungNotes(parts, 0.5).take())).toEqual(reviewTake(sungNotes(parts, 1).take()));
      expect(reviewTake(sungNotes(parts, 0.75).take())).toEqual(reviewTake(sungNotes(parts, 1).take()));
    });
  });
});

describe('comparing with the last take', () => {
  /** A take of 1.2 s on target with `spots` off-target stretches of 1 s each before it. */
  function takeWith(spots: number, options: ConstructorParameters<typeof TakeRig>[0] = {}): ReviewTake {
    const rig = new TakeRig(options);
    for (let index = 0; index < spots; index += 1) {
      rig.sing(A + index * 2, A + index * 2 + 1, 60, 90).mark(A + index * 2 + 1);
    }
    return rig.sing(A + 8, A + 9.2, 60, 0).mark(A + 9.2).take();
  }
  const make = (id: string, createdAt: number, options: ConstructorParameters<typeof TakeRig>[0] = {}, spots = 1) =>
    takeWith(spots, { id, createdAt, ...options });

  it('picks the newest take made before this one of the same song, section (0.05 s each end) and key', () => {
    const cur = make('cur', 5_000);
    const older = make('older', 1_000);
    const newer = make('newer', 3_000);
    const later = make('later', 6_000);
    expect(pickPreviousTake(cur, [older, newer, later, cur])?.id).toBe('newer');
    expect(pickPreviousTake(cur, [])).toBeNull();
    expect(pickPreviousTake(cur, [cur, later])).toBeNull();
  });

  it('does not use a take of another song, another key, a free or whole take, or one made at the same time', () => {
    const cur = make('cur', 5_000);
    const otherSong = make('other-song', 1_000, { templateId: 'song-2' });
    const otherKey = make('other-key', 1_000, { semitones: 1 });
    const whole = { ...make('whole', 1_000), take: { ...make('whole', 1_000).take, mode: 'whole' as const } };
    const free = { ...make('free', 1_000), templateId: null, take: { ...FREE_TAKE } };
    const sameTime = make('same-time', 5_000);
    expect(pickPreviousTake(cur, [otherSong, otherKey, whole, free, sameTime])).toBeNull();
  });

  it('allows 0.05 s on each end of the section and not 0.06 s', () => {
    const cur = make('cur', 5_000);
    expect(pickPreviousTake(cur, [make('a', 1_000, { startSec: 10.05 })])?.id).toBe('a');
    expect(pickPreviousTake(cur, [make('a', 1_000, { startSec: 9.95 })])?.id).toBe('a');
    expect(pickPreviousTake(cur, [make('a', 1_000, { startSec: 10.06 })])).toBeNull();
    expect(pickPreviousTake(cur, [make('a', 1_000, { startSec: 9.94 })])).toBeNull();
    expect(pickPreviousTake(cur, [make('a', 1_000, { endSec: 20.05 })])?.id).toBe('a');
    expect(pickPreviousTake(cur, [make('a', 1_000, { endSec: 20.06 })])).toBeNull();
    expect(pickPreviousTake(cur, [make('a', 1_000, { endSec: 19.94 })])).toBeNull();
  });

  it('gives none when the newest earlier take has too little voice, even if an older one is fine', () => {
    const cur = make('cur', 5_000);
    const older = make('older', 1_000);
    const newest = { ...make('newest', 3_000), pitchSamples: new TakeRig().sing(A, A + 0.5, 60, 0).mark(A + 0.5).samples };
    expect(pickPreviousTake(cur, [older, newest])).toBeNull();
    expect(pickPreviousTake(cur, [older])?.id).toBe('older');
  });

  it('compares the number of spots and says nothing when either take has no reference or too little voice', () => {
    const five = reviewTake(make('five', 1_000, {}, 4));
    const two = reviewTake(make('two', 2_000, {}, 2));
    expect(compareTakes(two, five)).toEqual({ previousSpotCount: 4, delta: -2 });
    expect(compareTakes(five, two)).toEqual({ previousSpotCount: 2, delta: 2 });
    expect(compareTakes(two, two)).toEqual({ previousSpotCount: 2, delta: 0 });
    const noReference = reviewTake(make('none', 3_000, { reference: [] }));
    const short = reviewTake({ ...make('short', 3_000), pitchSamples: [] });
    expect(compareTakes(noReference, five)).toBeNull();
    expect(compareTakes(two, noReference)).toBeNull();
    expect(compareTakes(short, five)).toBeNull();
    expect(compareTakes(two, short)).toBeNull();
  });

  it('keeps the reference copy of a take when the song reference changes later', () => {
    const cur = make('cur', 5_000, { reference: [{ timeSec: A, midi: 60 }] });
    const before = reviewTake(cur);
    // The take holds its own copy: a later change to the song's events is not part of the input at all.
    const copy = structuredClone(cur);
    expect(reviewTake(copy)).toEqual(before);
  });
});

describe('the number of the take', () => {
  const make = (id: string, createdAt: number, options: ConstructorParameters<typeof TakeRig>[0] = {}) =>
    new TakeRig({ id, createdAt, ...options }).sing(A, A + 1, 60, 0).mark(A + 1).take();

  it('counts this take and every earlier take of the same song, section and key once', () => {
    const cur = make('cur', 5_000);
    const earlier = [make('a', 1_000), make('b', 2_000), make('c', 3_000)];
    expect(takeOrdinal(cur, earlier)).toBe(4);
    expect(takeOrdinal(cur, [...earlier, cur])).toBe(4);
    expect(takeOrdinal(cur, [...earlier, cur, cur])).toBe(4);
    expect(takeOrdinal(cur, [])).toBe(1);
  });

  it('does not count later takes, other keys, other sections, other songs or non-section takes', () => {
    const cur = make('cur', 5_000);
    const others = [
      make('later', 6_000),
      make('key', 1_000, { semitones: 2 }),
      make('range', 1_000, { endSec: 21 }),
      make('song', 1_000, { templateId: 'song-9' }),
      { ...make('free', 1_000), templateId: null, take: { ...FREE_TAKE } }
    ];
    expect(takeOrdinal(cur, others)).toBe(1);
  });

  it('does not count a take made at the same time as an earlier one', () => {
    const cur = make('cur', 5_000);
    expect(takeOrdinal(cur, [make('twin', 5_000), make('before', 4_000)])).toBe(2);
  });
});

describe('section names and times', () => {
  const sections = [
    { id: 's1', name: 'Chorus', startSec: 30, endSec: 50, memo: '' },
    { id: 's2', name: 'Bridge', startSec: 60.04, endSec: 75, memo: '' }
  ];

  it('names a section that matches a saved one within 0.05 s on both ends', () => {
    expect(sectionNameFor(sections, { startSec: 30, endSec: 50 })).toBe('Chorus');
    expect(sectionNameFor(sections, { startSec: 30.05, endSec: 49.95 })).toBe('Chorus');
    expect(sectionNameFor(sections, { startSec: 30.06, endSec: 50 })).toBeNull();
    expect(sectionNameFor(sections, { startSec: 30, endSec: 50.06 })).toBeNull();
    expect(sectionNameFor(sections, { startSec: 60, endSec: 75 })).toBe('Bridge');
    expect(sectionNameFor([], { startSec: 30, endSec: 50 })).toBeNull();
  });

  it('writes a time as m:ss rounded down', () => {
    expect(formatReviewTime(6.96)).toBe('0:06');
    expect(formatReviewTime(0)).toBe('0:00');
    expect(formatReviewTime(59.99)).toBe('0:59');
    expect(formatReviewTime(60)).toBe('1:00');
    expect(formatReviewTime(125.4)).toBe('2:05');
    expect(formatReviewTime(7 - 1e-12)).toBe('0:07');
    expect(formatReviewTime(-0.5)).toBe('0:00');
  });
});

describe('reviewTake fix cycle 1: boundaries the first tests did not pin', () => {
  const spotsOf = (rig: TakeRig) => reviewTake(rig.sing(A + 8, A + 9.2, 60, 0).mark(A + 9.2).take());
  const longNotesOf = (rig: TakeRig) => reviewTake(rig.take()).longNotes;

  it('picks the three spots of the largest size without a sign: a big low one beats a small high one', () => {
    const rig = new TakeRig();
    rig.sing(A, A + 1, 60, 60).mark(A + 1);
    rig.sing(A + 2, A + 3, 60, -150).mark(A + 3);
    rig.sing(A + 4, A + 5, 60, 70).mark(A + 5);
    rig.sing(A + 6, A + 7, 60, 80).mark(A + 7);
    const review = spotsOf(rig);
    expect(review.spotCount).toBe(4);
    expect(review.spots.map((spot) => Math.round(spot.offsetSec))).toEqual([2, 4, 6]);
  });

  it('averages a deviation only with frames of the same target, 0.1 s apart too', () => {
    const rig = new TakeRig({ reference: [{ timeSec: A, midi: 60 }, { timeSec: A + 0.5, midi: 62 }, { timeSec: A + 3, midi: 60 }] });
    rig.sing(A, A + 0.5, 60, 0).sing(A + 0.5, A + 1.5, 62, 80);
    const review = spotsOf(rig.mark(A + 1.5));
    expect(review.spots[0].offsetSec).toBeCloseTo(0.5, 9);
    expect(review.spots[0].medianCents).toBeCloseTo(80, 6);
  });

  it('cuts the length of the last frame in the section at B', () => {
    // The frame at A + 0.9 is followed by a sample at A + 1.1, 200 ms later: its 0.2 s end at B after 0.1 s.
    const rig = new TakeRig({ startSec: A, endSec: A + 1 }).sing(A, A + 1, 60, 0).mark(A + 1.1);
    expect(reviewTake(rig.take()).voicedSec).toBeCloseTo(1, 9);
  });

  it('reads a reference of only rests as no reference', () => {
    const rig = new TakeRig({ reference: [{ timeSec: A, midi: null }] }).sing(A, A + 1.5, 60, 0).mark(A + 1.5);
    expect(reviewTake(rig.take())).toMatchObject({ hasReference: false, spotCount: 0, spots: [], detail: null });
  });

  it('joins equal neighbouring reference events into one note: three pieces under 0.8 s make one long note', () => {
    const reference = [{ timeSec: A, midi: 60 }, { timeSec: A + 0.5, midi: 60 }, { timeSec: A + 1.0, midi: 60 }, { timeSec: A + 1.5, midi: null }];
    const rig = new TakeRig({ reference }).sing(A, A + 1.5, 60, 0).mark(A + 1.5);
    expect(longNotesOf(rig)).toEqual({ counted: 1, steady: 1, firstDroop: null });
  });

  it('looks at the last 0.3 s of a note for a sag, not at its last frame', () => {
    // Only the very last frame is 120 cents low: the median of the last 0.3 s is on the note.
    const rig = new TakeRig({ reference: [{ timeSec: A, midi: 60 }, { timeSec: A + 1, midi: null }] });
    [0, 0, 0, 0, 0, 0, 0, 0, 0, -120].forEach((dev, index) => rig.frame(A + index * 0.1, 60, dev));
    rig.mark(A + 1);
    rig.sing(A + 2, A + 3.2, 62, 0).mark(A + 3.2);
    expect(longNotesOf(rig)).toMatchObject({ counted: 1, steady: 1, firstDroop: null });
  });

  it('cuts the sung time of a note at its end when the last frame reaches over it', () => {
    // Frames from A + 0.45 every 0.1 s, the last at A + 0.95 lasting up to A + 1.05: 0.55 s of the 1.0 s note are sung.
    const rig = new TakeRig({ reference: [{ timeSec: A, midi: 60 }, { timeSec: A + 1, midi: 62 }, { timeSec: A + 4, midi: null }] });
    rig.sing(A + 0.45, A + 1, 60, 0).sing(A + 1.05, A + 2.25, 62, 0).mark(A + 2.25);
    expect(longNotesOf(rig)).toBeNull();
  });

  it('splits a free long note at a gap over 250 ms', () => {
    const rig = new TakeRig({ reference: [] });
    // 0.6 s and 0.7 s of the same pitch, 0.4 s apart: 1.3 s of voice, but no stretch of 0.8 s.
    rig.sing(A, A + 0.7, 60, 0).sing(A + 1.1, A + 1.8, 60, 0).mark(A + 1.8);
    expect(reviewTake(rig.take()).shortVoice).toBe(false);
    expect(longNotesOf(rig)).toBeNull();
  });

  it('leaves the frames after B out of the details', () => {
    const rig = new TakeRig().sing(A, A + 2, 60, 0).mark(A + 2).sing(A + 10, A + 12, 60, 100).mark(A + 12);
    expect(reviewTake(rig.take()).detail).toEqual({ onTargetPercent: 100, meanDeviationCents: 0 });
  });

  it('keeps a sung frame at or after B out of the curve', () => {
    const rig = new TakeRig().sing(A + 9.7, A + 10, 60, 0).frame(A + 10, 60, 0).frame(A + 10.1, 60, 0);
    const { curve } = reviewTake(rig.take());
    expect(curve.flat().every((point) => point.sourceSec < A + 10)).toBe(true);
    expect(curve.flat()).toHaveLength(3);
  });
});

// redesign-2026-11.md §6 "R3-5 구현 기준": the notes a take makes as the guide reference of a YouTube section.
describe('guideNotesOfTake', () => {
  const youtube = (rig: TakeRig): ReviewTake => {
    const input = rig.take();
    return { ...input, take: { ...input.take, source: 'youtube' } };
  };
  const notesOf = (rig: TakeRig) => guideNotesOfTake(youtube(rig));

  it('makes a note from a stretch of 0.3 s and none from 0.29 s: the length is the sum of the frame lengths', () => {
    expect(notesOf(new TakeRig().sing(A, A + 0.3, 60, 0, 0.01).mark(A + 0.3))).toHaveLength(1);
    expect(notesOf(new TakeRig().sing(A, A + 0.29, 60, 0, 0.01).mark(A + 0.29))).toHaveLength(0);
  });

  it('starts at the first frame and ends at the last frame, not a frame length later', () => {
    const notes = notesOf(new TakeRig().sing(A + 1, A + 1.5, 60, 0, 0.01).mark(A + 1.5));
    expect(notes).toHaveLength(1);
    expect(notes[0].startSec).toBeCloseTo(A + 1, 9);
    expect(notes[0].endSec).toBeCloseTo(A + 1.49, 9);
  });

  it('keeps a stretch that moves less than 40 cents together and splits it over 40 cents, even on the same semitone', () => {
    const together = notesOf(new TakeRig().sing(A, A + 0.5, 60, 0).sing(A + 0.5, A + 1.1, 60, 39).mark(A + 1.1));
    expect(together).toHaveLength(1);
    const split = notesOf(new TakeRig().sing(A, A + 0.5, 60, 0).sing(A + 0.5, A + 1.1, 60, 41).mark(A + 1.1));
    expect(split.map((note) => note.midi)).toEqual([60, 60]);
    expect(split[1].startSec).toBeGreaterThan(split[0].endSec);
  });

  it('gives the semitone nearest to the median of the stretch', () => {
    expect(notesOf(new TakeRig().sing(A, A + 0.6, 60, 49).mark(A + 0.6))[0].midi).toBe(60);
    expect(notesOf(new TakeRig().sing(A, A + 0.6, 60, 51).mark(A + 0.6))[0].midi).toBe(61);
  });

  it('smooths the frames like the result of the take: one frame cracked by 60 cents inside a held note does not split it', () => {
    const notes = notesOf(new TakeRig().sing(A, A + 0.6, 60, 0).frame(A + 0.6, 60, 60).sing(A + 0.7, A + 1.3, 60, 0).mark(A + 1.3));
    expect(notes.map((note) => note.midi)).toEqual([60]);
  });

  it('takes the median, not the mean, of the stretch: 0.3 s at +20 cents then 0.9 s at +55 cents is 61', () => {
    const notes = notesOf(new TakeRig().sing(A, A + 0.3, 60, 20).sing(A + 0.3, A + 1.2, 60, 55).mark(A + 1.2));
    expect(notes.map((note) => note.midi)).toEqual([61]);
  });

  it('makes one note per stretch and a stretch ends at a break over 250 ms between frames', () => {
    const notes = notesOf(new TakeRig().sing(A, A + 0.6, 60, 0).sing(A + 0.9, A + 1.5, 60, 0).mark(A + 1.5));
    expect(notes).toHaveLength(2);
    expect(notes[1].startSec).toBeCloseTo(A + 0.9, 9);
  });

  it('follows a change of note: the stretches on 60 and 62 are two notes', () => {
    const notes = notesOf(new TakeRig().sing(A, A + 0.6, 60, 0).sing(A + 0.6, A + 1.5, 62, 0).mark(A + 1.5));
    expect(notes.map((note) => note.midi)).toEqual([60, 62]);
  });

  it('subtracts the key of the take so the notes are at the original key', () => {
    expect(notesOf(new TakeRig({ semitones: 3 }).sing(A, A + 0.6, 60, 0).mark(A + 0.6))[0].midi).toBe(60);
    expect(notesOf(new TakeRig({ semitones: -2 }).sing(A, A + 0.6, 60, 0).mark(A + 0.6))[0].midi).toBe(60);
  });

  it('drops a note outside MIDI 24 to 108 after the key is subtracted', () => {
    expect(notesOf(new TakeRig().sing(A, A + 0.6, 23, 0).mark(A + 0.6))).toHaveLength(0);
    expect(notesOf(new TakeRig().sing(A, A + 0.6, 109, 0).mark(A + 0.6))).toHaveLength(0);
    expect(notesOf(new TakeRig().sing(A, A + 0.6, 24, 0).mark(A + 0.6))[0].midi).toBe(24);
    expect(notesOf(new TakeRig().sing(A, A + 0.6, 108, 0).mark(A + 0.6))[0].midi).toBe(108);
    expect(notesOf(new TakeRig({ semitones: 5 }).sing(A, A + 0.6, 24, 0).mark(A + 0.6))[0].midi).toBe(24);
    expect(notesOf(new TakeRig({ semitones: 5 }).sing(A, A + 0.6, 23, 0).mark(A + 0.6))).toHaveLength(0);
  });

  it('ignores frames before A, from B on, unvoiced frames and frames without a source time', () => {
    const rig = new TakeRig().sing(A - 1, A, 60, 0).sing(A + 8.8, A + 9.5, 64, 0).sing(A + 10, A + 11, 67, 0).mark(A + 11);
    rig.samples.push({ ...rig.samples[0], timestampMs: 9_000, sourceTimeSec: null });
    const notes = notesOf(rig);
    expect(notes.map((note) => note.midi)).toEqual([64]);
    expect(notes[0].endSec).toBeLessThan(A + 10);
  });

  it('does not use the reference copy of the take, so a take can replace the reference it was sung against', () => {
    const notes = notesOf(new TakeRig({ reference: [{ timeSec: A, midi: 70 }] }).sing(A, A + 0.6, 60, 0).mark(A + 0.6));
    expect(notes.map((note) => note.midi)).toEqual([60]);
  });

  it('never overlaps: every note ends before the next starts', () => {
    const rig = new TakeRig().sing(A, A + 0.6, 60, 0).sing(A + 0.6, A + 1.5, 64, 0).sing(A + 1.5, A + 2.4, 67, 0).mark(A + 2.4);
    const notes = notesOf(rig);
    expect(notes.length).toBeGreaterThanOrEqual(3);
    notes.slice(1).forEach((note, index) => expect(notes[index].endSec).toBeLessThanOrEqual(note.startSec));
  });

  it('has no notes for a take without a section', () => {
    const input = youtube(new TakeRig().sing(A, A + 0.6, 60, 0).mark(A + 0.6));
    expect(guideNotesOfTake({ ...input, take: { ...input.take, section: null } })).toEqual([]);
  });
});

describe('guideOffer', () => {
  const take = (rig: TakeRig, source: 'file' | 'youtube' | null): ReviewTake => {
    const input = rig.take();
    return { ...input, take: { ...input.take, source } };
  };
  const offerOf = (input: ReviewTake) => guideOffer(input, reviewTake(input));
  const held = () => new TakeRig().sing(A, A + 1.5, 60, 0).mark(A + 1.5);

  it('offers the button for a YouTube section take that has a note', () => {
    expect(offerOf(take(held(), 'youtube'))).toBe('button');
  });

  it('offers nothing for a file song, a take without a source and a free or whole take', () => {
    expect(offerOf(take(held(), 'file'))).toBe('none');
    expect(offerOf(take(held(), null))).toBe('none');
    const input = take(held(), 'youtube');
    expect(offerOf({ ...input, take: { ...input.take, mode: 'whole' } })).toBe('none');
    expect(offerOf({ ...input, take: { ...input.take, section: null } })).toBe('none');
  });

  it('offers nothing when there is too little voice, even when it is one long note', () => {
    expect(offerOf(take(new TakeRig().sing(A, A + 0.9, 60, 0).mark(A + 0.9), 'youtube'))).toBe('none');
  });

  it('says there is no note when the voice never stayed for 0.3 s', () => {
    const rig = new TakeRig();
    for (let burst = 0; burst < 6; burst += 1) {
      rig.sing(A + burst * 0.5, A + burst * 0.5 + 0.2, 60, 0).mark(A + burst * 0.5 + 0.2);
    }
    expect(reviewTake(rig.take()).shortVoice).toBe(false);
    expect(offerOf(take(rig, 'youtube'))).toBe('no-notes');
  });

  it('says there is no note when every note falls outside MIDI 24 to 108', () => {
    expect(offerOf(take(new TakeRig().sing(A, A + 1.5, 109, 0).mark(A + 1.5), 'youtube'))).toBe('no-notes');
  });
});
