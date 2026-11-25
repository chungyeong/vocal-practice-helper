import { test, expect } from '@playwright/test';
import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { practiceRuntimeMessage } from '../../src/i18n/catalog.ts';

// Redesign 2026-11 §6 "R3-1 구현 기준" and "R3-1 개정: 녹음 모드" in the production build with the fake microphone: the
// record button of a song turns the record mode on; every repeat played with it on is saved as a take (section, key,
// tempo, source, reference, source times); turned on in the middle of a pass it plays that pass again from A; a take
// that cannot reach the end of its pass is deleted; there is no whole-song switch; free sing keeps its toggle;
// deleting a song deletes its recordings; a version 2 store opens as version 3 with its recording.

const FAKE_API = readFileSync(new URL('./fake-youtube-iframe-api.js', import.meta.url), 'utf8');
const VIDEO = 'dQw4w9WgXcQ';
const ON_IDLE = practiceRuntimeMessage('ko', 'record-on-idle');
const RECORDING = practiceRuntimeMessage('ko', 'take-recording');
const NOT_SAVED = practiceRuntimeMessage('ko', 'take-not-saved');

/**
 * The store as the app creates it (version 3), the settings record put in the same upgrade, before the app opens it;
 * a later load finds the store and changes nothing.
 */
function seedStore(page, { settings = {}, templates = [] } = {}) {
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
      for (const template of seed.templates) {
        request.transaction.objectStore('templates').put(template);
      }
    });
    request.addEventListener('success', () => request.result.close());
  }, { settings, templates });
}

test.beforeEach(async ({ page, context }, testInfo) => {
  const baseURL = testInfo.project.use.baseURL;
  if (typeof baseURL !== 'string') {
    throw new Error('The take acceptance tests require a configured Playwright baseURL.');
  }
  await context.grantPermissions(['microphone'], { origin: new URL(baseURL).origin });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => ['ko-KR'] });
  });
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

/** The recordings the app stored, with the take of each and the source time of each pitch sample, and the leftovers. */
function stored(page) {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('vocal-practice-helper');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      const transaction = database.transaction(['recordings', 'activeRecordings', 'recordingChunks'], 'readonly');
      const all = (name) => new Promise((done, fail) => {
        const read = transaction.objectStore(name).getAll();
        read.onsuccess = () => done(read.result);
        read.onerror = () => fail(read.error);
      });
      Promise.all([all('recordings'), all('activeRecordings'), all('recordingChunks')]).then(([recordings, drafts, chunks]) => {
        database.close();
        resolve({
          recordings: recordings.map((recording) => ({
            id: recording.id,
            templateId: recording.templateId,
            take: recording.take ?? null,
            sourceTimes: (recording.pitchSamples ?? []).map((sample) => sample.sourceTimeSec ?? null)
          })),
          drafts: drafts.length,
          chunks: chunks.length
        });
      }, reject);
    };
  }));
}

/** Presses the record button of an idle recorder: the preflight asks once, then the button changes. */
async function pressRecord(page) {
  await recordButton(page).click();
  await page.locator('[data-action="confirm-start-recording"]').click();
}

async function openSheetAdvanced(page) {
  await page.locator('[data-action="open-practice-settings"]').click();
  await expect(page.locator('[data-sheet-layer="practice-settings"]')).toBeVisible();
}

async function closeSheet(page) {
  await page.locator('[data-sheet-layer]:not([hidden]) .sheet-close').click();
  await expect(page.locator('[data-sheet-layer]:not([hidden])')).toHaveCount(0);
}

/** Waits until the app has stored the given number of takes. */
async function takesStored(page, count, timeout = 20_000) {
  await expect.poll(async () => (await stored(page)).recordings.length, { timeout }).toBe(count);
}

