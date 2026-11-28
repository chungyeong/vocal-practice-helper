// @vitest-environment jsdom

import { createStartPracticeHandler, LocalPracticeSession } from '../../src/app-runtime';
import { LocalAudioEngine } from '../../src/audio/engine';
import { playbackFailureMessage, uiFeedbackMessage } from '../../src/i18n/catalog';
import { createPracticeProgressPresenter, type PracticeProgressPresenter } from '../../src/practice/practice-progress-presenter';
import { createPracticeWiring } from '../../src/practice/practice-wiring';
import type { ReferencePitchEvent } from '../../src/practice/reference-pitch';
import type { LocalRecording, PracticeTemplate } from '../../src/storage/local-store';
import { renderApp, type LocalPracticeApp, type RenderAppOptions } from '../../src/ui/app';

// The store calls of YouTube songs, which these tests never make.
const noYouTubeSong = async (): Promise<never> => {
  throw new Error('This test has no YouTube song');
};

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

class FakeSourceNode {
  buffer: unknown = null;
  started = false;
  stopped = false;
  connect(): void {}
  disconnect(): void {}
  start(): void {
    this.started = true;
  }
  stop(): void {
    this.stopped = true;
  }
  addEventListener(): void {}
}

/** Fake AudioContext whose decodes are keyed by the encoded text so a test resolves each source on demand. */
class FakeAudioContext {
  static instances: FakeAudioContext[] = [];
  static decodes = new Map<string, Deferred<unknown>>();
  state = 'suspended';
  currentTime = 0;
  destination = {};
  audioWorklet = undefined;
  sources: FakeSourceNode[] = [];
  resume: () => Promise<void> = async () => {
    this.setState('running');
  };
  private readonly listeners: Array<() => void> = [];

  constructor() {
    FakeAudioContext.instances.push(this);
  }

  static decode(key: string): Deferred<unknown> {
    const existing = FakeAudioContext.decodes.get(key);
    if (existing) {
      return existing;
    }
    const created = createDeferred<unknown>();
    FakeAudioContext.decodes.set(key, created);
    return created;
  }

  decodeAudioData(encoded: ArrayBuffer): Promise<unknown> {
    return FakeAudioContext.decode(new TextDecoder().decode(encoded)).promise;
  }

  close(): Promise<void> {
    this.state = 'closed';
    return Promise.resolve();
  }

  setState(next: string): void {
    this.state = next;
    for (const listener of [...this.listeners]) {
      listener();
    }
  }

  addEventListener(_type: string, listener: () => void): void {
    this.listeners.push(listener);
  }

  createBufferSource(): FakeSourceNode {
    const source = new FakeSourceNode();
    this.sources.push(source);
    return source;
  }

  createBuffer() {
    return { getChannelData: () => new Float32Array(1) };
  }
}

function decodedBuffer(durationSec: number) {
  return { duration: durationSec, numberOfChannels: 1, length: 10, sampleRate: 48_000, getChannelData: () => new Float32Array(10) };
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
    type: 'warmup',
    warmup: { kind: 'scale', root: 'C3', bpm: 80, passes: 3, startNote: 'C3', highestNote: 'C4', stepDegrees: 2, direction: 'up' }
  };
}

