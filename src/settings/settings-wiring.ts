import type { RuntimeLocale } from '../i18n/runtime-locale';
import type { AdConsent, AppSettings } from '../storage/local-store';
import type { LocalPracticeApp, RenderAppOptions } from '../ui/app';
import { createSettingsPersistence, type SettingsPersistenceDependencies } from './settings-persistence';

export type SettingsWiringView = Pick<
  LocalPracticeApp,
  'setTheme' | 'setLanguagePreference' | 'setAdConsent' | 'setCalibrationCents' | 'setNoteNotation' | 'setShowReference' | 'showSettingsSaveFailure'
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
  'onThemeChange' | 'onLanguageChange' | 'onCalibrationChange' | 'onAdConsentChange' | 'onNoteNotationChange' | 'onShowReferenceChange'
>>;

/**
 * Connects the Settings controls of the app to the settings store. The app
 * applies a change at once; a change whose save fails is reverted in the app
 * and the runtime and reported (Failure visibility 2).
 */
export function createSettingsWiring(dependencies: SettingsWiringDependencies): { handlers: SettingsWiringHandlers } {
  const { view } = dependencies;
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
          dependencies.ads?.setConsent(stored.adConsent);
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
      }
    },
    reportFailure: (field) => view().showSettingsSaveFailure(field)
  });
  return {
    handlers: {
      onThemeChange: (theme) => persistence.change('theme', theme),
      onLanguageChange: (language) => {
        dependencies.runtimeLocale.update(language);
        return persistence.change('language', language);
      },
      onCalibrationChange: (cents) => {
        dependencies.pitchMonitor.setTuningOffsetCents(cents);
        return persistence.change('microphoneCalibrationCents', cents);
      },
      onAdConsentChange: (consent) => {
        dependencies.ads?.setConsent(consent);
        return persistence.change('adConsent', consent);
      },
      onNoteNotationChange: (notation) => persistence.change('noteNotation', notation),
      onShowReferenceChange: (show) => persistence.change('showReference', show)
    }
  };
}
