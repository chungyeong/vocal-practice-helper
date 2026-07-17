# Automatic reference-analysis plan

## SDD reference

`specs/local-vocal-practice-pwa.md` — User flow, clause 3.

## Behavior

Selecting and decoding a local source exposes the existing local reference
analysis action without starting it. Selecting that action starts analysis,
shows progress, disables template save while it runs, and attaches the resulting
events to the normal save input. Manual note correction remains available but
is not required to obtain a baseline.

## Acceptance

A decoded source does not invoke analysis by itself. Each explicit analysis
request invokes local analysis once, renders its progress, and passes the
completed automatic reference events when the template is saved.
