import { test, expect } from '@playwright/test';
import { Buffer } from 'node:buffer';
import { rangeTestCopy } from '../../src/i18n/catalog.ts';
import { bottomGapProblems, PHONE_BARS, setBottomInset, setSystemBars } from './bottom-inset.mjs';

// Redesign 2026-11 §6 "R3-4 구현 기준" in the production build: the range test S10 with a fake microphone whose pitch the
// test sets (an oscillator behind getUserMedia, read by the real pitch pipeline), from Settings, History and Practice,
// the save, the recommended key, the back paths, the background, a refused microphone and the 320 px lines in six languages.

const SONG_ID = 'song-1';
const LOCALES = [['ko', 'ko-KR'], ['en', 'en-US'], ['ja', 'ja-JP'], ['zh-CN', 'zh-CN'], ['zh-TW', 'zh-TW'], ['es', 'es-ES']];
// The tones of the fake microphone: G3, G4 and A4 are the notes the student sings.
const G3 = 196;
const G4 = 392;
const A4 = 440;

function createWavBytes(durationSec, frequencyHz, sampleRate = 8_000) {
  const samples = sampleRate * durationSec;
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + samples * 2, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(samples * 2, 40);
  for (let index = 0; index < samples; index += 1) {
    wav.writeInt16LE(Math.round(0.3 * 32_767 * Math.sin((2 * Math.PI * frequencyHz * index) / sampleRate)), 44 + index * 2);
  }
  return wav;
}

test.use({ launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] } });

/** The microphone: an oscillator behind getUserMedia, set with window.__tone(hz), silenced with __tone(0), refused with __micDenied. */
function fakeMicrophone(page) {
  return page.addInitScript(() => {
    const context = new AudioContext();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    gain.gain.value = 0.4;
    oscillator.frequency.value = 196;
    oscillator.connect(gain);
    oscillator.start();
    window.__micDenied = false;
    // While __micHold is set a request for the microphone waits until __micRelease() is called.
    window.__micHold = false;
    window.__tone = (hz) => {
      gain.gain.setValueAtTime(hz > 0 ? 0.4 : 0, context.currentTime);
      if (hz > 0) {
        oscillator.frequency.setValueAtTime(hz, context.currentTime);
      }
    };
    // A tone for an exact length of audio time, then silence: a strain note held 0.75 s is sung (0.5 s) but never
    // comfortable (1.0 s), however slow the runner is between two steps of the test.
    window.__toneFor = (hz, seconds) => {
      const at = context.currentTime;
      oscillator.frequency.setValueAtTime(hz, at);
      gain.gain.setValueAtTime(0.4, at);
      gain.gain.setValueAtTime(0, at + seconds);
    };
    navigator.mediaDevices.getUserMedia = async () => {
      if (window.__micDenied) {
        throw new DOMException('Permission denied', 'NotAllowedError');
      }
      if (window.__micHold) {
        await new Promise((resolve) => {
          window.__micRelease = resolve;
        });
        window.__micHold = false;
      }
      await context.resume();
      // Every call gets its own stream: the app stops the tracks of the stream it was given when it ends.
      const destination = context.createMediaStreamDestination();
      gain.connect(destination);
      return destination.stream;
    };
  });
}

/** Makes the write of the app settings fail while window.__failSave is set (the save of a range then fails). */
function failSaves(page) {
  return page.addInitScript(() => {
    window.__failSave = false;
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function guardedPut(value, key) {
      if (window.__failSave && this.name === 'appSettings' && value?.id === 'app-settings') {
        throw new DOMException('The disk is full.', 'QuotaExceededError');
      }
      return put.call(this, value, key);
    };
  });
}

function useLanguage(page, tag) {
  return page.addInitScript((value) => {
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => [value] });
  }, tag);
}

/** The stored data before the app opens it: onboarding done, the settings given, the songs. */
function seedStore(page, { settings = {}, templates = [], audio = '' } = {}) {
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
      const transaction = request.transaction;
      transaction.objectStore('appSettings').put({ id: 'app-settings', onboardingCompleted: true, ...seed.settings });
      for (const template of seed.templates) {
        transaction.objectStore('templates').put(template);
        if (template.source.blobKey) {
          transaction.objectStore('blobs').put({ key: template.source.blobKey, blob: new Blob([Uint8Array.from(atob(seed.audio), (character) => character.charCodeAt(0))], { type: 'audio/wav' }), mimeType: 'audio/wav' });
        }
      }
    });
    request.addEventListener('success', () => request.result.close());
  }, { settings, templates, audio });
}

function song(overrides = {}) {
  return {
    id: SONG_ID,
    name: 'A song with a reference',
    type: 'song',
    source: { name: 'song.wav', mimeType: 'audio/wav', durationSec: 30, sizeBytes: 10, decodeStatus: 'ready', blobKey: `${SONG_ID}:source` },
    segment: null,
    semitoneShift: 0,
    loopCount: 3,
    restSeconds: 2,
    // Notes 60 to 72 over the whole song: against a comfortable G3 to G4 (55 to 67) the recommended key is -5.
    referencePitches: [{ timeSec: 0, midi: 60, origin: 'manual' }, { timeSec: 5, midi: 72, origin: 'manual' }],
    sections: [],
    createdAt: 1,
    updatedAt: 1,
    lastPracticedAt: 10,
    ...overrides
  };
}

const view = (page) => page.locator('[data-view]');
const rangeTest = (page) => page.locator('[data-range-test]');
const cell = (page, midi) => page.locator(`[data-range-cell="${midi}"]`);

