export type WarmupKind = 'scale' | 'lip-trill' | 'major-scale';
export type WarmupDirection = 'up' | 'down' | 'up-down';

export interface WarmupOptions {
  kind: WarmupKind;
  root?: string;
  startNote?: string;
  highestNote?: string;
  stepDegrees?: number;
  direction?: WarmupDirection;
  bpm: number;
  passes: number;
}

export interface WarmupNote {
  label: string;
  midi: number;
}

export interface Warmup {
  notes: WarmupNote[];
  referenceVoice: { kind: 'piano' };
  noteDurationSec: number;
  fadeMs: number;
  passes: number;
  startNote: string;
  highestNote: string;
  stepDegrees: number;
  direction: WarmupDirection;
}

const SHARP_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const MAJOR_SCALE_INTERVALS = [0, 2, 4, 5, 7, 9, 11] as const;
const ALLOWED_STEP_DEGREES = [2, 3, 4, 5, 8] as const;
const MIN_WARMUP_MIDI = 36; // C2
const MAX_WARMUP_MIDI = 84; // C6
// The same repeat range Practice offers for every template; passes only repeats the scale.
export const MAX_WARMUP_PASSES = 20;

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
  if (midi < MIN_WARMUP_MIDI || midi > MAX_WARMUP_MIDI) {
    throw new Error('워밍업 음역은 C2에서 C6 사이여야 합니다.');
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
  if (!Number.isInteger(options.passes) || options.passes < 1 || options.passes > MAX_WARMUP_PASSES) {
    throw new Error('워밍업 횟수는 1회에서 20회 사이여야 합니다.');
  }

  const scale = resolveScaleOptions(options);
  const ascending = buildAscendingScale(scale.startMidi, scale.highestMidi, scale.stepDegrees);
  const notes = scale.direction === 'up'
    ? ascending
    : scale.direction === 'down'
      ? [...ascending].reverse()
      : [...ascending, ...ascending.slice(0, -1).reverse()];

  return {
    notes: notes.map((midi) => ({ midi, label: midiToLabel(midi) })),
    referenceVoice: { kind: 'piano' },
    noteDurationSec: 60 / options.bpm,
    fadeMs: 80,
    passes: options.passes,
    startNote: midiToLabel(scale.startMidi),
    highestNote: midiToLabel(scale.highestMidi),
    stepDegrees: scale.stepDegrees,
    direction: scale.direction
  };
}

function resolveScaleOptions(options: WarmupOptions): {
  startMidi: number;
  highestMidi: number;
  stepDegrees: number;
  direction: WarmupDirection;
} {
  const legacy = options.kind === 'lip-trill' || options.kind === 'major-scale';
  const startNote = options.startNote ?? options.root;
  if (!startNote) {
    throw new Error('시작음을 선택하세요.');
  }
  const startMidi = validateWarmupRoot(startNote);
  const highestMidi = options.highestNote
    ? validateWarmupRoot(options.highestNote)
    : startMidi + 12;
  if (highestMidi > MAX_WARMUP_MIDI) {
    throw new Error('워밍업 음역은 C2에서 C6 사이여야 합니다.');
  }
  if (highestMidi <= startMidi) {
    throw new Error('최고음은 시작음보다 높아야 합니다.');
  }
  const stepDegrees = options.stepDegrees ?? 2;
  if (!ALLOWED_STEP_DEGREES.includes(stepDegrees as (typeof ALLOWED_STEP_DEGREES)[number])) {
    throw new Error('진행 간격은 2도, 3도, 4도, 5도, 8도 중에서 선택하세요.');
  }
  const direction = options.direction ?? (legacy ? 'up-down' : undefined);
  if (direction !== 'up' && direction !== 'down' && direction !== 'up-down') {
    throw new Error('진행 방향을 선택하세요.');
  }
  return { startMidi, highestMidi, stepDegrees, direction };
}

function buildAscendingScale(startMidi: number, highestMidi: number, stepDegrees: number): number[] {
  const scale: number[] = [];
  for (let octave = 0; startMidi + octave * 12 <= highestMidi; octave += 1) {
    for (const interval of MAJOR_SCALE_INTERVALS) {
      const midi = startMidi + octave * 12 + interval;
      if (midi <= highestMidi) {
        scale.push(midi);
      }
    }
  }
  const terminal = scale.at(-1);
  if (terminal === undefined) {
    throw new Error('선택한 음역에서 만들 수 있는 스케일이 없습니다.');
  }
  const step = stepDegrees - 1;
  const stepped = scale.filter((_, index) => index % step === 0);
  return stepped.at(-1) === terminal ? stepped : [...stepped, terminal];
}
