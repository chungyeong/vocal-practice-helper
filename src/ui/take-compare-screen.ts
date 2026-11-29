import { historyCopy, takeCompareCopy, type AppLocale } from '../i18n/catalog';
import { formatReviewTime } from '../practice/take-review';
import type { ChangeLine, CompareCard } from '../practice/take-compare';
import { formatNoteName } from './note-notation';
import { projectCompareGraph } from './pitch-chart';
import { escapeAttribute, escapeHtml } from './practice-screen';
import { ARROW_UP_ICON, CHECK_ICON, curveRunMarkup, graphFrame, GRAPH_WIDTH } from './take-review-sheet';
import { guideMarkup } from './take-guide-markup';
import type { TakeCompareModel } from './take-compare-controller';

// redesign-2026-11.md §6 R3-3, S6: the comparison of two takes as a full-screen layer over the screen it was opened on.

const PLAY_ICON = '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z"/></svg>';
const PAUSE_ICON = '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><rect x="6.5" y="5.5" width="4" height="13" rx="1"/><rect x="13.5" y="5.5" width="4" height="13" rx="1"/></svg>';
const RESTART_ICON = '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><rect x="5.5" y="5.5" width="2.6" height="13" rx="1"/><path d="M18.5 5.5v13L9.5 12z"/></svg>';
const REPEAT_ICON = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 11V9a3 3 0 0 1 3-3h12"/><path d="m16 3 3 3-3 3"/><path d="M20 13v2a3 3 0 0 1-3 3H5"/><path d="m8 21-3-3 3-3"/></svg>';
const BACK_ICON = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>';