async function listening(page) {
  await expect(rangeTest(page)).toHaveAttribute('data-range-phase', 'listening', { timeout: 15_000 });
}

/** Sings one note until the ladder shows it as comfortable (held for 1.0 s). */
async function singComfortable(page, hz, midi) {
  await page.evaluate((value) => window.__tone(value), hz);
  await expect(cell(page, midi)).toHaveAttribute('data-mark', 'comfortable', { timeout: 10_000 });
}

/** Stage 1 on G3 and stage 2 on G4 with A4 sung after it, then the result. */
async function measure(page, { strain = false } = {}) {
  await listening(page);
  await singComfortable(page, G3, 55);
  await page.locator('[data-action="range-done"]').click();
  await expect(page.locator('[data-range-stage]')).toHaveText(rangeTestCopy('ko').stage(2));
  await singComfortable(page, G4, 67);
  if (strain) {
    await page.evaluate((value) => window.__toneFor(value, 0.75), A4);
    await expect(cell(page, 69)).toHaveAttribute('data-mark', 'sung', { timeout: 10_000 });
    await expect(page.locator('[data-range-strain]')).toBeVisible();
  }
  await page.locator('[data-action="range-done"]').click();
  await expect(rangeTest(page)).toHaveAttribute('data-range-phase', 'result');
}

test.beforeEach(async ({ page, context }, testInfo) => {
  const baseURL = testInfo.project.use.baseURL;
  if (typeof baseURL !== 'string') {
    throw new Error('The range test acceptance tests require a configured Playwright baseURL.');
  }
  await context.grantPermissions(['microphone'], { origin: new URL(baseURL).origin });
  await useLanguage(page, 'ko-KR');
  await fakeMicrophone(page);
});

async function readStoredRanges(page) {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('vocal-practice-helper');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains('appSettings')) {
        database.close();
        resolve([]);
        return;
      }
      const get = database.transaction('appSettings').objectStore('appSettings').get('app-settings');
      get.onsuccess = () => {
        database.close();
        resolve(get.result?.rangeTests ?? []);
      };
      get.onerror = () => reject(get.error);
    };
  }));
}

// A full screen opens from its top, and the page is the height of the screen: opened from the foot of a scrolled
// Settings, the header with its X is in view.
test('opens from the foot of a scrolled Settings with its header in view and no page scroll', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedStore(page, { settings: {} });
  await page.goto('/');
  await page.locator('[data-action="open-settings"]').click();
  await page.locator('[data-action="open-range-test"]').scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(0);
  await page.locator('[data-action="open-range-test"]').click();
  await listening(page);
  const at = await page.evaluate(() => ({
    scroll: scrollY,
    overflow: document.scrollingElement.scrollHeight - innerHeight,
    header: document.querySelector('.range-header').getBoundingClientRect().top
  }));
  expect(at.scroll).toBe(0);
  expect(at.overflow).toBeLessThanOrEqual(0);
  expect(at.header).toBeGreaterThanOrEqual(0);
});

// Redesign 2026-11 §4 "화면 높이 개정" for S10: the screen is the height of the screen at every checked size and in
// every language, neither the page nor the body scrolls, the footer is on screen, and the seven cells of the ladder
// share what the body has left (24 px each at the least, 18 px up to 660 px tall, 16 px up to 600 px) without running
// into the summary, also when stage 2 shows the note sung with effort.
const SIZES = [[360, 800], [390, 844], [412, 915], [360, 700], [360, 640], [360, 568], [320, 568]];
const LANGUAGES = [['ko', 'ko-KR'], ['en', 'en-US'], ['ja', 'ja-JP'], ['zh-CN', 'zh-CN'], ['zh-TW', 'zh-TW'], ['es', 'es-ES']];

/** What does not fit on the range test as it shows now. */
function rangeFitProblems(page, name) {
  return page.evaluate((label) => {
    const problems = [];
    const body = document.querySelector('.range-body');
    const footer = document.querySelector('.range-footer').getBoundingClientRect();
    const pageOverflow = document.scrollingElement.scrollHeight - innerHeight;
    if (pageOverflow > 0.5) {
      problems.push(`${label}: the page is ${pageOverflow} px taller than the screen`);
    }
    if (body.scrollHeight - body.clientHeight > 0.5) {
      problems.push(`${label}: the body scrolls ${body.scrollHeight - body.clientHeight} px`);
    }
    if (footer.bottom > innerHeight + 0.5) {
      problems.push(`${label}: the footer ends at ${footer.bottom}, under the screen`);
    }
    const cells = [...document.querySelectorAll('.range-ladder > .range-cell')];
    if (cells.length > 0) {
      // The height left between the bars and the bottom gap: the content box of the screen.
      const screen = document.querySelector('.range-test');
      const style = getComputedStyle(screen);
      const left = screen.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
      const least = left <= 600 ? 16 : left <= 660 ? 18 : 24;
      const heights = cells.map((cell) => cell.getBoundingClientRect().height);
      if (cells.length !== 7 || Math.min(...heights) < least - 0.5) {
        problems.push(`${label}: the ladder has ${cells.length} cells of ${heights.map((h) => h.toFixed(1)).join(', ')} px, under ${least}`);
      }
      const ladder = document.querySelector('.range-ladder').getBoundingClientRect();
      const summary = document.querySelector('.range-summary').getBoundingClientRect();
      if (ladder.bottom > summary.top + 0.5) {
        problems.push(`${label}: the ladder ends at ${ladder.bottom}, over the summary at ${summary.top}`);
      }
    }
    return problems;
  }, name);
}

