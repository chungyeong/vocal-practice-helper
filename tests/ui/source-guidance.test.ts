// @vitest-environment jsdom

import { createStartPracticeHandler } from '../../src/app-runtime';
import type { AppLocale } from '../../src/i18n/catalog';
import { startLocalRecording } from '../../src/media/recording';
import { renderApp, type RenderAppOptions } from '../../src/ui/app';

// Failure visibility 1 with the real runtime: the source guidance a student can
// reach when adding a song from a file (redesign §4 R1-4) shows in the current
// locale where the file was picked, never as the Korean text of the runtime
// error and never as the action's generic copy.

const GUIDANCE = {
  'source-too-large': { ko: '원곡 파일은 50MB 이하만 사용할 수 있습니다.', en: 'Song files must be 50 MB or smaller.' },
  'source-too-long': { ko: '원곡 파일은 10분 이하만 사용할 수 있습니다.', en: 'Song files must be 10 minutes or shorter.' },
  'source-open-failed': { ko: '원곡 파일을 이 기기에서 열 수 없습니다.', en: 'This device could not open the source audio file.' }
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

function mount(locale: AppLocale, options: RenderAppOptions) {
  const root = document.createElement('div');
  document.body.append(root);
  const app = renderApp(root, { locale, languagePreference: locale, onStartPitchMonitor: () => undefined, ...options });
  return { root, app };
}

function chooseFile(root: HTMLElement, source: File): void {
  const input = root.querySelector<HTMLInputElement>('[data-song-file-input]');
  if (!input) {
    throw new Error('no song file input');
  }
  Object.defineProperty(input, 'files', { value: [source] });
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

function click(root: HTMLElement, selector: string): void {
  const element = root.querySelector<HTMLElement>(selector);
  if (!element) {
    throw new Error(`nothing matches ${selector}`);
  }
  element.click();
}

function expectGuidance(root: HTMLElement, line: string, locale: (typeof LOCALES)[number], key: GuidanceKey): void {
  expect(root.querySelector(line)?.textContent).toBe(GUIDANCE[key][locale]);
  if (locale !== 'ko') {
    expect(root.textContent).not.toContain(GUIDANCE[key].ko);
  }
}

beforeEach(() => {
  document.body.innerHTML = '';
  vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:local'), revokeObjectURL: vi.fn() });
  vi.stubGlobal('scrollTo', vi.fn());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('source guidance when a song file is picked', () => {
  const CASES = LOCALES.flatMap((locale) => [
    [locale, 'source-too-large', (): File => song(50 * 1024 * 1024 + 1), async (): Promise<number> => 120],
    [locale, 'source-too-long', (): File => song(), async (): Promise<number> => 601],
    [locale, 'source-open-failed', (): File => song(), async (): Promise<number> => {
      throw new Error('EncodingError: Unable to decode audio data');
    }]
  ] as const);

  function addSong(load: () => Promise<number>): Pick<RenderAppOptions, 'onAddSongFile'> {
    const startPractice = createStartPracticeHandler({
      audio: { load: vi.fn(load), getWaveformPeaks: vi.fn(() => [0.1]) },
      store: { saveTemplate: vi.fn(async () => undefined) }
    });
    return { onAddSongFile: (file) => startPractice(file) };
  }

  it.each(CASES)('shows the %s %s guidance on Home', async (locale, key, source, load) => {
    const { root } = mount(locale, addSong(load));
    chooseFile(root, source());

    await vi.waitFor(() => expectGuidance(root, '.home-message', locale, key));
    expect(root.querySelector<HTMLElement>('[data-view]')?.dataset.view).toBe('home');
  });

  it.each(CASES)('shows the %s %s guidance in the add-song sheet', async (locale, key, source, load) => {
    const { root } = mount(locale, addSong(load));
    click(root, '[data-action="open-my-songs"]');
    click(root, '[data-action="open-add-song-sheet"]');
    chooseFile(root, source());

    await vi.waitFor(() => expectGuidance(root, '[data-add-song-message]', locale, key));
    expect(root.querySelector('.my-songs-message')?.textContent).toBe('');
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
