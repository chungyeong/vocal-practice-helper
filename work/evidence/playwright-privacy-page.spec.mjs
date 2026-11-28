import { test, expect } from '@playwright/test';

// Privacy policy page (specs/local-vocal-practice-pwa.md, "Advertisements and privacy"): the production
// build ships /privacy/, Settings links to it, and the service worker never answers it with the app shell.

const KOREAN_HEADING = 'Vocal Drill 개인정보처리방침';
const ENGLISH_HEADING = 'Vocal Drill Privacy Policy';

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
    const request = indexedDB.open('vocal-practice-helper', 3);
    request.addEventListener('upgradeneeded', () => {
      const database = request.result;
      for (const [name, keyPath] of [['templates', 'id'], ['blobs', 'key'], ['recordings', 'id'], ['activeRecordings', 'id'], ['appSettings', 'id']]) {
        database.createObjectStore(name, { keyPath });
      }
      request.transaction.objectStore('recordings').createIndex('byTemplateId', 'templateId');
      database.createObjectStore('recordingChunks', { keyPath: 'id' }).createIndex('byRecordingId', 'recordingId');
      request.transaction.objectStore('appSettings').put(record);
    });
    request.addEventListener('success', () => request.result.close());
  }, settings);
}

test.beforeEach(async ({ page }) => {
  await seedSettings(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => ['ko-KR'] });
  });
});

function recordPageProblems(page) {
  const problems = [];
  page.on('console', (message) => {
    if (message.type() === 'error') {
      problems.push(`console: ${message.text()}`);
    }
  });
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  page.on('requestfailed', (request) => problems.push(`requestfailed: ${request.url()} ${request.failure()?.errorText ?? ''}`));
  return problems;
}

async function expectPrivacyPage(page) {
  await expect(page.getByRole('heading', { level: 1, name: KOREAN_HEADING })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: ENGLISH_HEADING })).toBeVisible();
  await expect(page.locator('.app-shell')).toHaveCount(0);
  await expect(page.locator('[data-boot-screen]')).toHaveCount(0);
}

// The page's own stylesheet applies and its same-origin font finishes loading.
async function expectPrivacyStyles(page) {
  await expect.poll(() => page.evaluate(() => document.styleSheets[0]?.cssRules.length ?? 0)).toBeGreaterThan(0);
  await expect.poll(() => page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].some((font) => font.family.includes('Pretendard Variable') && font.status === 'loaded');
  })).toBe(true);
}

test('serves the bilingual privacy policy page with its stylesheet and no CSP violation', async ({ page }) => {
  const problems = recordPageProblems(page);

  const response = await page.goto('/privacy/');

  expect(response?.status()).toBe(200);
  await expectPrivacyPage(page);
  await expect(page.locator('meta[http-equiv="Content-Security-Policy"]')).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => document.styleSheets.length)).toBe(1);
  await expectPrivacyStyles(page);

  await page.locator('#privacy-ko a[href="#privacy-en"]').click();
  await expect(page).toHaveURL(/\/privacy\/#privacy-en$/);
  await page.locator('#privacy-en a[href="#privacy-ko"]').click();
  await expect(page).toHaveURL(/\/privacy\/#privacy-ko$/);
  expect(problems).toEqual([]);
});

test('opens the privacy policy page from Settings in the web build', async ({ page, context }) => {
  await page.goto('/');
  await page.locator('[data-action="open-settings"]').click();

  const link = page.locator('[data-privacy-policy]');
  await expect(link).toHaveText('개인정보처리방침');
  await expect(link).toHaveAttribute('href', '/privacy/');
  const [policy] = await Promise.all([context.waitForEvent('page'), link.click()]);
  await policy.waitForLoadState();

  await expect(policy).toHaveURL(/\/privacy\/$/);
  await expectPrivacyPage(policy);
});

test('serves the cached privacy page and stylesheet offline instead of the app shell', async ({ page, context }) => {
  await page.goto('/');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(
    () => page.evaluate(() => Boolean(navigator.serviceWorker.controller)),
    { timeout: 15_000 }
  ).toBe(true);

  // Visit the page online under service-worker control so the network-first route caches it.
  await page.goto('/privacy/');
  await expectPrivacyPage(page);
  await expectPrivacyStyles(page);
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);

  await context.setOffline(true);
  const problems = recordPageProblems(page);
  for (const path of ['/privacy/', '/privacy', '/privacy/?lang=en']) {
    await page.goto(path);
    await expectPrivacyPage(page);
    await expectPrivacyStyles(page);
  }
  expect(problems).toEqual([]);
});
