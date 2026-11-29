import { test, expect } from '@playwright/test';
import { warmupProgramCopy } from '../../src/i18n/catalog.ts';
import { SAVED_WARMUP } from './saved-warmup.mjs';

// Redesign 2026-11 §6 "R4 구현 기준" in the production build: the warm-up program S9 with the real warm-up engine (the
// piano of the call) and a fake microphone whose pitch the test sets (an oscillator behind getUserMedia, read by the
// real pitch pipeline): the entries, the call that is not judged and the response that is, stop here and the cap, the
// raise of the next day, the question, the back paths and the background, a refused microphone, deleting all data, and
// the 320 px lines in six languages.

const LOCALES = [['ko', 'ko-KR'], ['en', 'en-US'], ['ja', 'ja-JP'], ['zh-CN', 'zh-CN'], ['zh-TW', 'zh-TW'], ['es', 'es-ES']];
// The first key of the first pattern step with a wide range starts on A3 (MIDI 57) and its notes go down to D3.
const A3 = 220;
const WIDE_RANGE = { comfortLow: 48, comfortHigh: 72, strainHigh: null, measuredAt: 1 };

test.use({ launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] } });

/** The microphone: an oscillator behind getUserMedia, set with window.__tone(hz), silenced with __tone(0), refused with __micDenied. */
function fakeMicrophone(page) {
  return page.addInitScript(() => {
    const context = new AudioContext();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    gain.gain.value = 0;
    oscillator.frequency.value = 220;
    oscillator.connect(gain);
    oscillator.start();
    window.__micDenied = false;
    window.__streams = [];
    window.__tone = (hz) => {
      gain.gain.setValueAtTime(hz > 0 ? 0.4 : 0, context.currentTime);
      if (hz > 0) {
        oscillator.frequency.setValueAtTime(hz, context.currentTime);
      }
    };
    // The tracks of the streams the app was given that are still live: the microphone is on while there is one.
    window.__liveTracks = () => window.__streams.flatMap((stream) => stream.getTracks()).filter((track) => track.readyState === 'live').length;
    navigator.mediaDevices.getUserMedia = async () => {
      if (window.__micDenied) {
        throw new DOMException('Permission denied', 'NotAllowedError');
      }
      await context.resume();
      const destination = context.createMediaStreamDestination();
      gain.connect(destination);
      window.__streams.push(destination.stream);
      return destination.stream;
    };
  });
}

function useLanguage(page, tag) {
  return page.addInitScript((value) => {
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => [value] });
  }, tag);
}

/** The stored data before the app opens it: onboarding done, the settings given, the templates. */
function seedStore(page, { settings = {}, templates = [] } = {}) {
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
      request.transaction.objectStore('appSettings').put({ id: 'app-settings', onboardingCompleted: true, ...seed.settings });
      for (const template of seed.templates) {
        request.transaction.objectStore('templates').put(template);
      }
    });
    request.addEventListener('success', () => request.result.close());
  }, { settings, templates });
}

function readStoredProgram(page) {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('vocal-practice-helper');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains('appSettings')) {
        database.close();
        resolve(null);
        return;
      }
      const get = database.transaction('appSettings').objectStore('appSettings').get('app-settings');
      get.onsuccess = () => {
        database.close();
        resolve(get.result?.warmupProgram ?? null);
      };
      get.onerror = () => reject(get.error);
    };
  }));
}

function localDate(offsetDays = 0) {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

const view = (page) => page.locator('[data-view]');
const program = (page) => page.locator('[data-warmup-program]');
const liveTracks = (page) => page.evaluate(() => window.__liveTracks());
const hide = (page) => page.evaluate(() => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
  document.dispatchEvent(new Event('visibilitychange'));
});
const show = (page) => page.evaluate(() => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
  document.dispatchEvent(new Event('visibilitychange'));
});

async function phase(page, expected, timeout = 15_000) {
  await expect(program(page)).toHaveAttribute('data-warmup-phase', expected, { timeout });
}

