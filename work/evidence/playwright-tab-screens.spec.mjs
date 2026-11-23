import { test, expect } from '@playwright/test';
import { SAVED_WARMUP } from './saved-warmup.mjs';
import { Buffer } from 'node:buffer';

// Redesign 2026-11 §4 "R1-4 구현 기준" in the production build: the tabs, Home (S2), My songs (S7), the add-song
// sheet (S3), free sing and the warm-up program. Headings, tabs and tiles stay on one line at 320 px in every
// locale; the entries take the taps §10 allows; a song being added blocks every other press; the lists keep what
// the student is doing when they redraw.

const LOCALES = ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'];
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
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => ['ko-KR'] });
  });
});

/** A mono float WAV of consecutive tones, so the local analysis finds one reference note per tone. */
function createMelodyWav(frequenciesHz, secondsPerNote = 1.5) {
  const sampleRate = 8_000;
  const samples = Math.round(sampleRate * secondsPerNote * frequenciesHz.length);
  const wav = Buffer.alloc(44 + samples * 4);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + samples * 4, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(3, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 4, 28);
  wav.writeUInt16LE(4, 32);
  wav.writeUInt16LE(32, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(samples * 4, 40);
  for (let index = 0; index < samples; index += 1) {
    const timeSec = index / sampleRate;
    const frequencyHz = frequenciesHz[Math.min(frequenciesHz.length - 1, Math.floor(timeSec / secondsPerNote))];
    wav.writeFloatLE(0.35 * Math.sin(2 * Math.PI * frequencyHz * timeSec), 44 + index * 4);
  }
  return wav;
}

const MELODY = { name: 'melody.wav', mimeType: 'audio/wav', buffer: createMelodyWav([220, 247, 262, 294]) };

/** The reference events stored for every song, read from the app's own store. */
function storedReferenceCounts(page) {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('vocal-practice-helper');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const all = request.result.transaction('templates', 'readonly').objectStore('templates').getAll();
      all.onerror = () => reject(all.error);
      all.onsuccess = () => {
        request.result.close();
        resolve(all.result.filter((template) => template.type === 'song').map((template) => template.referencePitches?.length ?? 0));
      };
    };
  }));
}

function tab(page, action) {
  return page.locator(`[data-tab-bar] [data-action="${action}"]`);
}

function pressBack(page) {
  return page.evaluate(() => window.dispatchEvent(new CustomEvent('vocaldrill:back')));
}

async function addSong(page, source = BUNDLED_AUDIO) {
  await page.locator('[data-song-file-input]').setInputFiles(source);
  await expect(page.locator('[data-practice-screen]')).toBeVisible();
}

async function chooseLanguage(page, locale) {
  await page.locator('[data-action="open-settings"]').click();
  await page.locator(`[data-language-option="${locale}"]`).click();
  await expect(page.locator('html')).toHaveAttribute('lang', locale);
  await page.locator('[data-action="open-library"]').click();
  await expect(page.locator('[data-view="home"]')).toBeVisible();
}

/** Every microphone request returns a steady 220 Hz (A3) tone. */
async function useA3Microphone(page) {
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      configurable: true,
      value: async () => {
        const context = new AudioContext();
        const oscillator = context.createOscillator();
        oscillator.frequency.value = 220;
        const destination = context.createMediaStreamDestination();
        oscillator.connect(destination);
        oscillator.start();
        await context.resume();
        return destination.stream;
      }
    });
  });
}

/** Counts every press of the page the student makes, as §10 counts app taps. */
async function countTaps(page) {
  await page.evaluate(() => {
    window.__appTaps = 0;
    document.addEventListener('pointerdown', () => {
      window.__appTaps += 1;
    }, true);
  });
}

/**
 * Each element that does not stay on one line with at least 12 px to spare (redesign §10 "320px 한 줄", Linux CI
 * fonts run wider): its text lines, its own overflow and the room its parent leaves it beside the other children of
 * a row (an icon, a button), against the width of its text.
 */
