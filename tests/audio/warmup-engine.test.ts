import { createWarmupSchedule } from '../../src/audio/warmup-engine';

describe('generated warm-up schedule', () => {
  it('places each scale pass locally and inserts the configured silent rest between passes', () => {
    const schedule = createWarmupSchedule({ kind: 'scale', startNote: 'C3', highestNote: 'C4', stepDegrees: 2, direction: 'up-down', bpm: 80, passes: 2, restSeconds: 2 } as never);

    expect(schedule).toHaveLength(30);
    expect(schedule[0]).toMatchObject({ targetNote: 'C3', frequencyHz: expect.any(Number), startSec: 0, durationSec: 0.75 });
    expect(schedule[15].startSec).toBeCloseTo(13.25);
  });

  it('selects a bundled Kawai recording and only uses a nearby playback-rate shift', () => {
    const schedule = createWarmupSchedule({ kind: 'scale', startNote: 'C3', highestNote: 'C4', stepDegrees: 2, direction: 'up', bpm: 80, passes: 1, restSeconds: 0 } as never);

    expect(schedule[0].sample).toEqual({
      id: 'C3',
      path: './audio/piano/kawai-c3.mp3',
      sourceMidi: 48,
      playbackRate: 1
    });
    expect(schedule.at(-1)?.sample).toMatchObject({ id: 'C4', sourceMidi: 60, playbackRate: 1 });
    expect(schedule.find((note) => note.targetNote === 'D3')?.sample).toMatchObject({
      id: 'C3',
      sourceMidi: 48,
      playbackRate: 2 ** (2 / 12)
    });
    expect(schedule.every((note) => Math.abs(Math.log2(note.sample.playbackRate) * 12) <= 6)).toBe(true);
    expect(schedule[0]).not.toHaveProperty('partials');
    expect(schedule[0]).not.toHaveProperty('hammer');
  });
});
