import {
  codePointLength,
  commitRangeEdge,
  dragRangeEdge,
  findMatchingSection,
  MAX_SAVED_SECTIONS,
  MAX_SECTION_MEMO_LENGTH,
  MAX_SECTION_NAME_LENGTH,
  nextSectionNumber,
  normalizeSavedSections,
  pickNearerHandle,
  tapRangeEdge,
  truncateCodePoints,
  type SavedSection
} from '../../src/domain/sections';
import type { Segment } from '../../src/domain/models';

function section(overrides: Partial<SavedSection> = {}): SavedSection {
  return { id: 'section-1', name: '후렴', startSec: 40, endSec: 50, memo: '', ...overrides };
}

function range(startSec: number, endSec: number, sourceDurationSec = 180): Segment {
  return { startSec, endSec, sourceDurationSec };
}

// Redesign 2026-11 §5-5 "R1-3 구현 기준": saved sections, current range edits by A/B tap and handle drag.
describe('saved section limits', () => {
  it('allows 20 sections per song, names of 30 and memos of 60 code points', () => {
    expect(MAX_SAVED_SECTIONS).toBe(20);
    expect(MAX_SECTION_NAME_LENGTH).toBe(30);
    expect(MAX_SECTION_MEMO_LENGTH).toBe(60);
  });
});

describe('code point length', () => {
  it('counts an emoji as one character although it takes two UTF-16 units', () => {
    expect('😀'.length).toBe(2);
    expect(codePointLength('😀')).toBe(1);
    expect(codePointLength('후렴 😀😀')).toBe(5);
  });

  it('counts a combining mark as its own code point', () => {
    expect(codePointLength('é')).toBe(2);
    expect(codePointLength('')).toBe(0);
  });

  it('cuts by code points without splitting a surrogate pair', () => {
    expect(truncateCodePoints('😀😀😀', 2)).toBe('😀😀');
    expect(truncateCodePoints('abc', 5)).toBe('abc');
    expect(truncateCodePoints('éx', 1)).toBe('e');
  });
});

