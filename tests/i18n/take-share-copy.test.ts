import { describe, expect, it } from 'vitest';
import { APP_LOCALES, settingsDataCopy, takeShareCopy, type AppLocale } from '../../src/i18n/catalog';

// redesign-2026-11.md §6 "공유 개정" (테이크 영상, S2 문구): the take video words in six languages.
const HANGUL = /[ㄱ-ㅎㅏ-ㅣ가-힣]/;
const STRING_FIELDS = ['cancel', 'firstMinuteOnly', 'endCardIntro', 'endCardGetIt', 'freeSingingTitle', 'takeShareText'] as const;
const NON_KOREAN = APP_LOCALES.filter((locale) => locale !== 'ko');

// The progress text and the cancel button share one 320 px row; the first-minute line has its own row (the layout e2e checks the pixels).
// CJK and Hangul glyphs are wide, so they count double.
function visualWidth(text: string): number {
  return [...text].reduce((sum, char) => sum + (/[ᄀ-ᇿ぀-ヿ㐀-鿿가-힣]/.test(char) ? 2 : 1), 0);
}

function occurrences(text: string, part: string): number {
  return text.split(part).length - 1;
}

describe('the take share copy', () => {
  it('words the Korean lines as the SDD says', () => {
    const copy = takeShareCopy('ko');
    expect(copy.making(37)).toBe('영상 만드는 중 37%');
    expect(copy.cancel).toBe('취소');
    expect(copy.firstMinuteOnly).toBe('처음 60초만 공유해요');
    expect(copy.endCardIntro).toBe('내 음정을 보면서 노래 연습');
    expect(copy.endCardGetIt).toBe('Google Play에서 받기');
    expect(copy.freeSingingTitle).toBe('그냥 불러 보기');
    expect(copy.takeShareText).toBe('Vocal Drill로 연습했어요');
  });

  it('has every field non-empty in every language', () => {
    for (const locale of APP_LOCALES) {
      const copy = takeShareCopy(locale);
      for (const field of STRING_FIELDS) {
        expect(copy[field].trim(), `${locale} ${field}`).not.toBe('');
      }
      expect(copy.making(0).trim(), `${locale} making`).not.toBe('');
    }
  });

  it('leaves no Korean outside ko', () => {
    for (const locale of NON_KOREAN) {
      const copy = takeShareCopy(locale);
      for (const field of STRING_FIELDS) {
        expect(copy[field], `${locale} ${field}`).not.toMatch(HANGUL);
      }
      expect(copy.making(37), `${locale} making`).not.toMatch(HANGUL);
    }
  });

  it('keeps Vocal Drill in the share text, with no link', () => {
    for (const locale of APP_LOCALES) {
      const { takeShareText } = takeShareCopy(locale);
      expect(takeShareText, locale).toContain('Vocal Drill');
      expect(takeShareText, locale).not.toContain('http');
    }
  });

  it('keeps Google Play untranslated on the end card', () => {
    for (const locale of APP_LOCALES) {
      expect(takeShareCopy(locale).endCardGetIt, locale).toContain('Google Play');
    }
  });

  it('puts the percent into the progress text exactly once', () => {
    for (const locale of APP_LOCALES) {
      const text = takeShareCopy(locale).making(37);
      expect(occurrences(text, '37'), `${locale} ${text}`).toBe(1);
      expect(text, locale).toContain('37%');
    }
  });

  it('uses the existing free-singing name as the free-singing title', () => {
    for (const locale of APP_LOCALES) {
      expect(takeShareCopy(locale).freeSingingTitle, locale).toBe(settingsDataCopy(locale).recordingFreeSingName);
    }
  });

  it('reuses the existing cancel word', () => {
    for (const locale of APP_LOCALES) {
      expect(takeShareCopy(locale).cancel, locale).toBe(settingsDataCopy(locale).cancelAction);
    }
  });

  it('fits the progress text and the cancel button on one 320 px row, and the first-minute line on its own', () => {
    for (const locale of APP_LOCALES as readonly AppLocale[]) {
      const copy = takeShareCopy(locale);
      expect(visualWidth(copy.making(100)) + visualWidth(copy.cancel), `${locale} making + cancel`).toBeLessThanOrEqual(28);
      expect(visualWidth(copy.firstMinuteOnly), `${locale} firstMinuteOnly`).toBeLessThanOrEqual(32);
    }
  });
});
