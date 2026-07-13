import { stopPracticeLifecycle } from '../../src/practice/lifecycle';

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
});
