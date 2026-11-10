// @vitest-environment jsdom

import { createWebBackHistory } from '../../src/ui/web-back-history';

// Redesign 2026-11 §4 "R1-5 구현 기준" (웹 뒤로가기): while a sheet, a dialog or Practice is up the web build keeps
// one app entry in the browser history. A browser back that removes it runs the app's back action once, and the
// entry comes back while it is still needed; an in-app close removes it, so a closed screen never reopens and a back
// without the entry leaves the page. Forward reopens nothing and a reload over an old entry tidies it up.

const GUARD = { vocalDrill: 'guard' };

interface FakeEntry {
  state: unknown;
}

/**
 * A browser session history: pushState adds an entry after the current one and drops the forward ones, and
 * history.back() is a traversal the browser runs later, like a real one. The student's back and forward run at
 * once; a back from the first entry leaves the page.
 */
function createFakeBrowser(initialStates: unknown[] = [null], initialIndex = initialStates.length - 1) {
  const entries: FakeEntry[] = initialStates.map((state) => ({ state }));
  let index = initialIndex;
  let left = false;
  const queued: number[] = [];
  const listeners = new Set<EventListener>();
  const pushState = vi.fn((state: unknown) => {
    entries.splice(index + 1);
    entries.push({ state });
    index += 1;
  });
  const back = vi.fn(() => {
    queued.push(-1);
  });
  const traverse = (delta: number) => {
    const next = index + delta;
    if (next < 0) {
      left = true;
      return;
    }
    if (next >= entries.length) {
      return;
    }
    index = next;
    const event = new PopStateEvent('popstate', { state: entries[index].state });
    for (const listener of [...listeners]) {
      listener(event);
    }
  };
  const win = {
    history: {
      get state() {
        return entries[index].state;
      },
      get length() {
        return entries.length;
      },
      pushState,
      back
    },
    addEventListener: vi.fn((type: string, listener: EventListener) => {
      if (type === 'popstate') {
        listeners.add(listener);
      }
    }),
    removeEventListener: vi.fn((type: string, listener: EventListener) => {
      if (type === 'popstate') {
        listeners.delete(listener);
      }
    })
  };
  return {
    win: win as unknown as Window,
    pushState,
    back,
    /** Runs the traversals history.back() queued, in order. */
    deliver: () => {
      while (queued.length > 0) {
        traverse(queued.shift() ?? 0);
      }
    },
    userBack: () => traverse(-1),
    userForward: () => traverse(1),
    pendingTraversals: () => queued.length,
    states: () => entries.map((entry) => entry.state),
    index: () => index,
    left: () => left,
    listenerCount: () => listeners.size
  };
}

function guardCount(states: unknown[]): number {
  return states.filter((state) => JSON.stringify(state) === JSON.stringify(GUARD)).length;
}

