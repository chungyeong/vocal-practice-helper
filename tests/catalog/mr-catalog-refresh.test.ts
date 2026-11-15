import { carryOverVideoIds, chartSongRefusal, parseChartText, sameCatalogContent, type MrCatalog, type MrCatalogItem } from '../../src/catalog/mr-catalog';

// Redesign 2026-11 §7 "R2-3 구현 기준" 스크립트 (the video id a song keeps from the earlier list) and "월 1회 갱신" (a list that
// differs only in its date is no change; a song the list check would refuse is left out and named).

const ID = 'dQw4w9WgXcQ';
const OTHER = 'abcdefghijk';
const song = (title: string, artist: string, videoId?: string): MrCatalogItem => (videoId === undefined ? { title, artist } : { title, artist, videoId });
const list = (items: MrCatalogItem[], updated = '2026-11-15'): MrCatalog => ({ version: 1, updated, items });

describe('carryOverVideoIds', () => {
  it('gives a song the video id the earlier list holds for the same title and artist', () => {
    expect(carryOverVideoIds([song('밤편지', '아이유')], [song('밤편지', '아이유', ID)])).toEqual([song('밤편지', '아이유', ID)]);
  });

  it('finds the song through the NFC form, the letter case and the white space around the words', () => {
    const earlier = [song('밤편지'.normalize('NFD'), ' IU ', ID)];

    expect(carryOverVideoIds([song('밤편지', 'iu')], earlier)).toEqual([song('밤편지', 'iu', ID)]);
    expect(carryOverVideoIds([song('  밤편지 ', 'Iu')], earlier)).toEqual([song('  밤편지 ', 'Iu', ID)]);
  });

  it('keeps the video id a chart link gave, over the earlier one', () => {
    expect(carryOverVideoIds([song('A', 'B', OTHER)], [song('A', 'B', ID)])).toEqual([song('A', 'B', OTHER)]);
  });

  it('gives a new song no video id, and does not match on the title alone or the artist alone', () => {
    const earlier = [song('A', 'B', ID)];

    expect(carryOverVideoIds([song('A', 'C'), song('Z', 'B'), song('New', 'Song')], earlier)).toEqual([song('A', 'C'), song('Z', 'B'), song('New', 'Song')]);
  });

  it('drops the id of a song that is no longer in the chart, and keeps the order of the new songs', () => {
    const result = carryOverVideoIds([song('Y', ''), song('X', '')], [song('X', '', ID), song('Gone', '', OTHER)]);

    expect(result).toEqual([song('Y', ''), song('X', '', ID)]);
  });

  it('does not match a song whose title and artist only run together into the same words', () => {
    expect(carryOverVideoIds([song('A B', 'C')], [song('A', 'B C', ID)])).toEqual([song('A B', 'C')]);
    expect(carryOverVideoIds([song('A B', '')], [song('A', 'B', ID)])).toEqual([song('A B', '')]);
  });

  it('leaves the arguments as they were', () => {
    const items = [song('A', 'B')];
    const earlier = [song('A', 'B', ID)];

    carryOverVideoIds(items, earlier);

    expect(items).toEqual([song('A', 'B')]);
    expect(earlier).toEqual([song('A', 'B', ID)]);
  });
});

describe('sameCatalogContent', () => {
  const base = list([song('A', 'B', ID), song('C', '')]);

  it('is true for lists that differ in the date only', () => {
    expect(sameCatalogContent(base, list([song('A', 'B', ID), song('C', '')], '2026-12-01'))).toBe(true);
  });

  it.each([
    ['a song added', list([...base.items, song('D', 'E')])],
    ['a song removed', list([song('A', 'B', ID)])],
    ['the order changed', list([song('C', ''), song('A', 'B', ID)])],
    ['a video id changed', list([song('A', 'B', OTHER), song('C', '')])],
    ['a video id removed', list([song('A', 'B'), song('C', '')])],
    ['an artist changed', list([song('A', 'b', ID), song('C', '')])],
    ['a title changed', list([song('a', 'B', ID), song('C', '')])]
  ])('is false when %s', (_name, other) => {
    expect(sameCatalogContent(base, other)).toBe(false);
    expect(sameCatalogContent(other, base)).toBe(false);
  });
});

describe('chartSongRefusal: the songs the chart of the refresh leaves out', () => {
  it('accepts an ordinary song, an empty artist and a title of other writings', () => {
    expect(chartSongRefusal('행복하지 말아요', 'MC THE MAX')).toBeNull();
    expect(chartSongRefusal('Song', '')).toBeNull();
    expect(chartSongRefusal('A - B', 'C')).toBeNull();
  });

  it.each([
    ['a title that starts with #', '#1 Hit', 'Artist', /#/],
    ['a title that starts with # after the space is trimmed', '  # Hit', 'Artist', /#/],
    ['a title with " | "', 'A | B', 'Artist', /\|/],
    ['an artist with " | "', 'A', 'B | C', /\|/],
    ['a title with a TAB', 'A\tB', 'Artist', /control/],
    ['an artist with a line feed', 'A', 'B\nC', /control/],
    ['a title with the replacement character', 'A�', 'Artist', /replacement/],
    ['a title with "://"', 'see http://x', 'Artist', /:\/\//],
    ['an artist with a link', 'A', 'https://youtu.be/x', /:\/\//],
    ['a title of 81 characters', 'x'.repeat(81), 'Artist', /80/],
    ['an artist of 81 characters', 'A', 'y'.repeat(81), /80/]
  ])('refuses %s and says why', (_name, title, artist, reason) => {
    expect(chartSongRefusal(title, artist)).toMatch(reason);
  });

  it('accepts a title of 80 code points, counting a letter outside the BMP once', () => {
    expect(chartSongRefusal('😀'.repeat(80), 'A')).toBeNull();
    expect(chartSongRefusal('😀'.repeat(81), 'A')).not.toBeNull();
  });

  it('accepts a title that has # inside, and one that starts with another bracket or brace', () => {
    expect(chartSongRefusal('Song #1', 'A')).toBeNull();
    expect(chartSongRefusal('[MV] Song', 'A')).toBeNull();
    expect(chartSongRefusal('{x}', 'A')).toBeNull();
  });

  it('agrees with the chart reader: a song it accepts is read back whole, one it refuses is not a clean line', () => {
    const accepted: [string, string][] = [['Song', 'Artist'], ['A - B', 'C'], ['Song #1', ''], ['[MV] S', 'A']];
    for (const [title, artist] of accepted) {
      expect(chartSongRefusal(title, artist)).toBeNull();
      expect(parseChartText(`${title}\t${artist}`)).toEqual({ items: [{ title, artist }], errors: [] });
    }
    for (const [title, artist] of [['#x', 'A'], ['A | B', 'C'], ['A', 'B | C']] as [string, string][]) {
      expect(chartSongRefusal(title, artist)).not.toBeNull();
      const read = parseChartText(`${title}\t${artist}`);
      expect(read.items.length === 1 && read.items[0]?.title === title && read.items[0]?.artist === artist && read.errors.length === 0).toBe(false);
    }
  });
});
