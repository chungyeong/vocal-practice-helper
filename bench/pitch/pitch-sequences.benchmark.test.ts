import { readFileSync } from 'node:fs';
import {
  calculateCausalLeapLatencyMs,
  createDeterministicSequenceProjection,
  evaluatePitchSequenceDecision,
  runPitchSequenceBenchmark
} from './run-sequence-benchmark';
import {
  runPitchBenchmark,
  type AlgorithmMetrics
} from './run-benchmark';
import { NEXT_PITCH_MIN_CLARITY } from '../../src/audio/next-pitch-filter';

describe('Pitchy temporal sequence quality gate', () => {
  it('passes every explicit preview gate with deterministic evidence', () => {
    const report = runPitchSequenceBenchmark();

    expect(report.pitchyVersion).toBe('4.1.0');
    expect(report.captures).toEqual([
      { sampleRate: 48_000, frameSize: 2_048, hopSize: 512, hopMs: 10.667 },
      { sampleRate: 96_000, frameSize: 4_096, hopSize: 1_024, hopMs: 10.667 }
    ]);
    expect(report.sequences.bySampleRate).toEqual([
      { sampleRate: 48_000, total: 11, frames: 1_814 },
      { sampleRate: 96_000, total: 11, frames: 1_814 }
    ]);
    expect(report.sequences.categories).toEqual([
      'burst-recovery',
      'changing-noise',
      'glide',
      'intentional-leap',
      'near-jump-transient',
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
    expect(report.decision.sequenceEligible).toBe(true);
    expect(Object.values(report.decision.gates).every(Boolean)).toBe(true);

    const baseline = JSON.parse(readFileSync(
      new URL('./sequence-quality-baseline.json', import.meta.url),
      'utf8'
    )) as unknown;
    expect(createDeterministicSequenceProjection(report)).toEqual(baseline);

    console.log(`PITCH_SEQUENCE_BENCHMARK_RESULT ${JSON.stringify(report)}`);
  }, 30_000);

  it('fails sequence eligibility for every violated retained raw quality metric', () => {
    const sequence = runPitchSequenceBenchmark();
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
  }, 30_000);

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

    const sequence = runPitchSequenceBenchmark();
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
  }, 30_000);

  it('fails sequence eligibility when a voice after a loud burst is not accepted within 500 ms', () => {
    const sequence = runPitchSequenceBenchmark();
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
  }, 30_000);
});
