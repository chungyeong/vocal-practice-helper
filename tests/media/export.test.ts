import { recordingShareTitle } from '../../src/i18n/catalog';
import { createWebExportPort, exportLocalRecording, type LocalExportPort } from '../../src/media/export';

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

  // Redesign 2026-11 §6, the video wording amendment: the share sheet's title names both kinds, from the catalog.
  it('titles the share sheet with the catalog title in the language of the moment, 녹음·녹화 in Korean', async () => {
    const share = vi.fn(async () => undefined);
    let locale: 'ko' | 'en' = 'ko';
    const port = createWebExportPort({ canShare: () => true, share }, {} as Document, URL, () => recordingShareTitle(locale));
    const file = new File(['x'], 'take.webm');

    await port.share(file);
    locale = 'en';
    await port.share(file);

    expect(share).toHaveBeenNthCalledWith(1, { files: [file], title: '보컬 연습 녹음·녹화' });
    expect(share).toHaveBeenNthCalledWith(2, { files: [file], title: 'Vocal practice recording' });
  });

  it('titles the share sheet in English when the port is given no title source', async () => {
    const share = vi.fn(async () => undefined);
    const port = createWebExportPort({ canShare: () => true, share }, {} as Document);
    const file = new File(['x'], 'take.webm');

    await port.share(file);

    expect(share).toHaveBeenCalledWith({ files: [file], title: 'Vocal practice recording' });
  });
});
