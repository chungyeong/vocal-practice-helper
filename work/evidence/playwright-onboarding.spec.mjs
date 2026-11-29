import { test, expect } from '@playwright/test';

// Redesign 2026-11 §4 "R1-5 구현 기준" (온보딩 S1) in the production build, each test on a fresh profile: onboarding
// opens on the first launch with three steps, the step marker n/3 and a skip; ② asks for the microphone once and
// closes what it got; ③ starts a song from a file, the warm-up program, free sing or Home. Once finished or skipped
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

// Redesign 2026-11 §4 S1 "시안 반영" (redesign-mockups/png/Onboarding.png), step ③ read from computed style and
// layout boxes at 390×844 in the light theme.
test.describe('the look of step 3', () => {
  test.use({ colorScheme: 'light' });

  test('sets the ways to start as white 16 px cards with an icon well and a line, the YouTube card outlined, and free sing and Home as rows', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await useLanguage(page, 'ko-KR');
    await instrumentMicrophone(page);
    await page.goto('/');
    await page.locator('[data-action="onboarding-next"]').click();
    await page.locator('[data-action="onboarding-later"]').click();
    await expect(onboardingStep(page, 3)).toBeVisible();
    // The press on Later leaves the pointer over a card: it moves off, so no card reads in its hover colour.
    await page.mouse.move(1, 1);
    const look = await page.evaluate(() => Array.from(document.querySelectorAll('.onboarding-option'), (option) => {
      const style = getComputedStyle(option);
      const icon = option.querySelector('.onboarding-option-icon');
      return {
        option: option.dataset.option,
        background: style.backgroundColor,
        radius: style.borderTopLeftRadius,
        border: `${style.borderTopWidth} ${style.borderTopColor}`,
        height: Math.round(option.getBoundingClientRect().height),
        icon: icon ? Math.round(icon.getBoundingClientRect().width) : null,
        chevron: option.querySelector('.onboarding-option-chevron') !== null,
        note: option.querySelector('.onboarding-option-note')?.textContent ?? null
      };
    }));
    expect(look.map((option) => option.option)).toEqual(['youtube', 'file', 'warmup', 'free-sing', 'home']);
    for (const card of look.slice(0, 3)) {
      expect({ background: card.background, radius: card.radius, icon: card.icon, chevron: card.chevron }).toEqual({ background: 'rgb(255, 255, 255)', radius: '20px', icon: 48, chevron: false });
      expect(card.height).toBeGreaterThanOrEqual(64);
      expect(card.note).not.toBeNull();
    }
    expect(look[0].border).toBe('2px rgb(32, 104, 232)');
    expect(look[1].border).toBe('1px rgba(0, 0, 0, 0)');
    for (const row of look.slice(3)) {
      expect({ background: row.background, icon: row.icon, chevron: row.chevron }).toEqual({ background: 'rgba(0, 0, 0, 0)', icon: null, chevron: true });
      expect(row.height).toBeGreaterThanOrEqual(44);
    }
    const earphone = await page.locator('[data-onboarding-earphone]').evaluate((element) => ({ background: getComputedStyle(element).backgroundColor, icon: element.querySelector('svg') !== null, iconColor: getComputedStyle(element.querySelector('svg')).color }));
    // The One Blue Rule: the icon is decoration, so it is the tertiary ink, not the action blue.
    expect(earphone).toEqual({ background: 'rgb(255, 255, 255)', icon: true, iconColor: 'rgb(139, 149, 161)' });
  });

  test('takes a press anywhere on a card: the right end of the warm-up card opens the warm-up program', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await useLanguage(page, 'ko-KR');
    await instrumentMicrophone(page);
    await page.goto('/');
    await page.locator('[data-action="onboarding-next"]').click();
    await page.locator('[data-action="onboarding-later"]').click();
    await expect(onboardingStep(page, 3)).toBeVisible();
    const box = await page.locator('.onboarding-option[data-option="warmup"]').boundingBox();
    await page.mouse.click(box.x + box.width - 12, box.y + box.height / 2);
    await expect(page.locator('[data-view="warmup-program"]')).toBeVisible();
  });
});

