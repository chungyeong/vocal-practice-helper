import { LocalPracticeSession, type PracticeStartInput } from '../../src/app-runtime';
import type { PitchShiftCapability } from '../../src/audio/pitch-shift';
import { createWarmupSchedule, WarmupAudioEngine } from '../../src/audio/warmup-engine';
import { handlePracticeRuntimeFailure } from '../../src/practice/lifecycle';
import { createPracticeProgressPresenter } from '../../src/practice/practice-progress-presenter';
import { createPracticeWiring, type PracticeWiringDependencies } from '../../src/practice/practice-wiring';
import type { WarmupTemplateInput } from '../../src/practice/warmup-template';
import { LocalPracticeStore, type PracticeTemplate } from '../../src/storage/local-store';
import type { ReferencePitchEvent } from '../../src/practice/reference-pitch';
import { noteToMidi } from '../../src/ui/pitch-chart';

const ENABLED: PitchShiftCapability = { enabled: true, reason: null, standardPlaybackEnabled: true };

function songTemplate(id: string, overrides: Partial<PracticeTemplate> = {}): PracticeTemplate {
  return {
    id,
    name: `Template ${id}`,
    type: 'song',
    source: { name: `${id}.mp3`, mimeType: 'audio/mpeg', durationSec: 120, sizeBytes: 1, decodeStatus: 'ready', blobKey: `${id}:source` },
    segment: null,
    semitoneShift: 0,
    loopCount: 3,
    restSeconds: 2,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  };
}

function warmupTemplate(id: string): PracticeTemplate {
  return {
    ...songTemplate(id),
    type: 'warmup',
    loopCount: 4,
    restSeconds: 5,
    warmup: { kind: 'scale', root: 'C3', bpm: 80, passes: 3, startNote: 'C3', highestNote: 'C4', stepDegrees: 2, direction: 'up' }
  };
}

function requireListed(byId: ReadonlyMap<string, PracticeTemplate>, templateId: string): PracticeTemplate {
  const template = byId.get(templateId);
  if (!template) {
    throw new Error(`the harness lists no template ${templateId}`);
  }
  return template;
}

function practiceStartInput(): PracticeStartInput {
  return { source: new File(['started'], 'started.mp3', { type: 'audio/mpeg' }), name: 'Started', semitoneShift: -2 };
}

interface WiringHarnessOptions {
  withActiveShift?: boolean;
  updateTemplateSegment?: PracticeWiringDependencies['store']['updateTemplateSegment'];
  listTemplates?: () => Promise<PracticeTemplate[]>;
  /** A real song session for the wiring instead of the recording fake; the fake is still returned. */
  session?: PracticeWiringDependencies['session'];
}

function createWiringHarness(templates: readonly PracticeTemplate[], options: WiringHarnessOptions = {}) {
  const byId = new Map(templates.map((template) => [template.id, template]));
  let playbackState: 'idle' | 'playing' | 'paused' = 'idle';
  // The key the song session is playing now; a requested change waits for the next pass.
  let activeShift = 0;
  let recordingActive = false;
  // Start and pause change the state only after an await, like the real session,
  // so a handler that does not await them or reads the state too early fails.
  const session = {
    get playbackState() {
      return playbackState;
    },
    setTemplate: vi.fn<(template: PracticeTemplate) => void>(),
    start: vi.fn(async () => {
      await Promise.resolve();
      playbackState = 'playing';
    }),
    pause: vi.fn(async () => {
      await Promise.resolve();
      playbackState = 'paused';
    }),
    resume: vi.fn(async () => {
      playbackState = 'playing';
    }),
    pauseForBackground: vi.fn(async () => {
      await Promise.resolve();
      if (playbackState === 'playing') {
        playbackState = 'paused';
      }
    }),
    stop: vi.fn(() => {
      playbackState = 'idle';
    }),
    changeSemitone: vi.fn<(requestedShift: number) => void>(),
    changeTempo: vi.fn<(requestedRate: number) => void>(),
    updateSegment: vi.fn<(segment: PracticeTemplate['segment']) => void>()
  };
  const warmup = { play: vi.fn<WarmupAudioEngine['play']>(async () => undefined), stop: vi.fn(), stopForBackground: vi.fn() };
  const pitchMonitor = { stop: vi.fn(async () => undefined) };
  const view = {
    setPitchShiftCapability: vi.fn(),
    setPlaybackFailure: vi.fn(),
    setPracticePass: vi.fn(),
    setTemplates: vi.fn(),
    setWarmupTargetNote: vi.fn(),
    setWarmupRunActive: vi.fn(),
    setPlaybackState: vi.fn(),
    setRestCountdown: vi.fn(),
    setLastPracticeTemplateId: vi.fn(),
    showLastPracticeSaveFailure: vi.fn()
  };
  const progress = { beginSongRun: vi.fn(), endSongRun: vi.fn(), handleWarmupEvent: vi.fn() };
  const stopRecordingIfActive = vi.fn(async () => recordingActive);
  const startPractice = vi.fn(async () => songTemplate('started', { semitoneShift: -2 }));
  const audio = {
    load: vi.fn(async () => 120),
    unload: vi.fn(),
    getWaveformPeaks: vi.fn(() => [0.1]),
    preflightPitchShift: vi.fn(async () => ENABLED)
  };
  const wiring = createPracticeWiring({
    store: {
      getTemplate: async (templateId) => byId.get(templateId) ?? null,
      getSourceBlob: async (templateId) => new Blob([templateId], { type: 'audio/mpeg' }),
      saveTemplate: async () => undefined,
      listTemplates: options.listTemplates ?? (async () => [...templates]),
      deleteTemplate: async () => undefined,
      updateWarmupTemplate: async () => {
        throw new Error('this harness edits no warm-up');
      },
      updateTemplateSegment: options.updateTemplateSegment ?? (async () => {
        throw new Error('this harness moves no range');
      }),
      // Key, tempo and section saves succeed, but this store's reads keep returning the templates it was given.
      updateTemplateSections: async (templateId, sections, updatedAt) => ({ ...requireListed(byId, templateId), sections, updatedAt }),
      updateTemplatePlayback: async (templateId, playback, updatedAt) => ({ ...requireListed(byId, templateId), ...playback, updatedAt }),
      setLastPracticeTemplateId: async () => undefined
    },
    audio,
    session: options.session ?? session,
    warmup,
    pitchMonitor,
    startPractice,
    stopRecordingIfActive,
    runtimeLocale: { current: () => 'en' },
    view: () => view,
    progress: () => progress,
    ...(options.withActiveShift === false ? {} : { activeSemitoneShift: () => activeShift })
  });
  return {
    wiring,
    handlers: wiring.handlers,
    session,
    warmup,
    pitchMonitor,
    view,
    progress,
    audio,
    startPractice,
    stopRecordingIfActive,
    setPlaybackState: (state: 'idle' | 'playing' | 'paused') => {
      playbackState = state;
    },
    setRecordingActive: (active: boolean) => {
      recordingActive = active;
    },
    setActiveShift: (shift: number) => {
      activeShift = shift;
    }
  };
}

/** Plays the opened warm-up and returns the callbacks the wiring gave the warm-up engine. */
async function playOpenedWarmup(harness: ReturnType<typeof createWiringHarness>) {
  await harness.handlers.onTogglePlayback();
  const call = harness.warmup.play.mock.calls.at(-1);
  if (!call) {
    throw new Error('the warm-up was not played');
  }
  const [, onTargetNote, onProgress, onRest] = call;
  if (!onTargetNote || !onProgress || !onRest) {
    throw new Error('the warm-up was played without target, progress and rest callbacks');
  }
  return { onTargetNote, onProgress, onRest };
}

