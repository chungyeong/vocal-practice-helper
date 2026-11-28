import { test, expect } from '@playwright/test';
import { entrancesEnded } from './entrances.mjs';

// Native app ads (Android, Google AdMob) 1, 5 and 10 in the production build: the web build never
// fetches the AdMob plugin chunk, and the Android path (a bridge reporting `android`) fetches it only
// after the student made the ad choice. Redesign §4 R1-5 (S12): the choice is asked in a bottom sheet on Home once
// Practice was left, also after a restart, and nothing before it fetches the plugin. The plugin's own web fallback
// answers the calls here; the native SDK is verified on the emulator.

const PLUGIN_MARKER = 'AdMob native ad bridge is not configured';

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
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => ['en-US'] });
  });
});

/** Records the URL of every script response whose body registers the AdMob plugin. */
function recordPluginScripts(page) {
  const urls = [];
  page.on('response', async (response) => {
    if (response.request().resourceType() !== 'script') {
      return;
    }
    const body = await response.text().catch(() => '');
    if (body.includes(PLUGIN_MARKER)) {
      urls.push(response.url());
    }
  });
  return urls;
}

const LOCALES = ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'];
const INSETS = { top: 48, bottom: 32, left: 28, right: 28 };

function useAndroidBridge(page) {
  return page.addInitScript(() => {
    window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android' };
  });
}

function adChoiceSheet(page) {
  return page.locator('[data-sheet-layer="ad-choice"]');
}

/** Opens free sing from Home and ends it with the Practice back button. */
async function visitPractice(page) {
  await page.locator('[data-action="start-free-sing"]').click();
  await expect(page.locator('[data-view="practice"]')).toBeVisible();
  await page.locator('[data-action="open-library"]').click();
  await expect(page.locator('[data-view="home"]')).toBeVisible();
}

test('never fetches the AdMob plugin in the web build', async ({ page }) => {
  await seedSettings(page);
  const pluginScripts = recordPluginScripts(page);

  await page.goto('/');
  await expect(page.locator('[data-view="home"]')).toBeVisible();
  await page.locator('[data-action="open-settings"]').click();
  await expect(page.locator('.ad-consent-settings legend')).toHaveText('Launch ad');
  await page.locator('[data-action="set-ad-consent"][data-ad-consent="accepted"]').click();
  await page.locator('[data-action="open-library"]').click();
  await expect(page.locator('[data-view="home"]')).toBeVisible();
  await visitPractice(page);
  await page.waitForLoadState('networkidle');

  expect(pluginScripts).toEqual([]);
  await expect(page.locator('[data-sheet="ad-choice"]')).toHaveCount(0);
});

// Redesign 2026-11 §4 S12 "시안 반영" (redesign-mockups/png/AdChoice.png), read from computed style and layout boxes at
// 390×844 in the light theme: the two choices are equal buttons side by side, their meaning sits in a quiet well.
test.describe('the ad choice look', () => {
  test.use({ colorScheme: 'light' });

  test('sets the two choices as equal blue buttons side by side, the meaning in a well and the privacy link centred', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    // In Korean, as the mockup: the two names fit side by side at 390 px.
    await page.addInitScript(() => Object.defineProperty(navigator, 'languages', { configurable: true, get: () => ['ko-KR'] }));
    await seedSettings(page);
    await useAndroidBridge(page);
    await page.goto('/');
    await expect(page.locator('[data-view="home"]')).toBeVisible();
    await visitPractice(page);
    await expect(adChoiceSheet(page)).toBeVisible();
    await page.mouse.move(1, 1);
    const look = await page.evaluate(() => {
      const choices = Array.from(document.querySelectorAll('[data-action="choose-ad-consent"]'), (button) => ({ top: Math.round(button.getBoundingClientRect().top), background: getComputedStyle(button).backgroundColor, color: getComputedStyle(button).color }));
      const well = getComputedStyle(document.querySelector('[data-sheet="ad-choice"] .ad-choice-explain'));
      return { choices, well: { background: well.backgroundColor, radius: well.borderTopLeftRadius }, privacy: getComputedStyle(document.querySelector('[data-sheet="ad-choice"] [data-privacy-policy]').parentElement).textAlign };
    });
    expect(look.choices).toHaveLength(2);
    expect(look.choices[0]).toEqual(look.choices[1]);
    expect(look.choices[0].background).toBe('rgb(32, 104, 232)');
    expect(look.well).toEqual({ background: 'rgb(242, 244, 246)', radius: '12px' });
    expect(look.privacy).toBe('center');
  });
});

