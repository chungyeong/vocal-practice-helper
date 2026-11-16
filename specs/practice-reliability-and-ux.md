# Practice reliability and cross-platform UX addendum

Status: approved scope — 2026-07-12

This addendum extends `local-vocal-practice-pwa.md` and
`release-hardening.md`. It keeps the app local-first: source audio, recording,
pitch frames, and rendered audio stay on the device. It adds no account,
server-side media processing, cloud sync, song catalogue, or lyric import.

## Goal

Make practice playback, recorded results, and export reliable before replacing
the editor and practice UI with a usable, accessible control surface that works
unchanged in the PWA and a future iOS/Android web-container package.

## Supported-platform boundary

The web app is the source of truth. All production behavior uses standard Web
APIs behind small capability ports; an app container may supply an equivalent
port but does not fork the practice flow.

| Capability | Web/PWA implementation | App-container equivalent | Required fallback |
| --- | --- | --- | --- |
| Media capture | `getUserMedia` + `MediaRecorder` | Same APIs in WebView, or equivalent bridge | Audio-only capture or a clear unsupported state |
| Result playback | HTML media element | HTML media element | A visible media error, never a false success message |
| Export | Web Share with a local `File`, then download link | Native share/save-sheet port | Explain that export is unavailable; do not delete local media |
| File import | File input | Native picker feeding a `File`/Blob | Keep local source selection available |

Safari and Firefox remain experimental until the manual media gate passes. This
addendum does not claim their recording, export, or tempo-preserving key-shift
paths as production-ready.

## Local source persistence compatibility

1. A selected source file remains entirely on-device when its template is
   saved. The persistence format must work in Chromium, WebKit/Safari, and a
   future mobile web container without a network fallback.
2. Source bytes are persisted as a structured-clone-safe `ArrayBuffer` with
   their MIME type, then reconstructed as a `Blob` before decoding or playback.
   This avoids WebKit failures when directly storing a `Blob` or `File` in
   IndexedDB.
3. Existing Chromium entries that contain the previous direct-`Blob` form
   remain readable. Failed persistence must keep the editor open with a clear
   error and must not claim that a template was saved. (From R1-4 the editor is
   gone: a failed add-song save shows the reason where the file was picked and
   saves nothing, `specs/redesign-2026-11.md` §4.)
4. Automated checks prove a newly saved local source has no direct `Blob`
   payload, can be reopened as an equivalent `Blob`, and lets a reference-pitch
   template reach Practice in WebKit.

## Playback lifecycle

1. Practice has five mutually exclusive states: `idle`, `playing`, `paused`,
   `resting`, and `paused-rest`.
2. `Pause` during a song retains the current pass, key, resolved segment, and
   playback offset. `Resume` restarts exactly at that offset; it never creates a
   new pass.
3. `Pause` during rest freezes the remaining rest time. `Resume` continues the
   same countdown and does not start audio early.
4. Before navigation away from Practice, starting another template, opening a
   result, or disposing the app, the runtime stops the song or warm-up, clears
   scheduled rest/countdown callbacks, stops pitch monitoring, and pauses any
   active source-preview media before its element is removed or its object URL
   is revoked. A result page must never have source playback running.
5. The scheduler emits pass, rest-start, rest-progress at 100 ms granularity,
   paused, and complete state. The UI uses structured state rather than parsing
   status text.
6. A saved song template exposes its repeat count and pre-repeat rest in
   Practice, not only while the template is first created. A confirmed change
   persists locally and updates the active session. If playback is active, the
   current song pass and any rest countdown already in progress are preserved;
   the changed values govern the next scheduler boundary and every later pass.
7. A transport may optimistically show `Pause` while a local source is starting,
   but if audio start or shifted rendering fails, the runtime emits a structured
   playback-failure event. Practice returns to `Play`, stops the scheduler, and
   keeps the actionable error visible. A failure must never leave the UI
   implying that audio is playing.
8. (Superseded 2026-11-09 by `specs/redesign-2026-11.md` §5-1: the title is a
   one-line header label; it is edited in the S4a practice settings sheet and
   saved when the sheet closes. The save, revert, and runtime-update rules below
   still apply to that field.) The Practice title is a directly editable field, without a separate edit
   action. Keyboard and pointer users can focus it in place; a non-empty changed
   value saves on Enter or focus loss. The saved template, the active runtime
   template, and the visible title update together without interrupting a
   current pass or rest countdown. A rejected save restores the prior title and
   exposes the error.
9. When the configured final repeat completes, the transport visibly returns to
   `Play`. Starting it again creates a new first pass; the screen must never
   remain stranded on `Pause` after a completed practice.
10. Transport commands (start, pause, resume, stop) may arrive in any order and
   at any time, including while the audio context is still resuming or a
   shifted render is pending. The resulting session state, the visible
   transport, and the audible output always follow the last command: after
   `Pause`, no audio requested by an earlier start or resume becomes audible,
   no "playing" message is shown, and a later `Resume` continues from the
   retained offset; after stop, nothing requested by the stopped run becomes
   audible. A `Resume` whose audio cannot start (render failure, timeout, or a
   context that cannot resume) is a playback failure handled exactly like a
   failed start (clause 7).
