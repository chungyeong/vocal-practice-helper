// @vitest-environment jsdom

import { nativeAdCopy, settingsDataCopy, uiFeedbackMessage } from '../../src/i18n/catalog';
import type { LocalRecording, PracticeTemplate } from '../../src/storage/local-store';
import { renderApp as renderProductionApp, type AppViewName, type RenderAppOptions } from '../../src/ui/app';

// The app side of "Native app ads (Android, Google AdMob)" items 2, 5 and
// validation criterion 7: the ad choice sheet after the first practice
// (redesign §4 R1-5 S12), the Android ad choice labels in Settings, the
// privacy options button, and the view and overlay reports the native ads
// controller follows. The web build keeps its launch-gate behaviour.

function renderApp(root: HTMLElement, options: RenderAppOptions = {}) {
  return renderProductionApp(root, { onStartPitchMonitor: () => undefined, locale: 'en', languagePreference: 'en', ...options });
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

function currentView(root: HTMLElement): string | undefined {
  return root.querySelector<HTMLElement>('[data-view]')?.dataset.view;
}

function click(root: HTMLElement, selector: string): void {
  const element = root.querySelector<HTMLElement>(selector);
  if (!element) {
    throw new Error(`nothing matches ${selector}`);
  }
  element.click();
}

function warmupTemplate(): PracticeTemplate {
  return {
    id: 'w1',
    name: 'Morning scale',
    type: 'warmup',
    source: { name: 'app-generated-reference', mimeType: 'application/x-vocal-warmup', durationSec: 30, sizeBytes: 0, decodeStatus: 'ready', blobKey: null },
    segment: null,
    semitoneShift: 0,
    loopCount: 2,
    restSeconds: 2,
    warmup: { kind: 'scale', root: 'C3', startNote: 'C3', highestNote: 'G4', stepDegrees: 2, direction: 'up', bpm: 90, passes: 2 },
    createdAt: 10,
    updatedAt: 10
  };
}

const LAUNCH_FRAME = { src: 'https://ads.example.test/frame', sandbox: 'allow-scripts allow-popups', title: '광고' } as const;
const AD_CONTAINER = 'iframe, [data-launch-ad-frame], .launch-ad-frame, [data-ad-slot], [data-native-ad]';

let root: HTMLDivElement;

beforeEach(() => {
  root = document.createElement('div');
  document.body.append(root);
  // A tab switch shows the new tab from its top; jsdom has no scrolling.
  vi.stubGlobal('scrollTo', vi.fn());
});

afterEach(() => {
  root.remove();
  vi.unstubAllGlobals();
});

// Redesign 2026-11 §4 "R1-5 구현 기준", 광고 선택 (S12, Android only): no startup ad choice screen any more. While the
// choice is unknown, the first Home shown after a Practice visit ended (any kind, also through its result) asks in
// a bottom sheet that does not close by an outside tap, a close button or back. The flag is stored, so Home asks
// again after a restart. The web build never shows it.
describe('the ad choice sheet after the first practice (S12)', () => {
  const sheet = () => root.querySelector<HTMLElement>('[data-sheet-layer="ad-choice"]');
  const sheetShown = () => {
    const layer = sheet();
    return layer !== null && !layer.hidden;
  };

  function renderAndroid(options: RenderAppOptions = {}) {
    return renderApp(root, { platform: 'android', adConsent: 'unknown', onLeavePractice: () => true, ...options });
  }

  async function visitFreeSing(): Promise<void> {
    click(root, '[data-action="start-free-sing"]');
    expect(currentView(root)).toBe('practice');
    click(root, '[data-action="open-library"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('home'));
  }

  it('opens the Android app on Home with no ad choice while Practice was never left', () => {
    const onViewChange = vi.fn();
    renderAndroid({ onViewChange });

    expect(currentView(root)).toBe('home');
    expect(onViewChange).toHaveBeenCalledExactlyOnceWith('home');
    expect(sheet()).toBeNull();
    expect(root.querySelector('[data-action="choose-ad-consent"]')).toBeNull();
  });

  it('asks on the first Home after free sing ended and saves the visit once', async () => {
    const onPracticeVisited = vi.fn();
    renderAndroid({ onPracticeVisited });

    await visitFreeSing();

    expect(sheetShown()).toBe(true);
    expect(onPracticeVisited).toHaveBeenCalledOnce();
  });

  it('asks on the first Home after a warm-up ended', async () => {
    const app = renderAndroid({ onOpenTemplate: async () => warmupTemplate() });
    app.setTemplates([warmupTemplate()]);

    click(root, '[data-action="open-my-songs"]');
    click(root, '[data-warmup-row="w1"] [data-action="open-template"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('practice'));
    expect(sheet()).toBeNull();
    click(root, '[data-action="open-library"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('my-songs'));
    click(root, '[data-action="open-home"]');

    expect(currentView(root)).toBe('home');
    expect(sheetShown()).toBe(true);
  });

  it('asks on the Home a result goes back to after a recording in Practice', async () => {
    const app = renderAndroid({ onOpenTemplate: async () => warmupTemplate() });
    app.setTemplates([warmupTemplate()]);
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:take'), revokeObjectURL: vi.fn() });
    click(root, '[data-action="open-my-songs"]');
    click(root, '[data-warmup-row="w1"] [data-action="open-template"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('practice'));

    app.showRecording({
      id: 'take-1', templateId: 'w1', mimeType: 'audio/webm', hasVideo: false, width: null, height: null, frameRate: null,
      audioBitrate: 128_000, durationMs: 1_000, createdAt: 1, isFinal: true, blob: new Blob(['take'], { type: 'audio/webm' }), pitchSamples: []
    });
    expect(currentView(root)).toBe('result-audio');
    expect(sheet()).toBeNull();
    click(root, '[data-action="open-library"]');
    expect(currentView(root)).toBe('my-songs');
    click(root, '[data-action="open-home"]');

    expect(currentView(root)).toBe('home');
    expect(sheetShown()).toBe(true);
  });

  it('waits for Home when Practice was left to My songs', async () => {
    const app = renderAndroid({ onOpenTemplate: async () => warmupTemplate() });
    app.setTemplates([warmupTemplate()]);
    click(root, '[data-action="open-my-songs"]');
    click(root, '[data-warmup-row="w1"] [data-action="open-template"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('practice'));

    click(root, '[data-action="open-library"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('my-songs'));
    expect(sheet()).toBeNull();

    click(root, '[data-tab-bar] [data-action="open-home"]');
    expect(sheetShown()).toBe(true);
  });

  it('asks on Home at once when the stored settings say Practice was left before (a restart)', () => {
    renderAndroid({ practiceVisited: true });

    expect(currentView(root)).toBe('home');
    expect(sheetShown()).toBe(true);
  });

  it.each(['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const)('shows in %s the first practice, how the app is free, both choices, the policy and where to change it', (locale) => {
    renderAndroid({ practiceVisited: true, locale, languagePreference: locale });
    const copy = nativeAdCopy(locale);
    const layer = sheet();

    expect(layer?.querySelector('h2')?.textContent).toBe(copy.sheetTitle);
    expect(layer?.textContent).toContain(copy.sheetFreeBody);
    expect(layer?.textContent).toContain(copy.sheetChoiceBody);
    expect(layer?.textContent).toContain(copy.sheetChangeLater);
    expect(layer?.querySelector('[data-action="choose-ad-consent"][data-ad-consent="accepted"]')?.textContent).toBe(copy.personalisedOption);
    expect(layer?.querySelector('[data-action="choose-ad-consent"][data-ad-consent="declined"]')?.textContent).toBe(copy.nonPersonalisedOption);
    expect(layer?.querySelector('[data-privacy-policy]')?.textContent).toBe(settingsDataCopy(locale).privacyPolicyLinkLabel);
    expect(copy.sheetChoiceBody).toContain('Google AdMob');
  });

  it('says that practice media stays on the device and that Google AdMob may process device data', () => {
    expect(nativeAdCopy('en').sheetChoiceBody).toMatch(/stay on (this|your) device/);
    expect(nativeAdCopy('en').sheetChoiceBody).toMatch(/device data/);
    expect(nativeAdCopy('en').sheetFreeBody).toMatch(/Home/);
    expect(nativeAdCopy('en').sheetFreeBody).toMatch(/no ads in Practice|Practice has no ads/);
  });

  it('links the public privacy policy page from the sheet in the native app', () => {
    vi.stubGlobal('Capacitor', { isNativePlatform: () => true, getPlatform: () => 'android' });
    renderAndroid({ practiceVisited: true });

    const privacy = sheet()?.querySelector<HTMLAnchorElement>('[data-privacy-policy]');
    expect(privacy?.getAttribute('href')).toBe('https://vocal-drill.pages.dev/privacy/');
    expect(privacy?.hasAttribute('target')).toBe(false);
  });

  it('has no close button and stays open on an outside tap, Escape or a press behind it', () => {
    const onStartFreeSing = vi.fn();
    renderAndroid({ practiceVisited: true, onStartFreeSing });

    expect(sheet()?.querySelector('[data-action="close-sheet"]')).toBeNull();
    sheet()?.querySelector<HTMLElement>('.sheet-backdrop')?.click();
    sheet()?.querySelector<HTMLElement>('[data-sheet="ad-choice"]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    for (const behind of ['[data-action="open-settings"]', '[data-action="start-free-sing"]', '[data-tab-bar] [data-action="open-my-songs"]']) {
      click(root, behind);
    }

    expect(currentView(root)).toBe('home');
    expect(sheetShown()).toBe(true);
    expect(onStartFreeSing).not.toHaveBeenCalled();
    expect(root.querySelector('[data-home-screen]')?.hasAttribute('inert')).toBe(true);
    expect(root.querySelector('[data-tab-bar]')?.hasAttribute('inert')).toBe(true);
  });

  it('moves the focus into the sheet', () => {
    renderAndroid({ practiceVisited: true });

    expect(sheet()?.contains(document.activeElement)).toBe(true);
  });

  it('asks to go to the background on back and keeps the sheet and the unknown choice', () => {
    const onAdChoice = vi.fn();
    const onExitRequested = vi.fn();
    const app = renderAndroid({ practiceVisited: true, onAdChoice, onExitRequested });

    expect(app.handleBack()).toBe('exit');
    window.dispatchEvent(new CustomEvent('vocaldrill:back'));

    expect(onExitRequested).toHaveBeenCalledOnce();
    expect(sheetShown()).toBe(true);
    expect(onAdChoice).not.toHaveBeenCalled();
  });

  it.each(['accepted', 'declined'] as const)('saves the %s choice and closes only once it was saved', async (consent) => {
    const saving = createDeferred<boolean>();
    const onAdChoice = vi.fn(() => saving.promise);
    const onAdConsentChange = vi.fn();
    renderAndroid({ practiceVisited: true, onAdChoice, onAdConsentChange });

    click(root, `[data-action="choose-ad-consent"][data-ad-consent="${consent}"]`);
    expect(onAdChoice).toHaveBeenCalledExactlyOnceWith(consent);
    expect(onAdConsentChange).not.toHaveBeenCalled();
    expect(sheetShown()).toBe(true);
    const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-action="choose-ad-consent"]'));
    expect(buttons.every((button) => button.disabled)).toBe(true);
    click(root, '[data-action="choose-ad-consent"][data-ad-consent="accepted"]');
    expect(onAdChoice).toHaveBeenCalledOnce();

    saving.resolve(true);
    await vi.waitFor(() => expect(sheet()).toBeNull());

    click(root, '[data-action="open-settings"]');
    expect(root.querySelector(`[data-action="set-ad-consent"][data-ad-consent="${consent}"]`)?.getAttribute('aria-pressed')).toBe('true');
    click(root, '[data-action="open-library"]');
    expect(sheet()).toBeNull();
  });

  it.each([
    ['not saved', () => Promise.resolve(false)],
    ['rejected', () => Promise.reject(new Error('IndexedDB internal detail'))],
    ['thrown', () => {
      throw new Error('IndexedDB internal detail');
    }]
  ] as const)('keeps the sheet with the reason in it when the choice was %s, and takes another choice', async (_case, failingChoice) => {
    const onAdChoice = vi.fn<(consent: 'accepted' | 'declined') => Promise<boolean> | boolean>(failingChoice);
    renderAndroid({ practiceVisited: true, onAdChoice });

    click(root, '[data-action="choose-ad-consent"][data-ad-consent="accepted"]');
    await vi.waitFor(() => expect(sheet()?.querySelector('[data-ad-choice-message]')?.textContent).toBe(uiFeedbackMessage('en', 'settings-ad-consent-save-failed')));

    expect(sheetShown()).toBe(true);
    expect(root.querySelector('.home-message')?.textContent).toBe('');
    const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-action="choose-ad-consent"]'));
    expect(buttons.some((button) => button.disabled)).toBe(false);

    onAdChoice.mockImplementation(async () => true);
    click(root, '[data-action="choose-ad-consent"][data-ad-consent="declined"]');
    await vi.waitFor(() => expect(sheet()).toBeNull());
    expect(onAdChoice).toHaveBeenLastCalledWith('declined');
  });

  it('shows a settings failure the wiring reports for the sheet choice in the sheet, not behind it', () => {
    const app = renderAndroid({ practiceVisited: true, onAdChoice: () => new Promise<boolean>(() => undefined) });
    click(root, '[data-action="choose-ad-consent"][data-ad-consent="declined"]');

    app.showSettingsSaveFailure('adConsent');

    expect(sheet()?.querySelector('[data-ad-choice-message]')?.textContent).toBe(uiFeedbackMessage('en', 'settings-ad-consent-save-failed'));
    expect(root.querySelector('.home-message')?.textContent).toBe('');
  });

  // Redesign §4 R1-6 남은 결함: the practice visit that was not saved as the sheet opens is said in the sheet, not on the
  // Home line behind it; it stays through a re-render and goes with the sheet once a choice closes it.
  describe('a practice visit that was not saved as the sheet opens (redesign §4 R1-6)', () => {
    const sheetMessage = () => sheet()?.querySelector('[data-ad-choice-message]')?.textContent;
    const homeMessage = () => root.querySelector('.home-message')?.textContent ?? '';

    it.each([
      ['rejects', (_app: () => ReturnType<typeof renderAndroid>) => Promise.reject(new Error('IndexedDB internal detail'))],
      ['reports it through the settings wiring', (app: () => ReturnType<typeof renderAndroid>) => {
        app().showSettingsSaveFailure('practiceVisited');
      }]
    ] as const)('says it in the sheet when the save %s', async (_case, failVisit) => {
      let app: ReturnType<typeof renderAndroid> | null = null;
      const current = () => {
        if (!app) {
          throw new Error('the app is not rendered yet');
        }
        return app;
      };
      app = renderAndroid({ onPracticeVisited: () => failVisit(current) });

      await visitFreeSing();

      await vi.waitFor(() => expect(sheetMessage()).toBe(uiFeedbackMessage('en', 'settings-save-failed')));
      expect(sheetShown()).toBe(true);
      expect(homeMessage()).toBe('');
      expect(root.textContent).not.toContain('IndexedDB internal detail');
    });

    it('keeps it through a re-render and a language change, and drops it with the sheet once a choice is saved', async () => {
      const app = renderAndroid({ onPracticeVisited: () => Promise.reject(new Error('IndexedDB internal detail')), onAdChoice: async () => true });
      await visitFreeSing();
      await vi.waitFor(() => expect(sheetMessage()).toBe(uiFeedbackMessage('en', 'settings-save-failed')));

      app.setTemplates([]);
      expect(sheetMessage()).toBe(uiFeedbackMessage('en', 'settings-save-failed'));
      app.setLanguagePreference('ja');
      expect(sheetMessage()).toBe(uiFeedbackMessage('ja', 'settings-save-failed'));

      click(root, '[data-action="choose-ad-consent"][data-ad-consent="declined"]');
      await vi.waitFor(() => expect(sheet()).toBeNull());
      expect(root.textContent).not.toContain(uiFeedbackMessage('ja', 'settings-save-failed'));
      expect(homeMessage()).toBe('');
    });

    it('says it on the Home line as before when the choice is known and no sheet opens', async () => {
      renderAndroid({ adConsent: 'declined', onPracticeVisited: () => Promise.reject(new Error('IndexedDB internal detail')) });

      await visitFreeSing();

      await vi.waitFor(() => expect(homeMessage()).toBe(uiFeedbackMessage('en', 'settings-save-failed')));
      expect(sheet()).toBeNull();
    });

    it('says it on the Home line when it arrives after the choice closed the sheet', async () => {
      let failVisit: (error: unknown) => void = () => undefined;
      renderAndroid({
        onPracticeVisited: () => new Promise<void>((_resolve, reject) => {
          failVisit = reject;
        }),
        onAdChoice: async () => true
      });
      await visitFreeSing();
      expect(sheetShown()).toBe(true);
      click(root, '[data-action="choose-ad-consent"][data-ad-consent="accepted"]');
      await vi.waitFor(() => expect(sheet()).toBeNull());

      failVisit(new Error('IndexedDB internal detail'));

      await vi.waitFor(() => expect(homeMessage()).toBe(uiFeedbackMessage('en', 'settings-save-failed')));
      expect(sheet()).toBeNull();
    });
  });

  it.each(['accepted', 'declined'] as const)('never asks once the stored choice is %s', async (adConsent) => {
    renderAndroid({ adConsent, practiceVisited: true });
    expect(sheet()).toBeNull();

    await visitFreeSing();
    expect(sheet()).toBeNull();
  });

  it('never asks in the web build, even with an unknown choice after a practice visit', async () => {
    const onPracticeVisited = vi.fn();
    renderApp(root, { adConsent: 'unknown', practiceVisited: true, onPracticeVisited, onLeavePractice: () => true });
    expect(sheet()).toBeNull();

    await visitFreeSing();

    expect(sheet()).toBeNull();
    expect(root.querySelector('[data-action="choose-ad-consent"]')).toBeNull();
    expect(onPracticeVisited).not.toHaveBeenCalled();
  });

  it('does not save the practice visit in the web build when Practice is left for the first time', async () => {
    const onPracticeVisited = vi.fn();
    renderApp(root, { adConsent: 'unknown', onPracticeVisited, onLeavePractice: () => true });

    await visitFreeSing();

    expect(sheet()).toBeNull();
    expect(onPracticeVisited).not.toHaveBeenCalled();
  });

  it('does not save the practice visit while Practice is still open, so a restart in Practice does not ask', async () => {
    const onPracticeVisited = vi.fn();
    renderAndroid({ onPracticeVisited });

    click(root, '[data-action="start-free-sing"]');
    expect(currentView(root)).toBe('practice');
    expect(onPracticeVisited).not.toHaveBeenCalled();

    click(root, '[data-action="open-library"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('home'));
    expect(onPracticeVisited).toHaveBeenCalledOnce();
  });

  // The choice buttons are disabled while one is saved; a press dispatched to them still reaches the app.
  it('saves one choice when a second press reaches the sheet while the first is saved', async () => {
    const saving = createDeferred<boolean>();
    const onAdChoice = vi.fn(() => saving.promise);
    renderAndroid({ practiceVisited: true, onAdChoice });
    click(root, '[data-action="choose-ad-consent"][data-ad-consent="accepted"]');

    root.querySelector('[data-action="choose-ad-consent"][data-ad-consent="declined"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    expect(onAdChoice).toHaveBeenCalledExactlyOnceWith('accepted');
    saving.resolve(true);
    await vi.waitFor(() => expect(sheet()).toBeNull());
    expect(onAdChoice).toHaveBeenCalledOnce();
  });

  it('saves the practice visit only the first time Practice is left', async () => {
    const onPracticeVisited = vi.fn();
    renderAndroid({ adConsent: 'declined', onPracticeVisited });

    await visitFreeSing();
    await visitFreeSing();

    expect(onPracticeVisited).toHaveBeenCalledOnce();
  });

  it('reports the sheet as an overlay, so the banner stays hidden while it is open', async () => {
    const onOverlayOpenChange = vi.fn();
    renderAndroid({ practiceVisited: true, onOverlayOpenChange, onAdChoice: async () => true });
    expect(onOverlayOpenChange.mock.calls).toEqual([[true]]);

    click(root, '[data-action="choose-ad-consent"][data-ad-consent="declined"]');
    await vi.waitFor(() => expect(sheet()).toBeNull());

    expect(onOverlayOpenChange.mock.calls).toEqual([[true], [false]]);
  });

  it('shows no ad container in the sheet', () => {
    renderAndroid({ practiceVisited: true });

    expect(root.querySelector(AD_CONTAINER)).toBeNull();
  });
});

describe('the Settings ad choice per platform (Native app ads 5)', () => {
  it('labels the Android choice as personalised and non-personalised ads', () => {
    const copy = nativeAdCopy('en');
    renderApp(root, { platform: 'android', adConsent: 'accepted' });

    click(root, '[data-action="open-settings"]');

    const fieldset = root.querySelector('.ad-consent-settings');
    expect(fieldset?.querySelector('legend')?.textContent).toBe(copy.settingsLegend);
    expect(fieldset?.textContent).toContain(copy.settingsHint);
    expect(fieldset?.querySelector('[data-ad-consent="accepted"]')?.textContent).toBe(copy.personalisedOption);
    expect(fieldset?.querySelector('[data-ad-consent="declined"]')?.textContent).toBe(copy.nonPersonalisedOption);
    expect(fieldset?.querySelector('[data-ad-consent="accepted"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(fieldset?.textContent).not.toContain('Launch ad');
  });

  // Redesign 2026-11 §4 R1-5 (S11): the choice and the privacy options sit in the ads and privacy group.
  it('keeps the Android ad choice and the privacy options in the ads and privacy group', () => {
    const app = renderApp(root, { platform: 'android', adConsent: 'accepted' });
    app.setAdPrivacyOptionsAvailable(true);
    click(root, '[data-action="open-settings"]');

    const group = root.querySelector('[data-settings-group="privacy"]');
    expect(group?.querySelector('.ad-consent-settings legend')?.textContent).toBe(nativeAdCopy('en').settingsLegend);
    expect(group?.querySelector('[data-action="open-ad-privacy-options"]')).not.toBeNull();
  });

  it('keeps the web launch-ad labels', () => {
    renderApp(root, { adConsent: 'accepted' });

    click(root, '[data-action="open-settings"]');

    const fieldset = root.querySelector('.ad-consent-settings');
    expect(fieldset?.querySelector('legend')?.textContent).toBe('Launch ad');
    expect(fieldset?.querySelector('[data-ad-consent="accepted"]')?.textContent).toBe('Allow');
    expect(fieldset?.querySelector('[data-ad-consent="declined"]')?.textContent).toBe('Do not allow');
    expect(fieldset?.textContent).not.toContain(nativeAdCopy('en').personalisedOption);
  });

  it('hands a changed Android choice to the Settings handler', () => {
    const onAdConsentChange = vi.fn();
    renderApp(root, { platform: 'android', adConsent: 'accepted', onAdConsentChange });

    click(root, '[data-action="open-settings"]');
    click(root, '[data-action="set-ad-consent"][data-ad-consent="declined"]');

    expect(onAdConsentChange).toHaveBeenCalledExactlyOnceWith('declined');
  });
});

describe('the privacy options button (Native app ads 5)', () => {
  const button = '[data-action="open-ad-privacy-options"]';

  it('shows the button in Android Settings only while privacy options are available', () => {
    const app = renderApp(root, { platform: 'android', adConsent: 'accepted' });
    click(root, '[data-action="open-settings"]');
    expect(root.querySelector(button)).toBeNull();

    app.setAdPrivacyOptionsAvailable(true);
    expect(root.querySelector(button)?.textContent).toBe(nativeAdCopy('en').privacyOptionsAction);

    app.setAdPrivacyOptionsAvailable(false);
    expect(root.querySelector(button)).toBeNull();
  });

  it('keeps an availability reported before Settings opened', () => {
    const app = renderApp(root, { platform: 'android', adConsent: 'declined' });

    app.setAdPrivacyOptionsAvailable(true);
    expect(root.querySelector(button)).toBeNull();
    click(root, '[data-action="open-settings"]');

    expect(root.querySelector(button)).not.toBeNull();
  });

  it('opens the privacy options form through its handler', () => {
    const onOpenAdPrivacyOptions = vi.fn();
    const app = renderApp(root, { platform: 'android', adConsent: 'accepted', onOpenAdPrivacyOptions });
    app.setAdPrivacyOptionsAvailable(true);
    click(root, '[data-action="open-settings"]');

    click(root, button);

    expect(onOpenAdPrivacyOptions).toHaveBeenCalledOnce();
  });

  it('never shows the button in the web build', () => {
    const app = renderApp(root, { adConsent: 'accepted' });
    app.setAdPrivacyOptionsAvailable(true);

    click(root, '[data-action="open-settings"]');

    expect(root.querySelector(button)).toBeNull();
  });
});

describe('the view reports the native ads controller follows (Native app ads 2)', () => {
  it('reports the initial view once after it is rendered', () => {
    const seen: Array<[AppViewName, string | undefined]> = [];
    renderApp(root, { platform: 'android', adConsent: 'accepted', onViewChange: (view) => seen.push([view, currentView(root)]) });

    expect(seen).toEqual([['home', 'home']]);
  });

  it('reports a navigation before the next view renders and again after it rendered', () => {
    const seen: string[] = [];
    renderApp(root, {
      platform: 'android',
      adConsent: 'accepted',
      onBeforeViewChange: (next) => seen.push(`before:${next}:${currentView(root)}`),
      onViewChange: (view) => seen.push(`after:${view}:${currentView(root)}`)
    });

    click(root, '[data-action="open-settings"]');
    click(root, '[data-action="open-library"]');
    click(root, '[data-action="open-my-songs"]');

    expect(seen).toEqual([
      'after:home:home',
      'before:settings:home',
      'after:settings:settings',
      'before:home:settings',
      'after:home:home',
      'before:my-songs:home',
      'after:my-songs:my-songs'
    ]);
  });

  it('does not report a re-render that keeps the view', () => {
    const onBeforeViewChange = vi.fn();
    const onViewChange = vi.fn();
    const app = renderApp(root, { adConsent: 'accepted', onBeforeViewChange, onViewChange });

    app.setTemplates([warmupTemplate()]);
    app.setTheme('dark');
    app.navigate('home');

    expect(currentView(root)).toBe('home');
    expect(onBeforeViewChange).not.toHaveBeenCalled();
    expect(onViewChange).toHaveBeenCalledExactlyOnceWith('home');
  });

  it('reports the web launch gate as its own view', () => {
    const onViewChange = vi.fn();
    renderApp(root, { adConsent: 'accepted', showLaunchGate: true, launchAdFrame: LAUNCH_FRAME, onViewChange });

    click(root, '[data-action="dismiss-launch-gate"]');

    expect(onViewChange.mock.calls).toEqual([['launch'], ['home']]);
  });
});

describe('the overlay reports: every sheet and dialog (Native app ads 2, redesign §4 R1-5)', () => {
  it('reports the delete-all-data dialog opening and closing in Settings', () => {
    const onOverlayOpenChange = vi.fn();
    renderApp(root, { platform: 'android', adConsent: 'accepted', onOverlayOpenChange });
    click(root, '[data-action="open-settings"]');

    click(root, '[data-action="request-delete-all-data"]');
    expect(root.querySelector('.confirm-dialog')).not.toBeNull();
    expect(onOverlayOpenChange.mock.calls).toEqual([[true]]);

    click(root, '[data-action="cancel-delete-all-data"]');
    expect(root.querySelector('.confirm-dialog')).toBeNull();
    expect(onOverlayOpenChange.mock.calls).toEqual([[true], [false]]);
  });

  it('reports the Settings dialog closed when the student leaves Settings while it is open', () => {
    const onOverlayOpenChange = vi.fn();
    renderApp(root, { platform: 'android', adConsent: 'accepted', onOverlayOpenChange });
    click(root, '[data-action="open-settings"]');
    click(root, '[data-action="request-delete-all-data"]');

    click(root, '[data-action="open-library"]');

    expect(currentView(root)).toBe('home');
    expect(onOverlayOpenChange.mock.calls).toEqual([[true], [false]]);
  });

  it('reports the saved-recording deletion dialog opening and closing in Settings', async () => {
    const onOverlayOpenChange = vi.fn();
    const recording = { id: 'r1', templateId: 'w1', templateName: 'Morning scale', hasVideo: false, durationMs: 1_000, sizeBytes: 10, createdAt: 1 };
    renderApp(root, { platform: 'android', adConsent: 'accepted', onOverlayOpenChange, onListRecordings: async () => [recording] });
    click(root, '[data-action="open-settings"]');
    await vi.waitFor(() => expect(root.querySelector('[data-saved-recording-id="r1"]')).not.toBeNull());

    click(root, '[data-action="request-delete-saved-recording"][data-recording-id="r1"]');
    expect(root.querySelector('.confirm-dialog')).not.toBeNull();
    expect(onOverlayOpenChange.mock.calls).toEqual([[true]]);

    click(root, '[data-action="cancel-delete-saved-recording"]');
    expect(root.querySelector('.confirm-dialog')).toBeNull();
    expect(onOverlayOpenChange.mock.calls).toEqual([[true], [false]]);
  });

  it('reports the delete confirmation on a result opening and closing', () => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:take'), revokeObjectURL: vi.fn() });
    const recording: LocalRecording = {
      id: 'take-1',
      templateId: null,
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
    const onOverlayOpenChange = vi.fn();
    const app = renderApp(root, { platform: 'android', adConsent: 'accepted', onOverlayOpenChange });
    app.showRecording(recording);
    expect(currentView(root)).toBe('result-audio');

    click(root, '[data-action="request-delete-recording"]');
    expect(root.querySelector('.confirm-dialog')).not.toBeNull();
    expect(onOverlayOpenChange.mock.calls).toEqual([[true]]);

    click(root, '[data-action="cancel-delete-recording"]');
    expect(root.querySelector('.confirm-dialog')).toBeNull();
    expect(onOverlayOpenChange.mock.calls).toEqual([[true], [false]]);
  });

  it('reports the dialog open before it is rendered', () => {
    const shownAtReport: boolean[] = [];
    renderApp(root, {
      platform: 'android',
      adConsent: 'accepted',
      onOverlayOpenChange: () => shownAtReport.push(root.querySelector('.confirm-dialog') !== null)
    });
    click(root, '[data-action="open-settings"]');

    click(root, '[data-action="request-delete-all-data"]');

    expect(shownAtReport).toEqual([false]);
  });

  it('reports the template deletion dialog on My songs, and its close when the student leaves My songs', () => {
    const onOverlayOpenChange = vi.fn();
    const app = renderApp(root, { platform: 'android', adConsent: 'accepted', onOverlayOpenChange });
    app.setTemplates([warmupTemplate()]);
    click(root, '[data-action="open-my-songs"]');

    click(root, '[data-action="request-delete-template"][data-template-id="w1"]');
    expect(onOverlayOpenChange.mock.calls).toEqual([[true]]);

    click(root, '[data-tab-bar] [data-action="open-home"]');
    expect(root.querySelector('.confirm-dialog')).toBeNull();
    expect(onOverlayOpenChange.mock.calls).toEqual([[true], [false]]);
  });

  it('does not report again while the open dialog re-renders', () => {
    const onOverlayOpenChange = vi.fn();
    const app = renderApp(root, { platform: 'android', adConsent: 'accepted', onOverlayOpenChange });
    app.setTemplates([warmupTemplate()]);
    click(root, '[data-action="open-my-songs"]');
    click(root, '[data-action="request-delete-template"][data-template-id="w1"]');

    app.setTemplates([warmupTemplate()]);

    expect(onOverlayOpenChange).toHaveBeenCalledOnce();
  });
});

describe('the overlay reports of the sheets (redesign §4 R1-5 배너)', () => {
  it('reports the add-song sheet of My songs opening and closing', () => {
    const onOverlayOpenChange = vi.fn();
    renderApp(root, { platform: 'android', adConsent: 'accepted', onOverlayOpenChange });
    click(root, '[data-action="open-my-songs"]');

    click(root, '[data-action="open-add-song-sheet"]');
    expect(onOverlayOpenChange.mock.calls).toEqual([[true]]);

    click(root, '[data-sheet="add-song"] [data-action="close-sheet"]');
    expect(onOverlayOpenChange.mock.calls).toEqual([[true], [false]]);
  });

  it('reports the practice sheets opening and closing, by their close button and by back', () => {
    const onOverlayOpenChange = vi.fn();
    const app = renderApp(root, { platform: 'android', adConsent: 'accepted', onOverlayOpenChange });
    click(root, '[data-action="start-free-sing"]');
    expect(onOverlayOpenChange).not.toHaveBeenCalled();

    click(root, '[data-action="open-practice-settings"]');
    expect(onOverlayOpenChange.mock.calls).toEqual([[true]]);
    click(root, '[data-sheet="practice-settings"] [data-action="close-sheet"]');
    expect(onOverlayOpenChange.mock.calls).toEqual([[true], [false]]);

    click(root, '[data-action="open-practice-settings"]');
    expect(app.handleBack()).toBe('handled');
    expect(onOverlayOpenChange.mock.calls).toEqual([[true], [false], [true], [false]]);
  });

  it('reports the headphones check before a recording', () => {
    const onOverlayOpenChange = vi.fn();
    renderApp(root, { platform: 'android', adConsent: 'accepted', onOverlayOpenChange });
    click(root, '[data-action="start-free-sing"]');

    click(root, '[data-action="toggle-recording"]');
    expect(onOverlayOpenChange.mock.calls).toEqual([[true]]);
    click(root, '[data-action="cancel-recording-preflight"]');
    expect(onOverlayOpenChange.mock.calls).toEqual([[true], [false]]);
  });

  it('reports the earphone guide sheet of Settings', () => {
    const onOverlayOpenChange = vi.fn();
    renderApp(root, { platform: 'android', adConsent: 'accepted', onOverlayOpenChange });
    click(root, '[data-action="open-settings"]');

    click(root, '[data-action="open-earphone-guide"]');
    expect(onOverlayOpenChange.mock.calls).toEqual([[true]]);
    click(root, '[data-sheet="earphone"] [data-action="close-sheet"]');
    expect(onOverlayOpenChange.mock.calls).toEqual([[true], [false]]);
  });

  it('reports a sheet closed by a navigation away from its screen', () => {
    const onOverlayOpenChange = vi.fn();
    const app = renderApp(root, { platform: 'android', adConsent: 'accepted', onOverlayOpenChange });
    click(root, '[data-action="start-free-sing"]');
    click(root, '[data-action="open-practice-settings"]');

    app.navigate('home');

    expect(currentView(root)).toBe('home');
    expect(onOverlayOpenChange.mock.calls).toEqual([[true], [false]]);
  });
});

describe('no ad container in the page (validation criterion 7, Native app ads 2)', () => {
  it.each(['web', 'android'] as const)('renders no ad container on the %s Home, Settings or My songs', (platform) => {
    renderApp(root, { platform, adConsent: 'accepted' });
    expect(root.querySelector(AD_CONTAINER)).toBeNull();

    click(root, '[data-action="open-settings"]');
    expect(root.querySelector(AD_CONTAINER)).toBeNull();

    click(root, '[data-action="open-library"]');
    click(root, '[data-action="open-my-songs"]');
    expect(root.querySelector(AD_CONTAINER)).toBeNull();
  });
});
