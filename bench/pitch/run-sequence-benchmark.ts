import { PitchDetector } from 'pitchy';
import { calculateRms } from '../../src/audio/pitch';
import {
  NextPitchSequenceFilter,
  NEXT_PITCH_MIN_CLARITY,
  type FilteredPitchCandidate,
  type RawPitchCandidate
} from '../../src/audio/next-pitch-filter';
import {
  evaluateSyntheticCiAdoption,
  runPitchBenchmark,
  type AlgorithmMetrics
} from './run-benchmark';

const PITCHY_VERSION = '4.1.0';
const BURST_FRAMES = 8;
const CAPTURE_CONFIGS = [
  { sampleRate: 44_100, frameSize: 2_048, hopSize: 512 },
  { sampleRate: 48_000, frameSize: 2_048, hopSize: 512 },
  { sampleRate: 96_000, frameSize: 4_096, hopSize: 1_024 }
] as const;
// The detector queue holds at most one frame behind the one being handled, so a detector slower
// than the hop sees every frame, every second frame, or every third frame.
const DELIVERY_STRIDES = [1, 2, 3] as const;
const CONFIRMATION_LIMIT_MS = 80;
const SWEPT_LEAP_PAIRS_HZ = [
  [220, 440],
  [196, 392],
  [262, 523],
  [165, 330],
  [220, 330],
  [247, 494],
  [330, 660],
  [440, 220],
  [392, 196],
  [174.6, 349.2],
  [110, 220],
  [130.8, 261.6]
] as const;
const SWEPT_LEAP_LEVELS = [0.1, 0.3, 1] as const;
const SWEPT_LEAP_TRANSITION_FRAMES = [35, 36, 37, 38] as const;
const SWEPT_LEAP_FRAMES = 80;
const SWEPT_ONSET_NOTES_HZ = [110, 147, 196, 220, 262, 330, 440, 523] as const;
const SWEPT_ONSET_LEVELS = [0.05, 0.2, 0.6] as const;
const SWEPT_ONSET_FRAMES_BEFORE_VOICE = [20, 21, 22, 23] as const;
const SWEPT_ONSET_FRAMES = 70;
const NOISE_AFTER_VOICE_HOPS = 50;
const NOISE_AFTER_VOICE_NOISE_FRAMES = 420;
// Stationary 0.05 RMS noise straight after a sustained A3 voice whose detector readings are clear
// (clarity 0.95) on a regular share of frames, at the voice pitch or another one. The clear pair of
// the two-in-six pattern arrives on noise frames 2 and 3, while the voice's transition window is still
// open after the three frames that straddle the voice, so a pair of clear frames could reopen it.
const NOISE_AFTER_VOICE_PATTERNS = [
  { id: 'clear-every-4th-same-pitch', noiseHz: 220, readsClear: (frame: number) => frame % 4 === 3 },
  { id: 'clear-every-3rd-same-pitch', noiseHz: 220, readsClear: (frame: number) => frame % 3 === 2 },
  { id: 'two-clear-in-6-same-pitch', noiseHz: 220, readsClear: (frame: number) => frame % 6 === 2 || frame % 6 === 3 },
  { id: 'five-clear-in-12-other-pitch', noiseHz: 330, readsClear: (frame: number) => frame % 12 >= 7 },
  { id: 'five-clear-in-12-same-pitch', noiseHz: 220, readsClear: (frame: number) => frame % 12 >= 7 }
] as const;

