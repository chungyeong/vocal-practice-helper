import { test, expect } from '@playwright/test';
import { entrancesEnded } from './entrances.mjs';
import { openSavedWarmup, SAVED_WARMUP } from './saved-warmup.mjs';
import { Buffer } from 'node:buffer';

// Redesign 2026-11 §5-1 R1-1 "화면 가장자리": the app draws under the system bars (viewport-fit=cover, Android 15+
// edge to edge), so every screen keeps its first and last rows inside the top and bottom safe areas, and its
// content inside the side insets. Practice keeps its own insets: its header and transport.

const INSETS = { top: 48, bottom: 32, left: 28, right: 28 };

/**
 * Redesign §4 R1-5: a fresh profile opens on onboarding, and these tests start on Home, so the first load finds
 * onboarding finished (and any other settings given). The store is created as the app creates it, the settings
 * record put in the same upgrade, before the app opens it; a later load finds the store and changes nothing. A test
 * may add settings to its beforeEach's: both scripts run before the upgrade does.
 */
function seedSettings(page, settings = {}, templates = []) {
  return page.addInitScript(([extra, extraTemplates]) => {
    // A browser back past the app lands on about:blank, which has no store.
    if (location.protocol === 'about:') {
      return;
    }
    if (window.__seededSettings) {
      Object.assign(window.__seededSettings, extra);
      window.__seededTemplates.push(...extraTemplates);
      return;
    }
    const record = { id: 'app-settings', onboardingCompleted: true, ...extra };
    window.__seededSettings = record;
    window.__seededTemplates = [...extraTemplates];
    const request = indexedDB.open('vocal-practice-helper', 3);
    request.addEventListener('upgradeneeded', () => {
      const database = request.result;
      for (const [name, keyPath] of [['templates', 'id'], ['blobs', 'key'], ['recordings', 'id'], ['activeRecordings', 'id'], ['appSettings', 'id']]) {
        database.createObjectStore(name, { keyPath });
      }
      request.transaction.objectStore('recordings').createIndex('byTemplateId', 'templateId');
      database.createObjectStore('recordingChunks', { keyPath: 'id' }).createIndex('byRecordingId', 'recordingId');
      request.transaction.objectStore('appSettings').put(record);
      for (const template of window.__seededTemplates) {
        request.transaction.objectStore('templates').put(template);
      }
    });
    request.addEventListener('success', () => request.result.close());
  }, [settings, templates]);
}

test.beforeEach(async ({ page }) => {
  await seedSettings(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => ['ko-KR'] });
  });
  await page.setViewportSize({ width: 412, height: 915 });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: INSETS });
});

/** A one-second silent mono WAV, enough to open the song editor. */
function createSilentWav() {
  const sampleRate = 8_000;
  const wav = Buffer.alloc(44 + sampleRate * 2);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + sampleRate * 2, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(sampleRate * 2, 40);
  return wav;
}

/**
 * Every piece of content of the current screen that is inside a safe-area inset, in page coordinates: above the
 * top inset or below the bottom one of the scrolled page, or, unless the sides are skipped, in a side inset.
 */
function edgeProblems(page, { sides = true } = {}) {
  return page.evaluate(({ insets, sides }) => {
    const problems = [];
    const pageHeight = document.scrollingElement.scrollHeight;
    const content = document.querySelectorAll('[data-view] :is(h1, h2, p, a, button, input, select, label, output)');
    for (const element of content) {
      const box = element.getBoundingClientRect();
      if (box.width <= 1 || box.height <= 1 || getComputedStyle(element).visibility === 'hidden') {
        continue;
      }
      const top = box.top + scrollY;
      const bottom = box.bottom + scrollY;
      const name = `${element.tagName.toLowerCase()} "${(element.textContent ?? '').trim().slice(0, 24)}"`;
      if (top < insets.top - 0.5) {
        problems.push(`${name} starts at ${top.toFixed(1)} px, under the top inset of ${insets.top} px`);
      }
      if (bottom > pageHeight - insets.bottom + 0.5) {
        problems.push(`${name} ends at ${bottom.toFixed(1)} px, under the bottom inset of a ${pageHeight} px page`);
      }
      if (sides && (box.left < insets.left - 0.5 || box.right > innerWidth - insets.right + 0.5)) {
        problems.push(`${name} spans ${box.left.toFixed(1)}–${box.right.toFixed(1)} px, into a side inset of a ${innerWidth} px screen`);
      }
    }
    return problems;
  }, { insets: INSETS, sides });
}

// Redesign §4 R1-4: a song is added from the Home file tile and opens in Practice at once.
async function addSilentSong(page) {
  await page.locator('[data-song-file-input]').setInputFiles({ name: 'silence.wav', mimeType: 'audio/wav', buffer: createSilentWav() });
  await expect(page.locator('[data-practice-screen]')).toBeVisible();
}

