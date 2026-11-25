import type { PitchShiftFailureReason } from '../audio/pitch-shift';
import type { Segment, SegmentEdge } from '../domain/models';
import { MAX_SAVED_SECTIONS, type SavedSection } from '../domain/sections';
import {
  appSourceCopy as S,
  guideCopy,
  libraryCopy,
  localizeAppCopy,
  keyLabel,
  microphoneGateCopy,
  pitchShiftCapabilityMessage,
  practiceScreenCopy,
  rangeTestCopy,
  sectionCopy,
  takeReviewCopy,
  youtubeCopy,
  type AppLocale
} from '../i18n/catalog';
import type { RecordingButtonState } from '../practice/take-recorder';
import type { YouTubePlayerStatus } from '../youtube/player';
import { bottomSheetMarkup } from './bottom-sheet';
import type { NoteNotation } from './note-notation';
import { laneNowX, pitchAxisLabels, type LaneFrame, type PitchViewport } from './pitch-chart';
import { formatPracticeTime } from './time';

/**
 * Markup and in-place updates of the practice screen (redesign §5-1 R1-1): the top line, the media area, the
 * pitch lane with its overlays, the status line, the transport and the practice sheets. The app composes
 * them; copy is Korean source copy the app localizes after rendering, or already written for the locale.
 */

export type PracticeSheet = 'practice-settings' | 'range' | 'add-song' | 'take-review';
/** What Practice shows: a song, a warm-up, or free sing without a song (redesign §4 R1-4, free sing). */
export type PracticeKind = 'song' | 'warmup' | 'free';
export type PracticeMicrophoneState = 'idle' | 'requesting' | 'ready' | 'denied' | 'failed';
export type PlaybackState = 'idle' | 'playing' | 'paused';

/** The size of the lane chart box in CSS pixels; jsdom and a first render before layout use the default. */
export interface LaneSize {
  width: number;
  height: number;
}

export const DEFAULT_LANE_SIZE: LaneSize = { width: 360, height: 320 };

/**
 * The plotting area inside the lane chart: the left margin holds the axis names, which are longest for the
 * Korean and scientific names together.
 */
export function laneFrameOf(size: LaneSize, locale: AppLocale, notation: NoteNotation): LaneFrame {
  const left = locale !== 'ko' || notation === 'scientific' ? 30 : notation === 'korean' ? 44 : 66;
  return { left, top: 12, width: Math.max(1, size.width - left - 8), height: Math.max(1, size.height - 24) };
}

export function escapeHtml(value: string): string {
  const element = document.createElement('span');
  element.textContent = value;
  return element.innerHTML;
}

export function escapeAttribute(value: string): string {
  return escapeHtml(value).replaceAll('"', '&quot;');
}

/** The back arrow of an icon button that leaves a screen (redesign §4, same-role components). */
export const BACK_ICON = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>';

const ICONS = {
  back: BACK_ICON,
  play: '<path d="M8 5.5v13l10.5-6.5z"/>',
  pause: '<rect x="6.5" y="5" width="4" height="14" rx="1"/><rect x="13.5" y="5" width="4" height="14" rx="1"/>',
  settings: '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/></svg>'
} as const;

/** The top line: the end-practice back button and the song name on one line (redesign §5-1 R1-1). */
export function practiceHeaderMarkup(name: string): string {
  return `<header class="practice-header"><button class="button button-quiet icon-button practice-back" type="button" data-action="open-library" aria-label="${S.endPracticeAction}">${ICONS.back}</button><h1 class="practice-title" data-practice-title data-user-copy>${escapeHtml(name)}</h1></header>`;
}

/**
 * The song media area: the stored waveform when the song has peaks, the range window (A–B) and the playhead
 * over a range bar, the start and end handles over it, and below it the A and B buttons that set an edge at the
 * play position (redesign §5-5 R1-3). The handles sit outside the clipped track, so their hit areas are whole at
 * the song start and end too. Positions are set by updatePracticeMedia, since the content security policy allows
 * no inline style.
 */
export function songMediaMarkup(locale: AppLocale, waveformPeaks: readonly number[], range: Segment | null, temporary = false): string {
  const copy = practiceScreenCopy(locale);
  const peaks = waveformPeaks.length > 0
    ? `<svg class="practice-waveform" data-practice-waveform viewBox="0 0 ${waveformPeaks.length * 4} 48" preserveAspectRatio="none" aria-hidden="true">${waveformPeaks.map((peak, index) => {
      const height = Math.max(2, Math.min(1, Math.max(0, peak)) * 44);
      return `<rect data-waveform-peak x="${index * 4 + 1}" y="${(24 - height / 2).toFixed(1)}" width="2" height="${height.toFixed(1)}" rx="1"/>`;
    }).join('')}</svg>`
    : '';
  return `<section class="practice-media" data-practice-media aria-label="${escapeAttribute(copy.mediaAria)}">${rangeBarMarkup(locale, peaks, range, temporary)}</section>`;
}

/** The range bar of a song: the track with the range window, the playhead and the handles, and the A/B row below. */
function rangeBarMarkup(locale: AppLocale, peaks: string, range: Segment | null, temporary: boolean): string {
  const track = `<div class="practice-media-track">${peaks}<span class="practice-range-bar" aria-hidden="true"></span><span class="practice-range-window" data-practice-range-window aria-hidden="true"></span><span class="practice-playhead" data-practice-playhead aria-hidden="true"></span></div>`;
  if (!range) {
    return `<div class="practice-range-track" data-practice-range-track>${track}</div>`;
  }
  const handles = '<span class="practice-range-handle" data-range-handle="start" aria-hidden="true"></span><span class="practice-range-handle" data-range-handle="end" aria-hidden="true"></span>';
  const sections = sectionCopy(locale);
  const tap = (edge: SegmentEdge, label: string) => `<button class="button button-secondary practice-ab" type="button" data-action="tap-range-${edge}" aria-label="${escapeAttribute(label)}" disabled>${abLabel(range, edge)}</button>`;
  return `<div class="practice-range-track" data-practice-range-track>${track}${handles}</div><div class="practice-ab-row">${tap('start', sections.tapStartLabel)}${tap('end', sections.tapEndLabel)}</div>${temporaryLineMarkup(locale, temporary)}`;
}

