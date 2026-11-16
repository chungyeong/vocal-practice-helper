// @vitest-environment jsdom

import { renderApp as renderProductionApp, type LocalPracticeApp, type RenderAppOptions } from '../../src/ui/app';
import { appSourceCopy, localizeAppCopy, takeCompareCopy } from '../../src/i18n/catalog';
import type { SavedSection } from '../../src/domain/sections';
import type { LocalRecording, PracticeTemplate, RecordingSummary } from '../../src/storage/local-store';
import type { ReviewTake } from '../../src/practice/take-review';
import type { ReviewAudio } from '../../src/ui/take-review-controller';
import { recordingFor, TakeRig } from '../practice/fixtures/take-review-rig';

// redesign-2026-11.md §6 R3-3, S6: the comparison layer over Practice and over the full screen result of a past take.
const A = 10;
const CHORUS: SavedSection = { id: 's-1', name: '후렴', startSec: A, endSec: 20, memo: '' };
const THEN_SPOTS = [{ fromSec: 1, deviation: -90 }, { fromSec: 3, deviation: 100 }, { fromSec: 5, deviation: -200 }];
const NOW_SPOTS = [{ fromSec: 3, deviation: 100 }];

function createTemplate(overrides: Partial<PracticeTemplate> = {}): PracticeTemplate {
  return {
    id: 'song-1',
    name: 'Chorus',
    type: 'song',
    source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 120, sizeBytes: 10, decodeStatus: 'ready', blobKey: 'song-1:source', waveformPeaks: [0.3, 0.6] },
    segment: { startSec: A, endSec: 20, sourceDurationSec: 120 },
    semitoneShift: 0,
    loopCount: 3,
    restSeconds: 2,
    referencePitches: [{ timeSec: A, midi: 60, origin: 'manual' }],
    sections: [CHORUS],
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  };
}

function takeOf(spots: readonly { fromSec: number; deviation: number }[], options: ConstructorParameters<typeof TakeRig>[0] = {}): ReviewTake {
  const rig = new TakeRig(options);
  for (const spot of spots) {
    rig.sing(A + spot.fromSec, A + spot.fromSec + 1, 60, spot.deviation).mark(A + spot.fromSec + 1);
  }
  return rig.sing(A + 8, A + 9.2, 60, 0).mark(A + 9.2).take();
}

const THEN = () => takeOf(THEN_SPOTS, { id: 'then', createdAt: 1_000 });
const NOW = () => takeOf(NOW_SPOTS, { id: 'now', createdAt: 2_000 });

function summaryOf(recording: LocalRecording): RecordingSummary {
  return { id: recording.id, templateId: recording.templateId, templateName: 'Chorus', hasVideo: recording.hasVideo, durationMs: recording.durationMs, sizeBytes: 10, createdAt: recording.createdAt, isFinal: true } as RecordingSummary;
}

class FakeAudio implements ReviewAudio {
  currentTime = 0;
  duration = 30;
  playCalls = 0;
  pauseCalls = 0;
  playResult: Promise<void> = Promise.resolve();
  private readonly listeners = new Map<string, Set<() => void>>();
  constructor(readonly url: string) {}
  play(): Promise<void> {
    this.playCalls += 1;
    return this.playResult;
  }
  pause(): void {
    this.pauseCalls += 1;
  }
  addEventListener(type: string, listener: () => void): void {
    this.listeners.set(type, (this.listeners.get(type) ?? new Set()).add(listener));
  }
  removeEventListener(type: string, listener: () => void): void {
    this.listeners.get(type)?.delete(listener);
  }
  emit(type: string): void {
    this.listeners.get(type)?.forEach((listener) => listener());
  }
}

