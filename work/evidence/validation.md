# Validation evidence — 2026-07-12

## Current reliability and UX run

Latest execution after the practice transport, verified-result/export flow,
source preview editor, timestamped pitch charts, manual local reference-pitch
templates, and local offline key-render boundary:

```text
npm test
Test Files  24 passed (24)
Tests  151 passed (151)

npm run typecheck
exit 0

npm run build
exit 0

npm run test:e2e
3 passed (320 px light/dark reflow, fake microphone/camera record and export,
manual local reference entry and legend)

python3 ux-ui-agent-skills/scripts/lint_hardcodes.py src/styles.css src/ui/app.ts src/main.ts
OK: no hardcoded values found.

python3 ux-ui-agent-skills/scripts/check_no_emoji.py src/ui/app.ts src/styles.css src/main.ts specs/practice-reliability-and-ux.md
OK: no emoji in UI output or taste files.
```

The current suite covers result-media verification before controls are shown,
retained-media export failure messaging, browser download export, source
playhead/range loop, saved-source preview restoration, song pause/rest timer,
key-render cancellation, offline shift cache validity, a compact pitch axis with
unvoiced time gaps, manually entered held reference notes, next-pass key
transposition, target-line gaps, reference-priority viewport fitting, recorded
pitch review, and light/dark narrow reflow.

## Manual reference-pitch review and audit

- The user enters reference notes from a piano at the local preview playhead;
  the source file is never analysed for melody.
- Repeated entries at the same time replace the previous note. Reference events
  are local template data and old templates without the optional property remain
  readable.
- During practice, the orange dashed stepped path uses the active source-song
  position and the semitone shift that actually started the pass. A queued key
  update does not move it early.
- Sequential SDD review found and corrected one visible risk: a transposed
  target below the previous C4 lower edge could have been clipped. The viewport
  now moves by adjacent natural notes until the target is visible, while keeping
  the compact one-octave range.
- Static UX checks passed: no new hardcoded component values, no blocked
  pictographs, and measured dark-practice contrast is 7.61:1 for the orange
  reference and 7.93:1 for the blue live curve. The plugin's standalone
  real-render script could not load its own Playwright dependency, so that
  particular script did not supply evidence; the project Playwright suite did.

| SDD clause | Code / test evidence |
| --- | --- |
| Local held events and legacy records | `reference-pitch.test.ts`, `local-store.test.ts`, `app-runtime.test.ts` |
| Preview-playhead piano entry and edit safety | `app.test.ts` and the local editor state; only the reference fieldset rerenders, so the preview media element remains outside the update boundary |
| Dashed reference versus blue live line | `pitch-chart.test.ts`, `app.test.ts`, `styles.test.ts`, and local-WAV Playwright flow |
| Actual pass key and source position | `engine.test.ts`, `app-runtime.test.ts`, `main.ts` source-time handoff |
| Empty template fallback and viewport edge | warm-up Playwright flow, `pitch-chart.test.ts`, `app.test.ts` |

Sequential read-only review and conformance audit found no remaining
critical/high issue after the viewport correction above. This is not a
physical-device certification.

This evidence is browser and fake-media coverage only. It does not clear the
physical-device, real-audio, iOS/WebView, or deployed HTTPS gates below.

## Historical hardening run

## Automated checks

Executed from the repository root:

```text
npm test
Test Files  18 passed (18)
Tests  78 passed (78)

npm run typecheck
tsc --noEmit
exit 0

npm run build
vite v8.1.4
27 modules transformed
built in 70ms
```

The test suite covers local template and recording storage, interrupted-recording
recovery, song-segment validation, loop/rest scheduling, pitch math and a local
YIN-style microphone frame, pitch-shift capability decisions, microphone-before-
camera requests, audio-only fallback, local recording result UI, generated
warm-up timing, PWA registration, the ad-frame consent boundary, System/Light/Dark
theme persistence, once-per-session launch-gate state, piano-like lip-trill
partials, and the narrow-mobile body-width contract.

## Local network-boundary scan

```text
rg -n "\b(fetch|XMLHttpRequest|sendBeacon|WebSocket)\b" src public --glob '!public/sw.js'
```

Result: no matches. The excluded service worker has the intentional same-origin,
HTTPS-only shell `fetch` handler; it does not read or proxy user media.

## Browser smoke check

### Playwright media flow

`npm run test:e2e` starts a dedicated Vite server at
`http://127.0.0.1:4173`, grants Chromium fake microphone and camera
permissions, then exercises generated warm-up → recording notice → start →
save → verified local result → browser-download export. A second Playwright
flow verifies that the shell has no horizontal overflow at 320 px in dark and
explicit-light themes. They passed on 2026-07-12. This verifies browser UI and
fake-media behavior, but fake devices cannot substitute for the physical-device
checks below.

## Design checks

```text
python3 .../lint_hardcodes.py src/styles.css src/ui/app.ts
OK: no hardcoded values found.

python3 .../check_no_emoji.py src/ui/app.ts src/styles.css specs/lesson-note-redesign.md
OK: no emoji in UI output or taste files.
```

The optional gstack visual-browser binary is not built on this machine. The
available Playwright browser was used for responsive and fake-media evidence.

## Device media release gate still requiring physical-device evidence

These checks need a real Android/desktop browser, headphones, and a test audio
file; they were not represented as passed by this local smoke check:

- Microphone permission, A4 test-tone note/curve response, and denial copy.
- Camera+microphone export: verify sampled video frame includes the pitch
  overlay and exported audio contains microphone only.
- Camera denial and unsupported video codec: verify audio-only output.
- Tempo-preserving pitch shift: 440 Hz at every supported semitone within
  ±20 cents; 15-second musical-duration check; two-minute minimum Android
  playback at −12, −6, +6, and +12 without underruns.
- Offline reload after the HTTPS PWA shell is installed.
- iOS Safari and the chosen iOS/Android WebView container: import, background
  permission recovery, result playback, share/save, and audio-only fallback.
- Manual reference template on Android/iOS: source-preview playback must remain
  active while adding notes; C4 → E4 → G4 must become B-flat3 → D4 → F4 only on
  the next loop after queuing −2; verify the dashed target gap before its first
  event and its distinction from the blue live curve.
