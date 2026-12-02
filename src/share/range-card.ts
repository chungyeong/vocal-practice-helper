import { rangeSongCopy, shareCopy, type AppLocale } from '../i18n/catalog';
import type { RangeTest } from '../practice/range-test';
import { formatNoteName, type NoteNotation } from '../ui/note-notation';
import { PLAY_STORE_URL } from './share-port';
import { compareWithSongs, type SongComparison } from './song-peaks';

// redesign-2026-11.md "공유 개정" 음역 카드 (7, S1) and 12-9 (H6, "콘서트 티켓"): the range card is a 1080×1920 PNG of a concert ticket on a dark
// ground. The Korean card says which benchmark song's top note the singer reaches (the song is the show title) and prints the next
// challenge on the stub; the other languages show the range as the hero. The layout is pure (no canvas): every line, field, the band
// of keys, the tick and the ticket itself are data with a position, so they can be tested without drawing; the canvas only follows them.

export interface RangeCardInput {
  test: RangeTest;
  locale: AppLocale;
  notation: NoteNotation;
}

export interface RangeCardRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** One line of text of the card. `x` is its left edge for `left`, its right edge for `right` and its middle for `center`; `y` is the middle of the line. */
export interface RangeCardText {
  id: 'brand' | 'label' | 'date' | 'title' | 'title2' | 'reach' | 'artist' | 'comfortLabel' | 'range' | 'scientific' | 'strainLabel' | 'strain' | 'tickLabel' | 'nextLabel' | 'next' | 'next2' | 'nextArtist' | 'nextKey' | 'highest' | 'footer';
  text: string;
  x: number;
  y: number;
  align: 'left' | 'right' | 'center';
  /** The size the line is drawn at when it fits `maxWidth`; a wider line is drawn smaller. */
  size: number;
  weight: 400 | 600 | 700;
  color: string;
  maxWidth: number;
}

