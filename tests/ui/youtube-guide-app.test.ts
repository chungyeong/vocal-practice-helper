// @vitest-environment jsdom

import { renderApp as renderProductionApp, type LocalPracticeApp, type RenderAppOptions } from '../../src/ui/app';
import type { DetectedPitch } from '../../src/audio/pitch';
import type { RangeTest } from '../../src/practice/range-test';
import type { ReferencePitchEvent } from '../../src/practice/reference-pitch';
import type { PracticeTemplate } from '../../src/storage/local-store';

// redesign-2026-11.md §6 R3-5: the key row of S4a for a YouTube song (the recommended key chip, "음역 찾기"), the row that
// releases a take as the guide, and the range test opened from a YouTube song.
const SONG_ID = 'song-1';
// 60..72 inside the range 10..20; against a range of 55..67 the recommended key is -5.
const REFERENCE: ReferencePitchEvent[] = [
  { timeSec: 10, midi: 60, origin: 'take' },
  { timeSec: 15, midi: 72, origin: 'take' },
  { timeSec: 20, midi: null, origin: 'take' }
];
const RANGE: RangeTest = { comfortLow: 55, comfortHigh: 67, strainHigh: 69, measuredAt: new Date(2026, 10, 16, 10).getTime() };
const WIDE: RangeTest = { comfortLow: 40, comfortHigh: 90, strainHigh: null, measuredAt: new Date(2026, 10, 16, 10).getTime() };

function youtubeSong(overrides: Partial<PracticeTemplate> = {}): PracticeTemplate {
  return {
    id: SONG_ID,
    name: 'Video',
    type: 'song',
    source: { kind: 'youtube', videoId: 'dQw4w9WgXcQ', title: 'Song', durationSec: 120, blobKey: null },
    segment: { startSec: 10, endSec: 20, sourceDurationSec: 120 },
    semitoneShift: 0,
    loopCount: 3,
    restSeconds: 2,
    referencePitches: REFERENCE,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  };
}

const LABELS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

function pitch(timestampMs: number, midi: number): DetectedPitch {
  return { timestampMs, frequencyHz: 440, note: `${LABELS[midi % 12]}${Math.floor(midi / 12) - 1}`, cents: 0, confidence: 0.9, voiced: true };
}

