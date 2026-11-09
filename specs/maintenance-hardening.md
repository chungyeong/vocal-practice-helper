# Maintenance hardening

Status: approved — 2026-07-16

## Goal

Make the current local-first application safe to update and extend without a
wholesale UI rewrite. This addendum closes confirmed cache, persistence, media,
state, localization, native-test, and toolchain gaps while preserving the
existing product scope and local-only privacy boundary.

## Scope and non-goals

- The approved automatic reference-analysis contract is explicit user action;
  selecting or decoding a file never starts analysis.
- Existing templates, recordings, settings, source files, and native container
  behavior remain compatible.
- The work may extract focused helpers needed for atomic persistence, media
  cleanup, or localized state updates. Replacing the rendering architecture,
  changing the visual design, adding accounts/cloud services, or adding a new
  production dependency is out of scope.

## Update and persistence safety

1. Service-worker activation deletes only superseded `vocal-practice-shell-*`
   caches and preserves unrelated cache namespaces. Fetch handling reads from
   the current shell cache, never from an older application cache.
2. An open local database connection closes on `versionchange`. An upgrade
   blocked by another tab rejects bootstrap with an actionable local-storage
   error instead of leaving the preparation shell pending indefinitely; a late
   success after rejection is closed.
3. Practice title and repeat/rest changes update only their owned fields against
   the latest stored template. Concurrent changes are serialized by IndexedDB
   transactions and cannot overwrite one another. The canonical saved template
   is returned to the UI and active runtime.

## Recording lifecycle safety

1. Default recording selects a playable audio-only container and requests only
   microphone permission. Camera mode requests camera only when an exact
   recordable and playable video container exists.
2. If camera mode cannot produce a compatible video result, the student is told
   before capture continues as audio-only. Camera denial also produces an
   explicit audio-only fallback message.
3. After any media track is acquired, failure during composition, draft
   creation, recorder construction, or recorder start stops every acquired
   track and composition. A newly created empty draft is discarded.
4. A recording-chunk write failure stops the recorder, composition, microphone,
   and camera immediately, reports the failure to the UI, and retains only a
   draft that contains recoverable chunks. Cleanup and stop operations are
   idempotent under racing user and failure paths.

## Practice and localization state

1. Enter and focus loss share one idempotent title commit path. A single edit
   causes at most one in-flight persistence operation and a rejected operation
   restores the last canonical title.
2. Starting a new run from `idle` after completion resets the live pitch window,
   full-practice low/high range, and adaptive viewport before accepting new
   samples. Pause and resume do not reset them.
3. Every post-render app-owned update uses the active locale, including
   transport, result verification, live pitch status, warm-up target, practice
   summary, recording button, and fallback messages. User-authored content and
   musical values remain unchanged.

## Residual progress and localization hardening

Status: approved amendment — 2026-07-17

### Bug contracts

| Finding | Expected | Actual | Root-cause hypothesis | Regression criterion |
| --- | --- | --- | --- | --- |
| Multi-pass warm-up progress | Practice shows the one-based pass that has actually begun. It remains on the completed pass throughout inter-pass rest and advances when the next pass's first note starts. | The warm-up schedules every pass, but exposes only target-note strings, so the Practice header remains on pass 1. | Warm-up generation flattens passes into note timings and the playback callback omits pass metadata; only the song scheduler reaches `setPracticePass`. | A two-pass schedule emits structured pass 1 and pass 2 starts at their first-note boundaries, emits no pass advance during rest, and drives the visible header to the same values. |
| Non-Korean Practice leakage | Manual-reference legends, complete pitch-shift capability explanations, and playback capability/runtime failures use the active locale in all six supported locales. | Manual-reference Practice copy and composed capability text remain Korean, while some runtime failures arrive as display-ready Korean `Error.message` values. | The manual legend is absent from the localized contract, capability reasons are free-form strings later concatenated with Korean UI copy, and playback failures cross the runtime/UI boundary without a typed reason. | Locale-matrix tests show no Korean leakage for these app-owned states and prove user-authored text and musical values are unchanged. |

### Interfaces and behavior

