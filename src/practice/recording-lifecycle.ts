export interface StoppableRecording<T> {
  stop(): Promise<T>;
}

export interface DiscardableRecording {
  discard(): Promise<void>;
}

/** What a stop does with the recording: save it, or end it and delete it (redesign §6 R3-1 중간 멈춤). */
export type RecordingStopIntent = 'save' | 'discard';

export interface RecordingOperationToken {
  readonly id: symbol;
}

export interface RecordingOperationCoordinator<Recording, Result> {
  begin(): RecordingOperationToken | null;
  attach(token: RecordingOperationToken, recording: Recording): boolean;
  markFatal(token: RecordingOperationToken): boolean;
  isActive(token: RecordingOperationToken): boolean;
  stop(token: RecordingOperationToken, intent?: RecordingStopIntent): Promise<Result> | null;
  complete(token: RecordingOperationToken): boolean;
}

interface RecordingOperation<Recording, Result> {
  token: RecordingOperationToken;
  recording: Recording | null;
  fatal: boolean;
  stopping: boolean;
  stopPromise: Promise<Result> | null;
}

export function createRecordingOperationCoordinator<Recording, Result>(
  stopRecording: (recording: Recording, intent: RecordingStopIntent) => Promise<Result>
): RecordingOperationCoordinator<Recording, Result> {
  let current: RecordingOperation<Recording, Result> | null = null;

  return {
    begin() {
      if (current) {
        return null;
      }
      const token: RecordingOperationToken = { id: Symbol('recording-operation') };
      current = { token, recording: null, fatal: false, stopping: false, stopPromise: null };
      return token;
    },
    attach(token, recording) {
      if (!current || current.token !== token || current.fatal || current.stopping || current.recording !== null) {
        return false;
      }
      current.recording = recording;
      return true;
    },
    markFatal(token) {
      if (!current || current.token !== token) {
        return false;
      }
      current.fatal = true;
      return true;
    },
    isActive(token) {
      return Boolean(current && current.token === token && current.recording && !current.fatal && !current.stopping);
    },
    stop(token, intent = 'save') {
      if (!current || current.token !== token || current.recording === null) {
        return null;
      }
      if (current.stopPromise) {
        return current.stopPromise;
      }
      const operation = current;
      const recording = operation.recording;
      if (recording === null) {
        return null;
      }
      operation.stopping = true;
      let resolveStop: (result: Result | PromiseLike<Result>) => void = () => undefined;
      let rejectStop: (reason?: unknown) => void = () => undefined;
      const pendingStop = new Promise<Result>((resolve, reject) => {
        resolveStop = resolve;
        rejectStop = reject;
      });
      const stopPromise = pendingStop.finally(() => {
        if (current === operation) {
          current = null;
        }
      });
      operation.stopPromise = stopPromise;
      try {
        resolveStop(stopRecording(recording, intent));
      } catch (error) {
        rejectStop(error);
      }
      return stopPromise;
    },
    complete(token) {
      if (!current || current.token !== token || current.stopping) {
        return false;
      }
      current = null;
      return true;
    }
  };
}

/**
 * Attaches a started recording to its operation. A recording the operation no longer owns is cleaned up: a whole-song or
 * free recording is stopped, which saves what it has, as it was before the take model; a take of one repeat is
 * discarded, because a take that was cut off is never saved (redesign §6 R3-1).
 */
export async function attachRecordingOrCleanup<Recording extends StoppableRecording<unknown> & DiscardableRecording, Result>(
  coordinator: RecordingOperationCoordinator<Recording, Result>,
  token: RecordingOperationToken,
  recording: Recording,
  onCleanupError?: (error: unknown) => void,
  unattached: RecordingStopIntent = 'save'
): Promise<boolean> {
  if (coordinator.attach(token, recording)) {
    return true;
  }
  try {
    if (unattached === 'save') {
      await recording.stop();
    } else {
      await recording.discard();
    }
  } catch (error) {
    try {
      onCleanupError?.(error);
    } catch {
      // Cleanup ownership release must not depend on an observer succeeding.
    }
  } finally {
    coordinator.complete(token);
  }
  return false;
}

export async function resolveStartedResourceOwnership(
  started: Promise<void>,
  isActive: () => boolean,
  stopResource: () => Promise<void>
): Promise<boolean> {
  try {
    await started;
  } catch (startError) {
    try {
      await stopResource();
    } catch (cleanupError) {
      attachSecondaryError(startError, cleanupError);
    }
    throw startError;
  }
  if (isActive()) {
    return true;
  }
  await stopResource();
  return false;
}

function attachSecondaryError(primary: unknown, secondary: unknown): void {
  if (!(primary instanceof Error)) {
    return;
  }
  try {
    const existing = (primary as Error & { secondaryErrors?: readonly unknown[] }).secondaryErrors ?? [];
    Object.defineProperty(primary, 'secondaryErrors', {
      configurable: true,
      value: [...existing, secondary]
    });
  } catch {
    // Attaching cleanup diagnostics must never replace the original start failure.
  }
}

export async function stopRecordingBeforePracticeTeardown<T>(
  recording: StoppableRecording<T>,
  stopPractice: () => Promise<void>
): Promise<T> {
  try {
    return await recording.stop();
  } finally {
    await stopPractice();
  }
}
