import { test, expect } from '@playwright/test';

// Redesign 2026-11 §4 (Android back rules), §9.1 and §10 R0 "뒤로가기 규칙 e2e". The Android shell turns the
// hardware back button into the window event 'vocaldrill:back'; these tests dispatch the same event, so they drive
// the app's own back action exactly as the native side does. The Android-only ad choice is covered by the unit tests
// (tests/ui/back-navigation.test.ts) because the web build never shows it.

test.beforeEach(async ({ page }) => {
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
  await page.locator('[data-action="start-builtin-warmup"]').click();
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
  const errors = trackPageErrors(page);
  await grantMicrophone(context, testInfo);
  await page.goto('/');
  await addSongPractice(page);
  await page.locator('[data-action="toggle-recording"]').click();
  await page.locator('[data-action="confirm-start-recording"]').click();
  await expect(page.locator('[data-action="toggle-recording"]')).toHaveAttribute('aria-label', 'Save recording', { timeout: 10_000 });
  await page.waitForTimeout(500);
  await page.locator('[data-action="toggle-recording"]').click();
  await expect(currentView(page)).toHaveAttribute('data-view', 'result-audio', { timeout: 10_000 });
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
  await expect(currentView(page)).toHaveAttribute('data-view', 'result-audio', { timeout: 10_000 });
  await expect(page.locator('.notebook-header [data-action="open-library"]')).toHaveText('My songs');
  await pressBack(page);
  await expect(currentView(page)).toHaveAttribute('data-view', 'my-songs');
  expect(errors).toEqual([]);
});

test('closes the recording preflight, stays in Practice and starts no recording', async ({ page }) => {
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

  await expect(currentView(page)).toHaveAttribute('data-view', 'home');
  expect(errors).toEqual([]);
});

test('stops an active recording into its result, closes its deletion confirm, then goes Home', async ({ page, context }, testInfo) => {
  const errors = trackPageErrors(page);
  await grantMicrophone(context, testInfo);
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
  await expect(currentView(page)).toHaveAttribute('data-view', 'home');
  expect(errors).toEqual([]);
});

test('returns to Settings from a result opened from Settings', async ({ page, context }, testInfo) => {
  await grantMicrophone(context, testInfo);
  await page.goto('/');
  await startWarmupPractice(page);
  await page.locator('[data-action="toggle-recording"]').click();
  await page.locator('[data-action="confirm-start-recording"]').click();
  await expect(page.locator('[data-action="toggle-recording"]')).toHaveAttribute('aria-label', 'Save recording', { timeout: 10_000 });
  await page.waitForTimeout(500);
  await page.locator('[data-action="toggle-recording"]').click();
  await expect(currentView(page)).toHaveAttribute('data-view', 'result-audio', { timeout: 10_000 });
  await pressBack(page);
  await expect(currentView(page)).toHaveAttribute('data-view', 'home');
  await page.locator('[data-action="open-settings"]').click();
  await page.locator('[data-action="open-saved-recording"]').click();
  await expect(currentView(page)).toHaveAttribute('data-view', 'result-audio', { timeout: 10_000 });

  await pressBack(page);

  await expect(currentView(page)).toHaveAttribute('data-view', 'settings');
  await expect(page.locator('[data-action="open-saved-recording"]')).toHaveCount(1);
});
