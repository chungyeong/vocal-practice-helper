import { test, expect } from '@playwright/test';
import { entrancesEnded } from './entrances.mjs';
import { stepHighestNoteTo, stepUntil } from './sheet-steppers.mjs';
import { openSavedWarmup, SAVED_WARMUP } from './saved-warmup.mjs';
import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';

/**
 * Redesign §4 R1-5: a fresh profile opens on onboarding, and these tests start on Home, so the first load finds
 * onboarding finished (and any other settings given). The store is created as the app creates it, the settings
 * record put in the same upgrade, before the app opens it; a later load finds the store and changes nothing. A test
 * may add settings to its beforeEach's: both scripts run before the upgrade does.
 */
function seedSettings(page, settings = {}, templates = []) {
  return page.addInitScript(([extra, extraTemplates]) => {
    // A browser back past the app lands on about:blank, which has no store.
    if (location.protocol === 'about:') {
      return;
    }
    if (window.__seededSettings) {
      Object.assign(window.__seededSettings, extra);
      window.__seededTemplates.push(...extraTemplates);
      return;
    }
    const record = { id: 'app-settings', onboardingCompleted: true, ...extra };
    window.__seededSettings = record;
    window.__seededTemplates = [...extraTemplates];
    const request = indexedDB.open('vocal-practice-helper', 3);
    request.addEventListener('upgradeneeded', () => {
      const database = request.result;
      for (const [name, keyPath] of [['templates', 'id'], ['blobs', 'key'], ['recordings', 'id'], ['activeRecordings', 'id'], ['appSettings', 'id']]) {
        database.createObjectStore(name, { keyPath });
      }
      request.transaction.objectStore('recordings').createIndex('byTemplateId', 'templateId');
      database.createObjectStore('recordingChunks', { keyPath: 'id' }).createIndex('byRecordingId', 'recordingId');
      request.transaction.objectStore('appSettings').put(record);
      for (const template of window.__seededTemplates) {
        request.transaction.objectStore('templates').put(template);
      }
    });
    request.addEventListener('success', () => request.result.close());
  }, [settings, templates]);
}

test.beforeEach(async ({ page }) => {
  // Every test may open the saved warm-up; no test here lists the warm-ups of My songs.
  await seedSettings(page, {}, [SAVED_WARMUP]);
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

// Redesign §5-1 R1-1: the practice settings (S4a) and the range fine-tune live in bottom sheets.
async function openPracticeSettings(page) {
  await page.locator('[data-action="open-practice-settings"]').click();
  await expect(page.locator('[data-sheet-layer="practice-settings"]')).toBeVisible();
}

async function openRangeSheet(page) {
  await page.locator('[data-action="open-range-sheet"]').click();
  await expect(page.locator('[data-sheet-layer="range"]')).toBeVisible();
}

async function closeSheet(page) {
  await page.locator('[data-sheet-layer]:not([hidden]) .sheet-close').click();
  await expect(page.locator('[data-sheet-layer]:not([hidden])')).toHaveCount(0);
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

// Redesign §4 R1-4: a song is added from the Home file tile and opens in Practice at once; a saved warm-up (the
// built-in kind an earlier version made) opens from its row in My songs.
async function addSong(page, source) {
  await page.locator('[data-song-file-input]').setInputFiles(source);
  await expect(page.locator('[data-practice-screen]')).toBeVisible();
}

async function openSavedWarmupPractice(page) {
  await openSavedWarmup(page);
  await expect(page.locator('[data-practice-screen]')).toBeVisible();
}

/** The reference events stored for each song, read from the app's own store. */
function storedReferences(page) {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('vocal-practice-helper');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const all = request.result.transaction('templates', 'readonly').objectStore('templates').getAll();
      all.onerror = () => reject(all.error);
      all.onsuccess = () => {
        request.result.close();
        resolve(all.result.filter((template) => template.type === 'song').map((template) => template.referencePitches ?? []));
      };
    };
  }));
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

test('shows the microphone gate in the lane with play and record disabled until the automatic monitor is ready', async ({ page }) => {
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
  await openSavedWarmupPractice(page);

  await expect(page.locator('[data-practice-lane] [data-microphone-gate]')).toBeVisible();
  await expect(page.locator('[data-practice-transport]')).toBeVisible();
  await expect(page.locator('[data-action="toggle-playback"]')).toBeDisabled();
  await expect(page.locator('[data-action="toggle-recording"]')).toBeDisabled();
  await expect(page.locator('[data-action="open-practice-settings"]')).toBeEnabled();

  // The pitch worklet is prepared before the microphone is requested (Redesign 2026-11 §9.4).
  await page.waitForFunction(() => typeof window.__completeMicrophoneRequest === 'function');
  await page.evaluate(() => window.__completeMicrophoneRequest());

  await expect(page.locator('[data-microphone-gate]')).toHaveCount(0);
  await expect(page.locator('[data-live-curve]')).toBeAttached();
  await expect(page.locator('[data-action="toggle-playback"]')).toBeEnabled();
  await expect(page.locator('[data-action="toggle-recording"]')).toBeEnabled();
  await expect(page.locator('[data-action="start-pitch-monitor"]')).toHaveCount(0);
});

/** Every microphone request returns a steady 220 Hz (A3) tone; window.__microphoneRequests counts the requests. */
async function useA3Microphone(page) {
  await page.addInitScript(() => {
    window.__microphoneRequests = 0;
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      configurable: true,
      value: async () => {
        window.__microphoneRequests += 1;
        const context = new AudioContext();
        const oscillator = context.createOscillator();
        oscillator.frequency.value = 220;
        const destination = context.createMediaStreamDestination();
        oscillator.connect(destination);
        oscillator.start();
        await context.resume();
        return destination.stream;
      }
    });
  });
}

async function startWarmupPractice(page) {
  await openSavedWarmupPractice(page);
}

/** Practice follows the A3 tone through the pipeline the page marks as running, after one microphone request. */
async function expectLiveA3(page, pipeline) {
  await expect(page.locator('[data-practice-lane]')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('[data-live-note]')).toHaveText('1옥 라 · A3', { timeout: 15_000 });
  await expect(page.locator('html')).toHaveAttribute('data-pitch-pipeline', pipeline);
  await expect(page.locator('[data-microphone-gate]')).toHaveCount(0);
  await expect(page.evaluate(() => window.__microphoneRequests)).resolves.toBe(1);
}

test('starts the worklet pitch pipeline by default and follows a 220 Hz tone', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error));
  await useA3Microphone(page);

  await page.goto('/');
  await expect(page.locator('html')).not.toHaveAttribute('data-pitch-pipeline', /.*/);
  await startWarmupPractice(page);

  await expectLiveA3(page, 'worklet');
  // Redesign §5-3 R1-2: a voiced frame without a target (the warm-up is not playing) leaves the pill empty.
  await expect(page.locator('[data-live-status]')).toHaveText('');
  await expect(page.locator('[data-live-status]')).toBeAttached();
  await expect(page.locator('[data-live-status]')).toBeHidden();
  expect(pageErrors).toEqual([]);
});

