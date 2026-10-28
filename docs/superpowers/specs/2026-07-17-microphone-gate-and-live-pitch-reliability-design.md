# Microphone gate and live-pitch reliability design

## Goal

Make Practice truthful and immediately usable: editor values survive source
selection, Practice opens only after a working microphone pitch stream exists,
and the UI distinguishes silence from audible input whose pitch is not yet
stable enough to draw.

## Current defects and root-cause hypotheses

- The new-song editor renders its name, key, repeat count, and rest from
  `editingTemplate` or hard-coded defaults. Selecting a file renders twice, so
  DOM-only edits are replaced by those defaults.
- Practice currently renders all controls before microphone access and requires
  a separate `피치 보기 시작` action. Permission denial then leaves a partially
  functional screen that contradicts pitch-first practice.
- The live monitor treats silence and rejected pitch estimates as the same
  unvoiced sample. The user therefore cannot tell whether the microphone is
  receiving sound.
- An isolated voiced sample is rendered as an SVG path containing only a move
  command, so intermittent valid detections can exist in state while remaining
  invisible on the graph.
- Consecutive voiced samples are always connected and projected values are
  clamped to the chart bounds. A one-frame octave error can therefore become a
  full-height vertical stroke ending exactly at C4 or C5, even though the singer
  did not make that movement.
- A newly created `AudioContext` is never resumed when a browser creates it in
  `suspended` state.
- The quadratic YIN estimate currently runs on every animation frame with a
  strict 0.10 threshold. On mobile this spends unnecessary CPU while rejecting
  otherwise usable noisy or harmonic-rich vocal frames.

## Editor draft behaviour

- A new-song editor owns an explicit draft for name, semitone shift, repeat
  count, and rest duration.
- Input and change events update that draft before any render can occur.
- Selecting or replacing a source preserves those four source-independent
  values through both the immediate render and asynchronous source inspection.
- Changing the source clears source-dependent segment boundaries, waveform
  state, and manual or analysed reference pitches because they may be invalid
  for the new duration.
- Opening a saved template seeds the draft from that template. Starting another
  new template resets the draft to the documented defaults.
- Draft state is session-only; refreshing the page does not persist an unsaved
  editor.

## Microphone-first Practice state machine

Practice has four microphone states:

| State | Visible UI | Transition |
| --- | --- | --- |
| `requesting` | Microphone-required gate and busy status only | Entering Practice or pressing retry starts the monitor |
| `ready` | Full Practice UI with live pitch already running | Monitor start resolves |
| `denied` | Permission explanation and retry action only | Permission error |
| `failed` | Start-failure explanation and retry action only | Any other monitor-start error |

- Entering Practice starts one microphone request automatically. The full
  Practice page, playback, key, repeat, pitch, and recording controls are not
  rendered before the monitor is ready.
- `피치 보기 시작` is removed. Live pitch is the default Practice behaviour.
- Retry is a microphone connection action, not a second pitch feature toggle.
- A generation token ignores a late success or failure after navigation or a
  newer retry. Leaving Practice resets the gate and the existing lifecycle
  stops the monitor.
- Missing monitor integration is a failed state; it must not render dead
  Practice controls.

## Capture and pitch-analysis reliability

- Microphone capture requests a mono, raw-oriented stream and disables echo
  cancellation, noise suppression, and automatic gain control on a best-effort
  basis so browser speech processing does not reshape a sung note.
- If an `AudioContext` starts suspended, monitor startup resumes it before
  declaring Practice ready. Failure after stream acquisition closes the context
  and stops every acquired track.
- The monitor reuses its frame buffer and analyses at most once every 80 ms.
  Animation frames may schedule work more often, but cannot trigger a full YIN
  calculation more often than this bound.
- The YIN acceptance threshold is 0.15 while the existing voiced-confidence
  floor remains 0.80. This accepts a moderately noisy periodic vocal frame
  without treating arbitrary audible noise as a pitch.
- Accepted raw estimates pass through a small temporal stabilizer. A change of
  five semitones or more is a candidate rather than an immediate displayed
  pitch. Two consecutive candidate frames within one semitone confirm the new
  pitch; an isolated candidate becomes an unvoiced analysis gap. Normal
  vibrato, slides, and smaller note movement remain immediate.
- Every sample includes a normalized RMS input level. An unvoiced frame below
  the signal floor displays `입력 대기`; an unvoiced frame above the floor
  displays `음높이 분석 중`. A voiced frame keeps the existing note and
  high/low/in-tune status.
- Only voiced frames draw the curve. Audible but non-periodic input remains a
  visible diagnostic state and never becomes a fabricated note. A single
  voiced frame is rendered as a point; unvoiced gaps are never bridged.
  Independently of detector stabilization, chart projection starts a new
  segment instead of drawing a line when adjacent voiced samples differ by five
  semitones or more. This prevents a full-height vertical stroke while keeping
  both confirmed endpoints visible.
- Recording keeps the already-running Practice pitch monitor alive. It does not
  restart the monitor, interrupt the graph, or stop the monitor when recording
  ends.

## Edge behaviour

- Permission denial never starts playback and never exposes recording controls.
- A retry may fail again when the browser requires a site-settings change; the
  gate remains stable and actionable.
- A late monitor result from a Practice screen that has already been left does
  not reveal controls or overwrite another screen.
- Silence remains a graph gap. One accepted noisy periodic frame can draw only
  as a point, without connecting across neighbouring unvoiced frames.
- An isolated octave error after a stable note becomes a gap, not a C4/C5 edge
  spike. A real sustained leap is accepted after its second consistent frame
  but begins a new graph segment instead of drawing an instantaneous vertical
  line.
- Starting and stopping recording does not restart or stop the Practice monitor
  and does not mix source-song audio into a recording.

## Acceptance tests

- Name, key, repeat count, and rest entered before file selection survive both
  file-selection renders; source-dependent range/reference data resets on
  replacement.
- Practice initially shows only the microphone gate, starts the monitor once,
  and shows full controls only after success.
- Permission and generic failures show no playback/recording controls and offer
  retry; retry success opens Practice without a pitch-start button.
- A suspended audio context is resumed; a failed startup releases tracks and
  context resources.
- Silence and audible-undetected input emit distinguishable input levels and UI
  statuses.
- A deterministic noisy periodic vocal frame rejected by the old 0.10 threshold
  produces a voiced note, while non-periodic noise remains unvoiced.
- A stable G4 fixture with isolated one-frame octave errors does not emit those
  errors as voiced display samples. Two consistent large-jump frames establish
  the new note.
- Repeated animation frames cannot exceed the 80 ms analysis cadence.
- A voiced-gap-voiced sequence renders two visible points without a connecting
  line. Adjacent voiced pitches separated by five semitones or more also render
  as disconnected segments, and recording startup does not restart the active
  pitch monitor.

## Non-goals

- Persisting unsaved editor drafts across reloads.
- Adding a microphone level meter, pitch score, cloud analysis, or a new
  dependency. (The pitch score is superseded on 2026-10-28 by
  `specs/practice-reliability-and-ux.md` "Target-note feedback and take
  summary".)
- Claiming exact pitch for breath, consonants, accompaniment, or arbitrary
  noise.
