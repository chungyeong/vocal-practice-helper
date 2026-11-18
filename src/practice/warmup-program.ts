import { currentRangeTest, type RangeTest } from './range-test';

// redesign-2026-11.md §6 "R4 구현 기준" and its detail decisions: the warm-up program of S9, its key schedule, the
// safety cap and the records. Pure: no clock, no audio, no DOM.

export type StepId = 'breathing' | 'lip-trill' | 'humming' | 'siren' | 'five-tone' | 'cooldown';

export interface StepDef {
  id: StepId;
  /** 'updown' goes up by semitones and comes back down; 'cooldown' goes down from the start key. */
  kind: 'breathing' | 'updown' | 'cooldown';
  /** The pattern as major-scale degrees (8 is the octave); empty for the breathing. */
  degrees: readonly number[];
}

export interface WarmupProgram {
  id: 'hobby-8';
  bpm: number;
  /** Rests after the response of a key, in beats. */
  restBeats: number;
  /** Keys that go up in an up-and-down step. */
  maxUpKeys: number;
  cooldownKeys: number;
  breathingSec: number;
  steps: readonly StepDef[];
}

export const HOBBY_8: WarmupProgram = {
  id: 'hobby-8',
  bpm: 80,
  restBeats: 1,
  maxUpKeys: 6,
  cooldownKeys: 3,
  breathingSec: 60,
  steps: [
    { id: 'breathing', kind: 'breathing', degrees: [] },
    { id: 'lip-trill', kind: 'updown', degrees: [5, 4, 3, 2, 1] },
    { id: 'humming', kind: 'updown', degrees: [1, 3, 5, 3, 1] },
    { id: 'siren', kind: 'updown', degrees: [1, 5, 8, 5, 1] },
    { id: 'five-tone', kind: 'updown', degrees: [1, 2, 3, 4, 5, 4, 3, 2, 1] },
    { id: 'cooldown', kind: 'cooldown', degrees: [5, 4, 3, 2, 1] }
  ]
};

/** The note length of the program: one beat. */
export function noteSecOf(program: WarmupProgram): number {
  return 60 / program.bpm;
}

const DEGREE_SEMITONES = [0, 2, 4, 5, 7, 9, 11, 12] as const;

export function degreeSemitones(degree: number): number {
  const semitones = DEGREE_SEMITONES[degree - 1];
  if (semitones === undefined) {
    throw new RangeError(`A scale degree is 1 to 8, not ${degree}.`);
  }
  return semitones;
}

export function patternNotes(step: StepDef, tonic: number): number[] {
  return step.degrees.map((degree) => tonic + degreeSemitones(degree));
}

/** How far the highest note of the pattern is above its tonic. */
export function patternTop(step: StepDef): number {
  return Math.max(...step.degrees.map(degreeSemitones));
}

export interface Comfort {
  low: number;
  high: number;
}

/** The comfortable range used while none was measured: C3 to D4 (the siren's octave has to fit). */
export const DEFAULT_COMFORT: Comfort = { low: 48, high: 62 };

export function comfortOf(tests: readonly RangeTest[]): { comfort: Comfort; measured: boolean } {
  const current = currentRangeTest(tests);
  return current === null
    ? { comfort: DEFAULT_COMFORT, measured: false }
    : { comfort: { low: current.comfortLow, high: current.comfortHigh }, measured: true };
}

/** T: the highest note a pattern may reach, the comfortable top minus a semitone or the own limit when that is lower. */
export function upperLimit(comfortHigh: number, cap: number | null): number {
  return Math.min(comfortHigh - 1, cap ?? Number.POSITIVE_INFINITY);
}

/**
 * The tonic of the first key: the lowest note of the pattern sits 2 semitones above the comfortable low; while the
 * pattern does not fit under T it goes down a semitone at a time, never below the comfortable low. Null when it fits
 * nowhere (the step is left out).
 */
export function startTonic(step: StepDef, comfort: Comfort, limit: number): number | null {
  const top = patternTop(step);
  let tonic = comfort.low + 2;
  while (tonic >= comfort.low && tonic + top > limit) {
    tonic -= 1;
  }
  return tonic >= comfort.low ? tonic : null;
}

