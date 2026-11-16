import { describe, expect, it, vi, type Mock } from 'vitest';
import type { DetectedPitch } from '../../src/audio/pitch';
import type { RangeTest } from '../../src/practice/range-test';
import { createRangeTestController, type RangeTestController } from '../../src/ui/range-test-controller';

// redesign-2026-11.md §6 R3-4 "음역 찾기": two stages, the notes they record, the save, the background, back.
const PERMISSION = Object.assign(new Error('denied'), { name: 'NotAllowedError' });
const NOTES: Record<number, string> = { 55: 'G3', 57: 'A3', 60: 'C4', 62: 'D4', 64: 'E4', 67: 'G4', 69: 'A4', 71: 'B4' };

function pitch(timestampMs: number, midi: number, cents = 0, voiced = true): DetectedPitch {
  return { timestampMs, frequencyHz: 440, note: NOTES[midi] ?? 'A4', cents, confidence: 0.9, voiced };
}

interface Rig {
  controller: RangeTestController;
  clock: { at: number };
  startCalls: Array<{ onPitch: (p: DetectedPitch) => void; onFailure: (e: unknown) => void; resolve: () => void; reject: (e: unknown) => void }>;
  stop: Mock<() => Promise<void>>;
  save: Mock<(test: RangeTest) => Promise<boolean>>;
  saves: Array<(stored: boolean) => void>;
  changes: { count: number };
  /** Sings a note from `from` to `to` ms on the current monitor sink. */
  sing(midi: number, from: number, to: number, cents?: number): void;
  settleStart(): Promise<void>;
  call(index?: number): Rig['startCalls'][number];
}

function rig(): Rig {
  const startCalls: Rig['startCalls'] = [];
  const saves: Array<(stored: boolean) => void> = [];
  const stop = vi.fn<() => Promise<void>>(async () => undefined);
  const save = vi.fn<(test: RangeTest) => Promise<boolean>>(() => new Promise<boolean>((resolve) => saves.push(resolve)));
  const clock = { at: 1_700_000_000_000 };
  const changes = { count: 0 };
  const controller = createRangeTestController({
    now: () => clock.at,
    startMonitor: (onPitch, onFailure) => new Promise<void>((resolve, reject) => startCalls.push({ onPitch, onFailure, resolve, reject })),
    stopMonitor: stop,
    save,
    isPermissionError: (error) => error === PERMISSION,
    onChange: () => {
      changes.count += 1;
    }
  });
  const result: Rig = {
    controller,
    clock,
    startCalls,
    stop,
    save,
    saves,
    changes,
    call: (index = startCalls.length - 1) => startCalls[index],
    sing(midi, from, to, cents = 0) {
      const sink = startCalls.at(-1)?.onPitch;
      for (let at = from; at <= to; at += 10) {
        sink?.(pitch(at, midi, cents));
      }
    },
    async settleStart() {
      startCalls.at(-1)?.resolve();
      await Promise.resolve();
      await Promise.resolve();
    }
  };
  return result;
}

async function listening(previous: RangeTest | null = null): Promise<Rig> {
  const r = rig();
  r.controller.open(previous);
  await r.settleStart();
  return r;
}

const flush = async () => {
  for (let index = 0; index < 4; index += 1) {
    await Promise.resolve();
  }
};

