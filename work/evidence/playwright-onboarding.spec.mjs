import { test, expect } from '@playwright/test';

// Redesign 2026-11 §4 "R1-5 구현 기준" (온보딩 S1) in the production build, each test on a fresh profile: onboarding
// opens on the first launch with three steps, the step marker n/3 and a skip; ② asks for the microphone once and
// closes what it got; ③ starts a song from a file, the built-in warm-up, free sing or Home. Once finished or skipped
// it does not open again. It has no tab bar and no banner, keeps no browser history entry, and its titles stay on
// one line at 320 px in every locale.

const LOCALES = [
  ['ko', 'ko-KR'],
  ['en', 'en-US'],
  ['ja', 'ja-JP'],
  ['zh-CN', 'zh-CN'],
  ['zh-TW', 'zh-TW'],
  ['es', 'es-ES']
];
const BUNDLED_AUDIO = 'public/audio/piano/kawai-c4.mp3';

function useLanguage(page, language) {
  return page.addInitScript((value) => {
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => [value] });
  }, language);
}

/**
 * Counts the microphone requests and the tracks they returned that were stopped, and refuses the request when asked
 * to, like a student who denies the prompt.
 */
function instrumentMicrophone(page, { refuse = false } = {}) {
  return page.addInitScript((refuseRequest) => {
    window.__microphone = { requests: 0, tracks: 0, stopped: 0 };
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      configurable: true,
      value: async (constraints) => {
        window.__microphone.requests += 1;
        if (refuseRequest) {
          throw new DOMException('Permission denied', 'NotAllowedError');
        }
        const stream = await original(constraints);
        for (const track of stream.getTracks()) {
          window.__microphone.tracks += 1;
          const stop = track.stop.bind(track);
          track.stop = () => {
            window.__microphone.stopped += 1;
            stop();
          };
        }
        return stream;
      }
    });
  }, refuse);
}

function microphone(page) {
  return page.evaluate(() => ({ ...window.__microphone }));
}

/** The onboarding flag the app saved, read from its own store. */
function storedOnboardingCompleted(page) {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('vocal-practice-helper');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const read = request.result.transaction('appSettings', 'readonly').objectStore('appSettings').get('app-settings');
      read.onerror = () => reject(read.error);
      read.onsuccess = () => {
        request.result.close();
        resolve(read.result?.onboardingCompleted ?? null);
      };
    };
  }));
}

function historyState(page) {
  return page.evaluate(() => history.state);
}

function onboardingStep(page, step) {
  return page.locator(`[data-view="onboarding"] [data-onboarding-step="${step}"]`);
}

async function expectHomeAfterReload(page) {
  await expect.poll(() => storedOnboardingCompleted(page)).toBe(true);
  await page.reload();
  await expect(page.locator('[data-view="home"]')).toBeVisible();
  await expect(page.locator('[data-view="onboarding"]')).toHaveCount(0);
}

/**
 * Each element that does not stay on one line with at least 12 px to spare (redesign §10 "320px 한 줄", Linux CI
 * fonts run wider): its text lines, its own overflow and the room its parent leaves it beside the other children of
 * a row, against the width of its text.
 */
function oneLineProblems(page, selectors) {
  return page.evaluate((list) => {
    const problems = [];
    const roomFor = (element) => {
      const parent = element.parentElement;
      const style = getComputedStyle(parent);
      const content = parent.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight);
      if (!style.display.includes('flex') || !style.flexDirection.startsWith('row')) {
        return content;
      }
      const others = Array.from(parent.children).filter((child) => child !== element);
      const gap = Number.parseFloat(style.columnGap) || 0;
      return others.reduce((room, child) => room - child.getBoundingClientRect().width - gap, content);
    };
    for (const selector of list) {
      const elements = document.querySelectorAll(selector);
      if (elements.length === 0) {
        problems.push(`${selector} is not shown`);
      }
      for (const element of elements) {
        const range = document.createRange();
        range.selectNodeContents(element);
        const lines = new Set(Array.from(range.getClientRects(), (rect) => Math.round(rect.top))).size;
        const spare = roomFor(element) - range.getBoundingClientRect().width;
        const name = `${selector} "${(element.textContent ?? '').trim()}"`;
        if (lines !== 1) {
          problems.push(`${name} takes ${lines} lines`);
        }
        if (element.scrollWidth > element.clientWidth + 0.5) {
          problems.push(`${name} overflows: ${element.scrollWidth} px in ${element.clientWidth} px`);
        }
        if (spare < 12) {
          problems.push(`${name} has ${spare.toFixed(1)} px spare`);
        }
      }
    }
    if (document.scrollingElement.scrollWidth > innerWidth) {
      problems.push(`the page is ${document.scrollingElement.scrollWidth} px wide`);
    }
    return problems;
  }, selectors);
}

