import { readFileSync } from 'node:fs';
import {
  calculateCausalLeapLatencyMs,
  createDeterministicSequenceProjection,
  evaluatePitchSequenceDecision,
  runPitchSequenceBenchmark,
  type PitchSequenceBenchmarkReport
} from './run-sequence-benchmark';
import {
  runPitchBenchmark,
  type AlgorithmMetrics
} from './run-benchmark';
import { NEXT_PITCH_MIN_CLARITY } from '../../src/audio/next-pitch-filter';

// The delivery sweep runs tens of thousands of detections, so the deterministic report is built once.
let cachedReport: PitchSequenceBenchmarkReport | null = null;
function sequenceReport(): PitchSequenceBenchmarkReport {
  cachedReport ??= runPitchSequenceBenchmark();
  return cachedReport;
}

function readSequenceBaseline(): Record<string, unknown> {
  return JSON.parse(readFileSync(
    new URL('./sequence-quality-baseline.json', import.meta.url),
    'utf8'
  )) as Record<string, unknown>;
}

describe('Pitchy temporal sequence quality gate', () => {
  it('passes every sequence gate with deterministic evidence', () => {
    const report = sequenceReport();

    expect(report.pitchyVersion).toBe('4.1.0');
    expect(report.captures).toEqual([
      { sampleRate: 44_100, frameSize: 2_048, hopSize: 512, hopMs: 11.61 },
      { sampleRate: 48_000, frameSize: 2_048, hopSize: 512, hopMs: 10.667 },
      { sampleRate: 96_000, frameSize: 4_096, hopSize: 1_024, hopMs: 10.667 }
    ]);
    expect(report.sequences.bySampleRate).toEqual([
      { sampleRate: 44_100, total: 17, frames: 4_584 },
      { sampleRate: 48_000, total: 17, frames: 4_584 },
      { sampleRate: 96_000, total: 17, frames: 4_584 }
    ]);
    expect(report.sequences.categories).toEqual([
      'burst-recovery',
      'changing-noise',
      'glide',
      'intentional-leap',
      'near-jump-transient',
      'noise-after-voice',
      'noise-recovery',
      'octave-alias',
      'onset-offset',
      'stationary-noise',
      'sustained',
      'vibrato'
    ]);
    expect(report.sequences.overlapSamplesVerified).toBe(true);
    expect(report.metrics.noiseFalseVoicedRate).toBeLessThanOrEqual(0.01);
    expect(report.metrics.isolatedOctaveAliasesAccepted).toBe(0);
    expect(report.metrics.repeatedOctaveAliasesAccepted).toBe(0);
    expect(report.metrics.nearJumpTransientsAccepted).toBe(0);
    expect(report.metrics.noiseRecoveryRecall).toBeGreaterThanOrEqual(0.9);
    expect(report.metrics.intentionalLeapLatencyMs).toBeLessThanOrEqual(80);
    expect(report.metrics.burstRecoveryLatencyMs).toBeLessThanOrEqual(500);
    expect(report.metrics.voicedP95AbsoluteCents).toBeLessThanOrEqual(50);
    expect(report.metrics.vibratoRecall).toBeGreaterThanOrEqual(0.9);
    expect(report.metrics.glideRecall).toBeGreaterThanOrEqual(0.9);
    expect(report.delivery.noise.map(({ everyNthFrame }) => everyNthFrame)).toEqual([1, 2, 3]);
    for (const row of report.delivery.noise) {
      expect(row.falseVoicedRate, `noise 1/${row.everyNthFrame}`).toBeLessThanOrEqual(0.01);
    }
    // Five voice-then-noise patterns at each sample rate, replayed at every stride. Only clear
    // readings on every third frame, delivered every third frame, leave one phase a steady clear tone.
    expect(report.delivery.noiseAfterVoice.map(({ sequence, everyNthFrame }) => `${sequence} 1/${everyNthFrame}`))
      .toEqual([44_100, 48_000, 96_000].flatMap((sampleRate) => [
        'clear-every-4th-same-pitch',
        'clear-every-3rd-same-pitch',
        'two-clear-in-6-same-pitch',
        'five-clear-in-12-other-pitch',
        'five-clear-in-12-same-pitch'
      ].flatMap((pattern) => [1, 2, 3].map((stride) =>
        `voice-then-noise-${pattern}-${sampleRate} 1/${stride}`))));
    for (const row of report.delivery.noiseAfterVoice) {
      const label = `${row.sequence} 1/${row.everyNthFrame}`;
      expect(row.allClearPhasesSkipped, label).toBe(
        row.sequence.includes('every-3rd') && row.everyNthFrame === 3 ? 1 : 0
      );
      expect(row.frames, label).toBe(420 * (row.everyNthFrame - row.allClearPhasesSkipped) / row.everyNthFrame);
      expect(row.falseVoicedRate, label).toBeLessThanOrEqual(0.01);
    }
    for (const row of report.delivery.isolatedOctaveAliases) {
      expect(row.isolatedAliasesDelivered, `aliases 1/${row.everyNthFrame}`).toBeGreaterThan(0);
      expect(row.isolatedAliasesAccepted, `aliases 1/${row.everyNthFrame}`).toBe(0);
    }
    for (const row of report.delivery.burstRecovery) {
      expect(row.worstLatencyMs, `burst ${row.sampleRate} 1/${row.everyNthFrame}`).toBeLessThanOrEqual(500);
    }
    // 12 note pairs x 3 levels x 4 transition hops, and 8 notes x 3 levels x 4 onset hops, per delivery phase.
    for (const [rows, casesPerPhase] of [
      [report.delivery.sweptLeaps, 144],
      [report.delivery.sweptOnsets, 96]
    ] as const) {
      expect(rows.map(({ sampleRate, everyNthFrame, cases }) => [sampleRate, everyNthFrame, cases]))
        .toEqual([44_100, 48_000, 96_000].flatMap((sampleRate) =>
          [1, 2, 3].map((stride) => [sampleRate, stride, casesPerPhase * stride])));
      for (const row of rows.filter(({ everyNthFrame }) => everyNthFrame === 1)) {
        expect(row.worstLatencyMs, `${row.sampleRate} every frame`).toBeLessThanOrEqual(80);
        expect(row.casesOverEightyMs, `${row.sampleRate} every frame`).toBe(0);
      }
      for (const row of rows) {
        expect(row.worstLatencyMs, `${row.sampleRate} 1/${row.everyNthFrame}`).toBeLessThan(Number.POSITIVE_INFINITY);
      }
    }
    expect(report.decision.sequenceEligible).toBe(true);
    expect(Object.values(report.decision.gates).every(Boolean)).toBe(true);

    // The accepted known limitations are locked by their own test below, not by this gate.
    const { knownLimitations: _knownLimitations, ...gatedBaseline } = readSequenceBaseline();
    expect(createDeterministicSequenceProjection(report)).toEqual(gatedBaseline);

    console.log(`PITCH_SEQUENCE_BENCHMARK_RESULT ${JSON.stringify(report)}`);
  }, 120_000);

  it('locks the accepted known limitations to their measured baseline values without gating them', () => {
    const { knownLimitations } = sequenceReport();

    expect(Object.values(knownLimitations).map(({ id }) => id)).toEqual(['L1', 'L2', 'L3']);
    // Measured values, not limits: any change, better or worse, must be reviewed and re-pinned.
    expect(knownLimitations).toEqual(readSequenceBaseline().knownLimitations);
  }, 120_000);

  it('fails sequence eligibility for every violated retained raw quality metric', () => {
    const sequence = sequenceReport();
    const raw = runPitchBenchmark();
    const rawCandidate = raw.pitchyPostClaritySweep
      .find(({ threshold }) => threshold === NEXT_PITCH_MIN_CLARITY)!.metrics;
    const cases: Array<{
      gate: keyof ReturnType<typeof evaluatePitchSequenceDecision>['gates'];
      mutate: (current: AlgorithmMetrics, candidate: AlgorithmMetrics) => void;
    }> = [
      {
        gate: 'exactToneMedianAtMostFiveCents',
        mutate: (_current, candidate) => {
          candidate.exactToneCentsError.medianAbsolute = 5.001;
        }
      },
      {
        gate: 'exactToneP95AtMostFifteenCents',
        mutate: (_current, candidate) => {
          candidate.exactToneCentsError.p95Absolute = 15.001;
        }
      },
      {
        gate: 'grossErrorRateBelowOnePercent',
        mutate: (_current, candidate) => {
          candidate.grossErrors.count = 1;
          candidate.grossErrors.denominator = 42;
        }
      },
      {
        gate: 'grossErrorReductionAtLeastHalf',
        mutate: (current, candidate) => {
          current.grossErrors.count = 1;
          current.grossErrors.denominator = 1_000;
          candidate.grossErrors.count = 1;
          candidate.grossErrors.denominator = 1_000;
        }
      },
      {
        gate: 'octaveErrorRateBelowOnePercent',
        mutate: (_current, candidate) => {
          candidate.octaveErrors.count = 1;
          candidate.octaveErrors.denominator = 42;
        }
      },
      {
        gate: 'octaveErrorReductionAtLeastHalf',
        mutate: (current, candidate) => {
          current.octaveErrors.count = 1;
          current.octaveErrors.denominator = 1_000;
          candidate.octaveErrors.count = 1;
          candidate.octaveErrors.denominator = 1_000;
        }
      },
      {
        gate: 'recallWithinFivePercentagePoints',
        mutate: (current, candidate) => {
          current.voiced.detected = 40;
          current.voiced.expected = 42;
          candidate.voiced.detected = 37;
          candidate.voiced.expected = 42;
        }
      }
    ];

    for (const { gate, mutate } of cases) {
      const current = structuredClone(raw.algorithms.currentYin);
      const candidate = structuredClone(rawCandidate);
      mutate(current, candidate);

      const decision = evaluatePitchSequenceDecision(sequence.metrics, current, candidate);

      expect(decision.gates[gate], gate).toBe(false);
      expect(decision.sequenceEligible, gate).toBe(false);
      expect(decision.failedGates, gate).toContain(gate);
    }
  }, 120_000);

  it('rejects a leap whose filter-frame delta is fast but causal frame availability exceeds 80 ms', () => {
    const config = { sampleRate: 48_000, frameSize: 2_048, hopSize: 512 };
    const acceptedFrameIndex = 7;
    const filterFrameDeltaMs =
      (acceptedFrameIndex * config.hopSize / config.sampleRate) * 1_000;
    const causalLatencyMs = calculateCausalLeapLatencyMs(
      0,
      acceptedFrameIndex,
      config
    );
    expect(filterFrameDeltaMs).toBeLessThanOrEqual(80);
    expect(causalLatencyMs).toBeGreaterThan(80);

    const sequence = sequenceReport();
    const raw = runPitchBenchmark();
    const rawCandidate = raw.pitchyPostClaritySweep
      .find(({ threshold }) => threshold === NEXT_PITCH_MIN_CLARITY)!.metrics;
    const decision = evaluatePitchSequenceDecision(
      {
        ...sequence.metrics,
        intentionalLeapLatencyMs: causalLatencyMs
      },
      raw.algorithms.currentYin,
      rawCandidate
    );

    expect(decision.gates.intentionalLeapVisibleWithinEightyMs).toBe(false);
    expect(decision.sequenceEligible).toBe(false);
    expect(decision.failedGates).toContain('intentionalLeapVisibleWithinEightyMs');
  }, 120_000);

  it('fails sequence eligibility when a voice after a loud burst is not accepted within 500 ms', () => {
    const sequence = sequenceReport();
    const raw = runPitchBenchmark();
    const rawCandidate = raw.pitchyPostClaritySweep
      .find(({ threshold }) => threshold === NEXT_PITCH_MIN_CLARITY)!.metrics;

    for (const burstRecoveryLatencyMs of [500.001, Number.POSITIVE_INFINITY]) {
      const decision = evaluatePitchSequenceDecision(
        { ...sequence.metrics, burstRecoveryLatencyMs },
        raw.algorithms.currentYin,
        rawCandidate
      );

      expect(decision.gates.burstRecoveryWithinFiveHundredMs).toBe(false);
      expect(decision.sequenceEligible).toBe(false);
      expect(decision.failedGates).toContain('burstRecoveryWithinFiveHundredMs');
    }
  }, 120_000);

  it('fails sequence eligibility for every violated delivery and sweep gate', () => {
    const sequence = sequenceReport();
    const raw = runPitchBenchmark();
    const rawCandidate = raw.pitchyPostClaritySweep
      .find(({ threshold }) => threshold === NEXT_PITCH_MIN_CLARITY)!.metrics;
    const cases: Array<{
      gate: keyof ReturnType<typeof evaluatePitchSequenceDecision>['gates'];
      metrics: Partial<typeof sequence.metrics>;
    }> = [
      {
        gate: 'noiseFalseVoicedRateAtMostOnePercentAtEveryDelivery',
        metrics: { worstDeliveryNoiseFalseVoicedRate: 0.010_01 }
      },
      {
        gate: 'isolatedOctaveAliasesRejectedAtEveryDelivery',
        metrics: { isolatedOctaveAliasesAcceptedAtAnyDelivery: 1 }
      },
      {
        gate: 'burstRecoveryWithinFiveHundredMsAtEveryDelivery',
        metrics: { worstDeliveryBurstRecoveryLatencyMs: 500.001 }
      },
      {
        gate: 'sweptLeapsVisibleWithinEightyMs',
        metrics: { sweptLeapLatencyMsAtEveryFrame: 80.001 }
      },
      {
        gate: 'sweptOnsetsVoicedWithinEightyMs',
        metrics: { sweptOnsetLatencyMsAtEveryFrame: Number.POSITIVE_INFINITY }
      }
    ];

    for (const { gate, metrics } of cases) {
      const decision = evaluatePitchSequenceDecision(
        { ...sequence.metrics, ...metrics },
        raw.algorithms.currentYin,
        rawCandidate
      );

      expect(decision.gates[gate], gate).toBe(false);
      expect(decision.sequenceEligible, gate).toBe(false);
      expect(decision.failedGates, gate).toContain(gate);
    }
  }, 120_000);
});
