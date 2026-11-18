import type { RuntimeLocale } from '../i18n/runtime-locale';
import type { AdConsent, AppSettings } from '../storage/local-store';
import type { LocalPracticeApp, RenderAppOptions } from '../ui/app';
import { createSettingsPersistence, type SettingsField, type SettingsPersistenceDependencies } from './settings-persistence';

export type SettingsWiringView = Pick<
  LocalPracticeApp,
  'setTheme' | 'setLanguagePreference' | 'setAdConsent' | 'setCalibrationCents' | 'setNoteNotation' | 'setShowReference' | 'setWholeSongRecording' | 'setRangeTests' | 'setWarmupProgram' | 'showSettingsSaveFailure'
>;

export interface SettingsWiringDependencies {
  store: SettingsPersistenceDependencies['store'];
  stored: AppSettings;
  // The app is created after the handlers it receives, so it is resolved when a handler runs.
  view(): SettingsWiringView;
  /** The language of the runtime copy outside the app (practice and recording messages). */
  runtimeLocale: Pick<RuntimeLocale, 'update'>;
  /** The pitch monitor a calibration applies to. */
  pitchMonitor: { setTuningOffsetCents(cents: number): void };
  /** The Android ads, which follow every applied and reverted ad choice (Native app ads 5); absent in the web build. */
  ads?: { setConsent(consent: AdConsent): void };
}

export type SettingsWiringHandlers = Required<Pick<
  RenderAppOptions,
  | 'onThemeChange'
  | 'onLanguageChange'
  | 'onCalibrationChange'
  | 'onAdConsentChange'
  | 'onAdChoice'
  | 'onNoteNotationChange'
  | 'onShowReferenceChange'
  | 'onWholeSongRecordingChange'
  | 'onRangeTestsSave'
  | 'onWarmupProgramSave'
  | 'onOnboardingCompleted'
  | 'onPracticeVisited'
>>;

/**
 * Connects the Settings controls of the app to the settings store. The app
 * applies a change at once; a change whose save fails is reverted in the app
 * and the runtime and reported (Failure visibility 2).
 */
export function createSettingsWiring(dependencies: SettingsWiringDependencies): { handlers: SettingsWiringHandlers } {
  const { view } = dependencies;
  // The choice the ads follow now: main.ts hands them the stored one at startup.
  let adsConsent = dependencies.stored.adConsent;
  const applyAdsConsent = (consent: AdConsent) => {
    adsConsent = consent;
    dependencies.ads?.setConsent(consent);
  };
  const persistence = createSettingsPersistence({
    store: dependencies.store,
    stored: dependencies.stored,
    revert: (field, stored) => {
      switch (field) {
        case 'theme':
          view().setTheme(stored.theme);
          return;
        case 'language':
          dependencies.runtimeLocale.update(stored.language);
          view().setLanguagePreference(stored.language);
          return;
        case 'adConsent':
          // A choice of the ad choice sheet reaches the ads only once saved, so a failed one left them on the stored value.
          if (adsConsent !== stored.adConsent) {
            applyAdsConsent(stored.adConsent);
          }
          view().setAdConsent(stored.adConsent);
          return;
        case 'microphoneCalibrationCents':
          dependencies.pitchMonitor.setTuningOffsetCents(stored.microphoneCalibrationCents);
          view().setCalibrationCents(stored.microphoneCalibrationCents);
          return;
        case 'noteNotation':
          view().setNoteNotation(stored.noteNotation);
          return;
        case 'showReference':
          view().setShowReference(stored.showReference);
          return;
        case 'wholeSongRecording':
          view().setWholeSongRecording(stored.wholeSongRecording);
          return;
        case 'rangeTests':
          view().setRangeTests(stored.rangeTests);
          return;
        case 'warmupProgram':
          view().setWarmupProgram(stored.warmupProgram);
          return;
        // This launch already went past onboarding and Practice was left: there is nothing to take back.
        case 'onboardingCompleted':
        case 'practiceVisited':
          return;
      }
    },
    reportFailure: (field) => view().showSettingsSaveFailure(field)
  });
  // The app's handlers settle once a save is over; whether it was stored matters to the ad choice sheet only.
  const save = <K extends SettingsField>(field: K, value: AppSettings[K]): Promise<void> => persistence.change(field, value).then(() => undefined);
  return {
    handlers: {
      onThemeChange: (theme) => save('theme', theme),
      onLanguageChange: (language) => {
        dependencies.runtimeLocale.update(language);
        return save('language', language);
      },
      onCalibrationChange: (cents) => {
        dependencies.pitchMonitor.setTuningOffsetCents(cents);
        return save('microphoneCalibrationCents', cents);
      },
      onAdConsentChange: (consent) => {
        applyAdsConsent(consent);
        return save('adConsent', consent);
      },
      // The ad choice sheet (redesign §4 R1-5 S12): the choice is saved first, and only a stored choice loads and
      // initialises the SDK.
      onAdChoice: async (consent) => {
        const saved = await persistence.change('adConsent', consent);
        if (saved) {
          applyAdsConsent(consent);
        }
        return saved;
      },
      onNoteNotationChange: (notation) => save('noteNotation', notation),
      onShowReferenceChange: (show) => save('showReference', show),
      onWholeSongRecordingChange: (on) => save('wholeSongRecording', on),
      // The range test shows its own failure line, so it needs to know whether the list was stored (redesign §6 R3-4).
      onRangeTestsSave: (tests) => persistence.change('rangeTests', tests),
      // The warm-up program shows its own failure line for the cap and the records (redesign §6 R4).
      onWarmupProgramSave: (state) => persistence.change('warmupProgram', state),
      onOnboardingCompleted: () => save('onboardingCompleted', true),
      onPracticeVisited: () => save('practiceVisited', true)
    }
  };
}
