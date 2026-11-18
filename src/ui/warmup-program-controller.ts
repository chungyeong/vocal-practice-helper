import type { DetectedPitch, PitchTarget } from '../audio/pitch';
import { createNoteHoldTracker, frameOfPitch, summarizeStage, type RangeTest } from '../practice/range-test';
import {
  HOBBY_8,
  appendRecord,
  comfortOf,
  nextTonicOf,
  noteSecOf,
  planProgram,
  raiseCap,
  remainingSec,
  stopHere as capAfterStopHere,
  type Comfort,
  type KeyPlan,
  type Position,
  type ProgramPlan,
  type StepId,
  type WarmupCap,
  type WarmupProgramState
} from '../practice/warmup-program';

// redesign-2026-11.md §6 "R4 구현 기준" and its detail decisions 1-2: the session of the warm-up program S9. The call
// plays through the audio engine, the response window follows the real end of that audio, the microphone is on only
// while a pattern step runs, and the cap is decided and stored when a key ends.

export type WarmupProgramPhase =
  | 'start'
  | 'loading'
  | 'breathing'
  | 'call'
  | 'response'
  | 'rest'
  | 'paused'
  | 'confirm-quit'
  | 'mic-denied'
  | 'mic-failed'
  | 'audio-failed'
  | 'finished';

export type WarmupProgramMessage = 'none' | 'save-failed' | 'skipped-step';

/** A frame of the response window with the note it is judged against. */
export type ProgramFrame = DetectedPitch & { target: PitchTarget };

export interface WarmupProgramViewState {
  open: boolean;
  phase: WarmupProgramPhase;
  /** Changes whenever the phase does, so the screen drops the verdict of the one before. */
  epoch: number;
  planSteps: ReadonlyArray<{ id: StepId; skipped: boolean }>;
  comfort: Comfort;
  /** A range was measured; false while the default range is used. */
  measured: boolean;
  stepIndex: number;
  keyIndex: number;
  keyCount: number;
  keyDirection: 'up' | 'down' | null;
  keyNext: 'up' | 'down' | 'step-end' | null;
  /** The tonic of the key that comes next, also across a step end; null after the last one. */
  nextTonic: number | null;
  /** The notes of the key now: the call is these, the response is these again. */
  keyNotes: readonly number[];
  /** The note of the pattern that is heard (call) or to be sung (response) now, and how far the pattern is; null otherwise. */
  noteClock: { index: number; progress: number } | null;
  remainingSec: number;
  breathing: { cycle: number; cycles: number; inhale: boolean } | null;
  judging: boolean;
  canStopHere: boolean;
  cap: WarmupCap | null;
  message: WarmupProgramMessage;
  finished: { highestMidi: number | null; capChange: { from: number; to: number } | null } | null;
}

export interface WarmupProgramControllerDeps {
  now(): number;
  setTimer(callback: () => void, delayMs: number): number;
  clearTimer(id: number): void;
  /** Loads the sounds of the notes ahead; rejects when they cannot be loaded. */
  preloadNotes(midis: number[]): Promise<void>;
  /**
   * Plays the call. Answers when the first note is heard and when the last one ends (`performance.now()` ms), or null
   * when it was stopped first. `onInterrupted` reports that the sound stopped by itself (the system, the background).
   */
  playNotes(
    notes: Array<{ midi: number; startSec: number; durationSec: number }>,
    onInterrupted: () => void
  ): Promise<{ startsAtMs: number; endsAtMs: number } | null>;
  stopNotes(): void;
  startMonitor(onPitch: (pitch: DetectedPitch) => void, onFailure: (error: unknown) => void): Promise<void> | void;
  /** Stops the microphone; it reports a failure of its own and does not reject. */
  stopMonitor(): Promise<void> | void;
  /** Stores the cap and the records; resolves whether they were stored. */
  save(state: WarmupProgramState): Promise<boolean>;
  isPermissionError(error: unknown): boolean;
  /** The device's calendar date, YYYY-MM-DD. */
  today(): string;
  /** A frame of the microphone: the judged frame inside the response window, null outside it. */
  onFrame?(frame: ProgramFrame | null): void;
  onChange(): void;
}

