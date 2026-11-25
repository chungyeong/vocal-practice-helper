import type { DetectedPitch } from '../audio/pitch';
import { recordingOverlayCopy, type AppLocale } from '../i18n/catalog';
import { targetPitchStatus } from '../practice/target-pitch';
import { drawPitchSegments } from '../ui/pitch-canvas';
import { advancePitchViewport, createPitchViewport, pitchAxisLabels, projectPitchWindow } from '../ui/pitch-chart';

/** Where the overlay panel is drawn in a video of the given size; the take share video's crop starts right of it. */
export function pitchOverlayPanelRect(width: number, height: number): { x: number; y: number; width: number; height: number } {
  return {
    x: 24,
    y: 24,
    width: Math.min(320, Math.max(220, width - 48)),
    height: Math.min(184, Math.max(142, height - 48))
  };
}

/**
 * Draws the recording overlay: current note, status (against the latest
 * frame's target when it has one), cents and the recent pitch chart. The words
 * follow the locale; every note name burned into the video is scientific
 * ("C4") in every locale (redesign §5-2).
 */
export function drawPitchOverlay(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  latestPitch: DetectedPitch | null,
  samples: readonly DetectedPitch[],
  locale: AppLocale
): void {
  const { x: panelX, y: panelY, width: panelWidth, height: panelHeight } = pitchOverlayPanelRect(width, height);
  const chartLeft = panelX + 50;
  const chartTop = panelY + 76;
  const chartWidth = panelWidth - 64;
  const chartHeight = panelHeight - 92;
  const recent = samples.slice(-120);
  let viewport = createPitchViewport();
  for (let index = 0; index < recent.length; index += 1) {
    viewport = advancePitchViewport(viewport, recent.slice(0, index + 1));
  }
  const nowMs = latestPitch?.timestampMs ?? recent.at(-1)?.timestampMs ?? 0;
  const projection = projectPitchWindow(recent, {
    viewport,
    nowMs,
    windowMs: 10_000,
    width: chartWidth,
    height: chartHeight,
    left: chartLeft,
    top: chartTop
  });
  const overlayCopy = recordingOverlayCopy(locale, latestPitch, latestPitch ? targetPitchStatus(latestPitch) : null);

  // ds-allow-hardcode:start Canvas frames are recorded pixels and cannot resolve the CSS theme token values.
  context.fillStyle = 'rgba(12, 20, 32, 0.78)';
  context.fillRect(panelX, panelY, panelWidth, panelHeight);
  context.fillStyle = '#edf4ff';
  context.font = '700 21px system-ui';
  context.fillText(overlayCopy.note, panelX + 16, panelY + 30);
  context.font = '600 13px system-ui';
  context.fillStyle = '#c5d5ec';
  context.fillText(overlayCopy.status, panelX + 16, panelY + 51);
  if (latestPitch?.voiced) {
    context.textAlign = 'right';
    context.fillText(`${latestPitch.cents > 0 ? '+' : ''}${latestPitch.cents} cents`, panelX + panelWidth - 16, panelY + 30);
    context.textAlign = 'left';
  }

  context.font = '600 10px system-ui';
  pitchAxisLabels(viewport).forEach((label) => {
    const y = chartTop + chartHeight - ((label.midi - viewport.lowMidi) / 12) * chartHeight;
    context.strokeStyle = 'rgba(197, 213, 236, 0.28)';
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(chartLeft, y);
    context.lineTo(chartLeft + chartWidth, y);
    context.stroke();
    context.fillStyle = '#c5d5ec';
    context.fillText(label.note, panelX + 10, y + 3);
  });

  context.strokeStyle = '#91b8ff';
  context.fillStyle = '#91b8ff';
  context.lineWidth = 3;
  drawPitchSegments(context, projection.segments);
  // ds-allow-hardcode:end
}