test('walks the three steps, asks for the microphone once, closes what it got and opens Home for good', async ({ page }) => {
  await useLanguage(page, 'en-US');
  await instrumentMicrophone(page);
  await page.goto('/');
  const historyLength = await page.evaluate(() => history.length);

  await expect(onboardingStep(page, 1)).toBeVisible();
  // No app entry from the first render on: the page is on its own entry, not on one onboarding pushed.
  expect(await historyState(page)).toBeNull();
  await expect(page.locator('[data-onboarding-progress]')).toHaveText('1/3');
  await expect(page.locator('[data-tab-bar]')).toHaveCount(0);
  await expect(page.locator('[data-action="onboarding-skip"]')).toBeVisible();
  await page.locator('[data-action="onboarding-next"]').click();

  await expect(onboardingStep(page, 2)).toBeVisible();
  await expect(page.locator('[data-onboarding-progress]')).toHaveText('2/3');
  expect((await microphone(page)).requests).toBe(0);
  await page.locator('[data-action="onboarding-allow-microphone"]').click();

  await expect(onboardingStep(page, 3)).toBeVisible();
  await expect(page.locator('[data-onboarding-progress]')).toHaveText('3/3');
  await expect(page.locator('[data-onboarding-microphone-denied]')).toHaveCount(0);
  await expect(page.locator('[data-onboarding-earphone]')).toBeVisible();
  const asked = await microphone(page);
  expect(asked.requests).toBe(1);
  expect(asked.tracks).toBeGreaterThan(0);
  expect(asked.stopped).toBe(asked.tracks);
  expect(await page.evaluate(() => history.length)).toBe(historyLength);
  expect(await historyState(page)).toBeNull();
  expect(await storedOnboardingCompleted(page)).toBeNull();

  await page.locator('[data-action="onboarding-home"]').click();

  await expect(page.locator('[data-view="home"]')).toBeVisible();
  await expect(page.locator('[data-tab-bar]')).toBeVisible();
  expect(await page.evaluate(() => history.length)).toBe(historyLength);
  expect(await historyState(page)).toBeNull();
  await expectHomeAfterReload(page);
});

test('skips onboarding from its first step and does not open it again', async ({ page }) => {
  await useLanguage(page, 'en-US');
  await instrumentMicrophone(page);
  await page.goto('/');
  await expect(onboardingStep(page, 1)).toBeVisible();

  await page.locator('[data-action="onboarding-skip"]').click();

  await expect(page.locator('[data-view="home"]')).toBeVisible();
  expect((await microphone(page)).requests).toBe(0);
  await expectHomeAfterReload(page);
});

test('opens onboarding again on a launch before it was finished', async ({ page }) => {
  await useLanguage(page, 'en-US');
  await page.goto('/');
  await page.locator('[data-action="onboarding-next"]').click();
  await expect(onboardingStep(page, 2)).toBeVisible();

  await page.reload();

  await expect(onboardingStep(page, 1)).toBeVisible();
});

test('goes on without the microphone on Later and starts the built-in warm-up from step 3', async ({ page }) => {
  await useLanguage(page, 'en-US');
  await instrumentMicrophone(page);
  await page.goto('/');
  await page.locator('[data-action="onboarding-next"]').click();

  await page.locator('[data-action="onboarding-later"]').click();

  await expect(onboardingStep(page, 3)).toBeVisible();
  expect((await microphone(page)).requests).toBe(0);
  await page.locator('[data-action="start-builtin-warmup"]').click();
  await expect(page.locator('[data-view="practice"]')).toBeVisible();
  await expect.poll(() => storedOnboardingCompleted(page)).toBe(true);
});

test('says on step 3 that a refused microphone can be allowed in Practice, then starts free sing', async ({ page }) => {
  await useLanguage(page, 'en-US');
  await instrumentMicrophone(page, { refuse: true });
  await page.goto('/');
  await page.locator('[data-action="onboarding-next"]').click();

  await page.locator('[data-action="onboarding-allow-microphone"]').click();

  await expect(onboardingStep(page, 3)).toBeVisible();
  await expect(page.locator('[data-onboarding-microphone-denied]')).toHaveText('You can allow it again in Practice');
  expect((await microphone(page)).requests).toBe(1);
  await page.locator('[data-action="start-free-sing"]').click();
  await expect(page.locator('[data-view="practice"]')).toBeVisible();
  await expectHomeAfterReload(page);
});

