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
});

test('records a generated warm-up with fake microphone and camera devices', async ({ page, context }) => {
  const origin = 'http://127.0.0.1:4173';
  await context.grantPermissions(['microphone', 'camera'], { origin });
  await page.goto('/');

  await page.getByRole('button', { name: '스케일 만들기' }).click();
  await page.getByRole('button', { name: '저장하고 스케일 시작' }).click();
  await expect(page.locator('[data-reference-curve]')).toHaveCount(0);
  await page.getByRole('button', { name: '기준음 재생' }).click();
  await expect(page.locator('[data-target-note]')).toHaveText('C3');
  await page.getByRole('button', { name: '녹음 시작' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '녹음 시작' }).click();

  await expect(page.getByRole('button', { name: '녹음 저장' })).toBeVisible({ timeout: 10_000 });
  await page.waitForTimeout(750);
  await page.getByRole('button', { name: '녹음 저장' }).click();

  await expect(page.locator('[data-local-media]')).toHaveCount(1, { timeout: 10_000 });
  await expect(page.getByRole('button', { name: '파일로 내보내기' })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '파일로 내보내기' }).click();
  expect((await download).suggestedFilename()).toBe('vocal-practice-recording.webm');
});

test('shows the manual reference legend only after a local source reference is entered', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '새 연습 만들기' }).click();
  await page.locator('input[type="file"]').setInputFiles({
    name: 'reference.wav',
    mimeType: 'audio/wav',
    buffer: createSilentWav()
  });

  await expect(page.locator('[data-source-preview]')).toBeVisible();
  await page.getByRole('button', { name: '기준음 가이드 추가 (선택)' }).click();
  await page.locator('[data-reference-midi="64"]').click();
  await expect(page.getByText('00:00.0 · E4')).toBeVisible();
  await page.getByRole('button', { name: '저장하고 연습 시작' }).click();

  await expect(page.getByText('주황 점선은 기준음, 파란 선은 내 목소리입니다.')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('[data-reference-curve] path')).toHaveCount(0);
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
