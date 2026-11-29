import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { entrancesEnded } from './entrances.mjs';

// Redesign 2026-11 §4 "같은 역할 컴포넌트" (owner feedback 16, 2026-11-22): the eight empty states of the app are one
// card, read from computed style and layout boxes in the production build. Each has an icon on the left and
// left-aligned text, with the same padding, radius, background, type, icon and height, whether its text takes one
// line or two.

const CATALOG_TEXT = readFileSync(new URL('../../tests/fixtures/mr-catalog.json', import.meta.url), 'utf8');
const LANGUAGE_TAGS = { ko: 'ko-KR', en: 'en-US' };

// A file song with no sections and no takes, for the section and take lists of an open song.
const SONG = {
  id: 'f-1', name: '너의 모든 순간', type: 'song',
  source: { name: 'a.mp3', mimeType: 'audio/mpeg', durationSec: 120, sizeBytes: 10, decodeStatus: 'ready', blobKey: 'f-1:source' },
  segment: null, semitoneShift: 0, loopCount: 3, restSeconds: 2, referencePitches: [], sections: [], createdAt: 1, updatedAt: 1, lastPracticedAt: 20
};

function seed(page, locale, templates = []) {
  return page.addInitScript(([tag, templates]) => {
    if (location.protocol === 'about:') {
      return;
    }
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => [tag] });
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
    });
    request.addEventListener('success', () => request.result.close());
  }, [LANGUAGE_TAGS[locale], templates]);
}

/** What makes the card look as it does: its box, its type, and where its icon and text sit in it. */
const card = (locator) => locator.evaluate((element) => {
  const style = getComputedStyle(element);
  const box = element.getBoundingClientRect();
  const icon = element.querySelector(':scope > svg');
  const text = element.querySelector(':scope > .empty-state-text');
  const iconBox = icon?.getBoundingClientRect();
  const textBox = text?.getBoundingClientRect();
  // The ground the card lies on: the first ancestor that paints one (the page when none does).
  let backdrop = element.parentElement;
  while (backdrop && getComputedStyle(backdrop).backgroundColor === 'rgba(0, 0, 0, 0)') {
    backdrop = backdrop.parentElement;
  }
  return {
    backdrop: backdrop ? getComputedStyle(backdrop).backgroundColor : 'rgba(0, 0, 0, 0)',
    padding: [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft].join(' '),
    radius: style.borderTopLeftRadius,
    background: style.backgroundColor,
    color: style.color,
    fontSize: style.fontSize,
    lineHeight: style.lineHeight,
    icon: iconBox ? { width: Math.round(iconBox.width), height: Math.round(iconBox.height), left: Math.round(iconBox.left - box.left), color: getComputedStyle(icon).color } : null,
    textAlign: text ? getComputedStyle(text).textAlign : null,
    textRightOfIcon: Boolean(iconBox && textBox && textBox.left >= iconBox.right),
    height: Math.round(box.height),
    textLines: text && textBox ? Math.round(textBox.height / parseFloat(getComputedStyle(text).lineHeight)) : 0
  };
});

/** Reads the eight empty states of a fresh app (and of a song with no sections and no takes) in one language at 390×844. */
async function emptyStates(browser, locale, colorScheme = 'light') {
  const read = {};
  const open = async (templates = []) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme });
    const page = await context.newPage();
    await page.route('**/catalog/mr-catalog.json', (route) => route.fulfill({ contentType: 'application/json', body: CATALOG_TEXT }));
    await seed(page, locale, templates);
    await page.goto('/');
    await expect(page.locator('[data-tab-bar]')).toBeVisible();
    return { context, page };
  };
  const settled = async (page, selector) => {
    await expect(page.locator(selector)).toBeVisible();
    await entrancesEnded(page);
    return card(page.locator(selector));
  };

  const fresh = await open();
  const { page } = fresh;
  read.home = await settled(page, '[data-resume-empty]');
  await page.locator('[data-action="open-youtube-link-sheet"]').click();
  await page.locator('[data-sheet="add-song"] [data-action="open-mr-catalog"]').click();
  await expect(page.locator('[data-sheet="add-song"] [data-mr-catalog-row]').first()).toBeVisible();
  await page.locator('[data-sheet="add-song"] input[name="mr-search"]').fill('zzzz');
  read.mrSearch = await settled(page, '[data-mr-catalog-empty]');
  await page.reload();
  await expect(page.locator('[data-resume-empty]')).toBeVisible();
  await page.locator('[data-tab-bar] [data-action="open-my-songs"]').click();
  read.mySongs = await settled(page, '[data-my-songs-empty]');
  await page.locator('[data-tab-bar] [data-action="open-history"]').click();
  read.history = await settled(page, '[data-history-empty]');
  read.historyRange = await settled(page, '[data-history-range-empty]');
  await page.locator('[data-tab-bar] [data-action="open-home"]').click();
  await page.locator('[data-action="open-settings"]').click();
  read.recordings = await settled(page, '[data-saved-recordings-empty]');
  await fresh.context.close();

  const withSong = await open([SONG]);
  await withSong.page.locator('[data-tab-bar] [data-action="open-my-songs"]').click();
  await withSong.page.locator('[data-song-row="f-1"] [data-action="toggle-song-row"]').click();
  read.sections = await settled(withSong.page, '[data-no-sections]');
  read.takes = await settled(withSong.page, '[data-take-empty]');
  await withSong.context.close();
  return read;
}

