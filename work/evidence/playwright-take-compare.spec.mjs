import { test, expect } from '@playwright/test';
import { entrancesEnded } from './entrances.mjs';
import { bottomGapProblems } from './bottom-inset.mjs';
import { Buffer } from 'node:buffer';
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { historyCopy, takeCompareCopy } from '../../src/i18n/catalog.ts';
import { changeLines } from '../../src/practice/take-compare.ts';
import { formatReviewTime } from '../../src/practice/take-review.ts';
import { formatNoteName } from '../../src/ui/note-notation.ts';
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

/**
 * The saved song and three takes of one 5 s section: the oldest took the tempo of the song and no spot to speak of; the
 * earlier one missed a spot at 0:00 and one at 0:02; the later one sang the first right and still misses the second.
 */
function seededLibrary({ nowAt = Date.now(), olderTakes = 0 } = {}) {
  const section = { id: 's-1', name: 'Chorus', startSec: A, endSec: A + 5, memo: '' };
  const reference = [{ timeSec: A, midi: 60 }, { timeSec: A + 2.5, midi: 64 }];
  const make = (id, createdAt, { passStartAudioMs, first, second }) => {
    const rig = new TakeRig({ id, createdAt, startSec: A, endSec: A + 5, semitones: -2, reference, templateId: 'song-1', passStartAudioMs });
    rig.sing(A + 0.5, A + 1.5, 60, first).mark(A + 1.5);
    rig.sing(A + 2.5, A + 3.5, 64, second).mark(A + 3.5);
    rig.sing(A + 4, A + 4.8, 64, 0).mark(A + 4.8);
    const take = rig.take();
    reviewTakes[id] = take;
    return { id, templateId: 'song-1', createdAt, durationMs: 6_000, take: take.take, pitchSamples: take.pitchSamples };
  };
  const reviewTakes = {};
  const filler = Array.from({ length: olderTakes }, (_, index) => make(`filler-${index}`, nowAt - (20 + index) * 24 * 3_600_000, { passStartAudioMs: 500, first: -90, second: 0 }));
  const recordings = [
    ...filler,
    make('oldest', nowAt - 10 * 24 * 3_600_000, { passStartAudioMs: 500, first: -90, second: 0 }),
    make('then', nowAt - 3 * 24 * 3_600_000, { passStartAudioMs: 400, first: -90, second: 100 }),
    make('now', nowAt - 60_000, { passStartAudioMs: 250, first: 0, second: 100 })
  ];
  return {
    audio: createWav(12, 220, 8_000).toString('base64'),
    templates: [{
      id: 'song-1',
      name: 'A long song name that must be cut to one line on a narrow screen',
      type: 'song',
      source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 120, sizeBytes: 10, decodeStatus: 'ready', blobKey: 'song-1:source' },
      segment: { startSec: A, endSec: A + 5, sourceDurationSec: 120 },
      semitoneShift: -2,
      loopCount: 3,
      restSeconds: 2,
      referencePitches: [{ timeSec: A, midi: 60, origin: 'manual' }],
      sections: [section],
      createdAt: 1,
      updatedAt: 1
    }],
    recordings,
    reviewTakes
  };
}

function seedStore(page, { audio, templates, recordings, video = '', videoIds = [] }) {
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
        // A take named in seed.videoIds holds seed.video, a 960×540 WebM as the app records it, instead of the sound.
        const video = (seed.videoIds ?? []).includes(recording.id);
        const bytes = Uint8Array.from(atob(video ? seed.video : seed.audio), (character) => character.charCodeAt(0));
        transaction.objectStore('recordings').put({
          ...recording,
          mimeType: video ? 'video/webm' : 'audio/wav',
          hasVideo: video,
          width: video ? 960 : null,
          height: video ? 540 : null,
          frameRate: video ? 24 : null,
          audioBitrate: 128_000,
          blob: new Blob([bytes], { type: video ? 'video/webm' : 'audio/wav' }),
          isFinal: true
        });
      }
    });
    request.addEventListener('success', () => request.result.close());
  }, { audio, templates, recordings, video, videoIds });
}

