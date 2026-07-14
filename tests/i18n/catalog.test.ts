import { createTranslator, localizeAppCopy, resolveAppLocale, type AppLocale } from '../../src/i18n/catalog';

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
});
