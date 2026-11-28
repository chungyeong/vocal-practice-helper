// @vitest-environment jsdom

import { renderApp as renderProductionApp, type LocalPracticeApp, type RenderAppOptions } from '../../src/ui/app';
import { takeReviewCopy } from '../../src/i18n/catalog';
import type { SavedSection } from '../../src/domain/sections';
import type { LocalRecording, PracticeTemplate, RecordingSummary } from '../../src/storage/local-store';
import type { ReviewTake } from '../../src/practice/take-review';
import type { ReviewAudio } from '../../src/ui/take-review-controller';
import { recordingFor, TakeRig } from '../practice/fixtures/take-review-rig';

// redesign-2026-11.md §6 R3-2, "지난 테이크 열기": a section take opened from My songs or Settings shows the
// same result as the sheet, full screen where the result page is; the other recordings keep the result page.
const A = 10;
const SPOTS = [{ fromSec: 1, deviation: -90 }, { fromSec: 3, deviation: 100 }, { fromSec: 5, deviation: -200 }];
const CHORUS: SavedSection = { id: 's-1', name: '후렴', startSec: A, endSec: 20, memo: '' };

function createTemplate(overrides: Partial<PracticeTemplate> = {}): PracticeTemplate {
  return {
    id: 'song-1',
    name: 'Chorus',
    type: 'song',
    source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 120, sizeBytes: 10, decodeStatus: 'ready', blobKey: 'song-1:source', waveformPeaks: [0.3, 0.6] },
    segment: { startSec: 30, endSec: 50, sourceDurationSec: 120 },
    semitoneShift: 2,
    tempoRate: 0.75,
    loopCount: 3,
    restSeconds: 2,
    referencePitches: [{ timeSec: A, midi: 60, origin: 'manual' }],
    sections: [CHORUS],
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  };
}

function takeOf(options: ConstructorParameters<typeof TakeRig>[0] = {}): ReviewTake {
  const rig = new TakeRig(options);
  const start = options.startSec ?? A;
  for (const spot of SPOTS) {
    rig.sing(start + spot.fromSec, start + spot.fromSec + 1, 60, spot.deviation).mark(start + spot.fromSec + 1);
  }
  return rig.sing(start + 8, start + 9.2, 60, 0).mark(start + 9.2).take();
}

function summaryOf(recording: LocalRecording): RecordingSummary {
  return { id: recording.id, templateId: recording.templateId, templateName: 'Chorus', hasVideo: recording.hasVideo, durationMs: recording.durationMs, sizeBytes: 10, createdAt: recording.createdAt };
}

class FakeAudio implements ReviewAudio {
  currentTime = 0;
  playCalls = 0;
  pauseCalls = 0;
  play(): Promise<void> {
    this.playCalls += 1;
    return Promise.resolve();
  }
  pause(): void {
    this.pauseCalls += 1;
  }
  addEventListener(): void {}
  removeEventListener(): void {}
}

