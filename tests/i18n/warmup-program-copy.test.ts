import { describe, expect, it } from 'vitest';
import { APP_LOCALES, warmupProgramCopy, type AppLocale } from '../../src/i18n/catalog';

// redesign-2026-11.md §6 "R4 구현 기준": the copy of the warm-up program in six languages, with no score, grade or praise.
const HANGUL = /[ㄱ-ㅎㅏ-ㅣ가-힣]/;
const STEPS = ['breathing', 'lip-trill', 'humming', 'siren', 'five-tone', 'cooldown'] as const;

function lines(locale: AppLocale): string[] {
  const copy = warmupProgramCopy(locale);
  const { steps, remaining, breathCount, keyLine, nextLine, rangeLine, highestLine, capChange, ...plain } = copy;
  return [
    ...Object.values(plain),
    ...STEPS.flatMap((id) => [steps[id].name, steps[id].title, steps[id].hint]),
    remaining('6:10'), breathCount(2, 5), keyLine(3, 6, 'up'), keyLine(3, 6, 'down'), keyLine(6, 6, 'step-end'), nextLine('F♯3'), rangeLine('C3 ~ D4'), highestLine('E4'), capChange('F4', 'F♯4')
  ] as string[];
}

describe('the warm-up program copy', () => {
  it.each(APP_LOCALES)('has every line in %s, in its language', (locale) => {
    for (const text of lines(locale)) {
      expect(text.length).toBeGreaterThan(0);
      expect(text).not.toMatch(/undefined|NaN|\[object|\$\{/);
      expect(locale === 'ko' ? HANGUL.test(text) : !HANGUL.test(text), `${locale}: ${text}`).toBe(true);
    }
  });

  it.each(APP_LOCALES.filter((locale) => locale !== 'en'))('is not the English text in %s', (locale) => {
    const english = lines('en');
    lines(locale).forEach((text, index) => {
      expect(text, `${locale} ${index}`).not.toBe(english[index]);
    });
  });

  it.each(APP_LOCALES)('tells the three key lines and the two questions apart in %s', (locale) => {
    const copy = warmupProgramCopy(locale);
    expect(new Set([copy.keyLine(3, 6, 'up'), copy.keyLine(3, 6, 'down'), copy.keyLine(3, 6, 'step-end')]).size).toBe(3);
    expect(copy.quitYes).not.toBe(copy.quitNo);
    expect(copy.keyLine(3, 6, 'up')).toContain('3');
    expect(copy.keyLine(3, 6, 'up')).toContain('6');
  });

  it.each(APP_LOCALES)('has no score, grade or praise in %s', (locale) => {
    expect(lines(locale).join(' ')).not.toMatch(/점수|등급|잘했|훌륭|score|grade|great|good job|excellent|perfect|スコア|点|等級|评分|分数|成績|calificaci|puntuaci|¡bien|genial/i);
  });

  it('words the Korean lines as the SDD gives them', () => {
    const copy = warmupProgramCopy('ko');
    expect(copy.title).toBe('목 풀기 · 취미반 8분');
    expect(copy.remaining('6:10')).toBe('남은 시간 6:10');
    expect(STEPS.map((id) => copy.steps[id].name)).toEqual(['호흡', '립트릴', '허밍', '사이렌', '5음', '마무리']);
    expect(copy.steps.breathing.hint).toBe('4초 들이쉬고, 8초 ‘스—’ 하고 내쉬어요');
    expect(copy.steps['lip-trill'].hint).toBe('입술을 “부르르” 떨면서 솔-파-미-레-도. 소리는 작게.');
    expect(copy.steps.humming.hint).toBe('입을 다물고 “음—”으로.');
    expect(copy.steps.siren.hint).toBe('“우—”로 미끄러지듯 올라갔다 내려와요.');
    expect(copy.steps['five-tone'].hint).toBe('“아”로 또박또박.');
    expect(copy.steps.cooldown.hint).toBe('편하게 내려오며 마무리해요.');
    expect(copy.keyLine(3, 6, 'up')).toBe('3 / 6번째 키 · 끝나면 반음 올라가요');
    expect(copy.keyLine(8, 11, 'down')).toBe('8 / 11번째 키 · 끝나면 반음 내려가요');
    expect(copy.nextLine('1옥 솔#')).toBe('다음: 1옥 솔#');
    expect(copy.stopHint).toBe('힘들면 “여기서 멈추기” — 그 음을 내 상한으로 기억해요.');
    expect(copy.skip).toBe('건너뛰기');
    expect(copy.stopHere).toBe('여기서 멈추기');
    expect(copy.resume).toBe('이어서 하기');
    expect(copy.skippedStep).toBe('이 단계는 지금 음역에 맞지 않아 건너뛰었어요');
    expect(copy.rangeNone).toBe('음역을 찾으면 내 목소리에 맞춰 드려요');
    expect(copy.findRange).toBe('음역 찾기');
    expect(copy.quitQuestion).toBe('목 풀기를 그만할까요?');
    expect(copy.finishedTitle).toBe('오늘 목 풀기를 마쳤어요');
    expect(copy.highestLine('2옥 미')).toBe('가장 높이 부른 음 2옥 미');
    expect(copy.capChange('2옥 파', '2옥 파#')).toBe('내 상한 2옥 파 → 2옥 파#');
    expect(copy.homeButton).toBe('홈으로');
    expect(copy.practiceButton).toBe('연습하러 가기');
  });
});
