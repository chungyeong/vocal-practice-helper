// @vitest-environment jsdom

import { CatalogCopyError, recordingRecoveryMessage, uiFeedbackMessage, type AppLocale, type UiFeedbackMessageKey } from '../../src/i18n/catalog';
import { LocalPracticeStore, type LocalRecording, type PracticeTemplate } from '../../src/storage/local-store';
import { renderApp, type RenderAppOptions } from '../../src/ui/app';

// Practice reliability "Failure visibility" 1, 3, 4 and 5: every failed student
// action shows catalog copy on the view the student is on, the message survives
// unrelated re-renders of that view, and a failure never lands on a newer view.

const INTERNAL_ERROR_TEXT = 'IndexedDB internal detail';
const FAILURE_LOCALES: readonly AppLocale[] = ['en', 'ja', 'es'];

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

function songTemplate(id: string): PracticeTemplate {
  return {
    id,
    name: `Template ${id}`,
    type: 'song',
    source: { name: `${id}.mp3`, mimeType: 'audio/mpeg', durationSec: 120, sizeBytes: 1, decodeStatus: 'ready', blobKey: `${id}:source` },
    segment: null,
    semitoneShift: 0,
    loopCount: 3,
    restSeconds: 2,
    createdAt: 1,
    updatedAt: 1
  };
}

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