11. Every practice run, every opened template, and every loaded source has its
   own identity. When the student opens or starts another template before the
   previous one finished loading, decoding, or preflighting, only the latest
   one becomes the current template, decoded source, and key/tempo
   capability. A start, completion, preflight, render, or failure that belongs
   to an earlier run, template, or source never changes the current run's
   state, transport, key and tempo availability, rendered-buffer cache, or
   messages, and never reports `playing` for a cancelled run.
12. If the system suspends or interrupts the playback audio context (not
   because the student paused) while a song session is playing, starting a
   pass, or resting, Practice stops all audible output, enters `paused` (pass
   and offset retained) or `paused-rest` (remaining rest retained), and tells
   the student that playback was interrupted. The audio stays silent even if
   the system later resumes the context on its own; only the student's
   `Resume` continues. A warm-up, which has no pause, stops every scheduled
   note immediately, returns the transport to `Play`, and shows the same
   message; it never keeps sounding or advancing target notes. An interruption
   while idle or already paused changes nothing and shows no message.
13. When the app or browser tab goes to the background (the document becomes
   hidden) during Practice, playback stops sounding. A song session that is
   playing, starting a pass, or resting enters `paused` (pass and offset
   retained) or `paused-rest` (remaining rest retained), as the student's
   `Pause` would; a warm-up stops every scheduled note and timer and returns
   its transport to `Play`. Practice tells the student, in the current
   locale, that playback was paused because the app went to the background.
   Returning to the foreground never continues on its own; only the
   student's `Resume` or `Play` does. A start that is still preparing when the
   document is hidden (decoding, rendering, or resuming the audio context)
   never becomes audible while hidden or after returning: a song start or
   `Resume` still waiting for its audio settles as paused, and a warm-up
   still loading its samples or resuming its audio context settles as
   stopped with its transport on `Play`. Going to the
   background while idle, already paused (including a system interruption
   that arrived first, whose clause 12 message stays), or outside Practice
   changes nothing and shows no message. If pausing fails, Practice stops the
   song or warm-up and shows the playback failure message, so nothing keeps
   sounding. A recording in progress and the pitch monitor are not changed by
   this rule. (Amended 2026-10-29:
   playback previously kept sounding in the background, observed on the
   Android app.)

## Recording, playback, and export truthfulness

1. Recording defaults to microphone audio plus the separately stored, full-size
   pitch review graph. The student may explicitly opt into a camera-inclusive
   recording; only that choice requests camera permission. The source song is
   never included in either result.
2. A video container is eligible only when the device reports that it can both
   record and play that exact MIME type. If no compatible video container exists,
   the app tells the student before capture and records audio-only instead.
3. The result view verifies the local Blob with the matching HTML media element.
   It shows playable controls only after metadata is available. A media error
   shows a recoverable explanation and keeps the local Blob available.
4. Export creates a local `File` from the recording Blob. A capable Web Share
   implementation opens the system share/save sheet. Otherwise a same-origin
   Blob download link is used. The UI says which action is offered; it never
   asserts that a file was saved after a browser-level handoff.
5. An export or playback failure never deletes the source recording. Audio-only
   is an explicit result type, not a silent substitute for a failed video.
6. Opening a saved recording from Settings loads its Blob and pitch review
   samples from local storage only and shows the same result view as after
   recording. While it loads, that row shows a busy state that survives
   re-renders; a second tap does not start a second load, and a row whose
   deletion is in progress cannot be opened. A recording that is missing, or
   unreadable (its stored media is not a non-empty Blob, or no object URL can be
   created for it), shows an actionable message in Settings and does not
   navigate; a missing one leaves the list. A stored Blob the browser cannot
   decode follows clause 3 on the result view. The latest open intent wins, as
   for templates in Playback lifecycle 11: an open that completes or fails after
   the student left Settings, opened another recording, or started deleting all
   local data shows nothing; settings changes made on Settings meanwhile (theme,
   language, ad consent, calibration) and deleting a different row do not cancel
   it. Back from that result view returns to Settings (with a freshly loaded
   list) and is labelled as such. Leaving any result view releases its object
   URL exactly once and drops the recording from the app, so the result view
   cannot show it again. Deleting from that result view returns to Settings
   without the row.

## Failure visibility

1. Every student action that fails shows an actionable message, in catalog
   copy (never raw error text), on the view the student is on when it fails
   (Home, 내 곡, Practice, Result, Settings; the Editor and Warm-up editor were
   removed in R1-4, `specs/redesign-2026-11.md` §4). A failure is
   never only logged, swallowed, or written to an element the current view
   does not render, and a message survives unrelated re-renders of the same
   view until the student navigates or starts another action. Exception: the
   launch gate's "seen" flag is a convenience; failing to store it lets the
   student proceed and is not reported.
