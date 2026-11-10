import type { ReferenceAnalysisProgress } from '../audio/reference-analysis';
import { normalizeReferencePitchEvents, type ReferencePitchEvent } from './reference-pitch';

/** The on-device analysis of the decoded song source (auto-reference-analysis.md 2-4, 6): the whole source, abortable. */
export type AnalyzeReferencePitches = (options: {
  signal: AbortSignal;
  onProgress: (progress: ReferenceAnalysisProgress) => void;
}) => Promise<ReferencePitchEvent[]>;

export interface ReferenceAnalysisRun {
  /** The events the analysis found; null once the run was aborted. It rejects when the analysis failed before that. */
  readonly result: Promise<ReferencePitchEvent[] | null>;
  /** Stops the analysis at its next batch boundary; the run then reports no more progress. */
  abort(): void;
}

/**
 * Starts one automatic reference analysis (redesign §4 R1-4 자동 기준 분석). Its progress is told in whole percent of
 * the analysed frames: 0 at once, then only when the whole percent changes, so the status line is rewritten only
 * then.
 */
export function startReferenceAnalysis(analyze: AnalyzeReferencePitches, onPercent: (percent: number) => void): ReferenceAnalysisRun {
  const controller = new AbortController();
  let shownPercent = 0;
  onPercent(shownPercent);
  const onProgress = ({ completedFrames, totalFrames }: ReferenceAnalysisProgress) => {
    // Counted from the frames, so 29 of 100 is 29 and never 28.999… rounded down.
    const percent = Math.floor((completedFrames * 100) / totalFrames);
    if (controller.signal.aborted || percent === shownPercent) {
      return;
    }
    shownPercent = percent;
    onPercent(percent);
  };
  const analysing = (async () => analyze({ signal: controller.signal, onProgress }))();
  const result = analysing.then(
    (events) => (controller.signal.aborted ? null : events),
    (error: unknown) => {
      if (controller.signal.aborted) {
        return null;
      }
      throw error;
    }
  );
  return { result, abort: () => controller.abort() };
}

/**
 * The reference of a song after an analysis (auto-reference-analysis.md 8): its manual events kept, its analysis
 * events replaced by the new ones, normalized against the source length (a manual event wins a shared time).
 */
export function withAnalysisEvents(
  existing: readonly ReferencePitchEvent[],
  analysis: readonly ReferencePitchEvent[],
  sourceDurationSec: number
): ReferencePitchEvent[] {
  return normalizeReferencePitchEvents([...existing.filter((event) => event.origin !== 'analysis'), ...analysis], sourceDurationSec);
}