describe('a YouTube song in Practice with a reference made from a take (redesign §6 R3-5)', () => {
  let root: HTMLDivElement;
  let apps: LocalPracticeApp[] = [];
  let pitchCallbacks: Array<(pitch: DetectedPitch) => void> = [];
  let starts: Array<() => void> = [];

  beforeEach(() => {
    window.history.replaceState(null, '');
    root = document.createElement('div');
    document.body.append(root);
    vi.stubGlobal('scrollTo', vi.fn());
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
  });

  afterEach(async () => {
    apps.forEach((app) => app.destroy());
    apps = [];
    pitchCallbacks = [];
    starts = [];
    root.remove();
    vi.unstubAllGlobals();
    await new Promise((resolve) => {
      setTimeout(resolve, 10);
    });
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
  const chip = () => root.querySelector<HTMLButtonElement>('[data-key-chip]');
  const settle = async () => {
    for (let round = 0; round < 4; round += 1) {
      await Promise.resolve();
    }
  };

  async function openSheetWith(options: RenderAppOptions = {}, song = youtubeSong()): Promise<LocalPracticeApp> {
    const app = renderProductionApp(root, {
      locale: 'ko',
      languagePreference: 'ko',
      onStartPitchMonitor: () => undefined,
      onStartRangeMonitor: (onPitch) => new Promise<void>((resolve) => {
        pitchCallbacks.push(onPitch);
        starts.push(resolve);
      }),
      onStopRangeMonitor: () => undefined,
      onOpenTemplate: async () => song,
      onLeavePractice: async () => true,
      ...options
    });
    apps.push(app);
    app.setTemplates([song]);
    control(`[data-action="open-template"][data-template-id="${SONG_ID}"]`).click();
    await vi.waitFor(() => expect(root.querySelector('[data-view="practice"]')).not.toBeNull());
    control('[data-action="open-practice-settings"]').click();
    return app;
  }

  describe('the key row', () => {
    it('shows "권장 키 −5 → 내 파일로 연습" in place of the sentence when the range has a reference, a range is saved and the key is not 0', async () => {
      await openSheetWith({ rangeTests: [RANGE] });

      expect(text('[data-key-chip]')).toBe('권장 키 −5 → 내 파일로 연습');
      expect(chip()?.dataset.action).toBe('pick-song-file');
      expect(root.querySelector('[data-youtube-key-hint]')).toBeNull();
    });

    it('opens the file picker once on a press and leaves the key and the song as they are', async () => {
      const onSemitoneSet = vi.fn();
      await openSheetWith({ rangeTests: [RANGE], onSemitoneSet });
      const picker = control<HTMLInputElement>('input[data-song-file-input]');
      const opened = vi.fn((event: Event) => event.preventDefault());
      picker.addEventListener('click', opened);

      chip()?.click();

      expect(opened).toHaveBeenCalledTimes(1);
      expect(onSemitoneSet).not.toHaveBeenCalled();
      expect(view()).toBe('practice');
    });

    it('keeps the sentence when the key is 0', async () => {
      await openSheetWith({ rangeTests: [WIDE] });

      expect(chip()).toBeNull();
      expect(text('[data-youtube-key-hint]')).toBe('키를 바꾸려면 내 파일로 연습하세요');
    });

    it('shows "음역 찾기" next to the sentence when there is a reference and no range yet, and opens the range test', async () => {
      await openSheetWith();

      expect(text('[data-youtube-key-hint]')).toBe('키를 바꾸려면 내 파일로 연습하세요');
      expect(text('[data-key-chip]')).toBe('음역 찾기');
      expect(chip()?.dataset.keyChip).toBe('find');
      chip()?.click();
      await vi.waitFor(() => expect(view()).toBe('range-test'));
    });

    // The notes outside the range are 80, far above the measured range (55..67): were they counted, the song would
    // recommend a key and a chip would show. They are not the reference of this range.
    const OUTSIDE_ONLY = [{ timeSec: 0, midi: null, origin: 'take' as const }, { timeSec: 50, midi: 80, origin: 'take' as const }, { timeSec: 55, midi: null, origin: 'take' as const }];
    it.each([
      ['no reference', youtubeSong({ referencePitches: [] })],
      ['a reference of rests only', youtubeSong({ referencePitches: [{ timeSec: 10, midi: null, origin: 'take' }] })],
      ['a reference whose notes are all outside the range', youtubeSong({ referencePitches: OUTSIDE_ONLY })]
    ])('keeps only the sentence for %s, with a measured range', async (_name, song) => {
      await openSheetWith({ rangeTests: [RANGE] }, song);

      expect(chip()).toBeNull();
      expect(text('[data-youtube-key-hint]')).toBe('키를 바꾸려면 내 파일로 연습하세요');
    });

    it.each([
      ['no reference', youtubeSong({ referencePitches: [] })],
      ['a reference of rests only', youtubeSong({ referencePitches: [{ timeSec: 10, midi: null, origin: 'take' }] })],
      ['a reference whose notes are all outside the range', youtubeSong({ referencePitches: OUTSIDE_ONLY })]
    ])('offers no range test either for %s, with no measured range', async (_name, song) => {
      await openSheetWith({}, song);

      expect(chip()).toBeNull();
      expect(text('[data-youtube-key-hint]')).toBe('키를 바꾸려면 내 파일로 연습하세요');
    });

    it('reads the range with the rounding of the stored times: a spot range of 12.4826 s starts on the note saved at 12.483 s', async () => {
      const song = youtubeSong({
        segment: { startSec: 12.4826, endSec: 14.4826, sourceDurationSec: 120 },
        referencePitches: [
          { timeSec: 10, midi: 50, origin: 'take' }, { timeSec: 12.483, midi: 67, origin: 'take' },
          { timeSec: 13.9, midi: null, origin: 'take' }, { timeSec: 14.483, midi: 50, origin: 'take' }
        ]
      });

      await openSheetWith({ rangeTests: [{ comfortLow: 60, comfortHigh: 72, strainHigh: null, measuredAt: RANGE.measuredAt }] }, song);

      expect(chip()).toBeNull();
      expect(text('[data-youtube-key-hint]')).toBe('키를 바꾸려면 내 파일로 연습하세요');
    });

    it('follows the reference while the sheet is open: it appears when a reference arrives and goes when it is gone', async () => {
      const app = await openSheetWith({ rangeTests: [RANGE] }, youtubeSong({ referencePitches: [] }));
      expect(chip()).toBeNull();

      app.setPracticeReference(SONG_ID, REFERENCE);
      expect(text('[data-key-chip]')).toBe('권장 키 −5 → 내 파일로 연습');

      app.setPracticeReference(SONG_ID, []);
      expect(chip()).toBeNull();
      expect(root.querySelector('[data-youtube-key-hint]')).not.toBeNull();
    });
  });

  describe('the row that releases the take', () => {
    const row = () => root.querySelector<HTMLElement>('[data-guide-release-row]');

    it('says "기준: 내 테이크 · 해제" while the current range holds a note made from a take', async () => {
      await openSheetWith();

      expect(row()?.textContent?.replace(/\s+/g, ' ').trim()).toBe('기준: 내 테이크 · 해제');
      expect(text('[data-action="release-guide"]')).toBe('해제');
    });

    it.each([
      ['a reference that is not from a take', youtubeSong({ referencePitches: [{ timeSec: 10, midi: 60, origin: 'manual' }, { timeSec: 20, midi: null, origin: 'manual' }] })],
      ['rests of a take only', youtubeSong({ referencePitches: [{ timeSec: 10, midi: null, origin: 'take' }] })],
      ['notes of a take outside the range', youtubeSong({ referencePitches: [{ timeSec: 0, midi: null, origin: 'take' }, { timeSec: 50, midi: 60, origin: 'take' }] })],
      ['a note of a take at B, which belongs to the next range', youtubeSong({ referencePitches: [{ timeSec: 20, midi: 60, origin: 'take' }] })]
    ])('has no row for %s', async (_name, song) => {
      await openSheetWith({}, song);

      expect(row()).toBeNull();
    });

    it('asks first, releases the range of the song once on yes, and the row goes', async () => {
      let app: LocalPracticeApp | null = null;
      const onReleaseTakeGuide = vi.fn(async () => {
        app?.setPracticeReference(SONG_ID, []);
      });
      app = await openSheetWith({ onReleaseTakeGuide });

      control('[data-action="release-guide"]').click();
      expect(text('[data-guide-release-dialog] h2')).toBe('이 구간의 내 테이크 기준을 해제할까요?');
      expect(onReleaseTakeGuide).not.toHaveBeenCalled();
      control('[data-action="confirm-guide-release"]').click();
      await settle();

      expect(onReleaseTakeGuide).toHaveBeenCalledExactlyOnceWith(SONG_ID, { startSec: 10, endSec: 20 });
      expect(row()).toBeNull();
      expect(root.querySelector('[data-guide-release-dialog]')).toBeNull();
    });

    it('changes nothing on cancel and puts the focus back on the button', async () => {
      const onReleaseTakeGuide = vi.fn(async () => undefined);
      await openSheetWith({ onReleaseTakeGuide });
      control('[data-action="release-guide"]').click();
      expect(document.activeElement).toBe(control('[data-action="cancel-guide-release"]'));

      control('[data-action="cancel-guide-release"]').click();

      expect(root.querySelector('[data-guide-release-dialog]')).toBeNull();
      expect(onReleaseTakeGuide).not.toHaveBeenCalled();
      expect(row()).not.toBeNull();
      expect(document.activeElement).toBe(control('[data-action="release-guide"]'));
    });

    it('says it could not be saved, keeps the row and lets the student try again', async () => {
      const onReleaseTakeGuide = vi.fn<NonNullable<RenderAppOptions['onReleaseTakeGuide']>>()
        .mockRejectedValueOnce(new Error('disk full'))
        .mockResolvedValueOnce(undefined);
      await openSheetWith({ onReleaseTakeGuide });
      control('[data-action="release-guide"]').click();
      control('[data-action="confirm-guide-release"]').click();
      await settle();

      expect(text('[data-guide-release-message]')).toBe('기준을 저장하지 못했어요');
      expect(row()).not.toBeNull();
      expect(root.querySelector('[data-guide-release-dialog]')).toBeNull();
      control('[data-action="release-guide"]').click();
      control('[data-action="confirm-guide-release"]').click();
      await settle();
      expect(onReleaseTakeGuide).toHaveBeenCalledTimes(2);
    });

    it('closes only the question on back, the sheet on the next back', async () => {
      const app = await openSheetWith({ onReleaseTakeGuide: async () => undefined });
      control('[data-action="release-guide"]').click();

      expect(app.handleBack()).toBe('handled');

      expect(root.querySelector('[data-guide-release-dialog]')).toBeNull();
      expect(root.querySelector('[data-sheet="practice-settings"], [data-sheet-layer]')).not.toBeNull();
      expect(row()).not.toBeNull();
    });

    it('does not keep the question when the sheet is closed with its own button and opened again', async () => {
      await openSheetWith({ onReleaseTakeGuide: async () => undefined });
      control('[data-action="release-guide"]').click();
      expect(root.querySelector('[data-guide-release-dialog]')).not.toBeNull();

      control('[data-action="close-sheet"]').click();
      control('[data-action="open-practice-settings"]').click();

      expect(root.querySelector('[data-guide-release-dialog]')).toBeNull();
      expect(row()).not.toBeNull();
    });

    it('asks again after the sheet was closed and opened: the question does not stay', async () => {
      const app = await openSheetWith({ onReleaseTakeGuide: async () => undefined });
      control('[data-action="release-guide"]').click();
      app.handleBack();
      app.handleBack();

      control('[data-action="open-practice-settings"]').click();

      expect(root.querySelector('[data-guide-release-dialog]')).toBeNull();
      expect(row()).not.toBeNull();
    });
  });

  describe('the lane of a reference made from a take', () => {
    it('draws it like a manual reference with no estimate badge, unlike one that was analysed', async () => {
      await openSheetWith();
      expect(root.querySelector('[data-reference-curve]')).not.toBeNull();
      expect(root.querySelector('[data-reference-estimate-badge]')).toBeNull();
    });

    it('shows the estimate badge for the same notes when they come from an analysis', async () => {
      await openSheetWith({}, youtubeSong({ referencePitches: REFERENCE.map((event) => ({ ...event, origin: 'analysis' as const })) }));
      expect(root.querySelector('[data-reference-estimate-badge]')).not.toBeNull();
    });
  });

  describe('the release question closes when the student leaves', () => {
    const row = () => root.querySelector<HTMLElement>('[data-guide-release-row]');
    const dialog = () => root.querySelector('[data-guide-release-dialog]');
    const FILE_SONG = {
      id: 'file-1', name: 'File', type: 'song', source: { kind: 'file', name: 'a.mp3', mimeType: 'audio/mpeg', durationSec: 120, sizeBytes: 1, decodeStatus: 'ready', blobKey: 'file-1:source' },
      segment: null, semitoneShift: 0, loopCount: 3, restSeconds: 2, referencePitches: [], createdAt: 2, updatedAt: 2
    } as unknown as PracticeTemplate;

    /** Asks the release question, then leaves the sheet by the chip's file picker and lands on a file song in Practice. */
    async function leaveThroughTheChip(): Promise<LocalPracticeApp> {
      const app = await openSheetWith({ rangeTests: [RANGE], onReleaseTakeGuide: async () => undefined, onAddSongFile: async () => FILE_SONG });
      control('[data-action="release-guide"]').click();
      expect(dialog()).not.toBeNull();
      const picker = control<HTMLInputElement>('input[data-song-file-input]');
      picker.addEventListener('click', (event) => event.preventDefault());
      chip()?.click();
      Object.defineProperty(picker, 'files', { value: [new File(['audio'], 'a.mp3', { type: 'audio/mpeg' })], configurable: true });
      picker.dispatchEvent(new Event('change', { bubbles: true }));
      await vi.waitFor(() => expect(root.querySelector('[data-view="practice"]')?.textContent ?? '').toContain('File'));
      await settle();
      return app;
    }

    it('does not show a failure that came after the sheet was closed when it is opened again', async () => {
      let fail: (error: Error) => void = () => undefined;
      const onReleaseTakeGuide = vi.fn(() => new Promise<void>((_resolve, reject) => {
        fail = reject;
      }));
      await openSheetWith({ onReleaseTakeGuide });
      control('[data-action="release-guide"]').click();
      control('[data-action="confirm-guide-release"]').click();
      control('[data-action="close-sheet"]').click();
      fail(new Error('disk full'));
      await settle();
      control('[data-action="open-practice-settings"]').click();

      expect(root.querySelector('[data-guide-release-message]')?.textContent ?? '').toBe('');
      expect(dialog()).toBeNull();
      expect(row()).not.toBeNull();
    });

    it.each([['fails', 'reject'], ['succeeds', 'resolve']] as const)('keeps the question of a newer visit when the write of an older visit %s after S4a was closed and opened again', async (_name, how) => {
      let settle: (error?: Error) => void = () => undefined;
      const onReleaseTakeGuide = vi.fn(() => new Promise<void>((resolve, reject) => {
        settle = (error) => (how === 'reject' ? reject(error) : resolve());
      }));
      await openSheetWith({ onReleaseTakeGuide });
      control('[data-action="release-guide"]').click();
      control('[data-action="confirm-guide-release"]').click();
      control('[data-action="close-sheet"]').click();
      control('[data-action="open-practice-settings"]').click();
      control('[data-action="release-guide"]').click();
      expect(dialog()).not.toBeNull();

      settle(new Error('disk full'));
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(dialog()).not.toBeNull();
      expect(root.querySelector('[data-guide-release-message]')?.textContent ?? '').toBe('');
    });

    it('does not let the answer of an older write change the line of a newer write that is still going', async () => {
      const fails: Array<(error: Error) => void> = [];
      const onReleaseTakeGuide = vi.fn(() => new Promise<void>((_resolve, reject) => {
        fails.push(reject);
      }));
      await openSheetWith({ onReleaseTakeGuide });
      control('[data-action="release-guide"]').click();
      control('[data-action="confirm-guide-release"]').click();
      control('[data-action="close-sheet"]').click();
      control('[data-action="open-practice-settings"]').click();
      control('[data-action="release-guide"]').click();
      control('[data-action="confirm-guide-release"]').click();
      expect(fails).toHaveLength(2);

      fails[0](new Error('disk full'));
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(root.querySelector('[data-guide-release-message]')?.textContent ?? '').toBe('');
    });

    it('does not swallow the first back on the page that follows', async () => {
      const app = await leaveThroughTheChip();

      expect(app.handleBack()).toBe('handled');
      await vi.waitFor(() => expect(view()).toBe('home'));
    });

    it('does not show the question when the song is opened again after leaving with it open', async () => {
      const app = await leaveThroughTheChip();
      control('[data-practice-screen] [data-action="open-library"]').click();
      await vi.waitFor(() => expect(view()).not.toBe('practice'));
      app.setTemplates([youtubeSong(), FILE_SONG]);
      await settle();

      control(`[data-action="open-template"][data-template-id="${SONG_ID}"]`).click();
      await vi.waitFor(() => expect(root.querySelector('[data-view="practice"]')).not.toBeNull());
      control('[data-action="open-practice-settings"]').click();

      expect(dialog()).toBeNull();
      expect(row()).not.toBeNull();
    });

    it('closes the question when the range test opens from the chip and does not bring it back on return', async () => {
      const app = await openSheetWith({ onReleaseTakeGuide: async () => undefined });
      control('[data-action="release-guide"]').click();

      chip()?.click();
      await vi.waitFor(() => expect(view()).toBe('range-test'));
      app.handleBack();
      await vi.waitFor(() => expect(view()).toBe('practice'));
      control('[data-action="open-practice-settings"]').click();

      expect(dialog()).toBeNull();
    });
  });

  describe('the range test opened from a YouTube song', () => {
    async function measure() {
      starts[starts.length - 1]();
      await vi.waitFor(() => expect(root.querySelector('[data-range-test]')?.getAttribute('data-range-phase')).toBe('listening'));
      const callback = pitchCallbacks[pitchCallbacks.length - 1];
      for (let at = 0; at <= 1_100; at += 10) {
        callback(pitch(at, 55));
      }
      control('[data-action="range-done"]').click();
      for (let at = 5_000; at <= 6_100; at += 10) {
        callback(pitch(at, 67));
      }
      control('[data-action="range-done"]').click();
      await vi.waitFor(() => expect(root.querySelector('[data-range-test]')?.getAttribute('data-range-phase')).toBe('result'));
    }

    it('says the key of the range in the result, with no button to practise at that key', async () => {
      const onSemitoneSet = vi.fn();
      await openSheetWith({ onSemitoneSet });
      chip()?.click();
      await vi.waitFor(() => expect(view()).toBe('range-test'));

      await measure();

      expect(text('[data-range-recommend]')).toBe('이 구간은 −5키가 편해요');
      expect(root.querySelector('[data-action="range-apply-key"]')).toBeNull();
      expect(text('[data-action="close-range-test"].button-wide')).toBe('닫기');
    });

    it('does nothing when the missing button is pressed anyway, and the key stays', async () => {
      const onSemitoneSet = vi.fn();
      await openSheetWith({ onSemitoneSet });
      chip()?.click();
      await vi.waitFor(() => expect(view()).toBe('range-test'));
      await measure();
      const forced = document.createElement('button');
      forced.dataset.action = 'range-apply-key';
      root.querySelector('[data-range-test]')?.append(forced);

      forced.click();
      await settle();

      expect(view()).toBe('range-test');
      expect(onSemitoneSet).not.toHaveBeenCalled();
    });

  describe('the search of a blocked video', () => {
    const searchHref = () => root.querySelector<HTMLAnchorElement>('[data-youtube-search]')?.href ?? null;
    const section = (id: string, startSec: number, endSec: number) => ({ id, name: id, startSec, endSec, memo: '' });
    const searchOf = (query: string) => `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;

    async function blocked(options: RenderAppOptions = {}, song = youtubeSong()) {
      const app = await openSheetWith(options, song);
      control('[data-action="close-sheet"]').click();
      app.setYouTubePlayerStatus('blocked', []);
      return app;
    }

    it('adds the recommended key of the first saved section that holds a note, as "-5키"', async () => {
      await blocked({ rangeTests: [RANGE] }, youtubeSong({
        sections: [section('empty', 100, 110), section('chorus', 10, 20), section('verse', 40, 50)],
        referencePitches: [...REFERENCE, { timeSec: 40, midi: 50, origin: 'take' }, { timeSec: 45, midi: null, origin: 'take' }]
      }));

      expect(searchHref()).toBe(searchOf('Song MR -5키'));
    });

    it('uses the whole song when no saved section holds a note, and says + for a key up', async () => {
      await blocked({ rangeTests: [{ comfortLow: 65, comfortHigh: 80, strainHigh: null, measuredAt: 1 }] }, youtubeSong({
        sections: [section('empty', 100, 110)],
        referencePitches: [{ timeSec: 10, midi: 55, origin: 'take' }, { timeSec: 15, midi: 60, origin: 'take' }, { timeSec: 20, midi: null, origin: 'take' }]
      }));

      expect(searchHref()).toBe(searchOf('Song MR +10키'));
    });

    it.each([
      ['a key of 0', { rangeTests: [WIDE] }, youtubeSong()],
      ['no measured range', {}, youtubeSong()],
      ['no reference', { rangeTests: [RANGE] }, youtubeSong({ referencePitches: [] })]
    ] as const)('searches for the title and MR alone with %s', async (_name, options, song) => {
      await blocked({ ...options }, song);

      expect(searchHref()).toBe(searchOf('Song MR'));
    });

    it('still asks to paste the link again when the title is missing, whatever the key', async () => {
      await blocked({ rangeTests: [RANGE] }, youtubeSong({ source: { kind: 'youtube', videoId: 'dQw4w9WgXcQ', title: '', durationSec: 120, blobKey: null } }));

      expect(searchHref()).toBeNull();
      expect(root.querySelector('[data-youtube-repaste-hint]')).not.toBeNull();
    });
  });
  });
});