/** The problems of the screen as it shows now at every checked size, and on phones with their system bars. */
async function fitAtEverySize(page, name) {
  const problems = [];
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    problems.push(...await rangeFitProblems(page, `${name} at ${width}×${height}`));
  }
  for (const { width, height, top, bottom } of PHONE_BARS) {
    await page.setViewportSize({ width, height });
    await setSystemBars(page, { top, bottom });
    problems.push(...await rangeFitProblems(page, `${name} at ${width}×${height} with bars of ${top} and ${bottom} px`));
  }
  await setSystemBars(page);
  await page.setViewportSize({ width: 360, height: 800 });
  return problems;
}

for (const [locale, tag] of LANGUAGES) {
  test(`fits the range test at every size in ${locale}: listening, with a note sung with effort, paused and on its result`, async ({ page }) => {
    test.setTimeout(90_000);
    await useLanguage(page, tag);
    await page.setViewportSize({ width: 360, height: 800 });
    await seedStore(page, { settings: {} });
    await page.goto('/');
    await page.locator('[data-action="open-settings"]').click();
    await page.locator('[data-action="open-range-test"]').click();
    await listening(page);
    await expect(page.locator('.range-ladder > .range-cell')).toHaveCount(7);
    const problems = [...await fitAtEverySize(page, 'stage 1')];

    await singComfortable(page, G3, 55);
    await page.locator('[data-action="range-done"]').click();
    await expect(page.locator('[data-range-stage]')).toHaveText(rangeTestCopy(locale).stage(2));
    await singComfortable(page, G4, 67);
    // A high note sung briefly with effort, then silence: the summary keeps its second row.
    await page.evaluate((value) => window.__toneFor(value, 0.75), A4);
    await expect(page.locator('[data-range-strain]')).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('[data-range-strain]')).toBeVisible();
    problems.push(...await fitAtEverySize(page, 'stage 2 with effort'));

    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect(rangeTest(page)).toHaveAttribute('data-range-phase', 'paused');
    problems.push(...await fitAtEverySize(page, 'paused'));
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.locator('[data-action="range-resume"]').click();
    await listening(page);

    await page.locator('[data-action="range-done"]').click();
    await expect(rangeTest(page)).toHaveAttribute('data-range-phase', 'result');
    problems.push(...await fitAtEverySize(page, 'result'));
    expect(problems).toEqual([]);
  });
}

// Redesign 2026-11 §4 S10 (화면 높이 개정): with a large system font the one-line rows of the summary keep at least
// three characters of their name, and a long note wraps inside the card instead of running out of it.
test('keeps the name of each summary row and the notes inside the card with a large font on a short screen', async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 320, height: 568 });
  await seedStore(page, { settings: {} });
  await page.goto('/');
  await page.evaluate(() => { document.documentElement.style.fontSize = '130%'; });
  await page.locator('[data-action="open-settings"]').click();
  await page.locator('[data-action="open-range-test"]').evaluate((button) => button.click());
  await listening(page);
  await singComfortable(page, G3, 55);
  await page.locator('[data-action="range-done"]').evaluate((button) => button.click());
  await singComfortable(page, G4, 67);
  await page.evaluate((value) => window.__toneFor(value, 0.75), A4);
  await expect(page.locator('[data-range-strain]')).toBeVisible({ timeout: 10_000 });

  const rows = await page.evaluate(() => {
    const card = document.querySelector('[data-range-summary]').getBoundingClientRect();
    return [...document.querySelectorAll('[data-range-summary] .range-summary-label')].map((label) => {
      const value = label.parentElement.nextElementSibling.getBoundingClientRect();
      return { name: label.getBoundingClientRect().width, least: 3 * parseFloat(getComputedStyle(label).fontSize), valueLeft: value.left, valueRight: value.right, cardLeft: card.left, cardRight: card.right };
    });
  });
  expect(rows).toHaveLength(2);
  for (const row of rows) {
    expect(row.name, JSON.stringify(row)).toBeGreaterThanOrEqual(row.least - 0.5);
    expect(row.valueRight, JSON.stringify(row)).toBeLessThanOrEqual(row.cardRight + 0.5);
    expect(row.valueLeft, JSON.stringify(row)).toBeGreaterThanOrEqual(row.cardLeft);
  }
});