function recoverableRecording(id: string): LocalRecording {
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

interface PracticeFlowOptions {
  missingSources?: readonly string[];
  /** App callbacks main.ts provides outside the practice wiring (recovery, deletion, template edits). */
  appOptions?: Pick<RenderAppOptions, 'onDeleteTemplate' | 'onRecoverRecording' | 'onDeleteRecording' | 'onRenameTemplate'>;
  listTemplates?: () => Promise<PracticeTemplate[]>;
  /** Reads a stored template; a test holds the read of a warm-up to keep its open pending. Undefined reads as stored. */
  getTemplate?: (templateId: string) => Promise<PracticeTemplate | null> | undefined;
  /** Stops the microphone; End practice waits for it. */
  stopPitchMonitor?: () => Promise<void>;
}

/**
 * Bootstraps the real engine, session, progress presenter and app with the
 * same practice wiring src/main.ts uses, including its start-practice handler
 * (song path only; the microphone is a spy and nothing records). A new song
 * template gets the id new-1, new-2, ... and its source decodes under the text
 * of the chosen file.
 */
function createPracticeFlow(templates: readonly PracticeTemplate[], options: PracticeFlowOptions = {}) {
  vi.stubGlobal('AudioContext', FakeAudioContext);
  const byId = new Map(templates.map((template) => [template.id, template]));
  const missingSources = new Set(options.missingSources ?? []);
  const listedTemplate = (templateId: string): PracticeTemplate => {
    const template = byId.get(templateId);
    if (!template) {
      throw new Error(`the practice flow lists no template ${templateId}`);
    }
    return template;
  };
  const store = {
    getTemplate: async (templateId: string) => (await options.getTemplate?.(templateId)) ?? byId.get(templateId) ?? null,
    getSourceBlob: async (templateId: string) => (
      byId.has(templateId) && !missingSources.has(templateId) ? new Blob([templateId], { type: 'audio/mpeg' }) : null
    ),
    // A song added from a file is stored, so its later saves find it.
    saveTemplate: async (template: PracticeTemplate) => {
      byId.set(template.id, template);
    },
    listTemplates: options.listTemplates ?? (async () => [...templates]),
    deleteTemplate: async () => undefined,
    // A range picked in My songs is saved before its song opens (redesign §4 R1-4).
    updateTemplateSegment: async (templateId: string, segment: PracticeTemplate['segment'], updatedAt: number): Promise<PracticeTemplate> => ({ ...listedTemplate(templateId), segment, updatedAt }),
    // Key, tempo and section saves succeed; this store's reads keep returning the templates it was given.
    updateTemplateSections: async (templateId: string, sections: NonNullable<PracticeTemplate['sections']>, updatedAt: number): Promise<PracticeTemplate> => ({ ...listedTemplate(templateId), sections, updatedAt }),
    updateTemplatePlayback: async (templateId: string, playback: { semitoneShift?: number; tempoRate?: number }, updatedAt: number): Promise<PracticeTemplate> => ({ ...listedTemplate(templateId), ...playback, updatedAt }),
    setLastPracticeTemplateId: async () => undefined,
    // The recent practice time and reference saves succeed the same way (redesign §4 R1-4).
    updateTemplateLastPracticedAt: async (templateId: string, at: number): Promise<PracticeTemplate> => ({ ...listedTemplate(templateId), lastPracticedAt: at }),
    updateTemplateReferencePitches: async (templateId: string, referencePitches: ReferencePitchEvent[], updatedAt: number): Promise<PracticeTemplate> => ({ ...listedTemplate(templateId), referencePitches, updatedAt }),
    replaceTemplateReferenceInSection: async (): Promise<never> => {
      throw new Error('This test writes no guide reference');
    },
    removeTemplateReferenceOrigin: async (): Promise<never> => {
      throw new Error('This test writes no guide reference');
    },
    ensureTemplate: async (template: PracticeTemplate): Promise<PracticeTemplate> => byId.get(template.id) ?? template,
    ensureYouTubeTemplate: noYouTubeSong,
    updateYouTubeSource: noYouTubeSong,
    updateTemplateWaveformPeaks: noYouTubeSong,
    updateYouTubeUnplayable: noYouTubeSong,
    listRecordings: async () => []
  };
  const audio = new LocalAudioEngine();
  let createdTemplates = 0;
  let app: LocalPracticeApp | null = null;
  let presenter: PracticeProgressPresenter | null = null;
  const session = new LocalPracticeSession(
    audio,
    (reason) => {
      app?.setPitchShiftCapability(audio.getPitchShiftCapability());
      app?.setPlaybackFailure(reason);
    },
    (event) => presenter?.handleSessionEvent(event)
  );
  const practice = createPracticeWiring({
    store,
    audio,
    session,
    warmup: { play: async () => undefined, stop: () => undefined, stopForBackground: () => undefined },
    pitchMonitor: { stop: options.stopPitchMonitor ?? (async () => undefined) },
    startPractice: createStartPracticeHandler({
      store,
      audio,
      createId: () => {
        createdTemplates += 1;
        return `new-${createdTemplates}`;
      }
    }),
    stopRecordingIfActive: async () => false,
    runtimeLocale: { current: () => 'en' },
    fetchYouTubeTitle: async () => null,
    view: () => {
      if (!app) {
        throw new Error('the app is not rendered yet');
      }
      return app;
    },
    progress: () => {
      if (!presenter) {
        throw new Error('the progress presenter is not created yet');
      }
      return presenter;
    }
  });
  const startPitchMonitor = vi.fn<NonNullable<RenderAppOptions['onStartPitchMonitor']>>(() => undefined);
  const root = document.createElement('div');
  document.body.append(root);
  vi.stubGlobal('scrollTo', vi.fn());
  const renderedApp = renderApp(root, {
    locale: 'en',
    languagePreference: 'en',
    onStartPitchMonitor: startPitchMonitor,
    ...practice.handlers,
    ...options.appOptions
  });
  app = renderedApp;
  presenter = createPracticeProgressPresenter({
    view: renderedApp,
    locale: () => 'en',
    activeSemitoneShift: () => session.activeSemitoneShift,
    activeTempoRate: () => session.activeTempoRate,
    templateLoopCount: () => practice.currentTemplate()?.loopCount ?? null
  });
  renderedApp.setTemplates(templates);
  const context = () => {
    const created = FakeAudioContext.instances[0];
    if (!created) {
      throw new Error('the engine has not created its audio context yet');
    }
    return created;
  };
  return {
    root,
    app: renderedApp,
    session,
    audio,
    practice,
    startPitchMonitor,
    context,
    startedSources: () => context().sources.filter((source) => source.started),
    audibleSources: () => context().sources.filter((source) => source.started && !source.stopped)
  };
}

function clickTemplateAction(root: HTMLElement, action: 'open-template' | 'open-whole-song' | 'rename-song' | 'request-delete-template', templateId: string): void {
  const button = root.querySelector<HTMLButtonElement>(`[data-action="${action}"][data-template-id="${templateId}"]`);
  if (!button) {
    throw new Error(`no ${action} button for ${templateId}`);
  }
  button.click();
}

/** Opens My songs, if it is not open, and the row of the song. */
function openSongRow(root: HTMLElement, templateId: string): void {
  if (currentView(root) !== 'my-songs') {
    clickAction(root, 'open-my-songs');
  }
  const toggle = root.querySelector<HTMLButtonElement>(`[data-song-row="${templateId}"] [data-action="toggle-song-row"]`);
  if (!toggle) {
    throw new Error(`no row for ${templateId}`);
  }
  if (toggle.getAttribute('aria-expanded') !== 'true') {
    toggle.click();
  }
}

/** Opens the whole song from its row in My songs (redesign §4 R1-4); its range is saved, then its source loads. */
function openWholeSong(root: HTMLElement, templateId: string): void {
  openSongRow(root, templateId);
  clickTemplateAction(root, 'open-whole-song', templateId);
}

function songNameField(root: HTMLElement): HTMLInputElement {
  const input = root.querySelector<HTMLInputElement>('input[name="song-name"]');
  if (!input) {
    throw new Error('no song name field');
  }
  return input;
}

function typeSongName(root: HTMLElement, templateId: string, name: string): void {
  openSongRow(root, templateId);
  clickTemplateAction(root, 'rename-song', templateId);
  const input = songNameField(root);
  input.value = name;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function transport(root: HTMLElement): HTMLButtonElement {
  const button = root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]');
  if (!button) {
    throw new Error('the Practice transport is not rendered');
  }
  return button;
}

function currentView(root: HTMLElement): string | undefined {
  return root.querySelector<HTMLElement>('[data-view]')?.dataset.view;
}

function practiceTitle(root: HTMLElement): string | null {
  return root.querySelector('[data-practice-title]')?.textContent ?? null;
}

function practiceMessage(root: HTMLElement): string {
  return root.querySelector('.practice-message')?.textContent ?? '';
}

const VIEW_STATUS_LINES: Readonly<Record<string, string>> = {
  home: '.home-message',
  'my-songs': '.my-songs-message',
  practice: '.practice-message',
  settings: '.settings-message'
};

/**
 * Text of the status line the current view renders, where a stale open
 * failure would become visible. Throws when the view renders none, so a check
 * can never pass only because the element is absent.
 */
function viewMessage(root: HTMLElement): string {
  const view = currentView(root) ?? 'unknown';
  const selector = VIEW_STATUS_LINES[view];
  const statusLine = selector ? root.querySelector(selector) : null;
  if (!statusLine) {
    throw new Error(`the ${view} view renders no status line`);
  }
  return statusLine.textContent ?? '';
}

function clickAction(root: HTMLElement, action: string): void {
  const button = root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`);
  if (!button) {
    throw new Error(`no ${action} button`);
  }
  button.click();
}

/** Picks a local song file on Home or in the add-song sheet; its source decodes under its text. */
function pickSongFile(root: HTMLElement, text: string): void {
  const input = root.querySelector<HTMLInputElement>('[data-song-file-input]');
  if (!input) {
    throw new Error('no song file input');
  }
  Object.defineProperty(input, 'files', { value: [new File([text], `${text}.mp3`, { type: 'audio/mpeg' })], configurable: true });
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

function finalRecording(id: string): LocalRecording {
  return { ...recoverableRecording(id), isFinal: true };
}

async function settle(rounds = 5): Promise<void> {
  for (let round = 0; round < rounds; round += 1) {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  }
}

beforeEach(() => {
  FakeAudioContext.instances = [];
  FakeAudioContext.decodes.clear();
  document.body.innerHTML = '';
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('stale opens from My songs never take over the view (Playback lifecycle 4 and 11)', () => {
  it('keeps Practice on template C when the earlier whole-song open of template B finishes loading last', async () => {
    const flow = createPracticeFlow([songTemplate('b'), songTemplate('c')]);

    openWholeSong(flow.root, 'b');
    await settle();
    openWholeSong(flow.root, 'c');
    await settle();
    FakeAudioContext.decode('c').resolve(decodedBuffer(120));
    await settle(10);
    expect(currentView(flow.root)).toBe('practice');
    expect(practiceTitle(flow.root)).toBe('Template c');

    FakeAudioContext.decode('b').resolve(decodedBuffer(90));
    await settle(10);

    expect(currentView(flow.root)).toBe('practice');
    expect(practiceTitle(flow.root)).toBe('Template c');
    expect(flow.practice.currentTemplate()).toMatchObject({ id: 'c' });
    expect(flow.audio.durationSec).toBe(120);
    expect(viewMessage(flow.root)).toBe('');
  });

  it('keeps Practice A playing when a whole-song open of template B started before opening A finishes loading', async () => {
    const flow = createPracticeFlow([songTemplate('a'), songTemplate('b')]);

    openWholeSong(flow.root, 'b');
    await settle();
    clickAction(flow.root, 'open-home');
    clickTemplateAction(flow.root, 'open-template', 'a');
    await settle();
    expect(currentView(flow.root)).toBe('home');
    expect(viewMessage(flow.root)).toBe('');
    FakeAudioContext.decode('a').resolve(decodedBuffer(120));
    await settle(10);
    expect(currentView(flow.root)).toBe('practice');
    transport(flow.root).click();
    await settle(10);
    expect(flow.session.playbackState).toBe('playing');
    expect(flow.audibleSources()).toHaveLength(1);
    const playingMessage = practiceMessage(flow.root);

    FakeAudioContext.decode('b').resolve(decodedBuffer(120));
    await settle(10);

    expect(currentView(flow.root)).toBe('practice');
    expect(practiceTitle(flow.root)).toBe('Template a');
    expect(viewMessage(flow.root)).toBe(playingMessage);
    expect(flow.session.playbackState).toBe('playing');
    expect(transport(flow.root).dataset.playbackState).toBe('playing');
    expect(flow.startedSources()).toHaveLength(1);
    expect(flow.audibleSources()).toHaveLength(1);
  });

  it('opens Practice A when the whole songs of B and A are opened in the same tick', async () => {
    const flow = createPracticeFlow([songTemplate('a'), songTemplate('b')]);

    openWholeSong(flow.root, 'b');
    openWholeSong(flow.root, 'a');
    await settle();
    // The superseded open of B has settled; A is still decoding, so My songs is still shown.
    expect(currentView(flow.root)).toBe('my-songs');
    expect(viewMessage(flow.root)).toBe('');
    FakeAudioContext.decode('a').resolve(decodedBuffer(120));
    FakeAudioContext.decode('b').resolve(decodedBuffer(90));
    await settle(10);

    expect(currentView(flow.root)).toBe('practice');
    expect(practiceTitle(flow.root)).toBe('Template a');
    expect(flow.audio.durationSec).toBe(120);
    expect(viewMessage(flow.root)).toBe('');
  });
});

describe('leaving the page supersedes a pending open (Playback lifecycle 11)', () => {
  it('keeps My songs and the name being typed there when the earlier open of template B finishes loading', async () => {
    const flow = createPracticeFlow([songTemplate('b'), songTemplate('n')]);

    clickTemplateAction(flow.root, 'open-template', 'b');
    await settle();
    typeSongName(flow.root, 'n', 'My new song');
    const field = songNameField(flow.root);

    FakeAudioContext.decode('b').resolve(decodedBuffer(120));
    await settle(10);

    expect(currentView(flow.root)).toBe('my-songs');
    expect(songNameField(flow.root)).toBe(field);
    expect(field.value).toBe('My new song');
    expect(flow.practice.currentTemplate()).toBeNull();
    expect(viewMessage(flow.root)).toBe('');
  });

  it('stays in Settings when the earlier whole-song open of template B finishes loading', async () => {
    const flow = createPracticeFlow([songTemplate('b')]);

    openWholeSong(flow.root, 'b');
    await settle();
    clickAction(flow.root, 'open-home');
    clickAction(flow.root, 'open-settings');
    await settle();
    expect(currentView(flow.root)).toBe('settings');

    FakeAudioContext.decode('b').resolve(decodedBuffer(120));
    await settle(10);

    expect(currentView(flow.root)).toBe('settings');
    expect(flow.practice.currentTemplate()).toBeNull();
    expect(viewMessage(flow.root)).toBe('');
  });

  it('stays in free sing without a song when the earlier open of template B finishes loading', async () => {
    const flow = createPracticeFlow([songTemplate('b')]);

    clickTemplateAction(flow.root, 'open-template', 'b');
    await settle();
    clickAction(flow.root, 'start-free-sing');
    await settle();
    expect(flow.root.querySelector('[data-practice-kind="free"]')).not.toBeNull();

    FakeAudioContext.decode('b').resolve(decodedBuffer(120));
    await settle(10);

    expect(flow.root.querySelector('[data-practice-kind="free"]')).not.toBeNull();
    expect(practiceTitle(flow.root)).not.toBe('Template b');
    expect(flow.practice.currentTemplate()).toBeNull();
    expect(flow.root.querySelector('[data-action="toggle-playback"]')).toBeNull();
    expect(flow.startedSources()).toHaveLength(0);
    expect(viewMessage(flow.root)).toBe('');
  });
});

describe('leaving Home supersedes a pending open (Playback lifecycle 4 and 11)', () => {
  function recoveryFlow(templates: readonly PracticeTemplate[], recover: () => Promise<LocalRecording>) {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:recovered'), revokeObjectURL: vi.fn() });
    const flow = createPracticeFlow(templates, { appOptions: { onRecoverRecording: recover } });
    flow.app.setRecoverableRecordings([recoverableRecording('r1')]);
    return flow;
  }

  it('stays on the recovered result when the earlier whole-song open of template B finishes loading', async () => {
    const flow = recoveryFlow([songTemplate('b')], async () => recoverableRecording('r1'));

    openWholeSong(flow.root, 'b');
    await settle();
    clickAction(flow.root, 'open-home');
    clickAction(flow.root, 'recover-recording');
    await settle();
    expect(currentView(flow.root)).toBe('result-audio');

    FakeAudioContext.decode('b').resolve(decodedBuffer(120));
    await settle(10);

    expect(currentView(flow.root)).toBe('result-audio');
  });

  it('stays on the recovered result without Practice or the microphone when the earlier open of A finishes loading', async () => {
    const flow = recoveryFlow([songTemplate('a')], async () => recoverableRecording('r1'));

    clickTemplateAction(flow.root, 'open-template', 'a');
    await settle();
    clickAction(flow.root, 'recover-recording');
    await settle();
    expect(currentView(flow.root)).toBe('result-audio');

    FakeAudioContext.decode('a').resolve(decodedBuffer(120));
    await settle(10);

    expect(currentView(flow.root)).toBe('result-audio');
    expect(flow.startPitchMonitor).not.toHaveBeenCalled();
    expect(flow.practice.currentTemplate()).toBeNull();
  });

  it('never opens Practice A when A finishes loading after Recover was clicked but before the recording loaded', async () => {
    const recovery = createDeferred<LocalRecording>();
    const flow = recoveryFlow([songTemplate('a')], () => recovery.promise);

    clickTemplateAction(flow.root, 'open-template', 'a');
    await settle();
    clickAction(flow.root, 'recover-recording');
    await settle();
    FakeAudioContext.decode('a').resolve(decodedBuffer(120));
    await settle(10);
    expect(currentView(flow.root)).toBe('home');
    expect(flow.startPitchMonitor).not.toHaveBeenCalled();
    expect(flow.practice.currentTemplate()).toBeNull();

    recovery.resolve(recoverableRecording('r1'));
    await settle();

    expect(currentView(flow.root)).toBe('result-audio');
    expect(flow.startPitchMonitor).not.toHaveBeenCalled();
  });
});

describe('deleting a template supersedes its pending open (Playback lifecycle 11)', () => {
  function deleteTemplate(root: HTMLElement, templateId: string): void {
    openSongRow(root, templateId);
    clickTemplateAction(root, 'request-delete-template', templateId);
    clickAction(root, 'confirm-delete-template');
  }

  it('stays on My songs without Practice when the deleted template A finishes loading', async () => {
    const flow = createPracticeFlow([songTemplate('a')], { appOptions: { onDeleteTemplate: async () => undefined } });

    openWholeSong(flow.root, 'a');
    await settle();
    deleteTemplate(flow.root, 'a');
    await settle();
    FakeAudioContext.decode('a').resolve(decodedBuffer(120));
    await settle(10);

    expect(currentView(flow.root)).toBe('my-songs');
    expect(flow.root.querySelector('[data-song-row="a"]')).toBeNull();
    expect(flow.practice.currentTemplate()).toBeNull();
    expect(flow.startPitchMonitor).not.toHaveBeenCalled();
    expect(viewMessage(flow.root)).toBe('');
  });

  it('still opens template B when another template is deleted while B loads', async () => {
    const flow = createPracticeFlow([songTemplate('a'), songTemplate('b')], { appOptions: { onDeleteTemplate: async () => undefined } });

    openWholeSong(flow.root, 'b');
    await settle();
    deleteTemplate(flow.root, 'a');
    await settle();
    FakeAudioContext.decode('b').resolve(decodedBuffer(120));
    await settle(10);

    expect(currentView(flow.root)).toBe('practice');
    expect(practiceTitle(flow.root)).toBe('Template b');
    expect(flow.practice.currentTemplate()).toMatchObject({ id: 'b' });
  });
});

describe('Resume shows Pause as soon as the session accepts it (Playback lifecycle 10 and 7)', () => {
  async function interruptedPractice() {
    const flow = createPracticeFlow([songTemplate('a')]);
    clickTemplateAction(flow.root, 'open-template', 'a');
    await settle();
    FakeAudioContext.decode('a').resolve(decodedBuffer(120));
    await settle(10);
    transport(flow.root).click();
    await settle(10);
    expect(flow.audibleSources()).toHaveLength(1);
    flow.context().setState('suspended');
    await settle();
    expect(flow.session.playbackState).toBe('paused');
    expect(transport(flow.root).dataset.playbackState).toBe('paused');
    return flow;
  }

  it('shows Pause while the context still resumes, and a second tap pauses with nothing audible', async () => {
    const flow = await interruptedPractice();
    const slowResume = createDeferred<void>();
    const context = flow.context();
    context.resume = () => slowResume.promise.then(() => context.setState('running'));

    transport(flow.root).click();
    await settle();

    expect(flow.session.playbackState).toBe('playing');
    expect(transport(flow.root).dataset.playbackState).toBe('playing');
    expect(transport(flow.root).textContent).toBe('Pause');

    transport(flow.root).click();
    await settle();
    slowResume.resolve();
    await settle(10);

    expect(flow.session.playbackState).toBe('paused');
    expect(transport(flow.root).dataset.playbackState).toBe('paused');
    expect(transport(flow.root).textContent).toBe('Resume');
    expect(flow.audibleSources()).toHaveLength(0);
  });

  it('returns to Play with the actionable message when the accepted Resume fails to start audio', async () => {
    const flow = await interruptedPractice();
    const failingResume = createDeferred<void>();
    flow.context().resume = () => failingResume.promise;

    transport(flow.root).click();
    await settle();
    expect(transport(flow.root).dataset.playbackState).toBe('playing');
    failingResume.reject(new Error('NotAllowedError'));
    await settle(10);

    expect(flow.session.playbackState).toBe('idle');
    expect(transport(flow.root).dataset.playbackState).toBe('idle');
    expect(transport(flow.root).textContent).toBe('Play');
    expect(practiceMessage(flow.root)).toBe(playbackFailureMessage('en', 'audio-unavailable'));
    expect(practiceMessage(flow.root)).not.toBe(playbackFailureMessage('en', 'unknown'));
    expect(flow.audibleSources()).toHaveLength(0);
  });
});

describe('a warm-up supersedes a pending song load (Playback lifecycle 11)', () => {
  it('never lets song A become the decoded source after warm-up W was opened during its decode', async () => {
    const flow = createPracticeFlow([songTemplate('a'), warmupTemplate('w')]);

    const openA = Promise.resolve(flow.practice.handlers.onOpenTemplate('a'));
    await settle();
    await expect(Promise.resolve(flow.practice.handlers.onOpenTemplate('w'))).resolves.toMatchObject({ id: 'w' });
    FakeAudioContext.decode('a').resolve(decodedBuffer(120));

    await expect(openA).resolves.toBeNull();
    await settle();
    expect(flow.audio.durationSec).toBeNull();
  });
});

describe('only the latest view intent of the student changes the view (Playback lifecycle 4 and 11)', () => {
  type StaleOrder = 'before A decodes' | 'after Practice A opened';
  const STALE_ORDERS: readonly StaleOrder[] = ['before A decodes', 'after Practice A opened'];

  function expectPracticeOnA(flow: ReturnType<typeof createPracticeFlow>): void {
    expect(currentView(flow.root)).toBe('practice');
    expect(practiceTitle(flow.root)).toBe('Template a');
    expect(flow.practice.currentTemplate()).toMatchObject({ id: 'a', type: 'song' });
    expect(flow.audio.durationSec).toBe(120);
    expect(viewMessage(flow.root)).toBe('');
  }

  function viewIntentState(flow: ReturnType<typeof createPracticeFlow>) {
    return {
      view: currentView(flow.root),
      template: flow.practice.currentTemplate(),
      microphoneRequests: flow.startPitchMonitor.mock.calls.length
    };
  }

  /**
   * Finishes the older action before or after A decodes, then checks that
   * Practice A is current. Finishing it before A decodes changes nothing.
   */
  async function finishStaleActionAndOpenA(flow: ReturnType<typeof createPracticeFlow>, finishStale: () => void, order: StaleOrder): Promise<void> {
    if (order === 'before A decodes') {
      const beforeStaleFinish = viewIntentState(flow);
      finishStale();
      await settle();
      expect(viewIntentState(flow)).toEqual(beforeStaleFinish);
    }
    FakeAudioContext.decode('a').resolve(decodedBuffer(120));
    await settle(10);
    if (order === 'after Practice A opened') {
      expectPracticeOnA(flow);
      finishStale();
      await settle(10);
    }
    expectPracticeOnA(flow);
  }

  it.each(STALE_ORDERS)('opens Practice A when the rename of template B finishes %s, after the student went Back and opened A', async (order) => {
    const save = createDeferred<PracticeTemplate>();
    const flow = createPracticeFlow([songTemplate('a'), songTemplate('b')], { appOptions: { onRenameTemplate: () => save.promise } });
    typeSongName(flow.root, 'b', 'Saved b');
    songNameField(flow.root).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await settle();
    window.dispatchEvent(new CustomEvent('vocaldrill:back'));
    await settle();
    expect(currentView(flow.root)).toBe('home');
    clickTemplateAction(flow.root, 'open-template', 'a');
    await settle();

    await finishStaleActionAndOpenA(flow, () => save.resolve({ ...songTemplate('b'), name: 'Saved b' }), order);
  });

  it.each(STALE_ORDERS)('opens Practice A when deleting the recovered recording finishes %s, after the student went Back and opened A', async (order) => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:recovered'), revokeObjectURL: vi.fn() });
    const deletion = createDeferred<void>();
    const flow = createPracticeFlow([songTemplate('a')], {
      appOptions: { onRecoverRecording: async () => finalRecording('r1'), onDeleteRecording: () => deletion.promise }
    });
    flow.app.setRecoverableRecordings([recoverableRecording('r1')]);
    clickAction(flow.root, 'recover-recording');
    await settle();
    expect(currentView(flow.root)).toBe('result-audio');

    clickAction(flow.root, 'request-delete-recording');
    clickAction(flow.root, 'confirm-delete-recording');
    await settle();
    clickAction(flow.root, 'open-library');
    await settle();
    expect(currentView(flow.root)).toBe('home');
    clickTemplateAction(flow.root, 'open-template', 'a');
    await settle();

    await finishStaleActionAndOpenA(flow, () => deletion.resolve(undefined), order);
  });

  it('keeps Practice A playing without a result page when a recovery clicked before opening A finishes', async () => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:recovered'), revokeObjectURL: vi.fn() });
    const recovery = createDeferred<LocalRecording>();
    const flow = createPracticeFlow([songTemplate('a')], { appOptions: { onRecoverRecording: () => recovery.promise } });
    flow.app.setRecoverableRecordings([recoverableRecording('r1')]);
    clickAction(flow.root, 'recover-recording');
    await settle();
    clickTemplateAction(flow.root, 'open-template', 'a');
    await settle();
    FakeAudioContext.decode('a').resolve(decodedBuffer(120));
    await settle(10);
    expectPracticeOnA(flow);
    transport(flow.root).click();
    await settle(10);
    expect(flow.session.playbackState).toBe('playing');
    const microphoneRequests = flow.startPitchMonitor.mock.calls.length;
    const playingMessage = practiceMessage(flow.root);

    recovery.resolve(recoverableRecording('r1'));
    await settle(10);

    expect(currentView(flow.root)).toBe('practice');
    expect(practiceTitle(flow.root)).toBe('Template a');
    expect(flow.root.querySelector('[data-microphone-gate]')).toBeNull();
    expect(flow.startPitchMonitor).toHaveBeenCalledTimes(microphoneRequests);
    expect(flow.session.playbackState).toBe('playing');
    expect(transport(flow.root).dataset.playbackState).toBe('playing');
    expect(practiceMessage(flow.root)).toBe(playingMessage);
    expect(flow.startedSources()).toHaveLength(1);
    expect(flow.audibleSources()).toHaveLength(1);
  });

  it.each(STALE_ORDERS)('opens Practice A, not the warm-up, when a warm-up open finishes %s, after the student went Home and opened A', async (order) => {
    const stored = createDeferred<PracticeTemplate | null>();
    const flow = createPracticeFlow([songTemplate('a'), warmupTemplate('w')], { getTemplate: (templateId) => (templateId === 'w' ? stored.promise : undefined) });
    clickAction(flow.root, 'open-my-songs');
    flow.root.querySelector<HTMLButtonElement>('[data-warmup-row="w"] [data-action="open-template"]')?.click();
    await settle();
    expect(currentView(flow.root)).toBe('my-songs');

    clickAction(flow.root, 'open-home');
    await settle();
    clickTemplateAction(flow.root, 'open-template', 'a');
    await settle();

    await finishStaleActionAndOpenA(flow, () => stored.resolve(warmupTemplate('w')), order);
  });

  it('stays Home with the earlier open of A superseded when the clicked recovery finds no recording', async () => {
    const flow = createPracticeFlow([songTemplate('a')], { appOptions: { onRecoverRecording: async () => null } });
    flow.app.setRecoverableRecordings([recoverableRecording('r1')]);
    clickTemplateAction(flow.root, 'open-template', 'a');
    await settle();
    clickAction(flow.root, 'recover-recording');
    await settle();
    FakeAudioContext.decode('a').resolve(decodedBuffer(120));
    await settle(10);

    expect(currentView(flow.root)).toBe('home');
    expect(flow.practice.currentTemplate()).toBeNull();
    expect(flow.startPitchMonitor).not.toHaveBeenCalled();
    expect(viewMessage(flow.root)).toBe('');
  });
});

describe('End practice leaves nothing running that was tapped while it stopped (Playback lifecycle 4)', () => {
  it('returns Home silent and idle when Play is tapped while the microphone is still stopping', async () => {
    const microphoneStop = createDeferred<void>();
    const flow = createPracticeFlow([songTemplate('a')], { stopPitchMonitor: () => microphoneStop.promise });
    clickTemplateAction(flow.root, 'open-template', 'a');
    await settle();
    FakeAudioContext.decode('a').resolve(decodedBuffer(120));
    await settle(10);
    expect(currentView(flow.root)).toBe('practice');

    clickAction(flow.root, 'open-library');
    await settle();
    transport(flow.root).click();
    await settle(10);
    expect(flow.audibleSources()).toHaveLength(0);
    microphoneStop.resolve(undefined);
    await settle(10);

    expect(currentView(flow.root)).toBe('home');
    expect(flow.session.playbackState).toBe('idle');
    expect(flow.startedSources()).toHaveLength(0);
    expect(flow.audibleSources()).toHaveLength(0);
  });
});

describe('a runtime view change is the latest view intent (Playback lifecycle 4)', () => {
  async function mySongsWithPendingRename() {
    const save = createDeferred<PracticeTemplate>();
    const flow = createPracticeFlow([songTemplate('b')], { appOptions: { onRenameTemplate: () => save.promise } });
    typeSongName(flow.root, 'b', 'Saved b');
    songNameField(flow.root).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await settle();
    return { save, flow };
  }

  it.each(['saved', 'failed'] as const)('stays on the Home the runtime opened, without a message, when the earlier rename of B is %s', async (outcome) => {
    const { save, flow } = await mySongsWithPendingRename();
    flow.app.navigate('home');
    await settle();

    if (outcome === 'saved') {
      save.resolve({ ...songTemplate('b'), name: 'Saved b' });
    } else {
      save.reject(new Error('the disk is full'));
    }
    await settle(10);

    expect(currentView(flow.root)).toBe('home');
    expect(viewMessage(flow.root)).toBe('');
  });

  it('stays on the result the runtime showed when the earlier rename of B finishes', async () => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:final'), revokeObjectURL: vi.fn() });
    const { save, flow } = await mySongsWithPendingRename();
    flow.app.showRecording(finalRecording('r2'));
    await settle();

    save.resolve({ ...songTemplate('b'), name: 'Saved b' });
    await settle(10);

    expect(currentView(flow.root)).toBe('result-audio');
  });
});

describe('every view change supersedes pending work begun before it (Playback lifecycle 4 and 11)', () => {
  type LeaveHome = readonly [string, (flow: ReturnType<typeof createPracticeFlow>) => void, string];
  const LEAVE_HOME_TO_PAGE: readonly LeaveHome[] = [
    ['Settings', (flow) => clickAction(flow.root, 'open-settings'), 'settings'],
    ['My songs', (flow) => clickAction(flow.root, 'open-my-songs'), 'my-songs']
  ];
  // Free sing opens Practice and its microphone, so it is checked with the pending open on its own above.
  const LEAVE_HOME_BY_CLICK: readonly LeaveHome[] = [
    ...LEAVE_HOME_TO_PAGE,
    ['free sing', (flow) => clickAction(flow.root, 'start-free-sing'), 'practice']
  ];
  const LEAVE_HOME: readonly LeaveHome[] = [
    ...LEAVE_HOME_TO_PAGE,
    ['the whole-song open of template B', (flow) => openWholeSong(flow.root, 'b'), 'my-songs'],
    ['the My songs the runtime opened', (flow) => flow.app.navigate('my-songs'), 'my-songs'],
    ['the result the runtime showed', (flow) => flow.app.showRecording(finalRecording('r2')), 'result-audio']
  ];

  it.each(LEAVE_HOME_BY_CLICK)('never shows the result of a recovery clicked before opening %s', async (_name, leaveHome, expectedView) => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:recovered'), revokeObjectURL: vi.fn() });
    const recovery = createDeferred<LocalRecording>();
    const flow = createPracticeFlow([songTemplate('a')], { appOptions: { onRecoverRecording: () => recovery.promise } });
    flow.app.setRecoverableRecordings([recoverableRecording('r1')]);
    clickAction(flow.root, 'recover-recording');
    await settle();
    leaveHome(flow);
    await settle();
    expect(currentView(flow.root)).toBe(expectedView);

    recovery.resolve(recoverableRecording('r1'));
    await settle(10);

    expect(currentView(flow.root)).toBe(expectedView);
    expect(viewMessage(flow.root)).toBe('');
  });

  it.each(LEAVE_HOME)('never makes template A current when its open was pending before %s', async (_name, leaveHome, expectedView) => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:final'), revokeObjectURL: vi.fn() });
    const flow = createPracticeFlow([songTemplate('a'), songTemplate('b')]);
    clickTemplateAction(flow.root, 'open-template', 'a');
    await settle();
    leaveHome(flow);
    await settle();

    FakeAudioContext.decode('a').resolve(decodedBuffer(120));
    await settle(10);

    expect(currentView(flow.root)).toBe(expectedView);
    expect(flow.practice.currentTemplate()).toBeNull();
    expect(flow.startPitchMonitor).not.toHaveBeenCalled();
  });

  it('stays Home when a warm-up open finishes after the student went there', async () => {
    const stored = createDeferred<PracticeTemplate | null>();
    const flow = createPracticeFlow([songTemplate('a'), warmupTemplate('w')], { getTemplate: (templateId) => (templateId === 'w' ? stored.promise : undefined) });
    clickAction(flow.root, 'open-my-songs');
    flow.root.querySelector<HTMLButtonElement>('[data-warmup-row="w"] [data-action="open-template"]')?.click();
    await settle();
    clickAction(flow.root, 'open-home');
    await settle();
    expect(currentView(flow.root)).toBe('home');

    stored.resolve(warmupTemplate('w'));
    await settle(10);

    expect(currentView(flow.root)).toBe('home');
    expect(viewMessage(flow.root)).toBe('');
    expect(flow.practice.currentTemplate()).toBeNull();
    expect(flow.startPitchMonitor).not.toHaveBeenCalled();
  });

  it('takes no Back and no tab while a picked song file decodes, then opens the new song', async () => {
    const flow = createPracticeFlow([songTemplate('a')]);
    pickSongFile(flow.root, 'x');
    await settle();
    window.dispatchEvent(new CustomEvent('vocaldrill:back'));
    clickAction(flow.root, 'open-my-songs');
    clickTemplateAction(flow.root, 'open-template', 'a');
    await settle();
    expect(currentView(flow.root)).toBe('home');

    FakeAudioContext.decode('x').resolve(decodedBuffer(60));
    await settle(10);

    expect(currentView(flow.root)).toBe('practice');
    expect(practiceTitle(flow.root)).toBe('x');
    expect(flow.practice.currentTemplate()).toMatchObject({ id: 'new-1', name: 'x' });
    expect(flow.audio.durationSec).toBe(60);
  });
});

describe('a song add opens only its own song (Playback lifecycle 4 and 11, redesign §4 R1-4)', () => {
  /** Picks the song file x on Home; its add holds after saving, while the template list reloads. */
  async function heldAddOfX() {
    let heldList: Deferred<PracticeTemplate[]> | null = createDeferred<PracticeTemplate[]>();
    const list = heldList;
    const flow = createPracticeFlow([songTemplate('a')], {
      listTemplates: () => heldList?.promise ?? Promise.resolve([songTemplate('a')])
    });
    pickSongFile(flow.root, 'x');
    FakeAudioContext.decode('x').resolve(decodedBuffer(60));
    await settle(10);
    heldList = null;
    expect(currentView(flow.root)).toBe('home');
    return { flow, list };
  }

  it('takes no second song file while the first is added, and opens the first', async () => {
    const { flow, list } = await heldAddOfX();
    pickSongFile(flow.root, 'y');
    await settle(10);
    expect(currentView(flow.root)).toBe('home');

    list.resolve([songTemplate('a')]);
    await settle(10);

    expect(currentView(flow.root)).toBe('practice');
    expect(practiceTitle(flow.root)).toBe('x');
    expect(flow.practice.currentTemplate()).toMatchObject({ id: 'new-1' });
    expect(FakeAudioContext.decodes.has('y')).toBe(false);
    expect(viewMessage(flow.root)).toBe('');
  });

  it('opens the added song and says the list is stale when the list cannot be read after the save', async () => {
    const { flow, list } = await heldAddOfX();

    list.reject(new Error('the template list could not be read'));
    await settle(10);

    expect(currentView(flow.root)).toBe('practice');
    expect(practiceTitle(flow.root)).toBe('x');
    expect(flow.practice.currentTemplate()).toMatchObject({ id: 'new-1' });
    expect(flow.root.querySelector('[data-practice-failure]')?.textContent).toBe(uiFeedbackMessage('en', 'song-add-list-stale'));
  });
});
