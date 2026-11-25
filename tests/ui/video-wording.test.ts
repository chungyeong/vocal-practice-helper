// @vitest-environment jsdom

import { appSourceCopy, localizeAppCopy, practiceRuntimeMessage, practiceScreenCopy, settingsDataCopy, uiFeedbackMessage, type AppLocale } from '../../src/i18n/catalog';
import type { LocalRecording, RecordingSummary } from '../../src/storage/local-store';
import { renderApp as renderProductionApp, type LocalPracticeApp } from '../../src/ui/app';

// Redesign 2026-11 §6 "녹음·녹화 문구 개정" (owner feedback 11): with the camera on, what the app does is "녹화"
// (ja 録画, zh-CN 录像, zh-TW 錄影); a sound-only recording stays "녹음". The words that cover both kinds are not
// touched here.

const CHANGING = ['ko', 'ja', 'zh-CN', 'zh-TW'] as const;
const AUDIO_WORD: Record<(typeof CHANGING)[number], string> = { ko: '녹음', ja: '録音', 'zh-CN': '录音', 'zh-TW': '錄音' };
const VIDEO_WORD: Record<(typeof CHANGING)[number], string> = { ko: '녹화', ja: '録画', 'zh-CN': '录像', 'zh-TW': '錄影' };

function settle(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function summary(overrides: Partial<RecordingSummary> = {}): RecordingSummary {
  return {
    id: 'recording-1',
    templateId: 'template-1',
    templateName: 'Chorus',
    hasVideo: true,
    durationMs: 65_000,
    sizeBytes: 2_400_000,
    createdAt: Date.UTC(2026, 6, 1, 12, 0, 0),
    ...overrides
  };
}

function recording(overrides: Partial<LocalRecording> = {}): LocalRecording {
  const hasVideo = overrides.hasVideo ?? true;
  return {
    id: 'recording-1',
    templateId: 'template-1',
    mimeType: hasVideo ? 'video/webm' : 'audio/webm',
    hasVideo,
    width: hasVideo ? 640 : null,
    height: hasVideo ? 480 : null,
    frameRate: hasVideo ? 30 : null,
    audioBitrate: 128_000,
    durationMs: 65_000,
    createdAt: 1,
    isFinal: true,
    blob: new Blob(['take'], { type: hasVideo ? 'video/webm' : 'audio/webm' }),
    pitchSamples: [],
    ...overrides
  };
}

describe('the practice screen says 녹화 when the recording mode is the camera', () => {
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
  });

  function mount(locale: AppLocale = 'ko') {
    const app = renderProductionApp(root, { locale, languagePreference: locale, onStartPitchMonitor: () => undefined });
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
  const message = () => root.querySelector('.practice-message')?.textContent ?? '';
  const setMode = (mode: 'audio' | 'camera') => root.querySelector<HTMLButtonElement>(`[data-recording-mode="${mode}"]`)?.click();

  async function openSong(locale: AppLocale = 'ko') {
    const app = mount(locale);
    app.navigate('practice');
    await settle();
    return app;
  }

  async function openFreeSing(locale: AppLocale = 'ko') {
    const app = mount(locale);
    root.querySelector<HTMLButtonElement>('[data-action="start-free-sing"]')?.click();
    await vi.waitFor(() => expect(root.querySelector<HTMLElement>('[data-view]')?.dataset.view).toBe('practice'));
    await settle();
    return app;
  }

  it('words the switch of a song in Korean for the camera and for sound only', async () => {
    const app = await openSong();
    expect(record().textContent).toBe('녹음');
    expect(record().getAttribute('aria-label')).toBe('녹음 켜기');

    setMode('camera');
    expect(record().textContent).toBe('녹화');
    expect(record().getAttribute('aria-label')).toBe('녹화 켜기');

    app.setRecordingState('on');
    expect(record().textContent).toBe('녹화 켬');
    expect(record().getAttribute('aria-label')).toBe('녹화 끄기');
    expect(message()).toBe('재생하면 A부터 녹화해요');
    app.setPlaybackState('playing');
    expect(message()).toBe('다음 반복을 녹화해요');

    app.setRecordingState('take-recording');
    expect(record().textContent).toBe('녹화 중');
    expect(record().getAttribute('aria-label')).toBe('녹화 끄기');
    expect(message()).toBe('녹화 중');
  });

  it('keeps sound only as it was: 녹음 on the button, its name and the lines', async () => {
    const app = await openSong();

    app.setRecordingState('on');
    expect(record().textContent).toBe('녹음 켬');
    expect(record().getAttribute('aria-label')).toBe('녹음 끄기');
    expect(message()).toBe('재생하면 A부터 녹음해요');
    app.setPlaybackState('playing');
    expect(message()).toBe('다음 반복을 녹음해요');
    app.setRecordingState('take-recording');
    expect(record().textContent).toBe('녹음 중');
    expect(message()).toBe('녹음 중');
    expect(record().textContent).not.toContain('녹화');
    expect(message()).not.toContain('녹화');
  });

  it('switches the button at once when the recording mode changes, and back, on the same Practice screen', async () => {
    await openSong();

    setMode('camera');
    expect(root.querySelector('[data-view]')?.getAttribute('data-view')).toBe('practice');
    expect(record().textContent).toBe('녹화');
    expect(record().getAttribute('aria-label')).toBe('녹화 켜기');
    setMode('audio');
    expect(root.querySelector('[data-view]')?.getAttribute('data-view')).toBe('practice');
    expect(record().textContent).toBe('녹음');
    expect(record().getAttribute('aria-label')).toBe('녹음 켜기');
  });

  it('words free singing as start and save of a video recording', async () => {
    const app = await openFreeSing();
    expect(record().getAttribute('aria-label')).toBe('녹음 시작');

    setMode('camera');
    expect(record().textContent).toBe('녹화');
    expect(record().getAttribute('aria-label')).toBe('녹화 시작');
    app.setRecordingActive(true);
    expect(record().textContent).toBe('녹화 중');
    expect(record().getAttribute('aria-label')).toBe('녹화 저장');
    app.setRecordingActive(false);
    expect(record().getAttribute('aria-label')).toBe('녹화 시작');
  });

  it('words free singing as before for sound only', async () => {
    const app = await openFreeSing();

    app.setRecordingActive(true);

    expect(record().textContent).toBe('녹음 중');
    expect(record().getAttribute('aria-label')).toBe('녹음 저장');
  });

  it('asks the first-recording question with a video start button for the camera and an audio one otherwise', async () => {
    await openFreeSing();
    record().click();
    expect(root.querySelector('[data-action="confirm-start-recording"]')?.textContent).toBe('녹음 시작');

    root.querySelector<HTMLButtonElement>('[data-action="cancel-recording-preflight"]')?.click();
    setMode('camera');
    record().click();
    expect(root.querySelector('[data-action="confirm-start-recording"]')?.textContent).toBe('녹화 시작');
  });

  it('passes the chosen mode on when the record button is pressed', async () => {
    const onToggleRecording = vi.fn(async () => true);
    const app = renderProductionApp(root, { locale: 'ko', languagePreference: 'ko', onStartPitchMonitor: () => undefined, onToggleRecording });
    apps.push(app);
    app.navigate('practice');
    await settle();
    setMode('camera');

    record().click();
    root.querySelector<HTMLButtonElement>('[data-action="confirm-start-recording"]')?.click();

    await vi.waitFor(() => expect(onToggleRecording).toHaveBeenCalledWith('camera'));
  });

  // The words follow what is recorded: a camera that cannot be used falls back to sound only (redesign §6, the video
  // wording amendment), and the recorder tells the app so.
  it('says 녹음 when the recorder says the camera fell back to sound only, and 녹화 when it holds video', async () => {
    const app = await openSong();
    setMode('camera');
    app.setRecordingState('on');
    expect(record().textContent).toBe('녹화 켬');
    expect(message()).toBe('재생하면 A부터 녹화해요');

    app.setRecordingVideo(false);
    expect(record().textContent).toBe('녹음 켬');
    expect(record().getAttribute('aria-label')).toBe('녹음 끄기');
    expect(message()).toBe('재생하면 A부터 녹음해요');
    app.setPlaybackState('playing');
    expect(message()).toBe('다음 반복을 녹음해요');
    app.setRecordingState('take-recording');
    expect(record().textContent).toBe('녹음 중');
    expect(message()).toBe('녹음 중');

    app.setRecordingVideo(true);
    expect(record().textContent).toBe('녹화 중');
    expect(message()).toBe('녹화 중');
  });

  it('keeps 녹화 for the camera when the recorder says it holds video', async () => {
    const app = await openSong();
    setMode('camera');

    app.setRecordingVideo(true);
    app.setRecordingState('on');

    expect(record().textContent).toBe('녹화 켬');
    expect(record().getAttribute('aria-label')).toBe('녹화 끄기');
  });

  it('follows the chosen mode again once the recording mode is off after a fall back', async () => {
    const app = await openSong();
    setMode('camera');
    app.setRecordingState('on');
    app.setRecordingVideo(false);
    expect(record().textContent).toBe('녹음 켬');

    app.setRecordingState('idle');

    expect(record().textContent).toBe('녹화');
    expect(record().getAttribute('aria-label')).toBe('녹화 켜기');
  });

  it('words free singing after a fall back as a sound recording', async () => {
    const app = await openFreeSing();
    setMode('camera');
    app.setRecordingActive(true);
    app.setRecordingVideo(false);

    expect(record().textContent).toBe('녹음 중');
    expect(record().getAttribute('aria-label')).toBe('녹음 저장');
  });

  it('ignores what a recorder holds once the button is idle, so a late answer does not outlast the recording mode', async () => {
    const app = await openSong();
    setMode('camera');

    app.setRecordingVideo(false);
    expect(record().textContent).toBe('녹화');
    expect(record().getAttribute('aria-label')).toBe('녹화 켜기');
    setMode('audio');
    app.setRecordingVideo(true);
    expect(record().textContent).toBe('녹음');
    expect(record().getAttribute('aria-label')).toBe('녹음 켜기');
  });

  it.each(CHANGING)('words the button and its name of a video recording in %s with the video word and not the audio word', async (locale) => {
    const app = await openSong(locale);
    const copy = practiceScreenCopy(locale);
    setMode('camera');

    const states: Array<[string, string, string]> = [];
    states.push([record().textContent ?? '', record().getAttribute('aria-label') ?? '', copy.recordVideoLabel]);
    app.setRecordingState('on');
    states.push([record().textContent ?? '', record().getAttribute('aria-label') ?? '', copy.recordOnVideoLabel]);
    app.setRecordingState('take-recording');
    states.push([record().textContent ?? '', record().getAttribute('aria-label') ?? '', copy.recordingVideoLabel]);

    for (const [label, name, expected] of states) {
      expect(label).toBe(expected);
      expect(label).toContain(VIDEO_WORD[locale]);
      expect(label).not.toContain(AUDIO_WORD[locale]);
      expect(name).toContain(VIDEO_WORD[locale]);
      expect(name).not.toContain(AUDIO_WORD[locale]);
    }
    expect(message()).toBe(practiceRuntimeMessage(locale, 'take-recording', { video: true }));
    app.setRecordingState('on');
    expect(message()).toBe(practiceRuntimeMessage(locale, 'record-on-idle', { video: true }));
    app.setPlaybackState('playing');
    expect(message()).toBe(practiceRuntimeMessage(locale, 'take-armed', { video: true }));
  });

  it.each(CHANGING)('keeps the audio word on the button of sound only in %s', async (locale) => {
    const app = await openSong(locale);

    app.setRecordingState('on');

    expect(record().textContent).toContain(AUDIO_WORD[locale]);
    expect(record().getAttribute('aria-label')).toContain(AUDIO_WORD[locale]);
    expect(record().textContent).not.toContain(VIDEO_WORD[locale]);
  });

  it.each(['en', 'es'] as const)('says the same for both kinds in %s', async (locale) => {
    const app = await openSong(locale);
    app.setRecordingState('on');
    const audio = [record().textContent, record().getAttribute('aria-label'), message()];

    setMode('camera');

    expect([record().textContent, record().getAttribute('aria-label'), message()]).toEqual(audio);
  });

  it('keeps every record button label of a video recording on one line at 320 px: no longer than the audio label', () => {
    for (const locale of ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const) {
      const copy = practiceScreenCopy(locale);
      expect(copy.recordVideoLabel.length, locale).toBeLessThanOrEqual(copy.recordLabel.length);
      expect(copy.recordingVideoLabel.length, locale).toBeLessThanOrEqual(copy.recordingLabel.length);
      expect(copy.recordOnVideoLabel.length, locale).toBeLessThanOrEqual(copy.recordOnLabel.length);
    }
    expect(localizeAppCopy('ko', appSourceCopy.saveRecordingVideoAction)).toBe('녹화 저장');
  });
});

