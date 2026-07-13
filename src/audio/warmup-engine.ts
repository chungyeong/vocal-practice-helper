import { buildWarmup, type WarmupOptions } from '../domain/music';

export interface WarmupScheduleNote {
  targetNote: string;
  frequencyHz: number;
  startSec: number;
  durationSec: number;
  partials: WarmupPartial[];
  envelope: WarmupEnvelope;
}

export interface WarmupPartial {
  ratio: number;
  gain: number;
  detuneCents: number;
  waveform: OscillatorType;
}

export interface WarmupEnvelope {
  attackSec: number;
  decayTo: number;
}

const PIANO_PARTIALS: WarmupPartial[] = [
  { ratio: 1, gain: 0.18, detuneCents: 0, waveform: 'sine' },
  { ratio: 2, gain: 0.09, detuneCents: -2, waveform: 'sine' },
  { ratio: 3, gain: 0.045, detuneCents: 3, waveform: 'sine' }
];
const TRIANGLE_PARTIALS: WarmupPartial[] = [{ ratio: 1, gain: 0.18, detuneCents: 0, waveform: 'triangle' }];
const PIANO_ENVELOPE: WarmupEnvelope = { attackSec: 0.01, decayTo: 0.0001 };

export function createWarmupSchedule(options: WarmupOptions & { restSeconds: number }): WarmupScheduleNote[] {
  const warmup = buildWarmup(options);
  const notes: WarmupScheduleNote[] = [];
  let startSec = 0;
  for (let pass = 0; pass < options.passes; pass += 1) {
    for (const note of warmup.notes) {
      notes.push({
        targetNote: note.label,
        frequencyHz: 440 * 2 ** ((note.midi - 69) / 12),
        startSec,
        durationSec: warmup.noteDurationSec,
        partials: warmup.referenceVoice.kind === 'piano' ? PIANO_PARTIALS : TRIANGLE_PARTIALS,
        envelope: warmup.referenceVoice.kind === 'piano'
          ? PIANO_ENVELOPE
          : { attackSec: warmup.fadeMs / 1_000, decayTo: 0.0001 }
      });
      startSec += warmup.noteDurationSec;
    }
    if (pass < options.passes - 1) {
      startSec += options.restSeconds;
    }
  }
  return notes;
}

export class WarmupAudioEngine {
  private context: AudioContext | null = null;
  private activeOscillators: OscillatorNode[] = [];
  private targetTimers: number[] = [];

  async play(options: WarmupOptions & { restSeconds: number }, onTargetNote?: (note: string) => void): Promise<void> {
    this.stop();
    const context = this.getContext();
    const schedule = createWarmupSchedule(options);
    this.targetTimers = schedule.map((item) => window.setTimeout(() => onTargetNote?.(item.targetNote), item.startSec * 1_000));
    await context.resume();
    const now = context.currentTime + 0.05;
    this.activeOscillators = schedule.flatMap((item) => item.partials.map((partial) => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const startsAt = now + item.startSec;
      const endsAt = startsAt + item.durationSec;
      oscillator.type = partial.waveform;
      oscillator.frequency.setValueAtTime(item.frequencyHz * partial.ratio, startsAt);
      oscillator.detune.setValueAtTime(partial.detuneCents, startsAt);
      gain.gain.setValueAtTime(0.0001, startsAt);
      gain.gain.linearRampToValueAtTime(partial.gain, startsAt + item.envelope.attackSec);
      gain.gain.exponentialRampToValueAtTime(item.envelope.decayTo, endsAt);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.addEventListener(
        'ended',
        () => {
          oscillator.disconnect();
          gain.disconnect();
          this.activeOscillators = this.activeOscillators.filter((active) => active !== oscillator);
        },
        { once: true }
      );
      oscillator.start(startsAt);
      oscillator.stop(endsAt);
      return oscillator;
    }));
  }

  stop(): void {
    for (const timer of this.targetTimers) {
      window.clearTimeout(timer);
    }
    this.targetTimers = [];
    for (const oscillator of this.activeOscillators) {
      oscillator.stop();
      oscillator.disconnect();
    }
    this.activeOscillators = [];
  }

  private getContext(): AudioContext {
    if (!this.context) {
      this.context = new AudioContext();
    }
    return this.context;
  }
}
