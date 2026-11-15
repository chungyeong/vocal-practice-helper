import type { PracticeProgressEvent } from '../app-runtime';

/** What the record button shows (redesign §6 R3-1): 'armed' waits for the next repeat and is not recording. */
export type RecordingButtonState = 'idle' | 'armed' | 'recording' | 'take-recording';

export type TakeRecorderState = 'idle' | 'preparing' | 'armed' | 'starting' | 'recording' | 'ending';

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
  /** Gets the recording ready when the button is pressed (storage, microphone, camera, draft); a rejection says why it could not. */
  prepare(mode: Mode): Promise<void>;
  /** Releases what prepare made, for a take that will not start (the waiting ended). */
  release(): Promise<void>;
  /**
   * Starts the prepared recording when the pass is decided; the pass is held until this settles. 'started' when it runs,
   * 'too-slow' when it did not run in time (the recording exists and is discarded), false when none was started, a
   * rejection when it could not start.
   */
  begin(): Promise<'started' | 'too-slow' | boolean>;
  /**
   * Ends the recording, saving it or deleting it. A save that a failed storage write cut short has deleted the take's
   * pieces and answers 'write-failed'.
   */
  end(intent: 'save' | 'discard'): Promise<'write-failed' | void>;
  /** The take's pass has started playing (called once, also while the recording is still starting). */
  passStarted(): void;
  /**
   * A take is being saved at the end of its pass: the practice pauses at the rest after it, so no next pass starts
   * under the result (redesign §6 R3-2). Called while the recorder is already ending, before the save starts, and
   * never for a take that is discarded.
   */
  holdPractice(): void;
  /** The line that tells why a discarded take was not saved. */
  notSavedMessage(reason: TakeEndReason): string;
  view: {
    setRecordingState(state: RecordingButtonState): void;
    /** The record button cannot be pressed while the recording starts or ends. */
    setRecordingBusy(busy: boolean): void;
    setPracticeMessage(message: string): void;
    showRecordingStartFailure(error: unknown): void;
  };
}

export interface TakeRecorder<Mode> {
  readonly state: TakeRecorderState;
  /** The record button of a song take: prepares and arms, disarms, or discards the take being recorded. */
  press(mode: Mode): Promise<RecordingButtonState>;
  /** The practice's progress events; resolves when the work they started has settled. */
  handleSessionEvent(event: PracticeProgressEvent): Promise<void>;
  /** Ends whatever the recorder holds without saving it: an arming is released, a take is discarded. */
  abort(reason: TakeEndReason): Promise<void>;
}

interface TakeInProgress {
  pass: number;
  playbackStarted: boolean;
  pendingDiscard: TakeEndReason | null;
}

const SILENT_REASONS: readonly TakeEndReason[] = ['left'];

/**
 * Records the next repeat of the practice as one take (redesign §6 R3-1): a press arms it, the pass that is decided
 * next starts the recording, and the end of that pass saves it. A take that cannot reach the end of its pass is
 * deleted. The practice session reports its progress to handleSessionEvent.
 */
