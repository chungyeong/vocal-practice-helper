// @vitest-environment jsdom

import { uiFeedbackMessage, type AppLocale, type LanguagePreference } from '../../src/i18n/catalog';
import { createRuntimeLocale } from '../../src/i18n/runtime-locale';
import { createPracticeWiring } from '../../src/practice/practice-wiring';
import { createSettingsWiring } from '../../src/settings/settings-wiring';
import { LocalPracticeStore, type AdConsent, type AppSettings } from '../../src/storage/local-store';
import { renderApp, type LocalPracticeApp } from '../../src/ui/app';

// Failure visibility 2 through the wiring main.ts uses and the real app: a
// failed settings save reverts the control, the applied state (theme, copy
// language, ad consent, the calibration the pitch monitor uses) and says so.

interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
}

function createDeferred<T>(): Deferred<T> {
  const handlers: { resolve: (value: T) => void; reject: (error: unknown) => void } = {
    resolve: () => undefined,
    reject: () => undefined
  };
  const promise = new Promise<T>((resolve, reject) => {
    handlers.resolve = resolve;
    handlers.reject = reject;
  });
  return { promise, resolve: (value) => handlers.resolve(value), reject: (error) => handlers.reject(error) };
}

const INTERNAL_ERROR_TEXT = 'IndexedDB internal detail';
const STORED: AppSettings = { id: 'app-settings', theme: 'light', language: 'en', adConsent: 'declined', microphoneCalibrationCents: 0, noteNotation: 'both', showReference: true };

function mountSettings(
  stored: AppSettings = STORED,
  listRecordings: () => Promise<never[]> | never[] = () => [],
  ads?: { setConsent(consent: AdConsent): void },
  locale: AppLocale = 'en'
) {
  const saves: Array<{ payload: AppSettings; result: Deferred<void> }> = [];
  const store = {
    saveAppSettings: vi.fn((payload: AppSettings) => {
      const result = createDeferred<void>();
      saves.push({ payload: { ...payload }, result });
      return result.promise;
    })
  };
  const runtime = { language: stored.language as LanguagePreference, tuningOffsetCents: stored.microphoneCalibrationCents };
  let app: LocalPracticeApp | null = null;
  const settings = createSettingsWiring({
    store,
    stored,
    view: () => {
      if (!app) {
        throw new Error('the app is not rendered yet');
      }
      return app;
    },
    runtimeLocale: {
      update: (language) => {
        runtime.language = language;
      }
    },
    pitchMonitor: {
      setTuningOffsetCents: (cents) => {
        runtime.tuningOffsetCents = cents;
      }
    },
    ...(ads ? { ads } : {})
  });
  const root = document.createElement('div');
  document.body.append(root);
  app = renderApp(root, {
    theme: stored.theme,
    locale,
    languagePreference: stored.language,
    noteNotation: stored.noteNotation,
    showReference: stored.showReference,
    adConsent: stored.adConsent,
    calibrationCents: stored.microphoneCalibrationCents,
    onStartPitchMonitor: () => undefined,
    onListRecordings: listRecordings,
    ...settings.handlers
  });
  click(root, '[data-action="open-settings"]');
  return { root, app, saves, runtime, store };
}

function click(root: HTMLElement, selector: string): void {
  const element = root.querySelector<HTMLElement>(selector);
  if (!element) {
    throw new Error(`nothing matches ${selector}`);
  }
  element.click();
}

function pressed(root: HTMLElement, selector: string): string | null {
  return root.querySelector(selector)?.getAttribute('aria-pressed') ?? null;
}

function appliedTheme(root: HTMLElement): string | undefined {
  return root.querySelector<HTMLElement>('[data-view]')?.dataset.theme;
}

function settingsMessage(root: HTMLElement): string {
  return root.querySelector('.settings-message')?.textContent ?? '';
}

