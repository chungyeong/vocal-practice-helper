import { test, expect } from '@playwright/test';
import { entrancesEnded } from './entrances.mjs';
import { barBottom, bottomGapProblems } from './bottom-inset.mjs';
import { stepUntil } from './sheet-steppers.mjs';
import { openSavedWarmup, SAVED_WARMUP } from './saved-warmup.mjs';
import { Buffer } from 'node:buffer';
import { practicePassLabel, practiceRestLabel, practiceRuntimeMessage, practiceScreenCopy, uiFeedbackMessage } from '../../src/i18n/catalog.ts';

// Redesign 2026-11 §5-1 "R1-1 구현 기준", §5-2 and §10 R1 "360×800에서 연습 화면 스크롤 0, 트랜스포트·레인이 항상
// 보임": in every practice state the page fits the screen without scrolling, the lane keeps at least 200 px
// (300 px at 360×800), the media area stays within 96 px and the transport within 88 px at the bottom of the
// screen with 44 px controls; the longest copy of every locale fits the transport and S4a at 320 px; one
// screen never mixes note notations.

const VIEWPORTS = [[360, 800], [390, 844], [412, 915], [360, 700], [360, 640], [360, 568], [320, 568]];
const LOCALES = ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'];

/**
 * Redesign §4 R1-5: a fresh profile opens on onboarding, and these tests start on Home, so the first load finds
 * onboarding finished (and any other settings given). The store is created as the app creates it, the settings
 * record put in the same upgrade, before the app opens it; a later load finds the store and changes nothing. A test
 * may add settings to its beforeEach's: both scripts run before the upgrade does.
 */
function seedSettings(page, settings = {}, templates = []) {
  return page.addInitScript(([extra, extraTemplates]) => {
    // A browser back past the app lands on about:blank, which has no store.
    if (location.protocol === 'about:') {
      return;
    }
    if (window.__seededSettings) {
      Object.assign(window.__seededSettings, extra);
      window.__seededTemplates.push(...extraTemplates);
      return;
    }
    const record = { id: 'app-settings', onboardingCompleted: true, ...extra };
    window.__seededSettings = record;
    window.__seededTemplates = [...extraTemplates];
    const request = indexedDB.open('vocal-practice-helper', 3);
    request.addEventListener('upgradeneeded', () => {
      const database = request.result;
      for (const [name, keyPath] of [['templates', 'id'], ['blobs', 'key'], ['recordings', 'id'], ['activeRecordings', 'id'], ['appSettings', 'id']]) {
        database.createObjectStore(name, { keyPath });
      }
      request.transaction.objectStore('recordings').createIndex('byTemplateId', 'templateId');
      database.createObjectStore('recordingChunks', { keyPath: 'id' }).createIndex('byRecordingId', 'recordingId');
      request.transaction.objectStore('appSettings').put(record);
      for (const template of window.__seededTemplates) {
        request.transaction.objectStore('templates').put(template);
      }
    });
    request.addEventListener('success', () => request.result.close());
  }, [settings, templates]);
}

test.beforeEach(async ({ page }) => {
  await seedSettings(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => ['ko-KR'] });
  });
});

/** A mono float WAV of consecutive tones, so the local analysis finds one reference note per tone. */
function createMelodyWav(frequenciesHz, secondsPerNote = 1.5) {
  const sampleRate = 8_000;
  const samples = Math.round(sampleRate * secondsPerNote * frequenciesHz.length);
  const wav = Buffer.alloc(44 + samples * 4);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + samples * 4, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(3, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 4, 28);
  wav.writeUInt16LE(4, 32);
  wav.writeUInt16LE(32, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(samples * 4, 40);
  for (let index = 0; index < samples; index += 1) {
    const timeSec = index / sampleRate;
    const frequencyHz = frequenciesHz[Math.min(frequenciesHz.length - 1, Math.floor(timeSec / secondsPerNote))];
    wav.writeFloatLE(0.35 * Math.sin(2 * Math.PI * frequencyHz * timeSec), 44 + index * 4);
  }
  return wav;
}

const MELODY = { name: 'melody.wav', mimeType: 'audio/wav', buffer: createMelodyWav([220, 247, 262, 294]) };
// A 60 s melody: one pass of it outlasts the layout checks of a recording take, so the take still records after them.
const LONG_MELODY = { name: 'long-melody.wav', mimeType: 'audio/wav', buffer: createMelodyWav([220, 247, 262, 294], 15) };

/** A mono float WAV of silence: the automatic analysis finds no note in it, so the song stays without a reference. */
const SILENCE = { name: 'silence.wav', mimeType: 'audio/wav', buffer: createMelodyWav([0], 6) };

/** The reference events stored for every song, read from the app's own store. */
function storedReferenceCounts(page) {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('vocal-practice-helper');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const all = request.result.transaction('templates', 'readonly').objectStore('templates').getAll();
      all.onerror = () => reject(all.error);
      all.onsuccess = () => {
        request.result.close();
        resolve(all.result.filter((template) => template.type === 'song').map((template) => template.referencePitches?.length ?? 0));
      };
    };
  }));
}

/**
 * Adds a song from the Home file tile (redesign §4 R1-4); Practice opens at once and makes its reference
 * automatically. With `analysed` the reference is waited for: the melody's notes, or the silence's gaps only.
 */
async function createSongPractice(page, { source = MELODY, analysed = false } = {}) {
  await page.goto('/');
  await page.locator('[data-song-file-input]').setInputFiles(source);
  await expect(page.locator('[data-practice-screen]')).toBeVisible();
  if (analysed) {
    await expect.poll(async () => (await storedReferenceCounts(page)).every((count) => count > 0), { timeout: 20_000 }).toBe(true);
  }
}

async function createWarmupPractice(page) {
  await seedSettings(page, {}, [SAVED_WARMUP]);
  await page.goto('/');
  await openSavedWarmup(page);
  await expect(page.locator('[data-practice-screen]')).toBeVisible();
}

async function waitForMicrophone(page) {
  await expect(page.locator('[data-microphone-gate]')).toHaveCount(0, { timeout: 15_000 });
  await expect(page.locator('[data-action="toggle-playback"]')).toBeEnabled();
}

async function openSheet(page, action, sheet) {
  await page.locator(`[data-action="${action}"]`).click();
  await expect(page.locator(`[data-sheet-layer="${sheet}"]`)).toBeVisible();
  await entrancesEnded(page);
}

async function closeSheet(page) {
  await page.locator('[data-sheet-layer]:not([hidden]) .sheet-close').click();
  await expect(page.locator('[data-sheet-layer]:not([hidden])')).toHaveCount(0);
}

/** Lays the page out at the current viewport; works under an installed, paused clock, which holds animation frames. */
function settle(page) {
  return page.evaluate(() => document.documentElement.getBoundingClientRect().height);
}

/**
 * Every rule of the practice layout the current state breaks at the current viewport. Free sing has no media area
 * (redesign §4 R1-4): `media: false` asserts there is none; every other practice has one of at most 96 px.
 */
function practiceLayoutProblems(page, { media: hasMedia = true } = {}) {
  return page.evaluate((expectMedia) => {
    const problems = [];
    const box = (selector) => document.querySelector(selector)?.getBoundingClientRect() ?? null;
    const scroller = document.scrollingElement;
    if (scroller.scrollHeight > innerHeight) {
      problems.push(`the page scrolls: ${scroller.scrollHeight} px in a ${innerHeight} px screen`);
    }
    if (scroller.scrollWidth > innerWidth) {
      problems.push(`the page is ${scroller.scrollWidth} px wide in a ${innerWidth} px screen`);
    }
    const lane = box('[data-practice-lane]');
    const minimumLane = innerWidth === 360 && innerHeight === 800 ? 300 : 200;
    if (!lane || lane.height < minimumLane) {
      problems.push(`the lane is ${lane?.height.toFixed(1)} px high, below ${minimumLane} px`);
    }
    const media = box('[data-practice-media]');
    if (!expectMedia) {
      if (media) {
        problems.push('free sing shows a media area');
      }
    } else if (!media || media.height > 96) {
      problems.push(`the media area is ${media?.height.toFixed(1)} px high`);
    }
    const transport = box('[data-practice-transport]');
    if (!transport) {
      problems.push('there is no transport');
      return problems;
    }
    if (transport.height > 88) {
      problems.push(`the transport is ${transport.height.toFixed(1)} px high`);
    }
    if (transport.top < 0 || Math.abs(transport.bottom - innerHeight) > 0.5) {
      problems.push(`the transport spans ${transport.top.toFixed(1)}–${transport.bottom.toFixed(1)} px, not the bottom of a ${innerHeight} px screen`);
    }
    if (lane && (lane.top < 0 || lane.bottom > transport.top + 0.5)) {
      problems.push(`the lane spans ${lane.top.toFixed(1)}–${lane.bottom.toFixed(1)} px, not fully above the transport at ${transport.top.toFixed(1)} px`);
    }
    // The status line is one visible line between the lane and the transport.
    const statusLine = document.querySelector('.practice-screen > .practice-message');
    const status = statusLine?.getBoundingClientRect();
    if (!statusLine || !status || status.height < 1 || getComputedStyle(statusLine).visibility === 'hidden') {
      problems.push('the status line is not shown');
    } else if (lane && (status.top < lane.bottom - 0.5 || status.bottom > transport.top + 0.5)) {
      problems.push(`the status line spans ${status.top.toFixed(1)}–${status.bottom.toFixed(1)} px, not between the lane end ${lane.bottom.toFixed(1)} px and the transport at ${transport.top.toFixed(1)} px`);
    }
    // The microphone gate and the rest display stay inside the lane.
    for (const selector of ['[data-microphone-gate]', '[data-rest-countdown]:not([hidden])']) {
      const overlay = box(selector);
      if (overlay && lane && (overlay.top < lane.top - 0.5 || overlay.bottom > lane.bottom + 0.5 || overlay.left < lane.left - 0.5 || overlay.right > lane.right + 0.5)) {
        problems.push(`${selector} [${overlay.left.toFixed(1)}, ${overlay.top.toFixed(1)}, ${overlay.right.toFixed(1)}, ${overlay.bottom.toFixed(1)}] leaves the lane [${lane.left.toFixed(1)}, ${lane.top.toFixed(1)}, ${lane.right.toFixed(1)}, ${lane.bottom.toFixed(1)}]`);
      }
    }
    const reaches = (hit) => (hit ? `${hit.tagName.toLowerCase()}.${hit.className}` : 'nothing');
    // Without an open sheet nothing covers the transport or the lane: a tap at the centre of each reaches it.
    if (!document.querySelector('[data-sheet-layer]:not([hidden])')) {
      for (const control of document.querySelectorAll('[data-practice-transport] button')) {
        const { left, top, width, height } = control.getBoundingClientRect();
        const hit = document.elementFromPoint(left + width / 2, top + height / 2);
        if (hit?.closest('button') !== control) {
          problems.push(`a tap on ${control.dataset.action} reaches ${reaches(hit)}`);
        }
      }
      if (lane) {
        const hit = document.elementFromPoint(lane.left + lane.width / 2, lane.top + lane.height / 2);
        if (!hit?.closest('[data-practice-lane]')) {
          problems.push(`a tap at the lane centre reaches ${reaches(hit)}`);
        }
      }
    }
    for (const control of document.querySelectorAll('[data-practice-transport] button')) {
      const { width, height } = control.getBoundingClientRect();
      if (Math.round(width * 64) / 64 < 44 || Math.round(height * 64) / 64 < 44) {
        problems.push(`${control.dataset.action} is ${width.toFixed(1)}×${height.toFixed(1)} px`);
      }
    }
    const openSheet = document.querySelector('[data-sheet-layer]:not([hidden]) [data-sheet]');
    const sheet = openSheet?.getBoundingClientRect();
    if (sheet && (sheet.top < 0 || sheet.bottom > innerHeight + 0.5 || sheet.left < 0 || sheet.right > innerWidth + 0.5)) {
      problems.push(`the open sheet [${sheet.left.toFixed(1)}, ${sheet.top.toFixed(1)}, ${sheet.right.toFixed(1)}, ${sheet.bottom.toFixed(1)}] leaves the screen`);
    }
    if (openSheet) {
      // Redesign §4 R1-6: the close button and, in the range sheet while no saved section is the current range, the
      // save row with its limit notice show at once, without scrolling: the save row stays at the sheet's bottom and
      // only the content above it scrolls in the sheet body. §5-5: a failure said while a sheet is open shows on the
      // sheet's own failure line, also at once.
      const hits = (element) => {
        const { left, top, width, height } = element.getBoundingClientRect();
        const hit = document.elementFromPoint(left + width / 2, top + height / 2);
        return hit === element || element.contains(hit) ? null : reaches(hit);
      };
      const close = openSheet.querySelector('.sheet-close');
      const closeMiss = close ? hits(close) : 'no close button';
      if (closeMiss) {
        problems.push(`a tap on the sheet's close button reaches ${closeMiss}`);
      }
      const body = openSheet.querySelector('.sheet-body');
      if (body && body.scrollWidth > body.clientWidth + 0.5) {
        problems.push(`the sheet body scrolls sideways: ${body.scrollWidth} px in ${body.clientWidth} px`);
      }
      if (openSheet.dataset.sheet === 'range' && !openSheet.querySelector('[data-section-chips] [aria-pressed="true"]')) {
        const row = openSheet.querySelector('[data-section-save]');
        const parts = row ? Array.from(row.querySelectorAll('[data-sheet-control="section-new-name"], [data-action="save-section"], [data-section-limit]')) : [];
        if (!row || row.hidden || row.getBoundingClientRect().height < 1 || parts.length === 0) {
          problems.push('the range sheet shows no save row');
        }
        for (const part of parts) {
          const miss = hits(part);
          if (miss) {
            problems.push(`a tap on the save row's ${part.dataset.sheetControl ?? 'limit notice'} reaches ${miss}`);
          }
        }
        const footerBox = row?.parentElement?.getBoundingClientRect();
        const bodyBox = body?.getBoundingClientRect();
        if (row && footerBox && bodyBox && row.getBoundingClientRect().height >= 1 && Math.abs(footerBox.bottom - bodyBox.bottom) > 1) {
          problems.push(`the save row's footer ends at ${footerBox.bottom.toFixed(1)} px, not at the sheet body's bottom ${bodyBox.bottom.toFixed(1)} px`);
        }
      }
      for (const line of openSheet.querySelectorAll('[data-failure-line]')) {
        const text = (line.textContent ?? '').trim();
        const miss = !line.hidden && text !== '' ? hits(line) : null;
        if (miss) {
          problems.push(`a tap on the sheet's failure line "${text.slice(0, 40)}" reaches ${miss}`);
        }
      }
    }
    return problems;
  }, hasMedia);
}

