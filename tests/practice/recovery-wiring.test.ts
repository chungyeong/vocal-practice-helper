// @vitest-environment jsdom

import { CatalogCopyError, recordingRecoveryMessage, uiFeedbackMessage } from '../../src/i18n/catalog';
import { createRuntimeLocale } from '../../src/i18n/runtime-locale';
import { createRecoveryWiring } from '../../src/practice/recovery-wiring';
import type { LocalRecording } from '../../src/storage/local-store';
import { renderApp, type LocalPracticeApp, type RenderAppOptions } from '../../src/ui/app';

// Failure visibility 1 and 4 through the recovery wiring main.ts uses: a list
// that cannot be loaded is reported instead of the stale one, entering Home
// retries it, a discard whose list did not load says so, a failed first load
// is a startup failure, and a recording that could not be finished carries
// the recovery guidance as catalog copy.

const INTERNAL_ERROR_TEXT = 'IndexedDB internal detail';

function interruptedRecording(id: string): LocalRecording {
  return {
    id,
    templateId: 'a',
    mimeType: 'audio/webm',
    hasVideo: false,
    width: null,
    height: null,
    frameRate: null,
    audioBitrate: 128_000,
    durationMs: 1_000,
    createdAt: 1,
    blob: new Blob(['take'], { type: 'audio/webm' }),
    isFinal: false,
    pitchSamples: []
  };
}

// Each list load takes the next outcome: a list, or an error it rejects with.
function createStore(outcomes: Array<LocalRecording[] | Error>) {
  return {
    listRecoverableRecordings: vi.fn(async () => {
      const next = outcomes.shift() ?? [];
      if (next instanceof Error) {
        throw next;
      }
      return next;
    }),
    recoverRecording: vi.fn(async (recordingId: string) => interruptedRecording(recordingId)),
    discardRecordingDraft: vi.fn(async () => undefined),
    getRecording: vi.fn(async (recordingId: string): Promise<LocalRecording | null> => ({ ...interruptedRecording(recordingId), isFinal: true }))
  };
}

function createHarness(outcomes: Array<LocalRecording[] | Error>) {
  const store = createStore(outcomes);
  const view = { setRecoverableRecordings: vi.fn(), setRecoverableRecordingsUnavailable: vi.fn(), setPracticeMessage: vi.fn() };
  const runtimeLocale = createRuntimeLocale('en', []);
  const recovery = createRecoveryWiring({ store, runtimeLocale, view: () => view });
  return { store, view, runtimeLocale, recovery };
}

async function settle(rounds = 5): Promise<void> {
  for (let round = 0; round < rounds; round += 1) {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  }
}