function oneLineProblems(page, selectors) {
  return page.evaluate((list) => {
    const problems = [];
    const roomFor = (element) => {
      const parent = element.parentElement;
      const style = getComputedStyle(parent);
      const content = parent.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight);
      if (!style.display.includes('flex') || !style.flexDirection.startsWith('row')) {
        return content;
      }
      const others = Array.from(parent.children).filter((child) => child !== element);
      const gap = Number.parseFloat(style.columnGap) || 0;
      return others.reduce((room, child) => room - child.getBoundingClientRect().width - gap, content);
    };
    for (const selector of list) {
      const elements = document.querySelectorAll(selector);
      if (elements.length === 0) {
        problems.push(`${selector} is not shown`);
      }
      for (const element of elements) {
        const range = document.createRange();
        range.selectNodeContents(element);
        const lines = new Set(Array.from(range.getClientRects(), (rect) => Math.round(rect.top))).size;
        const spare = roomFor(element) - range.getBoundingClientRect().width;
        const name = `${selector} "${(element.textContent ?? '').trim()}"`;
        if (lines !== 1) {
          problems.push(`${name} takes ${lines} lines`);
        }
        if (element.scrollWidth > element.clientWidth + 0.5) {
          problems.push(`${name} overflows: ${element.scrollWidth} px in ${element.clientWidth} px`);
        }
        if (spare < 12) {
          problems.push(`${name} has ${spare.toFixed(1)} px spare`);
        }
      }
    }
    if (document.scrollingElement.scrollWidth > innerWidth) {
      problems.push(`the page is ${document.scrollingElement.scrollWidth} px wide`);
    }
    return problems;
  }, selectors);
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

test('keeps the Home title, the tiles, the tabs and the My songs heading on one line at 320 px in every locale', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/');
  await addSong(page);
  await page.locator('[data-action="open-library"]').click();
  await addSong(page);
  await page.locator('[data-action="open-library"]').click();
  const problems = [];
  for (const locale of LOCALES) {
    if (locale !== 'ko') {
      await chooseLanguage(page, locale);
    }
    problems.push(...(await oneLineProblems(page, ['#home-title', '.start-tile > span', '.tab-button > span', '#new-start-title', '#recent-title'])).map((problem) => `${locale} home: ${problem}`));
    await tab(page, 'open-my-songs').click();
    await expect(page.locator('[data-song-row]')).toHaveCount(2);
    problems.push(...(await oneLineProblems(page, ['#my-songs-title > span', '.tab-button > span'])).map((problem) => `${locale} my songs: ${problem}`));
    await tab(page, 'open-history').click();
    await expect(page.locator('[data-history-screen]')).toBeVisible();
    problems.push(...(await oneLineProblems(page, ['#history-title', '.tab-button > span', '.history-ranges .tab-section-title', '.history-ranges .button'])).map((problem) => `${locale} history: ${problem}`));
    await tab(page, 'open-home').click();
  }
  expect(problems).toEqual([]);
});

// Redesign §4 R1-5 (S11): the Settings group titles and the earphone guide and notices sheet titles stay on one line
// at 320 px.
test('keeps the Settings group titles and the earphone and notices sheet titles on one line at 320 px in every locale', async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/');
  await expect(page.locator('[data-view="home"]')).toBeVisible();
  const problems = [];
  for (const locale of LOCALES) {
    if (locale !== 'ko') {
      await chooseLanguage(page, locale);
    }
    await page.locator('[data-action="open-settings"]').click();
    await expect(page.locator('.settings-group-title')).toHaveCount(5);
    problems.push(...(await oneLineProblems(page, ['.settings-group-title'])).map((problem) => `${locale} settings: ${problem}`));
    await page.locator('[data-action="open-earphone-guide"]').click();
    await expect(page.locator('[data-sheet-layer="earphone"]')).toBeVisible();
    problems.push(...(await oneLineProblems(page, ['[data-sheet="earphone"] .sheet-header h2'])).map((problem) => `${locale} earphone sheet: ${problem}`));
    await page.locator('[data-sheet="earphone"] [data-action="close-sheet"]').click();
    await expect(page.locator('[data-sheet-layer="earphone"]')).toBeHidden();
    await page.locator('[data-third-party-notices]').click();
    await expect(page.locator('[data-sheet-layer="notices"]')).toBeVisible();
    problems.push(...(await oneLineProblems(page, ['[data-sheet="notices"] .sheet-header h2'])).map((problem) => `${locale} notices sheet: ${problem}`));
    await page.locator('[data-sheet="notices"] [data-action="close-sheet"]').click();
    await expect(page.locator('[data-sheet-layer="notices"]')).toBeHidden();
    await page.locator('[data-action="open-library"]').click();
    await expect(page.locator('[data-view="home"]')).toBeVisible();
  }
  expect(problems).toEqual([]);
});

