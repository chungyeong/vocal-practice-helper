import { practiceScreenCopy, shareCopy, takeReviewCopy, takeShareCopy, takeSummaryCopy, type AppLocale } from '../i18n/catalog';
import { formatReviewTime, shownSeconds, type OffSpot, type TakeComparison, type TakeReview } from '../practice/take-review';
import { bottomSheetMarkup } from './bottom-sheet';
import { formatNoteName, type NoteNotation } from './note-notation';
import { projectReviewGraph, type LaneFrame } from './pitch-chart';
import { compareButtonMarkup } from './take-compare-screen';
import { escapeAttribute, escapeHtml } from './practice-screen';
import { guideMarkup } from './take-guide-markup';
import type { GuideView } from './take-guide-controller';

/**
 * The result of a section take (redesign §6 R3-2) as markup: the content of the S5 sheet over Practice and of the
 * full screen a past take opens in. Written for the locale; names are escaped.
 */
export interface TakeReviewModel {
  locale: AppLocale;
  notation: NoteNotation;
  review: TakeReview;
  /** The section's A and B in song seconds: the graph's time axis. */
  section: { startSec: number; endSec: number };
  /** The saved section the take was sung on; null shows its A–B times. */
  sectionName: string | null;
  /** The take's number among the takes of its section and key; null when the takes could not be read. */
  ordinal: number | null;
  comparison: TakeComparison | null;
  /** The spot the practice button is about. */
  selectedSpot: number;
  /** The spot being heard, if any. */
  playingSpot: number | null;
  /** The song time heard now for the playhead line; null while nothing plays. */
  playheadSec: number | null;
  /** The take audio can be played from a spot. */
  canPlay: boolean;
  /** Sing again and practice the spot; false when the song is gone. */
  actions: boolean;
  /** An earlier take of the same section and key can be compared with (redesign §6 R3-3). */
  canCompare: boolean;
  detailsOpen: boolean;
  /** The button that makes the take the guide reference of its section (redesign §6 R3-5); null shows none. */
  guide?: GuideView | null;
  /** The take share button of this surface (redesign share revision, take video); absent or null shows none. */
  share?: TakeShareView | null;
}

/** What the take share button of a surface is doing: idle, making the video (with its percent) or handing it over. */
export interface TakeShareView {
  phase: 'idle' | 'making' | 'sharing';
  percent: number;
  /** The line of the last share: nothing, the video was saved (the web fell back to a download) or it failed. */
  status: 'none' | 'saved' | 'failed';
  /** The take is longer than the 60 s the video uses. */
  firstMinuteOnly: boolean;
}

export const GRAPH_WIDTH = 400;
export const GRAPH_HEIGHT = 150;
const GRAPH_TOP = 8;
const GRAPH_PLOT_HEIGHT = 118;
const GRAPH_RIGHT_MARGIN = 8;

const PLAY_ICON = '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z"/></svg>';
const STOP_ICON = '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="1.5"/></svg>';
/** The marks of the long-note line (redesign §12-6): a check when every long note held, a dot when some did not. */
export const CHECK_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
/** The direction marks of a spot (up is high, down is low) and of a change in the comparison, drawn like the check beside them. */
export const ARROW_UP_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5"/><path d="M5.5 11.5L12 5l6.5 6.5"/></svg>';
export const ARROW_DOWN_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14"/><path d="M5.5 12.5L12 19l6.5-6.5"/></svg>';
const DOT_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><circle cx="12" cy="12" r="4"/></svg>';

export function takeReviewSheetMarkup(model: TakeReviewModel): string {
  return bottomSheetMarkup({
    id: 'take-review',
    title: escapeHtml(takeReviewTitle(model)),
    closeLabel: escapeAttribute(practiceScreenCopy(model.locale).closeSheet),
    body: takeReviewBodyMarkup(model)
  });
}

/** The section name, or its A–B times, with the take number. */
export function takeReviewTitle(model: TakeReviewModel): string {
  const name = model.sectionName ?? `${formatReviewTime(model.section.startSec)}–${formatReviewTime(model.section.endSec)}`;
  return takeReviewCopy(model.locale).title(name, model.ordinal);
}

/** The full screen of a past take: its title over the part the sheet shows too. */
export function takeReviewScreenMarkup(model: TakeReviewModel): string {
  return `<h1 class="take-review-title" id="result-title" data-review-title>${escapeHtml(takeReviewTitle(model))}</h1>${takeReviewBodyMarkup(model)}`;
}

