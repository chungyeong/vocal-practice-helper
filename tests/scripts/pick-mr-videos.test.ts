import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MR_CATALOG_MAX_ITEMS, MR_CATALOG_URL, checkMrCatalogStrict, type MrCatalog } from '../../src/catalog/mr-catalog';
// @ts-expect-error The script is plain JavaScript with no type declarations.
import * as pickModule from '../../scripts/pick-mr-videos.mjs';
// @ts-expect-error The script is plain JavaScript with no type declarations.
import * as playModule from '../../scripts/mr-play-check.mjs';

// Redesign 2026-11 §7 R2-3d 배치 2-5, 7 and 인수: scripts/pick-mr-videos.mjs reads the chart and the earlier list, picks a
// video per song with the YouTube Data API and the app's play check, and writes the new list or nothing. Nothing here
// reaches the network or opens a browser: fetch and the play check are fakes.

const pick = pickModule as {
  DEFAULT_MAX_SEARCHES: number;
  DEFAULT_MAX_PLAY_CHECKS: number;
  main(args: string[], options: RunOptions): Promise<number>;
};
const play = playModule as {
  PLAY_TIMEOUT_MS: number;
  buildPlayerPage(videoId: string, origin?: string): string;
  createPlayChecker(options: CheckerOptions): Promise<{ check(videoId: string): Promise<boolean>; close(): Promise<void> }>;
};

interface PlayerEvent {
  type: 'state' | 'error';
  value: number;
  atMs: number;
}

interface FakePage {
  readEvents(): Promise<PlayerEvent[]>;
  close(): Promise<void>;
}

interface FakeBrowser {
  isConnected(): boolean;
  openPage(videoId: string, timeoutMs: number): Promise<FakePage>;
  close(): Promise<void>;
}

interface CheckerOptions {
  timeoutMs?: number;
  launch?: () => Promise<FakeBrowser>;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
}

interface RunOptions {
  fetch: typeof fetch;
  playCheck: (videoId: string) => Promise<boolean>;
  now: Date;
  env: Record<string, string | undefined>;
  keyFile: string;
  blocklistPath: string;
  stdout: { write(text: string): void };
  stderr: { write(text: string): void };
}

const KEY = 'AIzaSy-test-key-0123456789';
const SEARCH_URL = 'https://www.googleapis.com/youtube/v3/search';
const VIDEOS_URL = 'https://www.googleapis.com/youtube/v3/videos';
const NOW = new Date('2026-12-05T03:00:00Z');

interface Facts {
  id: string;
  title: string;
  channel?: string;
  duration?: string;
  embeddable?: boolean;
  privacy?: string;
  region?: { blocked?: string[]; allowed?: string[] };
}

const id = (n: number): string => `vid${String(n).padStart(8, '0')}`;
const goodFacts = (n: number, song: string, artist: string, extra: Partial<Facts> = {}): Facts => ({ id: id(n), title: `${artist} - ${song} MR`, ...extra });
const query = (song: string, artist: string): string => `${song} ${artist} MR`;

const S1 = { title: '밤편지', artist: '아이유' };
const S2 = { title: '좋은날', artist: '아이유' };
const S3 = { title: '응급실(쾌걸춘향OST)', artist: 'izi' };

interface World {
  /** Search results by the query text. */
  searches: Map<string, string[]>;
  videos: Map<string, Facts>;
  /** The answer for the earlier list's address. */
  earlier: { status: number; body: string } | Error;
  /** Status of every search call from the n-th (counted from 1) on; others answer 200. */
  searchFailsFrom?: { n: number; status: number };
  videosFail?: number;
  calls: { url: URL; headers: Record<string, string> }[];
}

function newWorld(): World {
  return { searches: new Map(), videos: new Map(), earlier: { status: 404, body: '' }, calls: [] };
}

function apiVideo(facts: Facts) {
  return {
    id: facts.id,
    snippet: { title: facts.title, channelTitle: facts.channel ?? 'Karaoke Channel' },
    contentDetails: { duration: facts.duration ?? 'PT3M20S', ...(facts.region ? { regionRestriction: facts.region } : {}) },
    status: { embeddable: facts.embeddable ?? true, privacyStatus: facts.privacy ?? 'public' }
  };
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function fakeFetch(world: World): typeof fetch {
  let searchCount = 0;
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    world.calls.push({ url, headers: { ...(init?.headers as Record<string, string> | undefined) } });
    if (url.origin + url.pathname === earlierUrl()) {
      if (world.earlier instanceof Error) {
        throw world.earlier;
      }
      return new Response(world.earlier.body, { status: world.earlier.status });
    }
    if (url.href.startsWith(SEARCH_URL)) {
      searchCount += 1;
      if (world.searchFailsFrom && searchCount >= world.searchFailsFrom.n) {
        return json(world.searchFailsFrom.status, { error: { code: world.searchFailsFrom.status, message: 'quotaExceeded' } });
      }
      const ids = world.searches.get(url.searchParams.get('q') ?? '') ?? [];
      return json(200, { items: ids.map((videoId) => ({ id: { kind: 'youtube#video', videoId } })) });
    }
    if (url.href.startsWith(VIDEOS_URL)) {
      if (world.videosFail !== undefined) {
        return json(world.videosFail, { error: { code: world.videosFail } });
      }
      const wanted = (url.searchParams.get('id') ?? '').split(',');
      const found = wanted.map((videoId) => world.videos.get(videoId)).filter((facts): facts is Facts => facts !== undefined);
      return json(200, { items: found.reverse().map(apiVideo) });
    }
    throw new Error(`unexpected request to ${url.href}`);
  }) as typeof fetch;
}

