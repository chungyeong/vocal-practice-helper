import { describe, expect, it, vi } from 'vitest';
import type { DetectedPitch } from '../../src/audio/pitch';
import type { RangeTest } from '../../src/practice/range-test';
import { EMPTY_WARMUP_PROGRAM_STATE, type WarmupProgramState } from '../../src/practice/warmup-program';
import { midiToNote } from '../../src/ui/pitch-chart';
import { createWarmupProgramController, type WarmupProgramController } from '../../src/ui/warmup-program-controller';

// redesign-2026-11.md §6 "R4 구현 기준" + 세부 결정 1–2: the session of the warm-up program (call, response, rest, the
// real end of the call by the audio clock, the microphone, stop here, the raise, pause, quit, records).
const PERMISSION = Object.assign(new Error('denied'), { name: 'NotAllowedError' });
const WIDE: RangeTest = { comfortLow: 48, comfortHigh: 72, strainHigh: null, measuredAt: 1 };
const NOTE_MS = 750;

type Notes = Array<{ midi: number; startSec: number; durationSec: number }>;

function frame(timestampMs: number, midi: number, voiced = true): DetectedPitch {
  return { timestampMs, frequencyHz: 440, note: midiToNote(midi), cents: 0, confidence: 0.9, voiced };
}

interface Rig {
  controller: WarmupProgramController;
  clock: { at: number };
  play: ReturnType<typeof vi.fn<(notes: Notes, onInterrupted: () => void) => Promise<{ startsAtMs: number; endsAtMs: number } | null>>>;
  stopNotes: ReturnType<typeof vi.fn<() => void>>;
  start: ReturnType<typeof vi.fn<(onPitch: (p: DetectedPitch) => void, onFailure: (e: unknown) => void) => Promise<void> | void>>;
  stopMonitor: ReturnType<typeof vi.fn<() => void>>;
  preload: ReturnType<typeof vi.fn<(midis: number[]) => Promise<void>>>;
  save: ReturnType<typeof vi.fn<(state: WarmupProgramState) => Promise<boolean>>>;
  changes: { count: number; running: boolean[] };
  sink(): (p: DetectedPitch) => void;
  failMonitor(error: unknown): void;
  /** Moves the clock, running the timers that fall due, and lets the promises settle. */
  advance(ms: number): Promise<void>;
  settle(): Promise<void>;
  /** Sings a note on the microphone sink from `from` to `to` ms (clock time). */
  sing(midi: number, from: number, to: number): void;
}

function rig(options: { tests?: RangeTest[]; stored?: WarmupProgramState; today?: string } = {}): Rig {
  const clock = { at: 10_000 };
  const timers = new Map<number, { at: number; fn: () => void }>();
  let nextTimer = 1;
  const play = vi.fn<(notes: Notes, onInterrupted: () => void) => Promise<{ startsAtMs: number; endsAtMs: number } | null>>(async (notes) => {
    const startsAtMs = clock.at + 50;
    const last = notes.at(-1);
    return { startsAtMs, endsAtMs: startsAtMs + ((last?.startSec ?? 0) + (last?.durationSec ?? 0)) * 1_000 };
  });
  const stopNotes = vi.fn<() => void>();
  const sinks: Array<{ onPitch: (p: DetectedPitch) => void; onFailure: (e: unknown) => void }> = [];
  const start = vi.fn<(onPitch: (p: DetectedPitch) => void, onFailure: (e: unknown) => void) => Promise<void> | void>((onPitch, onFailure) => {
    sinks.push({ onPitch, onFailure });
  });
  const stopMonitor = vi.fn<() => void>();
  const preload = vi.fn<(midis: number[]) => Promise<void>>(async () => undefined);
  const save = vi.fn<(state: WarmupProgramState) => Promise<boolean>>(async () => true);
  const changes = { count: 0, running: [] as boolean[] };
  const controller = createWarmupProgramController({
    now: () => clock.at,
    setTimer: (fn, ms) => {
      nextTimer += 1;
      timers.set(nextTimer, { at: clock.at + ms, fn });
      return nextTimer;
    },
    clearTimer: (id) => {
      timers.delete(id);
    },
    preloadNotes: preload,
    playNotes: play,
    stopNotes,
    startMonitor: start,
    stopMonitor,
    save,
    isPermissionError: (error) => error === PERMISSION,
    today: () => options.today ?? '2026-11-19',
    onChange: () => {
      changes.count += 1;
      changes.running.push(controller.isRunning());
    }
  });
  controller.open({ tests: options.tests ?? [WIDE], stored: options.stored ?? EMPTY_WARMUP_PROGRAM_STATE });
  const settle = async () => {
    for (let round = 0; round < 30; round += 1) {
      await Promise.resolve();
    }
  };
  return {
    controller, clock, play, stopNotes, start, stopMonitor, preload, save, changes, settle,
    sink: () => {
      const last = sinks.at(-1);
      if (!last) {
        throw new Error('the microphone was not started');
      }
      return last.onPitch;
    },
    failMonitor: (error) => sinks.at(-1)?.onFailure(error),
    async advance(ms) {
      const target = clock.at + ms;
      for (;;) {
        await settle();
        const due = [...timers.entries()].filter(([, timer]) => timer.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) {
          break;
        }
        timers.delete(due[0]);
        clock.at = Math.max(clock.at, due[1].at);
        due[1].fn();
      }
      clock.at = target;
      await settle();
    },
    sing(midi, from, to) {
      const sink = sinks.at(-1)?.onPitch;
      for (let at = from; at <= to; at += 10) {
        sink?.(frame(at, midi));
      }
    }
  };
}

