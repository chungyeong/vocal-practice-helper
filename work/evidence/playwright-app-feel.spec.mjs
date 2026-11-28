import { test, expect } from '@playwright/test';
import { entrancesEnded } from './entrances.mjs';
import { openSavedWarmup, SAVED_WARMUP } from './saved-warmup.mjs';

// Redesign 2026-11 §9.3 and §10 R0 "버튼 텍스트 선택 불가": at the 360×800 target size every visible control
// is a touch target of at least 44×44 px, its text cannot be selected, a tap paints no highlight, and the
// page does not overscroll. Label text cannot be selected either. Text fields keep selectable text so pasting
// and editing still work. Everything is read from computed style and layout boxes, so a later or more specific
// rule is measured as it applies.

const MIN_TARGET_PX = 44;
const TRANSPARENT = 'rgba(0, 0, 0, 0)';
const BUNDLED_AUDIO = 'public/audio/piano/kawai-c4.mp3';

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
  await page.setViewportSize({ width: 360, height: 800 });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => ['en-US'] });
  });
});

// A view measured in two states checks the first softly, so the second state is still measured when the first fails.

/** Lists every visible control on the page that breaks the app-feel rules, with its measured values. */
function appFeelProblems(page) {
  return page.evaluate(({ minTarget, transparent }) => {
    const TEXT_INPUT_TYPES = new Set(['text', 'search', 'url', 'email', 'tel', 'password', 'number']);
    const isTextField = (element) => element instanceof HTMLTextAreaElement
      || (element instanceof HTMLInputElement && TEXT_INPUT_TYPES.has(element.type));
    const describe = (element) => {
      const action = element.getAttribute('data-action');
      const name = element.getAttribute('name');
      const label = (element.getAttribute('aria-label') ?? element.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
      return `${element.tagName.toLowerCase()}${action ? `[data-action=${action}]` : ''}${name ? `[name=${name}]` : ''}${element.className && typeof element.className === 'string' ? `.${element.className.trim().split(/\s+/).join('.')}` : ''} "${label}"`;
    };
    const isShown = (element) => {
      const box = element.getBoundingClientRect();
      return box.width > 0 && box.height > 0 && element.checkVisibility({ visibilityProperty: true });
    };
    const userSelectOf = (style) => style.getPropertyValue('user-select') || style.getPropertyValue('-webkit-user-select');
    const problems = [];
    for (const label of document.querySelectorAll('label')) {
      const userSelect = userSelectOf(getComputedStyle(label));
      if (isShown(label) && userSelect !== 'none') {
        problems.push(`${describe(label)} label has user-select ${userSelect}`);
      }
    }
    const controls = document.querySelectorAll('a, button, select, input, textarea, [role="button"], [data-action]');
    for (const element of controls) {
      if (!isShown(element)) {
        continue;
      }
      const box = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      const userSelect = userSelectOf(style);
      if (isTextField(element)) {
        if (userSelect !== 'text') {
          problems.push(`${describe(element)} text field has user-select ${userSelect}`);
        }
        continue;
      }
      // Chrome lays boxes out in 1/64 px units. A fractional translate (a hover lift mid-transition) can
      // turn an exact 44 px box into 43.99999… in floating point, so compare in layout units.
      const layoutWidth = Math.round(box.width * 64) / 64;
      const layoutHeight = Math.round(box.height * 64) / 64;
      if (layoutWidth < minTarget || layoutHeight < minTarget) {
        problems.push(`${describe(element)} is ${box.width.toFixed(1)}×${box.height.toFixed(1)} px`);
      }
      if (userSelect !== 'none') {
        problems.push(`${describe(element)} has user-select ${userSelect}`);
      }
      const highlight = style.getPropertyValue('-webkit-tap-highlight-color');
      if (highlight !== transparent) {
        problems.push(`${describe(element)} has tap highlight ${highlight}`);
      }
    }
    for (const element of [document.documentElement, document.body]) {
      const style = getComputedStyle(element);
      for (const property of ['overscroll-behavior-x', 'overscroll-behavior-y']) {
        if (style.getPropertyValue(property) !== 'none') {
          problems.push(`${element.tagName.toLowerCase()} has ${property} ${style.getPropertyValue(property)}`);
        }
      }
    }
    return problems;
  }, { minTarget: MIN_TARGET_PX, transparent: TRANSPARENT });
}

// Redesign 2026-11 §4 R1-4: a song is added from the Home file tile and opens in Practice at once.
async function openSongPractice(page) {
  await page.goto('/');
  await expect(page.locator('[data-view="home"]')).toBeVisible();
  await page.locator('[data-song-file-input]').setInputFiles(BUNDLED_AUDIO);
  await expect(page.locator('[data-practice-range-start]')).toHaveText('00:00.0');
  await expect(page.locator('[data-action="toggle-playback"]')).toBeVisible();
}

async function openSavedWarmupPractice(page) {
  await openSavedWarmup(page);
  await expect(page.locator('[data-view="practice"]')).toBeVisible();
}

// Redesign §4 R1-5 (S12): the Android ad choice sheet on Home once Practice was left.
test('the Android ad choice sheet', async ({ page }) => {
  await seedSettings(page, { practiceVisited: true });
  await page.addInitScript(() => {
    window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android' };
  });
  await page.goto('/');
  await expect(page.locator('[data-sheet-layer="ad-choice"]')).toBeVisible();
  await expect(page.locator('[data-sheet="ad-choice"] [data-privacy-policy]')).toBeVisible();
  await entrancesEnded(page);

  expect(await appFeelProblems(page)).toEqual([]);
});

test('Home and My songs, empty and with a saved song and a saved warm-up', async ({ page }) => {
  await seedSettings(page, {}, [SAVED_WARMUP]);
  await page.goto('/');
  await expect(page.locator('[data-view="home"]')).toBeVisible();
  expect.soft(await appFeelProblems(page)).toEqual([]);
  await page.locator('[data-tab-bar] [data-action="open-my-songs"]').click();
  await expect(page.locator('[data-warmup-row]')).toBeVisible();
  expect.soft(await appFeelProblems(page)).toEqual([]);

  await page.locator('[data-tab-bar] [data-action="open-home"]').click();
  await openSongPractice(page);
  await page.locator('[data-action="open-library"]').click();
  await page.locator('[data-tab-bar] [data-action="open-my-songs"]').click();
  await openSavedWarmupPractice(page);
  await expect(page.locator('[data-action="toggle-playback"]')).toBeVisible();
  await page.locator('[data-action="open-library"]').click();
  await page.locator('[data-tab-bar] [data-action="open-home"]').click();
  await expect(page.locator('[data-view="home"]')).toBeVisible();
  await expect(page.locator('[data-resume-card]')).toBeVisible();
  await expect(page.locator('[data-recent-song]')).toHaveCount(1);
  expect.soft(await appFeelProblems(page)).toEqual([]);

  await page.locator('[data-tab-bar] [data-action="open-my-songs"]').click();
  await page.locator('[data-action="toggle-song-row"]').click();
  await expect(page.locator('[data-song-detail]')).toBeVisible();

  expect(await appFeelProblems(page)).toEqual([]);
});

// An interrupted take: recording runs long enough to store its first 1 s chunk, then the page reloads mid-take.
test('Home with an interrupted recording to recover', async ({ page }) => {
  await seedSettings(page, {}, [SAVED_WARMUP]);
  await page.goto('/');
  await openSavedWarmupPractice(page);
  await page.locator('[data-action="toggle-recording"]').click();
  await page.locator('[data-action="confirm-start-recording"]').click();
  await expect(page.locator('[data-action="confirm-start-recording"]')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('vocal-practice-helper');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const count = request.result.transaction('recordingChunks', 'readonly').objectStore('recordingChunks').count();
      count.onerror = () => reject(count.error);
      count.onsuccess = () => {
        request.result.close();
        resolve(count.result);
      };
    };
  })), { timeout: 10_000 }).toBeGreaterThan(0);
  await page.reload();

  await expect(page.locator('.recovery-section')).toBeVisible();
  await expect(page.locator('[data-action="recover-recording"]')).toBeVisible();

  expect(await appFeelProblems(page)).toEqual([]);
});