let earlierAddress = MR_CATALOG_URL;
const earlierUrl = (): string => earlierAddress;

const searchCalls = (world: World) => world.calls.filter((call) => call.url.href.startsWith(SEARCH_URL));
const videosCalls = (world: World) => world.calls.filter((call) => call.url.href.startsWith(VIDEOS_URL));
const apiCalls = (world: World) => world.calls.filter((call) => call.url.hostname === 'www.googleapis.com');

function catalogText(items: { title: string; artist: string; videoId?: string }[], extra: Partial<MrCatalog> = {}): string {
  return JSON.stringify({ version: 1, updated: '2026-11-20', checked: '2026-11-20', items, ...extra });
}

let dir = '';
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pick-mr-'));
  earlierAddress = MR_CATALOG_URL;
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

interface Run {
  code: number;
  out: string;
  err: string;
  list: (MrCatalog & { items: { title: string; artist: string; videoId?: string }[] }) | null;
  played: string[];
}

interface RunSetup {
  songs: { title: string; artist: string }[];
  chartText?: string;
  args?: string[];
  passes?: (videoId: string) => boolean;
  /** The play check throws this: the browser is gone, not one video. */
  playFails?: Error;
  now?: Date;
  env?: Record<string, string | undefined>;
  keyFile?: string;
  blocklist?: string;
  fetchOverride?: typeof fetch;
}

async function run(world: World, setup: RunSetup): Promise<Run> {
  const chart = join(dir, 'chart.txt');
  const output = join(dir, 'out', 'mr-catalog.json');
  const blocklistPath = join(dir, 'blocklist.txt');
  writeFileSync(chart, setup.chartText ?? `${setup.songs.map((song) => `${song.title} - ${song.artist}`).join('\n')}\n`);
  writeFileSync(blocklistPath, setup.blocklist ?? '# nothing blocked\n');
  const played: string[] = [];
  let out = '';
  let err = '';
  const code = await pick.main([chart, output, ...(setup.args ?? [])], {
    fetch: setup.fetchOverride ?? fakeFetch(world),
    playCheck: async (videoId) => {
      played.push(videoId);
      if (setup.playFails) {
        throw setup.playFails;
      }
      return (setup.passes ?? (() => true))(videoId);
    },
    now: setup.now ?? NOW,
    env: setup.env ?? { YOUTUBE_DATA_API_KEY: KEY },
    keyFile: setup.keyFile ?? join(dir, 'no-such-key-file'),
    blocklistPath,
    stdout: { write: (text) => { out += text; } },
    stderr: { write: (text) => { err += text; } }
  });
  return { code, out, err, list: existsSync(output) ? JSON.parse(readFileSync(output, 'utf8')) : null, played };
}

/** A world where each song has one good candidate found by its search: video number n for the n-th song. */
function worldWithCandidates(songs: { title: string; artist: string }[]): World {
  const world = newWorld();
  songs.forEach((song, index) => {
    const facts = goodFacts(index + 1, song.title, song.artist);
    world.videos.set(facts.id, facts);
    world.searches.set(query(song.title, song.artist), [facts.id]);
  });
  return world;
}

describe('the limits the spec names', () => {
  it('is 90 searches and 400 play checks by default', () => {
    expect(pick.DEFAULT_MAX_SEARCHES).toBe(90);
    expect(pick.DEFAULT_MAX_PLAY_CHECKS).toBe(400);
  });

  it('searches 90 times at most when no flag is given, over a chart of 91 songs', async () => {
    const songs = Array.from({ length: 91 }, (_, n) => ({ title: `Song${n}`, artist: 'Artist' }));
    const world = worldWithCandidates(songs);

    const result = await run(world, { songs });

    expect(searchCalls(world)).toHaveLength(90);
    expect(result.list?.items.filter((item) => item.videoId !== undefined)).toHaveLength(90);
    expect(result.list?.items[90]?.videoId).toBeUndefined();
  });

  it('play-checks 400 times at most when no flag is given, over 450 earlier ids, keeping 180 for the searches, and keeps the 230 it did not play', async () => {
    const world = newWorld();
    const songs = Array.from({ length: 450 }, (_, n) => ({ title: `Song${n}`, artist: 'Artist' }));
    const earlier = songs.map((song, n) => {
      const facts = goodFacts(n + 1, song.title, song.artist);
      world.videos.set(facts.id, facts);
      return { ...song, videoId: facts.id };
    });
    world.earlier = { status: 200, body: catalogText(earlier) };

    const result = await run(world, { songs });

    // 180 checks (2 for each of the 90 searches) stay for new picks; the 230 past the 220 passed videos.list again and
    // stay unplayed (R2-3d 누적).
    expect(result.played).toHaveLength(220);
    expect(result.list?.items.filter((item) => item.videoId !== undefined)).toHaveLength(450);
    expect(searchCalls(world)).toHaveLength(0);
  });
});