/** Starts the program and goes past the breathing to the first call of the first pattern step. */
async function intoFirstKey(r: Rig): Promise<void> {
  r.controller.start();
  await r.settle();
  r.controller.skip();
  await r.advance(0);
}

const firstMidi = (r: Rig, call = r.play.mock.calls.length - 1): number => r.play.mock.calls[call][0][0].midi;

describe('before the start', () => {
  it('shows the plan and the whole length, with no microphone and no sound', () => {
    const r = rig();
    const state = r.controller.state();
    expect(state.phase).toBe('start');
    expect(state.planSteps.map((step) => step.id)).toEqual(['breathing', 'lip-trill', 'humming', 'siren', 'five-tone', 'cooldown']);
    expect(state.remainingSec).toBeCloseTo(513.75, 6);
    expect(state.measured).toBe(true);
    expect(r.start).not.toHaveBeenCalled();
    expect(r.play).not.toHaveBeenCalled();
    expect(r.controller.isRunning()).toBe(false);
  });

  it('uses the default range C3 to D4 and says so when none was measured', () => {
    const state = rig({ tests: [] }).controller.state();
    expect(state.measured).toBe(false);
    expect(state.comfort).toEqual({ low: 48, high: 62 });
    expect(state.remainingSec).toBeCloseTo(369.75, 6);
  });

  it('plans with the cap, and names a step that does not fit', () => {
    const state = rig({ tests: [], stored: { cap: { midi: 58, changedOn: '2026-11-01' }, history: [] } }).controller.state();
    expect(state.planSteps.find((step) => step.id === 'siren')?.skipped).toBe(true);
  });
});

describe('the breathing', () => {
  it('runs 60 s with the microphone off, then goes to the first pattern step and starts the microphone once', async () => {
    const r = rig();
    r.controller.start();
    await r.settle();
    expect(r.controller.state().phase).toBe('breathing');
    expect(r.controller.isRunning()).toBe(true);
    expect(r.start).not.toHaveBeenCalled();
    await r.advance(59_000);
    expect(r.controller.state().phase).toBe('breathing');
    expect(r.start).not.toHaveBeenCalled();
    expect(r.controller.state().remainingSec).toBeCloseTo(513.75 - 59, 1);
    await r.advance(1_100);
    expect(r.start).toHaveBeenCalledTimes(1);
    expect(r.play).toHaveBeenCalledTimes(1);
    expect(r.controller.state().stepIndex).toBe(1);
  });

  it('counts the cycles of 4 s in and 8 s out', async () => {
    const r = rig();
    r.controller.start();
    await r.settle();
    expect(r.controller.state().breathing).toEqual({ cycle: 1, cycles: 5, inhale: true });
    await r.advance(4_500);
    expect(r.controller.state().breathing).toEqual({ cycle: 1, cycles: 5, inhale: false });
    await r.advance(8_000);
    expect(r.controller.state().breathing).toEqual({ cycle: 2, cycles: 5, inhale: true });
  });

  it('loads the sounds of the whole program ahead, once', async () => {
    const r = rig();
    r.controller.start();
    await r.settle();
    expect(r.preload).toHaveBeenCalledTimes(1);
    expect(r.preload.mock.calls[0][0].length).toBeGreaterThan(10);
  });
});