export interface RangeCardLayout {
  /** The lowest and highest key of the band; both are Cs, and the band always holds C3 to C5. */
  stripLow: number;
  stripHigh: number;
  /** Every comfortable MIDI note, both ends included. */
  comfortMidis: number[];
  strainMidi: number | null;
  /** The song comparison of a Korean card; null in every other language. */
  songs: SongComparison | null;
  /** The ticket: `perforationY` is where the stub starts (with a notch in each side). */
  ticket: RangeCardRect & { perforationY: number };
  /** The seat-style fields: the comfortable range (with a song headline) and the note sung with effort (when there is one). */
  fields: Array<RangeCardRect & { id: 'comfort' | 'strain' }>;
  /** The keys, and the rounded panel behind them that also holds the tick and its label. */
  band: RangeCardRect;
  bandPanel: RangeCardRect;
  /** What the stub holds: the next challenge, the highest-benchmark line, or (when the card has neither) the app name and the date. */
  stub: 'next' | 'highest' | 'brand';
  /** The small triangle under the key of the reached song's top note: `x` is its middle, `y` its apex. Null without a reached song. */
  tick: { midi: number; x: number; y: number; width: number; height: number } | null;
  lines: {
    brand: string;
    label: string;
    /** The quoted title of the reached song, whole (the headline may break it in two). */
    title: string | null;
    reach: string | null;
    artist: string | null;
    comfortLabel: string;
    range: string;
    scientific: string | null;
    strainLabel: string | null;
    /** The note sung with effort, named. */
    strain: string | null;
    nextLabel: string | null;
    /** The quoted title of the next song, whole. */
    next: string | null;
    nextArtist: string | null;
    nextKey: string | null;
    highest: string | null;
    date: string;
    footer: string;
  };
  /** Every line of text top to bottom. */
  text: RangeCardText[];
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

// The share graphic is the one place with gradients, glow and the violet accent (DESIGN.md): the app blue running into violet on a
// near-black ground, white text, amber for the note sung with effort. The font is the app's --font-sans.
const COLOR_PAGE = '#0A0C16';
const COLOR_WHITE = '#FFFFFF';
const COLOR_SOFT = '#DCE6FF';
const COLOR_AMBER = '#FFC857';
const COLOR_AMBER_TEXT = '#FFD98A';
const COLOR_FIELD = 'rgba(8,6,50,0.34)';
const COLOR_FIELD_LINE = 'rgba(255,255,255,0.35)';
const COLOR_KEY_WHITE = 'rgba(255,255,255,0.28)';
const COLOR_KEY_BLACK = 'rgba(10,8,60,0.78)';
const COLOR_KEY_EDGE = 'rgba(30,22,120,0.9)';
const COLOR_NOTCH = 'rgba(8,7,28,0.88)';
const FONT_FAMILY = '"Pretendard Variable", -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Noto Sans KR", "Segoe UI", sans-serif';

const MARGIN = 96;
const MIN_FONT_SIZE = 12;
const CENTER_X = RANGE_CARD_WIDTH / 2;
const MAX_TEXT_WIDTH = RANGE_CARD_WIDTH - 2 * MARGIN;

// The ticket and what is inside it; every y inside the ticket is counted from the top of the ticket.
const TICKET_X = MARGIN;
const TICKET_WIDTH = MAX_TEXT_WIDTH;
const TICKET_RADIUS = 56;
const NOTCH_RADIUS = 34;
const INNER_X = TICKET_X + 56;
const INNER_WIDTH = TICKET_WIDTH - 112;
const INNER_RIGHT = INNER_X + INNER_WIDTH;
const REGION_TOP = 200;
const REGION_BOTTOM = 1690;
const Y_FOOTER = 1780;
const FIELD_HEIGHT = 132;
const FIELD_GAP = 18;
const FIELD_PADDING = 32;
const FIELD_RADIUS = 28;
const PANEL_PADDING = 16;
const PANEL_RADIUS = 28;
const PANEL_TICK_TAIL = 92;
const SONG_BAND_HEIGHT = 120;
const HERO_BAND_HEIGHT = 150;
const KEY_GAP = 3;
const KEY_RADIUS = 6;
const BLACK_KEY_WIDTH_RATIO = 0.6;
const BLACK_KEY_HEIGHT_RATIO = 0.62;
const TICK_WIDTH = 30;
const TICK_HEIGHT = 22;
const TICK_GAP = 16;
const STUB_GAP = 36;
const NEXT_COLUMN_WIDTH = 486;
const KEY_COLUMN_WIDTH = 250;

// A title of at most this many em at the smallest size we like for it stays on one line; a longer one is broken at a space.
const HEADLINE_MIN_SIZE = 104;
const STUB_TITLE_MIN_SIZE = 64;

const WHITE_INDEX_BY_PITCH_CLASS = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6] as const;
const BLACK_PITCH_CLASSES = new Set([1, 3, 6, 8, 10]);

function scientificName(midi: number): string {
  return formatNoteName(midi, { locale: 'en', notation: 'scientific' });
}

/** A rough width of a text in em, wide enough for the app font: CJK and Hangul 1 em, a capital or digit 0.7, a space 0.3, the rest 0.5. Layout only; the drawing measures the real width. */
function estimatedEm(text: string): number {
  let width = 0;
  for (const char of text) {
    if (char === ' ') {
      width += 0.3;
    } else if (/[ᄀ-ᇿ぀-ヿ㄰-㆏㐀-鿿가-힯]/u.test(char)) {
      width += 1;
    } else if (/[A-Z0-9]/.test(char)) {
      width += 0.7;
    } else {
      width += 0.5;
    }
  }
  return width;
}

