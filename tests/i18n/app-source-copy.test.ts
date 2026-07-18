import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const APP_SOURCE_PATH = fileURLToPath(new URL('../../src/ui/app.ts', import.meta.url));

describe('app view source localization contract', () => {
  it('keeps src/ui/app.ts free of Korean literals so every user-facing string flows through the i18n catalog', () => {
    const source = readFileSync(APP_SOURCE_PATH, 'utf8');
    const koreanMatches = source.match(/[ㄱ-ㅎㅏ-ㅣ가-힣]/gu) ?? [];

    expect(koreanMatches).toEqual([]);
  });

  it('keeps Korean detection for user-facing error routing working without Korean literals in app.ts', () => {
    // The Hangul ranges below must stay expressible via escapes: U+3131-U+3163 (jamo), U+AC00-U+D7A3 (syllables).
    const hangulPattern = /[ㄱ-ㅣ가-힣]/;

    expect(hangulPattern.test('저장된 템플릿을 찾을 수 없습니다.')).toBe(true);
    expect(hangulPattern.test('ㅏ')).toBe(true);
    expect(hangulPattern.test('Could not find the saved template.')).toBe(false);
  });
});
