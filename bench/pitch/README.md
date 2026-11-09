# Pitch estimator comparison benchmark

Run `npm run benchmark:pitch` to compare the YIN fallback's `estimatePitchYin`
function with the exact-pinned `pitchy@4.1.0` detector of the default Worklet
pipeline and to exercise the separate temporal sequence gate.

The fixture set is deterministic and preserves parity with the YIN fallback:
every 44.1, 48, and 96 kHz fixture contains exactly 2,048 samples, matching
`LivePitchMonitor`. The full C2-C6 matrix remains expected-voiced at every
sample rate, including C2 at 96 kHz where the short 2,048-sample frame may cause
a miss. Both algorithms always receive the same frame. The suite also covers
harmonic-rich and missing-fundamental signals, at least 100 seeded
white/low-pass/high-pass noise frames, clipping, DC offset, and separate frames
representing a slow AGC-like gain ramp.

Metrics are reported separately for both algorithms:

- voiced recall and false-voiced rate use the application's `0.8` confidence
  boundary for current YIN; Pitchy's raw frequency and clarity are evaluated
  with deterministic post-clarity thresholds of 0.80, 0.85, 0.90, and 0.95
  without changing Pitchy's internal MPM threshold;
- cents error is reported only for correctly voiced fixtures, with a separate
  median and p95 for exact pure tones;
- gross error means more than 50 cents absolute error;
- octave error means within 50 cents of a non-zero whole-octave displacement;
- gross and octave rates use every expected-voiced fixture as their denominator,
  while misses are reported separately;
- compute time reports median, p95, and maximum wall-clock milliseconds across
  five timed passes after two warm-up passes.

Fixture samples and quality metrics are deterministic. Compute timings depend
on the machine and current system load, so the harness reports them without a
general benchmark pass/fail threshold. Pitchy's raw detector compute is measured
once and shared across post-clarity rows, so threshold sweeps do not multiply or
double-count timing samples. The report separately evaluates every available
synthetic quality gate and the CI p95 gate for each threshold, lists failed
gates, and reports whether any threshold is eligible on this evidence without
auto-selecting one. Device, consented vocal, bundle-size, and delivery gates
remain outside this harness. Pitchy is imported only by the detector Worker of
the default Worklet pipeline and never by the YIN fallback `LivePitchMonitor`.

`quality-baseline.json` commits the timing-free fixture counts, quality metrics,
per-threshold quality decisions, and failure reasons. The benchmark deep-checks
that projection, while machine-dependent compute timing and its CI gate remain
runtime-reported only.

`sequence-quality-baseline.json` separately locks the production capture
configurations: 44.1 and 48 kHz with 2,048/512 frame/hop and 96 kHz with
4,096/1,024. Every generated transition uses the same 75% frame overlap as the Worklet.
The deterministic sequences cover sustained voice, onset/offset, stationary
and changing noise, stationary noise whose detector readings are clear on five
frames in twelve at the noise's own level, noise that reads clear now and then
straight after a sustained voice, noise-to-silence-to-voice recovery,
a loud unclear burst
(like a microphone start transient) followed without a pause by a steady voice,
isolated and repeated octave aliases, a near-five-semitone transient, vibrato,
a glide, and an intentional octave leap. The gate reports post-filter recall and
cents error, false-voiced noise output, recovery, transient and alias
acceptance, leap latency, and burst-recovery latency.

