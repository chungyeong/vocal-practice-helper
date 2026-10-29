import { test, expect } from '@playwright/test';
import { Buffer } from 'node:buffer';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => ['ko-KR'] });
  });
});

function createSilentWav(durationSec = 1) {
  const sampleRate = 8_000;
  const samples = sampleRate * durationSec;
  const dataSize = samples * 4;
  const wav = Buffer.alloc(44 + dataSize);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + dataSize, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(3, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 4, 28);
  wav.writeUInt16LE(4, 32);
  wav.writeUInt16LE(32, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(dataSize, 40);
  return wav;
}

function createToneWav(durationSec = 1, frequencyHz = 220) {
  const sampleRate = 8_000;
  const wav = createSilentWav(durationSec);
  const samples = sampleRate * durationSec;
  for (let index = 0; index < samples; index += 1) {
    wav.writeFloatLE(0.35 * Math.sin((2 * Math.PI * frequencyHz * index) / sampleRate), 44 + index * 4);
  }
  return wav;
}

test('keeps the local practice shell within a 320px viewport in light and dark themes', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/');

  await expect(page.locator('.app-shell')).toBeVisible();
  await expect(page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).resolves.toBe(true);

  await page.getByRole('button', { name: '설정' }).click();
  await page.getByRole('button', { name: '라이트' }).click();
  await expect(page.locator('.app-shell')).toHaveAttribute('data-theme', 'light');
  await expect(page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).resolves.toBe(true);
});

test('keeps the piano-scale controls operable without horizontal overflow at 320px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/');
  await page.getByRole('button', { name: '스케일 만들기' }).click();

  await expect(page.locator('select[name="warmup-start"]')).toBeVisible();
  await expect(page.locator('select[name="warmup-highest"]')).toBeVisible();
  await expect(page.locator('select[name="warmup-interval"]')).toHaveValue('2');
  await expect(page.locator('select[name="warmup-direction"]')).toHaveValue('up-down');
  await expect(page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).resolves.toBe(true);
});

test('preserves the new-song draft while local source inspection rerenders the editor', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '새 연습 만들기' }).click();
  await page.locator('input[name="template-name"]').fill('내가 정한 후렴');
  await page.getByRole('button', { name: '키 한 반음 낮춤' }).click();
  await page.locator('select[name="loops"]').selectOption('5');
  await page.locator('select[name="rest"]').selectOption('1.5');

  await page.locator('input[type="file"]').setInputFiles('public/audio/piano/kawai-c4.mp3');
  await expect(page.locator('[data-source-preview]')).toBeVisible();

  await expect(page.locator('input[name="template-name"]')).toHaveValue('내가 정한 후렴');
  await expect(page.locator('input[name="semitone"]')).toHaveValue('-1');
  await expect(page.locator('select[name="loops"]')).toHaveValue('5');
  await expect(page.locator('select[name="rest"]')).toHaveValue('1.5');
});

test('shows only the microphone gate until the automatic monitor is ready', async ({ page }) => {
  await page.addInitScript(() => {
    const originalGetUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      configurable: true,
      value: (constraints) => new Promise((resolve, reject) => {
        window.__completeMicrophoneRequest = async () => {
          try {
            resolve(await originalGetUserMedia(constraints));
          } catch (error) {
            reject(error);
          }
        };
      })
    });
  });
  await page.goto('/');
  await page.getByRole('button', { name: '스케일 만들기' }).click();
  await page.getByRole('button', { name: '저장하고 스케일 시작' }).click();

  await expect(page.locator('[data-microphone-gate]')).toBeVisible();
  await expect(page.locator('[data-action="toggle-playback"]')).toHaveCount(0);
  await expect(page.locator('[data-action="toggle-recording"]')).toHaveCount(0);

  await page.evaluate(() => window.__completeMicrophoneRequest());

  await expect(page.locator('.pitch-canvas')).toBeVisible();
  await expect(page.locator('[data-live-curve]')).toBeAttached();
  await expect(page.locator('[data-action="toggle-playback"]')).toBeVisible();
  await expect(page.locator('[data-action="start-pitch-monitor"]')).toHaveCount(0);
});

test('starts the next pitch pipeline preview without blocking the practice UI', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error));

  await page.goto('/?pitchPipeline=next');
  await page.getByRole('button', { name: '스케일 만들기' }).click();
  await page.getByRole('button', { name: '저장하고 스케일 시작' }).click();

  await expect(page.locator('html')).toHaveAttribute('data-pitch-pipeline', 'next');
  await expect(page.locator('.pitch-canvas')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('[data-live-status]')).toBeVisible();
  await expect(pageErrors).toEqual([]);
});

