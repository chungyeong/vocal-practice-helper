// @vitest-environment jsdom

import { createPracticeProgressPresenter } from '../../src/practice/practice-progress-presenter';
import { practiceRuntimeMessage, type AppLocale } from '../../src/i18n/catalog';
import { renderApp } from '../../src/ui/app';
import type { PracticeTemplate } from '../../src/storage/local-store';

function createTemplate(overrides: Partial<PracticeTemplate> = {}): PracticeTemplate {
  return {
    id: 'template-1',
    name: 'Chorus',
    type: 'song',
    source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 180, sizeBytes: 10, decodeStatus: 'ready', blobKey: 'template-1:source' },
    segment: null,
    semitoneShift: 0,
    loopCount: 3,
    restSeconds: 2,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  };
}

async function openPractice(root: HTMLElement, template: PracticeTemplate, locale: () => AppLocale = () => 'en') {
  const app = renderApp(root, {
    locale: 'en',
    languagePreference: 'en',
    onStartPitchMonitor: () => undefined,
    onOpenTemplate: async () => template
  });
  app.setTemplates([template]);
  root.querySelector<HTMLButtonElement>(`[data-template-id="${template.id}"]`)?.click();
  await vi.waitFor(() => expect(root.querySelector('.practice-message')).not.toBeNull());
  const presenter = createPracticeProgressPresenter({
    view: app,
    locale,
    activeSemitoneShift: () => 0,
    templateLoopCount: () => template.loopCount
  });
  return { app, presenter };
}

function transport(root: HTMLElement): HTMLButtonElement | null {
  return root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]');
}

function message(root: HTMLElement): string {
  return root.querySelector('.practice-message')?.textContent ?? '';
}

const INTERRUPTED = practiceRuntimeMessage('en', 'interrupted');
const BACKGROUNDED = practiceRuntimeMessage('en', 'backgrounded');