export interface WarmupProgramController {
  readonly isOpen: boolean;
  state(): WarmupProgramViewState;
  /** The program is making sound or listening: the screen stays on, and the background pauses it. */
  isRunning(): boolean;
  open(options: { tests: readonly RangeTest[]; stored: WarmupProgramState }): void;
  start(): void;
  skip(): void;
  stopHere(): void;
  pause(): void;
  backgrounded(): void;
  resume(): void;
  retry(): void;
  /** 'leave' when nothing runs (start, end), 'asked' when the question is open and everything is stopped. */
  requestQuit(): 'leave' | 'asked';
  cancelQuit(): void;
  confirmQuit(): void;
  close(): void;
  /** The frame with its target, or null when it is not inside the response window. */
  pitch(frame: DetectedPitch): ProgramFrame | null;
}

const INHALE_SEC = 4;
const EXHALE_SEC = 8;
const CYCLE_SEC = INHALE_SEC + EXHALE_SEC;
const TICK_MS = 250;

interface ResponseWindow {
  startMs: number;
  endMs: number;
  noteMs: number;
  notes: readonly number[];
}

export function createWarmupProgramController(deps: WarmupProgramControllerDeps): WarmupProgramController {
  const tracker = createNoteHoldTracker();
  let isOpen = false;
  let session = 0;
  let run = 0;
  let phase: WarmupProgramPhase = 'start';
  let epoch = 0;
  let message: WarmupProgramMessage = 'none';
  let comfort: Comfort = { low: 0, high: 0 };
  let measured = false;
  let plan: ProgramPlan = { steps: [], totalSec: 0 };
  let working: WarmupProgramState = { cap: null, history: [] };
  let lastStored: WarmupProgramState = working;
  let capAtOpen: WarmupCap | null = null;
  let stepIndex = 0;
  let keyIndex = 0;
  let highest: number | null = null;
  let responseStarted = false;
  let finished: WarmupProgramViewState['finished'] = null;
  let quitFrom: WarmupProgramPhase = 'start';
  let timers: number[] = [];
  let tick: number | null = null;
  let breathBaseSec = 0;
  let breathStartMs = 0;
  let callStartsAtMs: number | null = null;
  let responseWindow: ResponseWindow | null = null;
  let restStartMs = 0;
  let monitorOn = false;
  let monitorToken = 0;
  let sounds: Promise<void> = Promise.resolve();
  let soundsFailed = false;
  let writing: Promise<void> = Promise.resolve();
  let pendingWrites = 0;

  const changed = () => deps.onChange();
  const running = (): boolean => phase === 'breathing' || phase === 'call' || phase === 'response' || phase === 'rest';
  const currentStep = () => plan.steps[stepIndex];
  const currentKey = (): KeyPlan | undefined => currentStep()?.keys[keyIndex];

  const clearTimers = () => {
    timers.forEach((id) => deps.clearTimer(id));
    timers = [];
  };

  const later = (callback: () => void, delayMs: number) => {
    timers.push(deps.setTimer(callback, Math.max(0, delayMs)));
  };

  const tickLoop = () => {
    tick = null;
    if (isOpen && running()) {
      changed();
      tick = deps.setTimer(tickLoop, TICK_MS);
    }
  };

  const setPhase = (next: WarmupProgramPhase) => {
    if (next !== phase) {
      epoch += 1;
    }
    phase = next;
    if (running() && tick === null) {
      tick = deps.setTimer(tickLoop, TICK_MS);
    }
  };

  const stopMic = () => {
    if (!monitorOn) {
      return;
    }
    monitorOn = false;
    monitorToken += 1;
    void deps.stopMonitor();
  };

  const maxSung = (): number | null => {
    const sung = summarizeStage(tracker.best()).sung;
    return sung.length === 0 ? null : sung[sung.length - 1];
  };

  const currentHighest = (): number | null => {
    const sung = maxSung();
    return sung === null ? highest : highest === null ? sung : Math.max(highest, sung);
  };

  /** Keeps what was sung so far in the response being left and forgets the holds. */
  const fold = () => {
    highest = currentHighest();
    tracker.reset();
    responseWindow = null;
  };

  const persist = (snapshot: WarmupProgramState) => {
    const mine = session;
    pendingWrites += 1;
    writing = writing.then(async () => {
      let stored = false;
      try {
        stored = await deps.save(snapshot);
      } catch {
        stored = false;
      }
      pendingWrites -= 1;
      if (mine !== session) {
        return;
      }
      if (stored) {
        lastStored = snapshot;
        return;
      }
      if (pendingWrites === 0) {
        working = lastStored;
      }
      message = 'save-failed';
      changed();
    });
  };

  const replan = () => {
    plan = planProgram(HOBBY_8, comfort, working.cap?.midi ?? null);
  };

  const allMidis = (): number[] => [...new Set(plan.steps.flatMap((step) => step.keys.flatMap((key) => key.notes)))].sort((a, b) => a - b);

  const loadSounds = () => {
    soundsFailed = false;
    sounds = deps.preloadNotes(allMidis()).then(
      () => undefined,
      () => {
        soundsFailed = true;
      }
    );
  };

  const failMic = (error: unknown) => {
    run += 1;
    clearTimers();
    deps.stopNotes();
    stopMic();
    setPhase(deps.isPermissionError(error) ? 'mic-denied' : 'mic-failed');
    changed();
  };

  const ensureMic = async (token: number): Promise<boolean> => {
    if (monitorOn) {
      return true;
    }
    monitorToken += 1;
    const mine = monitorToken;
    monitorOn = true;
    const onPitch = (frame: DetectedPitch) => {
      if (mine === monitorToken) {
        onFrame(frame);
      }
    };
    const onFailure = (error: unknown) => {
      if (mine === monitorToken && isOpen) {
        failMic(error);
      }
    };
    try {
      await deps.startMonitor(onPitch, onFailure);
    } catch (error) {
      if (mine === monitorToken && token === run && isOpen) {
        failMic(error);
      }
      return false;
    }
    return mine === monitorToken && token === run && isOpen;
  };

  const windowFrame = (frame: DetectedPitch): ProgramFrame | null => {
    const window = responseWindow;
    if (phase !== 'response' || window === null || !(frame.timestampMs >= window.startMs && frame.timestampMs < window.endMs)) {
      return null;
    }
    const index = Math.min(window.notes.length - 1, Math.floor((frame.timestampMs - window.startMs) / window.noteMs));
    return { ...frame, target: { midi: window.notes[index], kind: 'warmup' } };
  };

  function onFrame(frame: DetectedPitch): void {
    const judged = windowFrame(frame);
    if (judged !== null) {
      tracker.push(frameOfPitch(frame));
    }
    deps.onFrame?.(judged);
  }

  const finish = () => {
    run += 1;
    clearTimers();
    deps.stopNotes();
    stopMic();
    fold();
    const to = working.cap;
    const capChange = capAtOpen !== null && to !== null && capAtOpen.midi !== to.midi ? { from: capAtOpen.midi, to: to.midi } : null;
    finished = { highestMidi: highest, capChange };
    working = appendRecord(working, { date: deps.today(), highestMidi: highest, finished: true });
    persist(working);
    setPhase('finished');
    changed();
  };

  const advanceStep = () => {
    run += 1;
    clearTimers();
    deps.stopNotes();
    fold();
    message = 'none';
    replan();
    let next = stepIndex + 1;
    let skippedAny = false;
    while (plan.steps[next]?.skipped) {
      skippedAny = true;
      next += 1;
    }
    if (next >= plan.steps.length) {
      finish();
      return;
    }
    stepIndex = next;
    keyIndex = 0;
    if (skippedAny) {
      message = 'skipped-step';
    }
    void playKey();
  };

  const nextKey = () => {
    if (keyIndex + 1 < (currentStep()?.keys.length ?? 0)) {
      keyIndex += 1;
      void playKey();
    } else {
      advanceStep();
    }
  };

  const endResponse = () => {
    const key = currentKey();
    const sungAny = summarizeStage(tracker.best()).sung.length > 0;
    fold();
    const cap = working.cap;
    if (key && cap !== null && key.top === cap.midi && sungAny) {
      const raised = raiseCap(cap, comfort.high, deps.today(), true);
      if (raised !== null) {
        working = { ...working, cap: raised };
        persist(working);
      }
    }
    restStartMs = deps.now();
    setPhase('rest');
    later(nextKey, (key?.restSec ?? 0) * 1_000);
    changed();
  };

  const startResponse = (token: number, key: KeyPlan, startsMs: number) => {
    if (token !== run) {
      return;
    }
    tracker.reset();
    responseStarted = true;
    responseWindow = { startMs: startsMs, endMs: startsMs + key.responseSec * 1_000, noteMs: noteSecOf(HOBBY_8) * 1_000, notes: key.notes };
    setPhase('response');
    later(endResponse, responseWindow.endMs - deps.now());
    changed();
  };

  async function playKey(): Promise<void> {
    run += 1;
    const token = run;
    clearTimers();
    const key = currentKey();
    if (!isOpen || !key) {
      return;
    }
    callStartsAtMs = null;
    responseWindow = null;
    tracker.reset();
    setPhase('loading');
    changed();
    await sounds;
    if (token !== run) {
      return;
    }
    if (soundsFailed) {
      setPhase('audio-failed');
      changed();
      return;
    }
    if (!(await ensureMic(token))) {
      return;
    }
    setPhase('call');
    changed();
    const noteSec = noteSecOf(HOBBY_8);
    const notes = key.notes.map((midi, index) => ({ midi, startSec: index * noteSec, durationSec: noteSec }));
    let answer: { startsAtMs: number; endsAtMs: number } | null;
    try {
      answer = await deps.playNotes(notes, () => {
        if (token === run) {
          pause();
        }
      });
    } catch {
      if (token === run) {
        soundsFailed = true;
        setPhase('audio-failed');
        changed();
      }
      return;
    }
    if (token !== run || answer === null) {
      return;
    }
    callStartsAtMs = answer.startsAtMs;
    later(() => startResponse(token, key, answer.endsAtMs), answer.endsAtMs - deps.now());
    changed();
  }

  const startBreathing = () => {
    run += 1;
    clearTimers();
    breathStartMs = deps.now();
    setPhase('breathing');
    later(advanceStep, (HOBBY_8.breathingSec - breathBaseSec) * 1_000);
    changed();
  };

  const breathingElapsedSec = (): number => breathBaseSec + (deps.now() - breathStartMs) / 1_000;

  const continueProgram = () => {
    if (stepIndex === 0) {
      startBreathing();
    } else {
      void playKey();
    }
  };

  /** Stops the sound, the microphone and every timer of what is running; the breathing goes back to its cycle start. */
  const suspend = () => {
    if (phase === 'breathing') {
      breathBaseSec = Math.floor(breathingElapsedSec() / CYCLE_SEC) * CYCLE_SEC;
    }
    fold();
    run += 1;
    clearTimers();
    deps.stopNotes();
    stopMic();
  };

  function pause(): void {
    if (!isOpen || !(running() || phase === 'loading')) {
      return;
    }
    suspend();
    setPhase('paused');
    changed();
  }

  const position = (): Position => {
    const now = deps.now();
    if (stepIndex === 0) {
      return { step: 0, key: 0, phase: 'breathing', elapsedSec: phase === 'breathing' ? breathingElapsedSec() : breathBaseSec };
    }
    if (phase === 'response' && responseWindow !== null) {
      return { step: stepIndex, key: keyIndex, phase: 'response', elapsedSec: Math.max(0, now - responseWindow.startMs) / 1_000 };
    }
    if (phase === 'rest') {
      return { step: stepIndex, key: keyIndex, phase: 'rest', elapsedSec: Math.max(0, now - restStartMs) / 1_000 };
    }
    const elapsedSec = phase === 'call' && callStartsAtMs !== null ? Math.max(0, now - callStartsAtMs) / 1_000 : 0;
    return { step: stepIndex, key: keyIndex, phase: 'call', elapsedSec };
  };

  const noteClock = (): { index: number; progress: number } | null => {
    const key = currentKey();
    const startMs = phase === 'response' ? responseWindow?.startMs : phase === 'call' ? callStartsAtMs : null;
    if (!key || startMs === null || startMs === undefined) {
      return null;
    }
    const noteMs = noteSecOf(HOBBY_8) * 1_000;
    const elapsed = deps.now() - startMs;
    if (elapsed < 0) {
      return null;
    }
    const lengthMs = key.notes.length * noteMs;
    return { index: Math.min(key.notes.length - 1, Math.floor(elapsed / noteMs)), progress: Math.min(1, elapsed / lengthMs) };
  };

  const reset = () => {
    run += 1;
    clearTimers();
    tracker.reset();
    phase = 'start';
    epoch += 1;
    message = 'none';
    stepIndex = 0;
    keyIndex = 0;
    highest = null;
    responseStarted = false;
    finished = null;
    breathBaseSec = 0;
    callStartsAtMs = null;
    responseWindow = null;
  };

  const close = () => {
    if (!isOpen) {
      return;
    }
    deps.stopNotes();
    stopMic();
    isOpen = false;
    reset();
    changed();
  };

  const savePending = (): WarmupProgramState => appendRecord(working, { date: deps.today(), highestMidi: currentHighest(), finished: false });

  return {
    get isOpen() {
      return isOpen;
    },
    isRunning: () => isOpen && running(),
    state() {
      const key = phase === 'start' || phase === 'finished' ? undefined : currentKey();
      const remaining = phase === 'start' ? plan.totalSec : phase === 'finished' ? 0 : remainingSec(plan, position());
      const inBreathing = stepIndex === 0 && phase !== 'start' && phase !== 'finished';
      const cycles = HOBBY_8.breathingSec / CYCLE_SEC;
      const offset = phase === 'breathing' ? breathingElapsedSec() : breathBaseSec;
      const direction = key?.direction ?? null;
      return {
        open: isOpen,
        phase,
        epoch,
        planSteps: plan.steps.map((step) => ({ id: step.id, skipped: step.skipped })),
        comfort,
        measured,
        stepIndex,
        keyIndex,
        keyCount: currentStep()?.keys.length ?? 0,
        keyDirection: direction,
        keyNext: key?.next ?? null,
        nextTonic: key ? nextTonicOf(plan, stepIndex, keyIndex) : null,
        keyNotes: key?.notes ?? [],
        noteClock: noteClock(),
        remainingSec: remaining,
        breathing: inBreathing
          ? { cycle: Math.min(cycles, Math.floor(offset / CYCLE_SEC) + 1), cycles, inhale: offset % CYCLE_SEC < INHALE_SEC }
          : null,
        judging: phase === 'response',
        canStopHere: direction === 'up' && (phase === 'call' || phase === 'response' || phase === 'rest'),
        cap: working.cap,
        message,
        finished
      };
    },
    open({ tests, stored }) {
      reset();
      session += 1;
      isOpen = true;
      const found = comfortOf(tests);
      comfort = found.comfort;
      measured = found.measured;
      working = stored;
      lastStored = stored;
      capAtOpen = stored.cap;
      pendingWrites = 0;
      soundsFailed = false;
      sounds = Promise.resolve();
      replan();
      changed();
    },
    start() {
      if (!isOpen || phase !== 'start') {
        return;
      }
      loadSounds();
      breathBaseSec = 0;
      startBreathing();
    },
    skip() {
      const skippable = phase === 'loading' || running() || phase === 'mic-denied' || phase === 'mic-failed' || phase === 'audio-failed';
      if (!isOpen || !skippable) {
        return;
      }
      advanceStep();
    },
    stopHere() {
      const key = currentKey();
      if (!isOpen || !key || key.direction !== 'up' || !(phase === 'call' || phase === 'response' || phase === 'rest')) {
        return;
      }
      const cap = capAfterStopHere(working.cap, key.top, deps.today());
      if (cap !== working.cap) {
        working = { ...working, cap };
        persist(working);
      }
      advanceStep();
    },
    pause,
    backgrounded: pause,
    resume() {
      if (isOpen && phase === 'paused') {
        continueProgram();
      }
    },
    retry() {
      if (!isOpen || !(phase === 'mic-denied' || phase === 'mic-failed' || phase === 'audio-failed')) {
        return;
      }
      if (phase === 'audio-failed') {
        loadSounds();
      }
      continueProgram();
    },
    requestQuit() {
      if (!isOpen || phase === 'start' || phase === 'finished') {
        return 'leave';
      }
      if (phase !== 'confirm-quit') {
        quitFrom = phase;
        suspend();
        setPhase('confirm-quit');
        changed();
      }
      return 'asked';
    },
    cancelQuit() {
      if (!isOpen || phase !== 'confirm-quit') {
        return;
      }
      if (quitFrom === 'paused') {
        setPhase('paused');
        changed();
      } else {
        continueProgram();
      }
    },
    confirmQuit() {
      if (!isOpen || phase !== 'confirm-quit') {
        return;
      }
      if (responseStarted) {
        persist(savePending());
      }
      close();
    },
    close,
    pitch: windowFrame
  };
}
