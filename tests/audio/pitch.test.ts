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

  it('keeps the target of every persisted frame, including none (Target-note feedback 1)', () => {
    const targets = [{ midi: 57, kind: 'warmup' }, null, { midi: 59, kind: 'estimate' }, { midi: 60, kind: 'manual' }] as const;
    const samples = [0, 50, 100, 200].map((timestampMs, index) => ({
      ...frequencyToDetectedPitch(220, timestampMs, 0.9),
      target: targets[index] === null ? null : { ...targets[index] }
    }));

    expect(decimatePitchSamples(samples)).toEqual([samples[0], samples[2], samples[3]]);
    expect(decimatePitchSamples(samples).map((sample) => sample.target)).toEqual([targets[0], targets[2], targets[3]]);
  });

  it('keeps the source time of every persisted frame and drops the ones of the frames it drops (R3-1)', () => {
    const sourceTimes = [10, 10.05, 10.1, 10.15, null, 10.25];
    const samples = [0, 50, 100, 150, 200, 250].map((timestampMs, index) => ({
      ...frequencyToDetectedPitch(220, timestampMs, 0.9),
      sourceTimeSec: sourceTimes[index]
    }));

    const persisted = decimatePitchSamples(samples);

    expect(persisted.map((sample) => sample.timestampMs)).toEqual([0, 100, 200]);
    expect(persisted.map((sample) => sample.sourceTimeSec)).toEqual([10, 10.1, null]);
  });
});