/** The part both the sheet and the full screen show. */
export function takeReviewBodyMarkup(model: TakeReviewModel): string {
  const { review } = model;
  const copy = takeReviewCopy(model.locale);
  if (review.shortVoice) {
    const reason = takeSummaryCopy(model.locale).shortVoice(shownSeconds(review.voicedSec));
    return `<div class="take-review" data-take-review role="group" aria-label="${escapeHtml(copy.sheetLabel)}"><p class="take-review-reason" data-review-short-voice>${escapeHtml(reason)}</p>${actionsMarkup(model)}${shareMarkup(model)}</div>`;
  }
  const headline = review.hasReference ? headlineMarkup(model) : `<p class="take-review-reason" data-review-no-reference>${escapeHtml(copy.noReferenceLine)}</p>`;
  return `<div class="take-review" data-take-review role="group" aria-label="${escapeHtml(copy.sheetLabel)}">${headline}${graphMarkup(model)}${spotsMarkup(model)}${longNotesMarkup(model)}${actionsMarkup(model)}${shareMarkup(model)}${detailsMarkup(model)}</div>`;
}

function headlineMarkup(model: TakeReviewModel): string {
  const copy = takeReviewCopy(model.locale);
  const { review, comparison } = model;
  const [before, figure, after] = copy.headline(comparison ? comparison.previousSpotCount : null, review.spotCount);
  const trend = comparison === null ? '' : comparison.delta < 0 ? 'fewer' : comparison.delta > 0 ? 'more' : 'same';
  const line = comparison ? `<p class="take-review-compare" data-review-compare data-review-trend="${trend}">${escapeHtml(copy.compareLine(comparison.delta))}</p>` : '';
  return `<h3 class="take-review-headline" data-review-headline>${escapeHtml(before)}<span class="take-review-figure" data-review-figure>${escapeHtml(figure)}</span>${escapeHtml(after)}</h3>${line}`;
}

export function graphFrame(locale: AppLocale, notation: NoteNotation): LaneFrame {
  const left = locale !== 'ko' || notation === 'scientific' ? 30 : notation === 'korean' ? 44 : 66;
  return { left, top: GRAPH_TOP, width: GRAPH_WIDTH - left - GRAPH_RIGHT_MARGIN, height: GRAPH_PLOT_HEIGHT };
}

function graphMarkup(model: TakeReviewModel): string {
  const { review, section } = model;
  const copy = takeReviewCopy(model.locale);
  const frame = graphFrame(model.locale, model.notation);
  const graph = projectReviewGraph({
    startSec: section.startSec,
    endSec: section.endSec,
    referenceNotes: review.referenceNotes,
    curve: review.curve,
    spots: review.spots
  }, frame);
  const right = frame.left + frame.width;
  const ticks = graph.axis.map((tick) => {
    const y = tick.y.toFixed(1);
    const name = escapeHtml(formatNoteName(tick.midi, { locale: model.locale, notation: model.notation }));
    return `<line x1="${frame.left}" x2="${right.toFixed(1)}" y1="${y}" y2="${y}" stroke="currentColor" opacity=".14"/><text x="${frame.left - 4}" y="${(tick.y + 4).toFixed(1)}" text-anchor="end" fill="currentColor">${name}</text>`;
  }).join('');
  const bars = graph.referenceBars.map((bar) => `<rect data-review-reference-bar x="${bar.x.toFixed(1)}" y="${bar.y.toFixed(1)}" width="${Math.max(bar.width, 1).toFixed(1)}" height="${Math.max(bar.height, 1).toFixed(1)}" rx="2"/>`).join('');
  const curve = graph.curve.map((run) => curveRunMarkup(run.points)).join('');
  const marks = graph.spotMarks.map((mark) => `<circle data-review-spot-mark data-spot-direction="${mark.direction}" cx="${mark.x.toFixed(1)}" cy="${mark.y.toFixed(1)}" r="6" fill="none" stroke-width="2"/>`).join('');
  const playheadX = model.playheadSec === null ? frame.left : graph.xAt(model.playheadSec);
  const playhead = `<line data-review-playhead x1="${playheadX.toFixed(1)}" x2="${playheadX.toFixed(1)}" y1="${frame.top}" y2="${frame.top + frame.height}" stroke="currentColor" stroke-width="2"${model.playheadSec === null ? ' hidden' : ''}/>`;
  const axisTimes = `<text x="${frame.left}" y="${GRAPH_HEIGHT - 4}" fill="currentColor">0:00</text><text x="${right.toFixed(1)}" y="${GRAPH_HEIGHT - 4}" text-anchor="end" fill="currentColor">${formatReviewTime(section.endSec - section.startSec)}</text>`;
  return `<svg class="take-review-graph" data-review-graph viewBox="0 0 ${GRAPH_WIDTH} ${GRAPH_HEIGHT}" role="img" aria-label="${escapeHtml(copy.graphLabel)}" data-graph-start-sec="${section.startSec}" data-graph-end-sec="${section.endSec}" data-graph-left="${frame.left}" data-graph-width="${frame.width}"><g class="take-review-axis">${ticks}${axisTimes}</g><g class="take-review-reference">${bars}</g><g class="take-review-curve" data-review-curve>${curve}</g><g class="take-review-marks">${marks}</g>${playhead}</svg>`;
}

