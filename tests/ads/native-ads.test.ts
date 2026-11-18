import * as admob from '@capacitor-community/admob';
import { AdmobConsentStatus, BannerAdPluginEvents, BannerAdPosition, BannerAdSize } from '@capacitor-community/admob';
import { createNativeAds, type AdMobModule, type NativeAds, type NativeAdsDeps } from '../../src/ads/native-ads';
import type { AdIds } from '../../src/ads/admob-ids';
import type { AppViewName } from '../../src/ui/app';

// Native app ads (Android, Google AdMob) 2-6 against a fake plugin module that
// mirrors @capacitor-community/admob 8.2.1: hideBanner reports a 0x0 size
// before it resolves. The app shows the banner only (Redesign 2026-11 §8): the
// plugin's full-screen ad methods are faked to show that none is ever called.

const IDS: AdIds = {
  androidAppId: 'ca-app-pub-1111111111111111~2222222222',
  bannerAdUnitId: 'ca-app-pub-1111111111111111/3333333333'
};
// Redesign 2026-11 §4 R1-4, R1-5, §8: only Home has the banner; My songs, Settings and onboarding have none.
const NON_AD_VIEWS: AppViewName[] = ['launch', 'onboarding', 'my-songs', 'practice', 'result-audio', 'result-video', 'settings', 'range-test', 'warmup-program'];

interface FakeConsentInfo {
  status: AdmobConsentStatus;
  canRequestAds: boolean;
  privacyOptionsRequirementStatus: string;
}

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

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

// Every full-screen ad method of the plugin: app open, interstitial and the two rewarded formats.
const FULL_SCREEN_METHODS: readonly string[] = [
  'loadAppOpen', 'isAppOpenLoaded', 'showAppOpen',
  'prepareInterstitial', 'showInterstitial',
  'prepareRewardVideoAd', 'showRewardVideoAd',
  'prepareRewardInterstitialAd', 'showRewardInterstitialAd'
];

function createFakeAdMob() {
  const log: string[] = [];
  const listeners = new Map<string, Array<(data: unknown) => void>>();
  const state: { consentInfo: FakeConsentInfo; formInfo: FakeConsentInfo } = {
    consentInfo: { status: AdmobConsentStatus.NOT_REQUIRED, canRequestAds: true, privacyOptionsRequirementStatus: 'NOT_REQUIRED' },
    formInfo: { status: AdmobConsentStatus.OBTAINED, canRequestAds: true, privacyOptionsRequirementStatus: 'NOT_REQUIRED' }
  };
  const emit = (event: string, data: unknown = {}): void => {
    for (const listener of listeners.get(event) ?? []) {
      listener(data);
    }
  };
  const removed: string[] = [];
  const plugin = {
    initialize: vi.fn(async (_options?: unknown) => { log.push('initialize'); }),
    requestConsentInfo: vi.fn(async () => { log.push('requestConsentInfo'); return { ...state.consentInfo }; }),
    showConsentForm: vi.fn(async () => { log.push('showConsentForm'); return { ...state.formInfo }; }),
    showPrivacyOptionsForm: vi.fn(async () => { log.push('showPrivacyOptionsForm'); }),
    showBanner: vi.fn(async (_options: { adId: string; npa?: boolean; adSize?: string; position?: string }) => { log.push('showBanner'); }),
    hideBanner: vi.fn(async () => {
      log.push('hideBanner');
      emit(BannerAdPluginEvents.SizeChanged, { width: 0, height: 0 });
    }),
    resumeBanner: vi.fn(async () => { log.push('resumeBanner'); }),
    removeBanner: vi.fn(async () => { log.push('removeBanner'); }),
    resetConsentInfo: vi.fn(async () => { log.push('resetConsentInfo'); }),
    ...Object.fromEntries(FULL_SCREEN_METHODS.map((method) => [method, vi.fn(async (_options?: unknown) => { log.push(method); })])),
    addListener: vi.fn(async (event: string, listener: (data: unknown) => void) => {
      listeners.set(event, [...(listeners.get(event) ?? []), listener]);
      return {
        remove: vi.fn(async () => {
          removed.push(event);
          listeners.set(event, (listeners.get(event) ?? []).filter((entry) => entry !== listener));
        })
      };
    })
  };
  const module: AdMobModule = { ...admob, AdMob: plugin as unknown as AdMobModule['AdMob'] };
  return { plugin, module, log, emit, state, removed, listenerCount: (event: string) => (listeners.get(event) ?? []).length };
}

type FakeAdMob = ReturnType<typeof createFakeAdMob>;

interface Harness {
  ads: NativeAds;
  fake: FakeAdMob;
  insets: number[];
  warn: ReturnType<typeof vi.fn<(message: string, error?: unknown) => void>>;
  privacy: boolean[];
  loadPlugin: ReturnType<typeof vi.fn<() => Promise<AdMobModule>>>;
  inset(): number;
}

function setup(overrides: Partial<NativeAdsDeps> = {}): Harness {
  const fake = createFakeAdMob();
  const insets: number[] = [];
  const privacy: boolean[] = [];
  const warn = vi.fn<(message: string, error?: unknown) => void>();
  const loadPlugin = vi.fn<() => Promise<AdMobModule>>(async () => fake.module);
  const ads = createNativeAds({
    loadPlugin,
    ids: IDS,
    setInset: (px) => insets.push(px),
    onPrivacyOptionsRequired: (required) => privacy.push(required),
    warn,
    ...overrides
  });
  return { ads, fake, insets, warn, privacy, loadPlugin, inset: () => insets.at(-1) ?? 0 };
}

