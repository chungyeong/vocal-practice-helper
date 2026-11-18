// @vitest-environment jsdom

import { renderApp, type LocalPracticeApp, type RenderAppOptions } from '../../src/ui/app';
import type { HistoryRecord } from '../../src/storage/local-store';
import { VIEW_ENTRANCE_MS } from '../../src/ui/entrance-motion';

// redesign-2026-11.md §9-10 "글자와 움직임" through the real app: which render starts a screen entrance, which one
// continues it, and that a sheet opened in the app comes in.
describe('screen and sheet entrances through the app (redesign §9-10)', () => {
  let root: HTMLDivElement;
  let apps: LocalPracticeApp[] = [];
  let clock: number;

  beforeEach(() => {
    window.history.replaceState(null, '');
    root = document.createElement('div');
    document.body.append(root);
    clock = 10_000;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    vi.stubGlobal('scrollTo', vi.fn());
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
  });

  afterEach(() => {
    apps.forEach((app) => app.destroy());
    apps = [];
    root.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const flush = () => new Promise<void>((resolve) => { queueMicrotask(resolve); });
  const shell = () => root.querySelector<HTMLElement>('.app-shell')!; // every view renders one
  const press = (selector: string) => {
    const element = root.querySelector<HTMLElement>(selector);
    if (!element) {
      throw new Error(`nothing matches ${selector}`);
    }
    element.click();
  };
  const entering = () => ({
    view: shell().classList.contains('view-entering'),
    tab: shell().classList.contains('tab-entering'),
    delay: shell().style.getPropertyValue('--entrance-delay')
  });

  function mount(options: RenderAppOptions = {}): LocalPracticeApp {
    const app = renderApp(root, { locale: 'ko', languagePreference: 'ko', onStartPitchMonitor: () => undefined, onListRecordings: async () => [], ...options });
    apps.push(app);
    return app;
  }

  it('does not move the first screen', () => {
    mount();
    expect(shell().dataset.view).toBe('home');
    expect(entering()).toEqual({ view: false, tab: false, delay: '' });
  });

  it('fades in a screen that is opened, and the screen the back button returns to', () => {
    mount();
    press('[data-action="open-settings"]');
    expect(shell().dataset.view).toBe('settings');
    expect(entering()).toEqual({ view: true, tab: false, delay: '0ms' });

    clock += 1_000;
    press('.notebook-header button');
    expect(shell().dataset.view).toBe('home');
    expect(entering()).toEqual({ view: true, tab: false, delay: '0ms' });
  });

  it('brings in only the content of a tab between tabs, continues it when the tab is drawn again, and ends it after its time', async () => {
    let arrive: (records: HistoryRecord[]) => void = () => undefined;
    mount({ onListHistory: () => new Promise<HistoryRecord[]>((resolve) => { arrive = resolve; }) });
    press('[data-tab-bar] [data-action="open-history"]');
    expect(shell().dataset.view).toBe('history');
    expect(entering()).toEqual({ view: false, tab: true, delay: '0ms' });

    clock += 90;
    arrive([]);
    await vi.waitFor(() => expect(root.querySelector('[data-history-empty]')).not.toBeNull());
    expect(entering()).toEqual({ view: false, tab: true, delay: '-90ms' });

    clock += VIEW_ENTRANCE_MS;
    press('[data-tab-bar] [data-action="open-history"]');
    expect(shell().dataset.view).toBe('history');
    expect(entering()).toEqual({ view: false, tab: false, delay: '' });
  });

  it('keeps the entrance of My songs when its page is patched in place', async () => {
    mount();
    press('[data-tab-bar] [data-action="open-my-songs"]');
    const page = shell();
    expect(entering()).toEqual({ view: false, tab: true, delay: '0ms' });

    clock += 50;
    apps[0]!.setTemplates([]); // a redraw of My songs patches the page that is there
    await flush();
    expect(shell()).toBe(page);
    expect(entering()).toEqual({ view: false, tab: true, delay: '0ms' });
  });

  it('keeps the entrance of a sheet as it is when My songs is patched in place under it', async () => {
    mount();
    press('[data-tab-bar] [data-action="open-my-songs"]');
    press('[data-action="open-add-song-sheet"]');
    await flush();
    const layer = root.querySelector<HTMLElement>('[data-sheet-layer="add-song"]')!; // My songs draws it
    expect(layer.classList.contains('is-entering')).toBe(true);
    expect(layer.style.getPropertyValue('--entrance-delay')).toBe('0ms');

    for (const step of [60, 40, 40]) {
      clock += step;
      apps[0]!.setTemplates([]); // a redraw of My songs patches the page that is there
      await flush();
      expect(root.querySelector('[data-sheet-layer="add-song"]')).toBe(layer);
      expect(layer.classList.contains('is-entering')).toBe(true);
      // A changed delay would move the running animation; the entrance goes on from where it is.
      expect(layer.style.getPropertyValue('--entrance-delay')).toBe('0ms');
    }
  });

  it('brings in the add-song sheet it opens, and watches nothing after the app is gone', async () => {
    mount();
    press('[data-tab-bar] [data-action="open-my-songs"]');
    press('[data-action="open-add-song-sheet"]');
    await flush();
    const layer = root.querySelector<HTMLElement>('[data-sheet-layer="add-song"]')!; // My songs draws it
    expect(layer.hidden).toBe(false);
    expect(layer.classList.contains('is-entering')).toBe(true);

    apps[0]!.destroy();
    apps = [];
    await new Promise((resolve) => { setTimeout(resolve, 0); }); // work the app had started settles first
    root.innerHTML = '<main class="app-shell"><div class="sheet-layer" data-sheet-layer="later"></div></main>';
    await flush();
    expect(root.querySelector('[data-sheet-layer="later"]')!.classList.contains('is-entering')).toBe(false);
  });
});
