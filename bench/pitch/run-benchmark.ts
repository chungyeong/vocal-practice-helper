import { performance } from 'node:perf_hooks';
import { PitchDetector } from 'pitchy';
import { estimatePitchYin } from '../../src/audio/pitch';
import {
  benchmarkFrameSize,
  createPitchFixtures,
  type PitchFixture,
  type PitchFixtureCategory
} from './fixtures';

const PITCHY_VERSION = '4.1.0';
const VOICED_CONFIDENCE = 0.8;
const GROSS_ERROR_CENTS = 50;
const OCTAVE_TOLERANCE_CENTS = 50;
const TIMING_REPETITIONS = 5;
const TIMING_WARMUPS = 2;
const PITCHY_POST_CLARITY_THRESHOLDS = [0.80, 0.85, 0.90, 0.95] as const;

interface Detection {
  frequencyHz: number;
  confidence: number;
}

interface ErrorCase {
  id: string;
  category: PitchFixtureCategory;
  cents: number;
}

interface ErrorRate {
  count: number;
  denominator: number;
  rate: number;
  ids: string[];
}

export interface AlgorithmMetrics {
  voiced: {
    expected: number;
    detected: number;
    missed: number;
    recall: number;
  };
  unvoiced: {
    expected: number;
    correctlyRejected: number;
    falseVoiced: number;
    falseVoicedRate: number;
  };
  centsError: {
    count: number;
    meanSigned: number;
    medianAbsolute: number;
    p95Absolute: number;
    maxAbsolute: number;
  };
  exactToneCentsError: {
    expected: number;
    detected: number;
    missed: number;
    medianAbsolute: number;
    p95Absolute: number;
    maxAbsolute: number;
  };
  grossErrors: ErrorRate;
  octaveErrors: ErrorRate;
  voicedMissIds: string[];
  falseVoicedIds: string[];
  worstCents: Array<{ id: string; cents: number }>;
  computeMs: {
    samples: number;
    median: number;
    p95: number;
    max: number;
  };
}

export interface SyntheticCiAdoptionDecision {
  candidate: string;
  qualityEligible: boolean;
  ciComputeEligible: boolean;
  syntheticCiEligible: boolean;
  qualityGates: {
    exactToneMedianAtMostFiveCents: boolean;
    exactToneP95AtMostFifteenCents: boolean;
    grossErrorRateBelowOnePercent: boolean;
    grossErrorReductionAtLeastHalf: boolean;
    octaveErrorRateBelowOnePercent: boolean;
    octaveErrorReductionAtLeastHalf: boolean;
    falseVoicedRateAtMostOnePercent: boolean;
    recallWithinFivePercentagePoints: boolean;
  };
  ciGates: {
    computeP95AtMostEightMs: boolean;
  };
  failedQualityGates: string[];
  failedCiGates: string[];
  failReasons: string[];
}

export interface PitchBenchmarkReport {
  pitchyVersion: string;
  frameSizes: Array<{ sampleRate: number; frameSize: number }>;
  timingRepetitions: number;
  pitchyComputeMeasuredOnceAcrossPostThresholds: boolean;
  fixtures: {
    total: number;
    voiced: number;
    unvoiced: number;
    sampleRates: number[];
    categories: PitchFixtureCategory[];
    pureToneMatrix: Array<{ note: string; sampleRate: number; frameSize: number }>;
  };
  algorithms: {
    currentYin: AlgorithmMetrics;
    pitchy: AlgorithmMetrics;
  };
  adoptionDecision: SyntheticCiAdoptionDecision;
  pitchyPostClaritySweep: Array<{
    threshold: number;
    metrics: AlgorithmMetrics;
    adoptionDecision: SyntheticCiAdoptionDecision;
  }>;
  thresholdSweepDecision: {
    eligibleThresholds: number[];
    anySyntheticCiEligible: boolean;
  };
}

type Detector = (fixture: PitchFixture) => Detection;

