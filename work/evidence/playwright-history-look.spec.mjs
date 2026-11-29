import { test, expect } from '@playwright/test';
import { entrancesEnded } from './entrances.mjs';
import { Buffer } from 'node:buffer';
import { historyCopy } from '../../src/i18n/catalog.ts';
import { reviewTake } from '../../src/practice/take-review.ts';
import { TakeRig } from '../../tests/practice/fixtures/take-review-rig.ts';

// Redesign 2026-11 §6 "R3-3 구현 기준", History tab (S8) in the production build: the third tab, the rows grouped by
// day, the first 100 and "more", opening a take and coming back, and the one-line rule at 320 px in six languages.

const A = 40;
const LOCALES = [['ko', ['ko-KR']], ['en', ['en-US']], ['ja', ['ja-JP']], ['zh-CN', ['zh-CN']], ['zh-TW', ['zh-TW']], ['es', ['es-ES']]];
const DAY = 24 * 3_600_000;

function wavBase64() {
  const sampleRate = 8_000;
  const samples = sampleRate * 2;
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

function sectionTake(id, createdAt, { deviation = 100, semitones = 0, reference } = {}) {
  const rig = new TakeRig({ id, createdAt, startSec: A, endSec: A + 10, semitones, templateId: 'song-1', ...(reference ? { reference } : {}) });
  rig.sing(A + 1, A + 2.5, 60, deviation).mark(A + 2.5);
  const take = rig.take();
  return { id, templateId: 'song-1', createdAt, durationMs: 12_000, take: take.take, pitchSamples: take.pitchSamples };
}

const FREE = { mode: 'free', section: null, semitones: 0, tempoRate: 1, source: 'file', reference: [], passStartAudioMs: null };

function library(recordings) {
  return {
    audio: wavBase64(),
    templates: [{
      id: 'song-1',
      name: 'A long song name that must be cut to one line on a narrow screen',
      type: 'song',
      source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 120, sizeBytes: 10, decodeStatus: 'ready', blobKey: 'song-1:source' },
      segment: { startSec: A, endSec: A + 10, sourceDurationSec: 120 },
      semitoneShift: 0,
      loopCount: 3,
      restSeconds: 2,
      referencePitches: [{ timeSec: A, midi: 60, origin: 'manual' }],
      sections: [{ id: 's-1', name: 'Chorus', startSec: A, endSec: A + 10, memo: '' }],
      createdAt: 1,
      updatedAt: 1
    }],
    recordings
  };
}

function seedStore(page, seed) {
  return page.addInitScript((data) => {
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
      transaction.objectStore('appSettings').put({ id: 'app-settings', onboardingCompleted: true, ...(data.settings ?? {}) });
      for (const template of data.templates) {
        transaction.objectStore('templates').put(template);
      }
      for (const { emptyBlob, ...recording } of data.recordings) {
        transaction.objectStore('recordings').put({
          width: null,
          height: null,
          frameRate: null,
          audioBitrate: 128_000,
          hasVideo: false,
          mimeType: 'audio/wav',
          isFinal: true,
          ...recording,
          blob: emptyBlob ? new Blob([], { type: 'audio/wav' }) : new Blob([Uint8Array.from(atob(data.audio), (character) => character.charCodeAt(0))], { type: 'audio/wav' })
        });
      }
    });
    request.addEventListener('success', () => request.result.close());
  }, seed);
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => ['ko-KR'] });
  });
});

const currentView = (page) => page.locator('[data-view]');
const rows = (page) => page.locator('[data-history-row]');

function mixedLibrary() {
  const now = Date.now();
  return library([
    sectionTake('today', now - 60_000),
    sectionTake('yesterday', now - DAY - 60_000, { deviation: 0 }),
    sectionTake('noref', now - 3 * DAY, { reference: [] }),
    { id: 'free', templateId: null, createdAt: now - 40 * DAY, durationMs: 42_000, take: FREE, pitchSamples: [] },
    { id: 'gone', templateId: 'deleted-song', createdAt: now - 41 * DAY, durationMs: 65_000, take: { ...FREE, mode: 'whole' }, pitchSamples: [] }
  ]);
}