for (const locale of ['ko', 'en']) {
  test(`draws the eight empty states as one card, with an icon on the left and the same box and type, in ${locale}`, async ({ browser }) => {
    const read = await emptyStates(browser, locale);
    expect(Object.keys(read)).toHaveLength(8);

    // Home's card is the one the owner chose (icon on the left, left-aligned text): every empty state matches it.
    expect(read.home.icon).toMatchObject({ width: 24, height: 24, left: 16 });
    expect(read.home).toMatchObject({ padding: '16px 16px 16px 16px', textAlign: 'start', textRightOfIcon: true, textLines: 1 });
    const { height: homeHeight, textLines: _homeLines, background: _homeBackground, backdrop: _homeBackdrop, ...homeLook } = read.home;
    for (const [name, { height, textLines, background: _background, backdrop: _backdrop, ...look }] of Object.entries(read)) {
      // Every detail but the ground is the shared card's; the ground is checked against what it lies on, below.
      expect(look, name).toEqual({ ...homeLook, icon: { ...homeLook.icon, color: look.icon.color } });
      // A card is two lines of text tall: one line or two give the same height, only a third line makes it taller.
      if (textLines <= 2) {
        expect(height, `${name}: ${textLines} lines`).toBe(homeHeight);
      } else {
        expect(height, `${name}: ${textLines} lines`).toBeGreaterThan(homeHeight);
      }
    }
  });
}

// DESIGN.md "Cards / Containers": the empty state is a plane. It is Paper White on the page grey and the page grey on a white
// sheet or plane, so in every place and both themes its ground differs from the one it lies on; its icon is the tertiary ink
// (the One Blue Rule: blue is for what is pressed).
const INK_TERTIARY = { light: 'rgb(139, 149, 161)', dark: 'rgb(139, 139, 150)' };
const RAISED = { light: 'rgb(255, 255, 255)', dark: 'rgb(32, 32, 39)' };
const PAGE_GREY = { light: 'rgb(242, 244, 246)', dark: 'rgb(44, 44, 53)' };

for (const colorScheme of ['light', 'dark']) {
  test(`lays every empty state as a visible plane with a tertiary icon in the ${colorScheme} theme`, async ({ browser }) => {
    const read = await emptyStates(browser, 'ko', colorScheme);
    expect(Object.keys(read)).toHaveLength(8);
    for (const [name, card] of Object.entries(read)) {
      expect(card.background, `${name} ground`).not.toBe(card.backdrop);
      expect(card.icon.color, `${name} icon`).toBe(INK_TERTIARY[colorScheme]);
    }
    // On the page: raised. On a white plane or sheet: the page grey.
    for (const name of ['home', 'mySongs', 'history', 'sections', 'takes']) {
      expect(read[name].backdrop, `${name} backdrop`).toBe(colorScheme === 'light' ? 'rgb(242, 244, 246)' : 'rgb(23, 23, 28)');
      expect(read[name].background, `${name} ground`).toBe(RAISED[colorScheme]);
    }
    for (const name of ['mrSearch', 'historyRange', 'recordings']) {
      expect(read[name].background, `${name} ground`).toBe(PAGE_GREY[colorScheme]);
    }
  });
}
