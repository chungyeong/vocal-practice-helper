// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderApp as renderProductionApp, type LocalPracticeApp, type RenderAppOptions } from '../../src/ui/app';
import { uiFeedbackMessage, warmupProgramCopy } from '../../src/i18n/catalog';
import type { DetectedPitch } from '../../src/audio/pitch';
import type { WarmupProgramState } from '../../src/practice/warmup-program';
import type { PracticeTemplate } from '../../src/storage/local-store';

// redesign-2026-11.md §6 "R4 구현 기준": the warm-up program S9 inside the app — entries and exits, the question, the
// background, the microphone, the verdict of the response, the screen kept on, the range test, the end, the save.
const COPY = warmupProgramCopy('ko');
const LABELS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

function frame(timestampMs: number, midi: number): DetectedPitch {
  return { timestampMs, frequencyHz: 440, note: `${LABELS[midi % 12]}${Math.floor(midi / 12) - 1}`, cents: 0, confidence: 0.9, voiced: true };
}

function song(): PracticeTemplate {
  return {
    id: 'song-1', name: 'My song', type: 'song',
    source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 120, sizeBytes: 10, decodeStatus: 'ready', blobKey: 'song-1:source', waveformPeaks: [0.3] },
    segment: { startSec: 10, endSec: 20, sourceDurationSec: 120 }, semitoneShift: 0, loopCount: 3, restSeconds: 2, createdAt: 1, updatedAt: 1
  };
}

interface Start {
  onPitch: (pitch: DetectedPitch) => void;
  onFailure: (error: unknown) => void;
}