/** A short 960×540 WebM made the way the app records a video take (a canvas stream), as base64. */
function recordedVideo(page) {
  return page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 960;
    canvas.height = 540;
    const context = canvas.getContext('2d');
    const recorder = new MediaRecorder(canvas.captureStream(24), { mimeType: 'video/webm' });
    const chunks = [];
    recorder.addEventListener('dataavailable', (event) => chunks.push(event.data));
    const stopped = new Promise((resolve) => recorder.addEventListener('stop', resolve));
    recorder.start();
    for (let frame = 0; frame < 12; frame += 1) {
      context.fillStyle = `hsl(${frame * 30} 60% 50%)`;
      context.fillRect(0, 0, canvas.width, canvas.height);
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    recorder.stop();
    await stopped;
    const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer());
    let binary = '';
    for (const byte of bytes) {
      binary += String.fromCharCode(byte);
    }
    return btoa(binary);
  });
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

// Redesign 2026-11 §4 "화면 높이 개정", 결과·비교: a full screen result is the height of the screen at every checked
// size. Its header stays at the top and only the box of the result under it scrolls; a redraw keeps where it is.
const FIT_SIZES = [[360, 800], [390, 844], [412, 915], [360, 700], [360, 640], [360, 568], [320, 568]];

/** How the full screen result sits in the screen as it shows now. */
function resultFit(page) {
  return page.evaluate(() => {
    const box = document.querySelector('[data-result-scroll]');
    const header = document.querySelector('.app-shell > .notebook-header').getBoundingClientRect();
    return {
      pageOverflow: document.scrollingElement.scrollHeight - innerHeight,
      boxBottom: box ? box.getBoundingClientRect().bottom : null,
      boxScrolls: box ? box.scrollHeight - box.clientHeight : null,
      headerTop: header.top,
      innerHeight
    };
  });
}

