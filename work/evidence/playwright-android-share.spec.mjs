import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { onboardingCopy, youtubeCopy } from '../../src/i18n/catalog.ts';

// Redesign 2026-11 §7 "R2-2 구현 기준" in the production build on the Android path, with a fake AppShell plugin in place
// of the native one: it keeps one share, announces it with "vocaldrill:share" once the app reports it listens, and
// answers the clipboard. A share opens Home's add-song sheet with its text, at once or once the app shows its first
// screen; a share into Practice ends it first. The sheet asks the plugin whether the clipboard holds text, reads it only
// on the tap, and never touches the web clipboard. Onboarding ③ starts with the YouTube item. The Android-only button
// and notice fit 320 px in six languages. The native plugin itself is checked on the emulator.

const FAKE_API = readFileSync(new URL('./fake-youtube-iframe-api.js', import.meta.url), 'utf8');
const VIDEO = 'dQw4w9WgXcQ';
const LINK = `https://youtu.be/${VIDEO}`;
const LOCALES = ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'];
const LANGUAGE_TAGS = { ko: 'ko-KR', en: 'en-US', ja: 'ja-JP', 'zh-CN': 'zh-CN', 'zh-TW': 'zh-TW', es: 'es-ES' };

/**
 * The app's store as the app creates it, filled before the app opens it: the given settings (onboarding finished unless
 * told otherwise, the ad choice made) and songs. A later load of the page finds the store and changes nothing.
 */
function seedStore(page, settings = {}, templates = []) {
  return page.addInitScript((seed) => {
    if (location.protocol === 'about:' || window.__seeded) {
      return;
    }
    window.__seeded = true;
    const request = indexedDB.open('vocal-practice-helper', 3);
    request.addEventListener('upgradeneeded', () => {
      const database = request.result;
      for (const [name, keyPath] of [['templates', 'id'], ['blobs', 'key'], ['recordings', 'id'], ['activeRecordings', 'id'], ['appSettings', 'id']]) {
        database.createObjectStore(name, { keyPath });
      }
      request.transaction.objectStore('recordings').createIndex('byTemplateId', 'templateId');
      database.createObjectStore('recordingChunks', { keyPath: 'id' }).createIndex('byRecordingId', 'recordingId');
      request.transaction.objectStore('appSettings').put({ id: 'app-settings', onboardingCompleted: true, adConsent: 'accepted', practiceVisited: true, ...seed.settings });
      for (const template of seed.templates) {
        request.transaction.objectStore('templates').put(template);
      }
    });
    request.addEventListener('success', () => request.result.close());
  }, { settings, templates });
}

/** A stored YouTube song of 30 s, as R2-1 saves one. */
function youtubeSong(id) {
  return {
    id,
    name: 'Seeded Song',
    type: 'song',
    source: { kind: 'youtube', videoId: VIDEO, title: 'Seeded Song (Official MV)', durationSec: 30, blobKey: null },
    segment: null,
    semitoneShift: 0,
    tempoRate: 1,
    loopCount: 3,
    restSeconds: 2,
    referencePitches: [],
    sections: [],
    createdAt: 1,
    updatedAt: 1,
    lastPracticedAt: 10
  };
}

/** The app settings and the last practice song as stored. */
function storedSettings(page) {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('vocal-practice-helper');
    request.addEventListener('error', () => reject(request.error));
    request.addEventListener('success', () => {
      const database = request.result;
      const store = database.transaction('appSettings').objectStore('appSettings');
      const settings = store.get('app-settings');
      const last = store.get('last-practice');
      store.transaction.addEventListener('complete', () => {
        database.close();
        resolve({ practiceVisited: settings.result?.practiceVisited ?? false, lastPractice: last.result?.templateId ?? null });
      });
    });
  }));
}

/**
 * The Android bridge with a fake AppShell plugin (redesign §7 R2-2): `window.__shell` holds the kept share, whether the
 * app listens, the clipboard and every call; `window.__share(text)` is a share arriving as native announces it. The web
 * clipboard API counts every use, so a test can tell it was never asked.
 */
