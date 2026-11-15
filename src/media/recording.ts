import type { LocalRecording, RecordingDraft, TakeInfo } from '../storage/local-store';
import { decimatePitchSamples, type DetectedPitch } from '../audio/pitch';
import { CatalogCopyError } from '../i18n/catalog';

export interface MediaDevicesLike {
  getUserMedia(constraints: MediaStreamConstraints): Promise<MediaStream>;
}

export interface StorageEstimatePort {
  estimate(): Promise<{ quota?: number; usage?: number }>;
}

export interface RecordingStorageAssessment {
  allowed: boolean;
  availableBytes: number | null;
  reason: string | null;
}

export interface RecordingContainer {
  mimeType: string;
  hasVideo: boolean;
  extension: 'webm';
}

export interface RecordingMediaSupport {
  canRecord(mimeType: string): boolean;
  canPlay(mimeType: string): boolean;
}

export interface RecordingStreams {
  microphone: MediaStream;
  camera: MediaStream | null;
}

export interface RecordingStreamRequestOptions {
  includeCamera?: boolean;
}

export interface RecordingChunkSink {
  startRecordingDraft(draft: RecordingDraft): Promise<void>;
  appendRecordingChunk(recordingId: string, blob: Blob): Promise<void>;
  finalizeRecording(
    recordingId: string,
    durationMs: number,
    pitchSamples?: readonly DetectedPitch[],
    take?: TakeInfo
  ): Promise<LocalRecording>;
  discardRecordingDraft(recordingId: string): Promise<void>;
}

export type RecordingFallbackReason = 'video-unsupported' | 'camera-denied' | 'camera-unavailable';

export interface StartRecordingOptions {
  recordingId: string;
  /** Null for a take sung without a song (redesign §4 R1-4 그냥 불러 보기). */
  templateId: string | null;
  sink: RecordingChunkSink;
  drawPitchOverlay?: (context: CanvasRenderingContext2D, width: number, height: number) => void;
  getPitchSamples?: () => readonly DetectedPitch[];
  /** Read once when the recording stops; a recording without it is saved as a free take. */
  getTake?: () => TakeInfo;
  includeCamera?: boolean;
  mediaDevices?: MediaDevicesLike;
  mediaSupport?: RecordingMediaSupport;
  createRecorder?: (stream: MediaStream, options: MediaRecorderOptions) => MediaRecorder;
  onFallback?: (reason: RecordingFallbackReason) => void;
  onFatalError?: (error: Error) => void;
  now?: () => number;
}

export interface ActiveLocalRecording {
  hasVideo: boolean;
  stop(): Promise<LocalRecording>;
  /**
   * Ends the recording and deletes its draft and chunks without saving. Idempotent; after it, stop rejects. After
   * stop it waits for the stop and deletes nothing.
   */
  discard(): Promise<void>;
  /** Milliseconds since the recorder started, on the clock the recording was given (the start of its audio). */
  elapsedMs(): number;
}

const RECORDING_CONTAINERS: RecordingContainer[] = [
  { mimeType: 'video/webm;codecs=vp9,opus', hasVideo: true, extension: 'webm' },
  { mimeType: 'video/webm;codecs=vp8,opus', hasVideo: true, extension: 'webm' },
  { mimeType: 'audio/webm;codecs=opus', hasVideo: false, extension: 'webm' }
];
export const MIN_RECORDING_STORAGE_BYTES = 200 * 1024 * 1024;

export async function assessRecordingStorage(storage?: StorageEstimatePort | null): Promise<RecordingStorageAssessment> {
  if (!storage) {
    return { allowed: true, availableBytes: null, reason: null };
  }
  try {
    const estimate = await storage.estimate();
    if (estimate.quota === undefined || estimate.usage === undefined) {
      return { allowed: true, availableBytes: null, reason: null };
    }
    const availableBytes = Math.max(0, estimate.quota - estimate.usage);
    if (availableBytes < MIN_RECORDING_STORAGE_BYTES) {
      return {
        allowed: false,
        availableBytes,
        reason: '녹음을 시작하려면 이 브라우저에 200MB 이상의 여유 공간이 필요합니다.'
      };
    }
    return { allowed: true, availableBytes, reason: null };
  } catch {
    return { allowed: true, availableBytes: null, reason: null };
  }
}

