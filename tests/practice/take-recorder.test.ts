import type { PracticeProgressEvent } from '../../src/app-runtime';
import { createTakeRecorder, type TakeEndReason, type TakeRecorderPorts } from '../../src/practice/take-recorder';

const NOT_SAVED = 'NOT_SAVED';
const notSavedFor = (reason: string) => `${NOT_SAVED}:${reason}`;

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

type BeginAnswer = 'started' | 'too-slow' | boolean;

/**
 * A take recorder on fake ports. `log` lists every port call in order, so a test can tell what happened before what;
 * prepare, begin and end settle only when the test says so unless they are given an answer up front.
 */
function createHarness(config: { prepare?: Error | 'manual'; release?: Error; begin?: BeginAnswer | Error | 'manual'; end?: Error | 'manual' | 'write-failed' } = {}) {
  const log: string[] = [];
  const prepareCalls: Array<Deferred<void>> = [];
  const beginCalls: Array<Deferred<BeginAnswer>> = [];
  const endCalls: Array<Deferred<void>> = [];
  const heldAt: Array<{ state: string; endCalls: number }> = [];
  const ports: TakeRecorderPorts<'audio' | 'camera'> = {
    prepare: vi.fn((mode: 'audio' | 'camera') => {
      log.push(`prepare:${mode}`);
      if (config.prepare === 'manual') {
        const call = deferred<void>();
        prepareCalls.push(call);
        return call.promise;
      }
      return config.prepare instanceof Error ? Promise.reject(config.prepare) : Promise.resolve();
    }),
    release: vi.fn(() => {
      log.push('release');
      return config.release ? Promise.reject(config.release) : Promise.resolve();
    }),
    begin: vi.fn(() => {
      log.push('begin');
      if (config.begin === 'manual') {
        const call = deferred<BeginAnswer>();
        beginCalls.push(call);
        return call.promise;
      }
      return config.begin instanceof Error ? Promise.reject(config.begin) : Promise.resolve(config.begin ?? 'started');
    }),
    end: vi.fn((intent: 'save' | 'discard') => {
      log.push(`end:${intent}`);
      if (config.end === 'manual') {
        const call = deferred<void>();
        endCalls.push(call);
        return call.promise;
      }
      if (config.end === 'write-failed') {
        return Promise.resolve('write-failed' as const);
      }
      return config.end instanceof Error ? Promise.reject(config.end) : Promise.resolve();
    }),
    passStarted: vi.fn(() => {
      log.push('pass-started');
    }),
    holdPractice: vi.fn(() => {
      heldAt.push({ state: recorder.state, endCalls: vi.mocked(ports.end).mock.calls.length });
    }),
    notSavedMessage: (reason) => notSavedFor(reason),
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
  return { recorder, ports, log, prepareCalls, beginCalls, endCalls, heldAt, flush };
}

describe('take recorder (R3-1)', () => {
  describe('arming', () => {
    it('prepares the recording on the first press and arms, starting nothing, and reports the armed button', async () => {
      const { recorder, ports, log } = createHarness();

      await expect(recorder.press('audio')).resolves.toBe('armed');

      expect(recorder.state).toBe('armed');
      expect(ports.prepare).toHaveBeenCalledExactlyOnceWith('audio');
      expect(ports.begin).not.toHaveBeenCalled();
      expect(log).toEqual(['busy:true', 'prepare:audio', 'busy:false', 'state:armed']);
    });

    it('is busy while the recording is prepared, refuses a press then, and arms when it is ready', async () => {
      const harness = createHarness({ prepare: 'manual' });

      const pressing = harness.recorder.press('audio');
      expect(harness.recorder.state).toBe('preparing');
      await expect(harness.recorder.press('camera')).resolves.toBe('idle');
      expect(harness.ports.prepare).toHaveBeenCalledOnce();
      harness.prepareCalls[0]?.resolve();

      await expect(pressing).resolves.toBe('armed');
      expect(harness.recorder.state).toBe('armed');
    });

    it('does not arm and shows the start failure when the recording cannot be prepared', async () => {
      const failure = new Error('microphone refused');
      const harness = createHarness({ prepare: failure });

      await expect(harness.recorder.press('audio')).resolves.toBe('idle');
      await harness.recorder.handleSessionEvent(play(1));

      expect(harness.recorder.state).toBe('idle');
      expect(harness.ports.view.showRecordingStartFailure).toHaveBeenCalledExactlyOnceWith(failure);
      expect(harness.ports.begin).not.toHaveBeenCalled();
      expect(harness.ports.release).not.toHaveBeenCalled();
      expect(harness.log).toEqual(['busy:true', 'prepare:audio', 'busy:false', 'start-failure:microphone refused']);
    });

    it('releases a recording that became ready after the waiting was ended while it was prepared', async () => {
      const harness = createHarness({ prepare: 'manual' });
      const pressing = harness.recorder.press('audio');

      await harness.recorder.abort('left');
      harness.prepareCalls[0]?.resolve();

      await expect(pressing).resolves.toBe('idle');
      expect(harness.recorder.state).toBe('idle');
      expect(harness.ports.release).toHaveBeenCalledOnce();
      await harness.recorder.handleSessionEvent(play(1));
      expect(harness.ports.begin).not.toHaveBeenCalled();
    });

    it('does not release anything when the recording that was being prepared failed after the waiting was ended', async () => {
      const harness = createHarness({ prepare: 'manual' });
      const pressing = harness.recorder.press('audio');

      await harness.recorder.abort('microphone-failed');
      harness.prepareCalls[0]?.reject(new Error('refused'));

      await expect(pressing).resolves.toBe('idle');
      expect(harness.ports.release).not.toHaveBeenCalled();
    });

    it('the pass that is decided while the recording is still being prepared is not the take', async () => {
      const harness = createHarness({ prepare: 'manual' });
      const pressing = harness.recorder.press('audio');

      await harness.recorder.handleSessionEvent(play(1));
      harness.prepareCalls[0]?.resolve();
      await pressing;

      expect(harness.ports.begin).not.toHaveBeenCalled();
      expect(harness.recorder.state).toBe('armed');
    });

    it('a second press cancels the arming, releases what was prepared and saves nothing, with no notice', async () => {
      const { recorder, ports, log } = createHarness();
      await recorder.press('audio');

      await expect(recorder.press('audio')).resolves.toBe('idle');
      await recorder.handleSessionEvent(play(1));

      expect(recorder.state).toBe('idle');
      expect(ports.release).toHaveBeenCalledOnce();
      expect(ports.begin).not.toHaveBeenCalled();
      expect(ports.end).not.toHaveBeenCalled();
      expect(log.some((entry) => entry.startsWith('message:'))).toBe(false);
    });

    it('shows the waiting end before the prepared recording is released, and hands a failed release to the caller', async () => {
      const harness = createHarness({ release: new Error('draft would not go') });
      await harness.recorder.press('audio');
      harness.log.length = 0;

      await expect(harness.recorder.press('audio')).rejects.toThrow('draft would not go');

      expect(harness.recorder.state).toBe('idle');
      expect(harness.log).toEqual(['state:idle', 'release']);
    });

    it('arms while the practice is stopped, and the first pass of the next run is the take', async () => {
      const { recorder, ports } = createHarness();
      await recorder.press('camera');

      await recorder.handleSessionEvent(play(1));

      expect(ports.prepare).toHaveBeenCalledExactlyOnceWith('camera');
      expect(ports.begin).toHaveBeenCalledOnce();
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
      expect(log.slice(-2)).toEqual(['state:idle', 'release']);
      expect(ports.release).toHaveBeenCalledOnce();
      expect(log.some((entry) => entry.startsWith('message:'))).toBe(false);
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
      harness.log.length = 0;

      const playing = harness.recorder.handleSessionEvent(play(1));

      expect(harness.log).toEqual(['busy:true', 'begin']);
      expect(harness.recorder.state).toBe('starting');
      harness.beginCalls[0]?.resolve('started');
      await playing;
      expect(harness.recorder.state).toBe('recording');
      expect(harness.log).toEqual(['busy:true', 'begin', 'busy:false', 'state:take-recording']);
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

    it('says the take was not saved when the save ended because a write failed, and shows idle', async () => {
      const harness = createHarness({ end: 'write-failed' });
      await harness.recorder.press('audio');
      await harness.recorder.handleSessionEvent(play(1));
      await harness.recorder.handleSessionEvent(started(1));
      harness.log.length = 0;

      await harness.recorder.handleSessionEvent(rest(2));

      expect(harness.log).toEqual(['busy:true', 'end:save', 'busy:false', 'state:idle', `message:${notSavedFor('write-failed')}`]);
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
    ] as Array<[string, PracticeProgressEvent, TakeEndReason]>)('discards the recording on %s, shows idle, then the notice, and releases the arming', async (_name, event, reason) => {
      const harness = createHarness();
      await harness.recorder.press('audio');
      await harness.recorder.handleSessionEvent(play(1));
      await harness.recorder.handleSessionEvent(started(1));
      harness.log.length = 0;

      await harness.recorder.handleSessionEvent(event);

      expect(harness.log).toEqual(['busy:true', 'end:discard', 'busy:false', 'state:idle', `message:${notSavedFor(reason)}`]);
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

      expect(harness.log).toEqual(['busy:true', 'end:discard', 'busy:false', 'state:idle', `message:${notSavedFor('record-button')}`]);
    });

    it('discards a take whose pass ended before it was heard', async () => {
      const harness = createHarness();
      await harness.recorder.press('audio');
      await harness.recorder.handleSessionEvent(play(1));

      await harness.recorder.handleSessionEvent(rest(2));

      expect(harness.ports.end).toHaveBeenCalledExactlyOnceWith('discard');
      expect(harness.log).toContain(`message:${notSavedFor('pass-too-short')}`);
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
      expect(harness.log.filter((entry) => entry.startsWith(`message:${NOT_SAVED}`))).toEqual([`message:${notSavedFor('paused')}`]);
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
      expect(harness.log).toContain(`message:${notSavedFor('pass-too-short')}`);
    });

    it('does nothing more when the recording never started and a pause comes while it was starting', async () => {
      const harness = createHarness({ begin: 'manual' });
      await harness.recorder.press('audio');
      const playing = harness.recorder.handleSessionEvent(play(1));
      await harness.recorder.handleSessionEvent(paused);

      harness.beginCalls[0]?.resolve(false);
      await playing;

      expect(harness.ports.end).not.toHaveBeenCalled();
      expect(harness.log.some((entry) => entry.startsWith('message:'))).toBe(false);
      expect(harness.recorder.state).toBe('idle');
    });

    it('discards a recording that did not run in time, tells so with its own notice and holds nothing back', async () => {
      const harness = createHarness({ begin: 'too-slow' });
      await harness.recorder.press('audio');
      harness.log.length = 0;

      await harness.recorder.handleSessionEvent(play(1));

      expect(harness.log).toEqual(['busy:true', 'begin', 'end:discard', 'busy:false', 'state:idle', `message:${notSavedFor('start-too-slow')}`]);
      expect(harness.ports.end).not.toHaveBeenCalledWith('save');
      expect(harness.recorder.state).toBe('idle');
      await harness.recorder.handleSessionEvent(started(1));
      expect(harness.ports.passStarted).not.toHaveBeenCalled();
    });

    it('lets a pause that came while the recording started decide the notice when it also ran too slowly', async () => {
      const harness = createHarness({ begin: 'manual' });
      await harness.recorder.press('audio');
      const playing = harness.recorder.handleSessionEvent(play(1));
      await harness.recorder.handleSessionEvent(paused);

      harness.beginCalls[0]?.resolve('too-slow');
      await playing;

      expect(harness.log.filter((entry) => entry.startsWith(`message:${NOT_SAVED}`))).toEqual([`message:${notSavedFor('paused')}`]);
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

  // redesign-2026-11.md §6 R3-2: a take that is saved holds the practice at the rest after its pass.
  describe('holding the practice when a take is saved', () => {
    async function recordingHarness(config: Parameters<typeof createHarness>[0] = {}) {
      const harness = createHarness(config);
      await harness.recorder.press('audio');
      await harness.recorder.handleSessionEvent(play(1));
      await harness.recorder.handleSessionEvent(started(1));
      return harness;
    }

    it('asks to hold once, after the recorder is ending and before the save is started', async () => {
      const harness = await recordingHarness({ end: 'manual' });

      const resting = harness.recorder.handleSessionEvent(rest(2));

      expect(harness.heldAt).toEqual([{ state: 'ending', endCalls: 0 }]);
      harness.endCalls[0]?.resolve();
      await resting;
      expect(harness.ports.holdPractice).toHaveBeenCalledOnce();
    });

    it('asks to hold at the end of the last pass too, where the practice decides it has nothing to hold', async () => {
      const harness = await recordingHarness();

      await harness.recorder.handleSessionEvent(complete);

      expect(harness.heldAt).toEqual([{ state: 'ending', endCalls: 0 }]);
    });

    it('does not discard the take for the pause the hold itself reports while it is ending', async () => {
      const harness = await recordingHarness({ end: 'manual' });

      const resting = harness.recorder.handleSessionEvent(rest(2));
      const pausing = harness.recorder.handleSessionEvent(paused);
      harness.endCalls[0]?.resolve();
      await Promise.all([resting, pausing]);

      expect(harness.ports.end).toHaveBeenCalledExactlyOnceWith('save');
      expect(harness.log).not.toContain(`message:${notSavedFor('paused')}`);
    });

    it.each([
      ['a pause', paused],
      ['going to the background', { type: 'playback-backgrounded' }],
      ['an interruption', { type: 'playback-interrupted' }],
      ['a playback failure', { type: 'playback-failed', reason: 'unknown' }]
    ] as Array<[string, PracticeProgressEvent]>)('does not hold for a take discarded by %s', async (_name, event) => {
      const harness = await recordingHarness();

      await harness.recorder.handleSessionEvent(event);

      expect(harness.ports.end).toHaveBeenCalledExactlyOnceWith('discard');
      expect(harness.ports.holdPractice).not.toHaveBeenCalled();
    });

    it('does not hold for a take discarded by the record button, by leaving, by the limit or by a failed microphone', async () => {
      const pressed = await recordingHarness();
      await pressed.recorder.press('audio');
      for (const reason of ['left', 'limit', 'microphone-failed', 'write-failed'] as const) {
        const aborted = await recordingHarness();
        await aborted.recorder.abort(reason);
        expect(aborted.ports.end).toHaveBeenCalledExactlyOnceWith('discard');
        expect(aborted.ports.holdPractice).not.toHaveBeenCalled();
      }
      expect(pressed.ports.holdPractice).not.toHaveBeenCalled();
    });

    it('does not hold for a take whose recorder ran too slowly, nor for a pass that ended before it was heard', async () => {
      const slow = createHarness({ begin: 'too-slow' });
      await slow.recorder.press('audio');
      await slow.recorder.handleSessionEvent(play(1));
      expect(slow.ports.end).toHaveBeenCalledExactlyOnceWith('discard');
      expect(slow.ports.holdPractice).not.toHaveBeenCalled();

      const early = createHarness();
      await early.recorder.press('audio');
      await early.recorder.handleSessionEvent(play(1));
      await early.recorder.handleSessionEvent(rest(2));
      expect(early.ports.end).toHaveBeenCalledExactlyOnceWith('discard');
      expect(early.ports.holdPractice).not.toHaveBeenCalled();
    });

    it('has asked to hold when the save then fails to write: the practice stays held and the take line is shown', async () => {
      const harness = await recordingHarness({ end: 'write-failed' });

      await harness.recorder.handleSessionEvent(rest(2));

      expect(harness.ports.holdPractice).toHaveBeenCalledOnce();
      expect(harness.log).toContain(`message:${notSavedFor('write-failed')}`);
    });
  });

  describe('abort', () => {
    it.each([
      ['microphone-failed', true],
      ['limit', true],
      ['left', false],
      ['write-failed', true]
    ] as Array<[TakeEndReason, boolean]>)('discards a recording on %s and shows its own notice only when that is %s', async (reason, notice) => {
      const harness = createHarness();
      await harness.recorder.press('audio');
      await harness.recorder.handleSessionEvent(play(1));
      await harness.recorder.handleSessionEvent(started(1));
      harness.log.length = 0;

      await harness.recorder.abort(reason);

      expect(harness.ports.end).toHaveBeenCalledExactlyOnceWith('discard');
      expect(harness.log.includes(`message:${notSavedFor(reason)}`)).toBe(notice);
      expect(harness.log.at(notice ? -2 : -1)).toBe('state:idle');
      expect(harness.recorder.state).toBe('idle');
    });

    it('releases an arming and what was prepared, without ending anything or showing a notice', async () => {
      const harness = createHarness();
      await harness.recorder.press('audio');
      harness.log.length = 0;

      await harness.recorder.abort('microphone-failed');

      expect(harness.recorder.state).toBe('idle');
      expect(harness.ports.end).not.toHaveBeenCalled();
      expect(harness.log).toEqual(['state:idle', 'release']);
    });

    it('still ends the waiting on screen and rejects when the prepared recording cannot be released', async () => {
      const harness = createHarness({ release: new Error('camera would not stop') });
      await harness.recorder.press('camera');

      await expect(harness.recorder.abort('left')).rejects.toThrow('camera would not stop');

      expect(harness.recorder.state).toBe('idle');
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
      expect(harness.log.some((entry) => entry.startsWith('message:'))).toBe(false);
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
});
