// @vitest-environment jsdom

import { renderApp as renderProductionApp } from '../../src/ui/app';
import { settingsDataCopy, type AppLocale } from '../../src/i18n/catalog';
import type { LocalRecording, PracticeTemplate, RecordingSummary } from '../../src/storage/local-store';

const KOREAN_PATTERN = /[ㄱ-ㅎㅏ-ㅣ가-힣]/;

interface LocaleExpectations {
  chooseSong: string;
  createSongPractice: string;
  saveChanges: string;
  editTemplateAction: string;
  deleteRecordingTitle: string;
  resultTitle: string;
  verifyingResult: string;
  interruptedRecordings: string;
  recoverAction: string;
  tempo: string;
  intervalByThirds: string;
  deletePracticeTitle: string;
}

const NON_KOREAN_LOCALES: readonly [Exclude<AppLocale, 'ko'>, LocaleExpectations][] = [
  ['en', {
    chooseSong: 'Choose a song to practice',
    createSongPractice: 'Create song practice',
    saveChanges: 'Save changes',
    editTemplateAction: 'Edit',
    deleteRecordingTitle: 'Delete this recording?',
    resultTitle: 'What you just sang',
    verifyingResult: 'Checking result playback.',
    interruptedRecordings: 'Interrupted recordings',
    recoverAction: 'Recover',
    tempo: 'Tempo',
    intervalByThirds: 'By thirds',
    deletePracticeTitle: 'Delete this practice?'
  }],
  ['ja', {
    chooseSong: '練習する原曲を選択してください',
    createSongPractice: '曲の練習を作成',
    saveChanges: '変更を保存',
    editTemplateAction: '編集',
    deleteRecordingTitle: '録音結果を削除しますか？',
    resultTitle: 'いま歌った流れ',
    verifyingResult: '結果の再生を確認しています。',
    interruptedRecordings: '中断された録音',
    recoverAction: '復元',
    tempo: '速度',
    intervalByThirds: '3度ずつ',
    deletePracticeTitle: 'この練習を削除しますか？'
  }],
  ['zh-CN', {
    chooseSong: '请选择要练习的原曲',
    createSongPractice: '创建歌曲练习',
    saveChanges: '保存更改',
    editTemplateAction: '编辑',
    deleteRecordingTitle: '要删除录音结果吗？',
    resultTitle: '你刚唱的片段',
    verifyingResult: '正在确认结果播放。',
    interruptedRecordings: '中断的录音',
    recoverAction: '恢复',
    tempo: '速度',
    intervalByThirds: '每 3 度',
    deletePracticeTitle: '要删除此练习吗？'
  }],
  ['zh-TW', {
    chooseSong: '請選擇要練習的原曲',
    createSongPractice: '建立歌曲練習',
    saveChanges: '儲存變更',
    editTemplateAction: '編輯',
    deleteRecordingTitle: '要刪除錄音結果嗎？',
    resultTitle: '你剛唱的片段',
    verifyingResult: '正在確認結果播放。',
    interruptedRecordings: '中斷的錄音',
    recoverAction: '復原',
    tempo: '速度',
    intervalByThirds: '每 3 度',
    deletePracticeTitle: '要刪除此練習嗎？'
  }],
  ['es', {
    chooseSong: 'Elige la canción que quieres practicar',
    createSongPractice: 'Crear práctica de canción',
    saveChanges: 'Guardar cambios',
    editTemplateAction: 'Editar',
    deleteRecordingTitle: '¿Eliminar el resultado de la grabación?',
    resultTitle: 'Lo que acabas de cantar',
    verifyingResult: 'Comprobando la reproducción del resultado.',
    interruptedRecordings: 'Grabaciones interrumpidas',
    recoverAction: 'Recuperar',
    tempo: 'Velocidad',
    intervalByThirds: 'Por terceras',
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

describe('non-Korean locale coverage for editor, dialogs, result, and recovery views', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.append(root);
  });

  afterEach(() => {
    root.remove();
    vi.unstubAllGlobals();
  });

  it.each(NON_KOREAN_LOCALES)('localizes the whole new-practice editor for %s', (locale, expected) => {
    renderApp(root, { locale, languagePreference: locale });

    root.querySelector<HTMLButtonElement>('[data-action="new-template"]')?.click();

    expect(root.textContent).toContain(expected.chooseSong);
    expect(root.textContent).toContain(expected.createSongPractice);
    expectNoKoreanInterface(root);
  });

  it.each(NON_KOREAN_LOCALES)('localizes the template edit flow and row actions for %s', async (locale, expected) => {
    const app = renderApp(root, { locale, languagePreference: locale });
    app.setTemplates([createTemplate()]);

    const editButton = root.querySelector<HTMLButtonElement>('[data-action="edit-template"]');
    expect(editButton?.textContent).toBe(expected.editTemplateAction);
    expectNoKoreanInterface(root);

    editButton?.click();

    await vi.waitFor(() => expect(root.textContent).toContain(expected.saveChanges));
    expectNoKoreanInterface(root);
  });

  it.each(NON_KOREAN_LOCALES)('localizes the template deletion dialog for %s', (locale, expected) => {
    const app = renderApp(root, { locale, languagePreference: locale });
    app.setTemplates([createTemplate()]);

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

  it.each(NON_KOREAN_LOCALES)('localizes the scale (warm-up) editor for %s', (locale, expected) => {
    renderApp(root, { locale, languagePreference: locale });

    root.querySelector<HTMLButtonElement>('[data-action="new-warmup"]')?.click();

    expect(root.textContent).toContain(expected.tempo);
    const interval = root.querySelector<HTMLSelectElement>('[name="warmup-interval"]');
    const thirdOption = Array.from(interval?.options ?? []).find((option) => option.value === '3');
    expect(thirdOption?.textContent).toBe(expected.intervalByThirds);
    expectNoKoreanInterface(root);
  });

  it.each(NON_KOREAN_LOCALES.flatMap(([locale, expected]) => [
    [locale, 'legacy manual', expected, [{ timeSec: 1, midi: 60, origin: 'manual' as const }, { timeSec: 2, midi: 64 }]],
    [locale, 'automatic analysis', expected, [{ timeSec: 1, midi: 60, origin: 'analysis' as const, confidence: 0.9 }, { timeSec: 2, midi: null, origin: 'analysis' as const }]]
  ] as const))('localizes the loaded-source editor for %s with a %s reference lane', async (locale, _variant, expected, referencePitches) => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:matrix-reference-lane'), revokeObjectURL: vi.fn() });
    const template = createTemplate({
      source: { ...createTemplate().source, durationSec: 10, waveformPeaks: [0.2, 0.9, 0.3] },
      segment: { startSec: 0, endSec: 8, sourceDurationSec: 10 },
      referencePitches: [...referencePitches]
    });
    const source = new File(['local source'], template.source.name, { type: template.source.mimeType });
    const app = renderApp(root, {
      locale,
      languagePreference: locale,
      onEditTemplate: async () => template,
      onLoadTemplateSource: async () => source
    });
    app.setTemplates([template]);

    root.querySelector<HTMLButtonElement>('[data-action="edit-template"]')?.click();

    await vi.waitFor(() => expect(root.querySelector('[data-source-preview]')).not.toBeNull());
    expect(root.textContent).toContain(expected.saveChanges);
    expect(root.querySelector('[data-source-reference-lane]')).not.toBeNull();
    expect(root.querySelector('[data-action="analyze-reference-pitches"]')).not.toBeNull();
    expectNoKoreanInterface(root);
  });

  it.each(NON_KOREAN_LOCALES.filter(([locale]) => locale === 'en' || locale === 'ja'))('keeps the reference lane and analysis section localized for %s after a range edit and a finished analysis', async (locale) => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:matrix-in-place-updates'), revokeObjectURL: vi.fn() });
    const template = createTemplate({
      source: { ...createTemplate().source, durationSec: 10, waveformPeaks: [0.2, 0.9, 0.3] },
      segment: { startSec: 0, endSec: 8, sourceDurationSec: 10 },
      referencePitches: [{ timeSec: 1, midi: 60, origin: 'manual' }]
    });
    const source = new File(['local source'], template.source.name, { type: template.source.mimeType });
    const onAnalyzeReferencePitches = vi.fn(async () => [{ timeSec: 2, midi: 64, origin: 'analysis' as const }]);
    const app = renderApp(root, {
      locale,
      languagePreference: locale,
      onEditTemplate: async () => template,
      onLoadTemplateSource: async () => source,
      onAnalyzeReferencePitches
    });
    app.setTemplates([template]);
    root.querySelector<HTMLButtonElement>('[data-action="edit-template"]')?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-source-reference-lane]')).not.toBeNull());

    const end = root.querySelector<HTMLInputElement>('[name="segment-end"]');
    if (!end) throw new Error('segment end input is unavailable');
    end.value = '00:06.0';
    end.dispatchEvent(new Event('input', { bubbles: true }));
    expectNoKoreanInterface(root);

    root.querySelector<HTMLButtonElement>('[data-action="analyze-reference-pitches"]')?.click();
    await vi.waitFor(() => expect(onAnalyzeReferencePitches).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(root.querySelector('[data-analysis-busy="true"]')).toBeNull());
    expect(root.querySelector('[data-reference-analysis-status]')?.textContent).not.toBe('');
    expectNoKoreanInterface(root);
  });

  it.each(NON_KOREAN_LOCALES)('localizes the warm-up editor in create and edit mode for %s', async (locale) => {
    const warmup = createTemplate({
      id: 'warmup-1',
      name: 'Morning scale',
      type: 'warmup',
      source: { name: 'app-generated-reference', mimeType: 'application/x-vocal-warmup', durationSec: 30, sizeBytes: 0, decodeStatus: 'ready', blobKey: null },
      segment: null,
      semitoneShift: 0,
      warmup: { kind: 'scale', root: 'C3', startNote: 'C3', highestNote: 'C4', stepDegrees: 3, direction: 'up', bpm: 80, passes: 3 }
    });
    const app = renderApp(root, { locale, languagePreference: locale, onEditTemplate: async () => warmup });
    app.setTemplates([warmup]);

    root.querySelector<HTMLButtonElement>('[data-action="new-warmup"]')?.click();
    expect(root.querySelector<HTMLInputElement>('input[name="warmup-name"]')?.value).not.toMatch(KOREAN_PATTERN);
    expectNoKoreanInterface(root);

    root.querySelector<HTMLButtonElement>('[data-action="open-library"]')?.click();
    root.querySelector<HTMLButtonElement>('[data-action="edit-template"][data-template-id="warmup-1"]')?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-action="save-warmup-edit"]')).not.toBeNull());
    expectNoKoreanInterface(root);
  });

  it.each(NON_KOREAN_LOCALES)('localizes the failure states of Home for %s', async (locale) => {
    const app = renderApp(root, { locale, languagePreference: locale, onDeleteTemplate: () => Promise.reject(new Error('IndexedDB internal detail')) });
    app.setTemplates([createTemplate()]);
    app.setRecoverableRecordingsUnavailable();
    root.querySelector<HTMLButtonElement>('[data-action="request-delete-template"]')?.click();
    root.querySelector<HTMLButtonElement>('[data-action="confirm-delete-template"]')?.click();

    await vi.waitFor(() => expect(root.querySelector('.dialog-message')).not.toBeNull());
    expect(root.querySelector('[data-recovery-unavailable]')).not.toBeNull();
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
      source: { ...createTemplate().source, waveformPeaks: [0.2, 0.8, 0.4] },
      referencePitches: [{ timeSec: 95, midi: 64, origin: 'analysis' }, { timeSec: 100, midi: 67, origin: 'analysis' }]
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
    app.setLivePitch({ timestampMs: 1_000, sourceTimeSec: 96, note: 'E4', cents: 4, confidence: 0.9, voiced: true, target: { midi: 64, kind: 'estimate' } });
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
    expect(resume?.textContent).toContain('Chorus');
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
    root.querySelector<HTMLButtonElement>('[data-action="open-template"]')?.click();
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

    root.querySelector<HTMLButtonElement>('[data-action="new-template"]')?.click();

    expect(root.textContent).toContain('연습할 원곡을 선택하세요');
    expect(root.textContent).toContain('노래 연습 만들기');
  });
});
