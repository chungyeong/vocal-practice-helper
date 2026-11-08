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
configurations: 48 kHz with 2,048/512 frame/hop and 96 kHz with 4,096/1,024.
Every generated transition uses the same 75% frame overlap as the Worklet.
The deterministic sequences cover sustained voice, onset/offset, stationary
and changing noise, noise-to-silence-to-voice recovery, a loud unclear burst
(like a microphone start transient) followed without a pause by a steady voice,
isolated and repeated octave aliases, a near-five-semitone transient, vibrato,
a glide, and an intentional octave leap. The gate reports post-filter recall and
cents error, false-voiced noise output, recovery, transient and alias
acceptance, leap latency, and burst-recovery latency. Burst-recovery latency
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

The Worklet pipeline bundles `pitchy@4.1.0` and its `fft.js@4.0.4` transitive dependency.
Both packages declare the MIT license. The AudioWorklet only assembles and
transfers overlapping frames; Pitchy runs in the dedicated detector Worker.
The monitor resolves both static modules through same-origin fetches into
temporary Blob URLs for offline startup, and revokes those URLs during every
cleanup path. An ACK/credit protocol bounds Worklet-to-main delivery to one
outstanding and one latest pending frame.