async function problemsAtEveryViewport(page, state, options = {}) {
  const problems = [];
  for (const [width, height] of VIEWPORTS) {
    await page.setViewportSize({ width, height });
    await settle(page);
    problems.push(...(await practiceLayoutProblems(page, options)).map((problem) => `${state} ${width}×${height}: ${problem}`));
  }
  return problems;
}

test('fits a song with a reference, its S4a and its range sheet in every viewport', async ({ page }) => {
  await createSongPractice(page, { analysed: true });
  await waitForMicrophone(page);
  await expect(page.locator('[data-reference-estimate-badge]')).toBeVisible();
  await page.locator('[data-action="toggle-playback"]').click();
  const block = page.locator('[data-reference-blocks] [data-reference-block]').first();
  await expect(block).toBeAttached({ timeout: 10_000 });
  await expect(block).toBeVisible();
  // A painted block: not transparent and filled. Blocks are redrawn every frame, so the
  // style is read from the block that is attached at that moment, not a resolved handle.
  await expect.poll(() => page.evaluate(() => {
    const rect = document.querySelector('[data-reference-blocks] [data-reference-block]');
    if (!rect) return null;
    const style = getComputedStyle(rect);
    return { opacity: Number(style.opacity) > 0.2, filled: style.fill !== 'none' && Number(style.fillOpacity) > 0.2 };
  })).toEqual({ opacity: true, filled: true });
  const problems = await problemsAtEveryViewport(page, 'song with reference');

  await openSheet(page, 'open-practice-settings', 'practice-settings');
  problems.push(...(await problemsAtEveryViewport(page, 'S4a open')));
  // The sheet leaves playback running (redesign §5-1 R1-1).
  await expect(page.locator('[data-action="toggle-playback"]')).toHaveAttribute('data-playback-state', 'playing');
  await closeSheet(page);

  await openSheet(page, 'open-range-sheet', 'range');
  problems.push(...(await problemsAtEveryViewport(page, 'range sheet open')));
  expect(problems).toEqual([]);
});

async function chooseLanguage(page, locale) {
  await page.goto('/');
  await page.locator('[data-action="open-settings"]').click();
  await page.locator(`[data-language-option="${locale}"]`).click();
  await expect(page.locator('html')).toHaveAttribute('lang', locale);
}

/**
 * Every way the estimate badge leaves its place (redesign §5-1 R1-1): it sits in the heading's first row beside
 * the large note, inside the lane's content box, unclipped, and covers neither the chart nor an axis label.
 */
function estimateBadgeProblems(page) {
  return page.evaluate(() => {
    const problems = [];
    const lane = document.querySelector('[data-practice-lane]');
    const badgeElement = lane.querySelector('[data-reference-estimate-badge]');
    if (!badgeElement) {
      return ['there is no estimate badge'];
    }
    const badge = badgeElement.getBoundingClientRect();
    const note = lane.querySelector('[data-live-note]').getBoundingClientRect();
    const rect = (box) => `[${box.left.toFixed(1)}, ${box.top.toFixed(1)}, ${box.right.toFixed(1)}, ${box.bottom.toFixed(1)}]`;
    const overlaps = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
    if (badge.top >= note.bottom || badge.bottom <= note.top || badge.left < note.right - 0.5) {
      problems.push(`the badge ${rect(badge)} is not beside the note ${rect(note)}`);
    }
    const laneStyle = getComputedStyle(lane);
    const laneBox = lane.getBoundingClientRect();
    const contentLeft = laneBox.left + parseFloat(laneStyle.borderLeftWidth) + parseFloat(laneStyle.paddingLeft);
    const contentRight = laneBox.right - parseFloat(laneStyle.borderRightWidth) - parseFloat(laneStyle.paddingRight);
    if (badge.left < contentLeft - 0.5 || badge.right > contentRight + 0.5) {
      problems.push(`the badge ${rect(badge)} leaves the lane content box [${contentLeft.toFixed(1)}, ${contentRight.toFixed(1)}]`);
    }
    if (badgeElement.scrollWidth > badgeElement.clientWidth + 0.5) {
      problems.push(`the badge text ${badgeElement.scrollWidth} px is clipped in ${badgeElement.clientWidth} px`);
    }
    const chart = lane.querySelector('[data-lane-chart-box]').getBoundingClientRect();
    if (overlaps(badge, chart)) {
      problems.push(`the badge ${rect(badge)} covers the chart ${rect(chart)}`);
    }
    for (const label of lane.querySelectorAll('[data-pitch-axis] text')) {
      const box = label.getBoundingClientRect();
      if (overlaps(badge, box)) {
        problems.push(`the badge ${rect(badge)} covers the axis label "${label.textContent}" ${rect(box)}`);
      }
    }
    return problems;
  });
}

test('keeps the estimate badge beside the note and off the chart and its axis at 320, 360 and 412 px in Korean and Spanish', async ({ page }) => {
  test.setTimeout(90_000);
  const problems = [];
  for (const locale of ['ko', 'es']) {
    await chooseLanguage(page, locale);
    await createSongPractice(page, { analysed: true });
    await expect(page.locator('[data-reference-estimate-badge]')).toBeVisible();
    for (const width of [320, 360, 412]) {
      await page.setViewportSize({ width, height: 800 });
      await settle(page);
      problems.push(...(await estimateBadgeProblems(page)).map((problem) => `${locale} ${width} px: ${problem}`));
    }
  }
  expect(problems).toEqual([]);
});

// Redesign §4 R1-4: a song opened without a reference is analysed at once; a song whose analysis finds no note
// (silence) is shown as one without a reference.
test('fits a song without a reference in every viewport', async ({ page }) => {
  await createSongPractice(page, { source: SILENCE, analysed: true });
  await waitForMicrophone(page);
  await expect(page.locator('[data-reference-curve]')).toHaveCount(0);
  await expect(page.locator('[data-reference-blocks] [data-reference-block]')).toHaveCount(0);
  await expect(page.locator('[data-reference-estimate-badge]')).toHaveCount(0);

  expect(await problemsAtEveryViewport(page, 'song without reference')).toEqual([]);
});

