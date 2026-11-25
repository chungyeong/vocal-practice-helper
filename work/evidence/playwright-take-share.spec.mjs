import { test, expect } from '@playwright/test';
import { Buffer } from 'node:buffer';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { shareCopy, takeShareCopy } from '../../src/i18n/catalog.ts';
import { pitchOverlayPanelRect } from '../../src/media/pitch-overlay.ts';
import { takeVideoTimeline } from '../../src/share/take-video-layout.ts';
import { TakeRig } from '../../tests/practice/fixtures/take-review-rig.ts';
import { bottomGapProblems, setBottomInset } from './bottom-inset.mjs';
import { entrancesEnded } from './entrances.mjs';

// Redesign 2026-11 "공유 개정" 테이크 영상 (12, S2) in the production build with fake media: the share button of a take makes a
// 720×1280 video of it in real time and hands it to navigator.share (stubbed here to keep the File). The video is
// read back in the page: its size, length, container, the sound of the take and the silence of the end card, the pixels
// of the background, the reference line and the sung line, and the 320 px layout of the making in six languages.

const A = 40;
const SECTION_END = A + 3;
const LOCALES = [['ko', ['ko-KR']], ['en', ['en-US']], ['ja', ['ja-JP']], ['zh-CN', ['zh-CN']], ['zh-TW', ['zh-TW']], ['es', ['es-ES']]];

// The colours of the frame (src/share/take-video-layout.ts) and the ones the test paints into the saved video.
const PAGE_COLOR = [18, 22, 29];
const ON_COLOR = [92, 207, 142];
const OFF_COLOR = [242, 184, 75];
const REFERENCE_COLOR = [154, 163, 173];
const PANEL_COLOR = [12, 20, 32];
const VIDEO_BACKGROUND = [216, 160, 32];
// The strip is the bottom 40 percent; its chart leaves 40 px above and below.
const CHART_TOP = 1280 - 512 + 40;
const CHART_HEIGHT = 512 - 80;
const PLAYHEAD_X = 480;

/** A 16-bit mono WAV the fake microphone plays in a loop: a steady note one semitone above the A3 of a song. */
function createWav(durationSec, frequencyHz, sampleRate = 8_000, amplitude = 0.4) {
  const samples = sampleRate * durationSec;
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + samples * 2, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(samples * 2, 40);
  for (let index = 0; index < samples; index += 1) {
    wav.writeInt16LE(Math.round(amplitude * 32_767 * Math.sin((2 * Math.PI * frequencyHz * index) / sampleRate)), 44 + index * 2);
  }
  return wav;
}

const SUNG_FILE = join(tmpdir(), 'vocal-drill-take-share-sung.wav');
writeFileSync(SUNG_FILE, createWav(10, 233.08, 16_000));