test.describe('the full screen result in the screen (seeded takes)', () => {
  test('keeps the page in the screen at every size, the header at the top and the end of the result reachable in its box', async ({ page }) => {
    test.setTimeout(90_000);
    await seedStore(page, seededLibrary());
    await openFullScreenFromMySongs(page, 'now');
    await entrancesEnded(page);
    const problems = [];
    for (const [width, height] of FIT_SIZES) {
      await page.setViewportSize({ width, height });
      const fit = await resultFit(page);
      if (fit.pageOverflow > 0.5 || fit.boxBottom === null || fit.boxBottom > fit.innerHeight + 0.5) {
        problems.push(`${width}×${height}: ${JSON.stringify(fit)}`);
        continue;
      }
      await page.locator('[data-result-scroll]').evaluate((box) => { box.scrollTop = box.scrollHeight; });
      const after = await resultFit(page);
      const remove = await page.locator('[data-action="request-delete-recording"]').boundingBox();
      if (after.headerTop < 0 || remove === null || remove.y + remove.height > after.boxBottom + 0.5) {
        problems.push(`${width}×${height} at the end: ${JSON.stringify({ ...after, remove })}`);
      }
      await page.locator('[data-result-scroll]').evaluate((box) => { box.scrollTop = 0; });
    }
    expect(problems).toEqual([]);
  });

  for (const [name, languages, video] of [['a sound take in ko', ['ko-KR'], false], ['a sound take in es', ['es-ES'], false], ['a video take in ko', ['ko-KR'], true]]) {
    test(`keeps where the result was scrolled when the delete question opens over it and closes: ${name}`, async ({ page }) => {
      test.setTimeout(60_000);
      await page.setViewportSize({ width: 360, height: 640 });
      await page.addInitScript((value) => {
        Object.defineProperty(navigator, 'languages', { configurable: true, get: () => value });
      }, languages);
      const library = seededLibrary();
      await seedStore(page, video ? { ...library, video: await recordedVideo(page), videoIds: ['now'] } : library);
      await openFullScreenFromMySongs(page, 'now');
      await entrancesEnded(page);
      if (video) {
        await expect(page.locator('video[data-local-media]')).toHaveAttribute('controls', '');
      }
      const box = page.locator('[data-result-scroll]');
      await box.evaluate((element) => { element.scrollTop = element.scrollHeight; });
      const scrolled = await box.evaluate((element) => element.scrollTop);
      expect(scrolled).toBeGreaterThan(0);

      await page.locator('[data-action="request-delete-recording"]').evaluate((button) => button.click());
      await expect(page.locator('[data-action="cancel-delete-recording"]')).toBeVisible();
      expect(await box.evaluate((element) => element.scrollTop)).toBeCloseTo(scrolled, 0);
      await page.locator('[data-action="cancel-delete-recording"]').click();
      await expect(page.locator('[data-action="cancel-delete-recording"]')).toHaveCount(0);
      expect(await box.evaluate((element) => element.scrollTop)).toBeCloseTo(scrolled, 0);
    });
  }

  test('keeps the comparison in the screen at every size, its transport on screen and only its body scrolling', async ({ page }) => {
    test.setTimeout(90_000);
    await seedStore(page, seededLibrary());
    await openFullScreenFromMySongs(page, 'now');
    await page.locator('[data-action="review-compare"]').click();
    await expect(layer(page)).toBeVisible();
    await entrancesEnded(page);
    const problems = [];
    for (const [width, height] of FIT_SIZES) {
      await page.setViewportSize({ width, height });
      const fit = await page.evaluate(() => {
        const shown = document.querySelector('[data-compare-layer]');
        const transport = shown.querySelector('.compare-transport').getBoundingClientRect();
        return { pageOverflow: document.scrollingElement.scrollHeight - innerHeight, layerScrolls: shown.scrollHeight - shown.clientHeight, transportTop: transport.top, transportBottom: transport.bottom, innerHeight };
      });
      if (fit.pageOverflow > 0.5 || fit.layerScrolls > 0.5 || fit.transportTop < 0 || fit.transportBottom > fit.innerHeight + 0.5) {
        problems.push(`${width}×${height}: ${JSON.stringify(fit)}`);
      }
    }
    expect(problems).toEqual([]);
  });
});

