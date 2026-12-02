import { afterEach, describe, expect, it } from 'vitest';
import { rangeSongCopy, shareCopy, type AppLocale } from '../../src/i18n/catalog';
import type { RangeTest } from '../../src/practice/range-test';
import { PLAY_STORE_URL } from '../../src/share/share-port';
import { rangeCardFileName, rangeCardKeyRect, rangeCardLayout, rangeShareText, renderRangeCard, type RangeCardInput, type RangeCardLayout } from '../../src/share/range-card';
import { compareWithSongs, SONG_PEAKS } from '../../src/share/song-peaks';
import type { NoteNotation } from '../../src/ui/note-notation';

// redesign-2026-11.md "공유 개정" 음역 카드 (7, S1) and 12-9 (H6): the layout, the share text, the file name and the drawing of the card.
const G3 = 55;
const A4 = 69;
const MARGIN = 96;
const CARD_WIDTH = 1080;
const ALL_LOCALES = ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const;

/**
 * A measurement time (the first millisecond from 2026-11-25 03:00 UTC on) for which every tie group of the benchmark list gives its first
 * song, both as the reached and as the next song, so that the tests below can name the songs of a card. Other times pick other songs.
 */
function firstPickTime(): number {
  const tops = [...new Set(SONG_PEAKS.map((entry) => entry.topMidi))];
  const start = Date.UTC(2026, 10, 25, 3, 0);
  for (let time = start; time < start + 1_000_000; time += 1) {
    const firsts = tops.every((top) => {
      const first = SONG_PEAKS.find((entry) => entry.topMidi === top);
      return compareWithSongs(top, time).reached === first && compareWithSongs(top - 1, time).next?.song === first;
    });
    if (firsts) {
      return time;
    }
  }
  throw new Error('No measurement time gives the first song of every tie group.');
}

const FIRST_PICK_TIME = firstPickTime();

function input(overrides: Partial<RangeTest> = {}, locale: AppLocale = 'ko', notation: NoteNotation = 'both'): RangeCardInput {
  return { test: { comfortLow: G3, comfortHigh: A4, strainHigh: null, measuredAt: FIRST_PICK_TIME, ...overrides }, locale, notation };
}

const originalZone = process.env.TZ;
afterEach(() => {
  if (originalZone === undefined) {
    delete process.env.TZ;
  } else {
    process.env.TZ = originalZone;
  }
});

describe('the lines of the card by notation and locale', () => {
  it('writes the Korean and the scientific name of both ends and adds no extra scientific line (ko, both)', () => {
    const layout = rangeCardLayout(input());
    expect(layout.lines.range).toBe('1옥 솔 · G3 ~ 2옥 라 · A4');
    expect(layout.lines.scientific).toBeNull();
  });

  it('adds the scientific line with an en dash when the notation is Korean only (ko, korean)', () => {
    const layout = rangeCardLayout(input({}, 'ko', 'korean'));
    expect(layout.lines.range).toBe('1옥 솔 ~ 2옥 라');
    expect(layout.lines.scientific).toBe('G3–A4');
  });

  it('writes only the scientific names and no extra line (ko, scientific)', () => {
    const layout = rangeCardLayout(input({}, 'ko', 'scientific'));
    expect(layout.lines.range).toBe('G3 ~ A4');
    expect(layout.lines.scientific).toBeNull();
  });

  it.each(['en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const)('writes only the scientific names in %s whatever the setting', (locale) => {
    for (const notation of ['both', 'korean', 'scientific'] as const) {
      const layout = rangeCardLayout(input({}, locale, notation));
      expect(layout.lines.range).toBe('G3 ~ A4');
      expect(layout.lines.scientific).toBeNull();
    }
  });

  it('takes the label and the footer from the catalog, puts the app name in the footer and no link on the card', () => {
    for (const locale of ALL_LOCALES) {
      const copy = shareCopy(locale);
      const layout = rangeCardLayout(input({ strainHigh: 71 }, locale, 'korean'));
      expect(layout.lines.label).toBe(copy.rangeCardTitle);
      expect(layout.lines.brand).toBe('Vocal Drill');
      expect(layout.lines.footer).toBe(copy.playLine);
      expect(layout.lines.footer).toContain('Vocal Drill');
      for (const line of Object.values(layout.lines)) {
        expect(line ?? '').not.toMatch(/https?:|play\.google\.com/);
      }
    }
  });

  it('writes the date of the measurement, not of today, in the locale format, date only', () => {
    process.env.TZ = 'Asia/Seoul';
    const measuredAt = new Date(2024, 2, 7, 9, 30).getTime();
    const today = new Date();
    expect(new Date(measuredAt).toDateString()).not.toBe(today.toDateString());
    const en = rangeCardLayout(input({ measuredAt }, 'en')).lines.date;
    expect(en).toBe('Mar 7, 2024');
    expect(en).not.toBe(new Intl.DateTimeFormat('en', { dateStyle: 'medium' }).format(today));
    const ko = rangeCardLayout(input({ measuredAt }, 'ko')).lines.date;
    expect(ko).toBe(new Intl.DateTimeFormat('ko', { dateStyle: 'medium' }).format(new Date(measuredAt)));
    expect(ko).toContain('2024');
    expect(ko).not.toMatch(/\d:\d/);
  });

  it('labels the range with the comfortable range label of the locale', () => {
    for (const locale of ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const) {
      expect(rangeCardLayout(input({}, locale)).lines.comfortLabel).toBe(shareCopy(locale).rangeComfortLabel);
    }
    expect(rangeCardLayout(input({}, 'ko')).lines.comfortLabel).toBe('편한 음역');
  });
});

describe('the keys and the strain line', () => {
  it('lists every comfortable key, both ends included', () => {
    expect(rangeCardLayout(input()).comfortMidis).toEqual([55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69]);
    expect(rangeCardLayout(input({ comfortLow: 60, comfortHigh: 60 })).comfortMidis).toEqual([60]);
  });

  it('marks the strain key and writes the strain field with the strain label and the note name', () => {
    const layout = rangeCardLayout(input({ strainHigh: 72 }, 'ko', 'both'));
    expect(layout.strainMidi).toBe(72);
    expect(layout.lines.strainLabel).toBe(shareCopy('ko').rangeStrainLabel);
    expect(layout.lines.strain).toBe('3옥 도 · C5');
    expect(rangeCardLayout(input({ strainHigh: 72 }, 'en')).lines.strain).toBe('C5');
    expect(rangeCardLayout(input({ strainHigh: 72 }, 'en')).lines.strainLabel).toBe(shareCopy('en').rangeStrainLabel);
  });

  it('has no strain key and no strain line without a strain note', () => {
    const layout = rangeCardLayout(input());
    expect(layout.strainMidi).toBeNull();
    expect(layout.lines.strain).toBeNull();
    expect(layout.lines.strainLabel).toBeNull();
  });
});

const PAGE = '#0A0C16';
const WHITE = '#FFFFFF';
const AMBER = '#FFC857';
const AMBER_TEXT = '#FFD98A';
const TICKET_INNER = 40;

