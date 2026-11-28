import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { Buffer } from 'node:buffer';
import { entrancesEnded } from './entrances.mjs';
import { SAVED_WARMUP } from './saved-warmup.mjs';

// Redesign 2026-11 §4 "같은 역할 컴포넌트 — 목록 줄" (owner decision 2026-11-22), read from computed style and layout
// boxes in the production build at 390×844: a row of a screen list (Home's recent songs, My songs' songs and warm-ups,
// the MR list, History) is 64 px tall; a row inside the opened song's card (a section, a take) is 52 px; every row title
// is 15 px bold (700) and every second line or time 12 px. My songs' warm-up row keeps its name in the wide column.

const SONG = {
  id: 'yt-1', name: '밤양갱', type: 'song',
  source: { kind: 'youtube', videoId: 'dQw4w9WgXcQ', title: '밤양갱', durationSec: 180, blobKey: null },
  segment: { startSec: 40, endSec: 70, sourceDurationSec: 180 }, semitoneShift: 0, tempoRate: 1, loopCount: 3, restSeconds: 2,
  referencePitches: [], sections: [{ id: 's1', name: '후렴', startSec: 40, endSec: 70, memo: '' }], createdAt: 1, updatedAt: 1, lastPracticedAt: Date.now() - 60_000
};
const WARMUP = { ...SAVED_WARMUP, name: 'A warm-up name long enough to need the wide column' };
const TAKE = { mode: 'whole', section: null, semitones: 0, tempoRate: 1, source: 'youtube', reference: [], passStartAudioMs: null };
const CATALOG = readFileSync(new URL('../../tests/fixtures/mr-catalog.json', import.meta.url), 'utf8');

function wavBase64() {
  const sampleRate = 8_000;
  const samples = sampleRate;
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
  return wav.toString('base64');
}

test.use({ viewport: { width: 390, height: 844 }, colorScheme: 'light' });

test.beforeEach(async ({ page }) => {
  await page.route('https://i.ytimg.com/**', (route) => route.abort());
  await page.route('**/catalog/mr-catalog.json', (route) => route.fulfill({ contentType: 'application/json', body: CATALOG }));
  await page.addInitScript(([templates, take, audio]) => {
    if (location.protocol === 'about:') {
      return;
    }
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => ['ko-KR'] });
    const request = indexedDB.open('vocal-practice-helper', 3);
    request.addEventListener('upgradeneeded', () => {
      const database = request.result;
      for (const [name, keyPath] of [['templates', 'id'], ['blobs', 'key'], ['recordings', 'id'], ['activeRecordings', 'id'], ['appSettings', 'id']]) {
        database.createObjectStore(name, { keyPath });
      }
      request.transaction.objectStore('recordings').createIndex('byTemplateId', 'templateId');
      database.createObjectStore('recordingChunks', { keyPath: 'id' }).createIndex('byRecordingId', 'recordingId');
      request.transaction.objectStore('appSettings').put({ id: 'app-settings', onboardingCompleted: true });
      for (const template of templates) {
        request.transaction.objectStore('templates').put(template);
      }
      request.transaction.objectStore('recordings').put({
        id: 'take-1', templateId: templates[0].id, createdAt: Date.now() - 120_000, durationMs: 30_000, take, pitchSamples: [],
        width: null, height: null, frameRate: null, audioBitrate: 128_000, hasVideo: false, mimeType: 'audio/wav', isFinal: true,
        blob: new Blob([Uint8Array.from(atob(audio), (character) => character.charCodeAt(0))], { type: 'audio/wav' })
      });
    });
    request.addEventListener('success', () => request.result.close());
  }, [[SONG, WARMUP], TAKE, wavBase64()]);
});

