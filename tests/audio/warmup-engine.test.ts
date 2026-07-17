import { createWarmupSchedule, WarmupAudioEngine } from '../../src/audio/warmup-engine';

type WarmupProgressEvent =
  | { type: 'pass-start'; pass: number; totalPasses: number }
  | { type: 'complete'; pass: number; totalPasses: number };
type ProgressAwareWarmupPlay = (
  options: Parameters<typeof createWarmupSchedule>[0],
  onTargetNote?: (note: string) => void,
  onProgress?: (event: WarmupProgressEvent) => void
) => Promise<void>;

const twoPassWarmup = {
  kind: 'scale',
  startNote: 'C3',
  highestNote: 'C4',
  stepDegrees: 2,
  direction: 'up',
  bpm: 80,
  passes: 2,
  restSeconds: 2
} as const;
const scheduledStartLeadMs = 50;

function createProgressHarness(options: Parameters<typeof createWarmupSchedule>[0]): {
  engine: WarmupAudioEngine;
  play: ProgressAwareWarmupPlay;
} {
  const source = {
    playbackRate: { setValueAtTime: vi.fn() },
    connect: vi.fn(),
    disconnect: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
    addEventListener: vi.fn()
  };
  const gain = {
    gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
    connect: vi.fn(),
    disconnect: vi.fn()
  };
  const context = {
    currentTime: 0,
    destination: {},
    resume: vi.fn(async () => undefined),
    createBufferSource: vi.fn(() => ({ ...source })),
    createGain: vi.fn(() => ({ ...gain }))
  };
  const schedule = createWarmupSchedule(options);
  const engine = new WarmupAudioEngine() as unknown as {
    context: typeof context;
    sampleBuffers: Map<string, AudioBuffer>;
    play: ProgressAwareWarmupPlay;
  };
  engine.context = context;
  for (const item of schedule) {
    engine.sampleBuffers.set(item.sample.path, {} as AudioBuffer);
  }
  return { engine: engine as unknown as WarmupAudioEngine, play: engine.play.bind(engine) };
}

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

  it('retains a one-based pass on every scheduled note', () => {
    const schedule = createWarmupSchedule(twoPassWarmup);
    const firstSecondPassNote = schedule.findIndex((note) => note.startSec >= 8);

    expect(schedule[0]).toMatchObject({ pass: 1 });
    expect(firstSecondPassNote).toBeGreaterThan(0);
    expect(schedule[firstSecondPassNote]).toMatchObject({ pass: 2 });
    expect(new Set(schedule.map((note) => (note as typeof note & { pass?: number }).pass))).toEqual(new Set([1, 2]));
  });
});

describe('warm-up structured progress', () => {
  beforeEach(() => {
    vi.stubGlobal('window', globalThis);
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('emits exactly one structured pass start at each WebAudio first-note boundary and snapshots the total', async () => {
    const schedule = createWarmupSchedule(twoPassWarmup) as Array<(typeof createWarmupSchedule extends (...args: never[]) => Array<infer Note> ? Note : never) & { pass?: number }>;
    const secondPassStartMs = (schedule.find((note) => note.pass === 2)?.startSec ?? 8) * 1_000;
    const progress: WarmupProgressEvent[] = [];
    const targets: string[] = [];
    const { play } = createProgressHarness(twoPassWarmup);

    await play(twoPassWarmup, (note) => targets.push(note), (event) => progress.push(event));

    expect(progress).toEqual([]);
    await vi.advanceTimersByTimeAsync(scheduledStartLeadMs - 1);
    expect(progress).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(progress).toEqual([{ type: 'pass-start', pass: 1, totalPasses: 2 }]);
    expect(targets[0]).toBe('C3');

    await vi.advanceTimersByTimeAsync(secondPassStartMs - 1);
    expect(progress).toEqual([{ type: 'pass-start', pass: 1, totalPasses: 2 }]);
    await vi.advanceTimersByTimeAsync(1);
    expect(progress).toEqual([
      { type: 'pass-start', pass: 1, totalPasses: 2 },
      { type: 'pass-start', pass: 2, totalPasses: 2 }
    ]);
  });

  it('does not advance a zero-rest run until the next pass first-note callback', async () => {
    const options = { ...twoPassWarmup, restSeconds: 0 };
    const firstPassDurationMs = createWarmupSchedule({ ...options, passes: 1 }).reduce(
      (end, note) => Math.max(end, (note.startSec + note.durationSec) * 1_000),
      0
    );
    const progress: WarmupProgressEvent[] = [];
    const { play } = createProgressHarness(options);

    await play(options, undefined, (event) => progress.push(event));
    await vi.advanceTimersByTimeAsync(scheduledStartLeadMs);
    await vi.advanceTimersByTimeAsync(firstPassDurationMs - 1);
    expect(progress).toEqual([{ type: 'pass-start', pass: 1, totalPasses: 2 }]);

    await vi.advanceTimersByTimeAsync(1);
    expect(progress.at(-1)).toEqual({ type: 'pass-start', pass: 2, totalPasses: 2 });
  });

  it('emits complete exactly once at the final scheduled note end including the WebAudio lead', async () => {
    const schedule = createWarmupSchedule(twoPassWarmup);
    const finalScheduledEndMs = scheduledStartLeadMs + Math.max(
      ...schedule.map((note) => (note.startSec + note.durationSec) * 1_000)
    );
    const progress: WarmupProgressEvent[] = [];
    const { play } = createProgressHarness(twoPassWarmup);

    await play(twoPassWarmup, undefined, (event) => progress.push(event));
    await vi.advanceTimersByTimeAsync(finalScheduledEndMs - 1);
    expect(progress).not.toContainEqual({ type: 'complete', pass: 2, totalPasses: 2 });

    await vi.advanceTimersByTimeAsync(1);
    expect(progress.filter((event) => event.type === 'complete')).toEqual([
      { type: 'complete', pass: 2, totalPasses: 2 }
    ]);

    await vi.advanceTimersByTimeAsync(10_000);
    expect(progress.filter((event) => event.type === 'complete')).toHaveLength(1);
  });

  it('invalidates every pending pass and completion callback when a run is stopped or replaced', async () => {
    const stoppedProgress: WarmupProgressEvent[] = [];
    const replacedProgress: WarmupProgressEvent[] = [];
    const replacementProgress: WarmupProgressEvent[] = [];
    const { engine, play } = createProgressHarness(twoPassWarmup);

    await play(twoPassWarmup, undefined, (event) => stoppedProgress.push(event));
    engine.stop();
    await vi.advanceTimersByTimeAsync(20_000);

    expect(stoppedProgress).toEqual([]);

    await play(twoPassWarmup, undefined, (event) => replacedProgress.push(event));
    await play({ ...twoPassWarmup, passes: 1 }, undefined, (event) => replacementProgress.push(event));
    await vi.advanceTimersByTimeAsync(20_000);

    expect(replacedProgress).toEqual([]);
    expect(replacementProgress).toEqual([
      { type: 'pass-start', pass: 1, totalPasses: 1 },
      { type: 'complete', pass: 1, totalPasses: 1 }
    ]);
  });
});
