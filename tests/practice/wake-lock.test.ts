// @vitest-environment jsdom

import { createWakeLockController, type WakeLockSentinelLike } from '../../src/practice/wake-lock';

// The screen stays on while a song plays, a take records or a warm-up runs, and is let go once all of them
// stopped (Redesign 2026-11 §9.2): the Android app sets FLAG_KEEP_SCREEN_ON through its plugin, the web
// holds a Screen Wake Lock.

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

class FakeSentinel implements WakeLockSentinelLike {
  released = false;
  releases = 0;
  /** The next release rejects with this error and leaves the lock held. */
  failNextRelease: Error | null = null;
  async release(): Promise<void> {
    this.releases += 1;
    const failure = this.failNextRelease;
    if (failure) {
      this.failNextRelease = null;
      throw failure;
    }
    this.released = true;
  }
}

/** navigator.wakeLock: every request takes the next queued outcome, or grants a new sentinel at once. */
function fakeWakeLock() {
  const sentinels: FakeSentinel[] = [];
  const queued: Array<Deferred<WakeLockSentinelLike>> = [];
  let requests = 0;
  const wakeLock = {
    request: (type: 'screen'): Promise<WakeLockSentinelLike> => {
      expect(type).toBe('screen');
      requests += 1;
      const next = queued.shift();
      if (next) {
        return next.promise;
      }
      const sentinel = new FakeSentinel();
      sentinels.push(sentinel);
      return Promise.resolve(sentinel);
    }
  };
  return {
    wakeLock,
    sentinels,
    /** The next request waits until the test settles it. */
    hold(): Deferred<WakeLockSentinelLike> {
      const deferred = createDeferred<WakeLockSentinelLike>();
      queued.push(deferred);
      return deferred;
    },
    requests: () => requests,
    alive: () => sentinels.filter((sentinel) => !sentinel.released)
  };
}

async function settle(rounds = 5): Promise<void> {
  for (let round = 0; round < rounds; round += 1) {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  }
}

function setVisibility(state: DocumentVisibilityState): void {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
}

const unhandled: unknown[] = [];
const onUnhandled = (reason: unknown) => {
  unhandled.push(reason);
};

beforeEach(() => {
  unhandled.length = 0;
  process.on('unhandledRejection', onUnhandled);
});

afterEach(() => {
  process.off('unhandledRejection', onUnhandled);
  Reflect.deleteProperty(document, 'visibilityState');
});

