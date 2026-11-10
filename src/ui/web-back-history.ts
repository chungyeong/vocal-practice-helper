/**
 * The browser history of the web build (redesign §4 "R1-5 구현 기준", 웹 뒤로가기). While a sheet, a dialog or
 * Practice is up the page keeps one app entry, marked in `history.state`, on top of its own; otherwise it keeps
 * none. A browser back that removes the entry runs the app's back action once, and the entry comes back if the app
 * still needs one afterwards. An in-app close removes the entry with `history.back()`, whose popstate is the app's
 * own, so a screen closed in the app never reopens and a back without the entry leaves the page as before. Forward
 * onto an entry, or a reload over one an earlier load left, is tidied up to what the app needs now. The native apps
 * do not use the browser history (§9.1).
 */

export interface WebBackHistoryOptions {
  win: Window;
  /** Only the web build keeps an entry; any Capacitor native platform passes false. */
  enabled: boolean;
  /** The student's browser back removed the app entry: the app runs its back action. */
  onBack: () => void;
}

export interface WebBackHistory {
  /** The app reports after every change whether it needs its entry now (an open sheet or dialog, or Practice). */
  sync(needed: boolean): void;
  dispose(): void;
}

const GUARD_STATE = { vocalDrill: 'guard' } as const;

function isGuard(state: unknown): boolean {
  return typeof state === 'object' && state !== null && (state as { vocalDrill?: unknown }).vocalDrill === GUARD_STATE.vocalDrill;
}

export function createWebBackHistory(options: WebBackHistoryOptions): WebBackHistory {
  const { win, enabled, onBack } = options;
  if (!enabled) {
    return { sync: () => undefined, dispose: () => undefined };
  }
  // Whether the current history entry is the app's; a reload over one an earlier load left starts on it.
  let onEntry = isGuard(win.history.state);
  // A history.back() of the app's own whose popstate has not arrived yet: no other change starts before it does.
  let removing = false;
  let needed = false;
  let disposed = false;

  const reconcile = () => {
    if (disposed || removing) {
      return;
    }
    if (needed && !onEntry) {
      win.history.pushState(GUARD_STATE, '');
      onEntry = true;
    } else if (!needed && onEntry) {
      removing = true;
      win.history.back();
    }
  };

  const onPopState = (event: PopStateEvent) => {
    const landedOnEntry = isGuard(event.state);
    if (removing) {
      removing = false;
      onEntry = landedOnEntry;
      reconcile();
      return;
    }
    if (onEntry && !landedOnEntry) {
      // The student's back removed the entry: the app goes back once, then the entry returns if still needed.
      onEntry = false;
      onBack();
      reconcile();
      return;
    }
    // Forward onto an app entry: it opens nothing and is kept only while the app needs one.
    onEntry = landedOnEntry;
    reconcile();
  };

  win.addEventListener('popstate', onPopState);
  return {
    sync: (isNeeded) => {
      needed = isNeeded;
      reconcile();
    },
    dispose: () => {
      disposed = true;
      win.removeEventListener('popstate', onPopState);
    }
  };
}