export function chooseRecordingMimeType(
  isTypeSupported: (mimeType: string) => boolean = MediaRecorder.isTypeSupported.bind(MediaRecorder)
): RecordingContainer | null {
  return RECORDING_CONTAINERS.find((container) => isTypeSupported(container.mimeType)) ?? null;
}

export function choosePlayableRecordingMimeType(support: RecordingMediaSupport): RecordingContainer | null {
  return RECORDING_CONTAINERS.find((container) => support.canRecord(container.mimeType) && support.canPlay(container.mimeType)) ?? null;
}

export async function requestRecordingStreams(
  mediaDevices: MediaDevicesLike,
  options: RecordingStreamRequestOptions = {}
): Promise<RecordingStreams> {
  const result = await requestRecordingStreamsWithStatus(mediaDevices, options);
  return { microphone: result.microphone, camera: result.camera };
}

interface RecordingStreamRequestResult extends RecordingStreams {
  cameraError: unknown | null;
}

async function requestRecordingStreamsWithStatus(
  mediaDevices: MediaDevicesLike,
  options: RecordingStreamRequestOptions = {}
): Promise<RecordingStreamRequestResult> {
  const microphone = await mediaDevices.getUserMedia({ audio: true, video: false });
  if (!options.includeCamera) {
    return { microphone, camera: null, cameraError: null };
  }
  try {
    const camera = await mediaDevices.getUserMedia({
      audio: false,
      video: { width: 960, height: 540, frameRate: 24 }
    });
    return { microphone, camera, cameraError: null };
  } catch (error) {
    return { microphone, camera: null, cameraError: error };
  }
}

/**
 * A recording that is ready but has not started: the microphone (and camera) is open and the draft exists, so the
 * recorder can start at once when the pass it records is decided (redesign §6 R3-1).
 */
export interface PreparedLocalRecording {
  hasVideo: boolean;
  /**
   * Starts the recorder. With `afterWait` the length of the recording counts from this call (the draft was made
   * before the wait) and `started` settles when the recorder reports that it runs; without it `started` is settled.
   */
  start(options?: { afterWait?: boolean }): Promise<{ recording: ActiveLocalRecording; started: Promise<void> }>;
  /** Releases the microphone, the camera and the empty draft of a recording that never started. */
  cancel(): Promise<void>;
}

export async function startLocalRecording(options: StartRecordingOptions): Promise<ActiveLocalRecording> {
  const prepared = await prepareLocalRecording(options);
  return (await prepared.start()).recording;
}

