import { test, expect } from '@playwright/test';
import { Buffer } from 'node:buffer';

// Redesign §5-5 R1-3, range sheet: a section name or memo is saved when the input ends, and a press or Tab that ends
// it still acts where it lands (a chip selects, delete asks, the focus reaches the next field). A drag of a range
// handle goes on across a redraw of Practice and saves once on release, so a later move never moves the range.
/**
 * Redesign §4 R1-5: a fresh profile opens on onboarding, and these tests start on Home, so the first load finds
 * onboarding finished (and any other settings given). The store is created as the app creates it, the settings
 * record put in the same upgrade, before the app opens it; a later load finds the store and changes nothing. A test
 * may add settings to its beforeEach's: both scripts run before the upgrade does.
 */
function seedSettings(page, settings = {}) {
  return page.addInitScript((extra) => {
    // A browser back past the app lands on about:blank, which has no store.
    if (location.protocol === 'about:') {
      return;
    }
    if (window.__seededSettings) {
      Object.assign(window.__seededSettings, extra);
      return;
    }
    const record = { id: 'app-settings', onboardingCompleted: true, ...extra };
    window.__seededSettings = record;
    const request = indexedDB.open('vocal-practice-helper', 3);
    request.addEventListener('upgradeneeded', () => {
      const database = request.result;
      for (const [name, keyPath] of [['templates', 'id'], ['blobs', 'key'], ['recordings', 'id'], ['activeRecordings', 'id'], ['appSettings', 'id']]) {
        database.createObjectStore(name, { keyPath });
      }
      request.transaction.objectStore('recordings').createIndex('byTemplateId', 'templateId');
      database.createObjectStore('recordingChunks', { keyPath: 'id' }).createIndex('byRecordingId', 'recordingId');
      request.transaction.objectStore('appSettings').put(record);
    });
    request.addEventListener('success', () => request.result.close());
  }, settings);
}

test.beforeEach(async ({ page }) => {
  await seedSettings(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => ['ko-KR'] });
  });
});

