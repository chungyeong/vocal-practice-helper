import { test, expect } from '@playwright/test';
import { entrancesEnded } from './entrances.mjs';

// Redesign 2026-11 §4 "같은 역할 컴포넌트 — 버튼과 입력 칸" (owner decision 2026-11-22), read from computed style in the
// production build on the screens and sheets a student meets: a wide primary button is 52 px tall at least with a
// 14 px radius and 16 px bold type; every other text button is 44 px at least with a 12 px radius and 14 px type; every
// text or choice field is 44 px at least with a 12 px radius, 15 px regular type and 12 px side padding.

const YT = {
  id: 'yt-1', name: '밤양갱', type: 'song',
  source: { kind: 'youtube', videoId: 'dQw4w9WgXcQ', title: '밤양갱', durationSec: 180, blobKey: null },
  segment: { startSec: 40, endSec: 70, sourceDurationSec: 180 }, semitoneShift: 0, tempoRate: 1, loopCount: 3, restSeconds: 2,
  referencePitches: [], sections: [{ id: 's1', name: '후렴', startSec: 40, endSec: 70, memo: '' }], createdAt: 1, updatedAt: 1, lastPracticedAt: 30
};
const CATALOG = JSON.stringify({ items: [{ title: '밤양갱', artist: '비비', videoId: 'dQw4w9WgXcQ' }] });

function seed(page, { onboarded = true } = {}) {
  return page.addInitScript(([template, onboarded]) => {
    if (location.protocol === 'about:') {
      return;
    }
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => ['ko-KR'] });
    if (!onboarded) {
      return;
    }
    const request = indexedDB.open('vocal-practice-helper', 3);
    request.addEventListener('upgradeneeded', () => {
      const database = request.result;
      for (const [name, keyPath] of [['templates', 'id'], ['blobs', 'key'], ['recordings', 'id'], ['activeRecordings', 'id'], ['appSettings', 'id']]) {
        database.createObjectStore(name, { keyPath });
      }
      request.transaction.objectStore('recordings').createIndex('byTemplateId', 'templateId');
      database.createObjectStore('recordingChunks', { keyPath: 'id' }).createIndex('byRecordingId', 'recordingId');
      request.transaction.objectStore('appSettings').put({ id: 'app-settings', onboardingCompleted: true });
      request.transaction.objectStore('appSettings').put({ id: 'last-practice', templateId: template.id });
      request.transaction.objectStore('templates').put(template);
    });
    request.addEventListener('success', () => request.result.close());
  }, [YT, onboarded]);
}

/**
 * Every shown text button and field of the page, with what this rule fixes. Icon-only buttons (no text) are another
 * group; a range slider, a check box and a file chooser are not text fields.
 */
const controls = (page, where) => page.evaluate((where) => {
  const shown = (element) => {
    const box = element.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && getComputedStyle(element).visibility !== 'hidden' && !element.closest('[hidden], [inert]');
  };
  const read = (element, kind) => {
    const style = getComputedStyle(element);
    return {
      where, kind, label: (element.textContent || element.getAttribute('name') || element.getAttribute('aria-label') || '').trim().slice(0, 24),
      minHeight: style.minHeight, height: Math.round(element.getBoundingClientRect().height), radius: style.borderTopLeftRadius,
      fontSize: style.fontSize, fontWeight: style.fontWeight, padding: `${style.paddingLeft} ${style.paddingRight}`
    };
  };
  const found = [];
  for (const element of document.querySelectorAll('.button')) {
    if (!shown(element) || (element.textContent ?? '').trim() === '' || element.matches('.icon-button, .sheet-close')) {
      continue;
    }
    found.push(read(element, element.matches('.button-primary.button-wide') ? 'main button' : 'button'));
  }
  const fields = 'select, textarea, input:not([type]), input[type="text"], input[type="search"], input[type="url"], input[type="number"], input[type="email"]';
  for (const element of document.querySelectorAll(fields)) {
    if (shown(element)) {
      found.push(read(element, 'field'));
    }
  }
  return found;
}, where);

const RULES = {
  'main button': { minHeight: '52px', radius: '16px', fontSize: '16px', fontWeight: '700' },
  button: { minHeight: '44px', radius: '12px', fontSize: '14px' },
  field: { minHeight: '44px', radius: '12px', fontSize: '15px', fontWeight: '400', padding: '12px 12px' }
};

