import { createWarmupSchedule, WarmupAudioEngine } from '../../src/audio/warmup-engine';

type WarmupProgressEvent =
  | { type: 'pass-start'; pass: number; totalPasses: number }
  | { type: 'complete'; pass: number; totalPasses: number }
  | { type: 'interrupted' }
  | { type: 'backgrounded' };
type ProgressAwareWarmupPlay = (
  options: Parameters<typeof createWarmupSchedule>[0],
  onTargetNote?: (note: string) => void,
  onProgress?: (event: WarmupProgressEvent) => void,
  onRest?: () => void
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

interface ScheduledNode {
  connected: boolean;
  started: boolean;
  stopped: boolean;
}

function createProgressHarness(options: Parameters<typeof createWarmupSchedule>[0]): {
  engine: WarmupAudioEngine;
  play: ProgressAwareWarmupPlay;
  setState(next: string): void;
  /** The fake audio context, for its clock, latency and resume calls. */
  context: { currentTime: number; outputLatency?: number; baseLatency?: number; resume: ReturnType<typeof vi.fn> };
  sources: ScheduledNode[];
  gains: ScheduledNode[];
  createBufferSource: ReturnType<typeof vi.fn>;
  /** Holds the next audio context resume until the returned function is called. */
  deferNextResume(): () => void;
  /** Forgets the preloaded samples so the next play fetches and decodes them. */
  forgetSamples(): void;
} {
  const sources: ScheduledNode[] = [];
  const gains: ScheduledNode[] = [];
  const stateListeners: Array<() => void> = [];
  let state = 'running';
  const setState = (next: string) => {
    if (state === next) {
      return;
    }
    state = next;
    for (const listener of [...stateListeners]) {
      listener();
    }
  };
  const createBufferSource = vi.fn(() => {
    const node: ScheduledNode = { connected: false, started: false, stopped: false };
    sources.push(node);
    return {
      playbackRate: { setValueAtTime: vi.fn() },
      connect: vi.fn(() => {
        node.connected = true;
      }),
      disconnect: vi.fn(() => {
        node.connected = false;
      }),
      start: vi.fn(() => {
        node.started = true;
      }),
      stop: vi.fn((when?: number) => {
        if (when === undefined) {
          node.stopped = true;
        }
      }),
      addEventListener: vi.fn()
    };
  });
  const context = {
    currentTime: 0,
    get state() {
      return state;
    },
    addEventListener: (type: string, listener: () => void) => {
      if (type === 'statechange') {
        stateListeners.push(listener);
      }
    },
    destination: {},
    resume: vi.fn(async () => {
      setState('running');
    }),
    decodeAudioData: vi.fn(async () => ({}) as AudioBuffer),
    createBufferSource,
    createGain: vi.fn(() => {
      const node: ScheduledNode = { connected: false, started: false, stopped: false };
      gains.push(node);
      return {
        gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
        connect: vi.fn(() => {
          node.connected = true;
        }),
        disconnect: vi.fn(() => {
          node.connected = false;
        })
      };
    })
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
  const deferNextResume = () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    context.resume.mockImplementationOnce(() => held.then(() => setState('running')));
    return () => release();
  };
  return {
    engine: engine as unknown as WarmupAudioEngine,
    play: engine.play.bind(engine),
    setState,
    context,
    sources,
    gains,
    createBufferSource,
    deferNextResume,
    forgetSamples: () => engine.sampleBuffers.clear()
  };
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

describe('warm-up pass rest signal (Target-note feedback 5)', () => {
  beforeEach(() => {
    vi.stubGlobal('window', globalThis);
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function passEndMs(options: Parameters<typeof createWarmupSchedule>[0], pass: number): number {
    return scheduledStartLeadMs + Math.max(
      ...createWarmupSchedule(options).filter((note) => note.pass === pass).map((note) => (note.startSec + note.durationSec) * 1_000)
    );
  }

  it('signals the rest once when each pass followed by a rest ends, and not after the last pass', async () => {
    const options = { ...twoPassWarmup, passes: 3 };
    const rests: number[] = [];
    const progress: WarmupProgressEvent[] = [];
    const { play } = createProgressHarness(options);

    await play(options, undefined, (event) => progress.push(event), () => rests.push(Date.now()));
    const startedAt = Date.now();

    await vi.advanceTimersByTimeAsync(passEndMs(options, 1) - 1);
    expect(rests).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(rests.map((at) => at - startedAt)).toEqual([passEndMs(options, 1)]);

    await vi.advanceTimersByTimeAsync(passEndMs(options, 2) - passEndMs(options, 1));
    expect(rests.map((at) => at - startedAt)).toEqual([passEndMs(options, 1), passEndMs(options, 2)]);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(rests).toHaveLength(2);
    expect(progress.filter((event) => event.type === 'complete')).toHaveLength(1);
  });

  it('sends no rest signal without a rest, and the next pass still reports its first target note', async () => {
    const options = { ...twoPassWarmup, restSeconds: 0 };
    const schedule = createWarmupSchedule(options);
    const secondPassFirst = schedule.find((note) => note.pass === 2);
    const targets: Array<{ note: string; atMs: number }> = [];
    const rests: number[] = [];
    const { play } = createProgressHarness(options);

    await play(options, (note) => targets.push({ note, atMs: Date.now() }), undefined, () => rests.push(Date.now()));
    const startedAt = Date.now();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(rests).toEqual([]);
    expect(targets).toHaveLength(schedule.length);
    expect(targets.find((target) => target.atMs - startedAt === scheduledStartLeadMs + (secondPassFirst?.startSec ?? Number.NaN) * 1_000)?.note)
      .toBe(secondPassFirst?.targetNote);
  });

  it('cancels a pending rest signal when the run is stopped or replaced', async () => {
    const rests: string[] = [];
    const { engine, play } = createProgressHarness(twoPassWarmup);

    await play(twoPassWarmup, undefined, undefined, () => rests.push('stopped'));
    engine.stop();
    await play(twoPassWarmup, undefined, undefined, () => rests.push('replaced'));
    await play({ ...twoPassWarmup, passes: 1 }, undefined, undefined, () => rests.push('replacement'));
    await vi.advanceTimersByTimeAsync(60_000);

    expect(rests).toEqual([]);
  });
});

describe('warm-up system interruption (Playback lifecycle 12)', () => {
  beforeEach(() => {
    vi.stubGlobal('window', globalThis);
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('stops every scheduled note and target callback and reports one interruption when the system suspends the context', async () => {
    const progress: WarmupProgressEvent[] = [];
    const targets: string[] = [];
    const harness = createProgressHarness(twoPassWarmup);

    await harness.play(twoPassWarmup, (note) => targets.push(note), (event) => progress.push(event));
    await vi.advanceTimersByTimeAsync(scheduledStartLeadMs + 1_000);
    const targetsBeforeInterruption = targets.length;
    expect(targetsBeforeInterruption).toBeGreaterThan(0);

    harness.setState('suspended');

    expect(progress.at(-1)).toEqual({ type: 'interrupted' });
    expect(harness.sources.length).toBeGreaterThan(0);
    expect(harness.sources.every((node) => node.stopped && !node.connected)).toBe(true);
    expect(harness.gains.every((node) => !node.connected)).toBe(true);

    harness.setState('running');
    await vi.advanceTimersByTimeAsync(30_000);
    expect(targets).toHaveLength(targetsBeforeInterruption);
    expect(progress.filter((event) => event.type === 'interrupted')).toHaveLength(1);
    expect(progress).not.toContainEqual(expect.objectContaining({ type: 'complete' }));
  });

  it('treats the iOS interrupted state like a suspension', async () => {
    const progress: WarmupProgressEvent[] = [];
    const harness = createProgressHarness(twoPassWarmup);

    await harness.play(twoPassWarmup, undefined, (event) => progress.push(event));
    harness.setState('interrupted');

    expect(progress).toEqual([{ type: 'interrupted' }]);
    expect(harness.sources.every((node) => node.stopped)).toBe(true);
  });

  it('ignores a system interruption when no warm-up run is active', async () => {
    const progress: WarmupProgressEvent[] = [];
    const harness = createProgressHarness({ ...twoPassWarmup, passes: 1 });

    await harness.play({ ...twoPassWarmup, passes: 1 }, undefined, (event) => progress.push(event));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(progress.at(-1)).toMatchObject({ type: 'complete' });
    const eventsAfterComplete = progress.length;
    harness.setState('suspended');
    harness.setState('running');

    harness.engine.stop();
    harness.setState('suspended');

    expect(progress).toHaveLength(eventsAfterComplete);
  });

  it('does not report a student stop as an interruption', async () => {
    const progress: WarmupProgressEvent[] = [];
    const harness = createProgressHarness(twoPassWarmup);

    await harness.play(twoPassWarmup, undefined, (event) => progress.push(event));
    harness.engine.stop();

    expect(progress).toEqual([]);
    expect(harness.sources.every((node) => node.stopped && !node.connected)).toBe(true);
  });

  it('ignores a system suspension that follows a student stop', async () => {
    const progress: WarmupProgressEvent[] = [];
    const harness = createProgressHarness(twoPassWarmup);

    await harness.play(twoPassWarmup, undefined, (event) => progress.push(event));
    harness.engine.stop();
    harness.setState('suspended');
    harness.setState('interrupted');

    expect(progress).toEqual([]);
  });
});

describe('warm-up stop in the background (Playback lifecycle 13)', () => {
  beforeEach(() => {
    vi.stubGlobal('window', globalThis);
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('stops every scheduled note and timer of a playing run and reports one background stop', async () => {
    const progress: WarmupProgressEvent[] = [];
    const targets: string[] = [];
    const harness = createProgressHarness(twoPassWarmup);
    await harness.play(twoPassWarmup, (note) => targets.push(note), (event) => progress.push(event));
    await vi.advanceTimersByTimeAsync(scheduledStartLeadMs + 1_000);
    const targetsBeforeHidden = targets.length;
    expect(targetsBeforeHidden).toBeGreaterThan(0);

    harness.engine.stopForBackground();

    expect(progress.at(-1)).toEqual({ type: 'backgrounded' });
    expect(harness.sources.length).toBeGreaterThan(0);
    expect(harness.sources.every((node) => node.stopped && !node.connected)).toBe(true);
    expect(harness.gains.every((node) => !node.connected)).toBe(true);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(targets).toHaveLength(targetsBeforeHidden);
    expect(progress.filter((event) => event.type === 'backgrounded')).toHaveLength(1);
    expect(progress).not.toContainEqual(expect.objectContaining({ type: 'complete' }));
    expect(progress).not.toContainEqual({ type: 'interrupted' });
  });

  it('never schedules a note for a run whose audio context was still resuming when hidden', async () => {
    const progress: WarmupProgressEvent[] = [];
    const targets: string[] = [];
    const harness = createProgressHarness(twoPassWarmup);
    const releaseResume = harness.deferNextResume();

    const playing = harness.play(twoPassWarmup, (note) => targets.push(note), (event) => progress.push(event));
    await vi.advanceTimersByTimeAsync(0);
    harness.engine.stopForBackground();
    releaseResume();
    await playing;
    await vi.advanceTimersByTimeAsync(30_000);

    expect(harness.createBufferSource).not.toHaveBeenCalled();
    expect(targets).toEqual([]);
    expect(progress).toEqual([{ type: 'backgrounded' }]);
  });

  it('never schedules a note for a run still loading its samples when hidden', async () => {
    const progress: WarmupProgressEvent[] = [];
    const harness = createProgressHarness(twoPassWarmup);
    harness.forgetSamples();
    let releaseFetch: () => void = () => undefined;
    const heldFetch = new Promise<void>((resolve) => {
      releaseFetch = resolve;
    });
    vi.stubGlobal('document', { baseURI: 'http://127.0.0.1/' });
    vi.stubGlobal('fetch', vi.fn(async () => {
      await heldFetch;
      return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) };
    }));

    const playing = harness.play(twoPassWarmup, undefined, (event) => progress.push(event));
    await vi.advanceTimersByTimeAsync(0);
    harness.engine.stopForBackground();
    releaseFetch();
    await playing;
    await vi.advanceTimersByTimeAsync(30_000);

    expect(harness.createBufferSource).not.toHaveBeenCalled();
    expect(progress).toEqual([{ type: 'backgrounded' }]);
  });

  it('reports nothing without an active run: before playing, after completion, after a student stop, or when hidden twice', async () => {
    const progress: WarmupProgressEvent[] = [];
    const harness = createProgressHarness({ ...twoPassWarmup, passes: 1 });

    harness.engine.stopForBackground();
    expect(progress).toEqual([]);

    await harness.play({ ...twoPassWarmup, passes: 1 }, undefined, (event) => progress.push(event));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(progress.at(-1)).toMatchObject({ type: 'complete' });
    const eventsAfterComplete = progress.length;
    harness.engine.stopForBackground();
    expect(progress).toHaveLength(eventsAfterComplete);

    await harness.play({ ...twoPassWarmup, passes: 1 }, undefined, (event) => progress.push(event));
    harness.engine.stop();
    harness.engine.stopForBackground();
    expect(progress).toHaveLength(eventsAfterComplete);

    await harness.play({ ...twoPassWarmup, passes: 1 }, undefined, (event) => progress.push(event));
    harness.engine.stopForBackground();
    harness.engine.stopForBackground();
    expect(progress.slice(eventsAfterComplete)).toEqual([{ type: 'backgrounded' }]);
  });

  it('leaves no active run when the warm-up options are invalid, so a later background stop reports nothing', async () => {
    const progress: WarmupProgressEvent[] = [];
    const harness = createProgressHarness(twoPassWarmup);

    await expect(harness.play({ ...twoPassWarmup, bpm: 61 }, undefined, (event) => progress.push(event))).rejects.toThrow();
    harness.engine.stopForBackground();

    expect(progress).toEqual([]);
    expect(harness.createBufferSource).not.toHaveBeenCalled();
  });

  it('leaves no active run when the audio context cannot be created, so a later background stop reports nothing', async () => {
    const progress: WarmupProgressEvent[] = [];
    vi.stubGlobal('AudioContext', class {
      constructor() {
        throw new Error('audio unavailable');
      }
    });
    const engine = new WarmupAudioEngine();

    await expect(engine.play(twoPassWarmup, undefined, (event) => progress.push(event))).rejects.toThrow('audio unavailable');
    engine.stopForBackground();

    expect(progress).toEqual([]);
  });
});

// redesign-2026-11.md §6 R4 세부 결정 2: the call of the warm-up program reports when its audio really starts and ends
// (the audio clock and the output latency), so the response is judged only after the last note was heard.
describe('notes played for the warm-up program', () => {
  const notes: Array<{ midi: number; startSec: number; durationSec: number }> = [
    { midi: 50, startSec: 0, durationSec: 0.75 }, { midi: 54, startSec: 0.75, durationSec: 0.75 }, { midi: 57, startSec: 1.5, durationSec: 0.75 }
  ];
  type NotesEngine = WarmupAudioEngine & {
    playNotes(notes: ReadonlyArray<{ midi: number; startSec: number; durationSec: number }>, onProgress?: (event: WarmupProgressEvent) => void): Promise<{ startsAtMs: number; endsAtMs: number } | null>;
    preloadNotes(midis: readonly number[]): Promise<void>;
  };

  beforeEach(() => {
    vi.stubGlobal('window', globalThis);
    vi.stubGlobal('document', { baseURI: 'http://localhost/' });
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('schedules every note on the audio clock after the lead and with the sample of its pitch', async () => {
    const harness = createProgressHarness(twoPassWarmup);
    harness.context.currentTime = 2;

    await (harness.engine as NotesEngine).playNotes(notes);

    const starts = harness.createBufferSource.mock.results.map((result) => ((result.value as { start: { mock: { calls: number[][] } } }).start.mock.calls[0] ?? [Number.NaN])[0]);
    expect(starts.map((at) => Number(at.toFixed(6)))).toEqual([2.05, 2.8, 3.55]);
  });

  it('answers with the time the first note is heard and the time the last one ends, output latency included', async () => {
    vi.spyOn(performance, 'now').mockReturnValue(1_000);
    const harness = createProgressHarness(twoPassWarmup);
    harness.context.currentTime = 2;
    harness.context.outputLatency = 0.12;

    const answer = await (harness.engine as NotesEngine).playNotes(notes);

    expect(answer?.startsAtMs).toBeCloseTo(1_000 + 50 + 120, 6);
    expect(answer?.endsAtMs).toBeCloseTo(1_000 + 50 + 120 + 2_250, 6);
  });

  it('falls back to the base latency, and to none', async () => {
    vi.spyOn(performance, 'now').mockReturnValue(0);
    const harness = createProgressHarness(twoPassWarmup);
    harness.context.baseLatency = 0.01;
    expect((await (harness.engine as NotesEngine).playNotes(notes))?.startsAtMs).toBeCloseTo(60, 6);
    harness.context.baseLatency = undefined;
    expect((await (harness.engine as NotesEngine).playNotes(notes))?.startsAtMs).toBeCloseTo(50, 6);
  });

  it('answers after a slow load of the samples with the time that follows it, not the time it was asked', async () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1_000);
    const releases: Array<() => void> = [];
    const release = () => releases.forEach((entry) => entry());
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => {
      releases.push(() => resolve({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) } as unknown as Response));
    })));
    const harness = createProgressHarness(twoPassWarmup);
    harness.forgetSamples();

    const playing = (harness.engine as NotesEngine).playNotes(notes);
    await vi.advanceTimersByTimeAsync(10);
    expect(harness.createBufferSource).not.toHaveBeenCalled();
    now.mockReturnValue(3_500);
    release();
    const answer = await playing;

    expect(answer?.startsAtMs).toBeCloseTo(3_500 + 50, 6);
    expect(answer?.endsAtMs).toBeCloseTo(3_500 + 50 + 2_250, 6);
  });

  it('answers null and schedules nothing when it is stopped while the samples load', async () => {
    const releases: Array<() => void> = [];
    const release = () => releases.forEach((entry) => entry());
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => {
      releases.push(() => resolve({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) } as unknown as Response));
    })));
    const harness = createProgressHarness(twoPassWarmup);
    harness.forgetSamples();

    const playing = (harness.engine as NotesEngine).playNotes(notes);
    await vi.advanceTimersByTimeAsync(10);
    harness.engine.stop();
    release();

    await expect(playing).resolves.toBeNull();
    expect(harness.createBufferSource).not.toHaveBeenCalled();
    expect(harness.context.resume).not.toHaveBeenCalled();
  });

  it('answers with the time after a slow resume of the audio context, not the time it was asked', async () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1_000);
    const harness = createProgressHarness(twoPassWarmup);
    const releaseResume = harness.deferNextResume();

    const playing = (harness.engine as NotesEngine).playNotes(notes);
    await vi.advanceTimersByTimeAsync(0);
    now.mockReturnValue(1_400);
    releaseResume();
    const answer = await playing;

    expect(answer?.startsAtMs).toBeCloseTo(1_400 + 50, 6);
    expect(answer?.endsAtMs).toBeCloseTo(1_400 + 50 + 2_250, 6);
  });

  it('answers null and schedules nothing when it is stopped while the audio context resumes', async () => {
    const harness = createProgressHarness(twoPassWarmup);
    const releaseResume = harness.deferNextResume();

    const playing = (harness.engine as NotesEngine).playNotes(notes);
    await vi.advanceTimersByTimeAsync(0);
    harness.engine.stop();
    releaseResume();

    await expect(playing).resolves.toBeNull();
    expect(harness.createBufferSource).not.toHaveBeenCalled();
  });

  it('stops its notes on stop and reports one background stop, and a later play of a scale stops these notes', async () => {
    const progress: WarmupProgressEvent[] = [];
    const harness = createProgressHarness(twoPassWarmup);
    await (harness.engine as NotesEngine).playNotes(notes, (event) => progress.push(event));

    harness.engine.stopForBackground();
    harness.engine.stopForBackground();

    expect(progress).toEqual([{ type: 'backgrounded' }]);
    expect(harness.sources.every((node) => node.stopped)).toBe(true);

    await (harness.engine as NotesEngine).playNotes(notes);
    await harness.play(twoPassWarmup);
    expect(harness.sources.slice(3, 6).every((node) => node.stopped)).toBe(true);
  });

  it('reports a system interruption of the audio context while its notes play', async () => {
    const progress: WarmupProgressEvent[] = [];
    const harness = createProgressHarness(twoPassWarmup);
    await (harness.engine as NotesEngine).playNotes(notes, (event) => progress.push(event));

    harness.setState('suspended');

    expect(progress).toEqual([{ type: 'interrupted' }]);
  });

  it('loads the samples of the notes ahead of the first call, once', async () => {
    const fetchMock = vi.fn(async (_url: unknown) => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) }) as unknown as Response);
    vi.stubGlobal('fetch', fetchMock);
    const harness = createProgressHarness(twoPassWarmup);
    harness.forgetSamples();

    await (harness.engine as NotesEngine).preloadNotes([50, 54, 57, 51]);
    await (harness.engine as NotesEngine).preloadNotes([50, 54]);

    expect(fetchMock.mock.calls.map((call) => String(call[0]))).toEqual([expect.stringContaining('kawai-c3.mp3'), expect.stringContaining('kawai-fs3.mp3')]);
  });

  it('rejects when a sample cannot be loaded, and leaves no active run for a later background stop', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false }) as unknown as Response));
    const progress: WarmupProgressEvent[] = [];
    const harness = createProgressHarness(twoPassWarmup);
    harness.forgetSamples();

    await expect((harness.engine as NotesEngine).playNotes(notes, (event) => progress.push(event))).rejects.toThrow();
    harness.engine.stopForBackground();

    expect(progress).toEqual([]);
  });
});