function createToneWav(durationSec, frequencyHz = 220) {
  const sampleRate = 8_000;
  const samples = sampleRate * durationSec;
  const dataSize = samples * 4;
  const wav = Buffer.alloc(44 + dataSize);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + dataSize, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(3, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 4, 28);
  wav.writeUInt16LE(4, 32);
  wav.writeUInt16LE(32, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(dataSize, 40);
  for (let index = 0; index < samples; index += 1) {
    wav.writeFloatLE(0.35 * Math.sin((2 * Math.PI * frequencyHz * index) / sampleRate), 44 + index * 4);
  }
  return wav;
}

// Redesign §4 R1-4: the song is added from the Home file tile and opens in Practice at once.
async function createTonePractice(page, durationSec) {
  await page.goto('/');
  await page.locator('[data-song-file-input]').setInputFiles({ name: 'tone.wav', mimeType: 'audio/wav', buffer: createToneWav(durationSec) });
  await expect(page.locator('[data-practice-range-start]')).toHaveText('00:00.0');
  await expect(page.locator('[data-microphone-gate]')).toHaveCount(0, { timeout: 15_000 });
}

// Saves the whole 6 s song as "전체" and 0:00.0–0:05.9 as "짧게", which stays the current section.
async function openSheetWithTwoSections(page) {
  await createTonePractice(page, 6);
  await page.locator('[data-action="open-range-sheet"]').click();
  await expect(page.locator('[data-sheet-layer="range"]')).toBeVisible();
  await page.locator('[name="section-new-name"]').fill('전체');
  await page.locator('[data-action="save-section"]').click();
  await expect(page.locator('[name="section-name"]')).toHaveValue('전체');
  await page.locator('[data-action="range-end-earlier"]').click();
  await expect(page.locator('[data-practice-range-end]')).toHaveText('00:05.9');
  await page.locator('[name="section-new-name"]').fill('짧게');
  await page.locator('[data-action="save-section"]').click();
  await expect(page.locator('[name="section-name"]')).toHaveValue('짧게');
}

const chip = (page, name) => page.locator('[data-section-chips] [data-action="select-section"]').filter({ hasText: name });
const focusedField = (page) => page.evaluate(() => document.activeElement?.getAttribute('name') ?? document.activeElement?.tagName ?? null);

test('selects a chip pressed right after typing a memo, and saves the memo', async ({ page }) => {
  await openSheetWithTwoSections(page);
  await page.locator('[name="section-memo"]').fill('숨 먼저');

  await chip(page, '전체').click();

  await expect(page.locator('[data-practice-range-end]')).toHaveText('00:06.0');
  await expect(chip(page, '전체')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[name="section-name"]')).toHaveValue('전체');
  await chip(page, '짧게').click();
  await expect(page.locator('[name="section-memo"]')).toHaveValue('숨 먼저');
});

test('asks before deleting when delete is pressed right after typing a name, and saves the name', async ({ page }) => {
  await openSheetWithTwoSections(page);
  await page.locator('[name="section-name"]').fill('짧게2');

  await page.locator('[data-action="delete-section"]').click();

  await expect(page.locator('[data-action="delete-section"]')).toHaveText('지울까요?');
  await expect(page.locator('[name="section-name"]')).toHaveValue('짧게2');
  await expect(chip(page, '짧게2')).toHaveCount(1);
});

test('moves the focus to the memo clicked after typing a name, and saves the name', async ({ page }) => {
  await openSheetWithTwoSections(page);
  await page.locator('[name="section-name"]').fill('짧게2');

  await page.locator('[name="section-memo"]').click();

  expect(await focusedField(page)).toBe('section-memo');
  await expect(chip(page, '짧게2')).toHaveCount(1);
});

test('moves the focus to the memo by Tab after typing a name, and saves the name', async ({ page }) => {
  await openSheetWithTwoSections(page);
  await page.locator('[name="section-name"]').fill('짧게2');

  await page.keyboard.press('Tab');

  expect(await focusedField(page)).toBe('section-memo');
  await expect(chip(page, '짧게2')).toHaveCount(1);
});

const closeAndReopenSheet = async (page) => {
  await page.locator('[data-sheet-layer="range"] [data-sheet-control="close"]').click();
  await expect(page.locator('[data-sheet-layer="range"]')).toBeHidden();
  await page.locator('[data-action="open-range-sheet"]').click();
  await expect(page.locator('[data-sheet-layer="range"]')).toBeVisible();
};

// After an Enter save the field keeps its focus-time value as Chromium's change baseline, so a value typed back to it
// fires no change when a press moves the focus away; that focus move still ends the input.
test('saves a name typed back after an Enter save when a chip press moves the focus away', async ({ page }) => {
  await openSheetWithTwoSections(page);
  await page.locator('[name="section-name"]').click();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type('abc');
  await page.keyboard.press('Enter');
  await expect(chip(page, 'abc')).toHaveCount(1);
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type('짧게');

  await chip(page, '전체').click();

  await expect(page.locator('[data-practice-range-end]')).toHaveText('00:06.0');
  await expect(chip(page, '전체')).toHaveAttribute('aria-pressed', 'true');
  await closeAndReopenSheet(page);
  await expect(chip(page, '짧게')).toHaveCount(1);
  await expect(chip(page, 'abc')).toHaveCount(0);
});

test('saves a memo cleared after an Enter save when a chip press moves the focus away', async ({ page }) => {
  await openSheetWithTwoSections(page);
  await page.locator('[name="section-memo"]').click();
  await page.keyboard.type('m1');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.press('Backspace');

  await chip(page, '전체').click();

  await expect(page.locator('[data-practice-range-end]')).toHaveText('00:06.0');
  await closeAndReopenSheet(page);
  await chip(page, '짧게').click();
  await expect(page.locator('[name="section-name"]')).toHaveValue('짧게');
  await expect(page.locator('[name="section-memo"]')).toHaveValue('');
});

test('selects a chip held down while the delete question times out', async ({ page }) => {
  await openSheetWithTwoSections(page);
  await page.locator('[data-action="delete-section"]').click();
  await expect(page.locator('[data-action="delete-section"]')).toHaveText('지울까요?');
  const box = await chip(page, '전체').boundingBox();

  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(page.locator('[data-action="delete-section"]')).toHaveText('지우기', { timeout: 5_000 });
  await page.mouse.up();

  await expect(page.locator('[data-practice-range-end]')).toHaveText('00:06.0');
  await expect(chip(page, '전체')).toHaveAttribute('aria-pressed', 'true');
});

test.describe('with touch', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test('selects a chip tapped right after typing a memo', async ({ page }) => {
    await openSheetWithTwoSections(page);
    await page.locator('[name="section-memo"]').tap();
    await page.keyboard.type('숨');

    await chip(page, '전체').tap();

    await expect(page.locator('[data-practice-range-end]')).toHaveText('00:06.0');
    await expect(chip(page, '전체')).toHaveAttribute('aria-pressed', 'true');
    await chip(page, '짧게').tap();
    await expect(page.locator('[name="section-memo"]')).toHaveValue('숨');
  });
});

test('keeps a mouse drag across a redraw, saves it once on a release outside the page, and moves nothing after', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await createTonePractice(page, 6);
  const endLabel = page.locator('[data-action="tap-range-end"]');
  await expect(endLabel).toHaveText('B 0:06.0');
  const track = await page.locator('[data-practice-range-track]').boundingBox();
  const handle = await page.locator('[data-range-handle="end"]').boundingBox();
  const x = handle.x + handle.width / 2;
  const y = handle.y + handle.height / 2;

  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - track.width / 4, y, { steps: 4 });
  await expect(endLabel).not.toHaveText('B 0:06.0');
  // The recording preflight redraws the whole page while the button is still held.
  await page.evaluate(() => document.querySelector('[data-action="toggle-recording"]')?.click());
  await expect(page.locator('[data-action="cancel-recording-preflight"]')).toBeVisible();
  await page.mouse.move(-30, y, { steps: 4 });
  // The redrawn handle holds the pointer, so the release outside the page still ends the drag at the end's limit.
  await page.mouse.up();

  await expect(endLabel).toHaveText('B 0:00.5');
  await expect(page.locator('[data-transport-range]')).toHaveText('0:00.0–0:00.5');
  await page.locator('[data-action="cancel-recording-preflight"]').click();
  await page.mouse.move(track.x + track.width * 0.9, y, { steps: 3 });

  await expect(endLabel).toHaveText('B 0:00.5');
  await expect(page.locator('[data-transport-range]')).toHaveText('0:00.0–0:00.5');
});