describe('a key: the call, the response by the real end of the call, the rest', () => {
  it('plays the pattern of the first key as notes 0.75 s apart and listens only after the last one ends', async () => {
    const r = rig();
    await intoFirstKey(r);
    const [notes] = r.play.mock.calls[0];
    expect(notes.map((note) => note.midi)).toEqual([57, 55, 54, 52, 50]);
    expect(notes.map((note) => note.startSec)).toEqual([0, 0.75, 1.5, 2.25, 3]);
    expect(r.controller.state().phase).toBe('call');
    expect(r.controller.state().judging).toBe(false);
    const callEnds = 10_000 + 50 + 3_750;
    await r.advance(callEnds - r.clock.at - 1);
    expect(r.controller.state().phase).toBe('call');
    await r.advance(2);
    expect(r.controller.state().phase).toBe('response');
    expect(r.controller.state().judging).toBe(true);
  });

  it('judges a frame only inside the response window, against the note of its moment', async () => {
    const r = rig();
    await intoFirstKey(r);
    const callEnds = 10_000 + 50 + 3_750;
    await r.advance(callEnds - r.clock.at + 1);
    const sink = r.controller;
    expect(sink.pitch(frame(callEnds - 1, 57))).toBeNull();
    expect(sink.pitch(frame(callEnds, 57))?.target).toEqual({ midi: 57, kind: 'warmup' });
    expect(sink.pitch(frame(callEnds + NOTE_MS - 1, 57))?.target?.midi).toBe(57);
    expect(sink.pitch(frame(callEnds + NOTE_MS, 55))?.target?.midi).toBe(55);
    expect(sink.pitch(frame(callEnds + 4 * NOTE_MS + 100, 50))?.target?.midi).toBe(50);
    expect(sink.pitch(frame(callEnds + 5 * NOTE_MS, 50))).toBeNull();
  });

  it('follows a slow load of the sound: the response window opens when the audio ended, not when the call was asked', async () => {
    const r = rig();
    r.play.mockImplementationOnce(async (notes) => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      const startsAtMs = r.clock.at + 2_000;
      return { startsAtMs, endsAtMs: startsAtMs + notes.length * NOTE_MS };
    });
    r.controller.start();
    await r.settle();
    r.controller.skip();
    await r.advance(0);
    await new Promise((resolve) => setTimeout(resolve, 5));
    const startsAt = 10_000 + 2_000;
    const endsAt = startsAt + 5 * NOTE_MS;
    // The time the call would have ended had it begun when it was asked for.
    await r.advance(10_000 + 5 * NOTE_MS + 100 - r.clock.at);
    expect(r.controller.state().phase).toBe('call');
    expect(r.controller.pitch(frame(r.clock.at, 57))).toBeNull();
    await r.advance(endsAt - r.clock.at + 1);
    expect(r.controller.state().phase).toBe('response');
    expect(r.controller.pitch(frame(endsAt + 10, 57))?.target?.midi).toBe(57);
  });

  it('turns judging off with a new epoch whenever the response starts and ends, so the verdict is cleared', async () => {
    const r = rig();
    await intoFirstKey(r);
    const epochs = [r.controller.state().epoch];
    await r.advance(3_800 + 50);
    epochs.push(r.controller.state().epoch);
    expect(r.controller.state().judging).toBe(true);
    await r.advance(3_750);
    epochs.push(r.controller.state().epoch);
    expect(r.controller.state().judging).toBe(false);
    expect(r.controller.state().phase).toBe('rest');
    expect(new Set(epochs).size).toBe(3);
  });

  it('rests one beat and then plays the next key, a semitone up', async () => {
    const r = rig();
    await intoFirstKey(r);
    await r.advance(3_800 + 3_750 + 700);
    expect(r.controller.state().phase).toBe('rest');
    expect(r.play).toHaveBeenCalledTimes(1);
    await r.advance(100);
    expect(r.play).toHaveBeenCalledTimes(2);
    expect(firstMidi(r, 1)).toBe(58);
    expect(r.controller.state().keyIndex).toBe(1);
    expect(r.controller.state().keyCount).toBe(11);
  });

  it('goes up 6 keys, comes down 5, and then goes on to the next step', async () => {
    const r = rig();
    await intoFirstKey(r);
    for (let key = 0; key < 11; key += 1) {
      await r.advance(8_250 + 100);
    }
    const firsts = r.play.mock.calls.slice(0, 12).map((call) => call[0][0].midi);
    expect(firsts.slice(0, 11)).toEqual([57, 58, 59, 60, 61, 62, 61, 60, 59, 58, 57]);
    expect(r.controller.state().stepIndex).toBe(2);
  });

  it('tells which note of the pattern is heard and then sung, and how far along it is', async () => {
    const r = rig();
    await intoFirstKey(r);
    expect(r.controller.state().noteClock).toBeNull();
    await r.advance(50);
    expect(r.controller.state().noteClock).toEqual({ index: 0, progress: 0 });
    await r.advance(1_500);
    expect(r.controller.state().noteClock).toEqual({ index: 2, progress: 0.4 });
    await r.advance(2_250);
    expect(r.controller.state().phase).toBe('response');
    expect(r.controller.state().noteClock).toEqual({ index: 0, progress: 0 });
    await r.advance(3_750);
    expect(r.controller.state().noteClock).toBeNull();
  });

  it('shows the way of the next key and its tonic, and at a step end the first key of the next step', async () => {
    const r = rig();
    await intoFirstKey(r);
    expect(r.controller.state()).toMatchObject({ keyNext: 'up', nextTonic: 51, keyDirection: 'up' });
  });
});

describe('the microphone', () => {
  it('is off in the breathing and on while the pattern steps run, and stops at once when the program is left', async () => {
    const r = rig();
    r.controller.start();
    await r.settle();
    expect(r.start).not.toHaveBeenCalled();
    r.controller.skip();
    await r.advance(0);
    expect(r.start).toHaveBeenCalledTimes(1);
    r.controller.requestQuit();
    expect(r.stopMonitor).toHaveBeenCalledTimes(1);
    expect(r.stopNotes).toHaveBeenCalled();
  });

  it('says it was denied, and again with the retry, and lets the student skip meanwhile', async () => {
    const r = rig();
    r.start.mockRejectedValueOnce(PERMISSION);
    await intoFirstKey(r);
    expect(r.controller.state().phase).toBe('mic-denied');
    expect(r.play).not.toHaveBeenCalled();
    r.controller.retry();
    await r.advance(0);
    expect(r.controller.state().phase).toBe('call');
    expect(r.start).toHaveBeenCalledTimes(2);
  });

  it('says it failed for another reason, and when the microphone fails during a key', async () => {
    const r = rig();
    r.start.mockRejectedValueOnce(new Error('no device'));
    await intoFirstKey(r);
    expect(r.controller.state().phase).toBe('mic-failed');
    r.controller.skip();
    await r.advance(0);
    expect(r.controller.state().stepIndex).toBe(2);
    await r.advance(100);
    r.failMonitor(new Error('unplugged'));
    expect(r.controller.state().phase).toBe('mic-failed');
    expect(r.stopNotes).toHaveBeenCalled();
  });

  it('says the sound could not be loaded, and tries again', async () => {
    const r = rig();
    r.preload.mockRejectedValueOnce(new Error('offline'));
    await intoFirstKey(r);
    expect(r.controller.state().phase).toBe('audio-failed');
    r.preload.mockResolvedValue(undefined);
    r.controller.retry();
    await r.advance(0);
    expect(r.controller.state().phase).toBe('call');
  });
});