// Redesign §4 S11 정보 (2026-11-22): the open-source notices open in a sheet over Settings with the file the app
// carries; the page does not leave (in the Android app a page that left lost the back button), the text scrolls in
// the sheet, and back closes the sheet only.
test('shows the open-source notices in a sheet over Settings without leaving the page, and back closes only the sheet', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.locator('[data-view="home"]')).toBeVisible();
  await page.locator('[data-action="open-settings"]').click();
  await expect(page.locator('[data-view="settings"]')).toBeVisible();
  const url = page.url();
  const pages = page.context().pages().length;

  await page.locator('[data-third-party-notices]').click();

  const text = page.locator('[data-sheet="notices"] [data-notices-text]');
  await expect(text).toContainText('Vocal Drill third-party software notices');
  expect(page.url()).toBe(url);
  expect(page.context().pages()).toHaveLength(pages);
  // The long file scrolls inside the sheet, which stays within the screen once it has risen into place.
  await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== 'running'));
  const sheet = await page.locator('[data-sheet="notices"]').evaluate((element) => {
    const body = element.querySelector('.sheet-body');
    return { scrollsInside: body.scrollHeight > body.clientHeight, fits: element.getBoundingClientRect().bottom <= window.innerHeight + 1 };
  });
  expect(sheet).toEqual({ scrollsInside: true, fits: true });

  await page.goBack();
  await expect(page.locator('[data-sheet-layer="notices"]')).toBeHidden();
  await expect(page.locator('[data-view="settings"]')).toBeVisible();
  expect(page.url()).toBe(url);
});

// Redesign §4 R1-4 and §10: free sing shows the live note one app tap after Home, the lane takes every height left
// and the screen does not scroll at 360×800; the transport has only recording and the settings.
test('shows the live note one tap after Home in free sing, with the lane filling a screen that does not scroll', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await useA3Microphone(page);
  await page.goto('/');
  await expect(page.locator('[data-view="home"]')).toBeVisible();
  await countTaps(page);

  await page.locator('[data-action="start-free-sing"]').click();

  await expect(page.locator('[data-live-note]')).toHaveText('1옥 라 · A3', { timeout: 15_000 });
  expect(await page.evaluate(() => window.__appTaps)).toBe(1);
  await expect(page.locator('[data-practice-title]')).toHaveText('그냥 불러 보기');
  await expect(page.locator('[data-practice-media]')).toHaveCount(0);
  await expect(page.locator('[data-practice-transport] button')).toHaveCount(2);
  await expect(page.locator('[data-action="toggle-playback"]')).toHaveCount(0);
  const layout = await page.evaluate(() => {
    const box = (selector) => document.querySelector(selector).getBoundingClientRect();
    return {
      scrolls: document.scrollingElement.scrollHeight > innerHeight,
      headerBottom: box('.practice-header').bottom,
      laneTop: box('[data-practice-lane]').top,
      laneBottom: box('[data-practice-lane]').bottom,
      statusTop: box('.practice-screen > .practice-message').top,
      transportTop: box('[data-practice-transport]').top
    };
  });
  expect(layout.scrolls).toBe(false);
  // Only the gaps of the stack lie between the top line, the lane, the status line and the transport.
  expect(layout.laneTop - layout.headerBottom).toBeLessThanOrEqual(24);
  expect(layout.statusTop - layout.laneBottom).toBeLessThanOrEqual(24);
  expect(layout.transportTop - layout.laneBottom).toBeLessThanOrEqual(64);
});

// Redesign §10 "파일 4탭": the file tile opens the system picker at once (no sheet) and the song plays with the next tap.
test('plays a song picked from the Home file tile within two app taps', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[data-view="home"]')).toBeVisible();
  await countTaps(page);

  const chooser = page.waitForEvent('filechooser');
  await page.locator('[data-action="pick-song-file"]').click();
  await (await chooser).setFiles(BUNDLED_AUDIO);
  await expect(page.locator('[data-practice-screen]')).toBeVisible();
  await expect(page.locator('[data-action="toggle-playback"]')).toBeEnabled({ timeout: 15_000 });
  await page.locator('[data-action="toggle-playback"]').click();

  await expect(page.locator('[data-action="toggle-playback"]')).toHaveAttribute('data-playback-state', 'playing');
  expect(await page.evaluate(() => window.__appTaps)).toBeLessThanOrEqual(4);
  expect(await page.evaluate(() => window.__appTaps)).toBe(2);
  await expect(page.locator('[data-sheet-layer]:not([hidden])')).toHaveCount(0);
});

