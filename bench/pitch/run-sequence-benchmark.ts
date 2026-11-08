import { PitchDetector } from 'pitchy';
import { calculateRms } from '../../src/audio/pitch';
import {
  NextPitchSequenceFilter,
  NEXT_PITCH_MIN_CLARITY,
  type FilteredPitchCandidate
} from '../../src/audio/next-pitch-filter';
import {
  evaluateSyntheticCiAdoption,
  runPitchBenchmark,
  type AlgorithmMetrics
} from './run-benchmark';

const PITCHY_VERSION = '4.1.0';
const BURST_FRAMES = 8;
const CAPTURE_CONFIGS = [
  { sampleRate: 48_000, frameSize: 2_048, hopSize: 512 },
  { sampleRate: 96_000, frameSize: 4_096, hopSize: 1_024 }
] as const;

type SequenceCategory =
  | 'burst-recovery'
  | 'changing-noise'
  | 'glide'
  | 'intentional-leap'
  | 'near-jump-transient'
  | 'noise-recovery'
  | 'octave-alias'
  | 'onset-offset'
  | 'stationary-noise'
  | 'sustained'
  | 'vibrato';

interface CaptureConfig {
  sampleRate: number;
  frameSize: number;
  hopSize: number;
}

interface SequenceFrame {
  samples: Float32Array;
  expectedFrequencyHz: number | null;
  forcedDetection?: {
    frequencyHz: number;
    clarity: number;
    rms: number;
  };
  aliasKind?: 'isolated' | 'repeated';
  nearJumpTransient?: boolean;
  noiseRecoveryVoice?: boolean;
  burstRecoveryVoice?: boolean;
}

interface PitchSequence {
  id: string;
  category: SequenceCategory;
  config: CaptureConfig;
  frames: SequenceFrame[];
  acousticTransitionSampleIndex?: number;
}

interface EvaluatedFrame {
  sequence: PitchSequence;
  frame: SequenceFrame;
  frameIndex: number;
  output: FilteredPitchCandidate | null;
}

export interface PitchSequenceBenchmarkReport {
  pitchyVersion: string;
  captures: Array<{
    sampleRate: number;
    frameSize: number;
    hopSize: number;
    hopMs: number;
  }>;
  sequences: {
    total: number;
    frames: number;
    categories: SequenceCategory[];
    bySampleRate: Array<{ sampleRate: number; total: number; frames: number }>;
    overlapSamplesVerified: boolean;
  };
  metrics: PitchSequenceMetrics;
  decision: PitchSequenceDecision;
}

export interface PitchSequenceMetrics {
  noiseFrames: number;
  noiseFalseVoiced: number;
  noiseFalseVoicedRate: number;
  voicedExpectedFrames: number;
  voicedAcceptedFrames: number;
  voicedRecall: number;
  voicedP95AbsoluteCents: number;
  isolatedOctaveAliasesAccepted: number;
  repeatedOctaveAliasesAccepted: number;
  nearJumpTransientsAccepted: number;
  noiseRecoveryRecall: number;
  vibratoRecall: number;
  glideRecall: number;
  intentionalLeapLatencyMs: number;
  burstRecoveryLatencyMs: number;
}

export interface PitchSequenceDecision {
  sequenceEligible: boolean;
  gates: {
    exactToneMedianAtMostFiveCents: boolean;
    exactToneP95AtMostFifteenCents: boolean;
    grossErrorRateBelowOnePercent: boolean;
    grossErrorReductionAtLeastHalf: boolean;
    octaveErrorRateBelowOnePercent: boolean;
    octaveErrorReductionAtLeastHalf: boolean;
    recallWithinFivePercentagePoints: boolean;
    noiseFalseVoicedRateAtMostOnePercent: boolean;
    isolatedOctaveAliasesRejected: boolean;
    repeatedOctaveAliasesRejected: boolean;
    nearJumpTransientsRejected: boolean;
    noiseRecoveryRecallAtLeastNinetyPercent: boolean;
    voicedP95AtMostFiftyCents: boolean;
    vibratoRecallAtLeastNinetyPercent: boolean;
    glideRecallAtLeastNinetyPercent: boolean;
    intentionalLeapVisibleWithinEightyMs: boolean;
    burstRecoveryWithinFiveHundredMs: boolean;
  };
  failedGates: string[];
}

