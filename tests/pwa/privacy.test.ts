import {
  hasSeenLaunchGate,
  markLaunchGateSeen,
  resolveIsolatedAdFrame,
  shouldShowLaunchGate
} from '../../src/privacy';

describe('isolated advertisement boundary', () => {
  it('does not create an ad frame before a user consents', () => {
    expect(resolveIsolatedAdFrame({ consented: false, frameUrl: 'https://ads.example.com/frame' })).toBeNull();
  });

  it('does not create an ad frame without an approved separate origin', () => {
    expect(resolveIsolatedAdFrame({ consented: true, frameUrl: null })).toBeNull();
  });

  it('skips a malformed advertisement configuration without stopping the app', () => {
    expect(resolveIsolatedAdFrame({ consented: true, frameUrl: 'not-a-url' })).toBeNull();
  });

  it('does not create an ad frame on the app origin', () => {
    expect(
      resolveIsolatedAdFrame({
        consented: true,
        frameUrl: 'https://app.example.com/advertisement',
        appOrigin: 'https://app.example.com'
      })
    ).toBeNull();
  });

  it('keeps the approved frame cross-origin and sandboxed without app messaging', () => {
    expect(resolveIsolatedAdFrame({ consented: true, frameUrl: 'https://ads.example.com/frame' })).toEqual({
      src: 'https://ads.example.com/frame',
      sandbox: 'allow-scripts allow-popups',
      title: '광고'
    });
  });

  it('shows an approved ad only before the library and never again in the same app session', () => {
    expect(shouldShowLaunchGate({ consented: true, frameUrl: 'https://ads.example.com/frame', sessionSeen: false })).toBe(true);
    expect(shouldShowLaunchGate({ consented: true, frameUrl: 'https://ads.example.com/frame', sessionSeen: true })).toBe(false);
  });

  it('marks launch-gate dismissal in session-only storage', () => {
    const values = new Map<string, string>();
    const session = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value)
    };

    expect(hasSeenLaunchGate(session)).toBe(false);
    markLaunchGateSeen(session);
    expect(hasSeenLaunchGate(session)).toBe(true);
  });
});