// Redesign 2026-11 §5-5 "R1-3 구현 기준": the A/B row keeps the media area within 96 px (checked above in every
// state), and each range handle has a 44 × 44 px hit area that is not clipped at the song start or end and takes
// no touch scrolling, so a touch drag is neither scrolled away nor cancelled.
function rangeHandleProblems(page) {
  return page.evaluate(() => {
    const problems = [];
    const track = document.querySelector('[data-practice-range-track]')?.getBoundingClientRect();
    const media = document.querySelector('[data-practice-media]')?.getBoundingClientRect();
    if (!track || !media) {
      return ['there is no range track'];
    }
    for (const edge of ['start', 'end']) {
      const handle = document.querySelector(`[data-range-handle="${edge}"]`);
      const box = handle?.getBoundingClientRect();
      if (!handle || !box) {
        problems.push(`there is no ${edge} handle`);
        continue;
      }
      if (Math.round(box.width * 64) / 64 < 44 || Math.round(box.height * 64) / 64 < 44) {
        problems.push(`the ${edge} handle is ${box.width.toFixed(1)}×${box.height.toFixed(1)} px`);
      }
      if (box.left < 0 || box.right > innerWidth + 0.5 || box.top < media.top - 0.5 || box.bottom > media.bottom + 0.5) {
        problems.push(`the ${edge} handle [${box.left.toFixed(1)}, ${box.top.toFixed(1)}, ${box.right.toFixed(1)}, ${box.bottom.toFixed(1)}] leaves the screen or the media area`);
      }
      // The whole song: the start handle covers the track's start and the end handle its end.
      const edgeX = edge === 'start' ? track.left : track.right;
      if (edgeX < box.left - 0.5 || edgeX > box.right + 0.5) {
        problems.push(`the ${edge} handle [${box.left.toFixed(1)}, ${box.right.toFixed(1)}] does not cover its edge at ${edgeX.toFixed(1)} px`);
      }
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      if (hit !== handle) {
        problems.push(`a press at the centre of the ${edge} handle reaches ${hit ? `${hit.tagName.toLowerCase()}.${hit.className}` : 'nothing'}`);
      } else if (getComputedStyle(hit).touchAction !== 'none') {
        problems.push(`the ${edge} handle has touch-action ${getComputedStyle(hit).touchAction}`);
      }
    }
    // The A and B labels stay on one line with room to spare for wider fonts.
    for (const button of document.querySelectorAll('[data-action="tap-range-start"], [data-action="tap-range-end"]')) {
      const range = document.createRange();
      range.selectNodeContents(button);
      const text = range.getBoundingClientRect().width;
      const style = getComputedStyle(button);
      const room = button.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight);
      if (room - text < 12) {
        problems.push(`${button.dataset.action} "${button.textContent}" has ${(room - text).toFixed(1)} px spare`);
      }
      if (button.getBoundingClientRect().height < 44) {
        problems.push(`${button.dataset.action} is ${button.getBoundingClientRect().height.toFixed(1)} px high`);
      }
    }
    return problems;
  });
}

test('gives each range handle a whole 44 px hit area without touch scrolling at the song start and end, and the A/B row room, in every viewport', async ({ page }) => {
  await createSongPractice(page);
  await waitForMicrophone(page);
  const problems = [];
  for (const [width, height] of VIEWPORTS) {
    await page.setViewportSize({ width, height });
    await settle(page);
    problems.push(...(await rangeHandleProblems(page)).map((problem) => `${width}×${height}: ${problem}`));
  }
  expect(problems).toEqual([]);
});

test('fits the practice failure line with the A/B notice in every viewport and locale', async ({ page }) => {
  test.setTimeout(90_000);
  const problems = [];
  for (const locale of LOCALES) {
    await chooseLanguage(page, locale);
    await page.locator('[data-action="open-library"]').first().click();
    await page.locator('[data-song-file-input]').setInputFiles(MELODY);
    await waitForMicrophone(page);
    await page.setViewportSize({ width: 360, height: 800 });
    await page.locator('[data-action="toggle-playback"]').click();
    const tapStart = page.locator('[data-action="tap-range-start"]');
    await expect(tapStart).toBeEnabled();
    // A then B at once: B leaves less than 0.5 s after the new start, so the range stays and the notice shows.
    await tapStart.click();
    await page.locator('[data-action="tap-range-end"]').click();
    await expect(page.locator('[data-practice-failure]')).toBeVisible();
    await page.locator('[data-action="toggle-playback"]').click();
    problems.push(...await problemsAtEveryViewport(page, `${locale} failure line`));
    await page.setViewportSize({ width: 360, height: 800 });
  }
  expect(problems).toEqual([]);
});

test('fits the microphone gate in the lane in every viewport', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { configurable: true, value: () => new Promise(() => {}) });
  });
  await createSongPractice(page);
  await expect(page.locator('[data-practice-lane] [data-microphone-gate]')).toBeVisible();
  await expect(page.locator('[data-action="toggle-playback"]')).toBeDisabled();

  expect(await problemsAtEveryViewport(page, 'microphone gate')).toEqual([]);
});

test('fits a warm-up, its rest between passes and its S4a in every viewport', async ({ page }) => {
  test.setTimeout(90_000);
  await seedSettings(page, {}, [SAVED_WARMUP]);
  await page.clock.install();
  await page.goto('/');
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
  // The saved warm-up: three passes with a 2 s rest (redesign §4 R1-4).
  await openSavedWarmup(page);
  await waitForMicrophone(page);
  await expect(page.locator('[data-action="open-range-sheet"]')).toHaveCount(0);
  const problems = await problemsAtEveryViewport(page, 'warm-up');

  await page.locator('[data-action="toggle-playback"]').click();
  await expect.poll(async () => {
    await page.clock.fastForward(1);
    return page.locator('[data-target-note]').textContent();
  }, { intervals: [1], timeout: 10_000 }).toBe('1옥 도 · C3');
  // The first pass plays 11.25 s; its 2 s rest follows.
  await page.clock.fastForward(12_300);
  const rest = page.locator('[data-practice-lane] [data-rest-countdown]');
  await expect(rest).toBeVisible();
  await expect(rest.locator('[data-rest-label]')).toHaveText(/^2\/3회 · 다음 시작까지 [1-2]$/);
  await expect(rest.locator('[data-rest-first-note]')).toHaveText('1옥 도 · C3');
  problems.push(...(await problemsAtEveryViewport(page, 'warm-up rest')));

  await openSheet(page, 'open-practice-settings', 'practice-settings');
  problems.push(...(await problemsAtEveryViewport(page, 'warm-up S4a open')));
  expect(problems).toEqual([]);
});

test('fits a running recording and keeps it running while S4a is open', async ({ page, context }, testInfo) => {
  const configuredBaseURL = testInfo.project.use.baseURL;
  if (typeof configuredBaseURL !== 'string') {
    throw new Error('The recording layout test requires a configured Playwright baseURL.');
  }
  await context.grantPermissions(['microphone'], { origin: new URL(configuredBaseURL).origin });
  await createWarmupPractice(page);
  await waitForMicrophone(page);
  const record = page.locator('[data-action="toggle-recording"]');
  await record.click();
  await page.locator('[data-action="confirm-start-recording"]').click();
  await expect(record).toHaveAttribute('data-recording-active', 'true', { timeout: 10_000 });
  await expect(record).toHaveAttribute('aria-label', '녹음 저장');
  const problems = await problemsAtEveryViewport(page, 'recording');

  await openSheet(page, 'open-practice-settings', 'practice-settings');
  await expect(page.locator('[data-action="set-recording-mode"]').first()).toBeDisabled();
  problems.push(...(await problemsAtEveryViewport(page, 'recording with S4a open')));
  await closeSheet(page);
  await expect(record).toHaveAttribute('data-recording-active', 'true');
  expect(problems).toEqual([]);
});

// Redesign §4 R1-6 연습 화면 스크롤 없음: the states the earlier tests leave out, at the seven viewports, with the sheet
// open (inside the screen, its close button and save row reachable, the page not scrolled) and closed again (the
// transport and the lane reachable again).
test('fits free sing without a media area, with its S4a open and closed again, in every viewport', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.locator('[data-action="start-free-sing"]').click();
  await expect(page.locator('[data-practice-screen]')).toBeVisible();
  await expect(page.locator('[data-microphone-gate]')).toHaveCount(0, { timeout: 15_000 });
  await expect(page.locator('[data-practice-media]')).toHaveCount(0);
  const problems = await problemsAtEveryViewport(page, 'free sing', { media: false });

  await openSheet(page, 'open-practice-settings', 'practice-settings');
  problems.push(...(await problemsAtEveryViewport(page, 'free sing S4a open', { media: false })));
  await closeSheet(page);
  problems.push(...(await problemsAtEveryViewport(page, 'free sing S4a closed', { media: false })));
  expect(problems).toEqual([]);
});

/** Starts a take in Practice and waits until it records. */
/** Turns the record mode on and plays, so the pass records as a take (redesign §6 "R3-1 개정: 녹음 모드"). */
async function startTake(page) {
  const record = page.locator('[data-action="toggle-recording"]');
  await record.click();
  await page.locator('[data-action="confirm-start-recording"]').click();
  await expect(record).toHaveAttribute('data-recording-state', 'on', { timeout: 10_000 });
  await page.locator('[data-action="toggle-playback"]').click();
  await expect(record).toHaveAttribute('data-recording-active', 'true', { timeout: 10_000 });
}

async function grantMicrophone(context, testInfo) {
  const configuredBaseURL = testInfo.project.use.baseURL;
  if (typeof configuredBaseURL !== 'string') {
    throw new Error('The recording layout tests require a configured Playwright baseURL.');
  }
  await context.grantPermissions(['microphone'], { origin: new URL(configuredBaseURL).origin });
}

test('fits a song while it records, with its S4a open and closed again, in every viewport', async ({ page, context }, testInfo) => {
  test.setTimeout(90_000);
  await grantMicrophone(context, testInfo);
  await createSongPractice(page, { source: LONG_MELODY });
  await waitForMicrophone(page);
  await startTake(page);
  const problems = await problemsAtEveryViewport(page, 'song recording');

  await openSheet(page, 'open-practice-settings', 'practice-settings');
  problems.push(...(await problemsAtEveryViewport(page, 'song recording S4a open')));
  await closeSheet(page);
  problems.push(...(await problemsAtEveryViewport(page, 'song recording S4a closed')));
  await expect(page.locator('[data-action="toggle-recording"]')).toHaveAttribute('data-recording-active', 'true');
  expect(problems).toEqual([]);
});

// Redesign §6 "R3-1 개정: 녹음 모드": the record mode on with no take is no recording, the S4a locks the recording mode and
// has no whole-song switch, and nothing leaves the screen.
test('fits a song while its record mode is on with no take, with its S4a open and closed again, in every viewport', async ({ page, context }, testInfo) => {
  test.setTimeout(90_000);
  await grantMicrophone(context, testInfo);
  await createSongPractice(page);
  await waitForMicrophone(page);
  const record = page.locator('[data-action="toggle-recording"]');
  await record.click();
  await page.locator('[data-action="confirm-start-recording"]').click();
  await expect(record).toHaveAttribute('data-recording-state', 'on');
  await expect(record).toHaveAttribute('data-recording-active', 'false');
  const problems = await problemsAtEveryViewport(page, 'song with the record mode on');

  await openSheet(page, 'open-practice-settings', 'practice-settings');
  await expect(page.locator('[data-action="toggle-whole-song-recording"]')).toHaveCount(0);
  await expect(page.locator('[data-action="set-recording-mode"]').first()).toBeDisabled();
  problems.push(...(await problemsAtEveryViewport(page, 'song with the record mode on, S4a open')));
  await closeSheet(page);
  problems.push(...(await problemsAtEveryViewport(page, 'song with the record mode on, S4a closed')));
  await expect(record).toHaveAttribute('data-recording-state', 'on');
  expect(problems).toEqual([]);
});

