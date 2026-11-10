import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_LOCALES, nativeAdCopy } from '../../src/i18n/catalog';

// Redesign 2026-11 §8 and §9.8: the Android app open ad and its code are removed. The app code, the page shell
// and static files, the build configuration and the release scripts name it nowhere, and the Android Settings ad
// hint describes the banner only. The Android project sits outside the Docker build context, so
// tests/pwa/native-container.test.ts scans it.

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SCANNED_DIRECTORIES = ['src', 'scripts', 'public'];
const SCANNED_FILES = ['index.html', 'vite.config.ts', 'admob.config.json'];
// Identifier forms only: the web launch-ad copy ("when the app opens") is a separate, kept feature.
const APP_OPEN_PATTERNS = [/appOpen|AppOpen|APP_OPEN|app-open|app_open/, /앱 오프닝|오프닝 광고/];

function scannedPaths(): string[] {
  const nested = SCANNED_DIRECTORIES.flatMap((directory) =>
    readdirSync(join(ROOT, directory), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => relative(ROOT, join(entry.parentPath, entry.name)))
  );
  return [...nested, ...SCANNED_FILES].sort();
}

// Images, audio and fonts hold no source text; a NUL byte marks a file as binary.
function textLines(path: string): string[] {
  const content = readFileSync(join(ROOT, path));
  return content.includes(0) ? [] : content.toString('utf8').split('\n');
}

describe('app open ad removal (Redesign 2026-11 §8, §9.8)', () => {
  it('scans the app code, the page shell, the build configuration and the release scripts', () => {
    expect(scannedPaths()).toEqual(expect.arrayContaining([
      'src/main.ts',
      'src/ads/native-ads.ts',
      'src/ads/admob-ids.ts',
      'src/i18n/catalog.ts',
      'scripts/verify-android-release.sh',
      'index.html',
      'public/privacy/index.html',
      'vite.config.ts',
      'admob.config.json'
    ]));
  });

  it('names the app open ad nowhere in them', () => {
    const hits = scannedPaths().flatMap((path) =>
      textLines(path)
        .map((line, index) => ({ line, at: `${path}:${index + 1}` }))
        .filter(({ line }) => APP_OPEN_PATTERNS.some((pattern) => pattern.test(line)))
        .map(({ line, at }) => `${at}: ${line.trim()}`)
    );

    expect(hits).toEqual([]);
  });

  it('covers every app language in the Android Settings ad hint', () => {
    expect(Object.keys(SETTINGS_HINTS).sort()).toEqual([...APP_LOCALES].sort());
  });

  it.each(APP_LOCALES)('describes only the banner in the Android Settings ad hint in %s', (locale) => {
    expect(nativeAdCopy(locale).settingsHint).toBe(SETTINGS_HINTS[locale]);
  });
});

// Redesign 2026-11 §4 R1-5: the banner is on Home only.
const SETTINGS_HINTS: Record<(typeof APP_LOCALES)[number], string> = {
  ko: 'Google AdMob 광고는 홈 화면 하단에만 표시됩니다. 비맞춤형 광고는 과거 활동을 기반으로 하지 않지만, 노출 빈도 제한과 부정 행위 방지를 위해 기기 데이터를 사용합니다.',
  en: 'Ads from Google AdMob appear only at the bottom of Home. Non-personalised ads are not based on your past activity, but still use device data to limit how often an ad is shown and to prevent fraud.',
  ja: 'Google AdMob の広告はホーム画面の下部にのみ表示されます。非パーソナライズド広告は過去の行動に基づきませんが、表示回数の制限や不正防止のためにデバイスデータを使用します。',
  'zh-CN': 'Google AdMob 广告只显示在主页底部。非个性化广告不基于你过去的活动，但仍会使用设备数据来限制展示频率和防止欺诈。',
  'zh-TW': 'Google AdMob 廣告只會顯示在首頁底部。非個人化廣告不會根據你過去的活動，但仍會使用裝置資料來限制顯示頻率及防範詐騙。',
  es: 'Los anuncios de Google AdMob solo aparecen en la parte inferior de Inicio. Los anuncios no personalizados no se basan en tu actividad anterior, pero siguen usando datos del dispositivo para limitar la frecuencia y prevenir el fraude.'
};
