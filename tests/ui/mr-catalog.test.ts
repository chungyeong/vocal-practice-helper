// @vitest-environment jsdom

import { type MrCatalog, type MrCatalogItem } from '../../src/catalog/mr-catalog';
import { mrCatalogCopy, youtubeCopy } from '../../src/i18n/catalog';
import type { PracticeTemplate } from '../../src/storage/local-store';
import { renderApp as renderProductionApp, type LocalPracticeApp, type NativeClipboard, type RenderAppOptions } from '../../src/ui/app';

// Redesign 2026-11 §7 "R2-3 구현 기준" 진입, 읽기, 목록 화면, 문구: the popular-song MR list inside the add-song sheet (S3)
// on Home, My songs and a YouTube song's Practice: the entry that is always there, the one read, the filter that keeps
// its field, a song with a video opening as S3's Open does, a song without one opening a YouTube search outside the
// app, and back going one step to the link screen. Redesign §7 "R2-3d": a list whose ids were checked more than 30 days
// ago is no list, also when it was fresh as it was read and aged while the app ran.

const VIDEO = 'dQw4w9WgXcQ';
const OTHER_VIDEO = 'abcDEF_-123';
const COPY = mrCatalogCopy('ko');
// The list shows only songs with a video (owner feedback 2026-11-22), so every song of the list fixture has one.
const ITEMS: MrCatalogItem[] = [
  { title: '가을 아침', artist: '아이유', videoId: VIDEO },
  { title: 'Love wins all', artist: 'IU', videoId: 'LoveWinsAll' },
  { title: '밤편지', artist: '아이유', videoId: OTHER_VIDEO },
  { title: 'Dynamite', artist: 'BTS', videoId: 'Dynamite_01' },
  { title: 'Spring Day', artist: '', videoId: 'SpringDay_1' }
];
const pad = (value: number) => String(value).padStart(2, '0');
/** The device's calendar date `days` from today, as YYYY-MM-DD: a test list is never dated by a fixed date. */
function dateInDays(days: number, from = new Date()): string {
  const day = new Date(from.getFullYear(), from.getMonth(), from.getDate() + days, 12);
  return `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
}
const catalogChecked = (checked: string): MrCatalog => ({ version: 1, updated: checked, checked, items: ITEMS });
const CATALOG: MrCatalog = catalogChecked(dateInDays(0));

function createTemplate(overrides: Partial<PracticeTemplate> = {}): PracticeTemplate {
  return {
    id: 'song-1',
    name: 'Chorus',
    type: 'song',
    source: { name: 'chorus.mp3', mimeType: 'audio/mpeg', durationSec: 180, sizeBytes: 10, decodeStatus: 'ready', blobKey: 'song-1:source' },
    segment: null,
    semitoneShift: 0,
    loopCount: 3,
    restSeconds: 2,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  };
}

function youtubeSong(id = 'yt-1', videoId = VIDEO): PracticeTemplate {
  return createTemplate({ id, name: 'YouTube 영상', source: { kind: 'youtube', videoId, title: '', durationSec: 0, blobKey: null } });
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

describe('the popular-song MR list (redesign §7 R2-3)', () => {
  let root: HTMLDivElement;
  let apps: LocalPracticeApp[] = [];

  beforeEach(() => {
    window.history.replaceState(null, '');
    root = document.createElement('div');
    document.body.append(root);
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:take'), revokeObjectURL: vi.fn() });
    vi.stubGlobal('scrollTo', vi.fn());
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  });

  afterEach(() => {
    apps.forEach((app) => app.destroy());
    apps = [];
    root.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function mount(options: RenderAppOptions = {}): LocalPracticeApp {
    const app = renderProductionApp(root, {
      locale: 'ko',
      languagePreference: 'ko',
      platform: 'web',
      adConsent: 'accepted',
      practiceVisited: true,
      loadMrCatalog: async () => CATALOG,
      onStartPitchMonitor: () => undefined,
      onListRecordings: async () => [],
      onLeavePractice: async () => true,
      ...options
    });
    apps.push(app);
    return app;
  }

  const view = () => root.querySelector<HTMLElement>('[data-view]')?.dataset.view;
  const find = <T extends HTMLElement = HTMLButtonElement>(selector: string): T | null => root.querySelector<T>(selector);
  const element = <T extends HTMLElement = HTMLButtonElement>(selector: string): T => {
    const found = find<T>(selector);
    if (!found) {
      throw new Error(`nothing matches ${selector}`);
    }
    return found;
  };
  const click = (selector: string) => element(selector).click();
  const type = (input: HTMLInputElement, value: string) => {
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const sheet = () => root.querySelector<HTMLElement>('[data-sheet="add-song"]');
  const sheetOpen = () => root.querySelector<HTMLElement>('[data-sheet-layer="add-song"]')?.hidden === false;
  const entry = () => find('[data-sheet="add-song"] [data-action="open-mr-catalog"]');
  const listView = () => find('[data-sheet="add-song"] [data-mr-catalog]');
  const linkInput = () => find<HTMLInputElement>('[data-sheet="add-song"] input[name="youtube-link"]');
  const searchInput = () => element<HTMLInputElement>('[data-sheet="add-song"] input[name="mr-search"]');
  const rows = () => Array.from(root.querySelectorAll<HTMLElement>('[data-sheet="add-song"] [data-mr-catalog-row]'));
  const rowTitles = () => rows().map((row) => row.querySelector('[data-mr-catalog-title]')?.textContent);
  const status = () => find('[data-sheet="add-song"] [data-mr-catalog-status]');
  const hint = () => find('[data-sheet="add-song"] [data-mr-catalog-hint]');
  const message = () => find('[data-sheet="add-song"] [data-add-song-message]');
  const copiedButton = () => find('[data-sheet="add-song"] [data-sheet-control="open-copied-link"]');

  type Host = 'home' | 'my-songs' | 'practice';
  /** Opens the add-song sheet where the host has it. */
  async function openSheetOn(host: Host, options: RenderAppOptions = {}): Promise<LocalPracticeApp> {
    if (host === 'practice') {
      const song = youtubeSong();
      const app = mount({
        onOpenTemplate: async () => song,
        onYouTubePlayerMount: (box) => box.replaceChildren(document.createElement('iframe')),
        ...options
      });
      app.setTemplates([song]);
      click('[data-action="open-template"][data-template-id="yt-1"]');
      await vi.waitFor(() => expect(view()).toBe('practice'));
      app.setYouTubePlayerStatus('blocked', []);
      click('[data-youtube-panel] [data-action="open-add-song-sheet"]');
      return app;
    }
    const app = mount(options);
    if (host === 'my-songs') {
      click('[data-action="open-my-songs"]');
      click('[data-action="open-add-song-sheet"]');
    } else {
      click('[data-action="open-youtube-link-sheet"]');
    }
    expect(sheetOpen()).toBe(true);
    return app;
  }

  /** Opens the list and waits for its songs. */
  async function openList(host: Host, options: RenderAppOptions = {}): Promise<LocalPracticeApp> {
    const app = await openSheetOn(host, options);
    click('[data-action="open-mr-catalog"]');
    await vi.waitFor(() => expect(rows().length).toBeGreaterThan(0));
    return app;
  }

  describe.each(['home', 'my-songs', 'practice'] as const)('on %s', (host) => {
    it('shows the entry under the link row and above the file row, and the link screen has no list', async () => {
      await openSheetOn(host);

      const button = entry();
      expect(button?.textContent).toBe(COPY.entry);
      expect(button?.hidden).toBe(false);
      const linkRow = element('[data-sheet="add-song"] [data-youtube-link-row]');
      const fileRow = element('[data-sheet="add-song"] [data-action="pick-song-file"]');
      expect(linkRow.compareDocumentPosition(button as Node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect((button as Node).compareDocumentPosition(fileRow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(listView()).toBeNull();
      expect(linkInput()).not.toBeNull();
    });

    it('shows the entry with no build flag and no option for it, and the app reads nothing until the entry is pressed', async () => {
      const loadMrCatalog = vi.fn(async () => CATALOG);
      await openSheetOn(host, { loadMrCatalog });

      expect(entry()?.hidden).toBe(false);
      await settle();
      expect(loadMrCatalog).not.toHaveBeenCalled();
    });

    it('does nothing for a forced press of the entry\'s action while the add-song sheet is not open', async () => {
      const loadMrCatalog = vi.fn(async () => CATALOG);
      await openSheetOn(host, { loadMrCatalog });
      click('[data-sheet="add-song"] [data-action="close-sheet"]');
      expect(sheetOpen()).toBe(false);

      const forged = document.createElement('button');
      forged.dataset.action = 'open-mr-catalog';
      root.append(forged);
      forged.click();
      await settle();

      expect(listView()).toBeNull();
      expect(loadMrCatalog).not.toHaveBeenCalled();
    });

    it('shows the loading line, then the songs, each with its title and artist only', async () => {
      const gate = createDeferred<MrCatalog | null>();
      await openSheetOn(host, { loadMrCatalog: () => gate.promise });

      click('[data-action="open-mr-catalog"]');

      expect(status()?.textContent).toBe(COPY.loading);
      expect(rows()).toHaveLength(0);
      expect(linkInput()).toBeNull();
      expect(element('[data-action="close-mr-catalog"]').textContent).toBe(COPY.back);
      gate.resolve(CATALOG);
      await vi.waitFor(() => expect(rows()).toHaveLength(5));
      expect(status()).toBeNull();
      expect(rowTitles()).toEqual(ITEMS.map((item) => item.title));
      expect(rows().map((row) => row.querySelector('[data-mr-catalog-artist]')?.textContent)).toEqual(['아이유', 'IU', '아이유', 'BTS', '']);
      // Every row of the list opens straight into practice, so a row says only its song: no badge (2026-11-22).
      expect(rows().map((row) => row.textContent)).toEqual(ITEMS.map((item) => `${item.title}${item.artist}`));
      expect(rows().map((row) => row.querySelector('.source-badge'))).toEqual(ITEMS.map(() => null));
    });

    it('opens a song with a video as S3\'s Open does, once, and takes no second press while it is prepared', async () => {
      const gate = createDeferred<PracticeTemplate | null>();
      const onAddYouTubeSong = vi.fn(() => gate.promise);
      await openList(host, { onAddYouTubeSong });

      click('[data-mr-catalog-row="0"]');
      click('[data-mr-catalog-row="2"]');
      click('[data-mr-catalog-row="0"]');

      expect(onAddYouTubeSong).toHaveBeenCalledExactlyOnceWith(VIDEO);
      expect(message()?.textContent).not.toBe('');
      gate.resolve(youtubeSong('yt-2'));
      await vi.waitFor(() => expect(view()).toBe('practice'));
    });

    it('gives the app the video of the row, as S3\'s Open does, so a song stored for it is the one that opens', async () => {
      const onAddYouTubeSong = vi.fn(async (videoId: string) => youtubeSong('yt-known', videoId));
      await openList(host, { onAddYouTubeSong });

      click('[data-mr-catalog-row="2"]');

      await vi.waitFor(() => expect(view()).toBe('practice'));
      expect(onAddYouTubeSong).toHaveBeenCalledExactlyOnceWith(OTHER_VIDEO);
    });

    it('says a failed open at the bottom of the list, keeps the list and the search, and lets the student try again', async () => {
      const onAddYouTubeSong = vi.fn().mockRejectedValueOnce(new Error('IndexedDB internal detail')).mockResolvedValue(youtubeSong());
      await openList(host, { onAddYouTubeSong });
      type(searchInput(), 'ㅂ');
      type(searchInput(), '밤편지');

      click('[data-mr-catalog-row="2"]');
      await vi.waitFor(() => expect(message()?.textContent).toBe(youtubeCopy('ko').addFailed));

      const list = element('[data-mr-catalog-list]');
      expect(list.compareDocumentPosition(element('[data-add-song-message]')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(root.textContent).not.toContain('IndexedDB internal detail');
      expect(rowTitles()).toEqual(['밤편지']);
      expect(searchInput().value).toBe('밤편지');
      click('[data-mr-catalog-row="2"]');
      await vi.waitFor(() => expect(view()).toBe('practice'));
      expect(onAddYouTubeSong).toHaveBeenCalledTimes(2);
    });

    it('does not repeat a failure said on the list on the link screen it goes back to', async () => {
      const onAddYouTubeSong = vi.fn().mockRejectedValue(new Error('IndexedDB internal detail'));
      await openList(host, { onAddYouTubeSong });
      click('[data-mr-catalog-row="0"]');
      await vi.waitFor(() => expect(message()?.textContent).toBe(youtubeCopy('ko').addFailed));

      click('[data-action="close-mr-catalog"]');

      expect(message()?.textContent).toBe('');
    });

    // Owner feedback 2026-11-22 (redesign §7 R2-3 목록 화면): a song without a video is not in the list at all, also not
    // when the words typed match only it; the songs keep their place in the list file.
    it('shows only the songs that have a video, and finds none when the words match only songs without one', async () => {
      const mixed: MrCatalog = { ...CATALOG, items: [
        { title: '가을 아침', artist: '아이유', videoId: VIDEO },
        { title: 'Love wins all', artist: 'IU' },
        { title: '밤편지', artist: '아이유', videoId: OTHER_VIDEO },
        { title: 'Dynamite', artist: 'BTS' }
      ] };
      const onAddYouTubeSong = vi.fn(async (videoId: string) => youtubeSong('yt-new', videoId));
      await openList(host, { loadMrCatalog: async () => mixed, onAddYouTubeSong });

      expect(rowTitles()).toEqual(['가을 아침', '밤편지']);
      expect(find('[data-mr-catalog-row="1"]')).toBeNull();
      expect(find('[data-mr-catalog-row="3"]')).toBeNull();
      expect(find('[data-mr-catalog-list] a')).toBeNull();

      type(searchInput(), 'Dynamite');
      expect(rows()).toHaveLength(0);
      expect(find('[data-mr-catalog-empty]')?.textContent).toBe(COPY.noMatch);

      type(searchInput(), '아이유');
      expect(rowTitles()).toEqual(['가을 아침', '밤편지']);
      click('[data-mr-catalog-row="2"]');
      await vi.waitFor(() => expect(onAddYouTubeSong).toHaveBeenCalledWith(OTHER_VIDEO));
    });

    it('finds no song when no song of the list has a video', async () => {
      const unlinked: MrCatalog = { ...CATALOG, items: [{ title: 'Love wins all', artist: 'IU' }, { title: 'Dynamite', artist: 'BTS' }] };
      await openSheetOn(host, { loadMrCatalog: async () => unlinked });
      click('[data-action="open-mr-catalog"]');

      await vi.waitFor(() => expect(find('[data-mr-catalog-empty]')?.textContent).toBe(COPY.noMatch));
      expect(rows()).toHaveLength(0);
    });

    it('goes back one step at a time: the in-sheet button, Android back and the sheet\'s close each leave one level', async () => {
      const app = await openList(host);

      click('[data-action="close-mr-catalog"]');
      expect(listView()).toBeNull();
      expect(linkInput()).not.toBeNull();
      expect(sheetOpen()).toBe(true);

      click('[data-action="open-mr-catalog"]');
      await vi.waitFor(() => expect(rows().length).toBeGreaterThan(0));
      expect(app.handleBack()).toBe('handled');
      expect(listView()).toBeNull();
      expect(sheetOpen()).toBe(true);
      expect(app.handleBack()).toBe('handled');
      expect(sheetOpen()).toBe(false);
      expect(view()).toBe(host === 'practice' ? 'practice' : host);
    });

    it('goes back one step on a browser back too: the list to the link screen, then the sheet closes, keeping one history entry', async () => {
      await openList(host, { webBackHistory: true });
      const entries = window.history.length;

      window.history.back();
      await vi.waitFor(() => expect(listView()).toBeNull());
      expect(sheetOpen()).toBe(true);
      expect(linkInput()).not.toBeNull();
      await vi.waitFor(() => expect(window.history.state).toEqual({ vocalDrill: 'guard' }));
      expect(window.history.length).toBeLessThanOrEqual(entries + 1);

      window.history.back();
      await vi.waitFor(() => expect(sheetOpen()).toBe(false));
      expect(view()).toBe(host === 'practice' ? 'practice' : host);
    });

    it('closes the whole sheet with its close button from the list, and the next open starts on the link screen', async () => {
      await openList(host);
      type(searchInput(), 'bts');

      click('[data-sheet="add-song"] [data-action="close-sheet"]');
      expect(sheetOpen()).toBe(false);

      if (host === 'practice') {
        click('[data-youtube-panel] [data-action="open-add-song-sheet"]');
      } else {
        click(host === 'home' ? '[data-action="open-youtube-link-sheet"]' : '[data-action="open-add-song-sheet"]');
      }
      expect(sheetOpen()).toBe(true);
      expect(listView()).toBeNull();
      expect(linkInput()).not.toBeNull();
      click('[data-action="open-mr-catalog"]');
      await vi.waitFor(() => expect(rows().length).toBeGreaterThan(0));
      expect(searchInput().value).toBe('');
      expect(rows()).toHaveLength(5);
    });

    it('holds the link screen again in the sheet that is closed, so no list waits hidden in the page', async () => {
      await openList(host);

      click('[data-sheet="add-song"] [data-action="close-sheet"]');

      expect(find('[data-mr-catalog]')).toBeNull();
      expect(find('[data-mr-catalog-row]')).toBeNull();
    });

    it('opens Home\'s link screen with the shared text when a share arrives on the list', async () => {
      const app = await openList(host, { platform: 'android' });

      app.receiveSharedText(`Watch https://youtu.be/${VIDEO}`);
      await settle();

      expect(view()).toBe('home');
      expect(sheetOpen()).toBe(true);
      expect(listView()).toBeNull();
      expect(linkInput()?.value).toBe(`Watch https://youtu.be/${VIDEO}`);
    });
  });

  describe('the read', () => {
    it('reads once while the app runs: reopening the list, from the link screen or after closing the sheet, reads nothing again', async () => {
      const loadMrCatalog = vi.fn(async () => CATALOG);
      await openList('home', { loadMrCatalog });
      click('[data-action="close-mr-catalog"]');

      click('[data-action="open-mr-catalog"]');
      expect(rowTitles()).toEqual(ITEMS.map((item) => item.title));
      click('[data-sheet="add-song"] [data-action="close-sheet"]');
      click('[data-action="open-youtube-link-sheet"]');
      click('[data-action="open-mr-catalog"]');
      await settle();

      expect(rows()).toHaveLength(5);
      expect(loadMrCatalog).toHaveBeenCalledTimes(1);
    });

    it('shares the read in flight when the student leaves the list and opens it again', async () => {
      const gate = createDeferred<MrCatalog | null>();
      const loadMrCatalog = vi.fn(() => gate.promise);
      await openSheetOn('home', { loadMrCatalog });
      click('[data-action="open-mr-catalog"]');
      click('[data-action="close-mr-catalog"]');

      click('[data-action="open-mr-catalog"]');
      click('[data-action="close-mr-catalog"]');
      click('[data-action="open-mr-catalog"]');

      expect(loadMrCatalog).toHaveBeenCalledTimes(1);
      expect(status()?.textContent).toBe(COPY.loading);
      gate.resolve(CATALOG);
      await vi.waitFor(() => expect(rows()).toHaveLength(5));
      expect(loadMrCatalog).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['null', () => Promise.resolve(null)],
      ['a rejection', () => Promise.reject(new Error('offline'))]
    ])('says the list could not be loaded for %s, with a retry, and does not remember the failure', async (_name, failure) => {
      const loadMrCatalog = vi.fn<() => Promise<MrCatalog | null>>().mockImplementationOnce(failure).mockResolvedValue(CATALOG);
      await openSheetOn('home', { loadMrCatalog });

      click('[data-action="open-mr-catalog"]');
      await vi.waitFor(() => expect(status()?.textContent).toBe(COPY.loadFailed));

      expect(element('[data-action="retry-mr-catalog"]').textContent).toBe(COPY.retry);
      expect(element('[data-action="retry-mr-catalog"]').hidden).toBe(false);
      expect(rows()).toHaveLength(0);
      expect(root.textContent).not.toContain('offline');
      click('[data-action="retry-mr-catalog"]');
      expect(status()?.textContent).toBe(COPY.loading);
      await vi.waitFor(() => expect(rows()).toHaveLength(5));
      expect(loadMrCatalog).toHaveBeenCalledTimes(2);
    });

    it('reads again when the list is opened again after a failure', async () => {
      const loadMrCatalog = vi.fn<() => Promise<MrCatalog | null>>().mockResolvedValueOnce(null).mockResolvedValue(CATALOG);
      await openSheetOn('home', { loadMrCatalog });
      click('[data-action="open-mr-catalog"]');
      await vi.waitFor(() => expect(status()?.textContent).toBe(COPY.loadFailed));

      click('[data-action="close-mr-catalog"]');
      click('[data-action="open-mr-catalog"]');

      expect(status()?.textContent).toBe(COPY.loading);
      await vi.waitFor(() => expect(rows()).toHaveLength(5));
      expect(loadMrCatalog).toHaveBeenCalledTimes(2);
    });

    it('does not draw a response that comes after the list was left, and uses its songs the next time without a second read', async () => {
      const gate = createDeferred<MrCatalog | null>();
      const loadMrCatalog = vi.fn(() => gate.promise);
      await openSheetOn('home', { loadMrCatalog });
      click('[data-action="open-mr-catalog"]');
      click('[data-action="close-mr-catalog"]');

      gate.resolve(CATALOG);
      await settle();

      expect(listView()).toBeNull();
      expect(rows()).toHaveLength(0);
      expect(linkInput()).not.toBeNull();
      click('[data-action="open-mr-catalog"]');
      expect(rows()).toHaveLength(5);
      expect(loadMrCatalog).toHaveBeenCalledTimes(1);
    });

    it('does not draw a response that comes after the sheet was closed', async () => {
      const gate = createDeferred<MrCatalog | null>();
      await openSheetOn('home', { loadMrCatalog: () => gate.promise });
      click('[data-action="open-mr-catalog"]');
      click('[data-sheet="add-song"] [data-action="close-sheet"]');

      gate.resolve(CATALOG);
      await settle();

      expect(find('[data-mr-catalog]')).toBeNull();
      expect(find('[data-mr-catalog-row]')).toBeNull();
    });

    it('does not draw a failure that comes after the list was left, and reads again on the next open', async () => {
      const gate = createDeferred<MrCatalog | null>();
      const loadMrCatalog = vi.fn<() => Promise<MrCatalog | null>>().mockReturnValueOnce(gate.promise).mockResolvedValue(CATALOG);
      await openSheetOn('home', { loadMrCatalog });
      click('[data-action="open-mr-catalog"]');
      click('[data-action="close-mr-catalog"]');

      gate.resolve(null);
      await settle();
      expect(listView()).toBeNull();
      click('[data-action="open-mr-catalog"]');

      await vi.waitFor(() => expect(rows()).toHaveLength(5));
      expect(loadMrCatalog).toHaveBeenCalledTimes(2);
    });

    it('reads nothing before the list is opened', async () => {
      const loadMrCatalog = vi.fn(async () => CATALOG);
      await openSheetOn('home', { loadMrCatalog });
      await settle();

      expect(loadMrCatalog).not.toHaveBeenCalled();
    });

    it('says the list could not be loaded when the app has no way to read it', async () => {
      await openSheetOn('home', { loadMrCatalog: undefined });

      click('[data-action="open-mr-catalog"]');

      await vi.waitFor(() => expect(status()?.textContent).toBe(COPY.loadFailed));
    });
  });

  describe('the freshness of the list (redesign §7 R2-3d)', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it.each([
      ['today', 0],
      ['30 days ago, the last day it is used', -30],
      ['tomorrow, a date still to come', 1]
    ])('lists the songs of a list checked %s', async (_name, days) => {
      await openList('home', { loadMrCatalog: async () => catalogChecked(dateInDays(days)) });

      expect(rows()).toHaveLength(5);
    });

    it.each([
      ['31 days ago', -31],
      ['a year ago', -365]
    ])('says the list could not be loaded for a list checked %s, with the retry, and lists no song', async (_name, days) => {
      await openSheetOn('home', { loadMrCatalog: async () => catalogChecked(dateInDays(days)) });

      click('[data-action="open-mr-catalog"]');
      await vi.waitFor(() => expect(status()?.textContent).toBe(COPY.loadFailed));

      expect(element('[data-action="retry-mr-catalog"]').hidden).toBe(false);
      expect(rows()).toHaveLength(0);
    });

    it('drops a list that aged past 30 days while the app ran and reads it again when the list screen opens', async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date() });
      const loadMrCatalog = vi.fn<() => Promise<MrCatalog | null>>().mockResolvedValue(CATALOG);
      await openList('home', { loadMrCatalog });
      click('[data-action="close-mr-catalog"]');
      expect(loadMrCatalog).toHaveBeenCalledTimes(1);

      vi.setSystemTime(new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate() + 31, 12));
      loadMrCatalog.mockResolvedValue(catalogChecked(dateInDays(0)));
      click('[data-action="open-mr-catalog"]');

      expect(loadMrCatalog).toHaveBeenCalledTimes(2);
      expect(status()?.textContent).toBe(COPY.loading);
      expect(rows()).toHaveLength(0);
      await vi.waitFor(() => expect(rows()).toHaveLength(5));
    });

    it('says the list could not be loaded when the list read again is itself past 30 days', async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date() });
      const loadMrCatalog = vi.fn<() => Promise<MrCatalog | null>>().mockResolvedValue(CATALOG);
      await openList('home', { loadMrCatalog });
      click('[data-action="close-mr-catalog"]');

      vi.setSystemTime(new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate() + 31, 12));
      click('[data-action="open-mr-catalog"]');
      await vi.waitFor(() => expect(status()?.textContent).toBe(COPY.loadFailed));

      expect(loadMrCatalog).toHaveBeenCalledTimes(2);
      expect(rows()).toHaveLength(0);
    });

    const ageByDays = (days: number) => vi.setSystemTime(new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate() + days, 12));

    it('uses no id of a list that aged past 30 days under an open list screen when a row is tapped, and reads it again', async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date() });
      const loadMrCatalog = vi.fn<() => Promise<MrCatalog | null>>().mockResolvedValue(CATALOG);
      const onAddYouTubeSong = vi.fn(async (videoId: string) => youtubeSong('yt-new', videoId));
      await openList('home', { loadMrCatalog, onAddYouTubeSong });

      ageByDays(45);
      loadMrCatalog.mockResolvedValue(catalogChecked(dateInDays(0)));
      element<HTMLButtonElement>('[data-mr-catalog-row="0"]').focus();
      click('[data-mr-catalog-row="0"]');

      expect(onAddYouTubeSong).not.toHaveBeenCalled();
      // The tapped row is gone with the old list: the focus stays in the sheet, on the search field, as after a retry.
      expect(document.activeElement?.getAttribute('name')).toBe('mr-search');
      expect(loadMrCatalog).toHaveBeenCalledTimes(2);
      expect(status()?.textContent).toBe(COPY.loading);
      expect(rows()).toHaveLength(0);
      await vi.waitFor(() => expect(rows()).toHaveLength(5));
      expect(onAddYouTubeSong).not.toHaveBeenCalled();
    });

    it('shows no row of a list that aged past 30 days under an open list screen when the search field redraws, and reads it again', async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date() });
      const loadMrCatalog = vi.fn<() => Promise<MrCatalog | null>>().mockResolvedValue(CATALOG);
      await openList('home', { loadMrCatalog });

      ageByDays(45);
      loadMrCatalog.mockResolvedValue(catalogChecked(dateInDays(0)));
      type(searchInput(), '아이유');

      expect(rows()).toHaveLength(0);
      expect(loadMrCatalog).toHaveBeenCalledTimes(2);
      expect(status()?.textContent).toBe(COPY.loading);
      await vi.waitFor(() => expect(rowTitles()).toEqual(['가을 아침', '밤편지']));
    });

    it('keeps a list that is exactly 30 days old without reading it again', async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date() });
      const loadMrCatalog = vi.fn<() => Promise<MrCatalog | null>>().mockResolvedValue(CATALOG);
      await openList('home', { loadMrCatalog });
      click('[data-action="close-mr-catalog"]');

      vi.setSystemTime(new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate() + 30, 12));
      click('[data-action="open-mr-catalog"]');

      expect(rows()).toHaveLength(5);
      expect(loadMrCatalog).toHaveBeenCalledTimes(1);
    });
  });

  // Home draws its whole page again on every render by design; My songs patches its page in place and Practice draws only its sheet.
  it.each(['my-songs', 'practice'] as const)('draws only the sheet again when the list opens and closes on %s, so the page behind it keeps its nodes', async (host) => {
    await openSheetOn(host);
    const behind = host === 'practice' ? ['[data-practice-screen]', '[data-youtube-panel]', '[data-practice-title]'] : ['[data-my-songs-screen]', '[data-tab-bar]'];
    const before = behind.map((selector) => find(selector));
    expect(before.every((node) => node !== null)).toBe(true);

    click('[data-action="open-mr-catalog"]');
    await vi.waitFor(() => expect(rows().length).toBeGreaterThan(0));
    click('[data-action="close-mr-catalog"]');

    behind.forEach((selector, index) => expect(find(selector)).toBe(before[index]));
  });

  describe('the focus', () => {
    it.each(['home', 'my-songs', 'practice'] as const)('stays in the sheet on the pressed row while a song is prepared and after it failed, on %s', async (host) => {
      const gate = createDeferred<PracticeTemplate | null>();
      await openList(host, { onAddYouTubeSong: () => gate.promise });
      const row = element('[data-mr-catalog-row="2"]');
      row.focus();
      expect(document.activeElement).toBe(row);

      row.click();
      expect(sheet()?.contains(document.activeElement)).toBe(true);
      expect(document.activeElement).toBe(element('[data-mr-catalog-row="2"]'));
      // A browser drops the focus of a button that becomes disabled; jsdom keeps it, so the property itself is checked.
      expect(rows().every((listed) => !(listed as HTMLButtonElement).disabled)).toBe(true);

      gate.reject(new Error('failed'));
      await vi.waitFor(() => expect(message()?.textContent).toBe(youtubeCopy('ko').addFailed));
      expect(document.activeElement).toBe(element('[data-mr-catalog-row="2"]'));
    });

    it.each(['home', 'my-songs', 'practice'] as const)('goes to the search field of the redrawn list when the retry is pressed, and stays there once the list is read, on %s', async (host) => {
      const gate = createDeferred<MrCatalog | null>();
      const loadMrCatalog = vi.fn<() => Promise<MrCatalog | null>>().mockResolvedValueOnce(null).mockReturnValueOnce(gate.promise);
      await openSheetOn(host, { loadMrCatalog });
      click('[data-action="open-mr-catalog"]');
      await vi.waitFor(() => expect(status()?.textContent).toBe(COPY.loadFailed));
      const retry = element('[data-action="retry-mr-catalog"]');
      retry.focus();

      retry.click();
      expect(status()?.textContent).toBe(COPY.loading);
      expect(document.activeElement).toBe(searchInput());

      gate.resolve(CATALOG);
      await vi.waitFor(() => expect(rows()).toHaveLength(5));
      expect(document.activeElement).toBe(searchInput());
    });

    it('gives every row a control name of its own, so a redraw can find the one that had the focus', async () => {
      await openList('home');

      expect(rows().map((row) => row.dataset.sheetControl)).toEqual(['mr-row-0', 'mr-row-1', 'mr-row-2', 'mr-row-3', 'mr-row-4']);
    });
  });

  describe('a read that never ends', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('counts as a failure after 10 seconds, with the retry, and not a second before', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const loadMrCatalog = vi.fn(() => new Promise<MrCatalog | null>(() => undefined));
      await openSheetOn('home', { loadMrCatalog });
      click('[data-action="open-mr-catalog"]');

      await vi.advanceTimersByTimeAsync(9_999);
      expect(status()?.textContent).toBe(COPY.loading);
      await vi.advanceTimersByTimeAsync(1);

      expect(status()?.textContent).toBe(COPY.loadFailed);
      expect(element('[data-action="retry-mr-catalog"]').hidden).toBe(false);
      expect(loadMrCatalog).toHaveBeenCalledTimes(1);
    });

    it('reads again on the retry after the limit, and a late answer of the first read changes nothing', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const first = createDeferred<MrCatalog | null>();
      const loadMrCatalog = vi.fn<() => Promise<MrCatalog | null>>().mockReturnValueOnce(first.promise).mockResolvedValue({ ...CATALOG, items: [ITEMS[3] as MrCatalogItem] });
      await openSheetOn('home', { loadMrCatalog });
      click('[data-action="open-mr-catalog"]');
      await vi.advanceTimersByTimeAsync(10_000);
      expect(status()?.textContent).toBe(COPY.loadFailed);

      click('[data-action="retry-mr-catalog"]');
      await vi.advanceTimersByTimeAsync(0);
      expect(rowTitles()).toEqual(['Dynamite']);
      first.resolve(CATALOG);
      await vi.advanceTimersByTimeAsync(0);

      expect(rowTitles()).toEqual(['Dynamite']);
      // The list the next search is drawn from is the retry's, not the late one.
      type(searchInput(), ' ');
      expect(rowTitles()).toEqual(['Dynamite']);
      expect(loadMrCatalog).toHaveBeenCalledTimes(2);
    });

    it('reads again on the retry when the late answer of the first read came before it', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const first = createDeferred<MrCatalog | null>();
      const loadMrCatalog = vi.fn<() => Promise<MrCatalog | null>>().mockReturnValueOnce(first.promise).mockResolvedValue({ ...CATALOG, items: [ITEMS[3] as MrCatalogItem] });
      await openSheetOn('home', { loadMrCatalog });
      click('[data-action="open-mr-catalog"]');
      await vi.advanceTimersByTimeAsync(10_000);
      first.resolve(CATALOG);
      await vi.advanceTimersByTimeAsync(0);
      expect(status()?.textContent).toBe(COPY.loadFailed);

      click('[data-action="retry-mr-catalog"]');
      await vi.advanceTimersByTimeAsync(0);

      expect(loadMrCatalog).toHaveBeenCalledTimes(2);
      expect(rowTitles()).toEqual(['Dynamite']);
    });

    it('does not fail a read that ends in time, and leaves no timer to fail it later', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      await openSheetOn('home');
      click('[data-action="open-mr-catalog"]');
      await vi.advanceTimersByTimeAsync(0);
      expect(rows()).toHaveLength(5);
      expect(vi.getTimerCount()).toBe(0);

      await vi.advanceTimersByTimeAsync(20_000);

      expect(rows()).toHaveLength(5);
      expect(status()).toBeNull();
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  describe('the search field', () => {
    it('lists only the songs whose title or artist holds the words, with the field kept as it was', async () => {
      await openList('home');
      const field = searchInput();
      field.focus();

      type(field, '아이유');
      expect(rowTitles()).toEqual(['가을 아침', '밤편지']);
      type(field, 'LOVE');
      expect(rowTitles()).toEqual(['Love wins all']);
      type(field, '  bts  ');
      expect(rowTitles()).toEqual(['Dynamite']);
      type(field, '밤편'.normalize('NFD'));
      expect(rowTitles()).toEqual(['밤편지']);

      expect(searchInput()).toBe(field);
      expect(document.activeElement).toBe(field);
    });

    it('keeps the field node and its focus through every keystroke, and changes only the list', async () => {
      await openList('home');
      const field = searchInput();
      const body = element('[data-mr-catalog-body]');
      field.focus();
      field.setSelectionRange(0, 0);

      for (const text of ['ㄷ', '다', '다이', '다이나']) {
        type(field, text);
        expect(searchInput()).toBe(field);
        expect(element('[data-mr-catalog-body]')).toBe(body);
        expect(document.activeElement).toBe(field);
      }
    });

    it('shows every song again for an empty field, and a line for no match that goes with the next words', async () => {
      await openList('home');

      type(searchInput(), 'zzz');
      expect(rows()).toHaveLength(0);
      expect(element('[data-mr-catalog-empty]').textContent).toBe(COPY.noMatch);
      type(searchInput(), '');
      expect(rows()).toHaveLength(5);
      expect(find('[data-mr-catalog-empty]')).toBeNull();
    });

    it('asks nothing outside the app while it filters', async () => {
      const loadMrCatalog = vi.fn(async () => CATALOG);
      const fetchSpy = vi.fn();
      vi.stubGlobal('fetch', fetchSpy);
      await openList('home', { loadMrCatalog });

      type(searchInput(), 'bts');
      type(searchInput(), 'zzz');

      expect(fetchSpy).not.toHaveBeenCalled();
      expect(loadMrCatalog).toHaveBeenCalledTimes(1);
    });

    it.each(['home', 'my-songs', 'practice'] as const)('keeps the words, the list screen and the focus through a redraw on %s', async (host) => {
      const app = await openList(host);
      type(searchInput(), '아이유');
      searchInput().focus();

      if (host === 'home') {
        app.setRecoverableRecordings([]);
      } else if (host === 'my-songs') {
        app.setTemplates([createTemplate({ id: 'other', name: 'Other' })]);
      } else {
        app.setNoteNotation('scientific');
      }
      await settle();

      expect(listView()).not.toBeNull();
      expect(searchInput().value).toBe('아이유');
      expect(rowTitles()).toEqual(['가을 아침', '밤편지']);
      expect(document.activeElement).toBe(searchInput());
    });

    it('keeps the words and the list screen when the language changes, and words the screen in the new one', async () => {
      const app = await openList('home');
      type(searchInput(), 'bts');

      app.setLanguagePreference('en');
      await settle();

      expect(searchInput().value).toBe('bts');
      expect(rowTitles()).toEqual(['Dynamite']);
      expect(element('[data-action="close-mr-catalog"]').textContent).toBe(mrCatalogCopy('en').back);
      type(searchInput(), 'zzz');
      expect(element('[data-mr-catalog-empty]').textContent).toBe(mrCatalogCopy('en').noMatch);
    });

    it('keeps taking words while a song is prepared, and the rows it lists take no press', async () => {
      const gate = createDeferred<PracticeTemplate | null>();
      await openList('home', { onAddYouTubeSong: () => gate.promise });
      type(searchInput(), '밤');

      click('[data-mr-catalog-row="2"]');
      type(searchInput(), '밤편');

      expect(rowTitles()).toEqual(['밤편지']);
      const row = element('[data-mr-catalog-row="2"]');
      expect(row.getAttribute('aria-disabled')).toBe('true');
      expect(find('[data-mr-catalog-row="1"]')).toBeNull();
    });

    it('takes no press on a row while a song is prepared, and takes presses again once it is done', async () => {
      const gate = createDeferred<PracticeTemplate | null>();
      const onAddYouTubeSong = vi.fn(() => gate.promise);
      await openList('home', { onAddYouTubeSong });

      click('[data-mr-catalog-row="0"]');
      click('[data-mr-catalog-row="2"]');
      click('[data-mr-catalog-row="2"]');

      expect(onAddYouTubeSong).toHaveBeenCalledTimes(1);
      gate.reject(new Error('failed'));
      await vi.waitFor(() => expect(message()?.textContent).toBe(youtubeCopy('ko').addFailed));
      expect(element('[data-mr-catalog-row="2"]').getAttribute('aria-disabled')).toBeNull();
      click('[data-mr-catalog-row="2"]');
      expect(onAddYouTubeSong).toHaveBeenCalledTimes(2);
    });
  });

  describe('the row', () => {
    it('shows the title, the artist and the badge as text, never as markup', async () => {
      const hostile: MrCatalog = { ...CATALOG, items: [{ title: '<img src=x onerror=alert(1)>"&', artist: '<b>Mallory</b>', videoId: VIDEO }] };
      await openList('home', { loadMrCatalog: async () => hostile });

      expect(rowTitles()).toEqual(['<img src=x onerror=alert(1)>"&']);
      expect(find('[data-sheet="add-song"] [data-mr-catalog] img')).toBeNull();
      expect(find('[data-sheet="add-song"] [data-mr-catalog] b')).toBeNull();
      expect(element('[data-mr-catalog-artist]').textContent).toBe('<b>Mallory</b>');
    });

    it('marks the title and the artist as the song\'s own words, which a language change leaves alone', async () => {
      // Two Korean words the app's own copy translates ("Settings", "Warm up"): a song titled so keeps its words.
      const ownWords: MrCatalog = { ...CATALOG, items: [{ title: '설정', artist: '목 풀기', videoId: VIDEO }] };
      const app = await openList('home', { loadMrCatalog: async () => ownWords });

      app.setLanguagePreference('en');
      await settle();

      expect(rowTitles()).toEqual(['설정']);
      expect(element('[data-mr-catalog-artist]').textContent).toBe('목 풀기');
    });
  });

  describe('the line under the list', () => {
    it.each([
      ['android', COPY.hintAndroid],
      ['web', COPY.hintWeb]
    ] as const)('says on %s how a song without a video is opened after it was found on YouTube', async (platform, text) => {
      await openList('home', { platform });

      expect(hint()?.textContent).toBe(text);
      expect(hint()?.hidden).toBe(false);
    });

    it('is there as soon as the list screen opens, before any row is pressed and before the list is read', async () => {
      const gate = createDeferred<MrCatalog | null>();
      await openSheetOn('home', { loadMrCatalog: () => gate.promise });

      click('[data-action="open-mr-catalog"]');

      expect(hint()?.textContent).toBe(COPY.hintWeb);
      expect(hint()?.hidden).toBe(false);
      expect(rows()).toHaveLength(0);
    });

    it('says it also while the list loads and when it failed to load', async () => {
      await openSheetOn('home', { loadMrCatalog: async () => null });
      click('[data-action="open-mr-catalog"]');

      expect(hint()?.textContent).toBe(COPY.hintWeb);
      await vi.waitFor(() => expect(status()?.textContent).toBe(COPY.loadFailed));
      expect(hint()?.textContent).toBe(COPY.hintWeb);
    });
  });

  describe('the clipboard buttons', () => {
    const clipboard = (hasText: () => Promise<boolean>): NativeClipboard => ({ hasText, readText: async () => `https://youtu.be/${VIDEO}` });

    it('belong to the link screen only: a copied text shows there, not on the list, and comes back with it', async () => {
      await openSheetOn('home', { platform: 'android', nativeClipboard: clipboard(async () => true) });
      await vi.waitFor(() => expect(copiedButton()).not.toBeNull());

      click('[data-action="open-mr-catalog"]');
      await settle();
      expect(copiedButton()).toBeNull();
      expect(find('[data-sheet="add-song"] [data-action="open-copied-text"]')).toBeNull();

      click('[data-action="close-mr-catalog"]');
      expect(copiedButton()).not.toBeNull();
    });

    it('puts no button on the list when the check settles after the switch, and shows it on the link screen when it was positive', async () => {
      const gate = createDeferred<boolean>();
      await openSheetOn('home', { platform: 'android', nativeClipboard: clipboard(() => gate.promise) });
      click('[data-action="open-mr-catalog"]');

      gate.resolve(true);
      await settle();
      expect(copiedButton()).toBeNull();
      expect(find('[data-sheet="add-song"] [data-mr-catalog] [data-action="open-copied-text"]')).toBeNull();

      click('[data-action="close-mr-catalog"]');
      expect(copiedButton()).not.toBeNull();
    });

    it('shows no button on the link screen when a check that settled after the switch was negative', async () => {
      const gate = createDeferred<boolean>();
      await openSheetOn('home', { platform: 'android', nativeClipboard: clipboard(() => gate.promise) });
      click('[data-action="open-mr-catalog"]');

      gate.resolve(false);
      await settle();
      click('[data-action="close-mr-catalog"]');

      expect(copiedButton()).toBeNull();
    });

    it('does the same for the web build\'s clipboard read of a YouTube link', async () => {
      const gate = createDeferred<string | null>();
      const onAddYouTubeSong = vi.fn(async () => youtubeSong());
      await openSheetOn('home', { onReadClipboardText: () => gate.promise, onAddYouTubeSong });
      click('[data-action="open-mr-catalog"]');

      gate.resolve(`https://youtu.be/${VIDEO}`);
      await settle();
      expect(copiedButton()).toBeNull();
      click('[data-action="close-mr-catalog"]');

      expect(copiedButton()).not.toBeNull();
      expect(onAddYouTubeSong).not.toHaveBeenCalled();
      expect(sheetOpen()).toBe(true);
    });

    it('keeps the link typed and its message while the list is up, and gives them back', async () => {
      await openSheetOn('home');
      type(linkInput() as HTMLInputElement, 'https://example.com/');
      click('[data-action="open-youtube-link"]');
      expect(element('[data-youtube-link-message]').textContent).toBe(youtubeCopy('ko').rejection['not-youtube']);

      click('[data-action="open-mr-catalog"]');
      click('[data-action="close-mr-catalog"]');

      expect(linkInput()?.value).toBe('https://example.com/');
      expect(element('[data-youtube-link-message]').textContent).toBe(youtubeCopy('ko').rejection['not-youtube']);
    });
  });
});