function problemsOf(found) {
  const problems = [];
  for (const control of found) {
    const rule = RULES[control.kind];
    for (const [property, expected] of Object.entries(rule)) {
      if (control[property] !== expected) {
        problems.push(`${control.where} ${control.kind} "${control.label}": ${property} ${control[property]}, not ${expected}`);
      }
    }
    if (control.height < parseFloat(rule.minHeight)) {
      problems.push(`${control.where} ${control.kind} "${control.label}": ${control.height} px tall`);
    }
  }
  return problems;
}

test.use({ viewport: { width: 390, height: 844 }, colorScheme: 'light' });

test.beforeEach(async ({ page }) => {
  await page.route('https://i.ytimg.com/**', (route) => route.abort());
});

test('sizes the buttons and fields of Home, the add-song sheet, the MR list, My songs, History and Settings by their role', async ({ page }) => {
  await page.route('**/catalog/mr-catalog.json', (route) => route.fulfill({ contentType: 'application/json', body: CATALOG }));
  await seed(page);
  await page.goto('/');
  const found = [];
  const collect = async (where) => {
    await entrancesEnded(page);
    found.push(...await controls(page, where));
  };

  await expect(page.locator('[data-action="resume-practice"]')).toBeVisible();
  await collect('home');
  await page.locator('[data-action="open-youtube-link-sheet"]').click();
  await expect(page.locator('[data-sheet="add-song"] input[name="youtube-link"]')).toBeVisible();
  await collect('add-song sheet');
  await page.locator('[data-sheet="add-song"] [data-action="open-mr-catalog"]').click();
  await expect(page.locator('[data-sheet="add-song"] input[name="mr-search"]')).toBeVisible();
  await collect('MR list');
  await page.reload();
  await page.locator('[data-tab-bar] [data-action="open-my-songs"]').click();
  await page.locator('[data-song-row="yt-1"] [data-action="toggle-song-row"]').click();
  await expect(page.locator('[data-song-detail]')).toBeVisible();
  await collect('My songs');
  await page.locator('[data-song-row="yt-1"] [data-action="rename-song"]').click();
  await expect(page.locator('[data-song-row="yt-1"] input[name="song-name"]')).toBeVisible();
  await collect('My songs rename');
  await page.locator('[data-tab-bar] [data-action="open-history"]').click();
  await expect(page.locator('[data-history-screen]')).toBeVisible();
  await collect('History');
  await page.locator('[data-tab-bar] [data-action="open-home"]').click();
  await page.locator('[data-action="open-settings"]').click();
  await expect(page.locator('[data-saved-recordings]')).toBeVisible();
  await collect('Settings');

  expect(found.filter((control) => control.kind === 'main button').length).toBeGreaterThan(0);
  expect(found.filter((control) => control.kind === 'field').length).toBeGreaterThanOrEqual(3);
  expect(problemsOf(found)).toEqual([]);
});

test('sizes the buttons and fields of the Practice sheets and the onboarding by their role', async ({ page, browser }) => {
  await seed(page);
  await page.goto('/');
  await page.locator('[data-action="resume-practice"]').click();
  await expect(page.locator('[data-practice-screen]')).toBeVisible();
  const found = [];
  await page.locator('[data-action="open-practice-settings"]').click();
  await expect(page.locator('[data-sheet="practice-settings"]')).toBeVisible();
  await entrancesEnded(page);
  found.push(...await controls(page, 'Practice settings sheet'));
  await page.goBack();
  await expect(page.locator('[data-sheet="practice-settings"]')).toBeHidden();
  await page.locator('[data-action="open-range-sheet"]').click();
  await expect(page.locator('[data-sheet="range"]')).toBeVisible();
  await entrancesEnded(page);
  found.push(...await controls(page, 'section sheet'));

  // A new context has its own store, so the app opens on onboarding.
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'light' });
  const fresh = await context.newPage();
  await seed(fresh, { onboarded: false });
  await fresh.goto('/');
  await expect(fresh.locator('[data-action="onboarding-next"]')).toBeVisible();
  await entrancesEnded(fresh);
  found.push(...await controls(fresh, 'onboarding'));
  await context.close();

  expect(found.filter((control) => control.kind === 'field').length).toBeGreaterThan(0);
  expect(found.filter((control) => control.kind === 'main button').length).toBeGreaterThan(0);
  expect(problemsOf(found)).toEqual([]);
});
