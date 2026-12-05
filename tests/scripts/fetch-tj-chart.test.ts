import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseChartText } from '../../src/catalog/mr-catalog';
// @ts-expect-error The script is plain JavaScript with no type declarations.
import * as tj from '../../scripts/fetch-tj-chart.mjs';

// Redesign 2026-11 §7 "R2-3 구현 기준" 월 1회 갱신: scripts/fetch-tj-chart.mjs gets the TJ Media HOT100 page and the TOP100
// data once each, writes the chart text the list script reads, leaves out and names a song the list would refuse, and stops
// (writing nothing) on a bad answer. The pages here are excerpts of the real ones (tests/fixtures/tj/, fetched 2026-11-15:
// the list head and rows 1-3 and 100 of the HOT100 page, white space at line ends removed, and the first 3 items of the TOP100 answer, both otherwise verbatim), grown to
// 100 rows by repeating a real row with other words. Nothing here reaches the network: fetch is a fake.

interface Song { title: string; artist: string }
interface Row { title: string; artist: string }
interface Skipped { chart: string; title: string; artist: string; reason: string }
const api = tj as {
  MIN_SONGS_PER_CHART: number;
  MAX_SONGS_WITHOUT_ARTIST: number;
  REQUEST_TIMEOUT_MS: number;
  HOT100_URL: string;
  TOP100_URL: string;
  ChartFetchError: new (message: string) => Error;
  previousMonthRange(now: Date): { start: string; end: string };
  koreaDate(now: Date): string;
  decodeEntities(text: string): string;
  parseTop100(text: string): Row[];
  parseHot100(html: string): Row[];
  screenSongs(rows: Row[], chart: string): { songs: Song[]; skipped: Skipped[] };
  mergeCharts(top: Song[], hot: Song[]): Song[];
  renderChart(songs: Song[], info: { start: string; end: string; fetchedOn: string }): string;
  fetchChart(options: { fetch: typeof fetch; now: Date }): Promise<{ chartText: string; skipped: Skipped[]; counts: { top: number; hot: number; total: number } }>;
  main(args: string[], options?: { fetch?: typeof fetch; now?: Date; stdout?: { write(text: string): void }; stderr?: { write(text: string): void } }): Promise<number>;
};

const TOP_FIXTURE = readFileSync(new URL('../fixtures/tj/top100-excerpt.json', import.meta.url), 'utf8');
const HOT_FIXTURE = readFileSync(new URL('../fixtures/tj/hot100-excerpt.html', import.meta.url), 'utf8');
// Not the month the suite runs in, so that a run that asks the wall clock instead of the date it is given shows.
const NOW = new Date('2027-03-02T03:00:00Z');

/** The rows of the verbatim HOT100 excerpt, each from its `<li>` to the next, and the list head before the first. */
function hotParts(): { head: string; rows: string[]; tail: string } {
  const opener = '<ul class="grid-container list ico">';
  const starts: number[] = [];
  for (let at = HOT_FIXTURE.indexOf(opener); at !== -1; at = HOT_FIXTURE.indexOf(opener, at + 1)) {
    starts.push(HOT_FIXTURE.lastIndexOf('<li>', at));
  }
  const tailAt = HOT_FIXTURE.lastIndexOf('</ul>');
  return {
    head: HOT_FIXTURE.slice(0, starts[0]),
    rows: starts.map((start, index) => HOT_FIXTURE.slice(start, starts[index + 1] ?? tailAt)),
    tail: HOT_FIXTURE.slice(tailAt)
  };
}

/** A real row (the first of the excerpt) with another title and artist; an artist of null takes the artist's cell out (a row the page has no artist for). */
function hotRow(title: string, artist: string | null): string {
  const real = hotParts().rows[0] as string;
  const withTitle = real.replace('꿈꾸던 어른이 되었나요?', title);
  return artist === null
    ? withTitle.replace(/<li class="grid-item title4 singer">[\s\S]*?<\/li>/, '')
    : withTitle.replace('<span>머무르</span>', `<span>${artist}</span>`);
}

const hotPage = (rows: Song[] | (Song | { title: string; artist: null })[]): string => {
  const { head, tail } = hotParts();
  return `<html><body>${head}${rows.map((row) => hotRow(row.title, row.artist)).join('')}${tail}</body></html>`;
};
const topPage = (rows: { title: string; artist: string }[], resultCode: unknown = '99'): string => {
  const real = (JSON.parse(TOP_FIXTURE) as { resultData: { items: Record<string, unknown>[] } }).resultData.items[0] as Record<string, unknown>;
  return JSON.stringify({
    resultCode,
    GNB_MENU: [{ junk: true }],
    resultData: { itemsTotalCount: rows.length, items: rows.map((row, index) => ({ ...real, rank: String(index + 1), indexTitle: row.title, indexSong: row.artist })) },
    resultMsg: '성공'
  });
};
const many = (prefix: string, count: number): Song[] => Array.from({ length: count }, (_, index) => ({ title: `${prefix} ${index + 1}`, artist: `${prefix} artist ${index + 1}` }));

