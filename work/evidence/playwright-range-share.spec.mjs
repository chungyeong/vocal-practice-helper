import { test, expect } from '@playwright/test';
import { Buffer } from 'node:buffer';
import { shareCopy } from '../../src/i18n/catalog.ts';
import { rangeCardKeyRect, rangeCardLayout } from '../../src/share/range-card.ts';
import { PLAY_STORE_URL } from '../../src/share/share-port.ts';
import { SONG_PEAKS } from '../../src/share/song-peaks.ts';
import { bottomGapProblems } from './bottom-inset.mjs';

// Redesign 2026-11 "공유 개정" (공통 S1, 음역 카드) in the production build: the share button of the range test result S10
// with a fake microphone whose pitch the test sets. The card the app makes is read from the File the page hands to
// navigator.share (a PNG of 1080×1920 with its keys in the right colours), the download path where files cannot be
// shared, and the longest result at 320 px in six languages.

const SONG_ID = 'song-1';
const LOCALES = [['ko', 'ko-KR'], ['en', 'en-US'], ['ja', 'ja-JP'], ['zh-CN', 'zh-CN'], ['zh-TW', 'zh-TW'], ['es', 'es-ES']];
// The tones of the fake microphone: G3, G4 and A4 are the notes the student sings.
const G3 = 196;
const G4 = 392;
const A4 = 440;
// The colours of the card (src/share/range-card.ts): the white of a comfortable key and of the tick under the reached song's top
// note, and the amber of the note sung with effort.
const LIT = [255, 255, 255, 255];
const AMBER = [255, 200, 87, 255];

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

/** The microphone: an oscillator behind getUserMedia, set with window.__tone(hz) and silenced with __tone(0). */
function fakeMicrophone(page) {
  return page.addInitScript(() => {
    const context = new AudioContext();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    gain.gain.value = 0.4;
    oscillator.frequency.value = 196;
    oscillator.connect(gain);
    oscillator.start();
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
      await context.resume();
      // Every call gets its own stream: the app stops the tracks of the stream it was given when it ends.
      const destination = context.createMediaStreamDestination();
      gain.connect(destination);
      return destination.stream;
    };
  });
}

/**
 * The share of the page: window.__canShare tells whether files can be shared, window.__shareError makes the share throw,
 * and what the app hands to navigator.share is kept in window.__shared. window.__holdFonts() keeps document.fonts.ready
 * pending (so the card is still being made) until window.__releaseFonts().
 */
function fakeShare(page, { canShare = true } = {}) {
  return page.addInitScript((allowed) => {
    window.__canShare = allowed;
    window.__shareError = false;
    window.__shared = [];
    Object.defineProperty(navigator, 'canShare', {
      configurable: true,
      value: (data) => window.__canShare === true && Array.isArray(data?.files) && data.files.length > 0
    });
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: async (data) => {
        if (window.__shareError) {
          throw new DOMException('The share failed.', 'DataError');
        }
        window.__shared.push({ file: data.files[0], text: data.text, title: data.title });
      }
    });
    const original = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(document.fonts), 'ready').get;
    window.__fontsGate = null;
    Object.defineProperty(document.fonts, 'ready', {
      configurable: true,
      get() {
        return window.__fontsGate ?? original.call(this);
      }
    });
    window.__holdFonts = () => {
      window.__fontsGate = new Promise((resolve) => {
        window.__releaseFonts = () => {
          window.__fontsGate = null;
          resolve();
        };
      });
    };
  }, canShare);
}

/**
 * The Android bridge of the page: window.Capacitor with nativePromise and isPluginAvailable, as the app finds it. Every call
 * is kept in window.__native; the Filesystem writeFile waits until window.__releaseWrite() when `holdWrite` is set.
 */
function fakeAndroidBridge(page, { holdWrite = false } = {}) {
  return page.addInitScript((hold) => {
    window.__native = [];
    window.__releaseWrite = () => undefined;
    window.Capacitor = {
      isPluginAvailable: (name) => name === 'Filesystem' || name === 'Share',
      nativePromise: async (plugin, method, options) => {
        window.__native.push({ call: `${plugin}.${method}`, options });
        if (plugin === 'Filesystem' && method === 'rmdir') {
          throw new Error("'rmdir' failed because file at 'share' does not exist.");
        }
        if (plugin === 'Filesystem' && method === 'writeFile') {
          if (hold) {
            await new Promise((resolve) => {
              window.__releaseWrite = resolve;
            });
          }
          return { uri: `file:///cache/${options.path}` };
        }
        return undefined;
      }
    };
  }, holdWrite);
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

function song() {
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
    lastPracticedAt: 10
  };
}