/** A title as one line when it fits `width` at `minSize`, else as two lines broken at the space that makes the lines most even (one line when it has no space). */
function titleLines(title: string, minSize: number, width: number): string[] {
  if (estimatedEm(title) * minSize <= width) {
    return [title];
  }
  let best: string[] | null = null;
  let bestWidth = Infinity;
  for (let index = title.indexOf(' '); index !== -1; index = title.indexOf(' ', index + 1)) {
    const parts = [title.slice(0, index), title.slice(index + 1)];
    const widest = Math.max(estimatedEm(parts[0]), estimatedEm(parts[1]));
    if (widest < bestWidth) {
      best = parts;
      bestWidth = widest;
    }
  }
  return best ?? [title];
}

/** The top note of a song as the card writes it: the Korean and the scientific name side by side, not with the dot of the range. */
function songNoteName(midi: number, locale: AppLocale, notation: NoteNotation): string {
  if (notation === 'both') {
    return `${formatNoteName(midi, { locale, notation: 'korean' })} ${formatNoteName(midi, { locale, notation: 'scientific' })}`;
  }
  return formatNoteName(midi, { locale, notation });
}

function whiteKeyCount(low: number, high: number): number {
  return Math.floor((high - low) / OCTAVE) * 7 + 1;
}

/** The rectangle of a key in a band: a white key is a full-height rectangle, a black key a shorter one centred on the gap between its white neighbours. */
function keyRectIn(band: RangeCardRect, low: number, high: number, midi: number): RangeCardRect {
  const cell = band.width / whiteKeyCount(low, high);
  const offset = midi - low;
  const pitchClass = offset % OCTAVE;
  const whiteIndex = Math.floor(offset / OCTAVE) * 7 + WHITE_INDEX_BY_PITCH_CLASS[pitchClass];
  if (!BLACK_PITCH_CLASSES.has(pitchClass)) {
    return { x: band.x + whiteIndex * cell, y: band.y, width: cell - KEY_GAP, height: band.height };
  }
  const width = cell * BLACK_KEY_WIDTH_RATIO;
  return { x: band.x + (whiteIndex + 1) * cell - KEY_GAP / 2 - width / 2, y: band.y, width, height: band.height * BLACK_KEY_HEIGHT_RATIO };
}

/**
 * Where a key is drawn on the 1080×1920 card (see `keyRectIn`). A note outside the band has no key and throws a RangeError.
 */
export function rangeCardKeyRect(layout: RangeCardLayout, midi: number): RangeCardRect {
  if (!Number.isInteger(midi) || midi < layout.stripLow || midi > layout.stripHigh) {
    throw new RangeError(`MIDI note ${midi} is outside the strip ${layout.stripLow}–${layout.stripHigh}.`);
  }
  return keyRectIn(layout.band, layout.stripLow, layout.stripHigh, midi);
}