describe('opening', () => {
  it('asks for the microphone once, shows it as requested and listens when it started', async () => {
    const r = rig();
    r.controller.open(null);
    expect(r.startCalls).toHaveLength(1);
    expect(r.controller.state()).toMatchObject({ open: true, stage: 1, phase: 'requesting', message: 'none', saved: null, low: null });
    await r.settleStart();
    expect(r.controller.state().phase).toBe('listening');
  });

  it('centres the ladder on the edge of the last range for the stage, else on A3 and A4', async () => {
    const plain = await listening();
    expect(plain.controller.state().center).toBe(57);
    plain.sing(60, 0, 1_100);
    plain.controller.next();
    expect(plain.controller.state().center).toBe(69);
    const known = await listening({ comfortLow: 52, comfortHigh: 72, strainHigh: null, measuredAt: 1 });
    expect(known.controller.state().center).toBe(52);
    known.sing(60, 0, 1_100);
    known.controller.next();
    expect(known.controller.state().center).toBe(72);
  });

  it('follows the last note heard, and keeps it while there is no voice', async () => {
    const r = await listening();
    r.sing(60, 0, 100);
    expect(r.controller.state().center).toBe(60);
    expect(r.controller.state().current).toEqual({ midi: 60, heldMs: 100 });
    r.call().onPitch({ ...pitch(150, 60), voiced: false });
    r.call().onPitch({ ...pitch(500, 62), voiced: false });
    expect(r.controller.state().center).toBe(60);
    expect(r.controller.state().current).toBeNull();
  });

  it('does not record a note that is not held within 35 cents, or not voiced', async () => {
    const r = await listening();
    r.sing(60, 0, 1_500, 40);
    for (let at = 2_000; at <= 3_500; at += 10) {
      r.call().onPitch(pitch(at, 62, 0, false));
    }
    expect(r.controller.state().summary.sung).toEqual([]);
    expect(r.controller.state().current).toBeNull();
  });
});