function moveCalibration(root: HTMLElement, cents: number): void {
  const slider = root.querySelector<HTMLInputElement>('input[name="microphone-calibration"]');
  if (!slider) {
    throw new Error('no calibration slider');
  }
  slider.value = String(cents);
  slider.dispatchEvent(new Event('change', { bubbles: true }));
}

async function settle(rounds = 5): Promise<void> {
  for (let round = 0; round < rounds; round += 1) {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  }
}

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('a settings change whose save fails is reverted and reported (Failure visibility 2)', () => {
  it('reverts the theme control and the applied theme and says the theme was not saved', async () => {
    const { root, saves } = mountSettings();
    click(root, '[data-theme-option="dark"]');
    expect(appliedTheme(root)).toBe('dark');

    saves[0]?.result.reject(new Error(INTERNAL_ERROR_TEXT));
    await settle();

    expect(appliedTheme(root)).toBe('light');
    expect(pressed(root, '[data-theme-option="light"]')).toBe('true');
    expect(pressed(root, '[data-theme-option="dark"]')).toBe('false');
    expect(settingsMessage(root)).toBe(uiFeedbackMessage('en', 'settings-theme-save-failed'));
    expect(root.textContent).not.toContain(INTERNAL_ERROR_TEXT);
  });

  it('reverts the interface language, the document language and the runtime language', async () => {
    const { root, saves, runtime } = mountSettings();
    click(root, '[data-language-option="ja"]');
    expect(document.documentElement.lang).toBe('ja');
    expect(runtime.language).toBe('ja');

    saves[0]?.result.reject(new Error(INTERNAL_ERROR_TEXT));
    await settle();

    expect(document.documentElement.lang).toBe('en');
    expect(runtime.language).toBe('en');
    expect(pressed(root, '[data-language-option="en"]')).toBe('true');
    expect(root.querySelector('#settings-title')?.textContent).toBe('Display mode');
    expect(settingsMessage(root)).toBe(uiFeedbackMessage('en', 'settings-language-save-failed'));
  });

  it('reverts the ad consent choice', async () => {
    const { root, saves } = mountSettings();
    click(root, '[data-ad-consent="accepted"]');
    expect(pressed(root, '[data-ad-consent="accepted"]')).toBe('true');

    saves[0]?.result.reject(new Error(INTERNAL_ERROR_TEXT));
    await settle();

    expect(pressed(root, '[data-ad-consent="accepted"]')).toBe('false');
    expect(pressed(root, '[data-ad-consent="declined"]')).toBe('true');
    expect(settingsMessage(root)).toBe(uiFeedbackMessage('en', 'settings-ad-consent-save-failed'));
  });

  it('reverts the calibration slider and the offset the pitch monitor uses', async () => {
    const { root, saves, runtime } = mountSettings();
    moveCalibration(root, 40);
    expect(runtime.tuningOffsetCents).toBe(40);

    saves[0]?.result.reject(new Error(INTERNAL_ERROR_TEXT));
    await settle();

    expect(runtime.tuningOffsetCents).toBe(0);
    expect(root.querySelector<HTMLInputElement>('input[name="microphone-calibration"]')?.value).toBe('0');
    expect(root.querySelector('[data-calibration-value]')?.textContent).toBe('0 cents');
    expect(settingsMessage(root)).toBe(uiFeedbackMessage('en', 'settings-calibration-save-failed'));
  });

  it('keeps a saved change and shows no message', async () => {
    const { root, saves } = mountSettings();
    click(root, '[data-theme-option="dark"]');
    saves[0]?.result.resolve(undefined);
    await settle();

    expect(appliedTheme(root)).toBe('dark');
    expect(settingsMessage(root)).toBe('');
    expect(saves[0]?.payload).toEqual({ ...STORED, theme: 'dark' });
  });

  it('stores both settings when a theme save and a language save both succeed', async () => {
    const { root, saves } = mountSettings();
    click(root, '[data-theme-option="dark"]');
    click(root, '[data-language-option="es"]');
    saves[0]?.result.resolve(undefined);
    await settle();
    saves[1]?.result.resolve(undefined);
    await settle();

    expect(saves[1]?.payload).toEqual({ ...STORED, theme: 'dark', language: 'es' });
    expect(appliedTheme(root)).toBe('dark');
    expect(document.documentElement.lang).toBe('es');
  });

  it('reverts a failed theme while keeping a language saved after it', async () => {
    const { root, saves } = mountSettings();
    click(root, '[data-theme-option="dark"]');
    click(root, '[data-language-option="es"]');
    saves[0]?.result.reject(new Error(INTERNAL_ERROR_TEXT));
    await settle();
    saves[1]?.result.resolve(undefined);
    await settle();

    expect(saves[1]?.payload).toEqual({ ...STORED, language: 'es' });
    expect(appliedTheme(root)).toBe('light');
    expect(document.documentElement.lang).toBe('es');
    expect(settingsMessage(root)).toBe(uiFeedbackMessage('es', 'settings-theme-save-failed'));
  });

  it('keeps the latest theme when an earlier theme save fails after it was replaced', async () => {
    const { root, saves } = mountSettings();
    click(root, '[data-theme-option="dark"]');
    click(root, '[data-theme-option="system"]');
    saves[0]?.result.reject(new Error(INTERNAL_ERROR_TEXT));
    await settle();
    saves[1]?.result.resolve(undefined);
    await settle();

    expect(appliedTheme(root)).toBe('system');
    expect(settingsMessage(root)).toBe('');
    expect(saves[1]?.payload.theme).toBe('system');
  });

  it('saves only the latest of a calibration burst', async () => {
    const { root, saves, runtime } = mountSettings();
    for (const cents of [10, 20, 30, 40]) {
      moveCalibration(root, cents);
    }
    saves[0]?.result.resolve(undefined);
    await settle();
    saves[1]?.result.resolve(undefined);
    await settle();

    expect(saves.map((save) => save.payload.microphoneCalibrationCents)).toEqual([10, 40]);
    expect(runtime.tuningOffsetCents).toBe(40);
  });

  it('reverts and reports a failure that arrives after the student left Settings, on the current view', async () => {
    const { root, saves } = mountSettings();
    click(root, '[data-theme-option="dark"]');
    click(root, '[data-action="open-library"]');

    saves[0]?.result.reject(new Error(INTERNAL_ERROR_TEXT));
    await settle();

    expect(root.querySelector<HTMLElement>('[data-view]')?.dataset.view).toBe('home');
    expect(appliedTheme(root)).toBe('light');
    expect(root.querySelector('.home-message')?.textContent).toBe(uiFeedbackMessage('en', 'settings-theme-save-failed'));
  });

  it('keeps the settings failure through the saved-recordings list load that re-renders Settings', async () => {
    const recordings = createDeferred<never[]>();
    const { root, saves } = mountSettings(STORED, () => recordings.promise);
    click(root, '[data-theme-option="dark"]');
    saves[0]?.result.reject(new Error(INTERNAL_ERROR_TEXT));
    await settle();
    expect(settingsMessage(root)).toBe(uiFeedbackMessage('en', 'settings-theme-save-failed'));

    recordings.resolve([]);
    await settle();

    expect(root.querySelector('[data-saved-recordings-empty]')).not.toBeNull();
    expect(settingsMessage(root)).toBe(uiFeedbackMessage('en', 'settings-theme-save-failed'));
  });
});

