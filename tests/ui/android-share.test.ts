// @vitest-environment jsdom

import { onboardingCopy, settingsDataCopy, youtubeCopy } from '../../src/i18n/catalog';
import type { LocalRecording, PracticeTemplate } from '../../src/storage/local-store';
import { renderApp as renderProductionApp, type LocalPracticeApp, type NativeClipboard, type RenderAppOptions } from '../../src/ui/app';

// Redesign 2026-11 §7 "R2-2 구현 기준": a text shared to the Android app opens Home's add-song sheet (S3) with it in the
// link row, checked at once and opened only on the student's Open; at once on Home, My songs, Settings and a Practice
// that does not record, and only once the app is free otherwise (onboarding, the ad choice, a recording, a song being
// prepared, a result, an open in flight). The Android S3 asks the app clipboard whether it holds text without reading
// it, and reads it only on the tap of "복사한 링크로 열기".

const VIDEO = 'dQw4w9WgXcQ';
const LINK = `https://youtu.be/${VIDEO}`;
const COPY = youtubeCopy('ko');

function createTemplate(overrides: Partial<PracticeTemplate> = {}): PracticeTemplate {
  return {
    id: 'song-1',
    name: 'Chorus',
    type: 'song',
    source: { name: 'chorus.mp3', mimeType: 'audio/mpeg', durationSec: 180, sizeBytes: 10, decodeStatus: 'ready', blobKey: 'song-1:source' },
    segment: null,
    semitoneShift: 0,
    loopCount: 3,
    restSeconds: 2,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  };
}

function youtubeSong(id = 'yt-1', videoId = VIDEO): PracticeTemplate {
  return createTemplate({ id, name: 'YouTube 영상', source: { kind: 'youtube', videoId, title: '', durationSec: 0, blobKey: null } });
}

