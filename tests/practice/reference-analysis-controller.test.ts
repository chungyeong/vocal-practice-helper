import type { ReferenceAnalysisProgress } from '../../src/audio/reference-analysis';
import { startReferenceAnalysis, withAnalysisEvents, type AnalyzeReferencePitches } from '../../src/practice/reference-analysis-controller';
import type { ReferencePitchEvent } from '../../src/practice/reference-pitch';

// Redesign 2026-11 §4 "R1-4 구현 기준" 자동 기준 분석 and specs/auto-reference-analysis.md 2-4, 6: one automatic
// analysis run of an opened song, its whole-percent progress, its abort and the events it replaces.

interface AnalysisCall {
  signal: AbortSignal;
  onProgress: (progress: ReferenceAnalysisProgress) => void;
  resolve(events: ReferencePitchEvent[]): void;
  reject(error: unknown): void;
}

function controlledAnalysis(): { analyze: AnalyzeReferencePitches; calls: AnalysisCall[] } {
  const calls: AnalysisCall[] = [];
  const analyze: AnalyzeReferencePitches = (options) => new Promise((resolve, reject) => {
    calls.push({ signal: options.signal, onProgress: options.onProgress, resolve, reject });
  });
  return { analyze, calls };
}

function progressAt(completedFrames: number, totalFrames: number): ReferenceAnalysisProgress {
  return { completedFrames, totalFrames, ratio: completedFrames / totalFrames };
}

const NOTE: ReferencePitchEvent = { timeSec: 1, midi: 60, origin: 'analysis', confidence: 0.9 };

describe('one automatic reference analysis run', () => {
  it('reports 0% at once and then every whole percent once, in order, whatever the batch size', () => {
    const { analyze, calls } = controlledAnalysis();
    const percents: number[] = [];

    startReferenceAnalysis(analyze, (percent) => percents.push(percent));
    expect(percents).toEqual([0]);
    for (let frames = 1; frames <= 300; frames += 1) {
      calls[0]?.onProgress(progressAt(frames, 300));
    }

    expect(percents).toEqual(Array.from({ length: 101 }, (_, index) => index));
  });

  it('counts the whole percent from the frames, so 29 of 100 frames is 29% and not 28%', () => {
    const { analyze, calls } = controlledAnalysis();
    const percents: number[] = [];

    startReferenceAnalysis(analyze, (percent) => percents.push(percent));
    calls[0]?.onProgress(progressAt(29, 100));
    calls[0]?.onProgress(progressAt(57, 100));

    expect(percents).toEqual([0, 29, 57]);
  });

  it('rewrites nothing for a batch that stays within the same whole percent', () => {
    const { analyze, calls } = controlledAnalysis();
    const percents: number[] = [];

    startReferenceAnalysis(analyze, (percent) => percents.push(percent));
    calls[0]?.onProgress(progressAt(8, 1_000));
    calls[0]?.onProgress(progressAt(9, 1_000));
    calls[0]?.onProgress(progressAt(10, 1_000));
    calls[0]?.onProgress(progressAt(19, 1_000));

    expect(percents).toEqual([0, 1]);
  });

  it('resolves the events the analysis found', async () => {
    const { analyze, calls } = controlledAnalysis();
    const run = startReferenceAnalysis(analyze, () => undefined);

    calls[0]?.resolve([NOTE]);

    await expect(run.result).resolves.toEqual([NOTE]);
  });

  it('aborts the analysis signal, reports no more progress and resolves null even when the analysis still finishes', async () => {
    const { analyze, calls } = controlledAnalysis();
    const percents: number[] = [];
    const run = startReferenceAnalysis(analyze, (percent) => percents.push(percent));

    run.abort();
    calls[0]?.onProgress(progressAt(50, 100));
    calls[0]?.resolve([NOTE]);

    expect(calls[0]?.signal.aborted).toBe(true);
    await expect(run.result).resolves.toBeNull();
    expect(percents).toEqual([0]);
  });

  it('resolves null for the abort error the analysis stops with at its next batch boundary', async () => {
    const { analyze, calls } = controlledAnalysis();
    const run = startReferenceAnalysis(analyze, () => undefined);

    run.abort();
    calls[0]?.reject(new DOMException('aborted', 'AbortError'));

    await expect(run.result).resolves.toBeNull();
  });

  it('rejects with the failure of an analysis that was not aborted, also one thrown before it returned', async () => {
    const { analyze, calls } = controlledAnalysis();
    const failing = startReferenceAnalysis(analyze, () => undefined);
    calls[0]?.reject(new Error('decoded source missing'));
    await expect(failing.result).rejects.toThrow('decoded source missing');

    const throwing = startReferenceAnalysis(() => {
      throw new Error('no decoded source');
    }, () => undefined);
    await expect(throwing.result).rejects.toThrow('no decoded source');
  });
});

describe('the events an analysis result replaces (auto-reference-analysis.md 8, redesign §4 기준 다시 만들기)', () => {
  it('replaces the analysis events, keeps the manual ones and orders them by time', () => {
    const existing: ReferencePitchEvent[] = [
      { timeSec: 0.5, midi: 62, origin: 'manual' },
      { timeSec: 1, midi: 55, origin: 'analysis', confidence: 0.4 },
      { timeSec: 3, midi: 64, origin: 'manual' }
    ];
    const analysis: ReferencePitchEvent[] = [
      { timeSec: 0.25, midi: 60, origin: 'analysis', confidence: 0.8 },
      { timeSec: 2, midi: null, origin: 'analysis' }
    ];

    expect(withAnalysisEvents(existing, analysis, 120)).toEqual([
      { timeSec: 0.25, midi: 60, origin: 'analysis', confidence: 0.8 },
      { timeSec: 0.5, midi: 62, origin: 'manual' },
      { timeSec: 2, midi: null, origin: 'analysis' },
      { timeSec: 3, midi: 64, origin: 'manual' }
    ]);
  });

  it('keeps a manual event where an analysis event has the same time', () => {
    const existing: ReferencePitchEvent[] = [{ timeSec: 1, midi: 62, origin: 'manual' }];

    expect(withAnalysisEvents(existing, [{ timeSec: 1, midi: 60, origin: 'analysis' }], 120)).toEqual([{ timeSec: 1, midi: 62, origin: 'manual' }]);
  });

  it('drops analysis events outside the source', () => {
    expect(withAnalysisEvents([], [{ timeSec: 121, midi: 60, origin: 'analysis' }, NOTE], 120)).toEqual([NOTE]);
  });
});
