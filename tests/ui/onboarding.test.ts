// @vitest-environment jsdom

import { libraryCopy, onboardingCopy, uiFeedbackMessage, type AppLocale } from '../../src/i18n/catalog';
import type { PracticeTemplate } from '../../src/storage/local-store';
import { renderApp as renderProductionApp, type LocalPracticeApp, type RenderAppOptions } from '../../src/ui/app';

// Redesign 2026-11 §4 "R1-5 구현 기준", 온보딩 (S1): shown once on the first launch (after the web launch gate), three
// steps with a skip and n/3 on each; ② asks for the microphone only when the student allows it and closes it at once;
// ③ starts with My file, the built-in warm-up, free sing or Home, and saves that onboarding was finished. The back
// rules, the busy add-song state on ③ and the failure of the save.

const LOCALES: readonly AppLocale[] = ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'];
const LAUNCH_FRAME = { src: 'https://ads.example.test/frame', sandbox: 'allow-scripts allow-popups', title: '광고' } as const;

function createSong(overrides: Partial<PracticeTemplate> = {}): PracticeTemplate {
  return {
    id: 'song-1',
    name: 'My Song',
    type: 'song',
    source: { name: 'My Song.mp3', mimeType: 'audio/mpeg', durationSec: 180, sizeBytes: 10, decodeStatus: 'ready', blobKey: 'song-1:source' },
    segment: null,
    semitoneShift: 0,
    loopCount: 3,
    restSeconds: 2,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  };
}

function createBuiltinWarmup(): PracticeTemplate {
  return createSong({
    id: 'builtin-warmup',
    name: 'stored name',
    type: 'warmup',
    source: { name: 'app-generated-reference', mimeType: 'application/x-vocal-warmup', durationSec: 30, sizeBytes: 0, decodeStatus: 'ready', blobKey: null },
    warmup: { kind: 'scale', root: 'C3', startNote: 'C3', highestNote: 'C4', stepDegrees: 2, direction: 'up-down', bpm: 80, passes: 3 }
  });
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise<T>((settle, fail) => {
    resolve = settle;
    reject = fail;
  });
  return { promise, resolve: (value) => resolve(value), reject: (error) => reject(error) };
}

async function settle(rounds = 5): Promise<void> {
  for (let round = 0; round < rounds; round += 1) {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  }
}