describe('createWakeLockController on the web (Screen Wake Lock)', () => {
  it('holds one screen wake lock while active and releases it when inactive', async () => {
    const lock = fakeWakeLock();
    const reportError = vi.fn();
    const controller = createWakeLockController({ wakeLock: lock.wakeLock, documentRef: document, reportError });

    controller.setActive(true);
    await settle();
    expect(lock.requests()).toBe(1);
    expect(lock.alive()).toHaveLength(1);

    controller.setActive(false);
    await settle();
    expect(lock.alive()).toEqual([]);
    expect(lock.sentinels[0]?.releases).toBe(1);
    expect(reportError).not.toHaveBeenCalled();
  });

  it('requests nothing more when told it is active again while it holds the lock', async () => {
    const lock = fakeWakeLock();
    const controller = createWakeLockController({ wakeLock: lock.wakeLock, documentRef: document, reportError: vi.fn() });

    controller.setActive(true);
    await settle();
    controller.setActive(true);
    await settle();

    expect(lock.requests()).toBe(1);
    expect(lock.alive()).toHaveLength(1);
  });

  it('(a) does nothing and reports nothing in a browser without navigator.wakeLock', async () => {
    const reportError = vi.fn();
    const controller = createWakeLockController({ documentRef: document, reportError });

    expect(() => {
      controller.setActive(true);
      controller.setActive(false);
      controller.dispose();
    }).not.toThrow();
    await settle();

    expect(reportError).not.toHaveBeenCalled();
    expect(unhandled).toEqual([]);
  });

  it('(b) reports a rejected request, leaves no unhandled rejection and requests again on the next activation', async () => {
    const lock = fakeWakeLock();
    const reportError = vi.fn();
    const controller = createWakeLockController({ wakeLock: lock.wakeLock, documentRef: document, reportError });
    const refusal = new DOMException('Wake lock refused', 'NotAllowedError');
    lock.hold().reject(refusal);

    controller.setActive(true);
    await settle();
    expect(reportError.mock.calls).toEqual([[refusal]]);
    expect(lock.requests()).toBe(1);
    expect(unhandled).toEqual([]);

    controller.setActive(false);
    await settle();
    expect(lock.requests()).toBe(1);

    controller.setActive(true);
    await settle();
    expect(lock.requests()).toBe(2);
    expect(lock.alive()).toHaveLength(1);
    expect(reportError).toHaveBeenCalledTimes(1);
  });

  it('reports a failed release without an unhandled rejection', async () => {
    const reportError = vi.fn();
    const failure = new Error('release failed');
    const sentinel: WakeLockSentinelLike = { released: false, release: () => Promise.reject(failure) };
    const controller = createWakeLockController({
      wakeLock: { request: async () => sentinel },
      documentRef: document,
      reportError
    });

    controller.setActive(true);
    await settle();
    controller.setActive(false);
    await settle();

    expect(reportError.mock.calls).toEqual([[failure]]);
    expect(unhandled).toEqual([]);
  });

  it('releases a lock whose release failed on the next sync, so the controller never forgets a held lock', async () => {
    const lock = fakeWakeLock();
    const reportError = vi.fn();
    const controller = createWakeLockController({ wakeLock: lock.wakeLock, documentRef: document, reportError });
    controller.setActive(true);
    await settle();
    const stale = lock.sentinels[0];
    if (!stale) {
      throw new Error('no lock was granted');
    }
    const failure = new Error('release failed');
    stale.failNextRelease = failure;

    controller.setActive(false);
    await settle();
    expect(reportError.mock.calls).toEqual([[failure]]);
    expect(lock.alive()).toEqual([stale]);

    setVisibility('visible');
    await settle();
    expect(stale.releases).toBe(2);
    expect(lock.alive()).toEqual([]);
    expect(lock.requests()).toBe(1);
    expect(reportError).toHaveBeenCalledTimes(1);
    expect(unhandled).toEqual([]);
  });

  it('requests a fresh lock on the activation after a failed release and releases the stale one', async () => {
    const lock = fakeWakeLock();
    const reportError = vi.fn();
    const controller = createWakeLockController({ wakeLock: lock.wakeLock, documentRef: document, reportError });
    controller.setActive(true);
    await settle();
    const stale = lock.sentinels[0];
    if (!stale) {
      throw new Error('no lock was granted');
    }
    stale.failNextRelease = new Error('release failed');
    controller.setActive(false);
    await settle();

    controller.setActive(true);
    await settle();

    expect(lock.requests()).toBe(2);
    expect(stale.released).toBe(true);
    expect(lock.alive()).toEqual([lock.sentinels[1]]);
    expect(reportError).toHaveBeenCalledTimes(1);
  });

  it('requests the lock when told it is active again while a release that fails is pending', async () => {
    const lock = fakeWakeLock();
    const reportError = vi.fn();
    const controller = createWakeLockController({ wakeLock: lock.wakeLock, documentRef: document, reportError });
    controller.setActive(true);
    await settle();
    const stale = lock.sentinels[0];
    if (!stale) {
      throw new Error('no lock was granted');
    }
    stale.failNextRelease = new Error('release failed');

    controller.setActive(false);
    controller.setActive(true);
    await settle();

    expect(reportError).toHaveBeenCalledTimes(1);
    expect(lock.requests()).toBe(2);
    expect(lock.sentinels[1]?.released).toBe(false);
  });

  it('waits for the next visible page, without a request loop, when a request resolves with a lock already released', async () => {
    const lock = fakeWakeLock();
    const reportError = vi.fn();
    const controller = createWakeLockController({ wakeLock: lock.wakeLock, documentRef: document, reportError });
    const released = new FakeSentinel();
    released.released = true;
    lock.hold().resolve(released);

    controller.setActive(true);
    await settle(20);
    expect(lock.requests()).toBe(1);
    expect(lock.alive()).toEqual([]);

    setVisibility('visible');
    await settle();
    expect(lock.requests()).toBe(2);
    expect(lock.alive()).toHaveLength(1);
    expect(reportError).not.toHaveBeenCalled();
  });

  it('(c) ends holding exactly one lock after start, stop, start while the first request is pending', async () => {
    const lock = fakeWakeLock();
    const controller = createWakeLockController({ wakeLock: lock.wakeLock, documentRef: document, reportError: vi.fn() });
    const pending = lock.hold();

    controller.setActive(true);
    controller.setActive(false);
    controller.setActive(true);
    const granted = new FakeSentinel();
    pending.resolve(granted);
    await settle();

    // The pending request's lock is the one lock alive: no second request was made.
    expect(granted.released).toBe(false);
    expect(lock.requests()).toBe(1);
  });

  it('releases a lock granted after it was told to stop while the request was pending', async () => {
    const lock = fakeWakeLock();
    const controller = createWakeLockController({ wakeLock: lock.wakeLock, documentRef: document, reportError: vi.fn() });
    const pending = lock.hold();

    controller.setActive(true);
    controller.setActive(false);
    const granted = new FakeSentinel();
    pending.resolve(granted);
    await settle();

    expect(granted.releases).toBe(1);
    expect(lock.requests()).toBe(1);
  });

  it('(e) requests the lock again when the page is visible again after the system released it, without a request loop', async () => {
    const lock = fakeWakeLock();
    const controller = createWakeLockController({ wakeLock: lock.wakeLock, documentRef: document, reportError: vi.fn() });
    controller.setActive(true);
    await settle();
    const first = lock.sentinels[0];
    if (!first) {
      throw new Error('no lock was granted');
    }

    // The browser releases a screen wake lock itself when the page is hidden.
    first.released = true;
    setVisibility('hidden');
    await settle();
    expect(lock.requests()).toBe(1);

    setVisibility('visible');
    await settle(20);
    expect(lock.requests()).toBe(2);
    expect(lock.alive()).toHaveLength(1);

    setVisibility('visible');
    await settle(20);
    expect(lock.requests()).toBe(2);
  });

  it('does not request the lock again on a visible page while inactive', async () => {
    const lock = fakeWakeLock();
    const controller = createWakeLockController({ wakeLock: lock.wakeLock, documentRef: document, reportError: vi.fn() });
    controller.setActive(true);
    await settle();
    controller.setActive(false);
    await settle();

    setVisibility('visible');
    await settle();

    expect(lock.requests()).toBe(1);
  });

  it('waits for the page to be visible before it requests the lock', async () => {
    const lock = fakeWakeLock();
    const reportError = vi.fn();
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    const controller = createWakeLockController({ wakeLock: lock.wakeLock, documentRef: document, reportError });

    controller.setActive(true);
    await settle();
    expect(lock.requests()).toBe(0);

    setVisibility('visible');
    await settle();
    expect(lock.requests()).toBe(1);
    expect(reportError).not.toHaveBeenCalled();
  });

  it('(f) dispose releases the held lock and stops listening for the page becoming visible', async () => {
    const lock = fakeWakeLock();
    const add = vi.spyOn(document, 'addEventListener');
    const remove = vi.spyOn(document, 'removeEventListener');
    const controller = createWakeLockController({ wakeLock: lock.wakeLock, documentRef: document, reportError: vi.fn() });
    const listeners = add.mock.calls.filter(([type]) => type === 'visibilitychange').map(([, listener]) => listener);
    expect(listeners).toHaveLength(1);
    controller.setActive(true);
    await settle();

    controller.dispose();
    await settle();
    expect(lock.alive()).toEqual([]);
    expect(remove.mock.calls.filter(([type]) => type === 'visibilitychange')).toEqual([['visibilitychange', listeners[0]]]);

    setVisibility('visible');
    controller.setActive(true);
    await settle();
    expect(lock.requests()).toBe(1);
    expect(lock.alive()).toEqual([]);
  });
});