describe('the comparison of two takes (redesign §6 R3-3, S6)', () => {
  let root: HTMLDivElement;
  let apps: LocalPracticeApp[] = [];
  let audios: FakeAudio[] = [];
  let revoked: string[] = [];

  beforeEach(() => {
    window.history.replaceState(null, '');
    root = document.createElement('div');
    document.body.append(root);
    vi.stubGlobal('scrollTo', vi.fn());
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    let urls = 0;
    URL.createObjectURL = vi.fn(() => `blob:take-${(urls += 1)}`);
    URL.revokeObjectURL = vi.fn((url: string) => {
      revoked.push(url);
    });
  });

  afterEach(async () => {
    apps.forEach((app) => app.destroy());
    apps = [];
    audios = [];
    revoked = [];
    root.remove();
    vi.unstubAllGlobals();
    // Let a history traversal a test started finish before the next test looks at the history.
    await new Promise((resolve) => {
      setTimeout(resolve, 10);
    });
  });

  const control = <T extends Element = HTMLButtonElement>(selector: string) => {
    const element = root.querySelector<T>(selector);
    if (!element) {
      throw new Error(`nothing matches ${selector}`);
    }
    return element;
  };
  const text = (selector: string) => root.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? null;
  const layer = () => root.querySelector<HTMLElement>('[data-compare-layer]');
  const view = () => root.querySelector('[data-view]')?.getAttribute('data-view');
  const recordings = () => new Map([THEN(), NOW()].map((take) => [take.id, recordingFor(take)]));

  function renderApp(options: RenderAppOptions = {}): LocalPracticeApp {
    const byId = recordings();
    const app = renderProductionApp(root, {
      locale: 'ko',
      languagePreference: 'ko',
      onStartPitchMonitor: () => undefined,
      createReviewAudio: (url) => {
        const audio = new FakeAudio(url);
        audios.push(audio);
        return audio;
      },
      onOpenSavedRecording: async (id) => byId.get(id) ?? null,
      onListRecordings: async () => [...byId.values()].map(summaryOf),
      onReadSongTakes: async () => [THEN(), NOW()],
      onReadTakeContext: async () => ({ name: 'My song', sections: [CHORUS], durationSec: 120 }),
      ...options
    });
    apps.push(app);
    return app;
  }

  async function openPractice(options: RenderAppOptions = {}, template = createTemplate()): Promise<LocalPracticeApp> {
    const app = renderApp({ onOpenTemplate: async () => template, ...options });
    app.setTemplates([template]);
    control('[data-action="open-template"][data-template-id="song-1"]').click();
    await vi.waitFor(() => expect(root.querySelector('[data-view="practice"]')).not.toBeNull());
    return app;
  }

  const showNow = (app: LocalPracticeApp, songTakes: ReviewTake[] | null = [THEN(), NOW()]) => app.showTakeReview({ recording: recordingFor(NOW()), songTakes });

  async function openFullScreen(options: RenderAppOptions = {}, from: 'my-songs' | 'settings' = 'my-songs', takeId = 'now') {
    const template = createTemplate();
    const app = renderApp({ onOpenTemplate: async () => template, ...options });
    app.setTemplates([template]);
    if (from === 'my-songs') {
      control('[data-action="open-my-songs"]').click();
      control('[data-song-row="song-1"] [data-action="toggle-song-row"]').click();
      await vi.waitFor(() => expect(root.querySelector('[data-action="open-take"]')).not.toBeNull());
      control(`[data-action="open-take"][data-recording-id="${takeId}"]`).click();
    } else {
      control('[data-action="open-settings"]').click();
      await vi.waitFor(() => expect(root.querySelector('[data-action="open-saved-recording"]')).not.toBeNull());
      control(`[data-action="open-saved-recording"][data-recording-id="${takeId}"]`).click();
    }
    await vi.waitFor(() => expect(view()).toBe('take-review'));
    return app;
  }

  describe('the button', () => {
    it('is on the sheet when an earlier comparable take exists, and is not when there is none or the takes could not be read', async () => {
      const app = await openPractice();
      showNow(app, [NOW()]);
      expect(root.querySelector('[data-action="review-compare"]')).toBeNull();
      app.handleBack();
      showNow(app, null);
      expect(root.querySelector('[data-action="review-compare"]')).toBeNull();
      app.handleBack();
      showNow(app);
      expect(text('[data-action="review-compare"]')).toBe('지난번과 비교');
    });

    it('is on the full screen of a past take that has an earlier one, and not on the earliest take', async () => {
      await openFullScreen();
      expect(text('[data-action="review-compare"]')).toBe('지난번과 비교');
      apps.forEach((app) => app.destroy());
      apps = [];
      root.replaceChildren();

      await openFullScreen({}, 'my-songs', 'then');
      expect(view()).toBe('take-review');
      expect(root.querySelector('[data-action="review-compare"]')).toBeNull();
    });

    it('is not on the full screen when the song is gone', async () => {
      await openFullScreen({ onReadTakeContext: async () => null });
      expect(root.querySelector('[data-action="review-compare"]')).toBeNull();
    });
  });

  describe('over Practice', () => {
    it('closes the sheet, keeps Practice under an opaque inert layer, reports the overlay and puts the focus inside', async () => {
      const onOverlayOpenChange = vi.fn();
      const app = await openPractice({ onOverlayOpenChange });
      showNow(app);

      control('[data-action="review-compare"]').click();

      expect(layer()).not.toBeNull();
      expect(layer()?.getAttribute('role')).toBe('dialog');
      expect(layer()?.getAttribute('aria-modal')).toBe('true');
      expect(root.querySelector('[data-sheet-layer="take-review"]')).toBeNull();
      expect(view()).toBe('practice');
      expect(root.querySelector('[data-practice-screen]')?.hasAttribute('inert')).toBe(true);
      expect(onOverlayOpenChange).toHaveBeenLastCalledWith(true);
      expect(layer()?.contains(document.activeElement)).toBe(true);
      expect(text('[data-compare-title]')).toBe('테이크 비교');
      expect(text('[data-compare-subtitle]')).toBe('Chorus — 후렴 · 원키');
      expect(text('[data-compare-card="now"]')).toContain('이번');
      expect(text('[data-compare-card="then"]')).toContain('그때');
    });

    it.each([
      ['the close button', () => control('[data-action="close-compare"]').click()],
      ['Android back', () => window.dispatchEvent(new CustomEvent('vocaldrill:back'))]
    ])('closes with %s back to the same Practice, without the sheet', async (_name, close) => {
      const onOverlayOpenChange = vi.fn();
      const app = await openPractice({ onOverlayOpenChange });
      showNow(app);
      control('[data-action="review-compare"]').click();

      close();

      expect(layer()).toBeNull();
      expect(view()).toBe('practice');
      expect(root.querySelector('[data-sheet-layer="take-review"]')).toBeNull();
      expect(root.querySelector('[data-practice-screen]')?.hasAttribute('inert')).toBe(false);
      expect(onOverlayOpenChange).toHaveBeenLastCalledWith(false);
    });

    it('closes the then list first on back, and only then the layer', async () => {
      const app = await openPractice();
      showNow(app);
      control('[data-action="review-compare"]').click();
      control('[data-action="compare-pick-then"]').click();
      expect(root.querySelector('[data-compare-picker]')).not.toBeNull();

      expect(app.handleBack()).toBe('handled');
      expect(root.querySelector('[data-compare-picker]')).toBeNull();
      expect(layer()).not.toBeNull();
      expect(app.handleBack()).toBe('handled');
      expect(layer()).toBeNull();
    });

    it('keeps the browser history entry of Practice and closes the layer with the browser back', async () => {
      const app = await openPractice({ webBackHistory: true });
      showNow(app);
      control('[data-action="review-compare"]').click();
      expect(layer()).not.toBeNull();

      window.history.back();
      await vi.waitFor(() => expect(layer()).toBeNull());
      expect(view()).toBe('practice');
    });

    it('pauses Practice as the pause button does when it plays, and leaves a take armed', async () => {
      const onTogglePlayback = vi.fn(async () => 'idle' as const);
      const onToggleRecording = vi.fn(async () => 'armed' as const);
      const app = await openPractice({ onTogglePlayback, onToggleRecording });
      app.setPlaybackState('playing');
      showNow(app);

      control('[data-action="review-compare"]').click();

      expect(onTogglePlayback).toHaveBeenCalledOnce();
      expect(onToggleRecording).not.toHaveBeenCalled();
    });

    it('does not press pause when Practice is not playing', async () => {
      const onTogglePlayback = vi.fn(async () => 'playing' as const);
      const app = await openPractice({ onTogglePlayback });
      showNow(app);

      control('[data-action="review-compare"]').click();

      expect(onTogglePlayback).not.toHaveBeenCalled();
    });

    it('stops its own audio when Practice starts to play under it', async () => {
      const app = await openPractice();
      showNow(app);
      control('[data-action="review-compare"]').click();
      control('[data-action="compare-toggle-play"]').click();
      await vi.waitFor(() => expect(audios.some((audio) => audio.playCalls > 0)).toBe(true));
      const playing = audios.filter((audio) => audio.playCalls > 0);

      app.setPlaybackState('playing');

      expect(playing.every((audio) => audio.pauseCalls > 0)).toBe(true);
      expect(control('[data-action="compare-toggle-play"]').dataset.playing).toBe('false');
    });

    it('waits with a result that comes while it is open and shows it once the layer is closed', async () => {
      const app = await openPractice();
      showNow(app);
      control('[data-action="review-compare"]').click();

      app.showTakeReview({ recording: recordingFor(takeOf(THEN_SPOTS, { id: 'newer', createdAt: 3_000 })), songTakes: [THEN(), NOW()] });
      expect(root.querySelector('[data-sheet-layer="take-review"]')).toBeNull();

      control('[data-action="close-compare"]').click();
      expect(root.querySelector('[data-sheet-layer="take-review"]')).not.toBeNull();
    });

    it('stays open and draws in the new language when the language changes', async () => {
      const app = await openPractice();
      showNow(app);
      control('[data-action="review-compare"]').click();

      app.setLanguagePreference('en');

      expect(layer()).not.toBeNull();
      expect(text('[data-compare-title]')).toBe(takeCompareCopy('en').title);
      expect(root.querySelector('[data-practice-screen]')?.hasAttribute('inert')).toBe(true);
    });

    it('stops the audio when the app goes to the background', async () => {
      const app = await openPractice();
      showNow(app);
      control('[data-action="review-compare"]').click();
      control('[data-action="compare-toggle-play"]').click();
      await vi.waitFor(() => expect(audios.some((audio) => audio.playCalls > 0)).toBe(true));

      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      try {
        document.dispatchEvent(new Event('visibilitychange'));
      } finally {
        Reflect.deleteProperty(document, 'visibilityState');
      }

      expect(audios.filter((audio) => audio.playCalls > 0).every((audio) => audio.pauseCalls > 0)).toBe(true);
    });

    it('stops the audio and lets go of its addresses when the layer closes and when the app is destroyed', async () => {
      const app = await openPractice();
      showNow(app);
      control('[data-action="review-compare"]').click();
      control('[data-action="compare-toggle-play"]').click();
      await vi.waitFor(() => expect(audios.some((audio) => audio.playCalls > 0)).toBe(true));

      control('[data-action="close-compare"]').click();

      expect(audios.filter((audio) => audio.playCalls > 0).every((audio) => audio.pauseCalls > 0)).toBe(true);
      expect(revoked.length).toBeGreaterThan(0);
    });

    it('says the result page failure text when a take cannot be read for listening', async () => {
      const byId = recordings();
      const app = await openPractice({ onOpenSavedRecording: async (id) => {
        if (id === 'then') {
          throw new Error('read failed');
        }
        return byId.get(id) ?? null;
      } });
      showNow(app);
      control('[data-action="review-compare"]').click();
      control('[data-action="compare-listen"][data-listen="then"]').click();
      control('[data-action="compare-toggle-play"]').click();

      await vi.waitFor(() => expect(text('[data-compare-message]')).toBe(localizeAppCopy('ko', appSourceCopy.resultPreviewUnavailable)));
      expect(layer()).not.toBeNull();
      expect(control('[data-action="compare-toggle-play"]').dataset.playing).toBe('false');
    });

    it('says the same notice when the audio of the take raises an error while it plays, stops, and clears it with the next play', async () => {
      const app = await openPractice();
      showNow(app);
      control('[data-action="review-compare"]').click();
      control('[data-action="compare-toggle-play"]').click();
      await vi.waitFor(() => expect(audios.some((audio) => audio.playCalls > 0)).toBe(true));
      expect(text('[data-compare-message]')).toBe('');

      audios.find((audio) => audio.playCalls > 0)?.emit('error');

      expect(text('[data-compare-message]')).toBe(localizeAppCopy('ko', appSourceCopy.resultPreviewUnavailable));
      expect(control('[data-action="compare-toggle-play"]').dataset.playing).toBe('false');
      control('[data-action="compare-toggle-play"]').click();
      await vi.waitFor(() => expect(text('[data-compare-message]')).toBe(''));
    });

    it('moves the play position line and its time with the heard take, from the frame loop', async () => {
      const frames: Array<() => void> = [];
      vi.stubGlobal('requestAnimationFrame', (callback: () => void) => frames.push(callback));
      const app = await openPractice();
      showNow(app);
      control('[data-action="review-compare"]').click();
      const line = () => control<SVGLineElement>('[data-compare-playhead]');
      const startX = line().getAttribute('x1');
      control('[data-action="compare-toggle-play"]').click();
      await vi.waitFor(() => expect(audios.some((audio) => audio.playCalls > 0)).toBe(true));
      const heard = audios.find((audio) => audio.playCalls > 0) as FakeAudio;

      heard.currentTime = 5.25;
      frames.at(-1)?.();

      expect(text('[data-compare-position]')).toBe('위치 0:05');
      expect(line().getAttribute('x1')).not.toBe(startX);
      const left = Number(control('[data-compare-graph]').dataset.graphLeft);
      const width = Number(control('[data-compare-graph]').dataset.graphWidth);
      expect(Number(line().getAttribute('x1'))).toBeCloseTo(left + width / 2, 1);
      expect(line().getAttribute('x2')).toBe(line().getAttribute('x1'));
    });

    it('goes back to the start of the section with the skip button and turns repeat on and off with its button', async () => {
      const app = await openPractice();
      showNow(app);
      control('[data-action="review-compare"]').click();
      const graph = control<SVGSVGElement>('[data-compare-graph]');
      graph.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 150, right: 400, bottom: 150, x: 0, y: 0, toJSON: () => ({}) });
      graph.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: Number(graph.dataset.graphLeft) + Number(graph.dataset.graphWidth) / 2 }));
      expect(text('[data-compare-position]')).toBe('위치 0:05');

      control('[data-action="compare-restart"]').click();
      expect(text('[data-compare-position]')).toBe('위치 0:00');

      expect(control('[data-action="compare-toggle-repeat"]').getAttribute('aria-pressed')).toBe('false');
      control('[data-action="compare-toggle-repeat"]').click();
      expect(control('[data-action="compare-toggle-repeat"]').getAttribute('aria-pressed')).toBe('true');
      control('[data-action="compare-toggle-play"]').click();
      await vi.waitFor(() => expect(audios.some((audio) => audio.playCalls > 0)).toBe(true));
      const heard = audios.find((audio) => audio.playCalls > 0) as FakeAudio;
      heard.emit('ended');
      await vi.waitFor(() => expect(heard.playCalls).toBe(2));
      control('[data-action="compare-toggle-repeat"]').click();
      expect(control('[data-action="compare-toggle-repeat"]').getAttribute('aria-pressed')).toBe('false');
    });

    it('chooses an older take from the list for the then card, closes the list, and plays that take', async () => {
      const byId = recordings();
      const oldest = takeOf(THEN_SPOTS, { id: 'oldest', createdAt: 500 });
      byId.set('oldest', recordingFor(oldest));
      const app = await openPractice({ onOpenSavedRecording: async (id) => byId.get(id) ?? null });
      showNow(app, [oldest, THEN(), NOW()]);
      control('[data-action="review-compare"]').click();
      expect(text('[data-compare-card="then"] [data-compare-card-line]')).toContain('2번째');

      control('[data-action="compare-pick-then"]').click();
      expect(Array.from(root.querySelectorAll('[data-action="compare-choose"]')).map((row) => row.getAttribute('data-take-id'))).toEqual(['then', 'oldest']);
      control('[data-action="compare-choose"][data-take-id="oldest"]').click();

      expect(root.querySelector('[data-compare-picker]')).toBeNull();
      expect(text('[data-compare-card="then"] [data-compare-card-line]')).toContain('1번째');
      expect(text('[data-compare-card="then"] [data-compare-card-spots]')).toBe('벗어난 곳 3곳');
      control('[data-action="compare-listen"][data-listen="then"]').click();
      control('[data-action="compare-toggle-play"]').click();
      await vi.waitFor(() => expect(audios.some((audio) => audio.playCalls > 0)).toBe(true));
    });

    it('moves the play position to the song time that a tap on the graph points at', async () => {
      const app = await openPractice();
      showNow(app);
      control('[data-action="review-compare"]').click();
      const graph = control<SVGSVGElement>('[data-compare-graph]');
      graph.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 150, right: 400, bottom: 150, x: 0, y: 0, toJSON: () => ({}) });
      const left = Number(graph.dataset.graphLeft);
      const width = Number(graph.dataset.graphWidth);

      graph.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: left + width / 2 }));

      expect(text('[data-compare-position]')).toBe('위치 0:05');
    });

    it('closes when another view takes the screen (a recording that just ended opens its result) and stops its audio', async () => {
      const app = await openPractice();
      showNow(app);
      control('[data-action="review-compare"]').click();
      control('[data-action="compare-toggle-play"]').click();
      await vi.waitFor(() => expect(audios.some((audio) => audio.playCalls > 0)).toBe(true));

      app.showRecording(recordingFor(takeOf(THEN_SPOTS, { id: 'whole', createdAt: 5_000 })));

      expect(view()).not.toBe('practice');
      expect(layer()).toBeNull();
      expect(audios.filter((audio) => audio.playCalls > 0).every((audio) => audio.pauseCalls > 0)).toBe(true);
    });

    it('keeps every part of the screen under it inert through a re-render, and lets them go when it closes', async () => {
      await openFullScreen();
      control('[data-action="review-compare"]').click();

      apps[0].setLanguagePreference('en');

      expect(layer()).not.toBeNull();
      expect(root.querySelector('.app-shell > :not([data-compare-layer]):not([inert])')).toBeNull();
      control('[data-action="close-compare"]').click();
      expect(root.querySelector('.app-shell > [inert]')).toBeNull();
    });

    it('leaves Practice as it was: its visit is not ended, the temporary range and its A–B stay, and the microphone keeps running (open and close)', async () => {
      const onPracticeVisitEnded = vi.fn();
      const onLeavePractice = vi.fn(() => true);
      const onStartPitchMonitor = vi.fn();
      const app = await openPractice({ onPracticeVisitEnded, onLeavePractice, onStartPitchMonitor });
      await vi.waitFor(() => expect(control('[data-action="toggle-recording"]').disabled).toBe(false));
      showNow(app);
      control('[data-action="review-practice-spot"]').click();
      await vi.waitFor(() => expect(root.querySelector('[data-practice-temporary]')).not.toBeNull());
      const range = () => [text('[data-action="tap-range-start"]'), text('[data-action="tap-range-end"]'), text('[data-temporary-label]')];
      const before = range();
      expect(before[2]).toBe('임시 구간');
      showNow(app);

      control('[data-action="review-compare"]').click();
      expect(layer()).not.toBeNull();
      control('[data-action="close-compare"]').click();

      expect(layer()).toBeNull();
      expect(view()).toBe('practice');
      expect(root.querySelector('[data-practice-temporary]')).not.toBeNull();
      expect(range()).toEqual(before);
      expect(control('[data-action="toggle-recording"]').disabled).toBe(false);
      expect(root.querySelector('[data-microphone-gate]')).toBeNull();
      expect(onPracticeVisitEnded).not.toHaveBeenCalled();
      expect(onLeavePractice).not.toHaveBeenCalled();
      expect(onStartPitchMonitor).toHaveBeenCalledTimes(1);
    });

    it('keeps the saved range of Practice and a ready microphone through open and close, so the next take starts at once', async () => {
      const onToggleRecording = vi.fn(async () => 'armed' as const);
      const app = await openPractice({ onToggleRecording });
      await vi.waitFor(() => expect(control('[data-action="toggle-recording"]').disabled).toBe(false));
      const range = () => [text('[data-action="tap-range-start"]'), text('[data-action="tap-range-end"]')];
      const before = range();
      showNow(app);

      control('[data-action="review-compare"]').click();
      control('[data-action="close-compare"]').click();

      expect(range()).toEqual(before);
      expect(onToggleRecording).not.toHaveBeenCalled();
      control('[data-action="toggle-recording"]').click();
      control('[data-action="confirm-start-recording"]').click();
      await vi.waitFor(() => expect(onToggleRecording).toHaveBeenCalledTimes(1));
    });

    it('keeps Tab inside the layer', async () => {
      const app = await openPractice();
      showNow(app);
      control('[data-action="review-compare"]').click();
      const focusable = Array.from(layer()?.querySelectorAll<HTMLElement>('button') ?? []);
      focusable[focusable.length - 1].focus();

      const event = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
      document.activeElement?.dispatchEvent(event);

      expect(event.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(focusable[0]);
    });

    it('does not take a press on the screen behind it', async () => {
      const onTogglePlayback = vi.fn(async () => 'playing' as const);
      const app = await openPractice({ onTogglePlayback });
      showNow(app);
      control('[data-action="review-compare"]').click();

      control('[data-practice-screen] [data-action="toggle-playback"]').click();

      expect(onTogglePlayback).not.toHaveBeenCalled();
    });
  });

  describe('over a YouTube song', () => {
    it('covers the player, takes no press on it, and leaves the same player in place, mounted once, when it closes', async () => {
      const template = createTemplate({ source: { kind: 'youtube', videoId: 'abcdefghijk', title: 'Song', durationSec: 0, blobKey: null }, segment: null, referencePitches: [] });
      const mounts: HTMLElement[] = [];
      const onYouTubePlayerUnmount = vi.fn();
      const app = await openPractice({
        onYouTubePlayerMount: (host) => {
          const iframe = document.createElement('iframe');
          host.replaceChildren(iframe);
          mounts.push(host);
        },
        onYouTubePlayerUnmount
      }, template);
      showNow(app);
      const host = root.querySelector<HTMLElement>('[data-youtube-player-host]');
      const iframe = host?.querySelector('iframe');
      expect(host).not.toBeNull();

      control('[data-action="review-compare"]').click();

      expect(layer()).not.toBeNull();
      expect(root.querySelector('[data-youtube-player-host]')).toBe(host);
      expect(host?.hasAttribute('inert')).toBe(true);
      control('[data-action="close-compare"]').click();
      expect(root.querySelector('[data-youtube-player-host]')).toBe(host);
      expect(host?.querySelector('iframe')).toBe(iframe);
      expect(host?.hasAttribute('inert')).toBe(false);
      expect(mounts).toHaveLength(1);
      expect(onYouTubePlayerUnmount).not.toHaveBeenCalled();
    });
  });

  describe('over the full screen result of a past take', () => {
    it.each(['my-songs', 'settings'] as const)('opens from %s, keeps the result under it and returns to it on close', async (from) => {
      const onOverlayOpenChange = vi.fn();
      await openFullScreen({ onOverlayOpenChange }, from);
      control('[data-action="review-compare"]').click();

      expect(layer()).not.toBeNull();
      expect(view()).toBe('take-review');
      expect(text('[data-compare-subtitle]')).toBe('My song — 후렴 · 원키');
      expect(onOverlayOpenChange).toHaveBeenLastCalledWith(true);

      control('[data-action="close-compare"]').click();

      expect(layer()).toBeNull();
      expect(view()).toBe('take-review');
      expect(onOverlayOpenChange).toHaveBeenLastCalledWith(false);
    });

    it('closes with the back action and leaves the full screen for the next back', async () => {
      const app = await openFullScreen();
      control('[data-action="review-compare"]').click();

      expect(app.handleBack()).toBe('handled');
      expect(layer()).toBeNull();
      expect(view()).toBe('take-review');
      expect(app.handleBack()).toBe('handled');
      expect(view()).not.toBe('take-review');
    });

    it('keeps a browser history entry while the layer is up, closes it with the browser back and then keeps none', async () => {
      const onEntry = () => (window.history.state as { vocalDrill?: string } | null)?.vocalDrill === 'guard';
      await openFullScreen({ webBackHistory: true });
      expect(onEntry()).toBe(false);
      control('[data-action="review-compare"]').click();
      expect(onEntry()).toBe(true);

      window.history.back();
      await vi.waitFor(() => expect(layer()).toBeNull());
      expect(view()).toBe('take-review');
      await vi.waitFor(() => expect(onEntry()).toBe(false));

      control('[data-action="review-compare"]').click();
      control('[data-action="close-compare"]').click();
      await vi.waitFor(() => expect(onEntry()).toBe(false));
    });

    it('makes what is under it inert and stops the take audio of the result', async () => {
      await openFullScreen();
      control('[data-review-spot][data-spot-index="0"]').click();
      const playing = audios.filter((audio) => audio.playCalls > 0);

      control('[data-action="review-compare"]').click();

      expect(playing.every((audio) => audio.pauseCalls > 0)).toBe(true);
      expect(root.querySelector('.app-shell > [data-compare-inert]')).not.toBeNull();
      expect(root.querySelector('.app-shell > :not([data-compare-layer]):not([inert])')).toBeNull();
    });

    it('stops its audio when the app is destroyed', async () => {
      const app = await openFullScreen();
      control('[data-action="review-compare"]').click();
      control('[data-action="compare-toggle-play"]').click();
      await vi.waitFor(() => expect(audios.some((audio) => audio.playCalls > 0)).toBe(true));

      app.destroy();

      expect(audios.filter((audio) => audio.playCalls > 0).every((audio) => audio.pauseCalls > 0)).toBe(true);
      apps = [];
    });
  });
});