export function runPitchSequenceBenchmark(): PitchSequenceBenchmarkReport {
  const sequences = CAPTURE_CONFIGS.flatMap((config) => createSequences(config));
  const detectors = new Map<number, ReturnType<typeof PitchDetector.forFloat32Array>>();
  const evaluated: EvaluatedFrame[] = [];

  for (const sequence of sequences) {
    let detector = detectors.get(sequence.config.frameSize);
    if (!detector) {
      detector = PitchDetector.forFloat32Array(sequence.config.frameSize);
      detectors.set(sequence.config.frameSize, detector);
    }
    const filter = new NextPitchSequenceFilter();
    sequence.frames.forEach((frame, frameIndex) => {
      const detected = frame.forcedDetection
        ?? detectPitch(detector!, frame.samples, sequence.config.sampleRate);
      evaluated.push({
        sequence,
        frame,
        frameIndex,
        output: filter.accept({
          timestampMs: frameIndex * hopMs(sequence.config),
          ...detected
        })
      });
    });
  }

  const noiseFrames = evaluated.filter(({ sequence }) =>
    sequence.category === 'stationary-noise' || sequence.category === 'changing-noise'
  );
  const voicedFrames = evaluated.filter(({ frame }) => frame.expectedFrequencyHz !== null);
  const acceptedVoicedFrames = voicedFrames.filter(({ output }) => output !== null);
  const centsErrors = acceptedVoicedFrames
    .map(({ frame, output }) => Math.abs(centsBetween(
      frame.expectedFrequencyHz!,
      output!.frequencyHz
    )))
    .sort((left, right) => left - right);
  const vibratoFrames = voicedFrames.filter(({ sequence }) => sequence.category === 'vibrato');
  const glideFrames = voicedFrames.filter(({ sequence }) => sequence.category === 'glide');
  const isolatedAliases = evaluated.filter(({ frame }) => frame.aliasKind === 'isolated');
  const repeatedAliases = evaluated.filter(({ frame }) => frame.aliasKind === 'repeated');
  const nearJumpTransients = evaluated.filter(({ frame }) => frame.nearJumpTransient);
  const recoveryVoiceFrames = evaluated.filter(({ frame }) => frame.noiseRecoveryVoice);
  const leapLatencies = sequences
    .filter(({ category }) => category === 'intentional-leap')
    .map((sequence) => leapLatencyMs(
      evaluated.filter((frame) => frame.sequence === sequence),
      sequence
    ));
  const burstRecoveryLatencies = sequences
    .filter(({ category }) => category === 'burst-recovery')
    .map((sequence) => burstRecoveryLatencyMs(
      evaluated.filter((frame) => frame.sequence === sequence),
      sequence
    ));
  const metrics: PitchSequenceMetrics = {
    noiseFrames: noiseFrames.length,
    noiseFalseVoiced: noiseFrames.filter(({ output }) => output !== null).length,
    noiseFalseVoicedRate: ratio(
      noiseFrames.filter(({ output }) => output !== null).length,
      noiseFrames.length
    ),
    voicedExpectedFrames: voicedFrames.length,
    voicedAcceptedFrames: acceptedVoicedFrames.length,
    voicedRecall: ratio(acceptedVoicedFrames.length, voicedFrames.length),
    voicedP95AbsoluteCents: percentile(centsErrors, 0.95),
    isolatedOctaveAliasesAccepted:
      isolatedAliases.filter(({ output }) => output !== null).length,
    repeatedOctaveAliasesAccepted:
      repeatedAliases.filter(({ output }) => output !== null).length,
    nearJumpTransientsAccepted:
      nearJumpTransients.filter(({ output }) => output !== null).length,
    noiseRecoveryRecall: ratio(
      recoveryVoiceFrames.filter(({ output }) => output !== null).length,
      recoveryVoiceFrames.length
    ),
    vibratoRecall: ratio(
      vibratoFrames.filter(({ output }) => output !== null).length,
      vibratoFrames.length
    ),
    glideRecall: ratio(
      glideFrames.filter(({ output }) => output !== null).length,
      glideFrames.length
    ),
    intentionalLeapLatencyMs: Math.max(...leapLatencies),
    burstRecoveryLatencyMs: Math.max(...burstRecoveryLatencies)
  };
  const rawReport = runPitchBenchmark();
  const rawCandidate = rawReport.pitchyPostClaritySweep
    .find(({ threshold }) => threshold === NEXT_PITCH_MIN_CLARITY);
  if (!rawCandidate) {
    throw new Error(
      `Pitchy raw benchmark does not include post-clarity ${NEXT_PITCH_MIN_CLARITY}.`
    );
  }
  const decision = evaluatePitchSequenceDecision(
    metrics,
    rawReport.algorithms.currentYin,
    rawCandidate.metrics
  );

  return {
    pitchyVersion: PITCHY_VERSION,
    captures: CAPTURE_CONFIGS.map((config) => ({
      ...config,
      hopMs: roundTo(hopMs(config), 3)
    })),
    sequences: {
      total: sequences.length,
      frames: evaluated.length,
      categories: [...new Set(sequences.map(({ category }) => category))].sort(),
      bySampleRate: CAPTURE_CONFIGS.map(({ sampleRate }) => {
        const matching = sequences.filter((sequence) => sequence.config.sampleRate === sampleRate);
        return {
          sampleRate,
          total: matching.length,
          frames: matching.reduce((total, sequence) => total + sequence.frames.length, 0)
        };
      }),
      overlapSamplesVerified: sequences.every(({ frames, config }) =>
        verifyFrameOverlap(frames, config)
      )
    },
    metrics: {
      ...metrics,
      noiseFalseVoicedRate: round(metrics.noiseFalseVoicedRate),
      voicedRecall: round(metrics.voicedRecall),
      voicedP95AbsoluteCents: round(metrics.voicedP95AbsoluteCents),
      noiseRecoveryRecall: round(metrics.noiseRecoveryRecall),
      vibratoRecall: round(metrics.vibratoRecall),
      glideRecall: round(metrics.glideRecall),
      intentionalLeapLatencyMs: round(metrics.intentionalLeapLatencyMs),
      burstRecoveryLatencyMs: round(metrics.burstRecoveryLatencyMs)
    },
    decision
  };
}

