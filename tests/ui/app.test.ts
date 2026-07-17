// @vitest-environment jsdom

import { renderApp as renderProductionApp } from '../../src/ui/app';
import type { LocalRecording, PracticeTemplate } from '../../src/storage/local-store';

function createTemplate(overrides: Partial<PracticeTemplate> = {}): PracticeTemplate {
  return {
    id: 'template-1',
    name: '후렴 고음 반복',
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

function renderApp(
  root: HTMLElement,
  options: Parameters<typeof renderProductionApp>[1] = {}
) {
  return renderProductionApp(root, {
    onStartPitchMonitor: () => undefined,
    ...options
  });
}

describe('local practice app views', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.append(root);
  });

  afterEach(() => {
    root.remove();
    vi.unstubAllGlobals();
  });

  it('opens the template editor from the local home view', () => {
    renderApp(root);

    root.querySelector<HTMLButtonElement>('[data-action="new-template"]')?.click();

    expect(root.textContent).toContain('새 연습 템플릿');
    expect(root.querySelector<HTMLInputElement>('input[type="file"]')?.accept).toBe('audio/mpeg,audio/mp4,audio/wav');
  });

  it('keeps the warm-up entry focused and removes the misleading decorative piano motif', () => {
    renderApp(root);

    expect(root.querySelector('.piano-motif')).toBeNull();
    expect(root.querySelector<HTMLButtonElement>('[data-action="new-warmup"]')?.textContent).toContain('스케일 만들기');
  });

  it('uses the selected theme across the notebook shell and persists a new choice through its callback', () => {
    const onThemeChange = vi.fn();
    renderApp(root, { theme: 'light', onThemeChange });

    expect(root.querySelector<HTMLElement>('[data-theme]')?.dataset.theme).toBe('light');
    root.querySelector<HTMLButtonElement>('[data-action="open-settings"]')?.click();
    root.querySelector<HTMLButtonElement>('[data-theme-option="dark"]')?.click();

    expect(onThemeChange).toHaveBeenCalledWith('dark');
    expect(root.querySelector<HTMLElement>('[data-theme]')?.dataset.theme).toBe('dark');
  });

  it('switches app-owned settings copy immediately while keeping user-created template data unchanged', () => {
    const onLanguageChange = vi.fn();
    const app = renderApp(root, { locale: 'ko', languagePreference: 'system', onLanguageChange } as Parameters<typeof renderApp>[1] & { locale: 'ko'; languagePreference: 'system'; onLanguageChange: typeof onLanguageChange });
    const saved = createTemplate({ name: '설정' });
    app.setTemplates([saved]);

    root.querySelector<HTMLButtonElement>('[data-action="open-settings"]')?.click();
    root.querySelector<HTMLButtonElement>('[data-language-option="en"]')?.click();

    expect(onLanguageChange).toHaveBeenCalledWith('en');
    expect(document.documentElement.lang).toBe('en');
    expect(root.textContent).toContain('Settings');
    app.navigate('home');
    expect(root.textContent).toContain('설정');
  });

  it.each([
    ['en', 'Practice one section', 'at a time.'],
    ['ja', '一節ずつ', '正確に。'],
    ['zh-CN', '逐段', '精准练习。'],
    ['zh-TW', '逐段', '精準練習。'],
    ['es', 'Una sección', 'a la vez.']
  ] as const)('localizes the complete home introduction for %s', (locale, heroFirstLine, heroSecondLine) => {
    renderApp(root, { locale, languagePreference: locale } as Parameters<typeof renderApp>[1]);

    expect(root.textContent).toContain(heroFirstLine);
    expect(root.textContent).toContain(heroSecondLine);
    expect(root.textContent).not.toContain('한 구간씩');
    expect(root.textContent).not.toContain('정확하게.');
    expect(document.title).not.toBe('보컬 연습 도우미');
  });

  it('persists a manual local microphone calibration from settings', () => {
    const onCalibrationChange = vi.fn();
    renderApp(root, { calibrationCents: 0, onCalibrationChange } as Parameters<typeof renderApp>[1] & { calibrationCents: number; onCalibrationChange: typeof onCalibrationChange });

    root.querySelector<HTMLButtonElement>('[data-action="open-settings"]')?.click();
    const calibration = root.querySelector<HTMLInputElement>('input[name="microphone-calibration"]');
    expect(calibration).not.toBeNull();
    if (!calibration) {
      return;
    }
    calibration.value = '25';
    calibration.dispatchEvent(new Event('change', { bubbles: true }));

    expect(onCalibrationChange).toHaveBeenCalledWith(25);
    expect(root.querySelector('[data-calibration-value]')?.textContent).toBe('+25 cents');
  });

  it('lets the student choose local launch-ad consent without affecting practice controls', () => {
    const onAdConsentChange = vi.fn();
    renderApp(root, { adConsent: 'unknown', onAdConsentChange } as Parameters<typeof renderApp>[1] & { adConsent: 'unknown'; onAdConsentChange: typeof onAdConsentChange });

    root.querySelector<HTMLButtonElement>('[data-action="open-settings"]')?.click();
    root.querySelector<HTMLButtonElement>('[data-ad-consent="declined"]')?.click();

    expect(onAdConsentChange).toHaveBeenCalledWith('declined');
    expect(root.querySelector<HTMLElement>('[data-ad-consent="declined"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(root.textContent).toContain('연습 기능에는 영향을 주지 않습니다.');
  });

  it('shows an isolated launch ad only before the first dismissal, never in a practice view', () => {
    const onDismissLaunchGate = vi.fn();
    const app = renderApp(root, {
      showLaunchGate: true,
      launchAdFrame: { src: 'https://ads.example.test/frame', sandbox: 'allow-scripts allow-popups', title: '광고' },
      onDismissLaunchGate
    });

    expect(root.querySelector<HTMLIFrameElement>('[data-launch-ad-frame]')?.src).toBe('https://ads.example.test/frame');
    root.querySelector<HTMLButtonElement>('[data-action="dismiss-launch-gate"]')?.click();

    expect(onDismissLaunchGate).toHaveBeenCalledOnce();
    expect(root.querySelector('[data-ad-slot]')).toBeNull();
    app.navigate('practice');
    expect(root.querySelector('[data-launch-ad-frame]')).toBeNull();
    expect(root.querySelector('[data-ad-slot]')).toBeNull();
  });

  it('opens a saved local template from the library without asking for a new file', async () => {
    const onOpenTemplate = vi.fn(async (_templateId: string) => createTemplate());
    const app = renderApp(root, { onOpenTemplate });
    app.setTemplates([createTemplate()]);

    root.querySelector<HTMLButtonElement>('[data-template-id="template-1"]')?.click();

    await vi.waitFor(() => expect(onOpenTemplate).toHaveBeenCalledWith('template-1'));
    expect(root.querySelector<HTMLInputElement>('[name="practice-title"]')?.value).toBe('후렴 고음 반복');
    expect(root.querySelector<HTMLInputElement>('input[type="file"]')).toBeNull();
  });

  it('filters the local template library by song and warm-up without a network request', () => {
    const app = renderApp(root);
    app.setTemplates([
      createTemplate({ id: 'song-1', name: '후렴 연습', type: 'song', updatedAt: 2 }),
      createTemplate({ id: 'warmup-1', name: '립트릴 C3', type: 'warmup', updatedAt: 1 })
    ]);

    const warmupFilter = root.querySelector<HTMLButtonElement>('[data-template-filter="warmup"]');
    expect(warmupFilter).not.toBeNull();
    warmupFilter?.click();

    expect(root.querySelector('[data-template-id="song-1"]')).toBeNull();
    expect(root.querySelector('[data-template-id="warmup-1"]')).not.toBeNull();
  });

  it('opens a saved song template in an editor with its retained local settings', async () => {
    const saved = createTemplate({ source: { ...createTemplate().source, waveformPeaks: [0.2, 0.9, 0.3] } });
    const onEditTemplate = vi.fn(async () => saved);
    const app = renderApp(root, { onEditTemplate } as Parameters<typeof renderApp>[1] & { onEditTemplate: typeof onEditTemplate });
    app.setTemplates([saved]);

    const edit = root.querySelector<HTMLButtonElement>('[data-action="edit-template"][data-template-id="template-1"]');
    expect(edit).not.toBeNull();
    edit?.click();

    await vi.waitFor(() => expect(onEditTemplate).toHaveBeenCalledWith('template-1'));
    expect(root.querySelector<HTMLInputElement>('[name="template-name"]')?.value).toBe('후렴 고음 반복');
    expect(root.querySelector<HTMLInputElement>('[name="semitone"]')?.value).toBe('-2');
    expect(root.querySelector('svg[data-waveform]')).not.toBeNull();
  });

  it('restores the retained local source into a saved template editor so its range can be previewed again', async () => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:retained-source'), revokeObjectURL: vi.fn() });
    const saved = createTemplate({ source: { ...createTemplate().source, waveformPeaks: [0.2, 0.9, 0.3] } });
    const source = new File(['local source'], saved.source.name, { type: saved.source.mimeType });
    const onLoadTemplateSource = vi.fn(async () => source);
    const app = renderApp(root, {
      onEditTemplate: async () => saved,
      onLoadTemplateSource
    } as Parameters<typeof renderApp>[1] & { onLoadTemplateSource: typeof onLoadTemplateSource });
    app.setTemplates([saved]);

    root.querySelector<HTMLButtonElement>('[data-action="edit-template"][data-template-id="template-1"]')?.click();

    await vi.waitFor(() => expect(onLoadTemplateSource).toHaveBeenCalledWith('template-1'));
    expect(root.querySelector<HTMLAudioElement>('[data-source-preview]')?.src).toBe('blob:retained-source');
  });

  it('requires an in-app confirmation before deleting a saved local template', async () => {
    const onDeleteTemplate = vi.fn(async () => undefined);
    const app = renderApp(root, { onDeleteTemplate } as Parameters<typeof renderApp>[1] & { onDeleteTemplate: typeof onDeleteTemplate });
    app.setTemplates([createTemplate()]);

    const requestDelete = root.querySelector<HTMLButtonElement>('[data-action="request-delete-template"][data-template-id="template-1"]');
    expect(requestDelete).not.toBeNull();
    requestDelete?.click();

    expect(onDeleteTemplate).not.toHaveBeenCalled();
    expect(root.querySelector('[role="alertdialog"]')).not.toBeNull();
    root.querySelector<HTMLButtonElement>('[data-action="confirm-delete-template"]')?.click();

    await vi.waitFor(() => expect(onDeleteTemplate).toHaveBeenCalledWith('template-1'));
    expect(root.querySelector('[data-template-id="template-1"]')).toBeNull();
  });

  it('explains how to recover when a saved template no longer has its local source file', async () => {
    const app = renderApp(root, { onOpenTemplate: async () => Promise.reject(new Error('저장된 원곡 파일을 찾을 수 없습니다. 새 파일로 템플릿을 다시 만드세요.')) });
    app.setTemplates([createTemplate()]);

    root.querySelector<HTMLButtonElement>('[data-template-id="template-1"]')?.click();

    await vi.waitFor(() => expect(root.textContent).toContain('저장된 원곡 파일을 찾을 수 없습니다. 새 파일로 템플릿을 다시 만드세요.'));
  });

  it('creates a generated piano-scale warm-up with range, interval, and direction controls', async () => {
    const onStartWarmup = vi.fn(async (_input: unknown) => createTemplate({ id: 'warmup-1', type: 'warmup', name: '피아노 스케일 · C3–C4' }));
    renderApp(root, { onStartWarmup });

    root.querySelector<HTMLButtonElement>('[data-action="new-warmup"]')?.click();
    const startNote = root.querySelector<HTMLSelectElement>('select[name="warmup-start"]');
    const highestNote = root.querySelector<HTMLSelectElement>('select[name="warmup-highest"]');
    const interval = root.querySelector<HTMLSelectElement>('select[name="warmup-interval"]');
    const direction = root.querySelector<HTMLSelectElement>('select[name="warmup-direction"]');
    const passes = root.querySelector<HTMLSelectElement>('select[name="warmup-passes"]');
    if (startNote && highestNote && interval && direction && passes) {
      startNote.value = 'C3';
      highestNote.value = 'C4';
      interval.value = '3';
      direction.value = 'up-down';
      passes.value = '3';
    }
    root.querySelector<HTMLButtonElement>('[data-action="start-warmup"]')?.click();

    await vi.waitFor(() =>
      expect(onStartWarmup).toHaveBeenCalledWith(
        expect.objectContaining({ kind: 'scale', startNote: 'C3', highestNote: 'C4', stepDegrees: 3, direction: 'up-down', bpm: 80, passes: 3, restSeconds: 2 })
      )
    );
    expect(root.querySelector<HTMLInputElement>('input[type="file"]')).toBeNull();
  });

  it('shows a generated warm-up target note and target lane without claiming a song melody', async () => {
    const app = renderApp(root, { onStartWarmup: async () => createTemplate({ type: 'warmup', name: '메이저 스케일' }) });
    root.querySelector<HTMLButtonElement>('[data-action="new-warmup"]')?.click();
    root.querySelector<HTMLButtonElement>('[data-action="start-warmup"]')?.click();
    await vi.waitFor(() => expect(root.textContent).toContain('메이저 스케일'));
    const setWarmupTargetNote = (app as unknown as { setWarmupTargetNote?: (note: string | null) => void }).setWarmupTargetNote;

    expect(typeof setWarmupTargetNote).toBe('function');
    if (!setWarmupTargetNote) {
      return;
    }
    setWarmupTargetNote('C3');

    expect(root.querySelector('[data-target-note]')?.textContent).toBe('C3');
    expect(root.querySelector('[data-target-lane]')).not.toBeNull();
    expect(root.textContent).toContain('원곡 멜로디가 아닌');
  });

  it('shows a missing-file message before a song template can start', () => {
    const app = renderApp(root);

    app.navigate('editor');
    root.querySelector<HTMLButtonElement>('[data-action="start-practice"]')?.click();

    expect(root.textContent).toContain('재생할 원곡 파일을 선택하세요.');
  });

  it('passes a selected local source file and its template settings to the start handler', async () => {
    const onStartPractice = vi.fn(async (_input: unknown) => undefined);
    renderApp(root, { onStartPractice });
    root.querySelector<HTMLButtonElement>('[data-action="new-template"]')?.click();
    const input = root.querySelector<HTMLInputElement>('input[type="file"]');
    const source = new File(['local audio'], 'song.mp3', { type: 'audio/mpeg' });
    Object.defineProperty(input, 'files', { value: [source] });
    input?.dispatchEvent(new Event('change', { bubbles: true }));
    const name = root.querySelector<HTMLInputElement>('input[name="template-name"]');
    const loops = root.querySelector<HTMLSelectElement>('select[name="loops"]');
    const rest = root.querySelector<HTMLSelectElement>('select[name="rest"]');
    const segmentStart = root.querySelector<HTMLInputElement>('input[name="segment-start"]');
    const segmentEnd = root.querySelector<HTMLInputElement>('input[name="segment-end"]');
    if (name && loops && rest && segmentStart && segmentEnd) {
      name.value = '후렴 고음';
      name.dispatchEvent(new Event('input', { bubbles: true }));
      loops.value = '5';
      loops.dispatchEvent(new Event('change', { bubbles: true }));
      rest.value = '1.5';
      rest.dispatchEvent(new Event('change', { bubbles: true }));
      segmentStart.value = '95';
      segmentEnd.value = '112';
    }
    root.querySelector<HTMLButtonElement>('[data-action="editor-shift-down"]')?.click();
    root.querySelector<HTMLButtonElement>('[data-action="editor-shift-down"]')?.click();
    root.querySelector<HTMLButtonElement>('[data-action="start-practice"]')?.click();

    await vi.waitFor(() =>
      expect(onStartPractice).toHaveBeenCalledWith({
        source,
        name: '후렴 고음',
        semitoneShift: -2,
        loopCount: 5,
        restSeconds: 1.5,
        segmentStartSec: 95,
        segmentEndSec: 112,
        referencePitches: []
      })
    );
  });

  it('preserves source-independent editor values across both source inspection renders', async () => {
    let finishInspect: ((preview: { durationSec: number; waveformPeaks: number[] }) => void) | undefined;
    const onInspectSource = vi.fn(() => new Promise<{ durationSec: number; waveformPeaks: number[] }>((resolve) => {
      finishInspect = resolve;
    }));
    renderApp(root, { onInspectSource });
    root.querySelector<HTMLButtonElement>('[data-action="new-template"]')?.click();

    const name = root.querySelector<HTMLInputElement>('[name="template-name"]');
    const loops = root.querySelector<HTMLSelectElement>('[name="loops"]');
    const rest = root.querySelector<HTMLSelectElement>('[name="rest"]');
    const file = root.querySelector<HTMLInputElement>('input[type="file"]');
    if (!name || !loops || !rest || !file) {
      throw new Error('New-song editor controls are unavailable.');
    }
    name.value = '내가 정한 이름';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    loops.value = '5';
    loops.dispatchEvent(new Event('change', { bubbles: true }));
    rest.value = '1.5';
    rest.dispatchEvent(new Event('change', { bubbles: true }));
    root.querySelector<HTMLButtonElement>('[data-action="editor-shift-down"]')?.click();

    const source = new File(['audio'], 'song.mp3', { type: 'audio/mpeg' });
    Object.defineProperty(file, 'files', { value: [source] });
    file.dispatchEvent(new Event('change', { bubbles: true }));

    expect(root.querySelector<HTMLInputElement>('[name="template-name"]')?.value).toBe('내가 정한 이름');
    expect(root.querySelector<HTMLInputElement>('[name="semitone"]')?.value).toBe('-1');
    expect(root.querySelector<HTMLSelectElement>('[name="loops"]')?.value).toBe('5');
    expect(root.querySelector<HTMLSelectElement>('[name="rest"]')?.value).toBe('1.5');

    finishInspect?.({ durationSec: 120, waveformPeaks: [0.2, 0.8] });
    await vi.waitFor(() => expect(root.querySelector('[data-waveform]')).not.toBeNull());
    expect(root.querySelector<HTMLInputElement>('[name="template-name"]')?.value).toBe('내가 정한 이름');
    expect(root.querySelector<HTMLInputElement>('[name="semitone"]')?.value).toBe('-1');
    expect(root.querySelector<HTMLSelectElement>('[name="loops"]')?.value).toBe('5');
    expect(root.querySelector<HTMLSelectElement>('[name="rest"]')?.value).toBe('1.5');
  });

  it('uses an editor key stepper with an explicit original-key reset', () => {
    const app = renderApp(root);
    app.navigate('editor');

    root.querySelector<HTMLButtonElement>('[data-action="editor-shift-down"]')?.click();

    expect(root.querySelector<HTMLInputElement>('[name="semitone"]')?.value).toBe('-1');
    expect(root.querySelector<HTMLOutputElement>('[data-editor-key]')?.textContent).toBe('-1 반음');

    root.querySelector<HTMLButtonElement>('[data-action="editor-reset-key"]')?.click();

    expect(root.querySelector<HTMLInputElement>('[name="semitone"]')?.value).toBe('0');
    expect(root.querySelector<HTMLOutputElement>('[data-editor-key]')?.textContent).toBe('원키');
  });

  it('keeps the template save action disabled while local decoding and key-shift preflight run', async () => {
    let resolveStart: ((template: PracticeTemplate) => void) | undefined;
    const onStartPractice = vi.fn(() => new Promise<PracticeTemplate>((resolve) => { resolveStart = resolve; }));
    renderApp(root, { onStartPractice });
    root.querySelector<HTMLButtonElement>('[data-action="new-template"]')?.click();
    const fileInput = root.querySelector<HTMLInputElement>('input[type="file"]');
    const source = new File(['local audio'], 'song.mp3', { type: 'audio/mpeg' });
    Object.defineProperty(fileInput, 'files', { value: [source] });
    fileInput?.dispatchEvent(new Event('change', { bubbles: true }));

    const save = root.querySelector<HTMLButtonElement>('[data-action="start-practice"]');
    save?.click();

    expect(save?.disabled).toBe(true);
    expect(root.textContent).toContain('원곡과 키 조절을 준비하는 중');
    resolveStart?.(createTemplate());
    await vi.waitFor(() => expect(root.querySelector<HTMLInputElement>('[name="practice-title"]')?.value).toBe('후렴 고음 반복'));
  });

  it('inspects a selected local source and exposes an accessible waveform range control', async () => {
    const onInspectSource = vi.fn(async () => ({ durationSec: 112, waveformPeaks: [0.1, 0.8, 0.3, 0.6] }));
    renderApp(root, { onInspectSource } as Parameters<typeof renderApp>[1] & { onInspectSource: typeof onInspectSource });
    root.querySelector<HTMLButtonElement>('[data-action="new-template"]')?.click();
    const input = root.querySelector<HTMLInputElement>('input[type="file"]');
    const source = new File(['local audio'], 'song.mp3', { type: 'audio/mpeg' });
    Object.defineProperty(input, 'files', { value: [source] });
    input?.dispatchEvent(new Event('change', { bubbles: true }));

    await vi.waitFor(() => expect(onInspectSource).toHaveBeenCalledWith(source));
    expect(root.querySelector('svg[data-waveform]')).not.toBeNull();
    expect(root.querySelector<HTMLInputElement>('[data-waveform-boundary="start"]')?.max).toBe('112');
    expect(root.querySelector<HTMLInputElement>('[data-waveform-boundary="end"]')?.max).toBe('112');
  });

  it('starts local reference analysis only after one explicit user action', async () => {
    const onInspectSource = vi.fn(async () => ({ durationSec: 112, waveformPeaks: [0.1, 0.8, 0.3, 0.6] }));
    const onAnalyzeReferencePitches = vi.fn(async (
      onProgress: (ratio: number) => void,
      _signal: AbortSignal,
      _range: { startSec: number; endSec: number }
    ) => {
      onProgress(1);
      return [{ timeSec: 0, midi: 60, origin: 'analysis' as const }];
    });
    renderApp(root, { onInspectSource, onAnalyzeReferencePitches } as Parameters<typeof renderApp>[1] & { onInspectSource: typeof onInspectSource; onAnalyzeReferencePitches: typeof onAnalyzeReferencePitches });
    root.querySelector<HTMLButtonElement>('[data-action="new-template"]')?.click();
    const input = root.querySelector<HTMLInputElement>('input[type="file"]');
    const source = new File(['local audio'], 'song.mp3', { type: 'audio/mpeg' });
    Object.defineProperty(input, 'files', { value: [source] });
    input?.dispatchEvent(new Event('change', { bubbles: true }));

    await vi.waitFor(() => expect(root.querySelector('[data-action="analyze-reference-pitches"]')).not.toBeNull());
    expect(onAnalyzeReferencePitches).not.toHaveBeenCalled();

    root.querySelector<HTMLButtonElement>('[data-action="analyze-reference-pitches"]')?.click();

    await vi.waitFor(() => expect(onAnalyzeReferencePitches).toHaveBeenCalledOnce());
    expect(onAnalyzeReferencePitches).toHaveBeenCalledWith(
      expect.any(Function),
      expect.any(AbortSignal),
      { kind: 'full' }
    );
    expect(root.textContent).toContain('자동 분석 기준선');
  });

  it('keeps an empty range in full-source mode for audio shorter than the segment minimum', async () => {
    const onInspectSource = vi.fn(async () => ({ durationSec: 0.3, waveformPeaks: [0.1, 0.8] }));
    const onAnalyzeReferencePitches = vi.fn(async () => []);
    renderApp(root, { onInspectSource, onAnalyzeReferencePitches } as Parameters<typeof renderApp>[1]);
    root.querySelector<HTMLButtonElement>('[data-action="new-template"]')?.click();
    const input = root.querySelector<HTMLInputElement>('input[type="file"]');
    Object.defineProperty(input, 'files', { value: [new File(['short audio'], 'short.mp3', { type: 'audio/mpeg' })] });
    input?.dispatchEvent(new Event('change', { bubbles: true }));

    await vi.waitFor(() => expect(root.querySelector('[data-action="analyze-reference-pitches"]')).not.toBeNull());
    root.querySelector<HTMLButtonElement>('[data-action="analyze-reference-pitches"]')?.click();

    await vi.waitFor(() => expect(onAnalyzeReferencePitches).toHaveBeenCalledOnce());
    expect(onAnalyzeReferencePitches).toHaveBeenCalledWith(
      expect.any(Function),
      expect.any(AbortSignal),
      { kind: 'full' }
    );
  });

  it('forwards the current trimmed range to local reference analysis', async () => {
    const onInspectSource = vi.fn(async () => ({ durationSec: 112, waveformPeaks: [0.1, 0.8, 0.3, 0.6] }));
    const onAnalyzeReferencePitches = vi.fn(async (
      onProgress: (ratio: number) => void,
      _signal: AbortSignal,
      _range: { startSec: number; endSec: number }
    ) => {
      onProgress(1);
      return [{ timeSec: 95, midi: 60, origin: 'analysis' as const }];
    });
    renderApp(root, { onInspectSource, onAnalyzeReferencePitches } as Parameters<typeof renderApp>[1]);
    root.querySelector<HTMLButtonElement>('[data-action="new-template"]')?.click();
    const input = root.querySelector<HTMLInputElement>('input[type="file"]');
    Object.defineProperty(input, 'files', { value: [new File(['local audio'], 'song.mp3', { type: 'audio/mpeg' })] });
    input?.dispatchEvent(new Event('change', { bubbles: true }));

    await vi.waitFor(() => expect(root.querySelector('[data-action="analyze-reference-pitches"]')).not.toBeNull());
    const start = root.querySelector<HTMLInputElement>('[name="segment-start"]');
    const end = root.querySelector<HTMLInputElement>('[name="segment-end"]');
    if (!start || !end) {
      throw new Error('segment controls are unavailable');
    }
    start.value = '01:35.0';
    end.value = '01:52.0';
    root.querySelector<HTMLButtonElement>('[data-action="analyze-reference-pitches"]')?.click();

    await vi.waitFor(() => expect(onAnalyzeReferencePitches).toHaveBeenCalledOnce());
    expect(onAnalyzeReferencePitches).toHaveBeenCalledWith(
      expect.any(Function),
      expect.any(AbortSignal),
      { kind: 'segment', startSec: 95, endSec: 112 }
    );
  });

  it('keeps the trimmed range snapshot from the moment analysis is activated', async () => {
    const onInspectSource = vi.fn(async () => ({ durationSec: 112, waveformPeaks: [0.1, 0.8, 0.3, 0.6] }));
    const onAnalyzeReferencePitches = vi.fn(async () => []);
    renderApp(root, { onInspectSource, onAnalyzeReferencePitches } as Parameters<typeof renderApp>[1]);
    root.querySelector<HTMLButtonElement>('[data-action="new-template"]')?.click();
    const input = root.querySelector<HTMLInputElement>('input[type="file"]');
    Object.defineProperty(input, 'files', { value: [new File(['local audio'], 'song.mp3', { type: 'audio/mpeg' })] });
    input?.dispatchEvent(new Event('change', { bubbles: true }));

    await vi.waitFor(() => expect(root.querySelector('[data-action="analyze-reference-pitches"]')).not.toBeNull());
    const start = root.querySelector<HTMLInputElement>('[name="segment-start"]');
    const end = root.querySelector<HTMLInputElement>('[name="segment-end"]');
    if (!start || !end) {
      throw new Error('segment controls are unavailable');
    }
    start.value = '00:10.0';
    end.value = '00:20.0';
    root.querySelector<HTMLButtonElement>('[data-action="analyze-reference-pitches"]')?.click();
    start.value = '00:30.0';
    end.value = '00:40.0';

    await vi.waitFor(() => expect(onAnalyzeReferencePitches).toHaveBeenCalledOnce());
    expect(onAnalyzeReferencePitches).toHaveBeenCalledWith(
      expect.any(Function),
      expect.any(AbortSignal),
      { kind: 'segment', startSec: 10, endSec: 20 }
    );
  });

  it.each([
    ['00:10.0', ''],
    ['not-a-time', 'also-not-a-time'],
    ['   ', ''],
    [' ', '   '],
    ['00:20.0', '00:10.0'],
    ['00:10.0', '00:10.2'],
    ['00:10.0', '02:00.0']
  ])('rejects invalid analysis range %s–%s before entering the busy state', async (startValue, endValue) => {
    const onInspectSource = vi.fn(async () => ({ durationSec: 112, waveformPeaks: [0.1, 0.8, 0.3, 0.6] }));
    const onAnalyzeReferencePitches = vi.fn(async () => []);
    renderApp(root, { onInspectSource, onAnalyzeReferencePitches } as Parameters<typeof renderApp>[1]);
    root.querySelector<HTMLButtonElement>('[data-action="new-template"]')?.click();
    const input = root.querySelector<HTMLInputElement>('input[type="file"]');
    Object.defineProperty(input, 'files', { value: [new File(['local audio'], 'song.mp3', { type: 'audio/mpeg' })] });
    input?.dispatchEvent(new Event('change', { bubbles: true }));

    await vi.waitFor(() => expect(root.querySelector('[data-action="analyze-reference-pitches"]')).not.toBeNull());
    const start = root.querySelector<HTMLInputElement>('[name="segment-start"]');
    const end = root.querySelector<HTMLInputElement>('[name="segment-end"]');
    if (!start || !end) {
      throw new Error('segment controls are unavailable');
    }
    start.value = startValue;
    end.value = endValue;
    root.querySelector<HTMLButtonElement>('[data-action="analyze-reference-pitches"]')?.click();

    expect(onAnalyzeReferencePitches).not.toHaveBeenCalled();
    expect(root.querySelector('[data-analysis-busy="true"]')).toBeNull();
    expect(root.textContent).toContain('0.5초 이상인 시작과 끝 시간을 먼저 정하세요.');
  });

  it('moves a source waveform playhead with local preview time and can set the segment start', async () => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:source-preview'), revokeObjectURL: vi.fn() });
    const onInspectSource = vi.fn(async () => ({ durationSec: 112, waveformPeaks: [0.1, 0.8, 0.3, 0.6] }));
    renderApp(root, { onInspectSource } as Parameters<typeof renderApp>[1] & { onInspectSource: typeof onInspectSource });
    root.querySelector<HTMLButtonElement>('[data-action="new-template"]')?.click();
    const input = root.querySelector<HTMLInputElement>('input[type="file"]');
    const source = new File(['local audio'], 'song.mp3', { type: 'audio/mpeg' });
    Object.defineProperty(input, 'files', { value: [source] });
    input?.dispatchEvent(new Event('change', { bubbles: true }));

    await vi.waitFor(() => expect(root.querySelector<HTMLAudioElement>('[data-source-preview]')).not.toBeNull());
    const preview = root.querySelector<HTMLAudioElement>('[data-source-preview]');
    if (!preview) {
      return;
    }
    Object.defineProperty(preview, 'currentTime', { value: 5.4, configurable: true });
    preview.dispatchEvent(new Event('timeupdate'));
    root.querySelector<HTMLButtonElement>('[data-action="set-segment-start"]')?.click();

    expect(root.querySelector<HTMLOutputElement>('[data-waveform-current]')?.textContent).toBe('00:05.4');
    expect(root.querySelector<HTMLInputElement>('[name="segment-start"]')?.value).toBe('00:05.4');
  });

  it('seeks the local source preview when the student taps a waveform position', async () => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:waveform-seek'), revokeObjectURL: vi.fn() });
    const onInspectSource = vi.fn(async () => ({ durationSec: 112, waveformPeaks: [0.1, 0.8, 0.3, 0.6] }));
    renderApp(root, { onInspectSource } as Parameters<typeof renderApp>[1] & { onInspectSource: typeof onInspectSource });
    root.querySelector<HTMLButtonElement>('[data-action="new-template"]')?.click();
    const input = root.querySelector<HTMLInputElement>('input[type="file"]');
    const source = new File(['local audio'], 'song.mp3', { type: 'audio/mpeg' });
    Object.defineProperty(input, 'files', { value: [source] });
    input?.dispatchEvent(new Event('change', { bubbles: true }));

    await vi.waitFor(() => expect(root.querySelector<HTMLAudioElement>('[data-source-preview]')).not.toBeNull());
    const preview = root.querySelector<HTMLAudioElement>('[data-source-preview]');
    const waveform = root.querySelector<SVGSVGElement>('[data-waveform]');
    if (!preview || !waveform) {
      return;
    }
    vi.spyOn(waveform, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 0, 200, 88));

    waveform.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 120 }));

    expect(preview.currentTime).toBeCloseTo(56);
    expect(root.querySelector<HTMLOutputElement>('[data-waveform-current]')?.textContent).toBe('00:56.0');
  });

  it('adds, replaces, and clears manual reference notes at the local preview playhead', async () => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:reference-preview'), revokeObjectURL: vi.fn() });
    const onInspectSource = vi.fn(async () => ({ durationSec: 112, waveformPeaks: [0.1, 0.8, 0.3, 0.6] }));
    renderApp(root, { onInspectSource } as Parameters<typeof renderApp>[1] & { onInspectSource: typeof onInspectSource });
    root.querySelector<HTMLButtonElement>('[data-action="new-template"]')?.click();
    const input = root.querySelector<HTMLInputElement>('input[type="file"]');
    const source = new File(['local audio'], 'song.mp3', { type: 'audio/mpeg' });
    Object.defineProperty(input, 'files', { value: [source] });
    input?.dispatchEvent(new Event('change', { bubbles: true }));

    await vi.waitFor(() => expect(root.querySelector<HTMLAudioElement>('[data-source-preview]')).not.toBeNull());
    const preview = root.querySelector<HTMLAudioElement>('[data-source-preview]');
    if (!preview) {
      return;
    }
    Object.defineProperty(preview, 'currentTime', { value: 12.4, configurable: true });
    root.querySelector<HTMLButtonElement>('[data-action="open-reference-guide"]')?.click();

    root.querySelector<HTMLButtonElement>('[data-reference-midi="67"]')?.click();
    expect(root.querySelector('[data-reference-event="12.4"]')?.textContent).toContain('G4');
    expect(root.textContent).toContain('현재 위치에서 건반을 누르면 다음 음까지 기준음으로 유지됩니다.');

    root.querySelector<HTMLButtonElement>('[data-reference-midi="69"]')?.click();
    expect(root.querySelectorAll('[data-reference-event]')).toHaveLength(1);
    expect(root.querySelector('[data-reference-event="12.4"]')?.textContent).toContain('A4');

    root.querySelector<HTMLButtonElement>('[data-action="clear-reference-pitches"]')?.click();
    expect(root.querySelector('[data-reference-event]')).toBeNull();
  });

  it('renders manually entered source reference notes in a separate octave-labelled lane', async () => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:reference-lane'), revokeObjectURL: vi.fn() });
    const onInspectSource = vi.fn(async () => ({ durationSec: 112, waveformPeaks: [0.1, 0.8, 0.3, 0.6] }));
    renderApp(root, { onInspectSource } as Parameters<typeof renderApp>[1] & { onInspectSource: typeof onInspectSource });
    root.querySelector<HTMLButtonElement>('[data-action="new-template"]')?.click();
    const input = root.querySelector<HTMLInputElement>('input[type="file"]');
    const source = new File(['local audio'], 'song.mp3', { type: 'audio/mpeg' });
    Object.defineProperty(input, 'files', { value: [source] });
    input?.dispatchEvent(new Event('change', { bubbles: true }));

    await vi.waitFor(() => expect(root.querySelector('[data-action="open-reference-guide"]')).not.toBeNull());
    expect(root.querySelector('[data-reference-pitch-editor]')).toBeNull();
    expect(root.querySelector('[data-source-reference-chart]')).toBeNull();
    expect(root.querySelector('[data-waveform]')?.getAttribute('aria-label')).toContain('원곡 파형');

    root.querySelector<HTMLButtonElement>('[data-action="open-reference-guide"]')?.click();
    expect(root.querySelector('[data-reference-pitch-editor]')).not.toBeNull();
    expect(root.textContent).toContain('자동 분석 결과와 별도로 필요한 음만 직접 표시하세요.');
    expect(root.querySelector('[data-source-reference-axis]')?.textContent).toContain('C4');

    const preview = root.querySelector<HTMLAudioElement>('[data-source-preview]');
    if (!preview) {
      return;
    }
    Object.defineProperty(preview, 'currentTime', { value: 12.4, configurable: true });
    root.querySelector<HTMLButtonElement>('[data-reference-midi="67"]')?.click();

    expect(root.querySelector('[data-source-reference-curve] path')).not.toBeNull();
    expect(root.textContent).toContain('파형은 소리 크기');
  });

  it('keeps analysis gaps after explicit local reference analysis', async () => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:auto-reference'), revokeObjectURL: vi.fn() });
    const onInspectSource = vi.fn(async () => ({ durationSec: 12, waveformPeaks: [0.1, 0.8, 0.3, 0.6] }));
    const onAnalyzeReferencePitches = vi.fn(async () => [
      { timeSec: 0, midi: 60, origin: 'analysis' as const, confidence: 0.91 },
      { timeSec: 0.15, midi: null, origin: 'analysis' as const }
    ]);
    renderApp(root, {
      onInspectSource,
      onAnalyzeReferencePitches
    } as Parameters<typeof renderApp>[1] & { onInspectSource: typeof onInspectSource; onAnalyzeReferencePitches: typeof onAnalyzeReferencePitches });
    root.querySelector<HTMLButtonElement>('[data-action="new-template"]')?.click();
    const input = root.querySelector<HTMLInputElement>('input[type="file"]');
    const source = new File(['local audio'], 'song.mp3', { type: 'audio/mpeg' });
    Object.defineProperty(input, 'files', { value: [source] });
    input?.dispatchEvent(new Event('change', { bubbles: true }));

    await vi.waitFor(() => expect(root.querySelector('[data-action="analyze-reference-pitches"]')).not.toBeNull());
    expect(onAnalyzeReferencePitches).not.toHaveBeenCalled();
    root.querySelector<HTMLButtonElement>('[data-action="analyze-reference-pitches"]')?.click();
    await vi.waitFor(() => expect(onAnalyzeReferencePitches).toHaveBeenCalledTimes(1));
    expect(root.textContent).toContain('자동 분석 기준선');
    expect(root.querySelector('[data-source-reference-curve] path')).not.toBeNull();
  });

  it('disables saving only while explicitly started local reference analysis is pending', async () => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:auto-reference-pending'), revokeObjectURL: vi.fn() });
    let completeAnalysis: (events: readonly { timeSec: number; midi: number | null; origin: 'analysis' }[]) => void = () => {
      throw new Error('analysis resolver was not initialized');
    };
    const onInspectSource = vi.fn(async () => ({ durationSec: 12, waveformPeaks: [0.1, 0.8, 0.3, 0.6] }));
    const onAnalyzeReferencePitches = vi.fn(() => new Promise<readonly { timeSec: number; midi: number | null; origin: 'analysis' }[]>((resolve) => {
      completeAnalysis = resolve;
    }));
    renderApp(root, {
      onInspectSource,
      onAnalyzeReferencePitches
    } as Parameters<typeof renderApp>[1] & { onInspectSource: typeof onInspectSource; onAnalyzeReferencePitches: typeof onAnalyzeReferencePitches });
    root.querySelector<HTMLButtonElement>('[data-action="new-template"]')?.click();
    const input = root.querySelector<HTMLInputElement>('input[type="file"]');
    Object.defineProperty(input, 'files', { value: [new File(['local audio'], 'song.mp3', { type: 'audio/mpeg' })] });
    input?.dispatchEvent(new Event('change', { bubbles: true }));

    await vi.waitFor(() => expect(root.querySelector('[data-action="analyze-reference-pitches"]')).not.toBeNull());
    expect(onAnalyzeReferencePitches).not.toHaveBeenCalled();
    expect(root.querySelector<HTMLButtonElement>('[data-action="start-practice"]')?.disabled).toBe(false);

    root.querySelector<HTMLButtonElement>('[data-action="analyze-reference-pitches"]')?.click();
    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="start-practice"]')?.disabled).toBe(true));
    await vi.waitFor(() => expect(onAnalyzeReferencePitches).toHaveBeenCalledOnce());

    completeAnalysis([{ timeSec: 0, midi: 60, origin: 'analysis' }]);
    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="start-practice"]')?.disabled).toBe(false));
  });

  it('paints an accessible busy indicator before starting local reference analysis', async () => {
    const paintState: { frame?: FrameRequestCallback } = {};
    let completeAnalysis: (events: readonly { timeSec: number; midi: number | null; origin: 'analysis' }[]) => void = () => {
      throw new Error('analysis resolver was not initialized');
    };
    vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
      paintState.frame = callback;
      return 1;
    }));
    const onInspectSource = vi.fn(async () => ({ durationSec: 12, waveformPeaks: [0.1, 0.8, 0.3, 0.6] }));
    const onAnalyzeReferencePitches = vi.fn(() => new Promise<readonly { timeSec: number; midi: number | null; origin: 'analysis' }[]>((resolve) => {
      completeAnalysis = resolve;
    }));
    renderApp(root, {
      onInspectSource,
      onAnalyzeReferencePitches
    } as Parameters<typeof renderApp>[1]);
    root.querySelector<HTMLButtonElement>('[data-action="new-template"]')?.click();
    const input = root.querySelector<HTMLInputElement>('input[type="file"]');
    Object.defineProperty(input, 'files', { value: [new File(['local audio'], 'song.mp3', { type: 'audio/mpeg' })] });
    input?.dispatchEvent(new Event('change', { bubbles: true }));

    await vi.waitFor(() => expect(root.querySelector('[data-action="analyze-reference-pitches"]')).not.toBeNull());
    const analysis = root.querySelector<HTMLButtonElement>('[data-action="analyze-reference-pitches"]');
    analysis?.click();

    expect(analysis?.disabled).toBe(true);
    expect(analysis?.getAttribute('aria-busy')).toBe('true');
    expect(analysis?.dataset.analysisBusy).toBe('true');
    expect(root.querySelector('[data-reference-analysis-status]')?.textContent).toContain('0%');
    await Promise.resolve();
    expect(onAnalyzeReferencePitches).not.toHaveBeenCalled();

    const paintFrame = paintState.frame;
    if (!paintFrame) {
      throw new Error('analysis busy state did not request a browser rendering opportunity');
    }
    paintFrame(performance.now());
    await new Promise((resolve) => globalThis.setTimeout(resolve, 0));
    expect(onAnalyzeReferencePitches).toHaveBeenCalledOnce();

    completeAnalysis([{ timeSec: 0, midi: 60, origin: 'analysis' }]);
    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="analyze-reference-pitches"]')?.disabled).toBe(false));
    expect(root.querySelector('[data-action="analyze-reference-pitches"]')?.hasAttribute('aria-busy')).toBe(false);
    expect(root.querySelector<HTMLButtonElement>('[data-action="analyze-reference-pitches"]')?.dataset.analysisBusy).toBeUndefined();
  });

  it('aborts active local reference analysis when leaving the editor', async () => {
    const analysisState: { signal?: AbortSignal } = {};
    const onInspectSource = vi.fn(async () => ({ durationSec: 12, waveformPeaks: [0.1, 0.8, 0.3, 0.6] }));
    const onAnalyzeReferencePitches = vi.fn((_onProgress: (ratio: number) => void, signal: AbortSignal) => {
      analysisState.signal = signal;
      return new Promise<never>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    });
    const app = renderApp(root, {
      onInspectSource,
      onAnalyzeReferencePitches
    } as Parameters<typeof renderApp>[1]);
    root.querySelector<HTMLButtonElement>('[data-action="new-template"]')?.click();
    const input = root.querySelector<HTMLInputElement>('input[type="file"]');
    Object.defineProperty(input, 'files', { value: [new File(['local audio'], 'song.mp3', { type: 'audio/mpeg' })] });
    input?.dispatchEvent(new Event('change', { bubbles: true }));

    await vi.waitFor(() => expect(root.querySelector('[data-action="analyze-reference-pitches"]')).not.toBeNull());
    const preview = root.querySelector<HTMLAudioElement>('[data-source-preview]');
    if (!preview) {
      throw new Error('source preview is unavailable');
    }
    vi.spyOn(preview, 'pause').mockImplementation(() => undefined);
    root.querySelector<HTMLButtonElement>('[data-action="analyze-reference-pitches"]')?.click();
    await vi.waitFor(() => expect(onAnalyzeReferencePitches).toHaveBeenCalledOnce());

    app.navigate('home');

    expect(analysisState.signal?.aborted).toBe(true);
    expect(root.querySelector('[data-action="analyze-reference-pitches"]')).toBeNull();
  });

  it('clears the busy analysis controls when replacement source inspection fails', async () => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:replacement-source'), revokeObjectURL: vi.fn() });
    const onInspectSource = vi.fn()
      .mockResolvedValueOnce({ durationSec: 12, waveformPeaks: [0.1, 0.8, 0.3, 0.6] })
      .mockRejectedValueOnce(new Error('replacement decode failed'));
    const onAnalyzeReferencePitches = vi.fn((_onProgress: (ratio: number) => void, signal: AbortSignal) => (
      new Promise<never>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      })
    ));
    renderApp(root, {
      onInspectSource,
      onAnalyzeReferencePitches
    } as Parameters<typeof renderApp>[1]);
    root.querySelector<HTMLButtonElement>('[data-action="new-template"]')?.click();
    const firstInput = root.querySelector<HTMLInputElement>('input[type="file"]');
    Object.defineProperty(firstInput, 'files', { value: [new File(['first'], 'first.mp3', { type: 'audio/mpeg' })] });
    firstInput?.dispatchEvent(new Event('change', { bubbles: true }));

    await vi.waitFor(() => expect(root.querySelector('[data-action="analyze-reference-pitches"]')).not.toBeNull());
    const preview = root.querySelector<HTMLAudioElement>('[data-source-preview]');
    if (!preview) {
      throw new Error('source preview is unavailable');
    }
    vi.spyOn(preview, 'pause').mockImplementation(() => undefined);
    root.querySelector<HTMLButtonElement>('[data-action="analyze-reference-pitches"]')?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-analysis-busy="true"]')).not.toBeNull());

    const replacementInput = root.querySelector<HTMLInputElement>('input[type="file"]');
    Object.defineProperty(replacementInput, 'files', { value: [new File(['second'], 'broken.mp3', { type: 'audio/mpeg' })] });
    replacementInput?.dispatchEvent(new Event('change', { bubbles: true }));

    await vi.waitFor(() => expect(root.textContent).toContain('replacement decode failed'));
    expect(root.querySelector('[data-analysis-busy="true"]')).toBeNull();
    expect(root.querySelector('[data-action="analyze-reference-pitches"]')).toBeNull();
    expect(root.querySelector<HTMLButtonElement>('[data-action="start-practice"]')?.disabled).toBe(false);
  });

  it('restores English analysis controls after a synchronous callback failure and allows retry', async () => {
    const escapedErrors: unknown[] = [];
    const captureWindowError = (event: ErrorEvent) => {
      escapedErrors.push(event.error);
      event.preventDefault();
    };
    const onInspectSource = vi.fn(async () => ({ durationSec: 12, waveformPeaks: [0.1, 0.8, 0.3, 0.6] }));
    const onAnalyzeReferencePitches = vi.fn()
      .mockImplementationOnce(() => {
        throw new Error('synchronous analysis failure');
      })
      .mockResolvedValueOnce([{ timeSec: 0, midi: 60, origin: 'analysis' as const }]);
    renderApp(root, {
      locale: 'en',
      languagePreference: 'en',
      onInspectSource,
      onAnalyzeReferencePitches
    } as Parameters<typeof renderApp>[1]);
    root.querySelector<HTMLButtonElement>('[data-action="new-template"]')?.click();
    const input = root.querySelector<HTMLInputElement>('input[type="file"]');
    Object.defineProperty(input, 'files', { value: [new File(['local audio'], 'song.mp3', { type: 'audio/mpeg' })] });
    input?.dispatchEvent(new Event('change', { bubbles: true }));

    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="analyze-reference-pitches"]')?.textContent).toBe('Analyze reference locally'));
    const analysis = root.querySelector<HTMLButtonElement>('[data-action="analyze-reference-pitches"]');
    const save = root.querySelector<HTMLButtonElement>('[data-action="start-practice"]');
    if (!analysis || !save) {
      throw new Error('Reference analysis controls are unavailable.');
    }

    window.addEventListener('error', captureWindowError);
    analysis.click();
    window.removeEventListener('error', captureWindowError);

    expect(escapedErrors).toEqual([]);
    await vi.waitFor(() => expect(analysis.disabled).toBe(false));
    expect(analysis.textContent).toBe('Analyze reference locally');
    expect(save.disabled).toBe(false);
    expect(root.textContent).toContain('This device could not analyze the source audio file.');

    analysis.click();
    await vi.waitFor(() => expect(onAnalyzeReferencePitches).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(root.querySelector('[data-source-reference-curve] path')).not.toBeNull());
  });

  it('keeps English analysis labels while pending and after an asynchronous failure', async () => {
    let rejectAnalysis: (reason: unknown) => void = () => {
      throw new Error('analysis rejector was not initialized');
    };
    const onInspectSource = vi.fn(async () => ({ durationSec: 12, waveformPeaks: [0.1, 0.8, 0.3, 0.6] }));
    const onAnalyzeReferencePitches = vi.fn(() => new Promise<never>((_resolve, reject) => {
      rejectAnalysis = reject;
    }));
    renderApp(root, {
      locale: 'en',
      languagePreference: 'en',
      onInspectSource,
      onAnalyzeReferencePitches
    } as Parameters<typeof renderApp>[1]);
    root.querySelector<HTMLButtonElement>('[data-action="new-template"]')?.click();
    const input = root.querySelector<HTMLInputElement>('input[type="file"]');
    Object.defineProperty(input, 'files', { value: [new File(['local audio'], 'song.mp3', { type: 'audio/mpeg' })] });
    input?.dispatchEvent(new Event('change', { bubbles: true }));

    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="analyze-reference-pitches"]')?.textContent).toBe('Analyze reference locally'));
    root.querySelector<HTMLButtonElement>('[data-action="analyze-reference-pitches"]')?.click();

    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="analyze-reference-pitches"]')?.textContent).toBe('Analyzing…'));
    expect(root.querySelector<HTMLButtonElement>('[data-action="start-practice"]')?.disabled).toBe(true);
    await vi.waitFor(() => expect(onAnalyzeReferencePitches).toHaveBeenCalledOnce());

    rejectAnalysis(new Error('analysis failed'));
    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="analyze-reference-pitches"]')?.disabled).toBe(false));
    expect(root.querySelector<HTMLButtonElement>('[data-action="analyze-reference-pitches"]')?.textContent).toBe('Analyze reference locally');
    expect(root.querySelector<HTMLButtonElement>('[data-action="start-practice"]')?.disabled).toBe(false);
    expect(root.textContent).toContain('analysis failed');
  });

  it('repeats only the selected local source preview range', async () => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:range-preview'), revokeObjectURL: vi.fn() });
    const onInspectSource = vi.fn(async () => ({ durationSec: 112, waveformPeaks: [0.1, 0.8, 0.3, 0.6] }));
    renderApp(root, { onInspectSource } as Parameters<typeof renderApp>[1] & { onInspectSource: typeof onInspectSource });
    root.querySelector<HTMLButtonElement>('[data-action="new-template"]')?.click();
    const input = root.querySelector<HTMLInputElement>('input[type="file"]');
    const source = new File(['local audio'], 'song.mp3', { type: 'audio/mpeg' });
    Object.defineProperty(input, 'files', { value: [source] });
    input?.dispatchEvent(new Event('change', { bubbles: true }));

    await vi.waitFor(() => expect(root.querySelector<HTMLAudioElement>('[data-source-preview]')).not.toBeNull());
    const preview = root.querySelector<HTMLAudioElement>('[data-source-preview]');
    const start = root.querySelector<HTMLInputElement>('[name="segment-start"]');
    const end = root.querySelector<HTMLInputElement>('[name="segment-end"]');
    if (!preview || !start || !end) {
      return;
    }
    start.value = '10';
    end.value = '12';
    vi.spyOn(preview, 'play').mockResolvedValue();

    root.querySelector<HTMLButtonElement>('[data-action="preview-segment"]')?.click();

    expect(preview.currentTime).toBe(10);
    preview.currentTime = 12;
    preview.dispatchEvent(new Event('timeupdate'));

    expect(preview.currentTime).toBe(10);
  });

  it('pauses an active source preview before navigation replaces the editor', async () => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:navigation-preview'), revokeObjectURL: vi.fn() });
    const onInspectSource = vi.fn(async () => ({ durationSec: 112, waveformPeaks: [0.1, 0.8, 0.3, 0.6] }));
    const app = renderApp(root, { onInspectSource } as Parameters<typeof renderApp>[1] & { onInspectSource: typeof onInspectSource });
    root.querySelector<HTMLButtonElement>('[data-action="new-template"]')?.click();
    const input = root.querySelector<HTMLInputElement>('input[type="file"]');
    const source = new File(['local audio'], 'song.mp3', { type: 'audio/mpeg' });
    Object.defineProperty(input, 'files', { value: [source] });
    input?.dispatchEvent(new Event('change', { bubbles: true }));

    await vi.waitFor(() => expect(root.querySelector<HTMLAudioElement>('[data-source-preview]')).not.toBeNull());
    const preview = root.querySelector<HTMLAudioElement>('[data-source-preview]');
    if (!preview) {
      return;
    }
    const pause = vi.spyOn(preview, 'pause').mockImplementation(() => undefined);

    app.navigate('home');

    expect(pause).toHaveBeenCalledOnce();
  });

  it('pauses the previous source preview before replacing it with another local file', async () => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:replacement-preview'), revokeObjectURL: vi.fn() });
    const onInspectSource = vi.fn(async () => ({ durationSec: 112, waveformPeaks: [0.1, 0.8, 0.3, 0.6] }));
    renderApp(root, { onInspectSource } as Parameters<typeof renderApp>[1] & { onInspectSource: typeof onInspectSource });
    root.querySelector<HTMLButtonElement>('[data-action="new-template"]')?.click();
    const initialInput = root.querySelector<HTMLInputElement>('input[type="file"]');
    Object.defineProperty(initialInput, 'files', { value: [new File(['first'], 'first.mp3', { type: 'audio/mpeg' })] });
    initialInput?.dispatchEvent(new Event('change', { bubbles: true }));

    await vi.waitFor(() => expect(root.querySelector<HTMLAudioElement>('[data-source-preview]')).not.toBeNull());
    const preview = root.querySelector<HTMLAudioElement>('[data-source-preview]');
    const replacementInput = root.querySelector<HTMLInputElement>('input[type="file"]');
    if (!preview || !replacementInput) {
      return;
    }
    const pause = vi.spyOn(preview, 'pause').mockImplementation(() => undefined);
    Object.defineProperty(replacementInput, 'files', { value: [new File(['second'], 'second.mp3', { type: 'audio/mpeg' })] });

    replacementInput.dispatchEvent(new Event('change', { bubbles: true }));

    expect(pause).toHaveBeenCalledOnce();
  });

  it('does not render an ad container outside the launch gate', () => {
    const app = renderApp(root);

    expect(root.querySelector('[data-ad-slot]')).toBeNull();
    app.navigate('practice');

    expect(root.querySelector('[data-ad-slot]')).toBeNull();
    expect(root.textContent).toContain('현재 음정');
  });

  it('forwards practice transport actions to the local runtime handlers', () => {
    const onTogglePlayback = vi.fn();
    const onSemitoneChange = vi.fn();
    const onStartPitchMonitor = vi.fn();
    const app = renderApp(root, { onTogglePlayback, onSemitoneChange, onStartPitchMonitor });

    app.navigate('practice');
    root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.click();
    root.querySelector<HTMLButtonElement>('[data-action="shift-down"]')?.click();

    expect(onTogglePlayback).toHaveBeenCalledOnce();
    expect(onSemitoneChange).toHaveBeenCalledWith(-1);
    expect(onStartPitchMonitor).toHaveBeenCalledOnce();
  });

  it('shows only the microphone gate until automatic startup succeeds', async () => {
    let resolveStart: (() => void) | undefined;
    const onStartPitchMonitor = vi.fn(() => new Promise<void>((resolve) => {
      resolveStart = resolve;
    }));
    const app = renderApp(root, { onStartPitchMonitor });

    app.navigate('practice');

    expect(onStartPitchMonitor).toHaveBeenCalledOnce();
    expect(root.querySelector('[data-microphone-gate]')).not.toBeNull();
    expect(root.querySelector('[data-action="toggle-playback"]')).toBeNull();
    expect(root.querySelector('[data-action="toggle-recording"]')).toBeNull();

    resolveStart?.();
    await vi.waitFor(() => expect(root.querySelector('[data-live-curve]')).not.toBeNull());
    expect(root.querySelector('[data-action="start-pitch-monitor"]')).toBeNull();
  });

  it('keeps practice blocked after microphone denial and opens it after retry succeeds', async () => {
    const onStartPitchMonitor = vi.fn()
      .mockRejectedValueOnce(new DOMException('Denied', 'NotAllowedError'))
      .mockResolvedValueOnce(undefined);
    const app = renderApp(root, { onStartPitchMonitor });

    app.navigate('practice');

    await vi.waitFor(() => expect(root.querySelector('[data-action="retry-microphone"]')).not.toBeNull());
    expect(root.querySelector('[data-action="toggle-playback"]')).toBeNull();
    expect(root.querySelector('[data-action="toggle-recording"]')).toBeNull();

    root.querySelector<HTMLButtonElement>('[data-action="retry-microphone"]')?.click();

    await vi.waitFor(() => expect(root.querySelector('[data-live-curve]')).not.toBeNull());
    expect(onStartPitchMonitor).toHaveBeenCalledTimes(2);
  });

  it('keeps a generic microphone startup failure behind the retry gate', async () => {
    const app = renderApp(root, {
      onStartPitchMonitor: async () => Promise.reject(new Error('device unavailable'))
    });

    app.navigate('practice');

    await vi.waitFor(() => expect(root.textContent).toContain('마이크를 시작하지 못했습니다'));
    expect(root.querySelector('[data-action="retry-microphone"]')).not.toBeNull();
    expect(root.querySelector('[data-action="toggle-playback"]')).toBeNull();
  });

  it('returns to the retry-only gate after a runtime microphone failure', async () => {
    let reportRuntimeFailure: ((error: unknown) => void) | undefined;
    const app = renderApp(root, {
      onStartPitchMonitor: (onFailure) => {
        reportRuntimeFailure = onFailure;
      }
    });

    app.navigate('practice');
    await vi.waitFor(() => expect(root.querySelector('[data-live-curve]')).not.toBeNull());
    reportRuntimeFailure?.(new Error('runtime analysis failed'));

    await vi.waitFor(() => expect(root.querySelector('[data-action="retry-microphone"]')).not.toBeNull());
    expect(root.querySelector('[data-action="toggle-playback"]')).toBeNull();
    expect(root.querySelector('[data-action="toggle-recording"]')).toBeNull();
  });

  it('ignores a late microphone success after Practice has been left', async () => {
    let resolveStart: (() => void) | undefined;
    const app = renderApp(root, {
      onStartPitchMonitor: () => new Promise<void>((resolve) => {
        resolveStart = resolve;
      })
    });
    app.navigate('practice');

    app.navigate('home');
    resolveStart?.();
    await Promise.resolve();

    expect(root.querySelector<HTMLElement>('[data-view]')?.dataset.view).toBe('home');
    expect(root.querySelector('[data-live-curve]')).toBeNull();
  });

  it('treats missing microphone integration as a blocked Practice state', () => {
    const app = renderProductionApp(root);

    app.navigate('practice');

    expect(root.textContent).toContain('마이크를 시작하지 못했습니다');
    expect(root.querySelector('[data-action="retry-microphone"]')).not.toBeNull();
    expect(root.querySelector('[data-action="toggle-playback"]')).toBeNull();
  });

  it('changes and persists repeat settings from an opened song template', async () => {
    const saved = createTemplate({ loopCount: 3, restSeconds: 2 });
    const onPracticeRepeatSettingsChange = vi.fn(async (settings: { loopCount: number; restSeconds: number }) => ({ ...saved, ...settings }));
    const app = renderApp(root, {
      onPracticeRepeatSettingsChange
    } as Parameters<typeof renderApp>[1] & { onPracticeRepeatSettingsChange: typeof onPracticeRepeatSettingsChange });

    app.navigate('practice');
    root.querySelector<HTMLButtonElement>('[data-action="shift-up"]')?.click();
    expect(root.querySelector<HTMLOutputElement>('[data-practice-key]')?.textContent).toBe('+1 반음');
    const loopCount = root.querySelector<HTMLSelectElement>('[name="practice-loop-count"]');
    expect(loopCount).not.toBeNull();
    if (!loopCount) {
      return;
    }
    loopCount.value = '5';
    loopCount.dispatchEvent(new Event('change', { bubbles: true }));

    await vi.waitFor(() => expect(onPracticeRepeatSettingsChange).toHaveBeenCalledWith({ loopCount: 5, restSeconds: 2 }));
    expect(root.querySelector('[data-practice-settings]')?.textContent).toContain('5회 반복 / 2초 휴식');
    root.querySelector<HTMLButtonElement>('[data-action="shift-up"]')?.click();
    expect(root.querySelector<HTMLOutputElement>('[data-practice-key]')?.textContent).toBe('+2 반음');

    const rest = root.querySelector<HTMLSelectElement>('[name="practice-rest"]');
    expect(rest).not.toBeNull();
    if (!rest) {
      return;
    }
    rest.value = '4';
    rest.dispatchEvent(new Event('change', { bubbles: true }));

    await vi.waitFor(() => expect(onPracticeRepeatSettingsChange).toHaveBeenLastCalledWith({ loopCount: 5, restSeconds: 4 }));
    expect(root.querySelector('[data-practice-settings]')?.textContent).toContain('5회 반복 / 4초 휴식');
  });

  it('edits an opened practice title in place and persists it without interrupting playback', async () => {
    const saved = createTemplate();
    const onSaveTemplateEdit = vi.fn(async (_templateId: string, input: { name: string }) => ({ ...saved, name: input.name }));
    const onTogglePlayback = vi.fn(async () => 'playing' as const);
    const app = renderApp(root, {
      onOpenTemplate: async () => saved,
      onSaveTemplateEdit,
      onTogglePlayback
    } as Parameters<typeof renderApp>[1] & { onSaveTemplateEdit: typeof onSaveTemplateEdit; onTogglePlayback: typeof onTogglePlayback });
    app.setTemplates([saved]);
    root.querySelector<HTMLButtonElement>('[data-template-id="template-1"]')?.click();

    await vi.waitFor(() => expect(root.querySelector<HTMLInputElement>('[name="practice-title"]')).not.toBeNull());
    root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.click();
    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.textContent).toBe('일시정지'));

    const title = root.querySelector<HTMLInputElement>('[name="practice-title"]');
    if (!title) {
      return;
    }
    title.value = '이별 택시 고음';
    title.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

    await vi.waitFor(() => expect(onSaveTemplateEdit).toHaveBeenCalledWith('template-1', expect.objectContaining({ name: '이별 택시 고음' })));
    expect(root.querySelector<HTMLInputElement>('[name="practice-title"]')?.value).toBe('이별 택시 고음');
    expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.textContent).toBe('일시정지');
  });

  it('commits Enter plus focus-loss through the title-specific callback at most once', async () => {
    const saved = createTemplate();
    let completeTitleSave: ((template: PracticeTemplate) => void) | undefined;
    const onPracticeTitleChange = vi.fn(() => new Promise<PracticeTemplate>((resolve) => {
      completeTitleSave = resolve;
    }));
    const onSaveTemplateEdit = vi.fn();
    const app = renderApp(root, {
      onOpenTemplate: async () => saved,
      onSaveTemplateEdit,
      onPracticeTitleChange
    } as Parameters<typeof renderApp>[1] & {
      onPracticeTitleChange: typeof onPracticeTitleChange;
    });
    app.setTemplates([saved]);
    root.querySelector<HTMLButtonElement>('[data-template-id="template-1"]')?.click();
    await vi.waitFor(() => expect(root.querySelector<HTMLInputElement>('[name="practice-title"]')).not.toBeNull());
    const title = root.querySelector<HTMLInputElement>('[name="practice-title"]');
    if (!title) {
      throw new Error('Practice title input is unavailable.');
    }

    title.value = '이별 택시 고음';
    title.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    title.dispatchEvent(new Event('change', { bubbles: true }));
    title.dispatchEvent(new FocusEvent('blur', { bubbles: true }));

    expect(onPracticeTitleChange).toHaveBeenCalledExactlyOnceWith('template-1', '이별 택시 고음');
    expect(onSaveTemplateEdit).not.toHaveBeenCalled();
    completeTitleSave?.({ ...saved, name: '이별 택시 고음' });
    await vi.waitFor(() => expect(title.disabled).toBe(false));
  });

  it('restores the canonical title when the title-specific save is rejected', async () => {
    const saved = createTemplate();
    const onPracticeTitleChange = vi.fn(async () => Promise.reject(new Error('로컬 저장 공간을 확인하세요.')));
    const app = renderApp(root, {
      onOpenTemplate: async () => saved,
      onPracticeTitleChange
    } as Parameters<typeof renderApp>[1] & {
      onPracticeTitleChange: typeof onPracticeTitleChange;
    });
    app.setTemplates([saved]);
    root.querySelector<HTMLButtonElement>('[data-template-id="template-1"]')?.click();
    await vi.waitFor(() => expect(root.querySelector<HTMLInputElement>('[name="practice-title"]')).not.toBeNull());
    const title = root.querySelector<HTMLInputElement>('[name="practice-title"]');
    if (!title) {
      throw new Error('Practice title input is unavailable.');
    }

    title.value = '저장 실패 제목';
    title.dispatchEvent(new Event('change', { bubbles: true }));

    await vi.waitFor(() => expect(onPracticeTitleChange).toHaveBeenCalledExactlyOnceWith('template-1', '저장 실패 제목'));
    await vi.waitFor(() => expect(title.value).toBe('후렴 고음 반복'));
    expect(title.disabled).toBe(false);
  });

  it('contains a synchronous title callback failure and restores the canonical title', async () => {
    const saved = createTemplate();
    const escapedErrors: unknown[] = [];
    const captureWindowError = (event: ErrorEvent) => {
      escapedErrors.push(event.error);
      event.preventDefault();
    };
    const onPracticeTitleChange = vi.fn(() => {
      throw new Error('synchronous title failure');
    });
    const app = renderApp(root, {
      locale: 'en',
      languagePreference: 'en',
      onOpenTemplate: async () => saved,
      onPracticeTitleChange
    } as Parameters<typeof renderApp>[1]);
    app.setTemplates([saved]);
    root.querySelector<HTMLButtonElement>('[data-template-id="template-1"]')?.click();
    await vi.waitFor(() => expect(root.querySelector<HTMLInputElement>('[name="practice-title"]')).not.toBeNull());
    const title = root.querySelector<HTMLInputElement>('[name="practice-title"]');
    if (!title) {
      throw new Error('Practice title input is unavailable.');
    }

    title.value = 'Unsaved title';
    window.addEventListener('error', captureWindowError);
    title.dispatchEvent(new Event('change', { bubbles: true }));
    window.removeEventListener('error', captureWindowError);

    expect(onPracticeTitleChange).toHaveBeenCalledExactlyOnceWith('template-1', 'Unsaved title');
    expect(escapedErrors).toEqual([]);
    await vi.waitFor(() => expect(title.value).toBe('후렴 고음 반복'));
    expect(title.disabled).toBe(false);
    expect(root.querySelector('.practice-message')?.textContent).toContain('Could not save the practice template.');
  });

  it('locks a title commit before a synchronous re-entrant blur can dispatch another save', async () => {
    const saved = createTemplate();
    let title: HTMLInputElement | null = null;
    const onPracticeTitleChange = vi.fn((_templateId: string, nextTitle: string) => {
      if (onPracticeTitleChange.mock.calls.length === 1) {
        title?.dispatchEvent(new FocusEvent('blur', { bubbles: true }));
      }
      return { ...saved, name: nextTitle };
    });
    const app = renderApp(root, {
      onOpenTemplate: async () => saved,
      onPracticeTitleChange
    } as Parameters<typeof renderApp>[1]);
    app.setTemplates([saved]);
    root.querySelector<HTMLButtonElement>('[data-template-id="template-1"]')?.click();
    await vi.waitFor(() => expect(root.querySelector<HTMLInputElement>('[name="practice-title"]')).not.toBeNull());
    title = root.querySelector<HTMLInputElement>('[name="practice-title"]');
    if (!title) {
      throw new Error('Practice title input is unavailable.');
    }

    title.value = '재진입 방지 제목';
    title.dispatchEvent(new Event('change', { bubbles: true }));

    expect(onPracticeTitleChange).toHaveBeenCalledExactlyOnceWith('template-1', '재진입 방지 제목');
    await vi.waitFor(() => expect(title?.disabled).toBe(false));
    expect(title.value).toBe('재진입 방지 제목');
  });

  it('applies a pending canonical title result to the current input after practice rerenders', async () => {
    const saved = createTemplate();
    let completeTitleSave: ((template: PracticeTemplate) => void) | undefined;
    const onPracticeTitleChange = vi.fn(() => new Promise<PracticeTemplate>((resolve) => {
      completeTitleSave = resolve;
    }));
    const app = renderApp(root, {
      onOpenTemplate: async () => saved,
      onPracticeTitleChange
    } as Parameters<typeof renderApp>[1]);
    app.setTemplates([saved]);
    root.querySelector<HTMLButtonElement>('[data-template-id="template-1"]')?.click();
    await vi.waitFor(() => expect(root.querySelector<HTMLInputElement>('[name="practice-title"]')).not.toBeNull());
    const staleTitle = root.querySelector<HTMLInputElement>('[name="practice-title"]');
    if (!staleTitle) {
      throw new Error('Practice title input is unavailable.');
    }

    staleTitle.value = '렌더 이후 제목';
    staleTitle.dispatchEvent(new Event('change', { bubbles: true }));
    expect(staleTitle.disabled).toBe(true);

    app.setPitchShiftCapability({ enabled: false, reason: 'render-failed', standardPlaybackEnabled: true });
    const visibleTitle = root.querySelector<HTMLInputElement>('[name="practice-title"]');
    expect(visibleTitle).not.toBe(staleTitle);
    completeTitleSave?.({ ...saved, name: '렌더 이후 제목' });

    await vi.waitFor(() => expect(root.querySelector<HTMLInputElement>('[name="practice-title"]')?.value).toBe('렌더 이후 제목'));
    expect(root.querySelector<HTMLInputElement>('[name="practice-title"]')?.disabled).toBe(false);
  });

  it('restores the saved practice title instead of persisting an empty in-place edit', async () => {
    const saved = createTemplate();
    const onSaveTemplateEdit = vi.fn();
    const app = renderApp(root, {
      onOpenTemplate: async () => saved,
      onSaveTemplateEdit
    } as Parameters<typeof renderApp>[1] & { onSaveTemplateEdit: typeof onSaveTemplateEdit });
    app.setTemplates([saved]);
    root.querySelector<HTMLButtonElement>('[data-template-id="template-1"]')?.click();

    await vi.waitFor(() => expect(root.querySelector<HTMLInputElement>('[name="practice-title"]')).not.toBeNull());
    const title = root.querySelector<HTMLInputElement>('[name="practice-title"]');
    if (!title) {
      return;
    }
    title.value = '   ';
    title.dispatchEvent(new Event('change', { bubbles: true }));

    expect(onSaveTemplateEdit).not.toHaveBeenCalled();
    expect(title.value).toBe('후렴 고음 반복');
    expect(root.querySelector('.practice-message')?.textContent).toContain('템플릿 이름을 입력하세요.');
  });

  it('restores the prior practice title and reports a rejected in-place save', async () => {
    const saved = createTemplate();
    const app = renderApp(root, {
      onOpenTemplate: async () => saved,
      onSaveTemplateEdit: async () => Promise.reject(new Error('로컬 저장 공간을 확인하세요.'))
    });
    app.setTemplates([saved]);
    root.querySelector<HTMLButtonElement>('[data-template-id="template-1"]')?.click();

    await vi.waitFor(() => expect(root.querySelector<HTMLInputElement>('[name="practice-title"]')).not.toBeNull());
    const title = root.querySelector<HTMLInputElement>('[name="practice-title"]');
    if (!title) {
      return;
    }
    title.value = '저장 실패 제목';
    title.dispatchEvent(new Event('change', { bubbles: true }));

    await vi.waitFor(() => expect(root.querySelector('.practice-message')?.textContent).toContain('로컬 저장 공간을 확인하세요.'));
    expect(title.value).toBe('후렴 고음 반복');
    expect(title.disabled).toBe(false);
  });

  it('uses typed English fallback copy instead of a Korean title-save Error message', async () => {
    const saved = createTemplate();
    const app = renderApp(root, {
      locale: 'en',
      languagePreference: 'en',
      onOpenTemplate: async () => saved,
      onPracticeTitleChange: async () => Promise.reject(new Error('로컬 저장 공간을 확인하세요.'))
    } as Parameters<typeof renderApp>[1]);
    app.setTemplates([saved]);
    root.querySelector<HTMLButtonElement>('[data-template-id="template-1"]')?.click();

    await vi.waitFor(() => expect(root.querySelector<HTMLInputElement>('[name="practice-title"]')).not.toBeNull());
    const title = root.querySelector<HTMLInputElement>('[name="practice-title"]');
    if (!title) {
      throw new Error('Practice title input is unavailable.');
    }
    title.value = 'Failed title';
    title.dispatchEvent(new Event('change', { bubbles: true }));

    await vi.waitFor(() => expect(root.querySelector('.practice-message')?.textContent).toBe('Could not save the practice template.'));
    expect(root.querySelector('.practice-message')?.textContent).not.toContain('저장 공간');
    expect(title.value).toBe('후렴 고음 반복');
    expect(title.disabled).toBe(false);
  });

  it('changes and persists repeat settings from an opened piano-scale template', async () => {
    const saved = createTemplate({ type: 'warmup', loopCount: 3, restSeconds: 2, name: '피아노 스케일 · C3–C4' });
    const onPracticeRepeatSettingsChange = vi.fn(async (settings: { loopCount: number; restSeconds: number }) => ({ ...saved, ...settings }));
    const app = renderApp(root, {
      onOpenTemplate: async () => saved,
      onPracticeRepeatSettingsChange
    } as Parameters<typeof renderApp>[1] & { onPracticeRepeatSettingsChange: typeof onPracticeRepeatSettingsChange });

    app.setTemplates([saved]);
    root.querySelector<HTMLButtonElement>('[data-template-id="template-1"]')?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-practice-settings]')?.textContent).toContain('피아노 스케일'));
    const loopCount = root.querySelector<HTMLSelectElement>('[name="practice-loop-count"]');
    expect(loopCount).not.toBeNull();
    if (!loopCount) {
      return;
    }
    loopCount.value = '5';
    loopCount.dispatchEvent(new Event('change', { bubbles: true }));

    await vi.waitFor(() => expect(onPracticeRepeatSettingsChange).toHaveBeenCalledWith({ loopCount: 5, restSeconds: 2 }));
    expect(root.querySelector('[data-practice-settings]')?.textContent).toContain('5회 반복 / 2초 휴식');
  });

  it('localizes in-practice repeat controls without changing their saved numeric values', () => {
    const app = renderApp(root, { locale: 'en', languagePreference: 'en' } as Parameters<typeof renderApp>[1]);

    app.navigate('practice');

    const summary = root.querySelector('[data-practice-settings]')?.textContent ?? '';
    expect(summary).toContain('Key Original key');
    expect(summary).toContain('3 repetitions');
    expect(summary).toContain('2 seconds rest');
    expect(summary).not.toMatch(/키|회 반복|초 휴식/);
    expect(root.querySelector('.practice-repeat-controls legend')?.textContent).toBe('Repeat settings');
    expect(root.querySelector<HTMLSelectElement>('[name="practice-loop-count"]')?.value).toBe('3');
    expect(root.querySelector<HTMLSelectElement>('[name="practice-rest"]')?.value).toBe('2');
    expect(root.textContent).toContain('Changes while playing apply from the next repeat.');
  });

  it('localizes core English Practice labels on the initial render', () => {
    const app = renderApp(root, { locale: 'en', languagePreference: 'en' } as Parameters<typeof renderApp>[1]);

    app.navigate('practice');

    const endPractice = root.querySelector('[data-action="open-library"]')?.textContent ?? '';
    const currentPractice = root.querySelector('.practice-meta .kicker')?.textContent ?? '';
    const startRecording = root.querySelector('[data-action="toggle-recording"]')?.textContent ?? '';
    expect(endPractice).toBe('End practice');
    expect(currentPractice).toBe('Current practice');
    expect(startRecording).toBe('Start recording');
    expect(root.querySelector('[data-action="start-pitch-monitor"]')).toBeNull();
    expect(`${endPractice} ${currentPractice} ${startRecording}`).not.toMatch(/[ㄱ-ㅎㅏ-ㅣ가-힣]/);
  });

  it('localizes English Practice key controls, live chart accessibility, and recent-pitch explanation', () => {
    const app = renderApp(root, { locale: 'en', languagePreference: 'en' } as Parameters<typeof renderApp>[1]);

    app.navigate('practice');

    const keyGroup = root.querySelector<HTMLElement>('.practice-key-stepper');
    const lowerKey = root.querySelector<HTMLElement>('[data-action="shift-down"]');
    const raiseKey = root.querySelector<HTMLElement>('[data-action="shift-up"]');
    const liveChart = root.querySelector<HTMLElement>('.live-pitch-chart');
    const pitchWindow = root.querySelector<HTMLElement>('[data-pitch-window]');
    expect(keyGroup?.getAttribute('aria-label')).toBe('Current key controls');
    expect(lowerKey?.getAttribute('aria-label')).toBe('Lower key by one semitone');
    expect(raiseKey?.getAttribute('aria-label')).toBe('Raise key by one semitone');
    expect(liveChart?.getAttribute('aria-label')).toBe('Voice pitch over the last 10 seconds');
    expect(pitchWindow?.textContent).toContain('your voice over the last 10 seconds');
    expect(pitchWindow?.textContent).toContain('Silent sections are not connected.');
    expect([
      keyGroup?.getAttribute('aria-label'),
      lowerKey?.getAttribute('aria-label'),
      raiseKey?.getAttribute('aria-label'),
      liveChart?.getAttribute('aria-label'),
      pitchWindow?.textContent
    ].join(' ')).not.toMatch(/[ㄱ-ㅎㅏ-ㅣ가-힣]/);
  });

  it('tracks the current pass truthfully across repeat updates and resets it for a new Practice entry', async () => {
    const onPracticeRepeatSettingsChange = vi.fn(async (settings: { loopCount: number; restSeconds: number }) => (
      createTemplate({ ...settings })
    ));
    const app = renderApp(root, {
      locale: 'en',
      languagePreference: 'en',
      onPracticeRepeatSettingsChange
    } as Parameters<typeof renderApp>[1]);
    const passAwareApp = app as typeof app & { setPracticePass?: (pass: number) => void };
    app.navigate('practice');

    expect(typeof passAwareApp.setPracticePass).toBe('function');
    if (!passAwareApp.setPracticePass) {
      return;
    }
    expect(root.querySelector('.practice-stage')?.textContent).toBe('Practice 1 of 3');
    passAwareApp.setPracticePass(2);
    expect(root.querySelector('.practice-stage')?.textContent).toBe('Practice 2 of 3');

    const loopCount = root.querySelector<HTMLSelectElement>('[name="practice-loop-count"]');
    if (!loopCount) {
      throw new Error('Practice repeat control is unavailable.');
    }
    loopCount.value = '5';
    loopCount.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() => expect(onPracticeRepeatSettingsChange).toHaveBeenCalledOnce());
    expect(root.querySelector('.practice-stage')?.textContent).toBe('Practice 2 of 5');

    app.setPitchShiftCapability({ enabled: false, reason: 'render-failed', standardPlaybackEnabled: true });
    expect(root.querySelector('.practice-stage')?.textContent).toBe('Practice 2 of 5');

    app.navigate('home');
    app.navigate('practice');
    expect(root.querySelector('.practice-stage')?.textContent).toBe('Practice 1 of 5');
  });

  it('keeps an active run pass and total snapshot stable until the next structured run start', async () => {
    const saved = createTemplate({ type: 'warmup', loopCount: 3, restSeconds: 2, name: 'Scale C3–C4' });
    const onPracticeRepeatSettingsChange = vi.fn(async (settings: { loopCount: number; restSeconds: number }) => ({
      ...saved,
      ...settings
    }));
    const app = renderApp(root, {
      locale: 'en',
      languagePreference: 'en',
      onOpenTemplate: async () => saved,
      onPracticeRepeatSettingsChange
    } as Parameters<typeof renderApp>[1]);
    const progressAwareApp = app as Omit<typeof app, 'setPracticePass'> & {
      setPracticePass: (pass: number, totalPasses: number) => void;
    };
    app.setTemplates([saved]);
    root.querySelector<HTMLButtonElement>('[data-template-id="template-1"]')?.click();
    await vi.waitFor(() => expect(root.querySelector('.practice-stage')?.textContent).toBe('Practice 1 of 3'));

    progressAwareApp.setPracticePass(1, 3);
    app.setRestCountdown({ nextPass: 2, remainingMs: 1_000, totalMs: 2_000 });
    app.setPitchShiftCapability({ enabled: false, reason: 'audio-worklet-unavailable', standardPlaybackEnabled: true });
    expect(root.querySelector('.practice-stage')?.textContent).toBe('Practice 1 of 3');

    const loopCount = root.querySelector<HTMLSelectElement>('[name="practice-loop-count"]');
    if (!loopCount) {
      throw new Error('Practice repeat control is unavailable.');
    }
    loopCount.value = '5';
    loopCount.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() => expect(onPracticeRepeatSettingsChange).toHaveBeenCalledWith({ loopCount: 5, restSeconds: 2 }));
    expect(root.querySelector('.practice-stage')?.textContent).toBe('Practice 1 of 3');

    progressAwareApp.setPracticePass(2, 3);
    expect(root.querySelector('.practice-stage')?.textContent).toBe('Practice 2 of 3');

    progressAwareApp.setPracticePass(99, 3);
    expect(root.querySelector('.practice-stage')?.textContent).toBe('Practice 3 of 3');
    progressAwareApp.setPracticePass(1, 5);
    expect(root.querySelector('.practice-stage')?.textContent).toBe('Practice 1 of 5');

    app.navigate('home');
    app.navigate('practice');
    expect(root.querySelector('.practice-stage')?.textContent).toBe('Practice 1 of 5');
  });

  it.each(['en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const)(
    'renders a complete typed pitch-shift capability explanation without Korean leakage for %s',
    (locale) => {
      const app = renderApp(root, {
        locale,
        languagePreference: locale,
        pitchShiftEnabled: false,
        pitchShiftReason: 'audio-worklet-unavailable'
      } as Parameters<typeof renderApp>[1]);

      app.navigate('practice');

      const explanation = root.querySelector('.capability-message')?.textContent ?? '';
      expect(explanation).not.toBe('');
      expect(explanation).not.toContain('audio-worklet-unavailable');
      expect(explanation).not.toMatch(/[ㄱ-ㅎㅏ-ㅣ가-힣]/);
      expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.disabled).toBe(false);
    }
  );

  it.each(['en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const)(
    'renders typed unknown playback failure fallback without exposing arbitrary text for %s',
    async (locale) => {
      const app = renderApp(root, {
        locale,
        languagePreference: locale,
        onTogglePlayback: async () => Promise.reject(new Error('vendor secret 42'))
      } as Parameters<typeof renderApp>[1]);
      app.navigate('practice');

      root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.click();
      await vi.waitFor(() => expect(root.querySelector('.practice-message')?.textContent).not.toBe(''));

      const feedback = root.querySelector('.practice-message')?.textContent ?? '';
      expect(feedback).not.toBe('');
      expect(feedback).not.toContain('vendor secret 42');
      expect(feedback).not.toMatch(/[ㄱ-ㅎㅏ-ㅣ가-힣]/);
    }
  );

  it.each(['en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const)(
    'localizes typed manual and automatic reference legends while preserving user and musical values for %s',
    async (locale) => {
      const manual = createTemplate({
        id: 'manual-reference',
        name: 'Student-owned title — C4',
        referencePitches: [{ timeSec: 0, midi: 60 }]
      });
      const automatic = createTemplate({
        id: 'automatic-reference',
        name: 'Automatic title — F♯4',
        referencePitches: [{ timeSec: 0, midi: 66, origin: 'analysis', confidence: 0.9 }]
      });
      const app = renderApp(root, {
        locale,
        languagePreference: locale,
        onOpenTemplate: async (templateId) => templateId === manual.id ? manual : automatic
      } as Parameters<typeof renderApp>[1]);
      app.setTemplates([manual, automatic]);

      root.querySelector<HTMLButtonElement>('[data-template-id="manual-reference"]')?.click();
      await vi.waitFor(() => expect(root.querySelector('[data-pitch-legend]')).not.toBeNull());
      const manualLegend = root.querySelector('[data-pitch-legend]')?.textContent ?? '';
      expect(manualLegend).not.toMatch(/[ㄱ-ㅎㅏ-ㅣ가-힣]/);
      expect(root.querySelector<HTMLInputElement>('[name="practice-title"]')?.value).toBe('Student-owned title — C4');
      app.setLivePitch({ note: 'C4', cents: 7, confidence: 0.9, voiced: true });
      expect(root.querySelector('[data-live-note]')?.textContent).toBe('C4');

      app.navigate('home');
      root.querySelector<HTMLButtonElement>('[data-template-id="automatic-reference"]')?.click();
      await vi.waitFor(() => expect(root.querySelector<HTMLInputElement>('[name="practice-title"]')?.value).toBe('Automatic title — F♯4'));
      const automaticLegend = root.querySelector('[data-pitch-legend]')?.textContent ?? '';
      expect(automaticLegend).not.toMatch(/[ㄱ-ㅎㅏ-ㅣ가-힣]/);
      expect(automaticLegend).not.toBe(manualLegend);
      expect(root.querySelector<HTMLInputElement>('[name="practice-title"]')?.value).toBe('Automatic title — F♯4');
    }
  );

  it('keeps English transport, live-pitch, and recording labels after runtime mutations', () => {
    const app = renderApp(root, { locale: 'en', languagePreference: 'en' } as Parameters<typeof renderApp>[1]);
    app.navigate('practice');

    app.setPlaybackState('playing');
    expect(root.querySelector('[data-action="toggle-playback"]')?.textContent).toBe('Pause');
    app.setPlaybackState('paused');
    expect(root.querySelector('[data-action="toggle-playback"]')?.textContent).toBe('Resume');

    app.setLivePitch({ note: '—', cents: 0, confidence: 0, voiced: false });
    expect(root.querySelector('[data-live-status]')?.textContent).toBe('Waiting for input');
    app.setLivePitch({ note: 'C4', cents: 5, confidence: 0.9, voiced: true });
    expect(root.querySelector('[data-live-note]')?.textContent).toBe('C4');
    expect(root.querySelector('[data-live-status]')?.textContent).toBe('Nearly in tune');

    app.setRecordingActive(true);
    expect(root.querySelector('[data-action="toggle-recording"]')?.textContent).toBe('Save recording');
    app.setRecordingActive(false);
    expect(root.querySelector('[data-action="toggle-recording"]')?.textContent).toBe('Start recording');
  });

  it('keeps practice and editor key labels in English after shift and reset actions', () => {
    const app = renderApp(root, { locale: 'en', languagePreference: 'en' } as Parameters<typeof renderApp>[1]);
    app.navigate('practice');

    root.querySelector<HTMLButtonElement>('[data-action="shift-up"]')?.click();
    expect(root.querySelector<HTMLOutputElement>('[data-practice-key]')?.textContent).toBe('+1 semitones');
    root.querySelector<HTMLButtonElement>('[data-action="reset-key"]')?.click();
    expect(root.querySelector<HTMLOutputElement>('[data-practice-key]')?.textContent).toBe('Original key');

    app.navigate('editor');
    root.querySelector<HTMLButtonElement>('[data-action="editor-shift-down"]')?.click();
    expect(root.querySelector<HTMLOutputElement>('[data-editor-key]')?.textContent).toBe('-1 semitones');
    root.querySelector<HTMLButtonElement>('[data-action="editor-reset-key"]')?.click();
    expect(root.querySelector<HTMLOutputElement>('[data-editor-key]')?.textContent).toBe('Original key');
    expect(root.textContent).not.toMatch(/(?:원키|반음)/);
  });

  it('keeps the English practice summary after repeat settings mutate', async () => {
    const onPracticeRepeatSettingsChange = vi.fn(async (settings: { loopCount: number; restSeconds: number }) => (
      createTemplate({ ...settings })
    ));
    const app = renderApp(root, {
      locale: 'en',
      languagePreference: 'en',
      onPracticeRepeatSettingsChange
    } as Parameters<typeof renderApp>[1]);
    app.navigate('practice');
    const loopCount = root.querySelector<HTMLSelectElement>('[name="practice-loop-count"]');
    if (!loopCount) {
      throw new Error('Practice repeat control is unavailable.');
    }

    loopCount.value = '5';
    loopCount.dispatchEvent(new Event('change', { bubbles: true }));

    await vi.waitFor(() => expect(onPracticeRepeatSettingsChange).toHaveBeenCalledOnce());
    expect(root.querySelector('[data-practice-settings]')?.textContent).toContain('5 repetitions');
    expect(root.querySelector('[data-practice-settings]')?.textContent).not.toContain('회 반복');
  });

  it('uses typed English fallback copy for a non-Error repeat-settings rejection', async () => {
    const onPracticeRepeatSettingsChange = vi.fn(() => Promise.reject('storage unavailable'));
    const app = renderApp(root, {
      locale: 'en',
      languagePreference: 'en',
      onPracticeRepeatSettingsChange
    } as Parameters<typeof renderApp>[1]);
    app.navigate('practice');
    const loopCount = root.querySelector<HTMLSelectElement>('[name="practice-loop-count"]');
    if (!loopCount) {
      throw new Error('Practice repeat control is unavailable.');
    }

    loopCount.value = '5';
    loopCount.dispatchEvent(new Event('change', { bubbles: true }));

    await vi.waitFor(() => expect(root.querySelector('.practice-message')?.textContent).toBe('Could not save repeat settings. Try again.'));
    expect(root.querySelector('.practice-message')?.textContent).not.toContain('반복 설정');
    expect(loopCount.disabled).toBe(false);
  });

  it('uses typed English fallback copy instead of a Korean repeat-settings Error message', async () => {
    const onPracticeRepeatSettingsChange = vi.fn(() => Promise.reject(new Error('반복 설정을 로컬에 저장하지 못했습니다.')));
    const app = renderApp(root, {
      locale: 'en',
      languagePreference: 'en',
      onPracticeRepeatSettingsChange
    } as Parameters<typeof renderApp>[1]);
    app.navigate('practice');
    const loopCount = root.querySelector<HTMLSelectElement>('[name="practice-loop-count"]');
    if (!loopCount) {
      throw new Error('Practice repeat control is unavailable.');
    }

    loopCount.value = '5';
    loopCount.dispatchEvent(new Event('change', { bubbles: true }));

    await vi.waitFor(() => expect(root.querySelector('.practice-message')?.textContent).toBe('Could not save repeat settings. Try again.'));
    expect(root.querySelector('.practice-message')?.textContent).not.toContain('반복 설정');
    expect(loopCount.disabled).toBe(false);
  });

  it('keeps the English warm-up target label after runtime mutations', async () => {
    const saved = createTemplate({ type: 'warmup', name: 'Scale C3–C4' });
    const app = renderApp(root, {
      locale: 'en',
      languagePreference: 'en',
      onOpenTemplate: async () => saved
    } as Parameters<typeof renderApp>[1]);
    app.setTemplates([saved]);
    root.querySelector<HTMLButtonElement>('[data-template-id="template-1"]')?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-target-note]')).not.toBeNull());

    app.setWarmupTargetNote('C4');
    expect(root.querySelector('[data-target-note]')?.textContent).toBe('C4');
    app.setWarmupTargetNote(null);
    expect(root.querySelector('[data-target-note]')?.textContent).toBe('Waiting');
  });

  it('changes the song transport from play to pause and resume using runtime state', async () => {
    const onTogglePlayback = vi.fn()
      .mockResolvedValueOnce('playing')
      .mockResolvedValueOnce('paused')
      .mockResolvedValueOnce('playing');
    const app = renderApp(root, { onTogglePlayback } as Parameters<typeof renderApp>[1] & { onTogglePlayback: typeof onTogglePlayback });
    app.navigate('practice');

    root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.click();
    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.textContent).toBe('일시정지'));

    root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.click();
    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.textContent).toBe('이어 재생'));
  });

  it('keeps the current practice key visible and can return to the original key', () => {
    const onResetSemitone = vi.fn();
    const app = renderApp(root, { onResetSemitone } as Parameters<typeof renderApp>[1] & { onResetSemitone: typeof onResetSemitone });
    app.navigate('practice');

    root.querySelector<HTMLButtonElement>('[data-action="shift-up"]')?.click();
    expect(root.querySelector<HTMLOutputElement>('[data-practice-key]')?.textContent).toBe('+1 반음');

    root.querySelector<HTMLButtonElement>('[data-action="reset-key"]')?.click();
    expect(root.querySelector<HTMLOutputElement>('[data-practice-key]')?.textContent).toBe('원키');
    expect(onResetSemitone).toHaveBeenCalledOnce();
  });

  it('explains that a key change made during playback is queued for the next loop', async () => {
    const app = renderApp(root, { onTogglePlayback: async () => 'playing' } as Parameters<typeof renderApp>[1] & { onTogglePlayback: () => Promise<'playing'> });
    app.navigate('practice');
    root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.click();
    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.textContent).toBe('일시정지'));

    root.querySelector<HTMLButtonElement>('[data-action="shift-up"]')?.click();

    expect(root.querySelector('.practice-message')?.textContent).toContain('다음 반복에 적용');
  });

  it('shows the remaining rest countdown and hides it when playback resumes', () => {
    const app = renderApp(root);
    app.navigate('practice');

    app.setRestCountdown({ nextPass: 2, remainingMs: 1_800, totalMs: 2_000 });

    expect(root.querySelector<HTMLElement>('[data-rest-countdown]')?.hidden).toBe(false);
    expect(root.querySelector<HTMLElement>('[data-rest-remaining]')?.textContent).toBe('00:01.8');
    expect(root.textContent).toContain('다음 2회차까지');

    app.setRestCountdown(null);

    expect(root.querySelector<HTMLElement>('[data-rest-countdown]')?.hidden).toBe(true);
  });

  it('keeps the English rest countdown localized while preserving pass and time semantics', () => {
    const app = renderApp(root, { locale: 'en', languagePreference: 'en' } as Parameters<typeof renderApp>[1]);
    app.navigate('practice');

    app.setRestCountdown({ nextPass: 2, remainingMs: 1_800, totalMs: 2_000 });

    const countdown = root.querySelector<HTMLElement>('[data-rest-countdown]');
    expect(countdown?.hidden).toBe(false);
    expect(countdown?.textContent).toContain('Rest before pass 2.');
    expect(countdown?.textContent).toContain('00:01.8');
    expect(countdown?.textContent).not.toMatch(/다음|회차|까지/);
    expect(countdown?.querySelector<HTMLProgressElement>('[data-rest-progress]')?.max).toBe(2_000);
    expect(countdown?.querySelector<HTMLProgressElement>('[data-rest-progress]')?.value).toBe(200);
  });

  it('keeps normal playback available but disables key controls when the browser cannot pitch-shift safely', () => {
    const app = renderApp(root, { pitchShiftEnabled: false, pitchShiftReason: 'insufficient-memory' });
    app.navigate('practice');

    expect(root.querySelector<HTMLButtonElement>('[data-action="shift-down"]')?.disabled).toBe(true);
    expect(root.querySelector<HTMLButtonElement>('[data-action="shift-up"]')?.disabled).toBe(true);
    expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.disabled).toBe(false);
    expect(root.textContent).toContain('이 기기의 메모리에서는 안정적인 키 조절을 지원하지 않습니다. 원키 재생은 가능합니다.');
  });

  it('returns the transport to play when a shifted render fails after playback was requested', async () => {
    const app = renderApp(root, { onTogglePlayback: async () => 'playing' } as Parameters<typeof renderApp>[1] & { onTogglePlayback: () => Promise<'playing'> });
    app.navigate('practice');

    root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.click();
    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.textContent).toBe('일시정지'));

    app.setPitchShiftCapability({ enabled: false, reason: 'render-failed', standardPlaybackEnabled: true });

    expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.textContent).toBe('재생');
  });

  it('returns the transport to play when the runtime reports a failed local audio start', async () => {
    const app = renderApp(root, { onTogglePlayback: async () => 'playing' } as Parameters<typeof renderApp>[1] & { onTogglePlayback: () => Promise<'playing'> });
    app.navigate('practice');

    root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.click();
    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.textContent).toBe('일시정지'));

    app.setPlaybackState('idle');
    app.setPracticeMessage('원곡 재생을 시작할 수 없습니다.');

    expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.textContent).toBe('재생');
    expect(root.querySelector('.practice-message')?.textContent).toBe('원곡 재생을 시작할 수 없습니다.');
  });

  it('keeps the practice screen visible when local playback cannot start', async () => {
    const app = renderApp(root, { onTogglePlayback: async () => Promise.reject(new Error('이 기기에서는 키 조절을 시작할 수 없습니다.')) });
    app.navigate('practice');

    root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.click();

    await vi.waitFor(() => expect(root.querySelector('.practice-message')?.textContent).toBe('원곡 재생을 시작할 수 없습니다.'));
    expect(root.textContent).not.toContain('이 기기에서는 키 조절을 시작할 수 없습니다.');
  });

  it('updates the practice view with a locally detected note', () => {
    const app = renderApp(root);

    app.navigate('practice');
    app.setLivePitch({ note: 'A4', cents: 4, confidence: 0.92, voiced: true });

    expect(root.querySelector('[data-live-note]')?.textContent).toBe('A4');
    expect(root.textContent).toContain('거의 맞음');
  });

  it('states that input is waiting when there is no voiced microphone frame', () => {
    const app = renderApp(root);
    app.navigate('practice');

    app.setLivePitch({ note: '—', cents: 0, confidence: 0, voiced: false });

    expect(root.querySelector('[data-live-status]')?.textContent).toBe('입력 대기');
  });

  it('states that audible input is being analysed when no stable pitch is available yet', () => {
    const app = renderApp(root);
    app.navigate('practice');

    app.setLivePitch({ note: '—', cents: 0, confidence: 0, voiced: false, inputLevel: 0.2 });

    expect(root.querySelector('[data-live-status]')?.textContent).toBe('음높이 분석 중');
  });

  it('renders a single voiced pitch as a visible point', () => {
    const app = renderApp(root);
    app.navigate('practice');

    app.setLivePitch({ timestampMs: 0, note: 'G4', cents: 0, confidence: 0.92, voiced: true });

    expect(root.querySelector('[data-live-curve] circle')).not.toBeNull();
  });

  it('advances the pitch timeline through silence while showing a compact octave axis and range summary', () => {
    const app = renderApp(root);

    app.navigate('practice');
    app.setLivePitch({ timestampMs: 0, note: 'C4', cents: 0, confidence: 0.92, voiced: true });
    app.setLivePitch({ timestampMs: 100, note: '—', cents: 0, confidence: 0, voiced: false });
    app.setLivePitch({ timestampMs: 200, note: 'E4', cents: 0, confidence: 0.92, voiced: true });

    expect(root.querySelector('[data-pitch-octave-label="C4"]')).not.toBeNull();
    expect(root.querySelector('[data-pitch-octave-label="C5"]')).not.toBeNull();
    expect(root.querySelectorAll('[data-live-curve] circle')).toHaveLength(2);
    expect(root.querySelector('[data-pitch-low]')?.textContent).toBe('C4');
    expect(root.querySelector('[data-pitch-high]')?.textContent).toBe('E4');
  });

  it('keeps the full practice low and high notes after the live chart has scrolled past them', () => {
    const app = renderApp(root);

    app.navigate('practice');
    app.setLivePitch({ timestampMs: 0, note: 'C4', cents: 0, confidence: 0.92, voiced: true });
    app.setLivePitch({ timestampMs: 11_000, note: 'G4', cents: 0, confidence: 0.92, voiced: true });

    expect(root.querySelector('[data-pitch-low]')?.textContent).toBe('C4');
    expect(root.querySelector('[data-pitch-high]')?.textContent).toBe('G4');
  });

  it('resets a completed run before replay while pause and resume preserve the current pitch state', () => {
    const app = renderApp(root);
    app.navigate('practice');
    app.setPlaybackState('playing');
    [0, 100, 200, 300].forEach((timestampMs) => {
      app.setLivePitch({ timestampMs, note: 'C5', cents: 0, confidence: 0.92, voiced: true });
    });

    expect(root.querySelector('[data-pitch-octave-label="D4"]')).not.toBeNull();
    expect(root.querySelector('[data-pitch-low]')?.textContent).toBe('C5');

    app.setPlaybackState('idle');
    app.setPlaybackState('playing');

    expect(root.querySelectorAll('[data-live-curve] path')).toHaveLength(0);
    expect(root.querySelector('[data-pitch-low]')?.textContent).toBe('—');
    expect(root.querySelector('[data-pitch-high]')?.textContent).toBe('—');
    expect(root.querySelector('[data-pitch-octave-label="C4"]')).not.toBeNull();

    app.setLivePitch({ timestampMs: 1_000, note: 'D4', cents: 0, confidence: 0.92, voiced: true });
    const replayPath = root.querySelector<SVGPathElement>('[data-live-curve] path')?.getAttribute('d');
    app.setPlaybackState('paused');
    app.setPlaybackState('playing');

    expect(root.querySelector('[data-pitch-low]')?.textContent).toBe('D4');
    expect(root.querySelector<SVGPathElement>('[data-live-curve] path')?.getAttribute('d')).toBe(replayPath);
  });

  it('renders a transposed stepped reference behind the live curve and explains both lines', async () => {
    const saved = createTemplate({ semitoneShift: 0, referencePitches: [{ timeSec: 0, midi: 64 }, { timeSec: 2, midi: 67 }] });
    const app = renderApp(root, { onOpenTemplate: async () => saved });
    app.setTemplates([saved]);

    root.querySelector<HTMLButtonElement>('[data-template-id="template-1"]')?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-reference-curve]')).not.toBeNull());

    app.setLivePitch({ timestampMs: 0, sourceTimeSec: 0, note: 'C4', cents: 0, confidence: 0.92, voiced: true });
    const initialPath = root.querySelector<SVGPathElement>('[data-reference-curve] path')?.getAttribute('d');
    const setReferenceSemitoneShift = (app as unknown as { setReferenceSemitoneShift?: (shift: number) => void }).setReferenceSemitoneShift;

    expect(root.textContent).toContain('주황 점선은 기준음, 파란 선은 내 목소리입니다.');
    expect(initialPath).toContain('M');
    expect(typeof setReferenceSemitoneShift).toBe('function');
    if (!setReferenceSemitoneShift) {
      return;
    }

    setReferenceSemitoneShift(-6);

    expect(root.querySelector<SVGPathElement>('[data-reference-curve] path')?.getAttribute('d')).not.toBe(initialPath);
    expect(root.querySelector('[data-pitch-octave-label="A3"]')).not.toBeNull();
  });

  it('labels a persisted automatic reference estimate separately from the student pitch', async () => {
    const saved = createTemplate({
      semitoneShift: -1,
      referencePitches: [{ timeSec: 0, midi: 64, origin: 'analysis', confidence: 0.9 }]
    });
    const app = renderApp(root, { onOpenTemplate: async () => saved });
    app.setTemplates([saved]);

    root.querySelector<HTMLButtonElement>('[data-template-id="template-1"]')?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-reference-curve]')).not.toBeNull());
    app.setLivePitch({ timestampMs: 0, sourceTimeSec: 0, note: 'D4', cents: 0, confidence: 0.92, voiced: true });

    expect(root.textContent).toContain('주황 점선은 자동 분석 기준선, 파란 선은 내 목소리입니다.');
    expect(root.querySelector('[data-reference-curve] path')).not.toBeNull();
  });

  it('scrolls the practice pitch labels by one natural note instead of replacing the full octave', () => {
    const app = renderApp(root);
    app.navigate('practice');

    [0, 100, 200, 300].forEach((timestampMs) => {
      app.setLivePitch({ timestampMs, note: 'C5', cents: 0, confidence: 0.92, voiced: true });
    });

    expect(root.querySelector('[data-pitch-octave-label="D4"]')).not.toBeNull();
    expect(root.querySelector('[data-pitch-octave-label="D5"]')).not.toBeNull();
    expect(root.querySelector('[data-pitch-octave-label="C4"]')).toBeNull();
  });

  it('locks the live chart around the selected practice high note instead of following later pitches', () => {
    const app = renderApp(root);
    app.navigate('practice');

    const highest = root.querySelector<HTMLSelectElement>('[name="pitch-viewport-highest"]');
    expect(highest).not.toBeNull();
    if (!highest) {
      return;
    }
    highest.value = '72';
    highest.dispatchEvent(new Event('change', { bubbles: true }));

    expect(highest.selectedOptions[0]?.textContent).toBe('C5 (3옥 도)');
    expect(Array.from(highest.options).find((option) => option.value === '71')?.textContent).toBe('B4 (2옥 시)');
    expect(Array.from(highest.options).find((option) => option.value === '74')?.textContent).toBe('D5 (3옥 레)');
    expect(root.textContent).toContain('그래프 상단 C5 (3옥 도)에 고정됩니다.');
    [0, 100, 200, 300].forEach((timestampMs) => {
      app.setLivePitch({ timestampMs, note: 'C6', cents: 0, confidence: 0.92, voiced: true });
    });

    expect(root.querySelector('[data-pitch-octave-label="C4"]')).not.toBeNull();
    expect(root.querySelector('[data-pitch-octave-label="C5"]')).not.toBeNull();
    expect(root.querySelector('[data-pitch-octave-label="E5"]')).toBeNull();

    const automatic = root.querySelector<HTMLSelectElement>('[name="pitch-viewport-highest"]');
    if (!automatic) {
      throw new Error('Automatic chart control is unavailable.');
    }
    automatic.value = '';
    automatic.dispatchEvent(new Event('change', { bubbles: true }));
    expect(root.textContent).toContain('현재 음에 맞춰 자동으로 움직입니다.');
    app.setLivePitch({ timestampMs: 400, note: 'C6', cents: 0, confidence: 0.92, voiced: true });

    expect(root.querySelector('[data-pitch-octave-label="D4"]')).not.toBeNull();
  });

  it('shows fixed-window overflow as isolated directional markers instead of an edge rail', () => {
    const app = renderApp(root);
    app.navigate('practice');

    const highest = root.querySelector<HTMLSelectElement>('[name="pitch-viewport-highest"]');
    if (!highest) {
      throw new Error('Fixed chart control is unavailable.');
    }
    highest.value = '72';
    highest.dispatchEvent(new Event('change', { bubbles: true }));

    app.setLivePitch({ timestampMs: 0, note: 'C6', cents: 0, confidence: 0.92, voiced: true });
    app.setLivePitch({ timestampMs: 40, note: 'D6', cents: 0, confidence: 0.92, voiced: true });

    expect(root.querySelectorAll('[data-live-curve] [data-pitch-edge="above"]')).toHaveLength(2);
    expect(root.querySelectorAll('[data-live-curve] path')).toHaveLength(0);
  });

  it('keeps scientific-only high-note labels outside Korean', () => {
    const app = renderApp(root, { locale: 'en' });
    app.navigate('practice');

    const highest = root.querySelector<HTMLSelectElement>('[name="pitch-viewport-highest"]');
    expect(Array.from(highest?.options ?? []).find((option) => option.value === '72')?.textContent).toBe('C5');
    if (!highest) {
      throw new Error('Fixed chart control is unavailable.');
    }
    highest.value = '72';
    highest.dispatchEvent(new Event('change', { bubbles: true }));
    expect(root.querySelector('[data-pitch-viewport-status]')?.textContent).toBe('Chart top C5 is locked.');
    expect(root.querySelector('[data-pitch-viewport-status]')?.textContent).not.toContain('옥');
  });

  it('keeps a fixed chart axis when an active reference line falls outside the selected range', async () => {
    const saved = createTemplate({ referencePitches: [{ timeSec: 0, midi: 48 }] });
    const app = renderApp(root, { onOpenTemplate: async () => saved });
    app.setTemplates([saved]);
    root.querySelector<HTMLButtonElement>('[data-template-id="template-1"]')?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-reference-curve]')).not.toBeNull());

    const highest = root.querySelector<HTMLSelectElement>('[name="pitch-viewport-highest"]');
    if (!highest) {
      throw new Error('Fixed chart control is unavailable.');
    }
    highest.value = '72';
    highest.dispatchEvent(new Event('change', { bubbles: true }));
    app.setLivePitch({ timestampMs: 0, sourceTimeSec: 0, note: 'C5', cents: 0, confidence: 0.92, voiced: true });
    app.setReferenceSemitoneShift(-1);

    expect(root.querySelector('[data-pitch-octave-label="C4"]')).not.toBeNull();
    expect(root.querySelector('[data-pitch-octave-label="C5"]')).not.toBeNull();
    expect(root.querySelector('[data-pitch-octave-label="C3"]')).toBeNull();
  });

  it('blocks practice and explains when microphone permission is denied', async () => {
    const app = renderApp(root, { onStartPitchMonitor: async () => Promise.reject(new DOMException('Denied', 'NotAllowedError')) });

    app.navigate('practice');

    await vi.waitFor(() => expect(root.textContent).toContain('마이크 권한이 필요합니다'));
    expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')).toBeNull();
    expect(root.querySelector('[data-action="start-pitch-monitor"]')).toBeNull();
    expect(root.querySelector('[data-action="toggle-recording"]')).toBeNull();
    expect(root.querySelector('[data-action="retry-microphone"]')).not.toBeNull();
  });

  it('shows an understandable English gate when microphone permission is denied', async () => {
    const app = renderApp(root, {
      locale: 'en',
      languagePreference: 'en',
      onStartPitchMonitor: async () => Promise.reject(new DOMException('Denied', 'NotAllowedError'))
    });
    app.navigate('practice');

    await vi.waitFor(() => expect(root.querySelector('[data-microphone-gate]')?.textContent).toContain('Microphone access is required'));
    const gate = root.querySelector('[data-microphone-gate]')?.textContent ?? '';
    expect(gate).toContain('Microphone access is required');
    expect(gate).toContain('Allow microphone access to start pitch analysis and practice.');
    expect(gate).toContain('Reconnect microphone');
    expect(gate).not.toMatch(/[ㄱ-ㅎㅏ-ㅣ가-힣]/);
  });

  it('shows a headphone notice and waits for confirmation before requesting local recording permissions', async () => {
    const onToggleRecording = vi.fn(async () => true);
    const app = renderApp(root, { onToggleRecording });
    app.navigate('practice');

    root.querySelector<HTMLButtonElement>('[data-action="toggle-recording"]')?.click();

    expect(onToggleRecording).not.toHaveBeenCalled();
    expect(root.querySelector('[role="dialog"]')?.textContent).toContain('이어폰');
    root.querySelector<HTMLButtonElement>('[data-action="confirm-start-recording"]')?.click();

    await vi.waitFor(() => expect(onToggleRecording).toHaveBeenCalledWith('audio'));
  });

  it('localizes the English recording preflight notice, privacy copy, and actions', () => {
    const app = renderApp(root, { locale: 'en', languagePreference: 'en' } as Parameters<typeof renderApp>[1]);
    app.navigate('practice');

    root.querySelector<HTMLButtonElement>('[data-action="toggle-recording"]')?.click();

    const dialog = root.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog?.textContent).toContain('Local recording notice');
    expect(dialog?.textContent).toContain('Are you using headphones?');
    expect(dialog?.textContent).toContain('source audio from your speakers');
    expect(dialog?.textContent).toContain('your voice and the pitch display');
    expect(dialog?.textContent).toContain('source audio is not included');
    expect(dialog?.querySelector('[data-action="cancel-recording-preflight"]')?.textContent).toBe('Cancel');
    expect(dialog?.querySelector('[data-action="confirm-start-recording"]')?.textContent).toBe('Start recording');
    expect(dialog?.textContent).not.toMatch(/[ㄱ-ㅎㅏ-ㅣ가-힣]/);
  });

  it('defaults recording to voice and pitch, and passes camera mode only after an explicit choice', async () => {
    const onToggleRecording = vi.fn(async () => true);
    const app = renderApp(root, { onToggleRecording });
    app.navigate('practice');

    expect(root.querySelector<HTMLButtonElement>('[data-recording-mode="audio"]')?.getAttribute('aria-pressed')).toBe('true');
    root.querySelector<HTMLButtonElement>('[data-recording-mode="camera"]')?.click();
    root.querySelector<HTMLButtonElement>('[data-action="toggle-recording"]')?.click();
    root.querySelector<HTMLButtonElement>('[data-action="confirm-start-recording"]')?.click();

    await vi.waitFor(() => expect(onToggleRecording).toHaveBeenCalledWith('camera'));
  });

  it('keeps a recording finalization recovery message instead of replacing it with a generic permission error', async () => {
    const onToggleRecording = vi.fn(async () => {
      throw new Error('녹음을 저장하지 못했지만 가능한 부분은 중단된 녹음으로 보관했습니다. 연습 노트에서 복구할 수 있습니다.');
    });
    const app = renderApp(root, { onToggleRecording });
    app.navigate('practice');

    root.querySelector<HTMLButtonElement>('[data-action="toggle-recording"]')?.click();
    root.querySelector<HTMLButtonElement>('[data-action="confirm-start-recording"]')?.click();

    await vi.waitFor(() => expect(root.querySelector('.practice-message')?.textContent).toContain('중단된 녹음으로 보관했습니다.'));
  });

  it('uses typed English recording fallback instead of a Korean low-storage Error message', async () => {
    const onToggleRecording = vi.fn(async () => {
      throw new Error('녹음을 시작하려면 이 브라우저에 200MB 이상의 여유 공간이 필요합니다.');
    });
    const app = renderApp(root, {
      locale: 'en',
      languagePreference: 'en',
      onToggleRecording
    } as Parameters<typeof renderApp>[1]);
    app.navigate('practice');

    root.querySelector<HTMLButtonElement>('[data-action="toggle-recording"]')?.click();
    root.querySelector<HTMLButtonElement>('[data-action="confirm-start-recording"]')?.click();

    await vi.waitFor(() => expect(root.querySelector('.practice-message')?.textContent).toBe('Check recording permission or local storage on this device.'));
    expect(root.querySelector('.practice-message')?.textContent).not.toContain('여유 공간');
  });

  it('stops local practice adapters before returning to the template library', async () => {
    const onLeavePractice = vi.fn(async () => true);
    const app = renderApp(root, { onLeavePractice });
    app.navigate('practice');

    root.querySelector<HTMLButtonElement>('[data-action="open-library"]')?.click();

    await vi.waitFor(() => expect(onLeavePractice).toHaveBeenCalledOnce());
    expect(root.textContent).toContain('오늘의 연습');
  });

  it('preserves a recording recovery message when leaving Practice cannot finalize a retained recording', async () => {
    const onLeavePractice = vi.fn(async () => {
      throw new Error('녹음을 저장하지 못했지만 가능한 부분은 중단된 녹음으로 보관했습니다. 연습 노트에서 복구할 수 있습니다.');
    });
    const app = renderApp(root, { onLeavePractice });
    app.navigate('practice');

    root.querySelector<HTMLButtonElement>('[data-action="open-library"]')?.click();

    await vi.waitFor(() => expect(root.querySelector('.practice-message')?.textContent).toContain('중단된 녹음으로 보관했습니다.'));
  });

  it('renders an audio-only result without a video element', () => {
    const app = renderApp(root);

    app.navigate('result-audio');

    expect(root.textContent).toContain('오디오 전용 결과');
    expect(root.querySelector('video')).toBeNull();
  });

  it('shows a browser-local recording in the matching audio or video result player', () => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:local-recording'), revokeObjectURL: vi.fn() });
    const app = renderApp(root);
    const recording: LocalRecording = {
      id: 'recording-1',
      templateId: 'template-1',
      mimeType: 'video/webm;codecs=vp8,opus',
      hasVideo: true,
      width: 960,
      height: 540,
      frameRate: 24,
      audioBitrate: 128_000,
      durationMs: 1_000,
      createdAt: 1,
      isFinal: true,
      blob: new Blob(['local recording'], { type: 'video/webm' }),
      pitchSamples: [{ timestampMs: 100, frequencyHz: 440, note: 'A4', cents: 0, confidence: 0.9, voiced: true }]
    };

    app.showRecording(recording);

    expect(root.querySelector<HTMLVideoElement>('[data-local-media]')?.src).toBe('blob:local-recording');
    expect(root.querySelector<HTMLButtonElement>('[data-action="export-recording"]')).not.toBeNull();
    expect(root.querySelector('[data-ad-slot]')).toBeNull();
  });

  it('enables local result playback controls only after the recorded Blob has loaded metadata', () => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:verified-recording'), revokeObjectURL: vi.fn() });
    const app = renderApp(root);
    app.showRecording({
      id: 'recording-verified', templateId: 'template-1', mimeType: 'audio/webm;codecs=opus', hasVideo: false,
      width: null, height: null, frameRate: null, audioBitrate: 128_000, durationMs: 1_000, createdAt: 1,
      isFinal: true, blob: new Blob(['local'], { type: 'audio/webm;codecs=opus' }), pitchSamples: []
    });
    const media = root.querySelector<HTMLAudioElement>('[data-local-media]');

    expect(media?.controls).toBe(false);
    media?.dispatchEvent(new Event('loadedmetadata'));

    expect(media?.controls).toBe(true);
    expect(root.querySelector<HTMLElement>('[data-result-state]')?.dataset.resultState).toBe('playable');
  });

  it('keeps English result verification and export feedback after post-render events', async () => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:localized-result'), revokeObjectURL: vi.fn() });
    const onExportRecording = vi.fn(async () => 'shared' as const);
    const app = renderApp(root, {
      locale: 'en',
      languagePreference: 'en',
      onExportRecording
    } as Parameters<typeof renderApp>[1]);
    const recording: LocalRecording = {
      id: 'localized-result', templateId: 'template-1', mimeType: 'audio/webm;codecs=opus', hasVideo: false,
      width: null, height: null, frameRate: null, audioBitrate: 128_000, durationMs: 1_000, createdAt: 1,
      isFinal: true, blob: new Blob(['local'], { type: 'audio/webm;codecs=opus' }), pitchSamples: []
    };
    app.showRecording(recording);

    root.querySelector<HTMLAudioElement>('[data-local-media]')?.dispatchEvent(new Event('loadedmetadata'));
    expect(root.querySelector('[data-result-message]')?.textContent).toBe('This result can be played on this device.');

    root.querySelector<HTMLButtonElement>('[data-action="export-recording"]')?.click();
    await vi.waitFor(() => expect(onExportRecording).toHaveBeenCalledWith(recording));
    expect(root.querySelector('[data-result-message]')?.textContent).toBe('Opened the share sheet.');
  });

  it('keeps recorded pitch review on the same labelled octave scale with the detected range', () => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:pitch-review'), revokeObjectURL: vi.fn() });
    const app = renderApp(root);
    app.showRecording({
      id: 'recording-pitch-review', templateId: 'template-1', mimeType: 'audio/webm;codecs=opus', hasVideo: false,
      width: null, height: null, frameRate: null, audioBitrate: 128_000, durationMs: 2_000, createdAt: 1,
      isFinal: true, blob: new Blob(['local'], { type: 'audio/webm;codecs=opus' }),
      pitchSamples: [
        { timestampMs: 0, frequencyHz: 261.63, note: 'C4', cents: 0, confidence: 0.9, voiced: true },
        { timestampMs: 100, frequencyHz: 0, note: '—', cents: 0, confidence: 0, voiced: false },
        { timestampMs: 200, frequencyHz: 329.63, note: 'E4', cents: 0, confidence: 0.9, voiced: true }
      ]
    });

    expect(root.querySelector('[data-result-pitch-axis] [data-pitch-octave-label="C4"]')).not.toBeNull();
    expect(root.querySelectorAll('[data-result-pitch-curve] circle')).toHaveLength(2);
    expect(root.querySelector('[data-result-pitch-low]')?.textContent).toBe('C4');
    expect(root.querySelector('[data-result-pitch-high]')?.textContent).toBe('E4');
  });

  it('hands a retained local recording to the export action instead of relying on a download link', async () => {
    const onExportRecording = vi.fn(async () => 'shared');
    const app = renderApp(root, { onExportRecording } as Parameters<typeof renderApp>[1] & { onExportRecording: typeof onExportRecording });
    const recording: LocalRecording = {
      id: 'recording-export', templateId: 'template-1', mimeType: 'audio/webm;codecs=opus', hasVideo: false,
      width: null, height: null, frameRate: null, audioBitrate: 128_000, durationMs: 1_000, createdAt: 1,
      isFinal: true, blob: new Blob(['local'], { type: 'audio/webm;codecs=opus' }), pitchSamples: []
    };

    app.showRecording(recording);
    root.querySelector<HTMLButtonElement>('[data-action="export-recording"]')?.click();

    await vi.waitFor(() => expect(onExportRecording).toHaveBeenCalledWith(recording));
    expect(root.textContent).toContain('공유 시트를 열었습니다.');
  });

  it('does not claim an export succeeded when no local export port is available', () => {
    const app = renderApp(root);
    app.showRecording({
      id: 'recording-no-export', templateId: 'template-1', mimeType: 'audio/webm;codecs=opus', hasVideo: false,
      width: null, height: null, frameRate: null, audioBitrate: 128_000, durationMs: 1_000, createdAt: 1,
      isFinal: true, blob: new Blob(['local'], { type: 'audio/webm;codecs=opus' }), pitchSamples: []
    });

    root.querySelector<HTMLButtonElement>('[data-action="export-recording"]')?.click();

    expect(root.textContent).toContain('이 기기에서 결과 파일을 내보낼 수 없습니다.');
  });

  it('keeps a local recording but explains when its result media cannot play', () => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:unplayable-recording'), revokeObjectURL: vi.fn() });
    const app = renderApp(root);
    app.showRecording({
      id: 'recording-unplayable', templateId: 'template-1', mimeType: 'video/webm;codecs=vp8,opus', hasVideo: true,
      width: 960, height: 540, frameRate: 24, audioBitrate: 128_000, durationMs: 1_000, createdAt: 1,
      isFinal: true, blob: new Blob(['local'], { type: 'video/webm;codecs=vp8,opus' }), pitchSamples: []
    });

    root.querySelector<HTMLVideoElement>('[data-local-media]')?.dispatchEvent(new Event('error'));

    expect(root.querySelector<HTMLElement>('[data-result-state]')?.dataset.resultState).toBe('error');
    expect(root.textContent).toContain('이 결과는 이 브라우저에서 미리 재생할 수 없습니다.');
    expect(root.querySelector<HTMLButtonElement>('[data-action="export-recording"]')).not.toBeNull();
  });

  it('requires confirmation before deleting a finalized local recording', async () => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:final-recording'), revokeObjectURL: vi.fn() });
    const onDeleteRecording = vi.fn(async () => undefined);
    const app = renderApp(root, { onDeleteRecording });
    app.showRecording({
      id: 'recording-delete', templateId: 'template-1', mimeType: 'audio/webm;codecs=opus', hasVideo: false,
      width: null, height: null, frameRate: null, audioBitrate: 128_000, durationMs: 1_000, createdAt: 1,
      isFinal: true, blob: new Blob(['final'], { type: 'audio/webm' }), pitchSamples: []
    });

    root.querySelector<HTMLButtonElement>('[data-action="request-delete-recording"]')?.click();

    expect(onDeleteRecording).not.toHaveBeenCalled();
    expect(root.querySelector('[role="alertdialog"]')?.textContent).toContain('녹음 결과를 삭제할까요?');
    root.querySelector<HTMLButtonElement>('[data-action="confirm-delete-recording"]')?.click();

    await vi.waitFor(() => expect(onDeleteRecording).toHaveBeenCalledWith('recording-delete'));
    expect(root.textContent).toContain('오늘의 연습');
  });

  it('offers a recoverable local partial recording for preview instead of silently deleting it', async () => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:recovered-recording'), revokeObjectURL: vi.fn() });
    const partial: LocalRecording = {
      id: 'partial-1', templateId: 'template-1', mimeType: 'audio/webm;codecs=opus', hasVideo: false,
      width: null, height: null, frameRate: null, audioBitrate: 128_000, durationMs: 5_000, createdAt: 1,
      isFinal: false, blob: new Blob(['partial'], { type: 'audio/webm' }), pitchSamples: []
    };
    const onRecoverRecording = vi.fn(async () => partial);
    const app = renderApp(root, { onRecoverRecording } as Parameters<typeof renderApp>[1] & { onRecoverRecording: typeof onRecoverRecording });
    const setRecoverableRecordings = (app as unknown as { setRecoverableRecordings?: (recordings: readonly LocalRecording[]) => void }).setRecoverableRecordings;

    expect(typeof setRecoverableRecordings).toBe('function');
    if (!setRecoverableRecordings) {
      return;
    }
    setRecoverableRecordings([partial]);
    expect(root.textContent).toContain('중단된 녹음');
    root.querySelector<HTMLButtonElement>('[data-action="recover-recording"][data-recording-id="partial-1"]')?.click();

    await vi.waitFor(() => expect(onRecoverRecording).toHaveBeenCalledWith('partial-1'));
    expect(root.querySelector<HTMLAudioElement>('[data-local-media]')?.src).toBe('blob:recovered-recording');
  });
});
