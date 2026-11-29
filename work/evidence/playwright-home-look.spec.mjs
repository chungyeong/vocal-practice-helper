import { test, expect } from '@playwright/test';
import { entrancesEnded } from './entrances.mjs';

// Redesign 2026-11 §4 S2 "시안 반영" (redesign-mockups/png/Home.png), read from computed style and layout boxes at
// 390×844 in the light theme (visual language §12-1 over the 시안 colours): the white resume card with its blue button, the quiet empty line that is no field,
// the ways to start as rows with a bare tertiary icon (§12-6), recent songs in one white card of 64 px rows with a
// 48 px source icon well and a plain play triangle, a white tab bar, and no gap left by an empty message line.

const YT = {
  id: 'yt-1', name: '밤양갱', type: 'song',
  source: { kind: 'youtube', videoId: 'dQw4w9WgXcQ', title: '밤양갱', durationSec: 180, blobKey: null },
  segment: { startSec: 40, endSec: 70, sourceDurationSec: 180 }, semitoneShift: 0, tempoRate: 1, loopCount: 3, restSeconds: 2,
  referencePitches: [], sections: [{ id: 's1', name: '후렴', startSec: 40, endSec: 70, memo: '' }], createdAt: 1, updatedAt: 1, lastPracticedAt: 30
};
const FILE = {
  id: 'f-1', name: '너의 모든 순간', type: 'song',
  source: { name: 'a.mp3', mimeType: 'audio/mpeg', durationSec: 120, sizeBytes: 10, decodeStatus: 'ready', blobKey: 'f-1:source' },
  segment: null, semitoneShift: -3, loopCount: 3, restSeconds: 2, referencePitches: [], sections: [], createdAt: 1, updatedAt: 1, lastPracticedAt: 20
};

function seed(page, { templates = [], last = null, recordings = [] } = {}) {
  return page.addInitScript(([templates, last, recordings]) => {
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
      if (last) {
        request.transaction.objectStore('appSettings').put({ id: 'last-practice', templateId: last });
      }
      for (const template of templates) {
        request.transaction.objectStore('templates').put(template);
      }
      for (const recording of recordings) {
        request.transaction.objectStore('recordings').put({
          width: null, height: null, frameRate: null, audioBitrate: 128_000, hasVideo: false, mimeType: 'audio/wav', isFinal: true,
          ...recording, blob: new Blob(['take'], { type: 'audio/wav' })
        });
      }
    });
    request.addEventListener('success', () => request.result.close());
  }, [templates, last, recordings]);
}

// A stored take of the YouTube song over its saved section, sung up a fifth with a gap in the middle (redesign §12-7).
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
function frames(midis) {
  return midis.map((midi, index) => (midi === null
    ? { timestampMs: index * 100, frequencyHz: 0, note: '', cents: 0, confidence: 0, voiced: false }
    : { timestampMs: index * 100, frequencyHz: 440 * 2 ** ((midi - 69) / 12), note: `${NOTE_NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`, cents: 0, confidence: 0.9, voiced: true }));
}
function sectionTake(id, createdAt, section, midis = [60, 62, 64, 65, null, null, 67, 66, 64]) {
  return {
    id, templateId: 'yt-1', createdAt, durationMs: 5_000,
    take: { mode: 'section', section, semitones: 0, tempoRate: 1, source: 'youtube', reference: [], passStartAudioMs: 0 },
    pitchSamples: frames(midis)
  };
}
const HOOK = { startSec: 40, endSec: 70 };

test.use({ colorScheme: 'light' });

// The icon of each start row: its own ground, its ink and the size of the glyph inside it.
const startIcons = (page) => page.locator('.start-row-icon').evaluateAll((all) => all.map((icon) => {
  const style = getComputedStyle(icon);
  const glyph = icon.querySelector('svg').getBoundingClientRect();
  return { background: style.backgroundColor, color: style.color, glyph: Math.round(glyph.width) === Math.round(glyph.height) ? Math.round(glyph.width) : -1 };
}));

test.beforeEach(async ({ page }) => {
  await page.route('https://i.ytimg.com/**', (route) => route.abort());
  await page.setViewportSize({ width: 390, height: 844 });
});