export function rangeCardLayout(input: RangeCardInput): RangeCardLayout {
  const { test, locale, notation } = input;
  const copy = shareCopy(locale);
  const songCopy = rangeSongCopy(locale);
  const options = { locale, notation };
  const highest = Math.max(test.comfortHigh, test.strainHigh ?? test.comfortHigh);
  const comfortMidis: number[] = [];
  for (let midi = test.comfortLow; midi <= test.comfortHigh; midi += 1) {
    comfortMidis.push(midi);
  }
  // A Korean screen whose notation leaves out the scientific names gets a line with them; every other screen already shows only those.
  const scientific = locale === 'ko' && notation === 'korean' ? `${scientificName(test.comfortLow)}–${scientificName(test.comfortHigh)}` : null;
  const stripLow = Math.min(C3, Math.floor(test.comfortLow / OCTAVE) * OCTAVE);
  const stripHigh = Math.max(C5, (Math.floor(highest / OCTAVE) + 1) * OCTAVE);

  // The singer's highest note: the one sung with effort when there is one, else the highest comfortable one.
  const songs = songCopy === null ? null : compareWithSongs(test.strainHigh ?? test.comfortHigh, test.measuredAt);
  const reached = songs?.reached ?? null;
  const next = songs?.next ?? null;
  const title = reached === null || songCopy === null ? null : songCopy.quotedTitle(reached.title);
  const nextTitle = next === null || songCopy === null ? null : songCopy.quotedTitle(next.song.title);
  const lines: RangeCardLayout['lines'] = {
    brand: APP_NAME,
    label: copy.rangeCardTitle,
    title,
    reach: title === null ? null : songCopy?.reachLine ?? null,
    artist: reached === null ? null : `${reached.artist} · ${songNoteName(reached.topMidi, locale, notation)}`,
    comfortLabel: copy.rangeComfortLabel,
    range: `${formatNoteName(test.comfortLow, options)} ~ ${formatNoteName(test.comfortHigh, options)}`,
    scientific,
    strainLabel: test.strainHigh === null ? null : copy.rangeStrainLabel,
    strain: test.strainHigh === null ? null : formatNoteName(test.strainHigh, options),
    nextLabel: next === null || songCopy === null ? null : songCopy.nextLabel,
    next: nextTitle,
    nextArtist: next === null ? null : next.song.artist,
    nextKey: next === null || songCopy === null ? null : songCopy.nextKey(next.semitones),
    highest: reached !== null && next === null ? songCopy?.highestLine ?? null : null,
    date: new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(test.measuredAt)),
    footer: copy.playLine
  };

  // Everything below is placed from the top of the ticket (y = 0) and moved down by the top of the ticket once its height is known.
  const text: RangeCardText[] = [];
  const add = (id: RangeCardText['id'], value: string, y: number, size: number, weight: RangeCardText['weight'], color: string, extra: Partial<Pick<RangeCardText, 'x' | 'align' | 'maxWidth'>> = {}) => {
    text.push({ id, text: value, x: INNER_X, y, align: 'left', size, weight, color, maxWidth: INNER_WIDTH, ...extra });
  };
  const { reach: reachLine, artist: artistLine } = lines;
  const songFirst = title !== null && reachLine !== null && artistLine !== null;
  const right = { x: INNER_RIGHT, align: 'right' as const };

  // The header row and the head of the ticket: the song as the show title, or the range as the hero when no song is reached (and in every other language).
  let headBottom: number;
  if (songFirst) {
    add('label', lines.label, 78, 36, 600, COLOR_WHITE, { maxWidth: 400 });
    add('date', lines.date, 78, 34, 600, COLOR_WHITE, { ...right, maxWidth: 300 });
    const parts = titleLines(title, HEADLINE_MIN_SIZE, INNER_WIDTH);
    let reachY: number;
    if (parts.length === 1) {
      add('title', parts[0], 240, 150, 700, COLOR_WHITE);
      reachY = 370;
    } else {
      add('title', parts[0], 215, 124, 700, COLOR_WHITE);
      add('title2', parts[1], 345, 124, 700, COLOR_WHITE);
      reachY = 470;
    }
    add('reach', reachLine, reachY, 68, 700, COLOR_WHITE);
    add('artist', artistLine, reachY + 72, 40, 600, COLOR_SOFT);
    headBottom = reachY + 92;
  } else {
    // Without a next challenge the app name and the date are on the stub, so the headline starts at the top.
    const shift = lines.next === null ? -85 : 0;
    if (lines.next !== null) {
      add('brand', lines.brand, 78, 36, 600, COLOR_WHITE, { maxWidth: 400 });
      add('date', lines.date, 78, 34, 600, COLOR_WHITE, { ...right, maxWidth: 300 });
    }
    add('label', lines.label, 235 + shift, 150, 700, COLOR_WHITE);
    add('comfortLabel', lines.comfortLabel, 370 + shift, 36, 600, COLOR_SOFT);
    add('range', lines.range, 480 + shift, 170, 700, COLOR_WHITE);
    headBottom = 565 + shift;
    if (scientific !== null) {
      add('scientific', scientific, 595 + shift, 44, 600, COLOR_SOFT);
      headBottom = 617 + shift;
    }
  }

  // The seat-style fields.
  const fields: RangeCardLayout['fields'] = [];
  let fieldsBottom = headBottom;
  const field = (id: 'comfort' | 'strain') => {
    const y = fields.length === 0 ? headBottom + 34 : fieldsBottom + FIELD_GAP;
    fields.push({ id, x: INNER_X, y, width: INNER_WIDTH, height: FIELD_HEIGHT });
    fieldsBottom = y + FIELD_HEIGHT;
    return y;
  };
  const inField = { x: INNER_X + FIELD_PADDING, maxWidth: INNER_WIDTH - 2 * FIELD_PADDING };
  if (songFirst) {
    const y = field('comfort');
    add('comfortLabel', lines.comfortLabel, y + 34, 28, 600, COLOR_SOFT, { ...inField, maxWidth: 380 });
    if (scientific !== null) {
      add('scientific', scientific, y + 34, 28, 600, COLOR_SOFT, { x: INNER_RIGHT - FIELD_PADDING, align: 'right', maxWidth: 200 });
    }
    add('range', lines.range, y + FIELD_HEIGHT - 42, 58, 700, COLOR_WHITE, inField);
  }
  if (lines.strainLabel !== null && lines.strain !== null) {
    const y = field('strain');
    add('strainLabel', lines.strainLabel, y + 34, 28, 600, COLOR_SOFT, inField);
    add('strain', lines.strain, y + FIELD_HEIGHT - 42, 58, 700, COLOR_AMBER_TEXT, inField);
  }

  // The band of keys with the tick of the reached song.
  const hasTick = reached !== null && reached.topMidi >= stripLow && reached.topMidi <= stripHigh;
  const bandHeight = songFirst ? SONG_BAND_HEIGHT : HERO_BAND_HEIGHT;
  const panelY = fieldsBottom + (fields.length > 0 ? 26 : 50);
  const band: RangeCardRect = { x: INNER_X, y: panelY + PANEL_PADDING, width: INNER_WIDTH, height: bandHeight };
  const bandPanel: RangeCardRect = { x: INNER_X - PANEL_PADDING, y: panelY, width: INNER_WIDTH + 2 * PANEL_PADDING, height: PANEL_PADDING + bandHeight + (hasTick ? PANEL_TICK_TAIL : PANEL_PADDING) };
  let tick: RangeCardLayout['tick'] = null;
  if (hasTick) {
    const key = keyRectIn(band, stripLow, stripHigh, reached.topMidi);
    const x = key.x + key.width / 2;
    tick = { midi: reached.topMidi, x, y: band.y + band.height + TICK_GAP, width: TICK_WIDTH, height: TICK_HEIGHT };
    // The label starts at the tick on the left half of the band and ends at it on the right half, so that it stays inside the panel.
    const onLeft = x < CENTER_X;
    const anchor = onLeft ? Math.max(INNER_X, x - TICK_WIDTH / 2) : Math.min(INNER_RIGHT, x + TICK_WIDTH / 2);
    add('tickLabel', reached.title, tick.y + TICK_HEIGHT + 32, 30, 600, COLOR_WHITE, { x: anchor, align: onLeft ? 'left' : 'right', maxWidth: onLeft ? INNER_RIGHT - anchor : anchor - INNER_X });
  }

  // The stub: the next challenge with the big 키 count, or the highest-benchmark line.
  const panelBottom = bandPanel.y + bandPanel.height;
  const perforationY = panelBottom + STUB_GAP;
  let stub: RangeCardLayout['stub'] = 'brand';
  let ticketHeight = perforationY + 200;
  if (lines.next !== null && lines.nextLabel !== null && lines.nextArtist !== null && lines.nextKey !== null) {
    stub = 'next';
    const parts = titleLines(lines.next, STUB_TITLE_MIN_SIZE, NEXT_COLUMN_WIDTH);
    const column = { maxWidth: NEXT_COLUMN_WIDTH };
    add('nextLabel', lines.nextLabel, perforationY + 80, 32, 600, COLOR_WHITE, column);
    let artistY: number;
    if (parts.length === 1) {
      add('next', parts[0], perforationY + 160, 64, 700, COLOR_WHITE, column);
      artistY = perforationY + 232;
    } else {
      add('next', parts[0], perforationY + 150, 56, 700, COLOR_WHITE, column);
      add('next2', parts[1], perforationY + 214, 56, 700, COLOR_WHITE, column);
      artistY = perforationY + 290;
    }
    add('nextArtist', lines.nextArtist, artistY, 40, 600, COLOR_SOFT, column);
    add('nextKey', lines.nextKey, perforationY + (parts.length === 1 ? 180 : 205), 118, 700, COLOR_AMBER_TEXT, { ...right, maxWidth: KEY_COLUMN_WIDTH });
    ticketHeight = artistY + 78;
  } else if (lines.highest !== null) {
    stub = 'highest';
    add('highest', lines.highest, perforationY + 100, 56, 700, COLOR_AMBER_TEXT);
  } else {
    add('brand', lines.brand, perforationY + 100, 60, 700, COLOR_WHITE, { maxWidth: 440 });
    add('date', lines.date, perforationY + 100, 40, 600, COLOR_SOFT, { ...right, maxWidth: 320 });
  }

  // Move everything down so that the ticket is centred between the top of the card and the footer.
  const top = Math.round(REGION_TOP + (REGION_BOTTOM - REGION_TOP - ticketHeight) / 2);
  const down = (rect: RangeCardRect): RangeCardRect => ({ ...rect, y: rect.y + top });
  text.sort((a, b) => a.y - b.y);
  const placed = text.map((line) => ({ ...line, y: line.y + top }));
  placed.push({ id: 'footer', text: lines.footer, x: CENTER_X, y: Y_FOOTER, align: 'center', size: 42, weight: 700, color: COLOR_WHITE, maxWidth: MAX_TEXT_WIDTH });
  return {
    stripLow,
    stripHigh,
    comfortMidis,
    strainMidi: test.strainHigh,
    songs,
    ticket: { x: TICKET_X, y: top, width: TICKET_WIDTH, height: ticketHeight, perforationY: perforationY + top },
    fields: fields.map((entry) => ({ ...entry, ...down(entry) })),
    band: down(band),
    bandPanel: down(bandPanel),
    stub,
    tick: tick === null ? null : { ...tick, y: tick.y + top },
    lines,
    text: placed
  };
}