describe('practice wiring shared by main.ts and the Practice flow tests', () => {
  it('makes an opened song current with its capability and starts the requested key from its saved key', async () => {
    const harness = createWiringHarness([songTemplate('a', { semitoneShift: 3 })]);

    await expect(harness.handlers.onOpenTemplate('a')).resolves.toMatchObject({ id: 'a' });

    expect(harness.view.setPitchShiftCapability).toHaveBeenCalledWith(ENABLED);
    expect(harness.session.setTemplate).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }));
    expect(harness.wiring.currentTemplate()).toMatchObject({ id: 'a' });
    harness.handlers.onSemitoneChange(1);
    expect(harness.session.changeSemitone).toHaveBeenLastCalledWith(4);
    harness.handlers.onResetSemitone();
    expect(harness.session.changeSemitone).toHaveBeenLastCalledWith(0);
    harness.handlers.onSemitoneChange(1);
    expect(harness.session.changeSemitone).toHaveBeenLastCalledWith(1);
  });

  it('clamps the requested key to one octave in either direction', () => {
    const harness = createWiringHarness([]);

    for (let step = 0; step < 14; step += 1) {
      harness.handlers.onSemitoneChange(-1);
    }

    expect(harness.session.changeSemitone).toHaveBeenLastCalledWith(-12);

    for (let step = 0; step < 26; step += 1) {
      harness.handlers.onSemitoneChange(1);
    }

    expect(harness.session.changeSemitone).toHaveBeenLastCalledWith(12);
  });

  it('starts a song run with the template repeat count and reports the session state at settle time', async () => {
    const harness = createWiringHarness([songTemplate('a')]);
    await harness.handlers.onOpenTemplate('a');

    await expect(harness.handlers.onTogglePlayback()).resolves.toBe('playing');
    expect(harness.progress.beginSongRun).toHaveBeenCalledWith(3);
    await expect(harness.handlers.onTogglePlayback()).resolves.toBe('paused');
    expect(harness.session.pause).toHaveBeenCalledOnce();
  });

  it('reports the state the session is really in when a start fails or a pause ends the run', async () => {
    const harness = createWiringHarness([songTemplate('a')]);
    await harness.handlers.onOpenTemplate('a');
    // A start whose audio fails at once leaves the session idle (the failure arrives as playback-failed).
    harness.session.start.mockImplementationOnce(async () => undefined);

    await expect(harness.handlers.onTogglePlayback()).resolves.toBe('idle');

    harness.setPlaybackState('playing');
    // The run completed while the pause was settling, so the session ends idle rather than paused.
    harness.session.pause.mockImplementationOnce(async () => {
      await Promise.resolve();
      harness.setPlaybackState('idle');
    });

    await expect(harness.handlers.onTogglePlayback()).resolves.toBe('idle');
  });

  it('accepts Resume without waiting for the audio and reports a rejected resume as an unknown playback failure', async () => {
    const harness = createWiringHarness([songTemplate('a')]);
    await harness.handlers.onOpenTemplate('a');
    harness.setPlaybackState('paused');
    harness.session.resume.mockImplementationOnce(() => new Promise<void>(() => undefined));

    await expect(harness.handlers.onTogglePlayback()).resolves.toBe('paused');
    expect(harness.session.resume).toHaveBeenCalledOnce();

    harness.session.resume.mockRejectedValueOnce(new Error('resume failed'));
    await harness.handlers.onTogglePlayback();
    await vi.waitFor(() => expect(harness.view.setPlaybackFailure).toHaveBeenCalledWith('unknown'));
  });

  it('plays an opened warm-up with its repeat count and rest, forwarding target notes and progress', async () => {
    const harness = createWiringHarness([warmupTemplate('w')]);
    await harness.handlers.onOpenTemplate('w');

    await expect(harness.handlers.onTogglePlayback()).resolves.toBe('idle');

    expect(harness.session.start).not.toHaveBeenCalled();
    expect(harness.view.setPracticePass).toHaveBeenCalledWith(1, 4);
    const [options, onTargetNote, onProgress] = harness.warmup.play.mock.calls[0] ?? [];
    expect(options).toMatchObject({ kind: 'scale', passes: 4, restSeconds: 5 });
    onTargetNote?.('D3');
    expect(harness.view.setWarmupTargetNote).toHaveBeenCalledWith('D3');
    onProgress?.({ type: 'complete', pass: 4, totalPasses: 4 });
    expect(harness.progress.handleWarmupEvent).toHaveBeenCalledWith({ type: 'complete', pass: 4, totalPasses: 4 });
  });

  it('refreshes the template list after starting a warm-up and makes it current', async () => {
    const harness = createWiringHarness([warmupTemplate('w')]);

    const started = await harness.handlers.onStartWarmup({
      kind: 'scale', startNote: 'C3', highestNote: 'C4', stepDegrees: 2, direction: 'up', bpm: 80, passes: 2, restSeconds: 2
    });

    expect(harness.wiring.currentTemplate()).toBe(started);
    expect(harness.view.setTemplates).toHaveBeenCalledWith([expect.objectContaining({ id: 'w' })]);
  });

  it('stops the song, warm-up and pitch monitor when leaving Practice without an active recording', async () => {
    const harness = createWiringHarness([songTemplate('a')]);

    await expect(harness.handlers.onLeavePractice()).resolves.toBe(true);

    expect(harness.session.stop).toHaveBeenCalledOnce();
    expect(harness.warmup.stop).toHaveBeenCalledOnce();
    expect(harness.pitchMonitor.stop).toHaveBeenCalledOnce();
    expect(harness.progress.endSongRun).toHaveBeenCalledOnce();
  });

  it('only stops the active recording and stays in Practice when one is running', async () => {
    const harness = createWiringHarness([songTemplate('a')]);
    harness.setRecordingActive(true);

    await expect(harness.handlers.onLeavePractice()).resolves.toBe(false);

    expect(harness.stopRecordingIfActive).toHaveBeenCalledOnce();
    expect(harness.session.stop).not.toHaveBeenCalled();
    expect(harness.progress.endSongRun).not.toHaveBeenCalled();
  });

  it('drops a pending open when the student leaves the template list', async () => {
    const harness = createWiringHarness([songTemplate('a')]);

    const opening = harness.handlers.onOpenTemplate('a');
    harness.handlers.onCancelPendingTemplateLoad();

    await expect(opening).resolves.toBeNull();
    expect(harness.session.setTemplate).not.toHaveBeenCalled();
    expect(harness.wiring.currentTemplate()).toBeNull();
  });

  it('makes a started practice current through the loader, with its capability and its saved key', async () => {
    const harness = createWiringHarness([songTemplate('a')]);
    const input = practiceStartInput();

    await expect(harness.handlers.onStartPractice(input)).resolves.toMatchObject({ id: 'started' });

    expect(harness.startPractice).toHaveBeenCalledWith(input);
    expect(harness.view.setPitchShiftCapability).toHaveBeenCalledWith(ENABLED);
    expect(harness.session.setTemplate).toHaveBeenCalledWith(expect.objectContaining({ id: 'started' }));
    expect(harness.wiring.currentTemplate()).toMatchObject({ id: 'started' });
    harness.handlers.onSemitoneChange(1);
    expect(harness.session.changeSemitone).toHaveBeenLastCalledWith(-1);
  });

  it('drops a pending open when a practice start is requested', async () => {
    const harness = createWiringHarness([songTemplate('a')]);

    const opening = harness.handlers.onOpenTemplate('a');
    const starting = harness.handlers.onStartPractice(practiceStartInput());

    await expect(opening).resolves.toBeNull();
    await expect(starting).resolves.toMatchObject({ id: 'started' });
    expect(harness.session.setTemplate).toHaveBeenCalledOnce();
    expect(harness.session.setTemplate).toHaveBeenCalledWith(expect.objectContaining({ id: 'started' }));
    expect(harness.wiring.currentTemplate()).toMatchObject({ id: 'started' });
  });

  it('drops a pending open and a pending edit source load when the editor inspects a source', async () => {
    const harness = createWiringHarness([songTemplate('a'), songTemplate('b')]);
    const source = new File(['picked'], 'picked.mp3', { type: 'audio/mpeg' });

    const opening = harness.handlers.onOpenTemplate('a');
    await expect(harness.handlers.onInspectSource(source)).resolves.toEqual({ durationSec: 120, waveformPeaks: [0.1] });
    await expect(opening).resolves.toBeNull();
    expect(harness.session.setTemplate).not.toHaveBeenCalled();
    expect(harness.wiring.currentTemplate()).toBeNull();

    const loadingForEdit = harness.handlers.onLoadTemplateSource('b');
    await expect(harness.handlers.onInspectSource(source)).resolves.toEqual({ durationSec: 120, waveformPeaks: [0.1] });
    await expect(loadingForEdit).resolves.toBe('superseded');
    expect(harness.audio.load).toHaveBeenLastCalledWith(source);
  });

  it('replaces the current template only with a saved revision of the same template', async () => {
    const harness = createWiringHarness([songTemplate('a')]);
    await harness.handlers.onOpenTemplate('a');

    expect(harness.wiring.updateCurrentTemplate(songTemplate('b'))).toBe(false);
    expect(harness.wiring.currentTemplate()).toMatchObject({ id: 'a' });
    const renamed = songTemplate('a', { name: 'Renamed' });
    expect(harness.wiring.updateCurrentTemplate(renamed)).toBe(true);
    expect(harness.wiring.currentTemplate()).toBe(renamed);
  });
});

// Redesign §5-1 S4a and specs/slow-practice-playback.md edge cases (amended 2026-11-09): a stop that stays in
// Practice keeps the key and tempo waiting for the next pass for the replay; leaving Practice and opening the song
// again starts from its saved key and tempo.
describe('a key or tempo waiting for the next pass when practice stops, with the real song session', () => {
  function createSessionHarness(templates: readonly PracticeTemplate[]) {
    const plays: Array<{ semitoneShift: number; tempoRate: number; onEnded: () => void }> = [];
    const playback = {
      play: vi.fn(async (request: { semitoneShift: number; tempoRate: number; onEnded: () => void }) => {
        plays.push(request);
        return 'started' as const;
      }),
      stop: vi.fn()
    };
    const session = new LocalPracticeSession(playback);
    return { ...createWiringHarness(templates, { session }), realSession: session, plays };
  }

  it('replays the queued key and tempo after a runtime microphone failure stopped practice', async () => {
    const harness = createSessionHarness([songTemplate('a', { restSeconds: 0, tempoRate: 0.9 })]);
    await harness.handlers.onOpenTemplate('a');
    await harness.handlers.onTogglePlayback();
    await vi.waitFor(() => expect(harness.plays).toHaveLength(1));
    harness.handlers.onSemitoneChange(1);
    // The wiring hands a tempo change to the session.
    void harness.handlers.onTempoRateChange(0.75);
    const reportFailure = vi.fn();

    // main.ts wires a pitch monitor runtime failure without a recording this way.
    await handlePracticeRuntimeFailure(harness.wiring.stopPractice, reportFailure, new Error('track ended'));
    expect(reportFailure).toHaveBeenCalledOnce();
    expect(harness.realSession.playbackState).toBe('idle');

    await expect(harness.handlers.onTogglePlayback()).resolves.toBe('playing');
    await vi.waitFor(() => expect(harness.plays).toHaveLength(2));
    expect(harness.plays[1]).toMatchObject({ semitoneShift: 1, tempoRate: 0.75 });

    // The requested key goes on from the key that plays.
    harness.handlers.onSemitoneChange(1);
    harness.plays[1]?.onEnded();
    await vi.waitFor(() => expect(harness.plays).toHaveLength(3));
    expect(harness.plays[2]).toMatchObject({ semitoneShift: 2, tempoRate: 0.75 });
  });

  it('starts from the saved key and tempo when the student leaves Practice and opens the song again', async () => {
    const harness = createSessionHarness([songTemplate('a', { restSeconds: 0, semitoneShift: -1, tempoRate: 0.9 })]);
    await harness.handlers.onOpenTemplate('a');
    await harness.handlers.onTogglePlayback();
    await vi.waitFor(() => expect(harness.plays).toHaveLength(1));
    harness.handlers.onSemitoneChange(1);
    void harness.handlers.onTempoRateChange(0.75);

    await expect(harness.handlers.onLeavePractice()).resolves.toBe(true);
    await harness.handlers.onOpenTemplate('a');
    await harness.handlers.onTogglePlayback();
    await vi.waitFor(() => expect(harness.plays).toHaveLength(2));

    expect(harness.plays[1]).toMatchObject({ semitoneShift: -1, tempoRate: 0.9 });
    harness.handlers.onSemitoneChange(1);
    expect(harness.realSession.activeSemitoneShift).toBe(-1);
    harness.plays[1]?.onEnded();
    await vi.waitFor(() => expect(harness.plays).toHaveLength(3));
    expect(harness.plays[2]).toMatchObject({ semitoneShift: 0 });
  });

  it('plays a warm-up opened after a song key was queued and practice stopped as the warm-up alone', async () => {
    const harness = createSessionHarness([songTemplate('a'), warmupTemplate('w')]);
    await harness.handlers.onOpenTemplate('a');
    await harness.handlers.onTogglePlayback();
    await vi.waitFor(() => expect(harness.plays).toHaveLength(1));
    harness.handlers.onSemitoneChange(1);
    harness.handlers.onSemitoneChange(1);
    await harness.wiring.stopPractice();

    await harness.handlers.onOpenTemplate('w');
    await expect(harness.handlers.onTogglePlayback()).resolves.toBe('idle');

    expect(harness.plays).toHaveLength(1);
    expect(harness.warmup.play).toHaveBeenCalledOnce();
    expect(harness.warmup.play.mock.calls[0]?.[0]).toEqual({ ...warmupTemplate('w').warmup, passes: 4, restSeconds: 5 });
  });
});