export function curveRunMarkup(points: readonly { x: number; y: number }[]): string {
  if (points.length === 1) {
    return `<circle cx="${points[0].x.toFixed(1)}" cy="${points[0].y.toFixed(1)}" r="2.5" fill="currentColor"/>`;
  }
  const path = points.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(' ');
  return `<path d="${path}" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`;
}

function spotsMarkup(model: TakeReviewModel): string {
  const copy = takeReviewCopy(model.locale);
  const { review } = model;
  if (!review.hasReference) {
    return '';
  }
  if (review.spots.length === 0) {
    return `<p class="take-review-none" data-review-no-spots>${escapeHtml(copy.noSpots)}</p>`;
  }
  const rows = review.spots.map((spot, index) => spotRowMarkup(model, spot, index)).join('');
  return `<ol class="take-review-spots" data-review-spots>${rows}</ol>`;
}

function spotRowMarkup(model: TakeReviewModel, spot: OffSpot, index: number): string {
  const copy = takeReviewCopy(model.locale);
  const time = formatReviewTime(spot.offsetSec);
  const playing = model.playingSpot === index;
  const name = formatNoteName(spot.targetMidi, { locale: model.locale, notation: model.notation });
  const label = model.canPlay ? ` aria-label="${escapeHtml(playing ? copy.stopPlaying : copy.playFrom(time))}"` : '';
  const play = model.canPlay ? `<span class="spot-play" data-spot-play data-icon="${playing ? 'stop' : 'play'}">${playing ? STOP_ICON : PLAY_ICON}</span>` : '';
  const symbol = spot.direction === 'high' ? ARROW_UP_ICON : ARROW_DOWN_ICON;
  return `<li><button class="take-review-spot" type="button" data-action="review-spot" data-review-spot data-spot-index="${index}" data-spot-direction="${spot.direction}" data-spot-playing="${playing}" aria-current="${model.selectedSpot === index}"${label}>`
    + `<span class="spot-time" data-spot-time>${time}</span><span class="spot-symbol" data-spot-symbol aria-hidden="true">${symbol}</span>`
    + `<span class="spot-text"><span data-spot-name>${escapeHtml(name)}</span> — <span class="spot-word" data-spot-word>${escapeHtml(copy.spotWord(spot.step, spot.direction))}</span></span>${play}</button></li>`;
}

function longNotesMarkup(model: TakeReviewModel): string {
  const notes = model.review.longNotes;
  if (!notes) {
    return '';
  }
  const copy = takeReviewCopy(model.locale);
  // Rows in the columns of the spot rows: the mark sits under the spot symbols, a check only when every long note held.
  const row = (mark: string, kind: string, text: string, attribute: string) => `<li class="take-review-note-row"><span class="spot-time"></span><span class="note-mark" data-note-mark="${kind}" aria-hidden="true">${mark}</span><p ${attribute}>${escapeHtml(text)}</p></li>`;
  const steady = notes.steady === notes.counted ? row(CHECK_ICON, 'steady', copy.longNotes(notes.counted, notes.steady), 'data-review-long-notes') : row(DOT_ICON, 'mixed', copy.longNotes(notes.counted, notes.steady), 'data-review-long-notes');
  const droop = notes.firstDroop ? row(ARROW_DOWN_ICON, 'droop', copy.droop(formatReviewTime(notes.firstDroop.offsetSec)), 'data-review-droop') : '';
  return `<ul class="take-review-long-notes">${steady}${droop}</ul>`;
}

