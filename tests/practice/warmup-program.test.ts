import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_COMFORT,
  HOBBY_8,
  appendRecord,
  comfortOf,
  degreeSemitones,
  formatRemaining,
  localDateKey,
  nextTonicOf,
  normalizeWarmupProgramState,
  patternTop,
  planProgram,
  raiseCap,
  remainingSec,
  startTonic,
  stopHere,
  upperLimit,
  type StepDef,
  type WarmupProgramState
} from '../../src/practice/warmup-program';

// redesign-2026-11.md §6 "R4 구현 기준" + 세부 결정 1–2: the program, its key schedule, the safety cap and the records.
const step = (id: StepDef['id']): StepDef => {
  const found = HOBBY_8.steps.find((candidate) => candidate.id === id);
  if (!found) {
    throw new Error(`no step ${id}`);
  }
  return found;
};
const WIDE = { low: 48, high: 72 };

describe('the program definition', () => {
  it('has the six steps in a fixed order with the patterns of the SDD', () => {
    expect(HOBBY_8.steps.map((candidate) => candidate.id)).toEqual(['breathing', 'lip-trill', 'humming', 'siren', 'five-tone', 'cooldown']);
    expect(step('lip-trill').degrees).toEqual([5, 4, 3, 2, 1]);
    expect(step('humming').degrees).toEqual([1, 3, 5, 3, 1]);
    expect(step('siren').degrees).toEqual([1, 5, 8, 5, 1]);
    expect(step('five-tone').degrees).toEqual([1, 2, 3, 4, 5, 4, 3, 2, 1]);
    expect(step('cooldown').degrees).toEqual([5, 4, 3, 2, 1]);
    expect(HOBBY_8.bpm).toBe(80);
  });

  it('turns scale degrees into major-scale semitones, 8 being the octave', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8].map(degreeSemitones)).toEqual([0, 2, 4, 5, 7, 9, 11, 12]);
    expect(patternTop(step('siren'))).toBe(12);
    expect(patternTop(step('humming'))).toBe(7);
  });
});

describe('the range: T, the start key and the default', () => {
  it('reads the saved range, or C3 to D4 (48 to 62) when there is none', () => {
    expect(DEFAULT_COMFORT).toEqual({ low: 48, high: 62 });
    expect(comfortOf([])).toEqual({ comfort: { low: 48, high: 62 }, measured: false });
    const tests = [{ comfortLow: 50, comfortHigh: 70, strainHigh: null, measuredAt: 5 }, { comfortLow: 40, comfortHigh: 80, strainHigh: null, measuredAt: 9 }];
    expect(comfortOf(tests)).toEqual({ comfort: { low: 40, high: 80 }, measured: true });
  });

  it('is the comfortable top minus a semitone, or the own limit when that is lower', () => {
    expect(upperLimit(62, null)).toBe(61);
    expect(upperLimit(62, 58)).toBe(58);
    expect(upperLimit(62, 70)).toBe(61);
  });

  it('starts at the comfortable low plus 2 and goes down until the pattern fits under T, never below the low', () => {
    expect(startTonic(step('humming'), WIDE, 71)).toBe(50);
    expect(startTonic(step('siren'), DEFAULT_COMFORT, 61)).toBe(49);
    expect(startTonic(step('siren'), DEFAULT_COMFORT, 60)).toBe(48);
    expect(startTonic(step('siren'), DEFAULT_COMFORT, 59)).toBeNull();
    expect(startTonic(step('humming'), { low: 48, high: 52 }, 51)).toBeNull();
  });
});

