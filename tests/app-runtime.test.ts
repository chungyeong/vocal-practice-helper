import {
  createStartPracticeHandler,
  LocalPracticeSession,
  type PracticeProgressEvent,
  type PracticeStartInput
} from '../src/app-runtime';
import { LocalAudioEngine } from '../src/audio/engine';
import { CatalogCopyError, type UiFeedbackMessageKey } from '../src/i18n/catalog';
import type { PracticeTemplate } from '../src/storage/local-store';

describe('local practice runtime', () => {
  it('creates a new local template with normalized manual reference pitches', async () => {
    const source = new File(['local source'], 'song.mp3', { type: 'audio/mpeg' });
    const saveTemplate = vi.fn(async (_template: PracticeTemplate, _blob?: Blob) => undefined);
    const startPractice = createStartPracticeHandler({
      audio: { load: vi.fn(async () => 185) },
      store: { saveTemplate },
      now: () => 100,
      createId: () => 'template-reference-new'
    });

    await startPractice({
      source,
      referencePitches: [{ timeSec: 2, midi: 60 }, { timeSec: 2, midi: 62 }]
    });

    expect(saveTemplate).toHaveBeenCalledWith(
      expect.objectContaining({ referencePitches: [{ timeSec: 2, midi: 62 }] }),
      source
    );
  });

  it('decodes a selected source locally and saves its template with the same local Blob', async () => {
    const source = new Blob(['local source'], { type: 'audio/mpeg' });
    const load = vi.fn(async () => 185);
    const saveTemplate = vi.fn(async (_template: PracticeTemplate, _blob?: Blob) => undefined);
    const startPractice = createStartPracticeHandler({
      audio: { load },
      store: { saveTemplate },
      now: () => 100,
      createId: () => 'template-1'
    });

    await startPractice(source as File);

    expect(load).toHaveBeenCalledWith(source);
    expect(saveTemplate).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'template-1',
        type: 'song',
        source: expect.objectContaining({ blobKey: 'template-1:source', durationSec: 185 })
      }),
      source
    );
  });

  it('persists a named local segment template with its key, loop, and rest settings', async () => {
    const source = new File(['local source'], 'song.mp3', { type: 'audio/mpeg' });
    const saveTemplate = vi.fn(async (_template: PracticeTemplate, _blob?: Blob) => undefined);
    const audio = {
      load: vi.fn(async () => 185),
      getWaveformPeaks: () => [0.2, 0.8, 0.4]
    };
    const startPractice = createStartPracticeHandler({
      audio,
      store: { saveTemplate },
      now: () => 100,
      createId: () => 'template-2'
    });
    const input: PracticeStartInput = {
      source,
      name: '후렴 고음 반복',
      semitoneShift: -2,
      loopCount: 5,
      restSeconds: 1.5,
      segmentStartSec: 95,
      segmentEndSec: 112
    };

    await startPractice(input);

    expect(saveTemplate).toHaveBeenCalledWith(
      expect.objectContaining({
        name: '후렴 고음 반복',
        semitoneShift: -2,
        loopCount: 5,
        restSeconds: 1.5,
        segment: { startSec: 95, endSec: 112, sourceDurationSec: 185 },
        source: expect.objectContaining({ waveformPeaks: [0.2, 0.8, 0.4] })
      }),
      source
    );
  });

  it('rejects a partial or too-short segment before saving the template', async () => {
    const source = new File(['local source'], 'song.mp3', { type: 'audio/mpeg' });
    const saveTemplate = vi.fn(async (_template: PracticeTemplate, _blob?: Blob) => undefined);
    const startPractice = createStartPracticeHandler({
      audio: { load: vi.fn(async () => 185) },
      store: { saveTemplate }
    });

    await expect(
      startPractice({ source, name: '잘못된 구간', segmentStartSec: 10, segmentEndSec: 10.2 })
    ).rejects.toThrow('연습 구간은 0.5초 이상이어야 합니다.');
    expect(saveTemplate).not.toHaveBeenCalled();
  });

  it('rejects a source longer than ten minutes before it is retained locally', async () => {
    const source = new File(['local source'], 'long-song.mp3', { type: 'audio/mpeg' });
    const saveTemplate = vi.fn(async (_template: PracticeTemplate, _blob?: Blob) => undefined);
    const startPractice = createStartPracticeHandler({
      audio: { load: vi.fn(async () => 601) },
      store: { saveTemplate }
    });

    await expect(startPractice(source)).rejects.toThrow('원곡 파일은 10분 이하만 사용할 수 있습니다.');
    expect(saveTemplate).not.toHaveBeenCalled();
  });

  it('plays each configured local loop and applies a queued key change on the next pass', async () => {
    let onEnded: (() => void) | undefined;
    const play = vi.fn(async (request: { segment: PracticeTemplate['segment']; onEnded: () => void }) => {
      onEnded = request.onEnded;
    });
    const stop = vi.fn();
    const session = new LocalPracticeSession({ play, stop });
    session.setTemplate({
      id: 'template-1',
      name: '연습',
      type: 'song',
      source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 120, sizeBytes: 1, decodeStatus: 'ready', blobKey: 'template-1:source' },
      segment: { startSec: 10, endSec: 20, sourceDurationSec: 120 },
      semitoneShift: -2,
      loopCount: 2,
      restSeconds: 0,
      createdAt: 1,
      updatedAt: 1
    });

    await session.start();
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1));
    session.changeSemitone(-4);
    expect((session as unknown as { activeSemitoneShift?: number }).activeSemitoneShift).toBe(-2);
    onEnded?.();

    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(2));
    expect(play.mock.calls[0][0]).toMatchObject({ semitoneShift: -2 });
    expect(play.mock.calls[1][0]).toMatchObject({ semitoneShift: -4 });
    expect((session as unknown as { activeSemitoneShift?: number }).activeSemitoneShift).toBe(-4);
  });

  it('applies changed repeat settings after the current pass without restarting it', async () => {
    let onEnded: (() => void) | undefined;
    const events: string[] = [];
    const play = vi.fn(async (request: { segment: PracticeTemplate['segment']; onEnded: () => void }) => {
      onEnded = request.onEnded;
    });
    const stop = vi.fn();
    const session = new LocalPracticeSession({ play, stop }, undefined, (event) => events.push(event.type));
    session.setTemplate({
      id: 'template-repeat-settings', name: '연습', type: 'song',
      source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 120, sizeBytes: 1, decodeStatus: 'ready', blobKey: 'template-repeat-settings:source' },
      segment: null, semitoneShift: 0, loopCount: 3, restSeconds: 2, createdAt: 1, updatedAt: 1
    });
    stop.mockClear();

    await session.start();
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1));

    (session as LocalPracticeSession & { updateRepeatSettings(settings: { loopCount: number; restSeconds: number }): void })
      .updateRepeatSettings({ loopCount: 2, restSeconds: 0 });
    expect(stop).not.toHaveBeenCalled();

    onEnded?.();
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(2));
    onEnded?.();

    await vi.waitFor(() => expect(events).toContain('complete'));
    expect(play).toHaveBeenCalledTimes(2);
  });

  it('returns to idle after the final pass and can start a new practice run', async () => {
    let onEnded: (() => void) | undefined;
    const play = vi.fn(async (request: { segment: PracticeTemplate['segment']; onEnded: () => void }) => {
      onEnded = request.onEnded;
    });
    const session = new LocalPracticeSession({ play, stop: vi.fn() });
    session.setTemplate({
      id: 'template-replay', name: '연습', type: 'song',
      source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 120, sizeBytes: 1, decodeStatus: 'ready', blobKey: 'template-replay:source' },
      segment: null, semitoneShift: 0, loopCount: 1, restSeconds: 0, createdAt: 1, updatedAt: 1
    });

    await session.start();
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1));
    onEnded?.();
    await vi.waitFor(() => expect(session.playbackState).toBe('idle'));

    await session.start();
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(2));
  });

  it('reports the key actually active for a pass after applying a queued change', async () => {
    let onEnded: (() => void) | undefined;
    const observedShifts: number[] = [];
    let session: LocalPracticeSession;
    session = new LocalPracticeSession(
      { play: vi.fn(async (request: { onEnded: () => void }) => { onEnded = request.onEnded; }), stop: vi.fn() },
      undefined,
      (event) => {
        if (event.type === 'play') {
          observedShifts.push(session.activeSemitoneShift);
        }
      }
    );
    session.setTemplate({
      id: 'template-active-key', name: '연습', type: 'song',
      source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 120, sizeBytes: 1, decodeStatus: 'ready', blobKey: 'template-active-key:source' },
      segment: null, semitoneShift: -2, loopCount: 2, restSeconds: 0, createdAt: 1, updatedAt: 1
    });

    await session.start();
    await vi.waitFor(() => expect(observedShifts).toEqual([-2]));
    session.changeSemitone(-4);
    onEnded?.();

    await vi.waitFor(() => expect(observedShifts).toEqual([-2, -4]));
  });

  it('stops a local session and reports a typed playback capability reason instead of display-ready prose', async () => {
    const onError = vi.fn();
    const onProgress = vi.fn();
    const failure = Object.assign(new Error('arbitrary external capability prose'), {
      reason: 'audio-worklet-unavailable'
    });
    const session = new LocalPracticeSession(
      { play: vi.fn(async () => Promise.reject(failure)), stop: vi.fn() },
      onError,
      onProgress
    );
    session.setTemplate({
      id: 'template-1',
      name: '연습',
      type: 'song',
      source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 120, sizeBytes: 1, decodeStatus: 'ready', blobKey: 'template-1:source' },
      segment: null,
      semitoneShift: -2,
      loopCount: 1,
      restSeconds: 0,
      createdAt: 1,
      updatedAt: 1
    });

    await session.start();

    await vi.waitFor(() => expect(onProgress).toHaveBeenCalledWith({
      type: 'playback-failed',
      reason: 'audio-worklet-unavailable'
    }));
    expect(session.playbackState).toBe('idle');
    expect(onError).not.toHaveBeenCalledWith('arbitrary external capability prose');
  });

  it('maps an unknown external playback rejection to a finite generic reason', async () => {
    const onError = vi.fn();
    const onProgress = vi.fn();
    const session = new LocalPracticeSession(
      { play: vi.fn(async () => Promise.reject(new Error('vendor secret 42'))), stop: vi.fn() },
      onError,
      onProgress
    );
    session.setTemplate({
      id: 'template-unknown-playback',
      name: '연습',
      type: 'song',
      source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 120, sizeBytes: 1, decodeStatus: 'ready', blobKey: 'template-unknown-playback:source' },
      segment: null,
      semitoneShift: 0,
      loopCount: 1,
      restSeconds: 0,
      createdAt: 1,
      updatedAt: 1
    });

    await session.start();

    await vi.waitFor(() => expect(onProgress).toHaveBeenCalledWith({
      type: 'playback-failed',
      reason: 'unknown'
    }));
    expect(session.playbackState).toBe('idle');
    expect(onError).not.toHaveBeenCalledWith('vendor secret 42');
  });

  it('reports a pending shifted render before the first shifted pass begins', async () => {
    const progress: string[] = [];
    const session = new LocalPracticeSession(
      { play: vi.fn(async () => undefined), stop: vi.fn() },
      undefined,
      (event) => progress.push(event.type)
    );
    session.setTemplate({
      id: 'template-preparing', name: '키 변경', type: 'song',
      source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 120, sizeBytes: 1, decodeStatus: 'ready', blobKey: 'template-preparing:source' },
      segment: null, semitoneShift: -2, loopCount: 1, restSeconds: 0, createdAt: 1, updatedAt: 1
    });

    await session.start();

    await vi.waitFor(() => expect(progress).toContain('preparing-shift'));
    await vi.waitFor(() => expect(progress).toContain('playback-started'));
  });

  it('reports local loop and rest progress so the practice screen can show the next pass', async () => {
    let onEnded: (() => void) | undefined;
    const progress: string[] = [];
    const session = new LocalPracticeSession(
      { play: vi.fn(async (request: { onEnded: () => void }) => { onEnded = request.onEnded; }), stop: vi.fn() },
      undefined,
      (event) => progress.push(event.type)
    );
    session.setTemplate({
      id: 'template-1', name: '연습', type: 'song',
      source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 120, sizeBytes: 1, decodeStatus: 'ready', blobKey: 'template-1:source' },
      segment: null, semitoneShift: 0, loopCount: 2, restSeconds: 0, createdAt: 1, updatedAt: 1
    });

    await session.start();
    onEnded?.();

    await vi.waitFor(() => expect(progress.filter((event) => event !== 'playback-started')).toEqual(['play', 'rest', 'play']));
  });

  it('pauses and resumes the active pass without starting a new loop', async () => {
    const play = vi.fn(async () => undefined);
    const pause = vi.fn(async () => undefined);
    const resume = vi.fn(async () => undefined);
    const session = new LocalPracticeSession({ play, stop: vi.fn(), pause, resume });
    session.setTemplate({
      id: 'template-pause', name: '연습', type: 'song',
      source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 120, sizeBytes: 1, decodeStatus: 'ready', blobKey: 'template-pause:source' },
      segment: null, semitoneShift: 0, loopCount: 2, restSeconds: 2, createdAt: 1, updatedAt: 1
    });

    await session.start();
    expect(session.playbackState).toBe('playing');
    await session.pause();
    expect(session.playbackState).toBe('paused');
    await session.resume();
    expect(session.playbackState).toBe('playing');

    expect(pause).toHaveBeenCalledOnce();
    expect(resume).toHaveBeenCalledOnce();
    expect(play).toHaveBeenCalledOnce();
  });

  it('promotes simultaneous queued tempo and key changes together on the next pass with a single play call', async () => {
    let onEnded: (() => void) | undefined;
    const play = vi.fn(async (request: { segment: PracticeTemplate['segment']; onEnded: () => void }) => {
      onEnded = request.onEnded;
    });
    const session = new LocalPracticeSession({ play, stop: vi.fn() });
    const tempoSession = session as LocalPracticeSession & {
      changeTempo(requestedRate: number): void;
      activeTempoRate: number;
    };
    session.setTemplate({
      id: 'template-tempo-and-key', name: '연습', type: 'song',
      source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 120, sizeBytes: 1, decodeStatus: 'ready', blobKey: 'template-tempo-and-key:source' },
      segment: { startSec: 10, endSec: 20, sourceDurationSec: 120 },
      semitoneShift: -2, loopCount: 2, restSeconds: 0, createdAt: 1, updatedAt: 1,
      tempoRate: 1
    } as PracticeTemplate);

    await session.start();
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1));
    expect(play.mock.calls[0][0]).toMatchObject({ semitoneShift: -2, tempoRate: 1 });

    tempoSession.changeTempo(0.75);
    session.changeSemitone(-4);

    expect(session.activeSemitoneShift).toBe(-2);
    expect(tempoSession.activeTempoRate).toBe(1);
    expect(play).toHaveBeenCalledTimes(1);

    onEnded?.();
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(2));
    expect(play.mock.calls[1][0]).toMatchObject({ semitoneShift: -4, tempoRate: 0.75 });
    expect(session.activeSemitoneShift).toBe(-4);
    expect(tempoSession.activeTempoRate).toBe(0.75);
  });

  // specs/slow-practice-playback.md edge cases (amended 2026-11-09) and redesign §5-1 S4a: a stop that stays in
  // Practice promotes the queued tempo to the current one, so the replay plays it; leaving Practice and coming back
  // opens the template again, which starts from its saved tempo.
  it('replays a queued tempo after a stop and starts from the saved tempo once the template is opened again', async () => {
    const play = vi.fn(async (_request: { onEnded: () => void }) => undefined);
    const session = new LocalPracticeSession({ play, stop: vi.fn() });
    const tempoSession = session as LocalPracticeSession & {
      changeTempo(requestedRate: number): void;
      activeTempoRate: number;
    };
    const template = {
      id: 'template-tempo-discard', name: '연습', type: 'song',
      source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 120, sizeBytes: 1, decodeStatus: 'ready', blobKey: 'template-tempo-discard:source' },
      segment: null, semitoneShift: 0, loopCount: 3, restSeconds: 0, createdAt: 1, updatedAt: 1,
      tempoRate: 0.9
    } as PracticeTemplate;
    session.setTemplate(template);

    await session.start();
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1));
    expect(play.mock.calls[0][0]).toMatchObject({ tempoRate: 0.9 });

    tempoSession.changeTempo(0.75);
    session.stop();

    expect(session.playbackState).toBe('idle');
    expect(tempoSession.activeTempoRate).toBe(0.75);

    await session.start();
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(2));
    expect(play.mock.calls[1][0]).toMatchObject({ tempoRate: 0.75 });

    tempoSession.changeTempo(0.5);
    session.setTemplate(template);

    expect(session.playbackState).toBe('idle');
    expect(tempoSession.activeTempoRate).toBe(0.9);

    await session.start();
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(3));
    expect(play.mock.calls[2][0]).toMatchObject({ tempoRate: 0.9 });
  });

  it('demotes a failed slow render to the original tempo and reports the control-disabling reason', async () => {
    const onError = vi.fn();
    const onProgress = vi.fn();
    const renderFailure = Object.assign(new Error('tempo render pipeline detail'), {
      reason: 'render-failed'
    });
    const play = vi
      .fn(async (_request: { onEnded: () => void }) => undefined)
      .mockRejectedValueOnce(renderFailure);
    const session = new LocalPracticeSession({ play, stop: vi.fn() }, onError, onProgress);
    const tempoSession = session as LocalPracticeSession & { activeTempoRate: number };
    session.setTemplate({
      id: 'template-tempo-demote', name: '연습', type: 'song',
      source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 120, sizeBytes: 1, decodeStatus: 'ready', blobKey: 'template-tempo-demote:source' },
      segment: null, semitoneShift: 0, loopCount: 1, restSeconds: 0, createdAt: 1, updatedAt: 1,
      tempoRate: 0.75
    } as PracticeTemplate);

    await session.start();

    await vi.waitFor(() => expect(onProgress).toHaveBeenCalledWith({
      type: 'playback-failed',
      reason: 'render-failed'
    }));
    expect(onError).toHaveBeenCalledWith('render-failed');
    expect(session.playbackState).toBe('idle');
    expect(play.mock.calls[0][0]).toMatchObject({ tempoRate: 0.75 });
    expect(tempoSession.activeTempoRate).toBe(1);

    await session.start();
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(2));
    expect(play.mock.calls[1][0]).toMatchObject({ tempoRate: 1 });
  });

  it('rejects a practice tempo outside the 0.5 to 1.0 range without touching the active rate', async () => {
    const play = vi.fn(async () => undefined);
    const session = new LocalPracticeSession({ play, stop: vi.fn() });
    const tempoSession = session as LocalPracticeSession & {
      changeTempo?: (requestedRate: number) => void;
      activeTempoRate?: number;
    };
    session.setTemplate({
      id: 'template-tempo-range', name: '연습', type: 'song',
      source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 120, sizeBytes: 1, decodeStatus: 'ready', blobKey: 'template-tempo-range:source' },
      segment: null, semitoneShift: 0, loopCount: 1, restSeconds: 0, createdAt: 1, updatedAt: 1,
      tempoRate: 1
    } as PracticeTemplate);

    expect(typeof tempoSession.changeTempo).toBe('function');
    if (!tempoSession.changeTempo) {
      return;
    }

    expect(() => tempoSession.changeTempo?.(0.45)).toThrow();
    expect(() => tempoSession.changeTempo?.(1.05)).toThrow();
    expect(tempoSession.activeTempoRate).toBe(1);

    tempoSession.changeTempo(0.5);
    expect(tempoSession.activeTempoRate).toBe(0.5);
    tempoSession.changeTempo(1);
    expect(tempoSession.activeTempoRate).toBe(1);
  });
});

