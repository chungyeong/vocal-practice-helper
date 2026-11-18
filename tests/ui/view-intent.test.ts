// @vitest-environment jsdom

import { appSourceCopy, localizeAppCopy, settingsDataCopy, uiFeedbackMessage } from '../../src/i18n/catalog';
import { renderApp as renderProductionApp, type RenderAppOptions } from '../../src/ui/app';
import { LocalPracticeStore, type LocalRecording, type PracticeTemplate, type RecordingSummary } from '../../src/storage/local-store';

// The app's own view-intent checks, pinned with fake handlers that never
// supersede anything themselves (unlike the template loader in main.ts), so
// every late completion reaches the app.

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

/** Hands out one deferred per call, in call order. */
function createCallQueue<T>() {
  const calls: Array<Deferred<T>> = [];
  const next = (): Promise<T> => {
    const call = createDeferred<T>();
    calls.push(call);
    return call.promise;
  };
  return { calls, next };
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

function warmupTemplate(id: string): PracticeTemplate {
  return {
    ...songTemplate(id),
    name: `Warm-up ${id}`,
    type: 'warmup',
    warmup: { kind: 'scale', root: 'C3', bpm: 80, passes: 3, startNote: 'C3', highestNote: 'C4', stepDegrees: 2, direction: 'up' }
  };
}

function localRecording(id: string, isFinal: boolean): LocalRecording {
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
    isFinal,
    pitchSamples: []
  };
}

/** A real store on fake-indexeddb holding one final recording; deleting an id twice rejects there. */
async function storeWithFinalRecording(id: string): Promise<{ store: LocalPracticeStore; recording: LocalRecording }> {
  const store = await LocalPracticeStore.open(`view-intent-${crypto.randomUUID()}`);
  await store.startRecordingDraft({
    id,
    templateId: 'a',
    mimeType: 'audio/webm',
    hasVideo: false,
    width: null,
    height: null,
    frameRate: null,
    audioBitrate: 128_000,
    durationMs: 0,
    createdAt: 1
  });
  await store.appendRecordingChunk(id, new Blob(['take'], { type: 'audio/webm' }));
  const recording = await store.finalizeRecording(id, 1_000);
  return { store, recording };
}

function savedRecording(id: string): RecordingSummary {
  return { id, templateId: 'a', templateName: 'Template a', hasVideo: false, durationMs: 1_000, sizeBytes: 1, createdAt: 1 };
}

function mount(options: RenderAppOptions = {}) {
  const root = document.createElement('div');
  document.body.append(root);
  const app = renderProductionApp(root, {
    locale: 'en',
    languagePreference: 'en',
    onStartPitchMonitor: () => undefined,
    ...options
  });
  return { root, app };
}

function currentView(root: HTMLElement): string | undefined {
  return root.querySelector<HTMLElement>('[data-view]')?.dataset.view;
}

/** The rendered page; a re-render replaces it, wiping anything the student typed or was shown there. */
function renderedPage(root: HTMLElement): Element | null {
  return root.querySelector('[data-view]');
}

function click(root: HTMLElement, selector: string): void {
  const element = root.querySelector<HTMLElement>(selector);
  if (!element) {
    throw new Error(`nothing matches ${selector}`);
  }
  element.click();
}

function clickAction(root: HTMLElement, action: string): void {
  click(root, `[data-action="${action}"]`);
}

function clickTemplateAction(root: HTMLElement, action: 'open-template' | 'open-whole-song' | 'rename-song' | 'request-delete-template', templateId: string): void {
  click(root, `[data-action="${action}"][data-template-id="${templateId}"]`);
}

function clickRecordingAction(root: HTMLElement, action: 'recover-recording' | 'discard-recoverable-recording' | 'request-delete-saved-recording', recordingId: string): void {
  click(root, `[data-action="${action}"][data-recording-id="${recordingId}"]`);
}

const VIEW_STATUS_LINES: Readonly<Record<string, string>> = {
  home: '.home-message',
  'my-songs': '.my-songs-message',
  practice: '.practice-message',
  settings: '.settings-message',
  'result-audio': '[data-result-message]',
  'result-video': '[data-result-message]'
};

/** Text of the status line of the current view; throws when the view renders none. */
function viewMessage(root: HTMLElement): string {
  const view = currentView(root) ?? 'unknown';
  const selector = VIEW_STATUS_LINES[view];
  const statusLine = selector ? root.querySelector(selector) : null;
  if (!statusLine) {
    throw new Error(`the ${view} view renders no status line`);
  }
  return statusLine.textContent ?? '';
}

function practiceTitle(root: HTMLElement): string | null {
  return root.querySelector('[data-practice-title]')?.textContent ?? null;
}

// Opens My songs, if it is not open, and the row of the song.
function openSongRow(root: HTMLElement, templateId: string): void {
  if (currentView(root) !== 'my-songs') {
    clickAction(root, 'open-my-songs');
  }
  const toggle = `[data-song-row="${templateId}"] [data-action="toggle-song-row"]`;
  if (root.querySelector(toggle)?.getAttribute('aria-expanded') !== 'true') {
    click(root, toggle);
  }
}

function songNameField(root: HTMLElement): HTMLInputElement {
  const input = root.querySelector<HTMLInputElement>('input[name="song-name"]');
  if (!input) {
    throw new Error('no song name field');
  }
  return input;
}

