import { test, expect } from '@playwright/test';
import { entrancesEnded } from './entrances.mjs';
import { barBottom, bottomGapProblems, setBottomInset } from './bottom-inset.mjs';
import { SAVED_WARMUP } from './saved-warmup.mjs';

// Redesign 2026-11 §4 "화면 높이 개정" (owner feedback 2 and 1-a) in the production build: a tab screen (Home, My songs,
// History) is the height of the screen at every checked size, the page never scrolls, the title line and the tab bar
// stay where they are while only the content box scrolls, its last row ends 24 px above the tab bar, a redraw keeps
// where the box was, and another tab shows its box from the top.

const SIZES = [[360, 800], [390, 844], [412, 915], [360, 700], [360, 640], [360, 568], [320, 568]];

const SONGS = Array.from({ length: 20 }, (_, index) => ({
  id: `song-${index + 1}`,
  name: `노래 ${index + 1}`,
  type: 'song',
  source: { kind: 'youtube', videoId: `abcdefghi${String(index).padStart(2, '0')}`, title: `노래 ${index + 1}`, durationSec: 200, blobKey: null },
  segment: null,
  semitoneShift: 0,
  tempoRate: 1,
  loopCount: 3,
  restSeconds: 2,
  referencePitches: [],
  sections: [],
  createdAt: 10 + index,
  updatedAt: 10 + index,
  lastPracticedAt: 100 + index
}));

/** The store as the app creates it, with onboarding finished, twenty songs and a warm-up, before the app opens it. */
function seedStore(page, templates) {
  return page.addInitScript((seeded) => {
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
      request.transaction.objectStore('appSettings').put({ id: 'app-settings', onboardingCompleted: true });
      for (const template of seeded) {
        request.transaction.objectStore('templates').put(template);
      }
    });
    request.addEventListener('success', () => request.result.close());
  }, templates);
}

test.beforeEach(async ({ page }) => {
  // A seeded YouTube song draws its thumbnail (redesign §12-3); no request leaves the machine.
  await page.route('https://i.ytimg.com/**', (route) => route.abort());
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => ['ko-KR'] });
  });
  await seedStore(page, [...SONGS, SAVED_WARMUP]);
});

const tab = (page, action) => page.locator(`[data-tab-bar] [data-action="${action}"]`);
const box = (page) => page.locator('[data-tab-screen] > [data-tab-scroll]');

/** How the current tab screen sits: the page overflow, the title line and tab bar, and the content box's ends. */
function layout(page) {
  return page.evaluate(() => {
    const rect = (selector) => document.querySelector(selector)?.getBoundingClientRect() ?? null;
    const scroller = document.querySelector('[data-tab-screen] > [data-tab-scroll]');
    const rows = scroller ? Array.from(scroller.querySelectorAll(':scope > *')).filter((element) => element.getBoundingClientRect().height > 0) : [];
    return {
      pageOverflow: document.scrollingElement.scrollHeight - innerHeight,
      headerTop: rect('[data-tab-screen] > .tab-header')?.top ?? null,
      tabBarTop: rect('[data-tab-bar]')?.top ?? null,
      boxBottom: scroller?.getBoundingClientRect().bottom ?? null,
      scrollable: scroller ? scroller.scrollHeight - scroller.clientHeight : null,
      lastRowBottom: rows.at(-1)?.getBoundingClientRect().bottom ?? null
    };
  });
}

async function open(page, screen) {
  if (screen !== 'home') {
    await tab(page, screen === 'my-songs' ? 'open-my-songs' : 'open-history').click();
  }
  await expect(page.locator(`[data-view="${screen}"]`)).toBeVisible();
  if (screen === 'my-songs') {
    await expect(page.locator('[data-song-row]')).toHaveCount(20);
    await page.locator('[data-song-row="song-20"] [data-action="toggle-song-row"]').click();
  }
  await entrancesEnded(page);
}

test('keeps Home, My songs with an open row and History the height of the screen at every size', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  const problems = [];
  for (const screen of ['home', 'my-songs', 'history']) {
    await open(page, screen);
    for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height });
      await box(page).evaluate((element) => {
        element.scrollTop = 0;
      });
      const before = await layout(page);
      if (before.pageOverflow > 0.5) {
        problems.push(`${screen} ${width}x${height}: the page is ${before.pageOverflow} px taller than the screen`);
      }
      if (before.boxBottom > before.tabBarTop + 0.5) {
        problems.push(`${screen} ${width}x${height}: the content box ends at ${before.boxBottom}, under the tab bar at ${before.tabBarTop}`);
      }
      // Scrolled to its end, the box moves its rows only: the title line and the tab bar stay, the last row is shown.
      await box(page).evaluate((element) => {
        element.scrollTop = element.scrollHeight;
      });
      const after = await layout(page);
      if (after.headerTop !== before.headerTop || after.tabBarTop !== before.tabBarTop) {
        problems.push(`${screen} ${width}x${height}: the title line or the tab bar moved (${before.headerTop}→${after.headerTop}, ${before.tabBarTop}→${after.tabBarTop})`);
      }
      if (after.lastRowBottom > after.tabBarTop - 24 + 0.5) {
        problems.push(`${screen} ${width}x${height}: the last row ends at ${after.lastRowBottom}, less than 24 px above the tab bar at ${after.tabBarTop}`);
      }
    }
    await page.setViewportSize({ width: 360, height: 800 });
  }
  expect(problems).toEqual([]);
});

