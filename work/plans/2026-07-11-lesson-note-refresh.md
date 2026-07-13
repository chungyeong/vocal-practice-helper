# Lesson Note Refresh Implementation Plan

**Goal:** Add a persistent System/Light/Dark theme, a once-per-session launch
ad boundary, piano-like lip-trill synthesis, and a lesson-notebook interface
without changing the local media boundary.

| Task | SDD reference | Owned files | Tests | Batch |
| --- | --- | --- | --- | --- |
| Theme and launch state | Visual system, Advertisements | `src/storage/local-store.ts`, `src/privacy.ts`, tests | settings and session state | 1 |
| Piano reference | Warm-up preset contract | `src/audio/warmup-engine.ts`, tests | partial schedule/envelope | 1 |
| UI contracts | Visual system, IA | `src/ui/app.ts`, `src/styles.css`, tests | launch gate, theme, no later ads | 2 |
| Runtime wiring | Main capabilities | `src/main.ts`, tests | persisted theme and warm-up playback | 2 |
| QA and E2E | Validation criteria | `README.md`, `work/evidence/*` | full suite, build, browser smoke | 3 |

The implementation proceeds test-first in the listed order. The E2E media
portion requires a user-supplied test audio file and explicit approval at the
microphone/camera permission prompt.