/** The height of the first shown row, the type of its title and of its smaller texts. */
const row = (page, name, selectors) => page.evaluate(([name, { row, title, small }]) => {
  const shown = (element) => element.getBoundingClientRect().height > 0;
  const element = [...document.querySelectorAll(row)].find(shown);
  if (!element) {
    return { name, missing: row };
  }
  const type = (node) => `${getComputedStyle(node).fontSize} ${getComputedStyle(node).fontWeight}`;
  return {
    name,
    height: Math.round(element.getBoundingClientRect().height),
    title: type(element.querySelector(title)),
    small: small.map((selector) => getComputedStyle(element.querySelector(selector)).fontSize)
  };
}, [name, selectors]);

test('draws screen list rows at 64 px and card rows at 52 px with one title and one second-line type', async ({ page }) => {
  const found = [];
  const read = async (name, selectors) => {
    await entrancesEnded(page);
    found.push(await row(page, name, selectors));
  };

  await page.goto('/');
  await expect(page.locator('[data-recent-song]').first()).toBeVisible();
  await read('Home recent', { row: '.recent-song', title: 'strong', small: ['small'] });
  await page.locator('[data-action="open-youtube-link-sheet"]').click();
  await page.locator('[data-sheet="add-song"] [data-action="open-mr-catalog"]').click();
  await expect(page.locator('.mr-catalog-row').first()).toBeVisible();
  await read('MR list', { row: '.mr-catalog-row', title: '.mr-catalog-title', small: ['.mr-catalog-artist'] });
  await page.reload();
  await page.locator('[data-tab-bar] [data-action="open-my-songs"]').click();
  await expect(page.locator('[data-warmup-row]')).toBeVisible();
  await read('My songs song', { row: '.my-songs-screen .song-row-head', title: 'strong', small: ['.song-row-meta'] });
  await read('My songs warm-up', { row: '.warmup-group .warmup-row', title: 'strong', small: [] });
  await page.locator('[data-song-row="yt-1"] [data-action="toggle-song-row"]').click();
  await expect(page.locator('[data-song-detail] [data-action="open-take"]')).toBeVisible();
  await read('section', { row: '[data-song-detail] [data-action="open-section"]', title: '.detail-row-line > :first-child', small: ['.detail-time'] });
  await read('take', { row: '[data-song-detail] [data-action="open-take"]', title: '.detail-row-line > :first-child', small: ['.detail-time'] });
  await page.locator('[data-tab-bar] [data-action="open-history"]').click();
  await expect(page.locator('[data-history-row]').first()).toBeVisible();
  await read('History', { row: '.history-row', title: '.history-first', small: ['.history-second', '.history-time'] });

  const expected = (name) => ({ name, height: ['section', 'take'].includes(name) ? 52 : 64 });
  for (const found_ of found) {
    expect({ name: found_.name, height: found_.height }).toEqual(expected(found_.name));
    expect(found_.title, found_.name).toBe('15px 700');
    for (const size of found_.small) {
      expect(size, found_.name).toBe('12px');
    }
  }
  expect(found.map((found_) => found_.name)).toEqual(['Home recent', 'MR list', 'My songs song', 'My songs warm-up', 'section', 'take', 'History']);
});

test('gives the warm-up name of My songs the row, with Delete at its end', async ({ page }) => {
  await page.goto('/');
  await page.locator('[data-tab-bar] [data-action="open-my-songs"]').click();
  await expect(page.locator('[data-warmup-row]')).toBeVisible();
  await entrancesEnded(page);
  const look = await page.locator('.warmup-group .warmup-row').evaluate((element) => {
    const box = (node) => node.getBoundingClientRect();
    const open = element.querySelector('.warmup-row-open');
    const remove = element.querySelector('[data-action="request-delete-template"]');
    return { row: box(element).width, open: box(open).width, removeRight: box(element).right - box(remove).right, removeWidth: box(remove).width };
  });
  // The name takes what Delete leaves, and Delete sits at the end with no wider box than its word.
  expect(look.open).toBeGreaterThan(look.row / 2);
  expect(look.removeWidth).toBeLessThan(look.row / 3);
  expect(look.removeRight).toBeLessThan(16);
});