describe('picking for a chart with no earlier list', () => {
  it('starts empty when the earlier list answers 404, searches each song and writes the list in chart order', async () => {
    const songs = [S1, S2, S3];
    const world = worldWithCandidates(songs);

    const result = await run(world, { songs });

    expect(result.code).toBe(0);
    expect(result.list?.items).toEqual([
      { ...S1, videoId: id(1) },
      { ...S2, videoId: id(2) },
      { ...S3, videoId: id(3) }
    ]);
    expect(result.list && checkMrCatalogStrict(result.list)).toEqual([]);
    expect(result.list?.version).toBe(1);
    expect(searchCalls(world)).toHaveLength(3);
  });

  it('asks the earlier list address, the app\'s own by default and --earlier-url when given, with no API key', async () => {
    const world = worldWithCandidates([S1]);
    await run(world, { songs: [S1] });
    const first = world.calls[0];

    expect(first?.url.href).toBe(MR_CATALOG_URL);
    expect(JSON.stringify(first?.headers)).not.toContain(KEY);

    earlierAddress = 'https://example.test/other.json';
    const other = worldWithCandidates([S1]);
    await run(other, { songs: [S1], args: ['--earlier-url', 'https://example.test/other.json'] });

    expect(other.calls[0]?.url.href).toBe('https://example.test/other.json');
  });

  it('writes the same order and one entry for a song the chart repeats, and the song with no candidate has no video', async () => {
    const world = worldWithCandidates([S1, S3]);

    const result = await run(world, { songs: [S1, S2, S1, S3] });

    expect(result.list?.items.map((item) => item.title)).toEqual([S1.title, S2.title, S3.title]);
    expect(result.list?.items[1]).toEqual(S2);
    expect(Object.keys(result.list?.items[1] ?? {})).not.toContain('videoId');
  });

  it('sets updated and checked to the Korean date of the run, at 16:00 UTC already the next day', async () => {
    const world = worldWithCandidates([S1]);

    const result = await run(world, { songs: [S1], now: new Date('2026-12-04T16:00:00Z') });

    expect(result.list?.updated).toBe('2026-12-05');
    expect(result.list?.checked).toBe('2026-12-05');
  });

  it('sets the date of the day before for 14:59 UTC', async () => {
    const world = worldWithCandidates([S1]);

    const result = await run(world, { songs: [S1], now: new Date('2026-12-04T14:59:00Z') });

    expect(result.list?.updated).toBe('2026-12-04');
  });
});

describe('the earlier list: what stops the run', () => {
  it.each([
    ['a 500 answer', { status: 500, body: 'oops' }],
    ['a 403 answer', { status: 403, body: '{}' }],
    ['an answer that is no JSON', { status: 200, body: '<html>not json' }],
    ['a list with no checked date', { status: 200, body: JSON.stringify({ version: 1, updated: '2026-11-20', items: [] }) }],
    ['a list with a bad video id', { status: 200, body: catalogText([{ title: 'A', artist: 'B', videoId: 'short' }]) }],
    ['a network error', new Error('connect ECONNRESET')]
  ])('exits non-zero with no output and no API call for %s', async (_name, earlier) => {
    const world = worldWithCandidates([S1]);
    world.earlier = earlier;

    const result = await run(world, { songs: [S1] });

    expect(result.code).not.toBe(0);
    expect(result.list).toBeNull();
    expect(apiCalls(world)).toHaveLength(0);
    expect(result.err).not.toBe('');
  });
});

