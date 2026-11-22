import type { PracticeProgressEvent } from '../app-runtime';

/**
 * What the record button shows (redesign §6 "R3-1 개정: 녹음 모드"): 'on' is the record mode, which records every
 * pass that plays and is not itself a recording; 'take-recording' is the take of the pass playing now; 'recording' is a
 * free singing or warm-up recording, which the button starts and stops.
 */
export type RecordingButtonState = 'idle' | 'on' | 'recording' | 'take-recording';

/**
 * 'preparing': a recording is being made ready (the mode being turned on, or the next take during a rest); 'on': the
 * mode is on and no take runs; 'starting': a take waits for its recorder (its pass is held back); 'ending': a take is
 * being saved or deleted.
 */
export type TakeRecorderState = 'idle' | 'preparing' | 'on' | 'starting' | 'recording' | 'ending';

/** Why a take ended without reaching the end of its pass; every reason but 'left' tells the student (each has its own line). */
export type TakeEndReason =
  | 'record-button'
  | 'paused'
  | 'backgrounded'
  | 'interrupted'
  | 'playback-failed'
  | 'microphone-failed'
  | 'pass-too-short'
  | 'start-too-slow'
  | 'left'
  | 'limit'
  | 'write-failed';

export interface TakeRecorderPorts<Mode> {
  /** Gets a recording ready (storage, microphone, camera, draft); a rejection says why it could not. */
  prepare(mode: Mode): Promise<void>;
  /** Releases what prepare made, for a recording that will not start. */
  release(): Promise<void>;
  /**
   * Holds back the playback of the pass being decided now until the returned function is called (more than one call
   * is harmless). Called while the pass's play event is reported, before the pass is sent to the player.
   */
  holdPass(): () => void;
  /**
   * Starts the prepared recording for the held pass. 'started' when it runs, 'too-slow' when it did not run in time
   * (the recording exists and is discarded), false when none was started, a rejection when it could not start.
   */
  begin(): Promise<'started' | 'too-slow' | boolean>;
  /**
   * Ends the recording, saving it or deleting it. A save that a failed storage write cut short has deleted the take's
   * pieces and answers 'write-failed'.
   */
  end(intent: 'save' | 'discard'): Promise<'write-failed' | void>;
  /** The take's pass has started playing (called once, also while the recording is still starting). */
  passStarted(): void;
  /** The mode has just been turned on: a pass playing in its middle starts again from A, so its take is whole. */
  restartPassIfPlaying(): void;
  /**
   * The practice stopped by the student's pause or by the end of the repeats: the result of the last take saved since
   * the result last showed opens, when there is one. Called after a take that was being saved is saved.
   */
  showResult(): void;
  /** The line that tells why a discarded take was not saved. */
  notSavedMessage(reason: TakeEndReason): string;
  view: {
    setRecordingState(state: RecordingButtonState): void;
    /** The record button cannot be pressed while the mode is turned on, or a take starts or ends. */
    setRecordingBusy(busy: boolean): void;
    setPracticeMessage(message: string): void;
    showRecordingStartFailure(error: unknown): void;
  };
}

export interface TakeRecorder<Mode> {
  readonly state: TakeRecorderState;
  /** Whether the record mode is on, also while it is being turned on. */
  readonly isOn: boolean;
  /** The record button of a song: turns the mode on, or off (a take being recorded is discarded). */
  press(mode: Mode): Promise<RecordingButtonState>;
  /** The practice's progress events; resolves when the work they started has settled. */
  handleSessionEvent(event: PracticeProgressEvent): Promise<void>;
  /** Turns the mode off without saving anything: a take being recorded is discarded, what was prepared released. */
  abort(reason: TakeEndReason): Promise<void>;
}

interface TakeInProgress {
  readonly pass: number;
  /** 'waiting': for the take before to end, or for the recording to be prepared; 'starting': the recorder starts. */
  stage: 'waiting' | 'starting' | 'recording';
  playbackStarted: boolean;
  pendingDiscard: TakeEndReason | null;
}

const SILENT_REASONS: readonly TakeEndReason[] = ['left'];

/**
 * The record mode of a song's practice (redesign §6 "R3-1 개정: 녹음 모드", owner feedback 14 and 13): while it is on,
 * each pass that plays is one take, started when the pass is decided (the pass waits for the recorder) and saved when
 * the pass ends. A take that cannot reach the end of its pass is deleted. The practice session reports its progress to
 * handleSessionEvent.
 */
