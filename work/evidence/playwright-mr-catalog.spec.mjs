import { test, expect } from '@playwright/test';
import { entrancesEnded } from './entrances.mjs';
import { readFileSync } from 'node:fs';
import { mrCatalogCopy } from '../../src/i18n/catalog.ts';
import { CATALOG_URL, dateInDays, fixtureCatalogText, serveCatalog } from './mr-catalog-route.mjs';

// Redesign 2026-11 §7 "R2-3 구현 기준" and "R2-3d" in the production build with the test list of tests/fixtures/mr-catalog.json
// (dated by the day it runs, see mr-catalog-route.mjs): the entry under the link row of the add-song sheet, the
// list screen it opens, and what only a browser can show: rows of 44 px or more, a title cut to one line, only the
// sheet body scrolling, a Korean composition that keeps the search field, the copy at 320 and 360 px in six
// languages, the YouTube search opened outside the app, and back one step at a time. The list is served by a route:
// the build never ships the file and the app reads it from its own Pages project, so a request of it is answered here.

const FIXTURE_TEXT = fixtureCatalogText();
const FIXTURE = JSON.parse(FIXTURE_TEXT);
// The list shows only the songs with a video (owner feedback 2026-11-22); the fixture has one song without.
const LINKED = FIXTURE.items.filter((item) => item.videoId !== undefined);
const VIDEO = 'dQw4w9WgXcQ';
const LOCALES = ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'];
const LANGUAGE_TAGS = { ko: 'ko-KR', en: 'en-US', ja: 'ja-JP', 'zh-CN': 'zh-CN', 'zh-TW': 'zh-TW', es: 'es-ES' };
const FAKE_API = readFileSync(new URL('./fake-youtube-iframe-api.js', import.meta.url), 'utf8');

/** The app's store as the app creates it, filled before the app opens it: onboarding finished, the ad choice made. */
function seedStore(page) {
  return page.addInitScript(() => {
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
      request.transaction.objectStore('appSettings').put({ id: 'app-settings', onboardingCompleted: true, adConsent: 'accepted', practiceVisited: true });
    });
    request.addEventListener('success', () => request.result.close());
  });
}

function useLanguage(page, locale) {
  return page.addInitScript((tag) => {
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => [tag] });
  }, LANGUAGE_TAGS[locale]);
}

/** Serves YouTube from routes (the fake IFrame API, an embed page, no oEmbed title); every other request off the machine fails. */
async function routeYouTube(page) {
  await page.route((url) => url.hostname !== '127.0.0.1', (route) => route.abort());
  await page.route('https://www.youtube.com/iframe_api', (route) => route.fulfill({ contentType: 'text/javascript', body: FAKE_API }));
  await page.route('https://www.youtube.com/embed/**', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }));
  await page.route('https://www.youtube.com/oembed?**', (route) => route.fulfill({ status: 404, headers: { 'Access-Control-Allow-Origin': '*' }, body: 'Not Found' }));
}

/** A list of 500 songs with a video: the first with a title and an artist too long for one line (and within the 80 characters the file allows), the next two with no artist. */
function longCatalog() {
  const items = Array.from({ length: 500 }, (_, index) => ({ title: `Song number ${index + 1}`, artist: `Artist ${index + 1}`, videoId: VIDEO }));
  items[0] = { title: 'A title that is far too long to fit on one line of a narrow phone screen', artist: 'An artist whose name is also very long indeed, to be cut as well', videoId: VIDEO };
  items[1] = { title: 'A song with no artist', artist: '', videoId: VIDEO };
  items[2] = { title: 'Another song with no artist', artist: '', videoId: VIDEO };
  return JSON.stringify({ version: 1, updated: '2026-11-14', checked: dateInDays(), items });
}

const sheetLayer = (page) => page.locator('[data-sheet-layer="add-song"]');
const entry = (page) => page.locator('[data-sheet="add-song"] [data-action="open-mr-catalog"]');
const rows = (page) => page.locator('[data-sheet="add-song"] [data-mr-catalog-row]');
const searchField = (page) => page.locator('[data-sheet="add-song"] input[name="mr-search"]');
const linkField = (page) => page.locator('[data-sheet="add-song"] input[name="youtube-link"]');

