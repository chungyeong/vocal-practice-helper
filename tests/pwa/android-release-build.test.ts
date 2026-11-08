import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GOOGLE_TEST_IDS } from '../../src/ads/admob-ids';
import viteConfig, { AD_MODE_MARKER, createViteConfig } from '../../vite.config';

// Native app ads 7 at the build level: the real Vite build of the app in the android-release mode reads the
// AdMob config it is given (fixtures here, never the committed file), fails on IDs the SDK or Play would
// reject, bundles the file's ad unit IDs, and writes its ad mode into the bundle for Gradle to check.

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const COMMITTED_CONFIG = fileURLToPath(new URL('../../admob.config.json', import.meta.url));
const RELEASE_SCRIPT = fileURLToPath(new URL('../../scripts/verify-android-release.sh', import.meta.url));
const VALID = {
  androidAppId: 'ca-app-pub-1111111111111111~2222222222',
  bannerAdUnitId: 'ca-app-pub-1111111111111111/3333333333'
};
// The ad unit ID of the removed app open ad (Redesign 2026-11 §8) that an older config may still carry.
const LEGACY_FIELD = { appOpenAdUnitId: 'ca-app-pub-1111111111111111/4444444444' };

let directory = '';

async function fixture(name: string, content: unknown): Promise<string> {
  const path = join(directory, name);
  await writeFile(path, JSON.stringify(content));
  return path;
}

/** Builds the app in the given mode with the given AdMob config; resolves the emitted JavaScript and ad mode marker. */
async function buildApp(mode: string, configPath: string): Promise<{ javascript: string; marker: string }> {
  const outDir = await mkdtemp(join(directory, `out-${mode}-`));
  await build({
    ...createViteConfig({ command: 'build', mode }, configPath),
    configFile: false,
    root: ROOT,
    mode,
    logLevel: 'silent',
    build: { outDir, emptyOutDir: true }
  });
  const assets = (await readdir(join(outDir, 'assets'))).filter((name) => name.endsWith('.js'));
  const sources = await Promise.all(assets.map((name) => readFile(join(outDir, 'assets', name), 'utf8')));
  return { javascript: sources.join('\n'), marker: await readFile(join(outDir, AD_MODE_MARKER), 'utf8') };
}

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'vocal-drill-android-release-build-'));
});

afterAll(async () => {
  await rm(directory, { recursive: true, force: true });
});

describe('the android-release web build', () => {
  it('bundles the config file\'s ad unit IDs and marks the bundle as android-release', async () => {
    const { javascript, marker } = await buildApp('android-release', await fixture('valid.json', VALID));

    expect(marker).toBe('android-release');
    expect(javascript).toContain(VALID.androidAppId);
    expect(javascript).toContain(VALID.bannerAdUnitId);
    expect(javascript).not.toContain(GOOGLE_TEST_IDS.bannerAdUnitId);
  }, 60_000);

  it('bundles Google\'s test IDs and marks the bundle as test outside the android-release mode', async () => {
    const { javascript, marker } = await buildApp('production', await fixture('valid-for-production.json', VALID));

    expect(marker).toBe('test');
    expect(javascript).toContain(GOOGLE_TEST_IDS.androidAppId);
    expect(javascript).toContain(GOOGLE_TEST_IDS.bannerAdUnitId);
    expect(javascript).not.toContain(VALID.bannerAdUnitId);
  }, 60_000);

  it.each([
    ['empty IDs', { androidAppId: '', bannerAdUnitId: '' }, /bannerAdUnitId is empty/],
    ['a Google test ad unit ID', { ...VALID, bannerAdUnitId: GOOGLE_TEST_IDS.bannerAdUnitId }, /bannerAdUnitId is a Google test ID/],
    ['an ad unit ID pasted as the app ID', { ...VALID, androidAppId: VALID.bannerAdUnitId }, /androidAppId does not match/],
    ['an ID with surrounding whitespace', { ...VALID, bannerAdUnitId: ` ${VALID.bannerAdUnitId}` }, /bannerAdUnitId has surrounding whitespace/],
    ['a field that is no string', { ...VALID, bannerAdUnitId: 3333333333 }, /no string bannerAdUnitId/]
  ])('fails on %s', async (name, config, problem) => {
    const path = await fixture(`${name.replace(/\W+/g, '-')}.json`, config);

    await expect(buildApp('android-release', path)).rejects.toThrow(problem);
  }, 60_000);

  it('reads the committed admob.config.json in the project build configuration', () => {
    const env = { command: 'build' as const, mode: 'android-release', isSsrBuild: false, isPreview: false };
    const outcome = (configure: () => { define?: Record<string, unknown> }) => {
      try {
        return { define: configure().define };
      } catch (error) {
        return { error: error instanceof Error ? error.message : String(error) };
      }
    };

    expect(typeof viteConfig).toBe('function');
    if (typeof viteConfig !== 'function') {
      return;
    }
    expect(outcome(() => viteConfig(env))).toEqual(outcome(() => createViteConfig(env, COMMITTED_CONFIG)));
  });
});

// Redesign 2026-11 §8, §9.8: with the app open ad removed, the app reads exactly the app ID and the banner ad unit ID.
describe('the AdMob IDs the build gives the app', () => {
  function bundledIds(mode: string, configPath: string): unknown {
    const define = createViteConfig({ command: 'build', mode }, configPath).define;
    return JSON.parse(String(define?.__ADMOB_IDS__));
  }

  it('are exactly the config file\'s app ID and banner ad unit ID in the android-release mode', async () => {
    expect(bundledIds('android-release', await fixture('two-ids.json', VALID))).toStrictEqual(VALID);
  });

  it('leave out an ad unit ID an older config still carries for the removed app open ad', async () => {
    const path = await fixture('legacy-app-open.json', { ...VALID, ...LEGACY_FIELD });

    expect(() => createViteConfig({ command: 'build', mode: 'android-release' }, path)).not.toThrow();
    expect(bundledIds('android-release', path)).toStrictEqual(VALID);
  });

  it('are exactly Google\'s test app ID and banner ad unit ID outside the android-release mode', async () => {
    expect(bundledIds('production', await fixture('two-ids-for-production.json', VALID))).toStrictEqual({
      androidAppId: GOOGLE_TEST_IDS.androidAppId,
      bannerAdUnitId: GOOGLE_TEST_IDS.bannerAdUnitId
    });
  });

  it('are the only two IDs the release gate writes into its AdMob config fixtures', async () => {
    const source = await readFile(RELEASE_SCRIPT, 'utf8');
    const template = source.match(/^admob_config\(\) \{\n  printf '([^']*)'/m)?.[1];

    expect(template).toBeDefined();
    const written = JSON.parse((template ?? '').replaceAll('\\n', '\n').replace('%s', 'app-id')) as Record<string, unknown>;
    expect(Object.keys(written).sort()).toEqual(['androidAppId', 'bannerAdUnitId']);
    expect(new Set(source.match(/"\w+AdUnitId"/g))).toEqual(new Set(['"bannerAdUnitId"']));
  });
});
