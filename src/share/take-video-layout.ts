import type { DetectedPitch } from '../audio/pitch';
import { takeShareCopy, type AppLocale } from '../i18n/catalog';
import { pitchOverlayPanelRect } from '../media/pitch-overlay';
import { createLiveVerdictTracker, LIVE_CURVE_ON_CENTS, type LiveVerdictTracker } from '../practice/live-verdict';
import { compareAudioSec } from '../practice/take-review-playback';
import { targetDeviationCents, targetPitchStatus } from '../practice/target-pitch';
import { takeOf, type LocalRecording, type TakeInfo } from '../storage/local-store';
import { midiToNote, noteToMidi } from '../ui/pitch-chart';
import { PLAY_STORE_URL } from './share-port';

// redesign-2026-11.md "공유 개정" 테이크 영상 (12, S2): the timeline, the crop and the drawing of the take share video. The
// functions take plain data and a 2D context, so the layout can be tested without a recorder.

export const TAKE_VIDEO_WIDTH = 720;
export const TAKE_VIDEO_HEIGHT = 1280;
export const TAKE_VIDEO_FPS = 30;
export const TAKE_VIDEO_MAX_MS = 60_000;
export const TAKE_VIDEO_END_MS = 1_500;
export const TAKE_VIDEO_WINDOW_MS = 6_000;

/** How the Practice lane draws a sample (redesign §5-3 R1-2): on target, off target, or without a target. */
export type TakeVideoLineClass = 'on' | 'off' | 'untargeted';

export interface TakeVideoTimeline {
  /** The length of the take part of the video: min(stored duration, 60 s). */
  usedMs: number;
  /** The take is longer than 60 s. */
  capped: boolean;
  /** Audio ms, semitones applied, rests omitted; only a section take with a known pass start has any. */
  reference: { startMs: number; endMs: number; midi: number }[];
  /** Audio ms; midi null = unvoiced. */
  sung: { ms: number; midi: number | null; lineClass: TakeVideoLineClass }[];
  lowMidi: number;
  highMidi: number;
}

export type TakeVideoBackground =
  | { kind: 'video'; source: CanvasImageSource; crop: { sx: number; sy: number; sw: number; sh: number } }
  | { kind: 'card'; title: string; subtitle: string | null };

const APP_NAME = 'Vocal Drill';

// The dark theme of styles.css (--color-page, --color-ink, --color-focus-muted, --color-primary, --color-focus-surface,
// --color-focus-graph, --color-focus-curve-on, --color-focus-curve-off, --color-focus-reference) and the overlay's grid line.
// A canvas cannot read CSS, so the values are literals. The font is the app's --font-sans.
// ds-allow-hardcode:start Canvas frames are recorded pixels and cannot resolve the CSS theme token values.
const COLOR_PAGE = '#12161d';
const COLOR_INK = '#f5f4f0';
const COLOR_MUTED = '#c3cddb';
const COLOR_GET_IT = '#8db3ff';
const COLOR_STRIP = 'rgba(16, 22, 31, 0.86)';
const COLOR_GRID = 'rgba(197, 213, 236, 0.28)';
const COLOR_REFERENCE = '#9aa3ad';
const COLOR_WATERMARK = 'rgba(245, 244, 240, 0.9)';
const COLOR_WATERMARK_SHADOW = 'rgba(0, 0, 0, 0.55)';
// ds-allow-hardcode:end
const FONT_FAMILY = '"Pretendard Variable", -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Noto Sans KR", "Segoe UI", sans-serif';

// The curve of a class: its colour, line width and the radius of a single-frame dot, as the Practice lane has them.
// ds-allow-hardcode:start Canvas frames are recorded pixels and cannot resolve the CSS theme token values.
const CURVE_STYLE: Readonly<Record<TakeVideoLineClass, { color: string; width: number; radius: number }>> = {
  on: { color: '#5ccf8e', width: 5, radius: 4 },
  off: { color: '#f2b84b', width: 3, radius: 3 },
  untargeted: { color: '#9dc0ff', width: 4, radius: 3.5 }
};
// ds-allow-hardcode:end
const REFERENCE_WIDTH = 2.5;
const REFERENCE_DASH = [5, 5];
const REFERENCE_ALPHA = 0.94;
const PLAYHEAD_WIDTH = 1.5;
const PLAYHEAD_ALPHA = 0.6;