// Redesign §4 R1-4 automatic reference: the reference made on the first open is stored, so the song shows it after a
// reload without analysing again; the resume card names the song, its range and its key.
test('keeps the automatic reference and the resume card of a fresh melody song after a reload', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/');
  await addSong(page, MELODY);
  await expect(page.locator('[data-reference-estimate-badge]')).toBeVisible({ timeout: 20_000 });
  await page.locator('[data-action="open-library"]').click();

  // The result is stored on the song: one song, with the reference events the analysis found.
  await expect.poll(async () => (await storedReferenceCounts(page))[0] ?? 0, { timeout: 10_000 }).toBeGreaterThan(0);
  const [stored] = await storedReferenceCounts(page);

  await page.reload();
  expect(await storedReferenceCounts(page)).toEqual([stored]);
  await expect(page.locator('[data-resume-name]')).toHaveText('melody');
  await expect(page.locator('[data-resume-range]')).toHaveText('곡 전체');
  await expect(page.locator('[data-resume-summary]')).toHaveText('원키');
  await page.evaluate(() => {
    window.__analysing = false;
    new MutationObserver(() => {
      if (document.querySelector('.practice-screen > .practice-message')?.textContent?.includes('기준 만드는 중')) {
        window.__analysing = true;
      }
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  await page.locator('[data-action="resume-practice"]').click();

  await expect(page.locator('[data-reference-estimate-badge]')).toBeVisible();
  await page.waitForTimeout(1_000);
  expect(await page.evaluate(() => window.__analysing)).toBe(false);
  expect(await storedReferenceCounts(page)).toEqual([stored]);
});

// Redesign §4 R1-4: while a picked file is prepared, no tile, tab, row, resume, Settings or back is taken, and the
// song then opens. The decode is held by the test so the preparation lasts.
test('takes no other press and no back while a song is prepared, then opens it', async ({ page }) => {
  await page.addInitScript(() => {
    const decode = AudioContext.prototype.decodeAudioData;
    AudioContext.prototype.decodeAudioData = function heldDecode(...args) {
      if (!window.__holdDecode) {
        return decode.apply(this, args);
      }
      return new Promise((resolve) => {
        window.__releaseDecode = resolve;
      }).then(() => decode.apply(this, args));
    };
  });
  await page.goto('/');
  await addSong(page);
  await page.locator('[data-action="open-library"]').click();
  await expect(page.locator('[data-resume-card]')).toBeVisible();
  await page.evaluate(() => {
    window.__holdDecode = true;
  });

  await page.locator('[data-song-file-input]').setInputFiles({ name: 'second.wav', mimeType: 'audio/wav', buffer: createMelodyWav([330], 2) });
  await expect(page.locator('[data-action="pick-song-file"]')).toHaveAttribute('aria-busy', 'true');
  await expect(page.locator('.home-message')).toHaveText('곡 준비 중…');
  for (const selector of ['[data-action="pick-song-file"]', '[data-action="open-warmup-program"]', '[data-action="start-free-sing"]', '[data-tab-bar] [data-action="open-my-songs"]', '[data-action="resume-practice"]', '[data-action="open-settings"]', '[data-recent-song] [data-action="open-template"]']) {
    await expect(page.locator(selector).first(), selector).toBeDisabled();
  }
  await page.locator('[data-action="start-free-sing"]').click({ force: true });
  await page.locator('[data-tab-bar] [data-action="open-my-songs"]').click({ force: true });
  await pressBack(page);
  await expect(page.locator('[data-view="home"]')).toBeVisible();

  await page.waitForFunction(() => typeof window.__releaseDecode === 'function');
  await page.evaluate(() => window.__releaseDecode());

  await expect(page.locator('[data-practice-title]')).toHaveText('second');
  await expect(page.locator('[data-action="toggle-playback"]')).toHaveAttribute('data-playback-state', 'idle');
});

// Redesign §4 R1-4: a failed add says why where the file was picked, and the same file picked again is processed again.
test('processes the same file again after it could not be added', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => {
    window.__preparing = 0;
    new MutationObserver(() => {
      if (document.querySelector('.home-message')?.textContent === '곡 준비 중…') {
        window.__preparing += 1;
      }
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  const broken = { name: 'broken.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('not an audio file') };

  await page.locator('[data-song-file-input]').setInputFiles(broken);
  await expect(page.locator('.home-message')).toHaveText('원곡 파일을 이 기기에서 열 수 없습니다.');
  await page.locator('[data-song-file-input]').setInputFiles(broken);
  await expect.poll(() => page.evaluate(() => window.__preparing)).toBe(2);
  await expect(page.locator('.home-message')).toHaveText('원곡 파일을 이 기기에서 열 수 없습니다.');
  await expect(page.locator('[data-view="home"]')).toBeVisible();
  await expect(page.locator('[data-recent-song]')).toHaveCount(0);
});

/**
 * Makes the take list of My songs fail: at once, or, with `held`, only once window.__releaseTakes() is called, so the
 * failure redraws My songs while the student is doing something there.
 */
async function failTakeList(page, { held }) {
  await page.addInitScript((isHeld) => {
    const getAll = IDBObjectStore.prototype.getAll;
    IDBObjectStore.prototype.getAll = function failingGetAll(...args) {
      if (this.name !== 'recordings' || !window.__failTakes) {
        return getAll.apply(this, args);
      }
      if (!isHeld) {
        throw new DOMException('The take list cannot be read.', 'UnknownError');
      }
      const request = getAll.apply(this, args);
      const addEventListener = request.addEventListener.bind(request);
      request.addEventListener = (type, listener, options) => {
        if (type !== 'success') {
          return addEventListener(type, listener, options);
        }
        // The success is handed on late, after its transaction ended, so the read of the song names fails.
        return addEventListener(type, () => {
          new Promise((resolve) => {
            window.__releaseTakes = resolve;
          }).then(() => listener());
        }, options);
      };
      return request;
    };
  }, held);
}

test('says the take list could not be read and shows the take count as unknown', async ({ page }) => {
  await failTakeList(page, { held: false });
  await page.goto('/');
  await addSong(page);
  await page.locator('[data-action="open-library"]').click();
  await page.evaluate(() => {
    window.__failTakes = true;
  });

  await tab(page, 'open-my-songs').click();

  await expect(page.locator('.my-songs-message')).toHaveText('테이크 목록을 불러오지 못했어요');
  await expect(page.locator('[data-song-summary]')).toContainText('테이크 —');
  await expect(page.locator('[data-song-summary]')).not.toContainText('테이크 0개');
  await page.locator('[data-action="toggle-song-row"]').click();
  await expect(page.locator('[data-take-empty]')).toHaveCount(0);
});

test('keeps the open row and the name being typed, with an open composition, when My songs is redrawn', async ({ page }) => {
  await failTakeList(page, { held: true });
  await page.goto('/');
  await addSong(page);
  await page.locator('[data-action="open-library"]').click();
  await page.evaluate(() => {
    window.__failTakes = true;
  });
  await tab(page, 'open-my-songs').click();
  await page.locator('[data-action="toggle-song-row"]').click();
  await page.locator('[data-action="rename-song"]').click();
  const field = page.locator('input[name="song-name"]');
  await field.fill('새 이름 ');
  await field.press('End');
  // A property, not an attribute: a redraw brings the attributes back to the markup, but keeps the element itself.
  await field.evaluate((input) => {
    input.keptProbe = true;
  });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.imeSetComposition', { text: 'ㅎ', selectionStart: 1, selectionEnd: 1 });

  await page.waitForFunction(() => typeof window.__releaseTakes === 'function');
  await page.evaluate(() => window.__releaseTakes());
  await expect(page.locator('.my-songs-message')).toHaveText('테이크 목록을 불러오지 못했어요');

  expect(await page.evaluate(() => document.activeElement?.keptProbe === true)).toBe(true);
  await expect(page.locator('[data-song-detail]')).toBeVisible();
  await cdp.send('Input.imeSetComposition', { text: '하', selectionStart: 1, selectionEnd: 1 });
  await cdp.send('Input.insertText', { text: '하' });
  await expect(field).toHaveValue('새 이름 하');
  await field.press('Enter');
  await expect(page.locator('[data-song-name]')).toHaveText('새 이름 하');
});

// Redesign §4 R1-4 자동 기준 분석 and §5-5 R1-3: the reference made while a section name is being composed shows at
// once and leaves the field, its focus and the open composition as they were. The melody is long, so the analysis is
// still running when the composition opens.
test('keeps a section name being composed in the range sheet when the automatic reference is ready', async ({ page }) => {
  test.setTimeout(120_000);
  const longMelody = {
    name: 'long-melody.wav',
    mimeType: 'audio/wav',
    buffer: createMelodyWav(Array.from({ length: 390 }, (_, index) => [220, 247, 262, 294, 330][index % 5]))
  };
  await page.goto('/');
  await addSong(page, longMelody);
  await expect(page.locator('[data-microphone-gate]')).toHaveCount(0);
  await page.locator('[data-action="open-range-sheet"]').click();
  const field = page.locator('[name="section-new-name"]');
  await field.focus();
  // A property, not an attribute: a redraw of the sheet would bring a new field without it.
  await field.evaluate((input) => {
    input.keptProbe = true;
  });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.insertText', { text: '구간' });
  await cdp.send('Input.imeSetComposition', { text: 'ㅎ', selectionStart: 1, selectionEnd: 1 });
  await expect(page.locator('[data-reference-estimate-badge]')).toHaveCount(0);
  await expect(page.locator('.practice-screen > .practice-message')).toHaveText(/^기준 만드는 중 \d+%$/);

  await expect(page.locator('[data-reference-estimate-badge]')).toBeVisible({ timeout: 90_000 });

  await expect(page.locator('.practice-screen > .practice-message')).toHaveText('');
  expect(await page.evaluate(() => document.activeElement?.keptProbe === true)).toBe(true);
  await expect(page.locator('[data-sheet-layer="range"]')).toBeVisible();
  await cdp.send('Input.imeSetComposition', { text: '후', selectionStart: 1, selectionEnd: 1 });
  await cdp.send('Input.insertText', { text: '후' });
  await expect(field).toHaveValue('구간후');
});

// Redesign 2026-11 §6 R4: the Home tile opens the warm-up program; the built-in warm-up of an earlier version stays stored
// but out of the warm-ups of My songs, and nothing makes it again.
test('opens the warm-up program from Home and keeps a built-in warm-up of an earlier version out of My songs', async ({ page }) => {
  await seedSettings(page, {}, [{ ...SAVED_WARMUP, id: 'builtin-warmup', name: 'Basic warm-up' }]);
  await page.goto('/');
  await chooseLanguage(page, 'en');
  await page.locator('[data-action="open-warmup-program"]').click();
  await expect(page.locator('[data-view="warmup-program"]')).toBeVisible();
  await expect(page.locator('.warmup-title')).toHaveText('Warm-up · Hobby 8 min');
  await page.locator('[data-action="close-warmup-program"]').click();
  await expect(page.locator('[data-view="home"]')).toBeVisible();

  await tab(page, 'open-my-songs').click();

  await expect(page.locator('[data-view="my-songs"]')).toBeVisible();
  await expect(page.locator('[data-warmup-group]')).toHaveCount(0);
  await expect(page.locator('[data-template-id="builtin-warmup"]')).toHaveCount(0);
  await expect(page.locator('[data-view="my-songs"]')).not.toContainText('Basic warm-up');
  const stored = await page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('vocal-practice-helper');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const all = request.result.transaction('templates', 'readonly').objectStore('templates').getAll();
      all.onerror = () => reject(all.error);
      all.onsuccess = () => {
        request.result.close();
        resolve(all.result.map((template) => template.id));
      };
    };
  }));
  expect(stored).toEqual(['builtin-warmup']);
});

// Redesign §4 R1-4: a take of free sing is listed in Settings as free sing, a take whose song is gone as a deleted song.
// A song's recordings are deleted with it now (redesign §6 R3-1), so the take of a deleted song is one that was saved
// before: the test puts such a take into the store, as the version before left it.
test('names a free sing take and a take of a deleted song in the saved recordings of Settings', async ({ page, context }, testInfo) => {
  test.setTimeout(60_000);
  await context.grantPermissions(['microphone'], { origin: new URL(testInfo.project.use.baseURL).origin });
  await page.goto('/');
  await page.locator('[data-action="start-free-sing"]').click();
  await expect(page.locator('[data-action="toggle-recording"]')).toBeEnabled({ timeout: 15_000 });
  await page.locator('[data-action="toggle-recording"]').click();
  await page.locator('[data-action="confirm-start-recording"]').click();
  await expect(page.locator('[data-action="toggle-recording"]')).toHaveAttribute('aria-label', '녹음 저장', { timeout: 10_000 });
  await page.waitForTimeout(600);
  await page.locator('[data-action="toggle-recording"]').click();
  await expect(page.locator('[data-view="result-audio"]')).toBeVisible({ timeout: 10_000 });
  await pressBack(page);
  await expect(page.locator('[data-view="home"]')).toBeVisible();
  await page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('vocal-practice-helper');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      const transaction = database.transaction('recordings', 'readwrite');
      transaction.objectStore('recordings').put({
        id: 'take-of-a-deleted-song',
        templateId: 'a-song-that-is-gone',
        mimeType: 'audio/webm',
        hasVideo: false,
        width: null,
        height: null,
        frameRate: null,
        audioBitrate: 128_000,
        durationMs: 1_000,
        createdAt: Date.now() + 60_000,
        blob: new Blob(['saved before'], { type: 'audio/webm' }),
        isFinal: true,
        pitchSamples: []
      });
      transaction.oncomplete = () => {
        database.close();
        resolve(undefined);
      };
      transaction.onerror = () => reject(transaction.error);
    };
  }));

  await page.locator('[data-action="open-settings"]').click();

  const names = page.locator('[data-saved-recordings] [data-saved-recording-id] strong');
  await expect(names).toHaveCount(2);
  await expect(names).toHaveText(['삭제된 곡', '그냥 불러 보기']);
});

