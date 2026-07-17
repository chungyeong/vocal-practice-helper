import { assessPitchShiftCapability, queueSemitoneChange, verifyPitchShiftPreflight } from '../../src/audio/pitch-shift';

describe('tempo-preserving pitch-shift gate', () => {
  it('disables key shifting when AudioWorklet is unavailable while preserving normal playback', () => {
    expect(assessPitchShiftCapability({ hasAudioWorklet: false, deviceMemoryGb: 8 })).toEqual({
      enabled: false,
      reason: 'audio-worklet-unavailable',
      standardPlaybackEnabled: true
    });
  });

  it('disables key shifting on a reported low-memory device', () => {
    expect(assessPitchShiftCapability({ hasAudioWorklet: true, deviceMemoryGb: 2 })).toEqual({
      enabled: false,
      reason: 'insufficient-memory',
      standardPlaybackEnabled: true
    });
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
      reason: 'preflight-failed',
      standardPlaybackEnabled: true
    });
  });

  it('exposes only finite machine-readable capability reasons across assessment and preflight', async () => {
    const capabilities = [
      assessPitchShiftCapability({ hasAudioWorklet: false, deviceMemoryGb: 8 }),
      assessPitchShiftCapability({ hasAudioWorklet: true, deviceMemoryGb: 2 }),
      await verifyPitchShiftPreflight(
        { hasAudioWorklet: true, deviceMemoryGb: 8 },
        async () => Promise.reject(new Error('arbitrary external text'))
      )
    ];

    expect(capabilities.map((capability) => capability.reason)).toEqual([
      'audio-worklet-unavailable',
      'insufficient-memory',
      'preflight-failed'
    ]);
    expect(capabilities.every((capability) => !/[ㄱ-ㅎㅏ-ㅣ가-힣]/.test(capability.reason ?? ''))).toBe(true);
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
