import { test, expect } from '@playwright/test';
import { entrancesEnded } from './entrances.mjs';

// Redesign 2026-11 §5 "시안 반영" (redesign-mockups/png/Main.png, PracticeFile.png), read from computed style on the
// Practice page of a YouTube song: the near-black page, the lane on a lighter card without a frame, the A and B
// handles as small white tags, the A and B buttons as quiet times, the bottom bar on its own ground and the
// light-blue play button, in the light and the dark theme alike.

const YT = {
  id: 'yt-1', name: '밤양갱', type: 'song',
  source: { kind: 'youtube', videoId: 'dQw4w9WgXcQ', title: '밤양갱', durationSec: 180, blobKey: null },
  segment: { startSec: 40, endSec: 70, sourceDurationSec: 180 }, semitoneShift: 0, tempoRate: 1, loopCount: 3, restSeconds: 2,
  referencePitches: [], sections: [{ id: 's1', name: '후렴', startSec: 40, endSec: 70, memo: '' }], createdAt: 1, updatedAt: 1, lastPracticedAt: 30
};
const FILE = {
  id: 'f-1', name: '너의 모든 순간', type: 'song',
  source: { name: 'a.mp3', mimeType: 'audio/mpeg', durationSec: 120, sizeBytes: 10, decodeStatus: 'ready', blobKey: 'f-1:source' },
  segment: null, semitoneShift: -3, loopCount: 3, restSeconds: 2, referencePitches: [], sections: [], createdAt: 1, updatedAt: 1, lastPracticedAt: 20
};

function seed(page, { templates = [], last = null } = {}) {
  return page.addInitScript(([templates, last]) => {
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
      if (last) {
        request.transaction.objectStore('appSettings').put({ id: 'last-practice', templateId: last });
      }
      for (const template of templates) {
        request.transaction.objectStore('templates').put(template);
      }
    });
    request.addEventListener('success', () => request.result.close());
  }, [templates, last]);
}

// Read in one evaluate by selector: Practice may draw its page again while it settles, which detaches a held element.
const look = (page, selector) => page.evaluate((selector) => {
  const style = getComputedStyle(document.querySelector(selector));
  return { background: style.backgroundColor, color: style.color, borderWidth: style.borderTopWidth, radius: style.borderTopLeftRadius };
}, selector);

test.beforeEach(async ({ page }) => {
  await page.route('https://i.ytimg.com/**', (route) => route.abort());
});

for (const colorScheme of ['light', 'dark']) {
  test.describe(`${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test('draws Practice near-black with the lane on a card, quiet A/B times, tagged handles and a light-blue play button', async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await seed(page, { templates: [YT], last: 'yt-1' });
      await page.goto('/');
      await page.locator('[data-action="resume-practice"]').click();
      await expect(page.locator('[data-practice-screen]')).toBeVisible();
      await entrancesEnded(page);

      // Redesign §12-6: the stage is #0E1116 in both themes.
      expect((await look(page, '.app-shell')).background).toBe('rgb(14, 17, 22)');
      expect(await look(page, '.practice-lane')).toMatchObject({ background: 'rgb(24, 32, 43)', borderWidth: '0px', radius: '20px' });
      expect((await look(page, '[data-practice-transport]')).background).toBe('rgb(21, 28, 38)');
      expect((await look(page, '[data-action="toggle-playback"]')).background).toBe('rgb(91, 132, 240)');
      for (const edge of ['start', 'end']) {
        expect(await look(page, `[data-action="tap-range-${edge}"]`)).toMatchObject({ background: 'rgba(0, 0, 0, 0)', borderWidth: '0px' });
      }
      // Read in one evaluate by selector: a handle the screen redraws between a locator's query and its read is detached
      // there, and a detached element has no computed style.
      const tags = await page.evaluate(() => Array.from(document.querySelectorAll('[data-range-handle]'), (handle) => {
        const style = getComputedStyle(handle, '::after');
        return { content: style.content, background: style.backgroundColor };
      }));
      // A sits just before its edge and B just after its own, so they never cover each other on a short range.
      const sides = await page.evaluate(() => Array.from(document.querySelectorAll('[data-range-handle]'), (handle) => {
        const box = handle.getBoundingClientRect();
        const centre = box.left + box.width / 2;
        const tag = getComputedStyle(handle, '::after');
        const left = box.left + box.width / 2 + Number.parseFloat(tag.marginLeft);
        return { endsAtCentre: Math.abs(left + Number.parseFloat(tag.width) - centre) < 1, startsAtCentre: Math.abs(left - centre) < 1 };
      }));
      expect(sides).toEqual([{ endsAtCentre: true, startsAtCentre: false }, { endsAtCentre: false, startsAtCentre: true }]);
      // The tags take the light text colour of Practice.
      const text = (await look(page, '[data-practice-title]')).color;
      expect(tags).toEqual([{ content: '"A"', background: text }, { content: '"B"', background: text }]);
    });
  });
}

test('keeps the B button inside the screen at 320 px when the system text is large', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await seed(page, { templates: [YT], last: 'yt-1' });
  await page.goto('/');
  await page.locator('[data-action="resume-practice"]').click();
  await expect(page.locator('[data-practice-screen]')).toBeVisible();
  // Android WebView scales rem with the system text size; 150 % stands for a large one.
  await page.evaluate(() => { document.documentElement.style.fontSize = '150%'; });
  await entrancesEnded(page);
  const right = await page.evaluate(() => document.querySelector('[data-action="tap-range-end"]').getBoundingClientRect().right);
  expect(right).toBeLessThanOrEqual(320);
});