describe('the two stages', () => {
  it('goes from the low stage to the high stage with the button, forgetting the notes of the low stage on screen', async () => {
    const r = await listening();
    r.sing(55, 0, 1_200);
    expect(r.controller.state().summary.comfortable).toEqual([55]);
    r.controller.next();
    const state = r.controller.state();
    expect(state).toMatchObject({ stage: 2, phase: 'listening', message: 'none' });
    expect(state.summary.comfortable).toEqual([]);
    expect(state.low?.lowestComfortable).toBe(55);
    expect(r.save).not.toHaveBeenCalled();
  });

  it('saves the range of both stages with the strain note and the time, and ends with the result and the microphone off', async () => {
    const r = await listening();
    r.sing(57, 0, 1_100);
    r.sing(55, 1_500, 2_700);
    r.controller.next();
    r.sing(64, 5_000, 5_300);
    r.sing(67, 6_000, 7_100);
    r.sing(69, 8_000, 8_700);
    r.clock.at = 42;
    r.controller.next();

    expect(r.save).toHaveBeenCalledTimes(1);
    expect(r.save).toHaveBeenCalledWith({ comfortLow: 55, comfortHigh: 67, strainHigh: 69, measuredAt: 42 });
    expect(r.controller.state().phase).toBe('saving');
    r.saves[0](true);
    await flush();
    expect(r.controller.state()).toMatchObject({ phase: 'result', saved: { comfortLow: 55, comfortHigh: 67, strainHigh: 69, measuredAt: 42 } });
    expect(r.stop).toHaveBeenCalledTimes(1);
  });

  it('has no strain note when no sung note is above the comfortable one', async () => {
    const r = await listening();
    r.sing(55, 0, 1_100);
    r.controller.next();
    r.sing(67, 0, 1_100);
    r.sing(64, 2_000, 2_600);
    r.controller.next();
    expect(r.save).toHaveBeenCalledWith(expect.objectContaining({ strainHigh: null }));
  });

  it.each([
    [490, 'no-notes'],
    [900, 'no-notes'],
    [990, 'no-notes']
  ])('does not leave stage 1 on a note held %i ms and says no note is recorded yet', async (heldMs, message) => {
    const r = await listening();
    r.sing(55, 0, heldMs);
    r.controller.next();
    expect(r.controller.state()).toMatchObject({ stage: 1, phase: 'listening', message });
  });

  it('leaves stage 1 on a note held exactly 1.0 s', async () => {
    const r = await listening();
    r.sing(55, 0, 1_000);
    r.controller.next();
    expect(r.controller.state().stage).toBe(2);
  });

  it('says no note is recorded when the button is pressed with nothing sung at all, in either stage, and saves nothing', async () => {
    const r = await listening();
    r.controller.next();
    expect(r.controller.state()).toMatchObject({ stage: 1, message: 'no-notes' });
    r.sing(55, 0, 1_100);
    r.controller.next();
    r.sing(67, 0, 900);
    r.controller.next();
    expect(r.controller.state()).toMatchObject({ stage: 2, message: 'no-notes' });
    expect(r.save).not.toHaveBeenCalled();
  });

  it('clears the "no note yet" line when a note is sung again, but not before', async () => {
    const r = await listening();
    r.controller.next();
    expect(r.controller.state().message).toBe('no-notes');
    r.call().onPitch({ ...pitch(10, 60), voiced: false });
    expect(r.controller.state().message).toBe('no-notes');
    r.sing(60, 20, 120);
    expect(r.controller.state().message).toBe('none');
  });

  it('does not save and starts stage 2 again when the high side is below the low side, keeping the low stage', async () => {
    const r = await listening();
    r.sing(60, 0, 1_100);
    r.controller.next();
    r.sing(57, 0, 1_100);
    r.controller.next();

    expect(r.save).not.toHaveBeenCalled();
    const state = r.controller.state();
    expect(state).toMatchObject({ stage: 2, phase: 'listening', message: 'inverted' });
    expect(state.summary.sung).toEqual([]);
    expect(state.center).toBe(69);
    expect(state.low?.lowestComfortable).toBe(60);
    r.sing(64, 2_000, 3_100);
    expect(r.controller.state().message).toBe('none');
    r.controller.next();
    expect(r.save).toHaveBeenCalledWith(expect.objectContaining({ comfortLow: 60, comfortHigh: 64 }));
  });

  it('saves an equal high and low note', async () => {
    const r = await listening();
    r.sing(60, 0, 1_100);
    r.controller.next();
    r.sing(60, 0, 1_100);
    r.controller.next();
    expect(r.save).toHaveBeenCalledWith(expect.objectContaining({ comfortLow: 60, comfortHigh: 60 }));
  });

  it('presses the button again while saving without a second save', async () => {
    const r = await listening();
    r.sing(55, 0, 1_100);
    r.controller.next();
    r.sing(67, 0, 1_100);
    r.controller.next();
    r.controller.next();
    r.controller.next();
    expect(r.save).toHaveBeenCalledTimes(1);
    r.saves[0](true);
    await flush();
    r.controller.next();
    expect(r.save).toHaveBeenCalledTimes(1);
  });

  it('stays on stage 2 with its notes when the save fails, says so, and saves again on the next press', async () => {
    const r = await listening();
    r.sing(55, 0, 1_100);
    r.controller.next();
    r.sing(67, 0, 1_100);
    r.controller.next();
    r.saves[0](false);
    await flush();
    const state = r.controller.state();
    expect(state).toMatchObject({ stage: 2, phase: 'listening', message: 'save-failed', saved: null });
    expect(state.summary.highestComfortable).toBe(67);
    expect(r.stop).not.toHaveBeenCalled();
    r.controller.next();
    expect(r.save).toHaveBeenCalledTimes(2);
    expect(r.save.mock.calls[1][0]).toMatchObject({ comfortLow: 55, comfortHigh: 67 });
    r.saves[1](true);
    await flush();
    expect(r.controller.state().phase).toBe('result');
  });

  it('treats a save that rejects like a failed one', async () => {
    const r = rig();
    r.save.mockImplementationOnce(() => Promise.reject(new Error('disk')));
    r.controller.open(null);
    await r.settleStart();
    r.sing(55, 0, 1_100);
    r.controller.next();
    r.sing(67, 0, 1_100);
    r.controller.next();
    await flush();
    expect(r.controller.state()).toMatchObject({ phase: 'listening', message: 'save-failed' });
  });

  it('ignores the button while the microphone is requested or the test is paused', async () => {
    const r = rig();
    r.controller.open(null);
    r.sing(55, 0, 1_100);
    r.controller.next();
    expect(r.controller.state().stage).toBe(1);
    await r.settleStart();
    r.sing(55, 2_000, 3_100);
    r.controller.backgrounded();
    r.controller.next();
    expect(r.controller.state()).toMatchObject({ stage: 1, phase: 'paused', message: 'none' });
  });
});

