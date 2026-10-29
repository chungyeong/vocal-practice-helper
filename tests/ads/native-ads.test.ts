import * as admob from '@capacitor-community/admob';
import { AdmobConsentStatus, BannerAdPluginEvents, BannerAdPosition, BannerAdSize } from '@capacitor-community/admob';
import { createNativeAds, type AdMobModule, type NativeAds, type NativeAdsDeps } from '../../src/ads/native-ads';
import type { AdIds } from '../../src/ads/admob-ids';
import type { AppViewName } from '../../src/ui/app';

// Native app ads (Android, Google AdMob) 2-6 against a fake plugin module that
// mirrors @capacitor-community/admob 8.2.1: hideBanner reports a 0x0 size
// before it resolves, showAppOpen resolves when the ad is dismissed.

const IDS: AdIds = {
  androidAppId: 'ca-app-pub-1111111111111111~2222222222',
  bannerAdUnitId: 'ca-app-pub-1111111111111111/3333333333',
  appOpenAdUnitId: 'ca-app-pub-1111111111111111/4444444444'
};
const HOUR = 60 * 60 * 1000;
const T0 = Date.UTC(2026, 9, 29, 9, 0, 0);
const NON_AD_VIEWS: AppViewName[] = ['launch', 'ad-choice', 'editor', 'warmup-editor', 'practice', 'result-audio', 'result-video'];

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

interface FakeAppOpenAd {
  serial: number;
  loadedAt: number;
}

// Mirrors AppOpenAdPlugin/AppOpenAdManager 8.2.1: a held ad answers every load
// request; a load while one is loading fails; a show (dismissed or failed) drops the ad.
function createFakeAppOpen(clock: { now: number }) {
  const appOpen = {
    held: null as FakeAppOpenAd | null,
    loading: false,
    serial: 0,
    cacheAnswers: 0,
    shown: [] as FakeAppOpenAd[],
    loadGate: null as Deferred<void> | null,
    showGate: null as Deferred<void> | null,
    failNextShow: false,
    holdNextLoad(): Deferred<void> {
      appOpen.loadGate = createDeferred<void>();
      return appOpen.loadGate;
    },
    holdNextShow(): Deferred<void> {
      appOpen.showGate = createDeferred<void>();
      return appOpen.showGate;
    },
    async load(adId: string): Promise<{ adUnitId: string }> {
      if (appOpen.held) {
        appOpen.cacheAnswers += 1;
        return { adUnitId: adId };
      }
      if (appOpen.loading) {
        throw new Error('Failed to load App Open Ad');
      }
      appOpen.loading = true;
      const gate = appOpen.loadGate;
      appOpen.loadGate = null;
      try {
        await gate?.promise;
      } finally {
        appOpen.loading = false;
      }
      appOpen.serial += 1;
      appOpen.held = { serial: appOpen.serial, loadedAt: clock.now };
      return { adUnitId: adId };
    },
    async show(): Promise<void> {
      const ad = appOpen.held;
      if (!ad) {
        throw new Error('App Open Ad is not loaded');
      }
      if (appOpen.failNextShow) {
        appOpen.failNextShow = false;
        appOpen.held = null;
        throw new Error('Failed to show App Open Ad');
      }
      appOpen.shown.push({ ...ad });
      const gate = appOpen.showGate;
      appOpen.showGate = null;
      await gate?.promise;
      appOpen.held = null;
    }
  };
  return appOpen;
}

function createFakeAdMob(clock: { now: number }) {
  const log: string[] = [];
  const appOpen = createFakeAppOpen(clock);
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
    loadAppOpen: vi.fn(async (options: { adId: string }) => { log.push('loadAppOpen'); return appOpen.load(options.adId); }),
    showAppOpen: vi.fn(async () => { log.push('showAppOpen'); return appOpen.show(); }),
    isAppOpenLoaded: vi.fn(async (_options?: { adId?: string }) => ({ value: appOpen.held !== null })),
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
  return { plugin, module, log, emit, state, appOpen, removed, listenerCount: (event: string) => (listeners.get(event) ?? []).length };
}

type FakeAdMob = ReturnType<typeof createFakeAdMob>;

class MemoryStorage {
  readonly values = new Map<string, string>();
  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
  removeItem(key: string): void {
    this.values.delete(key);
  }
}

interface Harness {
  ads: NativeAds;
  fake: FakeAdMob;
  storage: MemoryStorage;
  clock: { now: number };
  insets: number[];
  warn: ReturnType<typeof vi.fn<(message: string, error?: unknown) => void>>;
  privacy: boolean[];
  loadPlugin: ReturnType<typeof vi.fn<() => Promise<AdMobModule>>>;
  inset(): number;
}

