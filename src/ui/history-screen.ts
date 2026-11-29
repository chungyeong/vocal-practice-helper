import { historyCopy, keyLabel, libraryCopy, rangeTestCopy, type AppLocale } from '../i18n/catalog';
import { clockTime, groupByDay, type HistoryFirst, type HistoryRow, type HistorySummary } from '../practice/history-list';
import { formatReviewTime } from '../practice/take-review';
import type { RangeTest } from '../practice/range-test';
import { dayLabel, takeDuration } from './my-songs-screen';
import { formatNoteName, type NoteNotation } from './note-notation';
import { escapeAttribute, escapeHtml } from './practice-screen';
import { emptyStateMarkup } from './empty-state';
import { rangeDateLabel } from './range-test-screen';

// redesign-2026-11.md §6 R3-3 "기록 탭" (S8): every saved take, grouped by the day on the device's calendar.

/** A shown row with what its second line says; a take that is no section take has no summary. */
export interface HistoryEntry {
  row: HistoryRow;
  summary: HistorySummary | null;
}

/** The latest measured ranges shown above the takes (redesign §6 R3-4). */
const RANGE_ROWS = 5;

export interface HistoryScreenState {
  locale: AppLocale;
  now: number;
  notation: NoteNotation;
  /** The measured ranges, newest first; shown whether or not the takes are read or there are any. */
  ranges: readonly RangeTest[];
  /** The list is being read, could not be read, or is read. */
  load: 'loading' | 'failed' | 'ready';
  /** All the takes stored, shown or not. */
  total: number;
  shown: readonly HistoryEntry[];
  hasMore: boolean;
}

function firstLine(first: HistoryFirst, locale: AppLocale): string {
  const copy = historyCopy(locale);
  switch (first.kind) {
    case 'song':
      return first.name;
    case 'warmup':
      return copy.warmup;
    case 'free':
      return copy.free;
    case 'deleted':
      return copy.deletedSong;
  }
}

function summaryText(summary: HistorySummary, locale: AppLocale): string {
  const copy = historyCopy(locale);
  switch (summary.kind) {
    case 'spots':
      return copy.spots(summary.count);
    case 'no-reference':
      return copy.noReference;
    case 'short-voice':
      return copy.shortVoice;
  }
}

function secondLine(entry: HistoryEntry, locale: AppLocale): string {
  const copy = historyCopy(locale);
  const { row } = entry;
  if (row.mode === 'whole') {
    return copy.wholeLine(takeDuration(row.durationMs));
  }
  if (row.section === null) {
    return copy.freeLine(takeDuration(row.durationMs));
  }
  const section = row.section.name ?? `${formatReviewTime(row.section.startSec)}–${formatReviewTime(row.section.endSec)}`;
  const summary = entry.summary ? summaryText(entry.summary, locale) : '';
  return copy.sectionLine(section, keyLabel(locale, row.semitones), summary);
}

function rowMarkup(entry: HistoryEntry, locale: AppLocale): string {
  const copy = historyCopy(locale);
  const first = firstLine(entry.row.first, locale);
  const second = secondLine(entry, locale);
  const time = clockTime(entry.row.createdAt);
  const userCopy = entry.row.first.kind === 'song' ? ' data-user-copy' : '';
  return `<li><button class="history-row" type="button" data-action="open-take" data-history-row data-recording-id="${escapeAttribute(entry.row.id)}" aria-label="${escapeAttribute(copy.rowLabel(first, second, time))}">`
    + `<span class="history-row-text"><span class="history-first"${userCopy}>${escapeHtml(first)}</span><span class="history-second">${escapeHtml(second)}</span></span>`
    + `<span class="history-time">${escapeHtml(time)}</span></button></li>`;
}

/** The "음역" group: the latest five ranges, or that none was found, and the button that measures. */
function rangeGroupMarkup(state: HistoryScreenState): string {
  const copy = rangeTestCopy(state.locale);
  const name = (midi: number) => formatNoteName(midi, { locale: state.locale, notation: state.notation });
  const rows = state.ranges.slice(0, RANGE_ROWS).map((test) => {
    const range = copy.range(name(test.comfortLow), name(test.comfortHigh));
    const date = rangeDateLabel(test.measuredAt, state.now, state.locale);
    const line = copy.historyLine(date, range, test.strainHigh === null ? null : name(test.strainHigh));
    // Redesign §12-6: the same words in another shape. The one-line wording is "date · range" with the effort note after
    // the range in every language, so the range becomes the main line and the date and what follows the range the line under it.
    const supporting = `${date}${line.slice(line.indexOf(range) + range.length)}`;
    return `<li class="history-range-row" data-history-range><span class="history-range-main" data-history-range-main>${escapeHtml(range)}</span><span class="history-range-sub" data-history-range-sub>${escapeHtml(supporting)}</span></li>`;
  }).join('');
  const body = state.ranges.length === 0
    ? emptyStateMarkup('data-history-range-empty', 'history', [copy.historyEmpty])
    : `<ul class="history-range-list">${rows}</ul>`;
  const action = state.ranges.length === 0 ? copy.find : copy.again;
  return `<section class="history-ranges" data-history-ranges aria-labelledby="history-range-title"><h2 class="tab-section-title" id="history-range-title">${escapeHtml(copy.groupTitle)}</h2>${body}<button class="button button-secondary" type="button" data-action="open-range-test" data-range-origin="history">${escapeHtml(action)}</button></section>`;
}

function groupsMarkup(state: HistoryScreenState): string {
  const libCopy = libraryCopy(state.locale);
  const groups = groupByDay(state.shown.map((entry) => entry.row), state.now);
  const byId = new Map(state.shown.map((entry) => [entry.row.id, entry]));
  return groups.map((group) => {
    const label = dayLabel(group.rows[0].createdAt, state.now, state.locale, libCopy);
    const rows = group.rows.map((row) => rowMarkup(byId.get(row.id) as HistoryEntry, state.locale)).join('');
    return `<section class="history-group" data-history-group="${escapeAttribute(group.dayKey)}"><h2 class="tab-section-title history-day">${escapeHtml(label)}</h2><ul class="history-list">${rows}</ul></section>`;
  }).join('');
}

export function historyScreenMarkup(state: HistoryScreenState): string {
  const copy = historyCopy(state.locale);
  const ready = state.load === 'ready';
  // Redesign §12-6: the title's own words "History · N takes" in a new shape, the name and, once the takes are read,
  // the count as a small meta beside it, as in My songs. Every locale's title is "<name> · <count>".
  const [name, count = ''] = copy.title(state.total).split(' · ');
  const meta = ready ? ` <span class="tab-title-meta">${escapeHtml(count)}</span>` : '';
  const header = `<header class="tab-header"><h1 id="history-title" class="tab-title" data-history-title><span>${escapeHtml(name)}</span>${meta}</h1></header>`;
  const message = '<p class="history-message" role="status"></p>';
  let body = '';
  if (ready && state.total === 0) {
    body = emptyStateMarkup('data-history-empty', 'history', [copy.empty, copy.emptyHint]);
  } else if (ready) {
    const more = state.hasMore ? `<button class="button button-secondary button-wide" type="button" data-action="history-more">${escapeHtml(copy.more)}</button>` : '';
    body = `${groupsMarkup(state)}${more}`;
  }
  // Redesign 2026-11 §4 screen height amendment: only the content box under the title line scrolls.
  return `<div class="tab-screen history-screen" data-tab-screen data-history-screen>${header}<div class="tab-scroll" data-tab-scroll>${message}${rangeGroupMarkup(state)}${body}</div></div>`;
}
