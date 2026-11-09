import { test, expect } from '@playwright/test';
import { Buffer } from 'node:buffer';

// Redesign 2026-11 §5-1 R1-1 "화면 가장자리": the app draws under the system bars (viewport-fit=cover, Android 15+
// edge to edge), so every screen keeps its first and last rows inside the top and bottom safe areas, and its
// content inside the side insets. Practice keeps its own insets: its header and transport.

const INSETS = { top: 48, bottom: 32, left: 28, right: 28 };

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => ['ko-KR'] });
  });
  await page.setViewportSize({ width: 412, height: 915 });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: INSETS });
});

/** A one-second silent mono WAV, enough to open the song editor. */
function createSilentWav() {
  const sampleRate = 8_000;
  const wav = Buffer.alloc(44 + sampleRate * 2);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + sampleRate * 2, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(sampleRate * 2, 40);
  return wav;
}

/**
 * Every piece of content of the current screen that is inside a safe-area inset, in page coordinates: above the
 * top inset or below the bottom one of the scrolled page, or, unless the sides are skipped, in a side inset.
 */
function edgeProblems(page, { sides = true } = {}) {
  return page.evaluate(({ insets, sides }) => {
    const problems = [];
    const pageHeight = document.scrollingElement.scrollHeight;
    const content = document.querySelectorAll('[data-view] :is(h1, h2, p, a, button, input, select, label, output)');
    for (const element of content) {
      const box = element.getBoundingClientRect();
      if (box.width <= 1 || box.height <= 1 || getComputedStyle(element).visibility === 'hidden') {
        continue;
      }
      const top = box.top + scrollY;
      const bottom = box.bottom + scrollY;
      const name = `${element.tagName.toLowerCase()} "${(element.textContent ?? '').trim().slice(0, 24)}"`;
      if (top < insets.top - 0.5) {
        problems.push(`${name} starts at ${top.toFixed(1)} px, under the top inset of ${insets.top} px`);
      }
      if (bottom > pageHeight - insets.bottom + 0.5) {
        problems.push(`${name} ends at ${bottom.toFixed(1)} px, under the bottom inset of a ${pageHeight} px page`);
      }
      if (sides && (box.left < insets.left - 0.5 || box.right > innerWidth - insets.right + 0.5)) {
        problems.push(`${name} spans ${box.left.toFixed(1)}–${box.right.toFixed(1)} px, into a side inset of a ${innerWidth} px screen`);
      }
    }
    return problems;
  }, { insets: INSETS, sides });
}

test('keeps Home, Settings and both editors inside the safe area', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[data-view="home"]')).toBeVisible();
  const problems = (await edgeProblems(page)).map((problem) => `home: ${problem}`);

  await page.locator('[data-action="open-settings"]').first().click();
  await expect(page.locator('[data-view="settings"]')).toBeVisible();
  problems.push(...(await edgeProblems(page)).map((problem) => `settings: ${problem}`));
  await page.locator('[data-action="open-library"]').first().click();

  await page.locator('[data-action="new-warmup"]').first().click();
  await expect(page.locator('[data-action="start-warmup"]')).toBeVisible();
  problems.push(...(await edgeProblems(page)).map((problem) => `warm-up editor: ${problem}`));
  await page.locator('[data-action="open-library"]').first().click();

  await page.locator('[data-action="new-template"]').first().click();
  await page.locator('input[type="file"]').setInputFiles({ name: 'silence.wav', mimeType: 'audio/wav', buffer: createSilentWav() });
  await expect(page.locator('[data-source-preview]')).toBeVisible();
  problems.push(...(await edgeProblems(page)).map((problem) => `song editor: ${problem}`));
  expect(problems).toEqual([]);
});

test('keeps the practice header and transport inside the top and bottom safe areas', async ({ page }) => {
  await page.goto('/');
  await page.locator('[data-action="new-warmup"]').first().click();
  await page.locator('[data-action="start-warmup"]').click();
  await expect(page.locator('[data-practice-screen]')).toBeVisible();

  expect(await edgeProblems(page, { sides: false })).toEqual([]);
});

// Redesign 2026-11 §5-5 R1-3: the resume row at the top of Home stays below the top safe area.
test('keeps the resume row at the top of Home inside the safe area', async ({ page }) => {
  await page.goto('/');
  await page.locator('[data-action="new-template"]').first().click();
  await page.locator('input[type="file"]').setInputFiles({ name: 'silence.wav', mimeType: 'audio/wav', buffer: createSilentWav() });
  await expect(page.locator('[data-source-preview]')).toBeVisible();
  await page.locator('[data-action="start-practice"]').click();
  await expect(page.locator('[data-practice-screen]')).toBeVisible();
  await page.locator('[data-action="open-library"]').first().click();
  await expect(page.locator('[data-action="resume-practice"]')).toBeVisible();

  expect(await edgeProblems(page)).toEqual([]);
});