test('never asks for the ad choice in the web build, with the choice unknown and Practice left before', async ({ page }) => {
  await seedSettings(page, { adConsent: 'unknown', practiceVisited: true });

  await page.goto('/');
  await expect(page.locator('[data-view="home"]')).toBeVisible();
  await expect(adChoiceSheet(page)).toHaveCount(0);
  await visitPractice(page);

  await expect(adChoiceSheet(page)).toHaveCount(0);
  await expect(page.locator('[data-action="choose-ad-consent"]')).toHaveCount(0);
});

test('asks for the ad choice on the Android path only after Practice was left, and fetches the plugin only after it', async ({ page }) => {
  await seedSettings(page);
  await useAndroidBridge(page);
  const pluginScripts = recordPluginScripts(page);

  await page.goto('/');
  await expect(page.locator('[data-view="home"]')).toBeVisible();
  await expect(adChoiceSheet(page)).toHaveCount(0);
  await page.locator('[data-action="open-settings"]').click();
  await expect(page.locator('[data-view="settings"]')).toBeVisible();
  await page.locator('[data-action="open-library"]').click();
  await page.locator('[data-action="start-free-sing"]').click();
  await expect(page.locator('[data-view="practice"]')).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(pluginScripts).toEqual([]);

  await page.locator('[data-action="open-library"]').click();

  await expect(page.locator('[data-view="home"]')).toBeVisible();
  await expect(adChoiceSheet(page)).toBeVisible();
  await expect(adChoiceSheet(page).locator('[data-action="close-sheet"]')).toHaveCount(0);
  await expect(page.locator('[data-sheet="ad-choice"] [data-privacy-policy]')).toHaveAttribute('href', 'https://vocal-drill.pages.dev/privacy/');
  await page.waitForLoadState('networkidle');
  expect(pluginScripts).toEqual([]);

  await page.locator('[data-action="choose-ad-consent"][data-ad-consent="declined"]').click();

  await expect(adChoiceSheet(page)).toBeHidden();
  await expect.poll(() => pluginScripts.length).toBe(1);
  await page.locator('[data-action="open-settings"]').click();
  await expect(page.locator('.ad-consent-settings legend')).toHaveText('Ads');
  await expect(page.locator('[data-action="set-ad-consent"][data-ad-consent="declined"]')).toHaveAttribute('aria-pressed', 'true');
});

test('asks again on Home after a restart once Practice was left, and fetches the plugin once after the choice', async ({ page }) => {
  await seedSettings(page, { practiceVisited: true });
  await useAndroidBridge(page);
  const pluginScripts = recordPluginScripts(page);

  await page.goto('/');

  await expect(adChoiceSheet(page)).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(pluginScripts).toEqual([]);
  await page.reload();
  await expect(adChoiceSheet(page)).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(pluginScripts).toEqual([]);

  await page.locator('[data-action="choose-ad-consent"][data-ad-consent="accepted"]').click();

  await expect(adChoiceSheet(page)).toBeHidden();
  await expect.poll(() => pluginScripts.length).toBe(1);
  await page.reload();
  await expect(page.locator('[data-view="home"]')).toBeVisible();
  await expect(adChoiceSheet(page)).toHaveCount(0);
});

test('keeps the ad choice sheet inside the safe area', async ({ page }) => {
  await seedSettings(page, { practiceVisited: true });
  await useAndroidBridge(page);
  await page.setViewportSize({ width: 412, height: 915 });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: INSETS });
  await page.goto('/');
  await expect(adChoiceSheet(page)).toBeVisible();
  await entrancesEnded(page);

  const problems = await page.evaluate((insets) => {
    const found = [];
    for (const element of document.querySelectorAll('[data-sheet="ad-choice"] :is(h2, p, a, button)')) {
      const box = element.getBoundingClientRect();
      if (box.width <= 1 || box.height <= 1) {
        continue;
      }
      const name = `${element.tagName.toLowerCase()} "${(element.textContent ?? '').trim().slice(0, 24)}"`;
      if (box.top < insets.top - 0.5 || box.bottom > innerHeight - insets.bottom + 0.5) {
        found.push(`${name} spans ${box.top.toFixed(1)}–${box.bottom.toFixed(1)} px of a ${innerHeight} px screen`);
      }
      if (box.left < insets.left - 0.5 || box.right > innerWidth - insets.right + 0.5) {
        found.push(`${name} spans ${box.left.toFixed(1)}–${box.right.toFixed(1)} px of a ${innerWidth} px screen`);
      }
    }
    return found;
  }, INSETS);
  expect(problems).toEqual([]);
});

