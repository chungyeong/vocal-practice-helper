import { test, expect } from '@playwright/test';
import { entrancesEnded } from './entrances.mjs';
import { SAVED_WARMUP } from './saved-warmup.mjs';

// Redesign 2026-11 §4 "같은 역할 컴포넌트 — 그룹 제목" (owner decision 2026-11-22), read from computed style in the
// production build: a title over a group of cards or rows on Home, My songs, History and Settings is 15 px bold (700)
// in the body ink; a small label inside a card (the resume card's, "구간" and "테이크") is 12 px at 750. History's
// day titles need takes, so playwright-history-look.spec.mjs reads them.

const YT = {
  id: 'yt-1', name: '밤양갱', type: 'song',
  source: { kind: 'youtube', videoId: 'dQw4w9WgXcQ', title: '밤양갱', durationSec: 180, blobKey: null },
  segment: { startSec: 40, endSec: 70, sourceDurationSec: 180 }, semitoneShift: 0, tempoRate: 1, loopCount: 3, restSeconds: 2,
  referencePitches: [], sections: [{ id: 's1', name: '후렴', startSec: 40, endSec: 70, memo: '' }], createdAt: 1, updatedAt: 1, lastPracticedAt: 30
};
const INK = 'rgb(25, 31, 40)';

test.use({ viewport: { width: 390, height: 844 }, colorScheme: 'light' });

test.beforeEach(async ({ page }) => {
  await page.route('https://i.ytimg.com/**', (route) => route.abort());
  await page.addInitScript(([template, warmup]) => {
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
      request.transaction.objectStore('appSettings').put({ id: 'last-practice', templateId: template.id });
      request.transaction.objectStore('templates').put(template);
      // My songs shows its warm-up group only when the student has a warm-up.
      request.transaction.objectStore('templates').put(warmup);
    });
    request.addEventListener('success', () => request.result.close());
  }, [YT, SAVED_WARMUP]);
});

/** The type of every shown element the selector finds. */
const titles = (page, where, selector) => page.evaluate(([where, selector]) => [...document.querySelectorAll(selector)]
  .filter((element) => element.getBoundingClientRect().height > 0 && !element.closest('[hidden], [inert]'))
  .map((element) => {
    const style = getComputedStyle(element);
    return { where, text: (element.textContent ?? '').trim(), fontSize: style.fontSize, fontWeight: style.fontWeight, color: style.color };
  }), [where, selector]);

const GROUP_TITLE = '.tab-section-title, .settings-group-title';
const CARD_LABEL = '.resume-card .kicker, .detail-group h3';

test('sets every group title of Home, My songs, History and Settings in one 15 px bold ink style, and every card label at 12 px', async ({ page }) => {
  const groups = [];
  const labels = [];
  const read = async (where) => {
    await entrancesEnded(page);
    groups.push(...await titles(page, where, GROUP_TITLE));
    labels.push(...await titles(page, where, CARD_LABEL));
  };

  await page.goto('/');
  await expect(page.locator('[data-resume-card]')).toBeVisible();
  await read('Home');
  await page.locator('[data-tab-bar] [data-action="open-my-songs"]').click();
  await page.locator('[data-song-row="yt-1"] [data-action="toggle-song-row"]').click();
  await expect(page.locator('[data-song-detail]')).toBeVisible();
  await read('My songs');
  await page.locator('[data-tab-bar] [data-action="open-history"]').click();
  await expect(page.locator('#history-range-title')).toBeVisible();
  await read('History');
  await page.locator('[data-tab-bar] [data-action="open-home"]').click();
  await page.locator('[data-action="open-settings"]').click();
  await expect(page.locator('.settings-group-title').first()).toBeVisible();
  await read('Settings');

  // Home: new start and recent; My songs: warm-up; History: ranges; Settings: five groups.
  expect(groups.map((title) => title.where)).toEqual(['Home', 'Home', 'My songs', 'History', 'Settings', 'Settings', 'Settings', 'Settings', 'Settings']);
  for (const title of groups) {
    expect({ fontSize: title.fontSize, fontWeight: title.fontWeight, color: title.color }, `${title.where} "${title.text}"`).toEqual({ fontSize: '15px', fontWeight: '700', color: INK });
  }
  // The resume card's label, then "구간" and "테이크".
  // Redesign §12-2: the resume card has no label line any more; the card labels left are My songs' group headings.
  expect(labels.map((label) => label.where)).toEqual(['My songs', 'My songs']);
  for (const label of labels) {
    expect({ fontSize: label.fontSize, fontWeight: label.fontWeight }, `${label.where} "${label.text}"`).toEqual({ fontSize: '12px', fontWeight: '600' });
  }
});
