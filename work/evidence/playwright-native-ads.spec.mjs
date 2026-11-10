import { test, expect } from '@playwright/test';

// Native app ads (Android, Google AdMob) 1, 5 and 10 in the production build: the web build never
// fetches the AdMob plugin chunk, and the Android path (a bridge reporting `android`) fetches it only
// after the student made the ad choice. Redesign §4 R1-5 (S12): the choice is asked in a bottom sheet on Home once
// Practice was left, also after a restart, and nothing before it fetches the plugin. The plugin's own web fallback
// answers the calls here; the native SDK is verified on the emulator.

const PLUGIN_MARKER = 'AdMob native ad bridge is not configured';

/**
 * Redesign §4 R1-5: a fresh profile opens on onboarding, and these tests start on Home, so the first load finds
 * onboarding finished (and any other settings given). The store is created as the app creates it, the settings
 * record put in the same upgrade, before the app opens it; a later load finds the store and changes nothing. A test
 * may add settings to its beforeEach's: both scripts run before the upgrade does.
 */
function seedSettings(page, settings = {}) {
  return page.addInitScript((extra) => {
    // A browser back past the app lands on about:blank, which has no store.
    if (location.protocol === 'about:') {
      return;
    }
    if (window.__seededSettings) {
      Object.assign(window.__seededSettings, extra);
      return;
    }
    const record = { id: 'app-settings', onboardingCompleted: true, ...extra };
    window.__seededSettings = record;
    const request = indexedDB.open('vocal-practice-helper', 2);
    request.addEventListener('upgradeneeded', () => {
      const database = request.result;
      for (const [name, keyPath] of [['templates', 'id'], ['blobs', 'key'], ['recordings', 'id'], ['activeRecordings', 'id'], ['appSettings', 'id']]) {
        database.createObjectStore(name, { keyPath });
      }
      database.createObjectStore('recordingChunks', { keyPath: 'id' }).createIndex('byRecordingId', 'recordingId');
      request.transaction.objectStore('appSettings').put(record);
    });
    request.addEventListener('success', () => request.result.close());
  }, settings);
}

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

const LOCALES = ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'];
const INSETS = { top: 48, bottom: 32, left: 28, right: 28 };

function useAndroidBridge(page) {
  return page.addInitScript(() => {
    window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android' };
  });
}

function adChoiceSheet(page) {
  return page.locator('[data-sheet-layer="ad-choice"]');
}

/** Opens free sing from Home and ends it with the Practice back button. */
async function visitPractice(page) {
  await page.locator('[data-action="start-free-sing"]').click();
  await expect(page.locator('[data-view="practice"]')).toBeVisible();
  await page.locator('[data-action="open-library"]').click();
  await expect(page.locator('[data-view="home"]')).toBeVisible();
}

test('never fetches the AdMob plugin in the web build', async ({ page }) => {
  await seedSettings(page);
  const pluginScripts = recordPluginScripts(page);

  await page.goto('/');
  await expect(page.locator('[data-view="home"]')).toBeVisible();
  await page.locator('[data-action="open-settings"]').click();
  await expect(page.locator('.ad-consent-settings legend')).toHaveText('Launch ad');
  await page.locator('[data-action="set-ad-consent"][data-ad-consent="accepted"]').click();
  await page.locator('[data-action="open-library"]').click();
  await expect(page.locator('[data-view="home"]')).toBeVisible();
  await visitPractice(page);
  await page.waitForLoadState('networkidle');

  expect(pluginScripts).toEqual([]);
  await expect(page.locator('[data-sheet="ad-choice"]')).toHaveCount(0);
});

test('never asks for the ad choice in the web build, with the choice unknown and Practice left before', async ({ page }) => {
  await seedSettings(page, { adConsent: 'unknown', practiceVisited: true });

  await page.goto('/');
  await expect(page.locator('[data-view="home"]')).toBeVisible();
  await expect(adChoiceSheet(page)).toHaveCount(0);
  await visitPractice(page);

  await expect(adChoiceSheet(page)).toHaveCount(0);
  await expect(page.locator('[data-action="choose-ad-consent"]')).toHaveCount(0);
});