async function choose(h: Harness, consent: 'accepted' | 'declined', view: AppViewName = 'home'): Promise<void> {
  h.ads.afterViewChange(view);
  await h.ads.setConsent(consent);
  await flush();
}

function fullScreenCalls(h: Harness): string[] {
  return h.fake.log.filter((call) => FULL_SCREEN_METHODS.includes(call));
}

function bannerOptions(h: Harness): Array<{ adId: string; npa?: boolean; adSize?: string; position?: string }> {
  return h.fake.plugin.showBanner.mock.calls.map(([options]) => options);
}

function reportBannerHeight(h: Harness, height: number): void {
  h.fake.emit(BannerAdPluginEvents.SizeChanged, { width: 360, height });
}

function expectWarned(h: Harness, message: string): void {
  expect(h.warn.mock.calls.map(([warned]) => warned)).toContain(message);
}

const REQUIRED_INFO: FakeConsentInfo = { status: AdmobConsentStatus.REQUIRED, canRequestAds: false, privacyOptionsRequirementStatus: 'REQUIRED' };

// Holds the next UMP consent information answer until the test resolves it.
function holdConsentInfo(h: Harness): Deferred<FakeConsentInfo> {
  const info = createDeferred<FakeConsentInfo>();
  h.fake.plugin.requestConsentInfo.mockImplementationOnce(() => {
    h.fake.log.push('requestConsentInfo');
    return info.promise;
  });
  return info;
}

// Holds the next consent form answer until the test resolves or rejects it.
function holdConsentForm(h: Harness): Deferred<FakeConsentInfo> {
  const form = createDeferred<FakeConsentInfo>();
  h.fake.plugin.showConsentForm.mockImplementationOnce(() => {
    h.fake.log.push('showConsentForm');
    return form.promise;
  });
  return form;
}

