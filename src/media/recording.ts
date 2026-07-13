import type { LocalRecording, RecordingDraft } from '../storage/local-store';
import { decimatePitchSamples, type DetectedPitch } from '../audio/pitch';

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

export interface RecordingChunkSink {
  startRecordingDraft(draft: RecordingDraft): Promise<void>;
  appendRecordingChunk(recordingId: string, blob: Blob): Promise<void>;
  finalizeRecording(recordingId: string, durationMs: number, pitchSamples?: readonly DetectedPitch[]): Promise<LocalRecording>;
}

export interface StartRecordingOptions {
  recordingId: string;
  templateId: string;
  sink: RecordingChunkSink;
  drawPitchOverlay?: (context: CanvasRenderingContext2D, width: number, height: number) => void;
  getPitchSamples?: () => readonly DetectedPitch[];
  mediaDevices?: MediaDevicesLike;
  now?: () => number;
}

export interface ActiveLocalRecording {
  hasVideo: boolean;
  stop(): Promise<LocalRecording>;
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

export async function requestRecordingStreams(mediaDevices: MediaDevicesLike): Promise<RecordingStreams> {
  const microphone = await mediaDevices.getUserMedia({ audio: true, video: false });
  try {
    const camera = await mediaDevices.getUserMedia({
      audio: false,
      video: { width: 960, height: 540, frameRate: 24 }
    });
    return { microphone, camera };
  } catch {
    return { microphone, camera: null };
  }
}

export async function startLocalRecording(options: StartRecordingOptions): Promise<ActiveLocalRecording> {
  const mediaDevices = options.mediaDevices ?? navigator.mediaDevices;
  const container = choosePlayableRecordingMimeType({
    canRecord: MediaRecorder.isTypeSupported.bind(MediaRecorder),
    canPlay: canPlayRecordingMimeType
  });
  if (!container) {
    throw new Error('이 브라우저는 녹화 후 다시 재생할 수 있는 로컬 형식을 지원하지 않습니다.');
  }

  const streams = await requestRecordingStreams(mediaDevices);
  const composition = await composeRecordingStream(streams, options.drawPitchOverlay);
  const supportsVideo = container.hasVideo && composition.hasVideo;
  const selectedContainer = supportsVideo
    ? container
    : RECORDING_CONTAINERS.find((candidate) => !candidate.hasVideo &&
      MediaRecorder.isTypeSupported(candidate.mimeType) &&
      canPlayRecordingMimeType(candidate.mimeType)
    ) ?? null;
  if (!selectedContainer) {
    stopTracks(streams.microphone);
    stopTracks(streams.camera);
    throw new Error('이 브라우저는 재생 가능한 오디오 전용 로컬 녹화도 지원하지 않습니다.');
  }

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
  await options.sink.startRecordingDraft(draft);

  const recorder = new MediaRecorder(composition.stream, {
    mimeType: selectedContainer.mimeType,
    audioBitsPerSecond: 128_000,
    videoBitsPerSecond: supportsVideo ? 1_200_000 : undefined
  });
  let writerError: Error | null = null;
  let pendingWrites = Promise.resolve();
  recorder.addEventListener('dataavailable', (event) => {
    if (event.data.size === 0 || writerError) {
      return;
    }
    pendingWrites = pendingWrites
      .then(() => options.sink.appendRecordingChunk(draft.id, event.data))
      .catch((error: unknown) => {
        writerError = error instanceof Error ? error : new Error('녹화 저장에 실패했습니다.');
        if (recorder.state !== 'inactive') {
          recorder.stop();
        }
      });
  });

  recorder.start(1_000);
  return {
    hasVideo: supportsVideo,
    stop: async () => {
      if (recorder.state !== 'inactive') {
        await new Promise<void>((resolve) => {
          recorder.addEventListener('stop', () => resolve(), { once: true });
          recorder.stop();
        });
      }
      await pendingWrites;
      composition.stop();
      stopTracks(streams.microphone);
      stopTracks(streams.camera);
      if (writerError) {
        throw writerError;
      }
      return options.sink.finalizeRecording(draft.id, now() - startedAt, decimatePitchSamples(options.getPitchSamples?.() ?? []));
    }
  };
}

function canPlayRecordingMimeType(mimeType: string): boolean {
  const media = document.createElement(mimeType.startsWith('video/') ? 'video' : 'audio');
  return media.canPlayType(mimeType) !== '';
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
  video.srcObject = streams.camera;
  video.muted = true;
  video.playsInline = true;
  await video.play();

  let frameId = 0;
  const drawFrame = () => {
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    drawPitchOverlay?.(context, canvas.width, canvas.height);
    frameId = requestAnimationFrame(drawFrame);
  };
  drawFrame();
  const videoTracks = canvas.captureStream(24).getVideoTracks();
  return {
    stream: new MediaStream([...videoTracks, ...audioTracks]),
    hasVideo: true,
    stop: () => {
      cancelAnimationFrame(frameId);
      video.pause();
      video.srcObject = null;
      videoTracks.forEach((track) => track.stop());
    }
  };
}

function stopTracks(stream: MediaStream | null): void {
  stream?.getTracks().forEach((track) => track.stop());
}
