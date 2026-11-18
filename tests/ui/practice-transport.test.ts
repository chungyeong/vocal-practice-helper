// @vitest-environment jsdom

import { renderApp as renderProductionApp, type RenderAppOptions } from '../../src/ui/app';
import { appSourceCopy, localizeAppCopy, playbackFailureMessage, practiceRuntimeMessage, practiceScreenCopy } from '../../src/i18n/catalog';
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

  it('does not navigate to Practice when a superseded warm-up open resolves null', async () => {
    const onOpenTemplate = vi.fn(async () => null);
    const app = renderApp(root, { onOpenTemplate });
    app.setTemplates([createTemplate({ id: 'warmup-1', type: 'warmup', name: 'Scale' })]);

    root.querySelector<HTMLButtonElement>('[data-action="open-my-songs"]')?.click();
    root.querySelector<HTMLButtonElement>('[data-warmup-row="warmup-1"] [data-action="open-template"]')?.click();
    await vi.waitFor(() => expect(onOpenTemplate).toHaveBeenCalledOnce());
    await settle();

    expect(root.querySelector('.practice-page')).toBeNull();
    expect(root.querySelector('.my-songs-message')?.textContent ?? '').toBe('');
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

// Redesign 2026-11 §6 "R3-1 구현 기준": the record button of a song take waits for the next repeat ("녹음 대기"), shows the
// take recording, and is not a recording until the take really records.
describe('the record button of a take (R3-1)', () => {
  let root: HTMLDivElement;
  let apps: Array<ReturnType<typeof renderApp>> = [];

  beforeEach(() => {
    root = document.createElement('div');
    document.body.append(root);
    vi.stubGlobal('scrollTo', vi.fn());
  });

  afterEach(() => {
    apps.forEach((app) => app.destroy());
    apps = [];
    root.remove();
    vi.unstubAllGlobals();
  });

  function mount(options: Parameters<typeof renderProductionApp>[1] = {}) {
    const app = renderApp(root, options);
    apps.push(app);
    return app;
  }

  const record = () => {
    const button = root.querySelector<HTMLButtonElement>('[data-action="toggle-recording"]');
    if (!button) {
      throw new Error('no record button');
    }
    return button;
  };
  const view = () => root.querySelector<HTMLElement>('[data-view]')?.dataset.view;
  const preflight = () => root.querySelector('[data-action="confirm-start-recording"]');
  const copyEn = practiceScreenCopy('en');
  const takeArmedEn = practiceRuntimeMessage('en', 'take-armed');

  async function openPractice(options: Parameters<typeof renderProductionApp>[1] = {}) {
    const app = mount(options);
    app.navigate('practice');
    await settle();
    return app;
  }

  describe('the states', () => {
    it('shows waiting on the button and the next-repeat line on the status line, and is not recording', async () => {
      const app = await openPractice();

      app.setRecordingState('armed');

      expect(record().dataset.recordingState).toBe('armed');
      expect(record().dataset.recordingActive).toBe('false');
      expect(record().textContent).toBe(copyEn.recordArmedLabel);
      expect(record().getAttribute('aria-label')).toBe(localizeAppCopy('en', appSourceCopy.cancelTakeArmAction));
      expect(record().disabled).toBe(false);
      expect(message(root)).toBe(takeArmedEn);
    });

    it('shows the take recording as a recording the student can cancel', async () => {
      const app = await openPractice();
      app.setRecordingState('armed');

      app.setRecordingState('take-recording');

      expect(record().dataset.recordingState).toBe('take-recording');
      expect(record().dataset.recordingActive).toBe('true');
      expect(record().textContent).toBe(copyEn.recordingLabel);
      expect(record().getAttribute('aria-label')).toBe(localizeAppCopy('en', appSourceCopy.discardTakeAction));
      expect(message(root)).not.toBe(takeArmedEn);
    });

    it('keeps the old recording state: a whole-song or free recording is saved by the button', async () => {
      const app = await openPractice();

      app.setRecordingActive(true);

      expect(record().dataset.recordingState).toBe('recording');
      expect(record().dataset.recordingActive).toBe('true');
      expect(record().getAttribute('aria-label')).toBe('Save recording');
      app.setRecordingActive(false);
      expect(record().dataset.recordingState).toBe('idle');
      expect(record().getAttribute('aria-label')).toBe('Start recording');
      expect(record().textContent).toBe(copyEn.recordLabel);
    });

    it('leaves a waiting take waiting when the end of a recording is reported, and ends a running one', async () => {
      const app = await openPractice();
      app.setRecordingState('armed');

      app.setRecordingActive(false);
      expect(record().dataset.recordingState).toBe('armed');
      expect(message(root)).toBe(takeArmedEn);

      app.setRecordingState('take-recording');
      app.setRecordingActive(false);
      expect(record().dataset.recordingState).toBe('idle');
    });

    it('takes the waiting line off when the arming ends, and leaves other messages alone', async () => {
      const app = await openPractice();
      app.setRecordingState('armed');

      app.setRecordingState('idle');
      expect(message(root)).toBe('');

      app.setRecordingState('armed');
      app.setPracticeMessage('Saved nothing.');
      app.setRecordingState('idle');
      expect(message(root)).toBe('Saved nothing.');
    });

    it('keeps the waiting button and line through a redraw, and says them in the language that is set', async () => {
      const app = await openPractice();
      app.setRecordingState('armed');

      app.setPlaybackState('playing');
      expect(record().dataset.recordingState).toBe('armed');
      expect(message(root)).toBe(takeArmedEn);

      app.setLanguagePreference('ja');
      expect(record().dataset.recordingState).toBe('armed');
      expect(record().textContent).toBe(practiceScreenCopy('ja').recordArmedLabel);
      expect(message(root)).toBe(practiceRuntimeMessage('ja', 'take-armed'));
    });
  });

  describe('the status line while waiting', () => {
    it('is not replaced by a progress notice, and a failure does replace it', async () => {
      const app = await openPractice();
      app.setRecordingState('armed');

      app.setPracticeMessage(practiceRuntimeMessage('en', 'playing', { pass: 2 }), true);
      app.setPracticeMessage(practiceRuntimeMessage('en', 'rest', { nextPass: 3 }), true);
      expect(message(root)).toBe(takeArmedEn);

      app.setPracticeMessage('Playback failed.');
      expect(message(root)).toBe('Playback failed.');
      expect(record().dataset.recordingState).toBe('armed');
    });

    it('shows the pass that is playing once the take starts recording, after the notice was held back', async () => {
      const app = await openPractice();
      app.setPlaybackState('playing');
      app.setRecordingState('armed');
      app.setPracticeMessage(practiceRuntimeMessage('en', 'playing', { pass: 2 }), true);
      expect(message(root)).toBe(takeArmedEn);

      app.setRecordingState('take-recording');

      expect(message(root)).toBe(practiceRuntimeMessage('en', 'playing', { pass: 2 }));
    });

    it('does not bring back a notice held while playback stopped when the arming is cancelled', async () => {
      const app = await openPractice();
      app.setRecordingState('armed');
      app.setPracticeMessage(practiceRuntimeMessage('en', 'playing', { pass: 2 }), true);

      app.setRecordingState('idle');

      expect(message(root)).toBe('');
    });
  });

  describe('pressing the button', () => {
    it('asks first from idle and only then arms, and a press while waiting cancels with no question', async () => {
      const onToggleRecording = vi.fn<NonNullable<RenderAppOptions['onToggleRecording']>>()
        .mockResolvedValueOnce('armed')
        .mockResolvedValueOnce('idle');
      await openPractice({ onToggleRecording });

      record().click();
      expect(preflight()).not.toBeNull();
      expect(onToggleRecording).not.toHaveBeenCalled();
      (preflight() as HTMLElement).click();
      await settle();
      expect(onToggleRecording).toHaveBeenCalledExactlyOnceWith('audio', { wholeSong: false });
      expect(record().dataset.recordingState).toBe('armed');

      record().click();
      expect(preflight()).toBeNull();
      await settle();
      expect(onToggleRecording).toHaveBeenCalledTimes(2);
      expect(record().dataset.recordingState).toBe('idle');
    });

    it('cancels a take being recorded without a question', async () => {
      const onToggleRecording = vi.fn(async () => 'idle' as const);
      const app = await openPractice({ onToggleRecording });
      app.setRecordingState('take-recording');

      record().click();

      expect(preflight()).toBeNull();
      await settle();
      expect(onToggleRecording).toHaveBeenCalledOnce();
      expect(record().dataset.recordingState).toBe('idle');
    });

    it('tells the handler the whole-song switch as it is, and takes true as a recording and false as idle', async () => {
      const onToggleRecording = vi.fn<NonNullable<RenderAppOptions['onToggleRecording']>>()
        .mockResolvedValueOnce(true)
        .mockResolvedValueOnce(false);
      await openPractice({ onToggleRecording, wholeSongRecording: true });

      record().click();
      (preflight() as HTMLElement).click();
      await settle();
      expect(onToggleRecording).toHaveBeenLastCalledWith('audio', { wholeSong: true });
      expect(record().dataset.recordingState).toBe('recording');

      record().click();
      await settle();
      expect(record().dataset.recordingState).toBe('idle');
    });

    it('refuses a press while the recording starts or ends, and takes presses again afterwards', async () => {
      const onToggleRecording = vi.fn(async () => 'idle' as const);
      const app = await openPractice({ onToggleRecording });
      app.setRecordingState('take-recording');
      app.setRecordingBusy(true);

      expect(record().disabled).toBe(true);
      record().click();
      record().dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await settle();
      expect(onToggleRecording).not.toHaveBeenCalled();

      app.setRecordingBusy(false);
      expect(record().disabled).toBe(false);
      record().click();
      await settle();
      expect(onToggleRecording).toHaveBeenCalledOnce();
    });

    it('keeps the button refused while the recording starts or ends when the screen is drawn again', async () => {
      const onToggleRecording = vi.fn(async () => 'idle' as const);
      const app = await openPractice({ onToggleRecording });
      app.setRecordingState('take-recording');
      app.setRecordingBusy(true);

      app.setLanguagePreference('ko');

      expect(record().disabled).toBe(true);
      record().dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await settle();
      expect(onToggleRecording).not.toHaveBeenCalled();
    });

    it('stays pressable while waiting even when the microphone is not ready, so the wait can be cancelled', async () => {
      const app = mount({ onStartPitchMonitor: () => new Promise<void>(() => undefined) });
      app.navigate('practice');
      await settle();
      expect(record().disabled).toBe(true);

      app.setRecordingState('armed');

      expect(record().disabled).toBe(false);
      app.setRecordingState('idle');
      expect(record().disabled).toBe(true);
    });
  });

  // §6 R3-1 세부 규칙: waiting is not recording, so the rules of a recording apply only while it really records.
  describe('waiting is not recording', () => {
    it('keeps the screen on only while the take records', async () => {
      const onPracticeActivityChange = vi.fn();
      const app = await openPractice({ onPracticeActivityChange });
      onPracticeActivityChange.mockClear();

      app.setRecordingState('armed');
      expect(onPracticeActivityChange).not.toHaveBeenCalled();
      app.setRecordingState('take-recording');
      expect(onPracticeActivityChange).toHaveBeenLastCalledWith(true);
      app.setRecordingState('idle');
      expect(onPracticeActivityChange).toHaveBeenLastCalledWith(false);
    });

    it('handles a waiting share at once and holds it back while a take records', async () => {
      const onLeavePractice = vi.fn(async () => true);
      const app = await openPractice({ platform: 'android', adConsent: 'accepted', practiceVisited: true, onLeavePractice });
      app.setRecordingState('take-recording');

      app.receiveSharedText('https://youtu.be/dQw4w9WgXcQ');
      await settle();
      expect(onLeavePractice).not.toHaveBeenCalled();
      expect(view()).toBe('practice');

      app.setRecordingState('armed');
      await settle();
      expect(onLeavePractice).toHaveBeenCalledOnce();
    });
  });
});