/**
 * Stores `count` sections, by default the most a song keeps (redesign §5-5 R1-3: 20), each with a 30-character name
 * and a 60-character memo, in the app's own store for the only song; the app reads them when the song opens again.
 */
function seedSavedSections(page, count = 20) {
  return page.evaluate((sectionCount) => new Promise((resolve, reject) => {
    const request = indexedDB.open('vocal-practice-helper');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      const transaction = database.transaction('templates', 'readwrite');
      const store = transaction.objectStore('templates');
      const all = store.getAll();
      all.onsuccess = () => {
        const song = all.result.find((template) => template.type === 'song');
        song.sections = Array.from({ length: sectionCount }, (_, index) => {
          const number = String(index + 1).padStart(2, '0');
          return {
            id: `seeded-${number}`,
            name: `Long saved section name ${number} `.padEnd(30, 'x'),
            startSec: index * 0.25,
            endSec: index * 0.25 + 0.5,
            memo: `Memo ${number} `.padEnd(60, 'm')
          };
        });
        store.put(song);
      };
      transaction.oncomplete = () => {
        database.close();
        resolve(undefined);
      };
      transaction.onerror = () => reject(transaction.error);
    };
  }), count);
}

test('fits a song with 20 saved sections, its range sheet with the 20 chips open and closed again, in every viewport', async ({ page }) => {
  test.setTimeout(120_000);
  await createSongPractice(page, { analysed: true });
  await page.locator('[data-action="open-library"]').click();
  await expect(page.locator('[data-view="home"]')).toBeVisible();
  await seedSavedSections(page);
  await page.reload();
  await page.locator('[data-action="open-template"]').first().click();
  await waitForMicrophone(page);
  const problems = await problemsAtEveryViewport(page, 'song with 20 sections');

  await openSheet(page, 'open-range-sheet', 'range');
  await expect(page.locator('[data-sheet="range"] .section-chip')).toHaveCount(20);
  // The whole song is no saved section: the save row shows, its button off at the limit.
  await expect(page.locator('[data-sheet="range"] [data-action="save-section"]')).toBeDisabled();
  problems.push(...(await problemsAtEveryViewport(page, 'range sheet with 20 chips open')));
  // A wheel turned over the chips scrolls the sheet body, not the page, and the save row stays where it was.
  const body = page.locator('[data-sheet="range"] .sheet-body');
  for (const [width, height] of VIEWPORTS) {
    await page.setViewportSize({ width, height });
    await body.evaluate((element) => {
      element.scrollTop = 0;
    });
    const chips = await page.locator('[data-sheet="range"] [data-section-chips]').boundingBox();
    await page.mouse.move(chips.x + chips.width / 2, chips.y + 24);
    await page.mouse.wheel(0, 600);
    await expect.poll(() => body.evaluate((element) => element.scrollTop), { message: `${width}×${height} sheet body scrollTop` }).toBeGreaterThan(0);
    expect(await page.evaluate(() => document.scrollingElement.scrollTop), `${width}×${height} page scrollTop`).toBe(0);
    problems.push(...(await practiceLayoutProblems(page)).map((problem) => `range sheet with 20 chips scrolled ${width}×${height}: ${problem}`));
  }
  await closeSheet(page);
  problems.push(...(await problemsAtEveryViewport(page, 'range sheet with 20 chips closed')));
  expect(problems).toEqual([]);
});

/**
 * Reopens the song with `count` saved sections from Home after a reload, and opens its range sheet; by default once
 * the microphone is ready.
 */
async function openRangeSheetWithSections(page, count, { microphoneReady = true } = {}) {
  await page.locator('[data-action="open-library"]').click();
  await expect(page.locator('[data-view="home"]')).toBeVisible();
  await seedSavedSections(page, count);
  await page.reload();
  await page.locator('[data-action="open-template"]').first().click();
  if (microphoneReady) {
    await waitForMicrophone(page);
  } else {
    await expect(page.locator('[data-practice-screen]')).toBeVisible();
  }
  await openSheet(page, 'open-range-sheet', 'range');
  await expect(page.locator('[data-sheet="range"] .section-chip')).toHaveCount(count);
}

// Redesign §5-5: a section save that fails while S4b is open says so on the sheet's failure line, seen at once beside
// the save row that stays at the sheet's bottom (§4 R1-6), with few and many sections in every viewport.
test('shows a failed section save on the range sheet failure line in every viewport', async ({ page }) => {
  test.setTimeout(150_000);
  await createSongPractice(page, { analysed: true });
  const problems = [];
  for (const count of [1, 8, 12]) {
    await openRangeSheetWithSections(page, count);
    // The next write of the song's sections fails once.
    await page.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (value, key) {
        if (this.name === 'templates' && Array.isArray(value?.sections)) {
          IDBObjectStore.prototype.put = put;
          throw new DOMException('The section save failed in the test.', 'QuotaExceededError');
        }
        return put.call(this, value, key);
      };
    });
    await page.setViewportSize({ width: 360, height: 800 });
    await page.locator('[data-sheet="range"] [data-action="save-section"]').click();
    await expect(page.locator('[data-sheet="range"] [data-failure-line]')).not.toBeEmpty();
    await expect(page.locator('[data-sheet="range"] .section-chip')).toHaveCount(count);
    problems.push(...(await problemsAtEveryViewport(page, `range sheet with ${count} sections after a failed save`)));
    await page.setViewportSize({ width: 360, height: 800 });
    await closeSheet(page);
  }
  expect(problems).toEqual([]);
});

/** Where the focused control of the open range sheet is not seen whole: outside the sheet, or under the footer. */
function focusedRangeControlProblem(page) {
  return page.evaluate(() => {
    const active = document.activeElement;
    const sheet = document.querySelector('[data-sheet="range"]');
    const name = active?.dataset?.sheetControl ?? active?.tagName ?? 'nothing';
    if (!active || !sheet.contains(active)) {
      return `focus left the sheet for ${name}`;
    }
    const { left, top, width, bottom } = active.getBoundingClientRect();
    for (const y of [top + 1, (top + bottom) / 2, bottom - 1]) {
      const hit = document.elementFromPoint(left + width / 2, y);
      if (hit !== active && !active.contains(hit)) {
        return `${name} focused at ${top.toFixed(1)}–${bottom.toFixed(1)} px is covered at ${y.toFixed(1)} px by ${hit ? `${hit.tagName.toLowerCase()}.${hit.className}` : 'nothing'}`;
      }
    }
    return null;
  });
}

// Redesign §4 R1-6: the keyboard reaches every control of S4b, and the sheet body scrolls each one into view above the
// save row that stays at the sheet's bottom, going forward and back, with few and many sections in every viewport.
test('scrolls each control of the range sheet the keyboard focuses into view above its save row, in every viewport', async ({ page }) => {
  test.setTimeout(150_000);
  await createSongPractice(page, { analysed: true });
  const problems = [];
  for (const count of [8, 20]) {
    await openRangeSheetWithSections(page, count);
    const controls = await page.evaluate(() => document.querySelectorAll('[data-sheet="range"] :is(button, input, select):not([disabled])').length);
    for (const [width, height] of VIEWPORTS) {
      await page.setViewportSize({ width, height });
      await page.locator('[data-sheet="range"] .sheet-body').evaluate((element) => {
        element.scrollTop = 0;
      });
      await page.locator('[data-sheet="range"] .sheet-close').focus();
      for (const key of ['Tab', 'Shift+Tab']) {
        for (let step = 0; step < controls; step += 1) {
          await page.keyboard.press(key);
          const problem = await focusedRangeControlProblem(page);
          if (problem) {
            problems.push(`${count} sections ${width}×${height} ${key}: ${problem}`);
          }
        }
      }
    }
    await page.setViewportSize({ width: 360, height: 800 });
    await closeSheet(page);
  }
  expect(problems).toEqual([]);
});

/** Presses Tab from the range sheet's close button until the control named `control` has the focus. */
async function tabToRangeControl(page, control) {
  await page.locator('[data-sheet="range"] .sheet-close').focus();
  for (let step = 0; step < 40; step += 1) {
    await page.keyboard.press('Tab');
    if (await page.evaluate((name) => document.activeElement?.dataset?.sheetControl === name, control)) {
      return;
    }
  }
  throw new Error(`Tab never reached ${control} in the range sheet`);
}

// Redesign §4 R1-6: Practice re-renders under an open S4b (here when the microphone becomes ready) and gives the focus
// back to the control that had it, near the end of the sheet body: it shows whole above the save row at once.
test('keeps the focused range sheet control above its save row when Practice re-renders, in every viewport', async ({ page }) => {
  test.setTimeout(180_000);
  // The microphone answers only when the test releases it, so its answer re-renders Practice with the sheet open.
  await page.addInitScript(() => {
    const devices = navigator.mediaDevices;
    const getUserMedia = devices.getUserMedia.bind(devices);
    const waiting = [];
    window.__releaseMicrophone = () => {
      for (const answer of waiting.splice(0)) {
        answer();
      }
    };
    devices.getUserMedia = (constraints) => new Promise((resolve, reject) => {
      waiting.push(() => getUserMedia(constraints).then(resolve, reject));
    });
  });
  await createSongPractice(page);
  const problems = [];
  for (const count of [8, 20]) {
    for (const [width, height] of VIEWPORTS) {
      await openRangeSheetWithSections(page, count, { microphoneReady: false });
      await page.setViewportSize({ width, height });
      await tabToRangeControl(page, 'range-end-earlier');
      await page.evaluate(() => window.__releaseMicrophone());
      await expect(page.locator('[data-microphone-gate]')).toHaveCount(0, { timeout: 15_000 });
      await expect.poll(() => page.evaluate(() => document.activeElement?.dataset?.sheetControl)).toBe('range-end-earlier');
      const problem = await focusedRangeControlProblem(page);
      if (problem) {
        problems.push(`${count} sections ${width}×${height}: ${problem}`);
      }
      await page.setViewportSize({ width: 360, height: 800 });
      await closeSheet(page);
    }
  }
  expect(problems).toEqual([]);
});

