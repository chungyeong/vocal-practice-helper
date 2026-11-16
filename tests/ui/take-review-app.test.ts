// @vitest-environment jsdom

import { renderApp as renderProductionApp, type LocalPracticeApp, type RenderAppOptions } from '../../src/ui/app';
import { takeReviewCopy } from '../../src/i18n/catalog';
import type { PracticeTemplate } from '../../src/storage/local-store';
import type { ReviewAudio } from '../../src/ui/take-review-controller';
import type { ReviewTake } from '../../src/practice/take-review';
import { recordingFor, TakeRig } from '../practice/fixtures/take-review-rig';

// redesign-2026-11.md §6 R3-2: the S5 sheet over Practice, its audio from a spot, close and back, and the sheet
// that cannot open yet.
const A = 10;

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
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  };
}

const SPOTS = [{ fromSec: 1, deviation: -90 }, { fromSec: 3, deviation: 100 }, { fromSec: 5, deviation: -200 }];

function takeOf(options: ConstructorParameters<typeof TakeRig>[0] = {}, spots = SPOTS): ReviewTake {
  const rig = new TakeRig(options);
  for (const spot of spots) {
    rig.sing(A + spot.fromSec, A + spot.fromSec + 1, 60, spot.deviation).mark(A + spot.fromSec + 1);
  }
  return rig.sing(A + 8, A + 9.2, 60, 0).mark(A + 9.2).take();
}

class FakeAudio implements ReviewAudio {
  currentTime = 0;
  playCalls = 0;
  pauseCalls = 0;
  constructor(readonly url: string) {}
  play(): Promise<void> {
    this.playCalls += 1;
    return Promise.resolve();
  }
  pause(): void {
    this.pauseCalls += 1;
  }
  addEventListener(): void {}
  removeEventListener(): void {}
}

