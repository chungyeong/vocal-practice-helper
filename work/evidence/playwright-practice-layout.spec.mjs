import { test, expect } from '@playwright/test';
import { Buffer } from 'node:buffer';

// Redesign 2026-11 §5-1 "R1-1 구현 기준", §5-2 and §10 R1 "360×800에서 연습 화면 스크롤 0, 트랜스포트·레인이 항상
// 보임": in every practice state the page fits the screen without scrolling, the lane keeps at least 200 px
// (300 px at 360×800), the media area stays within 96 px and the transport within 88 px at the bottom of the
// screen with 44 px controls; the longest copy of every locale fits the transport and S4a at 320 px; one
// screen never mixes note notations.

const VIEWPORTS = [[360, 800], [390, 844], [412, 915], [360, 700], [360, 640], [360, 568], [320, 568]];
const LOCALES = ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'];

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => ['ko-KR'] });
  });
});

/** A mono float WAV of consecutive tones, so the local analysis finds one reference note per tone. */
function createMelodyWav(frequenciesHz, secondsPerNote = 1.5) {
  const sampleRate = 8_000;
  const samples = Math.round(sampleRate * secondsPerNote * frequenciesHz.length);
  const wav = Buffer.alloc(44 + samples * 4);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + samples * 4, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(3, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 4, 28);
  wav.writeUInt16LE(4, 32);
  wav.writeUInt16LE(32, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(samples * 4, 40);
  for (let index = 0; index < samples; index += 1) {
    const timeSec = index / sampleRate;
    const frequencyHz = frequenciesHz[Math.min(frequenciesHz.length - 1, Math.floor(timeSec / secondsPerNote))];
    wav.writeFloatLE(0.35 * Math.sin(2 * Math.PI * frequencyHz * timeSec), 44 + index * 4);
  }
  return wav;
}

const MELODY = { name: 'melody.wav', mimeType: 'audio/wav', buffer: createMelodyWav([220, 247, 262, 294]) };

async function createSongPractice(page, { analyse }) {
  await page.goto('/');
  await page.locator('[data-action="new-template"]').first().click();
  await page.locator('input[type="file"]').setInputFiles(MELODY);
  await expect(page.locator('[data-source-preview]')).toBeVisible();
  if (analyse) {
    await page.locator('[data-action="analyze-reference-pitches"]').click();
    await expect(page.locator('[data-source-reference-curve] path')).toHaveCount(1, { timeout: 20_000 });
  }
  await page.locator('[data-action="start-practice"]').click();
  await expect(page.locator('[data-practice-screen]')).toBeVisible();
}

async function createWarmupPractice(page) {
  await page.goto('/');
  await page.locator('[data-action="new-warmup"]').first().click();
  await page.locator('[data-action="start-warmup"]').click();
  await expect(page.locator('[data-practice-screen]')).toBeVisible();
}

async function waitForMicrophone(page) {
  await expect(page.locator('[data-microphone-gate]')).toHaveCount(0, { timeout: 15_000 });
  await expect(page.locator('[data-action="toggle-playback"]')).toBeEnabled();
}

async function openSheet(page, action, sheet) {
  await page.locator(`[data-action="${action}"]`).click();
  await expect(page.locator(`[data-sheet-layer="${sheet}"]`)).toBeVisible();
}

async function closeSheet(page) {
  await page.locator('[data-sheet-layer]:not([hidden]) .sheet-close').click();
  await expect(page.locator('[data-sheet-layer]:not([hidden])')).toHaveCount(0);
}

/** Lays the page out at the current viewport; works under an installed, paused clock, which holds animation frames. */
function settle(page) {
  return page.evaluate(() => document.documentElement.getBoundingClientRect().height);
}

/** Every rule of the practice layout the current state breaks at the current viewport. */
function practiceLayoutProblems(page) {
  return page.evaluate(() => {
    const problems = [];
    const box = (selector) => document.querySelector(selector)?.getBoundingClientRect() ?? null;
    const scroller = document.scrollingElement;
    if (scroller.scrollHeight > innerHeight) {
      problems.push(`the page scrolls: ${scroller.scrollHeight} px in a ${innerHeight} px screen`);
    }
    if (scroller.scrollWidth > innerWidth) {
      problems.push(`the page is ${scroller.scrollWidth} px wide in a ${innerWidth} px screen`);
    }
    const lane = box('[data-practice-lane]');
    const minimumLane = innerWidth === 360 && innerHeight === 800 ? 300 : 200;
    if (!lane || lane.height < minimumLane) {
      problems.push(`the lane is ${lane?.height.toFixed(1)} px high, below ${minimumLane} px`);
    }
    const media = box('[data-practice-media]');
    if (!media || media.height > 96) {
      problems.push(`the media area is ${media?.height.toFixed(1)} px high`);
    }
    const transport = box('[data-practice-transport]');
    if (!transport) {
      problems.push('there is no transport');
      return problems;
    }
    if (transport.height > 88) {
      problems.push(`the transport is ${transport.height.toFixed(1)} px high`);
    }
    if (transport.top < 0 || Math.abs(transport.bottom - innerHeight) > 0.5) {
      problems.push(`the transport spans ${transport.top.toFixed(1)}–${transport.bottom.toFixed(1)} px, not the bottom of a ${innerHeight} px screen`);
    }
    if (lane && (lane.top < 0 || lane.bottom > transport.top + 0.5)) {
      problems.push(`the lane spans ${lane.top.toFixed(1)}–${lane.bottom.toFixed(1)} px, not fully above the transport at ${transport.top.toFixed(1)} px`);
    }
    for (const control of document.querySelectorAll('[data-practice-transport] button')) {
      const { width, height } = control.getBoundingClientRect();
      if (Math.round(width * 64) / 64 < 44 || Math.round(height * 64) / 64 < 44) {
        problems.push(`${control.dataset.action} is ${width.toFixed(1)}×${height.toFixed(1)} px`);
      }
    }
    const sheet = document.querySelector('[data-sheet-layer]:not([hidden]) [data-sheet]')?.getBoundingClientRect();
    if (sheet && (sheet.top < 0 || sheet.bottom > innerHeight + 0.5 || sheet.left < 0 || sheet.right > innerWidth + 0.5)) {
      problems.push(`the open sheet [${sheet.left.toFixed(1)}, ${sheet.top.toFixed(1)}, ${sheet.right.toFixed(1)}, ${sheet.bottom.toFixed(1)}] leaves the screen`);
    }
    return problems;
  });
}

async function problemsAtEveryViewport(page, state) {
  const problems = [];
  for (const [width, height] of VIEWPORTS) {
    await page.setViewportSize({ width, height });
    await settle(page);
    problems.push(...(await practiceLayoutProblems(page)).map((problem) => `${state} ${width}×${height}: ${problem}`));
  }
  return problems;
}

test('fits a song with a reference, its S4a and its range sheet in every viewport', async ({ page }) => {
  await createSongPractice(page, { analyse: true });
  await waitForMicrophone(page);
  await expect(page.locator('[data-reference-estimate-badge]')).toBeVisible();
  await page.locator('[data-action="toggle-playback"]').click();
  await expect(page.locator('[data-reference-blocks] [data-reference-block]').first()).toBeAttached({ timeout: 10_000 });
  const problems = await problemsAtEveryViewport(page, 'song with reference');

  await openSheet(page, 'open-practice-settings', 'practice-settings');
  problems.push(...(await problemsAtEveryViewport(page, 'S4a open')));
  // The sheet leaves playback running (redesign §5-1 R1-1).
  await expect(page.locator('[data-action="toggle-playback"]')).toHaveAttribute('data-playback-state', 'playing');
  await closeSheet(page);

  await openSheet(page, 'open-range-sheet', 'range');
  problems.push(...(await problemsAtEveryViewport(page, 'range sheet open')));
  expect(problems).toEqual([]);
});

test('fits a song without a reference in every viewport', async ({ page }) => {
  await createSongPractice(page, { analyse: false });
  await waitForMicrophone(page);
  await expect(page.locator('[data-reference-curve]')).toHaveCount(0);

  expect(await problemsAtEveryViewport(page, 'song without reference')).toEqual([]);
});

test('fits the microphone gate in the lane in every viewport', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { configurable: true, value: () => new Promise(() => {}) });
  });
  await createSongPractice(page, { analyse: false });
  await expect(page.locator('[data-practice-lane] [data-microphone-gate]')).toBeVisible();
  await expect(page.locator('[data-action="toggle-playback"]')).toBeDisabled();

  expect(await problemsAtEveryViewport(page, 'microphone gate')).toEqual([]);
});