export function createDeterministicQualityProjection(report: PitchBenchmarkReport) {
  return {
    pitchyVersion: report.pitchyVersion,
    frameSizes: report.frameSizes,
    fixtures: report.fixtures,
    currentYin: baselineQualityMetrics(report.algorithms.currentYin),
    pitchyPostClaritySweep: report.pitchyPostClaritySweep.map((candidate) => ({
      threshold: candidate.threshold,
      metrics: baselineQualityMetrics(candidate.metrics),
      decision: {
        qualityEligible: candidate.adoptionDecision.qualityEligible,
        qualityGates: candidate.adoptionDecision.qualityGates,
        failReasons: candidate.adoptionDecision.failedQualityGates
      }
    })),
    qualityThresholdDecision: {
      eligibleThresholds: report.pitchyPostClaritySweep
        .filter(({ adoptionDecision }) => adoptionDecision.qualityEligible)
        .map(({ threshold }) => threshold),
      anyQualityEligible: report.pitchyPostClaritySweep
        .some(({ adoptionDecision }) => adoptionDecision.qualityEligible)
    }
  };
}

export function runPitchBenchmark(): PitchBenchmarkReport {
  const fixtures = createPitchFixtures();
  const pitchyDetectors = new Map<number, ReturnType<typeof PitchDetector.forFloat32Array>>();
  const detectors: { currentYin: Detector; pitchy: Detector } = {
    currentYin: (fixture) => {
      const estimate = estimatePitchYin(fixture.samples, fixture.sampleRate);
      const confidence = estimate?.confidence ?? 0;
      return {
        frequencyHz: estimate?.frequencyHz ?? 0,
        confidence
      };
    },
    pitchy: (fixture) => {
      let detector = pitchyDetectors.get(fixture.samples.length);
      if (!detector) {
        detector = PitchDetector.forFloat32Array(fixture.samples.length);
        pitchyDetectors.set(fixture.samples.length, detector);
      }
      const [frequencyHz, confidence] = detector.findPitch(fixture.samples, fixture.sampleRate);
      return {
        frequencyHz,
        confidence
      };
    }
  };
  const currentYinCompute = measureCompute(fixtures, detectors.currentYin);
  const pitchyCompute = measureCompute(fixtures, detectors.pitchy);
  const currentYin = measureAlgorithm(fixtures, detectors.currentYin, VOICED_CONFIDENCE, currentYinCompute);
  const pitchyPostClaritySweep = PITCHY_POST_CLARITY_THRESHOLDS.map((threshold) => {
    const metrics = measureAlgorithm(fixtures, detectors.pitchy, threshold, pitchyCompute);
    return {
      threshold,
      metrics,
      adoptionDecision: evaluateSyntheticCiAdoption(
        currentYin,
        metrics,
        `pitchy@${PITCHY_VERSION} post-clarity>=${threshold.toFixed(2)}`
      )
    };
  });
  const pitchy = pitchyPostClaritySweep[0].metrics;
  const eligibleThresholds = pitchyPostClaritySweep
    .filter(({ adoptionDecision }) => adoptionDecision.syntheticCiEligible)
    .map(({ threshold }) => threshold);
  const sampleRates = [...new Set(fixtures.map((fixture) => fixture.sampleRate))]
    .sort((left, right) => left - right);

  return {
    pitchyVersion: PITCHY_VERSION,
    frameSizes: sampleRates.map((sampleRate) => ({ sampleRate, frameSize: benchmarkFrameSize(sampleRate) })),
    timingRepetitions: TIMING_REPETITIONS,
    pitchyComputeMeasuredOnceAcrossPostThresholds: true,
    fixtures: {
      total: fixtures.length,
      voiced: fixtures.filter((fixture) => fixture.expectedFrequencyHz !== null).length,
      unvoiced: fixtures.filter((fixture) => fixture.expectedFrequencyHz === null).length,
      sampleRates,
      categories: [...new Set(fixtures.map((fixture) => fixture.category))].sort(),
      pureToneMatrix: fixtures
        .filter((fixture) => fixture.category === 'pure-tone')
        .map((fixture) => ({
          note: fixture.expectedNote ?? '',
          sampleRate: fixture.sampleRate,
          frameSize: fixture.samples.length
        }))
    },
    algorithms: { currentYin, pitchy },
    adoptionDecision: pitchyPostClaritySweep[0].adoptionDecision,
    pitchyPostClaritySweep,
    thresholdSweepDecision: {
      eligibleThresholds,
      anySyntheticCiEligible: eligibleThresholds.length > 0
    }
  };
}

