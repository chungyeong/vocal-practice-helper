// Redesign 2026-11 §6 R4 "화면 높이·자리 개정", 판정 (owner feedback 6): a shown value that changes only after a new
// value has lasted the hold, so a state that flickers faster than it can be read is never shown.

const TIME_TOLERANCE_MS = 1e-6;

export interface SteadyValue<T> {
  /** The value shown. */
  readonly shown: T;
  /**
   * Takes the value of the frame at timeMs and returns the value shown after it: the new value once it has been given
   * without a break for holdMs since its first frame, otherwise the value shown before.
   */
  push(value: T, timeMs: number): T;
  /** Shows the value at once and forgets any value that was waiting. */
  reset(value: T): void;
}

export function createSteadyValue<T>(initial: T, holdMs: number): SteadyValue<T> {
  let shown = initial;
  let pending: { value: T; sinceMs: number } | null = null;
  return {
    get shown() {
      return shown;
    },
    push(value, timeMs) {
      if (Object.is(value, shown)) {
        pending = null;
        return shown;
      }
      if (pending === null || !Object.is(pending.value, value) || timeMs < pending.sinceMs) {
        pending = { value, sinceMs: timeMs };
      }
      if (timeMs - pending.sinceMs >= holdMs - TIME_TOLERANCE_MS) {
        shown = value;
        pending = null;
      }
      return shown;
    },
    reset(value) {
      shown = value;
      pending = null;
    }
  };
}