/** Records a take of free sing from Home, stops it on the result screen and returns to Home. */
async function recordFreeSingTake(page) {
  await page.locator('[data-action="start-free-sing"]').click();
  const record = page.locator('[data-action="toggle-recording"]');
  await expect(record).toBeEnabled({ timeout: 15_000 });
  await record.click();
  await page.locator('[data-action="confirm-start-recording"]').click();
  await expect(record).toHaveAttribute('data-recording-active', 'true', { timeout: 10_000 });
  await page.waitForTimeout(600);
  await record.click();
  await expect(page.locator('[data-view="result-audio"]')).toBeVisible({ timeout: 10_000 });
}

const FIT_WIDTHS = [320, 360];
// Settings also at 412 px: the saved-recording row's buttons once broke one glyph per line beside a long row.
const SETTINGS_FIT_WIDTHS = [...FIT_WIDTHS, 412];
const SETTINGS_ONE_LINE = [
  '.notebook-header .button',
  '.notebook-header .page-label',
  '.settings-group-title',
  '.settings-group legend',
  '.settings-group .privacy-note > h3',
  '.settings-group .theme-option',
  '.settings-group .button',
  '[data-saved-recording-id] .row-main strong'
];
const SETTINGS_WRAPS = ['.settings-group fieldset > p', '.settings-group .privacy-note p', '.settings-group label', '[data-saved-recording-id] .row-main small'];
const RESULT_ONE_LINE = ['.notebook-header .button', '.notebook-header .page-label', '#result-title', '.result-actions .button'];
const RESULT_WRAPS = ['.result-page .kicker', '.result-page .page-copy', '[data-result-media-status]'];

