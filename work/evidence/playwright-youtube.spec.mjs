import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { playbackFailureMessage, practicePassLabel, youtubeCopy } from '../../src/i18n/catalog.ts';

// Redesign 2026-11 §7 "R2-1 구현 기준" in the production build under its CSP, against a fake IFrame API, a fake embed
// page and a fake oEmbed served by routes: no request leaves the machine. A pasted link opens Practice on the song
// named by its title; the A–B range repeats with its rest in the YouTube player; a blocked video shows its panel; the
// player stays fully on screen, out from under every sheet, and is not reloaded by a redraw; the new copy fits 320 px
// in six languages; a Home that shows a YouTube title has no banner (§8); a reload keeps the song.

const FAKE_API = readFileSync(new URL('./fake-youtube-iframe-api.js', import.meta.url), 'utf8');
const VIDEO = 'dQw4w9WgXcQ';
const BLOCKED_VIDEO = 'BLOCKED0001';
const VIEWPORTS = [[360, 800], [390, 844], [412, 915], [360, 700], [360, 640], [360, 568], [320, 568]];
const LOCALES = ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'];
const LANGUAGE_TAGS = { ko: 'ko-KR', en: 'en-US', ja: 'ja-JP', 'zh-CN': 'zh-CN', 'zh-TW': 'zh-TW', es: 'es-ES' };
// The embed page the routes serve: a tap anywhere on it is the student's tap on the video.
const FAKE_EMBED = '<!doctype html><html><body style="margin:0;background:#202020"><script>document.addEventListener("click", () => parent.postMessage("fake-youtube-tap", "*"));</script></body></html>';

/**
 * The app's store as the app creates it, filled before the app opens it: onboarding finished, the given settings, the
 * songs and the last practice song. A later load of the page finds the store and changes nothing.
 */
function seedStore(page, { settings = {}, templates = [], lastPractice = null } = {}) {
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
      const settingsStore = request.transaction.objectStore('appSettings');
      settingsStore.put({ id: 'app-settings', onboardingCompleted: true, ...seed.settings });
      if (seed.lastPractice) {
        settingsStore.put({ id: 'last-practice', templateId: seed.lastPractice });
      }
      for (const template of seed.templates) {
        request.transaction.objectStore('templates').put(template);
      }
    });
    request.addEventListener('success', () => request.result.close());
  }, { settings, templates, lastPractice });
}