/**
 * The line of a temporary range (redesign §6 R3-2): its label and the button that goes back to the original range.
 * It is in the markup whenever the range bar is, hidden while no temporary range hangs.
 */
function temporaryLineMarkup(locale: AppLocale, temporary: boolean): string {
  const copy = takeReviewCopy(locale);
  return `<div class="practice-temporary" data-practice-temporary${temporary ? '' : ' hidden'}><span class="practice-temporary-label" data-temporary-label>${escapeHtml(copy.temporarySection)}</span><button class="button button-secondary practice-temporary-back" type="button" data-action="end-temporary-range">${escapeHtml(copy.backToSection)}</button></div>`;
}

/** Shows or hides the temporary range line, in place. */
export function updatePracticeTemporary(root: HTMLElement, temporary: boolean): void {
  const line = root.querySelector<HTMLElement>('[data-practice-temporary]');
  if (line) {
    line.hidden = !temporary;
  }
}

export interface YouTubeMediaOptions {
  locale: AppLocale;
  /** The range the bar moves; null while the video's length is unknown. */
  range: Segment | null;
  status: YouTubePlayerStatus;
  /** The YouTube search for an MR of the song, made from its source title; null without one. */
  searchUrl: string | null;
  /** A temporary range hangs (redesign §6 R3-2). */
  temporary?: boolean;
}

/**
 * The media area of a YouTube song (redesign §7 R2-1): the place of the player, full width and 16:9 but at least
 * 200 px high, where the app lays the player it keeps across renders, and below it the range bar without a waveform,
 * or while the length is unknown the hint that playing lets a range be chosen. A video that cannot be played shows
 * why and what to do instead of the player.
 */
export function youtubeMediaMarkup(options: YouTubeMediaOptions): string {
  const copy = youtubeCopy(options.locale);
  const showsPlayer = options.status === 'loading' || options.status === 'ready';
  const slot = `<div class="youtube-slot" data-youtube-slot>${showsPlayer ? '' : youtubePanelMarkup(options)}</div>`;
  const bar = options.range
    ? rangeBarMarkup(options.locale, '', options.range, options.temporary ?? false)
    : `<p class="practice-media-hint" data-youtube-range-hint>${escapeHtml(copy.rangeHint)}</p>`;
  return `<section class="practice-media practice-media-youtube" data-practice-media data-youtube-media data-youtube-status="${options.status}" aria-label="${escapeAttribute(practiceScreenCopy(options.locale).mediaAria)}">${slot}${bar}</section>`;
}

/**
 * Why the video does not play, in place of the player (redesign §7 R2-1, blocked videos and errors): YouTube that could not be reached
 * with a retry, or the blocked, removed or failed video with the MR search (or, without a source title, the hint to
 * paste the link again), another link and the student's own file.
 */
function youtubePanelMarkup(options: YouTubeMediaOptions): string {
  const copy = youtubeCopy(options.locale);
  if (options.status === 'unreachable') {
    return `<div class="youtube-panel" data-youtube-panel="unreachable" role="alert"><p class="youtube-panel-message">${escapeHtml(copy.unreachable)}</p><div class="youtube-panel-actions"><button class="button button-primary button-wide" type="button" data-action="retry-youtube-player">${escapeHtml(copy.retry)}</button></div></div>`;
  }
  const message = options.status === 'blocked' ? copy.blocked : options.status === 'removed' ? copy.removed : copy.failed;
  // The search opens outside the app, as the app's other outside links do; Android hands it to the YouTube app.
  const search = options.searchUrl
    ? `<a class="button button-primary button-wide" href="${escapeAttribute(options.searchUrl)}" target="_blank" rel="noopener noreferrer" data-youtube-search>${escapeHtml(copy.searchMr)}</a>`
    : `<p class="youtube-panel-hint" data-youtube-repaste-hint>${escapeHtml(copy.repasteHint)}</p>`;
  return `<div class="youtube-panel" data-youtube-panel="${options.status}" role="alert"><p class="youtube-panel-message">${escapeHtml(message)}</p><div class="youtube-panel-actions">${search}`
    + `<button class="button button-secondary button-wide" type="button" data-action="open-add-song-sheet" aria-haspopup="dialog">${escapeHtml(copy.otherLink)}</button>`
    + `<button class="button button-secondary button-wide" type="button" data-action="pick-song-file">${escapeHtml(copy.practiceWithFile)}</button></div></div>`;
}

/**
 * What the S4a key row of a YouTube song shows (redesign §6 R3-5): the sentence that the key changes with the song's own
 * file, the sentence with "find range" next to it, or the recommended key as a chip that opens the file picker.
 */
export type YouTubeKeyChip =
  | { kind: 'sentence' }
  | { kind: 'find'; disabled: boolean }
  | { kind: 'recommend'; semitones: number };

/** The inside of the key row's slot: the sentence and the chip, or the chip alone. */
export function youtubeKeyContentMarkup(locale: AppLocale, chip: YouTubeKeyChip): string {
  const sentence = `<p class="sheet-hint" data-youtube-key-hint>${escapeHtml(youtubeCopy(locale).keyHint)}</p>`;
  if (chip.kind === 'recommend') {
    return `<button class="button button-secondary key-chip" type="button" data-action="pick-song-file" data-key-chip="youtube-recommend">${escapeHtml(guideCopy(locale).keyChip(chip.semitones))}</button>`;
  }
  if (chip.kind === 'find') {
    return `${sentence}${keyChipMarkup(locale, chip)}`;
  }
  return sentence;
}

/** The S4a line a YouTube song has in place of the key row (redesign §7 R2-1, key; §6 R3-4, R3-5, chip). */
export function youtubeKeyHintRowMarkup(locale: AppLocale, chip: YouTubeKeyChip = { kind: 'sentence' }): string {
  return `<div class="sheet-row" data-sheet-row="key"><span class="sheet-row-title">${S.keyLabel}</span><div class="youtube-key-slot" data-youtube-key-slot>${youtubeKeyContentMarkup(locale, chip)}</div></div>`;
}

