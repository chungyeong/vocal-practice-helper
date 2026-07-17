# Playback failure-state plan

## Goal

Make a failed local-song start truthful: the scheduler stops, the transport
returns to Play, and the browser/device error remains visible.

## Scope

1. Extend the runtime progress contract with a structured `playback-failed`
   event emitted after the session has stopped its scheduler.
2. Let the Practice UI accept an externally confirmed transport state, without
   treating a pitch-shift capability update as the only recovery mechanism.
3. Wire the browser runtime to reset the transport on that event, then render
   the exact error after capability state has refreshed.

## Regression evidence

- Runtime: a rejected audio `play` produces `playback-failed` only after the
  session becomes idle.
- UI: an externally reported failed start changes a visible Pause button back
  to Play while preserving the failure message.
- Full focused tests and build run after implementation.
- Browser smoke tests run against a dedicated, non-reused Vite port so another
  local project cannot be mistaken for Vocal Drill.