const MAX_TEXT_WIDTH = 640;
const CENTER_X = TAKE_VIDEO_WIDTH / 2;
const ELLIPSIS = '…';

const STRIP_HEIGHT = 512;
const STRIP_TOP = TAKE_VIDEO_HEIGHT - STRIP_HEIGHT;
const CHART_INSET = 40;
const CHART_TOP = STRIP_TOP + CHART_INSET;
const CHART_HEIGHT = STRIP_HEIGHT - 2 * CHART_INSET;
// The playhead sits at 2/3 of the width, so the window holds 4 s before it and 2 s after.
const PLAYHEAD_X = (TAKE_VIDEO_WIDTH * 2) / 3;
const WINDOW_BEFORE_MS = (TAKE_VIDEO_WINDOW_MS * 2) / 3;
const LABEL_X = 12;

const CROP_GAP_PX = 8;
const MIN_SPAN_SEMITONES = 12;
const PADDING_SEMITONES = 2;
const DEFAULT_CENTER_MIDI = 60;
const C_PITCH_CLASS = 0;
// A jump of this many semitones between two frames breaks the line, as it does on the practice chart.
const BREAK_SEMITONES = 5;
// Two reference events whose ends and starts differ by less than this are one held-then-stepped line.
const CONNECT_TOLERANCE_MS = 1;

const TITLE_FONT = font(700, 44);
const SUBTITLE_FONT = font(600, 30);
const WATERMARK_FONT = font(700, 24);
const AXIS_FONT = font(600, 20);
const END_NAME_FONT = font(700, 72);
const END_INTRO_FONT = font(600, 34);
const END_GET_IT_FONT = font(700, 34);

/** Every font the frames use, for loading them before the first frame is drawn. */
export const TAKE_VIDEO_FONTS: readonly string[] = [TITLE_FONT, SUBTITLE_FONT, WATERMARK_FONT, AXIS_FONT, END_NAME_FONT, END_INTRO_FONT, END_GET_IT_FONT];

function font(weight: number, size: number): string {
  return `${weight} ${size}px ${FONT_FAMILY}`;
}

/**
 * The video's timeline in the take audio's own time (ms). A section take with a known pass start lines its samples and
 * its reference copy up with the song (the section's A to B, the key and the tempo); every other take puts a sample at its
 * time since the first stored sample. Nothing after the first 60 s is kept, and nothing there widens the range.
 */
export function takeVideoTimeline(recording: LocalRecording): TakeVideoTimeline {
  const take = takeOf(recording);
  const durationMs = Number.isFinite(recording.durationMs) ? Math.max(0, recording.durationMs) : 0;
  const usedMs = Math.min(durationMs, TAKE_VIDEO_MAX_MS);
  const section = sectionPlacement(take);
  const samples = recording.pitchSamples;
  const anchorMs = samples[0]?.timestampMs ?? 0;
  // Every stored sample goes through the tracker, also the ones that are not drawn: they were sung, so they smooth their neighbours.
  const tracker = createLiveVerdictTracker();
  const sung: TakeVideoTimeline['sung'] = [];
  for (const sample of samples) {
    const lineClass = lineClassOf(tracker, sample);
    const ms = section ? sectionAudioMs(section, take.tempoRate, sample.sourceTimeSec) : sample.timestampMs - anchorMs;
    if (ms !== null && ms >= 0 && ms <= usedMs) {
      sung.push({ ms, midi: sungMidi(sample), lineClass });
    }
  }
  const reference = section ? referenceOf(take, section, usedMs) : [];
  const { lowMidi, highMidi } = rangeOf([...sung.map((sample) => sample.midi), ...reference.map((event) => event.midi)]);
  return { usedMs, capped: durationMs > TAKE_VIDEO_MAX_MS, reference, sung, lowMidi, highMidi };
}