test.use({
  launchOptions: {
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${SUNG_FILE}`]
  }
});

const FREE_TAKE = { mode: 'free', section: null, semitones: 0, tempoRate: 1, source: null, reference: [], passStartAudioMs: null };

function voicedSample(timestampMs) {
  return { timestampMs, frequencyHz: 220, note: 'A3', cents: 0, confidence: 0.9, voiced: true, target: null, sourceTimeSec: null };
}

/** The recordings the seeded store holds; `media` names which sound or picture the stored blob has. */
function seededLibrary() {
  const reference = [{ timeSec: A, midi: 60 }, { timeSec: A + 1.5, midi: 64 }];
  // Sung right on C4 for the first stretch, a semitone above the E4 target for the second.
  const rig = new TakeRig({ id: 'section', createdAt: Date.now() - 60_000, startSec: A, endSec: SECTION_END, reference, templateId: 'song-1', passStartAudioMs: 300 });
  rig.sing(A + 0.3, A + 1.4, 60, 0).mark(A + 1.45);
  rig.sing(A + 1.6, A + 2.8, 64, 100).mark(A + 2.85);
  const sectionTake = rig.take();
  const targetAt = (sourceSec) => ({ midi: sourceSec < A + 1.5 ? 60 : 64, kind: 'manual' });
  const sectionSamples = sectionTake.pitchSamples.map((sample) => ({ ...sample, target: targetAt(sample.sourceTimeSec) }));

  const longRig = new TakeRig({ id: 'long', createdAt: Date.now() - 30_000, startSec: 10, endSec: 75, reference: [{ timeSec: 10, midi: 60 }], templateId: 'song-1', passStartAudioMs: 300 });
  longRig.sing(11, 12, 60, 0).mark(12.1);
  const longTake = longRig.take();

  const freeSamples = Array.from({ length: 56 }, (_, index) => voicedSample(1_000 + index * 50));
  return {
    templates: [{
      id: 'song-1',
      name: 'Chorus',
      type: 'song',
      source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 120, sizeBytes: 10, decodeStatus: 'ready', blobKey: 'song-1:source' },
      segment: { startSec: A, endSec: SECTION_END, sourceDurationSec: 120 },
      semitoneShift: 0,
      loopCount: 3,
      restSeconds: 2,
      referencePitches: [{ timeSec: A, midi: 60, origin: 'manual' }],
      sections: [
        { id: 's-1', name: 'Verse', startSec: A, endSec: SECTION_END, memo: '' },
        { id: 's-2', name: 'Long', startSec: 10, endSec: 75, memo: '' }
      ],
      createdAt: 1,
      updatedAt: 1
    }],
    recordings: [
      { id: 'free', templateId: null, createdAt: Date.now() - 120_000, durationMs: 3_000, take: FREE_TAKE, pitchSamples: freeSamples, media: 'tone3' },
      { id: 'video', templateId: null, createdAt: Date.now() - 90_000, durationMs: 2_800, take: FREE_TAKE, pitchSamples: freeSamples.slice(0, 20), media: 'video' },
      { id: 'section', templateId: 'song-1', createdAt: sectionTake.createdAt, durationMs: 3_600, take: sectionTake.take, pitchSamples: sectionSamples, media: 'tone4' },
      { id: 'long', templateId: 'song-1', createdAt: longTake.createdAt, durationMs: 66_000, take: longTake.take, pitchSamples: longTake.pitchSamples, media: 'tone66' }
    ]
  };
}

function seedStore(page, { templates = [], recordings = [], video = '' } = {}) {
  const audio = {
    // Each stored sound runs at least 2 s past the length the take is stored with, so that a take part that did not stop the
    // element would carry sound into the end card.
    tone3: createWav(5.2, 220).toString('base64'),
    tone4: createWav(6, 220).toString('base64'),
    tone66: createWav(66, 220, 4_000).toString('base64')
  };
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
      const transaction = request.transaction;
      transaction.objectStore('appSettings').put({ id: 'app-settings', onboardingCompleted: true });
      for (const template of seed.templates) {
        transaction.objectStore('templates').put(template);
      }
      for (const { media, ...recording } of seed.recordings) {
        const isVideo = media === 'video';
        const bytes = Uint8Array.from(atob(isVideo ? seed.video : seed.audio[media]), (character) => character.charCodeAt(0));
        transaction.objectStore('recordings').put({
          ...recording,
          mimeType: isVideo ? 'video/webm' : 'audio/wav',
          hasVideo: isVideo,
          width: isVideo ? 960 : null,
          height: isVideo ? 540 : null,
          frameRate: isVideo ? 20 : null,
          audioBitrate: 128_000,
          blob: new Blob([bytes], { type: isVideo ? 'video/webm' : 'audio/wav' }),
          isFinal: true
        });
      }
    });
    request.addEventListener('success', () => request.result.close());
  }, { templates, recordings, video, audio });
}

/** A 3 s 960×540 WebM as the app records a video take: a flat background with the pitch panel painted where the app draws it. */
function recordedVideo(page) {
  const panel = pitchOverlayPanelRect(960, 540);
  return page.evaluate(async ({ panel: rect, background, panelColor }) => {
    const canvas = document.createElement('canvas');
    canvas.width = 960;
    canvas.height = 540;
    const context = canvas.getContext('2d');
    const recorder = new MediaRecorder(canvas.captureStream(20), { mimeType: 'video/webm' });
    const chunks = [];
    recorder.addEventListener('dataavailable', (event) => chunks.push(event.data));
    const stopped = new Promise((resolve) => recorder.addEventListener('stop', resolve));
    recorder.start();
    for (let frame = 0; frame < 60; frame += 1) {
      context.fillStyle = `rgb(${background.join(',')})`;
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.fillStyle = `rgb(${panelColor.join(',')})`;
      context.fillRect(rect.x, rect.y, rect.width, rect.height);
      context.fillStyle = '#f4f4f4';
      context.fillRect(560 + (frame % 10) * 12, 300, 30, 30);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    recorder.stop();
    await stopped;
    const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer());
    let binary = '';
    for (const byte of bytes) {
      binary += String.fromCharCode(byte);
    }
    return btoa(binary);
  }, { panel, background: VIDEO_BACKGROUND, panelColor: PANEL_COLOR });
}

/** How a seeded video plays in this browser: its size, where its clock starts and the length it reports at the end. */
function describeVideo(page, base64) {
  return page.evaluate(async (data) => {
    const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
    const video = document.createElement('video');
    video.muted = true;
    video.src = URL.createObjectURL(new Blob([bytes], { type: 'video/webm' }));
    await new Promise((resolve) => video.addEventListener('loadedmetadata', resolve, { once: true }));
    const metadata = { width: video.videoWidth, height: video.videoHeight, duration: video.duration, readyState: video.readyState };
    const playing = new Promise((resolve) => video.addEventListener('playing', () => resolve(video.currentTime), { once: true }));
    await video.play();
    const startedAt = await playing;
    await new Promise((resolve) => setTimeout(resolve, 500));
    const after500 = video.currentTime;
    video.pause();
    return { ...metadata, startedAt, after500, ended: video.ended };
  }, base64);
}

/** navigator.share keeps the File it was handed in window.__shared; files can always be shared. */
function fakeShare(page) {
  return page.addInitScript(() => {
    window.__shared = [];
    Object.defineProperty(navigator, 'canShare', {
      configurable: true,
      value: (data) => Array.isArray(data?.files) && data.files.length > 0
    });
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: async (data) => {
        window.__shared.push({ file: data.files[0], text: data.text, title: data.title });
      }
    });
  });
}

test.beforeEach(async ({ page, context }, testInfo) => {
  const baseURL = testInfo.project.use.baseURL;
  if (typeof baseURL !== 'string') {
    throw new Error('The take share acceptance tests require a configured Playwright baseURL.');
  }
  await context.grantPermissions(['microphone'], { origin: new URL(baseURL).origin });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => ['ko-KR'] });
  });
  await fakeShare(page);
});

const currentView = (page) => page.locator('[data-view]');
const recordButton = (page) => page.locator('[data-action="toggle-recording"]');
const playButton = (page) => page.locator('[data-action="toggle-playback"]');
const sheet = (page) => page.locator('[data-sheet-layer="take-review"]:not([hidden])');

/** Opens a saved take from the recordings of Settings: a section take shows full screen, the others the result page. */
async function openFromSettings(page, id, view) {
  await page.goto('/');
  await page.locator('[data-action="open-settings"]').first().click();
  await page.locator(`[data-action="open-saved-recording"][data-recording-id="${id}"]`).click();
  await expect(currentView(page)).toHaveAttribute('data-view', view);
  await entrancesEnded(page);
}

/** Presses share on the surface and waits for the File that navigator.share got. */
async function shareAndCapture(page, scope) {
  await page.locator(`${scope} [data-action="take-share"]`).click();
  await expect(page.locator(`${scope} [data-take-share-progress]`)).toBeVisible();
  await page.waitForFunction(() => window.__shared.length > 0, null, { timeout: 60_000 });
}

/**
 * Reads the captured File in the page: its container, size, length (the seek to the end gives a WebM its duration), the
 * RMS of the sound over two windows, and for each probe time the pixels of the regions asked for. A region reports the
 * smallest distance of any of its pixels to the colour asked for, and how many of its pixels are bright.
 */
function inspectShared(page, { soundWindows, probes }) {
  return page.evaluate(async ({ windows, probeList }) => {
    const { file, text, title } = window.__shared[0];
    const bytes = new Uint8Array(await file.arrayBuffer());
    const video = document.createElement('video');
    video.muted = true;
    video.preload = 'auto';
    const url = URL.createObjectURL(file);
    video.src = url;
    await new Promise((resolve, reject) => {
      video.addEventListener('loadedmetadata', resolve, { once: true });
      video.addEventListener('error', () => reject(new Error('the video cannot be played')), { once: true });
    });
    if (!Number.isFinite(video.duration)) {
      await new Promise((resolve) => {
        const onChange = () => {
          if (Number.isFinite(video.duration)) {
            video.removeEventListener('durationchange', onChange);
            resolve();
          }
        };
        video.addEventListener('durationchange', onChange);
        video.currentTime = 1e7;
      });
    }
    const result = {
      name: file.name,
      type: file.type,
      size: file.size,
      text,
      title,
      head: Array.from(bytes.slice(0, 12)),
      width: video.videoWidth,
      height: video.videoHeight,
      duration: video.duration,
      sound: null,
      probes: []
    };

    const decoder = new AudioContext();
    try {
      const buffer = await decoder.decodeAudioData(bytes.slice().buffer);
      const channel = buffer.getChannelData(0);
      const rms = (fromSec, toSec) => {
        const from = Math.max(0, Math.floor(fromSec * buffer.sampleRate));
        const to = Math.min(channel.length, Math.floor(toSec * buffer.sampleRate));
        let sum = 0;
        for (let index = from; index < to; index += 1) {
          sum += channel[index] * channel[index];
        }
        return to > from ? Math.sqrt(sum / (to - from)) : null;
      };
      const length = buffer.duration;
      result.sound = { length, take: rms(windows.take[0], windows.take[1]), end: rms(length - windows.endFromEnd[0], length - windows.endFromEnd[1]) };
    } catch {
      result.sound = null;
    } finally {
      await decoder.close();
    }

    const canvas = document.createElement('canvas');
    canvas.width = result.width;
    canvas.height = result.height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    for (const probe of probeList) {
      video.currentTime = probe.at;
      await new Promise((resolve) => video.addEventListener('seeked', resolve, { once: true }));
      context.drawImage(video, 0, 0);
      const regions = {};
      for (const region of probe.regions) {
        const { data } = context.getImageData(region.x0, region.y0, region.x1 - region.x0, region.y1 - region.y0);
        let best = Infinity;
        let bright = 0;
        let sum = [0, 0, 0];
        for (let index = 0; index < data.length; index += 4) {
          const pixel = [data[index], data[index + 1], data[index + 2]];
          sum = sum.map((value, channelIndex) => value + pixel[channelIndex]);
          if (pixel[0] + pixel[1] + pixel[2] > 420) {
            bright += 1;
          }
          if (region.color) {
            best = Math.min(best, Math.hypot(pixel[0] - region.color[0], pixel[1] - region.color[1], pixel[2] - region.color[2]));
          }
        }
        const count = data.length / 4;
        regions[region.name] = { best: region.color ? best : null, bright, mean: sum.map((value) => value / count) };
      }
      result.probes.push({ at: probe.at, regions });
    }
    URL.revokeObjectURL(url);
    return result;
  }, { windows: soundWindows, probeList: probes });
}

const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** The container the file says it is: MP4 starts with an ftyp box, WebM with the EBML header. */
function expectContainerMatchesType(shared) {
  expect(['video/mp4', 'video/webm']).toContain(shared.type);
  expect(shared.name).toMatch(/^vocal-drill-take-\d{8}-\d{4}\.(mp4|webm)$/);
  expect(shared.name.endsWith(shared.type === 'video/mp4' ? '.mp4' : '.webm')).toBe(true);
  if (shared.type === 'video/mp4') {
    expect(String.fromCharCode(...shared.head.slice(4, 8))).toBe('ftyp');
  } else {
    expect(shared.head.slice(0, 4)).toEqual([0x1a, 0x45, 0xdf, 0xa3]);
  }
}

test.describe('the video of a take (seeded takes)', () => {
  test('makes a 720×1280 video of a sound take with its sound, a silent end card, the title and the watermark', async ({ page }) => {
    test.setTimeout(120_000);
    await seedStore(page, seededLibrary());
    await openFromSettings(page, 'free', 'result-audio');

    await shareAndCapture(page, '.result-page');

    const shared = await inspectShared(page, {
      soundWindows: { take: [0.5, 2.5], endFromEnd: [1, 0.1] },
      probes: [{
        at: 1.5,
        regions: [
          { name: 'corner', x0: 8, y0: 8, x1: 40, y1: 40, color: PAGE_COLOR },
          { name: 'watermark', x0: 540, y0: 30, x1: 700, y1: 66 },
          { name: 'title', x0: 100, y0: 300, x1: 620, y1: 360 }
        ]
      }]
    });
    expectContainerMatchesType(shared);
    expect(shared.title).toBe('Vocal Drill');
    expect(shared.text.split('https://play.google.com/store/apps/details?id=com.vocaldrill.app')).toHaveLength(2);
    expect({ width: shared.width, height: shared.height }).toEqual({ width: 720, height: 1280 });
    // The take is 3 s and the end card 1.5 s.
    expect(shared.duration).toBeGreaterThan(3.9);
    expect(shared.duration).toBeLessThan(5.4);
    expect(shared.sound).not.toBeNull();
    expect(shared.sound.take).toBeGreaterThan(0.05);
    expect(shared.sound.end).toBeLessThan(0.01);
    const [probe] = shared.probes;
    expect(distance(probe.regions.corner.mean, PAGE_COLOR)).toBeLessThan(40);
    // The watermark and the name of the take are drawn: bright text pixels where the card is dark.
    expect(probe.regions.watermark.bright).toBeGreaterThan(40);
    expect(probe.regions.title.bright).toBeGreaterThan(100);
  });

  test('draws the reference line and the sung line in the colours of the live graph over a section take with a reference', async ({ page }) => {
    test.setTimeout(120_000);
    const library = seededLibrary();
    await seedStore(page, library);
    await openFromSettings(page, 'section', 'take-review');
    const section = library.recordings.find((recording) => recording.id === 'section');
    const timeline = takeVideoTimeline(section);
    const yAt = (midi) => CHART_TOP + CHART_HEIGHT - ((midi - timeline.lowMidi) / (timeline.highMidi - timeline.lowMidi)) * CHART_HEIGHT;
    const nearest = (ms) => timeline.sung.reduce((best, sample) => (Math.abs(sample.ms - ms) < Math.abs(best.ms - ms) ? sample : best));
    // Audio ms: 300 ms of lead, then the pass. The first stretch is right on the target, the second a semitone over it.
    const onAt = 1_200;
    const offAt = 2_500;
    const on = nearest(onAt);
    const off = nearest(offAt);
    expect(on.lineClass).toBe('on');
    expect(off.lineClass).toBe('off');
    const around = (x, y, spread) => ({ x0: Math.round(x - spread), x1: Math.round(x + spread) + 1, y0: Math.round(y - spread), y1: Math.round(y + spread) + 1 });
    const referenceMidi = timeline.reference.find((event) => event.startMs <= offAt && offAt < event.endMs).midi;

    await shareAndCapture(page, '[data-take-review-screen]');

    const shared = await inspectShared(page, {
      soundWindows: { take: [0.5, 2.5], endFromEnd: [1, 0.1] },
      probes: [
        { at: onAt / 1_000, regions: [{ name: 'sung', ...around(PLAYHEAD_X, yAt(on.midi), 4), color: ON_COLOR }] },
        {
          at: offAt / 1_000,
          regions: [
            { name: 'sung', ...around(PLAYHEAD_X, yAt(off.midi), 4), color: OFF_COLOR },
            { name: 'reference', x0: 380, x1: 580, y0: Math.round(yAt(referenceMidi)) - 2, y1: Math.round(yAt(referenceMidi)) + 3, color: REFERENCE_COLOR }
          ]
        }
      ]
    });
    expectContainerMatchesType(shared);
    expect({ width: shared.width, height: shared.height }).toEqual({ width: 720, height: 1280 });
    const [onProbe, offProbe] = shared.probes;
    expect(onProbe.regions.sung.best, 'a pixel of the on line').toBeLessThan(70);
    expect(offProbe.regions.sung.best, 'a pixel of the off line').toBeLessThan(70);
    expect(offProbe.regions.reference.best, 'a pixel of the reference line').toBeLessThan(60);
  });

  test('shows nothing of the saved pitch panel in the video of a recorded video take', async ({ page }) => {
    test.setTimeout(120_000);
    const library = seededLibrary();
    const video = await recordedVideo(page);
    const seeded = await describeVideo(page, video);
    await seedStore(page, { ...library, video });
    await openFromSettings(page, 'video', 'result-video');

    await shareAndCapture(page, '.result-page');

    const shared = await inspectShared(page, {
      soundWindows: { take: [0.5, 2], endFromEnd: [1, 0.1] },
      probes: [{
        at: 1.2,
        regions: [
          { name: 'left', x0: 0, y0: 100, x1: 8, y1: 700 },
          { name: 'body', x0: 20, y0: 100, x1: 300, y1: 700 }
        ]
      }]
    });
    expectContainerMatchesType(shared);
    expect({ width: shared.width, height: shared.height }).toEqual({ width: 720, height: 1280 });
    const [probe] = shared.probes;
    // What the shared video and the seeded one were, should the pixels below not be the camera's.
    const facts = JSON.stringify({ type: shared.type, duration: shared.duration, sound: shared.sound, regions: probe.regions, seeded });
    // The window starts 8 px right of the panel: the left column is the camera's own background, never the panel.
    expect(distance(probe.regions.left.mean, PANEL_COLOR), facts).toBeGreaterThan(120);
    expect(distance(probe.regions.left.mean, VIDEO_BACKGROUND), facts).toBeLessThan(60);
    expect(distance(probe.regions.body.mean, VIDEO_BACKGROUND), facts).toBeLessThan(60);
  });
});

test.describe('cancelling the video of a take (seeded take)', () => {
  test('stops the making at once, so that a new one can start, and shares nothing when the video would have been finished', async ({ page }) => {
    test.setTimeout(120_000);
    await seedStore(page, seededLibrary());
    await openFromSettings(page, 'free', 'result-audio');
    const scope = '.result-page';
    const progress = page.locator(`${scope} [data-take-share-progress]`);

    // The take is 3 s and the end card 1.5 s: the video would have been finished 4.5 s after the press.
    await page.locator(`${scope} [data-action="take-share"]`).click();
    await expect(progress).toBeVisible();
    await page.waitForTimeout(500);
    await page.locator(`${scope} [data-action="take-share-cancel"]`).click();
    await expect(page.locator(`${scope} [data-action="take-share"]`)).toBeVisible();

    // A cancelled making has ended: pressing again starts a new one without waiting for the old one to wind down.
    await page.locator(`${scope} [data-action="take-share"]`).click();
    await expect(progress).toBeVisible({ timeout: 1_000 });
    await page.waitForTimeout(500);
    await page.locator(`${scope} [data-action="take-share-cancel"]`).click();
    await expect(page.locator(`${scope} [data-action="take-share"]`)).toBeVisible();

    await page.waitForTimeout(6_000);
    expect(await page.evaluate(() => window.__shared.length)).toBe(0);
    await expect(page.locator(`${scope} [data-take-share-status]`)).toHaveText('');
    await expect(page.locator(`${scope} [data-action="take-share"]`)).toBeEnabled();
  });
});

/** What is wrong with the progress row of a making: more than one line, a cut text, a page that scrolls, a box that does not end above the bar. */
async function makingProblems(page, locale) {
  const row = await page.evaluate(() => {
    const progress = document.querySelector('[data-take-share-progress]');
    const cancel = document.querySelector('[data-action="take-share-cancel"]');
    const range = document.createRange();
    range.selectNodeContents(progress);
    const lineTops = new Set(Array.from(range.getClientRects()).filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top)));
    const progressBox = progress.getBoundingClientRect();
    const cancelBox = cancel.getBoundingClientRect();
    return {
      text: progress.textContent.trim(),
      lines: lineTops.size,
      cut: progress.scrollWidth > progress.clientWidth + 1,
      sameRow: Math.abs((progressBox.top + progressBox.bottom) / 2 - (cancelBox.top + cancelBox.bottom) / 2) < 4,
      cancelInside: cancelBox.right <= innerWidth + 0.5 && cancelBox.left >= -0.5,
      cancelLines: new Set(Array.from((() => { const r = document.createRange(); r.selectNodeContents(cancel); return r.getClientRects(); })()).filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top))).size,
      pageScroll: document.scrollingElement.scrollHeight - innerHeight,
      pageWide: document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth
    };
  });
  const [prefix, suffix] = takeShareCopy(locale).making(777).split('777');
  const problems = [];
  if (!row.text.startsWith(prefix) || !row.text.endsWith(suffix)) {
    problems.push(`the progress says "${row.text}", not "${takeShareCopy(locale).making(0)}"`);
  }
  if (row.lines !== 1 || row.cancelLines !== 1) {
    problems.push(`the progress takes ${row.lines} lines and the cancel button ${row.cancelLines}`);
  }
  if (row.cut) {
    problems.push('the progress text is cut');
  }
  if (!row.sameRow || !row.cancelInside) {
    problems.push(`the progress and the cancel button are not on one row inside the screen: ${JSON.stringify(row)}`);
  }
  if (row.pageScroll > 0.5 || row.pageWide > 0) {
    problems.push(`the page scrolls: ${row.pageScroll} px high, ${row.pageWide} px wide`);
  }
  return problems;
}

test.describe('the making at 320 px in six languages (seeded take over a minute, and a real take on the sheet)', () => {
  for (const [locale, languages] of LOCALES) {
    test(`keeps the progress and cancel on one line on the past take screen in ${locale}, the first-minute line included, and the page in the screen`, async ({ page }) => {
      test.setTimeout(120_000);
      await page.addInitScript((value) => {
        Object.defineProperty(navigator, 'languages', { configurable: true, get: () => value });
      }, languages);
      await seedStore(page, seededLibrary());
      await page.setViewportSize({ width: 320, height: 700 });
      await page.goto('/');
      await page.locator('[data-action="open-settings"]').first().click();
      await page.locator('[data-action="open-saved-recording"][data-recording-id="long"]').click();
      await expect(currentView(page)).toHaveAttribute('data-view', 'take-review');
      await entrancesEnded(page);
      const scope = '[data-take-review-screen]';
      await page.locator(`${scope} [data-take-share]`).scrollIntoViewIfNeeded();
      const note = page.locator(`${scope} [data-take-share-note]`);
      await expect(note).toHaveText(takeShareCopy(locale).firstMinuteOnly);
      expect(await note.evaluate((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return new Set(Array.from(range.getClientRects()).filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top))).size;
      })).toBe(1);
      const idleLabel = await page.locator(`${scope} [data-action="take-share"]`).textContent();
      expect(idleLabel).toBe(shareCopy(locale).shareAction);

      await page.locator(`${scope} [data-action="take-share"]`).click();
      await expect(page.locator(`${scope} [data-take-share-progress]`)).toBeVisible();
      await page.locator(`${scope} [data-take-share]`).scrollIntoViewIfNeeded();
      const problems = await makingProblems(page, locale);

      // The bottom gap: the box of the result ends above the system bar, and the end of its content is reachable above it.
      await setBottomInset(page, 24);
      const gap = await page.evaluate(() => {
        const box = document.querySelector('[data-result-scroll]');
        box.scrollTop = box.scrollHeight;
        const block = document.querySelector('[data-take-share]');
        return { boxBottom: box.getBoundingClientRect().bottom, blockBottom: block.getBoundingClientRect().bottom, innerHeight };
      });
      if (gap.boxBottom > gap.innerHeight - 24 + 0.5) {
        problems.push(`the result box ends at ${gap.boxBottom}, below the system bar at ${gap.innerHeight - 24}`);
      }
      if (gap.blockBottom > gap.boxBottom + 0.5) {
        problems.push(`the share block ends at ${gap.blockBottom}, below the box at ${gap.boxBottom}`);
      }
      expect(problems).toEqual([]);

      await page.locator(`${scope} [data-action="take-share-cancel"]`).click();
      await expect(page.locator(`${scope} [data-action="take-share"]`)).toBeVisible();
      await expect(page.locator(`${scope} [data-take-share-status]`)).toHaveText('');
      await page.waitForTimeout(300);
      expect(await page.evaluate(() => window.__shared.length)).toBe(0);
    });

    test(`keeps the progress and cancel on one line on the result sheet of a recorded take in ${locale}, with the bottom gap`, async ({ page }) => {
      test.setTimeout(120_000);
      await page.addInitScript((value) => {
        Object.defineProperty(navigator, 'languages', { configurable: true, get: () => value });
      }, languages);
      await seedStore(page, {});
      await page.setViewportSize({ width: 320, height: 700 });
      await page.goto('/');
      await page.locator('[data-song-file-input]').setInputFiles({ name: 'tone.wav', mimeType: 'audio/wav', buffer: createWav(3, 220, 8_000) });
      await expect(page.locator('[data-practice-screen]')).toBeVisible();
      await expect(page.locator('[data-microphone-gate]')).toHaveCount(0, { timeout: 15_000 });
      await expect(playButton(page)).toBeEnabled();
      await expect.poll(() => page.evaluate(() => new Promise((resolve, reject) => {
        const request = indexedDB.open('vocal-practice-helper');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const all = request.result.transaction('templates', 'readonly').objectStore('templates').getAll();
          all.onerror = () => reject(all.error);
          all.onsuccess = () => {
            request.result.close();
            resolve(all.result.some((template) => template.type === 'song' && (template.referencePitches ?? []).length > 0));
          };
        };
      })), { timeout: 20_000 }).toBe(true);
      await recordButton(page).click();
      await page.locator('[data-action="confirm-start-recording"]').click();
      await expect(recordButton(page)).toHaveAttribute('data-recording-state', 'on');
      await playButton(page).click();
      await expect(recordButton(page)).toHaveAttribute('data-recording-state', 'take-recording', { timeout: 15_000 });
      await expect(recordButton(page)).toHaveAttribute('data-recording-state', 'on', { timeout: 30_000 });
      await playButton(page).click();
      await expect(sheet(page)).toBeVisible({ timeout: 30_000 });
      await entrancesEnded(page);
      const scope = '[data-sheet="take-review"]';
      await expect(page.locator(`${scope} [data-action="take-share"]`)).toHaveText(shareCopy(locale).shareAction);
      // A take of a few seconds has no first-minute line (the unit tests cover the sheet over 60 s: no helper records one that long).
      await expect(page.locator(`${scope} [data-take-share-note]`)).toHaveCount(0);

      await page.locator(`${scope} [data-action="take-share"]`).click();
      await expect(page.locator(`${scope} [data-take-share-progress]`)).toBeVisible();
      await page.locator(`${scope} [data-take-share]`).scrollIntoViewIfNeeded();
      const problems = [
        ...await makingProblems(page, locale),
        ...await bottomGapProblems(page, '[data-sheet-layer="take-review"] .bottom-sheet', 24, 0, { buttons: false })
      ];
      expect(problems).toEqual([]);

      await page.locator(`${scope} [data-action="take-share-cancel"]`).click();
      await expect(page.locator(`${scope} [data-action="take-share"]`)).toBeVisible();
      await expect(page.locator(`${scope} [data-take-share-status]`)).toHaveText('');
      await page.waitForTimeout(300);
      expect(await page.evaluate(() => window.__shared.length)).toBe(0);
    });
  }
});