type StartResult = 'started' | 'cancelled';

interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
}

function createDeferred<T>(): Deferred<T> {
  const handlers: { resolve: (value: T) => void; reject: (error: unknown) => void } = {
    resolve: () => undefined,
    reject: () => undefined
  };
  const promise = new Promise<T>((resolve, reject) => {
    handlers.resolve = resolve;
    handlers.reject = reject;
  });
  return { promise, resolve: (value) => handlers.resolve(value), reject: (error) => handlers.reject(error) };
}

function songTemplate(overrides: Partial<PracticeTemplate> = {}): PracticeTemplate {
  return {
    id: 'template-lifecycle', name: '연습', type: 'song',
    source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 30, sizeBytes: 1, decodeStatus: 'ready', blobKey: 'template-lifecycle:source' },
    segment: { startSec: 0, endSec: 10, sourceDurationSec: 30 },
    semitoneShift: 0, loopCount: 3, restSeconds: 2, createdAt: 1, updatedAt: 1,
    ...overrides
  };
}

function eventTypes(events: readonly PracticeProgressEvent[]): string[] {
  return events.map((event) => event.type);
}

function flushPromises(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function createDeferredPort() {
  const plays: Array<{ request: { onEnded: () => void }; result: Deferred<StartResult> }> = [];
  const resumes: Array<Deferred<StartResult>> = [];
  const port = {
    play: vi.fn((request: { onEnded: () => void }) => {
      const result = createDeferred<StartResult>();
      plays.push({ request, result });
      return result.promise;
    }),
    stop: vi.fn(),
    pause: vi.fn(async () => undefined),
    resume: vi.fn(() => {
      const result = createDeferred<StartResult>();
      resumes.push(result);
      return result.promise;
    })
  };
  return { port, plays, resumes };
}

function renderFailure(): Error {
  return Object.assign(new Error('render pipeline detail'), { reason: 'render-failed' });
}

interface EngineSourceNode {
  started: boolean;
  stopped: boolean;
  offsetSec: number | undefined;
  end(): void;
}

function createEngineSession(options: { template?: Partial<PracticeTemplate>; initialState?: string } = {}) {
  const sampleRate = 1_000;
  const sources: EngineSourceNode[] = [];
  const stateListeners: Array<() => void> = [];
  let currentTime = 0;
  let state = options.initialState ?? 'running';
  const setState = (next: string) => {
    if (state === next) {
      return;
    }
    state = next;
    for (const listener of [...stateListeners]) {
      listener();
    }
  };
  const createBuffer = (numberOfChannels: number, length: number, rate: number) => {
    const channels = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
    return { numberOfChannels, length, sampleRate: rate, duration: length / rate, getChannelData: (channel: number) => channels[channel] ?? new Float32Array(0) };
  };
  const context = {
    get currentTime() {
      return currentTime;
    },
    get state() {
      return state;
    },
    destination: {},
    audioWorklet: {},
    resume: vi.fn(async () => {
      setState('running');
    }),
    close: vi.fn(async () => {
      setState('closed');
    }),
    addEventListener: (type: string, listener: () => void) => {
      if (type === 'statechange') {
        stateListeners.push(listener);
      }
    },
    createBuffer,
    createBufferSource: () => {
      const endedListeners: Array<() => void> = [];
      const node = {
        buffer: null as unknown,
        connect: vi.fn(),
        disconnect: vi.fn(),
        start: (_when: number, offsetSec?: number) => {
          record.started = true;
          record.offsetSec = offsetSec;
        },
        stop: () => {
          record.stopped = true;
        },
        addEventListener: (type: string, listener: () => void) => {
          if (type === 'ended') {
            endedListeners.push(listener);
          }
        }
      };
      const record: EngineSourceNode = {
        started: false,
        stopped: false,
        offsetSec: undefined,
        end: () => {
          record.stopped = true;
          for (const listener of endedListeners) {
            listener();
          }
        }
      };
      sources.push(record);
      return node;
    }
  };
  const engine = new LocalAudioEngine();
  Object.assign(engine as unknown as Record<string, unknown>, {
    context,
    decodedSource: createBuffer(1, 30 * sampleRate, sampleRate)
  });
  const events: PracticeProgressEvent[] = [];
  const onError = vi.fn();
  const session = new LocalPracticeSession(engine, onError, (event) => events.push(event));
  session.setTemplate(songTemplate(options.template));
  return {
    session,
    context,
    events,
    onError,
    setState,
    advanceSec: (seconds: number) => {
      currentTime += seconds;
    },
    startedSources: () => sources.filter((node) => node.started),
    audibleSources: () => sources.filter((node) => node.started && !node.stopped),
    deferNextResume: () => {
      const pending = createDeferred<void>();
      context.resume.mockImplementationOnce(() => pending.promise.then(() => setState('running')));
      return pending;
    }
  };
}

describe('practice session transport commands in any order (Playback lifecycle 10)', () => {
  beforeEach(() => {
    vi.stubGlobal('window', globalThis);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('stays paused without playback-started when Pause lands while the audio context is still resuming', async () => {
    const harness = createEngineSession({ initialState: 'suspended' });
    const pendingResume = harness.deferNextResume();

    await harness.session.start();
    await harness.session.pause();
    pendingResume.resolve();
    await flushPromises();

    expect(harness.session.playbackState).toBe('paused');
    expect(eventTypes(harness.events)).not.toContain('playback-started');
    expect(harness.startedSources()).toHaveLength(0);

    await harness.session.resume();
    expect(harness.startedSources()).toHaveLength(1);
    expect(harness.startedSources()[0]?.offsetSec).toBe(0);
    expect(harness.events.at(-1)).toEqual({ type: 'playback-started', pass: 1 });
  });

  it('fails a Resume whose render rejects exactly like a failed start and resolves the resume', async () => {
    const { port, plays, resumes } = createDeferredPort();
    const events: PracticeProgressEvent[] = [];
    const onError = vi.fn();
    const session = new LocalPracticeSession(port, onError, (event) => events.push(event));
    session.setTemplate(songTemplate({ tempoRate: 0.75 }));
    await session.start();
    plays[0]?.result.resolve('started');
    await flushPromises();
    await session.pause();
    port.stop.mockClear();

    const resuming = session.resume();
    resumes[0]?.reject(renderFailure());

    await expect(resuming).resolves.toBeUndefined();
    expect(events.filter((event) => event.type === 'playback-failed')).toEqual([{ type: 'playback-failed', reason: 'render-failed' }]);
    expect(onError).toHaveBeenCalledOnce();
    expect(onError).toHaveBeenCalledWith('render-failed');
    expect(session.playbackState).toBe('idle');
    expect(port.stop).toHaveBeenCalled();
    expect(session.activeTempoRate).toBe(1);

    plays[0]?.request.onEnded();
    expect(events.at(-1)?.type).toBe('playback-failed');
    expect(port.play).toHaveBeenCalledOnce();
  });

  it('reports audio-unavailable when the audio context cannot resume on Resume', async () => {
    const harness = createEngineSession();
    await harness.session.start();
    await flushPromises();
    await harness.session.pause();
    harness.context.resume.mockRejectedValueOnce(new Error('NotAllowedError'));

    await expect(harness.session.resume()).resolves.toBeUndefined();

    expect(harness.events.filter((event) => event.type === 'playback-failed')).toEqual([{ type: 'playback-failed', reason: 'audio-unavailable' }]);
    expect(harness.onError).toHaveBeenCalledWith('audio-unavailable');
    expect(harness.session.playbackState).toBe('idle');
    expect(harness.audibleSources()).toHaveLength(0);
  });

  it('reports a single playback failure when both the paused start and the resume need the failed render', async () => {
    const { port, plays, resumes } = createDeferredPort();
    const events: PracticeProgressEvent[] = [];
    const onError = vi.fn();
    const session = new LocalPracticeSession(port, onError, (event) => events.push(event));
    session.setTemplate(songTemplate({ semitoneShift: -2 }));
    await session.start();
    await session.pause();

    const resuming = session.resume();
    resumes[0]?.reject(renderFailure());
    plays[0]?.result.reject(renderFailure());
    await resuming;
    await flushPromises();

    expect(events.filter((event) => event.type === 'playback-failed')).toHaveLength(1);
    expect(onError).toHaveBeenCalledOnce();
  });

  it.each<[string, StartResult | undefined]>([
    ['started', 'started'],
    ['without a result', undefined]
  ])('never reports playback-started for a start that resolves %s after Pause', async (_label, result) => {
    const plays: Array<Deferred<StartResult | undefined>> = [];
    const port = {
      play: vi.fn(() => {
        const started = createDeferred<StartResult | undefined>();
        plays.push(started);
        return started.promise;
      }),
      stop: vi.fn(),
      pause: vi.fn(async () => undefined),
      resume: vi.fn(async () => 'started' as const)
    };
    const events: PracticeProgressEvent[] = [];
    const session = new LocalPracticeSession(port, undefined, (event) => events.push(event));
    session.setTemplate(songTemplate());

    await session.start();
    await session.pause();
    plays[0]?.resolve(result);
    await flushPromises();

    expect(session.playbackState).toBe('paused');
    expect(eventTypes(events)).not.toContain('playback-started');
  });
});

describe('practice run identity (Playback lifecycle 11)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('ignores a start rejection from a stopped run after a new run started', async () => {
    const { port, plays } = createDeferredPort();
    const events: PracticeProgressEvent[] = [];
    const onError = vi.fn();
    const session = new LocalPracticeSession(port, onError, (event) => events.push(event));
    session.setTemplate(songTemplate({ tempoRate: 0.75 }));

    await session.start();
    session.stop();
    await session.start();
    plays[1]?.result.resolve('started');
    plays[0]?.result.reject(renderFailure());
    await flushPromises();

    expect(eventTypes(events)).not.toContain('playback-failed');
    expect(onError).not.toHaveBeenCalled();
    expect(session.playbackState).toBe('playing');
    expect(session.activeTempoRate).toBe(0.75);
    expect(events.filter((event) => event.type === 'playback-started')).toEqual([{ type: 'playback-started', pass: 1 }]);
  });

  it('never reports playback-started for a stopped run whose start resolves late', async () => {
    const { port, plays } = createDeferredPort();
    const events: PracticeProgressEvent[] = [];
    const session = new LocalPracticeSession(port, undefined, (event) => events.push(event));
    session.setTemplate(songTemplate());

    await session.start();
    session.stop();
    plays[0]?.result.resolve('started');
    await flushPromises();

    expect(eventTypes(events)).not.toContain('playback-started');
    expect(session.playbackState).toBe('idle');
  });

  it('never reports playback-started for an engine start that resolved as cancelled', async () => {
    const { port, plays } = createDeferredPort();
    const events: PracticeProgressEvent[] = [];
    const session = new LocalPracticeSession(port, undefined, (event) => events.push(event));
    session.setTemplate(songTemplate());

    await session.start();
    plays[0]?.result.resolve('cancelled');
    await flushPromises();

    expect(eventTypes(events)).not.toContain('playback-started');
  });

  it('keeps a failed second run idle when the first run start succeeds afterwards', async () => {
    const { port, plays } = createDeferredPort();
    const events: PracticeProgressEvent[] = [];
    const session = new LocalPracticeSession(port, undefined, (event) => events.push(event));
    session.setTemplate(songTemplate());

    await session.start();
    session.stop();
    await session.start();
    plays[1]?.result.reject(renderFailure());
    await flushPromises();
    plays[0]?.result.resolve('started');
    await flushPromises();

    expect(session.playbackState).toBe('idle');
    expect(eventTypes(events)).not.toContain('playback-started');
    expect(events.filter((event) => event.type === 'playback-failed')).toHaveLength(1);
  });

  it('ignores a pass end that belongs to a stopped run', async () => {
    const { port, plays } = createDeferredPort();
    const events: PracticeProgressEvent[] = [];
    const session = new LocalPracticeSession(port, undefined, (event) => events.push(event));
    session.setTemplate(songTemplate({ loopCount: 1, restSeconds: 0 }));

    await session.start();
    const staleOnEnded = plays[0]?.request.onEnded;
    session.stop();
    await session.start();
    const eventsBeforeStaleEnd = events.length;
    staleOnEnded?.();

    expect(events.slice(eventsBeforeStaleEnd)).toEqual([]);
    expect(session.playbackState).toBe('playing');
    expect(port.play).toHaveBeenCalledTimes(2);
  });

  it('ignores a resume rejection that belongs to a stopped run', async () => {
    const { port, plays, resumes } = createDeferredPort();
    const events: PracticeProgressEvent[] = [];
    const onError = vi.fn();
    const session = new LocalPracticeSession(port, onError, (event) => events.push(event));
    session.setTemplate(songTemplate());

    await session.start();
    plays[0]?.result.resolve('started');
    await flushPromises();
    await session.pause();
    const staleResume = session.resume();
    session.stop();
    await session.start();
    plays[1]?.result.resolve('started');
    resumes[0]?.reject(renderFailure());

    await expect(staleResume).resolves.toBeUndefined();
    expect(eventTypes(events)).not.toContain('playback-failed');
    expect(onError).not.toHaveBeenCalled();
    expect(session.playbackState).toBe('playing');
  });
});

