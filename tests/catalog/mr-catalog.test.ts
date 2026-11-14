import { readFileSync } from 'node:fs';
import { catalogSearchUrl, checkMrCatalogStrict, filterMrCatalog, parseChartText, parseMrCatalog, type MrCatalogItem } from '../../src/catalog/mr-catalog';

// Redesign 2026-11 §7 "R2-3 구현 기준" 목록 파일, 목록 화면 (찾기), 스크립트 (차트 파일): the whole-file check, the item
// check that drops what is bad, the build's strict check, the filter, the search address and the chart text.

const ID = 'dQw4w9WgXcQ';
const FIXTURE: unknown = JSON.parse(readFileSync(new URL('../fixtures/mr-catalog.json', import.meta.url), 'utf8'));

const catalog = (items: unknown, extra: Record<string, unknown> = {}) => ({ version: 1, updated: '2026-11-14', items, ...extra });
const titles = (value: unknown) => parseMrCatalog(value)?.items.map((item) => item.title);

describe('parseMrCatalog: the whole file', () => {
  it('accepts the fixture and keeps its songs in order, with the video id only where the file has one', () => {
    const parsed = parseMrCatalog(FIXTURE);

    expect(parsed?.version).toBe(1);
    expect(parsed?.updated).toBe('2026-11-14');
    expect(parsed?.items.map((item) => item.title)).toEqual(['가을 아침', 'Love wins all', '밤편지', 'Dynamite', expect.any(String), 'Spring Day']);
    expect(parsed?.items[0]).toEqual({ title: '가을 아침', artist: '아이유', videoId: ID });
    expect(parsed?.items[1]).toEqual({ title: 'Love wins all', artist: 'IU' });
    expect(parsed?.items[1] && 'videoId' in parsed.items[1]).toBe(false);
  });

  it.each([0, 2, '1', null, undefined])('refuses version %s', (version) => {
    expect(parseMrCatalog({ ...catalog([{ title: 'A', artist: 'B' }]), version })).toBeNull();
  });

  it('accepts version 1 (the bypass of the version rule)', () => {
    expect(parseMrCatalog(catalog([{ title: 'A', artist: 'B' }]))).not.toBeNull();
  });

  it.each(['2026-13-01', '2026-02-30', '2026-02-29', '1900-02-29', '2026-04-31', '2026-11-31', '2026-1-1', '20261114', '2026/11/14', '2026-11-14T00:00:00Z', '', 20261114, null])('refuses the updated value %j', (updated) => {
    expect(parseMrCatalog({ ...catalog([{ title: 'A', artist: 'B' }]), updated })).toBeNull();
  });

  it.each(['2026-02-28', '2024-02-29', '2026-12-31'])('accepts the real date %s', (updated) => {
    expect(parseMrCatalog({ ...catalog([{ title: 'A', artist: 'B' }]), updated })?.updated).toBe(updated);
  });

  it('refuses a file whose updated is missing', () => {
    expect(parseMrCatalog({ version: 1, items: [{ title: 'A', artist: 'B' }] })).toBeNull();
  });

  it.each([undefined, null, 'items', 5, { 0: { title: 'A', artist: 'B' }, length: 1 }])('refuses items that are %j, not an array', (items) => {
    expect(parseMrCatalog(catalog(items))).toBeNull();
  });

  it.each([null, undefined, 'text', 5, [], [catalog([])]])('refuses a value that is not an object: %j', (value) => {
    expect(parseMrCatalog(value)).toBeNull();
  });

  it('accepts an empty items array', () => {
    expect(parseMrCatalog(catalog([]))?.items).toEqual([]);
  });

  it('ignores keys it does not know, in the file and in a song', () => {
    const parsed = parseMrCatalog(catalog([{ title: 'A', artist: 'B', videoId: ID, views: 5, extra: { deep: true } }], { generator: 'x' }));

    expect(parsed).toEqual({ version: 1, updated: '2026-11-14', items: [{ title: 'A', artist: 'B', videoId: ID }] });
  });
});

