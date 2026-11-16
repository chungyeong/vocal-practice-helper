import { relativeDayLabel, type RelativeDayLabel } from '../domain/library';
import type { HistoryRecord } from '../storage/local-store';
import { reviewTake, sectionNameFor } from './take-review';

// redesign-2026-11.md §6 R3-3 "기록 탭": the rows of the history, grouped by the day on the device's calendar.
export const HISTORY_PAGE = 100;

/** What the first line of a row names. */
export type HistoryFirst = { kind: 'song'; name: string } | { kind: 'warmup' } | { kind: 'free' } | { kind: 'deleted' };

export interface HistoryRow {
  id: string;
  templateId: string | null;
  first: HistoryFirst;
  mode: 'section' | 'whole' | 'free';
  createdAt: number;
  durationMs: number;
  semitones: number;
  /** The section a section take was sung on, with the name of the saved section that has its range. */
  section: { startSec: number; endSec: number; name: string | null } | null;
}

/** The last part of the second line of a section take. */
export type HistorySummary = { kind: 'spots'; count: number } | { kind: 'no-reference' } | { kind: 'short-voice' };

export interface HistoryGroup {
  /** The local calendar day, `YYYY-MM-DD`. */
  dayKey: string;
  label: RelativeDayLabel;
  rows: HistoryRow[];
}

function firstOf(record: HistoryRecord): HistoryFirst {
  if (record.templateId === null) {
    return { kind: 'free' };
  }
  if (record.template === null) {
    return { kind: 'deleted' };
  }
  return record.template.kind === 'warmup' ? { kind: 'warmup' } : { kind: 'song', name: record.template.name };
}

export function historyRowOf(record: HistoryRecord): HistoryRow {
  const { take } = record;
  const section = take.mode === 'section' ? take.section : null;
  return {
    id: record.id,
    templateId: record.templateId,
    first: firstOf(record),
    mode: take.mode === 'section' && section !== null ? 'section' : take.mode === 'whole' ? 'whole' : 'free',
    createdAt: record.createdAt,
    durationMs: record.durationMs,
    semitones: take.semitones,
    section: section ? { startSec: section.startSec, endSec: section.endSec, name: sectionNameFor(record.template?.sections ?? [], section) } : null
  };
}

/** Too little voice comes first, then no reference, else the number of spots. Reads the stored samples. */
export function historySummaryOf(record: HistoryRecord): HistorySummary {
  const review = reviewTake({ id: record.id, createdAt: record.createdAt, templateId: record.templateId, take: record.take, pitchSamples: record.pitchSamples });
  if (review.shortVoice) {
    return { kind: 'short-voice' };
  }
  return review.hasReference ? { kind: 'spots', count: review.spotCount } : { kind: 'no-reference' };
}

function dayKeyOf(at: number): string {
  const date = new Date(at);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** Groups the rows (newest first) by local calendar day; the label is the day relative to `now`. */
export function groupByDay(rows: readonly HistoryRow[], now: number): HistoryGroup[] {
  const groups: HistoryGroup[] = [];
  for (const row of rows) {
    const dayKey = dayKeyOf(row.createdAt);
    const last = groups.at(-1);
    if (last && last.dayKey === dayKey) {
      last.rows.push(row);
    } else {
      groups.push({ dayKey, label: relativeDayLabel(row.createdAt, now), rows: [row] });
    }
  }
  return groups;
}

/** The rows shown when `pages` pages of 100 are open, and whether more remain. */
export function visibleRows<T>(rows: readonly T[], pages: number): { shown: T[]; hasMore: boolean } {
  const count = Math.max(1, pages) * HISTORY_PAGE;
  return { shown: rows.slice(0, count), hasMore: rows.length > count };
}

/** The clock time of a row, `HH:mm`, on the device's time zone. */
export function clockTime(at: number): string {
  const date = new Date(at);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}