test.describe('over the full screen result of a past take (seeded takes)', () => {
  test('rises over the result, covers the whole screen, lists the changes in the order of the spec with their times and closes back to the result', async ({ page }) => {
    const library = seededLibrary();
    await seedStore(page, library);
    await openFullScreenFromMySongs(page, 'now');
    await page.locator('[data-action="review-compare"]').click();

    await expect(layer(page)).toBeVisible();
    // Redesign §9-10: the comparison comes in (its rise stays named on it after it ended), then is measured settled.
    expect(await layer(page).evaluate((element) => ({ entering: element.classList.contains('is-entering'), animation: getComputedStyle(element).animationName }))).toEqual({ entering: true, animation: 'enter-rise' });
    await entrancesEnded(page);
    const box = await layer(page).boundingBox();
    const viewport = page.viewportSize();
    expect(box.y).toBe(0);
    expect(box.height).toBeCloseTo(viewport.height, 0);
    await expect(page.locator('[data-compare-title]')).toHaveText(takeCompareCopy('ko').title);
    await expect(page.locator('[data-compare-subtitle]')).toContainText('Chorus');
    await expect(page.locator('[data-compare-subtitle]')).toContainText('−2키');
    await expect(page.locator('[data-compare-card="now"]')).toContainText('이번');
    await expect(page.locator('[data-compare-card="then"]')).toContainText('그때');
    // The earlier take missed 0:00 and 0:02; this take sang the first right and still misses the second.
    const expected = changeLines(library.reviewTakes.now, library.reviewTakes.then).map((line) => ({
      kind: line.kind,
      mark: line.mark,
      time: formatReviewTime(line.startSec - A),
      note: formatNoteName(line.targetMidi, { locale: 'ko', notation: 'both' })
    }));
    expect(expected.map((line) => line.kind)).toEqual(['spot-fixed', 'spot-still']);
    const shown = await page.locator('[data-compare-change]').evaluateAll((items) => items.map((item) => ({
      kind: item.getAttribute('data-compare-change'),
      mark: item.querySelector('.compare-change-mark').textContent,
      text: item.querySelector('.compare-change-text').textContent
    })));
    const copy = takeCompareCopy('ko');
    expect(shown).toEqual([
      { kind: 'spot-fixed', mark: '✓', text: `${expected[0].time} ${expected[0].note} — ${copy.spotFixed('', '', 'semitone', 'low').split('— ')[1]}` },
      { kind: 'spot-still', mark: '▲', text: `${expected[1].time} ${expected[1].note} — ${copy.spotStill('', '', 'semitone', 'high').split('— ')[1]}` }
    ]);
    expect(shown[0].text).toMatch(/^0:00 .* — 반음쯤 낮았던 곳이 맞았어요$/);
    expect(shown[1].text).toMatch(/^0:02 .* — 아직 반음쯤 높았어요$/);
    // What is under the layer takes no press.
    await expect(page.locator('.app-shell > :not([data-compare-layer])').first()).toHaveAttribute('inert', '');

    await page.locator('[data-action="close-compare"]').click();
    await expect(layer(page)).toHaveCount(0);
    await expect(currentView(page)).toHaveAttribute('data-view', 'take-review');
  });

  test('picks an older take with the "then" card, which changes the card and the lines, and closes the list first on back, the layer on the next', async ({ page }) => {
    const library = seededLibrary();
    await seedStore(page, library);
    await openFullScreenFromMySongs(page, 'now');
    await page.locator('[data-action="review-compare"]').click();
    const thenLine = () => page.locator('[data-compare-card="then"] [data-compare-card-line]').textContent();
    const before = await thenLine();
    expect(before).toContain('#2');

    await page.locator('[data-action="compare-pick-then"]').click();
    await expect(page.locator('[data-compare-picker]')).toBeVisible();
    await expect(page.locator('[data-action="compare-choose"]')).toHaveCount(2);
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('vocaldrill:back')));
    await expect(page.locator('[data-compare-picker]')).toHaveCount(0);
    await expect(layer(page)).toBeVisible();

    await page.locator('[data-action="compare-pick-then"]').click();
    await page.locator('[data-action="compare-choose"][data-take-id="oldest"]').click();
    await expect(page.locator('[data-compare-picker]')).toHaveCount(0);
    await expect(page.locator('[data-compare-card="then"] [data-compare-card-line]')).toContainText('#1');
    expect(await thenLine()).not.toBe(before);
    const oldestLines = changeLines(library.reviewTakes.now, library.reviewTakes.oldest).map((line) => line.kind);
    await expect(page.locator('[data-compare-change]')).toHaveCount(oldestLines.length);

    await page.evaluate(() => window.dispatchEvent(new CustomEvent('vocaldrill:back')));
    await expect(layer(page)).toHaveCount(0);
    await expect(currentView(page)).toHaveAttribute('data-view', 'take-review');
  });

  test('moves the play position with a tap on the graph and starts each take at the position of its own pass, hands over at B and stops at close', async ({ page }) => {
    await seedStore(page, seededLibrary());
    await openFullScreenFromMySongs(page, 'now');
    await page.locator('[data-action="review-compare"]').click();
    const graph = page.locator('[data-compare-graph]');
    const box = await graph.boundingBox();
    const dataset = await graph.evaluate((element) => ({ left: Number(element.dataset.graphLeft), width: Number(element.dataset.graphWidth) }));
    const tapAt = async (fraction) => {
      await page.mouse.click(box.x + ((dataset.left + fraction * dataset.width) / 400) * box.width, box.y + box.height / 2);
    };
    const starts = () => page.evaluate(() => window.__audioStarts);
    const playButton = page.locator('[data-action="compare-toggle-play"]');
    const before = await page.locator('[data-compare-position]').textContent();

    // The take now (pass start 0.25 s), from 2.05 s after A: the audio is at 2.3 s when play() is called.
    await tapAt(0.41);
    await expect(page.locator('[data-compare-position]')).not.toHaveText(before ?? '');
    await expect(page.locator('[data-compare-position]')).toHaveText('위치 0:02');
    await playButton.click();
    await expect.poll(async () => (await starts()).length).toBe(1);
    expect((await starts())[0].at).toBeCloseTo(0.25 + 5 * 0.41, 1);
    await expect(playButton).toHaveAttribute('data-playing', 'true');
    await playButton.click();
    await expect(playButton).toHaveAttribute('data-playing', 'false');

    // The earlier take (pass start 0.4 s) from the same song time. The position moved on while the first take played (by the
    // time the test paused it), so the same place is tapped again to put it back before this take starts.
    await page.locator('[data-action="compare-listen"][data-listen="then"]').click();
    await expect(page.locator('[data-action="compare-listen"][data-listen="then"]')).toHaveAttribute('aria-checked', 'true');
    await tapAt(0.41);
    await expect(page.locator('[data-compare-position]')).toHaveText('위치 0:02');
    await playButton.click();
    await expect.poll(async () => (await starts()).length).toBe(2);
    expect((await starts())[1].at).toBeCloseTo(0.4 + 5 * 0.41, 1);
    await playButton.click();

    // The alternate listening: the take now to B, then the earlier take from its start.
    await page.locator('[data-action="compare-restart"]').click();
    await page.locator('[data-action="compare-listen"][data-listen="alternate"]').click();
    await tapAt(0.97);
    await playButton.click();
    await expect.poll(async () => (await starts()).length, { timeout: 8_000 }).toBe(4);
    expect((await starts())[2].at).toBeCloseTo(0.25 + 5 * 0.97, 1);
    expect((await starts())[3].at).toBeCloseTo(0.4, 1);
    await expect(page.locator('[data-compare-position]')).not.toHaveText('위치 0:05');

    const pausesBefore = await page.evaluate(() => window.__audioPauses);
    await page.locator('[data-action="close-compare"]').click();
    await expect.poll(() => page.evaluate(() => window.__audioPauses)).toBeGreaterThan(pausesBefore);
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
    await openFullScreenFromMySongs(page, 'oldest');
    await expect(page.locator('[data-action="review-compare"]')).toHaveCount(0);
  });

  // The widest realistic card line: the widest date (12/28, Dec 28) and a two-digit ordinal, independent of the day the suite runs.
  for (const [locale, languages] of LOCALES) {
    test(`keeps spare (30 px, 12 px in en and es) on the card line of the widest date and a two-digit ordinal at 320 px in ${locale}`, async ({ page }) => {
      await page.addInitScript((value) => {
        Object.defineProperty(navigator, 'languages', { configurable: true, get: () => value });
      }, languages);
      await seedStore(page, seededLibrary({ nowAt: new Date(2026, 11, 28, 12).getTime(), olderTakes: 9 }));
      await page.setViewportSize({ width: 320, height: 700 });
      await openFullScreenFromMySongs(page, 'now');
      await page.locator('[data-action="review-compare"]').click();
      await expect(layer(page)).toBeVisible();

      const lines = await page.evaluate(() => Array.from(document.querySelectorAll('.compare-card-line')).map((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return { text: element.textContent.trim(), spare: element.clientWidth - range.getBoundingClientRect().width };
      }));
      expect(lines[0].text).toMatch(/28/);
      expect(lines[0].text).toMatch(/12/);
      for (const line of lines) {
        expect(line.spare, `${line.text} (spare ${line.spare})`).toBeGreaterThanOrEqual(['en', 'es'].includes(locale) ? 12 : 30);
      }
    });
  }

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

