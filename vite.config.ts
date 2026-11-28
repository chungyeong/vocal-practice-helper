import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin, type ViteUserConfig } from 'vitest/config';
import { GOOGLE_TEST_IDS, resolveAdIds, validateReleaseAdIds, type AdIds } from './src/ads/admob-ids';
import { checkMrCatalogStrict, parseMrCatalog } from './src/catalog/mr-catalog';

const PRODUCTION_CSP = "default-src 'self'; base-uri 'self'; object-src 'none'; script-src 'self' blob: https://www.youtube.com https://s.ytimg.com; style-src 'self'; img-src 'self' data: blob: https://i.ytimg.com; font-src 'self'; media-src 'self' blob:; connect-src 'self' https://www.youtube.com; worker-src 'self' blob:; frame-src https://www.youtube.com https://www.youtube-nocookie.com; form-action 'self'";

// Android asset packaging drops dot-named files, so a chunk named after a `.dist` directory loses its leading dots.
export function chunkFileName(chunk: { name: string }): string {
  return `assets/${chunk.name.replace(/^\.+/, '') || 'chunk'}-[hash].js`;
}

const ADMOB_CONFIG_PATH = fileURLToPath(new URL('./admob.config.json', import.meta.url));
const AD_ID_FIELDS = ['androidAppId', 'bannerAdUnitId'] as const;

function readAdmobConfig(path: string): AdIds {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Error(`Could not read the AdMob config ${path}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error(`The AdMob config ${path} is not a JSON object`);
  }
  const fields = new Map(Object.entries(parsed));
  const config: AdIds = { androidAppId: '', bannerAdUnitId: '' };
  for (const field of AD_ID_FIELDS) {
    const value = fields.get(field);
    if (typeof value !== 'string') {
      throw new Error(`The AdMob config ${path} has no string ${field}`);
    }
    config[field] = value;
  }
  return config;
}

// Where the build looks for the list unless the path variable names another: the file scripts/build-mr-catalog.mjs writes by default.
export const MR_CATALOG_PATH = fileURLToPath(new URL('./public/catalog/mr-catalog.json', import.meta.url));
/** Names another popular-song list file than the bundled one; the e2e build uses it with a list under tests/. */
const MR_CATALOG_PATH_ENV = 'VOCAL_DRILL_MR_CATALOG';

/**
 * Whether the app shows its popular-song entry (redesign §7 R2-3, 진입): the list file exists and holds a song. A file
 * the app would not read whole stops the build, so a hand edit cannot ship a build without the entry or with a song
 * missing. The file is read as UTF-8 (a BOM is dropped); another encoding stops the build. The test mode never reads the
 * file, so the define of the unit tests stays false whatever the repository holds; a test that needs the real path passes it.
 */
export function mrCatalogAvailable(env: { mode: string }, path: string): boolean {
  if (env.mode === 'test') {
    return false;
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(path));
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return false;
    }
    throw new Error(`Could not read the popular-song list ${path} as UTF-8: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(`The popular-song list ${path} is not JSON: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
  const problems = checkMrCatalogStrict(parsed);
  if (problems.length > 0) {
    throw new Error(`The popular-song list ${path} would not be read whole by the app: ${problems.join('; ')}`);
  }
  return (parseMrCatalog(parsed)?.items.length ?? 0) > 0;
}

function contentSecurityPolicyPlugin(): Plugin {
  return {
    name: 'production-content-security-policy',
    enforce: 'post',
    transformIndexHtml: {
      order: 'post',
      handler: (html: string) => html.replace(
        /(<meta charset="[^"]+" \/>)/,
        `$1\n    <meta http-equiv="Content-Security-Policy" content="${PRODUCTION_CSP}" />`
      )
    }
  };
}

function adModeMarkerPlugin(adMode: string): Plugin {
  return {
    name: 'admob-ad-mode-marker',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: AD_MODE_MARKER, source: adMode });
    }
  };
}

const ANDROID_RELEASE_MODE = 'android-release';
/** The file in the web bundle that names its ad mode; Gradle checks it against the build type (Native app ads 7). */
export const AD_MODE_MARKER = 'admob-mode.txt';

// Native app ads 7: the android-release web bundle (npm run bundle:android) carries the app's own ad unit
// IDs from admob.config.json, so the build fails while one would be rejected.
export function assertAndroidReleaseAdIds(mode: string, configPath: string): void {
  if (mode !== ANDROID_RELEASE_MODE) {
    return;
  }
  const problems = validateReleaseAdIds(readAdmobConfig(configPath));
  if (problems.length > 0) {
    throw new Error(`The android-release build needs the app's own AdMob IDs in ${configPath}: ${problems.join('; ')}`);
  }
}

/**
 * The build configuration for the given mode. The android-release mode reads its AdMob IDs from the config
 * file; every other mode bundles Google's test IDs. The bundle names its ad mode in AD_MODE_MARKER. The popular-song
 * entry shows when the list file at `mrCatalogPath` has songs.
 */
export function createViteConfig(env: { command: string; mode: string }, admobConfigPath: string, mrCatalogPath = MR_CATALOG_PATH): ViteUserConfig {
  assertAndroidReleaseAdIds(env.mode, admobConfigPath);
  const releaseIds = env.mode === ANDROID_RELEASE_MODE ? readAdmobConfig(admobConfigPath) : GOOGLE_TEST_IDS;
  const adIds = resolveAdIds(env.mode, releaseIds);
  const adMode = env.mode === ANDROID_RELEASE_MODE ? ANDROID_RELEASE_MODE : 'test';
  return {
    define: {
      __ADMOB_IDS__: JSON.stringify(adIds),
      __MR_CATALOG_AVAILABLE__: JSON.stringify(mrCatalogAvailable(env, mrCatalogPath))
    },
    plugins: env.command === 'build' ? [contentSecurityPolicyPlugin(), adModeMarkerPlugin(adMode)] : [],
    build: {
      rollupOptions: {
        output: {
          chunkFileNames: chunkFileName
        }
      }
    },
    worker: {
      rollupOptions: {
        output: {
          entryFileNames: 'assets/[name].js'
        }
      }
    },
    test: {
      environment: 'node',
      globals: true,
      include: ['tests/**/*.test.ts'],
      setupFiles: ['tests/setup.ts'],
      // The shared CI runner ran a worker per core and timed waits failed at random under that load (owner decision
      // 2026-11-28, as for Playwright): CI runs four. Local runs keep Vitest's default.
      maxWorkers: process.env.CI ? 4 : undefined
    }
  };
}

export default defineConfig((env) => createViteConfig(env, ADMOB_CONFIG_PATH, process.env[MR_CATALOG_PATH_ENV] ? resolve(process.env[MR_CATALOG_PATH_ENV]) : MR_CATALOG_PATH));
