import { analyzeLocalReferencePitches, type AnalysisAudioBuffer } from '../../src/audio/reference-analysis';

function sineBuffer(frequencyHz: number, durationSec: number, sampleRate = 44_100): AnalysisAudioBuffer {
  const samples = new Float32Array(Math.round(durationSec * sampleRate));
  for (let index = 0; index < samples.length; index += 1) {
    samples[index] = 0.45 * Math.sin((2 * Math.PI * frequencyHz * index) / sampleRate);
  }
  return {
    sampleRate,
    length: samples.length,
    numberOfChannels: 1,
    getChannelData: () => samples
  };
}

describe('local automatic reference analysis', () => {
  it('produces bounded local analysis events for a stable musical tone', async () => {
    const progress: number[] = [];

    const result = await analyzeLocalReferencePitches(sineBuffer(440, 1.2), {
      cadenceSec: 0.15,
      onProgress: ({ ratio }) => progress.push(ratio),
      yieldEveryFrames: 2
    });

    expect(result.length).toBeGreaterThan(4);
    expect(result.every((event) => event.origin === 'analysis')).toBe(true);
    expect(result.every((event) => event.timeSec >= 0 && event.timeSec <= 1.2)).toBe(true);
    expect(result.filter((event) => event.midi !== null).every((event) => event.midi === 69)).toBe(true);
    expect(result.some((event) => (event.confidence ?? 0) > 0.7)).toBe(true);
    expect(progress.at(-1)).toBe(1);
  });

  it('records silent windows as gaps rather than inventing a reference note', async () => {
    const sampleRate = 44_100;
    const samples = new Float32Array(sampleRate);
    const silent: AnalysisAudioBuffer = {
      sampleRate,
      length: samples.length,
      numberOfChannels: 1,
      getChannelData: () => samples
    };

    const result = await analyzeLocalReferencePitches(silent);

    expect(result.length).toBeGreaterThan(0);
    expect(result.every((event) => event.midi === null)).toBe(true);
  });
});