describe('parseMrCatalog: the songs', () => {
  const title = (length: number) => '가'.repeat(length);

  it('drops a song whose title is empty, only white space or not a string, and keeps its neighbours', () => {
    const items = [{ title: 'A', artist: 'x' }, { title: '', artist: 'x' }, { title: '  \t ', artist: 'x' }, { title: 5, artist: 'x' }, { title: null, artist: 'x' }, { artist: 'x' }, { title: 'B', artist: 'x' }];

    expect(titles(catalog(items))).toEqual(['A', 'B']);
  });

  it('keeps a title of 80 code points and drops one of 81', () => {
    expect(titles(catalog([{ title: title(80), artist: '' }]))).toEqual([title(80)]);
    expect(titles(catalog([{ title: title(81), artist: '' }]))).toEqual([]);
  });

  it('counts a code point once, so 80 emoji pass and 81 do not', () => {
    expect(titles(catalog([{ title: '🎤'.repeat(80), artist: '' }]))).toEqual(['🎤'.repeat(80)]);
    expect(titles(catalog([{ title: '🎤'.repeat(81), artist: '' }]))).toEqual([]);
  });

  it('counts after the NFC form, so a decomposed Hangul title of 30 syllables passes', () => {
    const decomposed = '한'.repeat(30).normalize('NFD');
    expect([...decomposed].length).toBeGreaterThan(80);

    expect(titles(catalog([{ title: decomposed, artist: '' }]))).toEqual(['한'.repeat(30)]);
  });

  it('counts after the trim, so 80 characters with white space around them pass', () => {
    expect(titles(catalog([{ title: `  ${title(80)}\n`, artist: '' }]))).toEqual([title(80)]);
  });

  it('keeps the NFC and trimmed form of a title and an artist', () => {
    const parsed = parseMrCatalog(catalog([{ title: ` ${'한'.normalize('NFD')} `, artist: ` ${'가수'.normalize('NFD')}\t` }]));

    expect(parsed?.items).toEqual([{ title: '한', artist: '가수' }]);
  });

  it('keeps an artist of 80 code points, an empty one, and drops a song with an artist of 81', () => {
    expect(parseMrCatalog(catalog([{ title: 'A', artist: title(80) }]))?.items).toHaveLength(1);
    expect(parseMrCatalog(catalog([{ title: 'A', artist: '' }]))?.items).toEqual([{ title: 'A', artist: '' }]);
    expect(parseMrCatalog(catalog([{ title: 'A', artist: title(81) }]))?.items).toEqual([]);
  });

  it('reads a missing or null artist as an empty one, and drops a song whose artist is another type', () => {
    expect(parseMrCatalog(catalog([{ title: 'A' }, { title: 'B', artist: null }]))?.items).toEqual([{ title: 'A', artist: '' }, { title: 'B', artist: '' }]);
    for (const artist of [5, true, ['x'], { name: 'x' }]) {
      expect(parseMrCatalog(catalog([{ title: 'A', artist }]))?.items, JSON.stringify(artist)).toEqual([]);
    }
  });

  it('counts an artist after the NFC form and the trim, in code points, as a title is counted', () => {
    const decomposed = '한'.repeat(30).normalize('NFD');
    expect([...decomposed].length).toBeGreaterThan(80);

    expect(parseMrCatalog(catalog([{ title: 'A', artist: decomposed }]))?.items).toEqual([{ title: 'A', artist: '한'.repeat(30) }]);
    expect(parseMrCatalog(catalog([{ title: 'A', artist: `  ${title(80)}\n` }]))?.items).toEqual([{ title: 'A', artist: title(80) }]);
    expect(parseMrCatalog(catalog([{ title: 'A', artist: '🎤'.repeat(80) }]))?.items).toHaveLength(1);
    expect(parseMrCatalog(catalog([{ title: 'A', artist: '🎤'.repeat(81) }]))?.items).toEqual([]);
    expect(parseMrCatalog(catalog([{ title: 'A', artist: `${title(80)} ` }]))?.items).toHaveLength(1);
  });

  const BROKEN = [
    ['a NUL', '\u0000'],
    ['a bell', '\u0007'],
    ['a TAB', '\t'],
    ['a line feed', '\n'],
    ['the last C0 control', '\u001F'],
    ['DEL', '\u007F'],
    ['a replacement character', '\uFFFD'],
    ['a link inside', 'https://youtu.be/x']
  ] as const;

  it.each(BROKEN)('drops a song whose title holds %s in the middle, and one whose artist does', (_name, bad) => {
    const items = [{ title: `Ab${bad}cd`, artist: 'x' }, { title: 'Ok', artist: `Ab${bad}cd` }, { title: 'Fine', artist: 'x' }];

    expect(titles(catalog(items))).toEqual(['Fine']);
    expect(checkMrCatalogStrict(catalog(items))).toHaveLength(2);
  });

  it.each(['\u0020', '\u0080', 'é', '한', '🎤', '- :', 'a/b', 'http', 'https:/x', 'ftp:/'])('keeps a song whose words hold %j', (text) => {
    expect(titles(catalog([{ title: `A${text}B`, artist: `C${text}D` }]))).toEqual([`A${text}B`]);
  });

  it('judges the words after the trim, so a control character at the very end of a title goes with the trim only when it is white space', () => {
    expect(titles(catalog([{ title: 'A\n', artist: '' }]))).toEqual(['A']);
    expect(titles(catalog([{ title: 'A\u0007', artist: '' }]))).toEqual([]);
  });

  it.each([null, 'song', 5, ['A', 'B']])('drops an item that is not an object: %j', (item) => {
    expect(titles(catalog([item, { title: 'A', artist: '' }]))).toEqual(['A']);
  });
});

