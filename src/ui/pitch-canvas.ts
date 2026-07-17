export interface CanvasPitchPoint {
  x: number;
  y: number;
  edge?: 'above' | 'below';
}

export interface CanvasPitchSegment {
  points: readonly CanvasPitchPoint[];
}

export interface PitchCanvasContext {
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  stroke(): void;
  arc(x: number, y: number, radius: number, startAngle: number, endAngle: number): void;
  fill(): void;
}

export function drawPitchSegments(
  context: PitchCanvasContext,
  segments: readonly CanvasPitchSegment[]
): void {
  for (const segment of segments) {
    const [first, ...rest] = segment.points;
    if (!first) {
      continue;
    }
    context.beginPath();
    if (rest.length === 0) {
      if (first.edge) {
        const direction = first.edge === 'above' ? 1 : -1;
        context.moveTo(first.x, first.y);
        context.lineTo(first.x - 4, first.y + 6 * direction);
        context.lineTo(first.x + 4, first.y + 6 * direction);
        context.lineTo(first.x, first.y);
        context.fill();
        continue;
      }
      context.arc(first.x, first.y, 3, 0, Math.PI * 2);
      context.fill();
      continue;
    }
    context.moveTo(first.x, first.y);
    for (const point of rest) {
      context.lineTo(point.x, point.y);
    }
    context.stroke();
  }
}
