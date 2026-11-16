// @vitest-environment jsdom

import { LocalPracticeSession } from '../../src/app-runtime';
import type { PitchShiftCapability } from '../../src/audio/pitch-shift';
import type { WarmupAudioEngine, WarmupProgressEvent } from '../../src/audio/warmup-engine';
import { handlePracticeRuntimeFailure } from '../../src/practice/lifecycle';
import { createPracticeProgressPresenter, type PracticeProgressPresenter } from '../../src/practice/practice-progress-presenter';
import { createPracticeWiring, type PracticeWiring } from '../../src/practice/practice-wiring';
import { stopRecordingBeforePracticeTeardown } from '../../src/practice/recording-lifecycle';
import type { LocalRecording, PracticeTemplate, RecordingSummary } from '../../src/storage/local-store';
import { renderApp as renderProductionApp, type LocalPracticeApp, type RenderAppOptions } from '../../src/ui/app';

// The store calls of YouTube songs, which these tests never make.
const noYouTubeSong = async (): Promise<never> => {
  throw new Error('This test has no YouTube song');
};

// Redesign 2026-11 §4 (Android back rules), §9.1 (the app's back action) and §9.2 (the practice activity signal).

function createTemplate(overrides: Partial<PracticeTemplate> = {}): PracticeTemplate {
  return {
    id: 'template-1',
    name: 'Chorus',
    type: 'song',
    source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 180, sizeBytes: 10, decodeStatus: 'ready', blobKey: 'template-1:source' },
    segment: null,
    semitoneShift: 0,
    loopCount: 3,
    restSeconds: 2,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  };
}

function createWarmupTemplate(): PracticeTemplate {
  return createTemplate({
    id: 'warmup-1',
    name: 'Scale',
    type: 'warmup',
    loopCount: 2,
    restSeconds: 0,
    warmup: { kind: 'scale', root: 'C3', bpm: 80, passes: 2, startNote: 'C3', highestNote: 'C4', stepDegrees: 2, direction: 'up' }
  });
}

function createRecording(overrides: Partial<LocalRecording> = {}): LocalRecording {
  return {
    id: 'recording-1',
    templateId: 'template-1',
    mimeType: 'audio/webm;codecs=opus',
    hasVideo: false,
    width: null,
    height: null,
    frameRate: null,
    audioBitrate: 128_000,
    durationMs: 65_000,
    createdAt: Date.UTC(2026, 6, 1, 12, 0, 0),
    isFinal: true,
    blob: new Blob(['take'], { type: 'audio/webm;codecs=opus' }),
    pitchSamples: [],
    ...overrides
  };
}

function createSummary(): RecordingSummary {
  return {
    id: 'recording-1',
    templateId: 'template-1',
    templateName: 'Chorus',
    hasVideo: false,
    durationMs: 65_000,
    sizeBytes: 2_400_000,
    createdAt: Date.UTC(2026, 6, 1, 12, 0, 0)
  };
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve: (value) => resolve(value) };
}

async function settle(rounds = 5): Promise<void> {
  for (let round = 0; round < rounds; round += 1) {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  }
}

