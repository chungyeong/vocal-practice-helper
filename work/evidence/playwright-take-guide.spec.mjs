import { test, expect } from '@playwright/test';
import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { guideCopy, youtubeCopy } from '../../src/i18n/catalog.ts';
import { recordingFor, TakeRig } from '../../tests/practice/fixtures/take-review-rig.ts';

// Redesign 2026-11 §6 "R3-5 구현 기준" in the production build: a take of a YouTube song becomes the guide reference of
// its section (S5 and the full screen of a past take, S6), the question before it replaces notes, the failure line, the
// back that closes the question, the release in S4a, the recommended key chip of a YouTube song, the key in the search of a
// blocked video, and every new line at 320 px in the six languages. YouTube is a fake served by routes.

const FAKE_API = readFileSync(new URL('./fake-youtube-iframe-api.js', import.meta.url), 'utf8');
const FAKE_EMBED = '<!doctype html><html><body style="margin:0;background:#202020"></body></html>';
const VIDEO = 'dQw4w9WgXcQ';
const BLOCKED_VIDEO = 'BLOCKED0001';
const SONG_ID = 'song-1';
const A = 10;
const B = 20;
const LOCALES = [['ko', 'ko-KR'], ['en', 'en-US'], ['ja', 'ja-JP'], ['zh-CN', 'zh-CN'], ['zh-TW', 'zh-TW'], ['es', 'es-ES']];

function createWav(durationSec, frequencyHz, sampleRate = 8_000) {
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
const AUDIO = createWav(2, 220).toString('base64');

function youtubeSong(overrides = {}, source = {}) {
  return {
    id: SONG_ID,
    name: 'Seeded Song',
    type: 'song',
    source: { kind: 'youtube', videoId: VIDEO, title: 'Seeded Song (Official MV)', durationSec: 30, blobKey: null, ...source },
    segment: { startSec: A, endSec: B, sourceDurationSec: 30 },
    semitoneShift: 0,
    tempoRate: 1,
    loopCount: 3,
    restSeconds: 2,
    referencePitches: [],
    sections: [],
    createdAt: 1,
    updatedAt: 1,
    lastPracticedAt: 10,
    ...overrides
  };
}

/** A section take of the song: two held notes (60 for 2 s, 64 for 2 s) sung over a reference-less take, as a YouTube take. */
function take(id, createdAt, { source = 'youtube', bursts = false } = {}) {
  const rig = new TakeRig({ id, createdAt, startSec: A, endSec: B, templateId: SONG_ID, reference: [], passStartAudioMs: 250 });
  if (bursts) {
    for (let index = 0; index < 6; index += 1) {
      rig.sing(A + index * 0.5, A + index * 0.5 + 0.2, 60, 0).mark(A + index * 0.5 + 0.2);
    }
  } else {
    rig.sing(A + 1, A + 3, 60, 0).mark(A + 3).sing(A + 5, A + 7, 64, 0).mark(A + 7);
  }
  const made = rig.take();
  return { id, templateId: SONG_ID, createdAt, durationMs: 6_000, take: { ...made.take, source }, pitchSamples: made.pitchSamples };
}

function seedStore(page, { settings = {}, templates = [], recordings = [] } = {}) {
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
      }
      for (const recording of seed.recordings) {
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
  }, { settings, templates, recordings, audio: AUDIO });
}

/** Makes the write of the song's reference fail while `window.__failGuide` is set. */
function failGuideWrites(page) {
  return page.addInitScript(() => {
    window.__failGuide = false;
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function guardedPut(value, key) {
      if (window.__failGuide && this.name === 'templates' && value?.id === 'song-1') {
        throw new DOMException('The disk is full.', 'QuotaExceededError');
      }
      return put.call(this, value, key);
    };
  });
}

