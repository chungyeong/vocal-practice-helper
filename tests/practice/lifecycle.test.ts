import { handlePracticeRuntimeFailure, installBackgroundPause, stopPracticeLifecycle } from '../../src/practice/lifecycle';

describe('practice lifecycle', () => {
  it('stops source playback, warm-up audio, and pitch monitoring before showing a result', async () => {
    const session = { stop: vi.fn() };
    const warmup = { stop: vi.fn() };
    const pitchMonitor = { stop: vi.fn(async () => undefined) };

    await stopPracticeLifecycle({ session, warmup, pitchMonitor });

    expect(session.stop).toHaveBeenCalledOnce();
    expect(warmup.stop).toHaveBeenCalledOnce();
    expect(pitchMonitor.stop).toHaveBeenCalledOnce();
  });

  it('stops active practice work before exposing a runtime microphone failure', async () => {
    const events: string[] = [];
    const failure = new Error('runtime microphone failed');

    await handlePracticeRuntimeFailure(
      async () => {
        events.push('stopped');
      },
      (error) => {
        expect(error).toBe(failure);
        events.push('failed');
      },
      failure
    );

    expect(events).toEqual(['stopped', 'failed']);
  });
});

/** A document whose visibility a test switches and announces like the browser does. */
class FakeVisibilityDocument extends EventTarget {
  visibilityState: DocumentVisibilityState = 'visible';

  become(state: DocumentVisibilityState): void {
    this.visibilityState = state;
    this.dispatchEvent(new Event('visibilitychange'));
  }
}

function flushPromises(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

describe('pausing Practice playback in the background (Playback lifecycle 13)', () => {
  it('pauses once each time the document becomes hidden and ignores visible transitions', async () => {
    const doc = new FakeVisibilityDocument();
    const pause = vi.fn(async () => undefined);
    const onFailure = vi.fn();
    installBackgroundPause(doc, pause, onFailure);

    doc.become('hidden');
    expect(pause).toHaveBeenCalledOnce();
    doc.become('visible');
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(pause).toHaveBeenCalledOnce();
    doc.become('hidden');
    await flushPromises();

    expect(pause).toHaveBeenCalledTimes(2);
    expect(onFailure).not.toHaveBeenCalled();
  });

  it('stops listening once uninstalled', () => {
    const doc = new FakeVisibilityDocument();
    const pause = vi.fn(async () => undefined);
    const uninstall = installBackgroundPause(doc, pause, vi.fn());

    uninstall();
    doc.become('hidden');

    expect(pause).not.toHaveBeenCalled();
  });

  it('passes a failed pause to the failure handler without an unhandled rejection', async () => {
    const doc = new FakeVisibilityDocument();
    const failure = new Error('pause failed');
    const onFailure = vi.fn();
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      installBackgroundPause(doc, () => Promise.reject(failure), onFailure);

      doc.become('hidden');
      await flushPromises();
      await flushPromises();

      expect(onFailure).toHaveBeenCalledOnce();
      expect(onFailure).toHaveBeenCalledWith(failure);
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });
});
