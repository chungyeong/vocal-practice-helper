import type { PluginListenerHandle } from '@capacitor/core';
import type { AdConsent } from '../storage/local-store';
import type { AppViewName } from '../ui/app';
import type { AdIds } from './admob-ids';

// Type-only: the Android path loads the plugin with a dynamic import, so the
// web entry chunk never contains it. Enum values come from the loaded module.
export type AdMobModule = typeof import('@capacitor-community/admob');
type AdMobPlugin = AdMobModule['AdMob'];
type ConsentInfo = Awaited<ReturnType<AdMobPlugin['requestConsentInfo']>>;

export interface NativeAdsDeps {
  loadPlugin(): Promise<AdMobModule>;
  ids: AdIds;
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  now(): number;
  setInset(px: number): void;
  onPrivacyOptionsRequired(required: boolean): void;
  warn(message: string, error?: unknown): void;
  firstSession: boolean;
}

export interface NativeAds {
  setConsent(consent: AdConsent): Promise<void>;
  beforeViewChange(next: AppViewName): void;
  afterViewChange(view: AppViewName): void;
  setDialogOpen(open: boolean): void;
  onForeground(): void;
  onBackground(): void;
  openPrivacyOptions(): Promise<void>;
  clearStoredData(): Promise<void>;
  dispose(): Promise<void>;
}

const APP_OPEN_INTERVAL_MS = 4 * 60 * 60 * 1000;
const APP_OPEN_LAST_SHOWN_KEY = 'vocal-practice-helper:app-open-last-shown';
// First load time of the app open ad the plugin holds; it outlives a page reload like the plugin's cache does.
const APP_OPEN_LOADED_AT_KEY = 'vocal-practice-helper:app-open-loaded-at';
const APP_OPEN_RETIRED = 'retired';
const AD_VIEWS: ReadonlySet<AppViewName> = new Set<AppViewName>(['home', 'settings']);
// The plugin's PrivacyOptionsRequirementStatus enum is not exported from its
// entry point; the native side sends the UMP status name.
const PRIVACY_OPTIONS_REQUIRED: string = 'REQUIRED';

type BannerState = 'none' | 'shown' | 'hidden';

class NativeAdsController implements NativeAds {
  private modulePromise: Promise<AdMobModule | null> | null = null;
  private module: AdMobModule | null = null;
  private initPromise: Promise<boolean> | null = null;
  private listeners: PluginListenerHandle[] = [];
  private consent: AdConsent = 'unknown';
  private generation = 0;
  private canRequestAds = false;
  private disposed = false;
  private onAdView = false;
  private dialogOpen = false;
  private banner: BannerState = 'none';
  private bannerNpa = false;
  // First load time of the ad the plugin holds, or null when it holds none.
  private appOpenHeldSince: number | null = null;
  // The plugin answers every load with the ad it holds, so a held ad that must never be
  // shown blocks app open ads for the rest of the process (Native app ads 4).
  private appOpenRetired = false;
  private appOpenLoading = false;
  private backgrounded = false;
  private bannerClicked = false;
  private formOpen = false;
  // The consent form call in flight, so delete all local data can let it settle before the reset (Native app ads 11).
  private consentForm: Promise<ConsentInfo> | null = null;
  // Set by delete all local data: from then on nothing is written to storage in this page (Native app ads 11).
  private storageCleared = false;

  constructor(private readonly deps: NativeAdsDeps) {}

  async setConsent(consent: AdConsent): Promise<void> {
    if (this.disposed) {
      return;
    }
    const generation = ++this.generation;
    this.consent = consent;
    if (consent !== 'accepted') {
      this.retireAppOpenIfHeld();
    }
    if (consent === 'unknown') {
      this.stopAds();
      return;
    }
    const mod = await this.loadModule();
    if (!mod || !this.isCurrent(generation)) {
      return;
    }
    const info = await this.gatherConsent(mod, generation);
    if (this.isCurrent(generation)) {
      await this.applyConsentInfo(mod, info, generation);
    }
  }

  beforeViewChange(next: AppViewName): void {
    if (!AD_VIEWS.has(next)) {
      this.onAdView = false;
      this.syncBanner();
    }
  }

  afterViewChange(view: AppViewName): void {
    this.onAdView = AD_VIEWS.has(view);
    this.syncBanner();
  }

  setDialogOpen(open: boolean): void {
    this.dialogOpen = open;
    this.syncBanner();
  }

  onBackground(): void {
    this.backgrounded = true;
  }

