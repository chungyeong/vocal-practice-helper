import { exportLocalRecording, type LocalExportPort } from '../../src/media/export';

describe('local recording export', () => {
  const recording = {
    blob: new Blob(['local result'], { type: 'audio/webm;codecs=opus' }),
    mimeType: 'audio/webm;codecs=opus'
  };

  it('uses the platform share sheet when it accepts a local recording file', async () => {
    const port: LocalExportPort = {
      canShareFile: vi.fn(() => true),
      share: vi.fn(async () => undefined),
      download: vi.fn()
    };

    await expect(exportLocalRecording(recording, port)).resolves.toBe('shared');
    expect(port.share).toHaveBeenCalledWith(expect.objectContaining({ name: 'vocal-practice-recording.webm' }));
    expect(port.download).not.toHaveBeenCalled();
  });

  it('falls back to a local download when platform sharing is unavailable', async () => {
    const port: LocalExportPort = {
      canShareFile: vi.fn(() => false),
      share: vi.fn(async () => undefined),
      download: vi.fn()
    };

    await expect(exportLocalRecording(recording, port)).resolves.toBe('downloaded');
    expect(port.download).toHaveBeenCalledWith(expect.objectContaining({ name: 'vocal-practice-recording.webm' }));
  });
});
