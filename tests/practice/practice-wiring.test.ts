import type { PracticeStartInput } from '../../src/app-runtime';
import type { PitchShiftCapability } from '../../src/audio/pitch-shift';
import type { WarmupAudioEngine } from '../../src/audio/warmup-engine';
import { createPracticeWiring } from '../../src/practice/practice-wiring';
import type { PracticeTemplate } from '../../src/storage/local-store';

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

function practiceStartInput(): PracticeStartInput {
  return { source: new File(['started'], 'started.mp3', { type: 'audio/mpeg' }), name: 'Started', semitoneShift: -2 };
}

function createWiringHarness(templates: readonly PracticeTemplate[]) {
  const byId = new Map(templates.map((template) => [template.id, template]));
  let playbackState: 'idle' | 'playing' | 'paused' = 'idle';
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
    stop: vi.fn(() => {
      playbackState = 'idle';
    }),
    changeSemitone: vi.fn<(requestedShift: number) => void>()
  };
  const warmup = { play: vi.fn<WarmupAudioEngine['play']>(async () => undefined), stop: vi.fn() };
  const pitchMonitor = { stop: vi.fn(async () => undefined) };
  const view = {
    setPitchShiftCapability: vi.fn(),
    setPlaybackFailure: vi.fn(),
    setPracticePass: vi.fn(),
    setTemplates: vi.fn(),
    setWarmupTargetNote: vi.fn()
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
      listTemplates: async () => [...templates]
    },
    audio,
    session,
    warmup,
    pitchMonitor,
    startPractice,
    stopRecordingIfActive,
    view: () => view,
    progress: () => progress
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
    }
  };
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