// Known limitations the owner accepted on 2026-11-09. They are measured and locked by the baseline
// so a change in either direction shows, but they are not gates and stay out of the aggregate metrics.
const KNOWN_LIMITATION_NOISE_AFTER_VOICE_PATTERNS = [
  { id: 'three-clear-in-7-same-pitch', noiseHz: 220, readsClear: (frame: number) => (frame + 1) % 7 >= 4 },
  {
    id: 'three-alternate-clear-in-10-same-pitch',
    noiseHz: 220,
    readsClear: (frame: number) => [5, 7, 9].includes((frame + 3) % 10)
  }
] as const;
const SHORT_MIDDLE_NOTE_TRIPLES_HZ = [
  [220, 440, 220],
  [220, 330, 440],
  [196, 392, 262],
  [262, 523, 262],
  [440, 220, 330]
] as const;
const SHORT_MIDDLE_NOTE_LEVELS = [0.1, 0.3, 1] as const;
const SHORT_MIDDLE_NOTE_HOPS = [6, 7, 8] as const;
const SHORT_MIDDLE_NOTE_FIRST_LEAP_FRAME = 36;
const SHORT_MIDDLE_NOTE_SUB_HOP_STEPS = 8;
const SHORT_MIDDLE_NOTE_FRAMES = 80;
const SHORT_MIDDLE_NOTE_MATCH_CENTS = 50;
const BREATHY_CLEAR_PROBABILITIES = [0.8, 0.7] as const;
const BREATHY_SEEDS = 50;
const BREATHY_FRAMES = 300;
const BREATHY_CLEAR_LEAD_FRAMES = 30;
const KNOWN_LIMITATION_DESCRIPTIONS = {
  sameClearBurstNoiseAfterVoice:
    'Stationary 0.05 RMS noise straight after a sustained 0.14 RMS A3 voice, reading clear (220 Hz, '
      + 'clarity 0.95) in runs of three in every seven frames, or on three alternate frames in every ten, '
      + 'which every-second-frame delivery sees as runs of three. Clear runs at the voice pitch are '
      + 'accepted as voice. False-voiced output counts from the first all-noise frame.',
  shortMiddleNoteSecondLeap:
    'Three-note sequences (five note triples, levels 0.1/0.3/1) whose middle note lasts 6 to 8 hops, '
      + 'with the first leap at hop 36 plus each eighth of a hop. Latency runs causally from the second '
      + 'leap to the first fully available frame accepted within 50 cents of the third note, and can '
      + 'exceed 80 ms even when every frame is detected.',
  breathyVoiceRecall:
    'A steady 0.1 RMS A3 voice whose readings after 30 clear frames are clear (clarity 0.95) with a '
      + 'seeded independent probability and otherwise just below the clarity threshold (0.85); 50 seeds '
      + 'of 300 frames at every stride and phase. Recall is the share of delivered clear readings after '
      + 'the lead that the filter accepts.'
} as const;

type SequenceCategory =
  | 'burst-recovery'
  | 'changing-noise'
  | 'glide'
  | 'intentional-leap'
  | 'near-jump-transient'
  | 'noise-after-voice'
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
  /** A frame whose whole detector window lies in the noise that follows a voice. */
  noiseAfterVoice?: boolean;
}

interface PitchSequence {
  id: string;
  category: SequenceCategory;
  config: CaptureConfig;
  frames: SequenceFrame[];
  acousticTransitionSampleIndex?: number;
}

interface SweptCase {
  config: CaptureConfig;
  candidates: RawPitchCandidate[];
  transitionSampleIndex: number;
}

interface NoiseAfterVoicePattern {
  id: string;
  noiseHz: number;
  readsClear: (frame: number) => boolean;
}

/** The worst result of one swept or replayed case family at one sample rate and delivery stride. */
export interface DeliverySweepRow {
  sampleRate: number;
  everyNthFrame: number;
  cases: number;
  worstLatencyMs: number;
  casesOverEightyMs: number;
}

export interface DeliveryAliasRow {
  everyNthFrame: number;
  isolatedAliasesDelivered: number;
  isolatedAliasesAccepted: number;
}

export interface DeliveryNoiseRow {
  everyNthFrame: number;
  frames: number;
  falseVoiced: number;
  falseVoicedRate: number;
}

/**
 * False-voiced output over the all-noise frames of one voice-then-noise sequence at one stride.
 * A phase whose delivered noise frames all read clear is a steady clear tone to the filter, not
 * noise evidence, so it is skipped and counted.
 */
export interface DeliveryNoiseAfterVoiceRow extends DeliveryNoiseRow {
  sequence: string;
  sampleRate: number;
  allClearPhasesSkipped: number;
}

/** Recall of the delivered clear readings of a breathy voice at one clear probability and stride. */
export interface BreathyVoiceRecallRow {
  sampleRate: number;
  clearProbability: number;
  everyNthFrame: number;
  clearFrames: number;
  acceptedClearFrames: number;
  recall: number;
}

/** An accepted limitation: measured and locked by the baseline, but not a gate. */
export interface KnownLimitation<Row> {
  id: string;
  description: string;
  rows: Row[];
}