// Redesign 2026-11 §9.2: the session and the warm-up engine report no event for a stop they were asked for, nor the
// engine for a replay that failed to load.
describe('the run end the wiring reports itself (§9.2)', () => {
  it('ends the warm-up run when it stops practice', async () => {
    const harness = createWiringHarness([warmupTemplate('w')]);
    await harness.handlers.onOpenTemplate('w');
    await playOpenedWarmup(harness);

    await harness.wiring.stopPractice();

    expect(harness.warmup.stop).toHaveBeenCalled();
    expect(harness.view.setWarmupRunActive).toHaveBeenLastCalledWith(false);
  });

  it('puts the song transport to idle when it stops practice, since the session reports no event for it', async () => {
    const harness = createWiringHarness([songTemplate('a')]);
    await harness.handlers.onOpenTemplate('a');
    await harness.handlers.onTogglePlayback();
    expect(harness.session.playbackState).toBe('playing');

    await harness.wiring.stopPractice();

    expect(harness.session.stop).toHaveBeenCalledOnce();
    expect(harness.view.setPlaybackState.mock.calls).toEqual([['idle']]);
  });

  // Redesign §5-1 S4a (amended 2026-11-09): while stopped the lane shows no rest.
  it('clears the song rest display when it stops practice, since the session reports no event for it', async () => {
    const harness = createWiringHarness([songTemplate('a')]);
    await harness.handlers.onOpenTemplate('a');
    await harness.handlers.onTogglePlayback();

    await harness.wiring.stopPractice();

    expect(harness.view.setRestCountdown).toHaveBeenLastCalledWith(null);
  });

  it('puts the song transport to idle even when the microphone stop rejects', async () => {
    const harness = createWiringHarness([songTemplate('a')]);
    await harness.handlers.onOpenTemplate('a');
    await harness.handlers.onTogglePlayback();
    const failure = new Error('microphone stop failed');
    harness.pitchMonitor.stop.mockRejectedValueOnce(failure);

    await expect(harness.wiring.stopPractice()).rejects.toBe(failure);

    expect(harness.view.setPlaybackState.mock.calls).toEqual([['idle']]);
  });

  it('ends the warm-up run and rejects when a play fails, since the play stopped any earlier run', async () => {
    const harness = createWiringHarness([warmupTemplate('w')]);
    await harness.handlers.onOpenTemplate('w');
    const failure = new Error('sample load failed');
    harness.warmup.play.mockRejectedValueOnce(failure);

    await expect(harness.handlers.onTogglePlayback()).rejects.toBe(failure);

    expect(harness.view.setWarmupRunActive).toHaveBeenLastCalledWith(false);
  });

  // The engine stops any earlier run before it builds the schedule, so options it rejects still end that run.
  it('stops the earlier run and ends the run state when the warm-up engine rejects the options', async () => {
    // 61 BPM is off the 5 BPM grid the warm-up builder accepts.
    const harness = createWiringHarness([{
      ...warmupTemplate('w'),
      warmup: { kind: 'scale', root: 'C3', bpm: 61, passes: 3, startNote: 'C3', highestNote: 'C4', stepDegrees: 2, direction: 'up' }
    }]);
    await harness.handlers.onOpenTemplate('w');
    harness.warmup.play.mockImplementationOnce(async (options) => {
      harness.warmup.stop();
      createWarmupSchedule(options);
    });

    await expect(harness.handlers.onTogglePlayback()).rejects.toThrow();

    expect(harness.warmup.play).toHaveBeenCalledOnce();
    expect(harness.warmup.stop).toHaveBeenCalledOnce();
    expect(harness.view.setWarmupRunActive).toHaveBeenLastCalledWith(false);
  });

  it('leaves the run state to the engine events when a play settles', async () => {
    const harness = createWiringHarness([warmupTemplate('w')]);
    await harness.handlers.onOpenTemplate('w');

    await playOpenedWarmup(harness);

    expect(harness.view.setWarmupRunActive).not.toHaveBeenCalled();
  });
});

describe('a superseded warm-up play with the real warm-up engine (§9.2)', () => {
  /** A fetch that holds every sample response until the test settles it. */
  interface HeldFetch {
    resolve(): void;
    reject(error: Error): void;
  }

  /** An audio context that is running, decodes any sample and schedules silent nodes. */
  class RunningAudioContext {
    readonly currentTime = 0;
    readonly state = 'running';
    readonly destination = {};
    addEventListener(): void {}
    async resume(): Promise<void> {}
    async decodeAudioData(): Promise<AudioBuffer> {
      return {} as AudioBuffer;
    }
    createBufferSource() {
      return { playbackRate: { setValueAtTime: vi.fn() }, connect: vi.fn(), disconnect: vi.fn(), start: vi.fn(), stop: vi.fn(), addEventListener: vi.fn() };
    }
    createGain() {
      return { gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() }, connect: vi.fn(), disconnect: vi.fn() };
    }
  }

  let fetches: HeldFetch[] = [];

  beforeEach(() => {
    fetches = [];
    vi.useFakeTimers();
    vi.stubGlobal('window', globalThis);
    vi.stubGlobal('document', { baseURI: 'http://127.0.0.1/' });
    vi.stubGlobal('AudioContext', RunningAudioContext);
    vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve, reject) => {
      fetches.push({
        resolve: () => resolve({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) }),
        reject
      });
    })));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('keeps the newer run active when the sample fetch of the play it superseded rejects', async () => {
    const template = warmupTemplate('w');
    let runActive: boolean | null = null;
    const view = {
      setPitchShiftCapability: vi.fn(),
      setPlaybackFailure: vi.fn(),
      setPracticePass: vi.fn(),
      setTemplates: vi.fn(),
      setWarmupTargetNote: vi.fn(),
      setWarmupRunActive: vi.fn((active: boolean) => {
        runActive = active;
      }),
      setPlaybackState: vi.fn(),
      setPracticeMessage: vi.fn(),
      setReferenceSemitoneShift: vi.fn(),
      setRestCountdown: vi.fn(),
      setLastPracticeTemplateId: vi.fn(),
      showLastPracticeSaveFailure: vi.fn()
    };
    const presenter = createPracticeProgressPresenter({ view, locale: () => 'en', activeSemitoneShift: () => 0, activeTempoRate: () => 1, templateLoopCount: () => template.loopCount });
    const wiring = createPracticeWiring({
      store: {
        getTemplate: async () => template,
        getSourceBlob: async () => null,
        saveTemplate: async () => undefined,
        listTemplates: async () => [template],
        deleteTemplate: async () => undefined,
        updateWarmupTemplate: async () => template,
        updateTemplateSegment: async () => template,
        updateTemplateSections: async () => template,
        updateTemplatePlayback: async () => template,
        setLastPracticeTemplateId: async () => undefined
      },
      audio: { load: vi.fn(async () => 0), unload: vi.fn(), getWaveformPeaks: vi.fn(() => []), preflightPitchShift: vi.fn(async () => ENABLED) },
      session: {
        playbackState: 'idle',
        setTemplate: vi.fn(),
        start: vi.fn(async () => undefined),
        pause: vi.fn(async () => undefined),
        resume: vi.fn(async () => undefined),
        pauseForBackground: vi.fn(async () => undefined),
        stop: vi.fn(),
        changeSemitone: vi.fn(),
        changeTempo: vi.fn(),
        updateSegment: vi.fn()
      },
      warmup: new WarmupAudioEngine(),
      pitchMonitor: { stop: vi.fn(async () => undefined) },
      startPractice: vi.fn(async () => template),
      stopRecordingIfActive: vi.fn(async () => false),
      runtimeLocale: { current: () => 'en' },
      view: () => view,
      progress: () => presenter
    });
    await wiring.handlers.onOpenTemplate('w');

    // Play is tapped twice while the samples load.
    const firstPlay = wiring.handlers.onTogglePlayback();
    await vi.advanceTimersByTimeAsync(0);
    const firstFetches = fetches.splice(0);
    const secondPlay = wiring.handlers.onTogglePlayback();
    await vi.advanceTimersByTimeAsync(0);
    const secondFetches = fetches.splice(0);
    expect(firstFetches.length).toBeGreaterThan(0);
    expect(secondFetches).toHaveLength(firstFetches.length);

    // The second play loads its samples and starts its run.
    for (const fetch of secondFetches) {
      fetch.resolve();
    }
    await expect(secondPlay).resolves.toBe('idle');
    await vi.advanceTimersByTimeAsync(100);
    expect(runActive).toBe(true);

    // The leftover sample fetch of the first play rejects while the second run plays.
    const failure = new Error('sample fetch failed');
    firstFetches[0].reject(failure);
    await expect(firstPlay).rejects.toBe(failure);

    expect(runActive).toBe(true);
  });
});

describe('practice wiring in the background (Playback lifecycle 13)', () => {
  it('pauses the playing song session and leaves the warm-up alone', async () => {
    const harness = createWiringHarness([songTemplate('a')]);
    await harness.handlers.onOpenTemplate('a');
    await harness.handlers.onTogglePlayback();

    await harness.wiring.pauseForBackground();

    expect(harness.session.pauseForBackground).toHaveBeenCalledOnce();
    expect(harness.session.playbackState).toBe('paused');
    expect(harness.warmup.stopForBackground).not.toHaveBeenCalled();
    expect(harness.session.stop).not.toHaveBeenCalled();
    expect(harness.pitchMonitor.stop).not.toHaveBeenCalled();
    expect(harness.stopRecordingIfActive).not.toHaveBeenCalled();
  });

  it('stops the current warm-up, whose background event clears its target note, and leaves the song session alone', async () => {
    const harness = createWiringHarness([warmupTemplate('w')]);
    await harness.handlers.onOpenTemplate('w');
    const { onTargetNote, onProgress } = await playOpenedWarmup(harness);
    onTargetNote('D3');
    harness.warmup.stopForBackground.mockImplementationOnce(() => onProgress({ type: 'backgrounded' }));

    await harness.wiring.pauseForBackground();

    expect(harness.warmup.stopForBackground).toHaveBeenCalledOnce();
    expect(harness.progress.handleWarmupEvent).toHaveBeenLastCalledWith({ type: 'backgrounded' });
    expect(harness.wiring.frameTarget(null)).toBeNull();
    expect(harness.session.pauseForBackground).not.toHaveBeenCalled();
    expect(harness.warmup.stop).not.toHaveBeenCalled();
    expect(harness.pitchMonitor.stop).not.toHaveBeenCalled();
    expect(harness.stopRecordingIfActive).not.toHaveBeenCalled();
  });

  it('does nothing before a template is opened', async () => {
    const harness = createWiringHarness([songTemplate('a')]);

    await harness.wiring.pauseForBackground();

    expect(harness.session.pauseForBackground).not.toHaveBeenCalled();
    expect(harness.warmup.stopForBackground).not.toHaveBeenCalled();
  });

  it('rejects with the failure of the song session pause', async () => {
    const harness = createWiringHarness([songTemplate('a')]);
    await harness.handlers.onOpenTemplate('a');
    const failure = new Error('pause failed');
    harness.session.pauseForBackground.mockRejectedValueOnce(failure);

    await expect(harness.wiring.pauseForBackground()).rejects.toBe(failure);
  });

  it('rejects with the failure of the warm-up stop', async () => {
    const harness = createWiringHarness([warmupTemplate('w')]);
    await harness.handlers.onOpenTemplate('w');
    const failure = new Error('stop failed');
    harness.warmup.stopForBackground.mockImplementationOnce(() => {
      throw failure;
    });

    await expect(harness.wiring.pauseForBackground()).rejects.toBe(failure);
  });
});

// Redesign 2026-11 §5-1: a rest between warm-up passes shows the next pass, the seconds left and the first
// target note of that pass in the lane, like a song rest.
describe('the warm-up rest display', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('counts the rest down with the next pass and its first target note, and clears it when the pass starts', async () => {
    vi.useFakeTimers();
    const harness = createWiringHarness([warmupTemplate('w')]);
    await harness.handlers.onOpenTemplate('w');
    const { onProgress, onRest } = await playOpenedWarmup(harness);
    onProgress({ type: 'pass-start', pass: 1, totalPasses: 4 });

    onRest();
    expect(harness.view.setRestCountdown).toHaveBeenLastCalledWith({ nextPass: 2, remainingMs: 5_000, totalMs: 5_000, firstNote: 'C3' });
    vi.advanceTimersByTime(1_000);
    expect(harness.view.setRestCountdown).toHaveBeenLastCalledWith({ nextPass: 2, remainingMs: 4_000, totalMs: 5_000, firstNote: 'C3' });

    onProgress({ type: 'pass-start', pass: 2, totalPasses: 4 });
    expect(harness.view.setRestCountdown).toHaveBeenLastCalledWith(null);
    const calls = harness.view.setRestCountdown.mock.calls.length;
    vi.advanceTimersByTime(2_000);
    expect(harness.view.setRestCountdown).toHaveBeenCalledTimes(calls);
  });

  it('clears a running rest countdown when practice stops', async () => {
    vi.useFakeTimers();
    const harness = createWiringHarness([warmupTemplate('w')]);
    await harness.handlers.onOpenTemplate('w');
    const { onProgress, onRest } = await playOpenedWarmup(harness);
    onProgress({ type: 'pass-start', pass: 1, totalPasses: 4 });
    onRest();

    await harness.wiring.stopPractice();

    expect(harness.view.setRestCountdown).toHaveBeenLastCalledWith(null);
    const calls = harness.view.setRestCountdown.mock.calls.length;
    vi.advanceTimersByTime(2_000);
    expect(harness.view.setRestCountdown).toHaveBeenCalledTimes(calls);
  });
});