function actionsMarkup(model: TakeReviewModel): string {
  if (!model.actions) {
    return '';
  }
  const copy = takeReviewCopy(model.locale);
  const spot = model.review.spots[model.selectedSpot];
  const practice = spot
    ? `<button class="button button-secondary" type="button" data-action="review-practice-spot">${escapeHtml(copy.practiceSpot(formatReviewTime(spot.offsetSec)))}</button>`
    : '';
  const compare = model.canCompare && !model.review.shortVoice ? compareButtonMarkup(model.locale) : '';
  const pair = practice || compare ? `<div class="take-review-pair">${practice}${compare}</div>` : '';
  return `<div class="take-review-actions" data-review-actions><button class="button button-primary button-wide" type="button" data-action="review-sing-again">${escapeHtml(copy.singAgain)}</button>${pair}${guideMarkup(model.locale, model.guide ?? null, 'review')}</div>`;
}

function detailsMarkup(model: TakeReviewModel): string {
  const { detail } = model.review;
  if (!detail) {
    return '';
  }
  const copy = takeReviewCopy(model.locale);
  const summary = takeSummaryCopy(model.locale);
  return `<details class="take-review-details" data-review-details${model.detailsOpen ? ' open' : ''}><summary>${escapeHtml(copy.detailsToggle)}</summary>`
    + `<p data-take-summary-on-target>${escapeHtml(summary.onTarget(detail.onTargetPercent))}</p><p data-take-summary-mean>${escapeHtml(summary.meanDeviation(detail.meanDeviationCents))}</p></details>`;
}

function shareMarkup(model: TakeReviewModel): string {
  return model.share ? takeShareMarkup(model.locale, model.share) : '';
}

/** The words and states of the share block for a view; the markup and the in-place patch both read them. */
function shareParts(locale: AppLocale, view: TakeShareView) {
  const share = shareCopy(locale);
  const take = takeShareCopy(locale);
  return {
    label: view.phase === 'idle' ? share.shareAction : share.preparing,
    buttonHidden: view.phase === 'making',
    buttonDisabled: view.phase !== 'idle',
    progress: take.making(view.percent),
    status: view.status === 'saved' ? share.savedVideo : view.status === 'failed' ? share.failed : ''
  };
}

/**
 * The share button of a take with its progress row and status line. While the video is made the button gives way to the
 * progress and the cancel button; the status line is always there, empty, so that a message does not move what is under it.
 */
export function takeShareMarkup(locale: AppLocale, view: TakeShareView): string {
  const parts = shareParts(locale, view);
  const take = takeShareCopy(locale);
  const note = view.firstMinuteOnly ? `<p class="take-share-note" data-take-share-note>${escapeHtml(take.firstMinuteOnly)}</p>` : '';
  return `<div class="take-share" data-take-share data-take-share-phase="${view.phase}">`
    + `<button class="button button-secondary" type="button" data-action="take-share"${parts.buttonHidden ? ' hidden' : ''}${parts.buttonDisabled ? ' disabled' : ''}>${escapeHtml(parts.label)}</button>`
    + `<div class="take-share-making" data-take-share-making${view.phase === 'making' ? '' : ' hidden'}><span class="take-share-progress" data-take-share-progress>${escapeHtml(parts.progress)}</span>`
    + `<button class="button button-quiet" type="button" data-action="take-share-cancel">${escapeHtml(take.cancel)}</button></div>${note}`
    + `<p class="take-share-status" data-take-share-status role="status">${escapeHtml(parts.status)}</p></div>`;
}

/** Moves every share block under the root to the view in place: no block is drawn again, so a status line is read once. */
export function patchTakeShare(root: ParentNode, locale: AppLocale, view: TakeShareView): void {
  const parts = shareParts(locale, view);
  for (const block of root.querySelectorAll<HTMLElement>('[data-take-share]')) {
    block.dataset.takeSharePhase = view.phase;
    const button = block.querySelector<HTMLButtonElement>('[data-action="take-share"]');
    if (button) {
      if (button.textContent !== parts.label) {
        button.textContent = parts.label;
      }
      button.hidden = parts.buttonHidden;
      button.disabled = parts.buttonDisabled;
    }
    const row = block.querySelector<HTMLElement>('[data-take-share-making]');
    if (row) {
      row.hidden = view.phase !== 'making';
    }
    const progress = block.querySelector<HTMLElement>('[data-take-share-progress]');
    if (progress && progress.textContent !== parts.progress) {
      progress.textContent = parts.progress;
    }
    const line = block.querySelector<HTMLElement>('[data-take-share-status]');
    if (line && line.textContent !== parts.status) {
      line.textContent = parts.status;
    }
  }
}
