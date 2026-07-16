// @vitest-environment jsdom

import { renderApp } from '../../src/ui/app';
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
    expect(root.textContent).toContain('후렴 고음 반복');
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
      loops.value = '5';
      rest.value = '1.5';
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
    await vi.waitFor(() => expect(root.textContent).toContain('후렴 고음 반복'));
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

  it('runs automatic reference analysis only after an explicit editor action and keeps its gaps', async () => {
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

  it('prevents saving a template while its local baseline analysis is still running', async () => {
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
    root.querySelector<HTMLButtonElement>('[data-action="analyze-reference-pitches"]')?.click();
    expect(root.querySelector<HTMLButtonElement>('[data-action="start-practice"]')?.disabled).toBe(true);

    completeAnalysis([{ timeSec: 0, midi: 60, origin: 'analysis' }]);
    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="start-practice"]')?.disabled).toBe(false));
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
    root.querySelector<HTMLButtonElement>('[data-action="start-pitch-monitor"]')?.click();

    expect(onTogglePlayback).toHaveBeenCalledOnce();
    expect(onSemitoneChange).toHaveBeenCalledWith(-1);
    expect(onStartPitchMonitor).toHaveBeenCalledOnce();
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

    expect(root.querySelector('.practice-repeat-controls legend')?.textContent).toBe('Repeat settings');
    expect(root.querySelector<HTMLSelectElement>('[name="practice-loop-count"]')?.value).toBe('3');
    expect(root.querySelector<HTMLSelectElement>('[name="practice-rest"]')?.value).toBe('2');
    expect(root.textContent).toContain('Changes while playing apply from the next repeat.');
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

  it('keeps normal playback available but disables key controls when the browser cannot pitch-shift safely', () => {
    const app = renderApp(root, { pitchShiftEnabled: false, pitchShiftReason: '이 기기에서는 키 조절을 지원하지 않습니다.' } as Parameters<typeof renderApp>[1] & { pitchShiftEnabled: boolean; pitchShiftReason: string });
    app.navigate('practice');

    expect(root.querySelector<HTMLButtonElement>('[data-action="shift-down"]')?.disabled).toBe(true);
    expect(root.querySelector<HTMLButtonElement>('[data-action="shift-up"]')?.disabled).toBe(true);
    expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.disabled).toBe(false);
    expect(root.textContent).toContain('이 기기에서는 키 조절을 지원하지 않습니다.');
  });

  it('returns the transport to play when a shifted render fails after playback was requested', async () => {
    const app = renderApp(root, { onTogglePlayback: async () => 'playing' } as Parameters<typeof renderApp>[1] & { onTogglePlayback: () => Promise<'playing'> });
    app.navigate('practice');

    root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.click();
    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.textContent).toBe('일시정지'));

    app.setPitchShiftCapability({ enabled: false, reason: '렌더 실패', standardPlaybackEnabled: true });

    expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.textContent).toBe('재생');
  });

  it('keeps the practice screen visible when local playback cannot start', async () => {
    const app = renderApp(root, { onTogglePlayback: async () => Promise.reject(new Error('이 기기에서는 키 조절을 시작할 수 없습니다.')) });
    app.navigate('practice');

    root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.click();

    await vi.waitFor(() => expect(root.textContent).toContain('이 기기에서는 키 조절을 시작할 수 없습니다.'));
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

  it('advances the pitch timeline through silence while showing a compact octave axis and range summary', () => {
    const app = renderApp(root);

    app.navigate('practice');
    app.setLivePitch({ timestampMs: 0, note: 'C4', cents: 0, confidence: 0.92, voiced: true });
    app.setLivePitch({ timestampMs: 100, note: '—', cents: 0, confidence: 0, voiced: false });
    app.setLivePitch({ timestampMs: 200, note: 'E4', cents: 0, confidence: 0.92, voiced: true });

    expect(root.querySelector('[data-pitch-octave-label="C4"]')).not.toBeNull();
    expect(root.querySelector('[data-pitch-octave-label="C5"]')).not.toBeNull();
    expect(root.querySelectorAll('[data-live-curve] path')).toHaveLength(2);
    expect(root.querySelector('[data-pitch-low]')?.textContent).toBe('C4');
    expect(root.querySelector('[data-pitch-high]')?.textContent).toBe('E4');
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

  it('keeps practice usable and explains when microphone permission is denied', async () => {
    const app = renderApp(root, { onStartPitchMonitor: async () => Promise.reject(new DOMException('Denied', 'NotAllowedError')) });

    app.navigate('practice');
    root.querySelector<HTMLButtonElement>('[data-action="start-pitch-monitor"]')?.click();

    await vi.waitFor(() => expect(root.textContent).toContain('마이크 권한을 허용하면 실시간 피치를 볼 수 있습니다.'));
    expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')).not.toBeNull();
    expect(root.querySelector('[data-action="start-pitch-monitor"]')).toBeNull();
    expect(root.querySelector('[data-action="toggle-recording"]')).toBeNull();
  });

  it('shows a headphone notice and waits for confirmation before requesting local recording permissions', async () => {
    const onToggleRecording = vi.fn(async () => true);
    const app = renderApp(root, { onToggleRecording });
    app.navigate('practice');

    root.querySelector<HTMLButtonElement>('[data-action="toggle-recording"]')?.click();

    expect(onToggleRecording).not.toHaveBeenCalled();
    expect(root.querySelector('[role="dialog"]')?.textContent).toContain('이어폰');
    root.querySelector<HTMLButtonElement>('[data-action="confirm-start-recording"]')?.click();

    await vi.waitFor(() => expect(onToggleRecording).toHaveBeenCalledOnce());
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
    expect(root.querySelectorAll('[data-result-pitch-curve] path')).toHaveLength(2);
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
