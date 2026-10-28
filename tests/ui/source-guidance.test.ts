// @vitest-environment jsdom

import { createStartPracticeHandler, inspectLocalSource, updatePracticeTemplate } from '../../src/app-runtime';
import type { AppLocale } from '../../src/i18n/catalog';
import { startLocalRecording } from '../../src/media/recording';
import type { PracticeTemplate } from '../../src/storage/local-store';
import { renderApp, type RenderAppOptions } from '../../src/ui/app';

// Failure visibility 1 with the real runtime: the source and segment guidance a
// student can reach in the song editor shows in the current locale, never as
// the Korean text of the runtime error and never as the action's generic copy.

const GUIDANCE = {
  'source-too-large': { ko: '원곡 파일은 50MB 이하만 사용할 수 있습니다.', en: 'Song files must be 50 MB or smaller.' },
  'source-too-long': { ko: '원곡 파일은 10분 이하만 사용할 수 있습니다.', en: 'Song files must be 10 minutes or shorter.' },
  'segment-times-required': { ko: '구간 시작과 끝 시간을 모두 입력하세요.', en: 'Enter both the start and end time of the range.' },
  'segment-outside-source': { ko: '구간은 원곡 길이 안에서 선택해야 합니다.', en: 'Choose a range within the length of the song.' },
  'segment-too-short': { ko: '연습 구간은 0.5초 이상이어야 합니다.', en: 'The practice range must be at least 0.5 seconds long.' }
} as const;
type GuidanceKey = keyof typeof GUIDANCE;
const LOCALES = ['ko', 'en'] as const;

function song(sizeBytes?: number): File {
  const source = new File(['local source'], 'song.mp3', { type: 'audio/mpeg' });
  if (sizeBytes !== undefined) {
    Object.defineProperty(source, 'size', { value: sizeBytes });
  }
  return source;
}

const SONG: PracticeTemplate = {
  id: 'template-1',
  name: 'Chorus',
  type: 'song',
  source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 120, sizeBytes: 20, decodeStatus: 'ready', blobKey: 'template-1:source' },
  segment: null,
  semitoneShift: 0,
  loopCount: 3,
  restSeconds: 2,
  createdAt: 1,
  updatedAt: 1
};

function mount(locale: AppLocale, options: RenderAppOptions) {
  const root = document.createElement('div');
  document.body.append(root);
  const app = renderApp(root, { locale, languagePreference: locale, onStartPitchMonitor: () => undefined, ...options });
  return { root, app };
}

function formMessage(root: HTMLElement): string {
  return root.querySelector('.form-message')?.textContent ?? '';
}

function chooseFile(root: HTMLElement, source: File): void {
  const input = root.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) {
    throw new Error('the editor shows no file input');
  }
  Object.defineProperty(input, 'files', { value: [source] });
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