  onForeground(): void {
    if (!this.backgrounded) {
      return;
    }
    this.backgrounded = false;
    // A return from a banner click, or from a link opened inside a consent or privacy options form, does not count.
    const causedByAd = this.bannerClicked || this.formOpen;
    this.bannerClicked = false;
    if (!causedByAd) {
      this.maybeShowAppOpen();
    }
  }

  async openPrivacyOptions(): Promise<void> {
    const mod = this.module;
    if (!mod || this.disposed) {
      this.deps.warn('AdMob privacy options form unavailable: the SDK has not been set up');
      return;
    }
    const generation = this.generation;
    this.formOpen = true;
    try {
      await mod.AdMob.showPrivacyOptionsForm();
    } catch (error) {
      this.deps.warn('AdMob privacy options form failed', error);
    } finally {
      this.formOpen = false;
    }
    if (!this.isCurrent(generation)) {
      return;
    }
    const info = await this.requestConsentInfo(mod);
    if (this.isCurrent(generation)) {
      await this.applyConsentInfo(mod, info, generation);
    }
  }

  // Never loads the plugin for this: once a choice is made the plugin is loaded in every app process.
  async clearStoredData(): Promise<void> {
    this.storageCleared = true;
    // A consent flow still in progress would gather consent again after the reset.
    this.generation += 1;
    try {
      this.deps.storage.removeItem(APP_OPEN_LAST_SHOWN_KEY);
      this.deps.storage.removeItem(APP_OPEN_LOADED_AT_KEY);
    } catch (error) {
      this.deps.warn('AdMob app open times could not be removed', error);
    }
    const mod = this.module ?? (await this.modulePromise);
    if (!mod) {
      return;
    }
    // A consent form already open finishes first, so the reset is the last consent write.
    if (this.consentForm) {
      await Promise.allSettled([this.consentForm]);
    }
    try {
      await mod.AdMob.resetConsentInfo();
    } catch (error) {
      this.deps.warn('AdMob consent information reset failed', error);
    }
  }

  async dispose(): Promise<void> {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.generation += 1;
    this.canRequestAds = false;
    const mod = this.module;
    if (!mod) {
      return;
    }
    await this.removeBanner(mod);
    const listeners = this.listeners.splice(0);
    await Promise.all(listeners.map((listener) => listener.remove().catch((error: unknown) => {
      this.deps.warn('AdMob listener removal failed', error);
    })));
  }

  private isCurrent(generation: number): boolean {
    return generation === this.generation && !this.disposed;
  }

  private loadModule(): Promise<AdMobModule | null> {
    this.modulePromise ??= this.deps.loadPlugin().then(
      async (mod) => {
        if (!(await this.registerListeners(mod))) {
          return null;
        }
        this.module = mod;
        return mod;
      },
      (error: unknown) => {
        this.deps.warn('AdMob plugin load failed', error);
        return null;
      }
    );
    return this.modulePromise;
  }

  // Without the size listener the page cannot reserve space for the banner, so a failure here disables ads.
  private async registerListeners(mod: AdMobModule): Promise<boolean> {
    const plugin = mod.AdMob;
    const events = mod.BannerAdPluginEvents;
    try {
      this.listeners.push(await plugin.addListener(events.SizeChanged, (size) => this.handleBannerSize(size.height)));
      this.listeners.push(await plugin.addListener(events.FailedToLoad, (error) => this.handleBannerFailed(error)));
      this.listeners.push(await plugin.addListener(events.Opened, () => {
        this.bannerClicked = true;
      }));
      return true;
    } catch (error) {
      this.deps.warn('AdMob listener registration failed', error);
      return false;
    }
  }

  // A flow superseded while its consent information was pending never opens the form.
  private async gatherConsent(mod: AdMobModule, generation: number): Promise<ConsentInfo | null> {
    const info = await this.requestConsentInfo(mod);
    if (!info || info.status !== mod.AdmobConsentStatus.REQUIRED || !this.isCurrent(generation)) {
      return info;
    }
    this.formOpen = true;
    let form: Promise<ConsentInfo> | null = null;
    try {
      form = mod.AdMob.showConsentForm();
      this.consentForm = form;
      return await form;
    } catch (error) {
      this.deps.warn('AdMob consent form failed', error);
      return null;
    } finally {
      this.formOpen = false;
      if (this.consentForm === form) {
        this.consentForm = null;
      }
    }
  }

  private async requestConsentInfo(mod: AdMobModule): Promise<ConsentInfo | null> {
    try {
      return await mod.AdMob.requestConsentInfo();
    } catch (error) {
      this.deps.warn('AdMob consent information request failed', error);
      return null;
    }
  }