test('forces YIN with ?pitchPipeline=yin and follows a 220 Hz tone', async ({ page }) => {
  await useA3Microphone(page);

  await page.goto('/?pitchPipeline=yin');
  await startWarmupPractice(page);

  await expectLiveA3(page, 'yin');
});

test('keeps the worklet default for a ?pitchPipeline value other than one lowercase yin', async ({ page }) => {
  await useA3Microphone(page);

  await page.goto('/?pitchPipeline=YIN');
  await startWarmupPractice(page);

  await expectLiveA3(page, 'worklet');
});

test('falls back to YIN and follows a 220 Hz tone in a browser without AudioWorklet', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error));
  await page.addInitScript(() => {
    delete window.AudioWorkletNode;
    delete BaseAudioContext.prototype.audioWorklet;
  });
  await useA3Microphone(page);

  await page.goto('/');
  await expect(page.evaluate(() => typeof AudioWorkletNode === 'undefined' && !('audioWorklet' in AudioContext.prototype))).resolves.toBe(true);
  await startWarmupPractice(page);

  await expectLiveA3(page, 'yin');
  expect(pageErrors).toEqual([]);
});

test.describe('when a pitch worklet asset cannot be loaded', () => {
  // Without a service worker every asset request reaches the page routes below.
  test.use({ serviceWorkers: 'block' });

  for (const asset of ['/pitch-frame-capture.worklet.js', '/assets/pitch-detector.worker.js']) {
    test(`falls back to YIN with one microphone request when ${asset} fails`, async ({ page }) => {
      const aborted = [];
      await page.route(`**${asset}`, (route) => {
        aborted.push(route.request().url());
        return route.abort();
      });
      await useA3Microphone(page);

      await page.goto('/');
      await startWarmupPractice(page);

      await expectLiveA3(page, 'yin');
      expect(aborted).toHaveLength(1);
    });
  }
});

test('reloads and starts the default worklet pitch pipeline with worker assets offline', async ({ page, context }) => {
  const failedRequests = [];
  page.on('requestfailed', (request) => failedRequests.push(request.url()));

  await page.goto('/');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(
    () => page.evaluate(() => Boolean(navigator.serviceWorker.controller)),
    { timeout: 15_000 }
  ).toBe(true);

  // Warm hashed application assets under service-worker control before going offline.
  await page.reload();
  await context.setOffline(true);
  await page.reload();

  await startWarmupPractice(page);

  await expect(page.locator('[data-practice-lane]')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('html')).toHaveAttribute('data-pitch-pipeline', 'worklet');
  // The pill is there; a voiced frame without a target leaves it empty and unseen (redesign §5-3 R1-2).
  await expect(page.locator('[data-live-status]')).toBeAttached();
  expect(failedRequests).toEqual([]);
});

test('uses the selected Korean high note as the exact practice chart top', async ({ page }) => {
  await page.goto('/');
  await openSavedWarmupPractice(page);

  await openPracticeSettings(page);
  await stepHighestNoteTo(page, '3옥 도 · C5');

  await expect(page.locator('[data-pitch-viewport-highest]')).toHaveText('3옥 도 · C5');
  await expect(page.locator('[data-pitch-viewport-status]')).toHaveText('그래프 상단 3옥 도 · C5에 고정됩니다.');
  await closeSheet(page);
  await expect(page.locator('[data-pitch-octave-label="C4"]')).toBeVisible();
  await expect(page.locator('[data-pitch-octave-label="C5"]')).toBeVisible();
  await expect(page.locator('[data-pitch-octave-label="E5"]')).toHaveCount(0);
});

// A saved warm-up of the earlier built-in kind (redesign §4 R1-4): three passes of C3–C4 up and down at 80 BPM with a 2 s rest.
test('advances an English three-pass warm-up header only at the next first-note clock boundary', async ({ page }) => {
  await page.clock.install();
  await page.goto('/');
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
  await page.locator('[data-action="open-settings"]').click();
  await page.locator('[data-language-option="en"]').click();
  await page.locator('[data-action="open-library"]').click();
  await openSavedWarmupPractice(page);

  await expect(page.locator('.practice-stage')).toHaveText('Rep 1/3');
  await page.locator('[data-action="toggle-playback"]').click();
  await expect.poll(async () => {
    await page.clock.fastForward(1);
    return page.locator('[data-target-note]').textContent();
  }, { intervals: [1], timeout: 10_000 }).toBe('C3');
  await page.clock.fastForward(13_249);
  await expect(page.locator('.practice-stage')).toHaveText('Rep 1/3');

  await page.clock.fastForward(1);
  await expect(page.locator('.practice-stage')).toHaveText('Rep 2/3');
  await expect(page.locator('.practice-stage')).not.toContainText(/[ㄱ-ㅎㅏ-ㅣ가-힣]/);

  // Redesign §5-1 R1-1: a warm-up's practice settings have no repeat controls.
  await openPracticeSettings(page);
  await expect(page.locator('[data-action="loop-count-up"]')).toHaveCount(0);
  await closeSheet(page);

  // The second pass and its rest, then the last pass, after which the run starts again.
  await page.clock.fastForward(13_249);
  await expect(page.locator('.practice-stage')).toHaveText('Rep 2/3');
  await page.clock.fastForward(1);
  await expect(page.locator('.practice-stage')).toHaveText('Rep 3/3');
  await page.clock.fastForward(11_249);
  await expect(page.locator('.practice-stage')).toHaveText('Rep 3/3');
  await page.clock.fastForward(1);
  await expect(page.locator('.practice-stage')).toHaveText('Rep 1/3');
});

// The song path of the run total (a warm-up has no repeat change in Practice): a repeat count changed in S4a during
// a run shows from the next run start only, also after Practice re-renders for the recording notice.
test('keeps a song run at its repeat total through a mid-run repeat change and a re-render', async ({ page }) => {
  await page.goto('/');
  await addSong(page, { name: 'tone.wav', mimeType: 'audio/wav', buffer: createToneWav(10) });
  await expect(page.locator('[data-microphone-gate]')).toHaveCount(0, { timeout: 15_000 });
  const stage = page.locator('[data-action="open-range-sheet"] .practice-stage');
  await expect(stage).toHaveText('1/3회');
  await page.locator('[data-action="toggle-playback"]').click();
  await expect(page.locator('[data-action="toggle-playback"]')).toHaveAttribute('data-playback-state', 'playing');

  await openPracticeSettings(page);
  await stepUntil(page, 'loop-count-up', '[data-practice-loop-count]', '5회');
  await expect(page.locator('[data-action="loop-count-up"]')).toBeEnabled();
  await closeSheet(page);
  await expect(stage).toHaveText('1/3회');

  await page.locator('[data-action="toggle-recording"]').click();
  await page.locator('[data-action="cancel-recording-preflight"]').click();
  await expect(page.locator('[data-action="toggle-playback"]')).toHaveAttribute('data-playback-state', 'playing');
  await expect(stage).toHaveText('1/3회');
});