export async function prepareLocalRecording(options: StartRecordingOptions): Promise<PreparedLocalRecording> {
  const mediaDevices = options.mediaDevices ?? navigator.mediaDevices;
  const mediaSupport = options.mediaSupport ?? {
    canRecord: MediaRecorder.isTypeSupported.bind(MediaRecorder),
    canPlay: canPlayRecordingMimeType
  };
  const audioContainer = RECORDING_CONTAINERS.find((candidate) => !candidate.hasVideo &&
    mediaSupport.canRecord(candidate.mimeType) && mediaSupport.canPlay(candidate.mimeType)) ?? null;
  const requestedVideoContainer = options.includeCamera
    ? RECORDING_CONTAINERS.find((candidate) => candidate.hasVideo &&
      mediaSupport.canRecord(candidate.mimeType) && mediaSupport.canPlay(candidate.mimeType)) ?? null
    : null;
  if (!audioContainer) {
    throw CatalogCopyError.keyed('recording-format-unsupported');
  }
  const requestCamera = Boolean(options.includeCamera && requestedVideoContainer);
  if (options.includeCamera && !requestedVideoContainer) {
    options.onFallback?.('video-unsupported');
  }

  let streams: RecordingStreams | null = null;
  let composition: Awaited<ReturnType<typeof composeRecordingStream>> | null = null;
  let recorder: MediaRecorder | null = null;
  let draftCreated = false;
  let successfulChunks = 0;
  let writerError: Error | null = null;
  let fatalNotified = false;
  let resourceCleanupPromise: Promise<void> | null = null;
  let discardPromise: Promise<void> | null = null;
  let failureCleanupPromise: Promise<void> | null = null;
  let stopPromise: Promise<LocalRecording> | null = null;
  let discardRequest: Promise<void> | null = null;

  const stopRecorder = (): Promise<void> => {
    if (!recorder || recorder.state === 'inactive') {
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      try {
        recorder!.addEventListener('stop', () => resolve(), { once: true });
        recorder!.stop();
      } catch (error) {
        reject(error);
      }
    });
  };
  const cleanupResources = (): Promise<void> => {
    if (!resourceCleanupPromise) {
      resourceCleanupPromise = (async () => {
        const results = await Promise.allSettled([
          stopRecorder(),
          Promise.resolve().then(() => composition?.stop()),
          Promise.resolve().then(() => stopTracks(streams?.microphone ?? null)),
          Promise.resolve().then(() => stopTracks(streams?.camera ?? null))
        ]);
        const errors = settledErrors(results);
        if (errors.length > 0) {
          throw new AggregateError(errors, '녹음 자원을 정리하지 못했습니다.');
        }
      })();
    }
    return resourceCleanupPromise;
  };
  const discardEmptyDraft = (): Promise<void> => {
    if (!draftCreated || successfulChunks > 0) {
      return Promise.resolve();
    }
    discardPromise ??= options.sink.discardRecordingDraft(options.recordingId);
    return discardPromise;
  };
  const failRecording = (error: unknown): Promise<void> => {
    writerError ??= error instanceof Error ? error : new Error('녹화 저장에 실패했습니다.');
    failureCleanupPromise ??= collectSecondaryErrors([
      cleanupResources(),
      discardEmptyDraft()
    ]).then((secondaryErrors) => {
      attachSecondaryErrors(writerError!, secondaryErrors);
    });
    if (!fatalNotified) {
      fatalNotified = true;
      try {
        options.onFatalError?.(writerError);
      } catch {
        // Cleanup and the primary writer failure take precedence over notification errors.
      }
    }
    return failureCleanupPromise;
  };

  try {
    const streamRequest = await requestRecordingStreamsWithStatus(mediaDevices, { includeCamera: requestCamera });
    streams = streamRequest;
    if (requestCamera && !streams.camera) {
      options.onFallback?.(isCameraPermissionError(streamRequest.cameraError) ? 'camera-denied' : 'camera-unavailable');
    }
    composition = await composeRecordingStream(streams, options.drawPitchOverlay);

    let selectedContainer = requestCamera && streams.camera ? requestedVideoContainer : audioContainer;
    if (selectedContainer?.hasVideo && !composition.hasVideo) {
      options.onFallback?.('video-unsupported');
      stopTracks(streams.camera);
      streams = { microphone: streams.microphone, camera: null };
      selectedContainer = audioContainer;
    }
    if (!selectedContainer) {
      throw CatalogCopyError.keyed('recording-format-unsupported');
    }
    const supportsVideo = selectedContainer.hasVideo && composition.hasVideo;

    const now = options.now ?? Date.now;
    const startedAt = now();
    const draft: RecordingDraft = {
      id: options.recordingId,
      templateId: options.templateId,
      mimeType: selectedContainer.mimeType,
      hasVideo: supportsVideo,
      width: supportsVideo ? 960 : null,
      height: supportsVideo ? 540 : null,
      frameRate: supportsVideo ? 24 : null,
      audioBitrate: 128_000,
      durationMs: 0,
      createdAt: startedAt
    };
    draftCreated = true;
    await options.sink.startRecordingDraft(draft);

    const createRecorder = options.createRecorder ?? ((stream, recorderOptions) => new MediaRecorder(stream, recorderOptions));
    recorder = createRecorder(composition.stream, {
      mimeType: selectedContainer.mimeType,
      audioBitsPerSecond: 128_000,
      videoBitsPerSecond: supportsVideo ? 1_200_000 : undefined
    });
    let pendingWrites = Promise.resolve();
    recorder.addEventListener('dataavailable', (event) => {
      if (event.data.size === 0 || writerError) {
        return;
      }
      pendingWrites = pendingWrites
        .then(async () => {
          if (writerError) {
            return;
          }
          await options.sink.appendRecordingChunk(draft.id, event.data);
          successfulChunks += 1;
        })
        .catch((error: unknown) => failRecording(error));
    });

    const preparedRecorder = recorder;
    const start = async (startOptions: { afterWait?: boolean } = {}) => {
      let started: Promise<void> = Promise.resolve();
      if (startOptions.afterWait) {
        started = new Promise<void>((resolve, reject) => {
          preparedRecorder.addEventListener('start', () => resolve(), { once: true });
          preparedRecorder.addEventListener('error', () => reject(new Error('The recorder could not start.')), { once: true });
        });
      }
      try {
        preparedRecorder.start(1_000);
      } catch (error) {
        const secondaryErrors = await collectSecondaryErrors([cleanupResources(), discardEmptyDraft()]);
        attachSecondaryErrors(error, secondaryErrors);
        throw error;
      }
      const recorderStartedAt = now();
      const lengthFrom = startOptions.afterWait ? recorderStartedAt : startedAt;
      return { recording: activeRecording(recorderStartedAt, lengthFrom), started };
    };
    const cancel = async (): Promise<void> => {
      const cleanupError = await cleanupResources().then(() => null, (error: unknown) => error);
      await discardEmptyDraft();
      if (cleanupError) {
        throw cleanupError;
      }
    };
    const activeRecording = (recorderStartedAt: number, lengthFrom: number): ActiveLocalRecording => {
      const stop = (): Promise<LocalRecording> => {
        if (discardRequest) {
          return Promise.reject(new Error('The recording was discarded, so it cannot be saved.'));
        }
        if (!stopPromise) {
          stopPromise = (async () => {
            const cleanupError = await cleanupResources().then(
              () => null,
              (error: unknown) => error
            );
            await pendingWrites;
            if (failureCleanupPromise) {
              await failureCleanupPromise;
            }
            if (writerError) {
              throw writerError;
            }
            if (cleanupError) {
              throw cleanupError;
            }
            return options.sink.finalizeRecording(
              draft.id,
              now() - lengthFrom,
              decimatePitchSamples(options.getPitchSamples?.() ?? []),
              options.getTake?.()
            );
          })();
        }
        return stopPromise;
      };
      const discard = (): Promise<void> => {
        if (stopPromise) {
          // The stop's own caller gets its outcome; a discard after it has nothing left to delete.
          return stopPromise.then(() => undefined, () => undefined);
        }
        discardRequest ??= (async () => {
          const cleanupError = await cleanupResources().then(
            () => null,
            (error: unknown) => error
          );
          await pendingWrites;
          await failureCleanupPromise;
          discardPromise ??= options.sink.discardRecordingDraft(draft.id);
          await discardPromise;
          if (cleanupError) {
            throw cleanupError;
          }
        })();
        return discardRequest;
      };
      return { hasVideo: supportsVideo, stop, discard, elapsedMs: () => now() - recorderStartedAt };
    };
    return { hasVideo: supportsVideo, start, cancel };
  } catch (error) {
    const secondaryErrors = await collectSecondaryErrors([cleanupResources(), discardEmptyDraft()]);
    attachSecondaryErrors(error, secondaryErrors);
    throw error;
  }
}