function youtubeSong(id, overrides = {}, source = {}) {
  return {
    id,
    name: source.title ?? 'Seeded Song',
    type: 'song',
    source: { kind: 'youtube', videoId: VIDEO, title: 'Seeded Song (Official MV)', durationSec: 30, blobKey: null, ...source },
    segment: null,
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

function fileSong(id, lastPracticedAt) {
  return {
    id,
    name: `File ${id}`,
    type: 'song',
    source: { name: `${id}.mp3`, mimeType: 'audio/mpeg', durationSec: 30, sizeBytes: 4, decodeStatus: 'ready', blobKey: `${id}:source` },
    segment: null,
    semitoneShift: 0,
    loopCount: 3,
    restSeconds: 2,
    referencePitches: [],
    createdAt: 1,
    updatedAt: 1,
    lastPracticedAt
  };
}

/**
 * Serves YouTube from routes: the fake IFrame API (or a failed load while `api.fails`), the fake embed page and the
 * oEmbed titles (CORS allowed, as YouTube's is). Every other request off the machine fails and is counted.
 */
async function routeYouTube(page, { titles = {}, config = {}, api = { fails: false } } = {}) {
  const offline = [];
  const embeds = [];
  await page.addInitScript((fake) => {
    window.__fakeYouTube = fake;
  }, config);
  await page.route((url) => url.hostname !== '127.0.0.1', (route) => {
    offline.push(route.request().url());
    return route.abort();
  });
  // The only request besides YouTube's own that may leave the machine (redesign §12-3) is a song's thumbnail,
  // https://i.ytimg.com/vi/<id>/mqdefault.jpg. It is routed here, so it is not counted as off-machine, and aborted, so
  // the test stays hermetic and the song keeps its icon.
  await page.route(/^https:\/\/i\.ytimg\.com\/vi\/[A-Za-z0-9_-]{11}\/mqdefault\.jpg$/, (route) => route.abort());
  await page.route('https://www.youtube.com/iframe_api', (route) => (api.fails
    ? route.abort()
    : route.fulfill({ contentType: 'text/javascript', body: FAKE_API })));
  await page.route('https://www.youtube.com/embed/**', (route) => {
    embeds.push(route.request().url());
    return route.fulfill({ contentType: 'text/html', body: FAKE_EMBED });
  });
  await page.route('https://www.youtube.com/oembed?**', (route) => {
    const watchUrl = new URL(route.request().url()).searchParams.get('url') ?? '';
    const videoId = new URL(watchUrl).searchParams.get('v') ?? '';
    const title = titles[videoId];
    return route.fulfill(title === undefined
      ? { status: 404, headers: { 'Access-Control-Allow-Origin': '*' }, body: 'Not Found' }
      : { status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/json', body: JSON.stringify({ title, author_name: 'Channel' }) });
  });
  return { offline, embeds };
}

function useLanguage(page, locale) {
  return page.addInitScript((tag) => {
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => [tag] });
  }, LANGUAGE_TAGS[locale]);
}

const fakeLog = (page) => page.evaluate(() => window.__fakeYouTubeLog ?? []);

async function waitForMicrophone(page) {
  await expect(page.locator('[data-microphone-gate]')).toHaveCount(0, { timeout: 15_000 });
  await expect(page.locator('[data-action="toggle-playback"]')).toBeEnabled();
}

async function openFromHome(page, templateId, { player = true } = {}) {
  await page.locator(`[data-action="open-template"][data-template-id="${templateId}"]`).click();
  await expect(page.locator('[data-practice-screen]')).toBeVisible();
  if (player) {
    await expect(page.locator('[data-youtube-player-host] iframe')).toHaveCount(1);
  }
}

async function pasteLink(page, text) {
  await page.locator('[data-action="open-youtube-link-sheet"]').click();
  await expect(page.locator('[data-sheet-layer="add-song"]')).toBeVisible();
  await expect(page.locator('[data-sheet="add-song"] input[name="youtube-link"]')).toBeFocused();
  await page.locator('[data-sheet="add-song"] input[name="youtube-link"]').fill(text);
  await page.locator('[data-action="open-youtube-link"]').click();
}

test.beforeEach(async ({ page }) => {
  await useLanguage(page, 'ko');
});

test('opens a pasted link in Practice on the song named by its oEmbed title, once however often it is pasted', async ({ page }) => {
  const { offline } = await routeYouTube(page, { titles: { [VIDEO]: 'Real Song (Official Video)' } });
  await seedStore(page);
  await page.goto('/');

  await pasteLink(page, 'https://www.youtube.com.evil.example/watch?v=dQw4w9WgXcQ');
  await expect(page.locator('[data-youtube-link-message]')).toHaveText(youtubeCopy('ko').rejection['not-youtube']);
  await expect(page.locator('[data-view="home"]')).toBeVisible();
  await page.locator('[data-sheet="add-song"] input[name="youtube-link"]').fill(`이 노래 들어봐 https://youtu.be/${VIDEO}?si=share`);
  await page.locator('[data-action="open-youtube-link"]').click();

  await expect(page.locator('[data-practice-screen]')).toBeVisible();
  await expect(page.locator('[data-practice-title]')).toHaveText('Real Song (Official Video)');
  await expect(page.locator('[data-youtube-player-host] iframe')).toHaveAttribute('src', new RegExp(`^https://www\\.youtube\\.com/embed/${VIDEO}\\?enablejsapi=1&origin=`));
  await expect(page.locator('[data-youtube-player-host] iframe')).toHaveAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
  await expect(page.locator('[data-youtube-range-hint]')).toHaveText(youtubeCopy('ko').rangeHint);
  await page.locator('[data-action="open-library"]').click();
  await expect(page.locator('[data-view="home"]')).toBeVisible();
  await pasteLink(page, `https://m.youtube.com/watch?v=${VIDEO}&t=42`);
  await expect(page.locator('[data-practice-screen]')).toBeVisible();
  await page.locator('[data-action="open-library"]').click();
  await page.locator('[data-tab-bar] [data-action="open-my-songs"]').click();

  await expect(page.locator('[data-song-row]')).toHaveCount(1);
  await expect(page.locator('[data-song-row] [data-source-badge]')).toHaveText('YouTube');
  expect(offline).toEqual([]);
});

test('offers the copied video in one tap only where the clipboard may be read without asking', async ({ page, context }) => {
  await routeYouTube(page, { titles: { [VIDEO]: 'Copied Song' } });
  await seedStore(page);
  await page.goto('/');
  await context.grantPermissions(['clipboard-write'], { origin: new URL(page.url()).origin });
  await page.evaluate((link) => navigator.clipboard.writeText(link), `https://www.youtube.com/shorts/${VIDEO}`);

  await page.locator('[data-action="open-youtube-link-sheet"]').click();
  await page.waitForTimeout(300);
  await expect(page.locator('[data-action="open-copied-youtube-link"]')).toHaveCount(0);
  await page.locator('[data-sheet="add-song"] [data-action="close-sheet"]').click();
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin });
  await page.locator('[data-action="open-youtube-link-sheet"]').click();

  await expect(page.locator('[data-action="open-copied-youtube-link"]')).toHaveText(youtubeCopy('ko').openCopied);
  await page.locator('[data-action="open-copied-youtube-link"]').click();
  await expect(page.locator('[data-practice-title]')).toHaveText('Copied Song');
});

test('repeats the A–B range in the YouTube player with its rest and passes, and keeps the song after a reload', async ({ page }) => {
  const { embeds } = await routeYouTube(page, { config: { durationSec: 30 } });
  await seedStore(page, { templates: [youtubeSong('yt-loop', { segment: { startSec: 10, endSec: 12, sourceDurationSec: 30 }, loopCount: 2, restSeconds: 2 })] });
  await page.goto('/');
  await openFromHome(page, 'yt-loop');
  await waitForMicrophone(page);
  await expect(page.locator('[data-transport-range]')).toHaveText('0:10.0–0:12.0');

  await page.locator('[data-action="toggle-playback"]').click();

  await expect(page.locator('.practice-stage')).toHaveText(practicePassLabel('ko', 1, 2));
  await expect(page.locator('[data-rest-countdown]')).toBeVisible({ timeout: 6_000 });
  // A tap on the video during the rest does not play it: the video pauses again and the rest goes on.
  const box = await page.locator('[data-youtube-player-host] iframe').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect.poll(async () => (await fakeLog(page)).some((entry) => entry.call === 'tap')).toBe(true);
  await expect.poll(() => page.evaluate(() => window.__fakeYouTubePlayers.at(-1).state), { timeout: 1_000 }).toBe(2);
  await expect(page.locator('[data-rest-countdown]')).toBeVisible();
  await expect(page.locator('.practice-stage')).toHaveText(practicePassLabel('ko', 2, 2), { timeout: 6_000 });
  await expect(page.locator('[data-action="toggle-playback"]')).toHaveAttribute('data-playback-state', 'idle', { timeout: 8_000 });
  const log = await fakeLog(page);
  const seeks = log.filter((entry) => entry.call === 'seekTo').map((entry) => entry.value);
  expect(seeks.slice(0, 2)).toEqual([10, 10]);
  // Each pass ends within 0.3 s of B; the rest keeps the video paused.
  const passEnds = log.filter((entry, index) => entry.call === 'pauseVideo' && entry.timeSec > 11 && log[index - 1]?.call !== 'tap');
  expect(passEnds.length).toBeGreaterThanOrEqual(2);
  for (const end of passEnds.slice(0, 2)) {
    expect(Math.abs(end.timeSec - 12)).toBeLessThanOrEqual(0.3);
  }
  expect(embeds).toHaveLength(1);

  await page.reload();
  await expect(page.locator('[data-recent-song]')).toHaveCount(1);
  await expect(page.locator('[data-recent-summary]')).toHaveText(/^YouTube · /);
  await openFromHome(page, 'yt-loop');
  await expect(page.locator('[data-transport-range]')).toHaveText('0:10.0–0:12.0');
});

