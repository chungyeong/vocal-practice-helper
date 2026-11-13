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
  setInset(px: number): void;
  onPrivacyOptionsRequired(required: boolean): void;
  warn(message: string, error?: unknown): void;
}

export interface NativeAds {
  setConsent(consent: AdConsent): Promise<void>;
  beforeViewChange(next: AppViewName): void;
  afterViewChange(view: AppViewName): void;
  /** A sheet or dialog is open over the view (true) or none is any more (false); the banner hides meanwhile. */
  setOverlayOpen(open: boolean): void;
  /**
   * Home shows the title of a YouTube song (true), or none any more (false): that Home has no banner (redesign §8,
   * §7 R2-1); before the song list was read the app reports true. Default false.
   */
  setHomeYouTubeTitleShown(shown: boolean): void;
  openPrivacyOptions(): Promise<void>;
  clearStoredData(): Promise<void>;
  dispose(): Promise<void>;
}

// Redesign 2026-11 §4 R1-5, §8: the banner is on Home only.
const AD_VIEWS: ReadonlySet<AppViewName> = new Set<AppViewName>(['home']);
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
  private overlayOpen = false;
  private homeYouTubeTitleShown = false;
  private banner: BannerState = 'none';
  private bannerNpa = false;
  // The consent form call in flight, so delete all local data can let it settle before the reset (Native app ads 11).
  private consentForm: Promise<ConsentInfo> | null = null;

  constructor(private readonly deps: NativeAdsDeps) {}

  async setConsent(consent: AdConsent): Promise<void> {
    if (this.disposed) {
      return;
    }
    const generation = ++this.generation;
    this.consent = consent;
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

  setOverlayOpen(open: boolean): void {
    this.overlayOpen = open;
    this.syncBanner();
  }

  setHomeYouTubeTitleShown(shown: boolean): void {
    this.homeYouTubeTitleShown = shown;
    this.syncBanner();
  }

  async openPrivacyOptions(): Promise<void> {
    const mod = this.module;
    if (!mod || this.disposed) {
      this.deps.warn('AdMob privacy options form unavailable: the SDK has not been set up');
      return;
    }
    const generation = this.generation;
    try {
      await mod.AdMob.showPrivacyOptionsForm();
    } catch (error) {
      this.deps.warn('AdMob privacy options form failed', error);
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
    // A consent flow still in progress would gather consent again after the reset.
    this.generation += 1;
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
    let form: Promise<ConsentInfo> | null = null;
    try {
      form = mod.AdMob.showConsentForm();
      this.consentForm = form;
      return await form;
    } catch (error) {
      this.deps.warn('AdMob consent form failed', error);
      return null;
    } finally {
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
    if (!this.onAdView || this.overlayOpen || this.homeYouTubeTitleShown) {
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
}

export function createNativeAds(deps: NativeAdsDeps): NativeAds {
  const controller = new NativeAdsController(deps);
  return {
    setConsent: (consent) => controller.setConsent(consent),
    beforeViewChange: (next) => controller.beforeViewChange(next),
    afterViewChange: (view) => controller.afterViewChange(view),
    setOverlayOpen: (open) => controller.setOverlayOpen(open),
    setHomeYouTubeTitleShown: (shown) => controller.setHomeYouTubeTitleShown(shown),
    openPrivacyOptions: () => controller.openPrivacyOptions(),
    clearStoredData: () => controller.clearStoredData(),
    dispose: () => controller.dispose()
  };
}
