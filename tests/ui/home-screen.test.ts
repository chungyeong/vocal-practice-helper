// @vitest-environment jsdom

import { CatalogCopyError } from '../../src/i18n/catalog';
import type { LocalRecording, PracticeTemplate, RecordingSummary } from '../../src/storage/local-store';
import { renderApp as renderProductionApp, type LocalPracticeApp, type RenderAppOptions, type SavedWithStaleList } from '../../src/ui/app';

// Redesign 2026-11 §4 "R1-4 구현 기준": the tabs, Home (S2), adding a song from a file, free sing and the built-in
// warm-up start, the back rules of the new screens and the busy state of an add.

const LOCALES = ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const;
type Locale = (typeof LOCALES)[number];

const HOME_COPY: Record<Locale, { title: string; tabs: [string, string, string]; tiles: [string, string, string]; empty: string; recent: string; seeAll: string; resume: string }> = {
  ko: { title: '오늘의 연습', tabs: ['홈', '내 곡', '기록'], tiles: ['내 파일', '목 풀기', '그냥 불러 보기'], empty: '곡을 추가하거나 그냥 불러 보세요', recent: '최근 곡', seeAll: '전체 보기', resume: '이어서 부르기' },
  en: { title: "Today's practice", tabs: ['Home', 'My songs', 'History'], tiles: ['My file', 'Warm up', 'Just sing'], empty: 'Add a song, or just sing.', recent: 'Recent songs', seeAll: 'See all', resume: 'Keep singing' },
  ja: { title: '今日の練習', tabs: ['ホーム', '自分の曲', '記録'], tiles: ['自分のファイル', 'ウォームアップ', '自由に歌う'], empty: '曲を追加するか、そのまま歌ってみましょう', recent: '最近の曲', seeAll: 'すべて表示', resume: '続きを歌う' },
  'zh-CN': { title: '今日练习', tabs: ['首页', '我的歌曲', '记录'], tiles: ['我的文件', '热身', '自由演唱'], empty: '添加一首歌，或直接开唱', recent: '最近的歌曲', seeAll: '查看全部', resume: '继续演唱' },
  'zh-TW': { title: '今日練習', tabs: ['首頁', '我的歌曲', '記錄'], tiles: ['我的檔案', '暖身', '自由演唱'], empty: '新增一首歌，或直接開唱', recent: '最近的歌曲', seeAll: '查看全部', resume: '繼續演唱' },
  es: { title: 'Práctica de hoy', tabs: ['Inicio', 'Canciones', 'Historial'], tiles: ['Mi archivo', 'Calentar', 'Canto libre'], empty: 'Añade una canción o canta sin más', recent: 'Recientes', seeAll: 'Ver todas', resume: 'Seguir cantando' }
};

const FREE_SING_TITLES: Record<Locale, string> = {
  ko: '그냥 불러 보기',
  en: 'Just sing',
  ja: '自由に歌う',
  'zh-CN': '自由演唱',
  'zh-TW': '自由演唱',
  es: 'Canto libre'
};

function createTemplate(overrides: Partial<PracticeTemplate> = {}): PracticeTemplate {
  return {
    id: 'song-1',
    name: 'Chorus',
    type: 'song',
    source: { name: 'chorus.mp3', mimeType: 'audio/mpeg', durationSec: 180, sizeBytes: 10, decodeStatus: 'ready', blobKey: 'song-1:source', waveformPeaks: [0.3, 0.6] },
    segment: null,
    semitoneShift: 0,
    loopCount: 3,
    restSeconds: 2,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  };
}

function createWarmup(overrides: Partial<PracticeTemplate> = {}): PracticeTemplate {
  return createTemplate({
    id: 'builtin-warmup',
    name: 'stored name',
    type: 'warmup',
    source: { name: 'app-generated-reference', mimeType: 'application/x-vocal-warmup', durationSec: 30, sizeBytes: 0, decodeStatus: 'ready', blobKey: null },
    warmup: { kind: 'scale', root: 'C3', startNote: 'C3', highestNote: 'C4', stepDegrees: 2, direction: 'up-down', bpm: 80, passes: 3 },
    ...overrides
  });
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
    durationMs: 1_000,
    createdAt: 1,
    isFinal: true,
    blob: new Blob(['take'], { type: 'audio/webm' }),
    pitchSamples: [],
    ...overrides
  };
}