interface Call { url: string; init: RequestInit | undefined }
type Answer = { status?: number; body: string } | Error | 'hang';
function fakeFetch(answers: { top?: Answer; hot?: Answer }): { fetch: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetchFake = (async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    const answer = url === api.TOP100_URL ? answers.top : url === api.HOT100_URL ? answers.hot : undefined;
    if (answer === undefined) {
      throw new Error(`unexpected request ${url}`);
    }
    if (answer instanceof Error) {
      throw answer;
    }
    if (answer === 'hang') {
      // A request that never answers, as a hung server does: only the abort signal it was given ends it.
      return new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        signal?.addEventListener('abort', () => reject(signal.reason));
      });
    }
    return new Response(answer.status === 204 ? null : answer.body, { status: answer.status ?? 200 });
  }) as typeof fetch;
  return { fetch: fetchFake, calls };
}
const goodAnswers = () => ({ top: { body: topPage(many('Top', 100)) }, hot: { body: hotPage(many('Hot', 100)) } });

function output(): { stdout: { write(text: string): void }; stderr: { write(text: string): void }; out: () => string; err: () => string } {
  let out = '';
  let err = '';
  return { stdout: { write: (text) => void (out += text) }, stderr: { write: (text) => void (err += text) }, out: () => out, err: () => err };
}

let dir = '';
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'tj-chart-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe('the time and place of the requests', () => {
  it('names the two TJ addresses and the limits of the spec', () => {
    expect(api.HOT100_URL).toBe('https://www.tjmedia.com/chart/hot100');
    expect(api.TOP100_URL).toBe('https://www.tjmedia.com/legacy/api/topAndHot100');
    expect(api.MIN_SONGS_PER_CHART).toBe(90);
    expect(api.MAX_SONGS_WITHOUT_ARTIST).toBe(10);
    expect(api.REQUEST_TIMEOUT_MS).toBe(30_000);
  });

  it.each([
    ['2026-11-15T03:00:00Z', '2026-10-01', '2026-10-31'],
    ['2026-12-01T00:00:00Z', '2026-11-01', '2026-11-30'],
    ['2027-01-01T00:00:00Z', '2026-12-01', '2026-12-31'],
    ['2027-01-15T12:00:00Z', '2026-12-01', '2026-12-31'],
    ['2028-03-01T00:00:00Z', '2028-02-01', '2028-02-29'],
    ['2027-03-01T00:00:00Z', '2027-02-01', '2027-02-28'],
    ['2026-03-31T00:00:00Z', '2026-02-01', '2026-02-28'],
    ['2026-12-31T15:00:00Z', '2026-12-01', '2026-12-31'],
    ['2026-11-30T16:00:00Z', '2026-11-01', '2026-11-30'],
    ['2026-11-30T14:59:59Z', '2026-10-01', '2026-10-31'],
    ['2026-12-31T14:59:59Z', '2026-11-01', '2026-11-30']
  ])('on %s (UTC) asks for the month before, in Korea time: %s to %s', (now, start, end) => {
    expect(api.previousMonthRange(new Date(now))).toEqual({ start, end });
  });

  it('reads the day a run is made in Korea time', () => {
    expect(api.koreaDate(new Date('2026-11-30T15:00:00Z'))).toBe('2026-12-01');
    expect(api.koreaDate(new Date('2026-11-30T14:59:00Z'))).toBe('2026-11-30');
  });
});

describe('decodeEntities', () => {
  it.each([
    ['&amp;', '&'],
    ['&lt;b&gt;', '<b>'],
    ['&quot;x&quot;', '"x"'],
    ['&apos;s &#39;t &#x27;u', "'s 't 'u"],
    ['a&nbsp;b', 'a b'],
    ['&#44032;&#xAC00;&#XAC00;', '가가가'],
    ['&#X41;&#x41;&#65;', 'AAA'],
    ['&unknown; &amp', '&unknown; &amp'],
    ['&#x110000; &#99999999999; &#xD800;', '&#x110000; &#99999999999; &#xD800;'],
    ['plain', 'plain']
  ])('turns %s into %s', (text, expected) => {
    expect(api.decodeEntities(text)).toBe(expected);
  });

  it('decodes once: an escaped entity stays an entity', () => {
    expect(api.decodeEntities('&amp;lt;')).toBe('&lt;');
    expect(api.decodeEntities('&amp;#65;')).toBe('&#65;');
  });
});