describe('the target of each reported frame (Target-note feedback 1, 5)', () => {
  const REFERENCE = [
    { timeSec: 0, midi: 60, origin: 'analysis' as const, confidence: 0.9 },
    { timeSec: 1, midi: null, origin: 'analysis' as const },
    { timeSec: 2, midi: 64, origin: 'manual' as const }
  ];

  it('is the warm-up note from its start until the pass rest, which clears the lane and leaves the pass alone', async () => {
    const harness = createWiringHarness([warmupTemplate('w')]);
    await harness.handlers.onOpenTemplate('w');
    expect(harness.wiring.frameTarget(null)).toBeNull();
    const { onTargetNote, onRest } = await playOpenedWarmup(harness);

    onTargetNote('C♯3');
    expect(harness.wiring.frameTarget(null)).toEqual({ midi: 49, kind: 'warmup' });
    onTargetNote('D3');
    expect(harness.wiring.frameTarget(12.5)).toEqual({ midi: 50, kind: 'warmup' });
    expect(harness.view.setWarmupTargetNote).toHaveBeenLastCalledWith('D3');
    const passCalls = harness.view.setPracticePass.mock.calls.length;

    onRest();

    expect(harness.wiring.frameTarget(null)).toBeNull();
    expect(harness.view.setWarmupTargetNote).toHaveBeenLastCalledWith(null);
    expect(harness.view.setPracticePass).toHaveBeenCalledTimes(passCalls);
    expect(harness.progress.handleWarmupEvent).not.toHaveBeenCalled();
    onTargetNote('C3');
    expect(harness.wiring.frameTarget(null)).toEqual({ midi: 48, kind: 'warmup' });
  });

  it('keeps the target through a pass start and clears it when the warm-up completes or is interrupted', async () => {
    const harness = createWiringHarness([warmupTemplate('w')]);
    await harness.handlers.onOpenTemplate('w');
    const { onTargetNote, onProgress } = await playOpenedWarmup(harness);

    onTargetNote('E3');
    onProgress({ type: 'pass-start', pass: 2, totalPasses: 4 });
    expect(harness.wiring.frameTarget(null)).toEqual({ midi: 52, kind: 'warmup' });
    onProgress({ type: 'complete', pass: 4, totalPasses: 4 });
    expect(harness.wiring.frameTarget(null)).toBeNull();

    onTargetNote('E3');
    onProgress({ type: 'interrupted' });
    expect(harness.wiring.frameTarget(null)).toBeNull();
    expect(harness.progress.handleWarmupEvent).toHaveBeenCalledTimes(3);
  });

  it('clears the warm-up target when Practice stops, when the warm-up is replayed and when another template opens', async () => {
    const harness = createWiringHarness([warmupTemplate('w'), songTemplate('a', { referencePitches: REFERENCE })]);
    await harness.handlers.onOpenTemplate('w');
    const first = await playOpenedWarmup(harness);
    first.onTargetNote('G3');

    await harness.wiring.stopPractice();
    expect(harness.wiring.frameTarget(null)).toBeNull();

    first.onTargetNote('G3');
    expect(harness.wiring.frameTarget(null)).toEqual({ midi: 55, kind: 'warmup' });
    await playOpenedWarmup(harness);
    expect(harness.wiring.frameTarget(null)).toBeNull();

    first.onTargetNote('G3');
    await harness.handlers.onOpenTemplate('a');
    expect(harness.wiring.frameTarget(0.5)).toEqual({ midi: 60, kind: 'estimate' });
    expect(harness.wiring.frameTarget(null)).toBeNull();
  });

  it('clears a stale warm-up target when a different warm-up is opened', async () => {
    const harness = createWiringHarness([warmupTemplate('w'), warmupTemplate('w2')]);
    await harness.handlers.onOpenTemplate('w');
    const { onTargetNote } = await playOpenedWarmup(harness);
    onTargetNote('A3');
    expect(harness.wiring.frameTarget(null)).toEqual({ midi: 57, kind: 'warmup' });

    await harness.handlers.onOpenTemplate('w2');

    expect(harness.wiring.currentTemplate()).toMatchObject({ id: 'w2' });
    expect(harness.wiring.frameTarget(null)).toBeNull();
  });

  it('gives a song frame the held reference note at the active key, not the requested one', async () => {
    const harness = createWiringHarness([songTemplate('a', { referencePitches: REFERENCE })]);
    await harness.handlers.onOpenTemplate('a');

    harness.handlers.onSemitoneChange(1);
    expect(harness.session.changeSemitone).toHaveBeenLastCalledWith(1);
    expect(harness.wiring.frameTarget(0.5)).toEqual({ midi: 60, kind: 'estimate' });

    harness.setActiveShift(1);
    expect(harness.wiring.frameTarget(0.5)).toEqual({ midi: 61, kind: 'estimate' });
    expect(harness.wiring.frameTarget(2.5)).toEqual({ midi: 65, kind: 'manual' });
    expect(harness.wiring.frameTarget(1.5)).toBeNull();
    expect(harness.wiring.frameTarget(null)).toBeNull();
  });

  it('follows a saved revision of the current song and has no target for a song without references', async () => {
    const harness = createWiringHarness([songTemplate('a', { referencePitches: REFERENCE }), songTemplate('b')]);
    await harness.handlers.onOpenTemplate('a');

    harness.wiring.updateCurrentTemplate(songTemplate('a', { referencePitches: [{ timeSec: 0, midi: 67, origin: 'analysis' }] }));
    expect(harness.wiring.frameTarget(0.5)).toEqual({ midi: 67, kind: 'estimate' });

    await harness.handlers.onOpenTemplate('b');
    expect(harness.wiring.frameTarget(0.5)).toBeNull();
  });

  it('resolves no song target when it is not told the active key', async () => {
    const harness = createWiringHarness([songTemplate('a', { referencePitches: REFERENCE })], { withActiveShift: false });
    await harness.handlers.onOpenTemplate('a');

    expect(harness.wiring.frameTarget(0.5)).toBeNull();
  });
});

describe('one source for the warm-up target shown and judged (redesign §9.5)', () => {
  /** The view shows exactly the note frames are judged against, and the wiring has told the view. */
  function expectShownTargetIsJudged(harness: ReturnType<typeof createWiringHarness>, label: string): void {
    const calls = harness.view.setWarmupTargetNote.mock.calls;
    expect(calls.length, `${label}: the view was never told the target`).toBeGreaterThan(0);
    const shown = calls[calls.length - 1][0] as string | null;
    expect(shown === null ? null : noteToMidi(shown), label).toBe(harness.wiring.frameTarget(null)?.midi ?? null);
  }

  it('clears the shown target with the judged one when a template opens, Practice stops, a replay starts and the warm-up ends', async () => {
    const harness = createWiringHarness([warmupTemplate('w'), songTemplate('a')]);
    await harness.handlers.onOpenTemplate('w');
    expectShownTargetIsJudged(harness, 'open');
    const first = await playOpenedWarmup(harness);
    expectShownTargetIsJudged(harness, 'play');

    first.onTargetNote('D3');
    expect(harness.view.setWarmupTargetNote).toHaveBeenLastCalledWith('D3');
    expectShownTargetIsJudged(harness, 'note');

    await harness.wiring.stopPractice();
    expect(harness.view.setWarmupTargetNote).toHaveBeenLastCalledWith(null);
    expectShownTargetIsJudged(harness, 'stop');

    first.onTargetNote('E3');
    const replay = await playOpenedWarmup(harness);
    expect(harness.view.setWarmupTargetNote).toHaveBeenLastCalledWith(null);
    expectShownTargetIsJudged(harness, 'replay');

    for (const event of [{ type: 'complete', pass: 4, totalPasses: 4 }, { type: 'interrupted' }, { type: 'backgrounded' }] as const) {
      replay.onTargetNote('F3');
      replay.onProgress(event);
      expect(harness.view.setWarmupTargetNote, event.type).toHaveBeenLastCalledWith(null);
      expectShownTargetIsJudged(harness, event.type);
    }

    replay.onTargetNote('G3');
    replay.onProgress({ type: 'pass-start', pass: 2, totalPasses: 4 });
    expect(harness.view.setWarmupTargetNote).toHaveBeenLastCalledWith('G3');
    expectShownTargetIsJudged(harness, 'pass start');

    replay.onRest();
    expectShownTargetIsJudged(harness, 'rest');

    replay.onTargetNote('A3');
    await harness.handlers.onOpenTemplate('a');
    expect(harness.view.setWarmupTargetNote).toHaveBeenLastCalledWith(null);
    expectShownTargetIsJudged(harness, 'switch template');
  });

  it('clears the shown target before the progress presenter sees a run end, and leaves a pass start to the presenter alone', async () => {
    const harness = createWiringHarness([warmupTemplate('w')]);
    await harness.handlers.onOpenTemplate('w');
    const { onTargetNote, onProgress } = await playOpenedWarmup(harness);
    onTargetNote('C3');
    const callsBefore = harness.view.setWarmupTargetNote.mock.calls.length;

    onProgress({ type: 'pass-start', pass: 2, totalPasses: 4 });
    expect(harness.view.setWarmupTargetNote).toHaveBeenCalledTimes(callsBefore);

    onProgress({ type: 'interrupted' });
    expect(harness.view.setWarmupTargetNote).toHaveBeenCalledTimes(callsBefore + 1);
    expect(harness.view.setWarmupTargetNote).toHaveBeenLastCalledWith(null);
    const clearOrder = harness.view.setWarmupTargetNote.mock.invocationCallOrder.at(-1) ?? Number.POSITIVE_INFINITY;
    const presenterOrder = harness.progress.handleWarmupEvent.mock.invocationCallOrder.at(-1) ?? Number.NEGATIVE_INFINITY;
    expect(clearOrder).toBeLessThan(presenterOrder);
  });
});

describe('short reference excursions in judging (redesign §5-4, §9.6)', () => {
  // E4 every 0.15 s with one 0.15 s +12 semitone blip at 1.05 s.
  const WITH_BLIP: ReferencePitchEvent[] = Array.from({ length: 21 }, (_, index) => ({
    timeSec: Number((index * 0.15).toFixed(3)),
    midi: index === 7 ? 76 : 64,
    origin: 'analysis' as const,
    confidence: 0.9
  }));

  it('judges the blip time as having no reference and keeps the stored events as saved', async () => {
    const harness = createWiringHarness([songTemplate('a', { referencePitches: WITH_BLIP })]);
    await harness.handlers.onOpenTemplate('a');

    expect(harness.wiring.frameTarget(0.95)).toEqual({ midi: 64, kind: 'estimate' });
    expect(harness.wiring.frameTarget(1.05)).toBeNull();
    expect(harness.wiring.frameTarget(1.15)).toBeNull();
    expect(harness.wiring.frameTarget(1.2)).toEqual({ midi: 64, kind: 'estimate' });
    expect(harness.wiring.currentTemplate()?.referencePitches?.[7]).toMatchObject({ timeSec: 1.05, midi: 76 });
    expect(harness.session.setTemplate.mock.calls[0]?.[0].referencePitches?.[7]?.midi).toBe(76);
  });

  it('drops the blip of a saved revision of the current song too', async () => {
    const harness = createWiringHarness([songTemplate('a')]);
    await harness.handlers.onOpenTemplate('a');

    harness.wiring.updateCurrentTemplate(songTemplate('a', { referencePitches: WITH_BLIP }));

    expect(harness.wiring.frameTarget(1.1)).toBeNull();
    expect(harness.wiring.frameTarget(1.3)).toEqual({ midi: 64, kind: 'estimate' });
    expect(harness.wiring.currentTemplate()?.referencePitches?.[7]?.midi).toBe(76);
  });

  it('keeps a manual reference note that differs as much as a blip', async () => {
    const manual = WITH_BLIP.map((event, index) => (index === 7 ? { ...event, origin: 'manual' as const } : event));
    const harness = createWiringHarness([songTemplate('a', { referencePitches: manual })]);
    await harness.handlers.onOpenTemplate('a');

    expect(harness.wiring.frameTarget(1.1)).toEqual({ midi: 76, kind: 'manual' });
  });
});