const rangeTest = (page) => page.locator('[data-range-test]');
const cell = (page, midi) => page.locator(`[data-range-cell="${midi}"]`);
const shareButton = (page) => page.locator('[data-action="range-share"]');
const statusLine = (page) => page.locator('[data-range-share-status]');

async function listening(page) {
  await expect(rangeTest(page)).toHaveAttribute('data-range-phase', 'listening', { timeout: 15_000 });
}

/** Sings one note until the ladder shows it as comfortable (held for 1.0 s). */
async function singComfortable(page, hz, midi) {
  await page.evaluate((value) => window.__tone(value), hz);
  await expect(cell(page, midi)).toHaveAttribute('data-mark', 'comfortable', { timeout: 10_000 });
}

/** Stage 1 on G3 and stage 2 on G4, with A4 sung after it when `strain` is set, then the result. */
async function measure(page, { strain = false, beforeSave } = {}) {
  await listening(page);
  await singComfortable(page, G3, 55);
  await page.locator('[data-action="range-done"]').click();
  await singComfortable(page, G4, 67);
  if (strain) {
    await page.evaluate((value) => window.__toneFor(value, 0.75), A4);
    await expect(page.locator('[data-range-strain]')).toBeVisible({ timeout: 10_000 });
  }
  await beforeSave?.();
  await page.locator('[data-action="range-done"]').click();
  await expect(rangeTest(page)).toHaveAttribute('data-range-phase', 'result');
}

async function openFromSettings(page, tag, options) {
  await useLanguage(page, tag);
  await seedStore(page, { settings: {} });
  await page.goto('/');
  await page.locator('[data-action="open-settings"]').click();
  await page.locator('[data-action="open-range-test"]').click();
  await measure(page, options);
}

test.beforeEach(async ({ page, context }, testInfo) => {
  const baseURL = testInfo.project.use.baseURL;
  if (typeof baseURL !== 'string') {
    throw new Error('The range share acceptance tests require a configured Playwright baseURL.');
  }
  await context.grantPermissions(['microphone'], { origin: new URL(baseURL).origin });
  await useLanguage(page, 'ko-KR');
  await fakeMicrophone(page);
});

/** What the page was handed by navigator.share: the file's bytes in the PNG header, its size as an image, and the pixels asked for. */
function readSharedCard(page, points) {
  return page.evaluate(async (at) => {
    const shared = window.__shared[0];
    const bytes = new Uint8Array(await shared.file.arrayBuffer());
    const bitmap = await createImageBitmap(shared.file);
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d');
    context.drawImage(bitmap, 0, 0);
    return {
      name: shared.file.name,
      type: shared.file.type,
      text: shared.text,
      title: shared.title,
      count: window.__shared.length,
      header: Array.from(bytes.slice(0, 24)),
      imageWidth: bitmap.width,
      imageHeight: bitmap.height,
      pixels: at.map(([x, y]) => Array.from(context.getImageData(Math.round(x), Math.round(y), 1, 1).data))
    };
  }, points);
}