/**
 * The text sent with the card: the Korean card's song lead (when a song is reached), the card's range (with the scientific names
 * in brackets when the card has them as an extra line) and the store link once.
 */
export function rangeShareText(input: RangeCardInput): string {
  const layout = rangeCardLayout(input);
  const range = layout.lines.scientific === null ? layout.lines.range : `${layout.lines.range} (${layout.lines.scientific})`;
  const reached = layout.songs?.reached ?? null;
  const lead = reached === null ? null : rangeSongCopy(input.locale)?.shareLead(reached.title) ?? null;
  const text = `${shareCopy(input.locale).rangeShareText(range)} ${PLAY_STORE_URL}`;
  return lead === null ? text : `${lead} ${text}`;
}

/** `vocal-drill-range-YYYYMMDD.png` with the date of the measurement in the device's time zone. */
export function rangeCardFileName(measuredAt: number): string {
  const date = new Date(measuredAt);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `vocal-drill-range-${date.getFullYear()}${month}${day}.png`;
}

function drawText(context: CanvasRenderingContext2D, line: RangeCardText): void {
  const fontOf = (size: number) => `${line.weight} ${size}px ${FONT_FAMILY}`;
  let size = line.size;
  context.font = fontOf(size);
  const width = context.measureText(line.text).width;
  if (width > line.maxWidth) {
    size = Math.max(MIN_FONT_SIZE, Math.floor((size * line.maxWidth) / width));
    context.font = fontOf(size);
    while (size > MIN_FONT_SIZE && context.measureText(line.text).width > line.maxWidth) {
      size -= 1;
      context.font = fontOf(size);
    }
  }
  context.textAlign = line.align;
  context.fillStyle = line.color;
  context.fillText(line.text, line.x, line.y);
}