describe('the microphone', () => {
  it('shows a refused microphone as denied and any other failure as failed, and starts again on retry', async () => {
    const refused = rig();
    refused.controller.open(null);
    refused.call().reject(PERMISSION);
    await flush();
    expect(refused.controller.state().phase).toBe('denied');
    refused.controller.retryMicrophone();
    expect(refused.startCalls).toHaveLength(2);
    expect(refused.controller.state().phase).toBe('requesting');
    await refused.settleStart();
    expect(refused.controller.state().phase).toBe('listening');

    const broken = rig();
    broken.controller.open(null);
    broken.call().reject(new Error('no device'));
    await flush();
    expect(broken.controller.state().phase).toBe('failed');
    broken.controller.retryMicrophone();
    expect(broken.startCalls).toHaveLength(2);
  });

  it('shows a start that throws at once as a failure', () => {
    const r = rig();
    const throwing = createRangeTestController({
      now: () => 0,
      startMonitor: () => {
        throw PERMISSION;
      },
      stopMonitor: r.stop,
      save: r.save,
      isPermissionError: (error) => error === PERMISSION,
      onChange: () => undefined
    });
    throwing.open(null);
    expect(throwing.state().phase).toBe('denied');
  });

  it('stops the microphone and shows the failure when it fails while listening, keeping what was recorded', async () => {
    const r = await listening();
    r.sing(55, 0, 1_100);
    r.call().onFailure(new Error('lost'));
    expect(r.controller.state().phase).toBe('failed');
    expect(r.controller.state().summary.comfortable).toEqual([55]);
    expect(r.stop).toHaveBeenCalledTimes(1);
    r.call().onPitch(pitch(5_000, 60));
    expect(r.controller.state().summary.sung).toEqual([55]);
  });

  it('retry from a failure keeps the notes of the stage and the stage', async () => {
    const r = await listening();
    r.sing(55, 0, 1_100);
    r.controller.next();
    r.sing(67, 0, 600);
    r.call().onFailure(PERMISSION);
    r.controller.retryMicrophone();
    await r.settleStart();
    expect(r.controller.state()).toMatchObject({ stage: 2, phase: 'listening' });
    expect(r.controller.state().summary.sung).toEqual([67]);
  });

  it('does not ask retry outside a failure', async () => {
    const r = await listening();
    r.controller.retryMicrophone();
    expect(r.startCalls).toHaveLength(1);
  });

  it('ignores the frames and the failure of an earlier start after a newer one', async () => {
    const r = rig();
    r.controller.open(null);
    const first = r.call();
    first.reject(new Error('x'));
    await flush();
    r.controller.retryMicrophone();
    const second = r.call();
    first.onFailure(new Error('late'));
    first.onPitch(pitch(0, 60));
    expect(r.controller.state().phase).toBe('requesting');
    second.resolve();
    await flush();
    expect(r.controller.state().phase).toBe('listening');
    expect(r.controller.state().summary.sung).toEqual([]);
  });
});

