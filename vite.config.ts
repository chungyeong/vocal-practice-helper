import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin, type ViteUserConfig } from 'vitest/config';
import { GOOGLE_TEST_IDS, resolveAdIds, validateReleaseAdIds, type AdIds } from './src/ads/admob-ids';

// Beyond the app itself, the app connects to YouTube (the oEmbed title read) and to the popular-song list's own Pages project (redesign §7 R2-3d).
const PRODUCTION_CSP = "default-src 'self'; base-uri 'self'; object-src 'none'; script-src 'self' blob: https://www.youtube.com https://s.ytimg.com; style-src 'self'; img-src 'self' data: blob: https://i.ytimg.com; font-src 'self'; media-src 'self' blob:; connect-src 'self' https://www.youtube.com https://vocal-drill-catalog.pages.dev; worker-src 'self' blob:; frame-src https://www.youtube.com https://www.youtube-nocookie.com; form-action 'self'";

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
 * file; every other mode bundles Google's test IDs. The bundle names its ad mode in AD_MODE_MARKER. The build bundles no
 * popular-song list and has no flag for one: the app reads it from its own Pages project (redesign §7 R2-3d).
 */
export function createViteConfig(env: { command: string; mode: string }, admobConfigPath: string): ViteUserConfig {
  assertAndroidReleaseAdIds(env.mode, admobConfigPath);
  const releaseIds = env.mode === ANDROID_RELEASE_MODE ? readAdmobConfig(admobConfigPath) : GOOGLE_TEST_IDS;
  const adIds = resolveAdIds(env.mode, releaseIds);
  const adMode = env.mode === ANDROID_RELEASE_MODE ? ANDROID_RELEASE_MODE : 'test';
  return {
    define: {
      __ADMOB_IDS__: JSON.stringify(adIds)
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

export default defineConfig((env) => createViteConfig(env, ADMOB_CONFIG_PATH));