test('reloads and starts the next pitch pipeline with worker assets offline', async ({ page, context }) => {
  const failedRequests = [];
  page.on('requestfailed', (request) => failedRequests.push(request.url()));

  await page.goto('/?pitchPipeline=next');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(
    () => page.evaluate(() => Boolean(navigator.serviceWorker.controller)),
    { timeout: 15_000 }
  ).toBe(true);

  // Warm hashed application assets under service-worker control before going offline.
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-pitch-pipeline', 'next');
  await context.setOffline(true);
  await page.reload();

  await page.getByRole('button', { name: '스케일 만들기' }).click();
  await page.getByRole('button', { name: '저장하고 스케일 시작' }).click();

  await expect(page.locator('html')).toHaveAttribute('data-pitch-pipeline', 'next');
  await expect(page.locator('.pitch-canvas')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('[data-live-status]')).toBeVisible();
  expect(failedRequests).toEqual([]);
});

test('uses the selected Korean high note as the exact practice chart top', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '스케일 만들기' }).click();
  await page.getByRole('button', { name: '저장하고 스케일 시작' }).click();

  const highest = page.locator('select[name="pitch-viewport-highest"]');
  await highest.selectOption('72');

  await expect(highest.locator('option:checked')).toHaveText('C5 (3옥 도)');
  await expect(page.locator('[data-pitch-viewport-status]')).toHaveText('그래프 상단 C5 (3옥 도)에 고정됩니다.');
  await expect(page.locator('[data-pitch-octave-label="C4"]')).toBeVisible();
  await expect(page.locator('[data-pitch-octave-label="C5"]')).toBeVisible();
  await expect(page.locator('[data-pitch-octave-label="E5"]')).toHaveCount(0);
});

test('advances an English two-pass warm-up header only at the next first-note clock boundary', async ({ page }) => {
  await page.clock.install();
  await page.goto('/');
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
  await page.locator('[data-action="open-settings"]').click();
  await page.locator('[data-language-option="en"]').click();
  await page.locator('[data-action="open-library"]').click();
  await page.locator('[data-action="new-warmup"]').click();
  await page.locator('select[name="warmup-passes"]').selectOption('2');
  await page.locator('select[name="warmup-rest"]').selectOption('2');
  await page.locator('[data-action="start-warmup"]').click();

  await expect(page.locator('.practice-stage')).toHaveText('Practice 1 of 2');
  await page.locator('[data-action="toggle-playback"]').click();
  await expect.poll(async () => {
    await page.clock.fastForward(1);
    return page.locator('[data-target-note]').textContent();
  }, { intervals: [1], timeout: 10_000 }).toBe('C3');
  await page.clock.fastForward(13_249);
  await expect(page.locator('.practice-stage')).toHaveText('Practice 1 of 2');

  await page.clock.fastForward(1);
  await expect(page.locator('.practice-stage')).toHaveText('Practice 2 of 2');
  await expect(page.locator('.practice-stage')).not.toContainText(/[ㄱ-ㅎㅏ-ㅣ가-힣]/);

  await page.locator('select[name="practice-loop-count"]').selectOption('5');
  await expect(page.locator('.practice-stage')).toHaveText('Practice 2 of 2');

  await page.clock.fastForward(11_249);
  await expect(page.locator('.practice-stage')).toHaveText('Practice 2 of 2');
  await page.clock.fastForward(1);
  await expect(page.locator('.practice-stage')).toHaveText('Practice 1 of 5');
});

test('persists repeat and rest changes made after saving a piano scale', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '스케일 만들기' }).click();
  await page.locator('select[name="warmup-start"]').selectOption('C3');
  await page.locator('select[name="warmup-highest"]').selectOption('C5');
  await page.locator('select[name="warmup-interval"]').selectOption('3');
  await page.locator('select[name="warmup-direction"]').selectOption('up');
  await page.getByRole('button', { name: '저장하고 스케일 시작' }).click();

  await page.locator('select[name="practice-loop-count"]').selectOption('5');
  await page.locator('select[name="practice-rest"]').selectOption('4');
  await expect(page.locator('[data-practice-settings]')).toContainText('5회 반복 / 4초 휴식');

  await page.getByRole('button', { name: '연습 끝내기' }).click();
  await page.getByRole('button', { name: /피아노 스케일 · C3–C5/ }).click();
  await expect(page.locator('select[name="practice-loop-count"]')).toHaveValue('5');
  await expect(page.locator('select[name="practice-rest"]')).toHaveValue('4');
  await expect(page.locator('.practice-stage')).toHaveText('5회 중 1회');

  await page.getByRole('button', { name: '기준음 재생' }).click();
  await expect(page.locator('.practice-stage')).toHaveText('5회 중 1회');
});