// Redesign 2026-11 §4 S10 "시안 반영" (redesign-mockups/png/RangeTest.png), read from computed style in the light theme.
test.describe('the range test look', () => {
  test.use({ colorScheme: 'light' });

  test('sets the 22 px instruction, the ladder as one rounded bar with the note heard now marked, the 16 px summary card and the warm safety note', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await seedStore(page, { settings: {} });
    await page.goto('/');
    await page.locator('[data-action="open-settings"]').click();
    await page.locator('[data-action="open-range-test"]').click();
    await listening(page);
    await singComfortable(page, G3, 55);
    const look = await page.evaluate(() => {
      const style = (selector, pseudo) => getComputedStyle(document.querySelector(selector), pseudo);
      return {
        instruction: style('[data-range-instruction]').fontSize,
        top: style('.range-cell:first-child .range-cell-bar').borderTopLeftRadius,
        bottom: style('.range-cell:last-child .range-cell-bar').borderBottomLeftRadius,
        dot: style('.range-cell[data-current] .range-cell-bar', '::after').borderTopLeftRadius,
        line: style('.range-cell[data-current] .range-cell-bar', '::before').content,
        summary: style('[data-range-summary]').borderTopLeftRadius,
        summaryEdge: style('[data-range-summary]').borderTopWidth === '0px' ? 'none' : style('[data-range-summary]').borderTopColor,
        safety: style('.range-safety').backgroundColor,
        emptyBar: style('.range-cell[data-mark="none"] .range-cell-bar').backgroundColor,
        page: style('.app-shell').backgroundColor,
        icon: style('.range-safety svg').color
      };
    });
    expect(look.instruction).toBe('22px');
    expect(Number.parseFloat(look.top)).toBeGreaterThan(100);
    expect(Number.parseFloat(look.bottom)).toBeGreaterThan(100);
    expect(look.dot).toBe('50%');
    expect(look.line).toBe('""');
    expect(look.summary).toBe('20px');
    // Redesign §12-6: the summary plane has no drawn edge.
    expect(['none', 'rgba(0, 0, 0, 0)']).toContain(look.summaryEdge);
    expect(look.safety).toBe('rgb(255, 244, 230)');
    // Redesign §12-1: a cell not sung yet is a line-coloured bar, so the ladder stays visible on the grey page.
    expect(look.emptyBar).toBe('rgb(229, 232, 235)');
    expect(look.emptyBar).not.toBe(look.page);
    expect(look.icon).toBe('rgb(168, 106, 0)');
  });
});

