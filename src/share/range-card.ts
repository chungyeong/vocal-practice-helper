import { shareCopy, type AppLocale } from '../i18n/catalog';
import type { RangeTest } from '../practice/range-test';
import { formatNoteName, type NoteNotation } from '../ui/note-notation';
import { PLAY_STORE_URL } from './share-port';

// redesign-2026-11.md "공유 개정" 음역 카드 (7, S1): the range card is a 1080×1920 PNG in the app's dark look. The layout is
// pure (no canvas), so the lines, the strip and the keys can be tested without drawing.

export interface RangeCardInput {
  test: RangeTest;
  locale: AppLocale;
  notation: NoteNotation;
}

export interface RangeCardLayout {
  /** The lowest and highest key of the strip; both are Cs, and the strip always holds C3 to C5. */
  stripLow: number;
  stripHigh: number;
  /** Every comfortable MIDI note, both ends included. */
  comfortMidis: number[];
  strainMidi: number | null;
  lines: { appName: string; title: string; comfortLabel: string; range: string; scientific: string | null; strain: string | null; date: string; footer: string };
}

export interface RangeCardEnvironment {
  createCanvas?: (width: number, height: number) => HTMLCanvasElement;
  fonts?: Pick<FontFaceSet, 'ready'>;
}

export const RANGE_CARD_WIDTH = 1080;
export const RANGE_CARD_HEIGHT = 1920;

const APP_NAME = 'Vocal Drill';
const C3 = 48;
const C5 = 72;
const OCTAVE = 12;

// The dark theme of styles.css: the page colour, the text colours, the play button blue (--color-focus-play) and the
// amber of the warning curve (--color-focus-curve-off). The font is the app's --font-sans.
const COLOR_PAGE = '#12161d';
const COLOR_INK = '#f5f4f0';
const COLOR_MUTED = '#bac3cf';
const COLOR_COMFORT = '#5b84f0';
const COLOR_STRAIN = '#f0b13e';
const COLOR_BLACK_KEY = '#1a2029';
const FONT_FAMILY = '"Pretendard Variable", -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Noto Sans KR", "Segoe UI", sans-serif';

const MAX_TEXT_WIDTH = 960;
const MIN_FONT_SIZE = 12;
const CENTER_X = RANGE_CARD_WIDTH / 2;

const STRIP_LEFT = (RANGE_CARD_WIDTH - MAX_TEXT_WIDTH) / 2;
const STRIP_TOP = 800;
const STRIP_HEIGHT = 440;
const KEY_GAP = 3;
const BLACK_KEY_WIDTH_RATIO = 0.6;
const BLACK_KEY_HEIGHT_RATIO = 0.62;

const WHITE_INDEX_BY_PITCH_CLASS = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6] as const;
const BLACK_PITCH_CLASSES = new Set([1, 3, 6, 8, 10]);

function scientificName(midi: number): string {
  return formatNoteName(midi, { locale: 'en', notation: 'scientific' });
}

export function rangeCardLayout(input: RangeCardInput): RangeCardLayout {
  const { test, locale, notation } = input;
  const copy = shareCopy(locale);
  const options = { locale, notation };
  const highest = Math.max(test.comfortHigh, test.strainHigh ?? test.comfortHigh);
  const comfortMidis: number[] = [];
  for (let midi = test.comfortLow; midi <= test.comfortHigh; midi += 1) {
    comfortMidis.push(midi);
  }
  // A Korean screen whose notation leaves out the scientific names gets a line with them; every other screen already shows only those.
  const scientific = locale === 'ko' && notation === 'korean' ? `${scientificName(test.comfortLow)}–${scientificName(test.comfortHigh)}` : null;
  return {
    stripLow: Math.min(C3, Math.floor(test.comfortLow / OCTAVE) * OCTAVE),
    stripHigh: Math.max(C5, (Math.floor(highest / OCTAVE) + 1) * OCTAVE),
    comfortMidis,
    strainMidi: test.strainHigh,
    lines: {
      appName: APP_NAME,
      title: copy.rangeCardTitle,
      comfortLabel: copy.rangeComfortLabel,
      range: `${formatNoteName(test.comfortLow, options)} ~ ${formatNoteName(test.comfortHigh, options)}`,
      scientific,
      strain: test.strainHigh === null ? null : `${copy.rangeStrainLabel} ${formatNoteName(test.strainHigh, options)}`,
      date: new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(test.measuredAt)),
      footer: copy.playLine
    }
  };
}

/** The text sent with the card: the card's range (with the scientific names in brackets when the card has them as an extra line) and the store link once. */
export function rangeShareText(input: RangeCardInput): string {
  const layout = rangeCardLayout(input);
  const range = layout.lines.scientific === null ? layout.lines.range : `${layout.lines.range} (${layout.lines.scientific})`;
  return `${shareCopy(input.locale).rangeShareText(range)} ${PLAY_STORE_URL}`;
}

/** `vocal-drill-range-YYYYMMDD.png` with the date of the measurement in the device's time zone. */
export function rangeCardFileName(measuredAt: number): string {
  const date = new Date(measuredAt);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `vocal-drill-range-${date.getFullYear()}${month}${day}.png`;
}

function whiteKeyCount(layout: RangeCardLayout): number {
  const octaves = Math.floor((layout.stripHigh - layout.stripLow) / OCTAVE);
  return octaves * 7 + 1;
}

/**
 * Where a key is drawn on the 1080×1920 card: a white key is a full-height rectangle, a black key a shorter one centred
 * on the gap between its white neighbours (it is drawn over them). A note outside the strip has no key and throws a RangeError.
 */
