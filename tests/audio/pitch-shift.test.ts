import { assessPitchShiftCapability, queueSemitoneChange, verifyPitchShiftPreflight } from '../../src/audio/pitch-shift';

interface QueuedTempoState {
  currentRate: number;
  queuedRate: number | null;
}

interface TempoQueueInput {
  currentRate: number;
  requestedRate: number;
  isPlaying: boolean;
}

async function loadQueueTempoChange(): Promise<((input: TempoQueueInput) => QueuedTempoState) | undefined> {
  const module = (await import('../../src/audio/pitch-shift')) as unknown as {
    queueTempoChange?: (input: TempoQueueInput) => QueuedTempoState;
  };
  return module.queueTempoChange;
}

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

describe('pitch-preserving tempo change queue', () => {
  it('queues a tempo change for the next pass while playing instead of applying it mid-pass', async () => {
    const queueTempoChange = await loadQueueTempoChange();

    expect(typeof queueTempoChange).toBe('function');
    if (!queueTempoChange) {
      return;
    }

    expect(queueTempoChange({ currentRate: 1, requestedRate: 0.75, isPlaying: true })).toEqual({
      currentRate: 1,
      queuedRate: 0.75
    });
  });

  it('applies a tempo change immediately while playback is stopped', async () => {
    const queueTempoChange = await loadQueueTempoChange();

    expect(typeof queueTempoChange).toBe('function');
    if (!queueTempoChange) {
      return;
    }

    expect(queueTempoChange({ currentRate: 1, requestedRate: 0.75, isPlaying: false })).toEqual({
      currentRate: 0.75,
      queuedRate: null
    });
  });

  it('accepts the 0.5 and 1.0 tempo boundaries and rejects rates outside the practice range', async () => {
    const queueTempoChange = await loadQueueTempoChange();

    expect(typeof queueTempoChange).toBe('function');
    if (!queueTempoChange) {
      return;
    }

    expect(queueTempoChange({ currentRate: 1, requestedRate: 0.5, isPlaying: false })).toEqual({
      currentRate: 0.5,
      queuedRate: null
    });
    expect(queueTempoChange({ currentRate: 0.5, requestedRate: 1, isPlaying: false })).toEqual({
      currentRate: 1,
      queuedRate: null
    });
    expect(() => queueTempoChange({ currentRate: 1, requestedRate: 0.45, isPlaying: false })).toThrow();
    expect(() => queueTempoChange({ currentRate: 1, requestedRate: 1.05, isPlaying: true })).toThrow();
    expect(() => queueTempoChange({ currentRate: 1, requestedRate: Number.NaN, isPlaying: false })).toThrow();
  });
});