/** A date as the short month and the day, in the locale ("Nov 8", "8 nov"); Korean, Japanese and Chinese are numeric ("11/8") so the card line keeps its room at 320 px. */
export function shortDate(at: number, locale: AppLocale): string {
  if (locale === 'en' || locale === 'es') {
    return new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' }).format(new Date(at));
  }
  const date = new Date(at);
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

/** The whole layer: the dialog over the screen below it. `failedText` is the text of a take that could not be played. */
export function takeCompareLayerMarkup(model: TakeCompareModel, failedText: string): string {
  const copy = takeCompareCopy(model.locale);
  const section = model.sectionName ?? `${formatReviewTime(model.section.startSec)}–${formatReviewTime(model.section.endSec)}`;
  return `<div class="compare-layer" data-compare-layer role="dialog" aria-modal="true" aria-labelledby="compare-title">`
    + `<header class="compare-header"><button class="button button-quiet icon-button compare-back" type="button" data-action="close-compare" aria-label="${escapeAttribute(copy.closeLabel)}">${BACK_ICON}</button>`
    + `<div class="compare-heading"><h1 id="compare-title" data-compare-title>${escapeHtml(copy.title)}</h1><p data-compare-subtitle>${escapeHtml(copy.subtitle(model.songName, section, model.semitones))}</p></div></header>`
    + `<div class="compare-body">${cardsMarkup(model)}${model.picking ? pickerMarkup(model) : ''}${graphMarkup(model)}${listenMarkup(model)}`
    + `<p class="compare-message" data-compare-message role="status">${model.failed ? escapeHtml(failedText) : ''}</p>${changesMarkup(model)}${transportMarkup(model)}</div></div>`;
}

function spotsText(locale: AppLocale, card: CompareCard): string {
  return card.spots === null ? takeCompareCopy(locale).noReference : historyCopy(locale).spots(card.spots);
}

function cardsMarkup(model: TakeCompareModel): string {
  const copy = takeCompareCopy(model.locale);
  const body = (card: CompareCard) => `<span class="compare-card-line" data-compare-card-line>${escapeHtml(copy.cardLine(shortDate(card.createdAt, model.locale), card.ordinal))}</span>`
    + `<span class="compare-card-spots" data-compare-card-spots>${escapeHtml(spotsText(model.locale, card))}</span>`;
  const now = `<section class="compare-card compare-card-now" data-compare-card="now" aria-label="${escapeAttribute(copy.now)}"><span class="compare-card-label"><span class="compare-swatch compare-swatch-now" aria-hidden="true"></span>${escapeHtml(copy.now)}</span>${body(model.now)}</section>`;
  const then = `<button class="compare-card compare-card-then" type="button" data-compare-card="then" data-action="compare-pick-then" aria-expanded="${model.picking}" aria-label="${escapeAttribute(copy.pickThen)}"><span class="compare-card-label"><span class="compare-swatch compare-swatch-then" aria-hidden="true"></span>${escapeHtml(copy.then)}</span>${body(model.then)}</button>`;
  return `<div class="compare-cards">${now}${then}</div>${guideMarkup(model.locale, model.guide ?? null, 'compare')}`;
}

function pickerMarkup(model: TakeCompareModel): string {
  const copy = takeCompareCopy(model.locale);
  const rows = model.thenChoices.map((card) => {
    const text = copy.choiceLine(shortDate(card.createdAt, model.locale), card.ordinal, spotsText(model.locale, card));
    return `<li><button class="compare-choice" type="button" data-action="compare-choose" data-take-id="${escapeAttribute(card.takeId)}" aria-current="${card.takeId === model.then.takeId}">${escapeHtml(text)}</button></li>`;
  }).join('');
  return `<div class="compare-picker" data-compare-picker role="group" aria-label="${escapeAttribute(copy.pickerTitle)}"><h2 class="compare-picker-title">${escapeHtml(copy.pickerTitle)}</h2><ul class="compare-choices">${rows}</ul></div>`;
}

/** The comparison graph is taller than the result graph (S6 mockup): the two lines are what the screen is about. */
const COMPARE_GRAPH_HEIGHT = 260;
const COMPARE_AXIS_ROOM = 24;

function graphMarkup(model: TakeCompareModel): string {
  const copy = takeCompareCopy(model.locale);
  const { section } = model;
  const base = graphFrame(model.locale, model.notation);
  const frame = { ...base, height: COMPARE_GRAPH_HEIGHT - base.top - COMPARE_AXIS_ROOM };
  const graph = projectCompareGraph({ startSec: section.startSec, endSec: section.endSec, ...model.graph }, frame);
  const right = frame.left + frame.width;
  const ticks = graph.axis.map((tick) => {
    const y = tick.y.toFixed(1);
    const name = escapeHtml(formatNoteName(tick.midi, { locale: model.locale, notation: model.notation }));
    return `<line x1="${frame.left}" x2="${right.toFixed(1)}" y1="${y}" y2="${y}" stroke="currentColor" opacity=".14"/><text x="${frame.left - 4}" y="${(tick.y + 4).toFixed(1)}" text-anchor="end" fill="currentColor">${name}</text>`;
  }).join('');
  const bars = graph.referenceBars.map((bar) => `<rect data-compare-reference-bar x="${bar.x.toFixed(1)}" y="${bar.y.toFixed(1)}" width="${Math.max(bar.width, 1).toFixed(1)}" height="${Math.max(bar.height, 1).toFixed(1)}" rx="2"/>`).join('');
  const nowRuns = graph.nowCurve.map((run) => curveRunMarkup(run.points)).join('');
  const thenRuns = graph.thenCurve.map((run) => curveRunMarkup(run.points)).join('');
  const playheadX = graph.xAt(model.playheadSec).toFixed(1);
  const playhead = `<line data-compare-playhead x1="${playheadX}" x2="${playheadX}" y1="${frame.top}" y2="${frame.top + frame.height}" stroke="currentColor" stroke-width="2"/>`;
  const axisTimes = `<text x="${frame.left}" y="${COMPARE_GRAPH_HEIGHT - 4}" fill="currentColor">0:00</text><text x="${right.toFixed(1)}" y="${COMPARE_GRAPH_HEIGHT - 4}" text-anchor="end" fill="currentColor">${formatReviewTime(section.endSec - section.startSec)}</text>`;
  const position = copy.position(formatReviewTime(model.playheadSec - section.startSec));
  return `<svg class="compare-graph" data-compare-graph viewBox="0 0 ${GRAPH_WIDTH} ${COMPARE_GRAPH_HEIGHT}" role="img" aria-label="${escapeAttribute(copy.graphLabel)}" data-graph-start-sec="${section.startSec}" data-graph-end-sec="${section.endSec}" data-graph-left="${frame.left}" data-graph-width="${frame.width}">`
    + `<g class="take-review-axis">${ticks}${axisTimes}</g><g class="take-review-reference">${bars}</g>`
    + `<g class="compare-curve compare-curve-then" data-compare-curve="then">${thenRuns}</g><g class="compare-curve compare-curve-now" data-compare-curve="now">${nowRuns}</g>${playhead}</svg>`
    + `<p class="compare-position" data-compare-position>${escapeHtml(position)}</p>`;
}

function listenMarkup(model: TakeCompareModel): string {
  const copy = takeCompareCopy(model.locale);
  const option = (listen: TakeCompareModel['listen'], label: string) => `<button class="compare-listen-option" type="button" role="radio" aria-checked="${model.listen === listen}" data-action="compare-listen" data-listen="${listen}">${escapeHtml(label)}</button>`;
  return `<div class="compare-listen" role="radiogroup" aria-label="${escapeAttribute(copy.listenGroup)}">${option('now', copy.listenNow)}${option('then', copy.listenThen)}${option('alternate', copy.listenAlternate)}</div>`;
}

function transportMarkup(model: TakeCompareModel): string {
  const copy = takeCompareCopy(model.locale);
  const playLabel = model.playing ? copy.pause : copy.play;
  return `<div class="compare-transport">`
    + `<button class="compare-transport-button" type="button" data-action="compare-restart" aria-label="${escapeAttribute(copy.restart)}">${RESTART_ICON}</button>`
    + `<button class="compare-transport-button compare-transport-play" type="button" data-action="compare-toggle-play" data-playing="${model.playing}" aria-label="${escapeAttribute(playLabel)}">${model.playing ? PAUSE_ICON : PLAY_ICON}</button>`
    + `<button class="compare-transport-button" type="button" data-action="compare-toggle-repeat" aria-pressed="${model.repeat}" aria-label="${escapeAttribute(copy.repeat)}">${REPEAT_ICON}</button></div>`;
}

function lineText(model: TakeCompareModel, line: ChangeLine): string {
  const copy = takeCompareCopy(model.locale);
  if (line.kind === 'long-notes') {
    return copy.longNotes(line.from, line.to);
  }
  const time = formatReviewTime(line.startSec - model.section.startSec);
  const note = formatNoteName(line.targetMidi, { locale: model.locale, notation: model.notation });
  return line.kind === 'spot-fixed' ? copy.spotFixed(time, note, line.step, line.direction) : copy.spotStill(time, note, line.step, line.direction);
}

function changesMarkup(model: TakeCompareModel): string {
  if (model.changes.length === 0) {
    return '';
  }
  const copy = takeCompareCopy(model.locale);
  const items = model.changes.map((line) => `<li data-compare-change="${line.kind}" data-change-mark="${line.mark === '✓' ? 'check' : 'up'}"><span class="compare-change-mark" aria-hidden="true">${line.mark === '✓' ? CHECK_ICON : ARROW_UP_ICON}</span><span class="compare-change-text">${escapeHtml(lineText(model, line))}</span></li>`).join('');
  return `<section class="compare-changes" aria-label="${escapeAttribute(copy.changesTitle)}"><ul data-compare-changes>${items}</ul></section>`;
}

/** The comparison button of the sheet and of the full screen result, next to sing again. */
export function compareButtonMarkup(locale: AppLocale): string {
  return `<button class="button button-secondary" type="button" data-action="review-compare">${escapeHtml(takeCompareCopy(locale).openButton)}</button>`;
}
