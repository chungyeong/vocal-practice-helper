import { test, expect } from '@playwright/test';
import { Buffer } from 'node:buffer';
import { deflateSync } from 'node:zlib';
import { entrancesEnded } from './entrances.mjs';

// Redesign 2026-11 §12-3 (H2b): the 48 px icon well of a YouTube song on Home (recent songs) and in My songs is filled
// with the video's thumbnail, https://i.ytimg.com/vi/<id>/mqdefault.jpg, asked for once per video id and without a
// referrer. Only a 320×180 picture counts; an error, a block or the grey 120×90 picture of a 404 leaves the icon. The
// pictures are routed (nothing leaves the machine) and made here in Node: a solid-colour PNG of any size.

const GRACE_MS = 400;
const thumbnailUrl = (videoId) => `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`;

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, checksum]);
}

/** A solid-colour 8-bit RGB PNG of the given size. */
function solidPng(width, height, [red, green, blue]) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x += 1) {
    row.set([red, green, blue], 1 + x * 3);
  }
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

const THUMBNAIL = solidPng(320, 180, [200, 40, 40]);
const GREY_PLACEHOLDER = solidPng(120, 90, [128, 128, 128]);

const served = (route) => route.fulfill({ status: 200, contentType: 'image/png', body: THUMBNAIL });

const VIDEO_A = 'dQw4w9WgXcQ';
const VIDEO_B = 'aqz-KE-bpKQ';
const VIDEO_C = 'kJQP7kiw5Fk';
const INVALID_ID = 'not-an-id';

const youtubeSong = (id, videoId, lastPracticedAt) => ({
  id, name: `영상 ${id}`, type: 'song',
  source: { kind: 'youtube', videoId, title: `영상 ${id}`, durationSec: 180, blobKey: null },
  segment: { startSec: 40, endSec: 70, sourceDurationSec: 180 }, semitoneShift: 0, tempoRate: 1, loopCount: 3, restSeconds: 2,
  referencePitches: [], sections: [], createdAt: 1, updatedAt: 1, lastPracticedAt
});
const fileSong = (id, lastPracticedAt) => ({
  id, name: `파일 ${id}`, type: 'song',
  source: { name: `${id}.mp3`, mimeType: 'audio/mpeg', durationSec: 120, sizeBytes: 10, decodeStatus: 'ready', blobKey: `${id}:source` },
  segment: null, semitoneShift: 0, loopCount: 3, restSeconds: 2, referencePitches: [], sections: [], createdAt: 1, updatedAt: 1, lastPracticedAt
});

function seed(page, { templates = [], last = null } = {}) {
  return page.addInitScript(([templates, last]) => {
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
    });
    request.addEventListener('success', () => request.result.close());
  }, [templates, last]);
}

/** Routes the thumbnail host to `respond`; `seen` collects every request that reaches it. */
async function routeThumbnails(page, respond) {
  const seen = [];
  await page.route('https://i.ytimg.com/**', (route) => {
    seen.push(route.request());
    return respond(route);
  });
  return seen;
}

const urlsOf = (seen) => seen.map((request) => request.url());
const countOf = (seen, videoId) => urlsOf(seen).filter((url) => url === thumbnailUrl(videoId)).length;

test.use({ colorScheme: 'light' });

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
});

// The app is settled when no entrance runs; a short grace after that lets a request that was going to leave do so.
async function settle(page) {
  await entrancesEnded(page);
  await page.waitForTimeout(GRACE_MS);
}

const homeWell = (page, videoId) => page.locator(`[data-recent-song] [data-song-art-id="${videoId}"]`);
const songsWell = (page, videoId) => page.locator(`[data-song-row] [data-song-art-id="${videoId}"]`);

async function openMySongs(page) {
  await page.locator('[data-tab-bar] [data-action="open-my-songs"]').click();
  await expect(page.locator('[data-my-songs-screen]')).toBeVisible();
}

async function openHome(page) {
  await page.locator('[data-tab-bar] [data-action="open-home"]').click();
  await expect(page.locator('[data-home-screen]')).toBeVisible();
}

