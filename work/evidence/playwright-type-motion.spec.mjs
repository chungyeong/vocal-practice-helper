import { test, expect } from '@playwright/test';
import { entrancesEnded } from './entrances.mjs';

// Redesign 2026-11 §9-10 "글자와 움직임", read from computed style, line boxes and running animations in Chromium:
// Korean breaks lines only between words and sits tighter while other languages keep their setting, a screen fades
// in, a tab's content rises in under a still tab bar, a sheet slides up over a darkening backdrop, nothing moves under
// "reduce motion", and a control can be pressed while it comes in.

/**
 * A fresh profile opens on onboarding; with `onboardingCompleted` the first load is Home. The store is created as the
 * app creates it, the settings record put in the same upgrade, before the app opens it.
 */
function seedSettings(page, settings) {
  return page.addInitScript((record) => {
    if (location.protocol === 'about:') {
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
      request.transaction.objectStore('appSettings').put({ id: 'app-settings', ...record });
    });
    request.addEventListener('success', () => request.result.close());
  }, settings);
}

function deviceLanguage(page, language) {
  return page.addInitScript((value) => {
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => [value] });
    Object.defineProperty(navigator, 'language', { configurable: true, get: () => value });
  }, language);
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
});

/**
 * The places where a line of the element's text ends without a space at the end or before the next line: each is a
 * break inside a word. Lines are told apart by the top of each character's box.
 */
function breaksInsideWords(locator) {
  return locator.evaluateAll((elements) => elements.flatMap((element) => {
    const found = [];
    const walker = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const characters = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      for (let index = 0; index < node.data.length; index += 1) {
        const range = element.ownerDocument.createRange();
        range.setStart(node, index);
        range.setEnd(node, index + 1);
        const box = range.getClientRects()[0];
        characters.push({ text: node.data[index], top: box ? Math.round(box.top) : null });
      }
    }
    const placed = characters.filter((character) => character.top !== null);
    for (let index = 1; index < placed.length; index += 1) {
      const before = placed[index - 1];
      const after = placed[index];
      if (after.top > before.top && !/\s/.test(before.text) && !/\s/.test(after.text)) {
        found.push(`${element.textContent.trim().slice(0, 30)}…: "${before.text}|${after.text}"`);
      }
    }
    return found;
  }));
}

const spacing = (locator) => locator.evaluate((element) => {
  const style = getComputedStyle(element);
  return { letterSpacing: style.letterSpacing, fontSize: parseFloat(style.fontSize), wordBreak: style.wordBreak };
});

const px = (value) => (value === 'normal' ? 0 : parseFloat(value));

test.describe('Korean type', () => {
  test.beforeEach(async ({ page }) => {
    await deviceLanguage(page, 'ko-KR');
  });

  test('breaks the lines of onboarding only between words', async ({ page }) => {
    // At 360 px the narrower Pretendard (redesign §12-1) keeps the first line on one line; 320 px makes it wrap.
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto('/');
    await expect(page.locator('#onboarding-title')).toHaveText('내 음정을 보면서 연습해요');
    const lines = page.locator('[data-onboarding-line]');
    // The first line is longer than 320 px allows, so it does wrap: the check looks at a real break.
    await expect.poll(() => lines.first().evaluate((element) => element.getClientRects().length > 0 && element.getBoundingClientRect().height > parseFloat(getComputedStyle(element).lineHeight) * 1.5)).toBe(true);
    expect(await breaksInsideWords(page.locator('.onboarding-body p, .onboarding-body h1'))).toEqual([]);

    await page.locator('[data-action="onboarding-next"]').click();
    await expect(page.locator('#onboarding-title')).toHaveText('마이크와 이어폰');
    expect(await breaksInsideWords(page.locator('.onboarding-body p, .onboarding-body li, .onboarding-body h1'))).toEqual([]);
  });

  test('still breaks a word longer than the line, without widening the page', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#onboarding-title')).toBeVisible();
    const fits = await page.locator('[data-onboarding-line]').first().evaluate((element) => {
      element.textContent = '가'.repeat(80);
      return { lines: Math.round(element.getBoundingClientRect().height / parseFloat(getComputedStyle(element).lineHeight)), pageWidth: document.documentElement.scrollWidth };
    });
    expect(fits.lines).toBeGreaterThan(1);
    expect(fits.pageWidth).toBeLessThanOrEqual(360);
  });

  test('sets body text, buttons, titles and small labels to the Korean spacing', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#onboarding-title')).toBeVisible();

    const body = await spacing(page.locator('body'));
    expect(body.wordBreak).toBe('keep-all');
    expect(px(body.letterSpacing)).toBeCloseTo(-0.02 * body.fontSize, 2);
    const line = await spacing(page.locator('[data-onboarding-line]').first());
    expect(line.letterSpacing).toBe(body.letterSpacing);
    expect(line.wordBreak).toBe('keep-all');
    const button = await spacing(page.locator('[data-action="onboarding-next"]'));
    expect(button.letterSpacing).toBe(body.letterSpacing);
    const title = await spacing(page.locator('#onboarding-title'));
    expect(px(title.letterSpacing)).toBeCloseTo(-0.025 * title.fontSize, 2);
    const kicker = await spacing(page.locator('.onboarding-body .kicker'));
    expect(px(kicker.letterSpacing)).toBe(0);
  });
});

