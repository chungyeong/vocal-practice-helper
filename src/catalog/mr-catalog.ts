import { parseYouTubeLink } from '../youtube/link';

/**
 * The popular-song MR list (redesign 2026-11 §7 "R2-3 구현 기준"): the file the app bundles, its check, the filter of the
 * list screen, the YouTube search of a song without a video, and the chart text the build script turns into the file.
 * The build script runs this module under Node, so it imports nothing from the browser.
 */

export interface MrCatalogItem {
  readonly title: string;
  readonly artist: string;
  /** The video the owner picked for the song; a song without one opens a YouTube search. */
  readonly videoId?: string;
}

export interface MrCatalog {
  readonly version: 1;
  /** The date the list was made, as YYYY-MM-DD. */
  readonly updated: string;
  readonly items: readonly MrCatalogItem[];
}

export const MR_CATALOG_MAX_ITEMS = 500;
const MAX_TEXT_LENGTH = 80;
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
// Words a title or an artist never holds: a control character, the replacement character a broken encoding leaves, or the
// "://" of a link that got into the words.
const BROKEN_TEXT = /[\u0000-\u001F\u007F\uFFFD]|:\/\//u;

/** What a check made of a file: the list it can use, if any, and each place the file differs from the rules. */
interface Inspection {
  catalog: MrCatalog | null;
  problems: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string') {
    return false;
  }
  const parts = DATE.exec(value);
  if (!parts) {
    return false;
  }
  const [year, month, day] = [Number(parts[1]), Number(parts[2]), Number(parts[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** A title or an artist as the list keeps it: in the NFC form and trimmed; null when it is no string. */
function cleanedText(value: unknown): string | null {
  return typeof value === 'string' ? value.normalize('NFC').trim() : null;
}

function codePointCount(text: string): number {
  return Array.from(text).length;
}

/** Why a song of the file is dropped, or its cleaned form. */
function inspectItem(raw: unknown): { item: MrCatalogItem; videoIdProblem: boolean } | string {
  if (!isRecord(raw)) {
    return 'is not an object';
  }
  const title = cleanedText(raw.title);
  if (title === null || codePointCount(title) < 1 || codePointCount(title) > MAX_TEXT_LENGTH) {
    return `has no title of 1-${MAX_TEXT_LENGTH} characters`;
  }
  if (BROKEN_TEXT.test(title)) {
    return 'has a title with a control character, a replacement character or "://"';
  }
  const artist = raw.artist === undefined || raw.artist === null ? '' : cleanedText(raw.artist);
  if (artist === null || codePointCount(artist) > MAX_TEXT_LENGTH) {
    return `has no artist of 0-${MAX_TEXT_LENGTH} characters`;
  }
  if (BROKEN_TEXT.test(artist)) {
    return 'has an artist with a control character, a replacement character or "://"';
  }
  const videoId = raw.videoId;
  if (videoId === undefined) {
    return { item: { title, artist }, videoIdProblem: false };
  }
  if (typeof videoId === 'string' && VIDEO_ID.test(videoId)) {
    return { item: { title, artist, videoId }, videoIdProblem: false };
  }
  return { item: { title, artist }, videoIdProblem: true };
}

function inspectMrCatalog(value: unknown): Inspection {
  if (!isRecord(value)) {
    return { catalog: null, problems: ['the file is not a JSON object'] };
  }
  const problems: string[] = [];
  if (value.version !== 1) {
    problems.push('version is not 1');
  }
  if (!isCalendarDate(value.updated)) {
    problems.push('updated is not a date as YYYY-MM-DD');
  }
  if (!Array.isArray(value.items)) {
    problems.push('items is not an array');
  }
  if (problems.length > 0 || !isCalendarDate(value.updated) || !Array.isArray(value.items)) {
    return { catalog: null, problems };
  }
  const items: MrCatalogItem[] = [];
  let pastCap = false;
  value.items.forEach((raw: unknown, index) => {
    const inspected = inspectItem(raw);
    if (typeof inspected === 'string') {
      problems.push(`items[${index}] ${inspected}`);
      return;
    }
    if (inspected.videoIdProblem) {
      problems.push(`items[${index}] has a videoId that is not 11 characters from A-Z, a-z, 0-9, _ and -`);
    }
    if (items.length < MR_CATALOG_MAX_ITEMS) {
      items.push(inspected.item);
    } else if (!pastCap) {
      pastCap = true;
      problems.push(`items[${index}] and later songs are past the first ${MR_CATALOG_MAX_ITEMS}`);
    }
  });
  return { catalog: { version: 1, updated: value.updated, items }, problems };
}

/**
 * Checks the file the app reads (redesign §7 목록 파일). A file with another version, a date that is not a date or
 * items that are no array is refused whole; a song with no title of 1-80 code points or an artist of more than 80 is
 * dropped, a video id that is not 11 characters of A-Z a-z 0-9 _ - is dropped alone, and only the first 500 songs
 * left are used. Titles and artists are counted in the NFC form after the trim.
 */
export function parseMrCatalog(value: unknown): MrCatalog | null {
  return inspectMrCatalog(value).catalog;
}

/**
 * Every place the file differs from what the app would use (redesign §7 목록 파일, 빌드): the build stops while there is
 * one, so a hand-edited file cannot ship with a song missing. Keys the app ignores are no difference.
 */
export function checkMrCatalogStrict(value: unknown): string[] {
  return inspectMrCatalog(value).problems;
}

function searchForm(text: string): string {
  return text.normalize('NFC').toLowerCase();
}

/**
 * The songs whose title or artist holds the words typed (redesign §7 목록 화면, 찾기 칸): both sides in the NFC form,
 * letter case and the white space around the words ignored. No words, every song.
 */
export function filterMrCatalog(items: readonly MrCatalogItem[], query: string): MrCatalogItem[] {
  const wanted = searchForm(query.trim());
  if (wanted === '') {
    return [...items];
  }
  return items.filter((item) => searchForm(item.title).includes(wanted) || searchForm(item.artist).includes(wanted));
}

/** The YouTube search for the MR of a song without a video, opened outside the app (redesign §7 목록 화면). */
export function catalogSearchUrl(item: MrCatalogItem): string {
  const words = [item.title, item.artist, 'MR'].filter((word) => word !== '').join(' ');
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(words)}`;
}

/** The key two entries of the same song share: the title and the artist in the NFC form, trimmed, letter case ignored. */
export function songKey(item: { readonly title: string; readonly artist: string }): string {
  return `${searchForm(item.title.trim())}\u0000${searchForm(item.artist.trim())}`;
}

/**
 * The songs of a new list with the video id the earlier list holds for the same song (redesign §7 스크립트). A video id a
 * chart link gave is kept over the earlier one; a song that is not in the earlier list, or is not in the new one, has
 * no id from it.
 */
export function carryOverVideoIds(items: readonly MrCatalogItem[], earlier: readonly MrCatalogItem[]): MrCatalogItem[] {
  const picked = new Map<string, string>();
  for (const item of earlier) {
    if (item.videoId !== undefined && !picked.has(songKey(item))) {
      picked.set(songKey(item), item.videoId);
    }
  }
  return items.map((item) => {
    const videoId = item.videoId ?? picked.get(songKey(item));
    return videoId === undefined ? item : { ...item, videoId };
  });
}

/** Whether two lists hold the same songs in the same order with the same video ids; the date they were made is no difference. */
export function sameCatalogContent(first: MrCatalog, second: MrCatalog): boolean {
  return first.items.length === second.items.length
    && first.items.every((item, index) => {
      const other = second.items[index];
      return other !== undefined && item.title === other.title && item.artist === other.artist && item.videoId === other.videoId;
    });
}

/**
 * Why a song of a fetched chart cannot go into the list (redesign §7 월 1회 갱신), or null: the list check would refuse its
 * words, or the chart file would read its line as a comment (a title that starts with "#") or split it at " | " as a link.
 */
export function chartSongRefusal(title: string, artist: string): string | null {
  const cleanTitle = title.normalize('NFC').trim();
  const cleanArtist = artist.normalize('NFC').trim();
  if (cleanTitle.startsWith('#')) {
    return 'the title starts with "#", which a chart file reads as a comment';
  }
  if (cleanTitle.includes(LINK_SEPARATOR) || cleanArtist.includes(LINK_SEPARATOR)) {
    return 'the title or the artist holds " | ", which a chart file reads as a link';
  }
  const inspected = inspectItem({ title: cleanTitle, artist: cleanArtist });
  return typeof inspected === 'string' ? `the song ${inspected}` : null;
}

export interface ChartError {
  /** The line of the chart text, counted from 1. */
  readonly line: number;
  readonly reason: string;
}

const LINK_SEPARATOR = ' | ';
const TITLE_SEPARATOR = ' - ';

/**
 * The songs of a karaoke chart text (redesign §7 스크립트): one song a line, "title - artist" or "title<TAB>artist" and
 * optionally " | <YouTube link>" after it. A line that fits no rule is an error with its number; the good lines still
 * give their songs.
 */
export function parseChartText(text: string): { items: MrCatalogItem[]; errors: ChartError[] } {
  const items: MrCatalogItem[] = [];
  const errors: ChartError[] = [];
  const seen = new Set<string>();
  text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/).forEach((line, index) => {
    if (line.trim() === '' || line.trimStart().startsWith('#')) {
      return;
    }
    const parsed = parseChartLine(line);
    if (typeof parsed === 'string') {
      errors.push({ line: index + 1, reason: parsed });
      return;
    }
    const key = `${searchForm(parsed.title)}\u0000${searchForm(parsed.artist)}`;
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    if (items.length === MR_CATALOG_MAX_ITEMS) {
      errors.push({ line: index + 1, reason: `the chart has more than ${MR_CATALOG_MAX_ITEMS} songs` });
      return;
    }
    items.push(parsed);
  });
  return { items, errors };
}

/** The song of one chart line, or why the line is no song. */
function parseChartLine(line: string): MrCatalogItem | string {
  const linkAt = line.lastIndexOf(LINK_SEPARATOR);
  const songPart = linkAt === -1 ? line : line.slice(0, linkAt);
  let videoId: string | undefined;
  if (linkAt !== -1) {
    const link = parseYouTubeLink(line.slice(linkAt + LINK_SEPARATOR.length));
    if (!link.ok) {
      return `the link after " | " opens no video (${link.reason})`;
    }
    videoId = link.videoId;
  }
  const tabAt = songPart.indexOf('\t');
  const dashAt = songPart.indexOf(TITLE_SEPARATOR);
  const [title, artist] = tabAt !== -1
    ? [songPart.slice(0, tabAt), songPart.slice(tabAt + 1)]
    : dashAt !== -1
      ? [songPart.slice(0, dashAt), songPart.slice(dashAt + TITLE_SEPARATOR.length)]
      : [songPart, ''];
  const inspected = inspectItem({ title, artist, videoId });
  return typeof inspected === 'string' ? `the song ${inspected}` : inspected.item;
}
