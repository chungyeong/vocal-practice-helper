import {
  choosePlayableRecordingMimeType,
  chooseRecordingMimeType,
  requestRecordingStreams,
  prepareLocalRecording,
  startLocalRecording,
  type ActiveLocalRecording,
  type MediaDevicesLike,
  type RecordingChunkSink,
  type RecordingMediaSupport,
  type StartRecordingOptions
} from '../../src/media/recording';
import { FREE_TAKE, type LocalRecording, type RecordingDraft, type TakeInfo } from '../../src/storage/local-store';
import * as recordingModule from '../../src/media/recording';
import { CatalogCopyError } from '../../src/i18n/catalog';

type RecordingFallbackReason = 'video-unsupported' | 'camera-denied' | 'camera-unavailable';

type HardenedRecordingSink = RecordingChunkSink & {
  discardRecordingDraft(recordingId: string): Promise<void>;
};

type HardenedStartRecordingOptions = Omit<StartRecordingOptions, 'sink' | 'onFallback'> & {
  sink: HardenedRecordingSink;
  mediaSupport?: RecordingMediaSupport;
  createRecorder?: (stream: MediaStream, options: MediaRecorderOptions) => MediaRecorder;
  onFallback?: (reason: RecordingFallbackReason) => void;
  onFatalError?: (error: Error) => void;
};

const startHardenedRecording = startLocalRecording as unknown as (
  options: HardenedStartRecordingOptions
) => Promise<ActiveLocalRecording>;