2. A settings change (theme, language, ad consent, microphone calibration)
   whose save fails reverts that setting's control and applied state to the
   last stored value and says the setting was not saved; other settings are
   untouched. Saves are applied in order, rapid changes of one setting save
   its latest value, and a settings failure is reported and reverted even
   after the student left Settings (on the current view's message area).
3. A failed template deletion never leaves an open dialog without a message;
   a deletion that succeeded but whose list refresh failed says the item was
   deleted and the list could not be refreshed.
4. When the recovery list cannot be loaded, Home shows that failure instead
   of the stale list; entering Home retries once, and a successful load shows
   the fresh list and clears the message. Exception: if the first load at
   app start fails, the app shows the startup failure screen (local storage
   is unusable) instead of Home.
5. A failure that arrives after the student started another action is not
   shown on the newer view (settings saves excepted, see 2).

## Key-shift & tempo quality gate

Every rule below applies equally to the semitone key control and the explicit
pitch-preserving tempo control (50–100%): both share the same pre-render path,
single-buffer cache, pending semantics, and failure degradation.

1. Key change remains tempo-preserving, tempo change remains pitch-preserving,
   and both apply at the next pass boundary.
2. The app locally renders the resolved practice segment for the requested key
   and tempo before it is played. It retains only the current source buffer and
   one requested rendered buffer in memory; requesting another key or tempo
   replaces the cached rendered buffer. Concurrent requests for the same
   source, segment, key, and tempo share one in-flight render. A render that
   was requested for a previously loaded source never enters the cache, never
   plays, and never disables shifted playback for the current source.
3. While the render is being prepared, the next-pass key and tempo controls are
   visibly pending and playback of the current pass remains unaffected.
4. A failed render, timeout, non-finite output, or detected processor underrun
   of a render that is still the current request for the current source
   disables shifted and slowed playback for that source while normal
   original-key, original-tempo playback remains usable. The UI explains this
   state.
5. Automated checks cover state and failure handling. Release evidence still
   requires the 440 Hz, duration, and two-minute real-device checks stated in
   `local-vocal-practice-pwa.md`.

## Practice range fine-tune

(Amended 2026-11-10: the Editor named below was removed in R1-4; its time format and range rules now apply to Practice, the S4b sheet and 내 곡 sections (`specs/redesign-2026-11.md` §4, §5-5). Reference analysis runs on the whole song (§4 "자동 기준 분석"))

1. Practice of a saved song shows its practice range start and end in the
   Editor's time format with controls that move either one by 0.1 s. A song
   without a saved range starts from the whole source. Warm-ups have no range
   controls. The controls are native buttons of at least the 44 px control
   height; when a control becomes disabled at a limit while focused, focus moves
   to the other control of the same pair.
2. A move keeps the range valid: the start stays at or after 0, the end at or
   before the source duration, and the range at least 0.5 s long (compared at
   millisecond precision); a control that would break this is disabled. A move
   goes 0.1 s from the shown value (the stored value rounded to the nearest
   tenth), so every move changes the shown value, except a last move that clamps
   to the source start or to an exact source duration that is not a whole tenth
   (the end may equal such a duration). The same 0.5 s rule, at the same
   precision, applies to the Editor's range preview and to reference analysis. A
   range equal to the whole source is stored as no range.
3. A move follows the next-pass rule of key and tempo: a pass already playing or
   paused keeps its range, and the moved range governs the next pass boundary
   and every later pass, even if its save has not finished yet. While playback
   is playing or paused, Practice says (on its status line, as for key and
   tempo) that the new range applies from the next pass. A stopped session uses
   the moved range on its next start. The moved range has its own rendered
   buffer; a render for the previous range is never reused for it (Key-shift &
   tempo quality gate 2).
4. A move is saved to the template in place (same id and creation time). Saves
   of one template are serialized and rapid moves save the latest range. If a
   save fails and no newer move is pending, the range shown in Practice and the
   range the session will use revert to the last stored range, and Practice says
   the range was not saved on a line of its own that playback status updates do
   not overwrite (Failure visibility 1). Other saves from Practice (title,
   repeat settings) never change the range shown or used. Opening the Editor or
   Practice for that template waits for its pending range saves (a newer open or
   start still wins), a successful save updates the Home list even after the
   student left Practice, and a save result never replaces a newer range that is
   still pending. A save that settles after the student left that Practice visit
   shows no message and changes no Practice state on the newer view (Failure
   visibility 5); only the Home list data is refreshed.
5. Reference notes keep their absolute source times; moving the range only
   changes which of them fall inside it.

## Editor: source and range selection

(Amended 2026-11-10: superseded — the editor was removed in R1-4. A song is added from a file with defaults and opened in Practice; key, tempo, repeats, rest and the range live in S4a/S4b; the name lives in 내 곡 (`specs/redesign-2026-11.md` §4 "R1-4 구현 기준"). The clauses below are kept for history only)

1. File selection is a centred, keyboard-accessible drop/pick control. After a
   source is decoded it becomes a file summary with filename, duration, and a
   replacement action.
2. The editor plays the full decoded source for selection and exposes a moving
   waveform playhead. Clicking/tapping the waveform seeks; keyboard users can
   use the current-time input.
3. `Set start` and `Set end` capture the current preview time. The user can
   clear the range to return to full-song mode and can preview only the selected
   range after both points are valid.
4. Current, start, and end times render as `MM:SS.t`. Direct entry accepts that
   format and seconds-only numeric input, clamps to the decoded duration, and
   enforces the existing 0.5-second minimum range.
5. Key selection in both the editor and Practice uses a labelled decrement,
   current-value, increment, and original-key control. Disabled/pending state is
   textual and programmatic, not colour-only.
6. A new-song editor keeps an explicit session draft for name, semitone shift,
   repeat count, and rest duration. Selecting or replacing a source preserves
   those values through immediate and asynchronous inspection renders. A source
   replacement clears segment boundaries and reference pitches because they are
   tied to the prior source duration. Opening a saved template seeds the draft;
   opening another new template restores the defaults. Unsaved drafts do not
   persist across a page reload.
7. The editor's key and tempo steppers fit their column at every viewport width
   from 320 px up, in all six locales: when a stepper is too narrow for its
   reset action ("original key" / "original tempo") beside the decrement,
   value, and increment controls, the reset action moves to its own row inside
   the stepper instead of widening the page. A long localized value label may
   wrap onto two lines inside its value box first, keeping the reset on the
   same row. (Amended 2026-10-28: the two-column editor grid previously
   overflowed from 401 px up to 515–620 px, depending on the locale.)

## Practice feedback and recorded review

1. (Amended 2026-11-09 by `specs/redesign-2026-11.md` §5-1: the practice
   layout and transport stay visible during startup; play and record are
   disabled until the microphone is ready, the gate message sits inside the
   lane, and the S4a sheet can open.) Practice is microphone-first. Entering it requests microphone access and
   starts live pitch monitoring once. Until startup succeeds, the screen shows
   only a microphone-required gate; playback, key, repeat, pitch, and recording
   controls are absent. Permission denial or another startup failure leaves the
   gate with an actionable retry. A separate `피치 보기 시작` action does not
   exist.
2. The live chart has a fixed-width time window that advances even when no voice
   is detected. Unvoiced frames create gaps rather than freezing or connecting
   unrelated pitches.
3. (Amended 2026-11-09 by `specs/redesign-2026-11.md` §5-2: axis labels,
   range choices, and the fixed status use the note-notation setting, e.g.
   `3옥 도 · C5` by default in Korean; the recorded-video overlay uses
   scientific names only.) The vertical chart shows one octave at a time: natural-note labels
   `도, 레, 미, 파, 솔, 라, 시, 도` and semitone tick marks. When the current
   pitch remains at an edge, the eight-note window moves by one adjacent natural
   note, never by a full octave jump; hysteresis prevents jitter. A separate
   range summary reports the entire practice session's low and high notes, not
   only the pitches retained in the current fixed-width chart window.
   Students may instead choose an expected highest natural note for the active
   practice. This fixes that exact note at the chart top (for example, C5
   produces a C4–C5 viewport) and disables all automatic vertical movement,
   including movement for a reference line. In Korean, the control and fixed
   status pair the scientific note with familiar vocal-range notation, for
   example `C5 (3옥 도)`; other locales retain the scientific note only. Notes
   outside the fixed window appear only as isolated directional edge markers;
   they never connect to an in-range curve or to another edge marker. Returning
   to automatic mode restores the existing adaptive viewport. This display
   preference is not saved into a template.
4. (Amended 2026-11-09 by `specs/redesign-2026-11.md` §5-3 "R1-2 구현 기준": without a
   target, Practice shows the note name and `입력 대기` / `음높이 분석 중` only;
   the nearest-semitone `거의 맞음`/`조금 높음`/`조금 낮음` words remain for the
   recording overlay.) Each live frame reports its local RMS input level. Status is `입력 대기` for
   silence, `음높이 분석 중` for audible input without a confident periodic
   estimate, or `거의 맞음`, `조금 높음`, or `조금 낮음` for a voiced estimate
   without a target (with a target, see Target-note feedback and take summary
   2), alongside the note and cents. Audible but unvoiced input never creates a
   fabricated curve point. Status is not conveyed by colour alone.
5. A suspended Web Audio context is resumed before Practice becomes ready.
   An AudioWorklet captures ordered microphone blocks independently of main-
   thread painting and accumulates overlapping analysis frames. The frame is
   2,048 samples through 48 kHz and 4,096 samples above 48 kHz; its hop is at
   most one quarter of the frame so both represent roughly 43 ms of signal and
   produce a new candidate about every 11 ms. Allocation-heavy pitch detection
   runs outside the audio rendering callback. An acknowledgement/credit
   protocol bounds the Worklet-to-main MessagePort as well as the detector
   queue: at most one frame may wait behind the frame currently being handled,
   and newer input replaces stale queued input so UI load cannot create an
   ever-growing latency backlog. The visible status is decimated to at most 25
   updates per second. A processor error, ended microphone track, or audio
   context that leaves `running` is a runtime failure. Every acquired media,
   worklet, worker, port, blob URL, and audio-context resource is released
   after startup or runtime failure.
6. The detector first applies the benchmarked RMS/noise-floor, vocal-range, and
   clarity gates. The adaptive floor learns low-clarity noise and decays during
   sustained silence so earlier noise cannot lock out a later voice. From
   silence, a pitch becomes voiced only after two successive candidates agree
   within 50 cents. A change of three semitones or more requires three agreeing
   candidates; an accepted change of five semitones or more begins a new graph
   segment. Inconsistent candidates are gaps. Four hundred milliseconds without
   a voiced candidate expires the previous pitch so a new vocal onset is not
   compared with stale history. This keeps confirmation delay below 80 ms at the
   normal hop while rejecting isolated harmonic and noise estimates.
7. A single voiced frame is rendered as a visible point. Unvoiced gaps remain
   disconnected, and adjacent voiced samples that differ by five semitones or
   more start separate graph segments instead of a vertical connecting line.
   Starting or stopping a recording does not restart, interrupt, or stop the
   already-running Practice pitch monitor. If that monitor fails at runtime,
   active playback or recording is finalized before the retry-only microphone
   gate replaces its controls.
8. Video recording overlays the same current-note, state, time-window chart,
   and octave labels used in Practice. Audio-only recording stores timestamped
   pitch frames and renders the equivalent review chart on the result page.
9. When a local estimated reference is available, the chart distinguishes it
   from the student's detected pitch in text and by a dashed grey line
   (amended 2026-11-09, `specs/redesign-2026-11.md` §5-3 R1-2: previously orange). The
   estimate is used as a practice target only where it is labelled as an
   estimate (see Target-note feedback and take summary); it is never presented
   as exact. When the playback position is unknown or not finite, no reference
   pitch is shown.
10. A warm-up target-note lane is drawn with the same vertical projection and
   horizontal extent as the live-pitch curve in the same chart, so a correctly
   sung target note overlaps the lane, and the lane follows every viewport
   move (automatic or fixed-highest). A target outside the current viewport is
   shown as a directional edge marker, like other out-of-window notes.
11. Re-rendering the Practice screen while the microphone keeps reporting
   pitch (for example when recording starts or stops, a recording mode
   changes, key and tempo availability changes, or the fixed highest note
   changes) keeps the latest note, status, live curve, and reference line
   visible; it never resets them to the empty no-pitch state. Starting
   another run after a run has already played (replay), or retrying the
   microphone after a failure, clears the curve and shows the empty state until
   the next detected frame; the first run after entering Practice keeps what
   the student sang before pressing Play.
12. Pitch display work stays bounded so it cannot stall audio or input:
   - a live sample update rebuilds the chart axis only when the viewport
     changes, and its cost grows with the samples visible in the chart window,
     not with the session length, and at most logarithmically with the number
     of reference events (reference lookups use the sorted event order, not a
     scan per sample; stored reference events are returned sorted by time);
   - the result-page pitch review is linear in the number of recorded samples.
   Deterministic tests pin these properties with call, read, or copied-element
   counts, never with wall-clock timings.
13. Chart axis labels, rebuilt or not, use the current locale's note names
   with the letter-octave suffix in every locale, in Practice, in the result
   review, and in the video recording overlay.
14. The Practice pitch heading (the large current note and its status) fits
   the Practice column at every viewport width from 320 px up, in all six
   locales and for every note and status it can show, including the longest
   target-note status (Target-note feedback 2): nothing in it extends past the
   Practice card's content box, is clipped, or widens the page. The note label
   never breaks across lines; its size follows the column width so the
   longest empty-state label fits on one line. Whether the status sits beside
   the note or on its own row below it depends only on the column width,
   never on the text shown: below a fixed column-width threshold the status
   is always on its own row; at or above it, always beside the note, wrapping
   inside its pill when needed without making the heading taller than the
   note. So at a given width the heading keeps its height while the student
   sings, breathes, or moves between on-target, high, and low; the only
   exception is a stacked status wider than the column, which wraps onto
   further lines inside its pill. The empty-state labels are short: English
   `No pitch` with `Listening` or `Analysing`, and Spanish `Sin tono` with
   `Esperando` or `Analizando`. The recording overlay uses the same labels.
   (Amended 2026-10-29: English and Spanish Practice previously widened the
   page from 320 px up to about 620 px with `Not detected` / `Sin detectar`,
   and target-note statuses reached past the Practice card's content box at
   narrow widths in all six locales, up to about 350–540 px depending on the
   locale.)

### Live pitch detector evaluation gate

1. A candidate detector is evaluated against the current production detector
   with the same deterministic fixtures before it may be imported by production
   code. Pitchy 4.1.0 may be evaluated as an MIT-licensed MPM candidate, but its
   inclusion in the benchmark does not approve its production adoption.
2. The committed fixture suite covers pure tones across C2–C6, harmonic-rich and
   missing-fundamental tones, deterministic noise, clipped and DC-offset input,
   changing input gain, and 44.1, 48, and 96 kHz sample rates. Real-device vocal
   evidence is recorded separately because synthetic fixtures cannot prove
   singing accuracy.
3. The benchmark reports cents error, gross or octave errors, voiced recall,
   false-voiced output on noise, and detector compute p95 for every candidate.
   Results must be deterministic and must identify the exact dependency version.
4. A candidate may replace the production detector only when exact-tone median
   error is at most 5 cents and p95 is at most 15 cents, gross or octave errors
   are below 1% and at least 50% lower than the current detector, false-voiced
   noise output is at most 1%, voiced recall is no more than five percentage
   points below the current detector, and compute p95 is at most 8 ms in the CI
   benchmark and 20 ms on each target device.
5. Production adoption also requires short consented vocal fixtures or an
   equivalent documented device session covering sustained low, middle, and
   high notes, vibrato, a glide, and an octave leap. Its voiced p95 error is at
   most 50 cents and an intentional leap becomes visible within 240 ms.
6. The candidate is statically bundled and works without a CDN, runtime model
   download, or network request. Its production gzip increase is at most 20 KiB,
   all direct and transitive licenses are recorded, and offline reload,
   microphone lifecycle, recording, and result-review tests remain green.
7. Failure of any adoption threshold leaves the existing detector in production
   and records the benchmark result; it is not worked around by lowering a
   confidence threshold until the fixture passes.
8. A temporal candidate is evaluated as an end-to-end sequence, not only as
   independent frames. Deterministic sequences cover sustained voice, silence
   to voice, voice to silence, stationary and changing noise, one-frame and
   repeated octave aliases, vibrato, glides, and intentional octave leaps. The
   post-filter output must retain the detector accuracy and recall limits above,
   reduce false-voiced noise output to at most 1%, reject every isolated octave
   alias, and accept an intentional leap within 80 ms.
   A short loud unclear burst, such as the microphone start transient, must
   not lock out a steady clear voice that follows it without a pause: that
   voice is accepted within 500 ms of the burst ending.
   The 80 ms leap limit applies at every transition position and at 44.1, 48
   and 96 kHz when every frame reaches the detector; when the detector keeps
   only every second or third frame, a leap still needs no more delivered
   frames than at the full rate, and the noise and burst limits still hold.
   Known limitations accepted by the owner on 2026-11-09, pinned as measured
   values in the sequence benchmark (`knownLimitations`) rather than gates:
   noise at the voice pitch that reads clear in runs of three right after
   singing (for example the reference track leaking from a speaker) can be
   reported as voice (about 30–43% of those frames; the earphone guard of
   specs/redesign-2026-11.md §5-4 addresses this case); a leap after a very
   short middle note (64–93 ms) can take up to about 102 ms; and a breathy
   voice whose frames read clear only 70–80% of the time keeps less recall
   than a steady voice.
9. Superseded by the 2026-11 redesign decision (specs/redesign-2026-11.md §9.4):
   the AudioWorklet capture with the Pitchy detector Worker and its sequence
   filter is the default pipeline, and the YIN `LivePitchMonitor` is the
   fallback when AudioWorklet is missing or the worklet fails to start. A
   microphone permission failure does not fall back. `?pitchPipeline=yin`
   (exactly once, lowercase) forces YIN for diagnosis. For this adoption the
   owner decision replaces the clause 4 on-device compute limit, the clause 5
   vocal evidence and the clause 7 fallback-to-the-existing-detector rule with
   the owner's real-device checks (that SDD §9.4 and §9.9; docs/PLAY-RELEASE.md
   "실기기 체크"); the CI benchmark gates of clauses 3, 4 and 8 still apply. Neither pipeline performs telemetry or stores
   audio, and both display the same UI.

