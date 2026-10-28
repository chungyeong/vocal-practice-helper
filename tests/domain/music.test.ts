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

  it('builds a selected third-by-third piano scale through the requested maximum note', () => {
    const warmup = buildWarmup({
      kind: 'scale', startNote: 'C3', highestNote: 'C4', stepDegrees: 3, direction: 'up', bpm: 80, passes: 1
    } as never);

    expect(warmup.notes.map((note) => note.label)).toEqual([
      'C3', 'E3', 'G3', 'B3', 'C4'
    ]);
    expect(warmup.referenceVoice).toEqual({ kind: 'piano' });
    expect(warmup.noteDurationSec).toBe(0.75);
    expect(warmup.fadeMs).toBe(80);
  });

  it('mirrors the chosen scale only after the upper note for ascending then descending practice', () => {
    const warmup = buildWarmup({
      kind: 'scale', startNote: 'C3', highestNote: 'C4', stepDegrees: 3, direction: 'up-down', bpm: 80, passes: 1
    } as never);

    expect(warmup.notes.map((note) => note.label)).toEqual([
      'C3', 'E3', 'G3', 'B3', 'C4', 'B3', 'G3', 'E3', 'C3'
    ]);
  });

  it('runs the selected scale downward from its maximum note without an ascending lead-in', () => {
    const warmup = buildWarmup({
      kind: 'scale', startNote: 'C3', highestNote: 'C4', stepDegrees: 3, direction: 'down', bpm: 80, passes: 1
    } as never);

    expect(warmup.notes.map((note) => note.label)).toEqual(['C4', 'B3', 'G3', 'E3', 'C3']);
  });

  it('rejects a maximum note that is not above the scale start', () => {
    expect(() => buildWarmup({
      kind: 'scale', startNote: 'C4', highestNote: 'C4', stepDegrees: 2, direction: 'up', bpm: 80, passes: 1
    } as never)).toThrow('최고음은 시작음보다 높아야 합니다.');
  });

  it('keeps legacy scale templates playable through the piano reference voice', () => {
    expect(buildWarmup({ kind: 'major-scale', root: 'C3', bpm: 80, passes: 1 }).referenceVoice).toEqual({ kind: 'piano' });
  });

  it('accepts 1 to 20 passes, the range Practice offers for every template', () => {
    const options = { kind: 'scale', startNote: 'C3', highestNote: 'C4', stepDegrees: 2, direction: 'up', bpm: 80 } as const;

    expect(buildWarmup({ ...options, passes: 20 }).passes).toBe(20);
    expect(buildWarmup({ ...options, passes: 1 }).passes).toBe(1);
    expect(() => buildWarmup({ ...options, passes: 21 })).toThrow();
    expect(() => buildWarmup({ ...options, passes: 0 })).toThrow();
  });

  it('changes only the repeat count, not the generated notes, with the pass count', () => {
    const options = { kind: 'scale', startNote: 'C3', highestNote: 'C4', stepDegrees: 3, direction: 'up-down', bpm: 80 } as const;

    expect(buildWarmup({ ...options, passes: 15 }).notes).toEqual(buildWarmup({ ...options, passes: 1 }).notes);
  });
});
