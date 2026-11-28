# Automatic local reference analysis

Status: superseded (2026-11-28) — the app no longer analyses songs and ignores stored `analysis` events; see redesign-2026-11.md §4 R1-4 "자동 기준 분석 제거".
Scope: local song templates only

## Behaviour

1. After a user has selected and decoded a local source file, the source editor
   exposes an explicit `자동 기준선 분석` action. Selecting a file alone never
   starts analysis. (Amended 2026-11-10, owner decision: from R1-4 a song with
   no reference starts analysis automatically when it opens in Practice, and
   the practice settings sheet offers "기준 다시 만들기"; see
   `specs/redesign-2026-11.md` §4 "R1-4 구현 기준". Items 5 and 7 describe
   the editor and end with its removal in R1-4; item 8's rule that analysis
   replaces only `analysis` events and keeps `manual` ones still applies, while
   its "existing save action" ends with the editor — results are saved
   automatically.)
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
7. When both editor range boundaries form a valid segment, analysis samples
   only windows fully contained within that segment and progress is based only
   on those segment frames. When both boundaries are empty, analysis uses the
   full source. An incomplete or invalid range fails before entering the busy
   state. Generated event `timeSec` values remain absolute source times so the
   reference stays aligned with source playback; no segment-relative rebasing
   is performed. Analysis snapshots the raw editor boundaries when the action
   is activated: only two actually empty boundary values select the full source,
   malformed values never count as empty, and later edits do not change the
   in-flight scope.
8. Completing analysis replaces only existing `analysis` events. Existing
   `manual` events remain. The user must use the existing save action to
   persist the changed template.
9. Any estimated reference is shifted by the same active semitone shift as
   source playback. A queued key change therefore affects the reference on the
   same next pass as the processed source.
10. The practice lane identifies an automatic reference by the `추정 기준`
   badge; the reference is a grey dashed line and the student's curve is green
   or amber against it (amended 2026-11-09, `specs/redesign-2026-11.md` §5-3).
   The editor's source lane keeps its orange dashed line until the editor is
   removed in R1-4.

## Non-goals

- Isolating a commercial-song lead vocal with a cloud service or bundled ML
  model.
- Claiming an estimated line is exact, presenting feedback against the
  estimate as an exact grade (feedback against it is labelled as an estimate),
  or changing recording behaviour.
