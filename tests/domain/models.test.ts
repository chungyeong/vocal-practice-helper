import {
  validateLoopCount,
  validateRestSeconds,
  validateSegment,
  validateSemitoneShift
} from '../../src/domain/models';
import * as models from '../../src/domain/models';
import type { ValidationResult } from '../../src/domain/models';

describe('practice-setting validation', () => {
  it('accepts total loop counts from one through twenty', () => {
    expect(validateLoopCount(1)).toEqual({ ok: true, value: 1 });
    expect(validateLoopCount(20)).toEqual({ ok: true, value: 20 });
  });

  it('rejects loop counts outside the total-play range', () => {
    expect(validateLoopCount(0)).toEqual({
      ok: false,
      message: '반복 횟수는 1회에서 20회 사이여야 합니다.'
    });
    expect(validateLoopCount(21).ok).toBe(false);
  });

  it('accepts rest durations from zero through ten seconds in half-second steps', () => {
    expect(validateRestSeconds(0)).toEqual({ ok: true, value: 0 });
    expect(validateRestSeconds(2.5)).toEqual({ ok: true, value: 2.5 });
    expect(validateRestSeconds(10)).toEqual({ ok: true, value: 10 });
  });

  it('rejects rest durations outside the allowed half-second grid', () => {
    expect(validateRestSeconds(2.25).ok).toBe(false);
    expect(validateRestSeconds(10.5).ok).toBe(false);
  });

  it('requires a segment to have at least half a second and a later end point', () => {
    expect(validateSegment({ startSec: 20, endSec: 20.5, sourceDurationSec: 120 })).toEqual({
      ok: true,
      value: { startSec: 20, endSec: 20.5, sourceDurationSec: 120 }
    });
    expect(validateSegment({ startSec: 20, endSec: 20, sourceDurationSec: 120 }).ok).toBe(false);
    expect(validateSegment({ startSec: 20, endSec: 19, sourceDurationSec: 120 }).ok).toBe(false);
  });

  it('accepts only the supported semitone range', () => {
    expect(validateSemitoneShift(-12)).toEqual({ ok: true, value: -12 });
    expect(validateSemitoneShift(12)).toEqual({ ok: true, value: 12 });
    expect(validateSemitoneShift(-13).ok).toBe(false);
    expect(validateSemitoneShift(12.5).ok).toBe(false);
  });
});

describe('slow-practice tempo-rate validation', () => {
  // Accessed through the module namespace so the suite reports each contract
  // as a failing assertion instead of crashing on a missing named export.
  const validateTempoRate = (models as unknown as {
    validateTempoRate?: (value: number) => ValidationResult<number>;
  }).validateTempoRate;

  it('accepts the 0.5 and 1.0 boundaries and rates between them', () => {
    expect(typeof validateTempoRate).toBe('function');
    if (!validateTempoRate) {
      return;
    }

    expect(validateTempoRate(0.5)).toEqual({ ok: true, value: 0.5 });
    expect(validateTempoRate(0.75)).toEqual({ ok: true, value: 0.75 });
    expect(validateTempoRate(1)).toEqual({ ok: true, value: 1 });
  });

  it('rejects tempo rates outside the 50-100% range', () => {
    expect(typeof validateTempoRate).toBe('function');
    if (!validateTempoRate) {
      return;
    }

    expect(validateTempoRate(0.45).ok).toBe(false);
    expect(validateTempoRate(0).ok).toBe(false);
    expect(validateTempoRate(-0.75).ok).toBe(false);
    expect(validateTempoRate(1.05).ok).toBe(false);
    expect(validateTempoRate(2).ok).toBe(false);
  });

  it('rejects non-numeric tempo rates', () => {
    expect(typeof validateTempoRate).toBe('function');
    if (!validateTempoRate) {
      return;
    }

    expect(validateTempoRate(Number.NaN).ok).toBe(false);
    expect(validateTempoRate(Number.POSITIVE_INFINITY).ok).toBe(false);
    expect(validateTempoRate(Number.NEGATIVE_INFINITY).ok).toBe(false);
  });
});

describe('practice range length at millisecond precision (Practice range fine-tune 2)', () => {
  it('accepts ranges of exactly half a second whose tenths do not subtract exactly in binary', () => {
    expect(models.isRangeLongEnough(0.2, 0.7)).toBe(true);
    expect(models.isRangeLongEnough(1.8, 2.3)).toBe(true);
    expect(validateSegment({ startSec: 0.2, endSec: 0.7, sourceDurationSec: 10 }).ok).toBe(true);
    expect(validateSegment({ startSec: 1.8, endSec: 2.3, sourceDurationSec: 10 }).ok).toBe(true);
  });

  it('rejects a range a hundredth shorter than half a second', () => {
    expect(models.isRangeLongEnough(0.2, 0.69)).toBe(false);
    expect(validateSegment({ startSec: 0.2, endSec: 0.69, sourceDurationSec: 10 })).toMatchObject({ ok: false, key: 'segment-too-short' });
  });
});