export interface KeyPlan {
  index: number;
  tonic: number;
  top: number;
  /** Which way this key moved from the one before it ('up' for the first key of an up-and-down step). */
  direction: 'up' | 'down';
  /** Which way the next key goes, or the end of the step. */
  next: 'up' | 'down' | 'step-end';
  notes: readonly number[];
  callSec: number;
  responseSec: number;
  restSec: number;
  /** Where the key starts inside its step. */
  offsetSec: number;
  durationSec: number;
}

export interface StepPlan {
  id: StepId;
  /** The step fits nowhere under T and is left out. */
  skipped: boolean;
  keys: readonly KeyPlan[];
  /** The keys that go up. */
  upCount: number;
  /** Where the step starts inside the program. */
  offsetSec: number;
  durationSec: number;
}

export interface ProgramPlan {
  steps: readonly StepPlan[];
  totalSec: number;
}

function tonicsOf(step: StepDef, program: WarmupProgram, comfort: Comfort, limit: number): { tonics: number[]; upCount: number } | null {
  const start = startTonic(step, comfort, limit);
  if (start === null) {
    return null;
  }
  if (step.kind === 'cooldown') {
    const tonics: number[] = [];
    for (let tonic = start; tonic >= comfort.low && tonics.length < program.cooldownKeys; tonic -= 1) {
      tonics.push(tonic);
    }
    return { tonics, upCount: 0 };
  }
  const top = patternTop(step);
  let upCount = 1;
  while (upCount < program.maxUpKeys && start + upCount + top <= limit) {
    upCount += 1;
  }
  const up = Array.from({ length: upCount }, (_, index) => start + index);
  const down = Array.from({ length: upCount - 1 }, (_, index) => start + upCount - 2 - index);
  return { tonics: [...up, ...down], upCount };
}

function keysOf(step: StepDef, program: WarmupProgram, tonics: readonly number[]): KeyPlan[] {
  const noteSec = noteSecOf(program);
  let offsetSec = 0;
  return tonics.map((tonic, index) => {
    const notes = patternNotes(step, tonic);
    const callSec = notes.length * noteSec;
    const restSec = program.restBeats * noteSec;
    const nextTonic = tonics[index + 1];
    const previous = tonics[index - 1];
    const key: KeyPlan = {
      index,
      tonic,
      top: tonic + patternTop(step),
      direction: previous !== undefined && tonic < previous ? 'down' : step.kind === 'cooldown' ? 'down' : 'up',
      next: nextTonic === undefined ? 'step-end' : nextTonic > tonic ? 'up' : 'down',
      notes,
      callSec,
      responseSec: callSec,
      restSec,
      offsetSec,
      durationSec: callSec * 2 + restSec
    };
    offsetSec += key.durationSec;
    return key;
  });
}

export function planProgram(program: WarmupProgram, comfort: Comfort, cap: number | null): ProgramPlan {
  const limit = upperLimit(comfort.high, cap);
  let offsetSec = 0;
  const steps = program.steps.map((step): StepPlan => {
    let plan: StepPlan;
    if (step.kind === 'breathing') {
      plan = { id: step.id, skipped: false, keys: [], upCount: 0, offsetSec, durationSec: program.breathingSec };
    } else {
      const found = tonicsOf(step, program, comfort, limit);
      const keys = found === null ? [] : keysOf(step, program, found.tonics);
      const durationSec = keys.reduce((sum, key) => sum + key.durationSec, 0);
      plan = { id: step.id, skipped: found === null, keys, upCount: found?.upCount ?? 0, offsetSec, durationSec };
    }
    offsetSec += plan.durationSec;
    return plan;
  });
  return { steps, totalSec: offsetSec };
}

export interface Position {
  step: number;
  key: number;
  phase: 'breathing' | 'call' | 'response' | 'rest';
  elapsedSec: number;
}