describe('parseTop100', () => {
  it('reads the title and the artist of each item of the real answer, in rank order', () => {
    expect(api.parseTop100(TOP_FIXTURE)).toEqual([
      { title: '행복하지 말아요', artist: 'MC THE MAX' },
      { title: '꿈꾸던 어른이 되었나요?', artist: '머무르' },
      expect.objectContaining({ title: expect.any(String), artist: expect.any(String) })
    ]);
  });

  it('decodes entities in the words and leaves other keys alone', () => {
    const text = topPage([{ title: 'A &amp; B &#39;s', artist: 'C &lt;D&gt;' }]);

    expect(api.parseTop100(text)).toEqual([{ title: "A & B 's", artist: 'C <D>' }]);
  });

  it('gives an item with no artist field, or a null one, an empty artist (the list takes 0-80 characters), and one with no title an empty title', () => {
    const text = JSON.stringify({ resultCode: '99', resultData: { items: [{ indexTitle: 'A' }, { indexTitle: 'N', indexSong: null }, { indexSong: 'B' }, { indexTitle: 5, indexSong: 'C' }] } });

    expect(api.parseTop100(text)).toEqual([{ title: 'A', artist: '' }, { title: 'N', artist: '' }, { title: '', artist: 'B' }, { title: '', artist: 'C' }]);
  });

  it.each([
    ['text that is no JSON', 'not json'],
    ['a page of HTML', '<html><body>Service unavailable</body></html>'],
    ['an empty answer', ''],
    ['a JSON array', '[]'],
    ['no resultCode', '{"resultData":{"items":[]}}'],
    ['a resultCode of 00', '{"resultCode":"00","resultData":{"items":[]}}'],
    ['a resultCode of 99 as a number', '{"resultCode":99,"resultData":{"items":[]}}'],
    ['a resultCode of 99 with a space', '{"resultCode":"99 ","resultData":{"items":[]}}'],
    ['no resultData', '{"resultCode":"99"}'],
    ['items that are no array', '{"resultCode":"99","resultData":{"items":{}}}'],
    ['an item that is no object', '{"resultCode":"99","resultData":{"items":["x"]}}']
  ])('refuses %s with an error that names the TOP100 answer and holds none of its text', (_name, text) => {
    expect(() => api.parseTop100(text)).toThrow(api.ChartFetchError);
    expect(() => api.parseTop100(text)).toThrow(/TOP100/);
  });
});

describe('parseHot100', () => {
  it('reads the title and the artist of each row of the real page, in order, though a row holds a list of its own', () => {
    expect(api.parseHot100(HOT_FIXTURE)).toEqual([
      { title: '꿈꾸던 어른이 되었나요?', artist: '머무르' },
      expect.objectContaining({ title: expect.any(String), artist: expect.any(String) }),
      expect.objectContaining({ title: expect.any(String), artist: expect.any(String) }),
      { title: '고독의 괴물', artist: '50mang(쏘망)(Feat.박범)' }
    ]);
  });

  it('does not count the header row of the list as a song', () => {
    expect(HOT_FIXTURE).toContain('곡 제목');
    expect(api.parseHot100(HOT_FIXTURE)).toHaveLength(4);
  });

  it('takes a row with no artist cell as a row with an empty artist, and does not shift the rows around it', () => {
    const rows = api.parseHot100(hotPage([{ title: 'First', artist: 'One' }, { title: 'Second', artist: null }, { title: 'Third', artist: 'Three' }]));

    expect(rows).toEqual([{ title: 'First', artist: 'One' }, { title: 'Second', artist: '' }, { title: 'Third', artist: 'Three' }]);
  });

  it('takes an empty artist cell as an empty artist, and a row with no title as an empty title', () => {
    const noTitle = hotRow('X', 'A').replace(/<p class="ellips-p">[\s\S]*?<\/p>/, '');
    const page = `${hotParts().head}${hotRow('T', '')}${noTitle}${hotParts().tail}`;

    expect(api.parseHot100(page)).toEqual([{ title: 'T', artist: '' }, { title: '', artist: 'A' }]);
  });

  it('decodes entities and drops tags inside the words', () => {
    const rows = api.parseHot100(hotPage([{ title: 'A &amp; B<br>C', artist: 'D &#39;E' }]));

    expect(rows).toEqual([{ title: 'A & BC', artist: "D 'E" }]);
  });

  it('keeps text that an entity turned into angle brackets, which is no tag', () => {
    const rows = api.parseHot100(hotPage([{ title: 'I &lt;3 you &gt; me', artist: 'A' }]));

    expect(rows).toEqual([{ title: 'I <3 you > me', artist: 'A' }]);
  });

  it('gives no rows for a page that has none (a changed or an error page)', () => {
    expect(api.parseHot100('<html><body>Error</body></html>')).toEqual([]);
    expect(api.parseHot100('')).toEqual([]);
  });

  it('reads 100 rows of a page, the last one to the end of the list', () => {
    expect(api.parseHot100(hotPage(many('Hot', 100)))).toHaveLength(100);
    expect(api.parseHot100(hotPage(many('Hot', 100))).at(-1)).toEqual({ title: 'Hot 100', artist: 'Hot artist 100' });
  });
});