export function evaluatePitchSequenceDecision(
  metrics: PitchSequenceMetrics,
  currentYin: AlgorithmMetrics,
  candidate: AlgorithmMetrics
): PitchSequenceDecision {
  const rawQuality = evaluateSyntheticCiAdoption(
    currentYin,
    candidate,
    `pitchy@${PITCHY_VERSION} post-clarity>=${NEXT_PITCH_MIN_CLARITY.toFixed(2)}`
  ).qualityGates;
  const gates = {
    exactToneMedianAtMostFiveCents: rawQuality.exactToneMedianAtMostFiveCents,
    exactToneP95AtMostFifteenCents: rawQuality.exactToneP95AtMostFifteenCents,
    grossErrorRateBelowOnePercent: rawQuality.grossErrorRateBelowOnePercent,
    grossErrorReductionAtLeastHalf: rawQuality.grossErrorReductionAtLeastHalf,
    octaveErrorRateBelowOnePercent: rawQuality.octaveErrorRateBelowOnePercent,
    octaveErrorReductionAtLeastHalf: rawQuality.octaveErrorReductionAtLeastHalf,
    recallWithinFivePercentagePoints: rawQuality.recallWithinFivePercentagePoints,
    noiseFalseVoicedRateAtMostOnePercent: metrics.noiseFalseVoicedRate <= 0.01,
    isolatedOctaveAliasesRejected: metrics.isolatedOctaveAliasesAccepted === 0,
    repeatedOctaveAliasesRejected: metrics.repeatedOctaveAliasesAccepted === 0,
    nearJumpTransientsRejected: metrics.nearJumpTransientsAccepted === 0,
    noiseRecoveryRecallAtLeastNinetyPercent: metrics.noiseRecoveryRecall >= 0.9,
    voicedP95AtMostFiftyCents: metrics.voicedP95AbsoluteCents <= 50,
    vibratoRecallAtLeastNinetyPercent: metrics.vibratoRecall >= 0.9,
    glideRecallAtLeastNinetyPercent: metrics.glideRecall >= 0.9,
    intentionalLeapVisibleWithinEightyMs: metrics.intentionalLeapLatencyMs <= 80,
    burstRecoveryWithinFiveHundredMs: metrics.burstRecoveryLatencyMs <= 500
  };
  const failedGates = Object.entries(gates)
    .filter(([, passed]) => !passed)
    .map(([name]) => name);
  return {
    sequenceEligible: failedGates.length === 0,
    gates,
    failedGates
  };
}

