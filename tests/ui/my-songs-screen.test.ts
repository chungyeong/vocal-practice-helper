// @vitest-environment jsdom

import { CatalogCopyError, libraryCopy } from '../../src/i18n/catalog';
import type { LocalRecording, PracticeTemplate, RecordingSummary } from '../../src/storage/local-store';
import { renderApp as renderProductionApp, type LocalPracticeApp, type RenderAppOptions, type SavedWithStaleList } from '../../src/ui/app';

// Redesign 2026-11 §4 "R1-4 구현 기준", My songs (S7) and the add-song sheet (S3): the song rows with their badge and
// summary, one row open at a time with its sections, the whole song, its takes, renaming and deleting, the saved
// warm-ups, the empty state and the failures shown on the screen's own line.

const LOCALES = ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const;
type Locale = (typeof LOCALES)[number];

// The count phrases keep each language's singular and plural (redesign §4 R1-4 내 곡).
// The title line of My songs for 0, 1 and 2 songs, and the section and take counts for 0, 1 and 2.
const COUNTS: Record<Locale, { headings: [string, string, string]; sections: [string, string, string]; takes: [string, string, string] }> = {
  ko: { headings: ['내 곡 0곡 · 최근 연습 순', '내 곡 1곡 · 최근 연습 순', '내 곡 2곡 · 최근 연습 순'], sections: ['구간 0개', '구간 1개', '구간 2개'], takes: ['테이크 0개', '테이크 1개', '테이크 2개'] },
  en: { headings: ['My songs 0 · recent', 'My songs 1 · recent', 'My songs 2 · recent'], sections: ['0 sections', '1 section', '2 sections'], takes: ['0 takes', '1 take', '2 takes'] },
  ja: { headings: ['自分の曲 0曲 · 最近順', '自分の曲 1曲 · 最近順', '自分の曲 2曲 · 最近順'], sections: ['区間0個', '区間1個', '区間2個'], takes: ['テイク0件', 'テイク1件', 'テイク2件'] },
  'zh-CN': { headings: ['我的歌曲 0 首 · 最近练习', '我的歌曲 1 首 · 最近练习', '我的歌曲 2 首 · 最近练习'], sections: ['0 个片段', '1 个片段', '2 个片段'], takes: ['0 条录音/录像', '1 条录音/录像', '2 条录音/录像'] },
  'zh-TW': { headings: ['我的歌曲 0 首 · 最近練習', '我的歌曲 1 首 · 最近練習', '我的歌曲 2 首 · 最近練習'], sections: ['0 個片段', '1 個片段', '2 個片段'], takes: ['0 條錄音/錄影', '1 條錄音/錄影', '2 條錄音/錄影'] },
  es: { headings: ['Canciones 0 · recientes', 'Canciones 1 · recientes', 'Canciones 2 · recientes'], sections: ['0 tramos', '1 tramo', '2 tramos'], takes: ['0 tomas', '1 toma', '2 tomas'] }
};

const DAY_LABELS: Record<Locale, { today: string; yesterday: string; days: string; never: string; unknownTakes: string }> = {
  ko: { today: '오늘', yesterday: '어제', days: '3일 전', never: '연습 전', unknownTakes: '테이크 —' },
  en: { today: 'Today', yesterday: 'Yesterday', days: '3 days ago', never: 'Not practised yet', unknownTakes: '— takes' },
  ja: { today: '今日', yesterday: '昨日', days: '3日前', never: '未練習', unknownTakes: 'テイク—件' },
  'zh-CN': { today: '今天', yesterday: '昨天', days: '3 天前', never: '未练习', unknownTakes: '— 条录音/录像' },
  'zh-TW': { today: '今天', yesterday: '昨天', days: '3 天前', never: '未練習', unknownTakes: '— 條錄音/錄影' },
  es: { today: 'Hoy', yesterday: 'Ayer', days: 'hace 3 días', never: 'Sin practicar', unknownTakes: '— tomas' }
};

const NOW = new Date(2026, 10, 10, 15, 0).getTime();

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
    id: 'user-warmup',
    name: 'Scale',
    type: 'warmup',
    source: { name: 'app-generated-reference', mimeType: 'application/x-vocal-warmup', durationSec: 30, sizeBytes: 0, decodeStatus: 'ready', blobKey: null },
    warmup: { kind: 'scale', root: 'C3', startNote: 'C3', highestNote: 'C4', stepDegrees: 2, direction: 'up-down', bpm: 80, passes: 3 },
    ...overrides
  });
}