test.describe('the take of one repeat of a file song', () => {
  test.beforeEach(async ({ page }) => {
    await seedStore(page);
    await page.goto('/');
  });

  test('turns the mode on, records the repeat that plays and saves it with how it was sung', async ({ page }) => {
    test.setTimeout(60_000);
    await addSong(page, tone(3));
    await waitForReference(page);

    await pressRecord(page);
    await expect(recordButton(page)).toHaveAttribute('data-recording-state', 'on');
    await expect(recordButton(page)).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.practice-message')).toHaveText(ON_IDLE);
    expect((await stored(page)).recordings).toEqual([]);

    await playButton(page).click();
    await expect(recordButton(page)).toHaveAttribute('data-recording-state', 'take-recording', { timeout: 10_000 });
    await expect(page.locator('.practice-message')).toHaveText(RECORDING);
    await expect(page.locator('.practice-message')).toHaveAttribute('data-recording-line', '');
    await takesStored(page, 1);
    // The take is saved without a sheet; the sheet waits for the student to stop.
    await expect(page.locator('[data-sheet-layer="take-review"]:not([hidden])')).toHaveCount(0);
    await playButton(page).click();
    await expect(page.locator('[data-sheet-layer="take-review"]:not([hidden])')).toBeVisible({ timeout: 10_000 });
    // The mode stays on with the next take's recording prepared in the rest; turning it off leaves no draft or piece.
    await page.locator('[data-sheet="take-review"] [data-action="close-sheet"]').click();
    await recordButton(page).click();
    await expect(recordButton(page)).toHaveAttribute('data-recording-state', 'idle');
    await expect.poll(async () => {
      const { drafts, chunks } = await stored(page);
      return { drafts, chunks };
    }).toEqual({ drafts: 0, chunks: 0 });

    const { recordings } = await stored(page);
    expect(recordings).toHaveLength(1);
    expect(recordings[0].take).toMatchObject({ mode: 'section', semitones: 0, tempoRate: 1, source: 'file', section: { startSec: 0 } });
    expect(recordings[0].take.section.endSec).toBeGreaterThan(2.5);
    expect(recordings[0].take.reference.length).toBeGreaterThanOrEqual(1);
    // The recorder runs before the pass sounds, so the pass starts at 0 ms or later (never before the recording).
    expect(recordings[0].take.passStartAudioMs).toBeGreaterThanOrEqual(0);
    // The song's own time only grows through the take, and every frame before the pass reached its first sound has none.
    const { sourceTimes } = recordings[0];
    const firstSound = sourceTimes.findIndex((time) => Number.isFinite(time));
    expect(firstSound).toBeGreaterThanOrEqual(0);
    expect(sourceTimes.slice(0, firstSound).every((time) => time === null)).toBe(true);
    const heard = sourceTimes.slice(firstSound).filter((time) => Number.isFinite(time));
    expect(heard.length).toBeGreaterThan(1);
    for (let index = 1; index < heard.length; index += 1) {
      expect(heard[index]).toBeGreaterThanOrEqual(heard[index - 1]);
    }
    expect(heard[0]).toBeLessThan(1);
  });

  test('plays the pass again from A and records it when the mode is turned on in the middle of a pass', async ({ page }) => {
    test.setTimeout(60_000);
    await addSong(page, tone(4));
    await playButton(page).click();
    await expect(playButton(page)).toHaveAttribute('data-playback-state', 'playing');
    await page.waitForTimeout(1_500);

    await pressRecord(page);

    await expect(recordButton(page)).toHaveAttribute('data-recording-state', 'take-recording', { timeout: 10_000 });
    await expect(page.locator('.practice-stage')).toContainText('1/3');
    await takesStored(page, 1);
    await playButton(page).click();

    const { recordings } = await stored(page);
    expect(recordings[0].take.mode).toBe('section');
    // The take starts from A again (the song is 4 s long; the press came 1.5 s into the pass).
    const first = recordings[0].sourceTimes.find((time) => Number.isFinite(time));
    expect(first).toBeLessThan(1);
  });

  test('turns the mode off without saving anything when the button is pressed again', async ({ page }) => {
    await addSong(page, tone(3));

    await pressRecord(page);
    await expect(recordButton(page)).toHaveAttribute('data-recording-state', 'on');
    await recordButton(page).click();
    await expect(recordButton(page)).toHaveAttribute('data-recording-state', 'idle');
    await expect(recordButton(page)).toHaveAttribute('aria-pressed', 'false');
    await playButton(page).click();
    await expect(playButton(page)).toHaveAttribute('data-playback-state', 'playing');
    await page.waitForTimeout(1_500);

    await expect(recordButton(page)).toHaveAttribute('data-recording-state', 'idle');
    await expect(page.locator('[data-practice-screen]')).not.toContainText(ON_IDLE);
    expect(await stored(page)).toEqual({ recordings: [], drafts: 0, chunks: 0 });
  });

  test('deletes the take and says so when the practice is paused during it, and Play records the pass again', async ({ page }) => {
    test.setTimeout(60_000);
    await addSong(page, tone(8));
    await pressRecord(page);
    // The recording is prepared first (microphone, draft): the mode is on once it is ready.
    await expect(recordButton(page)).toHaveAttribute('data-recording-state', 'on');
    await playButton(page).click();
    await expect(recordButton(page)).toHaveAttribute('data-recording-state', 'take-recording', { timeout: 10_000 });
    await page.waitForTimeout(500);

    await playButton(page).click();

    await expect(recordButton(page)).toHaveAttribute('data-recording-state', 'on');
    await expect(page.locator('.practice-message')).toHaveText(NOT_SAVED);
    await expect.poll(() => stored(page)).toEqual({ recordings: [], drafts: 0, chunks: 0 });
    // No take was saved, so no sheet; Play records the cut-off pass again from A.
    await expect(page.locator('[data-sheet-layer="take-review"]:not([hidden])')).toHaveCount(0);
    await playButton(page).click();
    await expect(recordButton(page)).toHaveAttribute('data-recording-state', 'take-recording', { timeout: 10_000 });
    await expect(page.locator('.practice-stage')).toContainText('1/3');
  });

  test('deletes the take without a notice when the student ends the practice during it', async ({ page }) => {
    test.setTimeout(60_000);
    await addSong(page, tone(8));
    await pressRecord(page);
    // The recording is prepared first (microphone, draft): the mode is on once it is ready.
    await expect(recordButton(page)).toHaveAttribute('data-recording-state', 'on');
    await playButton(page).click();
    await expect(recordButton(page)).toHaveAttribute('data-recording-state', 'take-recording', { timeout: 10_000 });
    // Records whether the notice was on the screen at any moment, not only whether it is there when looked at.
    await page.evaluate((text) => {
      window.__noticeSeen = false;
      new MutationObserver((mutations) => {
        for (const mutation of mutations) {
          const added = [...mutation.addedNodes].some((node) => node.textContent?.includes(text));
          if (added || (mutation.type === 'characterData' && mutation.target.textContent?.includes(text))) {
            window.__noticeSeen = true;
          }
        }
      }).observe(document.body, { childList: true, subtree: true, characterData: true });
    }, NOT_SAVED);

    await page.getByRole('button', { name: '연습 끝내기' }).click();

    await expect(currentView(page)).toHaveAttribute('data-view', 'home');
    await expect(page.locator('[data-view="home"]')).not.toContainText(NOT_SAVED);
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => window.__noticeSeen)).toBe(false);
    await expect.poll(() => stored(page)).toEqual({ recordings: [], drafts: 0, chunks: 0 });
  });
});