function localDay() {
  const now = new Date();
  return `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
}

// The range found by the two stages above, as the card draws it: G3 to G4 comfortable, A4 with effort. The songs of the Korean card
// rotate with the time of the measurement, so the test reads that time from the saved result before it builds the layout.
const MEASURED = { comfortLow: 55, comfortHigh: 67 };

/** The measuredAt of the newest range test saved in the page's IndexedDB (the result is saved when it opens). */
async function storedMeasuredAt(page) {
  await expect.poll(() => readMeasuredAt(page), { timeout: 15_000 }).not.toBeNull();
  return readMeasuredAt(page);
}

function readMeasuredAt(page) {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const opening = indexedDB.open('vocal-practice-helper');
    opening.addEventListener('error', () => reject(opening.error));
    opening.addEventListener('success', () => {
      const database = opening.result;
      const reading = database.transaction('appSettings').objectStore('appSettings').get('app-settings');
      reading.addEventListener('success', () => {
        database.close();
        resolve(reading.result?.rangeTests?.[0]?.measuredAt ?? null);
      });
      reading.addEventListener('error', () => reject(reading.error));
    });
  }));
}

/** The middle of a key's lower part, below the black keys; a black key is read in its middle. */
function keyPoint(layout, midi) {
  const rect = rangeCardKeyRect(layout, midi);
  const black = [1, 3, 6, 8, 10].includes((midi - layout.stripLow) % 12);
  return [rect.x + rect.width / 2, black ? rect.y + rect.height / 2 : rect.y + rect.height - 40];
}

/** The middle of the tick the card puts under the key of the reached song's top note. */
function tickPoint(layout) {
  return [layout.tick.x, layout.tick.y + layout.tick.height - 4];
}

test.describe('the card the app shares', () => {
  test('is a 1080×1920 PNG with the comfortable keys white, the note sung with effort amber, the song reached by the note with effort ticked and the link in the text once', async ({ page }) => {
    test.setTimeout(60_000);
    await fakeShare(page);
    await page.setViewportSize({ width: 360, height: 800 });
    await openFromSettings(page, 'ko-KR', { strain: true });
    const layout = rangeCardLayout({ test: { ...MEASURED, measuredAt: await storedMeasuredAt(page), strainHigh: 69 }, locale: 'ko', notation: 'both' });
    expect(layout.stripLow).toBe(48);
    expect(layout.stripHigh).toBe(72);

    await expect(shareButton(page)).toHaveText(shareCopy('ko').shareAction);
    await shareButton(page).click();
    await expect.poll(() => page.evaluate(() => window.__shared.length), { timeout: 15_000 }).toBe(1);
    await expect(shareButton(page)).toBeEnabled();

    // Comfortable: both ends, a middle key and a black key. Outside: below and above the range. Strain: A4.
    const inside = [55, 60, 64, 67, 56];
    const outside = [50, 54, 68, 71, 72];
    const points = [...[...inside, ...outside, 69].map((midi) => keyPoint(layout, midi)), tickPoint(layout)];
    const card = await readSharedCard(page, points);

    expect(card.count).toBe(1);
    expect(card.type).toBe('image/png');
    expect(card.name).toBe(`vocal-drill-range-${localDay()}.png`);
    expect(card.title).toBe('Vocal Drill');
    expect(card.header.slice(0, 8)).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const header = Buffer.from(card.header);
    expect([header.readUInt32BE(16), header.readUInt32BE(20)]).toEqual([1080, 1920]);
    expect([card.imageWidth, card.imageHeight]).toEqual([1080, 1920]);
    inside.forEach((midi, index) => expect(card.pixels[index], `key ${midi} is comfortable`).toEqual(LIT));
    outside.forEach((midi, index) => {
      const pixel = card.pixels[inside.length + index];
      expect(pixel, `key ${midi} is outside the range`).not.toEqual(LIT);
      expect(pixel, `key ${midi} is not the strain key`).not.toEqual(AMBER);
    });
    expect(card.pixels[inside.length + outside.length], 'key 69 is the strain key').toEqual(AMBER);
    // The note sung with effort (A4) reaches one of the A4 songs, by the time of the measurement: its tick is white under the key.
    const title = layout.songs.reached.title;
    expect(SONG_PEAKS.filter((entry) => entry.topMidi === 69).map((entry) => entry.title)).toContain(title);
    expect(card.pixels[inside.length + outside.length + 1], 'the tick of the reached song').toEqual(LIT);
    expect(card.text.split(PLAY_STORE_URL)).toHaveLength(2);
    expect(card.text.startsWith(`'${title}' 최고음까지 닿아요! 내 편한 음역: `)).toBe(true);
    expect(card.text).toContain('1옥 솔 · G3 ~ 2옥 솔 · G4');
  });

  test('has no amber key when no note was sung with effort', async ({ page }) => {
    test.setTimeout(60_000);
    await fakeShare(page);
    await page.setViewportSize({ width: 360, height: 800 });
    await openFromSettings(page, 'ko-KR', { strain: false });
    await expect(page.locator('[data-range-strain]')).toHaveCount(0);

    await shareButton(page).click();
    await expect.poll(() => page.evaluate(() => window.__shared.length), { timeout: 15_000 }).toBe(1);

    const layout = rangeCardLayout({ test: { ...MEASURED, measuredAt: await storedMeasuredAt(page), strainHigh: null }, locale: 'ko', notation: 'both' });
    const card = await readSharedCard(page, [keyPoint(layout, 67), keyPoint(layout, 69)]);
    expect(card.pixels[0]).toEqual(LIT);
    expect(card.pixels[1]).not.toEqual(AMBER);
    expect(card.pixels[1]).not.toEqual(LIT);
    expect(card.text.split(PLAY_STORE_URL)).toHaveLength(2);
    // Without a note sung with effort the highest comfortable note (G4) is compared: 사랑합니다 is the G4 song.
    expect(layout.songs.reached.title).toBe('사랑합니다');
    expect(card.text.startsWith("'사랑합니다' 최고음까지 닿아요! 내 편한 음역: ")).toBe(true);
  });

  test('has the range only, no song line and no tick, with the app name on the stub, in a language other than Korean', async ({ page }) => {
    test.setTimeout(60_000);
    await fakeShare(page);
    await page.setViewportSize({ width: 360, height: 800 });
    await openFromSettings(page, 'en-US', { strain: true });

    await shareButton(page).click();
    await expect.poll(() => page.evaluate(() => window.__shared.length), { timeout: 15_000 }).toBe(1);

    const layout = rangeCardLayout({ test: { ...MEASURED, measuredAt: await storedMeasuredAt(page), strainHigh: 69 }, locale: 'en', notation: 'both' });
    expect(layout.tick).toBeNull();
    expect(layout.stub).toBe('brand');
    // Where the Korean card puts the tick (below the band) the English card has none: no white there.
    const key = rangeCardKeyRect(layout, 69);
    const card = await readSharedCard(page, [keyPoint(layout, 67), keyPoint(layout, 69), [key.x + key.width / 2, layout.band.y + layout.band.height + 30]]);
    expect(card.pixels[0]).toEqual(LIT);
    expect(card.pixels[1]).toEqual(AMBER);
    expect(card.pixels[2]).not.toEqual(LIT);
    expect(card.text).toBe(`${shareCopy('en').rangeShareText('G3 ~ G4')} ${PLAY_STORE_URL}`);
    expect(card.text).not.toMatch(/[ㄱ-ㅎㅏ-ㅣ가-힣]/);
  });

  test('is downloaded with its file name, and the result says the image was saved, where files cannot be shared', async ({ page }) => {
    test.setTimeout(60_000);
    await fakeShare(page, { canShare: false });
    await page.setViewportSize({ width: 360, height: 800 });
    await openFromSettings(page, 'ko-KR', { strain: true });

    const [download] = await Promise.all([page.waitForEvent('download'), shareButton(page).click()]);

    expect(download.suggestedFilename()).toBe(`vocal-drill-range-${localDay()}.png`);
    await expect(statusLine(page)).toHaveText(shareCopy('ko').savedImage);
    await expect(shareButton(page)).toBeEnabled();
    await expect(shareButton(page)).toHaveText(shareCopy('ko').shareAction);
    expect(await page.evaluate(() => window.__shared.length)).toBe(0);
  });

  test('says the share failed when it throws, and shares again with the next press', async ({ page }) => {
    test.setTimeout(60_000);
    await fakeShare(page);
    await page.setViewportSize({ width: 360, height: 800 });
    await openFromSettings(page, 'ko-KR', {});
    await page.evaluate(() => {
      window.__shareError = true;
    });

    await shareButton(page).click();

    await expect(statusLine(page)).toHaveText(shareCopy('ko').failed);
    await expect(shareButton(page)).toBeEnabled();
    await page.evaluate(() => {
      window.__shareError = false;
    });
    await shareButton(page).click();
    await expect.poll(() => page.evaluate(() => window.__shared.length), { timeout: 15_000 }).toBe(1);
    await expect(statusLine(page)).toHaveText('');
  });
});

test.describe('the share in the Android app', () => {
  const nativeCalls = (page) => page.evaluate(() => window.__native.map((entry) => entry.call));

  test('writes the card into the cache and hands its address to the share sheet', async ({ page }) => {
    test.setTimeout(60_000);
    await fakeAndroidBridge(page);
    await page.setViewportSize({ width: 360, height: 800 });
    await openFromSettings(page, 'ko-KR', {});

    await shareButton(page).click();

    // The card is a PNG of about a megabyte or more: the share port writes it in chunks, the first with writeFile and the rest with appendFile.
    await expect.poll(async () => (await nativeCalls(page)).at(-1), { timeout: 15_000 }).toBe('Share.share');
    const calls = await nativeCalls(page);
    expect(calls.slice(0, 2)).toEqual(['Filesystem.rmdir', 'Filesystem.writeFile']);
    expect(calls.slice(2, -1).every((call) => call === 'Filesystem.appendFile')).toBe(true);
    const native = await page.evaluate(() => window.__native);
    const shared = native[native.length - 1];
    expect(shared.options.files).toEqual([`file:///cache/share/vocal-drill-range-${localDay()}.png`]);
    expect(shared.options.text.split(PLAY_STORE_URL)).toHaveLength(2);
  });

  // The app hands the abort signal of the result to the share port: a result closed while the file is being written shares nothing.
  test('does not open the share sheet when the result is closed while the file is being written', async ({ page }) => {
    test.setTimeout(60_000);
    await fakeAndroidBridge(page, { holdWrite: true });
    await page.setViewportSize({ width: 360, height: 800 });
    await openFromSettings(page, 'ko-KR', {});

    await shareButton(page).click();
    await expect.poll(() => nativeCalls(page), { timeout: 15_000 }).toEqual(['Filesystem.rmdir', 'Filesystem.writeFile']);
    await page.locator('[data-action="close-range-test"].button-wide').click();
    await expect(rangeTest(page)).toHaveCount(0);
    await page.evaluate(() => window.__releaseWrite());
    // Long enough for the share port to run its next step if it were going to.
    await page.waitForTimeout(1_000);

    expect(await nativeCalls(page)).toEqual(['Filesystem.rmdir', 'Filesystem.writeFile']);
  });
});