/** Opens S9 from Home, starts it and goes past the breathing: the call of the first key is playing. */
async function intoFirstKey(page) {
  await page.goto('/');
  await page.locator('[data-action="open-warmup-program"]').click();
  await page.locator('[data-action="warmup-start"]').click();
  await phase(page, 'breathing');
  await page.locator('[data-action="warmup-skip"]').click();
  await phase(page, 'call');
}

async function skipAll(page) {
  await page.goto('/');
  await page.locator('[data-action="open-warmup-program"]').click();
  await page.locator('[data-action="warmup-start"]').click();
  await phase(page, 'breathing');
  for (let step = 0; step < 6; step += 1) {
    await page.locator('[data-action="warmup-skip"]').click();
  }
  await phase(page, 'finished');
}

test.beforeEach(async ({ page, context }, testInfo) => {
  const baseURL = testInfo.project.use.baseURL;
  if (typeof baseURL !== 'string') {
    throw new Error('The warm-up program acceptance tests require a configured Playwright baseURL.');
  }
  await context.grantPermissions(['microphone'], { origin: new URL(baseURL).origin });
  await useLanguage(page, 'ko-KR');
  await fakeMicrophone(page);
});

// Redesign 2026-11 §6 R4 S9 "시안 반영" (redesign-mockups/png/Warmup.png), read from computed style in the light
// theme at 390×844: the warm-up is dark like Practice, with the mockup's card, play button and "stop here".
test.describe('the warm-up look', () => {
  test.use({ colorScheme: 'light' });

  test('is dark in the light theme, with an unframed 20 px card, the 22 px step title, the blue play button and an orange "stop here"', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await seedStore(page, { settings: { rangeTests: [WIDE_RANGE] } });
    await intoFirstKey(page);
    await expect(page.locator('[data-action="warmup-stop-here"]')).toBeVisible();
    const look = await page.evaluate(() => {
      const style = (selector) => getComputedStyle(document.querySelector(selector));
      return {
        shell: style('.app-shell').backgroundColor,
        card: { border: style('[data-warmup-card]').borderTopWidth, radius: style('[data-warmup-card]').borderTopLeftRadius, background: style('[data-warmup-card]').backgroundColor },
        title: style('.warmup-step-title').fontSize,
        target: style('.warmup-target-note').fontSize,
        pause: style('[data-action="warmup-pause"]').backgroundColor,
        stop: style('[data-action="warmup-stop-here"]').color
      };
    });
    expect(look).toEqual({
      shell: 'rgb(14, 17, 22)',
      card: { border: '0px', radius: '20px', background: 'rgb(24, 32, 43)' },
      title: '22px',
      target: '40px',
      pause: 'rgb(91, 132, 240)',
      stop: 'rgb(240, 177, 62)'
    });
  });
});

test.describe('the entries and the start screen', () => {
  test('opens from the Home tile as a full screen with no tab bar, lists the steps and the whole length, and asks for no microphone', async ({ page }) => {
    await seedStore(page, { settings: { rangeTests: [WIDE_RANGE] } });
    await page.goto('/');

    await page.locator('[data-action="open-warmup-program"]').click();

    await expect(view(page)).toHaveAttribute('data-view', 'warmup-program');
    await expect(page.locator('[data-tab-bar]')).toHaveCount(0);
    await expect(page.locator('.warmup-title')).toHaveText('목 풀기 · 취미반 8분');
    await expect(page.locator('.warmup-plan-step')).toHaveCount(6);
    await expect(page.locator('[data-warmup-remaining]')).toHaveText('남은 시간 8:34');
    await expect(page.locator('.warmup-earphones')).toHaveText(warmupProgramCopy('ko').earphones);
    await expect(page.locator('[data-warmup-range]')).toHaveText('내 음역 1옥 도 · C3 ~ 3옥 도 · C5');
    expect(await liveTracks(page)).toBe(0);
  });

  test('uses the default range and says so when none was measured, and finds the range from here and comes back', async ({ page }) => {
    await seedStore(page);
    await page.goto('/');
    await page.locator('[data-action="open-warmup-program"]').click();
    await expect(page.locator('[data-warmup-remaining]')).toHaveText('남은 시간 6:10');
    await expect(page.locator('[data-warmup-range]')).toHaveText(warmupProgramCopy('ko').rangeNone);

    await page.locator('[data-action="warmup-find-range"]').click();
    await expect(view(page)).toHaveAttribute('data-view', 'range-test');
    await page.locator('[data-action="close-range-test"]').click();

    await expect(view(page)).toHaveAttribute('data-view', 'warmup-program');
    await phase(page, 'start');
  });

  test('keeps a built-in warm-up of an earlier version out of the warm-ups of My songs and opens a saved one in Practice', async ({ page }) => {
    await seedStore(page, { templates: [{ ...SAVED_WARMUP, id: 'builtin-warmup', name: '기본 목 풀기' }, SAVED_WARMUP] });
    await page.goto('/');
    await page.locator('[data-tab-bar] [data-action="open-my-songs"]').click();

    await expect(page.locator('[data-warmup-row="builtin-warmup"]')).toHaveCount(0);
    await page.locator(`[data-warmup-row="${SAVED_WARMUP.id}"] [data-action="open-template"]`).click();
    await expect(view(page)).toHaveAttribute('data-view', 'practice');
  });
});