export interface PitchSequenceKnownLimitations {
  sameClearBurstNoiseAfterVoice: KnownLimitation<DeliveryNoiseAfterVoiceRow>;
  shortMiddleNoteSecondLeap: KnownLimitation<DeliverySweepRow>;
  breathyVoiceRecall: KnownLimitation<BreathyVoiceRecallRow>;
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
  delivery: {
    noise: DeliveryNoiseRow[];
    noiseAfterVoice: DeliveryNoiseAfterVoiceRow[];
    isolatedOctaveAliases: DeliveryAliasRow[];
    burstRecovery: DeliverySweepRow[];
    sweptLeaps: DeliverySweepRow[];
    sweptOnsets: DeliverySweepRow[];
  };
  decision: PitchSequenceDecision;
  knownLimitations: PitchSequenceKnownLimitations;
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
  worstDeliveryNoiseFalseVoicedRate: number;
  isolatedOctaveAliasesAcceptedAtAnyDelivery: number;
  worstDeliveryBurstRecoveryLatencyMs: number;
  sweptLeapLatencyMsAtEveryFrame: number;
  sweptOnsetLatencyMsAtEveryFrame: number;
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
    noiseFalseVoicedRateAtMostOnePercentAtEveryDelivery: boolean;
    isolatedOctaveAliasesRejectedAtEveryDelivery: boolean;
    burstRecoveryWithinFiveHundredMsAtEveryDelivery: boolean;
    sweptLeapsVisibleWithinEightyMs: boolean;
    sweptOnsetsVoicedWithinEightyMs: boolean;
  };
  failedGates: string[];
}