/** The left and right end of a line of text, from its anchor and the width the layout gives it (at most). */
function span(line: RangeCardLayout['text'][number], width = line.maxWidth): [number, number] {
  if (line.align === 'left') {
    return [line.x, line.x + width];
  }
  return line.align === 'right' ? [line.x - width, line.x] : [line.x - width / 2, line.x + width / 2];
}

const ids = (layout: RangeCardLayout) => layout.text.map((line) => line.id);

describe('the song comparison on the card (Korean only)', () => {
  const ko = (overrides: Partial<RangeTest>, notation: NoteNotation = 'both') => rangeCardLayout(input(overrides, 'ko', notation));

  it('rotates the reached song and the next song with the time of the measurement, the same time giving the same card', () => {
    const at = (measuredAt: number) => rangeCardLayout(input({ measuredAt }));
    const reached = new Set<string>();
    const next = new Set<string>();
    for (let index = 0; index < 400; index += 1) {
      const layout = at(FIRST_PICK_TIME + index * 997);
      reached.add(layout.songs?.reached?.title ?? '');
      next.add(layout.songs?.next?.song.title ?? '');
      expect(layout.lines.title).toBe(`'${layout.songs?.reached?.title}'`);
      expect(layout.lines.next).toBe(`'${layout.songs?.next?.song.title}'`);
      expect(at(FIRST_PICK_TIME + index * 997)).toEqual(layout);
      expect(rangeShareText(input({ measuredAt: FIRST_PICK_TIME + index * 997 }))).toContain(`'${layout.songs?.reached?.title}' 최고음까지 닿아요!`);
    }
    expect([...reached].sort()).toEqual(SONG_PEAKS.filter((entry) => entry.topMidi === 69).map((entry) => entry.title).sort());
    expect([...next].sort()).toEqual(SONG_PEAKS.filter((entry) => entry.topMidi === 70).map((entry) => entry.title).sort());
  });

  it('keeps the card of another language the same whatever the time of the measurement (no song)', () => {
    const base = rangeCardLayout(input({}, 'en'));
    for (let index = 1; index < 50; index += 1) {
      const other = rangeCardLayout(input({ measuredAt: FIRST_PICK_TIME + index * 997 }, 'en'));
      expect(other.text.map((line) => line.id)).toEqual(base.text.map((line) => line.id));
      expect(other.songs).toBeNull();
    }
  });

  it('compares the highest comfortable note when there is no strain note (A4 reaches 눈의 꽃, next 보고 싶다 a semitone up)', () => {
    const layout = ko({});
    expect(layout.songs?.reached?.title).toBe('눈의 꽃');
    expect(layout.songs?.next?.song.title).toBe('보고 싶다');
    expect(layout.songs?.next?.semitones).toBe(1);
    expect(layout.lines.title).toBe("'눈의 꽃'");
    expect(layout.lines.reach).toBe('최고음까지 닿아요');
    expect(layout.lines.nextLabel).toBe('다음 도전');
    expect(layout.lines.next).toBe("'보고 싶다'");
    expect(layout.lines.nextArtist).toBe('김범수');
    expect(layout.lines.nextKey).toBe('+1키');
    expect(layout.lines.highest).toBeNull();
  });

  it('compares the note sung with effort when there is one (comfortable A4, strain C5 reaches 야생화 over 벌써 일년, next One Love a semitone up)', () => {
    const layout = ko({ strainHigh: 72 });
    expect(layout.songs?.reached?.title).toBe('야생화');
    expect(layout.songs?.next?.song.title).toBe('One Love');
    expect(layout.songs?.next?.semitones).toBe(1);
    expect(layout.lines.title).toBe("'야생화'");
    expect(layout.lines.next).toBe("'One Love'");
    expect(layout.lines.nextArtist).toBe('MC THE MAX');
    expect(layout.lines.nextKey).toBe('+1키');
  });

  it('keeps a short title on one line and breaks a long one at a space into two balanced lines, the quotes staying on the outer ends', () => {
    const lines = (overrides: Partial<RangeTest>) => ko(overrides).text.filter((line) => line.id === 'title' || line.id === 'title2').map((line) => line.text);
    expect(lines({})).toEqual(["'눈의 꽃'"]);
    expect(lines({ comfortHigh: 67 })).toEqual(["'사랑합니다'"]);
    expect(lines({ comfortHigh: 76 })).toEqual(["'첫눈처럼", "너에게 가겠다'"]);
    expect(lines({ comfortHigh: 74 })).toEqual(["'My Way'"]);
    expect(ko({ comfortHigh: 76 }).lines.title).toBe("'첫눈처럼 너에게 가겠다'");
  });

  it('breaks no title at a place that is not a space and leaves no line of a title empty', () => {
    for (let top = 61; top <= 79; top += 1) {
      const layout = ko({ comfortHigh: top });
      const parts = layout.text.filter((line) => line.id === 'title' || line.id === 'title2').map((line) => line.text);
      expect(parts.join(' '), String(top)).toBe(layout.lines.title);
      for (const part of parts) {
        expect(part.trim(), String(top)).toBe(part);
        expect(part, String(top)).not.toBe('');
      }
      expect(parts.length, String(top)).toBeLessThanOrEqual(2);
    }
  });

  it('writes the artist and the top note of the reached song in the notation of the screen', () => {
    expect(ko({}, 'both').lines.artist).toBe('박효신 · 2옥 라 A4');
    expect(ko({}, 'korean').lines.artist).toBe('박효신 · 2옥 라');
    expect(ko({}, 'scientific').lines.artist).toBe('박효신 · A4');
    expect(ko({ strainHigh: 73 }, 'both').lines.artist).toBe('MC THE MAX · 3옥 도♯ C♯5');
  });

  it('breaks the title of the next song in two on the stub when it is too long for the left column, and not otherwise', () => {
    const long = ko({ comfortHigh: 75 });
    expect(long.lines.next).toBe("'첫눈처럼 너에게 가겠다'");
    expect(long.text.filter((line) => line.id === 'next' || line.id === 'next2').map((line) => line.text)).toEqual(["'첫눈처럼", "너에게 가겠다'"]);
    expect(ids(ko({ strainHigh: 72 }))).not.toContain('next2');
    expect(ko({ strainHigh: 72 }).text.find((line) => line.id === 'next')?.text).toBe("'One Love'");
  });

  it('counts the next song in the unit of 키 (one 키 is one semitone) and never in 음', () => {
    expect(ko({ comfortHigh: 67 }).lines.nextKey).toBe('+1키');
    expect(ko({ comfortHigh: 66 }).lines.nextKey).toBe('+1키');
    for (let top = 40; top <= 78; top += 1) {
      const layout = ko({ comfortLow: 40, comfortHigh: Math.max(top, 55) });
      expect(layout.lines.nextKey ?? '+1키', String(top)).toMatch(/^\+\d+키$/);
    }
    expect(ko({ comfortLow: 40, comfortHigh: 55 }).lines.nextKey).toBe('+6키');
  });

  it('gives only the next song below the lowest benchmark song, with the range as the hero and no song headline', () => {
    const layout = ko({ comfortLow: 52, comfortHigh: 59 });
    expect(layout.songs?.reached).toBeNull();
    expect(layout.songs?.next?.song.title).toBe('옛사랑');
    expect(layout.songs?.next?.semitones).toBe(2);
    for (const key of ['title', 'reach', 'artist'] as const) {
      expect(layout.lines[key], key).toBeNull();
    }
    expect(layout.lines.next).toBe("'옛사랑'");
    expect(layout.lines.nextArtist).toBe('이문세');
    expect(layout.lines.nextKey).toBe('+2키');
    expect(layout.tick).toBeNull();
    expect(layout.stub).toBe('next');
    expect(ids(layout)).toEqual(['brand', 'date', 'label', 'comfortLabel', 'range', 'nextLabel', 'next', 'nextKey', 'nextArtist', 'footer']);
    const sizes = Object.fromEntries(layout.text.map((line) => [line.id, line.size]));
    expect(sizes.label).toBeGreaterThanOrEqual(120);
    expect(sizes.range).toBeGreaterThanOrEqual(sizes.label);
  });

  it('has the highest-benchmark line on the stub and no next song when the singer reaches the highest song', () => {
    for (const top of [79, 84]) {
      const layout = ko({ comfortLow: 60, comfortHigh: 70, strainHigh: top });
      expect(layout.songs?.reached?.title, String(top)).toBe('Tears');
      expect(layout.songs?.next, String(top)).toBeNull();
      for (const key of ['next', 'nextArtist', 'nextKey', 'nextLabel'] as const) {
        expect(layout.lines[key], `${top} ${key}`).toBeNull();
      }
      expect(layout.lines.highest, String(top)).toBe('기준곡 중 가장 높은 곡까지');
      expect(layout.stub, String(top)).toBe('highest');
      expect(ids(layout), String(top)).toContain('highest');
      expect(ids(layout), String(top)).not.toContain('next');
    }
  });

  it('has the highest-benchmark line only when no song is above, not one semitone before', () => {
    const layout = ko({ comfortLow: 60, comfortHigh: 70, strainHigh: 78 });
    expect(layout.lines.highest).toBeNull();
    expect(layout.lines.next).toBe("'Tears'");
    expect(layout.lines.nextArtist).toBe('소찬휘');
    expect(layout.lines.nextKey).toBe('+1키');
  });

  it('puts the song first: the title is the biggest line, the reach line next, and the range field is smaller than the headline', () => {
    const layout = ko({ strainHigh: 72 });
    const sizes = Object.fromEntries(layout.text.map((line) => [line.id, line.size]));
    expect(sizes.title).toBeGreaterThanOrEqual(sizes.reach);
    expect(sizes.reach).toBeGreaterThan(sizes.range);
    expect(sizes.range).toBeGreaterThan(sizes.comfortLabel);
    expect(sizes.label).toBeLessThan(sizes.range);
    expect(sizes.nextKey).toBeGreaterThan(sizes.range);
    const colors = Object.fromEntries(layout.text.map((line) => [line.id, line.color]));
    expect(colors.title).toBe(WHITE);
    expect(colors.strain).toBe(AMBER_TEXT);
    expect(colors.nextKey).toBe(AMBER_TEXT);
  });

  it('keeps every weight one of 400, 600 and 700', () => {
    for (const overrides of [{}, { strainHigh: 72 }, { comfortLow: 52, comfortHigh: 59 }, { comfortHigh: 76, strainHigh: 79 }]) {
      for (const locale of ['ko', 'en'] as const) {
        for (const line of rangeCardLayout(input(overrides, locale)).text) {
          expect([400, 600, 700], `${line.id}`).toContain(line.weight);
        }
      }
    }
  });

  it('marks the top note of the reached song on the band with a tick under its key and a label with the title, inside the band panel', () => {
    const layout = ko({ strainHigh: 72 });
    const key = rangeCardKeyRect(layout, 72);
    expect(layout.tick?.midi).toBe(72);
    expect(layout.tick?.x).toBeCloseTo(key.x + key.width / 2, 5);
    expect(layout.tick?.y).toBeGreaterThan(key.y + key.height);
    const label = layout.text.find((line) => line.id === 'tickLabel');
    expect(label?.text).toBe('야생화');
    const panel = layout.bandPanel;
    expect(label?.y).toBeGreaterThan(layout.tick?.y ?? 0);
    expect((label?.y ?? 0) + (label?.size ?? 0) / 2).toBeLessThanOrEqual(panel.y + panel.height);
    const black = ko({ comfortLow: 60, comfortHigh: 61 });
    expect(black.tick?.midi).toBe(61);
    const blackKey = rangeCardKeyRect(black, 61);
    expect(black.tick?.x).toBeCloseTo(blackKey.x + blackKey.width / 2, 5);
  });

  it('keeps the tick label inside the band panel whichever side of the band the tick is on', () => {
    for (const top of [61, 66, 71, 76, 79]) {
      const layout = ko({ comfortLow: 55, comfortHigh: Math.min(top, 67), strainHigh: top > 67 ? top : null });
      const label = layout.text.find((line) => line.id === 'tickLabel');
      expect(label, String(top)).toBeDefined();
      const [left, right] = span(label as RangeCardLayout['text'][number]);
      expect(left, String(top)).toBeGreaterThanOrEqual(layout.bandPanel.x);
      expect(right, String(top)).toBeLessThanOrEqual(layout.bandPanel.x + layout.bandPanel.width);
    }
  });

  it.each(['en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const)('has no song line, no tick and no comparison in %s whatever the range, and a stub with the app name and the date', (locale) => {
    for (const overrides of [{}, { strainHigh: 72 }, { comfortLow: 52, comfortHigh: 59 }, { comfortLow: 60, comfortHigh: 70, strainHigh: 79 }]) {
      const layout = rangeCardLayout(input(overrides, locale));
      expect(layout.songs).toBeNull();
      expect(layout.tick).toBeNull();
      expect(layout.stub).toBe('brand');
      for (const key of ['title', 'reach', 'artist', 'nextLabel', 'next', 'nextArtist', 'nextKey', 'highest'] as const) {
        expect(layout.lines[key], `${locale} ${key}`).toBeNull();
      }
      const wanted = ['label', 'comfortLabel', 'range', ...(overrides.strainHigh === undefined ? [] : ['strainLabel', 'strain']), 'brand', 'date', 'footer'];
      expect(ids(layout)).toEqual(wanted);
    }
  });

  it('gives the other languages the range as the hero, bigger than the Korean song card writes it', () => {
    const size = (layout: RangeCardLayout) => layout.text.find((line) => line.id === 'range')?.size ?? 0;
    expect(size(rangeCardLayout(input({}, 'en')))).toBeGreaterThan(size(rangeCardLayout(input({}, 'ko'))) * 2);
    expect(rangeCardLayout(input({}, 'en')).text.find((line) => line.id === 'label')?.text).toBe('My range');
  });
});