test('adds a song from a file picked on step 3 and opens its Practice', async ({ page }) => {
  await useLanguage(page, 'en-US');
  await page.goto('/');
  await page.locator('[data-action="onboarding-next"]').click();
  await page.locator('[data-action="onboarding-later"]').click();
  await expect(onboardingStep(page, 3)).toBeVisible();

  await page.locator('[data-view="onboarding"] [data-song-file-input]').setInputFiles(BUNDLED_AUDIO);

  await expect(page.locator('[data-view="practice"]')).toBeVisible({ timeout: 15_000 });
  await expectHomeAfterReload(page);
  await expect(page.locator('[data-action="open-template"]')).toHaveCount(1);
});

// Launch readiness LR-6 and redesign §4 R1-5 S11: deleting all data reloads the page into its initial state, which
// opens onboarding again on an empty store. The confirmation dialog holds the web history entry when it is confirmed.
test('reloads into onboarding on an empty store after all data was deleted in Settings', async ({ page }) => {
  await useLanguage(page, 'en-US');
  let loads = 0;
  page.on('load', () => {
    loads += 1;
  });
  await page.goto('/');
  await page.locator('[data-action="onboarding-skip"]').click();
  await expect(page.locator('[data-view="home"]')).toBeVisible();
  await expect.poll(() => storedOnboardingCompleted(page)).toBe(true);
  await page.locator('[data-action="open-settings"]').click();
  await page.locator('[data-action="request-delete-all-data"]').click();
  await expect(page.locator('[data-action="confirm-delete-all-data"]')).toBeVisible();
  expect(await historyState(page)).toEqual({ vocalDrill: 'guard' });
  await page.evaluate(() => {
    window.__beforeDeletion = true;
  });
  expect(loads).toBe(1);

  await page.locator('[data-action="confirm-delete-all-data"]').click();

  await expect.poll(() => loads).toBe(2);
  await expect(onboardingStep(page, 1)).toBeVisible();
  expect(await page.evaluate(() => window.__beforeDeletion ?? null)).toBeNull();
  expect(await storedOnboardingCompleted(page)).toBeNull();
  // The next load tidied the entry the dialog left.
  await expect.poll(() => historyState(page)).toBeNull();
});

for (const [locale, language] of LOCALES) {
  test(`keeps the onboarding titles and the step marker on one line at 320 px in ${locale}`, async ({ page }) => {
    await useLanguage(page, language);
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto('/');
    const problems = [];
    for (const step of [1, 2, 3]) {
      await expect(onboardingStep(page, step)).toBeVisible();
      problems.push(...(await oneLineProblems(page, ['#onboarding-title', '[data-onboarding-progress]'])).map((problem) => `step ${step}: ${problem}`));
      if (step === 1) {
        await page.locator('[data-action="onboarding-next"]').click();
      } else if (step === 2) {
        await page.locator('[data-action="onboarding-later"]').click();
      }
    }
    expect(problems).toEqual([]);
  });
}

// Redesign §5-1 R1-1 "화면 가장자리" applied to onboarding (§4 R1-5): every step keeps its content inside the safe area.
test('keeps every onboarding step inside the safe area', async ({ page }) => {
  const insets = { top: 48, bottom: 32, left: 28, right: 28 };
  await useLanguage(page, 'ko-KR');
  await page.setViewportSize({ width: 412, height: 915 });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets });
  await page.goto('/');
  const problems = [];
  for (const step of [1, 2, 3]) {
    await expect(onboardingStep(page, step)).toBeVisible();
    const found = await page.evaluate((edges) => {
      const list = [];
      const pageHeight = document.scrollingElement.scrollHeight;
      for (const element of document.querySelectorAll('[data-view] :is(h1, h2, p, a, button, li, span)')) {
        const box = element.getBoundingClientRect();
        if (box.width <= 1 || box.height <= 1 || getComputedStyle(element).visibility === 'hidden') {
          continue;
        }
        const top = box.top + scrollY;
        const bottom = box.bottom + scrollY;
        const name = `${element.tagName.toLowerCase()} "${(element.textContent ?? '').trim().slice(0, 24)}"`;
        if (top < edges.top - 0.5 || bottom > pageHeight - edges.bottom + 0.5) {
          list.push(`${name} spans ${top.toFixed(1)}–${bottom.toFixed(1)} px of a ${pageHeight} px page`);
        }
        if (box.left < edges.left - 0.5 || box.right > innerWidth - edges.right + 0.5) {
          list.push(`${name} spans ${box.left.toFixed(1)}–${box.right.toFixed(1)} px of a ${innerWidth} px screen`);
        }
      }
      return list;
    }, insets);
    problems.push(...found.map((problem) => `step ${step}: ${problem}`));
    if (step === 1) {
      await page.locator('[data-action="onboarding-next"]').click();
    } else if (step === 2) {
      await page.locator('[data-action="onboarding-later"]').click();
    }
  }
  expect(problems).toEqual([]);
});