describe('normalizeSavedSections', () => {
  it('keeps valid sections in order with exactly their five fields', () => {
    const raw = [
      { ...section({ id: 'a', name: '후렴' }), extra: true },
      section({ id: 'b', name: '1절', startSec: 0, endSec: 0.5, memo: '−2키로' })
    ];

    expect(normalizeSavedSections(raw, 180)).toEqual([
      section({ id: 'a', name: '후렴' }),
      section({ id: 'b', name: '1절', startSec: 0, endSec: 0.5, memo: '−2키로' })
    ]);
  });

  it('reads anything but an array as no sections', () => {
    expect(normalizeSavedSections(undefined, 180)).toEqual([]);
    expect(normalizeSavedSections({ id: 'a' }, 180)).toEqual([]);
    expect(normalizeSavedSections('sections', 180)).toEqual([]);
  });

  it('drops malformed entries', () => {
    const raw = [
      null,
      'section',
      { ...section({ id: 'no-memo' }), memo: undefined },
      { ...section({ id: '' }) },
      { ...section({ id: 'nan-start' }), startSec: Number.NaN },
      { ...section({ id: 'string-end' }), endSec: '50' },
      { ...section({ id: 'numeric-name' }), name: 5 },
      section({ id: 'kept' })
    ];

    expect(normalizeSavedSections(raw, 180).map((entry) => entry.id)).toEqual(['kept']);
  });

  it('drops a later entry whose id an earlier entry already uses', () => {
    const raw = [section({ id: 'same', name: '먼저' }), section({ id: 'other' }), section({ id: 'same', name: '나중' })];

    expect(normalizeSavedSections(raw, 180)).toEqual([section({ id: 'same', name: '먼저' }), section({ id: 'other' })]);
  });

  it('clamps an end past the source to the source duration and keeps the section when still valid', () => {
    expect(normalizeSavedSections([section({ startSec: 9, endSec: 12 })], 10.03)).toEqual([section({ startSec: 9, endSec: 10.03 })]);
  });

  it('drops a section that is shorter than 0.5 s after the end is clamped', () => {
    expect(normalizeSavedSections([section({ startSec: 9.6, endSec: 12 })], 10.03)).toEqual([]);
  });

  it('drops sections that break the range rules, compared at millisecond precision', () => {
    const raw = [
      section({ id: 'negative-start', startSec: -0.1, endSec: 5 }),
      section({ id: 'short', startSec: 1, endSec: 1.499 }),
      section({ id: 'reversed', startSec: 5, endSec: 4 }),
      section({ id: 'half-second-binary', startSec: 0.2, endSec: 0.7 })
    ];

    expect(normalizeSavedSections(raw, 180).map((entry) => entry.id)).toEqual(['half-second-binary']);
  });

  it('keeps only the first 20 valid sections', () => {
    const raw = [
      section({ id: 'broken', startSec: 5, endSec: 5 }),
      ...Array.from({ length: 21 }, (_, index) => section({ id: `s${index + 1}` }))
    ];

    const normalized = normalizeSavedSections(raw, 180);

    expect(normalized).toHaveLength(20);
    expect(normalized[0].id).toBe('s1');
    expect(normalized[19].id).toBe('s20');
  });

  it('keeps 20 sections as they are', () => {
    const raw = Array.from({ length: 20 }, (_, index) => section({ id: `s${index + 1}` }));

    expect(normalizeSavedSections(raw, 180)).toEqual(raw);
  });

  it('trims names and memos and cuts them by code points', () => {
    const longName = '😀'.repeat(31);
    const longMemo = 'é'.repeat(31);

    const [normalized] = normalizeSavedSections([section({ name: `  ${longName}  `, memo: ` ${longMemo} ` })], 180);

    expect(normalized.name).toBe('😀'.repeat(30));
    expect(codePointLength(normalized.name)).toBe(30);
    expect(normalized.memo).toBe('é'.repeat(30));
    expect(codePointLength(normalized.memo)).toBe(60);
  });

  it('keeps a name of exactly 30 emoji, which is 60 UTF-16 units', () => {
    const name = '😀'.repeat(30);

    expect(normalizeSavedSections([section({ name })], 180)[0].name).toBe(name);
  });

  it('drops a section whose name is empty after trimming, and keeps an empty memo', () => {
    const raw = [section({ id: 'blank', name: '   ' }), section({ id: 'no-memo', name: ' 고음 ', memo: '' })];

    expect(normalizeSavedSections(raw, 180)).toEqual([section({ id: 'no-memo', name: '고음', memo: '' })]);
  });
});

describe('findMatchingSection', () => {
  it('finds the section whose start and end equal the current range at millisecond precision', () => {
    const sections = [section({ id: 'a', startSec: 1, endSec: 2 }), section({ id: 'b', startSec: 40.1, endSec: 49.9 })];

    expect(findMatchingSection(sections, range(40.1000004, 49.8999996), 180)?.id).toBe('b');
  });

  it('finds nothing when the range differs by a millisecond', () => {
    const sections = [section({ startSec: 40.1, endSec: 49.9 })];

    expect(findMatchingSection(sections, range(40.1, 49.901), 180)).toBeNull();
    expect(findMatchingSection([], range(40.1, 49.9), 180)).toBeNull();
  });

  it('compares no stored range as 0 to the source duration', () => {
    const sections = [section({ id: 'part', startSec: 0, endSec: 10 }), section({ id: 'whole', startSec: 0, endSec: 180 })];

    expect(findMatchingSection(sections, null, 180)?.id).toBe('whole');
    expect(findMatchingSection([section({ startSec: 0, endSec: 10 })], null, 180)).toBeNull();
  });

  it('picks the earlier of two identical sections', () => {
    const sections = [section({ id: 'first' }), section({ id: 'second' })];

    expect(findMatchingSection(sections, range(40, 50), 180)?.id).toBe('first');
  });
});

describe('nextSectionNumber', () => {
  const nameFor = (n: number): string => `구간 ${n}`;

  it('starts at 1 for a song without sections', () => {
    expect(nextSectionNumber([], nameFor)).toBe(1);
  });

  it('uses the smallest number not yet used in the default name pattern', () => {
    const sections = [section({ id: 'a', name: '구간 1' }), section({ id: 'b', name: '구간 3' }), section({ id: 'c', name: '후렴' })];

    expect(nextSectionNumber(sections, nameFor)).toBe(2);
  });

  it('skips past consecutive used numbers and ignores names of another pattern', () => {
    const sections = [section({ id: 'a', name: '구간 2' }), section({ id: 'b', name: '구간 1' }), section({ id: 'c', name: 'Section 3' })];

    expect(nextSectionNumber(sections, nameFor)).toBe(3);
  });
});

