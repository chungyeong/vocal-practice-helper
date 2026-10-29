import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GOOGLE_TEST_IDS } from '../../src/ads/admob-ids';
import { assertAndroidReleaseAdIds } from '../../vite.config';

// Native app ads 7: the android-release web bundle uses the ad unit IDs of admob.config.json and the build
// fails when one is empty or a Google test ID. Fixture files only; the committed file is owner-supplied.

const PLACEHOLDER = {
  androidAppId: 'ca-app-pub-0000000000000000~0000000000',
  bannerAdUnitId: 'ca-app-pub-0000000000000000/0000000001',
  appOpenAdUnitId: 'ca-app-pub-0000000000000000/0000000002'
};

let directory = '';

async function fixture(name: string, content: unknown): Promise<string> {
  const path = join(directory, name);
  await writeFile(path, typeof content === 'string' ? content : JSON.stringify(content));
  return path;
}

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'vocal-drill-admob-config-'));
});

afterAll(async () => {
  await rm(directory, { recursive: true, force: true });
});

describe('the android-release build mode', () => {
  it('accepts a config with the app\'s own IDs', async () => {
    const path = await fixture('placeholder.json', PLACEHOLDER);

    expect(() => assertAndroidReleaseAdIds('android-release', path)).not.toThrow();
  });

  it('fails naming every empty ad unit ID', async () => {
    const path = await fixture('empty.json', { ...PLACEHOLDER, bannerAdUnitId: '', appOpenAdUnitId: ' ' });

    expect(() => assertAndroidReleaseAdIds('android-release', path)).toThrow(/bannerAdUnitId is empty.*appOpenAdUnitId is empty/);
  });

  it('fails naming an ad unit ID that is a Google test ID', async () => {
    const banner = await fixture('test-banner.json', { ...PLACEHOLDER, bannerAdUnitId: GOOGLE_TEST_IDS.bannerAdUnitId });
    const appOpen = await fixture('test-app-open.json', { ...PLACEHOLDER, appOpenAdUnitId: GOOGLE_TEST_IDS.appOpenAdUnitId });

    expect(() => assertAndroidReleaseAdIds('android-release', banner)).toThrow(/bannerAdUnitId is a Google test ID/);
    expect(() => assertAndroidReleaseAdIds('android-release', appOpen)).toThrow(/appOpenAdUnitId is a Google test ID/);
  });

  it('fails naming the file when it is not a config of three string IDs', async () => {
    const missing = await fixture('missing-field.json', { androidAppId: PLACEHOLDER.androidAppId, bannerAdUnitId: PLACEHOLDER.bannerAdUnitId });
    const notJson = await fixture('not-json.json', '{ "androidAppId": ');

    expect(() => assertAndroidReleaseAdIds('android-release', missing)).toThrow(missing);
    expect(() => assertAndroidReleaseAdIds('android-release', notJson)).toThrow(notJson);
  });

  it.each(['production', 'development', 'test'])('does not read the config in the %s mode', (mode) => {
    expect(() => assertAndroidReleaseAdIds(mode, join(directory, 'absent.json'))).not.toThrow();
  });
});
