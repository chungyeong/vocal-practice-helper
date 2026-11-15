import * as recordingLifecycle from '../../src/practice/recording-lifecycle';

const { stopRecordingBeforePracticeTeardown } = recordingLifecycle;

interface RecordingOperationToken {
  readonly id: symbol;
}

type RecordingStopIntent = 'save' | 'discard';

interface RecordingOperationCoordinator<Recording, Result> {
  begin(): RecordingOperationToken | null;
  attach(token: RecordingOperationToken, recording: Recording): boolean;
  markFatal(token: RecordingOperationToken): boolean;
  isActive(token: RecordingOperationToken): boolean;
  stop(token: RecordingOperationToken, intent?: RecordingStopIntent): Promise<Result> | null;
  complete(token: RecordingOperationToken): boolean;
}

type RecordingOperationCoordinatorFactory = <Recording, Result>(
  stopRecording: (recording: Recording, intent: RecordingStopIntent) => Promise<Result>
) => RecordingOperationCoordinator<Recording, Result>;

type AttachRecordingOrCleanup = <Recording extends { stop(): Promise<unknown>; discard(): Promise<void> }, Result>(
  coordinator: RecordingOperationCoordinator<Recording, Result>,
  token: RecordingOperationToken,
  recording: Recording,
  onCleanupError?: (error: unknown) => void,
  unattached?: RecordingStopIntent
) => Promise<boolean>;

type ResolveStartedResourceOwnership = (
  started: Promise<void>,
  isActive: () => boolean,
  stopResource: () => Promise<void>
) => Promise<boolean>;

const coordinatorFactory = (recordingLifecycle as unknown as {
  createRecordingOperationCoordinator?: RecordingOperationCoordinatorFactory;
}).createRecordingOperationCoordinator;
const attachRecordingOrCleanup = (recordingLifecycle as unknown as {
  attachRecordingOrCleanup?: AttachRecordingOrCleanup;
}).attachRecordingOrCleanup;
const resolveStartedResourceOwnership = (recordingLifecycle as unknown as {
  resolveStartedResourceOwnership?: ResolveStartedResourceOwnership;
}).resolveStartedResourceOwnership;

function createCoordinator<Recording, Result>(
  stopRecording: (recording: Recording, intent: RecordingStopIntent) => Promise<Result>
): RecordingOperationCoordinator<Recording, Result> {
  if (!coordinatorFactory) {
    throw new Error('createRecordingOperationCoordinator is not implemented');
  }
  return coordinatorFactory(stopRecording);
}

function attachOrCleanup<Recording extends { stop(): Promise<unknown>; discard(): Promise<void> }, Result>(
  coordinator: RecordingOperationCoordinator<Recording, Result>,
  token: RecordingOperationToken,
  recording: Recording,
  onCleanupError?: (error: unknown) => void,
  unattached?: RecordingStopIntent
): Promise<boolean> {
  if (!attachRecordingOrCleanup) {
    throw new Error('attachRecordingOrCleanup is not implemented');
  }
  return attachRecordingOrCleanup(coordinator, token, recording, onCleanupError, unattached);
}

function resolveResourceOwnership(
  started: Promise<void>,
  isActive: () => boolean,
  stopResource: () => Promise<void>
): Promise<boolean> {
  if (!resolveStartedResourceOwnership) {
    throw new Error('resolveStartedResourceOwnership is not implemented');
  }
  return resolveStartedResourceOwnership(started, isActive, stopResource);
}

