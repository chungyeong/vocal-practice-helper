# Automatic local reference analysis

Status: approved
Scope: local song templates only

## Behaviour

1. After a user has selected and decoded a local source file, the source editor
   exposes an explicit `자동 기준선 분석` action. Selecting a file alone never
   starts analysis.
2. Analysis runs entirely in the browser or native web view against the decoded
   local audio. It makes no HTTP request, downloads no model, and sends no
   source audio or pitch result off-device.
3. The first delivery uses a bounded, lightweight dominant-pitch estimate. It
   is an assistive estimate, not a vocal-isolation claim: bass, piano, or other
   strong accompaniment may be selected in a dense mix.
4. The analyzer samples fixed time windows and stores either an integer MIDI
   note with `origin: 'analysis'` or an explicit gap (`midi: null`). Silence or
   a result below the confidence threshold becomes a gap. Consecutive gaps must
   not be connected in either source or practice graph.
5. Starting analysis synchronously disables the analysis and save actions,
   exposes the analysis action as `aria-busy`, and shows a visible spinner plus
   localized `0%` progress. The analyzer callback must not start until the
   browser has received at least one rendering opportunity for that busy state.
   Repeated activation while busy never starts another analysis. Completion,
   failure, leaving the editor, or replacing the source always removes the busy
   indicator. Leaving or replacing aborts local work at the next batch boundary,
   and stale completion never mutates a new source.
6. The analysis operation captures each decoded channel view once per run,
   yields after at most eight pitch frames, and reports monotonic progress only
   at a batch boundary and completion so the editor remains responsive on
   mobile and desktop browsers. Analysis remains entirely local while yielding.
7. Completing analysis replaces only existing `analysis` events. Existing
   `manual` events remain. The user must use the existing save action to
   persist the changed template.
8. Any estimated reference is shifted by the same active semitone shift as
   source playback. A queued key change therefore affects the reference on the
   same next pass as the processed source.
9. The source lane and practice chart identify the orange dashed line as
   `자동 분석 기준선`; the blue line is always the student's detected pitch.

## Non-goals

- Isolating a commercial-song lead vocal with a cloud service or bundled ML
  model.
- Claiming an estimated line is exact, grading the student automatically, or
  changing recording behaviour.