## Target-note feedback and take summary

1. One Practice component decides each pitch frame's target when the frame is
   reported: the warm-up note currently scheduled (from its start until the
   next note starts, the pass rest begins, or the warm-up stops), else the
   song's held reference note at the current source position transposed by
   the active (not the queued) key shift, else none. The target carries its
   MIDI note and kind: `warmup`, `estimate` (automatic analysis), or `manual`
   (a legacy manual reference). The same target is attached to the live frame
   shown in Practice, the recording overlay, and the stored recording frame.
2. (Amended 2026-11-09 by `specs/redesign-2026-11.md` §5-3 "R1-2 구현 기준":
   Practice shows a four-step verdict from a stable, period-averaged median with
   a 0.25 s hold, and no nearest-semitone status without a target; the
   recording overlay and the take summary keep the rules below.) With a target, the status compares the frame's calibrated pitch (its note
   and cents, not the raw frequency) with the target itself, without octave
   folding (specs/redesign-2026-11.md §9.5): a deviation of at most 25 cents is
   on target, above is high, below is low, and the target note is named. In
   Practice, a deviation within 50 cents of +1200 or −1200 cents held for at
   least 0.5 s of frame time shows the octave-above or octave-below notice in
   place of high or low; it restarts when a frame leaves that band, is
   unvoiced or untargeted, follows a gap over 250 ms, when the target changes,
   or when the pitch monitor restarts. The recording overlay shows the status without that notice. An
   `estimate` target is labelled as the estimated reference. Without a
   target, the recording overlay keeps the nearest-semitone status (±10 cents).
   Practice follows the amendment above (four steps, no status without a
   target); only Practice shows the octave notice.
