export interface BrowserPitchShiftNode extends AudioWorkletNode {
  readonly pitchSemitones: AudioParam;
  readonly playbackRate: AudioParam;
}

export interface PitchShiftEnvironment {
  hasAudioWorklet: boolean;
  deviceMemoryGb?: number;
}

export interface PitchShiftCapability {
  enabled: boolean;
  reason: string | null;
  standardPlaybackEnabled: true;
}

export interface QueuedSemitoneState {
  currentShift: number;
  queuedShift: number | null;
}

export function assessPitchShiftCapability(environment: PitchShiftEnvironment): PitchShiftCapability {
  if (!environment.hasAudioWorklet) {
    return {
      enabled: false,
      reason: '이 브라우저는 템포 유지 키 조절을 지원하지 않습니다.',
      standardPlaybackEnabled: true
    };
  }
  if (environment.deviceMemoryGb !== undefined && environment.deviceMemoryGb < 4) {
    return {
      enabled: false,
      reason: '이 기기의 메모리에서는 안정적인 키 조절을 지원하지 않습니다.',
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
      reason: '이 기기에서 키 조절 사전 검증을 완료하지 못했습니다.',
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

export async function createPitchShiftNode(context: AudioContext): Promise<BrowserPitchShiftNode> {
  const [{ SoundTouchNode }, { default: processorUrl }] = await Promise.all([
    import('@soundtouchjs/audio-worklet'),
    import('@soundtouchjs/audio-worklet/processor?url')
  ]);
  await SoundTouchNode.register(context, processorUrl);
  return new SoundTouchNode({ context });
}