async function routeYouTube(page, config = {}) {
  await page.addInitScript((fake) => {
    window.__fakeYouTube = fake;
  }, config);
  await page.route((url) => url.hostname !== '127.0.0.1', (route) => route.abort());
  await page.route('https://www.youtube.com/iframe_api', (route) => route.fulfill({ contentType: 'text/javascript', body: FAKE_API }));
  await page.route('https://www.youtube.com/embed/**', (route) => route.fulfill({ contentType: 'text/html', body: FAKE_EMBED }));
  await page.route('https://www.youtube.com/oembed?**', (route) => route.fulfill({ status: 404, headers: { 'Access-Control-Allow-Origin': '*' }, body: 'Not Found' }));
}

function useLanguage(page, tag) {
  return page.addInitScript((value) => {
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => [value] });
  }, tag);
}

function readSong(page) {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('vocal-practice-helper');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      const get = database.transaction('templates').objectStore('templates').get('song-1');
      get.onsuccess = () => {
        database.close();
        resolve(get.result);
      };
      get.onerror = () => reject(get.error);
    };
  }));
}

const referenceOf = async (page) => ((await readSong(page)).referencePitches ?? []).map((event) => [event.timeSec, event.midi, event.origin ?? null]);

test.beforeEach(async ({ page, context }, testInfo) => {
  // A seeded YouTube song draws its thumbnail (redesign §12-3); no request leaves the machine.
  await page.route('https://i.ytimg.com/**', (route) => route.abort());
  const baseURL = testInfo.project.use.baseURL;
  if (typeof baseURL !== 'string') {
    throw new Error('The take guide acceptance tests require a configured Playwright baseURL.');
  }
  await context.grantPermissions(['microphone'], { origin: new URL(baseURL).origin });
  await useLanguage(page, 'ko-KR');
  await routeYouTube(page);
});

const view = (page) => page.locator('[data-view]');

async function openFullScreen(page, takeId = 'now') {
  await page.goto('/');
  await page.locator('[data-tab-bar] [data-action="open-my-songs"]').click();
  await page.locator('[data-action="toggle-song-row"]').click();
  await page.locator(`[data-action="open-take"][data-recording-id="${takeId}"]`).click();
  await expect(view(page)).toHaveAttribute('data-view', 'take-review');
}

const guideButton = (page) => page.locator('[data-action="review-use-as-guide"]');