// Redesign 2026-11 §6 S5 "시안 반영" (redesign-mockups/png/Result.png), read from computed style and layout boxes at
// 390×844: the full screen result of a past take in the light theme, and the sheet over the dark Practice.
const resultLook = (page) => page.evaluate(() => {
  // The sheet names the take in its header, the full screen in [data-review-title]; a part the view has not is null.
  const element = (selector) => document.querySelector(selector);
  const style = (selector) => (element(selector) ? getComputedStyle(element(selector)) : null);
  const box = (selector) => element(selector)?.getBoundingClientRect() ?? null;
  const title = element('[data-review-title]');
  return {
    titleColor: style('[data-review-title]')?.color ?? null,
    titleOneLine: title ? title.getBoundingClientRect().height < Number.parseFloat(getComputedStyle(title).lineHeight) * 1.5 : null,
    headlineSize: style('[data-review-headline]')?.fontSize ?? null,
    figureSize: style('[data-review-figure]')?.fontSize ?? null,
    compare: element('[data-review-compare]') ? { color: style('[data-review-compare]').color, weight: style('[data-review-compare]').fontWeight, trend: element('[data-review-compare]').dataset.reviewTrend } : null,
    graph: { background: style('[data-review-graph]')?.backgroundColor ?? null, border: style('[data-review-graph]')?.borderTopWidth ?? null },
    noteRows: Array.from(document.querySelectorAll('.take-review-note-row'), (row) => Math.round(row.getBoundingClientRect().height)),
    markLeft: box('.take-review-note-row .note-mark') ? Math.round(box('.take-review-note-row .note-mark').left) : null,
    symbolLeft: box('[data-spot-symbol]') ? Math.round(box('[data-spot-symbol]').left) : null,
    pair: Array.from(document.querySelectorAll('.take-review-pair > .button'), (button) => ({ top: Math.round(button.getBoundingClientRect().top), border: getComputedStyle(button).borderTopColor, background: getComputedStyle(button).backgroundColor }))
  };
});

