import { test, expect } from '@playwright/test';
import { entrancesEnded } from './entrances.mjs';

// Redesign 2026-11 §4 S11 "시안 반영" (redesign-mockups/png/Settings.png), read from computed style and layout boxes at
// 390×844 in the light theme: the back button with a chevron and the page name as the title, each group a small muted
// title over one white card, the parts without frames of their own, and a choice of a few as one light strip with the
// chosen part white and outlined in blue (the theme's three in one row).

function seed(page, { templates = [], last = null, languages = ['ko-KR'] } = {}) {
  return page.addInitScript(([templates, last, languages]) => {
    if (location.protocol === 'about:') {
      return;
    }
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => languages });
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
  }, [templates, last, languages]);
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
  const legend = await look(page, '.language-settings .language-settings-label');
  expect({ fontSize: legend.fontSize, fontWeight: legend.fontWeight }).toEqual({ fontSize: '15px', fontWeight: '700' });
});

test('shows a choice of a few as one light strip with the chosen part white and outlined in blue, the three themes in one row', async ({ page }) => {
  expect((await look(page, '.theme-settings .theme-options')).background).toBe('rgb(242, 244, 246)');
  const chosen = await look(page, '.theme-settings [aria-pressed="true"]');
  expect({ background: chosen.background, border: chosen.border, color: chosen.color }).toEqual({ background: 'rgb(255, 255, 255)', border: 'rgba(0, 0, 0, 0)', color: 'rgb(25, 31, 40)' });
  const tops = await page.evaluate(() => Array.from(document.querySelectorAll('.theme-settings [data-theme-option]'), (option) => Math.round(option.getBoundingClientRect().top)));
  expect(new Set(tops).size).toBe(1);
});

// Redesign §12-8 (H5c): the language is one row, its name over its value, that opens a sheet of the seven choices.
const LANGUAGE_ROW = '[data-action="open-language-sheet"]';

test('sets the language as one row of at least 44 px with its name over its value and a chevron', async ({ page }) => {
  const row = page.locator(LANGUAGE_ROW);
  await expect(row).toHaveAttribute('aria-haspopup', 'dialog');
  await expect(row.locator('[data-language-label]')).toHaveText('언어');
  await expect(row.locator('[data-language-value]')).toHaveText('기기 언어 · 한국어');
  const boxes = await page.evaluate(() => {
    const row = document.querySelector('[data-action="open-language-sheet"]');
    const label = row.querySelector('[data-language-label]').getBoundingClientRect();
    const value = row.querySelector('[data-language-value]').getBoundingClientRect();
    const chevron = row.querySelector('.language-settings-chevron').getBoundingClientRect();
    return { row: row.getBoundingClientRect().toJSON(), label: label.toJSON(), value: value.toJSON(), chevron: chevron.toJSON(), legends: document.querySelectorAll('.language-settings legend').length };
  });
  expect(boxes.row.height).toBeGreaterThanOrEqual(44);
  expect(boxes.value.top).toBeGreaterThanOrEqual(boxes.label.bottom);
  expect(boxes.chevron.left).toBeGreaterThanOrEqual(Math.max(boxes.label.right, boxes.value.right) - 1);
  expect(boxes.chevron.right).toBeLessThanOrEqual(boxes.row.right);
  expect(boxes.legends).toBe(0);
  const value = await look(page, '[data-language-value]');
  expect({ fontSize: value.fontSize, color: value.color }).toEqual({ fontSize: '14px', color: 'rgb(78, 89, 104)' });
});

test('opens the sheet from the bottom with seven rows of at least 44 px, checks the current one, and applies a choice at once', async ({ page }) => {
  await page.locator(LANGUAGE_ROW).click();
  const sheet = page.locator('[data-sheet="language"]');
  await expect(sheet).toBeVisible();
  await entrancesEnded(page);
  const options = page.locator('[data-sheet="language"] [data-language-option]');
  await expect(options).toHaveCount(7);
  await expect(options.first()).toHaveAttribute('data-language-option', 'system');
  const found = await page.evaluate(() => {
    const sheet = document.querySelector('[data-sheet="language"]').getBoundingClientRect();
    const rows = Array.from(document.querySelectorAll('[data-sheet="language"] [data-language-option]'), (option) => ({
      height: option.getBoundingClientRect().height, width: option.getBoundingClientRect().width, checked: option.querySelector('svg') !== null, pressed: option.getAttribute('aria-pressed')
    }));
    return { bottom: Math.round(sheet.bottom), viewport: innerHeight, sheetWidth: sheet.width, rows };
  });
  expect(found.bottom).toBe(found.viewport);
  expect(found.rows.every((row) => row.height >= 44)).toBe(true);
  expect(found.rows.map((row) => row.checked)).toEqual([true, false, false, false, false, false, false]);
  expect(found.rows.map((row) => row.pressed)).toEqual(['true', 'false', 'false', 'false', 'false', 'false', 'false']);

  await page.locator('[data-sheet="language"] [data-language-option="en"]').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(sheet).toBeHidden();
  await expect(page.locator(LANGUAGE_ROW)).toBeFocused();
  await expect(page.locator('[data-language-value]')).toHaveText('English');
  await expect(page.locator('[data-language-label]')).toHaveText('Language');
});