test.describe('the full screen of a past take of a YouTube song', () => {
  test('saves the notes of the take as the reference of its section only, shows the saved line, and the song keeps it after a reload', async ({ page }) => {
    const outside = [{ timeSec: 2, midi: 70, origin: 'manual' }, { timeSec: 25, midi: 50, origin: 'manual' }];
    await seedStore(page, { templates: [youtubeSong({ referencePitches: outside })], recordings: [take('now', 2_000)] });
    await openFullScreen(page);
    await expect(guideButton(page)).toHaveText(guideCopy('ko').useAsGuide);

    await guideButton(page).click();

    await expect(page.locator('[data-guide-saved]')).toHaveText(guideCopy('ko').saved);
    await expect(guideButton(page)).toHaveCount(0);
    expect(await referenceOf(page)).toEqual([[2, 70, 'manual'], [10, null, 'take'], [11, 60, 'take'], [12.9, null, 'take'], [15, 64, 'take'], [16.9, null, 'take'], [20, 70, 'manual'], [25, 50, 'manual']]);
    await page.reload();
    expect(await referenceOf(page)).toHaveLength(8);
  });

  test('says in one line that no note was held long enough, with no button', async ({ page }) => {
    await seedStore(page, { templates: [youtubeSong()], recordings: [take('now', 2_000, { bursts: true })] });
    await openFullScreen(page);

    await expect(page.locator('[data-guide-none]')).toHaveText(guideCopy('ko').noNotes);
    await expect(guideButton(page)).toHaveCount(0);
  });

  test('has no button for the take of a file song', async ({ page }) => {
    await seedStore(page, { templates: [youtubeSong()], recordings: [take('now', 2_000, { source: 'file' })] });
    await openFullScreen(page);

    await expect(page.locator('[data-take-review-screen]')).toBeVisible();
    await expect(guideButton(page)).toHaveCount(0);
    await expect(page.locator('[data-guide-none]')).toHaveCount(0);
  });

  test('asks before replacing a note of the section: cancel writes nothing, back closes only the question, yes replaces only that section', async ({ page }) => {
    const existing = [{ timeSec: 12, midi: 55, origin: 'manual' }, { timeSec: 20, midi: 59, origin: 'manual' }, { timeSec: 28, midi: 57, origin: 'manual' }];
    await seedStore(page, { templates: [youtubeSong({ referencePitches: existing })], recordings: [take('now', 2_000)] });
    await openFullScreen(page);

    await guideButton(page).click();
    await expect(page.locator('[data-guide-dialog] h2')).toHaveText(guideCopy('ko').replaceQuestion);
    await page.locator('[data-action="cancel-guide-replace"]').click();
    await expect(page.locator('[data-guide-dialog]')).toHaveCount(0);
    expect(await referenceOf(page)).toEqual([[12, 55, 'manual'], [20, 59, 'manual'], [28, 57, 'manual']]);

    await guideButton(page).click();
    await expect(page.locator('[data-guide-dialog]')).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('vocaldrill:back')));
    await expect(page.locator('[data-guide-dialog]')).toHaveCount(0);
    await expect(view(page)).toHaveAttribute('data-view', 'take-review');

    await guideButton(page).click();
    await page.locator('[data-action="confirm-guide-replace"]').click();
    await expect(page.locator('[data-guide-saved]')).toBeVisible();
    expect(await referenceOf(page)).toEqual([[10, null, 'take'], [11, 60, 'take'], [12.9, null, 'take'], [15, 64, 'take'], [16.9, null, 'take'], [20, 59, 'manual'], [28, 57, 'manual']]);
  });

  test('closes the question with the browser back and stays on the page', async ({ page }) => {
    await seedStore(page, { templates: [youtubeSong({ referencePitches: [{ timeSec: 12, midi: 55, origin: 'manual' }] })], recordings: [take('now', 2_000)] });
    await openFullScreen(page);
    await guideButton(page).click();
    await expect(page.locator('[data-guide-dialog]')).toBeVisible();

    await page.goBack();

    await expect(page.locator('[data-guide-dialog]')).toHaveCount(0);
    await expect(view(page)).toHaveAttribute('data-view', 'take-review');
  });

  test('says it could not save, leaves the stored reference as it was, and saves on the next press', async ({ page }) => {
    await failGuideWrites(page);
    await seedStore(page, { templates: [youtubeSong({ referencePitches: [{ timeSec: 2, midi: 70, origin: 'manual' }] })], recordings: [take('now', 2_000)] });
    await openFullScreen(page);
    await page.evaluate(() => {
      window.__failGuide = true;
    });

    await guideButton(page).click();

    await expect(page.locator('[data-guide-message]')).toHaveText(guideCopy('ko').saveFailed);
    await expect(guideButton(page)).toBeEnabled();
    expect(await referenceOf(page)).toEqual([[2, 70, 'manual']]);
    await page.evaluate(() => {
      window.__failGuide = false;
    });
    await guideButton(page).click();
    await expect(page.locator('[data-guide-saved]')).toBeVisible();
    expect(await referenceOf(page)).toHaveLength(7);
  });

  test('shows the button again when the take is opened again, and the old take keeps its own result', async ({ page }) => {
    await seedStore(page, { templates: [youtubeSong()], recordings: [take('now', 2_000)] });
    await openFullScreen(page);
    const headline = await page.locator('[data-review-no-reference]').textContent();
    await guideButton(page).click();
    await expect(page.locator('[data-guide-saved]')).toBeVisible();

    await openFullScreen(page);

    await expect(guideButton(page)).toBeVisible();
    // The take kept the reference it was sung against (none), so its result did not change.
    await expect(page.locator('[data-review-no-reference]')).toHaveText(headline ?? '');
  });
});