describe('the background and the back button', () => {
  it('stops the microphone in the background, keeps the notes of the stage, and offers to go on', async () => {
    const r = await listening();
    r.sing(55, 0, 1_100);
    r.controller.next();
    r.sing(67, 0, 700);
    r.controller.backgrounded();

    expect(r.stop).toHaveBeenCalledTimes(1);
    const paused = r.controller.state();
    expect(paused).toMatchObject({ stage: 2, phase: 'paused', current: null });
    expect(paused.summary.sung).toEqual([67]);
    expect(paused.low?.lowestComfortable).toBe(55);

    r.controller.resume();
    expect(r.startCalls).toHaveLength(2);
    expect(r.controller.state().phase).toBe('requesting');
    await r.settleStart();
    expect(r.controller.state()).toMatchObject({ stage: 2, phase: 'listening' });
    expect(r.controller.state().summary.sung).toEqual([67]);
  });

  it('does not join the hold from before the background with one after it, even when the frames are close in time', async () => {
    const r = await listening();
    r.sing(55, 0, 700);
    r.controller.backgrounded();
    r.controller.resume();
    await r.settleStart();
    r.sing(55, 800, 1_000);
    expect(r.controller.state().current).toEqual({ midi: 55, heldMs: 200 });
    expect(r.controller.state().summary.comfortable).toEqual([]);
    expect(r.controller.state().summary.sung).toEqual([55]);
  });

  it('keeps a stage that was never left, the message and the centre through the background', async () => {
    const r = await listening();
    r.controller.next();
    r.sing(60, 0, 50);
    r.controller.backgrounded();
    expect(r.controller.state()).toMatchObject({ center: 60, stage: 1 });
  });

  it('drops the start that was still pending when the background came, and the frames of it', async () => {
    const r = rig();
    r.controller.open(null);
    const pending = r.call();
    r.controller.backgrounded();
    expect(r.controller.state().phase).toBe('paused');
    pending.resolve();
    pending.onPitch(pitch(0, 60));
    await flush();
    expect(r.controller.state()).toMatchObject({ phase: 'paused' });
    expect(r.controller.state().summary.sung).toEqual([]);
  });

  it('does not change a failed microphone, the result or a closed test in the background, and resume needs a pause', async () => {
    const denied = rig();
    denied.controller.open(null);
    denied.call().reject(PERMISSION);
    await flush();
    denied.controller.backgrounded();
    expect(denied.controller.state().phase).toBe('denied');
    denied.controller.resume();
    expect(denied.startCalls).toHaveLength(1);

    const closed = rig();
    closed.controller.backgrounded();
    expect(closed.controller.state().open).toBe(false);
    expect(closed.stop).not.toHaveBeenCalled();

    const live = await listening();
    live.controller.resume();
    expect(live.startCalls).toHaveLength(1);
  });

  it('lets a save that is under way settle in the background: stored shows the result, not stored shows the pause with the message', async () => {
    const ok = await listening();
    ok.sing(55, 0, 1_100);
    ok.controller.next();
    ok.sing(67, 0, 1_100);
    ok.controller.next();
    ok.controller.backgrounded();
    expect(ok.stop).toHaveBeenCalledTimes(1);
    expect(ok.controller.state().phase).toBe('saving');
    ok.saves[0](true);
    await flush();
    expect(ok.controller.state().phase).toBe('result');
    expect(ok.stop).toHaveBeenCalledTimes(1);

    const failed = await listening();
    failed.sing(55, 0, 1_100);
    failed.controller.next();
    failed.sing(67, 0, 1_100);
    failed.controller.next();
    failed.controller.backgrounded();
    failed.saves[0](false);
    await flush();
    expect(failed.controller.state()).toMatchObject({ phase: 'paused', message: 'save-failed' });
    failed.controller.resume();
    await failed.settleStart();
    failed.controller.next();
    expect(failed.save).toHaveBeenCalledTimes(2);
  });

  it.each(['requesting', 'listening-1', 'listening-2', 'paused', 'denied', 'saving', 'result'])('closes in the phase %s without saving anything and with the microphone off', async (where) => {
    const r = rig();
    r.controller.open(null);
    if (where === 'denied') {
      r.call().reject(PERMISSION);
      await flush();
    } else if (where !== 'requesting') {
      await r.settleStart();
    }
    if (where === 'listening-2' || where === 'saving' || where === 'result') {
      r.sing(55, 0, 1_100);
      r.controller.next();
      r.sing(67, 0, 1_100);
    }
    if (where === 'paused') {
      r.sing(55, 0, 1_100);
      r.controller.backgrounded();
    }
    if (where === 'saving' || where === 'result') {
      r.controller.next();
    }
    if (where === 'result') {
      r.saves[0](true);
      await flush();
    }
    const savesBefore = r.save.mock.calls.length;
    r.controller.close();
    expect(r.controller.isOpen).toBe(false);
    expect(r.controller.state().open).toBe(false);
    expect(r.save.mock.calls.length).toBe(savesBefore);
    const started = r.startCalls.length > 0 && !['denied', 'paused', 'result'].includes(where);
    if (started) {
      expect(r.stop).toHaveBeenCalled();
    }
    // A late start, frame or save changes nothing.
    r.startCalls.at(-1)?.resolve();
    r.startCalls.at(-1)?.onPitch(pitch(9_999, 60));
    r.saves.at(-1)?.(true);
    await flush();
    expect(r.controller.state()).toMatchObject({ open: false });
    expect(r.controller.state().saved === null || where === 'result').toBe(true);
  });

  it('opens again from the start, with nothing of the earlier test left', async () => {
    const r = await listening();
    r.sing(55, 0, 1_100);
    r.controller.next();
    r.sing(67, 0, 1_100);
    r.controller.close();
    r.controller.open(null);
    await r.settleStart();
    expect(r.startCalls).toHaveLength(2);
    expect(r.controller.state()).toMatchObject({ open: true, stage: 1, phase: 'listening', low: null, message: 'none', saved: null });
    expect(r.controller.state().summary.sung).toEqual([]);
  });

  it('reports every change of the state', async () => {
    const r = await listening();
    const before = r.changes.count;
    r.sing(55, 0, 10);
    expect(r.changes.count).toBeGreaterThan(before);
  });
});