function createSummary(overrides: Partial<RecordingSummary> = {}): RecordingSummary {
  return { id: 'take-1', templateId: 'song-1', templateName: 'Chorus', hasVideo: false, durationMs: 65_000, sizeBytes: 10, createdAt: 1, ...overrides };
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

describe('Home, the tabs and the new entry points (redesign §4 R1-4)', () => {
  let root: HTMLDivElement;
  let apps: LocalPracticeApp[] = [];

  beforeEach(() => {
    root = document.createElement('div');
    document.body.append(root);
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:take'), revokeObjectURL: vi.fn() });
  });

  afterEach(() => {
    apps.forEach((app) => app.destroy());
    apps = [];
    root.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function mount(options: RenderAppOptions = {}): LocalPracticeApp {
    const app = renderProductionApp(root, { locale: 'ko', languagePreference: 'ko', onStartPitchMonitor: () => undefined, ...options });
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
  const fileInput = () => element<HTMLInputElement>('input[type="file"][data-song-file-input]');
  const pickFile = (file: File, input: HTMLInputElement = fileInput()) => {
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const homeMessage = () => root.querySelector<HTMLElement>('.home-message')?.textContent ?? '';
  const tabs = () => Array.from(root.querySelectorAll<HTMLButtonElement>('[data-tab-bar] button'));
  const back = () => window.dispatchEvent(new CustomEvent('vocaldrill:back'));
  const song = new File(['local audio'], 'My Song.mp3', { type: 'audio/mpeg' });

  describe('the layout of Home', () => {
    // Redesign §12-2: the recent songs come before the new start rows.
    it('shows from the top the title line with the settings gear, the resume card, the recent songs, the new start rows and the recovery area', () => {
      const app = mount({ lastPracticeTemplateId: 'song-1' });
      app.setTemplates([createTemplate()]);
      app.setRecoverableRecordings([createRecording({ id: 'partial', isFinal: false })]);

      const order = ['#home-title', '[data-action="open-settings"]', '[data-resume-card]', '[data-recent-songs]', '[data-new-start]', '.recovery-section']
        .map((selector) => element<HTMLElement>(selector));
      for (let index = 1; index < order.length; index += 1) {
        expect(order[index - 1]?.compareDocumentPosition(order[index] as Node) ?? 0).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      }
      expect(element('#home-title').textContent).toBe('오늘의 연습');
      expect(element('[data-action="open-settings"]').getAttribute('aria-label')).toBe('설정');
      expect(element('[data-action="open-settings"]').closest('header')?.contains(element('#home-title'))).toBe(true);
    });

    // Redesign §12-6: no colour well; each start row has one bare 24 px line icon, whose ink the stylesheet sets.
    it('gives each new start row one bare 24 px icon and no colour tone', () => {
      mount();

      const icons = Array.from(root.querySelectorAll<HTMLElement>('[data-new-start] .start-row-icon'));
      expect(icons).toHaveLength(4);
      for (const icon of icons) {
        expect(icon.hasAttribute('data-tone')).toBe(false);
        expect(icon.getAttribute('aria-hidden')).toBe('true');
        expect(icon.querySelector('svg')?.getAttribute('width')).toBe('24');
      }
    });

    it('has none of the old list, its filters, the new practice or the scale buttons', () => {
      const app = mount();
      app.setTemplates([createTemplate(), createWarmup({ id: 'user-warmup', name: 'Scale' })]);

      for (const selector of ['[data-template-filter]', '.template-row', '[data-action="new-template"]', '[data-action="new-warmup"]', '[data-action="edit-template"]', '[data-action="request-delete-template"]', '.home-intro']) {
        expect(root.querySelector(selector), selector).toBeNull();
      }
    });

    it.each(LOCALES)('writes the title, the tabs, the tiles and the empty resume hint in %s', (locale) => {
      mount({ locale, languagePreference: locale });

      expect(element('#home-title').textContent).toBe(HOME_COPY[locale].title);
      expect(tabs().map((tab) => tab.textContent?.trim())).toEqual(HOME_COPY[locale].tabs);
      expect(['pick-song-file', 'open-warmup-program', 'start-free-sing'].map((action) => element(`[data-new-start] [data-action="${action}"]`).textContent?.trim())).toEqual(HOME_COPY[locale].tiles);
      expect(element('[data-resume-empty]').textContent).toBe(HOME_COPY[locale].empty);
    });
  });

  describe('the tabs', () => {
    it('are Home, My songs and History only, the current one marked, and not on Practice, Settings or a result', async () => {
      const app = mount({ onOpenTemplate: async () => createTemplate(), onListRecordings: async () => [] });
      app.setTemplates([createTemplate()]);

      expect(tabs()).toHaveLength(3);
      expect(element('[data-action="open-home"]').getAttribute('aria-current')).toBe('page');
      expect(element('[data-action="open-my-songs"]').hasAttribute('aria-current')).toBe(false);

      click('[data-tab-bar] [data-action="open-my-songs"]');
      expect(view()).toBe('my-songs');
      expect(element('[data-action="open-my-songs"]').getAttribute('aria-current')).toBe('page');
      expect(element('[data-action="open-home"]').hasAttribute('aria-current')).toBe(false);

      click('[data-tab-bar] [data-action="open-history"]');
      expect(view()).toBe('history');
      expect(element('[data-action="open-history"]').getAttribute('aria-current')).toBe('page');
      expect(element('[data-action="open-my-songs"]').hasAttribute('aria-current')).toBe(false);

      click('[data-tab-bar] [data-action="open-home"]');
      expect(view()).toBe('home');
      click('[data-action="open-settings"]');
      expect(view()).toBe('settings');
      expect(root.querySelector('[data-tab-bar]')).toBeNull();
      click('[data-action="open-library"]');
      click('[data-action="open-template"][data-template-id="song-1"]');
      await vi.waitFor(() => expect(view()).toBe('practice'));
      expect(root.querySelector('[data-tab-bar]')).toBeNull();
      app.showRecording(createRecording());
      expect(view()).toBe('result-audio');
      expect(root.querySelector('[data-tab-bar]')).toBeNull();
    });

    it('shows the new tab from its top', () => {
      const scrollTo = vi.fn();
      vi.stubGlobal('scrollTo', scrollTo);
      mount({ onListRecordings: async () => [] });

      click('[data-action="open-my-songs"]');
      expect(scrollTo).toHaveBeenLastCalledWith(0, 0);
      scrollTo.mockClear();
      click('[data-action="open-home"]');
      expect(scrollTo).toHaveBeenLastCalledWith(0, 0);
    });

    it('goes to My songs from "see all" of the recent songs', () => {
      const app = mount({ onListRecordings: async () => [] });
      app.setTemplates([createTemplate()]);

      expect(element('[data-recent-songs] [data-action="open-my-songs"]').textContent?.trim()).toBe('전체 보기');
      click('[data-recent-songs] [data-action="open-my-songs"]');

      expect(view()).toBe('my-songs');
    });
  });

  describe('the resume card', () => {
    it.each([
      ['the original key and no tempo at 100%', createTemplate(), '원키'],
      ['a lowered key and the tempo below 100%', createTemplate({ semitoneShift: -2, tempoRate: 0.9 }), '키 −2 · 속도 90%'],
      ['a raised key', createTemplate({ semitoneShift: 3 }), '키 +3'],
      ['the tempo alone', createTemplate({ tempoRate: 0.75 }), '원키 · 속도 75%']
    ])('names the song, its current range and %s', (_case, template, summary) => {
      const app = mount({ lastPracticeTemplateId: 'song-1' });
      app.setTemplates([template]);

      const card = element<HTMLElement>('[data-resume-card]');
      expect(card.querySelector('[data-resume-name]')?.textContent).toBe('Chorus');
      expect(card.querySelector('[data-resume-range]')?.textContent).toBe('곡 전체');
      expect(card.querySelector('[data-resume-summary]')?.textContent).toBe(summary);
      expect(card.querySelector('[data-action="resume-practice"]')?.textContent?.trim()).toBe('이어서 부르기');
      expect(root.querySelector('[data-resume-empty]')).toBeNull();
      // Redesign §12-2: no kicker line; "이어서 연습" stays only as the card's accessible name.
      expect(card.querySelector('.kicker')).toBeNull();
      expect(card.textContent).not.toContain('이어서 연습');
      expect(card.getAttribute('aria-label')).toBe('이어서 연습');
    });

    it('opens the song with one tap, without starting playback', async () => {
      const onOpenTemplate = vi.fn(async () => createTemplate());
      const onTogglePlayback = vi.fn();
      const onPracticeTemplateOpened = vi.fn();
      const app = mount({ lastPracticeTemplateId: 'song-1', onOpenTemplate, onTogglePlayback, onPracticeTemplateOpened });
      app.setTemplates([createTemplate()]);

      click('[data-action="resume-practice"]');

      await vi.waitFor(() => expect(view()).toBe('practice'));
      expect(onOpenTemplate).toHaveBeenCalledWith('song-1');
      expect(onPracticeTemplateOpened).toHaveBeenCalledWith('song-1');
      expect(onTogglePlayback).not.toHaveBeenCalled();
    });

    it('gives way to the short hint without a last practice song, for a deleted one and for a warm-up', () => {
      const app = mount();
      app.setTemplates([createTemplate()]);
      expect(element('[data-resume-empty]').textContent).toBe('곡을 추가하거나 그냥 불러 보세요');
      expect(root.querySelector('[data-resume-card]')).toBeNull();

      app.setLastPracticeTemplateId('gone');
      expect(root.querySelector('[data-resume-card]')).toBeNull();
      expect(root.querySelector('[data-resume-empty]')).not.toBeNull();

      app.setTemplates([createWarmup()]);
      app.setLastPracticeTemplateId('builtin-warmup');
      expect(root.querySelector('[data-resume-card]')).toBeNull();
      expect(root.querySelector('[data-resume-empty]')).not.toBeNull();
    });

    it('says in its place that the last practice song could not be read', () => {
      const app = mount({ lastPracticeReadFailed: true });
      app.setTemplates([createTemplate()]);

      expect(element('[data-resume-read-failure]').textContent).toBe('이어서 연습 정보를 읽지 못했어요');
      expect(root.querySelector('[data-resume-card]')).toBeNull();
      expect(root.querySelector('[data-resume-empty]')).toBeNull();
    });

    it('comes back after a reload with the last practice song read at start', () => {
      const first = mount({ lastPracticeTemplateId: null });
      first.setTemplates([createTemplate()]);
      expect(root.querySelector('[data-resume-card]')).toBeNull();
      first.destroy();
      apps = [];
      root.replaceChildren();

      const reloaded = mount({ lastPracticeTemplateId: 'song-1' });
      reloaded.setTemplates([createTemplate({ semitoneShift: -1 })]);

      expect(element('[data-resume-card] [data-resume-name]').textContent).toBe('Chorus');
      expect(element('[data-resume-card] [data-resume-summary]').textContent).toBe('키 −1');
    });
  });

  describe('the recent songs', () => {
    it('lists three songs in recent practice order without warm-ups, each with its summary and a play button that opens it', async () => {
      const onOpenTemplate = vi.fn(async (templateId: string) => createTemplate({ id: templateId }));
      const app = mount({ onOpenTemplate });
      app.setTemplates([
        createTemplate({ id: 'old', name: 'Old', createdAt: 10 }),
        createTemplate({ id: 'practised', name: 'Practised', createdAt: 1, lastPracticedAt: 500, sections: [{ id: 's', name: 'A', startSec: 0, endSec: 10, memo: '' }, { id: 't', name: 'B', startSec: 20, endSec: 30, memo: '' }] }),
        createTemplate({ id: 'new', name: 'New', createdAt: 400, semitoneShift: -2 }),
        createTemplate({ id: 'oldest', name: 'Oldest', createdAt: 5 }),
        createWarmup({ id: 'w', name: 'Scale', lastPracticedAt: 9_999 })
      ]);

      const rows = Array.from(root.querySelectorAll<HTMLElement>('[data-recent-songs] [data-recent-song]'));
      expect(rows.map((row) => row.querySelector('[data-recent-name]')?.textContent)).toEqual(['Practised', 'New', 'Old']);
      expect(rows.map((row) => row.querySelector('[data-recent-summary]')?.textContent)).toEqual(['파일 · 구간 2개 · 원키', '파일 · 구간 0개 · 키 −2', '파일 · 구간 0개 · 원키']);

      rows[1]?.querySelector<HTMLButtonElement>('[data-action="open-template"]')?.click();
      await vi.waitFor(() => expect(view()).toBe('practice'));
      expect(onOpenTemplate).toHaveBeenCalledWith('new');
    });

    it('may list the song of the resume card, and is hidden without songs', () => {
      const app = mount({ lastPracticeTemplateId: 'song-1' });
      app.setTemplates([createTemplate()]);
      expect(root.querySelector('[data-recent-songs] [data-action="open-template"][data-template-id="song-1"]')).not.toBeNull();

      app.setTemplates([createWarmup({ id: 'w' })]);
      expect(root.querySelector('[data-recent-songs]')).toBeNull();
    });
  });

  describe('adding a song from a file', () => {
    it('opens the system file picker straight from the tile, without a sheet', () => {
      const pickerClick = vi.spyOn(HTMLInputElement.prototype, 'click');
      mount();

      click('[data-new-start] [data-action="pick-song-file"]');

      expect(pickerClick).toHaveBeenCalledTimes(1);
      expect(pickerClick.mock.contexts[0]).toBe(fileInput());
      expect(fileInput().accept).toBe('audio/mpeg,audio/mp4,audio/wav');
      expect(root.querySelector('[data-sheet-layer]:not([hidden])')).toBeNull();
    });

    it('saves the picked file and opens its Practice without playing, reporting the opened song', async () => {
      const added = createTemplate({ id: 'added', name: 'My Song' });
      const onAddSongFile = vi.fn(async (_file: File) => added);
      const onTogglePlayback = vi.fn();
      const onPracticeTemplateOpened = vi.fn();
      const onPracticeSongOpened = vi.fn();
      mount({ onAddSongFile, onTogglePlayback, onPracticeTemplateOpened, onPracticeSongOpened });

      pickFile(song);

      await vi.waitFor(() => expect(view()).toBe('practice'));
      expect(onAddSongFile).toHaveBeenCalledWith(song);
      expect(element('[data-practice-title]').textContent).toBe('My Song');
      expect(onPracticeTemplateOpened).toHaveBeenCalledWith('added');
      expect(onPracticeSongOpened).toHaveBeenCalledWith('added');
      expect(onTogglePlayback).not.toHaveBeenCalled();
    });

    it('does nothing when the picker is cancelled without a file', () => {
      const onAddSongFile = vi.fn(async () => createTemplate());
      mount({ onAddSongFile });
      const input = fileInput();

      Object.defineProperty(input, 'files', { value: [], configurable: true });
      input.dispatchEvent(new Event('change', { bubbles: true }));

      expect(onAddSongFile).not.toHaveBeenCalled();
      expect(view()).toBe('home');
      expect(homeMessage()).toBe('');
    });

    it.each([
      ['a file over 50 MB', CatalogCopyError.keyed('source-too-large'), '원곡 파일은 50MB 이하만 사용할 수 있습니다.'],
      ['a file over 10 minutes', CatalogCopyError.keyed('source-too-long'), '원곡 파일은 10분 이하만 사용할 수 있습니다.'],
      ['a file that cannot be decoded', new Error('EncodingError'), '원곡 파일을 이 기기에서 열 수 없습니다.']
    ])('says why %s was not added on Home and stays there', async (_case, error, message) => {
      const onAddSongFile = vi.fn(async () => {
        throw error;
      });
      mount({ onAddSongFile });

      pickFile(song);

      await vi.waitFor(() => expect(homeMessage()).toBe(message));
      expect(view()).toBe('home');
    });

    it('says why a file was not added, and takes presses and back again, when the add throws at once', async () => {
      const onAddSongFile = vi.fn((_file: File): Promise<PracticeTemplate> => {
        throw new Error('EncodingError');
      });
      const onStartFreeSing = vi.fn();
      const app = mount({ onAddSongFile, onStartFreeSing, onListRecordings: async () => [] });

      pickFile(song);

      await vi.waitFor(() => expect(homeMessage()).toBe('원곡 파일을 이 기기에서 열 수 없습니다.'));
      expect(onAddSongFile).toHaveBeenCalledTimes(1);
      expect(root.querySelector('[data-add-song-busy]')).toBeNull();
      expect(Array.from(root.querySelectorAll<HTMLButtonElement>('[data-tab-screen] button, [data-tab-bar] button')).filter((button) => button.disabled)).toEqual([]);
      click('[data-action="open-my-songs"]');
      expect(view()).toBe('my-songs');
      expect(app.handleBack()).toBe('handled');
      expect(view()).toBe('home');
      click('[data-new-start] [data-action="start-free-sing"]');
      expect(onStartFreeSing).toHaveBeenCalledTimes(1);
    });

    it('processes the same file again when it is picked again after a failure', async () => {
      const onAddSongFile = vi.fn(async () => {
        throw CatalogCopyError.keyed('source-too-long');
      });
      mount({ onAddSongFile });

      pickFile(song);
      await vi.waitFor(() => expect(homeMessage()).toBe('원곡 파일은 10분 이하만 사용할 수 있습니다.'));
      // The picker only reports a change for the same file when the input holds no file name any more.
      expect(fileInput().value).toBe('');
      pickFile(song);

      await vi.waitFor(() => expect(onAddSongFile).toHaveBeenCalledTimes(2));
      await vi.waitFor(() => expect(homeMessage()).toBe('원곡 파일은 10분 이하만 사용할 수 있습니다.'));
    });

    it('still opens the saved song and says the list could not be refreshed when the list refresh failed', async () => {
      const added = createTemplate({ id: 'added', name: 'My Song' });
      const stale: SavedWithStaleList = { template: added, listRefresh: 'list-refresh-failed' };
      const onPracticeTemplateOpened = vi.fn();
      mount({ onAddSongFile: async () => stale, onPracticeTemplateOpened, onLeavePractice: async () => true });

      pickFile(song);

      await vi.waitFor(() => expect(view()).toBe('practice'));
      expect(element('[data-practice-title]').textContent).toBe('My Song');
      expect(onPracticeTemplateOpened).toHaveBeenCalledWith('added');
      expect(element('[data-practice-failure]').textContent).toBe('곡을 추가했지만 목록을 새로 고치지 못했어요');
      click('[data-action="open-library"]');
      await vi.waitFor(() => expect(view()).toBe('home'));
      // The app lists the saved song itself.
      expect(root.querySelector('[data-recent-songs] [data-action="open-template"][data-template-id="added"]')).not.toBeNull();
    });

    it('opens nothing when a newer open superseded the add', async () => {
      mount({ onAddSongFile: async () => null });

      pickFile(song);
      await settle();

      expect(view()).toBe('home');
      expect(homeMessage()).toBe('');
    });

    describe('while the song is being prepared', () => {
      async function startBusyAdd(options: RenderAppOptions = {}) {
        const pending = createDeferred<PracticeTemplate | null>();
        const onAddSongFile = vi.fn(() => pending.promise);
        const onOpenTemplate = vi.fn(async () => createTemplate());
        const onStartFreeSing = vi.fn();
        const onExitRequested = vi.fn();
        const app = mount({ lastPracticeTemplateId: 'song-1', onAddSongFile, onOpenTemplate, onStartFreeSing, onExitRequested, onListRecordings: async () => [], ...options });
        app.setTemplates([createTemplate()]);
        pickFile(song);
        await vi.waitFor(() => expect(root.querySelector('[data-add-song-busy]')).not.toBeNull());
        return { app, pending, onAddSongFile, onOpenTemplate, onStartFreeSing, onExitRequested };
      }

      it('shows that the song is being prepared', async () => {
        await startBusyAdd();

        expect(homeMessage()).toBe('곡 준비 중…');
        expect(element('[data-new-start] [data-action="pick-song-file"]').getAttribute('aria-busy')).toBe('true');
      });

      it('takes no tab, tile, recent row, resume or settings press, and no second file', async () => {
        const { onAddSongFile, onOpenTemplate, onStartFreeSing } = await startBusyAdd();
        const pickerClick = vi.spyOn(HTMLInputElement.prototype, 'click');

        for (const selector of [
          '[data-action="open-my-songs"]',
          '[data-action="pick-song-file"]',
          '[data-action="open-warmup-program"]',
          '[data-action="start-free-sing"]',
          '[data-action="open-template"][data-template-id="song-1"]',
          '[data-action="resume-practice"]',
          '[data-action="open-settings"]'
        ]) {
          expect(element(selector).disabled, selector).toBe(true);
          element(selector).dispatchEvent(new MouseEvent('click', { bubbles: true }));
          expect(view(), selector).toBe('home');
        }
        pickFile(song);
        await settle();

        expect(pickerClick).not.toHaveBeenCalled();
        expect(onAddSongFile).toHaveBeenCalledTimes(1);
        expect(onOpenTemplate).not.toHaveBeenCalled();
        expect(onStartFreeSing).not.toHaveBeenCalled();
      });

      it('ignores back, and does not send the app to the background', async () => {
        const { app, onExitRequested } = await startBusyAdd();

        expect(app.handleBack()).toBe('handled');
        back();

        expect(view()).toBe('home');
        expect(onExitRequested).not.toHaveBeenCalled();
      });

      it('takes presses again and opens the song once it is ready', async () => {
        const { pending } = await startBusyAdd();

        pending.resolve(createTemplate({ id: 'added', name: 'My Song' }));

        await vi.waitFor(() => expect(view()).toBe('practice'));
        expect(root.querySelector('[data-add-song-busy]')).toBeNull();
      });

      it('takes presses again after a failure', async () => {
        const { pending } = await startBusyAdd();

        pending.reject(CatalogCopyError.keyed('source-too-large'));

        await vi.waitFor(() => expect(homeMessage()).toBe('원곡 파일은 50MB 이하만 사용할 수 있습니다.'));
        expect(root.querySelector('[data-add-song-busy]')).toBeNull();
        expect(element('[data-action="open-my-songs"]').disabled).toBe(false);
        click('[data-action="open-my-songs"]');
        expect(view()).toBe('my-songs');
      });
    });
  });

  // Redesign 2026-11 §6 R4: the tile opens the warm-up program S9, not a Practice page.
  describe('the warm-up program tile', () => {
    it.each(LOCALES)('opens the program in %s without a template, a song or a Practice visit', (locale) => {
      const onPracticeTemplateOpened = vi.fn();
      const onPracticeSongOpened = vi.fn();
      mount({ locale, languagePreference: locale, onPracticeTemplateOpened, onPracticeSongOpened });

      click('[data-action="open-warmup-program"]');

      expect(view()).toBe('warmup-program');
      expect(root.querySelector('[data-warmup-program]')).not.toBeNull();
      expect(root.querySelector('[data-practice-title]')).toBeNull();
      expect(onPracticeTemplateOpened).not.toHaveBeenCalled();
      expect(onPracticeSongOpened).not.toHaveBeenCalled();
    });

    it('no longer has the tile that made the built-in warm-up', () => {
      mount();

      expect(root.querySelector('[data-action="start-builtin-warmup"]')).toBeNull();
    });
  });

  describe('free sing', () => {
    it.each(LOCALES)('opens with one tap a practice screen without a song in %s: the end button and its title, no media area, the lane and only record and settings', (locale) => {
      const onStartFreeSing = vi.fn();
      const onPracticeTemplateOpened = vi.fn();
      const onPracticeSongOpened = vi.fn();
      mount({ locale, languagePreference: locale, onStartFreeSing, onPracticeTemplateOpened, onPracticeSongOpened });

      click('[data-action="start-free-sing"]');

      expect(view()).toBe('practice');
      expect(onStartFreeSing).toHaveBeenCalledTimes(1);
      expect(element('[data-practice-screen]').dataset.practiceKind).toBe('free');
      expect(element('.practice-header [data-action="open-library"]')).not.toBeNull();
      expect(element('[data-practice-title]').textContent).toBe(FREE_SING_TITLES[locale]);
      expect(root.querySelector('[data-practice-media]')).toBeNull();
      expect(root.querySelector('[data-practice-lane]')).not.toBeNull();
      expect(Array.from(root.querySelectorAll<HTMLElement>('[data-practice-transport] button')).map((button) => button.dataset.action)).toEqual(['toggle-recording', 'open-practice-settings']);
      expect(onPracticeTemplateOpened).not.toHaveBeenCalled();
      expect(onPracticeSongOpened).not.toHaveBeenCalled();
    });

    it('shows my note as soon as the microphone hears it, with no target and no verdict', async () => {
      const app = mount({ onStartFreeSing: () => undefined, onStartPitchMonitor: async () => undefined });

      click('[data-action="start-free-sing"]');
      await vi.waitFor(() => expect(root.querySelector('[data-microphone-gate]')).toBeNull());
      app.setLivePitch({ note: 'A3', cents: 0, confidence: 0.9, voiced: true, timestampMs: 1 });

      expect(element('[data-live-note]').textContent).toBe('1옥 라 · A3');
      expect(element('[data-live-status]').textContent).toBe('');
      expect(root.querySelector('[data-reference-curve]')).toBeNull();
      expect(root.querySelector('[data-reference-estimate-badge]')).toBeNull();
    });

    it('offers in its settings only the reference display, the graph range and the recording mode', () => {
      mount({ onStartFreeSing: () => undefined });

      click('[data-action="start-free-sing"]');
      click('[data-action="open-practice-settings"]');

      expect(Array.from(root.querySelectorAll<HTMLElement>('[data-sheet="practice-settings"] [data-sheet-row]')).map((row) => row.dataset.sheetRow)).toEqual(['reference', 'graph-range', 'recording-mode']);
    });

    // Redesign §4 R1-4 그냥 불러 보기: free sing does not change the last practice song.
    it('keeps the resume card on the last practice song after a free sing', async () => {
      const app = mount({ lastPracticeTemplateId: 'song-1', onStartFreeSing: () => undefined, onLeavePractice: async () => true });
      app.setTemplates([createTemplate()]);
      expect(element('[data-resume-card] [data-resume-name]').textContent).toBe('Chorus');

      click('[data-action="start-free-sing"]');
      click('[data-action="open-library"]');
      await vi.waitFor(() => expect(view()).toBe('home'));

      expect(element('[data-resume-card] [data-resume-name]').textContent).toBe('Chorus');
      expect(element('[data-resume-card] [data-action="resume-practice"]')).not.toBeNull();
    });

    it('shows a song opened afterwards as that song again', async () => {
      mount({ onStartFreeSing: () => undefined, onOpenTemplate: async () => createTemplate(), onLeavePractice: async () => true });
      apps[0]?.setTemplates([createTemplate()]);
      click('[data-action="start-free-sing"]');
      click('[data-action="open-library"]');
      await vi.waitFor(() => expect(view()).toBe('home'));

      click('[data-action="open-template"][data-template-id="song-1"]');

      await vi.waitFor(() => expect(view()).toBe('practice'));
      expect(element('[data-practice-screen]').dataset.practiceKind).toBe('song');
      expect(element('[data-practice-title]').textContent).toBe('Chorus');
      expect(root.querySelector('[data-practice-media]')).not.toBeNull();
    });
  });

  describe('back and the screen a view returns to', () => {
    it('goes from My songs to Home, and from Home to the background', () => {
      const onExitRequested = vi.fn();
      const app = mount({ onExitRequested, onListRecordings: async () => [] });

      click('[data-action="open-my-songs"]');
      expect(app.handleBack()).toBe('handled');
      expect(view()).toBe('home');

      expect(app.handleBack()).toBe('exit');
      back();
      expect(onExitRequested).toHaveBeenCalledTimes(1);
      expect(view()).toBe('home');
    });

    it('returns from Practice to the tab it was opened from, by back and by the end button', async () => {
      const warmup = createWarmup({ id: 'user-warmup', name: 'Scale' });
      const app = mount({ onOpenTemplate: async (templateId) => (templateId === 'user-warmup' ? warmup : createTemplate()), onLeavePractice: async () => true, onListRecordings: async () => [] });
      app.setTemplates([createTemplate(), warmup]);

      click('[data-action="open-my-songs"]');
      click('[data-warmup-group] [data-action="open-template"][data-template-id="user-warmup"]');
      await vi.waitFor(() => expect(view()).toBe('practice'));
      back();
      await vi.waitFor(() => expect(view()).toBe('my-songs'));

      click('[data-action="open-home"]');
      click('[data-action="open-template"][data-template-id="song-1"]');
      await vi.waitFor(() => expect(view()).toBe('practice'));
      click('[data-action="open-library"]');
      await vi.waitFor(() => expect(view()).toBe('home'));
    });

    it('returns from free sing to Home', async () => {
      mount({ onStartFreeSing: () => undefined, onLeavePractice: async () => true });

      click('[data-action="start-free-sing"]');
      back();

      await vi.waitFor(() => expect(view()).toBe('home'));
    });

    it('returns from Settings to Home', () => {
      const app = mount();

      click('[data-action="open-settings"]');
      expect(app.handleBack()).toBe('handled');

      expect(view()).toBe('home');
    });

    it('returns from the result of a recording to the tab Practice was opened from', async () => {
      const warmup = createWarmup({ id: 'user-warmup', name: 'Scale' });
      const app = mount({ onOpenTemplate: async () => warmup, onListRecordings: async () => [] });
      app.setTemplates([createTemplate(), warmup]);
      click('[data-action="open-my-songs"]');
      click('[data-warmup-group] [data-action="open-template"]');
      await vi.waitFor(() => expect(view()).toBe('practice'));

      app.showRecording(createRecording({ templateId: 'user-warmup' }));
      expect(view()).toBe('result-audio');
      expect(element('.notebook-header .button').textContent).toBe('내 곡');
      back();

      expect(view()).toBe('my-songs');
    });

    it('returns from the result of a free sing recording to Home', () => {
      const app = mount({ onStartFreeSing: () => undefined });
      click('[data-action="start-free-sing"]');

      app.showRecording(createRecording({ templateId: null }));
      expect(element('.notebook-header .button').textContent).toBe('홈');
      click('[data-action="open-library"]');

      expect(view()).toBe('home');
    });

    it('returns from the result of a take opened in My songs to My songs', async () => {
      const app = mount({ onListRecordings: async () => [createSummary()], onOpenSavedRecording: async () => createRecording() });
      app.setTemplates([createTemplate()]);
      click('[data-action="open-my-songs"]');
      click('[data-action="toggle-song-row"]');
      await vi.waitFor(() => expect(root.querySelector('[data-action="open-take"]')).not.toBeNull());

      click('[data-action="open-take"]');
      await vi.waitFor(() => expect(view()).toBe('result-audio'));
      back();

      expect(view()).toBe('my-songs');
    });
  });

  // Redesign 2026-11 §7 "R2-1 구현 기준" 진입, 내 곡과 홈 and §8: Home's first tile opens the add-song sheet at the link
  // row, a YouTube song is badged without a key, and a Home that shows a YouTube title has no banner.
  describe('YouTube songs on Home (redesign §7 R2-1, §8)', () => {
    const youtubeSong = (id: string, overrides: Partial<PracticeTemplate> = {}): PracticeTemplate => createTemplate({
      id,
      name: `Video ${id}`,
      source: { kind: 'youtube', videoId: 'dQw4w9WgXcQ', title: `Video ${id}`, durationSec: 200, blobKey: null },
      ...overrides
    });

    it('starts the new start rows with the YouTube link, which opens the add-song sheet with the focus in the link field', () => {
      const overlay: boolean[] = [];
      mount({ onOverlayOpenChange: (open) => overlay.push(open) });

      // Redesign §12-2: four rows in one list, no tiles.
      expect(root.querySelectorAll('[data-new-start] .start-tile')).toHaveLength(0);
      expect(Array.from(root.querySelectorAll<HTMLElement>('[data-new-start] .start-row')).map((row) => [row.dataset.action, row.textContent?.trim()])).toEqual([
        ['open-youtube-link-sheet', 'YouTube 링크'],
        ['pick-song-file', '내 파일'],
        ['open-warmup-program', '목 풀기'],
        ['start-free-sing', '그냥 불러 보기']
      ]);
      click('[data-action="open-youtube-link-sheet"]');

      expect(element<HTMLElement>('[data-sheet-layer="add-song"]').hidden).toBe(false);
      expect(document.activeElement).toBe(element('[data-sheet="add-song"] input[name="youtube-link"]'));
      expect(element<HTMLElement>('[data-home-screen]').hasAttribute('inert')).toBe(true);
      expect(overlay).toEqual([true]);
      // Home keeps one file input, beside its file tile.
      expect(root.querySelectorAll('input[data-song-file-input]')).toHaveLength(1);
      back();
      // Home renders the sheet only while it is open.
      expect(root.querySelector('[data-sheet-layer="add-song"]')).toBeNull();
      expect(view()).toBe('home');
      expect(overlay).toEqual([true, false]);
    });

    it('keeps a link being typed on Home, with its focus, through a redraw behind the sheet', () => {
      const app = mount();
      click('[data-action="open-youtube-link-sheet"]');
      const input = element<HTMLInputElement>('[data-sheet="add-song"] input[name="youtube-link"]');
      input.value = 'https://youtu.be/dQw';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.setSelectionRange(5, 5);

      app.setTemplates([createTemplate()]);

      const redrawn = element<HTMLInputElement>('[data-sheet="add-song"] input[name="youtube-link"]');
      expect(redrawn).not.toBe(input);
      expect(redrawn.value).toBe('https://youtu.be/dQw');
      expect(document.activeElement).toBe(redrawn);
      expect(redrawn.selectionStart).toBe(5);
    });

    it('badges a recent YouTube song without its key, and sums up the resume card with only a changed tempo', () => {
      const app = mount({ lastPracticeTemplateId: 'yt-1' });
      app.setTemplates([
        youtubeSong('yt-1', { lastPracticedAt: 30, tempoRate: 0.75, sections: [] }),
        createTemplate({ id: 'file', lastPracticedAt: 20, semitoneShift: -2 })
      ]);

      const summaries = Array.from(root.querySelectorAll<HTMLElement>('[data-recent-summary]')).map((summary) => summary.textContent);
      expect(summaries).toEqual(['YouTube · 구간 0개', '파일 · 구간 0개 · 키 −2']);
      expect(element<HTMLElement>('[data-resume-summary]').textContent).toBe('속도 75%');
      app.setTemplates([youtubeSong('yt-1', { lastPracticedAt: 30, tempoRate: 1 })]);
      expect(element<HTMLElement>('[data-resume-summary]').textContent).toBe('');
    });

    // Redesign §7 R2-1 (2026-11-28): a song the player cannot play is no resume card and no recent row.
    it.each(['removed', 'blocked'] as const)('hides the resume card when the last practice song is unplayable (%s), and shows it again once the mark is gone', (reason) => {
      const app = mount({ lastPracticeTemplateId: 'yt-1' });
      app.setTemplates([youtubeSong('yt-1', { lastPracticedAt: 30, source: { kind: 'youtube', videoId: 'dQw4w9WgXcQ', title: 'T', durationSec: 200, blobKey: null, unplayable: reason } })]);

      expect(root.querySelector('[data-resume-card]')).toBeNull();
      expect(root.querySelector('[data-resume-empty]')).not.toBeNull();

      app.setTemplates([youtubeSong('yt-1', { lastPracticedAt: 30 })]);
      expect(element('[data-resume-card] [data-resume-name]').textContent).toBe('Video yt-1');
    });

    it('shows no resume card, and not the next recent song, when the last practice song is unplayable and another song is playable', () => {
      const app = mount({ lastPracticeTemplateId: 'bad' });
      app.setTemplates([
        youtubeSong('bad', { lastPracticedAt: 100, source: { kind: 'youtube', videoId: 'dQw4w9WgXcQ', title: 'T', durationSec: 200, blobKey: null, unplayable: 'blocked' } }),
        createTemplate({ id: 'file', name: 'File', lastPracticedAt: 90 })
      ]);

      expect(root.querySelector('[data-resume-card]')).toBeNull();
      expect(root.querySelector('[data-resume-empty]')).not.toBeNull();
      expect(root.querySelector('[data-recent-songs] [data-template-id="file"]')).not.toBeNull();
    });

    it('leaves an unplayable song out of the recent songs, the next songs fill in, and the song stays in the list it came from', () => {
      const app = mount({ lastPracticeTemplateId: 'file' });
      const unplayable = youtubeSong('bad', { lastPracticedAt: 100, source: { kind: 'youtube', videoId: 'dQw4w9WgXcQ', title: 'T', durationSec: 200, blobKey: null, unplayable: 'blocked' } });
      app.setTemplates([
        unplayable,
        createTemplate({ id: 'file', name: 'File', lastPracticedAt: 90 }),
        youtubeSong('fine', { lastPracticedAt: 80 }),
        createTemplate({ id: 'c', name: 'C', lastPracticedAt: 70 }),
        createTemplate({ id: 'd', name: 'D', lastPracticedAt: 60 })
      ]);

      const rows = Array.from(root.querySelectorAll<HTMLElement>('[data-recent-song] [data-action="open-template"]'));
      expect(rows.map((row) => row.dataset.templateId)).toEqual(['file', 'fine', 'c']);
      expect(element('[data-resume-card] [data-resume-name]').textContent).toBe('File');
    });

    it('reports no YouTube title on Home for an unplayable song that is the resume card or a recent row', () => {
      const shown: boolean[] = [];
      const app = mount({ lastPracticeTemplateId: 'bad', onHomeYouTubeTitleChange: (value) => shown.push(value) });

      app.setTemplates([youtubeSong('bad', { lastPracticedAt: 30, source: { kind: 'youtube', videoId: 'dQw4w9WgXcQ', title: 'T', durationSec: 200, blobKey: null, unplayable: 'removed' } })]);

      expect(shown).toEqual([true, false]);
    });

    it('reports a YouTube title on Home before the list is read, and while the resume card or a recent row shows one', () => {
      const shown: boolean[] = [];
      const app = mount({ lastPracticeTemplateId: 'resume', onHomeYouTubeTitleChange: (value) => shown.push(value) });
      expect(shown).toEqual([true]);
      const files = ['a', 'b', 'c'].map((id, index) => createTemplate({ id, lastPracticedAt: 100 - index }));

      // Only file songs: no YouTube title, the banner may show.
      app.setTemplates([...files, createTemplate({ id: 'resume', lastPracticedAt: 1 })]);
      expect(shown).toEqual([true, false]);
      // A YouTube song fourth in recent order and not the resume card is not on Home.
      app.setTemplates([...files, createTemplate({ id: 'resume', lastPracticedAt: 1 }), youtubeSong('yt-4', { lastPracticedAt: 50 })]);
      expect(shown).toEqual([true, false]);
      // The same song as the resume card only.
      app.setTemplates([...files, youtubeSong('resume', { lastPracticedAt: 1 })]);
      expect(shown).toEqual([true, false, true]);
      // As a recent row only.
      app.setTemplates([files[0] as PracticeTemplate, youtubeSong('yt-2', { lastPracticedAt: 99.5 }), createTemplate({ id: 'resume', lastPracticedAt: 1 })]);
      expect(shown).toEqual([true, false, true]);
      app.setTemplates([...files, createTemplate({ id: 'resume', lastPracticedAt: 1 })]);
      expect(shown).toEqual([true, false, true, false]);
    });

    // Redesign §12-3 (H2b): the well of a recent YouTube song with a valid id carries the video id for the thumbnail.
    it('marks the well of a recent YouTube song with a valid video id, and no other well, the resume card or the start rows', () => {
      const app = mount({ lastPracticeTemplateId: 'yt-1' });
      app.setTemplates([
        youtubeSong('yt-1', { lastPracticedAt: 30, source: { kind: 'youtube', videoId: 'LoveWinsAll', title: 'T', durationSec: 200, blobKey: null } }),
        createTemplate({ id: 'file', lastPracticedAt: 20 }),
        youtubeSong('bad', { lastPracticedAt: 10, source: { kind: 'youtube', videoId: 'not-an-id', title: 'T', durationSec: 200, blobKey: null } })
      ]);

      const wells = Array.from(root.querySelectorAll<HTMLElement>('[data-recent-song] > .song-icon'));
      expect(wells.map((well) => well.dataset.songArtId)).toEqual(['LoveWinsAll', undefined, undefined]);
      expect(wells[0]?.getAttribute('aria-hidden')).toBe('true');
      expect(wells[0]?.classList.contains('song-art')).toBe(true);
      expect(wells[1]?.classList.contains('song-art')).toBe(false);
      expect(wells[2]?.classList.contains('song-art')).toBe(false);
      expect(wells.every((well) => well.querySelector('svg') !== null && well.querySelector('img') === null)).toBe(true);
      expect(root.querySelectorAll('[data-song-art-id]')).toHaveLength(1);
      expect(element('[data-resume-card]').querySelector('[data-song-art-id]')).toBeNull();
      expect(element('[data-new-start]').querySelector('[data-song-art-id]')).toBeNull();
    });

    it('reports no YouTube title for a resume card that could not be read', () => {
      const shown: boolean[] = [];
      const app = mount({ lastPracticeTemplateId: 'yt-1', lastPracticeReadFailed: true, onHomeYouTubeTitleChange: (value) => shown.push(value) });

      app.setTemplates([youtubeSong('yt-1', { lastPracticedAt: 1 }), ...['a', 'b', 'c'].map((id, index) => createTemplate({ id, lastPracticedAt: 100 - index }))]);

      expect(root.querySelector('[data-resume-card]')).toBeNull();
      expect(shown).toEqual([true, false]);
    });
  });
});
