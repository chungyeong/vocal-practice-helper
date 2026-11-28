// @vitest-environment jsdom

import { renderApp as renderProductionApp } from '../../src/ui/app';
import { libraryCopy, settingsDataCopy, warmupProgramCopy, type AppLocale } from '../../src/i18n/catalog';
import type { LocalRecording, PracticeTemplate, RecordingSummary } from '../../src/storage/local-store';

const KOREAN_PATTERN = /[ㄱ-ㅎㅏ-ㅣ가-힣]/;

interface LocaleExpectations {
  deleteRecordingTitle: string;
  resultTitle: string;
  verifyingResult: string;
  interruptedRecordings: string;
  recoverAction: string;
  deletePracticeTitle: string;
}

const NON_KOREAN_LOCALES: readonly [Exclude<AppLocale, 'ko'>, LocaleExpectations][] = [
  ['en', {
    deleteRecordingTitle: 'Delete this recording?',
    resultTitle: 'Your take',
    verifyingResult: 'Checking result playback.',
    interruptedRecordings: 'Interrupted recordings',
    recoverAction: 'Recover',
    deletePracticeTitle: 'Delete this practice?'
  }],
  ['ja', {
    deleteRecordingTitle: '録音結果を削除しますか？',
    resultTitle: 'いま歌った流れ',
    verifyingResult: '結果の再生を確認しています。',
    interruptedRecordings: '中断された録音',
    recoverAction: '復元',
    deletePracticeTitle: 'この練習を削除しますか？'
  }],
  ['zh-CN', {
    deleteRecordingTitle: '要删除录音结果吗？',
    resultTitle: '你刚唱的片段',
    verifyingResult: '正在确认结果播放。',
    interruptedRecordings: '中断的录音',
    recoverAction: '恢复',
    deletePracticeTitle: '要删除此练习吗？'
  }],
  ['zh-TW', {
    deleteRecordingTitle: '要刪除錄音結果嗎？',
    resultTitle: '你剛唱的片段',
    verifyingResult: '正在確認結果播放。',
    interruptedRecordings: '中斷的錄音',
    recoverAction: '復原',
    deletePracticeTitle: '要刪除此練習嗎？'
  }],
  ['es', {
    deleteRecordingTitle: '¿Eliminar el resultado de la grabación?',
    resultTitle: 'Tu toma',
    verifyingResult: 'Comprobando la reproducción del resultado.',
    interruptedRecordings: 'Grabaciones interrumpidas',
    recoverAction: 'Recuperar',
    deletePracticeTitle: '¿Eliminar esta práctica?'
  }]
];

function createTemplate(overrides: Partial<PracticeTemplate> = {}): PracticeTemplate {
  return {
    id: 'template-1',
    name: 'Chorus repeat',
    type: 'song',
    source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 180, sizeBytes: 10, decodeStatus: 'ready', blobKey: 'template-1:source' },
    segment: { startSec: 95, endSec: 112, sourceDurationSec: 180 },
    semitoneShift: -2,
    loopCount: 5,
    restSeconds: 1.5,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  };
}

function createRecording(overrides: Partial<LocalRecording> = {}): LocalRecording {
  return {
    id: 'recording-1',
    templateId: 'template-1',
    mimeType: 'audio/webm;codecs=opus',
    hasVideo: false,
    width: null,
    height: null,
    frameRate: null,
    audioBitrate: 128_000,
    durationMs: 2_000,
    createdAt: 1,
    isFinal: true,
    blob: new Blob(['local'], { type: 'audio/webm;codecs=opus' }),
    pitchSamples: [],
    ...overrides
  };
}

function renderApp(
  root: HTMLElement,
  options: Parameters<typeof renderProductionApp>[1] = {}
) {
  return renderProductionApp(root, {
    onStartPitchMonitor: () => undefined,
    ...options
  });
}

function expectNoKoreanInterface(root: HTMLElement): void {
  expect(root.textContent ?? '').not.toMatch(KOREAN_PATTERN);
  for (const element of root.querySelectorAll<HTMLElement>('[aria-label], [placeholder], [title]')) {
    for (const attribute of ['aria-label', 'placeholder', 'title']) {
      expect(element.getAttribute(attribute) ?? '').not.toMatch(KOREAN_PATTERN);
    }
  }
}

// Opens My songs and the row of the song, whose menu holds Rename and Delete.
function openSongRow(root: HTMLElement, templateId: string): void {
  root.querySelector<HTMLButtonElement>('[data-action="open-my-songs"]')?.click();
  root.querySelector<HTMLButtonElement>(`[data-song-row="${templateId}"] [data-action="toggle-song-row"]`)?.click();
}