export function createDeterministicSequenceProjection(report: PitchSequenceBenchmarkReport) {
  return {
    pitchyVersion: report.pitchyVersion,
    captures: report.captures,
    sequences: report.sequences,
    metrics: report.metrics,
    decision: report.decision
  };
}

function createSequences(config: CaptureConfig): PitchSequence[] {
  const sustained = toneFrames(80, () => 220, config);
  const onsetOffset = scheduledToneFrames(
    150,
    (position) => position < 25 || position >= 105 ? null : 220,
    config
  );
  const vibrato = toneFrames(
    140,
    (position) => 220 * 2 ** (
      (35 * Math.sin((2 * Math.PI * position) / 42)) / 1_200
    ),
    config
  );
  const glide = toneFrames(
    160,
    (position) => 220 * 2 ** ((700 * position / 159) / 1_200),
    config
  );
  const leap = scheduledToneFrames(
    70,
    (position) => position < 35 ? 220 : 440,
    config
  );
  const aliasFrames = toneFrames(63, () => 220, config);
  markForcedTransient(aliasFrames, 30, 440, { aliasKind: 'isolated' });
  markForcedTransient(aliasFrames, 41, 440, { aliasKind: 'repeated' });
  markForcedTransient(aliasFrames, 42, 440, { aliasKind: 'repeated' });
  const nearJumpFrames = toneFrames(51, () => 220, config);
  markForcedTransient(nearJumpFrames, 30, 220 * 2 ** (4.9 / 12), {
    nearJumpTransient: true
  });
  const noiseRecovery = noiseSilenceVoiceFrames(config);
  const burstRecovery = burstVoiceFrames(config);

  return [
    createSequence('sustained-a3', 'sustained', sustained, config),
    createSequence('silence-onset-offset', 'onset-offset', onsetOffset, config),
    createSequence(
      'stationary-white-noise',
      'stationary-noise',
      noiseFrames(420, config.sampleRate ^ 0x51_7a, () => 0.035, config),
      config
    ),
    createSequence(
      'changing-white-noise',
      'changing-noise',
      noiseFrames(420, config.sampleRate ^ 0xa7_15, (position) => {
        const phase = position % 120;
        return phase < 60
          ? 0.008 + phase * 0.0018
          : 0.116 - (phase - 60) * 0.0018;
      }, config),
      config
    ),
    createSequence('octave-aliases', 'octave-alias', aliasFrames, config),
    createSequence('vibrato-a3', 'vibrato', vibrato, config),
    createSequence('glide-a3-e4', 'glide', glide, config),
    createSequence(
      'intentional-octave-leap',
      'intentional-leap',
      leap,
      config,
      35 * config.hopSize
    ),
    createSequence(
      'near-five-semitone-transient',
      'near-jump-transient',
      nearJumpFrames,
      config
    ),
    createSequence('noise-silence-voice', 'noise-recovery', noiseRecovery, config),
    createSequence(
      'loud-burst-then-voice',
      'burst-recovery',
      burstRecovery,
      config,
      BURST_FRAMES * config.hopSize
    )
  ];
}

function createSequence(
  id: string,
  category: SequenceCategory,
  frames: SequenceFrame[],
  config: CaptureConfig,
  acousticTransitionSampleIndex?: number
): PitchSequence {
  return {
    id: `${id}-${config.sampleRate}`,
    category,
    config,
    frames,
    acousticTransitionSampleIndex
  };
}

function toneFrames(
  count: number,
  frequencyAt: (position: number) => number,
  config: CaptureConfig
): SequenceFrame[] {
  return scheduledToneFrames(count, frequencyAt, config);
}

