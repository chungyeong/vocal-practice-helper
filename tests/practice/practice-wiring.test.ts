import { createStartPracticeHandler, LocalPracticeSession } from '../../src/app-runtime';
import type { PitchShiftCapability } from '../../src/audio/pitch-shift';
import { createWarmupSchedule, WarmupAudioEngine } from '../../src/audio/warmup-engine';
import { handlePracticeRuntimeFailure } from '../../src/practice/lifecycle';
import { createPracticeProgressPresenter } from '../../src/practice/practice-progress-presenter';
import { createPracticeWiring, type PracticeWiringDependencies } from '../../src/practice/practice-wiring';
import { BUILTIN_WARMUP_ID } from '../../src/practice/warmup-template';
import { builtinWarmupName, newSongName, type AppLocale } from '../../src/i18n/catalog';
import { isYouTubeTemplate, LocalPracticeStore, type PracticeTemplate } from '../../src/storage/local-store';
import { guideEventsOf, referenceEventsForSection, removeOriginInSection, replaceReferenceInSection, type ReferencePitchEvent } from '../../src/practice/reference-pitch';
import type { ReferenceAnalysisOptions } from '../../src/audio/reference-analysis';
import type { PracticeVisitFailure } from '../../src/ui/app';
import { noteToMidi } from '../../src/ui/pitch-chart';