test.describe('the notation of the card text', () => {
  test('follows the notation setting of the app: the Korean-only setting puts the scientific range in brackets', async ({ page }) => {
    test.setTimeout(60_000);
    await fakeShare(page);
    await page.setViewportSize({ width: 360, height: 800 });
    await useLanguage(page, 'ko-KR');
    await seedStore(page, { settings: {} });
    await page.goto('/');
    await page.locator('[data-action="open-settings"]').click();
    await page.locator('[data-action="set-note-notation"][data-note-notation="korean"]').click();
    await expect(page.locator('[data-action="set-note-notation"][data-note-notation="korean"]')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('[data-action="open-range-test"]').click();
    await measure(page, {});

    await shareButton(page).click();
    await expect.poll(() => page.evaluate(() => window.__shared.length), { timeout: 15_000 }).toBe(1);

    const card = await readSharedCard(page, []);
    expect(card.text).toContain('1옥 솔 ~ 2옥 솔 (G3–G4)');
    expect(card.text).not.toContain('G3 ~');
    expect(card.text.split(PLAY_STORE_URL)).toHaveLength(2);
  });
});

/** What does not fit on the result as it shows now: the page, the body, the footer, and everything the longest result holds. */
function resultFitProblems(page, label) {
  return page.evaluate((name) => {
    const problems = [];
    const body = document.querySelector('.range-body');
    const footer = document.querySelector('.range-footer').getBoundingClientRect();
    const overflow = document.scrollingElement.scrollHeight - innerHeight;
    if (overflow > 0.5) {
      problems.push(`${name}: the page is ${overflow} px taller than the screen`);
    }
    if (body.scrollHeight - body.clientHeight > 0.5) {
      problems.push(`${name}: the body scrolls ${body.scrollHeight - body.clientHeight} px`);
    }
    if (footer.bottom > innerHeight + 0.5) {
      problems.push(`${name}: the footer ends at ${footer.bottom}, under the screen`);
    }
    const bodyBox = body.getBoundingClientRect();
    for (const selector of ['[data-range-strain]', '[data-range-recommend]', '[data-range-share-status]', '[data-action="range-apply-key"]', '[data-action="range-share"]', '[data-action="close-range-test"].button-wide']) {
      const element = document.querySelector(selector);
      const box = element?.getBoundingClientRect();
      if (!box || box.width === 0 || box.height === 0) {
        problems.push(`${name}: ${selector} is not shown`);
      } else if (box.bottom > innerHeight + 0.5 || box.left < -0.5 || box.right > innerWidth + 0.5) {
        problems.push(`${name}: ${selector} leaves the screen`);
      }
    }
    const status = document.querySelector('[data-range-share-status]').getBoundingClientRect();
    const recommend = document.querySelector('[data-range-recommend]').getBoundingClientRect();
    if (status.top < recommend.bottom - 0.5 || status.bottom > bodyBox.bottom + 0.5) {
      problems.push(`${name}: the status line is not below the recommendation and inside the body`);
    }
    return problems;
  }, label);
}

/** The number of lines the text of the element takes, and whether it is cut. */
function linesOf(page, selector) {
  return page.evaluate((query) => {
    const element = document.querySelector(query);
    const rects = [];
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const range = document.createRange();
      range.selectNodeContents(node);
      rects.push(...Array.from(range.getClientRects()).filter((rect) => rect.width > 0));
    }
    let lines = 0;
    let lineBottom = -Infinity;
    for (const rect of rects.sort((a, b) => a.top - b.top)) {
      if (rect.top + rect.height / 2 > lineBottom) {
        lines += 1;
        lineBottom = rect.bottom;
      } else {
        lineBottom = Math.max(lineBottom, rect.bottom);
      }
    }
    return { lines, cut: element.scrollWidth > element.clientWidth + 0.5, text: element.textContent };
  }, selector);
}