  private async applyConsentInfo(mod: AdMobModule, info: ConsentInfo | null, generation: number): Promise<void> {
    if (!info) {
      this.stopAds();
      return;
    }
    this.deps.onPrivacyOptionsRequired(info.privacyOptionsRequirementStatus === PRIVACY_OPTIONS_REQUIRED);
    if (!info.canRequestAds) {
      this.stopAds();
      return;
    }
    const initialized = await this.initialize(mod);
    if (!this.isCurrent(generation)) {
      return;
    }
    if (!initialized) {
      this.stopAds();
      return;
    }
    this.canRequestAds = true;
    this.syncBanner();
    this.preloadAppOpen();
  }

  private initialize(mod: AdMobModule): Promise<boolean> {
    this.initPromise ??= mod.AdMob.initialize({
      tagForChildDirectedTreatment: false,
      maxAdContentRating: mod.MaxAdContentRating.ParentalGuidance
    }).then(
      () => true,
      (error: unknown) => {
        this.deps.warn('AdMob SDK initialisation failed', error);
        this.initPromise = null;
        return false;
      }
    );
    return this.initPromise;
  }

  private stopAds(): void {
    this.canRequestAds = false;
    this.retireAppOpenIfHeld();
    this.syncBanner();
  }

  private syncBanner(): void {
    const mod = this.module;
    if (!mod) {
      return;
    }
    if (!this.canRequestAds || this.disposed || this.consent === 'unknown') {
      if (this.banner !== 'none') {
        void this.removeBanner(mod);
      }
      return;
    }
    if (!this.onAdView || this.dialogOpen) {
      if (this.banner === 'shown') {
        this.hideBanner(mod);
      }
      return;
    }
    const npa = this.consent === 'declined';
    if (this.banner === 'none' || this.bannerNpa !== npa) {
      this.requestBanner(mod, npa);
    }
    if (this.banner === 'hidden') {
      this.resumeBanner(mod);
    }
  }

  // On an existing banner the plugin reloads it with the new options and keeps its visibility.
  private requestBanner(mod: AdMobModule, npa: boolean): void {
    this.bannerNpa = npa;
    if (this.banner === 'none') {
      this.banner = 'shown';
    }
    mod.AdMob.showBanner({
      adId: this.deps.ids.bannerAdUnitId,
      adSize: mod.BannerAdSize.ADAPTIVE_BANNER,
      position: mod.BannerAdPosition.BOTTOM_CENTER,
      npa
    }).catch((error: unknown) => {
      this.deps.warn('AdMob banner request failed', error);
      this.bannerGone();
    });
  }

  private hideBanner(mod: AdMobModule): void {
    this.banner = 'hidden';
    mod.AdMob.hideBanner().then(
      () => {
        if (this.banner !== 'shown') {
          this.deps.setInset(0);
        }
      },
      (error: unknown) => {
        this.deps.warn('AdMob banner hide failed', error);
        this.bannerGone();
      }
    );
  }

  private resumeBanner(mod: AdMobModule): void {
    this.banner = 'shown';
    mod.AdMob.resumeBanner().catch((error: unknown) => {
      this.deps.warn('AdMob banner resume failed', error);
      // The native banner is in an unknown state: remove it so the next show starts from a new one.
      void this.removeBanner(mod);
    });
  }

  private removeBanner(mod: AdMobModule): Promise<void> {
    this.banner = 'none';
    return mod.AdMob.removeBanner().then(
      () => {
        if (this.banner === 'none') {
          this.deps.setInset(0);
        }
      },
      (error: unknown) => {
        this.deps.warn('AdMob banner removal failed', error);
        this.deps.setInset(0);
      }
    );
  }

  private bannerGone(): void {
    this.banner = 'none';
    this.deps.setInset(0);
  }

  private handleBannerSize(height: number): void {
    if (!(height > 0)) {
      this.deps.setInset(0);
    } else if (this.banner === 'shown') {
      this.deps.setInset(height);
    }
  }

  private handleBannerFailed(error: unknown): void {
    this.deps.warn('AdMob banner load failed', error);
    this.bannerGone();
  }

  // After the stored data is cleared an app open ad could neither keep its show time nor its load time.
  private appOpenAllowed(): boolean {
    return this.canRequestAds && this.consent === 'accepted' && !this.appOpenRetired && !this.storageCleared;
  }

  private retireAppOpenIfHeld(): void {
    if (this.appOpenHeldSince !== null || this.appOpenLoading) {
      this.appOpenRetired = true;
      this.keepAppOpenLoadedAt(APP_OPEN_RETIRED);
    }
  }

