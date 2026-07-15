import { stopRecordingBeforePracticeTeardown } from '../../src/practice/recording-lifecycle';

describe('recording lifecycle', () => {
  it('stops practice adapters after a successful recording finalization', async () => {
    const stop = vi.fn(async () => 'recording');
    const stopPractice = vi.fn(async () => undefined);

    await expect(stopRecordingBeforePracticeTeardown({ stop }, stopPractice)).resolves.toBe('recording');

    expect(stopPractice).toHaveBeenCalledOnce();
  });

  it('still stops practice adapters when recording finalization fails', async () => {
    const stop = vi.fn(async () => Promise.reject(new Error('chunk write failed')));
    const stopPractice = vi.fn(async () => undefined);

    await expect(stopRecordingBeforePracticeTeardown({ stop }, stopPractice)).rejects.toThrow('chunk write failed');

    expect(stopPractice).toHaveBeenCalledOnce();
  });
});
