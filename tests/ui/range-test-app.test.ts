// @vitest-environment jsdom

import { renderApp as renderProductionApp, type LocalPracticeApp, type RenderAppOptions } from '../../src/ui/app';
import { rangeTestCopy } from '../../src/i18n/catalog';
import type { DetectedPitch } from '../../src/audio/pitch';
import type { SavedSection } from '../../src/domain/sections';
import type { Segment } from '../../src/domain/models';
import type { RangeTest } from '../../src/practice/range-test';
import type { PracticeTemplate } from '../../src/storage/local-store';
import { recordingFor, TakeRig } from '../practice/fixtures/take-review-rig';

// redesign-2026-11.md §6 R3-4: the range test S10, its entries and exits, the recommended key chip, the History group.
const SONG_ID = 'song-1';
const SECTIONS: SavedSection[] = [
  { id: 's-low', name: 'Low part', startSec: 40, endSec: 50, memo: '' },
  { id: 's-high', name: 'High part', startSec: 60, endSec: 70, memo: '' }
];
// 60..72 in the first section, 70..80 in the second: against a range of 55..67 the recommended key is -5 and -13 -> -12.
const REFERENCE = [
  { timeSec: 10, midi: 60, origin: 'manual' as const },
  { timeSec: 15, midi: 72, origin: 'manual' as const },
  { timeSec: 40, midi: 60, origin: 'manual' as const },
  { timeSec: 45, midi: 62, origin: 'manual' as const },
  { timeSec: 60, midi: 70, origin: 'manual' as const },
  { timeSec: 65, midi: 80, origin: 'manual' as const }
];
const RANGE: RangeTest = { comfortLow: 55, comfortHigh: 67, strainHigh: 69, measuredAt: new Date(2026, 10, 16, 10).getTime() };

function template(overrides: Partial<PracticeTemplate> = {}): PracticeTemplate {
  return {
    id: SONG_ID,
    name: 'My song',
    type: 'song',
    source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 120, sizeBytes: 10, decodeStatus: 'ready', blobKey: 'song-1:source', waveformPeaks: [0.3, 0.6] },
    segment: { startSec: 10, endSec: 20, sourceDurationSec: 120 },
    semitoneShift: 0,
    loopCount: 3,
    restSeconds: 2,
    referencePitches: REFERENCE,
    sections: SECTIONS,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  };
}

const LABELS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

function pitch(timestampMs: number, midi: number, cents = 0, voiced = true): DetectedPitch {
  return { timestampMs, frequencyHz: 440, note: `${LABELS[midi % 12]}${Math.floor(midi / 12) - 1}`, cents, confidence: 0.9, voiced };
}

interface Start {
  onPitch: (pitch: DetectedPitch) => void;
  onFailure: (error: unknown) => void;
  resolve: () => void;
  reject: (error: unknown) => void;
}