test('records a generated warm-up with fake microphone and camera devices', async ({ page, context }, testInfo) => {
  const configuredBaseURL = testInfo.project.use.baseURL;
  if (typeof configuredBaseURL !== 'string') {
    throw new Error('The camera acceptance test requires a configured Playwright baseURL.');
  }
  const origin = new URL(configuredBaseURL).origin;
  await context.grantPermissions(['microphone', 'camera'], { origin });
  await page.goto('/');

  await page.getByRole('button', { name: '스케일 만들기' }).click();
  await page.getByRole('button', { name: '저장하고 스케일 시작' }).click();
  await expect(page.locator('[data-reference-curve]')).toHaveCount(0);
  await page.getByRole('button', { name: '기준음 재생' }).click();
  await expect(page.locator('[data-target-note]')).toHaveText('C3');
  const cameraMode = page.getByRole('button', { name: '카메라 포함', exact: true });
  await cameraMode.click();
  await expect(cameraMode).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: '녹음 시작' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '녹음 시작' }).click();

  await expect(page.getByRole('button', { name: '녹음 저장' })).toBeVisible({ timeout: 10_000 });
  await page.waitForTimeout(750);
  await page.getByRole('button', { name: '녹음 저장' }).click();

  await expect(page.locator('video[data-local-media]')).toBeVisible({ timeout: 10_000 });
  // A 750 ms take has under 1 s of targeted singing: the take summary says so instead of numbers.
  const takeSummary = page.locator('[data-take-summary]');
  await expect(takeSummary).toHaveAttribute('data-take-summary', 'not-enough');
  await expect(takeSummary.locator('h2')).toHaveText('테이크 요약');
  await expect(takeSummary.locator('[data-take-summary-not-enough]')).toHaveText('목표음에 맞춰 부른 구간이 충분하지 않아 요약할 수 없습니다.');
  await expect(takeSummary.locator('[data-take-summary-on-target]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '파일로 내보내기' })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '파일로 내보내기' }).click();
  expect((await download).suggestedFilename()).toBe('vocal-practice-recording.webm');

  // The saved recording opens again from Settings into a playable result (truthfulness 6).
  await page.locator('.notebook-header').getByRole('button', { name: '연습 노트', exact: true }).click();
  await page.setViewportSize({ width: 320, height: 720 });
  await page.locator('[data-action="open-settings"]').click();
  const savedRow = page.locator('[data-saved-recordings] [data-saved-recording-id]');
  await expect(savedRow).toHaveCount(1);
  const openButton = savedRow.getByRole('button', { name: '열기', exact: true });
  const deleteButton = savedRow.getByRole('button', { name: '삭제', exact: true });
  for (const rowButton of [openButton, deleteButton]) {
    const box = await rowButton.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  await expect(page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).resolves.toBe(true);

  await openButton.click();
  const reopened = page.locator('video[data-local-media]');
  await expect(page.locator('[data-result-state]')).toHaveAttribute('data-result-state', 'playable', { timeout: 10_000 });
  await expect(reopened).toHaveJSProperty('controls', true);
  expect(await reopened.evaluate((media) => media.readyState)).toBeGreaterThanOrEqual(1);
  await expect(page.locator('[data-take-summary]')).toHaveAttribute('data-take-summary', 'not-enough');

  await page.locator('.notebook-header').getByRole('button', { name: '설정', exact: true }).click();
  await expect(page.locator('.page-label')).toHaveText('설정');
  await expect(savedRow).toHaveCount(1);
});

test('shows the automatic reference legend after explicit local analysis', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '새 연습 만들기' }).click();
  await page.locator('input[type="file"]').setInputFiles('public/audio/piano/kawai-c4.mp3');

  await expect(page.locator('[data-source-preview]')).toBeVisible();
  const analysisButton = page.getByRole('button', { name: '자동 기준선 분석', exact: true });
  const saveButton = page.getByRole('button', { name: '저장하고 연습 시작', exact: true });
  await expect(analysisButton).toBeVisible();
  await expect(analysisButton).toBeEnabled();
  await expect(saveButton).toBeEnabled();
  await expect(page.locator('[data-source-reference-lane]')).toHaveCount(0);
  await expect(page.locator('[data-pitch-legend]')).toHaveCount(0);

  await analysisButton.click();

  await expect(page.getByRole('button', { name: '분석 다시 하기', exact: true })).toBeEnabled({ timeout: 20_000 });
  await expect(page.locator('[data-reference-analysis-status]')).toHaveText('저장하고 연습 시작을 누르면 이 템플릿에 저장됩니다.');
  await expect(page.locator('[data-source-reference-lane]')).toBeVisible();
  await expect(page.locator('[data-source-reference-chart]')).toHaveAttribute('aria-label', '자동 분석 기준선과 옥타브');
  await expect(page.locator('[data-source-reference-curve] path')).toHaveCount(1);
  await expect(saveButton).toBeEnabled();

  await saveButton.click();

  await expect(page.locator('[data-pitch-legend]')).toHaveText('주황 점선은 자동 분석 기준선, 파란 선은 내 목소리입니다.', { timeout: 15_000 });
});