export function runPitchSequenceBenchmark(): PitchSequenceBenchmarkReport {
  const sequences = CAPTURE_CONFIGS.flatMap((config) => createSequences(config));
  const detectors = new Map<number, ReturnType<typeof PitchDetector.forFloat32Array>>();
  const detectorFor = (config: CaptureConfig) => {
    let detector = detectors.get(config.frameSize);
    if (!detector) {
      detector = PitchDetector.forFloat32Array(config.frameSize);
      detectors.set(config.frameSize, detector);
    }
    return detector;
  };
  const candidatesBySequence = new Map(sequences.map((sequence) => [
    sequence,
    detectSequence(sequence, detectorFor(sequence.config))
  ]));
  const evaluated: EvaluatedFrame[] = sequences.flatMap((sequence) =>
    filterDelivered(candidatesBySequence.get(sequence)!, 1, 0).map((output, frameIndex) => ({
      sequence,
      frame: sequence.frames[frameIndex],
      frameIndex,
      output
    }))
  );

  const noiseFrames = evaluated.filter(({ sequence, frame }) =>
    sequence.category === 'stationary-noise'
      || sequence.category === 'changing-noise'
      || frame.noiseAfterVoice === true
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
  const noiseByDelivery = DELIVERY_STRIDES.map((stride) => deliveryNoiseRow(
    sequences.filter(({ category }) =>
      category === 'stationary-noise' || category === 'changing-noise'
    ).map((sequence) => candidatesBySequence.get(sequence)!),
    stride
  ));
  const noiseAfterVoiceByDelivery = sequences
    .filter(({ category }) => category === 'noise-after-voice')
    .flatMap((sequence) => DELIVERY_STRIDES.map((stride) => deliveryNoiseAfterVoiceRow(
      sequence,
      candidatesBySequence.get(sequence)!,
      stride
    )));
  const aliasesByDelivery = DELIVERY_STRIDES.map((stride) => deliveryAliasRow(
    sequences.filter(({ category }) => category === 'octave-alias'),
    candidatesBySequence,
    stride
  ));
  const burstByDelivery = deliverySweepRows(
    sequences
      .filter(({ category }) => category === 'burst-recovery')
      .map((sequence) => ({
        config: sequence.config,
        candidates: candidatesBySequence.get(sequence)!,
        transitionSampleIndex: sequence.acousticTransitionSampleIndex!,
        isVoice: (frameIndex: number) => sequence.frames[frameIndex].burstRecoveryVoice === true
      })),
    (sweptCase, outputs) => firstAcceptedLatencyMs(
      sweptCase,
      outputs,
      (output, frameIndex) => output !== null && sweptCase.isVoice(frameIndex)
    )
  );
  const leapsByDelivery = deliverySweepRows(
    CAPTURE_CONFIGS.flatMap((config) => sweptLeapCases(config, detectorFor(config))),
    (sweptCase, outputs) => firstAcceptedLatencyMs(
      sweptCase,
      outputs,
      (output) => output?.startsNewSegment === true
    )
  );
  const onsetsByDelivery = deliverySweepRows(
    CAPTURE_CONFIGS.flatMap((config) => sweptOnsetCases(config, detectorFor(config))),
    (sweptCase, outputs) => firstAcceptedLatencyMs(
      sweptCase,
      outputs,
      (output) => output !== null
    )
  );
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
    burstRecoveryLatencyMs: Math.max(...burstRecoveryLatencies),
    worstDeliveryNoiseFalseVoicedRate: Math.max(
      ...[...noiseByDelivery, ...noiseAfterVoiceByDelivery].map(({ falseVoicedRate }) => falseVoicedRate)
    ),
    isolatedOctaveAliasesAcceptedAtAnyDelivery: aliasesByDelivery
      .reduce((total, { isolatedAliasesAccepted }) => total + isolatedAliasesAccepted, 0),
    worstDeliveryBurstRecoveryLatencyMs:
      Math.max(...burstByDelivery.map(({ worstLatencyMs }) => worstLatencyMs)),
    sweptLeapLatencyMsAtEveryFrame: worstAtEveryFrame(leapsByDelivery),
    sweptOnsetLatencyMsAtEveryFrame: worstAtEveryFrame(onsetsByDelivery)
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
      burstRecoveryLatencyMs: round(metrics.burstRecoveryLatencyMs),
      worstDeliveryNoiseFalseVoicedRate: round(metrics.worstDeliveryNoiseFalseVoicedRate),
      worstDeliveryBurstRecoveryLatencyMs: round(metrics.worstDeliveryBurstRecoveryLatencyMs),
      sweptLeapLatencyMsAtEveryFrame: round(metrics.sweptLeapLatencyMsAtEveryFrame),
      sweptOnsetLatencyMsAtEveryFrame: round(metrics.sweptOnsetLatencyMsAtEveryFrame)
    },
    delivery: {
      noise: noiseByDelivery.map((row) => ({
        ...row,
        falseVoicedRate: round(row.falseVoicedRate)
      })),
      noiseAfterVoice: noiseAfterVoiceByDelivery.map((row) => ({
        ...row,
        falseVoicedRate: round(row.falseVoicedRate)
      })),
      isolatedOctaveAliases: aliasesByDelivery,
      burstRecovery: burstByDelivery.map(roundSweepRow),
      sweptLeaps: leapsByDelivery.map(roundSweepRow),
      sweptOnsets: onsetsByDelivery.map(roundSweepRow)
    },
    decision,
    knownLimitations: measureKnownLimitations(detectorFor)
  };
}

/** Measures the accepted known limitations apart from the gated sequences and their aggregate metrics. */
function measureKnownLimitations(
  detectorFor: (config: CaptureConfig) => ReturnType<typeof PitchDetector.forFloat32Array>
): PitchSequenceKnownLimitations {
  const noiseAfterVoiceRows = CAPTURE_CONFIGS
    .flatMap((config) => KNOWN_LIMITATION_NOISE_AFTER_VOICE_PATTERNS.map((pattern) => createSequence(
      `voice-then-noise-${pattern.id}`,
      'noise-after-voice',
      voiceThenNoiseFrames(config, pattern),
      config
    )))
    .flatMap((sequence) => {
      const candidates = detectSequence(sequence, detectorFor(sequence.config));
      return DELIVERY_STRIDES.map((stride) => deliveryNoiseAfterVoiceRow(sequence, candidates, stride));
    });
  const secondLeapRows = deliverySweepRows(
    CAPTURE_CONFIGS.flatMap((config) => shortMiddleNoteCases(config, detectorFor(config))),
    (sweptCase, outputs) => firstAcceptedLatencyMs(
      sweptCase,
      outputs,
      (output) => output !== null
        && Math.abs(centsBetween(sweptCase.thirdNoteHz, output.frequencyHz)) < SHORT_MIDDLE_NOTE_MATCH_CENTS
    )
  );
  return {
    sameClearBurstNoiseAfterVoice: {
      id: 'L1',
      description: KNOWN_LIMITATION_DESCRIPTIONS.sameClearBurstNoiseAfterVoice,
      rows: noiseAfterVoiceRows.map((row) => ({ ...row, falseVoicedRate: round(row.falseVoicedRate) }))
    },
    shortMiddleNoteSecondLeap: {
      id: 'L2',
      description: KNOWN_LIMITATION_DESCRIPTIONS.shortMiddleNoteSecondLeap,
      rows: secondLeapRows.map(roundSweepRow)
    },
    breathyVoiceRecall: {
      id: 'L3',
      description: KNOWN_LIMITATION_DESCRIPTIONS.breathyVoiceRecall,
      rows: CAPTURE_CONFIGS.flatMap((config) => BREATHY_CLEAR_PROBABILITIES.flatMap((clearProbability) =>
        DELIVERY_STRIDES.map((stride) => breathyVoiceRecallRow(config, clearProbability, stride))))
    }
  };
}