function createRecording(overrides: Partial<LocalRecording> = {}): LocalRecording {
  return {
    id: 'take-1',
    templateId: 'song-1',
    mimeType: 'audio/webm',
    hasVideo: false,
    width: null,
    height: null,
    frameRate: null,
    audioBitrate: 128_000,
    durationMs: 65_000,
    createdAt: 1,
    isFinal: true,
    blob: new Blob(['take'], { type: 'audio/webm' }),
    pitchSamples: [],
    ...overrides
  };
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

describe('Android share and clipboard (redesign §7 R2-2)', () => {
  let root: HTMLDivElement;
  let apps: LocalPracticeApp[] = [];

  beforeEach(() => {
    root = document.createElement('div');
    document.body.append(root);
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:take'), revokeObjectURL: vi.fn() });
    vi.stubGlobal('scrollTo', vi.fn());
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  });

  afterEach(() => {
    apps.forEach((app) => app.destroy());
    apps = [];
    root.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    Reflect.deleteProperty(document, 'visibilityState');
  });

  function mount(options: RenderAppOptions = {}): LocalPracticeApp {
    const app = renderProductionApp(root, {
      locale: 'ko',
      languagePreference: 'ko',
      platform: 'android',
      adConsent: 'accepted',
      practiceVisited: true,
      onStartPitchMonitor: () => undefined,
      onListRecordings: async () => [],
      onLeavePractice: async () => true,
      ...options
    });
    apps.push(app);
    return app;
  }

  const view = () => root.querySelector<HTMLElement>('[data-view]')?.dataset.view;
  const element = <T extends HTMLElement = HTMLButtonElement>(selector: string): T => {
    const found = root.querySelector<T>(selector);
    if (!found) {
      throw new Error(`nothing matches ${selector}`);
    }
    return found;
  };
  const click = (selector: string) => element(selector).click();
  const type = (input: HTMLInputElement, value: string) => {
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const sheetLayer = () => root.querySelector<HTMLElement>('[data-sheet-layer="add-song"]');
  const sheetOpen = () => sheetLayer()?.hidden === false;
  const linkInput = () => element<HTMLInputElement>('[data-sheet="add-song"] input[name="youtube-link"]');
  const linkMessage = () => root.querySelector<HTMLElement>('[data-sheet="add-song"] [data-youtube-link-message]')?.textContent ?? '';
  const addSongMessage = () => root.querySelector<HTMLElement>('[data-sheet="add-song"] [data-add-song-message]')?.textContent ?? '';
  const copiedTextButton = () => root.querySelector<HTMLButtonElement>('[data-sheet="add-song"] [data-action="open-copied-text"]');
  const adChoice = () => root.querySelector('[data-sheet="ad-choice"]');

  /** Home's add-song sheet holds the shared text in its link row, and says only why it opens no video. */
  function expectSharedSheet(text: string, reason = '') {
    expect(view()).toBe('home');
    expect(sheetOpen()).toBe(true);
    expect(linkInput().value).toBe(text);
    expect(linkMessage()).toBe(reason);
    expect(addSongMessage()).toBe('');
  }

  /** Opens the song in Practice from a recent row of Home, or as a whole song from its row in My songs. */
  async function openPracticeFrom(tab: 'home' | 'my-songs', options: RenderAppOptions = {}) {
    const app = mount({ onOpenTemplate: async () => createTemplate(), onOpenTemplateWithRange: async () => createTemplate(), ...options });
    app.setTemplates([createTemplate()]);
    if (tab === 'my-songs') {
      click('[data-action="open-my-songs"]');
      click('[data-song-row="song-1"] [data-action="toggle-song-row"]');
      click('[data-song-row="song-1"] [data-action="open-whole-song"]');
    } else {
      click('[data-action="open-template"][data-template-id="song-1"]');
    }
    await vi.waitFor(() => expect(view()).toBe('practice'));
    return app;
  }

  /** Opens a YouTube song in Practice with a player that mounts, and shows its blocked panel. */
  async function openBlockedYouTubePractice(options: RenderAppOptions = {}) {
    const song = youtubeSong();
    const app = mount({
      onOpenTemplate: async () => song,
      onYouTubePlayerMount: (host) => host.replaceChildren(document.createElement('iframe')),
      ...options
    });
    app.setTemplates([song]);
    click('[data-action="open-template"][data-template-id="yt-1"]');
    await vi.waitFor(() => expect(view()).toBe('practice'));
    app.setYouTubePlayerStatus('blocked', []);
    return app;
  }

  describe('a share handled at once', () => {
    it('opens Home\'s add-song sheet with the shared link, says nothing, and opens the song only on Open', async () => {
      const onAddYouTubeSong = vi.fn(async () => youtubeSong());
      const app = mount({ onAddYouTubeSong });

      app.receiveSharedText(`Watch this ${LINK}`);
      await settle();

      expectSharedSheet(`Watch this ${LINK}`);
      expect(onAddYouTubeSong).not.toHaveBeenCalled();
      click('[data-action="open-youtube-link"]');
      await vi.waitFor(() => expect(view()).toBe('practice'));
      expect(onAddYouTubeSong).toHaveBeenCalledExactlyOnceWith(VIDEO);
    });

    it('says on Home\'s sheet at once why a shared text opens no video', async () => {
      const onAddYouTubeSong = vi.fn(async () => youtubeSong());
      const app = mount({ onAddYouTubeSong });

      app.receiveSharedText('https://example.com/watch?v=dQw4w9WgXcQ');
      await settle();

      expectSharedSheet('https://example.com/watch?v=dQw4w9WgXcQ', COPY.rejection['not-youtube']);
      expect(onAddYouTubeSong).not.toHaveBeenCalled();
    });

    it('replaces the text of a sheet already open on Home and clears what it said before', async () => {
      const onAddYouTubeSong = vi.fn().mockRejectedValueOnce(new Error('IndexedDB internal detail'));
      const app = mount({ onAddYouTubeSong });
      click('[data-action="open-youtube-link-sheet"]');
      type(linkInput(), 'https://example.com/');
      click('[data-action="open-youtube-link"]');
      expect(linkMessage()).toBe(COPY.rejection['not-youtube']);
      type(linkInput(), LINK);
      click('[data-action="open-youtube-link"]');
      await vi.waitFor(() => expect(addSongMessage()).toBe(COPY.addFailed));
      type(linkInput(), 'typed by the student');

      app.receiveSharedText(`https://www.youtube.com/watch?v=${VIDEO}`);
      await settle();

      expectSharedSheet(`https://www.youtube.com/watch?v=${VIDEO}`);
    });

    it('closes My songs\' delete dialog and goes Home with the sheet', async () => {
      const app = mount();
      app.setTemplates([createTemplate()]);
      click('[data-action="open-my-songs"]');
      click('[data-song-row="song-1"] [data-action="toggle-song-row"]');
      click('[data-song-row="song-1"] [data-action="request-delete-template"]');
      expect(root.querySelector('[data-action="confirm-delete-template"]')).not.toBeNull();

      app.receiveSharedText(LINK);
      await settle();

      expectSharedSheet(LINK);
      expect(root.querySelector('[data-action="confirm-delete-template"]')).toBeNull();
      expect(root.querySelector('[data-my-songs-screen]')).toBeNull();
    });

    it('closes the add-song sheet open over My songs and opens a fresh one on Home', async () => {
      const app = mount();
      click('[data-action="open-my-songs"]');
      click('[data-action="open-add-song-sheet"]');
      type(linkInput(), 'https://example.com/');
      click('[data-action="open-youtube-link"]');

      app.receiveSharedText(LINK);
      await settle();

      expectSharedSheet(LINK);
    });

    it('goes from Settings and its open sheet to Home with the sheet', async () => {
      const app = mount();
      click('[data-action="open-settings"]');
      click('[data-action="open-earphone-guide"]');

      app.receiveSharedText(LINK);
      await settle();

      expectSharedSheet(LINK);
      expect(root.querySelector('[data-sheet-layer="earphone"]')).toBeNull();
    });

    it('ends a Practice opened from My songs as End practice does and opens the sheet on Home, not My songs', async () => {
      const onLeavePractice = vi.fn(async () => true);
      const onPracticeVisitEnded = vi.fn();
      const onViewChange = vi.fn();
      const app = await openPracticeFrom('my-songs', { onLeavePractice, onPracticeVisitEnded, onViewChange });
      click('[data-action="open-practice-settings"]');
      onViewChange.mockClear();

      app.receiveSharedText(LINK);
      await settle();

      expect(onLeavePractice).toHaveBeenCalledOnce();
      expect(onPracticeVisitEnded).toHaveBeenCalledOnce();
      // Practice goes straight Home, not through the tab it was opened from.
      expect(onViewChange.mock.calls).toEqual([['home']]);
      expectSharedSheet(LINK);
    });

    it('closes the add-song sheet a blocked video opened over Practice, and opens a fresh one on Home', async () => {
      const onLeavePractice = vi.fn(async () => true);
      const app = await openBlockedYouTubePractice({ onLeavePractice });
      click('[data-youtube-panel] [data-action="open-add-song-sheet"]');
      type(linkInput(), 'typed over Practice');

      app.receiveSharedText(LINK);
      await settle();

      expect(onLeavePractice).toHaveBeenCalledOnce();
      expectSharedSheet(LINK);
    });

    it('says the reason on Home\'s sheet for a text shared into Practice', async () => {
      const app = await openPracticeFrom('home');

      app.receiveSharedText('not a link');
      await settle();

      expectSharedSheet('not a link', COPY.rejection['not-youtube']);
    });

    it('asks the ad choice first after the first Practice, and opens the sheet once the choice was saved', async () => {
      const onPracticeVisited = vi.fn();
      const onAdChoice = vi.fn(async () => true);
      const app = await openPracticeFrom('my-songs', { adConsent: 'unknown', practiceVisited: false, onPracticeVisited, onAdChoice });

      app.receiveSharedText(LINK);
      await settle();

      expect(onPracticeVisited).toHaveBeenCalledOnce();
      expect(view()).toBe('home');
      expect(adChoice()).not.toBeNull();
      expect(sheetOpen()).toBe(false);
      click('[data-action="choose-ad-consent"][data-ad-consent="declined"]');
      await settle();

      expect(adChoice()).toBeNull();
      expectSharedSheet(LINK);
    });

    it('asks the ad choice first when the share brings the first Home after Practice was left for My songs', async () => {
      const app = await openPracticeFrom('my-songs', { adConsent: 'unknown', practiceVisited: false, onAdChoice: async () => true });
      click('[data-action="open-library"]');
      await settle();
      expect(view()).toBe('my-songs');
      expect(adChoice()).toBeNull();

      app.receiveSharedText(LINK);
      await settle();

      expect(view()).toBe('home');
      expect(adChoice()).not.toBeNull();
      expect(sheetOpen()).toBe(false);
      click('[data-action="choose-ad-consent"][data-ad-consent="declined"]');
      await settle();
      expectSharedSheet(LINK);
    });

    it('trims the shared text, ignores a blank one, and keeps the first 2,000 code points', async () => {
      const app = mount();

      app.receiveSharedText(' \n\t ');
      await settle();
      expect(sheetOpen()).toBe(false);

      app.receiveSharedText(`  ${LINK} \n`);
      await settle();
      expectSharedSheet(LINK);

      const long = `${'a'.repeat(1_999)}😀b${'c'.repeat(500)}`;
      app.receiveSharedText(long);
      await settle();
      expect(Array.from(linkInput().value)).toHaveLength(2_000);
      expect(linkInput().value.endsWith('a😀')).toBe(true);
    });

    it('trims the shared text before it keeps the first 2,000 code points', async () => {
      const app = mount();

      app.receiveSharedText(`   ${'a'.repeat(2_000)}b`);
      await settle();

      expect(linkInput().value).toBe('a'.repeat(2_000));
    });

    it.each([
      ['a line break after the link', `${LINK}\nGreat song`, `${LINK} Great song`],
      ['a Windows line break after the link', `${LINK}\r\nGreat song`, `${LINK} Great song`],
      ['another link on the line before', `Shared from https://example.com\n\n${LINK}`, `Shared from https://example.com ${LINK}`]
    ])('puts a shared text with %s on one line, so Open opens the video the sheet checked', async (_case, shared, shown) => {
      const onAddYouTubeSong = vi.fn(async () => youtubeSong());
      const app = mount({ onAddYouTubeSong });

      app.receiveSharedText(shared);
      await settle();
      expectSharedSheet(shown);

      click('[data-action="open-youtube-link"]');
      await vi.waitFor(() => expect(view()).toBe('practice'));
      expect(onAddYouTubeSong).toHaveBeenCalledExactlyOnceWith(VIDEO);
    });

    it('opens the video a shared text of several lines was checked for on Enter too', async () => {
      const onAddYouTubeSong = vi.fn(async () => youtubeSong());
      const app = mount({ onAddYouTubeSong });

      app.receiveSharedText(`Shared from https://example.com\n${LINK}`);
      await settle();
      expectSharedSheet(`Shared from https://example.com ${LINK}`);

      linkInput().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await vi.waitFor(() => expect(view()).toBe('practice'));
      expect(onAddYouTubeSong).toHaveBeenCalledExactlyOnceWith(VIDEO);
    });
  });

  describe('a share that waits until the app is free', () => {
    it('waits through onboarding without saving it finished, and opens the sheet once it is skipped', async () => {
      const onOnboardingCompleted = vi.fn();
      const app = mount({ showOnboarding: true, onOnboardingCompleted });

      app.receiveSharedText(LINK);
      await settle();
      expect(view()).toBe('onboarding');
      expect(onOnboardingCompleted).not.toHaveBeenCalled();

      click('[data-action="onboarding-skip"]');
      await settle();
      expectSharedSheet(LINK);
      expect(onOnboardingCompleted).toHaveBeenCalledOnce();
    });

    it('lets onboarding ③ open Practice first, then ends it, saves the visit and asks the ad choice first', async () => {
      const onPracticeVisited = vi.fn();
      const onStartFreeSing = vi.fn();
      const app = mount({ showOnboarding: true, onOnboardingCompleted: vi.fn(), adConsent: 'unknown', practiceVisited: false, onPracticeVisited, onStartFreeSing });
      click('[data-action="onboarding-next"]');
      click('[data-action="onboarding-later"]');

      app.receiveSharedText(LINK);
      await settle();
      expect(view()).toBe('onboarding');
      click('[data-action="start-free-sing"]');
      await settle();

      expect(onStartFreeSing).toHaveBeenCalledOnce();
      expect(onPracticeVisited).toHaveBeenCalledOnce();
      expect(view()).toBe('home');
      expect(adChoice()).not.toBeNull();
      expect(sheetOpen()).toBe(false);
      click('[data-action="choose-ad-consent"][data-ad-consent="accepted"]');
      await settle();
      expectSharedSheet(LINK);
    });

    it('waits while the ad choice asks on Home, changing nothing behind it', async () => {
      const onRetryRecoverableRecordings = vi.fn();
      const app = mount({ adConsent: 'unknown', practiceVisited: true, onAdChoice: async () => true, onRetryRecoverableRecordings });
      app.setRecoverableRecordingsUnavailable();
      expect(adChoice()).not.toBeNull();

      app.receiveSharedText(LINK);
      await settle();
      expect(sheetOpen()).toBe(false);
      expect(adChoice()).not.toBeNull();
      // Home was not entered again, which would retry the recovery list.
      expect(onRetryRecoverableRecordings).not.toHaveBeenCalled();

      click('[data-action="choose-ad-consent"][data-ad-consent="accepted"]');
      await settle();
      expectSharedSheet(LINK);
    });

    it('never interrupts a recording, and opens the sheet only once its result was left', async () => {
      const onLeavePractice = vi.fn(async () => true);
      const onToggleRecording = vi.fn(async () => true);
      const app = await openPracticeFrom('home', { onLeavePractice, onToggleRecording, onStartPitchMonitor: async () => undefined });
      await settle();
      click('[data-action="toggle-recording"]');
      click('[data-action="confirm-start-recording"]');
      await vi.waitFor(() => expect(onToggleRecording).toHaveBeenCalledOnce());
      await settle();

      app.receiveSharedText(LINK);
      await settle();
      expect(view()).toBe('practice');
      expect(onLeavePractice).not.toHaveBeenCalled();
      expect(sheetOpen()).toBe(false);

      app.showRecording(createRecording());
      app.setRecordingActive(false);
      await settle();
      expect(view()).toBe('result-audio');
      expect(sheetOpen()).toBe(false);

      click('[data-action="open-library"]');
      await settle();
      expectSharedSheet(LINK);
    });

    it('waits while a recording is starting', async () => {
      const starting = createDeferred<boolean>();
      const onLeavePractice = vi.fn(async () => true);
      const app = await openPracticeFrom('home', { onLeavePractice, onToggleRecording: () => starting.promise, onStartPitchMonitor: async () => undefined });
      await settle();
      click('[data-action="toggle-recording"]');
      click('[data-action="confirm-start-recording"]');

      app.receiveSharedText(LINK);
      await settle();
      expect(view()).toBe('practice');
      expect(onLeavePractice).not.toHaveBeenCalled();

      starting.resolve(true);
      await settle();
      expect(view()).toBe('practice');
      expect(onLeavePractice).not.toHaveBeenCalled();
    });

    it('handles the share in Practice once a recording could not start', async () => {
      const onLeavePractice = vi.fn(async () => true);
      const starting = createDeferred<boolean>();
      const app = await openPracticeFrom('home', { onLeavePractice, onToggleRecording: () => starting.promise, onStartPitchMonitor: async () => undefined });
      await settle();
      click('[data-action="toggle-recording"]');
      click('[data-action="confirm-start-recording"]');
      app.receiveSharedText(LINK);
      await settle();
      expect(onLeavePractice).not.toHaveBeenCalled();

      starting.reject(new Error('NotAllowedError'));
      await settle();

      expect(onLeavePractice).toHaveBeenCalledOnce();
      expectSharedSheet(LINK);
    });

    it('handles the share in Practice once a recording ended without a result', async () => {
      const onLeavePractice = vi.fn(async () => true);
      const app = await openPracticeFrom('home', { onLeavePractice });
      app.setRecordingActive(true);
      app.receiveSharedText(LINK);
      await settle();
      expect(view()).toBe('practice');

      app.setRecordingActive(false);
      await settle();

      expect(onLeavePractice).toHaveBeenCalledOnce();
      expectSharedSheet(LINK);
    });

    it('waits while a recording is stopping, and opens nothing over its result', async () => {
      const stopping = createDeferred<boolean>();
      const onToggleRecording = vi.fn().mockResolvedValueOnce(true).mockReturnValueOnce(stopping.promise);
      const onLeavePractice = vi.fn(async () => true);
      const app = await openPracticeFrom('home', { onLeavePractice, onToggleRecording, onStartPitchMonitor: async () => undefined });
      await settle();
      click('[data-action="toggle-recording"]');
      click('[data-action="confirm-start-recording"]');
      await settle();
      click('[data-action="toggle-recording"]');

      app.receiveSharedText(LINK);
      await settle();
      expect(onLeavePractice).not.toHaveBeenCalled();
      app.showRecording(createRecording());
      stopping.resolve(false);
      await settle();

      expect(view()).toBe('result-audio');
      expect(sheetOpen()).toBe(false);
    });

    it('waits while a song is prepared, and handles the share in the Practice it opened', async () => {
      const added = createDeferred<PracticeTemplate>();
      const onLeavePractice = vi.fn(async () => true);
      const app = mount({ onAddYouTubeSong: () => added.promise, onLeavePractice });
      click('[data-action="open-youtube-link-sheet"]');
      type(linkInput(), LINK);
      click('[data-action="open-youtube-link"]');

      app.receiveSharedText('https://youtu.be/AAAAAAAAAAA');
      await settle();
      expect(addSongMessage()).toBe('곡 준비 중…');
      expect(linkInput().value).toBe(LINK);

      added.resolve(youtubeSong());
      await settle();
      expect(onLeavePractice).toHaveBeenCalledOnce();
      expectSharedSheet('https://youtu.be/AAAAAAAAAAA');
    });

    it('handles the share once the song could not be added, in a fresh sheet', async () => {
      const added = createDeferred<PracticeTemplate>();
      const app = mount({ onAddYouTubeSong: () => added.promise });
      click('[data-action="open-youtube-link-sheet"]');
      type(linkInput(), LINK);
      click('[data-action="open-youtube-link"]');
      app.receiveSharedText('https://youtu.be/AAAAAAAAAAA');
      await settle();

      added.reject(new Error('IndexedDB internal detail'));
      await settle();

      expectSharedSheet('https://youtu.be/AAAAAAAAAAA');
    });

    it('waits on a result opened from My songs, and opens the sheet once the result was left', async () => {
      const app = mount({ onListRecordings: async () => [{ id: 'take-1', templateId: 'song-1', templateName: 'Chorus', hasVideo: false, durationMs: 1_000, sizeBytes: 1, createdAt: 1 }], onOpenSavedRecording: async () => createRecording() });
      app.setTemplates([createTemplate()]);
      click('[data-action="open-my-songs"]');
      await settle();
      click('[data-song-row="song-1"] [data-action="toggle-song-row"]');
      click('[data-action="open-take"][data-recording-id="take-1"]');
      await vi.waitFor(() => expect(view()).toBe('result-audio'));

      app.receiveSharedText(LINK);
      await settle();
      expect(view()).toBe('result-audio');

      click('[data-action="open-library"]');
      await settle();
      expectSharedSheet(LINK);
    });

    it.each([
      ['a song open', (app: LocalPracticeApp, open: Deferred<PracticeTemplate | null>) => {
        app.setTemplates([createTemplate()]);
        click('[data-action="open-template"][data-template-id="song-1"]');
        return { settleOpen: () => open.resolve(createTemplate()) };
      }],
      ['a failed song open', (app: LocalPracticeApp, open: Deferred<PracticeTemplate | null>) => {
        app.setTemplates([createTemplate()]);
        click('[data-action="open-template"][data-template-id="song-1"]');
        return { settleOpen: () => open.reject(new Error('gone')) };
      }]
    ])('waits while %s is in flight, then opens the sheet on Home', async (_case, start) => {
      const open = createDeferred<PracticeTemplate | null>();
      const app = mount({ onOpenTemplate: () => open.promise });
      const { settleOpen } = start(app, open);

      app.receiveSharedText(LINK);
      await settle();
      expect(sheetOpen()).toBe(false);

      settleOpen();
      await settle();
      expectSharedSheet(LINK);
    });

    it('waits while a saved recording opens, and opens the sheet once its result was left', async () => {
      const opening = createDeferred<LocalRecording | null>();
      const app = mount({ onListRecordings: async () => [{ id: 'take-1', templateId: null, templateName: null, hasVideo: false, durationMs: 1_000, sizeBytes: 1, createdAt: 1 }], onOpenSavedRecording: () => opening.promise });
      click('[data-action="open-settings"]');
      await settle();
      click('[data-action="open-saved-recording"][data-recording-id="take-1"]');

      app.receiveSharedText(LINK);
      await settle();
      expect(view()).toBe('settings');
      expect(sheetOpen()).toBe(false);

      opening.resolve(createRecording({ templateId: null }));
      await settle();
      expect(view()).toBe('result-audio');
    });

    it('waits while all data is deleted, and through the reload that follows a failed deletion', async () => {
      const deleting = createDeferred<void>();
      const app = mount({ onDeleteAllData: () => deleting.promise });
      click('[data-action="open-settings"]');
      click('[data-action="request-delete-all-data"]');
      click('[data-action="confirm-delete-all-data"]');

      app.receiveSharedText(LINK);
      await settle();
      expect(view()).toBe('settings');
      expect(sheetOpen()).toBe(false);

      deleting.reject(new Error('disk'));
      await settle();
      expect(view()).toBe('settings');
      expect(sheetOpen()).toBe(false);
      expect(root.textContent).toContain(settingsDataCopy('ko').deleteAllFailed);

      // The page reloads after such a failure; nothing that changes before that hands the share over.
      app.setRecordingActive(false);
      await settle();
      expect(view()).toBe('settings');
      expect(sheetOpen()).toBe(false);
      app.navigate('home');
      await settle();
      expect(view()).toBe('home');
      expect(sheetOpen()).toBe(false);
    });

    it('waits through the reload that follows a deletion, whatever changes before it', async () => {
      const app = mount({ onDeleteAllData: async () => undefined });
      click('[data-action="open-settings"]');
      click('[data-action="request-delete-all-data"]');
      click('[data-action="confirm-delete-all-data"]');
      await settle();

      app.receiveSharedText(LINK);
      app.navigate('home');
      await settle();

      expect(view()).toBe('home');
      expect(sheetOpen()).toBe(false);
    });

    it('opens the sheet when a deletion was blocked, which keeps the page', async () => {
      const deleting = createDeferred<void>();
      const app = mount({ onDeleteAllData: () => deleting.promise });
      click('[data-action="open-settings"]');
      click('[data-action="request-delete-all-data"]');
      click('[data-action="confirm-delete-all-data"]');
      app.receiveSharedText(LINK);
      await settle();
      expect(sheetOpen()).toBe(false);

      const blocked = new Error('another tab');
      blocked.name = 'DeleteDatabaseBlockedError';
      deleting.reject(blocked);
      await settle();
      expectSharedSheet(LINK);
    });

    it('tears Practice down once for a second share that comes while the first share\'s End practice runs', async () => {
      const leaving = createDeferred<boolean>();
      const onLeavePractice = vi.fn(() => leaving.promise);
      const app = await openPracticeFrom('home', { onLeavePractice });
      app.receiveSharedText('https://youtu.be/AAAAAAAAAAA');
      await settle();
      app.receiveSharedText(LINK);
      await settle();
      expect(view()).toBe('practice');

      leaving.resolve(true);
      await settle();

      expect(onLeavePractice).toHaveBeenCalledOnce();
      expectSharedSheet(LINK);
    });

    it.each([
      ['failed', () => Promise.reject(new Error('save failed'))],
      ['kept Practice', () => Promise.resolve(false)]
    ])('tries an End practice of a share that %s once more, and opens the sheet when that one ends Practice', async (_case, leave) => {
      const onLeavePractice = vi.fn<() => Promise<boolean>>().mockImplementationOnce(leave).mockResolvedValue(true);
      const app = await openPracticeFrom('home', { onLeavePractice });

      app.receiveSharedText(LINK);
      await settle(10);

      expect(onLeavePractice).toHaveBeenCalledTimes(2);
      expectSharedSheet(LINK);
    });

    it.each([
      ['fails', () => Promise.reject(new Error('save failed'))],
      ['stays in Practice', () => Promise.resolve(false)]
    ])('stops trying when End practice of a share %s twice, and opens the sheet once the student ends Practice', async (_case, leave) => {
      const onLeavePractice = vi.fn<() => Promise<boolean>>(leave);
      const app = await openPracticeFrom('home', { onLeavePractice });

      app.receiveSharedText(LINK);
      await settle(10);
      app.setRecordingActive(false);
      await settle(10);

      expect(onLeavePractice).toHaveBeenCalledTimes(2);
      expect(view()).toBe('practice');
      expect(sheetOpen()).toBe(false);

      onLeavePractice.mockResolvedValue(true);
      click('[data-action="open-library"]');
      await settle(10);
      expect(onLeavePractice).toHaveBeenCalledTimes(3);
      expectSharedSheet(LINK);

      // A later Practice page tries again for a later share.
      click('[data-sheet="add-song"] [data-action="close-sheet"]');
      onLeavePractice.mockImplementation(leave);
      click('[data-action="open-template"][data-template-id="song-1"]');
      await vi.waitFor(() => expect(view()).toBe('practice'));
      app.receiveSharedText('https://youtu.be/AAAAAAAAAAA');
      await settle(10);
      expect(onLeavePractice).toHaveBeenCalledTimes(5);
    });

    it('waits while a warm-up opens from its row in My songs, and opens the sheet once it could not', async () => {
      const open = createDeferred<PracticeTemplate | null>();
      const app = mount({ onOpenTemplate: () => open.promise });
      app.setTemplates([createTemplate({ id: 'warmup-1', type: 'warmup', name: 'Scale' })]);
      click('[data-action="open-my-songs"]');
      click('[data-warmup-row="warmup-1"] [data-action="open-template"]');

      app.receiveSharedText(LINK);
      await settle();
      expect(sheetOpen()).toBe(false);

      open.reject(new Error('gone'));
      await settle();
      expectSharedSheet(LINK);
    });

    it('waits while a song opens from its row in My songs, and opens the sheet once it could not', async () => {
      const open = createDeferred<PracticeTemplate | null>();
      const app = mount({ onOpenTemplateWithRange: () => open.promise });
      app.setTemplates([createTemplate()]);
      click('[data-action="open-my-songs"]');
      click('[data-song-row="song-1"] [data-action="toggle-song-row"]');
      click('[data-song-row="song-1"] [data-action="open-whole-song"]');

      app.receiveSharedText(LINK);
      await settle();
      expect(sheetOpen()).toBe(false);

      open.reject(new Error('gone'));
      await settle();
      expectSharedSheet(LINK);
    });

    it('waits while a stopped recording is recovered, and opens the sheet once none was found', async () => {
      const recovering = createDeferred<LocalRecording | null>();
      const app = mount({ onRecoverRecording: () => recovering.promise });
      app.setRecoverableRecordings([createRecording({ id: 'partial-1', isFinal: false })]);
      click('[data-action="recover-recording"][data-recording-id="partial-1"]');

      app.receiveSharedText(LINK);
      await settle();
      expect(sheetOpen()).toBe(false);

      recovering.resolve(null);
      await settle();
      expectSharedSheet(LINK);
    });

    it.each([
      ['could not be added', (added: Deferred<PracticeTemplate | null>) => added.reject(new Error('decode'))],
      ['was added as no song', (added: Deferred<PracticeTemplate | null>) => added.resolve(null)]
    ])('waits while a song file is prepared, and opens the sheet once it %s', async (_case, end) => {
      const added = createDeferred<PracticeTemplate | null>();
      const app = mount({ onAddSongFile: () => added.promise });
      const input = element<HTMLInputElement>('input[type="file"][data-song-file-input]');
      Object.defineProperty(input, 'files', { value: [new File(['x'], 'x.mp3', { type: 'audio/mpeg' })], configurable: true });
      input.dispatchEvent(new Event('change', { bubbles: true }));

      app.receiveSharedText(LINK);
      await settle();
      expect(sheetOpen()).toBe(false);

      end(added);
      await settle();
      expectSharedSheet(LINK);
    });

    it('keeps only the latest of two shares that waited', async () => {
      const app = mount({ showOnboarding: true, onOnboardingCompleted: vi.fn() });

      app.receiveSharedText('https://youtu.be/AAAAAAAAAAA');
      app.receiveSharedText(LINK);
      await settle();
      click('[data-action="onboarding-skip"]');
      await settle();

      expectSharedSheet(LINK);
    });
  });

  describe('an audio or video file shared to the app (redesign §7 R2-2b)', () => {
    const MR = () => new File(['mp4'], 'Lyrics].mp4', { type: 'video/mp4' });
    const homeMessage = () => root.querySelector<HTMLElement>('.home-message')?.textContent ?? '';

    it('adds it as a picked file at once on Home and opens its Practice, with no sheet', async () => {
      const onAddSongFile = vi.fn(async () => createTemplate());
      const app = mount({ onAddSongFile });
      const file = MR();

      app.receiveSharedFile(file);
      await vi.waitFor(() => expect(view()).toBe('practice'));

      expect(onAddSongFile).toHaveBeenCalledExactlyOnceWith(file);
      expect(sheetOpen()).toBe(false);
    });

    it('goes Home from My songs first, closing its open sheet', async () => {
      const onAddSongFile = vi.fn(async () => createTemplate());
      const app = mount({ onAddSongFile });
      click('[data-action="open-my-songs"]');
      click('[data-action="open-add-song-sheet"]');
      expect(sheetOpen()).toBe(true);

      app.receiveSharedFile(MR());
      await vi.waitFor(() => expect(view()).toBe('practice'));

      expect(onAddSongFile).toHaveBeenCalledOnce();
      expect(sheetOpen()).toBe(false);
    });

    it('waits through onboarding, and adds it once onboarding is skipped', async () => {
      const onAddSongFile = vi.fn(async () => createTemplate());
      const app = mount({ showOnboarding: true, onOnboardingCompleted: vi.fn(), onAddSongFile });

      app.receiveSharedFile(MR());
      await settle();
      expect(onAddSongFile).not.toHaveBeenCalled();

      click('[data-action="onboarding-skip"]');
      await vi.waitFor(() => expect(view()).toBe('practice'));
      expect(onAddSongFile).toHaveBeenCalledOnce();
    });

    it('waits while a song is prepared, and adds it after that song opened', async () => {
      const first = createDeferred<PracticeTemplate>();
      const onAddSongFile = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue(createTemplate({ id: 'song-2' }));
      const onLeavePractice = vi.fn(async () => true);
      const app = mount({ onAddSongFile, onLeavePractice });
      app.receiveSharedFile(MR());
      await settle();
      expect(onAddSongFile).toHaveBeenCalledOnce();

      const second = new File(['b'], 'second.mp3', { type: 'audio/mpeg' });
      app.receiveSharedFile(second);
      await settle();
      expect(onAddSongFile).toHaveBeenCalledOnce();

      first.resolve(createTemplate());
      await vi.waitFor(() => expect(onAddSongFile).toHaveBeenCalledTimes(2));
      expect(onAddSongFile).toHaveBeenLastCalledWith(second);
      expect(onLeavePractice).toHaveBeenCalledOnce();
    });

    it('says in the Practice it opens that only the sound of a large video was taken', async () => {
      const onAddSongFile = vi.fn(async () => createTemplate());
      const app = mount({ onAddSongFile });

      app.receiveSharedFile(new File(['m4a'], 'Lyrics].m4a', { type: 'audio/mp4' }), true);
      await vi.waitFor(() => expect(view()).toBe('practice'));

      await vi.waitFor(() => expect(root.querySelector('[data-view="practice"]')?.textContent).toContain('영상이 50MB를 넘어 소리만 가져왔어요'));
    });

    it('says nothing more for a file whose whole copy was taken', async () => {
      const onAddSongFile = vi.fn(async () => createTemplate());
      const app = mount({ onAddSongFile });

      app.receiveSharedFile(MR());
      await vi.waitFor(() => expect(view()).toBe('practice'));
      await settle();

      expect(root.textContent).not.toContain('소리만 가져왔어요');
    });

    it('says on Home that a file past the limit cannot be used, and adds nothing', async () => {
      const onAddSongFile = vi.fn(async () => createTemplate());
      const app = mount({ onAddSongFile });

      app.receiveSharedFile('too-large');
      await settle();

      expect(view()).toBe('home');
      expect(homeMessage()).toBe('원곡 파일은 50MB 이하만 사용할 수 있습니다.');
      expect(onAddSongFile).not.toHaveBeenCalled();
    });

    it('ends a Practice for a file past the limit and says so on Home', async () => {
      const onAddSongFile = vi.fn(async () => createTemplate());
      const app = await openPracticeFrom('home', { onAddSongFile });

      app.receiveSharedFile('too-large');
      await vi.waitFor(() => expect(view()).toBe('home'));
      await settle();

      expect(homeMessage()).toBe('원곡 파일은 50MB 이하만 사용할 수 있습니다.');
      expect(onAddSongFile).not.toHaveBeenCalled();
    });

    it('ends a Practice for a shared file and opens the new song', async () => {
      const onAddSongFile = vi.fn(async () => createTemplate({ id: 'song-2', name: 'Shared' }));
      const onLeavePractice = vi.fn(async () => true);
      const app = await openPracticeFrom('home', { onAddSongFile, onLeavePractice });
      const file = MR();

      app.receiveSharedFile(file);
      await vi.waitFor(() => expect(onAddSongFile).toHaveBeenCalledExactlyOnceWith(file));
      await vi.waitFor(() => expect(view()).toBe('practice'));
      expect(onLeavePractice).toHaveBeenCalledOnce();
    });

    it('keeps only the latest share of either kind that waited', async () => {
      const onAddSongFile = vi.fn(async () => createTemplate());
      const app = mount({ showOnboarding: true, onOnboardingCompleted: vi.fn(), onAddSongFile });

      app.receiveSharedFile(MR());
      app.receiveSharedText(LINK);
      await settle();
      click('[data-action="onboarding-skip"]');
      await settle();

      expectSharedSheet(LINK);
      expect(onAddSongFile).not.toHaveBeenCalled();
    });

    it('drops a waiting text when a file comes after it', async () => {
      const onAddSongFile = vi.fn(async () => createTemplate());
      const app = mount({ showOnboarding: true, onOnboardingCompleted: vi.fn(), onAddSongFile });

      app.receiveSharedText(LINK);
      app.receiveSharedFile(MR());
      await settle();
      click('[data-action="onboarding-skip"]');
      await vi.waitFor(() => expect(view()).toBe('practice'));
      await settle();

      expect(onAddSongFile).toHaveBeenCalledOnce();
      // The dropped text does not come back to end that Practice for its sheet.
      expect(view()).toBe('practice');
      expect(sheetOpen()).toBe(false);
    });
  });

  describe('the Android clipboard in the add-song sheet', () => {
    function fakeClipboard(text: string | null = LINK, has = true) {
      const clipboard = {
        hasText: vi.fn(async () => has),
        readText: vi.fn(async () => text)
      } satisfies NativeClipboard;
      return clipboard;
    }

    it('only asks whether the clipboard holds text when the sheet opens, and reads it on the tap', async () => {
      const clipboard = fakeClipboard();
      const onReadClipboardText = vi.fn(async () => LINK);
      const onAddYouTubeSong = vi.fn(async () => youtubeSong());
      mount({ nativeClipboard: clipboard, onReadClipboardText, onAddYouTubeSong });

      click('[data-action="open-youtube-link-sheet"]');
      await settle();

      expect(clipboard.hasText).toHaveBeenCalledOnce();
      expect(clipboard.readText).not.toHaveBeenCalled();
      expect(onReadClipboardText).not.toHaveBeenCalled();
      expect(copiedTextButton()?.textContent).toBe(COPY.openCopiedText);
      expect(root.querySelector('[data-action="open-copied-youtube-link"]')).toBeNull();

      copiedTextButton()?.click();
      copiedTextButton()?.click();
      await vi.waitFor(() => expect(view()).toBe('practice'));
      expect(clipboard.readText).toHaveBeenCalledOnce();
      expect(onAddYouTubeSong).toHaveBeenCalledExactlyOnceWith(VIDEO);
    });

    it('offers nothing when the clipboard holds no text, or cannot be asked', async () => {
      const empty = fakeClipboard(LINK, false);
      mount({ nativeClipboard: empty });
      click('[data-action="open-youtube-link-sheet"]');
      await settle();
      expect(copiedTextButton()).toBeNull();
      click('[data-sheet="add-song"] [data-action="close-sheet"]');

      empty.hasText.mockRejectedValueOnce(new Error('no focus'));
      click('[data-action="open-youtube-link-sheet"]');
      await settle();
      expect(copiedTextButton()).toBeNull();
      expect(empty.readText).not.toHaveBeenCalled();
    });

    it('fills the link row with the copied text and says why it opens no video', async () => {
      const onAddYouTubeSong = vi.fn(async () => youtubeSong());
      mount({ nativeClipboard: fakeClipboard('https://example.com/'), onAddYouTubeSong });
      click('[data-action="open-youtube-link-sheet"]');
      await settle();

      copiedTextButton()?.click();
      await settle();

      expect(linkInput().value).toBe('https://example.com/');
      expect(linkMessage()).toBe(COPY.rejection['not-youtube']);
      expect(onAddYouTubeSong).not.toHaveBeenCalled();
      expect(view()).toBe('home');
    });

    it.each([
      ['an empty clipboard', async () => ''],
      ['no text', async () => null],
      ['a failed read', async () => {
        throw new Error('SecurityException');
      }]
    ])('says no link was copied for %s', async (_case, readText) => {
      const onAddYouTubeSong = vi.fn(async () => youtubeSong());
      mount({ nativeClipboard: { hasText: async () => true, readText }, onAddYouTubeSong });
      click('[data-action="open-youtube-link-sheet"]');
      await settle();

      copiedTextButton()?.click();
      await settle();

      expect(linkMessage()).toBe(COPY.noCopiedText);
      expect(onAddYouTubeSong).not.toHaveBeenCalled();
      expect(copiedTextButton()?.disabled).toBe(false);
    });

    it('fills the link row with a blank copied text and asks for a link, as the link check does', async () => {
      const onAddYouTubeSong = vi.fn(async () => youtubeSong());
      mount({ nativeClipboard: fakeClipboard('  \t'), onAddYouTubeSong });
      click('[data-action="open-youtube-link-sheet"]');
      await settle();

      copiedTextButton()?.click();
      await settle();

      expect(linkInput().value).toBe('  \t');
      expect(linkMessage()).toBe(COPY.rejection.empty);
      expect(onAddYouTubeSong).not.toHaveBeenCalled();
    });

    it('puts a copied text of several lines on one line in the link row, and opens its video', async () => {
      const added = createDeferred<PracticeTemplate>();
      const onAddYouTubeSong = vi.fn(() => added.promise);
      mount({ nativeClipboard: fakeClipboard(`${LINK}\r\nGreat song`), onAddYouTubeSong });
      click('[data-action="open-youtube-link-sheet"]');
      await settle();

      copiedTextButton()?.click();
      await settle();

      expect(linkInput().value).toBe(`${LINK} Great song`);
      expect(addSongMessage()).toBe('곡 준비 중…');
      added.resolve(youtubeSong());
      await vi.waitFor(() => expect(view()).toBe('practice'));
      expect(onAddYouTubeSong).toHaveBeenCalledExactlyOnceWith(VIDEO);
    });

    it('ignores a read of an earlier sheet that ends while a later sheet is open', async () => {
      const reads: Array<Deferred<string | null>> = [];
      const clipboard = { hasText: vi.fn(async () => true), readText: vi.fn(() => {
        const read = createDeferred<string | null>();
        reads.push(read);
        return read.promise;
      }) };
      const onAddYouTubeSong = vi.fn(async () => youtubeSong());
      mount({ nativeClipboard: clipboard, onAddYouTubeSong });
      click('[data-action="open-youtube-link-sheet"]');
      await settle();
      copiedTextButton()?.click();
      click('[data-sheet="add-song"] [data-action="close-sheet"]');
      click('[data-action="open-youtube-link-sheet"]');
      await settle();

      reads[0].resolve(LINK);
      await settle();

      expect(onAddYouTubeSong).not.toHaveBeenCalled();
      expect(linkInput().value).toBe('');
      expect(linkMessage()).toBe('');
      expect(view()).toBe('home');
      expect(copiedTextButton()?.disabled).toBe(false);
    });

    it('ignores an answer of an earlier sheet that ends while a later sheet is open', async () => {
      const answers: Array<Deferred<boolean>> = [];
      const clipboard = { hasText: vi.fn(() => {
        const answer = createDeferred<boolean>();
        answers.push(answer);
        return answer.promise;
      }), readText: vi.fn(async () => LINK) };
      mount({ nativeClipboard: clipboard });
      click('[data-action="open-youtube-link-sheet"]');
      click('[data-sheet="add-song"] [data-action="close-sheet"]');
      click('[data-action="open-youtube-link-sheet"]');

      answers[0].resolve(true);
      await settle();
      expect(copiedTextButton()).toBeNull();
      answers[1].resolve(false);
      await settle();
      expect(copiedTextButton()).toBeNull();
    });

    it('shows one button however often the clipboard says it holds text', async () => {
      vi.mocked(document.hasFocus).mockReturnValue(false);
      const clipboard = fakeClipboard();
      mount({ nativeClipboard: clipboard });
      click('[data-action="open-youtube-link-sheet"]');
      window.dispatchEvent(new Event('focus'));
      await settle();

      expect(clipboard.hasText).toHaveBeenCalledTimes(2);
      expect(root.querySelectorAll('[data-action="open-copied-text"]')).toHaveLength(1);
    });

    it('shows no button for an answer that comes while a song is prepared', async () => {
      const answer = createDeferred<boolean>();
      const clipboard = { hasText: vi.fn(() => answer.promise), readText: vi.fn(async () => LINK) };
      mount({ nativeClipboard: clipboard, onAddYouTubeSong: () => new Promise<PracticeTemplate>(() => undefined) });
      click('[data-action="open-youtube-link-sheet"]');
      type(linkInput(), LINK);
      click('[data-action="open-youtube-link"]');

      answer.resolve(true);
      await settle();

      expect(addSongMessage()).toBe('곡 준비 중…');
      expect(copiedTextButton()).toBeNull();
    });

    it('ignores a read that ends after the sheet closed, and reads again in the next sheet', async () => {
      const reads: Array<Deferred<string | null>> = [];
      const clipboard = { hasText: vi.fn(async () => true), readText: vi.fn(() => {
        const read = createDeferred<string | null>();
        reads.push(read);
        return read.promise;
      }) };
      const onAddYouTubeSong = vi.fn(async () => youtubeSong());
      mount({ nativeClipboard: clipboard, onAddYouTubeSong });
      click('[data-action="open-youtube-link-sheet"]');
      await settle();
      copiedTextButton()?.click();
      click('[data-sheet="add-song"] [data-action="close-sheet"]');

      reads[0].resolve(LINK);
      await settle();
      expect(onAddYouTubeSong).not.toHaveBeenCalled();
      expect(view()).toBe('home');
      click('[data-action="open-youtube-link-sheet"]');
      await settle();
      expect(linkInput().value).toBe('');
      expect(linkMessage()).toBe('');
      copiedTextButton()?.click();
      expect(clipboard.readText).toHaveBeenCalledTimes(2);
      reads[1].resolve(LINK);
      await vi.waitFor(() => expect(onAddYouTubeSong).toHaveBeenCalledExactlyOnceWith(VIDEO));
    });

    it('takes no tap while it reads or while a song is prepared', async () => {
      const read = createDeferred<string | null>();
      const clipboard = { hasText: vi.fn(async () => true), readText: vi.fn(() => read.promise) };
      const added = createDeferred<PracticeTemplate>();
      mount({ nativeClipboard: clipboard, onAddYouTubeSong: () => added.promise });
      click('[data-action="open-youtube-link-sheet"]');
      await settle();

      copiedTextButton()?.click();
      expect(copiedTextButton()?.disabled).toBe(true);
      copiedTextButton()?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(clipboard.readText).toHaveBeenCalledOnce();
      read.resolve(LINK);
      await settle();
      expect(addSongMessage()).toBe('곡 준비 중…');
      expect(copiedTextButton()?.disabled).toBe(true);
      copiedTextButton()?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(clipboard.readText).toHaveBeenCalledOnce();
    });

    it('asks again when the window gets the focus it did not have as the sheet opened', async () => {
      vi.mocked(document.hasFocus).mockReturnValue(false);
      const clipboard = fakeClipboard();
      clipboard.hasText.mockResolvedValueOnce(false);
      mount({ nativeClipboard: clipboard });
      click('[data-action="open-youtube-link-sheet"]');
      await settle();
      expect(copiedTextButton()).toBeNull();

      window.dispatchEvent(new Event('focus'));
      await settle();
      expect(clipboard.hasText).toHaveBeenCalledTimes(2);
      expect(copiedTextButton()?.textContent).toBe(COPY.openCopiedText);

      window.dispatchEvent(new Event('focus'));
      await settle();
      expect(clipboard.hasText).toHaveBeenCalledTimes(2);
      expect(root.querySelectorAll('[data-action="open-copied-text"]')).toHaveLength(1);
    });

    it('asks again on focus for a sheet opened while the page was hidden', async () => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      const clipboard = fakeClipboard();
      clipboard.hasText.mockResolvedValueOnce(false);
      mount({ nativeClipboard: clipboard });
      click('[data-action="open-youtube-link-sheet"]');
      await settle();

      Reflect.deleteProperty(document, 'visibilityState');
      window.dispatchEvent(new Event('focus'));
      await settle();
      expect(copiedTextButton()).not.toBeNull();
    });

    it('does not ask again on focus for a sheet opened with the focus, or once the sheet closed', async () => {
      const clipboard = fakeClipboard(LINK, false);
      mount({ nativeClipboard: clipboard });
      click('[data-action="open-youtube-link-sheet"]');
      await settle();
      window.dispatchEvent(new Event('focus'));
      await settle();
      expect(clipboard.hasText).toHaveBeenCalledOnce();

      click('[data-sheet="add-song"] [data-action="close-sheet"]');
      vi.mocked(document.hasFocus).mockReturnValue(false);
      click('[data-action="open-youtube-link-sheet"]');
      click('[data-sheet="add-song"] [data-action="close-sheet"]');
      await settle();
      window.dispatchEvent(new Event('focus'));
      await settle();
      expect(clipboard.hasText).toHaveBeenCalledTimes(2);
    });

    it('offers the copied link in the sheet a blocked video opens over Practice, and keeps it through a redraw', async () => {
      const clipboard = fakeClipboard('https://example.com/');
      const app = await openBlockedYouTubePractice({ nativeClipboard: clipboard });
      click('[data-youtube-panel] [data-action="open-add-song-sheet"]');
      await settle();

      expect(clipboard.hasText).toHaveBeenCalledOnce();
      expect(clipboard.readText).not.toHaveBeenCalled();
      expect(copiedTextButton()?.textContent).toBe(COPY.openCopiedText);
      // A redraw of Practice draws the sheet again from its state.
      app.setYouTubePlayerStatus('failed', []);
      expect(sheetOpen()).toBe(true);
      expect(root.querySelectorAll('[data-action="open-copied-text"]')).toHaveLength(1);
      copiedTextButton()?.click();
      await settle();
      expect(linkInput().value).toBe('https://example.com/');
      expect(linkMessage()).toBe(COPY.rejection['not-youtube']);
      expect(view()).toBe('practice');
    });

    it('offers the copied link in the sheet of My songs too, and keeps it through a redraw', async () => {
      const clipboard = fakeClipboard();
      const app = mount({ nativeClipboard: clipboard });
      click('[data-action="open-my-songs"]');
      click('[data-action="open-add-song-sheet"]');
      await settle();

      expect(copiedTextButton()?.textContent).toBe(COPY.openCopiedText);
      type(linkInput(), 'abc');
      app.setTemplates([createTemplate()]);
      expect(root.querySelectorAll('[data-action="open-copied-text"]')).toHaveLength(1);
      expect(linkInput().value).toBe('abc');
    });
  });

  describe('the YouTube item of onboarding ③', () => {
    const toStep3 = () => {
      click('[data-action="onboarding-next"]');
      click('[data-action="onboarding-later"]');
    };

    it('comes first with its line, saves onboarding finished and opens Home\'s sheet on the link field', async () => {
      const onOnboardingCompleted = vi.fn();
      mount({ showOnboarding: true, onOnboardingCompleted });
      toStep3();
      const options = Array.from(root.querySelectorAll<HTMLElement>('.onboarding-options [data-action]'), (option) => option.dataset.action);
      expect(options[0]).toBe('onboarding-youtube-link');
      expect(options[1]).toBe('pick-song-file');
      expect(element('[data-action="onboarding-youtube-link"]').textContent).toBe(COPY.linkTile);
      expect(element('[data-onboarding-youtube-note]').textContent).toBe('YouTube에서 복사한 링크로 연습해요');

      click('[data-action="onboarding-youtube-link"]');
      await settle();

      expect(onOnboardingCompleted).toHaveBeenCalledOnce();
      expect(view()).toBe('home');
      expect(sheetOpen()).toBe(true);
      expect(document.activeElement).toBe(linkInput());
    });

    it('lets a due ad choice ask first, and opens Home\'s sheet on the link field once it was saved', async () => {
      const saving = createDeferred<boolean>();
      const onOnboardingCompleted = vi.fn();
      mount({ showOnboarding: true, onOnboardingCompleted, adConsent: 'unknown', practiceVisited: true, onAdChoice: () => saving.promise });
      toStep3();

      click('[data-action="onboarding-youtube-link"]');
      await settle();
      expect(onOnboardingCompleted).toHaveBeenCalledOnce();
      expect(view()).toBe('home');
      expect(adChoice()).not.toBeNull();
      expect(sheetOpen()).toBe(false);

      click('[data-sheet="ad-choice"] [data-action="choose-ad-consent"]');
      await settle();
      expect(sheetOpen()).toBe(false);
      saving.resolve(true);
      await settle();

      expect(adChoice()).toBeNull();
      expect(sheetOpen()).toBe(true);
      expect(document.activeElement).toBe(linkInput());
    });

    it('keeps the sheet shut while an ad choice that could not be saved still asks', async () => {
      mount({ showOnboarding: true, onOnboardingCompleted: vi.fn(), adConsent: 'unknown', practiceVisited: true, onAdChoice: async () => false });
      toStep3();
      click('[data-action="onboarding-youtube-link"]');
      await settle();

      click('[data-sheet="ad-choice"] [data-action="choose-ad-consent"]');
      await settle();

      expect(adChoice()).not.toBeNull();
      expect(sheetOpen()).toBe(false);
    });

    it.each(['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const)('writes the YouTube item and its line in %s', (locale) => {
      mount({ locale, languagePreference: locale, showOnboarding: true, onOnboardingCompleted: vi.fn() });
      toStep3();

      expect(element('[data-action="onboarding-youtube-link"]').textContent).toBe(youtubeCopy(locale).linkTile);
      expect(element('[data-onboarding-youtube-note]').textContent).toBe(onboardingCopy(locale).youtubeOptionNote);
      expect(element('[data-action="onboarding-youtube-link"]').getAttribute('aria-describedby')).toBe(element('[data-onboarding-youtube-note]').id);
    });

    it('opens on the web too', async () => {
      mount({ platform: 'web', showOnboarding: true, onOnboardingCompleted: vi.fn() });
      toStep3();

      click('[data-action="onboarding-youtube-link"]');
      await settle();

      expect(view()).toBe('home');
      expect(sheetOpen()).toBe(true);
    });

    it('takes no press while ③ prepares a song from a file', async () => {
      const onOnboardingCompleted = vi.fn();
      mount({ showOnboarding: true, onOnboardingCompleted, onAddSongFile: () => new Promise(() => undefined) });
      toStep3();
      const input = element<HTMLInputElement>('input[type="file"][data-song-file-input]');
      Object.defineProperty(input, 'files', { value: [new File(['x'], 'x.mp3', { type: 'audio/mpeg' })], configurable: true });
      input.dispatchEvent(new Event('change', { bubbles: true }));

      expect(element('[data-action="onboarding-youtube-link"]').disabled).toBe(true);
      element('[data-action="onboarding-youtube-link"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await settle();

      expect(view()).toBe('onboarding');
      expect(onOnboardingCompleted).not.toHaveBeenCalled();
    });
  });
});