export function createTakeRecorder<Mode>(ports: TakeRecorderPorts<Mode>): TakeRecorder<Mode> {
  let state: TakeRecorderState = 'idle';
  let take: TakeInProgress | null = null;
  let ending: Promise<void> | null = null;
  // The waiting was ended while the recording was still being prepared: it is released when it is ready.
  let prepareAborted = false;

  const setState = (next: TakeRecorderState) => {
    const isBusy = (value: TakeRecorderState) => value === 'preparing' || value === 'starting' || value === 'ending';
    const wasBusy = isBusy(state);
    const busy = isBusy(next);
    state = next;
    if (wasBusy !== busy) {
      ports.view.setRecordingBusy(busy);
    }
  };

  // The waiting ends at once on the screen; what was prepared is released after it.
  const disarm = (): Promise<void> => {
    setState('idle');
    ports.view.setRecordingState('idle');
    return ports.release();
  };

  const prepare = async (mode: Mode): Promise<RecordingButtonState> => {
    prepareAborted = false;
    setState('preparing');
    try {
      await ports.prepare(mode);
    } catch (error) {
      setState('idle');
      ports.view.showRecordingStartFailure(error);
      return 'idle';
    }
    if (prepareAborted) {
      prepareAborted = false;
      setState('idle');
      await ports.release();
      return 'idle';
    }
    setState('armed');
    ports.view.setRecordingState('armed');
    return 'armed';
  };

  const finish = (intent: 'save' | 'discard', reason: TakeEndReason | null): Promise<void> => {
    setState('ending');
    take = null;
    // The pause this causes reaches the recorder while it is ending, which ignores it.
    if (intent === 'save') {
      ports.holdPractice();
    }
    ending = (async () => {
      let result: 'write-failed' | void;
      try {
        result = await ports.end(intent);
      } finally {
        setState('idle');
        ending = null;
        ports.view.setRecordingState('idle');
      }
      if (intent === 'save' && result === 'write-failed') {
        ports.view.setPracticeMessage(ports.notSavedMessage('write-failed'));
      }
      if (intent === 'discard' && reason !== null && !SILENT_REASONS.includes(reason)) {
        ports.view.setPracticeMessage(ports.notSavedMessage(reason));
      }
    })();
    return ending;
  };

  const startTake = async (pass: number): Promise<void> => {
    const current: TakeInProgress = { pass, playbackStarted: false, pendingDiscard: null };
    take = current;
    setState('starting');
    let started: 'started' | 'too-slow' | boolean;
    try {
      started = await ports.begin();
    } catch (error) {
      take = null;
      setState('idle');
      ports.view.setRecordingState('idle');
      ports.view.showRecordingStartFailure(error);
      return;
    }
    if (!started) {
      take = null;
      setState('idle');
      ports.view.setRecordingState('idle');
      return;
    }
    if (current.pendingDiscard !== null) {
      await finish('discard', current.pendingDiscard);
      return;
    }
    if (started === 'too-slow') {
      await finish('discard', 'start-too-slow');
      return;
    }
    setState('recording');
    ports.view.setRecordingState('take-recording');
  };

  // A take that is starting is ended once its recording exists, so nothing is left half started.
  const discardTake = (reason: TakeEndReason): Promise<void> => {
    if (state === 'starting' && take) {
      take.pendingDiscard ??= reason;
      return Promise.resolve();
    }
    if (state === 'recording') {
      return finish('discard', reason);
    }
    return ending ?? Promise.resolve();
  };

  const endPass = (): Promise<void> => {
    if (state === 'recording' && take?.playbackStarted) {
      return finish('save', null);
    }
    return discardTake('pass-too-short');
  };

  const interrupt = (reason: TakeEndReason): Promise<void> => {
    if (state === 'preparing') {
      return Promise.resolve();
    }
    if (state === 'armed') {
      return reason === 'playback-failed' ? disarm() : Promise.resolve();
    }
    return discardTake(reason);
  };

  const passPlaybackStarted = (pass: number) => {
    if ((state === 'starting' || state === 'recording') && take && take.pass === pass && !take.playbackStarted) {
      take.playbackStarted = true;
      ports.passStarted();
    }
  };

  return {
    get state() {
      return state;
    },
    async press(mode) {
      switch (state) {
        case 'idle':
          return prepare(mode);
        case 'preparing':
          return 'idle';
        case 'armed':
          await disarm();
          return 'idle';
        case 'starting':
          return 'armed';
        case 'recording':
          await finish('discard', 'record-button');
          return 'idle';
        case 'ending':
          return 'take-recording';
      }
    },
    handleSessionEvent(event) {
      switch (event.type) {
        case 'play':
          return state === 'armed' ? startTake(event.pass) : Promise.resolve();
        case 'playback-started':
          passPlaybackStarted(event.pass);
          return Promise.resolve();
        case 'rest':
        case 'complete':
          return endPass();
        case 'paused':
          return interrupt('paused');
        case 'playback-backgrounded':
          return interrupt('backgrounded');
        case 'playback-interrupted':
          return interrupt('interrupted');
        case 'playback-failed':
          return interrupt('playback-failed');
        default:
          return Promise.resolve();
      }
    },
    abort(reason) {
      if (state === 'preparing') {
        prepareAborted = true;
        return Promise.resolve();
      }
      if (state === 'armed') {
        return disarm();
      }
      return discardTake(reason);
    }
  };
}