describe('native ads: choice and consent (item 5)', () => {
  it('neither loads the plugin, initialises the SDK nor requests an ad while the choice is unknown', async () => {
    const h = setup();
    h.ads.afterViewChange('home');
    await h.ads.setConsent('unknown');
    h.ads.setOverlayOpen(false);
    expect(h.loadPlugin).not.toHaveBeenCalled();
    expect(h.fake.log).toEqual([]);
  });

  // Redesign 2026-11 §4 R1-5 (S12): before the choice nothing about ads happens, however the student moves around:
  // no plugin load, no consent information request, no initialisation and no ad request.
  it('loads nothing while the choice is unknown across views, overlays and repeated unknown reports', async () => {
    const h = setup();
    for (const view of [...NON_AD_VIEWS, 'home'] as const) {
      h.ads.beforeViewChange(view);
      h.ads.afterViewChange(view);
      h.ads.setOverlayOpen(true);
      h.ads.setOverlayOpen(false);
      await h.ads.setConsent('unknown');
    }
    await h.ads.openPrivacyOptions();
    await h.ads.clearStoredData();
    await flush();

    expect(h.loadPlugin).not.toHaveBeenCalled();
    expect(h.fake.log).toEqual([]);
    expect(h.insets.every((px) => px === 0)).toBe(true);
  });

  it('loads the plugin and initialises the SDK once the choice is made', async () => {
    const h = setup();
    await choose(h, 'declined');
    expect(h.loadPlugin).toHaveBeenCalledTimes(1);
    expect(h.fake.plugin.initialize).toHaveBeenCalledTimes(1);
  });

  it('initialises with tagForChildDirectedTreatment false and maxAdContentRating ParentalGuidance, once', async () => {
    const h = setup();
    await choose(h, 'accepted');
    await h.ads.setConsent('declined');
    await flush();
    expect(h.fake.plugin.initialize).toHaveBeenCalledTimes(1);
    expect(h.fake.plugin.initialize.mock.calls[0]?.[0]).toEqual({
      tagForChildDirectedTreatment: false,
      maxAdContentRating: 'ParentalGuidance'
    });
  });

  it('requests UMP consent information before any ad request', async () => {
    const h = setup();
    await choose(h, 'accepted');
    const consentIndex = h.fake.log.indexOf('requestConsentInfo');
    expect(consentIndex).toBeGreaterThanOrEqual(0);
    expect(h.fake.log.indexOf('showBanner')).toBeGreaterThan(consentIndex);
  });

  it('shows the consent form when UMP says it is required and follows its canRequestAds', async () => {
    const h = setup();
    h.fake.state.consentInfo = { status: AdmobConsentStatus.REQUIRED, canRequestAds: false, privacyOptionsRequirementStatus: 'REQUIRED' };
    h.fake.state.formInfo = { status: AdmobConsentStatus.OBTAINED, canRequestAds: true, privacyOptionsRequirementStatus: 'REQUIRED' };
    await choose(h, 'accepted');
    expect(h.fake.plugin.showConsentForm).toHaveBeenCalledTimes(1);
    expect(h.fake.log.indexOf('showConsentForm')).toBeLessThan(h.fake.log.indexOf('showBanner'));
  });

  it('does not show the consent form when UMP says it is not required', async () => {
    const h = setup();
    await choose(h, 'accepted');
    expect(h.fake.plugin.showConsentForm).not.toHaveBeenCalled();
  });

  it('requests nothing when the consent form leaves canRequestAds false', async () => {
    const h = setup();
    h.fake.state.consentInfo = { status: AdmobConsentStatus.REQUIRED, canRequestAds: false, privacyOptionsRequirementStatus: 'REQUIRED' };
    h.fake.state.formInfo = { status: AdmobConsentStatus.REQUIRED, canRequestAds: false, privacyOptionsRequirementStatus: 'REQUIRED' };
    await choose(h, 'accepted');
    expect(h.fake.plugin.showBanner).not.toHaveBeenCalled();
  });

  it('requests nothing while UMP reports canRequestAds false', async () => {
    const h = setup();
    h.fake.state.consentInfo = { status: AdmobConsentStatus.OBTAINED, canRequestAds: false, privacyOptionsRequirementStatus: 'NOT_REQUIRED' };
    await choose(h, 'accepted');
    h.ads.afterViewChange('home');
    await flush();
    expect(h.fake.plugin.showBanner).not.toHaveBeenCalled();
  });

  it('requests a banner and no full-screen ad once UMP reports canRequestAds', async () => {
    const h = setup();
    await choose(h, 'accepted');
    expect(h.fake.plugin.showBanner).toHaveBeenCalledTimes(1);
    expect(fullScreenCalls(h)).toEqual([]);
  });

  it('reports whether UMP requires privacy options', async () => {
    const required = setup();
    required.fake.state.consentInfo = { status: AdmobConsentStatus.OBTAINED, canRequestAds: true, privacyOptionsRequirementStatus: 'REQUIRED' };
    await choose(required, 'accepted');
    expect(required.privacy).toEqual([true]);

    const notRequired = setup();
    await choose(notRequired, 'accepted');
    expect(notRequired.privacy).toEqual([false]);

    const unknown = setup();
    unknown.fake.state.consentInfo = { status: AdmobConsentStatus.UNKNOWN, canRequestAds: true, privacyOptionsRequirementStatus: 'UNKNOWN' };
    await choose(unknown, 'accepted');
    expect(unknown.privacy).toEqual([false]);
  });

  it('applies only the last of several rapid choices', async () => {
    const h = setup();
    h.ads.afterViewChange('home');
    const first = h.ads.setConsent('accepted');
    const second = h.ads.setConsent('declined');
    await Promise.all([first, second]);
    await flush();
    expect(bannerOptions(h).length).toBeGreaterThan(0);
    expect(bannerOptions(h).every((options) => options.npa === true)).toBe(true);
  });

  it('ignores consent information for an earlier choice that arrives after a later one', async () => {
    const h = setup();
    await choose(h, 'accepted');
    const stale = createDeferred<FakeConsentInfo>();
    h.fake.plugin.requestConsentInfo.mockImplementationOnce(() => stale.promise);
    const first = h.ads.setConsent('declined');
    await flush();
    await h.ads.setConsent('accepted');
    await flush();
    stale.resolve({ status: AdmobConsentStatus.OBTAINED, canRequestAds: false, privacyOptionsRequirementStatus: 'NOT_REQUIRED' });
    await first;
    await flush();
    expect(h.fake.plugin.removeBanner).not.toHaveBeenCalled();
    expect(h.privacy).toEqual([false, false]);
  });

  it('requests nothing when a choice is rolled back to unknown before it applies', async () => {
    const h = setup();
    h.ads.afterViewChange('home');
    await Promise.all([h.ads.setConsent('accepted'), h.ads.setConsent('unknown')]);
    await flush();
    expect(h.fake.log).toEqual([]);
  });

  it('follows a rollback to the stored choice after a failed save', async () => {
    const h = setup();
    await choose(h, 'accepted');
    await Promise.all([h.ads.setConsent('declined'), h.ads.setConsent('accepted')]);
    await flush();
    expect(bannerOptions(h).at(-1)?.npa).toBe(false);
  });

  it('removes the banner and requests nothing more when the stored choice returns to unknown', async () => {
    const h = setup();
    await choose(h, 'accepted');
    reportBannerHeight(h, 50);
    await h.ads.setConsent('unknown');
    await flush();
    expect(h.fake.plugin.removeBanner).toHaveBeenCalledTimes(1);
    expect(h.inset()).toBe(0);
    h.ads.afterViewChange('home');
    await flush();
    expect(h.fake.plugin.showBanner).toHaveBeenCalledTimes(1);
  });

  it('never opens the consent form for a choice rolled back to unknown while its consent information was pending', async () => {
    const h = setup();
    const info = holdConsentInfo(h);
    h.ads.afterViewChange('home');
    const choosing = h.ads.setConsent('accepted');
    await flush();
    await h.ads.setConsent('unknown');
    info.resolve(REQUIRED_INFO);
    await choosing;
    await flush();
    expect(h.fake.plugin.showConsentForm).not.toHaveBeenCalled();
    expect(h.fake.log).toEqual(['requestConsentInfo']);
  });

  it('opens the consent form only for the later choice when an earlier one is superseded while pending', async () => {
    const h = setup();
    h.fake.state.consentInfo = { ...REQUIRED_INFO };
    const info = holdConsentInfo(h);
    h.ads.afterViewChange('home');
    const first = h.ads.setConsent('accepted');
    await flush();
    await h.ads.setConsent('declined');
    await flush();
    expect(h.fake.plugin.showConsentForm).toHaveBeenCalledTimes(1);
    info.resolve(REQUIRED_INFO);
    await first;
    await flush();
    expect(h.fake.plugin.showConsentForm).toHaveBeenCalledTimes(1);
    expect(bannerOptions(h).every((options) => options.npa === true)).toBe(true);
  });

  it('still opens the consent form when consent information for the current choice arrives late', async () => {
    const h = setup();
    const info = holdConsentInfo(h);
    h.ads.afterViewChange('home');
    const choosing = h.ads.setConsent('accepted');
    await flush();
    expect(h.fake.plugin.showConsentForm).not.toHaveBeenCalled();
    info.resolve(REQUIRED_INFO);
    await choosing;
    await flush();
    expect(h.fake.log.slice(0, 3)).toEqual(['requestConsentInfo', 'showConsentForm', 'initialize']);
    expect(h.fake.plugin.showBanner).toHaveBeenCalledTimes(1);
  });
});