describe('skip and stop here', () => {
  it('skip goes to the next step and leaves the cap alone', async () => {
    const r = rig({ stored: { cap: { midi: 70, changedOn: '2026-11-01' }, history: [] } });
    await intoFirstKey(r);
    r.controller.skip();
    await r.advance(0);
    expect(r.controller.state().stepIndex).toBe(2);
    expect(r.save).not.toHaveBeenCalled();
  });

  it('stop here saves the top of the key as the cap and goes to the next step, on a key that goes up', async () => {
    const r = rig();
    await intoFirstKey(r);
    r.controller.stopHere();
    await r.advance(0);
    expect(r.save).toHaveBeenCalledTimes(1);
    expect(r.save.mock.calls[0][0].cap).toEqual({ midi: 57 + 0, changedOn: '2026-11-19' });
    expect(r.controller.state().stepIndex).toBe(2);
    expect(r.controller.state().cap).toEqual({ midi: 57, changedOn: '2026-11-19' });
  });

  it('has no stop here on a key that comes down, in the breathing or in the cooldown', async () => {
    const r = rig();
    await intoFirstKey(r);
    expect(r.controller.state().canStopHere).toBe(true);
    for (let key = 0; key < 6; key += 1) {
      await r.advance(8_250 + 100);
    }
    expect(r.controller.state().keyDirection).toBe('down');
    expect(r.controller.state().canStopHere).toBe(false);
    const before = r.save.mock.calls.length;
    r.controller.stopHere();
    await r.advance(0);
    expect(r.save).toHaveBeenCalledTimes(before);
    expect(r.controller.state().stepIndex).toBe(1);
    const breathing = rig();
    breathing.controller.start();
    await breathing.settle();
    expect(breathing.controller.state().canStopHere).toBe(false);
    breathing.controller.stopHere();
    expect(breathing.controller.state().phase).toBe('breathing');
  });

  it('keeps a lower cap when stop is pressed at a higher key, and lowers a higher one', async () => {
    const lower = rig({ stored: { cap: { midi: 56, changedOn: '2026-11-01' }, history: [] } });
    await intoFirstKey(lower);
    lower.controller.stopHere();
    await lower.advance(0);
    expect(lower.controller.state().cap).toEqual({ midi: 56, changedOn: '2026-11-01' });
    const higher = rig({ stored: { cap: { midi: 70, changedOn: '2026-11-01' }, history: [] } });
    await intoFirstKey(higher);
    higher.controller.stopHere();
    await higher.advance(0);
    expect(higher.controller.state().cap).toEqual({ midi: 57, changedOn: '2026-11-19' });
  });

  it('skipping everything reaches the end screen, saves a finished record and stops the microphone and the sound', async () => {
    const r = rig();
    r.controller.start();
    await r.settle();
    for (let step = 0; step < 6; step += 1) {
      r.controller.skip();
      await r.advance(0);
    }
    const state = r.controller.state();
    expect(state.phase).toBe('finished');
    expect(state.finished).toEqual({ highestMidi: null, capChange: null });
    expect(r.save).toHaveBeenCalledTimes(1);
    expect(r.save.mock.calls[0][0].history).toEqual([{ date: '2026-11-19', highestMidi: null, finished: true }]);
    expect(r.stopMonitor).toHaveBeenCalled();
    expect(r.controller.isRunning()).toBe(false);
  });
});

