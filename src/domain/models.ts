export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; message: string };

export interface Segment {
  startSec: number;
  endSec: number;
  sourceDurationSec: number;
}

const invalid = <T>(message: string): ValidationResult<T> => ({ ok: false, message });

export function validateLoopCount(value: number): ValidationResult<number> {
  if (!Number.isInteger(value) || value < 1 || value > 20) {
    return invalid('반복 횟수는 1회에서 20회 사이여야 합니다.');
  }

  return { ok: true, value };
}

export function validateRestSeconds(value: number): ValidationResult<number> {
  if (value < 0 || value > 10 || Math.round(value * 2) !== value * 2) {
    return invalid('휴식 시간은 0초에서 10초 사이의 0.5초 단위여야 합니다.');
  }

  return { ok: true, value };
}

export function validateSegment(value: Segment): ValidationResult<Segment> {
  if (value.startSec < 0 || value.endSec > value.sourceDurationSec) {
    return invalid('구간은 원곡 길이 안에서 선택해야 합니다.');
  }

  if (value.endSec - value.startSec < 0.5) {
    return invalid('연습 구간은 0.5초 이상이어야 합니다.');
  }

  return { ok: true, value };
}

export function validateSemitoneShift(value: number): ValidationResult<number> {
  if (!Number.isInteger(value) || value < -12 || value > 12) {
    return invalid('키 조절은 −12에서 +12반음 사이여야 합니다.');
  }

  return { ok: true, value };
}

export function validateTempoRate(value: number): ValidationResult<number> {
  // Number.isFinite rejects NaN and ±Infinity, which would slip through
  // plain range comparisons.
  if (!Number.isFinite(value) || value < 0.5 || value > 1) {
    return invalid('재생 속도는 50%에서 100% 사이여야 합니다.');
  }

  return { ok: true, value };
}