// Redesign 2026-11 안내음 개정 (owner feedback 3): a guide note rings as the piano recording decays for its whole beat,
// and the app damps it only in the last 0.08 s, so it ends silent at the end of its beat as before.
describe('the piano voice of a guide note', () => {
  type Automation = { setValueAtTime: ReturnType<typeof vi.fn>; exponentialRampToValueAtTime: ReturnType<typeof vi.fn> };
  type Played = { start: number; stop: number; gain: Automation };

  beforeEach(() => {
    vi.stubGlobal('window', globalThis);
    vi.stubGlobal('document', { baseURI: 'http://localhost/' });
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** The level the app's gain gives at a time: held after a set value, exponential along a ramp to the next. */
  function gainAt(gain: Automation, time: number): number {
    const events = [
      ...gain.setValueAtTime.mock.calls.map(([value, at], order) => ({ value: Number(value), at: Number(at), ramp: false, order })),
      ...gain.exponentialRampToValueAtTime.mock.calls.map(([value, at], order) => ({ value: Number(value), at: Number(at), ramp: true, order: 1_000 + order }))
    ].sort((a, b) => a.at - b.at || a.order - b.order);
    let level = Number.NaN;
    let from = Number.NEGATIVE_INFINITY;
    for (const event of events) {
      if (event.at <= time) {
        level = event.value;
        from = event.at;
        continue;
      }
      return event.ramp ? level * (event.value / level) ** ((time - from) / (event.at - from)) : level;
    }
    return level;
  }

  /** Every note the engine scheduled: when its sound starts and stops, and the gain it set for it. */
  function playedNotes(harness: ReturnType<typeof createProgressHarness>): Played[] {
    const sources = harness.createBufferSource.mock.results.map((result) => result.value as { start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> });
    const gains = (harness.context as unknown as { createGain: ReturnType<typeof vi.fn> }).createGain.mock.results.map((result) => (result.value as { gain: Automation }).gain);
    return sources.map((source, index) => ({
      start: Number(source.start.mock.calls[0]?.[0]),
      stop: Number(source.stop.mock.calls.find((call) => call.length > 0)?.[0]),
      gain: gains[index]
    }));
  }

  function expectPianoVoice(note: Played, beatSec: number) {
    expect(note.stop - note.start).toBeCloseTo(beatSec, 6);
    // Held at its level until the damper: the recording's own decay is the piano's.
    for (const at of [note.start, note.start + 0.1, note.start + 0.3, note.stop - 0.08]) {
      expect(gainAt(note.gain, at)).toBeCloseTo(0.82, 6);
    }
    // Damped in the last 0.08 s, silent when its sound stops.
    expect(gainAt(note.gain, note.stop - 0.04)).toBeLessThan(0.82 * 0.1);
    expect(gainAt(note.gain, note.stop)).toBeLessThanOrEqual(0.001);
  }

  it('rings every note of a warm-up program key for its beat and damps it only at its end', async () => {
    const harness = createProgressHarness(twoPassWarmup);
    harness.context.currentTime = 2;
    const notes = [{ midi: 50, startSec: 0, durationSec: 0.75 }, { midi: 54, startSec: 0.75, durationSec: 0.75 }, { midi: 57, startSec: 1.5, durationSec: 0.75 }];

    await (harness.engine as WarmupAudioEngine & { playNotes(played: typeof notes): Promise<unknown> }).playNotes(notes);

    const played = playedNotes(harness);
    expect(played.map((note) => Number(note.start.toFixed(6)))).toEqual([2.05, 2.8, 3.55]);
    for (const note of played) {
      expectPianoVoice(note, 0.75);
    }
  });

  it('rings every note of a piano scale warm-up the same way', async () => {
    const harness = createProgressHarness(twoPassWarmup);
    const schedule = createWarmupSchedule(twoPassWarmup);

    await harness.play(twoPassWarmup);

    const played = playedNotes(harness);
    expect(played).toHaveLength(schedule.length);
    played.forEach((note, index) => expectPianoVoice(note, schedule[index].durationSec));
  });

  it('damps a note shorter than the damper from its start and still ends it silent', async () => {
    const harness = createProgressHarness(twoPassWarmup);

    await (harness.engine as WarmupAudioEngine & { playNotes(notes: unknown[]): Promise<unknown> }).playNotes([{ midi: 60, startSec: 0, durationSec: 0.05 }]);

    const [note] = playedNotes(harness);
    expect(gainAt(note.gain, note.start)).toBeCloseTo(0.82, 6);
    expect(gainAt(note.gain, note.stop)).toBeLessThanOrEqual(0.001);
    expect(note.stop - note.start).toBeCloseTo(0.05, 6);
  });
});