// Redesign 2026-11 §4 S8 "시안 반영" (no mockup; the style of the S2/S7 시안), read from computed style and layout
// boxes at 390×844 in the light theme: each day a small muted title over one white card of 60 px rows, the range
// changes in a card of the same kind, and no gap under the title line.
test.describe('the History look', () => {
  test.use({ colorScheme: 'light' });

  test('sets each day over one white card of 60 px rows, the ranges in a card, and no gap under the title', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await seedStore(page, mixedLibrary());
    await page.goto('/');
    await page.locator('[data-tab-bar] [data-action="open-history"]').click();
    await expect(page.locator('.history-list').first()).toBeVisible();
    await entrancesEnded(page);
    const look = await page.evaluate(() => {
      const style = (selector) => getComputedStyle(document.querySelector(selector));
      const box = (selector) => document.querySelector(selector).getBoundingClientRect();
      return {
        list: { background: style('.history-list').backgroundColor, radius: style('.history-list').borderTopLeftRadius },
        ranges: { background: style('[data-history-ranges]').backgroundColor, radius: style('[data-history-ranges]').borderTopLeftRadius },
        day: { fontSize: style('.history-day').fontSize, fontWeight: style('.history-day').fontWeight, color: style('.history-day').color },
        rowHeight: Math.round(box('.history-row').height),
        gap: Math.round(box('[data-history-ranges]').top - box('.history-screen .tab-header').bottom)
      };
    });
    expect(look.list).toEqual({ background: 'rgb(255, 255, 255)', radius: '20px' });
    expect(look.ranges).toEqual({ background: 'rgb(255, 255, 255)', radius: '20px' });
    // Redesign §4 "같은 역할 컴포넌트 — 그룹 제목" (2026-11-22): a day title is a group title like Home's, 15 px bold ink.
    expect(look.day).toEqual({ fontSize: '15px', fontWeight: '700', color: 'rgb(25, 31, 40)' });
    expect(look.rowHeight).toBeGreaterThanOrEqual(60);
    expect(look.gap).toBeGreaterThanOrEqual(0);
    expect(look.gap).toBeLessThanOrEqual(10);
  });

  // Redesign §12-6: the title is "History" with the small take count beside it, like My songs; the range card shows the
  // comfortable range as a big 26 px number with the date and the effort note under it; the takes' empty note sits in
  // a white plane.
  test('splits the title from its take count, and shows the comfortable range as a big number over a supporting line', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const measuredAt = Date.now() - 60_000;
    await seedStore(page, { ...mixedLibrary(), settings: { rangeTests: [{ comfortLow: 55, comfortHigh: 67, strainHigh: 69, measuredAt }] } });
    await page.goto('/');
    await page.locator('[data-tab-bar] [data-action="open-history"]').click();
    await expect(page.locator('.history-list').first()).toBeVisible();
    await entrancesEnded(page);
    const look = await page.evaluate(() => {
      const style = (element) => getComputedStyle(element);
      const first = (selector) => document.querySelector(selector);
      const title = first('#history-title > span:first-child');
      const meta = first('#history-title .tab-title-meta');
      const main = first('[data-history-range] [data-history-range-main]');
      const sub = first('[data-history-range] [data-history-range-sub]');
      return {
        title: { text: title.textContent, fontSize: style(title).fontSize, fontWeight: style(title).fontWeight },
        meta: { text: meta.textContent, fontSize: style(meta).fontSize, fontWeight: style(meta).fontWeight, color: style(meta).color },
        main: { text: main.textContent, fontSize: style(main).fontSize, fontWeight: style(main).fontWeight },
        sub: { text: sub.textContent, fontSize: style(sub).fontSize, color: style(sub).color },
        below: sub.getBoundingClientRect().top >= main.getBoundingClientRect().bottom - 1
      };
    });
    expect(look.title).toEqual({ text: '기록', fontSize: '26px', fontWeight: '700' });
    expect(look.meta).toEqual({ text: '테이크 5개', fontSize: '13px', fontWeight: '400', color: 'rgb(78, 89, 104)' });
    expect(look.main).toEqual({ text: '1옥 솔 · G3 ~ 2옥 솔 · G4', fontSize: '26px', fontWeight: '700' });
    expect(look.sub.text).toContain('힘주면 ~');
    expect(look.sub.fontSize).toBe('13px');
    expect(look.below).toBe(true);
  });

  test('puts the note of an empty History in a white plane, and uses only the weights 400, 600 and 700 with no kicker line', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await seedStore(page, library([]));
    await page.goto('/');
    await page.locator('[data-tab-bar] [data-action="open-history"]').click();
    await expect(page.locator('[data-history-empty]')).toBeVisible();
    await entrancesEnded(page);
    const found = await page.evaluate(() => ({
      empty: getComputedStyle(document.querySelector('[data-history-empty]')).backgroundColor,
      title: document.querySelector('#history-title').textContent,
      weights: [...new Set(Array.from(document.querySelectorAll('.app-shell, .app-shell *'), (element) => getComputedStyle(element).fontWeight))].sort(),
      kickers: document.querySelectorAll('.kicker').length
    }));
    expect(found.empty).toBe('rgb(255, 255, 255)');
    expect(found.title).toBe('기록 테이크 0개');
    expect(found.weights.filter((weight) => !['400', '600', '700'].includes(weight))).toEqual([]);
    expect(found.kickers).toBe(0);
  });
});