describe('the key schedule of a step', () => {
  it('goes up 6 keys by semitones and comes back down 5, 11 keys, for a wide range', () => {
    const plan = planProgram(HOBBY_8, WIDE, null);
    const lip = plan.steps[1];
    expect(lip.keys.map((key) => key.tonic)).toEqual([50, 51, 52, 53, 54, 55, 54, 53, 52, 51, 50]);
    expect(lip.keys.map((key) => key.direction)).toEqual(['up', 'up', 'up', 'up', 'up', 'up', 'down', 'down', 'down', 'down', 'down']);
    expect(lip.upCount).toBe(6);
  });

  it('stops going up where the pattern would pass T, and comes back n - 1 keys to the start key, never below it', () => {
    const plan = planProgram(HOBBY_8, DEFAULT_COMFORT, null);
    expect(plan.steps[2].keys.map((key) => key.tonic)).toEqual([50, 51, 52, 53, 54, 53, 52, 51, 50]);
    expect(plan.steps[3].keys.map((key) => key.tonic)).toEqual([49]);
    expect(Math.min(...plan.steps[4].keys.map((key) => key.tonic))).toBe(50);
  });

  it('places the siren at one key when it fits once, so it has no keys down', () => {
    const siren = planProgram(HOBBY_8, DEFAULT_COMFORT, null).steps[3];
    expect(siren.keys).toHaveLength(1);
    expect(siren.keys[0].next).toBe('step-end');
  });

  it('skips a step that fits nowhere under T, with no keys and no length', () => {
    const plan = planProgram(HOBBY_8, DEFAULT_COMFORT, 58);
    expect(plan.steps[3]).toMatchObject({ skipped: true, keys: [], durationSec: 0 });
    expect(plan.steps[1].skipped).toBe(false);
  });

  it('keeps every key under T for a cap lower than the comfortable top', () => {
    const plan = planProgram(HOBBY_8, WIDE, 60);
    for (const candidate of plan.steps.filter((entry) => entry.keys.length > 0 && entry.id !== 'cooldown')) {
      expect(Math.max(...candidate.keys.map((key) => key.top))).toBeLessThanOrEqual(60);
    }
  });

  it('winds down on the cooldown: the start key, then 1 and 2 semitones lower, not below the low', () => {
    expect(planProgram(HOBBY_8, WIDE, null).steps[5].keys.map((key) => key.tonic)).toEqual([50, 49, 48]);
    // The start key went down to the low (siren-like fit): one key only.
    expect(planProgram(HOBBY_8, { low: 48, high: 56 }, null).steps[5].keys.map((key) => key.tonic)).toEqual([48]);
  });

  it('puts the notes of the pattern on the tonic, 1 beat (0.75 s) each, and the call, response and rest in a key', () => {
    const key = planProgram(HOBBY_8, WIDE, null).steps[1].keys[0];
    expect(key.notes).toEqual([57, 55, 54, 52, 50]);
    expect(key.callSec).toBeCloseTo(3.75, 9);
    expect(key.responseSec).toBeCloseTo(3.75, 9);
    expect(key.restSec).toBeCloseTo(0.75, 9);
    expect(key.durationSec).toBeCloseTo(8.25, 9);
  });

  it('says which way the next key goes, and the step end for the last key', () => {
    const lip = planProgram(HOBBY_8, WIDE, null).steps[1];
    expect(lip.keys[0].next).toBe('up');
    expect(lip.keys[5].next).toBe('down');
    expect(lip.keys[10].next).toBe('step-end');
  });
});

describe('the length of the program', () => {
  it('is 8 min 34 s when every step has the room for its 6 keys up', () => {
    const plan = planProgram(HOBBY_8, { low: 48, high: 72 }, null);
    expect(plan.totalSec).toBeCloseTo(513.75, 6);
    expect(plan.totalSec).toBeGreaterThanOrEqual(7 * 60);
    expect(plan.totalSec).toBeLessThanOrEqual(9 * 60);
  });

  it('is about 6 minutes with the default range, shorter than a wide one', () => {
    const plan = planProgram(HOBBY_8, DEFAULT_COMFORT, null);
    expect(plan.totalSec).toBeCloseTo(369.75, 6);
  });

  it('has the 60 s of breathing in front and no keys in it', () => {
    const breathing = planProgram(HOBBY_8, WIDE, null).steps[0];
    expect(breathing.durationSec).toBe(60);
    expect(breathing.keys).toEqual([]);
  });
});

describe('the time left', () => {
  const plan = planProgram(HOBBY_8, WIDE, null);

  it('is the whole program at its start and 0 at its end', () => {
    expect(remainingSec(plan, { step: 0, key: 0, phase: 'breathing', elapsedSec: 0 })).toBeCloseTo(plan.totalSec, 6);
    expect(remainingSec(plan, { step: 5, key: 2, phase: 'rest', elapsedSec: 0.75 })).toBeCloseTo(0, 6);
  });

  it('counts down inside a key by phase', () => {
    const atStep2 = 60;
    expect(remainingSec(plan, { step: 1, key: 0, phase: 'call', elapsedSec: 0 })).toBeCloseTo(plan.totalSec - atStep2, 6);
    expect(remainingSec(plan, { step: 1, key: 0, phase: 'response', elapsedSec: 1 })).toBeCloseTo(plan.totalSec - atStep2 - 3.75 - 1, 6);
    expect(remainingSec(plan, { step: 1, key: 1, phase: 'call', elapsedSec: 0 })).toBeCloseTo(plan.totalSec - atStep2 - 8.25, 6);
  });

  it('drops the steps that were left out when the position is already past them', () => {
    expect(remainingSec(plan, { step: 4, key: 0, phase: 'call', elapsedSec: 0 })).toBeCloseTo(plan.steps[4].durationSec + plan.steps[5].durationSec, 6);
  });

  it('is written as minutes and seconds, a part of a second rounded up', () => {
    expect(formatRemaining(370)).toBe('6:10');
    expect(formatRemaining(369.2)).toBe('6:10');
    expect(formatRemaining(59.01)).toBe('1:00');
    expect(formatRemaining(0)).toBe('0:00');
  });

  it('names the tonic of the next key, the first key of the next step at a step end, and nothing at the end', () => {
    expect(nextTonicOf(plan, 1, 0)).toBe(51);
    expect(nextTonicOf(plan, 1, 10)).toBe(plan.steps[2].keys[0].tonic);
    expect(nextTonicOf(plan, 5, 2)).toBeNull();
    const skipped = planProgram(HOBBY_8, DEFAULT_COMFORT, 58);
    expect(nextTonicOf(skipped, 2, skipped.steps[2].keys.length - 1)).toBe(skipped.steps[4].keys[0].tonic);
  });
});