test('asks for the ad choice on the Android path only after Practice was left, and fetches the plugin only after it', async ({ page }) => {
  await seedSettings(page);
  await useAndroidBridge(page);
  const pluginScripts = recordPluginScripts(page);

  await page.goto('/');
  await expect(page.locator('[data-view="home"]')).toBeVisible();
  await expect(adChoiceSheet(page)).toHaveCount(0);
  await page.locator('[data-action="open-settings"]').click();
  await expect(page.locator('[data-view="settings"]')).toBeVisible();
  await page.locator('[data-action="open-library"]').click();
  await page.locator('[data-action="start-free-sing"]').click();
  await expect(page.locator('[data-view="practice"]')).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(pluginScripts).toEqual([]);

  await page.locator('[data-action="open-library"]').click();

  await expect(page.locator('[data-view="home"]')).toBeVisible();
  await expect(adChoiceSheet(page)).toBeVisible();
  await expect(adChoiceSheet(page).locator('[data-action="close-sheet"]')).toHaveCount(0);
  await expect(page.locator('[data-sheet="ad-choice"] [data-privacy-policy]')).toHaveAttribute('href', 'https://vocal-drill.pages.dev/privacy/');
  await page.waitForLoadState('networkidle');
  expect(pluginScripts).toEqual([]);

  await page.locator('[data-action="choose-ad-consent"][data-ad-consent="declined"]').click();

  await expect(adChoiceSheet(page)).toBeHidden();
  await expect.poll(() => pluginScripts.length).toBe(1);
  await page.locator('[data-action="open-settings"]').click();
  await expect(page.locator('.ad-consent-settings legend')).toHaveText('Ads');
  await expect(page.locator('[data-action="set-ad-consent"][data-ad-consent="declined"]')).toHaveAttribute('aria-pressed', 'true');
});

test('asks again on Home after a restart once Practice was left, and fetches the plugin once after the choice', async ({ page }) => {
  await seedSettings(page, { practiceVisited: true });
  await useAndroidBridge(page);
  const pluginScripts = recordPluginScripts(page);

  await page.goto('/');

  await expect(adChoiceSheet(page)).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(pluginScripts).toEqual([]);
  await page.reload();
  await expect(adChoiceSheet(page)).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(pluginScripts).toEqual([]);

  await page.locator('[data-action="choose-ad-consent"][data-ad-consent="accepted"]').click();

  await expect(adChoiceSheet(page)).toBeHidden();
  await expect.poll(() => pluginScripts.length).toBe(1);
  await page.reload();
  await expect(page.locator('[data-view="home"]')).toBeVisible();
  await expect(adChoiceSheet(page)).toHaveCount(0);
});

test('keeps the ad choice sheet inside the safe area', async ({ page }) => {
  await seedSettings(page, { practiceVisited: true });
  await useAndroidBridge(page);
  await page.setViewportSize({ width: 412, height: 915 });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: INSETS });
  await page.goto('/');
  await expect(adChoiceSheet(page)).toBeVisible();

  const problems = await page.evaluate((insets) => {
    const found = [];
    for (const element of document.querySelectorAll('[data-sheet="ad-choice"] :is(h2, p, a, button)')) {
      const box = element.getBoundingClientRect();
      if (box.width <= 1 || box.height <= 1) {
        continue;
      }
      const name = `${element.tagName.toLowerCase()} "${(element.textContent ?? '').trim().slice(0, 24)}"`;
      if (box.top < insets.top - 0.5 || box.bottom > innerHeight - insets.bottom + 0.5) {
        found.push(`${name} spans ${box.top.toFixed(1)}–${box.bottom.toFixed(1)} px of a ${innerHeight} px screen`);
      }
      if (box.left < insets.left - 0.5 || box.right > innerWidth - insets.right + 0.5) {
        found.push(`${name} spans ${box.left.toFixed(1)}–${box.right.toFixed(1)} px of a ${innerWidth} px screen`);
      }
    }
    return found;
  }, INSETS);
  expect(problems).toEqual([]);
});

for (const locale of LOCALES) {
  test(`keeps the ad choice sheet title on one line at 320 px in ${locale}`, async ({ page }) => {
    await seedSettings(page, { practiceVisited: true, language: locale });
    await useAndroidBridge(page);
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto('/');
    await expect(adChoiceSheet(page)).toBeVisible();

    // Redesign §10 "320px 한 줄" with 12 px to spare, as Linux CI fonts run wider.
    const title = await page.evaluate(() => {
      const heading = document.querySelector('[data-sheet="ad-choice"] .sheet-header h2');
      const range = document.createRange();
      range.selectNodeContents(heading);
      const parent = heading.parentElement;
      const style = getComputedStyle(parent);
      const room = parent.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight);
      return {
        text: heading.textContent,
        lines: new Set(Array.from(range.getClientRects(), (rect) => Math.round(rect.top))).size,
        spare: room - range.getBoundingClientRect().width,
        overflows: heading.scrollWidth > heading.clientWidth + 0.5
      };
    });
    expect(title.lines, title.text).toBe(1);
    expect(title.overflows, title.text).toBe(false);
    expect(title.spare, title.text).toBeGreaterThanOrEqual(12);
  });
}