// Redesign §5-1 S4a and specs/slow-practice-playback.md edge cases (amended 2026-11-09): a stop that stays in
// Practice (microphone failure, a failed background pause) promotes a key or tempo waiting for the next pass, so the
// replay starts with it; opening the template again starts from its saved key and tempo.
describe('a key or tempo waiting for the next pass across a stop', () => {
  async function playFirstPass(template: Partial<PracticeTemplate> = {}) {
    const { port, plays } = createDeferredPort();
    const onError = vi.fn();
    const session = new LocalPracticeSession(port, onError);
    session.setTemplate(songTemplate({ restSeconds: 0, ...template }));
    await session.start();
    await vi.waitFor(() => expect(plays).toHaveLength(1));
    plays[0]?.result.resolve('started');
    await flushPromises();
    return { port, plays, session, onError };
  }
  const playedAt = (plays: ReadonlyArray<{ request: unknown }>, index: number) => plays[index]?.request as { semitoneShift: number; tempoRate: number };

  it('replays a queued key after a stop', async () => {
    const { plays, session } = await playFirstPass();
    session.changeSemitone(1);
    expect(session.activeSemitoneShift).toBe(0);

    session.stop();
    expect(session.activeSemitoneShift).toBe(1);

    await session.start();
    await vi.waitFor(() => expect(plays).toHaveLength(2));
    expect(playedAt(plays, 1)).toMatchObject({ semitoneShift: 1, tempoRate: 1 });
  });

  it('replays a queued tempo after a stop', async () => {
    const { plays, session } = await playFirstPass();
    session.changeTempo(0.75);
    expect(session.activeTempoRate).toBe(1);

    session.stop();
    expect(session.activeTempoRate).toBe(0.75);

    await session.start();
    await vi.waitFor(() => expect(plays).toHaveLength(2));
    expect(playedAt(plays, 1)).toMatchObject({ semitoneShift: 0, tempoRate: 0.75 });
  });

  it('replays the playing key and tempo when the queued ones were set back to them before the stop', async () => {
    const { plays, session } = await playFirstPass({ semitoneShift: -2, tempoRate: 0.9 });
    session.changeSemitone(1);
    session.changeTempo(0.75);
    session.changeSemitone(-2);
    session.changeTempo(0.9);

    session.stop();
    await session.start();
    await vi.waitFor(() => expect(plays).toHaveLength(2));
    expect(playedAt(plays, 1)).toMatchObject({ semitoneShift: -2, tempoRate: 0.9 });
  });

  it('replays the key the next pass was rendering at when the stop came during its render', async () => {
    const { plays, session } = await playFirstPass();
    session.changeSemitone(2);
    plays[0]?.request.onEnded();
    await vi.waitFor(() => expect(plays).toHaveLength(2));
    expect(playedAt(plays, 1)).toMatchObject({ semitoneShift: 2 });

    session.stop();
    plays[1]?.result.resolve('cancelled');
    await session.start();
    await vi.waitFor(() => expect(plays).toHaveLength(3));
    expect(playedAt(plays, 2)).toMatchObject({ semitoneShift: 2 });
  });

  // main.ts stops the session when its background pause fails (Playback lifecycle 13).
  it('replays a queued key and tempo after a failed background pause stopped the paused session', async () => {
    const { port, plays, session } = await playFirstPass();
    port.pause.mockRejectedValueOnce(new Error('pause failed'));
    session.changeSemitone(1);
    session.changeTempo(0.75);

    await expect(session.pauseForBackground()).rejects.toThrow('pause failed');
    expect(session.playbackState).toBe('paused');
    session.stop();

    await session.start();
    await vi.waitFor(() => expect(plays).toHaveLength(2));
    expect(playedAt(plays, 1)).toMatchObject({ semitoneShift: 1, tempoRate: 0.75 });
  });

  it('replays a key and tempo queued during a rest after a stop in that rest', async () => {
    const { plays, session } = await playFirstPass({ restSeconds: 5 });
    plays[0]?.request.onEnded();
    await flushPromises();
    session.changeSemitone(-1);
    session.changeTempo(0.8);
    expect(plays).toHaveLength(1);

    session.stop();
    await session.start();
    await vi.waitFor(() => expect(plays).toHaveLength(2));
    expect(playedAt(plays, 1)).toMatchObject({ semitoneShift: -1, tempoRate: 0.8 });
  });

  it('keeps the promoted key and tempo through a second stop', async () => {
    const { plays, session } = await playFirstPass();
    session.changeSemitone(3);
    session.changeTempo(0.8);

    session.stop();
    session.stop();
    expect(session.activeSemitoneShift).toBe(3);
    expect(session.activeTempoRate).toBe(0.8);

    await session.start();
    await vi.waitFor(() => expect(plays).toHaveLength(2));
    expect(playedAt(plays, 1)).toMatchObject({ semitoneShift: 3, tempoRate: 0.8 });
  });

  it('starts from the saved key and tempo when the template is opened again after the stop', async () => {
    const template = songTemplate({ restSeconds: 0, semitoneShift: -1, tempoRate: 0.9 });
    const { plays, session } = await playFirstPass(template);
    session.changeSemitone(4);
    session.changeTempo(0.6);

    session.stop();
    session.setTemplate(template);
    expect(session.activeSemitoneShift).toBe(-1);
    expect(session.activeTempoRate).toBe(0.9);

    await session.start();
    await vi.waitFor(() => expect(plays).toHaveLength(2));
    expect(playedAt(plays, 1)).toMatchObject({ semitoneShift: -1, tempoRate: 0.9 });
  });

  // B8: a failed render demotes playback to the original tempo; a later stop brings no slower tempo back.
  it('keeps a render failure demotion of a promoted tempo through a later stop', async () => {
    const { plays, session, onError } = await playFirstPass({ semitoneShift: 1 });
    session.changeTempo(0.75);
    plays[0]?.request.onEnded();
    await vi.waitFor(() => expect(plays).toHaveLength(2));
    expect(playedAt(plays, 1)).toMatchObject({ semitoneShift: 1, tempoRate: 0.75 });
    plays[1]?.result.reject(renderFailure());
    await vi.waitFor(() => expect(onError).toHaveBeenCalledWith('render-failed'));
    expect(session.activeTempoRate).toBe(1);
    expect(session.activeSemitoneShift).toBe(0);

    session.stop();
    expect(session.activeTempoRate).toBe(1);
    await session.start();
    await vi.waitFor(() => expect(plays).toHaveLength(3));
    // B8: the key is demoted with the tempo.
    expect(playedAt(plays, 2)).toMatchObject({ semitoneShift: 0, tempoRate: 1 });
  });

  it('demotes a failed render to the original key and 100%, so the next play starts unshifted', async () => {
    const { port, plays } = createDeferredPort();
    const onError = vi.fn();
    const session = new LocalPracticeSession(port, onError);
    session.setTemplate(songTemplate({ restSeconds: 0, semitoneShift: 2, tempoRate: 0.8 }));
    await session.start();
    await vi.waitFor(() => expect(plays).toHaveLength(1));
    expect(playedAt(plays, 0)).toMatchObject({ semitoneShift: 2, tempoRate: 0.8 });
    plays[0]?.result.reject(renderFailure());
    await vi.waitFor(() => expect(onError).toHaveBeenCalledWith('render-failed'));

    expect(session.activeSemitoneShift).toBe(0);
    expect(session.activeTempoRate).toBe(1);
    await session.start();
    await vi.waitFor(() => expect(plays).toHaveLength(2));
    expect(playedAt(plays, 1)).toMatchObject({ semitoneShift: 0, tempoRate: 1 });
  });

  it('drops a key queued during the failed render with the demotion', async () => {
    const { port, plays } = createDeferredPort();
    const onError = vi.fn();
    const session = new LocalPracticeSession(port, onError);
    session.setTemplate(songTemplate({ restSeconds: 0, semitoneShift: 2 }));
    await session.start();
    await vi.waitFor(() => expect(plays).toHaveLength(1));
    session.changeSemitone(5);
    plays[0]?.result.reject(renderFailure());
    await vi.waitFor(() => expect(onError).toHaveBeenCalledWith('render-failed'));

    session.stop();
    expect(session.activeSemitoneShift).toBe(0);
    await session.start();
    await vi.waitFor(() => expect(plays).toHaveLength(2));
    expect(playedAt(plays, 1)).toMatchObject({ semitoneShift: 0 });
  });

  it('keeps a render failure demotion of a tempo queued during the failed render through a later stop', async () => {
    const { port, plays } = createDeferredPort();
    const onError = vi.fn();
    const session = new LocalPracticeSession(port, onError);
    session.setTemplate(songTemplate({ restSeconds: 0, tempoRate: 0.9 }));
    await session.start();
    await vi.waitFor(() => expect(plays).toHaveLength(1));
    session.changeTempo(0.6);
    plays[0]?.result.reject(renderFailure());
    await vi.waitFor(() => expect(onError).toHaveBeenCalledWith('render-failed'));

    session.stop();
    expect(session.activeTempoRate).toBe(1);
    await session.start();
    await vi.waitFor(() => expect(plays).toHaveLength(2));
    expect(playedAt(plays, 1)).toMatchObject({ tempoRate: 1 });
  });
});