describe('the ticket of the card', () => {
  const layoutOf = (overrides: Partial<RangeTest>, locale: AppLocale = 'ko', notation: NoteNotation = 'both') => rangeCardLayout(input(overrides, locale, notation));

  it('has the comfortable range field and, only with a strain note, the strain field below it; the ticket shrinks without a hole', () => {
    const without = layoutOf({});
    const withStrain = layoutOf({ strainHigh: 72 });
    expect(without.fields.map((field) => field.id)).toEqual(['comfort']);
    expect(withStrain.fields.map((field) => field.id)).toEqual(['comfort', 'strain']);
    expect(withStrain.ticket.height - without.ticket.height).toBe(withStrain.fields[1].height + 18);
    expect(ids(without)).not.toContain('strainLabel');
    expect(ids(without)).not.toContain('strain');
    expect(ids(withStrain)).toEqual(expect.arrayContaining(['strainLabel', 'strain']));
    for (const layout of [without, withStrain]) {
      const last = layout.fields[layout.fields.length - 1];
      expect(layout.bandPanel.y - (last.y + last.height)).toBe(26);
    }
    expect(withStrain.fields[1].y - (withStrain.fields[0].y + withStrain.fields[0].height)).toBe(18);
  });

  it('has no gap between its parts bigger than a field in any case (no hole)', () => {
    const cases: Array<[Partial<RangeTest>, AppLocale]> = [[{}, 'ko'], [{ strainHigh: 72 }, 'ko'], [{ comfortHigh: 76, strainHigh: 79 }, 'ko'], [{ comfortLow: 52, comfortHigh: 59 }, 'ko'], [{ comfortLow: 60, comfortHigh: 70, strainHigh: 84 }, 'ko'], [{}, 'en'], [{ strainHigh: 72 }, 'ja']];
    for (const [overrides, locale] of cases) {
      const layout = layoutOf(overrides, locale);
      const parts = [...layout.fields, layout.bandPanel].sort((a, b) => a.y - b.y);
      for (let index = 1; index < parts.length; index += 1) {
        const gap = parts[index].y - (parts[index - 1].y + parts[index - 1].height);
        expect(gap, `${locale} ${JSON.stringify(overrides)}`).toBeGreaterThanOrEqual(0);
        expect(gap, `${locale} ${JSON.stringify(overrides)}`).toBeLessThanOrEqual(60);
      }
      const bottom = layout.bandPanel.y + layout.bandPanel.height;
      expect(layout.ticket.perforationY - bottom).toBeLessThanOrEqual(60);
    }
  });

  it('has the perforated stub below the band with the next challenge, and no stub where nothing is to be challenged but the range', () => {
    const next = layoutOf({ strainHigh: 72 });
    expect(next.stub).toBe('next');
    expect(next.ticket.perforationY).toBeGreaterThan(next.bandPanel.y + next.bandPanel.height);
    expect(ids(next).slice(-5)).toEqual(['nextLabel', 'next', 'nextKey', 'nextArtist', 'footer']);
    for (const line of next.text.filter((entry) => ['nextLabel', 'next', 'nextKey', 'nextArtist'].includes(entry.id))) {
      expect(line.y).toBeGreaterThan(next.ticket.perforationY);
      expect(line.y).toBeLessThan(next.ticket.y + next.ticket.height);
    }
    const key = next.text.find((line) => line.id === 'nextKey');
    expect(key?.align).toBe('right');
    expect(key?.size).toBeGreaterThanOrEqual(100);
    const highest = layoutOf({ comfortHigh: 79 });
    expect(highest.stub).toBe('highest');
    expect(highest.text.find((line) => line.id === 'highest')?.y).toBeGreaterThan(highest.ticket.perforationY);
    const brand = layoutOf({}, 'en');
    expect(brand.stub).toBe('brand');
    expect(ids(brand).slice(-3)).toEqual(['brand', 'date', 'footer']);
    expect(brand.text.find((line) => line.id === 'brand')?.y).toBeGreaterThan(brand.ticket.perforationY);
    expect(brand.text.find((line) => line.id === 'date')?.align).toBe('right');
  });

  it('sits inside the canvas, centred between the top and the footer, with every line of the ticket inside it', () => {
    const cases: Array<[Partial<RangeTest>, AppLocale, NoteNotation]> = [[{}, 'ko', 'both'], [{ strainHigh: 72 }, 'ko', 'korean'], [{ comfortHigh: 76, strainHigh: 79 }, 'ko', 'korean'], [{ comfortLow: 52, comfortHigh: 59 }, 'ko', 'both'], [{ comfortHigh: 90 }, 'ko', 'both'], [{ strainHigh: 72 }, 'en', 'both'], [{}, 'ja', 'both']];
    for (const [overrides, locale, notation] of cases) {
      const layout = layoutOf(overrides, locale, notation);
      const { ticket } = layout;
      const label = `${locale} ${JSON.stringify(overrides)}`;
      expect(ticket.x, label).toBeGreaterThanOrEqual(MARGIN);
      expect(ticket.x + ticket.width, label).toBeLessThanOrEqual(CARD_WIDTH - MARGIN);
      expect(ticket.y, label).toBeGreaterThanOrEqual(120);
      const footer = layout.text.find((line) => line.id === 'footer');
      expect(ticket.y + ticket.height, label).toBeLessThan((footer?.y ?? 0) - (footer?.size ?? 0) / 2);
      for (const line of layout.text) {
        if (line.id === 'footer') {
          continue;
        }
        const [left, right] = span(line);
        expect(left, `${label} ${line.id}`).toBeGreaterThanOrEqual(ticket.x + TICKET_INNER);
        expect(right, `${label} ${line.id}`).toBeLessThanOrEqual(ticket.x + ticket.width - TICKET_INNER);
        expect(line.y - line.size / 2, `${label} ${line.id}`).toBeGreaterThanOrEqual(ticket.y);
        expect(line.y + line.size / 2, `${label} ${line.id}`).toBeLessThanOrEqual(ticket.y + ticket.height);
      }
    }
  });

  it('keeps every line of text inside the canvas and the footer between the 96 px margins', () => {
    for (const locale of ALL_LOCALES) {
      for (const notation of ['both', 'korean', 'scientific'] as const) {
        for (const overrides of [{}, { strainHigh: 72 }, { comfortLow: 40, comfortHigh: 76, strainHigh: 79 }, { comfortLow: 52, comfortHigh: 59 }, { comfortLow: 60, comfortHigh: 79 }]) {
          const layout = layoutOf(overrides, locale, notation);
          for (const line of layout.text) {
            const [left, right] = span(line);
            expect(left, `${locale} ${line.id}`).toBeGreaterThanOrEqual(MARGIN);
            expect(right, `${locale} ${line.id}`).toBeLessThanOrEqual(CARD_WIDTH - MARGIN);
            expect(line.y - line.size / 2, `${locale} ${line.id} top`).toBeGreaterThanOrEqual(MARGIN);
            expect(line.y + line.size / 2, `${locale} ${line.id} bottom`).toBeLessThanOrEqual(1920 - MARGIN);
          }
          const ys = layout.text.map((line) => line.y);
          expect(ys, `${locale}`).toEqual([...ys].sort((a, b) => a - b));
          expect(new Set(ids(layout)).size).toBe(layout.text.length);
        }
      }
    }
  });

  it('keeps the lines from overlapping each other, the fields, the band and the notches', () => {
    for (const overrides of [{}, { strainHigh: 72 }, { comfortHigh: 76, strainHigh: 79 }, { comfortLow: 52, comfortHigh: 59 }, { comfortLow: 60, comfortHigh: 79 }]) {
      for (const locale of ['ko', 'en'] as const) {
        const layout = layoutOf(overrides, locale, 'korean');
        const boxes = layout.text.map((line) => ({ id: line.id, left: span(line)[0], right: span(line)[1], top: line.y - line.size / 2, bottom: line.y + line.size / 2 }));
        for (let first = 0; first < boxes.length; first += 1) {
          for (let second = first + 1; second < boxes.length; second += 1) {
            const a = boxes[first];
            const b = boxes[second];
            const across = a.left < b.right && b.left < a.right;
            const down = a.top < b.bottom && b.top < a.bottom;
            expect(across && down, `${locale} ${a.id} and ${b.id}`).toBe(false);
          }
        }
        // The text of a field stays in its field; no other text is over a field or the band panel (the tick label belongs to the panel).
        for (const box of boxes) {
          for (const field of layout.fields) {
            const inside = box.top >= field.y && box.bottom <= field.y + field.height;
            const over = box.top < field.y + field.height && box.bottom > field.y;
            expect(over ? inside : true, `${locale} ${box.id} against a field`).toBe(true);
          }
          const panel = layout.bandPanel;
          const overPanel = box.top < panel.y + panel.height && box.bottom > panel.y;
          expect(overPanel ? box.id === 'tickLabel' : true, `${locale} ${box.id} against the panel`).toBe(true);
        }
      }
    }
  });
});

