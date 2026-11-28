// @vitest-environment jsdom

import { renderApp as renderProductionApp, type LocalPracticeApp, type RenderAppOptions } from '../../src/ui/app';
import { takeReviewCopy, uiFeedbackMessage } from '../../src/i18n/catalog';
import type { Segment } from '../../src/domain/models';
import type { SavedSection } from '../../src/domain/sections';
import type { PracticeTemplate } from '../../src/storage/local-store';
import type { ReviewTake } from '../../src/practice/take-review';
import { recordingFor, TakeRig } from '../practice/fixtures/take-review-rig';

// redesign-2026-11.md §6 R3-2, "부분만 연습": the temporary range one second either side of a spot, the label and
// the button that ends it, and every way the range is edited while it hangs (it changes the temporary range and
// saves nothing) or ended.
const A = 10;
const B = 20;
const STORED: Segment = { startSec: A, endSec: B, sourceDurationSec: 120 };
const SPOT_STARTS = [1, 3, 5].map((offset) => A + offset);
const VERSE: SavedSection = { id: 's-verse', name: '1절', startSec: 30, endSec: 50, memo: '' };

function createTemplate(overrides: Partial<PracticeTemplate> = {}): PracticeTemplate {
  return {
    id: 'song-1',
    name: 'Chorus',
    type: 'song',
    source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 120, sizeBytes: 10, decodeStatus: 'ready', blobKey: 'song-1:source', waveformPeaks: [0.3, 0.6] },
    segment: STORED,
    semitoneShift: 0,
    loopCount: 3,
    restSeconds: 2,
    referencePitches: [{ timeSec: A, midi: 60, origin: 'manual' }],
    sections: [VERSE],
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  };
}

function takeOf(): ReviewTake {
  const rig = new TakeRig({});
  for (const [offset, deviation] of [[1, -90], [3, 100], [5, -200]] as const) {
    rig.sing(A + offset, A + offset + 1, 60, deviation).mark(A + offset + 1);
  }
  return rig.sing(A + 8, A + 9.2, 60, 0).mark(A + 9.2).take();
}