/** Three notes whose middle one lasts only a few hops; the swept transition is the second leap. */
function shortMiddleNoteCases(
  config: CaptureConfig,
  detector: ReturnType<typeof PitchDetector.forFloat32Array>
): Array<SweptCase & { thirdNoteHz: number }> {
  const subHopOffsets = Array.from(
    { length: SHORT_MIDDLE_NOTE_SUB_HOP_STEPS },
    (_, step) => step * config.hopSize / SHORT_MIDDLE_NOTE_SUB_HOP_STEPS
  );
  return SHORT_MIDDLE_NOTE_TRIPLES_HZ.flatMap(([firstHz, middleHz, thirdHz]) =>
    SHORT_MIDDLE_NOTE_LEVELS.flatMap((level) => SHORT_MIDDLE_NOTE_HOPS.flatMap((middleHops) =>
      subHopOffsets.map((offset) => {
        const firstLeap = SHORT_MIDDLE_NOTE_FIRST_LEAP_FRAME * config.hopSize + offset;
        const secondLeap = firstLeap + middleHops * config.hopSize;
        const signal = toneSignal(
          SHORT_MIDDLE_NOTE_FRAMES,
          (position) => position * config.hopSize < firstLeap
            ? firstHz
            : position * config.hopSize < secondLeap ? middleHz : thirdHz,
          config,
          level
        );
        return {
          ...sweptCase(config, detector, signal, SHORT_MIDDLE_NOTE_FRAMES, secondLeap),
          thirdNoteHz: thirdHz
        };
      }))));
}

function breathyVoiceRecallRow(
  config: CaptureConfig,
  clearProbability: number,
  stride: number
): BreathyVoiceRecallRow {
  let clearFrames = 0;
  let acceptedClearFrames = 0;
  for (let seed = 1; seed <= BREATHY_SEEDS; seed += 1) {
    let state = Math.imul(seed, 2_654_435_761) >>> 0;
    const readsClear = Array.from({ length: BREATHY_FRAMES }, (_, frameIndex) => {
      if (frameIndex < BREATHY_CLEAR_LEAD_FRAMES) {
        return true;
      }
      state = nextNoiseState(state);
      return state / 0x1_0000_0000 < clearProbability;
    });
    const candidates = readsClear.map((clear, frameIndex): RawPitchCandidate => ({
      timestampMs: frameIndex * hopMs(config),
      frequencyHz: 220,
      clarity: clear ? 0.95 : 0.85,
      rms: 0.1
    }));
    for (const phase of deliveryPhases(stride)) {
      const outputs = filterDelivered(candidates, stride, phase);
      readsClear.forEach((clear, frameIndex) => {
        if (!clear || frameIndex < BREATHY_CLEAR_LEAD_FRAMES || frameIndex % stride !== phase) {
          return;
        }
        clearFrames += 1;
        acceptedClearFrames += outputs[frameIndex] === null ? 0 : 1;
      });
    }
  }
  return {
    sampleRate: config.sampleRate,
    clearProbability,
    everyNthFrame: stride,
    clearFrames,
    acceptedClearFrames,
    recall: round(ratio(acceptedClearFrames, clearFrames))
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
    intentionalLeapVisibleWithinEightyMs: metrics.intentionalLeapLatencyMs <= CONFIRMATION_LIMIT_MS,
    burstRecoveryWithinFiveHundredMs: metrics.burstRecoveryLatencyMs <= 500,
    noiseFalseVoicedRateAtMostOnePercentAtEveryDelivery:
      metrics.worstDeliveryNoiseFalseVoicedRate <= 0.01,
    isolatedOctaveAliasesRejectedAtEveryDelivery:
      metrics.isolatedOctaveAliasesAcceptedAtAnyDelivery === 0,
    burstRecoveryWithinFiveHundredMsAtEveryDelivery:
      metrics.worstDeliveryBurstRecoveryLatencyMs <= 500,
    sweptLeapsVisibleWithinEightyMs:
      metrics.sweptLeapLatencyMsAtEveryFrame <= CONFIRMATION_LIMIT_MS,
    sweptOnsetsVoicedWithinEightyMs:
      metrics.sweptOnsetLatencyMsAtEveryFrame <= CONFIRMATION_LIMIT_MS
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
    delivery: report.delivery,
    decision: report.decision
  };
}

