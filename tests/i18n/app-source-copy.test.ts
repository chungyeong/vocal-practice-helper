import { readdirSync, readFileSync } from 'node:fs';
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

// Redesign §9 3 (2026-11-22): the app's copy never says "browser" in any of the six languages, because the Android
// app is not a browser; where data stays and what cannot run are said of "this device". Every string literal in
// every source file is checked, so copy kept outside the catalog is covered too.
describe('the app copy says "this device", never "browser"', () => {
  const SOURCE_ROOT = fileURLToPath(new URL('../../src/', import.meta.url));
  const BROWSER_WORDS = /브라우저|ブラウザ|浏览器|瀏覽器|navegador|browser/iu;
  const STRING_LITERALS = /'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/gu;

  /** The source without its comments: block comments, and line comments that do not follow a URL scheme's colon. */
  const withoutComments = (source: string) => source
    .replace(/\/\*[\s\S]*?\*\//gu, '')
    .replace(/(^|[^:\\'"`])\/\/.*$/gmu, '$1');

  const sourceFiles = (readdirSync(SOURCE_ROOT, { recursive: true, encoding: 'utf8' }) as string[])
    .filter((file) => file.endsWith('.ts'));

  it('finds the source files', () => {
    expect(sourceFiles).toContain('i18n/catalog.ts');
    expect(sourceFiles).toContain('media/recording.ts');
  });

  it.each(sourceFiles)('has no string in %s that says browser', (file) => {
    const literals = withoutComments(readFileSync(`${SOURCE_ROOT}${file}`, 'utf8')).match(STRING_LITERALS) ?? [];
    expect(literals.filter((literal) => BROWSER_WORDS.test(literal))).toEqual([]);
  });

  it('catches the word in each language and form it guards against', () => {
    const sample = ["'이 브라우저에만'", "'このブラウザ'", "'此浏览器'", "'此瀏覽器'", "'este navegador'", "'This browser'", '`in this browser`', '"browser’s"'];
    expect(sample.filter((literal) => BROWSER_WORDS.test(literal))).toEqual(sample);
    expect(withoutComments("const a = 'https://x'; // browser\nconst b = 'this browser';").match(STRING_LITERALS)).toEqual(["'https://x'", "'this browser'"]);
  });
});