function mount(locale: AppLocale, options: RenderAppOptions = {}) {
  const root = document.createElement('div');
  document.body.append(root);
  const app = renderApp(root, { locale, languagePreference: locale, onStartPitchMonitor: () => undefined, ...options });
  return { root, app };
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

function homeMessage(root: HTMLElement): string {
  const line = root.querySelector('.home-message');
  if (!line) {
    throw new Error('Home renders no status line');
  }
  return line.textContent ?? '';
}

function mySongsMessage(root: HTMLElement): string {
  const line = root.querySelector('.my-songs-message');
  if (!line) {
    throw new Error('My songs renders no status line');
  }
  return line.textContent ?? '';
}

// Opens My songs, if it is not open, and the row of the song, whose menu holds Delete.
function openSongRow(root: HTMLElement, templateId: string): void {
  if (currentView(root) !== 'my-songs') {
    click(root, '[data-action="open-my-songs"]');
  }
  const toggle = root.querySelector<HTMLElement>(`[data-song-row="${templateId}"] [data-action="toggle-song-row"]`);
  if (toggle?.getAttribute('aria-expanded') !== 'true') {
    click(root, `[data-song-row="${templateId}"] [data-action="toggle-song-row"]`);
  }
}

function pickSongFile(root: HTMLElement): void {
  const input = root.querySelector<HTMLInputElement>('[data-song-file-input]');
  if (!input) {
    throw new Error('no song file input');
  }
  Object.defineProperty(input, 'files', { value: [new File(['local'], 'song.mp3', { type: 'audio/mpeg' })] });
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

function resultMessage(root: HTMLElement): string {
  return root.querySelector('[data-result-message]')?.textContent ?? '';
}

function templateDeletionDialog(root: HTMLElement): HTMLElement | null {
  return root.querySelector<HTMLElement>('.confirm-dialog[aria-labelledby="delete-template-title"]');
}

async function settle(rounds = 5): Promise<void> {
  for (let round = 0; round < rounds; round += 1) {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  }
}

beforeEach(() => {
  document.body.innerHTML = '';
  vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:local'), revokeObjectURL: vi.fn() });
  vi.stubGlobal('scrollTo', vi.fn());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

type HomeFailure = readonly [string, UiFeedbackMessageKey, (locale: AppLocale) => { root: HTMLElement; app: ReturnType<typeof renderApp> }];

const HOME_FAILURES: readonly HomeFailure[] = [
  ['opening a template', 'template-open-failed', (locale) => {
    const mounted = mount(locale, { onOpenTemplate: () => Promise.reject(new Error(INTERNAL_ERROR_TEXT)) });
    mounted.app.setTemplates([songTemplate('a')]);
    click(mounted.root, '[data-action="open-template"][data-template-id="a"]');
    return mounted;
  }],
  ['starting the built-in warm-up', 'warmup-open-failed', (locale) => {
    const mounted = mount(locale, { onStartBuiltinWarmup: () => Promise.reject(new Error(INTERNAL_ERROR_TEXT)) });
    click(mounted.root, '[data-action="start-builtin-warmup"]');
    return mounted;
  }],
  ['adding a song from a file', 'source-open-failed', (locale) => {
    const mounted = mount(locale, { onAddSongFile: () => Promise.reject(new Error(INTERNAL_ERROR_TEXT)) });
    pickSongFile(mounted.root);
    return mounted;
  }],
  ['recovering an interrupted recording', 'recording-recover-failed', (locale) => {
    const mounted = mount(locale, { onRecoverRecording: () => Promise.reject(new Error(INTERNAL_ERROR_TEXT)) });
    mounted.app.setRecoverableRecordings([interruptedRecording('r1')]);
    click(mounted.root, '[data-action="recover-recording"][data-recording-id="r1"]');
    return mounted;
  }],
  ['discarding an interrupted recording from Home', 'recording-discard-failed', (locale) => {
    const mounted = mount(locale, { onDiscardRecoverableRecording: () => Promise.reject(new Error(INTERNAL_ERROR_TEXT)) });
    mounted.app.setRecoverableRecordings([interruptedRecording('r1')]);
    click(mounted.root, '[data-action="discard-recoverable-recording"][data-recording-id="r1"]');
    return mounted;
  }]
];

describe('a failed Home action shows its catalog copy on Home (Failure visibility 1)', () => {
  for (const locale of FAILURE_LOCALES) {
    it.each(HOME_FAILURES)(`shows the ${locale} copy, never the raw error, when %s fails`, async (_name, key, start) => {
      const { root } = start(locale);
      await settle();

      expect(currentView(root)).toBe('home');
      expect(homeMessage(root)).toBe(uiFeedbackMessage(locale, key));
      expect(root.textContent).not.toContain(INTERNAL_ERROR_TEXT);
    });

    it.each(HOME_FAILURES)(`keeps the ${locale} message of %s through unrelated Home re-renders`, async (_name, key, start) => {
      const { root, app } = start(locale);
      await settle();

      app.setTemplates([songTemplate('a'), songTemplate('b')]);
      app.setRecoverableRecordings([interruptedRecording('r2')]);

      expect(homeMessage(root)).toBe(uiFeedbackMessage(locale, key));
    });
  }

  it('clears the message when the student starts the action again and it succeeds', async () => {
    const opens = [createDeferred<PracticeTemplate | null>(), createDeferred<PracticeTemplate | null>()];
    let call = 0;
    const { root, app } = mount('en', { onOpenTemplate: () => opens[call++]?.promise ?? null });
    app.setTemplates([songTemplate('a')]);
    click(root, '[data-action="open-template"][data-template-id="a"]');
    opens[0]?.reject(new Error(INTERNAL_ERROR_TEXT));
    await settle();
    expect(homeMessage(root)).toBe(uiFeedbackMessage('en', 'template-open-failed'));

    click(root, '[data-action="open-template"][data-template-id="a"]');
    expect(homeMessage(root)).toBe('');
    opens[1]?.resolve(songTemplate('a'));
    await settle();

    expect(currentView(root)).toBe('practice');
  });
});

describe('only catalog copy a failure carries is shown as its message (Failure visibility 1)', () => {
  function practiceMessage(root: HTMLElement): string {
    return root.querySelector('.practice-message')?.textContent ?? '';
  }

  it.each(['en', 'es'] as const)('shows the %s recovery guidance a failed recording stop carries', async (locale) => {
    const onToggleRecording = vi.fn<NonNullable<RenderAppOptions['onToggleRecording']>>()
      .mockResolvedValueOnce(true)
      .mockRejectedValueOnce(new CatalogCopyError(recordingRecoveryMessage(locale), { cause: new Error(INTERNAL_ERROR_TEXT) }));
    const { root, app } = mount(locale, { onToggleRecording });
    app.navigate('practice');
    click(root, '[data-action="toggle-recording"]');
    click(root, '[data-action="confirm-start-recording"]');
    await settle();
    click(root, '[data-action="toggle-recording"]');
    await settle();

    expect(onToggleRecording).toHaveBeenCalledTimes(2);
    expect(practiceMessage(root)).toBe(recordingRecoveryMessage(locale));
    expect(root.textContent).not.toContain(INTERNAL_ERROR_TEXT);
  });

  it('shows the action copy in ko instead of the Korean text of a store error', async () => {
    const storeErrorText = '연습 설정을 찾을 수 없습니다.';
    const { root, app } = mount('ko', { onOpenTemplate: () => Promise.reject(new Error(storeErrorText)) });
    app.setTemplates([songTemplate('a')]);
    click(root, '[data-action="open-template"][data-template-id="a"]');
    await settle();

    expect(homeMessage(root)).toBe(uiFeedbackMessage('ko', 'template-open-failed'));
    expect(root.textContent).not.toContain(storeErrorText);
  });
});

describe('a failed discard on the result page is reported there (Failure visibility 1)', () => {
  it.each(FAILURE_LOCALES)('shows the %s discard failure on the recovered recording result', async (locale) => {
    const { root, app } = mount(locale, { onDiscardRecoverableRecording: () => Promise.reject(new Error(INTERNAL_ERROR_TEXT)) });
    app.showRecording(interruptedRecording('r1'));
    click(root, '[data-action="discard-recoverable-recording"][data-recording-id="r1"]');
    await settle();

    expect(currentView(root)).toBe('result-audio');
    expect(resultMessage(root)).toBe(uiFeedbackMessage(locale, 'recording-discard-failed'));
    expect(root.textContent).not.toContain(INTERNAL_ERROR_TEXT);
  });

  it('opens Home and says the list could not be refreshed when the discard succeeded but its list did not', async () => {
    const { root, app } = mount('en', { onDiscardRecoverableRecording: async () => 'list-refresh-failed' as const });
    app.showRecording(interruptedRecording('r1'));
    click(root, '[data-action="discard-recoverable-recording"][data-recording-id="r1"]');
    await settle();

    expect(currentView(root)).toBe('home');
    expect(homeMessage(root)).toBe(uiFeedbackMessage('en', 'recording-discard-list-stale'));
    expect(root.querySelector('[data-recording-id="r1"]')).toBeNull();
  });

  it('says the list could not be refreshed on Home when a Home discard succeeded but its list did not', async () => {
    const { root, app } = mount('es', { onDiscardRecoverableRecording: async () => 'list-refresh-failed' as const });
    app.setRecoverableRecordings([interruptedRecording('r1'), interruptedRecording('r2')]);
    click(root, '[data-action="discard-recoverable-recording"][data-recording-id="r1"]');
    await settle();

    expect(homeMessage(root)).toBe(uiFeedbackMessage('es', 'recording-discard-list-stale'));
    expect(root.querySelector('[data-action="recover-recording"][data-recording-id="r1"]')).toBeNull();
    app.setTemplates([songTemplate('a')]);
    expect(homeMessage(root)).toBe(uiFeedbackMessage('es', 'recording-discard-list-stale'));
  });
});

describe('a failed template deletion never leaves an open dialog without a message (Failure visibility 3)', () => {
  function startDeletion(locale: AppLocale, onDeleteTemplate: RenderAppOptions['onDeleteTemplate']) {
    const mounted = mount(locale, { onDeleteTemplate });
    mounted.app.setTemplates([songTemplate('a'), songTemplate('b')]);
    openSongRow(mounted.root, 'a');
    click(mounted.root, '[data-action="request-delete-template"][data-template-id="a"]');
    click(mounted.root, '[data-action="confirm-delete-template"]');
    return mounted;
  }

  it.each(FAILURE_LOCALES)('keeps the dialog open with the %s failure inside it', async (locale) => {
    const { root } = startDeletion(locale, () => Promise.reject(new Error(INTERNAL_ERROR_TEXT)));
    await settle();

    const dialog = templateDeletionDialog(root);
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain(uiFeedbackMessage(locale, 'template-delete-failed'));
    expect(root.textContent).not.toContain(INTERNAL_ERROR_TEXT);
  });

  it('keeps the dialog and its failure through an unrelated My songs re-render', async () => {
    const { root, app } = startDeletion('en', () => Promise.reject(new Error(INTERNAL_ERROR_TEXT)));
    await settle();

    app.setTemplates([songTemplate('a'), songTemplate('b'), songTemplate('c')]);

    expect(templateDeletionDialog(root)?.textContent).toContain(uiFeedbackMessage('en', 'template-delete-failed'));
  });

  it('closes the dialog together with its failure on Cancel and retries the deletion on Delete', async () => {
    const deletions = [createDeferred<void>(), createDeferred<void>()];
    let call = 0;
    const onDeleteTemplate = vi.fn(() => deletions[call++]?.promise);
    const { root } = startDeletion('en', onDeleteTemplate);
    deletions[0]?.reject(new Error(INTERNAL_ERROR_TEXT));
    await settle();

    click(root, '[data-action="confirm-delete-template"]');
    expect(templateDeletionDialog(root)?.textContent).not.toContain(uiFeedbackMessage('en', 'template-delete-failed'));
    deletions[1]?.resolve(undefined);
    await settle();

    expect(onDeleteTemplate).toHaveBeenCalledTimes(2);
    expect(templateDeletionDialog(root)).toBeNull();
    expect(root.querySelector('[data-template-id="a"]')).toBeNull();

    openSongRow(root, 'b');
    click(root, '[data-action="request-delete-template"][data-template-id="b"]');
    click(root, '[data-action="cancel-delete-template"]');
    expect(templateDeletionDialog(root)).toBeNull();
  });

  it('says the practice was deleted but the list could not be refreshed when only the list load failed', async () => {
    const { root, app } = startDeletion('ja', async () => 'list-refresh-failed' as const);
    await settle();

    expect(templateDeletionDialog(root)).toBeNull();
    expect(root.querySelector('[data-template-id="a"]')).toBeNull();
    expect(mySongsMessage(root)).toBe(uiFeedbackMessage('ja', 'template-delete-list-stale'));
    app.setTemplates([songTemplate('b'), songTemplate('c')]);
    expect(mySongsMessage(root)).toBe(uiFeedbackMessage('ja', 'template-delete-list-stale'));
  });

  it('does not reopen a deletion dialog on a later visit to My songs', () => {
    const { root, app } = mount('en', { onListRecordings: () => [] });
    app.setTemplates([songTemplate('a')]);
    openSongRow(root, 'a');
    click(root, '[data-action="request-delete-template"][data-template-id="a"]');
    click(root, '[data-action="open-home"]');
    click(root, '[data-action="open-my-songs"]');

    expect(currentView(root)).toBe('my-songs');
    expect(templateDeletionDialog(root)).toBeNull();
  });

  it('shows no failure of a deletion on a later visit to My songs (Failure visibility 5)', async () => {
    const deletion = createDeferred<void>();
    const { root } = startDeletion('en', () => deletion.promise);
    const mountedRoot = root;
    click(mountedRoot, '[data-action="cancel-delete-template"]');
    click(mountedRoot, '[data-action="open-home"]');
    click(mountedRoot, '[data-action="open-my-songs"]');

    deletion.reject(new Error(INTERNAL_ERROR_TEXT));
    await settle();

    expect(currentView(mountedRoot)).toBe('my-songs');
    expect(mySongsMessage(mountedRoot)).toBe('');
    expect(templateDeletionDialog(mountedRoot)).toBeNull();
  });

  it('shows no failure of an earlier deletion in a dialog reopened for the same practice after leaving My songs (Failure visibility 5)', async () => {
    const deletion = createDeferred<void>();
    const { root } = startDeletion('en', () => deletion.promise);
    click(root, '[data-action="open-home"]');
    openSongRow(root, 'a');
    click(root, '[data-action="request-delete-template"][data-template-id="a"]');

    deletion.reject(new Error(INTERNAL_ERROR_TEXT));
    await settle();

    const dialog = templateDeletionDialog(root);
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).not.toContain(uiFeedbackMessage('en', 'template-delete-failed'));
    expect(mySongsMessage(root)).toBe('');
  });
});

describe('an unavailable recovery list is reported instead of a stale one (Failure visibility 4)', () => {
  function recoveryRows(root: HTMLElement): number {
    return root.querySelectorAll('[data-action="recover-recording"]').length;
  }

  function recoveryFailure(root: HTMLElement): string | null {
    return root.querySelector('[data-recovery-unavailable]')?.textContent ?? null;
  }

  it('hides the stale rows and shows the failure on Home after a refresh failed in Practice', async () => {
    const onRetryRecoverableRecordings = vi.fn();
    const { root, app } = mount('en', {
      onRetryRecoverableRecordings,
      onOpenTemplate: async () => songTemplate('a'),
      onLeavePractice: async () => true
    });
    app.setTemplates([songTemplate('a')]);
    app.setRecoverableRecordings([interruptedRecording('r1')]);
    click(root, '[data-action="open-template"][data-template-id="a"]');
    await settle();
    expect(currentView(root)).toBe('practice');

    app.setRecoverableRecordingsUnavailable();
    click(root, '[data-action="open-library"]');
    await settle();

    expect(currentView(root)).toBe('home');
    expect(recoveryRows(root)).toBe(0);
    expect(recoveryFailure(root)).toContain(uiFeedbackMessage('en', 'recovery-list-failed'));
    expect(onRetryRecoverableRecordings).toHaveBeenCalledTimes(1);
  });

  it('retries once per entry to Home and not on unrelated Home re-renders', () => {
    const onRetryRecoverableRecordings = vi.fn();
    const { root, app } = mount('en', { onRetryRecoverableRecordings, onListRecordings: () => [] });
    app.setRecoverableRecordingsUnavailable();
    app.setTemplates([songTemplate('a')]);
    expect(onRetryRecoverableRecordings).not.toHaveBeenCalled();
    expect(recoveryFailure(root)).toContain(uiFeedbackMessage('en', 'recovery-list-failed'));

    click(root, '[data-action="open-settings"]');
    click(root, '[data-action="open-library"]');
    app.setTemplates([songTemplate('b')]);

    expect(onRetryRecoverableRecordings).toHaveBeenCalledTimes(1);
  });

  it('shows the fresh list and clears the failure after a successful load', () => {
    const { root, app } = mount('ja');
    app.setRecoverableRecordings([interruptedRecording('r1')]);
    app.setRecoverableRecordingsUnavailable();
    expect(recoveryRows(root)).toBe(0);

    app.setRecoverableRecordings([interruptedRecording('r2'), interruptedRecording('r3')]);

    expect(recoveryRows(root)).toBe(2);
    expect(recoveryFailure(root)).toBeNull();
    expect(root.textContent).not.toContain(uiFeedbackMessage('ja', 'recovery-list-failed'));
  });
});

describe('the launch gate flag is a convenience (Failure visibility 1 exception)', () => {
  const launchAdFrame = { src: 'https://ads.example/frame', sandbox: 'allow-scripts allow-popups', title: '광고' } as const;

  it('proceeds to Home without an uncaught error when storing the flag throws', () => {
    const { root } = mount('en', {
      showLaunchGate: true,
      launchAdFrame,
      onDismissLaunchGate: () => {
        throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      }
    });
    expect(currentView(root)).toBe('launch');
    // jsdom reports an error thrown by a click listener on window instead of to the caller.
    const escapedErrors: unknown[] = [];
    const captureWindowError = (event: ErrorEvent) => {
      escapedErrors.push(event.error);
      event.preventDefault();
    };
    window.addEventListener('error', captureWindowError);

    try {
      click(root, '[data-action="dismiss-launch-gate"]');
    } finally {
      window.removeEventListener('error', captureWindowError);
    }

    expect(escapedErrors).toEqual([]);
    expect(currentView(root)).toBe('home');
    expect(homeMessage(root)).toBe('');
  });

  it('proceeds to Home and reports nothing when storing the flag rejects', async () => {
    const { root } = mount('en', {
      showLaunchGate: true,
      launchAdFrame,
      onDismissLaunchGate: () => Promise.reject(new Error(INTERNAL_ERROR_TEXT))
    });

    click(root, '[data-action="dismiss-launch-gate"]');
    await settle();

    expect(currentView(root)).toBe('home');
    expect(homeMessage(root)).toBe('');
  });
});

describe('a settings handler that fails by itself is still reported (Failure visibility 2)', () => {
  function settingsMessage(root: HTMLElement): string {
    return root.querySelector('.settings-message')?.textContent ?? '';
  }

  it('says the theme was not saved when the theme handler rejects', async () => {
    const { root } = mount('es', { onListRecordings: () => [], onThemeChange: () => Promise.reject(new Error(INTERNAL_ERROR_TEXT)) });
    click(root, '[data-action="open-settings"]');
    click(root, '[data-theme-option="dark"]');
    await settle();

    expect(settingsMessage(root)).toBe(uiFeedbackMessage('es', 'settings-theme-save-failed'));
    expect(root.textContent).not.toContain(INTERNAL_ERROR_TEXT);
  });

  it('says the calibration was not saved when the calibration handler throws, without an uncaught error', async () => {
    const { root } = mount('ja', {
      onListRecordings: () => [],
      onCalibrationChange: () => {
        throw new Error(INTERNAL_ERROR_TEXT);
      }
    });
    click(root, '[data-action="open-settings"]');
    const escapedErrors: unknown[] = [];
    const captureWindowError = (event: ErrorEvent) => {
      escapedErrors.push(event.error);
      event.preventDefault();
    };
    window.addEventListener('error', captureWindowError);
    try {
      const slider = root.querySelector<HTMLInputElement>('input[name="microphone-calibration"]');
      if (!slider) {
        throw new Error('no calibration slider');
      }
      slider.value = '30';
      slider.dispatchEvent(new Event('change', { bubbles: true }));
    } finally {
      window.removeEventListener('error', captureWindowError);
    }
    await settle();

    expect(escapedErrors).toEqual([]);
    expect(settingsMessage(root)).toBe(uiFeedbackMessage('ja', 'settings-calibration-save-failed'));
  });
});

describe('a delayed stale-list result shows nothing on a later visit to Home (Failure visibility 5)', () => {
  it('shows no stale-list message of a deletion that resolves after the student left My songs and came back', async () => {
    const deletion = createDeferred<'list-refresh-failed'>();
    const { root, app } = mount('en', { onListRecordings: () => [], onDeleteTemplate: () => deletion.promise });
    app.setTemplates([songTemplate('a'), songTemplate('b')]);
    openSongRow(root, 'a');
    click(root, '[data-action="request-delete-template"][data-template-id="a"]');
    click(root, '[data-action="confirm-delete-template"]');
    click(root, '[data-action="open-home"]');
    click(root, '[data-action="open-my-songs"]');

    deletion.resolve('list-refresh-failed');
    await settle();

    expect(currentView(root)).toBe('my-songs');
    expect(mySongsMessage(root)).toBe('');
    expect(root.querySelector('[data-template-id="a"]')).toBeNull();
  });

  it('shows no stale-list message of a Home discard that resolves after the student left Home and came back', async () => {
    const discard = createDeferred<'list-refresh-failed'>();
    const { root, app } = mount('en', { onListRecordings: () => [], onDiscardRecoverableRecording: () => discard.promise });
    app.setRecoverableRecordings([interruptedRecording('r1'), interruptedRecording('r2')]);
    click(root, '[data-action="discard-recoverable-recording"][data-recording-id="r1"]');
    click(root, '[data-action="open-settings"]');
    click(root, '[data-action="open-library"]');

    discard.resolve('list-refresh-failed');
    await settle();

    expect(currentView(root)).toBe('home');
    expect(homeMessage(root)).toBe('');
  });
});

describe('deleting a recording the store no longer holds from its result page (Failure visibility 1)', () => {
  it('says the recording could not be found, in English, through the real store', async () => {
    const store = await LocalPracticeStore.open(`failure-visibility-${crypto.randomUUID()}`);
    const { root, app } = mount('en', { onDeleteRecording: (recordingId) => store.deleteRecording(recordingId) });
    app.showRecording({ ...interruptedRecording('r-missing'), isFinal: true });
    click(root, '[data-action="request-delete-recording"]');
    click(root, '[data-action="confirm-delete-recording"]');
    await settle();

    expect(currentView(root)).toBe('result-audio');
    expect(resultMessage(root)).toBe('The recording to delete could not be found. Check the recording list again.');
    expect(root.textContent).not.toContain('삭제할 녹음을 찾을 수 없습니다');
  });
});

describe('a failed warm-up or song start shows its own catalog copy (Failure visibility 1)', () => {
  const COPY = {
    'warmup-open-failed': { ko: '목 풀기를 열지 못했어요', en: 'Could not open the warm-up' },
    'source-open-failed': { ko: '원곡 파일을 이 기기에서 열 수 없습니다.', en: 'This device could not open the source audio file.' }
  } as const;

  it.each(['ko', 'en'] as const)('shows the %s warm-up copy on Home when the built-in warm-up does not open', async (locale) => {
    const { root } = mount(locale, { onStartBuiltinWarmup: () => Promise.reject(new Error(INTERNAL_ERROR_TEXT)) });
    click(root, '[data-action="start-builtin-warmup"]');
    await settle();

    expect(currentView(root)).toBe('home');
    expect(homeMessage(root)).toBe(COPY['warmup-open-failed'][locale]);
    expect(root.textContent).not.toContain(INTERNAL_ERROR_TEXT);
  });

  it.each(['ko', 'en'] as const)('shows the %s song-file copy on Home when a song file picked there is not added', async (locale) => {
    const { root } = mount(locale, { onAddSongFile: () => Promise.reject(new Error(INTERNAL_ERROR_TEXT)) });
    pickSongFile(root);
    await settle();

    expect(currentView(root)).toBe('home');
    expect(homeMessage(root)).toBe(COPY['source-open-failed'][locale]);
    expect(root.textContent).not.toContain(INTERNAL_ERROR_TEXT);
  });

  it.each(['ko', 'en'] as const)('shows the %s song-file copy in the add-song sheet when a song file picked there is not added', async (locale) => {
    const { root } = mount(locale, { onAddSongFile: () => Promise.reject(new Error(INTERNAL_ERROR_TEXT)) });
    click(root, '[data-action="open-my-songs"]');
    click(root, '[data-action="open-add-song-sheet"]');
    pickSongFile(root);
    await settle();

    expect(currentView(root)).toBe('my-songs');
    expect(root.querySelector('[data-add-song-message]')?.textContent).toBe(COPY['source-open-failed'][locale]);
    expect(mySongsMessage(root)).toBe('');
    expect(root.textContent).not.toContain(INTERNAL_ERROR_TEXT);
  });
});

describe('a saved recording that cannot be opened is reported on Settings (Failure visibility 1 and 5)', () => {
  const summaries = [{ id: 'r-1', templateId: 'a', templateName: 'Template a', hasVideo: false, durationMs: 1_000, sizeBytes: 10, createdAt: 1 }];

  function settingsMessage(root: HTMLElement): string {
    const line = root.querySelector('.settings-message');
    if (!line) {
      throw new Error('Settings renders no status line');
    }
    return line.textContent ?? '';
  }

  async function openSettings(locale: AppLocale, options: RenderAppOptions) {
    const mounted = mount(locale, { onListRecordings: async () => summaries, ...options });
    click(mounted.root, '[data-action="open-settings"]');
    await vi.waitFor(() => expect(mounted.root.querySelector('[data-action="open-saved-recording"]')).not.toBeNull());
    return mounted;
  }

  it.each(FAILURE_LOCALES)('shows the %s open failure on Settings and keeps it through an unrelated re-render', async (locale) => {
    const { root, app } = await openSettings(locale, { onOpenSavedRecording: async () => {
      throw new Error(INTERNAL_ERROR_TEXT);
    } });

    click(root, '[data-action="open-saved-recording"]');
    await settle();
    app.setCalibrationCents(5);

    expect(currentView(root)).toBe('settings');
    expect(settingsMessage(root)).toBe(uiFeedbackMessage(locale, 'recording-open-failed'));
    expect(root.textContent).not.toContain(INTERNAL_ERROR_TEXT);
  });

  it('shows the catalog copy an open failure carries instead of the generic open copy', async () => {
    const { root } = await openSettings('es', { onOpenSavedRecording: async () => {
      throw CatalogCopyError.keyed('recording-open-unreadable');
    } });

    click(root, '[data-action="open-saved-recording"]');
    await settle();

    expect(settingsMessage(root)).toBe(uiFeedbackMessage('es', 'recording-open-unreadable'));
  });

  it('clears the open failure when the student opens the recording again', async () => {
    const opening = createDeferred<LocalRecording | null>();
    const onOpenSavedRecording = vi.fn(async (): Promise<LocalRecording | null> => opening.promise)
      .mockRejectedValueOnce(new Error(INTERNAL_ERROR_TEXT));
    const { root } = await openSettings('en', { onOpenSavedRecording });
    click(root, '[data-action="open-saved-recording"]');
    await settle();
    expect(settingsMessage(root)).toBe(uiFeedbackMessage('en', 'recording-open-failed'));

    click(root, '[data-action="open-saved-recording"]');

    expect(settingsMessage(root)).toBe('');
  });

  it('shows no open failure on the Home the student went back to', async () => {
    const opening = createDeferred<LocalRecording | null>();
    const { root } = await openSettings('ja', { onOpenSavedRecording: () => opening.promise });
    click(root, '[data-action="open-saved-recording"]');
    click(root, '[data-action="open-library"]');

    opening.reject(new Error(INTERNAL_ERROR_TEXT));
    await settle();

    expect(currentView(root)).toBe('home');
    expect(homeMessage(root)).toBe('');
  });
});

describe('a whole-song recording switch that was not saved (R3-1)', () => {
  it('says so on the status line of Practice, and the switch goes back when the app reverts it', async () => {
    const onWholeSongRecordingChange = vi.fn().mockRejectedValue(new Error(INTERNAL_ERROR_TEXT));
    const { root, app } = mount('en', { onWholeSongRecordingChange, onOpenTemplate: async () => songTemplate('a') });
    app.setTemplates([songTemplate('a')]);
    click(root, '[data-action="open-template"][data-template-id="a"]');
    await settle();
    click(root, '[data-action="open-practice-settings"]');

    click(root, '[data-action="toggle-whole-song-recording"]');
    await settle();

    expect(root.querySelector('.practice-message')?.textContent).toBe(uiFeedbackMessage('en', 'settings-whole-song-recording-save-failed'));
    expect(root.textContent).not.toContain(INTERNAL_ERROR_TEXT);
    app.setWholeSongRecording(false);
    expect(root.querySelector('[data-action="toggle-whole-song-recording"]')?.getAttribute('aria-checked')).toBe('false');
  });
});