test.describe('the longest result at 320 px', () => {
  for (const [locale, tag] of LOCALES) {
    test(`shows the strain line, the recommendation, the apply and share buttons and the status line at once in ${locale}`, async ({ page }) => {
      test.setTimeout(120_000);
      const copy = shareCopy(locale);
      const problems = [];
      await page.setViewportSize({ width: 320, height: 568 });
      await useLanguage(page, tag);
      await fakeShare(page, { canShare: false });
      await seedStore(page, { templates: [song()], audio: createWavBytes(2, 220).toString('base64'), settings: { language: locale } });
      await page.goto('/');
      await page.locator(`[data-action="open-template"][data-template-id="${SONG_ID}"]`).click();
      await page.locator('[data-action="open-practice-settings"]').click();
      await page.locator('[data-key-chip="find"]').click();
      // The fonts are held while the result opens, so that the card is still being made when the button is pressed.
      await measure(page, { strain: true, beforeSave: () => page.evaluate(() => window.__holdFonts()) });
      await expect(page.locator('[data-range-recommend]')).toBeVisible();
      await expect(page.locator('[data-action="range-apply-key"]')).toBeVisible();

      const idle = await linesOf(page, '[data-action="range-share"]');
      expect(idle.text).toBe(copy.shareAction);
      if (idle.lines !== 1 || idle.cut) {
        problems.push(`${locale}: the share label takes ${idle.lines} lines (cut: ${idle.cut})`);
      }
      await page.locator('[data-action="range-share"]').click();
      await expect(shareButton(page)).toBeDisabled();
      await expect(shareButton(page)).toHaveText(copy.preparing);
      const preparing = await linesOf(page, '[data-action="range-share"]');
      if (preparing.lines !== 1 || preparing.cut) {
        problems.push(`${locale}: the preparing label takes ${preparing.lines} lines (cut: ${preparing.cut})`);
      }

      const [download] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => window.__releaseFonts())]);
      expect(download.suggestedFilename()).toMatch(/^vocal-drill-range-\d{8}\.png$/);
      await expect(statusLine(page)).toHaveText(copy.savedImage);
      await expect(shareButton(page)).toBeEnabled();
      problems.push(...await resultFitProblems(page, `${locale} with the saved line`));
      const saved = await linesOf(page, '[data-range-share-status]');
      if (saved.lines !== 1) {
        problems.push(`${locale}: the saved line takes ${saved.lines} lines`);
      }

      // The failure line is the longest message: the share throws.
      await page.evaluate(() => {
        window.__canShare = true;
        window.__shareError = true;
      });
      await shareButton(page).click();
      await expect(statusLine(page)).toHaveText(copy.failed);
      problems.push(...await resultFitProblems(page, `${locale} with the failure line`));
      const failed = await linesOf(page, '[data-range-share-status]');
      // A status sentence may take two lines, as the range message does (never three); the fit above holds with them.
      if (failed.lines > 2) {
        problems.push(`${locale}: the failure line takes ${failed.lines} lines (at most 2)`);
      }

      problems.push(...await bottomGapProblems(page, '.range-footer', 24));
      expect(problems).toEqual([]);
    });
  }
});
