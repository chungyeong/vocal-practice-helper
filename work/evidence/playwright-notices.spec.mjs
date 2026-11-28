import { test, expect } from '@playwright/test';
import { entrancesEnded } from './entrances.mjs';

// Redesign 2026-11 §4 "같은 역할 컴포넌트 — 안내 문장과 메시지" (owner decision 2026-11-22), read from computed style in
// the production build: every grey hint sentence is 13 px and every error or status message 14 px. A message line is in
// the page before it says anything, so its size is read empty too. tests/ui/notice-styles.test.ts keeps the style sheet
// to one rule for each.

const HINTS = ['sheet-hint', 'sheet-callout', 'youtube-panel-hint', 'practice-media-hint', 'take-guide-none', 'range-hint', 'range-record-note', 'warmup-step-hint', 'warmup-stop-hint', 'warmup-earphones', 'onboarding-earphone', 'onboarding-option-note'];
const MESSAGES = ['home-message', 'my-songs-message', 'practice-message', 'sheet-message', 'sheet-pending', 'youtube-panel-message', 'take-guide-message', 'take-guide-saved', 'practice-range-message', 'range-message', 'warmup-message', 'onboarding-message', 'onboarding-denied', 'result-message', 'settings-message'];

const YT = {
  id: 'yt-1', name: '밤양갱', type: 'song',
  source: { kind: 'youtube', videoId: 'dQw4w9WgXcQ', title: '밤양갱', durationSec: 180, blobKey: null },
  segment: { startSec: 40, endSec: 70, sourceDurationSec: 180 }, semitoneShift: 0, tempoRate: 1, loopCount: 3, restSeconds: 2,
  referencePitches: [], sections: [], createdAt: 1, updatedAt: 1, lastPracticedAt: 30
};

function seed(page, { onboarded }) {
  return page.addInitScript(([template, onboarded]) => {
    if (location.protocol === 'about:') {
      return;
    }
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => ['ko-KR'] });
    if (!onboarded) {
      return;
    }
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
  }, [YT, onboarded]);
}

/** The computed type size of every hint and message the page holds, by class. */
const sizes = (page, where) => page.evaluate(([where, hints, messages]) => {
  const found = [];
  for (const [kind, names] of [['hint', hints], ['message', messages]]) {
    for (const name of names) {
      for (const element of document.querySelectorAll(`.${name}`)) {
        found.push({ where, kind, name, fontSize: getComputedStyle(element).fontSize });
      }
    }
  }
  return found;
}, [where, HINTS, MESSAGES]);

test.use({ viewport: { width: 390, height: 844 }, colorScheme: 'light' });

test.beforeEach(async ({ page }) => {
  await page.route('https://i.ytimg.com/**', (route) => route.abort());
});

test('sets every hint sentence at 13 px and every message at 14 px across the app', async ({ page, browser }) => {
  await seed(page, { onboarded: true });
  const found = [];
  const read = async (where) => {
    await entrancesEnded(page);
    found.push(...await sizes(page, where));
  };

  await page.goto('/');
  await expect(page.locator('[data-resume-card]')).toBeVisible();
  await read('Home');
  await page.locator('[data-action="open-youtube-link-sheet"]').click();
  await expect(page.locator('[data-karaoke-hint]')).toBeVisible();
  await read('add-song sheet');
  await page.reload();
  await page.locator('[data-tab-bar] [data-action="open-my-songs"]').click();
  await expect(page.locator('[data-my-songs-screen]')).toBeVisible();
  await read('My songs');
  await page.locator('[data-tab-bar] [data-action="open-home"]').click();
  await page.locator('[data-action="open-warmup-program"]').click();
  await expect(page.locator('[data-action="close-warmup-program"]')).toBeVisible();
  await read('warm-up');
  await page.locator('[data-action="close-warmup-program"]').click();
  await page.locator('[data-action="open-settings"]').click();
  await expect(page.locator('[data-saved-recordings]')).toBeVisible();
  await read('Settings');
  await page.locator('[data-action="open-range-test"]').click();
  await expect(page.locator('[data-action="close-range-test"]')).toBeVisible();
  await read('range test');
  await page.locator('[data-action="close-range-test"]').click();
  await page.reload();
  await page.locator('[data-action="resume-practice"]').click();
  await expect(page.locator('[data-practice-screen]')).toBeVisible();
  await page.locator('[data-action="open-practice-settings"]').click();
  await expect(page.locator('[data-sheet="practice-settings"]')).toBeVisible();
  await read('Practice settings sheet');

  // A new context has its own store, so the app opens on onboarding.
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'light' });
  const fresh = await context.newPage();
  await seed(fresh, { onboarded: false });
  await fresh.goto('/');
  await expect(fresh.locator('[data-action="onboarding-next"]')).toBeVisible();
  await entrancesEnded(fresh);
  found.push(...await sizes(fresh, 'onboarding'));
  await context.close();

  const wrong = found.filter((entry) => entry.fontSize !== (entry.kind === 'hint' ? '13px' : '14px'));
  expect(wrong).toEqual([]);
  // The screens above hold at least these, so a renamed class cannot leave the check reading nothing.
  const seen = new Set(found.map((entry) => entry.name));
  for (const name of ['sheet-hint', 'sheet-callout', 'range-hint', 'warmup-earphones', 'home-message', 'my-songs-message', 'practice-message', 'settings-message', 'range-message', 'warmup-message', 'onboarding-message']) {
    expect(seen.has(name), name).toBe(true);
  }
});