test.describe('from Settings', () => {
  test('measures a low and a high stage with the real pitch pipeline, saves the range, shows it in Settings after a reload and clears it with all data', async ({ page }) => {
    await seedStore(page, { settings: {} });
    await page.goto('/');
    await page.locator('[data-action="open-settings"]').click();
    await expect(page.locator('[data-range-settings] [data-action="open-range-test"]')).toHaveText('음역 찾기');
    await page.locator('[data-action="open-range-test"]').click();

    await expect(view(page)).toHaveAttribute('data-view', 'range-test');
    await expect(page.locator('[data-tab-bar]')).toHaveCount(0);
    await expect(page.locator('#range-test-title')).toHaveText('음역 찾기');
    await expect(page.locator('[data-range-stage]')).toHaveText('1 / 2 낮은 쪽');
    await listening(page);
    await page.evaluate((hz) => window.__tone(hz), G3);
    await expect(page.locator('[data-range-now-note]')).toHaveText('1옥 솔');
    await expect(page.locator('[data-range-now-hold]')).toContainText('G3');
    await measure(page, { strain: true });

    await expect(page.locator('[data-range-instruction]')).toHaveText('편한 음역을 저장했어요');
    await expect(page.locator('[data-range-comfort]')).toHaveText('편한 음역 1옥 솔 · G3 ~ 2옥 솔 · G4');
    await expect(page.locator('[data-range-strain]')).toContainText('2옥 라');
    expect(await readStoredRanges(page)).toMatchObject([{ comfortLow: 55, comfortHigh: 67, strainHigh: 69 }]);
    await page.locator('[data-action="close-range-test"].button-wide').click();
    await expect(view(page)).toHaveAttribute('data-view', 'settings');
    await expect(page.locator('[data-range-summary-text]')).toHaveText('편한 음역 1옥 솔 · G3 ~ 2옥 솔 · G4');

    await page.reload();
    await page.locator('[data-action="open-settings"]').click();
    await expect(page.locator('[data-range-summary-text]')).toHaveText('편한 음역 1옥 솔 · G3 ~ 2옥 솔 · G4');
    await expect(page.locator('[data-range-settings] [data-action="open-range-test"]')).toHaveText('다시 찾기');

    await page.locator('[data-action="request-delete-all-data"]').click();
    await page.locator('[data-action="confirm-delete-all-data"]').click();
    await expect.poll(async () => {
      try {
        return (await readStoredRanges(page)).length;
      } catch {
        // The page reloads while the data is deleted: ask again once it is back.
        return -1;
      }
    }, { timeout: 15_000 }).toBe(0);
  });

  test('closes with the browser back, with the system back event and with the X, at stage 1 and at stage 2, and saves nothing', async ({ page }) => {
    await seedStore(page, {});
    await page.goto('/');
    await page.locator('[data-action="open-settings"]').click();

    await page.locator('[data-action="open-range-test"]').click();
    await listening(page);
    await page.goBack();
    await expect(view(page)).toHaveAttribute('data-view', 'settings');

    await page.locator('[data-action="open-range-test"]').click();
    await listening(page);
    await singComfortable(page, G3, 55);
    await page.locator('[data-action="range-done"]').click();
    await expect(page.locator('[data-range-stage]')).toHaveText('2 / 2 높은 쪽');
    // A note that would be saved with the button is sung first: back must leave without saving it.
    await singComfortable(page, G4, 67);
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('vocaldrill:back')));
    await expect(view(page)).toHaveAttribute('data-view', 'settings');

    await page.locator('[data-action="open-range-test"]').click();
    await listening(page);
    await page.locator('[data-action="close-range-test"]').click();
    await expect(view(page)).toHaveAttribute('data-view', 'settings');
    expect(await readStoredRanges(page)).toEqual([]);
    await expect(page.locator('[data-range-summary-text]')).toHaveCount(0);
  });

  test('says no note is recorded when the button is pressed on silence, and a short note does not count', async ({ page }) => {
    await seedStore(page, {});
    await page.goto('/');
    await page.locator('[data-action="open-settings"]').click();
    await page.locator('[data-action="open-range-test"]').click();
    await listening(page);
    await page.evaluate(() => window.__tone(0));

    await page.locator('[data-action="range-done"]').click();

    await expect(page.locator('[data-range-message]')).toHaveText(rangeTestCopy('ko').noNotes);
    await expect(page.locator('[data-range-stage]')).toHaveText('1 / 2 낮은 쪽');
    await expect(page.locator('[data-range-now-note]')).toHaveText('—');

    // A note held for a quarter of a second is shorter than 0.5 s: it is not marked and the button still finds no note.
    // The length is set in audio time, so a slow runner between two steps cannot make the note longer.
    await page.evaluate((hz) => window.__toneFor(hz, 0.25), G3);
    await page.waitForTimeout(950);
    await expect(cell(page, 55)).toHaveAttribute('data-mark', 'none');
    await page.locator('[data-action="range-done"]').click();
    await expect(page.locator('[data-range-message]')).toHaveText(rangeTestCopy('ko').noNotes);
    await expect(page.locator('[data-range-stage]')).toHaveText('1 / 2 낮은 쪽');
  });

  test('centres the ladder, before a voice is heard, on the edge of the stored range for the stage', async ({ page }) => {
    await seedStore(page, { settings: { rangeTests: [{ comfortLow: 55, comfortHigh: 67, strainHigh: null, measuredAt: Date.now() - 86_400_000 }] } });
    await page.goto('/');
    await page.locator('[data-action="open-settings"]').click();
    await page.locator('[data-action="open-range-test"]').click();
    await listening(page);
    await page.evaluate(() => window.__tone(0));
    await page.waitForTimeout(600);
    const middle = () => page.locator('[data-range-cell]').nth(3).getAttribute('data-range-cell');
    expect(await middle()).toBe('55');
    await page.evaluate((hz) => window.__tone(hz), G3);
    await expect(cell(page, 55)).toHaveAttribute('data-mark', 'comfortable', { timeout: 10_000 });
    await page.evaluate(() => window.__tone(0));
    await page.waitForTimeout(600);
    await page.locator('[data-action="range-done"]').click();
    await expect(page.locator('[data-range-stage]')).toHaveText('2 / 2 높은 쪽');
    expect(await middle()).toBe('67');
  });

  test('stops on the background and goes on only with "이어서 하기", keeping the recorded notes', async ({ page }) => {
    await seedStore(page, {});
    await page.goto('/');
    await page.locator('[data-action="open-settings"]').click();
    await page.locator('[data-action="open-range-test"]').click();
    await listening(page);
    await singComfortable(page, G3, 55);

    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect(rangeTest(page)).toHaveAttribute('data-range-phase', 'paused');
    await expect(page.locator('[data-action="range-resume"]')).toHaveText('이어서 하기');
    await expect(cell(page, 55)).toHaveAttribute('data-mark', 'comfortable');
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect(rangeTest(page)).toHaveAttribute('data-range-phase', 'paused');

    await page.locator('[data-action="range-resume"]').click();
    await listening(page);
    await expect(cell(page, 55)).toHaveAttribute('data-mark', 'comfortable');
    await page.locator('[data-action="range-done"]').click();
    await expect(page.locator('[data-range-stage]')).toHaveText('2 / 2 높은 쪽');
  });

  test('shows a refused microphone with its retry, and listens once it is allowed', async ({ page }) => {
    await seedStore(page, {});
    await page.addInitScript(() => {
      window.__micDenied = true;
    });
    await page.goto('/');
    await page.locator('[data-action="open-settings"]').click();
    await page.locator('[data-action="open-range-test"]').click();

    await expect(page.locator('[data-range-gate] h2')).toHaveText('마이크 권한이 필요합니다');
    // Redesign §12-6: no kicker line; the gate keeps the name of the region as its aria-label.
    await expect(page.locator('.kicker')).toHaveCount(0);
    expect(await page.locator('[data-range-gate]').getAttribute('aria-label')).toBeTruthy();
    await expect(page.locator('[data-range-ladder]')).toHaveCount(0);
    await page.evaluate(() => {
      window.__micDenied = false;
    });
    await page.locator('[data-action="range-retry-microphone"]').click();
    await listening(page);
    await expect(page.locator('[data-range-ladder]')).toBeVisible();
  });
});

