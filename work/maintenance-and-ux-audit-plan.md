# Maintainability and UX audit plan — 2026-07-15

Status: active H-tier audit. This plan preserves the uncommitted `Vocal Drill`
branding work already in the worktree.

## Evidence-led findings

| Priority | Finding | SDD reference | Planned proof |
| --- | --- | --- | --- |
| P0 | A source-preview `<audio>` can remain playing after its editor element is replaced. | `practice-reliability-and-ux.md` Playback lifecycle 4 | UI regression test pauses preview on navigation and source replacement. |
| P1 | A rejected IndexedDB bootstrap leaves the static preparation screen indefinitely and gives no recovery action. | `practice-reliability-and-ux.md` UX/UI 6 | Unit test for visible error/retry shell and bootstrap rejection path. |
| P1 | The stated six-locale contract is not structurally met: many dynamic status/error strings bypass the typed catalog. | `practice-reliability-and-ux.md` Localized interface contract 3 | Catalog-completeness test plus locale UI/E2E state coverage before migrating copy. |
| P1 | Recording finalization errors could skip practice teardown and were then masked by a generic UI message. | `release-hardening.md` Recording durability 3–4 | Lifecycle failure test plus UI regression for retained-recording recovery copy. |
| P2 | `src/ui/app.ts` is a 1,482-line rendering/event module; UI state, template editor, and result views are coupled. | 10-year maintainability objective | Characterization tests before extracting bounded view/controller modules. |
| P2 | `README.md` still describes the selected product name as temporary. | Product branding | Documentation regression assertion. |

## Batches

1. **Lifecycle and bootstrap containment** — add red UI/bootstrap tests, pause
   preview before DOM/object-URL teardown, render a retryable local-storage
   failure state, then run focused and full suites.
2. **Recording failure visibility** — complete: finalization now tears down
   practice in `finally`, refreshes recoverable drafts, preserves a localized
   recovery explanation, and catches timer-triggered failures.
3. **Localization foundation** — active partial completion. Replace
   string-scraping localization with typed message keys and parameterized
   messages. Migrate screen by screen only after tests establish that
   user-created values are never translated.
   - 3a. **Complete:** Practice runtime status messages (pass, queued key,
     rest, pause, completion, recording-limit, and retained-recording recovery)
     are typed, complete for six locales, and preserve numeric/music parameters.
     A runtime-locale regression test proves a setting change affects later
     statuses without reload.
   - 3b. **Partial:** editor/Practice/result interaction fallbacks (media
     preview/playback, pitch/recording permission, template lifecycle, source
     analysis, and queued key) now use typed catalog keys; user-authored names
     and filenames remain data. Raw errors emitted by deeper audio/storage
     layers and static view copy still need their own typed migration rather
     than more post-render Korean matching.
4. **Bounded UI decomposition** — after behavior is characterized, extract
   editor, practice, and result rendering/controllers with disjoint ownership.
5. **UX decision gate** — use comparative research and a visual/accessibility
   review to decide any redesign; do not change the current information
   architecture merely for aesthetics.
6. **Source reference lane** — complete. Render only student/teacher-entered
   reference notes in a clearly separate octave-labelled lane below the source
   amplitude waveform. Do not infer a melody from uploaded audio or label
   amplitude as pitch. The manual editor stays collapsed until explicitly
   opened so it cannot block the basic student flow.
7. **In-practice repeat controls** — complete. A saved song or piano-scale
   template lets a student change repeat count and pre-repeat rest from
   Practice. The current song pass (and an already running rest) remains
   uninterrupted; a persisted scale setting takes effect on its next playback.
   Regression tests cover session scheduling, UI-to-runtime handoff, and the
   browser persistence flow before implementation.

Each implementation batch follows RED → GREEN → focused suite → full suite →
adversarial review/audit. Physical-device media behavior, audible key-shift
quality, and production-host privacy headers remain release gates.