function withTimeout<T>(promise: Promise<T>, label: string, timeoutMs = 150): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out`)), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

function createTrack(kind: 'audio' | 'video') {
  return { kind, stop: vi.fn() } as unknown as MediaStreamTrack & { stop: ReturnType<typeof vi.fn> };
}

function createStream(tracks: readonly MediaStreamTrack[]): MediaStream {
  return {
    getTracks: () => [...tracks],
    getAudioTracks: () => tracks.filter((track) => track.kind === 'audio'),
    getVideoTracks: () => tracks.filter((track) => track.kind === 'video')
  } as MediaStream;
}

interface RecordingHarnessConfig {
  includeCamera?: boolean;
  cameraDenied?: boolean;
  cameraError?: Error;
  canvasContextMissing?: boolean;
  capturedVideoTrackCount?: number;
  compositionError?: Error;
  draftError?: Error;
  discardError?: Error;
  finalChunk?: Blob;
  microphoneStopError?: Error;
  recorderConstructionError?: Error;
  recorderStartError?: Error;
  support?: RecordingMediaSupport;
}

function createRecordingHarness(config: RecordingHarnessConfig = {}) {
  const support = config.support ?? {
    canRecord: (mimeType: string) => mimeType === 'video/webm;codecs=vp8,opus' || mimeType === 'audio/webm;codecs=opus',
    canPlay: (mimeType: string) => mimeType === 'video/webm;codecs=vp8,opus' || mimeType === 'audio/webm;codecs=opus'
  };
  const microphoneTrack = createTrack('audio');
  const cameraTrack = createTrack('video');
  const compositionTrack = createTrack('video');
  if (config.microphoneStopError) {
    microphoneTrack.stop.mockImplementation(() => {
      throw config.microphoneStopError;
    });
  }
  const microphone = createStream([microphoneTrack]);
  const camera = createStream([cameraTrack]);
  const getUserMedia = vi.fn(async (constraints: MediaStreamConstraints) => {
    if (constraints.audio) {
      return microphone;
    }
    if (config.cameraDenied || config.cameraError) {
      throw config.cameraError ?? new DOMException('Denied', 'NotAllowedError');
    }
    return camera;
  });
  const drafts: RecordingDraft[] = [];
  const sink: HardenedRecordingSink = {
    startRecordingDraft: vi.fn(async (draft: RecordingDraft) => {
      drafts.push(draft);
      if (config.draftError) {
        throw config.draftError;
      }
    }),
    appendRecordingChunk: vi.fn(async () => undefined),
    finalizeRecording: vi.fn(async (recordingId: string) => ({
      id: recordingId,
      blob: new Blob(),
      isFinal: true
    }) as LocalRecording),
    discardRecordingDraft: vi.fn(async () => {
      if (config.discardError) {
        throw config.discardError;
      }
    })
  };
  const onFallback = vi.fn<(reason: RecordingFallbackReason) => void>();
  const onFatalError = vi.fn<(error: Error) => void>();
  const recorderInstances: FakeMediaRecorder[] = [];

  class FakeMediaStream {
    private readonly tracks: MediaStreamTrack[];

    constructor(tracks: MediaStreamTrack[] = []) {
      if (config.compositionError) {
        throw config.compositionError;
      }
      this.tracks = tracks;
    }

    getTracks() {
      return [...this.tracks];
    }

    getAudioTracks() {
      return this.tracks.filter((track) => track.kind === 'audio');
    }

    getVideoTracks() {
      return this.tracks.filter((track) => track.kind === 'video');
    }
  }

  class FakeMediaRecorder {
    static isTypeSupported(mimeType: string) {
      return support.canRecord(mimeType);
    }

    state: RecordingState = 'inactive';
    stopCalls = 0;
    readonly mimeType: string;
    private readonly listeners = new Map<string, Set<(event: { data?: Blob }) => void>>();

    constructor(stream: MediaStream, options: MediaRecorderOptions) {
      void stream;
      this.mimeType = options.mimeType ?? '';
      recorderInstances.push(this);
      if (config.recorderConstructionError) {
        throw config.recorderConstructionError;
      }
    }

    addEventListener(type: string, listener: (event: { data?: Blob }) => void) {
      const listeners = this.listeners.get(type) ?? new Set();
      listeners.add(listener);
      this.listeners.set(type, listeners);
    }

    start() {
      if (config.recorderStartError) {
        throw config.recorderStartError;
      }
      this.state = 'recording';
    }

    stop() {
      this.stopCalls += 1;
      this.state = 'inactive';
      if (config.finalChunk) {
        queueMicrotask(() => {
          this.dispatch('dataavailable', { data: config.finalChunk });
          this.dispatch('stop', {});
        });
        return;
      }
      this.dispatch('stop', {});
    }

    emitData(blob: Blob) {
      this.dispatch('dataavailable', { data: blob });
    }

    emitEvent(type: string) {
      this.dispatch(type, {});
    }

    private dispatch(type: string, event: { data?: Blob }) {
      this.listeners.get(type)?.forEach((listener) => listener(event));
    }
  }

  const createRecorder = vi.fn((stream: MediaStream, options: MediaRecorderOptions) => (
    new FakeMediaRecorder(stream, options) as unknown as MediaRecorder
  ));
  const videoElement = {
    canPlayType: (mimeType: string) => support.canPlay(mimeType) ? 'probably' : '',
    muted: false,
    pause: vi.fn(),
    play: vi.fn(async () => undefined),
    playsInline: false,
    srcObject: null as MediaStream | null
  };
  const context2d = { drawImage: vi.fn() };
  const canvas = {
    captureStream: () => createStream(config.capturedVideoTrackCount === 0 ? [] : [compositionTrack]),
    getContext: () => config.canvasContextMissing ? null : context2d,
    height: 0,
    width: 0
  };

  vi.stubGlobal('MediaStream', FakeMediaStream);
  vi.stubGlobal('MediaRecorder', FakeMediaRecorder);
  const visibilityListeners = new Set<() => void>();
  const documentStub = {
    createElement: (tagName: string) => tagName === 'canvas' ? canvas : videoElement,
    hidden: false,
    addEventListener: vi.fn((type: string, listener: () => void) => {
      if (type === 'visibilitychange') {
        visibilityListeners.add(listener);
      }
    }),
    removeEventListener: vi.fn((type: string, listener: () => void) => {
      if (type === 'visibilitychange') {
        visibilityListeners.delete(listener);
      }
    })
  };
  vi.stubGlobal('document', documentStub);
  const setDocumentHidden = (hidden: boolean) => {
    Object.defineProperty(documentStub, 'hidden', { configurable: true, value: hidden });
    for (const listener of [...visibilityListeners]) {
      listener();
    }
  };
  const requestAnimationFrame = vi.fn((callback: FrameRequestCallback) => {
    void callback;
    return 1;
  });
  const cancelAnimationFrame = vi.fn();
  vi.stubGlobal('requestAnimationFrame', requestAnimationFrame);
  vi.stubGlobal('cancelAnimationFrame', cancelAnimationFrame);

  return {
    cameraTrack,
    cancelAnimationFrame,
    compositionTrack,
    context2d,
    createRecorder,
    documentStub,
    drafts,
    getUserMedia,
    microphoneTrack,
    onFallback,
    onFatalError,
    recorderInstances,
    requestAnimationFrame,
    setDocumentHidden,
    sink,
    videoElement,
    visibilityListeners,
    prepare: (overrides: Partial<HardenedStartRecordingOptions> = {}) => prepareLocalRecording({
      recordingId: 'recording-1',
      templateId: 'song-template',
      sink,
      includeCamera: config.includeCamera,
      mediaDevices: { getUserMedia },
      mediaSupport: support,
      createRecorder,
      onFallback,
      onFatalError,
      now: () => 10,
      ...overrides
    } as StartRecordingOptions),
    start: (overrides: Partial<HardenedStartRecordingOptions> = {}) => startHardenedRecording({
      recordingId: 'recording-1',
      templateId: 'song-template',
      sink,
      includeCamera: config.includeCamera,
      mediaDevices: { getUserMedia },
      mediaSupport: support,
      createRecorder,
      onFallback,
      onFatalError,
      now: () => 10,
      ...overrides
    })
  };
}

describe('local recording adapters', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('selects the first supported video container before audio-only fallback', () => {
    const selected = chooseRecordingMimeType((mimeType) => mimeType === 'video/webm;codecs=vp8,opus');

    expect(selected).toEqual({ mimeType: 'video/webm;codecs=vp8,opus', hasVideo: true, extension: 'webm' });
  });

  it('uses an audio-only container when no supported video codec exists', () => {
    const selected = chooseRecordingMimeType((mimeType) => mimeType === 'audio/webm;codecs=opus');

    expect(selected).toEqual({ mimeType: 'audio/webm;codecs=opus', hasVideo: false, extension: 'webm' });
  });

  it('falls back to a playable local audio result when a video codec can record but cannot replay', () => {
    const selected = choosePlayableRecordingMimeType({
      canRecord: (mimeType) => mimeType === 'video/webm;codecs=vp8,opus' || mimeType === 'audio/webm;codecs=opus',
      canPlay: (mimeType) => mimeType === 'audio/webm;codecs=opus'
    });

    expect(selected).toEqual({ mimeType: 'audio/webm;codecs=opus', hasVideo: false, extension: 'webm' });
  });

  it('requests only microphone permission for the default voice-and-pitch recording', async () => {
    const calls: MediaStreamConstraints[] = [];
    const mediaDevices: MediaDevicesLike = {
      getUserMedia: async (constraints) => {
        calls.push(constraints);
        return {} as MediaStream;
      }
    };

    await requestRecordingStreams(mediaDevices);

    expect(calls).toEqual([{ audio: true, video: false }]);
  });

  it('requests camera only after microphone when the student explicitly includes video', async () => {
    const calls: MediaStreamConstraints[] = [];
    const mediaDevices: MediaDevicesLike = {
      getUserMedia: async (constraints) => {
        calls.push(constraints);
        return {} as MediaStream;
      }
    };

    await requestRecordingStreams(mediaDevices, { includeCamera: true });

    expect(calls).toEqual([{ audio: true, video: false }, { audio: false, video: { width: 960, height: 540, frameRate: 24 } }]);
  });

  it('continues as audio-only when camera permission is denied after microphone approval', async () => {
    const microphone = {} as MediaStream;
    const mediaDevices: MediaDevicesLike = {
      getUserMedia: async (constraints) => {
        if (constraints.audio) {
          return microphone;
        }
        throw new DOMException('Denied', 'NotAllowedError');
      }
    };

    await expect(requestRecordingStreams(mediaDevices, { includeCamera: true })).resolves.toEqual({ microphone, camera: null });
  });

  it('blocks a new capture only when a supported browser storage estimate has less than the local reserve', async () => {
    const assessRecordingStorage = (recordingModule as unknown as {
      assessRecordingStorage?: (storage?: { estimate(): Promise<{ quota?: number; usage?: number }> } | null) => Promise<{ allowed: boolean; availableBytes: number | null; reason: string | null }>;
    }).assessRecordingStorage;

    expect(typeof assessRecordingStorage).toBe('function');
    if (!assessRecordingStorage) {
      return;
    }

    await expect(assessRecordingStorage({ estimate: async () => ({ quota: 500 * 1024 * 1024, usage: 299 * 1024 * 1024 }) })).resolves.toEqual({
      allowed: true, availableBytes: 201 * 1024 * 1024, reason: null
    });
    await expect(assessRecordingStorage({ estimate: async () => ({ quota: 500 * 1024 * 1024, usage: 301 * 1024 * 1024 }) })).resolves.toEqual({
      allowed: false, availableBytes: 199 * 1024 * 1024, reason: '녹음을 시작하려면 이 브라우저에 200MB 이상의 여유 공간이 필요합니다.'
    });
    await expect(assessRecordingStorage()).resolves.toEqual({ allowed: true, availableBytes: null, reason: null });
  });

  it('starts the default recording with an audio container and microphone permission only', async () => {
    const harness = createRecordingHarness();

    const active = await withTimeout(harness.start(), 'default recording start');
    await withTimeout(active.stop(), 'default recording stop');

    expect(active.hasVideo).toBe(false);
    expect(harness.getUserMedia).toHaveBeenCalledTimes(1);
    expect(harness.getUserMedia).toHaveBeenCalledWith({ audio: true, video: false });
    expect(harness.createRecorder).toHaveBeenCalledOnce();
    expect(harness.recorderInstances[0]?.mimeType).toBe('audio/webm;codecs=opus');
  });

  it('skips camera permission and reports fallback when camera mode has no playable video container', async () => {
    const harness = createRecordingHarness({
      includeCamera: true,
      support: {
        canRecord: (mimeType) => mimeType === 'video/webm;codecs=vp8,opus' || mimeType === 'audio/webm;codecs=opus',
        canPlay: (mimeType) => mimeType === 'audio/webm;codecs=opus'
      }
    });

    const active = await withTimeout(harness.start(), 'unsupported video fallback start');
    await withTimeout(active.stop(), 'unsupported video fallback stop');

    expect(harness.getUserMedia).toHaveBeenCalledTimes(1);
    expect(harness.onFallback).toHaveBeenCalledExactlyOnceWith('video-unsupported');
    expect(active.hasVideo).toBe(false);
  });

  it('reports an audio-only fallback when camera permission is denied', async () => {
    const harness = createRecordingHarness({ includeCamera: true, cameraDenied: true });

    const active = await withTimeout(harness.start(), 'denied camera fallback start');
    await withTimeout(active.stop(), 'denied camera fallback stop');

    expect(harness.getUserMedia).toHaveBeenCalledTimes(2);
    expect(harness.onFallback).toHaveBeenCalledExactlyOnceWith('camera-denied');
    expect(active.hasVideo).toBe(false);
  });

  it.each([
    ['composition', { compositionError: new Error('composition failed') }, false],
    ['draft creation', { includeCamera: true, draftError: new Error('draft failed') }, true],
    ['recorder construction', { includeCamera: true, recorderConstructionError: new Error('constructor failed') }, true],
    ['recorder start', { includeCamera: true, recorderStartError: new Error('start failed') }, true]
  ] as const)('cleans up every acquired resource after %s failure', async (_stage, config, shouldDiscardDraft) => {
    const harness = createRecordingHarness(config);

    await expect(withTimeout(harness.start(), `${_stage} failure`)).rejects.toThrow(/failed/);

    expect(harness.microphoneTrack.stop).toHaveBeenCalledOnce();
    if ('includeCamera' in config && config.includeCamera) {
      expect(harness.cameraTrack.stop).toHaveBeenCalledOnce();
      expect(harness.compositionTrack.stop).toHaveBeenCalledOnce();
    }
    if (shouldDiscardDraft) {
      expect(harness.sink.discardRecordingDraft).toHaveBeenCalledExactlyOnceWith('recording-1');
    } else {
      expect(harness.sink.discardRecordingDraft).not.toHaveBeenCalled();
    }
  });

  it('stops capture and retains a draft when a later chunk write fails after one successful chunk', async () => {
    const harness = createRecordingHarness();
    const writeError = new Error('chunk write failed');
    vi.mocked(harness.sink.appendRecordingChunk)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(writeError);
    const active = await withTimeout(harness.start(), 'partial writer start');
    const recorder = harness.recorderInstances[0]!;

    recorder.emitData(new Blob(['recoverable']));
    recorder.emitData(new Blob(['fails']));
    await vi.waitFor(() => expect(harness.onFatalError).toHaveBeenCalledExactlyOnceWith(writeError), { timeout: 150 });

    expect(recorder.stopCalls).toBe(1);
    expect(harness.microphoneTrack.stop).toHaveBeenCalledOnce();
    expect(harness.sink.discardRecordingDraft).not.toHaveBeenCalled();
    await expect(withTimeout(active.stop(), 'partial writer stop')).rejects.toThrow(writeError);
  });

  it('stops capture and discards an empty draft when the first chunk write fails', async () => {
    const harness = createRecordingHarness();
    const writeError = new Error('first chunk failed');
    vi.mocked(harness.sink.appendRecordingChunk).mockRejectedValueOnce(writeError);
    await withTimeout(harness.start(), 'empty writer start');
    const recorder = harness.recorderInstances[0]!;

    recorder.emitData(new Blob(['fails']));
    await vi.waitFor(() => expect(harness.onFatalError).toHaveBeenCalledExactlyOnceWith(writeError), { timeout: 150 });

    expect(recorder.stopCalls).toBe(1);
    expect(harness.microphoneTrack.stop).toHaveBeenCalledOnce();
    expect(harness.sink.discardRecordingDraft).toHaveBeenCalledExactlyOnceWith('recording-1');
  });

  it('keeps cleanup idempotent when user stop races a chunk-write failure', async () => {
    const harness = createRecordingHarness();
    const writeError = new Error('racing chunk failed');
    let rejectWrite: ((error: Error) => void) | undefined;
    vi.mocked(harness.sink.appendRecordingChunk).mockImplementationOnce(() => new Promise((_, reject) => {
      rejectWrite = reject;
    }));
    const active = await withTimeout(harness.start(), 'racing writer start');
    const recorder = harness.recorderInstances[0]!;
    recorder.emitData(new Blob(['fails']));
    await vi.waitFor(() => expect(harness.sink.appendRecordingChunk).toHaveBeenCalledOnce(), { timeout: 150 });

    const firstStop = withTimeout(active.stop(), 'first racing stop');
    const secondStop = withTimeout(active.stop(), 'second racing stop');
    rejectWrite?.(writeError);
    const results = await Promise.allSettled([firstStop, secondStop]);

    expect(results).toEqual([
      expect.objectContaining({ status: 'rejected', reason: writeError }),
      expect.objectContaining({ status: 'rejected', reason: writeError })
    ]);
    expect(recorder.stopCalls).toBe(1);
    expect(harness.microphoneTrack.stop).toHaveBeenCalledOnce();
    expect(harness.sink.discardRecordingDraft).toHaveBeenCalledOnce();
    expect(harness.onFatalError).toHaveBeenCalledExactlyOnceWith(writeError);
  });

  it('cleans camera composition resources when composed stream construction fails after capture starts', async () => {
    const compositionError = new Error('composed stream failed');
    const harness = createRecordingHarness({ includeCamera: true, compositionError });

    await expect(withTimeout(harness.start(), 'late composition failure')).rejects.toBe(compositionError);

    expect(harness.cancelAnimationFrame).toHaveBeenCalledOnce();
    expect(harness.videoElement.pause).toHaveBeenCalledOnce();
    expect(harness.videoElement.srcObject).toBeNull();
    expect(harness.compositionTrack.stop).toHaveBeenCalledOnce();
    expect(harness.cameraTrack.stop).toHaveBeenCalledOnce();
    expect(harness.microphoneTrack.stop).toHaveBeenCalledOnce();
  });

  it('preserves writer cleanup and the original failure when the fatal callback throws', async () => {
    const harness = createRecordingHarness();
    const writeError = new Error('writer failed');
    const callbackError = new Error('fatal callback failed');
    harness.onFatalError.mockImplementation(() => {
      throw callbackError;
    });
    vi.mocked(harness.sink.appendRecordingChunk).mockRejectedValueOnce(writeError);
    const active = await withTimeout(harness.start(), 'throwing fatal callback start');
    const recorder = harness.recorderInstances[0]!;

    recorder.emitData(new Blob(['fails']));
    const stopResult = await Promise.allSettled([withTimeout(active.stop(), 'throwing fatal callback stop')]);

    expect(recorder.stopCalls).toBe(1);
    expect(harness.microphoneTrack.stop).toHaveBeenCalledOnce();
    expect(stopResult).toEqual([expect.objectContaining({ status: 'rejected', reason: writeError })]);
  });

  it('attempts every cleanup and preserves startup failure when cleanup and discard also fail', async () => {
    const startupError = new Error('draft startup failed');
    const harness = createRecordingHarness({
      includeCamera: true,
      draftError: startupError,
      microphoneStopError: new Error('microphone cleanup failed'),
      discardError: new Error('discard failed')
    });

    const result = await Promise.allSettled([withTimeout(harness.start(), 'secondary startup cleanup')]);

    expect(harness.compositionTrack.stop).toHaveBeenCalledOnce();
    expect(harness.microphoneTrack.stop).toHaveBeenCalledOnce();
    expect(harness.cameraTrack.stop).toHaveBeenCalledOnce();
    expect(harness.sink.discardRecordingDraft).toHaveBeenCalledExactlyOnceWith('recording-1');
    expect(result).toEqual([expect.objectContaining({ status: 'rejected', reason: startupError })]);
  });

  it('preserves writer failure when discarding its empty draft also fails', async () => {
    const writeError = new Error('writer failed before first chunk');
    const harness = createRecordingHarness({ discardError: new Error('discard failed') });
    vi.mocked(harness.sink.appendRecordingChunk).mockRejectedValueOnce(writeError);
    const active = await withTimeout(harness.start(), 'discard failure writer start');
    harness.recorderInstances[0]!.emitData(new Blob(['fails']));

    await expect(withTimeout(active.stop(), 'discard failure writer stop')).rejects.toBe(writeError);
    expect(harness.sink.discardRecordingDraft).toHaveBeenCalledExactlyOnceWith('recording-1');
  });

  it('rejects camera mode before permissions when audio fallback cannot be guaranteed', async () => {
    const harness = createRecordingHarness({
      includeCamera: true,
      cameraDenied: true,
      support: {
        canRecord: (mimeType) => mimeType === 'video/webm;codecs=vp8,opus',
        canPlay: (mimeType) => mimeType === 'video/webm;codecs=vp8,opus'
      }
    });

    await expect(withTimeout(harness.start(), 'missing audio fallback')).rejects.toThrow(/오디오/);
    expect(harness.getUserMedia).not.toHaveBeenCalled();
    expect(harness.onFallback).not.toHaveBeenCalled();
  });

  it('reports non-permission camera unavailability separately before continuing audio-only', async () => {
    const harness = createRecordingHarness({
      includeCamera: true,
      cameraError: new DOMException('Camera busy', 'NotReadableError')
    });

    const active = await withTimeout(harness.start(), 'unavailable camera fallback');
    await withTimeout(active.stop(), 'unavailable camera fallback stop');

    expect(harness.onFallback).toHaveBeenCalledExactlyOnceWith('camera-unavailable');
    expect(active.hasVideo).toBe(false);
  });

  it('serializes distinct chunk writes in emission order', async () => {
    const harness = createRecordingHarness();
    const first = new Blob(['first']);
    const second = new Blob(['second']);
    const persisted: string[] = [];
    let resolveFirst: (() => void) | undefined;
    vi.mocked(harness.sink.appendRecordingChunk).mockImplementation(async (_recordingId, blob) => {
      persisted.push(await blob.text());
      if (blob === first) {
        await new Promise<void>((resolve) => {
          resolveFirst = resolve;
        });
      }
    });
    const active = await withTimeout(harness.start(), 'serialized writer start');
    const recorder = harness.recorderInstances[0]!;

    recorder.emitData(first);
    recorder.emitData(second);
    await vi.waitFor(() => expect(harness.sink.appendRecordingChunk).toHaveBeenCalledTimes(1), { timeout: 150 });
    expect(persisted).toEqual(['first']);

    resolveFirst?.();
    await vi.waitFor(() => expect(harness.sink.appendRecordingChunk).toHaveBeenCalledTimes(2), { timeout: 150 });
    expect(persisted).toEqual(['first', 'second']);
    await withTimeout(active.stop(), 'serialized writer stop');
  });

  it('awaits a slow final dataavailable chunk before finalizing the recording', async () => {
    const finalChunk = new Blob(['final chunk']);
    const harness = createRecordingHarness({ finalChunk });
    let finishFinalWrite: (() => void) | undefined;
    const order: string[] = [];
    vi.mocked(harness.sink.appendRecordingChunk).mockImplementation((_recordingId, blob) => {
      expect(blob).toBe(finalChunk);
      order.push('append:start');
      return new Promise<void>((resolve) => {
        finishFinalWrite = () => {
          order.push('append:done');
          resolve();
        };
      });
    });
    vi.mocked(harness.sink.finalizeRecording).mockImplementation(async (recordingId) => {
      order.push('finalize');
      return {
        id: recordingId,
        blob: new Blob(),
        isFinal: true
      } as LocalRecording;
    });
    const active = await withTimeout(harness.start(), 'final chunk start');

    const stopping = active.stop();
    await vi.waitFor(() => expect(harness.sink.appendRecordingChunk).toHaveBeenCalledExactlyOnceWith('recording-1', finalChunk), { timeout: 150 });
    const finalizedBeforeWriteCompleted = vi.mocked(harness.sink.finalizeRecording).mock.calls.length > 0;

    finishFinalWrite?.();
    await expect(withTimeout(stopping, 'final chunk stop')).resolves.toEqual(expect.objectContaining({ id: 'recording-1', isFinal: true }));
    expect(finalizedBeforeWriteCompleted).toBe(false);
    expect(order).toEqual(['append:start', 'append:done', 'finalize']);
    expect(harness.sink.finalizeRecording).toHaveBeenCalledOnce();
  });

  it('treats a rejected final dataavailable chunk as fatal and never finalizes', async () => {
    const finalChunk = new Blob(['rejected final chunk']);
    const writeError = new Error('final chunk write failed');
    const harness = createRecordingHarness({ finalChunk });
    vi.mocked(harness.sink.appendRecordingChunk).mockRejectedValueOnce(writeError);
    const active = await withTimeout(harness.start(), 'rejected final chunk start');

    await expect(withTimeout(active.stop(), 'rejected final chunk stop')).rejects.toBe(writeError);

    expect(harness.sink.appendRecordingChunk).toHaveBeenCalledExactlyOnceWith('recording-1', finalChunk);
    expect(harness.onFatalError).toHaveBeenCalledExactlyOnceWith(writeError);
    expect(harness.sink.finalizeRecording).not.toHaveBeenCalled();
  });

  it('cancels queued chunk writes after the first append fails and never writes after discard', async () => {
    const harness = createRecordingHarness();
    const first = new Blob(['first']);
    const second = new Blob(['second']);
    const third = new Blob(['third']);
    const writeError = new Error('first append failed');
    let rejectFirst: ((error: Error) => void) | undefined;
    let discarded = false;
    const postDiscardWrites: Blob[] = [];
    vi.mocked(harness.sink.discardRecordingDraft).mockImplementation(async () => {
      discarded = true;
    });
    vi.mocked(harness.sink.appendRecordingChunk).mockImplementation(async (_recordingId, blob) => {
      if (blob === first) {
        await new Promise<void>((_resolve, reject) => {
          rejectFirst = reject;
        });
        return;
      }
      if (discarded) {
        postDiscardWrites.push(blob);
      }
    });
    const active = await withTimeout(harness.start(), 'queued writer start');
    const recorder = harness.recorderInstances[0]!;
    recorder.emitData(first);
    recorder.emitData(second);
    recorder.emitData(third);
    await vi.waitFor(() => expect(harness.sink.appendRecordingChunk).toHaveBeenCalledOnce(), { timeout: 150 });

    rejectFirst?.(writeError);
    await expect(withTimeout(active.stop(), 'queued writer stop')).rejects.toBe(writeError);

    expect(harness.sink.appendRecordingChunk).toHaveBeenCalledTimes(1);
    expect(harness.sink.discardRecordingDraft).toHaveBeenCalledOnce();
    expect(postDiscardWrites).toEqual([]);
  });

  it('falls back immediately when camera composition has no 2D context', async () => {
    const harness = createRecordingHarness({ includeCamera: true, canvasContextMissing: true });

    const active = await withTimeout(harness.start(), 'missing canvas context start');
    const cameraStopsBeforeUserStop = harness.cameraTrack.stop.mock.calls.length;
    const microphoneStopsBeforeUserStop = harness.microphoneTrack.stop.mock.calls.length;
    await withTimeout(active.stop(), 'missing canvas context stop');

    expect(active.hasVideo).toBe(false);
    expect(harness.recorderInstances[0]?.mimeType).toBe('audio/webm;codecs=opus');
    expect(harness.onFallback).toHaveBeenCalledExactlyOnceWith('video-unsupported');
    expect(cameraStopsBeforeUserStop).toBe(1);
    expect(microphoneStopsBeforeUserStop).toBe(0);
    expect(harness.cameraTrack.stop).toHaveBeenCalledOnce();
    expect(harness.microphoneTrack.stop).toHaveBeenCalledOnce();
  });

  it('falls back immediately when camera capture produces no video track', async () => {
    const harness = createRecordingHarness({ includeCamera: true, capturedVideoTrackCount: 0 });

    const active = await withTimeout(harness.start(), 'empty camera capture start');
    const cameraStopsBeforeUserStop = harness.cameraTrack.stop.mock.calls.length;
    const microphoneStopsBeforeUserStop = harness.microphoneTrack.stop.mock.calls.length;
    await withTimeout(active.stop(), 'empty camera capture stop');

    expect(active.hasVideo).toBe(false);
    expect(harness.recorderInstances[0]?.mimeType).toBe('audio/webm;codecs=opus');
    expect(harness.onFallback).toHaveBeenCalledExactlyOnceWith('video-unsupported');
    expect(cameraStopsBeforeUserStop).toBe(1);
    expect(microphoneStopsBeforeUserStop).toBe(0);
    expect(harness.cameraTrack.stop).toHaveBeenCalledOnce();
    expect(harness.microphoneTrack.stop).toHaveBeenCalledOnce();
  });

  it('attaches secondary cleanup and discard failures to the preserved startup error', async () => {
    const startupError = new Error('draft startup failed');
    const cleanupError = new Error('microphone cleanup failed');
    const discardError = new Error('discard failed');
    const harness = createRecordingHarness({
      includeCamera: true,
      draftError: startupError,
      microphoneStopError: cleanupError,
      discardError
    });

    const result = await Promise.allSettled([withTimeout(harness.start(), 'observable secondary cleanup')]);
    const rejection = result[0] as PromiseRejectedResult;

    expect(rejection.status).toBe('rejected');
    expect(rejection.reason).toBe(startupError);
    expect((rejection.reason as Error & { secondaryErrors?: readonly unknown[] }).secondaryErrors).toEqual(
      expect.arrayContaining([cleanupError, discardError])
    );
  });

  it('keeps drawing composed frames on a timer while the document is hidden', async () => {
    const harness = createRecordingHarness({ includeCamera: true });
    const active = await withTimeout(harness.start(), 'hidden interval start');
    expect(active.hasVideo).toBe(true);
    const drawsWhileVisible = harness.context2d.drawImage.mock.calls.length;
    expect(drawsWhileVisible).toBe(1);

    vi.useFakeTimers();
    harness.setDocumentHidden(true);

    expect(harness.cancelAnimationFrame).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(500);
    expect(harness.context2d.drawImage.mock.calls.length).toBeGreaterThanOrEqual(drawsWhileVisible + 10);

    vi.useRealTimers();
    await withTimeout(active.stop(), 'hidden interval stop');
  });

  it('returns to the animation-frame loop and clears the hidden timer when the tab becomes visible again', async () => {
    const harness = createRecordingHarness({ includeCamera: true });
    const active = await withTimeout(harness.start(), 'visible restore start');
    vi.useFakeTimers();
    harness.setDocumentHidden(true);
    vi.advanceTimersByTime(100);
    const drawsWhileHidden = harness.context2d.drawImage.mock.calls.length;
    expect(drawsWhileHidden).toBeGreaterThan(1);
    const animationFrameRequestsWhileHidden = harness.requestAnimationFrame.mock.calls.length;

    harness.setDocumentHidden(false);

    expect(harness.requestAnimationFrame).toHaveBeenCalledTimes(animationFrameRequestsWhileHidden + 1);
    vi.advanceTimersByTime(500);
    expect(harness.context2d.drawImage.mock.calls.length).toBe(drawsWhileHidden);
    expect(vi.getTimerCount()).toBe(0);

    const nextFrame = harness.requestAnimationFrame.mock.calls.at(-1)?.[0];
    expect(nextFrame).toBeTypeOf('function');
    nextFrame?.(0);
    expect(harness.context2d.drawImage.mock.calls.length).toBe(drawsWhileHidden + 1);

    vi.useRealTimers();
    await withTimeout(active.stop(), 'visible restore stop');
  });

  it('releases the visibility listener and hidden frame timer on stop', async () => {
    const harness = createRecordingHarness({ includeCamera: true });
    const active = await withTimeout(harness.start(), 'visibility cleanup start');
    const addedListener = harness.documentStub.addEventListener.mock.calls[0]?.[1];
    expect(harness.documentStub.addEventListener).toHaveBeenCalledExactlyOnceWith('visibilitychange', expect.any(Function));
    vi.useFakeTimers();
    harness.setDocumentHidden(true);
    vi.advanceTimersByTime(100);
    const drawsBeforeStop = harness.context2d.drawImage.mock.calls.length;

    await withTimeout(active.stop(), 'visibility cleanup stop');

    expect(harness.documentStub.removeEventListener).toHaveBeenCalledExactlyOnceWith('visibilitychange', addedListener);
    expect(harness.visibilityListeners.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    harness.setDocumentHidden(false);
    harness.setDocumentHidden(true);
    vi.advanceTimersByTime(500);
    expect(harness.context2d.drawImage.mock.calls.length).toBe(drawsBeforeStop);
    vi.useRealTimers();
  });

  it('rejects normal stop and skips finalization when resource cleanup fails', async () => {
    const cleanupError = new Error('microphone cleanup failed');
    const harness = createRecordingHarness({ microphoneStopError: cleanupError });
    const active = await withTimeout(harness.start(), 'normal cleanup failure start');

    const result = await Promise.allSettled([withTimeout(active.stop(), 'normal cleanup failure stop')]);
    const rejection = result[0] as PromiseRejectedResult;

    expect(rejection.status).toBe('rejected');
    expect(rejection.reason).toBeInstanceOf(AggregateError);
    expect((rejection.reason as AggregateError).errors).toContain(cleanupError);
    expect(harness.sink.finalizeRecording).not.toHaveBeenCalled();
  });
});

describe('take recording (R3-1)', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const SECTION_TAKE: TakeInfo = {
    mode: 'section',
    section: { startSec: 4, endSec: 9 },
    semitones: 2,
    tempoRate: 0.9,
    source: 'file',
    reference: [{ timeSec: 4, midi: 60 }],
    passStartAudioMs: 800
  };

  describe('the take handed to the store', () => {
    it('reads the take once, at stop, and passes it as the fourth argument of finalize', async () => {
      const harness = createRecordingHarness();
      let current: TakeInfo = FREE_TAKE;
      const getTake = vi.fn(() => current);
      const active = await withTimeout(harness.start({ getTake }), 'take start');
      current = SECTION_TAKE;

      expect(getTake).not.toHaveBeenCalled();
      await withTimeout(active.stop(), 'take stop');
      await withTimeout(active.stop(), 'second take stop');

      expect(getTake).toHaveBeenCalledOnce();
      expect(harness.sink.finalizeRecording).toHaveBeenCalledOnce();
      expect(vi.mocked(harness.sink.finalizeRecording).mock.calls[0]?.[3]).toBe(SECTION_TAKE);
    });

    it('finalizes without take information when none is asked for, so the store reads a free take', async () => {
      const harness = createRecordingHarness();
      const active = await withTimeout(harness.start(), 'no take start');

      await withTimeout(active.stop(), 'no take stop');

      expect(vi.mocked(harness.sink.finalizeRecording).mock.calls[0]?.[3]).toBeUndefined();
    });

    it('does not finalize and rejects stop when the take cannot be read', async () => {
      const harness = createRecordingHarness();
      const active = await withTimeout(harness.start({ getTake: () => { throw new Error('take is gone'); } }), 'broken take start');

      await expect(withTimeout(active.stop(), 'broken take stop')).rejects.toThrow('take is gone');

      expect(harness.sink.finalizeRecording).not.toHaveBeenCalled();
    });
  });

  describe('elapsed time', () => {
    it('counts from the moment the recorder started, with the clock the recording was given', async () => {
      const harness = createRecordingHarness();
      let clock = 5_000;
      vi.mocked(harness.sink.startRecordingDraft).mockImplementation(async () => {
        clock += 40;
      });
      const active = await withTimeout(harness.start({ now: () => clock }), 'clock start');

      expect(active.elapsedMs()).toBe(0);
      clock += 1_700;

      expect(active.elapsedMs()).toBe(1_700);
    });
  });

  describe('discard', () => {
    async function startWithChunk(config: RecordingHarnessConfig = {}) {
      const harness = createRecordingHarness(config);
      const active = await withTimeout(harness.start(), 'discard start');
      harness.recorderInstances[0]?.emitData(new Blob(['sung']));
      await vi.waitFor(() => expect(harness.sink.appendRecordingChunk).toHaveBeenCalledOnce(), { timeout: 150 });
      return { harness, active };
    }

    it('stops the recorder and the tracks and deletes the draft with the chunks it already wrote, saving nothing', async () => {
      const { harness, active } = await startWithChunk();

      await withTimeout(active.discard(), 'discard');

      expect(harness.recorderInstances[0]?.stopCalls).toBe(1);
      expect(harness.microphoneTrack.stop).toHaveBeenCalledOnce();
      expect(harness.sink.discardRecordingDraft).toHaveBeenCalledExactlyOnceWith('recording-1');
      expect(harness.sink.finalizeRecording).not.toHaveBeenCalled();
    });

    it('deletes a draft that has no chunk yet', async () => {
      const harness = createRecordingHarness();
      const active = await withTimeout(harness.start(), 'empty discard start');

      await withTimeout(active.discard(), 'empty discard');

      expect(harness.sink.discardRecordingDraft).toHaveBeenCalledExactlyOnceWith('recording-1');
      expect(harness.sink.finalizeRecording).not.toHaveBeenCalled();
    });

    it('waits for the chunk being written before it deletes the draft, so no chunk is written after the delete', async () => {
      const harness = createRecordingHarness();
      const order: string[] = [];
      let finishWrite: (() => void) | undefined;
      vi.mocked(harness.sink.appendRecordingChunk).mockImplementation(() => new Promise<void>((resolve) => {
        order.push('append:start');
        finishWrite = () => {
          order.push('append:done');
          resolve();
        };
      }));
      vi.mocked(harness.sink.discardRecordingDraft).mockImplementation(async () => {
        order.push('discard');
      });
      const active = await withTimeout(harness.start(), 'slow write start');
      harness.recorderInstances[0]?.emitData(new Blob(['slow']));
      await vi.waitFor(() => expect(order).toEqual(['append:start']), { timeout: 150 });

      const discarding = active.discard();
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(order).toEqual(['append:start']);
      finishWrite?.();
      await withTimeout(discarding, 'slow write discard');

      expect(order).toEqual(['append:start', 'append:done', 'discard']);
    });

    it('discards once when it is asked twice, at the same time or later', async () => {
      const { harness, active } = await startWithChunk();

      await Promise.all([active.discard(), active.discard()]);
      await active.discard();

      expect(harness.sink.discardRecordingDraft).toHaveBeenCalledOnce();
      expect(harness.recorderInstances[0]?.stopCalls).toBe(1);
    });

    it('after discard, stop rejects with the reason and never finalizes', async () => {
      const { harness, active } = await startWithChunk();
      await active.discard();

      await expect(withTimeout(active.stop(), 'stop after discard')).rejects.toThrow(/discarded/);

      expect(harness.sink.finalizeRecording).not.toHaveBeenCalled();
    });

    it('after stop, discard waits for the save and deletes nothing', async () => {
      const { harness, active } = await startWithChunk();
      const stopping = active.stop();

      await withTimeout(active.discard(), 'discard after stop');
      await expect(stopping).resolves.toEqual(expect.objectContaining({ id: 'recording-1' }));

      expect(harness.sink.finalizeRecording).toHaveBeenCalledOnce();
      expect(harness.sink.discardRecordingDraft).not.toHaveBeenCalled();
    });

    it('after a failed stop, discard does not rethrow the stop failure and deletes nothing', async () => {
      const writeError = new Error('chunk write failed');
      const harness = createRecordingHarness();
      vi.mocked(harness.sink.appendRecordingChunk).mockRejectedValueOnce(writeError);
      const active = await withTimeout(harness.start(), 'failed stop start');
      harness.recorderInstances[0]?.emitData(new Blob(['x']));
      const stopping = active.stop();
      stopping.catch(() => undefined);

      await expect(withTimeout(active.discard(), 'discard after failed stop')).resolves.toBeUndefined();
      await expect(stopping).rejects.toBe(writeError);
    });

    it('still deletes the draft and reports the failure when a track cannot be stopped', async () => {
      const cleanupError = new Error('microphone cleanup failed');
      const { harness, active } = await startWithChunk({ microphoneStopError: cleanupError });

      const result = await Promise.allSettled([withTimeout(active.discard(), 'discard with cleanup failure')]);
      const rejection = result[0] as PromiseRejectedResult;

      expect(rejection.status).toBe('rejected');
      expect((rejection.reason as AggregateError).errors).toContain(cleanupError);
      expect(harness.sink.discardRecordingDraft).toHaveBeenCalledExactlyOnceWith('recording-1');
      expect(harness.sink.finalizeRecording).not.toHaveBeenCalled();
    });

    it('reports a draft that cannot be deleted', async () => {
      const discardError = new Error('draft delete failed');
      const { active } = await startWithChunk({ discardError });

      await expect(withTimeout(active.discard(), 'discard with delete failure')).rejects.toBe(discardError);
    });
  });
});

// Redesign 2026-11 §6 R3-1 (ADV-F2): the take is prepared when the button is pressed (microphone, camera, draft) and
// the recorder starts when the pass is decided, so the pass can wait for it.
describe('a recording prepared before it starts (R3-1)', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('opens the microphone and makes the draft without starting the recorder', async () => {
    const harness = createRecordingHarness();

    const prepared = await withTimeout(harness.prepare(), 'prepare');

    expect(prepared.hasVideo).toBe(false);
    expect(harness.getUserMedia).toHaveBeenCalledOnce();
    expect(harness.drafts).toHaveLength(1);
    expect(harness.recorderInstances).toHaveLength(1);
    expect(harness.recorderInstances[0].state).toBe('inactive');
    expect(harness.microphoneTrack.stop).not.toHaveBeenCalled();
  });

  it('starts the recorder on start and settles started only when the recorder reports that it runs', async () => {
    const harness = createRecordingHarness();
    const prepared = await withTimeout(harness.prepare(), 'prepare');

    const { started } = await withTimeout(prepared.start({ afterWait: true }), 'start');
    let settled = false;
    void started.then(() => {
      settled = true;
    });
    await Promise.resolve();

    expect(harness.recorderInstances[0].state).toBe('recording');
    expect(settled).toBe(false);
    harness.recorderInstances[0].emitEvent('start');
    await withTimeout(started, 'started');
    expect(settled).toBe(true);
  });

  it('rejects started when the recorder reports an error', async () => {
    const harness = createRecordingHarness();
    const prepared = await withTimeout(harness.prepare(), 'prepare');
    const { started } = await withTimeout(prepared.start({ afterWait: true }), 'start');

    harness.recorderInstances[0].emitEvent('error');

    await expect(withTimeout(started, 'started')).rejects.toThrow('The recorder could not start.');
  });

  it('counts the length of a recording started after a wait from the start of the recorder, and its elapsed time too', async () => {
    const harness = createRecordingHarness();
    let clock = 1_000;
    const prepared = await withTimeout(harness.prepare({ now: () => clock }), 'prepare');
    clock = 6_000;
    const { recording } = await withTimeout(prepared.start({ afterWait: true }), 'start');
    clock = 6_700;

    expect(recording.elapsedMs()).toBe(700);
    await withTimeout(recording.stop(), 'stop');

    expect(vi.mocked(harness.sink.finalizeRecording).mock.calls[0]?.[1]).toBe(700);
  });

  it('counts the length of a recording that is started at once from the making of its draft', async () => {
    const harness = createRecordingHarness();
    let clock = 1_000;
    const active = await withTimeout(harness.start({ now: () => clock }), 'start');
    clock = 1_900;

    await withTimeout(active.stop(), 'stop');

    expect(vi.mocked(harness.sink.finalizeRecording).mock.calls[0]?.[1]).toBe(900);
  });

  it('releases the microphone and discards the empty draft when a prepared recording is cancelled, and again does nothing', async () => {
    const harness = createRecordingHarness();
    const prepared = await withTimeout(harness.prepare(), 'prepare');

    await withTimeout(prepared.cancel(), 'cancel');
    await withTimeout(prepared.cancel(), 'second cancel');

    expect(harness.microphoneTrack.stop).toHaveBeenCalledOnce();
    expect(harness.sink.discardRecordingDraft).toHaveBeenCalledExactlyOnceWith('recording-1');
    expect(harness.recorderInstances[0].state).toBe('inactive');
  });

  it('releases the camera too when a prepared camera recording is cancelled', async () => {
    const harness = createRecordingHarness({ includeCamera: true });
    const prepared = await withTimeout(harness.prepare({ includeCamera: true }), 'prepare');

    await withTimeout(prepared.cancel(), 'cancel');

    expect(harness.cameraTrack.stop).toHaveBeenCalled();
    expect(harness.compositionTrack.stop).toHaveBeenCalled();
  });

  it('still discards the draft and reports the failure when releasing the microphone fails on cancel', async () => {
    const harness = createRecordingHarness({ microphoneStopError: new Error('mic would not stop') });
    const prepared = await withTimeout(harness.prepare(), 'prepare');

    await expect(withTimeout(prepared.cancel(), 'cancel')).rejects.toThrow();

    expect(harness.sink.discardRecordingDraft).toHaveBeenCalledOnce();
  });

  it('makes no draft and starts nothing when the microphone is refused while preparing', async () => {
    const harness = createRecordingHarness();
    harness.getUserMedia.mockRejectedValueOnce(new DOMException('Denied', 'NotAllowedError'));

    await expect(withTimeout(harness.prepare(), 'prepare')).rejects.toThrow('Denied');

    expect(harness.drafts).toEqual([]);
    expect(harness.recorderInstances).toEqual([]);
  });

  it('cleans up a prepared recording whose recorder cannot start, and rejects start', async () => {
    const harness = createRecordingHarness({ recorderStartError: new Error('recorder refused') });
    const prepared = await withTimeout(harness.prepare(), 'prepare');

    await expect(withTimeout(prepared.start({ afterWait: true }), 'start')).rejects.toThrow('recorder refused');

    expect(harness.microphoneTrack.stop).toHaveBeenCalled();
    expect(harness.sink.discardRecordingDraft).toHaveBeenCalledOnce();
  });
});

describe('unsupported recording format guidance (Failure visibility 1)', () => {
  it('rejects a browser without a playable audio-only format with the recording-format-unsupported key', async () => {
    const sink: RecordingChunkSink = {
      startRecordingDraft: vi.fn(async () => undefined),
      appendRecordingChunk: vi.fn(async () => undefined),
      finalizeRecording: vi.fn(async () => {
        throw new Error('this sink finalizes nothing');
      }),
      discardRecordingDraft: vi.fn(async () => undefined)
    };
    const getUserMedia = vi.fn(async () => {
      throw new Error('no stream is requested');
    });

    const failure = await startLocalRecording({
      recordingId: 'r1',
      templateId: 't1',
      sink,
      mediaDevices: { getUserMedia },
      mediaSupport: { canRecord: () => false, canPlay: () => false }
    }).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(CatalogCopyError);
    expect((failure as CatalogCopyError).key).toBe('recording-format-unsupported');
    expect(getUserMedia).not.toHaveBeenCalled();
  });
});
