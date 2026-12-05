#!/usr/bin/env node
// Picks an original-key MR video for every song of a chart (redesign 2026-11 §7 R2-3d 배치 2-5 and 7):
//   node scripts/pick-mr-videos.mjs <chart file> <output file> [--earlier-url URL] [--max-searches 90] [--max-play-checks 400]
// It reads the earlier list from the address the app reads (404 is the first run: an empty list; any other failure stops the
// run with no output), checks each earlier id again (videos.list, the same rules, the app's play check), searches the songs
// that are left with search.list, and writes the new list only if it passes the list check and the guard (no video at all, or
// fewer than half of the earlier list's songs with one, writes nothing and exits 1). Every id in the output comes from this
// run's API checks: the chart's own links are ignored. The API key (YOUTUBE_DATA_API_KEY, or the file
// ~/.config/vocal-drill-youtube/api-key) goes only in the X-Goog-Api-Key header and is taken out of anything the script says.
// A play-check browser that cannot start or that disconnects stops the run with its own message and no output; a problem of one video
// only makes that video "does not play".
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import './ts-resolve.mjs';
import { koreaDate } from './fetch-tj-chart.mjs';

const { MR_CATALOG_MAX_ITEMS, MR_CATALOG_URL, checkMrCatalogStrict, parseChartText, parseMrCatalog, songKey } = await import('../src/catalog/mr-catalog.ts');
const { deployGuard, parseIsoDuration, rankCandidates } = await import('../src/catalog/mr-pick.ts');

const SCRIPT_PATH = fileURLToPath(import.meta.url);

export const DEFAULT_MAX_SEARCHES = 90;
export const DEFAULT_MAX_PLAY_CHECKS = 400;
export const DEFAULT_KEY_FILE = join(homedir(), '.config', 'vocal-drill-youtube', 'api-key');
export const DEFAULT_BLOCKLIST = resolve(dirname(SCRIPT_PATH), 'mr-video-blocklist.txt');
const API_URL = 'https://www.googleapis.com/youtube/v3';
const REQUEST_TIMEOUT_MS = 30_000;
const VIDEOS_PER_CALL = 50;
const RESULTS_PER_SEARCH = 10;
const USAGE = 'Usage: node scripts/pick-mr-videos.mjs <chart file> <output file> [--earlier-url URL] [--max-searches N] [--max-play-checks N]';

class PickError extends Error {}

/** A failed call of the YouTube Data API; status is 0 when no answer came. */
class ApiError extends PickError {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

function parseArguments(args) {
  const parsed = { earlierUrl: MR_CATALOG_URL, maxSearches: DEFAULT_MAX_SEARCHES, maxPlayChecks: DEFAULT_MAX_PLAY_CHECKS };
  const positional = [];
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (!argument.startsWith('--')) {
      positional.push(argument);
      continue;
    }
    const value = args[index + 1];
    if (value === undefined) {
      return null;
    }
    index += 1;
    if (argument === '--earlier-url') {
      parsed.earlierUrl = value;
    } else if (argument === '--max-searches' || argument === '--max-play-checks') {
      if (!/^\d+$/.test(value)) {
        return null;
      }
      parsed[argument === '--max-searches' ? 'maxSearches' : 'maxPlayChecks'] = Number(value);
    } else {
      return null;
    }
  }
  return positional.length === 2 ? { ...parsed, chart: positional[0], output: positional[1] } : null;
}

function readApiKey(env, keyFile) {
  const fromEnv = env.YOUTUBE_DATA_API_KEY?.trim();
  if (fromEnv) {
    return fromEnv;
  }
  try {
    return readFileSync(keyFile, 'utf8').trim() || null;
  } catch {
    return null;
  }
}

/** The ids of the blocklist file: one a line, text after the id and lines starting with # are notes; no file is an empty list. */
function readBlocklist(path) {
  if (!existsSync(path)) {
    return new Set();
  }
  const ids = readFileSync(path, 'utf8').split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== '' && !line.startsWith('#'));
  return new Set(ids.map((line) => line.split(/\s+/)[0]));
}