/** Shows the key row of a YouTube song in the open sheet; nothing happens while S4a is not open. */
export function updateYouTubeKeyRow(root: ParentNode, locale: AppLocale, chip: YouTubeKeyChip): void {
  const slot = root.querySelector<HTMLElement>('[data-youtube-key-slot]');
  if (!slot) {
    return;
  }
  const markup = youtubeKeyContentMarkup(locale, chip);
  if (slot.innerHTML !== markup) {
    slot.innerHTML = markup;
  }
}

/** The phase of the release of a take's guide in S4a: asking, writing, or failed. */
export type GuideReleasePhase = 'idle' | 'confirm' | 'saving' | 'failed';

/**
 * The S4a row of a YouTube song whose current range holds a note made from a take (redesign §6 R3-5, release): the
 * line "guide: my take" with the release button, the question before it, and the line that it could not be saved.
 */
export function guideReleaseRowMarkup(locale: AppLocale, phase: GuideReleasePhase | null): string {
  if (phase === null) {
    return '';
  }
  const copy = guideCopy(locale);
  const disabled = phase === 'saving' ? ' disabled' : '';
  const failed = phase === 'failed' ? escapeHtml(copy.saveFailed) : '';
  const dialog = phase === 'confirm'
    ? `<section class="confirm-dialog guide-dialog" role="alertdialog" aria-modal="true" aria-labelledby="guide-release-title" data-guide-release-dialog><h2 id="guide-release-title">${escapeHtml(copy.releaseQuestion)}</h2>`
      + `<div class="dialog-actions"><button class="button button-secondary" type="button" data-action="cancel-guide-release">${escapeHtml(copy.releaseNo)}</button>`
      + `<button class="button button-primary" type="button" data-action="confirm-guide-release">${escapeHtml(copy.releaseYes)}</button></div></section>`
    : '';
  return `<div class="sheet-row guide-release-row" data-sheet-row="guide" data-guide-release-row><p class="sheet-hint guide-release-line">${escapeHtml(copy.releaseRow)} · `
    + `<button class="button button-quiet guide-release-button" type="button" data-action="release-guide"${disabled}>${escapeHtml(copy.releaseButton)}</button></p>`
    + `<p class="take-guide-message" data-guide-release-message role="status">${failed}</p>${dialog}</div>`;
}

/** Shows the release row in the open sheet, or takes it away; nothing happens while S4a is not open. */
export function updateGuideReleaseRow(root: ParentNode, locale: AppLocale, phase: GuideReleasePhase | null): void {
  const slot = root.querySelector<HTMLElement>('[data-guide-release-slot]');
  if (!slot) {
    return;
  }
  const markup = guideReleaseRowMarkup(locale, phase);
  if (slot.innerHTML !== markup) {
    slot.innerHTML = markup;
  }
}

/**
 * The S4a tempo choices of a YouTube song: only the rates its player offers from 0.5 to 1 (redesign §7 R2-1, tempo),
 * the one in use pressed. Until the player is ready only the tempo in use shows.
 */
export function youtubeTempoRowMarkup(locale: AppLocale, rates: readonly number[], percent: number): string {
  const percents = rates.length > 0 ? rates.map((rate) => Math.round(rate * 100)) : [percent];
  const shown = youtubeTempoShown(percents, percent);
  const choices = percents.map((choice) => `<button class="theme-option" type="button" data-action="set-tempo-rate" data-tempo-percent="${choice}" data-sheet-control="tempo-${choice}" aria-pressed="${choice === shown}"${rates.length > 0 ? '' : ' disabled'}>${choice}%</button>`).join('');
  return `<div class="sheet-row" data-sheet-row="tempo"><span class="sheet-row-title">${S.tempoLabel}</span><div class="theme-options youtube-tempo-options" role="group" aria-label="${escapeAttribute(youtubeCopy(locale).tempoChoices)}" data-youtube-tempo>${choices}</div></div>`;
}

/** The YouTube tempo choice shown in use: a saved tempo the player does not offer plays at 100% (redesign §7 R2-1, tempo). */
function youtubeTempoShown(percents: readonly number[], percent: number): number {
  return percents.includes(percent) ? percent : 100;
}

/** Marks the tempo in use among the YouTube tempo choices, in place. */
export function updateYouTubeTempo(root: HTMLElement, percent: number): void {
  const choices = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-action="set-tempo-rate"]'));
  const shown = youtubeTempoShown(choices.map((choice) => Number(choice.dataset.tempoPercent)), percent);
  for (const choice of choices) {
    choice.setAttribute('aria-pressed', String(Number(choice.dataset.tempoPercent) === shown));
  }
}

/** The text of the A or B button: the letter and the edge time, without a leading zero minute digit. */
function abLabel(range: Segment, edge: SegmentEdge): string {
  return `${edge === 'start' ? 'A' : 'B'} ${compactTime(edge === 'start' ? range.startSec : range.endSec)}`;
}

/** Whether the A and B buttons can be tapped: only while the song sounds (redesign §5-5 R1-3). */
export function updateAbButtons(root: HTMLElement, enabled: boolean): void {
  for (const button of root.querySelectorAll<HTMLButtonElement>('[data-action="tap-range-start"], [data-action="tap-range-end"]')) {
    button.disabled = !enabled;
  }
}

/** The warm-up media area: the pass and the target note now, no waveform (redesign §5-1 R1-1). */
export function warmupMediaMarkup(locale: AppLocale): string {
  const copy = practiceScreenCopy(locale);
  return `<section class="practice-media practice-media-warmup" data-practice-media><span class="practice-stage"></span><p class="warmup-target"><span>${escapeHtml(copy.warmupTargetLabel)}</span> <strong data-target-note>${S.waiting}</strong></p></section>`;
}

/**
 * Places the range window, the handles and the playhead as shares of the source length, and writes the edges on
 * the A and B buttons.
 */
