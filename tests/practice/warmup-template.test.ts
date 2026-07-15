import { createWarmupTemplate } from '../../src/practice/warmup-template';

describe('local warm-up template', () => {
  it('creates a reusable piano-scale template with its full range and pattern settings', () => {
    const template = createWarmupTemplate(
      { kind: 'scale', startNote: 'C3', highestNote: 'C4', stepDegrees: 3, direction: 'up-down', bpm: 80, passes: 3, restSeconds: 2 } as never,
      { createId: () => 'warmup-1', now: () => 100 }
    );

    expect(template).toMatchObject({
      id: 'warmup-1',
      type: 'warmup',
      source: { blobKey: null, mimeType: 'application/x-vocal-warmup' },
      loopCount: 3,
      restSeconds: 2,
      warmup: { kind: 'scale', root: 'C3', startNote: 'C3', highestNote: 'C4', stepDegrees: 3, direction: 'up-down', bpm: 80, passes: 3 }
    });
  });

  it('rejects an out-of-range warm-up root or rest duration', () => {
    expect(() => createWarmupTemplate({ kind: 'scale', startNote: 'C3', highestNote: 'C2', stepDegrees: 2, direction: 'up', bpm: 80, passes: 1, restSeconds: 2 } as never)).toThrow(
      '최고음은 시작음보다 높아야 합니다.'
    );
    expect(() => createWarmupTemplate({ kind: 'major-scale', root: 'C4', bpm: 80, passes: 1, restSeconds: 2.3 })).toThrow(
      '휴식 시간은 0초에서 10초 사이의 0.5초 단위여야 합니다.'
    );
  });
});