test('keeps the repeats of a saved warm-up and offers no repeat change in its practice', async ({ page }) => {
  await page.goto('/');
  await openSavedWarmupPractice(page);
  await expect(page.locator('[data-practice-title]')).toHaveText(SAVED_WARMUP.name);

  await expect(page.locator('.practice-stage')).toHaveText('1/3회');
  await openPracticeSettings(page);
  await expect(page.locator('[data-action="loop-count-up"], [data-action="rest-up"]')).toHaveCount(0);
  await closeSheet(page);

  await page.getByRole('button', { name: '연습 끝내기' }).click();
  await openSavedWarmupPractice(page);
  await expect(page.locator('.practice-stage')).toHaveText('1/3회');

  await page.getByRole('button', { name: '기준음 재생' }).click();
  await expect(page.locator('.practice-stage')).toHaveText('1/3회');
});

test('records a generated warm-up with fake microphone and camera devices', async ({ page, context }, testInfo) => {
  const configuredBaseURL = testInfo.project.use.baseURL;
  if (typeof configuredBaseURL !== 'string') {
    throw new Error('The camera acceptance test requires a configured Playwright baseURL.');
  }
  const origin = new URL(configuredBaseURL).origin;
  await context.grantPermissions(['microphone', 'camera'], { origin });
  await page.goto('/');

  await openSavedWarmupPractice(page);
  await expect(page.locator('[data-reference-curve]')).toHaveCount(0);
  await page.getByRole('button', { name: '기준음 재생' }).click();
  await expect(page.locator('[data-target-note]')).toHaveText('1옥 도 · C3');
  await openPracticeSettings(page);
  const cameraMode = page.getByRole('button', { name: '카메라 포함', exact: true });
  await cameraMode.click();
  await expect(cameraMode).toHaveAttribute('aria-pressed', 'true');
  await closeSheet(page);
  // The camera is the recording mode: the button and the first-recording question say 녹화.
  await page.getByRole('button', { name: '녹화 시작' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '녹화 시작' }).click();

  await expect(page.getByRole('button', { name: '녹화 저장' })).toBeVisible({ timeout: 10_000 });
  await page.waitForTimeout(750);
  await page.getByRole('button', { name: '녹화 저장' }).click();

  await expect(page.locator('video[data-local-media]')).toBeVisible({ timeout: 10_000 });
  // A 750 ms take has under 1 s of targeted singing: the take summary says so instead of numbers.
  const takeSummary = page.locator('[data-take-summary]');
  await expect(takeSummary).toHaveAttribute('data-take-summary', 'not-enough');
  await expect(takeSummary.locator('h2')).toHaveText('테이크 요약');
  // A warm-up has no reference and the fake device sings nothing the app hears: the reason is the short voice (redesign §6 R3-2).
  await expect(takeSummary.locator('[data-take-summary-not-enough]')).toHaveAttribute('data-take-summary-reason', 'short-voice');
  await expect(takeSummary.locator('[data-take-summary-not-enough]')).toHaveText(/^목소리가 잡힌 시간이 짧았어요\(\d+\.\d초\)/);
  await expect(takeSummary.locator('[data-take-summary-on-target]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '파일로 내보내기' })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '파일로 내보내기' }).click();
  expect((await download).suggestedFilename()).toBe('vocal-practice-recording.webm');

  // The saved recording opens again from Settings into a playable result (truthfulness 6). The result goes back to
  // the tab Practice was opened from (redesign §4 R1-4).
  await page.locator('.notebook-header').getByRole('button', { name: '내 곡', exact: true }).click();
  await page.locator('[data-tab-bar] [data-action="open-home"]').click();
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

// Redesign §4 R1-4 automatic reference: a song opened without a reference is analysed on the device at once, and
// its result shows in the lane with the estimate badge and is stored with the song.
test('shows the estimated-reference badge in the lane after the automatic analysis of a song opened without one', async ({ page }) => {
  await page.goto('/');
  await addSong(page, 'public/audio/piano/kawai-c4.mp3');

  await expect(page.locator('[data-practice-lane] [data-reference-estimate-badge]')).toHaveText('추정 기준', { timeout: 20_000 });
  await expect.poll(async () => (await storedReferences(page))[0]?.length ?? 0).toBeGreaterThan(0);
  expect((await storedReferences(page))[0].every((event) => event.origin === 'analysis')).toBe(true);
});

// Redesign §4 R1-4: the automatic analysis takes the whole song, whatever the range is, and keeps the song's timeline.
test('analyses the whole song automatically and keeps the absolute timeline position of its notes', async ({ page }) => {
  await page.goto('/');
  await addSong(page, { name: 'six-second-tone.wav', mimeType: 'audio/wav', buffer: createToneWav(6) });

  await expect.poll(async () => (await storedReferences(page))[0]?.length ?? 0, { timeout: 20_000 }).toBeGreaterThan(0);
  const voiced = (await storedReferences(page))[0].filter((event) => event.midi !== null).map((event) => event.timeSec);
  expect(Math.min(...voiced)).toBeLessThan(0.5);
  expect(Math.max(...voiced)).toBeGreaterThan(5);
  expect(Math.max(...voiced)).toBeLessThanOrEqual(6);
});

/**
 * Lets the test park the local analysis at the event-loop yield after its batches (a zero-delay timeout called while
 * the status line shows a progress of at least `window.__parkAnalysisAt`), so it is still running when the test
 * looks, whatever the machine's load. `__releaseAnalysis` stops parking and runs the parked yields.
 */
async function parkAnalysisYields(page) {
  await page.addInitScript(() => {
    const timeout = window.setTimeout.bind(window);
    const parked = [];
    const shownProgress = () => /^기준 만드는 중 (\d+)%$/.exec(document.querySelector('.practice-screen > .practice-message')?.textContent ?? '')?.[1];
    window.setTimeout = (handler, delay, ...args) => {
      const progress = shownProgress();
      if (!delay && progress !== undefined && window.__parkAnalysisAt !== undefined && Number(progress) >= window.__parkAnalysisAt) {
        parked.push(() => handler(...args));
        return 0;
      }
      return timeout(handler, delay, ...args);
    };
    window.__releaseAnalysis = () => {
      window.__parkAnalysisAt = undefined;
      parked.splice(0).forEach((run) => run());
    };
  });
}

// Redesign §4 R1-4: the status line says "기준 만드는 중 n%" while the analysis runs, the page stays responsive, and S4a's
// "기준 다시 만들기" is off with the progress until it ends. The analysis is parked at its first yield and released; a
// 10 ms heartbeat notes the progress it sees above the released one, and once it has ticked at two growing progresses
// below 100% it parks the analysis 2 points further on, so the rerun is looked at while the analysis still runs. The
// heartbeat only counts ticks at progresses the analysis reached after the release, never ticks during a park.
test('paints the automatic analysis progress, keeps the page heartbeat responsive and turns the rerun off while it runs, for a long local source', async ({ page }) => {
  await parkAnalysisYields(page);
  await page.addInitScript(() => {
    window.__parkAnalysisAt = 0;
  });
  await page.goto('/');
  await page.evaluate(() => {
    window.__analysisHeartbeatProgresses = [];
    window.__analysisHeartbeatTimer = window.setInterval(() => {
      const shown = /^기준 만드는 중 (\d+)%$/.exec(document.querySelector('.practice-screen > .practice-message')?.textContent ?? '')?.[1];
      if (window.__analysisReleasedAt === undefined || window.__analysisParkedAgainAt !== undefined || shown === undefined) {
        return;
      }
      const progress = Number(shown);
      const seen = window.__analysisHeartbeatProgresses;
      if (progress > window.__analysisReleasedAt && progress < 100 && progress > (seen.at(-1) ?? -1)) {
        seen.push(progress);
      }
      if (seen.length >= 2) {
        window.__analysisParkedAgainAt = progress + 2;
        window.__parkAnalysisAt = progress + 2;
      }
    }, 10);
  });
  await addSong(page, { name: 'two-minute-tone.wav', mimeType: 'audio/wav', buffer: createToneWav(2 * 60) });

  const status = page.locator('.practice-screen > .practice-message');
  await expect(status).toHaveText(/^기준 만드는 중 (?:[1-9]|[1-9]\d)%$/, { timeout: 15_000 });
  await page.evaluate(() => {
    window.__analysisReleasedAt = Number(/(\d+)%/.exec(document.querySelector('.practice-screen > .practice-message')?.textContent ?? '')?.[1] ?? 0);
    window.__releaseAnalysis();
  });
  await expect.poll(() => page.evaluate(() => window.__analysisParkedAgainAt ?? null), { timeout: 10_000 }).not.toBeNull();
  const parkedAgainAt = await page.evaluate(() => window.__analysisParkedAgainAt);
  expect(parkedAgainAt).toBeLessThan(100);
  await expect(status).toHaveText(`기준 만드는 중 ${parkedAgainAt}%`);

  await openPracticeSettings(page);
  const rerun = page.locator('[data-action="rerun-reference-analysis"]');
  await expect(rerun).toHaveText('기준 다시 만들기');
  await expect(rerun).toBeDisabled();
  await expect(page.locator('[data-rerun-progress]')).toHaveText(/^기준 만드는 중 \d+%$/);

  await page.evaluate(() => window.__releaseAnalysis());
  await expect(rerun).toBeEnabled({ timeout: 30_000 });
  await expect(page.locator('[data-rerun-progress]')).toHaveText('');
  await page.evaluate(() => window.clearInterval(window.__analysisHeartbeatTimer));
});

// Redesign §4 R1-4: a song is renamed in My songs (S4a has no name field any more) and Practice shows the new name.
test('renames a song in My songs and shows the new name when the song is opened again', async ({ page }) => {
  await page.goto('/');
  await addSong(page, { name: 'title.wav', mimeType: 'audio/wav', buffer: createSilentWav() });
  await expect(page.locator('[data-practice-title]')).toHaveText('title');
  await openPracticeSettings(page);
  await expect(page.locator('input[name="practice-title"]')).toHaveCount(0);
  await closeSheet(page);

  await page.getByRole('button', { name: '연습 끝내기' }).click();
  await page.locator('[data-tab-bar] [data-action="open-my-songs"]').click();
  await page.locator('[data-action="toggle-song-row"]').click();
  await page.locator('[data-action="rename-song"]').click();
  await page.locator('input[name="song-name"]').fill('이별 택시 후렴');
  await page.locator('input[name="song-name"]').press('Enter');
  await expect(page.locator('[data-song-name]')).toHaveText('이별 택시 후렴');

  await page.locator('[data-action="open-whole-song"]').click();
  await expect(page.locator('[data-practice-title]')).toHaveText('이별 택시 후렴');
  await page.reload();
  await expect(page.locator('[data-resume-name]')).toHaveText('이별 택시 후렴');
});

test('starts tempo-preserving shifted playback for a real bundled MP3 source', async ({ page }) => {
  await page.goto('/');
  await addSong(page, 'public/audio/piano/kawai-c4.mp3');
  await openPracticeSettings(page);
  await page.locator('[data-action="shift-down"]').click();
  await expect(page.locator('[data-practice-key]')).toHaveText('-1 반음');
  await closeSheet(page);

  const transport = page.locator('[data-action="toggle-playback"]');
  await expect(transport).toHaveText('재생');
  await transport.click();
  await expect(transport).toHaveText('일시정지');
});

test('starts pitch-preserving slowed playback at 75% for a real bundled MP3 source', async ({ page }) => {
  await page.goto('/');
  await addSong(page, 'public/audio/piano/kawai-c4.mp3');
  await expect(page.locator('[data-action="toggle-playback"]')).toBeEnabled({ timeout: 15_000 });
  await openPracticeSettings(page);
  const slower = page.locator('[data-action="tempo-down"]');
  for (let step = 0; step < 5; step += 1) {
    await slower.click();
  }
  await expect(page.locator('[data-practice-tempo]')).toHaveText('75%');
  await closeSheet(page);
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
  // Redesign §9-10: the range sheet rises in; its controls are measured where they settle, not at a fractional offset.
  await entrancesEnded(page);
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
  await addSong(page, 'public/audio/piano/kawai-c4.mp3');
  await openRangeSheet(page);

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
  await closeSheet(page);

  await page.locator('[data-action="open-library"]').click();
  // The resume card names the moved range in m:ss.s (redesign §4 R1-4).
  await expect(page.locator('[data-resume-range]')).toHaveText(`0:00.0–${movedEnd.replace(/^0/, '')}`);
  await page.locator('[data-action="open-template"]').first().click();
  await expect(end).toHaveText(movedEnd);

  await page.locator('[data-action="open-library"]').click();
  await page.locator('[data-action="open-settings"]').click();
  await page.locator('[data-language-option="es"]').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'es');
  await page.locator('[data-action="open-library"]').click();
  await page.locator('[data-action="open-template"]').first().click();
  await expect(end).toHaveText(movedEnd);
  await openRangeSheet(page);
  await expect(page.locator('[data-practice-range] legend')).toHaveText('Tramo de práctica');
  await expectPracticeRangeControlsFit(page, { pageFits: true });
});

async function createBundledSongPractice(page) {
  await page.goto('/');
  await addSong(page, 'public/audio/piano/kawai-c4.mp3');
  await expect(page.locator('[data-practice-range-start]')).toHaveText('00:00.0');
}

async function createBundledSongPracticeWithRangeSheet(page) {
  await createBundledSongPractice(page);
  await openRangeSheet(page);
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
  await createBundledSongPracticeWithRangeSheet(page);
  // Both buttons of each pair are shown enabled, at their widest copy.
  await page.locator('[data-action="range-start-later"]').click();
  const problems = [];
  for (const locale of ['ko', 'ja', 'es']) {
    if (locale !== 'ko') {
      await closeSheet(page);
      await page.locator('[data-action="open-library"]').click();
      await page.locator('[data-action="open-settings"]').click();
      await page.locator(`[data-language-option="${locale}"]`).click();
      await expect(page.locator('html')).toHaveAttribute('lang', locale);
      await page.locator('[data-action="open-library"]').click();
      await page.locator('[data-action="open-template"]').first().click();
      await expect(page.locator('[data-practice-range-start]')).toHaveText('00:00.1');
      await openRangeSheet(page);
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
  await createBundledSongPracticeWithRangeSheet(page);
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
  await openSavedWarmupPractice(page);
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

// Every note and status the Practice pitch heading can show; tests/i18n/catalog.test.ts checks this file against the catalog.
const pitchHeadingCopy = JSON.parse(readFileSync(new URL('../../tests/i18n/pitch-heading-copy.json', import.meta.url), 'utf8'));

// Redesign §5-2: a Korean screen names a note "2옥 라♯ · A♯4" by default; every other locale uses only "A♯4".
const KOREAN_NOTE_NAMES = { 'A♯4': '2옥 라♯ · A♯4', 'C♯6': '4옥 도♯ · C♯6', 'D♯4': '2옥 레♯ · D♯4', 'G♯5': '3옥 솔♯ · G♯5' };

// The real empty, voiced and target states (redesign §5-3 R1-2: no status without a target, the target alone
// before a verdict, the target with one of the four steps or an octave notice), plus one deliberately over-wide
// status that has to wrap inside its pill. The steady states are the input states, the empty pill and every
// verdict up to the longest (estimate + target + step): none of them changes the heading height. Beside the note
// the status never makes the heading taller than the note (Practice feedback 14), so there the octave notices
// keep the height too; stacked, a notice wider than the column may wrap onto further lines.
function pitchHeadingStates(copy, notes) {
  const states = [[copy.notDetected, copy.waitingForInput], [copy.notDetected, copy.analysingPitch]];
  const steps = [copy.verdictOn, copy.verdictSlightlyHigh, copy.verdictSlightlyLow, copy.verdictSemitoneHigh, copy.verdictSemitoneLow, copy.verdictOther];
  const steady = [...states];
  const octaves = [];
  for (const note of notes) {
    steady.push([note, '']);
    for (const label of [copy.target, copy.estimate]) {
      steady.push([note, `${label} ${note}`], ...steps.map((step) => [note, `${label} ${note} · ${step}`]));
      octaves.push([note, `${label} ${note} · ${copy.octaveAbove}`], [note, `${label} ${note} · ${copy.octaveBelow}`]);
    }
  }
  states.push(...octaves, ...steady.slice(2));
  const longest = states.map(([, status]) => status).reduce((widest, status) => (status.length > widest.length ? status : widest));
  return { states, steady, besideOnly: octaves, overWide: [notes[0], Array(4).fill(longest).join(' ')] };
}

// Injects each note/status pair into the lane heading and measures it in one synchronous pass, so the live pitch
// updater cannot interleave. The heading sits above the chart (redesign §5-1 R1-1, amended 2026-11-09): the note
// stays on one unclipped line, the status wraps inside its pill and shows unless it is empty (§5-3 R1-2), both stay
// inside the lane, and no text that keeps the heading height moves or resizes the chart; a stacked status that wraps
// moves the chart down below it, which the chart test after this one checks. Every pair is measured again with the
// estimate badge beside the note in the heading's first row, as an automatic-analysis song shows it: the badge stays
// unclipped beside the note, inside the lane, and the heading keeps the height it has without the badge. Stacked,
// the note at its natural width and the badge leave at least 12 px of the column spare, so glyph metrics a few
// pixels wider than macOS's (Linux Chromium measured the badge row up to about 6 px wider) cannot clip the note.
async function laneHeadingLayout(page, { states, steady, besideOnly, overWide }, badgeText) {
  return page.evaluate(async ({ pairs, steadyPairs, besidePairs, wide, badgeLabel }) => {
    await document.fonts.ready;
    const problems = [];
    const lane = document.querySelector('[data-practice-lane]');
    const heading = lane.querySelector('.lane-heading');
    const note = heading.querySelector('[data-live-note]');
    const status = heading.querySelector('[data-live-status]');
    const chart = lane.querySelector('[data-lane-chart-box]');
    const original = [note.textContent, status.textContent];
    const laneStyle = getComputedStyle(lane);
    const laneBox = lane.getBoundingClientRect();
    const columnLeft = laneBox.left + parseFloat(laneStyle.borderLeftWidth) + parseFloat(laneStyle.paddingLeft);
    const columnRight = laneBox.right - parseFloat(laneStyle.borderRightWidth) - parseFloat(laneStyle.paddingRight);
    const chartBox = chart.getBoundingClientRect();
    const lineHeight = parseFloat(getComputedStyle(note).lineHeight);
    if (!Number.isFinite(lineHeight)) {
      problems.push(`unmeasurable note line height ${lineHeight}`);
    }
    let overWideWrapped = false;
    // The pairs that keep the heading height: every steady state, and beside the note the octave notices too.
    const keptPairs = getComputedStyle(heading).flexDirection === 'row' ? [...steadyPairs, ...besidePairs] : steadyPairs;
    const kept = new Set(keptPairs.map((pair) => pair.join('\n')));
    const stacked = getComputedStyle(heading).flexDirection === 'column';
    const minimumBadgeRowSpare = 12;
    const measure = (badge) => {
      const suffix = badge ? ' with the estimate badge' : '';
      for (const [noteText, statusText] of [...pairs, wide]) {
        note.textContent = noteText;
        status.textContent = statusText;
        const label = `"${noteText}" + "${statusText}"${suffix}`;
        const elements = [['heading', heading], ['note', note], ['status', status], ...(badge ? [['badge', badge]] : [])];
        for (const [name, element] of elements) {
          const box = element.getBoundingClientRect();
          if (box.left < columnLeft - 0.5 || box.right > columnRight + 0.5) {
            problems.push(`${label}: ${name} [${box.left.toFixed(1)}, ${box.right.toFixed(1)}] leaves the lane content box [${columnLeft.toFixed(1)}, ${columnRight.toFixed(1)}]`);
          }
        }
        if (document.documentElement.scrollWidth > document.documentElement.clientWidth) {
          problems.push(`${label}: document is ${document.documentElement.scrollWidth} px wide in ${document.documentElement.clientWidth} px`);
        }
        const noteBox = note.getBoundingClientRect();
        if (noteBox.height > lineHeight * 1.2) {
          problems.push(`${label}: note is ${noteBox.height.toFixed(1)} px high for a ${lineHeight.toFixed(1)} px line`);
        }
        if (note.scrollWidth > note.clientWidth + 0.5) {
          problems.push(`${label}: note text ${note.scrollWidth} px is clipped in its ${note.clientWidth} px box`);
        }
        if (status.scrollWidth > status.clientWidth + 0.5) {
          problems.push(`${label}: status text ${status.scrollWidth} px is clipped in its ${status.clientWidth} px pill`);
        }
        const visibility = getComputedStyle(status).visibility;
        if (visibility !== (statusText === '' ? 'hidden' : 'visible')) {
          problems.push(`${label}: the status pill is ${visibility}`);
        }
        if (badge) {
          const badgeBox = badge.getBoundingClientRect();
          if (badgeBox.top >= noteBox.bottom || badgeBox.bottom <= noteBox.top || badgeBox.left < noteBox.right - 0.5) {
            problems.push(`${label}: the badge [${badgeBox.left.toFixed(1)}, ${badgeBox.top.toFixed(1)}, ${badgeBox.right.toFixed(1)}, ${badgeBox.bottom.toFixed(1)}] is not beside the note`);
          }
          if (badge.scrollWidth > badge.clientWidth + 0.5) {
            problems.push(`${label}: badge text ${badge.scrollWidth} px is clipped in its ${badge.clientWidth} px box`);
          }
          const rowGap = parseFloat(getComputedStyle(badge.parentElement).columnGap);
          const spare = columnRight - columnLeft - note.scrollWidth - rowGap - badgeBox.width;
          if (stacked && spare < minimumBadgeRowSpare) {
            problems.push(`${label}: the note (${note.scrollWidth} px) and the badge (${badgeBox.width.toFixed(1)} px) leave ${spare.toFixed(1)} px of the ${(columnRight - columnLeft).toFixed(1)} px column spare, under ${minimumBadgeRowSpare} px`);
          }
        }
        const box = chart.getBoundingClientRect();
        if (kept.has(`${noteText}\n${statusText}`) && ['top', 'left', 'width', 'height'].some((side) => Math.abs(box[side] - chartBox[side]) > 0.5)) {
          problems.push(`${label}: the chart moved to ${box.width.toFixed(1)}×${box.height.toFixed(1)} at (${box.left.toFixed(1)}, ${box.top.toFixed(1)})`);
        }
        const statusLine = parseFloat(getComputedStyle(status).lineHeight);
        if (noteText === wide[0] && statusText === wide[1] && status.getBoundingClientRect().height > statusLine * 1.5) {
          overWideWrapped = true;
        }
      }
    };
    measure(null);
    // The heading is as high for every steady state, with the badge or without it, as for the waiting state at
    // this width; beside the note, for the octave notices too.
    [note.textContent, status.textContent] = steadyPairs[0];
    const steadyHeight = heading.getBoundingClientRect().height;
    const measureSteady = (suffix) => {
      for (const [noteText, statusText] of keptPairs) {
        note.textContent = noteText;
        status.textContent = statusText;
        const height = heading.getBoundingClientRect().height;
        if (Math.abs(height - steadyHeight) > 0.5) {
          problems.push(`"${noteText}" + "${statusText}"${suffix}: the heading is ${height.toFixed(1)} px high, not ${steadyHeight.toFixed(1)} px`);
        }
      }
    };
    measureSteady('');
    const badge = document.createElement('span');
    badge.className = 'lane-badge';
    badge.dataset.referenceEstimateBadge = '';
    badge.textContent = badgeLabel;
    note.after(badge);
    measure(badge);
    measureSteady(' with the estimate badge');
    badge.remove();
    [note.textContent, status.textContent] = original;
    return { problems, overWideWrapped };
  }, { pairs: states, steadyPairs: steady, besidePairs: besideOnly, wide: overWide, badgeLabel: badgeText });
}

// One test per locale: each walks some 107 widths, and the six together came close to one test's time on a slow runner.
for (const [locale, copy] of Object.entries(pitchHeadingCopy.locales)) {
  test(`fits the practice lane heading above the chart from 320 px to desktop for every status in ${locale}`, async ({ page }) => {
    test.setTimeout(180_000);
    // A silent microphone keeps the rendered empty state on its waiting label; the request completes on demand.
    await page.addInitScript(() => {
      Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
        configurable: true,
        value: () => new Promise((resolve) => {
          window.__completeMicrophoneRequest = () => resolve(new AudioContext().createMediaStreamDestination().stream);
        })
      });
    });
    const widths = [];
    for (let width = 320; width <= 720; width += 4) {
      widths.push(width);
    }
    widths.push(768, 1024, 1280);
    const oneLinePillProblems = () => page.evaluate(() => [...document.querySelectorAll('.section-count, .status-pill, .practice-stage')]
      .filter((pill) => !pill.closest('.lane-heading') && getComputedStyle(pill).whiteSpace !== 'nowrap')
      .map((pill) => `${pill.className} "${pill.textContent}" is ${getComputedStyle(pill).whiteSpace}`));

    const problems = [];
    await page.setViewportSize({ width: 414, height: 900 });
    await page.goto('/');
    await page.locator('[data-action="open-settings"]').click();
    await page.locator(`[data-language-option="${locale}"]`).click();
    await expect(page.locator('html')).toHaveAttribute('lang', locale);
    await page.locator('[data-action="open-library"]').click();
    problems.push(...(await oneLinePillProblems()).map((problem) => `${locale} home: ${problem}`));
    await openSavedWarmupPractice(page);
    await expect(page.locator('[data-microphone-gate] .status-pill')).toBeVisible();
    problems.push(...(await oneLinePillProblems()).map((problem) => `${locale} microphone gate: ${problem}`));
    await page.waitForFunction(() => typeof window.__completeMicrophoneRequest === 'function');
    await page.evaluate(() => window.__completeMicrophoneRequest());
    await expect(page.locator('[data-microphone-gate]')).toHaveCount(0);
    await expect(page.locator('[data-live-note]')).toHaveText(copy.notDetected);
    await expect(page.locator('[data-live-status]')).toHaveText(copy.waitingForInput);
    problems.push(...(await oneLinePillProblems()).map((problem) => `${locale} practice: ${problem}`));
    await page.mouse.move(0, 0);
    const notes = locale === 'ko' ? pitchHeadingCopy.notes.map((note) => KOREAN_NOTE_NAMES[note]) : pitchHeadingCopy.notes;
    const states = pitchHeadingStates(copy, notes);
    let overWideWrapped = false;
    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 });
      const layout = await laneHeadingLayout(page, states, copy.estimate);
      overWideWrapped ||= layout.overWideWrapped;
      problems.push(...layout.problems.map((problem) => `${locale} ${width} px: ${problem}`));
    }
    if (!overWideWrapped) {
      problems.push(`${locale}: the over-wide status never wrapped inside its pill`);
    }
    expect(problems).toEqual([]);
  });
}

// Redesign §5-1 R1-1 (amended 2026-11-09): the note and the verdict sit in the lane heading, and the chart and its
// axis names start below it, so nothing in the heading covers what the chart draws. A song with an automatic
// reference plays in a fixed G3–G4 range while the microphone alternates C4 (a curve) with G5 (a triangle at the
// top edge), so the chart holds axis names and lines, the live curve, edge triangles, the reference line and the
// upcoming blocks. At every width each heading state, with the estimate badge and without it, is injected and
// measured in one synchronous pass against the chart box and every element the chart draws.
function laneChartContentProblems(page, { states, overWide }) {
  return page.evaluate(({ pairs }) => {
    const problems = [];
    const lane = document.querySelector('[data-practice-lane]');
    const heading = lane.querySelector('.lane-heading');
    const note = heading.querySelector('[data-live-note]');
    const status = heading.querySelector('[data-live-status]');
    const badge = heading.querySelector('[data-reference-estimate-badge]');
    const chart = lane.querySelector('[data-lane-chart-box]');
    const svg = chart.querySelector('[data-lane-chart]');
    const original = [note.textContent, status.textContent];
    const rect = (box) => `[${box.left.toFixed(1)}, ${box.top.toFixed(1)}, ${box.right.toFixed(1)}, ${box.bottom.toFixed(1)}]`;
    const overlaps = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
    const describe = (element) => `${element.tagName.toLowerCase()}${element.textContent ? ` "${element.textContent}"` : ''}`;
    const drawn = [...svg.querySelectorAll('text, path, rect, polygon, circle, line')];
    const measure = (suffix) => {
      for (const [noteText, statusText] of pairs) {
        note.textContent = noteText;
        status.textContent = statusText;
        const label = `"${noteText}" + "${statusText}"${suffix}`;
        const chartBox = chart.getBoundingClientRect();
        const parts = [heading, ...heading.querySelectorAll('*')].map((element) => [element, element.getBoundingClientRect()]);
        for (const [element, box] of parts) {
          if (box.bottom > chartBox.top + 0.5) {
            problems.push(`${label}: ${element.className || describe(element)} ${rect(box)} ends below the chart top ${chartBox.top.toFixed(1)}`);
          }
          for (const shape of drawn) {
            const shapeBox = shape.getBoundingClientRect();
            if (overlaps(box, shapeBox)) {
              problems.push(`${label}: ${element.className || describe(element)} ${rect(box)} covers the chart's ${describe(shape)} ${rect(shapeBox)}`);
            }
          }
        }
      }
    };
    measure(' with the estimate badge');
    badge.remove();
    measure('');
    heading.querySelector('.lane-note-row').append(badge);
    [note.textContent, status.textContent] = original;
    return problems;
  }, { pairs: [...states, overWide] });
}

test('starts the lane chart and everything it draws below the heading from 320 px to desktop in all six locales for every heading state', async ({ page }) => {
  test.setTimeout(600_000);
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      configurable: true,
      value: async () => {
        const context = new AudioContext();
        const oscillator = context.createOscillator();
        const destination = context.createMediaStreamDestination();
        oscillator.connect(destination);
        oscillator.start();
        await context.resume();
        let high = false;
        setInterval(() => {
          high = !high;
          oscillator.frequency.value = high ? 784 : 262;
        }, 400);
        return destination.stream;
      }
    });
  });
  const widths = [];
  for (let width = 320; width <= 720; width += 4) {
    widths.push(width);
  }
  widths.push(703, 705, 768, 1024, 1280);
  // Every kind of drawing is on the chart: the song plays again whenever its repeats end.
  const chartDrawsEverything = () => page.evaluate(() => {
    const playback = document.querySelector('[data-action="toggle-playback"]');
    if (playback?.dataset.playbackState === 'idle') {
      playback.click();
    }
    const svg = document.querySelector('[data-lane-chart]');
    return ['[data-pitch-axis] text', '[data-pitch-axis] line', '[data-live-curve] path', '[data-live-curve] polygon[data-pitch-edge="above"]', '[data-reference-curve] path', '[data-reference-blocks] rect']
      .filter((selector) => !svg.querySelector(selector));
  });

  const problems = [];
  for (const [locale, copy] of Object.entries(pitchHeadingCopy.locales)) {
    await page.setViewportSize({ width: 414, height: 900 });
    await page.goto('/');
    await page.locator('[data-action="open-settings"]').click();
    await page.locator(`[data-language-option="${locale}"]`).click();
    await expect(page.locator('html')).toHaveAttribute('lang', locale);
    await page.locator('[data-action="open-library"]').click();
    await addSong(page, { name: 'tone.wav', mimeType: 'audio/wav', buffer: createToneWav(12, 220) });
    await expect(page.locator('[data-microphone-gate]')).toHaveCount(0, { timeout: 15_000 });
    await expect(page.locator('[data-action="toggle-playback"]')).toBeEnabled();
    await expect(page.locator('[data-reference-estimate-badge]')).toHaveCount(1, { timeout: 20_000 });
    await openPracticeSettings(page);
    await stepHighestNoteTo(page, /(^|· )G4$/);
    await closeSheet(page);
    await page.mouse.move(0, 0);
    const notes = locale === 'ko' ? pitchHeadingCopy.notes.map((note) => KOREAN_NOTE_NAMES[note]) : pitchHeadingCopy.notes;
    const states = pitchHeadingStates(copy, notes);
    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 });
      await expect.poll(chartDrawsEverything, { timeout: 20_000 }).toEqual([]);
      const found = await laneChartContentProblems(page, states);
      problems.push(...found.slice(0, 3).map((problem) => `${locale} ${width} px: ${problem}`));
      if (found.length > 3) {
        problems.push(`${locale} ${width} px: ${found.length - 3} more`);
      }
    }
  }
  expect(problems).toEqual([]);
});