export function updatePracticeMedia(root: HTMLElement, range: Segment | null, playheadSec: number | null): void {
  const windowBox = root.querySelector<HTMLElement>('[data-practice-range-window]');
  const playhead = root.querySelector<HTMLElement>('[data-practice-playhead]');
  if (!range || range.sourceDurationSec <= 0) {
    return;
  }
  const share = (sec: number) => `${Number(((Math.max(0, Math.min(range.sourceDurationSec, sec)) / range.sourceDurationSec) * 100).toFixed(3))}%`;
  if (windowBox) {
    windowBox.style.left = share(range.startSec);
    windowBox.style.width = `${Number((((range.endSec - range.startSec) / range.sourceDurationSec) * 100).toFixed(3))}%`;
  }
  if (playhead) {
    playhead.style.left = share(playheadSec ?? range.startSec);
  }
  for (const edge of ['start', 'end'] as const) {
    root.querySelector<HTMLElement>(`[data-range-handle="${edge}"]`)?.style.setProperty('--handle-at', share(edge === 'start' ? range.startSec : range.endSec));
    const tap = root.querySelector<HTMLElement>(`[data-action="tap-range-${edge}"]`);
    if (tap) {
      tap.textContent = abLabel(range, edge);
    }
  }
}

export interface PracticeLaneOptions {
  locale: AppLocale;
  laneSize: LaneSize;
  frame: LaneFrame;
  axis: string;
  axisKey: string;
  /** The warm-up target lane slot, or '' for a song. */
  targetLane: string;
  /** Whether the reference line and its upcoming blocks are drawn. */
  drawsReference: boolean;
  /** Whether the estimated-reference badge is shown: an automatic-analysis reference that is shown. */
  estimateBadge: boolean;
  microphone: PracticeMicrophoneState;
}

/**
 * The pitch lane: the heading with the big current note, the estimate badge beside it and the verdict, the chart
 * below it with the now line at two thirds, the rest display in its centre and, until the microphone is ready, the
 * microphone gate.
 */
export function practiceLaneMarkup(options: PracticeLaneOptions): string {
  const copy = practiceScreenCopy(options.locale);
  const nowX = laneNowX(options.frame).toFixed(2);
  const badge = options.estimateBadge ? estimateBadgeMarkup(options.locale) : '';
  const reference = options.drawsReference ? '<g data-reference-curve></g><g data-reference-blocks></g>' : '';
  const chart = `<div class="lane-chart-box" data-lane-chart-box><svg class="live-pitch-chart" data-lane-chart viewBox="0 0 ${options.laneSize.width} ${options.laneSize.height}" role="img" aria-label="${escapeAttribute(copy.laneAria)}"><g data-pitch-axis data-axis-viewport="${options.axisKey}">${options.axis}</g>${options.targetLane}${reference}<g data-live-curve></g><line class="lane-now" data-lane-now x1="${nowX}" x2="${nowX}" y1="${options.frame.top}" y2="${options.frame.top + options.frame.height}"/></svg></div>`;
  const rest = '<div class="lane-rest" data-rest-countdown hidden aria-live="polite"><strong class="lane-rest-note" data-rest-first-note hidden></strong><p data-rest-label></p></div>';
  return `<section class="practice-lane" data-practice-lane><div class="lane-heading"><div class="lane-note-row"><strong class="lane-note" data-live-note>${S.notDetected}</strong>${badge}</div><span class="status-pill" data-live-status>${S.waitingForInput}</span></div>${chart}${rest}${microphoneGateMarkup(options.locale, options.microphone)}</section>`;
}

function estimateBadgeMarkup(locale: AppLocale): string {
  return `<span class="lane-badge" data-reference-estimate-badge>${escapeHtml(practiceScreenCopy(locale).estimateBadge)}</span>`;
}

/**
 * Shows or hides the reference line, its upcoming blocks and the estimate badge of a drawn lane in place. A reference
 * that arrives while practising (redesign §4 R1-4, automatic reference) changes only these, so an open sheet keeps its
 * fields, focus and composition.
 */
export function updateLaneReference(root: HTMLElement, locale: AppLocale, drawsReference: boolean, estimateBadge: boolean): void {
  const noteRow = root.querySelector<HTMLElement>('[data-practice-lane] .lane-note-row');
  const badge = noteRow?.querySelector('[data-reference-estimate-badge]') ?? null;
  if (!estimateBadge) {
    badge?.remove();
  } else if (noteRow && !badge) {
    noteRow.insertAdjacentHTML('beforeend', estimateBadgeMarkup(locale));
  }
  const chart = root.querySelector<SVGSVGElement>('[data-practice-lane] [data-lane-chart]');
  const curve = chart?.querySelector('[data-reference-curve]') ?? null;
  if (!drawsReference) {
    curve?.remove();
    chart?.querySelector('[data-reference-blocks]')?.remove();
    return;
  }
  const liveCurve = chart?.querySelector('[data-live-curve]') ?? null;
  if (chart && liveCurve && !curve) {
    // The reference draws behind the live curve, as in the markup.
    for (const name of ['data-reference-curve', 'data-reference-blocks']) {
      const group = chart.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'g');
      group.setAttribute(name, '');
      chart.insertBefore(group, liveCurve);
    }
  }
}

function microphoneGateMarkup(locale: AppLocale, state: PracticeMicrophoneState): string {
  if (state === 'ready') {
    return '';
  }
  const requesting = state === 'requesting' || state === 'idle';
  const copy = microphoneGateCopy(locale, requesting ? 'requesting' : state === 'denied' ? 'denied' : 'failed');
  const action = requesting
    ? `<span class="status-pill">${escapeHtml(copy.busy)}</span>`
    : `<button class="button button-primary" type="button" data-action="retry-microphone">${escapeHtml(copy.retry)}</button>`;
  return `<div class="lane-gate" data-microphone-gate aria-live="polite" aria-label="${escapeAttribute(copy.stage)}"><p class="kicker">${escapeHtml(copy.kicker)}</p><h2>${escapeHtml(copy.title)}</h2><p>${escapeHtml(copy.description)}</p>${action}</div>`;
}