function setup(overrides: Partial<NativeAdsDeps> = {}, shared: { fake?: FakeAdMob; storage?: MemoryStorage; clock?: { now: number } } = {}): Harness {
  const clock = shared.clock ?? { now: T0 };
  const fake = shared.fake ?? createFakeAdMob(clock);
  const storage = shared.storage ?? new MemoryStorage();
  const insets: number[] = [];
  const privacy: boolean[] = [];
  const warn = vi.fn<(message: string, error?: unknown) => void>();
  const loadPlugin = vi.fn<() => Promise<AdMobModule>>(async () => fake.module);
  const ads = createNativeAds({
    loadPlugin,
    ids: IDS,
    storage,
    now: () => clock.now,
    setInset: (px) => insets.push(px),
    onPrivacyOptionsRequired: (required) => privacy.push(required),
    warn,
    firstSession: false,
    ...overrides
  });
  return { ads, fake, storage, clock, insets, warn, privacy, loadPlugin, inset: () => insets.at(-1) ?? 0 };
}

async function choose(h: Harness, consent: 'accepted' | 'declined', view: AppViewName = 'home'): Promise<void> {
  h.ads.afterViewChange(view);
  await h.ads.setConsent(consent);
  await flush();
}

async function returnFromBackground(h: Harness): Promise<void> {
  h.ads.onBackground();
  h.ads.onForeground();
  await flush();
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
    await returnFromBackground(h);
    h.ads.setDialogOpen(false);
    expect(h.loadPlugin).not.toHaveBeenCalled();
    expect(h.fake.log).toEqual([]);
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
    expect(h.fake.log.indexOf('loadAppOpen')).toBeGreaterThan(consentIndex);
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
    await returnFromBackground(h);
    expect(h.fake.plugin.showBanner).not.toHaveBeenCalled();
    expect(h.fake.plugin.loadAppOpen).not.toHaveBeenCalled();
    expect(h.fake.plugin.showAppOpen).not.toHaveBeenCalled();
  });

  it('requests nothing while UMP reports canRequestAds false', async () => {
    const h = setup();
    h.fake.state.consentInfo = { status: AdmobConsentStatus.OBTAINED, canRequestAds: false, privacyOptionsRequirementStatus: 'NOT_REQUIRED' };
    await choose(h, 'accepted');
    h.ads.afterViewChange('settings');
    await returnFromBackground(h);
    expect(h.fake.plugin.showBanner).not.toHaveBeenCalled();
    expect(h.fake.plugin.loadAppOpen).not.toHaveBeenCalled();
  });

  it('requests a banner and an app open ad once UMP reports canRequestAds', async () => {
    const h = setup();
    await choose(h, 'accepted');
    expect(h.fake.plugin.showBanner).toHaveBeenCalledTimes(1);
    expect(h.fake.plugin.loadAppOpen).toHaveBeenCalledTimes(1);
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
    expect(h.fake.plugin.loadAppOpen).not.toHaveBeenCalled();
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
    h.ads.afterViewChange('settings');
    await returnFromBackground(h);
    expect(h.fake.plugin.showBanner).toHaveBeenCalledTimes(1);
    expect(h.fake.plugin.showAppOpen).not.toHaveBeenCalled();
  });

  it('never opens the consent form for a choice rolled back to unknown while its consent information was pending', async () => {
    const h = setup();
    const info = holdConsentInfo(h);
    h.ads.afterViewChange('settings');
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
    h.ads.afterViewChange('settings');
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
    h.ads.afterViewChange('settings');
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
    h.ads.afterViewChange('settings');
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

  it.each(['home', 'settings'] as const)('shows the banner on %s', async (view) => {
    const h = setup();
    await choose(h, 'accepted', view);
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

  it('keeps the banner when navigating between Home and Settings', async () => {
    const h = setup();
    await choose(h, 'accepted');
    h.ads.beforeViewChange('settings');
    h.ads.afterViewChange('settings');
    h.ads.beforeViewChange('home');
    h.ads.afterViewChange('home');
    await flush();
    expect(h.fake.plugin.hideBanner).not.toHaveBeenCalled();
    expect(h.fake.plugin.showBanner).toHaveBeenCalledTimes(1);
    expect(h.fake.plugin.resumeBanner).not.toHaveBeenCalled();
  });

  it('shows the hidden banner again on returning to Home or Settings', async () => {
    const h = setup();
    await choose(h, 'accepted');
    h.ads.beforeViewChange('editor');
    h.ads.afterViewChange('editor');
    await flush();
    h.ads.afterViewChange('settings');
    await flush();
    expect(h.fake.plugin.resumeBanner).toHaveBeenCalledTimes(1);
    expect(h.fake.plugin.showBanner).toHaveBeenCalledTimes(1);
  });

  it('hides the banner while a confirmation dialog is open and shows it again when it closes', async () => {
    const h = setup();
    await choose(h, 'accepted', 'settings');
    h.ads.setDialogOpen(true);
    expect(h.fake.plugin.hideBanner).toHaveBeenCalledTimes(1);
    await flush();
    h.ads.setDialogOpen(false);
    await flush();
    expect(h.fake.plugin.resumeBanner).toHaveBeenCalledTimes(1);
  });

  it('does not show the banner when a dialog closes off Home and Settings', async () => {
    const h = setup();
    await choose(h, 'accepted');
    h.ads.setDialogOpen(true);
    await flush();
    h.ads.beforeViewChange('practice');
    h.ads.afterViewChange('practice');
    h.ads.setDialogOpen(false);
    await flush();
    expect(h.fake.plugin.resumeBanner).not.toHaveBeenCalled();
  });

  it('does not show the banner on returning to Home while a dialog is still open', async () => {
    const h = setup();
    await choose(h, 'accepted', 'practice');
    h.ads.setDialogOpen(true);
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

describe('native ads: app open (items 4, 5)', () => {
  async function readyWithLoadedAd(overrides: Partial<NativeAdsDeps> = {}): Promise<Harness> {
    const h = setup(overrides);
    await choose(h, 'accepted');
    return h;
  }

  it('preloads one app open ad after a personalised choice', async () => {
    const h = await readyWithLoadedAd();
    expect(h.fake.plugin.loadAppOpen).toHaveBeenCalledTimes(1);
    expect(h.fake.plugin.loadAppOpen.mock.calls[0]?.[0]).toEqual({ adId: IDS.appOpenAdUnitId });
    expect(h.fake.appOpen.held).toEqual({ serial: 1, loadedAt: T0 });
  });

  it('neither requests nor shows an app open ad for a non-personalised choice', async () => {
    const h = setup();
    await choose(h, 'declined');
    await returnFromBackground(h);
    expect(h.fake.plugin.loadAppOpen).not.toHaveBeenCalled();
    expect(h.fake.plugin.showAppOpen).not.toHaveBeenCalled();
  });

  it('shows the preloaded ad when the app returns from the background to Home', async () => {
    const h = await readyWithLoadedAd();
    h.clock.now = T0 + HOUR;
    await returnFromBackground(h);
    expect(h.fake.appOpen.shown).toEqual([{ serial: 1, loadedAt: T0 }]);
  });

  it('shows the preloaded ad when the app returns from the background to Settings', async () => {
    const h = await readyWithLoadedAd();
    h.ads.afterViewChange('settings');
    await returnFromBackground(h);
    expect(h.fake.appOpen.shown).toEqual([{ serial: 1, loadedAt: T0 }]);
  });

  it('never shows on a foreground without a preceding background (cold start)', async () => {
    const h = await readyWithLoadedAd();
    h.ads.onForeground();
    await flush();
    expect(h.fake.plugin.showAppOpen).not.toHaveBeenCalled();
  });

  it.each(NON_AD_VIEWS)('never shows when the app returns to %s', async (view) => {
    const h = await readyWithLoadedAd();
    h.ads.beforeViewChange(view);
    h.ads.afterViewChange(view);
    await returnFromBackground(h);
    expect(h.fake.plugin.showAppOpen).not.toHaveBeenCalled();
  });

  it('never shows after startup fails and the app leaves Home for a non-ad view', async () => {
    const h = await readyWithLoadedAd();
    h.ads.beforeViewChange('launch');
    await returnFromBackground(h);
    h.clock.now = T0 + HOUR;
    await returnFromBackground(h);
    expect(h.fake.plugin.showAppOpen).not.toHaveBeenCalled();
    expect(h.fake.plugin.hideBanner).toHaveBeenCalledTimes(1);
  });

  it('never shows after startup fails and the controller is disposed', async () => {
    const h = await readyWithLoadedAd();
    await h.ads.dispose();
    await returnFromBackground(h);
    h.ads.afterViewChange('home');
    await returnFromBackground(h);
    expect(h.fake.plugin.showAppOpen).not.toHaveBeenCalled();
    expect(h.fake.plugin.showBanner).toHaveBeenCalledTimes(1);
  });

  it('never shows in the app session in which the choice was first made', async () => {
    const h = await readyWithLoadedAd({ firstSession: true });
    await returnFromBackground(h);
    expect(h.fake.plugin.showAppOpen).not.toHaveBeenCalled();
  });

  it('never shows a previously loaded ad after the choice changes to non-personalised', async () => {
    const h = await readyWithLoadedAd();
    await h.ads.setConsent('declined');
    await flush();
    await returnFromBackground(h);
    expect(h.fake.plugin.showAppOpen).not.toHaveBeenCalled();
  });

  it('never shows the held ad again, nor re-stamps it, after a switch to non-personalised and back', async () => {
    const h = await readyWithLoadedAd();
    await h.ads.setConsent('declined');
    await flush();
    h.clock.now = T0 + HOUR;
    await h.ads.setConsent('accepted');
    await flush();
    await returnFromBackground(h);
    h.clock.now = T0 + 5 * HOUR;
    await returnFromBackground(h);
    expect(h.fake.plugin.showAppOpen).not.toHaveBeenCalled();
    expect(h.fake.appOpen.cacheAnswers).toBe(0);
  });

  it('never shows an ad that was still loading when the choice changed to non-personalised', async () => {
    const h = setup();
    const load = h.fake.appOpen.holdNextLoad();
    await choose(h, 'accepted');
    await h.ads.setConsent('declined');
    load.resolve();
    await flush();
    await h.ads.setConsent('accepted');
    await flush();
    await returnFromBackground(h);
    expect(h.fake.plugin.showAppOpen).not.toHaveBeenCalled();
  });

  it('after a page reload, never shows an ad that was still loading when the choice changed', async () => {
    const before = setup();
    const load = before.fake.appOpen.holdNextLoad();
    await choose(before, 'accepted');
    await before.ads.setConsent('declined');
    load.resolve();
    await flush();
    await before.ads.dispose();
    const reloaded = setup({}, { fake: before.fake, storage: before.storage, clock: before.clock });
    await choose(reloaded, 'accepted');
    await returnFromBackground(reloaded);
    expect(before.fake.plugin.showAppOpen).not.toHaveBeenCalled();
  });

  it('loads normally after a switch back when no ad was held or loading', async () => {
    const h = setup();
    h.fake.plugin.loadAppOpen.mockRejectedValueOnce(new Error('No fill'));
    await choose(h, 'accepted');
    await h.ads.setConsent('declined');
    await flush();
    await h.ads.setConsent('accepted');
    await flush();
    await returnFromBackground(h);
    expect(h.fake.appOpen.shown).toEqual([{ serial: 1, loadedAt: T0 }]);
  });

  it('shows at most once every 4 hours and preloads again after each show', async () => {
    const h = await readyWithLoadedAd();
    await returnFromBackground(h);
    expect(h.fake.plugin.showAppOpen).toHaveBeenCalledTimes(1);
    expect(h.fake.plugin.loadAppOpen).toHaveBeenCalledTimes(2);
    expect(h.fake.appOpen.held).toEqual({ serial: 2, loadedAt: T0 });
    h.clock.now = T0 + 4 * HOUR - 1;
    await returnFromBackground(h);
    expect(h.fake.plugin.showAppOpen).toHaveBeenCalledTimes(1);
    h.clock.now = T0 + 4 * HOUR;
    await returnFromBackground(h);
    expect(h.fake.appOpen.shown).toEqual([{ serial: 1, loadedAt: T0 }, { serial: 2, loadedAt: T0 }]);
  });

  it('keeps the last show time in storage so the cap survives an app restart', async () => {
    const first = await readyWithLoadedAd();
    await returnFromBackground(first);
    expect(first.fake.plugin.showAppOpen).toHaveBeenCalledTimes(1);
    expect([...first.storage.values.values()]).toContain(String(T0));

    const clock = { now: T0 + 3 * HOUR };
    const restarted = setup({}, { storage: first.storage, clock });
    await choose(restarted, 'accepted');
    clock.now = T0 + 4 * HOUR - 1;
    await returnFromBackground(restarted);
    expect(restarted.fake.plugin.showAppOpen).not.toHaveBeenCalled();
    clock.now = T0 + 4 * HOUR;
    await returnFromBackground(restarted);
    expect(restarted.fake.appOpen.shown).toEqual([{ serial: 1, loadedAt: T0 + 3 * HOUR }]);
  });

  it('shows an ad loaded exactly 4 hours earlier', async () => {
    const h = await readyWithLoadedAd();
    h.clock.now = T0 + 4 * HOUR;
    await returnFromBackground(h);
    expect(h.fake.appOpen.shown).toEqual([{ serial: 1, loadedAt: T0 }]);
  });

  it('never shows an ad loaded more than 4 hours earlier, and no app open ad for the rest of the process', async () => {
    const h = await readyWithLoadedAd();
    h.clock.now = T0 + 4 * HOUR + 1;
    await returnFromBackground(h);
    h.clock.now = T0 + 4 * HOUR + 2;
    await returnFromBackground(h);
    h.clock.now = T0 + 20 * HOUR;
    await returnFromBackground(h);
    expect(h.fake.plugin.showAppOpen).not.toHaveBeenCalled();
    expect(h.fake.appOpen.cacheAnswers).toBe(0);
    expect(h.fake.plugin.isAppOpenLoaded).toHaveBeenCalledTimes(1);
    await h.ads.setConsent('accepted');
    await flush();
    await returnFromBackground(h);
    expect(h.fake.plugin.showAppOpen).not.toHaveBeenCalled();
  });

  it('after a page reload, keeps the first load time of the ad the plugin still holds', async () => {
    const before = await readyWithLoadedAd();
    await before.ads.dispose();
    before.clock.now = T0 + 3 * HOUR;
    const reloaded = setup({}, { fake: before.fake, storage: before.storage, clock: before.clock });
    await choose(reloaded, 'accepted');
    expect(before.fake.appOpen.cacheAnswers).toBe(0);
    await returnFromBackground(reloaded);
    expect(before.fake.appOpen.shown).toEqual([{ serial: 1, loadedAt: T0 }]);
  });

  it('after a page reload, never shows a held ad that is more than 4 hours old', async () => {
    const before = await readyWithLoadedAd();
    await before.ads.dispose();
    before.clock.now = T0 + 3 * HOUR;
    const reloaded = setup({}, { fake: before.fake, storage: before.storage, clock: before.clock });
    await choose(reloaded, 'accepted');
    before.clock.now = T0 + 4 * HOUR + 1;
    await returnFromBackground(reloaded);
    expect(before.fake.plugin.showAppOpen).not.toHaveBeenCalled();
  });

  it('after a page reload, never shows a held ad whose load time is unknown', async () => {
    const fake = createFakeAdMob({ now: T0 });
    fake.appOpen.held = { serial: 7, loadedAt: T0 - HOUR };
    const h = setup({}, { fake });
    await choose(h, 'accepted');
    await returnFromBackground(h);
    expect(fake.plugin.showAppOpen).not.toHaveBeenCalled();
    expect(fake.plugin.loadAppOpen).not.toHaveBeenCalled();
  });

  it('after a page reload, never shows a held ad that was retired before the reload', async () => {
    const before = await readyWithLoadedAd();
    await before.ads.setConsent('declined');
    await flush();
    await before.ads.dispose();
    const reloaded = setup({}, { fake: before.fake, storage: before.storage, clock: before.clock });
    await choose(reloaded, 'accepted');
    await returnFromBackground(reloaded);
    expect(before.fake.plugin.showAppOpen).not.toHaveBeenCalled();
  });

  it('loads a fresh ad after an app restart even when the previous process left a load time', async () => {
    const first = await readyWithLoadedAd();
    const clock = { now: T0 + 6 * HOUR };
    const restarted = setup({}, { storage: first.storage, clock });
    await choose(restarted, 'accepted');
    await returnFromBackground(restarted);
    expect(restarted.fake.appOpen.shown).toEqual([{ serial: 1, loadedAt: T0 + 6 * HOUR }]);
  });

  it('shows nothing when no ad is loaded at the return, and not later in the same foreground period', async () => {
    const h = setup();
    const load = h.fake.appOpen.holdNextLoad();
    await choose(h, 'accepted');
    await returnFromBackground(h);
    h.clock.now = T0 + HOUR;
    load.resolve();
    await flush();
    h.ads.afterViewChange('settings');
    h.ads.afterViewChange('home');
    h.ads.onForeground();
    await flush();
    expect(h.fake.plugin.showAppOpen).not.toHaveBeenCalled();
    await returnFromBackground(h);
    expect(h.fake.appOpen.shown).toEqual([{ serial: 1, loadedAt: T0 + HOUR }]);
  });

  it('does not trigger another ad on returning from the app open ad itself', async () => {
    const h = await readyWithLoadedAd();
    const shown = h.fake.appOpen.holdNextShow();
    await returnFromBackground(h);
    await returnFromBackground(h);
    shown.resolve();
    await flush();
    await returnFromBackground(h);
    expect(h.fake.plugin.showAppOpen).toHaveBeenCalledTimes(1);
  });

  it('does not preload while the app open ad is on screen', async () => {
    const h = await readyWithLoadedAd();
    const shown = h.fake.appOpen.holdNextShow();
    await returnFromBackground(h);
    await h.ads.setConsent('accepted');
    await flush();
    expect(h.fake.plugin.loadAppOpen).toHaveBeenCalledTimes(1);
    expect(h.fake.plugin.isAppOpenLoaded).toHaveBeenCalledTimes(1);
    expect(h.fake.appOpen.cacheAnswers).toBe(0);
    shown.resolve();
    await flush();
    expect(h.fake.plugin.loadAppOpen).toHaveBeenCalledTimes(2);
    expect(h.fake.appOpen.held).toEqual({ serial: 2, loadedAt: T0 });
  });

  it('does not show on returning from a banner click', async () => {
    const h = await readyWithLoadedAd();
    h.fake.emit(BannerAdPluginEvents.Opened);
    await returnFromBackground(h);
    expect(h.fake.plugin.showAppOpen).not.toHaveBeenCalled();
    await returnFromBackground(h);
    expect(h.fake.plugin.showAppOpen).toHaveBeenCalledTimes(1);
  });

  it('does not show on returning to the open privacy options form', async () => {
    const form = createDeferred<void>();
    const h = await readyWithLoadedAd();
    h.fake.plugin.showPrivacyOptionsForm.mockImplementationOnce(() => form.promise);
    const opening = h.ads.openPrivacyOptions();
    await flush();
    await returnFromBackground(h);
    expect(h.fake.plugin.showAppOpen).not.toHaveBeenCalled();
    form.resolve();
    await opening;
  });

  it('does not show on returning to the open consent form', async () => {
    const form = createDeferred<FakeConsentInfo>();
    const h = await readyWithLoadedAd();
    h.fake.state.consentInfo = { status: AdmobConsentStatus.REQUIRED, canRequestAds: true, privacyOptionsRequirementStatus: 'REQUIRED' };
    h.fake.plugin.showConsentForm.mockImplementationOnce(() => form.promise);
    const choosing = h.ads.setConsent('accepted');
    await flush();
    expect(h.fake.plugin.showConsentForm).toHaveBeenCalledTimes(1);
    await returnFromBackground(h);
    expect(h.fake.plugin.showAppOpen).not.toHaveBeenCalled();
    form.resolve({ status: AdmobConsentStatus.OBTAINED, canRequestAds: true, privacyOptionsRequirementStatus: 'REQUIRED' });
    await choosing;
  });

  it('shows nothing before the choice', async () => {
    const h = setup();
    h.ads.afterViewChange('home');
    await h.ads.setConsent('unknown');
    await returnFromBackground(h);
    expect(h.fake.plugin.showAppOpen).not.toHaveBeenCalled();
    expect(h.loadPlugin).not.toHaveBeenCalled();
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
    h.ads.afterViewChange('settings');
    h.ads.afterViewChange('home');
    await returnFromBackground(h);
    expect(h.fake.plugin.showBanner).toHaveBeenCalledTimes(1);
    expect(h.fake.plugin.resumeBanner).not.toHaveBeenCalled();
    expect(h.fake.plugin.loadAppOpen).toHaveBeenCalledTimes(1);
    expect(h.fake.plugin.showAppOpen).not.toHaveBeenCalled();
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
    await returnFromBackground(h);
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
    expect(h.fake.plugin.loadAppOpen).not.toHaveBeenCalled();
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
    h.ads.afterViewChange('settings');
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

  it('warns and neither loads nor shows when the plugin cannot say whether it holds an app open ad', async () => {
    const h = setup();
    h.fake.plugin.isAppOpenLoaded.mockRejectedValueOnce(new Error('bridge gone'));
    await choose(h, 'accepted');
    await returnFromBackground(h);
    expectWarned(h, 'AdMob app open load check failed');
    expect(h.fake.plugin.loadAppOpen).not.toHaveBeenCalled();
    expect(h.fake.plugin.showAppOpen).not.toHaveBeenCalled();
  });

  it('warns and still shows the ad in this page when its load time cannot be kept', async () => {
    const memory = new MemoryStorage();
    const storage = {
      getItem: (key: string) => memory.getItem(key),
      setItem: (key: string, value: string) => {
        if (key.includes('loaded-at')) {
          throw new Error('quota');
        }
        memory.setItem(key, value);
      },
      removeItem: (key: string) => memory.removeItem(key)
    };
    const h = setup({ storage });
    await choose(h, 'accepted');
    await returnFromBackground(h);
    expectWarned(h, 'AdMob app open load time could not be kept');
    expect(h.fake.appOpen.shown).toEqual([{ serial: 1, loadedAt: T0 }]);
  });

  it('warns and never shows a held ad when its load time cannot be read after a reload', async () => {
    const fake = createFakeAdMob({ now: T0 });
    fake.appOpen.held = { serial: 3, loadedAt: T0 };
    const storage = {
      getItem: (key: string) => {
        if (key.includes('loaded-at')) {
          throw new Error('denied');
        }
        return null;
      },
      setItem: () => undefined,
      removeItem: () => undefined
    };
    const h = setup({ storage }, { fake });
    await choose(h, 'accepted');
    await returnFromBackground(h);
    expectWarned(h, 'AdMob app open load time could not be read');
    expect(fake.plugin.showAppOpen).not.toHaveBeenCalled();
  });

  it('warns and shows nothing when the app open ad fails to load', async () => {
    const h = setup();
    h.fake.plugin.loadAppOpen.mockRejectedValueOnce(new Error('No fill'));
    await choose(h, 'accepted');
    await returnFromBackground(h);
    expectWarned(h, 'AdMob app open load failed');
    expect(h.fake.plugin.showAppOpen).not.toHaveBeenCalled();
  });

  it('warns and preloads again when the app open ad fails to show', async () => {
    const h = setup();
    h.fake.appOpen.failNextShow = true;
    await choose(h, 'accepted');
    await returnFromBackground(h);
    expectWarned(h, 'AdMob app open show failed');
    expect(h.fake.plugin.loadAppOpen).toHaveBeenCalledTimes(2);
  });

  it('warns and shows nothing when the last show time cannot be read', async () => {
    const storage = { getItem: () => { throw new Error('denied'); }, setItem: () => undefined, removeItem: () => undefined };
    const h = setup({ storage });
    await choose(h, 'accepted');
    await returnFromBackground(h);
    expectWarned(h, 'AdMob app open skipped: the last show time could not be read');
    expect(h.fake.plugin.showAppOpen).not.toHaveBeenCalled();
  });

  it('warns and shows nothing when the show time cannot be kept', async () => {
    const storage = { getItem: () => null, setItem: () => { throw new Error('quota'); }, removeItem: () => undefined };
    const h = setup({ storage });
    await choose(h, 'accepted');
    await returnFromBackground(h);
    expectWarned(h, 'AdMob app open skipped: the show time could not be kept');
    expect(h.fake.plugin.showAppOpen).not.toHaveBeenCalled();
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
    h.ads.afterViewChange('settings');
    await returnFromBackground(h);
    expect(h.fake.plugin.showBanner).toHaveBeenCalledTimes(1);
    expect(h.fake.plugin.showAppOpen).not.toHaveBeenCalled();
  });

  it('resolves without plugin calls when the plugin was never loaded', async () => {
    const h = setup();
    await expect(h.ads.dispose()).resolves.toBeUndefined();
    expect(h.loadPlugin).not.toHaveBeenCalled();
    expect(h.fake.log).toEqual([]);
  });
});

describe('native ads: delete all local data (item 11)', () => {
  const LAST_SHOWN_KEY = 'vocal-practice-helper:app-open-last-shown';
  const LOADED_AT_KEY = 'vocal-practice-helper:app-open-loaded-at';

  function watchWrites(h: Harness): ReturnType<typeof vi.spyOn> {
    return vi.spyOn(h.storage, 'setItem');
  }

  it('removes both app open timestamps and leaves other keys alone', async () => {
    const h = setup();
    h.storage.setItem(LAST_SHOWN_KEY, String(T0));
    h.storage.setItem(LOADED_AT_KEY, String(T0));
    h.storage.setItem('vocal-practice-helper:other', 'kept');
    await expect(h.ads.clearStoredData()).resolves.toBeUndefined();
    expect(h.storage.getItem(LAST_SHOWN_KEY)).toBeNull();
    expect(h.storage.getItem(LOADED_AT_KEY)).toBeNull();
    expect(h.storage.getItem('vocal-practice-helper:other')).toBe('kept');
  });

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
    h.storage.setItem(LOADED_AT_KEY, String(T0));
    await expect(h.ads.clearStoredData()).resolves.toBeUndefined();
    expect(h.loadPlugin).not.toHaveBeenCalled();
    expect(h.fake.log).toEqual([]);
    expect(h.storage.getItem(LOADED_AT_KEY)).toBeNull();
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
    h.ads.afterViewChange('settings');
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
    h.ads.afterViewChange('settings');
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
    h.ads.afterViewChange('settings');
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
    h.ads.afterViewChange('settings');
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
    expect(h.storage.getItem(LOADED_AT_KEY)).toBeNull();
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

  it('does not keep the load time of an app open ad whose load resolves after the clear', async () => {
    const h = setup();
    const load = h.fake.appOpen.holdNextLoad();
    await choose(h, 'accepted');
    const writes = watchWrites(h);
    await h.ads.clearStoredData();
    load.resolve();
    await flush();
    expect(h.fake.appOpen.held).not.toBeNull();
    expect(writes).not.toHaveBeenCalled();
    expect(h.storage.getItem(LOADED_AT_KEY)).toBeNull();
  });

  it('neither shows an app open ad nor keeps a show time after the clear', async () => {
    const h = setup();
    await choose(h, 'accepted');
    const writes = watchWrites(h);
    await h.ads.clearStoredData();
    await returnFromBackground(h);
    expect(h.fake.plugin.showAppOpen).not.toHaveBeenCalled();
    expect(writes).not.toHaveBeenCalled();
    expect(h.storage.getItem(LAST_SHOWN_KEY)).toBeNull();
  });

  it('neither preloads nor keeps a load time when an ad shown before the clear is dismissed after it', async () => {
    const h = setup();
    await choose(h, 'accepted');
    const shown = h.fake.appOpen.holdNextShow();
    await returnFromBackground(h);
    expect(h.fake.plugin.showAppOpen).toHaveBeenCalledTimes(1);
    const writes = watchWrites(h);
    await h.ads.clearStoredData();
    shown.resolve();
    await flush();
    expect(h.fake.plugin.loadAppOpen).toHaveBeenCalledTimes(1);
    expect(writes).not.toHaveBeenCalled();
    expect(h.storage.getItem(LAST_SHOWN_KEY)).toBeNull();
  });

  it.each(['declined', 'unknown'] as const)('keeps nothing when the choice changes to %s after the clear', async (consent) => {
    const h = setup();
    await choose(h, 'accepted');
    const writes = watchWrites(h);
    await h.ads.clearStoredData();
    await h.ads.setConsent(consent);
    await flush();
    expect(writes).not.toHaveBeenCalled();
    expect(h.storage.getItem(LOADED_AT_KEY)).toBeNull();
  });

  it('warns and still resolves when the consent reset fails', async () => {
    const h = setup();
    await choose(h, 'accepted');
    h.storage.setItem(LAST_SHOWN_KEY, String(T0));
    h.fake.plugin.resetConsentInfo.mockRejectedValueOnce(new Error('bridge gone'));
    await expect(h.ads.clearStoredData()).resolves.toBeUndefined();
    expectWarned(h, 'AdMob consent information reset failed');
    expect(h.storage.getItem(LAST_SHOWN_KEY)).toBeNull();
    expect(h.storage.getItem(LOADED_AT_KEY)).toBeNull();
  });

  it('warns and still resets consent when the timestamps cannot be removed', async () => {
    const storage = {
      getItem: () => null,
      setItem: () => undefined,
      removeItem: () => { throw new Error('denied'); }
    };
    const h = setup({ storage });
    await choose(h, 'accepted');
    await expect(h.ads.clearStoredData()).resolves.toBeUndefined();
    expectWarned(h, 'AdMob app open times could not be removed');
    expect(h.fake.plugin.resetConsentInfo).toHaveBeenCalledTimes(1);
  });

  it('can be called twice', async () => {
    const h = setup();
    await choose(h, 'accepted');
    const writes = watchWrites(h);
    await expect(h.ads.clearStoredData()).resolves.toBeUndefined();
    h.storage.setItem(LAST_SHOWN_KEY, String(T0));
    writes.mockClear();
    await expect(h.ads.clearStoredData()).resolves.toBeUndefined();
    expect(h.storage.getItem(LAST_SHOWN_KEY)).toBeNull();
    expect(h.fake.plugin.resetConsentInfo).toHaveBeenCalledTimes(2);
    expect(writes).not.toHaveBeenCalled();
    expect(h.warn).not.toHaveBeenCalled();
  });

  it('still removes the banner and the listeners when disposed after the clear', async () => {
    const h = setup();
    await choose(h, 'accepted');
    reportBannerHeight(h, 56);
    const writes = watchWrites(h);
    await h.ads.clearStoredData();
    await expect(h.ads.dispose()).resolves.toBeUndefined();
    expect(h.fake.plugin.removeBanner).toHaveBeenCalledTimes(1);
    expect(h.inset()).toBe(0);
    expect(h.fake.listenerCount(BannerAdPluginEvents.SizeChanged)).toBe(0);
    expect(writes).not.toHaveBeenCalled();
    expect(h.storage.getItem(LOADED_AT_KEY)).toBeNull();
  });
});