function useAndroidShell(page, { kept = null, clipboard = { has: false, text: null }, announceOnReady = true } = {}) {
  return page.addInitScript((seed) => {
    const shell = { kept: seed.kept, ready: false, clipboard: seed.clipboard, calls: [], webClipboardUses: 0 };
    window.__shell = shell;
    const announce = () => {
      if (shell.ready && shell.kept !== null) {
        setTimeout(() => window.dispatchEvent(new Event('vocaldrill:share')), 0);
      }
    };
    window.__share = (text) => {
      shell.kept = text;
      announce();
    };
    const answer = (method, options) => {
      switch (method) {
        case 'setShareHandlerReady':
          shell.ready = options.ready === true;
          // A test can lose this announcement, as a page that was not listening yet would.
          if (seed.announceOnReady) {
            announce();
          }
          return undefined;
        case 'takeSharedText': {
          const text = shell.kept;
          shell.kept = null;
          return text === null ? {} : { text };
        }
        case 'hasClipboardText':
          return { value: shell.clipboard.has };
        case 'readClipboardText':
          return shell.clipboard.text === null ? {} : { text: shell.clipboard.text };
        default:
          return undefined;
      }
    };
    window.Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => 'android',
      isPluginAvailable: (name) => name === 'AppShell',
      nativePromise: async (plugin, method, options) => {
        shell.calls.push(method);
        return answer(method, options);
      }
    };
    const count = () => {
      shell.webClipboardUses += 1;
      return Promise.reject(new Error('the web clipboard must not be used on Android'));
    };
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { readText: count, read: count } });
    Object.defineProperty(navigator, 'permissions', { configurable: true, value: { query: count } });
  }, { kept, clipboard, announceOnReady });
}

/** Serves YouTube from routes (the fake IFrame API, an embed page, no oEmbed title); every other request off the machine fails. */
async function routeYouTube(page) {
  await page.route((url) => url.hostname !== '127.0.0.1', (route) => route.abort());
  await page.route('https://www.youtube.com/iframe_api', (route) => route.fulfill({ contentType: 'text/javascript', body: FAKE_API }));
  await page.route('https://www.youtube.com/embed/**', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }));
  await page.route('https://www.youtube.com/oembed?**', (route) => route.fulfill({ status: 404, headers: { 'Access-Control-Allow-Origin': '*' }, body: 'Not Found' }));
}

function useLanguage(page, locale) {
  return page.addInitScript((tag) => {
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => [tag] });
  }, LANGUAGE_TAGS[locale]);
}

const fakeLog = (page) => page.evaluate(() => window.__fakeYouTubeLog ?? []);
const shellState = (page) => page.evaluate(() => ({ calls: window.__shell.calls, webClipboardUses: window.__shell.webClipboardUses, kept: window.__shell.kept }));
const sheet = (page) => page.locator('[data-sheet-layer="add-song"]');
const linkField = (page) => page.locator('[data-sheet="add-song"] input[name="youtube-link"]');
const linkMessage = (page) => page.locator('[data-sheet="add-song"] [data-youtube-link-message]');

test.beforeEach(async ({ page }) => {
  await useLanguage(page, 'ko');
  await routeYouTube(page);
});

test('opens a share kept before the app was ready on Home\'s sheet once, and the song only on Open', async ({ page }) => {
  await useAndroidShell(page, { kept: `이 노래 ${LINK}?si=share` });
  await seedStore(page);
  await page.goto('/');

  await expect(page.locator('[data-view="home"]')).toBeVisible();
  await expect(sheet(page)).toBeVisible();
  await expect(linkField(page)).toHaveValue(`이 노래 ${LINK}?si=share`);
  await expect(linkMessage(page)).toHaveText('');
  await page.waitForTimeout(300);
  const { calls, kept } = await shellState(page);
  expect(calls.filter((call) => call === 'setShareHandlerReady')).toEqual(['setShareHandlerReady']);
  expect(calls.filter((call) => call === 'hasClipboardText')).toHaveLength(1);
  expect(kept).toBeNull();
  await expect(page.locator('[data-practice-screen]')).toHaveCount(0);

  await page.locator('[data-action="open-youtube-link"]').click();
  await expect(page.locator('[data-practice-screen]')).toBeVisible();
  await expect(page.locator('[data-youtube-player-host] iframe')).toHaveAttribute('src', new RegExp(`/embed/${VIDEO}\\?`));
});

