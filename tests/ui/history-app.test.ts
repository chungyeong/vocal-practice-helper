// @vitest-environment jsdom

import { renderApp as renderProductionApp, type LocalPracticeApp, type RenderAppOptions } from '../../src/ui/app';
import type { SavedSection } from '../../src/domain/sections';
import { FREE_TAKE, type HistoryRecord, type LocalRecording, type PracticeTemplate } from '../../src/storage/local-store';
import type { ReviewAudio } from '../../src/ui/take-review-controller';
import { recordingFor, TakeRig } from '../practice/fixtures/take-review-rig';
import * as historyList from '../../src/practice/history-list';

// redesign-2026-11.md §6 R3-3 "기록 탭" (S8) through the real app: the third tab, what it reads, how a row opens and
// where back goes.
const A = 10;
const CHORUS: SavedSection = { id: 's-1', name: '후렴', startSec: A, endSec: 20, memo: '' };

function createTemplate(): PracticeTemplate {
  return {
    id: 'song-1',
    name: 'Chorus song',
    type: 'song',
    source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 120, sizeBytes: 10, decodeStatus: 'ready', blobKey: 'song-1:source', waveformPeaks: [0.3] },
    segment: { startSec: A, endSec: 20, sourceDurationSec: 120 },
    semitoneShift: 0,
    loopCount: 3,
    restSeconds: 2,
    referencePitches: [{ timeSec: A, midi: 60, origin: 'manual' }],
    sections: [CHORUS],
    createdAt: 1,
    updatedAt: 1
  };
}

function sectionRecord(id: string, createdAt: number, deviation = 100): HistoryRecord {
  const take = new TakeRig({ id, createdAt }).sing(A + 1, A + 3, 60, deviation).mark(A + 3).take();
  return { id, templateId: 'song-1', createdAt, durationMs: 12_000, hasVideo: false, take: take.take, pitchSamples: [...take.pitchSamples], template: { name: 'Chorus song', kind: 'song', sections: [CHORUS] } };
}

function freeRecord(id: string, createdAt: number): HistoryRecord {
  return { id, templateId: null, createdAt, durationMs: 42_000, hasVideo: false, take: FREE_TAKE, pitchSamples: [], template: null };
}

class FakeAudio implements ReviewAudio {
  currentTime = 0;
  duration = 30;
  play(): Promise<void> {
    return Promise.resolve();
  }
  pause(): void {}
  addEventListener(): void {}
  removeEventListener(): void {}
}

function stored(record: HistoryRecord): LocalRecording {
  return { ...recordingFor({ id: record.id, createdAt: record.createdAt, templateId: record.templateId, take: record.take, pitchSamples: record.pitchSamples }), durationMs: record.durationMs };
}

