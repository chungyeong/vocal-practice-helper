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

  it('captures each decoded channel view once instead of crossing the AudioBuffer boundary per sample', async () => {
    const sampleRate = 4_000;
    const channels = [
      new Float32Array(sampleRate),
      new Float32Array(sampleRate)
    ];
    const getChannelData = vi.fn((channel: number) => channels[channel]);

    await analyzeLocalReferencePitches({
      sampleRate,
      length: sampleRate,
      numberOfChannels: channels.length,
      getChannelData
    });

    expect(getChannelData).toHaveBeenCalledTimes(2);
    expect(getChannelData).toHaveBeenNthCalledWith(1, 0);
    expect(getChannelData).toHaveBeenNthCalledWith(2, 1);
  });

  it('yields after at most eight pitch frames and reports progress only at batch boundaries by default', async () => {
    const yieldToEventLoop = vi.fn(async () => {});
    const progress: number[] = [];

    const result = await analyzeLocalReferencePitches(sineBuffer(220, 3, 4_000), {
      yieldToEventLoop,
      onProgress: ({ ratio }) => progress.push(ratio)
    });

    expect(result).toHaveLength(20);
    expect(yieldToEventLoop).toHaveBeenCalledTimes(2);
    expect(progress).toEqual([8 / 20, 16 / 20, 1]);
  });

  it('aborts obsolete analysis at the next batch boundary without reporting more progress', async () => {
    const controller = new AbortController();
    const progress: number[] = [];
    const options = {
      signal: controller.signal,
      onProgress: ({ ratio }: { ratio: number }) => progress.push(ratio),
      yieldToEventLoop: vi.fn(async () => controller.abort())
    };

    await expect(analyzeLocalReferencePitches(sineBuffer(220, 3, 4_000), options)).rejects.toMatchObject({
      name: 'AbortError'
    });
    expect(options.yieldToEventLoop).toHaveBeenCalledOnce();
    expect(progress).toEqual([8 / 20]);
  });
});
