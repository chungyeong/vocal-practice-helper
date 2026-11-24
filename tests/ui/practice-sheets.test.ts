// @vitest-environment jsdom

import { renderApp as renderProductionApp, type LocalPracticeApp, type RenderAppOptions } from '../../src/ui/app';
import { playbackFailureMessage, practiceRestLabel, practiceRuntimeMessage, uiFeedbackMessage } from '../../src/i18n/catalog';
import { LocalPracticeSession } from '../../src/app-runtime';
import { createPracticeProgressPresenter } from '../../src/practice/practice-progress-presenter';
import type { LocalRecording, PracticeTemplate } from '../../src/storage/local-store';
import type { ReferencePitchEvent } from '../../src/practice/reference-pitch';
import { noteToMidi } from '../../src/ui/pitch-chart';

// Redesign 2026-11 §5-1 (S4a practice settings sheet, range sheet, bottom sheets) and §4 (a sheet closes first
// on Android back): the sheets hold the practice settings without stopping playback or a recording.

const REFERENCE: ReferencePitchEvent[] = [
  { timeSec: 30, midi: 64, origin: 'manual' },
  { timeSec: 31, midi: 67, origin: 'manual' }
];

function createTemplate(overrides: Partial<PracticeTemplate> = {}): PracticeTemplate {
  return {
    id: 'song-1',
    name: 'Chorus',
    type: 'song',
    source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 120, sizeBytes: 10, decodeStatus: 'ready', blobKey: 'song-1:source', waveformPeaks: [0.3, 0.6] },
    segment: { startSec: 30, endSec: 60, sourceDurationSec: 120 },
    semitoneShift: 0,
    loopCount: 3,
    restSeconds: 2,
    referencePitches: REFERENCE,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  };
}

function createWarmup(): PracticeTemplate {
  return createTemplate({
    id: 'warmup-1',
    name: 'Scale',
    type: 'warmup',
    source: { name: 'app-generated-reference', mimeType: 'application/x-vocal-warmup', durationSec: 30, sizeBytes: 0, decodeStatus: 'ready', blobKey: null },
    segment: null,
    referencePitches: undefined,
    warmup: { kind: 'scale', root: 'C3', startNote: 'C3', highestNote: 'C4', stepDegrees: 2, direction: 'up', bpm: 80, passes: 3 }
  });
}

function createRecording(): LocalRecording {
  return {
    id: 'recording-1',
    templateId: 'song-1',
    mimeType: 'audio/webm',
    hasVideo: false,
    width: null,
    height: null,
    frameRate: null,
    audioBitrate: 128_000,
    durationMs: 1_000,
    createdAt: 1,
    isFinal: true,
    blob: new Blob(['take'], { type: 'audio/webm' }),
    pitchSamples: []
  };
}

