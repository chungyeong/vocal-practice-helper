import { createWarmupTemplate } from '../../src/practice/warmup-template';

describe('local warm-up template', () => {
  it('creates a reusable lip-trill template with generated reference-note settings', () => {
    const template = createWarmupTemplate(
      { kind: 'lip-trill', root: 'C3', bpm: 80, passes: 3, restSeconds: 2 },
      { createId: () => 'warmup-1', now: () => 100 }
    );

    expect(template).toMatchObject({
      id: 'warmup-1',
      type: 'warmup',
      source: { blobKey: null, mimeType: 'application/x-vocal-warmup' },
      loopCount: 3,
      restSeconds: 2,
      warmup: { kind: 'lip-trill', root: 'C3', bpm: 80, passes: 3 }
    });
  });

  it('rejects an out-of-range warm-up root or rest duration', () => {
    expect(() => createWarmupTemplate({ kind: 'major-scale', root: 'B2', bpm: 80, passes: 1, restSeconds: 2 })).toThrow(
      '워밍업 기준음은 C3에서 C5 사이여야 합니다.'
    );
    expect(() => createWarmupTemplate({ kind: 'major-scale', root: 'C4', bpm: 80, passes: 1, restSeconds: 2.3 })).toThrow(
      '휴식 시간은 0초에서 10초 사이의 0.5초 단위여야 합니다.'
    );
  });
});