describe('a saved video recording is called 녹화, a sound-only one 녹음', () => {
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

  async function openSettings(options: Parameters<typeof renderProductionApp>[1], summaries: RecordingSummary[]) {
    const app = renderProductionApp(root, { locale: 'ko', languagePreference: 'ko', onStartPitchMonitor: () => undefined, onListRecordings: async () => summaries, ...options });
    root.querySelector<HTMLButtonElement>('[data-action="open-settings"]')?.click();
    await vi.waitFor(() => expect(root.querySelector(`[data-saved-recording-id="${summaries[0].id}"]`)).not.toBeNull());
    return app;
  }

  const settingsMessage = () => root.querySelector('.settings-message')?.textContent;

  it('lists the kind of a video recording as 영상 녹화 and a sound-only one as 오디오 녹음', async () => {
    await openSettings({}, [summary({ id: 'video-1' }), summary({ id: 'audio-1', hasVideo: false })]);

    expect(root.querySelector('[data-saved-recording-id="video-1"]')?.textContent).toContain('영상 녹화');
    expect(root.querySelector('[data-saved-recording-id="audio-1"]')?.textContent).toContain('오디오 녹음');
    expect(root.querySelector('[data-saved-recording-id="video-1"]')?.textContent).not.toContain('영상 녹음');
  });

  it('asks to delete one video recording as a 녹화 and one sound-only recording as a 녹음', async () => {
    await openSettings({}, [summary({ id: 'video-1' }), summary({ id: 'audio-1', hasVideo: false })]);

    root.querySelector<HTMLButtonElement>('[data-action="request-delete-saved-recording"][data-recording-id="video-1"]')?.click();
    const videoDialog = root.querySelector('.confirm-dialog');
    expect(videoDialog?.querySelector('h2')?.textContent).toBe('이 녹화를 삭제할까요?');
    expect(videoDialog?.textContent).toContain('이 녹화와 피치 기록은 이 기기에서 삭제되며 되돌릴 수 없습니다.');
    expect(videoDialog?.textContent).not.toContain('녹음');
    root.querySelector<HTMLButtonElement>('[data-action="cancel-delete-saved-recording"]')?.click();

    root.querySelector<HTMLButtonElement>('[data-action="request-delete-saved-recording"][data-recording-id="audio-1"]')?.click();
    const audioDialog = root.querySelector('.confirm-dialog');
    expect(audioDialog?.querySelector('h2')?.textContent).toBe('이 녹음을 삭제할까요?');
    expect(audioDialog?.textContent).toContain('이 녹음과 피치 기록은 이 기기에서 삭제되며 되돌릴 수 없습니다.');
    expect(audioDialog?.textContent).not.toContain('녹화');
  });

  it.each([
    ['ja', '録画', '録音'],
    ['zh-CN', '录像', '录音'],
    ['zh-TW', '錄影', '錄音']
  ] as const)('asks to delete one video recording with the video word in %s', async (locale, videoWord, audioWord) => {
    renderProductionApp(root, { locale, languagePreference: locale, onStartPitchMonitor: () => undefined, onListRecordings: async () => [summary({ id: 'video-1' }), summary({ id: 'audio-1', hasVideo: false })] });
    root.querySelector<HTMLButtonElement>('[data-action="open-settings"]')?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-saved-recording-id="video-1"]')).not.toBeNull());

    root.querySelector<HTMLButtonElement>('[data-action="request-delete-saved-recording"][data-recording-id="video-1"]')?.click();
    expect(root.querySelector('.confirm-dialog')?.textContent).toContain(videoWord);
    expect(root.querySelector('.confirm-dialog')?.textContent).not.toContain(audioWord);
    root.querySelector<HTMLButtonElement>('[data-action="cancel-delete-saved-recording"]')?.click();
    root.querySelector<HTMLButtonElement>('[data-action="request-delete-saved-recording"][data-recording-id="audio-1"]')?.click();
    expect(root.querySelector('.confirm-dialog')?.textContent).toContain(audioWord);
    expect(root.querySelector('.confirm-dialog')?.textContent).not.toContain(videoWord);
  });

  it.each(['en', 'es'] as const)('words the delete window of a video recording like a sound-only one in %s', async (locale) => {
    renderProductionApp(root, { locale, languagePreference: locale, onStartPitchMonitor: () => undefined, onListRecordings: async () => [summary({ id: 'video-1' })] });
    root.querySelector<HTMLButtonElement>('[data-action="open-settings"]')?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-saved-recording-id="video-1"]')).not.toBeNull());

    root.querySelector<HTMLButtonElement>('[data-action="request-delete-saved-recording"]')?.click();

    expect(root.querySelector('.confirm-dialog h2')?.textContent).toBe(settingsDataCopy(locale).recordingDeleteDialogTitle);
  });

  it('tells that a video recording was not found as a 녹화 and a sound-only one as a 녹음', async () => {
    await openSettings({ onOpenSavedRecording: async () => null }, [summary({ id: 'video-1' }), summary({ id: 'audio-1', hasVideo: false })]);

    root.querySelector<HTMLButtonElement>('[data-action="open-saved-recording"][data-recording-id="video-1"]')?.click();
    await vi.waitFor(() => expect(settingsMessage()).toBe(uiFeedbackMessage('ko', 'recording-open-missing', { video: true })));
    expect(settingsMessage()).toBe('이 녹화를 찾을 수 없습니다. 다른 탭에서 삭제되었을 수 있어 목록에서 뺐습니다.');

    root.querySelector<HTMLButtonElement>('[data-action="open-saved-recording"][data-recording-id="audio-1"]')?.click();
    await vi.waitFor(() => expect(settingsMessage()).toBe(uiFeedbackMessage('ko', 'recording-open-missing')));
    expect(settingsMessage()).toContain('이 녹음을');
  });

  it('tells that a video recording cannot be played as a 녹화 and a sound-only one as a 녹음', async () => {
    await openSettings({ onOpenSavedRecording: async (id) => recording({ id, hasVideo: id === 'video-1', blob: new Blob([]) }) }, [summary({ id: 'video-1' }), summary({ id: 'audio-1', hasVideo: false })]);

    root.querySelector<HTMLButtonElement>('[data-action="open-saved-recording"][data-recording-id="video-1"]')?.click();
    await vi.waitFor(() => expect(settingsMessage()).toBe('이 녹화는 이 기기에서 재생할 수 없습니다. 목록에서 삭제할 수 있습니다.'));

    root.querySelector<HTMLButtonElement>('[data-action="open-saved-recording"][data-recording-id="audio-1"]')?.click();
    await vi.waitFor(() => expect(settingsMessage()).toBe('이 녹음은 이 기기에서 재생할 수 없습니다. 목록에서 삭제할 수 있습니다.'));
  });

  it('tells that a video recording could not be opened as a 녹화 and a sound-only one as a 녹음', async () => {
    await openSettings({ onOpenSavedRecording: async () => {
      throw new Error('IndexedDB internal detail');
    } }, [summary({ id: 'video-1' }), summary({ id: 'audio-1', hasVideo: false })]);

    root.querySelector<HTMLButtonElement>('[data-action="open-saved-recording"][data-recording-id="video-1"]')?.click();
    await vi.waitFor(() => expect(settingsMessage()).toBe('녹화를 열지 못했습니다. 다시 시도하세요.'));

    root.querySelector<HTMLButtonElement>('[data-action="open-saved-recording"][data-recording-id="audio-1"]')?.click();
    await vi.waitFor(() => expect(settingsMessage()).toBe('녹음을 열지 못했습니다. 다시 시도하세요.'));
  });

  it('says a failed delete of a saved video as 녹화 and of a sound recording as 녹음, in Settings', async () => {
    await openSettings({ onDeleteRecording: async () => {
      throw new Error('IndexedDB internal detail');
    } }, [summary({ id: 'video-1' }), summary({ id: 'audio-1', hasVideo: false })]);

    root.querySelector<HTMLButtonElement>('[data-action="request-delete-saved-recording"][data-recording-id="video-1"]')?.click();
    root.querySelector<HTMLButtonElement>('[data-action="confirm-delete-saved-recording"]')?.click();
    await vi.waitFor(() => expect(settingsMessage()).toBe('녹화를 삭제하지 못했습니다. 다시 시도하세요.'));

    root.querySelector<HTMLButtonElement>('[data-action="request-delete-saved-recording"][data-recording-id="audio-1"]')?.click();
    root.querySelector<HTMLButtonElement>('[data-action="confirm-delete-saved-recording"]')?.click();
    await vi.waitFor(() => expect(settingsMessage()).toBe('녹음을 삭제하지 못했습니다. 다시 시도하세요.'));
  });

  it.each(['ja', 'zh-CN', 'zh-TW'] as const)('says a failed delete of a saved video with the video word in %s', async (locale) => {
    renderProductionApp(root, {
      locale, languagePreference: locale, onStartPitchMonitor: () => undefined, onListRecordings: async () => [summary({ id: 'video-1' })],
      onDeleteRecording: async () => {
        throw new Error('IndexedDB internal detail');
      }
    });
    root.querySelector<HTMLButtonElement>('[data-action="open-settings"]')?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-saved-recording-id="video-1"]')).not.toBeNull());

    root.querySelector<HTMLButtonElement>('[data-action="request-delete-saved-recording"]')?.click();
    root.querySelector<HTMLButtonElement>('[data-action="confirm-delete-saved-recording"]')?.click();

    await vi.waitFor(() => expect(settingsMessage()).toBe(settingsDataCopy(locale).recordingVideoDeleteFailed));
    expect(settingsMessage()).toContain(VIDEO_WORD[locale]);
    expect(settingsMessage()).not.toContain(AUDIO_WORD[locale]);
  });

  it('says a failed delete on the result page as 녹화 for a video and 녹음 for a sound recording', async () => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:result'), revokeObjectURL: vi.fn() });
    const app = renderProductionApp(root, {
      locale: 'ko', languagePreference: 'ko', onStartPitchMonitor: () => undefined,
      onDeleteRecording: async () => {
        throw new Error('IndexedDB internal detail');
      }
    });

    app.showRecording(recording());
    root.querySelector<HTMLButtonElement>('[data-action="request-delete-recording"]')?.click();
    root.querySelector<HTMLButtonElement>('[data-action="confirm-delete-recording"]')?.click();
    await vi.waitFor(() => expect(root.textContent).toContain('녹화를 삭제하지 못했습니다. 다시 시도하세요.'));
    expect(root.textContent).not.toContain('녹음을 삭제하지 못했습니다.');

    app.showRecording(recording({ id: 'audio-1', hasVideo: false }));
    root.querySelector<HTMLButtonElement>('[data-action="request-delete-recording"]')?.click();
    root.querySelector<HTMLButtonElement>('[data-action="confirm-delete-recording"]')?.click();
    await vi.waitFor(() => expect(root.textContent).toContain('녹음을 삭제하지 못했습니다. 다시 시도하세요.'));
    expect(root.textContent).not.toContain('녹화를 삭제하지 못했습니다.');
  });

  it('names the video of the result page 로컬 비디오 녹화 and its sound-only player 로컬 오디오 녹음', () => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:result'), revokeObjectURL: vi.fn() });
    const app = renderProductionApp(root, { locale: 'ko', languagePreference: 'ko', onStartPitchMonitor: () => undefined });

    app.showRecording(recording());
    expect(root.querySelector('video[data-local-media]')?.getAttribute('aria-label')).toBe('로컬 비디오 녹화');

    app.showRecording(recording({ id: 'audio-1', hasVideo: false }));
    expect(root.querySelector('audio[data-local-media]')?.getAttribute('aria-label')).toBe('로컬 오디오 녹음');
  });

  it('asks to delete the video of the result page as a 녹화 and a sound-only one as a 녹음', () => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:result'), revokeObjectURL: vi.fn() });
    const app = renderProductionApp(root, { locale: 'ko', languagePreference: 'ko', onStartPitchMonitor: () => undefined });

    app.showRecording(recording());
    root.querySelector<HTMLButtonElement>('[data-action="request-delete-recording"]')?.click();
    const videoDialog = root.querySelector('[role="alertdialog"]');
    expect(videoDialog?.textContent).toContain('녹화 결과를 삭제할까요?');
    expect(videoDialog?.textContent).toContain('이 녹화와 피치 기록은 이 기기에서 삭제되며 되돌릴 수 없습니다.');
    expect(videoDialog?.textContent).not.toContain('녹음');
    root.querySelector<HTMLButtonElement>('[data-action="cancel-delete-recording"]')?.click();

    app.showRecording(recording({ id: 'audio-1', hasVideo: false }));
    root.querySelector<HTMLButtonElement>('[data-action="request-delete-recording"]')?.click();
    const audioDialog = root.querySelector('[role="alertdialog"]');
    expect(audioDialog?.textContent).toContain('녹음 결과를 삭제할까요?');
    expect(audioDialog?.textContent).toContain('이 녹음과 피치 기록은 이 기기에서 삭제되며 되돌릴 수 없습니다.');
    expect(audioDialog?.textContent).not.toContain('녹화');
  });

  it.each(['ja', 'zh-CN', 'zh-TW'] as const)('asks to delete the video of the result page with the video word in %s', (locale) => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:result'), revokeObjectURL: vi.fn() });
    const app = renderProductionApp(root, { locale, languagePreference: locale, onStartPitchMonitor: () => undefined });

    app.showRecording(recording());
    root.querySelector<HTMLButtonElement>('[data-action="request-delete-recording"]')?.click();

    const dialog = root.querySelector('[role="alertdialog"]')?.textContent ?? '';
    expect(dialog).toContain(VIDEO_WORD[locale]);
    expect(dialog).not.toContain(AUDIO_WORD[locale]);
    expect(dialog).not.toMatch(/[ㄱ-ㅎㅏ-ㅣ가-힣]/);
  });
});

