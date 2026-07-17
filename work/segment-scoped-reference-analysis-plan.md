# Segment-scoped reference analysis

## Reported regression

- Expected: when the editor has a valid trimmed range, automatic baseline
  analysis processes only that range.
- Actual: the UI never passes `segment-start` or `segment-end`; the analyzer
  derives every frame from the full decoded source duration.
- Root-cause hypothesis: range selection and analysis were implemented as
  independent paths without a shared request contract.
- Regression criterion: a selected 10–20 second range produces only absolute
  source timestamps inside 10–20 seconds and reports progress for that range;
  an empty range still analyzes the whole source.

## Plan

| Task | SDD ref | Owned files | Tests | Batch |
| --- | --- | --- | --- | --- |
| Lock segment sampling, absolute timestamps, and segment progress | Behaviour 7 | `tests/audio/reference-analysis.test.ts` | focused analyzer RED | 1 |
| Lock editor range forwarding and invalid-range rejection | Behaviour 7 | `tests/ui/app.test.ts` | focused UI RED | 1 |
| Implement bounded segment frame calculation | Behaviour 7 | `src/audio/reference-analysis.ts` | focused analyzer GREEN | 2 |
| Forward current range through UI and runtime integration | Behaviour 7 | `src/ui/app.ts`, `src/main.ts` | focused UI GREEN | 2 |
| Verify browser segment flow and run H-tier gates | Behaviour 7 | `work/evidence/playwright-media-smoke.spec.mjs` | unit, build, E2E, review, audit | 3 |

## Evidence

- RED: focused analyzer/UI regressions failed because the analyzer returned 27
  full-source frames, invalid explicit ranges resolved, and the UI callback
  received no selected range.
- GREEN: `npm run build` passed; `npm test` passed 400 tests in 31 files;
  `npm run test:e2e` passed 11 browser tests; `git diff --check` passed.
- Browser: a six-second source trimmed to 2–4 seconds produced reference path
  coordinates only inside the absolute 2–4 second interval. The long-source
  test also observed the spinner, increasing progress, and a responsive page.
- H-tier fix loop: the first review found short full-source and whitespace
  boundary defects. Regression tests were added first, both paths were fixed,
  and the plan audit passed on the second pass. A later adversarial pass found
  sub-frame and fractional-sample boundary cases; both received RED tests and
  sample-grid fixes before the final full gate.