describe('the highest note sung and the raise of the cap', () => {
  async function throughResponse(r: Rig, midi: number, holdMs: number): Promise<void> {
    await r.advance(3_800 - 0);
    const from = r.clock.at;
    r.sing(midi, from, from + holdMs);
    await r.advance(3_750);
  }

  it('is the highest note held for 0.5 s in a response, whatever its accuracy', async () => {
    const r = rig();
    await intoFirstKey(r);
    await throughResponse(r, 62, 600);
    await r.advance(900);
    await throughResponse(r, 70, 300);
    r.controller.skip();
    for (let step = 0; step < 4; step += 1) {
      await r.advance(0);
      r.controller.skip();
    }
    await r.advance(0);
    expect(r.controller.state().finished?.highestMidi).toBe(62);
    expect(r.save.mock.calls.at(-1)?.[0].history[0]).toMatchObject({ highestMidi: 62, finished: true });
  });

  it('is the highest of the notes held in one response, not the first or the lowest', async () => {
    const r = rig();
    await intoFirstKey(r);
    await r.advance(3_800);
    const from = r.clock.at;
    r.sing(55, from, from + 600);
    r.sing(62, from + 800, from + 1_400);
    r.sing(58, from + 1_600, from + 2_200);
    await r.advance(3_750);
    for (let step = 0; step < 5; step += 1) {
      r.controller.skip();
      await r.advance(0);
    }
    expect(r.controller.state().finished?.highestMidi).toBe(62);
  });

  it('does not count a frame heard while the call plays or during the rest', async () => {
    const r = rig();
    await intoFirstKey(r);
    r.sing(72, r.clock.at, r.clock.at + 1_000);
    await r.advance(3_800 + 3_750);
    r.sing(72, r.clock.at, r.clock.at + 500);
    r.controller.skip();
    for (let step = 0; step < 4; step += 1) {
      await r.advance(0);
      r.controller.skip();
    }
    await r.advance(0);
    expect(r.controller.state().finished?.highestMidi).toBeNull();
  });

  it('raises the cap when the key at the cap was sung through for 0.5 s, saves it at that moment and keeps it when the student quits later', async () => {
    const r = rig({ stored: { cap: { midi: 57, changedOn: '2026-11-18' }, history: [] } });
    await intoFirstKey(r);
    await r.advance(3_800);
    r.sing(55, r.clock.at, r.clock.at + 700);
    expect(r.save).not.toHaveBeenCalled();
    await r.advance(3_750);
    expect(r.save).toHaveBeenCalledTimes(1);
    expect(r.save.mock.calls[0][0].cap).toEqual({ midi: 58, changedOn: '2026-11-19' });
    r.controller.requestQuit();
    r.controller.confirmQuit();
    await r.advance(0);
    expect(r.save.mock.calls.at(-1)?.[0].cap).toEqual({ midi: 58, changedOn: '2026-11-19' });
  });

  it('does not raise it when the cap was changed today, when nothing was sung, or when the key was skipped', async () => {
    const today = rig({ stored: { cap: { midi: 57, changedOn: '2026-11-19' }, history: [] } });
    await intoFirstKey(today);
    await throughResponse(today, 55, 700);
    expect(today.save).not.toHaveBeenCalled();
    const silent = rig({ stored: { cap: { midi: 57, changedOn: '2026-11-18' }, history: [] } });
    await intoFirstKey(silent);
    await silent.advance(3_800 + 3_750 + 10);
    expect(silent.save).not.toHaveBeenCalled();
    const short = rig({ stored: { cap: { midi: 57, changedOn: '2026-11-18' }, history: [] } });
    await intoFirstKey(short);
    await throughResponse(short, 55, 300);
    expect(short.save).not.toHaveBeenCalled();
  });

  it('does not raise a cap that the key sung did not reach', async () => {
    const r = rig({ stored: { cap: { midi: 60, changedOn: '2026-11-18' }, history: [] } });
    await intoFirstKey(r);
    await throughResponse(r, 55, 700);
    expect(r.save).not.toHaveBeenCalled();
  });

  it('does not raise it above the comfortable top minus a semitone', async () => {
    const r = rig({ tests: [{ ...WIDE, comfortHigh: 58 }], stored: { cap: { midi: 57, changedOn: '2026-11-18' }, history: [] } });
    await intoFirstKey(r);
    await throughResponse(r, 55, 700);
    expect(r.save).not.toHaveBeenCalled();
  });

  it('shows the change of the cap on the end screen', async () => {
    const r = rig({ stored: { cap: { midi: 57, changedOn: '2026-11-18' }, history: [] } });
    await intoFirstKey(r);
    await r.advance(3_800);
    r.sing(55, r.clock.at, r.clock.at + 700);
    await r.advance(3_750);
    for (let step = 0; step < 5; step += 1) {
      r.controller.skip();
      await r.advance(0);
    }
    expect(r.controller.state().finished?.capChange).toEqual({ from: 57, to: 58 });
  });
});

describe('pause, the background and the quit question', () => {
  it('pauses on the background: the sound and the microphone stop at once and nothing runs on', async () => {
    const r = rig();
    await intoFirstKey(r);
    await r.advance(1_000);
    r.controller.backgrounded();
    expect(r.controller.state().phase).toBe('paused');
    expect(r.stopNotes).toHaveBeenCalled();
    expect(r.stopMonitor).toHaveBeenCalledTimes(1);
    const calls = r.play.mock.calls.length;
    await r.advance(30_000);
    expect(r.play).toHaveBeenCalledTimes(calls);
    expect(r.controller.state().phase).toBe('paused');
    expect(r.controller.isRunning()).toBe(false);
  });

  it('plays the key again from its call after "이어서 하기", in the middle of a response too', async () => {
    const r = rig();
    await intoFirstKey(r);
    await r.advance(3_800 + 1_000);
    expect(r.controller.state().phase).toBe('response');
    r.controller.backgrounded();
    r.controller.resume();
    await r.advance(0);
    expect(r.play).toHaveBeenCalledTimes(2);
    expect(r.play.mock.calls[1][0]).toEqual(r.play.mock.calls[0][0]);
    expect(r.start).toHaveBeenCalledTimes(2);
    expect(r.controller.state().phase).toBe('call');
  });

  it('pauses the breathing and goes on from the start of its cycle', async () => {
    const r = rig();
    r.controller.start();
    await r.settle();
    await r.advance(30_000);
    r.controller.pause();
    r.controller.resume();
    await r.settle();
    expect(r.controller.state().phase).toBe('breathing');
    // 30 s in is 6 s into the third cycle (breathing out); after the pause it starts that cycle again (breathing in).
    expect(r.controller.state().breathing).toEqual({ cycle: 3, cycles: 5, inhale: true });
    expect(r.controller.state().remainingSec).toBeCloseTo(513.75 - 24, 1);
    expect(r.start).not.toHaveBeenCalled();
  });

  it('does nothing in the background before the start, on the end screen or while the question is open', async () => {
    const r = rig();
    r.controller.backgrounded();
    expect(r.controller.state().phase).toBe('start');
    await intoFirstKey(r);
    r.controller.requestQuit();
    r.controller.backgrounded();
    expect(r.controller.state().phase).toBe('confirm-quit');
  });

  it('reports a system interruption of the sound as a pause', async () => {
    const r = rig();
    await intoFirstKey(r);
    r.play.mock.calls[0][1]();
    expect(r.controller.state().phase).toBe('paused');
  });

  it('asks before leaving a running program: sound and microphone are stopped meanwhile, "no" plays the key again', async () => {
    const r = rig();
    await intoFirstKey(r);
    await r.advance(500);
    expect(r.controller.requestQuit()).toBe('asked');
    expect(r.controller.state().phase).toBe('confirm-quit');
    expect(r.stopMonitor).toHaveBeenCalledTimes(1);
    r.controller.cancelQuit();
    await r.advance(0);
    expect(r.controller.state().phase).toBe('call');
    expect(r.play).toHaveBeenCalledTimes(2);
  });

  it('leaves at once from the start screen and the end screen, which have nothing to stop', async () => {
    const r = rig();
    expect(r.controller.requestQuit()).toBe('leave');
    expect(r.controller.state().phase).toBe('start');
    r.controller.start();
    await r.settle();
    for (let step = 0; step < 6; step += 1) {
      r.controller.skip();
      await r.advance(0);
    }
    expect(r.controller.requestQuit()).toBe('leave');
  });

  it('saves an unfinished record on yes only when a response was started, and none otherwise', async () => {
    const none = rig();
    await intoFirstKey(none);
    none.controller.requestQuit();
    none.controller.confirmQuit();
    await none.advance(0);
    expect(none.save).not.toHaveBeenCalled();
    const some = rig();
    await intoFirstKey(some);
    await some.advance(3_800);
    some.sing(60, some.clock.at, some.clock.at + 700);
    await some.advance(800);
    some.controller.requestQuit();
    some.controller.confirmQuit();
    await some.advance(0);
    expect(some.save).toHaveBeenCalledTimes(1);
    expect(some.save.mock.calls[0][0].history).toEqual([{ date: '2026-11-19', highestMidi: 60, finished: false }]);
    expect(some.controller.isOpen).toBe(false);
  });
});

