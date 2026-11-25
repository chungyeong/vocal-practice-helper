// @vitest-environment jsdom

import { renderApp as renderProductionApp, type LocalPracticeApp, type RenderAppOptions } from '../../src/ui/app';
import { builtinWarmupName, shareCopy, takeShareCopy, type AppLocale } from '../../src/i18n/catalog';
import type { SavedSection } from '../../src/domain/sections';
import type { ShareOutcome, ShareRequest } from '../../src/share/share-port';
import type { TakeVideoInput } from '../../src/share/take-video';
import { BUILTIN_WARMUP_ID } from '../../src/practice/warmup-template';
import { formatReviewTime, type ReviewTake } from '../../src/practice/take-review';
import { FREE_TAKE, type LocalRecording, type PracticeTemplate } from '../../src/storage/local-store';
import type { ReviewAudio } from '../../src/ui/take-review-controller';
import { recordingFor, TakeRig } from '../practice/fixtures/take-review-rig';

// redesign-2026-11.md §6 "공유 개정", take video (12, S2): the share button of a take on the result sheet, the past take full
// screen and the result pages; the making of the video (one at a time), its progress in place, the outcomes and leaving.
const A = 10;
const B = 20;
const SONG_SEC = 120;
const CHORUS: SavedSection = { id: 's-1', name: '후렴', startSec: A, endSec: B, memo: '' };
const SPOTS = [{ fromSec: 1, deviation: -90 }, { fromSec: 3, deviation: 100 }];

