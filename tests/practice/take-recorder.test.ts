import type { PracticeProgressEvent } from '../../src/app-runtime';
import { createTakeRecorder, type TakeEndReason, type TakeRecorderPorts } from '../../src/practice/take-recorder';

const NOT_SAVED = 'NOT_SAVED';

interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
}

function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise<T>((resolveFn, rejectFn) => {
    resolve = resolveFn;
    reject = rejectFn;
  });
  return { promise, resolve, reject };
}

const play = (pass: number): PracticeProgressEvent => ({ type: 'play', pass });
const started = (pass: number): PracticeProgressEvent => ({ type: 'playback-started', pass });
const rest = (nextPass: number): PracticeProgressEvent => ({ type: 'rest', nextPass, durationMs: 0 });
const complete: PracticeProgressEvent = { type: 'complete' };
const paused: PracticeProgressEvent = { type: 'paused' };

/**
 * A take recorder on fake ports. `log` lists every port call in order, so a test can tell what happened before what;
 * begin and end settle only when the test says so unless they are given an answer up front.
 */
function createHarness(config: { begin?: boolean | Error | 'manual'; end?: Error | 'manual' } = {}) {
  const log: string[] = [];
  const beginCalls: Array<Deferred<boolean>> = [];
  const endCalls: Array<Deferred<void>> = [];
  const ports: TakeRecorderPorts<'audio' | 'camera'> = {
    begin: vi.fn((mode: 'audio' | 'camera') => {
      log.push(`begin:${mode}`);
      if (config.begin === 'manual') {
        const call = deferred<boolean>();
        beginCalls.push(call);
        return call.promise;
      }
      return config.begin instanceof Error ? Promise.reject(config.begin) : Promise.resolve(config.begin ?? true);
    }),
    end: vi.fn((intent: 'save' | 'discard') => {
      log.push(`end:${intent}`);
      if (config.end === 'manual') {
        const call = deferred<void>();
        endCalls.push(call);
        return call.promise;
      }
      return config.end instanceof Error ? Promise.reject(config.end) : Promise.resolve();
    }),
    passStarted: vi.fn(() => {
      log.push('pass-started');
    }),
    notSavedMessage: () => NOT_SAVED,
    view: {
      setRecordingState: vi.fn((state: string) => {
        log.push(`state:${state}`);
      }),
      setRecordingBusy: vi.fn((busy: boolean) => {
        log.push(`busy:${busy}`);
      }),
      setPracticeMessage: vi.fn((message: string) => {
        log.push(`message:${message}`);
      }),
      showRecordingStartFailure: vi.fn((error: unknown) => {
        log.push(`start-failure:${error instanceof Error ? error.message : String(error)}`);
      })
    }
  };
  const recorder = createTakeRecorder(ports);
  const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  return { recorder, ports, log, beginCalls, endCalls, flush };
}