/** Feeds a fresh filter only every `stride`-th candidate from `phase`; undelivered frames have no output. */
function filterDelivered(
  candidates: readonly RawPitchCandidate[],
  stride: number,
  phase: number
): Array<FilteredPitchCandidate | null> {
  const filter = new NextPitchSequenceFilter();
  return candidates.map((candidate, frameIndex) =>
    frameIndex % stride === phase ? filter.accept(candidate) : null
  );
}

function deliveryPhases(stride: number): number[] {
  return Array.from({ length: stride }, (_, phase) => phase);
}

function deliveryNoiseRow(
  noiseSequences: ReadonlyArray<readonly RawPitchCandidate[]>,
  stride: number
): DeliveryNoiseRow {
  let frames = 0;
  let falseVoiced = 0;
  for (const candidates of noiseSequences) {
    for (const phase of deliveryPhases(stride)) {
      const outputs = filterDelivered(candidates, stride, phase);
      frames += outputs.filter((_, frameIndex) => frameIndex % stride === phase).length;
      falseVoiced += outputs.filter((output) => output !== null).length;
    }
  }
  return { everyNthFrame: stride, frames, falseVoiced, falseVoicedRate: ratio(falseVoiced, frames) };
}

function deliveryNoiseAfterVoiceRow(
  sequence: PitchSequence,
  candidates: readonly RawPitchCandidate[],
  stride: number
): DeliveryNoiseAfterVoiceRow {
  let frames = 0;
  let falseVoiced = 0;
  let allClearPhasesSkipped = 0;
  for (const phase of deliveryPhases(stride)) {
    const counted = sequence.frames
      .map((_, frameIndex) => frameIndex)
      .filter((frameIndex) =>
        sequence.frames[frameIndex].noiseAfterVoice && frameIndex % stride === phase
      );
    if (counted.every((frameIndex) => candidates[frameIndex].clarity >= NEXT_PITCH_MIN_CLARITY)) {
      allClearPhasesSkipped += 1;
      continue;
    }
    const outputs = filterDelivered(candidates, stride, phase);
    frames += counted.length;
    falseVoiced += counted.filter((frameIndex) => outputs[frameIndex] !== null).length;
  }
  return {
    sequence: sequence.id,
    sampleRate: sequence.config.sampleRate,
    everyNthFrame: stride,
    frames,
    falseVoiced,
    falseVoicedRate: ratio(falseVoiced, frames),
    allClearPhasesSkipped
  };
}

function deliveryAliasRow(
  aliasSequences: readonly PitchSequence[],
  candidatesBySequence: ReadonlyMap<PitchSequence, readonly RawPitchCandidate[]>,
  stride: number
): DeliveryAliasRow {
  let isolatedAliasesDelivered = 0;
  let isolatedAliasesAccepted = 0;
  for (const sequence of aliasSequences) {
    for (const phase of deliveryPhases(stride)) {
      const outputs = filterDelivered(candidatesBySequence.get(sequence)!, stride, phase);
      sequence.frames.forEach((frame, frameIndex) => {
        if (frame.aliasKind !== 'isolated' || frameIndex % stride !== phase) {
          return;
        }
        isolatedAliasesDelivered += 1;
        isolatedAliasesAccepted += outputs[frameIndex] === null ? 0 : 1;
      });
    }
  }
  return { everyNthFrame: stride, isolatedAliasesDelivered, isolatedAliasesAccepted };
}