describe('the strip', () => {
  function strip(overrides: Partial<RangeTest>): [number, number] {
    const layout = rangeCardLayout(input(overrides));
    for (const midi of [...layout.comfortMidis, ...(layout.strainMidi === null ? [] : [layout.strainMidi])]) {
      expect(midi).toBeGreaterThanOrEqual(layout.stripLow);
      expect(midi).toBeLessThanOrEqual(layout.stripHigh);
    }
    return [layout.stripLow, layout.stripHigh];
  }

  it('always holds C3 to C5 (a narrow range in the middle)', () => {
    expect(strip({ comfortLow: 57, comfortHigh: 64 })).toEqual([48, 72]);
  });

  it('holds a wide range, ending on the C after the octave of the highest note', () => {
    expect(strip({ comfortLow: 40, comfortHigh: 76 })).toEqual([36, 84]);
  });

  it('starts on the C of the octave of a low comfortable note (A2 gives C2)', () => {
    expect(strip({ comfortLow: 45, comfortHigh: 60 })).toEqual([36, 72]);
  });

  it('is taller when only the strain note is high', () => {
    expect(strip({ comfortLow: 55, comfortHigh: 67, strainHigh: 79 })).toEqual([48, 84]);
  });

  it('ends on C6 when the highest note is exactly C5 and on C5 when it is B4', () => {
    expect(strip({ comfortLow: 55, comfortHigh: 72 })).toEqual([48, 84]);
    expect(strip({ comfortLow: 55, comfortHigh: 71 })).toEqual([48, 72]);
    expect(strip({ comfortLow: 55, comfortHigh: 67, strainHigh: 72 })).toEqual([48, 84]);
    expect(strip({ comfortLow: 55, comfortHigh: 67, strainHigh: 71 })).toEqual([48, 72]);
  });

  it('starts on C3 when the comfortable low note is exactly C3 or in the octave above', () => {
    expect(strip({ comfortLow: 48, comfortHigh: 60 })[0]).toBe(48);
    expect(strip({ comfortLow: 59, comfortHigh: 64 })[0]).toBe(48);
  });
});

