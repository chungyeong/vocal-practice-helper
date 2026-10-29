import { test, expect } from '@playwright/test';

// Native app ads (Android, Google AdMob) 1, 5 and 10 in the production build: the web build never
// fetches the AdMob plugin chunk, and the Android path (a bridge reporting `android`) fetches it only
// after the student made the ad choice. The plugin's own web fallback answers the calls here; the
// native SDK is verified on the emulator.

const PLUGIN_MARKER = 'AdMob native ad bridge is not configured';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => ['en-US'] });
  });
});

/** Records the URL of every script response whose body registers the AdMob plugin. */
function recordPluginScripts(page) {
  const urls = [];
  page.on('response', async (response) => {
    if (response.request().resourceType() !== 'script') {
      return;
    }
    const body = await response.text().catch(() => '');
    if (body.includes(PLUGIN_MARKER)) {
      urls.push(response.url());
    }
  });
  return urls;
}

test('never fetches the AdMob plugin in the web build', async ({ page }) => {
  const pluginScripts = recordPluginScripts(page);

  await page.goto('/');
  await expect(page.locator('[data-view="home"]')).toBeVisible();
  await page.locator('[data-action="open-settings"]').click();
  await expect(page.locator('.ad-consent-settings legend')).toHaveText('Launch ad');
  await page.locator('[data-action="set-ad-consent"][data-ad-consent="accepted"]').click();
  await page.locator('[data-action="open-library"]').click();
  await expect(page.locator('[data-view="home"]')).toBeVisible();
  await page.waitForLoadState('networkidle');

  expect(pluginScripts).toEqual([]);
  await expect(page.locator('[data-view="ad-choice"]')).toHaveCount(0);
});

test('fetches the AdMob plugin on the Android path only after the ad choice', async ({ page }) => {
  await page.addInitScript(() => {
    window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android' };
  });
  const pluginScripts = recordPluginScripts(page);

  await page.goto('/');
  await expect(page.locator('[data-view="ad-choice"]')).toBeVisible();
  await expect(page.locator('[data-privacy-policy]')).toHaveAttribute('href', 'https://vocal-drill.pages.dev/privacy/');
  await page.waitForLoadState('networkidle');
  expect(pluginScripts).toEqual([]);

  await page.locator('[data-action="choose-ad-consent"][data-ad-consent="declined"]').click();

  await expect(page.locator('[data-view="home"]')).toBeVisible();
  await expect.poll(() => pluginScripts.length).toBe(1);
  await page.locator('[data-action="open-settings"]').click();
  await expect(page.locator('.ad-consent-settings legend')).toHaveText('Ads');
  await expect(page.locator('[data-action="set-ad-consent"][data-ad-consent="declined"]')).toHaveAttribute('aria-pressed', 'true');
});