/** The picture is in the well, fills it, and is made as the SDD asks: cropped to cover about the centre, clipped by the well, no alt text, no referrer. */
async function expectThumbnailFilling(well, videoId) {
  const image = well.locator('img');
  await expect(image).toHaveCount(1);
  await expect(well.locator('img')).toHaveJSProperty('complete', true);
  const found = await well.evaluate((element) => {
    const picture = element.querySelector('img');
    const style = getComputedStyle(picture);
    const wellStyle = getComputedStyle(element);
    const pictureBox = picture.getBoundingClientRect();
    const wellBox = element.getBoundingClientRect();
    return {
      objectFit: style.objectFit,
      objectPosition: style.objectPosition,
      overflow: wellStyle.overflow,
      picture: { width: Math.round(pictureBox.width), height: Math.round(pictureBox.height) },
      well: { width: Math.round(wellBox.width), height: Math.round(wellBox.height) },
      natural: { width: picture.naturalWidth, height: picture.naturalHeight },
      src: picture.currentSrc,
      alt: picture.getAttribute('alt'),
      referrerPolicy: picture.referrerPolicy,
      ariaHidden: element.getAttribute('aria-hidden')
    };
  });
  expect(found).toEqual({
    objectFit: 'cover',
    objectPosition: '50% 50%',
    overflow: 'hidden',
    picture: { width: 48, height: 48 },
    well: { width: 48, height: 48 },
    natural: { width: 320, height: 180 },
    src: thumbnailUrl(videoId),
    alt: '',
    referrerPolicy: 'no-referrer',
    ariaHidden: 'true'
  });
}

/** No picture element in the well, and the source icon is what shows. */
async function expectIconOnly(well) {
  await expect(well.locator('img')).toHaveCount(0);
  await expect(well.locator('svg')).toBeVisible();
}

test('fills the 48 px well of a YouTube song on Home with its thumbnail, cropped to cover', async ({ page }) => {
  const seen = await routeThumbnails(page, served);
  await seed(page, { templates: [youtubeSong('yt-1', VIDEO_A, 30)] });
  await page.goto('/');
  await expect(page.locator('[data-recent-song]')).toHaveCount(1);
  await entrancesEnded(page);

  await expectThumbnailFilling(homeWell(page, VIDEO_A), VIDEO_A);
  expect(urlsOf(seen)).toEqual([thumbnailUrl(VIDEO_A)]);
});

test('fills the 48 px well of a YouTube song in My songs with its thumbnail, cropped to cover', async ({ page }) => {
  const seen = await routeThumbnails(page, served);
  await seed(page, { templates: [youtubeSong('yt-1', VIDEO_A, 30), fileSong('f-1', 20)] });
  await page.goto('/');
  await openMySongs(page);
  await entrancesEnded(page);

  await expectThumbnailFilling(songsWell(page, VIDEO_A), VIDEO_A);
  // The file song's well keeps its icon and asks for nothing.
  await expectIconOnly(page.locator('[data-song-row="f-1"] .song-icon'));
  expect(urlsOf(seen)).toEqual([thumbnailUrl(VIDEO_A)]);
});

const FAILURES = [
  ['a 404 that carries the grey 120×90 picture', (route) => route.fulfill({ status: 404, contentType: 'image/png', body: GREY_PLACEHOLDER })],
  ['a 200 that carries a picture that is not 320×180', (route) => route.fulfill({ status: 200, contentType: 'image/png', body: GREY_PLACEHOLDER })],
  ['an aborted request', (route) => route.abort()]
];