function canPlayRecordingMimeType(mimeType: string): boolean {
  const media = document.createElement(mimeType.startsWith('video/') ? 'video' : 'audio');
  return media.canPlayType(mimeType) !== '';
}

function isCameraPermissionError(error: unknown): boolean {
  return error instanceof DOMException && (error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError');
}

async function composeRecordingStream(
  streams: RecordingStreams,
  drawPitchOverlay?: (context: CanvasRenderingContext2D, width: number, height: number) => void
): Promise<{ stream: MediaStream; hasVideo: boolean; stop(): void }> {
  const audioTracks = streams.microphone.getAudioTracks();
  if (!streams.camera) {
    return { stream: new MediaStream(audioTracks), hasVideo: false, stop: () => undefined };
  }

  const canvas = document.createElement('canvas');
  canvas.width = 960;
  canvas.height = 540;
  const context = canvas.getContext('2d');
  if (!context) {
    return { stream: new MediaStream(audioTracks), hasVideo: false, stop: () => undefined };
  }
  const video = document.createElement('video');
  let videoTracks: MediaStreamTrack[] = [];
  let stopped = false;
  const drawFrame = () => {
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    drawPitchOverlay?.(context, canvas.width, canvas.height);
  };
  const frameDriver = createVisibilityAwareFrameDriver(drawFrame);
  const stopComposition = () => {
    if (stopped) {
      return;
    }
    stopped = true;
    frameDriver.stop();
    try {
      video.pause();
    } catch {
      // Continue releasing the remaining local media resources.
    }
    video.srcObject = null;
    stopTrackList(videoTracks);
  };

  try {
    video.srcObject = streams.camera;
    video.muted = true;
    video.playsInline = true;
    await video.play();

    frameDriver.start();
    videoTracks = canvas.captureStream(24).getVideoTracks();
    if (videoTracks.length === 0) {
      stopComposition();
      return { stream: new MediaStream(audioTracks), hasVideo: false, stop: () => undefined };
    }
    const stream = new MediaStream([...videoTracks, ...audioTracks]);
    return { stream, hasVideo: true, stop: stopComposition };
  } catch (error) {
    try {
      stopComposition();
    } catch (cleanupError) {
      attachSecondaryErrors(error, errorsFrom(cleanupError));
    }
    throw error;
  }
}

const HIDDEN_COMPOSITION_FRAME_INTERVAL_MS = 1000 / 24;

interface CompositionFrameDriver {
  start(): void;
  stop(): void;
}

// Background tabs suspend requestAnimationFrame callbacks, which would freeze the
// composed video on its last frame while audio keeps recording. While the document
// is hidden the loop falls back to a ~24fps timer and returns to rAF on visibility.
// Known limitation: browsers throttle hidden-tab timers (Chrome clamps intervals to
// >= 1s unless the tab counts as audibly playing, which a capture-only tab may not),
// so the hidden fallback can degrade to ~1fps. The composed video still advances
// instead of freezing, which is the goal of this driver.
function createVisibilityAwareFrameDriver(drawFrame: () => void): CompositionFrameDriver {
  let frameId: number | null = null;
  let intervalId: ReturnType<typeof setInterval> | null = null;
  let running = false;
  const scheduleAnimationFrame = () => {
    frameId = requestAnimationFrame(() => {
      drawFrame();
      scheduleAnimationFrame();
    });
  };
  const syncWithVisibility = () => {
    if (!running) {
      return;
    }
    if (document.hidden) {
      if (frameId !== null) {
        cancelAnimationFrame(frameId);
        frameId = null;
      }
      intervalId ??= setInterval(drawFrame, HIDDEN_COMPOSITION_FRAME_INTERVAL_MS);
      return;
    }
    if (intervalId !== null) {
      clearInterval(intervalId);
      intervalId = null;
    }
    if (frameId === null) {
      scheduleAnimationFrame();
    }
  };
  const start = () => {
    if (running) {
      return;
    }
    running = true;
    document.addEventListener('visibilitychange', syncWithVisibility);
    drawFrame();
    syncWithVisibility();
  };
  const stop = () => {
    if (!running) {
      return;
    }
    running = false;
    document.removeEventListener('visibilitychange', syncWithVisibility);
    if (frameId !== null) {
      cancelAnimationFrame(frameId);
      frameId = null;
    }
    if (intervalId !== null) {
      clearInterval(intervalId);
      intervalId = null;
    }
  };
  return { start, stop };
}

function stopTracks(stream: MediaStream | null): void {
  stopTrackList(stream?.getTracks() ?? []);
}

function stopTrackList(tracks: readonly MediaStreamTrack[]): void {
  const errors: unknown[] = [];
  for (const track of tracks) {
    try {
      track.stop();
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length > 0) {
    throw new AggregateError(errors, '미디어 트랙을 정리하지 못했습니다.');
  }
}

function settledErrors(results: readonly PromiseSettledResult<unknown>[]): unknown[] {
  return results.flatMap((result) => result.status === 'rejected' ? errorsFrom(result.reason) : []);
}

function errorsFrom(error: unknown): unknown[] {
  return error instanceof AggregateError ? [...error.errors] : [error];
}

async function collectSecondaryErrors(promises: readonly Promise<unknown>[]): Promise<unknown[]> {
  return settledErrors(await Promise.allSettled(promises));
}

function attachSecondaryErrors(primary: unknown, secondaryErrors: readonly unknown[]): void {
  if (secondaryErrors.length === 0 || !(primary instanceof Error)) {
    return;
  }
  const existing = (primary as Error & { secondaryErrors?: readonly unknown[] }).secondaryErrors ?? [];
  Object.defineProperty(primary, 'secondaryErrors', {
    configurable: true,
    value: [...existing, ...secondaryErrors]
  });
}