describe('onboarding (redesign §4 R1-5 S1)', () => {
  let root: HTMLDivElement;
  let apps: LocalPracticeApp[] = [];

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
    vi.restoreAllMocks();
  });

  function mount(options: RenderAppOptions = {}): LocalPracticeApp {
    const app = renderProductionApp(root, {
      locale: 'en',
      languagePreference: 'en',
      onStartPitchMonitor: () => undefined,
      showOnboarding: true,
      onOnboardingCompleted: vi.fn(),
      ...options
    });
    apps.push(app);
    return app;
  }

  const view = () => root.querySelector<HTMLElement>('[data-view]')?.dataset.view;
  const step = () => root.querySelector<HTMLElement>('[data-onboarding-step]')?.dataset.onboardingStep;
  const element = <T extends HTMLElement = HTMLButtonElement>(selector: string): T => {
    const found = root.querySelector<T>(selector);
    if (!found) {
      throw new Error(`nothing matches ${selector}`);
    }
    return found;
  };
  const click = (selector: string) => element(selector).click();
  const back = () => window.dispatchEvent(new CustomEvent('vocaldrill:back'));
  const onboardingMessage = () => root.querySelector('.onboarding-message')?.textContent ?? '';
  const pickFile = (file: File) => {
    const input = element<HTMLInputElement>('input[type="file"][data-song-file-input]');
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const song = new File(['local audio'], 'My Song.mp3', { type: 'audio/mpeg' });
  const toStep3 = () => {
    click('[data-action="onboarding-next"]');
    click('[data-action="onboarding-later"]');
    expect(step()).toBe('3');
  };

  describe('when it shows', () => {
    it('opens on step 1 of 3 with its title, two lines, next and skip, without the tab bar, the gear or Home', () => {
      const onViewChange = vi.fn();
      mount({ onViewChange });
      const copy = onboardingCopy('en');

      expect(view()).toBe('onboarding');
      expect(onViewChange).toHaveBeenCalledExactlyOnceWith('onboarding');
      expect(step()).toBe('1');
      expect(element('[data-onboarding-progress]').textContent).toBe('1/3');
      expect(element('h1').textContent).toBe(copy.valueTitle);
      expect(Array.from(root.querySelectorAll('[data-onboarding-line]'), (line) => line.textContent)).toEqual(copy.valueLines);
      expect(element('[data-action="onboarding-next"]').textContent).toBe(copy.next);
      expect(element('[data-action="onboarding-skip"]').textContent).toBe(copy.skip);
      expect(root.querySelector('[data-tab-bar]')).toBeNull();
      expect(root.querySelector('[data-action="open-settings"]')).toBeNull();
      expect(root.querySelector('[data-home-screen]')).toBeNull();
    });

    it('is not shown when onboarding was finished before', () => {
      mount({ showOnboarding: false });

      expect(view()).toBe('home');
    });

    it('follows the web launch gate', () => {
      const onViewChange = vi.fn();
      mount({ showLaunchGate: true, launchAdFrame: LAUNCH_FRAME, onViewChange });
      expect(view()).toBe('launch');

      click('[data-action="dismiss-launch-gate"]');

      expect(view()).toBe('onboarding');
      expect(onViewChange.mock.calls).toEqual([['launch'], ['onboarding']]);
    });

    it('opens the Android app on onboarding, without the launch gate', () => {
      mount({ platform: 'android', adConsent: 'unknown', showLaunchGate: true, launchAdFrame: LAUNCH_FRAME });

      expect(view()).toBe('onboarding');
    });

    it('shows a skip and the step on every step', () => {
      mount();
      for (const expected of ['1', '2', '3']) {
        expect(step()).toBe(expected);
        expect(element('[data-onboarding-progress]').textContent).toBe(`${expected}/3`);
        expect(root.querySelector('[data-action="onboarding-skip"]')).not.toBeNull();
        if (expected === '1') {
          click('[data-action="onboarding-next"]');
        } else if (expected === '2') {
          click('[data-action="onboarding-later"]');
        }
      }
    });

    it.each(LOCALES)('writes every step in %s', (locale) => {
      mount({ locale, languagePreference: locale });
      const copy = onboardingCopy(locale);
      const library = libraryCopy(locale);
      expect(root.textContent).toContain(copy.valueTitle);
      expect(root.textContent).toContain(copy.skip);

      click('[data-action="onboarding-next"]');
      expect(element('h1').textContent).toBe(copy.microphoneTitle);
      for (const line of [...copy.microphoneReasons, copy.earphoneGuide]) {
        expect(root.textContent).toContain(line);
      }
      expect(element('[data-action="onboarding-allow-microphone"]').textContent).toBe(copy.allowMicrophone);
      expect(element('[data-action="onboarding-later"]').textContent).toBe(copy.later);

      click('[data-action="onboarding-later"]');
      expect(element('h1').textContent).toBe(copy.startTitle);
      expect(element('[data-action="pick-song-file"]').textContent).toBe(library.fileTile);
      expect(element('[data-action="start-builtin-warmup"]').textContent).toBe(library.warmupTile);
      expect(element('[data-action="start-free-sing"]').textContent).toBe(library.freeSingTile);
      expect(element('[data-action="onboarding-home"]').textContent).toBe(copy.homeOption);
      expect(element('[data-onboarding-earphone]').textContent).toBe(copy.earphoneGuide);
    });
  });

  describe('skipping and finishing', () => {
    it.each([1, 2, 3])('skips from step %s to Home and saves that onboarding was finished, once', (from) => {
      const onOnboardingCompleted = vi.fn();
      mount({ onOnboardingCompleted });
      if (from >= 2) {
        click('[data-action="onboarding-next"]');
      }
      if (from === 3) {
        click('[data-action="onboarding-later"]');
      }

      click('[data-action="onboarding-skip"]');

      expect(view()).toBe('home');
      expect(onOnboardingCompleted).toHaveBeenCalledOnce();
    });

    it('never shows onboarding again in this launch once skipped', () => {
      mount();
      click('[data-action="onboarding-skip"]');

      click('[data-action="open-settings"]');
      click('[data-action="open-library"]');
      expect(view()).toBe('home');
      click('[data-action="open-my-songs"]');
      back();

      expect(view()).toBe('home');
      expect(root.querySelector('[data-onboarding]')).toBeNull();
    });

    it('goes Home from step 3 and saves that onboarding was finished', () => {
      const onOnboardingCompleted = vi.fn();
      mount({ onOnboardingCompleted });
      toStep3();

      click('[data-action="onboarding-home"]');

      expect(view()).toBe('home');
      expect(onOnboardingCompleted).toHaveBeenCalledOnce();
    });

    it('opens free sing from step 3, saves the flag, and a later end of Practice goes Home, not back to onboarding', () => {
      const onOnboardingCompleted = vi.fn();
      const onStartFreeSing = vi.fn();
      mount({ onOnboardingCompleted, onStartFreeSing });
      toStep3();

      click('[data-action="start-free-sing"]');

      expect(view()).toBe('practice');
      expect(root.querySelector('[data-practice-kind="free"]')).not.toBeNull();
      expect(onStartFreeSing).toHaveBeenCalledOnce();
      expect(onOnboardingCompleted).toHaveBeenCalledOnce();
    });

    it('goes Home when Practice opened from onboarding is ended', async () => {
      mount({ onLeavePractice: () => true });
      toStep3();
      click('[data-action="start-free-sing"]');

      click('[data-action="open-library"]');
      await settle();

      expect(view()).toBe('home');
    });

    it('opens the built-in warm-up from step 3 once it is ready and saves the flag then', async () => {
      const onOnboardingCompleted = vi.fn();
      const warmup = createDeferred<PracticeTemplate | null>();
      const onStartBuiltinWarmup = vi.fn(() => warmup.promise);
      mount({ onOnboardingCompleted, onStartBuiltinWarmup });
      toStep3();

      click('[data-action="start-builtin-warmup"]');
      expect(view()).toBe('onboarding');
      expect(onOnboardingCompleted).not.toHaveBeenCalled();

      warmup.resolve(createBuiltinWarmup());
      await settle();

      expect(view()).toBe('practice');
      expect(root.querySelector('[data-practice-kind="warmup"]')).not.toBeNull();
      expect(onOnboardingCompleted).toHaveBeenCalledOnce();
    });

    it('stays on step 3 with the reason when the warm-up cannot be opened, and saves nothing', async () => {
      const onOnboardingCompleted = vi.fn();
      mount({ onOnboardingCompleted, onStartBuiltinWarmup: async () => { throw new Error('IndexedDB internal detail'); } });
      toStep3();

      click('[data-action="start-builtin-warmup"]');
      await settle();

      expect(view()).toBe('onboarding');
      expect(step()).toBe('3');
      expect(onboardingMessage()).toBe(uiFeedbackMessage('en', 'warmup-open-failed'));
      expect(onOnboardingCompleted).not.toHaveBeenCalled();
    });

    it('does not open a warm-up still loading once the student skipped', async () => {
      const warmup = createDeferred<PracticeTemplate | null>();
      mount({ onStartBuiltinWarmup: () => warmup.promise });
      toStep3();
      click('[data-action="start-builtin-warmup"]');

      click('[data-action="onboarding-skip"]');
      warmup.resolve(createBuiltinWarmup());
      await settle();

      expect(view()).toBe('home');
    });
  });

  describe('my file on step 3 (the add-song flow of R1-4)', () => {
    it('opens the system file picker and stays on step 3 when no file is picked', () => {
      const onAddSongFile = vi.fn();
      const onOnboardingCompleted = vi.fn();
      mount({ onAddSongFile, onOnboardingCompleted });
      toStep3();
      const opened = vi.spyOn(element<HTMLInputElement>('input[type="file"][data-song-file-input]'), 'click');

      click('[data-action="pick-song-file"]');

      expect(opened).toHaveBeenCalledOnce();
      expect(view()).toBe('onboarding');
      expect(step()).toBe('3');
      expect(onAddSongFile).not.toHaveBeenCalled();
      expect(onOnboardingCompleted).not.toHaveBeenCalled();
    });

    it('takes no press, skip or back while the song is prepared, then opens its Practice and saves the flag', async () => {
      const added = createDeferred<PracticeTemplate | null>();
      const onAddSongFile = vi.fn(() => added.promise);
      const onOnboardingCompleted = vi.fn();
      const onStartFreeSing = vi.fn();
      const onExitRequested = vi.fn();
      mount({ onAddSongFile, onOnboardingCompleted, onStartFreeSing, onExitRequested });
      toStep3();

      pickFile(song);
      expect(onAddSongFile).toHaveBeenCalledExactlyOnceWith(song);
      expect(onboardingMessage()).toBe(uiFeedbackMessage('en', 'song-preparing'));
      const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-onboarding] button'));
      expect(buttons.length).toBeGreaterThan(4);
      expect(buttons.every((button) => button.disabled)).toBe(true);
      // The buttons are disabled; a press dispatched to them still reaches the app, which takes none while busy.
      for (const action of ['onboarding-skip', 'start-free-sing', 'onboarding-home', 'start-builtin-warmup']) {
        element(`[data-action="${action}"]`).dispatchEvent(new MouseEvent('click', { bubbles: true }));
      }
      back();
      pickFile(song);

      expect(view()).toBe('onboarding');
      expect(step()).toBe('3');
      expect(onStartFreeSing).not.toHaveBeenCalled();
      expect(onExitRequested).not.toHaveBeenCalled();
      expect(onAddSongFile).toHaveBeenCalledOnce();
      expect(onOnboardingCompleted).not.toHaveBeenCalled();

      added.resolve(createSong());
      await settle();

      expect(view()).toBe('practice');
      expect(root.querySelector('[data-practice-kind="song"]')).not.toBeNull();
      expect(onOnboardingCompleted).toHaveBeenCalledOnce();
    });

    it('stays on step 3 with the reason when the song cannot be added, saves nothing, and takes the same file again', async () => {
      const onAddSongFile = vi.fn()
        .mockRejectedValueOnce(new Error('IndexedDB internal detail'))
        .mockResolvedValueOnce(createSong());
      const onOnboardingCompleted = vi.fn();
      mount({ onAddSongFile, onOnboardingCompleted });
      toStep3();

      pickFile(song);
      await settle();

      expect(view()).toBe('onboarding');
      expect(step()).toBe('3');
      expect(onboardingMessage()).toBe(uiFeedbackMessage('en', 'source-open-failed'));
      expect(onOnboardingCompleted).not.toHaveBeenCalled();
      expect(Array.from(root.querySelectorAll<HTMLButtonElement>('[data-onboarding] button')).some((button) => button.disabled)).toBe(false);

      pickFile(song);
      await settle();

      expect(onAddSongFile).toHaveBeenCalledTimes(2);
      expect(view()).toBe('practice');
      expect(onOnboardingCompleted).toHaveBeenCalledOnce();
    });
  });

  describe('the microphone on step 2', () => {
    it('asks for the microphone once on allow, keeps the button busy meanwhile, and goes to step 3 when it was given', async () => {
      const answer = createDeferred<boolean>();
      const onRequestMicrophone = vi.fn(() => answer.promise);
      mount({ onRequestMicrophone });
      click('[data-action="onboarding-next"]');
      expect(onRequestMicrophone).not.toHaveBeenCalled();

      click('[data-action="onboarding-allow-microphone"]');
      expect(element('[data-action="onboarding-allow-microphone"]').disabled).toBe(true);
      expect(element('[data-action="onboarding-allow-microphone"]').getAttribute('aria-busy')).toBe('true');
      element('[data-action="onboarding-allow-microphone"]').click();
      expect(onRequestMicrophone).toHaveBeenCalledOnce();
      expect(step()).toBe('2');

      answer.resolve(true);
      await settle();

      expect(step()).toBe('3');
      expect(root.querySelector('[data-onboarding-microphone-denied]')).toBeNull();
    });

    // A disabled button takes no click(), but a press dispatched to it (assistive technology, a synthetic event) still
    // reaches the app while the first request is open.
    it('asks once when a second press reaches the busy allow button', async () => {
      const answer = createDeferred<boolean>();
      const onRequestMicrophone = vi.fn(() => answer.promise);
      mount({ onRequestMicrophone });
      click('[data-action="onboarding-next"]');
      click('[data-action="onboarding-allow-microphone"]');

      element('[data-action="onboarding-allow-microphone"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));

      expect(onRequestMicrophone).toHaveBeenCalledOnce();
      answer.resolve(true);
      await settle();
      expect(step()).toBe('3');
    });

    it.each([
      ['refused', () => Promise.resolve(false)],
      ['failed', () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError'))],
      ['thrown', () => {
        throw new Error('no media devices');
      }]
    ] as const)('goes to step 3 and says it can be allowed in Practice when the request was %s', async (_case, request) => {
      mount({ onRequestMicrophone: request });
      click('[data-action="onboarding-next"]');

      click('[data-action="onboarding-allow-microphone"]');
      await settle();

      expect(step()).toBe('3');
      expect(element('[data-onboarding-microphone-denied]').textContent).toBe(onboardingCopy('en').microphoneDenied);
    });

    it('says the same when the app has no way to ask for the microphone', async () => {
      mount({ onRequestMicrophone: undefined });
      click('[data-action="onboarding-next"]');

      click('[data-action="onboarding-allow-microphone"]');
      await settle();

      expect(step()).toBe('3');
      expect(root.querySelector('[data-onboarding-microphone-denied]')).not.toBeNull();
    });

    it('goes to step 3 without asking on later', () => {
      const onRequestMicrophone = vi.fn(async () => true);
      mount({ onRequestMicrophone });
      click('[data-action="onboarding-next"]');

      click('[data-action="onboarding-later"]');

      expect(step()).toBe('3');
      expect(onRequestMicrophone).not.toHaveBeenCalled();
      expect(root.querySelector('[data-onboarding-microphone-denied]')).toBeNull();
    });

    it.each(['skip', 'back'] as const)('changes nothing when the answer arrives after a %s', async (leave) => {
      const answer = createDeferred<boolean>();
      mount({ onRequestMicrophone: () => answer.promise });
      click('[data-action="onboarding-next"]');
      click('[data-action="onboarding-allow-microphone"]');

      if (leave === 'skip') {
        click('[data-action="onboarding-skip"]');
      } else {
        back();
      }
      answer.resolve(false);
      await settle();

      if (leave === 'skip') {
        expect(view()).toBe('home');
      } else {
        expect(view()).toBe('onboarding');
        expect(step()).toBe('1');
      }
      expect(root.querySelector('[data-onboarding-microphone-denied]')).toBeNull();
    });

    it('asks again on a later visit to step 2 and does not take the earlier answer', async () => {
      const first = createDeferred<boolean>();
      const onRequestMicrophone = vi.fn()
        .mockImplementationOnce(() => first.promise)
        .mockImplementationOnce(async () => true);
      mount({ onRequestMicrophone });
      click('[data-action="onboarding-next"]');
      click('[data-action="onboarding-allow-microphone"]');
      back();
      click('[data-action="onboarding-next"]');

      expect(element('[data-action="onboarding-allow-microphone"]').disabled).toBe(false);
      click('[data-action="onboarding-allow-microphone"]');
      first.resolve(false);
      await settle();

      expect(onRequestMicrophone).toHaveBeenCalledTimes(2);
      expect(step()).toBe('3');
      expect(root.querySelector('[data-onboarding-microphone-denied]')).toBeNull();
    });
  });

  describe('back (Android)', () => {
    it('goes from step 3 to step 2 and from step 2 to step 1, and step 1 asks to go to the background', () => {
      const onExitRequested = vi.fn();
      const onOnboardingCompleted = vi.fn();
      mount({ onExitRequested, onOnboardingCompleted });
      toStep3();

      back();
      expect(step()).toBe('2');
      back();
      expect(step()).toBe('1');
      expect(onExitRequested).not.toHaveBeenCalled();

      back();
      expect(onExitRequested).toHaveBeenCalledOnce();
      expect(view()).toBe('onboarding');
      expect(step()).toBe('1');
      expect(onOnboardingCompleted).not.toHaveBeenCalled();
    });

    it('drops a denied line when the student goes back from step 3', async () => {
      mount({ onRequestMicrophone: async () => false });
      click('[data-action="onboarding-next"]');
      click('[data-action="onboarding-allow-microphone"]');
      await settle();
      expect(root.querySelector('[data-onboarding-microphone-denied]')).not.toBeNull();

      back();
      click('[data-action="onboarding-later"]');

      expect(step()).toBe('3');
      expect(root.querySelector('[data-onboarding-microphone-denied]')).toBeNull();
    });
  });

  describe('a failed save of the finished onboarding', () => {
    it('says the settings were not saved on Home when Home opened', async () => {
      mount({ onOnboardingCompleted: async () => { throw new Error('IndexedDB internal detail'); } });

      click('[data-action="onboarding-skip"]');
      await settle();

      expect(view()).toBe('home');
      expect(root.querySelector('.home-message')?.textContent).toBe(uiFeedbackMessage('en', 'settings-save-failed'));
    });

    // The save is reported where the student is once the warm-up opened, so a save that fails at once is not lost
    // with the onboarding step it would otherwise be said on.
    it('says so on the Practice failure line when the warm-up opened and the save failed at once', async () => {
      mount({
        onStartBuiltinWarmup: async () => createBuiltinWarmup(),
        onOnboardingCompleted: () => { throw new Error('IndexedDB internal detail'); }
      });
      toStep3();

      click('[data-action="start-builtin-warmup"]');
      await settle();

      expect(view()).toBe('practice');
      expect(root.querySelector('.practice-failure[data-practice-failure]')?.textContent).toBe(uiFeedbackMessage('en', 'settings-save-failed'));
    });

    it('says so on the Practice failure line when Practice opened', async () => {
      mount({ onOnboardingCompleted: () => { throw new Error('IndexedDB internal detail'); } });
      toStep3();

      click('[data-action="start-free-sing"]');
      await settle();

      expect(view()).toBe('practice');
      expect(root.querySelector('.practice-failure[data-practice-failure]')?.textContent).toBe(uiFeedbackMessage('en', 'settings-save-failed'));
      expect(root.querySelector('.practice-message')?.textContent).toBe('');
    });
  });

  describe('the web browser history', () => {
    it('leaves no browser history entry on onboarding', () => {
      window.history.replaceState(null, '');
      const length = window.history.length;
      mount({ webBackHistory: true, onRequestMicrophone: async () => true });

      click('[data-action="onboarding-next"]');
      click('[data-action="onboarding-later"]');
      back();
      back();

      expect(window.history.length).toBe(length);
      expect(window.history.state).toBeNull();
    });
  });
});