// Redesign §4 R1-6 6개 언어 문구 맞춤 at 320 and 360 px: every Settings row title and button, with a saved recording
// listed and, in Korean, the notation row (also at 412 px); the result screen of that take opened from Settings.
test('fits every Settings row title and button, and the result screen of a saved take, at 320 and 360 px in every locale', async ({ page, context }, testInfo) => {
  test.setTimeout(150_000);
  await context.grantPermissions(['microphone'], { origin: new URL(testInfo.project.use.baseURL).origin });
  await page.goto('/');
  await recordFreeSingTake(page);
  await pressBack(page);
  await expect(page.locator('[data-view="home"]')).toBeVisible();
  const problems = [];
  for (const locale of LOCALES) {
    if (locale !== 'ko') {
      await chooseLanguage(page, locale);
    }
    await page.locator('[data-action="open-settings"]').click();
    await expect(page.locator('[data-saved-recording-id]')).toHaveCount(1);
    await expect(page.locator('[data-action="set-note-notation"]')).toHaveCount(locale === 'ko' ? 3 : 0);
    for (const width of SETTINGS_FIT_WIDTHS) {
      await page.setViewportSize({ width, height: 640 });
      problems.push(...(await textFitProblems(page, { oneLine: SETTINGS_ONE_LINE, wraps: SETTINGS_WRAPS })).map((problem) => `${locale} ${width} settings: ${problem}`));
    }
    await page.locator('[data-action="open-saved-recording"]').click();
    await expect(page.locator('#result-title')).toBeVisible();
    for (const width of FIT_WIDTHS) {
      await page.setViewportSize({ width, height: 640 });
      problems.push(...(await textFitProblems(page, { oneLine: RESULT_ONE_LINE, wraps: RESULT_WRAPS })).map((problem) => `${locale} ${width} result: ${problem}`));
    }
    await page.locator('[data-action="open-settings"]').first().click();
    await expect(page.locator('[data-view="settings"]')).toBeVisible();
    await page.locator('[data-action="open-library"]').click();
    await expect(page.locator('[data-view="home"]')).toBeVisible();
  }
  expect(problems).toEqual([]);
});