// Redesign §4 R1-6, §5-5: the failure line that appears in the footer as a section save fails, while the memo of the
// chosen section near the end of the body has the focus, does not cover that field: the body scrolls it above.
test('keeps the focused section memo above the footer a failed save makes appear, in every viewport', async ({ page }) => {
  test.setTimeout(180_000);
  await createSongPractice(page);
  const problems = [];
  for (const count of [12, 20]) {
    for (const [width, height] of VIEWPORTS) {
      await openRangeSheetWithSections(page, count);
      await page.setViewportSize({ width, height });
      // A chosen section: the save row and the failure line are hidden, so the footer is not shown.
      await page.locator('[data-sheet="range"] [data-sheet-control="section-chip-0"]').click();
      await expect(page.locator('[data-range-sheet-footer]')).toBeHidden();
      await tabToRangeControl(page, 'section-memo');
      await page.keyboard.type('x');
      // The next write of the song's sections fails once.
      await page.evaluate(() => {
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (value, key) {
          if (this.name === 'templates' && Array.isArray(value?.sections)) {
            IDBObjectStore.prototype.put = put;
            throw new DOMException('The section save failed in the test.', 'QuotaExceededError');
          }
          return put.call(this, value, key);
        };
      });
      await page.keyboard.press('Enter');
      await expect(page.locator('[data-sheet="range"] [data-failure-line]')).not.toBeEmpty();
      await expect(page.locator('[data-range-sheet-footer]')).toBeVisible();
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      expect(await page.evaluate(() => document.activeElement?.dataset?.sheetControl)).toBe('section-memo');
      const problem = await focusedRangeControlProblem(page);
      if (problem) {
        problems.push(`${count} sections ${width}×${height}: ${problem}`);
      }
      await page.setViewportSize({ width: 360, height: 800 });
      await closeSheet(page);
    }
  }
  expect(problems).toEqual([]);
});

test('fits a song playing and paused in every locale and viewport', async ({ page }) => {
  test.setTimeout(240_000);
  const problems = [];
  for (const locale of LOCALES) {
    await chooseLanguage(page, locale);
    await page.locator('[data-action="open-library"]').first().click();
    await page.locator('[data-song-file-input]').setInputFiles(MELODY);
    await waitForMicrophone(page);
    const transport = page.locator('[data-action="toggle-playback"]');
    await transport.click();
    await expect(transport).toHaveAttribute('data-playback-state', 'playing');
    problems.push(...(await problemsAtEveryViewport(page, `${locale} playing`)));
    await transport.click();
    await expect(transport).toHaveAttribute('data-playback-state', 'paused');
    problems.push(...(await problemsAtEveryViewport(page, `${locale} paused`)));
    await page.setViewportSize({ width: 360, height: 800 });
  }
  expect(problems).toEqual([]);
});

/** Whether the song name shows on one line of the top line, inside the screen, beside the end button. */
function titleProblems(page) {
  return page.evaluate(() => {
    const problems = [];
    const title = document.querySelector('[data-practice-title]');
    const range = document.createRange();
    range.selectNodeContents(title);
    const lines = new Set(Array.from(range.getClientRects(), (rect) => Math.round(rect.top))).size;
    if (lines !== 1) {
      problems.push(`the song name takes ${lines} lines`);
    }
    const box = title.getBoundingClientRect();
    const back = document.querySelector('.practice-header [data-action="open-library"]').getBoundingClientRect();
    if (box.left < back.right - 0.5 || box.right > innerWidth + 0.5) {
      problems.push(`the song name [${box.left.toFixed(1)}, ${box.right.toFixed(1)}] leaves the top line beside the end button at ${back.right.toFixed(1)} px`);
    }
    if (Math.abs(box.top + box.height / 2 - (back.top + back.height / 2)) > 8) {
      problems.push('the song name is not on the line of the end button');
    }
    return problems;
  });
}

async function titleProblemsAtEveryViewport(page, state) {
  const problems = [];
  for (const [width, height] of VIEWPORTS) {
    await page.setViewportSize({ width, height });
    await settle(page);
    problems.push(...(await titleProblems(page)).map((problem) => `${state} ${width}×${height}: ${problem}`));
  }
  return problems;
}

// Redesign §4 R1-4: a name made from a file name is cut to 80 code points. A combining mark (o + U+0301) comes first,
// then 78 more UTF-16 units, so the 80th code point is an emoji whose surrogate pair spans UTF-16 units 79 and 80:
// a cut at 80 UTF-16 units would leave half of it; a code point cut keeps it whole. A ZWJ family follows the cut.
const LONG_NAME = `Cancio\u0301n larga de pr\u00e1ctica ${'Canci\u00f3n larga de pr\u00e1ctica '.repeat(2)}\u{1F3A4} \u{1F469}\u200D\u{1F469}\u200D\u{1F467} \u00f1 ${'Canci\u00f3n larga de pr\u00e1ctica '.repeat(2)}`;
const LONG_NAME_80 = Array.from(LONG_NAME.trim()).slice(0, 80).join('');

test('fits an 80-character song name with emoji and combining marks, also while a Spanish Practice records, in every viewport', async ({ page, context }, testInfo) => {
  test.setTimeout(120_000);
  await grantMicrophone(context, testInfo);
  expect(Array.from(LONG_NAME.trim()).length).toBeGreaterThan(80);
  expect(Array.from(LONG_NAME_80).at(-1)).toBe('\u{1F3A4}');
  expect(LONG_NAME.trim().slice(0, 80).isWellFormed()).toBe(false);
  await createSongPractice(page, { source: { ...LONG_MELODY, name: `${LONG_NAME}.wav` } });
  const title = page.locator('[data-practice-title]');
  await expect(title).toHaveText(LONG_NAME_80.trim());
  expect(await title.evaluate((element) => element.textContent.isWellFormed())).toBe(true);
  await waitForMicrophone(page);
  const problems = await problemsAtEveryViewport(page, '80-character name');
  problems.push(...(await titleProblemsAtEveryViewport(page, '80-character name')));

  await chooseLanguage(page, 'es');
  await page.locator('[data-action="open-library"]').first().click();
  await page.locator('[data-action="open-template"]').first().click();
  await waitForMicrophone(page);
  await expect(title).toHaveText(LONG_NAME_80.trim());
  await startTake(page);
  problems.push(...(await problemsAtEveryViewport(page, 'es 80-character name recording')));
  problems.push(...(await titleProblemsAtEveryViewport(page, 'es 80-character name recording')));
  await openSheet(page, 'open-practice-settings', 'practice-settings');
  problems.push(...(await problemsAtEveryViewport(page, 'es 80-character name recording S4a open')));
  expect(problems).toEqual([]);
});

/**
 * Redesign §4 R1-6 6개 언어 문구 맞춤: text that leaves its box, and one-line elements (titles, group titles,
 * buttons) that take more than one line, or would with 12 px more text (Linux CI fonts run wider): a 12 px spacer is
 * put after the text of each for the check. Text that may wrap only has to stay inside its box and the screen.
 */
function textFitProblems(page, { oneLine = [], wraps = [] }) {
  return page.evaluate(({ oneLineSelectors, wrapSelectors }) => {
    const problems = [];
    const label = (selector, element) => `${selector} "${(element.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 48)}"`;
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
    // A rect starts a new line when its middle is below the bottom of the line above. The glyph boxes of two lines
    // overlap when the line-height is at most the font's box (.button has line-height 1, the large h1 1.05), so an
    // overlap alone does not make one line; the 1 px spacer sits on the baseline, inside its line's glyph box.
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
    for (const selector of oneLineSelectors) {
      const elements = Array.from(document.querySelectorAll(selector)).filter(shown);
      if (elements.length === 0) {
        problems.push(`${selector} is not shown`);
      }
      for (const element of elements) {
        const nodes = textNodes(element);
        const lines = lineCount(rectsOf(nodes));
        if (lines !== 1) {
          problems.push(`${label(selector, element)} takes ${lines} lines`);
        }
        if (overflows(element)) {
          problems.push(`${label(selector, element)} overflows: ${element.scrollWidth} px in ${element.clientWidth} px`);
        }
        if (outside(element)) {
          problems.push(`${label(selector, element)} leaves the screen`);
        }
        if (lines !== 1 || nodes.length === 0) {
          continue;
        }
        const wasTooWide = pageTooWide();
        const spacer = document.createElement('span');
        spacer.style.cssText = 'display: inline-block; inline-size: 12px; block-size: 1px; margin: 0; padding: 0;';
        nodes[nodes.length - 1].after(spacer);
        const spacedLines = lineCount(rectsOf(nodes, spacer));
        const spacedOverflow = overflows(element) || outside(element) || (!wasTooWide && pageTooWide());
        spacer.remove();
        if (spacedLines !== 1 || spacedOverflow) {
          problems.push(`${label(selector, element)} has less than 12 px to spare`);
        }
      }
    }
    for (const selector of wrapSelectors) {
      const elements = Array.from(document.querySelectorAll(selector)).filter(shown);
      if (elements.length === 0) {
        problems.push(`${selector} is not shown`);
      }
      for (const element of elements) {
        if (overflows(element)) {
          problems.push(`${label(selector, element)} overflows: ${element.scrollWidth} px in ${element.clientWidth} px`);
        }
        const box = element.getBoundingClientRect();
        const parent = element.parentElement.getBoundingClientRect();
        if (outside(element) || box.left < parent.left - 0.5 || box.right > parent.right + 0.5) {
          problems.push(`${label(selector, element)} [${box.left.toFixed(1)}, ${box.right.toFixed(1)}] leaves its box [${parent.left.toFixed(1)}, ${parent.right.toFixed(1)}]`);
        }
      }
    }
    if (pageTooWide()) {
      problems.push(`the page is ${document.scrollingElement.scrollWidth} px wide`);
    }
    return problems;
  }, { oneLineSelectors: oneLine, wrapSelectors: wraps });
}

/**
 * The longest copy of each locale the practice status lines take, from the catalog: the rest before pass 20, pass 20
 * playing, the analysis at 99 %, the take's waiting line and its not-saved line (redesign §6 R3-1), the transport's
 * "20/20" (redesign §4 R1-6: one line each), the lane's rest
 * "20/20 · 10" and the stale-list notice of a repeat save on the failure line (both may wrap). Reaching pass 20 or
 * 99 % takes minutes of audio, so each line is given its longest text in place and measured where the app shows it.
 */
function longestPracticeCopy(locale) {
  return {
    rest: practiceRuntimeMessage(locale, 'rest', { nextPass: 20 }),
    playing: practiceRuntimeMessage(locale, 'playing', { pass: 20 }),
    progress: uiFeedbackMessage(locale, 'reference-analysis-progress', { percent: 99 }),
    stage: practicePassLabel(locale, 20, 20),
    restLabel: practiceRestLabel(locale, 20, 20, 10),
    repeatListStale: uiFeedbackMessage(locale, 'repeat-settings-list-stale'),
    takeArmed: practiceRuntimeMessage(locale, 'take-armed'),
    takeRecording: practiceRuntimeMessage(locale, 'take-recording'),
    recordOnIdle: practiceRuntimeMessage(locale, 'record-on-idle'),
    takeNotSaved: practiceRuntimeMessage(locale, 'take-not-saved'),
    takeStartTooSlow: practiceRuntimeMessage(locale, 'take-start-too-slow'),
    takeWriteFailed: practiceRuntimeMessage(locale, 'take-write-failed'),
    // The same lines for a video recording (redesign §6, the video wording amendment).
    videoTakeArmed: practiceRuntimeMessage(locale, 'take-armed', { video: true }),
    videoTakeRecording: practiceRuntimeMessage(locale, 'take-recording', { video: true }),
    videoRecordOnIdle: practiceRuntimeMessage(locale, 'record-on-idle', { video: true }),
    videoTakeStartTooSlow: practiceRuntimeMessage(locale, 'take-start-too-slow', { video: true }),
    videoTakeWriteFailed: practiceRuntimeMessage(locale, 'take-write-failed', { video: true })
  };
}