for (const [name, respond] of FAILURES) {
  test(`keeps the icon and no picture element on ${name}, on Home and in My songs, and asks once`, async ({ page }) => {
    const seen = await routeThumbnails(page, respond);
    await seed(page, { templates: [youtubeSong('yt-1', VIDEO_A, 30)] });
    await page.goto('/');
    await expect(page.locator('[data-recent-song]')).toHaveCount(1);
    await expect.poll(() => countOf(seen, VIDEO_A), { message: 'the thumbnail was asked for' }).toBe(1);
    await settle(page);
    await expectIconOnly(homeWell(page, VIDEO_A));

    await openMySongs(page);
    await settle(page);
    await expectIconOnly(songsWell(page, VIDEO_A));

    await openHome(page);
    await settle(page);
    await expectIconOnly(homeWell(page, VIDEO_A));
    // A failed id is not asked for again by a redraw or a tab change.
    expect(countOf(seen, VIDEO_A)).toBe(1);
  });
}

test('shows the icon and no picture element while the response is held, then the picture once it is released', async ({ page }) => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const seen = await routeThumbnails(page, async (route) => {
    await gate;
    await served(route);
  });
  await seed(page, { templates: [youtubeSong('yt-1', VIDEO_A, 30)] });
  // A held image request holds the window load event too (the app waits for no load event), so wait for the document only.
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('[data-recent-song]')).toHaveCount(1);
  await expect.poll(() => countOf(seen, VIDEO_A), { message: 'the thumbnail was asked for' }).toBe(1);
  await settle(page);

  await expectIconOnly(homeWell(page, VIDEO_A));
  // A tab change while it is held neither draws a picture nor asks again.
  await openMySongs(page);
  await settle(page);
  await expectIconOnly(songsWell(page, VIDEO_A));
  expect(countOf(seen, VIDEO_A)).toBe(1);

  release();
  await expectThumbnailFilling(songsWell(page, VIDEO_A), VIDEO_A);
  await openHome(page);
  await entrancesEnded(page);
  await expectThumbnailFilling(homeWell(page, VIDEO_A), VIDEO_A);
  expect(countOf(seen, VIDEO_A)).toBe(1);
});

test('asks exactly once per video id across Home, My songs and Home again', async ({ page }) => {
  const seen = await routeThumbnails(page, served);
  await seed(page, { templates: [youtubeSong('yt-1', VIDEO_A, 40), youtubeSong('yt-2', VIDEO_B, 30), fileSong('f-1', 20)] });
  await page.goto('/');
  await expect(page.locator('[data-recent-song]')).toHaveCount(3);
  await expectThumbnailFilling(homeWell(page, VIDEO_A), VIDEO_A);
  await expectThumbnailFilling(homeWell(page, VIDEO_B), VIDEO_B);

  await openMySongs(page);
  await expectThumbnailFilling(songsWell(page, VIDEO_A), VIDEO_A);
  await expectThumbnailFilling(songsWell(page, VIDEO_B), VIDEO_B);

  await openHome(page);
  await expectThumbnailFilling(homeWell(page, VIDEO_A), VIDEO_A);
  await expectThumbnailFilling(homeWell(page, VIDEO_B), VIDEO_B);
  await settle(page);

  expect(countOf(seen, VIDEO_A)).toBe(1);
  expect(countOf(seen, VIDEO_B)).toBe(1);
  expect(seen).toHaveLength(2);
});

test('sends no Referer with a thumbnail request, while a plain image to the same host does carry one', async ({ page }) => {
  const seen = await routeThumbnails(page, served);
  await seed(page, { templates: [youtubeSong('yt-1', VIDEO_A, 40), youtubeSong('yt-2', VIDEO_B, 30)] });
  await page.goto('/');
  await expect(page.locator('[data-recent-song]')).toHaveCount(2);
  await expect.poll(() => seen.length, { message: 'both thumbnails were asked for' }).toBe(2);
  await openMySongs(page);
  await settle(page);

  // The control: an image the test adds without a referrer policy, to the same routed host.
  const controlUrl = thumbnailUrl(VIDEO_C);
  await page.evaluate((source) => new Promise((resolve) => {
    const control = new Image();
    control.addEventListener('load', resolve);
    control.addEventListener('error', resolve);
    control.src = source;
    document.body.append(control);
  }), controlUrl);
  await expect.poll(() => countOf(seen, VIDEO_C), { message: 'the control image reached the routed host' }).toBe(1);

  const headersOf = async (request) => ({ url: request.url(), referer: (await request.allHeaders()).referer });
  const control = await headersOf(seen.find((request) => request.url() === controlUrl));
  expect(control.referer, 'the control image carries the page as its Referer').toMatch(/^http:\/\/127\.0\.0\.1/);

  const thumbnails = await Promise.all(seen.filter((request) => request.url() !== controlUrl).map(headersOf));
  expect(thumbnails.map((entry) => entry.url).sort()).toEqual([thumbnailUrl(VIDEO_A), thumbnailUrl(VIDEO_B)].sort());
  expect(thumbnails.filter((entry) => entry.referer !== undefined)).toEqual([]);
});

