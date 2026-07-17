import { describe, expect, it } from 'vitest';
import {
  NextPitchSequenceFilter,
  type RawPitchCandidate
} from '../../src/audio/next-pitch-filter';

const C2_HZ = 65.406_391;
const C6_HZ = 1_046.502_261;

function candidate(
  timestampMs: number,
  frequencyHz: number,
  overrides: Partial<RawPitchCandidate> = {}
): RawPitchCandidate {
  return {
    timestampMs,
    frequencyHz,
    clarity: frequencyHz > 0 ? 0.98 : 0,
    rms: frequencyHz > 0 ? 0.08 : 0,
    ...overrides
  };
}

describe('NextPitchSequenceFilter', () => {
  it('requires two successive onset candidates that agree within 50 cents', () => {
    const filter = new NextPitchSequenceFilter();

    expect(filter.accept(candidate(0, 440))).toBeNull();
    expect(filter.accept(candidate(11, 445))).toMatchObject({
      frequencyHz: 445,
      startsNewSegment: true
    });
  });

  it('rejects isolated and repeated octave aliases while preserving the stable pitch', () => {
    const filter = new NextPitchSequenceFilter();
    filter.accept(candidate(0, 220));
    filter.accept(candidate(11, 220));

    expect(filter.accept(candidate(22, 440))).toBeNull();
    expect(filter.accept(candidate(33, 220))).toMatchObject({ frequencyHz: 220 });
    expect(filter.accept(candidate(44, 440))).toBeNull();
    expect(filter.accept(candidate(55, 440))).toBeNull();
    expect(filter.accept(candidate(66, 220))).toMatchObject({ frequencyHz: 220 });
  });

  it('accepts an intentional change of at least five semitones on the third agreeing frame', () => {
    const filter = new NextPitchSequenceFilter();
    filter.accept(candidate(0, 220));
    filter.accept(candidate(11, 220));

    expect(filter.accept(candidate(22, 440))).toBeNull();
    expect(filter.accept(candidate(33, 441))).toBeNull();
    const accepted = filter.accept(candidate(44, 439));

    expect(accepted).toMatchObject({
      frequencyHz: 439,
      startsNewSegment: true
    });
    expect(accepted!.timestampMs - 22).toBeLessThanOrEqual(80);
  });

  it('does not count a chained drift whose first and third candidates disagree by over 50 cents', () => {
    const filter = new NextPitchSequenceFilter();
    filter.accept(candidate(0, 220));
    filter.accept(candidate(11, 220));

    expect(filter.accept(candidate(22, 440))).toBeNull();
    expect(filter.accept(candidate(33, 451.8))).toBeNull();
    expect(filter.accept(candidate(44, 464))).toBeNull();
  });

  it('rejects a single 4.9-semitone high-clarity transient', () => {
    const filter = new NextPitchSequenceFilter();
    filter.accept(candidate(0, 220));
    filter.accept(candidate(11, 220));
    const transientHz = 220 * 2 ** (4.9 / 12);

    expect(filter.accept(candidate(22, transientHz))).toBeNull();
    expect(filter.accept(candidate(33, 220))).toMatchObject({ frequencyHz: 220 });
  });

  it('requires confirmation for a single 3.5-semitone high-clarity transient', () => {
    const filter = new NextPitchSequenceFilter();
    filter.accept(candidate(0, 220));
    filter.accept(candidate(11, 220));
    const transientHz = 220 * 2 ** (3.5 / 12);

    expect(filter.accept(candidate(22, transientHz))).toBeNull();
  });

  it('treats the exact three-semitone boundary as confirmable without delaying a pitch just below it', () => {
    const exactBoundary = new NextPitchSequenceFilter();
    exactBoundary.accept(candidate(0, 220));
    exactBoundary.accept(candidate(11, 220));
    const exactThreeSemitonesHz = 220 * 2 ** (3 / 12);

    expect(exactBoundary.accept(candidate(22, exactThreeSemitonesHz))).toBeNull();
    expect(exactBoundary.accept(candidate(33, exactThreeSemitonesHz))).toBeNull();
    expect(exactBoundary.accept(candidate(44, exactThreeSemitonesHz))).toMatchObject({
      startsNewSegment: false
    });

    const justBelowBoundary = new NextPitchSequenceFilter();
    justBelowBoundary.accept(candidate(0, 220));
    justBelowBoundary.accept(candidate(11, 220));
    const justBelowThreeSemitonesHz = 220 * 2 ** (2.999 / 12);

    expect(justBelowBoundary.accept(candidate(22, justBelowThreeSemitonesHz))).toMatchObject({
      startsNewSegment: false
    });
  });

  it('accepts a confirmed 4.9-semitone change without starting a new segment', () => {
    const filter = new NextPitchSequenceFilter();
    filter.accept(candidate(0, 220));
    filter.accept(candidate(11, 220));
    const confirmedHz = 220 * 2 ** (4.9 / 12);

    expect(filter.accept(candidate(22, confirmedHz))).toBeNull();
    expect(filter.accept(candidate(33, confirmedHz))).toBeNull();
    expect(filter.accept(candidate(44, confirmedHz))).toMatchObject({
      startsNewSegment: false
    });
  });

  it('starts a new segment for a confirmed exact five-semitone change', () => {
    const filter = new NextPitchSequenceFilter();
    filter.accept(candidate(0, 220));
    filter.accept(candidate(11, 220));
    const confirmedHz = 220 * 2 ** (5 / 12);

    expect(filter.accept(candidate(22, confirmedHz))).toBeNull();
    expect(filter.accept(candidate(33, confirmedHz))).toBeNull();
    expect(filter.accept(candidate(44, confirmedHz))).toMatchObject({
      startsNewSegment: true
    });
  });

  it('expires stable history after 400 ms without a gated voiced candidate', () => {
    const filter = new NextPitchSequenceFilter();
    filter.accept(candidate(0, 220));
    filter.accept(candidate(11, 220));

    expect(filter.accept(candidate(411, 0))).toBeNull();
    expect(filter.accept(candidate(422, 440))).toBeNull();
    expect(filter.accept(candidate(433, 440))).toMatchObject({
      frequencyHz: 440,
      startsNewSegment: true
    });
  });

  it('accepts only the C2 through C6 vocal range', () => {
    const below = new NextPitchSequenceFilter();
    expect(below.accept(candidate(0, C2_HZ - 1))).toBeNull();
    expect(below.accept(candidate(11, C2_HZ - 1))).toBeNull();

    const lowEdge = new NextPitchSequenceFilter();
    lowEdge.accept(candidate(0, C2_HZ));
    expect(lowEdge.accept(candidate(11, C2_HZ))).not.toBeNull();

    const highEdge = new NextPitchSequenceFilter();
    highEdge.accept(candidate(0, C6_HZ));
    expect(highEdge.accept(candidate(11, C6_HZ))).not.toBeNull();

    const above = new NextPitchSequenceFilter();
    expect(above.accept(candidate(0, C6_HZ + 1))).toBeNull();
    expect(above.accept(candidate(11, C6_HZ + 1))).toBeNull();
  });

  it('applies Pitchy clarity after learning an adaptive RMS noise floor', () => {
    const filter = new NextPitchSequenceFilter();

    for (let index = 0; index < 12; index += 1) {
      expect(
        filter.accept(candidate(index * 11, 220, { clarity: 0.2, rms: 0.018 }))
      ).toBeNull();
    }

    expect(filter.accept(candidate(132, 220, { clarity: 0.98, rms: 0.02 }))).toBeNull();
    expect(filter.accept(candidate(143, 220, { clarity: 0.89, rms: 0.08 }))).toBeNull();
    expect(filter.accept(candidate(154, 220, { clarity: 0.98, rms: 0.08 }))).toBeNull();
    expect(filter.accept(candidate(165, 220, { clarity: 0.98, rms: 0.08 }))).not.toBeNull();
  });

  it('decays a loud learned noise floor during silence so the next voice is not locked out', () => {
    const filter = new NextPitchSequenceFilter();
    for (let index = 0; index < 30; index += 1) {
      filter.accept(candidate(index * 11, 220, { clarity: 0.2, rms: 0.08 }));
    }
    for (let index = 30; index < 60; index += 1) {
      filter.accept(candidate(index * 11, 0));
    }

    expect(filter.accept(candidate(660, 220, { rms: 0.02 }))).toBeNull();
    expect(filter.accept(candidate(671, 220, { rms: 0.02 }))).not.toBeNull();
  });
});