describe('native ads: banner (items 2, 3, 5)', () => {
  it('requests an anchored adaptive banner at the bottom with npa false for personalised ads', async () => {
    const h = setup();
    await choose(h, 'accepted');
    expect(bannerOptions(h)).toEqual([{
      adId: IDS.bannerAdUnitId,
      adSize: BannerAdSize.ADAPTIVE_BANNER,
      position: BannerAdPosition.BOTTOM_CENTER,
      npa: false
    }]);
  });

  it('sets npa true on every banner request for non-personalised ads', async () => {
    const h = setup();
    await choose(h, 'declined');
    h.fake.emit(BannerAdPluginEvents.FailedToLoad, { code: 3, message: 'No fill' });
    h.ads.afterViewChange('home');
    await flush();
    expect(bannerOptions(h)).toHaveLength(2);
    expect(bannerOptions(h).every((options) => options.npa === true)).toBe(true);
  });

  it('reloads the visible banner with the new setting when the choice changes', async () => {
    const h = setup();
    await choose(h, 'accepted');
    await h.ads.setConsent('declined');
    await flush();
    expect(bannerOptions(h).map((options) => options.npa)).toEqual([false, true]);
    expect(h.fake.plugin.removeBanner).not.toHaveBeenCalled();
  });

  it('reloads a hidden banner with the new setting before showing it again', async () => {
    const h = setup();
    await choose(h, 'accepted');
    h.ads.beforeViewChange('practice');
    h.ads.afterViewChange('practice');
    await h.ads.setConsent('declined');
    await flush();
    expect(h.fake.plugin.showBanner).toHaveBeenCalledTimes(1);
    h.ads.afterViewChange('home');
    await flush();
    expect(bannerOptions(h).map((options) => options.npa)).toEqual([false, true]);
    expect(h.fake.plugin.resumeBanner).toHaveBeenCalledTimes(1);
  });

  it('shows the banner on Home', async () => {
    const h = setup();
    await choose(h, 'accepted', 'home');
    expect(h.fake.plugin.showBanner).toHaveBeenCalledTimes(1);
  });

  it.each(NON_AD_VIEWS)('never shows a banner on %s', async (view) => {
    const h = setup();
    await choose(h, 'accepted', view);
    h.ads.afterViewChange(view);
    await flush();
    expect(h.fake.plugin.showBanner).not.toHaveBeenCalled();
    expect(h.fake.plugin.resumeBanner).not.toHaveBeenCalled();
  });

  it.each(NON_AD_VIEWS)('starts hiding the banner before the %s view renders', async (view) => {
    const h = setup();
    await choose(h, 'accepted');
    h.ads.beforeViewChange(view);
    expect(h.fake.plugin.hideBanner).toHaveBeenCalledTimes(1);
  });

  // Redesign 2026-11 §4 R1-5: Settings has no banner any more; opening it from Home hides the banner before it renders.
  it('hides the banner on the way to Settings and shows it again back on Home', async () => {
    const h = setup();
    await choose(h, 'accepted');
    h.ads.beforeViewChange('settings');
    expect(h.fake.plugin.hideBanner).toHaveBeenCalledTimes(1);
    h.ads.afterViewChange('settings');
    await flush();
    expect(h.fake.plugin.resumeBanner).not.toHaveBeenCalled();
    h.ads.beforeViewChange('home');
    h.ads.afterViewChange('home');
    await flush();
    expect(h.fake.plugin.showBanner).toHaveBeenCalledTimes(1);
    expect(h.fake.plugin.resumeBanner).toHaveBeenCalledTimes(1);
  });

  it('shows the hidden banner again on returning to Home', async () => {
    const h = setup();
    await choose(h, 'accepted');
    h.ads.beforeViewChange('practice');
    h.ads.afterViewChange('practice');
    await flush();
    h.ads.afterViewChange('home');
    await flush();
    expect(h.fake.plugin.resumeBanner).toHaveBeenCalledTimes(1);
    expect(h.fake.plugin.showBanner).toHaveBeenCalledTimes(1);
  });

  // Redesign 2026-11 §4 R1-5: every sheet and dialog the app opens over Home reports itself through one input.
  it('hides the banner while an overlay is open on Home and shows it again when it closes', async () => {
    const h = setup();
    await choose(h, 'accepted');
    h.ads.setOverlayOpen(true);
    expect(h.fake.plugin.hideBanner).toHaveBeenCalledTimes(1);
    await flush();
    h.ads.setOverlayOpen(false);
    await flush();
    expect(h.fake.plugin.resumeBanner).toHaveBeenCalledTimes(1);
  });

  // Redesign 2026-11 §8, §7 R2-1: a Home that shows a YouTube song's title has no banner; it is its own input, apart
  // from the overlays, so a sheet closing over such a Home brings no banner back.
  it('requests no banner on a Home that shows a YouTube title, also after a sheet over it closes, and one once none shows', async () => {
    const h = setup();
    h.ads.setHomeYouTubeTitleShown(true);
    await choose(h, 'accepted');
    expect(h.fake.plugin.showBanner).not.toHaveBeenCalled();
    h.ads.setOverlayOpen(true);
    h.ads.setOverlayOpen(false);
    await flush();
    expect(h.fake.plugin.showBanner).not.toHaveBeenCalled();

    h.ads.setHomeYouTubeTitleShown(false);
    await flush();
    expect(h.fake.plugin.showBanner).toHaveBeenCalledTimes(1);
  });

  it('hides a shown banner when Home starts to show a YouTube title, and shows it again when it no longer does', async () => {
    const h = setup();
    await choose(h, 'accepted');
    expect(h.fake.plugin.showBanner).toHaveBeenCalledTimes(1);

    h.ads.setHomeYouTubeTitleShown(true);
    expect(h.fake.plugin.hideBanner).toHaveBeenCalledTimes(1);
    await flush();
    h.ads.setOverlayOpen(true);
    h.ads.setOverlayOpen(false);
    await flush();
    expect(h.fake.plugin.resumeBanner).not.toHaveBeenCalled();
    h.ads.setHomeYouTubeTitleShown(false);
    await flush();
    expect(h.fake.plugin.resumeBanner).toHaveBeenCalledTimes(1);
    expect(h.fake.plugin.showBanner).toHaveBeenCalledTimes(1);
  });

  it('requests no banner on Home while an overlay is already open when the ads become ready, and one once it closes', async () => {
    const h = setup();
    h.ads.afterViewChange('home');
    h.ads.setOverlayOpen(true);
    await h.ads.setConsent('accepted');
    await flush();
    expect(h.fake.plugin.showBanner).not.toHaveBeenCalled();

    h.ads.setOverlayOpen(false);
    await flush();
    expect(h.fake.plugin.showBanner).toHaveBeenCalledTimes(1);
  });

  it('does not show the banner when an overlay closes off Home', async () => {
    const h = setup();
    await choose(h, 'accepted');
    h.ads.setOverlayOpen(true);
    await flush();
    h.ads.beforeViewChange('practice');
    h.ads.afterViewChange('practice');
    h.ads.setOverlayOpen(false);
    await flush();
    expect(h.fake.plugin.resumeBanner).not.toHaveBeenCalled();
  });

  it('does not show the banner when an overlay closes on Settings', async () => {
    const h = setup();
    await choose(h, 'accepted', 'settings');
    h.ads.setOverlayOpen(true);
    h.ads.setOverlayOpen(false);
    await flush();
    expect(h.fake.plugin.showBanner).not.toHaveBeenCalled();
    expect(h.fake.plugin.resumeBanner).not.toHaveBeenCalled();
  });

  it('does not show the banner on returning to Home while an overlay is still open', async () => {
    const h = setup();
    await choose(h, 'accepted', 'practice');
    h.ads.setOverlayOpen(true);
    h.ads.afterViewChange('home');
    await flush();
    expect(h.fake.plugin.showBanner).not.toHaveBeenCalled();
  });

  it('reserves the reported banner height and nothing before it is reported', async () => {
    const h = setup();
    await choose(h, 'accepted');
    expect(h.inset()).toBe(0);
    reportBannerHeight(h, 56);
    expect(h.inset()).toBe(56);
    reportBannerHeight(h, 62);
    expect(h.inset()).toBe(62);
  });

  it('keeps the reserved space until the native side confirms the hide, then returns it to 0', async () => {
    const h = setup();
    await choose(h, 'accepted');
    reportBannerHeight(h, 56);
    const hide = createDeferred<void>();
    h.fake.plugin.hideBanner.mockImplementationOnce(() => hide.promise);
    h.ads.beforeViewChange('practice');
    h.ads.afterViewChange('practice');
    await flush();
    expect(h.inset()).toBe(56);
    hide.resolve();
    await flush();
    expect(h.inset()).toBe(0);
  });

  // Redesign 2026-11 §4 R1-4: switching to My songs gives the banner's space back, so the tab bar and the content
  // padding drop to the bottom; switching back to Home reserves it again.
  it('gives the reserved space back on a switch to My songs and reserves it again back on Home', async () => {
    const h = setup();
    await choose(h, 'accepted');
    reportBannerHeight(h, 56);

    h.ads.beforeViewChange('my-songs');
    h.ads.afterViewChange('my-songs');
    await flush();
    expect(h.fake.plugin.hideBanner).toHaveBeenCalledTimes(1);
    expect(h.inset()).toBe(0);

    h.ads.beforeViewChange('home');
    h.ads.afterViewChange('home');
    await flush();
    expect(h.fake.plugin.resumeBanner).toHaveBeenCalledTimes(1);
    reportBannerHeight(h, 56);
    expect(h.inset()).toBe(56);
  });

  it('returns the reserved space to 0 when the native side reports the hidden size', async () => {
    const h = setup();
    await choose(h, 'accepted');
    reportBannerHeight(h, 56);
    h.fake.plugin.hideBanner.mockImplementationOnce(() => new Promise<void>(() => undefined));
    h.ads.beforeViewChange('practice');
    reportBannerHeight(h, 0);
    expect(h.inset()).toBe(0);
  });

  it('ignores a size report that arrives after a hide', async () => {
    const h = setup();
    await choose(h, 'accepted');
    reportBannerHeight(h, 56);
    h.ads.beforeViewChange('practice');
    h.ads.afterViewChange('practice');
    await flush();
    reportBannerHeight(h, 56);
    expect(h.inset()).toBe(0);
  });

  it('reserves the height reported after the banner is shown again', async () => {
    const h = setup();
    await choose(h, 'accepted');
    h.ads.beforeViewChange('practice');
    await flush();
    h.ads.afterViewChange('home');
    reportBannerHeight(h, 58);
    expect(h.inset()).toBe(58);
  });

  it('returns the reserved space to 0 and requests a new banner after a load failure', async () => {
    const h = setup();
    await choose(h, 'accepted');
    reportBannerHeight(h, 56);
    h.fake.emit(BannerAdPluginEvents.FailedToLoad, { code: 2, message: 'Network error' });
    expect(h.inset()).toBe(0);
    expectWarned(h, 'AdMob banner load failed');
    h.ads.beforeViewChange('practice');
    h.ads.afterViewChange('practice');
    h.ads.afterViewChange('home');
    await flush();
    expect(h.fake.plugin.hideBanner).not.toHaveBeenCalled();
    expect(h.fake.plugin.resumeBanner).not.toHaveBeenCalled();
    expect(h.fake.plugin.showBanner).toHaveBeenCalledTimes(2);
  });
});

