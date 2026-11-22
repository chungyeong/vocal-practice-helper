import type { PracticeProgressEvent } from '../../src/app-runtime';
import { createTakeRecorder, type TakeEndReason, type TakeRecorderPorts } from '../../src/practice/take-recorder';

// Redesign 2026-11 §6 "R3-1 개정: 녹음 모드" (owner feedback 14 and 13, 2026-11-22): the record button turns a mode on
// and off; while it is on every pass that plays is a take of its own, saved at the end of the pass; a pause discards the
// take of the pass it stops and shows the result of the last saved take, as the end of the repeats does.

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
type Manual = 'manual';

/**
 * A take recorder on fake ports. `log` lists every port call in order, so a test can tell what happened before what;
 * prepare, begin and end settle only when the test says so when they are 'manual', else at once with the given answer.
 */
function createHarness(config: {
  prepare?: Error | Manual | Array<Error | Manual | 'ok'>;
  release?: Error;
  begin?: BeginAnswer | Error | Manual;
  end?: Error | Manual | 'write-failed';
} = {}) {
  const log: string[] = [];
  const prepareCalls: Array<Deferred<void>> = [];
  const beginCalls: Array<Deferred<BeginAnswer>> = [];
  const endCalls: Array<Deferred<void>> = [];
  let prepareCount = 0;
  let holds = 0;
  const ports: TakeRecorderPorts<'audio' | 'camera'> = {
    prepare: vi.fn((mode: 'audio' | 'camera') => {
      log.push(`prepare:${mode}`);
      const answer = Array.isArray(config.prepare) ? config.prepare[prepareCount] ?? 'ok' : config.prepare;
      prepareCount += 1;
      if (answer === 'manual') {
        const call = deferred<void>();
        prepareCalls.push(call);
        return call.promise;
      }
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve();
    }),
    release: vi.fn(() => {
      log.push('release');
      return config.release ? Promise.reject(config.release) : Promise.resolve();
    }),
    holdPass: vi.fn(() => {
      holds += 1;
      const hold = holds;
      log.push(`hold:${hold}`);
      let released = false;
      return () => {
        if (!released) {
          released = true;
          log.push(`unhold:${hold}`);
        }
      };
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
    restartPassIfPlaying: vi.fn(() => {
      log.push('restart');
    }),
    showResult: vi.fn(() => {
      log.push('result');
    }),
    notSavedMessage: (reason: TakeEndReason) => notSavedFor(reason),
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
  const flush = async () => {
    for (let index = 0; index < 5; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  };
  const messages = () => log.filter((entry) => entry.startsWith('message:'));
  return { recorder, ports, log, prepareCalls, beginCalls, endCalls, flush, messages };
}

/** A harness whose mode is on, with the take of pass 1 recording and heard. */
async function recordingPass1(config: Parameters<typeof createHarness>[0] = {}) {
  const harness = createHarness(config);
  await harness.recorder.press('audio');
  await harness.recorder.handleSessionEvent(play(1));
  await harness.recorder.handleSessionEvent(started(1));
  harness.log.length = 0;
  return harness;
}

describe('take recorder, record mode (R3-1 amendment)', () => {
  describe('turning the mode on', () => {
    it('prepares with the chosen mode, is busy and refuses a press meanwhile, then shows on, starting no recording', async () => {
      const harness = createHarness({ prepare: 'manual' });

      const pressing = harness.recorder.press('camera');
      expect(harness.recorder.state).toBe('preparing');
      expect(harness.recorder.isOn).toBe(true);
      await expect(harness.recorder.press('camera')).resolves.toBe('idle');
      expect(harness.ports.prepare).toHaveBeenCalledOnce();
      harness.prepareCalls[0]?.resolve();

      await expect(pressing).resolves.toBe('on');
      expect(harness.recorder.state).toBe('on');
      expect(harness.log).toEqual(['busy:true', 'prepare:camera', 'busy:false', 'state:on', 'restart']);
      expect(harness.ports.begin).not.toHaveBeenCalled();
      expect(harness.ports.holdPass).not.toHaveBeenCalled();
    });

    it('stays off and shows the start failure when the recording cannot be prepared, and asks no restart', async () => {
      const harness = createHarness({ prepare: new Error('no storage') });

      await expect(harness.recorder.press('audio')).resolves.toBe('idle');

      expect(harness.recorder.state).toBe('idle');
      expect(harness.recorder.isOn).toBe(false);
      expect(harness.log).toEqual(['busy:true', 'prepare:audio', 'busy:false', 'start-failure:no storage']);
      expect(harness.ports.restartPassIfPlaying).not.toHaveBeenCalled();
      expect(harness.messages()).toEqual([]);
    });

    it('asks the playing pass to start again from A once it is on (a pass in the middle is recorded from its start)', async () => {
      const harness = createHarness();

      await harness.recorder.press('audio');

      expect(harness.ports.restartPassIfPlaying).toHaveBeenCalledOnce();
      expect(harness.log.indexOf('restart')).toBeGreaterThan(harness.log.indexOf('state:on'));
    });

    it('records a pass decided while it was being turned on, from that pass, and then asks no restart', async () => {
      const harness = createHarness({ prepare: 'manual' });
      const pressing = harness.recorder.press('audio');
      const playing = harness.recorder.handleSessionEvent(play(2));
      expect(harness.log).toContain('hold:1');
      expect(harness.ports.begin).not.toHaveBeenCalled();

      harness.prepareCalls[0]?.resolve();
      await pressing;
      await playing;

      expect(harness.ports.prepare).toHaveBeenCalledOnce();
      expect(harness.ports.begin).toHaveBeenCalledOnce();
      expect(harness.ports.restartPassIfPlaying).not.toHaveBeenCalled();
      expect(harness.recorder.state).toBe('recording');
    });
  });

  describe('turning the mode off', () => {
    it('releases what was prepared, without a notice, and shows idle before the release settles', async () => {
      const harness = createHarness();
      await harness.recorder.press('audio');
      harness.log.length = 0;

      await expect(harness.recorder.press('audio')).resolves.toBe('idle');

      expect(harness.log).toEqual(['state:idle', 'release']);
      expect(harness.recorder.state).toBe('idle');
      expect(harness.recorder.isOn).toBe(false);
    });

    it('hands a failed release to the caller after it showed idle', async () => {
      const harness = createHarness({ release: new Error('camera stuck') });
      await harness.recorder.press('audio');

      await expect(harness.recorder.press('audio')).rejects.toThrow('camera stuck');

      expect(harness.ports.view.setRecordingState).toHaveBeenLastCalledWith('idle');
      expect(harness.recorder.isOn).toBe(false);
    });

    it('discards the take being recorded with the notice, and holds or restarts nothing (the playback goes on)', async () => {
      const harness = await recordingPass1();

      await expect(harness.recorder.press('audio')).resolves.toBe('idle');

      expect(harness.ports.end).toHaveBeenCalledExactlyOnceWith('discard');
      expect(harness.messages()).toEqual([`message:${notSavedFor('record-button')}`]);
      expect(harness.ports.holdPass).toHaveBeenCalledOnce();
      expect(harness.ports.restartPassIfPlaying).toHaveBeenCalledOnce();
      expect(harness.recorder.state).toBe('idle');
    });

    it('releases a recording prepared ahead that becomes ready after the mode was turned off', async () => {
      const harness = createHarness({ prepare: ['ok', 'manual'] });
      await harness.recorder.press('audio');
      await harness.recorder.handleSessionEvent(play(1));
      await harness.recorder.handleSessionEvent(started(1));
      const resting = harness.recorder.handleSessionEvent(rest(2));
      await harness.flush();
      expect(harness.ports.prepare).toHaveBeenCalledTimes(2);

      await harness.recorder.press('audio');
      expect(harness.ports.release).not.toHaveBeenCalled();
      harness.prepareCalls[0]?.resolve();
      await resting;

      expect(harness.ports.release).toHaveBeenCalledOnce();
      expect(harness.recorder.state).toBe('idle');
    });

    it('records nothing more after it is off', async () => {
      const harness = createHarness();
      await harness.recorder.press('audio');
      await harness.recorder.press('audio');

      await harness.recorder.handleSessionEvent(play(1));

      expect(harness.ports.holdPass).not.toHaveBeenCalled();
      expect(harness.ports.begin).not.toHaveBeenCalled();
    });
  });

  describe('every pass is a take while it is on', () => {
    it('holds the pass when it is decided, begins the recording, and lets the pass play once the recording started', async () => {
      const harness = createHarness({ begin: 'manual' });
      await harness.recorder.press('audio');
      harness.log.length = 0;

      const playing = harness.recorder.handleSessionEvent(play(1));
      expect(harness.log.slice(0, 1)).toEqual(['hold:1']);
      await harness.flush();
      expect(harness.log).toContain('begin');
      expect(harness.log).not.toContain('unhold:1');
      expect(harness.recorder.state).toBe('starting');
      harness.beginCalls[0]?.resolve('started');
      await playing;

      expect(harness.recorder.state).toBe('recording');
      expect(harness.log.slice(-3)).toEqual(['unhold:1', 'busy:false', 'state:take-recording']);
    });

    it('saves each pass at its end and keeps recording the next, three takes for three passes, with no notice', async () => {
      const harness = createHarness();
      await harness.recorder.press('audio');

      for (const pass of [1, 2, 3]) {
        await harness.recorder.handleSessionEvent(play(pass));
        await harness.recorder.handleSessionEvent(started(pass));
        await harness.recorder.handleSessionEvent(pass < 3 ? rest(pass + 1) : complete);
      }

      expect(vi.mocked(harness.ports.end).mock.calls).toEqual([['save'], ['save'], ['save']]);
      expect(harness.ports.begin).toHaveBeenCalledTimes(3);
      expect(harness.ports.passStarted).toHaveBeenCalledTimes(3);
      expect(harness.messages()).toEqual([]);
      expect(harness.recorder.isOn).toBe(true);
      expect(harness.recorder.state).toBe('on');
    });

    it('prepares the next recording during the rest, after the save', async () => {
      const harness = await recordingPass1();

      await harness.recorder.handleSessionEvent(rest(2));

      expect(harness.log.filter((entry) => entry.startsWith('end') || entry.startsWith('prepare'))).toEqual(['end:save', 'prepare:audio']);
      expect(harness.recorder.state).toBe('on');
    });

    it('does not prepare after the last pass', async () => {
      const harness = await recordingPass1();

      await harness.recorder.handleSessionEvent(complete);

      expect(harness.ports.prepare).toHaveBeenCalledOnce();
    });

    it('at rest 0 holds the next pass until the take before is saved and the next recording is prepared and started', async () => {
      const harness = await recordingPass1({ end: 'manual', prepare: ['ok', 'manual'] });

      const resting = harness.recorder.handleSessionEvent(rest(2));
      const playing = harness.recorder.handleSessionEvent(play(2));
      await harness.flush();
      expect(harness.log).toEqual(['busy:true', 'end:save', 'hold:2']);
      expect(harness.recorder.state).toBe('ending');

      harness.endCalls[0]?.resolve();
      await harness.flush();
      expect(harness.ports.begin).toHaveBeenCalledOnce();
      expect(harness.log).not.toContain('unhold:2');
      harness.prepareCalls[0]?.resolve();
      await resting;
      await playing;

      expect(harness.ports.prepare).toHaveBeenCalledTimes(2);
      expect(harness.ports.begin).toHaveBeenCalledTimes(2);
      expect(harness.log).toContain('unhold:2');
      expect(harness.recorder.state).toBe('recording');
    });

    it('tells the take once when its own pass started playing, also while the recording is still starting', async () => {
      const harness = createHarness({ begin: 'manual' });
      await harness.recorder.press('audio');
      const playing = harness.recorder.handleSessionEvent(play(1));
      await harness.flush();

      await harness.recorder.handleSessionEvent(started(2));
      await harness.recorder.handleSessionEvent(started(1));
      await harness.recorder.handleSessionEvent(started(1));
      harness.beginCalls[0]?.resolve('started');
      await playing;

      expect(harness.ports.passStarted).toHaveBeenCalledOnce();
    });

    it('discards a take whose pass ended before it was heard, and stays on', async () => {
      const harness = createHarness();
      await harness.recorder.press('audio');
      await harness.recorder.handleSessionEvent(play(1));

      await harness.recorder.handleSessionEvent(rest(2));

      expect(harness.ports.end).toHaveBeenCalledExactlyOnceWith('discard');
      expect(harness.messages()).toEqual([`message:${notSavedFor('pass-too-short')}`]);
      expect(harness.recorder.isOn).toBe(true);
    });

    // A take that could not be stored turns the mode off: the next take would be lost the same way.
    it('says a take was not saved when a write failed, turns off and lets the next pass play without a take', async () => {
      const harness = await recordingPass1({ end: 'write-failed' });

      await harness.recorder.handleSessionEvent(rest(2));
      await harness.recorder.handleSessionEvent(play(2));

      expect(harness.messages()).toEqual([`message:${notSavedFor('write-failed')}`]);
      expect(harness.ports.begin).toHaveBeenCalledTimes(1);
      expect(harness.recorder.isOn).toBe(false);
      expect(harness.recorder.state).toBe('idle');
      expect(harness.log).not.toContain('hold:2');
    });

    it('turns off when the write fails with no rest, before the next pass starts its take', async () => {
      const harness = await recordingPass1({ end: 'write-failed' });

      // With no rest the next pass is decided while the take is still being saved.
      const ending = harness.recorder.handleSessionEvent(rest(2));
      const next = harness.recorder.handleSessionEvent(play(2));
      await Promise.all([ending, next]);

      expect(harness.ports.begin).toHaveBeenCalledTimes(1);
      expect(harness.recorder.isOn).toBe(false);
      // The pass held back for its take is let go to play without one.
      expect(harness.log).toContain('hold:2');
      expect(harness.log).toContain('unhold:2');
    });

    it('a recorder that ran too slowly: the take is discarded with its own notice, the pass plays, the mode stays on', async () => {
      const harness = createHarness({ begin: 'too-slow' });
      await harness.recorder.press('audio');

      await harness.recorder.handleSessionEvent(play(1));

      expect(harness.ports.end).toHaveBeenCalledExactlyOnceWith('discard');
      expect(harness.messages()).toEqual([`message:${notSavedFor('start-too-slow')}`]);
      expect(harness.log.indexOf('unhold:1')).toBeLessThan(harness.log.indexOf('end:discard'));
      expect(harness.recorder.state).toBe('on');
    });

    it('turns off with the start failure when the next recording cannot be prepared, and lets the pass play', async () => {
      const harness = createHarness({ prepare: ['ok', new Error('camera gone')] });
      await harness.recorder.press('audio');
      await harness.recorder.handleSessionEvent(play(1));
      await harness.recorder.handleSessionEvent(started(1));
      await harness.recorder.handleSessionEvent(complete);

      await harness.recorder.handleSessionEvent(play(1));

      expect(harness.log).toContain('start-failure:camera gone');
      expect(harness.log).toContain('unhold:2');
      expect(harness.ports.begin).toHaveBeenCalledOnce();
      expect(harness.recorder.isOn).toBe(false);
      expect(harness.ports.view.setRecordingState).toHaveBeenLastCalledWith('idle');
    });

    it('turns off with the start failure when the recording fails to start, and lets the pass play', async () => {
      const harness = createHarness({ begin: new Error('recorder broke') });
      await harness.recorder.press('audio');

      await harness.recorder.handleSessionEvent(play(1));

      expect(harness.log).toContain('start-failure:recorder broke');
      expect(harness.log).toContain('unhold:1');
      expect(harness.recorder.isOn).toBe(false);
      expect(harness.recorder.state).toBe('idle');
    });

    it('turns off without a notice when no recording was started for another reason', async () => {
      const harness = createHarness({ begin: false });
      await harness.recorder.press('audio');

      await harness.recorder.handleSessionEvent(play(1));

      expect(harness.ports.end).not.toHaveBeenCalled();
      expect(harness.messages()).toEqual([]);
      expect(harness.recorder.isOn).toBe(false);
      expect(harness.ports.view.setRecordingState).toHaveBeenLastCalledWith('idle');
    });
  });

  describe('the result of the last take', () => {
    it('shows once the repeats end, after the last take is saved', async () => {
      const harness = await recordingPass1({ end: 'manual' });

      const completing = harness.recorder.handleSessionEvent(complete);
      await harness.flush();
      expect(harness.ports.showResult).not.toHaveBeenCalled();
      harness.endCalls[0]?.resolve();
      await completing;

      expect(harness.ports.showResult).toHaveBeenCalledOnce();
    });

    it('is not shown when a take is saved at a rest', async () => {
      const harness = await recordingPass1();

      await harness.recorder.handleSessionEvent(rest(2));

      expect(harness.ports.showResult).not.toHaveBeenCalled();
    });

    it('is asked for when the student pauses, also during a rest, after a take that was ending is saved', async () => {
      const harness = await recordingPass1({ end: 'manual' });
      const resting = harness.recorder.handleSessionEvent(rest(2));

      const pausing = harness.recorder.handleSessionEvent(paused);
      await harness.flush();
      expect(harness.ports.showResult).not.toHaveBeenCalled();
      harness.endCalls[0]?.resolve();
      await resting;
      await pausing;

      expect(harness.ports.showResult).toHaveBeenCalledOnce();
      expect(vi.mocked(harness.ports.end).mock.calls).toEqual([['save']]);
    });

    it.each([
      ['playback-backgrounded', 'backgrounded'],
      ['playback-interrupted', 'interrupted'],
      ['playback-failed', 'playback-failed']
    ] as const)('is not asked for when the practice stops by %s', async (type, _reason) => {
      const harness = await recordingPass1();

      await harness.recorder.handleSessionEvent(type === 'playback-failed' ? { type, reason: 'unknown' } : { type });

      expect(harness.ports.showResult).not.toHaveBeenCalled();
    });

    it('is asked for by a pause while the mode is off too (a take saved before it was turned off is the last one)', async () => {
      const harness = await recordingPass1();
      await harness.recorder.handleSessionEvent(rest(2));
      await harness.recorder.press('audio');

      await harness.recorder.handleSessionEvent(paused);

      expect(harness.ports.showResult).toHaveBeenCalledOnce();
    });
  });

  describe('a pause and the other stops', () => {
    it('a pause in the middle of the take discards it with the notice, keeps the mode on and then asks for the result', async () => {
      const harness = await recordingPass1();

      await harness.recorder.handleSessionEvent(paused);

      expect(harness.ports.end).toHaveBeenCalledExactlyOnceWith('discard');
      expect(harness.messages()).toEqual([`message:${notSavedFor('paused')}`]);
      expect(harness.log.indexOf('result')).toBeGreaterThan(harness.log.indexOf('end:discard'));
      expect(harness.recorder.isOn).toBe(true);
      expect(harness.ports.view.setRecordingState).toHaveBeenLastCalledWith('on');
    });

    it('records the pass again from A when the paused pass is played again (a new play event)', async () => {
      const harness = await recordingPass1();
      await harness.recorder.handleSessionEvent(paused);

      await harness.recorder.handleSessionEvent(play(1));
      await harness.recorder.handleSessionEvent(started(1));
      await harness.recorder.handleSessionEvent(rest(2));

      expect(vi.mocked(harness.ports.end).mock.calls).toEqual([['discard'], ['save']]);
      expect(harness.ports.prepare).toHaveBeenCalledTimes(3);
    });

    it('waits for the recording to start before it discards a take paused while starting, and says so once', async () => {
      const harness = createHarness({ begin: 'manual' });
      await harness.recorder.press('audio');
      const playing = harness.recorder.handleSessionEvent(play(1));
      await harness.flush();

      await harness.recorder.handleSessionEvent(paused);
      await harness.recorder.handleSessionEvent({ type: 'playback-backgrounded' });
      expect(harness.ports.end).not.toHaveBeenCalled();
      harness.beginCalls[0]?.resolve('started');
      await playing;

      expect(harness.ports.end).toHaveBeenCalledExactlyOnceWith('discard');
      expect(harness.messages()).toEqual([`message:${notSavedFor('paused')}`]);
      expect(harness.recorder.state).toBe('on');
    });

    it('a pause while the take waits for the save before it begins nothing, and lets go of the pass', async () => {
      const harness = await recordingPass1({ end: 'manual' });
      const resting = harness.recorder.handleSessionEvent(rest(2));
      const playing = harness.recorder.handleSessionEvent(play(2));

      const pausing = harness.recorder.handleSessionEvent(paused);
      harness.endCalls[0]?.resolve();
      await resting;
      await playing;
      await pausing;

      expect(harness.ports.begin).toHaveBeenCalledOnce();
      expect(harness.log).toContain('unhold:2');
      expect(harness.messages()).toEqual([]);
      expect(harness.recorder.state).toBe('on');
    });

    it('a later pass waits for a take still starting with a discard pending, then records', async () => {
      const harness = createHarness({ begin: 'manual' });
      await harness.recorder.press('audio');
      const first = harness.recorder.handleSessionEvent(play(1));
      await harness.flush();
      await harness.recorder.handleSessionEvent(paused);

      const second = harness.recorder.handleSessionEvent(play(1));
      await harness.flush();
      expect(harness.ports.begin).toHaveBeenCalledOnce();
      harness.beginCalls[0]?.resolve('started');
      await first;
      await harness.flush();
      expect(harness.ports.begin).toHaveBeenCalledTimes(2);
      harness.beginCalls[1]?.resolve('started');
      await second;

      expect(vi.mocked(harness.ports.end).mock.calls).toEqual([['discard']]);
      expect(harness.recorder.state).toBe('recording');
    });

    it.each([
      ['playback-backgrounded', 'backgrounded'],
      ['playback-interrupted', 'interrupted'],
      ['playback-failed', 'playback-failed']
    ] as const)('%s discards the take with the notice and keeps the mode on', async (type, reason) => {
      const harness = await recordingPass1();

      await harness.recorder.handleSessionEvent(type === 'playback-failed' ? { type, reason: 'unknown' } : { type });

      expect(harness.ports.end).toHaveBeenCalledExactlyOnceWith('discard');
      expect(harness.messages()).toEqual([`message:${notSavedFor(reason)}`]);
      expect(harness.recorder.isOn).toBe(true);
    });

    it('ignores the other progress events', async () => {
      const harness = await recordingPass1();

      await harness.recorder.handleSessionEvent({ type: 'rest-progress', nextPass: 2, remainingMs: 1, totalMs: 2 });
      await harness.recorder.handleSessionEvent({ type: 'rest-resumed', nextPass: 2 });
      await harness.recorder.handleSessionEvent({ type: 'preparing-shift', pass: 1, semitoneShift: 2 });

      expect(harness.log).toEqual([]);
    });
  });

  describe('presses while a recording starts or ends are refused', () => {
    it('refuses a press while the take starts', async () => {
      const harness = createHarness({ begin: 'manual' });
      await harness.recorder.press('audio');
      const playing = harness.recorder.handleSessionEvent(play(1));
      await harness.flush();

      await expect(harness.recorder.press('audio')).resolves.toBe('on');
      harness.beginCalls[0]?.resolve('started');
      await playing;

      expect(harness.recorder.isOn).toBe(true);
      expect(harness.recorder.state).toBe('recording');
    });

    it('refuses a press while a take is saved, starting no second operation', async () => {
      const harness = await recordingPass1({ end: 'manual' });
      const resting = harness.recorder.handleSessionEvent(rest(2));

      await expect(harness.recorder.press('audio')).resolves.toBe('on');
      harness.endCalls[0]?.resolve();
      await resting;

      expect(harness.ports.end).toHaveBeenCalledOnce();
      expect(harness.recorder.isOn).toBe(true);
    });

    // A recording made ready in a rest belongs to the song and the recording mode it was made for: once the mode is
    // off it is only released, never taken by the next press.
    it.each([
      ['turned off', (harness: ReturnType<typeof createHarness>) => harness.recorder.press('audio')],
      ['left', (harness: ReturnType<typeof createHarness>) => harness.recorder.abort('left')]
    ] as const)('refuses a press while the recording made ready in a rest is still prepared after the mode was %s, and releases it', async (_case, stop) => {
      const harness = createHarness({ prepare: ['ok', 'manual'] });
      await harness.recorder.press('audio');
      await harness.recorder.handleSessionEvent(play(1));
      await harness.recorder.handleSessionEvent(started(1));
      const resting = harness.recorder.handleSessionEvent(rest(2));
      await harness.flush();
      expect(harness.ports.prepare).toHaveBeenCalledTimes(2);

      await stop(harness);
      await expect(harness.recorder.press('camera')).resolves.toBe('idle');
      expect(harness.ports.prepare).toHaveBeenCalledTimes(2);
      expect(vi.mocked(harness.ports.view.setRecordingBusy).mock.calls.at(-1)).toEqual([true]);
      harness.prepareCalls[0]?.resolve();
      await resting;

      expect(harness.ports.release).toHaveBeenCalledOnce();
      expect(vi.mocked(harness.ports.view.setRecordingBusy).mock.calls.at(-1)).toEqual([false]);
      expect(harness.recorder.state).toBe('idle');
      await expect(harness.recorder.press('camera')).resolves.toBe('on');
      expect(vi.mocked(harness.ports.prepare).mock.calls.at(-1)).toEqual(['camera']);
    });

    it('does not end a take twice when two events end it at once', async () => {
      const harness = await recordingPass1({ end: 'manual' });

      const resting = harness.recorder.handleSessionEvent(rest(2));
      const pausing = harness.recorder.handleSessionEvent(paused);
      harness.endCalls[0]?.resolve();
      await resting;
      await pausing;

      expect(vi.mocked(harness.ports.end).mock.calls).toEqual([['save']]);
    });
  });

  describe('abort', () => {
    it.each(['left', 'microphone-failed', 'limit'] as const)('turns the mode off and releases what was prepared (%s)', async (reason) => {
      const harness = createHarness();
      await harness.recorder.press('audio');
      harness.log.length = 0;

      await harness.recorder.abort(reason);

      expect(harness.log).toEqual(['state:idle', 'release']);
      expect(harness.recorder.isOn).toBe(false);
      expect(harness.recorder.state).toBe('idle');
    });

    it.each([
      ['left', []],
      ['microphone-failed', [`message:${notSavedFor('microphone-failed')}`]],
      ['limit', [`message:${notSavedFor('limit')}`]]
    ] as const)('discards the take being recorded and turns off (%s), telling it unless the student left', async (reason, notices) => {
      const harness = await recordingPass1();

      await harness.recorder.abort(reason);

      expect(harness.ports.end).toHaveBeenCalledExactlyOnceWith('discard');
      expect(harness.messages()).toEqual(notices);
      expect(harness.recorder.isOn).toBe(false);
      expect(harness.recorder.state).toBe('idle');
    });

    it('releases what is being turned on once it is ready', async () => {
      const harness = createHarness({ prepare: 'manual' });
      const pressing = harness.recorder.press('audio');

      await harness.recorder.abort('left');
      expect(harness.ports.release).not.toHaveBeenCalled();
      harness.prepareCalls[0]?.resolve();
      await pressing;

      expect(harness.ports.release).toHaveBeenCalledOnce();
      expect(harness.ports.restartPassIfPlaying).not.toHaveBeenCalled();
      expect(harness.recorder.state).toBe('idle');
    });

    it('discards a take that was still starting once its recording started', async () => {
      const harness = createHarness({ begin: 'manual' });
      await harness.recorder.press('audio');
      const playing = harness.recorder.handleSessionEvent(play(1));
      await harness.flush();

      await harness.recorder.abort('left');
      harness.beginCalls[0]?.resolve('started');
      await playing;

      expect(harness.ports.end).toHaveBeenCalledExactlyOnceWith('discard');
      expect(harness.recorder.state).toBe('idle');
    });

    it('waits for a save already ending, and does not discard it', async () => {
      const harness = await recordingPass1({ end: 'manual' });
      const resting = harness.recorder.handleSessionEvent(rest(2));

      const aborting = harness.recorder.abort('left');
      harness.endCalls[0]?.resolve();
      await aborting;
      await resting;

      expect(vi.mocked(harness.ports.end).mock.calls).toEqual([['save']]);
      expect(harness.ports.prepare).toHaveBeenCalledOnce();
      expect(harness.recorder.state).toBe('idle');
    });

    it('does nothing when the mode is off', async () => {
      const harness = createHarness();

      await harness.recorder.abort('left');

      expect(harness.log).toEqual([]);
    });
  });
});
