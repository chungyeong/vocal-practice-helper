import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

// Redesign 2026-11 §7 "R2-3 구현 기준" 지금 상태: the production build of the REAL list (playwright.real.config.ts builds
// into dist-e2e-real with public/catalog/mr-catalog.json as the repository holds it). Nothing here serves or fakes the
// list: the entry shows because the build found the file, the file comes from the preview server, and a row without a
// video opens the YouTube search, whose address is answered by a route so that no request leaves the machine.

const LIST_TEXT = readFileSync(new URL('../../public/catalog/mr-catalog.json', import.meta.url), 'utf8');
const LIST = JSON.parse(LIST_TEXT);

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
  // Every request off the machine fails, the YouTube search page apart, which is answered here.
  await page.context().route((url) => url.hostname !== '127.0.0.1', (route) => route.abort());
  await page.context().route('https://www.youtube.com/results**', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>results</title>' }));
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

test('opens the list screen with a row for each song of the file the build holds, read from the server', async ({ page }) => {
  const answered = page.waitForResponse((response) => new URL(response.url()).pathname === '/catalog/mr-catalog.json');
  await openList(page);

  const response = await answered;
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toContain('application/json');
  expect(await response.text()).toBe(LIST_TEXT);
  const rows = page.locator('[data-sheet="add-song"] [data-mr-catalog-row]');
  await expect(rows).toHaveCount(LIST.items.length);
  await expect(page.locator('[data-sheet="add-song"] [data-mr-catalog-title]').first()).toHaveText(LIST.items[0].title);
  await expect(page.locator('[data-sheet="add-song"] [data-mr-catalog-title]').last()).toHaveText(LIST.items.at(-1).title);
});

test('opens the YouTube search of a song without a video outside the app, and adds nothing', async ({ page }) => {
  await openList(page);
  const index = LIST.items.findIndex((item) => item.videoId === undefined);
  expect(index, 'the list holds a song without a video').toBeGreaterThanOrEqual(0);

  const [popup] = await Promise.all([page.waitForEvent('popup'), page.locator('[data-sheet="add-song"] [data-mr-catalog-row]').nth(index).click()]);
  await popup.waitForLoadState();

  // Written out here, not taken from the app's own function: the address is what the owner's phone opens.
  const { title, artist } = LIST.items[index];
  expect(artist, 'the song has an artist').not.toBe('');
  expect(popup.url()).toBe(`https://www.youtube.com/results?search_query=${encodeURIComponent(`${title} ${artist} MR`)}`);
  await expect(page.locator('[data-view="home"]')).toBeVisible();
  await expect(page.locator('[data-sheet-layer="add-song"]')).toBeVisible();
});