function roundedRect(context: CanvasRenderingContext2D, rect: RangeCardRect, radii: number | number[]): void {
  context.beginPath();
  context.roundRect(rect.x, rect.y, rect.width, rect.height, radii);
}

/** The near-black ground with a blue glow at the top left, a violet one at the bottom right and a few stars (a fixed pattern, the same card every time). */
function drawBackdrop(context: CanvasRenderingContext2D): void {
  context.fillStyle = COLOR_PAGE;
  context.fillRect(0, 0, RANGE_CARD_WIDTH, RANGE_CARD_HEIGHT);
  for (const [x, y, radius, color] of [[150, 250, 720, '32,104,232'], [950, 1500, 760, '140,60,230']] as const) {
    const glow = context.createRadialGradient(x, y, 0, x, y, radius);
    glow.addColorStop(0, `rgba(${color},${color.startsWith('32') ? 0.55 : 0.5})`);
    glow.addColorStop(1, `rgba(${color},0)`);
    context.fillStyle = glow;
    context.fillRect(0, 0, RANGE_CARD_WIDTH, RANGE_CARD_HEIGHT);
  }
  let seed = 21;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  for (let star = 0; star < 70; star += 1) {
    const x = random() * RANGE_CARD_WIDTH;
    const y = random() * RANGE_CARD_HEIGHT;
    const radius = 0.8 + random() * 2;
    context.fillStyle = `rgba(255,255,255,${(0.15 + random() * 0.4).toFixed(2)})`;
    context.beginPath();
    context.arc(x, y, radius, 0, Math.PI * 2);
    context.fill();
  }
}