test.describe('a key: the call is not judged, the response is', () => {
  test('keeps the microphone off in the breathing and starts it with the first pattern step', async ({ page }) => {
    await seedStore(page, { settings: { rangeTests: [WIDE_RANGE] } });
    await page.goto('/');
    await page.locator('[data-action="open-warmup-program"]').click();
    await page.locator('[data-action="warmup-start"]').click();
    await phase(page, 'breathing');
    await expect(page.locator('[data-warmup-breath-word]')).toHaveText('들이쉬기');
    expect(await liveTracks(page)).toBe(0);

    await page.locator('[data-action="warmup-skip"]').click();

    await phase(page, 'call');
    await expect.poll(() => liveTracks(page)).toBe(1);
  });

  test('shows no verdict while the call plays even for the right note, shows one in the response, and clears it at the rest', async ({ page }) => {
    test.setTimeout(60_000);
    await seedStore(page, { settings: { rangeTests: [WIDE_RANGE] } });
    await intoFirstKey(page);
    await page.evaluate((hz) => window.__tone(hz), A3);

    // The call lasts 3.75 s: the first note A3 is sung along from the start, and nothing is judged.
    await page.waitForTimeout(1_500);
    await phase(page, 'call', 1_000);
    await expect(page.locator('[data-warmup-verdict]')).toHaveAttribute('data-state', '');
    await expect(page.locator('[data-live-note]')).toHaveText('—');

    // The response shows a short verdict (redesign §6 R4 "화면 높이·자리 개정", owner feedback 6), not a sentence.
    await phase(page, 'response');
    await expect(page.locator('[data-warmup-verdict]')).not.toHaveAttribute('data-state', '', { timeout: 5_000 });
    await expect(page.locator('[data-live-note]')).not.toHaveText('—');
    await expect(page.locator('[data-live-status]')).toHaveCount(0);

    await phase(page, 'rest');
    await expect(page.locator('[data-warmup-verdict]')).toHaveAttribute('data-state', '');
    await expect(page.locator('[data-live-note]')).toHaveText('—');
  });
});

