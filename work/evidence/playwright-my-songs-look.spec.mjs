import { test, expect } from '@playwright/test';
import { entrancesEnded } from './entrances.mjs';

// Redesign 2026-11 §4 S7 "시안 반영" (redesign-mockups/png/MySongs.png), read from computed style and layout boxes in
// the light theme: the 24 px title with its muted count line, no gap under the title line, the songs in one white card
// of 64 px rows with a source icon well and a source pill, an open song's sections as rows with an accent bar and a play
// triangle, and an empty list said in a quiet well.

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

test.use({ colorScheme: 'light' });

const look = (locator) => locator.evaluate((element) => {
  const style = getComputedStyle(element);
  const box = element.getBoundingClientRect();
  return {
    background: style.backgroundColor, color: style.color, radius: style.borderTopLeftRadius, border: style.borderTopColor,
    fontSize: style.fontSize, fontWeight: style.fontWeight,
    top: Math.round(box.top), width: Math.round(box.width), height: Math.round(box.height), bottom: Math.round(box.bottom)
  };
});

async function openMySongs(page, { templates = [], width = 390, height = 844 } = {}) {
  await page.setViewportSize({ width, height });
  await seed(page, { templates });
  await page.goto('/');
  await page.locator('[data-tab-bar] [data-action="open-my-songs"]').click();
  await expect(page.locator('[data-my-songs-screen]')).toBeVisible();
  await entrancesEnded(page);
}

test.beforeEach(async ({ page }) => {
  await page.route('https://i.ytimg.com/**', (route) => route.abort());
});

test('sets the 26 px title with its muted count line, and the list right under the title line', async ({ page }) => {
  await openMySongs(page, { templates: [YT, FILE] });
  const title = await look(page.locator('#my-songs-title > span:first-child'));
  expect({ fontSize: title.fontSize, fontWeight: title.fontWeight }).toEqual({ fontSize: '26px', fontWeight: '700' });
  const meta = page.locator('#my-songs-title .tab-title-meta');
  await expect(meta).toHaveText('2곡 · 최근 연습 순');
  expect(await look(meta)).toMatchObject({ fontSize: '13px', fontWeight: '400', color: 'rgb(78, 89, 104)' });
  const header = await look(page.locator('.my-songs-screen .tab-header'));
  const list = await look(page.locator('[data-song-list]'));
  expect(list.top - header.bottom).toBeGreaterThanOrEqual(0);
  expect(list.top - header.bottom).toBeLessThanOrEqual(10);
});

test('lists the songs in one white card of 64 px rows with a 48 px source icon well and a source pill', async ({ page }) => {
  await openMySongs(page, { templates: [YT, FILE] });
  const list = await look(page.locator('[data-song-list]'));
  expect({ background: list.background, radius: list.radius, border: list.border }).toEqual({ background: 'rgb(255, 255, 255)', radius: '20px', border: 'rgba(0, 0, 0, 0)' });
  const rows = page.locator('[data-song-row] [data-action="toggle-song-row"]');
  await expect(rows).toHaveCount(2);
  for (let index = 0; index < 2; index += 1) {
    expect((await look(rows.nth(index))).height).toBe(64);
    expect(await look(rows.nth(index).locator('.song-icon'))).toMatchObject({ width: 48, height: 48, background: 'rgb(242, 244, 246)' });
  }
  // The YouTube song shows the video frame and a blue pill; the file song the note and a grey pill.
  await expect(rows.nth(0).locator('.song-icon rect')).toHaveCount(1);
  await expect(rows.nth(1).locator('.song-icon circle')).toHaveCount(2);
  expect((await look(rows.nth(0).locator('[data-source-badge]'))).color).toBe('rgb(32, 104, 232)');
  expect((await look(rows.nth(1).locator('[data-source-badge]'))).color).not.toBe('rgb(32, 104, 232)');
  // Redesign §12-1: the file pill is grey, the YouTube pill blue.
  expect(await look(rows.nth(1).locator('[data-source-badge]'))).toMatchObject({ background: 'rgb(242, 244, 246)', color: 'rgb(78, 89, 104)' });
  expect((await look(rows.nth(0).locator('[data-source-badge]'))).background).toBe('rgb(232, 243, 255)');
});

