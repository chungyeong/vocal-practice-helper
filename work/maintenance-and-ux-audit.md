# Maintainability and UX audit — 2026-07-15

Scope: current `Vocal Drill` worktree, including the uncommitted branding
change. This is an evidence-led review; it does not claim physical-device media
or public-release approval.

## Code audit result

### Evidence collected

- TypeScript strict mode enables `strict`, `noUnusedLocals`,
  `noUnusedParameters`, and `noFallthroughCasesInSwitch`.
- Static scan found no `TODO`, `FIXME`, `HACK`, `@ts-ignore`, or ignored type
  errors in `src/` or `tests/`.
- `npm audit --omit=dev --json` reported zero known production dependency
  vulnerabilities on 2026-07-15.
- The initial audit found concentrated stateful code rather than unused code:
  `src/ui/app.ts` (1,482 lines), `src/audio/engine.ts` (456),
  `src/storage/local-store.ts` (392), and `src/main.ts` (359). These are the
  future extraction boundaries, not evidence that they should be rewritten
  without characterization tests.

### Confirmed fixes in this batch

| Priority | Defect | Change | Regression proof |
| --- | --- | --- | --- |
| P0 | A detached source-preview audio element could continue playing after editor navigation, result transition, file replacement, or disposal. | `renderApp` now pauses the active preview before those teardown paths. | `tests/ui/app.test.ts` covers navigation and source replacement. |
| P1 | Waveform display was passive even though the approved editor contract says tap/click seeks. | Tapping/clicking the SVG moves the local preview and playhead; time input remains the keyboard alternative. | `tests/ui/app.test.ts` asserts a pointer position maps to time. |
| P1 | A rejected local-storage bootstrap could leave the preparation shell indefinitely with no action. | Main bootstrap now renders a local-storage failure with an explicit retry and fallback-locale metadata. | `tests/ui/bootstrap-error.test.ts`. |
| P1 | Recording finalization could fail before the song/warm-up/pitch teardown; the UI then replaced recovery context with a generic permission message. | Finalization now tears down Practice in `finally`, refreshes retained drafts, catches timer-triggered failures, and preserves localized recovery copy. | `tests/practice/recording-lifecycle.test.ts`, `tests/ui/app.test.ts`, `tests/i18n/catalog.test.ts`. |
| P1 | Runtime Practice feedback was bound to the locale at app bootstrap, so changing language in Settings did not change later status/recovery messages. | A small runtime-locale state is updated with the persisted setting; typed status and recovery copy resolve at emission time. | `tests/i18n/runtime-locale.test.ts`, `tests/i18n/catalog.test.ts`. |
| P1 | Editor/Practice fallback errors were hard-coded Korean strings or passed through string scraping. | Added exhaustive typed keys for preview, source, template, pitch, and recording feedback across six locales; filename and semitone parameters remain data. | `tests/i18n/catalog.test.ts`, `tests/ui/app.test.ts`. |
| UX | The source range waveform could be mistaken for an indication of vocal register if octave labels were added directly to it. | Added a separate one-octave, labelled reference lane for student/teacher-entered MIDI notes. The amplitude waveform remains explicitly labelled as volume. | `tests/ui/app.test.ts`, full Playwright suite. |
| UX | The manual note-entry surface was initially shown in the student’s default range-selection flow, creating an unexplained twelve-key task before the user could save a simple loop. | The guide is now collapsed by default and clearly labelled optional; opening it explains that notes are manual and not source-melody analysis. | `tests/ui/app.test.ts`, `tests/i18n/catalog.test.ts`. |
| P1 / UX | Repeat count and pre-repeat rest were locked after the template was created, forcing students back into editing for a routine adjustment. | Practice now persists repeat/rest changes in both song and piano-scale templates. Song playback preserves the current pass and active rest; a scale change is applied on its next playback. The display also preserves an independently queued key shift. | `tests/practice/scheduler.test.ts`, `tests/app-runtime.test.ts`, `tests/ui/app.test.ts`, Playwright local-persistence flow. |
| P1 / UX | Warm-up only exposed fixed routine names and a triangle-like reference tone, so students could not set a genuine vocal scale. | Replaced it with a locally synthesized piano-scale route: start/highest note, 2nd/3rd/4th/5th/octave interval, and ascending/descending/round-trip direction. Existing templates stay playable; every new visible route label is covered in all six locales. | `tests/domain/music.test.ts`, `tests/practice/warmup-template.test.ts`, `tests/audio/warmup-engine.test.ts`, `tests/i18n/catalog.test.ts`, `tests/ui/app.test.ts`, Playwright mobile and persistence flows. |
| P0 / UX | The new scale still used an oscillator/noise approximation even though the requirement was for a real piano. | Replaced synthesis with a compact, real Kawai piano sample bank derived from VCSL under CC0-1.0. The app bundles and caches only nine fixed samples, selects a nearby recording, and makes at most a six-semitone playback-rate adjustment. Source revision, license text, conversion details, and integrity hashes ship with the bank. | `tests/audio/warmup-engine.test.ts`, `tests/pwa/pwa.test.ts`, full Playwright playback flow, iOS and Android builds. |
| P2 | The README contradicted the selected `Vocal Drill` name by calling it temporary. | Removed obsolete claim. | Documentation review. |

### Still open — intentionally not papered over

