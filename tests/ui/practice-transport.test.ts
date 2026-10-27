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
    await vi.waitFor(() => expect(root.querySelector<HTMLInputElement>('[name="practice-title"]')?.value).toBe('Template B'));
    openA.resolve(null);
    await settle();

    expect(root.querySelector<HTMLInputElement>('[name="practice-title"]')?.value).toBe('Template B');
  });

  it('does not navigate to Practice when a superseded start resolves null', async () => {
    const onStartPractice = vi.fn(async () => null);
    renderApp(root, {
      onInspectSource: () => ({ durationSec: 180, waveformPeaks: [0.1, 0.2] }),
      onStartPractice
    });
    root.querySelector<HTMLButtonElement>('[data-action="new-template"]')?.click();
    const input = root.querySelector<HTMLInputElement>('input[type="file"]');
    expect(input).not.toBeNull();
    if (!input) {
      return;
    }
    Object.defineProperty(input, 'files', { value: [new File(['audio'], 'a.mp3', { type: 'audio/mpeg' })] });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() => expect(root.querySelector('[data-action="start-practice"]')).not.toBeNull());

    root.querySelector<HTMLButtonElement>('[data-action="start-practice"]')?.click();
    await vi.waitFor(() => expect(onStartPractice).toHaveBeenCalledOnce());
    await settle();

    expect(root.querySelector('.practice-page')).toBeNull();
    expect(root.querySelector('[data-action="start-practice"]')).not.toBeNull();
  });

  it('does not navigate to Practice when a superseded warm-up start resolves null', async () => {
    const onStartWarmup = vi.fn(async () => null);
    renderApp(root, { onStartWarmup });
    root.querySelector<HTMLButtonElement>('[data-action="new-warmup"]')?.click();

    root.querySelector<HTMLButtonElement>('[data-action="start-warmup"]')?.click();
    await vi.waitFor(() => expect(onStartWarmup).toHaveBeenCalledOnce());
    await settle();

    expect(root.querySelector('.practice-page')).toBeNull();
  });
  it('stays on the library without an error when the edit resolves superseded', async () => {
    const onEditTemplate = vi.fn(async () => 'superseded' as const);
    const onLoadTemplateSource = vi.fn(async () => null);
    const app = renderApp(root, { onEditTemplate, onLoadTemplateSource });
    app.setTemplates([createTemplate()]);

    root.querySelector<HTMLButtonElement>('[data-action="edit-template"][data-template-id="template-a"]')?.click();
    await vi.waitFor(() => expect(onEditTemplate).toHaveBeenCalledWith('template-a'));
    await settle();

    expect(root.querySelector<HTMLElement>('[data-view]')?.dataset.view).toBe('home');
    expect(root.querySelector('.home-message')?.textContent ?? '').toBe('');
    expect(onLoadTemplateSource).not.toHaveBeenCalled();
  });

  it('stays on the library when the edited source load resolves superseded', async () => {
    const onEditTemplate = vi.fn(async () => createTemplate());
    const onLoadTemplateSource = vi.fn(async () => 'superseded' as const);
    const app = renderApp(root, { onEditTemplate, onLoadTemplateSource });
    app.setTemplates([createTemplate()]);

    root.querySelector<HTMLButtonElement>('[data-action="edit-template"][data-template-id="template-a"]')?.click();
    await vi.waitFor(() => expect(onLoadTemplateSource).toHaveBeenCalledWith('template-a'));
    await settle();

    expect(root.querySelector<HTMLElement>('[data-view]')?.dataset.view).toBe('home');
    expect(root.querySelector('input[name="template-name"]')).toBeNull();
  });

  it('opens the editor without a source when the edited template has no saved source', async () => {
    const onEditTemplate = vi.fn(async () => createTemplate());
    const onLoadTemplateSource = vi.fn(async () => null);
    const app = renderApp(root, { onEditTemplate, onLoadTemplateSource });
    app.setTemplates([createTemplate()]);

    root.querySelector<HTMLButtonElement>('[data-action="edit-template"][data-template-id="template-a"]')?.click();
    await vi.waitFor(() => expect(root.querySelector<HTMLElement>('[data-view]')?.dataset.view).toBe('editor'));

    expect(root.querySelector<HTMLInputElement>('input[name="template-name"]')?.value).toBe('Template A');
    expect(root.querySelector('[data-source-preview]')).toBeNull();
  });
});
