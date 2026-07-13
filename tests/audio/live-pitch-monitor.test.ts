import { LivePitchMonitor, type AudioContextLike, type AnimationFrameLike } from '../../src/audio/live-pitch-monitor';
import type { MediaDevicesLike } from '../../src/media/recording';

function sineWave(frequencyHz: number, sampleRate: number, sampleCount: number): Float32Array {
  return Float32Array.from({ length: sampleCount }, (_, index) => Math.sin((2 * Math.PI * frequencyHz * index) / sampleRate));
}

describe('LivePitchMonitor', () => {
  it('reads microphone frames locally and emits the detected note', async () => {
    const callbacks: FrameRequestCallback[] = [];
    const animationFrames: AnimationFrameLike = {
      request: (callback) => {
        callbacks.push(callback);
        return callbacks.length;
      },
      cancel: vi.fn()
    };
    const microphone = { getTracks: () => [{ stop: vi.fn() }] } as unknown as MediaStream;
    const mediaDevices: MediaDevicesLike = { getUserMedia: vi.fn().mockResolvedValue(microphone) };
    const audioContext: AudioContextLike = {
      sampleRate: 48_000,
      createMediaStreamSource: () => ({ connect: vi.fn(), disconnect: vi.fn() }),
      createAnalyser: () => ({
        fftSize: 0,
        getFloatTimeDomainData: (buffer) => buffer.set(sineWave(440, 48_000, buffer.length)),
        connect: vi.fn(),
        disconnect: vi.fn()
      }),
      close: vi.fn().mockResolvedValue(undefined)
    };
    const received: string[] = [];
    const monitor = new LivePitchMonitor({
      mediaDevices,
      createAudioContext: () => audioContext,
      animationFrames,
      now: () => 123
    });

    await monitor.start((pitch) => received.push(pitch.note));

    expect(mediaDevices.getUserMedia).toHaveBeenCalledWith({ audio: true, video: false });
    expect(received).toEqual(['A4']);
    expect(callbacks).toHaveLength(1);

    await monitor.stop();
    expect(audioContext.close).toHaveBeenCalledOnce();
  });

  it('applies a saved microphone calibration offset to locally displayed pitch', async () => {
    const animationFrames: AnimationFrameLike = { request: () => 1, cancel: vi.fn() };
    const microphone = { getTracks: () => [] } as unknown as MediaStream;
    const audioContext: AudioContextLike = {
      sampleRate: 48_000,
      createMediaStreamSource: () => ({ connect: vi.fn(), disconnect: vi.fn() }),
      createAnalyser: () => ({ fftSize: 0, getFloatTimeDomainData: (buffer) => buffer.set(sineWave(440, 48_000, buffer.length)), connect: vi.fn(), disconnect: vi.fn() }),
      close: vi.fn().mockResolvedValue(undefined)
    };
    const monitor = new LivePitchMonitor({
      mediaDevices: { getUserMedia: vi.fn().mockResolvedValue(microphone) },
      createAudioContext: () => audioContext,
      animationFrames,
      tuningOffsetCents: 100
    } as ConstructorParameters<typeof LivePitchMonitor>[0] & { tuningOffsetCents: number });
    let note = '';

    await monitor.start((pitch) => { note = pitch.note; });

    expect(note).toBe('A♯4');
    await monitor.stop();
  });

  it('emits an unvoiced sample for silence', async () => {
    const animationFrames: AnimationFrameLike = { request: () => 1, cancel: vi.fn() };
    const microphone = { getTracks: () => [] } as unknown as MediaStream;
    const audioContext: AudioContextLike = {
      sampleRate: 48_000,
      createMediaStreamSource: () => ({ connect: vi.fn(), disconnect: vi.fn() }),
      createAnalyser: () => ({ fftSize: 0, getFloatTimeDomainData: () => undefined, connect: vi.fn(), disconnect: vi.fn() }),
      close: vi.fn().mockResolvedValue(undefined)
    };
    const monitor = new LivePitchMonitor({
      mediaDevices: { getUserMedia: vi.fn().mockResolvedValue(microphone) },
      createAudioContext: () => audioContext,
      animationFrames
    });
    let voiced: boolean | undefined;

    await monitor.start((pitch) => {
      voiced = pitch.voiced;
    });

    expect(voiced).toBe(false);
    await monitor.stop();
  });
});