test('pauses and resumes the practice with the student\'s taps on the video, and never reloads the player while it plays', async ({ page }) => {
  const { embeds } = await routeYouTube(page, { config: { durationSec: 60 } });
  await seedStore(page, { templates: [youtubeSong('yt-tap', { loopCount: 1, restSeconds: 0 }, { durationSec: 60 })] });
  await page.goto('/');
  await openFromHome(page, 'yt-tap');
  await page.evaluate(() => {
    document.querySelector('[data-youtube-player-host] iframe').__shown = true;
  });
  await waitForMicrophone(page);
  await page.locator('[data-action="toggle-playback"]').click();
  await expect(page.locator('[data-action="toggle-playback"]')).toHaveAttribute('data-playback-state', 'playing');
  await expect.poll(async () => (await fakeLog(page)).some((entry) => entry.call === 'playVideo')).toBe(true);
  // Past the first load: the video plays.
  await expect.poll(() => page.evaluate(() => window.__fakeYouTubePlayers.at(-1).state)).toBe(1);
  await page.waitForTimeout(300);

  const box = await page.locator('[data-youtube-player-host] iframe').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.locator('[data-action="toggle-playback"]')).toHaveAttribute('data-playback-state', 'paused');
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.locator('[data-action="toggle-playback"]')).toHaveAttribute('data-playback-state', 'playing');
  // An S4a change redraws the page while the song plays: the same iframe stays and no embed loads again.
  await page.locator('[data-action="open-practice-settings"]').click();
  await page.locator('[data-action="toggle-reference-display"]').click();
  await page.locator('[data-sheet-layer]:not([hidden]) .sheet-close').click();

  expect(await page.evaluate(() => document.querySelector('[data-youtube-player-host] iframe').__shown)).toBe(true);
  expect(embeds).toHaveLength(1);
  await expect(page.locator('[data-action="toggle-playback"]')).toHaveAttribute('data-playback-state', 'playing');
});

// Redesign §7 R2-1 (2026-11-21): the video's own play button before the practice runs starts it as the play button under
// it does, from the start of the pass.
test('starts the practice from the pass start with a tap on the video before any play', async ({ page }) => {
  await routeYouTube(page, { config: { durationSec: 60 } });
  await seedStore(page, { templates: [youtubeSong('yt-start-tap', { loopCount: 1, restSeconds: 0 }, { durationSec: 60 })] });
  await page.goto('/');
  await openFromHome(page, 'yt-start-tap');
  await waitForMicrophone(page);
  await expect(page.locator('[data-action="toggle-playback"]')).toHaveAttribute('data-playback-state', 'idle');
  await expect(page.locator('[data-action="toggle-playback"]')).toBeEnabled();

  const box = await page.locator('[data-youtube-player-host] iframe').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);

  await expect(page.locator('[data-action="toggle-playback"]')).toHaveAttribute('data-playback-state', 'playing');
  await expect.poll(() => page.evaluate(() => window.__fakeYouTubePlayers.at(-1).state)).toBe(1);
  expect((await fakeLog(page)).some((entry) => entry.call === 'seekTo')).toBe(true);
});

test('leaves Practice while the video still loads, with nothing failed said and no page error', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await routeYouTube(page, { config: { readyDelayMs: 5_000 } });
  await seedStore(page, { templates: [youtubeSong('yt-slow')] });
  await page.goto('/');
  await openFromHome(page, 'yt-slow');
  await waitForMicrophone(page);
  // Play while it loads: the pass waits for the player, nothing fails.
  await page.locator('[data-action="toggle-playback"]').click();
  await page.waitForTimeout(500);
  await expect(page.locator('.practice-message')).not.toHaveText(playbackFailureMessage('ko', 'unknown'));

  await page.locator('[data-action="open-library"]').click();

  await expect(page.locator('[data-practice-screen]')).toHaveCount(0, { timeout: 3_000 });
  expect(errors).toEqual([]);
  // It was never ready: the app called nothing on it.
  expect((await fakeLog(page)).map((entry) => entry.call)).toEqual(['create', 'destroy']);
});

test('keeps the practice paused when it is paused during the video\'s first load, and plays it on Play', async ({ page }) => {
  await routeYouTube(page, { config: { durationSec: 60 } });
  await seedStore(page, { templates: [youtubeSong('yt-load', { segment: { startSec: 10, endSec: 20, sourceDurationSec: 60 }, loopCount: 1, restSeconds: 0 }, { durationSec: 60 })] });
  await page.goto('/');
  await openFromHome(page, 'yt-load');
  await waitForMicrophone(page);
  const transport = page.locator('[data-action="toggle-playback"]');
  const videoState = () => page.evaluate(() => window.__fakeYouTubePlayers.at(-1).state);

  await transport.click();
  // The first load's UNSTARTED dip: the app's pause comes in it.
  await expect.poll(async () => (await fakeLog(page)).filter((entry) => entry.call === 'playVideo').length).toBe(1);
  await expect.poll(videoState).toBe(-1);
  await transport.click();
  await expect(transport).toHaveAttribute('data-playback-state', 'paused');
  await page.waitForTimeout(1_500);

  await expect(transport).toHaveAttribute('data-playback-state', 'paused');
  expect(await videoState()).not.toBe(1);
  await transport.click();
  await expect(transport).toHaveAttribute('data-playback-state', 'playing');
  await expect.poll(videoState, { timeout: 5_000 }).toBe(1);
});

