import type { DetectedPitch } from '../../../src/audio/pitch';
import type { ReferencePitchEvent } from '../../../src/practice/reference-pitch';
import { midiToNote } from '../../../src/ui/pitch-chart';
import type { ReviewTake } from '../../../src/practice/take-review';

export interface RigOptions {
  /** Section start and end in the song source, in seconds. */
  startSec?: number;
  endSec?: number;
  rate?: number;
  semitones?: number;
  reference?: ReferencePitchEvent[];
  id?: string;
  createdAt?: number;
  templateId?: string | null;
  passStartAudioMs?: number | null;
}

/**
 * Builds a section take sample by sample. Source times are what is sung; the recording time of a sample is the
 * source time since the section start divided by the tempo, so the same sung source is the same take at any tempo
 * except for the gaps between frames in recording time.
 */
export class TakeRig {
  readonly samples: DetectedPitch[] = [];
  readonly options: Required<RigOptions>;

  constructor(options: RigOptions = {}) {
    const startSec = options.startSec ?? 10;
    this.options = {
      startSec,
      endSec: options.endSec ?? 20,
      rate: options.rate ?? 1,
      semitones: options.semitones ?? 0,
      reference: options.reference ?? [{ timeSec: startSec, midi: 60 }],
      id: options.id ?? 'take-1',
      createdAt: options.createdAt ?? 1_000,
      templateId: options.templateId === undefined ? 'song-1' : options.templateId,
      passStartAudioMs: options.passStartAudioMs === undefined ? 250 : options.passStartAudioMs
    };
  }

  /** Recording time of a source time, in ms. */
  ts(sourceSec: number): number {
    return 1_000 + ((sourceSec - this.options.startSec) / this.options.rate) * 1_000;
  }

  /** One voiced frame whose pitch is `deviation` cents from `targetMidi` (before the key). */
  frame(sourceSec: number, targetMidi: number, deviation: number, extra: Partial<DetectedPitch> = {}): this {
    return this.frameAt(sourceSec, this.ts(sourceSec), targetMidi + this.options.semitones, deviation, extra);
  }

  /** A voiced frame at an explicit recording time. */
  frameAt(sourceSec: number, timestampMs: number, sungBaseMidi: number, deviation: number, extra: Partial<DetectedPitch> = {}): this {
    const whole = Math.round(deviation / 100);
    const note = midiToNote(sungBaseMidi + whole);
    this.samples.push({
      timestampMs,
      frequencyHz: 440,
      note,
      cents: deviation - whole * 100,
      confidence: 0.9,
      voiced: true,
      sourceTimeSec: sourceSec,
      ...extra
    });
    return this;
  }

  /** Voiced frames from `fromSec` while below `toSec`, one every `stepSec`. */
  sing(fromSec: number, toSec: number, targetMidi: number, deviation: number, stepSec = 0.1): this {
    const count = Math.round((toSec - fromSec) / stepSec);
    for (let index = 0; index < count; index += 1) {
      this.frame(fromSec + index * stepSec, targetMidi, deviation);
    }
    return this;
  }

  /** One unvoiced frame at the source time. */
  mark(sourceSec: number): this {
    this.samples.push({
      timestampMs: this.ts(sourceSec),
      frequencyHz: 0,
      note: 'C4',
      cents: 0,
      confidence: 0,
      voiced: false,
      sourceTimeSec: sourceSec
    });
    return this;
  }

  take(): ReviewTake {
    const { startSec, endSec, rate, semitones, reference, id, createdAt, templateId, passStartAudioMs } = this.options;
    return {
      id,
      createdAt,
      templateId,
      take: {
        mode: 'section',
        section: { startSec, endSec },
        semitones,
        tempoRate: rate,
        source: 'file',
        reference,
        passStartAudioMs
      },
      pitchSamples: this.samples
    };
  }
}

/** The stored recording of a review take, as the store reads it. */
export function recordingFor(take: ReviewTake, hasVideo = false): import('../../../src/storage/local-store').LocalRecording {
  return {
    id: take.id,
    templateId: take.templateId,
    mimeType: hasVideo ? 'video/webm' : 'audio/webm',
    hasVideo,
    width: null,
    height: null,
    frameRate: null,
    audioBitrate: 128_000,
    durationMs: 12_000,
    createdAt: take.createdAt,
    blob: new Blob(['take-audio'], { type: hasVideo ? 'video/webm' : 'audio/webm' }),
    isFinal: true,
    pitchSamples: [...take.pitchSamples],
    take: take.take
  };
}