describe('a late answer of an earlier run does not touch the one that is on screen', () => {
  async function toStageTwoSave(): Promise<Rig> {
    const r = await listening();
    r.sing(55, 0, 1_100);
    r.controller.next();
    r.sing(67, 5_000, 6_100);
    r.controller.next();
    expect(r.controller.state().phase).toBe('saving');
    return r;
  }

  it('drops the frames of a monitor that was stopped by the background once the microphone was started again', async () => {
    const r = await listening();
    const old = r.call();
    r.controller.backgrounded();
    r.controller.resume();
    await r.settleStart();
    old.onPitch(pitch(0, 60));
    old.onPitch(pitch(1_100, 60));
    expect(r.controller.state().summary.sung).toEqual([]);
    expect(r.controller.state().current).toBeNull();
    r.sing(55, 2_000, 3_100);
    expect(r.controller.state().summary.comfortable).toEqual([55]);
  });

  it('drops the frames that arrive while the range is being saved, after a refused microphone and after a result', async () => {
    const saving = await toStageTwoSave();
    const sink = saving.call().onPitch;
    sink(pitch(8_000, 71));
    sink(pitch(9_100, 71));
    expect(saving.controller.state().summary.sung).toEqual([67]);
    expect(saving.controller.state().center).toBe(67);

    const refused = await listening();
    const refusedSink = refused.call().onPitch;
    refused.call().onFailure(PERMISSION);
    expect(refused.controller.state().phase).toBe('denied');
    refusedSink(pitch(0, 60));
    refusedSink(pitch(1_100, 60));
    expect(refused.controller.state().summary.sung).toEqual([]);
  });

  it('shows no note being held while the range is saved', async () => {
    const r = await toStageTwoSave();
    expect(r.controller.state().current).toBeNull();
  });

  it('does not let the save of a closed test finish the next one', async () => {
    const r = await toStageTwoSave();
    r.controller.close();
    r.controller.open(null);
    expect(r.controller.state().phase).toBe('requesting');
    r.saves[0](true);
    await flush();
    expect(r.controller.state()).toMatchObject({ phase: 'requesting', saved: null, stage: 1 });
  });

  it('does not let the answer of the microphone of a closed test start the listening of the next one', async () => {
    const r = rig();
    r.controller.open(null);
    r.controller.close();
    r.controller.open(null);
    r.call(0).resolve();
    await flush();
    expect(r.controller.state().phase).toBe('requesting');
    r.call(1).resolve();
    await flush();
    expect(r.controller.state().phase).toBe('listening');
  });

  it('forgets the saved range of the test before when it opens again', async () => {
    const r = await toStageTwoSave();
    r.saves[0](true);
    await flush();
    expect(r.controller.state().saved).not.toBeNull();
    r.controller.close();
    r.controller.open(null);
    expect(r.controller.state().saved).toBeNull();
  });
});