test('analyzes only the trimmed source range and keeps its absolute timeline position', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '새 연습 만들기' }).click();
  await page.locator('input[type="file"]').setInputFiles({
    name: 'six-second-tone.wav',
    mimeType: 'audio/wav',
    buffer: createToneWav(6)
  });
  await expect(page.locator('[data-source-preview]')).toBeVisible();
  await page.locator('input[name="segment-start"]').fill('00:02.0');
  await page.locator('input[name="segment-end"]').fill('00:04.0');

  await page.locator('[data-action="analyze-reference-pitches"]').click();

  await expect(page.getByRole('button', { name: '분석 다시 하기', exact: true })).toBeEnabled({ timeout: 20_000 });
  // Every point the stepped lane path visits, from absolute M/L/H/V commands: H
  // moves x (the held note's end), V keeps the current x. Any other command
  // fails the test instead of being skipped.
  const xCoordinates = await page.locator('[data-source-reference-curve] path').evaluate((path) => {
    const tokens = path.getAttribute('d')?.match(/[A-Za-z]|-?\d+(?:\.\d+)?/g) ?? [];
    const xs = [];
    let command = '';
    let x = Number.NaN;
    for (let index = 0; index < tokens.length;) {
      const token = tokens[index];
      if (/^[A-Za-z]$/.test(token)) {
        if (!['M', 'L', 'H', 'V'].includes(token)) {
          throw new Error(`Unsupported reference lane path command "${token}"`);
        }
        command = token;
        index += 1;
        continue;
      }
      if (command === 'M' || command === 'L') {
        x = Number(token);
        index += 2;
      } else if (command === 'H') {
        x = Number(token);
        index += 1;
      } else {
        index += 1;
      }
      xs.push(x);
    }
    return xs;
  });
  expect(xCoordinates.length).toBeGreaterThan(0);
  expect(xCoordinates.every(Number.isFinite)).toBe(true);
  expect(Math.min(...xCoordinates)).toBeGreaterThanOrEqual(54 + (2 / 6) * 340);
  // The last hold ends exactly at the range end; path coordinates are written
  // with one decimal, so allow half of that rounding step (the source end would
  // be x = 394).
  expect(Math.max(...xCoordinates)).toBeLessThanOrEqual(54 + (4 / 6) * 340 + 0.05);
});

test('paints analysis progress and keeps the page heartbeat responsive for a long local source', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '새 연습 만들기' }).click();
  await page.locator('input[type="file"]').setInputFiles({
    name: 'two-minute-tone.wav',
    mimeType: 'audio/wav',
    buffer: createToneWav(2 * 60)
  });
  await expect(page.locator('[data-source-preview]')).toBeVisible();
  await page.evaluate(() => {
    window.__analysisHeartbeat = 0;
    window.__analysisHeartbeatTimer = window.setInterval(() => {
      window.__analysisHeartbeat += 1;
    }, 10);
  });

  const analysisButton = page.locator('[data-action="analyze-reference-pitches"]');
  await expect(analysisButton).toHaveText('자동 기준선 분석');
  await analysisButton.click();

  await expect(analysisButton).toHaveAttribute('aria-busy', 'true');
  expect(await analysisButton.evaluate((button) => getComputedStyle(button, '::before').animationName)).toBe('reference-analysis-spin');
  const analysisStatus = page.locator('[data-reference-analysis-status]');
  await expect(analysisStatus).toContainText(/분석 중… (?:[1-9]|[1-9]\d)%/);
  const activeBaseline = await page.evaluate(() => {
    const text = document.querySelector('[data-reference-analysis-status]')?.textContent ?? '';
    return {
      heartbeat: window.__analysisHeartbeat,
      progress: Number(/(\d+)%/.exec(text)?.[1] ?? 0)
    };
  });
  await expect.poll(() => page.evaluate((baseline) => {
    const button = document.querySelector('[data-action="analyze-reference-pitches"]');
    const text = document.querySelector('[data-reference-analysis-status]')?.textContent ?? '';
    const progress = Number(/(\d+)%/.exec(text)?.[1] ?? 0);
    return button?.getAttribute('aria-busy') === 'true'
      && window.__analysisHeartbeat >= baseline.heartbeat + 2
      && progress > baseline.progress
      && progress < 100;
  }, activeBaseline), { intervals: [10], timeout: 10_000 }).toBe(true);

  await expect(analysisButton).toBeEnabled({ timeout: 20_000 });
  await expect(analysisButton).not.toHaveAttribute('aria-busy');
  await page.evaluate(() => window.clearInterval(window.__analysisHeartbeatTimer));
});

