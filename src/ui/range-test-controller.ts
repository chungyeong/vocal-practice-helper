import type { DetectedPitch } from '../audio/pitch';
import {
  buildRangeTest,
  createNoteHoldTracker,
  frameOfPitch,
  summarizeStage,
  type NoteHold,
  type RangeTest,
  type StageSummary
} from '../practice/range-test';

// redesign-2026-11.md §6 R3-4 "음역 찾기": the two stages of the range test S10, the notes they record and the save.

/** Where the ladder is centred before a voice is heard: A3 for the low stage, A4 for the high stage. */
const DEFAULT_CENTER: Record<1 | 2, number> = { 1: 57, 2: 69 };

export type RangeTestPhase = 'requesting' | 'listening' | 'paused' | 'denied' | 'failed' | 'saving' | 'result';
export type RangeTestMessage = 'none' | 'no-notes' | 'inverted' | 'save-failed';

export interface RangeTestState {
  open: boolean;
  stage: 1 | 2;
  phase: RangeTestPhase;
  /** The note being held now, or null when there is no voice. */
  current: NoteHold | null;
  /** The note the ladder is centred on: the last note heard, before any the edge of the last range or A3/A4. */
  center: number;
  /** The notes of the stage that is on screen. */
  summary: StageSummary;
  /** The low stage once the high stage has begun. */
  low: StageSummary | null;
  message: RangeTestMessage;
  /** The range that was saved, in the result phase. */
  saved: RangeTest | null;
}

export interface RangeTestControllerDeps {
  now(): number;
  /** Starts the microphone and the live pitch; the controller's own sink gets every frame. */
  startMonitor(onPitch: (pitch: DetectedPitch) => void, onFailure: (error: unknown) => void): Promise<void> | void;
  /** Stops the microphone; it reports a failure of its own and does not reject. */
  stopMonitor(): Promise<void> | void;
  /** Stores the new range; resolves whether it was stored. */
  save(test: RangeTest): Promise<boolean>;
  isPermissionError(error: unknown): boolean;
  /** Called after every change of the state. */
  onChange(): void;
}

export interface RangeTestController {
  readonly isOpen: boolean;
  state(): RangeTestState;
  /**
   * Opens at stage 1; `previous` is the range found last time, for the ladder before a voice is heard. Opened while the
   * app is in the background (`inBackground`) the microphone stays off and the test waits paused for the resume.
   */
  open(previous: RangeTest | null, inBackground?: boolean): void;
  /** The button "여기까지가 편해요": stage 1 goes on to stage 2, stage 2 saves. */
  next(): void;
  /** The button "이어서 하기" after the app was in the background. */
  resume(): void;
  /** The retry of a refused or failed microphone. */
  retryMicrophone(): void;
  /** The app went to the background: measuring stops, what was recorded stays. */
  backgrounded(): void;
  /** Closes at any stage without saving; the microphone stops. */
  close(): void;
}

const EMPTY: StageSummary = { sung: [], comfortable: [], lowestComfortable: null, highestComfortable: null, highestSung: null };

