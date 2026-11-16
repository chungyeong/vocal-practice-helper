// @vitest-environment jsdom

import { renderApp as renderProductionApp, type LocalPracticeApp, type RenderAppOptions } from '../../src/ui/app';
import { guideCopy } from '../../src/i18n/catalog';
import type { SavedSection } from '../../src/domain/sections';
import type { LocalRecording, PracticeTemplate, RecordingSummary } from '../../src/storage/local-store';
import type { ReviewTake } from '../../src/practice/take-review';
import type { ReviewAudio } from '../../src/ui/take-review-controller';
import { recordingFor, TakeRig } from '../practice/fixtures/take-review-rig';

// redesign-2026-11.md §6 R3-5: the button that makes a take the guide reference of a YouTube section, on the S5 sheet,
// the full screen of a past take and S6, with its question, its saved and failure lines and the back that closes the question.
const A = 10;
const CHORUS: SavedSection = { id: 's-1', name: '후렴', startSec: A, endSec: 20, memo: '' };

function youtubeSong(overrides: Partial<PracticeTemplate> = {}): PracticeTemplate {
  return {
    id: 'song-1',
    name: 'Video',
    type: 'song',
    source: { kind: 'youtube', videoId: 'dQw4w9WgXcQ', title: 'Song', durationSec: 200, blobKey: null },
    segment: { startSec: A, endSec: 20, sourceDurationSec: 200 },
    semitoneShift: 0,
    loopCount: 3,
    restSeconds: 2,
    referencePitches: [],
    sections: [CHORUS],
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  };
}

function fileSong(): PracticeTemplate {
  return { ...youtubeSong(), source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 120, sizeBytes: 10, decodeStatus: 'ready', blobKey: 'song-1:source', waveformPeaks: [0.3, 0.6] } };
}

/** A take with a held note, of the source given. */
function takeOf(options: ConstructorParameters<typeof TakeRig>[0] = {}, source: 'youtube' | 'file' = 'youtube', voice: 'held' | 'short' | 'bursts' = 'held'): ReviewTake {
  const rig = new TakeRig(options);
  if (voice === 'held') {
    rig.sing(A + 1, A + 3, 60, 0).mark(A + 3).sing(A + 5, A + 7, 64, 0).mark(A + 7);
  } else if (voice === 'short') {
    rig.sing(A + 1, A + 1.5, 60, 0).mark(A + 1.5);
  } else {
    for (let index = 0; index < 6; index += 1) {
      rig.sing(A + index * 0.5, A + index * 0.5 + 0.2, 60, 0).mark(A + index * 0.5 + 0.2);
    }
  }
  const input = rig.take();
  return { ...input, take: { ...input.take, source } };
}

