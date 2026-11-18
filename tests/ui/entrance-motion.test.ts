// @vitest-environment jsdom

import {
  OVERLAY_ENTRANCE_MS,
  VIEW_ENTRANCE_MS,
  applyViewEntrance,
  carryEntrances,
  nextViewEntrance,
  watchOverlayEntrances
} from '../../src/ui/entrance-motion';

// redesign-2026-11.md §9-10 "글자와 움직임": a new screen fades in, a tab's content rises in under a still tab bar,
// a sheet or dialog that opens comes in, and a redraw neither moves anything again nor cuts a running entrance.
const isTab = (view: string) => view === 'home' || view === 'my-songs' || view === 'history';
const flush = () => new Promise<void>((resolve) => { queueMicrotask(resolve); });

describe('the entrance of a screen (redesign §9-10)', () => {
  it('starts none for the first screen the app shows', () => {
    expect(nextViewEntrance(null, undefined, 'home', isTab, 1_000)).toBeNull();
  });

  it('starts a fade when the screen changes and a tab entrance only between two tabs', () => {
    expect(nextViewEntrance(null, 'home', 'settings', isTab, 1_000)).toEqual({ view: 'settings', tabs: false, startedAt: 1_000 });
    expect(nextViewEntrance(null, 'settings', 'home', isTab, 1_000)).toEqual({ view: 'home', tabs: false, startedAt: 1_000 });
    expect(nextViewEntrance(null, 'home', 'history', isTab, 1_000)).toEqual({ view: 'history', tabs: true, startedAt: 1_000 });
    expect(nextViewEntrance(null, 'practice', 'warmup-program', isTab, 1_000)).toEqual({ view: 'warmup-program', tabs: false, startedAt: 1_000 });
  });

  it('keeps a running entrance through a redraw of the same screen and ends it after its time', () => {
    const entrance = nextViewEntrance(null, 'home', 'settings', isTab, 1_000);
    expect(nextViewEntrance(entrance, 'settings', 'settings', isTab, 1_000 + VIEW_ENTRANCE_MS - 1)).toBe(entrance);
    expect(nextViewEntrance(entrance, 'settings', 'settings', isTab, 1_000 + VIEW_ENTRANCE_MS)).toBeNull();
  });

  it('starts nothing for a redraw of the same screen without an entrance, and a new one for a change back', () => {
    expect(nextViewEntrance(null, 'settings', 'settings', isTab, 1_000)).toBeNull();
    const entrance = nextViewEntrance(null, 'home', 'settings', isTab, 1_000);
    expect(nextViewEntrance(entrance, 'settings', 'home', isTab, 1_050)).toEqual({ view: 'home', tabs: false, startedAt: 1_050 });
  });

  it('drops an entrance that belongs to another screen than the one redrawn', () => {
    const stale = { view: 'history', tabs: true, startedAt: 1_000 };
    expect(nextViewEntrance(stale, 'settings', 'settings', isTab, 1_010)).toBeNull();
  });

  it('marks a fresh screen with the entrance class and how far into it the entrance already is', () => {
    const shell = document.createElement('main');
    applyViewEntrance(shell, { view: 'settings', tabs: false, startedAt: 1_000 }, 1_000);
    expect(shell.classList.contains('view-entering')).toBe(true);
    expect(shell.classList.contains('tab-entering')).toBe(false);
    expect(shell.style.getPropertyValue('--entrance-delay')).toBe('0ms');

    const redrawn = document.createElement('main');
    applyViewEntrance(redrawn, { view: 'history', tabs: true, startedAt: 1_000 }, 1_120);
    expect(redrawn.classList.contains('tab-entering')).toBe(true);
    expect(redrawn.classList.contains('view-entering')).toBe(false);
    expect(redrawn.style.getPropertyValue('--entrance-delay')).toBe('-120ms');
  });

  it('marks nothing without an entrance', () => {
    const shell = document.createElement('main');
    shell.className = 'app-shell';
    applyViewEntrance(shell, null, 1_000);
    expect(shell.className).toBe('app-shell');
    expect(shell.getAttribute('style')).toBeNull();
  });

  it('carries a running entrance onto the page a patch in place copies from, so the patch changes nothing of it', () => {
    const current = document.createElement('main');
    current.className = 'app-shell';
    applyViewEntrance(current, { view: 'my-songs', tabs: true, startedAt: 1_000 }, 1_040);
    const wanted = document.createElement('main');
    wanted.className = 'app-shell';
    carryEntrances(current, wanted);
    expect(wanted.className).toBe(current.className);
    expect(wanted.getAttribute('style')).toBe(current.getAttribute('style'));

    const plain = document.createElement('main');
    plain.className = 'app-shell';
    const next = document.createElement('main');
    next.className = 'app-shell';
    carryEntrances(plain, next);
    expect(next.className).toBe('app-shell');
    expect(next.getAttribute('style')).toBeNull();
  });
});