// A song named from a file name without spaces: its saved recording's name wraps inside its row, so the row keeps its
// buttons on screen and the page no wider than the screen.
test('keeps the saved recording of a song named without spaces inside Settings at 320, 360 and 412 px in every locale', async ({ page, context }, testInfo) => {
  test.setTimeout(120_000);
  await context.grantPermissions(['microphone'], { origin: new URL(testInfo.project.use.baseURL).origin });
  await page.goto('/');
  await addSong(page, { ...MELODY, name: 'vocal_practice_track_final_v2.wav' });
  // The record mode records the pass that plays as a take of the song (redesign §6 "R3-1 개정: 녹음 모드"); the pause
  // after its pass shows its sheet, which the first back closes.
  const record = page.locator('[data-action="toggle-recording"]');
  await expect(record).toBeEnabled({ timeout: 15_000 });
  await record.click();
  await page.locator('[data-action="confirm-start-recording"]').click();
  await expect(record).toHaveAttribute('data-recording-state', 'on', { timeout: 10_000 });
  await page.locator('[data-action="toggle-playback"]').click();
  await expect(record).toHaveAttribute('data-recording-state', 'take-recording', { timeout: 10_000 });
  await expect(record).toHaveAttribute('data-recording-state', 'on', { timeout: 30_000 });
  await page.locator('[data-action="toggle-playback"]').click();
  await expect(page.locator('[data-sheet-layer="take-review"]:not([hidden])')).toBeVisible({ timeout: 10_000 });
  await pressBack(page);
  await expect(page.locator('[data-sheet-layer="take-review"]')).toHaveCount(0);
  await pressBack(page);
  await expect(page.locator('[data-view="home"]')).toBeVisible();
  const problems = [];
  for (const locale of LOCALES) {
    if (locale !== 'ko') {
      await chooseLanguage(page, locale);
    }
    await page.locator('[data-action="open-settings"]').click();
    await expect(page.locator('[data-saved-recording-id] .row-main strong')).toHaveText('vocal_practice_track_final_v2');
    for (const width of SETTINGS_FIT_WIDTHS) {
      await page.setViewportSize({ width, height: 640 });
      problems.push(...(await textFitProblems(page, {
        oneLine: ['[data-saved-recording-id] .button'],
        wraps: ['[data-saved-recording-id] .row-main strong', '[data-saved-recording-id] .row-main small']
      })).map((problem) => `${locale} ${width}: ${problem}`));
    }
    await page.locator('[data-action="open-library"]').click();
    await expect(page.locator('[data-view="home"]')).toBeVisible();
  }
  expect(problems).toEqual([]);
});

