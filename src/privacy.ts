export interface IsolatedAdFrameInput {
  consented: boolean;
  frameUrl: string | null;
  appOrigin?: string | null;
}

export interface IsolatedAdFrame {
  src: string;
  sandbox: 'allow-scripts allow-popups';
  title: '광고';
}

export interface LaunchGateEligibility extends IsolatedAdFrameInput {
  sessionSeen: boolean;
}

export interface SessionStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const LAUNCH_GATE_SESSION_KEY = 'vocal-practice-helper:launch-gate-seen';

export function resolveIsolatedAdFrame(input: IsolatedAdFrameInput): IsolatedAdFrame | null {
  if (!input.consented || !input.frameUrl) {
    return null;
  }
  let url: URL;
  try {
    url = new URL(input.frameUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') {
    return null;
  }
  if (input.appOrigin) {
    try {
      if (url.origin === new URL(input.appOrigin).origin) {
        return null;
      }
    } catch {
      return null;
    }
  }
  return {
    src: url.toString(),
    sandbox: 'allow-scripts allow-popups',
    title: '광고'
  };
}

export function shouldShowLaunchGate(input: LaunchGateEligibility): boolean {
  return !input.sessionSeen && resolveIsolatedAdFrame(input) !== null;
}

export function hasSeenLaunchGate(session: SessionStorageLike): boolean {
  return session.getItem(LAUNCH_GATE_SESSION_KEY) === 'true';
}

export function markLaunchGateSeen(session: SessionStorageLike): void {
  session.setItem(LAUNCH_GATE_SESSION_KEY, 'true');
}

declare global {
  interface Window {
    // Injected at document start by the Capacitor native bridge; absent in the web build.
    Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string };
  }
}

const PRIVACY_POLICY_PATH = '/privacy/';
const PRIVACY_POLICY_PUBLIC_URL = 'https://vocal-drill.pages.dev/privacy/';

export function isNativeApp(): boolean {
  return window.Capacitor?.isNativePlatform?.() === true;
}

/** The native platform the Capacitor bridge reports; null in the web build (Native app ads 9). */
export function nativePlatform(): 'android' | 'ios' | null {
  const platform = window.Capacitor?.getPlatform?.();
  return platform === 'android' || platform === 'ios' ? platform : null;
}

// The native WebView answers extensionless paths with the app shell, so the native app links the public page.
export function privacyPolicyHref(isNative: boolean): string {
  return isNative ? PRIVACY_POLICY_PUBLIC_URL : PRIVACY_POLICY_PATH;
}