interface SectionPlacement {
  startSec: number;
  endSec: number;
  passStartAudioMs: number;
}

function sectionPlacement(take: TakeInfo): SectionPlacement | null {
  if (take.mode !== 'section' || take.section === null || take.passStartAudioMs === null) {
    return null;
  }
  return { ...take.section, passStartAudioMs: take.passStartAudioMs };
}

/** The audio ms of a song time inside the section, with the same mapping as the take review; null for a time outside [A, B) or unknown. */
function sectionAudioMs(section: SectionPlacement, tempoRate: number, sourceSec: number | null | undefined): number | null {
  if (typeof sourceSec !== 'number' || !Number.isFinite(sourceSec) || sourceSec < section.startSec || sourceSec >= section.endSec) {
    return null;
  }
  const audioSec = compareAudioSec({ passStartAudioMs: section.passStartAudioMs, sectionStartSec: section.startSec, sourceSec, tempoRate });
  return audioSec === null ? null : audioSec * 1_000;
}

/** The reference copy cut to [A, B): an event before A starts at A, the last one ends at B, a rest is a gap; the key is added. An event with no audio time is left out. */
function referenceOf(take: TakeInfo, section: SectionPlacement, usedMs: number): TakeVideoTimeline['reference'] {
  const events = take.reference.filter((event) => Number.isFinite(event.timeSec));
  const audioMs = (sourceSec: number) => {
    const audioSec = compareAudioSec({ passStartAudioMs: section.passStartAudioMs, sectionStartSec: section.startSec, sourceSec, tempoRate: take.tempoRate });
    return audioSec === null ? null : audioSec * 1_000;
  };
  const notes: TakeVideoTimeline['reference'] = [];
  events.forEach((event, index) => {
    if (event.midi === null) {
      return;
    }
    const startSec = Math.max(section.startSec, event.timeSec);
    const endSec = Math.min(section.endSec, events[index + 1]?.timeSec ?? section.endSec);
    if (!(endSec > startSec)) {
      return;
    }
    const startMs = audioMs(startSec);
    const endAudioMs = audioMs(endSec);
    if (startMs === null || endAudioMs === null) {
      return;
    }
    const endMs = Math.min(endAudioMs, usedMs);
    if (endMs > startMs) {
      notes.push({ startMs, endMs, midi: event.midi + take.semitones });
    }
  });
  return notes;
}

/** The line class of a frame, decided as the Practice live graph does it (app.ts judgeLiveFrame) from the target stored with the sample. */
function lineClassOf(tracker: LiveVerdictTracker, sample: DetectedPitch): TakeVideoLineClass {
  const target = targetPitchStatus(sample) !== null && sample.target ? sample.target : null;
  const state = tracker.push({
    timeMs: sample.timestampMs,
    voiced: sample.voiced,
    deviationCents: target ? targetDeviationCents(sample, target.midi) : null,
    targetKey: target ? `${target.kind}:${target.midi}` : null
  });
  if (target === null || state.smoothedCents === null) {
    return 'untargeted';
  }
  return Math.abs(state.smoothedCents) <= LIVE_CURVE_ON_CENTS ? 'on' : 'off';
}

function sungMidi(sample: DetectedPitch): number | null {
  const midi = noteToMidi(sample.note);
  return sample.voiced && midi !== null && Number.isFinite(sample.cents) ? midi + sample.cents / 100 : null;
}