test.describe('stop here, the cap and the raise', () => {
  test('stores the top of the key as the cap, goes to the next step, and the next visit leaves out the step that no longer fits', async ({ page }) => {
    await seedStore(page, { settings: { rangeTests: [WIDE_RANGE] } });
    await intoFirstKey(page);
    await expect(page.locator('[aria-current="step"] .warmup-step-name')).toHaveText('립트릴');

    await page.locator('[data-action="warmup-stop-here"]').click();

    await expect(page.locator('[aria-current="step"] .warmup-step-name')).toHaveText('허밍');
    await expect.poll(() => readStoredProgram(page).then((stored) => stored?.cap ?? null)).toEqual({ midi: 57, changedOn: localDate() });
    await page.reload();
    await page.locator('[data-action="open-warmup-program"]').click();
    await expect(page.locator('.warmup-plan-step').nth(3)).toHaveAttribute('data-skipped', 'true');
    await expect(page.locator('.warmup-plan-step').nth(2)).toHaveAttribute('data-skipped', 'false');
  });

  test('has no stop here in the breathing, and none on a key that comes down', async ({ page }) => {
    test.setTimeout(150_000);
    await seedStore(page, { settings: { rangeTests: [WIDE_RANGE] } });
    await page.goto('/');
    await page.locator('[data-action="open-warmup-program"]').click();
    await page.locator('[data-action="warmup-start"]').click();
    await phase(page, 'breathing');
    await expect(page.locator('[data-action="warmup-stop-here"]')).toHaveCount(0);
    await page.locator('[data-action="warmup-skip"]').click();
    await phase(page, 'call');
    await expect(page.locator('[data-action="warmup-stop-here"]')).toHaveCount(1);
    await expect(page.locator('[data-warmup-key-count]')).toHaveText('키 1/11');

    // The seventh key is the first one that comes down: it has no stop here.
    await expect(page.locator('[data-warmup-key-count]')).toHaveText('키 7/11', { timeout: 70_000 });
    await expect(page.locator('[data-action="warmup-stop-here"]')).toHaveCount(0);
  });

  test('raises the cap by a semitone when the key at the cap was sung through on a later day, and keeps it the same day', async ({ page }) => {
    test.setTimeout(90_000);
    await seedStore(page, { settings: { rangeTests: [WIDE_RANGE], warmupProgram: { cap: { midi: 57, changedOn: localDate(-1) }, history: [] } } });
    await intoFirstKey(page);
    await phase(page, 'response', 10_000);
    await page.evaluate((hz) => window.__tone(hz), A3);

    await phase(page, 'rest', 20_000);

    await expect.poll(() => readStoredProgram(page).then((stored) => stored?.cap ?? null)).toEqual({ midi: 58, changedOn: localDate() });
    // The question after the key keeps what was decided: leaving now does not take it back.
    await page.locator('[data-action="close-warmup-program"]').click();
    await page.locator('[data-action="warmup-quit-yes"]').click();
    await expect(view(page)).toHaveAttribute('data-view', 'home');
    const stored = await readStoredProgram(page);
    expect(stored.cap).toEqual({ midi: 58, changedOn: localDate() });
    expect(stored.history[0]).toMatchObject({ date: localDate(), finished: false });
  });

  test('shows the raise on the end screen as the change of the limit', async ({ page }) => {
    test.setTimeout(90_000);
    await seedStore(page, { settings: { rangeTests: [WIDE_RANGE], warmupProgram: { cap: { midi: 57, changedOn: localDate(-1) }, history: [] } } });
    await intoFirstKey(page);
    await phase(page, 'response', 10_000);
    await page.evaluate((hz) => window.__tone(hz), A3);
    await phase(page, 'rest', 20_000);

    while ((await page.locator('[data-warmup-finished]').count()) === 0) {
      await page.locator('[data-action="warmup-skip"]').click();
      await page.waitForTimeout(100);
    }

    await expect(page.locator('[data-warmup-cap-change]')).toHaveText(/^내 상한 .*A3.* → .*A♯3/);
  });

  test('does not raise a cap that was changed today', async ({ page }) => {
    test.setTimeout(90_000);
    await seedStore(page, { settings: { rangeTests: [WIDE_RANGE], warmupProgram: { cap: { midi: 57, changedOn: localDate() }, history: [] } } });
    await intoFirstKey(page);
    await phase(page, 'response', 10_000);
    await page.evaluate((hz) => window.__tone(hz), A3);

    await phase(page, 'rest', 20_000);
    await page.waitForTimeout(500);

    expect((await readStoredProgram(page)).cap).toEqual({ midi: 57, changedOn: localDate() });
  });
});

