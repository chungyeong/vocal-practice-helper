import { describe, expect, it } from 'vitest';
import { APP_LOCALES, keyLabel, rangeTestCopy, type AppLocale } from '../../src/i18n/catalog';

// redesign-2026-11.md §6 R3-4 문구: six locales, the Korean lines as the SDD gives them, no score, grade or praise.
const HANGUL = /[ㄱ-ㅎㅏ-ㅣ가-힣]/;

function lines(locale: AppLocale): Record<string, string> {
  const copy = rangeTestCopy(locale);
  return {
    title: copy.title,
    closeLabel: copy.closeLabel,
    stage1: copy.stage(1),
    stage2: copy.stage(2),
    instruction1: copy.instruction(1),
    instruction2: copy.instruction(2),
    hint1: copy.hint(1),
    hint2: copy.hint(2),
    ladderLabel: copy.ladderLabel,
    nowLabel: copy.nowLabel,
    held: copy.held('0.8'),
    comfortLabel: copy.comfortLabel,
    strainLabel: copy.strainLabel,
    none: copy.none,
    range: copy.range('LOW', 'HIGH'),
    strain: copy.strain('TOP'),
    recordNote: copy.recordNote,
    safetyNote: copy.safetyNote,
    done: copy.done,
    noNotes: copy.noNotes,
    inverted: copy.inverted,
    saveFailed: copy.saveFailed,
    requesting: copy.requesting,
    paused: copy.paused,
    resume: copy.resume,
    savedTitle: copy.savedTitle,
    comfortSummary: copy.comfortSummary('LOW ~ HIGH'),
    recommend: copy.recommendLine(-2, keyLabel(locale, -2)),
    recommendOriginal: copy.recommendLine(0, keyLabel(locale, 0)),
    practiceWith: copy.practiceWith(-2, keyLabel(locale, -2)),
    practiceOriginal: copy.practiceWith(0, keyLabel(locale, 0)),
    close: copy.close,
    chipDown: copy.recommendChip(-2),
    chipOriginal: copy.recommendChip(0),
    chipUp: copy.recommendChip(3),
    chipLabel: copy.recommendChipLabel(keyLabel(locale, -2)),
    findChip: copy.findChip,
    groupTitle: copy.groupTitle,
    settingsSummary: copy.settingsSummary('LOW ~ HIGH'),
    find: copy.find,
    again: copy.again,
    historyLine: copy.historyLine('DATE', 'LOW ~ HIGH', null),
    historyLineStrain: copy.historyLine('DATE', 'LOW ~ HIGH', 'TOP'),
    historyEmpty: copy.historyEmpty
  };
}

const PARAMETERISED = ['range', 'strain', 'comfortSummary', 'settingsSummary', 'historyLine', 'historyLineStrain', 'held', 'none'];