test('Settings, and its delete-all-data confirmation', async ({ page }) => {
  await page.goto('/');
  await page.locator('[data-action="open-settings"]').click();
  await expect(page.locator('[data-view="settings"]')).toBeVisible();
  await expect(page.locator('input[name="microphone-calibration"]')).toBeVisible();
  await expect(page.locator('[data-third-party-notices]')).toBeVisible();
  expect.soft(await appFeelProblems(page)).toEqual([]);

  await page.locator('[data-action="request-delete-all-data"]').click();
  await expect(page.locator('[data-action="confirm-delete-all-data"]')).toBeVisible();
  await entrancesEnded(page);

  expect(await appFeelProblems(page)).toEqual([]);
});

test('the delete confirmation for a saved song in My songs', async ({ page }) => {
  await openSongPractice(page);
  await page.locator('[data-action="open-library"]').click();
  await page.locator('[data-tab-bar] [data-action="open-my-songs"]').click();
  await page.locator('[data-action="toggle-song-row"]').click();
  await page.locator('[data-action="request-delete-template"]').click();
  await expect(page.locator('[data-action="confirm-delete-template"]')).toBeVisible();
  await entrancesEnded(page);

  expect(await appFeelProblems(page)).toEqual([]);
});

// A short take in scale practice, saved by its stop control, opens the result screen.
test('the result screen of a recorded take, and its delete confirmation', async ({ page }) => {
  await seedSettings(page, {}, [SAVED_WARMUP]);
  await page.goto('/');
  await openSavedWarmupPractice(page);
  await page.locator('[data-action="toggle-recording"]').click();
  await page.locator('[data-action="confirm-start-recording"]').click();
  await expect(page.locator('[data-action="confirm-start-recording"]')).toHaveCount(0);
  await page.waitForTimeout(750);
  await page.locator('[data-action="toggle-recording"]').click();
  await expect(page.locator('[data-result-state]')).toHaveAttribute('data-result-state', 'playable', { timeout: 10_000 });
  await expect(page.locator('.result-actions [data-action="export-recording"]')).toBeVisible();
  expect.soft(await appFeelProblems(page)).toEqual([]);

  await page.locator('.result-actions [data-action="request-delete-recording"]').click();
  await expect(page.locator('[data-action="confirm-delete-recording"]')).toBeVisible();
  await entrancesEnded(page);

  expect(await appFeelProblems(page)).toEqual([]);
});

