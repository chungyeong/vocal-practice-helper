import { deriveAppLaunchState } from '../src/app-settings';
import type { AppSettings } from '../src/storage/local-store';

function createSettings(overrides: Partial<AppSettings> = {}): AppSettings {
  return {
    id: 'app-settings',
    theme: 'system',
    language: 'system',
    adConsent: 'unknown',
    microphoneCalibrationCents: 0,
    noteNotation: 'both',
    showReference: true,
    onboardingCompleted: false,
    practiceVisited: false,
    wholeSongRecording: false, rangeTests: [], warmupProgram: { cap: null, history: [] },
    ...overrides
  };
}

describe('app launch state', () => {
  it('keeps the saved theme and enables a configured ad gate only for a consented unseen session', () => {
    const values = new Map<string, string>();
    const session = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value) };

    expect(
      deriveAppLaunchState(createSettings({ theme: 'dark', adConsent: 'accepted' }), session, 'https://ads.example.test/frame')
    ).toEqual(expect.objectContaining({ theme: 'dark', showLaunchGate: true, launchAdFrame: expect.objectContaining({ src: 'https://ads.example.test/frame' }) }));
  });

  it('skips the gate when consent, configuration, or the current session does not allow it', () => {
    const values = new Map<string, string>();
    const session = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value) };

    expect(deriveAppLaunchState(createSettings({ adConsent: 'declined' }), session, 'https://ads.example.test/frame').showLaunchGate).toBe(false);
    expect(deriveAppLaunchState(createSettings({ adConsent: 'accepted' }), session, null).showLaunchGate).toBe(false);
    session.setItem('vocal-practice-helper:launch-gate-seen', 'true');
    expect(deriveAppLaunchState(createSettings({ adConsent: 'accepted' }), session, 'https://ads.example.test/frame').showLaunchGate).toBe(false);
  });
});
