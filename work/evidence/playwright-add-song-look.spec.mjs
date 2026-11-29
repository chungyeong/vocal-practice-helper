import { test, expect } from '@playwright/test';
import { entrancesEnded } from './entrances.mjs';

// Redesign 2026-11 §4 S3 "곡 추가 시트 시안 반영" (redesign-mockups/png/AddSong.png), read from computed style and layout
// boxes at 390×844 and 320×640 in the light theme: the sheet's 24 px top corners, grab line and backdrop, the link field
// and its Open button on one 44 px row, the karaoke hint as a callout with an icon, and the rows with a bare tertiary
// icon (§12-6) and a chevron.

function seed(page, language) {
  return page.addInitScript((language) => {
    if (location.protocol === 'about:') {
      return;
    }
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => [language] });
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
  }, language);
}

test.use({ colorScheme: 'light' });

async function openSheet(page, width, height, language = 'ko-KR') {
  await page.setViewportSize({ width, height });
  await seed(page, language);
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
    background: style.backgroundColor, color: style.color, radius: style.borderTopLeftRadius, borderWidth: style.borderTopWidth, borderColor: style.borderTopColor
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
  // Redesign §4 "같은 역할 컴포넌트" (owner decision 2026-11-22): the row is 44 px like every field and secondary button, not
  // the mockup's 52 px.
  test(`puts the link field and Open on one 44 px row at ${width} px`, async ({ page }) => {
    await openSheet(page, width, height);
    const field = await box(page.locator('[data-sheet="add-song"] input[name="youtube-link"]'));
    const open = await box(page.locator('[data-sheet="add-song"] [data-action="open-youtube-link"]'));
    expect(field.height).toBe(44);
    expect(open.height).toBe(44);
    expect(open.top).toBe(field.top);
    expect(open.left).toBeGreaterThan(field.right);
    expect(field.right - field.left).toBeGreaterThan(150);
    expect({ background: field.background, radius: field.radius }).toEqual({ background: 'rgb(242, 244, 246)', radius: '12px' });
    // Redesign §12-6: Open is a secondary button with no drawn edge.
    expect({ background: open.background, color: open.color }).toEqual({ background: 'rgb(232, 243, 255)', color: 'rgb(27, 100, 218)' });
    expect(open.borderWidth === '0px' || open.borderColor === 'rgba(0, 0, 0, 0)').toBe(true);
  });
}

test('shows the karaoke hint as a callout with an icon and the rows with a bare tertiary icon and a chevron', async ({ page }) => {
  await openSheet(page, 390, 844);
  const hint = page.locator('[data-sheet="add-song"] [data-karaoke-hint]');
  await expect(hint).toHaveText('노래방 공식 채널 영상은 대부분 다른 앱에서 재생이 막혀 있어요');
  await expect(hint.locator('svg')).toHaveCount(1);
  expect((await box(hint)).background).toBe('rgb(242, 244, 246)');

  const file = page.locator('[data-sheet="add-song"] [data-action="pick-song-file"]');
  const row = await box(file);
  expect(row.height).toBe(64);
  expect(row.background).toBe('rgba(0, 0, 0, 0)');
  await expect(file.locator('.sheet-option-chevron')).toHaveCount(1);
  await expect(file).toHaveText('내 파일 고르기');
  // Redesign §12-6: no colour well; the icon is a bare 24 px line icon in tertiary ink.
  expect(await optionIcons(page)).toEqual(Array(2).fill({ background: 'rgba(0, 0, 0, 0)', color: 'rgb(139, 149, 161)', glyph: 24 }));
});

// The icon of each option row of the sheet: its own ground, its ink and the size of the glyph inside it.
const optionIcons = (page) => page.locator('[data-sheet="add-song"] .sheet-option .song-icon').evaluateAll((all) => all.map((icon) => {
  const style = getComputedStyle(icon);
  const glyph = icon.querySelector('svg').getBoundingClientRect();
  return { background: style.backgroundColor, color: style.color, glyph: Math.round(glyph.width) === Math.round(glyph.height) ? Math.round(glyph.width) : -1 };
}));

test.describe('dark theme', () => {
  test.use({ colorScheme: 'dark' });

  test('draws the icons of the sheet rows bare in the dark tertiary ink', async ({ page }) => {
    await openSheet(page, 390, 844);
    expect(await optionIcons(page)).toEqual(Array(2).fill({ background: 'rgba(0, 0, 0, 0)', color: 'rgb(139, 139, 150)', glyph: 24 }));
  });

  test('darkens the screen behind the sheet rather than lightening it', async ({ page }) => {
    await openSheet(page, 390, 844);
    const backdrop = await page.locator('[data-sheet-layer="add-song"] .sheet-backdrop').evaluate((element) => getComputedStyle(element).backgroundColor);
    expect(backdrop).toBe('rgb(16, 22, 31)');
  });
});

// Each option row shows its whole name at 320 px in every language, never cut (the one-line check is in
// playwright-mr-catalog.spec.mjs for the entry).
for (const language of ['ko-KR', 'en-US', 'ja-JP', 'zh-CN', 'zh-TW', 'es-ES']) {
  test(`shows the whole name of each option row at 320 px in ${language}`, async ({ page }) => {
    await openSheet(page, 320, 640, language);
    await expect(page.locator('html')).toHaveAttribute('lang', language.startsWith('zh') ? language : language.slice(0, 2));
    const labels = page.locator('[data-sheet="add-song"] .sheet-option-label');
    await expect(labels).toHaveCount(2);
    const cut = await labels.evaluateAll((all) => all.filter((label) => label.scrollWidth > label.clientWidth || label.scrollHeight > label.clientHeight || label.getBoundingClientRect().right > label.closest('.sheet-option').getBoundingClientRect().right).map((label) => `${label.textContent} ${label.scrollWidth}/${label.clientWidth}`));
    expect(cut).toEqual([]);
  });
}