describe('the range test (redesign §6 R3-4)', () => {
  let root: HTMLDivElement;
  let apps: LocalPracticeApp[] = [];
  let starts: Start[] = [];
  let log: string[] = [];

  beforeEach(() => {
    window.history.replaceState(null, '');
    root = document.createElement('div');
    document.body.append(root);
    vi.stubGlobal('scrollTo', vi.fn());
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
  });

  afterEach(async () => {
    vi.useRealTimers();
    apps.forEach((app) => app.destroy());
    apps = [];
    starts = [];
    log = [];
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
  const sheetOpen = () => control('[data-action="open-practice-settings"]').click();

  /** Opens the range test of the app on the last start; the microphone starts when `ready`. */
  const lastStart = () => starts[starts.length - 1];
  const ready = async () => {
    lastStart().resolve();
    await vi.waitFor(() => expect(root.querySelector('[data-range-test]')?.getAttribute('data-range-phase')).toBe('listening'));
  };
  const sing = (midi: number, from: number, to: number, cents = 0) => {
    for (let at = from; at <= to; at += 10) {
      lastStart().onPitch(pitch(at, midi, cents));
    }
  };

  function mount(options: RenderAppOptions = {}): LocalPracticeApp {
    const app = renderProductionApp(root, {
      locale: 'ko',
      languagePreference: 'ko',
      onStartPitchMonitor: () => undefined,
      onStartRangeMonitor: (onPitch, onFailure) => new Promise<void>((resolve, reject) => {
        log.push('start');
        starts.push({ onPitch, onFailure, resolve, reject });
      }),
      onStopRangeMonitor: () => {
        log.push('stop');
      },
      ...options
    });
    apps.push(app);
    return app;
  }

  async function openPractice(options: RenderAppOptions = {}, song = template()): Promise<LocalPracticeApp> {
    const app = mount({ onOpenTemplate: async () => song, onLeavePractice: async () => {
      log.push('leave');
      return true;
    }, ...options });
    app.setTemplates([song]);
    control(`[data-action="open-template"][data-template-id="${SONG_ID}"]`).click();
    await vi.waitFor(() => expect(root.querySelector('[data-view="practice"]')).not.toBeNull());
    return app;
  }

  /** The two stages sung and saved; the monitor is the last start. */
  async function measure(strain = false) {
    await ready();
    sing(55, 0, 1_100);
    control('[data-action="range-done"]').click();
    sing(67, 5_000, 6_100);
    if (strain) {
      sing(69, 7_000, 7_600);
    }
    control('[data-action="range-done"]').click();
    await vi.waitFor(() => expect(root.querySelector('[data-range-test]')?.getAttribute('data-range-phase')).toBe('result'));
  }

  describe('from Settings', () => {
    it('offers the test with nothing measured, and the range with the button to measure again once there is one', () => {
      mount();
      control('[data-action="open-settings"]').click();
      expect(text('[data-range-settings] legend')).toBe('음역');
      expect(text('[data-range-settings] [data-action="open-range-test"]')).toBe('음역 찾기');
      expect(root.querySelector('[data-range-summary-text]')).toBeNull();
      apps[0].destroy();
      apps = [];
      root.replaceChildren();

      mount({ rangeTests: [RANGE] });
      control('[data-action="open-settings"]').click();
      expect(text('[data-range-summary-text]')).toBe('편한 음역 1옥 솔 · G3 ~ 2옥 솔 · G4');
      expect(text('[data-range-settings] [data-action="open-range-test"]')).toBe('다시 찾기');
    });

    it('opens the full screen with no tab bar, starts the microphone once and goes back to Settings with the X, the microphone off', async () => {
      const onViewChange = vi.fn();
      mount({ onViewChange });
      control('[data-action="open-settings"]').click();
      control('[data-action="open-range-test"]').click();

      expect(view()).toBe('range-test');
      expect(onViewChange).toHaveBeenLastCalledWith('range-test');
      expect(root.querySelector('[data-tab-bar]')).toBeNull();
      expect(text('#range-test-title')).toBe('음역 찾기');
      expect(log).toEqual(['start']);
      await ready();

      control('[data-action="close-range-test"]').click();
      expect(view()).toBe('settings');
      expect(log).toEqual(['start', 'stop']);
    });

    it('goes back to Settings with the Android back at every stage, and saves nothing', async () => {
      const onRangeTestsSave = vi.fn(async () => true);
      const app = mount({ onRangeTestsSave });
      control('[data-action="open-settings"]').click();
      control('[data-action="open-range-test"]').click();
      await ready();
      sing(55, 0, 1_100);
      control('[data-action="range-done"]').click();
      sing(67, 5_000, 6_100);
      expect(text('[data-range-stage]')).toBe('2 / 2 높은 쪽');

      expect(app.handleBack()).toBe('handled');

      expect(view()).toBe('settings');
      expect(onRangeTestsSave).not.toHaveBeenCalled();
      expect(log).toEqual(['start', 'stop']);
      expect(root.querySelector('[data-range-summary-text]')).toBeNull();
    });

    it('keeps one web history entry while it is up, closes with the browser back, and leaves none after an in-app close', async () => {
      mount({ webBackHistory: true });
      control('[data-action="open-settings"]').click();
      expect(window.history.state).toBeNull();
      control('[data-action="open-range-test"]').click();
      expect(window.history.state).toEqual({ vocalDrill: 'guard' });

      window.history.back();
      await vi.waitFor(() => expect(view()).toBe('settings'));
      expect(window.history.state).toBeNull();

      control('[data-action="open-range-test"]').click();
      expect(window.history.state).toEqual({ vocalDrill: 'guard' });
      control('[data-action="close-range-test"]').click();
      await vi.waitFor(() => expect(window.history.state).toBeNull());
      expect(view()).toBe('settings');
    });

    it('measures both stages, saves the new range first in the list, shows the result and Settings then shows the range', async () => {
      const onRangeTestsSave = vi.fn(async (tests: readonly RangeTest[]) => {
        void tests;
        return true;
      });
      mount({ onRangeTestsSave });
      control('[data-action="open-settings"]').click();
      control('[data-action="open-range-test"]').click();
      await measure(true);

      expect(onRangeTestsSave).toHaveBeenCalledTimes(1);
      const saved = onRangeTestsSave.mock.calls[0][0];
      expect(saved).toHaveLength(1);
      expect(saved[0]).toMatchObject({ comfortLow: 55, comfortHigh: 67, strainHigh: 69 });
      expect(text('[data-range-instruction]')).toBe('편한 음역을 저장했어요');
      expect(text('[data-range-comfort]')).toBe('편한 음역 1옥 솔 · G3 ~ 2옥 솔 · G4');
      expect(text('[data-range-strain]')).toBe('힘주면 나는 음 ~ 2옥 라 · A4');
      expect(root.querySelector('[data-range-recommend], [data-action="range-apply-key"]')).toBeNull();
      expect(log).toEqual(['start', 'stop']);

      control('[data-action="close-range-test"].button').click();
      expect(view()).toBe('settings');
      expect(text('[data-range-summary-text]')).toBe('편한 음역 1옥 솔 · G3 ~ 2옥 솔 · G4');
      expect(text('[data-range-settings] [data-action="open-range-test"]')).toBe('다시 찾기');
    });

    it('keeps the earlier tests behind a new one and the 20 newest', async () => {
      const earlier = Array.from({ length: 20 }, (_, index) => ({ comfortLow: 40, comfortHigh: 50, strainHigh: null, measuredAt: index + 1 }));
      const onRangeTestsSave = vi.fn(async (tests: readonly RangeTest[]) => {
        void tests;
        return true;
      });
      mount({ onRangeTestsSave, rangeTests: [...earlier].reverse() });
      control('[data-action="open-settings"]').click();
      control('[data-action="open-range-test"]').click();
      await measure();
      const saved = onRangeTestsSave.mock.calls[0][0];
      expect(saved).toHaveLength(20);
      expect(saved[0]).toMatchObject({ comfortLow: 55 });
      expect(saved.at(-1)?.measuredAt).toBe(2);
    });

    it('says the save failed on stage 2, keeps the notes and the list, and saves on the next press', async () => {
      let ok = false;
      const onRangeTestsSave = vi.fn(async () => ok);
      mount({ onRangeTestsSave });
      control('[data-action="open-settings"]').click();
      control('[data-action="open-range-test"]').click();
      await ready();
      sing(55, 0, 1_100);
      control('[data-action="range-done"]').click();
      sing(67, 5_000, 6_100);
      control('[data-action="range-done"]').click();
      await vi.waitFor(() => expect(text('[data-range-message]')).toBe('저장하지 못했어요. 다시 눌러 주세요'));
      expect(root.querySelector('[data-range-test]')?.getAttribute('data-range-phase')).toBe('listening');
      expect(text('[data-range-comfort]')).toBe('1옥 솔 · G3 ~ 2옥 솔 · G4');
      expect(log).toEqual(['start']);

      ok = true;
      control('[data-action="range-done"]').click();
      await vi.waitFor(() => expect(root.querySelector('[data-range-test]')?.getAttribute('data-range-phase')).toBe('result'));
      expect(onRangeTestsSave).toHaveBeenCalledTimes(2);
    });

    it('does not keep a range whose save failed, also not in Settings', async () => {
      mount({ onRangeTestsSave: async () => false });
      control('[data-action="open-settings"]').click();
      control('[data-action="open-range-test"]').click();
      await ready();
      sing(55, 0, 1_100);
      control('[data-action="range-done"]').click();
      sing(67, 5_000, 6_100);
      control('[data-action="range-done"]').click();
      await vi.waitFor(() => expect(text('[data-range-message]')).toBe('저장하지 못했어요. 다시 눌러 주세요'));
      control('[data-action="close-range-test"]').click();
      expect(root.querySelector('[data-range-summary-text]')).toBeNull();
    });

    it('goes back to Settings from the result with the Android back too', async () => {
      const app = mount();
      control('[data-action="open-settings"]').click();
      control('[data-action="open-range-test"]').click();
      await measure();
      expect(app.handleBack()).toBe('handled');
      expect(view()).toBe('settings');
    });

    it('refreshes the Settings row when a save is reverted from outside', async () => {
      const app = mount({ rangeTests: [RANGE] });
      control('[data-action="open-settings"]').click();
      app.setRangeTests([]);
      expect(root.querySelector('[data-range-summary-text]')).toBeNull();
      expect(text('[data-range-settings] [data-action="open-range-test"]')).toBe('음역 찾기');
    });
  });

  describe('the microphone and the background', () => {
    it('stops the microphone when the app moves to another view while the test is open, and ignores what it hears after', async () => {
      const app = mount();
      control('[data-action="open-settings"]').click();
      control('[data-action="open-range-test"]').click();
      await ready();
      const sink = lastStart().onPitch;

      app.navigate('home');

      expect(view()).toBe('home');
      expect(log).toEqual(['start', 'stop']);
      sink(pitch(0, 60));
      expect(root.querySelector('[data-range-test]')).toBeNull();
    });

    it('shows a refused microphone with its retry, and a failed one, and listens after a retry', async () => {
      mount();
      control('[data-action="open-settings"]').click();
      control('[data-action="open-range-test"]').click();
      lastStart().reject(new DOMException('no', 'NotAllowedError'));
      await vi.waitFor(() => expect(text('[data-range-gate] h2')).toBe('마이크 권한이 필요합니다'));
      expect(root.querySelector('[data-range-ladder]')).toBeNull();

      control('[data-action="range-retry-microphone"]').click();
      expect(starts).toHaveLength(2);
      lastStart().reject(new Error('no device'));
      await vi.waitFor(() => expect(text('[data-range-gate] h2')).toBe('마이크를 시작하지 못했습니다'));
      control('[data-action="range-retry-microphone"]').click();
      await ready();
      expect(root.querySelector('[data-range-gate]')).toBeNull();
      expect(root.querySelector('[data-range-ladder]')).not.toBeNull();
    });

    it('shows the frames of the microphone: the note, the hold and the ladder', async () => {
      mount();
      control('[data-action="open-settings"]').click();
      control('[data-action="open-range-test"]').click();
      await ready();
      sing(69, 0, 830);
      expect(text('[data-range-now-note]')).toBe('2옥 라');
      expect(text('[data-range-now-hold]')).toBe('A4 · 0.8초 유지');
      expect(root.querySelector('[data-range-cell="69"]')?.getAttribute('data-mark')).toBe('sung');
      expect(root.querySelector('[data-range-cell="69"]')?.hasAttribute('data-current')).toBe(true);
    });

    it('stops in the background, keeps what was recorded, goes on only with the button', async () => {
      mount();
      control('[data-action="open-settings"]').click();
      control('[data-action="open-range-test"]').click();
      await ready();
      sing(55, 0, 1_100);
      const done = control('[data-action="range-done"]');
      expect(done.disabled).toBe(false);

      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
      expect(log).toEqual(['start', 'stop']);
      expect(root.querySelector('[data-range-test]')?.getAttribute('data-range-phase')).toBe('paused');
      expect(text('[data-action="range-resume"]')).toBe('이어서 하기');
      expect(root.querySelector('[data-range-cell="55"]')?.getAttribute('data-mark')).toBe('comfortable');

      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
      document.dispatchEvent(new Event('visibilitychange'));
      expect(starts).toHaveLength(1);
      expect(root.querySelector('[data-action="range-done"]')).toBeNull();

      control('[data-action="range-resume"]').click();
      expect(starts).toHaveLength(2);
      await ready();
      expect(root.querySelector('[data-range-cell="55"]')?.getAttribute('data-mark')).toBe('comfortable');
      control('[data-action="range-done"]').click();
      expect(text('[data-range-stage]')).toBe('2 / 2 높은 쪽');
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    });

    it('leaves a range test that is closed alone when the app goes to the background', async () => {
      mount();
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
      expect(log).toEqual([]);
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    });

    it('does not leave to Home for a shared link while it measures, and handles the link after it closes', async () => {
      const app = mount();
      control('[data-action="open-settings"]').click();
      control('[data-action="open-range-test"]').click();
      await ready();
      sing(55, 0, 1_100);

      app.receiveSharedText('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
      await Promise.resolve();
      expect(view()).toBe('range-test');
      expect(root.querySelector('[data-range-cell="55"]')?.getAttribute('data-mark')).toBe('comfortable');

      control('[data-action="close-range-test"]').click();
      await vi.waitFor(() => expect(view()).toBe('home'));
    });
  });

  describe('from History', () => {
    it('shows the group above the takes with nothing measured, opens the test and goes back to History', async () => {
      mount({ onListHistory: async () => [] });
      control('[data-tab-bar] [data-action="open-history"]').click();
      expect(text('[data-history-ranges] h2')).toBe('음역');
      expect(text('[data-history-range-empty]')).toBe('아직 음역을 찾지 않았어요');
      expect(text('[data-history-ranges] [data-action="open-range-test"]')).toBe('음역 찾기');
      await vi.waitFor(() => expect(root.querySelector('[data-history-ranges]')?.nextElementSibling?.matches('[data-history-empty]')).toBe(true));

      control('[data-history-ranges] [data-action="open-range-test"]').click();
      expect(view()).toBe('range-test');
      await ready();
      control('[data-action="close-range-test"]').click();
      expect(view()).toBe('history');
    });

    it('shows the five newest ranges with their dates and the strain note, and the button to find again', () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(2026, 10, 17, 9));
      const tests = Array.from({ length: 7 }, (_, index) => ({ comfortLow: 50 + index, comfortHigh: 62, strainHigh: index === 0 ? 65 : null, measuredAt: new Date(2026, 10, 16 - index, 10).getTime() }));
      mount({ rangeTests: tests, onListHistory: async () => [] });
      control('[data-tab-bar] [data-action="open-history"]').click();
      const rows = Array.from(root.querySelectorAll('[data-history-range]')).map((row) => row.textContent);
      expect(rows).toHaveLength(5);
      expect(rows[0]).toBe('11월 16일 · 1옥 레 · D3 ~ 2옥 레 · D4 · 힘주면 ~2옥 파 · F4');
      expect(rows[1]).toBe('11월 15일 · 1옥 레♯ · D♯3 ~ 2옥 레 · D4');
      expect(rows[4]).toBe('11월 12일 · 1옥 파♯ · F♯3 ~ 2옥 레 · D4');
      expect(text('[data-history-ranges] [data-action="open-range-test"]')).toBe('다시 찾기');
      expect(root.querySelector('[data-history-range-empty]')).toBeNull();
    });
  });

  describe('from Practice', () => {
    const chip = () => root.querySelector<HTMLButtonElement>('[data-key-chip]');
    const keyOutput = () => text('[data-practice-key]');

    async function openSheetWith(options: RenderAppOptions = {}, song = template()) {
      const app = await openPractice(options, song);
      sheetOpen();
      return app;
    }

    it('waits for Practice to end before the microphone opens: the song and microphone stop first, then S10 starts it', async () => {
      let release: (shouldNavigate: boolean) => void = () => undefined;
      const onLeavePractice = vi.fn(() => new Promise<boolean>((resolve) => {
        log.push('leave');
        release = resolve;
      }));
      const onPracticeVisitEnded = vi.fn();
      await openSheetWith({ onLeavePractice, onPracticeVisitEnded });
      expect(chip()?.dataset.keyChip).toBe('find');

      chip()?.click();
      await Promise.resolve();
      await Promise.resolve();

      expect(view()).toBe('practice');
      expect(starts).toHaveLength(0);
      expect(log).toEqual(['leave']);
      release(true);
      await vi.waitFor(() => expect(view()).toBe('range-test'));
      expect(log).toEqual(['leave', 'start']);
      expect(onPracticeVisitEnded).toHaveBeenCalledTimes(1);
    });

    it('does not open the test when the app went to another view while Practice was ending', async () => {
      let release: (shouldNavigate: boolean) => void = () => undefined;
      const onLeavePractice = vi.fn(() => new Promise<boolean>((resolve) => {
        release = resolve;
      }));
      const app = await openSheetWith({ onLeavePractice });
      chip()?.click();
      await Promise.resolve();

      app.navigate('home');
      release(true);
      await Promise.resolve();
      await Promise.resolve();

      expect(view()).toBe('home');
      expect(starts).toHaveLength(0);
    });

    it('does not open the test when the end of Practice shows a recording result instead, and the chip can be pressed again', async () => {
      const onLeavePractice = vi.fn(async () => false);
      await openSheetWith({ onLeavePractice });
      chip()?.click();
      await vi.waitFor(() => expect(onLeavePractice).toHaveBeenCalledTimes(1));
      await Promise.resolve();
      expect(view()).toBe('practice');
      expect(starts).toHaveLength(0);
      chip()?.click();
      await vi.waitFor(() => expect(onLeavePractice).toHaveBeenCalledTimes(2));
    });

    it('does not open the test when the end of Practice fails, and stays in Practice', async () => {
      const onLeavePractice = vi.fn(async () => {
        throw new Error('could not stop');
      });
      await openSheetWith({ onLeavePractice });
      chip()?.click();
      await vi.waitFor(() => expect(onLeavePractice).toHaveBeenCalledTimes(1));
      await Promise.resolve();
      await Promise.resolve();
      expect(view()).toBe('practice');
      expect(starts).toHaveLength(0);
    });

    it.each([
      ['a take that waits', (app: LocalPracticeApp) => app.setRecordingState('armed')],
      ['a section take that records', (app: LocalPracticeApp) => app.setRecordingState('take-recording')],
      ['a recording that runs', (app: LocalPracticeApp) => app.setRecordingState('recording')],
      ['a whole-song or free recording', (app: LocalPracticeApp) => app.setRecordingActive(true)]
    ])('cannot be opened while %s, also with the button forced on, and can be after it ends', async (_name, begin) => {
      const onLeavePractice = vi.fn(async () => true);
      const app = await openSheetWith({ onLeavePractice });
      expect(chip()?.disabled).toBe(false);

      begin(app);
      expect(chip()?.disabled).toBe(true);
      chip()?.removeAttribute('disabled');
      chip()?.click();
      await Promise.resolve();
      expect(onLeavePractice).not.toHaveBeenCalled();
      expect(view()).toBe('practice');

      app.setRecordingState('idle');
      app.setRecordingActive(false);
      expect(chip()?.disabled).toBe(false);
      chip()?.click();
      await vi.waitFor(() => expect(view()).toBe('range-test'));
    });

    it('cannot be opened while the microphone is being asked for a recording, also with the button forced on', async () => {
      const onLeavePractice = vi.fn(async () => true);
      const app = await openSheetWith({ onLeavePractice });
      expect(chip()?.disabled).toBe(false);

      app.setRecordingBusy(true);

      expect(chip()?.disabled).toBe(true);
      chip()?.removeAttribute('disabled');
      chip()?.click();
      await Promise.resolve();
      expect(onLeavePractice).not.toHaveBeenCalled();
      app.setRecordingBusy(false);
      expect(chip()?.disabled).toBe(false);
    });

    it('cannot be opened while the record button is still answering the press that asked for a recording', async () => {
      const onLeavePractice = vi.fn(async () => true);
      let answer: (result: boolean) => void = () => undefined;
      const onToggleRecording = vi.fn(() => new Promise<boolean>((resolve) => {
        answer = resolve;
      }));
      await openPractice({ onLeavePractice, onToggleRecording, onStartPitchMonitor: async () => undefined });
      await vi.waitFor(() => expect(control('[data-action="toggle-recording"]').disabled).toBe(false));
      control('[data-action="toggle-recording"]').click();
      control('[data-action="confirm-start-recording"]').click();
      expect(onToggleRecording).toHaveBeenCalledTimes(1);

      sheetOpen();

      expect(chip()?.disabled).toBe(true);
      chip()?.removeAttribute('disabled');
      chip()?.click();
      await Promise.resolve();
      expect(onLeavePractice).not.toHaveBeenCalled();
      answer(false);
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
      expect(chip()?.disabled).toBe(false);
    });

    it('goes back to the same song in Practice with its saved key, ends the temporary range and the visit once, and stops the microphone', async () => {
      const onOpenTemplate = vi.fn(async () => template({ semitoneShift: 3 }));
      const onPracticeTemplateOpened = vi.fn();
      const onPracticeVisitEnded = vi.fn();
      const app = await openPractice({ onOpenTemplate, onPracticeTemplateOpened, onPracticeVisitEnded });
      const spot = new TakeRig({ id: 'now', createdAt: 2_000 }).sing(13, 14.2, 60, 100).mark(14.2).take();
      app.showTakeReview({ recording: recordingFor(spot), songTakes: [spot] });
      control('[data-action="review-practice-spot"]').click();
      await vi.waitFor(() => expect(root.querySelector<HTMLElement>('[data-practice-temporary]')?.hidden).toBe(false));
      onPracticeTemplateOpened.mockClear();
      sheetOpen();
      chip()?.click();
      await vi.waitFor(() => expect(view()).toBe('range-test'));
      await ready();

      control('[data-action="close-range-test"]').click();

      await vi.waitFor(() => expect(view()).toBe('practice'));
      expect(onOpenTemplate).toHaveBeenCalledTimes(2);
      expect(onOpenTemplate).toHaveBeenLastCalledWith(SONG_ID);
      expect(onPracticeTemplateOpened).toHaveBeenCalledTimes(1);
      expect(onPracticeVisitEnded).toHaveBeenCalledTimes(1);
      expect(log).toEqual(['leave', 'start', 'stop']);
      expect(root.querySelector<HTMLElement>('[data-practice-temporary]')?.hidden).toBe(true);
      sheetOpen();
      expect(keyOutput()).toMatch(/^\+3/);
    });

    it('goes back to Practice with the Android back and with the browser back, from any stage', async () => {
      const app = await openSheetWith({ webBackHistory: true });
      chip()?.click();
      await vi.waitFor(() => expect(view()).toBe('range-test'));
      await ready();
      sing(55, 0, 1_100);
      expect(app.handleBack()).toBe('handled');
      await vi.waitFor(() => expect(view()).toBe('practice'));

      sheetOpen();
      chip()?.click();
      await vi.waitFor(() => expect(view()).toBe('range-test'));
      window.history.back();
      await vi.waitFor(() => expect(view()).toBe('practice'));
    });

    it('goes back to Home when Practice cannot be opened again', async () => {
      let opens = 0;
      const onOpenTemplate = vi.fn(async () => {
        opens += 1;
        if (opens > 1) {
          throw new Error('gone');
        }
        return template();
      });
      await openSheetWith({ onOpenTemplate });
      chip()?.click();
      await vi.waitFor(() => expect(view()).toBe('range-test'));
      await ready();
      control('[data-action="close-range-test"]').click();
      await vi.waitFor(() => expect(view()).toBe('home'));
    });

    it('says the key of the saved range after the test and applies it with "−5키로 연습하기": the key is set once and Practice shows it', async () => {
      const onSemitoneSet = vi.fn(async (semitoneShift: number) => template({ semitoneShift }));
      let opens = 0;
      const onOpenTemplate = vi.fn(async () => {
        opens += 1;
        return template({ semitoneShift: opens === 1 ? 0 : 0 });
      });
      await openSheetWith({ onSemitoneSet, onOpenTemplate });
      chip()?.click();
      await vi.waitFor(() => expect(view()).toBe('range-test'));
      await measure();
      expect(text('[data-range-recommend]')).toBe('이 구간은 −5키가 편해요');
      expect(text('[data-action="range-apply-key"]')).toBe('−5키로 연습하기');

      control('[data-action="range-apply-key"]').click();

      await vi.waitFor(() => expect(view()).toBe('practice'));
      expect(onSemitoneSet).toHaveBeenCalledTimes(1);
      expect(onSemitoneSet).toHaveBeenCalledWith(-5);
      sheetOpen();
      expect(keyOutput()).toMatch(/^-5/);
      expect(chip()?.getAttribute('aria-pressed')).toBe('true');
    });

    it('does not change the key with "닫기"', async () => {
      const onSemitoneSet = vi.fn();
      await openSheetWith({ onSemitoneSet });
      chip()?.click();
      await vi.waitFor(() => expect(view()).toBe('range-test'));
      await measure();
      control('[data-action="close-range-test"].button').click();
      await vi.waitFor(() => expect(view()).toBe('practice'));
      expect(onSemitoneSet).not.toHaveBeenCalled();
    });

    it('calculates the key of the result from the saved range, not from a temporary one that was up when the test was opened', async () => {
      const onSemitoneSet = vi.fn(async (semitoneShift: number) => template({ semitoneShift }));
      const app = await openPractice({ onSemitoneSet });
      const now = new TakeRig({ id: 'now', createdAt: 2_000 }).sing(13, 14.2, 60, 100).mark(14.2).take();
      app.showTakeReview({ recording: recordingFor(now), songTakes: [now] });
      control('[data-action="review-practice-spot"]').click();
      await vi.waitFor(() => expect(root.querySelector<HTMLElement>('[data-practice-temporary]')?.hidden).toBe(false));
      sheetOpen();
      expect(chip()?.dataset.keyChip).toBe('find');
      chip()?.click();
      await vi.waitFor(() => expect(view()).toBe('range-test'));
      await measure();

      // The temporary range (12 s to 14 s) holds only the note 60 and would say 0; the saved range holds 60 to 72.
      expect(text('[data-range-recommend]')).toBe('이 구간은 −5키가 편해요');
      control('[data-action="range-apply-key"]').click();
      await vi.waitFor(() => expect(onSemitoneSet).toHaveBeenCalledWith(-5));
      expect(root.querySelector<HTMLElement>('[data-practice-temporary]')?.hidden).toBe(true);
    });

    it('uses the whole song when the song has no saved range', async () => {
      // The whole song holds 50 to 80: against 55 to 67 the original key is among the keys with the fewest semitones over.
      await openSheetWith({}, template({ segment: null, referencePitches: [{ timeSec: 0, midi: 50, origin: 'manual' as const }, ...REFERENCE] }));
      chip()?.click();
      await vi.waitFor(() => expect(view()).toBe('range-test'));
      await measure();
      expect(text('[data-range-recommend]')).toBe('이 구간은 원키가 편해요');
    });

    it('says the key but offers no button where the key buttons are locked, and a forced press does nothing', async () => {
      const onOpenTemplate = vi.fn(async () => template());
      const onSemitoneSet = vi.fn();
      await openSheetWith({ onOpenTemplate, onSemitoneSet, pitchShiftEnabled: false, pitchShiftReason: 'low-memory' as never });
      chip()?.click();
      await vi.waitFor(() => expect(view()).toBe('range-test'));
      await measure();
      expect(text('[data-range-recommend]')).toBe('이 구간은 −5키가 편해요');
      expect(root.querySelector('[data-action="range-apply-key"]')).toBeNull();

      const forced = document.createElement('button');
      forced.dataset.action = 'range-apply-key';
      root.append(forced);
      forced.click();
      await Promise.resolve();
      expect(view()).toBe('range-test');
      expect(onSemitoneSet).not.toHaveBeenCalled();
      expect(onOpenTemplate).toHaveBeenCalledTimes(1);
    });

    it('has no recommendation after a test opened from Settings or History', async () => {
      mount({ onOpenTemplate: async () => template() });
      control('[data-action="open-settings"]').click();
      control('[data-action="open-range-test"]').click();
      await measure();
      expect(root.querySelector('[data-range-recommend]')).toBeNull();
    });
  });

  describe('the chip in the key row of S4a', () => {
    const chip = () => root.querySelector<HTMLButtonElement>('[data-key-chip]');
    const keyOutput = () => text('[data-practice-key]');

    async function openSheetWith(options: RenderAppOptions = {}, song = template()) {
      const app = await openPractice(options, song);
      sheetOpen();
      return app;
    }

    it('shows "음역 찾기" when the song has a reference and no range was measured', async () => {
      await openSheetWith();
      expect(text('[data-key-chip]')).toBe('음역 찾기');
      expect(chip()?.dataset.keyChip).toBe('find');
      expect(chip()?.disabled).toBe(false);
    });

    it.each([
      ['a song without a reference', template({ referencePitches: [] })],
      ['a reference of rests only', template({ referencePitches: [{ timeSec: 10, midi: null, origin: 'manual' as const }] })],
      ['a YouTube song', template({ source: { kind: 'youtube', videoId: 'dQw4w9WgXcQ', title: 'Song', durationSec: 120, blobKey: null } })],
      ['a range holding no note', template({ segment: { startSec: 100, endSec: 110, sourceDurationSec: 120 }, referencePitches: [{ timeSec: 0, midi: null, origin: 'manual' as const }, { timeSec: 115, midi: 60, origin: 'manual' as const }] })]
    ])('has neither the recommended key nor "음역 찾기" for %s', async (_name, song) => {
      await openSheetWith({ rangeTests: [RANGE] }, song);
      expect(chip()).toBeNull();
    });

    it('shows "권장 −5" once a range was measured, applies it from the next repetition and shows it as pressed', async () => {
      const onSemitoneSet = vi.fn(async (semitoneShift: number) => template({ semitoneShift }));
      await openSheetWith({ rangeTests: [RANGE], onSemitoneSet });
      expect(text('[data-key-chip]')).toBe('권장 −5');
      expect(chip()?.getAttribute('aria-pressed')).toBe('false');
      expect(chip()?.disabled).toBe(false);
      expect(chip()?.getAttribute('aria-label')).toBe('권장 키 −5키 적용');

      chip()?.click();

      expect(onSemitoneSet).toHaveBeenCalledExactlyOnceWith(-5);
      expect(keyOutput()).toMatch(/^-5/);
      expect(chip()?.getAttribute('aria-pressed')).toBe('true');
      expect(chip()?.disabled).toBe(true);
      chip()?.removeAttribute('disabled');
      chip()?.click();
      expect(onSemitoneSet).toHaveBeenCalledTimes(1);
    });

    it('recommends from the latest range, not from an older one', async () => {
      const older = { comfortLow: 40, comfortHigh: 45, strainHigh: null, measuredAt: 1 };
      await openSheetWith({ rangeTests: [{ ...RANGE, measuredAt: 2 }, older] });
      expect(text('[data-key-chip]')).toBe('권장 −5');
    });

    it('is pressed from the start when the key already is the recommended one', async () => {
      await openSheetWith({ rangeTests: [RANGE] }, template({ semitoneShift: -5 }));
      expect(chip()?.getAttribute('aria-pressed')).toBe('true');
      expect(chip()?.disabled).toBe(true);
    });

    it('says the original key as "권장 원키" and a higher key as "권장 +3"', async () => {
      await openSheetWith({ rangeTests: [{ comfortLow: 60, comfortHigh: 80, strainHigh: null, measuredAt: 1 }] });
      expect(text('[data-key-chip]')).toBe('권장 원키');
      apps[0].destroy();
      apps = [];
      root.replaceChildren();
      await openSheetWith({ rangeTests: [{ comfortLow: 63, comfortHigh: 80, strainHigh: null, measuredAt: 1 }] });
      expect(text('[data-key-chip]')).toBe('권장 +3');
    });

    it('follows the key buttons, the reset and a failed save', async () => {
      const onSemitoneChange = vi.fn(async (delta: number) => template({ semitoneShift: delta }));
      const onSemitoneSet = vi.fn(async (semitoneShift: number) => template({ semitoneShift }));
      await openSheetWith({ rangeTests: [RANGE], onSemitoneChange, onSemitoneSet, onResetSemitone: async () => template() });
      chip()?.click();
      expect(chip()?.getAttribute('aria-pressed')).toBe('true');

      control('[data-action="shift-up"]').click();
      expect(chip()?.getAttribute('aria-pressed')).toBe('false');
      expect(chip()?.disabled).toBe(false);
      control('[data-action="shift-down"]').click();
      expect(chip()?.getAttribute('aria-pressed')).toBe('true');
      control('[data-action="reset-key"]').click();
      expect(chip()?.getAttribute('aria-pressed')).toBe('false');
    });

    it('goes back to the stored key and unpressed when the save of the chip fails', async () => {
      const onSemitoneSet = vi.fn(async () => {
        throw new Error('disk full');
      });
      await openSheetWith({ rangeTests: [RANGE], onSemitoneSet });
      chip()?.click();
      expect(chip()?.getAttribute('aria-pressed')).toBe('true');
      await vi.waitFor(() => expect(chip()?.getAttribute('aria-pressed')).toBe('false'));
      expect(keyOutput()).not.toMatch(/^-5/);
    });

    it('is off where the key buttons are off, and a forced press does nothing', async () => {
      const onSemitoneSet = vi.fn();
      await openSheetWith({ rangeTests: [RANGE], onSemitoneSet, pitchShiftEnabled: false, pitchShiftReason: 'low-memory' as never });
      expect(chip()?.disabled).toBe(true);
      chip()?.removeAttribute('disabled');
      chip()?.click();
      expect(onSemitoneSet).not.toHaveBeenCalled();
    });

    it('says another key for the chip of a song whose range lies in another place', async () => {
      await openSheetWith({ rangeTests: [RANGE] }, template({ segment: { startSec: 60, endSec: 70, sourceDurationSec: 120 } }));
      expect(text('[data-key-chip]')).toBe('권장 −12');
    });
  });

  describe('in other languages', () => {
    it('writes the screen in English with scientific names', async () => {
      mount({ locale: 'en', languagePreference: 'en', rangeTests: [RANGE] });
      control('[data-action="open-settings"]').click();
      expect(text('[data-range-settings] legend')).toBe('Range');
      expect(text('[data-range-summary-text]')).toBe('Comfortable range G3 ~ G4');
      control('[data-action="open-range-test"]').click();
      await ready();
      expect(text('#range-test-title')).toBe(rangeTestCopy('en').title);
      expect(text('[data-range-stage]')).toBe('1 / 2 Low');
      sing(69, 0, 830);
      expect(text('[data-range-now-note]')).toBe('A4');
      expect(text('[data-range-now-hold]')).toBe('held 0.8 s');
    });
  });


  describe('the chip of S4a follows what it is made from (fix cycle 1)', () => {
    const chip = () => root.querySelector<HTMLButtonElement>('[data-key-chip]');
    const closeSheet = () => control('[data-action="close-sheet"]').click();
    const openRangeSheet = () => control('[data-action="open-range-sheet"]').click();
    const noReference = () => template({ referencePitches: [] });

    it('has no chip while the reference is being analysed, whatever range was measured, and has it again when the analysis ends', async () => {
      const app = await openPractice({ rangeTests: [RANGE] });
      sheetOpen();
      expect(text('[data-key-chip]')).toBe('권장 −5');

      app.setReferenceAnalysisProgress(40);
      expect(chip()).toBeNull();
      app.setReferenceAnalysisProgress(null);
      expect(text('[data-key-chip]')).toBe('권장 −5');
    });

    it.each([
      ['the reference then the end of the analysis', (app: LocalPracticeApp) => {
        app.setPracticeReference(SONG_ID, REFERENCE);
        app.setReferenceAnalysisProgress(null);
      }],
      ['the end of the analysis then the reference', (app: LocalPracticeApp) => {
        app.setReferenceAnalysisProgress(null);
        app.setPracticeReference(SONG_ID, REFERENCE);
      }]
    ])('shows the chip of a song whose reference arrives while S4a is open: %s', async (_name, arrive) => {
      const app = await openPractice({ rangeTests: [RANGE] }, noReference());
      app.setReferenceAnalysisProgress(30);
      sheetOpen();
      expect(chip()).toBeNull();

      arrive(app);

      expect(text('[data-key-chip]')).toBe('권장 −5');
      expect(chip()?.dataset.keyChip).toBe('recommend');
    });

    it('shows "음역 찾기" once the reference of a song arrives while no range was measured, and opens the test', async () => {
      const app = await openPractice({}, noReference());
      app.setReferenceAnalysisProgress(30);
      sheetOpen();
      expect(chip()).toBeNull();
      app.setPracticeReference(SONG_ID, REFERENCE);
      app.setReferenceAnalysisProgress(null);
      expect(text('[data-key-chip]')).toBe('음역 찾기');
      chip()?.click();
      await vi.waitFor(() => expect(view()).toBe('range-test'));
    });

    it('shows the chip of a reference that arrived while S4a was closed, when S4a opens', async () => {
      const app = await openPractice({ rangeTests: [RANGE] }, noReference());
      app.setPracticeReference(SONG_ID, REFERENCE);
      sheetOpen();
      expect(text('[data-key-chip]')).toBe('권장 −5');
    });

    it('takes the chip away when the analysis runs again with S4a open, and a forced press does nothing', async () => {
      const onSemitoneSet = vi.fn();
      const app = await openPractice({ rangeTests: [RANGE], onSemitoneSet });
      sheetOpen();
      const stale = chip();
      expect(stale).not.toBeNull();

      app.setReferenceAnalysisProgress(10);
      expect(chip()).toBeNull();
      stale?.click();
      expect(onSemitoneSet).not.toHaveBeenCalled();
    });

    it('says the key of the section that was picked and applies the same key: the label and the press never differ', async () => {
      const onSemitoneSet = vi.fn(async (semitoneShift: number) => template({ semitoneShift }));
      await openPractice({ rangeTests: [RANGE], onSemitoneSet, onPracticeRangeChange: async (_id: string, segment: Segment | null) => template({ segment }) });
      sheetOpen();
      expect(text('[data-key-chip]')).toBe('권장 −5');
      closeSheet();
      openRangeSheet();
      control('[data-action="select-section"][data-section-id="s-high"]').click();
      closeSheet();

      sheetOpen();
      expect(text('[data-key-chip]')).toBe('권장 −12');
      chip()?.click();

      expect(onSemitoneSet).toHaveBeenCalledExactlyOnceWith(-12);
    });

    it('does not keep a pressed chip when the section changes: the new key is offered and the press applies it', async () => {
      const onSemitoneSet = vi.fn(async (semitoneShift: number) => template({ semitoneShift }));
      await openPractice({ rangeTests: [RANGE], onSemitoneSet, onPracticeRangeChange: async (_id: string, segment: Segment | null) => template({ segment }) }, template({ semitoneShift: -5 }));
      sheetOpen();
      expect(chip()?.getAttribute('aria-pressed')).toBe('true');
      expect(chip()?.disabled).toBe(true);
      closeSheet();
      openRangeSheet();
      control('[data-action="select-section"][data-section-id="s-high"]').click();
      closeSheet();
      sheetOpen();

      expect(chip()?.getAttribute('aria-pressed')).toBe('false');
      expect(chip()?.disabled).toBe(false);
      expect(text('[data-key-chip]')).toBe('권장 −12');
    });

    it('says the key of a range that changes while S4a is open, as a save that failed puts the old range back', async () => {
      let fail: (error: Error) => void = () => undefined;
      const onPracticeRangeChange = vi.fn(() => new Promise<never>((_resolve, reject) => {
        fail = reject;
      }));
      await openPractice({ rangeTests: [RANGE], onPracticeRangeChange });
      openRangeSheet();
      control('[data-action="select-section"][data-section-id="s-high"]').click();
      closeSheet();
      sheetOpen();
      expect(text('[data-key-chip]')).toBe('권장 −12');

      fail(new Error('disk full'));

      await vi.waitFor(() => expect(text('[data-key-chip]')).toBe('권장 −5'));
    });

    it('uses the temporary range of a spot while it is up and the stored range again when it ends', async () => {
      const app = await openPractice({ rangeTests: [RANGE] });
      const now = new TakeRig({ id: 'now', createdAt: 2_000 }).sing(13, 14.2, 60, 100).mark(14.2).take();
      app.showTakeReview({ recording: recordingFor(now), songTakes: [now] });
      control('[data-action="review-practice-spot"]').click();
      await vi.waitFor(() => expect(root.querySelector<HTMLElement>('[data-practice-temporary]')?.hidden).toBe(false));

      sheetOpen();
      expect(text('[data-key-chip]')).toBe('권장 원키');
      closeSheet();
      control('[data-action="end-temporary-range"]').click();
      sheetOpen();

      expect(text('[data-key-chip]')).toBe('권장 −5');
    });

    it('follows a list of ranges that was put back, and the key buttons being locked or unlocked', async () => {
      const app = await openPractice({ rangeTests: [RANGE] });
      sheetOpen();
      expect(text('[data-key-chip]')).toBe('권장 −5');

      app.setRangeTests([]);
      expect(text('[data-key-chip]')).toBe('음역 찾기');
      app.setRangeTests([RANGE]);
      expect(chip()?.disabled).toBe(false);
      app.setPitchShiftCapability({ enabled: false, reason: 'low-memory' as never, standardPlaybackEnabled: true });
      expect(chip()?.disabled).toBe(true);
    });

    it('shows the queued key line when the recommended key is applied while the song plays, and the chip is pressed', async () => {
      const onSemitoneSet = vi.fn(async (semitoneShift: number) => template({ semitoneShift }));
      const app = await openPractice({ rangeTests: [RANGE], onSemitoneSet });
      app.setPlaybackState('playing');
      sheetOpen();

      chip()?.click();

      expect(root.querySelector('.practice-message')?.textContent).toBe('키 −5 준비 중 · 다음 반복부터 적용');
      expect(chip()?.getAttribute('aria-pressed')).toBe('true');
    });
  });


  describe('what is stored, what is shown, and the microphone in the background (fix cycle 1)', () => {
    const NOW = new Date(2026, 10, 17, 9, 30).getTime();

    async function fromSettings(options: RenderAppOptions = {}) {
      const app = mount(options);
      control('[data-action="open-settings"]').click();
      control('[data-action="open-range-test"]').click();
      await measure();
      return app;
    }

    it('stores the time of the clock of the device with the range and puts it first, before a test measured at an earlier time', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(NOW);
      const earlier = { comfortLow: 40, comfortHigh: 50, strainHigh: null, measuredAt: NOW - 86_400_000 };
      const onRangeTestsSave = vi.fn(async () => true);

      await fromSettings({ rangeTests: [earlier], onRangeTestsSave });

      expect(onRangeTestsSave).toHaveBeenCalledTimes(1);
      const [saved] = onRangeTestsSave.mock.calls[0] as unknown as [RangeTest[]];
      // The clock of the test is faked and runs a little while the waits go on.
      expect(saved[0]).toEqual({ comfortLow: 55, comfortHigh: 67, strainHigh: null, measuredAt: expect.any(Number) });
      expect(saved[0].measuredAt).toBeGreaterThanOrEqual(NOW);
      expect(saved[0].measuredAt).toBeLessThan(NOW + 5_000);
      expect(saved[1]).toEqual(earlier);
      control('[data-action="close-range-test"].button').click();
      expect(text('[data-range-summary-text]')).toBe('편한 음역 1옥 솔 · G3 ~ 2옥 솔 · G4');
    });

    it('shows the newest of several ranges in Settings, not the oldest', () => {
      const older = { comfortLow: 40, comfortHigh: 50, strainHigh: null, measuredAt: 1 };
      mount({ rangeTests: [RANGE, older] });
      control('[data-action="open-settings"]').click();
      expect(text('[data-range-summary-text]')).toBe('편한 음역 1옥 솔 · G3 ~ 2옥 솔 · G4');
    });

    it('centres the ladder, before a voice is heard, on the low edge of the last range at stage 1 and on its high edge at stage 2', async () => {
      mount({ rangeTests: [RANGE] });
      control('[data-action="open-settings"]').click();
      control('[data-action="open-range-test"]').click();
      await ready();
      const middle = () => root.querySelectorAll('[data-range-cell]')[3]?.getAttribute('data-range-cell');
      expect(middle()).toBe('55');
      sing(55, 0, 1_100);
      control('[data-action="range-done"]').click();
      expect(middle()).toBe('67');
    });

    it('writes the lines of Settings and History with the scientific names when that is the setting', () => {
      const tests = [{ comfortLow: 55, comfortHigh: 67, strainHigh: 69, measuredAt: new Date(2026, 10, 16, 10).getTime() }];
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(NOW);
      mount({ rangeTests: tests, noteNotation: 'scientific', onListHistory: async () => [] });
      control('[data-action="open-settings"]').click();
      expect(text('[data-range-summary-text]')).toBe('편한 음역 G3 ~ G4');
      control('[data-action="open-library"]').click();
      control('[data-tab-bar] [data-action="open-history"]').click();
      expect(text('[data-history-range]')).toBe('11월 16일 · G3 ~ G4 · 힘주면 ~A4');
    });

    it('writes the lines of Settings and History with the Korean names when that is the setting', () => {
      const tests = [{ comfortLow: 55, comfortHigh: 67, strainHigh: 69, measuredAt: new Date(2026, 10, 16, 10).getTime() }];
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(NOW);
      mount({ rangeTests: tests, noteNotation: 'korean', onListHistory: async () => [] });
      control('[data-action="open-settings"]').click();
      expect(text('[data-range-summary-text]')).toBe('편한 음역 1옥 솔 ~ 2옥 솔');
      control('[data-action="open-library"]').click();
      control('[data-tab-bar] [data-action="open-history"]').click();
      expect(text('[data-history-range]')).toBe('11월 16일 · 1옥 솔 ~ 2옥 솔 · 힘주면 ~2옥 라');
    });

    it('shows the History group again when the list of ranges is put back after a save that failed', async () => {
      const app = mount({ rangeTests: [RANGE], onListHistory: async () => [] });
      control('[data-tab-bar] [data-action="open-history"]').click();
      expect(root.querySelector('[data-history-range]')).not.toBeNull();

      app.setRangeTests([]);

      expect(text('[data-history-range-empty]')).toBe('아직 음역을 찾지 않았어요');
      expect(root.querySelector('[data-history-range]')).toBeNull();
    });

    it('shows the group of ranges in History also when the takes could not be read', async () => {
      mount({
        rangeTests: [RANGE],
        onListHistory: () => {
          throw new Error('read failed');
        }
      });
      control('[data-tab-bar] [data-action="open-history"]').click();
      await vi.waitFor(() => expect(text('.history-message')).not.toBe(''));
      expect(root.querySelector('[data-history-range]')).not.toBeNull();
      expect(text('[data-history-ranges] [data-action="open-range-test"]')).toBe('다시 찾기');
    });

    it('keeps one web history entry from History too, and the browser back goes back to History', async () => {
      mount({ webBackHistory: true, onListHistory: async () => [] });
      control('[data-tab-bar] [data-action="open-history"]').click();
      const entry = window.history.state;
      control('[data-history-ranges] [data-action="open-range-test"]').click();
      expect(window.history.state).toEqual({ vocalDrill: 'guard' });

      window.history.back();

      await vi.waitFor(() => expect(view()).toBe('history'));
      expect(window.history.state).toEqual(entry);
    });

    it('opens paused, with the microphone off, when the app went to the background while Practice was ending, and starts it on "이어서 하기"', async () => {
      let release: (shouldNavigate: boolean) => void = () => undefined;
      const onLeavePractice = vi.fn(() => new Promise<boolean>((resolve) => {
        release = resolve;
      }));
      await openPractice({ onLeavePractice });
      sheetOpen();
      control('[data-key-chip]').click();
      await Promise.resolve();
      const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
      document.dispatchEvent(new Event('visibilitychange'));

      release(true);
      await vi.waitFor(() => expect(view()).toBe('range-test'));

      expect(starts).toHaveLength(0);
      expect(root.querySelector('[data-range-test]')?.getAttribute('data-range-phase')).toBe('paused');
      expect(text('[data-action="range-resume"]')).toBe('이어서 하기');
      visibility.mockReturnValue('visible');
      document.dispatchEvent(new Event('visibilitychange'));
      expect(starts).toHaveLength(0);
      control('[data-action="range-resume"]').click();
      expect(starts).toHaveLength(1);
      await ready();
      visibility.mockRestore();
    });

    it('shows the result and the saved range when the microphone fails while the range is being saved, and saves once', async () => {
      let stored: (value: boolean) => void = () => undefined;
      const onRangeTestsSave = vi.fn(() => new Promise<boolean>((resolve) => {
        stored = resolve;
      }));
      mount({ onRangeTestsSave });
      control('[data-action="open-settings"]').click();
      control('[data-action="open-range-test"]').click();
      await ready();
      sing(55, 0, 1_100);
      control('[data-action="range-done"]').click();
      sing(67, 5_000, 6_100);
      control('[data-action="range-done"]').click();
      expect(root.querySelector('[data-range-test]')?.getAttribute('data-range-phase')).toBe('saving');

      lastStart().onFailure(new Error('Microphone track ended.'));
      stored(true);

      await vi.waitFor(() => expect(root.querySelector('[data-range-test]')?.getAttribute('data-range-phase')).toBe('result'));
      expect(root.querySelector('[data-range-gate]')).toBeNull();
      expect(text('[data-range-comfort]')).toBe('편한 음역 1옥 솔 · G3 ~ 2옥 솔 · G4');
      expect(onRangeTestsSave).toHaveBeenCalledTimes(1);
      expect(log.filter((entry) => entry === 'stop')).not.toHaveLength(0);
    });
  });

});
