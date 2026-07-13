import {
  validateLoopCount,
  validateRestSeconds,
  validateSegment,
  validateSemitoneShift
} from '../../src/domain/models';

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