/** Writes a text into a practice line in place, as the app would, and shows the line. */
function writeLine(page, selector, text) {
  return page.evaluate(({ target, value }) => {
    const line = document.querySelector(target);
    line.hidden = false;
    line.textContent = value;
    line.closest('[data-rest-countdown]')?.removeAttribute('hidden');
  }, { target: selector, value: text });
}

test('keeps the longest status line, repeat count and rest copy of every locale on one line at 320 and 360 px', async ({ page }) => {
  test.setTimeout(240_000);
  const problems = [];
  for (const locale of LOCALES) {
    await chooseLanguage(page, locale);
    await page.locator('[data-action="open-library"]').first().click();
    await page.locator('[data-song-file-input]').setInputFiles(MELODY);
    await waitForMicrophone(page);
    // The analysis writes its progress on the status line until it is done.
    await expect(page.locator('[data-reference-estimate-badge]')).toBeVisible({ timeout: 20_000 });
    const copy = longestPracticeCopy(locale);
    for (const [selector, text] of [
      ['.practice-screen > .practice-message', copy.rest],
      ['.practice-screen > .practice-message', copy.playing],
      ['.practice-screen > .practice-message', copy.progress],
      ['.practice-screen > .practice-message', copy.takeArmed],
      ['.practice-screen > .practice-message', copy.takeRecording],
      ['.practice-screen > .practice-message', copy.recordOnIdle],
      ['.practice-screen > .practice-message', copy.takeNotSaved],
      ['.practice-screen > .practice-message', copy.takeStartTooSlow],
      ['.practice-screen > .practice-message', copy.takeWriteFailed],
      ['.practice-screen > .practice-message', copy.videoTakeArmed],
      ['.practice-screen > .practice-message', copy.videoTakeRecording],
      ['.practice-screen > .practice-message', copy.videoRecordOnIdle],
      ['.practice-screen > .practice-message', copy.videoTakeStartTooSlow],
      ['.practice-screen > .practice-message', copy.videoTakeWriteFailed],
      ['.practice-stage', copy.stage]
    ]) {
      await writeLine(page, selector, text);
      for (const width of [320, 360]) {
        await page.setViewportSize({ width, height: 640 });
        await settle(page);
        problems.push(...(await textFitProblems(page, { oneLine: [selector] })).map((problem) => `${locale} ${width}: ${problem}`));
      }
    }
    // The large rest display in the lane may wrap, inside the lane.
    await writeLine(page, '[data-rest-label]', copy.restLabel);
    for (const width of [320, 360]) {
      await page.setViewportSize({ width, height: 640 });
      await settle(page);
      problems.push(...(await textFitProblems(page, { wraps: ['[data-rest-label]'] })).map((problem) => `${locale} ${width}: ${problem}`));
    }
    problems.push(...(await problemsAtEveryViewport(page, `${locale} longest rest display`)));
    // The failure line may wrap; the practice screen still fits without scrolling.
    await writeLine(page, '[data-practice-failure]', copy.repeatListStale);
    problems.push(...(await problemsAtEveryViewport(page, `${locale} repeat stale-list notice`)));
    await page.setViewportSize({ width: 360, height: 800 });
  }
  expect(problems).toEqual([]);
});

/** Text in the transport and the open sheet that is clipped, cut with an ellipsis or pushes past its box. */
function copyFitProblems(page) {
  return page.evaluate(() => {
    const problems = [];
    const clipped = (element) => element.scrollWidth > element.clientWidth + 0.5;
    if (document.scrollingElement.scrollWidth > innerWidth) {
      problems.push(`the page is ${document.scrollingElement.scrollWidth} px wide`);
    }
    for (const button of document.querySelectorAll('[data-practice-transport] button')) {
      const frame = button.getBoundingClientRect();
      for (const text of button.querySelectorAll('.transport-label, .transport-range, .practice-stage')) {
        const box = text.getBoundingClientRect();
        if (clipped(text) || box.left < frame.left - 0.5 || box.right > frame.right + 0.5) {
          problems.push(`transport "${text.textContent}" [${box.left.toFixed(1)}, ${box.right.toFixed(1)}] does not fit its button [${frame.left.toFixed(1)}, ${frame.right.toFixed(1)}]`);
        }
      }
    }
    const body = document.querySelector('[data-sheet-layer]:not([hidden]) .sheet-body');
    if (body) {
      if (clipped(body)) {
        problems.push(`the sheet body scrolls sideways: ${body.scrollWidth} px in ${body.clientWidth} px`);
      }
      const frame = body.getBoundingClientRect();
      for (const element of body.querySelectorAll('button, select, input, output, .sheet-row-title, .sheet-hint, label')) {
        const box = element.getBoundingClientRect();
        if (box.width > 0 && (box.left < frame.left - 0.5 || box.right > frame.right + 0.5)) {
          problems.push(`sheet ${element.tagName.toLowerCase()} "${(element.textContent ?? '').trim().slice(0, 30)}" [${box.left.toFixed(1)}, ${box.right.toFixed(1)}] leaves the sheet [${frame.left.toFixed(1)}, ${frame.right.toFixed(1)}]`);
        }
        if ((element.tagName === 'OUTPUT' || element.tagName === 'BUTTON') && clipped(element)) {
          problems.push(`sheet ${element.tagName.toLowerCase()} "${(element.textContent ?? '').trim().slice(0, 30)}" is clipped`);
        }
      }
    }
    return problems;
  });
}

test('fits the longest copy of every locale in the transport and S4a at 320 px, without mixing note notations', async ({ page }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 320, height: 568 });
  await createSongPractice(page);
  const problems = [];
  for (const locale of LOCALES) {
    if (locale !== 'ko') {
      await page.locator('[data-action="open-library"]').click();
      await page.locator('[data-action="open-settings"]').click();
      await page.locator(`[data-language-option="${locale}"]`).click();
      await expect(page.locator('html')).toHaveAttribute('lang', locale);
      await page.locator('[data-action="open-library"]').click();
      await page.locator('[data-action="open-template"]').first().click();
    }
    await waitForMicrophone(page);
    await page.setViewportSize({ width: 320, height: 568 });
    await settle(page);
    problems.push(...(await copyFitProblems(page)).map((problem) => `${locale} transport: ${problem}`));
    // The record button with the mode on shows its own label (redesign §6 "R3-1 개정: 녹음 모드").
    await page.locator('[data-action="toggle-recording"]').click();
    await page.locator('[data-action="confirm-start-recording"]').click();
    await expect(page.locator('[data-action="toggle-recording"]')).toHaveAttribute('data-recording-state', 'on');
    problems.push(...(await copyFitProblems(page)).map((problem) => `${locale} record-on transport: ${problem}`));
    // With the camera as the recording mode the button says "recording" as a video one, and it fits as well.
    await page.locator('[data-action="toggle-recording"]').click();
    await expect(page.locator('[data-action="toggle-recording"]')).toHaveAttribute('data-recording-state', 'idle');
    await openSheet(page, 'open-practice-settings', 'practice-settings');
    await page.locator('[data-recording-mode="camera"]').click();
    await closeSheet(page);
    await expect(page.locator('[data-action="toggle-recording"] .transport-label')).toHaveText(practiceScreenCopy(locale).recordVideoLabel);
    problems.push(...(await copyFitProblems(page)).map((problem) => `${locale} video record transport: ${problem}`));
    await page.locator('[data-action="toggle-recording"]').click();
    await page.locator('[data-action="confirm-start-recording"]').click();
    await expect(page.locator('[data-action="toggle-recording"]')).toHaveAttribute('data-recording-state', 'on');
    await expect(page.locator('[data-action="toggle-recording"] .transport-label')).toHaveText(practiceScreenCopy(locale).recordOnVideoLabel);
    problems.push(...(await copyFitProblems(page)).map((problem) => `${locale} video record-on transport: ${problem}`));
    // Korean screens name notes "2옥 미 · E4" (the default), every other locale "E4" only (redesign §5-2).
    const axis = await page.locator('[data-pitch-axis] [data-pitch-octave-label]').allTextContents();
    const pattern = locale === 'ko' ? /^−?\d+옥 [도레미파솔라시]♯? · [A-G]♯?-?\d$/ : /^[A-G]♯?-?\d$/;
    for (const name of axis) {
      if (!pattern.test(name)) {
        problems.push(`${locale} axis name "${name}" is not in the screen's notation`);
      }
    }
    // The axis names fit the margin left of the plot.
    problems.push(...(await page.evaluate((shownLocale) => {
      const plotLeft = document.querySelector('[data-pitch-axis] [data-pitch-semitone-tick]')?.getBoundingClientRect().left ?? 0;
      return Array.from(document.querySelectorAll('[data-pitch-axis] [data-pitch-octave-label]'))
        .map((label) => ({ name: label.textContent, right: label.getBoundingClientRect().right }))
        .filter((label) => label.right > plotLeft + 0.5)
        .map((label) => `${shownLocale} axis name "${label.name}" ends at ${label.right.toFixed(1)} px, inside the plot from ${plotLeft.toFixed(1)} px`);
    }, locale)));
    // The song name is the user's own text and keeps the language it was typed in.
    const appCopy = await page.locator('[data-practice-screen]').evaluate((screen) => {
      const copy = screen.cloneNode(true);
      copy.querySelectorAll('[data-user-copy]').forEach((element) => element.remove());
      return copy.textContent ?? '';
    });
    if (locale !== 'ko' && /[ㄱ-ㅎㅏ-ㅣ가-힣]/.test(appCopy)) {
      problems.push(`${locale}: the practice screen shows Korean text: ${appCopy.match(/[^\s]*[ㄱ-ㅎㅏ-ㅣ가-힣][^\s]*/)?.[0]}`);
    }
    await openSheet(page, 'open-practice-settings', 'practice-settings');
    problems.push(...(await copyFitProblems(page)).map((problem) => `${locale} S4a: ${problem}`));
    // The name of the recording mode names both kinds and stays on one line (redesign §6, the video wording amendment).
    problems.push(...(await textFitProblems(page, { oneLine: ['[data-sheet-row="recording-mode"] .sheet-row-title'] })).map((problem) => `${locale} S4a recording mode name: ${problem}`));
    // The S4a of a song has no 고급 row any more (redesign §6 "R3-1 개정: 녹음 모드").
    await expect(page.locator('[data-sheet-row="advanced"]')).toHaveCount(0);
    // Each stepper value stays on one line (owner feedback 10).
    const wrappedValues = () => page.evaluate(() => ['[data-practice-loop-count]', '[data-practice-rest]', '[data-pitch-viewport-highest]'].filter((selector) => {
      const range = document.createRange();
      range.selectNodeContents(document.querySelector(selector));
      return new Set(Array.from(range.getClientRects(), (rect) => Math.round(rect.top))).size !== 1;
    }));
    // The practice high note shows all 22 notes it steps through in the screen's notation, each on one line: up to
    // the top of the list, then down to its bottom.
    const options = new Set();
    for (const action of ['viewport-highest-up', 'viewport-highest-down']) {
      const step = page.locator(`[data-action="${action}"]`);
      for (let presses = 0; presses < 30 && await step.isEnabled(); presses += 1) {
        await step.click();
        const name = (await page.locator('[data-pitch-viewport-highest]').textContent()) ?? '';
        options.add(name);
        problems.push(...(await wrappedValues()).map((selector) => `${locale} S4a at "${name}": ${selector} is not on one line`));
      }
    }
    if (options.size !== 22) {
      problems.push(`${locale} S4a: the practice high note stepped through ${options.size} notes, not 22`);
    }
    await page.locator('[data-action="viewport-highest-auto"]').click();
    // The longest repeat count fits too, then the count goes back to the one the song had.
    const loopCount = (await page.locator('[data-practice-loop-count]').textContent()) ?? '';
    await stepUntil(page, 'loop-count-up', '[data-practice-loop-count]', /^20\D/);
    await expect(page.locator('[data-action="loop-count-down"]')).toBeEnabled();
    problems.push(...(await wrappedValues()).map((selector) => `${locale} S4a at 20 repeats: ${selector} is not on one line`));
    problems.push(...(await copyFitProblems(page)).map((problem) => `${locale} S4a at 20 repeats: ${problem}`));
    await stepUntil(page, 'loop-count-down', '[data-practice-loop-count]', loopCount);
    await expect(page.locator('[data-action="loop-count-up"]')).toBeEnabled();
    for (const name of options) {
      if (!pattern.test(name)) {
        problems.push(`${locale} graph range option "${name}" is not in the screen's notation`);
      }
    }
    await closeSheet(page);
    await openSheet(page, 'open-range-sheet', 'range');
    problems.push(...(await copyFitProblems(page)).map((problem) => `${locale} range sheet: ${problem}`));
    await closeSheet(page);
    await page.locator('[data-action="toggle-recording"]').click();
    await expect(page.locator('[data-action="toggle-recording"]')).toHaveAttribute('data-recording-state', 'idle');
  }
  expect(problems).toEqual([]);
});