/** The outline of the ticket: a rounded rectangle and a circle at each side of the perforation (a hole when filled with the even-odd rule). */
function ticketPath(context: CanvasRenderingContext2D, ticket: RangeCardLayout['ticket']): void {
  roundedRect(context, ticket, TICKET_RADIUS);
  const right = ticket.x + ticket.width;
  context.moveTo(ticket.x + NOTCH_RADIUS, ticket.perforationY);
  context.arc(ticket.x, ticket.perforationY, NOTCH_RADIUS, 0, Math.PI * 2);
  context.moveTo(right + NOTCH_RADIUS, ticket.perforationY);
  context.arc(right, ticket.perforationY, NOTCH_RADIUS, 0, Math.PI * 2);
}

function drawTicket(context: CanvasRenderingContext2D, ticket: RangeCardLayout['ticket']): void {
  // The glow of the ticket, then the ticket in the app blue running into violet.
  context.save();
  context.shadowColor = 'rgba(110,70,255,0.75)';
  context.shadowBlur = 110;
  context.fillStyle = '#4B3CD8';
  ticketPath(context, ticket);
  context.fill('evenodd');
  context.restore();
  const paint = context.createLinearGradient(ticket.x, ticket.y, ticket.x + ticket.width, ticket.y + ticket.height);
  paint.addColorStop(0, '#2068E8');
  paint.addColorStop(0.55, '#4B3CD8');
  paint.addColorStop(1, '#7A3AD8');
  context.fillStyle = paint;
  ticketPath(context, ticket);
  context.fill('evenodd');
  context.fillStyle = COLOR_NOTCH;
  for (const x of [ticket.x, ticket.x + ticket.width]) {
    context.beginPath();
    context.arc(x, ticket.perforationY, NOTCH_RADIUS, 0, Math.PI * 2);
    context.fill();
  }
  // A soft sheen at the top left and rings at the top right, inside the ticket.
  context.save();
  ticketPath(context, ticket);
  context.clip('evenodd');
  const sheen = context.createRadialGradient(ticket.x + 120, ticket.y + 60, 0, ticket.x + 120, ticket.y + 60, 640);
  sheen.addColorStop(0, 'rgba(255,255,255,0.07)');
  sheen.addColorStop(1, 'rgba(255,255,255,0)');
  context.fillStyle = sheen;
  context.fillRect(ticket.x, ticket.y, ticket.width, 700);
  context.strokeStyle = 'rgba(255,255,255,0.12)';
  context.lineWidth = 3;
  for (const radius of [110, 190, 270, 350]) {
    context.beginPath();
    context.arc(ticket.x + ticket.width - 40, ticket.y + 40, radius, 0, Math.PI * 2);
    context.stroke();
  }
  context.restore();
  context.save();
  context.setLineDash([14, 12]);
  context.lineWidth = 4;
  context.strokeStyle = 'rgba(255,255,255,0.6)';
  context.beginPath();
  context.moveTo(ticket.x + NOTCH_RADIUS + 18, ticket.perforationY);
  context.lineTo(ticket.x + ticket.width - NOTCH_RADIUS - 18, ticket.perforationY);
  context.stroke();
  context.restore();
}

