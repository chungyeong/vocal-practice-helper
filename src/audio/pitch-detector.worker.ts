import { PitchDetector } from 'pitchy';

interface DetectionRequest {
  id: number;
  timestampMs: number;
  sampleRate: number;
  samples: Float32Array;
}

interface WorkerScope {
  onmessage: ((event: MessageEvent<DetectionRequest>) => void) | null;
  postMessage(message: unknown): void;
}

const workerScope = self as unknown as WorkerScope;
const detectors = new Map<number, ReturnType<typeof PitchDetector.forFloat32Array>>();

workerScope.onmessage = (event) => {
  const { id, timestampMs, sampleRate, samples } = event.data;
  let detector = detectors.get(samples.length);
  if (!detector) {
    detector = PitchDetector.forFloat32Array(samples.length);
    detectors.set(samples.length, detector);
  }
  const [frequencyHz, clarity] = detector.findPitch(samples, sampleRate);
  workerScope.postMessage({
    id,
    timestampMs,
    frequencyHz,
    clarity,
    rms: calculateRms(samples)
  });
};

// The monitor waits for this before it asks for the microphone (Redesign 2026-11 §9.4).
workerScope.postMessage({ type: 'ready' });

function calculateRms(samples: Float32Array): number {
  let energy = 0;
  for (const sample of samples) {
    energy += sample * sample;
  }
  return Math.sqrt(energy / samples.length);
}