Because the detector queue keeps at most one frame behind the one being
handled, a slow detector sees every frame, every second frame, or every third
frame. The `delivery` section replays the filter at each of those strides and
every phase, with the candidates' real timestamps, and gates false-voiced noise
output at no more than 1%, every isolated octave alias rejected, and burst
recovery within 500 ms at every stride. The same 1% noise limit applies, per
sequence and stride, to five voice-then-noise sequences at every sample rate:
a sustained 0.14 RMS A3 voice stops into 0.05 RMS noise whose readings are
clear on every fourth frame, every third frame, two frames in six, or five
frames in twelve at the voice pitch, or five in twelve at E4. False-voiced
output is counted from the first frame whose whole window is noise; the three
frames whose window still holds voice are the allowance. These sequences start
from a voice, so they catch noise that keeps the filter's voice-transition
floor exemption open, which the fresh-filter noise sequences cannot. One phase
of the every-third-frame pattern at stride 3 delivers only clear readings, a
steady clear tone no filter can tell from a voice; it is skipped and counted
in `allClearPhasesSkipped`. It also sweeps intentional leaps (12
note pairs from 110 to 660 Hz, levels 0.1/0.3/1, transitions at four successive
hops) and onsets from silence (8 notes from 110 to 523 Hz, levels 0.05/0.2/0.6,
four successive hops) at every sample rate. Every swept leap must become a new
segment, and every swept onset voiced, within 80 ms when every frame is
detected, the normal hop at which the spec keeps confirmation delay below 80
ms. When only every second or third frame arrives, three agreeing frames of
the new note alone take at least 85.3 ms at 48 kHz, and the two of an onset
fit only at some positions, so those strides report their worst latency, locked
by the baseline, instead of gating it. Burst-recovery latency
uses the same causal measure from the first voice sample after the burst and must stay within
500 ms. Leap latency is causal: it starts at the exact acoustic transition
sample and ends only when the first accepted frame is fully available, so it
includes the detector window-completion cost instead of counting only filter
frame-index hops. The filter treats an exact three-semitone change as the
confirmation boundary using a cents comparison with a floating-point tolerance,
while changes genuinely below that boundary remain immediately trackable. The
sequence gate also reuses the independent-frame decision function to enforce
exact-tone, gross-error, octave-error, reduction, and recall thresholds rather
than duplicating those formulas. Since the 2026-11 redesign (specs/redesign-2026-11.md
§9.4) the Worklet pipeline is the default and YIN is the fallback; a passing
result does not stand in for the owner's real-device checks.

Known limitations (accepted 2026-11-09). The owner shipped the current filter
with three limitations. The report's `knownLimitations` section measures them
apart from the gated sequences, so they are neither gates nor part of the
aggregate metrics; the baseline locks the measured values exactly, so any
change, better or worse, fails until it is reviewed and re-pinned.

- L1, same-pitch clear bursts after a voice: 0.05 RMS noise straight after a
  0.14 RMS A3 voice, reading clear at 220 Hz in runs of three in every seven
  frames, is 42.86% false-voiced at 48 and 96 kHz when every frame is detected
  (0.24% at 44.1 kHz); clear on three alternate frames in every ten, it is 30%
  false-voiced at every rate when every second frame is delivered.
- L2, a short middle note before a second leap: in three-note sequences whose
  middle note lasts 6 to 8 hops, the worst causal latency to the third note
  when every frame is detected is 101.6 ms at 44.1 kHz and 93.3 ms at 48 and
  96 kHz (63, 30, and 29 of 360 cases over 80 ms).
- L3, a breathy voice: a 0.1 RMS voice whose readings are clear with seeded
  independent probability 0.8 keeps 89.9% recall of its clear readings when
  every frame is detected, 83.0-84.1% at every second frame, and 78.4% at every
  third; at 0.7 it keeps 66.0-66.7%, 60.0-61.4%, and 58.2%.

The Worklet pipeline bundles `pitchy@4.1.0` and its `fft.js@4.0.4` transitive dependency.
Both packages declare the MIT license. The AudioWorklet only assembles and
transfers overlapping frames; Pitchy runs in the dedicated detector Worker.
The monitor resolves both static modules through same-origin fetches into
temporary Blob URLs for offline startup, and revokes those URLs during every
cleanup path. An ACK/credit protocol bounds Worklet-to-main delivery to one
outstanding and one latest pending frame.
