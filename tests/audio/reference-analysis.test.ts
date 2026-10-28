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

  it('analyzes only the selected segment while keeping absolute source timestamps', async () => {
    const sampleRate = 4_000;
    const durationSec = 4;
    const samples = new Float32Array(sampleRate * durationSec);
    for (let index = 0; index < samples.length; index += 1) {
      const frequencyHz = index < sampleRate * 2 ? 220 : 440;
      samples[index] = 0.45 * Math.sin((2 * Math.PI * frequencyHz * index) / sampleRate);
    }
    const progress: Array<{ completedFrames: number; totalFrames: number; ratio: number }> = [];
    const rangeOptions = {
      startSec: 2,
      endSec: 3.2,
      cadenceSec: 0.15,
      onProgress: (update: { completedFrames: number; totalFrames: number; ratio: number }) => progress.push(update)
    };

    const result = await analyzeLocalReferencePitches({
      sampleRate,
      length: samples.length,
      numberOfChannels: 1,
      getChannelData: () => samples
    }, rangeOptions);

    expect(result).toHaveLength(8);
    expect(result[0]?.timeSec).toBe(2.048);
    expect(result.at(-1)?.timeSec).toBe(3.098);
    expect(result.every((event) => event.timeSec - 0.048 >= 2 && event.timeSec + 0.048 <= 3.2)).toBe(true);
    expect(result.filter((event) => event.midi !== null).every((event) => event.midi === 69)).toBe(true);
    expect(progress).toEqual([{ completedFrames: 8, totalFrames: 8, ratio: 1 }]);
  });

  it('rejects an incomplete or invalid explicit analysis segment', async () => {
    const source = sineBuffer(220, 3, 4_000);
    const invalidRanges = [
      { startSec: 1 },
      { endSec: 2 },
      { startSec: Number.NaN, endSec: 2 },
      { startSec: 1, endSec: Number.POSITIVE_INFINITY },
      { startSec: -1, endSec: 1 },
      { startSec: 2, endSec: 1 },
      { startSec: 1, endSec: 3.1 },
      { startSec: 1, endSec: 1.49 }
    ];

    for (const range of invalidRanges) {
      await expect(analyzeLocalReferencePitches(source, range)).rejects.toThrow('분석 구간');
    }
  });

  it('accepts a half-second segment whose tenths do not subtract exactly in binary (Practice range fine-tune 2)', async () => {
    const source = sineBuffer(220, 3, 4_000);

    for (const range of [{ startSec: 0.2, endSec: 0.7 }, { startSec: 1.8, endSec: 2.3 }]) {
      const result = await analyzeLocalReferencePitches(source, range);
      expect(result.length).toBeGreaterThan(0);
      expect(result.every((event) => event.timeSec >= range.startSec && event.timeSec <= range.endSec)).toBe(true);
    }
    await expect(analyzeLocalReferencePitches(source, { startSec: 0.2, endSec: 0.69 })).rejects.toThrow('분석 구간');
  });

  it('preserves full-source analysis for a source shorter than the explicit segment minimum', async () => {
    const result = await analyzeLocalReferencePitches(sineBuffer(220, 0.3, 4_000));

    expect(result.length).toBeGreaterThan(0);
    expect(result[0]?.timeSec).toBe(0.048);
  });

  it('keeps the first full-source timestamp inside audio shorter than half a frame', async () => {
    const result = await analyzeLocalReferencePitches(sineBuffer(220, 0.03, 4_000));

    expect(result).toHaveLength(1);
    expect(result[0]?.timeSec).toBeGreaterThanOrEqual(0);
    expect(result[0]?.timeSec).toBeLessThanOrEqual(0.03);
  });

  it('snaps fractional segment boundaries inward to fully contained analysis samples', async () => {
    const sampleRate = 4_000;
    const startSec = 0.0001;
    const endSec = 0.5001;
    const result = await analyzeLocalReferencePitches(sineBuffer(220, 1, sampleRate), {
      startSec,
      endSec,
      cadenceSec: 0.15
    });

    expect(result.length).toBeGreaterThan(0);
    for (const event of result) {
      const centerSample = Math.round(event.timeSec * sampleRate);
      expect(centerSample - 384 / 2).toBeGreaterThanOrEqual(Math.ceil(startSec * sampleRate));
      expect(centerSample - 384 / 2 + 383).toBeLessThan(Math.ceil(endSec * sampleRate));
    }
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