describe('the temporary range of a spot (redesign §6 R3-2)', () => {
  let root: HTMLDivElement;
  let apps: LocalPracticeApp[] = [];
  let position: number | null = 14;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.append(root);
    vi.stubGlobal('scrollTo', vi.fn());
    URL.createObjectURL = vi.fn(() => 'blob:take-audio');
    URL.revokeObjectURL = vi.fn();
    position = 14;
  });

  afterEach(() => {
    apps.forEach((app) => app.destroy());
    apps = [];
    root.remove();
    vi.unstubAllGlobals();
  });

  async function openPractice(options: RenderAppOptions = {}, template = createTemplate()) {
    const onTemporaryRangeChange = vi.fn();
    const onPracticeRangeChange = vi.fn(async (templateId: string, segment: Segment | null) => createTemplate({ id: templateId, segment }));
    const onPracticeSectionsChange = vi.fn(async (templateId: string, sections: SavedSection[]) => createTemplate({ id: templateId, sections }));
    const onPracticeVisitEnded = vi.fn();
    const app = renderProductionApp(root, {
      locale: 'ko',
      languagePreference: 'ko',
      onStartPitchMonitor: () => undefined,
      onOpenTemplate: async () => template,
      playbackSourceSec: () => position,
      createReviewAudio: () => ({ currentTime: 0, play: () => Promise.resolve(), pause: () => undefined, addEventListener: () => undefined, removeEventListener: () => undefined }),
      onTemporaryRangeChange,
      onPracticeRangeChange,
      onPracticeSectionsChange,
      onPracticeVisitEnded,
      ...options
    });
    apps.push(app);
    app.setTemplates([template]);
    root.querySelector<HTMLButtonElement>('[data-action="open-template"][data-template-id="song-1"]')?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-view="practice"]')).not.toBeNull());
    return { app, onTemporaryRangeChange, onPracticeRangeChange, onPracticeSectionsChange, onPracticeVisitEnded };
  }

  const control = <T extends Element = HTMLButtonElement>(selector: string) => {
    const element = root.querySelector<T>(selector);
    if (!element) {
      throw new Error(`nothing matches ${selector}`);
    }
    return element;
  };
  const text = (selector: string) => root.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? null;
  const temporaryLine = () => root.querySelector<HTMLElement>('[data-practice-temporary]');
  const showsTemporary = () => temporaryLine() !== null && temporaryLine()?.hidden === false;
  const abButton = (edge: 'start' | 'end') => control(`[data-practice-media] [data-action="tap-range-${edge}"]`);

  /** Shows the take of three spots and practices the spot at `index` of its list. */
  async function practiceSpot(index = 0, options: RenderAppOptions = {}) {
    const opened = await openPractice(options);
    const take = takeOf();
    opened.app.showTakeReview({ recording: recordingFor(take, false), songTakes: [take] });
    control(`[data-review-spot][data-spot-index="${index}"]`).click();
    control('[data-action="review-practice-spot"]').click();
    return opened;
  }

  async function openRangeSheet() {
    control('[data-action="open-range-sheet"]').click();
    await vi.waitFor(() => expect(root.querySelector<HTMLElement>('[data-sheet-layer="range"]')?.hidden).toBe(false));
  }

  const lastTemporary = (mock: ReturnType<typeof vi.fn>) => mock.mock.calls.at(-1) as [string, Segment | null, Segment | null];

  describe('starting it from a spot', () => {
    it('closes the sheet and hangs the range a second either side of the first spot, cut to the section, without saving it', async () => {
      const { onTemporaryRangeChange, onPracticeRangeChange } = await practiceSpot();

      expect(root.querySelector('[data-sheet-layer="take-review"]')).toBeNull();
      expect(onTemporaryRangeChange).toHaveBeenCalledOnce();
      const [templateId, segment, restore] = lastTemporary(onTemporaryRangeChange);
      expect(templateId).toBe('song-1');
      expect(segment?.startSec).toBe(A);
      expect(segment?.endSec).toBeGreaterThan(A + 1);
      expect(segment?.endSec).toBeLessThan(A + 3.5);
      expect(segment?.sourceDurationSec).toBe(120);
      expect(restore).toEqual(STORED);
      expect(onPracticeRangeChange).not.toHaveBeenCalled();
    });

    it('uses the row that was chosen in the list', async () => {
      const { onTemporaryRangeChange } = await practiceSpot(2);

      const [, segment] = lastTemporary(onTemporaryRangeChange);
      expect(segment?.startSec).toBeGreaterThan(SPOT_STARTS[2] - 1.5);
      expect(segment?.startSec).toBeLessThan(SPOT_STARTS[2] - 0.5);
      expect((segment?.endSec ?? 0) - (segment?.startSec ?? 0)).toBeCloseTo(2, 5);
    });

    it('shows the label and the button that goes back, one line, and the range of the spot on the A and B buttons', async () => {
      const { onTemporaryRangeChange } = await practiceSpot(1);

      expect(showsTemporary()).toBe(true);
      expect(text('[data-practice-temporary] [data-temporary-label]')).toBe(takeReviewCopy('ko').temporarySection);
      expect(text('[data-practice-temporary] [data-action="end-temporary-range"]')).toBe(takeReviewCopy('ko').backToSection);
      const [, segment] = lastTemporary(onTemporaryRangeChange);
      expect(abButton('start').textContent).toContain(`0:${String(Math.floor(segment?.startSec ?? 0)).padStart(2, '0')}`);
      expect(text('[data-transport-range]')).not.toBe('');
    });

    it('is not shown before a spot is practised', async () => {
      await openPractice();

      expect(showsTemporary()).toBe(false);
    });

    it('plays the range right there while the song is paused, without a next-pass note', async () => {
      const opened = await openPractice();
      opened.app.setPlaybackState('paused');
      const take = takeOf();
      opened.app.showTakeReview({ recording: recordingFor(take, false), songTakes: [take] });

      control('[data-action="review-practice-spot"]').click();

      expect(text('.practice-message')).not.toBe(uiFeedbackMessage('ko', 'queued-range'));
      expect(opened.onTemporaryRangeChange).toHaveBeenCalledOnce();
      expect(opened.onTemporaryRangeChange).toHaveBeenCalledWith('song-1', expect.anything(), STORED, true);
    });

    it('leaves the next-pass note to the practice wiring, which says it only when the move waits', async () => {
      const opened = await openPractice();
      opened.app.setPlaybackState('playing');
      opened.app.setRecordingState('take-recording');
      const take = takeOf();
      opened.app.showTakeReview({ recording: recordingFor(take, false), songTakes: [take] });

      control('[data-action="review-practice-spot"]').click();
      opened.app.setRecordingState('idle');

      expect(text('.practice-message')).not.toBe(uiFeedbackMessage('ko', 'queued-range'));
      opened.app.showQueuedRangeNote();
      expect(text('.practice-message')).toBe(uiFeedbackMessage('ko', 'queued-range'));
    });
  });

  describe('a second spot while one hangs', () => {
    it('replaces the temporary range and still goes back to the original range', async () => {
      const { app, onTemporaryRangeChange } = await practiceSpot(0);
      const [, first] = lastTemporary(onTemporaryRangeChange);
      const take = takeOf();
      app.showTakeReview({ recording: recordingFor(take, false), songTakes: [take] });
      control('[data-review-spot][data-spot-index="2"]').click();

      control('[data-action="review-practice-spot"]').click();

      const [, second, restore] = lastTemporary(onTemporaryRangeChange);
      expect(second?.startSec).toBeGreaterThan(first?.startSec ?? 0);
      expect(restore).toEqual(STORED);
      control('[data-action="end-temporary-range"]').click();
      expect(lastTemporary(onTemporaryRangeChange)).toEqual(['song-1', null, STORED]);
    });
  });

  describe('editing the range while it hangs changes the temporary range and saves nothing', () => {
    it('moves an edge 0.1 s in the range sheet', async () => {
      const { onTemporaryRangeChange, onPracticeRangeChange } = await practiceSpot();
      const [, hung] = lastTemporary(onTemporaryRangeChange);
      await openRangeSheet();

      control('[data-action="range-end-later"]').click();

      const [, moved, restore] = lastTemporary(onTemporaryRangeChange);
      expect(moved?.startSec).toBe(hung?.startSec);
      expect(moved?.endSec).toBeCloseTo((hung?.endSec ?? 0) + 0.1, 5);
      expect(restore).toEqual(STORED);
      expect(onPracticeRangeChange).not.toHaveBeenCalled();
      expect(showsTemporary()).toBe(true);
    });

    it('moves the start 0.1 s earlier in the range sheet', async () => {
      const { onTemporaryRangeChange, onPracticeRangeChange } = await practiceSpot(1);
      const [, hung] = lastTemporary(onTemporaryRangeChange);
      await openRangeSheet();

      control('[data-action="range-start-earlier"]').click();

      const [, moved] = lastTemporary(onTemporaryRangeChange);
      expect(moved?.startSec).toBeCloseTo((hung?.startSec ?? 0) - 0.1, 5);
      expect(moved?.endSec).toBe(hung?.endSec);
      expect(onPracticeRangeChange).not.toHaveBeenCalled();
    });

    it('sets an edge at the play position with an A or B tap', async () => {
      const { app, onTemporaryRangeChange, onPracticeRangeChange } = await practiceSpot(1);
      app.setPlaybackState('playing');
      position = 13.5;
      app.setPlaybackState('playing');
      const [, hung] = lastTemporary(onTemporaryRangeChange);
      expect(hung?.startSec).toBeLessThan(13.5);

      abButton('end').click();

      const [, tapped, restore] = lastTemporary(onTemporaryRangeChange);
      expect(tapped?.endSec).toBeCloseTo(13.5, 1);
      expect(tapped?.startSec).toBe(hung?.startSec);
      expect(restore).toEqual(STORED);
      expect(onPracticeRangeChange).not.toHaveBeenCalled();
    });

    it('moves an edge by dragging its handle', async () => {
      const { onTemporaryRangeChange, onPracticeRangeChange } = await practiceSpot(1);
      const [, hung] = lastTemporary(onTemporaryRangeChange);
      const track = control('[data-practice-range-track]');
      track.getBoundingClientRect = () => ({ left: 0, width: 240, top: 0, height: 44, right: 240, bottom: 44, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
      const end = control('[data-range-handle="end"]');
      const drag = (type: string, clientX: number) => end.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX, clientY: 22, pointerId: 1, isPrimary: true }));
      const handleX = (hung?.endSec ?? 0) / 0.5;

      drag('pointerdown', handleX);
      drag('pointermove', handleX + 10);
      drag('pointerup', handleX + 10);

      const [, dragged, restore] = lastTemporary(onTemporaryRangeChange);
      expect(dragged?.endSec).toBeCloseTo((hung?.endSec ?? 0) + 5, 0);
      expect(restore).toEqual(STORED);
      expect(onPracticeRangeChange).not.toHaveBeenCalled();
      expect(showsTemporary()).toBe(true);
    });

    it('is not overwritten when a range that was being saved before it fails, and ends at the stored range', async () => {
      let rejectSave: (error: Error) => void = () => undefined;
      const failing = new Promise<never>((_resolve, reject) => {
        rejectSave = reject;
      });
      const { app, onTemporaryRangeChange } = await openPractice({ onPracticeRangeChange: () => failing });
      await openRangeSheet();
      control('[data-action="range-end-later"]').click();
      control('[data-sheet="range"] [data-action="close-sheet"]').click();
      const take = takeOf();
      app.showTakeReview({ recording: recordingFor(take, false), songTakes: [take] });
      control('[data-action="review-practice-spot"]').click();
      const [, hung] = lastTemporary(onTemporaryRangeChange);

      rejectSave(new Error('quota exceeded'));
      await vi.waitFor(() => expect(text('[data-practice-failure]')).not.toBe(''));

      expect(showsTemporary()).toBe(true);
      expect(abButton('end').textContent).toContain(`0:${String(Math.floor(hung?.endSec ?? 0)).padStart(2, '0')}`);
      control('[data-action="end-temporary-range"]').click();
      expect(lastTemporary(onTemporaryRangeChange)).toEqual(['song-1', null, STORED]);
      expect(abButton('end').textContent).toContain('0:20');
    });
  });

  describe('ending it', () => {
    it('goes back to the range it hung from with the button, saving nothing', async () => {
      const { onTemporaryRangeChange, onPracticeRangeChange } = await practiceSpot(1);

      control('[data-action="end-temporary-range"]').click();

      expect(lastTemporary(onTemporaryRangeChange)).toEqual(['song-1', null, STORED]);
      expect(showsTemporary()).toBe(false);
      expect(abButton('start').textContent).toContain('0:10');
      expect(abButton('end').textContent).toContain('0:20');
      expect(onPracticeRangeChange).not.toHaveBeenCalled();
    });

    it('goes back to the range that was being saved when the practice began, not the older stored one', async () => {
      const { app, onTemporaryRangeChange } = await openPractice();
      await openRangeSheet();
      control('[data-action="range-end-later"]').click();
      control('[data-sheet="range"] [data-action="close-sheet"]').click();
      const take = takeOf();
      app.showTakeReview({ recording: recordingFor(take, false), songTakes: [take] });
      control('[data-action="review-practice-spot"]').click();

      control('[data-action="end-temporary-range"]').click();

      expect(lastTemporary(onTemporaryRangeChange)[2]).toEqual({ ...STORED, endSec: 20.1 });
    });

    it('ends when a saved section is picked, which becomes the stored range', async () => {
      const { onTemporaryRangeChange, onPracticeRangeChange } = await practiceSpot(1);
      await openRangeSheet();

      control('[data-action="select-section"][data-section-id="s-verse"]').click();

      // One move: the hanging range ends into the picked one, which plays from its own A; storing it moves nothing more.
      expect(onTemporaryRangeChange).toHaveBeenCalledTimes(2);
      expect(lastTemporary(onTemporaryRangeChange)).toEqual(['song-1', null, { startSec: 30, endSec: 50, sourceDurationSec: 120 }]);
      expect(onPracticeRangeChange).toHaveBeenCalledOnce();
      expect(onPracticeRangeChange).toHaveBeenCalledWith('song-1', { startSec: 30, endSec: 50, sourceDurationSec: 120 });
      expect(showsTemporary()).toBe(false);
      expect(abButton('start').textContent).toContain('0:30');
    });

    it('ends when the range is saved as a section, which stores the temporary range as the current one', async () => {
      const { onTemporaryRangeChange, onPracticeRangeChange, onPracticeSectionsChange } = await practiceSpot(1);
      const [, hung] = lastTemporary(onTemporaryRangeChange);
      await openRangeSheet();

      control('[data-action="save-section"]').click();

      // The range is written only once the section is stored.
      await vi.waitFor(() => expect(onPracticeRangeChange).toHaveBeenCalledOnce());
      expect(onPracticeRangeChange).toHaveBeenCalledWith('song-1', hung);
      expect(onPracticeSectionsChange).toHaveBeenCalledOnce();
      const saved = onPracticeSectionsChange.mock.calls[0]?.[1] ?? [];
      expect(saved.at(-1)).toMatchObject({ startSec: hung?.startSec, endSec: hung?.endSec });
      // The range shown does not change, so the hanging range ends into itself: nothing is played again.
      expect(lastTemporary(onTemporaryRangeChange)).toEqual(['song-1', null, hung]);
      expect(showsTemporary()).toBe(false);
      expect(abButton('start').textContent).toContain(`0:${String(Math.floor(hung?.startSec ?? 0)).padStart(2, '0')}`);
    });

    it('writes nothing of the temporary range when the section cannot be saved, and the temporary range stays', async () => {
      const onPracticeSectionsChange = vi.fn(async () => {
        throw new Error('disk full');
      });
      const { onTemporaryRangeChange, onPracticeRangeChange } = await practiceSpot(1, { onPracticeSectionsChange });
      const [, hung] = lastTemporary(onTemporaryRangeChange);
      await openRangeSheet();

      control('[data-action="save-section"]').click();
      await vi.waitFor(() => expect(onPracticeSectionsChange).toHaveBeenCalledOnce());
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(onPracticeRangeChange).not.toHaveBeenCalled();
      expect(lastTemporary(onTemporaryRangeChange)[1]).toEqual(hung);
      expect(showsTemporary()).toBe(true);
    });

    it('ends when the student leaves Practice, and a later visit shows the stored range', async () => {
      const { onPracticeVisitEnded } = await practiceSpot(1);

      control('[data-action="open-library"]').click();
      await vi.waitFor(() => expect(root.querySelector('[data-view="home"]')).not.toBeNull());
      expect(onPracticeVisitEnded).toHaveBeenCalled();
      root.querySelector<HTMLButtonElement>('[data-action="open-template"][data-template-id="song-1"]')?.click();
      await vi.waitFor(() => expect(root.querySelector('[data-view="practice"]')).not.toBeNull());

      expect(showsTemporary()).toBe(false);
      expect(abButton('start').textContent).toContain('0:10');
      expect(abButton('end').textContent).toContain('0:20');
    });
  });
});
