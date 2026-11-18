import { createSettingsPersistence, type SettingsField } from '../../src/settings/settings-persistence';
import type { AppSettings } from '../../src/storage/local-store';

// Failure visibility 2: saves run in order, each writes the last stored
// settings plus its own field, rapid changes of one field save the latest
// value, and a failed save reverts only its own field to the stored value.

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

const STORED: AppSettings = {
  id: 'app-settings', theme: 'light', language: 'en', adConsent: 'unknown', microphoneCalibrationCents: 0, noteNotation: 'both', showReference: true,
  onboardingCompleted: false, practiceVisited: false, wholeSongRecording: false, rangeTests: [], warmupProgram: { cap: null, history: [] }
};

function createHarness() {
  const saves: Array<{ payload: AppSettings; result: Deferred<void> }> = [];
  // What the fake store holds: the payload of the last save that succeeded.
  let held: AppSettings = { ...STORED };
  const store = {
    saveAppSettings: vi.fn((payload: AppSettings) => {
      const result = createDeferred<void>();
      const saved = { ...payload };
      saves.push({ payload: saved, result });
      result.promise.then(() => {
        held = saved;
      }, () => undefined);
      return result.promise;
    })
  };
  const reverted: Array<[SettingsField, AppSettings]> = [];
  const failures: SettingsField[] = [];
  const persistence = createSettingsPersistence({
    store,
    stored: STORED,
    revert: (field, stored) => {
      reverted.push([field, { ...stored }]);
    },
    reportFailure: (field) => {
      failures.push(field);
    }
  });
  return { persistence, store, saves, reverted, failures, stored: () => held };
}

async function settle(): Promise<void> {
  for (let round = 0; round < 5; round += 1) {
    await Promise.resolve();
  }
}

