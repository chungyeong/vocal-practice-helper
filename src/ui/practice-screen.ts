import type { PitchShiftFailureReason } from '../audio/pitch-shift';
import type { Segment } from '../domain/models';
import {
  appSourceCopy as S,
  localizeAppCopy,
  microphoneGateCopy,
  pitchShiftCapabilityMessage,
  practiceScreenCopy,
  type AppLocale
} from '../i18n/catalog';
import { bottomSheetMarkup } from './bottom-sheet';
import type { NoteNotation } from './note-notation';
import { laneNowX, pitchAxisLabels, type LaneFrame, type PitchViewport } from './pitch-chart';
import { formatPracticeTime } from './time';

/**
 * Markup and in-place updates of the practice screen (redesign §5-1 R1-1): the top line, the media area, the
 * pitch lane with its overlays, the status line, the transport and the practice sheets. The app composes
 * them; copy is Korean source copy the app localizes after rendering, or already written for the locale.
 */

export type PracticeSheet = 'practice-settings' | 'range';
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

const ICONS = {
  back: '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>',
  play: '<path d="M8 5.5v13l10.5-6.5z"/>',
  pause: '<rect x="6.5" y="5" width="4" height="14" rx="1"/><rect x="13.5" y="5" width="4" height="14" rx="1"/>',
  settings: '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/></svg>'
} as const;

/** The top line: the end-practice back button and the song name on one line (redesign §5-1 R1-1). */
export function practiceHeaderMarkup(name: string): string {
  return `<header class="practice-header"><button class="button button-quiet practice-back" type="button" data-action="open-library" aria-label="${S.endPracticeAction}">${ICONS.back}</button><h1 class="practice-title" data-practice-title data-user-copy>${escapeHtml(name)}</h1></header>`;
}

/**
 * The song media area: the stored waveform when the song has peaks, the range window (A–B) and the playhead
 * over a range bar. Positions are set by updatePracticeMedia, since the content security policy allows no
 * inline style.
 */
export function songMediaMarkup(locale: AppLocale, waveformPeaks: readonly number[]): string {
  const copy = practiceScreenCopy(locale);
  const peaks = waveformPeaks.length > 0
    ? `<svg class="practice-waveform" data-practice-waveform viewBox="0 0 ${waveformPeaks.length * 4} 48" preserveAspectRatio="none" aria-hidden="true">${waveformPeaks.map((peak, index) => {
      const height = Math.max(2, Math.min(1, Math.max(0, peak)) * 44);
      return `<rect data-waveform-peak x="${index * 4 + 1}" y="${(24 - height / 2).toFixed(1)}" width="2" height="${height.toFixed(1)}" rx="1"/>`;
    }).join('')}</svg>`
    : '';
  return `<section class="practice-media" data-practice-media aria-label="${escapeAttribute(copy.mediaAria)}"><div class="practice-media-track">${peaks}<span class="practice-range-bar" aria-hidden="true"></span><span class="practice-range-window" data-practice-range-window aria-hidden="true"></span><span class="practice-playhead" data-practice-playhead aria-hidden="true"></span></div></section>`;
}

/** The warm-up media area: the pass and the target note now, no waveform (redesign §5-1 R1-1). */
export function warmupMediaMarkup(locale: AppLocale): string {
  const copy = practiceScreenCopy(locale);
  return `<section class="practice-media practice-media-warmup" data-practice-media><span class="practice-stage"></span><p class="warmup-target"><span>${escapeHtml(copy.warmupTargetLabel)}</span> <strong data-target-note>${S.waiting}</strong></p></section>`;
}

/** Places the range window and the playhead as shares of the source length. */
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
  const badge = options.estimateBadge ? `<span class="lane-badge" data-reference-estimate-badge>${escapeHtml(copy.estimateBadge)}</span>` : '';
  const reference = options.drawsReference ? '<g data-reference-curve></g><g data-reference-blocks></g>' : '';
  const chart = `<div class="lane-chart-box" data-lane-chart-box><svg class="live-pitch-chart" data-lane-chart viewBox="0 0 ${options.laneSize.width} ${options.laneSize.height}" role="img" aria-label="${escapeAttribute(copy.laneAria)}"><g data-pitch-axis data-axis-viewport="${options.axisKey}">${options.axis}</g>${options.targetLane}${reference}<g data-live-curve></g><line class="lane-now" data-lane-now x1="${nowX}" x2="${nowX}" y1="${options.frame.top}" y2="${options.frame.top + options.frame.height}"/></svg></div>`;
  const rest = '<div class="lane-rest" data-rest-countdown hidden aria-live="polite"><strong class="lane-rest-note" data-rest-first-note hidden></strong><p data-rest-label></p></div>';
  return `<section class="practice-lane" data-practice-lane><div class="lane-heading"><div class="lane-note-row"><strong class="lane-note" data-live-note>${S.notDetected}</strong>${badge}</div><span class="status-pill" data-live-status>${S.waitingForInput}</span></div>${chart}${rest}${microphoneGateMarkup(options.locale, options.microphone)}</section>`;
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
  kind: 'song' | 'warmup';
  /** The song range the section button shows; null when the range cannot be moved. */
  range: Segment | null;
  playbackState: PlaybackState;
  microphone: PracticeMicrophoneState;
  recordingActive: boolean;
}

