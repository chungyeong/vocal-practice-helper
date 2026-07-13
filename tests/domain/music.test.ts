import { buildWarmup, frequencyToPitch } from '../../src/domain/music';

describe('local music helpers', () => {
  it('maps A4 to the expected note without cent offset', () => {
    expect(frequencyToPitch(440)).toEqual({ note: 'A4', cents: 0 });
  });

  it('maps A sharp four within five cents of the equal-tempered target', () => {
    const pitch = frequencyToPitch(466.16);

    expect(pitch.note).toBe('A♯4');
    expect(Math.abs(pitch.cents)).toBeLessThanOrEqual(5);
  });

  it('builds a one-octave major scale up and down for lip trills', () => {
    const warmup = buildWarmup({ kind: 'lip-trill', root: 'C3', bpm: 80, passes: 1 });

    expect(warmup.notes.map((note) => note.label)).toEqual([
      'C3', 'D3', 'E3', 'F3', 'G3', 'A3', 'B3', 'C4', 'B3', 'A3', 'G3', 'F3', 'E3', 'D3', 'C3'
    ]);
    expect(warmup.referenceVoice).toEqual({ kind: 'piano' });
    expect(warmup.noteDurationSec).toBe(0.75);
    expect(warmup.fadeMs).toBe(80);
  });

  it('keeps major-scale practice on the softer triangle reference voice', () => {
    expect(buildWarmup({ kind: 'major-scale', root: 'C3', bpm: 80, passes: 1 }).referenceVoice).toEqual({ kind: 'triangle' });
  });
});