describe('saving and closing', () => {
  it('says a record could not be saved and takes back the change that was not stored', async () => {
    const r = rig();
    r.save.mockResolvedValueOnce(false);
    await intoFirstKey(r);
    r.controller.stopHere();
    await r.advance(0);
    expect(r.controller.state().message).toBe('save-failed');
    expect(r.controller.state().cap).toBeNull();
  });

  it('keeps the writes in order', async () => {
    const r = rig();
    const finish: Array<(ok: boolean) => void> = [];
    r.save.mockImplementation(() => new Promise<boolean>((resolve) => finish.push(resolve)));
    await intoFirstKey(r);
    r.controller.stopHere();
    await r.advance(0);
    for (let step = 0; step < 5; step += 1) {
      r.controller.skip();
      await r.advance(0);
    }
    expect(r.controller.state().phase).toBe('finished');
    expect(r.save).toHaveBeenCalledTimes(1);
    finish[0](true);
    await r.settle();
    expect(r.save).toHaveBeenCalledTimes(2);
    expect(r.save.mock.calls[1][0]).toMatchObject({ cap: { midi: 57 }, history: [{ finished: true }] });
  });

  it('ignores a late answer after it was closed: no timer, no sound, no state change', async () => {
    const r = rig();
    let release: (value: { startsAtMs: number; endsAtMs: number }) => void = () => undefined;
    r.play.mockImplementationOnce(() => new Promise((resolve) => {
      release = resolve;
    }));
    await intoFirstKey(r);
    r.controller.close();
    release({ startsAtMs: r.clock.at, endsAtMs: r.clock.at + 3_750 });
    await r.advance(10_000);
    expect(r.controller.state().phase).toBe('start');
    expect(r.controller.isOpen).toBe(false);
    expect(r.stopMonitor).toHaveBeenCalled();
  });

  it('closes without a record and stops everything', async () => {
    const r = rig();
    await intoFirstKey(r);
    r.controller.close();
    expect(r.save).not.toHaveBeenCalled();
    expect(r.stopNotes).toHaveBeenCalled();
    expect(r.stopMonitor).toHaveBeenCalled();
  });

  it('names a step that was left out, once, when the program goes past it', async () => {
    const r = rig({ tests: [], stored: { cap: { midi: 58, changedOn: '2026-11-01' }, history: [] } });
    r.controller.start();
    await r.settle();
    r.controller.skip();
    await r.advance(0);
    r.controller.skip();
    await r.advance(0);
    r.controller.skip();
    await r.advance(0);
    expect(r.controller.state().stepIndex).toBe(4);
    expect(r.controller.state().message).toBe('skipped-step');
  });
});