describe('createWakeLockController in the Android app (FLAG_KEEP_SCREEN_ON)', () => {
  it('uses the plugin instead of navigator.wakeLock and follows each change in order', async () => {
    const lock = fakeWakeLock();
    const calls: boolean[] = [];
    const controller = createWakeLockController({
      keepScreenOn: async (on) => {
        calls.push(on);
      },
      wakeLock: lock.wakeLock,
      documentRef: document,
      reportError: vi.fn()
    });

    controller.setActive(true);
    await settle();
    controller.setActive(false);
    await settle();
    controller.setActive(true);
    await settle();

    expect(calls).toEqual([true, false, true]);
    expect(lock.requests()).toBe(0);
  });

  it('(c) sends one call at a time and ends on the last state after start, stop, start while the first call is pending', async () => {
    const calls: boolean[] = [];
    const gates: Array<() => void> = [];
    const controller = createWakeLockController({
      keepScreenOn: (on) => {
        calls.push(on);
        return new Promise<void>((resolve) => {
          gates.push(resolve);
        });
      },
      documentRef: document,
      reportError: vi.fn()
    });

    controller.setActive(true);
    controller.setActive(false);
    controller.setActive(true);
    controller.setActive(false);
    await settle();
    expect(calls).toEqual([true]);

    gates[0]?.();
    await settle();
    expect(calls).toEqual([true, false]);
    gates[1]?.();
    await settle();
    expect(calls).toEqual([true, false]);
  });

  it('(b) reports a failed call, leaves no unhandled rejection and tries again on the next activation', async () => {
    const calls: boolean[] = [];
    const failure = new Error('AppShell.setKeepScreenOn failed: window gone');
    let failNext = true;
    const reportError = vi.fn();
    const controller = createWakeLockController({
      keepScreenOn: async (on) => {
        calls.push(on);
        if (failNext) {
          failNext = false;
          throw failure;
        }
      },
      documentRef: document,
      reportError
    });

    controller.setActive(true);
    await settle();
    expect(reportError.mock.calls).toEqual([[failure]]);
    controller.setActive(false);
    await settle();
    controller.setActive(true);
    await settle();

    // A failed call may still have set the flag, so the stop clears it before the next activation sets it again.
    expect(calls).toEqual([true, false, true]);
    expect(unhandled).toEqual([]);
  });

  /** FLAG_KEEP_SCREEN_ON through a plugin whose next calls fail as listed; records every call it was sent. */
  function flakyFlag(failures: boolean[]) {
    const calls: boolean[] = [];
    return {
      calls,
      keepScreenOn: async (on: boolean) => {
        calls.push(on);
        if (failures.shift()) {
          throw new Error(`AppShell.setKeepScreenOn failed: on=${on}`);
        }
      }
    };
  }

  it('sets the flag again on the activation after a failed clear, and clears it on the next stop', async () => {
    const flag = flakyFlag([false, true]);
    const reportError = vi.fn();
    const controller = createWakeLockController({ keepScreenOn: flag.keepScreenOn, documentRef: document, reportError });

    controller.setActive(true);
    await settle();
    controller.setActive(false);
    await settle();
    expect(reportError).toHaveBeenCalledOnce();
    controller.setActive(true);
    await settle();
    expect(flag.calls).toEqual([true, false, true]);
    controller.setActive(false);
    await settle();

    expect(flag.calls).toEqual([true, false, true, false]);
    expect(unhandled).toEqual([]);
  });

  it('clears the flag again after a failed clear when told again it is inactive or the page is visible again', async () => {
    const flag = flakyFlag([false, true, true]);
    const reportError = vi.fn();
    const controller = createWakeLockController({ keepScreenOn: flag.keepScreenOn, documentRef: document, reportError });
    controller.setActive(true);
    await settle();
    controller.setActive(false);
    await settle();

    controller.setActive(false);
    await settle();
    expect(flag.calls).toEqual([true, false, false]);
    setVisibility('visible');
    await settle();
    expect(flag.calls).toEqual([true, false, false, false]);
    setVisibility('visible');
    await settle();

    expect(flag.calls).toEqual([true, false, false, false]);
    expect(reportError).toHaveBeenCalledTimes(2);
  });

  it('sends the later state when it was told to change while a failing call was pending', async () => {
    const gates: Array<(fail: boolean) => void> = [];
    const calls: boolean[] = [];
    const controller = createWakeLockController({
      keepScreenOn: (on) => {
        calls.push(on);
        return new Promise<void>((resolve, reject) => {
          gates.push((fail) => (fail ? reject(new Error('window gone')) : resolve()));
        });
      },
      documentRef: document,
      reportError: vi.fn()
    });

    controller.setActive(true);
    controller.setActive(false);
    gates[0]?.(true);
    await settle();
    expect(calls).toEqual([true, false]);
    gates[1]?.(false);
    await settle();

    expect(calls).toEqual([true, false]);
  });

  it('turns the flag off on dispose and ignores later changes', async () => {
    const calls: boolean[] = [];
    const controller = createWakeLockController({
      keepScreenOn: async (on) => {
        calls.push(on);
      },
      documentRef: document,
      reportError: vi.fn()
    });
    controller.setActive(true);
    await settle();

    controller.dispose();
    controller.setActive(true);
    await settle();

    expect(calls).toEqual([true, false]);
  });
});