function scheduledToneFrames(
  count: number,
  frequencyAt: (position: number) => number | null,
  config: CaptureConfig
): SequenceFrame[] {
  const sampleCount = config.frameSize + Math.max(0, count - 1) * config.hopSize;
  let phase = 0;
  const continuous = Float32Array.from({ length: sampleCount }, (_, sampleIndex) => {
    const position = Math.min(count - 1, sampleIndex / config.hopSize);
    const frequencyHz = frequencyAt(position);
    if (frequencyHz === null) {
      return 0;
    }
    phase += (2 * Math.PI * frequencyHz) / config.sampleRate;
    return 0.62 * Math.sin(phase)
      + 0.18 * Math.sin(phase * 2)
      + 0.08 * Math.sin(phase * 3);
  });
  const centerOffsetFrames = config.frameSize / (2 * config.hopSize);
  return Array.from({ length: count }, (_, frameIndex) => ({
    expectedFrequencyHz: frequencyAt(
      Math.min(count - 1, frameIndex + centerOffsetFrames)
    ),
    samples: continuous.slice(
      frameIndex * config.hopSize,
      frameIndex * config.hopSize + config.frameSize
    )
  }));
}

function noiseFrames(
  count: number,
  seed: number,
  amplitudeAt: (position: number) => number,
  config: CaptureConfig
): SequenceFrame[] {
  let state = seed >>> 0;
  const sampleCount = config.frameSize + Math.max(0, count - 1) * config.hopSize;
  const continuous = Float32Array.from({ length: sampleCount }, (_, sampleIndex) => {
    const amplitude = amplitudeAt(
      Math.min(count - 1, sampleIndex / config.hopSize)
    );
    state = nextNoiseState(state);
    return noiseSample(state, amplitude);
  });
  return sliceContinuousFrames(
    continuous,
    count,
    config,
    () => ({ expectedFrequencyHz: null })
  );
}

function noiseSilenceVoiceFrames(config: CaptureConfig): SequenceFrame[] {
  const count = 150;
  const sampleCount = config.frameSize + (count - 1) * config.hopSize;
  let state = (config.sampleRate ^ 0xd3_91) >>> 0;
  let phase = 0;
  const continuous = Float32Array.from({ length: sampleCount }, (_, sampleIndex) => {
    const position = Math.min(count - 1, sampleIndex / config.hopSize);
    if (position < 60) {
      state = nextNoiseState(state);
      return noiseSample(state, 0.14);
    }
    if (position < 90) {
      return 0;
    }
    phase += (2 * Math.PI * 220) / config.sampleRate;
    return 0.28 * Math.sin(phase) + 0.08 * Math.sin(phase * 2);
  });
  const centerOffsetFrames = config.frameSize / (2 * config.hopSize);
  return sliceContinuousFrames(continuous, count, config, (frameIndex) => {
    const voice = frameIndex + centerOffsetFrames >= 90;
    return {
      expectedFrequencyHz: voice ? 220 : null,
      noiseRecoveryVoice: voice
    };
  });
}

/** A loud unclear burst, like a microphone start transient, followed without a pause by a steady A3 voice. */
function burstVoiceFrames(config: CaptureConfig): SequenceFrame[] {
  const count = 110;
  const sampleCount = config.frameSize + (count - 1) * config.hopSize;
  let state = (config.sampleRate ^ 0x6b_2e) >>> 0;
  let phase = 0;
  const continuous = Float32Array.from({ length: sampleCount }, (_, sampleIndex) => {
    if (sampleIndex < BURST_FRAMES * config.hopSize) {
      state = nextNoiseState(state);
      return noiseSample(state, 0.95);
    }
    phase += (2 * Math.PI * 220) / config.sampleRate;
    return 0.62 * Math.sin(phase)
      + 0.18 * Math.sin(phase * 2)
      + 0.08 * Math.sin(phase * 3);
  });
  const centerOffsetFrames = config.frameSize / (2 * config.hopSize);
  return sliceContinuousFrames(continuous, count, config, (frameIndex) => {
    const voice = frameIndex + centerOffsetFrames >= BURST_FRAMES;
    return {
      expectedFrequencyHz: voice ? 220 : null,
      burstRecoveryVoice: voice
    };
  });
}

function sliceContinuousFrames(
  continuous: Float32Array,
  count: number,
  config: CaptureConfig,
  metadataAt: (frameIndex: number) => Omit<SequenceFrame, 'samples'>
): SequenceFrame[] {
  return Array.from({ length: count }, (_, frameIndex) => ({
    ...metadataAt(frameIndex),
    samples: continuous.slice(
      frameIndex * config.hopSize,
      frameIndex * config.hopSize + config.frameSize
    )
  }));
}