describe('an earlier id is checked again, and kept only if it passes', () => {
  function earlierWith(world: World, items: { title: string; artist: string; videoId?: string }[]): void {
    world.earlier = { status: 200, body: catalogText(items, { checked: '2026-01-01' }) };
  }

  it('is kept without a search when videos.list and the play check pass, whatever the old checked date says', async () => {
    const world = newWorld();
    const kept = goodFacts(50, S1.title, S1.artist);
    world.videos.set(kept.id, kept);
    earlierWith(world, [{ ...S1, videoId: kept.id }]);

    const result = await run(world, { songs: [S1] });

    expect(result.code).toBe(0);
    expect(result.list?.items).toEqual([{ ...S1, videoId: kept.id }]);
    expect(searchCalls(world)).toHaveLength(0);
    expect(videosCalls(world)).toHaveLength(1);
    expect(videosCalls(world)[0]?.url.searchParams.get('id')).toBe(kept.id);
    expect(result.played).toEqual([kept.id]);
    expect(result.out).toMatch(/Reused after a re-check: 1/);
  });

  it('finds the earlier song through the NFC form, letter case and spaces', async () => {
    const world = newWorld();
    const kept = goodFacts(50, 'Love Poem', 'IU');
    world.videos.set(kept.id, kept);
    earlierWith(world, [{ title: 'LOVE POEM'.normalize('NFD'), artist: ' iu ', videoId: kept.id }]);

    const result = await run(world, { songs: [{ title: 'Love Poem', artist: 'IU' }] });

    expect(result.list?.items[0]?.videoId).toBe(kept.id);
    expect(searchCalls(world)).toHaveLength(0);
  });

  it('finds the earlier song when only the spaces inside the title or the artist differ', async () => {
    const world = newWorld();
    const kept = goodFacts(51, 'Love Poem', 'IU');
    world.videos.set(kept.id, kept);
    earlierWith(world, [{ title: 'LovePoem', artist: 'I U', videoId: kept.id }]);

    const result = await run(world, { songs: [{ title: 'Love  Poem', artist: 'IU' }] });

    expect(result.list?.items[0]?.videoId).toBe(kept.id);
    expect(searchCalls(world)).toHaveLength(0);
  });

  it('asks videos.list for 50 ids at a time', async () => {
    const world = newWorld();
    const songs = Array.from({ length: 120 }, (_, n) => ({ title: `Song${n}`, artist: 'Artist' }));
    const earlier = songs.map((song, n) => {
      const facts = goodFacts(n + 1, song.title, song.artist);
      world.videos.set(facts.id, facts);
      return { ...song, videoId: facts.id };
    });
    earlierWith(world, earlier);

    const result = await run(world, { songs });

    expect(videosCalls(world).map((call) => (call.url.searchParams.get('id') ?? '').split(',').length)).toEqual([50, 50, 20]);
    expect(result.list?.items.every((item) => item.videoId !== undefined)).toBe(true);
    expect(searchCalls(world)).toHaveLength(0);
  });

  const stale = (n: number) => goodFacts(n, S1.title, S1.artist);
  it.each([
    ['now marked with a key change', { ...stale(60), title: '아이유 - 밤편지 MR [-2키]' }, undefined, undefined],
    ['on the blocklist', stale(60), undefined, id(60)],
    ['no longer returned by videos.list (deleted)', undefined, undefined, undefined],
    ['private now', { ...stale(60), privacy: 'private' }, undefined, undefined],
    ['blocked in Korea now', { ...stale(60), region: { blocked: ['KR'] } }, undefined, undefined],
    ['allowed only outside Korea now', { ...stale(60), region: { allowed: ['US', 'JP'] } }, undefined, undefined],
    ['no longer embeddable', { ...stale(60), embeddable: false }, undefined, undefined],
    ['of another artist now', { ...stale(60), title: '박효신 - 밤편지 MR', channel: 'Y' }, undefined, undefined],
    ['failing the play check', stale(60), (videoId: string) => videoId !== id(60), undefined]
  ])('is not reused when it is %s: the song is searched again', async (_name, facts, passes, blocked) => {
    const world = newWorld();
    if (facts) {
      world.videos.set(facts.id, facts);
    }
    const fresh = goodFacts(61, S1.title, S1.artist);
    world.videos.set(fresh.id, fresh);
    world.searches.set(query(S1.title, S1.artist), [fresh.id]);
    earlierWith(world, [{ ...S1, videoId: id(60) }]);

    const result = await run(world, { songs: [S1], passes, blocklist: blocked ? `# note\n${blocked}\n` : undefined });

    expect(result.code).toBe(0);
    expect(result.list?.items).toEqual([{ ...S1, videoId: id(61) }]);
    expect(searchCalls(world)).toHaveLength(1);
  });

  it('is kept without a play check when the play-check limit was reached before it, as videos.list passed it again', async () => {
    const world = newWorld();
    const first = goodFacts(70, S1.title, S1.artist);
    const second = goodFacts(71, S2.title, S2.artist);
    world.videos.set(first.id, first);
    world.videos.set(second.id, second);
    earlierWith(world, [{ ...S1, videoId: first.id }, { ...S2, videoId: second.id }]);

    const result = await run(world, { songs: [S1, S2], args: ['--max-play-checks', '1', '--max-searches', '0'] });

    expect(result.played).toEqual([first.id]);
    expect(result.list?.items).toEqual([{ ...S1, videoId: first.id }, { ...S2, videoId: second.id }]);
    expect(searchCalls(world)).toHaveLength(0);
    expect(result.out).toMatch(/Reused after a re-check: 2/);
  });

  it('stops with no output when videos.list fails during the re-check', async () => {
    const world = newWorld();
    world.videosFail = 500;
    earlierWith(world, [{ ...S1, videoId: id(80) }]);

    const result = await run(world, { songs: [S1] });

    expect(result.code).not.toBe(0);
    expect(result.list).toBeNull();
    expect(searchCalls(world)).toHaveLength(0);
  });

  it('does not take an id the chart line holds for the earlier one', async () => {
    const world = newWorld();
    const kept = goodFacts(50, S1.title, S1.artist);
    world.videos.set(kept.id, kept);
    earlierWith(world, [{ ...S1, videoId: kept.id }]);

    const result = await run(world, { songs: [S1], chartText: `${S1.title} - ${S1.artist} | https://youtu.be/AAAAAAAAAAA\n` });

    expect(result.list?.items[0]?.videoId).toBe(kept.id);
  });
});