describe('one runtime locale shared by the settings and practice wiring', () => {
  // main.ts hands the same runtime locale to both factories; a language the
  // student picks in Settings reaches the copy the practice wiring composes.
  async function mountShared(stored: AppSettings = STORED) {
    const store = await LocalPracticeStore.open(`settings-wiring-${crypto.randomUUID()}`);
    const runtimeLocale = createRuntimeLocale(stored.language, []);
    let app: LocalPracticeApp | null = null;
    const view = () => {
      if (!app) {
        throw new Error('the app is not rendered yet');
      }
      return app;
    };
    const settings = createSettingsWiring({
      store: { saveAppSettings: async () => undefined },
      stored,
      view,
      runtimeLocale,
      pitchMonitor: { setTuningOffsetCents: () => undefined }
    });
    const practice = createPracticeWiring({
      store,
      // No analysis result: an opened song without a reference stays without one (redesign §4 R1-4).
      audio: { load: async () => 0, unload: () => undefined, getWaveformPeaks: () => [], preflightPitchShift: async () => ({ enabled: true, reason: null, standardPlaybackEnabled: true }), analyzeReferencePitches: async () => [] },
      session: {
        playbackState: 'idle',
        setTemplate: () => undefined,
        start: async () => undefined,
        pause: async () => undefined,
        resume: async () => undefined,
        pauseForBackground: async () => undefined,
        stop: () => undefined,
        changeSemitone: () => undefined,
        changeTempo: () => undefined,
        updateSegment: () => undefined
      },
      warmup: { play: async () => undefined, stop: () => undefined, stopForBackground: () => undefined },
      pitchMonitor: { stop: async () => undefined },
      startPractice: async () => {
        throw new Error('this harness starts no song');
      },
      stopRecordingIfActive: async () => false,
      runtimeLocale,
      view,
      progress: () => ({ beginSongRun: () => undefined, endSongRun: () => undefined, handleWarmupEvent: () => undefined })
    });
    const root = document.createElement('div');
    document.body.append(root);
    app = renderApp(root, {
      locale: 'en',
      languagePreference: stored.language,
      onStartPitchMonitor: () => undefined,
      onListRecordings: () => [],
      ...settings.handlers,
      ...practice.handlers
    });
    click(root, '[data-action="open-settings"]');
    return { root, practice };
  }

  const SCALE = { kind: 'scale', startNote: 'C3', highestNote: 'C4', stepDegrees: 2, direction: 'up', bpm: 80, passes: 1, restSeconds: 0 } as const;

  it('composes a warm-up name in the language picked in Settings', async () => {
    const { root, practice } = await mountShared();
    click(root, '[data-language-option="es"]');
    await settle();

    const started = await practice.handlers.onStartWarmup(SCALE);

    expect(started?.name).toBe('Escala de piano · C3–C4 · por segundas · ascendente');
  });

  it('composes a warm-up name in the stored language before any change', async () => {
    const { practice } = await mountShared({ ...STORED, language: 'ja' });

    const started = await practice.handlers.onStartWarmup(SCALE);

    expect(started?.name).toBe('ピアノスケール · C3–C4 · 2度 · 上行');
  });
});