test('saves an in-place practice title and restores it when the template is reopened', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '새 연습 만들기' }).click();
  await page.locator('input[type="file"]').setInputFiles({
    name: 'title.wav',
    mimeType: 'audio/wav',
    buffer: createSilentWav()
  });
  await expect(page.locator('[data-source-preview]')).toBeVisible();
  await page.getByRole('button', { name: '저장하고 연습 시작' }).click();

  const title = page.locator('input[name="practice-title"]');
  await expect(title).toBeVisible();
  await title.fill('이별 택시 후렴');
  await title.press('Enter');
  await expect(title).toHaveValue('이별 택시 후렴');

  await page.getByRole('button', { name: '연습 끝내기' }).click();
  await page.getByRole('button', { name: /이별 택시 후렴/ }).click();
  await expect(page.locator('input[name="practice-title"]')).toHaveValue('이별 택시 후렴');
});

test('starts tempo-preserving shifted playback for a real bundled MP3 source', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '새 연습 만들기' }).click();
  await page.locator('input[type="file"]').setInputFiles('public/audio/piano/kawai-c4.mp3');
  await expect(page.locator('[data-source-preview]')).toBeVisible();
  await page.getByRole('button', { name: '키 한 반음 낮춤' }).click();
  await page.getByRole('button', { name: '저장하고 연습 시작' }).click();

  const transport = page.locator('[data-action="toggle-playback"]');
  await expect(transport).toHaveText('재생');
  await transport.click();
  await expect(transport).toHaveText('일시정지');
});

test('starts pitch-preserving slowed playback at 75% for a real bundled MP3 source', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '새 연습 만들기' }).click();
  await page.locator('input[type="file"]').setInputFiles('public/audio/piano/kawai-c4.mp3');
  await expect(page.locator('[data-source-preview]')).toBeVisible();

  const slower = page.locator('[data-action="editor-tempo-down"]');
  for (let step = 0; step < 5; step += 1) {
    await slower.click();
  }
  await expect(page.locator('[data-editor-tempo]')).toHaveText('75%');
  await page.getByRole('button', { name: '저장하고 연습 시작' }).click();

  await expect(page.locator('[data-practice-tempo]')).toHaveText('75%');
  const transport = page.locator('[data-action="toggle-playback"]');
  await expect(transport).toHaveText('재생');
  await transport.click();
  await expect(transport).toHaveText('일시정지');
  await expect(page.locator('[data-practice-tempo]')).toHaveText('75%');
});

test('switches and persists every supported interface locale without changing local practice data', async ({ page }) => {
  const locales = [
    ['ko', '설정'],
    ['en', 'Settings'],
    ['ja', '設定'],
    ['zh-CN', '设置'],
    ['zh-TW', '設定'],
    ['es', 'Configuración']
  ];
  await page.goto('/');
  await page.locator('[data-action="open-settings"]').click();

  for (const [locale, settingsLabel] of locales) {
    await page.locator(`[data-language-option="${locale}"]`).click();
    await expect(page.locator('html')).toHaveAttribute('lang', locale);
    await expect(page.locator('.page-label')).toHaveText(settingsLabel);
  }

  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'es');
  await page.locator('[data-action="open-settings"]').click();
  await expect(page.locator('.page-label')).toHaveText('Configuración');
});

// A clicked button stays hovered and its hover translateY transition skews getBoundingClientRect, so measure
// the layout only after the pointer has left the range controls and their transitions have finished.
async function settlePracticeRangeControls(page) {
  await page.mouse.move(0, 0);
  await page.waitForFunction(() => document.querySelector('[data-practice-range]').getAnimations({ subtree: true }).length === 0);
}