describe('native ads: no full-screen ads (Redesign 2026-11 §8)', () => {
  it.each(['accepted', 'declined'] as const)('never loads, checks or shows one after a %s choice, on any view, dialog or privacy options form', async (consent) => {
    const h = setup();
    await choose(h, consent);
    for (const view of [...NON_AD_VIEWS, 'home'] as const) {
      h.ads.beforeViewChange(view);
      h.ads.afterViewChange(view);
    }
    h.ads.setOverlayOpen(true);
    h.ads.setOverlayOpen(false);
    await h.ads.openPrivacyOptions();
    await h.ads.setConsent(consent === 'accepted' ? 'declined' : 'accepted');
    await flush();
    expect(h.fake.plugin.showBanner).toHaveBeenCalled();
    expect(fullScreenCalls(h)).toEqual([]);
  });
});

describe('native ads: privacy options (item 5)', () => {
  it('requests consent information again after the privacy options form closes', async () => {
    const h = setup();
    await choose(h, 'accepted');
    h.fake.log.length = 0;
    await h.ads.openPrivacyOptions();
    expect(h.fake.log.slice(0, 2)).toEqual(['showPrivacyOptionsForm', 'requestConsentInfo']);
  });

  it('removes the banner and requests nothing more when canRequestAds is no longer true', async () => {
    const h = setup();
    await choose(h, 'accepted');
    reportBannerHeight(h, 56);
    h.fake.state.consentInfo = { status: AdmobConsentStatus.OBTAINED, canRequestAds: false, privacyOptionsRequirementStatus: 'REQUIRED' };
    await h.ads.openPrivacyOptions();
    await flush();
    expect(h.fake.plugin.removeBanner).toHaveBeenCalledTimes(1);
    expect(h.inset()).toBe(0);
    h.ads.afterViewChange('home');
    h.ads.afterViewChange('home');
    await flush();
    expect(h.fake.plugin.showBanner).toHaveBeenCalledTimes(1);
    expect(h.fake.plugin.resumeBanner).not.toHaveBeenCalled();
  });

  it('keeps the banner when canRequestAds stays true', async () => {
    const h = setup();
    await choose(h, 'accepted');
    await h.ads.openPrivacyOptions();
    await flush();
    expect(h.fake.plugin.removeBanner).not.toHaveBeenCalled();
  });
});