test.describe('from Practice', () => {
  test('ends Practice, measures, recommends the key of the saved range and sets it for the practice, which keeps it after a reload', async ({ page }) => {
    await seedStore(page, { templates: [song()], audio: createWavBytes(2, 220).toString('base64') });
    await page.goto('/');
    await page.locator(`[data-action="open-template"][data-template-id="${SONG_ID}"]`).click();
    await expect(page.locator('[data-practice-screen]')).toBeVisible();
    await page.locator('[data-action="open-practice-settings"]').click();
    await expect(page.locator('[data-key-chip="find"]')).toHaveText('음역 찾기');

    await page.locator('[data-key-chip="find"]').click();
    await expect(view(page)).toHaveAttribute('data-view', 'range-test');
    await measure(page);
    await expect(page.locator('[data-range-recommend]')).toHaveText('이 구간은 −5키가 편해요');
    await page.locator('[data-action="range-apply-key"]').click();

    await expect(view(page)).toHaveAttribute('data-view', 'practice');
    await page.locator('[data-action="open-practice-settings"]').click();
    await expect(page.locator('[data-practice-key]')).toContainText('-5');
    await expect(page.locator('[data-key-chip="recommend"]')).toHaveText('권장 −5');
    await expect(page.locator('[data-key-chip="recommend"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[data-key-chip="recommend"]')).toBeDisabled();

    await page.reload();
    await page.locator(`[data-action="open-template"][data-template-id="${SONG_ID}"]`).click();
    await page.locator('[data-action="open-practice-settings"]').click();
    await expect(page.locator('[data-practice-key]')).toContainText('-5');
    await expect(page.locator('[data-key-chip="recommend"]')).toHaveAttribute('aria-pressed', 'true');
  });

  test('goes back to the same Practice with the X, with the key unchanged, and the chip then offers the recommended key', async ({ page }) => {
    await seedStore(page, { templates: [song()], audio: createWavBytes(2, 220).toString('base64') });
    await page.goto('/');
    await page.locator(`[data-action="open-template"][data-template-id="${SONG_ID}"]`).click();
    await page.locator('[data-action="open-practice-settings"]').click();
    await page.locator('[data-key-chip="find"]').click();
    await measure(page);

    await page.locator('[data-action="close-range-test"].button-wide').click();

    await expect(view(page)).toHaveAttribute('data-view', 'practice');
    await page.locator('[data-action="open-practice-settings"]').click();
    await expect(page.locator('[data-practice-key]')).not.toContainText('-5');
    await expect(page.locator('[data-key-chip="recommend"]')).toHaveText('권장 −5');
    await expect(page.locator('[data-key-chip="recommend"]')).toHaveAttribute('aria-pressed', 'false');
    await page.locator('[data-key-chip="recommend"]').click();
    await expect(page.locator('[data-practice-key]')).toContainText('-5');
    await expect(page.locator('[data-key-chip="recommend"]')).toHaveAttribute('aria-pressed', 'true');
  });

  test('has no chip for a song without a reference', async ({ page }) => {
    await seedStore(page, { templates: [song({ referencePitches: [{ timeSec: 0, midi: null, origin: 'manual' }] })], audio: createWavBytes(2, 220).toString('base64'), settings: {} });
    await page.goto('/');
    await page.locator(`[data-action="open-template"][data-template-id="${SONG_ID}"]`).click();
    await page.locator('[data-action="open-practice-settings"]').click();
    await expect(page.locator('[data-sheet-row="key"]')).toBeVisible();
    await expect(page.locator('[data-key-chip]')).toHaveCount(0);
  });
});

test.describe('from History', () => {
  // Fixed days of the year of the clock, so that the dates do not depend on the day the test runs on.
  const YEAR = new Date().getFullYear();
  const RANGES = [
    { comfortLow: 55, comfortHigh: 67, strainHigh: 69, measuredAt: new Date(YEAR - 1, 10, 16, 10).getTime() },
    { comfortLow: 52, comfortHigh: 64, strainHigh: null, measuredAt: new Date(YEAR, 5, 10, 12).getTime() }
  ];

  test('lists the measured ranges above the takes with absolute dates, opens the test from "다시 찾기" and goes back to History', async ({ page }) => {
    await seedStore(page, { settings: { rangeTests: RANGES } });
    await page.goto('/');
    await page.locator('[data-tab-bar] [data-action="open-history"]').click();

    await expect(page.locator('[data-history-ranges] h2')).toHaveText('음역');
    // Redesign §12-6: each range is its comfortable range as the main line and the date, with the effort note, under it.
    const main = await page.locator('[data-history-range] [data-history-range-main]').allTextContents();
    const sub = await page.locator('[data-history-range] [data-history-range-sub]').allTextContents();
    expect(main).toEqual(['1옥 미 · E3 ~ 2옥 미 · E4', '1옥 솔 · G3 ~ 2옥 솔 · G4']);
    expect(sub).toEqual(['6월 10일', `${YEAR - 1}년 11월 16일 · 힘주면 ~2옥 라 · A4`]);
    expect(sub[0]).not.toMatch(/오늘|어제/);
    await expect(page.locator('[data-history-ranges] [data-action="open-range-test"]')).toHaveText('다시 찾기');
    await expect(page.locator('[data-history-empty]')).toBeVisible();

    await page.locator('[data-history-ranges] [data-action="open-range-test"]').click();
    await listening(page);
    await page.locator('[data-action="close-range-test"]').click();
    await expect(view(page)).toHaveAttribute('data-view', 'history');
  });

  test('says no range was found yet, with the button to find it, and shows a new range after the test', async ({ page }) => {
    await seedStore(page, {});
    await page.goto('/');
    await page.locator('[data-tab-bar] [data-action="open-history"]').click();
    await expect(page.locator('[data-history-range-empty]')).toHaveText('아직 음역을 찾지 않았어요');

    await page.locator('[data-history-ranges] [data-action="open-range-test"]').click();
    await measure(page);
    await page.locator('[data-action="close-range-test"].button-wide').click();

    await expect(view(page)).toHaveAttribute('data-view', 'history');
    await expect(page.locator('[data-history-range]')).toHaveCount(1);
    const today = await page.evaluate(() => ({ month: new Date().getMonth() + 1, day: new Date().getDate() }));
    await expect(page.locator('[data-history-range] [data-history-range-main]')).toHaveText('1옥 솔 · G3 ~ 2옥 솔 · G4');
    await expect(page.locator('[data-history-range] [data-history-range-sub]')).toHaveText(`${today.month}월 ${today.day}일`);
  });
});

