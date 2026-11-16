import { describe, expect, it } from 'vitest';
import { APP_LOCALES, guideCopy, mrSearchKeyWord, type AppLocale } from '../../src/i18n/catalog';

// redesign-2026-11.md §6 R3-5 문구: six locales, the Korean lines as the SDD gives them, no score, grade or praise.
const HANGUL = /[ㄱ-ㅎㅏ-ㅣ가-힣]/;

function lines(locale: AppLocale): Record<string, string> {
  const copy = guideCopy(locale);
  return {
    useAsGuide: copy.useAsGuide,
    useCurrentAsGuide: copy.useCurrentAsGuide,
    noNotes: copy.noNotes,
    replaceQuestion: copy.replaceQuestion,
    replaceYes: copy.replaceYes,
    replaceNo: copy.replaceNo,
    saved: copy.saved,
    saveFailed: copy.saveFailed,
    releaseRow: copy.releaseRow,
    releaseButton: copy.releaseButton,
    releaseQuestion: copy.releaseQuestion,
    releaseYes: copy.releaseYes,
    releaseNo: copy.releaseNo,
    keyChipDown: copy.keyChip(-2),
    keyChipUp: copy.keyChip(3)
  };
}

describe('the guide copy of a take', () => {
  it.each(APP_LOCALES)('has every line in %s, in its language, with what it is given', (locale) => {
    for (const [key, text] of Object.entries(lines(locale))) {
      expect(text.length, key).toBeGreaterThan(0);
      expect(text, key).not.toMatch(/undefined|NaN|\[object/);
      expect(locale === 'ko' ? HANGUL.test(text) : !HANGUL.test(text), `${locale} ${key}: ${text}`).toBe(true);
    }
    expect(lines(locale).keyChipDown).toContain('−2');
    expect(lines(locale).keyChipUp).toContain('+3');
  });

  it.each(APP_LOCALES.filter((locale) => locale !== 'en'))('is not the English text in %s', (locale) => {
    const english = lines('en');
    for (const [key, text] of Object.entries(lines(locale))) {
      expect(text, `${locale} ${key}`).not.toBe(english[key]);
    }
  });

  it.each(APP_LOCALES)('tells the saved, failed and none lines and the two questions apart in %s', (locale) => {
    const all = lines(locale);
    expect(new Set([all.saved, all.saveFailed, all.noNotes, all.useAsGuide]).size).toBe(4);
    expect(all.useCurrentAsGuide, locale).not.toBe(all.useAsGuide);
    expect(new Set([all.replaceQuestion, all.releaseQuestion]).size).toBe(2);
    expect(new Set([all.keyChipDown, all.keyChipUp]).size).toBe(2);
  });

  it.each(APP_LOCALES)('has no score, grade or praise in %s', (locale) => {
    const text = Object.values(lines(locale)).join(' ');
    expect(text).not.toMatch(/점수|등급|잘했|훌륭|score|grade|great|good job|excellent|perfect|スコア|点|等級|评分|分数|成績|calificaci|puntuaci|¡bien|genial/i);
  });

  it('words the Korean lines as the SDD gives them', () => {
    const copy = guideCopy('ko');
    expect(copy.useAsGuide).toBe('이 테이크를 기준으로');
    expect(copy.useCurrentAsGuide).toBe('이번 테이크를 기준으로');
    expect(copy.noNotes).toBe('기준으로 쓸 만큼 길게 머문 음이 없었어요');
    expect(copy.replaceQuestion).toBe('이 구간의 기준을 이 테이크로 바꿀까요?');
    expect(copy.saved).toBe('이 구간의 기준으로 저장했어요');
    expect(copy.saveFailed).toBe('기준을 저장하지 못했어요');
    expect(copy.releaseRow).toBe('기준: 내 테이크');
    expect(copy.releaseButton).toBe('해제');
    expect(copy.keyChip(-2)).toBe('권장 키 −2 → 내 파일로 연습');
    expect(copy.keyChip(3)).toBe('권장 키 +3 → 내 파일로 연습');
  });

  it('words the Japanese question and its two buttons short enough for the wider CJK fonts of Linux at 320 px', () => {
    const copy = guideCopy('ja');
    expect(copy.replaceQuestion).toBe('この区間の基準をこのテイクにしますか？');
    expect(copy.replaceYes).toBe('置換する');
    expect(copy.replaceNo).toBe('やめる');
    expect(copy.releaseQuestion).toBe('この区間のテイクの基準を解除しますか？');
    expect(copy.releaseNo).toBe('やめる');
  });

  it('keeps the meaning in the other languages', () => {
    expect(guideCopy('en').keyChip(-2)).toBe('Suggested −2 → use my file');
    expect(guideCopy('ja').keyChip(-2)).toBe('おすすめ −2 → ファイルで練習');
    expect(guideCopy('zh-CN').keyChip(-2)).toBe('推荐调 −2 → 用我的文件练习');
    expect(guideCopy('zh-TW').keyChip(-2)).toBe('建議調 −2 → 用我的檔案練習');
    expect(guideCopy('es').keyChip(-2)).toBe('Sugerido −2 → usar mi archivo');
  });
});

describe('the key words of the MR search', () => {
  it('writes the sign in ASCII and the key as 키, the same in every language, and nothing for the original key', () => {
    expect(mrSearchKeyWord(-2)).toBe('-2키');
    expect(mrSearchKeyWord(3)).toBe('+3키');
    expect(mrSearchKeyWord(-12)).toBe('-12키');
    expect(mrSearchKeyWord(0)).toBe('');
  });
});
