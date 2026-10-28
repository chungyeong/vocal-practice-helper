// @vitest-environment jsdom

import { Blob as NodeBlob, File as NodeFile } from 'node:buffer';
import type { DetectedPitch } from '../../src/audio/pitch';
import { appSourceCopy, localizeAppCopy, uiFeedbackMessage } from '../../src/i18n/catalog';
import { exportLocalRecording } from '../../src/media/export';
import { createRecoveryWiring } from '../../src/practice/recovery-wiring';
import { LocalPracticeStore, type LocalRecording } from '../../src/storage/local-store';
import { renderApp, type LocalPracticeApp, type RenderAppOptions } from '../../src/ui/app';

// Recording, playback, and export truthfulness 6 end to end: the real store on
// fake-indexeddb, the recovery wiring main.ts spreads into the app, and the
// real app. jsdom's Blob does not survive fake-indexeddb's structured clone (it
// comes back as a plain object), so every test stores Node's Blob and File
// unless it stores jsdom's Blob on purpose to get an unreadable record.

const JSDOM_BLOB = globalThis.Blob;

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

function pitch(timestampMs: number, note: string, frequencyHz: number): DetectedPitch {
  return { timestampMs, frequencyHz, note, cents: 0, confidence: 0.9, voiced: true };
}

const REVIEW_SAMPLES: readonly DetectedPitch[] = [pitch(0, 'C4', 261.63), pitch(100, 'D4', 293.66), pitch(200, 'E4', 329.63)];

interface FinalizeOptions {
  hasVideo?: boolean;
  chunks?: readonly string[];
  pitchSamples?: readonly DetectedPitch[];
  createdAt?: number;
}

/** Records and finalizes a recording through the store, as main.ts does after Stop. */
async function finalizeRecording(store: LocalPracticeStore, id: string, options: FinalizeOptions = {}): Promise<LocalRecording> {
  const mimeType = options.hasVideo ? 'video/webm;codecs=vp8,opus' : 'audio/webm;codecs=opus';
  await store.startRecordingDraft({
    id,
    templateId: 'template-a',
    mimeType,
    hasVideo: options.hasVideo ?? false,
    width: options.hasVideo ? 960 : null,
    height: options.hasVideo ? 540 : null,
    frameRate: options.hasVideo ? 24 : null,
    audioBitrate: 128_000,
    durationMs: 0,
    createdAt: options.createdAt ?? Date.UTC(2026, 9, 1)
  });
  for (const chunk of options.chunks ?? [`${id}-bytes`]) {
    await store.appendRecordingChunk(id, new Blob([chunk], { type: mimeType }));
  }
  return store.finalizeRecording(id, 1_000, options.pitchSamples ?? []);
}

async function openStore(): Promise<{ store: LocalPracticeStore; name: string }> {
  const name = `saved-recording-open-${crypto.randomUUID()}`;
  return { store: await LocalPracticeStore.open(name), name };
}