test.describe('Korean titles', () => {
  test('tighten the My songs title like every other title', async ({ page }) => {
    await deviceLanguage(page, 'ko-KR');
    await seedSettings(page, { onboardingCompleted: true });
    await page.goto('/');
    await page.locator('[data-tab-bar] [data-action="open-my-songs"]').click();
    const title = await spacing(page.locator('#my-songs-title'));
    expect(px(title.letterSpacing)).toBeCloseTo(-0.025 * title.fontSize, 2);
  });
});

test.describe('the type of another language', () => {
  test('keeps its spacing and line breaking', async ({ page }) => {
    await deviceLanguage(page, 'en-US');
    await page.goto('/');
    await expect(page.locator('#onboarding-title')).toBeVisible();
    const body = await spacing(page.locator('body'));
    expect(body.letterSpacing).toBe('normal');
    expect(body.wordBreak).toBe('normal');
    const kicker = await spacing(page.locator('.onboarding-body .kicker'));
    // Redesign §12-1: a small heading is not tracked out in any language.
    expect(px(kicker.letterSpacing)).toBeCloseTo(0, 2);
    const title = await spacing(page.locator('#onboarding-title'));
    expect(px(title.letterSpacing)).toBeCloseTo(-0.02 * title.fontSize, 2);
  });
});

/** The CSS animations running on the element itself (not its children): their names, lengths and animated properties. */
const animationsOf = (locator) => locator.evaluate((element) => element.getAnimations().map((animation) => ({
  name: animation.animationName,
  duration: animation.effect.getTiming().duration,
  properties: [...new Set(animation.effect.getKeyframes().flatMap((frame) => Object.keys(frame).filter((key) => !['offset', 'computedOffset', 'easing', 'composite'].includes(key))))].sort()
})));

/** The distinct entrances running on the direct children of the page: their names, lengths and animated properties. */
const contentEntrances = (locator) => locator.evaluate((element) => {
  const seen = new Map();
  for (const child of element.children) {
    for (const animation of child.getAnimations()) {
      const properties = [...new Set(animation.effect.getKeyframes().flatMap((frame) => Object.keys(frame).filter((key) => !['offset', 'computedOffset', 'easing', 'composite'].includes(key))))].sort();
      seen.set(animation.animationName, { name: animation.animationName, duration: animation.effect.getTiming().duration, properties });
    }
  }
  return [...seen.values()];
});

/**
 * Holds each entrance where it starts, so a slow machine (a loaded CI runner) cannot let a 220 ms entrance end before
 * the test reads it; releaseEntrances lets the held ones and any later ones run to their end.
 */
