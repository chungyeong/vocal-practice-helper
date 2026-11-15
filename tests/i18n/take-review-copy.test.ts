import { describe, expect, it } from 'vitest';
import { APP_LOCALES, takeReviewCopy, type AppLocale } from '../../src/i18n/catalog';

// redesign-2026-11.md §6 R3-2 문구: six locales, past-tense steps, no score, grade or praise.
const HANGUL = /[ㄱ-ㅎㅏ-ㅣ가-힣]/;

function lines(locale: AppLocale): Record<string, string> {
  const copy = takeReviewCopy(locale);
  return {
    sheetLabel: copy.sheetLabel,
    fullScreenTitle: copy.fullScreenTitle,
    title: copy.title('Chorus', 3),
    titleWithoutNumber: copy.title('Chorus', null),
    headline: copy.headline(2),
    headlineOne: copy.headline(1),
    headlineCompared: copy.headlineCompared(5, 2),
    fewer: copy.compareLine(-3),
    more: copy.compareLine(2),
    same: copy.compareLine(0),
    noSpots: copy.noSpots,
    semitoneHigh: copy.spotWord('semitone', 'high'),
    semitoneLow: copy.spotWord('semitone', 'low'),
    otherHigh: copy.spotWord('other', 'high'),
    otherLow: copy.spotWord('other', 'low'),
    playFrom: copy.playFrom('0:07'),
    stopPlaying: copy.stopPlaying,
    longNotes: copy.longNotes(3, 2),
    droop: copy.droop('0:11'),
    singAgain: copy.singAgain,
    practiceSpot: copy.practiceSpot('0:07'),
    detailsToggle: copy.detailsToggle,
    estimateLine: copy.estimateLine,
    noReferenceLine: copy.noReferenceLine,
    graphLabel: copy.graphLabel,
    temporarySection: copy.temporarySection,
    backToSection: copy.backToSection
  };
}

describe('the take review copy', () => {
  it.each(APP_LOCALES)('has every line in %s, with the numbers and times it is given', (locale) => {
    const all = lines(locale);
    for (const [key, text] of Object.entries(all)) {
      expect(text.length, key).toBeGreaterThan(0);
      if (key === 'titleWithoutNumber') {
        continue; // the name alone
      }
      expect(text, key).not.toMatch(/undefined|NaN|\[object/);
      expect(locale === 'ko' ? HANGUL.test(text) : !HANGUL.test(text), `${locale} ${key}: ${text}`).toBe(true);
    }
    expect(all.title).toContain('Chorus');
    expect(all.title).toContain('3');
    expect(all.titleWithoutNumber).toContain('Chorus');
    expect(all.titleWithoutNumber).not.toContain('3');
    expect(all.headline).toContain('2');
    expect(all.headlineCompared).toContain('5');
    expect(all.headlineCompared).toContain('→');
    expect(all.headlineCompared).toContain('2');
    expect(all.fewer).toContain('3');
    expect(all.more).toContain('2');
    expect(all.longNotes).toContain('3');
    expect(all.longNotes).toContain('2');
    expect(all.droop).toContain('0:11');
    expect(all.playFrom).toContain('0:07');
    expect(all.practiceSpot).toContain('0:07');
  });

  it.each(APP_LOCALES.filter((locale) => locale !== 'en'))('is not the English text in %s', (locale) => {
    const english = lines('en');
    for (const [key, text] of Object.entries(lines(locale))) {
      if (key === 'titleWithoutNumber') {
        continue; // the name alone
      }
      expect(text, `${locale} ${key}`).not.toBe(english[key]);
    }
  });

  it.each(APP_LOCALES)('tells the three comparisons apart and the four step words apart in %s', (locale) => {
    const all = lines(locale);
    expect(new Set([all.fewer, all.more, all.same]).size).toBe(3);
    expect(new Set([all.semitoneHigh, all.semitoneLow, all.otherHigh]).size).toBe(3);
    // "Another note" is the same wording either way: the target note in front of the row says which way.
    expect(all.otherLow).toBe(all.otherHigh);
  });

  it('words the Korean lines as the SDD gives them', () => {
    const copy = takeReviewCopy('ko');
    expect(copy.headline(2)).toBe('벗어난 곳 2곳');
    expect(copy.headlineCompared(5, 2)).toBe('벗어난 곳 5 → 2곳');
    expect(copy.compareLine(-3)).toBe('지난번보다 3곳 줄었어요');
    expect(copy.compareLine(3)).toBe('지난번보다 3곳 늘었어요');
    expect(copy.compareLine(0)).toBe('지난번과 같아요');
    expect(copy.noSpots).toBe('반음 넘게 벗어난 곳은 없었어요');
    expect(copy.spotWord('semitone', 'low')).toBe('반음쯤 낮았어요');
    expect(copy.spotWord('semitone', 'high')).toBe('반음쯤 높았어요');
    expect(copy.spotWord('other', 'low')).toBe('다른 음이었어요');
    expect(copy.longNotes(3, 2)).toBe('긴 음 3개 중 2개 안정적이었어요');
    expect(copy.droop('0:11')).toBe('0:11 끝에서 처졌어요');
    expect(copy.singAgain).toBe('다시 부르기');
    expect(copy.practiceSpot('0:07')).toBe('0:07 부분만 연습');
    expect(copy.title('후렴', 2)).toBe('후렴 · 2번째로 부른 것');
    expect(copy.noReferenceLine).toBe('기준선이 없는 곡이라 음 높이는 비교하지 않았어요');
    expect(copy.estimateLine).toBe('기준선은 자동 분석 추정이에요');
    expect(copy.temporarySection).toBe('임시 구간');
    expect(copy.backToSection).toBe('원래 구간으로');
  });

  it.each(APP_LOCALES)('has no score, grade, praise or percentage in %s', (locale) => {
    const text = Object.values(lines(locale)).join(' ');
    expect(text).not.toMatch(/%|점수|등급|잘했|훌륭|score|grade|great|good job|excellent|perfect|スコア|点|等級|评分|分数|成績|calificaci|puntuaci|¡bien|genial/i);
  });

  it.each(APP_LOCALES)('writes the one-spot headline in the singular where the language has one (%s)', (locale) => {
    const copy = takeReviewCopy(locale);
    if (locale === 'en') {
      expect(copy.headline(1)).toBe('1 spot off pitch');
      expect(copy.headline(2)).toBe('2 spots off pitch');
    }
    if (locale === 'es') {
      expect(copy.headline(1)).toBe('1 punto desviado');
      expect(copy.headline(3)).toBe('3 puntos desviados');
    }
  });
});