test.describe('the result look (seeded takes)', () => {
  test.use({ colorScheme: 'light' });

  test('sets the count large after its label, the fewer spots in green, the graph on a white card, the long notes as rows and the two actions side by side', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await seedStore(page, seededLibrary());
    await openFullScreenFromMySongs(page, 'now');
    await entrancesEnded(page);
    const look = await resultLook(page);
    expect({ titleColor: look.titleColor, titleOneLine: look.titleOneLine }).toEqual({ titleColor: 'rgb(91, 102, 118)', titleOneLine: true });
    expect({ headlineSize: look.headlineSize, figureSize: look.figureSize }).toEqual({ headlineSize: '17px', figureSize: '40px' });
    await expect(page.locator('[data-review-headline]')).toHaveText('벗어난 곳 2 → 1곳');
    expect(look.compare).toEqual({ color: 'rgb(11, 122, 92)', weight: '700', trend: 'fewer' });
    expect(look.graph).toEqual({ background: 'rgb(255, 255, 255)', border: '1px' });
    expect(look.noteRows.length).toBeGreaterThan(0);
    for (const height of look.noteRows) {
      expect(height).toBeGreaterThanOrEqual(44);
    }
    expect(look.markLeft).not.toBeNull();
    expect(look.markLeft).toBe(look.symbolLeft);
    expect(look.pair).toHaveLength(2);
    expect(look.pair[0].top).toBe(look.pair[1].top);
  });
});