describe('screenSongs', () => {
  it('keeps a song in the NFC form and trimmed, and an empty artist', () => {
    const { songs, skipped } = api.screenSongs([{ title: ' 밤편지 '.normalize('NFD'), artist: ' IU ' }, { title: 'No artist', artist: '' }], 'TOP100');

    expect(songs).toEqual([{ title: '밤편지', artist: 'IU' }, { title: 'No artist', artist: '' }]);
    expect(skipped).toEqual([]);
  });

  it('drops the zero-width characters the TJ pages put around and inside the words (the search could match nothing)', () => {
    const { songs } = api.screenSongs([
      { title: '\u200b좋니\u200b', artist: '\u200b윤종신\u200b' },
      { title: 'MC\u2060THE\ufeff MAX', artist: 'A\u200cB\u200dC' }
    ], 'TOP100');

    expect(songs).toEqual([{ title: '좋니', artist: '윤종신' }, { title: 'MCTHE MAX', artist: 'ABC' }]);
  });

  it.each([
    ['a title that starts with #', { title: '#1 Hit', artist: 'A' }, /"#"/],
    ['a title with " | "', { title: 'A | B', artist: 'A' }, /\|/],
    ['an artist with a TAB', { title: 'A', artist: 'B\tC' }, /control/],
    ['a title with a link', { title: 'http://x.y', artist: 'A' }, /:\/\//],
    ['a title of 81 characters', { title: 'x'.repeat(81), artist: 'A' }, /80/]
  ])('leaves out %s, and names the song and the reason', (_name, row, reason) => {
    const { songs, skipped } = api.screenSongs([{ title: 'Keep', artist: 'Me' }, row, { title: 'Also', artist: 'Me' }], 'HOT100');

    expect(songs.map((song) => song.title)).toEqual(['Keep', 'Also']);
    expect(skipped).toEqual([{ chart: 'HOT100', title: row.title, artist: row.artist ?? '', reason: expect.stringMatching(reason) }]);
  });

  it.each([
    ['an empty title', ''],
    ['a title of white space', '  \t '],
    ['a title that is only a no-break space', ' ']
  ])('stops for %s (SDD: a song with an empty title is a refusal), naming the chart', (_name, title) => {
    expect(() => api.screenSongs([{ title: 'Keep', artist: 'Me' }, { title, artist: 'A' }], 'TOP100')).toThrow(api.ChartFetchError);
    expect(() => api.screenSongs([{ title, artist: 'A' }], 'TOP100')).toThrow(/TOP100.*empty title/);
  });
});

describe('mergeCharts', () => {
  it('puts the TOP100 first and then the songs of the HOT100 that the TOP100 does not hold, each chart in its order', () => {
    const top = [{ title: 'T1', artist: 'a' }, { title: 'T2', artist: 'b' }];
    const hot = [{ title: 'H1', artist: 'c' }, { title: 'T2', artist: 'b' }, { title: 'H2', artist: 'd' }];

    expect(api.mergeCharts(top, hot)).toEqual([...top, hot[0], hot[2]]);
  });

  it('counts a song once through the NFC form, the letter case and the white space around the words', () => {
    const top = [{ title: '밤편지', artist: 'IU' }];
    const hot = [{ title: ' 밤편지 '.normalize('NFD'), artist: 'iu' }, { title: '밤편지', artist: 'IU2' }];

    expect(api.mergeCharts(top, hot)).toEqual([top[0], hot[1]]);
  });

  it('keeps a title that two artists share, and the first of a song that a chart holds twice', () => {
    const merged = api.mergeCharts([{ title: 'Same', artist: 'A' }, { title: 'same', artist: 'a' }], [{ title: 'Same', artist: 'B' }]);

    expect(merged).toEqual([{ title: 'Same', artist: 'A' }, { title: 'Same', artist: 'B' }]);
  });

  it('does not join a title and an artist that run together', () => {
    expect(api.mergeCharts([{ title: 'A B', artist: '' }], [{ title: 'A', artist: 'B' }])).toHaveLength(2);
  });
});

describe('renderChart', () => {
  const info = { start: '2026-10-01', end: '2026-10-31', fetchedOn: '2026-11-15' };

  it('writes one comment line with the source and the period, then a title<TAB>artist line a song, ending with a line feed', () => {
    const text = api.renderChart([{ title: 'A', artist: 'B' }, { title: 'C', artist: '' }], info);

    const lines = text.split('\n');
    expect(lines[0]).toMatch(/^# /);
    expect(lines[0]).toContain('TJ Media');
    expect(lines[0]).toContain('2026-10-01');
    expect(lines[0]).toContain('2026-10-31');
    expect(lines[0]).toContain('2026-11-15');
    expect(lines.slice(1)).toEqual(['A\tB', 'C\t', '']);
  });

  it('is read back by the list script\'s own chart reader as the same songs, with no error', () => {
    const songs = [{ title: '행복하지 말아요', artist: 'MC THE MAX' }, { title: 'A - B', artist: 'C' }, { title: 'Song #1', artist: '' }, { title: '[MV] S', artist: 'A' }];

    expect(parseChartText(api.renderChart(songs, info))).toEqual({ items: songs, errors: [] });
  });
});

describe('fetchChart: the requests', () => {
  it('asks the TOP100 for the month before as a form post, and the HOT100 page with a get, each once', async () => {
    const { fetch: fetchFake, calls } = fakeFetch(goodAnswers());

    await api.fetchChart({ fetch: fetchFake, now: NOW });

    expect(calls.map((call) => call.url).sort()).toEqual([api.HOT100_URL, api.TOP100_URL].sort());
    const top = calls.find((call) => call.url === api.TOP100_URL);
    expect(top?.init?.method).toBe('POST');
    expect(String((top?.init?.headers as Record<string, string>)['Content-Type'])).toMatch(/^application\/x-www-form-urlencoded/);
    expect(Object.fromEntries(new URLSearchParams(String(top?.init?.body)))).toEqual({
      chartType: 'TOP',
      searchStartDate: '2027-02-01',
      searchEndDate: '2027-02-28',
      strType: ''
    });
    const hot = calls.find((call) => call.url === api.HOT100_URL);
    expect(hot?.init?.method ?? 'GET').toBe('GET');
    expect(hot?.init?.body).toBeUndefined();
  });

  it('limits each request to 30 seconds with an abort signal', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const { fetch: fetchFake, calls } = fakeFetch(goodAnswers());

    await api.fetchChart({ fetch: fetchFake, now: NOW });

    expect(timeout).toHaveBeenCalledTimes(2);
    expect(timeout).toHaveBeenNthCalledWith(1, 30_000);
    expect(timeout).toHaveBeenNthCalledWith(2, 30_000);
    for (const call of calls) {
      expect(call.init?.signal).toBeInstanceOf(AbortSignal);
    }
  });

  it.each(['top', 'hot'] as const)('ends a %s request that never answers when the signal it was given aborts, and only then', async (hung) => {
    const controller = new AbortController();
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(controller.signal);
    const { fetch: fetchFake } = fakeFetch({ ...goodAnswers(), [hung]: 'hang' });
    let outcome: unknown = 'pending';
    const run = api.fetchChart({ fetch: fetchFake, now: NOW }).then((result) => (outcome = result), (error: unknown) => (outcome = error));

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(outcome).toBe('pending');
    controller.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
    await run;

    expect(outcome).toBeInstanceOf(api.ChartFetchError);
    expect(String((outcome as Error).message)).toMatch(new RegExp(`${hung === 'top' ? 'TOP100' : 'HOT100'}.*timeout`, 'i'));
  });

  it('follows no redirect to another host', async () => {
    const { fetch: fetchFake, calls } = fakeFetch(goodAnswers());

    await api.fetchChart({ fetch: fetchFake, now: NOW });

    for (const call of calls) {
      expect(call.init?.redirect).toBe('error');
    }
  });
});

describe('fetchChart: the chart', () => {
  it('gives the TOP100 songs first and the HOT100 songs the TOP100 lacks after them, with the counts', async () => {
    const hot = [...many('Top', 10), ...many('Hot', 90)].map((song, index) => (index < 10 ? { ...song } : song));
    const { fetch: fetchFake } = fakeFetch({ top: { body: topPage(many('Top', 100)) }, hot: { body: hotPage(hot) } });

    const result = await api.fetchChart({ fetch: fetchFake, now: NOW });

    const read = parseChartText(result.chartText);
    expect(read.errors).toEqual([]);
    expect(read.items).toHaveLength(190);
    expect(read.items[0]).toEqual({ title: 'Top 1', artist: 'Top artist 1' });
    expect(read.items[100]).toEqual({ title: 'Hot 1', artist: 'Hot artist 1' });
    expect(result.counts).toEqual({ top: 100, hot: 100, total: 190 });
    expect(result.chartText.split('\n')[0]).toBe('# TJ Media TOP100 (2027-02-01..2027-02-28) then HOT100 additions, fetched 2027-03-02');
  });

  it('leaves out the songs the list would refuse, from both charts, and names each', async () => {
    const top = [...many('Top', 99), { title: '#1 Hit', artist: 'A' }];
    const hot = [...many('Hot', 99), { title: 'A | B', artist: 'C' }];
    const { fetch: fetchFake } = fakeFetch({ top: { body: topPage(top) }, hot: { body: hotPage(hot) } });

    const result = await api.fetchChart({ fetch: fetchFake, now: NOW });

    expect(parseChartText(result.chartText).items).toHaveLength(198);
    expect(result.chartText).not.toContain('#1 Hit');
    expect(result.skipped.map(({ chart, title }) => [chart, title])).toEqual([['TOP100', '#1 Hit'], ['HOT100', 'A | B']]);
    expect(result.counts).toEqual({ top: 99, hot: 99, total: 198 });
  });

  it('accepts exactly 90 songs in a chart, and stops at 89', async () => {
    const ok = fakeFetch({ top: { body: topPage(many('Top', 90)) }, hot: { body: hotPage(many('Hot', 90)) } });
    await expect(api.fetchChart({ fetch: ok.fetch, now: NOW })).resolves.toMatchObject({ counts: { top: 90, hot: 90 } });

    const shortTop = fakeFetch({ top: { body: topPage(many('Top', 89)) }, hot: { body: hotPage(many('Hot', 100)) } });
    await expect(api.fetchChart({ fetch: shortTop.fetch, now: NOW })).rejects.toThrow(/TOP100.*89.*90/);
    const shortHot = fakeFetch({ top: { body: topPage(many('Top', 100)) }, hot: { body: hotPage(many('Hot', 89)) } });
    await expect(api.fetchChart({ fetch: shortHot.fetch, now: NOW })).rejects.toThrow(/HOT100.*89.*90/);
  });

  it('counts the songs left after the ones left out: 90 rows with one refused is 89', async () => {
    const top = [...many('Top', 89), { title: '#x', artist: 'A' }];
    const { fetch: fetchFake } = fakeFetch({ top: { body: topPage(top) }, hot: { body: hotPage(many('Hot', 100)) } });

    await expect(api.fetchChart({ fetch: fetchFake, now: NOW })).rejects.toThrow(/TOP100.*89/);
  });

  it('counts the songs left after the ones left out in the HOT100 as well: 90 rows with one refused is 89', async () => {
    const hot = [...many('Hot', 89), { title: '#x', artist: 'A' }];
    const { fetch: fetchFake } = fakeFetch({ top: { body: topPage(many('Top', 100)) }, hot: { body: hotPage(hot) } });

    await expect(api.fetchChart({ fetch: fetchFake, now: NOW })).rejects.toThrow(/HOT100.*89/);
  });

  it('keeps a song the chart has no artist for, with an empty artist, from the TOP100 and from the HOT100', async () => {
    const top = JSON.stringify({ resultCode: '99', resultData: { items: [...many('Top', 99).map((song) => ({ indexTitle: song.title, indexSong: song.artist })), { indexTitle: 'Top without artist' }] } });
    const hot = hotPage([...many('Hot', 99), { title: 'Hot without artist', artist: null }]);
    const { fetch: fetchFake } = fakeFetch({ top: { body: top }, hot: { body: hot } });

    const result = await api.fetchChart({ fetch: fetchFake, now: NOW });

    expect(result.skipped).toEqual([]);
    expect(result.counts).toEqual({ top: 100, hot: 100, total: 200 });
    const items = parseChartText(result.chartText).items;
    expect(items).toContainEqual({ title: 'Top without artist', artist: '' });
    expect(items).toContainEqual({ title: 'Hot without artist', artist: '' });
  });

  describe('songs without an artist', () => {
    const without = (count: number): { title: string; artist: string }[] => Array.from({ length: count }, (_, index) => ({ title: `No artist ${index}`, artist: '' }));

    it.each([
      ['TOP100', (n: number) => ({ top: { body: topPage([...many('Top', 100 - n), ...without(n)]) }, hot: goodAnswers().hot })],
      ['HOT100', (n: number) => ({ top: goodAnswers().top, hot: { body: hotPage([...many('Hot', 100 - n), ...without(n).map((row) => ({ title: row.title, artist: null }))]) } })]
    ])('takes 10 songs without an artist in the %s and stops at 11', async (chart, answers) => {
      const ok = fakeFetch(answers(10));
      await expect(api.fetchChart({ fetch: ok.fetch, now: NOW })).resolves.toMatchObject({ skipped: [] });

      const refused = fakeFetch(answers(11));
      await expect(api.fetchChart({ fetch: refused.fetch, now: NOW })).rejects.toThrow(new RegExp(`${chart}.*11 songs without an artist.*10`));
    });

    it('counts the songs without an artist of one chart, not of the two together', async () => {
      const { fetch: fetchFake } = fakeFetch({
        top: { body: topPage([...many('Top', 94), ...without(6)]) },
        hot: { body: hotPage([...many('Hot', 94), ...without(6).map((row) => ({ title: `Hot ${row.title}`, artist: null }))]) }
      });

      await expect(api.fetchChart({ fetch: fetchFake, now: NOW })).resolves.toMatchObject({ counts: { top: 100, hot: 100 } });
    });

    it('counts an artist of white space only as no artist, and a song with an artist as one', async () => {
      const blanks = Array.from({ length: 11 }, (_, index) => ({ title: `Blank ${index}`, artist: ' \u00A0 ' }));
      const { fetch: fetchFake } = fakeFetch({ top: { body: topPage([...many('Top', 89), ...blanks]) }, hot: goodAnswers().hot });

      await expect(api.fetchChart({ fetch: fetchFake, now: NOW })).rejects.toThrow(/TOP100.*11 songs without an artist/);
    });

    it('stops for a HOT100 page whose artist cells changed their class, which gives every row an empty artist', async () => {
      const page = hotPage(many('Hot', 100)).replaceAll('grid-item title4 singer', 'grid-item title4 performer');
      const { fetch: fetchFake } = fakeFetch({ top: goodAnswers().top, hot: { body: page } });

      await expect(api.fetchChart({ fetch: fetchFake, now: NOW })).rejects.toThrow(/HOT100.*100 songs without an artist/);
    });

    it('counts the songs without an artist that are left out for another reason as well', async () => {
      const refused = Array.from({ length: 11 }, (_, index) => ({ title: `#${index}`, artist: '' }));
      const { fetch: fetchFake } = fakeFetch({ top: { body: topPage([...many('Top', 90), ...refused]) }, hot: goodAnswers().hot });

      await expect(api.fetchChart({ fetch: fetchFake, now: NOW })).rejects.toThrow(/TOP100.*11 songs without an artist/);
    });
  });

  it('counts a chart by its own songs, not after the two are merged', async () => {
    const same = many('Same', 90);
    const { fetch: fetchFake } = fakeFetch({ top: { body: topPage(same) }, hot: { body: hotPage(same) } });

    await expect(api.fetchChart({ fetch: fetchFake, now: NOW })).resolves.toMatchObject({ counts: { top: 90, hot: 90, total: 90 } });
  });

  it('stops for a page of HOT100 that holds no rows, as a chart of 0 songs', async () => {
    const { fetch: fetchFake } = fakeFetch({ top: { body: topPage(many('Top', 100)) }, hot: { body: '<html>moved</html>' } });

    await expect(api.fetchChart({ fetch: fetchFake, now: NOW })).rejects.toThrow(/HOT100.*0/);
  });

  it('stops for a song with an empty title in either chart', async () => {
    const top = fakeFetch({ top: { body: topPage([...many('Top', 99), { title: '', artist: 'A' }]) }, hot: { body: hotPage(many('Hot', 100)) } });
    await expect(api.fetchChart({ fetch: top.fetch, now: NOW })).rejects.toThrow(/TOP100.*empty title/);
    const hot = fakeFetch({ top: { body: topPage(many('Top', 100)) }, hot: { body: hotPage([...many('Hot', 99), { title: '  ', artist: 'A' }]) } });
    await expect(api.fetchChart({ fetch: hot.fetch, now: NOW })).rejects.toThrow(/HOT100.*empty title/);
  });
});

describe('fetchChart: an answer that is no good', () => {
  const secret = 'PAGE-TEXT-THAT-MUST-NOT-BE-ECHOED';

  it.each([
    ['500', 500],
    ['404', 404],
    ['403', 403],
    ['204', 204],
    ['302', 302]
  ])('stops for a TOP100 answer with status %s', async (_name, status) => {
    const answers = goodAnswers();
    const { fetch: fetchFake, calls } = fakeFetch({ ...answers, top: { status, body: secret } });

    await expect(api.fetchChart({ fetch: fetchFake, now: NOW })).rejects.toThrow(new RegExp(`TOP100.*${status}`));
    expect(calls.filter((call) => call.url === api.TOP100_URL)).toHaveLength(1);
  });

  it.each([500, 404, 403, 204, 302])('stops for a HOT100 answer with status %s, after asking once', async (status) => {
    const { fetch: fetchFake, calls } = fakeFetch({ top: goodAnswers().top, hot: { status, body: secret } });

    await expect(api.fetchChart({ fetch: fetchFake, now: NOW })).rejects.toThrow(new RegExp(`HOT100.*${status}`));
    expect(calls.filter((call) => call.url === api.HOT100_URL)).toHaveLength(1);
  });

  it('stops for a TOP100 answer with another resultCode, without using the HOT100 songs', async () => {
    const { fetch: fetchFake } = fakeFetch({ top: { body: topPage(many('Top', 100), '00') }, hot: goodAnswers().hot });

    await expect(api.fetchChart({ fetch: fetchFake, now: NOW })).rejects.toThrow(/TOP100.*resultCode/);
  });

  it('stops when a request fails or times out, naming the chart and holding no page text', async () => {
    const timedOut = new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    const down = fakeFetch({ top: goodAnswers().top, hot: new TypeError('fetch failed') });
    await expect(api.fetchChart({ fetch: down.fetch, now: NOW })).rejects.toThrow(/HOT100.*fetch failed/);
    const slow = fakeFetch({ top: timedOut, hot: goodAnswers().hot });
    await expect(api.fetchChart({ fetch: slow.fetch, now: NOW })).rejects.toThrow(/TOP100.*timeout/i);
  });

  it.each([
    ['TOP100', 'top', api.TOP100_URL],
    ['HOT100', 'hot', api.HOT100_URL]
  ] as const)('does not ask the %s again after a failure', async (_chart, key, url) => {
    const { fetch: fetchFake, calls } = fakeFetch({ ...goodAnswers(), [key]: new TypeError('fetch failed') });

    await expect(api.fetchChart({ fetch: fetchFake, now: NOW })).rejects.toThrow();

    expect(calls.filter((call) => call.url === url)).toHaveLength(1);
  });
});

describe('main', () => {
  it('writes the chart file and a skipped list, and says what it did on stdout', async () => {
    const top = [...many('Top', 99), { title: '#1 Hit', artist: 'A' }];
    const io = output();
    const chart = join(dir, 'chart.txt');
    const skippedFile = join(dir, 'skipped.json');

    const code = await api.main([chart, skippedFile], { fetch: fakeFetch({ top: { body: topPage(top) }, hot: { body: hotPage(many('Hot', 100)) } }).fetch, now: NOW, stdout: io.stdout, stderr: io.stderr });

    expect(code).toBe(0);
    expect(parseChartText(readFileSync(chart, 'utf8')).items).toHaveLength(199);
    expect(JSON.parse(readFileSync(skippedFile, 'utf8'))).toEqual([{ chart: 'TOP100', title: '#1 Hit', artist: 'A', reason: expect.stringContaining('#') }]);
    expect(io.out()).toMatch(/199 songs/);
    expect(io.out()).toContain('"#1 Hit"');
    expect(io.err()).toBe('');
  });

  it('writes an empty skipped list when nothing was left out', async () => {
    const skippedFile = join(dir, 'skipped.json');

    await api.main([join(dir, 'chart.txt'), skippedFile], { fetch: fakeFetch(goodAnswers()).fetch, now: NOW, stdout: output().stdout, stderr: output().stderr });

    expect(JSON.parse(readFileSync(skippedFile, 'utf8'))).toEqual([]);
  });

  it('prints a left-out song as quoted text, so that it can start no line of the log', async () => {
    const top = [...many('Top', 99), { title: 'x\n::error::injected\nmore', artist: 'A' }];
    const io = output();

    await api.main([join(dir, 'chart.txt')], { fetch: fakeFetch({ top: { body: topPage(top) }, hot: goodAnswers().hot }).fetch, now: NOW, stdout: io.stdout, stderr: io.stderr });

    expect(io.out().split('\n').filter((line) => line.startsWith('::'))).toEqual([]);
    expect(io.out()).toContain('x\\n::error::injected\\nmore');
  });

  it('writes the chart text to stdout, and what it says to stderr, when no file is given', async () => {
    const io = output();

    const code = await api.main([], { fetch: fakeFetch(goodAnswers()).fetch, now: NOW, stdout: io.stdout, stderr: io.stderr });

    expect(code).toBe(0);
    expect(parseChartText(io.out()).items).toHaveLength(200);
    expect(io.err()).toMatch(/200 songs/);
  });

  it.each([
    ['a TOP100 answer of 500', { top: { status: 500, body: 'PAGE-BODY' }, hot: goodAnswers().hot }],
    ['a HOT100 answer of 500', { top: goodAnswers().top, hot: { status: 500, body: 'PAGE-BODY' } }],
    ['a resultCode of 00', { top: { body: topPage(many('Top', 100), '00') }, hot: goodAnswers().hot }],
    ['89 songs', { top: { body: topPage(many('Top', 89)) }, hot: goodAnswers().hot }],
    ['a failed request', { top: new TypeError('fetch failed'), hot: goodAnswers().hot }]
  ])('exits 1 with the reason on stderr and writes nothing for %s, and leaves an earlier chart as it was', async (_name, answers) => {
    const chart = join(dir, 'chart.txt');
    writeFileSync(chart, 'earlier chart\n');
    const skippedFile = join(dir, 'skipped.json');
    const io = output();

    const code = await api.main([chart, skippedFile], { fetch: fakeFetch(answers as Parameters<typeof fakeFetch>[0]).fetch, now: NOW, stdout: io.stdout, stderr: io.stderr });

    expect(code).toBe(1);
    expect(io.err().trim()).not.toBe('');
    expect(io.err()).not.toContain('PAGE-BODY');
    expect(io.out()).not.toContain('PAGE-BODY');
    expect(readFileSync(chart, 'utf8')).toBe('earlier chart\n');
    expect(existsSync(skippedFile)).toBe(false);
    expect(readdirSync(dir).sort()).toEqual(['chart.txt']);
  });

  it('exits 2 with a usage line on stderr for more than two arguments, before it asks for anything', async () => {
    const { fetch: fetchFake, calls } = fakeFetch(goodAnswers());
    const io = output();

    const code = await api.main(['a', 'b', 'c'], { fetch: fetchFake, now: NOW, stdout: io.stdout, stderr: io.stderr });

    expect(code).toBe(2);
    expect(io.err()).toMatch(/Usage/);
    expect(calls).toEqual([]);
  });

  it('exits 1 and says so when the chart file cannot be written', async () => {
    const io = output();

    const code = await api.main([join(dir, 'missing-folder', 'chart.txt')], { fetch: fakeFetch(goodAnswers()).fetch, now: NOW, stdout: io.stdout, stderr: io.stderr });

    expect(code).toBe(1);
    expect(io.err()).toContain('chart.txt');
  });

  it('makes a chart that the chart reader turns into 200 songs, with no bad line', async () => {
    const chart = join(dir, 'chart.txt');
    await api.main([chart], { fetch: fakeFetch(goodAnswers()).fetch, now: NOW, stdout: output().stdout, stderr: output().stderr });

    const read = parseChartText(readFileSync(chart, 'utf8'));

    expect(read.errors).toEqual([]);
    expect(read.items).toHaveLength(200);
  });
});
