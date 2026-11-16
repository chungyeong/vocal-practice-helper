// @vitest-environment jsdom

import type { LocalRecording } from '../../src/storage/local-store';
import { renderApp as renderProductionApp, type LocalPracticeApp, type RenderAppOptions } from '../../src/ui/app';

// Redesign 2026-11 §4 "R1-5 구현 기준" (웹 뒤로가기) through the real app and the page's browser history: one app entry
// while a sheet, a dialog or Practice is up; a browser back runs the app's back action; an in-app close removes the
// entry; tab screens, Settings, results and onboarding keep none; the native apps never touch the history.

const GUARD = { vocalDrill: 'guard' };

function createRecording(): LocalRecording {
  return {
    id: 'take-1',
    templateId: null,
    mimeType: 'audio/webm',
    hasVideo: false,
    width: null,
    height: null,
    frameRate: null,
    audioBitrate: 128_000,
    durationMs: 1_000,
    createdAt: 1,
    isFinal: true,
    blob: new Blob(['take'], { type: 'audio/webm' }),
    pitchSamples: []
  };
}

describe('the web browser history of the app (redesign §4 R1-5 웹 뒤로가기)', () => {
  let root: HTMLDivElement;
  let apps: LocalPracticeApp[] = [];
  let baseLength = 0;

  beforeEach(() => {
    window.history.replaceState(null, '');
    baseLength = window.history.length;
    root = document.createElement('div');
    document.body.append(root);
    vi.stubGlobal('scrollTo', vi.fn());
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:take'), revokeObjectURL: vi.fn() });
  });

  afterEach(async () => {
    apps.forEach((app) => app.destroy());
    apps = [];
    root.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    // Let a history traversal a test started finish before the next test looks at the history.
    await new Promise((resolve) => {
      setTimeout(resolve, 10);
    });
  });

  function mount(options: RenderAppOptions = {}): LocalPracticeApp {
    const app = renderProductionApp(root, {
      locale: 'en',
      languagePreference: 'en',
      onStartPitchMonitor: () => undefined,
      onLeavePractice: () => true,
      webBackHistory: true,
      ...options
    });
    apps.push(app);
    return app;
  }

  const view = () => root.querySelector<HTMLElement>('[data-view]')?.dataset.view;
  const click = (selector: string) => {
    const element = root.querySelector<HTMLElement>(selector);
    if (!element) {
      throw new Error(`nothing matches ${selector}`);
    }
    element.click();
  };
  const onEntry = () => JSON.stringify(window.history.state) === JSON.stringify(GUARD);
  const browserBack = () => window.history.back();

  it('keeps no entry on Home, the tabs (History too) and Settings, and a tab switch leaves the history as it is', () => {
    const pushState = vi.spyOn(window.history, 'pushState');
    mount();

    click('[data-action="open-my-songs"]');
    click('[data-tab-bar] [data-action="open-history"]');
    expect(view()).toBe('history');
    click('[data-tab-bar] [data-action="open-home"]');
    click('[data-action="open-settings"]');
    click('[data-action="open-library"]');

    expect(pushState).not.toHaveBeenCalled();
    expect(window.history.length).toBe(baseLength);
  });

  it('adds one entry for Practice and removes it when Practice is ended in the app', async () => {
    mount();

    click('[data-action="start-free-sing"]');
    expect(onEntry()).toBe(true);
    expect(window.history.length).toBe(baseLength + 1);

    click('[data-action="open-library"]');
    await vi.waitFor(() => expect(view()).toBe('home'));
    await vi.waitFor(() => expect(window.history.state).toBeNull());
  });

  it('keeps one entry for a sheet over Practice; a browser back closes the sheet, the next one leaves Practice', async () => {
    const pushState = vi.spyOn(window.history, 'pushState');
    mount();
    click('[data-action="start-free-sing"]');
    click('[data-action="open-practice-settings"]');
    expect(pushState).toHaveBeenCalledOnce();

    browserBack();
    await vi.waitFor(() => expect(root.querySelector<HTMLElement>('[data-sheet-layer="practice-settings"]')?.hidden).toBe(true));
    expect(view()).toBe('practice');
    await vi.waitFor(() => expect(onEntry()).toBe(true));
    expect(pushState).toHaveBeenCalledTimes(2);

    // Leaving Practice waits for its teardown, during which Practice still keeps its entry; once Home shows, none.
    browserBack();
    await vi.waitFor(() => expect(view()).toBe('home'));
    await vi.waitFor(() => expect(window.history.state).toBeNull());
  });

  it('closes the add-song sheet on a browser back and removes its entry after a close in the app', async () => {
    mount();
    click('[data-action="open-my-songs"]');
    click('[data-action="open-add-song-sheet"]');
    expect(onEntry()).toBe(true);

    browserBack();
    await vi.waitFor(() => expect(root.querySelector<HTMLElement>('[data-sheet-layer="add-song"]')?.hidden).toBe(true));
    expect(view()).toBe('my-songs');
    expect(window.history.state).toBeNull();

    click('[data-action="open-add-song-sheet"]');
    expect(onEntry()).toBe(true);
    click('[data-sheet="add-song"] [data-action="close-sheet"]');
    await vi.waitFor(() => expect(window.history.state).toBeNull());
    // The entry was removed by the app: no popstate reopens the closed sheet.
    expect(root.querySelector<HTMLElement>('[data-sheet-layer="add-song"]')?.hidden).toBe(true);
  });

  it('keeps the entry when a back is ignored while a song is being prepared from the sheet', async () => {
    const onAddSongFile = vi.fn(() => new Promise<never>(() => undefined));
    mount({ onAddSongFile });
    click('[data-action="open-my-songs"]');
    click('[data-action="open-add-song-sheet"]');
    const input = root.querySelector<HTMLInputElement>('[data-sheet="add-song"] input[data-song-file-input]');
    Object.defineProperty(input, 'files', { value: [new File(['audio'], 'Song.mp3', { type: 'audio/mpeg' })], configurable: true });
    input?.dispatchEvent(new Event('change', { bubbles: true }));
    expect(onAddSongFile).toHaveBeenCalledOnce();

    browserBack();
    await vi.waitFor(() => expect(onEntry()).toBe(true));

    expect(view()).toBe('my-songs');
    expect(root.querySelector<HTMLElement>('[data-sheet-layer="add-song"]')?.hidden).toBe(false);
  });

  it('stops a recording on a browser back in Practice and opens its result, which keeps no entry', async () => {
    let app: LocalPracticeApp | null = null;
    const onLeavePractice = vi.fn(() => {
      app?.showRecording(createRecording());
      return false;
    });
    app = mount({ onLeavePractice });
    click('[data-action="start-free-sing"]');

    browserBack();

    await vi.waitFor(() => expect(view()).toBe('result-audio'));
    expect(onLeavePractice).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(window.history.state).toBeNull());
  });

  it('keeps an entry for a confirmation dialog on Settings and closes it on a browser back', async () => {
    mount();
    click('[data-action="open-settings"]');
    click('[data-action="request-delete-all-data"]');
    expect(onEntry()).toBe(true);

    browserBack();

    await vi.waitFor(() => expect(root.querySelector('[data-action="cancel-delete-all-data"]')).toBeNull());
    expect(view()).toBe('settings');
    expect(window.history.state).toBeNull();
  });

  it('keeps an entry for the delete confirmation on a result and closes only it on a browser back', async () => {
    const app = mount();
    app.showRecording(createRecording());
    expect(view()).toBe('result-audio');
    expect(window.history.state).toBeNull();

    click('[data-action="request-delete-recording"]');
    expect(root.querySelector('[data-action="confirm-delete-recording"]')).not.toBeNull();
    expect(onEntry()).toBe(true);

    browserBack();

    await vi.waitFor(() => expect(root.querySelector('[data-action="confirm-delete-recording"]')).toBeNull());
    expect(view()).toBe('result-audio');
    expect(window.history.state).toBeNull();
  });

  // Launch readiness LR-6: once everything was deleted the page reloads into its initial state. A history traversal
  // started after the reload was asked for cancels it in Chromium, so the app leaves the history as it is; the next
  // load tidies the entry.
  it('leaves the history alone once everything was deleted, so the reload that follows is not cancelled', async () => {
    const onDeleteAllData = vi.fn(async () => undefined);
    mount({ onDeleteAllData });
    click('[data-action="open-settings"]');
    click('[data-action="request-delete-all-data"]');
    expect(onEntry()).toBe(true);
    const back = vi.spyOn(window.history, 'back');
    const pushState = vi.spyOn(window.history, 'pushState');

    click('[data-action="confirm-delete-all-data"]');

    await vi.waitFor(() => expect(root.querySelector('[data-action="confirm-delete-all-data"]')).toBeNull());
    await new Promise((resolve) => {
      setTimeout(resolve, 10);
    });
    expect(onDeleteAllData).toHaveBeenCalledOnce();
    expect(back).not.toHaveBeenCalled();
    expect(pushState).not.toHaveBeenCalled();
  });

  it('removes the entry and keeps following the history when another tab blocks the deletion', async () => {
    const onDeleteAllData = vi.fn(async () => {
      const error = new Error('blocked by another tab');
      error.name = 'DeleteDatabaseBlockedError';
      throw error;
    });
    mount({ onDeleteAllData });
    click('[data-action="open-settings"]');
    click('[data-action="request-delete-all-data"]');
    click('[data-action="confirm-delete-all-data"]');

    await vi.waitFor(() => expect(root.querySelector('.settings-message')?.textContent).toBe('Close this app in your other tabs, then try deleting again.'));
    expect(root.querySelector('[data-action="confirm-delete-all-data"]')).toBeNull();
    await vi.waitFor(() => expect(window.history.state).toBeNull());

    click('[data-action="request-delete-all-data"]');
    expect(onEntry()).toBe(true);
    browserBack();

    await vi.waitFor(() => expect(root.querySelector('[data-action="cancel-delete-all-data"]')).toBeNull());
    expect(view()).toBe('settings');
    expect(window.history.state).toBeNull();
  });

  it('tidies an entry an earlier load left behind when it opens on Home', async () => {
    window.history.pushState(GUARD, '');
    const back = vi.spyOn(window.history, 'back');

    mount();

    expect(back).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(window.history.state).toBeNull());
    expect(view()).toBe('home');
  });

  it('never touches the browser history without the web history (the native apps)', () => {
    const pushState = vi.spyOn(window.history, 'pushState');
    const back = vi.spyOn(window.history, 'back');
    mount({ webBackHistory: false, platform: 'android', adConsent: 'accepted' });

    click('[data-action="start-free-sing"]');
    click('[data-action="open-practice-settings"]');
    click('[data-sheet="practice-settings"] [data-action="close-sheet"]');
    click('[data-action="open-library"]');

    expect(pushState).not.toHaveBeenCalled();
    expect(back).not.toHaveBeenCalled();
  });

  it('stops following the browser history once the app is destroyed', async () => {
    const onExitRequested = vi.fn();
    const app = mount({ onExitRequested });
    click('[data-action="start-free-sing"]');

    app.destroy();
    apps = [];
    browserBack();
    await new Promise((resolve) => {
      setTimeout(resolve, 10);
    });

    expect(view()).toBe('practice');
    expect(onExitRequested).not.toHaveBeenCalled();
  });
});
