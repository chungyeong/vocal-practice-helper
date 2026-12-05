#!/usr/bin/env node
// Fetches the TJ Media charts for the refresh of the popular-song MR list on the 1st and the 15th (redesign 2026-11 §7
// "R2-3d 원키 MR 자동 갱신과 원격 목록", 배치 1):
//   node scripts/fetch-tj-chart.mjs [chart file] [left-out songs file]
// It asks the HOT100 page and the TOP100 data (the month before the day it runs, in Korea time) once each, with no retry and
// a 30 second limit per request, and writes the chart text scripts/pick-mr-videos.mjs reads: the TOP100 in rank order,
// then the HOT100 songs the TOP100 lacks, as "title<TAB>artist" lines under one comment line. A song the list would refuse
// is left out and named (printed, and written as JSON to the second file). It stops, writing nothing, for an answer that
// is not 200, a TOP100 resultCode that is not "99", a chart with fewer than 90 songs left, a song with an empty title, or
// more than 10 songs without an artist in one chart.
// With no chart file the chart goes to stdout and what the script says goes to stderr. The page itself is never written.
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import './ts-resolve.mjs';

const { chartSongRefusal, songKey } = await import('../src/catalog/mr-catalog.ts');

export const HOT100_URL = 'https://www.tjmedia.com/chart/hot100';
export const TOP100_URL = 'https://www.tjmedia.com/legacy/api/topAndHot100';
export const MIN_SONGS_PER_CHART = 90;
export const MAX_SONGS_WITHOUT_ARTIST = 10;
export const REQUEST_TIMEOUT_MS = 30_000;

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const KOREA_OFFSET_MS = 9 * 60 * 60 * 1000;
const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00A0' };

/** A chart that cannot be used; its message names the chart and the fault, never the page's own text. */
export class ChartFetchError extends Error {}

const twoDigits = (number) => String(number).padStart(2, '0');

/** The date in Korea (UTC+9, no daylight saving) of the moment, as YYYY-MM-DD. */
export function koreaDate(now) {
  const korea = new Date(now.getTime() + KOREA_OFFSET_MS);
  return `${korea.getUTCFullYear()}-${twoDigits(korea.getUTCMonth() + 1)}-${twoDigits(korea.getUTCDate())}`;
}

/** The first and the last day of the month before the one the moment is in, in Korea time, as YYYY-MM-DD. */
export function previousMonthRange(now) {
  const korea = new Date(now.getTime() + KOREA_OFFSET_MS);
  const year = korea.getUTCFullYear();
  const month = korea.getUTCMonth();
  const previousYear = month === 0 ? year - 1 : year;
  const previousMonth = twoDigits(((month + 11) % 12) + 1);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { start: `${previousYear}-${previousMonth}-01`, end: `${previousYear}-${previousMonth}-${twoDigits(lastDay)}` };
}

/** Turns the HTML entities of a text into their characters, once; an entity it does not know is left as it is. */
export function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (whole, name) => {
    if (name.startsWith('#')) {
      const code = name[1] === 'x' || name[1] === 'X' ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10);
      const isLetter = code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
      return isLetter ? String.fromCodePoint(code) : whole;
    }
    return Object.hasOwn(NAMED_ENTITIES, name) ? NAMED_ENTITIES[name] : whole;
  });
}

/** The rows of the TOP100 answer, in rank order; a row with no artist has an empty one, as the list takes it. */
export function parseTop100(text) {
  let answer;
  try {
    answer = JSON.parse(text);
  } catch {
    throw new ChartFetchError('The TOP100 answer is not JSON');
  }
  if (typeof answer !== 'object' || answer === null || answer.resultCode !== '99') {
    throw new ChartFetchError('The TOP100 answer has no resultCode "99"');
  }
  const items = answer.resultData?.items;
  if (!Array.isArray(items) || items.some((item) => typeof item !== 'object' || item === null)) {
    throw new ChartFetchError('The TOP100 answer has no list of songs');
  }
  return items.map((item) => ({
    title: typeof item.indexTitle === 'string' ? decodeEntities(item.indexTitle) : '',
    artist: typeof item.indexSong === 'string' ? decodeEntities(item.indexSong) : ''
  }));
}

const HOT100_ROW_OPENER = /<ul class="grid-container list[^"]*">/g;
const HOT100_TITLE = /<span class="ellipsis1">([\s\S]*?)<\/span>/;
const HOT100_ARTIST = /class="grid-item title4 singer"[^>]*>\s*<p>\s*<span>([\s\S]*?)<\/span>/;

const cellText = (match) => (match ? decodeEntities(match[1].replace(/<[^>]*>/g, '')) : '');

/**
 * The rows of the HOT100 page, in rank order. A row runs from its opener to the next one (it holds a list of its own, so no
 * closing tag ends it); its title and artist come from that row alone, so a row without an artist shifts no other.
 */
export function parseHot100(html) {
  const starts = [...html.matchAll(HOT100_ROW_OPENER)].map((match) => match.index);
  return starts.map((start, index) => {
    const row = html.slice(start, starts[index + 1] ?? html.length);
    return { title: cellText(HOT100_TITLE.exec(row)), artist: cellText(HOT100_ARTIST.exec(row)) };
  });
}

// The TJ pages put zero-width spaces around and inside the words; they are not white space to trim(), and a title that
// keeps them matches no video title, so they are dropped (zero-width space, non-joiner, joiner, word joiner, BOM).
const ZERO_WIDTH = /[\u200b-\u200d\u2060\ufeff]/gu;
const cleanWords = (text) => text.replace(ZERO_WIDTH, '').normalize('NFC').trim();

