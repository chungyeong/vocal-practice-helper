// @vitest-environment jsdom

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AppLocale } from '../../src/i18n/catalog';
import type { ReferencePitchEvent } from '../../src/practice/reference-pitch';
import type { LocalRecording, PracticeTemplate } from '../../src/storage/local-store';
import { recordedPitchReview, renderApp as renderProductionApp, type LivePitchView } from '../../src/ui/app';
import { advancePitchViewport, createPitchViewport, type PitchViewport } from '../../src/ui/pitch-chart';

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

function axisLabels(root: ParentNode, axisSelector: string): string[] {
  return Array.from(root.querySelectorAll(`${axisSelector} [data-pitch-octave-label]`)).map((label) => label.textContent ?? '');
}

function selectFixedHighest(root: HTMLElement, value: string): void {
  const select = root.querySelector<HTMLSelectElement>('[name="pitch-viewport-highest"]');
  if (!select) {
    throw new Error('The fixed chart-top control is unavailable.');
  }
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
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

  async function openWarmupPractice() {
    const app = renderApp(root, { onStartWarmup: async () => createTemplate({ type: 'warmup', name: 'Scale' }) });
    click(root, '[data-action="new-warmup"]');
    click(root, '[data-action="start-warmup"]');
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

      selectFixedHighest(root, '74');
      app.setLivePitch(voiced(0, 'E4'));
      expect(laneGeometry(root)).toEqual({ ...plotEdges(root), y: latestCurvePointY(root) });
      expect(laneGeometry(root).y).toBe(noteLineY(root, 64));

      selectFixedHighest(root, '79');
      const marker = root.querySelector('[data-target-lane]');
      expect(marker?.tagName.toLowerCase()).toBe('polygon');
      expect(marker?.getAttribute('data-target-edge')).toBe('below');
      expect(root.querySelector('path[data-target-lane]')).toBeNull();

      selectFixedHighest(root, '60');
      expect(root.querySelector('[data-target-lane]')?.getAttribute('data-target-edge')).toBe('above');
    });

    it('projects a target set after a fixed-highest switch with that viewport', async () => {
      const app = await openWarmupPractice();
      selectFixedHighest(root, '79');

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
      selectFixedHighest(root, '72');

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
    function feedVoicedFrames(app: ReturnType<typeof renderApp>): void {
      app.setLivePitch(voiced(0, 'E4', { sourceTimeSec: 0, cents: 20 }));
      app.setLivePitch(voiced(100, 'F4', { sourceTimeSec: 0.1, cents: 20 }));
      app.setLivePitch(voiced(200, 'G4', { sourceTimeSec: 0.25, cents: 20 }));
    }

    it('keeps the latest note, status, curve and reference line when recording starts', async () => {
      const app = await openReferencePractice(REFERENCE, { onToggleRecording: async () => true });
      feedVoicedFrames(app);
      const before = snapshot(root);
      expect(before.note).toBe('2옥 솔 · G4');
      expect(before.status).toBe('조금 높음');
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

      selectFixedHighest(root, '77');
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
      selectFixedHighest(fresh, '77');
      feedVoicedFrames(freshApp);

      expect(after.curve).toBe(fresh.querySelector('[data-live-curve]')?.innerHTML);
      expect(after.reference).toBe(fresh.querySelector('[data-reference-curve]')?.innerHTML);
      fresh.remove();
    });

    it('restores an unvoiced latest status instead of a voiced one or the empty default', async () => {
      const app = await openReferencePractice();
      feedVoicedFrames(app);
      app.setLivePitch(unvoiced(300, { sourceTimeSec: 0.3, inputLevel: 0.2 }));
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
      expect(snapshot(root).status).toBe('거의 맞음');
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
      selectFixedHighest(root, '72');
      app.setLivePitch(voiced(0, 'E4'));

      reportFailure?.(new Error('runtime analysis failed'));
      click(root, '[data-action="retry-microphone"]');

      expect(root.querySelector<HTMLSelectElement>('[name="pitch-viewport-highest"]')?.value).toBe('72');
      expect(axisLabels(root, '[data-pitch-axis]')).toEqual(expectedAxis('ko', C4_TO_C5));
      expect(snapshot(root)).toMatchObject({ note: '감지 전', curve: '' });
    });
  });

  describe('live status against the target note (Target-note feedback 2, Practice feedback 4 and 11)', () => {
    const A4_WARMUP = { midi: 69, kind: 'warmup' } as const;

    it.each([
      ['A4', 20, '2옥 라 · A4', '목표 2옥 라 · A4 · 맞음'],
      ['A4', 25, '2옥 라 · A4', '목표 2옥 라 · A4 · 맞음'],
      ['A4', -25, '2옥 라 · A4', '목표 2옥 라 · A4 · 맞음'],
      ['A4', 26, '2옥 라 · A4', '목표 2옥 라 · A4 · 높음'],
      ['A4', 30, '2옥 라 · A4', '목표 2옥 라 · A4 · 높음'],
      ['A4', -26, '2옥 라 · A4', '목표 2옥 라 · A4 · 낮음'],
      ['A4', -30, '2옥 라 · A4', '목표 2옥 라 · A4 · 낮음'],
      ['A3', 0, '1옥 라 · A3', '목표 2옥 라 · A4 · 낮음'],
      ['A5', 0, '3옥 라 · A5', '목표 2옥 라 · A4 · 높음'],
      ['A#4', -10, '2옥 라♯ · A♯4', '목표 2옥 라 · A4 · 높음']
    ] as const)('says %s %i cents against target A4 is "%s" / "%s"', (note, cents, shownNote, expected) => {
      const app = renderApp(root);
      app.navigate('practice');

      app.setLivePitch(voiced(0, note, { cents, target: A4_WARMUP }));

      expect(root.querySelector('[data-live-note]')?.textContent).toBe(shownNote);
      expect(root.querySelector('[data-live-status]')?.textContent).toBe(expected);
    });

    it('labels a song estimate target as the estimated reference', async () => {
      const app = await openReferencePractice();

      app.setLivePitch(voiced(0, 'E4', { sourceTimeSec: 0, cents: 30, target: { midi: 64, kind: 'estimate' } }));

      expect(root.querySelector('[data-live-status]')?.textContent).toBe('추정 기준 2옥 미 · E4 · 높음');
    });

    it('keeps the nearest-semitone ±10 cents status for a frame without a target', () => {
      const app = renderApp(root);
      app.navigate('practice');

      app.setLivePitch(voiced(0, 'A4', { cents: 20, target: null }));
      expect(root.querySelector('[data-live-status]')?.textContent).toBe('조금 높음');
      app.setLivePitch(voiced(100, 'A4', { cents: 20 }));
      expect(root.querySelector('[data-live-status]')?.textContent).toBe('조금 높음');
      app.setLivePitch(voiced(200, 'A4', { cents: 20, target: A4_WARMUP }));
      expect(root.querySelector('[data-live-status]')?.textContent).toBe('목표 2옥 라 · A4 · 맞음');
    });

    it('keeps the waiting and analysing statuses for an unvoiced frame that has a target', () => {
      const app = renderApp(root);
      app.navigate('practice');

      app.setLivePitch(unvoiced(0, { target: A4_WARMUP }));
      expect(root.querySelector('[data-live-status]')?.textContent).toBe('입력 대기');
      app.setLivePitch(unvoiced(100, { target: A4_WARMUP, inputLevel: 0.2 }));
      expect(root.querySelector('[data-live-status]')?.textContent).toBe('음높이 분석 중');
    });

    it('keeps the targeted status through a re-render and words it in a language chosen meanwhile', async () => {
      const app = await openWarmupPractice();
      app.setLivePitch(voiced(0, 'A4', { cents: -30, target: A4_WARMUP }));
      const before = snapshot(root);
      expect(before.status).toBe('목표 2옥 라 · A4 · 낮음');

      click(root, '[data-action="set-recording-mode"][data-recording-mode="camera"]');
      expect(snapshot(root)).toEqual(before);

      app.setLanguagePreference('en');
      expect(root.querySelector('[data-live-status]')?.textContent).toBe('Target A4 · low');
    });
  });

  describe('the octave notice in the live status (Target-note feedback 2, redesign §9.5)', () => {
    const A4_WARMUP = { midi: 69, kind: 'warmup' } as const;
    const BELOW = '목표 2옥 라 · A4 · 한 옥타브 아래로 부르고 있어요';

    function feedOctaveBelow(app: ReturnType<typeof renderApp>, fromMs: number, toMs: number): void {
      for (let timestampMs = fromMs; timestampMs <= toMs; timestampMs += 50) {
        app.setLivePitch(voiced(timestampMs, 'A3', { target: A4_WARMUP }));
      }
    }

    function status(): string | null | undefined {
      return root.querySelector('[data-live-status]')?.textContent;
    }

    it('says low until a pitch an octave below has lasted 0.5 s, then the octave notice until a frame leaves the band', () => {
      const app = renderApp(root);
      app.navigate('practice');

      feedOctaveBelow(app, 0, 450);
      expect(status()).toBe('목표 2옥 라 · A4 · 낮음');
      feedOctaveBelow(app, 500, 500);
      expect(status()).toBe(BELOW);
      app.setLivePitch(voiced(550, 'A4', { target: A4_WARMUP }));
      expect(status()).toBe('목표 2옥 라 · A4 · 맞음');
      feedOctaveBelow(app, 600, 600);
      expect(status()).toBe('목표 2옥 라 · A4 · 낮음');
    });

    it('shows the octave-above notice for a pitch held an octave above the target', () => {
      const app = renderApp(root);
      app.navigate('practice');

      for (let timestampMs = 0; timestampMs <= 500; timestampMs += 50) {
        app.setLivePitch(voiced(timestampMs, 'A5', { cents: 40, target: A4_WARMUP }));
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

    it('restarts the 0.5 s when the target changes mid-run', () => {
      const app = renderApp(root);
      app.navigate('practice');
      feedOctaveBelow(app, 0, 400);

      for (let timestampMs = 450; timestampMs <= 800; timestampMs += 50) {
        app.setLivePitch(voiced(timestampMs, 'A2', { target: { midi: 57, kind: 'warmup' } }));
      }

      expect(status()).toBe('목표 1옥 라 · A3 · 낮음');
    });

    it('restarts the 0.5 s when the pitch monitor starts again after a failure', () => {
      let reportFailure: ((error: unknown) => void) | undefined;
      const app = renderApp(root, { onStartPitchMonitor: (onFailure) => { reportFailure = onFailure; } });
      app.navigate('practice');
      feedOctaveBelow(app, 0, 400);

      reportFailure?.(new Error('runtime analysis failed'));
      click(root, '[data-action="retry-microphone"]');
      feedOctaveBelow(app, 450, 800);

      expect(status()).toBe('목표 2옥 라 · A4 · 낮음');
    });

    it('restarts the 0.5 s when Practice stops and opens again', () => {
      const app = renderApp(root);
      app.navigate('practice');
      feedOctaveBelow(app, 0, 400);

      app.navigate('home');
      app.navigate('practice');
      feedOctaveBelow(app, 450, 800);

      expect(status()).toBe('목표 2옥 라 · A4 · 낮음');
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

    it('saves the stored events, blip included, from the title-save fallback and keeps the lane filtered after it', async () => {
      const saved = createTemplate({ referencePitches: WITH_BLIP });
      const onSaveTemplateEdit = vi.fn(async (_templateId: string, input: { name: string }) => ({ ...saved, name: input.name }));
      const app = renderApp(root, { onOpenTemplate: async () => saved, onSaveTemplateEdit } as Parameters<typeof renderApp>[1]);
      app.setTemplates([saved]);
      click(root, '[data-template-id="template-1"]');
      await vi.waitFor(() => expect(root.querySelector<HTMLInputElement>('[name="practice-title"]')).not.toBeNull());
      const title = root.querySelector<HTMLInputElement>('[name="practice-title"]');
      if (!title) {
        throw new Error('The practice title input is missing.');
      }

      title.value = 'Chorus high';
      title.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

      await vi.waitFor(() => expect(onSaveTemplateEdit).toHaveBeenCalledOnce());
      expect(onSaveTemplateEdit.mock.calls[0]?.[1]).toMatchObject({ name: 'Chorus high', referencePitches: WITH_BLIP });
      await vi.waitFor(() => expect(root.querySelector<HTMLInputElement>('[name="practice-title"]')?.disabled).toBe(false));
      singAcrossBlip(app);
      expect(root.querySelector('[data-reference-curve]')?.innerHTML).toBe((await practiceView(WITHOUT_BLIP)).reference);
    });

    it('keeps the blip in the editor reference lane', async () => {
      vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:editor-source'), revokeObjectURL: vi.fn() });
      const editorLane = async (events: readonly ReferencePitchEvent[]) => {
        const target = document.createElement('div');
        document.body.append(target);
        const template = createTemplate({ referencePitches: [...events] });
        const app = renderApp(target, {
          onEditTemplate: async () => template,
          onLoadTemplateSource: async () => new File(['local source'], template.source.name, { type: template.source.mimeType })
        });
        app.setTemplates([template]);
        click(target, '[data-action="edit-template"][data-template-id="template-1"]');
        await vi.waitFor(() => expect(target.querySelector('[data-source-reference-curve]')).not.toBeNull());
        const markup = target.querySelector('[data-source-reference-curve]')?.innerHTML;
        target.remove();
        return markup;
      };

      expect(await editorLane(WITH_BLIP)).not.toBe(await editorLane(WITHOUT_BLIP));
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

    it('does no more array work for one live update after 90 s of samples than after 30 s', async () => {
      const longRoot = document.createElement('div');
      document.body.append(longRoot);

      const afterShortSession = await oneLiveUpdateWorkAfter(root, 30);
      const afterLongSession = await oneLiveUpdateWorkAfter(longRoot, 90);

      longRoot.remove();
      expect(root.querySelector('[data-reference-curve] path')).not.toBeNull();
      expect(afterShortSession).toBeGreaterThan(0);
      expect(afterLongSession, `${afterLongSession} elements after 90 s vs ${afterShortSession} after 30 s`)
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

      selectFixedHighest(root, '74');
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