describe('parseMrCatalog: the video id', () => {
  const idOf = (videoId: unknown) => parseMrCatalog(catalog([{ title: 'A', artist: 'B', videoId }]))?.items[0];

  it('keeps an id of 11 characters from A-Z a-z 0-9 _ -', () => {
    expect(idOf('abcDEF_-123')).toEqual({ title: 'A', artist: 'B', videoId: 'abcDEF_-123' });
  });

  it.each(['abcDEF_-12', 'abcDEF_-1234', '', 'abcDEF_-12.', 'abcDEF_ 123', 'abcDEF_-12é', '한글한글한글한글한글한', 5, null, true, ['abcDEF_-123']])('drops only the id %j, not the song', (videoId) => {
    expect(idOf(videoId)).toEqual({ title: 'A', artist: 'B' });
  });
});

describe('parseMrCatalog: the 500 song cap', () => {
  const songs = (count: number) => Array.from({ length: count }, (_, index) => ({ title: `Song ${index}`, artist: 'A' }));

  it('keeps 500 songs and refuses nothing at 501: the first 500 stay', () => {
    expect(parseMrCatalog(catalog(songs(500)))?.items).toHaveLength(500);
    const over = parseMrCatalog(catalog(songs(501)))?.items;
    expect(over).toHaveLength(500);
    expect(over?.[499]?.title).toBe('Song 499');
  });

  it('caps after the bad songs are dropped, not before', () => {
    const items = [...songs(520).slice(0, 10), { title: '', artist: '' }, ...songs(520).slice(10)];

    const parsed = parseMrCatalog(catalog(items))?.items;

    expect(parsed).toHaveLength(500);
    expect(parsed?.at(-1)?.title).toBe('Song 499');
  });
});

describe('checkMrCatalogStrict: what the build stops for', () => {
  it('reports no problem for the fixture and for an empty list', () => {
    expect(checkMrCatalogStrict(FIXTURE)).toEqual([]);
    expect(checkMrCatalogStrict(catalog([]))).toEqual([]);
  });

  it.each([
    ['a version that is not 1', { ...catalog([]), version: 2 }],
    ['a date that is not a date', { ...catalog([]), updated: '2026-02-30' }],
    ['items that are no array', catalog('x')],
    ['a value that is no object', 'text']
  ])('reports %s', (_name, value) => {
    expect(checkMrCatalogStrict(value).length).toBeGreaterThan(0);
  });

  it('reports a dropped song with its position, and keeps the others out of the list', () => {
    const problems = checkMrCatalogStrict(catalog([{ title: 'A', artist: '' }, { title: '', artist: '' }, { title: 'C', artist: 'x'.repeat(81) }]));

    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain('items[1]');
    expect(problems[1]).toContain('items[2]');
  });

  it('reports a video id that would be dropped, although its song stays', () => {
    const problems = checkMrCatalogStrict(catalog([{ title: 'A', artist: '', videoId: 'short' }]));

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('items[0]');
    expect(problems[0]).toContain('videoId');
  });

  it('reports songs past the 500th, which the app would not show', () => {
    const items = Array.from({ length: 501 }, (_, index) => ({ title: `Song ${index}`, artist: '' }));

    expect(checkMrCatalogStrict(catalog(items)).length).toBeGreaterThan(0);
    expect(checkMrCatalogStrict(catalog(items.slice(0, 500)))).toEqual([]);
  });

  it('does not report keys it does not know, which the app ignores', () => {
    expect(checkMrCatalogStrict(catalog([{ title: 'A', artist: '', views: 5 }], { generator: 'x' }))).toEqual([]);
  });
});

