// @vitest-environment jsdom

import { renderApp as renderProductionApp } from '../../src/ui/app';
import type { PracticeTemplateUpdateInput } from '../../src/app-runtime';
import { CatalogCopyError, recordingRecoveryMessage, uiFeedbackMessage } from '../../src/i18n/catalog';
import type { LocalRecording, PracticeTemplate, RecordingSummary } from '../../src/storage/local-store';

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

type ReferencePitchFixture = NonNullable<PracticeTemplate['referencePitches']>;

interface LanePoint {
  x: number;
  y: number;
}

interface LaneAxisLabel {
  solfege: string;
  note: string;
  midi: number;
  y: number;
}

const LANE_SOURCE_DURATION_SEC = 10;
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
const SOLFEGE_BY_LETTER: Readonly<Record<string, string>> = { C: '도', D: '레', E: '미', F: '파', G: '솔', A: '라', B: '시' };
// Sequences that hold at least one analysis event alongside manual ones, so the
// automatic wording applies regardless of order or whether that event is voiced.
const MIXED_REFERENCE_SEQUENCES: readonly (readonly [string, ReferencePitchFixture])[] = [
  ['manual then analysis', [{ timeSec: 1, midi: 60, origin: 'manual' }, { timeSec: 2, midi: 64, origin: 'analysis', confidence: 0.8 }]],
  ['analysis then manual', [{ timeSec: 1, midi: 64, origin: 'analysis', confidence: 0.8 }, { timeSec: 2, midi: 60, origin: 'manual' }]],
  ['a voiced manual note and an analysis gap', [{ timeSec: 1, midi: 60, origin: 'manual' }, { timeSec: 2, midi: null, origin: 'analysis' }]]
];
const REMOVED_MANUAL_ENTRY_ACTIONS = [
  'add-reference-pitch',
  'delete-reference-pitch',
  'clear-reference-pitches',
  'reference-octave-up',
  'reference-octave-down',
  'open-reference-guide',
  'close-reference-guide'
] as const;