/** The length of everything not yet done: the rest of the phase, of the key, the keys after it and the steps after. */
export function remainingSec(plan: ProgramPlan, position: Position): number {
  const step = plan.steps[position.step];
  if (!step) {
    return 0;
  }
  const later = plan.steps.slice(position.step + 1).reduce((sum, entry) => sum + entry.durationSec, 0);
  if (position.phase === 'breathing') {
    return Math.max(0, step.durationSec - position.elapsedSec) + later;
  }
  const key = step.keys[position.key];
  if (!key) {
    return later;
  }
  const after = step.keys.slice(position.key + 1).reduce((sum, entry) => sum + entry.durationSec, 0);
  const done = position.phase === 'call' ? 0 : position.phase === 'response' ? key.callSec : key.callSec + key.responseSec;
  return Math.max(0, key.durationSec - done - position.elapsedSec) + after + later;
}

export function formatRemaining(sec: number): string {
  const whole = Math.max(0, Math.ceil(sec - 1e-9));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/** The tonic of the key after this one; at the end of a step the first key of the next step that has keys. */
export function nextTonicOf(plan: ProgramPlan, stepIndex: number, keyIndex: number): number | null {
  const inStep = plan.steps[stepIndex]?.keys[keyIndex + 1];
  if (inStep) {
    return inStep.tonic;
  }
  for (const later of plan.steps.slice(stepIndex + 1)) {
    if (later.keys.length > 0) {
      return later.keys[0].tonic;
    }
  }
  return null;
}

export interface WarmupCap {
  midi: number;
  /** The calendar date (device time zone, YYYY-MM-DD) the cap was last changed. */
  changedOn: string;
}

export interface WarmupRecord {
  date: string;
  highestMidi: number | null;
  finished: boolean;
}

export interface WarmupProgramState {
  cap: WarmupCap | null;
  /** Newest first, at most 30. */
  history: readonly WarmupRecord[];
}

export const MAX_WARMUP_RECORDS = 30;
export const EMPTY_WARMUP_PROGRAM_STATE: WarmupProgramState = { cap: null, history: [] };

export function localDateKey(ms: number): string {
  const date = new Date(ms);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** "Stop here": the top of the key is the cap, today; a lower cap stays, the same one is not a change. */
export function stopHere(cap: WarmupCap | null, keyTop: number, today: string): WarmupCap {
  return cap !== null && cap.midi <= keyTop ? cap : { midi: keyTop, changedOn: today };
}

/**
 * One semitone up when the key at the cap was sung through and the cap was last changed before today (date strings
 * compare as dates), never above the comfortable top minus a semitone. Null when nothing changes.
 */
export function raiseCap(cap: WarmupCap | null, comfortHigh: number, today: string, reachedCap: boolean): WarmupCap | null {
  if (cap === null || !reachedCap || !(cap.changedOn < today) || cap.midi + 1 > comfortHigh - 1) {
    return null;
  }
  return { midi: cap.midi + 1, changedOn: today };
}

export function appendRecord(state: WarmupProgramState, record: WarmupRecord): WarmupProgramState {
  return { ...state, history: [record, ...state.history].slice(0, MAX_WARMUP_RECORDS) };
}

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

function isMidi(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 127;
}

/** The stored state this version can read: a malformed cap reads as none, a malformed record is dropped, at most 30. */
export function normalizeWarmupProgramState(value: unknown): WarmupProgramState {
  const stored = value as { cap?: Partial<WarmupCap> | null; history?: unknown } | null | undefined;
  const cap = stored?.cap;
  const normalizedCap = cap && isMidi(cap.midi) && typeof cap.changedOn === 'string' && DATE_KEY.test(cap.changedOn)
    ? { midi: cap.midi, changedOn: cap.changedOn }
    : null;
  const history: WarmupRecord[] = [];
  if (Array.isArray(stored?.history)) {
    for (const entry of stored.history as Array<Partial<WarmupRecord> | null>) {
      if (entry && typeof entry.date === 'string' && DATE_KEY.test(entry.date)
        && (entry.highestMidi === null || isMidi(entry.highestMidi)) && typeof entry.finished === 'boolean') {
        history.push({ date: entry.date, highestMidi: entry.highestMidi, finished: entry.finished });
      }
    }
  }
  return { cap: normalizedCap, history: history.slice(0, MAX_WARMUP_RECORDS) };
}