/**
 * The transport fixed at the bottom (redesign §5-1 R1-1): the section button (song only) with A–B and the
 * repetition, play/pause, record with its running state, and the practice settings. Play and a new recording
 * wait for the microphone; a running recording can always be saved.
 */
export function practiceTransportMarkup(options: PracticeTransportOptions): string {
  const copy = practiceScreenCopy(options.locale);
  const microphoneWait = options.microphone === 'ready' ? '' : ' disabled';
  const recordWait = options.recordingActive ? '' : microphoneWait;
  const section = options.kind === 'song'
    ? `<button class="transport-button transport-section" type="button" data-action="open-range-sheet" aria-haspopup="dialog"${options.range ? '' : ' disabled'}><span class="visually-hidden">${escapeHtml(copy.sectionLabel)}</span><span class="transport-range" data-transport-range>${options.range ? rangeText(options.range) : ''}</span><span class="practice-stage"></span></button>`
    : '<span class="transport-spacer" aria-hidden="true"></span>';
  const songState = options.kind === 'song' ? ` data-playback-state="${options.playbackState}"` : '';
  const play = `<button class="transport-play" type="button" data-action="toggle-playback"${songState}${microphoneWait}><svg class="transport-icon" data-transport-icon viewBox="0 0 24 24" width="28" height="28" fill="currentColor" aria-hidden="true">${options.kind === 'song' && options.playbackState === 'playing' ? ICONS.pause : ICONS.play}</svg><span class="visually-hidden" data-transport-label>${playbackLabel(options.kind, options.playbackState)}</span></button>`;
  const record = `<button class="transport-button transport-record" type="button" data-action="toggle-recording" data-recording-active="${options.recordingActive}" aria-label="${options.recordingActive ? S.saveRecordingAction : S.startRecordingAction}"${recordWait}><span class="record-indicator" aria-hidden="true"></span><span class="transport-label" aria-hidden="true">${escapeHtml(options.recordingActive ? copy.recordingLabel : copy.recordLabel)}</span></button>`;
  const settings = `<button class="transport-button" type="button" data-action="open-practice-settings" aria-haspopup="dialog">${ICONS.settings}<span class="transport-label">${escapeHtml(copy.settingsLabel)}</span></button>`;
  return `<nav class="practice-transport" data-practice-transport aria-label="${escapeAttribute(copy.transportLabel)}">${section}${play}${record}${settings}</nav>`;
}

/** The A–B times of a range as the section button shows them, without a leading zero minute digit ("0:48.2"). */
export function rangeText(range: Segment): string {
  const compact = (sec: number) => formatPracticeTime(sec).replace(/^0(?=\d:)/, '');
  return `${compact(range.startSec)}–${compact(range.endSec)}`;
}

