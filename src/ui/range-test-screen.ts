import { keyLabel, koreanNoteName, microphoneGateCopy, rangeTestCopy, shareCopy, type AppLocale } from '../i18n/catalog';
import type { StageSummary } from '../practice/range-test';
import type { RangeTestState } from './range-test-controller';
import { formatNoteName, type NoteNotation } from './note-notation';
import { escapeAttribute, escapeHtml } from './practice-screen';

// redesign-2026-11.md §6 R3-4: the range test S10 (full screen), a date of a measured range, the held seconds.

const CLOSE_ICON = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
const WARNING_ICON = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5v.01"/></svg>';

/** The ladder shows this many semitones, the note being sung in the middle. */
export const LADDER_CELLS = 7;

/** The share of the result: what the button is doing, and what the status line says of the last share. */
export interface RangeShareView {
  phase: 'idle' | 'preparing' | 'sharing';
  status: 'none' | 'saved' | 'failed';
}

export interface RangeTestScreenState {
  locale: AppLocale;
  notation: NoteNotation;
  test: RangeTestState;
  /** The key the result suggests for the song Practice was opened from, and whether the key can be applied. */
  recommendation: { semitones: number; canApply: boolean } | null;
  /** Absent when the app cannot share: the result then has no share button and no status line. */
  share?: RangeShareView;
}

/** A date of a measured range: "11월 16일", with the year when it is not this year; never today or yesterday. */
export function rangeDateLabel(at: number, now: number, locale: AppLocale): string {
  const sameYear = new Date(at).getFullYear() === new Date(now).getFullYear();
  return new Intl.DateTimeFormat(locale, sameYear ? { month: 'short', day: 'numeric' } : { year: 'numeric', month: 'short', day: 'numeric' }).format(new Date(at));
}

/** The seconds a note was held, cut to a tenth so that "1.0" is shown only from 1.0 s. */
export function heldSeconds(heldMs: number, locale: AppLocale): string {
  return new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(Math.floor(heldMs / 100) / 10);
}

/** A note as the big name and the small one: the Korean name big and the scientific one small when both are on. */
export function noteParts(midi: number, locale: AppLocale, notation: NoteNotation): { primary: string; secondary: string | null } {
  const scientific = formatNoteName(midi, { locale: 'en', notation: 'scientific' });
  if (locale !== 'ko' || notation === 'scientific') {
    return { primary: scientific, secondary: null };
  }
  return { primary: koreanNoteName(midi), secondary: notation === 'both' ? scientific : null };
}

export type LadderMark = 'comfortable' | 'sung' | 'none';

export interface LadderCell {
  midi: number;
  mark: LadderMark;
  current: boolean;
}

/** The seven cells from the top (high) to the bottom, the centre note in the middle; a cell off the MIDI range is left out. */
export function ladderCells(center: number, summary: StageSummary, currentMidi: number | null): LadderCell[] {
  const half = (LADDER_CELLS - 1) / 2;
  const middle = Math.min(Math.max(center, half), 127 - half);
  const cells: LadderCell[] = [];
  for (let offset = half; offset >= -half; offset -= 1) {
    const midi = middle + offset;
    cells.push({ midi, mark: summary.comfortable.includes(midi) ? 'comfortable' : summary.sung.includes(midi) ? 'sung' : 'none', current: midi === currentMidi });
  }
  return cells;
}

function ladderMarkup(state: RangeTestScreenState): string {
  const { test, locale, notation } = state;
  const copy = rangeTestCopy(locale);
  const cells = ladderCells(test.center, test.summary, test.current?.midi ?? null).map((cell) => {
    const label = noteParts(cell.midi, locale, notation).primary;
    return `<div class="range-cell" data-range-cell="${cell.midi}" data-mark="${cell.mark}"${cell.current ? ' data-current' : ''}><span class="range-cell-label">${escapeHtml(label)}</span><span class="range-cell-bar" aria-hidden="true"></span></div>`;
  }).join('');
  return `<div class="range-ladder" data-range-ladder role="img" aria-label="${escapeAttribute(copy.ladderLabel)}">${cells}</div>`;
}

