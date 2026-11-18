import { describe, expect, it } from 'vitest';
import { APP_LOCALES, historyCopy, keyLabel, libraryCopy, takeCompareCopy, type AppLocale } from '../../src/i18n/catalog';

// redesign-2026-11.md §6 R3-3 문구: six locales, no score, grade or praise, the key as the SDD writes it.
const HANGUL = /[ㄱ-ㅎㅏ-ㅣ가-힣]/;

function compareLines(locale: AppLocale): Record<string, string> {
  const copy = takeCompareCopy(locale);
  return {
    openButton: copy.openButton,
    title: copy.title,
    closeLabel: copy.closeLabel,
    subtitle: copy.subtitle('Song', 'Verse', -2),
    now: copy.now,
    then: copy.then,
    cardLine: copy.cardLine('Nov 8', 3),
    noReference: copy.noReference,
    listenGroup: copy.listenGroup,
    listenNow: copy.listenNow,
    listenThen: copy.listenThen,
    listenAlternate: copy.listenAlternate,
    restart: copy.restart,
    play: copy.play,
    pause: copy.pause,
    repeat: copy.repeat,
    pickThen: copy.pickThen,
    pickerTitle: copy.pickerTitle,
    choiceLine: copy.choiceLine('Nov 5', 1, 'x'),
    graphLabel: copy.graphLabel,
    position: copy.position('0:07'),
    changesTitle: copy.changesTitle,
    fixedSemitone: copy.spotFixed('0:07', 'E4', 'semitone', 'low'),
    fixedOther: copy.spotFixed('0:07', 'E4', 'other', 'high'),
    stillHigh: copy.spotStill('0:14', 'G4', 'semitone', 'high'),
    stillLow: copy.spotStill('0:14', 'G4', 'semitone', 'low'),
    stillOther: copy.spotStill('0:14', 'G4', 'other', 'low'),
    longNotes: copy.longNotes(1, 2)
  };
}

function historyLines(locale: AppLocale): Record<string, string> {
  const copy = historyCopy(locale);
  return {
    title: copy.title(7),
    titleOne: copy.title(1),
    empty: copy.empty,
    emptyHint: copy.emptyHint,
    deletedSong: copy.deletedSong,
    warmup: copy.warmup,
    free: copy.free,
    whole: copy.wholeLine('1:05'),
    freeLine: copy.freeLine('0:42'),
    section: copy.sectionLine('Verse', 'x', 'y'),
    spots: copy.spots(3),
    spotsOne: copy.spots(1),
    noReference: copy.noReference,
    shortVoice: copy.shortVoice,
    more: copy.more,
    row: copy.rowLabel('Song', 'line', '14:05'),
    tab: libraryCopy(locale).historyTab
  };
}

