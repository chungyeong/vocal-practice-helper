import { test, expect } from '@playwright/test';
import { entrancesEnded } from './entrances.mjs';

// Redesign 2026-11 §5 "연습 시트 시안 반영" (redesign-mockups/png/PracticeSettings.png, Sections.png), read from computed
// style in the Practice sheets of a YouTube song with two sections: a segmented strip with only the chosen part lit,
// fields and secondary buttons as frameless dark wells, a lit switch in the play blue, the chosen section chip in blue
// and the section card as a frameless well.

const YT = {
  id: 'yt-1', name: '밤양갱', type: 'song',
  source: { kind: 'youtube', videoId: 'dQw4w9WgXcQ', title: '밤양갱', durationSec: 180, blobKey: null },
  segment: { startSec: 40, endSec: 70, sourceDurationSec: 180 }, semitoneShift: 0, tempoRate: 1, loopCount: 3, restSeconds: 2,
  referencePitches: [], sections: [{ id: 's1', name: '후렴', startSec: 40, endSec: 70, memo: '' }, { id: 's2', name: '벌스', startSec: 10, endSec: 30, memo: '' }],
  createdAt: 1, updatedAt: 1, lastPracticedAt: 30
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
  await page.goto('/');
  await page.locator('[data-action="resume-practice"]').click();
  await expect(page.locator('[data-practice-screen]')).toBeVisible();
});

// Read in one evaluate by selector: Practice may draw its page again while it settles, which detaches a held element.
const look = (page, selector, pseudo = null) => page.evaluate(([selector, pseudo]) => {
  const style = getComputedStyle(document.querySelector(selector), pseudo);
  return { background: style.backgroundColor, border: style.borderTopColor, borderWidth: style.borderTopWidth };
}, [selector, pseudo]);

test('lights only the chosen part of a segmented strip, and draws fields as frameless wells and a lit switch in blue', async ({ page }) => {
  await page.locator('[data-action="open-practice-settings"]').click();
  await expect(page.locator('[data-sheet="practice-settings"]')).toBeVisible();
  await entrancesEnded(page);
  const sheet = '[data-sheet="practice-settings"]';
  expect((await look(page, sheet)).background).toBe('rgb(24, 32, 43)');
  expect((await look(page, `${sheet} [data-youtube-tempo]`)).background).toBe('rgb(16, 22, 31)');
  expect((await look(page, `${sheet} [data-youtube-tempo] [aria-pressed="true"]`)).background).toBe('rgb(47, 58, 75)');
  expect((await look(page, `${sheet} [data-youtube-tempo] .theme-option`)).borderWidth).toBe('0px');
  // The −/+ steppers of the repeats and the rest are frameless dark wells like the key and tempo steps (owner feedback 10).
  expect(await look(page, `${sheet} [data-action="loop-count-up"]`)).toMatchObject({ background: 'rgb(34, 43, 56)', borderWidth: '0px' });
  expect(await look(page, `${sheet} [data-action="rest-down"]`)).toMatchObject({ background: 'rgb(34, 43, 56)', borderWidth: '0px' });
  expect((await look(page, `${sheet} [data-action="toggle-reference-display"][aria-checked="true"]`, '::before')).background).toBe('rgb(91, 132, 240)');
});

test('lights the chosen section chip in blue and draws the section card as a frameless well', async ({ page }) => {
  await page.locator('[data-action="open-range-sheet"]').click();
  await expect(page.locator('[data-sheet="range"]')).toBeVisible();
  await entrancesEnded(page);
  expect(await look(page, '.section-chip[aria-pressed="true"]')).toMatchObject({ background: 'rgb(34, 48, 74)', border: 'rgb(144, 183, 255)' });
  expect(await look(page, '.section-chip[aria-pressed="false"]')).toMatchObject({ background: 'rgb(34, 43, 56)' });
  expect(await look(page, '.section-card')).toMatchObject({ background: 'rgb(34, 43, 56)', borderWidth: '0px' });
  expect((await look(page, '[data-sheet="range"] .sheet-body .button-secondary')).border).toBe('rgba(0, 0, 0, 0)');
});

test('keeps the focus ring on the chosen section chip', async ({ page }) => {
  await page.locator('[data-action="open-range-sheet"]').click();
  await expect(page.locator('[data-sheet="range"]')).toBeVisible();
  await entrancesEnded(page);
  await page.locator('.section-chip[aria-pressed="true"]').focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  const focused = await page.evaluate(() => {
    const chip = document.querySelector('.section-chip[aria-pressed="true"]');
    return { focused: chip.matches(':focus-visible'), shadow: getComputedStyle(chip).boxShadow };
  });
  expect(focused.focused).toBe(true);
  expect(focused.shadow).not.toBe('none');
});

// A YouTube song shows no recommended key chip, so one is placed in the sheet as practice-screen.ts draws a pressed one.
test('keeps the blue border of a pressed key chip among the frameless secondary buttons', async ({ page }) => {
  await page.locator('[data-action="open-practice-settings"]').click();
  await expect(page.locator('[data-sheet="practice-settings"]')).toBeVisible();
  await entrancesEnded(page);
  const borders = await page.evaluate(() => {
    const body = document.querySelector('[data-sheet="practice-settings"] .sheet-body');
    body.insertAdjacentHTML('beforeend', '<button class="button button-secondary key-chip key-chip-pressed" type="button" id="pressed-chip">−2</button><button class="button button-secondary key-chip" type="button" id="plain-chip">−2</button>');
    const border = (id) => getComputedStyle(document.getElementById(id)).borderTopColor;
    return { pressed: border('pressed-chip'), plain: border('plain-chip') };
  });
  expect(borders.plain).toBe('rgba(0, 0, 0, 0)');
  expect(borders.pressed).toBe('rgb(144, 183, 255)');
});
