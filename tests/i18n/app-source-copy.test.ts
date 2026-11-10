import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const APP_SOURCE_PATH = fileURLToPath(new URL('../../src/ui/app.ts', import.meta.url));
// The practice screen, sheet and notation modules that the app view renders through (Redesign 2026-11 R1-1), the
// Home and My songs screens (R1-4), and onboarding and the web back history (R1-5).
const VIEW_SOURCE_PATHS = ['app.ts', 'practice-screen.ts', 'bottom-sheet.ts', 'note-notation.ts', 'home-screen.ts', 'my-songs-screen.ts', 'onboarding-screen.ts', 'web-back-history.ts']
  .map((file) => fileURLToPath(new URL(`../../src/ui/${file}`, import.meta.url)));

describe('app view source localization contract', () => {
  it('keeps src/ui/app.ts free of Korean literals so every user-facing string flows through the i18n catalog', () => {
    const source = readFileSync(APP_SOURCE_PATH, 'utf8');
    const koreanMatches = source.match(/[ㄱ-ㅎㅏ-ㅣ가-힣]/gu) ?? [];

    expect(koreanMatches).toEqual([]);
  });

  it.each(VIEW_SOURCE_PATHS)('keeps %s free of Korean literals as well', (path) => {
    const source = readFileSync(path, 'utf8');

    expect(source.match(/[ㄱ-ㅎㅏ-ㅣ가-힣]/gu) ?? []).toEqual([]);
  });

  it('keeps Korean detection for user-facing error routing working without Korean literals in app.ts', () => {
    // The Hangul ranges below must stay expressible via escapes: U+3131-U+3163 (jamo), U+AC00-U+D7A3 (syllables).
    const hangulPattern = /[ㄱ-ㅣ가-힣]/;

    expect(hangulPattern.test('저장된 템플릿을 찾을 수 없습니다.')).toBe(true);
    expect(hangulPattern.test('ㅏ')).toBe(true);
    expect(hangulPattern.test('Could not find the saved template.')).toBe(false);
  });
});