const look = (locator) => locator.evaluate((element) => {
  const style = getComputedStyle(element);
  const box = element.getBoundingClientRect();
  return {
    background: style.backgroundColor, color: style.color, radius: style.borderTopLeftRadius, border: style.borderTopColor,
    borderWidth: style.borderTopWidth, fontSize: style.fontSize, fontWeight: style.fontWeight,
    top: Math.round(box.top), left: Math.round(box.left), width: Math.round(box.width), height: Math.round(box.height), bottom: Math.round(box.bottom)
  };
});

test('draws the resume card white with its blue resume button and the 26 px title line', async ({ page }) => {
  await seed(page, { templates: [YT, FILE], last: 'yt-1' });
  await page.goto('/');
  await expect(page.locator('[data-resume-card]')).toBeVisible();
  await entrancesEnded(page);

  const title = await look(page.locator('#home-title'));
  expect({ fontSize: title.fontSize, fontWeight: title.fontWeight }).toEqual({ fontSize: '26px', fontWeight: '700' });
  const card = await look(page.locator('[data-resume-card]'));
  expect({ background: card.background, color: card.color, radius: card.radius }).toEqual({ background: 'rgb(255, 255, 255)', color: 'rgb(25, 31, 40)', radius: '20px' });
  const button = await look(page.locator('[data-action="resume-practice"]'));
  expect({ background: button.background, color: button.color, height: button.height, radius: button.radius }).toEqual({ background: 'rgb(32, 104, 232)', color: 'rgb(255, 255, 255)', height: 52, radius: '16px' });
  await expect(page.locator('[data-action="resume-practice"] svg')).toHaveCount(1);
  // The card starts right under the 60 px title line: no empty message row opens a gap above it.
  const header = await look(page.locator('.home-screen .tab-header'));
  expect(header.height).toBe(60);
  expect(card.top - header.bottom).toBeGreaterThanOrEqual(0);
  expect(card.top - header.bottom).toBeLessThanOrEqual(10);
});

// Redesign §12-2, icons §12-6: the ways to start are four 64 px rows in one white plane with no drawn edge, each a bare
// 24 px tertiary-ink line icon (no coloured well), a one-line 15 px label and a chevron, divided by hairlines; they
// come after the recent songs.
test('lists the four ways to start as rows in one white plane, each with a bare tertiary icon and no colour well', async ({ page }) => {
  await seed(page, { templates: [YT, FILE], last: 'yt-1' });
  await page.goto('/');
  const rows = page.locator('[data-new-start] .start-row');
  await expect(rows).toHaveCount(4);
  await entrancesEnded(page);
  expect(await page.locator('.start-tile').count()).toBe(0);

  const plane = await look(page.locator('.start-rows'));
  expect({ background: plane.background, radius: plane.radius, border: plane.border }).toEqual({ background: 'rgb(255, 255, 255)', radius: '20px', border: 'rgba(0, 0, 0, 0)' });
  const boxes = [];
  for (let index = 0; index < 4; index += 1) {
    boxes.push(await look(rows.nth(index)));
  }
  for (let index = 0; index < 4; index += 1) {
    expect(boxes[index].height).toBeGreaterThanOrEqual(64);
    expect(boxes[index].width).toBe(plane.width - 2);
    expect({ fontSize: boxes[index].fontSize, fontWeight: boxes[index].fontWeight }).toEqual({ fontSize: '15px', fontWeight: '600' });
    if (index > 0) {
      expect(boxes[index].top).toBeGreaterThanOrEqual(boxes[index - 1].bottom);
    }
  }
  expect(await startIcons(page)).toEqual(Array(4).fill({ background: 'rgba(0, 0, 0, 0)', color: 'rgb(139, 149, 161)', glyph: 24 }));
  // A hairline divides the rows, none above the first.
  const dividers = await page.locator('.start-rows > li').evaluateAll((all) => all.map((item) => getComputedStyle(item).borderTopWidth));
  expect(dividers).toEqual(['0px', '1px', '1px', '1px']);
  await expect(page.locator('.start-row-chevron svg')).toHaveCount(4);
  // The recent songs come first.
  const recent = await look(page.locator('[data-recent-songs]'));
  const start = await look(page.locator('[data-new-start]'));
  expect(start.top).toBeGreaterThan(recent.bottom);
});

// Redesign §12-6: the same bare icons on the empty Home, and the dark theme's tertiary ink.
test('draws the icons of the empty Home bare in tertiary ink', async ({ page }) => {
  await seed(page);
  await page.goto('/');
  await expect(page.locator('[data-new-start] .start-row')).toHaveCount(4);
  await entrancesEnded(page);
  expect(await startIcons(page)).toEqual(Array(4).fill({ background: 'rgba(0, 0, 0, 0)', color: 'rgb(139, 149, 161)', glyph: 24 }));
});

