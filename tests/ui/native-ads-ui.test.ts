// @vitest-environment jsdom

import { nativeAdCopy, settingsDataCopy } from '../../src/i18n/catalog';
import type { PracticeTemplate } from '../../src/storage/local-store';
import { renderApp as renderProductionApp, type AppViewName, type RenderAppOptions } from '../../src/ui/app';

// The app side of "Native app ads (Android, Google AdMob)" items 2, 5 and
// validation criterion 7: the first-launch ad choice, the Android ad choice
// labels in Settings, the privacy options button, and the view and dialog
// reports the native ads controller follows. The web build keeps its
// launch-gate behaviour.

function renderApp(root: HTMLElement, options: RenderAppOptions = {}) {
  return renderProductionApp(root, { onStartPitchMonitor: () => undefined, locale: 'en', languagePreference: 'en', ...options });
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

describe('the first-launch ad choice (Native app ads 5)', () => {
  it('opens the Android app on the ad choice instead of Home while the stored choice is unknown', () => {
    renderApp(root, { platform: 'android', adConsent: 'unknown' });
    const copy = nativeAdCopy('en');

    expect(currentView(root)).toBe('ad-choice');
    expect(root.querySelector('[data-action="open-settings"]')).toBeNull();
    expect(root.textContent).toContain(copy.choiceTitle);
    expect(root.textContent).toContain(copy.choiceBody);
    expect(root.querySelector('[data-action="choose-ad-consent"][data-ad-consent="accepted"]')?.textContent).toBe(copy.personalisedOption);
    expect(root.querySelector('[data-action="choose-ad-consent"][data-ad-consent="declined"]')?.textContent).toBe(copy.nonPersonalisedOption);
    expect(root.querySelector('[data-privacy-policy]')?.textContent).toBe(settingsDataCopy('en').privacyPolicyLinkLabel);
  });

  it('says on the choice screen that practice media stays on the device and Google AdMob may process device data', () => {
    for (const locale of ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const) {
      root.replaceChildren();
      renderApp(root, { platform: 'android', adConsent: 'unknown', locale, languagePreference: locale });

      expect(root.textContent, locale).toContain('Google AdMob');
      expect(root.textContent, locale).toContain(nativeAdCopy(locale).choiceBody);
    }
    expect(nativeAdCopy('en').choiceBody).toMatch(/stay on (this|your) device/);
    expect(nativeAdCopy('en').choiceBody).toMatch(/device data/);
  });

  it('links the public privacy policy page from the choice screen in the native app', () => {
    vi.stubGlobal('Capacitor', { isNativePlatform: () => true, getPlatform: () => 'android' });
    renderApp(root, { platform: 'android', adConsent: 'unknown' });

    const privacy = root.querySelector<HTMLAnchorElement>('[data-privacy-policy]');
    expect(privacy?.getAttribute('href')).toBe('https://vocal-drill.pages.dev/privacy/');
    expect(privacy?.hasAttribute('target')).toBe(false);
  });

  it('shows the ad choice instead of the launch gate on Android even with an approved frame', () => {
    renderApp(root, { platform: 'android', adConsent: 'unknown', showLaunchGate: true, launchAdFrame: LAUNCH_FRAME });

    expect(currentView(root)).toBe('ad-choice');
    expect(root.querySelector(AD_CONTAINER)).toBeNull();
  });

  it.each(['accepted', 'declined'] as const)('opens the Android app on Home once the stored choice is %s', (adConsent) => {
    renderApp(root, { platform: 'android', adConsent, showLaunchGate: true, launchAdFrame: LAUNCH_FRAME });

    expect(currentView(root)).toBe('home');
    expect(root.querySelector(AD_CONTAINER)).toBeNull();
  });

  it('keeps the web build on Home with an unknown choice, and on its launch gate when one is approved', () => {
    renderApp(root, { adConsent: 'unknown' });
    expect(currentView(root)).toBe('home');

    root.replaceChildren();
    renderApp(root, { platform: 'web', adConsent: 'accepted', showLaunchGate: true, launchAdFrame: LAUNCH_FRAME });
    expect(currentView(root)).toBe('launch');
    expect(root.querySelector('[data-launch-ad-frame]')).not.toBeNull();
  });

  it.each(['accepted', 'declined'] as const)('saves the %s choice through the Settings handler and then opens Home', (consent) => {
    const calls: string[] = [];
    renderApp(root, {
      platform: 'android',
      adConsent: 'unknown',
      onAdConsentChange: (value) => {
        calls.push(`consent:${value}:${currentView(root)}`);
      },
      onBeforeViewChange: (next) => {
        calls.push(`before:${next}`);
      },
      onViewChange: (view) => {
        calls.push(`after:${view}`);
      }
    });

    click(root, `[data-action="choose-ad-consent"][data-ad-consent="${consent}"]`);

    expect(currentView(root)).toBe('home');
    expect(calls).toEqual(['after:ad-choice', `consent:${consent}:ad-choice`, 'before:home', 'after:home']);
  });

  it('shows the saved choice as selected when Settings opens after the choice', () => {
    renderApp(root, { platform: 'android', adConsent: 'unknown', onAdConsentChange: () => undefined });

    click(root, '[data-action="choose-ad-consent"][data-ad-consent="declined"]');
    click(root, '[data-action="open-settings"]');

    expect(root.querySelector('[data-action="set-ad-consent"][data-ad-consent="declined"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(root.querySelector('[data-action="set-ad-consent"][data-ad-consent="accepted"]')?.getAttribute('aria-pressed')).toBe('false');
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

describe('the confirmation dialog reports (Native app ads 2)', () => {
  it('reports the delete-all-data dialog opening and closing in Settings', () => {
    const onDialogOpenChange = vi.fn();
    renderApp(root, { platform: 'android', adConsent: 'accepted', onDialogOpenChange });
    click(root, '[data-action="open-settings"]');

    click(root, '[data-action="request-delete-all-data"]');
    expect(root.querySelector('.confirm-dialog')).not.toBeNull();
    expect(onDialogOpenChange.mock.calls).toEqual([[true]]);

    click(root, '[data-action="cancel-delete-all-data"]');
    expect(root.querySelector('.confirm-dialog')).toBeNull();
    expect(onDialogOpenChange.mock.calls).toEqual([[true], [false]]);
  });

  it('reports the Settings dialog closed when the student leaves Settings while it is open', () => {
    const onDialogOpenChange = vi.fn();
    renderApp(root, { platform: 'android', adConsent: 'accepted', onDialogOpenChange });
    click(root, '[data-action="open-settings"]');
    click(root, '[data-action="request-delete-all-data"]');

    click(root, '[data-action="open-library"]');

    expect(currentView(root)).toBe('home');
    expect(onDialogOpenChange.mock.calls).toEqual([[true], [false]]);
  });

  it('reports the saved-recording deletion dialog opening and closing in Settings', async () => {
    const onDialogOpenChange = vi.fn();
    const recording = { id: 'r1', templateId: 'w1', templateName: 'Morning scale', hasVideo: false, durationMs: 1_000, sizeBytes: 10, createdAt: 1 };
    renderApp(root, { platform: 'android', adConsent: 'accepted', onDialogOpenChange, onListRecordings: async () => [recording] });
    click(root, '[data-action="open-settings"]');
    await vi.waitFor(() => expect(root.querySelector('[data-saved-recording-id="r1"]')).not.toBeNull());

    click(root, '[data-action="request-delete-saved-recording"][data-recording-id="r1"]');
    expect(root.querySelector('.confirm-dialog')).not.toBeNull();
    expect(onDialogOpenChange.mock.calls).toEqual([[true]]);

    click(root, '[data-action="cancel-delete-saved-recording"]');
    expect(root.querySelector('.confirm-dialog')).toBeNull();
    expect(onDialogOpenChange.mock.calls).toEqual([[true], [false]]);
  });

  it('reports the dialog open before it is rendered', () => {
    const shownAtReport: boolean[] = [];
    renderApp(root, {
      platform: 'android',
      adConsent: 'accepted',
      onDialogOpenChange: () => shownAtReport.push(root.querySelector('.confirm-dialog') !== null)
    });
    click(root, '[data-action="open-settings"]');

    click(root, '[data-action="request-delete-all-data"]');

    expect(shownAtReport).toEqual([false]);
  });

  it('reports the template deletion dialog on My songs, and its close when the student leaves My songs', () => {
    const onDialogOpenChange = vi.fn();
    const app = renderApp(root, { platform: 'android', adConsent: 'accepted', onDialogOpenChange });
    app.setTemplates([warmupTemplate()]);
    click(root, '[data-action="open-my-songs"]');

    click(root, '[data-action="request-delete-template"][data-template-id="w1"]');
    expect(onDialogOpenChange.mock.calls).toEqual([[true]]);

    click(root, '[data-tab-bar] [data-action="open-home"]');
    expect(root.querySelector('.confirm-dialog')).toBeNull();
    expect(onDialogOpenChange.mock.calls).toEqual([[true], [false]]);
  });

  it('does not report again while the open dialog re-renders', () => {
    const onDialogOpenChange = vi.fn();
    const app = renderApp(root, { platform: 'android', adConsent: 'accepted', onDialogOpenChange });
    app.setTemplates([warmupTemplate()]);
    click(root, '[data-action="open-my-songs"]');
    click(root, '[data-action="request-delete-template"][data-template-id="w1"]');

    app.setTemplates([warmupTemplate()]);

    expect(onDialogOpenChange).toHaveBeenCalledOnce();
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