3. A finished recording's result view shows a take summary computed from its
   stored frames, with each frame's deviation measured as in clause 2
   (unfolded cents). A frame counts for the time until the
   next frame, at most 250 ms. A target change (a different kind or MIDI note
   than the previous stored frame's target, including none to a target) starts a
   150 ms window, from that frame's timestamp, in which frames are not counted;
   the 1 s threshold of clause 4 uses counted time. The summary shows the share
   of counted voiced targeted time within ±25 cents (rounded down to a whole
   percent), the time-weighted mean absolute deviation (rounded to whole cents),
   and up to five sections sung consistently high or low: a section is a run of
   counted frames on the same side, ended by an unvoiced or untargeted frame, a
   frame on target or on the other side, or a gap over 250 ms; a target change
   or an uncounted frame does not end it. A section is listed if its counted
   time is at least 0.5 s; if there are more than five, the five longest are
   kept and listed in time order, each with its start (rounded down) and end
   (rounded up) as m:ss from the take's first pitch frame. A summary to which an
   `estimate` target contributed says it is measured against an automatic
   estimate and is not an exact grade.
4. With less than 1 s of counted voiced targeted time, or for a recording stored
   without targets (older recordings, and recovered partial recordings, which
   keep no pitch frames), the result view says why it cannot summarize instead
   of showing numbers, in one of three ways (redesign-2026-11 §6 R3-2): under
   1.0 s of voiced time at all (it gives the seconds), 1.0 s of voice but too
   little of it against a target (it gives the seconds of the frames that have
   a target), or no frame with a target (the song has no reference line).
5. The summary is computed once per opened recording, in time linear in its
   frames, on the device from the stored frames only, and is shown the same
   way for just-finished and Settings-opened recordings. Target fields that
   are malformed are treated as no target by the summary itself, whatever the
   recording's source. During a warm-up pass rest there is no target and the
   target lane is not drawn; a warm-up with no rest has no rest window.

## Local reference-pitch templates

(Amended 2026-11-10: clauses that describe the source editor (explicit analysis action, editor lane, editor sequence) are superseded by `specs/redesign-2026-11.md` §4 "자동 기준 분석": analysis starts when a song with no stored reference opens in Practice, and S4a offers "기준 다시 만들기". Rules on event storage, gaps, the dashed reference line and key shift still apply)

1. A song template may contain an optional local reference-pitch sequence. Each
   event stores source-song time, either a MIDI note or an explicit unvoiced
   gap, and an origin of `manual`, `analysis` or `take` (R3-5: a YouTube section guide made from a take). A legacy event without an
   origin is treated as `manual`.
2. A user must explicitly start local automatic analysis in the source editor.
   It operates on the decoded local file only, yields between batches so the
   editor can repaint, and stores confident dominant-pitch estimates as
   `analysis` events. Low-confidence and silent windows are stored as gaps so
   the graph does not draw a false continuous melody. No source audio, model
   input, or analysis result is sent to a server.
3. The UI labels the output `자동 분석 기준선` and explains that dense
   accompaniment can be mistaken for the vocal; it never calls the result an
   exact vocal melody. Running analysis again replaces previous `analysis`
   events while preserving manually entered events.
4. The editor offers no manual reference-note entry. A note holds until the
   next event, the selected range ends, or the source ends. Templates saved
   before manual entry was removed keep their `manual` events: they are read,
   transposed, and drawn like any other reference event. A sequence that
   contains only `manual` events is titled manual in the editor lane, and
   Practice shows the generic reference legend for it; as soon as the sequence
   contains any `analysis` event, both the lane title and the Practice legend
   use the automatic-analysis wording. (Amended 2026-11-09: Practice shows the
   `추정 기준` badge instead of a legend, `specs/redesign-2026-11.md` §5-1; the
   unused legend copy is removed with the editor in R1-4.) Re-running analysis
   replaces only `analysis` events; when a `manual` and an `analysis` event
   share a time, the `manual` event wins.
5. Practice renders these held notes as a grey dashed stepped reference line
   behind the student's live-pitch curve, which is green within 30 cents of the
   target and amber outside it (amended 2026-11-09, `specs/redesign-2026-11.md`
   §5-3 R1-2). Gaps remain gaps. When automatic events are present, the lane
   shows the `추정 기준` badge (§5-1 R1-1), which replaced the earlier colour
   legend sentence.
6. The reference sequence is transposed by the same semitone shift as the
   practice source, including a queued next-pass key change. Feedback against
   automatically estimated reference notes is labelled as feedback against an
   estimate, and no feedback against reference notes is presented as an exact
   grade.
7. While a reference note is active, the eight-note pitch viewport keeps the
   reference visible, and keeps both curves visible whenever they fit within
   the window. If the curves are more than one octave apart, the reference has
   priority so the transposed target is never silently clipped. Any move uses
   adjacent natural notes only; it never jumps a full octave.
8. If a template has no reference sequence, Practice preserves the existing
   live-pitch-only chart. Whenever the template editor has the source file
   loaded for preview, it offers the automatic-analysis action.
9. When a template has at least one reference event, the source editor shows
   the sequence in a separate, one-octave reference lane beneath the amplitude
   waveform; with no events there is no lane. The lane's lowest line is the
   natural note at or below (median − 6), where the median is the upper
   median (index ⌊n/2⌋ of the ascending list) of every voiced event, manual
   and analysis alike, or C4 when no event is voiced. The lane spans the 12
   semitones above that line, so every note within five semitones of the
   median keeps its true height; only notes outside the lane clamp to its
   edge. The left axis names each natural note in the lane with its
   localized natural-note name (solfège `도, 레, 미, 파, 솔, 라, 시` in Korean)
   and its letter-and-octave label. Each voiced event is drawn as a held step
   (horizontal, then vertical) until the next event; the last voiced event
   holds until the end of the range currently entered in the editor, or the
   source end when no valid range is entered, and never past either; a hold
   that would cross the entered range end is cut there. An event that starts
   at or after the entered range end lies outside the range and holds until
   the next event or the source end, so stored events outside the current
   range stay visible. Gaps stay gaps. The lane redraws when the entered range changes. The amplitude waveform itself never
   receives an octave axis or is presented as pitch data.
10. The student's primary editor sequence is: choose a local file, preview it,
   set a range, optionally run automatic analysis, then save. Running or
   finishing analysis never changes the entered name, range, key, tempo, loop
   or rest values and never replaces or stops the source preview; saving after
   analysis stores the entered range together with the analysed events.

## UX/UI and accessibility contract

(Amended 2026-11-10: references to the editor below now mean the Home, 내 곡 and add-song screens that replaced it in R1-4)

1. The visual direction is a calm, precise studio control surface: one primary
   action per state, compact supporting controls, restrained cobalt for the
   primary action, and no decorative card stack.
2. Existing semantic theme tokens remain the single source of truth. Light and
   dark modes receive equal component-state coverage.
3. Primary controls are at least 44 px tall; all controls retain visible focus.
   Waveform dragging has time-input and set-point alternatives.
4. Playback, rest countdown, chart movement, and any recording status can be
   paused or stopped. Reduced-motion mode removes nonessential travel without
   hiding state changes.
5. The implementation must pass keyboard operation, 320 px reflow, light/dark
   contrast-state checks, and an automated accessibility scan for the editor,
   practice, result, and error states.
6. Before asynchronous local storage and audio capability initialization finish,
   the static app shell shows a visible, local-only preparation state instead
   of an empty viewport. The runtime replaces it with the resolved app view. If
   local storage initialization fails, that shell is replaced with an explicit
   local-storage error and retry action; it must never remain indefinitely in a
   preparation state or fail silently.
7. Decorative music imagery must not imitate an instrument unless it accurately
   communicates that instrument's structure or function. The warm-up entry
   remains a text-and-action surface rather than showing a misleading piano
   motif.

## Localized interface contract

1. The application supports Korean (`ko`), English (`en`), Japanese (`ja`),
   Simplified Chinese (`zh-CN`), Traditional Chinese (`zh-TW`), and Spanish
   (`es`). The supported language is resolved from the stored preference first,
   then the browser's language list, and falls back to Korean when no supported
   language matches.
2. Settings offers a labelled language control with `Device language` plus all
   six explicit languages. A changed selection is stored locally with existing
   app settings and takes effect immediately without losing the current view,
   local templates, selected source, or recording state. Subsequent runtime
   practice statuses and recovery messages use the new language without a
   reload.
3. All app-owned visible copy, status text, accessibility labels, button labels,
   validation errors, and document language metadata are sourced through a
   typed local translation catalog. No translation is fetched from a service.
   User-authored template names, recording names, and uploaded filenames are
   never machine-translated or modified.
4. Music notation stays musically unambiguous: the letter-and-octave form (for
   example, `C4`) remains available in every locale. Localized solfege labels
   may supplement it in the pitch chart, but localized UI copy must never
   change the stored MIDI value, playback shift, or template data.
5. All six locales retain the existing light/dark theme tokens, keyboard
   operation, 44 px control target minimum, 320 px reflow, and left-to-right
   layout. Locale changes update `document.documentElement.lang` immediately.
6. Existing saved settings without a language preference remain valid and use
   device-language resolution. Unsupported or malformed stored values fall
   back safely without preventing the app from opening.

## Localization acceptance criteria

(Amended 2026-11-10: "editor" evidence below is replaced by Home, 내 곡 and the add-song sheet from R1-4)

1. Unit tests prove supported-locale normalization, browser-language fallback,
   and the absence of a persisted preference all resolve deterministically.
2. Storage tests prove language preferences round-trip and legacy app settings
   remain readable.
3. UI tests prove the settings language control changes visible navigation,
   practice, and accessibility copy without changing a user-authored template
   name or its musical settings.
4. Browser E2E covers switching Korean to English, Japanese, Simplified
   Chinese, Traditional Chinese, and Spanish, then verifies that the selected
   locale persists after reload.
5. Simulator evidence covers each locale's home, editor, practice, and
   settings screens on an iOS Simulator Safari session and Android Emulator
   Chrome session. Camera, microphone, local export, and shifted-audio quality
   remain separate real-device release gates.

## Acceptance criteria

1. Saving a recording and navigating to a result stops all source audio and
   timers; a regression test proves no new pass can begin afterward.
2. A result either exposes a playable local medium or a clear retained-media
   error. Export offers an appropriate local platform handoff without deleting
   the result.
3. Pause/resume preserves song offset and rest countdown; the countdown is
   visible at 100 ms updates.
4. Source preview advances a waveform playhead, supports start/end capture,
   renders `MM:SS.t`, and preserves the valid segment contract.
5. The live and recorded charts advance on elapsed time, preserve unvoiced gaps,
   have a stable one-octave labelled viewport, and retain low/high summaries.
6. Shifted playback is not offered after its local quality gate fails. Manual
   device evidence documents audio quality before release.
7. Playwright covers browser capability fallbacks with fake media; the manual
   checklist covers Android, desktop, and iOS/container media behavior.
8. A saved song template can change repeat count and pre-repeat rest from
   Practice. The persisted template, displayed practice summary, and later
   playback boundaries agree, without restarting the current pass.