describe('the share text', () => {
  it('has the link exactly once and the range part of the card', () => {
    for (const locale of ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const) {
      for (const notation of ['both', 'korean', 'scientific'] as const) {
        const text = rangeShareText(input({ strainHigh: 72 }, locale, notation));
        expect(text.split(PLAY_STORE_URL)).toHaveLength(2);
        expect(text.endsWith(` ${PLAY_STORE_URL}`)).toBe(true);
      }
    }
  });

  it('has no brackets for both and scientific, and the scientific range in brackets for Korean only (after the song lead of the Korean card)', () => {
    const copy = shareCopy('ko');
    const lead = "'눈의 꽃' 최고음까지 닿아요!";
    expect(rangeShareText(input({}, 'ko', 'both'))).toBe(`${lead} ${copy.rangeShareText('1옥 솔 · G3 ~ 2옥 라 · A4')} ${PLAY_STORE_URL}`);
    expect(rangeShareText(input({}, 'ko', 'both'))).not.toContain('(');
    expect(rangeShareText(input({}, 'ko', 'scientific'))).toBe(`${lead} ${copy.rangeShareText('G3 ~ A4')} ${PLAY_STORE_URL}`);
    expect(rangeShareText(input({}, 'ko', 'scientific'))).not.toContain('(');
    expect(rangeShareText(input({}, 'ko', 'korean'))).toBe(`${lead} ${copy.rangeShareText('1옥 솔 ~ 2옥 라 (G3–A4)')} ${PLAY_STORE_URL}`);
  });

  it('opens with the quoted title of the reached song, taken from the note sung with effort when there is one', () => {
    expect(rangeShareText(input({ strainHigh: 72 }, 'ko', 'both')).startsWith("'야생화' 최고음까지 닿아요! 내 편한 음역: ")).toBe(true);
    expect(rangeShareText(input({ strainHigh: 72 }, 'ko', 'both'))).toContain(rangeSongCopy('ko')?.shareLead('야생화'));
  });

  it('has no song lead when the singer is below every benchmark song, and a song lead when above them all', () => {
    expect(rangeShareText(input({ comfortLow: 52, comfortHigh: 59 }, 'ko', 'both'))).toBe(`${shareCopy('ko').rangeShareText('1옥 미 · E3 ~ 1옥 시 · B3')} ${PLAY_STORE_URL}`);
    expect(rangeShareText(input({ comfortLow: 60, comfortHigh: 70, strainHigh: 84 }, 'ko', 'both')).startsWith("'Tears' 최고음까지 닿아요! ")).toBe(true);
  });

  it('uses the scientific names only in another language, with no song lead', () => {
    expect(rangeShareText(input({}, 'en', 'korean'))).toBe(`${shareCopy('en').rangeShareText('G3 ~ A4')} ${PLAY_STORE_URL}`);
    for (const locale of ['ja', 'zh-CN', 'zh-TW', 'es'] as const) {
      expect(rangeShareText(input({ strainHigh: 72 }, locale))).toBe(`${shareCopy(locale).rangeShareText('G3 ~ A4')} ${PLAY_STORE_URL}`);
    }
  });
});