function createTemplate(overrides: Partial<PracticeTemplate> = {}): PracticeTemplate {
  return {
    id: 'song-1',
    name: 'Chorus',
    type: 'song',
    source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: SONG_SEC, sizeBytes: 10, decodeStatus: 'ready', blobKey: 'song-1:source', waveformPeaks: [0.3, 0.6] },
    segment: { startSec: 30, endSec: 50, sourceDurationSec: SONG_SEC },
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

function takeOf(startSec = A, endSec = B, id = 'take-1'): ReviewTake {
  const rig = new TakeRig({ startSec, endSec, id });
  for (const spot of SPOTS) {
    rig.sing(startSec + spot.fromSec, startSec + spot.fromSec + 1, 60, spot.deviation).mark(startSec + spot.fromSec + 1);
  }
  return rig.sing(startSec + 5, startSec + 6, 60, 0).mark(startSec + 6).take();
}

interface RecordingChange {
  durationMs?: number;
  isFinal?: boolean;
  hasVideo?: boolean;
}

function sectionRecording(take: ReviewTake, change: RecordingChange = {}): LocalRecording {
  const recording = recordingFor(take, change.hasVideo ?? false);
  return { ...recording, durationMs: change.durationMs ?? recording.durationMs, isFinal: change.isFinal ?? true };
}

function freeRecording(change: RecordingChange = {}, templateId: string | null = null): LocalRecording {
  return { ...sectionRecording(takeOf(), change), templateId, take: { ...FREE_TAKE, reference: [] } };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

const REQUEST: ShareRequest = { file: new Blob(['video']), fileName: 'vocal-drill-take.mp4', mimeType: 'video/mp4', text: 'text', title: 'Vocal Drill' };
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

class FakeAudio implements ReviewAudio {
  currentTime = 0;
  playCalls = 0;
  pauseCalls = 0;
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

interface Making {
  input: TakeVideoInput;
  signal: AbortSignal;
  progress: (percent: number) => void;
  made: ReturnType<typeof deferred<ShareRequest>>;
}

type Surface = 'sheet' | 'screen' | 'page';
const SCOPE: Record<Surface, string> = { sheet: '[data-sheet="take-review"]', screen: '[data-take-review-screen]', page: '.result-page' };

describe('sharing a take as a video (redesign share revision, take video)', () => {
  let root: HTMLDivElement;
  let apps: LocalPracticeApp[] = [];
  let audios: FakeAudio[] = [];
  let makings: Making[] = [];
  let shares: { request: ShareRequest; signal: AbortSignal; done: ReturnType<typeof deferred<ShareOutcome>> }[] = [];
  let rejectOnAbort = true;
  let making: boolean[] = [];

  beforeEach(() => {
    root = document.createElement('div');
    document.body.append(root);
    vi.stubGlobal('scrollTo', vi.fn());
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    let urls = 0;
    URL.createObjectURL = vi.fn(() => `blob:take-${(urls += 1)}`);
    URL.revokeObjectURL = vi.fn();
    rejectOnAbort = true;
  });

  afterEach(async () => {
    apps.forEach((app) => app.destroy());
    // A destroyed app stops its video; the renderer's rejection arrives a moment later and must not land in the next test.
    await settle();
    apps = [];
    audios = [];
    makings = [];
    shares = [];
    making = [];
    root.remove();
    vi.unstubAllGlobals();
  });

  const shareOptions = (): RenderAppOptions => ({
    onPrepareTakeShare: (input, { signal, onProgress }) => {
      const made = deferred<ShareRequest>();
      makings.push({ input, signal, progress: onProgress, made });
      if (rejectOnAbort) {
        signal.addEventListener('abort', () => made.reject(new DOMException('stopped', 'AbortError')));
      }
      return made.promise;
    },
    onShareTake: (request, signal) => {
      const done = deferred<ShareOutcome>();
      shares.push({ request, signal, done });
      return done.promise;
    },
    onTakeShareMaking: (isMaking) => {
      making.push(isMaking);
    }
  });

  const view = () => root.querySelector('[data-view]')?.getAttribute('data-view');
  const control = <T extends Element = HTMLButtonElement>(selector: string) => {
    const element = root.querySelector<T>(selector);
    if (!element) {
      throw new Error(`nothing matches ${selector}`);
    }
    return element;
  };
  const text = (selector: string) => root.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? null;
  const shareButton = (surface: Surface) => root.querySelector<HTMLButtonElement>(`${SCOPE[surface]} [data-action="take-share"]`);
  const press = (surface: Surface) => control(`${SCOPE[surface]} [data-action="take-share"]`).click();
  const status = () => text('[data-take-share-status]');
  const progressText = () => text('[data-take-share-progress]');
  const cancel = () => control('[data-action="take-share-cancel"]').click();

  function renderApp(options: RenderAppOptions = {}, locale: AppLocale = 'ko'): LocalPracticeApp {
    const app = renderProductionApp(root, {
      locale,
      languagePreference: locale,
      onStartPitchMonitor: () => undefined,
      createReviewAudio: () => {
        const audio = new FakeAudio();
        audios.push(audio);
        return audio;
      },
      ...options
    });
    apps.push(app);
    return app;
  }

  /** Opens the surface with the recording; the options hold the share handlers unless a test passes its own. */
  async function open(surface: Surface, recording: LocalRecording, options: RenderAppOptions = {}, template = createTemplate(), locale: AppLocale = 'ko', songTakes: ReviewTake[] = []): Promise<LocalPracticeApp> {
    const all: RenderAppOptions = { onOpenTemplate: async () => template, ...shareOptions(), ...options };
    if (surface === 'sheet') {
      const app = renderApp(all, locale);
      app.setTemplates([template]);
      control('[data-action="open-template"][data-template-id="song-1"]').click();
      await vi.waitFor(() => expect(view()).toBe('practice'));
      app.showTakeReview({ recording, songTakes });
      return app;
    }
    if (surface === 'screen') {
      const app = renderApp({
        onListRecordings: async () => [{ id: recording.id, templateId: recording.templateId, templateName: 'Chorus', hasVideo: recording.hasVideo, durationMs: recording.durationMs, sizeBytes: 10, createdAt: recording.createdAt }],
        onOpenSavedRecording: async () => recording,
        onReadSongTakes: async () => songTakes,
        onReadTakeContext: async () => ({ name: template.name, sections: template.sections ?? [], durationSec: SONG_SEC }),
        ...all
      }, locale);
      app.setTemplates([template]);
      control('[data-action="open-settings"]').click();
      await vi.waitFor(() => expect(root.querySelector('[data-action="open-saved-recording"]')).not.toBeNull());
      control('[data-action="open-saved-recording"]').click();
      await vi.waitFor(() => expect(view()).toBe('take-review'));
      return app;
    }
    const app = renderApp(all, locale);
    app.setTemplates([template]);
    app.showRecording(recording);
    expect(view()).toMatch(/^result-/);
    return app;
  }

  /** Destroys the apps of the test so far and empties the page, to open a second surface in the same test. */
  const cleanUp = () => {
    apps.forEach((app) => app.destroy());
    apps = [];
    audios = [];
    makings = [];
    shares = [];
    making = [];
    root.replaceChildren();
  };

  describe('the button', () => {
    it.each<Surface>(['sheet', 'screen', 'page'])('is the secondary share button on the %s', async (surface) => {
      const recording = surface === 'page' ? freeRecording() : sectionRecording(takeOf());
      await open(surface, recording);

      const button = shareButton(surface);
      expect(button).not.toBeNull();
      expect(button?.textContent).toBe(shareCopy('ko').shareAction);
      expect(button?.classList.contains('button-secondary')).toBe(true);
      expect(button?.disabled).toBe(false);
      expect(root.querySelectorAll('[data-action="take-share"]')).toHaveLength(1);
    });

    it.each<Surface>(['sheet', 'screen', 'page'])('is absent on the %s for a take that is not final, which is also how a take recovered from an interruption is marked', async (surface) => {
      const recording = surface === 'page' ? freeRecording({ isFinal: false }) : sectionRecording(takeOf(), { isFinal: false });
      await open(surface, recording);

      expect(root.querySelector('[data-action="take-share"]')).toBeNull();
      expect(root.querySelector('[data-take-share]')).toBeNull();
    });

    it.each<Surface>(['sheet', 'screen', 'page'])('is absent on the %s without a share handler', async (surface) => {
      const recording = surface === 'page' ? freeRecording() : sectionRecording(takeOf());
      await open(surface, recording, { onShareTake: undefined });

      expect(root.querySelector('[data-action="take-share"]')).toBeNull();
    });

    it.each<Surface>(['sheet', 'screen'])('is on the %s of a take with too little voice, below the reason', async (surface) => {
      const short = new TakeRig({ id: 'short', startSec: A, endSec: B }).sing(A + 1, A + 1.4, 60, 0).mark(A + 1.5).take();
      await open(surface, sectionRecording(short));

      expect(root.querySelector(`${SCOPE[surface]} [data-review-short-voice]`)).not.toBeNull();
      expect(root.querySelectorAll('[data-action="take-share"]')).toHaveLength(1);
      expect(shareButton(surface)?.textContent).toBe(shareCopy('ko').shareAction);
      expect(shareButton(surface)?.disabled).toBe(false);
    });

    it('shows on the result page of a take with video and without', async () => {
      await open('page', freeRecording({ hasVideo: true }));
      expect(root.querySelector('video[data-local-media]')).not.toBeNull();
      expect(shareButton('page')).not.toBeNull();
    });
  });

  describe('the title and the subtitle the video is made with', () => {
    async function inputOf(surface: Surface, recording: LocalRecording, options: RenderAppOptions = {}, template = createTemplate(), locale: AppLocale = 'ko'): Promise<TakeVideoInput> {
      await open(surface, recording, options, template, locale);
      press(surface);
      expect(makings).toHaveLength(1);
      return makings[0].input;
    }

    it.each<Surface>(['sheet', 'screen'])('on the %s are the song and the name of the saved section', async (surface) => {
      const recording = sectionRecording(takeOf());
      const input = await inputOf(surface, recording);

      expect(input).toMatchObject({ title: 'Chorus', subtitle: '후렴', locale: 'ko' });
      expect(input.recording).toBe(recording);
    });

    it.each<Surface>(['sheet', 'screen'])('on the %s are the song and the A–B times of an unnamed section, as the result writes them', async (surface) => {
      const input = await inputOf(surface, sectionRecording(takeOf(12, 25)), {}, createTemplate({ sections: [] }));

      expect(input.title).toBe('Chorus');
      expect(input.subtitle).toBe(`${formatReviewTime(12)}–${formatReviewTime(25)}`);
    });

    it.each<Surface>(['sheet', 'screen'])('on the %s have no second line for the whole song, even for a saved section that covers it', async (surface) => {
      const whole: SavedSection = { id: 's-all', name: 'All', startSec: 0, endSec: SONG_SEC, memo: '' };
      const input = await inputOf(surface, sectionRecording(takeOf(0, SONG_SEC)), {}, createTemplate({ sections: [whole] }));

      expect(input).toMatchObject({ title: 'Chorus', subtitle: null });
    });

    it.each<Surface>(['sheet', 'screen'])('on the %s tolerate a section that ends 0.3 s before the song ends (B = length − 0.3 has no second line)', async (surface) => {
      const input = await inputOf(surface, sectionRecording(takeOf(0, SONG_SEC - 0.3)), {}, createTemplate({ sections: [] }));

      expect(input.subtitle).toBeNull();
    });

    it.each<Surface>(['sheet', 'screen'])('on the %s give a second line for a section that starts at 30 s and ends with the song', async (surface) => {
      const input = await inputOf(surface, sectionRecording(takeOf(30, SONG_SEC)), {}, createTemplate({ sections: [] }));

      expect(input.subtitle).toBe(`${formatReviewTime(30)}–${formatReviewTime(SONG_SEC)}`);
    });

    it.each<Surface>(['sheet', 'screen'])('on the %s have no second line at A = 0.05 s and a second line at A = 0.06 s, B being the song end', async (surface) => {
      const edge = await inputOf(surface, sectionRecording(takeOf(0.05, SONG_SEC)), {}, createTemplate({ sections: [] }));
      expect(edge.subtitle).toBeNull();

      cleanUp();
      const past = await inputOf(surface, sectionRecording(takeOf(0.06, SONG_SEC)), {}, createTemplate({ sections: [] }));
      expect(past.subtitle).toBe(`${formatReviewTime(0.06)}–${formatReviewTime(SONG_SEC)}`);
    });

    it.each<Surface>(['sheet', 'screen'])('on the %s have no second line at B = length − 0.5 s and a second line at B = length − 0.51 s, A being 0', async (surface) => {
      const edge = await inputOf(surface, sectionRecording(takeOf(0, SONG_SEC - 0.5)), {}, createTemplate({ sections: [] }));
      expect(edge.subtitle).toBeNull();

      cleanUp();
      const short = await inputOf(surface, sectionRecording(takeOf(0, SONG_SEC - 0.51)), {}, createTemplate({ sections: [] }));
      expect(short.subtitle).toBe(`${formatReviewTime(0)}–${formatReviewTime(SONG_SEC - 0.51)}`);
    });

    it.each<Surface>(['sheet', 'screen'])('on the %s give a second line for a section that ends 1 s before the song ends (B = length − 1)', async (surface) => {
      const input = await inputOf(surface, sectionRecording(takeOf(0, SONG_SEC - 1)), {}, createTemplate({ sections: [] }));

      expect(input.subtitle).toBe(`${formatReviewTime(0)}–${formatReviewTime(SONG_SEC - 1)}`);
    });

    it('on the full screen of a take whose song is gone are no lines at all', async () => {
      const input = await inputOf('screen', sectionRecording(takeOf()), { onReadTakeContext: async () => null });

      expect(input).toMatchObject({ title: '', subtitle: null });
    });

    it.each<[AppLocale]>([['ko'], ['en']])('on the result page of a take sung without a song is the free-singing name in %s, with no second line', async (locale) => {
      const input = await inputOf('page', freeRecording(), {}, createTemplate(), locale);

      expect(input.title).toBe(takeShareCopy(locale).freeSingingTitle);
      expect(input.subtitle).toBeNull();
      expect(input.locale).toBe(locale);
    });

    it('on the result page of a warm-up take is the name of the warm-up', async () => {
      const input = await inputOf('page', freeRecording({}, BUILTIN_WARMUP_ID), {}, createTemplate({ id: BUILTIN_WARMUP_ID, type: 'warmup', name: 'stored name' }), 'en');

      expect(input.title).toBe(builtinWarmupName('en'));
      expect(input.subtitle).toBeNull();
    });

    it('on the result page of a YouTube take whose length was not known (a free take with a song id) is the name of the song', async () => {
      const input = await inputOf('page', freeRecording({}, 'song-1'));

      expect(input).toMatchObject({ title: 'Chorus', subtitle: null });
    });

    it('on the result page of an old whole-song take is the name of the song', async () => {
      const take = takeOf();
      const whole = { ...sectionRecording(take), take: { ...take.take, mode: 'whole' as const, section: null } };
      const input = await inputOf('page', whole);

      expect(input).toMatchObject({ title: 'Chorus', subtitle: null });
    });

    it('on the result page of a section take that cannot be reviewed because its song is gone is the free-singing name', async () => {
      const input = await inputOf('page', sectionRecording(takeOf()), {}, createTemplate({ id: 'other-song' }));

      expect(input.title).toBe(takeShareCopy('ko').freeSingingTitle);
      expect(input.subtitle).toBeNull();
    });
  });

  describe('making the video', () => {
    it('shows the progress and a cancel button in the place of the button, and moves the percent in place', async () => {
      await open('sheet', sectionRecording(takeOf()));
      const block = control('[data-take-share]');

      press('sheet');
      expect(block.dataset.takeSharePhase).toBe('making');
      expect(shareButton('sheet')?.hidden).toBe(true);
      expect(root.querySelector<HTMLElement>('[data-take-share-making]')?.hidden).toBe(false);
      expect(progressText()).toBe(takeShareCopy('ko').making(0));
      expect(control('[data-action="take-share-cancel"]').textContent).toBe(takeShareCopy('ko').cancel);

      const progress = control('[data-take-share-progress]');
      const records: MutationRecord[] = [];
      const watch = new MutationObserver((batch) => records.push(...batch));
      watch.observe(root, { childList: true, subtree: true });
      makings[0].progress(37);
      await settle();
      watch.disconnect();

      expect(progressText()).toBe(takeShareCopy('ko').making(37));
      expect(control('[data-take-share-progress]')).toBe(progress);
      expect(control('[data-take-share]')).toBe(block);
      expect(records.every((record) => record.type === 'characterData' || record.target === progress)).toBe(true);
    });

    it('keeps the video element of a result page the same one across progress updates', async () => {
      await open('page', freeRecording({ hasVideo: true }));
      const video = control('video[data-local-media]');
      press('page');

      for (const percent of [1, 20, 55, 99]) {
        makings[0].progress(percent);
        expect(progressText()).toBe(takeShareCopy('ko').making(percent));
        expect(root.querySelector('video[data-local-media]')).toBe(video);
      }
      expect(root.contains(video)).toBe(true);
    });

    it.each<Surface>(['sheet', 'screen', 'page'])('keeps the state of the %s when it is drawn again', async (surface) => {
      const app = await open(surface, surface === 'page' ? freeRecording() : sectionRecording(takeOf()));
      press(surface);
      makings[0].progress(40);

      app.setLanguagePreference('en');

      expect(control('[data-take-share]').dataset.takeSharePhase).toBe('making');
      expect(control('[data-take-share-making]').hasAttribute('hidden')).toBe(false);
      expect(control('[data-take-share-progress]').closest('[hidden]')).toBeNull();
      expect(progressText()).toBe(takeShareCopy('en').making(40));
      expect(control('[data-action="take-share-cancel"]').textContent).toBe(takeShareCopy('en').cancel);
      expect(shareButton(surface)?.hidden).toBe(true);
    });

    it('tells main.ts that a video is made from the press until it is done', async () => {
      await open('page', freeRecording());
      expect(making).toEqual([]);

      press('page');
      expect(making).toEqual([true]);

      makings[0].made.resolve(REQUEST);
      await settle();
      expect(making).toEqual([true, false]);
    });

    it('makes one video for a double press', async () => {
      await open('page', freeRecording());

      press('page');
      press('page');
      control('[data-action="take-share"]').click();

      expect(makings).toHaveLength(1);
      expect(making).toEqual([true]);
    });

    it('makes no second video from another surface while the first is made, also when its renderer is still winding down', async () => {
      rejectOnAbort = false;
      const app = await open('sheet', sectionRecording(takeOf()));
      press('sheet');
      expect(makings).toHaveLength(1);

      app.showRecording(freeRecording());
      expect(view()).toMatch(/^result-/);
      press('page');
      expect(makings).toHaveLength(1);
      expect(makings[0].signal.aborted).toBe(true);

      makings[0].made.reject(new DOMException('stopped', 'AbortError'));
      await settle();
      expect(making).toEqual([true, false]);
      press('page');
      expect(makings).toHaveLength(2);
    });

    it('pauses the take spots of the sheet that were being heard', async () => {
      await open('sheet', sectionRecording(takeOf()));
      control('[data-review-spot][data-spot-index="0"]').click();
      expect(audios).toHaveLength(1);
      expect(audios[0].playCalls).toBe(1);

      press('sheet');

      expect(audios[0].pauseCalls).toBe(1);
      expect(root.querySelector('[data-spot-playing="true"]')).toBeNull();
      expect(control('[data-take-share]').dataset.takeSharePhase).toBe('making');
    });

    it('pauses the spots of the past take screen and its media player', async () => {
      await open('screen', sectionRecording(takeOf()));
      control('[data-review-spot][data-spot-index="0"]').click();
      const media = control<HTMLMediaElement>('[data-local-media]');
      Object.defineProperty(media, 'paused', { configurable: true, value: false });
      media.pause = vi.fn();

      press('screen');

      expect(audios[0].pauseCalls).toBe(1);
      expect(media.pause).toHaveBeenCalledOnce();
    });

    it('pauses the media player of the result page that is playing', async () => {
      await open('page', freeRecording({ hasVideo: true }));
      const media = control<HTMLMediaElement>('[data-local-media]');
      media.pause = vi.fn();
      Object.defineProperty(media, 'paused', { configurable: true, value: false });

      press('page');

      expect(media.pause).toHaveBeenCalledOnce();
    });
  });

  describe('the first minute', () => {
    it.each<Surface>(['sheet', 'screen', 'page'])('is announced on the %s for a take over 60 s only', async (surface) => {
      const make = (durationMs: number) => (surface === 'page' ? freeRecording({ durationMs }) : sectionRecording(takeOf(), { durationMs }));
      const long = await open(surface, make(60_001));
      expect(text('[data-take-share-note]')).toBe(takeShareCopy('ko').firstMinuteOnly);
      long.destroy();
      apps = [];
      root.replaceChildren();

      await open(surface, make(60_000));
      expect(root.querySelector('[data-take-share-note]')).toBeNull();
    });
  });

  describe('stopping without a word', () => {
    it.each<Surface>(['sheet', 'screen', 'page'])('aborts the making on the %s with cancel, shares nothing and shows nothing', async (surface) => {
      await open(surface, surface === 'page' ? freeRecording() : sectionRecording(takeOf()));
      press(surface);

      cancel();
      await settle();

      expect(makings[0].signal.aborted).toBe(true);
      expect(shares).toHaveLength(0);
      expect(status()).toBe('');
      expect(shareButton(surface)?.hidden).toBe(false);
      expect(shareButton(surface)?.disabled).toBe(false);
      expect(root.querySelector<HTMLElement>('[data-take-share-making]')?.hidden).toBe(true);
      expect(making).toEqual([true, false]);
    });

    it('does not share a video that finished after the cancel', async () => {
      rejectOnAbort = false;
      await open('page', freeRecording());
      press('page');
      cancel();

      makings[0].made.resolve(REQUEST);
      await settle();

      expect(shares).toHaveLength(0);
      expect(status()).toBe('');
      expect(making).toEqual([true, false]);
    });

    it('aborts the making when the sheet is closed', async () => {
      await open('sheet', sectionRecording(takeOf()));
      press('sheet');

      control('[data-sheet="take-review"] [data-action="close-sheet"]').click();
      await settle();

      expect(makings[0].signal.aborted).toBe(true);
      expect(shares).toHaveLength(0);
      expect(making).toEqual([true, false]);
    });

    it.each<Surface>(['sheet', 'screen', 'page'])('aborts the making when the app navigates away from the %s', async (surface) => {
      const app = await open(surface, surface === 'page' ? freeRecording() : sectionRecording(takeOf()));
      press(surface);

      app.navigate('home');
      await settle();

      expect(makings[0].signal.aborted).toBe(true);
      expect(shares).toHaveLength(0);
      expect(root.textContent).not.toContain(shareCopy('ko').failed);
    });

    describe('when the comparison with the last take is opened over the surface', () => {
      const EARLIER = () => new TakeRig({ id: 'earlier', createdAt: 500, startSec: A, endSec: B }).sing(A + 1, A + 2.5, 60, 0).mark(A + 2.6).take();
      const comparing = (surface: Surface) => open(surface, sectionRecording(takeOf()), {}, createTemplate(), 'ko', [EARLIER(), takeOf()]);

      it.each<Surface>(['sheet', 'screen'])('ends the making on the %s without a share or a word', async (surface) => {
        await comparing(surface);
        press(surface);
        expect(makings).toHaveLength(1);

        control('[data-action="review-compare"]').click();
        await settle();

        expect(root.querySelector('[data-compare-layer]')).not.toBeNull();
        expect(makings[0].signal.aborted).toBe(true);
        expect(shares).toHaveLength(0);
        expect(making).toEqual([true, false]);
        expect(root.textContent).not.toContain(shareCopy('ko').failed);
        expect(root.textContent).not.toContain(shareCopy('ko').savedVideo);
      });

      it.each<Surface>(['sheet', 'screen'])('shares nothing of a video that was finished after the comparison opened over the %s', async (surface) => {
        rejectOnAbort = false;
        await comparing(surface);
        press(surface);
        control('[data-action="review-compare"]').click();

        makings[0].made.resolve(REQUEST);
        await settle();

        expect(shares).toHaveLength(0);
        expect(making).toEqual([true, false]);
      });

      it('shows the share button of the past take screen as it was before the making once the comparison is closed', async () => {
        await comparing('screen');
        press('screen');
        control('[data-action="review-compare"]').click();
        await settle();

        control('[data-action="close-compare"]').click();

        expect(control('[data-take-share]').dataset.takeSharePhase).toBe('idle');
        expect(shareButton('screen')?.hidden).toBe(false);
        expect(shareButton('screen')?.disabled).toBe(false);
        expect(control('[data-take-share-making]').hidden).toBe(true);
        expect(status()).toBe('');
      });
    });

    it('aborts the share that is open when the surface is left, and shows nothing of it', async () => {
      const app = await open('page', freeRecording());
      press('page');
      makings[0].made.resolve(REQUEST);
      await settle();
      expect(shares).toHaveLength(1);
      expect(shares[0].signal.aborted).toBe(false);

      app.navigate('home');
      shares[0].done.reject(new DOMException('gone', 'AbortError'));
      await settle();

      expect(shares[0].signal.aborted).toBe(true);
      expect(root.textContent).not.toContain(shareCopy('ko').failed);
    });

    it('shows nothing for the AbortError of a renderer that stopped for the background, and the button works again', async () => {
      rejectOnAbort = false;
      await open('page', freeRecording());
      press('page');
      expect(makings[0].signal.aborted).toBe(false);

      makings[0].made.reject(new DOMException('background', 'AbortError'));
      await settle();

      expect(status()).toBe('');
      expect(shareButton('page')?.hidden).toBe(false);
      expect(shareButton('page')?.disabled).toBe(false);
      expect(shares).toHaveLength(0);
      expect(making).toEqual([true, false]);

      press('page');
      expect(makings).toHaveLength(2);
    });
  });

  describe('after the video was made', () => {
    async function made(surface: Surface = 'page') {
      await open(surface, surface === 'page' ? freeRecording() : sectionRecording(takeOf()));
      press(surface);
      makings[0].made.resolve(REQUEST);
      await settle();
    }

    it('hands the request and the signal of the session to the share port, with the button off and "preparing" on it', async () => {
      await made();

      expect(shares).toHaveLength(1);
      expect(shares[0].request).toBe(REQUEST);
      expect(shares[0].signal).toBe(makings[0].signal);
      expect(shareButton('page')?.disabled).toBe(true);
      expect(shareButton('page')?.hidden).toBe(false);
      expect(shareButton('page')?.textContent).toBe(shareCopy('ko').preparing);
      expect(root.querySelector<HTMLElement>('[data-take-share-making]')?.hidden).toBe(true);
    });

    it('takes no press while the share is open', async () => {
      await made();

      press('page');

      expect(makings).toHaveLength(1);
      expect(shares).toHaveLength(1);
    });

    it.each<[string, ShareOutcome, string]>([
      ['shared', 'shared', ''],
      ['cancelled', 'cancelled', ''],
      ['downloaded', 'downloaded', shareCopy('ko').savedVideo]
    ])('writes the right line for %s and goes back to idle', async (_name, outcome, line) => {
      await made();

      shares[0].done.resolve(outcome);
      await settle();

      expect(status()).toBe(line);
      expect(shareButton('page')?.disabled).toBe(false);
      expect(shareButton('page')?.textContent).toBe(shareCopy('ko').shareAction);
    });

    it('writes the failure line on the status line of the sheet for a share that fails, and a second press makes a new video', async () => {
      await made('sheet');

      shares[0].done.reject(new Error('internal detail'));
      await settle();

      expect(status()).toBe(shareCopy('ko').failed);
      expect(root.textContent).not.toContain('internal detail');
      expect(root.querySelector('[data-take-share-status]')?.getAttribute('role')).toBe('status');
      press('sheet');
      expect(makings).toHaveLength(2);
      expect(status()).toBe('');
    });

    it('shows nothing for a share that ends with an AbortError', async () => {
      await made();

      shares[0].done.reject(new DOMException('closed', 'AbortError'));
      await settle();

      expect(status()).toBe('');
      expect(shareButton('page')?.disabled).toBe(false);
    });

    it('shows the failure line of a video that could not be made on the surface it was started on, then presses again', async () => {
      await open('screen', sectionRecording(takeOf()));
      press('screen');

      makings[0].made.reject(new Error('no format'));
      await settle();

      expect(text('[data-take-review-screen] [data-take-share-status]')).toBe(shareCopy('ko').failed);
      expect(shareButton('screen')?.disabled).toBe(false);
      expect(making).toEqual([true, false]);

      press('screen');
      expect(makings).toHaveLength(2);
    });

    it('prepares again for a press after a cancel', async () => {
      await open('page', freeRecording());
      press('page');
      cancel();
      await settle();

      press('page');

      expect(makings).toHaveLength(2);
      expect(makings[1].signal.aborted).toBe(false);
      expect(making).toEqual([true, false, true]);
    });

    it('clears the line when the surface is opened again', async () => {
      const app = await open('page', freeRecording());
      press('page');
      makings[0].made.reject(new Error('no format'));
      await settle();
      expect(status()).toBe(shareCopy('ko').failed);

      app.navigate('home');
      app.showRecording(freeRecording());

      expect(status()).toBe('');
    });
  });
});