async function openHomeSheet(page) {
  await page.goto('/');
  await page.locator('[data-action="open-youtube-link-sheet"]').click();
  await expect(sheetLayer(page)).toBeVisible();
}

async function openList(page) {
  await openHomeSheet(page);
  await entry(page).click();
  await expect(rows(page).first()).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await useLanguage(page, 'ko');
  await routeYouTube(page);
  await seedStore(page);
});

test('shows the entry under the link row and above the file row of the sheet opened on Home and on My songs', async ({ page }) => {
  await serveCatalog(page);
  await page.goto('/');
  for (const open of ['[data-action="open-youtube-link-sheet"]', '[data-tab-bar] [data-action="open-my-songs"]']) {
    await page.locator(open).click();
    if (open.includes('my-songs')) {
      await page.locator('[data-action="open-add-song-sheet"]').click();
    }
    await expect(sheetLayer(page)).toBeVisible();
    const boxes = await page.evaluate(() => {
      const top = (selector) => document.querySelector(`[data-sheet="add-song"] ${selector}`)?.getBoundingClientRect().top ?? null;
      return { link: top('[data-youtube-link-row]'), entry: top('[data-action="open-mr-catalog"]'), file: top('[data-action="pick-song-file"]') };
    });
    expect(boxes.link).not.toBeNull();
    expect(boxes.entry).toBeGreaterThan(boxes.link);
    expect(boxes.file).toBeGreaterThan(boxes.entry);
    await page.locator('[data-sheet="add-song"] [data-action="close-sheet"]').click();
    await expect(sheetLayer(page)).toBeHidden();
  }
});

test('reads the list on the first open only, and shows its songs with a video, each with its title and artist only', async ({ page }) => {
  const served = await serveCatalog(page);
  await openList(page);

  await expect(rows(page)).toHaveCount(LINKED.length);
  await expect(rows(page).first()).toHaveText(`${LINKED[0].title}${LINKED[0].artist}`);
  await expect(rows(page).locator('.source-badge')).toHaveCount(0);
  await page.locator('[data-action="close-mr-catalog"]').click();
  await entry(page).click();
  await expect(rows(page)).toHaveCount(LINKED.length);
  expect(served.requests).toBe(1);
});

