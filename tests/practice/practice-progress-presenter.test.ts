// @vitest-environment jsdom

import type { PitchShiftCapability } from '../../src/audio/pitch-shift';
import type { WarmupAudioEngine } from '../../src/audio/warmup-engine';
import { createPracticeProgressPresenter } from '../../src/practice/practice-progress-presenter';
import { createPracticeWiring } from '../../src/practice/practice-wiring';
import { practiceRuntimeMessage, type AppLocale } from '../../src/i18n/catalog';
import { renderApp, type LocalPracticeApp } from '../../src/ui/app';
import type { PracticeTemplate } from '../../src/storage/local-store';

// The store calls of YouTube songs, which these tests never make.
const noYouTubeSong = async (): Promise<never> => {
  throw new Error('This test has no YouTube song');
};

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

// A song opens from Home's recent songs, a warm-up made earlier from My songs (redesign §4 R1-4).
function openFromLibrary(root: HTMLElement, template: PracticeTemplate): void {
  if (template.type === 'warmup') {
    root.querySelector<HTMLButtonElement>('[data-action="open-my-songs"]')?.click();
  }
  root.querySelector<HTMLButtonElement>(`[data-action="open-template"][data-template-id="${template.id}"]`)?.click();
}

async function openPractice(root: HTMLElement, template: PracticeTemplate, locale: () => AppLocale = () => 'en') {
  const app = renderApp(root, {
    locale: 'en',
    languagePreference: 'en',
    onStartPitchMonitor: () => undefined,
    onOpenTemplate: async () => template
  });
  app.setTemplates([template]);
  openFromLibrary(root, template);
  await vi.waitFor(() => expect(root.querySelector('.practice-message')).not.toBeNull());
  const presenter = createPracticeProgressPresenter({
    view: app,
    locale,
    activeSemitoneShift: () => 0,
    activeTempoRate: () => 1,
    templateLoopCount: () => template.loopCount
  });
  return { app, presenter };
}

// Redesign 2026-11 §5-1 R1-1 lane: the upcoming reference blocks use the key and tempo the pass plays at.
describe('the reference transform a song pass plays at', () => {
  it('hands the applied key and the applied tempo to the view at each pass start', () => {
    const setReferenceSemitoneShift = vi.fn();
    let shift = -2;
    let rate = 0.75;
    const presenter = createPracticeProgressPresenter({
      view: {
        setPlaybackState: vi.fn(),
        setPracticeMessage: vi.fn(),
        setPracticePass: vi.fn(),
        setReferenceSemitoneShift,
        setRestCountdown: vi.fn(),
        setWarmupTargetNote: vi.fn(),
        setWarmupRunActive: vi.fn()
      },
      locale: () => 'en',
      activeSemitoneShift: () => shift,
      activeTempoRate: () => rate,
      templateLoopCount: () => 3
    });

    presenter.handleSessionEvent({ type: 'play', pass: 1 });
    shift = 1;
    rate = 1;
    presenter.handleSessionEvent({ type: 'play', pass: 2 });

    expect(setReferenceSemitoneShift.mock.calls).toEqual([[-2, 0.75], [1, 1]]);
  });
});

/**
 * Opens a warm-up with the real practice wiring in front of the presenter, as
 * main.ts does: the wiring receives the warm-up engine's callbacks, owns the
 * target note and forwards the progress events. Returns the engine callbacks and
 * the target writes the presenter itself made.
 */
