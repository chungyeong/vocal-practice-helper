import type { PracticeTemplate } from '../storage/local-store';
import { truncateCodePoints } from './sections';

/** The longest song name in code points (redesign §4 R1-4 곡 추가, 이름 바꾸기). */
export const MAX_SONG_NAME_LENGTH = 80;

export type RelativeDayLabel =
  | { kind: 'today' | 'yesterday' | 'never' }
  | { kind: 'days'; n: number }
  | { kind: 'date'; year: number; month: number; day: number };

const DAY_MS = 86_400_000;

/**
 * Templates in recent practice order (redesign §4 R1-4 최근 연습 시각): by the
 * recent practice time, or the creation time when never practised, newest
 * first; equal times by name.
 */
export function recentOrder(templates: readonly PracticeTemplate[]): PracticeTemplate[] {
  return [...templates].sort((left, right) =>
    recentTime(right) - recentTime(left) || left.name.localeCompare(right.name)
  );
}

/** Whether the player last could not play the video of a template: a YouTube song with the unplayable mark. */
export function isUnplayableTemplate(template: PracticeTemplate): boolean {
  const source = template.source;
  return source.kind === 'youtube' && (source.unplayable === 'removed' || source.unplayable === 'blocked');
}

/**
 * The first `n` songs in recent practice order, without warm-ups and without the songs the player cannot play (redesign
 * §7 R2-1, unplayable songs): the next songs fill in.
 */
export function recentSongs(templates: readonly PracticeTemplate[], n: number): PracticeTemplate[] {
  return recentOrder(templates.filter((template) => template.type === 'song' && !isUnplayableTemplate(template))).slice(0, Math.max(0, n));
}

// An extension is 1–5 ASCII letters or digits after the last dot; "Mr. Brightside" has none.
const FILE_EXTENSION = /\.[A-Za-z0-9]{1,5}$/;

/**
 * The name of a song added from a file (redesign §4 R1-4 곡 추가): the file
 * name without its extension (a leading dot starts the name, not an
 * extension), trimmed, cut to 80 code points; `fallback` when nothing is left.
 */
export function songNameFromFileName(fileName: string, fallback: string): string {
  const trimmed = fileName.trimEnd();
  const extension = FILE_EXTENSION.exec(trimmed);
  const base = extension && extension.index > 0 ? trimmed.slice(0, extension.index) : trimmed;
  const name = truncateCodePoints(base.trim(), MAX_SONG_NAME_LENGTH);
  return name === '' ? fallback : name;
}

/**
 * How long ago `at` was, in calendar days of the device time zone (redesign §4
 * R1-4 내 곡): today, yesterday, 2–6 days, or the date (month 1–12) from 7 days
 * on. A future time reads as today; no time reads as never.
 */
export function relativeDayLabel(at: number | undefined, now: number): RelativeDayLabel {
  if (at === undefined) {
    return { kind: 'never' };
  }
  const then = new Date(at);
  const days = (localDayStart(new Date(now)) - localDayStart(then)) / DAY_MS;
  if (days <= 0) {
    return { kind: 'today' };
  }
  if (days === 1) {
    return { kind: 'yesterday' };
  }
  if (days < 7) {
    return { kind: 'days', n: days };
  }
  return { kind: 'date', year: then.getFullYear(), month: then.getMonth() + 1, day: then.getDate() };
}

function recentTime(template: PracticeTemplate): number {
  return template.lastPracticedAt ?? template.createdAt;
}

// The local calendar date as a UTC midnight, so the difference of two dates
// is a whole number of days even across a daylight-saving change.
function localDayStart(date: Date): number {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
}