test('pauses the video with the app\'s pause and plays it with its play, and a stall while it plays pauses nothing', async ({ page }) => {
  await routeYouTube(page, { config: { durationSec: 60, stallAtSec: 11 } });
  await seedStore(page, { templates: [youtubeSong('yt-stall', { segment: { startSec: 10, endSec: 13, sourceDurationSec: 60 }, loopCount: 1, restSeconds: 0 }, { durationSec: 60 })] });
  await page.goto('/');
  await openFromHome(page, 'yt-stall');
  await waitForMicrophone(page);
  const transport = page.locator('[data-action="toggle-playback"]');
  const videoState = () => page.evaluate(() => window.__fakeYouTubePlayers.at(-1).state);

  await transport.click();
  await expect(transport).toHaveAttribute('data-playback-state', 'playing');
  // The video buffers at 0:11 for a moment; the practice plays on and ends its pass at B once.
  await expect.poll(async () => (await fakeLog(page)).some((entry) => entry.call === 'pauseVideo' && entry.timeSec > 12.5), { timeout: 8_000 }).toBe(true);
  await expect(transport).toHaveAttribute('data-playback-state', 'idle');
  const passEnd = (await fakeLog(page)).find((entry) => entry.call === 'pauseVideo' && entry.timeSec > 12.5);
  expect(Math.abs(passEnd.timeSec - 13)).toBeLessThanOrEqual(0.3);

  await transport.click();
  await expect.poll(videoState).toBe(1);
  await transport.click();
  await expect(transport).toHaveAttribute('data-playback-state', 'paused');
  await expect.poll(videoState).toBe(2);
  await transport.click();
  await expect(transport).toHaveAttribute('data-playback-state', 'playing');
  await expect.poll(videoState).toBe(1);
});

test('shows why an embed-blocked video does not play, with the MR search, another link and the own file', async ({ page }) => {
  await routeYouTube(page, { config: { errors: { [BLOCKED_VIDEO]: 150 } } });
  await seedStore(page, { templates: [youtubeSong('yt-blocked', {}, { videoId: BLOCKED_VIDEO, title: '노래 제목 [MV] (Official)', durationSec: 0 })] });
  await page.goto('/');
  await openFromHome(page, 'yt-blocked', { player: false });

  const panel = page.locator('[data-youtube-panel="blocked"]');
  await expect(panel).toBeVisible();
  await expect(panel.locator('.youtube-panel-message')).toHaveText(youtubeCopy('ko').blocked);
  await expect(panel.locator('[data-youtube-search]')).toHaveAttribute('href', `https://www.youtube.com/results?search_query=${encodeURIComponent('노래 제목 MR')}`);
  await expect(page.locator('[data-youtube-player-host]')).toBeHidden();
  await expect(page.locator('[data-action="toggle-playback"]')).toBeDisabled();
  await panel.locator('[data-action="open-add-song-sheet"]').click();
  await expect(page.locator('[data-sheet-layer="add-song"]')).toBeVisible();
  await page.locator('[data-sheet="add-song"] [data-action="close-sheet"]').click();
  const chooser = page.waitForEvent('filechooser');
  await panel.locator('[data-action="pick-song-file"]').click();
  await chooser;
});

// Redesign 2026-11 §12-4 H3: the panel sits on the lane card colour inside the video-sized slot; the MR search spans the
// width and the other two share one row below it, every button at least 44 px tall.
test('lays the blocked-video panel out within the video slot, the two other ways on one row', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await routeYouTube(page, { config: { errors: { [BLOCKED_VIDEO]: 150 } } });
  await seedStore(page, { templates: [youtubeSong('yt-blocked', {}, { videoId: BLOCKED_VIDEO, title: '노래 제목 [MV] (Official)', durationSec: 0 })] });
  await page.goto('/');
  await openFromHome(page, 'yt-blocked', { player: false });
  const panel = page.locator('[data-youtube-panel="blocked"]');
  await expect(panel).toBeVisible();

  const layout = await page.evaluate(() => {
    const slot = document.querySelector('[data-youtube-slot]');
    const box = (selector) => document.querySelector(`[data-youtube-panel] ${selector}`).getBoundingClientRect();
    const card = getComputedStyle(document.querySelector('.app-shell')).getPropertyValue('--color-focus-card').trim();
    const probe = document.createElement('i');
    probe.style.color = card;
    document.body.append(probe);
    const cardRgb = getComputedStyle(probe).color;
    probe.remove();
    return {
      slotBackground: getComputedStyle(slot).backgroundColor,
      cardRgb,
      slotHeight: slot.getBoundingClientRect().height,
      slotWidth: slot.getBoundingClientRect().width,
      panelHeight: document.querySelector('[data-youtube-panel]').getBoundingClientRect().height,
      search: box('[data-youtube-search]'),
      other: box('[data-action="open-add-song-sheet"]'),
      file: box('[data-action="pick-song-file"]')
    };
  });
  expect(layout.slotBackground).toBe(layout.cardRgb);
  // The slot keeps the video's 16:9 height (at least 200 px), so nothing below moves when the panel replaces the
  // player, and the panel fits inside it (review F2).
  expect(Math.abs(layout.slotHeight - Math.max(200, (layout.slotWidth * 9) / 16))).toBeLessThan(1);
  expect(layout.panelHeight).toBeLessThanOrEqual(layout.slotHeight + 0.5);
  for (const button of [layout.search, layout.other, layout.file]) {
    expect(button.height).toBeGreaterThanOrEqual(44);
  }
  expect(Math.abs(layout.other.top - layout.file.top)).toBeLessThan(1);
  expect(layout.other.right).toBeLessThanOrEqual(layout.file.left);
  expect(layout.other.top).toBeGreaterThanOrEqual(layout.search.bottom);
});