function createSummary(overrides: Partial<RecordingSummary> = {}): RecordingSummary {
  return { id: 'take-1', templateId: 'song-1', templateName: 'Chorus', hasVideo: false, durationMs: 65_000, sizeBytes: 10, createdAt: NOW - 60_000, ...overrides };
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

const CHORUS = { id: 'sec-1', name: '후렴', startSec: 95, endSec: 112, memo: '숨 먼저' };
const VERSE = { id: 'sec-2', name: '1절', startSec: 10, endSec: 40, memo: '' };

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

describe('My songs and the add-song sheet (redesign §4 R1-4, S7 and S3)', () => {
  let root: HTMLDivElement;
  let apps: LocalPracticeApp[] = [];

  beforeEach(() => {
    root = document.createElement('div');
    document.body.append(root);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:take'), revokeObjectURL: vi.fn() });
    vi.stubGlobal('scrollTo', vi.fn());
  });

  afterEach(() => {
    apps.forEach((app) => app.destroy());
    apps = [];
    root.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function mount(options: RenderAppOptions = {}): LocalPracticeApp {
    const app = renderProductionApp(root, { locale: 'ko', languagePreference: 'ko', onStartPitchMonitor: () => undefined, onListRecordings: async () => [], ...options });
    apps.push(app);
    return app;
  }

  async function openMySongs(templates: PracticeTemplate[], options: RenderAppOptions = {}): Promise<LocalPracticeApp> {
    const app = mount(options);
    app.setTemplates(templates);
    click('[data-action="open-my-songs"]');
    await settle();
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
  const row = (templateId: string) => element<HTMLElement>(`[data-song-row="${templateId}"]`);
  const toggle = (templateId: string) => element(`[data-song-row="${templateId}"] [data-action="toggle-song-row"]`).click();
  const message = () => root.querySelector<HTMLElement>('.my-songs-message')?.textContent ?? '';
  const back = () => window.dispatchEvent(new CustomEvent('vocaldrill:back'));
  const type = (input: HTMLInputElement, value: string) => {
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const enter = (input: HTMLInputElement, isComposing = false) => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, isComposing }));

  describe('the header and the song rows', () => {
    it('writes the title line with the count and the order, and the add button', async () => {
      await openMySongs([createTemplate(), createTemplate({ id: 'song-2', name: 'Verse' }), createWarmup()]);

      expect(element('#my-songs-title').textContent).toBe('내 곡 2곡 · 최근 연습 순');
      expect(element('#my-songs-title .tab-title-meta').textContent).toBe('2곡 · 최근 연습 순');
      expect(element('[data-action="open-add-song-sheet"]').getAttribute('aria-label')).toBe('곡 추가');
      expect(element('[data-action="open-add-song-sheet"]').closest('header')?.contains(element('#my-songs-title'))).toBe(true);
    });

    it.each(LOCALES)('keeps the singular and plural of the counts in %s', (locale) => {
      const copy = libraryCopy(locale);

      expect([0, 1, 2].map((count) => copy.sectionCount(count))).toEqual(COUNTS[locale].sections);
      expect([0, 1, 2].map((count) => copy.takeCount(count))).toEqual(COUNTS[locale].takes);
    });

    // Redesign §4 R1-4 내 곡: the count keeps the singular and plural of the language; warm-ups are not counted.
    it.each(LOCALES)('writes the title line in %s for 0, 1 and 2 songs', async (locale) => {
      const songs = [createTemplate(), createTemplate({ id: 'song-2' })];
      const app = await openMySongs([createWarmup()], { locale, languagePreference: locale });
      const headings = [0, 1, 2].map((count) => {
        app.setTemplates([...songs.slice(0, count), createWarmup()]);
        return element('#my-songs-title').textContent;
      });

      expect(headings).toEqual(COUNTS[locale].headings);
    });

    it('lists the songs in recent practice order with the file badge and the sections, takes and recent day', async () => {
      const day = 86_400_000;
      await openMySongs([
        createTemplate({ id: 'never', name: 'Never', createdAt: NOW - 60 * day }),
        createTemplate({ id: 'today', name: 'Today', createdAt: 1, lastPracticedAt: NOW - 3_600_000, sections: [CHORUS] }),
        createTemplate({ id: 'yesterday', name: 'Yesterday', createdAt: 1, lastPracticedAt: NOW - day }),
        createTemplate({ id: 'days', name: 'Days', createdAt: 1, lastPracticedAt: NOW - 3 * day, sections: [CHORUS, VERSE] }),
        createTemplate({ id: 'dated', name: 'Dated', createdAt: 1, lastPracticedAt: new Date(2026, 9, 1, 12).getTime() }),
        createTemplate({ id: 'future', name: 'Future', createdAt: 1, lastPracticedAt: NOW + day * 2 }),
        createWarmup()
      ], { onListRecordings: async () => [createSummary({ id: 'a', templateId: 'today' }), createSummary({ id: 'b', templateId: 'days' }), createSummary({ id: 'c', templateId: 'days' })] });

      const rows = Array.from(root.querySelectorAll<HTMLElement>('[data-song-list] [data-song-row]'));
      expect(rows.map((listed) => listed.dataset.songRow)).toEqual(['future', 'today', 'yesterday', 'days', 'dated', 'never']);
      expect(rows.every((listed) => listed.querySelector('[data-source-badge]')?.textContent === '파일')).toBe(true);
      const dated = new Intl.DateTimeFormat('ko', { year: 'numeric', month: 'short', day: 'numeric' }).format(new Date(2026, 9, 1));
      expect(rows.map((listed) => listed.querySelector('[data-song-summary]')?.textContent)).toEqual([
        '구간 0개 · 테이크 0개 · 오늘',
        '구간 1개 · 테이크 1개 · 오늘',
        '구간 0개 · 테이크 0개 · 어제',
        '구간 2개 · 테이크 2개 · 3일 전',
        `구간 0개 · 테이크 0개 · ${dated}`,
        '구간 0개 · 테이크 0개 · 연습 전'
      ]);
      expect(rows.map((listed) => listed.querySelector('[data-song-name]')?.textContent)).toEqual(['Future', 'Today', 'Yesterday', 'Days', 'Dated', 'Never']);
    });

    it.each(LOCALES)('writes the recent days and an unread take count in %s', async (locale) => {
      const day = 86_400_000;
      await openMySongs([
        createTemplate({ id: 'a', lastPracticedAt: NOW, createdAt: 5 }),
        createTemplate({ id: 'b', lastPracticedAt: NOW - day, createdAt: 4 }),
        createTemplate({ id: 'c', lastPracticedAt: NOW - 3 * day, createdAt: 3 }),
        createTemplate({ id: 'd', createdAt: 2 })
      ], { locale, languagePreference: locale, onListRecordings: async () => {
        throw new Error('read failed');
      } });

      const summaries = Array.from(root.querySelectorAll<HTMLElement>('[data-song-summary]')).map((summary) => summary.textContent ?? '');
      const labels = DAY_LABELS[locale];
      expect(summaries.map((summary) => summary.split(' · ').at(-1))).toEqual([labels.today, labels.yesterday, labels.days, labels.never]);
      expect(summaries.every((summary) => summary.split(' · ')[1] === labels.unknownTakes)).toBe(true);
    });

    // Redesign §7 R2-1 (2026-11-28): an unplayable YouTube song stays in My songs, marked before the row summary.
    it.each(LOCALES)('puts "unplayable" before the summary of a song the player cannot play, in %s', async (locale) => {
      const unplayableLabel: Record<Locale, string> = { ko: '재생 불가', en: "Can't play", ja: '再生不可', 'zh-CN': '无法播放', 'zh-TW': '無法播放', es: 'No se puede reproducir' };
      const youtube = (id: string, unplayable?: 'removed' | 'blocked') => createTemplate({
        id,
        name: id,
        createdAt: id === 'removed' ? 4 : id === 'blocked' ? 3 : id === 'fine' ? 2 : 1,
        source: { kind: 'youtube', videoId: 'dQw4w9WgXcQ', title: '', durationSec: 0, blobKey: null, ...(unplayable ? { unplayable } : {}) }
      });
      await openMySongs([youtube('removed', 'removed'), youtube('blocked', 'blocked'), youtube('fine'), createTemplate({ id: 'file', name: 'file' })], {
        locale,
        languagePreference: locale,
        onListRecordings: async () => []
      });

      const summary = (id: string) => element(`[data-song-row="${id}"] [data-song-summary]`).textContent ?? '';
      const label = unplayableLabel[locale];
      expect(summary('removed').startsWith(`${label} · `)).toBe(true);
      expect(summary('blocked').startsWith(`${label} · `)).toBe(true);
      expect(summary('fine')).not.toContain(label);
      expect(summary('file')).not.toContain(label);
      expect(libraryCopy(locale).unplayable).toBe(label);
      expect(root.querySelector('[data-song-row="removed"] [data-action="toggle-song-row"]')).not.toBeNull();
    });

    // Redesign §12-3 (H2b): the well of a YouTube song row with a valid video id carries the video id for the thumbnail.
    it('marks the well of a YouTube song row with a valid video id, and no well of a file song, an invalid id or a saved warm-up', async () => {
      const youtube = (id: string, videoId: string, createdAt: number) => createTemplate({
        id,
        name: id,
        createdAt,
        source: { kind: 'youtube', videoId, title: '', durationSec: 0, blobKey: null }
      });
      await openMySongs([youtube('valid', 'LoveWinsAll', 4), youtube('short', 'short', 3), youtube('slash', 'dQw4w9WgXc/', 2), createTemplate({ id: 'file', name: 'file', createdAt: 1 }), createWarmup()]);

      const well = (id: string) => element(`[data-song-row="${id}"] .song-icon`);
      expect(well('valid').dataset.songArtId).toBe('LoveWinsAll');
      expect(well('valid').getAttribute('aria-hidden')).toBe('true');
      expect(well('valid').classList.contains('song-art')).toBe(true);
      expect(well('valid').querySelector('svg')).not.toBeNull();
      expect(well('valid').querySelector('img')).toBeNull();
      for (const id of ['short', 'slash', 'file']) {
        expect(well(id).hasAttribute('data-song-art-id'), id).toBe(false);
        expect(well(id).classList.contains('song-art'), id).toBe(false);
      }
      expect(root.querySelectorAll('[data-song-art-id]')).toHaveLength(1);
    });

    it('shows the empty hint and the add button only when there are no songs', async () => {
      await openMySongs([]);

      expect(element('[data-my-songs-empty]').textContent).toBe('아직 곡이 없어요. +를 눌러 곡을 추가하세요.');
      expect(root.querySelector('[data-action="open-add-song-sheet"]')).not.toBeNull();
      expect(root.querySelector('[data-song-list]')).toBeNull();
      expect(root.querySelector('[data-warmup-group]')).toBeNull();
    });
  });

  describe('an open song row', () => {
    it('opens one row at a time', async () => {
      await openMySongs([createTemplate(), createTemplate({ id: 'song-2', name: 'Verse' })]);

      expect(row('song-1').querySelector('[data-song-detail]')).toBeNull();
      toggle('song-1');
      expect(row('song-1').querySelector('[data-song-detail]')).not.toBeNull();
      expect(element('[data-song-row="song-1"] [data-action="toggle-song-row"]').getAttribute('aria-expanded')).toBe('true');

      toggle('song-2');
      expect(row('song-1').querySelector('[data-song-detail]')).toBeNull();
      expect(row('song-2').querySelector('[data-song-detail]')).not.toBeNull();

      toggle('song-2');
      expect(root.querySelector('[data-song-detail]')).toBeNull();
    });

    it('lists the saved sections with their times and memo, the whole song, the takes newest first and the song menu', async () => {
      await openMySongs([createTemplate({ sections: [CHORUS, VERSE] })], {
        onListRecordings: async () => [
          createSummary({ id: 'older', createdAt: NOW - 86_400_000 * 2, durationMs: 30_000 }),
          createSummary({ id: 'newer', createdAt: NOW - 60_000, hasVideo: true, durationMs: 65_000 }),
          createSummary({ id: 'other', templateId: 'song-2' })
        ]
      });

      toggle('song-1');

      const sections = Array.from(row('song-1').querySelectorAll<HTMLElement>('[data-action="open-section"]'));
      expect(sections.map((section) => [section.dataset.sectionId, section.querySelector('[data-section-name]')?.textContent, section.querySelector('[data-section-times]')?.textContent, section.querySelector('[data-section-memo]')?.textContent ?? null])).toEqual([
        ['sec-1', '후렴', '1:35.0–1:52.0', '숨 먼저'],
        ['sec-2', '1절', '0:10.0–0:40.0', null]
      ]);
      expect(element('[data-song-row="song-1"] [data-action="open-whole-song"]').textContent?.trim()).toBe('곡 전체로 연습');
      const takes = Array.from(row('song-1').querySelectorAll<HTMLElement>('[data-action="open-take"]'));
      expect(takes.map((take) => take.dataset.recordingId)).toEqual(['newer', 'older']);
      expect(takes[0]?.textContent).toContain('1:05');
      expect(takes[0]?.textContent).toContain('영상');
      expect(takes[1]?.textContent).toContain('0:30');
      expect(takes[1]?.textContent).toContain('오디오');
      expect(row('song-1').querySelector('[data-action="rename-song"]')?.textContent?.trim()).toBe('이름 바꾸기');
      expect(row('song-1').querySelector('[data-action="request-delete-template"][data-template-id="song-1"]')?.textContent?.trim()).toBe('지우기');
    });

    it('says when a song has no saved sections or takes', async () => {
      await openMySongs([createTemplate()]);

      toggle('song-1');

      expect(row('song-1').querySelector('[data-no-sections]')?.textContent).toBe('저장한 구간이 없어요');
      expect(row('song-1').querySelector('[data-take-empty]')?.textContent).toBe('아직 테이크가 없어요');
    });

    it('opens a section as the current range of the song, reporting the opened song', async () => {
      const onOpenTemplateWithRange = vi.fn(async (templateId: string, segment: PracticeTemplate['segment']) => createTemplate({ id: templateId, segment, sections: [CHORUS] }));
      const onPracticeTemplateOpened = vi.fn();
      const onPracticeSongOpened = vi.fn();
      const onTogglePlayback = vi.fn();
      await openMySongs([createTemplate({ sections: [CHORUS] })], { onOpenTemplateWithRange, onPracticeTemplateOpened, onPracticeSongOpened, onTogglePlayback });
      toggle('song-1');

      click('[data-action="open-section"][data-section-id="sec-1"]');

      await vi.waitFor(() => expect(view()).toBe('practice'));
      expect(onOpenTemplateWithRange).toHaveBeenCalledWith('song-1', { startSec: 95, endSec: 112, sourceDurationSec: 180 });
      expect(onPracticeTemplateOpened).toHaveBeenCalledWith('song-1');
      expect(onPracticeSongOpened).toHaveBeenCalledWith('song-1');
      expect(element('[data-transport-range]').textContent).toBe('1:35.0–1:52.0');
      expect(onTogglePlayback).not.toHaveBeenCalled();
    });

    it('stores a section that covers the whole song as no range', async () => {
      const onOpenTemplateWithRange = vi.fn(async () => createTemplate());
      await openMySongs([createTemplate({ sections: [{ id: 'all', name: '전체', startSec: 0, endSec: 180, memo: '' }] })], { onOpenTemplateWithRange });
      toggle('song-1');

      click('[data-action="open-section"]');

      await vi.waitFor(() => expect(onOpenTemplateWithRange).toHaveBeenCalledWith('song-1', null));
    });

    it('opens the whole song as no range', async () => {
      const onOpenTemplateWithRange = vi.fn(async () => createTemplate());
      await openMySongs([createTemplate({ segment: { startSec: 10, endSec: 20, sourceDurationSec: 180 } })], { onOpenTemplateWithRange });
      toggle('song-1');

      click('[data-action="open-whole-song"]');

      await vi.waitFor(() => expect(view()).toBe('practice'));
      expect(onOpenTemplateWithRange).toHaveBeenCalledWith('song-1', null);
    });

    it.each([
      ['the range save failed', CatalogCopyError.keyed('range-open-save-failed'), '구간을 저장하지 못해 열지 않았어요'],
      ['the open failed', new Error('decode failed'), '저장된 템플릿을 열 수 없습니다. 다시 시도하세요.']
    ])('stays on My songs and says so when %s', async (_case, error, text) => {
      await openMySongs([createTemplate({ sections: [CHORUS] })], { onOpenTemplateWithRange: async () => {
        throw error;
      } });
      toggle('song-1');

      click('[data-action="open-section"]');

      await vi.waitFor(() => expect(message()).toBe(text));
      expect(view()).toBe('my-songs');
      expect(row('song-1').querySelector('[data-song-detail]')).not.toBeNull();
    });

    it('opens a take on its result, which goes back to My songs', async () => {
      const onOpenSavedRecording = vi.fn(async () => createRecording());
      await openMySongs([createTemplate()], { onListRecordings: async () => [createSummary()], onOpenSavedRecording });
      toggle('song-1');

      click('[data-action="open-take"][data-recording-id="take-1"]');

      await vi.waitFor(() => expect(view()).toBe('result-audio'));
      expect(onOpenSavedRecording).toHaveBeenCalledWith('take-1');
      click('[data-action="open-library"]');
      expect(view()).toBe('my-songs');
    });

    it('says on its line that the takes could not be read and shows their count as unknown, not as none', async () => {
      await openMySongs([createTemplate()], { onListRecordings: async () => {
        throw new Error('read failed');
      } });

      expect(message()).toBe('테이크 목록을 불러오지 못했어요');
      expect(element('[data-song-row="song-1"] [data-song-summary]').textContent).toBe('구간 0개 · 테이크 — · 연습 전');
      toggle('song-1');
      expect(row('song-1').querySelector('[data-take-empty]')).toBeNull();
    });

    it('reads the takes again each time My songs is entered', async () => {
      const onListRecordings = vi.fn(async () => [] as RecordingSummary[]);
      await openMySongs([createTemplate()], { onListRecordings });
      click('[data-action="open-home"]');
      click('[data-action="open-my-songs"]');
      await settle();

      expect(onListRecordings).toHaveBeenCalledTimes(2);
    });
  });

  describe('renaming a song', () => {
    async function startRename(options: RenderAppOptions = {}) {
      const onRenameTemplate = vi.fn(async (templateId: string, name: string) => createTemplate({ id: templateId, name }));
      const app = await openMySongs([createTemplate(), createTemplate({ id: 'song-2', name: 'Verse', createdAt: 0 })], { onRenameTemplate, ...options });
      toggle('song-1');
      click('[data-song-row="song-1"] [data-action="rename-song"]');
      const input = element<HTMLInputElement>('[data-song-row="song-1"] input[name="song-name"]');
      return { app, input, onRenameTemplate };
    }

    it('edits the name in the row and saves it trimmed when Enter ends the input', async () => {
      const { input, onRenameTemplate } = await startRename();
      expect(input.value).toBe('Chorus');

      type(input, '  New name  ');
      expect(onRenameTemplate).not.toHaveBeenCalled();
      enter(input);

      await vi.waitFor(() => expect(onRenameTemplate).toHaveBeenCalledWith('song-1', 'New name'));
      await vi.waitFor(() => expect(row('song-1').querySelector('[data-song-name]')?.textContent).toBe('New name'));
      expect(row('song-1').querySelector('input[name="song-name"]')).toBeNull();
    });

    it('takes no Enter of an open composition as the end of the input', async () => {
      const { input, onRenameTemplate } = await startRename();

      type(input, '새 이름');
      enter(input, true);
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, bubbles: true, cancelable: true }));
      await settle();

      expect(onRenameTemplate).not.toHaveBeenCalled();
    });

    it('saves the name when the field loses the focus', async () => {
      const { input, onRenameTemplate } = await startRename();
      input.focus();

      type(input, 'Blurred');
      input.blur();

      await vi.waitFor(() => expect(onRenameTemplate).toHaveBeenCalledWith('song-1', 'Blurred'));
    });

    it('saves a name once when Enter ends the input and the field then loses the focus', async () => {
      const { input, onRenameTemplate } = await startRename();
      input.focus();

      type(input, 'Once');
      enter(input);
      input.dispatchEvent(new FocusEvent('blur'));
      await settle();

      expect(onRenameTemplate).toHaveBeenCalledTimes(1);
      expect(onRenameTemplate).toHaveBeenCalledWith('song-1', 'Once');
    });

    it('saves a name once when its save makes the field lose the focus at once', async () => {
      let field: HTMLInputElement | null = null;
      const onRenameTemplate = vi.fn((templateId: string, name: string) => {
        field?.dispatchEvent(new FocusEvent('blur'));
        return Promise.resolve(createTemplate({ id: templateId, name }));
      });
      const { input } = await startRename({ onRenameTemplate });
      field = input;

      type(input, 'Re-entrant');
      enter(input);
      await settle();

      expect(onRenameTemplate).toHaveBeenCalledTimes(1);
    });

    it('saves the name being typed when My songs is left for another tab', async () => {
      const { input, onRenameTemplate } = await startRename();

      type(input, 'Left behind');
      click('[data-action="open-home"]');

      await vi.waitFor(() => expect(onRenameTemplate).toHaveBeenCalledWith('song-1', 'Left behind'));
      expect(view()).toBe('home');
    });

    it('puts the name back without saving an empty one or the same one', async () => {
      const { input, onRenameTemplate } = await startRename();

      type(input, '   ');
      enter(input);
      await settle();

      expect(onRenameTemplate).not.toHaveBeenCalled();
      expect(row('song-1').querySelector('[data-song-name]')?.textContent).toBe('Chorus');
      click('[data-song-row="song-1"] [data-action="rename-song"]');
      const again = element<HTMLInputElement>('[data-song-row="song-1"] input[name="song-name"]');
      enter(again);
      await settle();
      expect(onRenameTemplate).not.toHaveBeenCalled();
    });

    it('cuts a name to 80 code points when it is saved', async () => {
      const { input, onRenameTemplate } = await startRename();
      const long = '🎵'.repeat(85);

      type(input, long);
      enter(input);

      await vi.waitFor(() => expect(onRenameTemplate).toHaveBeenCalledWith('song-1', '🎵'.repeat(80)));
    });

    it('keeps the open row and the name being typed, its field, focus and caret through a refresh of the list', async () => {
      const { app, input, onRenameTemplate } = await startRename();
      input.focus();
      type(input, '한글 조합');
      input.setSelectionRange(3, 3);
      input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));

      app.setTemplates([createTemplate(), createTemplate({ id: 'song-2', name: 'Verse', createdAt: 0 }), createTemplate({ id: 'song-3', name: 'New', createdAt: 9 })]);

      const kept = element<HTMLInputElement>('[data-song-row="song-1"] input[name="song-name"]');
      expect(kept).toBe(input);
      expect(kept.value).toBe('한글 조합');
      expect(document.activeElement).toBe(kept);
      expect([kept.selectionStart, kept.selectionEnd]).toEqual([3, 3]);
      expect(row('song-1').querySelector('[data-song-detail]')).not.toBeNull();
      expect(root.querySelector('[data-song-row="song-3"]')).not.toBeNull();
      expect(onRenameTemplate).not.toHaveBeenCalled();
    });

    it('says on its line when the name was not saved and shows the old name', async () => {
      const { input } = await startRename({ onRenameTemplate: async () => {
        throw new Error('write failed');
      } });

      type(input, 'Lost');
      enter(input);

      await vi.waitFor(() => expect(message()).toBe('이름을 바꾸지 못했어요'));
      expect(row('song-1').querySelector('[data-song-name]')?.textContent).toBe('Chorus');
    });

    it('says the name was not saved, shows the old name and takes presses and back again when the rename throws at once', async () => {
      const onRenameTemplate = vi.fn((): Promise<PracticeTemplate> => {
        throw new Error('write failed');
      });
      const { app, input } = await startRename({ onRenameTemplate });

      type(input, 'Lost');
      enter(input);

      await vi.waitFor(() => expect(message()).toBe('이름을 바꾸지 못했어요'));
      expect(onRenameTemplate).toHaveBeenCalledTimes(1);
      expect(row('song-1').querySelector('[data-song-name]')?.textContent).toBe('Chorus');
      expect(root.querySelector('input[name="song-name"]')).toBeNull();
      toggle('song-2');
      expect(row('song-2').querySelector('[data-song-detail]')).not.toBeNull();
      expect(app.handleBack()).toBe('handled');
      expect(view()).toBe('home');
    });

    // Redesign §4 R1-4 이름 바꾸기 writes only the name: a rename that resolves with the record as it was before newer
    // range, section, key and tempo saves changes nothing the list shows but the name.
    it('changes only the listed name when the rename resolves with an older record of the song', async () => {
      const current = createTemplate({ segment: { startSec: 50, endSec: 60, sourceDurationSec: 180 }, sections: [CHORUS, VERSE], semitoneShift: -2, tempoRate: 0.9 });
      const older = createTemplate({ name: 'Renamed', segment: null, sections: [], semitoneShift: 0, tempoRate: 1 });
      await openMySongs([current], { lastPracticeTemplateId: 'song-1', onRenameTemplate: async () => older });
      const summary = () => element('[data-song-row="song-1"] [data-song-summary]').textContent;
      const listedSummary = summary();
      toggle('song-1');
      click('[data-song-row="song-1"] [data-action="rename-song"]');
      const input = element<HTMLInputElement>('[data-song-row="song-1"] input[name="song-name"]');

      type(input, 'Renamed');
      enter(input);

      await vi.waitFor(() => expect(row('song-1').querySelector('[data-song-name]')?.textContent).toBe('Renamed'));
      await settle();
      expect(summary()).toBe(listedSummary);
      expect(listedSummary).toContain('구간 2개');
      expect(row('song-1').querySelectorAll('[data-action="open-section"]')).toHaveLength(2);
      click('[data-action="open-home"]');
      expect(view()).toBe('home');
      expect(element('[data-resume-card] [data-resume-name]').textContent).toBe('Renamed');
      expect(element('[data-resume-card] [data-resume-range]').textContent).toBe('0:50.0–1:00.0');
      expect(element('[data-resume-card] [data-resume-summary]').textContent).toBe('키 −2 · 속도 90%');
    });

    it('shows the saved name and says the list could not be refreshed when the refresh failed', async () => {
      const stale: SavedWithStaleList = { template: createTemplate({ name: 'Saved' }), listRefresh: 'list-refresh-failed' };
      const { input } = await startRename({ onRenameTemplate: async () => stale });

      type(input, 'Saved');
      enter(input);

      await vi.waitFor(() => expect(message()).toBe('이름을 바꿨지만 목록을 새로 고치지 못했어요'));
      expect(row('song-1').querySelector('[data-song-name]')?.textContent).toBe('Saved');
    });
  });

  describe('deleting a song', () => {
    it('asks with the confirmation that says the recordings of the song are deleted too, and deletes on confirm', async () => {
      const onDeleteTemplate = vi.fn(async () => undefined);
      await openMySongs([createTemplate()], { onDeleteTemplate });
      toggle('song-1');

      click('[data-song-row="song-1"] [data-action="request-delete-template"]');
      expect(onDeleteTemplate).not.toHaveBeenCalled();
      expect(element('[role="alertdialog"]').textContent).toContain('이 곡의 녹음·녹화도 함께 삭제됩니다.');
      click('[data-action="confirm-delete-template"]');

      await vi.waitFor(() => expect(onDeleteTemplate).toHaveBeenCalledWith('song-1'));
      await vi.waitFor(() => expect(root.querySelector('[data-song-row="song-1"]')).toBeNull());
      expect(view()).toBe('my-songs');
    });

    it('closes only the dialog on back and on a tap outside it, and reports it open and closed', async () => {
      const onDeleteTemplate = vi.fn();
      const onOverlayOpenChange = vi.fn();
      const app = await openMySongs([createTemplate()], { onDeleteTemplate, onOverlayOpenChange });
      toggle('song-1');

      click('[data-song-row="song-1"] [data-action="request-delete-template"]');
      expect(onOverlayOpenChange).toHaveBeenLastCalledWith(true);
      expect(app.handleBack()).toBe('handled');
      expect(root.querySelector('[role="alertdialog"]')).toBeNull();
      expect(view()).toBe('my-songs');
      expect(onOverlayOpenChange).toHaveBeenLastCalledWith(false);

      click('[data-song-row="song-1"] [data-action="request-delete-template"]');
      click('[data-dialog-backdrop]');
      expect(root.querySelector('[role="alertdialog"]')).toBeNull();
      expect(view()).toBe('my-songs');
      expect(onDeleteTemplate).not.toHaveBeenCalled();
    });

    it('says in the dialog when the deletion failed', async () => {
      await openMySongs([createTemplate()], { onDeleteTemplate: async () => {
        throw new Error('delete failed');
      } });
      toggle('song-1');

      click('[data-song-row="song-1"] [data-action="request-delete-template"]');
      click('[data-action="confirm-delete-template"]');

      await vi.waitFor(() => expect(element('[role="alertdialog"] .dialog-message').textContent).toBe('템플릿을 삭제할 수 없습니다.'));
    });

    it('says on its line when the song was deleted but the list could not be refreshed', async () => {
      await openMySongs([createTemplate()], { onDeleteTemplate: async () => 'list-refresh-failed' as const });
      toggle('song-1');

      click('[data-song-row="song-1"] [data-action="request-delete-template"]');
      click('[data-action="confirm-delete-template"]');

      await vi.waitFor(() => expect(message()).toBe('연습을 삭제했지만 목록을 새로 고치지 못했습니다. 앱을 다시 열면 목록이 업데이트됩니다.'));
    });
  });

  describe('the saved warm-ups', () => {
    it('lists the warm-ups made earlier below the songs, without the built-in one', async () => {
      await openMySongs([createTemplate(), createWarmup(), createWarmup({ id: 'builtin-warmup', name: 'stored builtin' })]);

      const group = element<HTMLElement>('[data-warmup-group]');
      expect(row('song-1').compareDocumentPosition(group)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(group.querySelector('h2')?.textContent).toBe('목 풀기');
      expect(Array.from(group.querySelectorAll<HTMLElement>('[data-warmup-row]')).map((listed) => listed.dataset.warmupRow)).toEqual(['user-warmup']);
      expect(group.textContent).toContain('Scale');
      expect(root.querySelector('[data-template-id="builtin-warmup"]')).toBeNull();
      expect(root.textContent).not.toContain('stored builtin');
      expect(root.textContent).not.toContain('기본 목 풀기');
    });

    it('opens a warm-up made earlier in Practice', async () => {
      const onOpenTemplate = vi.fn(async () => createWarmup());
      await openMySongs([createTemplate(), createWarmup()], { onOpenTemplate });

      click('[data-warmup-row="user-warmup"] [data-action="open-template"]');

      await vi.waitFor(() => expect(view()).toBe('practice'));
      expect(onOpenTemplate).toHaveBeenCalledWith('user-warmup');
    });

    it('deletes a warm-up made earlier after the confirmation', async () => {
      const onDeleteTemplate = vi.fn(async () => undefined);
      await openMySongs([createTemplate(), createWarmup()], { onDeleteTemplate });

      click('[data-warmup-row="user-warmup"] [data-action="request-delete-template"]');
      expect(onDeleteTemplate).not.toHaveBeenCalled();
      click('[data-action="confirm-delete-template"]');

      await vi.waitFor(() => expect(onDeleteTemplate).toHaveBeenCalledWith('user-warmup'));
      await vi.waitFor(() => expect(root.querySelector('[data-warmup-group]')).toBeNull());
    });

    it('stays reachable below the empty hint when there are no songs', async () => {
      await openMySongs([createWarmup()]);

      expect(root.querySelector('[data-my-songs-empty]')).not.toBeNull();
      expect(root.querySelector('[data-warmup-row="user-warmup"] [data-action="open-template"]')).not.toBeNull();
    });

    it('shows Korean names the student stored as they are in another locale', async () => {
      await openMySongs([createTemplate({ name: '새 노래 연습' }), createWarmup({ name: '피아노 스케일 · C3–C4 · 2도 · 왕복' })], { locale: 'en', languagePreference: 'en' });

      expect(element<HTMLElement>('[data-song-row="song-1"] [data-song-name]').textContent).toBe('새 노래 연습');
      expect(element<HTMLElement>('[data-warmup-row="user-warmup"] [data-action="open-template"]').textContent).toBe('피아노 스케일 · C3–C4 · 2도 · 왕복');
      expect(root.textContent).not.toContain('New song practice');
    });

    it('is hidden when only the built-in warm-up is saved', async () => {
      await openMySongs([createTemplate(), createWarmup({ id: 'builtin-warmup' })]);

      expect(root.querySelector('[data-warmup-group]')).toBeNull();
    });
  });

  describe('the add-song sheet', () => {
    const song = new File(['local audio'], 'Song.wav', { type: 'audio/wav' });
    const pickFile = () => {
      const input = element<HTMLInputElement>('input[type="file"][data-song-file-input]');
      Object.defineProperty(input, 'files', { value: [song], configurable: true });
      input.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const sheetLayer = () => element<HTMLElement>('[data-sheet-layer="add-song"]');

    // Redesign §7 R2-1 진입: the sheet has the YouTube link row, with the karaoke channel hint under it, and the file row.
    it('opens from the add button with the link row and the file row, over an inert screen and tab bar', async () => {
      await openMySongs([createTemplate()]);

      expect(sheetLayer().hidden).toBe(true);
      click('[data-action="open-add-song-sheet"]');

      expect(sheetLayer().hidden).toBe(false);
      expect(element('[data-sheet="add-song"]').getAttribute('role')).toBe('dialog');
      expect(element('#sheet-title-add-song').textContent).toBe('곡 추가');
      expect(Array.from(root.querySelectorAll<HTMLElement>('[data-sheet="add-song"] .sheet-body button')).map((button) => button.dataset.action)).toEqual(['open-youtube-link', 'open-mr-catalog', 'pick-song-file']);
      expect(element<HTMLInputElement>('[data-sheet="add-song"] input[name="youtube-link"]').placeholder).toBe('링크를 붙여넣으세요');
      expect(element('[data-sheet="add-song"] [data-karaoke-hint]').textContent).toBe('노래방 공식 채널 영상은 대부분 다른 앱에서 재생이 막혀 있어요');
      expect(element('[data-sheet="add-song"] [data-action="pick-song-file"]').textContent?.trim()).toBe('내 파일 고르기');
      expect(element<HTMLElement>('[data-my-songs-screen]').hasAttribute('inert')).toBe(true);
      expect(element<HTMLElement>('[data-tab-bar]').hasAttribute('inert')).toBe(true);
    });

    it('opens the file picker from the file row and adds the song like the Home tile', async () => {
      const pickerClick = vi.spyOn(HTMLInputElement.prototype, 'click');
      const onAddSongFile = vi.fn(async () => createTemplate({ id: 'added', name: 'Song' }));
      const onPracticeTemplateOpened = vi.fn();
      await openMySongs([], { onAddSongFile, onPracticeTemplateOpened });
      click('[data-action="open-add-song-sheet"]');

      click('[data-sheet="add-song"] [data-action="pick-song-file"]');
      expect(pickerClick).toHaveBeenCalledTimes(1);
      pickFile();

      await vi.waitFor(() => expect(view()).toBe('practice'));
      expect(onAddSongFile).toHaveBeenCalledWith(song);
      expect(onPracticeTemplateOpened).toHaveBeenCalledWith('added');
      expect(root.querySelector('[data-sheet-layer="add-song"]')).toBeNull();
    });

    it('says in the sheet why the file was not added', async () => {
      await openMySongs([], { onAddSongFile: async () => {
        throw CatalogCopyError.keyed('source-too-large');
      } });
      click('[data-action="open-add-song-sheet"]');

      pickFile();

      await vi.waitFor(() => expect(element('[data-add-song-message]').textContent).toBe('원곡 파일은 50MB 이하만 사용할 수 있습니다.'));
      expect(sheetLayer().hidden).toBe(false);
      expect(view()).toBe('my-songs');
    });

    it('closes on back, on a tap outside it and on its close button', async () => {
      const app = await openMySongs([]);

      click('[data-action="open-add-song-sheet"]');
      expect(app.handleBack()).toBe('handled');
      expect(sheetLayer().hidden).toBe(true);
      expect(view()).toBe('my-songs');

      click('[data-action="open-add-song-sheet"]');
      click('[data-sheet-layer="add-song"] .sheet-backdrop');
      expect(sheetLayer().hidden).toBe(true);

      click('[data-action="open-add-song-sheet"]');
      click('[data-sheet="add-song"] [data-action="close-sheet"]');
      expect(sheetLayer().hidden).toBe(true);
    });

    it('while the song is prepared, takes no tab, row, add, close or back press', async () => {
      const pending = createDeferred<PracticeTemplate | null>();
      const onExitRequested = vi.fn();
      const app = await openMySongs([createTemplate(), createWarmup()], { onAddSongFile: () => pending.promise, onExitRequested });
      click('[data-action="open-add-song-sheet"]');
      pickFile();
      await vi.waitFor(() => expect(root.querySelector('[data-add-song-busy]')).not.toBeNull());
      expect(element('[data-add-song-message]').textContent).toBe('곡 준비 중…');

      for (const selector of ['[data-action="open-home"]', '[data-action="toggle-song-row"]', '[data-warmup-row] [data-action="open-template"]', '[data-action="open-add-song-sheet"]', '[data-sheet="add-song"] [data-action="close-sheet"]', '[data-sheet="add-song"] [data-action="pick-song-file"]']) {
        element(selector).dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(view(), selector).toBe('my-songs');
        expect(sheetLayer().hidden, selector).toBe(false);
      }
      expect(app.handleBack()).toBe('handled');
      back();
      expect(sheetLayer().hidden).toBe(false);
      expect(view()).toBe('my-songs');
      expect(onExitRequested).not.toHaveBeenCalled();
      expect(root.querySelector('[data-song-detail]')).toBeNull();

      pending.resolve(createTemplate({ id: 'added' }));
      await vi.waitFor(() => expect(view()).toBe('practice'));
    });
  });

  // Redesign 2026-11 §7 "R2-1 구현 기준" 진입: the sheet's link row opens the video of a pasted link, says in place why a
  // link opens none, adds one song however often it is tapped, and offers the copied video when the clipboard holds one.
  describe('the YouTube link row of the add-song sheet (redesign §7 R2-1)', () => {
    const VIDEO = 'dQw4w9WgXcQ';
    const youtubeSong = (id = 'yt-1', videoId = VIDEO): PracticeTemplate => createTemplate({
      id,
      name: 'YouTube 영상',
      source: { kind: 'youtube', videoId, title: '', durationSec: 0, blobKey: null }
    });
    const linkInput = () => element<HTMLInputElement>('[data-sheet="add-song"] input[name="youtube-link"]');
    const linkMessage = () => element<HTMLElement>('[data-youtube-link-message]').textContent;

    async function openSheet(options: RenderAppOptions = {}) {
      const app = await openMySongs([createTemplate()], options);
      click('[data-action="open-add-song-sheet"]');
      await settle();
      return app;
    }

    it('opens the video of a link pasted with its share text, and opens Practice on the song', async () => {
      const onAddYouTubeSong = vi.fn(async (videoId: string) => youtubeSong('yt-1', videoId));
      const onPracticeTemplateOpened = vi.fn();
      await openSheet({ onAddYouTubeSong, onPracticeTemplateOpened });

      type(linkInput(), `Listen to this! https://youtu.be/${VIDEO}?si=abc  `);
      click('[data-action="open-youtube-link"]');

      await vi.waitFor(() => expect(view()).toBe('practice'));
      expect(onAddYouTubeSong).toHaveBeenCalledExactlyOnceWith(VIDEO);
      expect(onPracticeTemplateOpened).toHaveBeenCalledWith('yt-1');
    });

    it('opens the link with Enter, but not while a composition picks its syllable', async () => {
      const onAddYouTubeSong = vi.fn(async () => youtubeSong());
      await openSheet({ onAddYouTubeSong });
      type(linkInput(), `https://www.youtube.com/watch?v=${VIDEO}`);

      enter(linkInput(), true);
      expect(onAddYouTubeSong).not.toHaveBeenCalled();
      enter(linkInput());

      await vi.waitFor(() => expect(view()).toBe('practice'));
      expect(onAddYouTubeSong).toHaveBeenCalledExactlyOnceWith(VIDEO);
    });

    it.each([
      ['', '링크를 붙여넣어 주세요'],
      ['https://www.youtube.com.evil.example/watch?v=dQw4w9WgXcQ', 'YouTube 영상 링크가 아니에요'],
      ['https://www.youtube.com/playlist?list=PL1234567890', '재생목록 말고 영상 링크를 붙여넣어 주세요'],
      ['https://youtu.be/dQw4w9WgXc', '링크에서 영상을 찾지 못했어요']
    ])('says in place why %j opens no video, and adds nothing', async (link, reason) => {
      const onAddYouTubeSong = vi.fn(async () => youtubeSong());
      await openSheet({ onAddYouTubeSong });

      type(linkInput(), link);
      click('[data-action="open-youtube-link"]');
      await settle();

      expect(linkMessage()).toBe(reason);
      expect(onAddYouTubeSong).not.toHaveBeenCalled();
      expect(view()).toBe('my-songs');
      expect(element<HTMLElement>('[data-sheet-layer="add-song"]').hidden).toBe(false);
      // The link stays to be corrected.
      expect(linkInput().value).toBe(link);
    });

    it('adds one song however often Open is tapped while it is prepared, and takes no other press meanwhile', async () => {
      const pending = createDeferred<PracticeTemplate>();
      const onAddYouTubeSong = vi.fn(() => pending.promise);
      await openSheet({ onAddYouTubeSong });
      type(linkInput(), `https://youtu.be/${VIDEO}`);

      click('[data-action="open-youtube-link"]');
      click('[data-action="open-youtube-link"]');
      enter(linkInput());
      expect(element<HTMLElement>('[data-add-song-message]').textContent).toBe('곡 준비 중…');
      expect(element<HTMLButtonElement>('[data-action="open-youtube-link"]').disabled).toBe(true);
      back();
      expect(element<HTMLElement>('[data-sheet-layer="add-song"]').hidden).toBe(false);

      pending.resolve(youtubeSong());
      await vi.waitFor(() => expect(view()).toBe('practice'));
      expect(onAddYouTubeSong).toHaveBeenCalledOnce();
    });

    it('says in the sheet that the song could not be added, and takes the link again', async () => {
      const onAddYouTubeSong = vi.fn().mockRejectedValueOnce(new Error('IndexedDB internal detail')).mockResolvedValueOnce(youtubeSong());
      await openSheet({ onAddYouTubeSong });
      type(linkInput(), `https://youtu.be/${VIDEO}`);

      click('[data-action="open-youtube-link"]');
      await vi.waitFor(() => expect(element<HTMLElement>('[data-add-song-message]').textContent).toBe('곡을 추가하지 못했어요. 다시 시도하세요.'));
      expect(view()).toBe('my-songs');
      click('[data-action="open-youtube-link"]');

      await vi.waitFor(() => expect(view()).toBe('practice'));
      expect(onAddYouTubeSong).toHaveBeenCalledTimes(2);
    });

    it('offers the copied video in one tap when the clipboard holds a video link, read once each time the sheet opens', async () => {
      const onReadClipboardText = vi.fn(async () => `https://m.youtube.com/watch?v=${VIDEO}&t=42`);
      const onAddYouTubeSong = vi.fn(async () => youtubeSong());
      await openMySongs([createTemplate()], { onReadClipboardText, onAddYouTubeSong });

      click('[data-action="open-add-song-sheet"]');
      await settle();
      expect(element('[data-action="open-copied-youtube-link"]').textContent).toBe('복사한 영상 열기');
      // Typing in the link field and a redraw keep the one copied open.
      type(linkInput(), 'abc');
      expect(root.querySelectorAll('[data-action="open-copied-youtube-link"]')).toHaveLength(1);
      expect(onReadClipboardText).toHaveBeenCalledOnce();
      click('[data-sheet="add-song"] [data-action="close-sheet"]');
      click('[data-action="open-add-song-sheet"]');
      await settle();
      expect(onReadClipboardText).toHaveBeenCalledTimes(2);
      click('[data-action="open-copied-youtube-link"]');

      await vi.waitFor(() => expect(view()).toBe('practice'));
      expect(onAddYouTubeSong).toHaveBeenCalledExactlyOnceWith(VIDEO);
    });

    it.each([
      ['a link of another site', async () => 'https://example.com/watch?v=dQw4w9WgXcQ'],
      ['nothing readable', async () => null],
      ['a failed read', async () => {
        throw new Error('NotAllowedError');
      }]
    ])('offers no copied video for %s', async (_case, onReadClipboardText) => {
      await openSheet({ onReadClipboardText });

      expect(root.querySelector('[data-action="open-copied-youtube-link"]')).toBeNull();
      expect(element<HTMLElement>('[data-sheet-layer="add-song"]').hidden).toBe(false);
    });

    it('shows no copied video when the clipboard answers after the sheet closed', async () => {
      const read = createDeferred<string | null>();
      await openMySongs([createTemplate()], { onReadClipboardText: () => read.promise });
      click('[data-action="open-add-song-sheet"]');
      click('[data-sheet="add-song"] [data-action="close-sheet"]');

      read.resolve(`https://youtu.be/${VIDEO}`);
      await settle();
      click('[data-action="open-add-song-sheet"]');

      expect(root.querySelector('[data-action="open-copied-youtube-link"]')).toBeNull();
    });

    it('shows no copied video for the read of an earlier open that answers after the sheet opened again', async () => {
      const reads: Array<(text: string | null) => void> = [];
      await openMySongs([createTemplate()], { onReadClipboardText: () => new Promise((resolve) => reads.push(resolve)) });
      click('[data-action="open-add-song-sheet"]');
      click('[data-sheet="add-song"] [data-action="close-sheet"]');
      click('[data-action="open-add-song-sheet"]');

      reads[0](`https://youtu.be/${VIDEO}`);
      await settle();
      expect(root.querySelector('[data-action="open-copied-youtube-link"]')).toBeNull();
      reads[1](`https://youtu.be/${VIDEO}`);
      await settle();
      expect(root.querySelectorAll('[data-action="open-copied-youtube-link"]')).toHaveLength(1);
    });

    it('shows the YouTube badge on a YouTube song row', async () => {
      await openMySongs([createTemplate(), youtubeSong()]);

      expect(element<HTMLElement>('[data-song-row="yt-1"] [data-source-badge]').textContent).toBe('YouTube');
      expect(element<HTMLElement>('[data-song-row="song-1"] [data-source-badge]').textContent).toBe('파일');
    });
  });
});