for (const locale of LOCALES) {
  test(`keeps the ad choice sheet title on one line at 320 px in ${locale}`, async ({ page }) => {
    await seedSettings(page, { practiceVisited: true, language: locale });
    await useAndroidBridge(page);
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto('/');
    await expect(adChoiceSheet(page)).toBeVisible();

    // Redesign §10 "320px 한 줄" with 12 px to spare, as Linux CI fonts run wider.
    const title = await page.evaluate(() => {
      const heading = document.querySelector('[data-sheet="ad-choice"] .sheet-header h2');
      const range = document.createRange();
      range.selectNodeContents(heading);
      const parent = heading.parentElement;
      const style = getComputedStyle(parent);
      const room = parent.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight);
      return {
        text: heading.textContent,
        lines: new Set(Array.from(range.getClientRects(), (rect) => Math.round(rect.top))).size,
        spare: room - range.getBoundingClientRect().width,
        overflows: heading.scrollWidth > heading.clientWidth + 0.5
      };
    });
    expect(title.lines, title.text).toBe(1);
    expect(title.overflows, title.text).toBe(false);
    expect(title.spare, title.text).toBeGreaterThanOrEqual(12);
  });
}

/**
 * Redesign §4 R1-6 6개 언어 문구 맞춤: text that leaves its box, and one-line elements (titles, group titles,
 * buttons) that take more than one line, or would with 12 px more text (Linux CI fonts run wider): a 12 px spacer is
 * put after the text of each for the check. Text that may wrap only has to stay inside its box and the screen.
 */
function textFitProblems(page, { oneLine = [], wraps = [] }) {
  return page.evaluate(({ oneLineSelectors, wrapSelectors }) => {
    const problems = [];
    const label = (selector, element) => `${selector} "${(element.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 48)}"`;
    const shown = (element) => {
      const box = element.getBoundingClientRect();
      return box.width > 0 && box.height > 0 && getComputedStyle(element).visibility !== 'hidden';
    };
    const textNodes = (element) => {
      const nodes = [];
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.textContent.trim() !== '') {
          nodes.push(node);
        }
      }
      return nodes;
    };
    const rectsOf = (nodes, extra) => {
      const rects = [];
      for (const node of nodes) {
        const range = document.createRange();
        range.selectNodeContents(node);
        rects.push(...Array.from(range.getClientRects()).filter((rect) => rect.width > 0));
      }
      return extra ? [...rects, extra.getBoundingClientRect()] : rects;
    };
    // A rect starts a new line when its middle is below the bottom of the line above. The glyph boxes of two lines
    // overlap when the line-height is at most the font's box (.button has line-height 1, the large h1 1.05), so an
    // overlap alone does not make one line; the 1 px spacer sits on the baseline, inside its line's glyph box.
    const lineCount = (rects) => {
      let lines = 0;
      let lineBottom = -Infinity;
      for (const rect of [...rects].sort((a, b) => a.top - b.top)) {
        if (rect.top + rect.height / 2 > lineBottom) {
          lines += 1;
          lineBottom = rect.bottom;
        } else {
          lineBottom = Math.max(lineBottom, rect.bottom);
        }
      }
      return lines;
    };
    const overflows = (element) => element.scrollWidth > element.clientWidth + 0.5;
    const outside = (element) => {
      const box = element.getBoundingClientRect();
      return box.left < -0.5 || box.right > innerWidth + 0.5;
    };
    const pageTooWide = () => document.scrollingElement.scrollWidth > innerWidth;
    for (const selector of oneLineSelectors) {
      const elements = Array.from(document.querySelectorAll(selector)).filter(shown);
      if (elements.length === 0) {
        problems.push(`${selector} is not shown`);
      }
      for (const element of elements) {
        const nodes = textNodes(element);
        const lines = lineCount(rectsOf(nodes));
        if (lines !== 1) {
          problems.push(`${label(selector, element)} takes ${lines} lines`);
        }
        if (overflows(element)) {
          problems.push(`${label(selector, element)} overflows: ${element.scrollWidth} px in ${element.clientWidth} px`);
        }
        if (outside(element)) {
          problems.push(`${label(selector, element)} leaves the screen`);
        }
        if (lines !== 1 || nodes.length === 0) {
          continue;
        }
        const wasTooWide = pageTooWide();
        const spacer = document.createElement('span');
        spacer.style.cssText = 'display: inline-block; inline-size: 12px; block-size: 1px; margin: 0; padding: 0;';
        nodes[nodes.length - 1].after(spacer);
        const spacedLines = lineCount(rectsOf(nodes, spacer));
        const spacedOverflow = overflows(element) || outside(element) || (!wasTooWide && pageTooWide());
        spacer.remove();
        if (spacedLines !== 1 || spacedOverflow) {
          problems.push(`${label(selector, element)} has less than 12 px to spare`);
        }
      }
    }
    for (const selector of wrapSelectors) {
      const elements = Array.from(document.querySelectorAll(selector)).filter(shown);
      if (elements.length === 0) {
        problems.push(`${selector} is not shown`);
      }
      for (const element of elements) {
        if (overflows(element)) {
          problems.push(`${label(selector, element)} overflows: ${element.scrollWidth} px in ${element.clientWidth} px`);
        }
        const box = element.getBoundingClientRect();
        const parent = element.parentElement.getBoundingClientRect();
        if (outside(element) || box.left < parent.left - 0.5 || box.right > parent.right + 0.5) {
          problems.push(`${label(selector, element)} [${box.left.toFixed(1)}, ${box.right.toFixed(1)}] leaves its box [${parent.left.toFixed(1)}, ${parent.right.toFixed(1)}]`);
        }
      }
    }
    if (pageTooWide()) {
      problems.push(`the page is ${document.scrollingElement.scrollWidth} px wide`);
    }
    return problems;
  }, { oneLineSelectors: oneLine, wrapSelectors: wraps });
}