describe('the list grows: songs that left the chart stay (R2-3d 누적, owner 2026-12-05)', () => {
  it('keeps an earlier song that left the chart after the chart songs, with its id when the re-check passes, and searches only the new song', async () => {
    const world = worldWithCandidates([S1, S2]);
    const gone = goodFacts(90, S3.title, S3.artist);
    const kept = goodFacts(91, S1.title, S1.artist);
    world.videos.set(gone.id, gone);
    world.videos.set(kept.id, kept);
    world.earlier = { status: 200, body: catalogText([{ ...S3, videoId: gone.id }, { ...S1, videoId: kept.id }]) };

    const result = await run(world, { songs: [S1, S2] });

    expect(result.code).toBe(0);
    expect(result.list?.items).toEqual([{ ...S1, videoId: kept.id }, { ...S2, videoId: id(2) }, { ...S3, videoId: gone.id }]);
    expect(searchCalls(world).map((call) => call.url.searchParams.get('q'))).toEqual([query(S2.title, S2.artist)]);
    expect(result.out).toMatch(/Songs in the chart: 2/);
    expect(result.out).toMatch(/Songs kept from the earlier list: 1/);
  });

  it('searches an earlier song without a video only after every chart song, so the chart comes first under the search limit', async () => {
    const world = worldWithCandidates([S1, S3]);
    world.earlier = { status: 200, body: catalogText([S3]) };

    const result = await run(world, { songs: [S1], args: ['--max-searches', '1'] });

    expect(searchCalls(world).map((call) => call.url.searchParams.get('q'))).toEqual([query(S1.title, S1.artist)]);
    expect(result.list?.items).toEqual([{ ...S1, videoId: id(1) }, S3]);
  });

  it('finds a video for an earlier song without one when searches are left', async () => {
    const world = worldWithCandidates([S1, S3]);
    world.earlier = { status: 200, body: catalogText([S3]) };

    const result = await run(world, { songs: [S1] });

    expect(result.list?.items).toEqual([{ ...S1, videoId: id(1) }, { ...S3, videoId: id(2) }]);
  });

  it('drops an earlier song whose id fails the re-check to a search, and keeps it without a video when nothing passes', async () => {
    const world = worldWithCandidates([S1]);
    world.videos.set(id(92), { ...goodFacts(92, S3.title, S3.artist), privacy: 'private' });
    world.earlier = { status: 200, body: catalogText([{ ...S3, videoId: id(92) }]) };

    const result = await run(world, { songs: [S1] });

    expect(result.list?.items).toEqual([{ ...S1, videoId: id(1) }, S3]);
    expect(searchCalls(world)).toHaveLength(2);
  });

  it('leaves the play checks a search needs to the new songs, however many earlier ids there are', async () => {
    const world = worldWithCandidates([S1]);
    const earlier = Array.from({ length: 5 }, (_, n) => {
      const facts = goodFacts(200 + n, `Old${n}`, 'A');
      world.videos.set(facts.id, facts);
      return { title: `Old${n}`, artist: 'A', videoId: facts.id };
    });
    world.earlier = { status: 200, body: catalogText(earlier) };

    const result = await run(world, { songs: [S1], args: ['--max-play-checks', '4', '--max-searches', '1'] });

    expect(result.played).toEqual([id(200), id(201), id(1)]);
    expect(result.list?.items.every((item) => item.videoId !== undefined)).toBe(true);
  });

  it.each([
    ['the chart holds it with other spaces and letter case', [{ title: '밤 편지', artist: '아이유' }], [S1]],
    ['the earlier list holds it twice', [S3, S3], [S1, S3]]
  ])('keeps one entry when %s', async (_name, earlier, expected) => {
    const world = worldWithCandidates([S1]);
    world.earlier = { status: 200, body: catalogText(earlier) };

    const result = await run(world, { songs: [S1], args: ['--max-searches', '1'] });

    expect(result.list?.items.map((item) => item.title)).toEqual(expected.map((item) => item.title));
  });

  it('holds at most the cap: the chart songs first, then the earlier songs in their order, the last ones dropped', async () => {
    const world = worldWithCandidates([S1]);
    const earlier = Array.from({ length: MR_CATALOG_MAX_ITEMS }, (_, n) => ({ title: `Old${n}`, artist: 'A' }));
    world.earlier = { status: 200, body: catalogText(earlier) };

    const result = await run(world, { songs: [S1, S2], args: ['--max-searches', '1'] });

    const titles = result.list?.items.map((item) => item.title) ?? [];
    expect(titles).toHaveLength(MR_CATALOG_MAX_ITEMS);
    expect(titles.slice(0, 3)).toEqual([S1.title, S2.title, 'Old0']);
    expect(titles.at(-1)).toBe(`Old${MR_CATALOG_MAX_ITEMS - 3}`);
    expect(result.out).toMatch(/2 earlier songs past the cap of 2000 were dropped/);
  });
});

describe('searching for a song with no earlier id', () => {
  it('asks search.list with the song, MR, video type, embeddable, Korea and 10 results', async () => {
    const world = worldWithCandidates([S1]);

    await run(world, { songs: [S1] });
    const params = searchCalls(world)[0]?.url.searchParams;

    expect(params?.get('q')).toBe(query(S1.title, S1.artist));
    expect(params?.get('type')).toBe('video');
    expect(params?.get('videoEmbeddable')).toBe('true');
    expect(params?.get('regionCode')).toBe('KR');
    expect(params?.get('maxResults')).toBe('10');
    expect(videosCalls(world)[0]?.url.searchParams.get('part')).toBe('snippet,contentDetails,status');
  });

  it('asks without the artist for a song that has none', async () => {
    const world = newWorld();
    world.searches.set('Solo MR', []);

    await run(world, { songs: [{ title: 'Solo', artist: '' }] });

    expect(searchCalls(world)[0]?.url.searchParams.get('q')).toBe('Solo MR');
  });

  it('ignores the video ids a chart line holds: the id of the list comes from this run\'s checks', async () => {
    const world = worldWithCandidates([S1]);

    const result = await run(world, { songs: [S1, S2], chartText: `${S1.title} - ${S1.artist} | https://youtu.be/AAAAAAAAAAA\n${S2.title} - ${S2.artist} | https://youtu.be/BBBBBBBBBBB\n` });

    expect(result.list?.items).toEqual([{ ...S1, videoId: id(1) }, S2]);
    expect(videosCalls(world).flatMap((call) => (call.url.searchParams.get('id') ?? '').split(','))).not.toContain('AAAAAAAAAAA');
  });

  it('takes the first candidate that passes the play check and goes no further', async () => {
    const world = newWorld();
    const [a, b, c] = [goodFacts(1, S1.title, S1.artist), goodFacts(2, S1.title, S1.artist), goodFacts(3, S1.title, S1.artist)];
    for (const facts of [a, b, c]) {
      world.videos.set(facts.id, facts);
    }
    world.searches.set(query(S1.title, S1.artist), [a.id, b.id, c.id]);

    const result = await run(world, { songs: [S1], passes: (videoId) => videoId !== a.id });

    expect(result.played).toEqual([a.id, b.id]);
    expect(result.list?.items[0]?.videoId).toBe(b.id);
  });

  it('puts an original-key candidate before an earlier result and skips a key-changed one without a play check', async () => {
    const world = newWorld();
    const plain = goodFacts(1, S1.title, S1.artist);
    const shifted = { ...goodFacts(2, S1.title, S1.artist), title: '아이유 - 밤편지 MR 원키-1/G' };
    const original = { ...goodFacts(3, S1.title, S1.artist), title: '아이유 - 밤편지 MR 원키' };
    for (const facts of [plain, shifted, original]) {
      world.videos.set(facts.id, facts);
    }
    world.searches.set(query(S1.title, S1.artist), [plain.id, shifted.id, original.id]);

    const result = await run(world, { songs: [S1] });

    expect(result.played).toEqual([original.id]);
    expect(result.list?.items[0]?.videoId).toBe(original.id);
  });

  it('does not pick a candidate of the same title by another artist', async () => {
    const world = newWorld();
    const other = { ...goodFacts(1, S1.title, S1.artist), title: '박효신 - 밤편지 MR', channel: 'Y' };
    world.videos.set(other.id, other);
    world.searches.set(query(S1.title, S1.artist), [other.id]);
    const own = goodFacts(2, S2.title, S2.artist);
    world.videos.set(own.id, own);
    world.searches.set(query(S2.title, S2.artist), [own.id]);

    const result = await run(world, { songs: [S1, S2] });

    expect(result.played).toEqual([own.id]);
    expect(result.list?.items.find((item) => item.title === S1.title)?.videoId).toBeUndefined();
  });

  it('skips a candidate on the blocklist file, whose lines may carry comments and blanks', async () => {
    const world = newWorld();
    const listed = goodFacts(1, S1.title, S1.artist);
    const other = goodFacts(2, S1.title, S1.artist);
    world.videos.set(listed.id, listed);
    world.videos.set(other.id, other);
    world.searches.set(query(S1.title, S1.artist), [listed.id, other.id]);

    const result = await run(world, { songs: [S1], blocklist: `# found by a student\n\n  ${listed.id}  \n` });

    expect(result.played).toEqual([other.id]);
    expect(result.list?.items[0]?.videoId).toBe(other.id);
  });

  it('keeps the search order of the candidates when videos.list answers in another order', async () => {
    const world = newWorld();
    const a = goodFacts(1, S1.title, S1.artist);
    const b = goodFacts(2, S1.title, S1.artist);
    world.videos.set(a.id, a);
    world.videos.set(b.id, b);
    world.searches.set(query(S1.title, S1.artist), [a.id, b.id]);

    const result = await run(world, { songs: [S1] });

    expect(result.list?.items[0]?.videoId).toBe(a.id);
  });
});