// Redesign §12-6: the stage's buttons are one blue (the play circle's) with the stage ground as their text, and the stage
// itself is #0E1116, whatever the theme of the app. The offline panel's retry button was the one that differed.
for (const colorScheme of ['light', 'dark']) {
  test(`draws the offline panel's retry button in the stage blue on the stage ground in the ${colorScheme} theme`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await routeYouTube(page, { api: { fails: true } });
    await seedStore(page, { templates: [youtubeSong('yt-retry')] });
    await page.goto('/');
    await page.locator('[data-action="open-template"][data-template-id="yt-retry"]').click();
    await expect(page.locator('[data-youtube-panel="unreachable"]')).toBeVisible();
    // The panel appears under the pointer that opened the song: read the resting colours, which settle after the 150 ms
    // transition, so they are polled.
    await page.mouse.move(0, 0);
    await expect.poll(() => page.evaluate(() => {
      const style = (selector) => getComputedStyle(document.querySelector(selector));
      return { shell: style('.app-shell').backgroundColor, retry: style('[data-action="retry-youtube-player"]').backgroundColor, text: style('[data-action="retry-youtube-player"]').color, play: style('[data-action="toggle-playback"]').backgroundColor };
    })).toEqual({ shell: 'rgb(14, 17, 22)', retry: 'rgb(91, 132, 240)', text: 'rgb(14, 17, 22)', play: 'rgb(91, 132, 240)' });
  });
}

// Redesign §12-6: where one semitone of the lane is shorter than a line of axis text, the axis names only the C, E and G
// of each octave, and no two names overlap (the 320 px lane under a blocked-video panel).
test('names only the C, E and G on the axis of the 320 px lane under the blocked-video panel, with no names overlapping', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await routeYouTube(page, { config: { errors: { [BLOCKED_VIDEO]: 150 } } });
  await seedStore(page, { templates: [youtubeSong('yt-blocked', {}, { videoId: BLOCKED_VIDEO, title: '노래 제목 [MV] (Official)', durationSec: 0 })] });
  await page.goto('/');
  await openFromHome(page, 'yt-blocked', { player: false });
  await expect(page.locator('[data-youtube-panel="blocked"]')).toBeVisible();
  const axis = await page.evaluate(() => {
    const ticks = [...document.querySelectorAll('[data-pitch-axis] [data-pitch-semitone-tick]')].map((tick) => tick.getBoundingClientRect());
    const perSemitone = Math.abs(ticks[0].top - ticks[1].top);
    const names = [...document.querySelectorAll('[data-pitch-axis] [data-pitch-octave-label]')].map((label) => {
      const box = label.getBoundingClientRect();
      return { note: label.getAttribute('data-pitch-octave-label'), top: box.top, bottom: box.bottom };
    });
    return { perSemitone, names };
  });
  // The lane is the case under test: a semitone is shorter than the 12 px line of the axis text.
  expect(axis.perSemitone).toBeLessThan(12);
  expect(axis.names.length).toBeGreaterThanOrEqual(2);
  expect(axis.names.map((name) => name.note[0]).filter((letter) => !'CEG'.includes(letter))).toEqual([]);
  const sorted = [...axis.names].sort((first, second) => first.top - second.top);
  for (let index = 1; index < sorted.length; index += 1) {
    expect(sorted[index].top, `${sorted[index - 1].note} and ${sorted[index].note}`).toBeGreaterThanOrEqual(sorted[index - 1].bottom - 0.5);
  }
});

// Redesign 2026-11 §7 R2-1 재생 불가 YouTube 곡 (2026-11-28): a video that was blocked from the first open is not kept.
test('does not keep a song whose video was blocked from its first open, once Practice is left', async ({ page }) => {
  await routeYouTube(page, { config: { errors: { [BLOCKED_VIDEO]: 150 } } });
  await seedStore(page);
  await page.goto('/');

  await pasteLink(page, `https://youtu.be/${BLOCKED_VIDEO}`);
  await expect(page.locator('[data-youtube-panel="blocked"]')).toBeVisible();
  await page.locator('[data-action="open-library"]').click();
  await expect(page.locator('[data-view="home"]')).toBeVisible();
  await page.locator('[data-tab-bar] [data-action="open-my-songs"]').click();

  await expect(page.locator('[data-my-songs-empty]')).toBeVisible();
  await expect(page.locator('[data-song-row]')).toHaveCount(0);
  await page.reload();
  await page.locator('[data-tab-bar] [data-action="open-my-songs"]').click();
  await expect(page.locator('[data-my-songs-empty]')).toBeVisible();
});

