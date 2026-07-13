import {
  choosePlayableRecordingMimeType,
  chooseRecordingMimeType,
  requestRecordingStreams,
  type MediaDevicesLike
} from '../../src/media/recording';
import * as recordingModule from '../../src/media/recording';

describe('local recording adapters', () => {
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

  it('requests microphone permission before camera permission', async () => {
    const calls: MediaStreamConstraints[] = [];
    const mediaDevices: MediaDevicesLike = {
      getUserMedia: async (constraints) => {
        calls.push(constraints);
        return {} as MediaStream;
      }
    };

    await requestRecordingStreams(mediaDevices);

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

    await expect(requestRecordingStreams(mediaDevices)).resolves.toEqual({ microphone, camera: null });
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
});
