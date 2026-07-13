# UX/UI baseline review — 2026-07-12

Scope: source editor, active Practice, recording result, and local export in
the current PWA. Evidence: the supplied device screenshots and the current UI,
audio, recording, and scheduler code. This is a baseline review, not a claim
that rendered accessibility gates have passed.

## Score

| Dimension | Weight | Baseline | Evidence |
| --- | ---: | ---: | --- |
| Visual hierarchy | 20% | 3/10 | Oversized note/card treatment competes with playback, pass, and recording state. |
| Consistency | 20% | 4/10 | Semantic tokens exist, but the editor’s file input, key select, transport, and result actions use incompatible interaction patterns. |
| Accessibility | 20% | 3/10 | Range inputs have labels, but no pause control, chart scale, time-based chart semantics, result-media error state, or verified focus/state coverage. |
| Usability | 20% | 2/10 | Range selection has no preview playhead; current media results can fail without explanation; playback survives result navigation. |
| Responsiveness | 10% | 5/10 | A mobile layout exists, but the primary practice controls and chart need state-specific 320 px and text-zoom checks. |
| Performance | 10% | 3/10 | Live key shift can produce audible failures and has no runtime underrun reporting. |

Weighted baseline: 3.3/10. The functional P0 defects make this below a
release-quality interaction surface.

## Prioritized findings

| # | Severity | Finding | Recommendation | Heuristic / WCAG |
| ---: | --- | --- | --- | --- |
| 1 | Critical | Source audio continues after result navigation. | Centralize lifecycle teardown before every exit/result transition. | H3, H5 |
| 2 | Critical | Video result and export can fail after being presented as saved. | Add record+play capability selection, result verification, retained error state, and platform export port. | H1, H9, WCAG 4.1.3 |
| 3 | Critical | Playback and moving chart lack pause. | Add a labelled pause/resume control that freezes song, rest, and chart timeline state. | H3, WCAG 1.4.2, 2.2.2 |
| 4 | Major | Range waveform has no playback position or start/end capture affordance. | Add a full-source preview playhead, set-point controls, selected-range preview, and time-input alternative. | H1, H6, WCAG 2.5.7 |
| 5 | Major | Pitch history discards unvoiced frames; chart appears frozen and has no readable note scale. | Use timestamped voiced/unvoiced frames with a stable one-octave labelled view and explicit gaps. | H1, WCAG 1.3.1 |
| 6 | Major | Key shift and transport lack a clear processing/pending state. | Use a single control group with current key, queued state, original-key reset, and textual capability feedback. | H1, H5, WCAG 1.4.1 |
| 7 | Major | The recording overlay is not equivalent to the feedback chart needed for review. | Render the same time, pitch, state, and octave model in video and result views. | H2, H6 |
| 8 | Minor | File input is visually and spatially secondary despite being the first required action. | Centre a drop/pick control; after selection show a concise file summary and replace action. | H8 |
| 9 | Minor | Current visual weight relies on large filled controls and nested panels. | Use a single focus surface, hairline separation, and one primary action per state. | H4, H8 |

## Required design QA gates

- Keyboard-only editor, practice, result, confirmation, and error paths.
- Focus-visible and target-size checks for play, pause, stepper, set-point,
  range, record, export, and delete controls.
- 320 px, 414 px, desktop, 200% text, reduced-motion, light, and dark checks.
- Automated accessibility scan of normal, recording, paused, capability-error,
  playback-error, and export-fallback states.
- Playwright screenshots of the same states with deterministic data.

## Follow-up implementation review — 2026-07-12

The critical and major interaction findings above have implementation and
automated evidence: lifecycle teardown, result-media verification/export,
pause/resume with a visible rest timer, source preview/playhead/range loop,
the current-key stepper and queued-key copy, plus timestamped pitch charts with
compact octave labels and recorded review. The source picker is now centered,
and light/dark 320 px reflow is covered by Playwright.

Two release gates intentionally remain open rather than being scored as passed:

- Real-device listening for offline key-render quality and a two-minute range
  of shifts. CI can prove cancellation and failure behavior, not audible quality.
- iOS Safari and the selected mobile app container for import, microphone and
  camera permissions, playback verification, and the system share/save sheet.

The optional gstack visual-browser binary is not installed, so visual evidence
uses the available Playwright Chromium runner. An axe-core scan and the manual
keyboard/screen-reader release pass are still required before a public launch.