test.describe('dark theme', () => {
  test.use({ colorScheme: 'dark' });

  test('draws the icons of the ways to start bare in the dark tertiary ink', async ({ page }) => {
    await seed(page, { templates: [YT, FILE], last: 'yt-1' });
    await page.goto('/');
    await expect(page.locator('[data-new-start] .start-row')).toHaveCount(4);
    await entrancesEnded(page);
    expect(await startIcons(page)).toEqual(Array(4).fill({ background: 'rgba(0, 0, 0, 0)', color: 'rgb(139, 139, 150)', glyph: 24 }));
  });
});

test('says where to start in a white plane with an icon that looks like no field', async ({ page }) => {
  await seed(page);
  await page.goto('/');
  const empty = page.locator('[data-resume-empty]');
  await expect(empty).toHaveText('곡을 추가하거나 그냥 불러 보세요');
  await entrancesEnded(page);
  const box = await look(empty);
  expect({ background: box.background, borderWidth: box.borderWidth }).toEqual({ background: 'rgb(255, 255, 255)', borderWidth: '0px' });
  await expect(empty.locator('svg')).toHaveCount(1);
  await expect(page.locator('[data-resume-empty] input, input[data-resume-empty]')).toHaveCount(0);
});

test('lists recent songs in one white card of 64 px rows, each with a 48 px source icon well and a plain play triangle', async ({ page }) => {
  await seed(page, { templates: [YT, FILE], last: 'yt-1' });
  await page.goto('/');
  const rows = page.locator('[data-recent-song]');
  await expect(rows).toHaveCount(2);
  await entrancesEnded(page);

  const list = await look(page.locator('.recent-songs .song-list'));
  expect({ background: list.background, radius: list.radius, border: list.border }).toEqual({ background: 'rgb(255, 255, 255)', radius: '20px', border: 'rgba(0, 0, 0, 0)' });
  for (let index = 0; index < 2; index += 1) {
    expect((await look(rows.nth(index))).height).toBe(64);
    const well = await look(rows.nth(index).locator('.song-icon'));
    expect({ background: well.background, width: well.width, height: well.height }).toEqual({ background: 'rgb(242, 244, 246)', width: 48, height: 48 });
    const play = await look(rows.nth(index).locator('.round-play'));
    expect({ background: play.background, color: play.color }).toEqual({ background: 'rgba(0, 0, 0, 0)', color: 'rgb(32, 104, 232)' });
  }
  // The source icon follows the song: the YouTube song shows the video frame, the file song the note.
  await expect(rows.nth(0).locator('.song-icon rect')).toHaveCount(1);
  await expect(rows.nth(1).locator('.song-icon circle')).toHaveCount(2);
  const seeAll = await look(page.locator('.recent-songs [data-action="open-my-songs"]'));
  expect(seeAll.color).toBe('rgb(32, 104, 232)');
});

// Redesign §12-6: only the weights 400, 600 and 700 are used, and no kicker line sits over any title.
for (const [name, seeded] of [['Home', { templates: [YT, FILE], last: 'yt-1' }], ['the empty Home', {}]]) {
  test(`uses only the weights 400, 600 and 700 and draws no kicker line on ${name}`, async ({ page }) => {
    await seed(page, seeded);
    await page.goto('/');
    await expect(page.locator('[data-tab-screen]')).toBeVisible();
    await entrancesEnded(page);
    const weights = await page.evaluate(() => [...new Set(Array.from(document.querySelectorAll('.app-shell, .app-shell *'), (element) => getComputedStyle(element).fontWeight))].sort());
    expect(weights.filter((weight) => !['400', '600', '700'].includes(weight))).toEqual([]);
    expect(await page.locator('.kicker').count()).toBe(0);
  });
}

test('puts the tab bar on white', async ({ page }) => {
  await seed(page);
  await page.goto('/');
  await expect(page.locator('[data-tab-bar]')).toBeVisible();
  expect((await look(page.locator('[data-tab-bar]'))).background).toBe('rgb(255, 255, 255)');
});