async function expectPracticeRangeControlsFit(page, { pageFits }) {
  await settlePracticeRangeControls(page);
  const buttons = page.locator('.practice-range-button');
  await expect(buttons).toHaveCount(4);
  for (let index = 0; index < 4; index += 1) {
    const box = await buttons.nth(index).boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  await expect(page.locator('[data-practice-range]').evaluate((group) => group.scrollWidth <= group.clientWidth)).resolves.toBe(true);
  if (pageFits) {
    await expect(page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).resolves.toBe(true);
  }
}

test('fine-tunes the practice range by 0.1 s with 44 px controls at 320 px in Korean and Spanish and keeps it after reopening', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/');
  await page.getByRole('button', { name: '새 연습 만들기' }).click();
  await page.locator('input[type="file"]').setInputFiles('public/audio/piano/kawai-c4.mp3');
  await expect(page.locator('[data-source-preview]')).toBeVisible();
  await page.getByRole('button', { name: '저장하고 연습 시작' }).click();

  const start = page.locator('[data-practice-range-start]');
  const end = page.locator('[data-practice-range-end]');
  await expect(start).toHaveText('00:00.0');
  await expect(page.locator('[data-action="range-start-earlier"]')).toBeDisabled();
  await expect(page.locator('[data-action="range-end-later"]')).toBeDisabled();
  await expectPracticeRangeControlsFit(page, { pageFits: true });
  const wholeEnd = (await end.textContent()) ?? '';
  const endEarlier = page.getByRole('button', { name: '구간 끝을 0.1초 앞으로' });
  await endEarlier.focus();
  await page.keyboard.press('Enter');
  await expect(end).not.toHaveText(wholeEnd);
  const movedEnd = (await end.textContent()) ?? '';

  await page.locator('[data-action="open-library"]').click();
  await expect(page.locator('.template-row').first()).toContainText(`00:00.0부터 ${movedEnd}`);
  await page.locator('[data-action="open-template"]').first().click();
  await expect(end).toHaveText(movedEnd);

  await page.locator('[data-action="open-library"]').click();
  await page.locator('[data-action="open-settings"]').click();
  await page.locator('[data-language-option="es"]').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'es');
  await page.locator('[data-action="open-library"]').click();
  await page.locator('[data-action="open-template"]').first().click();
  await expect(end).toHaveText(movedEnd);
  await expect(page.locator('[data-practice-range] legend')).toHaveText('Tramo de práctica');
  // Spanish Practice already overflows 320 px in its pitch heading ("Sin detectar"), outside the range controls.
  await expectPracticeRangeControlsFit(page, { pageFits: false });
});

async function createBundledSongPractice(page) {
  await page.goto('/');
  await page.getByRole('button', { name: '새 연습 만들기' }).click();
  await page.locator('input[type="file"]').setInputFiles('public/audio/piano/kawai-c4.mp3');
  await expect(page.locator('[data-source-preview]')).toBeVisible();
  await page.getByRole('button', { name: '저장하고 연습 시작' }).click();
  await expect(page.locator('[data-practice-range-start]')).toHaveText('00:00.0');
}

// Every range button and time output stays inside the range group and clear of every other one.
async function practiceRangeGeometryProblems(page) {
  await settlePracticeRangeControls(page);
  return page.evaluate(() => {
    const group = document.querySelector('[data-practice-range]').getBoundingClientRect();
    const controls = [...document.querySelectorAll('[data-practice-range] .practice-range-button, [data-practice-range] output')];
    const boxes = controls.map((control) => ({ name: control.dataset.action ?? control.getAttributeNames().find((name) => name.startsWith('data-')), box: control.getBoundingClientRect() }));
    const problems = [];
    for (const { name, box } of boxes) {
      if (name.startsWith('range-') && box.height < 44) {
        problems.push(`${name} is ${box.height.toFixed(1)} px high`);
      }
      if (box.left < group.left - 0.5 || box.right > group.right + 0.5) {
        problems.push(`${name} [${box.left.toFixed(1)}, ${box.right.toFixed(1)}] spills from the group [${group.left.toFixed(1)}, ${group.right.toFixed(1)}]`);
      }
    }
    boxes.forEach((first, index) => {
      for (const second of boxes.slice(index + 1)) {
        const overlapX = Math.min(first.box.right, second.box.right) - Math.max(first.box.left, second.box.left);
        const overlapY = Math.min(first.box.bottom, second.box.bottom) - Math.max(first.box.top, second.box.top);
        if (overlapX > 0.5 && overlapY > 0.5) {
          problems.push(`${first.name} overlaps ${second.name} by ${overlapX.toFixed(1)} px`);
        }
      }
    });
    return problems;
  });
}