describe('settings persistence (Failure visibility 2)', () => {
  it('saves one change at a time and builds each payload from the last stored settings when it runs', async () => {
    const { persistence, saves, stored } = createHarness();
    void persistence.change('theme', 'dark');
    void persistence.change('language', 'ja');
    await settle();
    expect(saves).toHaveLength(1);
    expect(saves[0]?.payload).toEqual({ ...STORED, theme: 'dark' });

    saves[0]?.result.resolve(undefined);
    await settle();

    expect(saves).toHaveLength(2);
    expect(saves[1]?.payload).toEqual({ ...STORED, theme: 'dark', language: 'ja' });
    saves[1]?.result.resolve(undefined);
    await settle();
    expect(stored()).toEqual({ ...STORED, theme: 'dark', language: 'ja' });
  });

  it('reverts only the failed field and keeps a later successful field', async () => {
    const { persistence, saves, reverted, failures, stored } = createHarness();
    void persistence.change('theme', 'dark');
    void persistence.change('language', 'es');
    await settle();
    saves[0]?.result.reject(new Error('IndexedDB internal detail'));
    await settle();

    expect(reverted).toEqual([['theme', STORED]]);
    expect(failures).toEqual(['theme']);
    expect(saves[1]?.payload).toEqual({ ...STORED, language: 'es' });
    saves[1]?.result.resolve(undefined);
    await settle();

    expect(stored()).toEqual({ ...STORED, language: 'es' });
    expect(reverted).toHaveLength(1);
  });

  it('saves only the latest of rapid changes to one field', async () => {
    const { persistence, saves, stored } = createHarness();
    void persistence.change('microphoneCalibrationCents', 5);
    void persistence.change('microphoneCalibrationCents', 10);
    void persistence.change('microphoneCalibrationCents', 15);
    void persistence.change('microphoneCalibrationCents', 20);
    await settle();
    saves[0]?.result.resolve(undefined);
    await settle();

    expect(saves.map((save) => save.payload.microphoneCalibrationCents)).toEqual([5, 20]);
    saves[1]?.result.resolve(undefined);
    await settle();
    expect(saves).toHaveLength(2);
    expect(stored().microphoneCalibrationCents).toBe(20);
  });

  it('does not revert or report a failed save that a newer change of the same field replaces', async () => {
    const { persistence, saves, reverted, failures, stored } = createHarness();
    void persistence.change('theme', 'dark');
    void persistence.change('theme', 'system');
    await settle();
    saves[0]?.result.reject(new Error('IndexedDB internal detail'));
    await settle();

    expect(reverted).toEqual([]);
    expect(failures).toEqual([]);
    saves[1]?.result.resolve(undefined);
    await settle();
    expect(stored().theme).toBe('system');
  });

  it('reverts to the last stored value, not the initial one, when a later save fails', async () => {
    const { persistence, saves, reverted, stored } = createHarness();
    void persistence.change('adConsent', 'accepted');
    await settle();
    saves[0]?.result.resolve(undefined);
    await settle();
    const declining = persistence.change('adConsent', 'declined');
    await settle();
    saves[1]?.result.reject(new Error('IndexedDB internal detail'));
    await declining;

    expect(reverted).toEqual([['adConsent', { ...STORED, adConsent: 'accepted' }]]);
    expect(stored().adConsent).toBe('accepted');
  });

  it('settles every change without rejecting, so no failure goes unhandled, and says it was not saved', async () => {
    const { persistence, saves } = createHarness();
    const change = persistence.change('theme', 'dark');
    await settle();
    saves[0]?.result.reject(new Error('IndexedDB internal detail'));

    await expect(change).resolves.toBe(false);
  });

  // Redesign 2026-11 §4 R1-5: the ad choice sheet hands a choice to the ads only once it is stored.
  it('settles a change whose value was stored with true', async () => {
    const { persistence, saves } = createHarness();
    const change = persistence.change('adConsent', 'accepted');
    await settle();
    saves[0]?.result.resolve(undefined);

    await expect(change).resolves.toBe(true);
  });

  it('saves the finished onboarding and the practice visit like any other field', async () => {
    const { persistence, saves, stored } = createHarness();
    void persistence.change('onboardingCompleted', true);
    void persistence.change('practiceVisited', true);
    await settle();
    saves[0]?.result.resolve(undefined);
    await settle();
    saves[1]?.result.resolve(undefined);
    await settle();

    expect(saves.map((save) => save.payload)).toEqual([
      { ...STORED, onboardingCompleted: true },
      { ...STORED, onboardingCompleted: true, practiceVisited: true }
    ]);
    expect(stored()).toEqual({ ...STORED, onboardingCompleted: true, practiceVisited: true });
  });

  // Redesign 2026-11 §6 R3-1 곡 전체 녹음: the switch is an app setting like the others.
  it('saves the whole-song recording switch with the other stored settings and reverts only it when its save fails', async () => {
    const { persistence, saves, reverted, failures } = createHarness();

    const turnedOn = persistence.change('wholeSongRecording', true);
    saves[0]?.result.resolve();
    await expect(turnedOn).resolves.toBe(true);
    expect(saves[0]?.payload).toEqual({ ...STORED, wholeSongRecording: true });

    const theme = persistence.change('theme', 'dark');
    saves[1]?.result.resolve();
    await theme;
    expect(saves[1]?.payload).toEqual({ ...STORED, wholeSongRecording: true, theme: 'dark' });

    const turnedOff = persistence.change('wholeSongRecording', false);
    saves[2]?.result.reject(new Error('disk full'));
    await expect(turnedOff).resolves.toBe(false);

    expect(failures).toEqual(['wholeSongRecording']);
    expect(reverted).toHaveLength(1);
    expect(reverted[0]?.[0]).toBe('wholeSongRecording');
    expect(reverted[0]?.[1]).toMatchObject({ wholeSongRecording: true, theme: 'dark' });
  });

  // Redesign 2026-11 §6 R3-4: the measured ranges are one more field of the stored settings.
  it('saves the range tests with the other stored settings, keeps them through a later save of another field and reverts only them when their save fails', async () => {
    const { persistence, saves, reverted, failures } = createHarness();
    const first = { comfortLow: 50, comfortHigh: 62, strainHigh: null, measuredAt: 1 };
    const second = { comfortLow: 52, comfortHigh: 64, strainHigh: 66, measuredAt: 2 };

    const saved = persistence.change('rangeTests', [first]);
    saves[0]?.result.resolve();
    await expect(saved).resolves.toBe(true);
    expect(saves[0]?.payload).toEqual({ ...STORED, rangeTests: [first] });

    const theme = persistence.change('theme', 'dark');
    saves[1]?.result.resolve();
    await theme;
    expect(saves[1]?.payload).toEqual({ ...STORED, rangeTests: [first], theme: 'dark' });

    const failed = persistence.change('rangeTests', [second, first]);
    saves[2]?.result.reject(new Error('disk full'));
    await expect(failed).resolves.toBe(false);
    expect(failures).toEqual(['rangeTests']);
    expect(reverted).toHaveLength(1);
    expect(reverted[0]?.[0]).toBe('rangeTests');
    expect(reverted[0]?.[1]).toMatchObject({ rangeTests: [first], theme: 'dark' });
  });

  // Redesign 2026-11 §6 R4: the cap and the records are one field, so they are written, kept and reverted together.
  it('saves the warm-up cap and records in one write, keeps them through a later save and reverts only them when their save fails', async () => {
    const { persistence, saves, reverted, failures } = createHarness();
    const first = { cap: { midi: 58, changedOn: '2026-11-18' }, history: [{ date: '2026-11-18', highestMidi: 60, finished: true }] };
    const second = { cap: { midi: 59, changedOn: '2026-11-19' }, history: [{ date: '2026-11-19', highestMidi: 61, finished: false }, ...first.history] };

    const saved = persistence.change('warmupProgram', first);
    saves[0]?.result.resolve();
    await expect(saved).resolves.toBe(true);
    expect(saves[0]?.payload).toEqual({ ...STORED, warmupProgram: first });

    const theme = persistence.change('theme', 'dark');
    saves[1]?.result.resolve();
    await theme;
    expect(saves[1]?.payload).toEqual({ ...STORED, warmupProgram: first, theme: 'dark' });

    const failed = persistence.change('warmupProgram', second);
    saves[2]?.result.reject(new Error('disk full'));
    await expect(failed).resolves.toBe(false);
    expect(failures).toEqual(['warmupProgram']);
    expect(reverted[0]?.[0]).toBe('warmupProgram');
    expect(reverted[0]?.[1]).toMatchObject({ warmupProgram: first, theme: 'dark' });
  });
});