test('the add-song sheet in My songs', async ({ page }) => {
  await page.goto('/');
  await page.locator('[data-tab-bar] [data-action="open-my-songs"]').click();
  await page.locator('[data-action="open-add-song-sheet"]').click();
  await expect(page.locator('[data-sheet-layer="add-song"]')).toBeVisible();
  await entrancesEnded(page);

  expect(await appFeelProblems(page)).toEqual([]);
});

test('free sing, with its settings sheet open', async ({ page }) => {
  await page.goto('/');
  await page.locator('[data-action="start-free-sing"]').click();
  await expect(page.locator('[data-practice-kind="free"]')).toBeVisible();
  expect.soft(await appFeelProblems(page)).toEqual([]);
  await page.locator('[data-action="open-practice-settings"]').click();
  await expect(page.locator('[data-sheet-layer="practice-settings"]')).toBeVisible();
  await entrancesEnded(page);

  expect(await appFeelProblems(page)).toEqual([]);
});

// Redesign §5-1 R1-1: the practice screen and each of its bottom sheets (S4a and the range sheet).
async function openPracticeSheet(page, action, sheet) {
  await page.locator(`[data-action="${action}"]`).click();
  await expect(page.locator(`[data-sheet-layer="${sheet}"]`)).toBeVisible();
}

async function closePracticeSheet(page) {
  await page.locator('[data-sheet-layer]:not([hidden]) .sheet-close').click();
  await expect(page.locator('[data-sheet-layer]:not([hidden])')).toHaveCount(0);
}

test('Practice for a song and for a scale, with their sheets open', async ({ page }) => {
  await seedSettings(page, {}, [SAVED_WARMUP]);
  await openSongPractice(page);
  expect.soft(await appFeelProblems(page)).toEqual([]);
  await openPracticeSheet(page, 'open-practice-settings', 'practice-settings');
  await expect(page.locator('[data-action="viewport-highest-up"]')).toBeVisible();
  expect.soft(await appFeelProblems(page)).toEqual([]);
  await closePracticeSheet(page);
  await openPracticeSheet(page, 'open-range-sheet', 'range');
  expect.soft(await appFeelProblems(page)).toEqual([]);
  await closePracticeSheet(page);

  await page.locator('[data-action="open-library"]').click();
  await openSavedWarmupPractice(page);
  await expect(page.locator('[data-action="toggle-playback"]')).toBeVisible();
  expect.soft(await appFeelProblems(page)).toEqual([]);
  await openPracticeSheet(page, 'open-practice-settings', 'practice-settings');

  expect(await appFeelProblems(page)).toEqual([]);
});