| Priority | Finding | Why it matters | Next correct action |
| --- | --- | --- | --- |
| P1 | The six-locale SDD is only partially structurally satisfied. Practice runtime statuses and high-frequency UI fallbacks are typed, but `localizeRenderedCopy` still does post-render Korean string replacement and raw errors from deeper audio/storage layers can bypass the catalog. | A new Korean phrase can silently ship in English/Japanese/Chinese/Spanish; current tests prove the migrated key set, not full-screen completeness. | Continue screen-by-screen typed view/error migration. Convert deep failures to typed error codes before their UI boundary; do not add more string-scraping entries. |
| P2 | Rendering, event dispatch, and mutable screen state share `src/ui/app.ts`. | This increases change-collision and makes a full locale migration/richer UX expensive. | Characterize current behavior, then split editor, practice, and result controllers/renderers in isolated batches. |
| Release gate | Physical-device permissions, actual export sheet, audible pitch-shift quality, and deployed HTTPS/CSP are not CI-verifiable. | A passing simulator/build is not a media-release sign-off. | Run the existing manual device checklist before a public release. |

## UX/UI review

### Comparative findings

| Product / pattern | Verified strength | What Vocal Drill should adopt | What it should not copy |
| --- | --- | --- | --- |
| [Yousician Singing](https://support.yousician.com/hc/en-us/articles/360000538749-Get-started-with-Yousician-for-Singers) | Immediate microphone feedback and an educator-led progression; its public singing page also describes key adjustment for vocal range. | Make the *next useful action* unmistakable: resume the latest template or create a new one. Keep feedback descriptive rather than merely decorative. | Licensed catalogue, cloud account, score/game loop, or false automatic scoring of uploaded commercial tracks. |
| [Moises Sections](https://help.moises.ai/hc/en-us/articles/10138829000988-How-do-I-use-Sections) | Treats a saved named section as the unit of practice and combines it with loop/key/speed controls. | Promote a saved template as a reusable named “practice unit”; show range, key, loop, and last-used context in one compact row. | Server-side song analysis or automatic section detection, which conflicts with this product's local-first copyright boundary. |
| [Singscope](https://www.singscope.com/) | Shows pitch against time while singing, then lets the user review the graph and recording; it documents performance tradeoffs on slow devices. | Keep the live time axis continuously advancing, preserve silent gaps, and make recorded pitch review navigable. Add a low-cost rendering/performance budget before adding more graph features. | An always-zoomed-out multi-octave display; it makes a beginner's actual note relationship illegible. |
| [Sing Sharp](https://singsharp.com/en) | Separates warm-up/training from song practice and communicates real-time pitch feedback clearly. | Keep generated warm-ups separate from the local-song workflow, and make target vs. self pitch visually explicit. | Claims of diagnosis, personal AI coaching, or vocal-health guidance without validated pedagogy and safety scope. |

### Current heuristic score (review, not a measured WCAG certification)

| Dimension | Score | Reason |
| --- | ---: | --- |
| Task hierarchy | 7/10 | Practice screen is focused and transport/pitch are central; Home still gives a large first-use “new” action more weight than returning to a saved routine. |
| Learnability | 7/10 | Visible full-source audio, moving playhead, set start/end, tap-to-seek, range preview, and time entry now form a coherent editor flow. |
| Feedback fidelity | 7/10 | Note/cents/status, silent gaps, compact one-octave axis, reference line, rest countdown, and recorded graph are useful. It still lacks a scrub-linked recorded graph and an immediate failed-recording recovery state. |
| Visual consistency | 7/10 | Tokenized light/dark modes, typography, restrained palette, and focused Practice canvas are coherent. Home's large editorial hero and dense library compete slightly. |
| Accessibility / resilience | 6/10 | Touch targets, focus styles, time-entry alternative, local error shell, and no-colour-only pitch text are present. Automated axe, keyboard/screen-reader matrix, and full translated-state review remain open. |
| Cross-platform truthfulness | 6/10 | Web API ports and native wrappers are sound, but actual device media/share/key-quality gates are still outstanding. |

### Recommendation: do not redesign the whole product again

The current studio/notebook direction is viable. A second wholesale visual
redesign would create churn without improving the student’s core loop. The next
UX release should be a narrow, evidence-backed **practice continuity** pass:

1. **Home:** when templates exist, lead with `최근 연습 이어하기` for the most
   recently used template; keep `새 연습 만들기` secondary. Show one-line
   context: range, transposition, repetitions, and last practice date.
2. **Practice:** leave the focused canvas intact. Add only a scrubber to the
   recorded review that moves audio/video and pitch together; do not add a
   vague accuracy score unless a user-authored reference exists.
3. **Editor:** keep tap-to-seek, time entry, range loop, and current-position
   actions together. Consider a true two-handle range control only after touch
   testing proves the two labelled sliders are a bottleneck; native range
   controls are currently more accessible and reliable cross-platform.
4. **Chart:** preserve the moving one-octave view and low/high summary. Never
   revert to all octaves at once. Offer zoom only in Result review, where the
   user has time to inspect detail.
5. **Copy / localization:** complete the typed catalog before polishing prose.
   Correct language is a usability feature, not a cosmetic follow-up.

These choices prioritize the student's repeat loop — choose a saved phrase,
hear it, sing it, rest, and inspect the take — rather than catalog discovery or
visual novelty.
