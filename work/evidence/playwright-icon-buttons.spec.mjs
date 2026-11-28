import { test, expect } from '@playwright/test';
import { entrancesEnded } from './entrances.mjs';

// Redesign 2026-11 §4 "같은 역할 컴포넌트 — 아이콘 버튼" (owner decision 2026-11-22), read from computed style and layout
// boxes in the production build: every button that shows only an icon is a 44×44 px circle with its icon 24 px in the
// middle, on Home, My songs, the add-song sheet, Practice and its sheet, Settings, the range test and the warm-up.

const YT = {
  id: 'yt-1', name: '밤양갱', type: 'song',
  source: { kind: 'youtube', videoId: 'dQw4w9WgXcQ', title: '밤양갱', durationSec: 180, blobKey: null },
  segment: { startSec: 40, endSec: 70, sourceDurationSec: 180 }, semitoneShift: 0, tempoRate: 1, loopCount: 3, restSeconds: 2,
  referencePitches: [], sections: [], createdAt: 1, updatedAt: 1, lastPracticedAt: 30
};

test.beforeEach(async ({ page }) => {
  await page.route('https://i.ytimg.com/**', (route) => route.abort());
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript((template) => {
    if (location.protocol === 'about:') {
      return;
    }
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => ['ko-KR'] });
    const request = indexedDB.open('vocal-practice-helper', 3);
    request.addEventListener('upgradeneeded', () => {
      const database = request.result;
      for (const [name, keyPath] of [['templates', 'id'], ['blobs', 'key'], ['recordings', 'id'], ['activeRecordings', 'id'], ['appSettings', 'id']]) {
        database.createObjectStore(name, { keyPath });
      }
      request.transaction.objectStore('recordings').createIndex('byTemplateId', 'templateId');
      database.createObjectStore('recordingChunks', { keyPath: 'id' }).createIndex('byRecordingId', 'recordingId');
      request.transaction.objectStore('appSettings').put({ id: 'app-settings', onboardingCompleted: true });
      request.transaction.objectStore('appSettings').put({ id: 'last-practice', templateId: template.id });
      request.transaction.objectStore('templates').put(template);
    });
    request.addEventListener('success', () => request.result.close());
  }, YT);
});

/** The box of an icon button and of its icon. */
const iconButton = (page, selector) => page.locator(selector).evaluate((element) => {
  const box = element.getBoundingClientRect();
  const icon = element.querySelector('svg');
  const iconBox = icon?.getBoundingClientRect();
  return {
    width: Math.round(box.width),
    height: Math.round(box.height),
    // A circle: the corner radius is at least half the side.
    circle: parseFloat(getComputedStyle(element).borderTopLeftRadius) >= box.width / 2,
    icon: iconBox ? { width: Math.round(iconBox.width), height: Math.round(iconBox.height), centredX: Math.abs((iconBox.left + iconBox.right) / 2 - (box.left + box.right) / 2) < 1, centredY: Math.abs((iconBox.top + iconBox.bottom) / 2 - (box.top + box.bottom) / 2) < 1 } : null,
    text: (element.textContent ?? '').trim() === '' || element.querySelector('.visually-hidden') !== null
  };
});

const CIRCLE = { width: 44, height: 44, circle: true, icon: { width: 24, height: 24, centredX: true, centredY: true }, text: true };

/**
 * Reads the button until it is a circle as the rule says, and fails if it never is. Practice may draw its page again
 * while it settles, which leaves a button without a box for a moment, so one read is not enough.
 */
async function expectCircle(page, name, selector, found) {
  await expect(page.locator(selector)).toBeVisible();
  await entrancesEnded(page);
  await expect.poll(() => iconButton(page, selector), { message: name }).toEqual(CIRCLE);
  found.push(name);
}

test('draws every icon-only button as a 44 px circle with a 24 px icon in the middle', async ({ page }) => {
  const found = [];
  await page.goto('/');
  await expectCircle(page, 'Home settings', '[data-action="open-settings"]', found);
  await page.locator('[data-action="open-youtube-link-sheet"]').click();
  await expectCircle(page, 'sheet close', '[data-sheet="add-song"] [data-action="close-sheet"]', found);
  await page.reload();
  await page.locator('[data-tab-bar] [data-action="open-my-songs"]').click();
  await expectCircle(page, 'My songs add', '[data-my-songs-screen] .tab-header .icon-button', found);
  await page.locator('[data-tab-bar] [data-action="open-home"]').click();
  await page.locator('[data-action="open-settings"]').click();
  await expectCircle(page, 'Settings back', '.notebook-header > button', found);
  await page.locator('[data-action="open-range-test"]').click();
  await expectCircle(page, 'range test close', '[data-action="close-range-test"]', found);
  await page.locator('[data-action="close-range-test"]').click();
  await page.reload();
  await page.locator('[data-action="open-warmup-program"]').click();
  await expectCircle(page, 'warm-up close', '[data-action="close-warmup-program"]', found);
  await page.locator('[data-action="close-warmup-program"]').click();
  await page.reload();
  await page.locator('[data-action="resume-practice"]').click();
  await expectCircle(page, 'Practice back', '.practice-header [data-action="open-library"]', found);
  await page.locator('[data-action="open-practice-settings"]').click();
  await expectCircle(page, 'Practice sheet close', '[data-sheet="practice-settings"] [data-action="close-sheet"]', found);

  expect(found).toHaveLength(8);
});