export function createRangeTestController(deps: RangeTestControllerDeps): RangeTestController {
  const tracker = createNoteHoldTracker();
  let isOpen = false;
  let stage: 1 | 2 = 1;
  let phase: RangeTestPhase = 'requesting';
  let message: RangeTestMessage = 'none';
  let previous: RangeTest | null = null;
  let low: StageSummary | null = null;
  let center = DEFAULT_CENTER[1];
  let saved: RangeTest | null = null;
  let attempt = 0;
  let monitorOn = false;
  let backgroundedWhileSaving = false;
  /** How the microphone failed while the range was being saved, to tell it if the save is not stored. */
  let failedWhileSaving: 'denied' | 'failed' | null = null;

  const initialCenter = (forStage: 1 | 2): number => (forStage === 1 ? previous?.comfortLow : previous?.comfortHigh) ?? DEFAULT_CENTER[forStage];

  const changed = () => deps.onChange();

  const stopMonitor = () => {
    if (!monitorOn) {
      return;
    }
    monitorOn = false;
    void deps.stopMonitor();
  };

  const fail = (error: unknown) => {
    const failure = deps.isPermissionError(error) ? 'denied' : 'failed';
    tracker.interrupt();
    stopMonitor();
    if (phase === 'saving') {
      // The save settles on its own: a stored range shows the result and one that is not says the microphone failed too.
      failedWhileSaving = failure;
      return;
    }
    phase = failure;
    changed();
  };

  const startMonitor = () => {
    const mine = ++attempt;
    phase = 'requesting';
    monitorOn = true;
    changed();
    const onPitch = (pitch: DetectedPitch) => {
      if (mine !== attempt || (phase !== 'requesting' && phase !== 'listening')) {
        return;
      }
      tracker.push(frameOfPitch(pitch));
      const heard = tracker.current();
      if (heard !== null) {
        center = heard.midi;
        if (message === 'no-notes' || message === 'inverted') {
          message = 'none';
        }
      }
      changed();
    };
    const onFailure = (error: unknown) => {
      if (mine === attempt && isOpen) {
        fail(error);
      }
    };
    let starting: Promise<void> | void;
    try {
      starting = deps.startMonitor(onPitch, onFailure);
    } catch (error) {
      onFailure(error);
      return;
    }
    void Promise.resolve(starting).then(
      () => {
        if (mine === attempt && isOpen && phase === 'requesting') {
          phase = 'listening';
          changed();
        }
      },
      onFailure
    );
  };

  const restartStage = () => {
    tracker.reset();
    center = initialCenter(stage);
  };

  const save = (test: RangeTest) => {
    phase = 'saving';
    backgroundedWhileSaving = false;
    failedWhileSaving = null;
    changed();
    void deps.save(test).then(
      (stored) => settleSave(test, stored),
      () => settleSave(test, false)
    );
  };

  const settleSave = (test: RangeTest, stored: boolean) => {
    if (!isOpen || phase !== 'saving') {
      return;
    }
    if (stored) {
      saved = test;
      phase = 'result';
      attempt += 1;
      stopMonitor();
    } else {
      message = 'save-failed';
      phase = backgroundedWhileSaving ? 'paused' : failedWhileSaving ?? 'listening';
    }
    changed();
  };

  const advance = () => {
    const summary = summarizeStage(tracker.best());
    if (summary.lowestComfortable === null) {
      message = 'no-notes';
      changed();
      return;
    }
    low = summary;
    stage = 2;
    message = 'none';
    restartStage();
    changed();
  };

  const finish = () => {
    const result = buildRangeTest(low ?? EMPTY, summarizeStage(tracker.best()), deps.now());
    if (result.kind === 'ok') {
      message = 'none';
      save(result.test);
      return;
    }
    message = result.kind === 'inverted' ? 'inverted' : 'no-notes';
    if (result.kind === 'inverted') {
      restartStage();
    }
    changed();
  };

  return {
    get isOpen() {
      return isOpen;
    },
    state() {
      return {
        open: isOpen,
        stage,
        phase,
        current: phase === 'listening' || phase === 'requesting' ? tracker.current() : null,
        center,
        summary: summarizeStage(tracker.best()),
        low,
        message,
        saved
      };
    },
    open(lastRange, inBackground = false) {
      isOpen = true;
      previous = lastRange;
      stage = 1;
      message = 'none';
      low = null;
      saved = null;
      backgroundedWhileSaving = false;
      tracker.reset();
      center = initialCenter(1);
      failedWhileSaving = null;
      if (inBackground) {
        phase = 'paused';
        changed();
        return;
      }
      startMonitor();
    },
    next() {
      if (!isOpen || phase !== 'listening') {
        return;
      }
      if (stage === 1) {
        advance();
      } else {
        finish();
      }
    },
    resume() {
      if (isOpen && phase === 'paused') {
        startMonitor();
      }
    },
    retryMicrophone() {
      if (isOpen && (phase === 'denied' || phase === 'failed')) {
        startMonitor();
      }
    },
    backgrounded() {
      if (!isOpen) {
        return;
      }
      if (phase === 'saving') {
        // The save settles on its own; the microphone does not stay on in the background.
        backgroundedWhileSaving = true;
        attempt += 1;
        tracker.interrupt();
        stopMonitor();
        return;
      }
      if (phase === 'requesting' || phase === 'listening') {
        attempt += 1;
        tracker.interrupt();
        stopMonitor();
        phase = 'paused';
        changed();
      }
    },
    close() {
      if (!isOpen) {
        return;
      }
      isOpen = false;
      attempt += 1;
      tracker.reset();
      stopMonitor();
      changed();
    }
  };
}