describe('practice wiring for warm-up edits and template deletion on the real store', () => {
  async function createStoreHarness(templates: readonly PracticeTemplate[], overrides: Partial<Pick<PracticeWiringDependencies, 'store'>> = {}) {
    const store = await LocalPracticeStore.open(`practice-wiring-${crypto.randomUUID()}`);
    for (const template of templates) {
      await store.saveTemplate(template);
    }
    const warmup = { play: vi.fn<WarmupAudioEngine['play']>(async () => undefined), stop: vi.fn(), stopForBackground: vi.fn() };
    const view = {
      setPitchShiftCapability: vi.fn(),
      setPlaybackFailure: vi.fn(),
      setPracticePass: vi.fn(),
      setTemplates: vi.fn(),
      setWarmupTargetNote: vi.fn(),
      setWarmupRunActive: vi.fn(),
      setPlaybackState: vi.fn(),
      setRestCountdown: vi.fn(),
      setLastPracticeTemplateId: vi.fn(),
      showLastPracticeSaveFailure: vi.fn()
    };
    const wiring = createPracticeWiring({
      store: overrides.store ?? store,
      audio: { load: vi.fn(async () => 120), unload: vi.fn(), getWaveformPeaks: vi.fn(() => []), preflightPitchShift: vi.fn(async () => ENABLED) },
      session: {
        playbackState: 'idle',
        setTemplate: vi.fn(),
        start: vi.fn(async () => undefined),
        pause: vi.fn(async () => undefined),
        resume: vi.fn(async () => undefined),
        pauseForBackground: vi.fn(async () => undefined),
        stop: vi.fn(),
        changeSemitone: vi.fn(),
        changeTempo: vi.fn(),
        updateSegment: vi.fn()
      },
      warmup,
      pitchMonitor: { stop: vi.fn(async () => undefined) },
      startPractice: vi.fn(async () => songTemplate('started')),
      stopRecordingIfActive: vi.fn(async () => false),
      runtimeLocale: { current: () => 'ja' },
      view: () => view,
      progress: () => ({ beginSongRun: vi.fn(), endSongRun: vi.fn(), handleWarmupEvent: vi.fn() })
    });
    // A saved edit whose list loaded; a stale list fails the test that expects a refreshed one.
    const saveWarmupEdit = async (templateId: string, input: WarmupTemplateInput): Promise<PracticeTemplate> => {
      const saved = await wiring.handlers.onSaveWarmupEdit(templateId, input);
      if ('listRefresh' in saved) {
        throw new Error('the list was not refreshed after the edit');
      }
      return saved;
    };
    return { store, wiring, handlers: wiring.handlers, warmup, view, saveWarmupEdit };
  }

  const EDIT = {
    kind: 'scale', startNote: 'D3', highestNote: 'A#4', stepDegrees: 3, direction: 'up-down', bpm: 100, passes: 12, restSeconds: 1, name: 'Edited scale'
  } as const;

  it('updates a warm-up in place with the same id and creation time and refreshes the list', async () => {
    const harness = await createStoreHarness([{ ...warmupTemplate('w'), createdAt: 5, updatedAt: 5 }]);

    const updated = await harness.saveWarmupEdit('w', EDIT);

    expect(updated).toMatchObject({
      id: 'w',
      type: 'warmup',
      name: 'Edited scale',
      createdAt: 5,
      loopCount: 12,
      restSeconds: 1,
      warmup: { kind: 'scale', startNote: 'D3', highestNote: 'A♯4', stepDegrees: 3, direction: 'up-down', bpm: 100, passes: 12 }
    });
    expect(updated.updatedAt).toBeGreaterThan(5);
    expect(await harness.store.getTemplate('w')).toEqual(updated);
    expect(await harness.store.listTemplates()).toHaveLength(1);
    expect(harness.view.setTemplates).toHaveBeenCalledWith([expect.objectContaining({ id: 'w', name: 'Edited scale' })]);
  });

  it('recomputes the source duration for the edited scale', async () => {
    const harness = await createStoreHarness([warmupTemplate('w')]);

    const updated = await harness.saveWarmupEdit('w', { ...EDIT, startNote: 'C3', highestNote: 'C4', stepDegrees: 2, direction: 'up', bpm: 60, passes: 2, restSeconds: 3 });

    // Eight one-second notes per pass, two passes and one three-second rest.
    expect(updated.source.durationSec).toBe(19);
  });

  it('plays the edited notes the next time the warm-up is opened', async () => {
    const harness = await createStoreHarness([warmupTemplate('w')]);
    await harness.saveWarmupEdit('w', EDIT);

    await harness.handlers.onOpenTemplate('w');
    await harness.handlers.onTogglePlayback();

    expect(harness.warmup.play.mock.calls[0]?.[0]).toMatchObject({ startNote: 'D3', highestNote: 'A♯4', stepDegrees: 3, bpm: 100, passes: 12, restSeconds: 1 });
  });

  it('makes the edited revision current when the edited warm-up is the current template', async () => {
    const harness = await createStoreHarness([warmupTemplate('w')]);
    await harness.handlers.onOpenTemplate('w');

    const updated = await harness.saveWarmupEdit('w', EDIT);

    expect(harness.wiring.currentTemplate()).toEqual(updated);
  });

  it('rejects an edit of a warm-up deleted meanwhile and does not recreate it', async () => {
    const harness = await createStoreHarness([warmupTemplate('w')]);
    await harness.store.deleteTemplate('w');

    await expect(harness.handlers.onSaveWarmupEdit('w', EDIT)).rejects.toMatchObject({ name: 'TemplateNotFoundError' });

    expect(await harness.store.getTemplate('w')).toBeNull();
    expect(await harness.store.listTemplates()).toEqual([]);
  });

  it('composes the name of an edit saved without one in the current locale', async () => {
    const harness = await createStoreHarness([warmupTemplate('w')]);
    const { name: _name, ...unnamed } = EDIT;

    const updated = await harness.saveWarmupEdit('w', unnamed);

    expect(updated.name).toBe('ピアノスケール · D3–A♯4 · 3度 · 往復');
  });

  it('reports a warm-up edit whose list refresh failed as saved with a stale list', async () => {
    const real = await LocalPracticeStore.open(`practice-wiring-${crypto.randomUUID()}`);
    await real.saveTemplate({ ...warmupTemplate('w'), createdAt: 5, updatedAt: 5 });
    const failingList = Object.assign(Object.create(real) as LocalPracticeStore, {
      listTemplates: async () => {
        throw new Error('IndexedDB internal detail');
      }
    });
    const harness = await createStoreHarness([], { store: failingList });

    const saved = await harness.handlers.onSaveWarmupEdit('w', EDIT);

    expect(saved).toEqual({
      template: expect.objectContaining({ id: 'w', name: 'Edited scale', createdAt: 5 }),
      listRefresh: 'list-refresh-failed'
    });
    expect(await real.getTemplate('w')).toMatchObject({ id: 'w', name: 'Edited scale', loopCount: 12 });
    expect(harness.view.setTemplates).not.toHaveBeenCalled();
  });

  it('composes a default name for a warm-up started without one in the current locale', async () => {
    const harness = await createStoreHarness([]);

    const started = await harness.handlers.onStartWarmup({ kind: 'scale', startNote: 'C3', highestNote: 'C4', stepDegrees: 2, direction: 'up', bpm: 80, passes: 2, restSeconds: 2 });

    expect(started?.name).toBe('ピアノスケール · C3–C4 · 2度 · 上行');
  });

  it('deletes a template and refreshes the list', async () => {
    const harness = await createStoreHarness([warmupTemplate('w'), songTemplate('s')]);

    await expect(harness.handlers.onDeleteTemplate('w')).resolves.toBeUndefined();

    expect(await harness.store.getTemplate('w')).toBeNull();
    expect(harness.view.setTemplates).toHaveBeenCalledWith([expect.objectContaining({ id: 's' })]);
  });

  it('reports a deletion whose list refresh failed as deleted with a stale list', async () => {
    const real = await LocalPracticeStore.open(`practice-wiring-${crypto.randomUUID()}`);
    await real.saveTemplate(warmupTemplate('w'));
    const failingList = Object.assign(Object.create(real) as LocalPracticeStore, {
      listTemplates: async () => {
        throw new Error('IndexedDB internal detail');
      }
    });
    const harness = await createStoreHarness([], { store: failingList });

    await expect(harness.handlers.onDeleteTemplate('w')).resolves.toBe('list-refresh-failed');

    expect(await real.getTemplate('w')).toBeNull();
    expect(harness.view.setTemplates).not.toHaveBeenCalled();
  });
});

