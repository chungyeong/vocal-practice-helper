// @vitest-environment jsdom

import type { DetectedPitch, PitchTarget } from '../../src/audio/pitch';
import { takeSummaryCopy, type AppLocale } from '../../src/i18n/catalog';
import type { LocalRecording } from '../../src/storage/local-store';
import { renderApp } from '../../src/ui/app';

// The result view's take summary (Target-note feedback 3-5): what the student
// sees after a take, computed once per opened recording from its stored frames.

const summaryCalls = vi.hoisted(() => ({ count: 0 }));

vi.mock('../../src/practice/target-pitch', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../src/practice/target-pitch')>();
  return {
    ...original,
    summarizeTake: (...args: Parameters<typeof original.summarizeTake>) => {
      summaryCalls.count += 1;
      return original.summarizeTake(...args);
    }
  };
});

const HANGUL = /[ㄱ-ㅎㅏ-ㅣ가-힣]/;
// A raw performance.now timestamp, so a time printed from it instead of the take's first frame shows.
const T0 = 812_400;
const A4: PitchTarget = { midi: 69, kind: 'warmup' };

function frame(offsetMs: number, note: string, cents: number, target: PitchTarget | null = A4, voiced = true): DetectedPitch {
  return { timestampMs: T0 + offsetMs, frequencyHz: 440, note, cents, confidence: voiced ? 0.9 : 0, voiced, target };
}

function run(fromMs: number, toMs: number, stepMs: number, make: (offsetMs: number) => DetectedPitch): DetectedPitch[] {
  const frames: DetectedPitch[] = [];
  for (let offsetMs = fromMs; offsetMs <= toMs; offsetMs += stepMs) {
    frames.push(make(offsetMs));
  }
  return frames;
}

function createRecording(pitchSamples: DetectedPitch[], overrides: Partial<LocalRecording> = {}): LocalRecording {
  return {
    id: 'recording-summary', templateId: 'template-1', mimeType: 'audio/webm;codecs=opus', hasVideo: false,
    width: null, height: null, frameRate: null, audioBitrate: 128_000, durationMs: 3_000, createdAt: 1,
    isFinal: true, blob: new Blob(['local'], { type: 'audio/webm;codecs=opus' }), pitchSamples, ...overrides
  };
}

// On A4 until 1.2 s, then 40 cents high: 58 % within ±25 cents, mean 22 cents, one high section 0:01–0:02.
const HIGH_ENDING = run(0, 1_900, 100, (offsetMs) => frame(offsetMs, 'A4', offsetMs < 1_200 ? 10 : 40));

function summaryText(root: HTMLElement, selector: string): string | null {
  return root.querySelector(`[data-take-summary] ${selector}`)?.textContent ?? null;
}