export function evaluateSyntheticCiAdoption(
  currentYin: AlgorithmMetrics,
  candidate: AlgorithmMetrics,
  candidateLabel = `pitchy@${PITCHY_VERSION}`
): SyntheticCiAdoptionDecision {
  const qualityGates = {
    exactToneMedianAtMostFiveCents: candidate.exactToneCentsError.medianAbsolute <= 5,
    exactToneP95AtMostFifteenCents: candidate.exactToneCentsError.p95Absolute <= 15,
    grossErrorRateBelowOnePercent: exactErrorRate(candidate.grossErrors) < 0.01,
    grossErrorReductionAtLeastHalf:
      exactErrorRate(candidate.grossErrors) <= exactErrorRate(currentYin.grossErrors) * 0.5,
    octaveErrorRateBelowOnePercent: exactErrorRate(candidate.octaveErrors) < 0.01,
    octaveErrorReductionAtLeastHalf:
      exactErrorRate(candidate.octaveErrors) <= exactErrorRate(currentYin.octaveErrors) * 0.5,
    falseVoicedRateAtMostOnePercent:
      candidate.unvoiced.falseVoiced / candidate.unvoiced.expected <= 0.01,
    recallWithinFivePercentagePoints:
      currentYin.voiced.detected / currentYin.voiced.expected
        - candidate.voiced.detected / candidate.voiced.expected <= 0.05
  };
  const ciGates = {
    computeP95AtMostEightMs: candidate.computeMs.p95 <= 8
  };
  const failedQualityGates = failedGateNames(qualityGates);
  const failedCiGates = failedGateNames(ciGates);
  return {
    candidate: candidateLabel,
    qualityEligible: failedQualityGates.length === 0,
    ciComputeEligible: failedCiGates.length === 0,
    syntheticCiEligible: failedQualityGates.length === 0 && failedCiGates.length === 0,
    qualityGates,
    ciGates,
    failedQualityGates,
    failedCiGates,
    failReasons: [...failedQualityGates, ...failedCiGates]
  };
}

function measureAlgorithm(
  fixtures: readonly PitchFixture[],
  detect: Detector,
  voicedConfidence: number,
  computeMs: AlgorithmMetrics['computeMs']
): AlgorithmMetrics {
  const centsErrors: ErrorCase[] = [];
  const voicedMissIds: string[] = [];
  const falseVoicedIds: string[] = [];

  for (const fixture of fixtures) {
    const detection = detect(fixture);
    const voiced = detection.frequencyHz > 0 && detection.confidence >= voicedConfidence;
    if (fixture.expectedFrequencyHz === null) {
      if (voiced) {
        falseVoicedIds.push(fixture.id);
      }
      continue;
    }
    if (!voiced) {
      voicedMissIds.push(fixture.id);
      continue;
    }
    centsErrors.push({
      id: fixture.id,
      category: fixture.category,
      cents: 1_200 * Math.log2(detection.frequencyHz / fixture.expectedFrequencyHz)
    });
  }

  const voicedExpected = fixtures.filter((fixture) => fixture.expectedFrequencyHz !== null).length;
  const unvoicedExpected = fixtures.length - voicedExpected;
  const exactToneExpected = fixtures.filter((fixture) => fixture.category === 'pure-tone').length;
  const exactToneErrors = centsErrors.filter(({ category }) => category === 'pure-tone');
  const absoluteErrors = centsErrors.map(({ cents }) => Math.abs(cents));
  const exactAbsoluteErrors = exactToneErrors.map(({ cents }) => Math.abs(cents));
  const grossErrors = centsErrors.filter(({ cents }) => Math.abs(cents) > GROSS_ERROR_CENTS);
  const octaveErrors = centsErrors.filter(({ cents }) => isOctaveError(cents));
  return {
    voiced: {
      expected: voicedExpected,
      detected: centsErrors.length,
      missed: voicedMissIds.length,
      recall: roundRatio(centsErrors.length, voicedExpected)
    },
    unvoiced: {
      expected: unvoicedExpected,
      correctlyRejected: unvoicedExpected - falseVoicedIds.length,
      falseVoiced: falseVoicedIds.length,
      falseVoicedRate: roundRatio(falseVoicedIds.length, unvoicedExpected)
    },
    centsError: {
      count: centsErrors.length,
      meanSigned: round(mean(centsErrors.map(({ cents }) => cents))),
      medianAbsolute: round(percentile(absoluteErrors, 0.5)),
      p95Absolute: round(percentile(absoluteErrors, 0.95)),
      maxAbsolute: round(Math.max(0, ...absoluteErrors))
    },
    exactToneCentsError: {
      expected: exactToneExpected,
      detected: exactToneErrors.length,
      missed: exactToneExpected - exactToneErrors.length,
      medianAbsolute: round(percentile(exactAbsoluteErrors, 0.5)),
      p95Absolute: round(percentile(exactAbsoluteErrors, 0.95)),
      maxAbsolute: round(Math.max(0, ...exactAbsoluteErrors))
    },
    grossErrors: createErrorRate(grossErrors, voicedExpected),
    octaveErrors: createErrorRate(octaveErrors, voicedExpected),
    voicedMissIds,
    falseVoicedIds,
    worstCents: [...centsErrors]
      .sort((left, right) => Math.abs(right.cents) - Math.abs(left.cents))
      .slice(0, 5)
      .map(({ id, cents }) => ({ id, cents: round(cents) })),
    computeMs
  };
}