describe('the web back history (redesign §4 R1-5 웹 뒤로가기)', () => {
  it('adds one app entry when one is needed and none for a state that needs none', () => {
    const browser = createFakeBrowser();
    const history = createWebBackHistory({ win: browser.win, enabled: true, onBack: vi.fn() });

    history.sync(false);
    expect(browser.pushState).not.toHaveBeenCalled();

    history.sync(true);
    history.sync(true);
    expect(browser.pushState).toHaveBeenCalledOnce();
    expect(browser.pushState.mock.calls[0][0]).toEqual(GUARD);
    expect(browser.states()).toEqual([null, GUARD]);
  });

  it('runs the app back action once when a browser back removes the entry, and adds it again while still needed', () => {
    const browser = createFakeBrowser();
    const needed = { value: true };
    let history: ReturnType<typeof createWebBackHistory> | null = null;
    const onBack = vi.fn(() => {
      // The back closed a sheet over Practice: Practice still needs its entry, which the app reports.
      history?.sync(needed.value);
    });
    history = createWebBackHistory({ win: browser.win, enabled: true, onBack });
    history.sync(true);

    browser.userBack();

    expect(onBack).toHaveBeenCalledOnce();
    expect(browser.states()).toEqual([null, GUARD]);
    expect(browser.index()).toBe(1);
    expect(browser.left()).toBe(false);
  });

  it('adds the entry again after a back the app ignored without reporting anything (a song being prepared)', () => {
    const browser = createFakeBrowser();
    const onBack = vi.fn();
    const history = createWebBackHistory({ win: browser.win, enabled: true, onBack });
    history.sync(true);

    browser.userBack();

    expect(onBack).toHaveBeenCalledOnce();
    expect(browser.pushState).toHaveBeenCalledTimes(2);
    expect(browser.index()).toBe(1);
  });

  it('leaves the entry out after a back that ended the state needing it', () => {
    const browser = createFakeBrowser();
    let history: ReturnType<typeof createWebBackHistory> | null = null;
    const onBack = vi.fn(() => history?.sync(false));
    history = createWebBackHistory({ win: browser.win, enabled: true, onBack });
    history.sync(true);

    browser.userBack();

    expect(onBack).toHaveBeenCalledOnce();
    expect(browser.pushState).toHaveBeenCalledOnce();
    expect(browser.back).not.toHaveBeenCalled();
    expect(browser.index()).toBe(0);
    browser.userBack();
    expect(browser.left()).toBe(true);
    expect(onBack).toHaveBeenCalledOnce();
  });

  it('removes the entry itself when an in-app close ends the state, without running the back action', () => {
    const browser = createFakeBrowser();
    const onBack = vi.fn();
    const history = createWebBackHistory({ win: browser.win, enabled: true, onBack });
    history.sync(true);

    history.sync(false);
    expect(browser.back).toHaveBeenCalledOnce();
    browser.deliver();

    expect(onBack).not.toHaveBeenCalled();
    expect(browser.index()).toBe(0);
    // The closed screen does not reopen: the next back leaves the page.
    browser.userBack();
    expect(browser.left()).toBe(true);
    expect(onBack).not.toHaveBeenCalled();
  });

  it('removes the entry once however often the app reports the state ended before the removal arrived', () => {
    const browser = createFakeBrowser();
    const history = createWebBackHistory({ win: browser.win, enabled: true, onBack: vi.fn() });
    history.sync(true);

    history.sync(false);
    history.sync(false);
    browser.deliver();
    history.sync(false);

    expect(browser.back).toHaveBeenCalledOnce();
    expect(browser.index()).toBe(0);
  });

  it('waits for an in-app removal to arrive before adding the entry again', () => {
    const browser = createFakeBrowser();
    const history = createWebBackHistory({ win: browser.win, enabled: true, onBack: vi.fn() });
    history.sync(true);
    history.sync(false);

    // Practice is opened again before the browser ran the removal.
    history.sync(true);
    expect(browser.pushState).toHaveBeenCalledOnce();

    browser.deliver();
    expect(browser.pushState).toHaveBeenCalledTimes(2);
    expect(browser.states()).toEqual([null, GUARD]);
    expect(browser.index()).toBe(1);
  });

  it('keeps no entry when the state is needed and ended again while a removal is on its way', () => {
    const browser = createFakeBrowser();
    const history = createWebBackHistory({ win: browser.win, enabled: true, onBack: vi.fn() });
    history.sync(true);
    history.sync(false);
    history.sync(true);
    history.sync(false);

    browser.deliver();

    expect(browser.pushState).toHaveBeenCalledOnce();
    expect(browser.back).toHaveBeenCalledOnce();
    expect(browser.index()).toBe(0);
  });

  it('treats a student back right after an in-app close as a back with no entry, which leaves the page', () => {
    const browser = createFakeBrowser();
    const onBack = vi.fn();
    const history = createWebBackHistory({ win: browser.win, enabled: true, onBack });
    history.sync(true);
    history.sync(false);

    // The app's removal arrives first, then the student's back.
    browser.deliver();
    browser.userBack();

    expect(onBack).not.toHaveBeenCalled();
    expect(browser.left()).toBe(true);
  });

  it('reopens nothing on forward: an entry entered by forward is removed again while nothing needs it', () => {
    const browser = createFakeBrowser();
    const onBack = vi.fn();
    const history = createWebBackHistory({ win: browser.win, enabled: true, onBack });
    history.sync(true);
    history.sync(false);
    browser.deliver();
    expect(browser.index()).toBe(0);

    browser.userForward();
    expect(browser.index()).toBe(1);
    expect(browser.back).toHaveBeenCalledTimes(2);
    browser.deliver();

    expect(onBack).not.toHaveBeenCalled();
    expect(browser.index()).toBe(0);
    expect(browser.pushState).toHaveBeenCalledOnce();
  });

  it('keeps an entry entered by forward while the state needs one, without adding another', () => {
    const browser = createFakeBrowser();
    const onBack = vi.fn();
    let history: ReturnType<typeof createWebBackHistory> | null = null;
    history = createWebBackHistory({ win: browser.win, enabled: true, onBack: () => {
      onBack();
      history?.sync(true);
    } });
    history.sync(true);
    history.sync(false);
    browser.deliver();
    // A sheet is opened again but its push has nowhere to go yet: the student goes forward first.
    browser.userForward();
    history.sync(true);
    browser.deliver();

    expect(guardCount(browser.states())).toBe(1);
    expect(browser.index()).toBe(1);
    expect(onBack).not.toHaveBeenCalled();
  });

  it('tidies an entry a previous load left behind: removed when nothing needs it, kept when something does', () => {
    const reloaded = createFakeBrowser([null, GUARD]);
    const history = createWebBackHistory({ win: reloaded.win, enabled: true, onBack: vi.fn() });

    history.sync(false);
    expect(reloaded.back).toHaveBeenCalledOnce();
    reloaded.deliver();
    expect(reloaded.index()).toBe(0);
    expect(reloaded.pushState).not.toHaveBeenCalled();

    const kept = createFakeBrowser([null, GUARD]);
    const keeping = createWebBackHistory({ win: kept.win, enabled: true, onBack: vi.fn() });
    keeping.sync(true);
    expect(kept.pushState).not.toHaveBeenCalled();
    expect(kept.back).not.toHaveBeenCalled();
  });

  it('does not take a reload over an older entry with another state for its own', () => {
    const browser = createFakeBrowser([null, { other: 'app state' }]);
    const history = createWebBackHistory({ win: browser.win, enabled: true, onBack: vi.fn() });

    history.sync(false);

    expect(browser.back).not.toHaveBeenCalled();
    expect(browser.pushState).not.toHaveBeenCalled();
  });

  it('never runs the back action twice for one browser back', () => {
    const browser = createFakeBrowser();
    const onBack = vi.fn();
    let history: ReturnType<typeof createWebBackHistory> | null = null;
    history = createWebBackHistory({ win: browser.win, enabled: true, onBack: () => {
      onBack();
      history?.sync(true);
      history?.sync(true);
    } });
    history.sync(true);

    browser.userBack();
    browser.deliver();

    expect(onBack).toHaveBeenCalledOnce();
    expect(guardCount(browser.states())).toBe(1);
  });

  it('touches no history and listens to nothing when disabled (the native apps)', () => {
    const browser = createFakeBrowser([null, GUARD]);
    const onBack = vi.fn();
    const history = createWebBackHistory({ win: browser.win, enabled: false, onBack });

    history.sync(true);
    history.sync(false);
    browser.userBack();

    expect(browser.pushState).not.toHaveBeenCalled();
    expect(browser.back).not.toHaveBeenCalled();
    expect(browser.listenerCount()).toBe(0);
    expect(onBack).not.toHaveBeenCalled();
  });

  it('stops listening and changes nothing more once disposed', () => {
    const browser = createFakeBrowser();
    const onBack = vi.fn();
    const history = createWebBackHistory({ win: browser.win, enabled: true, onBack });
    history.sync(true);
    expect(browser.listenerCount()).toBe(1);

    history.dispose();
    browser.userBack();
    history.sync(true);
    history.sync(false);

    expect(browser.listenerCount()).toBe(0);
    expect(onBack).not.toHaveBeenCalled();
    expect(browser.pushState).toHaveBeenCalledOnce();
    expect(browser.back).not.toHaveBeenCalled();
  });

  it('works with the browser history of a real page, whose back arrives later', async () => {
    window.history.replaceState(null, '');
    const lengthBefore = window.history.length;
    const onBack = vi.fn();
    const history = createWebBackHistory({ win: window, enabled: true, onBack });
    try {
      history.sync(true);
      expect(window.history.state).toEqual(GUARD);
      expect(window.history.length).toBe(lengthBefore + 1);

      history.sync(false);
      await vi.waitFor(() => expect(window.history.state).toBeNull());
      expect(onBack).not.toHaveBeenCalled();
    } finally {
      history.dispose();
    }
  });
});
