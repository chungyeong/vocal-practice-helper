export interface PracticeLifecyclePorts {
  session: { stop(): void };
  warmup: { stop(): void };
  pitchMonitor: { stop(): Promise<void> };
}

export async function stopPracticeLifecycle(ports: PracticeLifecyclePorts): Promise<void> {
  ports.session.stop();
  ports.warmup.stop();
  await ports.pitchMonitor.stop();
}

export async function handlePracticeRuntimeFailure(
  stopActiveWork: () => Promise<void>,
  reportFailure: (error: unknown) => void,
  error: unknown
): Promise<void> {
  try {
    await stopActiveWork();
  } finally {
    reportFailure(error);
  }
}

/**
 * Pauses Practice playback each time the document becomes hidden (Playback
 * lifecycle 13); becoming visible resumes nothing. A failed pause is passed to
 * onFailure. Returns a function that removes the listener.
 */
export function installBackgroundPause(
  doc: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>,
  pause: () => Promise<void>,
  onFailure: (error: unknown) => void
): () => void {
  const listener = () => {
    if (doc.visibilityState !== 'hidden') {
      return;
    }
    void pause().catch(onFailure);
  };
  doc.addEventListener('visibilitychange', listener);
  return () => doc.removeEventListener('visibilitychange', listener);
}