/**
 * The songs of a chart's rows that can go into the list, without zero-width characters, in the NFC form and trimmed, and
 * the ones left out with the reason. A row with an empty title stops the refresh (the chart is not what it was), and so do more than 10 songs without
 * an artist in one chart (the page's markup may have changed so that no artist is found).
 */
export function screenSongs(rows, chart) {
  const songs = [];
  const skipped = [];
  let withoutArtist = 0;
  for (const row of rows) {
    const title = cleanWords(row.title);
    if (title === '') {
      throw new ChartFetchError(`The ${chart} chart has a song with an empty title`);
    }
    const artist = cleanWords(row.artist);
    withoutArtist += artist === '' ? 1 : 0;
    const reason = chartSongRefusal(title, artist);
    if (reason === null) {
      songs.push({ title, artist });
    } else {
      skipped.push({ chart, title, artist, reason });
    }
  }
  if (withoutArtist > MAX_SONGS_WITHOUT_ARTIST) {
    throw new ChartFetchError(`The ${chart} chart has ${withoutArtist} songs without an artist, more than the ${MAX_SONGS_WITHOUT_ARTIST} allowed: the page may have changed`);
  }
  return { songs, skipped };
}

/** The TOP100 songs, then the HOT100 songs the TOP100 lacks; a song is counted once however it is spelled. */
export function mergeCharts(top, hot) {
  const seen = new Set();
  return [...top, ...hot].filter((song) => {
    const key = songKey(song);
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

/** The chart text: one comment line with the source and the period, then a "title<TAB>artist" line a song. */
export function renderChart(songs, info) {
  const note = `# TJ Media TOP100 (${info.start}..${info.end}) then HOT100 additions, fetched ${info.fetchedOn}`;
  return `${[note, ...songs.map((song) => `${song.title}\t${song.artist}`)].join('\n')}\n`;
}

function describeFault(error) {
  if (error instanceof Error && error.name === 'TimeoutError') {
    return `timeout after ${REQUEST_TIMEOUT_MS / 1000} seconds`;
  }
  const code = error instanceof Error && error.cause && typeof error.cause === 'object' ? error.cause.code : undefined;
  const message = error instanceof Error ? error.message : 'unknown error';
  return code ? `${message} (${code})` : message;
}

/** One request, with the limit and no redirect; the answer's text when its status is 200. */
async function requestText(fetchFunction, chart, url, init) {
  let response;
  try {
    response = await fetchFunction(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch (error) {
    throw new ChartFetchError(`The ${chart} request failed: ${describeFault(error)}`);
  }
  if (response.status !== 200) {
    throw new ChartFetchError(`The ${chart} answer has status ${response.status}, not 200`);
  }
  try {
    return await response.text();
  } catch (error) {
    throw new ChartFetchError(`The ${chart} answer could not be read: ${describeFault(error)}`);
  }
}

function requireEnough(chart, songs) {
  if (songs.length < MIN_SONGS_PER_CHART) {
    throw new ChartFetchError(`The ${chart} chart has ${songs.length} songs left, fewer than the ${MIN_SONGS_PER_CHART} a chart needs`);
  }
}

/** Asks both charts once and returns the chart text, the songs left out and the counts; throws ChartFetchError for a chart that is no good. */
export async function fetchChart({ fetch: fetchFunction, now }) {
  const range = previousMonthRange(now);
  const form = new URLSearchParams({ chartType: 'TOP', searchStartDate: range.start, searchEndDate: range.end, strType: '' });
  const topText = await requestText(fetchFunction, 'TOP100', TOP100_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', Accept: 'application/json' },
    body: form.toString()
  });
  const top = screenSongs(parseTop100(topText), 'TOP100');
  const hot = screenSongs(parseHot100(await requestText(fetchFunction, 'HOT100', HOT100_URL, { method: 'GET' })), 'HOT100');
  requireEnough('TOP100', top.songs);
  requireEnough('HOT100', hot.songs);
  const songs = mergeCharts(top.songs, hot.songs);
  return {
    chartText: renderChart(songs, { ...range, fetchedOn: koreaDate(now) }),
    skipped: [...top.skipped, ...hot.skipped],
    counts: { top: top.songs.length, hot: hot.songs.length, total: songs.length }
  };
}

/** Runs the script for its arguments and returns the exit code. */
export async function main(args, { fetch: fetchFunction = globalThis.fetch, now = new Date(), stdout = process.stdout, stderr = process.stderr } = {}) {
  if (args.length > 2) {
    stderr.write('Usage: node scripts/fetch-tj-chart.mjs [chart file] [left-out songs file]\n');
    return 2;
  }
  const [chartPath, skippedPath] = args;
  const say = chartPath === undefined ? stderr : stdout;
  let result;
  try {
    result = await fetchChart({ fetch: fetchFunction, now });
  } catch (error) {
    stderr.write(`Could not make the chart: ${error instanceof Error ? error.message : 'unknown error'}\n`);
    return 1;
  }
  try {
    if (chartPath === undefined) {
      stdout.write(result.chartText);
    } else {
      writeFileSync(resolve(chartPath), result.chartText);
    }
    if (skippedPath !== undefined) {
      writeFileSync(resolve(skippedPath), `${JSON.stringify(result.skipped, null, 2)}\n`);
    }
  } catch (error) {
    stderr.write(`Could not write the chart: ${error.message}\n`);
    return 1;
  }
  say.write(`Fetched TOP100 (${result.counts.top} songs) and HOT100 (${result.counts.hot} songs): ${result.counts.total} songs, ${result.skipped.length} left out.\n`);
  for (const song of result.skipped) {
    say.write(`left out: [${song.chart}] ${JSON.stringify(song.title)} - ${JSON.stringify(song.artist)}: ${song.reason}\n`);
  }
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === SCRIPT_PATH) {
  process.exitCode = await main(process.argv.slice(2));
}