/**
 * The axis of a pitch chart: a line per semitone across the plot and the natural notes named at its left
 * edge in the notation of the screen.
 */
export function pitchAxisMarkup(viewport: PitchViewport, frame: LaneFrame, noteName: (midi: number) => string): string {
  const span = viewport.highMidi - viewport.lowMidi;
  const yOf = (midi: number) => frame.top + frame.height - (frame.height * (midi - viewport.lowMidi)) / span;
  const right = frame.left + frame.width;
  const ticks = Array.from({ length: span + 1 }, (_, index) => {
    const midi = viewport.lowMidi + index;
    const y = yOf(midi).toFixed(1);
    return `<line data-pitch-semitone-tick="${midi}" x1="${frame.left}" x2="${right.toFixed(1)}" y1="${y}" y2="${y}" stroke="currentColor" opacity="${index % 12 === 0 ? '.34' : '.12'}"/>`;
  }).join('');
  const labels = pitchAxisLabels(viewport)
    .filter((label) => label.midi >= viewport.lowMidi && label.midi <= viewport.highMidi)
    .map((label) => `<text data-pitch-octave-label="${label.note}" x="0" y="${(yOf(label.midi) + 4).toFixed(1)}" fill="currentColor">${escapeHtml(noteName(label.midi))}</text>`)
    .join('');
  return `${ticks}${labels}`;
}

export interface PracticeTransportOptions {
  locale: AppLocale;
  kind: PracticeKind;
  /** The song range the section button shows; null when the range cannot be moved. */
  range: Segment | null;
  playbackState: PlaybackState;
  microphone: PracticeMicrophoneState;
  recordingActive: boolean;
  /** What the record button shows (redesign §6 R3-1); without it, an active recording is 'recording' and none is 'idle'. */
  recordingState?: RecordingButtonState;
  /** The recording is starting or ending: the record button takes no press. */
  recordingBusy?: boolean;
  /** The song's video cannot be played (redesign §7 R2-1, blocked videos and errors): play takes no press. */
  songUnplayable?: boolean;
  /** The recording mode is the camera: the record button says "recording" as a video one (redesign §6, the video wording amendment). */
  video?: boolean;
}

/** Whether the state is a recording that runs: the record mode ('on') is not one (redesign §6 R3-1 record mode amendment). */
export function isRecordingRunning(state: RecordingButtonState): boolean {
  return state === 'recording' || state === 'take-recording';
}

/**
 * Whether the record button takes no press: while the recording starts or ends, and, from idle, until the microphone
 * is ready. The record mode can always be turned off, and a running recording saved.
 */
export function recordButtonDisabled(state: RecordingButtonState, busy: boolean, microphone: PracticeMicrophoneState): boolean {
  return busy || (state === 'idle' && microphone !== 'ready');
}

/**
 * The spoken name (Korean source copy) and the label of the record button for a state. A song's button is the switch
 * of the record mode (redesign §6 R3-1 record mode amendment); free singing and the warm-ups start and save a recording.
 * With the camera as the recording mode the button says "recording" as a video one (redesign §6, the video wording amendment).
 */
function recordButtonCopy(state: RecordingButtonState, copy: ReturnType<typeof practiceScreenCopy>, modeSwitch: boolean, video: boolean): { action: string; label: string } {
  const turnOff = video ? S.turnRecordingOffVideoAction : S.turnRecordingOffAction;
  const recordingLabel = video ? copy.recordingVideoLabel : copy.recordingLabel;
  switch (state) {
    case 'on':
      return { action: turnOff, label: video ? copy.recordOnVideoLabel : copy.recordOnLabel };
    case 'take-recording':
      return { action: turnOff, label: recordingLabel };
    case 'recording':
      return { action: video ? S.saveRecordingVideoAction : S.saveRecordingAction, label: recordingLabel };
    case 'idle': {
      const start = video ? S.startRecordingVideoAction : S.startRecordingAction;
      const turnOn = video ? S.turnRecordingOnVideoAction : S.turnRecordingOnAction;
      return { action: modeSwitch ? turnOn : start, label: video ? copy.recordVideoLabel : copy.recordLabel };
    }
  }
}

/** Whether the record mode is on: the switch of a song's record button is pressed then. */
function recordModePressed(state: RecordingButtonState): boolean {
  return state === 'on' || state === 'take-recording';
}

/**
 * The transport fixed at the bottom (redesign §5-1 R1-1): the section button (song only) with A–B and the
 * repetition, play/pause, record with its running state, and the practice settings; free sing has only record and
 * the settings (redesign §4 R1-4). Play and a new recording wait for the microphone; a running recording can always
 * be saved.
 */