/** The notes with 2 semitones of room above and below, at least 12 semitones tall; whole semitones so that the labels are notes. */
function rangeOf(midis: readonly (number | null)[]): { lowMidi: number; highMidi: number } {
  const known = midis.filter((midi): midi is number => midi !== null);
  const lowest = known.length > 0 ? Math.min(...known) : DEFAULT_CENTER_MIDI;
  const highest = known.length > 0 ? Math.max(...known) : DEFAULT_CENTER_MIDI;
  let lowMidi = Math.floor(lowest - PADDING_SEMITONES);
  let highMidi = Math.ceil(highest + PADDING_SEMITONES);
  const missing = MIN_SPAN_SEMITONES - (highMidi - lowMidi);
  if (missing > 0) {
    lowMidi -= Math.floor(missing / 2);
    highMidi += Math.ceil(missing / 2);
  }
  return { lowMidi, highMidi };
}

/**
 * The part of a saved video the share video shows: the full height and 9/16 of it in width, starting 8 px right of the
 * pitch panel drawn into the saved video. A window that would pass the right edge moves left to fit, so the panel can show
 * (known limitation); a source narrower than 9/16 gives its whole width.
 */
export function takeVideoCrop(sourceWidth: number, sourceHeight: number): { sx: number; sy: number; sw: number; sh: number } {
  const panel = pitchOverlayPanelRect(sourceWidth, sourceHeight);
  let sw = (sourceHeight * 9) / 16;
  let sh = sourceHeight;
  if (sw > sourceWidth) {
    sw = sourceWidth;
    sh = (sw * 16) / 9;
  }
  const sx = Math.max(0, Math.min(panel.x + panel.width + CROP_GAP_PX, sourceWidth - sw));
  return { sx, sy: 0, sw, sh };
}

/** The text cut with an ellipsis so that it is at most 640 px in the context's current font; whole characters only. */
function fitLine(context: CanvasRenderingContext2D, text: string): string {
  if (context.measureText(text).width <= MAX_TEXT_WIDTH) {
    return text;
  }
  const characters = [...text];
  let count = characters.length - 1;
  while (count > 0 && context.measureText(`${characters.slice(0, count).join('')}${ELLIPSIS}`).width > MAX_TEXT_WIDTH) {
    count -= 1;
  }
  return `${characters.slice(0, count).join('')}${ELLIPSIS}`;
}

function drawCenteredLine(context: CanvasRenderingContext2D, text: string, y: number, lineFont: string, color: string): void {
  context.font = lineFont;
  context.fillStyle = color;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(fitLine(context, text), CENTER_X, y);
}

/**
 * Draws one frame: the background (the cropped camera video, or the app's card with the song and section names), the pitch
 * strip over the bottom 40 percent with the 6 s window around `atMs`, and the watermark.
 */
export function drawTakeVideoFrame(
  context: CanvasRenderingContext2D,
  frame: { atMs: number; timeline: TakeVideoTimeline; background: TakeVideoBackground }
): void {
  const { atMs, timeline, background } = frame;
  if (background.kind === 'video') {
    const { sx, sy, sw, sh } = background.crop;
    context.drawImage(background.source, sx, sy, sw, sh, 0, 0, TAKE_VIDEO_WIDTH, TAKE_VIDEO_HEIGHT);
  } else {
    context.fillStyle = COLOR_PAGE;
    context.fillRect(0, 0, TAKE_VIDEO_WIDTH, TAKE_VIDEO_HEIGHT);
    if (background.title !== '') {
      drawCenteredLine(context, background.title, 330, TITLE_FONT, COLOR_INK);
    }
    if (background.subtitle !== null && background.subtitle !== '') {
      drawCenteredLine(context, background.subtitle, 400, SUBTITLE_FONT, COLOR_MUTED);
    }
  }
  drawStrip(context, atMs, timeline);
  drawWatermark(context);
}