test('asks for no thumbnail of a file song or of a video id that is not 11 valid characters, and keeps their icons', async ({ page }) => {
  const seen = await routeThumbnails(page, served);
  await seed(page, { templates: [youtubeSong('yt-ok', VIDEO_A, 40), youtubeSong('yt-bad', INVALID_ID, 30), fileSong('f-1', 20)] });
  await page.goto('/');
  await expect(page.locator('[data-recent-song]')).toHaveCount(3);
  await expectThumbnailFilling(homeWell(page, VIDEO_A), VIDEO_A);
  await settle(page);

  const wells = page.locator('[data-recent-song]');
  await expectIconOnly(wells.nth(1).locator('.song-icon'));
  await expectIconOnly(wells.nth(2).locator('.song-icon'));
  await openMySongs(page);
  await settle(page);
  await expectIconOnly(page.locator('[data-song-row="yt-bad"] .song-icon'));
  await expectIconOnly(page.locator('[data-song-row="f-1"] .song-icon'));
  expect(urlsOf(seen)).toEqual([thumbnailUrl(VIDEO_A)]);
});

test('asks for no thumbnail on a Home whose only YouTube song is the resume card, and does once My songs lists it', async ({ page }) => {
  const seen = await routeThumbnails(page, served);
  await seed(page, {
    templates: [youtubeSong('yt-old', VIDEO_A, 10), fileSong('f-1', 20), fileSong('f-2', 30), fileSong('f-3', 40)],
    last: 'yt-old'
  });
  await page.goto('/');
  await expect(page.locator('[data-resume-card]')).toBeVisible();
  await expect(page.locator('[data-recent-song]')).toHaveCount(3);
  await settle(page);
  expect(urlsOf(seen)).toEqual([]);
  await expect(page.locator('[data-resume-card] img')).toHaveCount(0);

  // The control for the claim above: the same song, once a list that is in scope shows it, is asked for.
  await openMySongs(page);
  await expectThumbnailFilling(songsWell(page, VIDEO_A), VIDEO_A);
  expect(urlsOf(seen)).toEqual([thumbnailUrl(VIDEO_A)]);
});

test('asks once for every YouTube song of a long My songs list, also for the rows below the screen that were never scrolled to', async ({ page }) => {
  const seen = await routeThumbnails(page, served);
  const videoIds = Array.from({ length: 15 }, (_, index) => `vid${String(index).padStart(8, '0')}`);
  await seed(page, { templates: videoIds.map((videoId, index) => youtubeSong(`yt-${index}`, videoId, 100 - index)) });
  await page.goto('/');
  await openMySongs(page);
  await settle(page);

  await expect(page.locator('[data-song-row]')).toHaveCount(videoIds.length);
  // The last row is below the 844 px screen: nothing here scrolls, and its picture is asked for all the same.
  const lastTop = await page.locator('[data-song-row]').last().evaluate((row) => row.getBoundingClientRect().top);
  expect(lastTop, 'the last row is below the screen').toBeGreaterThan(844);
  for (const videoId of videoIds) {
    expect(countOf(seen, videoId), `requests for ${videoId}`).toBe(1);
  }
  expect(seen).toHaveLength(videoIds.length);
});