export function practiceTransportMarkup(options: PracticeTransportOptions): string {
  const copy = practiceScreenCopy(options.locale);
  const microphoneWait = options.microphone === 'ready' ? '' : ' disabled';
  const playWait = options.songUnplayable ? ' disabled' : microphoneWait;
  const recordingState = options.recordingState ?? (options.recordingActive ? 'recording' : 'idle');
  const recordWait = recordButtonDisabled(recordingState, options.recordingBusy ?? false, options.microphone) ? ' disabled' : '';
  const modeSwitch = options.kind === 'song';
  const recordCopy = recordButtonCopy(recordingState, copy, modeSwitch, options.video ?? false);
  const pressed = modeSwitch ? ` aria-pressed="${recordModePressed(recordingState)}"` : '';
  const section = options.kind === 'song'
    ? `<button class="transport-button transport-section" type="button" data-action="open-range-sheet" aria-haspopup="dialog"${options.range ? '' : ' disabled'}><span class="visually-hidden">${escapeHtml(copy.sectionLabel)}</span><span class="transport-range" data-transport-range>${options.range ? rangeText(options.range) : ''}</span><span class="practice-stage"></span></button>`
    : '<span class="transport-spacer" aria-hidden="true"></span>';
  const songState = options.kind === 'song' ? ` data-playback-state="${options.playbackState}"` : '';
  const play = `<button class="transport-play" type="button" data-action="toggle-playback"${songState}${playWait}><svg class="transport-icon" data-transport-icon viewBox="0 0 24 24" width="28" height="28" fill="currentColor" aria-hidden="true">${options.kind === 'song' && options.playbackState === 'playing' ? ICONS.pause : ICONS.play}</svg><span class="visually-hidden" data-transport-label>${playbackLabel(options.kind, options.playbackState)}</span></button>`;
  const record = `<button class="transport-button transport-record" type="button" data-action="toggle-recording" data-recording-active="${isRecordingRunning(recordingState)}" data-recording-state="${recordingState}" aria-label="${recordCopy.action}"${pressed}${recordWait}><span class="record-indicator" aria-hidden="true"></span><span class="transport-label" aria-hidden="true">${escapeHtml(recordCopy.label)}</span></button>`;
  const settings = `<button class="transport-button" type="button" data-action="open-practice-settings" aria-haspopup="dialog">${ICONS.settings}<span class="transport-label">${escapeHtml(copy.settingsLabel)}</span></button>`;
  if (options.kind === 'free') {
    return `<nav class="practice-transport practice-transport-free" data-practice-transport aria-label="${escapeAttribute(copy.transportLabel)}">${record}${settings}</nav>`;
  }
  return `<nav class="practice-transport" data-practice-transport aria-label="${escapeAttribute(copy.transportLabel)}">${section}${play}${record}${settings}</nav>`;
}

/** The A–B times of a range as the section button shows them, without a leading zero minute digit ("0:48.2"). */
export function rangeText(range: Pick<Segment, 'startSec' | 'endSec'>): string {
  return `${compactTime(range.startSec)}–${compactTime(range.endSec)}`;
}

function compactTime(sec: number): string {
  return formatPracticeTime(sec).replace(/^0(?=\d:)/, '');
}

function playbackLabel(kind: PracticeKind, state: PlaybackState): string {
  if (kind === 'warmup') {
    return S.playReferenceAction;
  }
  return state === 'playing' ? S.pause : state === 'paused' ? S.resume : S.play;
}

/** Shows the song transport's state: the pause icon while playing, play otherwise, and its spoken label. */
export function updateTransportPlayback(root: HTMLElement, state: PlaybackState, locale: AppLocale): void {
  const button = root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"][data-playback-state]');
  if (!button) {
    return;
  }
  button.dataset.playbackState = state;
  const icon = button.querySelector('[data-transport-icon]');
  if (icon) {
    icon.innerHTML = state === 'playing' ? ICONS.pause : ICONS.play;
  }
  const label = button.querySelector('[data-transport-label]');
  if (label) {
    label.textContent = localizeAppCopy(locale, playbackLabel('song', state));
  }
}

/**
 * Shows the record button's state (a boolean is the old active or idle) and locks the recording mode in S4a unless the
 * recorder is idle. A control that held focus hands it to the sheet's close button. With the camera as the recording
 * mode (`video`) the button says "recording" as a video one.
 */
export function updateRecordingControls(root: HTMLElement, state: RecordingButtonState | boolean, locale: AppLocale, video = false): void {
  const buttonState: RecordingButtonState = typeof state === 'boolean' ? (state ? 'recording' : 'idle') : state;
  const button = root.querySelector<HTMLButtonElement>('[data-action="toggle-recording"]');
  if (button) {
    // Only a song's button has the switch's pressed state (redesign §6 R3-1 record mode amendment).
    const modeSwitch = button.hasAttribute('aria-pressed');
    const copy = recordButtonCopy(buttonState, practiceScreenCopy(locale), modeSwitch, video);
    button.dataset.recordingActive = String(isRecordingRunning(buttonState));
    button.dataset.recordingState = buttonState;
    if (modeSwitch) {
      button.setAttribute('aria-pressed', String(recordModePressed(buttonState)));
    }
    button.setAttribute('aria-label', localizeAppCopy(locale, copy.action));
    const label = button.querySelector('.transport-label');
    if (label) {
      label.textContent = copy.label;
    }
  }
  const locked = buttonState !== 'idle';
  for (const control of root.querySelectorAll<HTMLButtonElement>('[data-action="set-recording-mode"]')) {
    const hadFocus = control === root.ownerDocument.activeElement;
    control.disabled = locked;
    if (hadFocus && locked) {
      control.closest('[data-sheet]')?.querySelector<HTMLElement>('[data-sheet-control="close"]')?.focus();
    }
  }
}

export interface PracticeSettingsSheetOptions {
  locale: AppLocale;
  kind: PracticeKind;
  /** The key, tempo and repeat rows of a song, already built by the app; '' for a warm-up. */
  songRows: string;
  showReference: boolean;
  graphRange: string;
  recordingMode: 'audio' | 'camera';
  recordingActive: boolean;
  /** Whether the recording mode is locked (the recorder is not idle); without it, a running recording locks it. */
  recordingLocked?: boolean;
  /** The progress text of the song's running reference analysis, or null when none runs. */
  referenceProgress: string | null;
  /** Default true: a song has the row that makes its reference again; a YouTube song has none. */
  referenceRerun?: boolean;
}

/**
 * S4a (redesign §5-1 R1-1, §4 R1-4): key, tempo and repeats for a song, then the reference display, for a song the
 * button that makes its reference again, the graph range and the recording mode. The song name is renamed in My
 * songs.
 */