| Boundary | Required contract |
| --- | --- |
| Warm-up schedule | Each scheduled note retains its one-based `pass`. Playback exposes a structured progress event containing at least `type`, `pass`, and the run's `totalPasses`; target-note data remains explicit rather than encoded in display text. |
| Warm-up pass start | Exactly one pass-start event is delivered when that pass's first scheduled note actually starts. Buffer loading, scheduling, and silent rest do not advance the pass. Stopping or replacing a run cancels its pending progress callbacks. |
| Practice pass state | Entering Practice and starting a fresh warm-up run reset the visible pass to 1. An active run preserves its pass through rest, repeat-setting persistence, capability updates, and unrelated rerenders. Its total-pass snapshot remains stable for the pass in progress; a repeat-setting change governs the next scheduler boundary (`practice-reliability-and-ux.md`), so the next pass and the rest before it show the changed total. (Amended 2026-11-09: the run-long snapshot showed "3/3" while passes 4–5 played.) |
| Capability failures | Pitch-shift capability and render/preflight failures cross module boundaries as a finite typed reason, not localized or display-ready prose. The UI formats the complete capability explanation, including original-key availability, through the active locale. |
| Playback failures | App-owned playback failures expose a finite typed reason on the structured runtime event. Unknown external failures use a localized generic fallback; arbitrary external error text is neither treated as a translation key nor machine-translated. |
| Reference legend | Manual and automatic reference legends are typed variants formatted by the local catalog in `ko`, `en`, `ja`, `zh-CN`, `zh-TW`, and `es`. (Superseded in Practice 2026-11-09: the R1-1 lane shows the `추정 기준` badge instead of a legend, `specs/redesign-2026-11.md` §5-1; the legend copy is no longer rendered and is removed with the editor in R1-4.) |

Pass values are clamped to the active run's declared range. A zero-rest boundary
still advances only at the next pass's first-note callback. A stale callback
from a stopped or replaced run must not mutate the new run. Locale selection is
read when visible copy is produced, so changing language does not require
restarting Practice. Template names, uploaded filenames, note names such as
`C4`, cents, semitone values, MIDI values, and other user-authored or musical
data are never translated or modified.

This amendment does not redesign warm-up transport or pause behavior, change
the musical schedule, alter the song scheduler, add dependencies, or replace
the rendering architecture.

## Native app media and bundle packaging

Amended 2026-10-28 after the first Android-emulator run of Practice.

The Android app is the same `dist/` bundle inside Capacitor's WebView, so a
web feature only works there if the native layer lets it through.

1. Microphone and camera: the Android manifest declares every Android
   permission that the bundled Capacitor WebView bridge requests before it
   grants a page's audio or video capture (for audio capture this includes
   `MODIFY_AUDIO_SETTINGS` as well as `RECORD_AUDIO`; for video, `CAMERA`).
   Android cannot grant a permission the manifest does not declare, and the
   bridge denies the page's whole capture request when any permission it
   requested is not granted. A declaration inside an XML comment, or one
   limited by `android:maxSdkVersion` or removed with `tools:node="remove"`,
   does not count. The manifest still requests no
   media-library or storage permission.
2. Bundle files: every file the production build emits is packaged into the
   Android app. Android asset packaging drops files and directories whose
   names start with a dot, so the build emits none. A chunk whose generated
   name would start with a dot (for example one named after a dependency's
   `.dist` directory) is written without the leading dots. This includes the
   key and tempo processing modules, so their capability check does not fail
   only in the app.

## Verification and maintenance contract

1. Regression tests prove every clause above failed before its implementation
   and pass afterward. Browser E2E explicitly selects camera mode, verifies a
   video result with fake media, and derives permission origin from the active
   Playwright base URL.
2. The Android instrumentation smoke test asserts the configured application ID
   `com.vocaldrill.app` (amended 2026-10-29, see
   `local-vocal-practice-pwa.md`); delivery automation must not present the generated
   Capacitor placeholder test as native coverage.
3. The repository declares Node 26 and the lockfile-generating npm version
   (the npm bundled with the pinned Node 26 release).
   `npm test`, `npm run build`, browser E2E, and diff checks are release gates.
   The CI diff gate examines the committed event range from its base or previous
   revision through the current revision; checking only the clean CI worktree is
   not an acceptable substitute. Artifact upload and download actions use the
   protocol generation supported by the configured Gitea artifact backend.
   Boolean workflow-dispatch inputs are evaluated as booleans so an explicitly
   selected preview deployment is not silently skipped.
4. No completed gate may claim physical-device media, installed-PWA upgrade, or
   signed native-release approval without the existing manual evidence.

## Acceptance criteria

1. All approved SDDs agree that reference analysis is explicitly initiated.
2. Cache rollover and IndexedDB blocked-upgrade regression tests pass.
3. Recording startup and writer failures leave no live capture track or
   unrecoverable empty draft, and camera fallback is visible.
4. Concurrent title and repeat updates both persist; Enter commits once.
5. A completed run can restart with an empty pitch range and localized controls.
6. Unit, type, build, browser, review, and conformance gates are green with no
   open critical or high finding.
7. A multi-pass warm-up advances the localized Practice header only at actual
   pass starts, preserves it through rest and rerenders, and resets it for a
   fresh run.
8. All six locales render typed manual-reference, capability, and playback
   failure states without translating or modifying user-authored or musical
   data.
9. The Android manifest covers every permission the bundled Capacitor bridge
   requests for audio and video capture, and a production build emits no
   dot-named file or directory while still emitting the key and tempo
   processing chunk.