describe('practice session system interruption (Playback lifecycle 12)', () => {
  beforeEach(() => {
    vi.stubGlobal('window', globalThis);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('pauses a playing session on a system interruption and reports playback-interrupted instead of paused', async () => {
    const harness = createEngineSession();
    await harness.session.start();
    await flushPromises();
    harness.advanceSec(4);

    harness.setState('suspended');

    expect(harness.session.playbackState).toBe('paused');
    expect(harness.events.at(-1)).toEqual({ type: 'playback-interrupted' });
    expect(eventTypes(harness.events)).not.toContain('paused');
    expect(harness.audibleSources()).toHaveLength(0);

    harness.setState('running');
    await flushPromises();
    expect(harness.audibleSources()).toHaveLength(0);
    expect(harness.session.playbackState).toBe('paused');

    await harness.session.resume();
    expect(harness.audibleSources()).toHaveLength(1);
    expect(harness.audibleSources()[0]?.offsetSec).toBeCloseTo(4);
    expect(harness.events.at(-1)).toEqual({ type: 'playback-started', pass: 1 });
  });

  it('freezes the remaining rest on a system interruption during rest and continues it on Resume', async () => {
    vi.useFakeTimers();
    const harness = createEngineSession({ template: { loopCount: 2, restSeconds: 2 } });
    await harness.session.start();
    await vi.advanceTimersByTimeAsync(0);
    harness.audibleSources()[0]?.end();
    expect(eventTypes(harness.events)).toContain('rest');
    await vi.advanceTimersByTimeAsync(500);

    harness.setState('suspended');

    expect(harness.session.playbackState).toBe('paused');
    expect(harness.events.at(-1)).toEqual({ type: 'playback-interrupted' });
    harness.setState('running');
    await vi.advanceTimersByTimeAsync(5_000);
    expect(harness.events.filter((event) => event.type === 'play')).toHaveLength(1);

    await harness.session.resume();
    expect(harness.events.at(-1)).toEqual({ type: 'rest-resumed', nextPass: 2 });
    await vi.advanceTimersByTimeAsync(1_400);
    expect(harness.events.filter((event) => event.type === 'play')).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(200);
    expect(harness.events.filter((event) => event.type === 'play')).toEqual([{ type: 'play', pass: 1 }, { type: 'play', pass: 2 }]);
  });

  it('pauses a session whose resume is still starting when the system interrupts the context', async () => {
    const harness = createEngineSession();
    await harness.session.start();
    await flushPromises();
    await harness.session.pause();
    const pendingResume = harness.deferNextResume();

    const resuming = harness.session.resume();
    harness.setState('suspended');
    pendingResume.resolve();
    await resuming;
    await flushPromises();

    expect(harness.session.playbackState).toBe('paused');
    expect(harness.audibleSources()).toHaveLength(0);
    expect(harness.events.at(-1)).toEqual({ type: 'playback-interrupted' });
  });

  it('ignores a system interruption while idle or already paused by the student', async () => {
    const harness = createEngineSession();
    await harness.session.start();
    await flushPromises();
    harness.session.stop();
    const eventsWhileIdle = harness.events.length;

    harness.setState('suspended');
    harness.setState('running');
    expect(harness.events.slice(eventsWhileIdle)).toEqual([]);
    expect(harness.session.playbackState).toBe('idle');

    await harness.session.start();
    await flushPromises();
    await harness.session.pause();
    const eventsWhilePaused = harness.events.length;
    harness.setState('suspended');

    expect(harness.events.slice(eventsWhilePaused)).toEqual([]);
    expect(harness.session.playbackState).toBe('paused');
    expect(eventTypes(harness.events)).toContain('paused');
    expect(eventTypes(harness.events)).not.toContain('playback-interrupted');
  });
});

describe('student guidance from the runtime is keyed catalog copy (Failure visibility 1)', () => {
  // A module without a locale throws the feedback key; the app shows it in the current locale.
  function oversized(): File {
    const source = new File(['local source'], 'oversized.mp3', { type: 'audio/mpeg' });
    Object.defineProperty(source, 'size', { value: 50 * 1024 * 1024 + 1 });
    return source;
  }

  function startHandler(durationSec = 120) {
    return createStartPracticeHandler({ audio: { load: vi.fn(async () => durationSec) }, store: { saveTemplate: vi.fn(async () => undefined) } });
  }

  const song = () => new File(['local source'], 'song.mp3', { type: 'audio/mpeg' });

  const RUNTIME_GUIDANCE: ReadonlyArray<readonly [string, UiFeedbackMessageKey, () => Promise<unknown>]> = [
    ['starting with a source over 50 MB', 'source-too-large', () => startHandler()(oversized())],
    ['starting with a source over ten minutes', 'source-too-long', () => startHandler(601)(song())],
    ['starting with only a segment start', 'segment-times-required', () => startHandler()({ source: song(), segmentStartSec: 10, segmentEndSec: null })],
    ['starting with a segment past the source end', 'segment-outside-source', () => startHandler()({ source: song(), segmentStartSec: 10, segmentEndSec: 130 })],
    ['starting with a segment under 0.5 s', 'segment-too-short', () => startHandler()({ source: song(), segmentStartSec: 10, segmentEndSec: 10.2 })]
  ];

  it.each(RUNTIME_GUIDANCE)('rejects %s with the %s key', async (_name, key, run) => {
    const failure = await run().catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(CatalogCopyError);
    expect((failure as CatalogCopyError).key).toBe(key);
  });

});

describe('a range moved without playing right there waits for the next pass (take recording, a revert; Practice range fine-tune 3)', () => {
  const ORIGINAL = { startSec: 10, endSec: 20, sourceDurationSec: 120 };
  const MOVED = { startSec: 10, endSec: 19.9, sourceDurationSec: 120 };

  function rangeSession(overrides: Partial<PracticeTemplate> = {}) {
    let onEnded: (() => void) | undefined;
    const play = vi.fn(async (request: { segment: PracticeTemplate['segment']; onEnded: () => void }) => {
      onEnded = request.onEnded;
    });
    const stop = vi.fn();
    const pause = vi.fn(async () => undefined);
    const resume = vi.fn(async () => undefined);
    const events: PracticeProgressEvent[] = [];
    const session = new LocalPracticeSession({ play, stop, pause, resume }, undefined, (event) => events.push(event));
    session.setTemplate({
      id: 'template-range', name: 'Chorus', type: 'song',
      source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 120, sizeBytes: 1, decodeStatus: 'ready', blobKey: 'template-range:source' },
      segment: ORIGINAL, semitoneShift: 0, loopCount: 3, restSeconds: 0, createdAt: 1, updatedAt: 1,
      ...overrides
    });
    return {
      session,
      play,
      stop,
      resume,
      events,
      endPass: () => onEnded?.(),
      segments: () => play.mock.calls.map(([request]) => request.segment)
    };
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps the playing pass on its range and plays the moved range from the next pass, without a stop or an extra play', async () => {
    const harness = rangeSession();
    await harness.session.start();
    await vi.waitFor(() => expect(harness.play).toHaveBeenCalledTimes(1));
    harness.stop.mockClear();

    harness.session.updateSegment(MOVED);

    expect(harness.play).toHaveBeenCalledTimes(1);
    expect(harness.stop).not.toHaveBeenCalled();
    expect(harness.session.playbackState).toBe('playing');
    harness.endPass();
    await vi.waitFor(() => expect(harness.play).toHaveBeenCalledTimes(2));
    harness.endPass();
    await vi.waitFor(() => expect(harness.play).toHaveBeenCalledTimes(3));
    expect(harness.segments()).toEqual([ORIGINAL, MOVED, MOVED]);
  });

  it('keeps a paused pass on its range through Resume and plays the moved range from the next pass', async () => {
    const harness = rangeSession();
    await harness.session.start();
    await vi.waitFor(() => expect(harness.play).toHaveBeenCalledTimes(1));
    await harness.session.pause();

    harness.session.updateSegment(MOVED);
    await harness.session.resume();

    expect(harness.resume).toHaveBeenCalledOnce();
    expect(harness.play).toHaveBeenCalledTimes(1);
    harness.endPass();
    await vi.waitFor(() => expect(harness.play).toHaveBeenCalledTimes(2));
    expect(harness.segments()).toEqual([ORIGINAL, MOVED]);
  });

  it('plays the moved range after a rest that was paused when the range moved', async () => {
    vi.useFakeTimers();
    const harness = rangeSession({ restSeconds: 2 });
    await harness.session.start();
    await vi.advanceTimersByTimeAsync(0);
    harness.endPass();
    expect(harness.events.map((event) => event.type)).toContain('rest');
    await harness.session.pause();

    harness.session.updateSegment(MOVED);
    await harness.session.resume();
    await vi.advanceTimersByTimeAsync(2_100);

    expect(harness.segments()).toEqual([ORIGINAL, MOVED]);
  });

  it('starts a stopped session on the moved range', async () => {
    const harness = rangeSession();
    await harness.session.start();
    await vi.waitFor(() => expect(harness.play).toHaveBeenCalledTimes(1));
    harness.session.stop();

    harness.session.updateSegment(MOVED);
    await harness.session.start();

    await vi.waitFor(() => expect(harness.play).toHaveBeenCalledTimes(2));
    expect(harness.segments()).toEqual([ORIGINAL, MOVED]);
  });

  it('plays the whole source after a move back to it, and the saved range without a move', async () => {
    const moved = rangeSession();
    moved.session.updateSegment(null);
    await moved.session.start();
    await vi.waitFor(() => expect(moved.play).toHaveBeenCalledTimes(1));
    expect(moved.segments()).toEqual([null]);

    const unmoved = rangeSession();
    await unmoved.session.start();
    await vi.waitFor(() => expect(unmoved.play).toHaveBeenCalledTimes(1));
    expect(unmoved.segments()).toEqual([ORIGINAL]);
  });

  it('keeps the moved range when the repeat settings change afterwards', async () => {
    const harness = rangeSession();
    harness.session.updateSegment(MOVED);
    harness.session.updateRepeatSettings({ loopCount: 2, restSeconds: 0 });
    await harness.session.start();

    await vi.waitFor(() => expect(harness.play).toHaveBeenCalledTimes(1));
    expect(harness.segments()).toEqual([MOVED]);
  });
});

