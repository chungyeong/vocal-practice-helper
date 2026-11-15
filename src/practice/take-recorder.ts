import type { PracticeProgressEvent } from '../app-runtime';

/** What the record button shows (redesign §6 R3-1): 'armed' waits for the next repeat and is not recording. */
export type RecordingButtonState = 'idle' | 'armed' | 'recording' | 'take-recording';

export type TakeRecorderState = 'idle' | 'armed' | 'starting' | 'recording' | 'ending';

/** Why a take ended without reaching the end of its pass; every reason but 'left' and 'write-failed' tells the student. */
export type TakeEndReason =
  | 'record-button'
  | 'paused'
  | 'backgrounded'
  | 'interrupted'
  | 'playback-failed'
  | 'microphone-failed'
  | 'pass-too-short'
  | 'left'
  | 'limit'
  | 'write-failed';

export interface TakeRecorderPorts<Mode> {
  /** Starts the recording; true when it runs, false when none was started, a rejection when it could not start. */
  begin(mode: Mode): Promise<boolean>;
  /** Ends the recording, saving it or deleting it. */
  end(intent: 'save' | 'discard'): Promise<void>;
  /** The take's pass has started playing (called once, also while the recording is still starting). */
  passStarted(): void;
  notSavedMessage(): string;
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
  /** The record button of a song take: arms, disarms, or discards the take being recorded. */
  press(mode: Mode): Promise<RecordingButtonState>;
  /** The practice's progress events; resolves when the work they started has settled. */
  handleSessionEvent(event: PracticeProgressEvent): Promise<void>;
  /** Ends whatever the recorder holds without saving it: an arming is released, a take is discarded. */
  abort(reason: TakeEndReason): Promise<void>;
  /** Releases an arming without a notice; a take being recorded is not touched (use abort). */
  reset(): void;
}

interface TakeInProgress {
  pass: number;
  playbackStarted: boolean;
  pendingDiscard: TakeEndReason | null;
}

const SILENT_REASONS: readonly TakeEndReason[] = ['left', 'write-failed'];

/**
 * Records the next repeat of the practice as one take (redesign §6 R3-1): a press arms it, the pass that is decided
 * next starts the recording, and the end of that pass saves it. A take that cannot reach the end of its pass is
 * deleted. The practice session reports its progress to handleSessionEvent.
 */
export function createTakeRecorder<Mode>(ports: TakeRecorderPorts<Mode>): TakeRecorder<Mode> {
  let state: TakeRecorderState = 'idle';
  let armedMode: Mode | null = null;
  let take: TakeInProgress | null = null;
  let ending: Promise<void> | null = null;

  const setState = (next: TakeRecorderState) => {
    const wasBusy = state === 'starting' || state === 'ending';
    const busy = next === 'starting' || next === 'ending';
    state = next;
    if (wasBusy !== busy) {
      ports.view.setRecordingBusy(busy);
    }
  };

  const disarm = () => {
    armedMode = null;
    setState('idle');
    ports.view.setRecordingState('idle');
  };

  const finish = (intent: 'save' | 'discard', reason: TakeEndReason | null): Promise<void> => {
    setState('ending');
    take = null;
    ending = (async () => {
      try {
        await ports.end(intent);
      } finally {
        setState('idle');
        ending = null;
        ports.view.setRecordingState('idle');
      }
      if (intent === 'discard' && reason !== null && !SILENT_REASONS.includes(reason)) {
        ports.view.setPracticeMessage(ports.notSavedMessage());
      }
    })();
    return ending;
  };

  const startTake = async (mode: Mode, pass: number): Promise<void> => {
    const current: TakeInProgress = { pass, playbackStarted: false, pendingDiscard: null };
    take = current;
    setState('starting');
    let started: boolean;
    try {
      started = await ports.begin(mode);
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
    if (state === 'armed') {
      if (reason === 'playback-failed') {
        disarm();
      }
      return Promise.resolve();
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
          armedMode = mode;
          setState('armed');
          return 'armed';
        case 'armed':
          disarm();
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
          return state === 'armed' && armedMode !== null ? startTake(armedMode, event.pass) : Promise.resolve();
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
      if (state === 'armed') {
        disarm();
        return Promise.resolve();
      }
      return discardTake(reason);
    },
    reset() {
      if (state === 'armed') {
        disarm();
      }
    }
  };
}
