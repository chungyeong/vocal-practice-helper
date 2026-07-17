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

  it('draws an out-of-range point as a directional edge marker', () => {
    const context = {
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn()
    };

    drawPitchSegments(context, [{ points: [{ x: 20, y: 10, edge: 'above' }] }]);

    expect(context.arc).not.toHaveBeenCalled();
    expect(context.moveTo).toHaveBeenCalledWith(20, 10);
    expect(context.lineTo).toHaveBeenNthCalledWith(1, 16, 16);
    expect(context.lineTo).toHaveBeenNthCalledWith(2, 24, 16);
    expect(context.lineTo).toHaveBeenNthCalledWith(3, 20, 10);
    expect(context.fill).toHaveBeenCalledOnce();
  });
});