test.describe('the comparison', () => {
  test('puts the button under the cards and saves the take that is current', async ({ page }) => {
    await seedStore(page, { templates: [youtubeSong()], recordings: [take('then', 1_000), take('now', 2_000)] });
    await openFullScreen(page, 'now');
    await page.locator('[data-action="review-compare"]').click();
    await expect(page.locator('[data-compare-layer]')).toBeVisible();
    await expect(page.locator('[data-compare-layer] [data-action="review-use-as-guide"]')).toHaveText('이번 테이크를 기준으로');

    await page.locator('[data-compare-layer] [data-action="review-use-as-guide"]').click();

    await expect(page.locator('[data-compare-layer] [data-guide-saved]')).toHaveText(guideCopy('ko').saved);
    expect(await referenceOf(page)).toEqual([[10, null, 'take'], [11, 60, 'take'], [12.9, null, 'take'], [15, 64, 'take'], [16.9, null, 'take']]);
  });

  test('closes its question first on back, then the layer', async ({ page }) => {
    await seedStore(page, { templates: [youtubeSong({ referencePitches: [{ timeSec: 12, midi: 55, origin: 'manual' }] })], recordings: [take('then', 1_000), take('now', 2_000)] });
    await openFullScreen(page, 'now');
    await page.locator('[data-action="review-compare"]').click();
    await page.locator('[data-compare-layer] [data-action="review-use-as-guide"]').click();
    await expect(page.locator('[data-compare-layer] [data-guide-dialog]')).toBeVisible();
    // The question is over the layer, so its own button takes the press (Playwright refuses a press on a covered button).
    await page.locator('[data-action="cancel-guide-replace"]').click();
    await expect(page.locator('[data-guide-dialog]')).toHaveCount(0);
    await page.locator('[data-compare-layer] [data-action="review-use-as-guide"]').click();
    await expect(page.locator('[data-compare-layer] [data-guide-dialog]')).toBeVisible();

    await page.evaluate(() => window.dispatchEvent(new CustomEvent('vocaldrill:back')));
    await expect(page.locator('[data-guide-dialog]')).toHaveCount(0);
    await expect(page.locator('[data-compare-layer]')).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('vocaldrill:back')));
    await expect(page.locator('[data-compare-layer]')).toHaveCount(0);
  });
});

const TAKE_REFERENCE = [{ timeSec: 10, midi: 60, origin: 'take' }, { timeSec: 15, midi: 72, origin: 'take' }, { timeSec: 20, midi: null, origin: 'take' }];
const RANGE = { comfortLow: 55, comfortHigh: 67, strainHigh: null, measuredAt: Date.now() - 86_400_000 };

async function openPracticeSheet(page) {
  await page.goto('/');
  await page.locator(`[data-action="open-template"][data-template-id="${SONG_ID}"]`).click();
  await expect(page.locator('[data-practice-screen]')).toBeVisible();
  await page.locator('[data-action="open-practice-settings"]').click();
}

