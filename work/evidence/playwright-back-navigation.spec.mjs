import { test, expect } from '@playwright/test';
import { openSavedWarmup, SAVED_WARMUP } from './saved-warmup.mjs';

// Redesign 2026-11 §4 (Android back rules), §9.1 and §10 R0 "뒤로가기 규칙 e2e". The Android shell turns the
// hardware back button into the window event 'vocaldrill:back'; these tests dispatch the same event, so they drive
// the app's own back action exactly as the native side does. The Android-only ad choice is covered by the unit tests
// (tests/ui/back-navigation.test.ts) because the web build never shows it.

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
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => ['en-US'] });
  });
});

function pressBack(page) {
  return page.evaluate(() => window.dispatchEvent(new CustomEvent('vocaldrill:back')));
}

function currentView(page) {
  return page.locator('.app-shell');
}

/** Collects page errors, so a back action that throws fails the test. */
function trackPageErrors(page) {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error));
  return errors;
}

const BUNDLED_AUDIO = 'public/audio/piano/kawai-c4.mp3';

async function startWarmupPractice(page) {
  await openSavedWarmup(page);
  await expect(currentView(page)).toHaveAttribute('data-view', 'practice');
  // Redesign §5-1 R1-1: the transport shows at once and its record button opens once the microphone is ready.
  await expect(page.locator('[data-action="toggle-recording"]')).toBeEnabled({ timeout: 15_000 });
}

// Redesign §4 R1-4: a song is added from the Home file tile and opens in Practice at once.
async function addSongPractice(page) {
  await page.locator('[data-song-file-input]').setInputFiles(BUNDLED_AUDIO);
  await expect(currentView(page)).toHaveAttribute('data-view', 'practice');
  await expect(page.locator('[data-action="toggle-recording"]')).toBeEnabled({ timeout: 15_000 });
}

function tab(page, action) {
  return page.locator(`[data-tab-bar] [data-action="${action}"]`);
}

async function grantMicrophone(context, testInfo) {
  const configuredBaseURL = testInfo.project.use.baseURL;
  if (typeof configuredBaseURL !== 'string') {
    throw new Error('The back navigation recording test requires a configured Playwright baseURL.');
  }
  await context.grantPermissions(['microphone'], { origin: new URL(configuredBaseURL).origin });
}

test('stays on Home when back has nothing left to go back to', async ({ page }) => {
  const errors = trackPageErrors(page);
  await page.goto('/');
  await expect(currentView(page)).toHaveAttribute('data-view', 'home');

  await pressBack(page);

  await expect(currentView(page)).toHaveAttribute('data-view', 'home');
  expect(errors).toEqual([]);
});

test('goes Home from Settings and from My songs', async ({ page }) => {
  const errors = trackPageErrors(page);
  await page.goto('/');

  for (const opener of ['open-settings', 'open-my-songs']) {
    await page.locator(`[data-action="${opener}"]`).last().click();
    await expect(currentView(page)).not.toHaveAttribute('data-view', 'home');

    await pressBack(page);

    await expect(currentView(page), opener).toHaveAttribute('data-view', 'home');
  }
  expect(errors).toEqual([]);
});

