import { isRangeLongEnough, practiceRange, segmentForStorage, validateSegment, type Segment, type SegmentEdge } from './models';

/** A named range saved with a song (redesign-2026-11.md §5-5, R1-3 저장된 구간). */
export type SavedSection = { id: string; name: string; startSec: number; endSec: number; memo: string };

export const MAX_SAVED_SECTIONS = 20;
export const MAX_SECTION_NAME_LENGTH = 30;
export const MAX_SECTION_MEMO_LENGTH = 60;

const MIN_RANGE_MS = 500;

/** Length in Unicode code points, the unit section names and memos are counted in. */
export function codePointLength(text: string): number {
  return Array.from(text).length;
}

/** The first `max` code points of `text`, never splitting a surrogate pair. */
export function truncateCodePoints(text: string, max: number): string {
  return Array.from(text).slice(0, max).join('');
}

/**
 * The sections of a stored song as the app uses them: malformed entries and
 * entries repeating the id of an earlier kept entry are dropped, an end past
 * the source is clamped to it and the range rules are then checked, names and
 * memos are trimmed and cut to their length, an empty name is dropped, and
 * only the first 20 are kept.
 */
export function normalizeSavedSections(raw: unknown, sourceDurationSec: number): SavedSection[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const sections: SavedSection[] = [];
  const seenIds = new Set<string>();
  for (const entry of raw) {
    if (sections.length === MAX_SAVED_SECTIONS) {
      break;
    }
    const section = readSection(entry, sourceDurationSec);
    if (section && !seenIds.has(section.id)) {
      seenIds.add(section.id);
      sections.push(section);
    }
  }
  return sections;
}

function readSection(entry: unknown, sourceDurationSec: number): SavedSection | null {
  if (typeof entry !== 'object' || entry === null) {
    return null;
  }
  const { id, name, startSec, endSec, memo } = entry as Record<string, unknown>;
  if (
    typeof id !== 'string' || id === '' || typeof name !== 'string' || typeof memo !== 'string'
    || typeof startSec !== 'number' || !Number.isFinite(startSec)
    || typeof endSec !== 'number' || !Number.isFinite(endSec)
  ) {
    return null;
  }
  const clampedEndSec = Math.min(endSec, sourceDurationSec);
  if (!validateSegment({ startSec, endSec: clampedEndSec, sourceDurationSec }).ok) {
    return null;
  }
  const trimmedName = truncateCodePoints(name.trim(), MAX_SECTION_NAME_LENGTH);
  if (trimmedName === '') {
    return null;
  }
  return { id, name: trimmedName, startSec, endSec: clampedEndSec, memo: truncateCodePoints(memo.trim(), MAX_SECTION_MEMO_LENGTH) };
}

const toMs = (seconds: number): number => Math.round(seconds * 1000);

/**
 * The first saved section whose start and end equal the current range at
 * millisecond precision; no stored range compares as 0 to the source duration.
 */
export function findMatchingSection(
  sections: readonly SavedSection[],
  segment: Segment | null,
  sourceDurationSec: number
): SavedSection | null {
  const current = practiceRange(segment, sourceDurationSec);
  return sections.find((section) => toMs(section.startSec) === toMs(current.startSec) && toMs(section.endSec) === toMs(current.endSec)) ?? null;
}

/** The smallest n ≥ 1 whose default name `nameFor(n)` no saved section uses yet. */
export function nextSectionNumber(sections: readonly SavedSection[], nameFor: (n: number) => string): number {
  const names = new Set(sections.map((section) => section.name));
  let n = 1;
  while (names.has(nameFor(n))) {
    n += 1;
  }
  return n;
}

/**
 * Rounds to 0.1 s through whole milliseconds, so a half tenth that float
 * arithmetic left a hair short still rounds up: 324 × 0.1 + 0.05 is
 * 32.449999999999996, which is 32 450 ms and rounds to 32.5, where rounding
 * its tenths directly gives 32.4.
 */