describe('the committed catalog file', () => {
  const path = new URL('../../public/catalog/mr-catalog.json', import.meta.url);
  let text: string | null = null;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    text = null;
  }

  // Skipped, and shown as skipped, while the owner has not added the file: the entry stays hidden until then.
  it.skipIf(text === null)('passes the strict check (skipped while public/catalog/mr-catalog.json is absent), so a hand edit cannot ship a song the app drops', () => {
    expect(checkMrCatalogStrict(JSON.parse(text ?? 'null'))).toEqual([]);
  });
});

describe('filterMrCatalog', () => {
  const items: MrCatalogItem[] = [
    { title: '가을 아침', artist: '아이유' },
    { title: 'Love Wins All', artist: 'IU' },
    { title: '밤편지', artist: '아이유' },
    { title: 'Dynamite', artist: 'BTS' }
  ];
  const found = (query: string, from: readonly MrCatalogItem[] = items) => filterMrCatalog(from, query).map((item) => item.title);

  it('matches a substring of the title or of the artist', () => {
    expect(found('아침')).toEqual(['가을 아침']);
    expect(found('아이유')).toEqual(['가을 아침', '밤편지']);
    expect(found('bts')).toEqual(['Dynamite']);
    expect(found('nam')).toEqual(['Dynamite']);
  });

  it('does not match what neither field holds', () => {
    expect(found('zzz')).toEqual([]);
    expect(found('아침 IU')).toEqual([]);
  });

  it('ignores letter case on both sides and the white space around the query', () => {
    expect(found('LOVE')).toEqual(['Love Wins All']);
    expect(found('  love wins  ')).toEqual(['Love Wins All']);
    expect(found('  ')).toHaveLength(4);
  });

  it('keeps the white space inside the query', () => {
    expect(found('love  wins')).toEqual([]);
    expect(found('love wins')).toEqual(['Love Wins All']);
  });

  it('returns every song, in order, for an empty or blank query', () => {
    expect(found('')).toEqual(items.map((item) => item.title));
    expect(found('   ')).toEqual(items.map((item) => item.title));
  });

  it('matches a decomposed query against composed songs, and a decomposed song against a composed query', () => {
    expect(found('아침'.normalize('NFD'))).toEqual(['가을 아침']);
    const decomposedSongs: MrCatalogItem[] = [{ title: '밤편지'.normalize('NFD'), artist: '아이유'.normalize('NFD') }];
    expect(found('밤편', decomposedSongs)).toEqual(['밤편지'.normalize('NFD')]);
    expect(found('아이유', decomposedSongs)).toEqual(['밤편지'.normalize('NFD')]);
  });

  it('does not change the list it is given', () => {
    const copy = [...items];
    filterMrCatalog(items, '아침');

    expect(items).toEqual(copy);
  });
});

describe('catalogSearchUrl', () => {
  const query = (item: MrCatalogItem) => new URL(catalogSearchUrl(item)).searchParams.get('search_query');

  it('searches YouTube for the title, the artist and MR', () => {
    expect(catalogSearchUrl({ title: '밤편지', artist: '아이유' })).toBe(`https://www.youtube.com/results?search_query=${encodeURIComponent('밤편지 아이유 MR')}`);
  });

  it('searches the title and MR, single-spaced, when the artist is empty', () => {
    expect(query({ title: 'Spring Day', artist: '' })).toBe('Spring Day MR');
    expect(catalogSearchUrl({ title: 'Spring Day', artist: '' })).not.toContain('%20%20');
  });

  it.each([['&'], ['#'], ['+'], ['?'], ['%'], ['=']])('keeps %s inside the search words', (mark) => {
    const url = catalogSearchUrl({ title: `A${mark}B`, artist: `C${mark}D` });

    expect(new URL(url).searchParams.get('search_query')).toBe(`A${mark}B C${mark}D MR`);
    expect(new URL(url).hash).toBe('');
    expect([...new URL(url).searchParams.keys()]).toEqual(['search_query']);
  });
});

