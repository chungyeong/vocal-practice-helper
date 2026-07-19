import {
  createStartPracticeHandler,
  LocalPracticeSession,
  type PracticeStartInput,
  updatePracticeTemplate
} from '../src/app-runtime';
import type { PracticeTemplate } from '../src/storage/local-store';

describe('local practice runtime', () => {
  it('updates a saved template without replacing its locally retained source', async () => {
    const updatePracticeTemplate = (await import('../src/app-runtime') as unknown as {
      updatePracticeTemplate?: (template: PracticeTemplate, input: { name: string; semitoneShift: number; loopCount: number; restSeconds: number; segmentStartSec: number | null; segmentEndSec: number | null }, updatedAt: number) => PracticeTemplate;
    }).updatePracticeTemplate;
    const template: PracticeTemplate = {
      id: 'template-1', name: '이전 구간', type: 'song',
      source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 180, sizeBytes: 20, decodeStatus: 'ready', blobKey: 'template-1:source' },
      segment: { startSec: 40, endSec: 50, sourceDurationSec: 180 }, semitoneShift: 0, loopCount: 3, restSeconds: 2, createdAt: 1, updatedAt: 1
    };

    expect(typeof updatePracticeTemplate).toBe('function');
    if (!updatePracticeTemplate) {
      return;
    }

    expect(updatePracticeTemplate(template, {
      name: '후렴 고음 반복', semitoneShift: -2, loopCount: 5, restSeconds: 1.5, segmentStartSec: 95, segmentEndSec: 112
    }, 200)).toEqual({
      ...template,
      name: '후렴 고음 반복', semitoneShift: -2, loopCount: 5, restSeconds: 1.5,
      segment: { startSec: 95, endSec: 112, sourceDurationSec: 180 }, updatedAt: 200
    });
  });

  it('normalizes an edited template reference sequence and keeps it on the local template', () => {
    const template: PracticeTemplate = {
      id: 'template-reference', name: '원래 기준음', type: 'song',
      source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 180, sizeBytes: 20, decodeStatus: 'ready', blobKey: 'template-reference:source' },
      segment: null, semitoneShift: 0, loopCount: 3, restSeconds: 2, createdAt: 1, updatedAt: 1
    };

    const updated = updatePracticeTemplate(template, {
      name: '후렴 기준음', semitoneShift: -2, loopCount: 3, restSeconds: 2, segmentStartSec: null, segmentEndSec: null,
      referencePitches: [{ timeSec: 4, midi: 69 }, { timeSec: 1, midi: 67 }, { timeSec: 4, midi: 71 }]
    }, 2);

    expect(updated.referencePitches).toEqual([
      { timeSec: 1, midi: 67 },
      { timeSec: 4, midi: 71 }
    ]);
  });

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

  it('decodes a selected source locally for the waveform editor without saving it', async () => {
    const inspectLocalSource = (await import('../src/app-runtime') as unknown as {
      inspectLocalSource?: (source: Blob, audio: { load(source: Blob): Promise<number>; getWaveformPeaks(): number[] }) => Promise<{ durationSec: number; waveformPeaks: number[] }>;
    }).inspectLocalSource;
    const source = new File(['local source'], 'song.mp3', { type: 'audio/mpeg' });
    const audio = { load: vi.fn(async () => 185), getWaveformPeaks: vi.fn(() => [0.1, 0.9]) };

    expect(typeof inspectLocalSource).toBe('function');
    if (!inspectLocalSource) {
      return;
    }

    await expect(inspectLocalSource(source, audio)).resolves.toEqual({ durationSec: 185, waveformPeaks: [0.1, 0.9] });
    expect(audio.load).toHaveBeenCalledWith(source);
  });

  it('rejects a source larger than 50 MB before decoding it in the waveform editor', async () => {
    const { inspectLocalSource } = await import('../src/app-runtime');
    const source = new File(['local source'], 'oversized.mp3', { type: 'audio/mpeg' });
    Object.defineProperty(source, 'size', { value: 50 * 1024 * 1024 + 1 });
    const audio = { load: vi.fn(async () => 185), getWaveformPeaks: vi.fn(() => [0.1, 0.9]) };

    await expect(inspectLocalSource(source, audio)).rejects.toThrow('원곡 파일은 50MB 이하만 사용할 수 있습니다.');
    expect(audio.load).not.toHaveBeenCalled();
    expect(audio.getWaveformPeaks).not.toHaveBeenCalled();
  });

  it('rejects a decoded source longer than ten minutes before exposing waveform analysis', async () => {
    const { inspectLocalSource } = await import('../src/app-runtime');
    const source = new File(['local source'], 'too-long.mp3', { type: 'audio/mpeg' });
    const audio = { load: vi.fn(async () => 601), getWaveformPeaks: vi.fn(() => [0.1, 0.9]) };

    await expect(inspectLocalSource(source, audio)).rejects.toThrow('원곡 파일은 10분 이하만 사용할 수 있습니다.');
    expect(audio.getWaveformPeaks).not.toHaveBeenCalled();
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
    const play = vi.fn(async (request: { onEnded: () => void }) => {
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
    const play = vi.fn(async (request: { onEnded: () => void }) => {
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
    const play = vi.fn(async (request: { onEnded: () => void }) => {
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
    const play = vi.fn(async (request: { onEnded: () => void }) => {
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

  it('discards a queued tempo change when the practice session ends', async () => {
    const play = vi.fn(async (_request: { onEnded: () => void }) => undefined);
    const session = new LocalPracticeSession({ play, stop: vi.fn() });
    const tempoSession = session as LocalPracticeSession & {
      changeTempo(requestedRate: number): void;
      activeTempoRate: number;
    };
    session.setTemplate({
      id: 'template-tempo-discard', name: '연습', type: 'song',
      source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 120, sizeBytes: 1, decodeStatus: 'ready', blobKey: 'template-tempo-discard:source' },
      segment: null, semitoneShift: 0, loopCount: 3, restSeconds: 0, createdAt: 1, updatedAt: 1,
      tempoRate: 0.9
    } as PracticeTemplate);

    await session.start();
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1));
    expect(play.mock.calls[0][0]).toMatchObject({ tempoRate: 0.9 });

    tempoSession.changeTempo(0.75);
    session.stop();

    expect(session.playbackState).toBe('idle');
    expect(tempoSession.activeTempoRate).toBe(0.9);

    await session.start();
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(2));
    expect(play.mock.calls[1][0]).toMatchObject({ tempoRate: 0.9 });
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