describe('recording lifecycle', () => {
  it('stops practice adapters after a successful recording finalization', async () => {
    const stop = vi.fn(async () => 'recording');
    const stopPractice = vi.fn(async () => undefined);

    await expect(stopRecordingBeforePracticeTeardown({ stop }, stopPractice)).resolves.toBe('recording');

    expect(stopPractice).toHaveBeenCalledOnce();
  });

  it('still stops practice adapters when recording finalization fails', async () => {
    const stop = vi.fn(async () => Promise.reject(new Error('chunk write failed')));
    const stopPractice = vi.fn(async () => undefined);

    await expect(stopRecordingBeforePracticeTeardown({ stop }, stopPractice)).rejects.toThrow('chunk write failed');

    expect(stopPractice).toHaveBeenCalledOnce();
  });

  describe('stop intent (R3-1)', () => {
    function intentCoordinator() {
      const saved = vi.fn(async () => 'saved');
      const discarded = vi.fn(async () => 'discarded');
      const coordinator = createCoordinator<object, string>((_recording, intent) => (intent === 'save' ? saved() : discarded()));
      const token = coordinator.begin();
      if (!token) {
        throw new Error('Recording operation was not created.');
      }
      coordinator.attach(token, {});
      return { coordinator, token, saved, discarded };
    }

    it('saves by default', async () => {
      const { coordinator, token, saved, discarded } = intentCoordinator();

      await expect(coordinator.stop(token)).resolves.toBe('saved');

      expect(saved).toHaveBeenCalledOnce();
      expect(discarded).not.toHaveBeenCalled();
    });

    it('hands a discard intent to the stop callback and never runs the save', async () => {
      const { coordinator, token, saved, discarded } = intentCoordinator();

      await expect(coordinator.stop(token, 'discard')).resolves.toBe('discarded');

      expect(discarded).toHaveBeenCalledOnce();
      expect(saved).not.toHaveBeenCalled();
      expect(coordinator.begin()).not.toBeNull();
    });

    it('lets the first stop decide: a save asked for after a discard is the discard, and the reverse', async () => {
      const first = intentCoordinator();
      const discarding = first.coordinator.stop(first.token, 'discard');
      const savingAfter = first.coordinator.stop(first.token, 'save');
      expect(savingAfter).toBe(discarding);
      await discarding;
      expect(first.saved).not.toHaveBeenCalled();

      const second = intentCoordinator();
      const saving = second.coordinator.stop(second.token, 'save');
      const discardingAfter = second.coordinator.stop(second.token, 'discard');
      expect(discardingAfter).toBe(saving);
      await saving;
      expect(second.discarded).not.toHaveBeenCalled();
    });
  });

  it('creates unique ownership before async start and refuses a late attach after fatal failure', () => {
    const coordinator = createCoordinator<{ stop(): Promise<string> }, string>((recording) => recording.stop());
    const first = coordinator.begin();
    if (!first) {
      throw new Error('First recording operation was not created.');
    }

    expect(coordinator.begin()).toBeNull();
    expect(coordinator.markFatal(first)).toBe(true);
    expect(coordinator.attach(first, { stop: async () => 'first' })).toBe(false);
    expect(coordinator.isActive(first)).toBe(false);
    expect(coordinator.begin()).toBeNull();

    expect(coordinator.complete(first)).toBe(true);
    const second = coordinator.begin();
    expect(second).not.toBeNull();
    expect(second).not.toBe(first);
  });

  it('returns an inactive start result when fatal cleanup wins during pending pitch startup', async () => {
    let finishPitchStart: (() => void) | undefined;
    const pitchStart = new Promise<void>((resolve) => {
      finishPitchStart = resolve;
    });
    const coordinator = createCoordinator<{ stop(): Promise<string> }, string>((recording) => recording.stop());
    const token = coordinator.begin();
    if (!token) {
      throw new Error('Recording operation was not created.');
    }
    expect(coordinator.attach(token, { stop: async () => 'recording' })).toBe(true);

    const startResult = (async () => {
      await pitchStart;
      return coordinator.isActive(token);
    })();
    expect(coordinator.markFatal(token)).toBe(true);
    expect(coordinator.begin()).toBeNull();
    finishPitchStart?.();

    await expect(startResult).resolves.toBe(false);
    expect(coordinator.complete(token)).toBe(true);
  });

  it('caches one stop operation and retains ownership until that stop settles', async () => {
    let finishStop: ((result: string) => void) | undefined;
    const stop = vi.fn(() => new Promise<string>((resolve) => {
      finishStop = resolve;
    }));
    const coordinator = createCoordinator<{ stop(): Promise<string> }, string>((recording) => recording.stop());
    const token = coordinator.begin();
    if (!token) {
      throw new Error('Recording operation was not created.');
    }
    expect(coordinator.attach(token, { stop })).toBe(true);

    const firstStop = coordinator.stop(token);
    const repeatedStop = coordinator.stop(token);

    expect(firstStop).not.toBeNull();
    expect(repeatedStop).toBe(firstStop);
    expect(stop).toHaveBeenCalledOnce();
    expect(coordinator.complete(token)).toBe(false);
    expect(coordinator.begin()).toBeNull();

    finishStop?.('recording');
    await expect(firstStop).resolves.toBe('recording');
    expect(coordinator.begin()).not.toBeNull();
  });

  it('ignores stale completion, fatal, and stop callbacks after a newer operation owns state', async () => {
    const coordinator = createCoordinator<{ stop(): Promise<string> }, string>((recording) => recording.stop());
    const first = coordinator.begin();
    if (!first) {
      throw new Error('First recording operation was not created.');
    }
    expect(coordinator.attach(first, { stop: async () => 'first' })).toBe(true);
    await expect(coordinator.stop(first)).resolves.toBe('first');

    const second = coordinator.begin();
    if (!second) {
      throw new Error('Second recording operation was not created.');
    }
    expect(coordinator.attach(second, { stop: async () => 'second' })).toBe(true);

    expect(coordinator.markFatal(first)).toBe(false);
    expect(coordinator.complete(first)).toBe(false);
    expect(coordinator.stop(first)).toBeNull();
    expect(coordinator.isActive(second)).toBe(true);
    expect(coordinator.complete(second)).toBe(true);
  });

  it.each(['save', 'discard'] as const)('attaches an owned recording without stopping or discarding it (%s)', async (unattached) => {
    const stop = vi.fn(async () => 'recording');
    const discard = vi.fn(async () => undefined);
    const coordinator = createCoordinator<{ stop(): Promise<string>; discard(): Promise<void> }, string>(async () => 'recording');
    const token = coordinator.begin();
    if (!token) {
      throw new Error('Recording operation was not created.');
    }

    await expect(attachOrCleanup(coordinator, token, { stop, discard }, undefined, unattached)).resolves.toBe(true);

    expect(stop).not.toHaveBeenCalled();
    expect(discard).not.toHaveBeenCalled();
    expect(coordinator.isActive(token)).toBe(true);
  });

  it('awaits a rejected attach cleanup before releasing ownership', async () => {
    let finishCleanup: (() => void) | undefined;
    const stop = vi.fn(() => new Promise<void>((resolve) => {
      finishCleanup = resolve;
    }));
    const coordinator = createCoordinator<{ stop(): Promise<void>; discard(): Promise<void> }, void>(async () => undefined);
    const token = coordinator.begin();
    if (!token) {
      throw new Error('Recording operation was not created.');
    }
    expect(coordinator.markFatal(token)).toBe(true);

    const attached = attachOrCleanup(coordinator, token, { stop, discard: async () => undefined });

    expect(stop).toHaveBeenCalledOnce();
    expect(coordinator.begin()).toBeNull();
    finishCleanup?.();
    await expect(attached).resolves.toBe(false);
    expect(coordinator.begin()).not.toBeNull();
  });

  it('contains rejected attach cleanup errors even when the observer throws', async () => {
    const cleanupError = new Error('late recording cleanup failed');
    const onCleanupError = vi.fn(() => {
      throw new Error('observer failed');
    });
    const coordinator = createCoordinator<{ stop(): Promise<never>; discard(): Promise<void> }, never>(() => Promise.reject(new Error('unused')));
    const token = coordinator.begin();
    if (!token) {
      throw new Error('Recording operation was not created.');
    }
    expect(coordinator.markFatal(token)).toBe(true);

    await expect(attachOrCleanup(coordinator, token, {
      stop: () => Promise.reject(cleanupError),
      discard: () => Promise.reject(cleanupError)
    }, onCleanupError)).resolves.toBe(false);

    expect(onCleanupError).toHaveBeenCalledExactlyOnceWith(cleanupError);
    expect(coordinator.begin()).not.toBeNull();
  });

  // Redesign 2026-11 §6 R3-1: a whole-song or free recording that cannot be attached is stopped as it was before the take
  // model (it saves what it has); only a take of one repeat that was cut off is discarded and never saved.
  describe.each([['fatal write failure', 'fatal'], ['an abort that released ownership', 'complete']] as const)('a recording that could not be attached after %s', (_name, how) => {
    function unattachedRecording() {
      const finalize = vi.fn(async () => 'saved');
      const recording = { stop: finalize, discard: vi.fn(async () => undefined) };
      const coordinator = createCoordinator<typeof recording, string>((target, intent) => (
        intent === 'save' ? target.stop() : target.discard().then(() => 'discarded')
      ));
      const token = coordinator.begin();
      if (!token) {
        throw new Error('Recording operation was not created.');
      }
      if (how === 'fatal') {
        coordinator.markFatal(token);
      } else {
        coordinator.complete(token);
      }
      return { recording, coordinator, token, finalize };
    }

    it('is stopped, so it saves what it has, by default (a whole-song or free recording)', async () => {
      const { recording, coordinator, token, finalize } = unattachedRecording();

      await expect(attachOrCleanup(coordinator, token, recording)).resolves.toBe(false);

      expect(finalize).toHaveBeenCalledOnce();
      expect(recording.discard).not.toHaveBeenCalled();
    });

    it('is discarded and never finalized when it is a take of one repeat', async () => {
      const { recording, coordinator, token, finalize } = unattachedRecording();

      await expect(attachOrCleanup(coordinator, token, recording, undefined, 'discard')).resolves.toBe(false);

      expect(recording.discard).toHaveBeenCalledOnce();
      expect(finalize).not.toHaveBeenCalled();
    });
  });

  it('stops a resource acquired after ownership became inactive and waits for cleanup', async () => {
    let finishStart: (() => void) | undefined;
    let finishStop: (() => void) | undefined;
    const started = new Promise<void>((resolve) => {
      finishStart = resolve;
    });
    const stopResource = vi.fn(() => new Promise<void>((resolve) => {
      finishStop = resolve;
    }));
    let active = true;
    const result = resolveResourceOwnership(started, () => active, stopResource);

    active = false;
    finishStart?.();
    await vi.waitFor(() => expect(stopResource).toHaveBeenCalledOnce());
    let settled = false;
    void result.finally(() => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);

    finishStop?.();
    await expect(result).resolves.toBe(false);
  });

  it('keeps an actively owned resource and surfaces inactive cleanup failure', async () => {
    const activeStop = vi.fn(async () => undefined);
    await expect(resolveResourceOwnership(Promise.resolve(), () => true, activeStop)).resolves.toBe(true);
    expect(activeStop).not.toHaveBeenCalled();

    const cleanupError = new Error('pitch monitor stop failed');
    await expect(resolveResourceOwnership(
      Promise.resolve(),
      () => false,
      () => Promise.reject(cleanupError)
    )).rejects.toBe(cleanupError);
  });

  it('awaits cleanup after start rejection while preserving the start error as primary', async () => {
    const startError = new Error('pitch monitor start failed');
    const cleanupError = new Error('pitch monitor cleanup failed');
    let rejectStart: ((error: Error) => void) | undefined;
    let rejectCleanup: ((error: Error) => void) | undefined;
    const started = new Promise<void>((_resolve, reject) => {
      rejectStart = reject;
    });
    const stopResource = vi.fn(() => new Promise<void>((_resolve, reject) => {
      rejectCleanup = reject;
    }));
    let settled = false;
    const observed = resolveResourceOwnership(started, () => false, stopResource).then(
      () => undefined,
      (error: unknown) => error
    ).finally(() => {
      settled = true;
    });

    rejectStart?.(startError);
    await vi.waitFor(() => expect(stopResource).toHaveBeenCalledOnce());
    expect(settled).toBe(false);

    rejectCleanup?.(cleanupError);
    const observedError = await observed;
    expect(observedError).toBe(startError);
    expect((observedError as Error & { secondaryErrors?: readonly unknown[] }).secondaryErrors).toContain(cleanupError);
  });

  it('lets an active caller continue recording after observing a cleaned-up start rejection', async () => {
    const startError = new Error('pitch monitor unavailable');
    const stopResource = vi.fn(async () => undefined);
    let observedError: unknown;
    let continuedRecording = false;

    try {
      await resolveResourceOwnership(Promise.reject(startError), () => true, stopResource);
    } catch (error) {
      observedError = error;
      continuedRecording = true;
    }

    expect(stopResource).toHaveBeenCalledOnce();
    expect(observedError).toBe(startError);
    expect(continuedRecording).toBe(true);
  });
});