test.describe('the end', () => {
  test('reaches the end after skipping every step, saves a finished record, and goes Home', async ({ page }) => {
    await seedStore(page, { settings: { rangeTests: [WIDE_RANGE] } });
    await skipAll(page);

    await expect(page.locator('[data-warmup-finished]')).toHaveText('오늘 목 풀기를 마쳤어요');
    await expect(page.locator('[data-warmup-highest]')).toHaveCount(0);
    await expect(page.locator('[data-action="warmup-practice"]')).toHaveCount(0);
    expect(await liveTracks(page)).toBe(0);
    await expect.poll(() => readStoredProgram(page).then((stored) => stored?.history ?? [])).toEqual([{ date: localDate(), highestMidi: null, finished: true }]);

    await page.locator('[data-action="warmup-home"]').click();
    await expect(view(page)).toHaveAttribute('data-view', 'home');
  });

  test('deletes the cap and the records with all local data', async ({ page }) => {
    test.setTimeout(60_000);
    await seedStore(page, { settings: { rangeTests: [WIDE_RANGE] } });
    await skipAll(page);
    await expect.poll(() => readStoredProgram(page).then((stored) => stored?.history.length ?? 0)).toBe(1);
    await page.locator('[data-action="warmup-home"]').click();
    await page.locator('[data-action="open-settings"]').click();

    await page.locator('[data-action="request-delete-all-data"]').click();
    await page.locator('[data-action="confirm-delete-all-data"]').click();

    await expect.poll(async () => {
      try {
        return (await readStoredProgram(page))?.history?.length ?? 0;
      } catch {
        // The page reloads while the data is deleted: ask again once it is back.
        return -1;
      }
    }, { timeout: 15_000 }).toBe(0);
  });
});

test.describe('the question, the back paths and the background', () => {
  test('asks with the X, stops the sound and the microphone while asking, and "no" plays the key again', async ({ page }) => {
    await seedStore(page, { settings: { rangeTests: [WIDE_RANGE] } });
    await intoFirstKey(page);
    await expect.poll(() => liveTracks(page)).toBe(1);

    await page.locator('[data-action="close-warmup-program"]').click();

    await phase(page, 'confirm-quit');
    await expect(page.locator('#warmup-quit-title')).toHaveText('목 풀기를 그만할까요?');
    expect(await liveTracks(page)).toBe(0);

    await page.locator('[data-action="warmup-quit-no"]').click();
    await phase(page, 'call');
    await expect.poll(() => liveTracks(page)).toBe(1);
  });

  test('closes the question with the browser back and with the system back event, and leaves on "yes"', async ({ page }) => {
    await seedStore(page, { settings: { rangeTests: [WIDE_RANGE] } });
    await intoFirstKey(page);

    await page.locator('[data-action="close-warmup-program"]').click();
    await phase(page, 'confirm-quit');
    await page.goBack();
    await phase(page, 'call');
    expect(page.url()).not.toBe('about:blank');

    await page.evaluate(() => window.dispatchEvent(new CustomEvent('vocaldrill:back')));
    await phase(page, 'confirm-quit');
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('vocaldrill:back')));
    await phase(page, 'call');
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('vocaldrill:back')));
    await phase(page, 'confirm-quit');
    await page.locator('[data-action="warmup-quit-yes"]').click();

    await expect(view(page)).toHaveAttribute('data-view', 'home');
    expect(await liveTracks(page)).toBe(0);
  });

  test('pauses at once in the background, shows "이어서 하기", and plays the key again from its call after it', async ({ page }) => {
    await seedStore(page, { settings: { rangeTests: [WIDE_RANGE] } });
    await intoFirstKey(page);
    await expect.poll(() => liveTracks(page)).toBe(1);

    await hide(page);

    await phase(page, 'paused');
    expect(await liveTracks(page)).toBe(0);
    await expect(page.locator('[data-action="warmup-resume"]')).toHaveText('이어서 하기');
    await show(page);
    await page.waitForTimeout(500);
    await phase(page, 'paused');

    await page.locator('[data-action="warmup-resume"]').click();
    await phase(page, 'call');
    await expect.poll(() => liveTracks(page)).toBe(1);
  });
});