describe('the limits and the API errors while searching', () => {
  const songs = [S1, S2, S3, { title: '사랑', artist: '가수' }];

  it('does not search more than --max-searches times, and names the songs left without a video', async () => {
    const world = worldWithCandidates(songs);

    const result = await run(world, { songs, args: ['--max-searches', '2'] });

    expect(searchCalls(world)).toHaveLength(2);
    expect(result.list?.items.map((item) => item.videoId !== undefined)).toEqual([true, true, false, false]);
    expect(result.out).toMatch(/응급실\(쾌걸춘향OST\) — izi — .*limit/);
  });

  it('does not play-check more than --max-play-checks times, and leaves the rest without a video', async () => {
    const world = newWorld();
    const candidates = [1, 2, 3, 4, 5].map((n) => goodFacts(n, S1.title, S1.artist));
    for (const facts of candidates) {
      world.videos.set(facts.id, facts);
    }
    world.searches.set(query(S1.title, S1.artist), candidates.map((facts) => facts.id));
    const second = goodFacts(9, S2.title, S2.artist);
    world.videos.set(second.id, second);
    world.searches.set(query(S2.title, S2.artist), [second.id]);

    const result = await run(world, { songs: [S1, S2], args: ['--max-play-checks', '3'], passes: () => false });

    expect(result.played).toHaveLength(3);
    expect(result.code).not.toBe(0);
    expect(searchCalls(world)).toHaveLength(1);
  });

  it('stops at once with its own message and no output when the browser of the play check is gone', async () => {
    const world = worldWithCandidates(songs);

    const result = await run(world, { songs, playFails: new Error('Could not start the play-check browser: no Chromium') });

    expect(result.code).not.toBe(0);
    expect(result.list).toBeNull();
    expect(searchCalls(world)).toHaveLength(1);
    expect(result.played).toHaveLength(1);
    expect(result.err).toMatch(/play-check browser/);
    expect(result.err).not.toMatch(/lookups/);
  });

  it('stops with no output and no search when the browser is gone at the check of an earlier id', async () => {
    const world = worldWithCandidates(songs);
    const kept = goodFacts(50, S1.title, S1.artist);
    world.videos.set(kept.id, kept);
    world.earlier = { status: 200, body: catalogText([{ ...S1, videoId: kept.id }]) };

    const result = await run(world, { songs, playFails: new Error('Target closed') });

    expect(result.code).not.toBe(0);
    expect(result.list).toBeNull();
    expect(searchCalls(world)).toHaveLength(0);
    expect(result.err).toMatch(/Target closed/);
  });

  it('stops searching after a 403 from search.list, keeps what it has and says so', async () => {
    const world = worldWithCandidates(songs);
    world.searchFailsFrom = { n: 2, status: 403 };

    const result = await run(world, { songs });

    expect(result.code).toBe(0);
    expect(searchCalls(world)).toHaveLength(2);
    expect(result.list?.items.map((item) => item.videoId !== undefined)).toEqual([true, false, false, false]);
    expect(result.out).toMatch(/Searches stopped.*403/);
    expect(result.out).toMatch(/좋은날 — 아이유 — /);
  });

  it('keeps the songs reused from the earlier list when the searches stop', async () => {
    const world = worldWithCandidates([S2]);
    const kept = goodFacts(50, S1.title, S1.artist);
    world.videos.set(kept.id, kept);
    world.earlier = { status: 200, body: catalogText([{ ...S1, videoId: kept.id }]) };
    world.searchFailsFrom = { n: 1, status: 403 };

    const result = await run(world, { songs: [S1, S2] });

    expect(result.code).toBe(0);
    expect(result.list?.items).toEqual([{ ...S1, videoId: kept.id }, S2]);
  });
});