/** Replays every case at every delivery stride and phase, keeping the worst latency per sample rate and stride. */
function deliverySweepRows<Case extends SweptCase>(
  cases: readonly Case[],
  latencyOf: (sweptCase: Case, outputs: ReadonlyArray<FilteredPitchCandidate | null>) => number
): DeliverySweepRow[] {
  return CAPTURE_CONFIGS.flatMap(({ sampleRate }) => DELIVERY_STRIDES.map((stride) => {
    const latencies = cases
      .filter(({ config }) => config.sampleRate === sampleRate)
      .flatMap((sweptCase) => deliveryPhases(stride).map((phase) =>
        latencyOf(sweptCase, filterDelivered(sweptCase.candidates, stride, phase))
      ));
    return {
      sampleRate,
      everyNthFrame: stride,
      cases: latencies.length,
      worstLatencyMs: Math.max(...latencies),
      casesOverEightyMs: latencies.filter((latency) => latency > CONFIRMATION_LIMIT_MS).length
    };
  }));
}

function worstAtEveryFrame(rows: readonly DeliverySweepRow[]): number {
  return Math.max(...rows
    .filter(({ everyNthFrame }) => everyNthFrame === 1)
    .map(({ worstLatencyMs }) => worstLatencyMs));
}

function roundSweepRow(row: DeliverySweepRow): DeliverySweepRow {
  return { ...row, worstLatencyMs: round(row.worstLatencyMs) };
}

/** Causal latency from the transition sample to the first fully available frame that `accepted` matches. */
function firstAcceptedLatencyMs(
  sweptCase: SweptCase,
  outputs: ReadonlyArray<FilteredPitchCandidate | null>,
  accepted: (output: FilteredPitchCandidate | null, frameIndex: number) => boolean
): number {
  const frameIndex = outputs.findIndex((output, index) =>
    frameAvailabilitySampleIndex(index, sweptCase.config) >= sweptCase.transitionSampleIndex
      && accepted(output, index)
  );
  return frameIndex < 0
    ? Number.POSITIVE_INFINITY
    : calculateCausalLeapLatencyMs(sweptCase.transitionSampleIndex, frameIndex, sweptCase.config);
}

/** Intentional leaps between the swept note pairs and levels, switching at each swept hop. */
function sweptLeapCases(
  config: CaptureConfig,
  detector: ReturnType<typeof PitchDetector.forFloat32Array>
): SweptCase[] {
  return SWEPT_LEAP_PAIRS_HZ.flatMap(([fromHz, toHz]) => SWEPT_LEAP_LEVELS.flatMap((level) =>
    SWEPT_LEAP_TRANSITION_FRAMES.map((transitionFrame) => sweptCase(
      config,
      detector,
      toneSignal(
        SWEPT_LEAP_FRAMES,
        (position) => position < transitionFrame ? fromHz : toHz,
        config,
        level
      ),
      SWEPT_LEAP_FRAMES,
      transitionFrame * config.hopSize
    ))
  ));
}

/** Silence followed by a steady voice at the swept notes and levels, starting at each swept hop. */
function sweptOnsetCases(
  config: CaptureConfig,
  detector: ReturnType<typeof PitchDetector.forFloat32Array>
): SweptCase[] {
  return SWEPT_ONSET_NOTES_HZ.flatMap((noteHz) => SWEPT_ONSET_LEVELS.flatMap((level) =>
    SWEPT_ONSET_FRAMES_BEFORE_VOICE.map((voiceFrame) => sweptCase(
      config,
      detector,
      toneSignal(
        SWEPT_ONSET_FRAMES,
        (position) => position < voiceFrame ? null : noteHz,
        config,
        level
      ),
      SWEPT_ONSET_FRAMES,
      voiceFrame * config.hopSize
    ))
  ));
}