const holdEntrances = (page) => page.addInitScript(() => {
  document.addEventListener('animationstart', (event) => {
    if (!event.animationName.startsWith('enter-') || globalThis.entrancesReleased) {
      return;
    }
    for (const animation of event.target.getAnimations()) {
      if (animation.animationName === event.animationName) {
        animation.pause();
      }
    }
  }, true);
});
const releaseEntrances = (page) => page.evaluate(() => {
  globalThis.entrancesReleased = true;
  for (const animation of document.getAnimations()) {
    if (animation instanceof CSSAnimation && animation.animationName.startsWith('enter-') && animation.playState === 'paused') {
      animation.play();
    }
  }
});

test.describe('motion', () => {
  test.use({ contextOptions: { reducedMotion: 'no-preference' } });

  test.beforeEach(async ({ page }) => {
    await deviceLanguage(page, 'ko-KR');
    await seedSettings(page, { onboardingCompleted: true });
    await holdEntrances(page);
  });

  test('does not move the first screen, fades in the content of a screen that opens, by its opacity alone, and the one back returns to', async ({ page }) => {
    await page.goto('/');
    const shell = page.locator('.app-shell');
    await expect(shell).toHaveAttribute('data-view', 'home');
    expect(await contentEntrances(shell)).toEqual([]);

    await page.locator('[data-action="open-settings"]').click();
    await expect(shell).toHaveAttribute('data-view', 'settings');
    // Only the opacity of the content moves: a transform would carry the fixed sheets and bars along while it runs, and
    // the page itself, with its colour, does not fade (a dark page would flash the light document behind it).
    expect(await animationsOf(shell)).toEqual([]);
    expect(await contentEntrances(shell)).toEqual([{ name: 'enter-fade', duration: 220, properties: ['opacity'] }]);

    await page.locator('.notebook-header button').click();
    await expect(shell).toHaveAttribute('data-view', 'home');
    expect(await animationsOf(shell)).toEqual([]);
    expect(await contentEntrances(shell)).toEqual([{ name: 'enter-fade', duration: 220, properties: ['opacity'] }]);

    // An ended entrance leaves nothing on the page: no animation kept filling an opacity (and a stacking context).
    await releaseEntrances(page);
    await entrancesEnded(page);
    expect(await contentEntrances(shell)).toEqual([]);
  });

  test('keeps the colour of a dark page while its content fades in', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto('/');
    const shell = page.locator('.app-shell');
    await expect(shell).toHaveAttribute('data-view', 'home');
    await page.locator('[data-action="open-settings"]').click();
    await expect(shell).toHaveAttribute('data-view', 'settings');
    const look = await shell.evaluate((element) => {
      for (const animation of element.getAnimations({ subtree: true })) {
        animation.pause();
        animation.currentTime = 20;
      }
      const channels = getComputedStyle(element).backgroundColor.match(/\d+/g).slice(0, 3).map(Number);
      return { opacity: getComputedStyle(element).opacity, dark: Math.max(...channels) < 80 };
    });
    expect(look).toEqual({ opacity: '1', dark: true });
  });

  test('brings in only the content of a tab between tabs; the tab bar does not move', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.app-shell')).toHaveAttribute('data-view', 'home');
    await page.locator('[data-tab-bar] [data-action="open-my-songs"]').click();
    await expect(page.locator('.app-shell')).toHaveAttribute('data-view', 'my-songs');

    expect(await animationsOf(page.locator('[data-tab-screen]'))).toEqual([{ name: 'enter-rise', duration: 220, properties: ['opacity', 'transform'] }]);
    expect(await animationsOf(page.locator('.app-shell'))).toEqual([]);
    expect(await page.locator('[data-tab-bar]').evaluate((bar) => bar.getAnimations({ subtree: true }).length)).toBe(0);
  });

  test('slides a sheet up over a darkening backdrop, and a control in it takes a press while it comes in', async ({ page }) => {
    await page.goto('/');
    await page.locator('[data-tab-bar] [data-action="open-my-songs"]').click();
    await expect(page.locator('.app-shell')).toHaveAttribute('data-view', 'my-songs');
    await page.locator('[data-action="open-add-song-sheet"]').click();
    const layer = page.locator('[data-sheet-layer="add-song"]');
    await expect(layer).toBeVisible();

    expect(await animationsOf(layer.locator('.bottom-sheet'))).toEqual([{ name: 'enter-sheet', duration: 260, properties: ['transform'] }]);
    expect(await animationsOf(layer.locator('.sheet-backdrop'))).toEqual([{ name: 'enter-fade', duration: 260, properties: ['opacity'] }]);

    // Halfway up, held there, the close button is the element under its own centre.
    const pressable = await layer.locator('[data-action="close-sheet"].sheet-close').evaluate((button) => {
      const [rise] = button.closest('.bottom-sheet').getAnimations();
      rise.pause();
      rise.currentTime = 130;
      const box = button.getBoundingClientRect();
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      const result = { running: rise.playState === 'paused' && rise.currentTime === 130, hit: hit === button || button.contains(hit) };
      rise.play();
      return result;
    });
    expect(pressable).toEqual({ running: true, hit: true });
  });
  test('brings a confirmation dialog in by its opacity and a rise', async ({ page }) => {
    await page.goto('/');
    await page.locator('[data-action="open-settings"]').click();
    await page.locator('[data-action="request-delete-all-data"]').click();
    const dialog = page.locator('.confirm-dialog[aria-labelledby="delete-all-data-title"]');
    await expect(dialog).toBeVisible();
    expect(await dialog.evaluate((element) => ({ entering: element.classList.contains('is-entering'), animation: getComputedStyle(element).animationName }))).toEqual({ entering: true, animation: 'enter-dialog' });
    const keyframes = await dialog.evaluate((element) => [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules])
      .find((rule) => rule instanceof CSSKeyframesRule && rule.name === getComputedStyle(element).animationName).cssText);
    expect(keyframes).toMatch(/opacity: 0/);
    expect(keyframes).toMatch(/translate: 0px 0\.75rem|translate: 0 0\.75rem/);
    expect(keyframes).not.toMatch(/scale|transform/);
  });
});