function setSegment(root: HTMLElement, start: string, end: string): void {
  for (const [name, value] of [['segment-start', start], ['segment-end', end]] as const) {
    const field = root.querySelector<HTMLInputElement>(`[name="${name}"]`);
    if (!field) {
      throw new Error(`no ${name} field`);
    }
    field.value = value;
    field.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

function click(root: HTMLElement, selector: string): void {
  const element = root.querySelector<HTMLElement>(selector);
  if (!element) {
    throw new Error(`nothing matches ${selector}`);
  }
  element.click();
}

function expectGuidance(root: HTMLElement, locale: (typeof LOCALES)[number], key: GuidanceKey): void {
  expect(formMessage(root)).toBe(GUIDANCE[key][locale]);
  if (locale !== 'ko') {
    expect(root.textContent).not.toContain(GUIDANCE[key].ko);
  }
}

beforeEach(() => {
  document.body.innerHTML = '';
  vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:local'), revokeObjectURL: vi.fn() });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('source guidance when a file is chosen', () => {
  it.each(LOCALES.flatMap((locale) => [
    [locale, 'source-too-large', song(50 * 1024 * 1024 + 1), 120],
    [locale, 'source-too-long', song(), 601]
  ] as const))('shows the %s %s guidance', async (locale, key, source, durationSec) => {
    const audio = { load: vi.fn(async () => durationSec), getWaveformPeaks: vi.fn(() => [0.1]) };
    const { root } = mount(locale, { onInspectSource: (file) => inspectLocalSource(file, audio) });
    click(root, '[data-action="new-template"]');
    chooseFile(root, source);

    await vi.waitFor(() => expectGuidance(root, locale, key));
  });
});

describe('source and segment guidance when a song practice is started', () => {
  it.each(LOCALES.flatMap((locale) => [
    [locale, 'source-too-large', song(50 * 1024 * 1024 + 1), 120, '', ''],
    [locale, 'source-too-long', song(), 601, '', ''],
    [locale, 'segment-times-required', song(), 120, '10', ''],
    [locale, 'segment-outside-source', song(), 120, '10', '130'],
    [locale, 'segment-too-short', song(), 120, '10', '10.2']
  ] as const))('shows the %s %s guidance', async (locale, key, source, durationSec, start, end) => {
    const onStartPractice = createStartPracticeHandler({
      audio: { load: vi.fn(async () => durationSec), getWaveformPeaks: vi.fn(() => [0.1]) },
      store: { saveTemplate: vi.fn(async () => undefined) }
    });
    const { root } = mount(locale, { onInspectSource: async () => ({ durationSec: 120, waveformPeaks: [0.1] }), onStartPractice });
    click(root, '[data-action="new-template"]');
    chooseFile(root, source);
    await vi.waitFor(() => expect(root.querySelector('[data-source-preview]')).not.toBeNull());
    setSegment(root, start, end);
    click(root, '[data-action="start-practice"]');

    await vi.waitFor(() => expectGuidance(root, locale, key));
  });
});

describe('segment guidance when a song edit is saved', () => {
  it.each(LOCALES.flatMap((locale) => [
    [locale, 'segment-times-required', '10', ''],
    [locale, 'segment-outside-source', '10', '130'],
    [locale, 'segment-too-short', '10', '10.2']
  ] as const))('shows the %s %s guidance', async (locale, key, start, end) => {
    const { root, app } = mount(locale, {
      onEditTemplate: async () => SONG,
      onLoadTemplateSource: async () => song(),
      // main.ts saves an edit asynchronously, so a validation failure arrives as a rejection.
      onSaveTemplateEdit: async (_templateId, input) => updatePracticeTemplate(SONG, input, 2)
    });
    app.setTemplates([SONG]);
    click(root, '[data-action="edit-template"][data-template-id="template-1"]');
    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="save-template-edit"]')?.disabled).toBe(false));
    setSegment(root, start, end);
    click(root, '[data-action="save-template-edit"]');

    await vi.waitFor(() => expectGuidance(root, locale, key));
  });
});

describe('recording guidance when the browser has no playable audio-only format', () => {
  const UNSUPPORTED = {
    ko: '이 브라우저는 재생 가능한 오디오 전용 로컬 녹화를 지원하지 않습니다.',
    en: 'This browser cannot make a playable audio-only local recording.'
  } as const;

  it.each(LOCALES)('shows the %s guidance instead of the permission or storage copy', async (locale) => {
    const sink = {
      startRecordingDraft: async () => undefined,
      appendRecordingChunk: async () => undefined,
      finalizeRecording: async () => {
        throw new Error('this sink finalizes nothing');
      },
      discardRecordingDraft: async () => undefined
    };
    const onToggleRecording = async () => {
      await startLocalRecording({ recordingId: 'r1', templateId: 't1', sink, mediaSupport: { canRecord: () => false, canPlay: () => false } });
      return true;
    };
    const { root, app } = mount(locale, { onToggleRecording });
    app.navigate('practice');
    click(root, '[data-action="toggle-recording"]');
    click(root, '[data-action="confirm-start-recording"]');

    await vi.waitFor(() => expect(root.querySelector('.practice-message')?.textContent).toBe(UNSUPPORTED[locale]));
    if (locale !== 'ko') {
      expect(root.textContent).not.toContain(UNSUPPORTED.ko);
    }
  });
});