describe('native ads: failures (item 6)', () => {
  it('warns and requests nothing when the plugin fails to load', async () => {
    const h = setup({ loadPlugin: vi.fn(async () => { throw new Error('chunk failed'); }) });
    await expect(choose(h, 'accepted')).resolves.toBeUndefined();
    await expect(h.ads.openPrivacyOptions()).resolves.toBeUndefined();
    await expect(h.ads.dispose()).resolves.toBeUndefined();
    expectWarned(h, 'AdMob plugin load failed');
    expect(h.inset()).toBe(0);
  });

  it('warns and requests nothing when initialisation fails', async () => {
    const h = setup();
    h.fake.plugin.initialize.mockRejectedValueOnce(new Error('init failed'));
    await expect(choose(h, 'accepted')).resolves.toBeUndefined();
    expectWarned(h, 'AdMob SDK initialisation failed');
    expect(h.fake.plugin.showBanner).not.toHaveBeenCalled();
  });

  it('warns and requests nothing when the consent information request fails', async () => {
    const h = setup();
    h.fake.plugin.requestConsentInfo.mockRejectedValueOnce(new Error('offline'));
    await expect(choose(h, 'accepted')).resolves.toBeUndefined();
    expectWarned(h, 'AdMob consent information request failed');
    expect(h.fake.plugin.showBanner).not.toHaveBeenCalled();
  });

  it('removes the banner when a later consent information request fails', async () => {
    const h = setup();
    await choose(h, 'accepted');
    reportBannerHeight(h, 56);
    h.fake.plugin.requestConsentInfo.mockRejectedValueOnce(new Error('offline'));
    await expect(h.ads.setConsent('declined')).resolves.toBeUndefined();
    await flush();
    expect(h.fake.plugin.removeBanner).toHaveBeenCalledTimes(1);
    expect(h.inset()).toBe(0);
  });

  it('warns and requests nothing when the consent form fails', async () => {
    const h = setup();
    h.fake.state.consentInfo = { status: AdmobConsentStatus.REQUIRED, canRequestAds: false, privacyOptionsRequirementStatus: 'REQUIRED' };
    h.fake.plugin.showConsentForm.mockRejectedValueOnce(new Error('form failed'));
    await expect(choose(h, 'accepted')).resolves.toBeUndefined();
    expectWarned(h, 'AdMob consent form failed');
    expect(h.fake.plugin.showBanner).not.toHaveBeenCalled();
  });

  it('warns and requests nothing when the plugin listeners cannot be registered', async () => {
    const h = setup();
    h.fake.plugin.addListener.mockRejectedValueOnce(new Error('bridge gone'));
    await expect(choose(h, 'accepted')).resolves.toBeUndefined();
    expectWarned(h, 'AdMob listener registration failed');
    expect(h.fake.plugin.showBanner).not.toHaveBeenCalled();
  });

  it('warns and leaves the reserved space at 0 when the banner request is rejected', async () => {
    const h = setup();
    h.fake.plugin.showBanner.mockRejectedValueOnce(new Error('no activity'));
    await choose(h, 'accepted');
    expectWarned(h, 'AdMob banner request failed');
    expect(h.inset()).toBe(0);
    h.ads.afterViewChange('home');
    await flush();
    expect(h.fake.plugin.showBanner).toHaveBeenCalledTimes(2);
  });

  it('warns and returns the reserved space to 0 when hiding the banner fails', async () => {
    const h = setup();
    await choose(h, 'accepted');
    reportBannerHeight(h, 56);
    h.fake.plugin.hideBanner.mockRejectedValueOnce(new Error('never shown'));
    h.ads.beforeViewChange('practice');
    await flush();
    expectWarned(h, 'AdMob banner hide failed');
    expect(h.inset()).toBe(0);
  });

  it('warns, removes the banner and requests a new one next time when resuming the banner fails', async () => {
    const h = setup();
    await choose(h, 'accepted');
    h.ads.beforeViewChange('practice');
    await flush();
    h.fake.plugin.resumeBanner.mockRejectedValueOnce(new Error('resume failed'));
    h.ads.afterViewChange('home');
    reportBannerHeight(h, 56);
    await flush();
    expectWarned(h, 'AdMob banner resume failed');
    expect(h.fake.plugin.removeBanner).toHaveBeenCalledTimes(1);
    expect(h.inset()).toBe(0);
    h.ads.beforeViewChange('practice');
    h.ads.afterViewChange('practice');
    h.ads.afterViewChange('home');
    await flush();
    expect(h.fake.plugin.hideBanner).toHaveBeenCalledTimes(1);
    expect(h.fake.plugin.showBanner).toHaveBeenCalledTimes(2);
  });

  it('warns and still re-queries consent when the privacy options form fails', async () => {
    const h = setup();
    await choose(h, 'accepted');
    h.fake.plugin.showPrivacyOptionsForm.mockRejectedValueOnce(new Error('form failed'));
    h.fake.log.length = 0;
    await expect(h.ads.openPrivacyOptions()).resolves.toBeUndefined();
    expectWarned(h, 'AdMob privacy options form failed');
    expect(h.fake.log).toContain('requestConsentInfo');
  });

  it('warns when privacy options are requested before the plugin is loaded', async () => {
    const h = setup();
    await expect(h.ads.openPrivacyOptions()).resolves.toBeUndefined();
    expectWarned(h, 'AdMob privacy options form unavailable: the SDK has not been set up');
    expect(h.loadPlugin).not.toHaveBeenCalled();
  });

  it('warns and returns the reserved space to 0 when removing the banner fails', async () => {
    const h = setup();
    await choose(h, 'accepted');
    reportBannerHeight(h, 56);
    h.fake.plugin.removeBanner.mockRejectedValueOnce(new Error('remove failed'));
    await expect(h.ads.dispose()).resolves.toBeUndefined();
    expectWarned(h, 'AdMob banner removal failed');
    expect(h.inset()).toBe(0);
  });
});

