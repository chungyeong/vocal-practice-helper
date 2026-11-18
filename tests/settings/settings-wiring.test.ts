// @vitest-environment jsdom

import { newSongName, uiFeedbackMessage, type AppLocale, type LanguagePreference } from '../../src/i18n/catalog';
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
const STORED: AppSettings = {
  id: 'app-settings', theme: 'light', language: 'en', adConsent: 'declined', microphoneCalibrationCents: 0, noteNotation: 'both', showReference: true,
  onboardingCompleted: true, practiceVisited: false, wholeSongRecording: false, rangeTests: [], warmupProgram: { cap: null, history: [] }
};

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
    expect(root.querySelector('#settings-title')?.textContent).toBe('Settings');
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
  // main.ts hands the same runtime locale to both factories; a language the student picks in Settings reaches the copy
  // the practice wiring composes (the name of a song added without a usable file name).
  async function mountShared(stored: AppSettings = STORED) {
    const store = await LocalPracticeStore.open(`settings-wiring-${crypto.randomUUID()}`);
    const runtimeLocale = createRuntimeLocale(stored.language, []);
    const names: string[] = [];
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
      fetchYouTubeTitle: async () => null,
      audio: { load: async () => 0, unload: () => undefined, preflightPitchShift: async () => ({ enabled: true, reason: null, standardPlaybackEnabled: true }), analyzeReferencePitches: async () => [] },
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
      startPractice: async (input) => {
        names.push(input.name ?? '');
        throw new Error('this harness saves no song');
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
    return { root, practice, names };
  }

  const unnamedFile = () => new File(['song'], '   .mp3', { type: 'audio/mpeg' });

  it('names a song added without a usable file name in the language picked in Settings', async () => {
    const { root, practice, names } = await mountShared();
    click(root, '[data-language-option="es"]');
    await settle();

    await practice.handlers.onAddSongFile(unnamedFile()).catch(() => undefined);

    expect(names).toEqual([newSongName('es')]);
    expect(newSongName('es')).not.toBe(newSongName('en'));
  });

  it('names it in the stored language before any change', async () => {
    const { practice, names } = await mountShared({ ...STORED, language: 'ja' });

    await practice.handlers.onAddSongFile(unnamedFile()).catch(() => undefined);

    expect(names).toEqual([newSongName('ja')]);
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

// Redesign 2026-11 §4 R1-5 (광고 선택 S12): the choice made in the ad choice sheet is saved first; only a save that
// succeeded hands it to the ads, which load and initialise the SDK for the first time then. A failed save leaves the
// ads on the stored unknown choice without a call, so nothing is loaded.
describe('the ad choice sheet hands the ads only a saved choice', () => {
  function wireAdChoice(stored: AppSettings = { ...STORED, adConsent: 'unknown' }) {
    const saves: Array<{ payload: AppSettings; result: Deferred<void> }> = [];
    const store = {
      saveAppSettings: vi.fn((payload: AppSettings) => {
        const result = createDeferred<void>();
        saves.push({ payload: { ...payload }, result });
        return result.promise;
      })
    };
    const consents: AdConsent[] = [];
    const view = {
      setTheme: vi.fn(), setLanguagePreference: vi.fn(), setAdConsent: vi.fn(), setCalibrationCents: vi.fn(),
      setNoteNotation: vi.fn(), setShowReference: vi.fn(), setWholeSongRecording: vi.fn(), setRangeTests: vi.fn(), setWarmupProgram: vi.fn(), showSettingsSaveFailure: vi.fn()
    };
    const settings = createSettingsWiring({
      store,
      stored,
      view: () => view,
      runtimeLocale: { update: () => undefined },
      pitchMonitor: { setTuningOffsetCents: () => undefined },
      ads: { setConsent: (consent) => consents.push(consent) }
    });
    return { handlers: settings.handlers, saves, consents, view };
  }

  it.each(['accepted', 'declined'] as const)('saves the %s choice before the ads hear of it, and hands it over once saved', async (consent) => {
    const { handlers, saves, consents } = wireAdChoice();

    const choosing = handlers.onAdChoice(consent);
    await settle();
    expect(saves.map((save) => save.payload.adConsent)).toEqual([consent]);
    expect(consents).toEqual([]);

    saves[0]?.result.resolve(undefined);

    await expect(choosing).resolves.toBe(true);
    expect(consents).toEqual([consent]);
  });

  it('never hands a choice whose save failed to the ads and says it was not saved', async () => {
    const { handlers, saves, consents, view } = wireAdChoice();

    const choosing = handlers.onAdChoice('accepted');
    await settle();
    saves[0]?.result.reject(new Error(INTERNAL_ERROR_TEXT));

    await expect(choosing).resolves.toBe(false);
    await settle();
    expect(consents).toEqual([]);
    expect(view.setAdConsent).toHaveBeenCalledWith('unknown');
    expect(view.showSettingsSaveFailure).toHaveBeenCalledExactlyOnceWith('adConsent');
  });

  it('still returns the ads to the stored choice when a Settings change fails after a sheet choice failed', async () => {
    const { handlers, saves, consents } = wireAdChoice();
    void handlers.onAdChoice('accepted');
    await settle();
    saves[0]?.result.reject(new Error(INTERNAL_ERROR_TEXT));
    await settle();

    void handlers.onAdConsentChange('declined');
    await settle();
    saves[1]?.result.reject(new Error(INTERNAL_ERROR_TEXT));
    await settle();

    expect(consents).toEqual(['declined', 'unknown']);
  });
});

// Redesign 2026-11 §4 R1-5: "onboarding finished" and "left Practice once" are app settings saved like the others;
// a failure is said on the current view and leaves nothing to revert (this launch already went past onboarding,
// and Practice was left).
describe('the onboarding and practice visit settings', () => {
  function wireFlags(stored: AppSettings = { ...STORED, onboardingCompleted: false }) {
    const saves: Array<{ payload: AppSettings; result: Deferred<void> }> = [];
    const store = {
      saveAppSettings: vi.fn((payload: AppSettings) => {
        const result = createDeferred<void>();
        saves.push({ payload: { ...payload }, result });
        return result.promise;
      })
    };
    const view = {
      setTheme: vi.fn(), setLanguagePreference: vi.fn(), setAdConsent: vi.fn(), setCalibrationCents: vi.fn(),
      setNoteNotation: vi.fn(), setShowReference: vi.fn(), setWholeSongRecording: vi.fn(), setRangeTests: vi.fn(), setWarmupProgram: vi.fn(), showSettingsSaveFailure: vi.fn()
    };
    const settings = createSettingsWiring({
      store,
      stored,
      view: () => view,
      runtimeLocale: { update: () => undefined },
      pitchMonitor: { setTuningOffsetCents: () => undefined }
    });
    return { handlers: settings.handlers, saves, view };
  }

  it('saves the finished onboarding with the other stored settings', async () => {
    const { handlers, saves } = wireFlags();

    void handlers.onOnboardingCompleted();
    await settle();

    expect(saves.map((save) => save.payload)).toEqual([{ ...STORED, onboardingCompleted: true }]);
  });

  it('saves the first practice visit with the other stored settings', async () => {
    const { handlers, saves } = wireFlags({ ...STORED });

    void handlers.onPracticeVisited();
    await settle();

    expect(saves.map((save) => save.payload)).toEqual([{ ...STORED, practiceVisited: true }]);
  });

  it.each([
    ['onOnboardingCompleted', 'onboardingCompleted'],
    ['onPracticeVisited', 'practiceVisited']
  ] as const)('reports a failed %s save on the current view and reverts no other setting', async (handler, field) => {
    const { handlers, saves, view } = wireFlags();

    void handlers[handler]();
    await settle();
    saves[0]?.result.reject(new Error(INTERNAL_ERROR_TEXT));
    await settle();

    expect(view.showSettingsSaveFailure).toHaveBeenCalledExactlyOnceWith(field);
    for (const revert of [view.setTheme, view.setLanguagePreference, view.setAdConsent, view.setCalibrationCents, view.setNoteNotation, view.setShowReference]) {
      expect(revert).not.toHaveBeenCalled();
    }
  });

  it('keeps a saved practice visit in a later settings save', async () => {
    const { handlers, saves } = wireFlags({ ...STORED });
    void handlers.onPracticeVisited();
    await settle();
    saves[0]?.result.resolve(undefined);
    await settle();

    void handlers.onThemeChange('dark');
    await settle();

    expect(saves[1]?.payload).toEqual({ ...STORED, practiceVisited: true, theme: 'dark' });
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
      setWholeSongRecording: vi.fn(),
      setRangeTests: vi.fn(),
      setWarmupProgram: vi.fn(),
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

  // Redesign 2026-11 §6 R3-1 곡 전체 녹음: an app setting, applied at once and taken back with a notice when it is not saved.
  describe('the whole-song recording switch', () => {
    function mountWholeSong(overrides: Partial<AppSettings> = {}) {
      const saves: Array<Deferred<void>> = [];
      const view = {
        setTheme: vi.fn(), setLanguagePreference: vi.fn(), setAdConsent: vi.fn(), setCalibrationCents: vi.fn(),
        setNoteNotation: vi.fn(), setShowReference: vi.fn(), setWholeSongRecording: vi.fn(), setRangeTests: vi.fn(), setWarmupProgram: vi.fn(), showSettingsSaveFailure: vi.fn()
      };
      const payloads: AppSettings[] = [];
      const settings = createSettingsWiring({
        store: {
          saveAppSettings: vi.fn((payload: AppSettings) => {
            payloads.push({ ...payload });
            const result = createDeferred<void>();
            saves.push(result);
            return result.promise;
          })
        },
        stored: { ...STORED, ...overrides },
        view: () => view,
        runtimeLocale: { update: vi.fn() },
        pitchMonitor: { setTuningOffsetCents: vi.fn() }
      });
      return { settings, view, saves, payloads };
    }

    it('saves the choice and leaves the screen as the student set it', async () => {
      const { settings, view, saves, payloads } = mountWholeSong();

      const saving = settings.handlers.onWholeSongRecordingChange(true);
      saves[0]?.resolve();
      await saving;

      expect(payloads).toEqual([{ ...STORED, wholeSongRecording: true }]);
      expect(view.setWholeSongRecording).not.toHaveBeenCalled();
      expect(view.showSettingsSaveFailure).not.toHaveBeenCalled();
    });

    it('puts the switch back to the stored value and reports the failure when the save fails', async () => {
      const { settings, view, saves } = mountWholeSong({ wholeSongRecording: true });

      const saving = settings.handlers.onWholeSongRecordingChange(false);
      saves[0]?.reject(new Error(INTERNAL_ERROR_TEXT));
      await saving;

      expect(view.setWholeSongRecording).toHaveBeenCalledExactlyOnceWith(true);
      expect(view.showSettingsSaveFailure).toHaveBeenCalledExactlyOnceWith('wholeSongRecording');
      expect(view.setShowReference).not.toHaveBeenCalled();
      expect(view.setNoteNotation).not.toHaveBeenCalled();
    });
  });

  // Redesign 2026-11 §6 R3-4: the list of range tests is saved with the other settings, and the app needs to know the result.
  describe('the range tests', () => {
    const test = { comfortLow: 50, comfortHigh: 62, strainHigh: null, measuredAt: 1 };

    function mountRange() {
      const saves: Array<Deferred<void>> = [];
      const view = {
        setTheme: vi.fn(), setLanguagePreference: vi.fn(), setAdConsent: vi.fn(), setCalibrationCents: vi.fn(),
        setNoteNotation: vi.fn(), setShowReference: vi.fn(), setWholeSongRecording: vi.fn(), setRangeTests: vi.fn(), setWarmupProgram: vi.fn(), showSettingsSaveFailure: vi.fn()
      };
      const payloads: AppSettings[] = [];
      const settings = createSettingsWiring({
        store: {
          saveAppSettings: vi.fn((payload: AppSettings) => {
            payloads.push({ ...payload });
            const result = createDeferred<void>();
            saves.push(result);
            return result.promise;
          })
        },
        stored: { ...STORED },
        view: () => view,
        runtimeLocale: { update: vi.fn() },
        pitchMonitor: { setTuningOffsetCents: vi.fn() }
      });
      return { settings, view, saves, payloads };
    }

    it('saves the list and says it was stored', async () => {
      const { settings, view, saves, payloads } = mountRange();

      const saving = settings.handlers.onRangeTestsSave([test]);
      saves[0]?.resolve();

      await expect(saving).resolves.toBe(true);
      expect(payloads).toEqual([{ ...STORED, rangeTests: [test] }]);
      expect(view.setRangeTests).not.toHaveBeenCalled();
    });

    it('says it was not stored, puts the stored list back and reports the failure when the save fails', async () => {
      const { settings, view, saves } = mountRange();

      const saving = settings.handlers.onRangeTestsSave([test]);
      saves[0]?.reject(new Error(INTERNAL_ERROR_TEXT));

      await expect(saving).resolves.toBe(false);
      expect(view.setRangeTests).toHaveBeenCalledExactlyOnceWith([]);
      expect(view.showSettingsSaveFailure).toHaveBeenCalledExactlyOnceWith('rangeTests');
      expect(view.setNoteNotation).not.toHaveBeenCalled();
    });
  });
  // Redesign 2026-11 §6 R4: the cap and the records of the warm-up program are saved with the other settings.
  describe('the warm-up program', () => {
    const next = { cap: { midi: 57, changedOn: '2026-11-19' }, history: [{ date: '2026-11-19', highestMidi: 60, finished: true }] };

    function mountProgram() {
      const saves: Array<Deferred<void>> = [];
      const view = {
        setTheme: vi.fn(), setLanguagePreference: vi.fn(), setAdConsent: vi.fn(), setCalibrationCents: vi.fn(),
        setNoteNotation: vi.fn(), setShowReference: vi.fn(), setWholeSongRecording: vi.fn(), setRangeTests: vi.fn(), setWarmupProgram: vi.fn(), showSettingsSaveFailure: vi.fn()
      };
      const payloads: AppSettings[] = [];
      const settings = createSettingsWiring({
        store: {
          saveAppSettings: vi.fn((payload: AppSettings) => {
            payloads.push({ ...payload });
            const result = createDeferred<void>();
            saves.push(result);
            return result.promise;
          })
        },
        stored: { ...STORED },
        view: () => view,
        runtimeLocale: { update: vi.fn() },
        pitchMonitor: { setTuningOffsetCents: vi.fn() }
      });
      return { settings, view, saves, payloads };
    }

    it('saves the state and says it was stored', async () => {
      const { settings, view, saves, payloads } = mountProgram();

      const saving = settings.handlers.onWarmupProgramSave(next);
      saves[0]?.resolve();

      await expect(saving).resolves.toBe(true);
      expect(payloads).toEqual([{ ...STORED, warmupProgram: next }]);
      expect(view.setWarmupProgram).not.toHaveBeenCalled();
    });

    it('says it was not stored, puts the stored state back and reports the failure when the save fails', async () => {
      const { settings, view, saves } = mountProgram();

      const saving = settings.handlers.onWarmupProgramSave(next);
      saves[0]?.reject(new Error(INTERNAL_ERROR_TEXT));

      await expect(saving).resolves.toBe(false);
      expect(view.setWarmupProgram).toHaveBeenCalledExactlyOnceWith(STORED.warmupProgram);
      expect(view.showSettingsSaveFailure).toHaveBeenCalledExactlyOnceWith('warmupProgram');
      expect(view.setRangeTests).not.toHaveBeenCalled();
    });
  });
});