async function openWarmupThroughWiring(root: HTMLElement) {
  const template = createTemplate({
    type: 'warmup',
    name: 'Scale',
    loopCount: 3,
    warmup: { kind: 'scale', root: 'C3', bpm: 80, passes: 3, startNote: 'C3', highestNote: 'C4', stepDegrees: 2, direction: 'up' }
  });
  let app: LocalPracticeApp | null = null;
  const view = () => {
    if (!app) {
      throw new Error('the app is not rendered yet');
    }
    return app;
  };
  const presenterTargetWrites = vi.fn<(note: string | null) => void>();
  const presenter = createPracticeProgressPresenter({
    view: {
      setPlaybackState: (state) => view().setPlaybackState(state),
      setPracticeMessage: (text) => view().setPracticeMessage(text),
      setPracticePass: (pass, total) => view().setPracticePass(pass, total),
      setReferenceSemitoneShift: (shift) => view().setReferenceSemitoneShift(shift),
      setRestCountdown: (countdown) => view().setRestCountdown(countdown),
      setWarmupTargetNote: presenterTargetWrites,
      setWarmupRunActive: (active) => view().setWarmupRunActive(active)
    },
    locale: () => 'en',
    activeSemitoneShift: () => 0,
    activeTempoRate: () => 1,
    templateLoopCount: () => template.loopCount
  });
  const warmup = { play: vi.fn<WarmupAudioEngine['play']>(async () => undefined), stop: vi.fn(), stopForBackground: vi.fn() };
  const wiring = createPracticeWiring({
    store: {
      getTemplate: async () => template,
      getSourceBlob: async () => null,
      listTemplates: async () => [template],
      deleteTemplate: async () => undefined,
      updateTemplateSegment: async () => template,
      updateTemplateSections: async () => template,
      updateTemplatePlayback: async () => template,
      setLastPracticeTemplateId: async () => undefined,
      updateTemplateLastPracticedAt: async () => template,
      updateTemplateReferencePitches: async () => template,
      replaceTemplateReferenceInSection: async (): Promise<never> => {
        throw new Error('This test writes no guide reference');
      },
      removeTemplateReferenceOrigin: async (): Promise<never> => {
        throw new Error('This test writes no guide reference');
      },
      ensureTemplate: async () => template,
      ensureYouTubeTemplate: noYouTubeSong,
      updateYouTubeSource: noYouTubeSong
    },
    audio: {
      load: vi.fn(async () => 0),
      unload: vi.fn(),
      preflightPitchShift: vi.fn(async (): Promise<PitchShiftCapability> => ({ enabled: true, reason: null, standardPlaybackEnabled: true })),
      // The warm-up this test opens starts no analysis.
      analyzeReferencePitches: vi.fn(async () => [])
    },
    session: {
      playbackState: 'idle',
      setTemplate: vi.fn(),
      start: vi.fn(async () => undefined),
      pause: vi.fn(async () => undefined),
      resume: vi.fn(async () => undefined),
      pauseForBackground: vi.fn(async () => undefined),
      stop: vi.fn(),
      changeSemitone: vi.fn(),
      changeTempo: vi.fn(),
      updateSegment: vi.fn()
    },
    warmup,
    pitchMonitor: { stop: vi.fn(async () => undefined) },
    startPractice: vi.fn(async () => template),
    stopRecordingIfActive: vi.fn(async () => false),
    runtimeLocale: { current: () => 'en' },
    fetchYouTubeTitle: async () => null,
    view,
    progress: () => presenter
  });
  app = renderApp(root, { locale: 'en', languagePreference: 'en', onStartPitchMonitor: () => undefined, ...wiring.handlers });
  app.setTemplates([template]);
  openFromLibrary(root, template);
  await vi.waitFor(() => expect(root.querySelector('[data-target-note]')).not.toBeNull());
  root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.click();
  await vi.waitFor(() => expect(warmup.play).toHaveBeenCalledOnce());
  const [, onTargetNote, onProgress] = warmup.play.mock.calls[0];
  if (!onTargetNote || !onProgress) {
    throw new Error('the warm-up was played without target and progress callbacks');
  }
  return { onTargetNote, onProgress, presenterTargetWrites };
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
    // A tab switch shows the new tab from its top; jsdom has no scrolling.
    vi.stubGlobal('scrollTo', vi.fn());
  });

  afterEach(() => {
    root.remove();
    vi.unstubAllGlobals();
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
    expect(root.querySelector('.practice-stage')?.textContent).toBe('Rep 1/3');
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

  // The target note has one owner, the practice wiring (redesign §9.5): the
  // presenter never writes it, and the wiring clears it as the run ends.
  it('stops a warm-up display on interruption: Play transport, waiting target, first pass and the interrupted message', async () => {
    const { onTargetNote, onProgress, presenterTargetWrites } = await openWarmupThroughWiring(root);
    expect(transport(root)?.textContent).toBe('Play reference');
    onProgress({ type: 'pass-start', pass: 2, totalPasses: 3 });
    onTargetNote('D3');
    expect(root.querySelector('[data-target-note]')?.textContent).toBe('D3');
    expect(root.querySelector('.practice-stage')?.textContent).toBe('Rep 2/3');

    onProgress({ type: 'interrupted' });

    expect(message(root)).toBe(INTERRUPTED);
    expect(root.querySelector('[data-target-note]')?.textContent).toBe('Waiting');
    expect(root.querySelector('[data-target-lane]')).toBeNull();
    expect(root.querySelector('.practice-stage')?.textContent).toBe('Rep 1/3');
    expect(transport(root)?.textContent).toBe('Play reference');
    expect(transport(root)?.disabled).toBe(false);
    expect(presenterTargetWrites).not.toHaveBeenCalled();
  });

  it('returns a completed warm-up to the first pass without an interruption message', async () => {
    const { onTargetNote, onProgress, presenterTargetWrites } = await openWarmupThroughWiring(root);
    onProgress({ type: 'pass-start', pass: 3, totalPasses: 3 });
    onTargetNote('E3');

    onProgress({ type: 'complete', pass: 3, totalPasses: 3 });

    expect(root.querySelector('[data-target-note]')?.textContent).toBe('Waiting');
    expect(root.querySelector('.practice-stage')?.textContent).toBe('Rep 1/3');
    expect(message(root)).not.toBe(INTERRUPTED);
    expect(presenterTargetWrites).not.toHaveBeenCalled();
  });

  it('never writes the target note itself for any warm-up event', async () => {
    const { app, presenter } = await openPractice(root, createTemplate({ type: 'warmup', name: 'Scale', loopCount: 3 }));
    app.setWarmupTargetNote('D3');

    for (const event of [{ type: 'pass-start', pass: 2, totalPasses: 3 }, { type: 'complete', pass: 3, totalPasses: 3 }, { type: 'interrupted' }, { type: 'backgrounded' }] as const) {
      presenter.handleWarmupEvent(event);
      expect(root.querySelector('[data-target-note]')?.textContent, event.type).toBe('D3');
    }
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
    expect(root.querySelector('.practice-stage')?.textContent).toBe('Rep 2/3');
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
    const { onTargetNote, onProgress, presenterTargetWrites } = await openWarmupThroughWiring(root);
    onProgress({ type: 'pass-start', pass: 2, totalPasses: 3 });
    onTargetNote('D3');

    onProgress({ type: 'backgrounded' });

    expect(message(root)).toBe(BACKGROUNDED);
    expect(root.querySelector('[data-target-note]')?.textContent).toBe('Waiting');
    expect(root.querySelector('.practice-stage')?.textContent).toBe('Rep 1/3');
    expect(transport(root)?.textContent).toBe('Play reference');
    expect(transport(root)?.disabled).toBe(false);
    expect(presenterTargetWrites).not.toHaveBeenCalled();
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

// Redesign §4 R1-6 남은 결함: a repeat change while the song is not playing shows its count at once, and the run
// counts with it from then on; completion and a playback failure return to the first pass of the saved count.
describe('the repeat count of a song run changed while it is not playing (redesign §4 R1-6)', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.append(root);
    vi.stubGlobal('scrollTo', vi.fn());
  });

  afterEach(() => {
    root.remove();
    vi.unstubAllGlobals();
  });

  /** Opens a song whose repeat count S4a changes; the presenter reads the count the app saved, as main.ts does. */
  async function openSongWithRepeatChanges() {
    let template = createTemplate({ loopCount: 3, restSeconds: 2 });
    const app = renderApp(root, {
      locale: 'en',
      languagePreference: 'en',
      onStartPitchMonitor: () => undefined,
      onOpenTemplate: async () => template,
      onPracticeRepeatSettingsChange: (settings) => {
        template = { ...template, ...settings };
        return template;
      }
    });
    app.setTemplates([template]);
    openFromLibrary(root, template);
    await vi.waitFor(() => expect(root.querySelector('.practice-message')).not.toBeNull());
    const presenter = createPracticeProgressPresenter({
      view: app,
      locale: () => 'en',
      activeSemitoneShift: () => 0,
      activeTempoRate: () => 1,
      templateLoopCount: () => template.loopCount
    });
    // Steps the repeat count with the - and + buttons, waiting for the save of each press.
    const pickLoopCount = async (loopCount: number) => {
      const output = () => root.querySelector('[data-practice-loop-count]')?.textContent;
      for (let presses = 0; presses < 20 && output() !== `${loopCount} repetitions`; presses += 1) {
        const action = Number(/^\d+/.exec(output() ?? '')?.[0]) < loopCount ? 'loop-count-up' : 'loop-count-down';
        const step = root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`);
        if (!step) {
          throw new Error('Practice shows no repeat control');
        }
        step.click();
        await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)?.disabled).toBe(false));
      }
      expect(output()).toBe(`${loopCount} repetitions`);
    };
    return { app, presenter, pickLoopCount };
  }

  const stage = () => root.querySelector('.practice-stage')?.textContent;

  it('counts a run paused at its second pass with the count changed then, through the rest after the resume', async () => {
    const { app, presenter, pickLoopCount } = await openSongWithRepeatChanges();
    presenter.beginSongRun(3);
    presenter.handleSessionEvent({ type: 'play', pass: 2 });
    app.setPlaybackState('playing');
    presenter.handleSessionEvent({ type: 'paused' });
    app.setPlaybackState('paused');

    await pickLoopCount(5);
    expect(stage()).toBe('Rep 2/5');

    app.setPlaybackState('playing');
    presenter.handleSessionEvent({ type: 'playback-started', pass: 2 });
    expect(stage()).toBe('Rep 2/5');
    presenter.handleSessionEvent({ type: 'rest', nextPass: 3, durationMs: 2_000 });
    expect(stage()).toBe('Rep 2/5');
    expect(root.querySelector('[data-rest-label]')?.textContent).toBe('Rep 3/5 · starts in 2');
  });

  it.each([
    ['completed', { type: 'complete' } as const],
    ['failed', { type: 'playback-failed', reason: 'audio-unavailable' } as const]
  ])('shows a count changed after the run %s at once from the first pass (already met)', async (_case, ending) => {
    const { app, presenter, pickLoopCount } = await openSongWithRepeatChanges();
    presenter.beginSongRun(3);
    presenter.handleSessionEvent({ type: 'play', pass: 3 });
    app.setPlaybackState('playing');
    presenter.handleSessionEvent(ending);

    await pickLoopCount(5);

    expect(stage()).toBe('Rep 1/5');
  });
});