function playbackLabel(kind: 'song' | 'warmup', state: PlaybackState): string {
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
 * Shows whether a recording runs on the record button and locks the recording mode in S4a meanwhile. A mode
 * button that held focus hands it to the sheet's close button.
 */
export function updateRecordingControls(root: HTMLElement, active: boolean, locale: AppLocale): void {
  const button = root.querySelector<HTMLButtonElement>('[data-action="toggle-recording"]');
  if (button) {
    button.dataset.recordingActive = String(active);
    button.setAttribute('aria-label', localizeAppCopy(locale, active ? S.saveRecordingAction : S.startRecordingAction));
    const label = button.querySelector('.transport-label');
    if (label) {
      const copy = practiceScreenCopy(locale);
      label.textContent = active ? copy.recordingLabel : copy.recordLabel;
    }
  }
  for (const mode of root.querySelectorAll<HTMLButtonElement>('[data-action="set-recording-mode"]')) {
    const hadFocus = mode === root.ownerDocument.activeElement;
    mode.disabled = active;
    if (hadFocus && active) {
      mode.closest('[data-sheet]')?.querySelector<HTMLElement>('[data-sheet-control="close"]')?.focus();
    }
  }
}

export interface PracticeSettingsSheetOptions {
  locale: AppLocale;
  kind: 'song' | 'warmup';
  /** The key, tempo and repeat rows of a song, already built by the app; '' for a warm-up. */
  songRows: string;
  showReference: boolean;
  graphRange: string;
  recordingMode: 'audio' | 'camera';
  recordingActive: boolean;
  title: string;
  titleSaving: boolean;
}

/**
 * S4a (redesign §5-1 R1-1): key, tempo and repeats for a song, then the reference display, the graph range,
 * the recording mode and the song name, which is saved when the sheet closes.
 */
export function practiceSettingsSheetMarkup(options: PracticeSettingsSheetOptions): string {
  const copy = practiceScreenCopy(options.locale);
  const reference = `<div class="sheet-row sheet-row-inline" data-sheet-row="reference"><div><span class="sheet-row-title" id="reference-display-title">${escapeHtml(copy.referenceDisplayLegend)}</span><p class="sheet-hint">${escapeHtml(copy.referenceDisplayHint)}</p></div><button class="sheet-switch" type="button" role="switch" aria-checked="${options.showReference}" aria-labelledby="reference-display-title" data-action="toggle-reference-display" data-sheet-control="reference"><span class="sheet-switch-thumb" aria-hidden="true"></span></button></div>`;
  const graph = `<div class="sheet-row" data-sheet-row="graph-range"><span class="sheet-row-title">${escapeHtml(copy.graphRangeLegend)}</span>${options.graphRange}</div>`;
  const locked = options.recordingActive ? ' disabled' : '';
  const modeButton = (mode: 'audio' | 'camera', label: string) => `<button class="theme-option" type="button" data-action="set-recording-mode" data-recording-mode="${mode}" data-sheet-control="recording-mode-${mode}" aria-pressed="${options.recordingMode === mode}"${locked}>${label}</button>`;
  const recording = `<div class="sheet-row" data-sheet-row="recording-mode"><span class="sheet-row-title">${S.recordingModeLegend}</span><div class="theme-options" role="group" aria-label="${S.recordingModeLegend}">${modeButton('audio', S.voicePlusPitchOption)}${modeButton('camera', S.includeCameraOption)}</div><p class="sheet-hint">${options.recordingMode === 'audio' ? S.audioModeHint : S.cameraModeHint}</p></div>`;
  const title = `<div class="sheet-row" data-sheet-row="title"><label>${S.practiceTitleLabel}<input class="sheet-title-input" name="practice-title" data-sheet-control="title" maxlength="60" value="${escapeAttribute(options.title)}"${options.titleSaving ? ' disabled' : ''}></label><p class="sheet-hint">${escapeHtml(copy.titleHint)}</p></div>`;
  return bottomSheetMarkup({
    id: 'practice-settings',
    title: escapeHtml(copy.settingsSheetTitle),
    closeLabel: escapeAttribute(copy.closeSheet),
    body: `${options.kind === 'song' ? options.songRows : ''}${reference}${graph}${recording}${title}`
  });
}

export interface KeyRowOptions {
  locale: AppLocale;
  semitoneText: string;
  pitchShiftEnabled: boolean;
  pitchShiftReason: PitchShiftFailureReason | null;
}

/** The S4a key row: −12…+12 from the next repetition, the pending key, and on a low-memory device why it is off. */
export function keyRowMarkup(options: KeyRowOptions): string {
  const copy = practiceScreenCopy(options.locale);
  const disabled = options.pitchShiftEnabled ? '' : ' disabled';
  const capability = !options.pitchShiftEnabled && options.pitchShiftReason
    ? `<p class="capability-message">${escapeHtml(pitchShiftCapabilityMessage(options.locale, options.pitchShiftReason))}</p>`
    : '';
  return `<div class="sheet-row" data-sheet-row="key"><span class="sheet-row-title">${S.keyLabel}</span><div class="practice-key-stepper" role="group" aria-label="${S.currentKeyControls}"><button class="button button-secondary key-stepper-button" type="button" data-action="shift-down" data-sheet-control="key-down" aria-label="${S.lowerKeyAction}"${disabled}>−</button><output data-practice-key>${escapeHtml(options.semitoneText)}</output><button class="button button-secondary key-stepper-button" type="button" data-action="shift-up" data-sheet-control="key-up" aria-label="${S.raiseKeyAction}"${disabled}>+</button><button class="button button-quiet key-reset" type="button" data-action="reset-key" data-sheet-control="key-reset">${S.originalKey}</button></div><p class="sheet-hint">${escapeHtml(copy.keyHint)}</p><p class="sheet-pending" data-key-pending hidden></p>${capability}</div>`;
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

/** The range sheet (R1-1 scope): only the ±0.1 s fine-tune of the start and the end. */
export function rangeSheetMarkup(locale: AppLocale, rangeControls: string): string {
  const copy = practiceScreenCopy(locale);
  return bottomSheetMarkup({
    id: 'range',
    title: escapeHtml(copy.rangeSheetTitle),
    closeLabel: escapeAttribute(copy.closeSheet),
    body: rangeControls
  });
}