describe('moving a practice range edge by 0.1 s (Practice range fine-tune 2)', () => {
  const range = (startSec: number, endSec: number, sourceDurationSec = 30) => ({ startSec, endSec, sourceDurationSec });

  it('moves either edge by one tenth in either direction', () => {
    expect(models.moveSegmentEdge(range(10, 20), 'start', -1)).toEqual(range(9.9, 20));
    expect(models.moveSegmentEdge(range(10, 20), 'start', 1)).toEqual(range(10.1, 20));
    expect(models.moveSegmentEdge(range(10, 20), 'end', -1)).toEqual(range(10, 19.9));
    expect(models.moveSegmentEdge(range(10, 20), 'end', 1)).toEqual(range(10, 20.1));
  });

  it('reaches exactly 11.0 after ten moves of +0.1 from 10.0', () => {
    let moved = range(10, 20);
    for (let step = 0; step < 10; step += 1) {
      const next = models.moveSegmentEdge(moved, 'start', 1);
      expect(next).not.toBeNull();
      moved = next ?? moved;
    }
    expect(moved.startSec).toBe(11);
  });

  it('moves from the shown value, the stored value rounded to the nearest tenth', () => {
    expect(models.moveSegmentEdge(range(12.345, 20), 'start', -1)?.startSec).toBe(12.2);
    expect(models.moveSegmentEdge(range(12.345, 20), 'start', 1)?.startSec).toBe(12.4);
    expect(models.moveSegmentEdge(range(10, 12.36), 'end', 1)?.endSec).toBe(12.5);
  });

  it('refuses a start before 0 and an end after the source duration', () => {
    expect(models.moveSegmentEdge(range(0, 20), 'start', -1)).toBeNull();
    expect(models.moveSegmentEdge(range(10, 30), 'end', 1)).toBeNull();
    expect(models.moveSegmentEdge(range(0.1, 20), 'start', -1)).toEqual(range(0, 20));
  });

  it('lets the end reach a source duration that is not a whole tenth, and no further', () => {
    const offGrid = range(5, 12.3, 12.34);
    expect(models.moveSegmentEdge(offGrid, 'end', 1)).toEqual(range(5, 12.34, 12.34));
    expect(models.moveSegmentEdge(range(5, 12.34, 12.34), 'end', 1)).toBeNull();
    expect(models.moveSegmentEdge(range(5, 12.34, 12.34), 'end', -1)?.endSec).toBe(12.2);
  });

  it('refuses a move in either direction that would leave less than half a second', () => {
    expect(models.moveSegmentEdge(range(10, 10.5), 'start', 1)).toBeNull();
    expect(models.moveSegmentEdge(range(10, 10.5), 'end', -1)).toBeNull();
    expect(models.moveSegmentEdge(range(10, 10.5), 'start', -1)).toEqual(range(9.9, 10.5));
    expect(models.moveSegmentEdge(range(0.2, 0.8), 'end', -1)).toEqual(range(0.2, 0.7));
  });
});

describe('the whole source as a practice range (Practice range fine-tune 1, 2)', () => {
  it('starts a song without a saved range from the whole source', () => {
    expect(models.practiceRange(null, 42.5)).toEqual({ startSec: 0, endSec: 42.5, sourceDurationSec: 42.5 });
    expect(models.practiceRange({ startSec: 3, endSec: 9, sourceDurationSec: 42.5 }, 42.5)).toEqual({ startSec: 3, endSec: 9, sourceDurationSec: 42.5 });
  });

  it('stores a range equal to the whole source as no range and keeps any other range', () => {
    expect(models.segmentForStorage({ startSec: 0, endSec: 42.5, sourceDurationSec: 42.5 })).toBeNull();
    expect(models.segmentForStorage({ startSec: 0.1, endSec: 42.5, sourceDurationSec: 42.5 })).toEqual({ startSec: 0.1, endSec: 42.5, sourceDurationSec: 42.5 });
    expect(models.segmentForStorage({ startSec: 0, endSec: 42.4, sourceDurationSec: 42.5 })).toEqual({ startSec: 0, endSec: 42.4, sourceDurationSec: 42.5 });
  });
});