test.describe('no whole-song switch, and the recordings without a song', () => {
  test('has no whole-song switch in S4a, and the mode is off again when Practice is opened again', async ({ page }) => {
    test.setTimeout(60_000);
    await seedStore(page);
    await page.goto('/');
    await addSong(page, tone(8));
    await openSheetAdvanced(page);
    await expect(page.locator('[data-action="toggle-whole-song-recording"]')).toHaveCount(0);
    await closeSheet(page);

    await pressRecord(page);
    await expect(recordButton(page)).toHaveAttribute('data-recording-state', 'on');
    await page.getByRole('button', { name: '연습 끝내기' }).click();
    await expect(currentView(page)).toHaveAttribute('data-view', 'home');
    await page.locator('[data-tab-bar] [data-action="open-my-songs"]').click();
    await page.locator('[data-action="toggle-song-row"]').click();
    await page.locator('[data-action="open-whole-song"]').click();
    await expect(page.locator('[data-practice-screen]')).toBeVisible();

    await expect(recordButton(page)).toHaveAttribute('data-recording-state', 'idle');
    await expect(recordButton(page)).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(() => stored(page)).toEqual({ recordings: [], drafts: 0, chunks: 0 });
  });

  test('keeps the toggle of free sing and saves its recording as a free take', async ({ page }) => {
    await seedStore(page);
    await page.goto('/');
    await page.locator('[data-action="start-free-sing"]').click();
    await expect(page.locator('[data-practice-screen]')).toBeVisible();
    await expect(page.locator('[data-microphone-gate]')).toHaveCount(0, { timeout: 15_000 });
    await expect(recordButton(page)).toBeEnabled();

    await pressRecord(page);
    await expect(recordButton(page)).toHaveAttribute('data-recording-state', 'recording');
    await page.waitForTimeout(800);
    await recordButton(page).click();
    await expect(currentView(page)).toHaveAttribute('data-view', 'result-audio', { timeout: 10_000 });

    const { recordings } = await stored(page);
    expect(recordings).toHaveLength(1);
    expect(recordings[0]).toMatchObject({ templateId: null, take: { mode: 'free', section: null, source: null, reference: [], passStartAudioMs: null } });
  });

  test('deletes the recordings of a deleted song and keeps the recording of free sing', async ({ page }) => {
    test.setTimeout(60_000);
    await seedStore(page);
    await page.goto('/');
    await addSong(page, tone(3));
    await pressRecord(page);
    await expect(recordButton(page)).toHaveAttribute('data-recording-state', 'on');
    await playButton(page).click();
    await takesStored(page, 1);
    await playButton(page).click();
    await expect(page.locator('[data-sheet-layer="take-review"]:not([hidden])')).toBeVisible({ timeout: 10_000 });
    await page.locator('[data-sheet="take-review"] [data-action="close-sheet"]').click();
    await page.getByRole('button', { name: '연습 끝내기' }).click();
    await expect(currentView(page)).toHaveAttribute('data-view', 'home');

    await page.locator('[data-action="start-free-sing"]').click();
    await expect(page.locator('[data-microphone-gate]')).toHaveCount(0, { timeout: 15_000 });
    await expect(recordButton(page)).toBeEnabled();
    await pressRecord(page);
    await expect(recordButton(page)).toHaveAttribute('data-recording-state', 'recording');
    await page.waitForTimeout(800);
    await recordButton(page).click();
    await expect(currentView(page)).toHaveAttribute('data-view', 'result-audio', { timeout: 10_000 });
    expect((await stored(page)).recordings).toHaveLength(2);

    await page.locator('.notebook-header').getByRole('button', { name: '홈', exact: true }).click();
    await page.locator('[data-tab-bar] [data-action="open-my-songs"]').click();
    await page.locator('[data-action="toggle-song-row"]').click();
    await page.locator('[data-action="request-delete-template"]').click();
    await expect(page.getByRole('alertdialog')).toContainText('이 곡의 녹음·녹화도 함께 삭제됩니다');
    await page.locator('[data-action="confirm-delete-template"]').click();
    await expect(page.locator('[data-song-row]')).toHaveCount(0);

    const { recordings, drafts, chunks } = await stored(page);
    expect(recordings).toHaveLength(1);
    expect(recordings[0]).toMatchObject({ templateId: null, take: { mode: 'free' } });
    expect(drafts).toBe(0);
    expect(chunks).toBe(0);
  });
});

