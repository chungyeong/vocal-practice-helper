export interface BrowserPitchShiftNode extends AudioWorkletNode {
  readonly pitchSemitones: AudioParam;
  readonly playbackRate: AudioParam;
}

export interface PitchShiftEnvironment {
  hasAudioWorklet: boolean;
  deviceMemoryGb?: number;
}

export type PitchShiftFailureReason =
  | 'audio-worklet-unavailable'
  | 'insufficient-memory'
  | 'preflight-failed'
  | 'render-failed';

export interface PitchShiftCapability {
  enabled: boolean;
  reason: PitchShiftFailureReason | null;
  standardPlaybackEnabled: true;
}

export interface QueuedSemitoneState {
  currentShift: number;
  queuedShift: number | null;
}

export interface QueuedTempoState {
  currentRate: number;
  queuedRate: number | null;
}

export function assessPitchShiftCapability(environment: PitchShiftEnvironment): PitchShiftCapability {
  if (!environment.hasAudioWorklet) {
    return {
      enabled: false,
      reason: 'audio-worklet-unavailable',
      standardPlaybackEnabled: true
    };
  }
  if (environment.deviceMemoryGb !== undefined && environment.deviceMemoryGb < 4) {
    return {
      enabled: false,
      reason: 'insufficient-memory',
      standardPlaybackEnabled: true
    };
  }
  return { enabled: true, reason: null, standardPlaybackEnabled: true };
}

export async function verifyPitchShiftPreflight(
  environment: PitchShiftEnvironment,
  runLocalProcessingTrial: () => Promise<void>
): Promise<PitchShiftCapability> {
  const capability = assessPitchShiftCapability(environment);
  if (!capability.enabled) {
    return capability;
  }
  try {
    await runLocalProcessingTrial();
    return capability;
  } catch {
    return {
      enabled: false,
      reason: 'preflight-failed',
      standardPlaybackEnabled: true
    };
  }
}

export function queueSemitoneChange(input: {
  currentShift: number;
  requestedShift: number;
  isPlaying: boolean;
}): QueuedSemitoneState {
  if (!Number.isInteger(input.requestedShift) || input.requestedShift < -12 || input.requestedShift > 12) {
    throw new Error('키 조절은 −12에서 +12반음 사이여야 합니다.');
  }
  return input.isPlaying
    ? { currentShift: input.currentShift, queuedShift: input.requestedShift }
    : { currentShift: input.requestedShift, queuedShift: null };
}

export function queueTempoChange(input: {
  currentRate: number;
  requestedRate: number;
  isPlaying: boolean;
}): QueuedTempoState {
  if (!Number.isFinite(input.requestedRate) || input.requestedRate < 0.5 || input.requestedRate > 1) {
    throw new Error('연습 속도는 50%에서 100% 사이여야 합니다.');
  }
  return input.isPlaying
    ? { currentRate: input.currentRate, queuedRate: input.requestedRate }
    : { currentRate: input.requestedRate, queuedRate: null };
}

export async function createPitchShiftNode(context: AudioContext): Promise<BrowserPitchShiftNode> {
  const [{ SoundTouchNode }, { default: processorUrl }] = await Promise.all([
    import('@soundtouchjs/audio-worklet'),
    import('@soundtouchjs/audio-worklet/processor?url')
  ]);
  await SoundTouchNode.register(context, processorUrl);
  return new SoundTouchNode({ context });
}