test.describe('a refused microphone', () => {
  test('shows the gate with its retry, lets the student skip meanwhile and goes on once it is allowed', async ({ page }) => {
    await seedStore(page, { settings: { rangeTests: [WIDE_RANGE] } });
    await page.addInitScript(() => {
      window.__micDenied = true;
    });
    await page.goto('/');
    await page.locator('[data-action="open-warmup-program"]').click();
    await page.locator('[data-action="warmup-start"]').click();
    await page.locator('[data-action="warmup-skip"]').click();

    await phase(page, 'mic-denied');
    await expect(page.locator('[data-warmup-gate]')).toBeVisible();
    await expect(page.locator('[data-action="warmup-skip"]')).toBeVisible();
    // Redesign §12-6: no kicker line; the gate keeps the name of the region as its aria-label.
    await expect(page.locator('.kicker')).toHaveCount(0);
    expect(await page.locator('[data-warmup-gate]').getAttribute('aria-label')).toBeTruthy();

    await page.evaluate(() => {
      window.__micDenied = false;
    });
    await page.locator('[data-action="warmup-retry"]').click();

    await phase(page, 'call');
    await expect.poll(() => liveTracks(page)).toBe(1);
  });
});

test.describe('six languages at 320 px', () => {
  // The rule of redesign §6 R4: one line for every element but the listed two-line exceptions (the instruction and
  // status sentences, the step titles, the buttons that wrap); never three lines. Every element keeps 12 px more
  // text, as the Linux CI fonts run wider (redesign §10); Japanese and Chinese keep 30 % of two lines spare for the
  // two-line copy and 30 px for the one-line buttons.
  function fitProblems(page, { one = [], two = [] }, cjk) {
    return page.evaluate(({ oneSelectors, twoSelectors, wide }) => {
      const problems = [];
      const label = (selector, element) => `${selector} "${(element.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 60)}"`;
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
      const pageTooWide = () => document.scrollingElement.scrollWidth > innerWidth;
      for (const [selectors, limit] of [[oneSelectors, 1], [twoSelectors, 2]]) {
        for (const selector of selectors) {
          const elements = Array.from(document.querySelectorAll(selector)).filter(shown);
          if (elements.length === 0) {
            problems.push(`${selector} is not shown`);
          }
          for (const element of elements) {
            const nodes = textNodes(element);
            const lines = lineCount(rectsOf(nodes));
            if (lines > limit) {
              problems.push(`${label(selector, element)} takes ${lines} lines (at most ${limit})`);
            }
            if (overflows(element)) {
              problems.push(`${label(selector, element)} is cut: ${element.scrollWidth} px in ${element.clientWidth} px`);
            }
            if (outside(element)) {
              problems.push(`${label(selector, element)} leaves the screen`);
            }
            if (lines > limit || nodes.length === 0) {
              continue;
            }
            const spare = wide ? (limit === 1 ? 30 : Math.round(element.clientWidth * 0.6)) : (limit === 1 ? 25 : 12);
            const wasTooWide = pageTooWide();
            const spacer = document.createElement('span');
            spacer.style.cssText = `display: inline-block; inline-size: ${spare}px; block-size: 1px; margin: 0; padding: 0;`;
            nodes[nodes.length - 1].after(spacer);
            const spacedLines = lineCount(rectsOf(nodes, spacer));
            const spacedOverflow = overflows(element) || outside(element) || (!wasTooWide && pageTooWide());
            spacer.remove();
            if (spacedLines > limit || spacedOverflow) {
              problems.push(`${label(selector, element)} has less than ${spare} px to spare`);
            }
          }
        }
      }
      if (pageTooWide()) {
        problems.push(`the page is ${document.scrollingElement.scrollWidth} px wide`);
      }
      return problems;
    }, { oneSelectors: one, twoSelectors: two, wide: cjk });
  }

  for (const [locale, tag] of LOCALES) {
    test(`renders every state of the program at 320 px in ${locale} and keeps its lines within their limit`, async ({ page }) => {
      test.setTimeout(120_000);
      const cjk = locale === 'ja' || locale === 'zh-CN' || locale === 'zh-TW';
      const copy = warmupProgramCopy(locale);
      const problems = [];
      const check = async (name, groups) => {
        problems.push(...(await fitProblems(page, groups, cjk)).map((problem) => `${locale} ${name}: ${problem}`));
      };
      await page.setViewportSize({ width: 320, height: 568 });
      await useLanguage(page, tag);
      await seedStore(page, { settings: { language: locale, rangeTests: [WIDE_RANGE] } });
      await page.goto('/');
      await page.locator('[data-action="open-warmup-program"]').click();
      await check('start', {
        one: ['.warmup-remaining', '.warmup-range-button', '.warmup-footer .button'],
        two: ['.warmup-title', '.warmup-plan-name', '.warmup-range', '.warmup-earphones', '.warmup-section-title']
      });

      await page.locator('[data-action="warmup-start"]').click();
      await phase(page, 'breathing');
      await check('breathing', {
        one: ['.warmup-remaining', '.warmup-breath-word', '.warmup-breath-count'],
        two: ['.warmup-title', '.warmup-step-name', '.warmup-step-title', '.warmup-step-hint', '.warmup-skip']
      });

      await page.locator('[data-action="warmup-skip"]').click();
      await phase(page, 'call');
      await check('call', {
        one: ['.warmup-remaining', '.warmup-target-note', '.warmup-row-label', '.warmup-key-count', '.warmup-phase-chip', '.warmup-sung'],
        two: ['.warmup-title', '.warmup-step-name', '.warmup-step-title', '.warmup-step-hint', '.warmup-stop-hint', '.warmup-skip', '.warmup-stop']
      });
      const footer = await page.locator('.warmup-footer').boundingBox();
      expect(footer.y + footer.height, `${locale}: the controls are in view without scrolling`).toBeLessThanOrEqual(568 + 0.5);
      for (const selector of ['.warmup-pause', '.warmup-skip', '.warmup-stop']) {
        const box = await page.locator(selector).boundingBox();
        expect(box.height, `${locale}: ${selector} is 44 px tall to press (a pixel of rounding allowed)`).toBeGreaterThanOrEqual(43.5);
      }

      await hide(page);
      await phase(page, 'paused');
      await check('paused', { one: ['.warmup-footer .button'], two: ['.warmup-message'] });
      await show(page);
      await page.locator('[data-action="warmup-resume"]').click();
      await phase(page, 'call');

      await page.locator('[data-action="close-warmup-program"]').click();
      await phase(page, 'confirm-quit');
      await check('question', { one: ['.warmup-quit .button'], two: ['.warmup-quit h2'] });
      await expect(page.locator('#warmup-quit-title')).toHaveText(copy.quitQuestion);
      await page.locator('[data-action="warmup-quit-no"]').click();
      await phase(page, 'call');

      for (let step = 0; step < 5; step += 1) {
        await page.locator('[data-action="warmup-skip"]').click();
      }
      await phase(page, 'finished');
      await check('end', { one: ['.warmup-footer .button'], two: ['.warmup-title', '.warmup-finished-title'] });
      expect(problems).toEqual([]);
    });

    test(`shows the refused microphone at 320 px in ${locale} within its lines`, async ({ page }) => {
      const cjk = locale === 'ja' || locale === 'zh-CN' || locale === 'zh-TW';
      await page.setViewportSize({ width: 320, height: 568 });
      await useLanguage(page, tag);
      await seedStore(page, { settings: { language: locale, rangeTests: [WIDE_RANGE] } });
      await page.addInitScript(() => {
        window.__micDenied = true;
      });
      await page.goto('/');
      await page.locator('[data-action="open-warmup-program"]').click();
      await page.locator('[data-action="warmup-start"]').click();
      await page.locator('[data-action="warmup-skip"]').click();
      await phase(page, 'mic-denied');
      expect(await fitProblems(page, { one: ['.warmup-gate .button', '.warmup-footer .button'], two: ['.warmup-gate h2', '.warmup-gate p'] }, cjk)).toEqual([]);
    });
  }
});

