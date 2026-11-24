// @vitest-environment jsdom

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PitchTarget } from '../../src/audio/pitch';
import type { AppLocale } from '../../src/i18n/catalog';
import type { ReferencePitchEvent } from '../../src/practice/reference-pitch';
import type { LocalRecording, PracticeTemplate } from '../../src/storage/local-store';
import { recordedPitchReview, renderApp as renderProductionApp, type LivePitchView } from '../../src/ui/app';
import { advancePitchViewport, createPitchViewport, midiToNote, noteToMidi, type PitchViewport } from '../../src/ui/pitch-chart';

interface GoldenFixture {
  samples: LivePitchView[];
  viewports: PitchViewport[];
  curveMarkup: string;
}

// Generated from the base implementation by fixtures/result-review-golden/generate.ts.
const GOLDEN = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures/result-review-golden/golden.json'), 'utf8')
) as Record<string, GoldenFixture>;

const HANGUL = /[ㄱ-ㅎㅏ-ㅣ가-힣]/;
const LOCALES = ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const satisfies readonly AppLocale[];
const KOREAN_NATURAL_NAMES = ['도', '레', '미', '파', '솔', '라', '시'];
const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const C4_TO_C5 = ['C4', 'D4', 'E4', 'F4', 'G4', 'A4', 'B4', 'C5'];
const D4_TO_D5 = ['D4', 'E4', 'F4', 'G4', 'A4', 'B4', 'C5', 'D5'];

// Redesign §5-2: a Korean screen names a note "2옥 레 · D4" by default (Korean octave = scientific octave − 2);
// every other locale uses only the scientific name.
function expectedAxis(locale: AppLocale, notes: readonly string[]): string[] {
  return notes.map((note) => (locale === 'ko'
    ? `${Number(note.slice(1)) - 2}옥 ${KOREAN_NATURAL_NAMES[LETTERS.indexOf(note[0])]} · ${note}`
    : note));
}

function createTemplate(overrides: Partial<PracticeTemplate> = {}): PracticeTemplate {
  return {
    id: 'template-1',
    name: 'Chorus',
    type: 'song',
    source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 180, sizeBytes: 10, decodeStatus: 'ready', blobKey: 'template-1:source' },
    segment: { startSec: 0, endSec: 60, sourceDurationSec: 180 },
    semitoneShift: 0,
    loopCount: 3,
    restSeconds: 2,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  };
}

function renderApp(root: HTMLElement, options: Parameters<typeof renderProductionApp>[1] = {}) {
  return renderProductionApp(root, { onStartPitchMonitor: () => undefined, ...options });
}

function voiced(timestampMs: number, note: string, extra: Partial<LivePitchView> = {}): LivePitchView {
  return { timestampMs, note, cents: 0, confidence: 0.92, voiced: true, ...extra };
}

function unvoiced(timestampMs: number, extra: Partial<LivePitchView> = {}): LivePitchView {
  return { timestampMs, note: '—', cents: 0, confidence: 0, voiced: false, ...extra };
}

/** Reports voiced frames of one note every `stepMs` from `fromMs` to `toMs` (both inclusive). */
function hold(
  app: { setLivePitch(pitch: LivePitchView): void },
  fromMs: number,
  toMs: number,
  note: string,
  cents: number,
  target?: PitchTarget | null,
  extra: Partial<LivePitchView> = {},
  stepMs = 50
): void {
  for (let timestampMs = fromMs; timestampMs <= toMs; timestampMs += stepMs) {
    app.setLivePitch(voiced(timestampMs, note, { cents, target, ...extra }));
  }
}

/** A voiced frame at a fractional MIDI pitch, spelled as the detector does: the nearest note and its cents. */
function voicedAt(timestampMs: number, midi: number, target: PitchTarget): LivePitchView {
  const nearest = Math.round(midi);
  return voiced(timestampMs, midiToNote(nearest), { cents: (midi - nearest) * 100, target });
}

function axisLabels(root: ParentNode, axisSelector: string): string[] {
  return Array.from(root.querySelectorAll(`${axisSelector} [data-pitch-octave-label]`)).map((label) => label.textContent ?? '');
}

/** The text the practice high note output shows for a white key: the screen's note name in the default notation. */
function fixedHighestText(midi: number, locale: AppLocale = 'ko'): string {
  return expectedAxis(locale, [midiToNote(midi)])[0];
}

