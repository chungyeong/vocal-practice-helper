// @vitest-environment jsdom

import { renderApp as renderProductionApp } from '../../src/ui/app';
import { playbackFailureMessage } from '../../src/i18n/catalog';
import type { PracticeTemplate } from '../../src/storage/local-store';

type PlaybackState = 'idle' | 'playing' | 'paused';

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

function createTemplate(overrides: Partial<PracticeTemplate> = {}): PracticeTemplate {
  return {
    id: 'template-a',
    name: 'Template A',
    type: 'song',
    source: { name: 'a.mp3', mimeType: 'audio/mpeg', durationSec: 180, sizeBytes: 10, decodeStatus: 'ready', blobKey: 'template-a:source' },
    segment: null,
    semitoneShift: 0,
    loopCount: 3,
    restSeconds: 2,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  };
}

function renderApp(root: HTMLElement, options: Parameters<typeof renderProductionApp>[1] = {}) {
  return renderProductionApp(root, {
    locale: 'en',
    languagePreference: 'en',
    onStartPitchMonitor: () => undefined,
    ...options
  });
}

function transport(root: HTMLElement): HTMLButtonElement | null {
  return root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]');
}

function message(root: HTMLElement): string {
  return root.querySelector('.practice-message')?.textContent ?? '';
}

function settle(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function createToggleQueue() {
  const results: Array<Deferred<PlaybackState>> = [];
  const onTogglePlayback = vi.fn(() => {
    const result = createDeferred<PlaybackState>();
    results.push(result);
    return result.promise;
  });
  return { results, onTogglePlayback };
}

describe('practice transport follows the last command (Playback lifecycle 10)', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.append(root);
  });

  afterEach(() => {
    root.remove();
  });

  it('applies a single settled toggle result', async () => {
    const { results, onTogglePlayback } = createToggleQueue();
    const app = renderApp(root, { onTogglePlayback });
    app.navigate('practice');

    transport(root)?.click();
    results[0]?.resolve('playing');
    await settle();

    expect(transport(root)?.textContent).toBe('Pause');
  });

  it('ignores an earlier Play result that settles after a later Pause result', async () => {
    const { results, onTogglePlayback } = createToggleQueue();
    const app = renderApp(root, { onTogglePlayback });
    app.navigate('practice');

    transport(root)?.click();
    transport(root)?.click();
    results[1]?.resolve('paused');
    await settle();
    results[0]?.resolve('playing');
    await settle();

    expect(transport(root)?.textContent).toBe('Resume');
    expect(transport(root)?.dataset.playbackState).toBe('paused');
  });

  it('ignores an earlier Play result that settles first while a later Pause is still pending', async () => {
    const { results, onTogglePlayback } = createToggleQueue();
    const app = renderApp(root, { onTogglePlayback });
    app.navigate('practice');

    transport(root)?.click();
    transport(root)?.click();
    results[0]?.resolve('playing');
    await settle();
    expect(transport(root)?.textContent).not.toBe('Pause');

    results[1]?.resolve('paused');
    await settle();
    expect(transport(root)?.textContent).toBe('Resume');
  });

  it('never flips the transport back after a playback-failed event arrived for the click', async () => {
    const { results, onTogglePlayback } = createToggleQueue();
    const app = renderApp(root, { onTogglePlayback });
    app.navigate('practice');

    transport(root)?.click();
    app.setPlaybackState('idle');
    app.setPlaybackFailure('audio-unavailable');
    results[0]?.resolve('playing');
    await settle();

    expect(transport(root)?.textContent).toBe('Play');
    expect(message(root)).toBe(playbackFailureMessage('en', 'audio-unavailable'));
  });

  it('never flips the transport back after a playback-interrupted event arrived for the click', async () => {
    const { results, onTogglePlayback } = createToggleQueue();
    const app = renderApp(root, { onTogglePlayback });
    app.navigate('practice');

    transport(root)?.click();
    app.setPlaybackState('paused');
    results[0]?.resolve('playing');
    await settle();

    expect(transport(root)?.textContent).toBe('Resume');
  });

  it('keeps the actionable failure message when the toggle rejects after a playback-failed event', async () => {
    const { results, onTogglePlayback } = createToggleQueue();
    const app = renderApp(root, { onTogglePlayback });
    app.navigate('practice');

    transport(root)?.click();
    app.setPlaybackState('idle');
    app.setPlaybackFailure('render-failed');
    results[0]?.reject(new Error('vendor secret 42'));
    await settle();

    expect(message(root)).toBe(playbackFailureMessage('en', 'render-failed'));
  });

  it('shows the generic failure for a toggle that rejects without any playback event', async () => {
    const { results, onTogglePlayback } = createToggleQueue();
    const app = renderApp(root, { onTogglePlayback });
    app.navigate('practice');

    transport(root)?.click();
    results[0]?.reject(new Error('vendor secret 42'));
    await settle();

    expect(message(root)).toBe(playbackFailureMessage('en', 'unknown'));
  });

  it('ignores a toggle result that settles after the student left Practice', async () => {
    const { results, onTogglePlayback } = createToggleQueue();
    const app = renderApp(root, { onTogglePlayback });
    app.navigate('practice');

    transport(root)?.click();
    app.navigate('home');
    results[0]?.resolve('playing');
    await settle();
    app.navigate('practice');

    expect(transport(root)?.textContent).toBe('Play');
  });
});