describe('the file name', () => {
  it('uses the date of the device zone, not the UTC date', () => {
    const measuredAt = Date.UTC(2026, 10, 24, 20, 30); // 2026-11-25 05:30 in Seoul, 2026-11-24 12:30 in Los Angeles
    process.env.TZ = 'Asia/Seoul';
    expect(rangeCardFileName(measuredAt)).toBe('vocal-drill-range-20261125.png');
    process.env.TZ = 'America/Los_Angeles';
    expect(rangeCardFileName(measuredAt)).toBe('vocal-drill-range-20261124.png');
  });

  it('writes the month and the day with two digits', () => {
    process.env.TZ = 'Asia/Seoul';
    expect(rangeCardFileName(new Date(2027, 0, 5, 12).getTime())).toBe('vocal-drill-range-20270105.png');
  });
});

interface Call {
  op: string;
  args: unknown[];
  fillStyle: unknown;
  font: string;
  textAlign: string;
}

interface FakeCanvas {
  canvas: HTMLCanvasElement;
  calls: Call[];
  blobTypes: unknown[];
}

function fakeCanvas(options: { nullBlob?: boolean; widthPerChar?: number } = {}): FakeCanvas {
  const calls: Call[] = [];
  const blobTypes: unknown[] = [];
  const state = { fillStyle: '' as unknown, font: '', textAlign: '', textBaseline: '' };
  const record = (op: string) => (...args: unknown[]) => {
    calls.push({ op, args, fillStyle: state.fillStyle, font: state.font, textAlign: state.textAlign });
    return op.startsWith('create') ? { addColorStop: () => undefined } : undefined;
  };
  const known: Record<string, unknown> = {
    measureText: (text: string) => {
      const size = Number(/(\d+)px/.exec(state.font)?.[1] ?? 0);
      return { width: text.length * size * (options.widthPerChar ?? 0.5) };
    }
  };
  // Every drawing method of the context is recorded; the state the card reads back is kept in `state`.
  const context = new Proxy(known, {
    get: (target, name: string) => {
      if (name in state) {
        return state[name as keyof typeof state];
      }
      return name in target ? target[name] : record(name);
    },
    set: (target, name: string, value) => {
      if (name in state) {
        state[name as keyof typeof state] = value as never;
      } else {
        target[name] = value;
      }
      return true;
    }
  });
  const canvas = {
    width: 0,
    height: 0,
    getContext: (kind: string) => (kind === '2d' ? context : null),
    toBlob: (callback: (blob: Blob | null) => void, type?: string) => {
      blobTypes.push(type);
      callback(options.nullBlob ? null : new Blob(['png'], { type }));
    }
  } as unknown as HTMLCanvasElement;
  return { canvas, calls, blobTypes };
}

function fakeFonts(): { fonts: Pick<FontFaceSet, 'ready'>; resolve: () => void } {
  let resolve: () => void = () => undefined;
  const ready = new Promise<void>((done) => {
    resolve = done;
  });
  return { fonts: { ready: ready as unknown as FontFaceSet['ready'] }, resolve };
}

async function draw(card: RangeCardInput, options: { widthPerChar?: number } = {}): Promise<{ calls: Call[]; layout: RangeCardLayout }> {
  const fake = fakeCanvas(options);
  const gate = fakeFonts();
  gate.resolve();
  await renderRangeCard(card, {
    createCanvas: (width, height) => {
      fake.canvas.width = width;
      fake.canvas.height = height;
      return fake.canvas;
    },
    fonts: gate.fonts
  });
  return { calls: fake.calls, layout: rangeCardLayout(card) };
}

/** The keys drawn with a colour: a key is a rounded rectangle of exactly the rectangle of the layout. */
function keyDraws(calls: Call[], layout: RangeCardLayout, color: string): number[] {
  const drawn: number[] = [];
  for (let midi = layout.stripLow; midi <= layout.stripHigh; midi += 1) {
    const rect = rangeCardKeyRect(layout, midi);
    if (calls.some((call) => call.op === 'roundRect' && call.fillStyle === color && call.args[0] === rect.x && call.args[1] === rect.y && call.args[2] === rect.width && call.args[3] === rect.height)) {
      drawn.push(midi);
    }
  }
  return drawn;
}