test('scrolls the twenty songs of My songs inside the content box, not the page', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto('/');
  await tab(page, 'open-my-songs').click();
  await expect(page.locator('[data-song-row]')).toHaveCount(20);
  await entrancesEnded(page);

  const shown = await layout(page);
  expect(shown.scrollable).toBeGreaterThan(200);
  await page.mouse.move(180, 400);
  await page.mouse.wheel(0, 600);
  await expect.poll(() => box(page).evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  expect(await page.evaluate(() => scrollY)).toBe(0);
});

test('keeps where My songs was scrolled when a row opens, and shows another tab and the same tab pressed again from the top', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto('/');
  await tab(page, 'open-my-songs').click();
  await expect(page.locator('[data-song-row]')).toHaveCount(20);
  await box(page).evaluate((element) => {
    element.scrollTop = 300;
  });

  // Pressed where it is: a Playwright click would first scroll the row into view itself.
  await page.locator('[data-song-row="song-12"] [data-action="toggle-song-row"]').evaluate((button) => button.click());
  await expect(page.locator('[data-song-row="song-12"] [data-action="toggle-song-row"]')).toHaveAttribute('aria-expanded', 'true');
  expect(await box(page).evaluate((element) => element.scrollTop)).toBe(300);

  await tab(page, 'open-home').click();
  await expect(page.locator('[data-view="home"]')).toBeVisible();
  expect(await box(page).evaluate((element) => element.scrollTop)).toBe(0);

  await tab(page, 'open-my-songs').click();
  expect(await box(page).evaluate((element) => element.scrollTop)).toBe(0);
  await box(page).evaluate((element) => {
    element.scrollTop = 200;
  });
  await tab(page, 'open-my-songs').click();
  expect(await box(page).evaluate((element) => element.scrollTop)).toBe(0);
});

// Review finding: a field's hidden label placed against the page would make the page as tall as a row far down.
test('keeps the page the height of the screen while a song far down the list is renamed', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto('/');
  await tab(page, 'open-my-songs').click();
  await page.locator('[data-song-row="song-1"] [data-action="toggle-song-row"]').click();
  await page.locator('[data-song-row="song-1"] [data-action="rename-song"]').click();
  await expect(page.locator('[data-song-row="song-1"] input')).toBeVisible();
  await entrancesEnded(page);

  const shown = await layout(page);
  expect(shown.pageOverflow).toBeLessThanOrEqual(0.5);
  await page.evaluate(() => window.scrollTo(0, document.scrollingElement.scrollHeight));
  expect(await page.evaluate(() => scrollY)).toBe(0);
});

// Redesign 2026-11 §5-1 하단 여백 개정 (owner feedback 17): the tab bar keeps its buttons 12 px above a bottom system bar
// or a banner, and where they were with nothing under it; the content box still ends above the tab bar.
test('keeps the tab buttons 12 px above a bottom system bar or a banner, and where they were with nothing under them', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/');
  await open(page, 'home');
  const alone = await barBottom(page, '[data-tab-bar]');
  expect(alone.content).toBeCloseTo(800, 0);
  const problems = [...await bottomGapProblems(page, '[data-tab-bar]', 24), ...await bottomGapProblems(page, '[data-tab-bar]', 24, 50)];
  for (const [inset, banner] of [[24, 0], [24, 50]]) {
    await setBottomInset(page, inset, banner);
    const fit = await layout(page);
    if (fit.boxBottom > fit.tabBarTop + 0.5 || fit.pageOverflow > 0.5) {
      problems.push(`${inset} px system bar, ${banner} px banner: ${JSON.stringify(fit)}`);
    }
  }
  expect(problems).toEqual([]);
});

test('keeps every tab screen in the screen at 360×640 with a 48 px bottom system bar', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto('/');
  const problems = [];
  for (const screen of ['home', 'my-songs', 'history']) {
    await open(page, screen);
    await setBottomInset(page, 48);
    const fit = await layout(page);
    if (fit.pageOverflow > 0.5 || fit.boxBottom > fit.tabBarTop + 0.5) {
      problems.push(`${screen}: ${JSON.stringify(fit)}`);
    }
  }
  expect(problems).toEqual([]);
});
