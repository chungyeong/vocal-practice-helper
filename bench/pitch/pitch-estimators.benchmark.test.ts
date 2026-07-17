import { readFileSync } from 'node:fs';
import { createPitchFixtures } from './fixtures';
import {
  createDeterministicQualityProjection,
  evaluateSyntheticCiAdoption,
  runPitchBenchmark
} from './run-benchmark';

describe('deterministic singing-relevant pitch estimator benchmark', () => {
  it('reports comparable quality and compute metrics for current YIN and pinned Pitchy', () => {
    const report = runPitchBenchmark();
    const fixtures = createPitchFixtures();

    expect(report.pitchyVersion).toBe('4.1.0');
    expect(report.pitchyComputeMeasuredOnceAcrossPostThresholds).toBe(true);
    expect(report.pitchyPostClaritySweep.map(({ threshold }) => threshold)).toEqual([
      0.80,
      0.85,
      0.90,
      0.95
    ]);
    expect(report.frameSizes).toEqual([
      { sampleRate: 44_100, frameSize: 2_048 },
      { sampleRate: 48_000, frameSize: 2_048 },
      { sampleRate: 96_000, frameSize: 2_048 }
    ]);
    expect(report.fixtures.sampleRates).toEqual([44_100, 48_000, 96_000]);
    expect(report.fixtures.unvoiced).toBeGreaterThanOrEqual(100);
    expect(report.fixtures.categories).toEqual(expect.arrayContaining([
      'pure-tone',
      'harmonic-rich',
      'missing-fundamental',
      'seeded-noise',
      'clipping',
      'dc-offset',
      'agc-envelope'
    ]));
    expect(report.fixtures.voiced).toBeGreaterThan(0);
    expect(report.fixtures.unvoiced).toBeGreaterThan(0);
    expect(report.fixtures.pureToneMatrix).toEqual(
      [44_100, 48_000, 96_000].flatMap((sampleRate) =>
        ['C2', 'C3', 'C4', 'C5', 'C6'].map((note) => ({
          note,
          sampleRate,
          frameSize: 2_048
        }))
      )
    );
    for (const fixture of fixtures) {
      expect(fixture.samples).toHaveLength(2_048);
    }

    for (const metrics of Object.values(report.algorithms)) {
      expect(metrics.voiced.expected).toBe(report.fixtures.voiced);
      expect(metrics.unvoiced.expected).toBe(report.fixtures.unvoiced);
      expect(metrics.centsError.count).toBe(metrics.voiced.detected);
      expect(metrics.exactToneCentsError.expected).toBe(15);
      expect(metrics.grossErrors.denominator).toBe(metrics.voiced.expected);
      expect(metrics.grossErrors.rate).toBeCloseTo(
        metrics.grossErrors.count / metrics.voiced.expected,
        4
      );
      expect(metrics.octaveErrors.denominator).toBe(metrics.voiced.expected);
      expect(metrics.octaveErrors.rate).toBeCloseTo(
        metrics.octaveErrors.count / metrics.voiced.expected,
        4
      );
      expect(metrics.computeMs.samples).toBe(report.fixtures.total * report.timingRepetitions);
      expect(Number.isFinite(metrics.computeMs.p95)).toBe(true);
    }

    const decision = evaluateSyntheticCiAdoption(
      report.algorithms.currentYin,
      report.algorithms.pitchy,
      report.adoptionDecision.candidate
    );
    expect(report.adoptionDecision).toEqual(decision);
    expect(decision.qualityGates).toEqual({
      exactToneMedianAtMostFiveCents:
        report.algorithms.pitchy.exactToneCentsError.medianAbsolute <= 5,
      exactToneP95AtMostFifteenCents:
        report.algorithms.pitchy.exactToneCentsError.p95Absolute <= 15,
      grossErrorRateBelowOnePercent:
        report.algorithms.pitchy.grossErrors.count / report.algorithms.pitchy.grossErrors.denominator < 0.01,
      grossErrorReductionAtLeastHalf:
        report.algorithms.pitchy.grossErrors.count / report.algorithms.pitchy.grossErrors.denominator
          <= (report.algorithms.currentYin.grossErrors.count
            / report.algorithms.currentYin.grossErrors.denominator) * 0.5,
      octaveErrorRateBelowOnePercent:
        report.algorithms.pitchy.octaveErrors.count / report.algorithms.pitchy.octaveErrors.denominator < 0.01,
      octaveErrorReductionAtLeastHalf:
        report.algorithms.pitchy.octaveErrors.count / report.algorithms.pitchy.octaveErrors.denominator
          <= (report.algorithms.currentYin.octaveErrors.count
            / report.algorithms.currentYin.octaveErrors.denominator) * 0.5,
      falseVoicedRateAtMostOnePercent:
        report.algorithms.pitchy.unvoiced.falseVoiced / report.algorithms.pitchy.unvoiced.expected <= 0.01,
      recallWithinFivePercentagePoints:
        report.algorithms.currentYin.voiced.detected / report.algorithms.currentYin.voiced.expected
          - report.algorithms.pitchy.voiced.detected / report.algorithms.pitchy.voiced.expected <= 0.05
    });
    expect(decision.ciGates.computeP95AtMostEightMs).toBe(report.algorithms.pitchy.computeMs.p95 <= 8);
    expect(decision.qualityEligible).toBe(Object.values(decision.qualityGates).every(Boolean));
    expect(decision.ciComputeEligible).toBe(Object.values(decision.ciGates).every(Boolean));
    expect(decision.syntheticCiEligible).toBe(decision.qualityEligible && decision.ciComputeEligible);
    expect(decision.failReasons).toEqual([
      ...decision.failedQualityGates,
      ...decision.failedCiGates
    ]);
    for (const candidate of report.pitchyPostClaritySweep) {
      expect(candidate.metrics.computeMs).toEqual(report.algorithms.pitchy.computeMs);
      expect(candidate.adoptionDecision).toEqual(evaluateSyntheticCiAdoption(
        report.algorithms.currentYin,
        candidate.metrics,
        `pitchy@4.1.0 post-clarity>=${candidate.threshold.toFixed(2)}`
      ));
    }
    expect(report.thresholdSweepDecision.eligibleThresholds).toEqual(
      report.pitchyPostClaritySweep
        .filter(({ adoptionDecision }) => adoptionDecision.syntheticCiEligible)
        .map(({ threshold }) => threshold)
    );
    expect(report.thresholdSweepDecision.anySyntheticCiEligible).toBe(
      report.pitchyPostClaritySweep.some(({ adoptionDecision }) => adoptionDecision.syntheticCiEligible)
    );
    const qualityBaseline = JSON.parse(readFileSync(
      new URL('./quality-baseline.json', import.meta.url),
      'utf8'
    )) as unknown;
    expect(createDeterministicQualityProjection(report)).toEqual(qualityBaseline);

    console.log(`PITCH_BENCHMARK_RESULT ${JSON.stringify(report)}`);
  }, 30_000);
});