test('ends Practice for a share and says on Home\'s sheet why the text opens no video', async ({ page }) => {
  await useAndroidShell(page);
  await seedStore(page);
  await page.goto('/');
  await page.locator('[data-action="start-free-sing"]').click();
  await expect(page.locator('[data-view="practice"]')).toBeVisible();

  await page.evaluate(() => window.__share('https://example.com/watch?v=dQw4w9WgXcQ'));

  await expect(page.locator('[data-view="home"]')).toBeVisible();
  await expect(sheet(page)).toBeVisible();
  await expect(linkField(page)).toHaveValue('https://example.com/watch?v=dQw4w9WgXcQ');
  await expect(linkMessage(page)).toHaveText(youtubeCopy('ko').rejection['not-youtube']);
});

test('takes a share kept before the app was ready on its ready answer, with no announcement', async ({ page }) => {
  await useAndroidShell(page, { kept: LINK, announceOnReady: false });
  await seedStore(page);
  await page.goto('/');

  await expect(sheet(page)).toBeVisible();
  await expect(linkField(page)).toHaveValue(LINK);
  const { calls, kept } = await shellState(page);
  expect(calls.filter((call) => call === 'takeSharedText')).toEqual(['takeSharedText']);
  expect(kept).toBeNull();
});

test('ends a playing Practice for a share as End practice does: the video paused, the visit and the song saved', async ({ page }) => {
  await useAndroidShell(page);
  await seedStore(page, { practiceVisited: false }, [youtubeSong('yt-1')]);
  await page.goto('/');
  await page.locator('[data-action="open-template"][data-template-id="yt-1"]').click();
  await expect(page.locator('[data-youtube-player-host] iframe')).toHaveCount(1);
  await expect(page.locator('[data-microphone-gate]')).toHaveCount(0, { timeout: 15_000 });
  const transport = page.locator('[data-action="toggle-playback"]');
  await transport.click();
  await expect(transport).toHaveAttribute('data-playback-state', 'playing');
  await expect.poll(async () => page.evaluate(() => window.__fakeYouTubePlayers.at(-1).state)).toBe(1);
  const before = (await fakeLog(page)).length;

  await page.evaluate(() => window.__share('https://youtu.be/AAAAAAAAAAA'));

  await expect(page.locator('[data-view="home"]')).toBeVisible();
  await expect(sheet(page)).toBeVisible();
  await expect(linkField(page)).toHaveValue('https://youtu.be/AAAAAAAAAAA');
  expect((await fakeLog(page)).slice(before).some((entry) => entry.call === 'pauseVideo')).toBe(true);
  await expect.poll(() => storedSettings(page)).toEqual({ practiceVisited: true, lastPractice: 'yt-1' });
});

test('waits through onboarding with a share, and opens it once onboarding was skipped', async ({ page }) => {
  await useAndroidShell(page, { kept: LINK });
  await seedStore(page, { onboardingCompleted: false });
  await page.goto('/');

  await expect(page.locator('[data-view="onboarding"]')).toBeVisible();
  await page.waitForTimeout(300);
  await expect(sheet(page)).toHaveCount(0);
  await page.locator('[data-action="onboarding-skip"]').click();

  await expect(sheet(page)).toBeVisible();
  await expect(linkField(page)).toHaveValue(LINK);
});

