# Release-hardening addendum

Status: approved scope — 2026-07-11

This addendum makes the approved first-release requirements in
`local-vocal-practice-pwa.md` executable as release gates. It does not add a
server, account, music catalogue, lyric import, or source-melody extraction.

## Release gates

| Gate | Required user-visible behavior | Acceptance evidence |
| --- | --- | --- |
| Template workflow | A user can filter local templates, create or reopen one, choose a range from an accessible waveform control, edit its settings, and deliberately delete it. (Superseded from R1-4: songs are added from a file and managed in 내 곡; ranges, key, tempo, repeats and rest are set in Practice — `specs/redesign-2026-11.md` §4 "R1-4 구현 기준".) | Unit/UI tests cover filters, range conversion, editing, and confirmation; browser flow uses a local audio fixture. |
| Recording durability | Before capture, the app shows a headphone notice and checks available quota when supported. It caps capture at ten minutes; quota failure preserves a recoverable partial result, which the user can export or discard. | Unit tests simulate quota and recovery; browser tests cover the visible states. |
| Vocal feedback | Generated warm-ups render the current target note. The user can save a local A4 calibration offset; imported songs show the user's live pitch against an optional automatic reference estimate that is labelled as an estimate (practice-reliability-and-ux.md "Target-note feedback and take summary"). | Detector, settings, and UI tests cover target and calibrated note labels. |
| Key shift | Key controls are enabled only after local capability and short processing preflight succeed. A failed preflight leaves unshifted playback usable and explains why. (Superseded 2026-11-28: no processing trial runs; key/tempo controls follow the AudioWorklet and memory checks only, and a failed render at play time disables shifting through the render-failed path. See redesign-2026-11.md §4 R1-4 "곡 바로 열기".) | Deterministic preflight tests plus manual tone/duration and two-minute target-device checklist. |
| Release boundary | The static app sends no user media or metadata to the network. Production delivery has a CSP that only allows self resources and an optional configured isolated ad frame; launch-ad consent is user-controllable. | Static policy tests, build inspection, and deployed-origin checklist. |
| Native delivery | The same compiled web bundle can be delivered in chosen iOS and Android containers without a separate media or cloud implementation. | Capacitor configuration, both native projects, and simulator build/install evidence. |

## Template workflow

(Superseded from R1-4 by `specs/redesign-2026-11.md` §4 "R1-4 구현 기준": the editor, its waveform range inputs and the Home filters are gone. Range rules live in Practice (S4b, `specs/practice-reliability-and-ux.md` "Practice range fine-tune"); 내 곡 reopens, renames and deletes songs with a confirmation; deleting a song still removes its local source Blob only after confirmation.)

1. After a song is decoded locally, the editor receives a normalized peak list
   and source duration. It renders an SVG waveform with two labelled range
   inputs in seconds. The numerical inputs remain available as the keyboard
   and precise-entry alternative.
2. Dragging or typing a boundary clamps it to `[0, duration]`; saving requires
   `end - start >= 0.5`. An empty range means full-song practice.
3. Home exposes `전체`, `노래`, `워밍업`, and `최근` local filters. Recent means
   the most recently updated templates, capped at six in the home list.
4. A saved template opens in an editor with the stored name, key, loop, rest,
   and range. Saving updates the original record. Deleting a template requires
   a confirmation state and removes its local source Blob only after the user
   confirms.

## Recording durability

1. Selecting Record opens a local preflight notice. The user must explicitly
   choose `녹음 시작`; the notice explains headphone use and that the source
   track is not included in the export.
2. Where `navigator.storage.estimate` is available, capture starts only with at
   least 200 MB of headroom. An unavailable estimate does not block capture.
3. The recorder automatically stops at ten minutes. Any chunk write failure
   stops media tracks, retains chunks, and returns a recoverable partial result.
4. On boot, incomplete local recording drafts are listed before Home. Each can
   be recovered for local preview/export or permanently discarded. No recording
   is deleted as a side effect of recovery.
5. Result deletion opens an in-app confirmation; the recording is removed only
   after confirmation. Browser-native `confirm()` is not used.

## Vocal feedback and key shifting

1. Warm-up practice shows a target-note label for the generated note currently
   being played, and in the live-pitch chart a horizontal target line when that
   note is within the chart window or a directional edge marker when it is
   outside the window (see `practice-reliability-and-ux.md`, Practice feedback
   and recorded review, criterion 10). Song practice never claims to know the
   source melody.
2. Calibration stores an integer cent offset from -100 through +100 in local
   settings and is applied only to displayed/detected pitch labels and cents.
3. A key-shift preflight is a local 15-second processing trial after AudioWorklet
   and memory checks. Any error or timeout disables the key buttons for that
   source while leaving normal playback available. (Superseded 2026-11-28: no processing trial runs; key/tempo controls follow the AudioWorklet and memory checks only, and a failed render at play time disables shifting through the render-failed path. See redesign-2026-11.md §4 R1-4 "곡 바로 열기".)
4. Automated tests validate the decision logic. Manual release evidence is
   required for the tone, duration, and two-minute target-device checks from
   `local-vocal-practice-pwa.md`; it cannot be fabricated in CI.

## Non-goals for this hardening cycle

- Automatic vocal-separation, lyrics, a target melody for commercial music,
  cloud backups, accounts, or a real ad network integration.
- Safari or Firefox production support before their separate media checks pass.
- Claiming a production release without the manual-device and deployed-origin
  evidence stated above.

## Native container delivery

1. iOS and Android use the web bundle built locally from this repository
   through a Capacitor container (the Android Play bundle uses its
   `android-release` build mode, which differs only in the AdMob IDs (app ID and banner ad unit ID) and the
   ad mode marker, `local-vocal-practice-pwa.md` "Native app ads" item 7). No native path may upload source audio, recordings,
   pitch data, templates, or telemetry. The Google Mobile Ads and User
   Messaging Platform SDKs in the Android app (with the Google measurement API
   they depend on) are the only native components that send device data, under
   `local-vocal-practice-pwa.md` "Native app ads" (amended 2026-10-29).
2. The container allows only the explicit camera and microphone capabilities
   required by the existing local recording flow, plus the permissions the
   pinned AdMob and UMP SDK versions and the AndroidX libraries merge into the
   Android app (including AndroidX's app-internal
   `DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`), listed in the repository and
   compared by the release gate (see "Native app ads" item 8). It must not request a
   permission before the student explicitly enters Practice. Practice entry
   initiates microphone pitch monitoring; camera permission remains deferred
   until the student explicitly chooses camera recording. iOS camera and
   microphone purpose text is localized for the six supported app languages.
3. `npm run build:ios` and `npm run build:android` first build the web bundle,
   then synchronize it into the corresponding container. The iOS Simulator
   build must succeed before an iOS release candidate; Android compilation must
   succeed before an Android release candidate.
4. A native build is not a substitute for the manual media rows in the release
   checklist. Physical-device permission, audio-route, export/share, and key
   quality results remain release gates.
5. Before the iOS WebView is ready, the native launch screen shows a non-empty
   branded preparation surface instead of a blank or opaque splash image.