describe('the app back action (§4 back rules, §9.1)', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.append(root);
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:take'), revokeObjectURL: vi.fn() });
    // A tab switch shows the new tab from its top; jsdom has no scrolling.
    vi.stubGlobal('scrollTo', vi.fn());
  });

  afterEach(() => {
    root.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function renderApp(options: Parameters<typeof renderProductionApp>[1] = {}): LocalPracticeApp {
    return renderProductionApp(root, {
      locale: 'en',
      languagePreference: 'en',
      onStartPitchMonitor: () => undefined,
      ...options
    });
  }

  function currentView(): string | undefined {
    return root.querySelector<HTMLElement>('[data-view]')?.dataset.view;
  }

  function click(selector: string): void {
    const element = root.querySelector<HTMLElement>(selector);
    if (!element) {
      throw new Error(`${selector} is not rendered`);
    }
    element.click();
  }

  // A song opens from Home's recent songs, a warm-up made earlier from My songs (redesign §4 R1-4).
  function openFromLibrary(template: PracticeTemplate): void {
    if (template.type === 'warmup') {
      click('[data-action="open-my-songs"]');
    }
    click(`[data-action="open-template"][data-template-id="${template.id}"]`);
  }

  async function openPractice(app: LocalPracticeApp, template = createTemplate()): Promise<void> {
    app.setTemplates([template]);
    openFromLibrary(template);
    await vi.waitFor(() => expect(currentView()).toBe('practice'));
  }

  async function openSavedRecordingFromSettings(): Promise<void> {
    click('[data-action="open-settings"]');
    await vi.waitFor(() => expect(root.querySelector('[data-action="open-saved-recording"]')).not.toBeNull());
    click('[data-action="open-saved-recording"]');
    await vi.waitFor(() => expect(currentView()).toBe('result-audio'));
  }

  function back(): void {
    window.dispatchEvent(new CustomEvent('vocaldrill:back'));
  }

  describe('a dialog-like state closes like its cancel control and the view stays', () => {
    it('closes the My songs template deletion dialog without deleting', () => {
      const onDeleteTemplate = vi.fn();
      const onOverlayOpenChange = vi.fn();
      const app = renderApp({ onDeleteTemplate, onOverlayOpenChange });
      app.setTemplates([createTemplate()]);
      click('[data-action="open-my-songs"]');
      click('[data-action="toggle-song-row"]');
      click('[data-action="request-delete-template"]');
      expect(root.querySelector('[data-action="cancel-delete-template"]')).not.toBeNull();

      expect(app.handleBack()).toBe('handled');

      expect(root.querySelector('[data-action="cancel-delete-template"]')).toBeNull();
      expect(currentView()).toBe('my-songs');
      expect(onDeleteTemplate).not.toHaveBeenCalled();
      expect(onOverlayOpenChange).toHaveBeenLastCalledWith(false);
    });

    it('closes the Settings saved-recording deletion dialog without deleting', async () => {
      const onDeleteRecording = vi.fn();
      const app = renderApp({ onDeleteRecording, onListRecordings: async () => [createSummary()] });
      click('[data-action="open-settings"]');
      await vi.waitFor(() => expect(root.querySelector('[data-action="request-delete-saved-recording"]')).not.toBeNull());
      click('[data-action="request-delete-saved-recording"]');
      expect(root.querySelector('[data-action="cancel-delete-saved-recording"]')).not.toBeNull();

      expect(app.handleBack()).toBe('handled');

      expect(root.querySelector('[data-action="cancel-delete-saved-recording"]')).toBeNull();
      expect(currentView()).toBe('settings');
      expect(onDeleteRecording).not.toHaveBeenCalled();
    });

    it('closes the Settings delete-all dialog without deleting', () => {
      const onDeleteAllData = vi.fn();
      const app = renderApp({ onDeleteAllData });
      click('[data-action="open-settings"]');
      click('[data-action="request-delete-all-data"]');
      expect(root.querySelector('[data-action="cancel-delete-all-data"]')).not.toBeNull();

      expect(app.handleBack()).toBe('handled');

      expect(root.querySelector('[data-action="cancel-delete-all-data"]')).toBeNull();
      expect(currentView()).toBe('settings');
      expect(onDeleteAllData).not.toHaveBeenCalled();
    });

    // Bypass (b): back on the headphones check must not start the recording it guards.
    it('closes the recording preflight, stays in Practice and starts no recording', async () => {
      const onToggleRecording = vi.fn(async () => true);
      const onLeavePractice = vi.fn(async () => true);
      const app = renderApp({ onOpenTemplate: async () => createTemplate(), onToggleRecording, onLeavePractice });
      await openPractice(app);
      click('[data-action="toggle-recording"]');
      expect(root.querySelector('[data-action="cancel-recording-preflight"]')).not.toBeNull();

      expect(app.handleBack()).toBe('handled');
      await settle();

      expect(root.querySelector('[data-action="cancel-recording-preflight"]')).toBeNull();
      expect(currentView()).toBe('practice');
      expect(onToggleRecording).not.toHaveBeenCalled();
      expect(onLeavePractice).not.toHaveBeenCalled();
    });

    // Bypass (f): back on the result deletion confirm keeps the recording.
    it('closes the result deletion confirm and keeps the recording on its result page', async () => {
      const onDeleteRecording = vi.fn();
      const app = renderApp({ onDeleteRecording });
      app.showRecording(createRecording());
      expect(currentView()).toBe('result-audio');
      click('[data-action="request-delete-recording"]');
      expect(root.querySelector('[data-action="cancel-delete-recording"]')).not.toBeNull();

      expect(app.handleBack()).toBe('handled');
      await settle();

      expect(root.querySelector('[data-action="cancel-delete-recording"]')).toBeNull();
      expect(currentView()).toBe('result-audio');
      expect(root.querySelector('audio[data-local-media]')?.getAttribute('src')).toBe('blob:take');
      expect(onDeleteRecording).not.toHaveBeenCalled();
    });
  });

  describe('Practice leaves like its End practice control', () => {
    it('goes Home after the practice teardown', async () => {
      const onLeavePractice = vi.fn(async () => true);
      const app = renderApp({ onOpenTemplate: async () => createTemplate(), onLeavePractice });
      await openPractice(app);

      expect(app.handleBack()).toBe('handled');

      await vi.waitFor(() => expect(currentView()).toBe('home'));
      expect(onLeavePractice).toHaveBeenCalledOnce();
    });

    it('with a recording active, stops it and shows its result', async () => {
      let app: LocalPracticeApp | null = null;
      // The production handler stops the recording, which shows its result, and keeps the app from going Home.
      const onLeavePractice = vi.fn(async () => {
        app?.showRecording(createRecording());
        return false;
      });
      app = renderApp({ onOpenTemplate: async () => createTemplate(), onLeavePractice });
      await openPractice(app);
      app.setRecordingActive(true);

      expect(app.handleBack()).toBe('handled');

      await vi.waitFor(() => expect(currentView()).toBe('result-audio'));
      expect(onLeavePractice).toHaveBeenCalledOnce();
    });

    // Bypass (a): a second back while the first leave is still tearing down is ignored.
    it('leaves once when back is pressed twice fast', async () => {
      const teardown = createDeferred<boolean>();
      const onLeavePractice = vi.fn(() => teardown.promise);
      const onCancelPendingTemplateLoad = vi.fn();
      const errors: unknown[] = [];
      const onError = (event: ErrorEvent) => errors.push(event.error);
      window.addEventListener('error', onError);
      const app = renderApp({ onOpenTemplate: async () => createTemplate(), onLeavePractice, onCancelPendingTemplateLoad });
      await openPractice(app);
      const cancelsBefore = onCancelPendingTemplateLoad.mock.calls.length;

      expect(app.handleBack()).toBe('handled');
      back();

      expect(onLeavePractice).toHaveBeenCalledOnce();
      expect(onCancelPendingTemplateLoad).toHaveBeenCalledTimes(cancelsBefore + 1);
      teardown.resolve(true);
      await vi.waitFor(() => expect(currentView()).toBe('home'));
      window.removeEventListener('error', onError);
      expect(errors).toEqual([]);
    });
  });

  describe('a sub-page goes back like its back control', () => {
    it('goes Home from Settings', () => {
      const app = renderApp();
      click('[data-action="open-settings"]');
      expect(currentView()).toBe('settings');

      expect(app.handleBack()).toBe('handled');

      expect(currentView()).toBe('home');
    });

    it('goes Home from a result shown after recording', () => {
      const app = renderApp();
      app.showRecording(createRecording());

      expect(app.handleBack()).toBe('handled');

      expect(currentView()).toBe('home');
    });

    // Bypass (e): a result opened from Settings returns to Settings, not Home.
    it('returns to Settings from a result opened from Settings', async () => {
      const app = renderApp({
        onListRecordings: async () => [createSummary()],
        onOpenSavedRecording: async () => createRecording()
      });
      await openSavedRecordingFromSettings();

      expect(app.handleBack()).toBe('handled');

      expect(currentView()).toBe('settings');
    });
  });

  describe('a root view asks to exit (the app goes to the background)', () => {
    it('exits from Home and keeps Home', () => {
      const app = renderApp();

      expect(app.handleBack()).toBe('exit');

      expect(currentView()).toBe('home');
    });

    // Bypass (c): the ad choice is not skipped; it stays unknown and asks again (redesign §4 R1-5: the S12 sheet).
    it('exits from the Android ad choice sheet without recording a consent choice, and the sheet stays', () => {
      const onAdConsentChange = vi.fn();
      const onAdChoice = vi.fn();
      const app = renderApp({ platform: 'android', adConsent: 'unknown', practiceVisited: true, onAdConsentChange, onAdChoice });
      expect(currentView()).toBe('home');
      expect(root.querySelector<HTMLElement>('[data-sheet-layer="ad-choice"]')?.hidden).toBe(false);

      expect(app.handleBack()).toBe('exit');
      expect(app.handleBack()).toBe('exit');

      expect(currentView()).toBe('home');
      expect(root.querySelector<HTMLElement>('[data-sheet-layer="ad-choice"]')?.hidden).toBe(false);
      expect(onAdConsentChange).not.toHaveBeenCalled();
      expect(onAdChoice).not.toHaveBeenCalled();
      expect(root.querySelectorAll('[data-action="choose-ad-consent"]').length).toBe(2);
    });

    it('exits from step 1 of onboarding and keeps it', () => {
      const onOnboardingCompleted = vi.fn();
      const app = renderApp({ showOnboarding: true, onOnboardingCompleted });

      expect(app.handleBack()).toBe('exit');

      expect(currentView()).toBe('onboarding');
      expect(onOnboardingCompleted).not.toHaveBeenCalled();
    });

    it('exits from the web launch gate', () => {
      const app = renderApp({
        showLaunchGate: true,
        launchAdFrame: { src: 'https://ads.example.test/frame', sandbox: 'allow-scripts allow-popups', title: '광고' }
      });
      expect(currentView()).toBe('launch');

      expect(app.handleBack()).toBe('exit');

      expect(currentView()).toBe('launch');
    });

    // Bypass (d): a template open still loading must not navigate once the app is in the background.
    it('drops a pending template open, so its late result does not navigate', async () => {
      const opening = createDeferred<PracticeTemplate | null>();
      const onCancelPendingTemplateLoad = vi.fn();
      const app = renderApp({ onOpenTemplate: () => opening.promise, onCancelPendingTemplateLoad });
      app.setTemplates([createTemplate()]);
      click('[data-action="open-template"][data-template-id="template-1"]');

      expect(app.handleBack()).toBe('exit');
      expect(onCancelPendingTemplateLoad).toHaveBeenCalled();
      opening.resolve(createTemplate());
      await settle();

      expect(currentView()).toBe('home');
    });
  });

  describe("the 'vocaldrill:back' window event", () => {
    it('runs the back action and asks to exit only when it returns exit', () => {
      const onExitRequested = vi.fn();
      renderApp({ onExitRequested });
      click('[data-action="open-settings"]');

      back();
      expect(currentView()).toBe('home');
      expect(onExitRequested).not.toHaveBeenCalled();

      back();
      expect(currentView()).toBe('home');
      expect(onExitRequested).toHaveBeenCalledOnce();
    });

    it('is no longer handled after destroy, so a re-rendered app handles back once', () => {
      const firstExit = vi.fn();
      const secondExit = vi.fn();
      const first = renderApp({ onExitRequested: firstExit });
      first.destroy();
      renderApp({ onExitRequested: secondExit });

      back();

      expect(firstExit).not.toHaveBeenCalled();
      expect(secondExit).toHaveBeenCalledOnce();
    });

    it('reports a failing exit request on the warning path and keeps the view', () => {
      const failure = new Error('exit failed');
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const errors: unknown[] = [];
      const onError = (event: ErrorEvent) => errors.push(event.error);
      window.addEventListener('error', onError);
      renderApp({
        onExitRequested: () => {
          throw failure;
        }
      });

      back();

      window.removeEventListener('error', onError);
      expect(currentView()).toBe('home');
      expect(warn).toHaveBeenCalledWith(expect.any(String), failure);
      expect(errors).toEqual([]);
    });

    it('reports a failing back action on the warning path and does not ask to exit', () => {
      const failure = new Error('cancel failed');
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const onExitRequested = vi.fn();
      renderApp({
        onExitRequested,
        onCancelPendingTemplateLoad: () => {
          throw failure;
        }
      });

      back();

      expect(currentView()).toBe('home');
      expect(onExitRequested).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledWith(expect.any(String), failure);
    });
  });
});