// Redesign 2026-11 연습 시트 단계 버튼 개정 (owner feedback 10): a keyboard steps one value per Enter, and the focus
// stays on the sheet when a step turns off while saving, at an end or from auto adjust.
test('steps a value once per Enter and keeps the keyboard focus on the practice sheet', async ({ page }) => {
  await createSongPractice(page);
  await waitForMicrophone(page);
  // A short phone screen, where the sheet body scrolls.
  await page.setViewportSize({ width: 320, height: 568 });
  await openSheet(page, 'open-practice-settings', 'practice-settings');
  const rest = page.locator('[data-practice-rest]');
  const restUp = page.locator('[data-action="rest-up"]');
  const start = Number.parseFloat((await rest.textContent()) ?? '');

  await restUp.focus();
  await page.keyboard.press('Enter');
  await expect(rest).toHaveText(`${start + 0.5}초`);
  await expect(restUp).toBeFocused();
  await expect(restUp).toBeEnabled();
  await page.keyboard.press('Enter');
  await expect(rest).toHaveText(`${start + 1}초`);
  await expect(restUp).toBeFocused();

  // At 1 repetition the − turns off and the focus goes to the + beside it.
  const loopDown = page.locator('[data-action="loop-count-down"]');
  await loopDown.focus();
  for (let presses = 0; presses < 20 && (await page.locator('[data-practice-loop-count]').textContent()) !== '1회'; presses += 1) {
    await expect(loopDown).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('[data-action="loop-count-up"]')).toBeEnabled();
  }
  await expect(page.locator('[data-practice-loop-count]')).toHaveText('1회');
  await expect(page.locator('[data-action="loop-count-up"]')).toBeFocused();

  // The practice high note changes without a redraw: the sheet keeps its scroll and the focus.
  const body = page.locator('[data-sheet-layer]:not([hidden]) .sheet-body');
  const highestUp = page.locator('[data-action="viewport-highest-up"]');
  await highestUp.focus();
  const scrolled = await body.evaluate((element) => element.scrollTop);
  for (let presses = 0; presses < 30 && await highestUp.isEnabled(); presses += 1) {
    await page.keyboard.press('Enter');
  }
  await expect(page.locator('[data-pitch-viewport-highest]')).toHaveText('4옥 도 · C6');
  await expect(page.locator('[data-action="viewport-highest-down"]')).toBeFocused();
  expect(Math.abs((await body.evaluate((element) => element.scrollTop)) - scrolled)).toBeLessThanOrEqual(1);
  await page.locator('[data-action="viewport-highest-auto"]').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-pitch-viewport-highest]')).toHaveText('자동');
  await expect(highestUp).toBeFocused();
});

// Redesign §5-1 R1-1: below 700 px the lane shrinks to 200 px, and when that is still too tall the page scrolls
// with the transport kept at the bottom of the screen.
test('keeps the lane at 200 px and the transport on screen when a short screen has to scroll', async ({ page }) => {
  await createSongPractice(page);
  await waitForMicrophone(page);
  // The top line, media area, status line and transport take about 220 px, so the 200 px lane does not fit in 400.
  await page.setViewportSize({ width: 360, height: 400 });
  await settle(page);

  const measure = () => page.evaluate(() => {
    const lane = document.querySelector('[data-practice-lane]').getBoundingClientRect();
    const transport = document.querySelector('[data-practice-transport]').getBoundingClientRect();
    return { scrolls: document.scrollingElement.scrollHeight > innerHeight, lane: lane.height, transportTop: transport.top, transportBottom: transport.bottom, screen: innerHeight };
  });
  const top = await measure();
  expect(top.scrolls).toBe(true);
  expect(top.lane).toBeGreaterThanOrEqual(200);
  expect(top.transportTop).toBeGreaterThanOrEqual(0);
  expect(Math.abs(top.transportBottom - top.screen)).toBeLessThanOrEqual(0.5);

  await page.evaluate(() => window.scrollTo(0, document.scrollingElement.scrollHeight));
  const bottom = await measure();
  expect(bottom.lane).toBeGreaterThanOrEqual(200);
  expect(Math.abs(bottom.transportBottom - bottom.screen)).toBeLessThanOrEqual(0.5);
});

// Redesign §5-1 R1-1 top line: the end button and the song name on one line, however long the name.
test('keeps a long song name on the top line in one line', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  // A song is named after its file (redesign §4 R1-4).
  await createSongPractice(page, { source: { ...MELODY, name: 'A very long song name that would never fit on one line of a narrow phone screen.wav' } });
  await expect(page.locator('[data-practice-title]')).toHaveText('A very long song name that would never fit on one line of a narrow phone screen');

  const lines = await page.locator('[data-practice-title]').evaluate((title) => {
    const range = document.createRange();
    range.selectNodeContents(title);
    return new Set(Array.from(range.getClientRects(), (rect) => Math.round(rect.top))).size;
  });
  expect(lines).toBe(1);
  const header = await page.locator('.practice-header').boundingBox();
  const back = await page.locator('.practice-header [data-action="open-library"]').boundingBox();
  expect(Math.abs(header.y + header.height / 2 - (back.y + back.height / 2))).toBeLessThanOrEqual(8);
});

// Redesign §5-1 R1-1 bottom sheet: while a sheet is open the screen behind it does not take a tap. A tap where the
// back or play button is lands on the backdrop, which closes the sheet, or on the sheet itself.
test('takes no tap on the screen behind an open sheet', async ({ page }) => {
  await createSongPractice(page);
  await waitForMicrophone(page);
  await page.locator('[data-action="toggle-playback"]').click();
  await expect(page.locator('[data-action="toggle-playback"]')).toHaveAttribute('data-playback-state', 'playing');
  const centre = async (action) => {
    const box = await page.locator(`[data-practice-screen] [data-action="${action}"]`).boundingBox();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const points = { 'open-library': await centre('open-library'), 'toggle-playback': await centre('toggle-playback') };

  for (const [opener, sheet] of [['open-practice-settings', 'practice-settings'], ['open-range-sheet', 'range']]) {
    for (const [action, point] of Object.entries(points)) {
      await openSheet(page, opener, sheet);
      const target = await page.evaluate(({ x, y }) => {
        const hit = document.elementFromPoint(x, y);
        return hit?.closest('.sheet-backdrop') ? 'backdrop' : hit?.closest('[data-sheet]') ? 'sheet' : hit?.closest('[data-action]')?.dataset.action ?? 'nothing';
      }, point);
      expect(['backdrop', 'sheet'], `${sheet}: a tap at ${action} reaches ${target}`).toContain(target);

      await page.mouse.click(point.x, point.y);

      await expect(page.locator('[data-view="practice"]')).toBeVisible();
      await expect(page.locator('[data-action="toggle-playback"]')).toHaveAttribute('data-playback-state', 'playing');
      if (target === 'backdrop') {
        await expect(page.locator('[data-sheet-layer]:not([hidden])')).toHaveCount(0);
      } else {
        await closeSheet(page);
      }
    }
  }
});

/** A WAV of one tone, long enough for a key change during its first pass. */
const TONE = { name: 'tone.wav', mimeType: 'audio/wav', buffer: createMelodyWav([220], 6) };

// Redesign §5-1 R1-1 status line: "키 −2 준비 중 · 다음 반복부터 적용" in one line at 360 px, in every locale.
test('says on one status line that a key changed during a pass is prepared for the next one, in every locale', async ({ page }) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 360, height: 800 });
  await createSongPractice(page, { source: TONE });
  const expected = {
    ko: '키 −1 준비 중 · 다음 반복부터 적용',
    en: 'Preparing key −1 · applies from the next repeat',
    ja: 'キー−1を準備中 · 次の反復から適用',
    'zh-CN': '正在准备 −1 调 · 下一次重复起应用',
    'zh-TW': '正在準備 −1 調 · 下一次重複起套用',
    es: 'Preparando tono −1 · próxima repetición'
  };
  const problems = [];
  for (const locale of LOCALES) {
    if (locale !== 'ko') {
      await page.locator('[data-action="open-library"]').click();
      await page.locator('[data-action="open-settings"]').click();
      await page.locator(`[data-language-option="${locale}"]`).click();
      await expect(page.locator('html')).toHaveAttribute('lang', locale);
      await page.locator('[data-action="open-library"]').click();
      await page.locator('[data-action="open-template"]').first().click();
    }
    await waitForMicrophone(page);
    await page.locator('[data-action="toggle-playback"]').click();
    await expect(page.locator('[data-action="toggle-playback"]')).toHaveAttribute('data-playback-state', 'playing');
    await openSheet(page, 'open-practice-settings', 'practice-settings');
    await page.locator('[data-action="shift-down"]').click();
    await closeSheet(page);
    const status = page.locator('.practice-screen > .practice-message');
    await expect(status).toHaveText(expected[locale]);
    const lines = await status.evaluate((line) => {
      const range = document.createRange();
      range.selectNodeContents(line);
      return new Set(Array.from(range.getClientRects(), (rect) => Math.round(rect.top))).size;
    });
    if (lines !== 1) {
      problems.push(`${locale}: "${expected[locale]}" takes ${lines} lines`);
    }
    await page.locator('[data-action="toggle-playback"]').click();
    await openSheet(page, 'open-practice-settings', 'practice-settings');
    await page.locator('[data-action="reset-key"]').click();
    await closeSheet(page);
  }
  expect(problems).toEqual([]);
});