describe('review 1: the microphone that is still starting, a failure in a response, the steps passed, the screen kept on, late frames', () => {
  it('shows the gate when the first microphone start is still pending, the key was skipped meanwhile, and it is then denied', async () => {
    const r = rig();
    let rejectFirst: (error: unknown) => void = () => undefined;
    r.start.mockImplementationOnce(() => new Promise<void>((_, reject) => {
      rejectFirst = reject;
    }));
    await intoFirstKey(r);
    expect(r.controller.state().phase).toBe('loading');
    r.controller.skip();
    await r.advance(0);
    expect(r.controller.state().stepIndex).toBe(2);
    expect(r.play).not.toHaveBeenCalled();
    rejectFirst(PERMISSION);
    await r.advance(30_000);
    expect(r.controller.state().phase).toBe('mic-denied');
    expect(r.play).not.toHaveBeenCalled();
    r.controller.retry();
    await r.advance(0);
    expect(r.start).toHaveBeenCalledTimes(2);
    expect(r.controller.state().phase).toBe('call');
  });

  it('keeps the note held before a microphone failure through the retry, in the end screen and in the record', async () => {
    const r = rig();
    await intoFirstKey(r);
    await r.advance(3_800);
    r.sing(70, r.clock.at, r.clock.at + 700);
    await r.advance(800);
    r.failMonitor(new Error('Microphone track ended.'));
    await r.settle();
    expect(r.controller.state().phase).toBe('mic-failed');
    r.controller.retry();
    await r.advance(0);
    for (let step = 0; step < 5; step += 1) {
      r.controller.skip();
      await r.advance(0);
    }
    expect(r.controller.state().finished?.highestMidi).toBe(70);
    expect(r.save.mock.calls.at(-1)?.[0].history[0].highestMidi).toBe(70);
  });

  it('stays paused when "no" answers a question that was asked while paused', async () => {
    const r = rig();
    await intoFirstKey(r);
    r.controller.pause();
    r.controller.requestQuit();
    r.controller.cancelQuit();
    await r.advance(0);
    expect(r.controller.state().phase).toBe('paused');
    expect(r.play).toHaveBeenCalledTimes(1);
    r.controller.resume();
    await r.advance(0);
    expect(r.controller.state().phase).toBe('call');
    expect(r.play).toHaveBeenCalledTimes(2);
  });

  it('stays paused when "no" answers a question that was asked while paused in the breathing', async () => {
    const r = rig();
    r.controller.start();
    await r.settle();
    r.controller.pause();
    r.controller.requestQuit();
    r.controller.cancelQuit();
    expect(r.controller.state().phase).toBe('paused');
  });

  it('keeps a step that was sung shown as done, not as left out, after stop here lowered the cap past it', async () => {
    const r = rig();
    await intoFirstKey(r);
    r.controller.skip();
    await r.advance(0);
    r.controller.skip();
    await r.advance(0);
    expect(r.controller.state().stepIndex).toBe(3);
    await r.advance(3_800 + 3_750 + 750 + 10);
    expect(r.controller.state().keyIndex).toBe(1);
    r.controller.skip();
    await r.advance(0);
    expect(r.controller.state().stepIndex).toBe(4);
    r.controller.stopHere();
    await r.advance(0);
    const steps = r.controller.state().planSteps;
    expect(steps[3]).toEqual({ id: 'siren', skipped: false });
    expect(steps.map((step) => step.skipped)).toEqual([false, false, false, false, false, false]);
  });

  it('still shows a step that the cap leaves out as left out once it was passed', async () => {
    const r = rig({ tests: [], stored: { cap: { midi: 58, changedOn: '2026-11-01' }, history: [] } });
    r.controller.start();
    await r.settle();
    for (let step = 0; step < 3; step += 1) {
      r.controller.skip();
      await r.advance(0);
    }
    expect(r.controller.state().stepIndex).toBe(4);
    const skipped = r.controller.state().planSteps.map((step) => step.skipped);
    expect(skipped[3]).toBe(true);
    expect(skipped[2]).toBe(false);
  });

  it('counts as running, for the screen that is kept on, between one key and the next', async () => {
    const r = rig();
    await intoFirstKey(r);
    const from = r.changes.running.length;
    await r.advance(3_800 + 3_750 + 750 + 100);
    expect(r.controller.state().keyIndex).toBe(1);
    expect(r.changes.running.length).toBeGreaterThan(from + 3);
    expect(r.changes.running.slice(from).every(Boolean)).toBe(true);
  });

  it('counts a loading call as running and a paused or gated program as not', async () => {
    let release: () => void = () => undefined;
    const r = rig();
    r.preload.mockImplementation(() => new Promise<void>((resolve) => {
      release = resolve;
    }));
    await intoFirstKey(r);
    expect(r.controller.state().phase).toBe('loading');
    expect(r.controller.isRunning()).toBe(true);
    r.controller.pause();
    expect(r.controller.isRunning()).toBe(false);
    release();
  });

  it('counts a frame stamped inside the response that reached the controller after the response ended', async () => {
    const r = rig({ stored: { cap: { midi: 57, changedOn: '2026-11-18' }, history: [] } });
    await intoFirstKey(r);
    await r.advance(3_800);
    const from = r.clock.at;
    await r.advance(3_750);
    expect(r.controller.state().phase).toBe('rest');
    expect(r.save).not.toHaveBeenCalled();
    r.sing(55, from + 3_000, from + 3_700);
    await r.advance(100);
    await r.advance(300);
    expect(r.save).toHaveBeenCalledTimes(1);
    expect(r.save.mock.calls[0][0].cap).toEqual({ midi: 58, changedOn: '2026-11-19' });
    await r.advance(3_000);
    expect(r.controller.state().stepIndex).toBe(2);
  });

  it('leaves out a frame that is stamped after the response, and one that arrives after the late allowance', async () => {
    const r = rig({ stored: { cap: { midi: 57, changedOn: '2026-11-18' }, history: [] } });
    await intoFirstKey(r);
    await r.advance(3_800);
    const from = r.clock.at;
    await r.advance(3_750);
    r.sing(55, from + 3_750, from + 4_400);
    await r.advance(400);
    r.sing(55, from + 3_000, from + 3_700);
    await r.advance(3_000);
    expect(r.save).not.toHaveBeenCalled();
  });

  it('keeps no verdict for a late frame: the response is over', async () => {
    const r = rig();
    await intoFirstKey(r);
    await r.advance(3_800);
    const from = r.clock.at;
    await r.advance(3_750);
    expect(r.controller.pitch(frame(from + 3_700, 55))).toBeNull();
  });
});