function nowMarkup(state: RangeTestScreenState): { note: string; hold: string } {
  const { test, locale, notation } = state;
  const copy = rangeTestCopy(locale);
  if (test.current === null) {
    return { note: copy.none, hold: '' };
  }
  const parts = noteParts(test.current.midi, locale, notation);
  const held = copy.held(heldSeconds(test.current.heldMs, locale));
  return { note: parts.primary, hold: parts.secondary === null ? held : `${parts.secondary} · ${held}` };
}

/** What the student has so far: the comfortable range of the two stages, and with effort the highest sung note. */
export function summaryValues(test: RangeTestState): { low: number | null; high: number | null; strain: number | null } {
  const low = test.stage === 1 ? test.summary.lowestComfortable : test.low?.lowestComfortable ?? null;
  const high = test.stage === 2 ? test.summary.highestComfortable : null;
  const top = test.stage === 2 ? test.summary.highestSung : null;
  return { low, high, strain: top !== null && high !== null && top > high ? top : null };
}

function noteName(midi: number | null, state: RangeTestScreenState): string {
  const copy = rangeTestCopy(state.locale);
  return midi === null ? copy.none : formatNoteName(midi, { locale: state.locale, notation: state.notation });
}

function summaryMarkup(state: RangeTestScreenState): string {
  const copy = rangeTestCopy(state.locale);
  const values = summaryValues(state.test);
  const comfort = `<div class="range-summary-row"><span class="range-dot range-dot-comfort" aria-hidden="true"></span><span class="range-summary-label">${escapeHtml(copy.comfortLabel)}</span></div><p class="range-summary-value" data-range-comfort>${escapeHtml(copy.range(noteName(values.low, state), noteName(values.high, state)))}</p>`;
  const strain = values.strain === null
    ? ''
    : `<div class="range-summary-row"><span class="range-dot range-dot-strain" aria-hidden="true"></span><span class="range-summary-label">${escapeHtml(copy.strainLabel)}</span></div><p class="range-summary-value" data-range-strain>${escapeHtml(copy.strain(noteName(values.strain, state)))}</p>`;
  return `${comfort}${strain}`;
}

function messageText(state: RangeTestScreenState): string {
  const copy = rangeTestCopy(state.locale);
  const { phase, message } = state.test;
  if (message === 'no-notes') {
    return copy.noNotes;
  }
  if (message === 'inverted') {
    return copy.inverted;
  }
  if (message === 'save-failed') {
    return copy.saveFailed;
  }
  if (phase === 'requesting') {
    return copy.requesting;
  }
  return phase === 'paused' ? copy.paused : '';
}

/**
 * What decides how the screen is built; a frame that leaves it as it was only changes the live parts (the ladder, the
 * note, the summary), so the buttons are not replaced under a press.
 */
export function rangeTestKey(state: RangeTestScreenState): string {
  const { stage, phase, message } = state.test;
  const values = summaryValues(state.test);
  return [stage, phase, message, values.strain === null ? 'plain' : 'strain', state.recommendation?.semitones ?? 'none', state.recommendation?.canApply ?? '', state.locale, state.notation, state.share === undefined ? 'no-share' : 'share'].join('|');
}

function gateMarkup(state: RangeTestScreenState): string {
  const copy = microphoneGateCopy(state.locale, state.test.phase === 'denied' ? 'denied' : 'failed');
  return `<div class="range-gate" data-range-gate role="alert"><p class="kicker">${escapeHtml(copy.kicker)}</p><h2>${escapeHtml(copy.title)}</h2><p>${escapeHtml(copy.description)}</p><button class="button button-primary" type="button" data-action="range-retry-microphone">${escapeHtml(copy.retry)}</button></div>`;
}