function markForcedTransient(
  frames: SequenceFrame[],
  index: number,
  frequencyHz: number,
  metadata: Pick<SequenceFrame, 'aliasKind' | 'nearJumpTransient'>
): void {
  frames[index] = {
    ...frames[index],
    expectedFrequencyHz: null,
    forcedDetection: {
      frequencyHz,
      clarity: 0.98,
      rms: 0.08
    },
    ...metadata
  };
}

function detectPitch(
  detector: ReturnType<typeof PitchDetector.forFloat32Array>,
  samples: Float32Array,
  sampleRate: number
): { frequencyHz: number; clarity: number; rms: number } {
  const [frequencyHz, clarity] = detector.findPitch(samples, sampleRate);
  return {
    frequencyHz,
    clarity,
    rms: calculateRms(samples)
  };
}

function burstRecoveryLatencyMs(
  frames: readonly EvaluatedFrame[],
  sequence: PitchSequence
): number {
  const burstEndSampleIndex = sequence.acousticTransitionSampleIndex;
  const voiceAccepted = frames.find(({ frame, output }) =>
    frame.burstRecoveryVoice && output !== null
  );
  return burstEndSampleIndex !== undefined && voiceAccepted
    ? calculateCausalLeapLatencyMs(burstEndSampleIndex, voiceAccepted.frameIndex, sequence.config)
    : Number.POSITIVE_INFINITY;
}

function leapLatencyMs(
  frames: readonly EvaluatedFrame[],
  sequence: PitchSequence
): number {
  const transitionSampleIndex = sequence.acousticTransitionSampleIndex;
  const leapAccepted = frames.find(({ frameIndex, output }) =>
    transitionSampleIndex !== undefined
      && frameAvailabilitySampleIndex(frameIndex, sequence.config) >= transitionSampleIndex
      && output?.startsNewSegment
  );
  return transitionSampleIndex !== undefined && leapAccepted
    ? calculateCausalLeapLatencyMs(
      transitionSampleIndex,
      leapAccepted.frameIndex,
      sequence.config
    )
    : Number.POSITIVE_INFINITY;
}

export function calculateCausalLeapLatencyMs(
  acousticTransitionSampleIndex: number,
  acceptedFrameIndex: number,
  config: CaptureConfig
): number {
  const availableSampleIndex = frameAvailabilitySampleIndex(acceptedFrameIndex, config);
  return (
    (availableSampleIndex - acousticTransitionSampleIndex)
    / config.sampleRate
  ) * 1_000;
}

function frameAvailabilitySampleIndex(
  frameIndex: number,
  config: CaptureConfig
): number {
  return frameIndex * config.hopSize + config.frameSize;
}

function verifyFrameOverlap(
  frames: readonly SequenceFrame[],
  config: CaptureConfig
): boolean {
  for (let index = 1; index < frames.length; index += 1) {
    const previous = frames[index - 1].samples;
    const current = frames[index].samples;
    for (
      let sampleIndex = config.hopSize;
      sampleIndex < config.frameSize;
      sampleIndex += 1
    ) {
      if (previous[sampleIndex] !== current[sampleIndex - config.hopSize]) {
        return false;
      }
    }
  }
  return true;
}

function nextNoiseState(state: number): number {
  return (Math.imul(1_664_525, state) + 1_013_904_223) >>> 0;
}

function noiseSample(state: number, amplitude: number): number {
  return ((state / 0x1_0000_0000) * 2 - 1) * amplitude;
}

function hopMs(config: CaptureConfig): number {
  return (config.hopSize / config.sampleRate) * 1_000;
}

function centsBetween(expectedHz: number, actualHz: number): number {
  return 1_200 * Math.log2(actualHz / expectedHz);
}

function ratio(numerator: number, denominator: number): number {
  return denominator === 0 ? 0 : numerator / denominator;
}

function percentile(values: readonly number[], quantile: number): number {
  if (values.length === 0) {
    return Number.POSITIVE_INFINITY;
  }
  return values[Math.ceil(values.length * quantile) - 1];
}

function round(value: number): number {
  return roundTo(value, 4);
}

function roundTo(value: number, digits: number): number {
  return Number.isFinite(value) ? Number(value.toFixed(digits)) : value;
}