describe('parseChartText', () => {
  const parse = (text: string) => parseChartText(text);

  it('reads "title - artist" and "title<TAB>artist", one song a line', () => {
    expect(parse('밤편지 - 아이유\nDynamite\tBTS\n').items).toEqual([{ title: '밤편지', artist: '아이유' }, { title: 'Dynamite', artist: 'BTS' }]);
    expect(parse('밤편지 - 아이유\nDynamite\tBTS\n').errors).toEqual([]);
  });

  it('splits at the first " - ", so an artist keeps its own dashes', () => {
    expect(parse('Song - Artist - Live').items).toEqual([{ title: 'Song', artist: 'Artist - Live' }]);
  });

  it('does not split at a dash without spaces around it', () => {
    expect(parse('Spider-Man').items).toEqual([{ title: 'Spider-Man', artist: '' }]);
  });

  it('prefers the first TAB over " - ", so a title with " - " uses the TAB form', () => {
    expect(parse('Title - Part 2\tArtist').items).toEqual([{ title: 'Title - Part 2', artist: 'Artist' }]);
    expect(parse('Title\tArtist - Live').items).toEqual([{ title: 'Title', artist: 'Artist - Live' }]);
  });

  it('takes a line with no separator as a title with no artist', () => {
    expect(parse('혼자 노래').items).toEqual([{ title: '혼자 노래', artist: '' }]);
  });

  it('takes the video id from the link after the last " | ", with the R2-1 link check', () => {
    const text = `밤편지 - 아이유 | https://youtu.be/${ID}\nDynamite\tBTS | https://www.youtube.com/watch?v=abcDEF_-123&t=5\nA | B - C | https://www.youtube.com/shorts/${ID}`;

    expect(parse(text).items).toEqual([
      { title: '밤편지', artist: '아이유', videoId: ID },
      { title: 'Dynamite', artist: 'BTS', videoId: 'abcDEF_-123' },
      { title: 'A | B', artist: 'C', videoId: ID }
    ]);
  });

  it.each([
    ['not a YouTube link', 'A - B | https://example.com/watch?v=dQw4w9WgXcQ'],
    ['a playlist only', 'A - B | https://www.youtube.com/playlist?list=PL1234567890'],
    ['an id that is too short', 'A - B | https://youtu.be/short'],
    ['nothing after the bar', 'A - B | ']
  ])('reports a line with a link that is %s, with its number', (_name, line) => {
    const result = parse(`ok - fine\n${line}\nlast - one`);

    expect(result.items.map((item) => item.title)).toEqual(['ok', 'last']);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]?.line).toBe(2);
    expect(result.errors[0]?.reason).not.toBe('');
  });

  it('skips blank lines and lines that start with "#" after the leading white space, and counts them in the line numbers', () => {
    const result = parse('# the chart\n\n   \n  # indented\nA - B\n\t\n# C - D\nbroken | nope\n');

    expect(result.items).toEqual([{ title: 'A', artist: 'B' }]);
    expect(result.errors.map((error) => error.line)).toEqual([8]);
  });

  it('does not take a "#" inside a title for a comment', () => {
    expect(parse('Sharp # Song - Artist').items).toEqual([{ title: 'Sharp # Song', artist: 'Artist' }]);
  });

  it('strips a BOM at the start of the file and the CR before each line break', () => {
    const result = parse('\uFEFFA - B\r\n# note\r\nC\tD\r\n\r\nE - F | https://youtu.be/' + ID + '\r\n');

    expect(result.errors).toEqual([]);
    expect(result.items).toEqual([{ title: 'A', artist: 'B' }, { title: 'C', artist: 'D' }, { title: 'E', artist: 'F', videoId: ID }]);
  });

  it('strips a BOM before a "#" comment line as well', () => {
    expect(parse('\uFEFF# first line\nA - B').items).toEqual([{ title: 'A', artist: 'B' }]);
  });

  it('keeps the first of two songs with the same title and artist, in NFC and without letter case', () => {
    const result = parse(`Dynamite - BTS\nDYNAMITE - bts\n${'밤편지'.normalize('NFD')} - 아이유\n밤편지 - 아이유 | https://youtu.be/${ID}\nDynamite - Other\n`);

    expect(result.items).toEqual([{ title: 'Dynamite', artist: 'BTS' }, { title: '밤편지', artist: '아이유' }, { title: 'Dynamite', artist: 'Other' }]);
    expect(result.errors).toEqual([]);
  });

  it('trims the pieces and keeps them in the NFC form', () => {
    expect(parse(`  ${'한'.normalize('NFD')}  -   가수   `).items).toEqual([{ title: '한', artist: '가수' }]);
  });

  it('reports a line with no title and one over the length rules, with their numbers, and still returns the good songs', () => {
    const result = parse(` - Artist\nOK - Fine\n${'가'.repeat(81)} - Artist\nTitle - ${'가'.repeat(81)}\n\tArtist`);

    expect(result.items).toEqual([{ title: 'OK', artist: 'Fine' }]);
    expect(result.errors.map((error) => error.line)).toEqual([1, 3, 4, 5]);
  });

  it('accepts a title and an artist of 80 code points', () => {
    expect(parse(`${'가'.repeat(80)} - ${'나'.repeat(80)}`).errors).toEqual([]);
  });

  it('splits lines on CRLF, LF and CR alike, and numbers them in that order', () => {
    const result = parse('A - B\rC\tD\r\nE - F\nbad | nope\rG - H');

    expect(result.items.map((item) => item.title)).toEqual(['A', 'C', 'E', 'G']);
    expect(result.errors.map((error) => error.line)).toEqual([4]);
  });

  it('reads a CR-only chart as one song a line', () => {
    expect(parse('Hype Boy\tNewJeans\rLove Dive\tIVE\rDitto\tNewJeans\r').items).toEqual([
      { title: 'Hype Boy', artist: 'NewJeans' },
      { title: 'Love Dive', artist: 'IVE' },
      { title: 'Ditto', artist: 'NewJeans' }
    ]);
  });

  it.each([
    ['a bar with no space before the link', 'Hype Boy - NewJeans |https://youtu.be/dQw4w9WgXcQ'],
    ['a bar with no space after it', 'Love Dive - IVE| https://youtu.be/dQw4w9WgXcQ'],
    ['a link after a third column', 'Ditto\tNewJeans\thttps://youtu.be/dQw4w9WgXcQ'],
    ['a pasted table row', '1\t46542\tSupernova\taespa'],
    ['a link as the title', 'https://youtu.be/dQw4w9WgXcQ - Someone'],
    ['a replacement character', 'Br\uFFFDken - Artist'],
    ['a NUL', 'Ti\u0000tle - Artist'],
    ['a bell in the artist', 'Title - Art\u0007ist']
  ])('reports a line with %s instead of writing it into a title or an artist', (_name, line) => {
    const result = parse(`Good - One\n${line}\nGood - Two`);

    expect(result.items.map((item) => item.title)).toEqual(['Good', 'Good']);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]?.line).toBe(2);
  });

  it('splits at the first TAB, so a second TAB is part of the artist and the line is refused for it', () => {
    const result = parse('A\tB\tC');

    expect(result.items).toEqual([]);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]?.reason).toContain('artist');
    expect(result.errors[0]?.reason).not.toContain('title');
  });

  it('counts 500 by songs, not by lines: a header, blank lines, comments and duplicates before them do not count', () => {
    const songs = Array.from({ length: 500 }, (_, index) => `Song ${index} - Artist`);
    const text = ['# header', '', '   ', ...songs.slice(0, 10), ...songs.slice(0, 10), '# note', ...songs.slice(10)].join('\n');

    const result = parse(text);

    expect(result.errors).toEqual([]);
    expect(result.items).toHaveLength(500);
  });

  it('reports more than 500 songs as an error and keeps the first 500', () => {
    const lines = (count: number) => Array.from({ length: count }, (_, index) => `Song ${index} - Artist`).join('\n');

    expect(parse(lines(500)).errors).toEqual([]);
    const over = parse(lines(501));
    expect(over.items).toHaveLength(500);
    expect(over.errors).toHaveLength(1);
    expect(over.errors[0]?.line).toBe(501);
    expect(over.errors[0]?.reason).toContain('500');
  });

  it('counts the 500 after duplicates are dropped', () => {
    const lines = Array.from({ length: 600 }, (_, index) => `Song ${index % 500} - Artist`).join('\n');

    expect(parse(lines).errors).toEqual([]);
    expect(parse(lines).items).toHaveLength(500);
  });

  it('gives an empty chart no songs and no errors', () => {
    expect(parse('')).toEqual({ items: [], errors: [] });
    expect(parse('\n\n# only a note\n')).toEqual({ items: [], errors: [] });
  });

  it('makes a catalog that the strict check accepts', () => {
    const { items } = parse(`밤편지 - 아이유 | https://youtu.be/${ID}\nDynamite\tBTS`);

    expect(checkMrCatalogStrict({ version: 1, updated: '2026-11-14', items })).toEqual([]);
  });
});