function noteToMidi(note: string): number {
  const match = /^([A-G]#?)(-?\d+)$/.exec(note);
  const pitchClass = match ? NOTE_NAMES.indexOf(match[1] as (typeof NOTE_NAMES)[number]) : -1;
  if (!match || pitchClass < 0) {
    throw new Error(`Cannot convert axis note "${note}" to MIDI`);
  }
  return (Number(match[2]) + 1) * 12 + pitchClass;
}

function createLaneTemplate(referencePitches?: ReferencePitchFixture): PracticeTemplate {
  return createTemplate({
    source: { ...createTemplate().source, durationSec: LANE_SOURCE_DURATION_SEC, waveformPeaks: [0.2, 0.9, 0.3] },
    segment: { startSec: 0, endSec: 8, sourceDurationSec: LANE_SOURCE_DURATION_SEC },
    ...(referencePitches === undefined ? {} : { referencePitches })
  });
}

// Opens a saved template in the editor with its retained local source loaded,
// so the preview audio, analysis action, and reference lane are all rendered.
async function openEditorWithLoadedSource(
  root: HTMLElement,
  template: PracticeTemplate,
  options: Parameters<typeof renderApp>[1] = {}
) {
  vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:editor-source'), revokeObjectURL: vi.fn() });
  const source = new File(['local source'], template.source.name, { type: template.source.mimeType });
  const app = renderApp(root, {
    onEditTemplate: async () => template,
    onLoadTemplateSource: async () => source,
    ...options
  });
  app.setTemplates([template]);
  root.querySelector<HTMLButtonElement>(`[data-action="edit-template"][data-template-id="${template.id}"]`)?.click();
  await vi.waitFor(() => expect(root.querySelector('[data-source-preview]')).not.toBeNull());
  return app;
}

function readLaneAxis(root: HTMLElement): LaneAxisLabel[] {
  const lines = Array.from(root.querySelectorAll<SVGLineElement>('[data-source-reference-axis] line'));
  const texts = Array.from(root.querySelectorAll<SVGTextElement>('[data-source-reference-axis] text'));
  expect(lines).toHaveLength(texts.length);
  return texts.map((text, index) => {
    const spans = Array.from(text.querySelectorAll('tspan')).map((span) => span.textContent?.trim() ?? '');
    const note = spans[spans.length - 1] ?? '';
    return { solfege: spans[0] ?? '', note, midi: noteToMidi(note), y: Number(lines[index]?.getAttribute('y1')) };
  }).sort((left, right) => left.midi - right.midi);
}

// Maps a MIDI note to the lane y coordinate implied by the rendered axis: the
// lowest axis line is the lane floor and the lane spans 12 semitones above it.
function laneYFromAxis(axis: readonly LaneAxisLabel[], midi: number): number {
  const lowest = axis[0];
  const octaveAbove = axis.find((label) => lowest !== undefined && label.midi === lowest.midi + 12);
  if (!lowest || !octaveAbove) {
    throw new Error('The reference lane axis must span exactly one octave above its lowest line');
  }
  return lowest.y - ((lowest.y - octaveAbove.y) * (midi - lowest.midi)) / 12;
}

function laneXAt(root: HTMLElement, timeSec: number, sourceDurationSec: number = LANE_SOURCE_DURATION_SEC): number {
  const line = root.querySelector<SVGLineElement>('[data-source-reference-axis] line');
  const left = Number(line?.getAttribute('x1'));
  const right = Number(line?.getAttribute('x2'));
  return left + (timeSec / sourceDurationSec) * (right - left);
}

// Parses the lane curve into absolute sub-paths. Only absolute M/L/H/V commands
// are understood; anything else fails loudly instead of being misread.
function readLaneSubpaths(root: HTMLElement): LanePoint[][] {
  const subpaths: LanePoint[][] = [];
  for (const path of root.querySelectorAll<SVGPathElement>('[data-source-reference-curve] path')) {
    const tokens = (path.getAttribute('d') ?? '').match(/[A-Za-z]|-?\d+(?:\.\d+)?/g) ?? [];
    let command = '';
    let current: LanePoint[] = [];
    let last: LanePoint = { x: 0, y: 0 };
    for (let index = 0; index < tokens.length;) {
      const token = tokens[index] ?? '';
      if (/^[A-Za-z]$/.test(token)) {
        if (!['M', 'L', 'H', 'V'].includes(token)) {
          throw new Error(`Unsupported reference lane path command "${token}"`);
        }
        command = token;
        index += 1;
        continue;
      }
      if (command === 'M' || command === 'L') {
        last = { x: Number(tokens[index]), y: Number(tokens[index + 1]) };
        if (command === 'M') {
          current = [];
          subpaths.push(current);
          command = 'L';
        }
        current.push(last);
        index += 2;
        continue;
      }
      last = command === 'H' ? { x: Number(token), y: last.y } : { x: last.x, y: Number(token) };
      current.push(last);
      index += 1;
    }
  }
  return subpaths.filter((subpath) => subpath.length > 0).map(simplifyAxisAlignedRuns);
}

// Drops repeated points and merges consecutive horizontal (or vertical) moves so
// equivalent encodings of the same stepped line compare equal.
function simplifyAxisAlignedRuns(points: readonly LanePoint[]): LanePoint[] {
  const tolerance = 0.05;
  const simplified: LanePoint[] = [];
  for (const point of points) {
    const previous = simplified[simplified.length - 1];
    if (previous && Math.abs(previous.x - point.x) <= tolerance && Math.abs(previous.y - point.y) <= tolerance) {
      continue;
    }
    const beforePrevious = simplified[simplified.length - 2];
    if (previous && beforePrevious) {
      const bothHorizontal = Math.abs(beforePrevious.y - previous.y) <= tolerance && Math.abs(previous.y - point.y) <= tolerance;
      const bothVertical = Math.abs(beforePrevious.x - previous.x) <= tolerance && Math.abs(previous.x - point.x) <= tolerance;
      if (bothHorizontal || bothVertical) {
        simplified[simplified.length - 1] = point;
        continue;
      }
    }
    simplified.push(point);
  }
  return simplified;
}

// The key, tempo, repeat and rest controls as the editor DOM currently shows them.
function readEditorSettings(root: HTMLElement) {
  const value = (selector: string) => root.querySelector<HTMLInputElement | HTMLSelectElement>(selector)?.value;
  return {
    semitone: value('[name="semitone"]'),
    keyText: root.querySelector('[data-editor-key]')?.textContent,
    tempoRate: value('[name="tempo-rate"]'),
    tempoText: root.querySelector('[data-editor-tempo]')?.textContent,
    loops: value('[name="loops"]'),
    rest: value('[name="rest"]')
  };
}

function expectNear(actual: number | undefined, expected: number): void {
  expect(actual).toBeDefined();
  expect(Math.abs((actual ?? Number.NaN) - expected)).toBeLessThanOrEqual(0.2);
}

// Returns the lane y of the note that starts at timeSec: the last point drawn at
// that x, i.e. after any vertical move from the previous held note.
function laneNoteYAt(root: HTMLElement, timeSec: number): number | undefined {
  const x = laneXAt(root, timeSec);
  return readLaneSubpaths(root).flat().filter((point) => Math.abs(point.x - x) <= 0.2).map((point) => point.y).pop();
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
    // The template loader throws this guidance as catalog copy of the current locale.
    const app = renderApp(root, { onOpenTemplate: async () => Promise.reject(new CatalogCopyError(uiFeedbackMessage('ko', 'template-source-missing'))) });
    app.setTemplates([createTemplate()]);

    root.querySelector<HTMLButtonElement>('[data-template-id="template-1"]')?.click();

    await vi.waitFor(() => expect(root.textContent).toContain('저장된 원곡 파일을 찾을 수 없습니다. 새 파일로 템플릿을 다시 만드세요.'));
  });

  it('explains in English how to recover when a saved template no longer has its local source file', async () => {
    const app = renderApp(root, {
      locale: 'en',
      languagePreference: 'en',
      onOpenTemplate: async () => Promise.reject(new CatalogCopyError(uiFeedbackMessage('en', 'template-source-missing')))
    } as Parameters<typeof renderApp>[1]);
    app.setTemplates([createTemplate()]);

    root.querySelector<HTMLButtonElement>('[data-template-id="template-1"]')?.click();

    await vi.waitFor(() => expect(root.querySelector('.home-message')?.textContent).toBe('The saved song file could not be found. Create the template again with a new file.'));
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

    expect(root.querySelector('[data-target-note]')?.textContent).toBe('1옥 도 · C3');
    expect(root.querySelector('[data-target-lane]')).not.toBeNull();
    // A warm-up draws its target, never a song reference line or the estimated-reference badge.
    expect(root.querySelector('[data-reference-curve]')).toBeNull();
    expect(root.querySelector('[data-reference-estimate-badge]')).toBeNull();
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

  it('keeps analysis gaps after explicit local reference analysis', async () => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:auto-reference'), revokeObjectURL: vi.fn() });
    const onInspectSource = vi.fn(async () => ({ durationSec: 12, waveformPeaks: [0.1, 0.8, 0.3, 0.6] }));
    const onAnalyzeReferencePitches = vi.fn(async () => [
      { timeSec: 0, midi: 60, origin: 'analysis' as const, confidence: 0.91 },
      { timeSec: 0.15, midi: null, origin: 'analysis' as const },
      { timeSec: 3, midi: 62, origin: 'analysis' as const, confidence: 0.88 }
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
    await vi.waitFor(() => expect(root.querySelector('[data-source-reference-curve] path')).not.toBeNull());
    expect(root.querySelector('#source-reference-title')?.textContent).toBe('자동 분석 기준선');
    expect(root.querySelector('[data-source-reference-chart]')?.getAttribute('aria-label')).toBe('자동 분석 기준선과 옥타브');
    // The C4 hold stops at the 0.15 s gap and the D4 after it starts a new
    // sub-path; nothing is drawn across the gap.
    const [beforeGap, afterGap, ...extra] = readLaneSubpaths(root);
    expect(extra).toEqual([]);
    expectNear(beforeGap?.[0]?.x, laneXAt(root, 0, 12));
    expectNear(beforeGap?.at(-1)?.x, laneXAt(root, 0.15, 12));
    expectNear(afterGap?.[0]?.x, laneXAt(root, 3, 12));
    for (const point of [...(beforeGap ?? []), ...(afterGap ?? [])]) {
      expect(point.x > laneXAt(root, 0.15, 12) + 0.2 && point.x < laneXAt(root, 3, 12) - 0.2).toBe(false);
    }
  });

  it('keeps the entered name, range and the same source preview when analysis finishes in a new template', async () => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:analysis-keeps-range'), revokeObjectURL: vi.fn() });
    const analysed = [10, 12, 14, 16, 18].map((timeSec) => ({ timeSec, midi: 60, origin: 'analysis' as const }));
    const onInspectSource = vi.fn(async () => ({ durationSec: 180, waveformPeaks: [0.1, 0.8, 0.3, 0.6] }));
    const onAnalyzeReferencePitches = vi.fn(async () => analysed);
    const onStartPractice = vi.fn(async (_input: unknown) => undefined);
    renderApp(root, { onInspectSource, onAnalyzeReferencePitches, onStartPractice } as Parameters<typeof renderApp>[1]);
    root.querySelector<HTMLButtonElement>('[data-action="new-template"]')?.click();
    const fileInput = root.querySelector<HTMLInputElement>('input[type="file"]');
    Object.defineProperty(fileInput, 'files', { value: [new File(['local audio'], 'song.mp3', { type: 'audio/mpeg' })] });
    fileInput?.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() => expect(root.querySelector('[data-action="analyze-reference-pitches"]')).not.toBeNull());

    const typeInto = (selector: string, value: string) => {
      const field = root.querySelector<HTMLInputElement>(selector);
      if (!field) throw new Error(`${selector} is unavailable`);
      field.value = value;
      field.dispatchEvent(new Event('input', { bubbles: true }));
    };
    typeInto('[name="template-name"]', '후렴 구간');
    typeInto('[name="segment-start"]', '00:10.0');
    typeInto('[name="segment-end"]', '00:20.0');
    for (let press = 0; press < 2; press += 1) {
      root.querySelector<HTMLButtonElement>('[data-action="editor-shift-down"]')?.click();
    }
    for (let press = 0; press < 5; press += 1) {
      root.querySelector<HTMLButtonElement>('[data-action="editor-tempo-down"]')?.click();
    }
    for (const [name, value] of [['loops', '5'], ['rest', '1.5']] as const) {
      const select = root.querySelector<HTMLSelectElement>(`[name="${name}"]`);
      if (!select) throw new Error(`${name} is unavailable`);
      select.value = value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }
    const settingsBeforeAnalysis = readEditorSettings(root);
    expect(settingsBeforeAnalysis).toMatchObject({ semitone: '-2', tempoRate: '0.75', tempoText: '75%', loops: '5', rest: '1.5' });
    const preview = root.querySelector<HTMLAudioElement>('[data-source-preview]');
    const pause = preview ? vi.spyOn(preview, 'pause') : null;

    root.querySelector<HTMLButtonElement>('[data-action="analyze-reference-pitches"]')?.click();
    await vi.waitFor(() => expect(onAnalyzeReferencePitches).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(root.querySelector('[data-source-reference-curve] path')).not.toBeNull());
    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="start-practice"]')?.disabled).toBe(false));

    expect(root.querySelector('[data-source-preview]')).toBe(preview);
    expect(pause).not.toHaveBeenCalled();
    expect(root.querySelector<HTMLInputElement>('[name="template-name"]')?.value).toBe('후렴 구간');
    expect(root.querySelector<HTMLInputElement>('[name="segment-start"]')?.value).toBe('00:10.0');
    expect(root.querySelector<HTMLInputElement>('[name="segment-end"]')?.value).toBe('00:20.0');
    expect(readEditorSettings(root)).toStrictEqual(settingsBeforeAnalysis);
    expect(root.querySelector<HTMLButtonElement>('[data-action="analyze-reference-pitches"]')?.textContent).toBe('분석 다시 하기');
    expect(root.querySelector('[data-reference-analysis-status]')?.textContent).toBe('저장하고 연습 시작을 누르면 이 템플릿에 저장됩니다.');
    expectNear(readLaneSubpaths(root).flat().at(-1)?.x, laneXAt(root, 20, 180));

    root.querySelector<HTMLButtonElement>('[data-action="start-practice"]')?.click();
    await vi.waitFor(() => expect(onStartPractice).toHaveBeenCalledOnce());
    expect(onStartPractice.mock.calls[0]?.[0]).toMatchObject({
      name: '후렴 구간',
      semitoneShift: -2,
      tempoRate: 0.75,
      loopCount: 5,
      restSeconds: 1.5,
      segmentStartSec: 10,
      segmentEndSec: 20,
      referencePitches: analysed
    });
  });

  it('saves the newly entered range with the analysed notes when an existing template is re-analysed', async () => {
    const template = createTemplate({ source: { ...createTemplate().source, waveformPeaks: [0.2, 0.9, 0.3] }, tempoRate: 0.75 });
    const analysed = [{ timeSec: 11, midi: 62, origin: 'analysis' as const }, { timeSec: 15, midi: 64, origin: 'analysis' as const }];
    const onAnalyzeReferencePitches = vi.fn(async () => analysed);
    const onSaveTemplateEdit = vi.fn(async (_templateId: string, _input: PracticeTemplateUpdateInput) => template);
    await openEditorWithLoadedSource(root, template, { onAnalyzeReferencePitches, onSaveTemplateEdit });
    expect(root.querySelector<HTMLInputElement>('[name="segment-start"]')?.value).toBe('01:35.0');
    const settingsBeforeAnalysis = readEditorSettings(root);
    expect(settingsBeforeAnalysis).toMatchObject({ semitone: '-2', tempoRate: '0.75', tempoText: '75%', loops: '5', rest: '1.5' });

    for (const [name, value] of [['segment-start', '00:10.0'], ['segment-end', '00:20.0']] as const) {
      const field = root.querySelector<HTMLInputElement>(`[name="${name}"]`);
      if (!field) throw new Error(`${name} is unavailable`);
      field.value = value;
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }
    root.querySelector<HTMLButtonElement>('[data-action="analyze-reference-pitches"]')?.click();
    await vi.waitFor(() => expect(onAnalyzeReferencePitches).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(root.querySelector('[data-source-reference-curve] path')).not.toBeNull());
    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="save-template-edit"]')?.disabled).toBe(false));

    expect(root.querySelector<HTMLInputElement>('[name="segment-start"]')?.value).toBe('00:10.0');
    expect(root.querySelector<HTMLInputElement>('[name="segment-end"]')?.value).toBe('00:20.0');
    expect(readEditorSettings(root)).toStrictEqual(settingsBeforeAnalysis);
    root.querySelector<HTMLButtonElement>('[data-action="save-template-edit"]')?.click();
    await vi.waitFor(() => expect(onSaveTemplateEdit).toHaveBeenCalledOnce());
    expect(onSaveTemplateEdit.mock.calls[0]?.[1]).toMatchObject({
      semitoneShift: -2,
      tempoRate: 0.75,
      loopCount: 5,
      restSeconds: 1.5,
      segmentStartSec: 10,
      segmentEndSec: 20,
      referencePitches: analysed
    });
  });

  it.each([
    ['an invalid-range error', 'invalid-range'],
    ['a rejected earlier analysis', 'rejected-analysis']
  ] as const)('clears %s from the form message when a later analysis succeeds', async (_label, earlierFailure) => {
    const template = createLaneTemplate();
    const onAnalyzeReferencePitches = vi.fn(async () => [{ timeSec: 1, midi: 60, origin: 'analysis' as const }]);
    if (earlierFailure === 'rejected-analysis') {
      onAnalyzeReferencePitches.mockRejectedValueOnce(new Error('decode failed'));
    }
    await openEditorWithLoadedSource(root, template, { onAnalyzeReferencePitches });
    const analyze = () => root.querySelector<HTMLButtonElement>('[data-action="analyze-reference-pitches"]')?.click();
    const end = root.querySelector<HTMLInputElement>('[name="segment-end"]');
    if (!end) throw new Error('segment end input is unavailable');

    if (earlierFailure === 'invalid-range') {
      end.value = '';
      end.dispatchEvent(new Event('input', { bubbles: true }));
      analyze();
      expect(root.querySelector('.form-message')?.textContent).toBe('0.5초 이상인 시작과 끝 시간을 먼저 정하세요.');
      end.value = '00:08.0';
      end.dispatchEvent(new Event('input', { bubbles: true }));
    } else {
      analyze();
      await vi.waitFor(() => expect(root.querySelector('.form-message')?.textContent).not.toBe(''));
      await vi.waitFor(() => expect(root.querySelector('[data-analysis-busy="true"]')).toBeNull());
    }
    analyze();
    await vi.waitFor(() => expect(root.querySelector('[data-source-reference-curve] path')).not.toBeNull());
    await vi.waitFor(() => expect(root.querySelector('[data-analysis-busy="true"]')).toBeNull());

    expect(root.querySelector('.form-message')?.textContent).toBe('');
    expect(root.querySelector('[data-reference-analysis-status]')?.textContent).toBe('저장하고 연습 시작을 누르면 이 템플릿에 저장됩니다.');
  });

  it('labels the editor reference lane as manual for a legacy manually entered template', async () => {
    // Manual entry is removed, but a template saved by an older build can still
    // hold origin-less (manual) reference notes. The editor lane must label them
    // honestly ("manual"), matching the practice screen — not claim they are an
    // automatic analysis result.
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:legacy-manual'), revokeObjectURL: vi.fn() });
    const saved = createTemplate({
      source: { ...createTemplate().source, waveformPeaks: [0.2, 0.9, 0.3] },
      referencePitches: [{ timeSec: 0, midi: 64 }, { timeSec: 2, midi: 67 }]
    });
    const source = new File(['local source'], saved.source.name, { type: saved.source.mimeType });
    const onLoadTemplateSource = vi.fn(async () => source);
    const app = renderApp(root, {
      onEditTemplate: async () => saved,
      onLoadTemplateSource
    } as Parameters<typeof renderApp>[1] & { onLoadTemplateSource: typeof onLoadTemplateSource });
    app.setTemplates([saved]);

    root.querySelector<HTMLButtonElement>('[data-action="edit-template"][data-template-id="template-1"]')?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-source-reference-lane]')).not.toBeNull());

    const heading = root.querySelector('[data-source-reference-lane] #source-reference-title')?.textContent ?? '';
    expect(heading).toContain('직접 입력한 기준음');
    expect(heading).not.toContain('자동 분석 기준선');
  });

  it('offers no manual reference-note entry control in an editor with a newly selected source', async () => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:no-manual-entry'), revokeObjectURL: vi.fn() });
    const onInspectSource = vi.fn(async () => ({ durationSec: 12, waveformPeaks: [0.1, 0.8, 0.3, 0.6] }));
    renderApp(root, { onInspectSource });
    root.querySelector<HTMLButtonElement>('[data-action="new-template"]')?.click();
    const input = root.querySelector<HTMLInputElement>('input[type="file"]');
    Object.defineProperty(input, 'files', { value: [new File(['local audio'], 'song.mp3', { type: 'audio/mpeg' })] });
    input?.dispatchEvent(new Event('change', { bubbles: true }));

    await vi.waitFor(() => expect(root.querySelector('[data-source-preview]')).not.toBeNull());
    for (const action of REMOVED_MANUAL_ENTRY_ACTIONS) {
      expect(root.querySelector(`[data-action="${action}"]`), action).toBeNull();
    }
    expect(root.querySelector('[data-reference-pitch-editor]')).toBeNull();
    expect(root.querySelector('[data-reference-midi]')).toBeNull();
  });

  it('offers no manual reference-note entry control when a legacy manual template is edited', async () => {
    await openEditorWithLoadedSource(root, createLaneTemplate([{ timeSec: 1, midi: 60, origin: 'manual' }, { timeSec: 2, midi: 64 }]));

    expect(root.querySelector('[data-source-reference-lane]')).not.toBeNull();
    for (const action of REMOVED_MANUAL_ENTRY_ACTIONS) {
      expect(root.querySelector(`[data-action="${action}"]`), action).toBeNull();
    }
    expect(root.querySelector('[data-reference-pitch-editor]')).toBeNull();
    expect(root.querySelector('[data-reference-midi]')).toBeNull();
  });

  it.each([
    ['add-reference-pitch', { referenceMidi: '64' }],
    ['delete-reference-pitch', { referenceTime: '1' }],
    ['clear-reference-pitches', {}]
  ] as const)('ignores an injected %s action and saves the legacy reference notes unchanged', async (action, dataset) => {
    const original: ReferencePitchFixture = [{ timeSec: 1, midi: 60, origin: 'manual' }, { timeSec: 2, midi: 64 }];
    const template = createLaneTemplate(original);
    const onSaveTemplateEdit = vi.fn(async (_templateId: string, _input: PracticeTemplateUpdateInput) => template);
    await openEditorWithLoadedSource(root, template, { onSaveTemplateEdit });

    const injected = document.createElement('button');
    injected.type = 'button';
    injected.dataset.action = action;
    Object.assign(injected.dataset, dataset);
    root.querySelector('.form-stack')?.append(injected);
    injected.click();
    root.querySelector<HTMLButtonElement>('[data-action="save-template-edit"]')?.click();

    await vi.waitFor(() => expect(onSaveTemplateEdit).toHaveBeenCalledOnce());
    expect(onSaveTemplateEdit.mock.calls[0]?.[1]?.referencePitches).toStrictEqual(original);
  });

  it.each([
    ['explicit manual', [{ timeSec: 1, midi: 62, origin: 'manual' }, { timeSec: 2, midi: 65, origin: 'manual' }]],
    ['origin-less legacy', [{ timeSec: 1, midi: 62 }, { timeSec: 2, midi: 65 }]]
  ] as const)('loads and draws %s reference notes in the editor lane under the manual title', async (_label, events) => {
    await openEditorWithLoadedSource(root, createLaneTemplate([...events]));

    expect(root.querySelector('#source-reference-title')?.textContent).toBe('직접 입력한 기준음');
    expect(root.querySelector('[data-source-reference-chart]')?.getAttribute('aria-label')).toBe('직접 입력한 원곡 기준음과 옥타브');
    const axis = readLaneAxis(root);
    expectNear(laneNoteYAt(root, 1), laneYFromAxis(axis, 62));
    expectNear(laneNoteYAt(root, 2), laneYFromAxis(axis, 65));
  });

  it.each([
    ['explicit manual', [{ timeSec: 1, midi: 62, origin: 'manual' }, { timeSec: 2, midi: 65, origin: 'manual' }]],
    ['origin-less legacy', [{ timeSec: 1, midi: 62 }, { timeSec: 2, midi: 65 }]]
  ] as const)('draws %s reference notes in Practice without the estimated-reference badge', async (_label, events) => {
    const saved = createLaneTemplate([...events]);
    const app = renderApp(root, { onOpenTemplate: async () => saved });
    app.setTemplates([saved]);

    root.querySelector<HTMLButtonElement>('[data-template-id="template-1"]')?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-reference-curve]')).not.toBeNull());
    app.setLivePitch({ timestampMs: 0, sourceTimeSec: 1.5, note: 'D4', cents: 0, confidence: 0.92, voiced: true });
    app.setLivePitch({ timestampMs: 1000, sourceTimeSec: 2.5, note: 'D4', cents: 0, confidence: 0.92, voiced: true });

    // The legacy notes are transposed by the template key (-2) and drawn on the
    // chart's own semitone grid: D4 -> C4 first, then F4 -> D#4.
    const tickY = (midi: number) => Number(root.querySelector(`[data-pitch-semitone-tick="${midi}"]`)?.getAttribute('y1'));
    const referenceYs = (root.querySelector('[data-reference-curve] path')?.getAttribute('d') ?? '')
      .match(/[MV]\s*-?\d+(?:\.\d+)?(?:\s+-?\d+(?:\.\d+)?)?/g)
      ?.map((command) => Number(command.trim().split(/\s+/).at(-1))) ?? [];
    expect(saved.semitoneShift).toBe(-2);
    expect(referenceYs).toHaveLength(2);
    expectNear(referenceYs[0], tickY(60));
    expectNear(referenceYs[1], tickY(63));
    // Redesign §5-1 R1-1: only an automatic-analysis reference carries the "추정 기준" badge.
    expect(root.querySelector('[data-reference-estimate-badge]')).toBeNull();
  });

  it('re-running analysis replaces only analysis notes and keeps a legacy manual note at a shared time', async () => {
    const template = createLaneTemplate([
      { timeSec: 1, midi: 62, origin: 'manual' },
      { timeSec: 2, midi: 64, origin: 'analysis', confidence: 0.8 },
      { timeSec: 5, midi: 67 }
    ]);
    const onAnalyzeReferencePitches = vi.fn(async () => [
      { timeSec: 1, midi: 70, origin: 'analysis' as const },
      { timeSec: 3, midi: 72, origin: 'analysis' as const },
      { timeSec: 5, midi: null, origin: 'analysis' as const }
    ]);
    const onSaveTemplateEdit = vi.fn(async (_templateId: string, _input: PracticeTemplateUpdateInput) => template);
    await openEditorWithLoadedSource(root, template, { onAnalyzeReferencePitches, onSaveTemplateEdit });

    root.querySelector<HTMLButtonElement>('[data-action="analyze-reference-pitches"]')?.click();
    await vi.waitFor(() => expect(onAnalyzeReferencePitches).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="save-template-edit"]')?.disabled).toBe(false));
    root.querySelector<HTMLButtonElement>('[data-action="save-template-edit"]')?.click();

    await vi.waitFor(() => expect(onSaveTemplateEdit).toHaveBeenCalledOnce());
    expect(onSaveTemplateEdit.mock.calls[0]?.[1]?.referencePitches).toStrictEqual([
      { timeSec: 1, midi: 62, origin: 'manual' },
      { timeSec: 3, midi: 72, origin: 'analysis' },
      { timeSec: 5, midi: 67 }
    ]);
  });

  it.each([
    ['a natural median (C4)', [{ timeSec: 1, midi: 60 }, { timeSec: 2, midi: 55 }, { timeSec: 3, midi: 65 }], 60, 'F3'],
    ['a sharp median (F#4)', [{ timeSec: 1, midi: 66 }, { timeSec: 2, midi: 61 }, { timeSec: 3, midi: 71 }], 66, 'C4']
  ] as const)('draws notes within five semitones of %s at their true lane height', async (_label, notes, median, lowestNote) => {
    await openEditorWithLoadedSource(root, createLaneTemplate(notes.map((note) => ({ ...note, origin: 'analysis' as const }))));

    const axis = readLaneAxis(root);
    expect(axis[0]?.note).toBe(lowestNote);
    for (const [timeSec, midi] of [[1, median], [2, median - 5], [3, median + 5]] as const) {
      expectNear(laneNoteYAt(root, timeSec), laneYFromAxis(axis, midi));
    }
  });

  it('centres a manual-only sequence around G3 on its own median instead of a C4 lane', async () => {
    await openEditorWithLoadedSource(root, createLaneTemplate([
      { timeSec: 1, midi: 55, origin: 'manual' },
      { timeSec: 2, midi: 50 },
      { timeSec: 3, midi: 57, origin: 'manual' },
      { timeSec: 4, midi: 52 }
    ]));

    const axis = readLaneAxis(root);
    expect(axis[0]?.note).toBe('C3');
    for (const [timeSec, midi] of [[1, 55], [2, 50], [3, 57], [4, 52]] as const) {
      expectNear(laneNoteYAt(root, timeSec), laneYFromAxis(axis, midi));
    }
  });

  it('places the lane from the median of manual and analysis notes together, not analysis alone', async () => {
    await openEditorWithLoadedSource(root, createLaneTemplate([
      { timeSec: 1, midi: 60, origin: 'analysis' },
      { timeSec: 2, midi: 67, origin: 'manual' },
      { timeSec: 3, midi: 69 },
      { timeSec: 4, midi: 71, origin: 'manual' }
    ]));

    const axis = readLaneAxis(root);
    expect(axis[0]?.note).toBe('D4');
    for (const [timeSec, midi] of [[2, 67], [3, 69], [4, 71]] as const) {
      expectNear(laneNoteYAt(root, timeSec), laneYFromAxis(axis, midi));
    }
    expectNear(laneNoteYAt(root, 1), laneYFromAxis(axis, 62));
  });

  it('uses the upper median when the voiced note count is even', async () => {
    await openEditorWithLoadedSource(root, createLaneTemplate([
      { timeSec: 1, midi: 60, origin: 'analysis' },
      { timeSec: 2, midi: 64, origin: 'analysis' }
    ]));

    expect(readLaneAxis(root)[0]?.note).toBe('A3');
  });

  it('renders no reference lane for a template without reference notes', async () => {
    await openEditorWithLoadedSource(root, createLaneTemplate());

    expect(root.querySelector('[data-source-reference-lane]')).toBeNull();
    expect(root.querySelector('[data-source-reference-chart]')).toBeNull();
  });

  it('centres an all-gap reference lane on C4 and draws no segments', async () => {
    await openEditorWithLoadedSource(root, createLaneTemplate([
      { timeSec: 1, midi: null, origin: 'analysis' },
      { timeSec: 2, midi: null }
    ]));

    expect(root.querySelector('[data-source-reference-lane]')).not.toBeNull();
    const axis = readLaneAxis(root);
    expect(axis[0]?.note).toBe('F3');
    expect(axis.map((label) => label.note)).toContain('C4');
    expect(readLaneSubpaths(root)).toEqual([]);
  });

  it('draws sparse reference notes as held steps and leaves gaps undrawn', async () => {
    await openEditorWithLoadedSource(root, createLaneTemplate([
      { timeSec: 1, midi: 60, origin: 'analysis' },
      { timeSec: 3, midi: 64, origin: 'analysis' },
      { timeSec: 4, midi: null, origin: 'analysis' },
      { timeSec: 6, midi: 67, origin: 'analysis' }
    ]));

    const axis = readLaneAxis(root);
    const [held, afterGap, ...extra] = readLaneSubpaths(root);
    expect(extra).toEqual([]);
    expect(held).toHaveLength(4);
    const expectedHeld = [
      { x: laneXAt(root, 1), y: laneYFromAxis(axis, 60) },
      { x: laneXAt(root, 3), y: laneYFromAxis(axis, 60) },
      { x: laneXAt(root, 3), y: laneYFromAxis(axis, 64) },
      { x: laneXAt(root, 4), y: laneYFromAxis(axis, 64) }
    ];
    expectedHeld.forEach((point, index) => {
      expectNear(held?.[index]?.x, point.x);
      expectNear(held?.[index]?.y, point.y);
    });
    expectNear(afterGap?.[0]?.x, laneXAt(root, 6));
    for (const point of afterGap ?? []) {
      expectNear(point.y, laneYFromAxis(axis, 67));
    }
    for (const point of [...(held ?? []), ...(afterGap ?? [])]) {
      expect(point.x > laneXAt(root, 4) + 0.2 && point.x < laneXAt(root, 6) - 0.2).toBe(false);
    }
  });

  it('clamps a note above the one-octave lane to the lane top line', async () => {
    await openEditorWithLoadedSource(root, createLaneTemplate([
      { timeSec: 1, midi: 60, origin: 'analysis' },
      { timeSec: 2, midi: 60, origin: 'analysis' },
      { timeSec: 3, midi: 68, origin: 'analysis' }
    ]));

    const axis = readLaneAxis(root);
    expect(axis[0]?.note).toBe('F3');
    expect(axis.at(-1)?.note).toBe('F4');
    expectNear(laneNoteYAt(root, 3), axis.at(-1)?.y ?? Number.NaN);
  });

  it('holds the last voiced reference note until the entered range end, not the source end', async () => {
    await openEditorWithLoadedSource(root, createLaneTemplate([
      { timeSec: 1, midi: 60, origin: 'analysis' },
      { timeSec: 3, midi: 62, origin: 'analysis' }
    ]));

    const axis = readLaneAxis(root);
    const points = readLaneSubpaths(root).flat();
    expectNear(points.at(-1)?.x, laneXAt(root, 8));
    expectNear(points.at(-1)?.y, laneYFromAxis(axis, 62));
    expect(points.every((point) => point.x <= laneXAt(root, 8) + 0.2)).toBe(true);
  });

  it.each([
    ['an emptied range', '', ''],
    ['an invalid range', 'not-a-time', '00:05.0']
  ] as const)('holds the last voiced reference note until the source end for %s', async (_label, startText, endText) => {
    await openEditorWithLoadedSource(root, createLaneTemplate([
      { timeSec: 1, midi: 60, origin: 'analysis' },
      { timeSec: 3, midi: 62, origin: 'analysis' }
    ]));
    const start = root.querySelector<HTMLInputElement>('[name="segment-start"]');
    const end = root.querySelector<HTMLInputElement>('[name="segment-end"]');
    if (!start || !end) {
      throw new Error('segment controls are unavailable');
    }
    start.value = startText;
    start.dispatchEvent(new Event('input', { bubbles: true }));
    end.value = endText;
    end.dispatchEvent(new Event('input', { bubbles: true }));

    expectNear(readLaneSubpaths(root).flat().at(-1)?.x, laneXAt(root, LANE_SOURCE_DURATION_SEC));
  });

  it.each([
    ['the end time text input', 5, (root: HTMLElement) => {
      const end = root.querySelector<HTMLInputElement>('[name="segment-end"]');
      if (!end) throw new Error('segment end input is unavailable');
      end.value = '00:05.0';
      end.dispatchEvent(new Event('input', { bubbles: true }));
    }],
    ['the waveform end slider', 6, (root: HTMLElement) => {
      const slider = root.querySelector<HTMLInputElement>('[data-waveform-boundary="end"]');
      if (!slider) throw new Error('waveform end slider is unavailable');
      slider.value = '6';
      slider.dispatchEvent(new Event('input', { bubbles: true }));
    }],
    ['the set-segment-end button', 7, (root: HTMLElement) => {
      const preview = root.querySelector<HTMLAudioElement>('[data-source-preview]');
      if (!preview) throw new Error('source preview is unavailable');
      Object.defineProperty(preview, 'currentTime', { value: 7, configurable: true });
      root.querySelector<HTMLButtonElement>('[data-action="set-segment-end"]')?.click();
    }]
  ] as const)('redraws the last reference hold when the range end changes through %s', async (_label, endSec, changeRangeEnd) => {
    await openEditorWithLoadedSource(root, createLaneTemplate([
      { timeSec: 1, midi: 60, origin: 'analysis' },
      { timeSec: 3, midi: 62, origin: 'analysis' }
    ]));
    expectNear(readLaneSubpaths(root).flat().at(-1)?.x, laneXAt(root, 8));

    changeRangeEnd(root);

    const axis = readLaneAxis(root);
    const points = readLaneSubpaths(root).flat();
    expectNear(points.at(-1)?.x, laneXAt(root, endSec));
    expectNear(points.at(-1)?.y, laneYFromAxis(axis, 62));
  });

  it('cuts a reference hold that would cross the entered range end', async () => {
    await openEditorWithLoadedSource(root, createLaneTemplate([
      { timeSec: 1, midi: 60, origin: 'analysis' },
      { timeSec: 3, midi: 62, origin: 'analysis' },
      { timeSec: 9, midi: 64, origin: 'analysis' }
    ]));

    const axis = readLaneAxis(root);
    const subpaths = readLaneSubpaths(root);
    const expectedHeld = [
      { x: laneXAt(root, 1), y: laneYFromAxis(axis, 60) },
      { x: laneXAt(root, 3), y: laneYFromAxis(axis, 60) },
      { x: laneXAt(root, 3), y: laneYFromAxis(axis, 62) },
      { x: laneXAt(root, 8), y: laneYFromAxis(axis, 62) }
    ];
    expect(subpaths[0]).toHaveLength(expectedHeld.length);
    expectedHeld.forEach((point, index) => {
      expectNear(subpaths[0]?.[index]?.x, point.x);
      expectNear(subpaths[0]?.[index]?.y, point.y);
    });
    for (const point of subpaths.flat()) {
      expect(point.x > laneXAt(root, 8) + 0.2 && point.x < laneXAt(root, 9) - 0.2).toBe(false);
    }
  });

  it('treats a note that starts exactly at the entered range end as outside the range', async () => {
    await openEditorWithLoadedSource(root, createLaneTemplate([
      { timeSec: 1, midi: 60, origin: 'analysis' },
      { timeSec: 8, midi: 62, origin: 'analysis' },
      { timeSec: 9, midi: 64, origin: 'analysis' }
    ]));

    const axis = readLaneAxis(root);
    const subpaths = readLaneSubpaths(root);
    const expected = [
      { x: laneXAt(root, 1), y: laneYFromAxis(axis, 60) },
      { x: laneXAt(root, 8), y: laneYFromAxis(axis, 60) },
      { x: laneXAt(root, 8), y: laneYFromAxis(axis, 62) },
      { x: laneXAt(root, 9), y: laneYFromAxis(axis, 62) },
      { x: laneXAt(root, 9), y: laneYFromAxis(axis, 64) },
      { x: laneXAt(root, 10), y: laneYFromAxis(axis, 64) }
    ];
    expect(subpaths).toHaveLength(1);
    expect(subpaths[0]).toHaveLength(expected.length);
    expected.forEach((point, index) => {
      expectNear(subpaths[0]?.[index]?.x, point.x);
      expectNear(subpaths[0]?.[index]?.y, point.y);
    });
  });

  it.each([
    ['the start time text input', (root: HTMLElement) => {
      const start = root.querySelector<HTMLInputElement>('[name="segment-start"]');
      if (!start) throw new Error('segment start input is unavailable');
      start.value = '00:04.8';
      start.dispatchEvent(new Event('input', { bubbles: true }));
    }],
    ['the waveform start slider', (root: HTMLElement) => {
      const slider = root.querySelector<HTMLInputElement>('[data-waveform-boundary="start"]');
      if (!slider) throw new Error('waveform start slider is unavailable');
      slider.value = '4.8';
      slider.dispatchEvent(new Event('input', { bubbles: true }));
    }],
    ['the set-segment-start button', (root: HTMLElement) => {
      const preview = root.querySelector<HTMLAudioElement>('[data-source-preview]');
      if (!preview) throw new Error('source preview is unavailable');
      Object.defineProperty(preview, 'currentTime', { value: 4.8, configurable: true });
      root.querySelector<HTMLButtonElement>('[data-action="set-segment-start"]')?.click();
    }]
  ] as const)('redraws the lane to the source end when %s makes the range too short', async (_label, changeRangeStart) => {
    await openEditorWithLoadedSource(root, createLaneTemplate([
      { timeSec: 1, midi: 60, origin: 'analysis' },
      { timeSec: 3, midi: 62, origin: 'analysis' }
    ]));
    const end = root.querySelector<HTMLInputElement>('[name="segment-end"]');
    if (!end) throw new Error('segment end input is unavailable');
    end.value = '00:05.0';
    end.dispatchEvent(new Event('input', { bubbles: true }));
    expectNear(readLaneSubpaths(root).flat().at(-1)?.x, laneXAt(root, 5));

    changeRangeStart(root);

    expect(root.querySelector<HTMLInputElement>('[name="segment-start"]')?.value).toBe('00:04.8');
    expectNear(readLaneSubpaths(root).flat().at(-1)?.x, laneXAt(root, LANE_SOURCE_DURATION_SEC));
  });

  it('holds a note that starts at or after the entered range end until the next note or the source end', async () => {
    const template = createTemplate({
      source: { ...createTemplate().source, waveformPeaks: [0.2, 0.9, 0.3] },
      referencePitches: [
        { timeSec: 15, midi: 60, origin: 'analysis' },
        { timeSec: 95, midi: 62, origin: 'analysis' },
        { timeSec: 100, midi: 64, origin: 'analysis' }
      ]
    });
    await openEditorWithLoadedSource(root, template);
    for (const [name, value] of [['segment-start', '00:10.0'], ['segment-end', '00:20.0']] as const) {
      const field = root.querySelector<HTMLInputElement>(`[name="${name}"]`);
      if (!field) throw new Error(`${name} is unavailable`);
      field.value = value;
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }

    const axis = readLaneAxis(root);
    const xAt = (timeSec: number) => laneXAt(root, timeSec, 180);
    const [insideRange, outsideRange, ...extra] = readLaneSubpaths(root);
    expect(extra).toEqual([]);
    const expected = [
      [{ x: xAt(15), y: laneYFromAxis(axis, 60) }, { x: xAt(20), y: laneYFromAxis(axis, 60) }],
      [
        { x: xAt(95), y: laneYFromAxis(axis, 62) },
        { x: xAt(100), y: laneYFromAxis(axis, 62) },
        { x: xAt(100), y: laneYFromAxis(axis, 64) },
        { x: xAt(180), y: laneYFromAxis(axis, 64) }
      ]
    ];
    [insideRange, outsideRange].forEach((subpath, subpathIndex) => {
      expect(subpath).toHaveLength(expected[subpathIndex]?.length ?? 0);
      expected[subpathIndex]?.forEach((point, index) => {
        expectNear(subpath?.[index]?.x, point.x);
        expectNear(subpath?.[index]?.y, point.y);
      });
    });
  });

  it.each(MIXED_REFERENCE_SEQUENCES)('titles a mixed sequence (%s) with the automatic wording in the editor lane', async (_label, mixed) => {
    await openEditorWithLoadedSource(root, createLaneTemplate([...mixed]));

    expect(root.querySelector('#source-reference-title')?.textContent).toBe('자동 분석 기준선');
    expect(root.querySelector('[data-source-reference-chart]')?.getAttribute('aria-label')).toBe('자동 분석 기준선과 옥타브');
  });

  it.each(MIXED_REFERENCE_SEQUENCES)('shows the estimated-reference badge in Practice for a mixed sequence (%s)', async (_label, mixed) => {
    const saved = createLaneTemplate([...mixed]);
    const app = renderApp(root, { onOpenTemplate: async () => saved });
    app.setTemplates([saved]);

    root.querySelector<HTMLButtonElement>('[data-template-id="template-1"]')?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-reference-curve]')).not.toBeNull());

    expect(root.querySelector('[data-practice-lane] [data-reference-estimate-badge]')?.textContent).toBe('추정 기준');
  });

  it('labels each natural note in the reference lane with solfège and letter-octave names', async () => {
    await openEditorWithLoadedSource(root, createLaneTemplate([{ timeSec: 1, midi: 64, origin: 'analysis' }]));

    const axis = readLaneAxis(root);
    expect(axis).toHaveLength(8);
    expect(axis[7]?.midi).toBe((axis[0]?.midi ?? Number.NaN) + 12);
    for (const label of axis) {
      expect(label.note).toMatch(/^[A-G]\d$/);
      expect(label.solfege).toBe(SOLFEGE_BY_LETTER[label.note.charAt(0)]);
    }
    expect(new Set(axis.map((label) => label.solfege))).toEqual(new Set(Object.values(SOLFEGE_BY_LETTER)));
    expect(root.querySelector('[data-source-reference-lane]')?.textContent).toContain('파형은 소리 크기');
  });

  it('keeps the amplitude waveform labelled as a waveform and never as pitch data', async () => {
    await openEditorWithLoadedSource(root, createLaneTemplate([{ timeSec: 1, midi: 64, origin: 'manual' }]));

    const waveform = root.querySelector<SVGSVGElement>('svg[data-waveform]');
    const lane = root.querySelector('[data-source-reference-lane]');
    expect(waveform?.getAttribute('aria-label')).toBe('원곡 파형과 현재 재생 위치. 탭하면 해당 위치로 이동합니다.');
    expect(waveform?.getAttribute('aria-label')).not.toMatch(/옥타브|기준음|음높이/);
    expect(waveform?.querySelector('text, [data-source-reference-axis], [data-source-reference-curve]')).toBeNull();
    expect(lane?.contains(waveform ?? null)).toBe(false);
    expect(waveform && lane ? waveform.compareDocumentPosition(lane) & Node.DOCUMENT_POSITION_FOLLOWING : 0).not.toBe(0);
  });

  it.each([
    ['no reference sequence', undefined],
    ['an empty reference sequence', []]
  ] as const)('keeps the live-pitch-only Practice chart for %s', async (_label, referencePitches) => {
    const saved = createLaneTemplate(referencePitches === undefined ? undefined : [...referencePitches]);
    const app = renderApp(root, { onOpenTemplate: async () => saved });
    app.setTemplates([saved]);

    root.querySelector<HTMLButtonElement>('[data-template-id="template-1"]')?.click();
    await vi.waitFor(() => expect(root.querySelector('.live-pitch-chart')).not.toBeNull());
    app.setLivePitch({ timestampMs: 0, sourceTimeSec: 1.5, note: 'D4', cents: 0, confidence: 0.92, voiced: true });

    expect(root.querySelector('[data-live-curve]')).not.toBeNull();
    expect(root.querySelector('[data-reference-curve]')).toBeNull();
    expect(root.querySelector('[data-reference-estimate-badge]')).toBeNull();
  });

  it.each([
    ['without reference notes', undefined],
    ['with legacy manual reference notes', [{ timeSec: 1, midi: 60, origin: 'manual' as const }]]
  ] as const)('offers the automatic-analysis action once the source is loaded %s', async (_label, referencePitches) => {
    await openEditorWithLoadedSource(root, createLaneTemplate(referencePitches === undefined ? undefined : [...referencePitches]));

    const analysis = root.querySelector<HTMLButtonElement>('[data-action="analyze-reference-pitches"]');
    expect(analysis).not.toBeNull();
    expect(analysis?.textContent).toBe('자동 기준선 분석');
    expect(analysis?.disabled).toBe(false);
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

    // Failure visibility 1: the raw error text is never shown; the action's catalog copy is.
    await vi.waitFor(() => expect(root.textContent).toContain(uiFeedbackMessage('ko', 'source-analyze-failed')));
    expect(root.textContent).not.toContain('replacement decode failed');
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
    expect(root.textContent).toContain(uiFeedbackMessage('en', 'source-analyze-failed'));
    expect(root.textContent).not.toContain('analysis failed');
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
    expect(root.querySelector('[data-practice-screen] [data-practice-lane]')).not.toBeNull();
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
    expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.disabled).toBe(true);
    expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-recording"]')?.disabled).toBe(true);

    resolveStart?.();
    await vi.waitFor(() => expect(root.querySelector('[data-microphone-gate]')).toBeNull());
    expect(root.querySelector('[data-live-curve]')).not.toBeNull();
    expect(root.querySelector('[data-action="start-pitch-monitor"]')).toBeNull();
    expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.disabled).toBe(false);
    expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-recording"]')?.disabled).toBe(false);
  });

  it('keeps practice blocked after microphone denial and opens it after retry succeeds', async () => {
    const onStartPitchMonitor = vi.fn()
      .mockRejectedValueOnce(new DOMException('Denied', 'NotAllowedError'))
      .mockResolvedValueOnce(undefined);
    const app = renderApp(root, { onStartPitchMonitor });

    app.navigate('practice');

    await vi.waitFor(() => expect(root.querySelector('[data-action="retry-microphone"]')).not.toBeNull());
    expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.disabled).toBe(true);
    expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-recording"]')?.disabled).toBe(true);

    root.querySelector<HTMLButtonElement>('[data-action="retry-microphone"]')?.click();

    await vi.waitFor(() => expect(root.querySelector('[data-microphone-gate]')).toBeNull());
    expect(onStartPitchMonitor).toHaveBeenCalledTimes(2);
    expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.disabled).toBe(false);
  });

  it('keeps a generic microphone startup failure behind the retry gate', async () => {
    const app = renderApp(root, {
      onStartPitchMonitor: async () => Promise.reject(new Error('device unavailable'))
    });

    app.navigate('practice');

    await vi.waitFor(() => expect(root.textContent).toContain('마이크를 시작하지 못했습니다'));
    expect(root.querySelector('[data-action="retry-microphone"]')).not.toBeNull();
    expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.disabled).toBe(true);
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
    expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.disabled).toBe(true);
    expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-recording"]')?.disabled).toBe(true);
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
    expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.disabled).toBe(true);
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
    expect(root.querySelector('.practice-stage')?.textContent).toBe('1/5회');
    expect(root.querySelector<HTMLSelectElement>('[name="practice-loop-count"]')?.value).toBe('5');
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
    expect(root.querySelector('.practice-stage')?.textContent).toBe('1/5회');
    expect(root.querySelector<HTMLSelectElement>('[name="practice-rest"]')?.value).toBe('4');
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

  it('asks for a template name instead of saving an editor change with an empty name', async () => {
    const template = createTemplate();
    const onSaveTemplateEdit = vi.fn(async () => template);
    await openEditorWithLoadedSource(root, template, { locale: 'en', languagePreference: 'en', onSaveTemplateEdit } as Parameters<typeof renderApp>[1]);
    const name = root.querySelector<HTMLInputElement>('[name="template-name"]');
    if (!name) {
      throw new Error('the editor shows no name field');
    }
    name.value = '   ';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    root.querySelector<HTMLButtonElement>('[data-action="save-template-edit"]')?.click();

    expect(onSaveTemplateEdit).not.toHaveBeenCalled();
    expect(root.querySelector('.form-message')?.textContent).toBe('Enter a practice template name.');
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

    // Failure visibility 1: a raw storage error shows the action's catalog copy, never its text.
    await vi.waitFor(() => expect(root.querySelector('.practice-message')?.textContent).toBe('템플릿을 저장할 수 없습니다.'));
    expect(root.textContent).not.toContain('로컬 저장 공간을 확인하세요.');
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

  it('keeps the repeat settings of an opened piano-scale template out of Practice', async () => {
    const saved = createTemplate({ type: 'warmup', loopCount: 3, restSeconds: 2, name: '피아노 스케일 · C3–C4' });
    const onPracticeRepeatSettingsChange = vi.fn(async (settings: { loopCount: number; restSeconds: number }) => ({ ...saved, ...settings }));
    const app = renderApp(root, {
      onOpenTemplate: async () => saved,
      onPracticeRepeatSettingsChange
    } as Parameters<typeof renderApp>[1] & { onPracticeRepeatSettingsChange: typeof onPracticeRepeatSettingsChange });

    app.setTemplates([saved]);
    root.querySelector<HTMLButtonElement>('[data-template-id="template-1"]')?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-practice-title]')?.textContent).toBe('피아노 스케일 · C3–C4'));
    // Redesign §5-1 R1-1: a warm-up's S4a has no key, tempo or repeats; the warm-up editor sets them.
    root.querySelector<HTMLButtonElement>('[data-action="open-practice-settings"]')?.click();
    const sheet = root.querySelector('[data-sheet="practice-settings"]');
    expect(sheet?.closest<HTMLElement>('[data-sheet-layer]')?.hidden).toBe(false);
    expect(sheet?.querySelector('[name="practice-loop-count"]')).toBeNull();
    expect(sheet?.querySelector('[name="practice-rest"]')).toBeNull();
    expect(root.querySelector('[name="practice-loop-count"], [name="practice-rest"]')).toBeNull();
    expect(root.querySelector('.practice-stage')?.textContent).toBe('1/3회');
    expect(onPracticeRepeatSettingsChange).not.toHaveBeenCalled();
  });

  it('localizes in-practice repeat controls without changing their saved numeric values', () => {
    const app = renderApp(root, { locale: 'en', languagePreference: 'en' } as Parameters<typeof renderApp>[1]);

    app.navigate('practice');

    const sheet = root.querySelector<HTMLElement>('[data-sheet="practice-settings"]');
    const key = sheet?.querySelector('[data-sheet-row="key"]');
    expect(key?.querySelector('.sheet-row-title')?.textContent).toBe('Key');
    expect(key?.querySelector('[data-practice-key]')?.textContent).toBe('Original key');
    const repeat = sheet?.querySelector('[data-sheet-row="repeat"]');
    expect(repeat?.querySelector('.sheet-row-title')?.textContent).toBe('Repeat settings');
    const loopCount = root.querySelector<HTMLSelectElement>('[name="practice-loop-count"]');
    const rest = root.querySelector<HTMLSelectElement>('[name="practice-rest"]');
    expect(loopCount?.value).toBe('3');
    expect(rest?.value).toBe('2');
    expect(loopCount?.selectedOptions[0]?.textContent).toMatch(/^3\D/);
    expect(rest?.selectedOptions[0]?.textContent).toMatch(/^2\D/);
    expect(repeat?.textContent).toContain('Changes while playing apply from the next repeat.');
    expect(sheet?.textContent).not.toMatch(/[ㄱ-ㅎㅏ-ㅣ가-힣]/);
  });

  it('localizes core English Practice labels on the initial render', () => {
    const app = renderApp(root, { locale: 'en', languagePreference: 'en' } as Parameters<typeof renderApp>[1]);

    app.navigate('practice');

    // Redesign §5-1 R1-1: the back button and the record button name their action to assistive technology.
    const endPractice = root.querySelector('[data-action="open-library"]')?.getAttribute('aria-label') ?? '';
    const transport = root.querySelector('[data-practice-transport]')?.getAttribute('aria-label') ?? '';
    const startRecording = root.querySelector('[data-action="toggle-recording"]')?.getAttribute('aria-label') ?? '';
    expect(endPractice).toBe('End practice');
    expect(transport).toBe('Practice controls');
    expect(startRecording).toBe('Start recording');
    expect(root.querySelector('[data-action="start-pitch-monitor"]')).toBeNull();
    expect(root.querySelector('[data-practice-screen]')?.textContent).not.toMatch(/[ㄱ-ㅎㅏ-ㅣ가-힣]/);
  });

  it('localizes English Practice key controls and live chart accessibility', () => {
    const app = renderApp(root, { locale: 'en', languagePreference: 'en' } as Parameters<typeof renderApp>[1]);

    app.navigate('practice');

    const keyGroup = root.querySelector<HTMLElement>('.practice-key-stepper');
    const lowerKey = root.querySelector<HTMLElement>('[data-action="shift-down"]');
    const raiseKey = root.querySelector<HTMLElement>('[data-action="shift-up"]');
    const liveChart = root.querySelector<HTMLElement>('.live-pitch-chart');
    expect(keyGroup?.getAttribute('aria-label')).toBe('Current key controls');
    expect(lowerKey?.getAttribute('aria-label')).toBe('Lower key by one semitone');
    expect(raiseKey?.getAttribute('aria-label')).toBe('Raise key by one semitone');
    expect(liveChart?.getAttribute('aria-label')).toBe('Pitch lane: your voice so far and the coming reference notes');
    expect([
      keyGroup?.getAttribute('aria-label'),
      lowerKey?.getAttribute('aria-label'),
      raiseKey?.getAttribute('aria-label'),
      liveChart?.getAttribute('aria-label')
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
    expect(root.querySelector('.practice-stage')?.textContent).toBe('Rep 1/3');
    passAwareApp.setPracticePass(2);
    expect(root.querySelector('.practice-stage')?.textContent).toBe('Rep 2/3');

    const loopCount = root.querySelector<HTMLSelectElement>('[name="practice-loop-count"]');
    if (!loopCount) {
      throw new Error('Practice repeat control is unavailable.');
    }
    loopCount.value = '5';
    loopCount.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() => expect(onPracticeRepeatSettingsChange).toHaveBeenCalledOnce());
    expect(root.querySelector('.practice-stage')?.textContent).toBe('Rep 2/5');

    app.setPitchShiftCapability({ enabled: false, reason: 'render-failed', standardPlaybackEnabled: true });
    expect(root.querySelector('.practice-stage')?.textContent).toBe('Rep 2/5');

    app.navigate('home');
    app.navigate('practice');
    expect(root.querySelector('.practice-stage')?.textContent).toBe('Rep 1/5');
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
    await vi.waitFor(() => expect(root.querySelector('.practice-stage')?.textContent).toBe('Rep 1/3'));

    progressAwareApp.setPracticePass(1, 3);
    app.setRestCountdown({ nextPass: 2, remainingMs: 1_000, totalMs: 2_000 });
    app.setPitchShiftCapability({ enabled: false, reason: 'audio-worklet-unavailable', standardPlaybackEnabled: true });
    expect(root.querySelector('.practice-stage')?.textContent).toBe('Rep 1/3');
    // Redesign §5-1 R1-1: a warm-up offers no repeat change in Practice, so a run's total changes only at a run start.
    expect(root.querySelector('[name="practice-loop-count"]')).toBeNull();
    expect(onPracticeRepeatSettingsChange).not.toHaveBeenCalled();

    progressAwareApp.setPracticePass(2, 3);
    expect(root.querySelector('.practice-stage')?.textContent).toBe('Rep 2/3');

    progressAwareApp.setPracticePass(99, 3);
    expect(root.querySelector('.practice-stage')?.textContent).toBe('Rep 3/3');
    progressAwareApp.setPracticePass(1, 5);
    expect(root.querySelector('.practice-stage')?.textContent).toBe('Rep 1/5');

    // A new entry starts at the first pass of the saved template, not the last run's snapshot.
    app.navigate('home');
    app.navigate('practice');
    expect(root.querySelector('.practice-stage')?.textContent).toBe('Rep 1/3');
  });

  // The song path of the run snapshot: a repeat count changed in S4a mid-run shows from the next run start only,
  // also after a re-render of Practice.
  it('keeps a song run total through a mid-run repeat change and a re-render until the next run start', async () => {
    const saved = createTemplate({ loopCount: 3, restSeconds: 2 });
    const onPracticeRepeatSettingsChange = vi.fn(async (settings: { loopCount: number; restSeconds: number }) => ({ ...saved, ...settings }));
    const app = renderApp(root, {
      locale: 'en',
      languagePreference: 'en',
      onOpenTemplate: async () => saved,
      onPracticeRepeatSettingsChange
    } as Parameters<typeof renderApp>[1]);
    app.setTemplates([saved]);
    root.querySelector<HTMLButtonElement>('[data-template-id="template-1"]')?.click();
    await vi.waitFor(() => expect(root.querySelector('.practice-stage')?.textContent).toBe('Rep 1/3'));
    app.setPracticePass(1, 3);

    const loopCount = root.querySelector<HTMLSelectElement>('[name="practice-loop-count"]');
    if (!loopCount) {
      throw new Error('Practice repeat control is unavailable.');
    }
    loopCount.value = '5';
    loopCount.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() => expect(onPracticeRepeatSettingsChange).toHaveBeenCalledWith({ loopCount: 5, restSeconds: 2 }));
    await vi.waitFor(() => expect(root.querySelector<HTMLSelectElement>('[name="practice-loop-count"]')?.disabled).toBe(false));
    expect(root.querySelector('.practice-stage')?.textContent).toBe('Rep 1/3');

    app.setPitchShiftCapability({ enabled: false, reason: 'render-failed', standardPlaybackEnabled: true });
    expect(root.querySelector('.practice-stage')?.textContent).toBe('Rep 1/3');
    app.setPracticePass(2, 3);
    expect(root.querySelector('.practice-stage')?.textContent).toBe('Rep 2/3');

    app.setPracticePass(1, 5);
    expect(root.querySelector('.practice-stage')?.textContent).toBe('Rep 1/5');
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
    'localizes the estimated-reference badge of an automatic reference, none for a manual one, while preserving user and musical values for %s',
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
      await vi.waitFor(() => expect(root.querySelector('[data-reference-curve]')).not.toBeNull());
      expect(root.querySelector('[data-reference-estimate-badge]')).toBeNull();
      expect(root.querySelector<HTMLInputElement>('[name="practice-title"]')?.value).toBe('Student-owned title — C4');
      app.setLivePitch({ note: 'C4', cents: 7, confidence: 0.9, voiced: true });
      expect(root.querySelector('[data-live-note]')?.textContent).toBe('C4');

      app.navigate('home');
      root.querySelector<HTMLButtonElement>('[data-template-id="automatic-reference"]')?.click();
      await vi.waitFor(() => expect(root.querySelector<HTMLInputElement>('[name="practice-title"]')?.value).toBe('Automatic title — F♯4'));
      const badge = root.querySelector('[data-reference-estimate-badge]')?.textContent ?? '';
      expect(badge).not.toBe('');
      expect(badge).not.toMatch(/[ㄱ-ㅎㅏ-ㅣ가-힣]/);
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

    expect(root.querySelector('[data-live-note]')?.textContent).toBe('No pitch');
    expect(root.querySelector('[data-live-status]')?.textContent).toBe('Listening');
    app.setLivePitch({ note: '—', cents: 0, confidence: 0, voiced: false });
    expect(root.querySelector('[data-live-note]')?.textContent).toBe('No pitch');
    expect(root.querySelector('[data-live-status]')?.textContent).toBe('Listening');
    app.setLivePitch({ note: '—', cents: 0, confidence: 0, voiced: false, inputLevel: 0.2 });
    expect(root.querySelector('[data-live-status]')?.textContent).toBe('Analysing');
    app.setLivePitch({ note: 'C4', cents: 5, confidence: 0.9, voiced: true });
    expect(root.querySelector('[data-live-note]')?.textContent).toBe('C4');
    // Redesign §5-3 R1-2: without a target Practice shows the note and no status.
    expect(root.querySelector('[data-live-status]')?.textContent).toBe('');
    // Frames without a time are stamped with performance.now(), so these come after them; 0.25 s gives a verdict.
    const startMs = performance.now() + 1_000;
    for (const offsetMs of [0, 100, 200, 250]) {
      app.setLivePitch({ timestampMs: startMs + offsetMs, note: 'C4', cents: 5, confidence: 0.9, voiced: true, target: { midi: 60, kind: 'warmup' } });
    }
    expect(root.querySelector('[data-live-status]')?.textContent).toBe('Target C4 · on pitch');

    // Redesign §5-1 R1-1: the record button shows its running state and names its action in aria-label.
    app.setRecordingActive(true);
    expect(root.querySelector('[data-action="toggle-recording"]')?.getAttribute('aria-label')).toBe('Save recording');
    expect(root.querySelector('[data-action="toggle-recording"]')?.textContent).toBe('Recording');
    app.setRecordingActive(false);
    expect(root.querySelector('[data-action="toggle-recording"]')?.getAttribute('aria-label')).toBe('Start recording');
    expect(root.querySelector('[data-action="toggle-recording"]')?.textContent).toBe('Record');
  });

  it('shows the short Spanish empty-state pitch heading labels', () => {
    const app = renderApp(root, { locale: 'es', languagePreference: 'es' } as Parameters<typeof renderApp>[1]);
    app.navigate('practice');

    expect(root.querySelector('[data-live-note]')?.textContent).toBe('Sin tono');
    expect(root.querySelector('[data-live-status]')?.textContent).toBe('Esperando');
    app.setLivePitch({ note: '—', cents: 0, confidence: 0, voiced: false, inputLevel: 0.2 });
    expect(root.querySelector('[data-live-note]')?.textContent).toBe('Sin tono');
    expect(root.querySelector('[data-live-status]')?.textContent).toBe('Analizando');
    app.setLivePitch({ note: '—', cents: 0, confidence: 0, voiced: false });
    expect(root.querySelector('[data-live-status]')?.textContent).toBe('Esperando');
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

  it('keeps the English pass label and repeat controls after repeat settings mutate', async () => {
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
    expect(root.querySelector('.practice-stage')?.textContent).toBe('Rep 1/5');
    expect(root.querySelector<HTMLSelectElement>('[name="practice-loop-count"]')?.selectedOptions[0]?.textContent).toMatch(/^5\D/);
    expect(root.querySelector('[data-sheet="practice-settings"]')?.textContent).not.toMatch(/[ㄱ-ㅎㅏ-ㅣ가-힣]/);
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

    expect(root.querySelector('.practice-message')?.textContent).toBe('키 +1 준비 중 · 다음 반복부터 적용');
  });

  it('shows the remaining rest countdown and hides it when playback resumes', () => {
    const app = renderApp(root);
    app.navigate('practice');

    app.setRestCountdown({ nextPass: 2, remainingMs: 1_800, totalMs: 2_000 });

    // Redesign §5-1: "2/3회 · 다음 시작까지 n" in the lane, whole seconds rounded up.
    expect(root.querySelector<HTMLElement>('[data-practice-lane] [data-rest-countdown]')?.hidden).toBe(false);
    expect(root.querySelector('[data-rest-label]')?.textContent).toBe('2/3회 · 다음 시작까지 2');

    app.setRestCountdown(null);

    expect(root.querySelector<HTMLElement>('[data-rest-countdown]')?.hidden).toBe(true);
  });

  it('keeps the English rest countdown localized while preserving pass and time semantics', () => {
    const app = renderApp(root, { locale: 'en', languagePreference: 'en' } as Parameters<typeof renderApp>[1]);
    app.navigate('practice');

    app.setRestCountdown({ nextPass: 2, remainingMs: 1_800, totalMs: 2_000 });

    const countdown = root.querySelector<HTMLElement>('[data-rest-countdown]');
    expect(countdown?.hidden).toBe(false);
    expect(countdown?.querySelector('[data-rest-label]')?.textContent).toBe('Rep 2/3 · starts in 2');
    expect(countdown?.textContent).not.toMatch(/[ㄱ-ㅎㅏ-ㅣ가-힣]/);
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

    expect(root.querySelector('[data-live-note]')?.textContent).toBe('2옥 라 · A4');
    // Redesign §5-3 R1-2: no nearest-semitone status without a target; the pill stays, empty.
    expect(root.querySelector('[data-live-status]')?.textContent).toBe('');
    expect(root.textContent).not.toContain('거의 맞음');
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
    expect(root.querySelector('[data-pitch-low]')?.textContent).toBe('2옥 도 · C4');
    expect(root.querySelector('[data-pitch-high]')?.textContent).toBe('2옥 미 · E4');
  });

  it('keeps the full practice low and high notes after the live chart has scrolled past them', () => {
    const app = renderApp(root);

    app.navigate('practice');
    app.setLivePitch({ timestampMs: 0, note: 'C4', cents: 0, confidence: 0.92, voiced: true });
    app.setLivePitch({ timestampMs: 11_000, note: 'G4', cents: 0, confidence: 0.92, voiced: true });

    expect(root.querySelector('[data-pitch-low]')?.textContent).toBe('2옥 도 · C4');
    expect(root.querySelector('[data-pitch-high]')?.textContent).toBe('2옥 솔 · G4');
  });

  it('resets a completed run before replay while pause and resume preserve the current pitch state', () => {
    const app = renderApp(root);
    app.navigate('practice');
    app.setPlaybackState('playing');
    [0, 100, 200, 300].forEach((timestampMs) => {
      app.setLivePitch({ timestampMs, note: 'C5', cents: 0, confidence: 0.92, voiced: true });
    });

    expect(root.querySelector('[data-pitch-octave-label="D4"]')).not.toBeNull();
    expect(root.querySelector('[data-pitch-low]')?.textContent).toBe('3옥 도 · C5');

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

    expect(root.querySelector('[data-pitch-low]')?.textContent).toBe('2옥 레 · D4');
    expect(root.querySelector<SVGPathElement>('[data-live-curve] path')?.getAttribute('d')).toBe(replayPath);
  });

  it('renders a transposed stepped reference behind the live curve without the estimate badge', async () => {
    const saved = createTemplate({ semitoneShift: 0, referencePitches: [{ timeSec: 0, midi: 64 }, { timeSec: 2, midi: 67 }] });
    const app = renderApp(root, { onOpenTemplate: async () => saved });
    app.setTemplates([saved]);

    root.querySelector<HTMLButtonElement>('[data-template-id="template-1"]')?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-reference-curve]')).not.toBeNull());

    app.setLivePitch({ timestampMs: 0, sourceTimeSec: 0, note: 'C4', cents: 0, confidence: 0.92, voiced: true });
    const initialPath = root.querySelector<SVGPathElement>('[data-reference-curve] path')?.getAttribute('d');
    const setReferenceSemitoneShift = (app as unknown as { setReferenceSemitoneShift?: (shift: number) => void }).setReferenceSemitoneShift;

    // Redesign §5-1 R1-1: a manual reference is drawn without the estimated-reference badge.
    expect(root.querySelector('[data-reference-estimate-badge]')).toBeNull();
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

    expect(root.querySelector('[data-practice-lane] [data-reference-estimate-badge]')?.textContent).toBe('추정 기준');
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

    expect(highest.selectedOptions[0]?.textContent).toBe('3옥 도 · C5');
    expect(Array.from(highest.options).find((option) => option.value === '71')?.textContent).toBe('2옥 시 · B4');
    expect(Array.from(highest.options).find((option) => option.value === '74')?.textContent).toBe('3옥 레 · D5');
    expect(root.querySelector('[data-pitch-viewport-status]')?.textContent).toBe('그래프 상단 3옥 도 · C5에 고정됩니다.');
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
    expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.disabled).toBe(true);
    expect(root.querySelector('[data-action="start-pitch-monitor"]')).toBeNull();
    expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-recording"]')?.disabled).toBe(true);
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
    // The practice sheets are dialogs too, rendered hidden; the notice is the confirmation dialog.
    expect(root.querySelector('.confirm-dialog[role="dialog"]')?.textContent).toContain('이어폰');
    root.querySelector<HTMLButtonElement>('[data-action="confirm-start-recording"]')?.click();

    await vi.waitFor(() => expect(onToggleRecording).toHaveBeenCalledWith('audio'));
  });

  it('localizes the English recording preflight notice, privacy copy, and actions', () => {
    const app = renderApp(root, { locale: 'en', languagePreference: 'en' } as Parameters<typeof renderApp>[1]);
    app.navigate('practice');

    root.querySelector<HTMLButtonElement>('[data-action="toggle-recording"]')?.click();

    const dialog = root.querySelector<HTMLElement>('.confirm-dialog[role="dialog"]');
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
    // The recovery wiring rejects with the recovery guidance as catalog copy (failRecordingStop).
    const onToggleRecording = vi.fn(async () => {
      throw new CatalogCopyError(recordingRecoveryMessage('ko'));
    });
    const app = renderApp(root, { onToggleRecording });
    app.navigate('practice');

    root.querySelector<HTMLButtonElement>('[data-action="toggle-recording"]')?.click();
    root.querySelector<HTMLButtonElement>('[data-action="confirm-start-recording"]')?.click();

    await vi.waitFor(() => expect(root.querySelector('.practice-message')?.textContent).toContain('중단된 녹음으로 보관했습니다.'));
  });

  it('keeps the English recording finalization recovery message instead of a generic permission error', async () => {
    const onToggleRecording = vi.fn(async () => {
      throw new CatalogCopyError(recordingRecoveryMessage('en'));
    });
    const app = renderApp(root, { locale: 'en', languagePreference: 'en', onToggleRecording } as Parameters<typeof renderApp>[1]);
    app.navigate('practice');

    root.querySelector<HTMLButtonElement>('[data-action="toggle-recording"]')?.click();
    root.querySelector<HTMLButtonElement>('[data-action="confirm-start-recording"]')?.click();

    await vi.waitFor(() => expect(root.querySelector('.practice-message')?.textContent).toContain('kept as an interrupted recording'));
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
      throw new CatalogCopyError(recordingRecoveryMessage('ko'));
    });
    const app = renderApp(root, { onLeavePractice });
    app.navigate('practice');

    root.querySelector<HTMLButtonElement>('[data-action="open-library"]')?.click();

    await vi.waitFor(() => expect(root.querySelector('.practice-message')?.textContent).toContain('중단된 녹음으로 보관했습니다.'));
  });

  it('preserves the English recording recovery message when leaving Practice cannot finalize a retained recording', async () => {
    const onLeavePractice = vi.fn(async () => {
      throw new CatalogCopyError(recordingRecoveryMessage('en'));
    });
    const app = renderApp(root, { locale: 'en', languagePreference: 'en', onLeavePractice } as Parameters<typeof renderApp>[1]);
    app.navigate('practice');

    root.querySelector<HTMLButtonElement>('[data-action="open-library"]')?.click();

    await vi.waitFor(() => expect(root.querySelector('.practice-message')?.textContent).toContain('kept as an interrupted recording'));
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
    expect(root.querySelector('[data-result-media-status]')?.textContent).toBe('This result can be played on this device.');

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
    expect(root.querySelector('[data-result-pitch-low]')?.textContent).toBe('2옥 도 · C4');
    expect(root.querySelector('[data-result-pitch-high]')?.textContent).toBe('2옥 미 · E4');
  });

  // Redesign §5-2: the result screen names notes in the notation set in Settings, like Practice.
  it.each([
    ['korean', '2옥 도', '2옥 미', '2옥 도'],
    ['scientific', 'C4', 'E4', 'C4']
  ] as const)('names the recorded range and pitch axis in the %s notation', (noteNotation, low, high, axisC4) => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:pitch-review'), revokeObjectURL: vi.fn() });
    const app = renderApp(root, { noteNotation });
    app.showRecording({
      id: 'recording-pitch-review', templateId: 'template-1', mimeType: 'audio/webm;codecs=opus', hasVideo: false,
      width: null, height: null, frameRate: null, audioBitrate: 128_000, durationMs: 2_000, createdAt: 1,
      isFinal: true, blob: new Blob(['local'], { type: 'audio/webm;codecs=opus' }),
      pitchSamples: [
        { timestampMs: 0, frequencyHz: 261.63, note: 'C4', cents: 0, confidence: 0.9, voiced: true },
        { timestampMs: 200, frequencyHz: 329.63, note: 'E4', cents: 0, confidence: 0.9, voiced: true }
      ]
    });

    expect(root.querySelector('[data-result-pitch-low]')?.textContent).toBe(low);
    expect(root.querySelector('[data-result-pitch-high]')?.textContent).toBe(high);
    expect(root.querySelector('[data-result-pitch-axis] [data-pitch-octave-label="C4"]')?.textContent).toBe(axisC4);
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

describe('the result view of a recording opened from Settings (truthfulness 6)', () => {
  let root: HTMLDivElement;
  let createdUrls = 0;
  const createObjectURL = vi.fn((_blob: Blob) => {
    createdUrls += 1;
    return `blob:result-${createdUrls}`;
  });
  const revokeObjectURL = vi.fn((_url: string) => undefined);

  function savedRecording(id: string, overrides: Partial<LocalRecording> = {}): LocalRecording {
    return {
      id, templateId: 'template-1', mimeType: 'audio/webm;codecs=opus', hasVideo: false,
      width: null, height: null, frameRate: null, audioBitrate: 128_000, durationMs: 1_000, createdAt: 1,
      isFinal: true, blob: new Blob([`take ${id}`], { type: 'audio/webm;codecs=opus' }), pitchSamples: [],
      ...overrides
    };
  }

  function summary(id: string): RecordingSummary {
    return { id, templateId: 'template-1', templateName: 'Chorus', hasVideo: false, durationMs: 1_000, sizeBytes: 10, createdAt: 1 };
  }

  function currentView(): string | undefined {
    return root.querySelector<HTMLElement>('[data-view]')?.dataset.view;
  }

  function backButton(): HTMLButtonElement | null {
    return root.querySelector<HTMLButtonElement>('.notebook-header .button');
  }

  function clickSelector(selector: string): void {
    const element = root.querySelector<HTMLElement>(selector);
    if (!element) {
      throw new Error(`nothing matches ${selector}`);
    }
    element.click();
  }

  async function openFromSettings(recordingId: string, options: Parameters<typeof renderApp>[1] = {}) {
    const onListRecordings = vi.fn(async () => [summary('take-1'), summary('take-2')]);
    const app = renderApp(root, {
      locale: 'en',
      languagePreference: 'en',
      onListRecordings,
      onOpenSavedRecording: async (id) => savedRecording(id),
      ...options
    });
    clickSelector('[data-action="open-settings"]');
    await vi.waitFor(() => expect(root.querySelector(`[data-action="open-saved-recording"][data-recording-id="${recordingId}"]`)).not.toBeNull());
    clickSelector(`[data-action="open-saved-recording"][data-recording-id="${recordingId}"]`);
    await vi.waitFor(() => expect(currentView()).toBe('result-audio'));
    return { app, onListRecordings };
  }

  async function settle(rounds = 5): Promise<void> {
    for (let round = 0; round < rounds; round += 1) {
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
    }
  }

  beforeEach(() => {
    root = document.createElement('div');
    document.body.append(root);
    createdUrls = 0;
    createObjectURL.mockClear();
    revokeObjectURL.mockClear();
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
  });

  afterEach(() => {
    root.remove();
    vi.unstubAllGlobals();
  });

  it('labels Back as Settings and returns to Settings with a freshly loaded list', async () => {
    const { onListRecordings } = await openFromSettings('take-1');

    expect(backButton()?.dataset.action).toBe('open-settings');
    expect(backButton()?.textContent).toBe('Settings');
    expect(root.querySelector('[data-action="open-library"]')).toBeNull();
    backButton()?.click();

    expect(currentView()).toBe('settings');
    expect(onListRecordings).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => expect(root.querySelector('[data-saved-recording-id="take-2"]')).not.toBeNull());
  });

  it('labels Back in Korean with the existing Settings copy', async () => {
    await openFromSettings('take-1', { locale: 'ko', languagePreference: 'ko' });

    expect(backButton()?.textContent).toBe('설정');
  });

  it('returns to Settings without the dialogs that were open there before the recording was opened', async () => {
    await openFromSettings('take-1');
    backButton()?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-action="request-delete-saved-recording"][data-recording-id="take-2"]')).not.toBeNull());
    clickSelector('[data-action="request-delete-all-data"]');
    clickSelector('[data-action="request-delete-saved-recording"][data-recording-id="take-2"]');
    clickSelector('[data-action="open-saved-recording"][data-recording-id="take-1"]');
    await vi.waitFor(() => expect(currentView()).toBe('result-audio'));

    backButton()?.click();

    expect(currentView()).toBe('settings');
    expect(root.querySelector('.confirm-dialog')).toBeNull();
  });

  it('returns Home from the next just-recorded result after a Settings round trip', async () => {
    const { app } = await openFromSettings('take-1');
    backButton()?.click();
    clickSelector('[data-action="open-library"]');
    expect(currentView()).toBe('home');

    app.showRecording(savedRecording('just-recorded'));

    expect(backButton()?.dataset.action).toBe('open-library');
    expect(backButton()?.textContent).toBe('Practice notes');
    backButton()?.click();
    expect(currentView()).toBe('home');
  });

  it('keeps a just-recorded result returning Home with the Practice notes label, also after deleting it', async () => {
    const onDeleteRecording = vi.fn(async () => undefined);
    const app = renderApp(root, { locale: 'en', languagePreference: 'en', onDeleteRecording });
    app.showRecording(savedRecording('just-recorded'));

    expect(backButton()?.dataset.action).toBe('open-library');
    clickSelector('[data-action="request-delete-recording"]');
    clickSelector('[data-action="confirm-delete-recording"]');

    await vi.waitFor(() => expect(currentView()).toBe('home'));
    expect(revokeObjectURL).toHaveBeenCalledOnce();
  });

  it('deletes the opened recording and returns to Settings, not Home, without its row', async () => {
    const onListRecordings = vi.fn(async () => [summary('take-1'), summary('take-2')]);
    const onDeleteRecording = vi.fn(async () => {
      onListRecordings.mockResolvedValue([summary('take-2')]);
    });
    await openFromSettings('take-1', { onListRecordings, onDeleteRecording });

    clickSelector('[data-action="request-delete-recording"]');
    clickSelector('[data-action="confirm-delete-recording"]');

    await vi.waitFor(() => expect(currentView()).toBe('settings'));
    await settle();
    expect(onDeleteRecording).toHaveBeenCalledWith('take-1');
    expect(root.querySelector('[data-saved-recording-id="take-1"]')).toBeNull();
    expect(root.querySelector('[data-saved-recording-id="take-2"]')).not.toBeNull();
  });

  it('lists no deleted row when its deletion finishes after the student went Back to Settings', async () => {
    const deletion = createDeferredValue<void>();
    await openFromSettings('take-1', { onDeleteRecording: () => deletion.promise });
    clickSelector('[data-action="request-delete-recording"]');
    clickSelector('[data-action="confirm-delete-recording"]');
    backButton()?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-saved-recording-id="take-1"]')).not.toBeNull());
    expect(root.querySelector<HTMLButtonElement>('[data-action="open-saved-recording"][data-recording-id="take-1"]')?.disabled).toBe(true);

    deletion.resolve();
    await settle();

    expect(currentView()).toBe('settings');
    expect(root.querySelector('[data-saved-recording-id="take-1"]')).toBeNull();
    expect(root.querySelector('[data-saved-recording-id="take-2"]')).not.toBeNull();
  });

  it('enables Open again when the deletion started on the result fails after Back to Settings', async () => {
    const deletion = createDeferredValue<void>();
    await openFromSettings('take-1', { onDeleteRecording: () => deletion.promise });
    clickSelector('[data-action="request-delete-recording"]');
    clickSelector('[data-action="confirm-delete-recording"]');
    backButton()?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-saved-recording-id="take-1"]')).not.toBeNull());

    deletion.reject(new Error('IndexedDB internal detail'));
    await settle();

    expect(currentView()).toBe('settings');
    expect(root.querySelector<HTMLButtonElement>('[data-action="open-saved-recording"][data-recording-id="take-1"]')?.disabled).toBe(false);
    expect(root.querySelector('.settings-message')?.textContent).toBe('');
  });

  // Each way of leaving renders its own app and returns the URL of the result it left.
  const LEAVES: readonly (readonly [string, () => Promise<string>])[] = [
    ['Back to Settings is tapped', async () => {
      await openFromSettings('take-1');
      backButton()?.click();
      return 'blob:result-1';
    }],
    ['the recording is deleted and Back is tapped while the deletion runs', async () => {
      const deletion = createDeferredValue<void>();
      await openFromSettings('take-1', { onDeleteRecording: () => deletion.promise });
      clickSelector('[data-action="request-delete-recording"]');
      clickSelector('[data-action="confirm-delete-recording"]');
      backButton()?.click();
      deletion.resolve();
      await settle();
      return 'blob:result-1';
    }],
    ['a just-recorded result is left for Home', async () => {
      renderApp(root, { locale: 'en', languagePreference: 'en' }).showRecording(savedRecording('just-recorded'));
      backButton()?.click();
      return 'blob:result-1';
    }]
  ];

  it.each(LEAVES)('releases the object URL exactly once and drops the recording when %s', async (_name, leave) => {
    const released = await leave();

    expect(revokeObjectURL).toHaveBeenCalledOnce();
    expect(revokeObjectURL).toHaveBeenCalledWith(released);
    expect(root.innerHTML).not.toContain(released);
  });

  it('shows no released recording when the result view is entered again without a recording', async () => {
    const app = renderApp(root, { locale: 'en', languagePreference: 'en' });
    app.showRecording(savedRecording('just-recorded'));
    backButton()?.click();

    app.navigate('result-audio');

    expect(root.innerHTML).not.toContain('blob:result-1');
    expect(root.querySelector('[data-local-media]')?.getAttribute('src')).toBe('');
    expect(revokeObjectURL).toHaveBeenCalledOnce();
  });

  it('keeps the object URL while the result is shown, also through a re-render', async () => {
    const { app } = await openFromSettings('take-1');

    app.setLanguagePreference('es');

    expect(revokeObjectURL).not.toHaveBeenCalled();
    expect(root.querySelector('[data-local-media]')?.getAttribute('src')).toBe('blob:result-1');
  });

  it('releases the previous result once when the runtime shows another recording', async () => {
    const app = renderApp(root, { locale: 'en', languagePreference: 'en' });
    app.showRecording(savedRecording('first'));
    app.showRecording(savedRecording('second'));
    clickSelector('[data-action="open-library"]');

    expect(revokeObjectURL.mock.calls).toEqual([['blob:result-1'], ['blob:result-2']]);
  });
});