test('keeps the practice range controls 44 px high and clear of each other from 320 px to desktop in Korean, Japanese and Spanish', async ({ page }) => {
  await page.setViewportSize({ width: 414, height: 900 });
  await createBundledSongPractice(page);
  // Both buttons of each pair are shown enabled, at their widest copy.
  await page.locator('[data-action="range-start-later"]').click();
  const problems = [];
  for (const locale of ['ko', 'ja', 'es']) {
    if (locale !== 'ko') {
      await page.locator('[data-action="open-library"]').click();
      await page.locator('[data-action="open-settings"]').click();
      await page.locator(`[data-language-option="${locale}"]`).click();
      await expect(page.locator('html')).toHaveAttribute('lang', locale);
      await page.locator('[data-action="open-library"]').click();
      await page.locator('[data-action="open-template"]').first().click();
      await expect(page.locator('[data-practice-range-start]')).toHaveText('00:00.1');
    }
    for (const width of [320, 375, 414, 430, 456, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      for (const problem of await practiceRangeGeometryProblems(page)) {
        problems.push(`${locale} ${width} px: ${problem}`);
      }
    }
  }
  expect(problems).toEqual([]);
});

test('moves keyboard focus to the other range button when the focused one reaches its limit', async ({ page }) => {
  await createBundledSongPractice(page);
  const earlier = page.locator('[data-action="range-start-earlier"]');
  const later = page.locator('[data-action="range-start-later"]');
  await later.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-practice-range-start]')).toHaveText('00:00.1');
  await expect(later).toBeFocused();

  await earlier.focus();
  await page.keyboard.press('Enter');

  await expect(page.locator('[data-practice-range-start]')).toHaveText('00:00.0');
  await expect(earlier).toBeDisabled();
  await expect(later).toBeFocused();
});

// Hover transitions skew getBoundingClientRect, so measure only after the pointer left and the steppers stopped animating.
async function editorStepperGeometryProblems(page) {
  await page.mouse.move(0, 0);
  await page.waitForFunction(() => [...document.querySelectorAll('.key-stepper-controls')].every((stepper) => stepper.getAnimations({ subtree: true }).length === 0));
  return page.evaluate(() => {
    const problems = [];
    if (document.documentElement.scrollWidth > document.documentElement.clientWidth) {
      problems.push(`document is ${document.documentElement.scrollWidth} px wide in a ${document.documentElement.clientWidth} px viewport`);
    }
    const steppers = [...document.querySelectorAll('.key-stepper-controls')];
    if (steppers.length !== 2) {
      problems.push(`found ${steppers.length} steppers instead of 2`);
    }
    for (const stepper of steppers) {
      const frame = stepper.getBoundingClientRect();
      const label = stepper.getAttribute('aria-label');
      const controls = [...stepper.querySelectorAll('button, output')];
      for (const control of controls) {
        const box = control.getBoundingClientRect();
        const name = control.dataset.action ?? 'output';
        if (box.left < -0.5 || box.right > window.innerWidth + 0.5) {
          problems.push(`${label} ${name} [${box.left.toFixed(1)}, ${box.right.toFixed(1)}] leaves the ${window.innerWidth} px viewport`);
        }
        if (control.tagName === 'OUTPUT') {
          const range = document.createRange();
          range.selectNodeContents(control);
          const text = range.getBoundingClientRect();
          if (text.left < box.left - 0.5 || text.right > box.right + 0.5) {
            problems.push(`${label} value text [${text.left.toFixed(1)}, ${text.right.toFixed(1)}] overflows its output [${box.left.toFixed(1)}, ${box.right.toFixed(1)}]`);
          }
        }
        if (box.left < frame.left - 0.5 || box.right > frame.right + 0.5) {
          problems.push(`${label} ${name} [${box.left.toFixed(1)}, ${box.right.toFixed(1)}] spills from its stepper [${frame.left.toFixed(1)}, ${frame.right.toFixed(1)}]`);
        }
      }
      controls.forEach((first, index) => {
        for (const second of controls.slice(index + 1)) {
          const a = first.getBoundingClientRect();
          const b = second.getBoundingClientRect();
          const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (overlapX > 0.5 && overlapY > 0.5) {
            problems.push(`${label} ${first.dataset.action ?? 'output'} overlaps ${second.dataset.action ?? 'output'} by ${overlapX.toFixed(1)} px`);
          }
        }
      });
      const row = controls.filter((control) => !control.classList.contains('key-reset'));
      const tops = row.map((control) => control.getBoundingClientRect().top);
      if (Math.max(...tops) - Math.min(...tops) > 1) {
        problems.push(`${label} decrement, value and increment are not on one row (tops ${tops.map((top) => top.toFixed(1)).join(', ')})`);
      }
    }
    return problems;
  });
}