/** Writes the file whole or not at all: to a temporary file in the same folder, which then takes the output's name. */
function writeWhole(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = join(dirname(path), `.${basename(path)}.${process.pid}.tmp`);
  try {
    writeFileSync(temporary, text);
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}

/** The songs of the list at the address; 404 is no list yet. */
async function fetchEarlierSongs(fetchFunction, url) {
  let response;
  try {
    response = await fetchFunction(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch (error) {
    throw new PickError(`Could not ask the earlier list at ${url}: ${error instanceof Error ? error.message : 'unknown error'}`);
  }
  if (response.status === 404) {
    return [];
  }
  if (!response.ok) {
    throw new PickError(`The earlier list at ${url} answered ${response.status}`);
  }
  let value;
  try {
    value = JSON.parse(await response.text());
  } catch {
    throw new PickError(`The earlier list at ${url} is no JSON`);
  }
  const problems = checkMrCatalogStrict(value);
  if (problems.length > 0) {
    throw new PickError(`The earlier list at ${url} does not pass the list check: ${problems.slice(0, 5).join('; ')}`);
  }
  return parseMrCatalog(value).items;
}

/** One call of the Data API, the key in the header only. */
async function callApi(fetchFunction, key, resource, parameters) {
  const url = new URL(`${API_URL}/${resource}`);
  for (const [name, value] of Object.entries(parameters)) {
    url.searchParams.set(name, value);
  }
  let response;
  try {
    response = await fetchFunction(url.href, { headers: { 'X-Goog-Api-Key': key }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch (error) {
    throw new ApiError(`${resource}.list failed: ${error instanceof Error ? error.message : 'unknown error'}`, 0);
  }
  if (!response.ok) {
    let reason = '';
    try {
      reason = (await response.json())?.error?.errors?.[0]?.reason ?? '';
    } catch {
      reason = '';
    }
    throw new ApiError(`${resource}.list answered ${response.status}${typeof reason === 'string' && reason !== '' ? ` (${reason})` : ''}`, response.status);
  }
  try {
    return await response.json();
  } catch {
    throw new ApiError(`${resource}.list answered something that is no JSON`, response.status);
  }
}

function toFacts(item) {
  const restriction = item.contentDetails?.regionRestriction;
  const blockedInKr = (Array.isArray(restriction?.blocked) && restriction.blocked.includes('KR'))
    || (Array.isArray(restriction?.allowed) && !restriction.allowed.includes('KR'));
  return {
    id: String(item.id),
    title: String(item.snippet?.title ?? ''),
    channelTitle: String(item.snippet?.channelTitle ?? ''),
    durationSeconds: parseIsoDuration(String(item.contentDetails?.duration ?? '')),
    embeddable: item.status?.embeddable === true,
    privacyStatus: String(item.status?.privacyStatus ?? ''),
    blockedInKr
  };
}

/** The facts videos.list gives for the ids, 50 a call, by id; an id it does not return (deleted, private) is missing. */
async function fetchFacts(fetchFunction, key, ids) {
  const facts = new Map();
  for (let start = 0; start < ids.length; start += VIDEOS_PER_CALL) {
    const answer = await callApi(fetchFunction, key, 'videos', {
      part: 'snippet,contentDetails,status',
      id: ids.slice(start, start + VIDEOS_PER_CALL).join(',')
    });
    for (const item of Array.isArray(answer.items) ? answer.items : []) {
      facts.set(String(item.id), toFacts(item));
    }
  }
  return facts;
}

/** Runs the script for its arguments and returns the exit code. */
/** The key of one song across lists (R2-3d 배치 3): songKey with every space removed, so "밤 편지" is "밤편지". */
function sameSongKey(item) {
  return songKey(item).replace(/\s+/gu, '');
}

export async function main(args, {
  fetch: fetchFunction = globalThis.fetch,
  playCheck,
  now = new Date(),
  env = process.env,
  keyFile = DEFAULT_KEY_FILE,
  blocklistPath = DEFAULT_BLOCKLIST,
  stdout = process.stdout,
  stderr = process.stderr
} = {}) {
  const parsed = parseArguments(args);
  if (!parsed) {
    stderr.write(`${USAGE}\n`);
    return 2;
  }
  const key = readApiKey(env, keyFile);
  const clean = (text) => (key ? text.split(key).join('[API key]') : text);
  const say = (text) => stdout.write(`${clean(text)}\n`);
  const complain = (text) => stderr.write(`${clean(text)}\n`);
  if (key === null) {
    complain(`No API key: set YOUTUBE_DATA_API_KEY or put the key in ${keyFile}.`);
    return 1;
  }
  let checker = null;
  try {
    return await pick({ parsed, key, fetchFunction, now, blocklistPath, say, complain, playCheck: playCheck ?? (async (videoId) => {
      if (checker === null) {
        const { createPlayChecker } = await import('./mr-play-check.mjs');
        checker = await createPlayChecker();
      }
      return checker.check(videoId);
    }) });
  } catch (error) {
    complain(error instanceof Error ? error.message : 'unknown error');
    return 1;
  } finally {
    await checker?.close().catch(() => undefined);
  }
}

async function pick({ parsed, key, fetchFunction, now, blocklistPath, say, complain, playCheck }) {
  const chartPath = resolve(parsed.chart);
  const outputPath = resolve(parsed.output);
  if (chartPath === outputPath) {
    throw new PickError(`The output ${outputPath} and the chart are the same file: nothing was written.`);
  }
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(chartPath));
  } catch (error) {
    throw new PickError(`Could not read the chart ${chartPath} as UTF-8: ${error.message}`);
  }
  const { items, errors } = parseChartText(text);
  if (errors.length > 0) {
    throw new PickError([...errors.map((error) => `${chartPath}:${error.line}: ${error.reason}`), `${errors.length} bad line(s): nothing was written.`].join('\n'));
  }
  if (items.length === 0) {
    throw new PickError(`The chart ${chartPath} has no songs: nothing was written.`);
  }
  const blocklist = readBlocklist(blocklistPath);
  const earlier = await fetchEarlierSongs(fetchFunction, parsed.earlierUrl);

  // The chart's own links are ignored: a song is its words only. The list grows (R2-3d 누적): the earlier songs the chart
  // no longer holds follow the chart's songs in their earlier order, and the last of them go past the cap.
  const songs = items.map((item) => ({ title: item.title, artist: item.artist }));
  const listed = new Set(songs.map(sameSongKey));
  const kept = [];
  for (const item of earlier) {
    if (!listed.has(sameSongKey(item))) {
      listed.add(sameSongKey(item));
      kept.push({ title: item.title, artist: item.artist });
    }
  }
  const room = Math.max(0, MR_CATALOG_MAX_ITEMS - songs.length);
  const pastCap = Math.max(0, kept.length - room);
  songs.push(...kept.slice(0, room));
  const results = songs.map((song) => ({ song, videoId: undefined, reason: 'no candidate passed', reused: false }));
  const state = { searches: 0, playChecks: 0, playLimitReached: false, searchesStopped: null };
  const played = new Map();
  // The earlier ids may use the play checks but those kept for this run's searches (2 a search), so a long list never
  // takes the checks the new songs need.
  const reusePlayLimit = Math.max(0, parsed.maxPlayChecks - Math.min(parsed.maxPlayChecks, 2 * parsed.maxSearches));
  /**
   * Whether the video plays in the app; null when the limit of play checks is reached (the run's limit, or the lower one
   * an earlier id is given). A video is checked once a run. A browser that cannot run stops the run.
   */
  const plays = async (videoId, limit = parsed.maxPlayChecks) => {
    if (played.has(videoId)) {
      return played.get(videoId);
    }
    if (state.playChecks >= limit) {
      if (limit === parsed.maxPlayChecks) {
        state.playLimitReached = true;
      }
      return null;
    }
    state.playChecks += 1;
    let result;
    try {
      result = (await playCheck(videoId)) === true;
    } catch (error) {
      // The play check answers false for a problem of one video; a throw means the browser is gone, which says nothing of the videos.
      throw new PickError(`The play check stopped, so nothing was written: ${error instanceof Error ? error.message : 'unknown error'}`);
    }
    played.set(videoId, result);
    return result;
  };

  // 1. The earlier ids: checked again with every rule but the search, or not used.
  const earlierIds = new Map();
  for (const item of earlier) {
    if (item.videoId !== undefined && !earlierIds.has(sameSongKey(item))) {
      earlierIds.set(sameSongKey(item), item.videoId);
    }
  }
  const toRecheck = results.filter((result) => earlierIds.has(sameSongKey(result.song)));
  if (toRecheck.length > 0) {
    let facts;
    try {
      facts = await fetchFacts(fetchFunction, key, [...new Set(toRecheck.map((result) => earlierIds.get(sameSongKey(result.song))))]);
    } catch (error) {
      throw new PickError(`Could not check the earlier ids again, so nothing was written: ${error.message}`);
    }
    for (const result of toRecheck) {
      const videoId = earlierIds.get(sameSongKey(result.song));
      const found = facts.get(videoId);
      if (found === undefined) {
        result.reason = 'the earlier video is gone or private';
      } else if (rankCandidates(result.song, [found], blocklist).length === 0) {
        result.reason = 'the earlier video no longer passes the checks';
      } else {
        // Past the play-check limit an id that videos.list passed again stays unplayed, so a long list keeps its videos.
        const playable = await plays(videoId, reusePlayLimit);
        if (playable === false) {
          result.reason = 'the earlier video does not play in the app';
        } else {
          result.videoId = videoId;
          result.reused = true;
        }
      }
    }
  }

  // 2. The songs that are left: search.list, then the same checks and the play check, the first pass wins.
  for (const result of results) {
    if (result.videoId !== undefined) {
      continue;
    }
    if (state.playLimitReached) {
      result.reason = 'play-check limit reached';
      continue;
    }
    if (state.searchesStopped !== null) {
      result.reason = 'searches stopped after an API error';
      continue;
    }
    if (state.searches >= parsed.maxSearches) {
      result.reason = 'search limit reached';
      continue;
    }
    state.searches += 1;
    let candidates;
    let foundAny;
    try {
      const answer = await callApi(fetchFunction, key, 'search', {
        part: 'snippet',
        q: [result.song.title, result.song.artist, 'MR'].filter((part) => part !== '').join(' '),
        type: 'video',
        videoEmbeddable: 'true',
        regionCode: 'KR',
        maxResults: String(RESULTS_PER_SEARCH)
      });
      const ids = [...new Set((Array.isArray(answer.items) ? answer.items : []).map((item) => item?.id?.videoId).filter((id) => typeof id === 'string'))];
      foundAny = ids.length > 0;
      const facts = ids.length === 0 ? new Map() : await fetchFacts(fetchFunction, key, ids);
      candidates = rankCandidates(result.song, ids.map((id) => facts.get(id)).filter((fact) => fact !== undefined), blocklist);
    } catch (error) {
      state.searchesStopped = error.message;
      result.reason = 'searches stopped after an API error';
      continue;
    }
    if (candidates.length === 0) {
      result.reason = foundAny ? 'no result fits the title, the artist or the player rules' : 'the search found no video';
      continue;
    }
    result.reason = 'no candidate played in the app';
    for (const candidate of candidates) {
      const playable = await plays(candidate.id);
      if (playable === null) {
        result.reason = 'play-check limit reached';
        break;
      }
      if (playable) {
        result.videoId = candidate.id;
        break;
      }
    }
  }

  const listItems = results.map((result) => (result.videoId === undefined ? result.song : { ...result.song, videoId: result.videoId }));
  const withVideo = results.filter((result) => result.videoId !== undefined).length;
  say(`Songs in the chart: ${items.length}`);
  say(`Songs kept from the earlier list: ${results.length - items.length}`);
  if (pastCap > 0) {
    say(`${pastCap} earlier songs past the cap of ${MR_CATALOG_MAX_ITEMS} were dropped`);
  }
  say(`Songs with a video: ${withVideo}`);
  say(`Reused after a re-check: ${results.filter((result) => result.reused).length}`);
  say(`Searches: ${state.searches}`);
  say(`Play checks: ${state.playChecks}`);
  if (state.searchesStopped !== null) {
    say(`Searches stopped: ${state.searchesStopped}. The songs left are without a video.`);
  }
  for (const result of results.filter((entry) => entry.videoId === undefined)) {
    say(`No video: ${result.song.title} — ${result.song.artist} — ${result.reason}`);
  }

  const refusal = deployGuard(withVideo, earlier.filter((item) => item.videoId !== undefined).length);
  if (refusal !== null) {
    complain(`${refusal}. The output file was not written.`);
    return 1;
  }
  const date = koreaDate(now);
  const catalog = { version: 1, updated: date, checked: date, items: listItems };
  const problems = checkMrCatalogStrict(catalog);
  if (problems.length > 0) {
    complain([...problems, 'The list does not pass the check: nothing was written.'].join('\n'));
    return 1;
  }
  writeWhole(outputPath, `${JSON.stringify(catalog, null, 2)}\n`);
  say(`Wrote ${listItems.length} songs (${withVideo} with a video) to ${outputPath}`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === SCRIPT_PATH) {
  process.exitCode = await main(process.argv.slice(2));
}
