// @vitest-environment jsdom

import { APP_LOCALES, createTranslator, uiFeedbackMessage, type AppLocale, type LanguagePreference } from '../../src/i18n/catalog';
import { renderApp as renderProductionApp } from '../../src/ui/app';

// Redesign 2026-11 §12-8 (H5c): Settings shows the language as one row with its name and the current value; the row
// opens a bottom sheet of the seven choices, and choosing one applies it, closes the sheet and returns focus to the row.

const OPTIONS: readonly LanguagePreference[] = ['system', 'ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'];

function renderApp(root: HTMLElement, options: Parameters<typeof renderProductionApp>[1] = {}) {
  return renderProductionApp(root, { onStartPitchMonitor: () => undefined, ...options });
}

describe('the language row and sheet of Settings', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.append(root);
  });

  afterEach(() => {
    root.remove();
    vi.restoreAllMocks();
  });

  const row = () => root.querySelector<HTMLButtonElement>('[data-action="open-language-sheet"]');
  const layer = () => root.querySelector<HTMLElement>('[data-sheet-layer="language"]');
  const option = (language: LanguagePreference) => layer()?.querySelector<HTMLButtonElement>(`[data-language-option="${language}"]`);
  const openSettings = () => root.querySelector<HTMLButtonElement>('[data-action="open-settings"]')?.click();
  const view = () => root.querySelector<HTMLElement>('[data-view]')?.dataset.view;
  const deviceLanguages = (...languages: string[]) => vi.spyOn(navigator, 'languages', 'get').mockReturnValue(languages);
  const rowLabel = () => row()?.querySelector('[data-language-label]')?.textContent;
  const rowValue = () => row()?.querySelector('[data-language-value]')?.textContent;
  /** The value of the row as the device-language option or a chosen language reads in a locale. */
  const expectedValue = (locale: AppLocale, preference: LanguagePreference, resolved: AppLocale) => {
    const { t } = createTranslator(locale);
    return preference === 'system' ? `${t('language.system')} · ${t(`language.${resolved}`)}` : t(`language.${preference}`);
  };

  describe('the row', () => {
    it('is the only language control in the general group and no longer a strip of buttons', () => {
      renderApp(root, { locale: 'ko', languagePreference: 'ko' });
      openSettings();

      const general = root.querySelector('[data-settings-group="general"]');
      expect(general?.querySelectorAll('.language-settings')).toHaveLength(1);
      expect(general?.querySelector('fieldset.language-settings')).toBeNull();
      expect(general?.querySelectorAll('[data-language-option]')).toHaveLength(0);
      expect(general?.firstElementChild?.tagName).toBe('H2');
      expect(general?.children[1]).toBe(row());
    });

    it('is a button that opens a dialog', () => {
      renderApp(root, { locale: 'ko', languagePreference: 'ko' });
      openSettings();

      expect(row()?.tagName).toBe('BUTTON');
      expect(row()?.type).toBe('button');
      expect(row()?.getAttribute('aria-haspopup')).toBe('dialog');
    });

    it.each(APP_LOCALES)('reads the name and the chosen language\'s own name in %s', (locale) => {
      renderApp(root, { locale, languagePreference: locale });
      openSettings();

      expect(rowLabel()).toBe(createTranslator(locale).t('language.label'));
      expect(rowValue()).toBe(expectedValue(locale, locale, locale));
    });

    it.each(APP_LOCALES)('reads the device-language option and the resolved language\'s name in %s', (locale) => {
      deviceLanguages(locale);
      renderApp(root, { locale, languagePreference: 'system' });
      openSettings();

      expect(rowValue()).toBe(expectedValue(locale, 'system', locale));
    });

    it('reads "기기 언어 · 한국어" for the device language on a Korean device', () => {
      deviceLanguages('ko-KR');
      renderApp(root, { locale: 'ko', languagePreference: 'system' });
      openSettings();

      expect(rowValue()).toBe('기기 언어 · 한국어');
      expect(row()?.textContent?.replace(/\s+/g, ' ').trim()).toBe('언어 기기 언어 · 한국어');
    });

    it.each(APP_LOCALES)('shows the new value in %s after a change, in the language it was changed to', (target) => {
      renderApp(root, { locale: 'ko', languagePreference: 'ko' });
      openSettings();

      row()?.click();
      option(target)?.click();

      expect(rowLabel()).toBe(createTranslator(target).t('language.label'));
      expect(rowValue()).toBe(expectedValue(target, target, target));
    });

    it.each(APP_LOCALES)('shows the device-language value in %s after choosing the device language', (resolved) => {
      deviceLanguages(resolved);
      renderApp(root, { locale: resolved === 'ko' ? 'en' : 'ko', languagePreference: resolved === 'ko' ? 'en' : 'ko' });
      openSettings();

      row()?.click();
      option('system')?.click();

      expect(rowValue()).toBe(expectedValue(resolved, 'system', resolved));
      expect(rowLabel()).toBe(createTranslator(resolved).t('language.label'));
    });
  });

  describe('the sheet', () => {
    it('is closed until the row is pressed and then lists the seven options one per row, device language first', () => {
      renderApp(root, { locale: 'ko', languagePreference: 'ko' });
      openSettings();
      expect(layer()?.hidden).toBe(true);

      row()?.click();

      expect(layer()?.hidden).toBe(false);
      const options = Array.from(layer()?.querySelectorAll<HTMLButtonElement>('[data-language-option]') ?? []);
      expect(options.map((button) => button.dataset.languageOption)).toEqual(OPTIONS);
      for (const button of options) {
        expect(button.tagName).toBe('BUTTON');
        expect(button.dataset.action).toBe('set-language');
        expect(button.dataset.sheetControl).toBeTruthy();
      }
      expect(new Set(options.map((button) => button.dataset.sheetControl)).size).toBe(7);
      expect(layer()?.querySelector('[data-sheet="language"]')?.getAttribute('role')).toBe('dialog');
      expect(layer()?.querySelector('h2')?.textContent).toBe('언어');
      expect(root.querySelector('.settings-page')?.hasAttribute('inert')).toBe(true);
      expect(layer()?.contains(document.activeElement)).toBe(true);
    });

    it.each(APP_LOCALES)('names the device option in %s and the others by their own names', (locale) => {
      renderApp(root, { locale, languagePreference: locale });
      openSettings();
      row()?.click();

      const { t } = createTranslator(locale);
      for (const language of OPTIONS) {
        expect(option(language)?.textContent?.trim(), language).toBe(t(`language.${language}`));
      }
      expect(layer()?.querySelector('h2')?.textContent).toBe(t('language.label'));
    });

    it.each(OPTIONS)('marks only the current option, %s, as pressed with a check icon', (current) => {
      deviceLanguages('en-US');
      renderApp(root, { locale: current === 'system' ? 'en' : current, languagePreference: current });
      openSettings();
      row()?.click();

      for (const language of OPTIONS) {
        const button = option(language);
        expect(button?.getAttribute('aria-pressed'), language).toBe(String(language === current));
        expect(button?.querySelector('svg') !== null, language).toBe(language === current);
        expect(button?.querySelector('svg')?.getAttribute('aria-hidden') ?? 'true').toBe('true');
      }
    });

    it('applies a choice at once, closes the sheet and returns focus to the row', () => {
      const onLanguageChange = vi.fn();
      renderApp(root, { locale: 'ko', languagePreference: 'ko', onLanguageChange });
      openSettings();
      row()?.click();

      option('ja')?.click();

      expect(onLanguageChange).toHaveBeenCalledOnce();
      expect(onLanguageChange).toHaveBeenCalledWith('ja');
      expect(root.querySelector('#settings-title')?.textContent).toBe('設定');
      expect(document.documentElement.lang).toBe('ja');
      expect(layer()?.hidden).toBe(true);
      expect(root.querySelector('.settings-page')?.hasAttribute('inert')).toBe(false);
      expect(document.activeElement).toBe(row());
      expect(view()).toBe('settings');
      expect(option('ja')?.getAttribute('aria-pressed')).toBe('true');
      expect(option('ko')?.getAttribute('aria-pressed')).toBe('false');
    });

    it('closes without a change when the current option is chosen', () => {
      renderApp(root, { locale: 'en', languagePreference: 'en' });
      openSettings();
      row()?.click();

      option('en')?.click();

      expect(layer()?.hidden).toBe(true);
      expect(root.querySelector('#settings-title')?.textContent).toBe('Settings');
      expect(option('en')?.getAttribute('aria-pressed')).toBe('true');
      expect(rowValue()).toBe('English');
      expect(document.activeElement).toBe(row());
      expect(view()).toBe('settings');
    });

    it('chooses the device language, which resolves to the language of the device', () => {
      deviceLanguages('es-ES');
      const onLanguageChange = vi.fn();
      renderApp(root, { locale: 'ko', languagePreference: 'ko', onLanguageChange });
      openSettings();
      row()?.click();

      option('system')?.click();

      expect(onLanguageChange).toHaveBeenCalledWith('system');
      expect(root.querySelector('#settings-title')?.textContent).toBe('Configuración');
      expect(rowValue()).toBe('Idioma del dispositivo · Español');
      expect(option('system')?.getAttribute('aria-pressed')).toBe('true');
      expect(layer()?.hidden).toBe(true);
      expect(document.activeElement).toBe(row());
    });

    it('closes by its close button without a change and returns focus to the row', () => {
      const onLanguageChange = vi.fn();
      renderApp(root, { locale: 'ko', languagePreference: 'ko', onLanguageChange });
      openSettings();
      row()?.click();

      layer()?.querySelector<HTMLElement>('[data-sheet="language"] [data-action="close-sheet"]')?.click();

      expect(layer()?.hidden).toBe(true);
      expect(onLanguageChange).not.toHaveBeenCalled();
      expect(rowValue()).toBe('한국어');
      expect(root.querySelector('.settings-page')?.hasAttribute('inert')).toBe(false);
      expect(document.activeElement).toBe(row());
    });

    it('closes by a tap on the backdrop without a change and returns focus to the row', () => {
      const onLanguageChange = vi.fn();
      renderApp(root, { locale: 'ko', languagePreference: 'ko', onLanguageChange });
      openSettings();
      row()?.click();

      layer()?.querySelector<HTMLElement>('.sheet-backdrop')?.click();

      expect(layer()?.hidden).toBe(true);
      expect(onLanguageChange).not.toHaveBeenCalled();
      expect(rowValue()).toBe('한국어');
      expect(document.activeElement).toBe(row());
    });

    it('closes by Android back alone, staying on Settings, and a second back leaves Settings', () => {
      const onLanguageChange = vi.fn();
      const app = renderApp(root, { locale: 'ko', languagePreference: 'ko', onLanguageChange });
      openSettings();
      row()?.click();

      expect(app.handleBack()).toBe('handled');

      expect(layer()?.hidden).toBe(true);
      expect(view()).toBe('settings');
      expect(onLanguageChange).not.toHaveBeenCalled();
      expect(rowValue()).toBe('한국어');
      expect(document.activeElement).toBe(row());

      expect(app.handleBack()).toBe('handled');
      expect(view()).not.toBe('settings');
    });

    it('takes no press from Settings behind it while open, and is closed when Settings opens again', () => {
      const app = renderApp(root, { locale: 'ko', languagePreference: 'ko' });
      openSettings();
      row()?.click();

      root.querySelector<HTMLButtonElement>('[data-theme-option="dark"]')?.click();
      expect(root.querySelector('[data-theme-option="dark"]')?.getAttribute('aria-pressed')).toBe('false');

      app.navigate('home');
      openSettings();

      expect(layer()?.hidden).toBe(true);
    });

    it('keeps Tab inside the open sheet', () => {
      renderApp(root, { locale: 'ko', languagePreference: 'ko' });
      openSettings();
      row()?.click();
      const buttons = Array.from(layer()?.querySelectorAll<HTMLButtonElement>('[data-sheet="language"] button') ?? []);
      buttons.at(-1)?.focus();

      const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
      buttons.at(-1)?.dispatchEvent(tab);

      expect(tab.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(buttons[0]);
    });

    it('leaves the other Settings sheets working', () => {
      const app = renderApp(root, { locale: 'ko', languagePreference: 'ko' });
      openSettings();

      root.querySelector<HTMLButtonElement>('[data-action="open-earphone-guide"]')?.click();
      expect(root.querySelector<HTMLElement>('[data-sheet-layer="earphone"]')?.hidden).toBe(false);
      expect(layer()?.hidden).toBe(true);
      expect(app.handleBack()).toBe('handled');
      expect(document.activeElement?.getAttribute('data-action')).toBe('open-earphone-guide');
    });
  });

  // A redraw of Settings (the saved recordings arriving, the ad privacy options, a reverted save) keeps an open sheet
  // open: focus stays inside its aria-modal dialog, and a save failure is said where it can be read.
  describe('a redraw of Settings while a sheet is open', () => {
    const SHEETS = [
      { name: 'language', open: () => row()?.click(), focus: () => option('en') },
      { name: 'earphone', open: () => root.querySelector<HTMLButtonElement>('[data-action="open-earphone-guide"]')?.click(), focus: () => root.querySelector<HTMLElement>('[data-sheet="earphone"] [data-sheet-control="close"]') },
      { name: 'notices', open: () => root.querySelector<HTMLElement>('[data-third-party-notices]')?.click(), focus: () => root.querySelector<HTMLElement>('[data-sheet="notices"] [data-sheet-control="close"]') }
    ];
    const sheetOf = (name: string) => root.querySelector<HTMLElement>(`[data-sheet="${name}"]`);
    const sheetLayer = (name: string) => root.querySelector<HTMLElement>(`[data-sheet-layer="${name}"]`);
    const message = () => root.querySelector('.settings-message')?.textContent;

    it.each(SHEETS)('keeps focus on the control of the $name sheet that had it when the saved recordings arrive', async ({ name, open, focus }) => {
      let arrive: (recordings: never[]) => void = () => undefined;
      const onListRecordings = vi.fn(() => new Promise<never[]>((resolve) => { arrive = resolve; }));
      renderApp(root, { locale: 'en', languagePreference: 'en', onListRecordings, loadThirdPartyNotices: async () => 'notices' });
      openSettings();
      open();
      const focused = focus();
      focused?.focus();
      expect(document.activeElement).toBe(focused);

      arrive([]);
      await vi.waitFor(() => expect(root.querySelector('[data-saved-recordings-empty]')).not.toBeNull());

      expect(sheetLayer(name)?.hidden).toBe(false);
      expect(sheetOf(name)?.contains(document.activeElement)).toBe(true);
      expect(document.activeElement?.getAttribute('data-sheet-control')).toBe(focused?.getAttribute('data-sheet-control'));
    });

    it.each(SHEETS)('keeps focus inside the $name sheet when the ad privacy options become available', ({ name, open }) => {
      const app = renderApp(root, { locale: 'en', languagePreference: 'en', loadThirdPartyNotices: async () => 'notices' });
      openSettings();
      open();

      app.setAdPrivacyOptionsAvailable(true);

      expect(sheetLayer(name)?.hidden).toBe(false);
      expect(sheetOf(name)?.contains(document.activeElement)).toBe(true);
    });

    it('keeps focus inside the language sheet when a reverted save redraws Settings', () => {
      const app = renderApp(root, { locale: 'en', languagePreference: 'en' });
      openSettings();
      row()?.click();
      option('es')?.focus();

      app.setLanguagePreference('en');

      expect(layer()?.hidden).toBe(false);
      expect(layer()?.contains(document.activeElement)).toBe(true);
      expect(document.activeElement).toBe(option('es'));
    });

    it('closes the open language sheet to say that a late language save failed, where the message can be read', () => {
      const app = renderApp(root, { locale: 'en', languagePreference: 'en' });
      openSettings();
      row()?.click();

      app.setLanguagePreference('en');
      app.showSettingsSaveFailure('language');

      expect(layer()?.hidden).toBe(true);
      expect(root.querySelector('.settings-page')?.hasAttribute('inert')).toBe(false);
      expect(message()).toBe(uiFeedbackMessage('en', 'settings-language-save-failed'));
      expect(root.querySelector('.settings-message')?.closest('[inert]')).toBeNull();
      expect(document.activeElement).toBe(row());
    });

    it.each(SHEETS.slice(1))('closes the open $name sheet to say that a late save failed', ({ name, open }) => {
      const app = renderApp(root, { locale: 'en', languagePreference: 'en', loadThirdPartyNotices: async () => 'notices' });
      openSettings();
      open();

      app.showSettingsSaveFailure('theme');

      expect(sheetLayer(name)?.hidden).toBe(true);
      expect(message()).toBe(uiFeedbackMessage('en', 'settings-theme-save-failed'));
      expect(root.querySelector('.settings-message')?.closest('[inert]')).toBeNull();
    });
  });
});
