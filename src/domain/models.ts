import type { UiFeedbackMessageKey } from '../i18n/catalog';

// A failure the student can cause through a free-form control also names its
// feedback key, so the app shows it in the current locale (Failure visibility 1).
export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; message: string; key?: UiFeedbackMessageKey };

export interface Segment {
  startSec: number;
  endSec: number;
  sourceDurationSec: number;
}

const invalid = <T>(message: string, key?: UiFeedbackMessageKey): ValidationResult<T> => (key ? { ok: false, message, key } : { ok: false, message });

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
    return invalid('구간은 원곡 길이 안에서 선택해야 합니다.', 'segment-outside-source');
  }

  if (!isRangeLongEnough(value.startSec, value.endSec)) {
    return invalid('연습 구간은 0.5초 이상이어야 합니다.', 'segment-too-short');
  }

  return { ok: true, value };
}

/**
 * Whether a range is at least 0.5 s long, compared at millisecond precision so
 * that tenths which do not subtract exactly in binary (0.2 to 0.7) still count
 * as half a second (Practice range fine-tune 2).
 */
export function isRangeLongEnough(startSec: number, endSec: number): boolean {
  return Math.round((endSec - startSec) * 1000) >= 500;
}

export type SegmentEdge = 'start' | 'end';

/** The range Practice shows and moves: the saved range, or the whole source when none is saved. */
export function practiceRange(segment: Segment | null, sourceDurationSec: number): Segment {
  return segment ?? { startSec: 0, endSec: sourceDurationSec, sourceDurationSec };
}

/**
 * Moves one edge 0.1 s from its shown value (the stored value rounded to the
 * nearest tenth), in whole tenths so repeated moves stay exact. The start
 * stops at 0 and the end at the source duration, which need not be a whole
 * tenth. Null when the edge is already at that limit or the range would get
 * shorter than 0.5 s (Practice range fine-tune 2).
 */
export function moveSegmentEdge(range: Segment, edge: SegmentEdge, direction: -1 | 1): Segment | null {
  const shownTenths = Math.round((edge === 'start' ? range.startSec : range.endSec) * 10);
  const targetSec = (shownTenths + direction) / 10;
  const moved: Segment = edge === 'start'
    ? { ...range, startSec: Math.max(0, targetSec) }
    : { ...range, endSec: Math.min(range.sourceDurationSec, targetSec) };
  if (moved.startSec === range.startSec && moved.endSec === range.endSec) {
    return null;
  }
  return validateSegment(moved).ok ? moved : null;
}

/** The range to store: a range covering the whole source is stored as no range. */
export function segmentForStorage(range: Segment): Segment | null {
  return range.startSec === 0 && range.endSec === range.sourceDurationSec ? null : range;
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