// Redesign §12-1: the warm-up keeps the edges of its palette; its secondary button stays outlined in the Practice line colour.
test('keeps the outline of the find-range button on the dark start screen', async ({ page }) => {
  await seedStore(page, { settings: {} });
  await page.goto('/');
  await page.locator('[data-action="open-warmup-program"]').click();
  const button = page.locator('[data-action="warmup-find-range"]');
  await expect(button).toBeVisible();
  expect(await button.evaluate((element) => getComputedStyle(element).borderTopColor)).toBe('rgb(92, 117, 145)');
});

// Redesign §12-5 H4: the plan is one card of numbered rows, each at least 48 px, its number and name on one centre line.
test('lays the plan out as numbered rows in one card', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedStore(page, { settings: {} });
  await page.goto('/');
  await page.locator('[data-action="open-warmup-program"]').click();
  await expect(page.locator('.warmup-plan-step')).toHaveCount(6);
  const rows = await page.locator('.warmup-plan-step').evaluateAll((steps) => steps.map((step) => {
    const box = step.getBoundingClientRect();
    const number = getComputedStyle(step, '::before');
    const name = step.querySelector('.warmup-plan-name').getBoundingClientRect();
    return { height: box.height, content: number.content, top: box.top, nameCentre: name.top + name.height / 2 };
  }));
  rows.forEach((row) => {
    expect(row.height).toBeGreaterThanOrEqual(48);
    expect(row.content).toBe('counter(warmup-step)');
    // The number circle is centred in the row; the name must be too.
    expect(Math.abs(row.nameCentre - (row.top + row.height / 2))).toBeLessThanOrEqual(4);
  });
  expect(await page.locator('.warmup-plan').evaluate((plan) => getComputedStyle(plan).listStyleType)).toBe('none');
});