describe('practice sheets (redesign §5-1 S4a and range sheet, §4 back)', () => {
  let root: HTMLDivElement;
  // Every app a test renders; each is destroyed after the test, so Android back reaches only the next test's app.
  let apps: LocalPracticeApp[] = [];

  beforeEach(() => {
    root = document.createElement('div');
    document.body.append(root);
    // A tab switch shows the new tab from its top; jsdom has no scrolling.
    vi.stubGlobal('scrollTo', vi.fn());
  });

  afterEach(() => {
    apps.forEach((app) => app.destroy());
    apps = [];
    root.remove();
    vi.unstubAllGlobals();
  });

  function renderApp(options: RenderAppOptions = {}): LocalPracticeApp {
    const app = renderProductionApp(root, { locale: 'ko', languagePreference: 'ko', onStartPitchMonitor: () => undefined, ...options });
    apps.push(app);
    return app;
  }

  async function openPractice(template: PracticeTemplate = createTemplate(), options: RenderAppOptions = {}): Promise<LocalPracticeApp> {
    const app = renderApp({ onOpenTemplate: async () => template, ...options });
    app.setTemplates([template]);
    // A song opens from Home's recent songs, a warm-up made earlier from My songs (redesign §4 R1-4).
    if (template.type === 'warmup') {
      root.querySelector<HTMLButtonElement>('[data-action="open-my-songs"]')?.click();
    }
    root.querySelector<HTMLButtonElement>(`[data-action="open-template"][data-template-id="${template.id}"]`)?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-view="practice"]')).not.toBeNull());
    return app;
  }

  const layer = (sheet: 'practice-settings' | 'range') => root.querySelector<HTMLElement>(`[data-sheet-layer="${sheet}"]`);
  const sheet = (name: 'practice-settings' | 'range') => root.querySelector<HTMLElement>(`[data-sheet="${name}"]`);
  const isOpen = (name: 'practice-settings' | 'range') => layer(name)?.hidden === false;
  const control = <T extends HTMLElement = HTMLButtonElement>(selector: string) => {
    const element = root.querySelector<T>(selector);
    if (!element) {
      throw new Error(`nothing matches ${selector}`);
    }
    return element;
  };
  const openSettings = () => control('[data-action="open-practice-settings"]').click();
  const shownValue = (selector: string) => control(selector).textContent;
  type RepeatStep = 'loop-count-down' | 'loop-count-up' | 'rest-down' | 'rest-up';
  // Presses a repeat stepper button once per press. Each press saves, so the next one waits for that save, settled in
  // microtasks only: it also works under fake timers without moving a rest on.
  const pressRepeat = async (action: RepeatStep, presses = 1) => {
    for (let press = 0; press < presses; press += 1) {
      control<HTMLButtonElement>(`[data-action="${action}"]`).click();
      for (let tick = 0; tick < 10; tick += 1) {
        await Promise.resolve();
      }
      expect(control<HTMLButtonElement>(`[data-action="${action}"]`).disabled).toBe(false);
    }
  };
  // Steps the practice high note with its - and + buttons to a white key, named as the Korean screen writes it.
  const stepHighestTo = (note: string, text: string) => {
    const step = (action: 'viewport-highest-down' | 'viewport-highest-up') => control<HTMLButtonElement>(`[data-action="${action}"]`).click();
    if (control<HTMLButtonElement>('[data-action="viewport-highest-auto"]').disabled) {
      step('viewport-highest-up');
    }
    for (let presses = 0; presses < 30 && shownValue('[data-pitch-viewport-highest]') !== text; presses += 1) {
      const shown = noteToMidi(/[A-G]\d$/.exec(shownValue('[data-pitch-viewport-highest]') ?? '')?.[0] ?? '');
      step((shown ?? 0) > (noteToMidi(note) ?? 0) ? 'viewport-highest-down' : 'viewport-highest-up');
    }
    expect(shownValue('[data-pitch-viewport-highest]')).toBe(text);
  };
  const focusedControl = () => (document.activeElement as HTMLElement | null)?.dataset.sheetControl ?? null;

  it('opens S4a from the transport with every listed control, focus inside and the screen behind it inert', async () => {
    await openPractice();
    expect(isOpen('practice-settings')).toBe(false);

    openSettings();

    expect(isOpen('practice-settings')).toBe(true);
    const settings = sheet('practice-settings');
    expect(settings?.getAttribute('role')).toBe('dialog');
    expect(settings?.getAttribute('aria-modal')).toBe('true');
    for (const selector of [
      '[data-action="shift-down"]', '[data-action="shift-up"]', '[data-practice-key]',
      '[data-action="tempo-down"]', '[data-action="tempo-up"]', '[data-practice-tempo]',
      '[data-action="loop-count-down"]', '[data-action="loop-count-up"]', '[data-practice-loop-count]',
      '[data-action="rest-down"]', '[data-action="rest-up"]', '[data-practice-rest]',
      '[data-action="toggle-reference-display"]',
      '[data-action="viewport-highest-down"]', '[data-action="viewport-highest-up"]', '[data-action="viewport-highest-auto"]',
      '[data-pitch-viewport-highest]', '[data-pitch-low]', '[data-pitch-high]',
      '[data-recording-mode="audio"]', '[data-recording-mode="camera"]',
      '[data-action="rerun-reference-analysis"]'
    ]) {
      expect(settings?.querySelector(selector), selector).not.toBeNull();
    }
    expect(settings?.contains(document.activeElement)).toBe(true);
    expect(root.querySelector('[data-practice-screen]')?.hasAttribute('inert')).toBe(true);
  });

  it('applies S4a changes as the old practice panels did', async () => {
    const onSemitoneChange = vi.fn();
    const onTempoRateChange = vi.fn();
    const onPracticeRepeatSettingsChange = vi.fn(async (settings: Pick<PracticeTemplate, 'loopCount' | 'restSeconds'>) => createTemplate(settings));
    const onShowReferenceChange = vi.fn();
    await openPractice(createTemplate(), { onSemitoneChange, onTempoRateChange, onPracticeRepeatSettingsChange, onShowReferenceChange });
    openSettings();

    control('[data-action="shift-up"]').click();
    expect(onSemitoneChange).toHaveBeenCalledWith(1);
    expect(control('[data-practice-key]').textContent).toBe('+1 반음');

    control('[data-action="tempo-down"]').click();
    expect(onTempoRateChange).toHaveBeenCalledWith(0.95);
    expect(control('[data-practice-tempo]').textContent).toBe('95%');

    // Each press is one repeat and one save.
    await pressRepeat('loop-count-up', 2);
    expect(onPracticeRepeatSettingsChange.mock.calls.map(([settings]) => settings)).toEqual([{ loopCount: 4, restSeconds: 2 }, { loopCount: 5, restSeconds: 2 }]);
    expect(control('[data-practice-loop-count]').textContent).toBe('5회');
    await vi.waitFor(() => expect(root.querySelector('[data-action="open-range-sheet"] .practice-stage')?.textContent).toBe('1/5회'));

    expect(root.querySelector('[data-reference-curve]')).not.toBeNull();
    control('[data-action="toggle-reference-display"]').click();
    expect(onShowReferenceChange).toHaveBeenCalledWith(false);
    expect(root.querySelector('[data-reference-curve]')).toBeNull();
    expect(control('[data-action="toggle-reference-display"]').getAttribute('aria-checked')).toBe('false');

    stepHighestTo('C5', '3옥 도 · C5');
    expect(root.querySelector('[data-pitch-octave-label="C5"]')).not.toBeNull();

    control('[data-recording-mode="camera"]').click();
    expect(control('[data-recording-mode="camera"]').getAttribute('aria-pressed')).toBe('true');
    // No control inside the sheet closes it.
    expect(isOpen('practice-settings')).toBe(true);
  });

  it.each([
    ['the backdrop', (root: HTMLElement) => root.querySelector<HTMLElement>('[data-sheet-layer="practice-settings"] .sheet-backdrop')?.click()],
    ['the close button', (root: HTMLElement) => root.querySelector<HTMLElement>('[data-sheet="practice-settings"] .sheet-close')?.click()],
    ['Android back', () => window.dispatchEvent(new CustomEvent('vocaldrill:back'))]
  ] as const)('closes S4a by %s and returns focus to the settings button', async (_name, close) => {
    const onTogglePlayback = vi.fn(async () => 'playing' as const);
    await openPractice(createTemplate(), { onTogglePlayback });
    openSettings();

    close(root);

    expect(isOpen('practice-settings')).toBe(false);
    expect(root.querySelector('[data-view="practice"]')).not.toBeNull();
    expect(root.querySelector('[data-practice-screen]')?.hasAttribute('inert')).toBe(false);
    expect(document.activeElement).toBe(root.querySelector('[data-action="open-practice-settings"]'));
    // A backdrop tap does not reach the transport under it.
    expect(onTogglePlayback).not.toHaveBeenCalled();
  });

  it('closes S4a on the first back and leaves practice on the second', async () => {
    const onLeavePractice = vi.fn(async () => true);
    const app = await openPractice(createTemplate(), { onLeavePractice });
    openSettings();

    expect(app.handleBack()).toBe('handled');
    expect(isOpen('practice-settings')).toBe(false);
    expect(onLeavePractice).not.toHaveBeenCalled();

    expect(app.handleBack()).toBe('handled');
    await vi.waitFor(() => expect(root.querySelector('[data-view="home"]')).not.toBeNull());
    expect(onLeavePractice).toHaveBeenCalledOnce();
  });

  it('opens the range sheet from the section button and nudges the range 0.1 s as before', async () => {
    const template = createTemplate();
    const onPracticeRangeChange = vi.fn(async (_id: string, segment: PracticeTemplate['segment']) => ({ ...template, segment }));
    const app = await openPractice(template, { onPracticeRangeChange });

    control('[data-action="open-range-sheet"]').click();
    expect(isOpen('range')).toBe(true);
    expect(sheet('range')?.contains(document.activeElement)).toBe(true);
    control('[data-action="range-end-later"]').click();

    expect(onPracticeRangeChange).toHaveBeenCalledWith('song-1', { startSec: 30, endSec: 60.1, sourceDurationSec: 120 });
    expect(control('[data-practice-range-end]').textContent).toBe('01:00.1');
    expect(control('[data-transport-range]').textContent).toBe('0:30.0–1:00.1');

    expect(app.handleBack()).toBe('handled');
    expect(isOpen('range')).toBe(false);
    expect(document.activeElement).toBe(root.querySelector('[data-action="open-range-sheet"]'));
  });

  it('keeps playback going while S4a opens and closes', async () => {
    const onTogglePlayback = vi.fn(async () => 'playing' as const);
    const app = await openPractice(createTemplate(), { onTogglePlayback });
    control('[data-action="toggle-playback"]').click();
    await vi.waitFor(() => expect(control('[data-action="toggle-playback"]').dataset.playbackState).toBe('playing'));

    openSettings();
    control('[data-action="tempo-down"]').click();
    app.handleBack();

    expect(onTogglePlayback).toHaveBeenCalledOnce();
    expect(control('[data-action="toggle-playback"]').dataset.playbackState).toBe('playing');
  });

  it('keeps a recording going while S4a opens and closes, with the recording mode locked', async () => {
    const onToggleRecording = vi.fn(async () => true);
    const app = await openPractice(createTemplate(), { onToggleRecording });
    app.setRecordingActive(true);

    openSettings();
    expect(control('[data-recording-mode="camera"]').disabled).toBe(true);
    app.handleBack();

    expect(onToggleRecording).not.toHaveBeenCalled();
    expect(control('[data-action="toggle-recording"]').dataset.recordingActive).toBe('true');
  });

  it('stays open and focused on the same control through re-renders', async () => {
    const onTogglePlayback = vi.fn(async () => 'playing' as const);
    const app = await openPractice(createTemplate(), { onTogglePlayback });
    openSettings();

    control('[data-recording-mode="camera"]').focus();
    control('[data-recording-mode="camera"]').click();
    expect(isOpen('practice-settings')).toBe(true);
    expect(focusedControl()).toBe('recording-mode-camera');

    app.setRecordingActive(true);
    app.setRecordingActive(false);
    expect(isOpen('practice-settings')).toBe(true);

    // A new run after an earlier one re-renders Practice.
    app.setPlaybackState('playing');
    app.setPlaybackState('idle');
    control('[data-action="rest-up"]').focus();
    app.setPlaybackState('playing');
    expect(isOpen('practice-settings')).toBe(true);
    expect(focusedControl()).toBe('rest-up');
    expect(root.querySelectorAll('[data-sheet-layer="practice-settings"]')).toHaveLength(1);
  });

  it('leaves no sheet behind at a pass boundary or when the view changes', async () => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:take'), revokeObjectURL: vi.fn() });
    const app = await openPractice();
    openSettings();
    control('[data-action="shift-up"]').click();

    app.setPracticePass(2, 3);
    app.setReferenceSemitoneShift(1, 1);
    expect(root.querySelectorAll('[data-sheet-layer="practice-settings"]')).toHaveLength(1);
    expect(isOpen('practice-settings')).toBe(true);

    app.showRecording(createRecording());
    expect(root.querySelector('[data-view="result-audio"]')).not.toBeNull();
    expect(root.querySelector('[data-sheet-layer]')).toBeNull();

    app.navigate('practice');
    expect(isOpen('practice-settings')).toBe(false);
  });

  it('keeps keyboard focus inside an open sheet', async () => {
    await openPractice();
    openSettings();
    const focusables = Array.from(sheet('practice-settings')?.querySelectorAll<HTMLElement>('button:not([disabled]), select:not([disabled]), input:not([disabled])') ?? []);
    const first = focusables[0];
    const last = focusables.at(-1);
    if (!first || !last) {
      throw new Error('the sheet has no focusable control');
    }

    last.focus();
    last.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(first);

    first.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(last);
  });

  it('brings keyboard focus that is outside an open sheet back into it on Tab', async () => {
    await openPractice();
    openSettings();
    // jsdom does not apply inert, so a control of the screen behind can still hold focus here.
    const behind = control('[data-practice-screen] [data-action="open-library"]');
    behind.focus();

    behind.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));

    expect(sheet('practice-settings')?.contains(document.activeElement)).toBe(true);
  });

  // Redesign §5-1 R1-1 S4a: the key "applies from the next repetition and shows while it is being prepared".
  it('shows the key waiting for the next pass in S4a and hides it once that pass plays at it', async () => {
    const app = await openPractice(createTemplate(), { onSemitoneChange: vi.fn() });
    openSettings();
    const pending = () => control<HTMLElement>('[data-sheet="practice-settings"] [data-key-pending]');
    expect(pending().hidden).toBe(true);

    app.setPlaybackState('playing');
    control('[data-action="shift-up"]').click();
    expect(pending().hidden).toBe(false);
    expect(pending().textContent).toBe('키 +1 반음 준비 중');

    app.setReferenceSemitoneShift(1, 1);
    expect(pending().hidden).toBe(true);
    expect(pending().textContent).toBe('');
  });

  // Redesign §5-1 R1-1 status line: "키 −2 준비 중" says a key waits for the next pass, so a key the playing pass
  // already plays at waits for nothing and the status line shows the playing pass again.
  it('says a key is being prepared only while it differs from the key the playing pass plays at', async () => {
    const app = await openPractice(createTemplate(), { onSemitoneChange: vi.fn(), onResetSemitone: vi.fn() });
    openSettings();
    const pending = () => control<HTMLElement>('[data-sheet="practice-settings"] [data-key-pending]');
    const status = () => control('.practice-message').textContent;
    app.setPlaybackState('playing');
    app.setReferenceSemitoneShift(0, 1);
    app.setPracticePass(2, 3);
    app.setPracticeMessage('2회차 재생 중');

    control('[data-action="shift-down"]').click();
    expect(status()).toBe('키 −1 준비 중 · 다음 반복부터 적용');
    expect(pending().textContent).toBe('키 -1 반음 준비 중');

    control('[data-action="shift-up"]').click();
    expect(status()).toBe('2회차 재생 중');
    expect(pending().hidden).toBe(true);

    control('[data-action="shift-up"]').click();
    expect(status()).toBe('키 +1 준비 중 · 다음 반복부터 적용');
    expect(pending().textContent).toBe('키 +1 반음 준비 중');

    control('[data-action="reset-key"]').click();
    expect(status()).toBe('2회차 재생 중');
    expect(pending().hidden).toBe(true);
  });

  // Redesign §5-1 R1-1 status line: the queued key notice stands in for the line it replaced, so a key back at the
  // playing pass's key shows that line again; playback stays 'playing' through a rest and a render wait.
  describe('status line when a queued key returns to the playing pass key', () => {
    const status = () => control('.practice-message').textContent;

    async function openWithPresenter(template: PracticeTemplate = createTemplate(), options: RenderAppOptions = {}) {
      const app = await openPractice(template, { onSemitoneChange: vi.fn(), onResetSemitone: vi.fn(), onTempoRateChange: vi.fn(), ...options });
      openSettings();
      const presenter = createPracticeProgressPresenter({
        view: app,
        locale: () => 'ko',
        activeSemitoneShift: () => template.semitoneShift,
        activeTempoRate: () => 1,
        templateLoopCount: () => template.loopCount
      });
      presenter.beginSongRun(template.loopCount);
      app.setPlaybackState('playing');
      presenter.handleSessionEvent({ type: 'play', pass: 1 });
      return presenter;
    }

    it('shows the rest message again after a key changed and returned during a rest', async () => {
      const presenter = await openWithPresenter();
      presenter.handleSessionEvent({ type: 'playback-started', pass: 1 });
      presenter.handleSessionEvent({ type: 'rest', nextPass: 2, durationMs: 2_000 });
      expect(status()).toBe('다음 2회차 전 휴식');

      control('[data-action="shift-up"]').click();
      expect(status()).toBe('키 +1 준비 중 · 다음 반복부터 적용');
      control('[data-action="shift-down"]').click();
      expect(status()).toBe('다음 2회차 전 휴식');

      presenter.handleSessionEvent({ type: 'rest-progress', nextPass: 2, remainingMs: 900, totalMs: 2_000 });
      control('[data-action="shift-up"]').click();
      control('[data-action="reset-key"]').click();
      expect(status()).toBe('다음 2회차 전 휴식');
      expect(control<HTMLElement>('[data-rest-label]').textContent).toBe(practiceRestLabel('ko', 2, 3, 1));
    });

    it('shows the render wait message again after a key changed and returned while the pass renders', async () => {
      const presenter = await openWithPresenter(createTemplate({ semitoneShift: 2 }));
      presenter.handleSessionEvent({ type: 'preparing-shift', pass: 1, semitoneShift: 2 });
      expect(status()).toBe('키 +2반음 준비 중');

      control('[data-action="shift-up"]').click();
      control('[data-action="shift-up"]').click();
      expect(status()).toBe('키 +4 준비 중 · 다음 반복부터 적용');
      control('[data-action="shift-down"]').click();
      expect(status()).toBe('키 +3 준비 중 · 다음 반복부터 적용');
      control('[data-action="shift-down"]').click();
      expect(status()).toBe('키 +2반음 준비 중');
    });

    it('shows a pending tempo notice again after a key changed and returned', async () => {
      const presenter = await openWithPresenter();
      presenter.handleSessionEvent({ type: 'playback-started', pass: 1 });
      control('[data-action="tempo-down"]').click();
      expect(status()).toBe('95% 속도는 다음 반복에 적용됩니다.');

      control('[data-action="shift-up"]').click();
      expect(status()).toBe('키 +1 준비 중 · 다음 반복부터 적용');
      control('[data-action="shift-down"]').click();
      expect(status()).toBe('95% 속도는 다음 반복에 적용됩니다.');
    });

    it('leaves a newer presenter message in place when the key returns', async () => {
      const presenter = await openWithPresenter();
      presenter.handleSessionEvent({ type: 'rest', nextPass: 2, durationMs: 2_000 });
      control('[data-action="shift-up"]').click();
      expect(status()).toBe('키 +1 준비 중 · 다음 반복부터 적용');

      presenter.handleSessionEvent({ type: 'play', pass: 2 });
      expect(status()).toBe('2회차 재생 중');
      control('[data-action="shift-down"]').click();
      expect(status()).toBe('2회차 재생 중');

      control('[data-action="shift-up"]').click();
      expect(status()).toBe('키 +1 준비 중 · 다음 반복부터 적용');
      control('[data-action="reset-key"]').click();
      expect(status()).toBe('2회차 재생 중');
    });

    it('shows the playing message again when that is what the queued key replaced', async () => {
      const presenter = await openWithPresenter();
      presenter.handleSessionEvent({ type: 'playback-started', pass: 1 });
      expect(status()).toBe('1회차 재생 중');

      control('[data-action="shift-down"]').click();
      expect(status()).toBe('키 −1 준비 중 · 다음 반복부터 적용');
      control('[data-action="shift-up"]').click();
      expect(status()).toBe('1회차 재생 중');
    });

    // A failed range save reverts the move, so its next-pass note is withdrawn also while the queued key hides it.
    describe('after a range move the queued key replaced', () => {
      const queuedRange = '바꾼 구간은 다음 반복부터 적용됩니다.';
      let rejectSave: (error: Error) => void = () => undefined;
      const onPracticeRangeChange = () => new Promise<never>((_resolve, reject) => {
        rejectSave = reject;
      });

      async function moveRangeWhilePlaying() {
        const presenter = await openWithPresenter(createTemplate(), { onPracticeRangeChange });
        presenter.handleSessionEvent({ type: 'playback-started', pass: 1 });
        control<HTMLElement>('[data-sheet-layer="practice-settings"] .sheet-backdrop').click();
        control('[data-action="open-range-sheet"]').click();
        control('[data-action="range-end-later"]').click();
        expect(status()).toBe(queuedRange);
        control('[data-action="close-sheet"]').click();
      }

      it('does not show the reverted move note again when the key returns after the save failed', async () => {
        await moveRangeWhilePlaying();
        openSettings();
        control('[data-action="shift-up"]').click();
        expect(status()).toBe('키 +1 준비 중 · 다음 반복부터 적용');

        rejectSave(new Error('quota'));
        await vi.waitFor(() => expect(control('[data-practice-range-end]').textContent).toBe('01:00.0'));
        expect(status()).toBe('키 +1 준비 중 · 다음 반복부터 적용');

        control('[data-action="shift-down"]').click();
        expect(status()).toBe('');
      });

      it('withdraws the reverted move note the same way without a key change', async () => {
        await moveRangeWhilePlaying();

        rejectSave(new Error('quota'));
        await vi.waitFor(() => expect(control('[data-practice-range-end]').textContent).toBe('01:00.0'));
        expect(status()).toBe('');
      });
    });
  });

  // Redesign §5-1 S4a (amended 2026-11-09): a stop that stays in Practice keeps the waiting key and tempo for the
  // replay; while stopped the status line keeps no waiting or progress notice and the lane shows no rest. The
  // session side of the replay is tested in tests/app-runtime.test.ts and tests/practice/practice-wiring.test.ts.
  describe('status line and S4a when playback stops while a key or tempo waits', () => {
    const status = () => control('.practice-message').textContent;
    const pending = () => control<HTMLElement>('[data-sheet="practice-settings"] [data-key-pending]');

    async function playWithPresenter(options: RenderAppOptions = {}) {
      const template = createTemplate();
      let activeShift = template.semitoneShift;
      const app = await openPractice(template, { onSemitoneChange: vi.fn(), onResetSemitone: vi.fn(), onTempoRateChange: vi.fn(), ...options });
      openSettings();
      const presenter = createPracticeProgressPresenter({
        view: app,
        locale: () => 'ko',
        activeSemitoneShift: () => activeShift,
        activeTempoRate: () => 1,
        templateLoopCount: () => template.loopCount
      });
      const startRun = () => {
        presenter.beginSongRun(template.loopCount);
        app.setPlaybackState('playing');
        presenter.handleSessionEvent({ type: 'play', pass: 1 });
        presenter.handleSessionEvent({ type: 'playback-started', pass: 1 });
      };
      startRun();
      return { app, presenter, startRun, setActiveShift: (shift: number) => { activeShift = shift; } };
    }

    it('withdraws the queued key notice when a microphone failure stops playback, and S4a shows that key with no pending note', async () => {
      let failMicrophone: (error: unknown) => void = () => undefined;
      const { app, startRun, setActiveShift } = await playWithPresenter({
        onStartPitchMonitor: (onFailure) => {
          failMicrophone = onFailure;
        }
      });
      control('[data-action="shift-up"]').click();
      expect(status()).toBe('키 +1 준비 중 · 다음 반복부터 적용');

      // The practice wiring stops practice and puts the transport to idle; then the failure reaches the app.
      app.setPlaybackState('idle');
      failMicrophone(new Error('track ended'));
      expect(status()).toBe('');
      expect(root.querySelector('[data-microphone-gate]')).not.toBeNull();
      expect(control('[data-practice-key]').textContent).toBe('+1 반음');

      control('[data-action="retry-microphone"]').click();
      openSettings();
      expect(pending().hidden).toBe(true);
      // The replayed session plays the promoted key.
      setActiveShift(1);
      startRun();
      expect(status()).toBe('1회차 재생 중');
      expect(control('[data-practice-key]').textContent).toBe('+1 반음');
      expect(pending().hidden).toBe(true);
    });

    it('withdraws the queued key notice that replaced a rest message, and brings that message back neither stopped nor replayed', async () => {
      const { app, presenter, startRun } = await playWithPresenter();
      presenter.handleSessionEvent({ type: 'rest', nextPass: 2, durationMs: 2_000 });
      control('[data-action="shift-up"]').click();
      expect(status()).toBe('키 +1 준비 중 · 다음 반복부터 적용');

      app.setPlaybackState('idle');
      expect(status()).toBe('');
      control('[data-action="shift-down"]').click();
      expect(status()).toBe('');

      startRun();
      control('[data-action="shift-up"]').click();
      expect(status()).toBe('키 +1 준비 중 · 다음 반복부터 적용');
      control('[data-action="shift-down"]').click();
      expect(status()).toBe('1회차 재생 중');
    });

    it('withdraws the queued tempo notice when playback stops while the tempo waits', async () => {
      const { app } = await playWithPresenter();
      control('[data-action="tempo-down"]').click();
      expect(status()).toBe('95% 속도는 다음 반복에 적용됩니다.');

      app.setPlaybackState('idle');

      expect(status()).toBe('');
      expect(control('[data-practice-tempo]').textContent).toContain('95');
    });

    it('shows the playback failure, not the queued key notice, when a failure stops playback', async () => {
      const { app, presenter } = await playWithPresenter();
      control('[data-action="shift-up"]').click();

      presenter.handleSessionEvent({ type: 'playback-failed', reason: 'unknown' });
      expect(status()).toBe('');
      app.setPlaybackFailure('unknown');

      expect(status()).toBe(playbackFailureMessage('ko', 'unknown'));
      expect(pending().hidden).toBe(true);
    });

    it('withdraws the background pause notice and shows the playback failure when a failed background pause stops playback', async () => {
      const { app, presenter } = await playWithPresenter();
      presenter.handleSessionEvent({ type: 'playback-backgrounded' });
      expect(status()).toBe('앱이 백그라운드로 전환되어 재생을 일시정지했습니다.');

      // main.ts stops the session, reports the failure through the presenter and then shows it.
      presenter.handleSessionEvent({ type: 'playback-failed', reason: 'unknown' });
      expect(status()).toBe('');
      app.setPlaybackFailure('unknown');
      expect(status()).toBe(playbackFailureMessage('ko', 'unknown'));
    });

    it('withdraws the rest and the interruption notices when playback stops', async () => {
      const { app, presenter, startRun } = await playWithPresenter();
      presenter.handleSessionEvent({ type: 'rest', nextPass: 2, durationMs: 2_000 });
      expect(status()).toBe('다음 2회차 전 휴식');
      app.setPlaybackState('idle');
      expect(status()).toBe('');

      startRun();
      presenter.handleSessionEvent({ type: 'playback-interrupted' });
      expect(status()).toBe('다른 앱이나 시스템이 오디오를 가져가 재생이 중단되었습니다.');
      app.setPlaybackState('idle');
      expect(status()).toBe('');
    });

    it('keeps the status line empty when the key moves to another key while stopped', async () => {
      const { app } = await playWithPresenter();
      control('[data-action="shift-up"]').click();
      app.setPlaybackState('idle');

      control('[data-action="shift-up"]').click();
      expect(status()).toBe('');
      control('[data-action="shift-up"]').click();
      expect(status()).toBe('');
      expect(control('[data-practice-key]').textContent).toBe('+3 반음');
    });

    it('withdraws the next-pass preparing notice when playback stops during the render wait, also after a key change', async () => {
      const { app, presenter, setActiveShift } = await playWithPresenter();
      presenter.handleSessionEvent({ type: 'rest', nextPass: 2, durationMs: 2_000 });
      control('[data-action="shift-up"]').click();
      setActiveShift(1);
      presenter.handleSessionEvent({ type: 'play', pass: 2 });
      presenter.handleSessionEvent({ type: 'preparing-shift', pass: 2, semitoneShift: 1 });
      expect(status()).toBe('키 +1반음 준비 중');

      app.setPlaybackState('idle');
      expect(status()).toBe('');
      control('[data-action="shift-down"]').click();
      expect(status()).toBe('');
    });

    it('withdraws the playing notice when playback stops while a tempo-only pass renders', async () => {
      const { app, presenter } = await playWithPresenter();
      control('[data-action="tempo-down"]').click();
      presenter.handleSessionEvent({ type: 'rest', nextPass: 2, durationMs: 2_000 });
      presenter.handleSessionEvent({ type: 'play', pass: 2 });
      // A tempo-only render reports a zero shift, so the playing message stays during the render wait.
      presenter.handleSessionEvent({ type: 'preparing-shift', pass: 2, semitoneShift: 0 });
      expect(status()).toBe('2회차 재생 중');

      app.setPlaybackState('idle');
      expect(status()).toBe('');
    });

    it('withdraws the queued range notice when playback stops while a moved range waits', async () => {
      const { app } = await playWithPresenter({ onPracticeRangeChange: () => new Promise<never>(() => undefined) });
      control<HTMLElement>('[data-sheet-layer="practice-settings"] .sheet-backdrop').click();
      control('[data-action="open-range-sheet"]').click();
      control('[data-action="range-end-later"]').click();
      expect(status()).toBe('바꾼 구간은 다음 반복부터 적용됩니다.');

      app.setPlaybackState('idle');
      expect(status()).toBe('');
    });

    it('keeps a message that is no waiting or progress notice when playback stops', async () => {
      const { app } = await playWithPresenter();
      control('[data-action="shift-up"]').click();
      const saveFailure = uiFeedbackMessage('ko', 'recording-write-failed');
      app.setPracticeMessage(saveFailure);

      app.setPlaybackState('idle');
      expect(status()).toBe(saveFailure);
    });

    it('restores a failure the queued key notice stood in for when playback stops', async () => {
      const { app } = await playWithPresenter({ onPracticeRepeatSettingsChange: async () => { throw new Error('quota'); } });
      const saveFailure = uiFeedbackMessage('ko', 'repeat-settings-save-failed');
      control('[data-action="loop-count-up"]').click();
      await vi.waitFor(() => expect(status()).toBe(saveFailure));
      control('[data-action="shift-up"]').click();
      expect(status()).toBe('키 +1 준비 중 · 다음 반복부터 적용');

      app.setPlaybackState('idle');
      expect(status()).toBe(saveFailure);
      control('[data-action="shift-down"]').click();
      expect(status()).toBe(saveFailure);
    });

    // A repeat change mid-run governs the next pass boundary (practice-reliability-and-ux §6, maintenance-hardening
    // "Practice pass state"): the transport "반복 n/N" and the rest before the next pass show the total the session
    // plays to, and a stop withdraws the notices of added passes.
    describe('with the real song session after a repeat count changed mid-run', () => {
      async function playWithSession(overrides: Partial<PracticeTemplate> = {}, initialLoopCount: number | null = 5) {
        let current = createTemplate({ restSeconds: 0, ...overrides });
        const ends: Array<() => void> = [];
        const port = {
          play: vi.fn(async (request: { onEnded: () => void }) => {
            ends.push(request.onEnded);
            return 'started' as const;
          }),
          pause: vi.fn(async () => undefined),
          resume: vi.fn(async () => undefined),
          stop: vi.fn()
        };
        let presenter: ReturnType<typeof createPracticeProgressPresenter> | null = null;
        const session = new LocalPracticeSession(port, () => undefined, (event) => presenter?.handleSessionEvent(event));
        session.setTemplate(current);
        const app = await openPractice(current, {
          onTogglePlayback: async () => {
            presenter?.beginSongRun(current.loopCount);
            await session.start();
            return session.playbackState;
          },
          // As main.ts: a saved repeat change updates the current template and the playing session.
          onPracticeRepeatSettingsChange: async (settings) => {
            current = { ...current, ...settings };
            session.updateRepeatSettings(settings);
            return current;
          }
        });
        presenter = createPracticeProgressPresenter({
          view: app,
          locale: () => 'ko',
          activeSemitoneShift: () => session.activeSemitoneShift,
          activeTempoRate: () => session.activeTempoRate,
          templateLoopCount: () => current.loopCount
        });
        control('[data-action="toggle-playback"]').click();
        await vi.waitFor(() => expect(status()).toBe('1회차 재생 중'));
        openSettings();
        // Steps the repeats and then the rest one button press at a time, each press saved before the next.
        const changeRepeats = async (loopCount: number, restSeconds = current.restSeconds) => {
          await pressRepeat(loopCount > current.loopCount ? 'loop-count-up' : 'loop-count-down', Math.abs(loopCount - current.loopCount));
          await pressRepeat(restSeconds > current.restSeconds ? 'rest-up' : 'rest-down', Math.abs(restSeconds - current.restSeconds) * 2);
          expect(current).toMatchObject({ loopCount, restSeconds });
        };
        if (initialLoopCount !== null) {
          await changeRepeats(initialLoopCount);
        }
        // The practice wiring's stop for a microphone failure, a failed background pause or a recording teardown.
        const stopPractice = () => {
          session.stop();
          app.setPlaybackState('idle');
          app.setRestCountdown(null);
        };
        return { app, ends, stopPractice, changeRepeats };
      }
      const stage = () => control('.practice-stage').textContent;
      const restLabel = () => control('[data-rest-label]').textContent;
      const transportState = () => control('[data-action="toggle-playback"]').dataset.playbackState;

      const endPass = async (ends: Array<() => void>) => {
        const passes = ends.length;
        ends.at(-1)?.();
        await vi.waitFor(() => expect(ends.length).toBe(passes + 1));
      };

      it('keeps the total of the playing pass and shows the new total from the next pass', async () => {
        const { ends } = await playWithSession();
        expect(stage()).toBe('1/3회');

        await endPass(ends);
        expect(stage()).toBe('2/5회');
        await endPass(ends);
        await endPass(ends);
        expect(stage()).toBe('4/5회');
        expect(status()).toBe('4회차 재생 중');
      });

      it('withdraws the playing notice of an added pass when playback stops', async () => {
        const { ends, stopPractice } = await playWithSession();
        await endPass(ends);
        await endPass(ends);
        await endPass(ends);
        expect(status()).toBe('4회차 재생 중');

        stopPractice();
        expect(status()).toBe('');
      });

      it('withdraws the rest notice before an added pass when playback stops', async () => {
        const { ends, stopPractice } = await playWithSession({ restSeconds: 1 });
        vi.useFakeTimers();
        try {
          for (let pass = 1; pass <= 3; pass += 1) {
            ends.at(-1)?.();
            await vi.advanceTimersByTimeAsync(0);
            expect(status()).toBe(`다음 ${pass + 1}회차 전 휴식`);
            await vi.advanceTimersByTimeAsync(1_100);
            expect(status()).toBe(`${pass + 1}회차 재생 중`);
          }
          ends.at(-1)?.();
          await vi.advanceTimersByTimeAsync(0);
          expect(status()).toBe('다음 5회차 전 휴식');

          stopPractice();
          expect(status()).toBe('');
        } finally {
          vi.useRealTimers();
        }
      });

      it('shows a total raised during the last pass in the rest after it and in the pass it leads to', async () => {
        const { ends, changeRepeats } = await playWithSession({ restSeconds: 0 }, null);
        await endPass(ends);
        await endPass(ends);
        expect(stage()).toBe('3/3회');
        await changeRepeats(5, 2);
        expect(stage()).toBe('3/3회');

        vi.useFakeTimers();
        try {
          ends.at(-1)?.();
          await vi.advanceTimersByTimeAsync(0);
          expect(status()).toBe('다음 4회차 전 휴식');
          expect(restLabel()).toBe(practiceRestLabel('ko', 4, 5, 2));
          expect(stage()).toBe('3/5회');

          await vi.advanceTimersByTimeAsync(2_100);
          expect(status()).toBe('4회차 재생 중');
          expect(stage()).toBe('4/5회');
        } finally {
          vi.useRealTimers();
        }
      });

      it('completes after the playing pass when repeats are lowered below the next pass', async () => {
        const { ends, changeRepeats } = await playWithSession({ loopCount: 4, restSeconds: 0 }, null);
        await endPass(ends);
        await endPass(ends);
        expect(stage()).toBe('3/4회');
        await changeRepeats(3);
        expect(stage()).toBe('3/4회');

        const passes = ends.length;
        ends.at(-1)?.();
        await vi.waitFor(() => expect(status()).toBe(practiceRuntimeMessage('ko', 'complete')));
        expect(ends).toHaveLength(passes);
        expect(stage()).toBe('1/3회');
        expect(transportState()).toBe('idle');
      });

      // The session plays the pass a rest already in progress leads to, then completes: that pass is the last one.
      it('counts the pass a rest in progress leads to as the last one when repeats are lowered during that rest', async () => {
        const { ends, changeRepeats } = await playWithSession({ loopCount: 5, restSeconds: 2 }, null);
        vi.useFakeTimers();
        try {
          for (let pass = 1; pass <= 2; pass += 1) {
            ends.at(-1)?.();
            await vi.advanceTimersByTimeAsync(2_100);
          }
          expect(status()).toBe('3회차 재생 중');
          ends.at(-1)?.();
          await vi.advanceTimersByTimeAsync(0);
          expect(restLabel()).toBe(practiceRestLabel('ko', 4, 5, 2));
          await changeRepeats(3);
          expect(restLabel()).toBe(practiceRestLabel('ko', 4, 5, 2));

          await vi.advanceTimersByTimeAsync(2_100);
          expect(status()).toBe('4회차 재생 중');
          expect(stage()).toBe('4/4회');

          ends.at(-1)?.();
          await vi.advanceTimersByTimeAsync(0);
          expect(status()).toBe(practiceRuntimeMessage('ko', 'complete'));
          expect(stage()).toBe('1/3회');
        } finally {
          vi.useRealTimers();
        }
      });
    });
  });

  // A repeat save stores the repeats only: the key and tempo the student changed before it stay as shown and as requested.
  it('keeps the key and tempo changed before a repeat save in S4a and in the session', async () => {
    const template = createTemplate();
    const onSemitoneChange = vi.fn();
    const onTempoRateChange = vi.fn();
    const onPracticeRepeatSettingsChange = vi.fn(async ({ loopCount, restSeconds }: Pick<PracticeTemplate, 'loopCount' | 'restSeconds'>) => ({ ...template, loopCount, restSeconds }));
    await openPractice(template, { onSemitoneChange, onTempoRateChange, onPracticeRepeatSettingsChange });
    openSettings();
    control('[data-action="shift-up"]').click();
    control('[data-action="shift-up"]').click();
    control('[data-action="tempo-down"]').click();
    control('[data-action="loop-count-up"]').click();
    control<HTMLElement>('[data-sheet-layer="practice-settings"] .sheet-backdrop').click();
    await vi.waitFor(() => expect(onPracticeRepeatSettingsChange).toHaveBeenCalledWith({ loopCount: 4, restSeconds: template.restSeconds }));
    await vi.waitFor(() => expect(control<HTMLButtonElement>('[data-action="loop-count-up"]').disabled).toBe(false));

    openSettings();
    expect(control('[data-practice-key]').textContent).toBe('+2 반음');
    control('[data-action="shift-up"]').click();
    control('[data-action="tempo-down"]').click();

    expect(control('[data-practice-key]').textContent).toBe('+3 반음');
    // The session takes key steps: it was asked for +1 three times.
    expect(onSemitoneChange.mock.calls.map(([step]) => step)).toEqual([1, 1, 1]);
    expect(control('[data-practice-tempo]').textContent).toBe('90%');
    expect(onTempoRateChange).toHaveBeenLastCalledWith(0.9);
  });

  it('disables key and tempo with the reason on a low-memory device and keeps the other settings usable', async () => {
    await openPractice(createTemplate(), { pitchShiftEnabled: false, pitchShiftReason: 'insufficient-memory' });
    openSettings();
    const settings = sheet('practice-settings');

    for (const action of ['shift-down', 'shift-up', 'tempo-down', 'tempo-up', 'reset-tempo']) {
      expect(settings?.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)?.disabled, action).toBe(true);
    }
    expect(settings?.querySelector('[data-sheet-row="key"] .capability-message')?.textContent).not.toBe('');
    for (const selector of ['[data-action="loop-count-down"]', '[data-action="loop-count-up"]', '[data-action="rest-down"]', '[data-action="rest-up"]', '[data-action="toggle-reference-display"]', '[data-action="viewport-highest-down"]', '[data-action="viewport-highest-up"]', '[data-recording-mode="camera"]', '[data-action="rerun-reference-analysis"]']) {
      expect(settings?.querySelector<HTMLButtonElement>(selector)?.disabled, selector).toBe(false);
    }
  });

  it('offers only the reference display, graph range and recording mode for a warm-up', async () => {
    await openPractice(createWarmup());
    openSettings();
    const settings = sheet('practice-settings');

    for (const selector of ['[data-action="shift-up"]', '[data-action="tempo-up"]', '[data-action="loop-count-up"]', '[data-practice-loop-count]', '[data-action="rest-up"]', '[data-practice-rest]', '[name="practice-title"]']) {
      expect(settings?.querySelector(selector), selector).toBeNull();
    }
    for (const selector of ['[data-action="toggle-reference-display"]', '[data-action="viewport-highest-up"]', '[data-pitch-viewport-highest]', '[data-recording-mode="audio"]']) {
      expect(settings?.querySelector(selector), selector).not.toBeNull();
    }
    expect(Array.from(settings?.querySelectorAll<HTMLElement>('[data-sheet-row]') ?? []).map((row) => row.dataset.sheetRow)).toEqual(['reference', 'graph-range', 'recording-mode']);
    expect(layer('range')).toBeNull();
  });
  // Redesign 2026-11 §4 R1-4: S4a has no song name any more (it moved to My songs), and a song has "기준 다시 만들기",
  // off with the progress while an analysis runs; a warm-up and free sing have no such button.
  describe('S4a in R1-4', () => {
    const rerun = () => sheet('practice-settings')?.querySelector<HTMLButtonElement>('[data-action="rerun-reference-analysis"]') ?? null;

    it('has no song name field for a song or a warm-up', async () => {
      await openPractice();
      openSettings();
      expect(sheet('practice-settings')?.querySelector('[name="practice-title"]')).toBeNull();
      expect(sheet('practice-settings')?.querySelector('[data-sheet-row="title"]')).toBeNull();
    });

    it('makes the reference of a song again from its own row and stays open', async () => {
      const onRerunReferenceAnalysis = vi.fn();
      await openPractice(createTemplate(), { onRerunReferenceAnalysis });
      openSettings();

      expect(rerun()?.closest('[data-sheet-row]')?.getAttribute('data-sheet-row')).toBe('reference-rerun');
      expect(rerun()?.textContent?.trim()).toBe('기준 다시 만들기');
      rerun()?.click();

      expect(onRerunReferenceAnalysis).toHaveBeenCalledTimes(1);
      expect(isOpen('practice-settings')).toBe(true);
    });

    it('turns the button off and shows the progress while an analysis runs, and on again when it ends', async () => {
      const onRerunReferenceAnalysis = vi.fn();
      const app = await openPractice(createTemplate(), { onRerunReferenceAnalysis });
      app.setReferenceAnalysisProgress(0);
      openSettings();

      expect(rerun()?.disabled).toBe(true);
      expect(sheet('practice-settings')?.querySelector('[data-rerun-progress]')?.textContent).toBe('기준 만드는 중 0%');
      app.setReferenceAnalysisProgress(42);
      expect(sheet('practice-settings')?.querySelector('[data-rerun-progress]')?.textContent).toBe('기준 만드는 중 42%');
      expect(isOpen('practice-settings')).toBe(true);
      rerun()?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(onRerunReferenceAnalysis).not.toHaveBeenCalled();

      app.setReferenceAnalysisProgress(null);
      expect(rerun()?.disabled).toBe(false);
      expect(sheet('practice-settings')?.querySelector('[data-rerun-progress]')?.textContent ?? '').toBe('');
    });

    it('offers no rerun for a warm-up', async () => {
      await openPractice(createWarmup());
      openSettings();

      expect(rerun()).toBeNull();
    });
  });
  // Redesign 2026-11 §6 "R3-1 개정: 녹음 모드": the whole-song switch and its "고급" row are gone, and the recording mode
  // is locked unless the recorder is idle (the record mode on counts as not idle).
  describe('the recording mode lock and no whole-song switch (R3-1 record mode)', () => {
    it.each([['a song', createTemplate()], ['a warm-up', createWarmup()], ['free sing', null]] as const)('has no advanced row or whole-song switch for %s', async (_name, template) => {
      if (template) {
        await openPractice(template);
      } else {
        renderApp();
        root.querySelector<HTMLButtonElement>('[data-action="start-free-sing"]')?.click();
        await vi.waitFor(() => expect(root.querySelector('[data-view="practice"]')).not.toBeNull());
      }
      openSettings();

      expect(sheet('practice-settings')?.querySelector('[data-sheet-row="advanced"]')).toBeNull();
      expect(sheet('practice-settings')?.querySelector('[data-action="toggle-whole-song-recording"]')).toBeNull();
    });

    it.each(['on', 'take-recording', 'recording'] as const)('locks the recording mode while the recorder is %s, and a press changes nothing', async (state) => {
      const app = await openPractice(createTemplate());
      openSettings();

      app.setRecordingState(state);

      expect(control('[data-recording-mode="camera"]').disabled).toBe(true);
      expect(control('[data-recording-mode="audio"]').disabled).toBe(true);
      control('[data-recording-mode="camera"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(control('[data-recording-mode="audio"]').getAttribute('aria-pressed')).toBe('true');

      app.setRecordingState('idle');
      expect(control('[data-recording-mode="camera"]').disabled).toBe(false);
    });

    // A new render of the Practice screen (here the language changes) draws the lock from the recorder's state, not from a press.
    it.each(['on', 'take-recording'] as const)('keeps the recording mode locked while the recorder is %s when the screen is drawn again', async (state) => {
      const app = await openPractice();
      app.setRecordingState(state);

      app.setLanguagePreference('en');
      openSettings();

      expect(control('[data-recording-mode="camera"]').disabled).toBe(true);
      expect(control('[data-recording-mode="audio"]').disabled).toBe(true);
    });

    it('hands focus from a locked control to the close button', async () => {
      const app = await openPractice();
      openSettings();
      control('[data-recording-mode="camera"]').focus();

      app.setRecordingState('on');

      expect(focusedControl()).toBe('close');
    });
  });
});