for (const width of [320, 360]) {
  test(`keeps a row at 44 px or more with its title cut to one line, and only the sheet body scrolling, at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 640 });
    await serveCatalog(page, longCatalog());
    await openList(page);
    await entrancesEnded(page); // redesign §9-10: rows are measured where the rising sheet settles

    const measured = await page.evaluate(() => {
      const body = document.querySelector('[data-sheet="add-song"] .sheet-body');
      const rowBoxes = Array.from(document.querySelectorAll('[data-mr-catalog-row]')).slice(0, 60).map((row) => row.getBoundingClientRect().height);
      const title = document.querySelector('[data-mr-catalog-title]');
      const titleStyle = getComputedStyle(title);
      const scrolled = (element) => element.scrollHeight > element.clientHeight + 1 && ['auto', 'scroll'].includes(getComputedStyle(element).overflowY);
      return {
        shortestRow: Math.min(...rowBoxes),
        noArtistRows: Array.from(document.querySelectorAll('[data-mr-catalog-row]')).filter((row) => row.querySelector('[data-mr-catalog-artist]')?.textContent === '').map((row) => row.getBoundingClientRect().height),
        titleCut: title.scrollWidth > title.clientWidth,
        titleEllipsis: titleStyle.textOverflow === 'ellipsis' && titleStyle.whiteSpace === 'nowrap',
        titleHeight: title.getBoundingClientRect().height,
        titleLine: Number.parseFloat(titleStyle.lineHeight) || Number.parseFloat(titleStyle.fontSize) * 1.5,
        bodyScrolls: scrolled(body),
        otherScrollers: Array.from(document.querySelectorAll('[data-sheet="add-song"] [data-mr-catalog] *')).filter(scrolled).length,
        pageWidth: document.scrollingElement.scrollWidth
      };
    });
    expect(measured.shortestRow).toBeGreaterThanOrEqual(44);
    expect(measured.noArtistRows.length).toBeGreaterThanOrEqual(2);
    expect(Math.min(...measured.noArtistRows)).toBeGreaterThanOrEqual(44);
    expect(measured.titleCut).toBe(true);
    expect(measured.titleEllipsis).toBe(true);
    expect(measured.titleHeight).toBeLessThan(measured.titleLine * 1.6);
    expect(measured.bodyScrolls).toBe(true);
    expect(measured.otherScrollers).toBe(0);
    expect(measured.pageWidth).toBeLessThanOrEqual(width);

    await page.locator('[data-sheet="add-song"] .sheet-body').evaluate((body) => { body.scrollTop = body.scrollHeight / 2; });
    const afterScroll = await page.evaluate(() => {
      const body = document.querySelector('[data-sheet="add-song"] .sheet-body').getBoundingClientRect();
      const footer = document.querySelector('.mr-catalog-footer').getBoundingClientRect();
      return { pageScroll: document.scrollingElement.scrollTop, footerInside: footer.top >= body.top && footer.bottom <= body.bottom + 1, footerHeight: footer.height };
    });
    expect(afterScroll.pageScroll).toBe(0);
    expect(afterScroll.footerInside).toBe(true);
    expect(afterScroll.footerHeight).toBeGreaterThan(0);
  });
}

test('filters while a Korean word is composed, keeping the field node, its focus and the composition', async ({ page }) => {
  await serveCatalog(page);
  await openList(page);
  const field = searchField(page);
  await field.click();
  await field.evaluate((input) => { input.dataset.marker = 'same-node'; });
  const client = await page.context().newCDPSession(page);

  for (const text of ['ㅇ', '아', '아ㅇ', '아이', '아이ㅇ', '아이유']) {
    await client.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
    const state = await page.evaluate(() => {
      const input = document.querySelector('[data-sheet="add-song"] input[name="mr-search"]');
      return { sameNode: input?.dataset.marker === 'same-node', focused: document.activeElement === input };
    });
    expect(state).toEqual({ sameNode: true, focused: true });
  }
  await client.send('Input.insertText', { text: '아이유' });

  await expect(field).toHaveValue('아이유');
  await expect(rows(page)).toHaveCount(2);
  await expect(field).toBeFocused();
  expect(await field.evaluate((input) => input.dataset.marker)).toBe('same-node');
});

test('says no song was found, and shows every song again once the field is empty', async ({ page }) => {
  await serveCatalog(page);
  await openList(page);

  await searchField(page).fill('zzzz');
  await expect(page.locator('[data-mr-catalog-empty]')).toHaveText(mrCatalogCopy('ko').noMatch);
  await expect(rows(page)).toHaveCount(0);
  await searchField(page).fill('');
  await expect(rows(page)).toHaveCount(LINKED.length);
});

// Owner feedback 2026-11-22 (redesign §7 R2-3 목록 화면): a song without a video is not in the list, also not when the
// words typed match it.
test('leaves a song without a video out of the list, also when the words typed match it', async ({ page }) => {
  await serveCatalog(page);
  await openList(page);
  const noVideo = FIXTURE.items.find((item) => item.videoId === undefined);

  await expect(rows(page)).toHaveCount(LINKED.length);
  await expect(page.locator('[data-mr-catalog-title]', { hasText: noVideo.title })).toHaveCount(0);
  await expect(page.locator('[data-sheet="add-song"] [data-mr-catalog-list] a')).toHaveCount(0);
  await searchField(page).fill(noVideo.title);
  await expect(page.locator('[data-mr-catalog-empty]')).toHaveText(mrCatalogCopy('ko').noMatch);
  await expect(rows(page)).toHaveCount(0);
});

test('opens the practice of a song with a video from its row', async ({ page }) => {
  await serveCatalog(page);
  await openList(page);

  await rows(page).first().click();

  await expect(page.locator('[data-practice-screen]')).toBeVisible();
  await expect(page.locator('[data-view="practice"]')).toBeVisible();
});

test('goes back one step at a time: the in-sheet button, the browser back and then the sheet\'s close', async ({ page }) => {
  await serveCatalog(page);
  await openList(page);

  await page.locator('[data-action="close-mr-catalog"]').click();
  await expect(linkField(page)).toBeVisible();
  await expect(sheetLayer(page)).toBeVisible();

  await entry(page).click();
  await expect(rows(page).first()).toBeVisible();
  await page.goBack();
  await expect(linkField(page)).toBeVisible();
  await expect(sheetLayer(page)).toBeVisible();
  await page.goBack();
  await expect(sheetLayer(page)).toBeHidden();
  await expect(page.locator('[data-view="home"]')).toBeVisible();
});

test('says the list could not be loaded when the file is not a list, and reads again on the retry', async ({ page }) => {
  const served = await serveCatalog(page, '{"version": 2}');
  await openHomeSheet(page);
  await entry(page).click();

  await expect(page.locator('[data-mr-catalog-status]')).toHaveText(mrCatalogCopy('ko').loadFailed);
  await page.unroute(CATALOG_URL);
  await serveCatalog(page);
  await page.locator('[data-action="retry-mr-catalog"]').click();

  await expect(rows(page)).toHaveCount(LINKED.length);
  expect(served.requests).toBe(1);
});

test('reads the list from the Pages project with no credentials, and counts its 30 days from the day it was checked', async ({ page }) => {
  const requests = [];
  page.on('request', (request) => {
    if (request.url() === CATALOG_URL) {
      requests.push(request);
    }
  });
  await serveCatalog(page, fixtureCatalogText(dateInDays(-30)));
  await openList(page);

  expect(requests).toHaveLength(1);
  expect(await requests[0].headerValue('cookie')).toBeNull();
  await expect(rows(page)).toHaveCount(LINKED.length);

  await page.unroute(CATALOG_URL);
  await serveCatalog(page, fixtureCatalogText(dateInDays(-31)));
  await page.reload();
  await page.locator('[data-action="open-youtube-link-sheet"]').click();
  await entry(page).click();

  await expect(page.locator('[data-mr-catalog-status]')).toHaveText(mrCatalogCopy('ko').loadFailed);
  await expect(rows(page)).toHaveCount(0);
});

/** The copy checks, as the other specs make them: one line with 12 px to spare for labels, inside the box for text that wraps. */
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

// Redesign §7 R2-3 문구: the entry, the way back, the retry and the badge keep one line with 12 px to spare, and the
// loading, failure, no-song and hint lines wrap inside the sheet, at 320 and 360 px in every language.
for (const locale of LOCALES) {
  test(`fits the entry, the list screen and its notices at 320 and 360 px in ${locale}`, async ({ page }) => {
    test.setTimeout(60_000);
    await useLanguage(page, locale);
    const problems = [];
    const check = async (state, fit) => {
      for (const width of [320, 360]) {
        await page.setViewportSize({ width, height: 640 });
        problems.push(...(await textFitProblems(page, fit)).map((problem) => `${state} ${width}: ${problem}`));
      }
    };
    let release = () => undefined;
    const gate = new Promise((resolve) => { release = resolve; });
    await page.route(CATALOG_URL, async (route) => {
      await gate;
      await route.fulfill({ contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: FIXTURE_TEXT });
    });

    await openHomeSheet(page);
    await check('link screen', { oneLine: ['[data-action="open-mr-catalog"]'] });
    await entry(page).click();
    await expect(page.locator('[data-mr-catalog-status]')).toHaveText(mrCatalogCopy(locale).loading);
    await check('loading', { oneLine: ['[data-action="close-mr-catalog"]'], wraps: ['[data-mr-catalog-status]', '[data-mr-catalog-hint]'] });
    release();
    await expect(rows(page).first()).toBeVisible();
    await check('list', { oneLine: ['[data-action="close-mr-catalog"]'], wraps: ['[data-mr-catalog-hint]'] });
    await searchField(page).fill('zzzz');
    await check('no song', { wraps: ['[data-mr-catalog-empty]', '[data-mr-catalog-hint]'] });
    expect(await searchField(page).evaluate((input) => input.getBoundingClientRect().width)).toBeGreaterThan(200);

    await page.unroute(CATALOG_URL);
    await serveCatalog(page, 'not a list', 200);
    await page.reload();
    await page.locator('[data-action="open-youtube-link-sheet"]').click();
    await entry(page).click();
    await expect(page.locator('[data-mr-catalog-status]')).toHaveText(mrCatalogCopy(locale).loadFailed);
    await check('failed', { oneLine: ['[data-action="retry-mr-catalog"]'], wraps: ['[data-mr-catalog-status]', '[data-mr-catalog-hint]'] });
    expect(problems).toEqual([]);
  });
}