describe('the practice activity signal (§9.2)', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.append(root);
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:take'), revokeObjectURL: vi.fn() });
    // A tab switch shows the new tab from its top; jsdom has no scrolling.
    vi.stubGlobal('scrollTo', vi.fn());
  });

  afterEach(() => {
    root.remove();
    vi.unstubAllGlobals();
  });

  function currentView(): string | undefined {
    return root.querySelector<HTMLElement>('[data-view]')?.dataset.view;
  }

  function click(selector: string): void {
    const element = root.querySelector<HTMLElement>(selector);
    if (!element) {
      throw new Error(`${selector} is not rendered`);
    }
    element.click();
  }

  // A song opens from Home's recent songs, a warm-up made earlier from My songs (redesign §4 R1-4).
  function openFromLibrary(template: PracticeTemplate): void {
    if (template.type === 'warmup') {
      click('[data-action="open-my-songs"]');
    }
    click(`[data-action="open-template"][data-template-id="${template.id}"]`);
  }

  async function openPractice(options: Parameters<typeof renderProductionApp>[1], template = createTemplate()) {
    const onPracticeActivityChange = vi.fn<(active: boolean) => void>();
    const app = renderProductionApp(root, {
      locale: 'en',
      languagePreference: 'en',
      onStartPitchMonitor: () => undefined,
      onOpenTemplate: async () => template,
      onPracticeActivityChange,
      ...options
    });
    app.setTemplates([template]);
    openFromLibrary(template);
    await vi.waitFor(() => expect(currentView()).toBe('practice'));
    return { app, onPracticeActivityChange };
  }

  it('is active while the song plays and inactive once it pauses', async () => {
    let next: 'playing' | 'paused' = 'playing';
    const { onPracticeActivityChange } = await openPractice({ onTogglePlayback: async () => next });

    click('[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(onPracticeActivityChange).toHaveBeenLastCalledWith(true));
    next = 'paused';
    click('[data-action="toggle-playback"]');

    await vi.waitFor(() => expect(onPracticeActivityChange).toHaveBeenLastCalledWith(false));
    expect(onPracticeActivityChange.mock.calls).toEqual([[true], [false]]);
  });

  it('is active while recording, kept when playback stops meanwhile, and inactive when the recording stops', async () => {
    let next: 'playing' | 'paused' = 'playing';
    const { app, onPracticeActivityChange } = await openPractice({
      onTogglePlayback: async () => next,
      onToggleRecording: async () => true
    });

    click('[data-action="toggle-recording"]');
    click('[data-action="confirm-start-recording"]');
    await vi.waitFor(() => expect(onPracticeActivityChange).toHaveBeenLastCalledWith(true));
    click('[data-action="toggle-playback"]');
    await settle();
    next = 'paused';
    click('[data-action="toggle-playback"]');
    await settle();
    expect(onPracticeActivityChange.mock.calls).toEqual([[true]]);

    app.setRecordingActive(false);

    expect(onPracticeActivityChange.mock.calls).toEqual([[true], [false]]);
  });

  it('is inactive when stopping a recording rejects and nothing else plays', async () => {
    let recordingToggles = 0;
    const { onPracticeActivityChange } = await openPractice({
      onToggleRecording: async () => {
        recordingToggles += 1;
        if (recordingToggles === 1) {
          return true;
        }
        throw new Error('recording stop failed');
      }
    });
    click('[data-action="toggle-recording"]');
    click('[data-action="confirm-start-recording"]');
    await vi.waitFor(() => expect(onPracticeActivityChange).toHaveBeenLastCalledWith(true));

    click('[data-action="toggle-recording"]');

    await vi.waitFor(() => expect(onPracticeActivityChange.mock.calls).toEqual([[true], [false]]));
    expect(currentView()).toBe('practice');
  });

  it('is inactive when a late playing state reached the app outside Practice and pitch shift is then turned off', async () => {
    const { app, onPracticeActivityChange } = await openPractice({ onLeavePractice: async () => true });
    click('[data-action="open-library"]');
    await vi.waitFor(() => expect(currentView()).toBe('home'));

    app.setPlaybackState('playing');
    expect(onPracticeActivityChange.mock.calls).toEqual([[true]]);
    app.setPitchShiftCapability({ enabled: false, reason: 'render-failed', standardPlaybackEnabled: true });

    expect(onPracticeActivityChange.mock.calls).toEqual([[true], [false]]);
    expect(currentView()).toBe('home');
  });

  it('is inactive after leaving Practice while the song played', async () => {
    const { onPracticeActivityChange } = await openPractice({
      onTogglePlayback: async () => 'playing' as const,
      onLeavePractice: async () => true
    });
    click('[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(onPracticeActivityChange).toHaveBeenLastCalledWith(true));

    click('[data-action="open-library"]');

    await vi.waitFor(() => expect(currentView()).toBe('home'));
    expect(onPracticeActivityChange.mock.calls).toEqual([[true], [false]]);
  });

  // Bypass (g): the warm-up transport stays idle while its run plays.
  it('is active while a warm-up run plays with the transport idle, and inactive when it completes, is interrupted or backgrounded', async () => {
    const template = createWarmupTemplate();
    const { app, onPracticeActivityChange } = await openPractice({}, template);
    const presenter = createPracticeProgressPresenter({ view: app, locale: () => 'en', activeSemitoneShift: () => 0, activeTempoRate: () => 1, templateLoopCount: () => 2 });

    for (const end of [
      { type: 'complete', pass: 2, totalPasses: 2 },
      { type: 'interrupted' },
      { type: 'backgrounded' }
    ] satisfies WarmupProgressEvent[]) {
      onPracticeActivityChange.mockClear();
      presenter.handleWarmupEvent({ type: 'pass-start', pass: 1, totalPasses: 2 });
      expect(root.querySelector<HTMLElement>('[data-action="toggle-playback"]')?.dataset.playbackState ?? 'idle').toBe('idle');
      expect(onPracticeActivityChange.mock.calls).toEqual([[true]]);
      presenter.handleWarmupEvent({ type: 'pass-start', pass: 2, totalPasses: 2 });

      presenter.handleWarmupEvent(end);

      expect(onPracticeActivityChange.mock.calls, end.type).toEqual([[true], [false]]);
    }
  });

  describe('with the practice wiring and a warm-up engine', () => {
    /**
     * A warm-up engine that, like WarmupAudioEngine, holds a run while its
     * samples load, stops it silently on stop() and reports 'backgrounded' when
     * the page goes to the background during the load or the run.
     */
    function createWarmupEngine() {
      let activeRun: { onProgress?: (event: WarmupProgressEvent) => void; release: () => void } | null = null;
      const loads: Array<Deferred<void>> = [];
      const engine: Pick<WarmupAudioEngine, 'play' | 'stop' | 'stopForBackground'> = {
        play: async (_options, _onTargetNote, onProgress) => {
          engine.stop();
          const load = createDeferred<void>();
          loads.push(load);
          const run = { onProgress, release: () => load.resolve() };
          activeRun = run;
          await load.promise;
          if (activeRun !== run) {
            return;
          }
          onProgress?.({ type: 'pass-start', pass: 1, totalPasses: 2 });
        },
        stop: () => {
          const run = activeRun;
          activeRun = null;
          run?.release();
        },
        stopForBackground: () => {
          const run = activeRun;
          if (!run) {
            return;
          }
          engine.stop();
          run.onProgress?.({ type: 'backgrounded' });
        }
      };
      return {
        engine,
        finishLoading: () => loads.at(-1)?.resolve()
      };
    }

    async function openWarmupWithWiring(warmup: Pick<WarmupAudioEngine, 'play' | 'stop' | 'stopForBackground'>) {
      const template = createWarmupTemplate();
      let app: LocalPracticeApp | null = null;
      const view = () => {
        if (!app) {
          throw new Error('the app is not rendered yet');
        }
        return app;
      };
      const presenter = createPracticeProgressPresenter({ view: {
        setPlaybackState: (state) => view().setPlaybackState(state),
        setPracticeMessage: (message) => view().setPracticeMessage(message),
        setPracticePass: (pass, total) => view().setPracticePass(pass, total),
        setReferenceSemitoneShift: (shift) => view().setReferenceSemitoneShift(shift),
        setRestCountdown: (countdown) => view().setRestCountdown(countdown),
        setWarmupTargetNote: (note) => view().setWarmupTargetNote(note),
        setWarmupRunActive: (active) => view().setWarmupRunActive(active)
      }, locale: () => 'en', activeSemitoneShift: () => 0, activeTempoRate: () => 1, templateLoopCount: () => template.loopCount });
      const wiring = createPracticeWiring({
        store: {
          getTemplate: async () => template,
          getSourceBlob: async () => null,
          listTemplates: async () => [template],
          deleteTemplate: async () => undefined,
          updateTemplateSegment: async () => template,
          updateTemplateSections: async () => template,
          updateTemplatePlayback: async () => template,
          setLastPracticeTemplateId: async () => undefined,
          updateTemplateLastPracticedAt: async () => template,
          updateTemplateReferencePitches: async () => template,
          replaceTemplateReferenceInSection: async (): Promise<never> => {
            throw new Error('This test writes no guide reference');
          },
          removeTemplateReferenceOrigin: async (): Promise<never> => {
            throw new Error('This test writes no guide reference');
          },
          ensureTemplate: async () => template,
          ensureYouTubeTemplate: noYouTubeSong,
          updateYouTubeSource: noYouTubeSong
        },
        audio: {
          load: vi.fn(async () => 0),
          unload: vi.fn(),
          preflightPitchShift: vi.fn(async (): Promise<PitchShiftCapability> => ({ enabled: true, reason: null, standardPlaybackEnabled: true })),
          // No analysis result: an opened song without a reference stays without one (redesign §4 R1-4).
          analyzeReferencePitches: vi.fn(async () => [])
        },
        session: {
          playbackState: 'idle',
          setTemplate: vi.fn(),
          start: vi.fn(async () => undefined),
          pause: vi.fn(async () => undefined),
          resume: vi.fn(async () => undefined),
          pauseForBackground: vi.fn(async () => undefined),
          stop: vi.fn(),
          changeSemitone: vi.fn(),
          changeTempo: vi.fn(),
          updateSegment: vi.fn()
        },
        warmup,
        pitchMonitor: { stop: vi.fn(async () => undefined) },
        startPractice: vi.fn(async () => template),
        stopRecordingIfActive: vi.fn(async () => false),
        runtimeLocale: { current: () => 'en' },
        fetchYouTubeTitle: async () => null,
        view,
        progress: () => presenter
      });
      const onPracticeActivityChange = vi.fn<(active: boolean) => void>();
      app = renderProductionApp(root, {
        locale: 'en',
        languagePreference: 'en',
        onStartPitchMonitor: () => undefined,
        ...wiring.handlers,
        onPracticeActivityChange
      });
      app.setTemplates([template]);
      openFromLibrary(template);
      await vi.waitFor(() => expect(currentView()).toBe('practice'));
      return { wiring, onPracticeActivityChange };
    }

    // N2: going to the background while the samples load supersedes the play; nothing is left active.
    it('stays inactive when the page goes to the background while the warm-up samples load', async () => {
      const { engine, finishLoading } = createWarmupEngine();
      const { wiring, onPracticeActivityChange } = await openWarmupWithWiring(engine);

      click('[data-action="toggle-playback"]');
      await settle();
      await wiring.pauseForBackground();
      finishLoading();
      await settle();

      expect(onPracticeActivityChange.mock.calls.filter(([active]) => active)).toEqual([]);

      click('[data-action="toggle-playback"]');
      await settle();
      finishLoading();
      await vi.waitFor(() => expect(onPracticeActivityChange).toHaveBeenLastCalledWith(true));
    });

    it('is inactive once leaving Practice stops a running warm-up, which reports no event', async () => {
      const { engine, finishLoading } = createWarmupEngine();
      const { onPracticeActivityChange } = await openWarmupWithWiring(engine);
      click('[data-action="toggle-playback"]');
      await settle();
      finishLoading();
      await vi.waitFor(() => expect(onPracticeActivityChange).toHaveBeenLastCalledWith(true));

      click('[data-action="open-library"]');

      // The warm-up opened from My songs, so End practice goes back there.
      await vi.waitFor(() => expect(currentView()).toBe('my-songs'));
      expect(onPracticeActivityChange).toHaveBeenLastCalledWith(false);
    });

    it('is inactive when a replay fails to load after the earlier run was stopped silently', async () => {
      const { engine, finishLoading } = createWarmupEngine();
      const { onPracticeActivityChange } = await openWarmupWithWiring({
        ...engine,
        play: vi.fn<WarmupAudioEngine['play']>()
          .mockImplementationOnce(engine.play)
          .mockImplementationOnce(async () => {
            engine.stop();
            throw new Error('sample load failed');
          })
      });
      click('[data-action="toggle-playback"]');
      await settle();
      finishLoading();
      await vi.waitFor(() => expect(onPracticeActivityChange).toHaveBeenLastCalledWith(true));

      click('[data-action="toggle-playback"]');

      await vi.waitFor(() => expect(onPracticeActivityChange).toHaveBeenLastCalledWith(false));
    });
  });

  // stopPractice stops the song without a session event, so the wiring puts the app's song transport to idle
  // itself; otherwise the screen stays on while the student is still on Practice after a failure.
  describe('with the practice wiring and a song session', () => {
    async function openSongWithWiring(
      overrides: { pitchMonitorStop?: () => Promise<void>; options?: (wiring: PracticeWiring) => Partial<RenderAppOptions> } = {}
    ) {
      const template = createTemplate();
      let app: LocalPracticeApp | null = null;
      let presenter: PracticeProgressPresenter | null = null;
      const view = () => {
        if (!app) {
          throw new Error('the app is not rendered yet');
        }
        return app;
      };
      const progress = () => {
        if (!presenter) {
          throw new Error('the progress presenter is not created yet');
        }
        return presenter;
      };
      // The song plays until it is stopped.
      const audio = { play: vi.fn(() => new Promise<void>(() => undefined)), stop: vi.fn() };
      const session = new LocalPracticeSession(audio, () => undefined, (event) => progress().handleSessionEvent(event));
      const wiring = createPracticeWiring({
        store: {
          getTemplate: async () => template,
          getSourceBlob: async () => new Blob(['song'], { type: 'audio/mpeg' }),
          listTemplates: async () => [template],
          deleteTemplate: async () => undefined,
          updateTemplateSegment: async () => template,
          updateTemplateSections: async () => template,
          updateTemplatePlayback: async () => template,
          setLastPracticeTemplateId: async () => undefined,
          updateTemplateLastPracticedAt: async () => template,
          updateTemplateReferencePitches: async () => template,
          replaceTemplateReferenceInSection: async (): Promise<never> => {
            throw new Error('This test writes no guide reference');
          },
          removeTemplateReferenceOrigin: async (): Promise<never> => {
            throw new Error('This test writes no guide reference');
          },
          ensureTemplate: async () => template,
          ensureYouTubeTemplate: noYouTubeSong,
          updateYouTubeSource: noYouTubeSong
        },
        audio: {
          load: vi.fn(async () => 180),
          unload: vi.fn(),
          preflightPitchShift: vi.fn(async (): Promise<PitchShiftCapability> => ({ enabled: true, reason: null, standardPlaybackEnabled: true })),
          // No analysis result: an opened song without a reference stays without one (redesign §4 R1-4).
          analyzeReferencePitches: vi.fn(async () => [])
        },
        session,
        warmup: { play: vi.fn(async () => undefined), stop: vi.fn(), stopForBackground: vi.fn() },
        pitchMonitor: { stop: overrides.pitchMonitorStop ?? (async () => undefined) },
        startPractice: vi.fn(async () => template),
        stopRecordingIfActive: vi.fn(async () => false),
        runtimeLocale: { current: () => 'en' },
        fetchYouTubeTitle: async () => null,
        view,
        progress
      });
      const onPracticeActivityChange = vi.fn<(active: boolean) => void>();
      app = renderProductionApp(root, {
        locale: 'en',
        languagePreference: 'en',
        onStartPitchMonitor: () => undefined,
        ...wiring.handlers,
        onPracticeActivityChange,
        ...overrides.options?.(wiring)
      });
      presenter = createPracticeProgressPresenter({ view: app, locale: () => 'en', activeSemitoneShift: () => 0, activeTempoRate: () => 1, templateLoopCount: () => template.loopCount });
      app.setTemplates([template]);
      openFromLibrary(template);
      await vi.waitFor(() => expect(currentView()).toBe('practice'));
      await settle();
      click('[data-action="toggle-playback"]');
      await vi.waitFor(() => expect(onPracticeActivityChange).toHaveBeenLastCalledWith(true));
      expect(session.playbackState).toBe('playing');
      return { session, audio, onPracticeActivityChange };
    }

    function transportState(): string | undefined {
      return root.querySelector<HTMLElement>('[data-action="toggle-playback"]')?.dataset.playbackState;
    }

    it('(a) is inactive after a microphone failure stops the song while the student stays on Practice', async () => {
      // Like main.ts: a runtime microphone failure stops practice, then reports the failure to the app.
      const microphone: { fail: ((error: unknown) => void) | null } = { fail: null };
      const { session, audio, onPracticeActivityChange } = await openSongWithWiring({
        options: (wiring) => ({
          onStartPitchMonitor: (onFailure) => {
            microphone.fail = (error) => {
              void handlePracticeRuntimeFailure(wiring.stopPractice, onFailure, error);
            };
          }
        })
      });
      if (!microphone.fail) {
        throw new Error('the microphone was not started');
      }

      microphone.fail(new Error('microphone track ended'));
      await settle();

      expect(session.playbackState).toBe('idle');
      expect(audio.stop).toHaveBeenCalled();
      expect(currentView()).toBe('practice');
      expect(onPracticeActivityChange.mock.calls).toEqual([[true], [false]]);
    });

    it('(b) is inactive after a failed recording stop tore the song down while the student stays on Practice', async () => {
      let recordingToggles = 0;
      const { session, onPracticeActivityChange } = await openSongWithWiring({
        options: (wiring) => ({
          onToggleRecording: async () => {
            recordingToggles += 1;
            if (recordingToggles === 1) {
              return true;
            }
            // Like main.ts: the recording stop rejects and its teardown stops practice in a finally.
            await stopRecordingBeforePracticeTeardown({ stop: () => Promise.reject(new Error('recording stop failed')) }, wiring.stopPractice);
            return false;
          }
        })
      });
      click('[data-action="toggle-recording"]');
      click('[data-action="confirm-start-recording"]');
      await settle();

      click('[data-action="toggle-recording"]');
      await settle();

      expect(session.playbackState).toBe('idle');
      expect(currentView()).toBe('practice');
      expect(transportState()).toBe('idle');
      expect(onPracticeActivityChange.mock.calls).toEqual([[true], [false]]);
    });

    it('(c) is inactive after leaving Practice fails on the microphone stop and the student stays on Practice', async () => {
      const { session, onPracticeActivityChange } = await openSongWithWiring({
        pitchMonitorStop: () => Promise.reject(new Error('microphone stop failed'))
      });

      click('[data-action="open-library"]');
      await settle();

      expect(session.playbackState).toBe('idle');
      expect(currentView()).toBe('practice');
      expect(transportState()).toBe('idle');
      expect(onPracticeActivityChange.mock.calls).toEqual([[true], [false]]);
    });
  });
});
