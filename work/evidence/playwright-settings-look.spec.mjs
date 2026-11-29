import { test, expect } from '@playwright/test';
import { entrancesEnded } from './entrances.mjs';

// Redesign 2026-11 §4 S11 "시안 반영" (redesign-mockups/png/Settings.png), read from computed style and layout boxes at
// 390×844 in the light theme: the back button with a chevron and the page name as the title, each group a small muted
// title over one white card, the parts without frames of their own, and a choice of a few as one light strip with the
// chosen part white and outlined in blue (the theme's three in one row).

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

test.use({ colorScheme: 'light' });

const look = (page, selector) => page.evaluate((selector) => {
  const element = document.querySelector(selector);
  const style = getComputedStyle(element);
  const box = element.getBoundingClientRect();
  return {
    background: style.backgroundColor, color: style.color, border: style.borderTopColor, borderWidth: style.borderTopWidth, radius: style.borderTopLeftRadius,
    fontSize: style.fontSize, fontWeight: style.fontWeight, top: Math.round(box.top), left: Math.round(box.left), width: Math.round(box.width)
  };
}, selector);

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seed(page);
  await page.goto('/');
  await page.locator('[data-action="open-settings"]').click();
  await expect(page.locator('.settings-page')).toBeVisible();
  await entrancesEnded(page);
});

test('goes back with a chevron named by where it goes, and sets the page name beside it as a 26 px title', async ({ page }) => {
  const back = page.locator('.notebook-header > .button-quiet');
  await expect(back).toHaveAccessibleName('홈');
  // Redesign §4 "같은 역할 컴포넌트 — 아이콘 버튼" (2026-11-22): the same back arrow as Practice's, not a drawn chevron.
  await expect(back.locator('svg path')).toHaveAttribute('d', 'M15 18l-6-6 6-6');
  expect(await page.evaluate(() => getComputedStyle(document.querySelector('.notebook-header > .button-quiet'), '::before').content)).toBe('none');
  const title = await look(page, '.notebook-header .page-label');
  expect({ fontSize: title.fontSize, fontWeight: title.fontWeight, color: title.color }).toEqual({ fontSize: '26px', fontWeight: '700', color: 'rgb(25, 31, 40)' });
  const backBox = await back.boundingBox();
  expect(title.left).toBeGreaterThanOrEqual(Math.round(backBox.x + backBox.width));
});

// Redesign §12-6: only the weights 400, 600 and 700 are used (an unchosen theme option is 400), and no kicker line is drawn.
test('uses only the weights 400, 600 and 700 and draws no kicker line in Settings', async ({ page }) => {
  const found = await page.evaluate(() => ({
    weights: [...new Set(Array.from(document.querySelectorAll('.app-shell, .app-shell *'), (element) => getComputedStyle(element).fontWeight))].sort(),
    kickers: document.querySelectorAll('.kicker').length
  }));
  expect(found.weights.filter((weight) => !['400', '600', '700'].includes(weight))).toEqual([]);
  expect(found.kickers).toBe(0);
});

// The longest back and page names of a subpage are those of a saved take opened from Settings in es: back to
// "Configuración", page "Resultado". The header carries them here so they meet the 320 px width.
test('keeps the back button and the page name apart at 320 px with the longest names', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.evaluate(() => {
    const back = document.querySelector('.notebook-header > .button-quiet');
    (back.querySelector('.visually-hidden') ?? back).textContent = 'Configuración';
    document.querySelector('.notebook-header .page-label').textContent = 'Resultado';
  });
  const rects = await page.evaluate(() => {
    const back = document.querySelector('.notebook-header > .button-quiet').getBoundingClientRect();
    const title = document.querySelector('.notebook-header .page-label');
    return { backRight: back.right, titleLeft: title.getBoundingClientRect().left, titleFits: title.scrollWidth <= title.clientWidth };
  });
  expect(rects.titleLeft).toBeGreaterThanOrEqual(rects.backRight);
  expect(rects.titleFits).toBe(true);
});

// Redesign §4 "같은 역할 컴포넌트 — 그룹 제목" (2026-11-22): a group title of Settings is a group title like Home's.
test('sets each group as a 15 px bold title over one white card whose parts have no frames of their own', async ({ page }) => {
  const title = await look(page, '#settings-group-general');
  expect({ fontSize: title.fontSize, color: title.color }).toEqual({ fontSize: '15px', color: 'rgb(25, 31, 40)' });
  const first = await look(page, '[data-settings-group="general"] > .language-settings');
  expect({ background: first.background, radius: first.radius, borderWidth: first.borderWidth }).toEqual({ background: 'rgb(255, 255, 255)', radius: '20px', borderWidth: '1px' });
  // The second part continues the card: no top border of its own and square corners; the hairline above it divides.
  const second = await look(page, '[data-settings-group="general"] > .theme-settings');
  expect({ background: second.background, radius: second.radius }).toEqual({ background: 'rgb(255, 255, 255)', radius: '0px' });
  // Redesign §12-1: the card's own edge is not drawn, but a hairline still divides its parts, and none closes the last.
  const edges = await page.evaluate(() => Array.from(document.querySelectorAll('[data-settings-group="general"] > :not(.settings-group-title)'), (part) => {
    const style = getComputedStyle(part);
    return { side: style.borderLeftColor, bottom: style.borderBottomColor };
  }));
  expect(edges.length).toBeGreaterThan(1);
  for (const edge of edges.slice(0, -1)) {
    expect(edge).toEqual({ side: 'rgba(0, 0, 0, 0)', bottom: 'rgb(229, 232, 235)' });
  }
  expect(edges.at(-1)).toEqual({ side: 'rgba(0, 0, 0, 0)', bottom: 'rgba(0, 0, 0, 0)' });
  const legend = await look(page, '.language-settings legend');
  expect({ fontSize: legend.fontSize, fontWeight: legend.fontWeight }).toEqual({ fontSize: '15px', fontWeight: '700' });
});

test('shows a choice of a few as one light strip with the chosen part white and outlined in blue, the three themes in one row', async ({ page }) => {
  expect((await look(page, '.theme-settings .theme-options')).background).toBe('rgb(242, 244, 246)');
  const chosen = await look(page, '.theme-settings [aria-pressed="true"]');
  expect({ background: chosen.background, border: chosen.border, color: chosen.color }).toEqual({ background: 'rgb(255, 255, 255)', border: 'rgba(0, 0, 0, 0)', color: 'rgb(25, 31, 40)' });
  const tops = await page.evaluate(() => Array.from(document.querySelectorAll('.theme-settings [data-theme-option]'), (option) => Math.round(option.getBoundingClientRect().top)));
  expect(new Set(tops).size).toBe(1);
});