describe('the guard before the list is written', () => {
  const earlierOf = (count: number) => Array.from({ length: count }, (_, n) => ({ title: `Old${n}`, artist: 'A', videoId: id(100 + n) }));

  it('refuses a list with no song that has a video', async () => {
    const world = newWorld();

    const result = await run(world, { songs: [S1] });

    expect(result.code).not.toBe(0);
    expect(result.list).toBeNull();
    expect(result.err).not.toBe('');
  });

  it('refuses a list with less than half the earlier songs that had a video, and writes nothing', async () => {
    const world = newWorld();
    const songs = earlierOf(4).map(({ title, artist }) => ({ title, artist }));
    world.earlier = { status: 200, body: catalogText(earlierOf(4)) };
    const found = goodFacts(1, songs[0]?.title ?? '', 'A');
    world.videos.set(found.id, found);
    world.searches.set(query(songs[0]?.title ?? '', 'A'), [found.id]);

    const result = await run(world, { songs });

    expect(result.code).not.toBe(0);
    expect(result.list).toBeNull();
  });

  it('writes a list with exactly half', async () => {
    const world = newWorld();
    const songs = earlierOf(4).map(({ title, artist }) => ({ title, artist }));
    world.earlier = { status: 200, body: catalogText(earlierOf(4)) };
    for (const [index, song] of songs.slice(0, 2).entries()) {
      const found = goodFacts(index + 1, song.title, song.artist);
      world.videos.set(found.id, found);
      world.searches.set(query(song.title, song.artist), [found.id]);
    }

    const result = await run(world, { songs });

    expect(result.code).toBe(0);
    expect(result.list?.items.filter((item) => item.videoId !== undefined)).toHaveLength(2);
  });
});

describe('the guard counts the earlier songs that had a video, not all of them', () => {
  // Eight songs: the earlier list gave a video to four of them. Half of four is two.
  const eight = Array.from({ length: 8 }, (_, n) => ({ title: `Old${n}`, artist: 'A' }));
  const mixedEarlier = eight.map((song, n) => (n < 4 ? { ...song, videoId: id(100 + n) } : song));

  it.each([
    [2, true],
    [1, false]
  ])('with %i songs found now, the list is written: %s', async (found, deploys) => {
    const world = newWorld();
    world.earlier = { status: 200, body: catalogText(mixedEarlier) };
    for (const [index, song] of eight.slice(0, found).entries()) {
      const facts = goodFacts(index + 1, song.title, song.artist);
      world.videos.set(facts.id, facts);
      world.searches.set(query(song.title, song.artist), [facts.id]);
    }

    const result = await run(world, { songs: eight });

    expect(result.code === 0).toBe(deploys);
    expect(result.list !== null).toBe(deploys);
  });
});

describe('the run log and the API key', () => {
  it('says the song count, songs with a video, reused count, search count, and one line per song with no video', async () => {
    const world = worldWithCandidates([S1]);
    const kept = goodFacts(50, S3.title, S3.artist);
    world.videos.set(kept.id, kept);
    world.earlier = { status: 200, body: catalogText([{ ...S3, videoId: kept.id }]) };

    const result = await run(world, { songs: [S1, S2, S3] });

    expect(result.out).toMatch(/Songs in the chart: 3/);
    expect(result.out).toMatch(/Songs with a video: 2/);
    expect(result.out).toMatch(/Reused after a re-check: 1/);
    expect(result.out).toMatch(/Searches: 2/);
    const lacking = result.out.split('\n').filter((line) => line.includes(' — '));
    expect(lacking).toHaveLength(1);
    expect(lacking[0]).toMatch(/^No video: 좋은날 — 아이유 — .+/);
  });

  it('sends the key in the X-Goog-Api-Key header of every API call and never in an address', async () => {
    const world = worldWithCandidates([S1, S2]);

    const result = await run(world, { songs: [S1, S2] });

    expect(apiCalls(world).length).toBeGreaterThan(0);
    for (const call of apiCalls(world)) {
      expect(call.headers['X-Goog-Api-Key']).toBe(KEY);
      expect(call.url.href).not.toContain(KEY);
      expect(call.url.searchParams.has('key')).toBe(false);
    }
    expect(result.out + result.err).not.toContain(KEY);
  });

  it('keeps the key out of the log when a request fails with it in the error text', async () => {
    const world = worldWithCandidates([S1]);
    const failing = (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).startsWith(SEARCH_URL)) {
        throw new Error(`socket closed while sending ${KEY}`);
      }
      return fakeFetch(world)(input, init);
    }) as typeof fetch;

    const result = await run(world, { songs: [S1], fetchOverride: failing });

    expect(result.out + result.err).not.toContain(KEY);
    expect(result.out).toMatch(/Searches stopped/);
  });

  it('reads the key from a file when the variable is not set, and stops with no request when there is no key', async () => {
    const keyFile = join(dir, 'api-key');
    writeFileSync(keyFile, `${KEY}\n`);
    const withFile = worldWithCandidates([S1]);

    const fromFile = await run(withFile, { songs: [S1], env: {}, keyFile });

    expect(fromFile.code).toBe(0);
    expect(searchCalls(withFile)[0]?.headers['X-Goog-Api-Key']).toBe(KEY);

    const without = worldWithCandidates([S1]);
    const none = await run(without, { songs: [S1], env: {} });

    expect(none.code).not.toBe(0);
    expect(without.calls).toHaveLength(0);
    expect(none.err).toMatch(/YOUTUBE_DATA_API_KEY/);
  });
});

