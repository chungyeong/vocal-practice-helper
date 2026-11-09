# Manual device E2E checklist

Status: required before public production release. Do not mark a row passed
without the named device and an observed result.

| Device / browser | Flow | Expected result | Evidence |
| --- | --- | --- | --- |
| Chrome 122+ on Android 12+ | Import a browser-decodable 2–10 minute MP3, select a waveform range, save, close, reopen offline | Same local template, source, range, loop, rest, and waveform reopen; no network upload | Pending |
| Chrome 122+ on Android 12+ | Play the source while choosing a range, set start/end from the moving playhead, then preview only that range | Playhead and `MM:SS.t` values advance together; the selected range loops with no full-song leak | Pending |
| Chrome 122+ on Android 12+ | Pause a song during playback and during rest, then resume | Same pass and playback offset resume; rest timer freezes and visibly resumes without an early pass | Pending |
| Chrome 122+ on Android 12+ | Mid-pass, receive an incoming call or a notification sound; end the call without touching the app | If the system suspends the playback context: the song stops at once, the transport shows Resume with the "playback was interrupted" message, and the audio stays silent after the call ends; Resume continues the same pass from the same offset. A notification that only ducks or reroutes audio without suspending the context keeps playback going with no message. Record which of the two was observed | Pending |
| Chrome 122+ on Android 12+ | Disconnect Bluetooth headphones mid-pass | Usually rerouted without a context state change: playback continues on the speaker and no message appears. If the context is suspended instead, the same behaviour as the incoming-call row applies. Record the observed behaviour | Pending |
| Chrome 122+ on Android 12+ | Receive an incoming call during the rest countdown, end it, then press Resume | The countdown freezes with the interrupted message (paused rest), no pass starts early or by itself; Resume continues the remaining rest | Pending |
| Chrome 122+ on Android 12+ | Receive an incoming call during a piano warm-up | Every warm-up note stops immediately, the target note stops advancing, the transport is back to Play with the interrupted message; nothing sounds after the call ends | Pending |
| Android WebView app container | Start a recording mid-pass | Playback normally continues while recording. If the context is suspended, the incoming-call row behaviour applies (silent, Resume, message). Record the observed behaviour | Pending |
| Safari 17+ on iOS and the iOS WKWebView container | Mid-pass, receive an incoming call; end it; press Resume while the call is still active, then again after it ended | The song stops with the interrupted message and Resume; it stays silent after the call. A Resume while the call still holds audio fails within about 3 s with the actionable audio-output message and the transport returns to Play; a Resume after the call continues from the retained offset | Pending |
| iOS WKWebView app container | Start a recording mid-pass | Known limitation (not fixed): starting the microphone may suspend or interrupt the playback context. Expected per the interruption rule: playback stops with the interrupted message and Resume continues from the offset; it must not keep sounding or report playing. Record the observed behaviour and whether Resume succeeds while recording | Pending |
| Chrome 122+ on Android 12+ | −12, −6, +6, +12 key shift on a two-minute stereo reference | Pitch changes without intentional tempo change; no audible gap or processor underrun | Pending |
| Chrome 122+ on Android 12+ | With a −2 key shift, move the range end 0.1 s earlier mid-pass, then let the pass end | The current pass finishes on the old range with no gap; the next pass plays the moved range at −2 after its own render (no stale render, no audible gap or processor underrun); the moved range is still there after reopening | Pending |
| Chrome 122+ on Android 12+ | Play a 440 Hz tone segment at 75% tempo (rate 0.75) | Measured pitch stays within ±20 cents of 440 Hz; output duration equals the original duration ÷ 0.75 within ±2%; no audible gap or processor underrun | Pending |
| Chrome 122+ on Android 12+ | Load a solo sung or tone file with three ascending held notes (any three-note tone file, e.g. a C4 → E4 → G4 export from a tone generator), run automatic analysis, save, then loop it with a queued −2 key shift | The analysed grey dashed stepped line shows three ascending steps; each step drops two semitones starting from the next pass only; the green/amber live line stays distinct. Analysis is approximate: check the transposition and timing, not exact analyser output | Pending |
| Chrome 122+ on Android 12+ | Deny microphone, then retry; allow microphone and deny camera | Audio practice remains usable after microphone denial; audio-only recording after camera denial | Pending |
| Chrome 122+ on Android 12+ | Start a video recording with headphones, leave/reload before save, then recover | Source song is absent from exported media; partial recording is offered for recovery/export or discard | Pending |
| Chrome or Edge 122+ on macOS/Windows | Import, waveform edit, loop/rest, recording, export, local delete | Every local flow completes; delete confirmation protects the result | Pending |
| Safari 17+ on iOS | Import a local song, record with camera allowed and then denied, verify result and share/save | Compatible video is playable only after verification; unsupported video falls back to audio-only; local export invokes a share/save action | Pending |
| Safari 17+ on iOS | Run automatic analysis on a solo sung or tone file with three ascending held notes (e.g. a three-note tone-generator export), then loop it with a queued −2 key shift | The analysed grey dashed stepped line shows three ascending steps; each step drops two semitones starting from the next pass only; the grey stepped line and the green/amber live line remain distinguishable. Analysis is approximate: check the transposition and timing, not exact analyser output | Pending |
| Chosen iOS/Android app container | Import, source preview, pause/rest, recording, result playback, share/save | Same Web capability-port flow works without a separate media implementation or cloud upload | Pending |
| Production HTTPS origin | Install PWA, restart offline, inspect network during import/recording | PWA shell loads offline after first visit; no app request contains source, recording, pitch, or template data | Pending |
| Linux CI runner (`vocal-drill-ci`) | `npm run test:e2e` for the release commit on the delivery web job | 16/16 passed on the official gate (local macOS runs require the terminal parent app's Microphone TCC permission to be allowed — see `work/evidence/e2e-microphone-gate-diagnosis.md`; local 16/16 on 2026-07-18 after grant) | Pending |

## Release evidence requirements

1. For the four supported key shifts, attach measured pitch error for a 440 Hz
   tone (must be within ±20 cents) and output-duration comparison for a fixed
   musical sample (within ±2%).
2. Record the browser version, device model, file duration, and whether the
   camera path was video or microphone-only.
3. If a row fails, preserve its local template/recording and document the
   recovery behavior before changing code.
