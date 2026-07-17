export type PitchFixtureCategory =
  | 'pure-tone'
  | 'harmonic-rich'
  | 'missing-fundamental'
  | 'harmonic-noise'
  | 'seeded-noise'
  | 'clipping'
  | 'dc-offset'
  | 'agc-envelope';

export interface PitchFixture {
  id: string;
  category: PitchFixtureCategory;
  sampleRate: number;
  expectedNote?: string;
  expectedFrequencyHz: number | null;
  samples: Float32Array;
}

const SAMPLE_RATES = [44_100, 48_000, 96_000] as const;
const PURE_TONES = [
  { note: 'C2', midi: 36 },
  { note: 'C3', midi: 48 },
  { note: 'C4', midi: 60 },
  { note: 'C5', midi: 72 },
  { note: 'C6', midi: 84 }
] as const;
const SINGING_REFERENCE_HZ = 110;
const NOISE_AMPLITUDES = [0.03, 0.15, 0.42] as const;
const NOISE_COLORS = ['white', 'lowpass', 'highpass'] as const;
const AGC_PROFILES = [
  { id: 'low', startGain: 0.08, endGain: 0.08 },
  { id: 'ramp-up', startGain: 0.08, endGain: 0.80 },
  { id: 'high', startGain: 0.80, endGain: 0.80 },
  { id: 'ramp-down', startGain: 0.80, endGain: 0.08 }
] as const;

export function createPitchFixtures(): PitchFixture[] {
  const fixtures: PitchFixture[] = [];
  for (const sampleRate of SAMPLE_RATES) {
    const frameSize = benchmarkFrameSize(sampleRate);
    for (const { note, midi } of PURE_TONES) {
      const frequencyHz = midiToFrequency(midi);
      fixtures.push(createFixture(
        `pure-${note}-${sampleRate}`,
        'pure-tone',
        sampleRate,
        frequencyHz,
        harmonicSignal(sampleRate, frameSize, frequencyHz, [[1, 0.72]]),
        note
      ));
    }

    fixtures.push(
      createFixture(
        `harmonic-rich-A2-${sampleRate}`,
        'harmonic-rich',
        sampleRate,
        SINGING_REFERENCE_HZ,
        harmonicSignal(sampleRate, frameSize, SINGING_REFERENCE_HZ, [[1, 0.52], [2, 0.28], [3, 0.14], [4, 0.06]])
      ),
      createFixture(
        `missing-fundamental-A2-${sampleRate}`,
        'missing-fundamental',
        sampleRate,
        SINGING_REFERENCE_HZ,
        harmonicSignal(sampleRate, frameSize, SINGING_REFERENCE_HZ, [[2, 0.55], [3, 0.30], [4, 0.15]])
      ),
      createFixture(
        `harmonic-noise-A2-${sampleRate}`,
        'harmonic-noise',
        sampleRate,
        SINGING_REFERENCE_HZ,
        addSignals(
          harmonicSignal(sampleRate, frameSize, SINGING_REFERENCE_HZ, [[1, 0.55], [2, 0.20], [3, 0.10]]),
          seededNoise(sampleRate ^ 0x51_7a, 0.22, frameSize)
        )
      ),
      createFixture(
        `clipping-A2-${sampleRate}`,
        'clipping',
        sampleRate,
        SINGING_REFERENCE_HZ,
        transformSignal(
          harmonicSignal(sampleRate, frameSize, SINGING_REFERENCE_HZ, [[1, 1.8]]),
          (sample) => clamp(sample, -0.62, 0.62)
        )
      ),
      createFixture(
        `dc-offset-A2-${sampleRate}`,
        'dc-offset',
        sampleRate,
        SINGING_REFERENCE_HZ,
        transformSignal(
          harmonicSignal(sampleRate, frameSize, SINGING_REFERENCE_HZ, [[1, 0.48], [2, 0.12]]),
          (sample) => sample + 0.28
        )
      )
    );
    for (const profile of AGC_PROFILES) {
      fixtures.push(createFixture(
        `agc-${profile.id}-A2-${sampleRate}`,
        'agc-envelope',
        sampleRate,
        SINGING_REFERENCE_HZ,
        agcEnvelopeSignal(sampleRate, frameSize, profile.startGain, profile.endGain)
      ));
    }
    for (let seedIndex = 0; seedIndex < 12; seedIndex += 1) {
      const amplitude = NOISE_AMPLITUDES[seedIndex % NOISE_AMPLITUDES.length];
      for (const color of NOISE_COLORS) {
        const seed = sampleRate ^ Math.imul(seedIndex + 1, 0x9e_37) ^ color.length;
        fixtures.push(createFixture(
          `seeded-noise-${color}-${amplitude}-${seedIndex}-${sampleRate}`,
          'seeded-noise',
          sampleRate,
          null,
          coloredNoise(seed, amplitude, frameSize, color)
        ));
      }
    }
  }
  return fixtures;
}

function createFixture(
  id: string,
  category: PitchFixtureCategory,
  sampleRate: number,
  expectedFrequencyHz: number | null,
  samples: Float32Array,
  expectedNote?: string
): PitchFixture {
  return { id, category, sampleRate, expectedNote, expectedFrequencyHz, samples };
}

function harmonicSignal(
  sampleRate: number,
  frameSize: number,
  fundamentalHz: number,
  components: readonly (readonly [number, number])[]
): Float32Array {
  return Float32Array.from({ length: frameSize }, (_, index) => {
    const phase = (2 * Math.PI * fundamentalHz * index) / sampleRate;
    return components.reduce(
      (sample, [harmonic, amplitude]) => sample + amplitude * Math.sin(phase * harmonic),
      0
    );
  });
}

function seededNoise(seed: number, amplitude: number, frameSize: number): Float32Array {
  let state = seed >>> 0;
  return Float32Array.from({ length: frameSize }, () => {
    state = (Math.imul(1_664_525, state) + 1_013_904_223) >>> 0;
    return ((state / 0x1_0000_0000) * 2 - 1) * amplitude;
  });
}

function addSignals(left: Float32Array, right: Float32Array): Float32Array {
  return Float32Array.from(left, (sample, index) => sample + right[index]);
}

function transformSignal(samples: Float32Array, transform: (sample: number) => number): Float32Array {
  return Float32Array.from(samples, transform);
}

function coloredNoise(
  seed: number,
  amplitude: number,
  frameSize: number,
  color: typeof NOISE_COLORS[number]
): Float32Array {
  const white = seededNoise(seed, amplitude, frameSize);
  if (color === 'white') {
    return white;
  }
  let previous = 0;
  return Float32Array.from(white, (sample) => {
    if (color === 'lowpass') {
      previous = 0.82 * previous + 0.18 * sample;
      return previous;
    }
    const filtered = sample - 0.82 * previous;
    previous = sample;
    return filtered;
  });
}

function agcEnvelopeSignal(
  sampleRate: number,
  frameSize: number,
  startGain: number,
  endGain: number
): Float32Array {
  return Float32Array.from({ length: frameSize }, (_, index) => {
    const phase = (2 * Math.PI * SINGING_REFERENCE_HZ * index) / sampleRate;
    const progress = index / Math.max(1, frameSize - 1);
    const gain = startGain + (endGain - startGain) * progress;
    return gain * Math.sin(phase);
  });
}

function midiToFrequency(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}

export function benchmarkFrameSize(sampleRate: number): number {
  void sampleRate;
  return 2_048;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