function roundToTenth(positionSec: number): number {
  return Math.round(toMs(positionSec) / 100) / 10;
}

/**
 * The A/B tap rules on the 0.1 s-rounded play position t. A: the start moves to
 * t when at least 0.5 s remains to the end; else to t with the end at the song
 * end when 0.5 s remains to it; else nothing changes. B: the end moves to
 * min(t, song end) when that leaves at least 0.5 s after the start. A range
 * equal to the whole song comes back as null (stored as no range).
 */
export function tapRangeEdge(
  segment: Segment,
  edge: SegmentEdge,
  positionSec: number
): { ok: true; segment: Segment | null } | { ok: false; reason: 'too-short' } {
  const t = roundToTenth(positionSec);
  const { startSec, endSec, sourceDurationSec } = segment;
  let tapped: Segment | null = null;
  if (edge === 'start') {
    if (isRangeLongEnough(t, endSec)) {
      tapped = { ...segment, startSec: t };
    } else if (isRangeLongEnough(t, sourceDurationSec)) {
      tapped = { ...segment, startSec: t, endSec: sourceDurationSec };
    }
  } else {
    // The end is capped at the song end (at millisecond precision) before the length check, so the result keeps the range rules.
    const cappedEndSec = toMs(t) >= toMs(sourceDurationSec) ? sourceDurationSec : t;
    if (isRangeLongEnough(startSec, cappedEndSec)) {
      tapped = { ...segment, endSec: cappedEndSec };
    }
  }
  return tapped ? { ok: true, segment: segmentForStorage(tapped) } : { ok: false, reason: 'too-short' };
}

/**
 * How far an edge may move: the start from 0 to 0.5 s before the end, the end
 * from 0.5 s after the start to the exact song end. The 0.5 s limits are whole
 * milliseconds so they do not carry binary subtraction error.
 */
function edgeLimits(segment: Segment, edge: SegmentEdge): { minSec: number; maxSec: number } {
  return edge === 'start'
    ? { minSec: 0, maxSec: (toMs(segment.endSec) - MIN_RANGE_MS) / 1000 }
    : { minSec: (toMs(segment.startSec) + MIN_RANGE_MS) / 1000, maxSec: segment.sourceDurationSec };
}

function withEdge(segment: Segment, edge: SegmentEdge, valueSec: number): Segment {
  return edge === 'start' ? { ...segment, startSec: valueSec } : { ...segment, endSec: valueSec };
}

/** The range while a handle is dragged: the edge follows the pointer within its limits, unrounded. */
export function dragRangeEdge(segment: Segment, edge: SegmentEdge, positionSec: number): Segment {
  const { minSec, maxSec } = edgeLimits(segment, edge);
  return withEdge(segment, edge, Math.min(maxSec, Math.max(minSec, positionSec)));
}

/**
 * The range saved when a handle is released: the position rounded to 0.1 s,
 * or the limit when the rounded value reaches or passes it (compared at
 * millisecond precision). A range equal to the whole song comes back as null.
 */
export function commitRangeEdge(segment: Segment, edge: SegmentEdge, positionSec: number): Segment | null {
  const { minSec, maxSec } = edgeLimits(segment, edge);
  const rounded = roundToTenth(positionSec);
  const valueSec = toMs(rounded) <= toMs(minSec) ? minSec : toMs(rounded) >= toMs(maxSec) ? maxSec : rounded;
  return segmentForStorage(withEdge(segment, edge, valueSec));
}

/** The handle nearer to a press that falls in both hit areas, compared in whole milliseconds; the start on a tie. */
export function pickNearerHandle(segment: Segment, positionSec: number): SegmentEdge {
  const toStart = Math.abs(toMs(positionSec) - toMs(segment.startSec));
  const toEnd = Math.abs(toMs(positionSec) - toMs(segment.endSec));
  return toStart <= toEnd ? 'start' : 'end';
}