describe('the take summary on the result view (Target-note feedback 3-5)', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    summaryCalls.count = 0;
    root = document.createElement('div');
    document.body.append(root);
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:summary'), revokeObjectURL: vi.fn() });
  });

  afterEach(() => {
    root.remove();
    vi.unstubAllGlobals();
  });

  it('shows the share within ±25 cents, the mean deviation and the high section of a just-finished take', () => {
    const app = renderApp(root, { locale: 'en', languagePreference: 'en', onStartPitchMonitor: () => undefined });

    app.showRecording(createRecording(HIGH_ENDING));

    const copy = takeSummaryCopy('en');
    expect(root.querySelector('[data-take-summary]')?.getAttribute('data-take-summary')).toBe('summary');
    expect(summaryText(root, 'h2')).toBe(copy.title);
    expect(summaryText(root, '[data-take-summary-on-target]')).toBe('Within ±25 cents of the target: 58%');
    expect(summaryText(root, '[data-take-summary-mean]')).toBe('Average deviation: 22 cents');
    expect([...root.querySelectorAll('[data-take-summary-sections] li')].map((item) => [item.getAttribute('data-take-section'), item.textContent]))
      .toEqual([['high', '0:01–0:02 high']]);
    expect(root.querySelector('[data-take-summary-no-sections]')).toBeNull();
    expect(root.querySelector('[data-take-summary-estimate]')).toBeNull();
    expect(root.querySelector('[data-take-summary-not-enough]')).toBeNull();
  });

  it('prints a section from the take start, its start rounded down and its end rounded up', () => {
    const app = renderApp(root, { locale: 'en', languagePreference: 'en', onStartPitchMonitor: () => undefined });
    const frames = [
      ...run(0, 12_100, 100, (offsetMs) => frame(offsetMs, 'A4', 0)),
      ...run(12_200, 12_700, 100, (offsetMs) => frame(offsetMs, 'A4', -40)),
      ...run(12_800, 74_900, 100, (offsetMs) => frame(offsetMs, 'A4', 0)),
      ...run(75_000, 76_300, 100, (offsetMs) => frame(offsetMs, 'A4', 50)),
      ...run(76_400, 76_600, 100, (offsetMs) => frame(offsetMs, 'A4', 0))
    ];

    app.showRecording(createRecording(frames));

    expect([...root.querySelectorAll('[data-take-summary-sections] li')].map((item) => item.textContent))
      .toEqual(['0:12–0:13 low', '1:15–1:17 high']);
  });

  it('floors the start and ceils the end from the raw milliseconds, without rounding them first', () => {
    const app = renderApp(root, { locale: 'en', languagePreference: 'en', onStartPitchMonitor: () => undefined });
    // High from 999.6 ms; its last frame at 1 899.6 ms counts until the next frame at 2 000.4 ms.
    const frames = [
      ...run(0, 900, 100, (offsetMs) => frame(offsetMs, 'A4', 0)),
      ...run(999.6, 1_899.6, 100, (offsetMs) => frame(offsetMs, 'A4', 40)),
      ...run(2_000.4, 2_500.4, 100, (offsetMs) => frame(offsetMs, 'A4', 0))
    ];

    app.showRecording(createRecording(frames));

    expect([...root.querySelectorAll('[data-take-summary-sections] li')].map((item) => item.textContent))
      .toEqual(['0:00–0:03 high']);
  });

  it('says there are no high or low sections when none lasted 0.5 s', () => {
    const app = renderApp(root, { locale: 'en', languagePreference: 'en', onStartPitchMonitor: () => undefined });

    app.showRecording(createRecording(run(0, 2_000, 100, (offsetMs) => frame(offsetMs, 'A4', 0))));

    expect(summaryText(root, '[data-take-summary-on-target]')).toBe('Within ±25 cents of the target: 100%');
    expect(root.querySelector('[data-take-summary-sections]')).toBeNull();
    expect(summaryText(root, '[data-take-summary-no-sections]')).toBe(takeSummaryCopy('en').noSections);
  });

  it('says a take sung against a song estimate is measured against an automatic estimate, not an exact grade', () => {
    const app = renderApp(root, { locale: 'en', languagePreference: 'en', onStartPitchMonitor: () => undefined });

    app.showRecording(createRecording(run(0, 2_000, 100, (offsetMs) => frame(offsetMs, 'A4', 0, { midi: 69, kind: 'estimate' }))));

    expect(summaryText(root, '[data-take-summary-estimate]')).toBe('Measured against an automatic estimate of the song, not an exact grade.');
  });

  it('has no estimate wording for a warm-up take or a take against legacy manual references', () => {
    const app = renderApp(root, { locale: 'en', languagePreference: 'en', onStartPitchMonitor: () => undefined });

    app.showRecording(createRecording(HIGH_ENDING));
    expect(root.querySelector('[data-take-summary]')?.getAttribute('data-take-summary')).toBe('summary');
    expect(root.querySelector('[data-take-summary-estimate]')).toBeNull();

    app.showRecording(createRecording(run(0, 2_000, 100, (offsetMs) => frame(offsetMs, 'A4', 0, { midi: 69, kind: 'manual' })), { id: 'manual-take' }));
    expect(root.querySelector('[data-take-summary]')?.getAttribute('data-take-summary')).toBe('summary');
    expect(root.querySelector('[data-take-summary-estimate]')).toBeNull();
  });

  it.each([
    ['stored without targets', run(0, 3_000, 100, (offsetMs): DetectedPitch => ({
      timestampMs: T0 + offsetMs, frequencyHz: 440, note: 'A4', cents: 0, confidence: 0.9, voiced: true
    })), 'no-reference', takeSummaryCopy('en').noReference],
    ['with 1.2 s of singing and 0.96 s of it against a target', [
      ...run(0, 900, 100, (offsetMs) => frame(offsetMs, 'A4', 0)),
      frame(960, 'A4', 0, null),
      ...run(1_060, 1_160, 100, (offsetMs) => frame(offsetMs, 'A4', 0, null)),
      frame(1_260, '—', 0, null, false)
    ], 'short-targeted-voice', takeSummaryCopy('en').shortTargetedVoice(0.9)],
    ['with 0.6 s of singing', run(0, 500, 100, (offsetMs) => frame(offsetMs, 'A4', 0)).concat(frame(600, '—', 0, null, false)), 'short-voice', takeSummaryCopy('en').shortVoice(0.6)],
    ['without pitch frames', [], 'short-voice', takeSummaryCopy('en').shortVoice(0)]
  ])('says why a recording %s cannot be summarized instead of numbers', (_case, frames, reason, text) => {
    const app = renderApp(root, { locale: 'en', languagePreference: 'en', onStartPitchMonitor: () => undefined });

    app.showRecording(createRecording(frames));

    expect(root.querySelector('[data-take-summary]')?.getAttribute('data-take-summary')).toBe('not-enough');
    expect(root.querySelector('[data-take-summary-not-enough]')?.getAttribute('data-take-summary-reason')).toBe(reason);
    expect(summaryText(root, '[data-take-summary-not-enough]')).toBe(text);
    expect(root.querySelector('[data-take-summary-on-target]')).toBeNull();
    expect(root.querySelector('[data-take-summary-mean]')).toBeNull();
    expect(root.querySelector('[data-take-summary-sections]')).toBeNull();
    expect(root.querySelector('[data-take-summary]')?.textContent).not.toMatch(/\d+%/);
  });

  it('keeps the sung range of a recording without a reference', () => {
    const app = renderApp(root, { locale: 'en', languagePreference: 'en', onStartPitchMonitor: () => undefined });

    app.showRecording(createRecording(run(0, 3_000, 100, (offsetMs): DetectedPitch => ({
      timestampMs: T0 + offsetMs, frequencyHz: 440, note: 'A4', cents: 0, confidence: 0.9, voiced: true
    }))));

    expect(root.querySelector('[data-take-summary-not-enough]')?.getAttribute('data-take-summary-reason')).toBe('no-reference');
    expect(root.querySelector('[data-result-pitch-low]')?.textContent).toBe('A4');
    expect(root.querySelector('[data-result-pitch-high]')?.textContent).toBe('A4');
  });

  it('computes the summary once per opened recording and words it in a language chosen on the result view', () => {
    const app = renderApp(root, { locale: 'ko', languagePreference: 'ko', onStartPitchMonitor: () => undefined });

    app.showRecording(createRecording(HIGH_ENDING));
    expect(summaryCalls.count).toBe(1);
    expect(summaryText(root, '[data-take-summary-on-target]')).toBe(takeSummaryCopy('ko').onTarget(58));
    expect(summaryText(root, '[data-take-summary-on-target]')).toMatch(HANGUL);

    app.setLanguagePreference('es');
    app.setLanguagePreference('en');

    expect(summaryCalls.count).toBe(1);
    expect(summaryText(root, '[data-take-summary-on-target]')).toBe('Within ±25 cents of the target: 58%');
    expect(root.querySelector('[data-take-summary]')?.textContent).not.toMatch(HANGUL);

    app.showRecording(createRecording(run(0, 2_000, 100, (offsetMs) => frame(offsetMs, 'A4', 0)), { id: 'another-take' }));
    expect(summaryCalls.count).toBe(2);
    expect(summaryText(root, '[data-take-summary-on-target]')).toBe('Within ±25 cents of the target: 100%');
  });

  it.each(['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const satisfies readonly AppLocale[])('writes the summary and the not-enough state in %s', (locale) => {
    const app = renderApp(root, { locale, languagePreference: locale, onStartPitchMonitor: () => undefined });
    const copy = takeSummaryCopy(locale);

    app.showRecording(createRecording(run(0, 2_000, 100, (offsetMs) => frame(offsetMs, 'A4', 0, { midi: 69, kind: 'estimate' }))));
    expect(summaryText(root, 'h2')).toBe(copy.title);
    expect(summaryText(root, '[data-take-summary-mean]')).toBe(copy.meanDeviation(0));
    expect(summaryText(root, '[data-take-summary-estimate]')).toBe(copy.estimateNote);

    app.showRecording(createRecording([], { id: 'empty-take' }));
    expect(summaryText(root, '[data-take-summary-not-enough]')).toBe(copy.shortVoice(0));
    if (locale !== 'ko') {
      expect(root.querySelector('[data-take-summary]')?.textContent).not.toMatch(HANGUL);
    }
  });

  it('labels the summary region by its heading', () => {
    const app = renderApp(root, { locale: 'en', languagePreference: 'en', onStartPitchMonitor: () => undefined });

    app.showRecording(createRecording(HIGH_ENDING));

    const region = root.querySelector<HTMLElement>('[data-take-summary]');
    const labelledBy = region?.getAttribute('aria-labelledby') ?? '';
    expect(region?.tagName).toBe('SECTION');
    expect(root.querySelector(`#${labelledBy}`)?.textContent).toBe('Take summary');
  });
});