function measuringBody(state: RangeTestScreenState): string {
  const copy = rangeTestCopy(state.locale);
  const { stage } = state.test;
  const now = nowMarkup(state);
  return `<h1 class="range-instruction" data-range-instruction>${escapeHtml(copy.instruction(stage))}</h1><p class="range-hint">${escapeHtml(copy.hint(stage))}</p>`
    + `<div class="range-main">${ladderMarkup(state)}<div class="range-now"><p class="range-now-label">${escapeHtml(copy.nowLabel)}</p><p class="range-now-note" data-range-now-note>${escapeHtml(now.note)}</p><p class="range-now-hold" data-range-now-hold>${escapeHtml(now.hold)}</p></div></div>`
    + `<div class="range-summary" data-range-summary>${summaryMarkup(state)}</div><p class="range-record-note">${escapeHtml(copy.recordNote)}</p>`;
}

function measuringFooter(state: RangeTestScreenState): string {
  const copy = rangeTestCopy(state.locale);
  const paused = state.test.phase === 'paused';
  const action = paused
    ? `<button class="button button-primary button-wide" type="button" data-action="range-resume">${escapeHtml(copy.resume)}</button>`
    : `<button class="button button-primary button-wide" type="button" data-action="range-done"${state.test.phase === 'listening' ? '' : ' disabled'}>${escapeHtml(copy.done)}</button>`;
  return `<p class="range-message" data-range-message role="status">${escapeHtml(messageText(state))}</p>`
    + `<p class="range-safety">${WARNING_ICON}<span>${escapeHtml(copy.safetyNote)}</span></p>${action}`;
}

/** The button's label: the one word, or "preparing" from the press until the share sheet has taken over. */
function shareLabel(state: RangeTestScreenState): string {
  const copy = shareCopy(state.locale);
  return state.share?.phase === 'idle' ? copy.shareAction : copy.preparing;
}

function shareStatusText(state: RangeTestScreenState): string {
  const copy = shareCopy(state.locale);
  if (state.share?.status === 'saved') {
    return copy.savedImage;
  }
  return state.share?.status === 'failed' ? copy.failed : '';
}

function resultMarkup(state: RangeTestScreenState): { body: string; footer: string } {
  const copy = rangeTestCopy(state.locale);
  const saved = state.test.saved;
  const range = saved === null ? '' : copy.range(noteName(saved.comfortLow, state), noteName(saved.comfortHigh, state));
  const strain = saved?.strainHigh == null ? '' : `<p class="range-summary-value" data-range-strain>${escapeHtml(copy.strainLabel)} ${escapeHtml(copy.strain(noteName(saved.strainHigh, state)))}</p>`;
  const suggestion = state.recommendation === null
    ? ''
    : `<p class="range-recommend" data-range-recommend>${escapeHtml(copy.recommendLine(state.recommendation.semitones, keyLabel(state.locale, state.recommendation.semitones)))}</p>`;
  const apply = state.recommendation !== null && state.recommendation.canApply
    ? `<button class="button button-primary button-wide" type="button" data-action="range-apply-key">${escapeHtml(copy.practiceWith(state.recommendation.semitones, keyLabel(state.locale, state.recommendation.semitones)))}</button>`
    : '';
  // The status line is always there, empty, so that a message does not move what is under it.
  const shareStatus = state.share === undefined ? '' : `<p class="range-share-status" data-range-share-status role="status">${escapeHtml(shareStatusText(state))}</p>`;
  const share = state.share === undefined
    ? ''
    : `<button class="button button-secondary button-wide" type="button" data-action="range-share"${state.share.phase === 'idle' ? '' : ' disabled'}>${escapeHtml(shareLabel(state))}</button>`;
  const body = `<h1 class="range-instruction" data-range-instruction>${escapeHtml(copy.savedTitle)}</h1>`
    + `<div class="range-summary"><p class="range-summary-value" data-range-comfort>${escapeHtml(copy.comfortSummary(range))}</p>${strain}</div>${suggestion}${shareStatus}`;
  return { body, footer: `${apply}${share}<button class="button button-secondary button-wide" type="button" data-action="close-range-test">${escapeHtml(copy.close)}</button>` };
}