describe('the History tab through the app (redesign §6 R3-3)', () => {
  let root: HTMLDivElement;
  let apps: LocalPracticeApp[] = [];

  beforeEach(() => {
    window.history.replaceState(null, '');
    root = document.createElement('div');
    document.body.append(root);
    vi.stubGlobal('scrollTo', vi.fn());
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    URL.createObjectURL = vi.fn(() => 'blob:take');
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    apps.forEach((app) => app.destroy());
    apps = [];
    root.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const view = () => root.querySelector('[data-view]')?.getAttribute('data-view');
  const control = <T extends Element = HTMLButtonElement>(selector: string) => {
    const element = root.querySelector<T>(selector);
    if (!element) {
      throw new Error(`nothing matches ${selector}`);
    }
    return element;
  };
  const text = (selector: string) => root.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? null;

  function mount(records: readonly HistoryRecord[] | (() => never), options: RenderAppOptions = {}): LocalPracticeApp {
    const byId = new Map(Array.isArray(records) ? records.map((record) => [record.id, stored(record)]) : []);
    const app = renderProductionApp(root, {
      locale: 'ko',
      languagePreference: 'ko',
      onStartPitchMonitor: () => undefined,
      createReviewAudio: () => new FakeAudio(),
      onListRecordings: async () => [],
      onListHistory: async () => {
        if (typeof records === 'function') {
          return records();
        }
        return records;
      },
      onOpenSavedRecording: async (id) => byId.get(id) ?? null,
      onReadSongTakes: async () => (Array.isArray(records) ? records.filter((record) => record.templateId === 'song-1').map((record) => ({ id: record.id, createdAt: record.createdAt, templateId: record.templateId, take: record.take, pitchSamples: record.pitchSamples })) : []),
      onReadTakeContext: async () => ({ name: 'Chorus song', sections: [CHORUS], durationSec: 120 }),
      ...options
    });
    apps.push(app);
    app.setTemplates([createTemplate()]);
    return app;
  }

  async function openHistory(records: readonly HistoryRecord[], options: RenderAppOptions = {}) {
    const app = mount(records, options);
    control('[data-tab-bar] [data-action="open-history"]').click();
    await vi.waitFor(() => expect(root.querySelector('[data-history-screen]')).not.toBeNull());
    await vi.waitFor(() => expect(root.querySelector('[data-history-title]')?.textContent).not.toBe('기록'));
    return app;
  }

  it('is the third tab, reads the takes once when it is entered, and lists them with the title of all of them', async () => {
    const onListHistory = vi.fn(async () => [sectionRecord('a', 2_000), freeRecord('b', 1_000)]);
    mount([], { onListHistory });
    expect(onListHistory).not.toHaveBeenCalled();
    expect(Array.from(root.querySelectorAll('[data-tab-bar] button')).map((tab) => tab.getAttribute('data-action'))).toEqual(['open-home', 'open-my-songs', 'open-history']);

    control('[data-tab-bar] [data-action="open-history"]').click();
    await vi.waitFor(() => expect(root.querySelectorAll('[data-history-row]')).toHaveLength(2));

    expect(onListHistory).toHaveBeenCalledOnce();
    expect(view()).toBe('history');
    expect(text('[data-history-title]')).toBe('기록 · 테이크 2개');
    expect(control('[data-action="open-history"]').getAttribute('aria-current')).toBe('page');
  });

  it('shows the empty state for no takes', async () => {
    await openHistory([]);
    expect(text('[data-history-title]')).toBe('기록 · 테이크 0개');
    expect(root.querySelector('[data-history-empty]')).not.toBeNull();
  });

  it('says so on its line when the list could not be read, and shows no count', async () => {
    const app = mount(() => {
      throw new Error('read failed');
    });
    app.setLanguagePreference('ko');
    control('[data-tab-bar] [data-action="open-history"]').click();
    await vi.waitFor(() => expect(text('.history-message')).not.toBe(''));
    expect(text('[data-history-title]')).toBe('기록');
    expect(root.querySelector('[data-history-empty]')).toBeNull();
  });

  it('goes back to Home with the back action, and the tab is the one shown last', async () => {
    const app = await openHistory([sectionRecord('a', 2_000)]);
    expect(app.handleBack()).toBe('handled');
    expect(view()).toBe('home');
    control('[data-action="open-settings"]').click();
    control('[data-action="open-library"]').click();
    expect(view()).toBe('home');
  });

  it('returns to History with the back button of the header of a result opened from it', async () => {
    await openHistory([sectionRecord('a', 2_000)]);
    control('[data-history-row]').click();
    await vi.waitFor(() => expect(view()).toBe('take-review'));
    control('[data-action="open-library"]').click();
    expect(view()).toBe('history');
  });

  describe('opening a row', () => {
    it('opens a section take in the full screen result, and back returns to History', async () => {
      await openHistory([sectionRecord('a', 2_000)]);

      control('[data-history-row][data-recording-id="a"]').click();
      await vi.waitFor(() => expect(view()).toBe('take-review'));
      expect(text('.notebook-header [data-action="open-library"]')).toBe('기록');

      expect(root.querySelector('[data-review-headline]')).not.toBeNull();
      control('[data-action="open-library"]').click();
      expect(view()).toBe('history');
      await vi.waitFor(() => expect(root.querySelector('[data-history-row]')).not.toBeNull());
    });

    it('opens a free take on the result page, and Android back returns to History', async () => {
      await openHistory([freeRecord('f', 2_000)]);

      control('[data-history-row]').click();
      await vi.waitFor(() => expect(view()).toBe('result-audio'));
      expect(text('.notebook-header [data-action="open-library"]')).toBe('기록');
      window.dispatchEvent(new CustomEvent('vocaldrill:back'));

      expect(view()).toBe('history');
    });

    it('shows the notice of My songs for a take that is gone, and keeps the list without it', async () => {
      await openHistory([sectionRecord('a', 2_000), freeRecord('f', 1_000)], { onOpenSavedRecording: async () => null });

      control('[data-history-row][data-recording-id="f"]').click();

      await vi.waitFor(() => expect(text('.history-message')).toContain('찾을 수 없습니다'));
      expect(view()).toBe('history');
      expect(root.querySelectorAll('[data-history-row]')).toHaveLength(1);
      expect(text('[data-history-title]')).toBe('기록 · 테이크 1개');
    });

    it('shows the failure notice when the take cannot be read', async () => {
      await openHistory([freeRecord('f', 1_000)], { onOpenSavedRecording: async () => {
        throw new Error('read failed');
      } });

      control('[data-history-row]').click();

      await vi.waitFor(() => expect(text('.history-message')).not.toBe(''));
      expect(view()).toBe('history');
    });
  });

  describe('the pages and the summaries', () => {
    const many = (count: number) => Array.from({ length: count }, (_, index) => sectionRecord(`t${index}`, 10_000 - index));

    it('shows the first 100 rows and adds 100 with "more", counting all takes in the title', async () => {
      await openHistory(many(230));
      expect(root.querySelectorAll('[data-history-row]')).toHaveLength(100);
      expect(text('[data-history-title]')).toBe('기록 · 테이크 230개');

      control('[data-action="history-more"]').click();
      expect(root.querySelectorAll('[data-history-row]')).toHaveLength(200);
      control('[data-action="history-more"]').click();
      expect(root.querySelectorAll('[data-history-row]')).toHaveLength(230);
      expect(root.querySelector('[data-action="history-more"]')).toBeNull();
    });

    it('reads the spots of the shown rows only, and of each take once, also after more rows were added', async () => {
      const summary = vi.spyOn(historyList, 'historySummaryOf');
      await openHistory(many(150));
      expect(summary).toHaveBeenCalledTimes(100);

      control('[data-action="history-more"]').click();
      expect(summary).toHaveBeenCalledTimes(150);
      app().setLanguagePreference('en');
      expect(summary).toHaveBeenCalledTimes(150);
    });

    it('does not read the samples of a free or whole take for a summary the row does not show', async () => {
      const summary = vi.spyOn(historyList, 'historySummaryOf');
      await openHistory(Array.from({ length: 30 }, (_, index) => freeRecord(`f${index}`, 10_000 - index)));
      expect(root.querySelectorAll('[data-history-row]')).toHaveLength(30);
      expect(summary).not.toHaveBeenCalled();
    });

    function app(): LocalPracticeApp {
      return apps[apps.length - 1];
    }

    it('starts from the first page again when the tab is entered again', async () => {
      await openHistory(many(230));
      control('[data-action="history-more"]').click();
      control('[data-tab-bar] [data-action="open-home"]').click();
      control('[data-tab-bar] [data-action="open-history"]').click();
      await vi.waitFor(() => expect(root.querySelectorAll('[data-history-row]')).toHaveLength(100));
    });
  });

  it('shows no row of the earlier visit while the new read is not finished, and reads again on every visit (SDD 세부 결정 4)', async () => {
    const reads: Array<(records: readonly HistoryRecord[]) => void> = [];
    let first = true;
    const onListHistory = vi.fn(() => {
      if (first) {
        first = false;
        return Promise.resolve([sectionRecord('a', 2_000), sectionRecord('b', 1_000)]);
      }
      return new Promise<readonly HistoryRecord[]>((resolve) => {
        reads.push(resolve);
      });
    });
    mount([], { onListHistory });
    control('[data-tab-bar] [data-action="open-history"]').click();
    await vi.waitFor(() => expect(root.querySelectorAll('[data-history-row]')).toHaveLength(2));
    control('[data-tab-bar] [data-action="open-home"]').click();

    control('[data-tab-bar] [data-action="open-history"]').click();

    expect(onListHistory).toHaveBeenCalledTimes(2);
    expect(root.querySelectorAll('[data-history-row]')).toHaveLength(0);
    expect(text('[data-history-title]')).toBe('기록');
    expect(root.querySelector('[data-history-empty]')).toBeNull();
    reads[0]([sectionRecord('b', 1_000)]);
    await vi.waitFor(() => expect(root.querySelectorAll('[data-history-row]')).toHaveLength(1));
    expect(text('[data-history-title]')).toBe('기록 · 테이크 1개');
  });

  it('does not read the audio of any take to list them', async () => {
    const onOpenSavedRecording = vi.fn(async () => null);
    await openHistory([sectionRecord('a', 2_000), freeRecord('f', 1_000)], { onOpenSavedRecording });
    expect(root.querySelectorAll('[data-history-row]')).toHaveLength(2);
    expect(onOpenSavedRecording).not.toHaveBeenCalled();
  });

  it('reports the History view to the ads, whose banner belongs to Home alone', async () => {
    const onViewChange = vi.fn();
    await openHistory([sectionRecord('a', 2_000)], { onViewChange });
    expect(onViewChange).toHaveBeenLastCalledWith('history');
  });

  it('draws the tab in the language that is set', async () => {
    const app = await openHistory([sectionRecord('a', 2_000)]);
    app.setLanguagePreference('en');
    expect(text('[data-history-title]')).toBe('History · 1 take');
    expect(text('[data-action="open-history"]')).toBe('History');
  });
});