describe('a moved practice range plays right there (redesign 2026-11, a move plays at once)', () => {
  const ORIGINAL = { startSec: 10, endSec: 20, sourceDurationSec: 120 };
  const START_MOVED = { startSec: 12, endSec: 20, sourceDurationSec: 120 };
  const END_MOVED = { startSec: 10, endSec: 18, sourceDurationSec: 120 };
  const BOTH_MOVED = { startSec: 11, endSec: 17, sourceDurationSec: 120 };

  function moveSession(overrides: Partial<PracticeTemplate> = {}) {
    const ends: Array<() => void> = [];
    const starts: Array<(result: 'started' | 'cancelled') => void> = [];
    const play = vi.fn((request: { segment: PracticeTemplate['segment']; startSec?: number; onEnded: () => void }) => {
      ends.push(request.onEnded);
      return new Promise<'started' | 'cancelled'>((resolve) => starts.push(resolve));
    });
    const stop = vi.fn();
    const pause = vi.fn(async () => undefined);
    const resume = vi.fn(async () => undefined);
    const events: PracticeProgressEvent[] = [];
    const session = new LocalPracticeSession({ play, stop, pause, resume }, undefined, (event) => events.push(event));
    session.setTemplate({
      id: 'template-move', name: 'Chorus', type: 'song',
      source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 120, sizeBytes: 1, decodeStatus: 'ready', blobKey: 'template-move:source' },
      segment: ORIGINAL, semitoneShift: 0, loopCount: 3, restSeconds: 0, createdAt: 1, updatedAt: 1,
      ...overrides
    });
    return {
      session, play, stop, pause, resume, events, starts,
      endPass: (index = ends.length - 1) => ends[index]?.(),
      plays: () => play.mock.calls.map(([request]) => ({ segment: request.segment, startSec: request.startSec })),
      playEvents: () => events.filter((event) => event.type === 'play').map((event) => (event as { pass: number }).pass)
    };
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  it('plays the pass again from the new A with the same pass number, the replaced pass never ending anything', async () => {
    const harness = moveSession();
    await harness.session.start();
    harness.stop.mockClear();

    const played = await harness.session.moveRange(START_MOVED);

    expect(played).toBe(true);
    expect(harness.stop).toHaveBeenCalled();
    expect(harness.plays()).toEqual([{ segment: ORIGINAL, startSec: undefined }, { segment: START_MOVED, startSec: 12 }]);
    expect(harness.playEvents()).toEqual([1, 1]);
    expect(harness.session.activePassSegment).toEqual(START_MOVED);
    expect(harness.session.playbackState).toBe('playing');
    // The pass that was replaced reports its end late: it changes nothing.
    harness.endPass(0);
    expect(harness.play).toHaveBeenCalledTimes(2);
    // The new pass ends normally: the next pass plays from A.
    harness.endPass(1);
    expect(harness.plays()[2]).toEqual({ segment: START_MOVED, startSec: undefined });
    expect(harness.playEvents()).toEqual([1, 1, 2]);
  });

  it('plays from the new A when both edges moved', async () => {
    const harness = moveSession();
    await harness.session.start();

    await harness.session.moveRange(BOTH_MOVED);

    expect(harness.plays()[1]).toEqual({ segment: BOTH_MOVED, startSec: 11 });
  });

  it('plays from five seconds before the new B when only B moved, not from A', async () => {
    const harness = moveSession();
    await harness.session.start();

    await harness.session.moveRange(END_MOVED);

    expect(harness.plays()[1]).toEqual({ segment: END_MOVED, startSec: 13 });
  });

  it('plays from A when only B moved and the range is shorter than five seconds', async () => {
    const harness = moveSession({ segment: { startSec: 10, endSec: 13, sourceDurationSec: 120 } });
    await harness.session.start();

    await harness.session.moveRange({ startSec: 10, endSec: 12, sourceDurationSec: 120 });

    expect(harness.plays()[1]).toEqual({ segment: { startSec: 10, endSec: 12, sourceDurationSec: 120 }, startSec: 10 });
  });

  it('counts the whole source as the range of a song without one', async () => {
    const whole = moveSession({ segment: null });
    await whole.session.start();
    await whole.session.moveRange({ startSec: 10, endSec: 120, sourceDurationSec: 120 });
    expect(whole.plays()[1]?.startSec).toBe(10);

    const toWhole = moveSession();
    await toWhole.session.start();
    await toWhole.session.moveRange(null);
    expect(toWhole.plays()[1]).toEqual({ segment: null, startSec: 0 });

    // A song whose length was not known when it opened keeps 0 in its template: the range carries the length.
    const unknownLength = moveSession({ segment: { startSec: 0, endSec: 100, sourceDurationSec: 120 }, source: { kind: 'youtube', videoId: 'abc', title: 'Song', durationSec: 0, blobKey: null } });
    await unknownLength.session.start();
    await unknownLength.session.moveRange(null);
    expect(unknownLength.plays()[1]).toEqual({ segment: null, startSec: 115 });
    const wholeToEnd = moveSession({ segment: null, source: { kind: 'youtube', videoId: 'abc', title: 'Song', durationSec: 0, blobKey: null } });
    await wholeToEnd.session.start();
    await wholeToEnd.session.moveRange({ startSec: 0, endSec: 90, sourceDurationSec: 120 });
    expect(wholeToEnd.plays()[1]?.startSec).toBe(85);
  });

  it('plays from A, not five seconds before B, when the record mode is on, so the take of the pass is whole', async () => {
    const harness = moveSession();
    harness.session.setResumeRestartsPass(() => true);
    await harness.session.start();

    await harness.session.moveRange(END_MOVED);

    expect(harness.plays()[1]).toEqual({ segment: END_MOVED, startSec: 10 });
    const stopped = moveSession();
    stopped.session.setResumeRestartsPass(() => true);
    await stopped.session.moveRange(END_MOVED);
    expect(stopped.plays()).toEqual([{ segment: END_MOVED, startSec: 10 }]);
  });

  it('measures a move against the range the session holds, which is the range shown, a temporary one included', async () => {
    // A temporary range [13, 15] is shown and held; picking [10, 30] moves A.
    const temporary = { startSec: 13, endSec: 15, sourceDurationSec: 120 };
    const picked = moveSession();
    await picked.session.start();
    picked.session.updateSegment(temporary);
    await picked.session.moveRange({ startSec: 10, endSec: 30, sourceDurationSec: 120 });
    expect(picked.plays()[1]).toEqual({ segment: { startSec: 10, endSec: 30, sourceDurationSec: 120 }, startSec: 10 });

    // The shown range becomes the stored one: nothing moved, nothing plays again.
    const same = moveSession({ segment: temporary });
    await same.session.start();
    expect(await same.session.moveRange({ ...temporary })).toBe(false);
    expect(same.play).toHaveBeenCalledTimes(1);
    const idle = moveSession({ segment: temporary });
    expect(await idle.session.moveRange({ ...temporary })).toBe(false);
    expect(idle.session.playbackState).toBe('idle');
  });

  it('plays nothing again for a range equal to the current one', async () => {
    const harness = moveSession();
    await harness.session.start();

    const played = await harness.session.moveRange({ ...ORIGINAL });

    expect(played).toBe(false);
    expect(harness.play).toHaveBeenCalledTimes(1);
  });

  it('ends a rest and plays the next pass from the moved point at once', async () => {
    vi.useFakeTimers();
    const harness = moveSession({ restSeconds: 5 });
    await harness.session.start();
    harness.endPass();
    expect(harness.events.map((event) => event.type)).toContain('rest');
    expect(harness.play).toHaveBeenCalledTimes(1);

    await harness.session.moveRange(START_MOVED);

    expect(harness.plays()[1]).toEqual({ segment: START_MOVED, startSec: 12 });
    expect(harness.playEvents()).toEqual([1, 2]);
    // The cancelled rest does not play a third pass when its time comes.
    await vi.advanceTimersByTimeAsync(6_000);
    expect(harness.play).toHaveBeenCalledTimes(2);
  });

  it('plays a paused pass again from the moved point instead of resuming it', async () => {
    const harness = moveSession();
    await harness.session.start();
    await harness.session.pause();

    await harness.session.moveRange(START_MOVED);

    expect(harness.session.playbackState).toBe('playing');
    expect(harness.resume).not.toHaveBeenCalled();
    expect(harness.plays()[1]).toEqual({ segment: START_MOVED, startSec: 12 });
    expect(harness.playEvents()).toEqual([1, 1]);
  });

  it('ends a paused rest and plays the next pass from the moved point', async () => {
    vi.useFakeTimers();
    const harness = moveSession({ restSeconds: 5 });
    await harness.session.start();
    harness.endPass();
    await harness.session.pause();

    await harness.session.moveRange(START_MOVED);

    expect(harness.session.playbackState).toBe('playing');
    expect(harness.plays()[1]).toEqual({ segment: START_MOVED, startSec: 12 });
    expect(harness.playEvents()).toEqual([1, 2]);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(harness.play).toHaveBeenCalledTimes(2);
  });

  it('starts pass 1 of a new run when stopped, before and after a run', async () => {
    const fresh = moveSession();
    await fresh.session.moveRange(END_MOVED);
    expect(fresh.session.playbackState).toBe('playing');
    expect(fresh.plays()).toEqual([{ segment: END_MOVED, startSec: 13 }]);
    expect(fresh.playEvents()).toEqual([1]);

    const stopped = moveSession();
    await stopped.session.start();
    stopped.endPass();
    stopped.endPass();
    stopped.endPass();
    expect(stopped.session.playbackState).toBe('idle');
    await stopped.session.moveRange(START_MOVED);
    expect(stopped.plays().at(-1)).toEqual({ segment: START_MOVED, startSec: 12 });
    expect(stopped.playEvents().at(-1)).toBe(1);
  });

  it('plays the passes after the moved one from A', async () => {
    const harness = moveSession();
    await harness.session.moveRange(END_MOVED);

    harness.endPass();

    expect(harness.plays()).toEqual([{ segment: END_MOVED, startSec: 13 }, { segment: END_MOVED, startSec: undefined }]);
  });

  it('ignores the start report of a pass that a move replaced', async () => {
    const harness = moveSession();
    await harness.session.start();

    await harness.session.moveRange(START_MOVED);
    harness.starts[0]?.('started');
    await flushPromises();
    expect(harness.events.filter((event) => event.type === 'playback-started')).toEqual([]);

    harness.starts[1]?.('started');
    await flushPromises();
    expect(harness.events.filter((event) => event.type === 'playback-started')).toEqual([{ type: 'playback-started', pass: 1 }]);
  });

  it('moves the range without playing when asked only to update it', async () => {
    const harness = moveSession();
    await harness.session.start();

    harness.session.updateSegment(START_MOVED);

    expect(harness.play).toHaveBeenCalledTimes(1);
    harness.endPass();
    expect(harness.plays()[1]).toEqual({ segment: START_MOVED, startSec: undefined });
  });
});

