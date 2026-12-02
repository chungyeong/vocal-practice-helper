import { describe, expect, it } from 'vitest';
import { APP_LOCALES, rangeSongCopy, rangeTestCopy, shareCopy, type AppLocale } from '../../src/i18n/catalog';

// redesign-2026-11.md §6 "공유 개정" (공통 S1, 음역 카드): the share words in six languages.
const HANGUL = /[ㄱ-ㅎㅏ-ㅣ가-힣]/;
const RANGE = '1옥 솔 ~ 2옥 라 (G3–A4)';
const FIELDS = ['shareAction', 'preparing', 'failed', 'savedImage', 'savedVideo', 'rangeCardTitle', 'rangeComfortLabel', 'rangeStrainLabel', 'playLine'] as const;
const NON_KOREAN = APP_LOCALES.filter((locale) => locale !== 'ko');

// The two button names must fit one line on a 320 px button (the layout e2e checks the pixels); wide CJK glyphs count double.
function visualWidth(text: string): number {
  return [...text].reduce((sum, char) => sum + (/[぀-ヿ㐀-鿿]/.test(char) ? 2 : 1), 0);
}

describe('the share copy', () => {
  it('words the Korean lines as the SDD says', () => {
    const copy = shareCopy('ko');
    expect(copy.shareAction).toBe('공유');
    expect(copy.preparing).toBe('준비 중…');
    expect(copy.failed).toBe('공유하지 못했어요. 다시 해 보세요.');
    expect(copy.savedImage).toBe('이미지를 저장했어요');
    expect(copy.savedVideo).toBe('영상을 저장했어요');
    expect(copy.rangeCardTitle).toBe('내 음역');
    expect(copy.rangeComfortLabel).toBe('편한 음역');
    expect(copy.rangeStrainLabel).toBe('힘주면 나는 음');
    expect(copy.playLine).toBe('Google Play에서 Vocal Drill');
    expect(copy.rangeShareText(RANGE)).toBe('내 편한 음역: 1옥 솔 ~ 2옥 라 (G3–A4) · Vocal Drill로 찾았어요');
  });

  it('has every field non-empty in every language', () => {
    for (const locale of APP_LOCALES) {
      const copy = shareCopy(locale);
      for (const field of FIELDS) {
        expect(copy[field].trim(), `${locale} ${field}`).not.toBe('');
      }
      expect(copy.rangeShareText(RANGE).trim(), `${locale} rangeShareText`).not.toBe('');
    }
  });

  it('leaves no Korean outside ko', () => {
    for (const locale of NON_KOREAN) {
      const copy = shareCopy(locale);
      for (const field of FIELDS) {
        expect(copy[field], `${locale} ${field}`).not.toMatch(HANGUL);
      }
      expect(copy.rangeShareText('G3–A4'), `${locale} rangeShareText`).not.toMatch(HANGUL);
    }
  });

  it('keeps Vocal Drill and Google Play untranslated', () => {
    for (const locale of APP_LOCALES) {
      const copy = shareCopy(locale);
      expect(copy.playLine, locale).toContain('Vocal Drill');
      expect(copy.playLine, locale).toContain('Google Play');
      expect(copy.rangeShareText(RANGE), locale).toContain('Vocal Drill');
    }
  });

  it('puts the range into the text verbatim, exactly once, with no link', () => {
    for (const locale of APP_LOCALES) {
      const text = shareCopy(locale).rangeShareText(RANGE);
      expect(text.split(RANGE).length - 1, locale).toBe(1);
      expect(text, locale).not.toContain('http');
    }
  });

  it('puts no particle right after the range in any language', () => {
    for (const locale of APP_LOCALES) {
      const text = shareCopy(locale).rangeShareText(RANGE);
      expect(text.slice(text.indexOf(RANGE) + RANGE.length).startsWith(' · '), locale).toBe(true);
    }
  });

  it('keeps the share and preparing labels short enough for one line at 320 px', () => {
    for (const locale of APP_LOCALES) {
      const copy = shareCopy(locale);
      expect(visualWidth(copy.shareAction), `${locale} shareAction`).toBeLessThanOrEqual(12);
      expect(visualWidth(copy.preparing), `${locale} preparing`).toBeLessThanOrEqual(14);
    }
  });

  it('reuses the range test screen words for the strained top so the card matches the screen', () => {
    for (const locale of APP_LOCALES) {
      expect(shareCopy(locale).rangeStrainLabel, locale).toBe(rangeTestCopy(locale).strainLabel);
    }
  });

  it('tells the languages apart where the words differ', () => {
    const english = shareCopy('en');
    for (const locale of NON_KOREAN.filter((value) => value !== 'en') as AppLocale[]) {
      const copy = shareCopy(locale);
      expect(copy.shareAction, locale).not.toBe(english.shareAction);
      expect(copy.failed, locale).not.toBe(english.failed);
      expect(copy.rangeCardTitle, locale).not.toBe(english.rangeCardTitle);
    }
  });
});

describe('the song comparison words of the range card (redesign 12-9)', () => {
  it('words the Korean lines as the SDD says', () => {
    const copy = rangeSongCopy('ko');
    expect(copy?.quotedTitle('너를 위해')).toBe("'너를 위해'");
    expect(copy?.reachLine).toBe('최고음까지 닿아요');
    expect(copy?.shareLead('너를 위해')).toBe("'너를 위해' 최고음까지 닿아요!");
    expect(copy?.nextLabel).toBe('다음 도전');
    expect(copy?.nextKey(2)).toBe('+2키');
    expect(copy?.nextKey(1)).toBe('+1키');
    expect(copy?.highestLine).toBe('기준곡 중 가장 높은 곡까지');
  });

  it('has the words in Korean only, because the benchmark songs are Korean songs', () => {
    for (const locale of NON_KOREAN) {
      expect(rangeSongCopy(locale), locale).toBeNull();
    }
  });
});