test('keeps Home, My songs with an open song, the add-song sheet and Settings inside the safe area', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[data-view="home"]')).toBeVisible();
  const problems = (await edgeProblems(page)).map((problem) => `home: ${problem}`);

  await addSilentSong(page);
  await page.locator('[data-action="open-library"]').first().click();
  await page.locator('[data-tab-bar] [data-action="open-my-songs"]').click();
  await page.locator('[data-action="toggle-song-row"]').click();
  await expect(page.locator('[data-song-detail]')).toBeVisible();
  problems.push(...(await edgeProblems(page)).map((problem) => `my songs: ${problem}`));
  await page.locator('[data-action="open-add-song-sheet"]').click();
  await expect(page.locator('[data-sheet-layer="add-song"]')).toBeVisible();
  await entrancesEnded(page);
  problems.push(...(await edgeProblems(page)).map((problem) => `add-song sheet: ${problem}`));
  await page.locator('[data-sheet-layer="add-song"] .sheet-close').click();

  await page.locator('[data-tab-bar] [data-action="open-home"]').click();
  await page.locator('[data-action="open-settings"]').first().click();
  await expect(page.locator('[data-view="settings"]')).toBeVisible();
  problems.push(...(await edgeProblems(page)).map((problem) => `settings: ${problem}`));
  expect(problems).toEqual([]);
});

test('keeps the practice header and transport of a warm-up and of free sing inside the top and bottom safe areas', async ({ page }) => {
  await seedSettings(page, {}, [SAVED_WARMUP]);
  await page.goto('/');
  await openSavedWarmup(page);
  await expect(page.locator('[data-practice-screen]')).toBeVisible();
  const problems = (await edgeProblems(page, { sides: false })).map((problem) => `warm-up: ${problem}`);

  await page.locator('[data-action="open-library"]').first().click();
  await page.locator('[data-tab-bar] [data-action="open-home"]').click();
  await page.locator('[data-action="start-free-sing"]').click();
  await expect(page.locator('[data-practice-kind="free"]')).toBeVisible();
  problems.push(...(await edgeProblems(page, { sides: false })).map((problem) => `free sing: ${problem}`));
  expect(problems).toEqual([]);
});

// Redesign 2026-11 §4 R1-4: the resume card at the top of Home stays below the top safe area.
test('keeps the resume card at the top of Home inside the safe area', async ({ page }) => {
  await page.goto('/');
  await addSilentSong(page);
  await page.locator('[data-action="open-library"]').first().click();
  await expect(page.locator('[data-action="resume-practice"]')).toBeVisible();

  expect(await edgeProblems(page)).toEqual([]);
});

// Redesign 2026-11 §4 R1-4 and §8: the tab bar sits right above a banner and the page leaves room below its last row
// for both; without a banner the tab bar keeps the bottom inset itself. The banner is simulated by the attribute and
// inset the native-ads controller writes.
test('keeps the tab bar right above the banner reserve and the last row of Home above the tab bar', async ({ page }) => {
  await page.goto('/');
  await addSilentSong(page);
  await page.locator('[data-action="open-library"]').first().click();
  await expect(page.locator('[data-recent-song]')).toHaveCount(1);
  const measure = () => page.evaluate(() => {
    scrollTo(0, document.scrollingElement.scrollHeight);
    const bar = document.querySelector('[data-tab-bar]').getBoundingClientRect();
    const buttons = [...document.querySelectorAll('[data-tab-bar] button')].map((button) => button.getBoundingClientRect());
    const rows = [...document.querySelectorAll('[data-tab-screen] :is(h1, h2, p, a, button, strong, small)')].filter((element) => element.getBoundingClientRect().height > 1);
    const lastRow = Math.max(...rows.map((element) => element.getBoundingClientRect().bottom));
    return { barTop: bar.top, barBottom: bar.bottom, barHeight: bar.height, buttonBottom: Math.max(...buttons.map((box) => box.bottom)), lastRow, innerHeight };
  });

  const plain = await measure();
  expect(plain.barBottom).toBeCloseTo(plain.innerHeight, 0);
  expect(plain.buttonBottom).toBeLessThanOrEqual(plain.innerHeight - INSETS.bottom + 0.5);
  expect(plain.barHeight - INSETS.bottom).toBeGreaterThanOrEqual(56);
  expect(plain.lastRow).toBeLessThanOrEqual(plain.barTop + 0.5);

  await page.evaluate(() => {
    document.documentElement.style.setProperty('--native-ad-inset', '50px');
    document.documentElement.setAttribute('data-native-ad-visible', '');
  });
  const banner = await measure();
  // The reserve is the banner and the bottom inset below it; the tab bar ends where the reserve starts.
  expect(banner.barBottom).toBeCloseTo(banner.innerHeight - 50 - INSETS.bottom, 0);
  expect(banner.barHeight).toBeGreaterThanOrEqual(56);
  expect(banner.lastRow).toBeLessThanOrEqual(banner.barTop + 0.5);
});