function summaryOf(recording: LocalRecording): RecordingSummary {
  return { id: recording.id, templateId: recording.templateId, templateName: 'Video', hasVideo: recording.hasVideo, durationMs: recording.durationMs, sizeBytes: 10, createdAt: recording.createdAt };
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

describe('the take as the guide reference of a YouTube section (redesign §6 R3-5)', () => {
  let root: HTMLDivElement;
  let apps: LocalPracticeApp[] = [];

  beforeEach(() => {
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
  });

  const control = <T extends Element = HTMLButtonElement>(selector: string) => {
    const element = root.querySelector<T>(selector);
    if (!element) {
      throw new Error(`nothing matches ${selector}`);
    }
    return element;
  };
  const text = (selector: string) => root.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? null;
  const view = () => root.querySelector('[data-view]')?.getAttribute('data-view');
  const sheetOpen = () => root.querySelector<HTMLElement>('[data-sheet-layer="take-review"]')?.hidden === false;
  const settle = async () => {
    for (let round = 0; round < 4; round += 1) {
      await Promise.resolve();
    }
  };

  function renderApp(options: RenderAppOptions = {}): LocalPracticeApp {
    const app = renderProductionApp(root, {
      locale: 'ko',
      languagePreference: 'ko',
      onStartPitchMonitor: () => undefined,
      createReviewAudio: () => new FakeAudio(),
      onSaveTakeGuide: async () => 'saved',
      ...options
    });
    apps.push(app);
    return app;
  }

  async function openPractice(options: RenderAppOptions = {}, template = youtubeSong()): Promise<LocalPracticeApp> {
    const app = renderApp({ onOpenTemplate: async () => template, ...options });
    app.setTemplates([template]);
    control(`[data-action="open-template"][data-template-id="${template.id}"]`).click();
    await vi.waitFor(() => expect(root.querySelector('[data-view="practice"]')).not.toBeNull());
    return app;
  }

  const show = (app: LocalPracticeApp, take: ReviewTake, songTakes: ReviewTake[] | null = [take]) => app.showTakeReview({ recording: recordingFor(take), songTakes });

  describe('the S5 sheet', () => {
    it('has the button for a YouTube take with a note, and none for a file take, a short voice or a song that is a file', async () => {
      const app = await openPractice();
      show(app, takeOf());
      expect(text('[data-sheet="take-review"] [data-action="review-use-as-guide"]')).toBe('이 테이크를 기준으로');
      expect(root.querySelector('[data-guide-none]')).toBeNull();
      app.handleBack();

      show(app, takeOf({}, 'file'));
      expect(root.querySelector('[data-action="review-use-as-guide"]')).toBeNull();
      expect(root.querySelector('[data-guide-none]')).toBeNull();
      app.handleBack();

      show(app, takeOf({}, 'youtube', 'short'));
      expect(root.querySelector('[data-action="review-use-as-guide"]')).toBeNull();
      expect(root.querySelector('[data-guide-none]')).toBeNull();
      expect(root.querySelector('[data-review-short-voice]')).not.toBeNull();
    });

    it('says in one line that no note was held long enough, instead of the button', async () => {
      const app = await openPractice();

      show(app, takeOf({}, 'youtube', 'bursts'));

      expect(text('[data-guide-none]')).toBe('기준으로 쓸 만큼 길게 머문 음이 없었어요');
      expect(root.querySelector('[data-action="review-use-as-guide"]')).toBeNull();
    });

    it('saves the notes of the take once on a press, then shows the saved line and no button', async () => {
      const onSaveTakeGuide = vi.fn<NonNullable<RenderAppOptions['onSaveTakeGuide']>>(async () => 'saved');
      const app = await openPractice({ onSaveTakeGuide });
      show(app, takeOf());

      const button = control('[data-action="review-use-as-guide"]');
      button.click();
      button.click();
      await settle();

      expect(onSaveTakeGuide).toHaveBeenCalledTimes(1);
      const [templateId, section, guide, confirmed] = onSaveTakeGuide.mock.calls[0] ?? [];
      expect(templateId).toBe('song-1');
      expect(section).toEqual({ startSec: A, endSec: 20 });
      expect(guide?.filter((event) => event.midi !== null).map((event) => [event.timeSec, event.midi, event.origin])).toEqual([[11, 60, 'take'], [15, 64, 'take']]);
      expect(confirmed).toBe(false);
      expect(text('[data-guide-saved]')).toBe('이 구간의 기준으로 저장했어요');
      expect(root.querySelector('[data-action="review-use-as-guide"]')).toBeNull();
    });

    it('shows the button again when the result is opened again: the saved line lasts for that visit only', async () => {
      const app = await openPractice();
      show(app, takeOf());
      control('[data-action="review-use-as-guide"]').click();
      await settle();
      expect(root.querySelector('[data-guide-saved]')).not.toBeNull();
      app.handleBack();

      show(app, takeOf());

      expect(root.querySelector('[data-guide-saved]')).toBeNull();
      expect(root.querySelector('[data-action="review-use-as-guide"]')).not.toBeNull();
    });

    it('asks first when the section holds a note, and cancel writes nothing and gives the focus back to the button', async () => {
      const onSaveTakeGuide = vi.fn<NonNullable<RenderAppOptions['onSaveTakeGuide']>>(async (_id, _section, _guide, confirmed) => (confirmed ? 'saved' : 'needs-confirm'));
      const app = await openPractice({ onSaveTakeGuide });
      show(app, takeOf());

      control('[data-action="review-use-as-guide"]').click();
      await settle();

      expect(text('[data-guide-dialog] h2')).toBe('이 구간의 기준을 이 테이크로 바꿀까요?');
      expect(document.activeElement).toBe(control('[data-action="cancel-guide-replace"]'));
      control('[data-action="cancel-guide-replace"]').click();
      expect(root.querySelector('[data-guide-dialog]')).toBeNull();
      expect(onSaveTakeGuide).toHaveBeenCalledTimes(1);
      expect(document.activeElement).toBe(control('[data-action="review-use-as-guide"]'));
    });

    it('saves confirmed after the student says yes, and shows the saved line', async () => {
      const onSaveTakeGuide = vi.fn<NonNullable<RenderAppOptions['onSaveTakeGuide']>>(async (_id, _section, _guide, confirmed) => (confirmed ? 'saved' : 'needs-confirm'));
      const app = await openPractice({ onSaveTakeGuide });
      show(app, takeOf());
      control('[data-action="review-use-as-guide"]').click();
      await settle();

      control('[data-action="confirm-guide-replace"]').click();
      await settle();

      expect(onSaveTakeGuide.mock.calls.map((call) => call[3])).toEqual([false, true]);
      expect(root.querySelector('[data-guide-dialog]')).toBeNull();
      expect(root.querySelector('[data-guide-saved]')).not.toBeNull();
    });

    it('says it could not save and lets the student press again', async () => {
      const onSaveTakeGuide = vi.fn<NonNullable<RenderAppOptions['onSaveTakeGuide']>>()
        .mockRejectedValueOnce(new Error('quota exceeded'))
        .mockResolvedValueOnce('saved');
      const app = await openPractice({ onSaveTakeGuide });
      show(app, takeOf());

      control('[data-action="review-use-as-guide"]').click();
      await settle();

      expect(text('[data-guide-message]')).toBe('기준을 저장하지 못했어요');
      expect(root.querySelector('[data-guide-saved]')).toBeNull();
      control('[data-action="review-use-as-guide"]').click();
      await settle();
      expect(root.querySelector('[data-guide-saved]')).not.toBeNull();
      expect(onSaveTakeGuide).toHaveBeenCalledTimes(2);
    });

    it('closes only the question on Android back and web back, then the sheet on the next back', async () => {
      const onOverlayOpenChange = vi.fn();
      const onSaveTakeGuide = vi.fn<NonNullable<RenderAppOptions['onSaveTakeGuide']>>(async () => 'needs-confirm');
      const app = await openPractice({ onSaveTakeGuide, onOverlayOpenChange });
      show(app, takeOf());
      control('[data-action="review-use-as-guide"]').click();
      await settle();

      window.dispatchEvent(new CustomEvent('vocaldrill:back'));

      expect(root.querySelector('[data-guide-dialog]')).toBeNull();
      expect(sheetOpen()).toBe(true);
      app.handleBack();
      expect(sheetOpen()).toBe(false);
      expect(view()).toBe('practice');
    });

    it('reports an overlay while the question is open', async () => {
      const onOverlayOpenChange = vi.fn();
      const app = await openPractice({ onSaveTakeGuide: async () => 'needs-confirm', onOverlayOpenChange });
      show(app, takeOf());
      control('[data-action="review-use-as-guide"]').click();
      await settle();

      expect(onOverlayOpenChange).toHaveBeenLastCalledWith(true);
      app.handleBack();
      expect(onOverlayOpenChange).toHaveBeenLastCalledWith(true);
    });
  });

  describe('the full screen of a past take', () => {
    async function openFullScreen(options: RenderAppOptions = {}, take = takeOf(), template = youtubeSong(), songThere = true) {
      const recording = recordingFor(take);
      const app = renderApp({
        onOpenTemplate: async () => template,
        onListRecordings: async () => [summaryOf(recording)],
        onOpenSavedRecording: async () => recording,
        onReadSongTakes: async () => [take],
        onReadTakeContext: async () => (songThere ? { name: 'Video', sections: [CHORUS], durationSec: 200 } : null),
        ...options
      });
      app.setTemplates([template]);
      control('[data-action="open-my-songs"]').click();
      control('[data-song-row="song-1"] [data-action="toggle-song-row"]').click();
      await vi.waitFor(() => expect(root.querySelector('[data-action="open-take"]')).not.toBeNull());
      control('[data-action="open-take"]').click();
      await vi.waitFor(() => expect(view()).toBe('take-review'));
      return app;
    }

    it('has the button for a YouTube take and none for a file take or when the song is gone', async () => {
      await openFullScreen();
      expect(text('[data-take-review-screen] [data-action="review-use-as-guide"]')).toBe('이 테이크를 기준으로');
    });

    it('has no button for a file take', async () => {
      await openFullScreen({}, takeOf({}, 'file'), fileSong());
      expect(view()).toBe('take-review');
      expect(root.querySelector('[data-action="review-use-as-guide"]')).toBeNull();
    });

    it('has no button when the song is gone', async () => {
      await openFullScreen({}, takeOf(), youtubeSong(), false);
      expect(view()).toBe('take-review');
      expect(root.querySelector('[data-action="review-use-as-guide"]')).toBeNull();
      expect(root.querySelector('[data-guide-none]')).toBeNull();
    });

    it('saves, asks, and closes the question on back while staying on the page', async () => {
      const onSaveTakeGuide = vi.fn<NonNullable<RenderAppOptions['onSaveTakeGuide']>>(async (_id, _section, _guide, confirmed) => (confirmed ? 'saved' : 'needs-confirm'));
      const app = await openFullScreen({ onSaveTakeGuide });

      control('[data-action="review-use-as-guide"]').click();
      await settle();
      expect(root.querySelector('[data-guide-dialog]')).not.toBeNull();
      app.handleBack();

      expect(root.querySelector('[data-guide-dialog]')).toBeNull();
      expect(view()).toBe('take-review');
      control('[data-action="review-use-as-guide"]').click();
      await settle();
      control('[data-action="confirm-guide-replace"]').click();
      await settle();
      expect(text('[data-guide-saved]')).toBe('이 구간의 기준으로 저장했어요');
    });
  });

  describe('the question over the full screen when the comparison opens', () => {
    const THEN = () => takeOf({ id: 'then', createdAt: 1_000 });
    const NOW = () => takeOf({ id: 'now', createdAt: 2_000 });

    it('is closed by the comparison, so the first back closes the comparison and the question is not asked again behind it', async () => {
      const onSaveTakeGuide = vi.fn<NonNullable<RenderAppOptions['onSaveTakeGuide']>>(async () => 'needs-confirm');
      const recordings = new Map([['then', recordingFor(THEN())], ['now', recordingFor(NOW())]]);
      const app = renderApp({
        onSaveTakeGuide,
        onOpenTemplate: async () => youtubeSong(),
        onListRecordings: async () => [summaryOf(recordingFor(NOW()))],
        onOpenSavedRecording: async (id) => recordings.get(id) ?? null,
        onReadSongTakes: async () => [THEN(), NOW()],
        onReadTakeContext: async () => ({ name: 'Video', sections: [CHORUS], durationSec: 200 })
      });
      app.setTemplates([youtubeSong()]);
      control('[data-action="open-my-songs"]').click();
      control('[data-song-row="song-1"] [data-action="toggle-song-row"]').click();
      await vi.waitFor(() => expect(root.querySelector('[data-action="open-take"]')).not.toBeNull());
      control('[data-action="open-take"]').click();
      await vi.waitFor(() => expect(view()).toBe('take-review'));
      control('[data-action="review-use-as-guide"]').click();
      await settle();
      expect(root.querySelector('[data-guide-dialog]')).not.toBeNull();

      control('[data-action="review-compare"]').click();
      await vi.waitFor(() => expect(root.querySelector('[data-compare-layer]')).not.toBeNull());
      app.handleBack();

      expect(root.querySelector('[data-compare-layer]')).toBeNull();
      expect(root.querySelector('[data-guide-dialog]')).toBeNull();
      expect(view()).toBe('take-review');
      expect(onSaveTakeGuide).toHaveBeenCalledTimes(1);
      expect(root.querySelector('[data-action="review-use-as-guide"]')).not.toBeNull();
    });
  });

  describe('S6, the comparison', () => {
    const THEN = () => takeOf({ id: 'then', createdAt: 1_000 });
    const NOW = () => takeOf({ id: 'now', createdAt: 2_000 });

    async function openCompare(options: RenderAppOptions = {}) {
      const app = await openPractice({ onReadSongTakes: async () => [THEN(), NOW()], onOpenSavedRecording: async (id) => recordingFor(id === 'then' ? THEN() : NOW()), ...options });
      show(app, NOW(), [THEN(), NOW()]);
      control('[data-action="review-compare"]').click();
      await vi.waitFor(() => expect(root.querySelector('[data-compare-layer]')).not.toBeNull());
      return app;
    }

    it('puts the button under the cards and saves the current take', async () => {
      const onSaveTakeGuide = vi.fn<NonNullable<RenderAppOptions['onSaveTakeGuide']>>(async () => 'saved');
      await openCompare({ onSaveTakeGuide });

      expect(root.querySelector('[data-compare-layer] [data-action="review-use-as-guide"]')).not.toBeNull();
      control('[data-compare-layer] [data-action="review-use-as-guide"]').click();
      await settle();

      expect(onSaveTakeGuide).toHaveBeenCalledTimes(1);
      expect(onSaveTakeGuide.mock.calls[0]?.[0]).toBe('song-1');
      expect(text('[data-compare-layer] [data-guide-saved]')).toBe('이 구간의 기준으로 저장했어요');
    });

    it('closes its question on back before the layer, and has no state left from the sheet', async () => {
      const app = await openCompare({ onSaveTakeGuide: async () => 'needs-confirm' });
      expect(root.querySelector('[data-guide-saved]')).toBeNull();
      control('[data-compare-layer] [data-action="review-use-as-guide"]').click();
      await settle();
      expect(root.querySelector('[data-compare-layer] [data-guide-dialog]')).not.toBeNull();

      app.handleBack();

      expect(root.querySelector('[data-guide-dialog]')).toBeNull();
      expect(root.querySelector('[data-compare-layer]')).not.toBeNull();
      app.handleBack();
      expect(root.querySelector('[data-compare-layer]')).toBeNull();
    });
  });

  it('writes the lines in each language', async () => {
    const app = renderApp({ locale: 'en', languagePreference: 'en', onOpenTemplate: async () => youtubeSong() });
    app.setTemplates([youtubeSong()]);
    control('[data-action="open-template"][data-template-id="song-1"]').click();
    await vi.waitFor(() => expect(root.querySelector('[data-view="practice"]')).not.toBeNull());
    show(app, takeOf());
    expect(text('[data-action="review-use-as-guide"]')).toBe(guideCopy('en').useAsGuide);
  });
});