test('keeps the empty message line a rendered live region, and shows a message written into it', async ({ page }) => {
  await seed(page);
  await page.goto('/');
  const message = page.locator('.home-message');
  await expect(message).toHaveAttribute('role', 'status');
  const empty = await message.evaluate((element) => ({ boxes: element.getClientRects().length, display: getComputedStyle(element).display, height: element.getBoundingClientRect().height }));
  expect(empty).toEqual({ boxes: 1, display: 'block', height: 0 });

  await message.evaluate((element) => { element.textContent = '곡을 저장하지 못했어요.'; });
  await expect(message).toBeVisible();
  expect((await look(message)).height).toBeGreaterThan(0);
});

// Redesign §12-7 (H5b): the resume card draws the real pitch line of the newest take of its section, a 32 px aria-hidden
// SVG inside the card under the song name, one 2 px round path in the pitch green; the card grows by it only.
for (const [scheme, stroke, ground] of [['light', 'rgb(11, 122, 92)', 'rgb(255, 255, 255)'], ['dark', 'rgb(92, 207, 142)', 'rgb(32, 32, 39)']]) {
  test(`draws the pitch line of the newest take of the resume section on the card (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    const now = Date.now();
    await seed(page, {
      templates: [YT, FILE], last: 'yt-1',
      recordings: [
        sectionTake('hook-old', now - 20_000, HOOK, [60, 61, 62]),
        sectionTake('hook-new', now - 10_000, HOOK),
        sectionTake('other-newest', now - 1_000, { startSec: 100, endSec: 120 }, [50, 80, 55])
      ]
    });
    await page.goto('/');
    const line = page.locator('[data-resume-card] [data-resume-pitch-line]');
    await expect(line).toHaveCount(1);
    await expect(line).toHaveAttribute('data-resume-pitch-line', 'hook-new');
    await entrancesEnded(page);

    const card = await look(page.locator('[data-resume-card]'));
    expect(card.background).toBe(ground);
    const box = await line.evaluate((svg) => {
      const rect = svg.getBoundingClientRect();
      const path = svg.querySelector('path');
      const style = getComputedStyle(path);
      return {
        top: rect.top, left: rect.left, width: rect.width, height: rect.height, ariaHidden: svg.getAttribute('aria-hidden'), paths: svg.querySelectorAll('path').length,
        stroke: style.stroke, strokeWidth: style.strokeWidth, cap: style.strokeLinecap, fill: style.fill, d: path.getAttribute('d')
      };
    });
    expect(box.height).toBe(32);
    expect(box.ariaHidden).toBe('true');
    expect(box.paths).toBe(1);
    expect(box.stroke).toBe(stroke);
    expect(box.strokeWidth).toBe('2px');
    expect(box.cap).toBe('round');
    expect(box.fill).toBe('none');
    // One gap in the take: two parts in the one path.
    expect(box.d.match(/M/g)).toHaveLength(2);
    // Full card content width (the card's 18 px padding on both sides), inside the card, under the song name and above the button.
    expect(Math.round(box.left)).toBe(card.left + 18);
    expect(Math.round(box.width)).toBe(card.width - 36);
    expect(box.top).toBeGreaterThanOrEqual(card.top);
    expect(box.top + box.height).toBeLessThanOrEqual(card.bottom);
    const name = await look(page.locator('[data-resume-name]'));
    const button = await look(page.locator('[data-action="resume-practice"]'));
    expect(box.top).toBeGreaterThanOrEqual(name.bottom);
    expect(box.top + box.height).toBeLessThanOrEqual(button.top);

    // Only the line makes the card taller.
    await line.evaluate((svg) => svg.remove());
    const bare = await look(page.locator('[data-resume-card]'));
    expect(card.height - bare.height).toBeGreaterThanOrEqual(32);
    expect(card.height - bare.height).toBeLessThanOrEqual(44);
  });
}

test('draws no line and keeps the card height without a take of the resume section', async ({ page }) => {
  await seed(page, { templates: [YT, FILE], last: 'yt-1', recordings: [sectionTake('verse', Date.now(), { startSec: 100, endSec: 120 }), sectionTake('one-frame', Date.now() - 5, HOOK, [null, 62, null])] });
  await page.goto('/');
  await expect(page.locator('[data-resume-card]')).toBeVisible();
  await entrancesEnded(page);
  await page.waitForTimeout(300);
  await expect(page.locator('[data-resume-pitch-line]')).toHaveCount(0);
  const children = await page.locator('[data-resume-card] > *').evaluateAll((all) => all.map((child) => child.tagName.toLowerCase()));
  expect(children).toEqual(['strong', 'p', 'button']);
});