function drawStrip(context: CanvasRenderingContext2D, atMs: number, timeline: TakeVideoTimeline): void {
  const windowStartMs = atMs - WINDOW_BEFORE_MS;
  const windowEndMs = windowStartMs + TAKE_VIDEO_WINDOW_MS;
  const xAt = (ms: number) => Math.min(TAKE_VIDEO_WIDTH, Math.max(0, ((ms - windowStartMs) * TAKE_VIDEO_WIDTH) / TAKE_VIDEO_WINDOW_MS));
  const yAt = (midi: number) => CHART_TOP + CHART_HEIGHT - ((midi - timeline.lowMidi) / (timeline.highMidi - timeline.lowMidi)) * CHART_HEIGHT;

  context.fillStyle = COLOR_STRIP;
  context.fillRect(0, STRIP_TOP, TAKE_VIDEO_WIDTH, STRIP_HEIGHT);
  drawAxis(context, timeline, yAt);
  drawReference(context, timeline.reference, windowStartMs, windowEndMs, xAt, yAt);
  context.strokeStyle = COLOR_INK;
  context.lineWidth = PLAYHEAD_WIDTH;
  context.globalAlpha = PLAYHEAD_ALPHA;
  context.beginPath();
  context.moveTo(PLAYHEAD_X, STRIP_TOP);
  context.lineTo(PLAYHEAD_X, TAKE_VIDEO_HEIGHT);
  context.stroke();
  context.globalAlpha = 1;
  drawSung(context, timeline.sung.filter((sample) => sample.ms >= windowStartMs && sample.ms <= windowEndMs), xAt, yAt);
}

/** A faint line and a scientific name at every C in the range, and a name at the low and the high edge. */
function drawAxis(context: CanvasRenderingContext2D, timeline: TakeVideoTimeline, yAt: (midi: number) => number): void {
  const labelled: number[] = [];
  for (let midi = timeline.lowMidi; midi <= timeline.highMidi; midi += 1) {
    if (midi === timeline.lowMidi || midi === timeline.highMidi || ((midi % 12) + 12) % 12 === C_PITCH_CLASS) {
      labelled.push(midi);
    }
  }
  context.font = AXIS_FONT;
  context.textAlign = 'left';
  context.textBaseline = 'middle';
  context.lineWidth = 1;
  for (const midi of labelled) {
    const y = yAt(midi);
    if (((midi % 12) + 12) % 12 === C_PITCH_CLASS) {
      context.strokeStyle = COLOR_GRID;
      context.beginPath();
      context.moveTo(0, y);
      context.lineTo(TAKE_VIDEO_WIDTH, y);
      context.stroke();
    }
    context.fillStyle = COLOR_MUTED;
    context.fillText(midiToNote(midi), LABEL_X, y);
  }
}

/** The reference as the practice lane draws it: grey, dashed, stepping from one held note to the next; a rest leaves a gap. */
function drawReference(
  context: CanvasRenderingContext2D,
  reference: TakeVideoTimeline['reference'],
  windowStartMs: number,
  windowEndMs: number,
  xAt: (ms: number) => number,
  yAt: (midi: number) => number
): void {
  const visible = reference.filter((event) => event.endMs > windowStartMs && event.startMs < windowEndMs);
  if (visible.length === 0) {
    return;
  }
  context.strokeStyle = COLOR_REFERENCE;
  context.lineWidth = REFERENCE_WIDTH;
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.globalAlpha = REFERENCE_ALPHA;
  context.setLineDash(REFERENCE_DASH);
  let previousEndMs: number | null = null;
  for (const event of visible) {
    const y = yAt(event.midi);
    if (previousEndMs !== null && Math.abs(event.startMs - previousEndMs) <= CONNECT_TOLERANCE_MS) {
      context.lineTo(xAt(event.startMs), y);
    } else {
      if (previousEndMs !== null) {
        context.stroke();
      }
      context.beginPath();
      context.moveTo(xAt(event.startMs), y);
    }
    context.lineTo(xAt(event.endMs), y);
    previousEndMs = event.endMs;
  }
  context.stroke();
  context.setLineDash([]);
  context.globalAlpha = 1;
}

interface CurvePoint {
  x: number;
  y: number;
  midi: number;
  lineClass: TakeVideoLineClass;
}

/**
 * The sung line: a stretch breaks at an unvoiced frame and at a jump of 5 semitones; within a stretch a run of one class is
 * one stroke, a run after the first starting at the last point of the run before it so the line has no gap. A lone frame is a dot.
 */