// The store calls of YouTube songs, which these tests never make.
const noYouTubeSong = async (): Promise<never> => {
  throw new Error('This test has no YouTube song');
};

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
    showLastPracticeSaveFailure: vi.fn(),
    setReferenceAnalysisProgress: vi.fn<(percent: number | null) => void>(),
    setPracticeReference: vi.fn<(templateId: string, pitches: readonly ReferencePitchEvent[]) => void>(),
    showPracticeVisitFailure: vi.fn<(failure: PracticeVisitFailure) => void>(),
    updatePracticeSong: vi.fn<(template: PracticeTemplate) => void>()
  };
  const progress = { beginSongRun: vi.fn(), endSongRun: vi.fn(), handleWarmupEvent: vi.fn() };
  const stopRecordingIfActive = vi.fn(async () => recordingActive);
  const startPractice = vi.fn(async () => songTemplate('started', { semitoneShift: -2 }));
  const audio = {
    load: vi.fn(async () => 120),
    unload: vi.fn(),
    getWaveformPeaks: vi.fn(() => [0.1]),
    preflightPitchShift: vi.fn(async () => ENABLED),
    // An analysis that never finishes unless a test settles its own; only an opened song without a reference starts one.
    analyzeReferencePitches: vi.fn((_options?: ReferenceAnalysisOptions) => new Promise<ReferencePitchEvent[]>(() => undefined))
  };
  const wiring = createPracticeWiring({
    store: {
      getTemplate: async (templateId) => byId.get(templateId) ?? null,
      getSourceBlob: async (templateId) => new Blob([templateId], { type: 'audio/mpeg' }),
      listTemplates: options.listTemplates ?? (async () => [...templates]),
      deleteTemplate: async () => undefined,
      updateTemplateSegment: options.updateTemplateSegment ?? (async () => {
        throw new Error('this harness moves no range');
      }),
      // Key, tempo and section saves succeed, but this store's reads keep returning the templates it was given.
      updateTemplateSections: async (templateId, sections, updatedAt) => ({ ...requireListed(byId, templateId), sections, updatedAt }),
      updateTemplatePlayback: async (templateId, playback, updatedAt) => ({ ...requireListed(byId, templateId), ...playback, updatedAt }),
      setLastPracticeTemplateId: async () => undefined,
      updateTemplateLastPracticedAt: async (templateId, at) => ({ ...requireListed(byId, templateId), lastPracticedAt: at }),
      updateTemplateReferencePitches: async (templateId, referencePitches, updatedAt) => ({ ...requireListed(byId, templateId), referencePitches, updatedAt }),
      replaceTemplateReferenceInSection: async (): Promise<never> => {
        throw new Error('This test writes no guide reference');
      },
      removeTemplateReferenceOrigin: async (): Promise<never> => {
        throw new Error('This test writes no guide reference');
      },
      ensureTemplate: async (template) => byId.get(template.id) ?? template,
      ensureYouTubeTemplate: noYouTubeSong,
      updateYouTubeSource: noYouTubeSong
    },
    audio,
    session: options.session ?? session,
    warmup,
    pitchMonitor,
    startPractice,
    stopRecordingIfActive,
    runtimeLocale: { current: () => 'en' },
    fetchYouTubeTitle: async () => null,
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

  // Redesign 2026-11 §6 R3-4: the recommended key is set as a value, saved like a key chosen with the buttons.
  it('sets the key to a value, plays it from the next pass, saves it once and does not save an unchanged key', async () => {
    const harness = createWiringHarness([songTemplate('a', { semitoneShift: 3 })]);
    await harness.handlers.onOpenTemplate('a');

    const saved = harness.handlers.onSemitoneSet(-5);

    expect(harness.session.changeSemitone).toHaveBeenLastCalledWith(-5);
    await expect(saved).resolves.toMatchObject({ id: 'a', semitoneShift: -5 });
    expect(harness.handlers.onSemitoneSet(-5)).toBeUndefined();
    harness.handlers.onSemitoneChange(1);
    expect(harness.session.changeSemitone).toHaveBeenLastCalledWith(-4);
  });

  it('clamps a key that is set to one octave in either direction and rounds it', async () => {
    const harness = createWiringHarness([songTemplate('a')]);
    await harness.handlers.onOpenTemplate('a');

    void harness.handlers.onSemitoneSet(20);
    expect(harness.session.changeSemitone).toHaveBeenLastCalledWith(12);
    void harness.handlers.onSemitoneSet(-20);
    expect(harness.session.changeSemitone).toHaveBeenLastCalledWith(-12);
    void harness.handlers.onSemitoneSet(2.6);
    expect(harness.session.changeSemitone).toHaveBeenLastCalledWith(3);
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

  it('makes an added song current through the loader, with its capability and its saved key', async () => {
    const harness = createWiringHarness([songTemplate('a')]);
    const file = new File(['song'], 'song.mp3', { type: 'audio/mpeg' });

    await expect(harness.handlers.onAddSongFile(file)).resolves.toMatchObject({ id: 'started' });

    expect(harness.startPractice).toHaveBeenCalledWith(expect.objectContaining({ source: file }));
    expect(harness.view.setPitchShiftCapability).toHaveBeenCalledWith(ENABLED);
    expect(harness.session.setTemplate).toHaveBeenCalledWith(expect.objectContaining({ id: 'started' }));
    expect(harness.wiring.currentTemplate()).toMatchObject({ id: 'started' });
    harness.handlers.onSemitoneChange(1);
    expect(harness.session.changeSemitone).toHaveBeenLastCalledWith(-1);
  });

  it('drops a pending open when a song is added', async () => {
    const harness = createWiringHarness([songTemplate('a')]);

    const opening = harness.handlers.onOpenTemplate('a');
    const starting = harness.handlers.onAddSongFile(new File(['song'], 'song.mp3', { type: 'audio/mpeg' }));

    await expect(opening).resolves.toBeNull();
    await expect(starting).resolves.toMatchObject({ id: 'started' });
    expect(harness.session.setTemplate).toHaveBeenCalledOnce();
    expect(harness.session.setTemplate).toHaveBeenCalledWith(expect.objectContaining({ id: 'started' }));
    expect(harness.wiring.currentTemplate()).toMatchObject({ id: 'started' });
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
      showLastPracticeSaveFailure: vi.fn(),
      setReferenceAnalysisProgress: vi.fn(),
      setPracticeReference: vi.fn(),
      showPracticeVisitFailure: vi.fn(),
      updatePracticeSong: vi.fn()
    };
    const presenter = createPracticeProgressPresenter({ view, locale: () => 'en', activeSemitoneShift: () => 0, activeTempoRate: () => 1, templateLoopCount: () => template.loopCount });
    const wiring = createPracticeWiring({
      store: {
        getTemplate: async () => template,
        getSourceBlob: async () => null,
        listTemplates: async () => [template],
        deleteTemplate: async () => undefined,
        updateTemplateSegment: async () => template,
        updateTemplateSections: async () => template,
        updateTemplatePlayback: async () => template,
        setLastPracticeTemplateId: async () => undefined,
        updateTemplateLastPracticedAt: async () => template,
        updateTemplateReferencePitches: async () => template,
        replaceTemplateReferenceInSection: async (): Promise<never> => {
          throw new Error('This test writes no guide reference');
        },
        removeTemplateReferenceOrigin: async (): Promise<never> => {
          throw new Error('This test writes no guide reference');
        },
        ensureTemplate: async () => template,
        ensureYouTubeTemplate: noYouTubeSong,
        updateYouTubeSource: noYouTubeSong
      },
      // The warm-up this test opens starts no analysis.
      audio: { load: vi.fn(async () => 0), unload: vi.fn(), preflightPitchShift: vi.fn(async () => ENABLED), analyzeReferencePitches: vi.fn(async () => []) },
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
      fetchYouTubeTitle: async () => null,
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

describe('practice wiring for template deletion on the real store', () => {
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
      showLastPracticeSaveFailure: vi.fn(),
      setReferenceAnalysisProgress: vi.fn(),
      setPracticeReference: vi.fn(),
      showPracticeVisitFailure: vi.fn(),
      updatePracticeSong: vi.fn()
    };
    const wiring = createPracticeWiring({
      store: overrides.store ?? store,
      audio: {
        load: vi.fn(async () => 120),
        unload: vi.fn(),
        preflightPitchShift: vi.fn(async () => ENABLED),
        analyzeReferencePitches: vi.fn(() => new Promise<ReferencePitchEvent[]>(() => undefined))
      },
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
      fetchYouTubeTitle: async () => null,
      view: () => view,
      progress: () => ({ beginSongRun: vi.fn(), endSongRun: vi.fn(), handleWarmupEvent: vi.fn() })
    });
    return { store, wiring, handlers: wiring.handlers, warmup, view };
  }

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

describe('practice wiring after a song was deleted with its recordings (redesign §6 R3-1)', () => {
  async function createHarness(afterTemplateDeleted: () => void, store?: LocalPracticeStore) {
    const real = store ?? await LocalPracticeStore.open(`practice-wiring-${crypto.randomUUID()}`);
    await real.saveTemplate(songTemplate('s'));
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
      showLastPracticeSaveFailure: vi.fn(),
      setReferenceAnalysisProgress: vi.fn(),
      setPracticeReference: vi.fn(),
      showPracticeVisitFailure: vi.fn(),
      updatePracticeSong: vi.fn()
    };
    const wiring = createPracticeWiring({
      store: real,
      audio: {
        load: vi.fn(async () => 120),
        unload: vi.fn(),
        preflightPitchShift: vi.fn(async () => ENABLED),
        analyzeReferencePitches: vi.fn(() => new Promise<ReferencePitchEvent[]>(() => undefined))
      },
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
      warmup: { play: vi.fn<WarmupAudioEngine['play']>(async () => undefined), stop: vi.fn(), stopForBackground: vi.fn() },
      pitchMonitor: { stop: vi.fn(async () => undefined) },
      startPractice: vi.fn(async () => songTemplate('started')),
      stopRecordingIfActive: vi.fn(async () => false),
      runtimeLocale: { current: () => 'en' },
      fetchYouTubeTitle: async () => null,
      afterTemplateDeleted,
      view: () => view,
      progress: () => ({ beginSongRun: vi.fn(), endSongRun: vi.fn(), handleWarmupEvent: vi.fn() })
    });
    return { real, handlers: wiring.handlers };
  }

  it('tells the app once the song is gone from the store, so the lists of recordings are read again', async () => {
    const seenAtCall: Array<string | null> = [];
    const holder: { real: LocalPracticeStore | null } = { real: null };
    const harness = await createHarness(() => {
      void holder.real?.getTemplate('s').then((template) => seenAtCall.push(template?.id ?? null));
    });
    holder.real = harness.real;

    await harness.handlers.onDeleteTemplate('s');
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(seenAtCall).toEqual([null]);
  });

  it('tells the app also when the song list could not be read again after the deletion', async () => {
    const real = await LocalPracticeStore.open(`practice-wiring-${crypto.randomUUID()}`);
    const failingList = Object.assign(Object.create(real) as LocalPracticeStore, {
      listTemplates: async () => {
        throw new Error('IndexedDB internal detail');
      }
    });
    const afterTemplateDeleted = vi.fn();
    const harness = await createHarness(afterTemplateDeleted, failingList);

    await expect(harness.handlers.onDeleteTemplate('s')).resolves.toBe('list-refresh-failed');

    expect(afterTemplateDeleted).toHaveBeenCalledOnce();
  });

  it('does not tell the app when the deletion failed', async () => {
    const real = await LocalPracticeStore.open(`practice-wiring-${crypto.randomUUID()}`);
    const failingDelete = Object.assign(Object.create(real) as LocalPracticeStore, {
      deleteTemplate: async () => {
        throw new Error('the transaction was aborted');
      }
    });
    const afterTemplateDeleted = vi.fn();
    const harness = await createHarness(afterTemplateDeleted, failingDelete);

    await expect(harness.handlers.onDeleteTemplate('s')).rejects.toThrow('the transaction was aborted');

    expect(afterTemplateDeleted).not.toHaveBeenCalled();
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

  it('reverts a failed save of a reopened template to the range it was reopened with, after another range was stored between visits', async () => {
    const editable = songTemplate('a', { segment: S0 });
    const harness = createRangeHarness({ templates: [editable, songTemplate('b')] });
    await harness.handlers.onOpenTemplate('a');
    const first = harness.handlers.onPracticeRangeChange('a', S1);
    harness.saves[0]?.resolve();
    await first;
    // Another range is stored between the two visits, as a section opened from My songs stores it.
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

  // redesign-2026-11.md §6 R3-2: a temporary range plays from the next pass and is never stored.
  describe('a temporary range', () => {
    const T = { startSec: 12, endSec: 14, sourceDurationSec: 120 };

    it('moves the session to the temporary range and saves nothing, and back to the given range when it ends', async () => {
      const harness = createRangeHarness();
      await harness.handlers.onOpenTemplate('a');

      harness.handlers.onTemporaryRangeChange('a', T, S0);
      expect(harness.sessionSegments()).toEqual([T]);
      harness.handlers.onTemporaryRangeChange('a', { ...T, endSec: 14.1 }, S0);
      harness.handlers.onTemporaryRangeChange('a', null, S0);

      expect(harness.sessionSegments()).toEqual([T, { ...T, endSec: 14.1 }, S0]);
      expect(harness.updateTemplateSegment).not.toHaveBeenCalled();
    });

    it('is not overwritten by a range save that fails while it applies', async () => {
      const harness = createRangeHarness();
      await harness.handlers.onOpenTemplate('a');
      const moved = harness.handlers.onPracticeRangeChange('a', S1);
      harness.handlers.onTemporaryRangeChange('a', T, S1);

      harness.saves[0]?.reject(new Error('quota exceeded'));

      await expect(moved).rejects.toThrow('quota exceeded');
      expect(harness.sessionSegments().at(-1)).toEqual(T);
    });

    it('keeps playing the temporary range when a range is stored meanwhile, which is still saved', async () => {
      const harness = createRangeHarness();
      await harness.handlers.onOpenTemplate('a');
      harness.handlers.onTemporaryRangeChange('a', T, S0);

      void harness.handlers.onPracticeRangeChange('a', S2);

      expect(harness.sessionSegments().at(-1)).toEqual(T);
      expect(harness.updateTemplateSegment).toHaveBeenCalledWith('a', S2, expect.any(Number));
    });

    it('is gone when the student leaves Practice and when another template opens', async () => {
      const harness = createRangeHarness();
      await harness.handlers.onOpenTemplate('a');
      harness.handlers.onTemporaryRangeChange('a', T, S0);
      harness.handlers.onPracticeVisitEnded();
      const stored = harness.handlers.onPracticeRangeChange('a', S2);
      expect(harness.sessionSegments().at(-1)).toEqual(S2);
      harness.saves[0]?.resolve();
      await stored;

      harness.handlers.onTemporaryRangeChange('a', T, S2);
      await harness.handlers.onOpenTemplate('b');
      await harness.handlers.onOpenTemplate('a');
      const again = harness.handlers.onPracticeRangeChange('a', S1);
      expect(harness.sessionSegments().at(-1)).toEqual(S1);
      harness.saves[1]?.resolve();
      await again;
    });

    it('does not move the session of another template', async () => {
      const harness = createRangeHarness();
      await harness.handlers.onOpenTemplate('b');

      harness.handlers.onTemporaryRangeChange('a', T, S0);

      expect(harness.sessionSegments()).toEqual([]);
    });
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
      listTemplates: async () => [...records.values()],
      deleteTemplate: async (templateId) => {
        records.delete(templateId);
      },
      updateTemplateSegment: (templateId, segment, updatedAt) => write('segment', templateId, segment, () => update(templateId, { segment, updatedAt })),
      updateTemplateSections: (templateId, sections, updatedAt) => write('sections', templateId, sections, () => update(templateId, { sections, updatedAt })),
      updateTemplatePlayback: (templateId, playback, updatedAt) => write('playback', templateId, playback, () => update(templateId, { ...playback, updatedAt })),
      setLastPracticeTemplateId: (templateId) => write('last-practice', templateId, templateId, () => {
        lastPractice = templateId;
      }),
      updateTemplateLastPracticedAt: async (templateId, at) => update(templateId, { lastPracticedAt: at }),
      updateTemplateReferencePitches: async (templateId, referencePitches, updatedAt) => update(templateId, { referencePitches, updatedAt }),
      replaceTemplateReferenceInSection: async (): Promise<never> => {
        throw new Error('This test writes no guide reference');
      },
      removeTemplateReferenceOrigin: async (): Promise<never> => {
        throw new Error('This test writes no guide reference');
      },
      ensureTemplate: async (template) => records.get(template.id) ?? template,
      ensureYouTubeTemplate: noYouTubeSong,
      updateYouTubeSource: noYouTubeSong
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
      fetchYouTubeTitle: async () => null,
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
    ])('opens the song only after %s settled', async (_name, save) => {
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

    it('stores a new song once its add opened it in Practice', async () => {
      const harness = createHarness([]);
      await harness.handlers.onAddSongFile(new File(['song'], 'song.mp3', { type: 'audio/mpeg' }));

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

// Redesign 2026-11 §4 "R1-4 구현 기준": adding a song from a file, free sing, the built-in warm-up, the recent practice
// time, the automatic reference of an opened song and opening a song with a range from 내 곡. Deciding tests (a)-(o) of
// the R1-4a plan are named in each title.
describe('R1-4 wiring (redesign §4 R1-4)', () => {
  type WriteKind = 'segment' | 'last-practiced' | 'reference' | 'guide' | 'release';
  interface PendingWrite {
    kind: WriteKind;
    templateId: string;
    payload: unknown;
    resolve(): void;
    reject(error: unknown): void;
  }
  interface AnalysisCall {
    signal: AbortSignal;
    onProgress: NonNullable<ReferenceAnalysisOptions['onProgress']>;
    resolve(events: ReferencePitchEvent[]): void;
    reject(error: unknown): void;
  }

  const MELODY: ReferencePitchEvent[] = [
    { timeSec: 1, midi: 60, origin: 'analysis', confidence: 0.9 },
    { timeSec: 2, midi: 62, origin: 'analysis', confidence: 0.9 },
    { timeSec: 3, midi: null, origin: 'analysis' }
  ];
  const GAPS: ReferencePitchEvent[] = [
    { timeSec: 1, midi: null, origin: 'analysis' },
    { timeSec: 2, midi: null, origin: 'analysis' }
  ];
  const RANGE = { startSec: 10, endSec: 20, sourceDurationSec: 120 };
  const WITH_REFERENCE: Partial<PracticeTemplate> = { referencePitches: [{ timeSec: 1, midi: 67, origin: 'manual' }] };

  interface R14HarnessOptions {
    startPractice?: PracticeWiringDependencies['startPractice'];
    /** The kinds of write that settle at once; every other write waits until the test settles it. Default: the recent practice time. */
    autoResolve?: readonly WriteKind[];
    /** The template list cannot be read after a save. */
    failListTemplates?: boolean;
  }

  function createR14Harness(templates: readonly PracticeTemplate[], options: R14HarnessOptions = {}) {
    const base = createWiringHarness([]);
    const records = new Map(templates.map((template) => [template.id, template]));
    const writes: PendingWrite[] = [];
    const analyses: AnalysisCall[] = [];
    const autoResolve = new Set(options.autoResolve ?? ['last-practiced']);
    const update = (templateId: string, changes: Partial<PracticeTemplate>): PracticeTemplate => {
      const template = records.get(templateId);
      if (!template) {
        throw new Error(`no template ${templateId}`);
      }
      const updated = { ...template, ...changes };
      records.set(templateId, updated);
      return updated;
    };
    const write = (kind: WriteKind, templateId: string, payload: unknown, changes: Partial<PracticeTemplate> | (() => Partial<PracticeTemplate>)) => new Promise<PracticeTemplate>((resolve, reject) => {
      const pending = { kind, templateId, payload, resolve: () => resolve(update(templateId, typeof changes === 'function' ? changes() : changes)), reject };
      writes.push(pending);
      if (autoResolve.has(kind)) {
        pending.resolve();
      }
    });
    const store: PracticeWiringDependencies['store'] = {
      getTemplate: async (templateId) => records.get(templateId) ?? null,
      getSourceBlob: async (templateId) => (records.get(templateId)?.type === 'song' && templateId !== 'no-source' ? new Blob([templateId], { type: 'audio/mpeg' }) : null),
      ensureTemplate: async (template) => {
        const stored = records.get(template.id) ?? template;
        records.set(template.id, stored);
        return stored;
      },
      ensureYouTubeTemplate: noYouTubeSong,
      updateYouTubeSource: noYouTubeSong,
      listTemplates: async () => {
        if (options.failListTemplates) {
          throw new Error('list failed');
        }
        return [...records.values()];
      },
      deleteTemplate: async (templateId) => {
        records.delete(templateId);
      },
      updateTemplateSegment: (templateId, segment, updatedAt) => write('segment', templateId, segment, { segment, updatedAt }),
      updateTemplateSections: async (templateId, sections, updatedAt) => update(templateId, { sections, updatedAt }),
      updateTemplatePlayback: async (templateId, playback, updatedAt) => update(templateId, { ...playback, updatedAt }),
      setLastPracticeTemplateId: async () => undefined,
      updateTemplateLastPracticedAt: (templateId, at) => write('last-practiced', templateId, at, { lastPracticedAt: at }),
      updateTemplateReferencePitches: (templateId, referencePitches, updatedAt) => write('reference', templateId, referencePitches, { referencePitches, updatedAt }),
      replaceTemplateReferenceInSection: (templateId, section, guide, updatedAt) => write('guide', templateId, { section, guide }, () => ({ referencePitches: replaceReferenceInSection(records.get(templateId)?.referencePitches ?? [], section, guide), updatedAt })),
      removeTemplateReferenceOrigin: (templateId, section, origin, updatedAt) => write('release', templateId, { section, origin }, () => ({ referencePitches: removeOriginInSection(records.get(templateId)?.referencePitches ?? [], section, origin), updatedAt }))
    };
    const audio = {
      ...base.audio,
      analyzeReferencePitches: vi.fn((analysisOptions?: ReferenceAnalysisOptions) => new Promise<ReferencePitchEvent[]>((resolve, reject) => {
        if (!analysisOptions?.signal || !analysisOptions.onProgress) {
          reject(new Error('the analysis was started without an abort signal and a progress callback'));
          return;
        }
        analyses.push({ signal: analysisOptions.signal, onProgress: analysisOptions.onProgress, resolve, reject });
      }))
    };
    const startPractice = options.startPractice ?? vi.fn(async () => {
      const started = songTemplate('started');
      records.set(started.id, started);
      return started;
    });
    const wiring = createPracticeWiring({
      store,
      audio,
      session: base.session,
      warmup: base.warmup,
      pitchMonitor: base.pitchMonitor,
      startPractice,
      stopRecordingIfActive: async () => false,
      runtimeLocale: { current: () => 'en' },
      fetchYouTubeTitle: async () => null,
      view: () => base.view,
      progress: () => base.progress,
      activeSemitoneShift: () => 0
    });
    return {
      wiring,
      handlers: wiring.handlers,
      records,
      writes,
      writesOf: (kind: WriteKind) => writes.filter((pending) => pending.kind === kind),
      analyses,
      audio,
      view: base.view,
      session: base.session,
      setPlaybackState: base.setPlaybackState,
      startPractice
    };
  }
  type R14Harness = ReturnType<typeof createR14Harness>;

  /** Opens a template the way the app does: the open resolves and Practice then shows it. */
  async function openInPractice(harness: R14Harness, templateId: string): Promise<void> {
    await expect(harness.handlers.onOpenTemplate(templateId)).resolves.toMatchObject({ id: templateId });
    harness.handlers.onPracticeTemplateOpened(templateId);
  }

  async function ticks(rounds = 3): Promise<void> {
    for (let round = 0; round < rounds; round += 1) {
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
    }
  }

  function progressAt(completedFrames: number, totalFrames: number) {
    return { completedFrames, totalFrames, ratio: completedFrames / totalFrames };
  }

  function audioFile(name: string): File {
    return new File(['local audio'], name, { type: 'audio/mpeg' });
  }

  describe('the guide reference of a take waits for the saves before it (R3-5)', () => {
    const SECTION = { startSec: 10, endSec: 20 };
    const GUIDE = guideEventsOf([{ startSec: 11, endSec: 13, midi: 60 }], SECTION);

    it('starts its write only after an earlier range save settled', async () => {
      const harness = createR14Harness([songTemplate('a')]);
      await openInPractice(harness, 'a');
      const range = harness.handlers.onPracticeRangeChange('a', { startSec: 5, endSec: 30, sourceDurationSec: 120 });
      await ticks();

      const guide = harness.handlers.onSaveTakeGuide('a', SECTION, GUIDE, true);
      await ticks();

      expect(harness.writesOf('segment')).toHaveLength(1);
      expect(harness.writesOf('guide')).toHaveLength(0);
      harness.writesOf('segment')[0]?.resolve();
      await range;
      await vi.waitFor(() => expect(harness.writesOf('guide')).toHaveLength(1));
      harness.writesOf('guide')[0]?.resolve();
      await expect(guide).resolves.toBe('saved');
      expect(harness.records.get('a')?.referencePitches).toEqual([{ timeSec: 10, midi: null, origin: 'take' }, { timeSec: 11, midi: 60, origin: 'take' }, { timeSec: 13, midi: null, origin: 'take' }]);
    });

    it('lets a later range save wait until the guide write settled', async () => {
      const harness = createR14Harness([songTemplate('a')]);
      await openInPractice(harness, 'a');
      await ticks();

      const guide = harness.handlers.onSaveTakeGuide('a', SECTION, GUIDE, true);
      await vi.waitFor(() => expect(harness.writesOf('guide')).toHaveLength(1));
      const range = harness.handlers.onPracticeRangeChange('a', { startSec: 5, endSec: 30, sourceDurationSec: 120 });
      await ticks();

      expect(harness.writesOf('segment')).toHaveLength(0);
      harness.writesOf('guide')[0]?.resolve();
      await expect(guide).resolves.toBe('saved');
      await vi.waitFor(() => expect(harness.writesOf('segment')).toHaveLength(1));
      harness.writesOf('segment')[0]?.resolve();
      await range;
    });

    it('starts a release only after an earlier range save settled', async () => {
      const harness = createR14Harness([{ ...songTemplate('a'), referencePitches: GUIDE }]);
      await openInPractice(harness, 'a');
      const range = harness.handlers.onPracticeRangeChange('a', { startSec: 5, endSec: 30, sourceDurationSec: 120 });
      await ticks();

      const release = harness.handlers.onReleaseTakeGuide('a', SECTION);
      await ticks();

      expect(harness.writesOf('segment')).toHaveLength(1);
      expect(harness.writesOf('release')).toHaveLength(0);
      harness.writesOf('segment')[0]?.resolve();
      await range;
      await vi.waitFor(() => expect(harness.writesOf('release')).toHaveLength(1));
      harness.writesOf('release')[0]?.resolve();
      await release;
      expect(harness.records.get('a')?.referencePitches).toEqual([]);
    });

    it('keeps the first guide when a second one is asked before the first settled', async () => {
      const harness = createR14Harness([songTemplate('a')]);
      await openInPractice(harness, 'a');
      const other = guideEventsOf([{ startSec: 31, endSec: 33, midi: 65 }], { startSec: 30, endSec: 40 });

      const first = harness.handlers.onSaveTakeGuide('a', SECTION, GUIDE, true);
      const second = harness.handlers.onSaveTakeGuide('a', { startSec: 30, endSec: 40 }, other, true);
      await ticks();
      expect(harness.writesOf('guide')).toHaveLength(1);
      harness.writesOf('guide')[0]?.resolve();
      await vi.waitFor(() => expect(harness.writesOf('guide')).toHaveLength(2));
      harness.writesOf('guide')[1]?.resolve();

      await expect(Promise.all([first, second])).resolves.toEqual(['saved', 'saved']);
      expect(harness.records.get('a')?.referencePitches?.map((event) => event.timeSec)).toEqual([10, 11, 13, 30, 31, 33]);
    });
  });

  describe('adding a song from a file', () => {
    function addHarness(templates: readonly PracticeTemplate[] = []) {
      const saved: Array<{ template: PracticeTemplate; source: Blob | undefined }> = [];
      const holder: { records?: Map<string, PracticeTemplate> } = {};
      const startPractice = createStartPracticeHandler({
        audio: { load: async () => 90, getWaveformPeaks: () => [0.2, 0.4] },
        store: {
          saveTemplate: async (template, source) => {
            saved.push({ template, source });
            holder.records?.set(template.id, template);
          }
        },
        now: () => 5,
        createId: () => 'added'
      });
      const harness = createR14Harness(templates, { startPractice });
      holder.records = harness.records;
      return { harness, saved };
    }

    it('saves the song with the file name without its extension and the R1-4 defaults, then makes it current', async () => {
      const { harness, saved } = addHarness();
      const file = audioFile('  My Song.final.mp3 ');

      const added = await harness.handlers.onAddSongFile(file);

      expect(added).toMatchObject({
        id: 'added',
        name: 'My Song.final',
        type: 'song',
        semitoneShift: 0,
        tempoRate: 1,
        loopCount: 3,
        restSeconds: 2,
        segment: null,
        referencePitches: [],
        source: { name: '  My Song.final.mp3 ', durationSec: 90, waveformPeaks: [0.2, 0.4] }
      });
      expect(saved).toEqual([{ template: added, source: file }]);
      expect(harness.wiring.currentTemplate()).toMatchObject({ id: 'added' });
      expect(harness.session.setTemplate).toHaveBeenCalledWith(expect.objectContaining({ id: 'added' }));
      expect(harness.view.setTemplates).toHaveBeenLastCalledWith([expect.objectContaining({ id: 'added' })]);
    });

    it('names a song whose file name leaves nothing in the current language', async () => {
      const { harness } = addHarness();

      await expect(harness.handlers.onAddSongFile(audioFile('   .mp3'))).resolves.toMatchObject({ name: newSongName('en') });
    });

    it('saves nothing and keeps the current song when the file is over 50 MB', async () => {
      const { harness, saved } = addHarness([songTemplate('a', WITH_REFERENCE)]);
      await openInPractice(harness, 'a');
      const large = audioFile('large.mp3');
      Object.defineProperty(large, 'size', { value: 50 * 1024 * 1024 + 1 });

      await expect(harness.handlers.onAddSongFile(large)).rejects.toMatchObject({ key: 'source-too-large' });

      expect(saved).toEqual([]);
      expect(harness.wiring.currentTemplate()).toMatchObject({ id: 'a' });
    });

    it('never makes an add that a newer open superseded current, though its song is saved', async () => {
      const adding = { resolve: (_template: PracticeTemplate) => undefined as void };
      const harness = createR14Harness([songTemplate('a', WITH_REFERENCE)], {
        startPractice: () => new Promise<PracticeTemplate>((resolve) => {
          adding.resolve = resolve;
        })
      });

      const add = harness.handlers.onAddSongFile(audioFile('late.mp3'));
      await openInPractice(harness, 'a');
      adding.resolve(songTemplate('late'));

      await expect(add).resolves.toBeNull();
      expect(harness.wiring.currentTemplate()).toMatchObject({ id: 'a' });
      expect(harness.session.setTemplate).not.toHaveBeenCalledWith(expect.objectContaining({ id: 'late' }));
    });

    it('starts the automatic reference once Practice shows the added song', async () => {
      const { harness } = addHarness();

      await harness.handlers.onAddSongFile(audioFile('fresh.mp3'));
      expect(harness.analyses).toHaveLength(0);
      harness.handlers.onPracticeTemplateOpened('added');

      expect(harness.analyses).toHaveLength(1);
    });

    // Redesign §4 R1-4 곡 추가: "저장되면 바로 그 곡의 연습 화면을 연다" — a list that could not be reloaded is no add failure.
    it('still makes the saved song current and says only that the list is stale when the list refresh fails', async () => {
      const saved: PracticeTemplate[] = [];
      const harness = createR14Harness([], {
        failListTemplates: true,
        startPractice: createStartPracticeHandler({
          audio: { load: async () => 90, getWaveformPeaks: () => [0.2] },
          store: {
            saveTemplate: async (template) => {
              saved.push(template);
            }
          },
          now: () => 5,
          createId: () => 'added'
        })
      });

      const added = await harness.handlers.onAddSongFile(audioFile('Song.mp3'));

      expect(added).toEqual({ template: expect.objectContaining({ id: 'added', name: 'Song' }), listRefresh: 'list-refresh-failed' });
      expect(saved.map((template) => template.id)).toEqual(['added']);
      expect(harness.view.setTemplates).not.toHaveBeenCalled();
      expect(harness.wiring.currentTemplate()).toMatchObject({ id: 'added' });
      harness.handlers.onPracticeTemplateOpened('added');
      expect(harness.analyses).toHaveLength(1);
    });
  });

  describe('free sing (f)', () => {
    it('makes no template current after a song, so no frame gets that song\'s target', async () => {
      const harness = createR14Harness([songTemplate('a', WITH_REFERENCE)]);
      await openInPractice(harness, 'a');
      expect(harness.wiring.frameTarget(1.5)).toEqual({ midi: 67, kind: 'manual' });

      harness.handlers.onStartFreeSing();

      expect(harness.wiring.currentTemplate()).toBeNull();
      expect(harness.wiring.frameTarget(1.5)).toBeNull();
    });

    it('supersedes an open still pending, so it never becomes current', async () => {
      const harness = createR14Harness([songTemplate('a', WITH_REFERENCE)]);

      const opening = harness.handlers.onOpenTemplate('a');
      harness.handlers.onStartFreeSing();

      await expect(opening).resolves.toBeNull();
      expect(harness.wiring.currentTemplate()).toBeNull();
      expect(harness.session.setTemplate).not.toHaveBeenCalled();
    });

    it('writes no recent practice time and starts no analysis for the song opened before it', async () => {
      const harness = createR14Harness([songTemplate('a')]);
      await harness.handlers.onOpenTemplate('a');

      harness.handlers.onStartFreeSing();
      harness.handlers.onPracticeTemplateOpened('a');

      expect(harness.writesOf('last-practiced')).toEqual([]);
      expect(harness.analyses).toEqual([]);
    });
  });

  describe('the built-in warm-up (g)', () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    async function createRealStoreWiring() {
      const store = await LocalPracticeStore.open(`practice-wiring-builtin-${crypto.randomUUID()}`);
      const base = createWiringHarness([]);
      const wiring = createPracticeWiring({
        store,
        audio: base.audio,
        session: base.session,
        warmup: base.warmup,
        pitchMonitor: base.pitchMonitor,
        startPractice: base.startPractice,
        stopRecordingIfActive: async () => false,
        runtimeLocale: { current: () => 'ja' },
        fetchYouTubeTitle: async () => null,
        view: () => base.view,
        progress: () => base.progress
      });
      return { store, wiring, handlers: wiring.handlers, view: base.view };
    }

    it('creates one built-in warm-up for two quick starts and opens the later one', async () => {
      const { store, handlers, wiring } = await createRealStoreWiring();

      const [first, second] = await Promise.all([handlers.onStartBuiltinWarmup(), handlers.onStartBuiltinWarmup()]);

      expect(first).toBeNull();
      expect(second).toMatchObject({ id: BUILTIN_WARMUP_ID, type: 'warmup', name: builtinWarmupName('ja') });
      expect((await store.listTemplates()).filter((template) => template.id === BUILTIN_WARMUP_ID)).toHaveLength(1);
      expect(wiring.currentTemplate()).toMatchObject({ id: BUILTIN_WARMUP_ID });
    });

    it('opens the stored built-in warm-up again without overwriting its recent practice time', async () => {
      const { store, handlers } = await createRealStoreWiring();
      await handlers.onStartBuiltinWarmup();
      vi.spyOn(Date, 'now').mockReturnValue(4_242);
      handlers.onPracticeTemplateOpened(BUILTIN_WARMUP_ID);
      await vi.waitFor(async () => expect((await store.getTemplate(BUILTIN_WARMUP_ID))?.lastPracticedAt).toBe(4_242));
      vi.mocked(Date.now).mockReturnValue(9_000);

      await expect(handlers.onStartBuiltinWarmup()).resolves.toMatchObject({ id: BUILTIN_WARMUP_ID, lastPracticedAt: 4_242 });
      expect((await store.listTemplates()).filter((template) => template.id === BUILTIN_WARMUP_ID)).toHaveLength(1);
    });
  });

  describe('the recent practice time (h, m)', () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('writes only the recent practice time of a song Practice shows after a successful open', async () => {
      const harness = createR14Harness([songTemplate('a', WITH_REFERENCE)]);
      vi.spyOn(Date, 'now').mockReturnValue(1_234);

      await harness.handlers.onOpenTemplate('a');
      expect(harness.writesOf('last-practiced')).toEqual([]);
      harness.handlers.onPracticeTemplateOpened('a');

      expect(harness.writesOf('last-practiced').map(({ templateId, payload }) => [templateId, payload])).toEqual([['a', 1_234]]);
      await vi.waitFor(() => expect(harness.records.get('a')?.lastPracticedAt).toBe(1_234));
      await vi.waitFor(() => expect(harness.view.setTemplates).toHaveBeenLastCalledWith(expect.arrayContaining([expect.objectContaining({ id: 'a', lastPracticedAt: 1_234 })])));
    });

    it('writes nothing for a failed, a decode-failed or a superseded open', async () => {
      const harness = createR14Harness([songTemplate('no-source'), songTemplate('a', WITH_REFERENCE), songTemplate('b', WITH_REFERENCE)]);

      await expect(harness.handlers.onOpenTemplate('no-source')).rejects.toThrow();
      harness.handlers.onPracticeTemplateOpened('no-source');
      harness.audio.load.mockRejectedValueOnce(new Error('decode failed'));
      await expect(harness.handlers.onOpenTemplate('a')).rejects.toThrow('decode failed');
      harness.handlers.onPracticeTemplateOpened('a');
      const superseded = harness.handlers.onOpenTemplate('a');
      await openInPractice(harness, 'b');
      await expect(superseded).resolves.toBeNull();
      harness.handlers.onPracticeTemplateOpened('a');

      expect(harness.writesOf('last-practiced').map(({ templateId }) => templateId)).toEqual(['b']);
    });

    it('writes the recent practice time of a warm-up too, and a reopen of the warm-up waits for it (m)', async () => {
      const harness = createR14Harness([warmupTemplate('w')], { autoResolve: [] });
      await openInPractice(harness, 'w');
      expect(harness.writesOf('last-practiced').map(({ templateId }) => templateId)).toEqual(['w']);

      harness.handlers.onPracticeVisitEnded();
      const reopened = Promise.resolve(harness.handlers.onOpenTemplate('w'));
      let opened = false;
      void reopened.then(() => {
        opened = true;
      });
      await ticks();
      expect(opened).toBe(false);
      harness.writesOf('last-practiced')[0]?.resolve();

      await expect(reopened).resolves.toMatchObject({ id: 'w', lastPracticedAt: expect.any(Number) });
    });

    it('says on the visit\'s failure line that the recent practice time was not saved, and nothing after the visit ended', async () => {
      const harness = createR14Harness([songTemplate('a', WITH_REFERENCE), songTemplate('b', WITH_REFERENCE)], { autoResolve: [] });
      await openInPractice(harness, 'a');
      harness.writesOf('last-practiced')[0]?.reject(new Error('quota exceeded'));
      await vi.waitFor(() => expect(harness.view.showPracticeVisitFailure).toHaveBeenCalledWith('last-practiced-save-failed'));

      harness.handlers.onPracticeVisitEnded();
      await openInPractice(harness, 'b');
      harness.handlers.onPracticeVisitEnded();
      harness.writesOf('last-practiced')[1]?.reject(new Error('quota exceeded'));
      await ticks();

      expect(harness.view.showPracticeVisitFailure).toHaveBeenCalledOnce();
    });
  });

  describe('opening a song with a range from 내 곡 (i, l)', () => {
    it('saves the range of a song never opened since start, then opens it with that range (l)', async () => {
      const harness = createR14Harness([songTemplate('a', WITH_REFERENCE)]);

      const opening = harness.handlers.onOpenTemplateWithRange('a', RANGE);
      await ticks();
      expect(harness.writesOf('segment').map(({ templateId, payload }) => [templateId, payload])).toEqual([['a', RANGE]]);
      expect(harness.audio.load).not.toHaveBeenCalled();
      harness.writesOf('segment')[0]?.resolve();

      await expect(opening).resolves.toMatchObject({ id: 'a', segment: RANGE });
      expect(harness.session.setTemplate).toHaveBeenCalledWith(expect.objectContaining({ id: 'a', segment: RANGE }));
      expect(harness.wiring.currentTemplate()).toMatchObject({ id: 'a', segment: RANGE });
    });

    it('saves no range for the whole song and opens it whole', async () => {
      const harness = createR14Harness([songTemplate('a', { ...WITH_REFERENCE, segment: RANGE })]);

      const opening = harness.handlers.onOpenTemplateWithRange('a', null);
      await vi.waitFor(() => expect(harness.writesOf('segment')).toHaveLength(1));
      harness.writesOf('segment')[0]?.resolve();

      await expect(opening).resolves.toMatchObject({ id: 'a', segment: null });
    });

    it('queues the range behind the song\'s pending saves of an earlier visit', async () => {
      const harness = createR14Harness([songTemplate('a', WITH_REFERENCE)], { autoResolve: [] });
      await openInPractice(harness, 'a');
      harness.handlers.onPracticeVisitEnded();

      const opening = harness.handlers.onOpenTemplateWithRange('a', RANGE);
      await ticks();
      expect(harness.writesOf('segment')).toEqual([]);
      harness.writesOf('last-practiced')[0]?.resolve();
      await vi.waitFor(() => expect(harness.writesOf('segment')).toHaveLength(1));
      harness.writesOf('segment')[0]?.resolve();

      await expect(opening).resolves.toMatchObject({ id: 'a', segment: RANGE, lastPracticedAt: expect.any(Number) });
    });

    it('rejects and opens nothing when the range save fails (i)', async () => {
      const harness = createR14Harness([songTemplate('a', WITH_REFERENCE), songTemplate('b', WITH_REFERENCE)]);
      await openInPractice(harness, 'b');
      harness.handlers.onPracticeVisitEnded();
      harness.session.setTemplate.mockClear();
      harness.audio.load.mockClear();

      const opening = harness.handlers.onOpenTemplateWithRange('a', RANGE);
      await vi.waitFor(() => expect(harness.writesOf('segment')).toHaveLength(1));
      const cause = new Error('quota exceeded');
      harness.writesOf('segment')[0]?.reject(cause);

      // The app says why on My songs: the range was not saved, so nothing opened.
      await expect(opening).rejects.toMatchObject({ key: 'range-open-save-failed', cause });
      expect(harness.audio.load).not.toHaveBeenCalled();
      expect(harness.session.setTemplate).not.toHaveBeenCalled();
      expect(harness.wiring.currentTemplate()).toMatchObject({ id: 'b' });
    });

    it('rejects a song that is not stored', async () => {
      const harness = createR14Harness([]);

      await expect(harness.handlers.onOpenTemplateWithRange('gone', RANGE)).rejects.toThrow();
      expect(harness.writesOf('segment')).toEqual([]);
    });
  });

  describe('the automatic reference of an opened song', () => {
    it('starts only for a song with no stored reference event, not for a song with one or a warm-up', async () => {
      const harness = createR14Harness([songTemplate('fresh'), songTemplate('gapped', { referencePitches: GAPS }), warmupTemplate('w')]);

      await openInPractice(harness, 'gapped');
      harness.handlers.onPracticeVisitEnded();
      await openInPractice(harness, 'w');
      harness.handlers.onPracticeVisitEnded();
      expect(harness.analyses).toHaveLength(0);
      await openInPractice(harness, 'fresh');

      expect(harness.analyses).toHaveLength(1);
      expect(harness.audio.analyzeReferencePitches).toHaveBeenCalledWith(expect.not.objectContaining({ startSec: expect.anything() }));
    });

    it('saves the result and gives the current pass its target and the app the reference while playing (b)', async () => {
      const harness = createR14Harness([songTemplate('fresh')], { autoResolve: ['last-practiced'] });
      await openInPractice(harness, 'fresh');
      harness.setPlaybackState('playing');
      expect(harness.wiring.frameTarget(1.5)).toBeNull();

      harness.analyses[0]?.resolve(MELODY);
      await vi.waitFor(() => expect(harness.writesOf('reference')).toHaveLength(1));

      expect(harness.writesOf('reference')[0]?.payload).toEqual(MELODY);
      expect(harness.wiring.frameTarget(1.5)).toEqual({ midi: 60, kind: 'estimate' });
      expect(harness.view.setPracticeReference).toHaveBeenCalledWith('fresh', MELODY);
      expect(harness.view.setReferenceAnalysisProgress).toHaveBeenLastCalledWith(null);
      harness.writesOf('reference')[0]?.resolve();
      await vi.waitFor(() => expect(harness.records.get('fresh')?.referencePitches).toEqual(MELODY));
    });

    it('lets a reopen right after the result wait for its save and not analyse again (c)', async () => {
      const harness = createR14Harness([songTemplate('fresh')]);
      await openInPractice(harness, 'fresh');
      harness.analyses[0]?.resolve(MELODY);
      await vi.waitFor(() => expect(harness.writesOf('reference')).toHaveLength(1));
      harness.handlers.onPracticeVisitEnded();
      harness.audio.load.mockClear();

      const reopened = harness.handlers.onOpenTemplate('fresh');
      await ticks();
      expect(harness.audio.load).not.toHaveBeenCalled();
      harness.writesOf('reference')[0]?.resolve();
      await expect(reopened).resolves.toMatchObject({ referencePitches: MELODY });
      harness.handlers.onPracticeTemplateOpened('fresh');

      expect(harness.analyses).toHaveLength(1);
      expect(harness.wiring.frameTarget(2.5)).toEqual({ midi: 62, kind: 'estimate' });
    });

    it('saves nothing for a result with no event and analyses no more in that visit (d)', async () => {
      const harness = createR14Harness([songTemplate('fresh')]);
      await openInPractice(harness, 'fresh');

      harness.analyses[0]?.resolve([]);
      await vi.waitFor(() => expect(harness.view.setReferenceAnalysisProgress).toHaveBeenLastCalledWith(null));
      harness.wiring.updateCurrentTemplate({ ...songTemplate('fresh'), loopCount: 5 });
      await ticks();

      expect(harness.writesOf('reference')).toEqual([]);
      expect(harness.view.setPracticeReference).not.toHaveBeenCalled();
      expect(harness.analyses).toHaveLength(1);
    });

    it('saves a result of gaps only, gives no target and never analyses that song again (n)', async () => {
      const harness = createR14Harness([songTemplate('fresh')], { autoResolve: ['last-practiced', 'reference'] });
      await openInPractice(harness, 'fresh');

      harness.analyses[0]?.resolve(GAPS);
      await vi.waitFor(() => expect(harness.records.get('fresh')?.referencePitches).toEqual(GAPS));
      expect(harness.wiring.frameTarget(1.5)).toBeNull();
      harness.handlers.onPracticeVisitEnded();
      await openInPractice(harness, 'fresh');

      expect(harness.analyses).toHaveLength(1);
      expect(harness.wiring.frameTarget(1.5)).toBeNull();
    });

    it('says on the failure line that the reference was not made and does not try again in that visit, but on the next open', async () => {
      const harness = createR14Harness([songTemplate('fresh')]);
      await openInPractice(harness, 'fresh');

      harness.analyses[0]?.reject(new Error('decoded source missing'));
      await vi.waitFor(() => expect(harness.view.showPracticeVisitFailure).toHaveBeenCalledWith('reference-analysis-failed'));
      expect(harness.view.setReferenceAnalysisProgress).toHaveBeenLastCalledWith(null);
      harness.wiring.updateCurrentTemplate({ ...songTemplate('fresh'), loopCount: 5 });
      expect(harness.analyses).toHaveLength(1);
      harness.handlers.onPracticeVisitEnded();
      await openInPractice(harness, 'fresh');

      expect(harness.analyses).toHaveLength(2);
    });

    it('keeps the applied reference and says it was not saved when its save fails, and analyses again on the next open', async () => {
      const harness = createR14Harness([songTemplate('fresh')]);
      await openInPractice(harness, 'fresh');
      harness.analyses[0]?.resolve(MELODY);
      await vi.waitFor(() => expect(harness.writesOf('reference')).toHaveLength(1));

      harness.writesOf('reference')[0]?.reject(new Error('quota exceeded'));
      await vi.waitFor(() => expect(harness.view.showPracticeVisitFailure).toHaveBeenCalledWith('reference-save-failed'));

      expect(harness.wiring.frameTarget(1.5)).toEqual({ midi: 60, kind: 'estimate' });
      harness.handlers.onPracticeVisitEnded();
      await openInPractice(harness, 'fresh');
      expect(harness.analyses).toHaveLength(2);
    });

    it.each([
      ['pending', (_harness: R14Harness): void => undefined],
      ['failed', (harness: R14Harness): void => harness.writesOf('reference')[0]?.reject(new Error('quota exceeded'))]
    ] as const)('keeps the session\'s reference and targets through a repeat save while its save is %s (j)', async (_state, settle) => {
      const harness = createR14Harness([songTemplate('fresh')]);
      await openInPractice(harness, 'fresh');
      harness.analyses[0]?.resolve(MELODY);
      await vi.waitFor(() => expect(harness.writesOf('reference')).toHaveLength(1));
      settle(harness);
      await ticks();

      // The repeat save returns the stored song, which has no reference yet (main.ts onPracticeRepeatSettingsChange).
      expect(harness.wiring.updateCurrentTemplate({ ...songTemplate('fresh'), loopCount: 5 })).toBe(true);

      expect(harness.wiring.currentTemplate()).toMatchObject({ loopCount: 5, referencePitches: MELODY });
      expect(harness.wiring.frameTarget(1.5)).toEqual({ midi: 60, kind: 'estimate' });
    });

    it('changes nothing on the next visit for a save that settles after the student left and opened another song, and writes it once (a)', async () => {
      for (const outcome of ['saved', 'failed'] as const) {
        const harness = createR14Harness([songTemplate('fresh'), songTemplate('b', WITH_REFERENCE)]);
        await openInPractice(harness, 'fresh');
        harness.analyses[0]?.resolve(MELODY);
        await vi.waitFor(() => expect(harness.writesOf('reference')).toHaveLength(1));
        harness.handlers.onPracticeVisitEnded();
        await openInPractice(harness, 'b');
        await ticks();
        harness.view.setPracticeReference.mockClear();
        harness.view.setTemplates.mockClear();

        if (outcome === 'saved') {
          harness.writesOf('reference')[0]?.resolve();
        } else {
          harness.writesOf('reference')[0]?.reject(new Error('quota exceeded'));
        }
        await ticks();

        expect(harness.writesOf('reference'), outcome).toHaveLength(1);
        expect(harness.view.setPracticeReference, outcome).not.toHaveBeenCalled();
        expect(harness.view.showPracticeVisitFailure, outcome).not.toHaveBeenCalled();
        expect(harness.wiring.frameTarget(1.5), outcome).toEqual({ midi: 67, kind: 'manual' });
        if (outcome === 'saved') {
          expect(harness.records.get('fresh')?.referencePitches).toEqual(MELODY);
          expect(harness.view.setTemplates).toHaveBeenCalledOnce();
        }
      }
    });

    it('saves and shows nothing for a result that arrives after the student left, though the analysis ignored its abort (a)', async () => {
      const harness = createR14Harness([songTemplate('fresh')]);
      await openInPractice(harness, 'fresh');

      harness.handlers.onPracticeVisitEnded();
      harness.analyses[0]?.resolve(MELODY);
      await ticks();

      expect(harness.writesOf('reference')).toEqual([]);
      expect(harness.view.setPracticeReference).not.toHaveBeenCalled();
      expect(harness.wiring.frameTarget(1.5)).toBeNull();
    });
  });

  describe('where the automatic reference stops (k)', () => {
    it.each([
      ['leaving Practice (끝내기, back, a recording\'s result)', (harness: R14Harness): void => harness.handlers.onPracticeVisitEnded()],
      ['opening another template', (harness: R14Harness): void => void harness.handlers.onOpenTemplate('b')],
      ['opening another song with a range', (harness: R14Harness): void => void harness.handlers.onOpenTemplateWithRange('b', null)],
      ['starting the built-in warm-up', (harness: R14Harness): void => void harness.handlers.onStartBuiltinWarmup()],
      ['starting free sing', (harness: R14Harness): void => harness.handlers.onStartFreeSing()],
      ['adding a song', (harness: R14Harness): void => void harness.handlers.onAddSongFile(audioFile('other.mp3'))]
    ] as const)('aborts it and saves nothing on %s', async (_name, leave) => {
      const harness = createR14Harness([songTemplate('fresh'), songTemplate('b', WITH_REFERENCE)]);
      await openInPractice(harness, 'fresh');
      const analysis = harness.analyses[0];

      leave(harness);

      expect(analysis?.signal.aborted).toBe(true);
      expect(harness.view.setReferenceAnalysisProgress).toHaveBeenLastCalledWith(null);
      analysis?.reject(new DOMException('aborted', 'AbortError'));
      await ticks();
      expect(harness.writesOf('reference')).toEqual([]);
      expect(harness.view.showPracticeVisitFailure).not.toHaveBeenCalled();
    });

    it('keeps it running when playback stops in place, such as a microphone failure', async () => {
      const harness = createR14Harness([songTemplate('fresh')]);
      await openInPractice(harness, 'fresh');

      await harness.wiring.stopPractice();

      expect(harness.analyses[0]?.signal.aborted).toBe(false);
      harness.analyses[0]?.resolve(MELODY);
      await vi.waitFor(() => expect(harness.writesOf('reference')).toHaveLength(1));
    });
  });

  describe('the analysis progress on the status line (o)', () => {
    it('tells the app 0% at the start and then only each change of the whole percent, and nothing once the visit ended', () => {
      const harness = createR14Harness([songTemplate('fresh')]);
      return openInPractice(harness, 'fresh').then(() => {
        const analysis = harness.analyses[0];
        analysis?.onProgress(progressAt(1, 300));
        analysis?.onProgress(progressAt(3, 300));
        analysis?.onProgress(progressAt(4, 300));
        analysis?.onProgress(progressAt(6, 300));
        harness.handlers.onPracticeVisitEnded();
        analysis?.onProgress(progressAt(30, 300));

        expect(harness.view.setReferenceAnalysisProgress.mock.calls).toEqual([[0], [1], [2], [null]]);
      });
    });
  });

  describe('기준 다시 만들기 (e)', () => {
    const MIXED: ReferencePitchEvent[] = [
      { timeSec: 0.5, midi: 64, origin: 'manual' },
      { timeSec: 1, midi: 55, origin: 'analysis', confidence: 0.5 }
    ];

    it('replaces the analysis events with the new result and keeps the manual ones', async () => {
      const harness = createR14Harness([songTemplate('mixed', { referencePitches: MIXED })]);
      await openInPractice(harness, 'mixed');
      expect(harness.analyses).toHaveLength(0);

      harness.handlers.onRerunReferenceAnalysis();
      expect(harness.view.setReferenceAnalysisProgress).toHaveBeenLastCalledWith(0);
      harness.analyses[0]?.resolve([{ timeSec: 1.2, midi: 57, origin: 'analysis', confidence: 0.8 }]);
      await vi.waitFor(() => expect(harness.writesOf('reference')).toHaveLength(1));

      const replaced = [{ timeSec: 0.5, midi: 64, origin: 'manual' }, { timeSec: 1.2, midi: 57, origin: 'analysis', confidence: 0.8 }];
      expect(harness.writesOf('reference')[0]?.payload).toEqual(replaced);
      expect(harness.view.setPracticeReference).toHaveBeenCalledWith('mixed', replaced);
      expect(harness.wiring.frameTarget(1.5)).toEqual({ midi: 57, kind: 'estimate' });
    });

    it('keeps the old reference and says it was not made when the new analysis fails', async () => {
      const harness = createR14Harness([songTemplate('mixed', { referencePitches: MIXED })]);
      await openInPractice(harness, 'mixed');

      harness.handlers.onRerunReferenceAnalysis();
      harness.analyses[0]?.reject(new Error('decoded source missing'));
      await vi.waitFor(() => expect(harness.view.showPracticeVisitFailure).toHaveBeenCalledWith('reference-analysis-failed'));

      expect(harness.writesOf('reference')).toEqual([]);
      expect(harness.view.setPracticeReference).not.toHaveBeenCalled();
      expect(harness.wiring.frameTarget(1.5)).toEqual({ midi: 55, kind: 'estimate' });
    });

    it('keeps the old reference for a result with no event', async () => {
      const harness = createR14Harness([songTemplate('mixed', { referencePitches: MIXED })]);
      await openInPractice(harness, 'mixed');

      harness.handlers.onRerunReferenceAnalysis();
      harness.analyses[0]?.resolve([]);
      await vi.waitFor(() => expect(harness.view.setReferenceAnalysisProgress).toHaveBeenLastCalledWith(null));

      expect(harness.writesOf('reference')).toEqual([]);
      expect(harness.wiring.frameTarget(1.5)).toEqual({ midi: 55, kind: 'estimate' });
    });

    it('starts no second analysis while one runs, and none for a warm-up', async () => {
      const harness = createR14Harness([songTemplate('fresh'), warmupTemplate('w')]);
      await openInPractice(harness, 'fresh');

      harness.handlers.onRerunReferenceAnalysis();
      expect(harness.analyses).toHaveLength(1);
      harness.handlers.onPracticeVisitEnded();
      await openInPractice(harness, 'w');
      harness.handlers.onRerunReferenceAnalysis();

      expect(harness.analyses).toHaveLength(1);
    });
  });
});

// Redesign 2026-11 §7 "R2-1 구현 기준": a YouTube song is a song without a file, named from its oEmbed title, never
// analysed, and its length is saved once the player tells it, through the song's saves, on the real store.
describe('YouTube songs in the practice wiring (redesign §7 R2-1)', () => {
  const VIDEO = 'dQw4w9WgXcQ';
  const OTHER_VIDEO = 'AAAAAAAAAAA';

  const templateOf = (result: PracticeTemplate | { template: PracticeTemplate } | null): PracticeTemplate => {
    if (!result) {
      throw new Error('the song was not opened');
    }
    return 'template' in result ? result.template : result;
  };

  async function createYouTubeHarness(options: { locale?: AppLocale; fetchTitle?: (videoId: string) => Promise<string | null> } = {}) {
    const store = await LocalPracticeStore.open(`wiring-youtube-${crypto.randomUUID()}`);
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
      showLastPracticeSaveFailure: vi.fn(),
      setReferenceAnalysisProgress: vi.fn<(percent: number | null) => void>(),
      setPracticeReference: vi.fn<(templateId: string, pitches: readonly ReferencePitchEvent[]) => void>(),
      showPracticeVisitFailure: vi.fn<(failure: PracticeVisitFailure) => void>(),
      updatePracticeSong: vi.fn<(template: PracticeTemplate) => void>()
    };
    const audio = {
      load: vi.fn(async () => 120),
      unload: vi.fn(),
      getWaveformPeaks: vi.fn(() => [0.1]),
      preflightPitchShift: vi.fn(async () => ENABLED),
      analyzeReferencePitches: vi.fn((_options?: ReferenceAnalysisOptions) => new Promise<ReferencePitchEvent[]>(() => undefined))
    };
    const session = {
      playbackState: 'idle' as const,
      setTemplate: vi.fn<(template: PracticeTemplate) => void>(),
      start: vi.fn(async () => undefined),
      pause: vi.fn(async () => undefined),
      resume: vi.fn(async () => undefined),
      pauseForBackground: vi.fn(async () => undefined),
      stop: vi.fn(),
      changeSemitone: vi.fn(),
      changeTempo: vi.fn(),
      updateSegment: vi.fn()
    };
    const fetchYouTubeTitle = vi.fn(options.fetchTitle ?? (async () => null));
    const wiring = createPracticeWiring({
      store,
      audio,
      session,
      warmup: { play: vi.fn<WarmupAudioEngine['play']>(async () => undefined), stop: vi.fn(), stopForBackground: vi.fn() },
      pitchMonitor: { stop: vi.fn(async () => undefined) },
      startPractice: createStartPracticeHandler({ store, audio }),
      stopRecordingIfActive: async () => false,
      runtimeLocale: { current: () => options.locale ?? 'en' },
      fetchYouTubeTitle,
      view: () => view,
      progress: () => ({ beginSongRun: vi.fn(), endSongRun: vi.fn(), handleWarmupEvent: vi.fn() }),
      activeSemitoneShift: () => 0
    });
    // What the app does with an opened song: Practice shows it and its visit starts.
    const visit = (song: PracticeTemplate) => {
      wiring.handlers.onPracticeTemplateOpened(song.id);
      wiring.handlers.onPracticeSongOpened(song.id);
    };
    const add = async (videoId: string) => {
      const song = templateOf(await wiring.handlers.onAddYouTubeSong(videoId));
      visit(song);
      return song;
    };
    const open = async (templateId: string) => {
      const song = templateOf(await wiring.handlers.onOpenTemplate(templateId));
      visit(song);
      return song;
    };
    const stored = async (templateId: string) => {
      const song = await store.getTemplate(templateId);
      if (!song || !isYouTubeTemplate(song)) {
        throw new Error(`no YouTube song ${templateId}`);
      }
      return song;
    };
    return { store, view, audio, session, fetchYouTubeTitle, wiring, handlers: wiring.handlers, add, open, stored };
  }

  // Redesign 2026-11 §6 R3-5: a take becomes the reference of a section of a YouTube song, through the song's saves.
  describe('a take as the guide reference of a section (R3-5)', () => {
    const SECTION = { startSec: 10, endSec: 20 };
    const OTHER_SECTION = { startSec: 30, endSec: 40 };
    const GUIDE = guideEventsOf([{ startSec: 11, endSec: 13, midi: 60 }, { startSec: 14, endSec: 16, midi: 62 }], SECTION);
    const OTHER_GUIDE = guideEventsOf([{ startSec: 32, endSec: 35, midi: 65 }], OTHER_SECTION);
    const timesOf = (events: readonly ReferencePitchEvent[] | undefined) => (events ?? []).map((event) => [event.timeSec, event.midi]);

    async function openedSong(extra: ReferencePitchEvent[] = []) {
      const harness = await createYouTubeHarness();
      const added = await harness.add(VIDEO);
      await harness.store.saveTemplate({ ...added, referencePitches: extra, source: { ...added.source, durationSec: 200 } });
      const song = await harness.open(added.id);
      return { harness, song };
    }

    it('saves the guide into the stored song, shows it in the lane, judges and copies it, and keeps the events outside', async () => {
      const outside: ReferencePitchEvent = { timeSec: 5, midi: 70, origin: 'manual' };
      const { harness, song } = await openedSong([outside]);

      await expect(harness.handlers.onSaveTakeGuide(song.id, SECTION, GUIDE, false)).resolves.toBe('saved');

      const stored = (await harness.stored(song.id)).referencePitches;
      expect(timesOf(stored)).toEqual([[5, 70], [10, null], [11, 60], [13, null], [14, 62], [16, null], [20, 70]]);
      expect(harness.view.setPracticeReference).toHaveBeenLastCalledWith(song.id, stored);
      expect(harness.view.setTemplates).toHaveBeenLastCalledWith([expect.objectContaining({ id: song.id, referencePitches: stored })]);
      expect(harness.wiring.currentTemplate()?.referencePitches).toEqual(stored);
      expect(harness.wiring.frameTarget(12)).toEqual({ midi: 60, kind: 'manual' });
      expect(harness.wiring.frameTarget(13.5)).toBeNull();
      expect(harness.wiring.frameTarget(15)).toEqual({ midi: 62, kind: 'manual' });
      // The manual 70 held from 5 keeps sounding from B on (세부 결정 3: what is heard from B on stays as it was).
      expect(harness.wiring.frameTarget(25)).toEqual({ midi: 70, kind: 'manual' });
      expect(timesOf(referenceEventsForSection(harness.wiring.currentTemplate()?.referencePitches ?? [], SECTION))).toEqual([[10, null], [11, 60], [13, null], [14, 62], [16, null]]);
      expect(harness.view.showPracticeVisitFailure).not.toHaveBeenCalled();
    });

    it('asks first when a note is in the section, writes nothing until it is confirmed, and then replaces every origin there', async () => {
      const { harness, song } = await openedSong([{ timeSec: 12, midi: 55, origin: 'manual' }, { timeSec: 18, midi: 57, origin: 'analysis' }, { timeSec: 20, midi: 59, origin: 'manual' }]);
      const writes = vi.spyOn(harness.store, 'replaceTemplateReferenceInSection');

      await expect(harness.handlers.onSaveTakeGuide(song.id, SECTION, GUIDE, false)).resolves.toBe('needs-confirm');
      expect(writes).not.toHaveBeenCalled();
      expect(harness.view.setPracticeReference).not.toHaveBeenCalled();
      expect(timesOf((await harness.stored(song.id)).referencePitches)).toEqual([[12, 55], [18, 57], [20, 59]]);

      await expect(harness.handlers.onSaveTakeGuide(song.id, SECTION, GUIDE, true)).resolves.toBe('saved');
      expect(timesOf((await harness.stored(song.id)).referencePitches)).toEqual([[10, null], [11, 60], [13, null], [14, 62], [16, null], [20, 59]]);
    });

    it('asks when the stored note sits on the millisecond that A rounds to', async () => {
      const section = { startSec: 12.4824, endSec: 14.4824 };
      const { harness, song } = await openedSong([{ timeSec: 12.482, midi: 55, origin: 'manual' }]);
      const writes = vi.spyOn(harness.store, 'replaceTemplateReferenceInSection');

      await expect(harness.handlers.onSaveTakeGuide(song.id, section, guideEventsOf([{ startSec: 13, endSec: 14, midi: 60 }], section), false)).resolves.toBe('needs-confirm');

      expect(writes).not.toHaveBeenCalled();
    });

    it('does not ask when the section holds only rests, and saves over them', async () => {
      const { harness, song } = await openedSong([{ timeSec: 12, midi: null, origin: 'analysis' }]);

      await expect(harness.handlers.onSaveTakeGuide(song.id, SECTION, GUIDE, false)).resolves.toBe('saved');
      expect((await harness.stored(song.id)).referencePitches?.some((event) => event.timeSec === 12)).toBe(false);
    });

    it('changes nothing and rejects when the write fails, and the next save still works', async () => {
      const { harness, song } = await openedSong([{ timeSec: 5, midi: 70, origin: 'manual' }]);
      const before = (await harness.stored(song.id)).referencePitches;
      vi.spyOn(harness.store, 'replaceTemplateReferenceInSection').mockRejectedValueOnce(new Error('quota exceeded'));

      await expect(harness.handlers.onSaveTakeGuide(song.id, SECTION, GUIDE, true)).rejects.toThrow('quota exceeded');

      expect((await harness.stored(song.id)).referencePitches).toEqual(before);
      expect(harness.wiring.currentTemplate()?.referencePitches).toEqual(before);
      expect(harness.view.setPracticeReference).not.toHaveBeenCalled();
      expect(harness.wiring.frameTarget(12)).toEqual({ midi: 70, kind: 'manual' });
      await expect(harness.handlers.onSaveTakeGuide(song.id, SECTION, GUIDE, true)).resolves.toBe('saved');
      expect(harness.wiring.frameTarget(12)).toEqual({ midi: 60, kind: 'manual' });
    });

    it('keeps both guides when two sections are saved one right after the other, and in the order they were asked', async () => {
      const { harness, song } = await openedSong();

      const first = harness.handlers.onSaveTakeGuide(song.id, SECTION, GUIDE, true);
      const second = harness.handlers.onSaveTakeGuide(song.id, OTHER_SECTION, OTHER_GUIDE, true);
      await expect(Promise.all([first, second])).resolves.toEqual(['saved', 'saved']);

      expect(timesOf((await harness.stored(song.id)).referencePitches)).toEqual([[10, null], [11, 60], [13, null], [14, 62], [16, null], [30, null], [32, 65], [35, null]]);
      expect(harness.wiring.frameTarget(33)).toEqual({ midi: 65, kind: 'manual' });
      expect(harness.wiring.frameTarget(12)).toEqual({ midi: 60, kind: 'manual' });
    });

    it('waits for a pending section list save and keeps both', async () => {
      const { harness, song } = await openedSong();
      const sections = harness.handlers.onPracticeSectionsChange(song.id, [{ id: 's1', name: 'A', startSec: 10, endSec: 20, memo: '' }]);

      const guide = harness.handlers.onSaveTakeGuide(song.id, SECTION, GUIDE, true);

      await expect(Promise.all([sections, guide])).resolves.toBeDefined();
      const stored = await harness.stored(song.id);
      expect(stored.sections).toHaveLength(1);
      expect(stored.referencePitches).toHaveLength(5);
      expect(harness.wiring.frameTarget(12)).toEqual({ midi: 60, kind: 'manual' });
    });

    it('saves for a song that is not in Practice without touching the current song, and Practice reads it when the song is opened', async () => {
      const { harness, song } = await openedSong();
      const other = await harness.add(OTHER_VIDEO);
      await harness.store.saveTemplate({ ...other, source: { ...other.source, durationSec: 200 } });

      await expect(harness.handlers.onSaveTakeGuide(song.id, SECTION, GUIDE, true)).resolves.toBe('saved');

      expect(harness.wiring.currentTemplate()?.id).toBe(other.id);
      expect(harness.view.setPracticeReference).not.toHaveBeenCalled();
      expect(harness.wiring.frameTarget(12)).toBeNull();
      await harness.open(song.id);
      expect(harness.wiring.frameTarget(12)).toEqual({ midi: 60, kind: 'manual' });
    });

    it('rejects a song that is gone and creates nothing', async () => {
      const harness = await createYouTubeHarness();

      await expect(harness.handlers.onSaveTakeGuide('missing', SECTION, GUIDE, true)).rejects.toThrow(/missing/);
      await expect(harness.handlers.onReleaseTakeGuide('missing', SECTION)).rejects.toThrow(/missing/);
      expect(await harness.store.getTemplate('missing')).toBeNull();
    });

    it('releases only the take events inside the section, keeping manual and analysis ones there and every event outside', async () => {
      const { harness, song } = await openedSong([{ timeSec: 8, midi: 50, origin: 'take' }, { timeSec: 12, midi: 55, origin: 'manual' }]);
      await harness.handlers.onSaveTakeGuide(song.id, { startSec: 14, endSec: 20 }, [{ timeSec: 14, midi: 62, origin: 'take' }, { timeSec: 16, midi: null, origin: 'take' }], true);

      await harness.handlers.onReleaseTakeGuide(song.id, SECTION);

      const stored = (await harness.stored(song.id)).referencePitches;
      // The take note at 8 runs into A, so a take rest at A ends it; the manual 55 held through B is put back at B by the save.
      expect(timesOf(stored)).toEqual([[8, 50], [10, null], [12, 55], [20, 55]]);
      expect(harness.wiring.currentTemplate()?.referencePitches).toEqual(stored);
      expect(harness.view.setPracticeReference).toHaveBeenLastCalledWith(song.id, stored);
      expect(harness.view.setTemplates).toHaveBeenLastCalledWith([expect.objectContaining({ id: song.id, referencePitches: stored })]);
      expect(harness.wiring.frameTarget(15)).toEqual({ midi: 55, kind: 'manual' });
    });

    it('rejects a failed release and changes nothing', async () => {
      const { harness, song } = await openedSong();
      await harness.handlers.onSaveTakeGuide(song.id, SECTION, GUIDE, true);
      const before = (await harness.stored(song.id)).referencePitches;
      vi.spyOn(harness.store, 'removeTemplateReferenceOrigin').mockRejectedValueOnce(new Error('disk full'));

      await expect(harness.handlers.onReleaseTakeGuide(song.id, SECTION)).rejects.toThrow('disk full');

      expect((await harness.stored(song.id)).referencePitches).toEqual(before);
      expect(harness.wiring.frameTarget(12)).toEqual({ midi: 60, kind: 'manual' });
    });
  });

  it('adds the song of a video named "YouTube video" in the language, without a file, and opens the stored one again', async () => {
    const harness = await createYouTubeHarness({ locale: 'ja' });

    const song = await harness.add(VIDEO);

    expect(song).toMatchObject({ name: 'YouTube動画', type: 'song', source: { kind: 'youtube', videoId: VIDEO, title: '', durationSec: 0, blobKey: null } });
    expect(harness.audio.load).not.toHaveBeenCalled();
    expect(harness.audio.preflightPitchShift).not.toHaveBeenCalled();
    expect(harness.session.setTemplate).toHaveBeenLastCalledWith(song);
    expect(await harness.store.getSourceBlob(song.id)).toBeNull();
    // A second link of the same video opens that song; another video adds its own.
    const again = await harness.add(VIDEO);
    expect(again.id).toBe(song.id);
    expect((await harness.store.listTemplates()).map((listed) => listed.id)).toEqual([song.id]);
    const other = await harness.add(OTHER_VIDEO);
    expect(other.id).not.toBe(song.id);
    expect(await harness.store.listTemplates()).toHaveLength(2);
  });

  it('never analyses a YouTube song, nor the file song decoded before it, and has no reference to make again', async () => {
    const harness = await createYouTubeHarness();
    await harness.store.saveTemplate(songTemplate('file'), new Blob(['file'], { type: 'audio/mpeg' }));
    // A file song without a reference is analysed: the harness sees an analysis start.
    await harness.open('file');
    expect(harness.audio.analyzeReferencePitches).toHaveBeenCalledOnce();
    harness.handlers.onPracticeVisitEnded();

    await harness.add(VIDEO);
    harness.handlers.onRerunReferenceAnalysis();
    await flushPromises();

    expect(harness.audio.analyzeReferencePitches).toHaveBeenCalledOnce();
    expect(harness.audio.unload).toHaveBeenCalled();
    expect(harness.view.showPracticeVisitFailure).not.toHaveBeenCalled();
    expect(harness.view.setPracticeReference).not.toHaveBeenCalled();
    expect((await harness.stored((await harness.store.listTemplates()).find(isYouTubeTemplate)?.id ?? '')).referencePitches).toEqual([]);
  });

  it('reads the title once on open, keeps it as the source title and names the song after it', async () => {
    const harness = await createYouTubeHarness({ fetchTitle: async () => 'Song Title (Official MV)' });

    const song = await harness.add(VIDEO);

    await vi.waitFor(async () => expect((await harness.stored(song.id)).source.title).toBe('Song Title (Official MV)'));
    expect(harness.fetchYouTubeTitle).toHaveBeenCalledExactlyOnceWith(VIDEO);
    expect((await harness.stored(song.id)).name).toBe('Song Title (Official MV)');
    expect(harness.view.updatePracticeSong).toHaveBeenLastCalledWith(expect.objectContaining({ id: song.id, name: 'Song Title (Official MV)' }));
    // A song with its title does not ask again; opened from the list it has no file to decode either.
    harness.handlers.onPracticeVisitEnded();
    await harness.open(song.id);
    await flushPromises();
    expect(harness.fetchYouTubeTitle).toHaveBeenCalledOnce();
    expect(harness.audio.load).not.toHaveBeenCalled();
    expect(harness.audio.preflightPitchShift).not.toHaveBeenCalled();
    expect(harness.session.setTemplate).toHaveBeenLastCalledWith(expect.objectContaining({ id: song.id }));
  });

  it('keeps the placeholder name when the title cannot be read, and asks once more on the next open', async () => {
    const titles = ['', null, 'Later Title'];
    const harness = await createYouTubeHarness({ fetchTitle: async () => titles.shift() ?? null });

    const song = await harness.add(VIDEO);
    await flushPromises();
    expect((await harness.stored(song.id))).toMatchObject({ name: 'YouTube video', source: { title: '' } });
    harness.handlers.onPracticeVisitEnded();
    await harness.open(song.id);
    await flushPromises();
    expect((await harness.stored(song.id))).toMatchObject({ name: 'YouTube video', source: { title: '' } });
    expect(harness.view.updatePracticeSong).not.toHaveBeenCalled();
    harness.handlers.onPracticeVisitEnded();
    await harness.open(song.id);

    await vi.waitFor(async () => expect((await harness.stored(song.id)).source.title).toBe('Later Title'));
    expect(harness.fetchYouTubeTitle).toHaveBeenCalledTimes(3);
    expect((await harness.stored(song.id)).name).toBe('Later Title');
  });

  it('keeps a name the student gave when the title arrives after it', async () => {
    let answer: (title: string | null) => void = () => undefined;
    const harness = await createYouTubeHarness({ fetchTitle: () => new Promise((resolve) => { answer = resolve; }) });
    const song = await harness.add(VIDEO);
    await harness.store.updateTemplateTitle(song.id, 'My warm-up song', 5);

    answer('Real Title');

    await vi.waitFor(async () => expect((await harness.stored(song.id)).source.title).toBe('Real Title'));
    expect((await harness.stored(song.id)).name).toBe('My warm-up song');
  });

  it('writes a title that arrives after another song opened to its own song only', async () => {
    const answers = new Map<string, (title: string | null) => void>();
    const harness = await createYouTubeHarness({ fetchTitle: (videoId) => new Promise((resolve) => { answers.set(videoId, resolve); }) });
    const first = await harness.add(VIDEO);
    harness.handlers.onPracticeVisitEnded();
    const second = await harness.add(OTHER_VIDEO);

    answers.get(VIDEO)?.('First Title');

    await vi.waitFor(async () => expect((await harness.stored(first.id)).source.title).toBe('First Title'));
    expect((await harness.stored(second.id))).toMatchObject({ name: 'YouTube video', source: { title: '' } });
    expect(harness.view.updatePracticeSong).not.toHaveBeenCalled();
    expect(harness.wiring.currentTemplate()?.id).toBe(second.id);
  });

  it.each([
    ['the length first', true],
    ['the tempo first', false]
  ])('saves the length the player tells once and keeps a tempo saved with it (%s)', async (_order, lengthFirst) => {
    const harness = await createYouTubeHarness();
    const song = await harness.add(VIDEO);

    if (lengthFirst) {
      harness.wiring.youtubeDurationKnown(212.5);
      void harness.handlers.onTempoRateChange(0.75);
    } else {
      void harness.handlers.onTempoRateChange(0.75);
      harness.wiring.youtubeDurationKnown(212.5);
    }

    await vi.waitFor(async () => expect(await harness.stored(song.id)).toMatchObject({ tempoRate: 0.75, source: { durationSec: 212.5 } }));
    await vi.waitFor(() => expect(harness.view.updatePracticeSong).toHaveBeenCalledWith(expect.objectContaining({ source: expect.objectContaining({ durationSec: 212.5 }) })));
    // The length is known now: a later report of the player saves nothing.
    const shown = harness.view.updatePracticeSong.mock.calls.length;
    harness.wiring.youtubeDurationKnown(300);
    await flushPromises();
    expect(harness.view.updatePracticeSong).toHaveBeenCalledTimes(shown);
    expect((await harness.stored(song.id)).source.durationSec).toBe(212.5);
    expect(harness.wiring.currentTemplate()).toMatchObject({ source: { durationSec: 212.5 } });
  });

  it('saves no length for a file song in Practice', async () => {
    const harness = await createYouTubeHarness();
    await harness.store.saveTemplate(songTemplate('file', { referencePitches: [{ timeSec: 0, midi: 60, origin: 'analysis' }] }), new Blob(['file'], { type: 'audio/mpeg' }));
    await harness.open('file');

    harness.wiring.youtubeDurationKnown(99);
    await flushPromises();

    expect((await harness.store.getTemplate('file'))?.source.durationSec).toBe(120);
    expect(harness.view.updatePracticeSong).not.toHaveBeenCalled();
  });
});

async function flushPromises(): Promise<void> {
  for (let index = 0; index < 5; index += 1) {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  }
}