// Redesign 2026-11 §5-5 "R1-3 구현 기준": A/B taps while the song sounds, handle drags, named sections and the resume row.
async function createTonePractice(page, durationSec) {
  await page.goto('/');
  await addSong(page, { name: 'tone.wav', mimeType: 'audio/wav', buffer: createToneWav(durationSec) });
  await expect(page.locator('[data-practice-range-start]')).toHaveText('00:00.0');
  await expect(page.locator('[data-microphone-gate]')).toHaveCount(0, { timeout: 15_000 });
  await expect(page.locator('[data-action="toggle-playback"]')).toBeEnabled();
}

/** The playhead position in the media area as a percentage of the song. */
function playheadShare(page) {
  return page.locator('[data-practice-playhead]').evaluate((playhead) => Number.parseFloat(playhead.style.left || '0'));
}

/** The seconds of an A or B label such as "B 0:02.1". */
function labelSeconds(label) {
  const [, minutes, seconds] = /^[AB] (\d+):(\d+(?:\.\d)?)$/.exec(label.trim()) ?? [];
  return Number(minutes) * 60 + Number(seconds);
}

test('sets the range end with B while the song plays, keeps the playing pass and plays the new range from the next pass', async ({ page }) => {
  test.setTimeout(90_000);
  await createTonePractice(page, 6);
  const tapEnd = page.locator('[data-action="tap-range-end"]');
  await expect(tapEnd).toBeDisabled();
  await expect(tapEnd).toHaveText('B 0:06.0');

  await page.locator('[data-action="toggle-playback"]').click();
  await expect(tapEnd).toBeEnabled();
  await expect.poll(() => playheadShare(page), { timeout: 10_000 }).toBeGreaterThan(30);
  await tapEnd.click();

  const endSec = labelSeconds((await tapEnd.textContent()) ?? '');
  expect(endSec).toBeGreaterThan(1.7);
  expect(endSec).toBeLessThan(4);
  await expect(page.locator('[data-transport-range]')).toHaveText(`0:00.0–${((await tapEnd.textContent()) ?? '').slice(2)}`);
  await expect(page.locator('.practice-message')).toHaveText('바꾼 구간은 다음 반복부터 적용됩니다.');
  // The pass that plays keeps its range and goes on past the new end.
  await expect.poll(() => playheadShare(page), { timeout: 10_000 }).toBeGreaterThan((endSec / 6) * 100 + 15);
  const rest = page.locator('[data-rest-countdown]');
  await expect(rest).toBeVisible({ timeout: 10_000 });
  await expect(rest).toBeHidden({ timeout: 10_000 });
  const secondPassStart = Date.now();
  // The next pass plays only up to the new end before its rest.
  await expect(rest).toBeVisible({ timeout: (endSec + 4) * 1_000 });
  expect(Date.now() - secondPassStart).toBeLessThan((endSec + 1.5) * 1_000);
});