test('fits a warm-up, its rest between passes and its S4a in every viewport', async ({ page }) => {
  test.setTimeout(90_000);
  await page.clock.install();
  await page.goto('/');
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
  await page.locator('[data-action="new-warmup"]').first().click();
  await page.locator('select[name="warmup-passes"]').selectOption('2');
  await page.locator('select[name="warmup-rest"]').selectOption('3');
  await page.locator('[data-action="start-warmup"]').click();
  await waitForMicrophone(page);
  await expect(page.locator('[data-action="open-range-sheet"]')).toHaveCount(0);
  const problems = await problemsAtEveryViewport(page, 'warm-up');

  await page.locator('[data-action="toggle-playback"]').click();
  await expect.poll(async () => {
    await page.clock.fastForward(1);
    return page.locator('[data-target-note]').textContent();
  }, { intervals: [1], timeout: 10_000 }).toBe('1옥 도 · C3');
  await page.clock.fastForward(13_400);
  const rest = page.locator('[data-practice-lane] [data-rest-countdown]');
  await expect(rest).toBeVisible();
  await expect(rest.locator('[data-rest-label]')).toHaveText(/^2\/2회 · 다음 시작까지 [1-3]$/);
  await expect(rest.locator('[data-rest-first-note]')).toHaveText('1옥 도 · C3');
  problems.push(...(await problemsAtEveryViewport(page, 'warm-up rest')));

  await openSheet(page, 'open-practice-settings', 'practice-settings');
  problems.push(...(await problemsAtEveryViewport(page, 'warm-up S4a open')));
  expect(problems).toEqual([]);
});