// Redesign §12-6: the stage is #0E1116 and its main button is the one blue of the play circle with the stage ground as its
// text, whatever the theme of the app.
for (const colorScheme of ['light', 'dark']) {
  test(`draws the start screen's main button in the stage blue on the stage ground in the ${colorScheme} theme`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await seedStore(page, { settings: {} });
    await page.goto('/');
    await page.locator('[data-action="open-warmup-program"]').click();
    await expect(page.locator('[data-action="warmup-start"]')).toBeVisible();
    const look = await page.evaluate(() => {
      const style = (selector) => getComputedStyle(document.querySelector(selector));
      return { shell: style('.app-shell').backgroundColor, start: style('[data-action="warmup-start"]').backgroundColor, text: style('[data-action="warmup-start"]').color, kickers: document.querySelectorAll('.kicker').length };
    });
    expect(look).toEqual({ shell: 'rgb(14, 17, 22)', start: 'rgb(91, 132, 240)', text: 'rgb(14, 17, 22)', kickers: 0 });
  });
}

// DESIGN.md Pitch Green Rule + Fixed Stage Rule: a finished step of the progress bar is the stage's muted neutral, never the
// green of pitch, and the same in both app themes. A step is only finished by singing it for real, so the bar is read from a
// finished step placed in the running warm-up's own bar.
for (const colorScheme of ['light', 'dark']) {
  test(`draws a finished step of the progress bar in the stage neutral in the ${colorScheme} theme`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await seedStore(page, { settings: { rangeTests: [WIDE_RANGE] } });
    await page.goto('/');
    await page.locator('[data-action="open-warmup-program"]').click();
    await page.locator('[data-action="warmup-start"]').click();
    await phase(page, 'breathing');
    const bars = await page.evaluate(() => {
      const steps = document.querySelector('.warmup-steps');
      const color = (state) => {
        const item = steps.firstElementChild.cloneNode(true);
        item.setAttribute('data-state', state);
        steps.append(item);
        const value = getComputedStyle(item.querySelector('.warmup-step-bar')).backgroundColor;
        item.remove();
        return value;
      };
      return { done: color('done'), current: color('current'), todo: color('todo') };
    });
    // Stage Muted, which the dark app theme tunes slightly (#BDC9D7 / #C3CDDB) like every other stage text colour.
    expect(bars.done).toBe(colorScheme === 'light' ? 'rgb(189, 201, 215)' : 'rgb(195, 205, 219)');
    expect(bars.done).not.toBe(bars.todo);
    expect(bars.done).not.toBe(bars.current);
  });
}
