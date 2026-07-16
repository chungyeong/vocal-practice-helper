import { bootstrapFailureCopy, createTranslator, localizedDocumentTitle, localizeAppCopy, practiceRuntimeMessage, recordingRecoveryMessage, resolveAppLocale, uiFeedbackMessage, type AppLocale } from '../../src/i18n/catalog';

describe('local interface translations', () => {
  it('resolves an explicit supported preference before browser languages', () => {
    expect(resolveAppLocale('ja', ['en-US', 'ko-KR'])).toBe('ja');
  });

  it('matches browser languages in order and safely falls back to Korean', () => {
    expect(resolveAppLocale('system', ['es-MX', 'zh-Hant-TW', 'en-US'])).toBe('es');
    expect(resolveAppLocale('system', ['zh-Hant-TW'])).toBe('zh-TW');
    expect(resolveAppLocale('system', ['fr-FR'])).toBe('ko');
  });

  it.each<[AppLocale, string]>([
    ['ko', '설정'],
    ['en', 'Settings'],
    ['ja', '設定'],
    ['zh-CN', '设置'],
    ['zh-TW', '設定'],
    ['es', 'Configuración']
  ])('provides typed settings copy for %s', (locale, expected) => {
    expect(createTranslator(locale).t('navigation.settings')).toBe(expected);
  });

  it('keeps the letter-and-octave music notation unambiguous in every locale', () => {
    expect(createTranslator('ko').noteLabel('C4')).toContain('C4');
    expect(createTranslator('ja').noteLabel('C4')).toContain('C4');
    expect(createTranslator('zh-CN').noteLabel('C4')).toContain('C4');
  });

  it('localizes dynamic Korean count suffixes used by the interface', () => {
    expect(localizeAppCopy('en', '0개')).toBe('0 items');
    expect(localizeAppCopy('ja', '3회')).toBe('3回');
    expect(localizeAppCopy('zh-CN', '5초')).toBe('5 秒');
    expect(localizeAppCopy('zh-TW', '4옥타브')).toBe('第 4 八度');
    expect(localizeAppCopy('es', '2개')).toBe('2 elementos');
  });

  it('keeps the optional teacher reference-guide entry explicit in every supported language', () => {
    expect(localizeAppCopy('en', '기준음 가이드 추가 (선택)')).toBe('Add reference guide (optional)');
    expect(localizeAppCopy('ja', '원곡 멜로디를 자동으로 분석하지 않습니다. 필요한 음만 직접 표시하세요.')).not.toContain('자동');
    expect(localizeAppCopy('zh-CN', '기준음 가이드 (선택)')).not.toContain('기준음');
    expect(localizeAppCopy('zh-TW', '닫기')).toBe('關閉');
    expect(localizeAppCopy('es', '기준음 가이드 편집')).toBe('Editar guía de referencia');
  });

  it.each<Exclude<AppLocale, 'ko'>>(['en', 'ja', 'zh-CN', 'zh-TW', 'es'])('localizes the automatic local-reference explanation for %s', (locale) => {
    expect(localizeAppCopy(locale, '자동 분석 기준선')).not.toBe('자동 분석 기준선');
    expect(localizeAppCopy(locale, '이 기기에서 원곡을 분석해 기준선을 만듭니다. 반주가 복잡하면 일부 음이 다를 수 있습니다.')).not.toContain('반주가');
    expect(localizeAppCopy(locale, '주황 점선은 자동 분석 기준선, 파란 선은 내 목소리입니다.')).not.toContain('내 목소리');
  });

  it.each<[Exclude<AppLocale, 'ko'>, string]>([
    ['en', 'Piano scale'],
    ['ja', 'ピアノスケール'],
    ['zh-CN', '钢琴音阶'],
    ['zh-TW', '鋼琴音階'],
    ['es', 'Escala de piano']
  ])('localizes the complete new piano-scale route for %s', (locale, expectedScale) => {
    expect(localizeAppCopy(locale, '피아노 스케일')).toBe(expectedScale);
    expect(localizeAppCopy(locale, '시작음')).not.toBe('시작음');
    expect(localizeAppCopy(locale, '최고음')).not.toBe('최고음');
    expect(localizeAppCopy(locale, '진행 간격')).not.toBe('진행 간격');
    expect(localizeAppCopy(locale, '진행 방향')).not.toBe('진행 방향');
    expect(localizeAppCopy(locale, '상행 후 하행')).not.toBe('상행 후 하행');
    expect(localizeAppCopy(locale, '저장하고 스케일 시작')).not.toBe('저장하고 스케일 시작');
    expect(localizeAppCopy(locale, '시작음과 최고음 사이를 선택한 간격으로 움직이는 피아노 스케일입니다. CC0 라이선스의 실제 피아노 샘플을 이 기기에서만 재생합니다.')).not.toContain('실제 피아노 샘플');
  });

  it.each<AppLocale>(['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'])('keeps the canonical product name in the document title for %s', (locale) => {
    expect(localizedDocumentTitle(locale)).toBe('Vocal Drill');
  });

  it.each<AppLocale>(['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'])('provides a complete local-storage bootstrap failure message for %s', (locale) => {
    const copy = bootstrapFailureCopy(locale);

    expect(copy.title).not.toBe('');
    expect(copy.body).not.toBe('');
    expect(copy.retry).not.toBe('');
  });

  it.each<AppLocale>(['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'])('provides a localized retained-recording recovery message for %s', (locale) => {
    expect(recordingRecoveryMessage(locale)).not.toBe('');
  });

  it('formats typed practice runtime status without translating musical or numeric parameters', () => {
    expect(practiceRuntimeMessage('en', 'playing', { pass: 2 })).toBe('Playing pass 2.');
    expect(practiceRuntimeMessage('en', 'preparing-shift', { semitoneShift: -2 })).toContain('−2');
    expect(practiceRuntimeMessage('ja', 'rest', { nextPass: 3 })).toContain('3');
  });

  it.each<AppLocale>(['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'])('provides every typed practice runtime status for %s', (locale) => {
    for (const key of ['playing', 'preparing-shift', 'rest', 'paused', 'complete', 'recording-limit'] as const) {
      expect(practiceRuntimeMessage(locale, key, { pass: 1, semitoneShift: 0, nextPass: 2 })).not.toBe('');
    }
  });

  it('formats typed editor and practice feedback while preserving a user file name', () => {
    expect(uiFeedbackMessage('en', 'source-selected', { sourceName: 'my-song.mp3' })).toContain('my-song.mp3');
    expect(uiFeedbackMessage('en', 'queued-key', { semitoneShift: -2 })).toContain('−2');
    expect(uiFeedbackMessage('es', 'recording-generic')).not.toContain('녹음');
    expect(uiFeedbackMessage('en', 'template-open-failed')).not.toBe(uiFeedbackMessage('en', 'source-open-failed'));
  });

  it.each<AppLocale>(['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'])('provides every typed editor and practice feedback fallback for %s', (locale) => {
    for (const key of [
      'microphone-recording', 'recording-generic', 'reference-preview-unavailable', 'source-preview-unavailable',
      'invalid-range', 'source-preview-play-failed', 'source-required', 'source-preparing', 'source-open-failed', 'template-open-failed',
      'warmup-create-failed', 'playback-start-failed', 'microphone-pitch', 'pitch-start-failed',
      'source-selected', 'source-analyze-failed', 'source-preview-resume-failed', 'leave-recording-failed', 'queued-key',
      'template-save-failed', 'template-delete-failed', 'recording-recover-failed', 'recording-discard-failed'
    ] as const) {
      expect(uiFeedbackMessage(locale, key, { sourceName: 'song.mp3', semitoneShift: -2 })).toEqual(expect.any(String));
      expect(uiFeedbackMessage(locale, key, { sourceName: 'song.mp3', semitoneShift: -2 }).length).toBeGreaterThan(0);
    }
  });
});