function measureCompute(
  fixtures: readonly PitchFixture[],
  detect: Detector
): AlgorithmMetrics['computeMs'] {
  for (let warmup = 0; warmup < TIMING_WARMUPS; warmup += 1) {
    for (const fixture of fixtures) {
      detect(fixture);
    }
  }
  const computeSamples: number[] = [];
  let timingSink = 0;
  for (let repetition = 0; repetition < TIMING_REPETITIONS; repetition += 1) {
    for (const fixture of fixtures) {
      const startedAt = performance.now();
      const detection = detect(fixture);
      computeSamples.push(performance.now() - startedAt);
      timingSink += detection.frequencyHz;
    }
  }
  if (!Number.isFinite(timingSink)) {
    throw new Error('Pitch benchmark timing produced a non-finite result.');
  }
  return {
    samples: computeSamples.length,
    median: round(percentile(computeSamples, 0.5), 4),
    p95: round(percentile(computeSamples, 0.95), 4),
    max: round(Math.max(...computeSamples), 4)
  };
}

function createErrorRate(errors: readonly ErrorCase[], denominator: number): ErrorRate {
  return {
    count: errors.length,
    denominator,
    rate: roundRatio(errors.length, denominator),
    ids: errors.map(({ id }) => id)
  };
}

function baselineQualityMetrics(metrics: AlgorithmMetrics) {
  return {
    voiced: metrics.voiced,
    unvoiced: metrics.unvoiced,
    centsError: metrics.centsError,
    exactToneCentsError: metrics.exactToneCentsError,
    grossErrors: {
      count: metrics.grossErrors.count,
      denominator: metrics.grossErrors.denominator,
      rate: metrics.grossErrors.rate
    },
    octaveErrors: {
      count: metrics.octaveErrors.count,
      denominator: metrics.octaveErrors.denominator,
      rate: metrics.octaveErrors.rate
    }
  };
}

function exactErrorRate(error: ErrorRate): number {
  return error.denominator === 0 ? 0 : error.count / error.denominator;
}

function failedGateNames<T extends Record<string, boolean>>(gates: T): string[] {
  return Object.entries(gates)
    .filter(([, passed]) => !passed)
    .map(([name]) => name);
}

function isOctaveError(cents: number): boolean {
  const absoluteCents = Math.abs(cents);
  const octaves = Math.round(absoluteCents / 1_200);
  return octaves >= 1 && Math.abs(absoluteCents - octaves * 1_200) <= OCTAVE_TOLERANCE_CENTS;
}

function percentile(values: readonly number[], quantile: number): number {
  if (values.length === 0) {
    return 0;
  }
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.max(0, Math.ceil(quantile * sorted.length) - 1)];
}

function mean(values: readonly number[]): number {
  return values.length === 0 ? 0 : values.reduce((total, value) => total + value, 0) / values.length;
}

function roundRatio(numerator: number, denominator: number): number {
  return denominator === 0 ? 0 : round(numerator / denominator, 4);
}

function round(value: number, digits = 3): number {
  return Number(value.toFixed(digits));
}