/** The whole screen of S10: a page of its own with no tab bar and no banner. */
export function rangeTestMarkup(state: RangeTestScreenState): string {
  const copy = rangeTestCopy(state.locale);
  const { phase } = state.test;
  const gate = phase === 'denied' || phase === 'failed';
  const result = phase === 'result' ? resultMarkup(state) : null;
  const body = result?.body ?? (gate ? gateMarkup(state) : measuringBody(state));
  const footer = result?.footer ?? (gate ? '' : measuringFooter(state));
  const stage = result === null ? `<span class="range-stage" data-range-stage>${escapeHtml(copy.stage(state.test.stage))}</span>` : '';
  return `<section class="range-test" data-range-test data-range-key="${escapeAttribute(rangeTestKey(state))}" data-range-phase="${phase}" aria-labelledby="range-test-title">`
    + `<header class="range-header"><button class="button button-quiet icon-button range-close" type="button" data-action="close-range-test" aria-label="${escapeAttribute(copy.closeLabel)}">${CLOSE_ICON}</button><span class="range-title" id="range-test-title">${escapeHtml(copy.title)}</span>${stage}</header>`
    + `<div class="range-body">${body}</div><div class="range-footer">${footer}</div></section>`;
}

/** The share button and the status line follow the state in place: a status line that is drawn again is not read out. */
function patchShare(section: HTMLElement, state: RangeTestScreenState): void {
  if (state.share === undefined) {
    return;
  }
  const button = section.querySelector<HTMLButtonElement>('[data-action="range-share"]');
  const label = shareLabel(state);
  if (button && button.textContent !== label) {
    button.textContent = label;
  }
  if (button && button.disabled !== (state.share.phase !== 'idle')) {
    button.disabled = state.share.phase !== 'idle';
  }
  const line = section.querySelector<HTMLElement>('[data-range-share-status]');
  const message = shareStatusText(state);
  if (line && line.textContent !== message) {
    line.textContent = message;
  }
}

// The markup a ladder on screen was made from, so that a frame that changes nothing touches nothing.
const shownLadders = new WeakMap<Element, string>();

/**
 * Patches the live parts of the shown screen to the state. Returns false when the screen has to be built again (its
 * key changed, or it is not there), and then changes nothing.
 */
export function updateRangeTestLive(root: ParentNode, state: RangeTestScreenState): boolean {
  const section = root.querySelector<HTMLElement>('[data-range-test]');
  if (!section || section.dataset.rangeKey !== rangeTestKey(state)) {
    return false;
  }
  if (state.test.phase === 'result') {
    patchShare(section, state);
    return true;
  }
  if (state.test.phase === 'denied' || state.test.phase === 'failed') {
    return true;
  }
  const ladder = section.querySelector<HTMLElement>('[data-range-ladder]');
  const ladderHtml = ladderMarkup(state);
  if (ladder && shownLadders.get(ladder) !== ladderHtml) {
    const holder = section.ownerDocument.createElement('div');
    holder.innerHTML = ladderHtml;
    const next = holder.firstElementChild as HTMLElement;
    shownLadders.set(next, ladderHtml);
    ladder.replaceWith(next);
  }
  const now = nowMarkup(state);
  const note = section.querySelector<HTMLElement>('[data-range-now-note]');
  const hold = section.querySelector<HTMLElement>('[data-range-now-hold]');
  if (note && note.textContent !== now.note) {
    note.textContent = now.note;
  }
  if (hold && hold.textContent !== now.hold) {
    hold.textContent = now.hold;
  }
  const summary = section.querySelector<HTMLElement>('[data-range-summary]');
  const summaryHtml = summaryMarkup(state);
  if (summary && summary.innerHTML !== summaryHtml) {
    summary.innerHTML = summaryHtml;
  }
  return true;
}