describe('the cap: stop here, the daily raise and the records', () => {
  it('stop here saves the top of the key as the cap, today; a lower cap stays; a higher cap goes down; the same changes nothing', () => {
    expect(stopHere(null, 58, '2026-11-19')).toEqual({ midi: 58, changedOn: '2026-11-19' });
    expect(stopHere({ midi: 55, changedOn: '2026-11-01' }, 58, '2026-11-19')).toEqual({ midi: 55, changedOn: '2026-11-01' });
    expect(stopHere({ midi: 60, changedOn: '2026-11-01' }, 58, '2026-11-19')).toEqual({ midi: 58, changedOn: '2026-11-19' });
    expect(stopHere({ midi: 58, changedOn: '2026-11-01' }, 58, '2026-11-19')).toEqual({ midi: 58, changedOn: '2026-11-01' });
  });

  it('raises by one semitone when the cap was last changed before today, and not otherwise', () => {
    const cap = { midi: 58, changedOn: '2026-11-18' };
    expect(raiseCap(cap, 70, '2026-11-19', true)).toEqual({ midi: 59, changedOn: '2026-11-19' });
    expect(raiseCap(cap, 70, '2026-11-18', true)).toBeNull();
    expect(raiseCap(cap, 70, '2026-11-17', true)).toBeNull();
    expect(raiseCap(cap, 70, '2026-11-19', false)).toBeNull();
    expect(raiseCap(null, 70, '2026-11-19', true)).toBeNull();
  });

  it('never raises above the comfortable top minus a semitone, and never twice in a day', () => {
    expect(raiseCap({ midi: 69, changedOn: '2026-11-18' }, 70, '2026-11-19', true)).toBeNull();
    expect(raiseCap({ midi: 68, changedOn: '2026-11-18' }, 70, '2026-11-19', true)).toEqual({ midi: 69, changedOn: '2026-11-19' });
    const first = raiseCap({ midi: 60, changedOn: '2026-11-18' }, 70, '2026-11-19', true);
    expect(first && raiseCap(first, 70, '2026-11-19', true)).toBeNull();
  });

  describe('the date', () => {
    const original = process.env.TZ;
    afterEach(() => {
      if (original === undefined) {
        delete process.env.TZ;
      } else {
        process.env.TZ = original;
      }
    });

    it('is the calendar date of the device time zone', () => {
      const instant = Date.UTC(2026, 10, 18, 16, 30);
      process.env.TZ = 'Asia/Seoul';
      expect(localDateKey(instant)).toBe('2026-11-19');
      process.env.TZ = 'America/Los_Angeles';
      expect(localDateKey(instant)).toBe('2026-11-18');
    });
  });

  it('keeps the newest 30 records, newest first', () => {
    let state: WarmupProgramState = { cap: null, history: [] };
    for (let day = 1; day <= 31; day += 1) {
      state = appendRecord(state, { date: `2026-10-${String(day).padStart(2, '0')}`, highestMidi: 60, finished: true });
    }
    expect(state.history).toHaveLength(30);
    expect(state.history[0].date).toBe('2026-10-31');
    expect(state.history[29].date).toBe('2026-10-02');
  });

  it('reads garbage as no cap and no records, and keeps what is valid', () => {
    expect(normalizeWarmupProgramState(undefined)).toEqual({ cap: null, history: [] });
    expect(normalizeWarmupProgramState({ cap: { midi: 'x', changedOn: 5 }, history: 'no' })).toEqual({ cap: null, history: [] });
    const valid = { cap: { midi: 58, changedOn: '2026-11-18' }, history: [{ date: '2026-11-18', highestMidi: 60, finished: true }, { date: 'bad', highestMidi: 60, finished: true }, { date: '2026-11-17', highestMidi: null, finished: false }] };
    expect(normalizeWarmupProgramState(valid)).toEqual({ cap: valid.cap, history: [valid.history[0], valid.history[2]] });
    // A date is YYYY-MM-DD: another text is no date, so the cap that carries it reads as none (a date compare would be wrong).
    for (const changedOn of ['tomorrow', '2026-1-5', '20261118', '2026-11-18T09:00']) {
      expect(normalizeWarmupProgramState({ cap: { midi: 58, changedOn }, history: [] }).cap, changedOn).toBeNull();
    }
    const many = { cap: null, history: Array.from({ length: 40 }, (_, index) => ({ date: '2026-11-18', highestMidi: index, finished: true })) };
    expect(normalizeWarmupProgramState(many).history).toHaveLength(30);
  });
});