describe('take recorder (R3-1)', () => {
  describe('arming', () => {
    it('arms on the first press, starting nothing, and reports the armed button', async () => {
      const { recorder, ports } = createHarness();

      await expect(recorder.press('audio')).resolves.toBe('armed');

      expect(recorder.state).toBe('armed');
      expect(ports.begin).not.toHaveBeenCalled();
    });

    it('a second press cancels the arming and saves nothing, with no notice', async () => {
      const { recorder, ports, log } = createHarness();
      await recorder.press('audio');

      await expect(recorder.press('audio')).resolves.toBe('idle');
      await recorder.handleSessionEvent(play(1));

      expect(recorder.state).toBe('idle');
      expect(ports.begin).not.toHaveBeenCalled();
      expect(ports.end).not.toHaveBeenCalled();
      expect(log).not.toContain(`message:${NOT_SAVED}`);
    });

    it('arms while the practice is stopped, and the first pass of the next run is the take', async () => {
      const { recorder, ports } = createHarness();
      await recorder.press('camera');

      await recorder.handleSessionEvent(play(1));

      expect(ports.begin).toHaveBeenCalledExactlyOnceWith('camera');
    });

    it('arms in the middle of a pass and waits for the next pass instead of recording the one playing', async () => {
      const { recorder, ports } = createHarness();
      await recorder.handleSessionEvent(play(1));
      await recorder.handleSessionEvent(started(1));

      await recorder.press('audio');
      expect(ports.begin).not.toHaveBeenCalled();
      await recorder.handleSessionEvent(rest(2));
      expect(ports.begin).not.toHaveBeenCalled();
      await recorder.handleSessionEvent(play(2));

      expect(ports.begin).toHaveBeenCalledOnce();
    });

    it('arms during a rest and records the pass after the rest', async () => {
      const { recorder, ports } = createHarness();
      await recorder.handleSessionEvent(play(1));
      await recorder.handleSessionEvent(started(1));
      await recorder.handleSessionEvent(rest(2));

      await recorder.press('audio');
      expect(ports.begin).not.toHaveBeenCalled();
      await recorder.handleSessionEvent(play(2));

      expect(ports.begin).toHaveBeenCalledOnce();
    });

    it('keeps the arming through a pause, a background, an interruption and the end of the last pass', async () => {
      const { recorder, ports } = createHarness();
      await recorder.press('audio');

      for (const event of [paused, { type: 'playback-backgrounded' }, { type: 'playback-interrupted' }, complete] as PracticeProgressEvent[]) {
        await recorder.handleSessionEvent(event);
        expect(recorder.state).toBe('armed');
      }
      await recorder.handleSessionEvent(play(1));

      expect(ports.begin).toHaveBeenCalledOnce();
    });

    it('a resume that reports playback started without a new pass never begins a take', async () => {
      const { recorder, ports } = createHarness();
      await recorder.handleSessionEvent(play(1));
      await recorder.handleSessionEvent(paused);
      await recorder.press('audio');

      await recorder.handleSessionEvent(started(1));

      expect(ports.begin).not.toHaveBeenCalled();
      expect(recorder.state).toBe('armed');
    });

    it('a playback failure while armed releases the arming without a notice, and a later pass records nothing', async () => {
      const { recorder, ports, log } = createHarness();
      await recorder.press('audio');

      await recorder.handleSessionEvent({ type: 'playback-failed', reason: 'unknown' });
      await recorder.handleSessionEvent(play(1));

      expect(recorder.state).toBe('idle');
      expect(log).toEqual(['state:idle']);
      expect(ports.begin).not.toHaveBeenCalled();
    });

    it('ignores the other progress events', async () => {
      const { recorder, ports } = createHarness();
      await recorder.press('audio');

      for (const event of [
        { type: 'preparing-shift', pass: 1, semitoneShift: 2 },
        { type: 'rest-progress', nextPass: 2, remainingMs: 10, totalMs: 20 },
        { type: 'rest-resumed', nextPass: 2 }
      ] as PracticeProgressEvent[]) {
        await recorder.handleSessionEvent(event);
      }

      expect(recorder.state).toBe('armed');
      expect(ports.begin).not.toHaveBeenCalled();
    });
  });

  describe('a take that reaches the end of its pass', () => {
    it('begins when the pass is decided, before it is heard, and shows the take recording once the recording started', async () => {
      const harness = createHarness({ begin: 'manual' });
      await harness.recorder.press('audio');

      const playing = harness.recorder.handleSessionEvent(play(1));

      expect(harness.log).toEqual(['busy:true', 'begin:audio']);
      expect(harness.recorder.state).toBe('starting');
      harness.beginCalls[0]?.resolve(true);
      await playing;
      expect(harness.recorder.state).toBe('recording');
      expect(harness.log).toEqual(['busy:true', 'begin:audio', 'busy:false', 'state:take-recording']);
    });

    it('saves at the rest, shows idle, and gives no notice', async () => {
      const harness = createHarness();
      await harness.recorder.press('audio');
      await harness.recorder.handleSessionEvent(play(1));
      await harness.recorder.handleSessionEvent(started(1));
      harness.log.length = 0;

      await harness.recorder.handleSessionEvent(rest(2));

      expect(harness.log).toEqual(['busy:true', 'end:save', 'busy:false', 'state:idle']);
      expect(harness.recorder.state).toBe('idle');
    });

    it('saves at the end of the last pass', async () => {
      const harness = createHarness();
      await harness.recorder.press('audio');
      await harness.recorder.handleSessionEvent(play(1));
      await harness.recorder.handleSessionEvent(started(1));

      await harness.recorder.handleSessionEvent(complete);

      expect(harness.ports.end).toHaveBeenCalledExactlyOnceWith('save');
      expect(harness.recorder.state).toBe('idle');
    });

    it('tells the take when its pass started playing, once, and not for another pass', async () => {
      const harness = createHarness();
      await harness.recorder.press('audio');
      await harness.recorder.handleSessionEvent(play(2));

      await harness.recorder.handleSessionEvent(started(3));
      expect(harness.ports.passStarted).not.toHaveBeenCalled();
      await harness.recorder.handleSessionEvent(started(2));
      await harness.recorder.handleSessionEvent(started(2));

      expect(harness.ports.passStarted).toHaveBeenCalledOnce();
    });

    it('tells the take its pass started even while the recording is still starting', async () => {
      const harness = createHarness({ begin: 'manual' });
      await harness.recorder.press('audio');
      const playing = harness.recorder.handleSessionEvent(play(1));

      await harness.recorder.handleSessionEvent(started(1));
      expect(harness.ports.passStarted).toHaveBeenCalledOnce();
      harness.beginCalls[0]?.resolve(true);
      await playing;

      expect(harness.recorder.state).toBe('recording');
      expect(harness.ports.end).not.toHaveBeenCalled();
    });

    it('saves a one-second pass whose recording took 300 ms to start', async () => {
      vi.useFakeTimers();
      try {
        const harness = createHarness({ begin: 'manual' });
        await harness.recorder.press('audio');
        const playing = harness.recorder.handleSessionEvent(play(1));
        await vi.advanceTimersByTimeAsync(300);
        harness.beginCalls[0]?.resolve(true);
        await playing;
        await harness.recorder.handleSessionEvent(started(1));
        await vi.advanceTimersByTimeAsync(700);

        await harness.recorder.handleSessionEvent(rest(2));

        expect(harness.ports.end).toHaveBeenCalledExactlyOnceWith('save');
      } finally {
        vi.useRealTimers();
      }
    });

    it('ends the take at the pass boundary at rest 0 and records nothing of the next pass, which is not armed', async () => {
      const harness = createHarness();
      await harness.recorder.press('audio');
      await harness.recorder.handleSessionEvent(play(1));
      await harness.recorder.handleSessionEvent(started(1));

      // The scheduler emits the rest and the next pass in one synchronous chain at rest 0.
      const resting = harness.recorder.handleSessionEvent(rest(2));
      expect(harness.ports.end).toHaveBeenCalledExactlyOnceWith('save');
      const nextPass = harness.recorder.handleSessionEvent(play(2));
      await Promise.all([resting, nextPass]);
      await harness.recorder.handleSessionEvent(started(2));
      await harness.recorder.handleSessionEvent(rest(3));
      await harness.recorder.handleSessionEvent(play(3));

      expect(harness.ports.begin).toHaveBeenCalledOnce();
      expect(harness.ports.end).toHaveBeenCalledOnce();
      expect(harness.recorder.state).toBe('idle');
    });

    it('needs a new press for the next take, and the next take records again', async () => {
      const harness = createHarness();
      await harness.recorder.press('audio');
      await harness.recorder.handleSessionEvent(play(1));
      await harness.recorder.handleSessionEvent(started(1));
      await harness.recorder.handleSessionEvent(rest(2));
      await harness.recorder.handleSessionEvent(play(2));
      expect(harness.ports.begin).toHaveBeenCalledOnce();

      await harness.recorder.press('audio');
      await harness.recorder.handleSessionEvent(started(2));
      await harness.recorder.handleSessionEvent(rest(3));
      await harness.recorder.handleSessionEvent(play(3));

      expect(harness.ports.begin).toHaveBeenCalledTimes(2);
    });

    it('a save that fails still releases the take and hands the failure to the caller, with no notice', async () => {
      const harness = createHarness({ end: new Error('write failed') });
      await harness.recorder.press('audio');
      await harness.recorder.handleSessionEvent(play(1));
      await harness.recorder.handleSessionEvent(started(1));

      await expect(harness.recorder.handleSessionEvent(rest(2))).rejects.toThrow('write failed');

      expect(harness.recorder.state).toBe('idle');
      expect(harness.log).not.toContain(`message:${NOT_SAVED}`);
      expect(harness.log.at(-1)).toBe('state:idle');
    });
  });

  describe('a take that does not reach the end of its pass is not saved', () => {
    it.each([
      ['a pause', paused, 'paused'],
      ['going to the background', { type: 'playback-backgrounded' }, 'backgrounded'],
      ['an interruption', { type: 'playback-interrupted' }, 'interrupted'],
      ['a playback failure', { type: 'playback-failed', reason: 'unknown' }, 'playback-failed']
    ] as Array<[string, PracticeProgressEvent, TakeEndReason]>)('discards the recording on %s, shows idle, then the notice, and releases the arming', async (_name, event) => {
      const harness = createHarness();
      await harness.recorder.press('audio');
      await harness.recorder.handleSessionEvent(play(1));
      await harness.recorder.handleSessionEvent(started(1));
      harness.log.length = 0;

      await harness.recorder.handleSessionEvent(event);

      expect(harness.log).toEqual(['busy:true', 'end:discard', 'busy:false', 'state:idle', `message:${NOT_SAVED}`]);
      expect(harness.ports.end).not.toHaveBeenCalledWith('save');
      await harness.recorder.handleSessionEvent(play(2));
      expect(harness.ports.begin).toHaveBeenCalledOnce();
      expect(harness.recorder.state).toBe('idle');
    });

    it('discards on a press of the record button, with the notice, and reports idle', async () => {
      const harness = createHarness();
      await harness.recorder.press('audio');
      await harness.recorder.handleSessionEvent(play(1));
      await harness.recorder.handleSessionEvent(started(1));
      harness.log.length = 0;

      await expect(harness.recorder.press('audio')).resolves.toBe('idle');

      expect(harness.log).toEqual(['busy:true', 'end:discard', 'busy:false', 'state:idle', `message:${NOT_SAVED}`]);
    });

    it('discards a take whose pass ended before it was heard', async () => {
      const harness = createHarness();
      await harness.recorder.press('audio');
      await harness.recorder.handleSessionEvent(play(1));

      await harness.recorder.handleSessionEvent(rest(2));

      expect(harness.ports.end).toHaveBeenCalledExactlyOnceWith('discard');
      expect(harness.log).toContain(`message:${NOT_SAVED}`);
    });

    it('waits for the recording to start before it discards a take that was paused while starting, and says so once', async () => {
      const harness = createHarness({ begin: 'manual' });
      await harness.recorder.press('audio');
      const playing = harness.recorder.handleSessionEvent(play(1));

      await harness.recorder.handleSessionEvent(paused);
      await harness.recorder.handleSessionEvent({ type: 'playback-backgrounded' });
      expect(harness.ports.end).not.toHaveBeenCalled();
      harness.beginCalls[0]?.resolve(true);
      await playing;

      expect(harness.ports.end).toHaveBeenCalledExactlyOnceWith('discard');
      expect(harness.log.filter((entry) => entry === `message:${NOT_SAVED}`)).toHaveLength(1);
      expect(harness.recorder.state).toBe('idle');
    });

    it('discards, not saves, a take whose pass ended while the recording was still starting', async () => {
      const harness = createHarness({ begin: 'manual' });
      await harness.recorder.press('audio');
      const playing = harness.recorder.handleSessionEvent(play(1));
      await harness.recorder.handleSessionEvent(started(1));

      await harness.recorder.handleSessionEvent(rest(2));
      harness.beginCalls[0]?.resolve(true);
      await playing;

      expect(harness.ports.end).toHaveBeenCalledExactlyOnceWith('discard');
      expect(harness.log).toContain(`message:${NOT_SAVED}`);
    });

    it('does nothing more when the recording never started and a pause comes while it was starting', async () => {
      const harness = createHarness({ begin: 'manual' });
      await harness.recorder.press('audio');
      const playing = harness.recorder.handleSessionEvent(play(1));
      await harness.recorder.handleSessionEvent(paused);

      harness.beginCalls[0]?.resolve(false);
      await playing;

      expect(harness.ports.end).not.toHaveBeenCalled();
      expect(harness.log).not.toContain(`message:${NOT_SAVED}`);
      expect(harness.recorder.state).toBe('idle');
    });
  });

  describe('a recording that cannot start', () => {
    it('shows the start failure, releases the arming and gives no not-saved notice', async () => {
      const failure = new Error('storage is low');
      const harness = createHarness({ begin: failure });
      await harness.recorder.press('audio');

      await harness.recorder.handleSessionEvent(play(1));

      expect(harness.ports.view.showRecordingStartFailure).toHaveBeenCalledExactlyOnceWith(failure);
      expect(harness.recorder.state).toBe('idle');
      expect(harness.log.slice(-2)).toEqual(['state:idle', 'start-failure:storage is low']);
      expect(harness.log).not.toContain(`message:${NOT_SAVED}`);
      await harness.recorder.handleSessionEvent(play(2));
      expect(harness.ports.begin).toHaveBeenCalledOnce();
    });

    it('releases the arming without a failure when the recording was not started for another reason', async () => {
      const harness = createHarness({ begin: false });
      await harness.recorder.press('audio');

      await harness.recorder.handleSessionEvent(play(1));

      expect(harness.ports.view.showRecordingStartFailure).not.toHaveBeenCalled();
      expect(harness.recorder.state).toBe('idle');
      expect(harness.log.at(-1)).toBe('state:idle');
    });
  });

  describe('presses while the recording starts or ends are refused', () => {
    it('refuses a press while starting', async () => {
      const harness = createHarness({ begin: 'manual' });
      await harness.recorder.press('audio');
      const playing = harness.recorder.handleSessionEvent(play(1));

      await expect(harness.recorder.press('camera')).resolves.toBe('armed');

      expect(harness.recorder.state).toBe('starting');
      expect(harness.ports.begin).toHaveBeenCalledOnce();
      harness.beginCalls[0]?.resolve(true);
      await playing;
      expect(harness.ports.end).not.toHaveBeenCalled();
    });

    it('refuses a press while ending, starting no second operation', async () => {
      const harness = createHarness({ end: 'manual' });
      await harness.recorder.press('audio');
      await harness.recorder.handleSessionEvent(play(1));
      await harness.recorder.handleSessionEvent(started(1));
      const resting = harness.recorder.handleSessionEvent(rest(2));
      expect(harness.recorder.state).toBe('ending');

      await expect(harness.recorder.press('audio')).resolves.toBe('take-recording');

      expect(harness.recorder.state).toBe('ending');
      expect(harness.ports.end).toHaveBeenCalledOnce();
      harness.endCalls[0]?.resolve();
      await resting;
      expect(harness.recorder.state).toBe('idle');
      expect(harness.ports.begin).toHaveBeenCalledOnce();
    });

    it('does not end twice when two events end the take at once', async () => {
      const harness = createHarness({ end: 'manual' });
      await harness.recorder.press('audio');
      await harness.recorder.handleSessionEvent(play(1));
      await harness.recorder.handleSessionEvent(started(1));
      const resting = harness.recorder.handleSessionEvent(rest(2));

      const pausing = harness.recorder.handleSessionEvent(paused);
      harness.endCalls[0]?.resolve();
      await Promise.all([resting, pausing]);

      expect(harness.ports.end).toHaveBeenCalledExactlyOnceWith('save');
      expect(harness.log).not.toContain(`message:${NOT_SAVED}`);
    });
  });

  describe('abort', () => {
    it.each([
      ['microphone-failed', true],
      ['limit', true],
      ['left', false],
      ['write-failed', false]
    ] as Array<[TakeEndReason, boolean]>)('discards a recording on %s and shows the notice only when it is %s', async (reason, notice) => {
      const harness = createHarness();
      await harness.recorder.press('audio');
      await harness.recorder.handleSessionEvent(play(1));
      await harness.recorder.handleSessionEvent(started(1));
      harness.log.length = 0;

      await harness.recorder.abort(reason);

      expect(harness.ports.end).toHaveBeenCalledExactlyOnceWith('discard');
      expect(harness.log.includes(`message:${NOT_SAVED}`)).toBe(notice);
      expect(harness.log.at(notice ? -2 : -1)).toBe('state:idle');
      expect(harness.recorder.state).toBe('idle');
    });

    it('releases an arming without ending anything or showing a notice', async () => {
      const harness = createHarness();
      await harness.recorder.press('audio');

      await harness.recorder.abort('microphone-failed');

      expect(harness.recorder.state).toBe('idle');
      expect(harness.ports.end).not.toHaveBeenCalled();
      expect(harness.log).toEqual(['state:idle']);
    });

    it('does nothing when there is no take', async () => {
      const harness = createHarness();

      await harness.recorder.abort('left');

      expect(harness.log).toEqual([]);
    });

    it('discards a take that was still starting once the recording started', async () => {
      const harness = createHarness({ begin: 'manual' });
      await harness.recorder.press('audio');
      const playing = harness.recorder.handleSessionEvent(play(1));

      const aborting = harness.recorder.abort('left');
      expect(harness.ports.end).not.toHaveBeenCalled();
      harness.beginCalls[0]?.resolve(true);
      await Promise.all([playing, aborting]);

      expect(harness.ports.end).toHaveBeenCalledExactlyOnceWith('discard');
      expect(harness.log).not.toContain(`message:${NOT_SAVED}`);
    });

    it('waits for a save already ending, and does not discard it', async () => {
      const harness = createHarness({ end: 'manual' });
      await harness.recorder.press('audio');
      await harness.recorder.handleSessionEvent(play(1));
      await harness.recorder.handleSessionEvent(started(1));
      const resting = harness.recorder.handleSessionEvent(rest(2));

      let aborted = false;
      const aborting = harness.recorder.abort('left').then(() => {
        aborted = true;
      });
      await harness.flush();
      expect(aborted).toBe(false);
      harness.endCalls[0]?.resolve();
      await Promise.all([resting, aborting]);

      expect(harness.ports.end).toHaveBeenCalledExactlyOnceWith('save');
    });
  });

  describe('reset', () => {
    it('releases an arming without a notice', async () => {
      const harness = createHarness();
      await harness.recorder.press('audio');

      harness.recorder.reset();

      expect(harness.recorder.state).toBe('idle');
      expect(harness.log).toEqual(['state:idle']);
    });

    it('leaves a take being recorded alone', async () => {
      const harness = createHarness();
      await harness.recorder.press('audio');
      await harness.recorder.handleSessionEvent(play(1));

      harness.recorder.reset();

      expect(harness.recorder.state).toBe('recording');
    });
  });
});