// Redesign 2026-11 §6 S6 "시안 반영" (redesign-mockups/png/Compare.png), read from computed style and layout boxes.
const compareLook = (page) => page.evaluate(() => {
  const element = (selector) => document.querySelector(selector);
  const box = (selector) => element(selector).getBoundingClientRect();
  const graph = getComputedStyle(element('[data-compare-graph]'));
  const change = element('.compare-change-text');
  const check = element('[data-change-mark="✓"] .compare-change-mark');
  return {
    graph: { height: Math.round(box('[data-compare-graph]').height), radius: graph.borderTopLeftRadius, background: graph.backgroundColor, border: graph.borderTopColor },
    cardRadius: getComputedStyle(element('[data-compare-card="now"]')).borderTopLeftRadius,
    change: change ? { size: getComputedStyle(change).fontSize, weight: getComputedStyle(change).fontWeight } : null,
    check: check ? getComputedStyle(check).color : null,
    transportAtFoot: Math.abs(box('.compare-transport').bottom - box('[data-compare-layer]').bottom) < 1,
    changesAboveTransport: element('[data-compare-changes]') ? box('[data-compare-changes]').bottom <= box('.compare-transport').top : null,
    chosen: getComputedStyle(element('.compare-listen-option[aria-checked="true"]')).backgroundColor
  };
});

test.describe('the comparison look (seeded takes)', () => {
  test.use({ colorScheme: 'light' });

  test('sets the taller graph on a white card, the changes in bold over the transport at the foot, and the check in green', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await seedStore(page, seededLibrary());
    await openFullScreenFromMySongs(page, 'now');
    await page.locator('[data-action="review-compare"]').click();
    await expect(layer(page)).toBeVisible();
    await entrancesEnded(page);
    const look = await compareLook(page);
    expect(look.graph.height).toBeGreaterThanOrEqual(230);
    expect({ radius: look.graph.radius, background: look.graph.background, border: look.graph.border }).toEqual({ radius: '16px', background: 'rgb(255, 255, 255)', border: 'rgb(227, 224, 216)' });
    expect(look.cardRadius).toBe('16px');
    expect(look.change).toEqual({ size: '15px', weight: '700' });
    expect(look.check).toBe('rgb(11, 122, 92)');
    expect(look.transportAtFoot).toBe(true);
    expect(look.changesAboveTransport).toBe(true);
  });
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
    // Redesign §6 "R3-1 개정: 녹음 모드": each pass played with the mode on is a take, saved when the pass ends; the
    // student's pause after it shows its sheet.
    for (let take = 0; take < 2; take += 1) {
      if (take === 0) {
        await recordButton(page).click();
        await page.locator('[data-action="confirm-start-recording"]').click();
        await expect(recordButton(page)).toHaveAttribute('data-recording-state', 'on');
        await playButton(page).click();
      } else {
        await page.locator('[data-action="review-sing-again"]').click();
      }
      await expect(recordButton(page)).toHaveAttribute('data-recording-state', 'take-recording', { timeout: 15_000 });
      await expect(recordButton(page)).toHaveAttribute('data-recording-state', 'on', { timeout: 30_000 });
      await playButton(page).click();
      await expect(sheet(page)).toBeVisible({ timeout: 30_000 });
    }
  }

  test('sets the result sheet over Practice dark: the count large, the graph on the page colour, the two actions outlined side by side', async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 390, height: 844 });
    await songWithTwoTakes(page);
    await entrancesEnded(page);
    const look = await resultLook(page);
    expect(look.figureSize).toBe('40px');
    const pageColour = await page.evaluate(() => getComputedStyle(document.querySelector('.app-shell')).backgroundColor);
    expect(look.graph.background).toBe(pageColour);
    expect(look.pair).toHaveLength(2);
    expect(look.pair[0].top).toBe(look.pair[1].top);
    for (const button of look.pair) {
      expect(button.border).not.toBe('rgba(0, 0, 0, 0)');
      expect(button.background).toBe(pageColour);
    }
  });

  test('sets the comparison over Practice dark: the graph unframed on its card, the chosen listening part lit, the transport at the foot', async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 390, height: 844 });
    await songWithTwoTakes(page);
    await page.locator('[data-action="review-compare"]').click();
    await expect(layer(page)).toBeVisible();
    await entrancesEnded(page);
    const look = await compareLook(page);
    expect(look.graph.height).toBeGreaterThanOrEqual(230);
    expect(look.graph.border).toBe('rgba(0, 0, 0, 0)');
    expect(look.graph.background).toBe('rgb(24, 32, 43)');
    expect(look.chosen).toBe('rgb(47, 58, 75)');
    expect(look.transportAtFoot).toBe(true);
  });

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