test('keeps a song that played before and was blocked later: out of Home, marked in My songs, and unmarked once it plays again', async ({ page }) => {
  await routeYouTube(page, { config: { errors: {} } });
  await seedStore(page, {
    templates: [youtubeSong('yt-1', { lastPracticedAt: 100 }), fileSong('f1', 90), fileSong('f2', 80), fileSong('f3', 70)]
  });
  await page.goto('/');
  const setVideoError = (code) => page.evaluate((errorCode) => {
    window.__fakeYouTube.errors = errorCode === null ? {} : { dQw4w9WgXcQ: errorCode };
  }, code);
  const recentIds = () => page.locator('[data-recent-songs] [data-action="open-template"]').evaluateAll((buttons) => buttons.map((button) => button.dataset.templateId));
  await expect.poll(recentIds).toEqual(['yt-1', 'f1', 'f2']);

  await openFromHome(page, 'yt-1');
  await expect(page.locator('[data-youtube-panel]')).toHaveCount(0);
  await page.locator('[data-action="open-library"]').click();
  await expect(page.locator('[data-resume-card] [data-resume-name]')).toHaveText('Seeded Song');

  await setVideoError(101);
  await openFromHome(page, 'yt-1', { player: false });
  await expect(page.locator('[data-youtube-panel="blocked"]')).toBeVisible();
  await page.locator('[data-action="open-library"]').click();
  await expect(page.locator('[data-view="home"]')).toBeVisible();

  await expect.poll(recentIds).toEqual(['f1', 'f2', 'f3']);
  await expect(page.locator('[data-resume-card]')).toHaveCount(0);
  await page.locator('[data-tab-bar] [data-action="open-my-songs"]').click();
  await expect(page.locator('[data-song-row="yt-1"] [data-song-summary]')).toHaveText(/^재생 불가 · /);
  await page.locator('[data-song-row="yt-1"] [data-action="toggle-song-row"]').click();
  await page.locator('[data-song-row="yt-1"] [data-action="open-whole-song"]').click();
  await expect(page.locator('[data-youtube-panel="blocked"]')).toBeVisible();
  await page.locator('[data-action="open-library"]').click();
  await page.reload();
  await page.locator('[data-tab-bar] [data-action="open-my-songs"]').click();
  await expect(page.locator('[data-song-row="yt-1"] [data-song-summary]')).toHaveText(/^재생 불가 · /);

  await setVideoError(null);
  await page.locator('[data-song-row="yt-1"] [data-action="toggle-song-row"]').click();
  await page.locator('[data-song-row="yt-1"] [data-action="open-whole-song"]').click();
  await expect(page.locator('[data-youtube-player-host] iframe')).toHaveCount(1);
  await expect(page.locator('[data-youtube-panel]')).toHaveCount(0);
  // Ready is not playing: the mark stays in the store until the video plays.
  await waitForMicrophone(page);
  const storedMark = () => page.evaluate(() => new Promise((resolve) => {
    const opening = indexedDB.open('vocal-practice-helper');
    opening.onsuccess = () => {
      const reading = opening.result.transaction('templates').objectStore('templates').get('yt-1');
      reading.onsuccess = () => {
        opening.result.close();
        resolve(reading.result.source.unplayable ?? null);
      };
    };
  }));
  await page.waitForTimeout(500);
  expect(await storedMark()).toBe('blocked');
  await page.locator('[data-action="toggle-playback"]').click();
  await expect.poll(() => page.evaluate(() => window.__fakeYouTubePlayers.at(-1)?.state)).toBe(1);
  await expect.poll(storedMark).toBeNull();
  await page.locator('[data-action="open-library"]').click();
  await expect(page.locator('[data-song-row="yt-1"] [data-song-summary]')).not.toHaveText(/재생 불가/);
  await page.locator('[data-tab-bar] [data-action="open-home"]').click();
  await expect.poll(recentIds).toEqual(['yt-1', 'f1', 'f2']);
});

test('says YouTube could not be reached, and loads the player again on retry', async ({ page }) => {
  const api = { fails: true };
  await routeYouTube(page, { api });
  await seedStore(page, { templates: [youtubeSong('yt-retry')] });
  await page.goto('/');
  await page.locator('[data-action="open-template"][data-template-id="yt-retry"]').click();

  await expect(page.locator('[data-youtube-panel="unreachable"]')).toBeVisible();
  api.fails = false;
  await page.locator('[data-action="retry-youtube-player"]').click();

  await expect(page.locator('[data-youtube-panel]')).toHaveCount(0);
  await expect(page.locator('[data-youtube-player-host] iframe')).toBeVisible();
  await expect.poll(async () => (await fakeLog(page)).filter((entry) => entry.call === 'create').length).toBe(1);
});

test('blocks a frame and a script from any origin the CSP does not name', async ({ page }) => {
  await routeYouTube(page);
  await seedStore(page, { templates: [youtubeSong('yt-csp')] });
  await page.goto('/');
  await openFromHome(page, 'yt-csp');

  const violations = await page.evaluate(() => new Promise((resolve) => {
    const seen = [];
    document.addEventListener('securitypolicyviolation', (event) => {
      // A blocked frame is reported by its origin only.
      seen.push(`${event.effectiveDirective} ${new URL(event.blockedURI).origin}`);
      if (seen.length === 2) {
        resolve(seen.sort());
      }
    });
    const frame = document.createElement('iframe');
    frame.src = 'https://www.youtube.example/embed/x';
    document.body.append(frame);
    const script = document.createElement('script');
    script.src = 'https://ytimg.example/x.js';
    document.head.append(script);
  }));

  expect(violations).toEqual(['frame-src https://www.youtube.example', 'script-src-elem https://ytimg.example']);
});