describe('opening and starting templates keeps only the latest one (Playback lifecycle 11)', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.append(root);
  });

  afterEach(() => {
    root.remove();
  });

  it('stays on template B when the earlier open of template A resolves null afterwards', async () => {
    const templateA = createTemplate();
    const templateB = createTemplate({ id: 'template-b', name: 'Template B' });
    const openA = createDeferred<PracticeTemplate | null>();
    const app = renderApp(root, {
      onOpenTemplate: (templateId) => (templateId === templateA.id ? openA.promise : Promise.resolve(templateB))
    });
    app.setTemplates([templateA, templateB]);

    root.querySelector<HTMLButtonElement>('[data-template-id="template-a"]')?.click();
    root.querySelector<HTMLButtonElement>('[data-template-id="template-b"]')?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-practice-title]')?.textContent).toBe('Template B'));
    openA.resolve(null);
    await settle();

    expect(root.querySelector('[data-practice-title]')?.textContent).toBe('Template B');
  });

  it('does not navigate to Practice when a superseded song add resolves null', async () => {
    const onAddSongFile = vi.fn(async () => null);
    renderApp(root, { onAddSongFile });
    const input = root.querySelector<HTMLInputElement>('[data-song-file-input]');
    expect(input).not.toBeNull();
    if (!input) {
      return;
    }
    Object.defineProperty(input, 'files', { value: [new File(['audio'], 'a.mp3', { type: 'audio/mpeg' })] });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() => expect(onAddSongFile).toHaveBeenCalledOnce());
    await settle();

    expect(root.querySelector('.practice-page')).toBeNull();
    expect(root.querySelector<HTMLElement>('[data-view]')?.dataset.view).toBe('home');
    expect(root.querySelector('[data-action="pick-song-file"]')?.getAttribute('aria-busy')).toBeNull();
    expect(root.querySelector('.home-message')?.textContent ?? '').toBe('');
  });

  it('does not navigate to Practice when a superseded built-in warm-up start resolves null', async () => {
    const onStartBuiltinWarmup = vi.fn(async () => null);
    renderApp(root, { onStartBuiltinWarmup });

    root.querySelector<HTMLButtonElement>('[data-action="start-builtin-warmup"]')?.click();
    await vi.waitFor(() => expect(onStartBuiltinWarmup).toHaveBeenCalledOnce());
    await settle();

    expect(root.querySelector('.practice-page')).toBeNull();
    expect(root.querySelector('.home-message')?.textContent ?? '').toBe('');
  });

  it('stays on My songs without an error when opening a song at a section resolves superseded', async () => {
    vi.stubGlobal('scrollTo', vi.fn());
    const onOpenTemplateWithRange = vi.fn(async () => null);
    const app = renderApp(root, { onOpenTemplateWithRange });
    app.setTemplates([createTemplate()]);

    root.querySelector<HTMLButtonElement>('[data-action="open-my-songs"]')?.click();
    root.querySelector<HTMLButtonElement>('[data-song-row="template-a"] [data-action="toggle-song-row"]')?.click();
    root.querySelector<HTMLButtonElement>('[data-action="open-whole-song"][data-template-id="template-a"]')?.click();
    await vi.waitFor(() => expect(onOpenTemplateWithRange).toHaveBeenCalledWith('template-a', null));
    await settle();

    expect(root.querySelector<HTMLElement>('[data-view]')?.dataset.view).toBe('my-songs');
    expect(root.querySelector('.my-songs-message')?.textContent ?? '').toBe('');
    vi.unstubAllGlobals();
  });
});