describe('practice range moves in the wiring (Practice range fine-tune 3, 4)', () => {
  const S0 = { startSec: 10, endSec: 20, sourceDurationSec: 120 };
  const S1 = { startSec: 10, endSec: 19.9, sourceDurationSec: 120 };
  const S2 = { startSec: 10, endSec: 19.8, sourceDurationSec: 120 };
  const S3 = { startSec: 10, endSec: 19.7, sourceDurationSec: 120 };

  interface PendingRangeSave {
    templateId: string;
    segment: PracticeTemplate['segment'];
    resolve(): void;
    reject(error: unknown): void;
  }

  function createRangeHarness(options: Pick<WiringHarnessOptions, 'listTemplates'> & { templates?: PracticeTemplate[] } = {}) {
    const saves: PendingRangeSave[] = [];
    const updateTemplateSegment = vi.fn((templateId: string, segment: PracticeTemplate['segment'], updatedAt: number) => new Promise<PracticeTemplate>((resolve, reject) => {
      saves.push({
        templateId,
        segment,
        resolve: () => resolve(songTemplate(templateId, { segment, updatedAt })),
        reject
      });
    }));
    const { templates = [songTemplate('a', { segment: S0 }), songTemplate('b')], ...harnessOptions } = options;
    const harness = createWiringHarness(templates, { updateTemplateSegment, ...harnessOptions });
    const sessionSegments = () => harness.session.updateSegment.mock.calls.map(([segment]) => segment);
    return { ...harness, saves, updateTemplateSegment, sessionSegments };
  }

  it('moves the session range at once and saves the moved range to the template in place', async () => {
    const harness = createRangeHarness();
    await harness.handlers.onOpenTemplate('a');

    const moved = harness.handlers.onPracticeRangeChange('a', S1);

    expect(harness.sessionSegments()).toEqual([S1]);
    expect(harness.updateTemplateSegment).toHaveBeenCalledWith('a', S1, expect.any(Number));
    harness.view.setTemplates.mockClear();
    harness.saves[0]?.resolve();
    await expect(moved).resolves.toMatchObject({ id: 'a', segment: S1 });
    expect(harness.view.setTemplates).toHaveBeenCalledOnce();
    expect(harness.session.setTemplate).toHaveBeenCalledOnce();
    expect(harness.session.stop).not.toHaveBeenCalled();
  });

  it('serializes the saves of a template and saves only the latest of rapid moves', async () => {
    const harness = createRangeHarness();
    await harness.handlers.onOpenTemplate('a');

    const first = harness.handlers.onPracticeRangeChange('a', S1);
    const second = harness.handlers.onPracticeRangeChange('a', S2);
    const third = harness.handlers.onPracticeRangeChange('a', S3);

    expect(harness.updateTemplateSegment).toHaveBeenCalledOnce();
    expect(harness.sessionSegments()).toEqual([S1, S2, S3]);
    harness.saves[0]?.resolve();
    await expect(first).resolves.toMatchObject({ segment: S1 });
    await expect(second).resolves.toBe('superseded');
    await vi.waitFor(() => expect(harness.updateTemplateSegment).toHaveBeenCalledTimes(2));
    expect(harness.saves[1]?.segment).toEqual(S3);
    harness.saves[1]?.resolve();
    await expect(third).resolves.toMatchObject({ segment: S3 });
    expect(harness.sessionSegments()).toEqual([S1, S2, S3]);
  });

  it('reverts the session to the last stored range when a save fails and no newer move is pending', async () => {
    const harness = createRangeHarness();
    await harness.handlers.onOpenTemplate('a');

    const first = harness.handlers.onPracticeRangeChange('a', S1);
    harness.saves[0]?.resolve();
    await first;
    const second = harness.handlers.onPracticeRangeChange('a', S2);
    harness.saves[1]?.reject(new Error('quota exceeded'));

    await expect(second).rejects.toThrow('quota exceeded');
    expect(harness.sessionSegments()).toEqual([S1, S2, S1]);
  });

  it('reverts a failed first move to the range the template was opened with', async () => {
    const harness = createRangeHarness();
    await harness.handlers.onOpenTemplate('a');

    const moved = harness.handlers.onPracticeRangeChange('a', S1);
    harness.saves[0]?.reject(new Error('quota exceeded'));

    await expect(moved).rejects.toThrow('quota exceeded');
    expect(harness.sessionSegments()).toEqual([S1, S0]);
  });

  it('does not revert a failed save while a newer move is pending, and saves that newer range', async () => {
    const harness = createRangeHarness();
    await harness.handlers.onOpenTemplate('a');

    const first = harness.handlers.onPracticeRangeChange('a', S1);
    const second = harness.handlers.onPracticeRangeChange('a', S2);
    harness.saves[0]?.reject(new Error('quota exceeded'));

    await expect(first).resolves.toBe('superseded');
    await vi.waitFor(() => expect(harness.updateTemplateSegment).toHaveBeenCalledTimes(2));
    expect(harness.saves[1]?.segment).toEqual(S2);
    harness.saves[1]?.resolve();
    await expect(second).resolves.toMatchObject({ segment: S2 });
    expect(harness.sessionSegments()).toEqual([S1, S2]);
  });

  it('keeps a newer pending range when an older save succeeds, and reverts a later failure to the older stored range', async () => {
    const harness = createRangeHarness();
    await harness.handlers.onOpenTemplate('a');

    const first = harness.handlers.onPracticeRangeChange('a', S1);
    const second = harness.handlers.onPracticeRangeChange('a', S2);
    harness.saves[0]?.resolve();
    await expect(first).resolves.toMatchObject({ segment: S1 });

    expect(harness.sessionSegments()).toEqual([S1, S2]);
    await vi.waitFor(() => expect(harness.updateTemplateSegment).toHaveBeenCalledTimes(2));
    harness.saves[1]?.reject(new Error('quota exceeded'));
    await expect(second).rejects.toThrow('quota exceeded');
    expect(harness.sessionSegments()).toEqual([S1, S2, S1]);
  });

  it('reports a save whose list refresh failed as saved with a stale list, without reverting', async () => {
    const harness = createRangeHarness({ listTemplates: async () => {
      throw new Error('list unavailable');
    } });
    await harness.handlers.onOpenTemplate('a');

    const moved = harness.handlers.onPracticeRangeChange('a', S1);
    harness.saves[0]?.resolve();

    await expect(moved).resolves.toEqual({ template: expect.objectContaining({ segment: S1 }), listRefresh: 'list-refresh-failed' });
    expect(harness.sessionSegments()).toEqual([S1]);
  });

  it('refreshes the template list for a save that succeeds after the student left Practice', async () => {
    const harness = createRangeHarness();
    await harness.handlers.onOpenTemplate('a');
    const moved = harness.handlers.onPracticeRangeChange('a', S1);
    await harness.handlers.onLeavePractice();
    harness.view.setTemplates.mockClear();

    harness.saves[0]?.resolve();

    await expect(moved).resolves.toMatchObject({ segment: S1 });
    expect(harness.view.setTemplates).toHaveBeenCalledOnce();
  });

  it('opens the template only after its pending range save settled', async () => {
    const harness = createRangeHarness();
    await harness.handlers.onOpenTemplate('a');
    harness.audio.load.mockClear();
    void harness.handlers.onPracticeRangeChange('a', S1);

    const reopened = harness.handlers.onOpenTemplate('a');
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(harness.audio.load).not.toHaveBeenCalled();
    expect(harness.session.setTemplate).toHaveBeenCalledOnce();
    harness.saves[0]?.resolve();

    await expect(reopened).resolves.toMatchObject({ id: 'a' });
    expect(harness.session.setTemplate).toHaveBeenCalledTimes(2);
  });

  it('reads the template to edit only after its pending range save settled', async () => {
    const harness = createRangeHarness();
    await harness.handlers.onOpenTemplate('a');
    void harness.handlers.onPracticeRangeChange('a', S1);
    let editSettled = false;

    const edited = Promise.resolve(harness.handlers.onEditTemplate('a')).finally(() => {
      editSettled = true;
    });
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(editSettled).toBe(false);
    harness.saves[0]?.resolve();

    await expect(edited).resolves.toMatchObject({ id: 'a' });
  });

  it('lets a newer open win over an open that waits for a pending range save', async () => {
    const harness = createRangeHarness();
    await harness.handlers.onOpenTemplate('a');
    void harness.handlers.onPracticeRangeChange('a', S1);

    const reopenedA = harness.handlers.onOpenTemplate('a');
    await expect(harness.handlers.onOpenTemplate('b')).resolves.toMatchObject({ id: 'b' });
    harness.saves[0]?.resolve();

    await expect(reopenedA).resolves.toBeNull();
    expect(harness.session.setTemplate.mock.calls.map(([template]) => template.id)).toEqual(['a', 'b']);
  });

  it('lets an open of B win over an edit that waits for a pending range save, even when B loads late', async () => {
    const harness = createRangeHarness();
    await harness.handlers.onOpenTemplate('a');
    void harness.handlers.onPracticeRangeChange('a', S1);
    let releaseLoad: () => void = () => undefined;
    harness.audio.load.mockImplementationOnce(() => new Promise<number>((resolve) => {
      releaseLoad = () => resolve(120);
    }));

    const edited = Promise.resolve(harness.handlers.onEditTemplate('a'));
    const openedB = harness.handlers.onOpenTemplate('b');
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    harness.saves[0]?.resolve();

    await expect(edited).resolves.toBe('superseded');
    releaseLoad();
    await expect(openedB).resolves.toMatchObject({ id: 'b' });
    expect(harness.session.setTemplate.mock.calls.map(([template]) => template.id)).toEqual(['a', 'b']);
  });

  it('reverts a failed save of a reopened template to the range it was reopened with, after the Editor changed it between visits', async () => {
    const editable = songTemplate('a', { segment: S0 });
    const harness = createRangeHarness({ templates: [editable, songTemplate('b')] });
    await harness.handlers.onOpenTemplate('a');
    const first = harness.handlers.onPracticeRangeChange('a', S1);
    harness.saves[0]?.resolve();
    await first;
    // The Editor stores another range between the two visits.
    editable.segment = S3;

    await harness.handlers.onOpenTemplate('a');
    const moved = harness.handlers.onPracticeRangeChange('a', S2);
    harness.saves[1]?.reject(new Error('quota exceeded'));

    await expect(moved).rejects.toThrow('quota exceeded');
    expect(harness.sessionSegments()).toEqual([S1, S2, S3]);
  });

  it('reopens a template at once when none of its range saves is pending', async () => {
    const harness = createRangeHarness();
    await harness.handlers.onOpenTemplate('a');
    const moved = harness.handlers.onPracticeRangeChange('a', S1);
    harness.saves[0]?.resolve();
    await moved;

    await expect(harness.handlers.onOpenTemplate('a')).resolves.toMatchObject({ id: 'a' });
    expect(harness.session.setTemplate).toHaveBeenCalledTimes(2);
  });

  it('does not move the session of another template that became current when a save of the previous one fails', async () => {
    const harness = createRangeHarness();
    await harness.handlers.onOpenTemplate('a');
    const moved = harness.handlers.onPracticeRangeChange('a', S1);
    await harness.handlers.onOpenTemplate('b');

    harness.saves[0]?.reject(new Error('quota exceeded'));

    await expect(moved).rejects.toThrow('quota exceeded');
    expect(harness.sessionSegments()).toEqual([S1]);
  });
});