describe('native ads: dispose (item 3)', () => {
  it('removes the banner, returns the reserved space to 0 and requests nothing afterwards', async () => {
    const h = setup();
    await choose(h, 'accepted');
    reportBannerHeight(h, 56);
    await h.ads.dispose();
    expect(h.fake.plugin.removeBanner).toHaveBeenCalledTimes(1);
    expect(h.inset()).toBe(0);
    expect(h.fake.listenerCount(BannerAdPluginEvents.SizeChanged)).toBe(0);
    await h.ads.setConsent('declined');
    h.ads.afterViewChange('home');
    await flush();
    expect(h.fake.plugin.showBanner).toHaveBeenCalledTimes(1);
  });

  it('resolves without plugin calls when the plugin was never loaded', async () => {
    const h = setup();
    await expect(h.ads.dispose()).resolves.toBeUndefined();
    expect(h.loadPlugin).not.toHaveBeenCalled();
    expect(h.fake.log).toEqual([]);
  });
});

describe('native ads: delete all local data (item 11)', () => {
  it('resets the UMP consent information when the plugin is loaded', async () => {
    const h = setup();
    await choose(h, 'accepted');
    expect(h.fake.plugin.resetConsentInfo).not.toHaveBeenCalled();
    await h.ads.clearStoredData();
    expect(h.fake.plugin.resetConsentInfo).toHaveBeenCalledTimes(1);
    expect(h.loadPlugin).toHaveBeenCalledTimes(1);
  });

  it('neither loads the plugin nor resets consent when the plugin was never loaded', async () => {
    const h = setup();
    await expect(h.ads.clearStoredData()).resolves.toBeUndefined();
    expect(h.loadPlugin).not.toHaveBeenCalled();
    expect(h.fake.log).toEqual([]);
  });

  it('waits for a plugin load already in flight, resets consent and gathers none afterwards', async () => {
    const h = setup();
    const load = createDeferred<AdMobModule>();
    h.loadPlugin.mockImplementationOnce(() => load.promise);
    h.ads.afterViewChange('home');
    const choosing = h.ads.setConsent('accepted');
    const clearing = h.ads.clearStoredData();
    await flush();
    expect(h.fake.plugin.resetConsentInfo).not.toHaveBeenCalled();
    load.resolve(h.fake.module);
    await clearing;
    await choosing;
    await flush();
    expect(h.loadPlugin).toHaveBeenCalledTimes(1);
    expect(h.fake.log).toEqual(['resetConsentInfo']);
  });

  it('never opens the consent form when consent information for a flow started before the clear arrives after it', async () => {
    const h = setup();
    const info = holdConsentInfo(h);
    h.ads.afterViewChange('home');
    const choosing = h.ads.setConsent('accepted');
    await flush();
    await h.ads.clearStoredData();
    info.resolve(REQUIRED_INFO);
    await choosing;
    await flush();
    expect(h.fake.plugin.showConsentForm).not.toHaveBeenCalled();
    expect(h.fake.log).toEqual(['requestConsentInfo', 'resetConsentInfo']);
  });

  it('never opens the consent form when that consent information arrives after the clear and dispose before the reload', async () => {
    const h = setup();
    const info = holdConsentInfo(h);
    h.ads.afterViewChange('home');
    const choosing = h.ads.setConsent('declined');
    await flush();
    await h.ads.clearStoredData();
    await h.ads.dispose();
    info.resolve(REQUIRED_INFO);
    await choosing;
    await flush();
    expect(h.fake.plugin.showConsentForm).not.toHaveBeenCalled();
    expect(h.fake.log).toEqual(['requestConsentInfo', 'resetConsentInfo', 'removeBanner']);
  });

  it('never opens the consent form when that consent information arrives after a dispose', async () => {
    const h = setup();
    const info = holdConsentInfo(h);
    h.ads.afterViewChange('home');
    const choosing = h.ads.setConsent('accepted');
    await flush();
    await h.ads.dispose();
    info.resolve(REQUIRED_INFO);
    await choosing;
    await flush();
    expect(h.fake.plugin.showConsentForm).not.toHaveBeenCalled();
    expect(h.fake.log).toEqual(['requestConsentInfo', 'removeBanner']);
  });

  it.each(['resolves', 'rejects'] as const)('resets consent only after a consent form already open %s', async (outcome) => {
    const h = setup();
    h.fake.state.consentInfo = { ...REQUIRED_INFO };
    const form = holdConsentForm(h);
    h.ads.afterViewChange('home');
    const choosing = h.ads.setConsent('accepted');
    await flush();
    expect(h.fake.log).toEqual(['requestConsentInfo', 'showConsentForm']);
    let cleared = false;
    const clearing = h.ads.clearStoredData().then(() => {
      cleared = true;
    });
    await flush();
    expect(h.fake.plugin.resetConsentInfo).not.toHaveBeenCalled();
    expect(cleared).toBe(false);
    if (outcome === 'resolves') {
      form.resolve({ status: AdmobConsentStatus.OBTAINED, canRequestAds: true, privacyOptionsRequirementStatus: 'REQUIRED' });
    } else {
      form.reject(new Error('form failed'));
    }
    await clearing;
    await choosing;
    await flush();
    expect(h.fake.log).toEqual(['requestConsentInfo', 'showConsentForm', 'resetConsentInfo']);
  });

  it('resolves without a reset when a plugin load in flight fails', async () => {
    const h = setup();
    const load = createDeferred<AdMobModule>();
    h.loadPlugin.mockImplementationOnce(() => load.promise);
    const choosing = h.ads.setConsent('accepted');
    const clearing = h.ads.clearStoredData();
    load.reject(new Error('chunk failed'));
    await expect(clearing).resolves.toBeUndefined();
    await choosing;
    expect(h.loadPlugin).toHaveBeenCalledTimes(1);
    expect(h.fake.plugin.resetConsentInfo).not.toHaveBeenCalled();
  });

  it('warns and still resolves when the consent reset fails', async () => {
    const h = setup();
    await choose(h, 'accepted');
    h.fake.plugin.resetConsentInfo.mockRejectedValueOnce(new Error('bridge gone'));
    await expect(h.ads.clearStoredData()).resolves.toBeUndefined();
    expectWarned(h, 'AdMob consent information reset failed');
  });

  it('can be called twice', async () => {
    const h = setup();
    await choose(h, 'accepted');
    await expect(h.ads.clearStoredData()).resolves.toBeUndefined();
    await expect(h.ads.clearStoredData()).resolves.toBeUndefined();
    expect(h.fake.plugin.resetConsentInfo).toHaveBeenCalledTimes(2);
    expect(h.warn).not.toHaveBeenCalled();
  });

  it('still removes the banner and the listeners when disposed after the clear', async () => {
    const h = setup();
    await choose(h, 'accepted');
    reportBannerHeight(h, 56);
    await h.ads.clearStoredData();
    await expect(h.ads.dispose()).resolves.toBeUndefined();
    expect(h.fake.plugin.removeBanner).toHaveBeenCalledTimes(1);
    expect(h.inset()).toBe(0);
    expect(h.fake.listenerCount(BannerAdPluginEvents.SizeChanged)).toBe(0);
  });
});