test.describe('S4a of a YouTube song', () => {
  test('shows the recommended key chip in place of the sentence, and a press opens the file picker and changes no key', async ({ page }) => {
    await seedStore(page, { settings: { rangeTests: [RANGE] }, templates: [youtubeSong({ referencePitches: TAKE_REFERENCE })] });
    await openPracticeSheet(page);

    await expect(page.locator('[data-key-chip="youtube-recommend"]')).toHaveText(guideCopy('ko').keyChip(-5));
    await expect(page.locator('[data-youtube-key-hint]')).toHaveCount(0);
    const chooser = page.waitForEvent('filechooser');
    await page.locator('[data-key-chip="youtube-recommend"]').click();
    await chooser;
    expect((await readSong(page)).semitoneShift).toBe(0);
  });

  test('keeps the sentence for a key of 0, and shows "음역 찾기" beside it with no range', async ({ page }) => {
    await seedStore(page, { settings: { rangeTests: [{ ...RANGE, comfortLow: 40, comfortHigh: 90 }] }, templates: [youtubeSong({ referencePitches: TAKE_REFERENCE })] });
    await openPracticeSheet(page);
    await expect(page.locator('[data-youtube-key-hint]')).toHaveText(youtubeCopy('ko').keyHint);
    await expect(page.locator('[data-key-chip]')).toHaveCount(0);
  });

  test('offers "음역 찾기" next to the sentence when the range is not measured', async ({ page }) => {
    await seedStore(page, { templates: [youtubeSong({ referencePitches: TAKE_REFERENCE })] });
    await openPracticeSheet(page);
    await expect(page.locator('[data-youtube-key-hint]')).toBeVisible();
    await expect(page.locator('[data-key-chip="find"]')).toBeVisible();
  });

  test('releases the take notes of the current range after the question, and the chip and the row go', async ({ page }) => {
    await seedStore(page, { settings: { rangeTests: [RANGE] }, templates: [youtubeSong({ referencePitches: [{ timeSec: 2, midi: 70, origin: 'manual' }, ...TAKE_REFERENCE, { timeSec: 25, midi: 66, origin: 'take' }] })] });
    await openPracticeSheet(page);
    await expect(page.locator('[data-guide-release-row]')).toHaveText(`${guideCopy('ko').releaseRow} · ${guideCopy('ko').releaseButton}`);

    await page.locator('[data-action="release-guide"]').click();
    await expect(page.locator('[data-guide-release-dialog] h2')).toHaveText(guideCopy('ko').releaseQuestion);
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('vocaldrill:back')));
    await expect(page.locator('[data-guide-release-dialog]')).toHaveCount(0);
    await expect(page.locator('[data-sheet="practice-settings"], [data-sheet-layer]').first()).toBeVisible();
    expect(await referenceOf(page)).toHaveLength(5);
    await page.locator('[data-action="release-guide"]').click();
    await page.locator('[data-action="confirm-guide-release"]').click();

    await expect(page.locator('[data-guide-release-row]')).toHaveCount(0);
    // The manual note held at A (70) is the reference of the range now: the chip says the key for it.
    await expect(page.locator('[data-key-chip="youtube-recommend"]')).toHaveText(guideCopy('ko').keyChip(-3));
    // From A up to (not including) B only: the rest at B and the note after the range stay.
    expect(await referenceOf(page)).toEqual([[2, 70, 'manual'], [20, null, 'take'], [25, 66, 'take']]);
  });

  test('says it could not release when the write fails and keeps every note', async ({ page }) => {
    await failGuideWrites(page);
    await seedStore(page, { templates: [youtubeSong({ referencePitches: TAKE_REFERENCE })] });
    await openPracticeSheet(page);
    await page.evaluate(() => {
      window.__failGuide = true;
    });

    await page.locator('[data-action="release-guide"]').click();
    await page.locator('[data-action="confirm-guide-release"]').click();

    await expect(page.locator('[data-guide-release-message]')).toHaveText(guideCopy('ko').saveFailed);
    await expect(page.locator('[data-guide-release-row]')).toBeVisible();
    expect(await referenceOf(page)).toHaveLength(3);
  });
});

test.describe('a blocked video', () => {
  test('is searched for with the recommended key of the first saved section that holds a note', async ({ page }) => {
    await routeYouTube(page, { errors: { [BLOCKED_VIDEO]: 150 } });
    const section = (id, startSec, endSec) => ({ id, name: id, startSec, endSec, memo: '' });
    await seedStore(page, {
      settings: { rangeTests: [RANGE] },
      templates: [youtubeSong({ sections: [section('empty', 25, 29), section('chorus', A, B)], referencePitches: TAKE_REFERENCE }, { videoId: BLOCKED_VIDEO, title: 'Karaoke Song (Official MV)' })]
    });
    await page.goto('/');
    await page.locator(`[data-action="open-template"][data-template-id="${SONG_ID}"]`).click();

    const search = page.locator('[data-youtube-search]');
    await expect(search).toBeVisible();
    const href = await search.getAttribute('href');
    expect(href).toBe(`https://www.youtube.com/results?search_query=${encodeURIComponent('Karaoke Song MR -5키')}`);
  });
});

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

