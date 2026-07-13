import { hasSeenLaunchGate, resolveIsolatedAdFrame, shouldShowLaunchGate, type IsolatedAdFrame, type SessionStorageLike } from './privacy';
import type { AppSettings, ThemePreference } from './storage/local-store';

export interface AppLaunchState {
  theme: ThemePreference;
  launchAdFrame: IsolatedAdFrame | null;
  showLaunchGate: boolean;
}

export function deriveAppLaunchState(
  settings: AppSettings,
  session: SessionStorageLike,
  adFrameUrl: string | null,
  appOrigin: string | null = null
): AppLaunchState {
  const consented = settings.adConsent === 'accepted';
  const adInput = { consented, frameUrl: adFrameUrl, appOrigin };
  const launchAdFrame = resolveIsolatedAdFrame(adInput);
  return {
    theme: settings.theme,
    launchAdFrame,
    showLaunchGate: shouldShowLaunchGate({ ...adInput, sessionSeen: hasSeenLaunchGate(session) })
  };
}
