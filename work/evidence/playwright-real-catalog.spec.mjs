import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

// Redesign 2026-11 §7 "R2-3 구현 기준" 지금 상태: the production build of the REAL list (playwright.real.config.ts builds
// into dist-e2e-real with public/catalog/mr-catalog.json as the repository holds it). Nothing here serves or fakes the
// list: the entry shows because the build found the file, the file comes from the preview server, and only the songs
// with a video are listed (owner feedback 2026-11-22). No request leaves the machine.

const LIST_TEXT = readFileSync(new URL('../../public/catalog/mr-catalog.json', import.meta.url), 'utf8');
const LIST = JSON.parse(LIST_TEXT);
const LINKED = LIST.items.filter((item) => item.videoId !== undefined);

/** The app's store as the app creates it, filled before the app opens it: onboarding finished, the ad choice made. */
function seedStore(page) {
  return page.addInitScript(() => {
    if (location.protocol === 'about:' || window.__seeded) {
      return;
    }
    window.__seeded = true;
    const request = indexedDB.open('vocal-practice-helper', 3);
    request.addEventListener('upgradeneeded', () => {
      const database = request.result;
      for (const [name, keyPath] of [['templates', 'id'], ['blobs', 'key'], ['recordings', 'id'], ['activeRecordings', 'id'], ['appSettings', 'id']]) {
        database.createObjectStore(name, { keyPath });
      }
      request.transaction.objectStore('recordings').createIndex('byTemplateId', 'templateId');
      database.createObjectStore('recordingChunks', { keyPath: 'id' }).createIndex('byRecordingId', 'recordingId');
      request.transaction.objectStore('appSettings').put({ id: 'app-settings', onboardingCompleted: true, adConsent: 'accepted', practiceVisited: true });
    });
    request.addEventListener('success', () => request.result.close());
  });
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => ['ko-KR'] });
  });
  // Every request off the machine fails.
  await page.context().route((url) => url.hostname !== '127.0.0.1', (route) => route.abort());
  await seedStore(page);
});

async function openList(page) {
  await page.goto('/');
  await page.locator('[data-action="open-youtube-link-sheet"]').click();
  await page.locator('[data-sheet="add-song"] [data-action="open-mr-catalog"]').click();
  await expect(page.locator('[data-sheet="add-song"] [data-mr-catalog-row]').first()).toBeVisible();
}

test('shows "인기곡 MR에서 고르기" in the add-song sheet of the build of the real list', async ({ page }) => {
  await page.goto('/');
  await page.locator('[data-action="open-youtube-link-sheet"]').click();

  await expect(page.locator('[data-sheet="add-song"] [data-action="open-mr-catalog"]')).toContainText('인기곡 MR에서 고르기');
});

test('opens the list screen with a row for each song with a video of the file the build holds, read from the server', async ({ page }) => {
  const answered = page.waitForResponse((response) => new URL(response.url()).pathname === '/catalog/mr-catalog.json');
  await openList(page);

  const response = await answered;
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toContain('application/json');
  expect(await response.text()).toBe(LIST_TEXT);
  const rows = page.locator('[data-sheet="add-song"] [data-mr-catalog-row]');
  expect(LINKED.length, 'the list holds songs with a video').toBeGreaterThan(0);
  await expect(rows).toHaveCount(LINKED.length);
  await expect(page.locator('[data-sheet="add-song"] [data-mr-catalog-title]').first()).toHaveText(LINKED[0].title);
  await expect(page.locator('[data-sheet="add-song"] [data-mr-catalog-title]').last()).toHaveText(LINKED.at(-1).title);
});

test('leaves the songs without a video out of the list', async ({ page }) => {
  await openList(page);
  const titles = await page.locator('[data-sheet="add-song"] [data-mr-catalog-title]').allTextContents();

  expect(titles).toEqual(LINKED.map((item) => item.title));
  await expect(page.locator('[data-sheet="add-song"] [data-mr-catalog-list] a')).toHaveCount(0);
});