describe('practice progress presenter', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.append(root);
  });

  afterEach(() => {
    root.remove();
  });

  it('shows the interrupted message and Resume after a system interruption while playing', async () => {
    const { app, presenter } = await openPractice(root, createTemplate());
    presenter.beginSongRun(3);
    presenter.handleSessionEvent({ type: 'play', pass: 1 });
    app.setPlaybackState('playing');
    expect(transport(root)?.textContent).toBe('Pause');

    presenter.handleSessionEvent({ type: 'playback-interrupted' });

    expect(message(root)).toBe(INTERRUPTED);
    expect(transport(root)?.textContent).toBe('Resume');
    expect(transport(root)?.dataset.playbackState).toBe('paused');
  });

  it('clears the interrupted message when Resume restarts the pass audio', async () => {
    const { presenter } = await openPractice(root, createTemplate());
    presenter.beginSongRun(3);
    presenter.handleSessionEvent({ type: 'play', pass: 2 });
    presenter.handleSessionEvent({ type: 'playback-interrupted' });

    presenter.handleSessionEvent({ type: 'playback-started', pass: 2 });

    expect(message(root)).toBe(practiceRuntimeMessage('en', 'playing', { pass: 2 }));
  });

  it('keeps the rest countdown and clears the interrupted message when Resume continues a rest', async () => {
    const { presenter } = await openPractice(root, createTemplate());
    presenter.beginSongRun(3);
    presenter.handleSessionEvent({ type: 'rest', nextPass: 2, durationMs: 2_000 });
    presenter.handleSessionEvent({ type: 'rest-progress', nextPass: 2, remainingMs: 1_500, totalMs: 2_000 });
    presenter.handleSessionEvent({ type: 'playback-interrupted' });
    expect(message(root)).toBe(INTERRUPTED);
    expect(root.querySelector<HTMLElement>('[data-rest-countdown]')?.hidden).toBe(false);

    presenter.handleSessionEvent({ type: 'rest-resumed', nextPass: 2 });

    expect(message(root)).toBe(practiceRuntimeMessage('en', 'rest', { nextPass: 2 }));
    expect(root.querySelector<HTMLElement>('[data-rest-countdown]')?.hidden).toBe(false);
  });

  it('shows the student pause message, not the interruption message, for a student pause', async () => {
    const { app, presenter } = await openPractice(root, createTemplate());
    presenter.handleSessionEvent({ type: 'play', pass: 1 });
    app.setPlaybackState('paused');

    presenter.handleSessionEvent({ type: 'paused' });

    expect(message(root)).toBe(practiceRuntimeMessage('en', 'paused'));
    expect(message(root)).not.toBe(INTERRUPTED);
  });

  it('keeps the paused message when a cancelled start never reports playback-started', async () => {
    const { presenter } = await openPractice(root, createTemplate());
    presenter.handleSessionEvent({ type: 'play', pass: 1 });
    presenter.handleSessionEvent({ type: 'paused' });

    expect(message(root)).toBe(practiceRuntimeMessage('en', 'paused'));
  });

  it('returns the transport to Play and the first pass after a playback failure', async () => {
    const { app, presenter } = await openPractice(root, createTemplate());
    presenter.beginSongRun(3);
    presenter.handleSessionEvent({ type: 'play', pass: 2 });
    app.setPlaybackState('playing');

    presenter.handleSessionEvent({ type: 'playback-failed', reason: 'audio-unavailable' });

    expect(transport(root)?.textContent).toBe('Play');
    expect(root.querySelector('.practice-stage')?.textContent).toBe('Practice 1 of 3');
  });

  it('returns the transport to Play when the final repeat completes', async () => {
    const { app, presenter } = await openPractice(root, createTemplate());
    presenter.beginSongRun(3);
    presenter.handleSessionEvent({ type: 'play', pass: 3 });
    app.setPlaybackState('playing');

    presenter.handleSessionEvent({ type: 'complete' });

    expect(transport(root)?.textContent).toBe('Play');
    expect(message(root)).toBe(practiceRuntimeMessage('en', 'complete'));
  });

  it('stops a warm-up display on interruption: Play transport, waiting target, first pass and the interrupted message', async () => {
    const { app, presenter } = await openPractice(root, createTemplate({ type: 'warmup', name: 'Scale', loopCount: 3 }));
    const warmupButton = transport(root);
    expect(warmupButton?.textContent).toBe('Play reference');
    presenter.handleWarmupEvent({ type: 'pass-start', pass: 2, totalPasses: 3 });
    app.setWarmupTargetNote('D3');
    expect(root.querySelector('.practice-stage')?.textContent).toBe('Practice 2 of 3');

    presenter.handleWarmupEvent({ type: 'interrupted' });

    expect(message(root)).toBe(INTERRUPTED);
    expect(root.querySelector('[data-target-note]')?.textContent).toBe('Waiting');
    expect(root.querySelector('.practice-stage')?.textContent).toBe('Practice 1 of 3');
    expect(transport(root)?.textContent).toBe('Play reference');
    expect(transport(root)?.disabled).toBe(false);
  });

  it('returns a completed warm-up to the first pass without an interruption message', async () => {
    const { app, presenter } = await openPractice(root, createTemplate({ type: 'warmup', name: 'Scale', loopCount: 3 }));
    presenter.handleWarmupEvent({ type: 'pass-start', pass: 3, totalPasses: 3 });
    app.setWarmupTargetNote('E3');

    presenter.handleWarmupEvent({ type: 'complete', pass: 3, totalPasses: 3 });

    expect(root.querySelector('[data-target-note]')?.textContent).toBe('Waiting');
    expect(root.querySelector('.practice-stage')?.textContent).toBe('Practice 1 of 3');
    expect(message(root)).not.toBe(INTERRUPTED);
  });

  it('shows the background message and Resume after a background pause while playing (Playback lifecycle 13)', async () => {
    const { app, presenter } = await openPractice(root, createTemplate());
    presenter.beginSongRun(3);
    presenter.handleSessionEvent({ type: 'play', pass: 2 });
    app.setPlaybackState('playing');

    presenter.handleSessionEvent({ type: 'playback-backgrounded' });

    expect(message(root)).toBe(BACKGROUNDED);
    expect(transport(root)?.textContent).toBe('Resume');
    expect(transport(root)?.dataset.playbackState).toBe('paused');
    expect(root.querySelector('.practice-stage')?.textContent).toBe('Practice 2 of 3');
  });

  it('keeps the frozen rest countdown with the background message after a background pause during rest', async () => {
    const { app, presenter } = await openPractice(root, createTemplate());
    presenter.beginSongRun(3);
    presenter.handleSessionEvent({ type: 'rest', nextPass: 2, durationMs: 2_000 });
    presenter.handleSessionEvent({ type: 'rest-progress', nextPass: 2, remainingMs: 1_500, totalMs: 2_000 });
    app.setPlaybackState('playing');

    presenter.handleSessionEvent({ type: 'playback-backgrounded' });

    expect(message(root)).toBe(BACKGROUNDED);
    expect(transport(root)?.dataset.playbackState).toBe('paused');
    expect(root.querySelector<HTMLElement>('[data-rest-countdown]')?.hidden).toBe(false);
  });

  it('stops a warm-up display in the background: Play transport, waiting target, first pass and the background message', async () => {
    const { app, presenter } = await openPractice(root, createTemplate({ type: 'warmup', name: 'Scale', loopCount: 3 }));
    presenter.handleWarmupEvent({ type: 'pass-start', pass: 2, totalPasses: 3 });
    app.setWarmupTargetNote('D3');

    presenter.handleWarmupEvent({ type: 'backgrounded' });

    expect(message(root)).toBe(BACKGROUNDED);
    expect(root.querySelector('[data-target-note]')?.textContent).toBe('Waiting');
    expect(root.querySelector('.practice-stage')?.textContent).toBe('Practice 1 of 3');
    expect(transport(root)?.textContent).toBe('Play reference');
    expect(transport(root)?.disabled).toBe(false);
  });

  it('writes the background message in the locale current when the document is hidden', async () => {
    let locale: AppLocale = 'en';
    const { presenter } = await openPractice(root, createTemplate(), () => locale);
    presenter.handleSessionEvent({ type: 'play', pass: 1 });
    locale = 'ja';

    presenter.handleSessionEvent({ type: 'playback-backgrounded' });
    expect(message(root)).toBe(practiceRuntimeMessage('ja', 'backgrounded'));

    locale = 'es';
    presenter.handleWarmupEvent({ type: 'backgrounded' });
    expect(message(root)).toBe(practiceRuntimeMessage('es', 'backgrounded'));
  });
});