/** The media area's rules at the current viewport, with the sheet or dialog open, if any. */
function playerGeometry(page) {
  return page.evaluate(() => {
    const rect = (element) => {
      const box = element.getBoundingClientRect();
      return { left: box.left, top: box.top, right: box.right, bottom: box.bottom, width: box.width, height: box.height };
    };
    const iframe = document.querySelector('[data-youtube-player-host] iframe');
    const lane = document.querySelector('[data-practice-lane]');
    const transport = document.querySelector('[data-practice-transport]');
    const scroller = document.querySelector('[data-practice-lane-scroll]');
    const covers = Array.from(document.querySelectorAll('.sheet-layer:not([hidden]), .sheet-layer:not([hidden]) .sheet-backdrop, .sheet-layer:not([hidden]) .bottom-sheet, .dialog-backdrop, .confirm-dialog'))
      .map((element) => ({ name: element.className, box: rect(element) }));
    return {
      viewport: { width: innerWidth, height: innerHeight },
      iframe: iframe ? rect(iframe) : null,
      lane: rect(lane),
      transport: rect(transport),
      pageScroll: document.scrollingElement.scrollHeight - innerHeight,
      laneScroll: scroller.scrollHeight - scroller.clientHeight,
      covers
    };
  });
}

function geometryProblems(geometry) {
  const problems = [];
  const { iframe, viewport, transport, lane } = geometry;
  if (!iframe) {
    return ['no player'];
  }
  if (iframe.left < -0.5 || iframe.top < -0.5 || iframe.right > viewport.width + 0.5 || iframe.bottom > viewport.height + 0.5) {
    problems.push(`the player [${iframe.left}, ${iframe.top}, ${iframe.right}, ${iframe.bottom}] leaves the screen`);
  }
  if (iframe.width < 199.5 || iframe.height < 199.5) {
    problems.push(`the player is ${iframe.width}×${iframe.height}`);
  }
  if (Math.abs(iframe.width - viewport.width) > 0.5 || Math.abs(iframe.height - Math.max(200, (viewport.width * 9) / 16)) > 1) {
    problems.push(`the player is ${iframe.width}×${iframe.height}, not full width at 16:9 and at least 200 px high`);
  }
  if (transport.top < -0.5 || transport.bottom > viewport.height + 0.5) {
    problems.push(`the transport [${transport.top}, ${transport.bottom}] leaves the screen`);
  }
  if (lane.height < 139.5) {
    problems.push(`the lane is ${lane.height} px high`);
  }
  if (geometry.pageScroll > 0) {
    problems.push(`the page scrolls by ${geometry.pageScroll} px`);
  }
  for (const cover of geometry.covers) {
    const { box } = cover;
    if (box.width > 0 && box.height > 0 && box.left < iframe.right && box.right > iframe.left && box.top < iframe.bottom - 0.5 && box.bottom > iframe.top) {
      problems.push(`${cover.name} [${box.top}, ${box.bottom}] lies over the player [${iframe.top}, ${iframe.bottom}]`);
    }
  }
  return problems;
}

for (const [width, height] of VIEWPORTS) {
  test(`keeps the player fully on screen and out from under every sheet at ${width}×${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await routeYouTube(page, { config: { durationSec: 30 } });
    await seedStore(page, { templates: [youtubeSong('yt-fit', { segment: { startSec: 10, endSec: 20, sourceDurationSec: 30 } })] });
    await page.goto('/');
    await openFromHome(page, 'yt-fit');
    await waitForMicrophone(page);

    const shown = await playerGeometry(page);
    expect(geometryProblems(shown)).toEqual([]);
    if (height >= 700) {
      expect(shown.laneScroll).toBeLessThanOrEqual(0);
      expect(shown.lane.height).toBeGreaterThanOrEqual(199.5);
    }
    // Scrolled to its end, only the lane moved: the player and the transport stay.
    await page.locator('[data-practice-lane-scroll]').evaluate((scroller) => scroller.scrollTo(0, scroller.scrollHeight));
    expect(geometryProblems(await playerGeometry(page))).toEqual([]);

    for (const [opener, closer] of [
      ['[data-action="open-practice-settings"]', '[data-sheet-layer]:not([hidden]) .sheet-close'],
      ['[data-action="open-range-sheet"]', '[data-sheet-layer]:not([hidden]) .sheet-close'],
      ['[data-action="toggle-recording"]', '[data-action="cancel-recording-preflight"]']
    ]) {
      await page.locator(opener).click();
      await expect(page.locator('[data-sheet-layer]:not([hidden]), .confirm-dialog')).toHaveCount(1);
      const covered = await playerGeometry(page);
      expect(covered.covers.length, opener).toBeGreaterThan(0);
      expect(geometryProblems(covered), opener).toEqual([]);
      // A press on the video under a sheet reaches neither the video nor the app.
      const before = (await fakeLog(page)).length;
      await page.mouse.click(covered.iframe.left + covered.iframe.width / 2, covered.iframe.top + covered.iframe.height / 2);
      await page.waitForTimeout(100);
      expect((await fakeLog(page)).slice(before).filter((entry) => entry.call === 'tap'), opener).toEqual([]);
      await expect(page.locator('[data-action="toggle-playback"]')).toHaveAttribute('data-playback-state', 'idle');
      await page.locator(closer).click();
      await expect(page.locator('[data-sheet-layer]:not([hidden]), .confirm-dialog')).toHaveCount(0);
    }
  });
}

/** Every rule of a one-line text (with 12 px to spare) or a wrapping text inside its box the page breaks. */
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
        if (overflows(element) || outside(element)) {
          problems.push(`${label(selector, element)} overflows`);
        }
        if (lines !== 1 || nodes.length === 0) {
          continue;
        }
        const spacer = document.createElement('span');
        spacer.style.cssText = 'display: inline-block; inline-size: 12px; block-size: 1px; margin: 0; padding: 0;';
        nodes[nodes.length - 1].after(spacer);
        const spaced = lineCount(rectsOf(nodes, spacer)) !== 1 || overflows(element) || outside(element);
        spacer.remove();
        if (spaced) {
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
        const box = element.getBoundingClientRect();
        const parent = element.parentElement.getBoundingClientRect();
        if (overflows(element) || outside(element) || box.left < parent.left - 0.5 || box.right > parent.right + 0.5) {
          problems.push(`${label(selector, element)} leaves its box`);
        }
      }
    }
    if (document.scrollingElement.scrollWidth > innerWidth) {
      problems.push(`the page is ${document.scrollingElement.scrollWidth} px wide`);
    }
    return problems;
  }, { oneLineSelectors: oneLine, wrapSelectors: wraps });
}

for (const locale of LOCALES) {
  for (const width of [320, 360]) {
    test(`fits the YouTube copy at ${width} px in ${locale}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 640 });
      await useLanguage(page, locale);
      await routeYouTube(page, { config: { errors: { [BLOCKED_VIDEO]: 150 }, rates: [0.25, 0.5, 0.75, 1, 2] } });
      await seedStore(page, {
        templates: [
          youtubeSong('yt-copy', { lastPracticedAt: 20 }, { durationSec: 0 }),
          youtubeSong('yt-blocked', { lastPracticedAt: 10 }, { videoId: BLOCKED_VIDEO })
        ]
      });
      await page.goto('/');

      expect(await textFitProblems(page, { oneLine: ['[data-action="open-youtube-link-sheet"]', '[data-recent-summary]'] })).toEqual([]);
      await page.locator('[data-action="open-youtube-link-sheet"]').click();
      await page.locator('[data-sheet="add-song"] input[name="youtube-link"]').fill('https://example.com/');
      await page.locator('[data-action="open-youtube-link"]').click();
      expect(await textFitProblems(page, {
        oneLine: ['[data-action="open-youtube-link"]', '[data-sheet="add-song"] [data-action="pick-song-file"]'],
        wraps: ['[data-karaoke-hint]', '[data-youtube-link-message]']
      })).toEqual([]);
      await page.locator('[data-sheet="add-song"] [data-action="close-sheet"]').click();

      await openFromHome(page, 'yt-copy');
      await expect(page.locator('[data-action="toggle-playback"]')).toBeVisible();
      expect(await textFitProblems(page, { oneLine: ['[data-youtube-range-hint]'] })).toEqual([]);
      await page.locator('[data-action="open-practice-settings"]').click();
      await expect(page.locator('[data-action="set-tempo-rate"]')).toHaveCount(3);
      expect(await textFitProblems(page, { oneLine: ['[data-action="set-tempo-rate"]'], wraps: ['[data-youtube-key-hint]'] })).toEqual([]);
      await page.locator('[data-sheet-layer]:not([hidden]) .sheet-close').click();
      await page.locator('[data-action="open-library"]').click();

      await openFromHome(page, 'yt-blocked', { player: false });
      await expect(page.locator('[data-youtube-panel="blocked"]')).toBeVisible();
      expect(await textFitProblems(page, {
        wraps: ['[data-youtube-panel] .youtube-panel-message', '[data-youtube-panel] [data-youtube-search]', '[data-youtube-panel] [data-action="open-add-song-sheet"]', '[data-youtube-panel] [data-action="pick-song-file"]']
      })).toEqual([]);
      expect(geometryProblems({ ...(await playerGeometry(page)), iframe: null }).filter((problem) => problem !== 'no player')).toEqual([]);
    });
  }
}