test('closes the language sheet by its close button, a tap on the backdrop and back without a change', async ({ page }) => {
  const sheet = page.locator('[data-sheet="language"]');
  await page.locator(LANGUAGE_ROW).click();
  await page.locator('[data-sheet="language"] [data-action="close-sheet"]').click();
  await expect(sheet).toBeHidden();
  await expect(page.locator(LANGUAGE_ROW)).toBeFocused();

  await page.locator(LANGUAGE_ROW).click();
  await entrancesEnded(page);
  await page.mouse.click(195, 40);
  await expect(sheet).toBeHidden();
  await expect(page.locator(LANGUAGE_ROW)).toBeFocused();

  await page.locator(LANGUAGE_ROW).click();
  await page.goBack();
  await expect(sheet).toBeHidden();
  await expect(page.locator('.settings-page')).toBeVisible();
  await expect(page.locator('[data-language-value]')).toHaveText('기기 언어 · 한국어');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ko');
});

// The longest value is the device language in es: "Idioma del dispositivo · Español".
test('fits the row and the sheet at 320 px with the longest values', async ({ page }) => {
  await seed(page, { languages: ['es-ES'] });
  await page.setViewportSize({ width: 320, height: 640 });
  await page.reload();
  await page.locator('[data-action="open-settings"]').click();
  await entrancesEnded(page);
  await expect(page.locator('[data-language-value]')).toHaveText('Idioma del dispositivo · Español');
  const fit = (selector) => page.evaluate((selector) => {
    const element = document.querySelector(selector);
    const box = element.getBoundingClientRect();
    return { right: box.right, height: box.height, clipped: element.scrollWidth > element.clientWidth, pageWide: document.documentElement.scrollWidth > innerWidth };
  }, selector);
  const row = await fit(LANGUAGE_ROW);
  expect(row.right).toBeLessThanOrEqual(320);
  expect(row.height).toBeGreaterThanOrEqual(44);
  expect(row.clipped).toBe(false);
  expect(row.pageWide).toBe(false);

  await page.locator(LANGUAGE_ROW).click();
  await entrancesEnded(page);
  const sheet = await page.evaluate(() => {
    const frame = document.querySelector('[data-sheet="language"]').getBoundingClientRect();
    return Array.from(document.querySelectorAll('[data-sheet="language"] [data-language-option]'), (option) => {
      const box = option.getBoundingClientRect();
      return { left: box.left, right: box.right, height: box.height, clipped: option.scrollWidth > option.clientWidth, inside: box.left >= frame.left && box.right <= frame.right };
    });
  });
  expect(sheet).toHaveLength(7);
  for (const option of sheet) {
    expect(option.height).toBeGreaterThanOrEqual(44);
    expect(option.clipped).toBe(false);
    expect(option.inside).toBe(true);
  }
  // The sheet's rows are all reachable: its body scrolls, so the last row can be brought into view.
  await page.locator('[data-sheet="language"] [data-language-option="es"]').scrollIntoViewIfNeeded();
  await expect(page.locator('[data-sheet="language"] [data-language-option="es"]')).toBeInViewport();
});

// The row sits in a card whose next row would hide an outer ring: the focus ring is drawn inside the row.
test('draws the keyboard focus ring of the language row inside the row', async ({ page }) => {
  await page.locator(LANGUAGE_ROW).focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(page.locator(LANGUAGE_ROW)).toBeFocused();
  const ring = await page.evaluate(() => getComputedStyle(document.querySelector('[data-action="open-language-sheet"]')).boxShadow);
  expect(ring).toContain('inset');
  expect(ring).toMatch(/rgb\(\d+, \d+, \d+\) 0px 0px 0px 2px inset|inset 0px 0px 0px 2px/);
});

test('lines the language rows, their dividers and their hover up with the title column of the sheet', async ({ page }) => {
  await page.locator(LANGUAGE_ROW).click();
  await entrancesEnded(page);
  const edges = await page.evaluate(() => {
    const title = document.querySelector('[data-sheet="language"] h2').getBoundingClientRect();
    const body = document.querySelector('[data-sheet="language"] .sheet-body').getBoundingClientRect();
    const rows = Array.from(document.querySelectorAll('[data-sheet="language"] [data-language-option]'), (option) => option.getBoundingClientRect());
    return { titleLeft: title.left, bodyLeft: body.left, bodyRight: body.right, rowLefts: rows.map((box) => box.left), rowRights: rows.map((box) => box.right) };
  });
  // The rows span the sheet body's content box, as the add-song sheet's do: nothing sticks out past the title column.
  for (const left of edges.rowLefts) {
    expect(left).toBeGreaterThanOrEqual(edges.titleLeft - 1);
  }
  for (const right of edges.rowRights) {
    expect(right).toBeLessThanOrEqual(edges.bodyRight - (edges.titleLeft - edges.bodyLeft) + 1);
  }
});