describe('the range of the pass playing now (R3-1)', () => {
  const ORIGINAL = { startSec: 10, endSec: 20, sourceDurationSec: 120 };
  const MOVED = { startSec: 12, endSec: 19.9, sourceDurationSec: 120 };

  function passSession(segment: PracticeTemplate['segment'] = ORIGINAL) {
    let onEnded: (() => void) | undefined;
    const seen: Array<{ type: string; segment: PracticeTemplate['segment'] | undefined }> = [];
    const play = vi.fn(async (request: { segment: PracticeTemplate['segment']; onEnded: () => void }) => {
      onEnded = request.onEnded;
    });
    const stop = vi.fn();
    const session: LocalPracticeSession = new LocalPracticeSession(
      { play, stop, pause: async () => undefined, resume: async () => undefined },
      undefined,
      (event) => {
        if (event.type === 'play' || event.type === 'playback-started' || event.type === 'rest' || event.type === 'complete') {
          seen.push({ type: event.type, segment: session.activePassSegment });
        }
      }
    );
    session.setTemplate({
      id: 'template-pass', name: 'Chorus', type: 'song',
      source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 120, sizeBytes: 1, decodeStatus: 'ready', blobKey: 'template-pass:source' },
      segment, semitoneShift: 0, loopCount: 2, restSeconds: 0, createdAt: 1, updatedAt: 1
    });
    return { session, play, seen, endPass: () => onEnded?.() };
  }

  it('is the range of the pass already when the pass is announced, before it is heard', async () => {
    const harness = passSession();

    await harness.session.start();

    expect(harness.seen[0]).toEqual({ type: 'play', segment: ORIGINAL });
    expect(harness.session.activePassSegment).toEqual(ORIGINAL);
  });

  it('keeps the range of the playing pass when the range moves in the middle of it, and takes the moved range with the next pass', async () => {
    const harness = passSession();
    await harness.session.start();
    await vi.waitFor(() => expect(harness.play).toHaveBeenCalledTimes(1));

    harness.session.updateSegment(MOVED);
    expect(harness.session.activePassSegment).toEqual(ORIGINAL);
    harness.endPass();
    await vi.waitFor(() => expect(harness.play).toHaveBeenCalledTimes(2));

    expect(harness.seen.filter((entry) => entry.type === 'play').map((entry) => entry.segment)).toEqual([ORIGINAL, MOVED]);
    expect(harness.session.activePassSegment).toEqual(MOVED);
    expect(harness.play.mock.calls.map(([request]) => request.segment)).toEqual([ORIGINAL, MOVED]);
  });

  it('is null for a song practised over its whole source', async () => {
    const harness = passSession(null);

    await harness.session.start();

    expect(harness.seen[0]).toEqual({ type: 'play', segment: null });
  });

  it('is null when no run is playing: before the first pass and after the run ends', async () => {
    const harness = passSession();
    expect(harness.session.activePassSegment).toBeNull();

    await harness.session.start();
    await vi.waitFor(() => expect(harness.play).toHaveBeenCalledTimes(1));
    harness.endPass();
    await vi.waitFor(() => expect(harness.play).toHaveBeenCalledTimes(2));
    harness.endPass();

    expect(harness.seen.at(-1)).toEqual({ type: 'complete', segment: ORIGINAL });
    expect(harness.session.activePassSegment).toBeNull();
  });

  it('is null after the run is stopped', async () => {
    const harness = passSession();
    await harness.session.start();

    harness.session.stop();

    expect(harness.session.activePassSegment).toBeNull();
  });
});