test.describe('the time of a measured range', () => {
  test('is the time of the device clock: the new range is the current one after a reload, before an older one that was stored', async ({ page }) => {
    const older = { comfortLow: 52, comfortHigh: 64, strainHigh: null, measuredAt: Date.now() - 2 * 24 * 3_600_000 };
    await seedStore(page, { settings: { rangeTests: [older] } });
    await page.goto('/');
    await page.locator('[data-action="open-settings"]').click();
    await expect(page.locator('[data-range-summary-text]')).toHaveText('편한 음역 1옥 미 · E3 ~ 2옥 미 · E4');
    await page.locator('[data-action="open-range-test"]').click();
    await measure(page);
    const before = Date.now();
    const stored = await readStoredRanges(page);
    expect(stored).toHaveLength(2);
    expect(stored[0]).toMatchObject({ comfortLow: 55, comfortHigh: 67 });
    expect(stored[0].measuredAt).toBeGreaterThan(before - 60_000);
    expect(stored[0].measuredAt).toBeLessThanOrEqual(before);
    expect(stored[1]).toEqual(older);

    await page.reload();
    await page.locator('[data-action="open-settings"]').click();
    await expect(page.locator('[data-range-summary-text]')).toHaveText('편한 음역 1옥 솔 · G3 ~ 2옥 솔 · G4');
  });
});