function drawSung(
  context: CanvasRenderingContext2D,
  sung: TakeVideoTimeline['sung'],
  xAt: (ms: number) => number,
  yAt: (midi: number) => number
): void {
  const stretches: CurvePoint[][] = [];
  let current: CurvePoint[] = [];
  for (const sample of sung) {
    if (sample.midi === null) {
      stretches.push(current);
      current = [];
      continue;
    }
    const previous = current.at(-1);
    if (previous && Math.abs(sample.midi - previous.midi) >= BREAK_SEMITONES) {
      stretches.push(current);
      current = [];
    }
    current.push({ x: xAt(sample.ms), y: yAt(sample.midi), midi: sample.midi, lineClass: sample.lineClass });
  }
  stretches.push(current);

  context.lineCap = 'round';
  context.lineJoin = 'round';
  for (const stretch of stretches) {
    const runs: { lineClass: TakeVideoLineClass; points: CurvePoint[] }[] = [];
    for (const point of stretch) {
      const run = runs.at(-1);
      if (run?.lineClass === point.lineClass) {
        run.points.push(point);
      } else {
        runs.push({ lineClass: point.lineClass, points: run ? [run.points[run.points.length - 1], point] : [point] });
      }
    }
    for (const run of runs) {
      drawRun(context, run.lineClass, run.points);
    }
  }
}

function drawRun(context: CanvasRenderingContext2D, lineClass: TakeVideoLineClass, points: readonly CurvePoint[]): void {
  const style = CURVE_STYLE[lineClass];
  context.beginPath();
  if (points.length === 1) {
    context.fillStyle = style.color;
    context.arc(points[0].x, points[0].y, style.radius, 0, Math.PI * 2);
    context.fill();
    return;
  }
  context.strokeStyle = style.color;
  context.lineWidth = style.width;
  context.moveTo(points[0].x, points[0].y);
  for (const point of points.slice(1)) {
    context.lineTo(point.x, point.y);
  }
  context.stroke();
}

function drawWatermark(context: CanvasRenderingContext2D): void {
  context.font = WATERMARK_FONT;
  context.fillStyle = COLOR_WATERMARK;
  context.textAlign = 'right';
  context.textBaseline = 'middle';
  context.shadowColor = COLOR_WATERMARK_SHADOW;
  context.shadowBlur = 4;
  context.fillText(APP_NAME, TAKE_VIDEO_WIDTH - 24, 48);
  context.shadowBlur = 0;
  context.shadowColor = 'transparent';
}

/** The 1.5 s end card: the app name (not translated), a one-line intro and "get it on Google Play", centred on the app's dark page. */
export function drawTakeVideoEndCard(context: CanvasRenderingContext2D, locale: AppLocale): void {
  const copy = takeShareCopy(locale);
  context.fillStyle = COLOR_PAGE;
  context.fillRect(0, 0, TAKE_VIDEO_WIDTH, TAKE_VIDEO_HEIGHT);
  drawCenteredLine(context, APP_NAME, 540, END_NAME_FONT, COLOR_INK);
  drawCenteredLine(context, copy.endCardIntro, 640, END_INTRO_FONT, COLOR_MUTED);
  drawCenteredLine(context, copy.endCardGetIt, 720, END_GET_IT_FONT, COLOR_GET_IT);
}

/** `vocal-drill-take-YYYYMMDD-HHmm.mp4` (or `.webm`) with the time the take was made, in the device's time zone. */
export function takeVideoFileName(createdAt: number, extension: 'mp4' | 'webm'): string {
  const date = new Date(createdAt);
  const part = (value: number) => String(value).padStart(2, '0');
  return `vocal-drill-take-${date.getFullYear()}${part(date.getMonth() + 1)}${part(date.getDate())}-${part(date.getHours())}${part(date.getMinutes())}.${extension}`;
}

/** The text sent with the video: the copy and the store link once. */
export function takeShareText(locale: AppLocale): string {
  return `${takeShareCopy(locale).takeShareText} ${PLAY_STORE_URL}`;
}