describe('practice session pause in the background (Playback lifecycle 13)', () => {
  beforeEach(() => {
    vi.stubGlobal('window', globalThis);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('pauses a playing pass at its offset, reports only playback-backgrounded, and resumes there without a new pass', async () => {
    const harness = createEngineSession();
    await harness.session.start();
    await flushPromises();
    harness.advanceSec(4);

    await harness.session.pauseForBackground();

    expect(harness.session.playbackState).toBe('paused');
    expect(harness.events).toEqual([{ type: 'play', pass: 1 }, { type: 'playback-started', pass: 1 }, { type: 'playback-backgrounded' }]);
    expect(harness.audibleSources()).toHaveLength(0);
    await flushPromises();
    expect(harness.audibleSources()).toHaveLength(0);

    await harness.session.resume();
    expect(harness.audibleSources()).toHaveLength(1);
    expect(harness.audibleSources()[0]?.offsetSec).toBeCloseTo(4);
    expect(harness.events.filter((event) => event.type === 'play')).toHaveLength(1);
    expect(harness.events.at(-1)).toEqual({ type: 'playback-started', pass: 1 });
  });

  it('freezes the remaining rest when hidden during rest and continues it only on Resume', async () => {
    vi.useFakeTimers();
    const harness = createEngineSession({ template: { loopCount: 2, restSeconds: 2 } });
    await harness.session.start();
    await vi.advanceTimersByTimeAsync(0);
    harness.audibleSources()[0]?.end();
    await vi.advanceTimersByTimeAsync(500);

    await harness.session.pauseForBackground();

    expect(harness.session.playbackState).toBe('paused');
    expect(harness.events.at(-1)).toEqual({ type: 'playback-backgrounded' });
    expect(eventTypes(harness.events)).not.toContain('paused');
    await vi.advanceTimersByTimeAsync(5_000);
    expect(harness.events.filter((event) => event.type === 'play')).toHaveLength(1);
    expect(harness.events.at(-1)).toEqual({ type: 'playback-backgrounded' });

    await harness.session.resume();
    expect(harness.events.at(-1)).toEqual({ type: 'rest-resumed', nextPass: 2 });
    await vi.advanceTimersByTimeAsync(1_400);
    expect(harness.events.filter((event) => event.type === 'play')).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(200);
    expect(harness.events.filter((event) => event.type === 'play')).toEqual([{ type: 'play', pass: 1 }, { type: 'play', pass: 2 }]);
  });

  it('settles a start whose audio context is still resuming as paused, silent after it resumes, even when hidden twice', async () => {
    const harness = createEngineSession({ initialState: 'suspended' });
    const pendingResume = harness.deferNextResume();

    await harness.session.start();
    await harness.session.pauseForBackground();
    await harness.session.pauseForBackground();
    pendingResume.resolve();
    await flushPromises();

    expect(harness.session.playbackState).toBe('paused');
    expect(harness.startedSources()).toHaveLength(0);
    expect(harness.events).toEqual([{ type: 'play', pass: 1 }, { type: 'playback-backgrounded' }]);

    await harness.session.resume();
    expect(harness.startedSources()).toHaveLength(1);
    expect(harness.startedSources()[0]?.offsetSec).toBe(0);
  });

  it('never reports a start whose render resolves after the document was hidden', async () => {
    const { port, plays } = createDeferredPort();
    const events: PracticeProgressEvent[] = [];
    const session = new LocalPracticeSession(port, undefined, (event) => events.push(event));
    session.setTemplate(songTemplate({ semitoneShift: -2 }));

    await session.start();
    await session.pauseForBackground();
    plays[0]?.result.resolve('started');
    await flushPromises();

    expect(session.playbackState).toBe('paused');
    expect(port.pause).toHaveBeenCalledOnce();
    expect(eventTypes(events)).toEqual(['play', 'preparing-shift', 'playback-backgrounded']);
  });

  it('settles a Resume still waiting for its audio as paused and silent when the document is hidden', async () => {
    const harness = createEngineSession();
    await harness.session.start();
    await flushPromises();
    await harness.session.pause();
    const pendingResume = harness.deferNextResume();

    const resuming = harness.session.resume();
    await harness.session.pauseForBackground();
    pendingResume.resolve();
    await resuming;
    await flushPromises();

    expect(harness.session.playbackState).toBe('paused');
    expect(harness.audibleSources()).toHaveLength(0);
    expect(harness.events.at(-1)).toEqual({ type: 'playback-backgrounded' });
    expect(eventTypes(harness.events)).not.toContain('playback-interrupted');
  });

  it('changes nothing and calls no audio when idle or already paused by the student', async () => {
    const { port, plays } = createDeferredPort();
    const events: PracticeProgressEvent[] = [];
    const session = new LocalPracticeSession(port, undefined, (event) => events.push(event));
    session.setTemplate(songTemplate());
    port.stop.mockClear();

    await session.pauseForBackground();
    expect(events).toEqual([]);
    expect(session.playbackState).toBe('idle');
    expect(port.pause).not.toHaveBeenCalled();
    expect(port.stop).not.toHaveBeenCalled();

    await session.start();
    plays[0]?.result.resolve('started');
    await flushPromises();
    await session.pause();
    const eventsWhilePaused = events.length;
    await session.pauseForBackground();

    expect(events.slice(eventsWhilePaused)).toEqual([]);
    expect(events.at(-1)).toEqual({ type: 'paused' });
    expect(port.pause).toHaveBeenCalledOnce();
    expect(session.playbackState).toBe('paused');
  });

  it('ignores a system interruption that follows a background pause', async () => {
    const harness = createEngineSession();
    await harness.session.start();
    await flushPromises();
    await harness.session.pauseForBackground();
    const eventsAfterBackground = harness.events.length;

    harness.setState('suspended');
    harness.setState('running');
    await flushPromises();

    expect(harness.events.slice(eventsAfterBackground)).toEqual([]);
    expect(harness.audibleSources()).toHaveLength(0);
    expect(harness.session.playbackState).toBe('paused');
  });

  it('keeps the interruption of a system interruption that arrived first and reports no background pause', async () => {
    const harness = createEngineSession();
    await harness.session.start();
    await flushPromises();
    harness.setState('suspended');
    expect(harness.events.at(-1)).toEqual({ type: 'playback-interrupted' });
    const eventsAfterInterruption = harness.events.length;

    await harness.session.pauseForBackground();

    expect(harness.events.slice(eventsAfterInterruption)).toEqual([]);
    expect(harness.session.playbackState).toBe('paused');
  });

  it('reports a later student Pause as paused after a background pause was resumed', async () => {
    const harness = createEngineSession();
    await harness.session.start();
    await flushPromises();
    await harness.session.pauseForBackground();
    await harness.session.resume();
    const eventsAfterResume = harness.events.length;

    await harness.session.pause();

    expect(harness.events.slice(eventsAfterResume)).toEqual([{ type: 'paused' }]);
    expect(harness.session.playbackState).toBe('paused');
  });
});

// redesign-2026-11.md §6 "R3-1 개정: 녹음 모드": with the record mode on, a pass in its middle starts again from A, when
// the mode is turned on while it plays and when it is played again after a pause.
describe('playing the current pass again from A (record mode)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function restartingSession(restSeconds = 2) {
    const ends: Array<() => void> = [];
    const starts: Array<Deferred<void>> = [];
    const play = vi.fn((request: { onEnded: () => void; semitoneShift: number; segment: unknown }) => {
      ends.push(request.onEnded);
      const started = createDeferred<void>();
      starts.push(started);
      return started.promise;
    });
    const stop = vi.fn();
    const resume = vi.fn(async () => undefined);
    const events: PracticeProgressEvent[] = [];
    const session = new LocalPracticeSession({ play, stop, pause: vi.fn(async () => undefined), resume }, undefined, (event) => {
      events.push(event);
    });
    session.setTemplate(songTemplate({ loopCount: 3, restSeconds }));
    return { session, play, stop, resume, events, ends, starts };
  }

  it('stops the pass that plays and plays it again from its range start with the same number', async () => {
    const { session, play, stop, events } = restartingSession();
    await session.start();
    stop.mockClear();

    expect(session.restartPass()).toBe(true);

    expect(stop).toHaveBeenCalledOnce();
    expect(play).toHaveBeenCalledTimes(2);
    expect(play.mock.calls[1]?.[0].segment).toEqual({ startSec: 0, endSec: 10, sourceDurationSec: 30 });
    expect(events.filter((event) => event.type === 'play')).toEqual([{ type: 'play', pass: 1 }, { type: 'play', pass: 1 }]);
    expect(session.playbackState).toBe('playing');
  });

  it('ignores the end and the start of the pass it replaced', async () => {
    const { session, events, ends, starts } = restartingSession(0);
    await session.start();
    session.restartPass();

    ends[0]?.();
    starts[0]?.resolve();
    await flushPromises();

    expect(eventTypes(events)).toEqual(['play', 'play']);
    starts[1]?.resolve();
    await flushPromises();
    ends[1]?.();
    expect(eventTypes(events)).toEqual(['play', 'play', 'playback-started', 'rest', 'play']);
  });

  it('plays a key that waited for the next pass at the pass played again', async () => {
    const { session, play } = restartingSession();
    await session.start();
    session.changeSemitone(-3);

    session.restartPass();

    expect(play.mock.calls[1]?.[0].semitoneShift).toBe(-3);
  });

  it('plays a pass paused in its middle again and is playing', async () => {
    const { session, play } = restartingSession();
    await session.start();
    await session.pause();

    expect(session.restartPass()).toBe(true);

    expect(play).toHaveBeenCalledTimes(2);
    expect(session.playbackState).toBe('playing');
  });

  it('does nothing while stopped or during a rest', async () => {
    vi.useFakeTimers();
    const { session, play, ends } = restartingSession(2);
    expect(session.restartPass()).toBe(false);
    await session.start();
    ends[0]?.();

    expect(session.restartPass()).toBe(false);
    await session.pause();
    expect(session.restartPass()).toBe(false);
    expect(play).toHaveBeenCalledOnce();
  });

  describe('a resume while the record mode is on', () => {
    it('plays a pass paused in its middle again from A instead of going on', async () => {
      const { session, play, resume, events } = restartingSession();
      session.setResumeRestartsPass(() => true);
      await session.start();
      await session.pause();

      await session.resume();

      expect(resume).not.toHaveBeenCalled();
      expect(play).toHaveBeenCalledTimes(2);
      expect(events.filter((event) => event.type === 'play')).toEqual([{ type: 'play', pass: 1 }, { type: 'play', pass: 1 }]);
      expect(session.playbackState).toBe('playing');
    });

    it('goes on with a rest it was paused in', async () => {
      vi.useFakeTimers();
      const { session, play, ends, events } = restartingSession(2);
      session.setResumeRestartsPass(() => true);
      await session.start();
      ends[0]?.();
      await session.pause();

      await session.resume();

      expect(events.at(-1)).toEqual({ type: 'rest-resumed', nextPass: 2 });
      expect(play).toHaveBeenCalledOnce();
    });

    it('goes on from where it was paused while the mode is off', async () => {
      const { session, play, resume } = restartingSession();
      let modeOn = true;
      session.setResumeRestartsPass(() => modeOn);
      await session.start();
      await session.pause();
      modeOn = false;

      await session.resume();

      expect(resume).toHaveBeenCalledOnce();
      expect(play).toHaveBeenCalledOnce();
    });
  });
});
