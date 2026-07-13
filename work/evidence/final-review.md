# H-tier final review — 2026-07-11

## Scope checked

The implementation was checked against `specs/local-vocal-practice-pwa.md` for
the local-only media boundary, reusable templates, segment repeat/rest, queued
semitone changes, generated warm-ups, live pitch, composed recording,
audio-only fallback, results, and ad isolation.

## Findings resolved during the final review

1. A rejected source playback promise could leave a loop session marked as
   running. `LocalPracticeSession` now stops its scheduler and reports the
   exact local capability error to the practice UI.
2. Closing Practice could leave a live microphone analyser active. Leaving the
   screen now stops source playback, warm-up tones, and the pitch monitor; an
   active local recording is finalized first and shown as a result.
3. A settings-only/missing-source template error had no Home surface. Home now
   shows an actionable local-file recovery message.
4. Rest/pass transitions now emit local progress to the Practice screen.
5. The final MediaRecorder chunk is awaited before finalization, so its Blob is
   included in the local result.
6. A later-screen advertisement surface contradicted the focus-first contract.
   Only the optional launch gate can render an iframe; Home, editors, Practice,
   and results contain no ad container.
7. A malformed or same-origin advertisement configuration could violate the
   isolation contract. Such configuration now safely skips the frame.
8. A document minimum width introduced horizontal overflow beside a mobile
   scrollbar. The constraint was removed and covered by a responsive-style test.

## Boundary decisions confirmed

- `src/media/recording.ts` builds the export audio track from
  `streams.microphone.getAudioTracks()` only. It never adds the source-song
  playback graph to the recording stream.
- Source files, recording chunks, final recordings, pitch samples, and
  templates are handled through IndexedDB/browser APIs only.
- The source scan recorded in `validation.md` found no application media-egress
  primitives. The service worker only handles same-origin HTTPS app-shell
  requests.
- No AdSense script, publisher ID, or ad frame URL is present. The separate
  frame contract remains disabled unless explicit consent and future policy
  review approve it.
- The theme preference, local ad-consent state, and launch-gate seen marker stay
  in browser-local IndexedDB or session storage. No network client is added.

## Remaining gate

Physical microphone/camera and the tempo-preserving pitch-shift device tests
remain required before a public release; see `validation.md`. This is a release
validation gate, not a server-side implementation dependency.

## Release-hardening addendum — 2026-07-11

- The local template flow now adds waveform range controls, filtering, editing,
  deliberate deletion, and stored waveform peaks.
- Recording now includes a headphone notice, storage reserve check, ten-minute
  limit, recoverable-draft UI, and a result-deletion confirmation.
- The app has local microphone calibration, generated warm-up target lanes, and
  a SoundTouch offline 15-second key-shift preflight that disables only key
  controls on failure.
- Production builds receive a self-only CSP; the PWA cache stores only app
  shell/assets and never routes user media.
- Browser/device evidence remains a hard release gate. The automatic tests do
  not stand in for physical microphone, camera, or target-device audio checks.