function drawKey(context: CanvasRenderingContext2D, rect: RangeCardRect, radius: number, color: string): void {
  context.fillStyle = color;
  roundedRect(context, rect, [0, 0, radius, radius]);
  context.fill();
}

function drawBand(context: CanvasRenderingContext2D, layout: RangeCardLayout): void {
  context.fillStyle = COLOR_FIELD;
  roundedRect(context, layout.bandPanel, PANEL_RADIUS);
  context.fill();
  const comfort = new Set(layout.comfortMidis);
  const fillOf = (midi: number, plain: string) => (midi === layout.strainMidi ? COLOR_AMBER : comfort.has(midi) ? COLOR_WHITE : plain);
  // The white keys first, then the black keys over them, each black key with an edge of its own so that a lit black key stays apart from a lit white one.
  for (const black of [false, true]) {
    for (let midi = layout.stripLow; midi <= layout.stripHigh; midi += 1) {
      if (BLACK_PITCH_CLASSES.has((midi - layout.stripLow) % OCTAVE) !== black) {
        continue;
      }
      const rect = rangeCardKeyRect(layout, midi);
      if (black) {
        drawKey(context, { x: rect.x - KEY_GAP, y: rect.y, width: rect.width + KEY_GAP * 2, height: rect.height + KEY_GAP }, KEY_RADIUS + KEY_GAP, COLOR_KEY_EDGE);
      }
      drawKey(context, rect, KEY_RADIUS, fillOf(midi, black ? COLOR_KEY_BLACK : COLOR_KEY_WHITE));
    }
  }
}

function drawTick(context: CanvasRenderingContext2D, tick: NonNullable<RangeCardLayout['tick']>): void {
  context.fillStyle = COLOR_WHITE;
  context.beginPath();
  context.moveTo(tick.x, tick.y);
  context.lineTo(tick.x + tick.width / 2, tick.y + tick.height);
  context.lineTo(tick.x - tick.width / 2, tick.y + tick.height);
  context.closePath();
  context.fill();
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
  context.textBaseline = 'middle';
  drawBackdrop(context);
  drawTicket(context, layout.ticket);
  for (const field of layout.fields) {
    context.fillStyle = COLOR_FIELD;
    roundedRect(context, field, FIELD_RADIUS);
    context.fill();
    context.strokeStyle = COLOR_FIELD_LINE;
    context.lineWidth = 2;
    context.stroke();
  }
  drawBand(context, layout);
  if (layout.tick !== null) {
    drawTick(context, layout.tick);
  }
  for (const line of layout.text) {
    drawText(context, line);
  }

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