/** The CSS animations (not transitions, such as a button's press feedback) running in the element and below it. */
const entrancesUnder = (locator) => locator.evaluate((element) => element.getAnimations({ subtree: true })
  .filter((animation) => animation instanceof CSSAnimation)
  .map((animation) => `${animation.animationName} on ${animation.effect.target.className}`));

test.describe('motion under "reduce motion"', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } });

  test('moves no screen, tab or sheet', async ({ page }) => {
    await deviceLanguage(page, 'ko-KR');
    await seedSettings(page, { onboardingCompleted: true });
    await page.goto('/');
    await page.locator('[data-action="open-settings"]').click();
    await expect(page.locator('.app-shell')).toHaveAttribute('data-view', 'settings');
    expect(await entrancesUnder(page.locator('.app-shell'))).toEqual([]);

    await page.locator('.notebook-header button').click();
    await page.locator('[data-tab-bar] [data-action="open-my-songs"]').click();
    await expect(page.locator('.app-shell')).toHaveAttribute('data-view', 'my-songs');
    await page.locator('[data-action="open-add-song-sheet"]').click();
    await expect(page.locator('[data-sheet-layer="add-song"]')).toBeVisible();
    expect(await entrancesUnder(page.locator('.app-shell'))).toEqual([]);
  });

  test('brings no confirmation dialog in', async ({ page }) => {
    await deviceLanguage(page, 'ko-KR');
    await seedSettings(page, { onboardingCompleted: true });
    await page.goto('/');
    await page.locator('[data-action="open-settings"]').click();
    await page.locator('[data-action="request-delete-all-data"]').click();
    const dialog = page.locator('.confirm-dialog[aria-labelledby="delete-all-data-title"]');
    await expect(dialog).toBeVisible();
    expect(await dialog.evaluate((element) => getComputedStyle(element).animationName)).toBe('none');
  });
});