/** The room a text of two lines has left: its width on one line against two lines of the box it is laid out in. */
function twoLineSpare(page, selector) {
  return page.evaluate((target) => Array.from(document.querySelectorAll(target)).filter((element) => element.getBoundingClientRect().width > 0).map((element) => {
    const lineWidth = element.clientWidth;
    const style = element.style.cssText;
    element.style.cssText += ';white-space: nowrap; inline-size: max-content; max-inline-size: none; display: inline-block;';
    const oneLine = element.getBoundingClientRect().width;
    element.style.cssText = style;
    return { text: element.textContent.trim(), spare: 1 - oneLine / (2 * lineWidth) };
  }), selector);
}

const TWO_LINE_SPARE = 0.15;

for (const [locale, tag] of LOCALES) {
  test(`keeps every new line of the take guide within its limit at 320 px in ${locale}`, async ({ page }) => {
    test.setTimeout(150_000);
    const copy = guideCopy(locale);
    const problems = [];
    const check = async (name, groups, spare = []) => {
      problems.push(...(await fitProblems(page, groups)).map((problem) => `${locale} ${name}: ${problem}`));
      for (const selector of spare) {
        for (const { text, spare: left } of await twoLineSpare(page, selector)) {
          if (left < TWO_LINE_SPARE) {
            problems.push(`${locale} ${name}: ${selector} "${text}" has ${(left * 100).toFixed(1)} % of two lines to spare`);
          }
        }
      }
    };
    await page.setViewportSize({ width: 320, height: 568 });
    await useLanguage(page, tag);
    await failGuideWrites(page);
    await seedStore(page, {
      // The notes the take makes (60 to 64) do not fit a range of 50 to 60: the chip says -4.
      settings: { language: locale, rangeTests: [{ ...RANGE, comfortLow: 50, comfortHigh: 60 }] },
      templates: [youtubeSong({ referencePitches: [{ timeSec: 12, midi: 55, origin: 'manual' }] })],
      recordings: [take('now', 2_000), take('quiet', 1_000, { bursts: true })]
    });
    await openFullScreen(page, 'now');
    await check('button', { one: ['.take-guide .button'] });

    await guideButton(page).click();
    await expect(page.locator('[data-guide-dialog]')).toBeVisible();
    await check('question', { one: ['.guide-dialog .button'], two: ['.guide-dialog h2'] }, ['.guide-dialog h2']);
    await page.evaluate(() => {
      window.__failGuide = true;
    });
    await page.locator('[data-action="confirm-guide-replace"]').click();
    await expect(page.locator('[data-guide-message]')).toHaveText(copy.saveFailed);
    await check('failure', { one: ['.take-guide .button'], two: ['.take-guide-message'] }, ['.take-guide-message']);
    await page.evaluate(() => {
      window.__failGuide = false;
    });
    await guideButton(page).click();
    await page.locator('[data-action="confirm-guide-replace"]').click();
    await expect(page.locator('[data-guide-saved]')).toHaveText(copy.saved);
    await check('saved', { two: ['.take-guide-saved'] }, ['.take-guide-saved']);

    await openFullScreen(page, 'quiet');
    await expect(page.locator('[data-guide-none]')).toHaveText(copy.noNotes);
    await check('no note', { two: ['.take-guide-none'] }, ['.take-guide-none']);

    await openFullScreen(page, 'now');
    await page.locator('[data-action="review-compare"]').click();
    await expect(page.locator('[data-compare-layer] [data-guide]')).toBeVisible();
    await check('comparison', { one: ['.compare-layer .take-guide .button'] });

    await page.goto('/');
    await page.locator(`[data-action="open-template"][data-template-id="${SONG_ID}"]`).click();
    await expect(page.locator('[data-practice-screen]')).toBeVisible();
    await page.locator('[data-action="open-practice-settings"]').click();
    await expect(page.locator('[data-key-chip="youtube-recommend"]')).toBeVisible();
    await check('S4a', { one: ['[data-key-chip="youtube-recommend"]'], two: ['.guide-release-line'] }, ['.guide-release-line']);
    await page.locator('[data-action="release-guide"]').click();
    await expect(page.locator('[data-guide-release-dialog]')).toBeVisible();
    await check('release question', { one: ['.guide-dialog .button'], two: ['.guide-dialog h2'] }, ['.guide-dialog h2']);

    expect(problems).toEqual([]);
  });
}