  private preloadAppOpen(): void {
    const mod = this.module;
    if (!mod || !this.appOpenAllowed() || this.appOpenHeldSince !== null || this.appOpenLoading) {
      return;
    }
    this.appOpenLoading = true;
    void this.prepareAppOpen(mod).finally(() => {
      this.appOpenLoading = false;
    });
  }

  // A held ad (left from before a page reload) is never loaded over: the plugin would answer with it.
  private async prepareAppOpen(mod: AdMobModule): Promise<void> {
    const adId = this.deps.ids.appOpenAdUnitId;
    try {
      if ((await mod.AdMob.isAppOpenLoaded({ adId })).value) {
        this.adoptHeldAppOpen();
        return;
      }
    } catch (error) {
      this.deps.warn('AdMob app open load check failed', error);
      return;
    }
    try {
      await mod.AdMob.loadAppOpen({ adId });
    } catch (error) {
      this.deps.warn('AdMob app open load failed', error);
      return;
    }
    this.appOpenHeldSince = this.deps.now();
    this.keepAppOpenLoadedAt(this.appOpenRetired ? APP_OPEN_RETIRED : String(this.appOpenHeldSince));
  }

  private adoptHeldAppOpen(): void {
    const loadedAt = this.readAppOpenLoadedAt();
    this.appOpenHeldSince = loadedAt ?? this.deps.now();
    if (loadedAt === null) {
      this.appOpenRetired = true;
    }
  }

  private readAppOpenLoadedAt(): number | null {
    try {
      const stored = this.deps.storage.getItem(APP_OPEN_LOADED_AT_KEY);
      const loadedAt = stored === null ? Number.NaN : Number(stored);
      return Number.isFinite(loadedAt) ? loadedAt : null;
    } catch (error) {
      this.deps.warn('AdMob app open load time could not be read', error);
      return null;
    }
  }

  private keepAppOpenLoadedAt(value: string): void {
    if (this.storageCleared) {
      return;
    }
    try {
      this.deps.storage.setItem(APP_OPEN_LOADED_AT_KEY, value);
    } catch (error) {
      this.deps.warn('AdMob app open load time could not be kept', error);
    }
  }

  private maybeShowAppOpen(): void {
    const mod = this.module;
    const heldSince = this.appOpenHeldSince;
    if (!mod || !this.appOpenAllowed() || this.deps.firstSession || !this.onAdView || heldSince === null) {
      return;
    }
    const now = this.deps.now();
    if (now - heldSince > APP_OPEN_INTERVAL_MS) {
      this.retireAppOpenIfHeld();
      return;
    }
    // The show time is kept before the ad appears, so the return from the ad itself is inside the cap.
    if (this.appOpenCapElapsed(now) && this.keepAppOpenShowTime(now)) {
      this.showAppOpen(mod);
    }
  }

  private appOpenCapElapsed(now: number): boolean {
    try {
      const stored = this.deps.storage.getItem(APP_OPEN_LAST_SHOWN_KEY);
      const lastShown = stored === null ? Number.NaN : Number(stored);
      return !Number.isFinite(lastShown) || now - lastShown >= APP_OPEN_INTERVAL_MS;
    } catch (error) {
      this.deps.warn('AdMob app open skipped: the last show time could not be read', error);
      return false;
    }
  }

  private keepAppOpenShowTime(now: number): boolean {
    try {
      this.deps.storage.setItem(APP_OPEN_LAST_SHOWN_KEY, String(now));
      return true;
    } catch (error) {
      this.deps.warn('AdMob app open skipped: the show time could not be kept', error);
      return false;
    }
  }

  private showAppOpen(mod: AdMobModule): void {
    mod.AdMob.showAppOpen()
      .catch((error: unknown) => {
        this.deps.warn('AdMob app open show failed', error);
      })
      .finally(() => {
        // The plugin drops the ad once it is dismissed or fails to show.
        this.appOpenHeldSince = null;
        this.preloadAppOpen();
      });
  }
}

export function createNativeAds(deps: NativeAdsDeps): NativeAds {
  const controller = new NativeAdsController(deps);
  return {
    setConsent: (consent) => controller.setConsent(consent),
    beforeViewChange: (next) => controller.beforeViewChange(next),
    afterViewChange: (view) => controller.afterViewChange(view),
    setDialogOpen: (open) => controller.setDialogOpen(open),
    onForeground: () => controller.onForeground(),
    onBackground: () => controller.onBackground(),
    openPrivacyOptions: () => controller.openPrivacyOptions(),
    clearStoredData: () => controller.clearStoredData(),
    dispose: () => controller.dispose()
  };
}