test('goes on without the microphone on Later and opens the warm-up program from step 3', async ({ page }) => {
  await useLanguage(page, 'en-US');
  await instrumentMicrophone(page);
  await page.goto('/');
  await page.locator('[data-action="onboarding-next"]').click();

  await page.locator('[data-action="onboarding-later"]').click();

  await expect(onboardingStep(page, 3)).toBeVisible();
  expect((await microphone(page)).requests).toBe(0);
  await page.locator('[data-action="open-warmup-program"]').click();
  await expect(page.locator('[data-view="warmup-program"]')).toBeVisible();
  await expect.poll(() => storedOnboardingCompleted(page)).toBe(true);
  // The program asks for the microphone only when a pattern step starts, not on its start screen.
  expect((await microphone(page)).requests).toBe(0);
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
  // Redesign §12-6: the 26 px titles may wrap, so they only have to stay inside the screen; the marker stays on one line.
  test(`keeps the onboarding titles inside the screen and the step marker on one line at 320 px in ${locale}`, async ({ page }) => {
    await useLanguage(page, language);
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto('/');
    const problems = [];
    for (const step of [1, 2, 3]) {
      await expect(onboardingStep(page, step)).toBeVisible();
      problems.push(...(await oneLineProblems(page, ['[data-onboarding-progress]'])).map((problem) => `step ${step}: ${problem}`));
      const title = await page.locator('#onboarding-title').evaluate((element) => ({ right: element.getBoundingClientRect().right, left: element.getBoundingClientRect().left, clipped: element.scrollWidth > element.clientWidth + 0.5 }));
      if (title.left < 0 || title.right > 320 || title.clipped) {
        problems.push(`step ${step}: the title leaves the screen or is clipped ${JSON.stringify(title)}`);
      }
      if (step === 1) {
        await page.locator('[data-action="onboarding-next"]').click();
      } else if (step === 2) {
        await page.locator('[data-action="onboarding-later"]').click();
      }
    }
    expect(problems).toEqual([]);
  });
}

/**
 * Redesign §4 R1-6 6개 언어 문구 맞춤: text that leaves its box, and one-line elements (titles, group titles,
 * buttons) that take more than one line, or would with 12 px more text (Linux CI fonts run wider): a 12 px spacer is
 * put after the text of each for the check. Text that may wrap only has to stay inside its box and the screen.
 */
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
    // A rect starts a new line when its middle is below the bottom of the line above. The glyph boxes of two lines
    // overlap when the line-height is at most the font's box (.button has line-height 1, the large h1 1.05), so an
    // overlap alone does not make one line; the 1 px spacer sits on the baseline, inside its line's glyph box.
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
        if (overflows(element)) {
          problems.push(`${label(selector, element)} overflows: ${element.scrollWidth} px in ${element.clientWidth} px`);
        }
        if (outside(element)) {
          problems.push(`${label(selector, element)} leaves the screen`);
        }
        if (lines !== 1 || nodes.length === 0) {
          continue;
        }
        const wasTooWide = pageTooWide();
        const spacer = document.createElement('span');
        spacer.style.cssText = 'display: inline-block; inline-size: 12px; block-size: 1px; margin: 0; padding: 0;';
        nodes[nodes.length - 1].after(spacer);
        const spacedLines = lineCount(rectsOf(nodes, spacer));
        const spacedOverflow = overflows(element) || outside(element) || (!wasTooWide && pageTooWide());
        spacer.remove();
        if (spacedLines !== 1 || spacedOverflow) {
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
        if (overflows(element)) {
          problems.push(`${label(selector, element)} overflows: ${element.scrollWidth} px in ${element.clientWidth} px`);
        }
        const box = element.getBoundingClientRect();
        const parent = element.parentElement.getBoundingClientRect();
        if (outside(element) || box.left < parent.left - 0.5 || box.right > parent.right + 0.5) {
          problems.push(`${label(selector, element)} [${box.left.toFixed(1)}, ${box.right.toFixed(1)}] leaves its box [${parent.left.toFixed(1)}, ${parent.right.toFixed(1)}]`);
        }
      }
    }
    if (pageTooWide()) {
      problems.push(`the page is ${document.scrollingElement.scrollWidth} px wide`);
    }
    return problems;
  }, { oneLineSelectors: oneLine, wrapSelectors: wraps });
}

// The buttons of ① and ② are wide buttons; the titles (26 px, §12-6) may wrap; the ways to start of ③ are the names on its cards and rows (S1 mockup).
const ONBOARDING_ONE_LINE = ['[data-onboarding-progress]', '[data-action="onboarding-skip"]', '[data-view="onboarding"] .button-wide, [data-view="onboarding"] .onboarding-option-button'];
const ONBOARDING_WRAPS = {
  1: ['#onboarding-title', '[data-onboarding-line]'],
  2: ['#onboarding-title', '.onboarding-reasons li', '.onboarding-earphone'],
  3: ['#onboarding-title', '[data-onboarding-microphone-denied]', '[data-onboarding-youtube-note]', '.onboarding-option-note', '[data-onboarding-earphone]']
};