/**
 * The song seconds the playhead moves per second of wall time (redesign §4 R1-6: the resumed tempo is used, not only
 * shown). The playhead marks the source position the engine derives from its playback rate; the sound itself is not
 * measured. It is read on two animation frames `windowMs` apart within one pass, as a share of the `durationSec` song.
 */
function playheadRate(page, durationSec, windowMs = 1_200) {
  return page.evaluate(({ song, span }) => new Promise((resolve) => {
    const share = () => Number.parseFloat(document.querySelector('[data-practice-playhead]')?.style.left || '0');
    requestAnimationFrame(() => {
      const startShare = share();
      const startMs = performance.now();
      setTimeout(() => requestAnimationFrame(() => {
        resolve(((share() - startShare) / 100) * song / ((performance.now() - startMs) / 1_000));
      }), span);
    });
  }), { song: durationSec, span: windowMs });
}

test('drags a range handle, saves and picks named sections, and resumes the song with its range, key and tempo after a reload', async ({ page }) => {
  test.setTimeout(90_000);
  await createTonePractice(page, 6);
  const track = await page.locator('[data-practice-range-track]').boundingBox();
  const handle = await page.locator('[data-range-handle="end"]').boundingBox();
  if (!track || !handle) {
    throw new Error('the range track or its end handle is not laid out');
  }
  // The end handle is dragged half the track to the left: the end moves from 6 s to 3 s, saved once on release.
  const pressX = handle.x + handle.width / 2;
  const pressY = handle.y + handle.height / 2;
  await page.mouse.move(pressX, pressY);
  await page.mouse.down();
  await page.mouse.move(pressX - track.width / 2, pressY, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator('[data-action="tap-range-end"]')).toHaveText('B 0:03.0');
  await expect(page.locator('[data-transport-range]')).toHaveText('0:00.0–0:03.0');

  await openRangeSheet(page);
  await expect(page.locator('[data-section-card]')).toContainText('저장 안 된 구간');
  await page.locator('[name="section-new-name"]').fill('후렴');
  await page.locator('[data-action="save-section"]').click();
  await expect(page.locator('[name="section-name"]')).toHaveValue('후렴');
  await expect(page.locator('[data-section-save]')).toBeHidden();
  await page.locator('[data-action="range-end-later"]').click();
  await expect(page.locator('[data-practice-range-end]')).toHaveText('00:03.1');
  await expect(page.locator('[name="section-new-name"]')).toHaveAttribute('placeholder', '구간 1');
  await page.locator('[data-action="save-section"]').click();
  const chips = page.locator('[data-section-chips] [data-action="select-section"]');
  await expect(chips).toHaveCount(2);
  await expect(chips.nth(1)).toHaveAttribute('aria-pressed', 'true');

  await chips.first().click();
  await expect(page.locator('[data-practice-range-end]')).toHaveText('00:03.0');
  await expect(chips.first()).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-sheet-layer="range"]')).toBeVisible();
  await closeSheet(page);

  await openPracticeSettings(page);
  await page.locator('[data-action="shift-up"]').click();
  await expect(page.locator('[data-practice-key]')).toHaveText('+1 반음');
  // The tempo changes after the section was chosen, several times: the last change is the one kept.
  for (const action of ['tempo-down', 'tempo-down', 'tempo-down', 'tempo-up']) {
    await page.locator(`[data-action="${action}"]`).click();
  }
  await expect(page.locator('[data-practice-tempo]')).toHaveText('90%');
  await closeSheet(page);
  await page.getByRole('button', { name: '연습 끝내기' }).click();
  // The resume card shows the stored key and tempo, so every save has landed before the reload.
  await expect(page.locator('[data-resume-summary]')).toHaveText('키 +1 · 속도 90%');

  await page.reload();
  const resume = page.locator('[data-action="resume-practice"]');
  await expect(resume).toHaveText('이어서 부르기');
  await expect(page.locator('[data-resume-range]')).toHaveText('후렴');
  await expect(page.locator('[data-resume-summary]')).toHaveText('키 +1 · 속도 90%');
  await resume.click();
  await expect(page.locator('[data-practice-range-end]')).toHaveText('00:03.0');
  const play = page.locator('[data-action="toggle-playback"]');
  await expect(play).toHaveAttribute('data-playback-state', 'idle');
  await openPracticeSettings(page);
  await expect(page.locator('[data-practice-key]')).toHaveText('+1 반음');
  await expect(page.locator('[data-practice-tempo]')).toHaveText('90%');
  await closeSheet(page);

  // The resumed song's playhead moves at the stored tempo: 0.9 song seconds per second, within ±3 %, so the next
  // tempo step (95 %) or no tempo (100 %) is told apart.
  await expect(play).toBeEnabled();
  await play.click();
  await expect(play).toHaveAttribute('data-playback-state', 'playing');
  await expect.poll(() => playheadShare(page), { timeout: 15_000 }).toBeGreaterThan(1);
  const rate = await playheadRate(page, 6);
  expect(rate).toBeGreaterThan(0.9 * 0.97);
  expect(rate).toBeLessThan(0.9 * 1.03);

  // A reload while the song plays opens Home; the resume card opens the same range, key and tempo again.
  await page.reload();
  await expect(page.locator('[data-resume-summary]')).toHaveText('키 +1 · 속도 90%');
  await resume.click();
  await expect(page.locator('[data-practice-range-end]')).toHaveText('00:03.0');
  await expect(play).toHaveAttribute('data-playback-state', 'idle');
  await openPracticeSettings(page);
  await expect(page.locator('[data-practice-key]')).toHaveText('+1 반음');
  await expect(page.locator('[data-practice-tempo]')).toHaveText('90%');
});