test('opens a version 2 store as version 3 with its recording and the song index', async ({ page }) => {
  await page.addInitScript(() => {
    // Only the first load of the tab seeds the old store: a reload finds the store the app upgraded.
    if (location.protocol === 'about:' || sessionStorage.getItem('seeded-v2')) {
      return;
    }
    sessionStorage.setItem('seeded-v2', '1');
    const request = indexedDB.open('vocal-practice-helper', 2);
    request.addEventListener('upgradeneeded', () => {
      const database = request.result;
      for (const [name, keyPath] of [['templates', 'id'], ['blobs', 'key'], ['recordings', 'id'], ['activeRecordings', 'id'], ['appSettings', 'id']]) {
        database.createObjectStore(name, { keyPath });
      }
      database.createObjectStore('recordingChunks', { keyPath: 'id' }).createIndex('byRecordingId', 'recordingId');
      request.transaction.objectStore('appSettings').put({ id: 'app-settings', onboardingCompleted: true });
      request.transaction.objectStore('recordings').put({
        id: 'old-take',
        templateId: null,
        mimeType: 'audio/webm',
        hasVideo: false,
        width: null,
        height: null,
        frameRate: null,
        audioBitrate: 128_000,
        durationMs: 1_500,
        createdAt: 1_000,
        blob: new Blob(['old take'], { type: 'audio/webm' }),
        isFinal: true,
        pitchSamples: [{ timestampMs: 10, frequencyHz: 220, note: 'A3', cents: 0, confidence: 0.9, voiced: true }]
      });
    });
    request.addEventListener('success', () => request.result.close());
  });
  await page.goto('/');
  await expect(page.locator('[data-view="home"]')).toBeVisible();

  const upgraded = await page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('vocal-practice-helper');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      const store = database.transaction('recordings', 'readonly').objectStore('recordings');
      const read = store.getAll();
      read.onsuccess = () => {
        const summary = { version: database.version, indexes: [...store.indexNames], ids: read.result.map((recording) => recording.id) };
        database.close();
        resolve(summary);
      };
      read.onerror = () => reject(read.error);
    };
  }));
  expect(upgraded).toEqual({ version: 3, indexes: ['byTemplateId'], ids: ['old-take'] });

  await page.locator('[data-action="open-settings"]').click();
  const row = page.locator('[data-saved-recordings] [data-saved-recording-id]');
  await expect(row).toHaveCount(1);
  await row.getByRole('button', { name: '열기', exact: true }).click();
  await expect(currentView(page)).toHaveAttribute('data-view', 'result-audio');
});