describe('the button, the microphone failing and a microphone that is not started (fix cycle 1)', () => {
  it('ignores the button after a refused or failed microphone, while saving and in the result', async () => {
    const refused = await listening();
    refused.sing(55, 0, 1_100);
    refused.call().onFailure(PERMISSION);
    refused.controller.next();
    expect(refused.controller.state()).toMatchObject({ stage: 1, phase: 'denied', message: 'none', low: null });

    const failed = await listening();
    failed.sing(55, 0, 1_100);
    failed.call().onFailure(new Error('track ended'));
    failed.controller.next();
    expect(failed.controller.state()).toMatchObject({ stage: 1, phase: 'failed', message: 'none', low: null });

    const saving = await listening();
    saving.sing(55, 0, 1_100);
    saving.controller.next();
    saving.sing(67, 5_000, 6_100);
    saving.controller.next();
    saving.controller.next();
    expect(saving.save).toHaveBeenCalledTimes(1);
    saving.saves[0](true);
    await flush();
    saving.controller.next();
    expect(saving.save).toHaveBeenCalledTimes(1);
    expect(saving.controller.state().phase).toBe('result');
  });

  it('starts a new count after a failure of the microphone: the notes held before it are kept but the hold does not join the one after the retry', async () => {
    const r = await listening();
    r.sing(55, 0, 600);
    r.call().onFailure(new Error('track ended'));
    r.controller.retryMicrophone();
    await r.settleStart();
    r.sing(55, 700, 1_300);
    expect(r.controller.state().summary).toMatchObject({ sung: [55], comfortable: [] });
    expect(r.controller.state().current).toEqual({ midi: 55, heldMs: 600 });
  });

  describe('a failure of the microphone while the range is saved', () => {
    async function saving(): Promise<Rig> {
      const r = await listening();
      r.sing(55, 0, 1_100);
      r.controller.next();
      r.sing(67, 5_000, 6_100);
      r.controller.next();
      expect(r.controller.state().phase).toBe('saving');
      return r;
    }

    it('shows the result once the save is stored, stops the microphone, and does not save a second time', async () => {
      const r = await saving();
      const stops = r.stop.mock.calls.length;
      r.call().onFailure(new Error('Microphone track ended.'));
      expect(r.controller.state().phase).toBe('saving');
      expect(r.stop.mock.calls.length).toBe(stops + 1);
      r.saves[0](true);
      await flush();
      expect(r.controller.state()).toMatchObject({ phase: 'result', saved: { comfortLow: 55, comfortHigh: 67 } });
      r.controller.retryMicrophone();
      r.controller.next();
      expect(r.save).toHaveBeenCalledTimes(1);
      expect(r.startCalls).toHaveLength(1);
    });

    it('shows the result when the failure is a refused microphone as well', async () => {
      const r = await saving();
      r.call().onFailure(PERMISSION);
      r.saves[0](true);
      await flush();
      expect(r.controller.state().phase).toBe('result');
    });

    it('tells the microphone failed, with the save failure, when the save is not stored: retry goes back to stage 2 with its notes and the next press saves again', async () => {
      const r = await saving();
      r.call().onFailure(new Error('Microphone track ended.'));
      r.saves[0](false);
      await flush();
      expect(r.controller.state()).toMatchObject({ phase: 'failed', message: 'save-failed', stage: 2 });
      r.controller.retryMicrophone();
      await r.settleStart();
      expect(r.controller.state()).toMatchObject({ phase: 'listening', stage: 2 });
      expect(r.controller.state().summary.comfortable).toEqual([67]);
      r.controller.next();
      expect(r.save).toHaveBeenCalledTimes(2);
    });

    it('tells the microphone was refused when the save is not stored after a refusal', async () => {
      const r = await saving();
      r.call().onFailure(PERMISSION);
      r.saves[0](false);
      await flush();
      expect(r.controller.state()).toMatchObject({ phase: 'denied', message: 'save-failed' });
    });
  });

  describe('opened while the app is in the background', () => {
    it('does not start the microphone and waits paused for "이어서 하기"', async () => {
      const r = rig();
      r.controller.open(null, true);
      expect(r.startCalls).toHaveLength(0);
      expect(r.controller.state()).toMatchObject({ open: true, stage: 1, phase: 'paused' });
      r.controller.next();
      expect(r.controller.state().stage).toBe(1);
      r.controller.resume();
      expect(r.startCalls).toHaveLength(1);
      await r.settleStart();
      expect(r.controller.state().phase).toBe('listening');
    });

    it('starts at once when not in the background', () => {
      const r = rig();
      r.controller.open(null, false);
      expect(r.startCalls).toHaveLength(1);
    });
  });
});
