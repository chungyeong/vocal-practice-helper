import { estimatePitchYin } from '../../src/audio/pitch';

function sineWave(frequencyHz: number, sampleRate: number, sampleCount: number): Float32Array {
  return Float32Array.from({ length: sampleCount }, (_, index) => Math.sin((2 * Math.PI * frequencyHz * index) / sampleRate));
}

function deterministicNoise(sampleCount: number, amplitude: number): Float32Array {
  let seed = 123_456_789;
  return Float32Array.from({ length: sampleCount }, () => {
    seed = (1_664_525 * seed + 1_013_904_223) >>> 0;
    return ((seed / 0x1_0000_0000) * 2 - 1) * amplitude;
  });
}

function noisyHarmonicWave(
  frequencyHz: number,
  sampleRate: number,
  sampleCount: number,
  noiseAmplitude: number
): Float32Array {
  const noise = deterministicNoise(sampleCount, noiseAmplitude);
  return Float32Array.from({ length: sampleCount }, (_, index) => {
    const phase = (2 * Math.PI * frequencyHz * index) / sampleRate;
    return 0.65 * Math.sin(phase)
      + 0.22 * Math.sin(phase * 2)
      + 0.12 * Math.sin(phase * 3)
      + noise[index];
  });
}

describe('YIN-style local pitch estimation', () => {
  it('estimates a 440 Hz local microphone tone within one hertz', () => {
    const estimated = estimatePitchYin(sineWave(440, 48_000, 2_048), 48_000);

    expect(estimated?.frequencyHz).toBeCloseTo(440, 0);
    expect(estimated?.confidence).toBeGreaterThanOrEqual(0.8);
  });

  it('returns null for an effectively silent frame', () => {
    expect(estimatePitchYin(new Float32Array(2_048), 48_000)).toBeNull();
  });

  it('accepts a moderately noisy periodic vocal frame at the voiced confidence contract', () => {
    const estimated = estimatePitchYin(noisyHarmonicWave(220, 48_000, 2_048, 0.3), 48_000);

    expect(estimated).not.toBeNull();
    expect(estimated?.frequencyHz).toBeGreaterThan(210);
    expect(estimated?.frequencyHz).toBeLessThan(235);
    expect(estimated?.confidence).toBeGreaterThanOrEqual(0.8);
  });

  it('does not fabricate pitch from deterministic non-periodic noise', () => {
    expect(estimatePitchYin(deterministicNoise(2_048, 0.5), 48_000)).toBeNull();
  });
});