interface DeferredValue<T> {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
}

function createDeferredValue<T>(): DeferredValue<T> {
  const handlers: { resolve: (value: T) => void; reject: (error: unknown) => void } = {
    resolve: () => undefined,
    reject: () => undefined
  };
  const promise = new Promise<T>((resolve, reject) => {
    handlers.resolve = resolve;
    handlers.reject = reject;
  });
  return { promise, resolve: (value) => handlers.resolve(value), reject: (error) => handlers.reject(error) };
}

// Redesign 2026-11 §5-5 "R1-3 구현 기준": the range sheet (S4b) lists the saved sections as chips, shows the
// current range in a card that renames, notes and deletes a matching section, saves an unsaved range under a
// default name, and Home has the resume row; key and tempo changes are saved to the song.
describe('saved sections, the resume row and the key and tempo saves (redesign §5-5 R1-3)', () => {
  type SavedSectionFixture = NonNullable<PracticeTemplate['sections']>[number];
  type SaveResult = PracticeTemplate | { template: PracticeTemplate; listRefresh: 'list-refresh-failed' } | 'superseded';
  const CHORUS: SavedSectionFixture = { id: 's-1', name: '후렴', startSec: 95, endSec: 112, memo: '숨 먼저' };
  const VERSE: SavedSectionFixture = { id: 's-2', name: '1절', startSec: 10, endSec: 40, memo: '' };
  const WHOLE: SavedSectionFixture = { id: 's-3', name: '전체', startSec: 0, endSec: 180, memo: '' };

  let root: HTMLDivElement;
  let apps: ReturnType<typeof renderApp>[] = [];

  beforeEach(() => {
    root = document.createElement('div');
    document.body.append(root);
  });

  afterEach(() => {
    apps.forEach((app) => app.destroy());
    apps = [];
    root.remove();
    vi.useRealTimers();
  });

  function createSectionSaves() {
    const saves: Array<{ sections: SavedSectionFixture[] } & DeferredValue<SaveResult>> = [];
    const onPracticeSectionsChange = vi.fn((templateId: string, sections: SavedSectionFixture[]) => {
      const deferred = createDeferredValue<SaveResult>();
      saves.push({ sections, ...deferred });
      void templateId;
      return deferred.promise;
    });
    return { saves, onPracticeSectionsChange };
  }

  function mount(options: Parameters<typeof renderProductionApp>[1] = {}) {
    const app = renderApp(root, options);
    apps.push(app);
    return app;
  }

  async function openSong(template: PracticeTemplate = createTemplate({ sections: [CHORUS, VERSE] }), options: Parameters<typeof renderProductionApp>[1] = {}) {
    const sectionSaves = createSectionSaves();
    const onPracticeRangeChange = vi.fn(async (templateId: string, segment: PracticeTemplate['segment']) => createTemplate({ id: templateId, segment }));
    const onTogglePlayback = vi.fn(async () => 'playing' as const);
    const app = mount({
      onOpenTemplate: async () => template,
      onPracticeSectionsChange: sectionSaves.onPracticeSectionsChange,
      onPracticeRangeChange,
      onTogglePlayback,
      ...options
    });
    app.setTemplates([template]);
    root.querySelector<HTMLButtonElement>(`[data-action="open-template"][data-template-id="${template.id}"]`)?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-view="practice"]')).not.toBeNull());
    root.querySelector<HTMLButtonElement>('[data-action="open-range-sheet"]')?.click();
    return { app, ...sectionSaves, onPracticeRangeChange, onTogglePlayback };
  }

  const sheetOpen = () => root.querySelector<HTMLElement>('[data-sheet-layer="range"]')?.hidden === false;
  const chips = () => Array.from(root.querySelectorAll<HTMLButtonElement>('[data-section-chips] [data-action="select-section"]'));
  const chip = (id: string) => {
    const found = chips().find((button) => button.dataset.sectionId === id);
    if (!found) {
      throw new Error(`no chip for ${id}`);
    }
    return found;
  };
  const card = () => {
    const element = root.querySelector<HTMLElement>('[data-section-card]');
    if (!element) {
      throw new Error('no current section card');
    }
    return element;
  };
  const field = (name: 'section-name' | 'section-memo' | 'section-new-name') => {
    const input = root.querySelector<HTMLInputElement>(`[name="${name}"]`);
    if (!input) {
      throw new Error(`no ${name} field`);
    }
    return input;
  };
  const saveRow = () => {
    const row = root.querySelector<HTMLElement>('[data-section-save]');
    if (!row) {
      throw new Error('no save row');
    }
    return row;
  };
  const button = (action: string) => {
    const found = root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`);
    if (!found) {
      throw new Error(`no ${action} button`);
    }
    return found;
  };
  const failureLine = () => root.querySelector<HTMLElement>('[data-practice-failure]');
  const type = (input: HTMLInputElement, value: string) => {
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const commit = (input: HTMLInputElement) => input.dispatchEvent(new Event('change', { bubbles: true }));
  const enter = (input: HTMLInputElement, isComposing = false) => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, isComposing }));

  describe('chips and the current section card', () => {
    it('lists the saved sections as chips with their times, the current one selected, above the card, the fine-tune and the save row', async () => {
      await openSong();

      expect(chips().map((element) => element.textContent)).toEqual(['후렴1:35.0–1:52.0', '1절0:10.0–0:40.0']);
      expect(chips().map((element) => element.getAttribute('aria-pressed'))).toEqual(['true', 'false']);
      const order = ['[data-section-chips]', '[data-section-card]', '[data-practice-range]', '[data-section-tap-hint]', '[data-section-save]']
        .map((selector) => root.querySelector(`[data-sheet="range"] ${selector}`));
      expect(order.every(Boolean)).toBe(true);
      for (let index = 1; index < order.length; index += 1) {
        expect(order[index - 1]?.compareDocumentPosition(order[index] as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      }
      expect(root.querySelector('[data-section-tap-hint]')?.textContent).toBe('재생 중에 A·B를 눌러도 바로 지정돼요');
    });

    it('shows the matching section in the card with its times, length, name, memo and delete, and hides the save row', async () => {
      await openSong();

      expect(field('section-name').value).toBe('후렴');
      expect(field('section-memo').value).toBe('숨 먼저');
      expect(card().querySelector('[data-section-times]')?.textContent).toBe('1:35.0–1:52.0 · 17.0초');
      expect(button('delete-section').textContent).toBe('지우기');
      expect(saveRow().hidden).toBe(true);
    });

    it('shows an unsaved range with its times only, and the save row with the next default name', async () => {
      await openSong(createTemplate({ sections: [VERSE, { ...VERSE, id: 's-4', name: '구간 1', startSec: 50 }, { ...VERSE, id: 's-5', name: '구간 3', startSec: 60, endSec: 70 }] }));

      expect(card().textContent).toContain('저장 안 된 구간');
      expect(card().querySelector('[data-section-times]')?.textContent).toBe('1:35.0–1:52.0 · 17.0초');
      expect(card().querySelector('input')).toBeNull();
      expect(saveRow().hidden).toBe(false);
      expect(field('section-new-name').placeholder).toBe('구간 2');
    });

    it('makes the first of two equal sections the one the card shows', async () => {
      await openSong(createTemplate({ sections: [VERSE, { ...CHORUS, id: 's-6', name: '앞 후렴' }, CHORUS] }));

      expect(field('section-name').value).toBe('앞 후렴');
      expect(chips().map((element) => element.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'false']);
    });

    it('makes a chosen chip the current range through the range rules, keeping the sheet open and playback going', async () => {
      const { app, onPracticeRangeChange, onTogglePlayback } = await openSong();
      app.setPlaybackState('playing');

      chip('s-2').click();

      expect(onPracticeRangeChange).toHaveBeenCalledWith('template-1', { startSec: 10, endSec: 40, sourceDurationSec: 180 });
      expect(chip('s-2').getAttribute('aria-pressed')).toBe('true');
      expect(field('section-name').value).toBe('1절');
      expect(root.querySelector('[data-practice-range-start]')?.textContent).toBe('00:10.0');
      expect(root.querySelector('[data-action="tap-range-start"]')?.textContent).toBe('A 0:10.0');
      expect(root.querySelector('.practice-message')?.textContent).toBe(uiFeedbackMessage('ko', 'queued-range'));
      expect(sheetOpen()).toBe(true);
      expect(onTogglePlayback).not.toHaveBeenCalled();
      expect(root.querySelector('[data-action="toggle-playback"]')?.getAttribute('data-playback-state')).toBe('playing');
    });

    it('stores a chip of the whole song as no range', async () => {
      const { onPracticeRangeChange } = await openSong(createTemplate({ sections: [CHORUS, WHOLE] }));

      chip('s-3').click();

      expect(onPracticeRangeChange).toHaveBeenCalledWith('template-1', null);
      expect(chip('s-3').getAttribute('aria-pressed')).toBe('true');
    });

    it('saves nothing for the chip of the current range', async () => {
      const { onPracticeRangeChange } = await openSong();

      chip('s-1').click();

      expect(onPracticeRangeChange).not.toHaveBeenCalled();
    });
  });

  describe('the save row', () => {
    it('saves the current range under the next default name with an empty memo, and the card then shows it', async () => {
      const { onPracticeSectionsChange, onTogglePlayback } = await openSong(createTemplate({ sections: [{ ...VERSE, name: '구간 1' }] }));

      button('save-section').click();

      expect(onPracticeSectionsChange).toHaveBeenCalledOnce();
      const [templateId, saved] = onPracticeSectionsChange.mock.calls[0] ?? [];
      expect(templateId).toBe('template-1');
      expect(saved?.map(({ name, startSec, endSec, memo }) => ({ name, startSec, endSec, memo }))).toEqual([
        { name: '구간 1', startSec: 10, endSec: 40, memo: '' },
        { name: '구간 2', startSec: 95, endSec: 112, memo: '' }
      ]);
      expect(saved?.[1]?.id).toMatch(/\S/);
      expect(saved?.[1]?.id).not.toBe(saved?.[0]?.id);
      expect(field('section-name').value).toBe('구간 2');
      expect(saveRow().hidden).toBe(true);
      expect(sheetOpen()).toBe(true);
      expect(onTogglePlayback).not.toHaveBeenCalled();
    });

    it('saves a typed name trimmed, and the whole song as 0 to the song length', async () => {
      const { onPracticeSectionsChange } = await openSong(createTemplate({ segment: null, sections: [] }));

      type(field('section-new-name'), '  고음  ');
      button('save-section').click();

      expect(onPracticeSectionsChange.mock.calls[0]?.[1]).toEqual([expect.objectContaining({ name: '고음', startSec: 0, endSec: 180 })]);
    });

    it('counts a typed name in code points and cuts it at 30 only when it is saved', async () => {
      const { onPracticeSectionsChange } = await openSong(createTemplate({ sections: [] }));
      const microphones = '🎤'.repeat(20);

      expect(field('section-new-name').hasAttribute('maxlength')).toBe(false);
      type(field('section-new-name'), microphones);
      button('save-section').click();

      expect(onPracticeSectionsChange.mock.calls[0]?.[1]?.[0]?.name).toBe(microphones);
    });

    it('cuts a typed name longer than 30 code points to 30 when it is saved', async () => {
      const { onPracticeSectionsChange } = await openSong(createTemplate({ sections: [] }));

      type(field('section-new-name'), `${'가'.repeat(29)}🎤🎤`);
      button('save-section').click();

      expect(onPracticeSectionsChange.mock.calls[0]?.[1]?.[0]?.name).toBe(`${'가'.repeat(29)}🎤`);
    });

    it('names a section saved without a name by the smallest default number not used yet', async () => {
      const { onPracticeSectionsChange } = await openSong(createTemplate({ sections: [{ ...VERSE, name: '구간 2' }] }));
      expect(field('section-new-name').placeholder).toBe('구간 1');

      button('save-section').click();

      expect(onPracticeSectionsChange.mock.calls[0]?.[1]?.map((saved) => saved.name)).toEqual(['구간 2', '구간 1']);
    });

    it('refuses to save the current range again when it already is a saved section', async () => {
      const { onPracticeSectionsChange } = await openSong();
      expect(saveRow().hidden).toBe(true);

      button('save-section').click();

      expect(onPracticeSectionsChange).not.toHaveBeenCalled();
    });

    it('turns save off and says why when 20 sections are saved', async () => {
      const twenty = Array.from({ length: 20 }, (_, index) => ({ ...VERSE, id: `full-${index}`, name: `n${index}`, startSec: index, endSec: index + 1 }));
      const { onPracticeSectionsChange } = await openSong(createTemplate({ sections: twenty }));

      expect(button('save-section').disabled).toBe(true);
      expect(root.querySelector('[data-section-limit]')?.textContent).toBe('구간은 20개까지 저장할 수 있어요');
      button('save-section').click();
      expect(onPracticeSectionsChange).not.toHaveBeenCalled();
    });

    it('keeps the typed name through a redraw of the screen', async () => {
      const { app, onPracticeSectionsChange } = await openSong(createTemplate({ sections: [] }));
      type(field('section-new-name'), '브릿지');

      app.setShowReference(false);

      expect(field('section-new-name').value).toBe('브릿지');
      expect(onPracticeSectionsChange).not.toHaveBeenCalled();
    });
  });

  describe('renaming, the memo and deleting', () => {
    it('saves a new name when the input ends with Enter, not during a Korean composition, and keeps the sheet open', async () => {
      const { onPracticeSectionsChange, onTogglePlayback } = await openSong();
      type(field('section-name'), '후렴 고음');

      enter(field('section-name'), true);
      expect(onPracticeSectionsChange).not.toHaveBeenCalled();
      enter(field('section-name'));

      expect(onPracticeSectionsChange).toHaveBeenCalledOnce();
      expect(onPracticeSectionsChange.mock.calls[0]?.[1]).toEqual([{ ...CHORUS, name: '후렴 고음' }, VERSE]);
      expect(chips()[0]?.textContent).toContain('후렴 고음');
      expect(sheetOpen()).toBe(true);
      expect(onTogglePlayback).not.toHaveBeenCalled();
    });

    it('saves a name or memo when its field loses focus, and never for a redraw while typing', async () => {
      const { app, onPracticeSectionsChange } = await openSong();
      type(field('section-memo'), '−2키로');

      app.setNoteNotation('korean');
      expect(onPracticeSectionsChange).not.toHaveBeenCalled();
      expect(field('section-memo').value).toBe('−2키로');
      commit(field('section-memo'));

      expect(onPracticeSectionsChange.mock.calls[0]?.[1]).toEqual([{ ...CHORUS, memo: '−2키로' }, VERSE]);
    });

    it('saves the typed name and memo when the sheet closes', async () => {
      const { onPracticeSectionsChange } = await openSong();
      type(field('section-name'), '후렴 2');

      button('close-sheet').click();

      expect(onPracticeSectionsChange).toHaveBeenCalledWith('template-1', [{ ...CHORUS, name: '후렴 2' }, VERSE]);
    });

    // After an Enter save the field keeps its focus-time value as a browser's change baseline, so a value typed back
    // to it reports no change when the focus leaves; the focus moving away is the end of the input.
    it('saves a name typed back after an Enter save when a press moves the focus away, and the press still selects', async () => {
      const { onPracticeSectionsChange, onPracticeRangeChange } = await openSong();
      field('section-name').focus();
      type(field('section-name'), '후렴 고음');
      enter(field('section-name'));
      type(field('section-name'), '후렴');

      chip('s-2').focus();
      chip('s-2').click();

      expect(onPracticeSectionsChange.mock.calls.map((call) => call[1][0])).toEqual([{ ...CHORUS, name: '후렴 고음' }, CHORUS]);
      expect(onPracticeRangeChange).toHaveBeenLastCalledWith('template-1', expect.objectContaining({ startSec: 10, endSec: 40 }));
      expect(root.ownerDocument.activeElement).toBe(chip('s-2'));
    });

    it('saves a memo cleared after an Enter save when a press moves the focus away', async () => {
      const { onPracticeSectionsChange } = await openSong();
      field('section-memo').focus();
      type(field('section-memo'), '숨 나중');
      enter(field('section-memo'));
      type(field('section-memo'), '');

      chip('s-2').focus();
      chip('s-2').click();
      button('close-sheet').click();

      expect(onPracticeSectionsChange.mock.calls.map((call) => call[1][0])).toEqual([{ ...CHORUS, memo: '숨 나중' }, { ...CHORUS, memo: '' }]);
    });

    it('saves nothing for the focus loss a redraw causes when it removes the field typed in, and keeps the typed memo', async () => {
      const { app, onPracticeSectionsChange } = await openSong();
      field('section-memo').focus();
      type(field('section-memo'), '숨 나중');
      const typing = field('section-memo');
      const replaceChildren = root.replaceChildren.bind(root);
      // A browser may report the removed field losing its focus.
      vi.spyOn(root, 'replaceChildren').mockImplementation((...nodes: Array<Node | string>) => {
        typing.dispatchEvent(new FocusEvent('blur'));
        replaceChildren(...nodes);
      });

      app.setNoteNotation('korean');

      expect(onPracticeSectionsChange).not.toHaveBeenCalled();
      expect(field('section-memo').value).toBe('숨 나중');
    });

    it('restores the name instead of saving an empty one', async () => {
      const { onPracticeSectionsChange } = await openSong();
      type(field('section-name'), '   ');

      commit(field('section-name'));

      expect(onPracticeSectionsChange).not.toHaveBeenCalled();
      expect(field('section-name').value).toBe('후렴');
    });

    it('cuts a name to 30 code points and a memo to 60 when they are saved', async () => {
      const { onPracticeSectionsChange } = await openSong();
      expect(field('section-name').hasAttribute('maxlength')).toBe(false);
      expect(field('section-memo').hasAttribute('maxlength')).toBe(false);

      type(field('section-name'), `${'가'.repeat(29)}🎤🎤`);
      commit(field('section-name'));

      expect(onPracticeSectionsChange.mock.calls[0]?.[1]?.[0]?.name).toBe(`${'가'.repeat(29)}🎤`);
    });

    it('takes no Enter with key code 229, which WebKit sends while a composition is open, as the end of the input', async () => {
      const { onPracticeSectionsChange } = await openSong();
      type(field('section-name'), '후렴 고음');
      const composing = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
      Object.defineProperty(composing, 'keyCode', { value: 229 });

      field('section-name').dispatchEvent(composing);

      expect(onPracticeSectionsChange).not.toHaveBeenCalled();
      expect(field('section-name').value).toBe('후렴 고음');
    });

    it('saves nothing for the change a browser reports when a redraw removes the field typed in, and keeps the typed name', async () => {
      const { app, onPracticeSectionsChange } = await openSong();
      type(field('section-name'), '후렴 2');
      const typing = field('section-name');
      const replaceChildren = root.replaceChildren.bind(root);
      // Chromium fires change on an edited field that a redraw removes.
      vi.spyOn(root, 'replaceChildren').mockImplementation((...nodes: Array<Node | string>) => {
        typing.dispatchEvent(new Event('change', { bubbles: true }));
        replaceChildren(...nodes);
      });

      app.setNoteNotation('korean');

      expect(onPracticeSectionsChange).not.toHaveBeenCalled();
      expect(field('section-name').value).toBe('후렴 2');
    });

    it('cuts a memo longer than 60 code points to 60 when it is saved', async () => {
      const { onPracticeSectionsChange } = await openSong();

      type(field('section-memo'), `${'나'.repeat(59)}🎤🎤`);
      commit(field('section-memo'));

      expect(onPracticeSectionsChange.mock.calls[0]?.[1]?.[0]?.memo).toBe(`${'나'.repeat(59)}🎤`);
    });

    it('asks once before deleting, deletes on the second press and leaves the current range as it is', async () => {
      const { onPracticeSectionsChange, onPracticeRangeChange, onTogglePlayback } = await openSong();

      button('delete-section').click();
      expect(button('delete-section').textContent).toBe('지울까요?');
      expect(onPracticeSectionsChange).not.toHaveBeenCalled();
      button('delete-section').click();

      expect(onPracticeSectionsChange).toHaveBeenCalledWith('template-1', [VERSE]);
      expect(onPracticeRangeChange).not.toHaveBeenCalled();
      expect(root.querySelector('[data-practice-range-start]')?.textContent).toBe('01:35.0');
      expect(card().textContent).toContain('저장 안 된 구간');
      expect(saveRow().hidden).toBe(false);
      expect(sheetOpen()).toBe(true);
      expect(onTogglePlayback).not.toHaveBeenCalled();
    });

    it('takes a chip press back from the delete question without deleting, and still selects the chip', async () => {
      const { onPracticeSectionsChange, onPracticeRangeChange } = await openSong();
      button('delete-section').click();

      chip('s-2').click();

      expect(onPracticeSectionsChange).not.toHaveBeenCalled();
      expect(onPracticeRangeChange).toHaveBeenCalledWith('template-1', { startSec: 10, endSec: 40, sourceDurationSec: 180 });
      expect(button('delete-section').textContent).toBe('지우기');
      button('delete-section').click();
      expect(onPracticeSectionsChange).not.toHaveBeenCalled();
    });

    it('takes a press elsewhere in the sheet back from the delete question', async () => {
      const { onPracticeSectionsChange } = await openSong();
      button('delete-section').click();

      root.querySelector<HTMLElement>('[data-section-tap-hint]')?.click();

      expect(button('delete-section').textContent).toBe('지우기');
      button('delete-section').click();
      expect(onPracticeSectionsChange).not.toHaveBeenCalled();
    });

    it('takes the delete question back after 3 s', async () => {
      const { onPracticeSectionsChange } = await openSong();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      button('delete-section').click();

      vi.advanceTimersByTime(2_999);
      expect(button('delete-section').textContent).toBe('지울까요?');
      vi.advanceTimersByTime(1);

      expect(button('delete-section').textContent).toBe('지우기');
      button('delete-section').click();
      expect(onPracticeSectionsChange).not.toHaveBeenCalled();
    });

    // A browser commits a field when a press or Tab moves the focus away, before that press clicks or the focus lands;
    // a panel that replaced its controls then would drop the press and the focus.
    const panelControls = () => [...chips(), field('section-name'), field('section-memo'), button('delete-section')];

    it('keeps the chips, the fields and the delete button in the page when a name or memo is saved', async () => {
      await openSong();
      const before = panelControls();

      type(field('section-memo'), '숨 나중');
      commit(field('section-memo'));
      type(field('section-name'), '  후렴 2 ');
      commit(field('section-name'));

      expect(chips()[0]?.textContent).toBe('후렴 21:35.0–1:52.0');
      expect(field('section-name').value).toBe('후렴 2');
      expect(field('section-memo').value).toBe('숨 나중');
      expect(panelControls()).toHaveLength(before.length);
      panelControls().forEach((control, index) => expect(control).toBe(before[index]));
    });

    it('keeps the chips and the card controls in the page when the delete question times out', async () => {
      await openSong();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      button('delete-section').click();
      const before = panelControls();

      vi.advanceTimersByTime(3_000);

      expect(button('delete-section').textContent).toBe('지우기');
      panelControls().forEach((control, index) => expect(control).toBe(before[index]));
    });

    it('keeps the chips and the card controls in the page when a failed save shows the stored list again', async () => {
      const { saves } = await openSong();
      type(field('section-memo'), '숨 나중');
      commit(field('section-memo'));
      const before = panelControls();

      saves[0]?.reject(new Error('quota'));

      await vi.waitFor(() => expect(field('section-memo').value).toBe('숨 먼저'));
      expect(failureLine()?.textContent).toBe('구간을 저장하지 못했어요');
      panelControls().forEach((control, index) => expect(control).toBe(before[index]));
    });

    it('saves the typed name and memo when Practice is left with the sheet open', async () => {
      const { app, onPracticeSectionsChange } = await openSong();
      type(field('section-memo'), '숨 나중');

      app.navigate('home');

      expect(onPracticeSectionsChange).toHaveBeenCalledWith('template-1', [{ ...CHORUS, memo: '숨 나중' }, VERSE]);
    });
  });

  describe('section saves', () => {
    it('neither goes back nor says a failure when an older save is superseded and the newer one is stored', async () => {
      const { saves } = await openSong();
      type(field('section-memo'), 'a');
      commit(field('section-memo'));
      type(field('section-memo'), 'b');
      commit(field('section-memo'));

      saves[0]?.resolve('superseded');
      saves[1]?.resolve(createTemplate({ sections: saves[1]?.sections }));
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(failureLine()?.hidden).toBe(true);
      expect(failureLine()?.textContent).toBe('');
      expect(field('section-memo').value).toBe('b');
      expect(chips()).toHaveLength(2);
    });

    it('shows the stored list again and says so on the failure line, in and out of the sheet, when a save fails', async () => {
      const { saves } = await openSong();
      button('delete-section').click();
      button('delete-section').click();
      expect(chips()).toHaveLength(1);

      saves[0]?.reject(new Error('IndexedDB internal detail'));

      await vi.waitFor(() => expect(chips()).toHaveLength(2));
      expect(failureLine()?.textContent).toBe('구간을 저장하지 못했어요');
      expect(failureLine()?.hidden).toBe(false);
      expect(root.querySelector('[data-practice-range-message]')?.textContent).toBe('구간을 저장하지 못했어요');
      expect(root.textContent).not.toContain('IndexedDB internal detail');
      expect(field('section-name').value).toBe('후렴');
    });

    it('goes back to the last stored list, not a superseded one, when the latest save fails', async () => {
      const { saves } = await openSong();
      type(field('section-memo'), 'a');
      commit(field('section-memo'));
      type(field('section-memo'), 'b');
      commit(field('section-memo'));

      saves[0]?.resolve('superseded');
      saves[1]?.reject(new Error('quota'));

      await vi.waitFor(() => expect(failureLine()?.textContent).toBe('구간을 저장하지 못했어요'));
      expect(field('section-memo').value).toBe('숨 먼저');
    });

    it('goes back to the list a successful save stored when a later one fails', async () => {
      const { saves } = await openSong();
      type(field('section-memo'), 'a');
      commit(field('section-memo'));
      saves[0]?.resolve(createTemplate({ sections: [{ ...CHORUS, memo: 'a' }, VERSE] }));
      await new Promise((resolve) => setTimeout(resolve, 0));
      type(field('section-memo'), 'b');
      commit(field('section-memo'));

      saves[1]?.reject(new Error('quota'));

      await vi.waitFor(() => expect(failureLine()?.textContent).toBe('구간을 저장하지 못했어요'));
      expect(field('section-memo').value).toBe('a');
    });

    it('keeps the in-memory sections when a title save and a repeat save resolve with an older list', async () => {
      const { saves } = await openSong(createTemplate({ sections: [] }), {
        onPracticeTitleChange: async (templateId, name) => createTemplate({ id: templateId, name, sections: [] }),
        onPracticeRepeatSettingsChange: async ({ loopCount, restSeconds }) => createTemplate({ loopCount, restSeconds, sections: [] })
      });
      button('save-section').click();
      const title = root.querySelector<HTMLInputElement>('[name="practice-title"]');
      const loops = root.querySelector<HTMLSelectElement>('[name="practice-loop-count"]');
      if (!title || !loops) {
        throw new Error('no title or repeat control');
      }
      title.value = 'Renamed';
      title.dispatchEvent(new Event('change', { bubbles: true }));
      loops.value = '2';
      loops.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(chips().map((element) => element.dataset.sectionId)).toEqual([saves[0]?.sections[0]?.id]);
      expect(saveRow().hidden).toBe(true);
    });

    it('keeps a newer range listed on Home when an older section save settles with the range it was saved with', async () => {
      const { saves } = await openSong(createTemplate({ sections: [] }), { lastPracticeTemplateId: 'template-1' });
      button('save-section').click();
      button('range-end-earlier').click();
      await new Promise((resolve) => setTimeout(resolve, 0));

      saves[0]?.resolve(createTemplate({ sections: saves[0]?.sections }));
      await new Promise((resolve) => setTimeout(resolve, 0));
      button('close-sheet').click();
      button('open-library').click();

      await vi.waitFor(() => expect(root.querySelector('[data-view="home"]')).not.toBeNull());
      expect(root.querySelector('[data-resume-range]')?.textContent).toBe('1:35.0–1:51.9');
    });

    it('keeps the saved sections listed on Home when a title save resolves with an older list', async () => {
      await openSong(createTemplate({ sections: [CHORUS] }), {
        lastPracticeTemplateId: 'template-1',
        onPracticeTitleChange: async (templateId, name) => createTemplate({ id: templateId, name, sections: [] })
      });
      const title = root.querySelector<HTMLInputElement>('[name="practice-title"]');
      if (!title) {
        throw new Error('no title field');
      }
      title.value = '새 이름';
      title.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
      button('close-sheet').click();
      button('open-library').click();

      await vi.waitFor(() => expect(root.querySelector('[data-view="home"]')).not.toBeNull());
      expect(root.querySelector('[data-resume-range]')?.textContent).toBe('후렴');
    });

    it('shows no section or key failure of a song the student left on the Practice page of the song opened next', async () => {
      const first = createTemplate({ sections: [CHORUS] });
      const second = createTemplate({ id: 'template-2', name: '두 번째 곡', sections: [VERSE], segment: { startSec: 10, endSec: 40, sourceDurationSec: 180 } });
      const keySave = createDeferredValue<SaveResult>();
      const { app, saves } = await openSong(first, {
        onOpenTemplate: async (templateId) => (templateId === 'template-2' ? second : first),
        onSemitoneChange: () => keySave.promise
      });
      button('delete-section').click();
      button('delete-section').click();
      button('close-sheet').click();
      button('shift-up').click();
      button('open-library').click();
      await vi.waitFor(() => expect(root.querySelector('[data-view="home"]')).not.toBeNull());
      app.setTemplates([first, second]);
      root.querySelector<HTMLButtonElement>('[data-action="open-template"][data-template-id="template-2"]')?.click();
      await vi.waitFor(() => expect(root.querySelector('[data-practice-title]')?.textContent).toBe('두 번째 곡'));

      saves[0]?.reject(new Error('quota'));
      keySave.reject(new Error('quota'));
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(failureLine()?.hidden).toBe(true);
      expect(root.textContent).not.toContain('구간을 저장하지 못했어요');
      expect(root.textContent).not.toContain(uiFeedbackMessage('ko', 'key-save-failed'));
      expect(root.querySelector('[data-practice-key]')?.textContent).toBe('-2 반음');
      button('open-range-sheet').click();
      expect(chips().map((element) => element.dataset.sectionId)).toEqual(['s-2']);
    });

    it('lists the saved sections on Home when a save settles after the student left, and shows no message there', async () => {
      const template = createTemplate({ sections: [] });
      const { saves } = await openSong(template, { lastPracticeTemplateId: 'template-1' });
      button('save-section').click();
      button('close-sheet').click();
      button('open-library').click();
      await vi.waitFor(() => expect(root.querySelector('[data-view="home"]')).not.toBeNull());
      expect(root.querySelector('[data-action="resume-practice"]')?.textContent).toContain('1:35.0–1:52.0');

      saves[0]?.resolve(createTemplate({ sections: saves[0]?.sections }));

      await vi.waitFor(() => expect(root.querySelector('[data-action="resume-practice"]')?.textContent).toContain('구간 1'));
      expect(root.querySelector('.home-message')?.textContent).toBe('');
    });

    it('shows nothing on Home when a save fails after the student left', async () => {
      const { saves } = await openSong(createTemplate({ sections: [] }));
      button('save-section').click();
      button('close-sheet').click();
      button('open-library').click();
      await vi.waitFor(() => expect(root.querySelector('[data-view="home"]')).not.toBeNull());

      saves[0]?.reject(new Error('quota'));
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(root.querySelector('.home-message')?.textContent).toBe('');
      expect(root.textContent).not.toContain('구간을 저장하지 못했어요');
    });
  });

  describe('the resume row on Home', () => {
    it.each([
      ['the section name when the range is a saved section', createTemplate({ sections: [CHORUS] }), '후렴'],
      ['the whole song when there is no range', createTemplate({ segment: null }), '곡 전체'],
      ['start–end for an unsaved range', createTemplate(), '1:35.0–1:52.0'],
      ['the section name, not the whole song, when the whole song is a saved section', createTemplate({ segment: null, sections: [WHOLE] }), '전체']
    ])('names the song and %s', (_case, template, label) => {
      mount({ lastPracticeTemplateId: 'template-1' });
      apps[0]?.setTemplates([template]);

      const row = root.querySelector<HTMLElement>('[data-action="resume-practice"]');
      expect(row?.dataset.resumeTemplateId).toBe('template-1');
      expect(row?.querySelector('strong')?.textContent).toBe('후렴 고음 반복');
      expect(row?.querySelector('[data-resume-range]')?.textContent).toBe(label);
      expect(row?.textContent).toContain('이어서 연습');
      expect(row?.hasAttribute('data-template-id')).toBe(false);
      // The row sits at the top of Home, before the intro.
      expect(row?.compareDocumentPosition(root.querySelector('.home-intro') as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    });

    it('shows no row without a last practice song, for one that is gone and for a warm-up', () => {
      const app = mount({ lastPracticeTemplateId: null });
      app.setTemplates([createTemplate()]);
      expect(root.querySelector('[data-action="resume-practice"]')).toBeNull();

      app.setLastPracticeTemplateId('deleted');
      expect(root.querySelector('[data-action="resume-practice"]')).toBeNull();

      app.setTemplates([createTemplate({ id: 'w', type: 'warmup', segment: null })]);
      app.setLastPracticeTemplateId('w');
      expect(root.querySelector('[data-action="resume-practice"]')).toBeNull();
      expect(root.querySelector('[data-resume-read-failure]')).toBeNull();
    });

    it('opens the song like the list does, without starting playback', async () => {
      const onOpenTemplate = vi.fn(async () => createTemplate());
      const onTogglePlayback = vi.fn();
      const app = mount({ lastPracticeTemplateId: 'template-1', onOpenTemplate, onTogglePlayback });
      app.setTemplates([createTemplate()]);

      root.querySelector<HTMLButtonElement>('[data-action="resume-practice"]')?.click();

      await vi.waitFor(() => expect(root.querySelector('[data-view="practice"]')).not.toBeNull());
      expect(onOpenTemplate).toHaveBeenCalledWith('template-1');
      expect(onTogglePlayback).not.toHaveBeenCalled();
    });

    it('says the last practice song could not be read in place of the row, until one is stored', () => {
      const app = mount({ lastPracticeReadFailed: true });
      app.setTemplates([createTemplate()]);

      expect(root.querySelector('[data-resume-read-failure]')?.textContent).toBe('이어서 연습 정보를 읽지 못했어요');
      expect(root.querySelector('[data-action="resume-practice"]')).toBeNull();

      app.setLastPracticeTemplateId('template-1');
      expect(root.querySelector('[data-resume-read-failure]')).toBeNull();
      expect(root.querySelector('[data-action="resume-practice"]')).not.toBeNull();
    });

    it('hides the row once its song is deleted', async () => {
      const app = mount({ lastPracticeTemplateId: 'template-1', onDeleteTemplate: async () => undefined });
      app.setTemplates([createTemplate(), createTemplate({ id: 'other', name: '다른 곡' })]);

      root.querySelector<HTMLButtonElement>('[data-action="request-delete-template"][data-template-id="template-1"]')?.click();
      root.querySelector<HTMLButtonElement>('[data-action="confirm-delete-template"]')?.click();

      await vi.waitFor(() => expect(root.querySelector('[data-template-id="template-1"]')).toBeNull());
      expect(root.querySelector('[data-action="resume-practice"]')).toBeNull();
      app.setTemplates([createTemplate(), createTemplate({ id: 'other', name: '다른 곡' })]);
      expect(root.querySelector('[data-action="resume-practice"]')).toBeNull();
    });

    it('reports a song Practice shows after a list open, a resume and a new start, and no warm-up, failed or superseded open', async () => {
      const onPracticeSongOpened = vi.fn<(templateId: string) => void>();
      const warmup = createTemplate({ id: 'w', type: 'warmup', segment: null });
      const later = createDeferredValue<PracticeTemplate | null>();
      const opens: Record<string, () => Promise<PracticeTemplate | null>> = {
        'template-1': async () => createTemplate(),
        w: async () => warmup,
        broken: async () => {
          throw new Error('decode failed');
        },
        slow: () => later.promise
      };
      const app = mount({
        lastPracticeTemplateId: 'template-1',
        onPracticeSongOpened,
        onOpenTemplate: (templateId) => opens[templateId]?.() ?? null,
        onStartPractice: async () => createTemplate({ id: 'new-song' })
      });
      const listed = [createTemplate(), warmup, createTemplate({ id: 'broken' }), createTemplate({ id: 'slow' })];
      app.setTemplates(listed);
      const backHome = async () => {
        root.querySelector<HTMLButtonElement>('[data-action="open-library"]')?.click();
        await vi.waitFor(() => expect(root.querySelector('[data-view="home"]')).not.toBeNull());
      };

      root.querySelector<HTMLButtonElement>('[data-action="open-template"][data-template-id="template-1"]')?.click();
      await vi.waitFor(() => expect(onPracticeSongOpened).toHaveBeenCalledWith('template-1'));
      await backHome();
      root.querySelector<HTMLButtonElement>('[data-action="resume-practice"]')?.click();
      await vi.waitFor(() => expect(onPracticeSongOpened).toHaveBeenCalledTimes(2));
      await backHome();
      root.querySelector<HTMLButtonElement>('[data-action="open-template"][data-template-id="w"]')?.click();
      await vi.waitFor(() => expect(root.querySelector('[data-view="practice"]')).not.toBeNull());
      await backHome();
      root.querySelector<HTMLButtonElement>('[data-action="open-template"][data-template-id="broken"]')?.click();
      await vi.waitFor(() => expect(root.querySelector('.home-message')?.textContent).not.toBe(''));
      root.querySelector<HTMLButtonElement>('[data-action="open-template"][data-template-id="slow"]')?.click();
      root.querySelector<HTMLButtonElement>('[data-action="new-template"]')?.click();
      later.resolve(createTemplate({ id: 'slow' }));
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(onPracticeSongOpened.mock.calls.map(([id]) => id)).toEqual(['template-1', 'template-1']);

      const input = root.querySelector<HTMLInputElement>('input[type="file"]');
      Object.defineProperty(input, 'files', { value: [new File(['local audio'], 'song.mp3', { type: 'audio/mpeg' })] });
      input?.dispatchEvent(new Event('change', { bubbles: true }));
      root.querySelector<HTMLButtonElement>('[data-action="start-practice"]')?.click();
      await vi.waitFor(() => expect(onPracticeSongOpened).toHaveBeenLastCalledWith('new-song'));
      expect(onPracticeSongOpened).toHaveBeenCalledTimes(3);
    });

    it('says on the practice failure line that the last practice song was not stored, and nothing on Home', async () => {
      const { app } = await openSong();
      button('close-sheet').click();

      app.showLastPracticeSaveFailure();
      expect(failureLine()?.textContent).toBe('이어서 연습 정보를 저장하지 못했어요');

      button('open-library').click();
      await vi.waitFor(() => expect(root.querySelector('[data-view="home"]')).not.toBeNull());
      app.showLastPracticeSaveFailure();
      expect(root.textContent).not.toContain('이어서 연습 정보를 저장하지 못했어요');
    });
  });

  describe('the last practice failure on a later Practice visit', () => {
    it('says nothing on the Practice page of a warm-up opened after the song when the song was not stored', async () => {
      const warmup = createTemplate({ id: 'w', type: 'warmup', segment: null });
      const { app } = await openSong(createTemplate(), { onOpenTemplate: async (templateId) => (templateId === 'w' ? warmup : createTemplate()) });
      button('close-sheet').click();
      button('open-library').click();
      await vi.waitFor(() => expect(root.querySelector('[data-view="home"]')).not.toBeNull());
      app.setTemplates([createTemplate(), warmup]);
      root.querySelector<HTMLButtonElement>('[data-action="open-template"][data-template-id="w"]')?.click();
      await vi.waitFor(() => expect(root.querySelector('[data-view="practice"]')).not.toBeNull());

      app.showLastPracticeSaveFailure();

      expect(failureLine()?.hidden).toBe(true);
      expect(root.textContent).not.toContain('이어서 연습 정보를 저장하지 못했어요');
    });
  });

  describe('key and tempo saved to the song', () => {
    it('shows the last stored key again and says so when a key save fails', async () => {
      const keySaves: Array<DeferredValue<SaveResult>> = [];
      const onSemitoneChange = vi.fn(() => {
        const deferred = createDeferredValue<SaveResult>();
        keySaves.push(deferred);
        return deferred.promise;
      });
      await openSong(createTemplate({ semitoneShift: -2 }), { onSemitoneChange });
      button('close-sheet').click();

      button('shift-up').click();
      expect(root.querySelector('[data-practice-key]')?.textContent).toBe('-1 반음');
      keySaves[0]?.resolve(createTemplate({ semitoneShift: -1 }));
      await new Promise((resolve) => setTimeout(resolve, 0));
      button('shift-up').click();
      keySaves[1]?.reject(new Error('quota'));

      await vi.waitFor(() => expect(failureLine()?.textContent).toBe(uiFeedbackMessage('ko', 'key-save-failed')));
      expect(root.querySelector('[data-practice-key]')?.textContent).toBe('-1 반음');
      expect(failureLine()?.hidden).toBe(false);
    });

    it('shows the stored tempo again and says so when a tempo save fails', async () => {
      const onTempoRateChange = vi.fn(async () => {
        throw new Error('quota');
      });
      await openSong(createTemplate({ tempoRate: 0.9 }), { onTempoRateChange });

      button('tempo-down').click();
      expect(root.querySelector('[data-practice-tempo]')?.textContent).toBe('85%');

      await vi.waitFor(() => expect(failureLine()?.textContent).toBe(uiFeedbackMessage('ko', 'tempo-save-failed')));
      expect(root.querySelector('[data-practice-tempo]')?.textContent).toBe('90%');
      expect(onTempoRateChange).toHaveBeenCalledWith(0.85);
    });

    it('shows the last stored tempo, not the opened one, when a later tempo save fails', async () => {
      const tempoSaves: Array<DeferredValue<SaveResult>> = [];
      const onTempoRateChange = vi.fn((tempoRate: number) => {
        const deferred = createDeferredValue<SaveResult>();
        tempoSaves.push(deferred);
        void tempoRate;
        return deferred.promise;
      });
      await openSong(createTemplate({ tempoRate: 0.9 }), { onTempoRateChange });
      button('close-sheet').click();

      button('tempo-down').click();
      tempoSaves[0]?.resolve(createTemplate({ tempoRate: 0.85 }));
      await new Promise((resolve) => setTimeout(resolve, 0));
      button('tempo-down').click();
      expect(root.querySelector('[data-practice-tempo]')?.textContent).toBe('80%');
      tempoSaves[1]?.reject(new Error('quota'));

      await vi.waitFor(() => expect(failureLine()?.textContent).toBe(uiFeedbackMessage('ko', 'tempo-save-failed')));
      expect(root.querySelector('[data-practice-tempo]')?.textContent).toBe('85%');
      // The next step starts from the stored 85%.
      button('tempo-down').click();
      expect(onTempoRateChange).toHaveBeenLastCalledWith(0.8);
    });

    it('neither goes back nor says a failure when an older key save is superseded and the newer one is stored', async () => {
      const keySaves: Array<DeferredValue<SaveResult>> = [];
      const onSemitoneChange = vi.fn(() => {
        const deferred = createDeferredValue<SaveResult>();
        keySaves.push(deferred);
        return deferred.promise;
      });
      await openSong(createTemplate({ semitoneShift: -3 }), { onSemitoneChange });
      button('close-sheet').click();
      button('shift-up').click();
      button('shift-up').click();
      expect(root.querySelector('[data-practice-key]')?.textContent).toBe('-1 반음');

      keySaves[0]?.resolve('superseded');
      keySaves[1]?.resolve(createTemplate({ semitoneShift: -1 }));
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(failureLine()?.hidden).toBe(true);
      expect(root.querySelector('[data-practice-key]')?.textContent).toBe('-1 반음');
    });

    it('takes the queued key notice back when the key save fails while the song plays', async () => {
      const { app } = await openSong(createTemplate({ semitoneShift: -2 }), { onSemitoneChange: async () => {
        throw new Error('quota');
      } });
      button('close-sheet').click();
      app.setPlaybackState('playing');
      const queuedKey = uiFeedbackMessage('ko', 'queued-key', { semitoneShift: -1 });

      button('shift-up').click();
      expect(root.querySelector('.practice-message')?.textContent).toBe(queuedKey);

      await vi.waitFor(() => expect(failureLine()?.textContent).toBe(uiFeedbackMessage('ko', 'key-save-failed')));
      expect(root.querySelector('[data-practice-key]')?.textContent).toBe('-2 반음');
      expect(root.querySelector('.practice-message')?.textContent).not.toBe(queuedKey);
    });

    it('takes the queued tempo notice back when the tempo save fails while the song plays', async () => {
      const { app } = await openSong(createTemplate({ tempoRate: 0.9 }), { onTempoRateChange: async () => {
        throw new Error('quota');
      } });
      button('close-sheet').click();
      app.setPlaybackState('playing');
      const queuedTempo = uiFeedbackMessage('ko', 'queued-tempo', { tempoPercent: 85 });

      button('tempo-down').click();
      expect(root.querySelector('.practice-message')?.textContent).toBe(queuedTempo);

      await vi.waitFor(() => expect(failureLine()?.textContent).toBe(uiFeedbackMessage('ko', 'tempo-save-failed')));
      expect(root.querySelector('[data-practice-tempo]')?.textContent).toBe('90%');
      expect(root.querySelector('.practice-message')?.textContent).not.toBe(queuedTempo);
    });

    it('lists the saved key on Home when its save settles after the student left', async () => {
      const keySave = createDeferredValue<SaveResult>();
      await openSong(createTemplate({ semitoneShift: -2 }), { onSemitoneChange: () => keySave.promise });
      button('close-sheet').click();
      button('shift-up').click();
      button('open-library').click();
      await vi.waitFor(() => expect(root.querySelector('[data-view="home"]')).not.toBeNull());

      keySave.resolve(createTemplate({ semitoneShift: -1 }));

      await vi.waitFor(() => expect(root.querySelector('[data-template-id="template-1"] .row-meta')?.textContent).toContain('-1 반음'));
    });

    it('shows the key failure in S4a while it is open', async () => {
      await openSong(createTemplate({ semitoneShift: 0 }), { onSemitoneChange: async () => {
        throw new Error('quota');
      } });
      button('close-sheet').click();
      button('open-practice-settings').click();

      button('shift-up').click();

      await vi.waitFor(() => expect(root.querySelector('[data-sheet="practice-settings"] [data-failure-line]')?.textContent).toBe(uiFeedbackMessage('ko', 'key-save-failed')));
    });
  });
});