describe('the comparison and history copy', () => {
  it.each(APP_LOCALES)('has every line in %s, in its language, with the numbers and times it is given', (locale) => {
    for (const lines of [compareLines(locale), historyLines(locale)]) {
      for (const [key, text] of Object.entries(lines)) {
        expect(text.length, key).toBeGreaterThan(0);
        expect(text, key).not.toMatch(/undefined|NaN|\[object/);
        const keyed = key === 'subtitle' || key === 'cardLine' || key === 'choiceLine' || key === 'section' || key === 'row' || key === 'position';
        if (!keyed) {
          expect(locale === 'ko' ? HANGUL.test(text) : !HANGUL.test(text), `${locale} ${key}: ${text}`).toBe(true);
        }
      }
    }
    const lines = compareLines(locale);
    expect(lines.subtitle).toContain('Song');
    expect(lines.subtitle).toContain('Verse');
    expect(lines.cardLine).toContain('3');
    expect(lines.longNotes).toContain('1');
    expect(lines.longNotes).toContain('2');
    expect(lines.fixedSemitone).toContain('0:07');
    expect(lines.stillHigh).toContain('G4');
    expect(historyLines(locale).title).toContain('7');
  });

  it.each(APP_LOCALES.filter((locale) => locale !== 'en'))('is not the English text in %s', (locale) => {
    const english = { ...compareLines('en'), ...historyLines('en') };
    for (const [key, text] of Object.entries({ ...compareLines(locale), ...historyLines(locale) })) {
      if (['subtitle', 'cardLine', 'choiceLine', 'section', 'row', 'position'].includes(key)) {
        continue;
      }
      expect(text, `${locale} ${key}`).not.toBe(english[key]);
    }
  });

  it.each(APP_LOCALES)('tells the listening modes, the states and the comparison lines apart in %s', (locale) => {
    const lines = compareLines(locale);
    expect(new Set([lines.listenNow, lines.listenThen, lines.listenAlternate]).size).toBe(3);
    expect(new Set([lines.play, lines.pause]).size).toBe(2);
    expect(new Set([lines.now, lines.then]).size).toBe(2);
    expect(new Set([lines.fixedSemitone, lines.stillLow]).size).toBe(2);
    expect(new Set([lines.stillHigh, lines.stillLow, lines.stillOther]).size).toBe(3);
  });

  it.each(APP_LOCALES)('has no score, grade or praise in %s', (locale) => {
    const text = [...Object.values(compareLines(locale)), ...Object.values(historyLines(locale))].join(' ');
    expect(text).not.toMatch(/점수|등급|잘했|훌륭|score|grade|great|good job|excellent|perfect|スコア|点|等級|评分|分数|成績|calificaci|puntuaci|¡bien|genial/i);
  });

  it('words the Korean lines as the SDD gives them', () => {
    const copy = takeCompareCopy('ko');
    expect(copy.openButton).toBe('지난번과 비교');
    expect(copy.title).toBe('테이크 비교');
    expect(copy.subtitle('내 노래', '후렴', -2)).toBe('내 노래 — 후렴 · −2키');
    expect(copy.subtitle('내 노래', '후렴', 0)).toBe('내 노래 — 후렴 · 원키');
    expect(copy.subtitle('내 노래', '후렴', 2)).toBe('내 노래 — 후렴 · +2키');
    expect([copy.now, copy.then]).toEqual(['이번', '그때']);
    expect(copy.cardLine('11월 8일', 3)).toBe('11월 8일 · 3번째');
    expect(copy.choiceLine('11월 5일', 1, '벗어난 곳 5곳')).toBe('11월 5일 · 1번째 · 벗어난 곳 5곳');
    expect([copy.listenNow, copy.listenThen, copy.listenAlternate]).toEqual(['이번 듣기', '그때 듣기', '번갈아']);
    expect(copy.spotFixed('0:07', '2옥 미', 'semitone', 'low')).toBe('0:07 2옥 미 — 반음쯤 낮았던 곳이 맞았어요');
    expect(copy.spotFixed('0:07', '2옥 미', 'other', 'high')).toBe('0:07 2옥 미 — 다른 음이었던 곳이 맞았어요');
    expect(copy.spotFixed('0:07', '2옥 미', 'semitone', 'high')).toBe('0:07 2옥 미 — 반음쯤 높았던 곳이 맞았어요');
    expect(copy.spotStill('0:14', '2옥 솔', 'semitone', 'low')).toBe('0:14 2옥 솔 — 아직 반음쯤 낮았어요');
    expect(copy.spotStill('0:14', '2옥 솔', 'other', 'high')).toBe('0:14 2옥 솔 — 아직 다른 음이었어요');
    expect(copy.spotStill('0:14', '2옥 솔', 'semitone', 'high')).toBe('0:14 2옥 솔 — 아직 반음쯤 높았어요');
    expect(copy.longNotes(1, 2)).toBe('긴 음 안정 1개 → 2개');
    expect(copy.noReference).toBe('기준선 없음');
    const history = historyCopy('ko');
    expect(history.title(12)).toBe('기록 · 테이크 12개');
    expect(history.empty).toBe('아직 녹음한 테이크가 없어요');
    expect(history.emptyHint).toBe('연습 화면에서 녹음 버튼을 눌러 보세요');
    expect(history.deletedSong).toBe('지운 곡');
    expect(history.warmup).toBe('목 풀기');
    expect(history.wholeLine('1:05')).toBe('곡 전체 · 1:05');
    expect(history.freeLine('0:42')).toBe('그냥 불러 보기 · 0:42');
    expect(history.sectionLine('후렴', '원키', history.spots(2))).toBe('후렴 · 원키 · 벗어난 곳 2곳');
    expect([history.noReference, history.shortVoice, history.more]).toEqual(['기준선 없음', '목소리 짧음', '더 보기']);
    expect(libraryCopy('ko').historyTab).toBe('기록');
  });

  it('pins the meaning of the other languages: what was fixed, what stays, which way', () => {
    const en = takeCompareCopy('en');
    expect(en.spotFixed('0:07', 'E4', 'semitone', 'low')).toBe('0:07 E4 — the part that was quite low is right now');
    expect(en.spotFixed('0:07', 'E4', 'semitone', 'high')).toBe('0:07 E4 — the part that was quite high is right now');
    expect(en.spotStill('0:14', 'G4', 'semitone', 'high')).toBe('0:14 G4 — was still quite high');
    expect(en.spotStill('0:14', 'G4', 'semitone', 'low')).toBe('0:14 G4 — was still quite low');
    expect(en.spotStill('0:14', 'G4', 'other', 'high')).toBe('0:14 G4 — was still another note');
    expect(en.longNotes(1, 2)).toBe('Steady long notes 1 → 2');
    expect(en.cardLine('Nov 8', 3)).toBe('Nov 8 · take 3');
    expect(takeCompareCopy('ja').cardLine('12/28', 12)).toBe('12/28·12回');
    expect(takeCompareCopy('zh-CN').cardLine('12/28', 12)).toBe('12/28·12次');
    expect(takeCompareCopy('zh-TW').cardLine('12/28', 12)).toBe('12/28·12次');
    expect(takeCompareCopy('zh-TW').choiceLine('11/5', 1, 'x')).toBe('11/5·1次 · x');
    const es = takeCompareCopy('es');
    expect(es.spotFixed('0:07', 'E4', 'semitone', 'low')).toBe('0:07 E4 — lo que estuvo muy bajo ya está afinado');
    expect(es.spotStill('0:14', 'G4', 'semitone', 'high')).toBe('0:14 G4 — seguía muy alto');
    expect(es.spotStill('0:14', 'G4', 'semitone', 'low')).toBe('0:14 G4 — seguía muy bajo');
    expect(es.spotStill('0:14', 'G4', 'other', 'low')).toBe('0:14 G4 — seguía siendo otra nota');
    expect(es.spotFixed('0:07', 'E4', 'semitone', 'high')).toBe('0:07 E4 — lo que estuvo muy alto ya está afinado');
    expect(es.spotFixed('0:07', 'E4', 'other', 'high')).toBe('0:07 E4 — lo que fue otra nota ya está afinado');
    const ja = takeCompareCopy('ja');
    expect(ja.spotFixed('0:07', 'E4', 'semitone', 'low')).toBe('0:07 E4 — 半音ほど低かったところが合いました');
    expect(ja.spotStill('0:14', 'G4', 'semitone', 'high')).toBe('0:14 G4 — まだ半音ほど高かったです');
    expect(ja.spotFixed('0:07', 'E4', 'semitone', 'high')).toBe('0:07 E4 — 半音ほど高かったところが合いました');
    expect(ja.spotFixed('0:07', 'E4', 'other', 'low')).toBe('0:07 E4 — 違う音だったところが合いました');
    expect(ja.spotStill('0:14', 'G4', 'other', 'low')).toBe('0:14 G4 — まだ違う音でした');
    expect(takeCompareCopy('zh-CN').spotFixed('0:07', 'E4', 'semitone', 'high')).toBe('0:07 E4 — 当时高了约半音的地方现在准了');
    expect(takeCompareCopy('zh-TW').spotStill('0:14', 'G4', 'semitone', 'low')).toBe('0:14 G4 — 仍然低了約半音');
    expect(takeCompareCopy('zh-CN').spotStill('0:14', 'G4', 'semitone', 'high')).toBe('0:14 G4 — 仍然高了约半音');
    expect(takeCompareCopy('zh-TW').spotFixed('0:07', 'E4', 'semitone', 'low')).toBe('0:07 E4 — 當時低了約半音的地方現在準了');
    expect(historyCopy('en').title(1)).toBe('History · 1 take');
    expect(historyCopy('es').spots(1)).toBe('1 desvío');
    expect(historyCopy('es').spots(3)).toBe('3 desvíos');
    expect(historyCopy('en').spots(3)).toBe('3 spots off');
  });

  it('writes the key of a take: original, plus and minus with the real minus sign, singular and plural', () => {
    expect(APP_LOCALES.map((locale) => keyLabel(locale, 0))).toEqual(['원키', 'Original key', '原キー', '原调', '原調', 'Tono original']);
    expect(keyLabel('en', -1)).toBe('−1 key');
    expect(keyLabel('en', 2)).toBe('+2 keys');
    expect(keyLabel('es', -1)).toBe('−1 tono');
    expect(keyLabel('es', 3)).toBe('+3 tonos');
    expect(keyLabel('ja', -2)).toBe('−2キー');
  });
});