describe('the range test copy', () => {
  it.each(APP_LOCALES)('has every line in %s, in its language, with what it is given', (locale) => {
    const all = lines(locale);
    for (const [key, text] of Object.entries(all)) {
      expect(text.length, key).toBeGreaterThan(0);
      expect(text, key).not.toMatch(/undefined|NaN|\[object/);
      if (!PARAMETERISED.includes(key)) {
        expect(locale === 'ko' ? HANGUL.test(text) : !HANGUL.test(text), `${locale} ${key}: ${text}`).toBe(true);
      }
    }
    expect(all.range).toContain('LOW');
    expect(all.range).toContain('HIGH');
    expect(all.strain).toContain('TOP');
    expect(all.comfortSummary).toContain('LOW ~ HIGH');
    expect(all.settingsSummary).toContain('LOW ~ HIGH');
    expect(all.historyLine).toContain('DATE');
    expect(all.historyLine).toContain('LOW ~ HIGH');
    expect(all.historyLine).not.toContain('TOP');
    expect(all.historyLineStrain).toContain('~TOP');
    expect(all.held).toContain('0.8');
    expect(all.chipDown).toContain('2');
    expect(all.chipUp).toContain('3');
  });

  it.each(APP_LOCALES.filter((locale) => locale !== 'en'))('is not the English text in %s', (locale) => {
    const english = lines('en');
    for (const [key, text] of Object.entries(lines(locale))) {
      if (!PARAMETERISED.includes(key) && !['chipDown', 'chipUp'].includes(key)) {
        expect(text, `${locale} ${key}`).not.toBe(english[key]);
      }
    }
  });

  it.each(APP_LOCALES)('tells the two stages, the three states of the key and the two failures apart in %s', (locale) => {
    const all = lines(locale);
    expect(new Set([all.stage1, all.stage2]).size).toBe(2);
    expect(new Set([all.instruction1, all.instruction2]).size).toBe(2);
    expect(new Set([all.hint1, all.hint2]).size).toBe(2);
    expect(new Set([all.chipDown, all.chipOriginal, all.chipUp]).size).toBe(3);
    expect(new Set([all.recommend, all.recommendOriginal]).size).toBe(2);
    expect(new Set([all.practiceWith, all.practiceOriginal]).size).toBe(2);
    expect(new Set([all.noNotes, all.inverted, all.saveFailed]).size).toBe(3);
    expect(new Set([all.comfortLabel, all.strainLabel]).size).toBe(2);
    expect(new Set([all.find, all.again]).size).toBe(2);
  });

  it.each(APP_LOCALES)('has no score, grade or praise in %s', (locale) => {
    const text = Object.values(lines(locale)).join(' ');
    expect(text).not.toMatch(/점수|등급|잘했|훌륭|score|grade|great|good job|excellent|perfect|スコア|点|等級|评分|分数|成績|calificaci|puntuaci|¡bien|genial/i);
  });

  it('words the Korean lines as the SDD gives them', () => {
    const copy = rangeTestCopy('ko');
    expect(copy.title).toBe('음역 찾기');
    expect(copy.stage(1)).toBe('1 / 2 낮은 쪽');
    expect(copy.stage(2)).toBe('2 / 2 높은 쪽');
    expect(copy.instruction(1)).toBe('“아—” 하고 천천히 내려가 보세요');
    expect(copy.instruction(2)).toBe('“아—” 하고 천천히 올라가 보세요');
    expect(copy.hint(1)).toBe('편하게 나는 데까지만요. 억지로 내리지 않아도 돼요.');
    expect(copy.hint(2)).toBe('편하게 나는 데까지만요. 억지로 올리지 않아도 돼요.');
    expect(copy.recordNote).toBe('0.5초 이상 흔들림 없이 낸 음만 기록해요.');
    expect(copy.safetyNote).toBe('목이 조이거나 아프면 바로 멈추세요.');
    expect(copy.nowLabel).toBe('지금 내는 음');
    expect(copy.held('0.8')).toBe('0.8초 유지');
    expect(copy.none).toBe('—');
    expect(copy.comfortLabel).toBe('편하게 낸 음');
    expect(copy.strainLabel).toBe('힘주면 나는 음');
    expect(copy.range('1옥 솔', '2옥 솔')).toBe('1옥 솔 ~ 2옥 솔');
    expect(copy.strain('2옥 라')).toBe('~ 2옥 라');
    expect(copy.done).toBe('여기까지가 편해요');
    expect(copy.noNotes).toBe('아직 기록한 음이 없어요. 한 음을 1초쯤 길게 내 보세요');
    expect(copy.inverted).toBe('높은 쪽을 다시 해 볼까요?');
    expect(copy.saveFailed).toBe('저장하지 못했어요. 다시 눌러 주세요');
    expect(copy.resume).toBe('이어서 하기');
    expect(copy.savedTitle).toBe('편한 음역을 저장했어요');
    expect(copy.recommendLine(-2, keyLabel('ko', -2))).toBe('이 구간은 −2키가 편해요');
    expect(copy.recommendLine(0, keyLabel('ko', 0))).toBe('이 구간은 원키가 편해요');
    expect(copy.practiceWith(-2, keyLabel('ko', -2))).toBe('−2키로 연습하기');
    expect(copy.close).toBe('닫기');
    expect([copy.recommendChip(-2), copy.recommendChip(0), copy.recommendChip(3)]).toEqual(['권장 −2', '권장 원키', '권장 +3']);
    expect(copy.findChip).toBe('음역 찾기');
    expect(copy.groupTitle).toBe('음역');
    expect(copy.settingsSummary('1옥 솔 ~ 2옥 솔')).toBe('편한 음역 1옥 솔 ~ 2옥 솔');
    expect([copy.find, copy.again]).toEqual(['음역 찾기', '다시 찾기']);
    expect(copy.historyLine('11월 16일', '1옥 솔 ~ 2옥 솔', null)).toBe('11월 16일 · 1옥 솔 ~ 2옥 솔');
    expect(copy.historyLine('11월 16일', '1옥 솔 ~ 2옥 솔', '2옥 라')).toBe('11월 16일 · 1옥 솔 ~ 2옥 솔 · 힘주면 ~2옥 라');
    expect(copy.historyEmpty).toBe('아직 음역을 찾지 않았어요');
  });

  it('keeps the meaning in the other languages: the original key, the key sign and the English phrases', () => {
    expect(rangeTestCopy('en').recommendLine(-2, keyLabel('en', -2))).toBe('This section is comfortable at −2 keys');
    expect(rangeTestCopy('en').recommendLine(0, keyLabel('en', 0))).toBe('This section is comfortable in the original key');
    expect(rangeTestCopy('en').practiceWith(-2, keyLabel('en', -2))).toBe('Practise at −2 keys');
    expect(rangeTestCopy('en').recommendChip(-2)).toBe('Suggested −2');
    expect(rangeTestCopy('en').recommendChip(3)).toBe('Suggested +3');
    expect(rangeTestCopy('en').historyLine('Nov 16', 'G3 ~ G4', 'A4')).toBe('Nov 16 · G3 ~ G4 · with effort ~A4');
    expect(rangeTestCopy('es').recommendLine(-2, keyLabel('es', -2))).toBe('Este tramo es cómodo con −2 tonos');
    expect(rangeTestCopy('es').recommendChip(0)).toBe('Sugerido: original');
    expect(rangeTestCopy('ja').recommendLine(-2, keyLabel('ja', -2))).toBe('この区間は−2キーが楽です');
    expect(rangeTestCopy('ja').held('0.8')).toBe('0.8秒キープ');
    expect(rangeTestCopy('zh-CN').recommendLine(0, keyLabel('zh-CN', 0))).toBe('这一段用原调比较舒服');
    expect(rangeTestCopy('zh-TW').recommendLine(0, keyLabel('zh-TW', 0))).toBe('這一段用原調比較舒服');
    expect(rangeTestCopy('zh-CN').strainLabel).not.toBe(rangeTestCopy('zh-TW').strainLabel);
  });
});