test.describe('with a slow microphone', () => {
  // A microphone that starts late, as a permission prompt or a slow device makes it; its ready state redraws the page.
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      const start = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = (constraints) => new Promise((resolve, reject) => {
        setTimeout(() => start(constraints).then(resolve, reject), window.microphoneDelayMs ?? 0);
      });
    });
  });

  test('keeps a handle drag held while the microphone becomes ready, and saves it once on release', async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 390, height: 844 });
    await createTonePractice(page, 6);
    await page.getByRole('button', { name: '연습 끝내기' }).click();
    await page.evaluate(() => { window.microphoneDelayMs = 2_500; });
    await page.locator('[data-action="open-template"]').first().click();
    await expect(page.locator('[data-microphone-gate]')).toHaveCount(1);
    const endLabel = page.locator('[data-action="tap-range-end"]');
    await expect(endLabel).toHaveText('B 0:06.0');
    const track = await page.locator('[data-practice-range-track]').boundingBox();
    const handle = await page.locator('[data-range-handle="end"]').boundingBox();
    const x = handle.x + handle.width / 2;
    const y = handle.y + handle.height / 2;

    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - track.width / 4, y, { steps: 4 });
    await expect(endLabel).not.toHaveText('B 0:06.0');
    await expect(page.locator('[data-microphone-gate]')).toHaveCount(0, { timeout: 10_000 });
    await page.mouse.move(x - track.width / 2, y, { steps: 6 });
    await expect(endLabel).toHaveText('B 0:03.0');
    await page.mouse.up();

    await expect(page.locator('[data-transport-range]')).toHaveText('0:00.0–0:03.0');
    await page.getByRole('button', { name: '연습 끝내기' }).click();
    await page.locator('[data-action="open-template"]').first().click();
    await expect(page.locator('[data-action="tap-range-end"]')).toHaveText('B 0:03.0');
  });
});
