import { test, expect } from '@playwright/test';
import { Buffer } from 'node:buffer';
import { historyCopy, libraryCopy } from '../../src/i18n/catalog.ts';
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
      transaction.objectStore('appSettings').put({ id: 'app-settings', onboardingCompleted: true });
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

test.describe('the History tab', () => {
  test('is the third tab with the count of all takes, day groups from newest, rows with song, section, key and spots', async ({ page }) => {
    const library = mixedLibrary();
    await seedStore(page, library);
    await page.goto('/');
    await expect(page.locator('[data-tab-bar] button')).toHaveCount(3);
    await page.locator('[data-tab-bar] [data-action="open-history"]').click();

    await expect(currentView(page)).toHaveAttribute('data-view', 'history');
    await expect(page.locator('[data-history-title]')).toHaveText(`${libraryCopy('ko').historyTab} ${libraryCopy('ko').takeCount(5)}`);
    await expect(page.locator('[data-action="open-history"]')).toHaveAttribute('aria-current', 'page');
    const days = await page.locator('.history-day').allTextContents();
    expect(days.slice(0, 3)).toEqual(['오늘', '어제', '3일 전']);
    const first = rows(page).first();
    await expect(first.locator('.history-first')).toContainText('A long song name');
    const record = library.recordings.find((entry) => entry.id === 'today');
    const spots = reviewTake({ id: record.id, createdAt: record.createdAt, templateId: record.templateId, take: record.take, pitchSamples: record.pitchSamples }).spotCount;
    expect(spots).toBeGreaterThan(0);
    await expect(first.locator('.history-second')).toHaveText(`Chorus · 원키 · ${historyCopy('ko').spots(spots)}`);
    const quiet = library.recordings.find((entry) => entry.id === 'yesterday');
    await expect(rows(page).nth(1).locator('.history-second')).toHaveText(`Chorus · 원키 · ${historyCopy('ko').spots(reviewTake({ id: quiet.id, createdAt: quiet.createdAt, templateId: quiet.templateId, take: quiet.take, pitchSamples: quiet.pitchSamples }).spotCount)}`);
    await expect(first.locator('.history-time')).toHaveText(/^\d\d:\d\d$/);
    await expect(rows(page).nth(2).locator('.history-second')).toHaveText('Chorus · 원키 · 기준선 없음');
    await expect(rows(page).nth(3).locator('.history-first')).toHaveText('그냥 불러 보기');
    await expect(rows(page).nth(3).locator('.history-second')).toHaveText('그냥 불러 보기 · 0:42');
    await expect(rows(page).nth(4).locator('.history-first')).toHaveText('지운 곡');
    await expect(rows(page).nth(4).locator('.history-second')).toHaveText('곡 전체 · 1:05');
    // No banner on the tab: the ad area of Home is not reserved here.
    await expect(page.locator('[data-ad-slot], .ad-banner')).toHaveCount(0);
  });

  test('opens a section take full screen and a free take on the result page, and back returns to History each time', async ({ page }) => {
    await seedStore(page, mixedLibrary());
    await page.goto('/');
    await page.locator('[data-tab-bar] [data-action="open-history"]').click();

    await rows(page).first().click();
    await expect(currentView(page)).toHaveAttribute('data-view', 'take-review');
    await page.locator('.notebook-header [data-action]').first().click();
    await expect(currentView(page)).toHaveAttribute('data-view', 'history');

    await page.locator('[data-history-row][data-recording-id="free"]').click();
    await expect(currentView(page)).toHaveAttribute('data-view', 'result-audio');
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('vocaldrill:back')));
    await expect(currentView(page)).toHaveAttribute('data-view', 'history');

    await page.evaluate(() => window.dispatchEvent(new CustomEvent('vocaldrill:back')));
    await expect(currentView(page)).toHaveAttribute('data-view', 'home');
  });

  test('says a take that cannot be played is unreadable, keeps History and its list, and opens the others', async ({ page }) => {
    const now = Date.now();
    await seedStore(page, library([
      sectionTake('fine', now - 60_000),
      { id: 'broken', templateId: null, createdAt: now - 120_000, durationMs: 4_000, take: FREE, pitchSamples: [], emptyBlob: true }
    ]));
    await page.goto('/');
    await page.locator('[data-tab-bar] [data-action="open-history"]').click();
    await expect(rows(page)).toHaveCount(2);

    await page.locator('[data-history-row][data-recording-id="broken"]').click();

    await expect(page.locator('.history-message')).toHaveText(/\S/);
    await expect(currentView(page)).toHaveAttribute('data-view', 'history');
    await expect(rows(page)).toHaveCount(2);
    await page.locator('[data-history-row][data-recording-id="fine"]').click();
    await expect(currentView(page)).toHaveAttribute('data-view', 'take-review');
  });

  test('says there are no takes yet, with where to make one', async ({ page }) => {
    await seedStore(page, library([]));
    await page.goto('/');
    await page.locator('[data-tab-bar] [data-action="open-history"]').click();

    await expect(page.locator('[data-history-empty]')).toContainText(historyCopy('ko').empty);
    await expect(page.locator('[data-history-empty]')).toContainText(historyCopy('ko').emptyHint);
    await expect(page.locator('[data-history-title]')).toHaveText(`${libraryCopy('ko').historyTab} ${libraryCopy('ko').takeCount(0)}`);
  });

  test('shows the first 100 takes and 100 more with "more", counting every take in the title', async ({ page }) => {
    const now = Date.now();
    const many = Array.from({ length: 230 }, (_, index) => ({ id: `t${index}`, templateId: null, createdAt: now - index * 60_000, durationMs: 5_000, take: FREE, pitchSamples: [] }));
    await seedStore(page, library(many));
    await page.goto('/');
    await page.locator('[data-tab-bar] [data-action="open-history"]').click();

    await expect(rows(page)).toHaveCount(100);
    await expect(page.locator('[data-history-title]')).toHaveText(`${libraryCopy('ko').historyTab} ${libraryCopy('ko').takeCount(230)}`);
    await page.locator('[data-action="history-more"]').click();
    await expect(rows(page)).toHaveCount(200);
    await page.locator('[data-action="history-more"]').click();
    await expect(rows(page)).toHaveCount(230);
    await expect(page.locator('[data-action="history-more"]')).toHaveCount(0);
  });

  for (const [locale, languages] of LOCALES) {
    test(`keeps the tabs, the title and every row on one line at 320 px in ${locale}`, async ({ page }) => {
      await page.addInitScript((value) => {
        Object.defineProperty(navigator, 'languages', { configurable: true, get: () => value });
      }, languages);
      await seedStore(page, mixedLibrary());
      await page.setViewportSize({ width: 320, height: 700 });
      await page.goto('/');
      await expect(page.locator('[data-tab-bar] button')).toHaveCount(3);
      await page.locator('[data-tab-bar] [data-action="open-history"]').click();
      await expect(rows(page)).toHaveCount(5);

      const problems = await page.evaluate(() => {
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
        // The name of a song ellipsizes by the spec; everything the app writes must stay whole on one line.
        for (const element of document.querySelectorAll('[data-history-title] > span:first-child, [data-history-title] .tab-title-meta, .history-day, .history-second, .history-time, .tab-button span, .history-first:not([data-user-copy])')) {
          if (lineCount(element) > 1 || element.scrollWidth > element.clientWidth + 1) {
            found.push(`${element.className || element.tagName} takes ${lineCount(element)} lines or is cut: ${element.textContent.trim()}`);
          }
        }
        for (const element of document.querySelectorAll('.history-first[data-user-copy]')) {
          if (lineCount(element) > 1) {
            found.push(`the song name takes ${lineCount(element)} lines`);
          }
        }
        return found;
      });
      expect(problems).toEqual([]);
    });
  }
});
