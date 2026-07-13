import { createWarmupSchedule } from '../../src/audio/warmup-engine';

describe('generated warm-up schedule', () => {
  it('places each scale pass locally and inserts the configured silent rest between passes', () => {
    const schedule = createWarmupSchedule({ kind: 'lip-trill', root: 'C3', bpm: 80, passes: 2, restSeconds: 2 });

    expect(schedule).toHaveLength(30);
    expect(schedule[0]).toMatchObject({ targetNote: 'C3', frequencyHz: expect.any(Number), startSec: 0, durationSec: 0.75 });
    expect(schedule[15].startSec).toBeCloseTo(13.25);
  });

  it('builds each lip-trill note from local decaying piano-like harmonic partials', () => {
    const [note] = createWarmupSchedule({ kind: 'lip-trill', root: 'C3', bpm: 80, passes: 1, restSeconds: 0 });

    expect(note.partials).toEqual([
      expect.objectContaining({ ratio: 1, gain: expect.any(Number), detuneCents: 0 }),
      expect.objectContaining({ ratio: 2, gain: expect.any(Number), detuneCents: expect.any(Number) }),
      expect.objectContaining({ ratio: 3, gain: expect.any(Number), detuneCents: expect.any(Number) })
    ]);
    expect(note.envelope).toEqual({ attackSec: 0.01, decayTo: 0.0001 });
  });

  it('retains a single triangle oscillator for major-scale reference notes', () => {
    const [note] = createWarmupSchedule({ kind: 'major-scale', root: 'C3', bpm: 80, passes: 1, restSeconds: 0 });

    expect(note.partials).toEqual([{ ratio: 1, gain: 0.18, detuneCents: 0, waveform: 'triangle' }]);
  });
});