// Native app ads 5: a changed choice applies to the next ad request at once, and a choice whose save fails
// leaves the ads following the stored value Settings rolled back to.
describe('the ad choice the native ads follow', () => {
  function mountWithAds(stored: AppSettings = STORED) {
    const consents: AdConsent[] = [];
    const mounted = mountSettings(stored, () => [], { setConsent: (consent) => consents.push(consent) });
    return { ...mounted, consents };
  }

  it('hands a changed choice to the ads before its save settles', () => {
    const { root, saves, consents } = mountWithAds();

    click(root, '[data-ad-consent="accepted"]');

    expect(saves).toHaveLength(1);
    expect(consents).toEqual(['accepted']);
  });

  it('keeps the ads on a choice whose save succeeds', async () => {
    const { root, saves, consents } = mountWithAds();
    click(root, '[data-ad-consent="accepted"]');

    saves[0]?.result.resolve(undefined);
    await settle();

    expect(consents).toEqual(['accepted']);
  });

  it('returns the ads to the stored choice when its save fails', async () => {
    const { root, saves, consents } = mountWithAds();
    click(root, '[data-ad-consent="accepted"]');

    saves[0]?.result.reject(new Error(INTERNAL_ERROR_TEXT));
    await settle();

    expect(consents).toEqual(['accepted', 'declined']);
    expect(pressed(root, '[data-ad-consent="declined"]')).toBe('true');
  });

  it('does not touch the ads when another setting fails', async () => {
    const { root, saves, consents } = mountWithAds();
    click(root, '[data-theme-option="dark"]');

    saves[0]?.result.reject(new Error(INTERNAL_ERROR_TEXT));
    await settle();

    expect(consents).toEqual([]);
  });
});