// Owner decision 2026-11-25: a word that covers both kinds is "녹음·녹화" (ja 録音・録画, zh-CN 录音/录像, zh-TW 錄音/錄影);
// each row of the list keeps its own kind.
describe('the words that cover both kinds say 녹음·녹화', () => {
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

  async function openSettings(locale: AppLocale, summaries: RecordingSummary[]) {
    const app = renderProductionApp(root, { locale, languagePreference: locale, onStartPitchMonitor: () => undefined, onListRecordings: async () => summaries });
    root.querySelector<HTMLButtonElement>('[data-action="open-settings"]')?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-saved-recordings]')).not.toBeNull());
    await settle();
    return app;
  }

  it('titles the saved list 저장된 녹음·녹화, describes it so, and keeps each row to its own kind', async () => {
    await openSettings('ko', [summary({ id: 'video-1' }), summary({ id: 'audio-1', hasVideo: false })]);

    const list = root.querySelector('[data-saved-recordings]');
    expect(list?.querySelector('h3')?.textContent).toBe('저장된 녹음·녹화');
    expect(list?.textContent).toContain('확정한 녹음·녹화는 이 기기에만 저장됩니다.');
    expect(list?.querySelector('[data-saved-recordings-count]')?.textContent).toBe('녹음·녹화 2개');
    expect(list?.querySelector('[data-saved-recording-id="video-1"]')?.textContent).toContain('영상 녹화');
    expect(list?.querySelector('[data-saved-recording-id="audio-1"]')?.textContent).toContain('오디오 녹음');
    expect(root.querySelector('[data-local-data-controls]')?.textContent).toContain('녹음·녹화');
  });

  it('says 저장된 녹음·녹화가 없습니다 for an empty list', async () => {
    const app = renderProductionApp(root, { locale: 'ko', languagePreference: 'ko', onStartPitchMonitor: () => undefined, onListRecordings: async () => [] });
    root.querySelector<HTMLButtonElement>('[data-action="open-settings"]')?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-saved-recordings-empty]')).not.toBeNull());

    expect(root.querySelector('[data-saved-recordings]')?.textContent).toContain('저장된 녹음·녹화가 없습니다.');
    app.destroy();
  });

  it.each(['ja', 'zh-CN', 'zh-TW'] as const)('words the list of %s with both words, and the rows with their own', async (locale) => {
    await openSettings(locale, [summary({ id: 'video-1' }), summary({ id: 'audio-1', hasVideo: false })]);

    const title = root.querySelector('[data-saved-recordings] h3')?.textContent ?? '';
    expect(title).toContain(AUDIO_WORD[locale]);
    expect(title).toContain(VIDEO_WORD[locale]);
    expect(root.querySelector('[data-saved-recordings-count]')?.textContent).toContain(VIDEO_WORD[locale]);
    expect(root.querySelector('[data-saved-recordings-count]')?.textContent).toContain(AUDIO_WORD[locale]);
  });

  it.each(['en', 'es'] as const)('keeps the one word of %s for the list', async (locale) => {
    await openSettings(locale, [summary()]);

    expect(root.querySelector('[data-saved-recordings] h3')?.textContent).toBe(settingsDataCopy(locale).recordingsTitle);
    expect(root.querySelector('[data-saved-recordings] h3')?.textContent).not.toContain('·');
  });

  it('names the recording mode 녹음·녹화 방식 in the practice settings', async () => {
    const app = renderProductionApp(root, { locale: 'ko', languagePreference: 'ko', onStartPitchMonitor: () => undefined });
    app.navigate('practice');
    await settle();

    expect(root.querySelector('[data-sheet-row="recording-mode"]')?.textContent).toContain('녹음·녹화 방식');
    expect(root.querySelector('[data-sheet-row="recording-mode"]')?.textContent).not.toContain('녹음 방식');
    app.destroy();
  });

  it('says 아직 녹음·녹화한 테이크가 없어요 on the empty history', async () => {
    const app = renderProductionApp(root, { locale: 'ko', languagePreference: 'ko', onStartPitchMonitor: () => undefined, onListHistory: async () => [] });
    root.querySelector<HTMLButtonElement>('[data-action="open-history"]')?.click();
    await vi.waitFor(() => expect(root.textContent).toContain('아직 녹음·녹화한 테이크가 없어요'));
    app.destroy();
  });
});

describe('the interrupted recordings say 녹음·녹화', () => {
  it('titles the recovery section and its intro with both kinds, with each row keeping its kind', () => {
    const root = document.createElement('div');
    document.body.append(root);
    const app = renderProductionApp(root, { locale: 'ko', languagePreference: 'ko', onStartPitchMonitor: () => undefined });

    app.setRecoverableRecordings([recording({ id: 'partial-video', isFinal: false }), recording({ id: 'partial-audio', hasVideo: false, isFinal: false })]);

    const section = root.querySelector('.recovery-section');
    expect(section?.querySelector('h2')?.textContent).toBe('중단된 녹음·녹화');
    expect(section?.textContent).toContain('녹음·녹화가 정상 종료되지 않았습니다.');
    expect(section?.querySelector('[data-recording-id="partial-video"]')?.textContent).toContain('영상');
    expect(section?.querySelector('[data-recording-id="partial-audio"]')?.textContent).toContain('오디오');
    app.destroy();
    root.remove();
  });
});
