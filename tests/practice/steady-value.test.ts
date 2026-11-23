import { describe, expect, it } from 'vitest';
import { createSteadyValue } from '../../src/practice/steady-value';

// Redesign 2026-11 §6 R4 "화면 높이·자리 개정", 판정 (owner feedback 6): the warm-up verdict chip changes only after
// a new state, the empty one included, has lasted 0.5 s; a state that comes and goes sooner never shows.
const HOLD_MS = 500;

/** Pushes the value every 20 ms from `fromMs` up to and including `toMs`, and returns what was shown after each. */
function hold<T>(steady: ReturnType<typeof createSteadyValue<T>>, value: T, fromMs: number, toMs: number): T[] {
  const shown: T[] = [];
  for (let at = fromMs; at <= toMs; at += 20) {
    shown.push(steady.push(value, at));
  }
  return shown;
}

describe('a value that changes only after it has lasted', () => {
  it('shows the first value only once it has lasted the hold, not at its first frame', () => {
    const steady = createSteadyValue<string>('', HOLD_MS);

    expect(hold(steady, 'high', 1_000, 1_480).every((shown) => shown === '')).toBe(true);
    expect(steady.push('high', 1_500)).toBe('high');
    expect(steady.shown).toBe('high');
  });

  it('never shows a value that comes and goes inside the hold, and keeps the shown one', () => {
    const steady = createSteadyValue<string>('', HOLD_MS);
    hold(steady, 'on', 0, 500);
    expect(steady.shown).toBe('on');

    expect(hold(steady, 'high', 520, 980).every((shown) => shown === 'on')).toBe(true);
    hold(steady, 'on', 1_000, 1_200);
    expect(hold(steady, 'high', 1_220, 1_700).every((shown) => shown === 'on')).toBe(true);
  });

  it('starts the hold again for each new candidate, so flipping between two others shows neither', () => {
    const steady = createSteadyValue<string>('on', HOLD_MS);
    for (let at = 0; at < 3_000; at += 20) {
      expect(steady.push(Math.floor(at / 300) % 2 === 0 ? 'high' : 'low', at)).toBe('on');
    }
  });

  it('goes empty again only after the empty value has lasted the hold', () => {
    const steady = createSteadyValue<string>('', HOLD_MS);
    hold(steady, 'low', 0, 500);

    expect(hold(steady, '', 520, 1_000).every((shown) => shown === 'low')).toBe(true);
    expect(steady.push('', 1_020)).toBe('');
  });

  it('counts the hold from the first frame of the candidate even when frames are far apart', () => {
    const steady = createSteadyValue<string>('', HOLD_MS);
    expect(steady.push('on', 0)).toBe('');
    expect(steady.push('on', 499)).toBe('');
    expect(steady.push('on', 2_000)).toBe('on');
  });

  it('starts a candidate again when time runs backwards', () => {
    const steady = createSteadyValue<string>('', HOLD_MS);
    steady.push('high', 5_000);
    expect(steady.push('high', 100)).toBe('');
    expect(steady.push('high', 599)).toBe('');
    expect(steady.push('high', 600)).toBe('high');
  });

  it('shows the value given to reset at once and forgets the candidate', () => {
    const steady = createSteadyValue<string>('', HOLD_MS);
    hold(steady, 'high', 0, 480);

    steady.reset('');
    expect(steady.shown).toBe('');
    expect(steady.push('high', 500)).toBe('');
    expect(steady.push('high', 1_000)).toBe('high');
  });
});