describe('tapRangeEdge', () => {
  describe('A (start)', () => {
    it('sets the start to the tapped time rounded to 0.1 s when at least 0.5 s remains to the end', () => {
      expect(tapRangeEdge(range(40, 50), 'start', 44.04)).toEqual({ ok: true, segment: range(44, 50) });
      expect(tapRangeEdge(range(40, 50), 'start', 49.5)).toEqual({ ok: true, segment: range(49.5, 50) });
    });

    it('moves the end to the song end when less than 0.5 s remains to the end but enough to the song end', () => {
      expect(tapRangeEdge(range(40, 50), 'start', 49.6)).toEqual({ ok: true, segment: range(49.6, 180) });
      expect(tapRangeEdge(range(40, 50), 'start', 120)).toEqual({ ok: true, segment: range(120, 180) });
    });

    it('refuses when less than 0.5 s remains to the song end', () => {
      expect(tapRangeEdge(range(40, 180), 'start', 179.6)).toEqual({ ok: false, reason: 'too-short' });
      expect(tapRangeEdge(range(40, 180), 'start', 179.5)).toEqual({ ok: true, segment: range(179.5, 180) });
    });

    it('works against an end that is not a whole tenth', () => {
      // End and song end 10.03: a tap at 9.55 rounds to 9.6, 0.43 s from the end.
      expect(tapRangeEdge(range(2, 10.03, 10.03), 'start', 9.55)).toEqual({ ok: false, reason: 'too-short' });
      expect(tapRangeEdge(range(2, 10.03, 10.03), 'start', 9.54)).toEqual({ ok: true, segment: range(9.5, 10.03, 10.03) });
    });

    it('stores no range when the result is the whole song', () => {
      expect(tapRangeEdge(range(5, 180), 'start', 0.04)).toEqual({ ok: true, segment: null });
    });
  });

  describe('B (end)', () => {
    it('sets the end to the tapped time rounded to 0.1 s when at least 0.5 s after the start', () => {
      expect(tapRangeEdge(range(40, 50), 'end', 45.06)).toEqual({ ok: true, segment: range(40, 45.1) });
      expect(tapRangeEdge(range(40, 50), 'end', 120)).toEqual({ ok: true, segment: range(40, 120) });
      expect(tapRangeEdge(range(40, 50), 'end', 40.5)).toEqual({ ok: true, segment: range(40, 40.5) });
    });

    it('refuses an end less than 0.5 s after the start', () => {
      expect(tapRangeEdge(range(40, 50), 'end', 40.4)).toEqual({ ok: false, reason: 'too-short' });
      expect(tapRangeEdge(range(40, 50), 'end', 39)).toEqual({ ok: false, reason: 'too-short' });
    });

    it('caps the end at a song end that is not a whole tenth', () => {
      expect(tapRangeEdge(range(2, 5, 10.03), 'end', 10.03)).toEqual({ ok: true, segment: range(2, 10, 10.03) });
      expect(tapRangeEdge(range(2, 5, 10.07), 'end', 10.06)).toEqual({ ok: true, segment: range(2, 10.07, 10.07) });
      expect(tapRangeEdge(range(0, 5, 10.07), 'end', 10.06)).toEqual({ ok: true, segment: null });
    });

    it('refuses when capping at the song end would leave less than 0.5 s', () => {
      // t = 10.1 is 0.52 s after the start, but the song ends at 10.07, 0.49 s after it.
      expect(tapRangeEdge(range(9.58, 10.07, 10.07), 'end', 10.06)).toEqual({ ok: false, reason: 'too-short' });
    });

    it('stores no range when the result is the whole song', () => {
      expect(tapRangeEdge(range(0, 50), 'end', 180)).toEqual({ ok: true, segment: null });
      expect(tapRangeEdge(range(0, 50, 10.0004), 'end', 10)).toEqual({ ok: true, segment: null });
    });
  });

  it('rounds .x5 positions up by rounding whole milliseconds, not the binary fraction', () => {
    // 1.15 * 10 and 4.35 * 10 fall just below .5 in binary; the rule rounds them up.
    expect(tapRangeEdge(range(0, 50), 'end', 1.15)).toEqual({ ok: true, segment: range(0, 1.2) });
    expect(tapRangeEdge(range(0, 50), 'end', 4.35)).toEqual({ ok: true, segment: range(0, 4.4) });
    expect(tapRangeEdge(range(0, 50), 'start', 2.25)).toEqual({ ok: true, segment: range(2.3, 50) });
    expect(tapRangeEdge(range(0, 50), 'start', 2.249)).toEqual({ ok: true, segment: range(2.2, 50) });
  });
});

