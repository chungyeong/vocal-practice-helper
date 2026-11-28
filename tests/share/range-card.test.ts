import { afterEach, describe, expect, it } from 'vitest';
import { shareCopy, type AppLocale } from '../../src/i18n/catalog';
import type { RangeTest } from '../../src/practice/range-test';
import { PLAY_STORE_URL } from '../../src/share/share-port';
import { rangeCardFileName, rangeCardKeyRect, rangeCardLayout, rangeShareText, renderRangeCard, type RangeCardInput } from '../../src/share/range-card';
import type { NoteNotation } from '../../src/ui/note-notation';

// redesign-2026-11.md "공유 개정" 음역 카드 (7, S1): the layout, the share text, the file name and the drawing of the card.
const G3 = 55;
const A4 = 69;

function input(overrides: Partial<RangeTest> = {}, locale: AppLocale = 'ko', notation: NoteNotation = 'both'): RangeCardInput {
  return { test: { comfortLow: G3, comfortHigh: A4, strainHigh: null, measuredAt: Date.UTC(2026, 10, 25, 3, 0), ...overrides }, locale, notation };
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

  it('takes the app name, title and footer from the catalog and puts no link on the card', () => {
    for (const locale of ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const) {
      const copy = shareCopy(locale);
      const layout = rangeCardLayout(input({ strainHigh: 71 }, locale, 'korean'));
      expect(layout.lines.appName).toBe('Vocal Drill');
      expect(layout.lines.title).toBe(copy.rangeCardTitle);
      expect(layout.lines.footer).toBe(copy.playLine);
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

  it('marks the strain key and writes its line with the strain label and the note name', () => {
    const layout = rangeCardLayout(input({ strainHigh: 72 }, 'ko', 'both'));
    expect(layout.strainMidi).toBe(72);
    expect(layout.lines.strain).toBe(`${shareCopy('ko').rangeStrainLabel} 3옥 도 · C5`);
    expect(rangeCardLayout(input({ strainHigh: 72 }, 'en')).lines.strain).toBe(`${shareCopy('en').rangeStrainLabel} C5`);
  });

  it('has no strain key and no strain line without a strain note', () => {
    const layout = rangeCardLayout(input());
    expect(layout.strainMidi).toBeNull();
    expect(layout.lines.strain).toBeNull();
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

  it('has no brackets for both and scientific, and the scientific range in brackets for Korean only', () => {
    const copy = shareCopy('ko');
    expect(rangeShareText(input({}, 'ko', 'both'))).toBe(`${copy.rangeShareText('1옥 솔 · G3 ~ 2옥 라 · A4')} ${PLAY_STORE_URL}`);
    expect(rangeShareText(input({}, 'ko', 'both'))).not.toContain('(');
    expect(rangeShareText(input({}, 'ko', 'scientific'))).toBe(`${copy.rangeShareText('G3 ~ A4')} ${PLAY_STORE_URL}`);
    expect(rangeShareText(input({}, 'ko', 'scientific'))).not.toContain('(');
    expect(rangeShareText(input({}, 'ko', 'korean'))).toBe(`${copy.rangeShareText('1옥 솔 ~ 2옥 라 (G3–A4)')} ${PLAY_STORE_URL}`);
  });

  it('uses the scientific names only in another language', () => {
    expect(rangeShareText(input({}, 'en', 'korean'))).toBe(`${shareCopy('en').rangeShareText('G3 ~ A4')} ${PLAY_STORE_URL}`);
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
  fillStyle: string;
  font: string;
}

interface FakeCanvas {
  canvas: HTMLCanvasElement;
  calls: Call[];
  blobTypes: unknown[];
}

function fakeCanvas(options: { nullBlob?: boolean; widthPerChar?: number } = {}): FakeCanvas {
  const calls: Call[] = [];
  const blobTypes: unknown[] = [];
  const state = { fillStyle: '', font: '', textAlign: '', textBaseline: '' };
  const record = (op: string) => (...args: unknown[]) => {
    calls.push({ op, args, fillStyle: state.fillStyle, font: state.font });
  };
  const context = {
    get fillStyle() {
      return state.fillStyle;
    },
    set fillStyle(value: string) {
      state.fillStyle = value;
    },
    get font() {
      return state.font;
    },
    set font(value: string) {
      state.font = value;
    },
    get textAlign() {
      return state.textAlign;
    },
    set textAlign(value: string) {
      state.textAlign = value;
    },
    get textBaseline() {
      return state.textBaseline;
    },
    set textBaseline(value: string) {
      state.textBaseline = value;
    },
    fillRect: record('fillRect'),
    fillText: record('fillText'),
    measureText: (text: string) => {
      const size = Number(/(\d+)px/.exec(state.font)?.[1] ?? 0);
      return { width: text.length * size * (options.widthPerChar ?? 0.5) };
    }
  };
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

const BLUE = '#5b84f0';
const AMBER = '#f0b13e';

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

  it('draws the lines of the layout top to bottom and the comfortable keys in blue, the strain key in amber', async () => {
    const fake = fakeCanvas();
    const card = input({ strainHigh: 72 }, 'ko', 'korean');
    const layout = rangeCardLayout(card);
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
    const texts = fake.calls.filter((call) => call.op === 'fillText');
    const wanted = [layout.lines.appName, layout.lines.title, layout.lines.comfortLabel, layout.lines.range, layout.lines.scientific, layout.lines.strain, layout.lines.date, layout.lines.footer];
    expect(texts.map((call) => call.args[0])).toEqual(wanted);
    const ys = texts.map((call) => call.args[2] as number);
    expect(ys).toEqual([...ys].sort((a, b) => a - b));
    expect(ys.every((y) => y > 0 && y < 1920)).toBe(true);

    const sizeOf = (text: string) => Number(/(\d+)px/.exec(texts.find((call) => call.args[0] === text)?.font ?? '')?.[1]);
    expect(sizeOf(layout.lines.comfortLabel)).toBeLessThan(sizeOf(layout.lines.range));
    expect(texts.find((call) => call.args[0] === layout.lines.comfortLabel)?.fillStyle).toBe('#bac3cf');

    const rects = fake.calls.filter((call) => call.op === 'fillRect');
    const background = rects[0];
    expect(background.args).toEqual([0, 0, 1080, 1920]);
    expect(background.fillStyle).toBe('#12161d');
    const drawnWith = (midi: number, color: string) => {
      const rect = rangeCardKeyRect(layout, midi);
      return rects.some((call) => call.fillStyle === color && call.args[0] === rect.x && call.args[1] === rect.y && call.args[2] === rect.width && call.args[3] === rect.height);
    };
    for (const midi of layout.comfortMidis) {
      expect(drawnWith(midi, BLUE)).toBe(true);
    }
    expect(drawnWith(layout.strainMidi as number, AMBER)).toBe(true);
    expect(drawnWith(layout.stripLow, BLUE)).toBe(false);
    expect(drawnWith(layout.stripHigh, BLUE)).toBe(false);
    expect(rects.filter((call) => call.fillStyle === AMBER)).toHaveLength(1);
  });

  it('leaves out the scientific line, the strain line and the amber key when there is none', async () => {
    const fake = fakeCanvas();
    const gate = fakeFonts();
    gate.resolve();
    await renderRangeCard(input(), { createCanvas: () => fake.canvas, fonts: gate.fonts });
    expect(fake.calls.filter((call) => call.op === 'fillText')).toHaveLength(6);
    expect(fake.calls.some((call) => call.op === 'fillRect' && call.fillStyle === AMBER)).toBe(false);
  });

  it('shrinks a line that is wider than 960 px', async () => {
    const fake = fakeCanvas({ widthPerChar: 1 });
    const gate = fakeFonts();
    gate.resolve();
    await renderRangeCard(input(), { createCanvas: () => fake.canvas, fonts: gate.fonts });
    for (const call of fake.calls.filter((entry) => entry.op === 'fillText')) {
      const size = Number(/(\d+)px/.exec(call.font)?.[1]);
      expect((call.args[0] as string).length * size).toBeLessThanOrEqual(960);
    }
  });

  it('uses the app font with a system fallback', async () => {
    const fake = fakeCanvas();
    const gate = fakeFonts();
    gate.resolve();
    await renderRangeCard(input(), { createCanvas: () => fake.canvas, fonts: gate.fonts });
    const fonts = fake.calls.filter((call) => call.op === 'fillText').map((call) => call.font);
    expect(fonts.every((font) => font.includes('"Pretendard Variable"') && font.endsWith('sans-serif'))).toBe(true);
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

describe('which keys are blue', () => {
  const cases: Array<[string, Partial<RangeTest>]> = [
    ['white keys at both ends (G3 to A4, strain C5)', { strainHigh: 72 }],
    ['black keys at both ends (A#3 to C#4)', { comfortLow: 58, comfortHigh: 61 }],
    ['a single key', { comfortLow: 60, comfortHigh: 60 }],
    ['a wide range that makes the strip taller', { comfortLow: 40, comfortHigh: 76, strainHigh: 79 }]
  ];

  it.each(cases)('fills exactly the comfortable keys blue: %s', async (_label, overrides) => {
    const fake = fakeCanvas();
    const card = input(overrides, 'ko', 'both');
    const layout = rangeCardLayout(card);
    const gate = fakeFonts();
    gate.resolve();
    await renderRangeCard(card, { createCanvas: () => fake.canvas, fonts: gate.fonts });
    const rects = fake.calls.filter((call) => call.op === 'fillRect');
    const blueKeys: number[] = [];
    for (let midi = layout.stripLow; midi <= layout.stripHigh; midi += 1) {
      const rect = rangeCardKeyRect(layout, midi);
      if (rects.some((call) => call.fillStyle === BLUE && call.args[0] === rect.x && call.args[1] === rect.y && call.args[2] === rect.width && call.args[3] === rect.height)) {
        blueKeys.push(midi);
      }
    }
    expect(blueKeys).toEqual(layout.comfortMidis);
    expect(blueKeys).not.toContain(card.test.comfortLow - 1);
    expect(blueKeys).not.toContain(card.test.comfortHigh + 1);
  });
});

describe('the key geometry', () => {
  it('puts every key of the strip inside the canvas, left to right in MIDI order', () => {
    for (const overrides of [{}, { comfortLow: 40, comfortHigh: 76 }, { comfortLow: 55, comfortHigh: 67, strainHigh: 79 }]) {
      const layout = rangeCardLayout(input(overrides));
      let previousLeft = -1;
      for (let midi = layout.stripLow; midi <= layout.stripHigh; midi += 1) {
        const rect = rangeCardKeyRect(layout, midi);
        expect(rect.x).toBeGreaterThanOrEqual(0);
        expect(rect.x + rect.width).toBeLessThanOrEqual(1080);
        expect(rect.y).toBeGreaterThan(0);
        expect(rect.y + rect.height).toBeLessThanOrEqual(1920);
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