test.describe('the layer above a YouTube player', () => {
  // The full flow (two YouTube takes, S5, the comparison) needs a recorded take against a fake clock; the player's
  // covering is checked here on the page's own stacking: the layer's CSS above the real host of the real player, and
  // the manual device checklist covers the flow. The unit test keeps the host, its iframe and its single mount.
  test('covers the player: the layer, not the video, takes the press at the middle of the player', async ({ page }) => {
    const fakeApi = readFileSync(new URL('./fake-youtube-iframe-api.js', import.meta.url), 'utf8');
    await page.addInitScript((fake) => {
      window.__fakeYouTube = fake;
    }, { durationSec: 30 });
    await page.route((url) => url.hostname !== '127.0.0.1', (route) => route.abort());
    await page.route('https://www.youtube.com/iframe_api', (route) => route.fulfill({ contentType: 'text/javascript', body: fakeApi }));
    await page.route('https://www.youtube.com/embed/**', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body style="margin:0;background:#202020"></body></html>' }));
    await seedStore(page, {
      audio: '',
      templates: [{
        id: 'yt-1',
        name: 'Seeded Song',
        type: 'song',
        source: { kind: 'youtube', videoId: 'dQw4w9WgXcQ', title: 'Seeded Song', durationSec: 30, blobKey: null },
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
      }],
      recordings: []
    });
    await page.goto('/');
    await page.locator('[data-action="open-template"][data-template-id="yt-1"]').click();
    await expect(page.locator('[data-youtube-player-host] iframe')).toHaveCount(1);
    // Redesign §9-10: a page with the player does not fade in (a fading page would put this layer under the player).
    // Looked up and read in one go: Practice redraws while the video loads, so a handle taken earlier can be detached.
    expect(await page.evaluate(() => {
      const shell = document.querySelector('.app-shell');
      const had = shell.classList.contains('view-entering');
      shell.classList.add('view-entering');
      const content = shell.firstElementChild;
      const withPlayer = getComputedStyle(content).animationName;
      shell.removeAttribute('data-youtube-player');
      const withoutPlayer = getComputedStyle(content).animationName;
      shell.setAttribute('data-youtube-player', '');
      shell.classList.toggle('view-entering', had);
      return { withPlayer, withoutPlayer };
    })).toEqual({ withPlayer: 'none', withoutPlayer: 'enter-fade' });
    const host = page.locator('[data-youtube-player-host]');
    const box = await host.boundingBox();
    const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const topAt = () => page.evaluate(({ x, y }) => {
      const element = document.elementFromPoint(x, y);
      return element?.closest('[data-compare-layer]') ? 'layer' : element?.closest('[data-youtube-player-host]') ? 'player' : (element?.tagName ?? 'none');
    }, centre);
    expect(await topAt()).toBe('player');

    await page.evaluate(() => {
      const layerElement = document.createElement('div');
      layerElement.className = 'compare-layer';
      layerElement.setAttribute('data-compare-layer', '');
      document.querySelector('.app-shell').append(layerElement);
    });

    expect(await topAt()).toBe('layer');
    await page.evaluate(() => document.querySelector('[data-compare-layer]')?.remove());
    expect(await topAt()).toBe('player');
    await expect(page.locator('[data-youtube-player-host] iframe')).toHaveCount(1);
  });
});

// Redesign 2026-11 §5-1 하단 여백 개정 (owner feedback 17): the transport of the comparison keeps its buttons 12 px above
// a bottom system bar.
test('keeps the transport of the comparison 12 px above a bottom system bar', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await seedStore(page, seededLibrary());
  await openFullScreenFromMySongs(page, 'now');
  await page.locator('[data-action="review-compare"]').click();
  await expect(layer(page)).toBeVisible();
  await entrancesEnded(page);
  expect(await bottomGapProblems(page, '.compare-transport', 24)).toEqual([]);
});