describe('recovery wiring (Failure visibility 4)', () => {
  it('shows a loaded list and resolves that it loaded', async () => {
    const { recovery, view } = createHarness([[interruptedRecording('r1')]]);

    await expect(recovery.refresh()).resolves.toBe(true);

    expect(view.setRecoverableRecordings).toHaveBeenCalledWith([expect.objectContaining({ id: 'r1' })]);
    expect(view.setRecoverableRecordingsUnavailable).not.toHaveBeenCalled();
  });

  it('marks the list unavailable instead of keeping the stale one when it cannot be loaded', async () => {
    const { recovery, view } = createHarness([new Error(INTERNAL_ERROR_TEXT)]);

    await expect(recovery.refresh()).resolves.toBe(false);

    expect(view.setRecoverableRecordingsUnavailable).toHaveBeenCalledTimes(1);
    expect(view.setRecoverableRecordings).not.toHaveBeenCalled();
  });

  it('reloads the list when the app retries it on entering Home', async () => {
    const { recovery, view, store } = createHarness([new Error(INTERNAL_ERROR_TEXT), [interruptedRecording('r2')]]);
    await recovery.refresh();

    recovery.handlers.onRetryRecoverableRecordings();
    await settle();

    expect(store.listRecoverableRecordings).toHaveBeenCalledTimes(2);
    expect(view.setRecoverableRecordings).toHaveBeenCalledWith([expect.objectContaining({ id: 'r2' })]);
  });

  it('discards a recording and shows the reloaded list', async () => {
    const { recovery, view, store } = createHarness([[]]);

    await expect(recovery.handlers.onDiscardRecoverableRecording('r1')).resolves.toBeUndefined();

    expect(store.discardRecordingDraft).toHaveBeenCalledWith('r1');
    expect(view.setRecoverableRecordings).toHaveBeenCalledWith([]);
  });

  it('reports a discard whose list could not be reloaded as discarded with a stale list', async () => {
    const { recovery, view, store } = createHarness([new Error(INTERNAL_ERROR_TEXT)]);

    await expect(recovery.handlers.onDiscardRecoverableRecording('r1')).resolves.toBe('list-refresh-failed');

    expect(store.discardRecordingDraft).toHaveBeenCalledWith('r1');
    expect(view.setRecoverableRecordingsUnavailable).toHaveBeenCalledTimes(1);
  });

  it('rejects a failed discard without reloading the list', async () => {
    const { recovery, store } = createHarness([[]]);
    store.discardRecordingDraft.mockRejectedValueOnce(new Error(INTERNAL_ERROR_TEXT));

    await expect(recovery.handlers.onDiscardRecoverableRecording('r1')).rejects.toThrow(INTERNAL_ERROR_TEXT);

    expect(store.listRecoverableRecordings).not.toHaveBeenCalled();
  });

  it('recovers a recording from the store', async () => {
    const { recovery, store } = createHarness([]);

    await expect(recovery.handlers.onRecoverRecording('r1')).resolves.toMatchObject({ id: 'r1' });

    expect(store.recoverRecording).toHaveBeenCalledWith('r1');
  });

  it('opens a saved recording with one store read and touches nothing else', async () => {
    const { recovery, store, view } = createHarness([]);

    await expect(recovery.handlers.onOpenSavedRecording('saved-1')).resolves.toMatchObject({ id: 'saved-1', isFinal: true });

    expect(store.getRecording).toHaveBeenCalledOnce();
    expect(store.getRecording).toHaveBeenCalledWith('saved-1');
    expect(store.recoverRecording).not.toHaveBeenCalled();
    expect(store.listRecoverableRecordings).not.toHaveBeenCalled();
    expect(store.discardRecordingDraft).not.toHaveBeenCalled();
    expect(view.setRecoverableRecordings).not.toHaveBeenCalled();
    expect(view.setRecoverableRecordingsUnavailable).not.toHaveBeenCalled();
    expect(view.setPracticeMessage).not.toHaveBeenCalled();
  });

  it('resolves no saved recording when the store no longer holds it', async () => {
    const { recovery, store } = createHarness([]);
    store.getRecording.mockResolvedValueOnce(null);

    await expect(recovery.handlers.onOpenSavedRecording('gone')).resolves.toBeNull();
  });

  it('rejects with the store failure when a saved recording cannot be read, so the app shows its own copy', async () => {
    const { recovery, store } = createHarness([]);
    const failure = new Error(INTERNAL_ERROR_TEXT);
    store.getRecording.mockRejectedValueOnce(failure);

    await expect(recovery.handlers.onOpenSavedRecording('saved-1')).rejects.toBe(failure);
  });

  it('shows the list loaded at app start', async () => {
    const { recovery, view } = createHarness([[interruptedRecording('r1')]]);

    await recovery.loadInitial();

    expect(view.setRecoverableRecordings).toHaveBeenCalledWith([expect.objectContaining({ id: 'r1' })]);
  });

  it('rejects a failed first load, so the app shows the startup failure screen instead of Home', async () => {
    const { recovery, view } = createHarness([new Error(INTERNAL_ERROR_TEXT)]);

    await expect(recovery.loadInitial()).rejects.toThrow(INTERNAL_ERROR_TEXT);

    expect(view.setRecoverableRecordingsUnavailable).not.toHaveBeenCalled();
    expect(view.setRecoverableRecordings).not.toHaveBeenCalled();
  });
});

