import {
  olderComparable,
  reviewTake,
  sungInRange,
  takeOrdinal,
  type CurvePoint,
  type OffSpot,
  type ReferenceNote,
  type ReviewTake
} from './take-review';

// redesign-2026-11.md §6 "R3-3 구현 기준": what changed between this take (now) and an earlier one (then).
export const SAME_SPOT_OVERLAP_SEC = 0.3;
export const SUNG_SHARE = 0.6;
export const ZONE_CENTS = 50;
export const MAX_CHANGE_LINES = 3;
// Absorbs float error in sums of fractional seconds.
const EPSILON = 1e-9;

interface SpotLine {
  startSec: number;
  targetMidi: number;
  step: OffSpot['step'];
  direction: OffSpot['direction'];
}

/** A line under the graph; the spot words come from the earlier take for a fixed spot and from this take for a spot that stays. */
export type ChangeLine =
  | ({ kind: 'spot-fixed'; mark: '✓' } & SpotLine)
  | { kind: 'long-notes'; mark: '✓' | '▲'; from: number; to: number }
  | ({ kind: 'spot-still'; mark: '▲' } & SpotLine);

/** How many seconds two spots share on the song's time axis; a spot spans its first to its last frame, gaps inside included. */
export function overlapSec(left: OffSpot, right: OffSpot): number {
  const start = Math.max(left.startSec, right.startSec);
  const end = Math.min(left.endSec, right.endSec);
  return Math.max(0, end - start);
}

function spotLine(spot: OffSpot): SpotLine {
  return { startSec: spot.startSec, targetMidi: spot.targetMidi, step: spot.step, direction: spot.direction };
}

/**
 * Up to three lines, in this order: fixed spots (time order), a long-note gain, spots that stay (time order), a
 * long-note loss. A spot of the earlier take is fixed when no spot of this take shares 0.3 s with it and this take
 * was sung over at least 60 % of it within 50 cents of the target; spots need a reference on both takes.
 */
export function changeLines(now: ReviewTake, then: ReviewTake): ChangeLine[] {
  const nowReview = reviewTake(now);
  const thenReview = reviewTake(then);
  const fixed: ChangeLine[] = [];
  const still: ChangeLine[] = [];
  if (nowReview.hasReference && thenReview.hasReference) {
    for (const spot of thenReview.allSpots) {
      const shared = nowReview.allSpots.some((other) => overlapSec(spot, other) + EPSILON >= SAME_SPOT_OVERLAP_SEC);
      if (shared) {
        continue;
      }
      const sung = sungInRange(now, spot.startSec, spot.endSec);
      if (sung.medianCents !== null && sung.coveredSec + EPSILON >= SUNG_SHARE * (spot.endSec - spot.startSec) && Math.abs(sung.medianCents) <= ZONE_CENTS + EPSILON) {
        fixed.push({ kind: 'spot-fixed', mark: '✓', ...spotLine(spot) });
      }
    }
    for (const spot of nowReview.allSpots) {
      if (thenReview.allSpots.some((other) => overlapSec(spot, other) + EPSILON >= SAME_SPOT_OVERLAP_SEC)) {
        still.push({ kind: 'spot-still', mark: '▲', ...spotLine(spot) });
      }
    }
  }
  const nowSteady = nowReview.longNotes?.steady ?? 0;
  const thenSteady = thenReview.longNotes?.steady ?? 0;
  const gain: ChangeLine[] = nowSteady > thenSteady ? [{ kind: 'long-notes', mark: '✓', from: thenSteady, to: nowSteady }] : [];
  const loss: ChangeLine[] = nowSteady < thenSteady ? [{ kind: 'long-notes', mark: '▲', from: thenSteady, to: nowSteady }] : [];
  return [...fixed, ...gain, ...still, ...loss].slice(0, MAX_CHANGE_LINES);
}

/** One of the two cards, and a row of the list to choose the earlier take from. */
export interface CompareCard {
  takeId: string;
  createdAt: number;
  ordinal: number;
  /** Null when the take has no reference ("기준선 없음"). */
  spots: number | null;
}

export function compareCard(take: ReviewTake, all: readonly ReviewTake[]): CompareCard {
  const review = reviewTake(take);
  return { takeId: take.id, createdAt: take.createdAt, ordinal: takeOrdinal(take, all), spots: review.hasReference ? review.spotCount : null };
}

/** The earlier takes to choose from, newest first, at most 20. */
export function thenChoices(now: ReviewTake, all: readonly ReviewTake[]): CompareCard[] {
  return olderComparable(now, all, 20).map((take) => compareCard(take, all));
}

export interface CompareGraph {
  /** The reference of this take with its key, clipped to the section. */
  referenceNotes: ReferenceNote[];
  nowCurve: CurvePoint[][];
  thenCurve: CurvePoint[][];
}

export function compareGraph(now: ReviewTake, then: ReviewTake): CompareGraph {
  const nowReview = reviewTake(now);
  return { referenceNotes: nowReview.referenceNotes, nowCurve: nowReview.curve, thenCurve: reviewTake(then).curve };
}