test('leaves Practice for Home once, even when back is pressed twice fast', async ({ page }) => {
  const errors = trackPageErrors(page);
  await page.goto('/');
  await addSongPractice(page);

  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent('vocaldrill:back'));
    window.dispatchEvent(new CustomEvent('vocaldrill:back'));
  });

  await expect(currentView(page)).toHaveAttribute('data-view', 'home');
  // A second leave would have gone on from Home; the app stays there and keeps the saved song.
  await page.waitForTimeout(300);
  await expect(currentView(page)).toHaveAttribute('data-view', 'home');
  await expect(page.locator('[data-action="open-template"]')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('closes the My songs deletion dialog without deleting the song, then goes Home', async ({ page }) => {
  await page.goto('/');
  await addSongPractice(page);
  await page.locator('[data-action="open-library"]').click();
  await expect(currentView(page)).toHaveAttribute('data-view', 'home');
  await tab(page, 'open-my-songs').click();
  await page.locator('[data-action="toggle-song-row"]').click();
  await page.locator('[data-action="request-delete-template"]').click();
  await expect(page.getByRole('alertdialog')).toBeVisible();

  await pressBack(page);

  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(currentView(page)).toHaveAttribute('data-view', 'my-songs');
  await expect(page.locator('[data-song-row]')).toHaveCount(1);

  await pressBack(page);
  await expect(currentView(page)).toHaveAttribute('data-view', 'home');
});

// Redesign §4 R1-4: Practice goes back to the tab it was opened from, and a take opened in My songs goes back there.
test('goes back to My songs from a song opened there and from a take opened there', async ({ page, context }, testInfo) => {
  // It records a whole pass of the song: about 18 s on an idle Linux runner, too close to the default 30 s on a loaded one.
  test.setTimeout(60_000);
  const errors = trackPageErrors(page);
  await grantMicrophone(context, testInfo);
  await page.goto('/');
  await addSongPractice(page);
  // Redesign §6 "R3-1 개정: 녹음 모드": on a song the record button turns the record mode on; the pass that plays is
  // saved as a take when it ends, and the student's pause after it shows its result.
  const record = page.locator('[data-action="toggle-recording"]');
  await record.click();
  await page.locator('[data-action="confirm-start-recording"]').click();
  await expect(record).toHaveAttribute('data-recording-state', 'on');
  await page.locator('[data-action="toggle-playback"]').click();
  await expect(record).toHaveAttribute('data-recording-state', 'take-recording', { timeout: 10_000 });
  await expect(record).toHaveAttribute('data-recording-state', 'on', { timeout: 30_000 });
  await page.locator('[data-action="toggle-playback"]').click();
  // Redesign §6 R3-2: the saved take's result rises as a sheet over Practice, which the first back closes.
  await expect(page.locator('[data-sheet-layer="take-review"]:not([hidden])')).toBeVisible({ timeout: 30_000 });
  await expect(currentView(page)).toHaveAttribute('data-view', 'practice');
  await pressBack(page);
  await expect(page.locator('[data-sheet-layer="take-review"]')).toHaveCount(0);
  await expect(currentView(page)).toHaveAttribute('data-view', 'practice');
  await pressBack(page);
  await expect(currentView(page)).toHaveAttribute('data-view', 'home');

  await tab(page, 'open-my-songs').click();
  await page.locator('[data-action="toggle-song-row"]').click();
  await page.locator('[data-action="open-whole-song"]').click();
  await expect(currentView(page)).toHaveAttribute('data-view', 'practice');
  await pressBack(page);
  await expect(currentView(page)).toHaveAttribute('data-view', 'my-songs');
  // The song opened from its row is still the open one.
  await expect(page.locator('[data-action="toggle-song-row"]')).toHaveAttribute('aria-expanded', 'true');

  await page.locator('[data-action="open-take"]').click();
  // A past section take opens full screen in the place of the result page (redesign §6 R3-2).
  await expect(currentView(page)).toHaveAttribute('data-view', 'take-review', { timeout: 10_000 });
  await expect(page.locator('.notebook-header [data-action="open-library"]')).toHaveText('My songs');
  await pressBack(page);
  await expect(currentView(page)).toHaveAttribute('data-view', 'my-songs');
  expect(errors).toEqual([]);
});

test('closes the recording preflight, stays in Practice and starts no recording', async ({ page }) => {
  await seedSettings(page, {}, [SAVED_WARMUP]);
  await page.goto('/');
  await startWarmupPractice(page);
  await page.locator('[data-action="toggle-recording"]').click();
  await expect(page.getByRole('dialog')).toBeVisible();

  await pressBack(page);

  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(currentView(page)).toHaveAttribute('data-view', 'practice');
  await page.waitForTimeout(300);
  await expect(page.locator('[data-action="toggle-recording"]')).toHaveAttribute('aria-label', 'Start recording');
});

// Redesign §4 and §5-1 R1-1: an open practice sheet takes the first back, Practice the second.
test('closes an open practice sheet on the first back and leaves Practice on the second', async ({ page }) => {
  const errors = trackPageErrors(page);
  await seedSettings(page, {}, [SAVED_WARMUP]);
  await page.goto('/');
  await startWarmupPractice(page);
  const opener = page.locator('[data-action="open-practice-settings"]');
  await opener.click();
  await expect(page.locator('[data-sheet-layer="practice-settings"]')).toBeVisible();

  await pressBack(page);

  await expect(page.locator('[data-sheet-layer="practice-settings"]')).toBeHidden();
  await expect(currentView(page)).toHaveAttribute('data-view', 'practice');
  await expect(opener).toBeFocused();

  await pressBack(page);

  await expect(currentView(page)).toHaveAttribute('data-view', 'my-songs');
  expect(errors).toEqual([]);
});

test('stops an active recording into its result, closes its deletion confirm, then goes Home', async ({ page, context }, testInfo) => {
  const errors = trackPageErrors(page);
  await grantMicrophone(context, testInfo);
  await seedSettings(page, {}, [SAVED_WARMUP]);
  await page.goto('/');
  await startWarmupPractice(page);
  await page.locator('[data-action="toggle-recording"]').click();
  await page.locator('[data-action="confirm-start-recording"]').click();
  await expect(page.locator('[data-action="toggle-recording"]')).toHaveAttribute('aria-label', 'Save recording', { timeout: 10_000 });
  await page.waitForTimeout(500);

  await pressBack(page);

  await expect(currentView(page)).toHaveAttribute('data-view', 'result-audio', { timeout: 10_000 });
  await expect(page.locator('audio[data-local-media]')).toBeAttached();

  await page.locator('[data-action="request-delete-recording"]').click();
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await pressBack(page);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(currentView(page)).toHaveAttribute('data-view', 'result-audio');
  await expect(page.locator('audio[data-local-media]')).toBeAttached();

  await pressBack(page);
  await expect(currentView(page)).toHaveAttribute('data-view', 'my-songs');
  expect(errors).toEqual([]);
});

test('returns to Settings from a result opened from Settings', async ({ page, context }, testInfo) => {
  await grantMicrophone(context, testInfo);
  await seedSettings(page, {}, [SAVED_WARMUP]);
  await page.goto('/');
  await startWarmupPractice(page);
  await page.locator('[data-action="toggle-recording"]').click();
  await page.locator('[data-action="confirm-start-recording"]').click();
  await expect(page.locator('[data-action="toggle-recording"]')).toHaveAttribute('aria-label', 'Save recording', { timeout: 10_000 });
  await page.waitForTimeout(500);
  await page.locator('[data-action="toggle-recording"]').click();
  await expect(currentView(page)).toHaveAttribute('data-view', 'result-audio', { timeout: 10_000 });
  await pressBack(page);
  await expect(currentView(page)).toHaveAttribute('data-view', 'my-songs');
  await tab(page, 'open-home').click();
  await page.locator('[data-action="open-settings"]').click();
  await page.locator('[data-action="open-saved-recording"]').click();
  await expect(currentView(page)).toHaveAttribute('data-view', 'result-audio', { timeout: 10_000 });

  await pressBack(page);

  await expect(currentView(page)).toHaveAttribute('data-view', 'settings');
  await expect(page.locator('[data-action="open-saved-recording"]')).toHaveCount(1);
});

// Redesign §4 "R1-5 구현 기준" (웹 뒤로가기): the web build keeps one browser history entry while a sheet, a dialog
// or Practice is up, so the browser back runs the app's back action once; a close in the app removes the entry, and a
// back without it leaves the page as before.
test.describe('the browser back of the web build', () => {
  const historyState = (page) => page.evaluate(() => history.state);

  test('closes a practice sheet, then leaves Practice, then leaves the page', async ({ page }) => {
    const errors = trackPageErrors(page);
    await seedSettings(page, {}, [SAVED_WARMUP]);
    await page.goto('/');
    const historyLength = await page.evaluate(() => history.length);
    await startWarmupPractice(page);
    await page.locator('[data-action="open-practice-settings"]').click();
    await expect(page.locator('[data-sheet-layer="practice-settings"]')).toBeVisible();
    expect(await page.evaluate(() => history.length)).toBe(historyLength + 1);

    await page.goBack();

    await expect(page.locator('[data-sheet-layer="practice-settings"]')).toBeHidden();
    await expect(currentView(page)).toHaveAttribute('data-view', 'practice');
    await expect.poll(() => historyState(page)).toEqual({ vocalDrill: 'guard' });

    await page.goBack();

    await expect(currentView(page)).toHaveAttribute('data-view', 'my-songs');
    await expect.poll(() => historyState(page)).toBeNull();
    expect(await page.evaluate(() => history.length)).toBe(historyLength + 1);

    await page.goBack();
    await expect(page).toHaveURL('about:blank');
    expect(errors).toEqual([]);
  });

  test('leaves the page on a back after a sheet was closed in the app, without reopening it', async ({ page }) => {
    await page.goto('/');
    await tab(page, 'open-my-songs').click();
    await page.locator('[data-action="open-add-song-sheet"]').click();
    await expect(page.locator('[data-sheet-layer="add-song"]')).toBeVisible();
    // The open sheet holds the entry, so the back below would reach it if the close had not removed it.
    await expect.poll(() => historyState(page)).toEqual({ vocalDrill: 'guard' });
    await page.locator('[data-sheet="add-song"] [data-action="close-sheet"]').click();
    await expect(page.locator('[data-sheet-layer="add-song"]')).toBeHidden();
    await expect.poll(() => historyState(page)).toBeNull();

    await page.goBack();

    await expect(page).toHaveURL('about:blank');
  });

  test('tidies the entry Practice left when the page is reloaded and when forward lands on it', async ({ page }) => {
    const errors = trackPageErrors(page);
    await seedSettings(page, {}, [SAVED_WARMUP]);
    await page.goto('/');
    await startWarmupPractice(page);
    await expect.poll(() => historyState(page)).toEqual({ vocalDrill: 'guard' });

    await page.reload();

    await expect(currentView(page)).toHaveAttribute('data-view', 'home');
    await expect.poll(() => historyState(page)).toBeNull();

    await startWarmupPractice(page);
    await page.locator('[data-action="open-library"]').click();
    await expect(currentView(page)).toHaveAttribute('data-view', 'my-songs');
    await expect.poll(() => historyState(page)).toBeNull();

    await page.goForward();

    await expect.poll(() => historyState(page)).toBeNull();
    await expect(currentView(page)).toHaveAttribute('data-view', 'my-songs');
    await expect(page.locator('[data-sheet-layer]:not([hidden])')).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('keeps the history as it is while the tabs and Settings are switched', async ({ page }) => {
    await page.goto('/');
    const historyLength = await page.evaluate(() => history.length);

    await tab(page, 'open-my-songs').click();
    await tab(page, 'open-home').click();
    await page.locator('[data-action="open-settings"]').click();
    await expect(currentView(page)).toHaveAttribute('data-view', 'settings');
    await page.locator('[data-action="open-library"]').click();
    await expect(currentView(page)).toHaveAttribute('data-view', 'home');

    expect(await page.evaluate(() => history.length)).toBe(historyLength);
    expect(await historyState(page)).toBeNull();
  });
});
