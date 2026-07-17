import { drawPitchSegments } from '../../src/ui/pitch-canvas';

describe('pitch canvas drawing', () => {
  it('draws a one-point segment as a visible dot', () => {
    const context = {
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn()
    };

    drawPitchSegments(context, [{ points: [{ x: 12, y: 34 }] }]);

    expect(context.arc).toHaveBeenCalledWith(12, 34, 3, 0, Math.PI * 2);
    expect(context.fill).toHaveBeenCalledOnce();
  });
});
