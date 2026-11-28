// @vitest-environment jsdom

import { createStartPracticeHandler } from '../../src/app-runtime';
import { LocalAudioEngine, SOURCE_DECODE_TIMEOUT_MS } from '../../src/audio/engine';
import { uiFeedbackMessage } from '../../src/i18n/catalog';
import { createTemplateLoader } from '../../src/practice/template-loader';
import type { PracticeTemplate } from '../../src/storage/local-store';
import { renderApp, type RenderAppOptions } from '../../src/ui/app';

// Redesign §4 R1-4 곡 바로 열기: a song whose decode does not finish within 60 seconds is not opened. The app, the
// loader and the audio engine are the real ones; only the browser decoder never answers.

const SOURCE_OPEN_FAILED = uiFeedbackMessage('ko', 'source-open-failed');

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

function createWiring(templates: readonly PracticeTemplate[] = []) {
  const decodes: Array<(buffer: unknown) => void> = [];
  const context = {
    currentTime: 0,
    state: 'running',
    destination: {},
    audioWorklet: {},
    addEventListener: () => undefined,
    decodeAudioData: vi.fn(() => new Promise((resolve) => {
      decodes.push(resolve);
    }))
  };
  const audio = new LocalAudioEngine();
  (audio as unknown as { context: unknown }).context = context;
  const saveTemplate = vi.fn(async () => undefined);
  const store = {
    getTemplate: async (id: string) => templates.find((template) => template.id === id) ?? null,
    getSourceBlob: async () => new Blob(['saved']),
    ensureTemplate: async (template: PracticeTemplate) => template,
    ensureYouTubeTemplate: async (template: PracticeTemplate) => ({ template, created: true })
  };
  const startPractice = createStartPracticeHandler({ audio, store: { saveTemplate } as never });
  const activateSong = vi.fn();
  const loader = createTemplateLoader({
    store,
    audio,
    startPractice,
    activateSong,
    activateWarmup: vi.fn(),
    activateYouTubeSong: vi.fn(),
    locale: () => 'ko'
  });
  const options: RenderAppOptions = {
    locale: 'ko',
    languagePreference: 'ko',
    onStartPitchMonitor: () => undefined,
    onAddSongFile: (file) => loader.startPractice({ source: file }),
    onOpenTemplate: (templateId) => loader.openTemplate(templateId)
  };
  return { audio, context, decodes, saveTemplate, activateSong, options };
}

function mount(options: RenderAppOptions) {
  const root = document.createElement('div');
  document.body.append(root);
  const app = renderApp(root, options);
  return { root, app };
}

function element<T extends HTMLElement>(root: HTMLElement, selector: string): T {
  const found = root.querySelector<T>(selector);
  if (!found) {
    throw new Error(`nothing matches ${selector}`);
  }
  return found;
}

function pickSongFile(root: HTMLElement): void {
  const input = element<HTMLInputElement>(root, '[data-song-file-input]');
  Object.defineProperty(input, 'files', { value: [new File(['local'], 'song.mp3', { type: 'audio/mpeg' })], configurable: true });
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

const currentView = (root: HTMLElement) => root.querySelector<HTMLElement>('[data-view]')?.dataset.view;

beforeEach(() => {
  document.body.innerHTML = '';
  vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:local'), revokeObjectURL: vi.fn() });
  vi.stubGlobal('scrollTo', vi.fn());
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('a song that does not decode within 60 seconds is not opened', () => {
  it('ends the busy state of an add from Home with the source-open-failed message, saves nothing, and takes presses again', async () => {
    const wiring = createWiring();
    const { root } = mount(wiring.options);
    const fileTile = () => element<HTMLButtonElement>(root, '[data-action="pick-song-file"]');

    pickSongFile(root);
    await vi.advanceTimersByTimeAsync(SOURCE_DECODE_TIMEOUT_MS - 1);
    expect(fileTile().disabled).toBe(true);
    expect(fileTile().getAttribute('aria-busy')).toBe('true');

    await vi.advanceTimersByTimeAsync(1);

    expect(currentView(root)).toBe('home');
    expect(element(root, '.home-message').textContent).toBe(SOURCE_OPEN_FAILED);
    expect(fileTile().disabled).toBe(false);
    expect(fileTile().getAttribute('aria-busy')).not.toBe('true');
    expect(element<HTMLButtonElement>(root, '[data-action="open-my-songs"]').disabled).toBe(false);
    expect(wiring.saveTemplate).not.toHaveBeenCalled();
    expect(wiring.activateSong).not.toHaveBeenCalled();
    // The same file can be picked again.
    pickSongFile(root);
    await vi.advanceTimersByTimeAsync(0);
    expect(wiring.context.decodeAudioData).toHaveBeenCalledTimes(2);
  });

  it('says it in the add-song sheet of My songs and lets the sheet be used again', async () => {
    const wiring = createWiring();
    const { root } = mount(wiring.options);
    element(root, '[data-action="open-my-songs"]').click();
    element(root, '[data-action="open-add-song-sheet"]').click();

    pickSongFile(root);
    await vi.advanceTimersByTimeAsync(SOURCE_DECODE_TIMEOUT_MS);

    expect(currentView(root)).toBe('my-songs');
    expect(element(root, '[data-add-song-message]').textContent).toBe(SOURCE_OPEN_FAILED);
    expect(wiring.saveTemplate).not.toHaveBeenCalled();
    expect(element<HTMLButtonElement>(root, '[data-action="pick-song-file"]').disabled).toBe(false);
  });

  it('never makes a decode that ends late the source of the engine', async () => {
    const wiring = createWiring();
    const { root } = mount(wiring.options);

    pickSongFile(root);
    await vi.advanceTimersByTimeAsync(SOURCE_DECODE_TIMEOUT_MS);
    wiring.decodes[0]?.({ duration: 30, numberOfChannels: 1, length: 1, sampleRate: 1, getChannelData: () => new Float32Array(1) });
    await vi.advanceTimersByTimeAsync(0);

    expect(wiring.audio.durationSec).toBeNull();
    expect(wiring.saveTemplate).not.toHaveBeenCalled();
    expect(currentView(root)).toBe('home');
  });

  it('says it on Home when opening a saved song does not decode, and opens no Practice', async () => {
    const wiring = createWiring([songTemplate('a')]);
    const { root, app } = mount(wiring.options);
    app.setTemplates([songTemplate('a')]);

    element(root, '[data-action="open-template"][data-template-id="a"]').click();
    await vi.advanceTimersByTimeAsync(SOURCE_DECODE_TIMEOUT_MS);

    expect(currentView(root)).toBe('home');
    expect(element(root, '.home-message').textContent).toBe(SOURCE_OPEN_FAILED);
    expect(wiring.activateSong).not.toHaveBeenCalled();
  });
});