test('records one repeat of a YouTube song as a take of the YouTube player', async ({ page }) => {
  test.setTimeout(60_000);
  await page.addInitScript(() => {
    window.__fakeYouTube = { durationSec: 4 };
  });
  await page.route((url) => url.hostname !== '127.0.0.1', (route) => route.abort());
  await page.route('https://www.youtube.com/iframe_api', (route) => route.fulfill({ contentType: 'text/javascript', body: FAKE_API }));
  await page.route('https://www.youtube.com/embed/**', (route) => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><html><body style="margin:0;background:#202020"></body></html>'
  }));
  await seedStore(page, {
    templates: [{
      id: 'yt1',
      name: 'Seeded Song',
      type: 'song',
      source: { kind: 'youtube', videoId: VIDEO, title: 'Seeded Song', durationSec: 4, blobKey: null },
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
    }]
  });
  await page.goto('/');
  await page.locator('[data-action="open-template"][data-template-id="yt1"]').click();
  await expect(page.locator('[data-youtube-player-host] iframe')).toHaveCount(1);
  await expect(page.locator('[data-microphone-gate]')).toHaveCount(0, { timeout: 15_000 });
  await expect(playButton(page)).toBeEnabled();

  await pressRecord(page);
  await expect(recordButton(page)).toHaveAttribute('data-recording-state', 'on');
  await playButton(page).click();
  await expect(recordButton(page)).toHaveAttribute('data-recording-state', 'take-recording', { timeout: 10_000 });
  await takesStored(page, 1);
  await playButton(page).click();
  await expect(page.locator('[data-sheet-layer="take-review"]:not([hidden])')).toBeVisible({ timeout: 10_000 });

  const { recordings } = await stored(page);
  expect(recordings).toHaveLength(1);
  expect(recordings[0]).toMatchObject({ templateId: 'yt1', take: { mode: 'section', semitones: 0, tempoRate: 1, source: 'youtube', section: { startSec: 0, endSec: 4 } } });
});