describe('drawing the card', () => {
  it('draws nothing before the fonts are ready, then draws and resolves a 1080 by 1920 PNG', async () => {
    const fake = fakeCanvas();
    const gate = fakeFonts();
    let created = 0;
    const pending = renderRangeCard(input({ strainHigh: 72 }), {
      createCanvas: (width, height) => {
        created += 1;
        fake.canvas.width = width;
        fake.canvas.height = height;
        return fake.canvas;
      },
      fonts: gate.fonts
    });
    let settled = false;
    void pending.then(() => {
      settled = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fake.calls).toHaveLength(0);
    expect(created).toBe(0);
    expect(settled).toBe(false);

    gate.resolve();
    const blob = await pending;
    expect(blob.type).toBe('image/png');
    expect(fake.canvas.width).toBe(1080);
    expect(fake.canvas.height).toBe(1920);
    expect(fake.blobTypes).toEqual(['image/png']);
    expect(fake.calls.length).toBeGreaterThan(0);
  });

  it('draws the lines of the layout top to bottom, aligned as the layout says, in the colours of the layout', async () => {
    const { calls, layout } = await draw(input({ strainHigh: 72 }, 'ko', 'korean'));
    const texts = calls.filter((call) => call.op === 'fillText');
    expect(texts.map((call) => call.args[0])).toEqual(layout.text.map((line) => line.text));
    expect(texts.map((call) => call.args[0])).toEqual([
      '내 음역', layout.lines.date, "'야생화'", '최고음까지 닿아요', '박효신 · 3옥 도', '편한 음역', 'G3–A4', '1옥 솔 ~ 2옥 라', shareCopy('ko').rangeStrainLabel, '3옥 도', '야생화',
      '다음 도전', "'One Love'", '+1키', 'MC THE MAX', shareCopy('ko').playLine
    ]);
    texts.forEach((call, index) => {
      const line = layout.text[index];
      expect(call.args[1], line.id).toBe(line.x);
      expect(call.args[2], line.id).toBe(line.y);
      expect(call.textAlign, line.id).toBe(line.align);
      expect(call.fillStyle, line.id).toBe(line.color);
      expect(Number(/(\d+)px/.exec(call.font)?.[1]), line.id).toBeLessThanOrEqual(line.size);
    });
  });

  it('draws the page first, then the ticket with the glow, the fields and the band panel as rounded rectangles of the layout', async () => {
    const { calls, layout } = await draw(input({ strainHigh: 72 }, 'ko', 'korean'));
    const background = calls.find((call) => call.op === 'fillRect');
    expect(background?.args).toEqual([0, 0, 1080, 1920]);
    expect(background?.fillStyle).toBe(PAGE);
    const rounded = (rect: { x: number; y: number; width: number; height: number }) => calls.filter((call) => call.op === 'roundRect' && call.args[0] === rect.x && call.args[1] === rect.y && call.args[2] === rect.width && call.args[3] === rect.height);
    expect(rounded(layout.ticket).length).toBeGreaterThanOrEqual(1);
    for (const field of layout.fields) {
      expect(rounded(field)).toHaveLength(1);
    }
    expect(rounded({ ...layout.bandPanel })).toHaveLength(1);
    expect(calls.some((call) => call.op === 'setLineDash')).toBe(true);
  });

  it('cuts a notch into each side of the ticket at the perforation and draws the dashed perforation line, in every language', async () => {
    for (const locale of ['ko', 'en'] as const) {
      const { calls, layout } = await draw(input({ strainHigh: 72 }, locale));
      const notches = calls.filter((call) => call.op === 'arc' && call.args[1] === layout.ticket.perforationY);
      expect([...new Set(notches.map((call) => call.args[0]))].sort()).toEqual([layout.ticket.x, layout.ticket.x + layout.ticket.width].sort());
      expect(calls.some((call) => call.op === 'setLineDash')).toBe(true);
    }
  });

  it('draws the comfortable keys in white, the strain key in amber, nothing else in those colours', async () => {
    const { calls, layout } = await draw(input({ strainHigh: 72 }, 'ko', 'korean'));
    expect(keyDraws(calls, layout, WHITE)).toEqual(layout.comfortMidis);
    expect(keyDraws(calls, layout, AMBER)).toEqual([72]);
    expect(calls.filter((call) => call.op === 'roundRect' && call.fillStyle === AMBER)).toHaveLength(1);
    expect(keyDraws(calls, layout, WHITE)).not.toContain(layout.stripLow);
    expect(keyDraws(calls, layout, WHITE)).not.toContain(layout.stripHigh);
  });

  it('draws every key of the band once with rounded corners at the bottom only', async () => {
    const { calls, layout } = await draw(input({ strainHigh: 72 }));
    for (let midi = layout.stripLow; midi <= layout.stripHigh; midi += 1) {
      const rect = rangeCardKeyRect(layout, midi);
      const drawn = calls.filter((call) => call.op === 'roundRect' && call.args[0] === rect.x && call.args[1] === rect.y && call.args[2] === rect.width && call.args[3] === rect.height);
      expect(drawn, `key ${midi}`).toHaveLength(1);
      const radii = drawn[0].args[4] as number[];
      expect(radii.slice(0, 2)).toEqual([0, 0]);
      expect(radii[2]).toBeGreaterThan(0);
      expect(radii[3]).toBe(radii[2]);
    }
  });

  it('draws the tick of the reached song as a white triangle under the key, and no tick when no song is reached or in another language', async () => {
    const triangles = (calls: Call[]) => calls.map((call, index) => (call.op === 'moveTo' && calls[index + 1]?.op === 'lineTo' && calls[index + 2]?.op === 'lineTo' && calls[index + 3]?.op === 'closePath' ? index : -1)).filter((index) => index >= 0);
    const song = await draw(input({ strainHigh: 72 }));
    const tick = song.layout.tick;
    expect(tick).not.toBeNull();
    const found = triangles(song.calls);
    expect(found).toHaveLength(1);
    const index = found[0];
    expect(song.calls[index].fillStyle).toBe(WHITE);
    expect(song.calls[index + 4].op).toBe('fill');
    const corners = [song.calls[index], song.calls[index + 1], song.calls[index + 2]].map((call) => [call.args[0] as number, call.args[1] as number]);
    expect(Math.min(...corners.map(([x]) => x))).toBeCloseTo((tick?.x ?? 0) - (tick?.width ?? 0) / 2, 5);
    expect(Math.max(...corners.map(([x]) => x))).toBeCloseTo((tick?.x ?? 0) + (tick?.width ?? 0) / 2, 5);
    expect(Math.min(...corners.map(([, y]) => y))).toBeCloseTo(tick?.y ?? 0, 5);
    expect(Math.max(...corners.map(([, y]) => y))).toBeCloseTo((tick?.y ?? 0) + (tick?.height ?? 0), 5);
    for (const card of [input({ comfortLow: 52, comfortHigh: 59 }), input({ strainHigh: 72 }, 'en')]) {
      const none = await draw(card);
      expect(triangles(none.calls)).toHaveLength(0);
    }
  });

  it('leaves out the strain field, its text and the amber key when there is no strain note', async () => {
    const { calls, layout } = await draw(input());
    expect(calls.filter((call) => call.op === 'fillText').map((call) => call.args[0])).toEqual(layout.text.map((line) => line.text));
    expect(ids(layout)).toEqual(['label', 'date', 'title', 'reach', 'artist', 'comfortLabel', 'range', 'tickLabel', 'nextLabel', 'next', 'nextKey', 'nextArtist', 'footer']);
    expect(calls.some((call) => call.fillStyle === AMBER || call.fillStyle === AMBER_TEXT)).toBe(true);
    expect(calls.some((call) => call.op === 'roundRect' && call.fillStyle === AMBER)).toBe(false);
  });

  it('shrinks a line that is wider than the width the layout gives it, for every song the card can show', async () => {
    // One em per character is wider than any Korean text in the app font, so a line that fits here fits for real.
    for (let top = 60; top <= 80; top += 1) {
      for (const notation of ['both', 'korean', 'scientific'] as const) {
        const { calls, layout } = await draw(input({ comfortHigh: Math.min(top, 69), strainHigh: top > 69 ? top : null }, 'ko', notation), { widthPerChar: 1 });
        const texts = calls.filter((call) => call.op === 'fillText');
        expect(texts).toHaveLength(layout.text.length);
        texts.forEach((call, index) => {
          const line = layout.text[index];
          const size = Number(/(\d+)px/.exec(call.font)?.[1]);
          const width = (call.args[0] as string).length * size;
          expect(width, `${top} ${line.id} ${line.text}`).toBeLessThanOrEqual(line.maxWidth);
          const [left, right] = span(line, width);
          const inner = line.id === 'footer' ? MARGIN : layout.ticket.x + TICKET_INNER;
          expect(left, `${top} ${line.id}`).toBeGreaterThanOrEqual(inner);
          expect(right, `${top} ${line.id}`).toBeLessThanOrEqual(CARD_WIDTH - inner);
        });
      }
    }
  });

  it('fits the longest title and the longest artist of the list inside the ticket, on the headline and on the stub, still in a headline size', async () => {
    const longest = SONG_PEAKS.find((entry) => entry.title === '첫눈처럼 너에게 가겠다');
    if (longest === undefined) {
      throw new Error('The benchmark list has no 첫눈처럼 너에게 가겠다.');
    }
    expect(longest.title.length).toBe(Math.max(...SONG_PEAKS.map((entry) => entry.title.length)));
    const { calls, layout } = await draw(input({ comfortHigh: longest.topMidi, strainHigh: null }), { widthPerChar: 1 });
    expect(layout.songs?.reached?.title).toBe(longest.title);
    const headline = layout.text.filter((line) => line.id === 'title' || line.id === 'title2');
    expect(headline.map((line) => line.text)).toEqual(["'첫눈처럼", "너에게 가겠다'"]);
    const sizeOf = (text: string) => Number(/(\d+)px/.exec(calls.find((drawn) => drawn.op === 'fillText' && drawn.args[0] === text)?.font ?? '')?.[1]);
    for (const line of headline) {
      expect(line.text.length * sizeOf(line.text), line.id).toBeLessThanOrEqual(layout.ticket.width - 2 * TICKET_INNER);
      expect(sizeOf(line.text), line.id).toBeGreaterThanOrEqual(96);
    }
    // The longest title as the next song, and the longest artist as the next song (One Love by MC THE MAX).
    const asNext = await draw(input({ comfortHigh: 75, strainHigh: null }), { widthPerChar: 1 });
    expect(asNext.layout.lines.next).toBe("'첫눈처럼 너에게 가겠다'");
    for (const line of asNext.layout.text.filter((entry) => ['next', 'next2', 'nextArtist'].includes(entry.id))) {
      const [left, right] = span(line, line.text.length * sizeOf2(asNext.calls, line.text));
      expect(left).toBeGreaterThanOrEqual(asNext.layout.ticket.x + TICKET_INNER);
      expect(right).toBeLessThanOrEqual(asNext.layout.ticket.x + asNext.layout.ticket.width - TICKET_INNER);
      expect(line.text.length * sizeOf2(asNext.calls, line.text)).toBeLessThanOrEqual(line.maxWidth);
    }
    const artist = await draw(input({ comfortHigh: 72, strainHigh: null }), { widthPerChar: 1 });
    expect(artist.layout.lines.nextArtist).toBe('MC THE MAX');
    const artistLine = artist.layout.text.find((line) => line.id === 'nextArtist');
    expect((artistLine?.text.length ?? 0) * sizeOf2(artist.calls, artistLine?.text ?? '')).toBeLessThanOrEqual(artistLine?.maxWidth ?? 0);
  });

  it('uses the app font with a system fallback and only the weights 400, 600 and 700', async () => {
    const { calls } = await draw(input({ strainHigh: 72 }));
    const fonts = calls.filter((call) => call.op === 'fillText').map((call) => call.font);
    expect(fonts.every((font) => font.includes('"Pretendard Variable"') && font.endsWith('sans-serif'))).toBe(true);
    for (const font of fonts) {
      expect(['400', '600', '700']).toContain(font.split(' ')[0]);
    }
  });

  it('rejects when the canvas gives no PNG', async () => {
    const fake = fakeCanvas({ nullBlob: true });
    const gate = fakeFonts();
    gate.resolve();
    await expect(renderRangeCard(input(), { createCanvas: () => fake.canvas, fonts: gate.fonts })).rejects.toThrow();
  });

  it('rejects when the canvas has no 2D context', async () => {
    const fake = fakeCanvas();
    (fake.canvas as unknown as { getContext: () => null }).getContext = () => null;
    const gate = fakeFonts();
    gate.resolve();
    await expect(renderRangeCard(input(), { createCanvas: () => fake.canvas, fonts: gate.fonts })).rejects.toThrow();
  });
});

function sizeOf2(calls: Call[], text: string): number {
  return Number(/(\d+)px/.exec(calls.find((drawn) => drawn.op === 'fillText' && drawn.args[0] === text)?.font ?? '')?.[1]);
}

describe('which keys are lit', () => {
  const cases: Array<[string, Partial<RangeTest>]> = [
    ['white keys at both ends (G3 to A4, strain C5)', { strainHigh: 72 }],
    ['black keys at both ends (A#3 to C#4)', { comfortLow: 58, comfortHigh: 61 }],
    ['a single key', { comfortLow: 60, comfortHigh: 60 }],
    ['a wide range that makes the strip taller', { comfortLow: 40, comfortHigh: 76, strainHigh: 79 }]
  ];

  it.each(cases)('lights exactly the comfortable keys: %s', async (_label, overrides) => {
    const card = input(overrides, 'ko', 'both');
    const { calls, layout } = await draw(card);
    const lit = keyDraws(calls, layout, WHITE);
    expect(lit).toEqual(layout.comfortMidis);
    expect(lit).not.toContain(card.test.comfortLow - 1);
    expect(lit).not.toContain(card.test.comfortHigh + 1);
  });
});

describe('the key geometry', () => {
  it('puts every key of the strip inside the canvas, left to right in MIDI order', () => {
    for (const overrides of [{}, { comfortLow: 40, comfortHigh: 76 }, { comfortLow: 55, comfortHigh: 67, strainHigh: 79 }]) {
      const layout = rangeCardLayout(input(overrides));
      let previousLeft = -1;
      for (let midi = layout.stripLow; midi <= layout.stripHigh; midi += 1) {
        const rect = rangeCardKeyRect(layout, midi);
        expect(rect.x).toBeGreaterThanOrEqual(layout.band.x);
        expect(rect.x + rect.width).toBeLessThanOrEqual(layout.band.x + layout.band.width);
        expect(rect.y).toBeGreaterThanOrEqual(layout.band.y);
        expect(rect.y + rect.height).toBeLessThanOrEqual(layout.band.y + layout.band.height);
        expect(layout.bandPanel.x).toBeLessThan(layout.band.x);
        expect(layout.bandPanel.y + layout.bandPanel.height).toBeGreaterThan(layout.band.y + layout.band.height);
        expect(rect.width).toBeGreaterThan(0);
        expect(rect.x).toBeGreaterThan(previousLeft);
        previousLeft = rect.x;
      }
    }
  });

  it('makes a black key shorter than a white one and sits it between its white neighbours', () => {
    const layout = rangeCardLayout(input());
    const c = rangeCardKeyRect(layout, 60);
    const csharp = rangeCardKeyRect(layout, 61);
    const d = rangeCardKeyRect(layout, 62);
    expect(csharp.height).toBeLessThan(c.height);
    expect(csharp.x).toBeGreaterThan(c.x);
    expect(csharp.x + csharp.width / 2).toBeLessThan(d.x + d.width);
    expect(csharp.x + csharp.width / 2).toBeGreaterThan(c.x);
    expect(d.x).toBeGreaterThan(c.x);
  });

  it('rejects a note outside the strip', () => {
    const layout = rangeCardLayout(input());
    expect(() => rangeCardKeyRect(layout, layout.stripLow - 1)).toThrow(RangeError);
    expect(() => rangeCardKeyRect(layout, layout.stripHigh + 1)).toThrow(RangeError);
  });
});