test('fits a running recording and keeps it running while S4a is open', async ({ page, context }, testInfo) => {
  const configuredBaseURL = testInfo.project.use.baseURL;
  if (typeof configuredBaseURL !== 'string') {
    throw new Error('The recording layout test requires a configured Playwright baseURL.');
  }
  await context.grantPermissions(['microphone'], { origin: new URL(configuredBaseURL).origin });
  await createWarmupPractice(page);
  await waitForMicrophone(page);
  const record = page.locator('[data-action="toggle-recording"]');
  await record.click();
  await page.locator('[data-action="confirm-start-recording"]').click();
  await expect(record).toHaveAttribute('data-recording-active', 'true', { timeout: 10_000 });
  await expect(record).toHaveAttribute('aria-label', '녹음 저장');
  const problems = await problemsAtEveryViewport(page, 'recording');

  await openSheet(page, 'open-practice-settings', 'practice-settings');
  await expect(page.locator('[data-action="set-recording-mode"]').first()).toBeDisabled();
  problems.push(...(await problemsAtEveryViewport(page, 'recording with S4a open')));
  await closeSheet(page);
  await expect(record).toHaveAttribute('data-recording-active', 'true');
  expect(problems).toEqual([]);
});

/** Text in the transport and the open sheet that is clipped, cut with an ellipsis or pushes past its box. */
function copyFitProblems(page) {
  return page.evaluate(() => {
    const problems = [];
    const clipped = (element) => element.scrollWidth > element.clientWidth + 0.5;
    if (document.scrollingElement.scrollWidth > innerWidth) {
      problems.push(`the page is ${document.scrollingElement.scrollWidth} px wide`);
    }
    for (const button of document.querySelectorAll('[data-practice-transport] button')) {
      const frame = button.getBoundingClientRect();
      for (const text of button.querySelectorAll('.transport-label, .transport-range, .practice-stage')) {
        const box = text.getBoundingClientRect();
        if (clipped(text) || box.left < frame.left - 0.5 || box.right > frame.right + 0.5) {
          problems.push(`transport "${text.textContent}" [${box.left.toFixed(1)}, ${box.right.toFixed(1)}] does not fit its button [${frame.left.toFixed(1)}, ${frame.right.toFixed(1)}]`);
        }
      }
    }
    const body = document.querySelector('[data-sheet-layer]:not([hidden]) .sheet-body');
    if (body) {
      if (clipped(body)) {
        problems.push(`the sheet body scrolls sideways: ${body.scrollWidth} px in ${body.clientWidth} px`);
      }
      const frame = body.getBoundingClientRect();
      for (const element of body.querySelectorAll('button, select, input, output, .sheet-row-title, .sheet-hint, label')) {
        const box = element.getBoundingClientRect();
        if (box.width > 0 && (box.left < frame.left - 0.5 || box.right > frame.right + 0.5)) {
          problems.push(`sheet ${element.tagName.toLowerCase()} "${(element.textContent ?? '').trim().slice(0, 30)}" [${box.left.toFixed(1)}, ${box.right.toFixed(1)}] leaves the sheet [${frame.left.toFixed(1)}, ${frame.right.toFixed(1)}]`);
        }
        if ((element.tagName === 'OUTPUT' || element.tagName === 'BUTTON') && clipped(element)) {
          problems.push(`sheet ${element.tagName.toLowerCase()} "${(element.textContent ?? '').trim().slice(0, 30)}" is clipped`);
        }
      }
    }
    return problems;
  });
}