describe('review 1: what a skip, a stop and a second visit must not do or carry', () => {
  it('does not raise the cap when the key at the cap was sung but skipped or stopped before its response ended', async () => {
    for (const leave of ['skip', 'stopHere'] as const) {
      const r = rig({ stored: { cap: { midi: 57, changedOn: '2026-11-18' }, history: [] } });
      await intoFirstKey(r);
      await r.advance(3_800);
      r.sing(57, r.clock.at, r.clock.at + 700);
      await r.advance(800);
      expect(r.controller.state().phase).toBe('response');
      r.controller[leave]();
      await r.advance(0);
      expect(r.save, leave).not.toHaveBeenCalled();
      expect(r.controller.state().cap, leave).toEqual({ midi: 57, changedOn: '2026-11-18' });
    }
  });

  it('has no stop here in the cooldown, and pressing it there does nothing', async () => {
    const r = rig();
    r.controller.start();
    await r.settle();
    for (let step = 0; step < 5; step += 1) {
      r.controller.skip();
      await r.advance(0);
    }
    expect(r.controller.state()).toMatchObject({ stepIndex: 5, phase: 'call', canStopHere: false });
    r.controller.stopHere();
    await r.advance(0);
    expect(r.controller.state().stepIndex).toBe(5);
    expect(r.save).not.toHaveBeenCalled();
  });

  it('pauses on the background while the call still loads, and plays nothing when the sounds arrive later', async () => {
    let release: () => void = () => undefined;
    const r = rig();
    r.preload.mockImplementation(() => new Promise<void>((resolve) => {
      release = resolve;
    }));
    await intoFirstKey(r);
    expect(r.controller.state().phase).toBe('loading');
    r.controller.backgrounded();
    expect(r.controller.state().phase).toBe('paused');
    release();
    await r.advance(0);
    expect(r.play).not.toHaveBeenCalled();
    expect(r.controller.state().phase).toBe('paused');
  });

  it('saves no record for a second visit that was left during its first call, after a first visit that had a response', async () => {
    const r = rig();
    await intoFirstKey(r);
    await r.advance(3_800 + 500);
    r.controller.requestQuit();
    r.controller.confirmQuit();
    await r.advance(0);
    expect(r.save).toHaveBeenCalledTimes(1);
    r.controller.open({ tests: [WIDE], stored: r.save.mock.calls[0][0] });
    await intoFirstKey(r);
    expect(r.controller.state().phase).toBe('call');
    r.controller.requestQuit();
    r.controller.confirmQuit();
    await r.advance(0);
    expect(r.save).toHaveBeenCalledTimes(1);
  });

  it('does not carry the highest note of a first visit into the second', async () => {
    const r = rig();
    await intoFirstKey(r);
    await r.advance(3_800);
    r.sing(62, r.clock.at, r.clock.at + 700);
    await r.advance(800);
    r.controller.requestQuit();
    r.controller.confirmQuit();
    await r.advance(0);
    r.controller.open({ tests: [WIDE], stored: r.save.mock.calls[0][0] });
    r.controller.start();
    await r.settle();
    for (let step = 0; step < 6; step += 1) {
      r.controller.skip();
      await r.advance(0);
    }
    expect(r.controller.state().phase).toBe('finished');
    expect(r.controller.state().finished?.highestMidi).toBeNull();
  });

  it('raises the cap once a day even when two keys at the cap are sung through in one visit', async () => {
    const r = rig({ stored: { cap: { midi: 57, changedOn: '2026-11-18' }, history: [] } });
    await intoFirstKey(r);
    await r.advance(3_800);
    r.sing(57, r.clock.at, r.clock.at + 700);
    await r.advance(3_750);
    expect(r.controller.state().cap?.midi).toBe(58);
    await r.advance(800);
    expect(r.controller.state().stepIndex).toBe(2);
    await r.advance(8_250);
    expect(r.controller.state().keyIndex).toBe(1);
    expect(r.controller.state().keyNotes).toContain(58);
    await r.advance(3_800);
    r.sing(58, r.clock.at, r.clock.at + 700);
    await r.advance(3_750);
    expect(r.controller.state().cap).toEqual({ midi: 58, changedOn: '2026-11-19' });
  });

  it('shows on the end screen a cap that stop here lowered', async () => {
    const r = rig({ stored: { cap: { midi: 70, changedOn: '2026-11-01' }, history: [] } });
    await intoFirstKey(r);
    r.controller.stopHere();
    await r.advance(0);
    for (let step = 0; step < 6 && r.controller.state().phase !== 'finished'; step += 1) {
      r.controller.skip();
      await r.advance(0);
    }
    expect(r.controller.state().finished?.capChange).toEqual({ from: 70, to: 57 });
  });

  it('names the first key of the next step at the last key of a step, from the last key of a step with several keys', async () => {
    const r = rig();
    await intoFirstKey(r);
    for (let key = 0; key < 10; key += 1) {
      await r.advance(8_250 + 100);
    }
    expect(r.controller.state()).toMatchObject({ stepIndex: 1, keyIndex: 10, keyNext: 'step-end' });
    expect(r.controller.state().nextTonic).toBe(50);
  });
});