describe('the arguments and the chart', () => {
  it('exits 2 with a usage line for too few arguments or an unknown option, before any request', async () => {
    for (const args of [[], ['only-one'], ['a', 'b', '--bogus'], ['a', 'b', '--max-searches', 'many']]) {
      const world = newWorld();
      let err = '';
      const code = await pick.main(args, {
        fetch: fakeFetch(world),
        playCheck: async () => true,
        now: NOW,
        env: { YOUTUBE_DATA_API_KEY: KEY },
        keyFile: join(dir, 'none'),
        blocklistPath: join(dir, 'none'),
        stdout: { write: () => undefined },
        stderr: { write: (text) => { err += text; } }
      });

      expect(code, args.join(' ')).toBe(2);
      expect(err).toMatch(/Usage/);
      expect(world.calls).toHaveLength(0);
    }
  });

  it('stops with no output for a chart with a bad line or no songs', async () => {
    for (const chartText of ['# only a comment\n', 'Song - Artist | https://example.com/not-youtube\n']) {
      const world = worldWithCandidates([S1]);

      const result = await run(world, { songs: [], chartText });

      expect(result.code, chartText).not.toBe(0);
      expect(result.list).toBeNull();
      expect(world.calls).toHaveLength(0);
    }
  });
});

describe('the play check page', () => {
  it('is the official IFrame player of the app on the https://localhost origin, muted, with a 15 second limit', () => {
    const page = play.buildPlayerPage('dQw4w9WgXcQ');

    expect(play.PLAY_TIMEOUT_MS).toBe(15_000);
    expect(page).toContain('https://www.youtube.com/iframe_api');
    expect(page).toContain('https://www.youtube.com/embed/dQw4w9WgXcQ?');
    expect(page).toContain('origin=https%3A%2F%2Flocalhost');
    expect(page).toMatch(/mute\(\)/);
    expect(page).toMatch(/onStateChange/);
    expect(page).toMatch(/onError/);
  });

  it('refuses an id that is not 11 characters of a video id, so nothing can be injected into the page', () => {
    for (const bad of ['', 'short', 'dQw4w9WgXcQ"><script>', 'dQw4w9WgXcQx']) {
      expect(() => play.buildPlayerPage(bad), bad).toThrow();
    }
  });
});

describe('createPlayChecker', () => {
  /** A browser that gives the events of each video; a clock that only moves when the checker waits. */
  function setup(eventsOf: (videoId: string) => PlayerEvent[] | Error, connected: () => boolean = () => true) {
    let time = 0;
    const closed: string[] = [];
    const browser: FakeBrowser = {
      isConnected: connected,
      async openPage(videoId) {
        const events = eventsOf(videoId);
        if (events instanceof Error) {
          throw events;
        }
        return { readEvents: async () => events, close: async () => { closed.push(videoId); } };
      },
      close: async () => undefined
    };
    return {
      closed,
      create: (timeoutMs = 15_000) => play.createPlayChecker({
        timeoutMs,
        launch: async () => browser,
        now: () => time,
        wait: async (ms) => { time += ms; }
      })
    };
  }

  it('passes a video the player tells PLAYING for in time', async () => {
    const { create, closed } = setup(() => [{ type: 'state', value: 3, atMs: 400 }, { type: 'state', value: 1, atMs: 2500 }]);

    const checker = await create();

    expect(await checker.check('dQw4w9WgXcQ')).toBe(true);
    expect(closed).toEqual(['dQw4w9WgXcQ']);
  });

  it('fails a video that tells error 150 or 101 before PLAYING', async () => {
    const { create } = setup((videoId) => [{ type: 'error', value: videoId === 'AAAAAAAAAAA' ? 150 : 101, atMs: 900 }, { type: 'state', value: 1, atMs: 1200 }]);

    const checker = await create();

    expect(await checker.check('AAAAAAAAAAA')).toBe(false);
    expect(await checker.check('BBBBBBBBBBB')).toBe(false);
  });

  it.each([
    ['never tells PLAYING', [{ type: 'state', value: 3, atMs: 500 }] as PlayerEvent[]],
    ['tells PLAYING after the limit', [{ type: 'state', value: 1, atMs: 16_000 }] as PlayerEvent[]]
  ])('fails a video that %s within the time limit', async (_name, events) => {
    const { create, closed } = setup(() => events);

    const checker = await create(15_000);

    expect(await checker.check('dQw4w9WgXcQ')).toBe(false);
    expect(closed).toEqual(['dQw4w9WgXcQ']);
  });

  it('fails one video whose page does not load and goes on with the next while the browser is up', async () => {
    const { create } = setup((videoId) => (videoId === 'AAAAAAAAAAA' ? new Error('net::ERR_FAILED') : [{ type: 'state', value: 1, atMs: 100 }]));

    const checker = await create();

    expect(await checker.check('AAAAAAAAAAA')).toBe(false);
    expect(await checker.check('BBBBBBBBBBB')).toBe(true);
  });

  it('throws instead of failing the video when the browser has disconnected', async () => {
    let up = true;
    const { create } = setup(() => new Error('Target page, context or browser has been closed'), () => up);
    const checker = await create();
    up = false;

    await expect(checker.check('dQw4w9WgXcQ')).rejects.toThrow(/browser/i);
  });

  it('says it could not start the browser when the launch fails', async () => {
    await expect(play.createPlayChecker({ launch: async () => { throw new Error("Executable doesn't exist"); } })).rejects.toThrow(/play-check browser.*Executable/);
  });
});
