import { test, expect } from '@playwright/test';
import { Buffer } from 'node:buffer';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { takeReviewCopy } from '../../src/i18n/catalog.ts';
import { reviewTake } from '../../src/practice/take-review.ts';
import { reviewAudioStartSec } from '../../src/practice/take-review-playback.ts';
import { stepUntil } from './sheet-steppers.mjs';

// Redesign 2026-11 §6 "R3-2 구현 기준" in the production build with the fake microphone: the S5 sheet rises over
// Practice when the student pauses after a saved section take ("R3-1 개정: 녹음 모드"), plays the take from a spot, sings again, practises a spot as a
// temporary range that is never stored, and the same result opens full screen from My songs and from Settings.

const COPY = takeReviewCopy('ko');

/** A 16-bit mono WAV the fake microphone plays in a loop: a steady note one semitone above the A3 of the song. */
function createSungWav(durationSec, frequencyHz) {
  const sampleRate = 16_000;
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

const SUNG_FILE = join(tmpdir(), 'vocal-drill-take-review-sung.wav');
writeFileSync(SUNG_FILE, createSungWav(10, 233.08));

test.use({
  launchOptions: {
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${SUNG_FILE}`]
  }
});

function seedStore(page, { settings = {} } = {}) {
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
      request.transaction.objectStore('appSettings').put({ id: 'app-settings', onboardingCompleted: true, ...seed.settings });
    });
    request.addEventListener('success', () => request.result.close());
  }, { settings });
}

test.beforeEach(async ({ page, context }, testInfo) => {
  const baseURL = testInfo.project.use.baseURL;
  if (typeof baseURL !== 'string') {
    throw new Error('The take review acceptance tests require a configured Playwright baseURL.');
  }
  await context.grantPermissions(['microphone'], { origin: new URL(baseURL).origin });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => ['ko-KR'] });
    // The audio of a take is played through an element that is never in the page: its start positions are recorded.
    window.__audioStarts = [];
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function recordedPlay(...args) {
      window.__audioStarts.push({ src: this.currentSrc || this.src, at: this.currentTime });
      return play.apply(this, args);
    };
  });
  await seedStore(page);
});

function createToneWav(durationSec, frequencyHz = 220) {
  const sampleRate = 8_000;
  const samples = sampleRate * durationSec;
  const dataSize = samples * 4;
  const wav = Buffer.alloc(44 + dataSize);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + dataSize, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(3, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 4, 28);
  wav.writeUInt16LE(4, 32);
  wav.writeUInt16LE(32, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(dataSize, 40);
  for (let index = 0; index < samples; index += 1) {
    wav.writeFloatLE(0.35 * Math.sin((2 * Math.PI * frequencyHz * index) / sampleRate), 44 + index * 4);
  }
  return wav;
}

const tone = (durationSec) => ({ name: 'tone.wav', mimeType: 'audio/wav', buffer: createToneWav(durationSec) });
const currentView = (page) => page.locator('[data-view]');
const recordButton = (page) => page.locator('[data-action="toggle-recording"]');
const playButton = (page) => page.locator('[data-action="toggle-playback"]');
const sheet = (page) => page.locator('[data-sheet-layer="take-review"]:not([hidden])');

async function addSong(page, source) {
  await page.locator('[data-song-file-input]').setInputFiles(source);
  await expect(page.locator('[data-practice-screen]')).toBeVisible();
  await expect(page.locator('[data-microphone-gate]')).toHaveCount(0, { timeout: 15_000 });
  await expect(playButton(page)).toBeEnabled();
}

/** The song's automatic reference is stored once its analysis is done; a take started earlier would copy none. */
async function waitForReference(page) {
  await expect.poll(() => page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('vocal-practice-helper');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const all = request.result.transaction('templates', 'readonly').objectStore('templates').getAll();
      all.onerror = () => reject(all.error);
      all.onsuccess = () => {
        request.result.close();
        resolve(all.result.some((template) => template.type === 'song' && (template.referencePitches ?? []).length > 0));
      };
    };
  })), { timeout: 20_000 }).toBe(true);
}

/** The recordings and the template as the app stored them, with every field a review needs. */
function stored(page) {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('vocal-practice-helper');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      const transaction = database.transaction(['recordings', 'templates'], 'readonly');
      const all = (name) => new Promise((done, fail) => {
        const read = transaction.objectStore(name).getAll();
        read.onsuccess = () => done(read.result);
        read.onerror = () => fail(read.error);
      });
      Promise.all([all('recordings'), all('templates')]).then(([recordings, templates]) => {
        database.close();
        resolve({
          recordings: recordings.map((recording) => ({ id: recording.id, createdAt: recording.createdAt, templateId: recording.templateId, take: recording.take ?? null, pitchSamples: recording.pitchSamples ?? [] })),
          templates: templates.map((template) => ({ id: template.id, segment: template.segment ?? null, sections: template.sections ?? [] }))
        });
      }, reject);
    };
  }));
}

async function pressRecord(page) {
  await recordButton(page).click();
  await page.locator('[data-action="confirm-start-recording"]').click();
}

async function setRest(page, seconds) {
  await page.locator('[data-action="open-practice-settings"]').click();
  await expect(page.locator('[data-sheet-layer="practice-settings"]')).toBeVisible();
  const current = Number.parseFloat((await page.locator('[data-practice-rest]').textContent()) ?? '');
  await stepUntil(page, seconds < current ? 'rest-down' : 'rest-up', '[data-practice-rest]', `${seconds}초`);
  await expect(page.locator('[data-action="rest-up"]')).toBeEnabled();
  await page.locator('[data-sheet-layer]:not([hidden]) .sheet-close').click();
  await expect(page.locator('[data-sheet-layer]:not([hidden])')).toHaveCount(0);
}

/** Waits until the app has stored the given number of takes. */
async function takesStored(page, count) {
  await expect.poll(async () => (await stored(page)).recordings.length, { timeout: 30_000 }).toBe(count);
}

/**
 * The sheet waits for the student to stop (redesign §6 "R3-1 개정: 녹음 모드"): once the given number of takes is
 * stored, pauses and waits for the sheet of the last one.
 */
async function pauseForSheet(page, count) {
  await takesStored(page, count);
  // After the last repeat the practice has ended and the sheet rises by itself.
  if ((await playButton(page).getAttribute('data-playback-state')) !== 'idle') {
    await playButton(page).click();
  }
  await expect(sheet(page)).toBeVisible({ timeout: 10_000 });
}

/** Records one more take of the song in Practice: turns the record mode on if it is off, plays, and pauses for its sheet. */
async function recordTake(page) {
  if ((await recordButton(page).getAttribute('data-recording-state')) === 'idle') {
    await pressRecord(page);
    await expect(recordButton(page)).toHaveAttribute('data-recording-state', 'on');
  }
  const before = (await stored(page)).recordings.length;
  await playButton(page).click();
  await expect(recordButton(page)).toHaveAttribute('data-recording-state', 'take-recording', { timeout: 10_000 });
  await pauseForSheet(page, before + 1);
}

async function songWithTake(page, { restSeconds = 2, seconds = 3 } = {}) {
  await page.goto('/');
  await addSong(page, tone(seconds));
  await waitForReference(page);
  if (restSeconds !== 2) {
    await setRest(page, restSeconds);
  }
  await recordTake(page);
}

test.describe('the sheet of a saved take', () => {
  for (const restSeconds of [2, 0]) {
    test(`rises when the student pauses after a saved take with a rest of ${restSeconds} s, not at the save, and Play after closing it records again`, async ({ page }) => {
      test.setTimeout(90_000);
      await page.goto('/');
      await addSong(page, tone(3));
      await waitForReference(page);
      if (restSeconds !== 2) {
        await setRest(page, restSeconds);
      }
      await pressRecord(page);
      await expect(recordButton(page)).toHaveAttribute('data-recording-state', 'on');
      await playButton(page).click();
      await expect(recordButton(page)).toHaveAttribute('data-recording-state', 'take-recording', { timeout: 10_000 });

      await takesStored(page, 1);
      await expect(sheet(page)).toHaveCount(0);
      await expect(playButton(page)).toHaveAttribute('data-playback-state', 'playing');
      await playButton(page).click();
      await expect(sheet(page)).toBeVisible({ timeout: 10_000 });
      await expect(currentView(page)).toHaveAttribute('data-view', 'practice');
      await expect(playButton(page)).toHaveAttribute('data-playback-state', 'paused');
      expect((await stored(page)).recordings).toHaveLength(1);
      await expect(page.locator('[data-sheet-layer="take-review"] [data-action="export-recording"]')).toHaveCount(0);

      await page.locator('[data-sheet="take-review"] .sheet-close').click();
      await expect(sheet(page)).toHaveCount(0);
      await expect(playButton(page)).toHaveAttribute('data-playback-state', 'paused');
      await playButton(page).click();
      await expect(playButton(page)).toHaveAttribute('data-playback-state', 'playing');
      await expect(recordButton(page)).toHaveAttribute('data-recording-state', 'take-recording', { timeout: 10_000 });
      await expect(page.locator('.practice-stage')).toContainText('2/3');
    });
  }

  test('shows the result in the language, with a graph, and numbers the second take of the same section', async ({ page }) => {
    test.setTimeout(90_000);
    await songWithTake(page);
    await expect(page.locator('[data-sheet="take-review"] .sheet-title, [data-sheet="take-review"] h2')).toContainText('1번째');
    await expect(page.locator('[data-review-graph]')).toBeVisible();

    await page.locator('[data-action="review-sing-again"]').click();
    await expect(sheet(page)).toHaveCount(0);
    await expect(recordButton(page)).toHaveAttribute('data-recording-state', 'take-recording', { timeout: 10_000 });
    await pauseForSheet(page, 2);

    await expect(page.locator('[data-sheet="take-review"] .sheet-title, [data-sheet="take-review"] h2')).toContainText('2번째');
    expect((await stored(page)).recordings).toHaveLength(2);
  });

  test('plays the take from the chosen spot at the position the take model gives, and stops when the sheet closes', async ({ page }) => {
    test.setTimeout(90_000);
    await songWithTake(page);
    const { recordings } = await stored(page);
    const review = reviewTake({ id: recordings[0].id, createdAt: recordings[0].createdAt, templateId: recordings[0].templateId, take: recordings[0].take, pitchSamples: recordings[0].pitchSamples });
    expect(review.spots.length).toBeGreaterThan(0);

    await page.locator('[data-review-spot][data-spot-index="0"]').click();
    await expect(page.locator('[data-review-spot][data-spot-index="0"]')).toHaveAttribute('data-spot-playing', 'true');

    const starts = await page.evaluate(() => window.__audioStarts);
    const wanted = reviewAudioStartSec({ passStartAudioMs: recordings[0].take.passStartAudioMs, sectionStartSec: recordings[0].take.section.startSec, spotSec: review.spots[0].startSec, tempoRate: recordings[0].take.tempoRate });
    expect(starts.at(-1).at).toBeCloseTo(wanted, 1);
    await page.locator('[data-sheet="take-review"] .sheet-close').click();
    await expect(sheet(page)).toHaveCount(0);
  });

  test('practises a spot as a temporary range that is repeated, never stored, and goes away with the original range button', async ({ page }) => {
    test.setTimeout(90_000);
    await songWithTake(page);
    const before = (await stored(page)).templates[0].segment;
    await expect(page.locator('[data-action="review-practice-spot"]')).toBeVisible();

    await page.locator('[data-action="review-practice-spot"]').click();
    await expect(sheet(page)).toHaveCount(0);
    await expect(page.locator('[data-practice-temporary]')).toBeVisible();
    await expect(page.locator('[data-temporary-label]')).toHaveText(COPY.temporarySection);
    await expect(page.locator('[data-action="end-temporary-range"]')).toHaveText(COPY.backToSection);
    await playButton(page).click();
    await expect(playButton(page)).toHaveAttribute('data-playback-state', 'playing');
    expect((await stored(page)).templates[0].segment).toEqual(before);

    await page.reload();
    await expect(page.locator('[data-practice-temporary]')).toHaveCount(0);
    expect((await stored(page)).templates[0].segment).toEqual(before);
  });
});

test.describe('the comparison with the take before', () => {
  test('shows the change since the last take of the same section and key, and none after the key changed', async ({ page }) => {
    test.setTimeout(120_000);
    await songWithTake(page);
    await expect(page.locator('[data-review-compare]')).toHaveCount(0);
    const first = await page.locator('[data-review-headline]').textContent();
    expect(first).toMatch(/벗어난 곳 \d+곳/);

    await page.locator('[data-action="review-sing-again"]').click();
    await expect(sheet(page)).toHaveCount(0);
    await pauseForSheet(page, 2);
    await expect(page.locator('[data-review-headline]')).toContainText('→');
    await expect(page.locator('[data-review-compare]')).toBeVisible();

    await page.locator('[data-sheet="take-review"] .sheet-close').click();
    await page.locator('[data-action="open-practice-settings"]').click();
    await page.locator('[data-action="shift-up"]').click();
    await page.locator('[data-sheet-layer]:not([hidden]) .sheet-close').click();
    await recordTake(page);

    await expect(page.locator('[data-review-compare]')).toHaveCount(0);
    await expect(page.locator('[data-review-headline]')).not.toContainText('→');
  });
});

test.describe('the temporary range of a spot', () => {
  test('changes with every edit of the range, is never stored, and ends with the button, a saved section or a reload', async ({ page }) => {
    test.setTimeout(120_000);
    await songWithTake(page);
    const saved = (await stored(page)).templates[0].segment;
    await page.locator('[data-action="review-practice-spot"]').click();
    const abText = async () => [await page.locator('[data-action="tap-range-start"]').textContent(), await page.locator('[data-action="tap-range-end"]').textContent()];
    const hung = await abText();
    await expect(page.locator('[data-practice-temporary]')).toBeVisible();

    await page.locator('[data-action="open-range-sheet"]').click();
    await expect(page.locator('[data-sheet-layer="range"]')).toBeVisible();
    await page.locator('[data-action="range-end-later"]').click();
    await expect(page.locator('[data-practice-temporary]')).toBeVisible();
    expect(await abText()).not.toEqual(hung);
    expect((await stored(page)).templates[0].segment).toEqual(saved);

    await page.locator('[data-sheet-layer]:not([hidden]) .sheet-close').click();
    await page.locator('[data-action="end-temporary-range"]').click();
    await expect(page.locator('[data-practice-temporary]')).toBeHidden();
    expect((await stored(page)).templates[0].segment).toEqual(saved);

    await page.reload();
    await expect(page.locator('[data-practice-temporary]')).toHaveCount(0);
  });

  test('saves the range under a name as a new section when it hangs, which ends it', async ({ page }) => {
    test.setTimeout(120_000);
    await songWithTake(page);
    await page.locator('[data-action="review-practice-spot"]').click();
    await expect(page.locator('[data-practice-temporary]')).toBeVisible();
    const [start, end] = await Promise.all([page.locator('[data-action="tap-range-start"]').textContent(), page.locator('[data-action="tap-range-end"]').textContent()]);

    await page.locator('[data-action="open-range-sheet"]').click();
    await page.locator('[name="section-new-name"]').fill('여기');
    await page.locator('[data-action="save-section"]').click();

    await expect(page.locator('[data-practice-temporary]')).toBeHidden();
    await expect.poll(async () => (await stored(page)).templates[0].sections.map((section) => section.name)).toEqual(['여기']);
    const { templates } = await stored(page);
    expect(templates[0].segment).toMatchObject({ startSec: templates[0].sections[0].startSec, endSec: templates[0].sections[0].endSec });
    expect([await page.locator('[data-action="tap-range-start"]').textContent(), await page.locator('[data-action="tap-range-end"]').textContent()]).toEqual([start, end]);
  });
});

test.describe('the layout of the result', () => {
  test('fits the sheet without scrolling at 360 x 800, and scrolls inside it with the buttons reachable at 360 x 640', async ({ page }) => {
    test.setTimeout(90_000);
    // 12 px under 800 is the room Linux fonts need over these (redesign §6 문구 맞춤: Linux 글꼴 여유 12px).
    await page.setViewportSize({ width: 360, height: 788 });
    await songWithTake(page);
    const body = page.locator('[data-sheet="take-review"] .sheet-body');
    const scrolls = () => body.evaluate((element) => element.scrollHeight > element.clientHeight + 1);
    const heights = () => body.evaluate((element) => JSON.stringify({ scroll: element.scrollHeight, client: element.clientHeight }));
    expect(await scrolls(), await heights()).toBe(false);
    await page.setViewportSize({ width: 360, height: 800 });
    expect(await scrolls(), await heights()).toBe(false);
    await expect(page.locator('[data-action="review-sing-again"]')).toBeInViewport();

    await page.setViewportSize({ width: 360, height: 640 });
    await page.locator('[data-action="review-sing-again"]').scrollIntoViewIfNeeded();
    await expect(page.locator('[data-action="review-sing-again"]')).toBeInViewport();
    await expect(page.locator('[data-sheet="take-review"]')).toBeInViewport();
    expect(await page.evaluate(() => document.scrollingElement.scrollHeight > innerHeight)).toBe(false);
  });

  for (const [locale, languages] of [['ko', ['ko-KR']], ['en', ['en-US']], ['ja', ['ja-JP']], ['zh-CN', ['zh-CN']], ['zh-TW', ['zh-TW']], ['es', ['es-ES']]]) {
    test(`keeps every row of the full screen result on one line at 320 px in ${locale}`, async ({ page }) => {
      test.setTimeout(120_000);
      await songWithTake(page);
      await page.locator('[data-sheet="take-review"] .sheet-close').click();
      await page.addInitScript((value) => {
        Object.defineProperty(navigator, 'languages', { configurable: true, get: () => value });
      }, languages);
      await page.setViewportSize({ width: 320, height: 700 });
      await page.reload();
      await page.locator('[data-tab-bar] [data-action="open-my-songs"]').click();
      await page.locator('[data-action="toggle-song-row"]').click();
      await page.locator('[data-action="open-take"]').first().click();
      await expect(currentView(page)).toHaveAttribute('data-view', 'take-review');

      const problems = await page.evaluate(() => {
        const found = [];
        // The number of lines a text takes, from the distinct tops of its client rects (line-height is 'normal' for some of them).
        const lineCount = (element) => {
          const range = document.createRange();
          range.selectNodeContents(element);
          return new Set(Array.from(range.getClientRects()).filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top))).size;
        };
        const overflow = document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth;
        if (overflow > 0) {
          found.push(`the page is ${overflow} px too wide`);
        }
        const oneLine = ['[data-review-compare]', '[data-review-long-notes] p', '[data-review-droop]', '[data-review-no-spots]', '.spot-text', '[data-review-actions] .button'];
        const twoLines = ['[data-review-headline]', '[data-review-title]'];
        for (const [selectors, limit] of [[oneLine, 1], [twoLines, 2]]) {
          for (const element of document.querySelectorAll(selectors.join(', '))) {
            if (lineCount(element) > limit || element.scrollWidth > element.clientWidth + 1) {
              found.push(`${element.getAttribute('data-review-title') !== null ? 'the title' : element.className || element.tagName} takes ${lineCount(element)} lines or is cut: ${element.textContent.trim()}`);
            }
          }
        }
        return found;
      });
      expect(problems).toEqual([]);

      // The temporary range of the first spot, in the same language: its label is not cut to dots and its button stays on one line.
      await page.locator('[data-action="review-practice-spot"]').click();
      await expect(page.locator('[data-practice-temporary]')).toBeVisible();
      const temporary = await page.evaluate(() => {
        const label = document.querySelector('[data-temporary-label]');
        const back = document.querySelector('[data-practice-temporary] button');
        const lines = (element) => {
          const range = document.createRange();
          range.selectNodeContents(element);
          return new Set(Array.from(range.getClientRects()).filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top))).size;
        };
        return {
          labelCut: label.scrollWidth > label.clientWidth + 1,
          labelLines: lines(label),
          buttonLines: lines(back),
          pageOverflow: document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth
        };
      });
      expect(temporary).toEqual({ labelCut: false, labelLines: 1, buttonLines: 1, pageOverflow: expect.any(Number) });
      expect(temporary.pageOverflow).toBeLessThanOrEqual(0);
    });
  }
});

test.describe('a past take, full screen', () => {
  test('opens from My songs and from Settings, and the whole recording keeps the result page', async ({ page }) => {
    test.setTimeout(90_000);
    await songWithTake(page);
    await page.locator('[data-sheet="take-review"] .sheet-close').click();
    await page.locator('[data-action="open-library"]').first().click();
    await page.locator('[data-tab-bar] [data-action="open-my-songs"]').click();
    await page.locator('[data-action="toggle-song-row"]').click();
    await page.locator('[data-action="open-take"]').first().click();

    await expect(currentView(page)).toHaveAttribute('data-view', 'take-review');
    await expect(page.locator('[data-take-review]')).toBeVisible();
    await expect(page.locator('[data-action="export-recording"]')).toBeVisible();
    await expect(page.locator('[data-action="request-delete-recording"]')).toBeVisible();
    await page.locator('.notebook-header [data-action]').first().click();
    await expect(currentView(page)).toHaveAttribute('data-view', 'my-songs');

    await page.locator('[data-tab-bar] [data-action="open-home"]').click();
    await page.locator('[data-action="open-settings"]').first().click();
    await page.locator('[data-action="open-saved-recording"]').first().click();
    await expect(currentView(page)).toHaveAttribute('data-view', 'take-review');
    await page.locator('.notebook-header [data-action]').first().click();
    await expect(currentView(page)).toHaveAttribute('data-view', 'settings');
  });

  test('numbers the take among the takes of the song, names its saved section, and has the sing again button', async ({ page }) => {
    test.setTimeout(120_000);
    await songWithTake(page);
    await page.locator('[data-action="review-sing-again"]').click();
    await pauseForSheet(page, 2);
    await page.locator('[data-sheet="take-review"] .sheet-close').click();
    await page.locator('[data-action="open-range-sheet"]').click();
    await page.locator('[name="section-new-name"]').fill('여기');
    await page.locator('[data-action="save-section"]').click();
    await expect.poll(async () => (await stored(page)).templates[0].sections.map((section) => section.name)).toEqual(['여기']);
    await page.locator('[data-sheet-layer]:not([hidden]) .sheet-close').click();
    await page.locator('[data-action="open-library"]').first().click();
    await page.locator('[data-tab-bar] [data-action="open-my-songs"]').click();
    await page.locator('[data-action="toggle-song-row"]').click();

    // Each of the two takes is the 1st or the 2nd of the takes of the song, whichever row is opened.
    const titles = [];
    for (const row of [0, 1]) {
      await page.locator('[data-action="open-take"]').nth(row).click();
      await expect(currentView(page)).toHaveAttribute('data-view', 'take-review');
      await expect(page.locator('[data-action="review-sing-again"]')).toBeVisible();
      titles.push((await page.locator('[data-review-title]').textContent()).trim());
      await page.locator('.notebook-header [data-action]').first().click();
      await expect(currentView(page)).toHaveAttribute('data-view', 'my-songs');
    }
    expect(titles.sort()).toEqual(['여기 · 1번째로 부른 것', '여기 · 2번째로 부른 것']);
  });

  test('keeps the result page for a free sing recording and says why it cannot be summarised', async ({ page }) => {
    test.setTimeout(90_000);
    await page.goto('/');
    await page.locator('[data-action="start-free-sing"]').click();
    await expect(page.locator('[data-microphone-gate]')).toHaveCount(0, { timeout: 15_000 });
    await expect(recordButton(page)).toBeEnabled();
    await pressRecord(page);
    await expect(recordButton(page)).toHaveAttribute('data-recording-state', 'recording');
    await page.waitForTimeout(1_200);
    await recordButton(page).click();

    await expect(currentView(page)).toHaveAttribute('data-view', 'result-audio', { timeout: 15_000 });
    await expect(page.locator('[data-take-review]')).toHaveCount(0);
    await expect(page.locator('[data-take-summary]')).toBeVisible();
  });

  // Redesign 2026-11 §4 "화면 높이 개정", 결과·비교: the result page of a whole recording keeps the page in the screen and
  // scrolls only the box under its header, at every checked size.
  test('keeps the result page of a free sing recording in the screen, with only its box scrolling', async ({ page }) => {
    test.setTimeout(90_000);
    await page.goto('/');
    await page.locator('[data-action="start-free-sing"]').click();
    await expect(page.locator('[data-microphone-gate]')).toHaveCount(0, { timeout: 15_000 });
    await pressRecord(page);
    await expect(recordButton(page)).toHaveAttribute('data-recording-state', 'recording');
    await page.waitForTimeout(1_200);
    await recordButton(page).click();
    await expect(currentView(page)).toHaveAttribute('data-view', 'result-audio', { timeout: 15_000 });

    const problems = [];
    for (const [width, height] of [[360, 800], [390, 844], [412, 915], [360, 700], [360, 640], [360, 568], [320, 568]]) {
      await page.setViewportSize({ width, height });
      const fit = await page.evaluate(() => {
        const box = document.querySelector('[data-result-scroll]');
        box?.scrollTo(0, box.scrollHeight);
        const remove = document.querySelector('[data-action="request-delete-recording"]').getBoundingClientRect();
        const header = document.querySelector('.app-shell > .notebook-header').getBoundingClientRect();
        const fitted = { pageOverflow: document.scrollingElement.scrollHeight - innerHeight, headerTop: header.top, removeBottom: remove.bottom, boxBottom: box?.getBoundingClientRect().bottom ?? null, innerHeight };
        box?.scrollTo(0, 0);
        return fitted;
      });
      if (fit.pageOverflow > 0.5 || fit.boxBottom === null || fit.boxBottom > fit.innerHeight + 0.5 || fit.headerTop < 0 || fit.removeBottom > fit.boxBottom + 0.5) {
        problems.push(`${width}×${height}: ${JSON.stringify(fit)}`);
      }
    }
    expect(problems).toEqual([]);
  });
});
