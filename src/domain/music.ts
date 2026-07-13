export type WarmupKind = 'lip-trill' | 'major-scale';

export interface WarmupOptions {
  kind: WarmupKind;
  root: string;
  bpm: number;
  passes: number;
}

export interface WarmupNote {
  label: string;
  midi: number;
}

export interface Warmup {
  notes: WarmupNote[];
  referenceVoice: { kind: 'piano' | 'triangle' };
  noteDurationSec: number;
  fadeMs: number;
  passes: number;
}

const SHARP_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];

function midiToLabel(midi: number): string {
  const octave = Math.floor(midi / 12) - 1;
  return `${SHARP_NAMES[midi % 12]}${octave}`;
}

function labelToMidi(label: string): number {
  const match = /^([A-G])([♯#]?)(-?\d+)$/.exec(label);
  if (!match) {
    throw new Error('지원하지 않는 기준음입니다.');
  }

  const [, letter, accidental, octaveText] = match;
  const noteName = `${letter}${accidental === '#' ? '♯' : accidental}`;
  const noteIndex = SHARP_NAMES.indexOf(noteName);
  if (noteIndex < 0) {
    throw new Error('지원하지 않는 기준음입니다.');
  }

  return (Number(octaveText) + 1) * 12 + noteIndex;
}

export function validateWarmupRoot(root: string): number {
  const midi = labelToMidi(root);
  if (midi < 48 || midi > 72) {
    throw new Error('워밍업 기준음은 C3에서 C5 사이여야 합니다.');
  }
  return midi;
}

export function frequencyToPitch(frequencyHz: number): { note: string; cents: number } {
  const midi = 69 + 12 * Math.log2(frequencyHz / 440);
  const nearestMidi = Math.round(midi);
  return {
    note: midiToLabel(nearestMidi),
    cents: Math.round((midi - nearestMidi) * 100)
  };
}

export function buildWarmup(options: WarmupOptions): Warmup {
  if (options.bpm < 60 || options.bpm > 120 || options.bpm % 5 !== 0) {
    throw new Error('워밍업 BPM은 60에서 120 사이의 5 BPM 단위여야 합니다.');
  }
  if (!Number.isInteger(options.passes) || options.passes < 1 || options.passes > 10) {
    throw new Error('워밍업 횟수는 1회에서 10회 사이여야 합니다.');
  }

  const rootMidi = validateWarmupRoot(options.root);
  const intervals = [0, 2, 4, 5, 7, 9, 11, 12, 11, 9, 7, 5, 4, 2, 0];
  return {
    notes: intervals.map((interval) => {
      const midi = rootMidi + interval;
      return { midi, label: midiToLabel(midi) };
    }),
    referenceVoice: { kind: options.kind === 'lip-trill' ? 'piano' : 'triangle' },
    noteDurationSec: 60 / options.bpm,
    fadeMs: 80,
    passes: options.passes
  };
}