// Redesign §8: on the Android path a Home that shows a YouTube song's title, in the resume card or a recent row, has no
// banner; the AdMob plugin's web fallback logs every banner call to the console.
test.describe('the banner on Home with YouTube songs (Android path)', () => {
  function recordBannerCalls(page) {
    const calls = [];
    page.on('console', (message) => {
      const [call] = message.text().split(' ');
      if (['showBanner', 'hideBanner', 'resumeBanner', 'removeBanner'].includes(call)) {
        calls.push(call);
      }
    });
    return calls;
  }

  async function bootAndroid(page, templates, lastPractice) {
    await page.addInitScript(() => {
      window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android' };
    });
    await routeYouTube(page);
    await seedStore(page, { settings: { adConsent: 'accepted', practiceVisited: true }, templates, lastPractice });
  }

  test('shows the banner on a Home of file songs only', async ({ page }) => {
    const calls = recordBannerCalls(page);
    await bootAndroid(page, [fileSong('a', 30), fileSong('b', 20), fileSong('c', 10), youtubeSong('yt-old', { lastPracticedAt: 1 })], 'a');
    await page.goto('/');

    await expect.poll(() => calls).toContain('showBanner');
  });

  test('requests no banner while Home shows a YouTube title, also after a sheet closes, and one once none shows', async ({ page }) => {
    const calls = recordBannerCalls(page);
    await bootAndroid(page, [youtubeSong('yt-1', { lastPracticedAt: 30 }), fileSong('a', 20)], 'yt-1');
    await page.goto('/');
    await expect(page.locator('[data-resume-card] [data-resume-name]')).toHaveText('Seeded Song');
    await page.waitForTimeout(1_000);
    await page.locator('[data-action="open-youtube-link-sheet"]').click();
    await page.locator('[data-sheet="add-song"] [data-action="close-sheet"]').click();
    await page.waitForTimeout(1_000);
    expect(calls.filter((call) => call === 'showBanner' || call === 'resumeBanner')).toEqual([]);

    await page.locator('[data-tab-bar] [data-action="open-my-songs"]').click();
    await page.locator('[data-song-row="yt-1"] [data-action="toggle-song-row"]').click();
    await page.locator('[data-song-row="yt-1"] [data-action="request-delete-template"]').click();
    await page.locator('[data-action="confirm-delete-template"]').click();
    await expect(page.locator('[data-song-row="yt-1"]')).toHaveCount(0);
    await page.locator('[data-tab-bar] [data-action="open-home"]').click();

    await expect.poll(() => calls).toContain('showBanner');
  });
});