test.describe('six languages at 320 px', () => {
  // Redesign §6 R3-4: one line for every element but the listed two-line exceptions (the guidance and status sentences,
  // the range summary values, the History range lines, the Settings description); never three lines. Both are also
  // checked with 12 px more text, as the Linux CI fonts run wider (redesign §10).
  function fitProblems(page, { one = [], two = [] }) {
    return page.evaluate(({ oneSelectors, twoSelectors }) => {
      const problems = [];
      const label = (selector, element) => `${selector} "${(element.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 60)}"`;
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
      const pageTooWide = () => document.scrollingElement.scrollWidth > innerWidth;
      for (const [selectors, limit] of [[oneSelectors, 1], [twoSelectors, 2]]) {
        for (const selector of selectors) {
          const elements = Array.from(document.querySelectorAll(selector)).filter(shown);
          if (elements.length === 0) {
            problems.push(`${selector} is not shown`);
          }
          for (const element of elements) {
            const nodes = textNodes(element);
            const lines = lineCount(rectsOf(nodes));
            if (lines > limit) {
              problems.push(`${label(selector, element)} takes ${lines} lines (at most ${limit})`);
            }
            if (overflows(element)) {
              problems.push(`${label(selector, element)} is cut: ${element.scrollWidth} px in ${element.clientWidth} px`);
            }
            if (outside(element)) {
              problems.push(`${label(selector, element)} leaves the screen`);
            }
            if (lines > limit || nodes.length === 0) {
              continue;
            }
            const wasTooWide = pageTooWide();
            const spacer = document.createElement('span');
            spacer.style.cssText = 'display: inline-block; inline-size: 12px; block-size: 1px; margin: 0; padding: 0;';
            nodes[nodes.length - 1].after(spacer);
            const spacedLines = lineCount(rectsOf(nodes, spacer));
            const spacedOverflow = overflows(element) || outside(element) || (!wasTooWide && pageTooWide());
            spacer.remove();
            if (spacedLines > limit || spacedOverflow) {
              problems.push(`${label(selector, element)} has less than 12 px to spare`);
            }
          }
        }
      }
      if (pageTooWide()) {
        problems.push(`the page is ${document.scrollingElement.scrollWidth} px wide`);
      }
      return problems;
    }, { oneSelectors: one, twoSelectors: two });
  }

  const hide = (page) => page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  const show = (page) => page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  const F3 = 175;

  for (const [locale, tag] of LOCALES) {
    test(`renders every state of the range test at 320 px in ${locale} and keeps its lines within their limit`, async ({ page }) => {
      test.setTimeout(150_000);
      const copy = rangeTestCopy(locale);
      const problems = [];
      const check = async (name, groups) => {
        problems.push(...(await fitProblems(page, groups)).map((problem) => `${locale} ${name}: ${problem}`));
      };
      await page.setViewportSize({ width: 320, height: 568 });
      await useLanguage(page, tag);
      await failSaves(page);
      await seedStore(page, { templates: [song()], audio: createWavBytes(2, 220).toString('base64'), settings: { language: locale } });
      await page.goto('/');
      await page.locator(`[data-action="open-template"][data-template-id="${SONG_ID}"]`).click();
      await page.locator('[data-action="open-practice-settings"]').click();
      await check('S4a chip to find', { one: ['.key-chip'] });

      await page.evaluate(() => {
        window.__micHold = true;
      });
      await page.locator('[data-key-chip="find"]').click();
      await expect(rangeTest(page)).toHaveAttribute('data-range-phase', 'requesting');
      await check('requesting', { one: ['.range-title', '.range-stage'], two: ['.range-message', '.range-instruction', '.range-hint'] });
      await page.waitForFunction(() => typeof window.__micRelease === 'function');
      await page.evaluate(() => window.__micRelease());
      await listening(page);
      await page.evaluate(() => window.__tone(0));
      await check('stage 1', {
        one: ['.range-title', '.range-stage', '.range-now-label', '.range-now-note', '.range-summary-label', '.range-cell-label', '.range-footer .button'],
        two: ['.range-instruction', '.range-hint', '.range-record-note', '.range-safety span', '.range-summary-value']
      });

      await page.waitForTimeout(600);
      await page.locator('[data-action="range-done"]').click();
      await expect(page.locator('[data-range-message]')).toHaveText(copy.noNotes);
      await check('no note recorded', { two: ['.range-message'] });

      await singComfortable(page, G3, 55);
      await check('stage 1 with a note', { one: ['.range-now-note', '.range-now-hold', '.range-footer .button'], two: ['.range-summary-value'] });
      await hide(page);
      await expect(rangeTest(page)).toHaveAttribute('data-range-phase', 'paused');
      await check('paused', { one: ['.range-footer .button'], two: ['.range-message'] });
      await show(page);
      await page.locator('[data-action="range-resume"]').click();
      await listening(page);

      await page.locator('[data-action="range-done"]').click();
      await expect(page.locator('[data-range-stage]')).toHaveText(copy.stage(2));
      await check('stage 2', { one: ['.range-title', '.range-stage', '.range-footer .button'], two: ['.range-instruction', '.range-hint'] });
      await singComfortable(page, F3, 53);
      // Silence first: a voice heard takes the sentence away again.
      await page.evaluate(() => window.__tone(0));
      await page.waitForTimeout(600);
      await page.locator('[data-action="range-done"]').click();
      await expect(page.locator('[data-range-message]')).toHaveText(copy.inverted);
      await check('redo the high side', { two: ['.range-message'] });

      await singComfortable(page, G4, 67);
      await page.evaluate((hz) => window.__toneFor(hz, 0.75), A4);
      await expect(page.locator('[data-range-strain]')).toBeVisible({ timeout: 10_000 });
      await check('stage 2 with a note and a strain note', { one: ['.range-now-note', '.range-now-hold'], two: ['.range-summary-value'] });
      const done = await page.locator('[data-action="range-done"]').boundingBox();
      expect(done.y + done.height, `${locale}: the button is in view without scrolling`).toBeLessThanOrEqual(568);
      await page.evaluate(() => {
        window.__failSave = true;
      });
      await page.locator('[data-action="range-done"]').click();
      await expect(page.locator('[data-range-message]')).toHaveText(copy.saveFailed);
      await check('save failed', { two: ['.range-message'] });
      await page.evaluate(() => {
        window.__failSave = false;
      });
      await page.locator('[data-action="range-done"]').click();
      await expect(rangeTest(page)).toHaveAttribute('data-range-phase', 'result');
      await check('result', { one: ['.range-footer .button', '.range-title'], two: ['.range-instruction', '.range-summary-value', '.range-recommend'] });

      await page.locator('[data-action="range-apply-key"]').click();
      await expect(view(page)).toHaveAttribute('data-view', 'practice');
      await page.locator('[data-action="open-practice-settings"]').click();
      await expect(page.locator('[data-key-chip="recommend"]')).toHaveAttribute('aria-pressed', 'true');
      await check('S4a chip recommended', { one: ['.key-chip'] });

      await page.locator('[data-sheet-layer="practice-settings"] button[data-action="close-sheet"]').click();
      await page.locator('[data-action="open-library"]').click();
      await page.locator('[data-action="open-settings"]').click();
      await check('Settings', { one: ['.range-settings legend', '.range-settings .button'], two: ['.range-settings-summary'] });
      await page.locator('[data-action="open-library"]').click();
      await page.locator('[data-tab-bar] [data-action="open-history"]').click();
      await check('History', { one: ['.history-ranges .tab-section-title', '.history-ranges .button'], two: ['.history-range-main', '.history-range-sub'] });
      expect(problems).toEqual([]);
    });

    test(`shows the refused microphone and the one that failed at 320 px in ${locale} within their lines`, async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 568 });
      await useLanguage(page, tag);
      await seedStore(page, { settings: { language: locale } });
      await page.addInitScript(() => {
        window.__micDenied = true;
      });
      await page.goto('/');
      await page.locator('[data-action="open-settings"]').click();
      await page.locator('[data-action="open-range-test"]').click();
      await expect(page.locator('[data-range-gate]')).toBeVisible();
      expect(await fitProblems(page, { one: ['.range-gate .button', '.range-title'], two: ['.range-gate h2', '.range-gate p'] })).toEqual([]);
    });

    test(`keeps the empty History group and the Settings row of a first start at 320 px in ${locale} within their lines`, async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 568 });
      await useLanguage(page, tag);
      await seedStore(page, { settings: { language: locale } });
      await page.goto('/');
      await page.locator('[data-tab-bar] [data-action="open-history"]').click();
      expect(await fitProblems(page, { one: ['.history-ranges .tab-section-title', '.history-ranges .button'], two: ['[data-history-range-empty] .empty-state-text'] })).toEqual([]);
      await page.locator('[data-tab-bar] [data-action="open-home"]').click();
      await page.locator('[data-action="open-settings"]').click();
      expect(await fitProblems(page, { one: ['.range-settings legend', '.range-settings .button'] })).toEqual([]);
    });
  }
});

// Redesign 2026-11 §5-1 하단 여백 개정 (owner feedback 17): the footer keeps its button 12 px above a bottom system bar,
// and the screen still fits 360×640 with a 48 px one.
test('keeps the footer button 12 px above a bottom system bar, and the screen whole at 360×640 above a 48 px one', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await seedStore(page, { settings: {} });
  await page.goto('/');
  await page.locator('[data-action="open-settings"]').click();
  await page.locator('[data-action="open-range-test"]').click();
  await listening(page);
  const problems = [...await bottomGapProblems(page, '.range-footer', 24)];
  await page.setViewportSize({ width: 360, height: 640 });
  await setBottomInset(page, 48);
  problems.push(...await rangeFitProblems(page, '360×640 above a 48 px system bar'));
  expect(problems).toEqual([]);
});