test('text fields keep selectable text', async ({ page }) => {
  await openSongPractice(page);
  await page.locator('[data-action="open-library"]').click();
  await page.locator('[data-tab-bar] [data-action="open-my-songs"]').click();
  await page.locator('[data-action="toggle-song-row"]').click();
  await page.locator('[data-action="rename-song"]').click();
  const name = page.locator('input[name="song-name"]');
  await name.fill('Chorus take');
  await name.selectText();

  await expect.poll(() => page.evaluate(() => {
    const field = document.querySelector('input[name="song-name"]');
    return field.value.slice(field.selectionStart, field.selectionEnd);
  })).toBe('Chorus take');
  await expect(name).toHaveCSS('user-select', 'text');
});

// Redesign 2026-11 §9.3 "앱처럼": a finger leaves no hover colour or lift on the control it tapped. The
// Settings contact link is a styled button whose tap starts no re-render, so the same node is measured
// before and after the touch. Its mail link is cancelled so the tap opens no mail app and keeps the page.
const HOVER_PROBE = '[data-contact-link]';

async function openSettingsForHoverProbe(page, open) {
  await page.goto('/');
  await open(page.locator('[data-action="open-settings"]'));
  await expect(page.locator('[data-view="settings"]')).toBeVisible();
  const control = page.locator(HOVER_PROBE);
  await control.scrollIntoViewIfNeeded();
  await page.evaluate((selector) => {
    document.addEventListener('click', (event) => {
      if (event.target instanceof Element && event.target.closest(selector)) {
        event.preventDefault();
      }
    }, true);
  }, HOVER_PROBE);
  return control;
}

/**
 * The control's background and transform once every running transition on it has finished. Chromium holds
 * :active briefly after a tap, so the press feedback is let to end first.
 */
async function settledLook(handle) {
  await expect.poll(() => handle.evaluate((element) => element.matches(':active'))).toBe(false);
  return handle.evaluate(async (element) => {
    await Promise.all(element.getAnimations().map((animation) => animation.finished));
    const style = getComputedStyle(element);
    return { backgroundColor: style.backgroundColor, transform: style.transform };
  });
}

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true, isMobile: true });

  test('a tapped control keeps its resting look after the finger lifts', async ({ page }) => {
    // Every step is a touch: a mouse moved by a click would hold the hover where it last pointed.
    const control = await openSettingsForHoverProbe(page, (locator) => locator.tap());
    expect(await page.evaluate(() => matchMedia('(hover: none)').matches)).toBe(true);
    const handle = await control.elementHandle();
    const resting = await settledLook(handle);
    // Playwright's tap sends bare touch events; Chromium sets hover from a tap only on the gesture path a finger takes.
    const cdp = await page.context().newCDPSession(page);
    const tapGesture = async (locator) => {
      const box = await locator.boundingBox();
      await cdp.send('Input.synthesizeTapGesture', { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2), gestureSourceType: 'touch' });
    };

    await tapGesture(control);
    expect(await handle.evaluate((element) => element.isConnected)).toBe(true);
    expect(await settledLook(handle), 'right after the tap').toEqual(resting);

    await tapGesture(page.locator('[data-contact-section] p'));
    expect(await handle.evaluate((element) => element.isConnected)).toBe(true);
    expect(await settledLook(handle), 'after a tap on plain text').toEqual(resting);
  });
});

test('a mouse hovering the same control still shows its hover style', async ({ page }) => {
  const control = await openSettingsForHoverProbe(page, (locator) => locator.click());
  expect(await page.evaluate(() => matchMedia('(hover: hover)').matches)).toBe(true);
  await page.mouse.move(0, 0);
  const handle = await control.elementHandle();
  const resting = await settledLook(handle);

  await control.hover();
  const hovered = await settledLook(handle);

  expect(hovered.backgroundColor).not.toBe(resting.backgroundColor);
  // Redesign §12-1: a hovered button changes colour but no longer lifts.
  expect(hovered.transform).toBe(resting.transform);
});