// Redesign 2026-11 §5-2 (the notation is a setting shown only on a Korean screen) and §5-1 S4a (the reference
// display is an app setting, on by default): a failed save reverts and is reported like every other setting.
describe('the note notation and reference display settings', () => {
  const STORED_KO: AppSettings = { ...STORED, language: 'ko' };

  it('offers the notation only on a Korean Settings screen, with both selected by default', () => {
    const korean = mountSettings(STORED_KO, () => [], undefined, 'ko');
    expect(pressed(korean.root, '[data-note-notation="both"]')).toBe('true');
    expect(pressed(korean.root, '[data-note-notation="korean"]')).toBe('false');
    expect(pressed(korean.root, '[data-note-notation="scientific"]')).toBe('false');
    korean.root.remove();

    const english = mountSettings();
    expect(english.root.querySelector('[data-action="set-note-notation"]')).toBeNull();
  });

  it('saves a chosen notation with the other stored settings', async () => {
    const { root, saves } = mountSettings(STORED_KO, () => [], undefined, 'ko');
    click(root, '[data-note-notation="korean"]');

    expect(pressed(root, '[data-note-notation="korean"]')).toBe('true');
    saves[0]?.result.resolve(undefined);
    await settle();

    expect(saves[0]?.payload).toEqual({ ...STORED_KO, noteNotation: 'korean' });
    expect(settingsMessage(root)).toBe('');
  });

  it('reverts a notation whose save fails and says it was not saved', async () => {
    const { root, saves } = mountSettings(STORED_KO, () => [], undefined, 'ko');
    click(root, '[data-note-notation="scientific"]');

    saves[0]?.result.reject(new Error(INTERNAL_ERROR_TEXT));
    await settle();

    expect(pressed(root, '[data-note-notation="both"]')).toBe('true');
    expect(pressed(root, '[data-note-notation="scientific"]')).toBe('false');
    expect(settingsMessage(root)).toBe(uiFeedbackMessage('ko', 'settings-notation-save-failed'));
    expect(root.textContent).not.toContain(INTERNAL_ERROR_TEXT);
  });

  it('reverts a reference display whose save fails in the app and reports it', async () => {
    const saves: Array<Deferred<void>> = [];
    const view = {
      setTheme: vi.fn(),
      setLanguagePreference: vi.fn(),
      setAdConsent: vi.fn(),
      setCalibrationCents: vi.fn(),
      setNoteNotation: vi.fn(),
      setShowReference: vi.fn(),
      showSettingsSaveFailure: vi.fn()
    };
    const settings = createSettingsWiring({
      store: {
        saveAppSettings: vi.fn(() => {
          const result = createDeferred<void>();
          saves.push(result);
          return result.promise;
        })
      },
      stored: STORED,
      view: () => view,
      runtimeLocale: { update: vi.fn() },
      pitchMonitor: { setTuningOffsetCents: vi.fn() }
    });

    const saving = settings.handlers.onShowReferenceChange(false);
    saves[0]?.reject(new Error(INTERNAL_ERROR_TEXT));
    await saving;

    expect(view.setShowReference).toHaveBeenCalledWith(true);
    expect(view.showSettingsSaveFailure).toHaveBeenCalledWith('showReference');
    expect(view.setNoteNotation).not.toHaveBeenCalled();
  });
});