// Redesign §4 R1-6 6개 언어 문구 맞춤 at 320 and 360 px: the ad choice sheet's body and buttons, its failure line
// (the practice visit not saved as the sheet opened), and the rows of the Android Settings: the ad personalisation
// choice and the device privacy options button. The plugin's web fallback answers the consent calls here with the
// privacy options form required (@capacitor-community/admob web.js), so that button shows after the choice.
for (const locale of LOCALES) {
  test(`fits the ad choice sheet and the Android Settings rows at 320 and 360 px in ${locale}`, async ({ page }) => {
    await seedSettings(page, { language: locale });
    await useAndroidBridge(page);
    await page.goto('/');
    await expect(page.locator('[data-view="home"]')).toBeVisible();
    // The settings record saved as Practice is left, which says it was visited, fails once.
    await page.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (value, key) {
        if (this.name === 'appSettings' && value?.practiceVisited === true) {
          IDBObjectStore.prototype.put = put;
          throw new DOMException('The practice visit save failed in the test.', 'QuotaExceededError');
        }
        return put.call(this, value, key);
      };
    });
    await visitPractice(page);
    await expect(adChoiceSheet(page)).toBeVisible();
    await expect(page.locator('[data-ad-choice-message]')).not.toBeEmpty();
    const problems = [];
    for (const width of [320, 360]) {
      await page.setViewportSize({ width, height: 640 });
      problems.push(...(await textFitProblems(page, {
        oneLine: ['[data-sheet="ad-choice"] .sheet-header h2', '[data-sheet="ad-choice"] [data-action="choose-ad-consent"]'],
        wraps: ['[data-sheet="ad-choice"] .sheet-body p', '[data-ad-choice-message]']
      })).map((problem) => `${width} ad choice: ${problem}`));
    }
    await page.locator('[data-action="choose-ad-consent"][data-ad-consent="declined"]').click();
    await expect(adChoiceSheet(page)).toBeHidden();
    await page.locator('[data-action="open-settings"]').click();
    await expect(page.locator('[data-action="set-ad-consent"]')).toHaveCount(2);
    await expect(page.locator('[data-action="open-ad-privacy-options"]')).toBeVisible();
    for (const width of [320, 360]) {
      await page.setViewportSize({ width, height: 640 });
      problems.push(...(await textFitProblems(page, {
        oneLine: ['.ad-consent-settings legend', '.ad-consent-settings .theme-option', '.settings-group .privacy-note > h3', '.settings-group .button', '[data-action="open-ad-privacy-options"]'],
        wraps: ['.ad-consent-settings > p', '.settings-group .privacy-note p']
      })).map((problem) => `${width} Android settings: ${problem}`));
    }
    expect(problems).toEqual([]);
  });
}
