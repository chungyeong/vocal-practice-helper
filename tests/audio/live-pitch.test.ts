import { estimatePitchYin } from '../../src/audio/pitch';

function sineWave(frequencyHz: number, sampleRate: number, sampleCount: number): Float32Array {
  return Float32Array.from({ length: sampleCount }, (_, index) => Math.sin((2 * Math.PI * frequencyHz * index) / sampleRate));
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
});
