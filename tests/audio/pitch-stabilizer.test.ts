import { PitchStabilizer } from '../../src/audio/pitch-stabilizer';

const estimate = (frequencyHz: number) => ({ frequencyHz, confidence: 0.9 });

describe('PitchStabilizer', () => {
  it('turns an isolated octave error into a gap after a stable note', () => {
    const stabilizer = new PitchStabilizer();

    expect(stabilizer.accept(estimate(392))?.frequencyHz).toBe(392);
    expect(stabilizer.accept(estimate(784))).toBeNull();
    expect(stabilizer.accept(estimate(392))?.frequencyHz).toBe(392);
  });

  it('accepts a sustained large leap on the second consistent frame', () => {
    const stabilizer = new PitchStabilizer();
    const fiveSemitonesUp = 392 * 2 ** (5 / 12);

    stabilizer.accept(estimate(392));
    expect(stabilizer.accept(estimate(fiveSemitonesUp))).toBeNull();
    expect(stabilizer.accept(estimate(fiveSemitonesUp + 1))?.frequencyHz).toBe(fiveSemitonesUp + 1);
  });

  it('keeps normal nearby movement immediate', () => {
    const stabilizer = new PitchStabilizer();

    stabilizer.accept(estimate(392));

    expect(stabilizer.accept(estimate(415.3))?.frequencyHz).toBe(415.3);
  });

  it('keeps movement just below five semitones immediate', () => {
    const stabilizer = new PitchStabilizer();
    const justBelowFiveSemitones = 440 * 2 ** (4.97 / 12);

    stabilizer.accept(estimate(440));

    expect(stabilizer.accept(estimate(justBelowFiveSemitones))?.frequencyHz).toBe(justBelowFiveSemitones);
  });
});