test('fits the longest copy of every locale in the transport and S4a at 320 px, without mixing note notations', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 320, height: 568 });
  await createSongPractice(page, { analyse: false });
  const problems = [];
  for (const locale of LOCALES) {
    if (locale !== 'ko') {
      await page.locator('[data-action="open-library"]').click();
      await page.locator('[data-action="open-settings"]').click();
      await page.locator(`[data-language-option="${locale}"]`).click();
      await expect(page.locator('html')).toHaveAttribute('lang', locale);
      await page.locator('[data-action="open-library"]').click();
      await page.locator('[data-action="open-template"]').first().click();
    }
    await waitForMicrophone(page);
    await page.setViewportSize({ width: 320, height: 568 });
    await settle(page);
    problems.push(...(await copyFitProblems(page)).map((problem) => `${locale} transport: ${problem}`));
    // Korean screens name notes "2옥 미 · E4" (the default), every other locale "E4" only (redesign §5-2).
    const axis = await page.locator('[data-pitch-axis] [data-pitch-octave-label]').allTextContents();
    const pattern = locale === 'ko' ? /^−?\d+옥 [도레미파솔라시]♯? · [A-G]♯?-?\d$/ : /^[A-G]♯?-?\d$/;
    for (const name of axis) {
      if (!pattern.test(name)) {
        problems.push(`${locale} axis name "${name}" is not in the screen's notation`);
      }
    }
    // The song name is the user's own text and keeps the language it was typed in.
    const appCopy = await page.locator('[data-practice-screen]').evaluate((screen) => {
      const copy = screen.cloneNode(true);
      copy.querySelectorAll('[data-user-copy]').forEach((element) => element.remove());
      return copy.textContent ?? '';
    });
    if (locale !== 'ko' && /[ㄱ-ㅎㅏ-ㅣ가-힣]/.test(appCopy)) {
      problems.push(`${locale}: the practice screen shows Korean text: ${appCopy.match(/[^\s]*[ㄱ-ㅎㅏ-ㅣ가-힣][^\s]*/)?.[0]}`);
    }
    await openSheet(page, 'open-practice-settings', 'practice-settings');
    problems.push(...(await copyFitProblems(page)).map((problem) => `${locale} S4a: ${problem}`));
    const options = await page.locator('select[name="pitch-viewport-highest"] option:not([value=""])').allTextContents();
    for (const name of options) {
      if (!pattern.test(name)) {
        problems.push(`${locale} graph range option "${name}" is not in the screen's notation`);
      }
    }
    await closeSheet(page);
    await openSheet(page, 'open-range-sheet', 'range');
    problems.push(...(await copyFitProblems(page)).map((problem) => `${locale} range sheet: ${problem}`));
    await closeSheet(page);
  }
  expect(problems).toEqual([]);
});
