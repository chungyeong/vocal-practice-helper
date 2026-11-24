// Redesign 2026-11 연습 시트 단계 버튼 개정 (owner feedback 10): the repeats, the rest and the practice high note of the
// practice sheet are −/+ steppers. These helpers press a stepper until it shows a value.
import { expect } from '@playwright/test';

/** Whether the shown value is the one wanted: the same text, or a text the pattern matches. */
function shows(text, wanted) {
  return wanted instanceof RegExp ? wanted.test(text) : text === wanted;
}

/**
 * Presses the button of the action until the output shows the wanted value, waiting out the save a press of the
 * repeats or the rest starts. Fails when the button turns off first.
 */
export async function stepUntil(page, action, output, wanted) {
  const button = page.locator(`[data-action="${action}"]`);
  for (let presses = 0; presses < 40; presses += 1) {
    if (shows((await page.locator(output).textContent()) ?? '', wanted)) {
      return;
    }
    await expect(button).toBeEnabled();
    await button.click();
  }
  await expect(page.locator(output)).toHaveText(wanted);
}

/** Steps the practice high note to the wanted note: up until it shows or the top is reached, then down. */
export async function stepHighestNoteTo(page, wanted) {
  const output = '[data-pitch-viewport-highest]';
  const up = page.locator('[data-action="viewport-highest-up"]');
  const down = page.locator('[data-action="viewport-highest-down"]');
  for (let presses = 0; presses < 30 && !shows((await page.locator(output).textContent()) ?? '', wanted) && await up.isEnabled(); presses += 1) {
    await up.click();
  }
  for (let presses = 0; presses < 30 && !shows((await page.locator(output).textContent()) ?? '', wanted) && await down.isEnabled(); presses += 1) {
    await down.click();
  }
  await expect(page.locator(output)).toHaveText(wanted);
}