// Redesign §5-1 R1-1 (amended 2026-11-09): after the first pass the rest names the first analysed note from the
// range start (0:00 here, where the analysis starts 48 ms in) in the key raised during that pass.
test('names the first analysed note in the raised key in the rest after the first pass', async ({ page }) => {
  test.setTimeout(90_000);
  await createSongPractice(page, { analysed: true });
  await waitForMicrophone(page);
  await page.locator('[data-action="toggle-playback"]').click();
  await expect(page.locator('[data-action="toggle-playback"]')).toHaveAttribute('data-playback-state', 'playing');
  await openSheet(page, 'open-practice-settings', 'practice-settings');
  await page.locator('[data-action="shift-up"]').click();
  await closeSheet(page);

  const rest = page.locator('[data-practice-lane] [data-rest-countdown]');
  await expect(rest).toBeVisible({ timeout: 15_000 });
  // Read once in this first rest: a later rest, after a pass at the raised key, must not stand in for it.
  const shown = await rest.evaluate((panel) => ({
    label: panel.querySelector('[data-rest-label]')?.textContent,
    note: panel.querySelector('[data-rest-first-note]')?.textContent
  }));
  expect(shown.label).toMatch(/^2\/3회 · /);
  // The melody opens on A3 (220 Hz); one semitone up is A♯3.
  expect(shown.note).toBe('1옥 라♯ · A♯3');
});

// Redesign §5-3 "R1-2 구현 기준": a microphone tone that follows the warm-up target in the media area, on it or
// window.__toneOffsetCents away, and is silent while window.__toneMuted is set; before the warm-up plays (no
// target) it is a steady A3.
async function useTargetFollowingMicrophone(page) {
  await page.addInitScript(() => {
    window.__toneOffsetCents = 0;
    window.__toneMuted = false;
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      configurable: true,
      value: async () => {
        const context = new AudioContext();
        const oscillator = context.createOscillator();
        oscillator.frequency.value = 220;
        const volume = context.createGain();
        const destination = context.createMediaStreamDestination();
        oscillator.connect(volume).connect(destination);
        oscillator.start();
        await context.resume();
        const names = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
        setInterval(() => {
          volume.gain.value = window.__toneMuted ? 0 : 1;
          // The scientific name ends the target label, for example "1옥 도 · C3".
          const match = /([A-G]♯?)(\d)$/.exec(document.querySelector('[data-target-note]')?.textContent ?? '');
          if (match) {
            const midi = (Number(match[2]) + 1) * 12 + names.indexOf(match[1]);
            oscillator.frequency.value = 440 * 2 ** ((midi - 69 + window.__toneOffsetCents / 100) / 12);
          }
        }, 5);
        return destination.stream;
      }
    });
  });
}

/**
 * The computed stroke, stroke width and dash of the first element matching the selector, and its contrast with
 * the lane; null while there is none. It is read in one task, since every live frame redraws the curve.
 */
function curveStyle(page, selector) {
  return page.evaluate((elementSelector) => {
    const element = document.querySelector(elementSelector);
    if (!element) {
      return null;
    }
    const rgb = (colour) => (/rgba?\((\d+), (\d+), (\d+)/.exec(colour) ?? []).slice(1).map(Number);
    const luminance = (colour) => {
      const [red, green, blue] = rgb(colour).map((value) => {
        const channel = value / 255;
        return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    };
    const style = getComputedStyle(element);
    const colour = element.tagName.toLowerCase() === 'circle' ? style.fill : style.stroke;
    const lane = getComputedStyle(document.querySelector('.app-shell')).backgroundColor;
    const [lighter, darker] = [luminance(colour), luminance(lane)].sort((a, b) => b - a);
    return { colour, width: style.strokeWidth, dash: style.strokeDasharray, contrast: (lighter + 0.05) / (darker + 0.05) };
  }, selector);
}

/** Waits for an element matching the selector and returns its curveStyle. */
async function curveStyleWhenDrawn(page, selector) {
  await expect.poll(() => curveStyle(page, selector), { timeout: 10_000 }).not.toBeNull();
  return curveStyle(page, selector);
}

// The colour tokens of styles.css for each theme block the Practice lane can be drawn in.
const LANE_COLOURS = {
  light: { on: 'rgb(76, 195, 138)', off: 'rgb(240, 177, 62)', untargeted: 'rgb(144, 183, 255)', reference: 'rgb(143, 152, 163)' },
  dark: { on: 'rgb(92, 207, 142)', off: 'rgb(242, 184, 75)', untargeted: 'rgb(157, 192, 255)', reference: 'rgb(154, 163, 173)' }
};

for (const [name, colorScheme, themeOption, colours] of [
  ['the light theme', 'light', null, LANE_COLOURS.light],
  ['the dark theme', 'light', 'dark', LANE_COLOURS.dark],
  ['the system dark theme', 'dark', null, LANE_COLOURS.dark]
]) {
  test(`draws the live curve green 5 px on the target, amber 3 px off it and 4 px without one, and the target line grey dashed, in ${name}`, async ({ page }) => {
    test.setTimeout(60_000);
    await page.emulateMedia({ colorScheme });
    await useTargetFollowingMicrophone(page);
    await seedSettings(page, {}, [SAVED_WARMUP]);
    await page.goto('/');
    if (themeOption) {
      await page.locator('[data-action="open-settings"]').click();
      await page.locator(`[data-theme-option="${themeOption}"]`).click();
      await page.locator('[data-action="open-library"]').click();
    }
    await openSavedWarmup(page);
    await waitForMicrophone(page);

    expect(await curveStyleWhenDrawn(page, '[data-live-curve] path[data-curve-class="untargeted"]')).toMatchObject({ colour: colours.untargeted, width: '4px' });

    await page.locator('[data-action="toggle-playback"]').click();
    await expect(page.locator('[data-live-status]')).toHaveText(/^목표 .+ · 맞아요$/, { timeout: 10_000 });
    await expect(page.locator('[data-live-status]')).toBeVisible();
    const onStyle = await curveStyleWhenDrawn(page, '[data-live-curve] path[data-curve-class="on"]');
    expect(onStyle).toMatchObject({ colour: colours.on, width: '5px' });
    expect(onStyle.contrast).toBeGreaterThanOrEqual(3);
    const lane = await curveStyleWhenDrawn(page, '[data-target-lane-slot] path[data-target-lane]');
    expect(lane.colour).toBe(colours.reference);
    expect(lane.dash).not.toBe('none');

    await page.evaluate(() => {
      window.__toneOffsetCents = 300;
    });
    await expect(page.locator('[data-live-status]')).toHaveText(/^목표 .+ · 다른 음이에요$/, { timeout: 10_000 });
    await expect(page.locator('[data-live-status]')).toBeVisible();
    const offStyle = await curveStyleWhenDrawn(page, '[data-live-curve] path[data-curve-class="off"]');
    expect(offStyle).toMatchObject({ colour: colours.off, width: '3px' });
    expect(offStyle.contrast).toBeGreaterThanOrEqual(3);
  });
}

// Redesign §5-3 R1-2: "프레임 하나짜리 구간은 그 등급의 색과 굵기에 맞는 점으로 그린다". The first voiced frame after a
// silence is a lone point until the next frame arrives; every class dot is recorded with its computed fill as it
// is drawn, since the next frame redraws it as a line.
test('draws a lone live frame as a dot in the colour of its class', async ({ page }) => {
  test.setTimeout(90_000);
  await useTargetFollowingMicrophone(page);
  await seedSettings(page, {}, [SAVED_WARMUP]);
  await page.goto('/');
  await openSavedWarmup(page);
  await waitForMicrophone(page);
  await page.evaluate(() => {
    window.__dotFills = {};
    new MutationObserver(() => {
      for (const dot of document.querySelectorAll('[data-live-curve] circle[data-curve-class]')) {
        const fills = (window.__dotFills[dot.dataset.curveClass] ??= []);
        const fill = getComputedStyle(dot).fill;
        if (!fills.includes(fill)) {
          fills.push(fill);
        }
      }
    }).observe(document.body, { childList: true, subtree: true });
  });
  // Silences the tone long enough for unvoiced frames to end the curve, then sounds it again, until a dot of the class was drawn.
  const drawDot = async (curveClass) => {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      await page.evaluate(() => {
        window.__toneMuted = true;
      });
      await page.waitForTimeout(400);
      await page.evaluate(() => {
        window.__toneMuted = false;
      });
      await page.waitForTimeout(400);
      if (await page.evaluate((name) => Boolean(window.__dotFills[name]), curveClass)) {
        return;
      }
    }
  };

  await drawDot('untargeted');
  await page.locator('[data-action="toggle-playback"]').click();
  await expect(page.locator('[data-live-status]')).toHaveText(/^목표 .+ · 맞아요$/, { timeout: 10_000 });
  await drawDot('on');
  await page.evaluate(() => {
    window.__toneOffsetCents = 300;
  });
  await expect(page.locator('[data-live-status]')).toHaveText(/^목표 .+ · 다른 음이에요$/, { timeout: 10_000 });
  await drawDot('off');

  const colours = LANE_COLOURS.light;
  expect(await page.evaluate(() => window.__dotFills)).toEqual({ untargeted: [colours.untargeted], on: [colours.on], off: [colours.off] });
});

// Redesign 2026-11 §5-1 하단 여백 개정 (owner feedback 17): the transport and a sheet keep their controls 12 px above a
// bottom system bar or a banner; the transport keeps its 8 px with nothing under it.
test('keeps the transport and the practice sheet 12 px above a bottom system bar or a banner', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await createSongPractice(page);
  await waitForMicrophone(page);
  await entrancesEnded(page);
  const alone = await barBottom(page, '[data-practice-transport]');
  expect(alone.content).toBeCloseTo(800 - 8, 0);
  const problems = [
    ...await bottomGapProblems(page, '[data-practice-transport]', 24),
    ...await bottomGapProblems(page, '[data-practice-transport]', 24, 50)
  ];
  await openSheet(page, 'open-practice-settings', 'practice-settings');
  problems.push(...await bottomGapProblems(page, '[data-sheet-layer="practice-settings"] .bottom-sheet', 24, 0, { buttons: false }));
  expect(problems).toEqual([]);
});