describe('the failure of a recording that could not be finished (Failure visibility 1)', () => {
  const RECORDING = { fatal: () => false, current: () => true };

  it('reloads the list, says so on Practice and rejects with the English recovery guidance as catalog copy', async () => {
    const { recovery, view, store } = createHarness([[interruptedRecording('r1')]]);
    const cause = new Error(INTERNAL_ERROR_TEXT);

    const failure = await recovery.failRecordingStop(cause, RECORDING).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(CatalogCopyError);
    expect((failure as CatalogCopyError).message).toBe(recordingRecoveryMessage('en'));
    expect((failure as CatalogCopyError).cause).toBe(cause);
    expect(view.setPracticeMessage).toHaveBeenCalledWith(recordingRecoveryMessage('en'));
    expect(store.listRecoverableRecordings).toHaveBeenCalledTimes(1);
    expect(view.setRecoverableRecordings).toHaveBeenCalledWith([expect.objectContaining({ id: 'r1' })]);
  });

  it('uses the locale current when the stop fails', async () => {
    const { recovery, runtimeLocale, view } = createHarness([[]]);
    runtimeLocale.update('es');

    await expect(recovery.failRecordingStop(new Error(INTERNAL_ERROR_TEXT), RECORDING)).rejects.toThrow(recordingRecoveryMessage('es'));

    expect(view.setPracticeMessage).toHaveBeenCalledWith(recordingRecoveryMessage('es'));
  });

  it('says nothing on Practice for a recording that is no longer the current one', async () => {
    const { recovery, view } = createHarness([[]]);

    await expect(recovery.failRecordingStop(new Error(INTERNAL_ERROR_TEXT), { fatal: () => false, current: () => false }))
      .rejects.toBeInstanceOf(CatalogCopyError);

    expect(view.setPracticeMessage).not.toHaveBeenCalled();
  });

  // The list load settles a macrotask later, so a flag read before it finished sees the old value.
  function flipWhileTheListLoads(store: ReturnType<typeof createStore>, flip: () => void): void {
    store.listRecoverableRecordings.mockImplementationOnce(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
      flip();
      return [];
    });
  }

  it('reads whether the recording is current after the list reloaded: one that stopped being current gets no Practice message', async () => {
    const { recovery, view, store } = createHarness([]);
    const recording = { isCurrent: true };
    flipWhileTheListLoads(store, () => {
      recording.isCurrent = false;
    });

    await expect(recovery.failRecordingStop(new Error(INTERNAL_ERROR_TEXT), { fatal: () => false, current: () => recording.isCurrent }))
      .rejects.toBeInstanceOf(CatalogCopyError);

    expect(store.listRecoverableRecordings).toHaveBeenCalledTimes(1);
    expect(view.setPracticeMessage).not.toHaveBeenCalled();
  });

  it('reads whether the recording failed fatally after the list reloaded: one that failed meanwhile keeps its write failure and settles', async () => {
    const { recovery, view, store } = createHarness([]);
    const recording = { isFatal: false };
    flipWhileTheListLoads(store, () => {
      recording.isFatal = true;
    });

    await expect(recovery.failRecordingStop(new Error(INTERNAL_ERROR_TEXT), { fatal: () => recording.isFatal, current: () => true }))
      .resolves.toBeUndefined();

    expect(store.listRecoverableRecordings).toHaveBeenCalledTimes(1);
    expect(view.setPracticeMessage).not.toHaveBeenCalled();
  });

  it('keeps the write failure of a fatal recording: reloads the list, reports nothing more and settles', async () => {
    const { recovery, view, store } = createHarness([[]]);

    await expect(recovery.failRecordingStop(new Error(INTERNAL_ERROR_TEXT), { fatal: () => true, current: () => true })).resolves.toBeUndefined();

    expect(store.listRecoverableRecordings).toHaveBeenCalledTimes(1);
    expect(view.setPracticeMessage).not.toHaveBeenCalled();
  });
});

