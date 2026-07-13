import { assessPitchShiftCapability, queueSemitoneChange, verifyPitchShiftPreflight } from '../../src/audio/pitch-shift';

describe('tempo-preserving pitch-shift gate', () => {
  it('disables key shifting when AudioWorklet is unavailable while preserving normal playback', () => {
    expect(assessPitchShiftCapability({ hasAudioWorklet: false, deviceMemoryGb: 8 })).toEqual({
      enabled: false,
      reason: '이 브라우저는 템포 유지 키 조절을 지원하지 않습니다.',
      standardPlaybackEnabled: true
    });
  });

  it('disables key shifting on a reported low-memory device', () => {
    expect(assessPitchShiftCapability({ hasAudioWorklet: true, deviceMemoryGb: 2 }).enabled).toBe(false);
  });

  it('allows the key-shift preflight when AudioWorklet is present and memory is sufficient', () => {
    expect(assessPitchShiftCapability({ hasAudioWorklet: true, deviceMemoryGb: 4 })).toEqual({
      enabled: true,
      reason: null,
      standardPlaybackEnabled: true
    });
  });

  it('disables key shifting when the required local processing trial fails', async () => {
    await expect(
      verifyPitchShiftPreflight(
        { hasAudioWorklet: true, deviceMemoryGb: 8 },
        async () => Promise.reject(new Error('processor timeout'))
      )
    ).resolves.toEqual({
      enabled: false,
      reason: '이 기기에서 키 조절 사전 검증을 완료하지 못했습니다.',
      standardPlaybackEnabled: true
    });
  });

  it('queues a valid key change for the next loop pass instead of applying it mid-pass', () => {
    expect(queueSemitoneChange({ currentShift: -2, requestedShift: -4, isPlaying: true })).toEqual({
      currentShift: -2,
      queuedShift: -4
    });
    expect(queueSemitoneChange({ currentShift: -2, requestedShift: 1, isPlaying: false })).toEqual({
      currentShift: 1,
      queuedShift: null
    });
  });
});
