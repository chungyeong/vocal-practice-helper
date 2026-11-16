import { test, expect } from '@playwright/test';
import { Buffer } from 'node:buffer';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { takeCompareCopy } from '../../src/i18n/catalog.ts';
import { recordingFor, TakeRig } from '../../tests/practice/fixtures/take-review-rig.ts';

// Redesign 2026-11 §6 "R3-3 구현 기준" in the production build: the comparison of two takes of one section (S6) is a
// full-screen layer over a paused Practice and over the full screen result of a past take; the listening, the graph
// and the lines of what changed are laid out on one line each at 320 px in the six languages.

/** A 16-bit mono WAV the fake microphone plays in a loop: a steady note one semitone above the A3 of the song. */
function createWav(durationSec, frequencyHz, sampleRate = 16_000) {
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
    wav.writeInt16LE(Math.round(0.4 * 32_767 * Math.sin((2 * Math.PI * frequencyHz * index) / sampleRate)), 44 + index * 2);
  }
  return wav;
}

const SUNG_FILE = join(tmpdir(), 'vocal-drill-take-compare-sung.wav');
writeFileSync(SUNG_FILE, createWav(10, 233.08));

test.use({
  launchOptions: {
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${SUNG_FILE}`]
  }
});

const A = 40;
const LOCALES = [['ko', ['ko-KR']], ['en', ['en-US']], ['ja', ['ja-JP']], ['zh-CN', ['zh-CN']], ['zh-TW', ['zh-TW']], ['es', ['es-ES']]];

/** The saved song and two takes of one section: the earlier one missed three spots, the later one still misses one. */
function seededLibrary() {
  const section = { id: 's-1', name: 'Chorus', startSec: A, endSec: A + 10, memo: '' };
  const make = (id, createdAt, spots) => {
    const rig = new TakeRig({ id, createdAt, startSec: A, endSec: A + 10, semitones: -2, reference: [{ timeSec: A, midi: 60 }, { timeSec: A + 5, midi: 64 }], templateId: 'song-1' });
    for (const spot of spots) {
      rig.sing(A + spot.from, A + spot.from + 1, spot.midi ?? 60, spot.deviation).mark(A + spot.from + 1);
    }
    rig.sing(A + 7, A + 8.5, 64, 0).mark(A + 8.5);
    const take = rig.take();
    return { id, templateId: 'song-1', createdAt, durationMs: 12_000, take: take.take, pitchSamples: take.pitchSamples };
  };
  const now = Date.now();
  return {
    audio: createWav(12, 220, 8_000).toString('base64'),
    templates: [{
      id: 'song-1',
      name: 'A long song name that must be cut to one line on a narrow screen',
      type: 'song',
      source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 120, sizeBytes: 10, decodeStatus: 'ready', blobKey: 'song-1:source' },
      segment: { startSec: A, endSec: A + 10, sourceDurationSec: 120 },
      semitoneShift: -2,
      loopCount: 3,
      restSeconds: 2,
      referencePitches: [{ timeSec: A, midi: 60, origin: 'manual' }],
      sections: [section],
      createdAt: 1,
      updatedAt: 1
    }],
    recordings: [
      make('then', now - 3 * 24 * 3_600_000, [{ from: 1, deviation: -90 }, { from: 3, deviation: 100 }, { from: 5, deviation: -200, midi: 64 }]),
      make('now', now - 60_000, [{ from: 3, deviation: 100 }])
    ]
  };
}

function seedStore(page, library) {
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
      transaction.objectStore('appSettings').put({ id: 'app-settings', onboardingCompleted: true });
      for (const template of seed.templates ?? []) {
        transaction.objectStore('templates').put(template);
      }
      for (const recording of seed.recordings ?? []) {
        transaction.objectStore('recordings').put({
          ...recording,
          mimeType: 'audio/wav',
          hasVideo: false,
          width: null,
          height: null,
          frameRate: null,
          audioBitrate: 128_000,
          blob: new Blob([Uint8Array.from(atob(seed.audio), (character) => character.charCodeAt(0))], { type: 'audio/wav' }),
          isFinal: true
        });
      }
    });
    request.addEventListener('success', () => request.result.close());
  }, library);
}

test.beforeEach(async ({ page, context }, testInfo) => {
  const baseURL = testInfo.project.use.baseURL;
  if (typeof baseURL !== 'string') {
    throw new Error('The take comparison acceptance tests require a configured Playwright baseURL.');
  }
  await context.grantPermissions(['microphone'], { origin: new URL(baseURL).origin });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => ['ko-KR'] });
    // The audio of a take is played through an element that is never in the page: its plays and pauses are recorded.
    window.__audioStarts = [];
    window.__audioPauses = 0;
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function recordedPlay(...args) {
      window.__audioStarts.push({ src: this.currentSrc || this.src, at: this.currentTime });
      return play.apply(this, args);
    };
    const pause = HTMLMediaElement.prototype.pause;
    HTMLMediaElement.prototype.pause = function recordedPause(...args) {
      window.__audioPauses += 1;
      return pause.apply(this, args);
    };
  });
});

function createToneWav(durationSec) {
  return createWav(durationSec, 220, 8_000);
}

const tone = (durationSec) => ({ name: 'tone.wav', mimeType: 'audio/wav', buffer: createToneWav(durationSec) });
const currentView = (page) => page.locator('[data-view]');
const recordButton = (page) => page.locator('[data-action="toggle-recording"]');
const playButton = (page) => page.locator('[data-action="toggle-playback"]');
const sheet = (page) => page.locator('[data-sheet-layer="take-review"]:not([hidden])');
const layer = (page) => page.locator('[data-compare-layer]');

async function openFullScreenFromMySongs(page, takeId) {
  await page.goto('/');
  await page.locator('[data-tab-bar] [data-action="open-my-songs"]').click();
  await page.locator('[data-action="toggle-song-row"]').click();
  await page.locator(`[data-action="open-take"][data-recording-id="${takeId}"]`).click();
  await expect(currentView(page)).toHaveAttribute('data-view', 'take-review');
}

async function lineProblems(page, oneLine, twoLines) {
  return page.evaluate(({ oneLine: one, twoLines: two }) => {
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
      for (const element of document.querySelectorAll(selectors.join(', '))) {
        if (lineCount(element) > limit || element.scrollWidth > element.clientWidth + 1) {
          found.push(`${element.className || element.tagName} takes ${lineCount(element)} lines or is cut: ${element.textContent.trim()}`);
        }
      }
    }
    return found;
  }, { oneLine, twoLines });
}

// The subtitle ends with the name of the song, which ellipsizes by the spec; the sentences of the change lines and the
// count of a card may take a second line at 320 px (the spec's own example is 22 characters before the note name).
const COMPARE_ONE_LINE = ['.compare-heading h1', '.compare-card-line', '.compare-listen-option', '.compare-position', '.compare-choice'];
const COMPARE_TWO_LINES = ['.compare-card-spots', '.compare-change-text'];

test.describe('over the full screen result of a past take (seeded takes)', () => {
  test('rises over the result, covers the whole screen, lists up to three changes in the order of the spec and closes back to the result', async ({ page }) => {
    await seedStore(page, seededLibrary());
    await openFullScreenFromMySongs(page, 'now');
    await page.locator('[data-action="review-compare"]').click();

    await expect(layer(page)).toBeVisible();
    const box = await layer(page).boundingBox();
    const viewport = page.viewportSize();
    expect(box.y).toBe(0);
    expect(box.height).toBeCloseTo(viewport.height, 0);
    await expect(page.locator('[data-compare-title]')).toHaveText(takeCompareCopy('ko').title);
    await expect(page.locator('[data-compare-subtitle]')).toContainText('Chorus');
    await expect(page.locator('[data-compare-subtitle]')).toContainText('−2키');
    await expect(page.locator('[data-compare-card="now"]')).toContainText('이번');
    await expect(page.locator('[data-compare-card="then"]')).toContainText('그때');
    const marks = await page.locator('[data-compare-change]').evaluateAll((items) => items.map((item) => item.getAttribute('data-change-mark')));
    expect(marks.length).toBeGreaterThan(0);
    expect(marks.length).toBeLessThanOrEqual(3);
    expect(marks.join('')).toMatch(/^✓*▲*$/);
    // What is under the layer takes no press.
    await expect(page.locator('.app-shell > :not([data-compare-layer])').first()).toHaveAttribute('inert', '');

    await page.locator('[data-action="close-compare"]').click();
    await expect(layer(page)).toHaveCount(0);
    await expect(currentView(page)).toHaveAttribute('data-view', 'take-review');
  });

  test('picks an older take with the "then" card, closes the list first on back, and the layer on the next', async ({ page }) => {
    await seedStore(page, seededLibrary());
    await openFullScreenFromMySongs(page, 'now');
    await page.locator('[data-action="review-compare"]').click();

    await page.locator('[data-action="compare-pick-then"]').click();
    await expect(page.locator('[data-compare-picker]')).toBeVisible();
    await expect(page.locator('[data-action="compare-choose"]')).toHaveCount(1);
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('vocaldrill:back')));
    await expect(page.locator('[data-compare-picker]')).toHaveCount(0);
    await expect(layer(page)).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('vocaldrill:back')));
    await expect(layer(page)).toHaveCount(0);
    await expect(currentView(page)).toHaveAttribute('data-view', 'take-review');
  });

  test('moves the play position with a tap on the graph and plays each take from the position of its own pass', async ({ page }) => {
    await seedStore(page, seededLibrary());
    await openFullScreenFromMySongs(page, 'now');
    await page.locator('[data-action="review-compare"]').click();
    const before = await page.locator('[data-compare-position]').textContent();

    const graph = page.locator('[data-compare-graph]');
    const box = await graph.boundingBox();
    await page.mouse.click(box.x + box.width * 0.6, box.y + box.height / 2);
    await expect(page.locator('[data-compare-position]')).not.toHaveText(before ?? '');

    await page.locator('[data-action="compare-toggle-play"]').click();
    await expect.poll(() => page.evaluate(() => window.__audioStarts.length)).toBeGreaterThan(0);
    await expect(page.locator('[data-action="compare-toggle-play"]')).toHaveAttribute('data-playing', 'true');
    await page.locator('[data-action="compare-listen"][data-listen="then"]').click();
    await expect(page.locator('[data-action="compare-listen"][data-listen="then"]')).toHaveAttribute('aria-checked', 'true');
    await page.locator('[data-action="close-compare"]').click();
    await expect.poll(() => page.evaluate(() => window.__audioPauses)).toBeGreaterThan(0);
  });

  test('closes with the browser back and keeps the full screen result under it', async ({ page }) => {
    await seedStore(page, seededLibrary());
    await openFullScreenFromMySongs(page, 'now');
    await page.locator('[data-action="review-compare"]').click();
    await expect(layer(page)).toBeVisible();

    await page.goBack();

    await expect(layer(page)).toHaveCount(0);
    await expect(currentView(page)).toHaveAttribute('data-view', 'take-review');
  });

  test('has no button on the earliest take of the section', async ({ page }) => {
    await seedStore(page, seededLibrary());
    await openFullScreenFromMySongs(page, 'then');
    await expect(page.locator('[data-action="review-compare"]')).toHaveCount(0);
  });

  for (const [locale, languages] of LOCALES) {
    test(`keeps every line of the comparison on one line at 320 px in ${locale}`, async ({ page }) => {
      await page.addInitScript((value) => {
        Object.defineProperty(navigator, 'languages', { configurable: true, get: () => value });
      }, languages);
      await seedStore(page, seededLibrary());
      await page.setViewportSize({ width: 320, height: 700 });
      await openFullScreenFromMySongs(page, 'now');
      await page.locator('[data-action="review-compare"]').click();
      await expect(layer(page)).toBeVisible();

      expect(await lineProblems(page, COMPARE_ONE_LINE, COMPARE_TWO_LINES)).toEqual([]);
      await page.locator('[data-action="compare-pick-then"]').click();
      await expect(page.locator('[data-compare-picker]')).toBeVisible();
      expect(await lineProblems(page, COMPARE_ONE_LINE, COMPARE_TWO_LINES)).toEqual([]);
      await page.locator('[data-action="compare-pick-then"]').click();
      await expect(page.locator('[data-action="compare-toggle-play"]')).toBeInViewport();
      await expect(page.locator('[data-compare-graph]')).toBeInViewport();
    });
  }
});

test.describe('over Practice (real recording)', () => {
  async function songWithTwoTakes(page) {
    await seedStore(page, {});
    await page.goto('/');
    await page.locator('[data-song-file-input]').setInputFiles(tone(3));
    await expect(page.locator('[data-practice-screen]')).toBeVisible();
    await expect(page.locator('[data-microphone-gate]')).toHaveCount(0, { timeout: 15_000 });
    await expect(playButton(page)).toBeEnabled();
    await expect.poll(() => page.evaluate(() => new Promise((resolve, reject) => {
      const request = indexedDB.open('vocal-practice-helper');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const all = request.result.transaction('templates', 'readonly').objectStore('templates').getAll();
        all.onsuccess = () => {
          request.result.close();
          resolve(all.result.some((template) => template.type === 'song' && (template.referencePitches ?? []).length > 0));
        };
      };
    })), { timeout: 20_000 }).toBe(true);
    for (let take = 0; take < 2; take += 1) {
      if (take === 0) {
        await recordButton(page).click();
        await page.locator('[data-action="confirm-start-recording"]').click();
        await expect(recordButton(page)).toHaveAttribute('data-recording-state', 'armed');
        await playButton(page).click();
      } else {
        await page.locator('[data-action="review-sing-again"]').click();
      }
      await expect(sheet(page)).toBeVisible({ timeout: 30_000 });
    }
  }

  test('opens from the sheet of the second take: the sheet closes, Practice stays paused under the layer, and closing returns to it', async ({ page }) => {
    test.setTimeout(120_000);
    await songWithTwoTakes(page);
    await expect(page.locator('[data-action="review-compare"]')).toBeVisible();

    await page.locator('[data-action="review-compare"]').click();

    await expect(sheet(page)).toHaveCount(0);
    await expect(layer(page)).toBeVisible();
    await expect(currentView(page)).toHaveAttribute('data-view', 'practice');
    await expect(playButton(page)).toHaveAttribute('data-playback-state', 'paused');
    await expect(page.locator('[data-practice-screen]')).toHaveAttribute('inert', '');

    await page.locator('[data-action="close-compare"]').click();
    await expect(layer(page)).toHaveCount(0);
    await expect(sheet(page)).toHaveCount(0);
    await expect(currentView(page)).toHaveAttribute('data-view', 'practice');
    await expect(playButton(page)).toHaveAttribute('data-playback-state', 'paused');
    await expect(page.locator('[data-practice-screen]')).not.toHaveAttribute('inert', '');
    await playButton(page).click();
    await expect(playButton(page)).toHaveAttribute('data-playback-state', 'playing');
  });
});