// Redesign §4 R1-6 6개 언어 문구 맞춤: every step's body and buttons at 320 and 360 px, with the refused-microphone line.
for (const [locale, language] of LOCALES) {
  test(`fits the onboarding body and buttons of every step at 320 and 360 px in ${locale}`, async ({ page }) => {
    await useLanguage(page, language);
    await instrumentMicrophone(page, { refuse: true });
    await page.goto('/');
    const problems = [];
    for (const step of [1, 2, 3]) {
      await expect(onboardingStep(page, step)).toBeVisible();
      for (const width of [320, 360]) {
        await page.setViewportSize({ width, height: 640 });
        problems.push(...(await textFitProblems(page, { oneLine: ONBOARDING_ONE_LINE, wraps: ONBOARDING_WRAPS[step] })).map((problem) => `step ${step} ${width}: ${problem}`));
      }
      if (step === 1) {
        await page.locator('[data-action="onboarding-next"]').click();
      } else if (step === 2) {
        await page.locator('[data-action="onboarding-allow-microphone"]').click();
        await expect(page.locator('[data-onboarding-microphone-denied]')).toBeVisible();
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

// Redesign §12-5 H4: each step keeps its buttons at the bottom of the screen, in thumb reach.
test('keeps the buttons of steps 1 and 2 at the bottom of the screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await useLanguage(page, 'ko-KR');
  await instrumentMicrophone(page);
  await page.goto('/');
  await expect(onboardingStep(page, 1)).toBeVisible();
  const lastButtonBottom = () => page.evaluate(() => {
    const buttons = [...document.querySelectorAll('.onboarding-actions .button')];
    return buttons[buttons.length - 1].getBoundingClientRect().bottom;
  });
  expect(844 - await lastButtonBottom()).toBeLessThanOrEqual(140);
  await page.locator('[data-action="onboarding-next"]').click();
  await expect(onboardingStep(page, 2)).toBeVisible();
  expect(844 - await lastButtonBottom()).toBeLessThanOrEqual(140);
});

// Redesign §12-6: the titles are 26 px bold and may wrap, no "Vocal Drill" kicker line is drawn, and the reasons of step 2
// are icon rows in one white plane in place of round bullets.
test('sets the titles at 26 px bold, draws no kicker line, and gives step 2 its reasons as icon rows in a white plane', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await useLanguage(page, 'ko-KR');
  await instrumentMicrophone(page);
  await page.goto('/');
  for (const step of [1, 2]) {
    await expect(onboardingStep(page, step)).toBeVisible();
    const title = await page.locator('#onboarding-title').evaluate((element) => {
      const style = getComputedStyle(element);
      return { fontSize: style.fontSize, fontWeight: style.fontWeight, whiteSpace: style.whiteSpace };
    });
    expect(title).toEqual({ fontSize: '26px', fontWeight: '700', whiteSpace: 'normal' });
    expect(await page.locator('.kicker').count()).toBe(0);
    if (step === 1) {
      await page.locator('[data-action="onboarding-next"]').click();
    }
  }
  const plane = await page.locator('.onboarding-reasons').evaluate((element) => {
    const style = getComputedStyle(element);
    return { background: style.backgroundColor, radius: style.borderTopLeftRadius, edge: style.borderTopColor, bullet: style.listStyleType };
  });
  expect(plane).toEqual({ background: 'rgb(255, 255, 255)', radius: '20px', edge: 'rgba(0, 0, 0, 0)', bullet: 'none' });
  const rows = await page.locator('.onboarding-reasons li').evaluateAll((all) => all.map((row) => {
    const icon = row.querySelector('svg').getBoundingClientRect();
    const text = document.createRange();
    text.selectNodeContents(row.querySelector('span') ?? row);
    const words = text.getBoundingClientRect();
    return { glyph: [Math.round(icon.width), Math.round(icon.height)], beforeText: icon.right <= words.left + 0.5, bullet: getComputedStyle(row).listStyleType, height: Math.round(row.getBoundingClientRect().height) };
  }));
  expect(rows).toHaveLength(2);
  for (const row of rows) {
    expect(row.glyph).toEqual([24, 24]);
    expect(row.beforeText).toBe(true);
    expect(row.bullet).toBe('none');
    expect(row.height).toBeGreaterThanOrEqual(48);
  }
});