// Redesign 2026-11 §5-5 "R1-3 구현 기준": saved sections, key and tempo are saved to the song in the order
// they were asked for, each kind reverting on its own failure, opens wait for all of them, and a song opened
// in Practice becomes the last practice song. The real wiring runs on an in-memory store whose writes
// settle when a test says so.
describe('saved sections, key and tempo saves and the last practice song (redesign §5-5 R1-3)', () => {
  const SECTION_A = { id: 'sec-a', name: 'Chorus', startSec: 10, endSec: 20, memo: '' };
  const SECTION_B = { id: 'sec-b', name: 'Bridge', startSec: 30, endSec: 40, memo: 'breathe' };
  const RANGE = { startSec: 10, endSec: 19.9, sourceDurationSec: 120 };

  type WriteKind = 'segment' | 'sections' | 'playback' | 'last-practice';
  interface PendingWrite {
    kind: WriteKind;
    templateId: string;
    payload: unknown;
    resolve(): void;
    reject(error: unknown): void;
  }

  /** A store that keeps its records in memory; every write waits until the test settles it. */
  function createFakeStore(templates: readonly PracticeTemplate[]) {
    const records = new Map(templates.map((template) => [template.id, template]));
    const writes: PendingWrite[] = [];
    let lastPractice: string | null = null;
    const record = (templateId: string): PracticeTemplate => {
      const template = records.get(templateId);
      if (!template) {
        throw new Error(`no template ${templateId}`);
      }
      return template;
    };
    const write = <T>(kind: WriteKind, templateId: string, payload: unknown, apply: () => T) => new Promise<T>((resolve, reject) => {
      writes.push({ kind, templateId, payload, resolve: () => resolve(apply()), reject });
    });
    const update = (templateId: string, changes: Partial<PracticeTemplate>): PracticeTemplate => {
      const updated = { ...record(templateId), ...changes };
      records.set(templateId, updated);
      return updated;
    };
    const store: PracticeWiringDependencies['store'] = {
      getTemplate: async (templateId) => records.get(templateId) ?? null,
      getSourceBlob: async (templateId) => (records.get(templateId)?.type === 'song' && templateId !== 'no-source' ? new Blob([templateId], { type: 'audio/mpeg' }) : null),
      saveTemplate: async (template) => {
        records.set(template.id, template);
      },
      listTemplates: async () => [...records.values()],
      deleteTemplate: async (templateId) => {
        records.delete(templateId);
      },
      updateWarmupTemplate: async () => {
        throw new Error('this store edits no warm-up');
      },
      updateTemplateSegment: (templateId, segment, updatedAt) => write('segment', templateId, segment, () => update(templateId, { segment, updatedAt })),
      updateTemplateSections: (templateId, sections, updatedAt) => write('sections', templateId, sections, () => update(templateId, { sections, updatedAt })),
      updateTemplatePlayback: (templateId, playback, updatedAt) => write('playback', templateId, playback, () => update(templateId, { ...playback, updatedAt })),
      setLastPracticeTemplateId: (templateId) => write('last-practice', templateId, templateId, () => {
        lastPractice = templateId;
      })
    };
    return {
      store,
      records,
      writes,
      lastPractice: () => lastPractice,
      /** The writes of one kind, in the order they reached the store. */
      writesOf: (kind: WriteKind) => writes.filter((pending) => pending.kind === kind)
    };
  }

  function createHarness(templates: readonly PracticeTemplate[], options: { realSession?: boolean } = {}) {
    const fake = createFakeStore(templates);
    const plays: Array<{ semitoneShift: number; tempoRate: number; onEnded: () => void }> = [];
    const realSession = new LocalPracticeSession({
      play: vi.fn(async (request: { semitoneShift: number; tempoRate: number; onEnded: () => void }) => {
        plays.push(request);
        return 'started' as const;
      }),
      stop: vi.fn()
    });
    const harness = createWiringHarness([], options.realSession ? { session: realSession } : {});
    const wiring = createPracticeWiring({
      store: fake.store,
      audio: harness.audio,
      session: options.realSession ? realSession : harness.session,
      warmup: harness.warmup,
      pitchMonitor: harness.pitchMonitor,
      startPractice: vi.fn(async () => {
        const started = songTemplate('started');
        fake.records.set(started.id, started);
        return started;
      }),
      stopRecordingIfActive: async () => false,
      runtimeLocale: { current: () => 'en' },
      view: () => harness.view,
      progress: () => harness.progress,
      activeSemitoneShift: () => realSession.activeSemitoneShift
    });
    return { ...fake, wiring, handlers: wiring.handlers, view: harness.view, session: harness.session, audio: harness.audio, realSession, plays };
  }

  async function ticks(rounds = 3): Promise<void> {
    for (let round = 0; round < rounds; round += 1) {
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
    }
  }

  describe('section saves next to range saves (w1, w2)', () => {
    it('lands a section save and a range save of one song both, one after the other, neither superseding the other', async () => {
      const harness = createHarness([songTemplate('a')]);
      await harness.handlers.onOpenTemplate('a');
      harness.writes.splice(0);

      const sections = harness.handlers.onPracticeSectionsChange('a', [SECTION_A]);
      const range = harness.handlers.onPracticeRangeChange('a', RANGE);

      expect(harness.writes.map((pending) => pending.kind)).toEqual(['sections']);
      harness.writes[0]?.resolve();
      await expect(sections).resolves.toMatchObject({ id: 'a', sections: [SECTION_A] });
      await vi.waitFor(() => expect(harness.writesOf('segment')).toHaveLength(1));
      harness.writesOf('segment')[0]?.resolve();
      await expect(range).resolves.toMatchObject({ id: 'a', segment: RANGE });
      expect(harness.records.get('a')).toMatchObject({ segment: RANGE, sections: [SECTION_A] });
    });

    it('writes the latest whole list once the earlier write settled and skips the lists a newer one replaced', async () => {
      const harness = createHarness([songTemplate('a')]);
      await harness.handlers.onOpenTemplate('a');
      harness.writes.splice(0);

      const first = harness.handlers.onPracticeSectionsChange('a', [SECTION_A]);
      const second = harness.handlers.onPracticeSectionsChange('a', [SECTION_A, SECTION_B]);
      const third = harness.handlers.onPracticeSectionsChange('a', [SECTION_B]);

      expect(harness.writesOf('sections')).toHaveLength(1);
      harness.writes[0]?.resolve();
      await expect(first).resolves.toMatchObject({ sections: [SECTION_A] });
      await expect(second).resolves.toBe('superseded');
      await vi.waitFor(() => expect(harness.writesOf('sections')).toHaveLength(2));
      expect(harness.writesOf('sections')[1]?.payload).toEqual([SECTION_B]);
      harness.writesOf('sections')[1]?.resolve();
      await expect(third).resolves.toMatchObject({ sections: [SECTION_B] });
    });

    it('lets a newer pending list decide when an older section save fails', async () => {
      const harness = createHarness([songTemplate('a')]);
      await harness.handlers.onOpenTemplate('a');
      harness.writes.splice(0);

      const failing = harness.handlers.onPracticeSectionsChange('a', [SECTION_A]);
      const newer = harness.handlers.onPracticeSectionsChange('a', [SECTION_B]);
      harness.writes[0]?.reject(new Error('quota exceeded'));

      await expect(failing).resolves.toBe('superseded');
      await vi.waitFor(() => expect(harness.writesOf('sections')).toHaveLength(2));
      harness.writesOf('sections')[1]?.resolve();
      await expect(newer).resolves.toMatchObject({ sections: [SECTION_B] });
    });

    it('rejects a failed section save with no newer list pending, so the app reverts to the stored list', async () => {
      const harness = createHarness([songTemplate('a', { sections: [SECTION_A] })]);
      await harness.handlers.onOpenTemplate('a');
      harness.writes.splice(0);

      const failing = harness.handlers.onPracticeSectionsChange('a', [SECTION_A, SECTION_B]);
      harness.writes[0]?.reject(new Error('quota exceeded'));

      await expect(failing).rejects.toThrow('quota exceeded');
      expect(harness.records.get('a')?.sections).toEqual([SECTION_A]);
    });

    it('never supersedes a range save by a newer section save, nor a section save by a newer range save', async () => {
      const harness = createHarness([songTemplate('a')]);
      await harness.handlers.onOpenTemplate('a');
      harness.writes.splice(0);

      const range = harness.handlers.onPracticeRangeChange('a', RANGE);
      const sections = harness.handlers.onPracticeSectionsChange('a', [SECTION_A]);
      const laterRange = harness.handlers.onPracticeRangeChange('a', null);
      harness.writes[0]?.resolve();

      await expect(range).resolves.toMatchObject({ segment: RANGE });
      await vi.waitFor(() => expect(harness.writesOf('sections')).toHaveLength(1));
      harness.writesOf('sections')[0]?.resolve();
      await expect(sections).resolves.toMatchObject({ sections: [SECTION_A] });
      await vi.waitFor(() => expect(harness.writesOf('segment')).toHaveLength(2));
      harness.writesOf('segment')[1]?.resolve();
      await expect(laterRange).resolves.toMatchObject({ segment: null, sections: [SECTION_A] });
    });

    it('rejects a section save of a song that was never opened', async () => {
      const harness = createHarness([songTemplate('a')]);

      await expect(harness.handlers.onPracticeSectionsChange('a', [SECTION_A])).rejects.toThrow();
      expect(harness.writes).toHaveLength(0);
    });
  });

  describe('opens wait for every pending save of the song (w3)', () => {
    it.each([
      ['a section save', (harness: ReturnType<typeof createHarness>) => void harness.handlers.onPracticeSectionsChange('a', [SECTION_A])],
      ['a key save', (harness: ReturnType<typeof createHarness>) => void harness.handlers.onSemitoneChange(1)],
      ['a tempo save', (harness: ReturnType<typeof createHarness>) => void harness.handlers.onTempoRateChange(0.8)],
      ['a range save', (harness: ReturnType<typeof createHarness>) => void harness.handlers.onPracticeRangeChange('a', RANGE)]
    ])('opens and edits the song only after %s settled', async (_name, save) => {
      const harness = createHarness([songTemplate('a')]);
      await harness.handlers.onOpenTemplate('a');
      harness.writes.splice(0);
      harness.audio.load.mockClear();
      save(harness);

      const reopened = harness.handlers.onOpenTemplate('a');
      await ticks();
      expect(harness.audio.load).not.toHaveBeenCalled();
      harness.writes[0]?.resolve();
      await expect(reopened).resolves.toMatchObject({ id: 'a' });
      expect(harness.audio.load).toHaveBeenCalledOnce();

      harness.writes.splice(0);
      save(harness);
      const edited = Promise.resolve(harness.handlers.onEditTemplate('a'));
      await ticks();
      let read = false;
      void edited.then(() => {
        read = true;
      });
      await ticks();
      expect(read).toBe(false);
      harness.writes.find((pending) => pending.kind !== 'last-practice')?.resolve();
      await expect(edited).resolves.toMatchObject({ id: 'a' });
    });
  });

  describe('a section save that settles after the student left Practice (w4)', () => {
    it('lists the saved sections on Home and resolves the save', async () => {
      const harness = createHarness([songTemplate('a')]);
      await harness.handlers.onOpenTemplate('a');
      const saving = harness.handlers.onPracticeSectionsChange('a', [SECTION_A]);
      await harness.handlers.onLeavePractice();
      harness.view.setTemplates.mockClear();

      harness.writesOf('sections')[0]?.resolve();

      await expect(saving).resolves.toMatchObject({ sections: [SECTION_A] });
      expect(harness.view.setTemplates).toHaveBeenCalledOnce();
      expect(harness.view.setTemplates.mock.calls[0]?.[0]).toEqual([expect.objectContaining({ id: 'a', sections: [SECTION_A] })]);
    });

    it('reports a section save whose list refresh failed as saved with a stale list', async () => {
      const harness = createHarness([songTemplate('a')]);
      await harness.handlers.onOpenTemplate('a');
      harness.store.listTemplates = async () => {
        throw new Error('list unavailable');
      };
      const saving = harness.handlers.onPracticeSectionsChange('a', [SECTION_A]);
      harness.writesOf('sections')[0]?.resolve();

      await expect(saving).resolves.toEqual({ template: expect.objectContaining({ sections: [SECTION_A] }), listRefresh: 'list-refresh-failed' });
    });
  });

  describe('the last practice song (w5)', () => {
    it('stores a song Practice shows after an open and tells the app once it is stored', async () => {
      const harness = createHarness([songTemplate('a')]);
      await harness.handlers.onOpenTemplate('a');
      expect(harness.writesOf('last-practice')).toHaveLength(0);

      harness.handlers.onPracticeSongOpened('a');

      expect(harness.writesOf('last-practice').map((pending) => pending.payload)).toEqual(['a']);
      expect(harness.view.setLastPracticeTemplateId).not.toHaveBeenCalled();
      harness.writesOf('last-practice')[0]?.resolve();
      await vi.waitFor(() => expect(harness.view.setLastPracticeTemplateId).toHaveBeenCalledWith('a'));
      expect(harness.lastPractice()).toBe('a');
    });

    it('stores a new song once its start opened it in Practice', async () => {
      const harness = createHarness([]);
      await harness.handlers.onStartPractice(practiceStartInput());

      harness.handlers.onPracticeSongOpened('started');

      expect(harness.writesOf('last-practice').map((pending) => pending.payload)).toEqual(['started']);
    });

    it('stores no warm-up, and no song other than the current one, such as one whose open failed or was superseded', async () => {
      const harness = createHarness([warmupTemplate('w'), songTemplate('no-source'), songTemplate('a'), songTemplate('b')]);

      await harness.handlers.onOpenTemplate('w');
      harness.handlers.onPracticeSongOpened('w');
      await expect(harness.handlers.onOpenTemplate('no-source')).rejects.toThrow();
      harness.handlers.onPracticeSongOpened('no-source');
      const superseded = harness.handlers.onOpenTemplate('a');
      const newer = harness.handlers.onOpenTemplate('b');
      await expect(superseded).resolves.toBeNull();
      await expect(newer).resolves.toMatchObject({ id: 'b' });
      harness.handlers.onPracticeSongOpened('a');

      expect(harness.writesOf('last-practice')).toHaveLength(0);
    });

    it('stores no song whose decode failed', async () => {
      const harness = createHarness([songTemplate('a')]);
      harness.audio.load.mockRejectedValueOnce(new Error('decode failed'));

      await expect(harness.handlers.onOpenTemplate('a')).rejects.toThrow('decode failed');
      harness.handlers.onPracticeSongOpened('a');

      expect(harness.writesOf('last-practice')).toHaveLength(0);
    });

    it('says the last practice song was not stored when its write fails', async () => {
      const harness = createHarness([songTemplate('a')]);
      await harness.handlers.onOpenTemplate('a');
      harness.handlers.onPracticeSongOpened('a');

      harness.writesOf('last-practice')[0]?.reject(new Error('quota exceeded'));

      await vi.waitFor(() => expect(harness.view.showLastPracticeSaveFailure).toHaveBeenCalledOnce());
      expect(harness.view.setLastPracticeTemplateId).not.toHaveBeenCalled();
    });

    it('reports only the latest of two last practice writes', async () => {
      const harness = createHarness([songTemplate('a'), songTemplate('b')]);
      await harness.handlers.onOpenTemplate('a');
      harness.handlers.onPracticeSongOpened('a');
      await harness.handlers.onOpenTemplate('b');
      harness.handlers.onPracticeSongOpened('b');

      harness.writesOf('last-practice')[0]?.reject(new Error('quota exceeded'));
      harness.writesOf('last-practice')[1]?.resolve();

      await vi.waitFor(() => expect(harness.view.setLastPracticeTemplateId).toHaveBeenCalledWith('b'));
      expect(harness.view.showLastPracticeSaveFailure).not.toHaveBeenCalled();
    });

    it('never tells the app an older last practice song whose write settles after the newer one', async () => {
      const harness = createHarness([songTemplate('a'), songTemplate('b')]);
      await harness.handlers.onOpenTemplate('a');
      harness.handlers.onPracticeSongOpened('a');
      await harness.handlers.onOpenTemplate('b');
      harness.handlers.onPracticeSongOpened('b');

      harness.writesOf('last-practice')[1]?.resolve();
      await vi.waitFor(() => expect(harness.view.setLastPracticeTemplateId).toHaveBeenCalledWith('b'));
      harness.writesOf('last-practice')[0]?.resolve();
      await ticks();

      expect(harness.view.setLastPracticeTemplateId.mock.calls).toEqual([['b']]);
    });
  });

  describe('key and tempo saved to the song (w6, w7)', () => {
    it('stores a tempo change and then a key change as separate field writes, keeping both latest values', async () => {
      const harness = createHarness([songTemplate('a', { semitoneShift: 0, tempoRate: 1 })]);
      await harness.handlers.onOpenTemplate('a');
      harness.writes.splice(0);

      const tempo = harness.handlers.onTempoRateChange(0.75);
      const key = harness.handlers.onSemitoneChange(1);
      harness.writes[0]?.resolve();
      await expect(tempo).resolves.toMatchObject({ tempoRate: 0.75 });
      await vi.waitFor(() => expect(harness.writesOf('playback')).toHaveLength(2));
      harness.writesOf('playback')[1]?.resolve();
      await expect(key).resolves.toMatchObject({ semitoneShift: 1, tempoRate: 0.75 });

      expect(harness.writesOf('playback').map((pending) => pending.payload)).toEqual([{ tempoRate: 0.75 }, { semitoneShift: 1 }]);
      expect(harness.records.get('a')).toMatchObject({ semitoneShift: 1, tempoRate: 0.75 });
    });

    it('saves a key reset to the original key', async () => {
      const harness = createHarness([songTemplate('a', { semitoneShift: 3 })]);
      await harness.handlers.onOpenTemplate('a');
      harness.writes.splice(0);

      const reset = harness.handlers.onResetSemitone();
      harness.writes[0]?.resolve();

      await expect(reset).resolves.toMatchObject({ semitoneShift: 0 });
      expect(harness.writes[0]?.payload).toEqual({ semitoneShift: 0 });
    });

    it('reverts the requested key to the stored one when its save fails with no newer key pending, and the next pass plays it', async () => {
      const harness = createHarness([songTemplate('a', { semitoneShift: 0, restSeconds: 0 })], { realSession: true });
      await harness.handlers.onOpenTemplate('a');
      await harness.handlers.onTogglePlayback();
      await vi.waitFor(() => expect(harness.plays).toHaveLength(1));
      harness.writes.splice(0);

      const key = harness.handlers.onSemitoneChange(1);
      harness.writes[0]?.reject(new Error('quota exceeded'));
      await expect(key).rejects.toThrow('quota exceeded');

      harness.plays[0]?.onEnded();
      await vi.waitFor(() => expect(harness.plays).toHaveLength(2));
      expect(harness.plays[1]).toMatchObject({ semitoneShift: 0 });
      // The next change goes on from the stored key.
      void harness.handlers.onSemitoneChange(-1);
      harness.writes[1]?.resolve();
      harness.plays[1]?.onEnded();
      await vi.waitFor(() => expect(harness.plays).toHaveLength(3));
      expect(harness.plays[2]).toMatchObject({ semitoneShift: -1 });
    });

    it('keeps a newer pending key when an older key save fails', async () => {
      const harness = createHarness([songTemplate('a')], { realSession: true });
      await harness.handlers.onOpenTemplate('a');
      harness.writes.splice(0);

      const first = harness.handlers.onSemitoneChange(1);
      const second = harness.handlers.onSemitoneChange(1);
      harness.writes[0]?.reject(new Error('quota exceeded'));

      await expect(first).resolves.toBe('superseded');
      await vi.waitFor(() => expect(harness.writesOf('playback')).toHaveLength(2));
      expect(harness.writesOf('playback')[1]?.payload).toEqual({ semitoneShift: 2 });
      harness.writesOf('playback')[1]?.resolve();
      await expect(second).resolves.toMatchObject({ semitoneShift: 2 });
    });

    it('reverts a failed tempo save to the stored tempo for the next pass', async () => {
      const harness = createHarness([songTemplate('a', { tempoRate: 0.9, restSeconds: 0 })], { realSession: true });
      await harness.handlers.onOpenTemplate('a');
      await harness.handlers.onTogglePlayback();
      await vi.waitFor(() => expect(harness.plays).toHaveLength(1));
      harness.writes.splice(0);

      const tempo = harness.handlers.onTempoRateChange(0.6);
      harness.writes[0]?.reject(new Error('quota exceeded'));
      await expect(tempo).rejects.toThrow('quota exceeded');

      harness.plays[0]?.onEnded();
      await vi.waitFor(() => expect(harness.plays).toHaveLength(2));
      expect(harness.plays[1]).toMatchObject({ tempoRate: 0.9 });
    });

    it('reverts a failed key or tempo save to the value the last successful save stored, not the one the song opened with', async () => {
      const harness = createHarness([songTemplate('a', { semitoneShift: 0, tempoRate: 1, restSeconds: 0 })], { realSession: true });
      await harness.handlers.onOpenTemplate('a');
      await harness.handlers.onTogglePlayback();
      await vi.waitFor(() => expect(harness.plays).toHaveLength(1));
      harness.writes.splice(0);

      const storedKey = harness.handlers.onSemitoneChange(1);
      harness.writes[0]?.resolve();
      await expect(storedKey).resolves.toMatchObject({ semitoneShift: 1 });
      const storedTempo = harness.handlers.onTempoRateChange(0.8);
      harness.writes[1]?.resolve();
      await expect(storedTempo).resolves.toMatchObject({ tempoRate: 0.8 });
      const failedKey = harness.handlers.onSemitoneChange(1);
      harness.writes[2]?.reject(new Error('quota exceeded'));
      await expect(failedKey).rejects.toThrow('quota exceeded');
      const failedTempo = harness.handlers.onTempoRateChange(0.6);
      harness.writes[3]?.reject(new Error('quota exceeded'));
      await expect(failedTempo).rejects.toThrow('quota exceeded');

      harness.plays[0]?.onEnded();
      await vi.waitFor(() => expect(harness.plays).toHaveLength(2));
      expect(harness.plays[1]).toMatchObject({ semitoneShift: 1, tempoRate: 0.8 });
    });

    it('saves no key when a change leaves it where it is, at the +12 limit', async () => {
      const harness = createHarness([songTemplate('a', { semitoneShift: 12 })]);
      await harness.handlers.onOpenTemplate('a');
      harness.writes.splice(0);

      const unchanged = harness.handlers.onSemitoneChange(1);

      await expect(Promise.resolve(unchanged)).resolves.toBeUndefined();
      expect(harness.writesOf('playback')).toHaveLength(0);
    });

    it('keeps a tempo within 50–100 % before it plays and is saved', async () => {
      const harness = createHarness([songTemplate('a', { tempoRate: 0.9 })]);
      await harness.handlers.onOpenTemplate('a');
      harness.writes.splice(0);

      void harness.handlers.onTempoRateChange(1.5);
      harness.writes[0]?.resolve();
      void harness.handlers.onTempoRateChange(0.2);
      await vi.waitFor(() => expect(harness.writesOf('playback')).toHaveLength(2));

      expect(harness.writesOf('playback').map((pending) => pending.payload)).toEqual([{ tempoRate: 1 }, { tempoRate: 0.5 }]);
    });

    it('starts a reopened song at the key and tempo chosen last, once their saves settled', async () => {
      const harness = createHarness([songTemplate('a', { semitoneShift: -1, tempoRate: 0.9 })], { realSession: true });
      await harness.handlers.onOpenTemplate('a');
      harness.writes.splice(0);
      void harness.handlers.onSemitoneChange(1);
      void harness.handlers.onTempoRateChange(0.75);
      await harness.handlers.onLeavePractice();

      const reopened = harness.handlers.onOpenTemplate('a');
      harness.writes[0]?.resolve();
      await vi.waitFor(() => expect(harness.writesOf('playback')).toHaveLength(2));
      harness.writesOf('playback')[1]?.resolve();
      await expect(reopened).resolves.toMatchObject({ semitoneShift: 0, tempoRate: 0.75 });
      await harness.handlers.onTogglePlayback();

      await vi.waitFor(() => expect(harness.plays).toHaveLength(1));
      expect(harness.plays[0]).toMatchObject({ semitoneShift: 0, tempoRate: 0.75 });
    });

    it('saves no key or tempo for a warm-up and before any template is open', async () => {
      const harness = createHarness([warmupTemplate('w')]);

      expect(harness.handlers.onSemitoneChange(1)).toBeUndefined();
      await harness.handlers.onOpenTemplate('w');
      expect(harness.handlers.onTempoRateChange(0.8)).toBeUndefined();
      expect(harness.writesOf('playback')).toHaveLength(0);
    });
  });
});