test('keeps the editor key and tempo steppers inside their box from 320 px to desktop in all six locales and the saved-song edit view', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  await page.getByRole('button', { name: '새 연습 만들기' }).click();
  await page.locator('input[type="file"]').setInputFiles('public/audio/piano/kawai-c4.mp3');
  await expect(page.locator('[data-source-preview]')).toBeVisible();
  await page.getByRole('button', { name: '저장하고 연습 시작' }).click();
  await expect(page.locator('[data-practice-range-start]')).toHaveText('00:00.0');

  const problems = [];
  const clickTimes = async (action, times) => {
    for (let clicks = 0; clicks < times; clicks += 1) {
      await page.locator(`[data-action="${action}"]`).click();
    }
  };
  const measureAllWidths = async (locale, view) => {
    await page.setViewportSize({ width: 414, height: 900 });
    const states = [
      ['default', async () => {}],
      ['key +12', () => clickTimes('editor-shift-up', 12)],
      ['key -12', () => clickTimes('editor-shift-down', 24)],
      ['tempo minimum', () => clickTimes('editor-tempo-down', 10)]
    ];
    for (const [state, apply] of states) {
      await apply();
      await measureWidthsInState(locale, `${view} ${state}`);
    }
  };
  const measureWidthsInState = async (locale, view) => {
    for (const width of [320, 360, 390, 400, 401, 412, 430, 480, 520, 600, 768, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      for (const problem of await editorStepperGeometryProblems(page)) {
        problems.push(`${locale} ${view} ${width} px: ${problem}`);
      }
    }
  };
  for (const locale of ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es']) {
    await page.setViewportSize({ width: 414, height: 900 });
    await page.goto('/');
    await page.locator('[data-action="open-settings"]').click();
    await page.locator(`[data-language-option="${locale}"]`).click();
    await expect(page.locator('html')).toHaveAttribute('lang', locale);
    await page.locator('[data-action="open-library"]').click();

    await page.locator('[data-action="new-template"]').click();
    await page.locator('input[type="file"]').setInputFiles('public/audio/piano/kawai-c4.mp3');
    await expect(page.locator('[data-source-preview]')).toBeVisible();
    await measureAllWidths(locale, 'new');

    await page.setViewportSize({ width: 414, height: 900 });
    await page.goto('/');
    await page.locator('[data-action="edit-template"]').first().click();
    await expect(page.locator('.key-stepper-controls')).toHaveCount(2);
    await measureAllWidths(locale, 'edit');
  }
  expect(problems).toEqual([]);
});

// ---------------------------------------------------------------------------
// Playback lifecycle 13: Practice playback pauses when the document is hidden.
// ---------------------------------------------------------------------------

const BACKGROUNDED_KO = '앱이 백그라운드로 전환되어 재생을 일시정지했습니다.';

async function emulateVisibility(page, state) {
  await page.evaluate((nextState) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => nextState });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);
}

test('pauses a playing song when the page is hidden and keeps it paused when it is visible again', async ({ page }) => {
  await createBundledSongPractice(page);
  const transport = page.locator('[data-action="toggle-playback"]');
  await transport.click();
  await expect(transport).toHaveAttribute('data-playback-state', 'playing');

  await emulateVisibility(page, 'hidden');
  await expect(transport).toHaveAttribute('data-playback-state', 'paused');
  await expect(transport).toHaveText('이어 재생');
  await expect(page.locator('.practice-message')).toHaveText(BACKGROUNDED_KO);

  await emulateVisibility(page, 'visible');
  await page.waitForTimeout(1_200);
  await expect(transport).toHaveAttribute('data-playback-state', 'paused');
  await expect(page.locator('.practice-message')).toHaveText(BACKGROUNDED_KO);

  await transport.click();
  await expect(transport).toHaveAttribute('data-playback-state', 'playing');
});

test('stops a playing warm-up when the page is hidden and plays no further target notes when it is visible again', async ({ page }) => {
  await page.goto('/');
  await page.locator('[data-action="new-warmup"]').click();
  await page.locator('[data-action="start-warmup"]').click();
  const transport = page.locator('[data-action="toggle-playback"]');
  const targetNote = page.locator('[data-target-note]');
  await expect(targetNote).toHaveText('대기');
  await transport.click();
  await expect(targetNote).not.toHaveText('대기');

  await emulateVisibility(page, 'hidden');
  await expect(targetNote).toHaveText('대기');
  await expect(transport).toHaveText('기준음 재생');
  await expect(transport).toBeEnabled();
  await expect(page.locator('.practice-message')).toHaveText(BACKGROUNDED_KO);

  await emulateVisibility(page, 'visible');
  // Sampled without retrying: a warm-up that kept running would show a target note within this window.
  const shownTargets = [];
  for (let sample = 0; sample < 16; sample += 1) {
    shownTargets.push(await targetNote.textContent());
    await page.waitForTimeout(250);
  }
  expect(shownTargets.filter((text) => text !== '대기')).toEqual([]);
  await expect(page.locator('.practice-message')).toHaveText(BACKGROUNDED_KO);
});