function userWarmup(): PracticeTemplate {
  return createTemplate({
    id: 'warmup-1',
    name: 'Morning scale',
    type: 'warmup',
    source: { name: 'app-generated-reference', mimeType: 'application/x-vocal-warmup', durationSec: 30, sizeBytes: 0, decodeStatus: 'ready', blobKey: null },
    segment: null,
    semitoneShift: 0,
    warmup: { kind: 'scale', root: 'C3', startNote: 'C3', highestNote: 'C4', stepDegrees: 2, direction: 'up', bpm: 80, passes: 3 }
  });
}

describe('non-Korean locale coverage for the tabs, dialogs, result, and recovery views', () => {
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

  // Redesign 2026-11 §4 R1-4 and §10 R1 "6개 언어 문구": Home, its resume card, tiles, recent songs and tab bar.
  it.each(NON_KOREAN_LOCALES)('localizes Home with its resume card, tiles, recent songs and tab bar for %s', (locale) => {
    const copy = libraryCopy(locale);
    const app = renderApp(root, { locale, languagePreference: locale, lastPracticeTemplateId: 'template-1' });
    app.setTemplates([createTemplate(), userWarmup()]);

    for (const text of [copy.homeTitle, copy.resumeAction, copy.fileTile, copy.warmupTile, copy.freeSingTile, copy.recentTitle, copy.seeAll, copy.homeTab, copy.mySongsTab]) {
      expect(root.textContent).toContain(text);
    }
    // Redesign §12-2: the resume card's title is its accessible name, not a line of text.
    expect(root.querySelector('[data-resume-card]')?.getAttribute('aria-label')).toBe(copy.resumeTitle);
    expect(root.textContent).not.toContain(copy.resumeTitle);
    expectNoKoreanInterface(root);
  });

  it.each(NON_KOREAN_LOCALES)('localizes My songs, an open song with its sections, takes and menu, the warm-up group and the add-song sheet for %s', async (locale) => {
    const copy = libraryCopy(locale);
    const take: RecordingSummary = { id: 'recording-1', templateId: 'template-1', templateName: 'Chorus repeat', hasVideo: true, durationMs: 65_000, sizeBytes: 10, createdAt: 1 };
    const app = renderApp(root, { locale, languagePreference: locale, onListRecordings: async () => [take] });
    app.setTemplates([createTemplate({ sections: [{ id: 'a', name: 'Chorus', startSec: 95, endSec: 112, memo: 'breathe' }] }), userWarmup()]);
    openSongRow(root, 'template-1');
    await vi.waitFor(() => expect(root.querySelector('[data-action="open-take"]')).not.toBeNull());

    for (const text of [copy.mySongsTitle, copy.mySongsMeta(1), copy.sectionsTitle, copy.wholeSongAction, copy.takesTitle, copy.takeVideo, copy.renameAction, copy.deleteAction, copy.warmupGroupTitle]) {
      expect(root.textContent).toContain(text);
    }
    expectNoKoreanInterface(root);

    root.querySelector<HTMLButtonElement>('[data-action="rename-song"]')?.click();
    expect(root.querySelector('input[name="song-name"]')).not.toBeNull();
    expectNoKoreanInterface(root);

    root.querySelector<HTMLButtonElement>('[data-action="open-add-song-sheet"]')?.click();
    expect(root.querySelector<HTMLElement>('[data-sheet-layer="add-song"]')?.hidden).toBe(false);
    expect(root.querySelector('[data-sheet="add-song"]')?.textContent).toContain(copy.pickFile);
    expectNoKoreanInterface(root);
  });

  it.each(NON_KOREAN_LOCALES)('localizes the template deletion dialog for %s', (locale, expected) => {
    const app = renderApp(root, { locale, languagePreference: locale });
    app.setTemplates([createTemplate()]);
    openSongRow(root, 'template-1');

    root.querySelector<HTMLButtonElement>('[data-action="request-delete-template"]')?.click();

    const dialog = root.querySelector('.confirm-dialog');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain(expected.deletePracticeTitle);
    expectNoKoreanInterface(root);
  });

  it.each(NON_KOREAN_LOCALES)('localizes the recording result view and its deletion dialog for %s', (locale, expected) => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:matrix-result'), revokeObjectURL: vi.fn() });
    const app = renderApp(root, { locale, languagePreference: locale });

    app.showRecording(createRecording());

    expect(root.textContent).toContain(expected.resultTitle);
    expect(root.querySelector('[data-result-media-status]')?.textContent).toBe(expected.verifyingResult);
    expectNoKoreanInterface(root);

    root.querySelector<HTMLButtonElement>('[data-action="request-delete-recording"]')?.click();

    const dialog = root.querySelector('.confirm-dialog');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain(expected.deleteRecordingTitle);
    expectNoKoreanInterface(root);
  });

  it.each(NON_KOREAN_LOCALES)('localizes the interrupted-recording recovery section for %s', (locale, expected) => {
    const app = renderApp(root, { locale, languagePreference: locale });

    app.setRecoverableRecordings([createRecording({ id: 'partial-1', isFinal: false, durationMs: 5_000 })]);

    expect(root.textContent).toContain(expected.interruptedRecordings);
    expect(root.querySelector('[data-action="recover-recording"]')?.textContent).toBe(expected.recoverAction);
    expectNoKoreanInterface(root);
  });

  // Redesign 2026-11 §4 R1-4 자동 기준 분석 제거: S4a has no row that makes the reference again, in any language.
  it.each(NON_KOREAN_LOCALES)('has no rerun row and no progress in the practice settings for %s', async (locale) => {
    const template = createTemplate();
    const app = renderApp(root, { locale, languagePreference: locale, onOpenTemplate: async () => template });
    app.setTemplates([template]);
    root.querySelector<HTMLButtonElement>('[data-action="open-template"]')?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-view="practice"]')).not.toBeNull());
    root.querySelector<HTMLButtonElement>('[data-action="open-practice-settings"]')?.click();

    expect(root.querySelector('[data-sheet-layer="practice-settings"]')?.hasAttribute('hidden')).toBe(false);
    expect(root.querySelector('[data-action="rerun-reference-analysis"]')).toBeNull();
    expect(root.querySelector('[data-rerun-progress]')).toBeNull();
    expectNoKoreanInterface(root);
  });

  // Redesign 2026-11 §4 R1-4 and §6 R4: free sing and the warm-up program opened from Home.
  it.each(NON_KOREAN_LOCALES)('localizes free sing and the warm-up program for %s', (locale) => {
    const copy = libraryCopy(locale);
    const app = renderApp(root, { locale, languagePreference: locale });
    root.querySelector<HTMLButtonElement>('[data-action="start-free-sing"]')?.click();
    expect(root.querySelector('[data-practice-title]')?.textContent).toBe(copy.freeSingTitle);
    root.querySelector<HTMLButtonElement>('[data-action="open-practice-settings"]')?.click();
    expectNoKoreanInterface(root);

    app.navigate('home');
    root.querySelector<HTMLButtonElement>('[data-action="open-warmup-program"]')?.click();
    expect(root.querySelector('[data-warmup-program]')).not.toBeNull();
    expect(root.querySelector('.warmup-title')?.textContent).toBe(warmupProgramCopy(locale).title);
    expectNoKoreanInterface(root);
  });

  it.each(NON_KOREAN_LOCALES)('localizes the failure states of Home and My songs for %s', async (locale) => {
    const app = renderApp(root, {
      locale,
      languagePreference: locale,
      onDeleteTemplate: () => Promise.reject(new Error('IndexedDB internal detail')),
      onListRecordings: () => Promise.reject(new Error('IndexedDB internal detail'))
    });
    app.setTemplates([createTemplate()]);
    app.setRecoverableRecordingsUnavailable();
    expect(root.querySelector('[data-recovery-unavailable]')).not.toBeNull();
    expectNoKoreanInterface(root);

    openSongRow(root, 'template-1');
    await vi.waitFor(() => expect(root.querySelector('.my-songs-message')?.textContent).not.toBe(''));
    root.querySelector<HTMLButtonElement>('[data-action="request-delete-template"]')?.click();
    root.querySelector<HTMLButtonElement>('[data-action="confirm-delete-template"]')?.click();

    await vi.waitFor(() => expect(root.querySelector('.dialog-message')).not.toBeNull());
    expectNoKoreanInterface(root);
  });

  const SETTINGS_LABELS: Readonly<Record<Exclude<AppLocale, 'ko'>, string>> = {
    en: 'Settings',
    ja: '設定',
    'zh-CN': '设置',
    'zh-TW': '設定',
    es: 'Configuración'
  };

  it.each(NON_KOREAN_LOCALES)('localizes the saved-recording Open action, its busy state and the Settings-opened result for %s', async (locale) => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:matrix-saved'), revokeObjectURL: vi.fn() });
    const saved: RecordingSummary = { id: 'recording-1', templateId: 'template-1', templateName: 'Chorus repeat', hasVideo: false, durationMs: 2_000, sizeBytes: 2_048, createdAt: 1 };
    let finishOpen: (recording: LocalRecording) => void = () => undefined;
    renderApp(root, {
      locale,
      languagePreference: locale,
      onListRecordings: async () => [saved],
      onOpenSavedRecording: () => new Promise<LocalRecording>((resolve) => {
        finishOpen = resolve;
      })
    });
    root.querySelector<HTMLButtonElement>('[data-action="open-settings"]')?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-action="open-saved-recording"]')).not.toBeNull());
    const rows = () => root.querySelector<HTMLElement>('[data-saved-recordings]');

    expect(root.querySelector('[data-action="open-saved-recording"]')?.textContent).toBe(settingsDataCopy(locale).recordingOpenAction);
    expectNoKoreanInterface(rows() ?? root);
    root.querySelector<HTMLButtonElement>('[data-action="open-saved-recording"]')?.click();
    expect(root.querySelector('[data-action="open-saved-recording"]')?.textContent).toBe(settingsDataCopy(locale).recordingOpening);
    expectNoKoreanInterface(rows() ?? root);

    finishOpen(createRecording());
    await vi.waitFor(() => expect(root.querySelector('[data-local-media]')).not.toBeNull());
    expect(root.querySelector('.notebook-header [data-action="open-settings"]')?.textContent).toBe(SETTINGS_LABELS[locale]);
    expectNoKoreanInterface(root);
  });

  // Redesign 2026-11 §5-1 R1-1 and §10 R1 "6개 언어 문구": the new practice screen, its rest display, the
  // microphone gate in the lane and both sheets carry no Korean in another locale.
  it.each(NON_KOREAN_LOCALES)('localizes the practice screen, its rest display and both sheets for %s', async (locale) => {
    const template = createTemplate({
      source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 180, sizeBytes: 10, decodeStatus: 'ready', blobKey: 'template-1:source', waveformPeaks: [0.2, 0.8, 0.4] },
      referencePitches: [{ timeSec: 95, midi: 64, origin: 'manual' }, { timeSec: 100, midi: 67, origin: 'manual' }]
    });
    let finishMicrophone: () => void = () => undefined;
    const app = renderApp(root, {
      locale,
      languagePreference: locale,
      pitchShiftEnabled: false,
      pitchShiftReason: 'insufficient-memory',
      onOpenTemplate: async () => template,
      onStartPitchMonitor: () => new Promise<void>((resolve) => {
        finishMicrophone = resolve;
      })
    });
    app.setTemplates([template]);
    root.querySelector<HTMLButtonElement>('[data-action="open-template"]')?.click();

    await vi.waitFor(() => expect(root.querySelector('[data-microphone-gate]')).not.toBeNull());
    expectNoKoreanInterface(root);

    finishMicrophone();
    await vi.waitFor(() => expect(root.querySelector('[data-microphone-gate]')).toBeNull());
    app.setLivePitch({ timestampMs: 1_000, sourceTimeSec: 96, note: 'E4', cents: 4, confidence: 0.9, voiced: true, target: { midi: 64, kind: 'manual' } });
    app.setRestCountdown({ nextPass: 2, remainingMs: 1_500, totalMs: 2_000 });
    app.setRecordingActive(true);
    root.querySelector<HTMLButtonElement>('[data-action="open-practice-settings"]')?.click();
    expect(root.querySelector<HTMLElement>('[data-sheet-layer="practice-settings"]')?.hidden).toBe(false);
    expectNoKoreanInterface(root);

    window.dispatchEvent(new CustomEvent('vocaldrill:back'));
    root.querySelector<HTMLButtonElement>('[data-action="open-range-sheet"]')?.click();
    expect(root.querySelector<HTMLElement>('[data-sheet-layer="range"]')?.hidden).toBe(false);
    expectNoKoreanInterface(root);
  });

  // Redesign 2026-11 §5-5 R1-3: the resume row, the A/B row, the saved section chips, the current section card,
  // the save row, its 20 limit and the failure line carry no Korean in another locale.
  it.each(NON_KOREAN_LOCALES)('localizes the resume row, the A/B row and the saved sections in the range sheet for %s', async (locale) => {
    const sections = [
      { id: 'a', name: 'Chorus', startSec: 95, endSec: 112, memo: 'breathe' },
      { id: 'b', name: 'Verse', startSec: 10, endSec: 40, memo: '' }
    ];
    const template = createTemplate({ sections });
    const app = renderApp(root, {
      locale,
      languagePreference: locale,
      lastPracticeTemplateId: 'template-1',
      onOpenTemplate: async () => template,
      onPracticeRangeChange: async () => {
        throw new Error('quota');
      }
    });
    app.setTemplates([template]);
    const resume = root.querySelector<HTMLElement>('[data-action="resume-practice"]');
    expect(root.querySelector('[data-resume-card]')?.textContent).toContain('Chorus');
    expectNoKoreanInterface(root);

    resume?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-view="practice"]')).not.toBeNull());
    expect(root.querySelector('[data-action="tap-range-start"]')).not.toBeNull();
    root.querySelector<HTMLButtonElement>('[data-action="open-range-sheet"]')?.click();
    expect(root.querySelector('[data-section-card] input[name="section-name"]')).not.toBeNull();
    root.querySelector<HTMLButtonElement>('[data-action="delete-section"]')?.click();
    expectNoKoreanInterface(root);

    // An unsaved range shows the save row; the failed save of the move shows the failure line.
    root.querySelector<HTMLButtonElement>('[data-action="range-end-earlier"]')?.click();
    await vi.waitFor(() => expect(root.querySelector<HTMLElement>('[data-practice-failure]')?.hidden).toBe(false));
    root.querySelector<HTMLButtonElement>('[data-action="range-end-earlier"]')?.click();
    expect(root.querySelector<HTMLElement>('[data-section-save]')?.hidden).toBe(false);
    expectNoKoreanInterface(root);

    app.destroy();
    // A second app on its own root: the saves of the first one may still settle on theirs.
    const fullRoot = document.createElement('div');
    document.body.append(fullRoot);
    const full = Array.from({ length: 20 }, (_, index) => ({ id: `s${index}`, name: `S${index}`, startSec: index, endSec: index + 1, memo: '' }));
    const fullApp = renderApp(fullRoot, { locale, languagePreference: locale, lastPracticeReadFailed: true, onOpenTemplate: async () => createTemplate({ sections: full }) });
    try {
      fullApp.setTemplates([createTemplate({ sections: full })]);
      expect(fullRoot.querySelector('[data-resume-read-failure]')).not.toBeNull();
      expectNoKoreanInterface(fullRoot);
      fullRoot.querySelector<HTMLButtonElement>('[data-action="open-template"]')?.click();
      await vi.waitFor(() => expect(fullRoot.querySelector('[data-view="practice"]')).not.toBeNull());
      fullRoot.querySelector<HTMLButtonElement>('[data-action="open-range-sheet"]')?.click();
      expect(fullRoot.querySelector('[data-section-limit]')).not.toBeNull();
      expectNoKoreanInterface(fullRoot);
    } finally {
      fullApp.destroy();
      fullRoot.remove();
    }
  });

  it.each(NON_KOREAN_LOCALES)('localizes the warm-up practice screen and its sheet for %s', async (locale) => {
    const warmup = createTemplate({
      id: 'warmup-1',
      name: 'Morning scale',
      type: 'warmup',
      source: { name: 'app-generated-reference', mimeType: 'application/x-vocal-warmup', durationSec: 30, sizeBytes: 0, decodeStatus: 'ready', blobKey: null },
      segment: null,
      warmup: { kind: 'scale', root: 'C3', startNote: 'C3', highestNote: 'C4', stepDegrees: 2, direction: 'up', bpm: 80, passes: 3 }
    });
    const app = renderApp(root, { locale, languagePreference: locale, onOpenTemplate: async () => warmup });
    app.setTemplates([warmup]);
    root.querySelector<HTMLButtonElement>('[data-action="open-my-songs"]')?.click();
    root.querySelector<HTMLButtonElement>('[data-warmup-row] [data-action="open-template"]')?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-view="practice"]')).not.toBeNull());

    app.setPracticePass(1, 3);
    app.setWarmupTargetNote('D3');
    app.setRestCountdown({ nextPass: 2, remainingMs: 900, totalMs: 2_000, firstNote: 'C3' });
    root.querySelector<HTMLButtonElement>('[data-action="open-practice-settings"]')?.click();
    expectNoKoreanInterface(root);
  });

  it('keeps the Korean source rendering unchanged for ko', () => {
    const app = renderApp(root, { locale: 'ko', languagePreference: 'ko' });
    app.setTemplates([createTemplate()]);
    app.setRecoverableRecordings([createRecording({ id: 'partial-1', isFinal: false, durationMs: 5_000 })]);

    expect(root.textContent).toContain('내 곡');
    expect(root.textContent).toContain('그냥 불러 보기');
    expect(root.textContent).toContain('중단된 녹음');
  });
});
