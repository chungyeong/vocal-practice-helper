# Completed-practice replay plan

## SDD reference

`specs/practice-reliability-and-ux.md` — Playback lifecycle, clause 9.

## Regression

The scheduler marks its session idle at completion, but the browser runtime did
not propagate that state to the rendered transport. The visible button could
remain `Pause` and block a new practice run.

## Acceptance

Completion clears rest state, changes the UI transport to `Play`, and lets the
next press create a new session.
