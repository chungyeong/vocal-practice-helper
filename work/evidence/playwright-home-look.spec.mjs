import { test, expect } from '@playwright/test';
import { entrancesEnded } from './entrances.mjs';

// Redesign 2026-11 §4 S2 "시안 반영" (redesign-mockups/png/Home.png), read from computed style and layout boxes at
// 390×844 in the light theme (visual language §12-1 over the 시안 colours): the white resume card with its blue button, the quiet empty line that is no field,
// white start tiles two by two with the icon above the label, recent songs in one white card of 64 px rows with a
// source icon and a plain play triangle, a white tab bar, and no gap left by an empty message line.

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

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
});

const look = (locator) => locator.evaluate((element) => {
  const style = getComputedStyle(element);
  const box = element.getBoundingClientRect();
  return {
    background: style.backgroundColor, color: style.color, radius: style.borderTopLeftRadius, border: style.borderTopColor,
    borderWidth: style.borderTopWidth, fontSize: style.fontSize, fontWeight: style.fontWeight,
    top: Math.round(box.top), left: Math.round(box.left), width: Math.round(box.width), height: Math.round(box.height), bottom: Math.round(box.bottom)
  };
});

test('draws the resume card white with its blue resume button and the 24 px title line', async ({ page }) => {
  await seed(page, { templates: [YT, FILE], last: 'yt-1' });
  await page.goto('/');
  await expect(page.locator('[data-resume-card]')).toBeVisible();
  await entrancesEnded(page);

  const title = await look(page.locator('#home-title'));
  expect({ fontSize: title.fontSize, fontWeight: title.fontWeight }).toEqual({ fontSize: '24px', fontWeight: '700' });
  const card = await look(page.locator('[data-resume-card]'));
  expect({ background: card.background, color: card.color, radius: card.radius }).toEqual({ background: 'rgb(255, 255, 255)', color: 'rgb(25, 31, 40)', radius: '20px' });
  const button = await look(page.locator('[data-action="resume-practice"]'));
  expect({ background: button.background, color: button.color, height: button.height, radius: button.radius }).toEqual({ background: 'rgb(32, 104, 232)', color: 'rgb(255, 255, 255)', height: 52, radius: '16px' });
  await expect(page.locator('[data-action="resume-practice"] svg')).toHaveCount(1);
  // The card starts right under the 60 px title line: no empty message row opens a gap above it.
  const header = await look(page.locator('.home-screen .tab-header'));
  expect(header.height).toBe(60);
  expect(card.top - header.bottom).toBeGreaterThanOrEqual(0);
  expect(card.top - header.bottom).toBeLessThanOrEqual(10);
});

test('sets the four start tiles two by two as white cards, icon above label', async ({ page }) => {
  await seed(page);
  await page.goto('/');
  const tiles = page.locator('.start-tile');
  await expect(tiles).toHaveCount(4);
  await entrancesEnded(page);

  const boxes = [];
  for (let index = 0; index < 4; index += 1) {
    boxes.push(await look(tiles.nth(index)));
  }
  for (const box of boxes) {
    expect({ background: box.background, radius: box.radius, border: box.border, borderWidth: box.borderWidth }).toEqual({ background: 'rgb(255, 255, 255)', radius: '20px', border: 'rgba(0, 0, 0, 0)', borderWidth: '1px' });
    expect(box.height).toBeGreaterThanOrEqual(80);
  }
  expect(boxes[0].top).toBe(boxes[1].top);
  expect(boxes[2].top).toBe(boxes[3].top);
  expect(boxes[2].top).toBeGreaterThan(boxes[0].bottom);
  expect(boxes[1].left).toBeGreaterThan(boxes[0].left + boxes[0].width);
  const iconAboveLabel = await tiles.evaluateAll((all) => all.every((tile) => tile.querySelector('svg').getBoundingClientRect().bottom <= tile.querySelector('span').getBoundingClientRect().top));
  expect(iconAboveLabel).toBe(true);
});

test('says where to start in a quiet line with an icon that looks like no field', async ({ page }) => {
  await seed(page);
  await page.goto('/');
  const empty = page.locator('[data-resume-empty]');
  await expect(empty).toHaveText('곡을 추가하거나 그냥 불러 보세요');
  await entrancesEnded(page);
  const box = await look(empty);
  expect({ background: box.background, borderWidth: box.borderWidth }).toEqual({ background: 'rgb(242, 244, 246)', borderWidth: '0px' });
  await expect(empty.locator('svg')).toHaveCount(1);
  await expect(page.locator('[data-resume-empty] input, input[data-resume-empty]')).toHaveCount(0);
});

test('lists recent songs in one white card of 64 px rows, each with a source icon and a plain play triangle', async ({ page }) => {
  await seed(page, { templates: [YT, FILE], last: 'yt-1' });
  await page.goto('/');
  const rows = page.locator('[data-recent-song]');
  await expect(rows).toHaveCount(2);
  await entrancesEnded(page);

  const list = await look(page.locator('.recent-songs .song-list'));
  expect({ background: list.background, radius: list.radius, border: list.border }).toEqual({ background: 'rgb(255, 255, 255)', radius: '20px', border: 'rgba(0, 0, 0, 0)' });
  for (let index = 0; index < 2; index += 1) {
    expect((await look(rows.nth(index))).height).toBe(64);
    const well = await look(rows.nth(index).locator('.song-icon'));
    expect({ background: well.background, width: well.width, height: well.height }).toEqual({ background: 'rgb(242, 244, 246)', width: 40, height: 40 });
    const play = await look(rows.nth(index).locator('.round-play'));
    expect({ background: play.background, color: play.color }).toEqual({ background: 'rgba(0, 0, 0, 0)', color: 'rgb(32, 104, 232)' });
  }
  // The source icon follows the song: the YouTube song shows the video frame, the file song the note.
  await expect(rows.nth(0).locator('.song-icon rect')).toHaveCount(1);
  await expect(rows.nth(1).locator('.song-icon circle')).toHaveCount(2);
  const seeAll = await look(page.locator('.recent-songs [data-action="open-my-songs"]'));
  expect(seeAll.color).toBe('rgb(32, 104, 232)');
});

test('puts the tab bar on white', async ({ page }) => {
  await seed(page);
  await page.goto('/');
  await expect(page.locator('[data-tab-bar]')).toBeVisible();
  expect((await look(page.locator('[data-tab-bar]'))).background).toBe('rgb(255, 255, 255)');
});

test('keeps the empty message line a rendered live region, and shows a message written into it', async ({ page }) => {
  await seed(page);
  await page.goto('/');
  const message = page.locator('.home-message');
  await expect(message).toHaveAttribute('role', 'status');
  const empty = await message.evaluate((element) => ({ boxes: element.getClientRects().length, display: getComputedStyle(element).display, height: element.getBoundingClientRect().height }));
  expect(empty).toEqual({ boxes: 1, display: 'block', height: 0 });

  await message.evaluate((element) => { element.textContent = '곡을 저장하지 못했어요.'; });
  await expect(message).toBeVisible();
  expect((await look(message)).height).toBeGreaterThan(0);
});