export function createTakeRecorder<Mode>(ports: TakeRecorderPorts<Mode>): TakeRecorder<Mode> {
  let on = false;
  let mode: Mode | null = null;
  // The mode is being turned on by a press: the button waits for the first recording to be ready.
  let turningOn = false;
  // A recording is ready for the next take (its microphone, camera and draft), or is being made ready.
  let prepared = false;
  let preparing: Promise<boolean> | null = null;
  // The take of the latest pass; an earlier one still starting is followed by its own run only.
  let take: TakeInProgress | null = null;
  let latestStart: Promise<void> | null = null;
  let endings = 0;
  const pendingEnds = new Set<Promise<void>>();
  let shownState: RecordingButtonState = 'idle';
  let shownBusy = false;

  const buttonState = (): RecordingButtonState => {
    if (take?.stage === 'recording') {
      return 'take-recording';
    }
    return on && !turningOn ? 'on' : 'idle';
  };

  // A recording still being made ready after the mode went off is only released once ready; no press may take it.
  const releasingStale = () => preparing !== null && !on && !turningOn;

  // Tells the view what changed. While a take ends the button keeps what it showed until the end has settled.
  const refresh = () => {
    const busy = turningOn || endings > 0 || (take !== null && take.stage !== 'recording') || releasingStale();
    if (busy !== shownBusy) {
      shownBusy = busy;
      ports.view.setRecordingBusy(busy);
    }
    const next = buttonState();
    if (endings === 0 && next !== shownState) {
      shownState = next;
      ports.view.setRecordingState(next);
    }
  };

  const drop = (which: TakeInProgress) => {
    if (take === which) {
      take = null;
    }
  };

  // A recording that could not be made ready turns the mode off and says why, once, whoever was waiting for it.
  const ensurePrepared = (): Promise<boolean> => {
    if (prepared) {
      return Promise.resolve(true);
    }
    if (preparing) {
      return preparing;
    }
    const chosen = mode as Mode;
    const run = (async () => {
      try {
        await ports.prepare(chosen);
      } catch (error) {
        preparing = null;
        on = false;
        turningOn = false;
        refresh();
        ports.view.showRecordingStartFailure(error);
        return false;
      }
      if (!on) {
        try {
          await ports.release();
        } finally {
          preparing = null;
          refresh();
        }
        return false;
      }
      preparing = null;
      prepared = true;
      return true;
    })();
    preparing = run;
    return run;
  };

  const releasePrepared = (): Promise<void> => {
    if (!prepared) {
      return Promise.resolve();
    }
    prepared = false;
    return ports.release();
  };

  const finish = (which: TakeInProgress, intent: 'save' | 'discard', reason: TakeEndReason | null): Promise<void> => {
    drop(which);
    endings += 1;
    refresh();
    let settle: () => void = () => undefined;
    const settled = new Promise<void>((resolve) => {
      settle = resolve;
    });
    pendingEnds.add(settled);
    return (async () => {
      let result: 'write-failed' | void;
      try {
        result = await ports.end(intent);
      } finally {
        endings -= 1;
        pendingEnds.delete(settled);
        settle();
        refresh();
      }
      if (intent === 'save' && result === 'write-failed') {
        // A take that could not be stored turns the mode off before the next pass starts its take: that one would
        // be lost the same way (redesign §6 "R3-1 개정: 녹음 모드").
        if (on) {
          on = false;
          refresh();
          void releasePrepared().catch(() => undefined);
        }
        ports.view.setPracticeMessage(ports.notSavedMessage('write-failed'));
      }
      if (intent === 'discard' && reason !== null && !SILENT_REASONS.includes(reason)) {
        ports.view.setPracticeMessage(ports.notSavedMessage(reason));
      }
    })();
  };

  // Settles once no take is being saved or deleted (an end that fails counts as settled: its caller hears of it).
  const waitForEnding = async () => {
    while (pendingEnds.size > 0) {
      await Promise.all(pendingEnds);
    }
  };

  const discardTake = (reason: TakeEndReason): Promise<void> => {
    const current = take;
    if (!current) {
      return Promise.resolve();
    }
    if (current.stage === 'recording') {
      return finish(current, 'discard', reason);
    }
    current.pendingDiscard ??= reason;
    return Promise.resolve();
  };

  const startTake = (pass: number): Promise<void> => {
    const previous = take;
    // A pass that starts while an earlier take still records ends that take: it did not reach the end of its pass.
    if (previous?.stage === 'recording') {
      void finish(previous, 'discard', 'pass-too-short').catch(() => undefined);
    }
    const current: TakeInProgress = { pass, stage: 'waiting', playbackStarted: false, pendingDiscard: null };
    const before = latestStart;
    take = current;
    const releaseHold = ports.holdPass();
    refresh();
    const giveUp = () => {
      drop(current);
      releaseHold();
      refresh();
    };
    const run = (async () => {
      try {
        if (before) {
          await before.catch(() => undefined);
        }
        await waitForEnding();
        if (current.pendingDiscard !== null || !on || take !== current) {
          giveUp();
          return;
        }
        const ready = await ensurePrepared();
        if (!ready || current.pendingDiscard !== null || !on || take !== current) {
          giveUp();
          return;
        }
        current.stage = 'starting';
        prepared = false;
        let started: 'started' | 'too-slow' | boolean;
        try {
          started = await ports.begin();
        } catch (error) {
          drop(current);
          on = false;
          releaseHold();
          refresh();
          ports.view.showRecordingStartFailure(error);
          return;
        }
        releaseHold();
        if (!started) {
          drop(current);
          on = false;
          refresh();
          return;
        }
        if (current.pendingDiscard !== null) {
          await finish(current, 'discard', current.pendingDiscard);
          return;
        }
        if (started === 'too-slow') {
          await finish(current, 'discard', 'start-too-slow');
          return;
        }
        if (take !== current) {
          await finish(current, 'discard', null);
          return;
        }
        current.stage = 'recording';
        refresh();
      } finally {
        releaseHold();
      }
    })();
    latestStart = run;
    return run;
  };

  // During a rest the next take's recording is made ready, so the next pass need not wait for it.
  const prepareAhead = async (): Promise<void> => {
    if (!on || turningOn || take !== null || prepared) {
      return;
    }
    await ensurePrepared();
  };

  const endPass = async (last: boolean): Promise<void> => {
    const current = take;
    if (current?.stage === 'recording' && current.playbackStarted) {
      await finish(current, 'save', null);
    } else if (current) {
      await discardTake('pass-too-short');
    }
    await waitForEnding();
    if (last) {
      ports.showResult();
      return;
    }
    await prepareAhead();
  };

  const interrupt = async (reason: TakeEndReason, byStudent: boolean): Promise<void> => {
    await discardTake(reason);
    if (byStudent) {
      await waitForEnding();
      ports.showResult();
    }
  };

  const passPlaybackStarted = (pass: number) => {
    const current = take;
    if (current && current.stage !== 'waiting' && current.pass === pass && !current.playbackStarted) {
      current.playbackStarted = true;
      ports.passStarted();
    }
  };

  const turnOn = async (chosen: Mode): Promise<RecordingButtonState> => {
    on = true;
    mode = chosen;
    turningOn = true;
    refresh();
    let ready: boolean;
    try {
      ready = await ensurePrepared();
    } finally {
      if (turningOn) {
        turningOn = false;
        refresh();
      }
    }
    // A pass that was decided while the mode was being turned on is recorded from its start already.
    if (ready && on && take === null) {
      ports.restartPassIfPlaying();
    }
    return buttonState();
  };

  const turnOff = async (): Promise<RecordingButtonState> => {
    on = false;
    const tasks: Array<Promise<void>> = [];
    const current = take;
    if (current?.stage === 'recording') {
      tasks.push(finish(current, 'discard', 'record-button'));
    }
    refresh();
    tasks.push(releasePrepared());
    await Promise.all(tasks);
    return buttonState();
  };

  return {
    get state() {
      if (endings > 0) {
        return 'ending';
      }
      if (take) {
        return take.stage === 'recording' ? 'recording' : 'starting';
      }
      if (preparing) {
        return 'preparing';
      }
      return on ? 'on' : 'idle';
    },
    get isOn() {
      return on;
    },
    press(chosen) {
      if (turningOn || endings > 0 || (take !== null && take.stage !== 'recording') || releasingStale()) {
        return Promise.resolve(buttonState());
      }
      return on ? turnOff() : turnOn(chosen);
    },
    handleSessionEvent(event) {
      switch (event.type) {
        case 'play':
          return on ? startTake(event.pass) : Promise.resolve();
        case 'playback-started':
          passPlaybackStarted(event.pass);
          return Promise.resolve();
        case 'rest':
          return endPass(false);
        case 'complete':
          return endPass(true);
        case 'paused':
          return interrupt('paused', true);
        case 'playback-backgrounded':
          return interrupt('backgrounded', false);
        case 'playback-interrupted':
          return interrupt('interrupted', false);
        case 'playback-failed':
          return interrupt('playback-failed', false);
        default:
          return Promise.resolve();
      }
    },
    async abort(reason) {
      on = false;
      const tasks: Array<Promise<void>> = [discardTake(reason), waitForEnding()];
      refresh();
      tasks.push(releasePrepared());
      await Promise.all(tasks);
    }
  };
}