// The result screen right after a take, and the one of an interrupted take recovered on Home, whose delete button
// discards the recovered original.
test('fits the result screen right after a take and of a recovered take at 320 and 360 px in every locale', async ({ page, context }, testInfo) => {
  test.setTimeout(240_000);
  await context.grantPermissions(['microphone'], { origin: new URL(testInfo.project.use.baseURL).origin });
  await page.goto('/');
  const problems = [];
  for (const locale of LOCALES) {
    if (locale !== 'ko') {
      await chooseLanguage(page, locale);
    }
    await recordFreeSingTake(page);
    for (const width of FIT_WIDTHS) {
      await page.setViewportSize({ width, height: 640 });
      problems.push(...(await textFitProblems(page, { oneLine: RESULT_ONE_LINE, wraps: RESULT_WRAPS })).map((problem) => `${locale} ${width} result after a take: ${problem}`));
    }
    await pressBack(page);
    await expect(page.locator('[data-view="home"]')).toBeVisible();
  }

  // An interrupted take: it runs until its first chunk is stored, then the page reloads mid-take.
  await page.locator('[data-action="start-free-sing"]').click();
  const record = page.locator('[data-action="toggle-recording"]');
  await expect(record).toBeEnabled({ timeout: 15_000 });
  await record.click();
  await page.locator('[data-action="confirm-start-recording"]').click();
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
  for (const locale of LOCALES) {
    await chooseLanguage(page, locale);
    await page.locator('[data-action="recover-recording"]').click();
    await expect(page.locator('#result-title')).toBeVisible();
    await expect(page.locator('.result-actions [data-action="discard-recoverable-recording"]')).toBeVisible();
    for (const width of FIT_WIDTHS) {
      await page.setViewportSize({ width, height: 640 });
      problems.push(...(await textFitProblems(page, { oneLine: RESULT_ONE_LINE, wraps: RESULT_WRAPS })).map((problem) => `${locale} ${width} recovered result: ${problem}`));
    }
    await pressBack(page);
    await expect(page.locator('[data-view="home"]')).toBeVisible();
  }
  expect(problems).toEqual([]);
});

// Redesign §4 R1-4: a tab is shown from its top; neither tab keeps its scroll position. Only the content box of a tab
// scrolls, never the page (§4 "화면 높이 개정").
test('shows each tab from its top when the tabs are switched', async ({ page }) => {
  const box = () => page.locator('[data-tab-screen] > [data-tab-scroll]');
  const scrollToEnd = () => box().evaluate((element) => {
    element.scrollTop = element.scrollHeight;
    return element.scrollTop;
  });
  await page.setViewportSize({ width: 360, height: 420 });
  await page.goto('/');
  await addSong(page);
  await page.locator('[data-action="open-library"]').click();
  await tab(page, 'open-my-songs').click();
  await page.locator('[data-action="toggle-song-row"]').click();
  expect(await scrollToEnd()).toBeGreaterThan(0);

  await tab(page, 'open-home').click();
  expect(await box().evaluate((element) => element.scrollTop)).toBe(0);
  expect(await scrollToEnd()).toBeGreaterThan(0);

  await tab(page, 'open-my-songs').click();
  expect(await box().evaluate((element) => element.scrollTop)).toBe(0);
  await expect(page.locator('[data-action="toggle-song-row"]')).toHaveAttribute('aria-expanded', 'true');
  expect(await page.evaluate(() => scrollY)).toBe(0);
});
