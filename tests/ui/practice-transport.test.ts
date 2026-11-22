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

// Redesign 2026-11 §6 "R3-1 개정: 녹음 모드" (owner feedback 14 and 13): a song's record button is the switch of the
// record mode ("녹음 켬"), shows the take that records ("녹음 중"), and the mode is not a recording until a take records.
describe('the record button of a song (R3-1 record mode)', () => {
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
  const recordingLine = () => root.querySelector('.practice-message')?.hasAttribute('data-recording-line');
  const copyEn = practiceScreenCopy('en');
  const line = (key: 'take-recording' | 'record-on-idle' | 'take-armed', locale: 'en' | 'ja' = 'en') => practiceRuntimeMessage(locale, key);

  /** Opens a song's Practice: its record button is the switch of the record mode. */
  async function openSong(options: Parameters<typeof renderProductionApp>[1] = {}) {
    const app = mount(options);
    app.navigate('practice');
    await settle();
    return app;
  }

  /** Opens free singing from Home: its record button starts and saves a recording. */
  async function openFreeSing(options: Parameters<typeof renderProductionApp>[1] = {}) {
    const app = mount(options);
    root.querySelector<HTMLButtonElement>('[data-action="start-free-sing"]')?.click();
    await vi.waitFor(() => expect(view()).toBe('practice'));
    await settle();
    return app;
  }

  describe('the states', () => {
    it('is an unpressed switch named "turn recording on" while the mode is off', async () => {
      await openSong();

      expect(record().dataset.recordingState).toBe('idle');
      expect(record().getAttribute('aria-pressed')).toBe('false');
      expect(record().getAttribute('aria-label')).toBe(localizeAppCopy('en', appSourceCopy.turnRecordingOnAction));
      expect(record().textContent).toBe(copyEn.recordLabel);
    });

    it('shows the mode on as a pressed switch that is not recording, with "play records from A" while stopped', async () => {
      const app = await openSong();

      app.setRecordingState('on');

      expect(record().dataset.recordingState).toBe('on');
      expect(record().dataset.recordingActive).toBe('false');
      expect(record().getAttribute('aria-pressed')).toBe('true');
      expect(record().textContent).toBe(copyEn.recordOnLabel);
      expect(record().getAttribute('aria-label')).toBe(localizeAppCopy('en', appSourceCopy.turnRecordingOffAction));
      expect(record().disabled).toBe(false);
      expect(message(root)).toBe(line('record-on-idle'));
      expect(recordingLine()).toBe(false);
    });

    it('says the next repeat is recorded while the practice plays without a take, and play-from-A again once it stops', async () => {
      const app = await openSong();
      app.setRecordingState('on');

      app.setPlaybackState('playing');
      expect(message(root)).toBe(line('take-armed'));
      app.setPlaybackState('paused');
      expect(message(root)).toBe(line('record-on-idle'));
    });

    it('shows a take that records as "recording" on the button and on the status line, with the record dot', async () => {
      const app = await openSong();
      app.setPlaybackState('playing');
      app.setRecordingState('on');

      app.setRecordingState('take-recording');

      expect(record().dataset.recordingState).toBe('take-recording');
      expect(record().dataset.recordingActive).toBe('true');
      expect(record().getAttribute('aria-pressed')).toBe('true');
      expect(record().textContent).toBe(copyEn.recordingLabel);
      expect(record().getAttribute('aria-label')).toBe(localizeAppCopy('en', appSourceCopy.turnRecordingOffAction));
      expect(message(root)).toBe(line('take-recording'));
      expect(recordingLine()).toBe(true);
    });

    it('takes the record dot off when another message replaces the recording line', async () => {
      const app = await openSong();
      app.setRecordingState('take-recording');

      app.setPracticeMessage('Playback failed.');

      expect(message(root)).toBe('Playback failed.');
      expect(recordingLine()).toBe(false);
    });

    it('keeps free singing a start and save button, which is no switch', async () => {
      const app = await openFreeSing();

      expect(record().hasAttribute('aria-pressed')).toBe(false);
      expect(record().getAttribute('aria-label')).toBe('Start recording');
      app.setRecordingActive(true);
      expect(record().dataset.recordingState).toBe('recording');
      expect(record().getAttribute('aria-label')).toBe('Save recording');
      expect(record().hasAttribute('aria-pressed')).toBe(false);
      app.setRecordingActive(false);
      expect(record().dataset.recordingState).toBe('idle');
      expect(record().textContent).toBe(copyEn.recordLabel);
    });

    // Every end of a take goes through the take recorder, which tells the state that follows it itself.
    it('leaves the mode and a take as they are when the end of a recording is reported', async () => {
      const app = await openSong();
      app.setRecordingState('on');

      app.setRecordingActive(false);
      expect(record().dataset.recordingState).toBe('on');
      expect(message(root)).toBe(line('record-on-idle'));

      app.setRecordingState('take-recording');
      app.setRecordingActive(false);
      expect(record().dataset.recordingState).toBe('take-recording');
      app.setRecordingState('on');
      expect(record().dataset.recordingState).toBe('on');
    });

    it('takes the record line off when the mode ends, and leaves other messages alone', async () => {
      const app = await openSong();
      app.setRecordingState('on');

      app.setRecordingState('idle');
      expect(message(root)).toBe('');

      app.setRecordingState('on');
      app.setPracticeMessage('Saved nothing.');
      app.setRecordingState('idle');
      expect(message(root)).toBe('Saved nothing.');
    });

    it('keeps the switch and its line through a redraw, in the language that is set', async () => {
      const app = await openSong();
      app.setRecordingState('on');

      app.setLanguagePreference('ja');

      expect(record().dataset.recordingState).toBe('on');
      expect(record().getAttribute('aria-pressed')).toBe('true');
      expect(record().textContent).toBe(practiceScreenCopy('ja').recordOnLabel);
      expect(message(root)).toBe(line('record-on-idle', 'ja'));
    });
  });

  describe('the status line while the mode is on', () => {
    it('is not replaced by a progress notice, and a failure does replace it until the record state changes', async () => {
      const app = await openSong();
      app.setPlaybackState('playing');
      app.setRecordingState('on');

      app.setPracticeMessage(practiceRuntimeMessage('en', 'playing', { pass: 2 }), true);
      app.setPracticeMessage(practiceRuntimeMessage('en', 'rest', { nextPass: 3 }), true);
      expect(message(root)).toBe(line('take-armed'));

      app.setPracticeMessage('Playback failed.');
      expect(message(root)).toBe('Playback failed.');
      app.setPlaybackState('paused');
      expect(message(root)).toBe('Playback failed.');

      app.setRecordingState('take-recording');
      expect(message(root)).toBe(line('take-recording'));
    });

    // "R3-1 개정: 녹음 모드": another message comes before the record line, also when a saved take turns the line back.
    it('keeps the end of the repeats on the line when the last take is saved, and a new take replaces it', async () => {
      const app = await openSong();
      const ended = practiceRuntimeMessage('en', 'complete');
      app.setPlaybackState('playing');
      app.setRecordingState('take-recording');

      app.setPlaybackState('idle');
      app.setPracticeMessage(ended);
      // As main.ts does: the saved recording reports its end before the take recorder reports the mode.
      app.setRecordingActive(false);
      expect(record().dataset.recordingState).toBe('take-recording');
      app.setRecordingState('on');

      expect(message(root)).toBe(ended);
      app.setPlaybackState('playing');
      app.setRecordingState('take-recording');
      expect(message(root)).toBe(line('take-recording'));
    });

    it('keeps a failure on the line when the take ends in a rest, with the mode still on', async () => {
      const app = await openSong();
      app.setPlaybackState('playing');
      app.setRecordingState('take-recording');
      app.setPracticeMessage('Playback failed.');

      app.setRecordingState('on');

      expect(message(root)).toBe('Playback failed.');
      expect(recordingLine()).toBe(false);
    });

    it('brings back the notice held back while the mode was on when it is turned off during playback', async () => {
      const app = await openSong();
      app.setPlaybackState('playing');
      app.setRecordingState('on');
      app.setPracticeMessage(practiceRuntimeMessage('en', 'playing', { pass: 2 }), true);

      app.setRecordingState('idle');

      expect(message(root)).toBe(practiceRuntimeMessage('en', 'playing', { pass: 2 }));
    });

    it('does not bring back a notice held while playback stood still when the mode is turned off', async () => {
      const app = await openSong();
      app.setRecordingState('on');
      app.setPracticeMessage(practiceRuntimeMessage('en', 'playing', { pass: 2 }), true);

      app.setRecordingState('idle');

      expect(message(root)).toBe('');
    });
  });

  describe('pressing the button', () => {
    it('asks first from off and only then turns on, and a press while on turns it off with no question', async () => {
      const onToggleRecording = vi.fn<NonNullable<RenderAppOptions['onToggleRecording']>>()
        .mockResolvedValueOnce('on')
        .mockResolvedValueOnce('idle');
      await openSong({ onToggleRecording });

      record().click();
      expect(preflight()).not.toBeNull();
      expect(onToggleRecording).not.toHaveBeenCalled();
      (preflight() as HTMLElement).click();
      await settle();
      expect(onToggleRecording).toHaveBeenCalledExactlyOnceWith('audio');
      expect(record().dataset.recordingState).toBe('on');

      record().click();
      expect(preflight()).toBeNull();
      await settle();
      expect(onToggleRecording).toHaveBeenCalledTimes(2);
      expect(record().dataset.recordingState).toBe('idle');
    });

    it('turns the mode off while a take records without a question', async () => {
      const onToggleRecording = vi.fn(async () => 'idle' as const);
      const app = await openSong({ onToggleRecording });
      app.setRecordingState('take-recording');

      record().click();

      expect(preflight()).toBeNull();
      await settle();
      expect(onToggleRecording).toHaveBeenCalledOnce();
      expect(record().dataset.recordingState).toBe('idle');
    });

    it('does not let the late answer of a press undo a state the recorder told meanwhile', async () => {
      let answer: (state: 'on') => void = () => undefined;
      const onToggleRecording = vi.fn(() => new Promise<'on'>((resolve) => {
        answer = resolve;
      }));
      const app = await openSong({ onToggleRecording });
      record().click();
      (preflight() as HTMLElement).click();
      await settle();

      app.setRecordingState('on');
      app.setRecordingState('take-recording');
      answer('on');
      await settle();

      expect(record().dataset.recordingState).toBe('take-recording');
    });

    it('takes true as a recording and false as idle from free singing', async () => {
      const onToggleRecording = vi.fn<NonNullable<RenderAppOptions['onToggleRecording']>>()
        .mockResolvedValueOnce(true)
        .mockResolvedValueOnce(false);
      await openFreeSing({ onToggleRecording });

      record().click();
      (preflight() as HTMLElement).click();
      await settle();
      expect(onToggleRecording).toHaveBeenLastCalledWith('audio');
      expect(record().dataset.recordingState).toBe('recording');

      record().click();
      await settle();
      expect(record().dataset.recordingState).toBe('idle');
    });

    it('refuses a press while the recording starts or ends, and takes presses again afterwards', async () => {
      const onToggleRecording = vi.fn(async () => 'idle' as const);
      const app = await openSong({ onToggleRecording });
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
      const app = await openSong({ onToggleRecording });
      app.setRecordingState('take-recording');
      app.setRecordingBusy(true);

      app.setLanguagePreference('ko');

      expect(record().disabled).toBe(true);
      record().dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await settle();
      expect(onToggleRecording).not.toHaveBeenCalled();
    });

    it('stays pressable while the mode is on even when the microphone is not ready, so it can be turned off', async () => {
      const app = await openSong({ onStartPitchMonitor: () => new Promise<void>(() => undefined) });
      expect(record().disabled).toBe(true);

      app.setRecordingState('on');

      expect(record().disabled).toBe(false);
      app.setRecordingState('idle');
      expect(record().disabled).toBe(true);
    });
  });

  // The record mode is not a recording, so the rules of a recording apply only while a take really records.
  describe('the mode on is not recording', () => {
    it('keeps the screen on only while a take records', async () => {
      const onPracticeActivityChange = vi.fn();
      const app = await openSong({ onPracticeActivityChange });
      onPracticeActivityChange.mockClear();

      app.setRecordingState('on');
      expect(onPracticeActivityChange).not.toHaveBeenCalled();
      app.setRecordingState('take-recording');
      expect(onPracticeActivityChange).toHaveBeenLastCalledWith(true);
      app.setRecordingState('on');
      expect(onPracticeActivityChange).toHaveBeenLastCalledWith(false);
    });

    it('holds a waiting share back while a take records and handles it once only the mode is on', async () => {
      const onLeavePractice = vi.fn(async () => true);
      const app = await openSong({ platform: 'android', adConsent: 'accepted', practiceVisited: true, onLeavePractice });
      app.setRecordingState('take-recording');

      app.receiveSharedText('https://youtu.be/dQw4w9WgXcQ');
      await settle();
      expect(onLeavePractice).not.toHaveBeenCalled();
      expect(view()).toBe('practice');

      app.setRecordingState('on');
      await settle();
      expect(onLeavePractice).toHaveBeenCalledOnce();
    });
  });
});