describe('the result of a past section take, full screen (redesign §6 R3-2)', () => {
  let root: HTMLDivElement;
  let apps: LocalPracticeApp[] = [];
  let audios: FakeAudio[] = [];
  let revoked: string[] = [];

  beforeEach(() => {
    root = document.createElement('div');
    document.body.append(root);
    vi.stubGlobal('scrollTo', vi.fn());
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    let urls = 0;
    URL.createObjectURL = vi.fn(() => `blob:take-${(urls += 1)}`);
    URL.revokeObjectURL = vi.fn((url: string) => {
      revoked.push(url);
    });
  });

  afterEach(() => {
    apps.forEach((app) => app.destroy());
    apps = [];
    audios = [];
    revoked = [];
    root.remove();
    vi.unstubAllGlobals();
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

  /** Opens the take from the row of My songs; Settings is opened from Home when `from` is 'settings'. */
  async function openTake(take: ReviewTake, options: RenderAppOptions = {}, from: 'my-songs' | 'settings' = 'my-songs', hasVideo = false) {
    const recording = recordingFor(take, hasVideo);
    const template = createTemplate();
    const onOpenSavedRecording = vi.fn(async () => recording);
    const onOpenTemplate = vi.fn(async () => template);
    const onOverlayOpenChange = vi.fn();
    const app = renderProductionApp(root, {
      locale: 'ko',
      languagePreference: 'ko',
      onStartPitchMonitor: () => undefined,
      createReviewAudio: () => {
        const audio = new FakeAudio();
        audios.push(audio);
        return audio;
      },
      onListRecordings: async () => [summaryOf(recording)],
      onOpenSavedRecording,
      onOpenTemplate,
      onOverlayOpenChange,
      onReadSongTakes: async () => [take],
      onReadTakeContext: async () => ({ name: 'My song', sections: [CHORUS], durationSec: 120 }),
      ...options
    });
    apps.push(app);
    app.setTemplates([template]);
    if (from === 'my-songs') {
      control('[data-action="open-my-songs"]').click();
      control('[data-song-row="song-1"] [data-action="toggle-song-row"]').click();
      await vi.waitFor(() => expect(root.querySelector('[data-action="open-take"]')).not.toBeNull());
      control('[data-action="open-take"]').click();
    } else {
      control('[data-action="open-settings"]').click();
      await vi.waitFor(() => expect(root.querySelector('[data-action="open-saved-recording"]')).not.toBeNull());
      control('[data-action="open-saved-recording"]').click();
    }
    await vi.waitFor(() => expect(view()).not.toBe(from));
    return { app, recording, template, onOpenSavedRecording, onOpenTemplate, onOverlayOpenChange };
  }

  describe('opening it', () => {
    it('shows the result of a section take opened from My songs in the take review view, with export and delete', async () => {
      await openTake(takeOf());

      expect(view()).toBe('take-review');
      expect(text('[data-review-headline]')).toBe('벗어난 곳 3곳');
      expect(root.querySelectorAll('[data-review-spot]')).toHaveLength(3);
      expect(root.querySelector('[data-action="export-recording"]')).not.toBeNull();
      expect(root.querySelector('[data-action="request-delete-recording"]')).not.toBeNull();
      expect(root.querySelector('[data-local-media]')).not.toBeNull();
      expect(root.querySelector('[data-sheet-layer]')).toBeNull();
    });

    it('names the section and counts the take among the takes of the song read for it', async () => {
      const earlier = takeOf({ id: 'earlier', createdAt: 500 });
      const take = takeOf({ id: 'take-2', createdAt: 2_000 });
      await openTake(take, { onReadSongTakes: async () => [earlier, take] });

      expect(text('[data-review-title]')).toBe(takeReviewCopy('ko').title('후렴', 2));
      expect(text('[data-review-compare]')).toBe(takeReviewCopy('ko').compareLine(0));
    });

    it('opens from the saved recordings of Settings too, and goes back to Settings', async () => {
      await openTake(takeOf(), {}, 'settings');

      expect(view()).toBe('take-review');
      control('[data-action="open-settings"]').click();
      expect(view()).toBe('settings');
    });

    it('goes back to My songs\' tab and gives the audio back', async () => {
      await openTake(takeOf());
      control('[data-review-spot][data-spot-index="0"]').click();
      expect(audios).toHaveLength(1);

      control('[data-action="open-library"]').click();

      expect(view()).not.toBe('take-review');
      expect(audios[0].pauseCalls).toBe(1);
      expect(revoked.length).toBeGreaterThanOrEqual(2);
    });

    it.each([
      ['a whole-song take', (take: ReviewTake) => ({ ...take, take: { ...take.take, mode: 'whole' as const, section: null } })],
      ['a take of the old records', (take: ReviewTake) => ({ ...take, take: undefined })]
    ])('keeps the result page for %s', async (_name, change) => {
      const changed = change(takeOf());
      const recording = recordingFor(takeOf());
      const kept = { ...recording, take: changed.take };
      const onReadSongTakes = vi.fn(async () => [] as ReviewTake[]);
      const onReadTakeContext = vi.fn(async () => null);
      await openTake(takeOf(), { onOpenSavedRecording: async () => kept as LocalRecording, onReadSongTakes, onReadTakeContext });

      expect(view()).toBe('result-audio');
      expect(root.querySelector('[data-review-headline]')).toBeNull();
      expect(onReadSongTakes).not.toHaveBeenCalled();
      expect(onReadTakeContext).not.toHaveBeenCalled();
    });

    it('opens without the count and the comparison when the takes of the song could not be read, and without an unhandled rejection', async () => {
      const unhandled = vi.fn();
      process.on('unhandledRejection', unhandled);
      await openTake(takeOf(), { onReadSongTakes: async () => {
        throw new Error('read failed');
      } });
      await new Promise((resolve) => setTimeout(resolve, 20));
      process.off('unhandledRejection', unhandled);

      expect(view()).toBe('take-review');
      expect(text('[data-review-headline]')).toBe('벗어난 곳 3곳');
      expect(root.querySelector('[data-review-compare]')).toBeNull();
      expect(unhandled).not.toHaveBeenCalled();
    });

    it('has no sing again or practice button when the song is gone, and keeps export and delete', async () => {
      await openTake(takeOf(), { onReadTakeContext: async () => null });

      expect(view()).toBe('take-review');
      expect(root.querySelector('[data-action="review-sing-again"]')).toBeNull();
      expect(root.querySelector('[data-action="review-practice-spot"]')).toBeNull();
      expect(root.querySelector('[data-action="export-recording"]')).not.toBeNull();
      expect(root.querySelector('[data-action="request-delete-recording"]')).not.toBeNull();
    });

    it('plays the take from a spot as in the sheet', async () => {
      await openTake(takeOf());

      control('[data-review-spot][data-spot-index="1"]').click();

      expect(audios).toHaveLength(1);
      expect(audios[0].playCalls).toBe(1);
      expect(control('[data-review-spot][data-spot-index="1"]').dataset.spotPlaying).toBe('true');
    });
  });

  describe('the app in the background', () => {
    it('stops the audio of the take', async () => {
      await openTake(takeOf());
      control('[data-review-spot][data-spot-index="1"]').click();
      expect(audios[0].pauseCalls).toBe(0);

      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      try {
        document.dispatchEvent(new Event('visibilitychange'));
      } finally {
        Reflect.deleteProperty(document, 'visibilityState');
      }

      expect(audios[0].pauseCalls).toBe(1);
      expect(control('[data-review-spot][data-spot-index="1"]').dataset.spotPlaying).toBe('false');
    });
  });

  describe('the dialogs and the back of the view', () => {
    it('asks before deleting, reports the dialog as an overlay, closes it with back and deletes back to the tab', async () => {
      const onDeleteRecording = vi.fn(async () => undefined);
      const { app, onOverlayOpenChange } = await openTake(takeOf(), { onDeleteRecording });

      control('[data-action="request-delete-recording"]').click();
      expect(root.querySelector('[data-action="confirm-delete-recording"]')).not.toBeNull();
      expect(onOverlayOpenChange).toHaveBeenLastCalledWith(true);

      expect(app.handleBack()).toBe('handled');
      expect(root.querySelector('[data-action="confirm-delete-recording"]')).toBeNull();
      expect(onOverlayOpenChange).toHaveBeenLastCalledWith(false);
      expect(view()).toBe('take-review');

      control('[data-action="request-delete-recording"]').click();
      control('[data-action="confirm-delete-recording"]').click();
      await vi.waitFor(() => expect(view()).not.toBe('take-review'));
      expect(onDeleteRecording).toHaveBeenCalledWith('take-1');
    });

    it('goes back to the tab with the back of the app, and to Settings when it came from there', async () => {
      const first = await openTake(takeOf());
      expect(first.app.handleBack()).toBe('handled');
      expect(view()).not.toBe('take-review');
      expect(view()).toBe('my-songs');
    });

    it('goes back to Settings with the back of the app when it came from Settings', async () => {
      const { app } = await openTake(takeOf(), {}, 'settings');

      expect(app.handleBack()).toBe('handled');

      expect(view()).toBe('settings');
    });

    it('says an export that cannot happen on its own line', async () => {
      await openTake(takeOf(), { onExportRecording: async () => {
        throw new Error('no share');
      } });

      control('[data-action="export-recording"]').click();

      await vi.waitFor(() => expect(text('[data-result-message]')).not.toBe(''));
    });
  });

  describe('sing again and practising a spot from the screen', () => {
    it('opens the song, hangs the section of the take as a temporary range when it differs, asks the first-recording question and then turns the record mode on and plays', async () => {
      const events: string[] = [];
      const onTemporaryRangeChange = vi.fn();
      const onToggleRecording = vi.fn(async () => {
        events.push('record');
        return 'on' as const;
      });
      const onTogglePlayback = vi.fn(async () => {
        events.push('play');
        return 'playing' as const;
      });
      const { onOpenTemplate } = await openTake(takeOf(), { onTemporaryRangeChange, onToggleRecording, onTogglePlayback });

      control('[data-action="review-sing-again"]').click();
      await vi.waitFor(() => expect(view()).toBe('practice'));

      expect(onOpenTemplate).toHaveBeenCalledWith('song-1');
      // A song just opened for sing again does not start by itself: the first pass waits for the record mode.
      expect(onTemporaryRangeChange).toHaveBeenCalledWith('song-1', { startSec: A, endSec: 20, sourceDurationSec: 120 }, { startSec: 30, endSec: 50, sourceDurationSec: 120 }, false);
      await vi.waitFor(() => expect(root.querySelector('[data-action="confirm-start-recording"]')).not.toBeNull());
      expect(onToggleRecording).not.toHaveBeenCalled();
      control('[data-action="confirm-start-recording"]').click();
      await vi.waitFor(() => expect(onTogglePlayback).toHaveBeenCalledOnce());
      expect(events).toEqual(['record', 'play']);
      expect(root.querySelector('[data-practice-temporary]')?.hasAttribute('hidden')).toBe(false);
    });

    it('turns the record mode on from the first-recording question with the recording mode only', async () => {
      const onToggleRecording = vi.fn(async () => 'on' as const);
      await openTake(takeOf(), { onToggleRecording, onTogglePlayback: async () => 'playing' as const });

      control('[data-action="review-sing-again"]').click();
      await vi.waitFor(() => expect(root.querySelector('[data-action="confirm-start-recording"]')).not.toBeNull());
      control('[data-action="confirm-start-recording"]').click();

      await vi.waitFor(() => expect(onToggleRecording).toHaveBeenCalledOnce());
      expect(onToggleRecording).toHaveBeenCalledWith('audio');
    });

    it('hangs nothing when the section of the take is the current range of the song within 0.05 s', async () => {
      const onTemporaryRangeChange = vi.fn();
      const template = createTemplate({ segment: { startSec: A + 0.04, endSec: 20 - 0.05, sourceDurationSec: 120 } });
      await openTake(takeOf(), { onTemporaryRangeChange, onOpenTemplate: async () => template });

      control('[data-action="review-sing-again"]').click();
      await vi.waitFor(() => expect(view()).toBe('practice'));

      expect(onTemporaryRangeChange).not.toHaveBeenCalled();
      expect(root.querySelector('[data-practice-temporary]')?.hasAttribute('hidden')).toBe(true);
    });

    it('hangs the section when it differs by more than 0.05 s', async () => {
      const onTemporaryRangeChange = vi.fn();
      const template = createTemplate({ segment: { startSec: A + 0.2, endSec: 20, sourceDurationSec: 120 } });
      await openTake(takeOf(), { onTemporaryRangeChange, onOpenTemplate: async () => template });

      control('[data-action="review-sing-again"]').click();
      await vi.waitFor(() => expect(view()).toBe('practice'));

      expect(onTemporaryRangeChange).toHaveBeenCalledOnce();
    });

    it('keeps the key and the tempo the song has now, and leaves the question unanswered when it is cancelled', async () => {
      const onToggleRecording = vi.fn(async () => 'on' as const);
      const onTogglePlayback = vi.fn(async () => 'playing' as const);
      const onSemitoneChange = vi.fn();
      const onTempoRateChange = vi.fn();
      await openTake(takeOf({ semitones: -3, rate: 0.5 }), { onToggleRecording, onTogglePlayback, onSemitoneChange, onTempoRateChange });

      control('[data-action="review-sing-again"]').click();
      await vi.waitFor(() => expect(root.querySelector('[data-action="cancel-recording-preflight"]')).not.toBeNull());
      control('[data-action="cancel-recording-preflight"]').click();

      expect(view()).toBe('practice');
      expect(onToggleRecording).not.toHaveBeenCalled();
      expect(onTogglePlayback).not.toHaveBeenCalled();
      expect(onSemitoneChange).not.toHaveBeenCalled();
      expect(onTempoRateChange).not.toHaveBeenCalled();
    });

    it('asks no question when the microphone cannot be used', async () => {
      const onToggleRecording = vi.fn(async () => 'on' as const);
      await openTake(takeOf(), { onToggleRecording, onStartPitchMonitor: () => Promise.reject(new Error('failed')) });

      control('[data-action="review-sing-again"]').click();
      await vi.waitFor(() => expect(view()).toBe('practice'));
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(root.querySelector('[data-action="confirm-start-recording"]')).toBeNull();
      expect(onToggleRecording).not.toHaveBeenCalled();
    });

    it('does not play on the first-recording answer of a later recording after a microphone that failed', async () => {
      const onToggleRecording = vi.fn(async () => 'on' as const);
      const onTogglePlayback = vi.fn(async () => 'playing' as const);
      let attempts = 0;
      await openTake(takeOf(), {
        onToggleRecording,
        onTogglePlayback,
        onStartPitchMonitor: () => (attempts++ === 0 ? Promise.reject(new Error('failed')) : undefined)
      });

      control('[data-action="review-sing-again"]').click();
      await vi.waitFor(() => expect(view()).toBe('practice'));
      await vi.waitFor(() => expect(root.querySelector('[data-action="retry-microphone"]')).not.toBeNull());
      control('[data-action="retry-microphone"]').click();
      await vi.waitFor(() => expect(control('[data-action="toggle-recording"]').disabled).toBe(false));
      control('[data-action="toggle-recording"]').click();
      control('[data-action="confirm-start-recording"]').click();
      await vi.waitFor(() => expect(onToggleRecording).toHaveBeenCalledOnce());
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(onTogglePlayback).not.toHaveBeenCalled();
    });

    it('opens the song with the chosen spot as the temporary range, and asks nothing', async () => {
      const onTemporaryRangeChange = vi.fn();
      const onToggleRecording = vi.fn(async () => 'on' as const);
      await openTake(takeOf(), { onTemporaryRangeChange, onToggleRecording });
      control('[data-review-spot][data-spot-index="1"]').click();

      control('[data-action="review-practice-spot"]').click();
      await vi.waitFor(() => expect(view()).toBe('practice'));

      expect(onTemporaryRangeChange).toHaveBeenCalledOnce();
      // The second row (the spot at A + 3 s): one second either side of it, with the length of the song (120 s) for the range.
      expect(onTemporaryRangeChange.mock.calls[0]?.[0]).toBe('song-1');
      const segment = onTemporaryRangeChange.mock.calls[0]?.[1] as { startSec: number; endSec: number; sourceDurationSec: number };
      expect(segment.startSec).toBeCloseTo(A + 2, 5);
      expect(segment.endSec).toBeCloseTo(A + 4, 5);
      expect(segment.sourceDurationSec).toBe(120);
      expect(root.querySelector('[data-action="confirm-start-recording"]')).toBeNull();
      expect(onToggleRecording).not.toHaveBeenCalled();
    });
  });
});