describe('dragRangeEdge', () => {
  it('follows the pointer without rounding inside the limits', () => {
    expect(dragRangeEdge(range(40, 50), 'start', 43.217)).toEqual(range(43.217, 50));
    expect(dragRangeEdge(range(40, 50), 'end', 47.333)).toEqual(range(40, 47.333));
  });

  it('keeps the start between 0 and 0.5 s before the end', () => {
    expect(dragRangeEdge(range(40, 50), 'start', -3)).toEqual(range(0, 50));
    expect(dragRangeEdge(range(40, 50), 'start', 49.8)).toEqual(range(49.5, 50));
  });

  it('keeps the end between 0.5 s after the start and the song end', () => {
    expect(dragRangeEdge(range(40, 50), 'end', 39)).toEqual(range(40, 40.5));
    expect(dragRangeEdge(range(40, 50, 180.0304), 'end', 200)).toEqual(range(40, 180.0304, 180.0304));
  });
});

describe('commitRangeEdge', () => {
  it('rounds the released position to 0.1 s', () => {
    expect(commitRangeEdge(range(40, 50), 'start', 43.26)).toEqual(range(43.3, 50));
    expect(commitRangeEdge(range(40, 50), 'end', 1.15 + 45)).toEqual(range(40, 46.2));
    expect(commitRangeEdge(range(0, 50), 'end', 1.15)).toEqual(range(0, 1.2));
  });

  it('uses the limit when the rounded value passes it', () => {
    // End 10.03: the start may go up to 9.53; 9.6 passes it.
    expect(commitRangeEdge(range(2, 10.03, 12), 'start', 9.58)).toEqual(range(9.53, 10.03, 12));
    // Start 9.55: the end may not go below 10.05; 10.0 passes it.
    expect(commitRangeEdge(range(9.55, 11, 12), 'end', 10.04)).toEqual(range(9.55, 10.05, 12));
    expect(commitRangeEdge(range(40, 50), 'start', -0.3)).toEqual(range(0, 50));
  });

  it('uses the exact song end when the rounded end passes it', () => {
    expect(commitRangeEdge(range(2, 5, 10.03), 'end', 10.06)).toEqual(range(2, 10.03, 10.03));
    expect(commitRangeEdge(range(0, 5, 10.03), 'end', 10.06)).toBeNull();
    expect(commitRangeEdge(range(2, 5, 10.03), 'end', 10.04)).toEqual(range(2, 10, 10.03));
  });

  it('stores no range when the committed range is the whole song', () => {
    expect(commitRangeEdge(range(0.4, 180), 'start', 0.02)).toBeNull();
    expect(commitRangeEdge(range(0, 170), 'end', 181)).toBeNull();
    // A song end within a millisecond of the rounded value is the whole song at the range rules' precision.
    expect(commitRangeEdge(range(0, 5, 10.0004), 'end', 10)).toBeNull();
  });
});

describe('pickNearerHandle', () => {
  it('picks the handle nearer to the press', () => {
    expect(pickNearerHandle(range(40, 41), 40.3)).toBe('start');
    expect(pickNearerHandle(range(40, 41), 40.7)).toBe('end');
    expect(pickNearerHandle(range(40, 41), 39)).toBe('start');
    expect(pickNearerHandle(range(40, 41), 45)).toBe('end');
  });

  it('picks the start on a tie, also where the binary distances differ slightly', () => {
    expect(pickNearerHandle(range(40, 41), 40.5)).toBe('start');
    // |1.4 - 1.1| and |1.4 - 1.7| are both 0.3 but differ in binary.
    expect(pickNearerHandle(range(1.1, 1.7), 1.4)).toBe('start');
    expect(pickNearerHandle(range(0.1, 0.7), 0.4)).toBe('start');
  });
});