function mount(store: LocalPracticeStore, options: RenderAppOptions = {}) {
  const root = document.createElement('div');
  document.body.append(root);
  const exported: File[] = [];
  let app: LocalPracticeApp | null = null;
  const recovery = createRecoveryWiring({
    store,
    runtimeLocale: { current: () => 'en' },
    view: () => {
      if (!app) {
        throw new Error('the app is not rendered yet');
      }
      return app;
    }
  });
  const listRecordings = vi.fn(() => store.listRecordings());
  app = renderApp(root, {
    locale: 'en',
    languagePreference: 'en',
    onStartPitchMonitor: () => undefined,
    ...recovery.handlers,
    onListRecordings: listRecordings,
    onDeleteRecording: (recordingId) => store.deleteRecording(recordingId),
    onExportRecording: (recording) => exportLocalRecording(recording, {
      canShareFile: () => false,
      share: async () => undefined,
      download: (file) => {
        exported.push(file);
      }
    }),
    ...options
  });
  return { root, app, exported, listRecordings };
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

function settingsMessage(root: HTMLElement): string {
  return root.querySelector('.settings-message')?.textContent ?? '';
}

function savedRow(root: HTMLElement, recordingId: string): HTMLElement | null {
  return root.querySelector<HTMLElement>(`[data-saved-recording-id="${recordingId}"]`);
}

async function openSettingsWithRow(root: HTMLElement, recordingId: string): Promise<void> {
  click(root, '[data-action="open-settings"]');
  await vi.waitFor(() => expect(savedRow(root, recordingId)).not.toBeNull());
}

function clickOpen(root: HTMLElement, recordingId: string): void {
  click(root, `[data-action="open-saved-recording"][data-recording-id="${recordingId}"]`);
}

async function settle(rounds = 5): Promise<void> {
  for (let round = 0; round < rounds; round += 1) {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  }
}

let createdUrls = 0;
const createObjectURL = vi.fn((_blob: Blob) => {
  createdUrls += 1;
  return `blob:saved-${createdUrls}`;
});
const revokeObjectURL = vi.fn((_url: string) => undefined);

beforeEach(() => {
  document.body.innerHTML = '';
  createdUrls = 0;
  createObjectURL.mockClear();
  revokeObjectURL.mockClear();
  vi.stubGlobal('Blob', NodeBlob);
  vi.stubGlobal('File', NodeFile);
  vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('opening a saved recording from Settings shows the result view of that recording (truthfulness 6)', () => {
  it('plays the stored Blob of a finalized audio recording in the audio result', async () => {
    const { store } = await openStore();
    await finalizeRecording(store, 'take-1', { chunks: ['take-one-', 'bytes'] });
    const { root } = mount(store);

    await openSettingsWithRow(root, 'take-1');
    clickOpen(root, 'take-1');

    await vi.waitFor(() => expect(currentView(root)).toBe('result-audio'));
    expect(createObjectURL).toHaveBeenCalledOnce();
    const opened = createObjectURL.mock.calls[0][0];
    expect(opened).toBeInstanceOf(NodeBlob);
    await expect(opened.text()).resolves.toBe('take-one-bytes');
    expect(root.querySelector<HTMLAudioElement>('audio[data-local-media]')?.getAttribute('src')).toBe('blob:saved-1');
    expect(root.querySelector('[data-action="request-delete-recording"]')).not.toBeNull();
  });

  it('opens the row that was tapped, not the first one listed', async () => {
    const { store } = await openStore();
    await finalizeRecording(store, 'newer-take', { chunks: ['newer-bytes'], pitchSamples: [pitch(0, 'A4', 440)], createdAt: Date.UTC(2026, 9, 2) });
    await finalizeRecording(store, 'older-take', { chunks: ['older-bytes'], pitchSamples: REVIEW_SAMPLES, createdAt: Date.UTC(2026, 9, 1) });
    const readRecording = vi.spyOn(store, 'getRecording');
    const { root } = mount(store);
    await openSettingsWithRow(root, 'older-take');
    const listed = [...root.querySelectorAll<HTMLElement>('[data-saved-recording-id]')].map((row) => row.dataset.savedRecordingId);
    expect(listed).toEqual(['newer-take', 'older-take']);

    clickOpen(root, 'older-take');

    await vi.waitFor(() => expect(currentView(root)).toBe('result-audio'));
    expect(readRecording).toHaveBeenCalledOnce();
    expect(readRecording).toHaveBeenCalledWith('older-take');
    await expect(createObjectURL.mock.calls[0][0].text()).resolves.toBe('older-bytes');
    expect(root.querySelector('[data-result-pitch-low]')?.textContent).toBe('C4');
    expect(root.querySelector('[data-result-pitch-high]')?.textContent).toBe('E4');
  });

  it('shows a camera recording in the video result', async () => {
    const { store } = await openStore();
    await finalizeRecording(store, 'camera-take', { hasVideo: true });
    const { root } = mount(store);

    await openSettingsWithRow(root, 'camera-take');
    clickOpen(root, 'camera-take');

    await vi.waitFor(() => expect(currentView(root)).toBe('result-video'));
    expect(root.querySelector<HTMLVideoElement>('video[data-local-media]')?.getAttribute('src')).toBe('blob:saved-1');
    expect(root.querySelector('audio[data-local-media]')).toBeNull();
  });

  it('draws the pitch review from the stored samples exactly as right after recording', async () => {
    const { store } = await openStore();
    const finalized = await finalizeRecording(store, 'take-1', { pitchSamples: REVIEW_SAMPLES });
    const { root } = mount(store);
    await openSettingsWithRow(root, 'take-1');
    clickOpen(root, 'take-1');
    await vi.waitFor(() => expect(currentView(root)).toBe('result-audio'));
    const openedCurve = root.querySelector('[data-result-pitch-curve]')?.innerHTML ?? '';

    const justRecorded = document.createElement('div');
    document.body.append(justRecorded);
    renderApp(justRecorded, { locale: 'en', languagePreference: 'en', onStartPitchMonitor: () => undefined }).showRecording(finalized);

    expect(root.querySelectorAll('[data-result-pitch-curve] path')).toHaveLength(1);
    expect(openedCurve).toBe(justRecorded.querySelector('[data-result-pitch-curve]')?.innerHTML);
    expect(root.querySelector('[data-result-pitch-low]')?.textContent).toBe('C4');
    expect(root.querySelector('[data-result-pitch-high]')?.textContent).toBe('E4');
  });

  it('shows the take summary of the stored targeted frames exactly as right after recording (Target-note feedback 3, 5)', async () => {
    const targeted = Array.from({ length: 20 }, (_, index): DetectedPitch => ({
      ...pitch(812_400 + index * 100, 'A4', 440),
      cents: index < 12 ? 10 : 40,
      target: { midi: 69, kind: 'estimate' }
    }));
    const { store } = await openStore();
    const finalized = await finalizeRecording(store, 'targeted-take', { pitchSamples: targeted });
    const { root } = mount(store);
    await openSettingsWithRow(root, 'targeted-take');
    clickOpen(root, 'targeted-take');
    await vi.waitFor(() => expect(currentView(root)).toBe('result-audio'));

    const justRecorded = document.createElement('div');
    document.body.append(justRecorded);
    renderApp(justRecorded, { locale: 'en', languagePreference: 'en', onStartPitchMonitor: () => undefined }).showRecording(finalized);

    expect(root.querySelector('[data-take-summary]')?.getAttribute('data-take-summary')).toBe('summary');
    expect(root.querySelector('[data-take-summary-on-target]')?.textContent).toBe('Within ±25 cents of the target: 58%');
    expect(root.querySelector('[data-take-summary-estimate]')).not.toBeNull();
    expect(root.querySelector('[data-take-summary]')?.innerHTML).toBe(justRecorded.querySelector('[data-take-summary]')?.innerHTML);
  });

  it('says a recording stored without targets has not enough targeted singing (Target-note feedback 4)', async () => {
    const { store } = await openStore();
    await finalizeRecording(store, 'older-take', { pitchSamples: Array.from({ length: 30 }, (_, index) => pitch(index * 100, 'A4', 440)) });
    const { root } = mount(store);
    await openSettingsWithRow(root, 'older-take');
    clickOpen(root, 'older-take');
    await vi.waitFor(() => expect(currentView(root)).toBe('result-audio'));

    expect(root.querySelector('[data-take-summary]')?.getAttribute('data-take-summary')).toBe('not-enough');
    expect(root.querySelector('[data-take-summary-on-target]')).toBeNull();
  });

  it('says a recovered partial recording, which keeps no pitch frames, has not enough targeted singing (Target-note feedback 4)', async () => {
    const { store } = await openStore();
    await store.startRecordingDraft({
      id: 'partial-take', templateId: 'template-a', mimeType: 'audio/webm;codecs=opus', hasVideo: false,
      width: null, height: null, frameRate: null, audioBitrate: 128_000, durationMs: 0, createdAt: Date.UTC(2026, 9, 1)
    });
    await store.appendRecordingChunk('partial-take', new Blob(['partial-bytes'], { type: 'audio/webm;codecs=opus' }));
    const { root, app } = mount(store);
    app.setRecoverableRecordings(await store.listRecoverableRecordings());

    click(root, '[data-action="recover-recording"][data-recording-id="partial-take"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('result-audio'));

    expect(root.querySelector('[data-take-summary]')?.getAttribute('data-take-summary')).toBe('not-enough');
    expect(root.querySelector('[data-take-summary-not-enough]')?.textContent).toBe('Not enough singing against a target note to summarize this take.');
  });

  it('shows an empty pitch review for a recording stored without samples', async () => {
    const { store } = await openStore();
    await finalizeRecording(store, 'silent-take');
    const { root } = mount(store);
    await openSettingsWithRow(root, 'silent-take');
    clickOpen(root, 'silent-take');
    await vi.waitFor(() => expect(currentView(root)).toBe('result-audio'));

    expect(root.querySelector('[data-result-pitch-curve]')?.innerHTML).toBe('');
    expect(root.querySelector('[data-result-pitch-low]')?.textContent).toBe('—');
  });

  it('exports a local File with the bytes of the stored recording', async () => {
    const { store } = await openStore();
    await finalizeRecording(store, 'take-1', { chunks: ['exported-bytes'] });
    const { root, exported } = mount(store);
    await openSettingsWithRow(root, 'take-1');
    clickOpen(root, 'take-1');
    await vi.waitFor(() => expect(currentView(root)).toBe('result-audio'));

    click(root, '[data-action="export-recording"]');

    await vi.waitFor(() => expect(exported).toHaveLength(1));
    expect(exported[0]).toBeInstanceOf(NodeFile);
    expect(exported[0].type).toBe('audio/webm;codecs=opus');
    await expect(exported[0].text()).resolves.toBe('exported-bytes');
    await vi.waitFor(() => expect(root.querySelector('[data-result-message]')?.textContent)
      .toBe(localizeAppCopy('en', appSourceCopy.exportDownloadStarted)));
  });

  it('returns to Settings with a freshly loaded list and releases the URL once when Back is tapped', async () => {
    const { store } = await openStore();
    await finalizeRecording(store, 'take-1');
    const { root, listRecordings } = mount(store);
    await openSettingsWithRow(root, 'take-1');
    clickOpen(root, 'take-1');
    await vi.waitFor(() => expect(currentView(root)).toBe('result-audio'));
    expect(revokeObjectURL).not.toHaveBeenCalled();

    click(root, '.notebook-header [data-action="open-settings"]');

    expect(currentView(root)).toBe('settings');
    expect(listRecordings).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => expect(savedRow(root, 'take-1')).not.toBeNull());
    expect(revokeObjectURL).toHaveBeenCalledOnce();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:saved-1');
    expect(root.innerHTML).not.toContain('blob:saved-1');

    clickOpen(root, 'take-1');
    await vi.waitFor(() => expect(currentView(root)).toBe('result-audio'));
    expect(createObjectURL).toHaveBeenCalledTimes(2);
    expect(root.querySelector('[data-local-media]')?.getAttribute('src')).toBe('blob:saved-2');
  });

  it('deletes the opened recording and returns to Settings without its row', async () => {
    const { store } = await openStore();
    await finalizeRecording(store, 'take-1');
    await finalizeRecording(store, 'take-2');
    const { root } = mount(store);
    await openSettingsWithRow(root, 'take-1');
    clickOpen(root, 'take-1');
    await vi.waitFor(() => expect(currentView(root)).toBe('result-audio'));

    click(root, '[data-action="request-delete-recording"]');
    click(root, '[data-action="confirm-delete-recording"]');

    await vi.waitFor(() => expect(currentView(root)).toBe('settings'));
    await settle();
    expect(savedRow(root, 'take-1')).toBeNull();
    expect(savedRow(root, 'take-2')).not.toBeNull();
    await expect(store.getRecording('take-1')).resolves.toBeNull();
    expect(revokeObjectURL).toHaveBeenCalledOnce();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:saved-1');
  });

  it('follows the media error of the result view for a stored Blob the browser cannot decode, with Back to Settings', async () => {
    const { store } = await openStore();
    await finalizeRecording(store, 'undecodable');
    const { root } = mount(store);
    await openSettingsWithRow(root, 'undecodable');
    clickOpen(root, 'undecodable');
    await vi.waitFor(() => expect(currentView(root)).toBe('result-audio'));

    root.querySelector('[data-local-media]')?.dispatchEvent(new Event('error'));

    expect(root.querySelector<HTMLElement>('[data-result-state]')?.dataset.resultState).toBe('error');
    expect(root.querySelector('[data-result-media-status]')?.textContent).toBe(localizeAppCopy('en', appSourceCopy.resultPreviewUnavailable));
    const back = root.querySelector<HTMLButtonElement>('.notebook-header [data-action="open-settings"]');
    expect(back?.textContent).toBe('Settings');
    back?.click();
    expect(currentView(root)).toBe('settings');
    await vi.waitFor(() => expect(savedRow(root, 'undecodable')).not.toBeNull());
  });
});

describe('a saved recording that cannot be opened is reported in Settings without navigating (truthfulness 6)', () => {
  it('says a recording whose stored media did not survive as a Blob cannot be played', async () => {
    const { store } = await openStore();
    // jsdom's Blob is stored as a plain object by fake-indexeddb, like a corrupted record.
    vi.stubGlobal('Blob', JSDOM_BLOB);
    await finalizeRecording(store, 'plain-object');
    vi.stubGlobal('Blob', NodeBlob);
    const stored = await store.getRecording('plain-object');
    expect(stored?.blob).not.toBeInstanceOf(NodeBlob);
    const { root } = mount(store);
    await openSettingsWithRow(root, 'plain-object');

    clickOpen(root, 'plain-object');
    await settle();

    expect(currentView(root)).toBe('settings');
    expect(settingsMessage(root)).toBe(uiFeedbackMessage('en', 'recording-open-unreadable'));
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(savedRow(root, 'plain-object')).not.toBeNull();
  });

  it('says a recording stored with an empty Blob cannot be played', async () => {
    const { store } = await openStore();
    await finalizeRecording(store, 'empty', { chunks: [] });
    const { root } = mount(store);
    await openSettingsWithRow(root, 'empty');

    clickOpen(root, 'empty');
    await settle();

    expect(currentView(root)).toBe('settings');
    expect(settingsMessage(root)).toBe(uiFeedbackMessage('en', 'recording-open-unreadable'));
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it('says a recording cannot be played when no object URL can be created for it', async () => {
    const { store } = await openStore();
    await finalizeRecording(store, 'take-1');
    createObjectURL.mockImplementationOnce(() => {
      throw new Error('object URL quota exceeded');
    });
    const { root } = mount(store);
    await openSettingsWithRow(root, 'take-1');

    clickOpen(root, 'take-1');
    await settle();

    expect(currentView(root)).toBe('settings');
    expect(settingsMessage(root)).toBe(uiFeedbackMessage('en', 'recording-open-unreadable'));
    expect(root.textContent).not.toContain('object URL quota exceeded');
    expect(revokeObjectURL).not.toHaveBeenCalled();
    expect(root.querySelector('[data-local-media]')).toBeNull();
  });

  it('says the recording could not be opened when the store connection was closed by another tab', async () => {
    const { store, name } = await openStore();
    await finalizeRecording(store, 'take-1');
    const { root } = mount(store);
    await openSettingsWithRow(root, 'take-1');
    const otherTab = await LocalPracticeStore.open(name);
    await otherTab.deleteDatabase();

    clickOpen(root, 'take-1');
    await settle();

    expect(currentView(root)).toBe('settings');
    expect(settingsMessage(root)).toBe(uiFeedbackMessage('en', 'recording-open-failed'));
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it.each(['before', 'after'] as const)('drops a recording deleted in another tab from the list when its open finds it missing %s Settings reloads the list', async (order) => {
    const { store } = await openStore();
    await finalizeRecording(store, 'take-1');
    await finalizeRecording(store, 'take-2');
    const listGate = createDeferred<void>();
    const readGate = createDeferred<void>();
    let listCalls = 0;
    const readRecording = store.getRecording.bind(store);
    vi.spyOn(store, 'getRecording').mockImplementation(async (recordingId) => {
      await readGate.promise;
      return readRecording(recordingId);
    });
    const { root } = mount(store, {
      onListRecordings: async () => {
        listCalls += 1;
        if (listCalls > 1) {
          await listGate.promise;
        }
        return store.listRecordings();
      }
    });
    await openSettingsWithRow(root, 'take-1');
    click(root, '[data-action="open-library"]');
    await store.deleteRecording('take-1');
    // Settings lists the rows it knew while its own reload is still pending.
    click(root, '[data-action="open-settings"]');
    expect(savedRow(root, 'take-1')).not.toBeNull();

    clickOpen(root, 'take-1');
    const gates = order === 'before' ? [readGate, listGate] : [listGate, readGate];
    for (const gate of gates) {
      gate.resolve();
      await settle();
    }

    expect(currentView(root)).toBe('settings');
    expect(settingsMessage(root)).toBe(uiFeedbackMessage('en', 'recording-open-missing'));
    expect(savedRow(root, 'take-1')).toBeNull();
    expect(savedRow(root, 'take-2')).not.toBeNull();
    expect(createObjectURL).not.toHaveBeenCalled();
  });
});