/** Starts the input of a new name for the song in My songs and types the name. */
function typeSongName(root: HTMLElement, templateId: string, name: string): void {
  openSongRow(root, templateId);
  clickTemplateAction(root, 'rename-song', templateId);
  const input = songNameField(root);
  input.value = name;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function commitSongName(root: HTMLElement): void {
  songNameField(root).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
}

function pickSongFile(root: HTMLElement, name: string): void {
  const input = root.querySelector<HTMLInputElement>('[data-song-file-input]');
  if (!input) {
    throw new Error('no song file input');
  }
  Object.defineProperty(input, 'files', { value: [new File([name], name, { type: 'audio/mpeg' })], configurable: true });
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

function songName(root: HTMLElement, templateId: string): string | null {
  return root.querySelector(`[data-song-row="${templateId}"] [data-song-name]`)?.textContent ?? null;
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

describe('a later template open wins over an earlier one in the app itself (Playback lifecycle 11)', () => {
  function twoTemplateOpens() {
    const opens = new Map([['a', createDeferred<PracticeTemplate | null>()], ['b', createDeferred<PracticeTemplate | null>()]]);
    const { root, app } = mount({ onOpenTemplate: (templateId) => opens.get(templateId)?.promise ?? null });
    app.setTemplates([songTemplate('a'), songTemplate('b')]);
    clickTemplateAction(root, 'open-template', 'a');
    clickTemplateAction(root, 'open-template', 'b');
    return { root, opens };
  }

  it('keeps Practice on B when the earlier open of A finishes last', async () => {
    const { root, opens } = twoTemplateOpens();
    opens.get('b')?.resolve(songTemplate('b'));
    await settle();
    expect(practiceTitle(root)).toBe('Template b');
    const practicePage = renderedPage(root);

    opens.get('a')?.resolve(songTemplate('a'));
    await settle();

    expect(currentView(root)).toBe('practice');
    expect(practiceTitle(root)).toBe('Template b');
    expect(renderedPage(root)).toBe(practicePage);
  });

  it('shows no failure of the earlier open of A while B is still opening', async () => {
    const { root, opens } = twoTemplateOpens();

    opens.get('a')?.reject(new Error('template a is unreadable'));
    await settle();

    expect(currentView(root)).toBe('home');
    expect(viewMessage(root)).toBe('');
    opens.get('b')?.resolve(songTemplate('b'));
    await settle();
    expect(practiceTitle(root)).toBe('Template b');
  });

  it('keeps Practice on C when the earlier open of B at its whole song finishes last', async () => {
    const opens = new Map([['b', createDeferred<PracticeTemplate | null>()], ['c', createDeferred<PracticeTemplate | null>()]]);
    const { root, app } = mount({ onOpenTemplateWithRange: (templateId) => opens.get(templateId)?.promise ?? Promise.resolve(null) });
    app.setTemplates([songTemplate('b'), songTemplate('c')]);
    openSongRow(root, 'b');
    clickTemplateAction(root, 'open-whole-song', 'b');
    openSongRow(root, 'c');
    clickTemplateAction(root, 'open-whole-song', 'c');
    opens.get('c')?.resolve(songTemplate('c'));
    await settle();
    expect(practiceTitle(root)).toBe('Template c');
    const practicePage = renderedPage(root);

    opens.get('b')?.resolve(songTemplate('b'));
    await settle();

    expect(currentView(root)).toBe('practice');
    expect(practiceTitle(root)).toBe('Template c');
    expect(renderedPage(root)).toBe(practicePage);
    expect(viewMessage(root)).toBe('');
  });

  it('keeps My songs and the name being typed there when the earlier open of B finishes last', async () => {
    const open = createDeferred<PracticeTemplate | null>();
    const { root, app } = mount({ onOpenTemplate: () => open.promise });
    app.setTemplates([songTemplate('b'), songTemplate('n')]);
    clickTemplateAction(root, 'open-template', 'b');
    typeSongName(root, 'n', 'My new song');

    open.resolve(songTemplate('b'));
    await settle();

    expect(currentView(root)).toBe('my-songs');
    expect(songNameField(root).value).toBe('My new song');
  });

  it('shows no failure of the earlier open of B on the My songs opened after it', async () => {
    const open = createDeferred<PracticeTemplate | null>();
    const { root, app } = mount({ onOpenTemplate: () => open.promise });
    app.setTemplates([songTemplate('b')]);
    clickTemplateAction(root, 'open-template', 'b');
    clickAction(root, 'open-my-songs');

    open.reject(new Error('template b is unreadable'));
    await settle();

    expect(currentView(root)).toBe('my-songs');
    expect(viewMessage(root)).toBe('');
  });
});

describe('a later view change wins over an earlier save, recovery or practice start (Playback lifecycle 4)', () => {
  function mySongsWithRenames() {
    const renames = createCallQueue<PracticeTemplate>();
    const { root, app } = mount({ onRenameTemplate: renames.next });
    app.setTemplates([songTemplate('b')]);
    return { root, renames };
  }

  it('shows no failure of a rename on the My songs the student came back to', async () => {
    const { root, renames } = mySongsWithRenames();
    typeSongName(root, 'b', 'Saved b');
    commitSongName(root);
    clickAction(root, 'open-home');
    clickAction(root, 'open-my-songs');
    expect(currentView(root)).toBe('my-songs');

    renames.calls[0]?.reject(new Error('the disk is full'));
    await settle();

    expect(currentView(root)).toBe('my-songs');
    expect(viewMessage(root)).toBe('');
  });

  it('keeps the later name when the earlier rename of the same song finishes last', async () => {
    const { root, renames } = mySongsWithRenames();
    typeSongName(root, 'b', 'First b');
    commitSongName(root);
    typeSongName(root, 'b', 'Second b');
    commitSongName(root);
    renames.calls[1]?.resolve({ ...songTemplate('b'), name: 'Second b' });
    await settle();
    expect(songName(root, 'b')).toBe('Second b');

    renames.calls[0]?.resolve({ ...songTemplate('b'), name: 'First b' });
    await settle();

    expect(songName(root, 'b')).toBe('Second b');
    expect(viewMessage(root)).toBe('');
  });

  it('keeps the later name and says nothing when the earlier rename of the same song fails last', async () => {
    const { root, renames } = mySongsWithRenames();
    typeSongName(root, 'b', 'First b');
    commitSongName(root);
    typeSongName(root, 'b', 'Second b');
    commitSongName(root);
    renames.calls[1]?.resolve({ ...songTemplate('b'), name: 'Second b' });
    await settle();

    renames.calls[0]?.reject(new Error('the disk is full'));
    await settle();

    expect(songName(root, 'b')).toBe('Second b');
    expect(viewMessage(root)).toBe('');
  });

  it.each([
    ['saved', 'First b'],
    ['failed', 'Template b']
  ] as const)('lists the last saved name when the later rename fails after the earlier one %s', async (earlier, listed) => {
    const { root, renames } = mySongsWithRenames();
    typeSongName(root, 'b', 'First b');
    commitSongName(root);
    typeSongName(root, 'b', 'Second b');
    commitSongName(root);
    if (earlier === 'saved') {
      renames.calls[0]?.resolve({ ...songTemplate('b'), name: 'First b' });
    } else {
      renames.calls[0]?.reject(new Error('the disk is full'));
    }
    await settle();
    expect(songName(root, 'b')).toBe('Second b');
    expect(viewMessage(root)).toBe('');

    renames.calls[1]?.reject(new Error('the disk is full'));
    await settle();

    expect(songName(root, 'b')).toBe(listed);
    expect(viewMessage(root)).toBe(uiFeedbackMessage('en', 'song-rename-failed'));
  });

  it('shows no failure of a recovery on the My songs opened after it', async () => {
    const recovery = createDeferred<LocalRecording | null>();
    const { root, app } = mount({ onRecoverRecording: () => recovery.promise });
    app.setRecoverableRecordings([localRecording('r1', false)]);
    clickRecordingAction(root, 'recover-recording', 'r1');
    clickAction(root, 'open-my-songs');

    recovery.reject(new Error('the recording is unreadable'));
    await settle();

    expect(currentView(root)).toBe('my-songs');
    expect(viewMessage(root)).toBe('');
  });

  it('keeps the result of the later recovery when the earlier recovery finishes last', async () => {
    const recoveries = new Map([['r1', createDeferred<LocalRecording | null>()], ['r2', createDeferred<LocalRecording | null>()]]);
    const exportRecording = vi.fn(async (_recording: LocalRecording) => 'downloaded' as const);
    const { root, app } = mount({
      onRecoverRecording: (recordingId) => recoveries.get(recordingId)?.promise ?? null,
      onExportRecording: exportRecording
    });
    app.setRecoverableRecordings([localRecording('r1', false), localRecording('r2', false)]);
    clickRecordingAction(root, 'recover-recording', 'r1');
    clickRecordingAction(root, 'recover-recording', 'r2');
    recoveries.get('r2')?.resolve(localRecording('r2', false));
    await settle();
    expect(currentView(root)).toBe('result-audio');

    recoveries.get('r1')?.resolve(localRecording('r1', false));
    await settle();
    clickAction(root, 'export-recording');
    await settle();

    expect(exportRecording).toHaveBeenCalledTimes(1);
    expect(exportRecording).toHaveBeenCalledWith(expect.objectContaining({ id: 'r2' }));
  });

  it('keeps Practice on warm-up W2 when the earlier warm-up open W1 finishes last', async () => {
    const opens = createCallQueue<PracticeTemplate | null>();
    const { root, app } = mount({ onOpenTemplate: opens.next });
    app.setTemplates([warmupTemplate('w1'), warmupTemplate('w2')]);
    clickAction(root, 'open-my-songs');
    click(root, '[data-warmup-row="w1"] [data-action="open-template"]');
    click(root, '[data-warmup-row="w2"] [data-action="open-template"]');
    opens.calls[1]?.resolve(warmupTemplate('w2'));
    await settle();
    expect(practiceTitle(root)).toBe('Warm-up w2');

    opens.calls[0]?.resolve(warmupTemplate('w1'));
    await settle();

    expect(currentView(root)).toBe('practice');
    expect(practiceTitle(root)).toBe('Warm-up w2');
  });

  it('shows no failure of a warm-up open on the Home the student went back to', async () => {
    const start = createDeferred<PracticeTemplate | null>();
    const { root, app } = mount({ onOpenTemplate: () => start.promise });
    app.setTemplates([warmupTemplate('w1')]);
    clickAction(root, 'open-my-songs');
    click(root, '[data-warmup-row="w1"] [data-action="open-template"]');
    clickAction(root, 'open-home');

    start.reject(new Error('the warm-up could not be saved'));
    await settle();

    expect(currentView(root)).toBe('home');
    expect(viewMessage(root)).toBe('');
  });

  it('keeps a song add busy while it is pending when an earlier warm-up open settles', async () => {
    const start = createDeferred<PracticeTemplate | null>();
    const add = createDeferred<PracticeTemplate | null>();
    const onAddSongFile = vi.fn(() => add.promise);
    const { root, app } = mount({ onOpenTemplate: () => start.promise, onAddSongFile });
    app.setTemplates([warmupTemplate('w1')]);
    clickAction(root, 'open-my-songs');
    click(root, '[data-warmup-row="w1"] [data-action="open-template"]');
    clickAction(root, 'open-home');
    pickSongFile(root, 'y.mp3');
    const fileTile = () => root.querySelector<HTMLButtonElement>('[data-action="pick-song-file"]');
    expect(fileTile()?.disabled).toBe(true);

    start.resolve(warmupTemplate('w1'));
    await settle();

    expect(currentView(root)).toBe('home');
    expect(fileTile()?.disabled).toBe(true);
    expect(fileTile()?.getAttribute('aria-busy')).toBe('true');
    expect(root.querySelector<HTMLButtonElement>('[data-action="open-my-songs"]')?.disabled).toBe(true);
    add.resolve(songTemplate('y'));
    await settle();
    expect(practiceTitle(root)).toBe('Template y');
    expect(onAddSongFile).toHaveBeenCalledTimes(1);
  });
});

describe('leaving a recording result hands the view to the later intent (Playback lifecycle 4)', () => {
  function recoveredResult(isFinal: boolean, options: RenderAppOptions = {}) {
    const { root, app } = mount({
      onRecoverRecording: (recordingId) => localRecording(recordingId, isFinal),
      onOpenTemplate: (templateId) => songTemplate(templateId),
      ...options
    });
    app.setTemplates([songTemplate('a')]);
    app.setRecoverableRecordings([localRecording('r1', false), localRecording('r2', false)]);
    clickRecordingAction(root, 'recover-recording', 'r1');
    return { root, app };
  }

  it('stays in Practice A when discarding the recovered recording finishes after the student opened A', async () => {
    const discard = createDeferred<void>();
    const { root } = recoveredResult(false, { onDiscardRecoverableRecording: () => discard.promise });
    await settle();
    expect(currentView(root)).toBe('result-audio');
    clickAction(root, 'discard-recoverable-recording');
    clickAction(root, 'open-library');
    clickTemplateAction(root, 'open-template', 'a');
    await settle();
    expect(currentView(root)).toBe('practice');

    discard.resolve(undefined);
    await settle();

    expect(currentView(root)).toBe('practice');
    expect(practiceTitle(root)).toBe('Template a');
  });

  it('leaves the Home shown by a second discard untouched when the first discard of a double tap finishes last', async () => {
    const discards = createCallQueue<void>();
    const { root } = recoveredResult(false, { onDiscardRecoverableRecording: discards.next });
    await settle();
    clickAction(root, 'discard-recoverable-recording');
    clickAction(root, 'discard-recoverable-recording');
    discards.calls[1]?.resolve(undefined);
    await settle();
    expect(currentView(root)).toBe('home');
    const homePage = renderedPage(root);

    discards.calls[0]?.resolve(undefined);
    await settle();

    expect(renderedPage(root)).toBe(homePage);
  });

  it('deletes a recording once and opens Home without a failure when its confirmation is double-tapped', async () => {
    const { store, recording } = await storeWithFinalRecording('r1');
    const onDeleteRecording = vi.fn((recordingId: string) => store.deleteRecording(recordingId));
    const { root, app } = mount({ onDeleteRecording });
    app.showRecording(recording);
    clickAction(root, 'request-delete-recording');
    clickAction(root, 'confirm-delete-recording');
    clickAction(root, 'confirm-delete-recording');
    await settle(20);

    expect(onDeleteRecording).toHaveBeenCalledTimes(1);
    expect(await store.getRecording('r1')).toBeNull();
    expect(currentView(root)).toBe('home');
    expect(viewMessage(root)).toBe('');
  });

  it('leaves the Home shown by deleting a later recording untouched when deleting the earlier one finishes last', async () => {
    const deletions = createCallQueue<void>();
    const { root } = recoveredResult(true, { onDeleteRecording: deletions.next });
    await settle();
    clickAction(root, 'request-delete-recording');
    clickAction(root, 'confirm-delete-recording');
    clickAction(root, 'open-library');
    clickRecordingAction(root, 'recover-recording', 'r2');
    await settle();
    clickAction(root, 'request-delete-recording');
    clickAction(root, 'confirm-delete-recording');
    expect(deletions.calls).toHaveLength(2);
    deletions.calls[1]?.resolve(undefined);
    await settle();
    expect(currentView(root)).toBe('home');
    const homePage = renderedPage(root);

    deletions.calls[0]?.resolve(undefined);
    await settle();

    expect(renderedPage(root)).toBe(homePage);
  });

  it('keeps the later recovered recording usable when deleting the earlier one finishes', async () => {
    const deletion = createDeferred<void>();
    const exportRecording = vi.fn(async (_recording: LocalRecording) => 'downloaded' as const);
    const { root } = recoveredResult(true, { onDeleteRecording: () => deletion.promise, onExportRecording: exportRecording });
    await settle();
    clickAction(root, 'request-delete-recording');
    clickAction(root, 'confirm-delete-recording');
    clickAction(root, 'open-library');
    clickRecordingAction(root, 'recover-recording', 'r2');
    await settle();

    deletion.resolve(undefined);
    await settle();
    clickAction(root, 'export-recording');
    await settle();

    expect(currentView(root)).toBe('result-audio');
    expect(exportRecording).toHaveBeenCalledWith(expect.objectContaining({ id: 'r2' }));
  });

  it('shows no deletion dialog of the earlier recording on the later recovered one', async () => {
    const deletion = createDeferred<void>();
    const onDeleteRecording = vi.fn(() => deletion.promise);
    const { root } = recoveredResult(true, { onDeleteRecording });
    await settle();
    clickAction(root, 'request-delete-recording');
    clickAction(root, 'confirm-delete-recording');
    clickAction(root, 'open-library');
    clickRecordingAction(root, 'recover-recording', 'r2');
    await settle();

    expect(currentView(root)).toBe('result-audio');
    expect(root.querySelector('#delete-recording-title')).toBeNull();
    expect(root.querySelector('[data-action="confirm-delete-recording"]')).toBeNull();
    expect(onDeleteRecording).toHaveBeenCalledTimes(1);
    deletion.resolve(undefined);
    await settle();
  });

  it('reports a failed deletion on the result page that is still shown and closes the dialog', async () => {
    const deletion = createDeferred<void>();
    const { root } = recoveredResult(true, { onDeleteRecording: () => deletion.promise });
    await settle();
    clickAction(root, 'request-delete-recording');
    clickAction(root, 'confirm-delete-recording');

    deletion.reject(new Error('the recording could not be deleted'));
    await settle();

    expect(currentView(root)).toBe('result-audio');
    // Failure visibility 1: the action's catalog copy, never the raw error text.
    expect(viewMessage(root)).toBe(settingsDataCopy('en').recordingDeleteFailed);
    expect(root.querySelector('#delete-recording-title')).toBeNull();
  });

  it('shows no failed deletion of the earlier recording on the later recovered one', async () => {
    const deletion = createDeferred<void>();
    const { root } = recoveredResult(true, { onDeleteRecording: () => deletion.promise });
    await settle();
    clickAction(root, 'request-delete-recording');
    clickAction(root, 'confirm-delete-recording');
    clickAction(root, 'open-library');
    clickRecordingAction(root, 'recover-recording', 'r2');
    await settle();
    const resultMessage = viewMessage(root);

    deletion.reject(new Error('the recording could not be deleted'));
    await settle();

    expect(currentView(root)).toBe('result-audio');
    expect(viewMessage(root)).toBe(resultMessage);
  });

  it('shows no failed discard of the recovered recording on the My songs opened after it', async () => {
    const discard = createDeferred<void>();
    const { root } = recoveredResult(false, { onDiscardRecoverableRecording: () => discard.promise });
    await settle();
    clickAction(root, 'discard-recoverable-recording');
    clickAction(root, 'open-library');
    clickAction(root, 'open-my-songs');

    discard.reject(new Error('the recording could not be discarded'));
    await settle();

    expect(currentView(root)).toBe('my-songs');
    expect(viewMessage(root)).toBe('');
  });
});

describe('a list update on Home or Settings stays on the page it belongs to (Playback lifecycle 4)', () => {
  type ListAction = readonly [string, (settled: Deferred<void>) => { root: HTMLElement }];
  const LIST_ACTIONS: readonly ListAction[] = [
    ['discarding a recoverable recording from Home', (settled) => {
      const { root, app } = mount({ onDiscardRecoverableRecording: () => settled.promise });
      app.setTemplates([songTemplate('n')]);
      app.setRecoverableRecordings([localRecording('r1', false)]);
      clickRecordingAction(root, 'discard-recoverable-recording', 'r1');
      return { root };
    }],
    ['deleting a template from My songs', (settled) => {
      const { root, app } = mount({ onDeleteTemplate: () => settled.promise });
      app.setTemplates([songTemplate('a'), songTemplate('n')]);
      openSongRow(root, 'a');
      clickTemplateAction(root, 'request-delete-template', 'a');
      clickAction(root, 'confirm-delete-template');
      clickAction(root, 'open-home');
      return { root };
    }],
    ['deleting a saved recording in Settings', (settled) => {
      const { root, app } = mount({
        onListRecordings: () => [savedRecording('s1')],
        onDeleteRecording: () => settled.promise
      });
      app.setTemplates([songTemplate('n')]);
      clickAction(root, 'open-settings');
      return { root };
    }]
  ];

  async function newRenameAfter(start: ListAction[1]) {
    const settled = createDeferred<void>();
    const { root } = start(settled);
    if (currentView(root) === 'settings') {
      await settle();
      clickRecordingAction(root, 'request-delete-saved-recording', 's1');
      clickAction(root, 'confirm-delete-saved-recording');
      clickAction(root, 'open-library');
    }
    typeSongName(root, 'n', 'My new song');
    return { root, settled };
  }

  it.each(LIST_ACTIONS)('keeps the name the student is typing on a newer My songs when %s finishes', async (_name, start) => {
    const { root, settled } = await newRenameAfter(start);
    const field = songNameField(root);

    settled.resolve(undefined);
    await settle();

    expect(currentView(root)).toBe('my-songs');
    expect(songNameField(root)).toBe(field);
    expect(songNameField(root).value).toBe('My new song');
  });

  it.each(LIST_ACTIONS)('shows no failure on a newer My songs when %s fails', async (_name, start) => {
    const { root, settled } = await newRenameAfter(start);

    settled.reject(new Error('the local store failed'));
    await settle();

    expect(currentView(root)).toBe('my-songs');
    expect(songNameField(root).value).toBe('My new song');
    expect(viewMessage(root)).toBe('');
  });

  it('deletes a saved recording once and lists it no more without a failure when its confirmation is double-tapped', async () => {
    const { store } = await storeWithFinalRecording('s1');
    const onDeleteRecording = vi.fn((recordingId: string) => store.deleteRecording(recordingId));
    const { root } = mount({ onListRecordings: () => store.listRecordings(), onDeleteRecording });
    clickAction(root, 'open-settings');
    await settle(20);
    clickRecordingAction(root, 'request-delete-saved-recording', 's1');
    clickAction(root, 'confirm-delete-saved-recording');
    clickAction(root, 'confirm-delete-saved-recording');
    await settle(20);

    expect(onDeleteRecording).toHaveBeenCalledTimes(1);
    expect(await store.getRecording('s1')).toBeNull();
    expect(currentView(root)).toBe('settings');
    expect(root.querySelector('[data-recording-id="s1"]')).toBeNull();
    expect(root.querySelector('[data-action="confirm-delete-saved-recording"]')).toBeNull();
    expect(viewMessage(root)).toBe('');
  });

  it('still updates the Home list and reports a failure while Home is shown', async () => {
    const discards = createCallQueue<void>();
    const { root, app } = mount({ onDiscardRecoverableRecording: discards.next });
    app.setRecoverableRecordings([localRecording('r1', false), localRecording('r2', false)]);
    clickRecordingAction(root, 'discard-recoverable-recording', 'r1');
    discards.calls[0]?.resolve(undefined);
    await settle();
    expect(root.querySelector('[data-action="recover-recording"][data-recording-id="r1"]')).toBeNull();

    clickRecordingAction(root, 'discard-recoverable-recording', 'r2');
    discards.calls[1]?.reject(new Error('the recording could not be discarded'));
    await settle();

    expect(currentView(root)).toBe('home');
    expect(viewMessage(root)).toBe(uiFeedbackMessage('en', 'recording-discard-failed'));
  });
});

describe('End practice lets nothing start on the Practice page it is leaving (Playback lifecycle 4)', () => {
  function practiceOnA(options: RenderAppOptions) {
    const leave = createDeferred<boolean>();
    const { root, app } = mount({ onOpenTemplate: (templateId) => songTemplate(templateId), onLeavePractice: () => leave.promise, ...options });
    app.setTemplates([songTemplate('a')]);
    clickTemplateAction(root, 'open-template', 'a');
    return { root, app, leave };
  }

  it('starts no playback or recording when they are tapped while End practice is stopping', async () => {
    const onTogglePlayback = vi.fn(() => 'playing' as const);
    const onToggleRecording = vi.fn(() => true);
    const { root, leave } = practiceOnA({ onTogglePlayback, onToggleRecording });
    await settle();
    clickAction(root, 'toggle-recording');
    expect(root.querySelector('[data-action="confirm-start-recording"]')).not.toBeNull();

    clickAction(root, 'open-library');
    clickAction(root, 'confirm-start-recording');
    clickAction(root, 'toggle-playback');
    await settle();

    expect(onToggleRecording).not.toHaveBeenCalled();
    expect(onTogglePlayback).not.toHaveBeenCalled();
    leave.resolve(true);
    await settle();
    expect(currentView(root)).toBe('home');
  });

  it('asks for no microphone when Retry is tapped while End practice is stopping', async () => {
    const onStartPitchMonitor = vi.fn(() => Promise.reject(new Error('no input device')));
    const { root, leave } = practiceOnA({ onStartPitchMonitor });
    await settle();
    expect(onStartPitchMonitor).toHaveBeenCalledTimes(1);

    clickAction(root, 'open-library');
    clickAction(root, 'retry-microphone');
    await settle();

    expect(onStartPitchMonitor).toHaveBeenCalledTimes(1);
    leave.resolve(true);
    await settle();
    expect(currentView(root)).toBe('home');
  });

  it('gives the Practice controls of the next practice back after End practice left', async () => {
    const onTogglePlayback = vi.fn(() => 'playing' as const);
    const { root, leave } = practiceOnA({ onTogglePlayback });
    await settle();
    clickAction(root, 'open-library');
    leave.resolve(true);
    await settle();
    expect(currentView(root)).toBe('home');

    clickTemplateAction(root, 'open-template', 'a');
    await settle();
    clickAction(root, 'toggle-playback');
    await settle();

    expect(currentView(root)).toBe('practice');
    expect(onTogglePlayback).toHaveBeenCalledTimes(1);
  });

  it('shows no headphones check on the next practice when End practice was tapped while it was open', async () => {
    const onToggleRecording = vi.fn(() => true);
    const { root, leave } = practiceOnA({ onToggleRecording });
    await settle();
    clickAction(root, 'toggle-recording');
    expect(root.querySelector('[data-action="confirm-start-recording"]')).not.toBeNull();
    clickAction(root, 'open-library');
    leave.resolve(true);
    await settle();
    expect(currentView(root)).toBe('home');

    clickTemplateAction(root, 'open-template', 'a');
    await settle();

    expect(currentView(root)).toBe('practice');
    expect(root.querySelector('[data-action="confirm-start-recording"]')).toBeNull();
    expect(onToggleRecording).not.toHaveBeenCalled();
  });

  it('gives the Practice controls back when End practice stays on the page', async () => {
    const onTogglePlayback = vi.fn(() => 'playing' as const);
    const { root, leave } = practiceOnA({ onTogglePlayback });
    await settle();
    clickAction(root, 'open-library');

    leave.resolve(false);
    await settle();
    clickAction(root, 'toggle-playback');
    await settle();

    expect(currentView(root)).toBe('practice');
    expect(onTogglePlayback).toHaveBeenCalledTimes(1);
  });

  it('gives the Practice controls back with the failure when End practice fails', async () => {
    const onTogglePlayback = vi.fn(() => 'playing' as const);
    const { root, leave } = practiceOnA({ onTogglePlayback });
    await settle();
    clickAction(root, 'open-library');

    leave.reject(new Error('the recording could not be stopped'));
    await settle();
    expect(viewMessage(root)).toBe(uiFeedbackMessage('en', 'leave-recording-failed'));
    clickAction(root, 'toggle-playback');
    await settle();

    expect(currentView(root)).toBe('practice');
    expect(onTogglePlayback).toHaveBeenCalledTimes(1);
  });

  it('stays on the result shown while End practice was stopping', async () => {
    const { root, app, leave } = practiceOnA({});
    await settle();
    clickAction(root, 'open-library');
    app.showRecording(localRecording('r2', true));
    expect(currentView(root)).toBe('result-audio');

    leave.resolve(true);
    await settle();

    expect(currentView(root)).toBe('result-audio');
  });

  it('shows no failure of the first End practice when the second one is still leaving', async () => {
    const leaves = createCallQueue<boolean>();
    const { root, app } = mount({ onOpenTemplate: (templateId) => songTemplate(templateId), onLeavePractice: leaves.next });
    app.setTemplates([songTemplate('a')]);
    clickTemplateAction(root, 'open-template', 'a');
    await settle();
    const practiceMessage = viewMessage(root);
    clickAction(root, 'open-library');
    clickAction(root, 'open-library');

    leaves.calls[0]?.reject(new Error('the recording could not be stopped'));
    await settle();
    expect(viewMessage(root)).toBe(practiceMessage);
    leaves.calls[1]?.resolve(true);
    await settle();

    expect(currentView(root)).toBe('home');
  });
});

describe('only the latest saved-recording open shows its result (truthfulness 6, Playback lifecycle 11)', () => {
  type OpenOutcome = readonly [string, (call: Deferred<LocalRecording | null>, recording: LocalRecording) => void];
  const OPEN_OUTCOMES: readonly OpenOutcome[] = [
    ['finds the recording', (call, recording) => call.resolve(recording)],
    ['finds no recording', (call) => call.resolve(null)],
    ['fails', (call) => call.reject(new Error('IndexedDB internal detail'))]
  ];

  function finalRecording(id: string): LocalRecording {
    return { ...localRecording(id, true), blob: new Blob([`take ${id}`], { type: 'audio/webm' }) };
  }

  function openButton(root: HTMLElement, recordingId: string): HTMLButtonElement | null {
    return root.querySelector<HTMLButtonElement>(`[data-action="open-saved-recording"][data-recording-id="${recordingId}"]`);
  }

  async function settingsWithRows(options: RenderAppOptions = {}) {
    const opens = createCallQueue<LocalRecording | null>();
    const onOpenSavedRecording = vi.fn(opens.next);
    const mounted = mount({
      onListRecordings: async () => [savedRecording('a'), savedRecording('b')],
      onOpenSavedRecording,
      ...options
    });
    clickAction(mounted.root, 'open-settings');
    await vi.waitFor(() => expect(openButton(mounted.root, 'b')).not.toBeNull());
    return { ...mounted, opens, onOpenSavedRecording };
  }

  it.each(OPEN_OUTCOMES)('stays Home without a message when an open that %s finishes after the student left Settings', async (_name, finish) => {
    const { root, opens } = await settingsWithRows();
    openButton(root, 'a')?.click();
    clickAction(root, 'open-library');

    finish(opens.calls[0], finalRecording('a'));
    await settle();

    expect(currentView(root)).toBe('home');
    expect(viewMessage(root)).toBe('');
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it.each(OPEN_OUTCOMES)('shows nothing in a Settings reopened after an open that %s was left behind', async (_name, finish) => {
    const { root, opens } = await settingsWithRows();
    openButton(root, 'a')?.click();
    clickAction(root, 'open-library');
    clickAction(root, 'open-settings');
    await settle();

    finish(opens.calls[0], finalRecording('a'));
    await settle();

    expect(currentView(root)).toBe('settings');
    expect(viewMessage(root)).toBe('');
    expect(openButton(root, 'a')?.disabled).toBe(false);
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it.each(['the earlier open finishes first', 'the later open finishes first'] as const)('shows only the recording opened last when %s', async (order) => {
    const { root, opens, onOpenSavedRecording } = await settingsWithRows();
    const first = finalRecording('a');
    const second = finalRecording('b');
    openButton(root, 'a')?.click();
    openButton(root, 'b')?.click();

    const finishes = order === 'the earlier open finishes first'
      ? [() => opens.calls[0].resolve(first), () => opens.calls[1].resolve(second)]
      : [() => opens.calls[1].resolve(second), () => opens.calls[0].resolve(first)];
    for (const finish of finishes) {
      finish();
      await settle();
    }

    expect(currentView(root)).toBe('result-audio');
    expect(onOpenSavedRecording).toHaveBeenNthCalledWith(1, 'a');
    expect(onOpenSavedRecording).toHaveBeenLastCalledWith('b');
    expect(URL.createObjectURL).toHaveBeenCalledOnce();
    expect(URL.createObjectURL).toHaveBeenCalledWith(second.blob);
  });

  it.each(OPEN_OUTCOMES)('keeps the busy row of a second open of the same recording when the first open %s', async (_name, finish) => {
    const { root, opens } = await settingsWithRows();
    openButton(root, 'a')?.click();
    clickAction(root, 'open-library');
    clickAction(root, 'open-settings');
    await settle();
    openButton(root, 'a')?.click();

    finish(opens.calls[0], finalRecording('a'));
    await settle();
    expect(viewMessage(root)).toBe('');
    expect(root.querySelector('[data-saved-recording-id="a"]')).not.toBeNull();
    // A Settings re-render shows the busy state the app holds, not the one rendered before.
    click(root, '[data-theme-option="dark"]');
    expect(currentView(root)).toBe('settings');
    expect(openButton(root, 'a')?.getAttribute('aria-busy')).toBe('true');
    openButton(root, 'a')?.removeAttribute('disabled');
    openButton(root, 'a')?.click();
    expect(opens.calls).toHaveLength(2);

    opens.calls[1].resolve(finalRecording('a'));
    await settle();
    expect(currentView(root)).toBe('result-audio');
    expect(URL.createObjectURL).toHaveBeenCalledOnce();
    expect(opens.calls).toHaveLength(2);
  });

  // Failure visibility 1 and 5: deleting another row does not cancel a pending open, and its
  // failure is shown on the view the student is on unless they started another action since.
  it.each([
    ['on Settings while the open still loads', null],
    ['on the audio result view the pending open showed meanwhile', 'result-audio'],
    ['on the video result view the pending open showed meanwhile', 'result-video']
  ] as const)('reports a failed deletion of another row %s', async (_name, resultView) => {
    const deletion = createDeferred<void>();
    const { root, opens } = await settingsWithRows({ onDeleteRecording: () => deletion.promise });
    openButton(root, 'a')?.click();
    clickRecordingAction(root, 'request-delete-saved-recording', 'b');
    clickAction(root, 'confirm-delete-saved-recording');
    if (resultView) {
      opens.calls[0].resolve({ ...finalRecording('a'), hasVideo: resultView === 'result-video' });
      await settle();
      expect(currentView(root)).toBe(resultView);
    }

    deletion.reject(new Error('IndexedDB internal detail'));
    await settle();

    expect(currentView(root)).toBe(resultView ?? 'settings');
    expect(viewMessage(root)).toBe(settingsDataCopy('en').recordingDeleteFailed);
    expect(root.textContent).not.toContain('IndexedDB internal detail');
  });

  it.each([
    ['went Back Home', (root: HTMLElement) => clickAction(root, 'open-library'), false, 'home'],
    ['went Back Home and reopened Settings', (root: HTMLElement) => {
      clickAction(root, 'open-library');
      clickAction(root, 'open-settings');
    }, false, 'settings'],
    ['opened a recording that is still loading', (root: HTMLElement) => openButton(root, 'a')?.click(), false, 'settings'],
    ['opened a recording', (root: HTMLElement) => openButton(root, 'a')?.click(), true, 'result-audio']
  ] as const)('shows no failed deletion of a saved recording after the student %s', async (_name, nextAction, openFinishes, expectedView) => {
    const deletion = createDeferred<void>();
    const { root, opens } = await settingsWithRows({ onDeleteRecording: () => deletion.promise });
    clickRecordingAction(root, 'request-delete-saved-recording', 'b');
    clickAction(root, 'confirm-delete-saved-recording');
    nextAction(root);
    if (openFinishes) {
      opens.calls[0].resolve(finalRecording('a'));
    }
    await settle();

    deletion.reject(new Error('IndexedDB internal detail'));
    await settle();

    expect(currentView(root)).toBe(expectedView);
    expect(viewMessage(root)).toBe('');
    expect(root.textContent).not.toContain(settingsDataCopy('en').recordingDeleteFailed);
  });

  // Truthfulness 3 and Failure visibility 1: the media check and an action failure each keep
  // their own line on the result view, in either order and through a re-render.
  it.each([
    ['audio', 'loadedmetadata', appSourceCopy.resultPlayable],
    ['video', 'loadedmetadata', appSourceCopy.resultPlayable],
    ['audio', 'error', appSourceCopy.resultPreviewUnavailable],
    ['video', 'error', appSourceCopy.resultPreviewUnavailable]
  ] as const)('keeps a deletion failure and the %s media check (%s) apart on the result view in either order', async (kind, mediaEvent, mediaSource) => {
    const mediaText = localizeAppCopy('en', mediaSource);
    for (const failureFirst of [true, false]) {
      document.body.innerHTML = '';
      const deletion = createDeferred<void>();
      const { root, app, opens } = await settingsWithRows({ onDeleteRecording: () => deletion.promise });
      openButton(root, 'a')?.click();
      clickRecordingAction(root, 'request-delete-saved-recording', 'b');
      clickAction(root, 'confirm-delete-saved-recording');
      opens.calls[0].resolve({ ...finalRecording('a'), hasVideo: kind === 'video' });
      await settle();
      const fail = async () => {
        deletion.reject(new Error('IndexedDB internal detail'));
        await settle();
      };
      const check = () => root.querySelector('[data-local-media]')?.dispatchEvent(new Event(mediaEvent));
      if (failureFirst) {
        await fail();
        check();
      } else {
        check();
        await fail();
      }

      for (const pass of ['as shown', 'after a re-render']) {
        expect(root.querySelector('[data-result-message]')?.textContent, pass).toBe(settingsDataCopy('en').recordingDeleteFailed);
        expect(root.querySelector('[data-result-media-status]')?.textContent, pass).toBe(mediaText);
        expect(root.querySelector<HTMLElement>('[data-result-state]')?.dataset.resultState, pass).toBe(mediaEvent === 'error' ? 'error' : 'playable');
        app.setLanguagePreference('en');
      }
      app.destroy();
    }
  });

  it.each(OPEN_OUTCOMES)('shows nothing when an open that %s finishes after deleting all local data was started', async (_name, finish) => {
    const deletingAll = createDeferred<void>();
    const { root, opens } = await settingsWithRows({ onDeleteAllData: () => deletingAll.promise });
    openButton(root, 'a')?.click();
    clickAction(root, 'request-delete-all-data');
    clickAction(root, 'confirm-delete-all-data');

    finish(opens.calls[0], finalRecording('a'));
    await settle();

    expect(currentView(root)).toBe('settings');
    expect(viewMessage(root)).toBe('');
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  const SETTINGS_CHANGES: readonly (readonly [string, (root: HTMLElement) => void])[] = [
    ['the language changes', (root) => click(root, '[data-language-option="es"]')],
    ['the theme changes', (root) => click(root, '[data-theme-option="dark"]')],
    ['the ad consent changes', (root) => click(root, '[data-ad-consent="declined"]')],
    ['the calibration changes', (root) => {
      const input = root.querySelector<HTMLInputElement>('input[name="microphone-calibration"]');
      if (!input) {
        throw new Error('no calibration input');
      }
      input.value = '12';
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }],
    ['another recording is deleted', (root) => {
      clickRecordingAction(root, 'request-delete-saved-recording', 'b');
      clickAction(root, 'confirm-delete-saved-recording');
    }]
  ];

  it.each(SETTINGS_CHANGES)('still opens the recording when %s on Settings while it loads', async (_name, change) => {
    const { root, opens } = await settingsWithRows({ onDeleteRecording: async () => undefined });
    const recording = finalRecording('a');
    openButton(root, 'a')?.click();

    change(root);
    await settle();
    expect(openButton(root, 'a')?.getAttribute('aria-busy')).toBe('true');
    opens.calls[0].resolve(recording);
    await settle();

    expect(currentView(root)).toBe('result-audio');
    expect(URL.createObjectURL).toHaveBeenCalledWith(recording.blob);
    expect(root.querySelector('[data-local-media]')?.getAttribute('src')).toBe('blob:local');
  });

  it('still reports the failure of an open that fails after a theme change on Settings', async () => {
    const { root, opens } = await settingsWithRows();
    openButton(root, 'a')?.click();
    click(root, '[data-theme-option="dark"]');

    opens.calls[0].reject(new Error('IndexedDB internal detail'));
    await settle();

    expect(currentView(root)).toBe('settings');
    expect(viewMessage(root)).toBe(uiFeedbackMessage('en', 'recording-open-failed'));
  });
});