describe('the take result sheet over Practice (redesign §6 R3-2)', () => {
  let root: HTMLDivElement;
  let apps: LocalPracticeApp[] = [];
  let audios: FakeAudio[] = [];
  let frames: Array<() => void> = [];
  let revoked: string[] = [];

  beforeEach(() => {
    root = document.createElement('div');
    document.body.append(root);
    vi.stubGlobal('scrollTo', vi.fn());
    vi.stubGlobal('requestAnimationFrame', (callback: () => void) => frames.push(callback));
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      frames[id - 1] = () => undefined;
    });
    URL.createObjectURL = vi.fn(() => 'blob:take-audio');
    URL.revokeObjectURL = vi.fn((url: string) => {
      revoked.push(url);
    });
  });

  afterEach(() => {
    apps.forEach((app) => app.destroy());
    apps = [];
    audios = [];
    frames = [];
    revoked = [];
    root.remove();
    vi.unstubAllGlobals();
  });

  function renderApp(options: RenderAppOptions = {}): LocalPracticeApp {
    const app = renderProductionApp(root, {
      locale: 'ko',
      languagePreference: 'ko',
      onStartPitchMonitor: () => undefined,
      createReviewAudio: (url) => {
        const audio = new FakeAudio(url);
        audios.push(audio);
        return audio;
      },
      ...options
    });
    apps.push(app);
    return app;
  }

  async function openPractice(options: RenderAppOptions = {}, template = createTemplate()): Promise<LocalPracticeApp> {
    const app = renderApp({ onOpenTemplate: async () => template, ...options });
    app.setTemplates([template]);
    root.querySelector<HTMLButtonElement>('[data-action="open-template"][data-template-id="song-1"]')?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-view="practice"]')).not.toBeNull());
    return app;
  }

  const layer = () => root.querySelector<HTMLElement>('[data-sheet-layer="take-review"]');
  const isOpen = () => layer()?.hidden === false;
  const control = <T extends Element = HTMLButtonElement>(selector: string) => {
    const element = root.querySelector<T>(selector);
    if (!element) {
      throw new Error(`nothing matches ${selector}`);
    }
    return element;
  };
  const showTake = (app: LocalPracticeApp, take: ReviewTake = takeOf(), songTakes: ReviewTake[] | null = [take], hasVideo = false) => app.showTakeReview({ recording: recordingFor(take, hasVideo), songTakes });
  const text = (selector: string) => root.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? null;

  describe('the title', () => {
    it('names the saved section of the song that the take was sung on, and numbers the take among the takes of that section', async () => {
      const section = { id: 's-chorus', name: '후렴', startSec: A, endSec: 20, memo: '' };
      const app = await openPractice({}, createTemplate({ sections: [section] }));

      showTake(app, takeOf({ id: 'second', createdAt: 2 }), [takeOf({ id: 'first', createdAt: 1 }), takeOf({ id: 'second', createdAt: 2 })]);

      expect(text('[data-sheet="take-review"] .sheet-title, [data-sheet="take-review"] h2')).toBe('후렴 · 2번째로 부른 것');
    });
  });

  describe('opening and closing', () => {
    it('rises over Practice with the result, focus inside, the screen behind it inert and no banner', async () => {
      const onOverlayOpenChange = vi.fn();
      const onViewChange = vi.fn();
      const app = await openPractice({ onOverlayOpenChange, onViewChange });

      showTake(app);

      expect(isOpen()).toBe(true);
      expect(root.querySelector('[data-view="practice"]')).not.toBeNull();
      expect(root.querySelector('[data-sheet="take-review"]')?.getAttribute('role')).toBe('dialog');
      expect(text('[data-review-headline]')).toBe('벗어난 곳 3곳');
      expect(root.querySelector('[data-sheet="take-review"]')?.contains(document.activeElement)).toBe(true);
      expect(root.querySelector('[data-practice-screen]')?.hasAttribute('inert')).toBe(true);
      expect(onOverlayOpenChange).toHaveBeenLastCalledWith(true);
      // The banner belongs to Home alone and hides while a sheet is open: the view stays Practice and the overlay is reported open.
      expect(onViewChange).toHaveBeenLastCalledWith('practice');
    });

    it.each([
      ['the close button', () => control('[data-sheet="take-review"] [data-action="close-sheet"]').click()],
      ['the backdrop', () => control('[data-sheet-layer="take-review"] .sheet-backdrop').click()],
      ['Android back', () => window.dispatchEvent(new CustomEvent('vocaldrill:back'))]
    ])('closes with %s and leaves Practice paused on screen, focus back on the play button', async (_name, close) => {
      const onOverlayOpenChange = vi.fn();
      const app = await openPractice({ onOverlayOpenChange });
      showTake(app);

      close();

      expect(layer()).toBeNull();
      expect(root.querySelector('[data-view="practice"]')).not.toBeNull();
      expect(root.querySelector('[data-practice-screen]')?.hasAttribute('inert')).toBe(false);
      expect(onOverlayOpenChange).toHaveBeenLastCalledWith(false);
      expect(document.activeElement).toBe(control('[data-action="toggle-playback"]'));
    });

    it('closes on the back action of the app, which then handles the back of Practice itself', async () => {
      const app = await openPractice();
      showTake(app);

      expect(app.handleBack()).toBe('handled');
      expect(layer()).toBeNull();
      expect(root.querySelector('[data-view="practice"]')).not.toBeNull();
    });

    it('keeps one browser history entry while the sheet is up and closes it with the browser back', async () => {
      const app = await openPractice({ webBackHistory: true });
      const entriesBefore = window.history.length;
      showTake(app);
      expect(window.history.length).toBe(entriesBefore);

      window.history.back();
      await vi.waitFor(() => expect(layer()).toBeNull());
      expect(root.querySelector('[data-view="practice"]')).not.toBeNull();
    });

    it('stays open through a re-render and a language change, in the language and with its choices', async () => {
      const app = await openPractice();
      showTake(app);
      control('[data-review-spot][data-spot-index="1"]').click();
      control<HTMLDetailsElement>('[data-review-details]').open = true;
      control<HTMLDetailsElement>('[data-review-details]').dispatchEvent(new Event('toggle'));

      app.setLanguagePreference('en');

      expect(isOpen()).toBe(true);
      expect(text('[data-review-headline]')).toBe('3 spots off pitch');
      expect(root.querySelector('[data-review-spot][data-spot-index="1"]')?.getAttribute('aria-current')).toBe('true');
      expect(control<HTMLDetailsElement>('[data-review-details]').open).toBe(true);
      expect(text('[data-action="review-practice-spot"]')).toBe(takeReviewCopy('en').practiceSpot('0:03'));
    });
  });

  describe('when it cannot open yet', () => {
    it('waits for another sheet to close, then opens', async () => {
      const app = await openPractice();
      control('[data-action="open-practice-settings"]').click();

      showTake(app);
      expect(layer()).toBeNull();

      control('[data-sheet="practice-settings"] [data-action="close-sheet"]').click();
      expect(isOpen()).toBe(true);
    });

    it('waits for the first-recording question, then opens', async () => {
      const app = await openPractice();
      await vi.waitFor(() => expect(control('[data-action="toggle-recording"]').disabled).toBe(false));
      control('[data-action="toggle-recording"]').click();
      expect(root.querySelector('[data-action="confirm-start-recording"]')).not.toBeNull();

      showTake(app);
      expect(layer()).toBeNull();

      control('[data-action="cancel-recording-preflight"]').click();
      expect(isOpen()).toBe(true);
    });

    it('keeps only the latest result that had to wait', async () => {
      const app = await openPractice();
      control('[data-action="open-practice-settings"]').click();
      const first = takeOf({ id: 'first' }, [{ fromSec: 1, deviation: 90 }]);

      showTake(app, first);
      showTake(app, takeOf({ id: 'second' }));
      control('[data-sheet="practice-settings"] [data-action="close-sheet"]').click();

      expect(text('[data-review-headline]')).toBe('벗어난 곳 3곳');
      control('[data-sheet="take-review"] [data-action="close-sheet"]').click();
      expect(layer()).toBeNull();
    });

    it('opens a second result after the first one is closed', async () => {
      const app = await openPractice();
      showTake(app, takeOf({ id: 'first' }, [{ fromSec: 1, deviation: 90 }]));
      showTake(app, takeOf({ id: 'second' }));
      expect(text('[data-review-headline]')).toBe('벗어난 곳 1곳');

      control('[data-sheet="take-review"] [data-action="close-sheet"]').click();

      expect(text('[data-review-headline]')).toBe('벗어난 곳 3곳');
    });

    it('shows nothing for a result that arrives after Practice was left, and drops one that waited when Practice is left', async () => {
      const app = await openPractice();
      control('[data-action="open-practice-settings"]').click();
      showTake(app);
      control('[data-sheet="practice-settings"] [data-action="close-sheet"]').click();
      control('[data-sheet="take-review"] [data-action="close-sheet"]').click();
      control('[data-action="open-library"]').click();
      await vi.waitFor(() => expect(root.querySelector('[data-view="practice"]')).toBeNull());

      showTake(app);

      expect(layer()).toBeNull();
      root.querySelector<HTMLButtonElement>('[data-action="open-template"][data-template-id="song-1"]')?.click();
      await vi.waitFor(() => expect(root.querySelector('[data-view="practice"]')).not.toBeNull());
      expect(layer()).toBeNull();
    });

    it('drops a result that waited behind a sheet when Practice is left from there', async () => {
      const app = await openPractice();
      control('[data-action="open-practice-settings"]').click();
      showTake(app);
      app.navigate('home');
      await vi.waitFor(() => expect(root.querySelector('[data-view="practice"]')).toBeNull());
      root.querySelector<HTMLButtonElement>('[data-action="open-template"][data-template-id="song-1"]')?.click();
      await vi.waitFor(() => expect(root.querySelector('[data-view="practice"]')).not.toBeNull());

      expect(layer()).toBeNull();
      // Nothing waits any more: a sheet opened and closed in the new visit brings no old result up.
      control('[data-action="open-practice-settings"]').click();
      control('[data-sheet="practice-settings"] [data-action="close-sheet"]').click();
      expect(layer()).toBeNull();
    });
  });

  describe('the audio from a spot', () => {
    it('plays the take from half a second before the spot, shows the stop state and moves the playhead line', async () => {
      const app = await openPractice();
      showTake(app, takeOf({ passStartAudioMs: 250 }));

      control('[data-review-spot][data-spot-index="1"]').click();

      expect(audios).toHaveLength(1);
      expect(audios[0].url).toBe('blob:take-audio');
      expect(audios[0].currentTime).toBeCloseTo(0.25 + 3 - 0.5, 9);
      expect(audios[0].playCalls).toBe(1);
      expect(root.querySelector('[data-review-spot][data-spot-index="1"]')?.getAttribute('data-spot-playing')).toBe('true');
      audios[0].currentTime = 0.25 + 4;
      frames.at(-1)?.();
      const line = control<SVGLineElement>('[data-review-playhead]');
      expect(line.hasAttribute('hidden')).toBe(false);
      const graph = control<SVGElement>('[data-review-graph]');
      const expectedX = Number(graph.dataset.graphLeft) + 0.4 * Number(graph.dataset.graphWidth);
      expect(Number(line.getAttribute('x1'))).toBeCloseTo(expectedX, 1);
    });

    it('stops on the second press, and moves to another spot without starting again', async () => {
      const app = await openPractice();
      showTake(app, takeOf({ passStartAudioMs: 250 }));
      control('[data-review-spot][data-spot-index="0"]').click();

      control('[data-review-spot][data-spot-index="2"]').click();
      expect(audios).toHaveLength(1);
      expect(audios[0].playCalls).toBe(1);
      expect(audios[0].currentTime).toBeCloseTo(0.25 + 5 - 0.5, 9);

      control('[data-review-spot][data-spot-index="2"]').click();
      expect(audios[0].pauseCalls).toBe(1);
      expect(root.querySelector('[data-review-spot][data-spot-index="2"]')?.getAttribute('data-spot-playing')).toBe('false');
      expect(control<SVGLineElement>('[data-review-playhead]').hasAttribute('hidden')).toBe(true);
    });

    it('keeps playing through a language change', async () => {
      const app = await openPractice();
      showTake(app, takeOf({ passStartAudioMs: 250 }));
      control('[data-review-spot][data-spot-index="0"]').click();

      app.setLanguagePreference('en');

      expect(root.querySelector('[data-review-spot][data-spot-index="0"]')?.getAttribute('data-spot-playing')).toBe('true');
      expect(audios).toHaveLength(1);
      expect(audios[0].pauseCalls).toBe(0);
    });

    it('stops and gives the address back when the sheet is closed, and stops when Practice is left', async () => {
      const app = await openPractice();
      showTake(app, takeOf({ passStartAudioMs: 250 }));
      control('[data-review-spot][data-spot-index="0"]').click();

      control('[data-sheet="take-review"] [data-action="close-sheet"]').click();
      expect(audios[0].pauseCalls).toBe(1);
      expect(revoked).toEqual(['blob:take-audio']);

      showTake(app, takeOf({ id: 'again', passStartAudioMs: 250 }));
      control('[data-review-spot][data-spot-index="0"]').click();
      app.navigate('home');
      await vi.waitFor(() => expect(root.querySelector('[data-view="practice"]')).toBeNull());
      expect(audios[1].pauseCalls).toBe(1);
      expect(revoked).toHaveLength(2);
    });

    it('stops when the app goes to the background', async () => {
      const app = await openPractice();
      showTake(app, takeOf({ passStartAudioMs: 250 }));
      control('[data-review-spot][data-spot-index="0"]').click();
      expect(audios[0].pauseCalls).toBe(0);

      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      try {
        document.dispatchEvent(new Event('visibilitychange'));
      } finally {
        Reflect.deleteProperty(document, 'visibilityState');
      }

      expect(audios[0].pauseCalls).toBe(1);
      expect(control('[data-review-spot][data-spot-index="0"]').dataset.spotPlaying).toBe('false');
      expect(isOpen()).toBe(true);
    });

    it('plays a camera take as audio only, with no video in the sheet', async () => {
      const app = await openPractice();
      showTake(app, takeOf({ passStartAudioMs: 250 }), undefined, true);

      control('[data-review-spot][data-spot-index="0"]').click();

      expect(audios).toHaveLength(1);
      expect(root.querySelector('[data-sheet="take-review"] video')).toBeNull();
    });

    it('only selects the spot when the take does not know when its pass began', async () => {
      const app = await openPractice();
      showTake(app, takeOf({ passStartAudioMs: null }));
      expect(root.querySelector('[data-spot-play]')).toBeNull();

      control('[data-review-spot][data-spot-index="1"]').click();

      expect(audios).toHaveLength(0);
      expect(root.querySelector('[data-review-spot][data-spot-index="1"]')?.getAttribute('aria-current')).toBe('true');
    });
  });

  describe('the buttons of the sheet', () => {
    const readyMicrophone = (): Promise<void> => vi.waitFor(() => expect(control('[data-action="toggle-recording"]').disabled).toBe(false));

    it('sing again closes the sheet, arms a take without the first-recording question and starts the pass only once it is armed', async () => {
      const events: string[] = [];
      let arm: (state: 'armed') => void = () => undefined;
      const armed = new Promise<'armed'>((resolve) => {
        arm = resolve;
      });
      const onToggleRecording = vi.fn(() => {
        events.push('record');
        return armed;
      });
      const onTogglePlayback = vi.fn(async () => {
        events.push('play');
        return 'playing' as const;
      });
      const app = await openPractice({ onToggleRecording, onTogglePlayback });
      await readyMicrophone();
      showTake(app);

      control('[data-action="review-sing-again"]').click();

      expect(layer()).toBeNull();
      expect(root.querySelector('[data-action="confirm-start-recording"]')).toBeNull();
      expect(onToggleRecording).toHaveBeenCalledOnce();
      expect(onTogglePlayback).not.toHaveBeenCalled();
      arm('armed');
      await vi.waitFor(() => expect(onTogglePlayback).toHaveBeenCalledOnce());
      expect(events).toEqual(['record', 'play']);
    });

    it('arms a section take whatever the whole-song switch says', async () => {
      const onToggleRecording = vi.fn(async () => 'armed' as const);
      const app = await openPractice({ onToggleRecording, onTogglePlayback: async () => 'playing' as const, wholeSongRecording: true });
      await readyMicrophone();
      showTake(app);

      control('[data-action="review-sing-again"]').click();

      await vi.waitFor(() => expect(onToggleRecording).toHaveBeenCalledOnce());
      expect(onToggleRecording).toHaveBeenCalledWith(expect.anything(), { wholeSong: false });
    });

    it('only arms the take when the practice is already playing, and does not press play (a press would pause it)', async () => {
      const onToggleRecording = vi.fn(async () => 'armed' as const);
      const onTogglePlayback = vi.fn(async () => 'paused' as const);
      const app = await openPractice({ onToggleRecording, onTogglePlayback });
      await readyMicrophone();
      showTake(app);
      app.setPlaybackState('playing');

      control('[data-action="review-sing-again"]').click();

      await vi.waitFor(() => expect(onToggleRecording).toHaveBeenCalledOnce());
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(onTogglePlayback).not.toHaveBeenCalled();
    });

    it('arms a section take from the first-recording question of sing again whatever the whole-song switch says', async () => {
      const onToggleRecording = vi.fn(async () => 'armed' as const);
      const onTogglePlayback = vi.fn(async () => 'playing' as const);
      const app = await openPractice({ onToggleRecording, onTogglePlayback, wholeSongRecording: true });
      await readyMicrophone();
      showTake(app);
      app.setPlaybackState('playing');

      control('[data-action="review-sing-again"]').click();

      await vi.waitFor(() => expect(onToggleRecording).toHaveBeenCalledWith(expect.anything(), { wholeSong: false }));
      expect(onTogglePlayback).not.toHaveBeenCalled();
    });

    it('does not start the pass when the take could not be armed', async () => {
      const onToggleRecording = vi.fn(async () => false);
      const onTogglePlayback = vi.fn(async () => 'playing' as const);
      const app = await openPractice({ onToggleRecording, onTogglePlayback });
      await readyMicrophone();
      showTake(app);

      control('[data-action="review-sing-again"]').click();

      await vi.waitFor(() => expect(onToggleRecording).toHaveBeenCalledOnce());
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(onTogglePlayback).not.toHaveBeenCalled();
    });

    it('only closes the sheet while the microphone is not ready', async () => {
      const onToggleRecording = vi.fn(async () => 'armed' as const);
      const onTogglePlayback = vi.fn(async () => 'playing' as const);
      const app = await openPractice({ onToggleRecording, onTogglePlayback, onStartPitchMonitor: () => new Promise<void>(() => undefined) });
      showTake(app);

      control('[data-action="review-sing-again"]').click();

      expect(layer()).toBeNull();
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(onToggleRecording).not.toHaveBeenCalled();
      expect(onTogglePlayback).not.toHaveBeenCalled();
    });

    it('only closes the sheet while another take is waiting or being recorded', async () => {
      const onToggleRecording = vi.fn(async () => 'armed' as const);
      const onTogglePlayback = vi.fn(async () => 'playing' as const);
      const app = await openPractice({ onToggleRecording, onTogglePlayback });
      await readyMicrophone();
      app.setRecordingState('armed');
      showTake(app);

      control('[data-action="review-sing-again"]').click();

      expect(layer()).toBeNull();
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(onToggleRecording).not.toHaveBeenCalled();
      expect(onTogglePlayback).not.toHaveBeenCalled();
    });

    it('shows only sing again when no spot is off pitch, and the practice button for the chosen spot otherwise', async () => {
      const app = await openPractice();
      showTake(app, takeOf({}, []));

      expect(root.querySelector('[data-action="review-sing-again"]')).not.toBeNull();
      expect(root.querySelector('[data-action="review-practice-spot"]')).toBeNull();
      control('[data-sheet="take-review"] [data-action="close-sheet"]').click();

      showTake(app);
      control('[data-review-spot][data-spot-index="2"]').click();
      expect(text('[data-action="review-practice-spot"]')).toBe(takeReviewCopy('ko').practiceSpot('0:05'));
    });

    it('shows only sing again for a take without a reference and for one with too little voice', async () => {
      const app = await openPractice();
      const noReference = new TakeRig({ reference: [] });
      noReference.sing(A + 1, A + 6, 60, 0).mark(A + 6);
      showTake(app, noReference.take());
      expect(root.querySelector('[data-review-no-reference]')).not.toBeNull();
      expect(root.querySelectorAll('[data-review-actions] button')).toHaveLength(1);
      control('[data-sheet="take-review"] [data-action="close-sheet"]').click();

      const shortVoice = new TakeRig({});
      shortVoice.sing(A + 1, A + 1.5, 60, 0).mark(A + 1.5);
      showTake(app, shortVoice.take());
      expect(root.querySelector('[data-review-short-voice]')).not.toBeNull();
      expect(root.querySelectorAll('[data-review-actions] button')).toHaveLength(1);
      expect(root.querySelector('[data-action="review-sing-again"]')).not.toBeNull();
    });
  });
});