test('offers the copied link from the plugin clipboard, reads it only on the tap, and never uses the web clipboard', async ({ page }) => {
  await useAndroidShell(page, { clipboard: { has: true, text: 'https://example.com/' } });
  await seedStore(page);
  await page.goto('/');

  await page.locator('[data-action="open-youtube-link-sheet"]').click();
  await expect(page.locator('[data-action="open-copied-text"]')).toHaveText(youtubeCopy('ko').openCopiedText);
  expect((await shellState(page)).calls).not.toContain('readClipboardText');
  await page.locator('[data-action="open-copied-text"]').click();
  await expect(linkField(page)).toHaveValue('https://example.com/');
  await expect(linkMessage(page)).toHaveText(youtubeCopy('ko').rejection['not-youtube']);

  await page.evaluate(() => {
    window.__shell.clipboard = { has: true, text: '' };
  });
  await page.locator('[data-action="open-copied-text"]').click();
  await expect(linkMessage(page)).toHaveText(youtubeCopy('ko').noCopiedText);

  const { calls, webClipboardUses } = await shellState(page);
  expect(calls.filter((call) => call === 'readClipboardText')).toHaveLength(2);
  expect(webClipboardUses).toBe(0);
});

test('opens Home\'s sheet on the link field from the YouTube item of onboarding ③, and saves onboarding finished', async ({ page }) => {
  await useAndroidShell(page);
  await seedStore(page, { onboardingCompleted: false });
  await page.goto('/');
  await page.locator('[data-action="onboarding-next"]').click();
  await page.locator('[data-action="onboarding-later"]').click();
  await expect(page.locator('.onboarding-options [data-action]').first()).toHaveAttribute('data-action', 'onboarding-youtube-link');
  await expect(page.locator('[data-onboarding-youtube-note]')).toHaveText(onboardingCopy('ko').youtubeOptionNote);

  await page.locator('[data-action="onboarding-youtube-link"]').click();

  await expect(page.locator('[data-view="home"]')).toBeVisible();
  await expect(sheet(page)).toBeVisible();
  await expect(linkField(page)).toBeFocused();
  await page.reload();
  await expect(page.locator('[data-view="home"]')).toBeVisible();
});

/** Every rule of a one-line text (with 12 px to spare) or a wrapping text inside its box the page breaks. */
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
        if (overflows(element) || outside(element)) {
          problems.push(`${label(selector, element)} overflows`);
        }
        if (lines !== 1 || nodes.length === 0) {
          continue;
        }
        const spacer = document.createElement('span');
        spacer.style.cssText = 'display: inline-block; inline-size: 12px; block-size: 1px; margin: 0; padding: 0;';
        nodes[nodes.length - 1].after(spacer);
        const spaced = lineCount(rectsOf(nodes, spacer)) !== 1 || overflows(element) || outside(element);
        spacer.remove();
        if (spaced) {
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
        const box = element.getBoundingClientRect();
        const parent = element.parentElement.getBoundingClientRect();
        if (overflows(element) || outside(element) || box.left < parent.left - 0.5 || box.right > parent.right + 0.5) {
          problems.push(`${label(selector, element)} leaves its box`);
        }
      }
    }
    if (document.scrollingElement.scrollWidth > innerWidth) {
      problems.push(`the page is ${document.scrollingElement.scrollWidth} px wide`);
    }
    return problems;
  }, { oneLineSelectors: oneLine, wrapSelectors: wraps });
}

// Redesign §7 R2-2 문구: the Android-only open of the copied link keeps one line with 12 px to spare, and its notice
// wraps inside the sheet, at 320 and 360 px in every language.
for (const locale of LOCALES) {
  test(`fits the copied link open and its notice at 320 and 360 px in ${locale}`, async ({ page }) => {
    await useLanguage(page, locale);
    await useAndroidShell(page, { clipboard: { has: true, text: null } });
    await seedStore(page);
    await page.goto('/');
    await page.locator('[data-action="open-youtube-link-sheet"]').click();
    await page.locator('[data-action="open-copied-text"]').click();
    await expect(linkMessage(page)).toHaveText(youtubeCopy(locale).noCopiedText);

    const problems = [];
    for (const width of [320, 360]) {
      await page.setViewportSize({ width, height: 640 });
      problems.push(...(await textFitProblems(page, { oneLine: ['[data-action="open-copied-text"]'], wraps: ['[data-youtube-link-message]'] })).map((problem) => `${width}: ${problem}`));
    }
    expect(problems).toEqual([]);
  });
}