describe('the warm-up program S9 in the app (redesign §6 R4)', () => {
  let root: HTMLDivElement;
  let apps: LocalPracticeApp[] = [];
  let starts: Start[] = [];
  let log: string[] = [];
  let plays: Array<{ notes: Array<{ midi: number; startSec: number; durationSec: number }>; onInterrupted: () => void; startsAtMs: number; endsAtMs: number }> = [];

  beforeEach(() => {
    window.history.replaceState(null, '');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] });
    root = document.createElement('div');
    document.body.append(root);
    vi.stubGlobal('scrollTo', vi.fn());
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
  });

  afterEach(() => {
    apps.forEach((app) => app.destroy());
    apps = [];
    starts = [];
    log = [];
    plays = [];
    root.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const control = <T extends Element = HTMLButtonElement>(selector: string) => {
    const element = root.querySelector<T>(selector);
    if (!element) {
      throw new Error(`nothing matches ${selector}`);
    }
    return element;
  };
  const view = () => root.querySelector('[data-view]')?.getAttribute('data-view');
  const phase = () => root.querySelector('[data-warmup-program]')?.getAttribute('data-warmup-phase');
  const text = (selector: string) => root.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? null;
  const press = (action: string) => control(`[data-action="${action}"]`).click();
  const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);

  function mount(options: RenderAppOptions = {}): LocalPracticeApp {
    const app = renderProductionApp(root, {
      locale: 'ko',
      languagePreference: 'ko',
      rangeTests: [{ comfortLow: 48, comfortHigh: 72, strainHigh: null, measuredAt: 1 }],
      onStartPitchMonitor: () => undefined,
      onStartProgramMonitor: (onPitch, onFailure) => {
        log.push('mic-start');
        starts.push({ onPitch, onFailure });
      },
      onStopProgramMonitor: () => {
        log.push('mic-stop');
      },
      onPreloadProgramNotes: async () => undefined,
      onPlayProgramNotes: async (notes, onInterrupted) => {
        const startsAtMs = performance.now() + 50;
        const last = notes[notes.length - 1];
        const endsAtMs = startsAtMs + (last.startSec + last.durationSec) * 1_000;
        plays.push({ notes, onInterrupted, startsAtMs, endsAtMs });
        log.push('play');
        return { startsAtMs, endsAtMs };
      },
      onStopProgramNotes: () => {
        log.push('notes-stop');
      },
      ...options
    });
    apps.push(app);
    return app;
  }

  /** Opens S9 from Home, starts it, and skips the breathing: the first key's call is playing. */
  async function intoFirstKey(options: RenderAppOptions = {}): Promise<LocalPracticeApp> {
    const app = mount(options);
    press('open-warmup-program');
    press('warmup-start');
    await advance(0);
    press('warmup-skip');
    await advance(0);
    return app;
  }

  /** Moves to the start of the response of the key whose call started at the last play. */
  async function toResponse(): Promise<number> {
    const last = plays[plays.length - 1];
    await advance(last.endsAtMs - performance.now() + 1);
    return last.endsAtMs;
  }

  describe('entering and leaving', () => {
    it('opens as a full screen with no tab bar, no microphone and no sound before the start', () => {
      const onViewChange = vi.fn();
      mount({ onViewChange });
      press('open-warmup-program');

      expect(view()).toBe('warmup-program');
      expect(onViewChange).toHaveBeenLastCalledWith('warmup-program');
      expect(root.querySelector('[data-tab-bar]')).toBeNull();
      expect(phase()).toBe('start');
      expect(log).toEqual([]);
    });

    it('leaves at once from the start screen with the X, to Home', () => {
      mount();
      press('open-warmup-program');

      press('close-warmup-program');

      expect(view()).toBe('home');
    });

    it('asks before leaving a running program, stops the sound and the microphone first, and "yes" goes Home', async () => {
      await intoFirstKey();
      log.length = 0;

      press('close-warmup-program');

      expect(phase()).toBe('confirm-quit');
      expect(view()).toBe('warmup-program');
      expect(text('#warmup-quit-title')).toBe('목 풀기를 그만할까요?');
      expect(log).toEqual(['notes-stop', 'mic-stop']);

      press('warmup-quit-yes');

      expect(view()).toBe('home');
      expect(root.querySelector('[data-warmup-program]')).toBeNull();
    });

    it('plays the key again from its call after "no"', async () => {
      await intoFirstKey();
      press('close-warmup-program');

      press('warmup-quit-no');
      await advance(0);

      expect(phase()).toBe('call');
      expect(plays).toHaveLength(2);
      expect(plays[1].notes).toEqual(plays[0].notes);
      expect(starts).toHaveLength(2);
    });

    it('asks with the Android back, closes the question with the next back, and leaves with "yes"', async () => {
      const app = await intoFirstKey();

      expect(app.handleBack()).toBe('handled');
      expect(phase()).toBe('confirm-quit');
      expect(app.handleBack()).toBe('handled');
      await advance(0);
      expect(phase()).toBe('call');
      expect(view()).toBe('warmup-program');
      expect(app.handleBack()).toBe('handled');
      press('warmup-quit-yes');
      expect(view()).toBe('home');
    });

    it('keeps one web history entry while it is up and asks on the browser back', async () => {
      mount({ webBackHistory: true });
      press('open-warmup-program');
      expect(window.history.state).toEqual({ vocalDrill: 'guard' });
      press('warmup-start');
      await advance(0);

      window.history.back();
      await vi.waitFor(() => expect(phase()).toBe('confirm-quit'));
      expect(view()).toBe('warmup-program');
    });

    it('stops the microphone before any other view shows when the app navigates away', async () => {
      const app = await intoFirstKey();
      log.length = 0;

      app.navigate('my-songs');

      expect(log).toContain('mic-stop');
      expect(view()).toBe('my-songs');
    });
  });

  describe('the microphone and the verdict', () => {
    it('keeps the microphone off in the breathing and starts it once in the first pattern step', async () => {
      mount();
      press('open-warmup-program');
      press('warmup-start');
      await advance(30_000);
      expect(phase()).toBe('breathing');
      expect(starts).toHaveLength(0);

      await advance(30_100);

      expect(phase()).toBe('call');
      expect(starts).toHaveLength(1);
      expect(plays).toHaveLength(1);
    });

    /** The word the verdict chip shows; every word stays in the chip to keep its room (owner feedback 1 and 6). */
    const verdictShown = () => {
      const chip = root.querySelector('[data-warmup-verdict]');
      const state = chip?.getAttribute('data-state') ?? '';
      return state === '' ? '' : chip?.querySelector(`[data-word="${state}"]`)?.textContent ?? null;
    };
    // The first key of the lip trill over the 48–72 range: 5-4-3-2-1 from D3, one note every 0.75 s.
    const FIRST_KEY = [57, 55, 54, 52, 50];
    /**
     * Sings the pattern of the first key `offset` semitones off every 20 ms over [fromMs, toMs) of a response that
     * started at `responseFrom`, and returns the word the chip showed after each frame.
     */
    const sing = (offset: number, responseFrom: number, fromMs: number, toMs: number): string[] => {
      const shown: string[] = [];
      for (let at = fromMs; at < toMs; at += 20) {
        const note = FIRST_KEY[Math.min(FIRST_KEY.length - 1, Math.floor((at - responseFrom) / 750))];
        starts[0].onPitch(frame(at, note + offset));
        shown.push(verdictShown() ?? '?');
      }
      return shown;
    };

    it('shows no verdict while the call plays, a short verdict in the response, and clears it at once when the response ends', async () => {
      await intoFirstKey();
      const callFrom = performance.now();
      expect(sing(0, callFrom, callFrom, callFrom + 1_500).every((word) => word === '')).toBe(true);
      expect(text('[data-live-note]')).toBe('—');

      const responseFrom = await toResponse();
      expect(phase()).toBe('response');
      sing(0, responseFrom, responseFrom, responseFrom + 1_500);
      expect(text('[data-live-note]')).not.toBe('—');
      expect(verdictShown()).toBe(COPY.verdict.on);
      // The sentence of Practice, with the name of the target, is not written on this screen.
      expect(root.querySelector('[data-live-status]')).toBeNull();
      expect(text('[data-warmup-verdict]')).not.toContain('목표');

      await advance(3_750);
      expect(phase()).toBe('rest');
      expect(verdictShown()).toBe('');
      expect(text('[data-live-note]')).toBe('—');
    });

    it('keeps the verdict across the notes of the pattern and changes it only after the new state has lasted half a second', async () => {
      await intoFirstKey();
      const responseFrom = await toResponse();
      const onPitch = sing(0, responseFrom, responseFrom, responseFrom + 1_500);
      // Never empty again once shown, though each note starts its own verdict.
      expect(onPitch.slice(onPitch.indexOf(COPY.verdict.on))).toEqual(onPitch.slice(onPitch.indexOf(COPY.verdict.on)).map(() => COPY.verdict.on));

      // Two semitones high: the verdict takes its own half second, and the chip half a second more.
      const high = sing(2, responseFrom, responseFrom + 1_500, responseFrom + 3_500);
      const firstHigh = high.indexOf(COPY.verdict.high);
      expect(firstHigh * 20).toBeGreaterThanOrEqual(1_000);
      expect(high.slice(0, firstHigh).every((word) => word === COPY.verdict.on)).toBe(true);
      expect(high.at(-1)).toBe(COPY.verdict.high);
    });

    it('never shows a state shorter than the hold', async () => {
      await intoFirstKey();
      const responseFrom = await toResponse();
      expect(sing(2, responseFrom, responseFrom, responseFrom + 1_500).at(-1)).toBe(COPY.verdict.high);

      // Long enough for the verdict itself to say low (its own half second), shorter than that and the chip's hold.
      const dip = [...sing(-2, responseFrom, responseFrom + 1_500, responseFrom + 2_300), ...sing(2, responseFrom, responseFrom + 2_300, responseFrom + 3_500)];
      expect(dip).not.toContain(COPY.verdict.low);
      expect(dip.at(-1)).toBe(COPY.verdict.high);
    });

    it('empties the chip half a second after the voice stops, not later', async () => {
      await intoFirstKey();
      const responseFrom = await toResponse();
      sing(0, responseFrom, responseFrom, responseFrom + 1_500);
      const silent: string[] = [];
      for (let at = responseFrom + 1_500; at < responseFrom + 3_000; at += 20) {
        starts[0].onPitch({ timestampMs: at, frequencyHz: 0, note: '—', cents: 0, confidence: 0, voiced: false });
        silent.push(verdictShown() ?? '?');
      }
      // Review finding: the note hold's own half second must not come before the chip's.
      const emptyAfterMs = silent.indexOf('') * 20;
      expect(silent[0]).toBe(COPY.verdict.on);
      expect(emptyAfterMs).toBeGreaterThanOrEqual(480);
      expect(emptyAfterMs).toBeLessThanOrEqual(540);
    });

    // Redesign §12-4 H3 leaves the warm-up as it was: a voice that stops in the response says "감지 전" again, with no
    // muted-dash mark of the Practice lane (review F1).
    it('keeps saying "감지 전" after the voice stops in the response, unlike the Practice lane', async () => {
      await intoFirstKey();
      const responseFrom = await toResponse();
      sing(0, responseFrom, responseFrom, responseFrom + 1_500);
      for (let at = responseFrom + 1_500; at < responseFrom + 2_500; at += 20) {
        starts[0].onPitch({ timestampMs: at, frequencyHz: 0, note: '—', cents: 0, confidence: 0, voiced: false });
      }
      expect(text('[data-live-note]')).toBe('감지 전');
      expect(root.querySelector('[data-live-note]')?.hasAttribute('data-live-note-empty')).toBe(false);
    });

    // Review finding: each note starts its verdict and octave count again, so the octave has to be read at once.
    it.each([[12, 'octave-above', 'high'], [-12, 'octave-below', 'low']] as const)('says a key sung %i semitones off is that octave, never on pitch or only a direction', async (offset, octave, direction) => {
      await intoFirstKey();
      const responseFrom = await toResponse();
      const shown = sing(offset, responseFrom, responseFrom, responseFrom + 3_700);
      expect(shown.at(-1)).toBe(COPY.verdict[octave]);
      expect(shown).not.toContain(COPY.verdict[direction]);
      expect(shown).not.toContain(COPY.verdict.on);
    });

    // Review finding: a note sung apart from the next ("“아”로 또박또박") leaves a short silence at its end, which is no news.
    it.each([[0, 'on'], [2, 'high']] as const)('shows the verdict of a key sung %i semitones off note by note, with a short silence after each note', async (offset, state) => {
      await intoFirstKey();
      const responseFrom = await toResponse();
      const shown: string[] = [];
      for (let at = responseFrom; at < responseFrom + 3_740; at += 20) {
        const inNote = (at - responseFrom) % 750;
        const note = FIRST_KEY[Math.floor((at - responseFrom) / 750)];
        starts[0].onPitch(inNote >= 650 ? { timestampMs: at, frequencyHz: 0, note: '—', cents: 0, confidence: 0, voiced: false } : frame(at, note + offset));
        shown.push(verdictShown() ?? '?');
      }
      expect(shown.at(-1)).toBe(COPY.verdict[state]);
      expect(shown.slice(shown.indexOf(COPY.verdict[state]))).toEqual(shown.slice(shown.indexOf(COPY.verdict[state])).map(() => COPY.verdict[state]));
    });

    it('turns an on-pitch chip into an octave once the octave has lasted half a second', async () => {
      await intoFirstKey();
      const responseFrom = await toResponse();
      expect(sing(0, responseFrom, responseFrom, responseFrom + 1_500).at(-1)).toBe(COPY.verdict.on);
      expect(sing(12, responseFrom, responseFrom + 1_500, responseFrom + 3_000).at(-1)).toBe(COPY.verdict['octave-above']);
    });

    it('says the microphone was denied, and the retry starts it again', async () => {
      const denied = new DOMException('denied', 'NotAllowedError');
      let first = true;
      await intoFirstKey({
        onStartProgramMonitor: (onPitch, onFailure) => {
          starts.push({ onPitch, onFailure });
          if (first) {
            first = false;
            return Promise.reject(denied);
          }
          return undefined;
        }
      });

      expect(phase()).toBe('mic-denied');
      expect(root.querySelector('[data-warmup-gate]')).not.toBeNull();

      press('warmup-retry');
      await advance(0);

      expect(phase()).toBe('call');
    });
  });

  describe('the background and the screen', () => {
    it('pauses at once in the background, shows "이어서 하기", and plays the key from its call after it', async () => {
      await intoFirstKey();
      log.length = 0;

      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));

      expect(phase()).toBe('paused');
      expect(log).toEqual(['notes-stop', 'mic-stop']);
      expect(text('[data-action="warmup-resume"]')).toBe(COPY.resume);
      await advance(30_000);
      expect(plays).toHaveLength(1);

      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
      document.dispatchEvent(new Event('visibilitychange'));
      expect(phase()).toBe('paused');
      press('warmup-resume');
      await advance(0);

      expect(phase()).toBe('call');
      expect(plays).toHaveLength(2);
    });

    it('keeps the screen on while it runs and lets go when it pauses, asks or ends', async () => {
      const onPracticeActivityChange = vi.fn();
      mount({ onPracticeActivityChange });
      press('open-warmup-program');
      expect(onPracticeActivityChange).not.toHaveBeenCalled();

      press('warmup-start');
      await advance(0);
      expect(onPracticeActivityChange).toHaveBeenLastCalledWith(true);

      press('warmup-pause');
      expect(onPracticeActivityChange).toHaveBeenLastCalledWith(false);
      press('warmup-resume');
      expect(onPracticeActivityChange).toHaveBeenLastCalledWith(true);
      press('close-warmup-program');
      expect(onPracticeActivityChange).toHaveBeenLastCalledWith(false);
    });

    it('reports the question as an open overlay, so no banner shows over it', async () => {
      const onOverlayOpenChange = vi.fn();
      await intoFirstKey({ onOverlayOpenChange });
      expect(onOverlayOpenChange).not.toHaveBeenCalledWith(true);

      press('close-warmup-program');
      expect(onOverlayOpenChange).toHaveBeenLastCalledWith(true);
      press('warmup-quit-no');
      expect(onOverlayOpenChange).toHaveBeenLastCalledWith(false);
    });
  });

  describe('the range test and the end', () => {
    it('opens the range test from the start screen and comes back to the program', async () => {
      const app = mount({ rangeTests: [] });
      void app;
      press('open-warmup-program');
      expect(text('[data-warmup-range]')).toBe(COPY.rangeNone);

      press('warmup-find-range');
      expect(view()).toBe('range-test');
      press('close-range-test');

      expect(view()).toBe('warmup-program');
      expect(phase()).toBe('start');
    });

    it('ends after the last step with the highest note, goes Home with "홈으로" and has no practice button without a last song', async () => {
      mount();
      press('open-warmup-program');
      press('warmup-start');
      await advance(0);
      for (let step = 0; step < 6; step += 1) {
        press('warmup-skip');
        await advance(0);
      }

      expect(phase()).toBe('finished');
      expect(text('[data-warmup-finished]')).toBe(COPY.finishedTitle);
      expect(root.querySelector('[data-action="warmup-practice"]')).toBeNull();
      expect(log).toContain('mic-stop');

      press('warmup-home');
      expect(view()).toBe('home');
    });

    it('opens the last practice song from "연습하러 가기", the way Home resumes it', async () => {
      const onOpenTemplate = vi.fn(async () => song());
      const app = mount({ lastPracticeTemplateId: 'song-1', onOpenTemplate });
      app.setTemplates([song()]);
      press('open-warmup-program');
      press('warmup-start');
      await advance(0);
      for (let step = 0; step < 6; step += 1) {
        press('warmup-skip');
        await advance(0);
      }

      press('warmup-practice');
      await advance(0);

      expect(onOpenTemplate).toHaveBeenCalledWith('song-1');
      expect(view()).toBe('practice');
    });
  });

  describe('the saved cap and records', () => {
    it('saves the cap when stop here is pressed and a finished record at the end', async () => {
      const saved: WarmupProgramState[] = [];
      await intoFirstKey({ onWarmupProgramSave: async (state) => {
        saved.push(state);
        return true;
      } });

      press('warmup-stop-here');
      await advance(0);
      expect(saved).toHaveLength(1);
      expect(saved[0].cap?.midi).toBe(57);
      // The siren does not fit under the new cap and is left out, so three presses reach the end.
      for (let step = 0; step < 3; step += 1) {
        press('warmup-skip');
        await advance(0);
      }

      expect(phase()).toBe('finished');
      expect(saved).toHaveLength(2);
      expect(saved[1].history).toHaveLength(1);
      expect(saved[1].history[0]).toMatchObject({ highestMidi: null, finished: true });
    });

    it('starts the next visit from the stored cap', async () => {
      mount({ warmupProgram: { cap: { midi: 57, changedOn: '2026-11-01' }, history: [] } });
      press('open-warmup-program');

      const siren = [...root.querySelectorAll('.warmup-plan-step')][3];
      expect(siren?.getAttribute('data-skipped')).toBe('true');
    });

    it('says a record could not be saved and takes the cap back', async () => {
      await intoFirstKey({ onWarmupProgramSave: async () => false });

      press('warmup-stop-here');
      await advance(0);

      expect(text('[data-warmup-message]')).toBe(COPY.saveFailed);
    });

    it('says a failed settings save on the program\'s own line too', async () => {
      const app = await intoFirstKey();

      app.showSettingsSaveFailure('warmupProgram');

      expect(text('[data-warmup-message]')).toBe(uiFeedbackMessage('ko', 'settings-save-failed'));
    });

    it('does not keep in memory a cap whose save failed: the next visit plans without it', async () => {
      await intoFirstKey({ onWarmupProgramSave: async () => false });
      press('warmup-stop-here');
      await advance(0);
      press('close-warmup-program');
      press('warmup-quit-yes');
      expect(view()).toBe('home');

      press('open-warmup-program');

      const siren = [...root.querySelectorAll('.warmup-plan-step')][3];
      expect(siren?.getAttribute('data-skipped')).toBe('false');
    });

    it('stores the calendar date of the device time zone, not the UTC date', async () => {
      const original = process.env.TZ;
      process.env.TZ = 'Asia/Seoul';
      try {
        vi.setSystemTime(Date.UTC(2026, 10, 18, 16, 30));
        const saved: WarmupProgramState[] = [];
        await intoFirstKey({ onWarmupProgramSave: async (state) => {
          saved.push(state);
          return true;
        } });
        press('warmup-stop-here');
        await advance(0);
        expect(saved[0]?.cap?.changedOn).toBe('2026-11-19');
      } finally {
        if (original === undefined) {
          delete process.env.TZ;
        } else {
          process.env.TZ = original;
        }
      }
    });
  });

  describe('a new range clears the cap (세부 결정 3)', () => {
    const records = [{ date: '2026-11-01', highestMidi: 60, finished: true }];
    let rangeSink: ((frame: DetectedPitch) => void) | null = null;
    const rangesSaved: number[] = [];

    beforeEach(() => {
      rangesSaved.length = 0;
    });

    const rangeOptions = (saves: WarmupProgramState[]): RenderAppOptions => ({
      warmupProgram: { cap: { midi: 57, changedOn: '2026-11-01' }, history: records },
      onWarmupProgramSave: async (state) => {
        saves.push(state);
        return true;
      },
      onRangeTestsSave: async (tests) => {
        rangesSaved.push(tests.length);
        return true;
      },
      onStartRangeMonitor: (onPitch) => {
        rangeSink = onPitch;
      },
      onStopRangeMonitor: () => undefined
    });

    const singRange = async () => {
      await advance(0);
      for (let at = 0; at <= 1_100; at += 10) {
        rangeSink?.(frame(at, 55));
      }
      press('range-done');
      for (let at = 5_000; at <= 6_100; at += 10) {
        rangeSink?.(frame(at, 72));
      }
      press('range-done');
      await advance(0);
    };

    it('clears the cap and its date, keeps the records, when the range is found from the start screen', async () => {
      const saves: WarmupProgramState[] = [];
      mount(rangeOptions(saves));
      press('open-warmup-program');
      expect([...root.querySelectorAll('.warmup-plan-step')][3]?.getAttribute('data-skipped')).toBe('true');
      press('warmup-find-range');
      await singRange();

      expect(rangesSaved).toEqual([2]);
      expect(saves).toEqual([{ cap: null, history: records }]);
      press('close-range-test');
      expect(view()).toBe('warmup-program');
      expect([...root.querySelectorAll('.warmup-plan-step')][3]?.getAttribute('data-skipped')).toBe('false');
    });

    it('clears it when the range is found from Settings too', async () => {
      const saves: WarmupProgramState[] = [];
      mount(rangeOptions(saves));
      press('open-settings');
      press('open-range-test');
      await singRange();

      expect(rangesSaved).toEqual([2]);
      expect(saves).toEqual([{ cap: null, history: records }]);
    });

    it('writes nothing about the program when there was no cap', async () => {
      const saves: WarmupProgramState[] = [];
      mount({ ...rangeOptions(saves), warmupProgram: { cap: null, history: records } });
      press('open-settings');
      press('open-range-test');
      await singRange();

      expect(rangesSaved).toEqual([2]);
      expect(saves).toEqual([]);
    });
  });

  describe('the screen kept on and a share that arrives', () => {
    it('stays on from one key to the next: no release between the keys', async () => {
      const onPracticeActivityChange = vi.fn();
      await intoFirstKey({ onPracticeActivityChange });
      expect(phase()).toBe('call');
      const before = onPracticeActivityChange.mock.calls.length;

      await advance(3_850);
      await advance(3_850);
      await advance(850);

      expect(plays).toHaveLength(2);
      const between = onPracticeActivityChange.mock.calls.slice(before).map((call) => call[0]);
      expect(between).not.toContain(false);
    });

    it('makes a share that arrives while the program is up wait', async () => {
      const app = await intoFirstKey();

      app.receiveSharedText('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
      await advance(0);

      expect(view()).toBe('warmup-program');
      expect(phase()).toBe('call');
    });
  });
});