export function practiceSettingsSheetMarkup(options: PracticeSettingsSheetOptions): string {
  const copy = practiceScreenCopy(options.locale);
  const reference = `<div class="sheet-row sheet-row-inline" data-sheet-row="reference"><div><span class="sheet-row-title" id="reference-display-title">${escapeHtml(copy.referenceDisplayLegend)}</span><p class="sheet-hint">${escapeHtml(copy.referenceDisplayHint)}</p></div><button class="sheet-switch" type="button" role="switch" aria-checked="${options.showReference}" aria-labelledby="reference-display-title" data-action="toggle-reference-display" data-sheet-control="reference"><span class="sheet-switch-thumb" aria-hidden="true"></span></button></div>`;
  const graph = `<div class="sheet-row" data-sheet-row="graph-range"><span class="sheet-row-title">${escapeHtml(copy.graphRangeLegend)}</span>${options.graphRange}</div>`;
  const lockedRecorder = options.recordingLocked ?? options.recordingActive;
  const locked = lockedRecorder ? ' disabled' : '';
  const modeButton = (mode: 'audio' | 'camera', label: string) => `<button class="theme-option" type="button" data-action="set-recording-mode" data-recording-mode="${mode}" data-sheet-control="recording-mode-${mode}" aria-pressed="${options.recordingMode === mode}"${locked}>${label}</button>`;
  const recording = `<div class="sheet-row" data-sheet-row="recording-mode"><span class="sheet-row-title">${S.recordingModeLegend}</span><div class="theme-options" role="group" aria-label="${S.recordingModeLegend}">${modeButton('audio', S.voicePlusPitchOption)}${modeButton('camera', S.includeCameraOption)}</div><p class="sheet-hint">${options.recordingMode === 'audio' ? S.audioModeHint : S.cameraModeHint}</p></div>`;
  const rerun = options.kind === 'song' && options.referenceRerun !== false ? referenceRerunRowMarkup(options.locale, options.referenceProgress) : '';
  return bottomSheetMarkup({
    id: 'practice-settings',
    title: escapeHtml(copy.settingsSheetTitle),
    closeLabel: escapeAttribute(copy.closeSheet),
    body: `${practiceFailureLineMarkup('sheet')}${options.kind === 'song' ? options.songRows : ''}${reference}${rerun}${graph}${recording}`
  });
}

/** The S4a row that makes the song's reference again; while an analysis runs it is off and shows the progress. */
function referenceRerunRowMarkup(locale: AppLocale, progress: string | null): string {
  return `<div class="sheet-row" data-sheet-row="reference-rerun"><button class="button button-secondary button-wide" type="button" data-action="rerun-reference-analysis" data-sheet-control="reference-rerun"${progress === null ? '' : ' disabled'}>${escapeHtml(libraryCopy(locale).rerunReference)}</button><p class="sheet-hint" data-rerun-progress aria-live="polite">${escapeHtml(progress ?? '')}</p></div>`;
}

/** Shows the running reference analysis in S4a in place, so an open sheet keeps its focus. */
export function updateReferenceRerun(root: HTMLElement, progress: string | null): void {
  const button = root.querySelector<HTMLButtonElement>('[data-action="rerun-reference-analysis"]');
  if (button) {
    button.disabled = progress !== null;
  }
  const line = root.querySelector<HTMLElement>('[data-rerun-progress]');
  if (line) {
    line.textContent = progress ?? '';
  }
}

/** The S4a chip next to the key (redesign §6 R3-4): the recommended key, or the way to find the range it needs. */
export type KeyChipState =
  | { kind: 'none' }
  | { kind: 'find'; disabled: boolean }
  | { kind: 'recommend'; semitones: number; pressed: boolean; disabled: boolean };

export interface KeyRowOptions {
  locale: AppLocale;
  semitoneText: string;
  pitchShiftEnabled: boolean;
  pitchShiftReason: PitchShiftFailureReason | null;
  chip?: KeyChipState;
}

/** The chip as the key row holds it: the recommended key applies it, a pressed one is the key now, the find chip opens S10. */
export function keyChipMarkup(locale: AppLocale, chip: KeyChipState): string {
  const copy = rangeTestCopy(locale);
  if (chip.kind === 'none') {
    return '';
  }
  if (chip.kind === 'find') {
    return `<button class="button button-secondary key-chip" type="button" data-action="open-range-test" data-range-origin="practice" data-key-chip="find"${chip.disabled ? ' disabled' : ''}>${escapeHtml(copy.findChip)}</button>`;
  }
  const pressed = chip.pressed ? ' key-chip-pressed' : '';
  return `<button class="button button-secondary key-chip${pressed}" type="button" data-action="apply-recommended-key" data-key-chip="recommend" data-recommended-key="${chip.semitones}" aria-pressed="${chip.pressed}" aria-label="${escapeAttribute(copy.recommendChipLabel(keyLabel(locale, chip.semitones)))}"${chip.disabled ? ' disabled' : ''}>${escapeHtml(copy.recommendChip(chip.semitones))}</button>`;
}

/** Shows the chip in the open key row; nothing happens while S4a is not open. */
export function updateKeyChip(root: ParentNode, locale: AppLocale, chip: KeyChipState): void {
  const slot = root.querySelector<HTMLElement>('[data-key-chip-slot]');
  if (!slot) {
    return;
  }
  const markup = keyChipMarkup(locale, chip);
  if (slot.innerHTML !== markup) {
    slot.innerHTML = markup;
  }
}

/** The S4a key row: −12…+12 from the next repetition, the pending key, and on a low-memory device why it is off. */
export function keyRowMarkup(options: KeyRowOptions): string {
  const copy = practiceScreenCopy(options.locale);
  const disabled = options.pitchShiftEnabled ? '' : ' disabled';
  const capability = !options.pitchShiftEnabled && options.pitchShiftReason
    ? `<p class="capability-message">${escapeHtml(pitchShiftCapabilityMessage(options.locale, options.pitchShiftReason))}</p>`
    : '';
  return `<div class="sheet-row" data-sheet-row="key"><span class="sheet-row-title">${S.keyLabel}</span><div class="practice-key-stepper" role="group" aria-label="${S.currentKeyControls}"><button class="button button-secondary key-stepper-button" type="button" data-action="shift-down" data-sheet-control="key-down" aria-label="${S.lowerKeyAction}"${disabled}>−</button><output data-practice-key>${escapeHtml(options.semitoneText)}</output><button class="button button-secondary key-stepper-button" type="button" data-action="shift-up" data-sheet-control="key-up" aria-label="${S.raiseKeyAction}"${disabled}>+</button><button class="button button-quiet key-reset" type="button" data-action="reset-key" data-sheet-control="key-reset">${S.originalKey}</button></div><p class="sheet-hint">${escapeHtml(copy.keyHint)}</p><p class="sheet-pending" data-key-pending hidden></p><div class="key-chip-slot" data-key-chip-slot>${keyChipMarkup(options.locale, options.chip ?? { kind: 'none' })}</div>${capability}</div>`;
}