/** Steps the practice high note with the - and + buttons until it is the note, and fails if it cannot get there. */
function selectFixedHighest(root: HTMLElement, midi: number, locale: AppLocale = 'ko'): void {
  const output = (): string => root.querySelector('[data-pitch-viewport-highest]')?.textContent ?? '';
  const press = (action: 'viewport-highest-down' | 'viewport-highest-up'): void => {
    const stepper = root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`);
    if (!stepper || stepper.disabled) {
      throw new Error(`The ${action} button is unavailable.`);
    }
    stepper.click();
  };
  const expected = fixedHighestText(midi, locale);
  if (root.querySelector<HTMLButtonElement>('[data-action="viewport-highest-auto"]')?.disabled) {
    press('viewport-highest-up');
  }
  for (let presses = 0; presses < 30 && output() !== expected; presses += 1) {
    const current = noteToMidi(/[A-G]\d$/.exec(output())?.[0] ?? '');
    if (current === null) {
      throw new Error(`The practice high note shows "${output()}", not a note name.`);
    }
    press(current > midi ? 'viewport-highest-down' : 'viewport-highest-up');
  }
  expect(output()).toBe(expected);
}

function click(root: HTMLElement, selector: string): void {
  const button = root.querySelector<HTMLElement>(selector);
  if (!button) {
    throw new Error(`Missing control ${selector}`);
  }
  button.click();
}

function laneGeometry(root: HTMLElement): { x1: number; y: number; x2: number } {
  const d = root.querySelector('path[data-target-lane]')?.getAttribute('d') ?? '';
  const matched = /^M\s*([\d.]+)\s+([\d.]+)\s*H\s*([\d.]+)$/.exec(d);
  if (!matched) {
    throw new Error(`Target lane is not a horizontal line: "${d}"`);
  }
  return { x1: Number(matched[1]), y: Number(matched[2]), x2: Number(matched[3]) };
}

// The lane box before layout is 360×320 px (jsdom has none). Its plotting area leaves 66 px at the left for the
// Korean axis names with the scientific name ("2옥 도 · C4"), 8 px at the right and 12 px above and below.
const KOREAN_BOTH_PLOT = { x1: 66, x2: 352, top: 12, bottom: 308 };

/** The height of a note in that plot for a one-octave viewport from lowMidi. */
function plotY(midi: number, lowMidi: number): number {
  return KOREAN_BOTH_PLOT.bottom - ((KOREAN_BOTH_PLOT.bottom - KOREAN_BOTH_PLOT.top) * (midi - lowMidi)) / 12;
}

// The lane's plotting area spans the semitone lines of its axis; a note sits on its own line.
function plotEdges(root: HTMLElement): { x1: number; x2: number } {
  const tick = root.querySelector('[data-pitch-axis] [data-pitch-semitone-tick]');
  return { x1: Number(tick?.getAttribute('x1')), x2: Number(tick?.getAttribute('x2')) };
}

function noteLineY(root: HTMLElement, midi: number): number {
  const tick = root.querySelector(`[data-pitch-axis] [data-pitch-semitone-tick="${midi}"]`);
  if (!tick) {
    throw new Error(`The axis has no line for MIDI ${midi}.`);
  }
  return Number(tick.getAttribute('y1'));
}

function latestCurvePointY(root: HTMLElement): number {
  const circles = Array.from(root.querySelectorAll('[data-live-curve] circle'));
  const latest = circles.reduce<Element | null>((best, circle) => (
    !best || Number(circle.getAttribute('cx')) > Number(best.getAttribute('cx')) ? circle : best
  ), null);
  if (!latest) {
    throw new Error('No single-point curve sample is drawn.');
  }
  return Number(latest.getAttribute('cy'));
}

function snapshot(root: HTMLElement) {
  return {
    note: root.querySelector('[data-live-note]')?.textContent,
    status: root.querySelector('[data-live-status]')?.textContent,
    curve: root.querySelector('[data-live-curve]')?.innerHTML,
    reference: root.querySelector('[data-reference-curve]')?.innerHTML,
    low: root.querySelector('[data-pitch-low]')?.textContent,
    high: root.querySelector('[data-pitch-high]')?.textContent
  };
}

function createRecording(pitchSamples: LocalRecording['pitchSamples']): LocalRecording {
  return {
    id: 'recording-review', templateId: 'template-1', mimeType: 'audio/webm;codecs=opus', hasVideo: false,
    width: null, height: null, frameRate: null, audioBitrate: 128_000, durationMs: 1_000, createdAt: 1,
    isFinal: true, blob: new Blob(['local'], { type: 'audio/webm;codecs=opus' }), pitchSamples
  };
}

// Elements each counted Array.prototype call copies (slice, map, filter result),
// scans (indexOf up to the match, or the whole array) or shifts (unshift).
type ArrayWorkMeasure = (array: readonly unknown[], args: readonly unknown[], result: unknown) => number;
const COUNTED_ARRAY_WORK: Readonly<Record<string, ArrayWorkMeasure>> = {
  slice: (_array, _args, result) => (result as unknown[]).length,
  map: (array) => array.length,
  filter: (array) => array.length,
  indexOf: (array, _args, result) => (result === -1 ? array.length : (result as number) + 1),
  unshift: (array, args) => array.length - args.length
};
// The linear review measured 246 735 elements (about 41.1 per sample) at 6 000
// samples; a per-sample prefix copy, search or iteration costs about n²/2.
const REVIEW_ARRAY_WORK_PER_SAMPLE = 50;

// Also counts every element an array iterator yields, so for...of loops,
// spreads and Array.from copies are counted too.
function countArrayElementWork(run: () => void): number {
  const prototype = Array.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
  const originals = new Map<string, (...args: unknown[]) => unknown>();
  const originalIterator = Array.prototype[Symbol.iterator];
  let elements = 0;
  try {
    for (const [name, measure] of Object.entries(COUNTED_ARRAY_WORK)) {
      const original = prototype[name];
      originals.set(name, original);
      prototype[name] = function countedArrayCall(this: unknown[], ...args: unknown[]) {
        const result = original.apply(this, args);
        elements += measure(this, args, result);
        return result;
      };
    }
    Array.prototype[Symbol.iterator] = function countedArrayIterator(this: unknown[]) {
      const iterator = originalIterator.call(this);
      const counted = {
        next: () => {
          const step = iterator.next();
          elements += step.done ? 0 : 1;
          return step;
        },
        [Symbol.iterator]: () => counted
      };
      return counted as unknown as ReturnType<typeof originalIterator>;
    };
    run();
  } finally {
    Array.prototype[Symbol.iterator] = originalIterator;
    originals.forEach((original, name) => {
      prototype[name] = original;
    });
  }
  return elements;
}

const REFERENCE: ReferencePitchEvent[] = [
  { timeSec: 0, midi: 64, origin: 'analysis', confidence: 0.9 },
  { timeSec: 0.2, midi: 67, origin: 'analysis', confidence: 0.9 },
  { timeSec: 0.4, midi: 65, origin: 'analysis', confidence: 0.9 }
];

describe('practice pitch display', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.append(root);
  });

  afterEach(() => {
    root.remove();
    vi.unstubAllGlobals();
  });

  // A saved warm-up opens from the "목 풀기" group of My songs (redesign §6 R4).
  async function openWarmupPractice() {
    const warmup = createTemplate({ type: 'warmup', name: 'Scale' });
    const app = renderApp(root, { onOpenTemplate: async () => warmup });
    vi.stubGlobal('scrollTo', vi.fn());
    app.setTemplates([warmup]);
    click(root, '[data-action="open-my-songs"]');
    click(root, `[data-warmup-row="${warmup.id}"] [data-action="open-template"]`);
    await vi.waitFor(() => expect(root.querySelector('[data-target-note]')).not.toBeNull());
    return app;
  }

  async function openReferencePractice(referencePitches: readonly ReferencePitchEvent[] = REFERENCE, options: Parameters<typeof renderApp>[1] = {}) {
    const saved = createTemplate({ referencePitches: referencePitches as ReferencePitchEvent[] });
    const app = renderApp(root, { onOpenTemplate: async () => saved, ...options });
    app.setTemplates([saved]);
    click(root, '[data-template-id="template-1"]');
    await vi.waitFor(() => expect(root.querySelector('[data-reference-curve]')).not.toBeNull());
    return app;
  }

  describe('warm-up target lane', () => {
    it('draws the target lane at the live-curve height across the curve width and follows an automatic move', async () => {
      const app = await openWarmupPractice();
      app.setWarmupTargetNote('E4');
      app.setLivePitch(voiced(0, 'E4'));

      expect(laneGeometry(root)).toEqual({ ...plotEdges(root), y: latestCurvePointY(root) });
      expect(laneGeometry(root).y).toBe(noteLineY(root, 64));
      expect(plotEdges(root)).toEqual({ x1: KOREAN_BOTH_PLOT.x1, x2: KOREAN_BOTH_PLOT.x2 });
      expect(laneGeometry(root).y).toBeCloseTo(plotY(64, 60), 1);

      [100, 200, 300, 400].forEach((timestampMs) => app.setLivePitch(voiced(timestampMs, 'C5')));
      expect(axisLabels(root, '[data-pitch-axis]')).toEqual(expectedAxis('ko', D4_TO_D5));
      expect(laneGeometry(root).y).toBe(noteLineY(root, 64));
      expect(laneGeometry(root).y).toBeCloseTo(plotY(64, 62), 1);
      app.setLivePitch(voiced(500, 'E4'));

      expect(laneGeometry(root)).toEqual({ ...plotEdges(root), y: latestCurvePointY(root) });
    });

    it('follows a fixed-highest switch and becomes a directional edge marker outside the window', async () => {
      const app = await openWarmupPractice();
      app.setWarmupTargetNote('E4');

      selectFixedHighest(root, 74);
      app.setLivePitch(voiced(0, 'E4'));
      expect(laneGeometry(root)).toEqual({ ...plotEdges(root), y: latestCurvePointY(root) });
      expect(laneGeometry(root).y).toBe(noteLineY(root, 64));

      selectFixedHighest(root, 79);
      const marker = root.querySelector('[data-target-lane]');
      expect(marker?.tagName.toLowerCase()).toBe('polygon');
      expect(marker?.getAttribute('data-target-edge')).toBe('below');
      expect(root.querySelector('path[data-target-lane]')).toBeNull();

      selectFixedHighest(root, 60);
      expect(root.querySelector('[data-target-lane]')?.getAttribute('data-target-edge')).toBe('above');
    });

    it('projects a target set after a fixed-highest switch with that viewport', async () => {
      const app = await openWarmupPractice();
      selectFixedHighest(root, 79);

      app.setWarmupTargetNote('A4');
      expect(laneGeometry(root)).toEqual({ ...plotEdges(root), y: noteLineY(root, 69) });
      app.setLivePitch(voiced(0, 'A4'));

      expect(laneGeometry(root)).toEqual({ ...plotEdges(root), y: latestCurvePointY(root) });
    });

    it('projects a target set after an automatic move with the moved viewport', async () => {
      const app = await openWarmupPractice();
      [0, 100, 200, 300].forEach((timestampMs) => app.setLivePitch(voiced(timestampMs, 'C5')));
      expect(axisLabels(root, '[data-pitch-axis]')).toEqual(expectedAxis('ko', D4_TO_D5));

      app.setWarmupTargetNote('A4');
      expect(laneGeometry(root)).toEqual({ ...plotEdges(root), y: noteLineY(root, 69) });
      app.setLivePitch(unvoiced(350));
      app.setLivePitch(voiced(400, 'A4'));

      expect(laneGeometry(root)).toEqual({ ...plotEdges(root), y: latestCurvePointY(root) });
    });

    it('keeps targets exactly at the lowest and highest chart notes inside the window, like the curve', async () => {
      const app = await openWarmupPractice();
      selectFixedHighest(root, 72);

      app.setWarmupTargetNote('C4');
      app.setLivePitch(voiced(0, 'C4'));
      expect(laneGeometry(root)).toEqual({ ...plotEdges(root), y: latestCurvePointY(root) });
      expect(laneGeometry(root).y).toBe(noteLineY(root, 60));
      expect(laneGeometry(root)).toEqual({ x1: KOREAN_BOTH_PLOT.x1, y: KOREAN_BOTH_PLOT.bottom, x2: KOREAN_BOTH_PLOT.x2 });

      app.setWarmupTargetNote('C5');
      app.setLivePitch(voiced(1_000, 'C5'));
      expect(laneGeometry(root)).toEqual({ ...plotEdges(root), y: latestCurvePointY(root) });
      expect(laneGeometry(root).y).toBe(noteLineY(root, 72));
      expect(laneGeometry(root)).toEqual({ x1: KOREAN_BOTH_PLOT.x1, y: KOREAN_BOTH_PLOT.top, x2: KOREAN_BOTH_PLOT.x2 });

      app.setWarmupTargetNote('B3');
      expect(root.querySelector('[data-target-lane]')?.getAttribute('data-target-edge')).toBe('below');
      app.setWarmupTargetNote('D5');
      expect(root.querySelector('[data-target-lane]')?.getAttribute('data-target-edge')).toBe('above');
    });

    it('draws neither a lane nor a marker without a target note', async () => {
      const app = await openWarmupPractice();
      app.setWarmupTargetNote('E4');
      expect(root.querySelector('[data-target-lane]')).not.toBeNull();

      app.setWarmupTargetNote(null);

      expect(root.querySelector('[data-target-lane]')).toBeNull();
      expect(root.querySelector('[data-target-edge]')).toBeNull();
    });
  });

  describe('re-rendering while the microphone reports pitch', () => {
    // Redesign §5-3 "큰 현재 음 붙잡기": the big note changes only after a note lasts 0.25 s, so G4 is held to 450 ms
    // to be the shown note.
    function feedVoicedFrames(app: ReturnType<typeof renderApp>): void {
      app.setLivePitch(voiced(0, 'E4', { sourceTimeSec: 0, cents: 20 }));
      app.setLivePitch(voiced(100, 'F4', { sourceTimeSec: 0.1, cents: 20 }));
      app.setLivePitch(voiced(200, 'G4', { sourceTimeSec: 0.25, cents: 20 }));
      app.setLivePitch(voiced(450, 'G4', { sourceTimeSec: 0.5, cents: 20 }));
    }

    it('keeps the latest note, status, curve and reference line when recording starts', async () => {
      const app = await openReferencePractice(REFERENCE, { onToggleRecording: async () => true });
      feedVoicedFrames(app);
      const before = snapshot(root);
      expect(before.note).toBe('2옥 솔 · G4');
      // Redesign §5-3 R1-2: a voiced frame without a target shows no status, unlike the empty state's waiting one.
      expect(before.status).toBe('');
      expect(before.reference).toContain('<path');

      click(root, '[data-action="toggle-recording"]');
      expect(snapshot(root)).toEqual(before);
      click(root, '[data-action="confirm-start-recording"]');

      expect(snapshot(root)).toEqual(before);
    });

    it('keeps the latest pitch display when the recording mode changes', async () => {
      const app = await openReferencePractice();
      feedVoicedFrames(app);
      const before = snapshot(root);

      click(root, '[data-action="set-recording-mode"][data-recording-mode="camera"]');

      expect(root.querySelector('[data-recording-mode="camera"]')?.getAttribute('aria-pressed')).toBe('true');
      expect(snapshot(root)).toEqual(before);
    });

    it('keeps the latest pitch display when key and tempo availability changes', async () => {
      const app = await openReferencePractice();
      feedVoicedFrames(app);
      const before = snapshot(root);

      app.setPitchShiftCapability({ enabled: false, reason: 'render-failed', standardPlaybackEnabled: true });

      expect(root.querySelector<HTMLButtonElement>('[data-action="shift-up"]')?.disabled).toBe(true);
      expect(snapshot(root)).toEqual(before);
    });

    it('keeps the note and status and re-projects the same samples when the fixed highest note changes', async () => {
      const app = await openReferencePractice();
      feedVoicedFrames(app);
      const before = snapshot(root);

      selectFixedHighest(root, 77);
      const after = snapshot(root);

      expect({ note: after.note, status: after.status, low: after.low, high: after.high }).toEqual({
        note: before.note, status: before.status, low: before.low, high: before.high
      });
      expect(after.curve).not.toBe(before.curve);
      const fresh = document.createElement('div');
      document.body.append(fresh);
      const saved = createTemplate({ referencePitches: REFERENCE });
      const freshApp = renderApp(fresh, { onOpenTemplate: async () => saved });
      freshApp.setTemplates([saved]);
      fresh.querySelector<HTMLElement>('[data-template-id="template-1"]')?.click();
      await vi.waitFor(() => expect(fresh.querySelector('[data-reference-curve]')).not.toBeNull());
      selectFixedHighest(fresh, 77);
      feedVoicedFrames(freshApp);

      expect(after.curve).toBe(fresh.querySelector('[data-live-curve]')?.innerHTML);
      expect(after.reference).toBe(fresh.querySelector('[data-reference-curve]')?.innerHTML);
      fresh.remove();
    });

    it('restores an unvoiced latest status instead of a voiced one or the empty default', async () => {
      const app = await openReferencePractice();
      feedVoicedFrames(app);
      // 0.5 s after the last voiced frame, so the held note lets go (§5-3 "큰 현재 음 붙잡기").
      app.setLivePitch(unvoiced(950, { sourceTimeSec: 0.95, inputLevel: 0.2 }));
      const before = snapshot(root);
      expect(before.note).toBe('감지 전');
      expect(before.status).toBe('음높이 분석 중');

      click(root, '[data-action="set-recording-mode"][data-recording-mode="camera"]');

      expect(snapshot(root)).toEqual(before);
    });

    it('shows the empty defaults on a re-render before any sample arrives', () => {
      const app = renderApp(root);
      app.navigate('practice');

      click(root, '[data-action="set-recording-mode"][data-recording-mode="camera"]');

      expect(snapshot(root)).toMatchObject({ note: '감지 전', status: '입력 대기', curve: '', low: '—', high: '—' });
    });

    it('writes the held note and status again on a redraw during a short unvoiced gap', async () => {
      const app = await openReferencePractice();
      feedVoicedFrames(app);
      app.setLivePitch(unvoiced(600, { sourceTimeSec: 0.6, inputLevel: 0.2 }));
      const before = snapshot(root);
      expect(before.note).toBe('2옥 솔 · G4');
      expect(before.status).toBe('');

      click(root, '[data-action="set-recording-mode"][data-recording-mode="camera"]');

      expect(snapshot(root)).toEqual(before);
    });

    it('clears to the empty state on a second practice run until the next detected frame', async () => {
      const app = await openReferencePractice();
      feedVoicedFrames(app);
      app.setPlaybackState('playing');
      expect(snapshot(root).note).toBe('2옥 솔 · G4');

      app.setPlaybackState('idle');
      app.setPlaybackState('playing');

      expect(snapshot(root)).toMatchObject({ note: '감지 전', status: '입력 대기', curve: '', reference: '', low: '—', high: '—' });
      app.setLivePitch(voiced(5_000, 'A4', { sourceTimeSec: 0.1 }));
      expect(snapshot(root).note).toBe('2옥 라 · A4');
      expect(snapshot(root).status).toBe('');
      expect(root.querySelector('[data-live-curve] circle')).not.toBeNull();
    });

    it('clears only the curve and latest note on a microphone retry, keeping the range summary and automatic viewport', () => {
      let reportFailure: ((error: unknown) => void) | undefined;
      const app = renderApp(root, { onStartPitchMonitor: (onFailure) => { reportFailure = onFailure; } });
      app.navigate('practice');
      [0, 100, 200, 300].forEach((timestampMs) => app.setLivePitch(voiced(timestampMs, 'C5')));
      app.setLivePitch(voiced(400, 'G4'));
      expect(axisLabels(root, '[data-pitch-axis]')).toEqual(expectedAxis('ko', D4_TO_D5));

      reportFailure?.(new Error('runtime analysis failed'));
      click(root, '[data-action="retry-microphone"]');

      expect(root.querySelector('[data-microphone-gate]')).toBeNull();
      expect(snapshot(root)).toMatchObject({ note: '감지 전', status: '입력 대기', curve: '', low: '2옥 솔 · G4', high: '3옥 도 · C5' });
      expect(axisLabels(root, '[data-pitch-axis]')).toEqual(expectedAxis('ko', D4_TO_D5));
      app.setLivePitch(voiced(500, 'A4'));
      expect(snapshot(root).note).toBe('2옥 라 · A4');
      expect(root.querySelectorAll('[data-live-curve] circle')).toHaveLength(1);
    });

    it('keeps the fixed highest note across a microphone retry', () => {
      let reportFailure: ((error: unknown) => void) | undefined;
      const app = renderApp(root, { onStartPitchMonitor: (onFailure) => { reportFailure = onFailure; } });
      app.navigate('practice');
      selectFixedHighest(root, 72);
      app.setLivePitch(voiced(0, 'E4'));

      reportFailure?.(new Error('runtime analysis failed'));
      click(root, '[data-action="retry-microphone"]');

      expect(root.querySelector('[data-pitch-viewport-highest]')?.textContent).toBe(fixedHighestText(72));
      expect(axisLabels(root, '[data-pitch-axis]')).toEqual(expectedAxis('ko', C4_TO_C5));
      expect(snapshot(root)).toMatchObject({ note: '감지 전', curve: '' });
    });
  });

  // Redesign 2026-11 §5-3 "R1-2 구현 기준": with a target the pill names it and, once a stable 0.25 s gave one,
  // the four-step verdict held for 0.25 s; without a target it shows no status; the waiting and analysing
  // states stay (Practice feedback 4 and Target-note feedback 2 as amended).
  describe('the live verdict in the status pill (redesign §5-3 R1-2)', () => {
    const A4_WARMUP = { midi: 69, kind: 'warmup' } as const;
    const B4_WARMUP = { midi: 71, kind: 'warmup' } as const;

    function status(): string | null | undefined {
      return root.querySelector('[data-live-status]')?.textContent;
    }

    function practice() {
      const app = renderApp(root);
      app.navigate('practice');
      return app;
    }

    it.each([
      ['A4', 20, '2옥 라 · A4', '목표 2옥 라 · A4 · 맞아요'],
      ['A4', -20, '2옥 라 · A4', '목표 2옥 라 · A4 · 맞아요'],
      ['A4', 30, '2옥 라 · A4', '목표 2옥 라 · A4 · 살짝 높아요'],
      ['A4', -50, '2옥 라 · A4', '목표 2옥 라 · A4 · 살짝 낮아요'],
      ['A#4', -40, '2옥 라♯ · A♯4', '목표 2옥 라 · A4 · 반음쯤 높아요'],
      ['G#4', 0, '2옥 솔♯ · G♯4', '목표 2옥 라 · A4 · 반음쯤 낮아요'],
      ['B4', 0, '2옥 시 · B4', '목표 2옥 라 · A4 · 다른 음이에요'],
      ['A3', 0, '1옥 라 · A3', '목표 2옥 라 · A4 · 다른 음이에요']
    ] as const)('names the target alone until %s %i cents against A4 held 0.25 s, then says "%s" / "%s"', (note, cents, shownNote, expected) => {
      const app = practice();

      hold(app, 0, 200, note, cents, A4_WARMUP);
      expect(root.querySelector('[data-live-note]')?.textContent).toBe(shownNote);
      expect(status()).toBe('목표 2옥 라 · A4');
      hold(app, 250, 250, note, cents, A4_WARMUP);
      expect(status()).toBe(expected);
    });

    // Redesign §4 R1-6 판정 4단계 경계 and §5-3: past 150 cents the pill names the target note with "other note", on
    // either side, in every locale and under each Korean notation setting (§5-2). The 20/50/150 cent boundaries
    // themselves are pinned at the tracker in tests/practice/live-verdict.test.ts.
    it.each([
      ['ko', 'both', '목표 2옥 라 · A4 · 다른 음이에요'],
      ['ko', 'korean', '목표 2옥 라 · 다른 음이에요'],
      ['ko', 'scientific', '목표 A4 · 다른 음이에요'],
      ['en', 'both', 'Target A4 · other note'],
      ['en', 'korean', 'Target A4 · other note'],
      ['ja', 'both', '目標 A4 · 違う音です'],
      ['zh-CN', 'both', '目标 A4 · 是另一个音'],
      ['zh-TW', 'both', '目標 A4 · 是另一個音'],
      ['es', 'both', 'Objetivo A4 · otra nota']
    ] as const)('names the target past 150 cents above and below in %s with the %s notation', (locale, noteNotation, expected) => {
      for (const [note, cents] of [['B4', -49], ['G4', 49]] as const) {
        root.replaceChildren();
        const app = renderApp(root, { locale, languagePreference: locale, noteNotation });
        app.navigate('practice');

        // 151 cents above A4 (B4 − 49) and 151 cents below it (G4 + 49), held 0.25 s.
        hold(app, 0, 250, note, cents, A4_WARMUP);

        expect(status(), `${note} ${cents}`).toBe(expected);
        expect(status(), `${note} ${cents}`).not.toMatch(locale === 'ko' ? /[A-Za-z]{3,}/ : HANGUL);
        app.destroy();
      }
    });

    it('labels a song estimate target as the estimated reference', async () => {
      const app = await openReferencePractice();

      hold(app, 0, 250, 'E4', 30, { midi: 64, kind: 'estimate' }, { sourceTimeSec: 0 });

      expect(status()).toBe('추정 기준 2옥 미 · E4 · 살짝 높아요');
    });

    it('shows the note and an empty status for a voiced frame without a target, never a nearest-semitone word', () => {
      const app = practice();

      for (const [timestampMs, cents] of [[0, 0], [100, 20], [200, -20], [300, 5], [400, 30]] as const) {
        app.setLivePitch(voiced(timestampMs, 'A4', { cents, target: null }));
        expect(root.querySelector('[data-live-note]')?.textContent).toBe('2옥 라 · A4');
        expect(status()).toBe('');
      }
      app.setLivePitch(voiced(500, 'A4', { cents: 20 }));
      expect(status()).toBe('');
      expect(root.querySelector('[data-live-status]')).not.toBeNull();
    });

    // Redesign §5-3 "큰 현재 음 붙잡기" (owner feedback 18): the big note does not follow every frame.
    function note(): string | null | undefined {
      return root.querySelector('[data-live-note]')?.textContent;
    }

    it('keeps one big note while the voice wavers between two notes every frame', () => {
      const app = practice();
      const shown = new Set<string | null | undefined>();
      for (let index = 0; index < 30; index += 1) {
        app.setLivePitch(voiced(index * 20, index % 2 === 0 ? 'A4' : 'B4', { target: A4_WARMUP }));
        shown.add(note());
      }

      expect([...shown]).toEqual(['2옥 라 · A4']);
    });

    it('changes the big note once another note has lasted 0.25 s, not before', () => {
      const app = practice();
      app.setLivePitch(voiced(0, 'A4'));
      hold(app, 10, 210, 'B4', 0);
      expect(note()).toBe('2옥 라 · A4');
      app.setLivePitch(voiced(259.99, 'B4'));
      expect(note()).toBe('2옥 라 · A4');
      app.setLivePitch(voiced(260, 'B4'));

      expect(note()).toBe('2옥 시 · B4');
    });

    it('keeps the note and the pill through an unvoiced gap under 0.5 s, then shows none and the input state', () => {
      const app = practice();
      hold(app, 0, 300, 'A4', 0, A4_WARMUP);
      expect([note(), status()]).toEqual(['2옥 라 · A4', '목표 2옥 라 · A4 · 맞아요']);

      app.setLivePitch(unvoiced(500, { target: A4_WARMUP }));
      app.setLivePitch(unvoiced(799.99, { target: A4_WARMUP }));
      expect([note(), status()]).toEqual(['2옥 라 · A4', '목표 2옥 라 · A4 · 맞아요']);
      app.setLivePitch(unvoiced(800, { target: A4_WARMUP }));

      expect([note(), status()]).toEqual(['감지 전', '입력 대기']);
    });

    it('keeps the waiting and analysing statuses for an unvoiced frame with or without a target', () => {
      const app = practice();

      app.setLivePitch(unvoiced(0, { target: A4_WARMUP }));
      expect(status()).toBe('입력 대기');
      app.setLivePitch(unvoiced(100, { target: A4_WARMUP, inputLevel: 0.2 }));
      expect(status()).toBe('음높이 분석 중');
      app.setLivePitch(unvoiced(200, { inputLevel: 0.2 }));
      expect(status()).toBe('음높이 분석 중');
    });

    it('clears the verdict at an unvoiced frame, so the next voiced frame names the target alone', () => {
      const app = practice();
      hold(app, 0, 300, 'A4', 0, A4_WARMUP);
      expect(status()).toBe('목표 2옥 라 · A4 · 맞아요');

      // A gap under 0.5 s keeps the pill as the last voiced frame left it (§5-3 "큰 현재 음 붙잡기")...
      app.setLivePitch(unvoiced(350, { target: A4_WARMUP }));
      expect(status()).toBe('목표 2옥 라 · A4 · 맞아요');
      hold(app, 400, 400, 'A4', 0, A4_WARMUP);

      // ...but the verdict was cleared at it, so the next voiced frame names the target alone.
      expect(status()).toBe('목표 2옥 라 · A4');
    });

    it('keeps the shown verdict while a different one has not held 0.25 s', () => {
      const app = practice();
      hold(app, 0, 300, 'A4', 0, A4_WARMUP);

      // 210 ms on, the new frames alone make the 0.2 s average: a semitone high from 510 ms.
      hold(app, 510, 1_000, 'A#4', 0, A4_WARMUP, {}, 10);
      expect(status()).toBe('목표 2옥 라 · A4 · 맞아요');
      hold(app, 1_010, 1_010, 'A#4', 0, A4_WARMUP);

      expect(status()).toBe('목표 2옥 라 · A4 · 반음쯤 높아요');
    });

    it('rewrites the held verdict on a re-render and in a language chosen meanwhile without judging the latest frame again', async () => {
      const app = await openWarmupPractice();
      hold(app, 0, 300, 'A4', -30, A4_WARMUP);
      // A jump whose new verdict has not held yet: judged alone, this latest frame would be a semitone high.
      hold(app, 510, 600, 'A#4', 0, A4_WARMUP);
      const before = snapshot(root);
      expect(before.status).toBe('목표 2옥 라 · A4 · 살짝 낮아요');

      click(root, '[data-action="set-recording-mode"][data-recording-mode="camera"]');
      expect(snapshot(root)).toEqual(before);

      app.setLanguagePreference('en');
      expect(status()).toBe('Target A4 · a bit low');
    });

    it('clears the verdict at once when a new note becomes the target', () => {
      const app = practice();
      hold(app, 0, 300, 'B4', 0, A4_WARMUP);
      expect(status()).toBe('목표 2옥 라 · A4 · 다른 음이에요');

      hold(app, 350, 350, 'B4', 0, B4_WARMUP);
      expect(status()).toBe('목표 2옥 시 · B4');
      hold(app, 400, 600, 'B4', 0, B4_WARMUP);

      expect(status()).toBe('목표 2옥 시 · B4 · 맞아요');
    });

    it.each([
      [{ midi: 69, kind: 'warmup' }, { midi: 69, kind: 'estimate' }, '목표 2옥 라 · A4 · 맞아요', '추정 기준 2옥 라 · A4'],
      [{ midi: 69, kind: 'estimate' }, { midi: 69, kind: 'manual' }, '추정 기준 2옥 라 · A4 · 맞아요', '목표 2옥 라 · A4'],
      [{ midi: 69, kind: 'manual' }, { midi: 69, kind: 'warmup' }, '목표 2옥 라 · A4 · 맞아요', '목표 2옥 라 · A4']
    ] as const)('clears the verdict when a %j target becomes a %j one of the same note', (before, after, held, changed) => {
      const app = practice();
      hold(app, 0, 300, 'A4', 0, before);
      expect(status()).toBe(held);

      hold(app, 350, 350, 'A4', 0, after);

      expect(status()).toBe(changed);
    });

    it('keeps the verdict across a new pass at the same target note', async () => {
      const app = await openReferencePractice();
      const E4_ESTIMATE = { midi: 64, kind: 'estimate' } as const;
      hold(app, 0, 300, 'E4', 0, E4_ESTIMATE, { sourceTimeSec: 0 });
      expect(status()).toBe('추정 기준 2옥 미 · E4 · 맞아요');

      app.setPracticePass(2, 3);
      app.setReferenceSemitoneShift(0, 1);
      hold(app, 350, 350, 'E4', 0, E4_ESTIMATE, { sourceTimeSec: 0 });

      expect(status()).toBe('추정 기준 2옥 미 · E4 · 맞아요');
    });

    it('starts the verdict over when the pitch monitor starts again after a failure', () => {
      let reportFailure: ((error: unknown) => void) | undefined;
      const app = renderApp(root, { onStartPitchMonitor: (onFailure) => { reportFailure = onFailure; } });
      app.navigate('practice');
      hold(app, 0, 300, 'A4', 0, A4_WARMUP);

      reportFailure?.(new Error('runtime analysis failed'));
      click(root, '[data-action="retry-microphone"]');
      hold(app, 350, 550, 'A4', 0, A4_WARMUP);

      expect(status()).toBe('목표 2옥 라 · A4');
    });

    it('starts the verdict over when Practice stops and opens again', () => {
      const app = practice();
      hold(app, 0, 300, 'A4', 0, A4_WARMUP);

      app.navigate('home');
      app.navigate('practice');
      hold(app, 350, 550, 'A4', 0, A4_WARMUP);

      expect(status()).toBe('목표 2옥 라 · A4');
    });

    it('leaves a frame with the same or an earlier time out of the verdict', () => {
      const app = practice();
      hold(app, 0, 300, 'A4', 0, A4_WARMUP);

      app.setLivePitch(voiced(300, 'C5', { target: A4_WARMUP }));
      app.setLivePitch(unvoiced(250, { target: A4_WARMUP }));
      hold(app, 350, 350, 'A4', 0, A4_WARMUP);

      expect(status()).toBe('목표 2옥 라 · A4 · 맞아요');
    });
  });

  describe('the octave notice in the live status (Target-note feedback 2, redesign §9.5 and §5-3 R1-2)', () => {
    const A4_WARMUP = { midi: 69, kind: 'warmup' } as const;
    const BELOW = '목표 2옥 라 · A4 · 한 옥타브 아래로 부르고 있어요';
    const OTHER = '목표 2옥 라 · A4 · 다른 음이에요';

    function feedOctaveBelow(app: ReturnType<typeof renderApp>, fromMs: number, toMs: number): void {
      hold(app, fromMs, toMs, 'A3', 0, A4_WARMUP);
    }

    function status(): string | null | undefined {
      return root.querySelector('[data-live-status]')?.textContent;
    }

    it('says "other" until a pitch an octave below has lasted 0.5 s, then the octave notice until the average leaves the band', () => {
      const app = renderApp(root);
      app.navigate('practice');

      feedOctaveBelow(app, 0, 450);
      expect(status()).toBe(OTHER);
      feedOctaveBelow(app, 500, 500);
      expect(status()).toBe(BELOW);
      // The 0.2 s average of 350–550 ms is −960 cents: out of the band, and only a new segment for the verdict.
      app.setLivePitch(voiced(550, 'A4', { target: A4_WARMUP }));
      expect(status()).toBe(OTHER);
      hold(app, 600, 1_500, 'A4', 0, A4_WARMUP);
      expect(status()).toBe('목표 2옥 라 · A4 · 맞아요');
    });

    it('shows the octave-above notice for a pitch held an octave above the target', () => {
      const app = renderApp(root);
      app.navigate('practice');

      hold(app, 0, 500, 'A5', 40, A4_WARMUP);

      expect(status()).toBe('목표 2옥 라 · A4 · 한 옥타브 위로 부르고 있어요');
    });

    it('shows the octave notice for a ±60 cents vibrato around an octave above, measured on the 0.2 s average', () => {
      const app = renderApp(root);
      app.navigate('practice');

      for (let timestampMs = 0; timestampMs <= 800; timestampMs += 10) {
        // Frame by frame the deviation leaves the ±50 cents band around +1200; its 0.2 s average does not.
        app.setLivePitch(voicedAt(timestampMs, 69 + 12 + 0.6 * Math.sin((2 * Math.PI * 6 * timestampMs) / 1_000), A4_WARMUP));
      }

      expect(status()).toBe('목표 2옥 라 · A4 · 한 옥타브 위로 부르고 있어요');
    });

    it('keeps the octave notice through a re-render and words it in a language chosen meanwhile', async () => {
      const app = await openWarmupPractice();
      feedOctaveBelow(app, 0, 500);
      expect(status()).toBe(BELOW);

      click(root, '[data-action="set-recording-mode"][data-recording-mode="camera"]');
      expect(status()).toBe(BELOW);

      app.setLanguagePreference('en');
      expect(status()).toBe('Target A4 · an octave low');
    });

    it('keeps the octave notice and its count through a targeted voiced frame with the same or an earlier time', () => {
      const app = renderApp(root);
      app.navigate('practice');
      feedOctaveBelow(app, 0, 500);
      expect(status()).toBe(BELOW);

      // Judged, these on-pitch frames would end the octave run; left out, they change nothing.
      app.setLivePitch(voiced(500, 'A4', { target: A4_WARMUP }));
      expect(status()).toBe(BELOW);
      app.setLivePitch(voiced(450, 'A4', { target: A4_WARMUP }));
      expect(status()).toBe(BELOW);
      // Still the run that started at 0 ms: a restarted count would need 0.5 s before the notice came back.
      feedOctaveBelow(app, 550, 550);

      expect(status()).toBe(BELOW);
    });

    it('restarts the 0.5 s when the target changes mid-run', () => {
      const app = renderApp(root);
      app.navigate('practice');
      feedOctaveBelow(app, 0, 400);

      hold(app, 450, 800, 'A2', 0, { midi: 57, kind: 'warmup' });

      expect(status()).toBe('목표 1옥 라 · A3 · 다른 음이에요');
    });

    it('restarts the 0.5 s when the pitch monitor starts again after a failure', () => {
      let reportFailure: ((error: unknown) => void) | undefined;
      const app = renderApp(root, { onStartPitchMonitor: (onFailure) => { reportFailure = onFailure; } });
      app.navigate('practice');
      feedOctaveBelow(app, 0, 400);

      reportFailure?.(new Error('runtime analysis failed'));
      click(root, '[data-action="retry-microphone"]');
      feedOctaveBelow(app, 450, 800);

      expect(status()).toBe(OTHER);
    });

    it('restarts the 0.5 s when Practice stops and opens again', () => {
      const app = renderApp(root);
      app.navigate('practice');
      feedOctaveBelow(app, 0, 400);

      app.navigate('home');
      app.navigate('practice');
      feedOctaveBelow(app, 450, 800);

      expect(status()).toBe(OTHER);
    });
  });

  // Redesign 2026-11 §5-3 "R1-2 구현 기준": in the Practice lane a targeted frame within ±30 cents (0.2 s
  // average) is a green 5 px line, any other targeted frame an amber 3 px one, an untargeted frame keeps the
  // 4 px line; a run of another class starts at the last point of the run before it.
  describe('the live curve class by the smoothed deviation (redesign §5-3 R1-2)', () => {
    const A4_WARMUP = { midi: 69, kind: 'warmup' } as const;

    function curveElements(): { tag: string; curveClass: string | null; width: string | null; radius: string | null; d: string | null }[] {
      return Array.from(root.querySelectorAll('[data-live-curve] > *')).map((element) => ({
        tag: element.tagName.toLowerCase(),
        curveClass: element.getAttribute('data-curve-class'),
        width: element.getAttribute('stroke-width'),
        radius: element.getAttribute('r'),
        d: element.getAttribute('d')
      }));
    }

    function practice() {
      const app = renderApp(root);
      app.navigate('practice');
      return app;
    }

    it.each([
      [30, 'on', '5'], [-30, 'on', '5'], [0, 'on', '5'],
      [30.1, 'off', '3'], [-30.1, 'off', '3'], [45, 'off', '3']
    ] as const)('draws a held %f cents against the target as the %s class, %s px', (cents, curveClass, width) => {
      const app = practice();

      hold(app, 0, 300, 'A4', cents, A4_WARMUP);

      expect(curveElements()).toEqual([{ tag: 'path', curveClass, width, radius: null, d: expect.any(String) }]);
    });

    it('keeps the 4 px line for frames without a target', () => {
      const app = practice();

      [0, 50, 100].forEach((timestampMs) => app.setLivePitch(voiced(timestampMs, 'A4', { cents: 45 })));

      expect(curveElements()).toEqual([{ tag: 'path', curveClass: 'untargeted', width: '4', radius: null, d: expect.any(String) }]);
    });

    it('classes a frame by its 0.2 s average, not by its own deviation', () => {
      const app = practice();

      // +45 then −45 cents: each frame alone is amber; from the second frame their 0.2 s average is within 30.
      [0, 50, 100, 150].forEach((timestampMs, index) => app.setLivePitch(voiced(timestampMs, 'A4', { cents: index % 2 === 0 ? 45 : -45, target: A4_WARMUP })));

      expect(curveElements().map((element) => element.curveClass)).toEqual(['off', 'on']);
    });

    it('draws a frame repeated at one time at the class of the first one', () => {
      const app = practice();
      hold(app, 0, 300, 'A4', 0, A4_WARMUP);

      // Left out of the verdict, the repeated frame has no average; its own +45 cents would be amber.
      app.setLivePitch(voiced(300, 'A4', { cents: 45, target: A4_WARMUP }));

      expect(curveElements().map((element) => element.curveClass)).toEqual(['on']);
    });

    it('starts the run of another class at the last point of the run before it', () => {
      const app = practice();
      hold(app, 0, 300, 'A4', 0, A4_WARMUP);
      hold(app, 350, 700, 'A4', 45, A4_WARMUP);
      hold(app, 750, 900, 'A4', 45);

      const [on, off, untargeted] = curveElements();
      expect([on?.curveClass, off?.curveClass, untargeted?.curveClass]).toEqual(['on', 'off', 'untargeted']);
      const lastPoint = (d: string | null | undefined) => /([\d.]+ [\d.]+)$/.exec(d ?? '')?.[1];
      const firstPoint = (d: string | null | undefined) => /^M ([\d.]+ [\d.]+)/.exec(d ?? '')?.[1];
      expect(firstPoint(off?.d)).toBe(lastPoint(on?.d));
      expect(firstPoint(untargeted?.d)).toBe(lastPoint(off?.d));
    });

    it.each([
      [0, A4_WARMUP, 'on', '4'],
      [45, A4_WARMUP, 'off', '3'],
      [0, null, 'untargeted', '3.5']
    ] as const)('draws a single-frame %f cents segment as a dot of its class', (cents, target, curveClass, radius) => {
      const app = practice();

      app.setLivePitch(voiced(0, 'A4', { cents, target }));

      expect(curveElements()).toEqual([{ tag: 'circle', curveClass, width: null, radius, d: null }]);
    });

    it('draws a lone first frame of a class as its dot and the next run from that point', () => {
      const app = practice();
      app.setLivePitch(voiced(0, 'A4', { cents: 45 }));

      hold(app, 210, 400, 'A4', 0, A4_WARMUP);

      const [dot, line] = curveElements();
      expect([dot?.tag, dot?.curveClass, line?.tag, line?.curveClass]).toEqual(['circle', 'untargeted', 'path', 'on']);
      const circle = root.querySelector('[data-live-curve] circle');
      expect(/^M ([\d.]+ [\d.]+)/.exec(line?.d ?? '')?.[1]).toBe(`${circle?.getAttribute('cx')} ${circle?.getAttribute('cy')}`);
    });

    it('keeps the out-of-window triangles in the current colour, without a class', () => {
      const app = practice();
      selectFixedHighest(root, 72);

      hold(app, 0, 300, 'A5', 0, { midi: 81, kind: 'warmup' });

      const marker = root.querySelector('[data-live-curve] polygon[data-pitch-edge]');
      expect(marker?.getAttribute('fill')).toBe('currentColor');
      expect(root.querySelector('[data-live-curve] [data-curve-class]')).toBeNull();
    });

    it('leaves the result-page review curve without the Practice classes', () => {
      const review = recordedPitchReview([voiced(0, 'A4', { target: A4_WARMUP }), voiced(100, 'A4', { target: A4_WARMUP })]);

      expect(review.curveMarkup).not.toContain('data-curve-class');
      expect(review.curveMarkup).toContain('stroke-width="4"');
    });
  });

  describe('short automatic-analysis reference excursions (redesign §5-4, §9.6)', () => {
    // E4 every 0.15 s with one 0.15 s +12 semitone blip at 1.05 s.
    const BLIP_INDEX = 7;
    function reference(blipMidi: number | null): ReferencePitchEvent[] {
      return Array.from({ length: 21 }, (_, index): ReferencePitchEvent => ({
        timeSec: Number((index * 0.15).toFixed(3)),
        midi: index === BLIP_INDEX ? blipMidi : 64,
        origin: 'analysis',
        confidence: 0.9
      }));
    }
    const WITH_BLIP = reference(76);
    const WITHOUT_BLIP = reference(null);

    /** Sings E4 from source time 0.6 s to 1.5 s, across the blip. */
    function singAcrossBlip(app: ReturnType<typeof renderApp>): void {
      for (let index = 0; index <= 18; index += 1) {
        app.setLivePitch(voiced(index * 50, 'E4', { sourceTimeSec: Number((0.6 + index * 0.05).toFixed(3)) }));
      }
    }

    /** Sings E4 from source time 0.6 s to 1.1 s, stopping inside the blip. */
    function singIntoBlip(app: ReturnType<typeof renderApp>): void {
      for (let index = 0; index <= 10; index += 1) {
        app.setLivePitch(voiced(index * 50, 'E4', { sourceTimeSec: Number((0.6 + index * 0.05).toFixed(3)) }));
      }
    }

    async function practiceView(
      events: readonly ReferencePitchEvent[],
      sing: (app: ReturnType<typeof renderApp>) => void = singAcrossBlip
    ) {
      const target = document.createElement('div');
      document.body.append(target);
      const saved = createTemplate({ referencePitches: [...events] });
      const app = renderApp(target, { onOpenTemplate: async () => saved });
      app.setTemplates([saved]);
      click(target, '[data-template-id="template-1"]');
      await vi.waitFor(() => expect(target.querySelector('[data-reference-curve]')).not.toBeNull());
      sing(app);
      const view = {
        reference: target.querySelector('[data-reference-curve]')?.innerHTML,
        axis: axisLabels(target, '[data-pitch-axis]')
      };
      target.remove();
      return view;
    }

    it('draws the Practice reference line with the blip as no reference, while the stored template keeps it', async () => {
      const filtered = await practiceView(WITH_BLIP);
      const blipFree = await practiceView(WITHOUT_BLIP);

      expect(filtered.reference).toContain('<path');
      expect(filtered.reference).toBe(blipFree.reference);
      expect(WITH_BLIP[BLIP_INDEX].midi).toBe(76);
    });

    it('fits the Practice viewport as if the blip were not there', async () => {
      const filtered = await practiceView(WITH_BLIP);
      const blipFree = await practiceView(WITHOUT_BLIP);

      expect(blipFree.axis).toEqual(expectedAxis('ko', C4_TO_C5));
      expect(filtered.axis).toEqual(blipFree.axis);
    });

    it('fits the Practice viewport after a key shift as if the blip were not there', async () => {
      const shiftInsideBlip = (app: ReturnType<typeof renderApp>): void => {
        singIntoBlip(app);
        app.setReferenceSemitoneShift(2);
      };
      const filtered = await practiceView(WITH_BLIP, shiftInsideBlip);
      const blipFree = await practiceView(WITHOUT_BLIP, shiftInsideBlip);

      // The shifted blip would be F#5, above the C4–C5 window the sung E4 keeps.
      expect(blipFree.axis).toEqual(expectedAxis('ko', C4_TO_C5));
      expect(filtered.axis).toEqual(blipFree.axis);
    });

    // Redesign §4 R1-4: the automatic reference of a visit arrives with its stored events, blip included; the lane drops it.
    it('keeps the lane filtered when the automatic reference arrives with the blip', async () => {
      const saved = createTemplate({ referencePitches: WITHOUT_BLIP.slice(0, 1) });
      const app = renderApp(root, { onOpenTemplate: async () => saved });
      app.setTemplates([saved]);
      click(root, '[data-template-id="template-1"]');
      await vi.waitFor(() => expect(root.querySelector('[data-reference-curve]')).not.toBeNull());

      app.setPracticeReference('template-1', WITH_BLIP);
      singAcrossBlip(app);

      expect(root.querySelector('[data-reference-curve]')?.innerHTML).toBe((await practiceView(WITHOUT_BLIP)).reference);
    });

    // A reference made for another song (one left before its analysis ended) never draws in the song Practice shows.
    it('ignores a reference that arrives for another song than the one Practice shows', async () => {
      const saved = createTemplate({ referencePitches: [{ timeSec: 0, midi: 64, origin: 'manual' }] });
      const app = renderApp(root, { onOpenTemplate: async () => saved });
      app.setTemplates([saved]);
      click(root, '[data-template-id="template-1"]');
      await vi.waitFor(() => expect(root.querySelector('[data-reference-curve]')).not.toBeNull());
      const shown = root.querySelector('[data-reference-curve]')?.innerHTML;
      expect(root.querySelector('[data-reference-estimate-badge]')).toBeNull();

      app.setPracticeReference('another-song', [{ timeSec: 0, midi: 67, origin: 'analysis', confidence: 0.9 }, { timeSec: 4, midi: 69, origin: 'analysis', confidence: 0.9 }]);

      expect(root.querySelector('[data-reference-curve]')?.innerHTML).toBe(shown);
      expect(root.querySelector('[data-reference-estimate-badge]')).toBeNull();
    });
  });

  describe('bounded live chart work', () => {
    function observeAxis(): { axis: Element; firstLabel: Element | null; observer: MutationObserver } {
      const axis = root.querySelector('[data-pitch-axis]');
      if (!axis) {
        throw new Error('The live chart axis is missing.');
      }
      const observer = new MutationObserver(() => undefined);
      observer.observe(axis, { childList: true, attributes: true, characterData: true, subtree: true });
      return { axis, firstLabel: axis.querySelector('[data-pitch-octave-label]'), observer };
    }

    it('leaves the axis untouched for samples that keep the viewport and rebuilds it when the viewport moves', () => {
      const app = renderApp(root);
      app.navigate('practice');
      app.setLivePitch(voiced(0, 'C4'));
      const { axis, firstLabel, observer } = observeAxis();

      app.setLivePitch(voiced(100, 'E4'));
      app.setLivePitch(unvoiced(200));
      app.setLivePitch(voiced(300, 'G4'));

      expect(observer.takeRecords()).toHaveLength(0);
      expect(root.querySelector('[data-pitch-axis]')).toBe(axis);
      expect(axis.querySelector('[data-pitch-octave-label]')).toBe(firstLabel);

      [400, 500, 600, 700].forEach((timestampMs) => app.setLivePitch(voiced(timestampMs, 'C5')));

      expect(observer.takeRecords().length).toBeGreaterThan(0);
      expect(axisLabels(root, '[data-pitch-axis]')).toEqual(expectedAxis('ko', D4_TO_D5));
      observer.disconnect();
    });

    it('compares the active-reference viewport by value so an equal fitted viewport does not rebuild the axis', async () => {
      const app = await openReferencePractice();
      app.setLivePitch(voiced(0, 'E4', { sourceTimeSec: 0 }));
      const { observer } = observeAxis();

      app.setLivePitch(voiced(100, 'F4', { sourceTimeSec: 0.1 }));
      app.setLivePitch(voiced(200, 'G4', { sourceTimeSec: 0.25 }));
      app.setLivePitch(voiced(300, 'F4', { sourceTimeSec: 0.45 }));

      expect(root.querySelector('[data-reference-curve] path')).not.toBeNull();
      expect(observer.takeRecords()).toHaveLength(0);
      observer.disconnect();
    });

    it('reads the reference events per live sample in sorted-lookup time, not by scanning them', async () => {
      // Counts the time reads of the events themselves, so the lookups are measured
      // in the list Practice derives from the stored one (the excursion filter keeps
      // the events it does not drop).
      let reads = 0;
      const events = Array.from({ length: 4_096 }, (_, index): ReferencePitchEvent => {
        const timeSec = index * 0.05;
        return {
          get timeSec() {
            reads += 1;
            return timeSec;
          },
          midi: 60 + (index % 5),
          origin: 'analysis',
          confidence: 0.9
        };
      });
      const app = await openReferencePractice(events);
      const frames = 24;
      for (let index = 0; index < frames; index += 1) {
        reads = 0;
        app.setLivePitch(voiced(index * 20, 'E4', { sourceTimeSec: 180 + index * 0.02 }));
      }

      expect(root.querySelector('[data-reference-curve] path')).not.toBeNull();
      expect(reads).toBeGreaterThan(0);
      expect(reads).toBeLessThanOrEqual((frames + 1) * (Math.ceil(Math.log2(events.length)) + 4));
    });

    // 20 ms hop; every 25th frame is unvoiced and the note changes each second,
    // so frame counts that are multiples of 50 leave the same 10 s window.
    function liveFrame(index: number): LivePitchView {
      if (index % 25 === 24) {
        return unvoiced(index * 20, { sourceTimeSec: (index % 30) * 0.02 });
      }
      return voiced(index * 20, ['E4', 'F4', 'G4'][Math.floor(index / 50) % 3], { sourceTimeSec: (index % 30) * 0.02 });
    }

    async function oneLiveUpdateWorkAfter(target: HTMLElement, sessionSeconds: number): Promise<number> {
      const saved = createTemplate({ referencePitches: REFERENCE });
      const app = renderApp(target, { onOpenTemplate: async () => saved });
      app.setTemplates([saved]);
      click(target, '[data-template-id="template-1"]');
      await vi.waitFor(() => expect(target.querySelector('[data-reference-curve]')).not.toBeNull());
      const frames = sessionSeconds * 50;
      for (let index = 0; index < frames; index += 1) {
        app.setLivePitch(liveFrame(index));
      }
      return countArrayElementWork(() => app.setLivePitch(liveFrame(frames)));
    }

    // Both sessions outlast every window that bounds the live chart: the 6 s past lane (LANE_PAST_MS, pitch-chart.ts:248,
    // which app.ts setLivePitch trims pitchHistory to) and the 0.5 s verdict and octave-notice windows (live-verdict.ts:5,
    // target-pitch.ts:19). An 8 s session is past the trim; the 24 s one has three times the samples.
    it('does no more array work for one live update after 24 s of samples than after 8 s', async () => {
      const longRoot = document.createElement('div');
      document.body.append(longRoot);

      const afterShortSession = await oneLiveUpdateWorkAfter(root, 8);
      const afterLongSession = await oneLiveUpdateWorkAfter(longRoot, 24);

      longRoot.remove();
      expect(root.querySelector('[data-reference-curve] path')).not.toBeNull();
      expect(afterShortSession).toBeGreaterThan(0);
      expect(afterLongSession, `${afterLongSession} elements after 24 s vs ${afterShortSession} after 8 s`)
        .toBeLessThanOrEqual(afterShortSession);
    }, 60_000);

    it('moves the viewport over a long voiced run with array work bounded by the edge-frame count', () => {
      const edgeFrames = 4;
      const run = Array.from({ length: 10_000 }, (_, index) => ({ timestampMs: index * 20, note: 'C5', cents: 0, voiced: true }));
      let moved = createPitchViewport();

      const elements = countArrayElementWork(() => {
        moved = advancePitchViewport(createPitchViewport(), run, edgeFrames);
      });

      expect(moved).toEqual({ lowMidi: 62, highMidi: 74 });
      expect(elements, `${elements} array elements copied, scanned or iterated for a ${run.length}-sample voiced run`)
        .toBeLessThanOrEqual(4 * edgeFrames);
    });
  });

  describe('localized chart axis labels', () => {
    it.each(LOCALES)('names the Practice axis in %s after an automatic move and on later samples', (locale) => {
      const app = renderApp(root, { locale });
      app.navigate('practice');
      app.setLivePitch(voiced(0, 'E4'));
      expect(axisLabels(root, '[data-pitch-axis]')).toEqual(expectedAxis(locale, C4_TO_C5));

      [100, 200, 300, 400].forEach((timestampMs) => app.setLivePitch(voiced(timestampMs, 'C5')));
      expect(axisLabels(root, '[data-pitch-axis]')).toEqual(expectedAxis(locale, D4_TO_D5));
      app.setLivePitch(voiced(500, 'G4'));

      expect(axisLabels(root, '[data-pitch-axis]')).toEqual(expectedAxis(locale, D4_TO_D5));
      if (locale !== 'ko') {
        expect(root.querySelector('[data-pitch-axis]')?.textContent).not.toMatch(HANGUL);
      }
    });

    it.each(LOCALES)('names the Practice axis in %s after a fixed-highest change re-renders the chart', (locale) => {
      const app = renderApp(root, { locale });
      app.navigate('practice');
      app.setLivePitch(voiced(0, 'E4'));

      selectFixedHighest(root, 74, locale);
      expect(axisLabels(root, '[data-pitch-axis]')).toEqual(expectedAxis(locale, D4_TO_D5));
      app.setLivePitch(voiced(100, 'G4'));

      expect(axisLabels(root, '[data-pitch-axis]')).toEqual(expectedAxis(locale, D4_TO_D5));
      if (locale !== 'ko') {
        expect(root.querySelector('[data-pitch-axis]')?.textContent).not.toMatch(HANGUL);
      }
    });

    it.each(LOCALES)('names the result-review axis in %s after the replayed viewport moved', (locale) => {
      vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:review'), revokeObjectURL: vi.fn() });
      const app = renderApp(root, { locale });

      app.showRecording(createRecording([0, 100, 200, 300, 400].map((timestampMs) => ({
        timestampMs, frequencyHz: 523.25, note: 'C5', cents: 0, confidence: 0.9, voiced: true
      }))));

      expect(axisLabels(root, '[data-result-pitch-axis]')).toEqual(expectedAxis(locale, D4_TO_D5));
      if (locale !== 'ko') {
        expect(root.querySelector('[data-result-pitch-axis]')?.textContent).not.toMatch(HANGUL);
      }
    });
  });

  describe('result-page pitch review', () => {
    it.each(Object.keys(GOLDEN))('reproduces the base viewport replay and curve for the %s fixture', (name) => {
      const fixture = GOLDEN[name];

      const review = recordedPitchReview(fixture.samples);

      expect(review.viewports).toEqual(fixture.viewports);
      expect(review.curveMarkup).toBe(fixture.curveMarkup);
    });

    it('keeps the golden fixtures covering upward and downward moves and a run broken in the last four samples', () => {
      const lows = GOLDEN['automatic-up-then-down'].viewports.map((viewport) => viewport.lowMidi);
      const broken = GOLDEN['run-broken-within-last-four'].samples.slice(-4);

      expect(lows.some((low, index) => index > 0 && low > lows[index - 1])).toBe(true);
      expect(lows.some((low, index) => index > 0 && low < lows[index - 1])).toBe(true);
      expect(broken.some((sample) => !sample.voiced)).toBe(true);
    });

    it('renders the review with array work linear in the recorded samples', () => {
      vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:review'), revokeObjectURL: vi.fn() });
      const app = renderApp(root);
      const sampleCount = 6_000;
      // Eight long voiced runs, each ended by one unvoiced frame, sweeping C3-C6
      // so the replayed viewport keeps moving.
      const recording = createRecording(Array.from({ length: sampleCount }, (_, index) => {
        const runEnd = index % (sampleCount / 8) === sampleCount / 8 - 1;
        const note = ['C3', 'E3', 'G3', 'C4', 'E4', 'G4', 'C5', 'E5', 'G5', 'C6'][Math.floor(index / 200) % 10];
        return { timestampMs: index * 11, frequencyHz: 0, note: runEnd ? '—' : note, cents: (index % 7) - 3, confidence: 0.9, voiced: !runEnd };
      }));

      const elements = countArrayElementWork(() => app.showRecording(recording));

      expect(root.querySelector('[data-result-pitch-curve]')?.childElementCount).toBeGreaterThan(0);
      expect(elements, `${elements} array elements copied, scanned or iterated for ${sampleCount} samples`)
        .toBeLessThanOrEqual(REVIEW_ARRAY_WORK_PER_SAMPLE * sampleCount);
    });
  });
});
