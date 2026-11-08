/** The part of a WakeLockSentinel the controller uses. */
export interface WakeLockSentinelLike {
  readonly released: boolean;
  release(): Promise<void>;
}

export interface WakeLockControllerDeps {
  /** The Android app's FLAG_KEEP_SCREEN_ON switch; used instead of wakeLock when given. */
  keepScreenOn?: (on: boolean) => Promise<void>;
  /** navigator.wakeLock, where the browser has it. */
  wakeLock?: { request(type: 'screen'): Promise<WakeLockSentinelLike> };
  documentRef: Document;
  reportError: (error: unknown) => void;
}

export interface WakeLockController {
  setActive(active: boolean): void;
  /** Lets the screen turn off and ignores every later setActive. */
  dispose(): void;
}

/**
 * Keeps the screen on while practice is active and lets it turn off once it is not (Redesign 2026-11 §9.2).
 * One native call or wake lock request runs at a time; when it settles, the controller moves on to the state
 * the last setActive asked for. A failure is reported and the controller does not trust its view of the screen
 * after it: the next setActive or visible page sets the screen state again, never in a loop.
 */
export function createWakeLockController(deps: WakeLockControllerDeps): WakeLockController {
  const { keepScreenOn, wakeLock, documentRef, reportError } = deps;
  if (!keepScreenOn && !wakeLock) {
    return { setActive: () => undefined, dispose: () => undefined };
  }
  let wanted = false;
  let disposed = false;
  // Set while a sync loop runs. Each loop clears it in the same turn as its last check of `wanted`,
  // so a setActive arriving after that check starts a new loop instead of being missed.
  let syncing = false;

  // Android: the window flag stays set while the page is hidden. Null after a failed call, which may or may not
  // have changed the flag, so the next sync sends the wanted state whichever it is.
  let flagOn: boolean | null = false;
  const syncFlag = async (setFlag: (on: boolean) => Promise<void>) => {
    syncing = true;
    try {
      while (flagOn !== wanted) {
        const target = wanted;
        try {
          await setFlag(target);
          flagOn = target;
        } catch (error) {
          flagOn = null;
          reportError(error);
          // Only a later setActive asking for the other state is sent now; the failed state waits for the next sync.
          if (wanted === target) {
            return;
          }
        }
      }
    } finally {
      syncing = false;
    }
  };

  // Web: the browser releases the lock while the page is hidden and refuses a request then.
  let sentinel: WakeLockSentinelLike | null = null;
  // Locks whose release failed: the browser may still hold them, so each later sync releases them again.
  const unreleased: WakeLockSentinelLike[] = [];
  const lockWanted = () => wanted && documentRef.visibilityState !== 'hidden';
  const releaseUnreleased = async () => {
    for (const stale of unreleased.splice(0)) {
      try {
        await stale.release();
      } catch (error) {
        unreleased.push(stale);
        reportError(error);
      }
    }
  };
  const syncLock = async (lock: NonNullable<WakeLockControllerDeps['wakeLock']>) => {
    syncing = true;
    try {
      if (unreleased.length > 0) {
        await releaseUnreleased();
      }
      for (;;) {
        const want = lockWanted();
        const current = sentinel;
        const held = current !== null && !current.released;
        if (want === held) {
          return;
        }
        try {
          if (want) {
            sentinel = await lock.request('screen');
            // A lock released before it reached the controller waits for the next activation or visible page.
            if (sentinel.released) {
              return;
            }
          } else if (current) {
            // A lock whose release fails is not trusted as held: an activation requests a fresh one.
            sentinel = null;
            try {
              await current.release();
            } catch (error) {
              unreleased.push(current);
              throw error;
            }
          }
        } catch (error) {
          reportError(error);
          // Only a later setActive asking for the other state is acted on now; the failed step waits for the next sync.
          if (lockWanted() === want) {
            return;
          }
        }
      }
    } finally {
      syncing = false;
    }
  };

  const sync = () => {
    if (syncing) {
      return;
    }
    if (keepScreenOn) {
      void syncFlag(keepScreenOn);
    } else if (wakeLock) {
      void syncLock(wakeLock);
    }
  };

  // A visible page requests a lock the browser released while it was hidden, and retries a failed call.
  const onVisibilityChange = () => {
    if (documentRef.visibilityState === 'visible') {
      sync();
    }
  };
  documentRef.addEventListener('visibilitychange', onVisibilityChange);

  return {
    setActive: (active) => {
      if (disposed) {
        return;
      }
      wanted = active;
      sync();
    },
    dispose: () => {
      if (disposed) {
        return;
      }
      disposed = true;
      documentRef.removeEventListener('visibilitychange', onVisibilityChange);
      wanted = false;
      sync();
    }
  };
}