/** Shows the key a song will change to once its render is ready, while it plays at another one. */
export function updateKeyPending(root: HTMLElement, pending: string | null): void {
  const line = root.querySelector<HTMLElement>('[data-key-pending]');
  if (line) {
    line.hidden = pending === null;
    line.textContent = pending ?? '';
  }
}

/** The S4a rows: a group of controls under its title. */
export function sheetRowMarkup(row: string, title: string, controls: string): string {
  return `<div class="sheet-row" data-sheet-row="${row}"><span class="sheet-row-title">${title}</span>${controls}</div>`;
}

/**
 * The range sheet S4b (redesign §5-5 R1-3): from the top the saved section chips, the current section card, the
 * ±0.1 s fine-tune of the start and the end and the A/B hint; at the bottom, kept in view (§4 R1-6), the sheet's
 * failure line and the row that saves the current range. The chips, the card and the save row are filled in by the
 * app.
 */
export function rangeSheetMarkup(locale: AppLocale, rangeControls: string): string {
  const copy = practiceScreenCopy(locale);
  const sections = sectionCopy(locale);
  return bottomSheetMarkup({
    id: 'range',
    title: escapeHtml(copy.rangeSheetTitle),
    closeLabel: escapeAttribute(copy.closeSheet),
    body: `<div class="section-chips" data-section-chips role="group" aria-label="${escapeAttribute(sections.chipsLabel)}"></div><div class="section-card" data-section-card></div>${rangeControls}<p class="sheet-hint" data-section-tap-hint>${escapeHtml(sections.tapHint)}</p>`
      + '<div class="range-sheet-footer" data-range-sheet-footer><p class="practice-range-message" data-practice-range-message data-failure-line role="status" hidden></p><div class="section-save" data-section-save hidden></div></div>'
  });
}

/** A failure line of Practice: on the screen, apart from the status line, and mirrored in each open sheet. */
export function practiceFailureLineMarkup(placement: 'screen' | 'sheet'): string {
  return placement === 'screen'
    ? '<p class="practice-failure" data-practice-failure data-failure-line role="status" hidden></p>'
    : '<p class="practice-range-message" data-failure-line role="status" hidden></p>';
}

/** What the range sheet shows of the saved sections for the current range. */
export interface SectionPanelState {
  locale: AppLocale;
  sections: readonly SavedSection[];
  /** The current range, compared with the sections at millisecond precision. */
  range: Segment;
  /** The first saved section equal to the current range, if any. */
  matched: SavedSection | null;
  /** The name and memo typed in the card and not saved yet, and the name typed in the save row. */
  nameDraft: string | null;
  memoDraft: string | null;
  newNameDraft: string;
  /** The name a section saved without one gets now. */
  defaultName: string;
  /** Whether the delete button asks to confirm. */
  confirmingDelete: boolean;
}

/** The saved section chips: name and times, the one equal to the current range pressed. */
export function sectionChipsMarkup(state: SectionPanelState): string {
  return state.sections.map((section, index) => `<button class="section-chip" type="button" data-action="select-section" data-section-id="${escapeAttribute(section.id)}" data-sheet-control="section-chip-${index}" aria-pressed="${section === state.matched}"><span class="section-chip-name" data-user-copy>${escapeHtml(section.name)}</span><small>${rangeText(section)}</small></button>`).join('');
}

/**
 * The current section card: a matching section's name and memo fields and its delete button, or that the range is
 * unsaved; both with the range times and length. The fields count no length themselves: a browser's maxlength
 * counts UTF-16 units, and names are counted in code points when they are saved.
 */
export function sectionCardMarkup(state: SectionPanelState): string {
  const copy = sectionCopy(state.locale);
  const times = `<p class="section-times" data-section-times>${rangeText(state.range)} · ${escapeHtml(copy.length((state.range.endSec - state.range.startSec).toFixed(1)))}</p>`;
  if (!state.matched) {
    return `<strong class="section-card-title">${escapeHtml(copy.unsavedRange)}</strong>${times}`;
  }
  const name = state.nameDraft ?? state.matched.name;
  const memo = state.memoDraft ?? state.matched.memo;
  return `<input class="sheet-title-input section-name-input" name="section-name" data-sheet-control="section-name" aria-label="${escapeAttribute(copy.nameLabel)}" value="${escapeAttribute(name)}">${times}<input class="sheet-title-input" name="section-memo" data-sheet-control="section-memo" aria-label="${escapeAttribute(copy.memoLabel)}" placeholder="${escapeAttribute(copy.memoLabel)}" value="${escapeAttribute(memo)}"><button class="button button-quiet section-delete" type="button" data-action="delete-section" data-sheet-control="section-delete" data-confirming="${state.confirmingDelete}">${escapeHtml(state.confirmingDelete ? copy.deleteConfirm : copy.deleteAction)}</button>`;
}

/** The row that saves the current range: a name field with the default name and save, off when 20 are saved. */
export function sectionSaveRowMarkup(state: SectionPanelState): string {
  const copy = sectionCopy(state.locale);
  const full = state.sections.length >= MAX_SAVED_SECTIONS;
  const limit = full ? `<p class="sheet-hint" data-section-limit>${escapeHtml(copy.limitReached)}</p>` : '';
  return `<div class="section-save-fields"><input class="sheet-title-input" name="section-new-name" data-sheet-control="section-new-name" aria-label="${escapeAttribute(copy.nameLabel)}" placeholder="${escapeAttribute(state.defaultName)}" value="${escapeAttribute(state.newNameDraft)}"><button class="button button-primary" type="button" data-action="save-section" data-sheet-control="section-save"${full ? ' disabled' : ''}>${escapeHtml(copy.saveAction)}</button></div>${limit}`;
}
