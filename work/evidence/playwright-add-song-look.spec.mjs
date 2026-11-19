import { test, expect } from '@playwright/test';
import { entrancesEnded } from './entrances.mjs';

// Redesign 2026-11 §4 S3 "곡 추가 시트 시안 반영" (redesign-mockups/png/AddSong.png), read from computed style and layout
// boxes at 390×844 and 320×640 in the light theme: the sheet's 24 px top corners, grab line and backdrop, the link field
// and its Open button on one 52 px row, the karaoke hint as a callout with an icon, and the file row with an icon well
// and a chevron.

function seed(page) {
  return page.addInitScript(() => {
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
    });
    request.addEventListener('success', () => request.result.close());
  });
}

test.use({ colorScheme: 'light' });

async function openSheet(page, width, height) {
  await page.setViewportSize({ width, height });
  await seed(page);
  await page.goto('/');
  await page.locator('[data-action="open-youtube-link-sheet"]').click();
  await expect(page.locator('[data-sheet="add-song"]')).toBeVisible();
  await entrancesEnded(page);
}

const box = (locator) => locator.evaluate((element) => {
  const rect = element.getBoundingClientRect();
  const style = getComputedStyle(element);
  return {
    top: Math.round(rect.top), bottom: Math.round(rect.bottom), left: Math.round(rect.left), right: Math.round(rect.right), height: Math.round(rect.height),
    background: style.backgroundColor, radius: style.borderTopLeftRadius, borderWidth: style.borderTopWidth
  };
});

test('draws the sheet with 24 px top corners, a grab line and a 48 % backdrop', async ({ page }) => {
  await openSheet(page, 390, 844);
  const sheet = page.locator('[data-sheet="add-song"]');
  expect((await box(sheet)).radius).toBe('24px');
  const grab = await sheet.evaluate((element) => {
    const style = getComputedStyle(element, '::before');
    return { content: style.content, width: style.width, height: style.height };
  });
  expect(grab).toEqual({ content: '""', width: '40px', height: '4px' });
  const backdrop = await page.locator('[data-sheet-layer="add-song"] .sheet-backdrop').evaluate((element) => {
    const style = getComputedStyle(element);
    return { background: style.backgroundColor, opacity: style.opacity };
  });
  expect(backdrop).toEqual({ background: 'rgb(16, 22, 31)', opacity: '0.48' });
});

for (const [width, height] of [[390, 844], [320, 640]]) {
  test(`puts the link field and Open on one 52 px row at ${width} px`, async ({ page }) => {
    await openSheet(page, width, height);
    const field = await box(page.locator('[data-sheet="add-song"] input[name="youtube-link"]'));
    const open = await box(page.locator('[data-sheet="add-song"] [data-action="open-youtube-link"]'));
    expect(field.height).toBe(52);
    expect(open.height).toBe(52);
    expect(open.top).toBe(field.top);
    expect(open.left).toBeGreaterThan(field.right);
    expect(field.right - field.left).toBeGreaterThan(150);
    expect({ background: field.background, radius: field.radius }).toEqual({ background: 'rgb(246, 245, 241)', radius: '14px' });
    expect({ background: open.background, borderWidth: open.borderWidth }).toEqual({ background: 'rgb(255, 255, 255)', borderWidth: '1px' });
  });
}

test('shows the karaoke hint as a callout with an icon and the file as a row with an icon well and a chevron', async ({ page }) => {
  await openSheet(page, 390, 844);
  const hint = page.locator('[data-sheet="add-song"] [data-karaoke-hint]');
  await expect(hint).toHaveText('노래방 공식 채널 영상은 대부분 다른 앱에서 재생이 막혀 있어요');
  await expect(hint.locator('svg')).toHaveCount(1);
  expect((await box(hint)).background).toBe('rgb(246, 245, 241)');

  const file = page.locator('[data-sheet="add-song"] [data-action="pick-song-file"]');
  const row = await box(file);
  expect(row.height).toBe(64);
  expect(row.background).toBe('rgba(0, 0, 0, 0)');
  const well = await box(file.locator('.song-icon'));
  expect({ height: well.height, background: well.background }).toEqual({ height: 44, background: 'rgb(240, 238, 232)' });
  await expect(file.locator('.sheet-option-chevron')).toHaveCount(1);
  await expect(file).toHaveText('내 파일 고르기');
});
