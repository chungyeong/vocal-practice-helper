import { chartSongRefusal, parseChartText } from '../../src/catalog/mr-catalog';

// Redesign 2026-11 §7 R2-3d 배치 1: a song of a fetched chart the list check would refuse, or the chart file would read
// wrongly, is left out and named. (The earlier list's ids are no longer carried over by song key: the batch checks them
// again through scripts/pick-mr-videos.mjs, tests/scripts/pick-mr-videos.test.ts.)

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
