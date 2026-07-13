import { decimatePitchSamples, frequencyToDetectedPitch } from '../../src/audio/pitch';

describe('local pitch analysis', () => {
  it('maps 440 Hz to A4 with zero cents', () => {
    expect(frequencyToDetectedPitch(440, 0, 0.95)).toEqual({
      timestampMs: 0,
      frequencyHz: 440,
      note: 'A4',
      cents: 0,
      confidence: 0.95,
      voiced: true
    });
  });

  it('marks samples below the confidence threshold as unvoiced', () => {
    expect(frequencyToDetectedPitch(440, 100, 0.79).voiced).toBe(false);
  });

  it('persists at most one 60 Hz source sample per 100 ms bucket', () => {
    const samples = [0, 16, 33, 50, 100, 116].map((timestampMs) =>
      frequencyToDetectedPitch(220, timestampMs, 0.9)
    );

    expect(decimatePitchSamples(samples)).toEqual([samples[0], samples[4]]);
  });
});
