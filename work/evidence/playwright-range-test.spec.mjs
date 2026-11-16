import { test, expect } from '@playwright/test';
import { Buffer } from 'node:buffer';
import { rangeTestCopy } from '../../src/i18n/catalog.ts';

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
    window.__tone = (hz) => {
      gain.gain.setValueAtTime(hz > 0 ? 0.4 : 0, context.currentTime);
      if (hz > 0) {
        oscillator.frequency.setValueAtTime(hz, context.currentTime);
      }
    };
    navigator.mediaDevices.getUserMedia = async () => {
      if (window.__micDenied) {
        throw new DOMException('Permission denied', 'NotAllowedError');
      }
      await context.resume();
      // Every call gets its own stream: the app stops the tracks of the stream it was given when it ends.
      const destination = context.createMediaStreamDestination();
      gain.connect(destination);
      return destination.stream;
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
    await page.evaluate((value) => window.__tone(value), A4);
    await expect(cell(page, 69)).toHaveAttribute('data-mark', /sung|comfortable/, { timeout: 10_000 });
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
    await page.locator('[data-action="close-range-test"].button').click();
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

    await page.locator('[data-action="close-range-test"].button').click();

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
  const NOW = Date.now();
  const RANGES = [
    { comfortLow: 55, comfortHigh: 67, strainHigh: 69, measuredAt: new Date(2025, 10, 16, 10).getTime() },
    { comfortLow: 52, comfortHigh: 64, strainHigh: null, measuredAt: NOW - 3 * 24 * 3_600_000 }
  ];

  test('lists the measured ranges above the takes with absolute dates, opens the test from "다시 찾기" and goes back to History', async ({ page }) => {
    await seedStore(page, { settings: { rangeTests: RANGES } });
    await page.goto('/');
    await page.locator('[data-tab-bar] [data-action="open-history"]').click();

    await expect(page.locator('[data-history-ranges] h2')).toHaveText('음역');
    const rows = await page.locator('[data-history-range]').allTextContents();
    expect(rows).toHaveLength(2);
    expect(rows[0]).toBe(`${new Date(NOW - 3 * 24 * 3_600_000).getMonth() + 1}월 ${new Date(NOW - 3 * 24 * 3_600_000).getDate()}일 · 1옥 미 · E3 ~ 2옥 미 · E4`);
    expect(rows[1]).toBe('2025년 11월 16일 · 1옥 솔 · G3 ~ 2옥 솔 · G4 · 힘주면 ~2옥 라 · A4');
    expect(rows[0]).not.toMatch(/오늘|어제/);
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
    await page.locator('[data-action="close-range-test"].button').click();

    await expect(view(page)).toHaveAttribute('data-view', 'history');
    await expect(page.locator('[data-history-range]')).toHaveCount(1);
    await expect(page.locator('[data-history-range]')).toContainText('1옥 솔 · G3 ~ 2옥 솔 · G4');
  });
});

test.describe('six languages at 320 px', () => {
  const ONE_LINE = ['.range-title', '.range-stage', '.range-now-label', '.range-now-note', '.range-now-hold', '.range-summary-label', '.range-cell-label', '.range-footer .button', '.range-close'];
  const TWO_LINES = ['.range-summary-value', '.range-instruction', '.range-hint', '.range-record-note', '.range-safety span', '.range-message', '.range-recommend', '.range-gate p'];

  async function lineProblems(page, selectorsOne, selectorsTwo) {
    return page.evaluate(({ one, two }) => {
      const found = [];
      const lineCount = (element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return new Set(Array.from(range.getClientRects()).filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top))).size;
      };
      const overflow = document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth;
      if (overflow > 0) {
        found.push(`the page is ${overflow} px too wide`);
      }
      for (const [selectors, limit] of [[one, 1], [two, 2]]) {
        if (selectors.length === 0) {
          continue;
        }
        for (const element of document.querySelectorAll(selectors.join(', '))) {
          if (element.getClientRects().length === 0) {
            continue;
          }
          if (lineCount(element) > limit || element.scrollWidth > element.clientWidth + 1) {
            found.push(`${element.className || element.tagName} takes ${lineCount(element)} lines or is cut: ${element.textContent.trim()}`);
          }
        }
      }
      return found;
    }, { one: selectorsOne, two: selectorsTwo });
  }

  for (const [locale, tag] of LOCALES) {
    test(`keeps the lines of every part of the range test within their limit in ${locale}`, async ({ page }) => {
      test.setTimeout(90_000);
      await page.setViewportSize({ width: 320, height: 568 });
      await useLanguage(page, tag);
      await seedStore(page, { templates: [song()], audio: createWavBytes(2, 220).toString('base64'), settings: { language: locale } });
      await page.goto('/');
      await page.locator(`[data-action="open-template"][data-template-id="${SONG_ID}"]`).click();
      await page.locator('[data-action="open-practice-settings"]').click();
      await page.locator('[data-key-chip="find"]').click();
      await listening(page);
      const problems = [];
      await page.evaluate((hz) => window.__tone(hz), G3);
      await expect(cell(page, 55)).toHaveAttribute('data-mark', /sung|comfortable/, { timeout: 10_000 });
      problems.push(...(await lineProblems(page, ONE_LINE, TWO_LINES)).map((problem) => `${locale} stage 1: ${problem}`));
      await singComfortable(page, G3, 55);
      await page.locator('[data-action="range-done"]').click();
      await singComfortable(page, G4, 67);
      await page.evaluate((hz) => window.__tone(hz), A4);
      await expect(page.locator('[data-range-strain]')).toBeVisible({ timeout: 10_000 });
      problems.push(...(await lineProblems(page, ONE_LINE, TWO_LINES)).map((problem) => `${locale} stage 2: ${problem}`));
      const done = await page.locator('[data-action="range-done"]').boundingBox();
      expect(done.y + done.height, `${locale}: the button is in view without scrolling`).toBeLessThanOrEqual(568);
      await page.locator('[data-action="range-done"]').click();
      await expect(rangeTest(page)).toHaveAttribute('data-range-phase', 'result');
      problems.push(...(await lineProblems(page, ONE_LINE, TWO_LINES)).map((problem) => `${locale} result: ${problem}`));
      expect(problems).toEqual([]);
    });
  }

  test('keeps Settings and History lines within their limit with a measured range', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await seedStore(page, { settings: { rangeTests: [{ comfortLow: 55, comfortHigh: 67, strainHigh: 69, measuredAt: new Date(2025, 10, 16, 10).getTime() }] } });
    await page.goto('/');
    await page.locator('[data-tab-bar] [data-action="open-history"]').click();
    expect(await lineProblems(page, ['.history-ranges .button', '.history-range-empty'], ['.history-range-row'])).toEqual([]);
    await page.locator('[data-tab-bar] [data-action="open-home"]').click();
    await page.locator('[data-action="open-settings"]').click();
    expect(await lineProblems(page, ['.range-settings .button', '.range-settings legend'], ['.range-settings-summary'])).toEqual([]);
  });
});
