import { resolveAppLocale, type AppLocale, type LanguagePreference } from './catalog';

export interface RuntimeLocale {
  current(): AppLocale;
  update(preference: LanguagePreference): void;
}

export function createRuntimeLocale(initialPreference: LanguagePreference, browserLanguages: readonly string[]): RuntimeLocale {
  let preference = initialPreference;

  return {
    current: () => resolveAppLocale(preference, browserLanguages),
    update: (nextPreference) => {
      preference = nextPreference;
    }
  };
}