function sweptCase(
  config: CaptureConfig,
  detector: ReturnType<typeof PitchDetector.forFloat32Array>,
  signal: Float32Array,
  count: number,
  transitionSampleIndex: number
): SweptCase {
  return {
    config,
    transitionSampleIndex,
    candidates: Array.from({ length: count }, (_, frameIndex) => ({
      timestampMs: frameIndex * hopMs(config),
      ...detectPitch(
        detector,
        signal.subarray(
          frameIndex * config.hopSize,
          frameIndex * config.hopSize + config.frameSize
        ),
        config.sampleRate
      )
    }))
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
      'stationary-noise-clear-readings',
      'stationary-noise',
      clearReadingNoiseFrames(config),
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
    ...NOISE_AFTER_VOICE_PATTERNS.map((pattern) => createSequence(
      `voice-then-noise-${pattern.id}`,
      'noise-after-voice',
      voiceThenNoiseFrames(config, pattern),
      config
    )),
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
  const continuous = toneSignal(count, frequencyAt, config, 1);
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

/** A continuous harmonic tone covering `count` overlapping frames; a null frequency is silence. */
function toneSignal(
  count: number,
  frequencyAt: (position: number) => number | null,
  config: CaptureConfig,
  level: number
): Float32Array {
  const sampleCount = config.frameSize + Math.max(0, count - 1) * config.hopSize;
  let phase = 0;
  return Float32Array.from({ length: sampleCount }, (_, sampleIndex) => {
    const position = Math.min(count - 1, sampleIndex / config.hopSize);
    const frequencyHz = frequencyAt(position);
    if (frequencyHz === null) {
      return 0;
    }
    phase += (2 * Math.PI * frequencyHz) / config.sampleRate;
    return level * (
      0.62 * Math.sin(phase)
        + 0.18 * Math.sin(phase * 2)
        + 0.08 * Math.sin(phase * 3)
    );
  });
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

/**
 * Stationary 0.05 RMS white noise whose detector readings are clear (220 Hz, clarity 0.95) on five
 * frames in every twelve, at the noise's own level, so dropped frames must not let it through.
 */
function clearReadingNoiseFrames(config: CaptureConfig): SequenceFrame[] {
  return noiseFrames(420, config.sampleRate ^ 0x2c_e9, () => 0.05 * Math.sqrt(3), config)
    .map((frame, frameIndex) => ({
      ...frame,
      forcedDetection: {
        frequencyHz: 220,
        clarity: frameIndex % 12 >= 7 ? 0.95 : 0.3,
        rms: calculateRms(frame.samples)
      }
    }));
}

/**
 * A sustained 0.14 RMS A3 voice that stops into 0.05 RMS white noise without a pause. The frames
 * whose window still holds voice are detected; the all-noise frames read as the pattern says.
 */
function voiceThenNoiseFrames(
  config: CaptureConfig,
  pattern: NoiseAfterVoicePattern
): SequenceFrame[] {
  const count = NOISE_AFTER_VOICE_HOPS + NOISE_AFTER_VOICE_NOISE_FRAMES;
  const voiceSamples = NOISE_AFTER_VOICE_HOPS * config.hopSize;
  const voice = toneSignal(count, () => 220, config, 0.3);
  let state = (config.sampleRate ^ 0x4f_b3) >>> 0;
  const continuous = voice.map((sample, sampleIndex) => {
    if (sampleIndex < voiceSamples) {
      return sample;
    }
    state = nextNoiseState(state);
    return noiseSample(state, 0.05 * Math.sqrt(3));
  });
  const centerOffsetFrames = config.frameSize / (2 * config.hopSize);
  return sliceContinuousFrames(continuous, count, config, (frameIndex) => ({
    expectedFrequencyHz: frameIndex + centerOffsetFrames < NOISE_AFTER_VOICE_HOPS ? 220 : null
  })).map((frame, frameIndex) => {
    const noiseFrame = frameIndex - NOISE_AFTER_VOICE_HOPS;
    return noiseFrame < 0 ? frame : {
      ...frame,
      noiseAfterVoice: true,
      forcedDetection: {
        frequencyHz: pattern.noiseHz,
        clarity: pattern.readsClear(noiseFrame) ? 0.95 : 0.3,
        rms: calculateRms(frame.samples)
      }
    };
  });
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

/** Detects every frame of a sequence, or takes its forced reading, at the frame's hop timestamp. */
function detectSequence(
  sequence: PitchSequence,
  detector: ReturnType<typeof PitchDetector.forFloat32Array>
): RawPitchCandidate[] {
  return sequence.frames.map((frame, frameIndex) => ({
    timestampMs: frameIndex * hopMs(sequence.config),
    ...(frame.forcedDetection ?? detectPitch(detector, frame.samples, sequence.config.sampleRate))
  }));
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