describe('the entrance of a sheet or dialog (redesign §9-10)', () => {
  let root: HTMLDivElement;
  let clock: number;
  let watcher: { disconnect(): void } | null;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.append(root);
    clock = 1_000;
    watcher = null;
  });

  afterEach(() => {
    watcher?.disconnect();
    root.remove();
  });

  const watch = () => {
    watcher = watchOverlayEntrances(root, () => clock);
  };
  const layer = (id: string, hidden: boolean) => `<div class="sheet-layer" data-sheet-layer="${id}"${hidden ? ' hidden' : ''}><div class="sheet-backdrop"></div><section class="bottom-sheet"></section></div>`;
  const sheet = (id: string) => root.querySelector<HTMLElement>(`[data-sheet-layer="${id}"]`)!; // the test just drew it
  const delay = (element: Element) => (element as HTMLElement).style.getPropertyValue('--entrance-delay');

  it('lets a closed sheet be and brings it in when it opens', async () => {
    root.innerHTML = `<main class="app-shell">${layer('settings', true)}</main>`;
    watch();
    await flush();
    expect(sheet('settings').classList.contains('is-entering')).toBe(false);

    clock = 2_000;
    sheet('settings').hidden = false;
    await flush();
    expect(sheet('settings').classList.contains('is-entering')).toBe(true);
    expect(delay(sheet('settings'))).toBe('0ms');
  });

  it('brings in a sheet drawn open, continues it when the sheet is drawn again while it comes in, and moves none drawn later', async () => {
    watch();
    root.innerHTML = `<main class="app-shell">${layer('add-song', false)}</main>`;
    await flush();
    expect(sheet('add-song').classList.contains('is-entering')).toBe(true);
    expect(delay(sheet('add-song'))).toBe('0ms');

    clock = 1_100;
    root.innerHTML = `<main class="app-shell">${layer('add-song', false)}</main>`;
    await flush();
    expect(sheet('add-song').classList.contains('is-entering')).toBe(true);
    expect(delay(sheet('add-song'))).toBe('-100ms');

    clock = 1_000 + OVERLAY_ENTRANCE_MS;
    root.innerHTML = `<main class="app-shell">${layer('add-song', false)}</main>`;
    await flush();
    expect(sheet('add-song').classList.contains('is-entering')).toBe(false);
  });

  it('does not restart the entrance of a sheet that is still the same element', async () => {
    watch();
    root.innerHTML = `<main class="app-shell">${layer('range', false)}</main>`;
    await flush();
    const element = sheet('range');
    clock = 1_100;
    element.querySelector('section')!.append(document.createElement('p')); // a redraw inside the open sheet
    await flush();
    expect(delay(element)).toBe('0ms');
  });

  it('brings a sheet in again after it closed and opened, and forgets it while closed', async () => {
    watch();
    root.innerHTML = `<main class="app-shell">${layer('range', false)}</main>`;
    await flush();
    clock = 1_100;
    root.innerHTML = `<main class="app-shell">${layer('range', false)}</main>`; // drawn again 100 ms into its entrance
    await flush();
    expect(delay(sheet('range'))).toBe('-100ms');
    clock = 5_000;
    sheet('range').hidden = true;
    await flush();
    expect(sheet('range').classList.contains('is-entering')).toBe(false);

    clock = 5_100;
    sheet('range').hidden = false;
    await flush();
    expect(sheet('range').classList.contains('is-entering')).toBe(true);
    expect(delay(sheet('range'))).toBe('0ms');
  });

  it('brings in a sheet opened by a fresh render after it was closed by one', async () => {
    watch();
    root.innerHTML = `<main class="app-shell">${layer('range', false)}</main>`;
    await flush();
    clock = 5_000;
    root.innerHTML = `<main class="app-shell">${layer('range', true)}</main>`;
    await flush();
    clock = 5_050;
    root.innerHTML = `<main class="app-shell">${layer('range', false)}</main>`;
    await flush();
    expect(sheet('range').classList.contains('is-entering')).toBe(true);
    expect(delay(sheet('range'))).toBe('0ms');
  });

  it('tells sheets apart by name: a second sheet comes in although the first was open', async () => {
    watch();
    root.innerHTML = `<main class="app-shell">${layer('settings', false)}${layer('range', true)}</main>`;
    await flush();
    clock = 3_000;
    root.innerHTML = `<main class="app-shell">${layer('settings', true)}${layer('range', false)}</main>`;
    await flush();
    expect(sheet('range').classList.contains('is-entering')).toBe(true);
    expect(delay(sheet('range'))).toBe('0ms');
  });

  it('brings in the comparison, a dialog and its backdrop, each by its own name', async () => {
    watch();
    root.innerHTML = '<main class="app-shell"><div class="dialog-backdrop" data-dialog-backdrop data-action="cancel-delete-template"></div>'
      + '<section class="confirm-dialog" aria-labelledby="delete-template-title"></section>'
      + '<div class="compare-layer" data-compare-layer></div></main>';
    await flush();
    for (const selector of ['.dialog-backdrop', '.confirm-dialog', '[data-compare-layer]']) {
      expect(root.querySelector(selector)!.classList.contains('is-entering'), selector).toBe(true);
    }

    clock = 1_000 + OVERLAY_ENTRANCE_MS + 1;
    root.innerHTML = '<main class="app-shell"><div class="dialog-backdrop" data-dialog-backdrop data-action="cancel-delete-template"></div>'
      + '<section class="confirm-dialog" aria-labelledby="delete-template-title"></section>'
      + '<section class="confirm-dialog" aria-labelledby="recording-notice-title"></section></main>';
    await flush();
    const [deletion, notice] = Array.from(root.querySelectorAll('.confirm-dialog'));
    expect(deletion!.classList.contains('is-entering')).toBe(false);
    expect(notice!.classList.contains('is-entering')).toBe(true);
    expect(root.querySelector('.dialog-backdrop')!.classList.contains('is-entering')).toBe(false);

    // The backdrop of another dialog is another backdrop, though the first one is still shown.
    clock += 10;
    root.innerHTML = '<main class="app-shell"><div class="dialog-backdrop" data-dialog-backdrop data-action="cancel-delete-template"></div>'
      + '<div class="dialog-backdrop" data-dialog-backdrop data-action="cancel-recording-preflight"></div></main>';
    await flush();
    const [kept, other] = Array.from(root.querySelectorAll('.dialog-backdrop'));
    expect(kept!.classList.contains('is-entering')).toBe(false);
    expect(other!.classList.contains('is-entering')).toBe(true);
  });

  it('stops watching once disconnected', async () => {
    watch();
    watcher!.disconnect();
    watcher = null;
    root.innerHTML = `<main class="app-shell">${layer('settings', false)}</main>`;
    await flush();
    expect(sheet('settings').classList.contains('is-entering')).toBe(false);
  });
});