test('shows an open song\'s sections as rows with an accent bar and a play triangle on a quiet ground', async ({ page }) => {
  await openMySongs(page, { templates: [YT, FILE] });
  await page.locator('[data-song-row="yt-1"] [data-action="toggle-song-row"]').click();
  await expect(page.locator('[data-song-detail]')).toBeVisible();
  expect((await look(page.locator('[data-song-detail]'))).background).toBe('rgb(242, 244, 246)');
  const section = page.locator('[data-action="open-section"]');
  await expect(section).toHaveCount(1);
  expect(await look(section)).toMatchObject({ background: 'rgba(0, 0, 0, 0)', height: 52 });
  expect(await look(section.locator('.detail-row-bar'))).toMatchObject({ width: 3, height: 28, background: 'rgb(32, 104, 232)' });
  expect((await look(section.locator('.detail-row-play'))).color).toBe('rgb(32, 104, 232)');
  await expect(section.locator('[data-section-name]')).toHaveText('후렴');
});

// Redesign §12-6: only the weights 400, 600 and 700 are used (the count line is 400), and no kicker line is drawn.
test('uses only the weights 400, 600 and 700 and draws no kicker line in My songs', async ({ page }) => {
  await openMySongs(page, { templates: [YT, FILE] });
  await page.locator('[data-song-row="yt-1"] [data-action="toggle-song-row"]').click();
  await expect(page.locator('[data-song-detail]')).toBeVisible();
  const weights = await page.evaluate(() => [...new Set(Array.from(document.querySelectorAll('.app-shell, .app-shell *'), (element) => getComputedStyle(element).fontWeight))].sort());
  expect(weights.filter((weight) => !['400', '600', '700'].includes(weight))).toEqual([]);
  expect(await page.locator('.kicker').count()).toBe(0);
});

test('says an empty list in a white plane', async ({ page }) => {
  await openMySongs(page);
  const empty = await look(page.locator('[data-my-songs-empty]'));
  expect(empty.background).toBe('rgb(255, 255, 255)');
  expect(empty.height).toBeGreaterThanOrEqual(56);
});

test('keeps the title and its count line on one line at 320 px', async ({ page }) => {
  await openMySongs(page, { templates: [YT, FILE], width: 320, height: 640 });
  const title = page.locator('#my-songs-title');
  // Each part keeps one line box, and the count sits within the line box of the title.
  const parts = await title.evaluate((element) => Array.from(element.children).map((part) => ({ boxes: part.getClientRects().length, top: part.getBoundingClientRect().top, bottom: part.getBoundingClientRect().bottom })));
  expect(parts.map((part) => part.boxes)).toEqual([1, 1]);
  expect(parts[1].top).toBeGreaterThanOrEqual(parts[0].top);
  expect(parts[1].bottom).toBeLessThanOrEqual(parts[0].bottom + 1);
  expect(await title.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
});

test('keeps the rename field the full width of its row', async ({ page }) => {
  await openMySongs(page, { templates: [YT, FILE] });
  await page.locator('[data-song-row="yt-1"] [data-action="toggle-song-row"]').click();
  await page.locator('[data-action="rename-song"]').click();
  const field = page.locator('[data-song-row="yt-1"] input[name="song-name"]');
  await expect(field).toBeVisible();
  const row = await look(page.locator('[data-song-row="yt-1"]'));
  // The row has 14 px of padding on each side; the field takes the rest.
  expect((await look(field)).width).toBeGreaterThanOrEqual(row.width - 2 * 14 - 2);
});

test('draws the focus ring of a song row inside the card, which clips its corners', async ({ page }) => {
  await openMySongs(page, { templates: [YT, FILE] });
  await page.locator('[data-song-row="yt-1"] [data-action="toggle-song-row"]').focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  const shadow = await page.locator('[data-song-row="yt-1"] [data-action="toggle-song-row"]').evaluate((element) => getComputedStyle(element).boxShadow);
  expect(shadow).toContain('inset');
});

test('puts the empty list right under the title line', async ({ page }) => {
  await openMySongs(page);
  const header = await look(page.locator('.my-songs-screen .tab-header'));
  const empty = await look(page.locator('[data-my-songs-empty]'));
  expect(empty.top - header.bottom).toBeGreaterThanOrEqual(0);
  expect(empty.top - header.bottom).toBeLessThanOrEqual(10);
});