describe('recovery wiring with the real app', () => {
  function mount(outcomes: Array<LocalRecording[] | Error>, locale: 'en' | 'es' = 'en') {
    const store = createStore(outcomes);
    const runtimeLocale = createRuntimeLocale(locale, []);
    let app: LocalPracticeApp | null = null;
    const recovery = createRecoveryWiring({
      store,
      runtimeLocale,
      view: () => {
        if (!app) {
          throw new Error('the app is not rendered yet');
        }
        return app;
      }
    });
    const root = document.createElement('div');
    document.body.append(root);
    const onToggleRecording = vi.fn<NonNullable<RenderAppOptions['onToggleRecording']>>(async () => true);
    app = renderApp(root, { locale, languagePreference: locale, onStartPitchMonitor: () => undefined, onToggleRecording, ...recovery.handlers });
    return { root, app, store, recovery, onToggleRecording };
  }

  function currentView(root: HTMLElement): string | undefined {
    return root.querySelector<HTMLElement>('[data-view]')?.dataset.view;
  }

  function click(root: HTMLElement, selector: string): void {
    const element = root.querySelector<HTMLElement>(selector);
    if (!element) {
      throw new Error(`nothing matches ${selector}`);
    }
    element.click();
  }

  beforeEach(() => {
    document.body.innerHTML = '';
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:local'), revokeObjectURL: vi.fn() });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('clears the stale-list message of a result-page discard once the Home retry loads the list', async () => {
    const { root, app } = mount([new Error(INTERNAL_ERROR_TEXT), [interruptedRecording('r2')]]);
    app.showRecording(interruptedRecording('r1'));
    click(root, '[data-action="discard-recoverable-recording"][data-recording-id="r1"]');
    await settle();

    expect(currentView(root)).toBe('home');
    expect(root.querySelector('.home-message')?.textContent).toBe('');
    expect(root.textContent).not.toContain(uiFeedbackMessage('en', 'recording-discard-list-stale'));
    expect(root.querySelector('[data-recovery-unavailable]')).toBeNull();
    expect(root.querySelector('[data-action="recover-recording"][data-recording-id="r2"]')).not.toBeNull();
    expect(root.querySelector('[data-recording-id="r1"]')).toBeNull();
  });

  it('keeps the stale-list message on Home while the retry cannot load the list either', async () => {
    const { root, app } = mount([new Error(INTERNAL_ERROR_TEXT), new Error(INTERNAL_ERROR_TEXT)]);
    app.showRecording(interruptedRecording('r1'));
    click(root, '[data-action="discard-recoverable-recording"][data-recording-id="r1"]');
    await settle();

    expect(currentView(root)).toBe('home');
    expect(root.querySelector('.home-message')?.textContent).toBe(uiFeedbackMessage('en', 'recording-discard-list-stale'));
    expect(root.querySelector('[data-recovery-unavailable]')?.textContent).toContain(uiFeedbackMessage('en', 'recovery-list-failed'));
  });

  it.each(['en', 'es'] as const)('shows the %s recovery guidance the failed stop rejects with', async (locale) => {
    const { root, app, recovery, onToggleRecording } = mount([], locale);
    // Not the current recording, so only the rejection reaches the app.
    onToggleRecording.mockResolvedValueOnce(true).mockImplementationOnce(async () => {
      await recovery.failRecordingStop(new Error(INTERNAL_ERROR_TEXT), { fatal: () => false, current: () => false });
      return false;
    });
    app.navigate('practice');
    click(root, '[data-action="toggle-recording"]');
    click(root, '[data-action="confirm-start-recording"]');
    await settle();
    click(root, '[data-action="toggle-recording"]');
    await settle();

    expect(root.querySelector('.practice-message')?.textContent).toBe(recordingRecoveryMessage(locale));
    expect(root.textContent).not.toContain(INTERNAL_ERROR_TEXT);
  });
});
