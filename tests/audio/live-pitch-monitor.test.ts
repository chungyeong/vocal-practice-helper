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

    expect(mediaDevices.getUserMedia).toHaveBeenCalledWith({
      audio: {
        autoGainControl: false,
        channelCount: 1,
        echoCancellation: false,
        noiseSuppression: false
      },
      video: false
    });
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

  it('resumes a suspended audio context before emitting pitch', async () => {
    const microphone = { getTracks: () => [] } as unknown as MediaStream;
    const audioContext = {
      sampleRate: 48_000,
      state: 'suspended',
      resume: vi.fn(async () => {
        audioContext.state = 'running';
      }),
      createMediaStreamSource: () => ({ connect: vi.fn(), disconnect: vi.fn() }),
      createAnalyser: () => ({
        fftSize: 0,
        getFloatTimeDomainData: (buffer: Float32Array) => buffer.set(sineWave(440, 48_000, buffer.length)),
        connect: vi.fn(),
        disconnect: vi.fn()
      }),
      close: vi.fn().mockResolvedValue(undefined)
    };
    const monitor = new LivePitchMonitor({
      mediaDevices: { getUserMedia: vi.fn().mockResolvedValue(microphone) },
      createAudioContext: () => audioContext,
      animationFrames: { request: () => 1, cancel: vi.fn() }
    });

    await monitor.start(vi.fn());

    expect(audioContext.resume).toHaveBeenCalledOnce();
    await monitor.stop();
  });

  it('stops the acquired track and closes the context when startup fails', async () => {
    const trackStop = vi.fn();
    const microphone = { getTracks: () => [{ stop: trackStop }] } as unknown as MediaStream;
    const audioContext: AudioContextLike = {
      sampleRate: 48_000,
      createMediaStreamSource: () => ({ connect: vi.fn(), disconnect: vi.fn() }),
      createAnalyser: () => {
        throw new Error('analyser failed');
      },
      close: vi.fn().mockResolvedValue(undefined)
    };
    const monitor = new LivePitchMonitor({
      mediaDevices: { getUserMedia: vi.fn().mockResolvedValue(microphone) },
      createAudioContext: () => audioContext,
      animationFrames: { request: () => 1, cancel: vi.fn() }
    });

    await expect(monitor.start(vi.fn())).rejects.toThrow('analyser failed');

    expect(trackStop).toHaveBeenCalledOnce();
    expect(audioContext.close).toHaveBeenCalledOnce();
  });

  it('can acquire a fresh microphone after the first sample fails during startup', async () => {
    const firstTrackStop = vi.fn();
    const secondTrackStop = vi.fn();
    const firstMicrophone = { getTracks: () => [{ stop: firstTrackStop }] } as unknown as MediaStream;
    const secondMicrophone = { getTracks: () => [{ stop: secondTrackStop }] } as unknown as MediaStream;
    const getUserMedia = vi.fn()
      .mockResolvedValueOnce(firstMicrophone)
      .mockResolvedValueOnce(secondMicrophone);
    const firstContext: AudioContextLike = {
      sampleRate: 48_000,
      createMediaStreamSource: () => ({ connect: vi.fn(), disconnect: vi.fn() }),
      createAnalyser: () => ({
        fftSize: 0,
        getFloatTimeDomainData: () => {
          throw new Error('first sample failed');
        },
        connect: vi.fn(),
        disconnect: vi.fn()
      }),
      close: vi.fn().mockResolvedValue(undefined)
    };
    const secondContext: AudioContextLike = {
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
    const createAudioContext = vi.fn()
      .mockReturnValueOnce(firstContext)
      .mockReturnValueOnce(secondContext);
    const monitor = new LivePitchMonitor({
      mediaDevices: { getUserMedia },
      createAudioContext,
      animationFrames: { request: () => 1, cancel: vi.fn() }
    });
    const received = vi.fn();

    await expect(monitor.start(received)).rejects.toThrow('first sample failed');
    await monitor.start(received);

    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(firstTrackStop).toHaveBeenCalledOnce();
    expect(firstContext.close).toHaveBeenCalledOnce();
    expect(received).toHaveBeenCalledOnce();
    await monitor.stop();
    expect(secondTrackStop).toHaveBeenCalledOnce();
  });

  it('requests a raw-oriented mono microphone stream', async () => {
    const getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [] } as unknown as MediaStream);
    const audioContext: AudioContextLike = {
      sampleRate: 48_000,
      createMediaStreamSource: () => ({ connect: vi.fn(), disconnect: vi.fn() }),
      createAnalyser: () => ({
        fftSize: 0,
        getFloatTimeDomainData: () => undefined,
        connect: vi.fn(),
        disconnect: vi.fn()
      }),
      close: vi.fn().mockResolvedValue(undefined)
    };
    const monitor = new LivePitchMonitor({
      mediaDevices: { getUserMedia },
      createAudioContext: () => audioContext,
      animationFrames: { request: () => 1, cancel: vi.fn() }
    });

    await monitor.start(vi.fn());

    expect(getUserMedia).toHaveBeenCalledWith({
      audio: {
        autoGainControl: false,
        channelCount: 1,
        echoCancellation: false,
        noiseSuppression: false
      },
      video: false
    });
    await monitor.stop();
  });

  it('reports input level and limits full analysis to once per 80 ms', async () => {
    const callbacks: FrameRequestCallback[] = [];
    let nowMs = 0;
    const received: Array<{ inputLevel?: number }> = [];
    const microphone = { getTracks: () => [] } as unknown as MediaStream;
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
    const monitor = new LivePitchMonitor({
      mediaDevices: { getUserMedia: vi.fn().mockResolvedValue(microphone) },
      createAudioContext: () => audioContext,
      animationFrames: {
        request: (callback) => {
          callbacks.push(callback);
          return callbacks.length;
        },
        cancel: vi.fn()
      },
      now: () => nowMs
    });

    await monitor.start((pitch) => received.push(pitch));
    expect(received[0]?.inputLevel).toBeGreaterThan(0.01);
    nowMs = 40;
    callbacks.shift()?.(40);
    expect(received).toHaveLength(1);
    nowMs = 80;
    callbacks.shift()?.(80);
    expect(received).toHaveLength(2);

    await monitor.stop();
  });

  it('releases resources and reports a runtime analysis failure', async () => {
    const callbacks: FrameRequestCallback[] = [];
    const trackStop = vi.fn();
    const contextClose = vi.fn().mockResolvedValue(undefined);
    let reads = 0;
    const monitor = new LivePitchMonitor({
      mediaDevices: {
        getUserMedia: vi.fn().mockResolvedValue({
          getTracks: () => [{ stop: trackStop }]
        } as unknown as MediaStream)
      },
      createAudioContext: () => ({
        sampleRate: 48_000,
        createMediaStreamSource: () => ({ connect: vi.fn(), disconnect: vi.fn() }),
        createAnalyser: () => ({
          fftSize: 0,
          getFloatTimeDomainData: (buffer) => {
            reads += 1;
            if (reads > 1) {
              throw new Error('runtime analysis failed');
            }
            buffer.set(sineWave(440, 48_000, buffer.length));
          },
          connect: vi.fn(),
          disconnect: vi.fn()
        }),
        close: contextClose
      }),
      animationFrames: {
        request: (callback) => {
          callbacks.push(callback);
          return callbacks.length;
        },
        cancel: vi.fn()
      },
      now: () => reads * 80
    });
    const onFailure = vi.fn();

    await monitor.start(vi.fn(), onFailure);
    callbacks.shift()?.(80);

    await vi.waitFor(() => expect(onFailure).toHaveBeenCalledWith(expect.objectContaining({
      message: 'runtime analysis failed'
    })));
    expect(trackStop).toHaveBeenCalledOnce();
    expect(contextClose).toHaveBeenCalledOnce();
  });

  it('keeps an already-running monitor instead of reacquiring the microphone', async () => {
    const trackStop = vi.fn();
    const microphone = { getTracks: () => [{ stop: trackStop }] } as unknown as MediaStream;
    const getUserMedia = vi.fn().mockResolvedValue(microphone);
    const audioContext: AudioContextLike = {
      sampleRate: 48_000,
      createMediaStreamSource: () => ({ connect: vi.fn(), disconnect: vi.fn() }),
      createAnalyser: () => ({
        fftSize: 0,
        getFloatTimeDomainData: () => undefined,
        connect: vi.fn(),
        disconnect: vi.fn()
      }),
      close: vi.fn().mockResolvedValue(undefined)
    };
    const monitor = new LivePitchMonitor({
      mediaDevices: { getUserMedia },
      createAudioContext: () => audioContext,
      animationFrames: { request: () => 1, cancel: vi.fn() }
    });
    const onPitch = vi.fn();

    await monitor.start(onPitch);
    await monitor.start(onPitch);

    expect(getUserMedia).toHaveBeenCalledOnce();
    expect(trackStop).not.toHaveBeenCalled();
    await monitor.stop();
  });

  it('cleans up a late microphone stream after stop wins during acquisition', async () => {
    let finishAcquisition: ((stream: MediaStream) => void) | undefined;
    const trackStop = vi.fn();
    const microphone = { getTracks: () => [{ stop: trackStop }] } as unknown as MediaStream;
    const acquisition = new Promise<MediaStream>((resolve) => {
      finishAcquisition = resolve;
    });
    const createAudioContext = vi.fn();
    const monitor = new LivePitchMonitor({
      mediaDevices: { getUserMedia: vi.fn(() => acquisition) },
      createAudioContext,
      animationFrames: { request: () => 1, cancel: vi.fn() }
    });

    const starting = monitor.start(vi.fn());
    await monitor.stop();
    finishAcquisition?.(microphone);
    await starting;

    expect(trackStop).toHaveBeenCalledOnce();
    expect(createAudioContext).not.toHaveBeenCalled();
  });
});