export function rangeCardKeyRect(layout: RangeCardLayout, midi: number): { x: number; y: number; width: number; height: number } {
  if (!Number.isInteger(midi) || midi < layout.stripLow || midi > layout.stripHigh) {
    throw new RangeError(`MIDI note ${midi} is outside the strip ${layout.stripLow}–${layout.stripHigh}.`);
  }
  const cell = MAX_TEXT_WIDTH / whiteKeyCount(layout);
  const offset = midi - layout.stripLow;
  const pitchClass = offset % OCTAVE;
  const whiteIndex = Math.floor(offset / OCTAVE) * 7 + WHITE_INDEX_BY_PITCH_CLASS[pitchClass];
  if (!BLACK_PITCH_CLASSES.has(pitchClass)) {
    return { x: STRIP_LEFT + whiteIndex * cell, y: STRIP_TOP, width: cell - KEY_GAP, height: STRIP_HEIGHT };
  }
  const width = cell * BLACK_KEY_WIDTH_RATIO;
  return { x: STRIP_LEFT + (whiteIndex + 1) * cell - KEY_GAP / 2 - width / 2, y: STRIP_TOP, width, height: STRIP_HEIGHT * BLACK_KEY_HEIGHT_RATIO };
}

interface TextLine {
  text: string;
  y: number;
  size: number;
  weight: number;
  color: string;
}

function drawText(context: CanvasRenderingContext2D, line: TextLine): void {
  const fontOf = (size: number) => `${line.weight} ${size}px ${FONT_FAMILY}`;
  let size = line.size;
  context.font = fontOf(size);
  const width = context.measureText(line.text).width;
  if (width > MAX_TEXT_WIDTH) {
    size = Math.max(MIN_FONT_SIZE, Math.floor((size * MAX_TEXT_WIDTH) / width));
    context.font = fontOf(size);
    while (size > MIN_FONT_SIZE && context.measureText(line.text).width > MAX_TEXT_WIDTH) {
      size -= 1;
      context.font = fontOf(size);
    }
  }
  context.fillStyle = line.color;
  context.fillText(line.text, CENTER_X, line.y);
}

function drawStrip(context: CanvasRenderingContext2D, layout: RangeCardLayout): void {
  const comfort = new Set(layout.comfortMidis);
  const fillOf = (midi: number, plain: string) => (midi === layout.strainMidi ? COLOR_STRAIN : comfort.has(midi) ? COLOR_COMFORT : plain);
  // The white keys first, then the black keys over them, each black key with a page-coloured edge so that a blue black key stays apart from a blue white one.
  for (const black of [false, true]) {
    for (let midi = layout.stripLow; midi <= layout.stripHigh; midi += 1) {
      if (BLACK_PITCH_CLASSES.has((midi - layout.stripLow) % OCTAVE) !== black) {
        continue;
      }
      const rect = rangeCardKeyRect(layout, midi);
      if (black) {
        context.fillStyle = COLOR_PAGE;
        context.fillRect(rect.x - KEY_GAP, rect.y, rect.width + KEY_GAP * 2, rect.height + KEY_GAP);
      }
      context.fillStyle = fillOf(midi, black ? COLOR_BLACK_KEY : COLOR_INK);
      context.fillRect(rect.x, rect.y, rect.width, rect.height);
    }
  }
}

function defaultCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

/** Draws the card and resolves it as an image/png Blob. Nothing is drawn before the fonts are loaded; a canvas that gives no PNG rejects. */
export async function renderRangeCard(input: RangeCardInput, environment: RangeCardEnvironment = {}): Promise<Blob> {
  await (environment.fonts ?? document.fonts).ready;
  const layout = rangeCardLayout(input);
  const canvas = (environment.createCanvas ?? defaultCanvas)(RANGE_CARD_WIDTH, RANGE_CARD_HEIGHT);
  const context = canvas.getContext('2d');
  if (context === null) {
    throw new Error('The range card needs a 2D canvas context.');
  }
  context.fillStyle = COLOR_PAGE;
  context.fillRect(0, 0, RANGE_CARD_WIDTH, RANGE_CARD_HEIGHT);
  context.textAlign = 'center';
  context.textBaseline = 'middle';

  const { lines } = layout;
  const textLines: Array<TextLine | null> = [
    { text: lines.appName, y: 220, size: 56, weight: 700, color: COLOR_MUTED },
    { text: lines.title, y: 330, size: 88, weight: 700, color: COLOR_INK },
    { text: lines.comfortLabel, y: 450, size: 48, weight: 700, color: COLOR_MUTED },
    { text: lines.range, y: 560, size: 96, weight: 700, color: COLOR_INK },
    lines.scientific === null ? null : { text: lines.scientific, y: 670, size: 64, weight: 700, color: COLOR_MUTED },
    lines.strain === null ? null : { text: lines.strain, y: 1370, size: 56, weight: 700, color: COLOR_STRAIN },
    { text: lines.date, y: 1520, size: 52, weight: 600, color: COLOR_MUTED },
    { text: lines.footer, y: 1780, size: 48, weight: 700, color: COLOR_MUTED }
  ];
  for (const line of textLines) {
    if (line !== null) {
      drawText(context, line);
    }
  }
  drawStrip(context, layout);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob === null) {
        reject(new Error('The range card canvas gave no PNG.'));
      } else {
        resolve(blob);
      }
    }, 'image/png');
  });
}
