import { recordingShareTitle } from '../i18n/catalog';

export interface LocalExportableRecording {
  blob: Blob;
  mimeType: string;
}

export interface LocalExportPort {
  canShareFile(file: File): boolean;
  share(file: File): Promise<void>;
  download(file: File): void;
}

export type LocalExportResult = 'shared' | 'downloaded';

export async function exportLocalRecording(
  recording: LocalExportableRecording,
  port: LocalExportPort
): Promise<LocalExportResult> {
  const file = new File([recording.blob], 'vocal-practice-recording.webm', { type: recording.mimeType });
  if (port.canShareFile(file)) {
    await port.share(file);
    return 'shared';
  }
  port.download(file);
  return 'downloaded';
}

export function createWebExportPort(
  browserNavigator: Pick<Navigator, 'canShare' | 'share'> = navigator,
  browserDocument: Document = document,
  urlApi: Pick<typeof URL, 'createObjectURL' | 'revokeObjectURL'> = URL,
  /** The title the share sheet shows, in the language of the app when the file is shared. */
  shareTitle: () => string = () => recordingShareTitle('en')
): LocalExportPort {
  return {
    canShareFile: (file) => Boolean(browserNavigator.canShare?.({ files: [file] })),
    share: async (file) => {
      if (!browserNavigator.share) {
        throw new Error('이 기기에서는 파일 공유를 지원하지 않습니다.');
      }
      await browserNavigator.share({ files: [file], title: shareTitle() });
    },
    download: (file) => {
      const objectUrl = urlApi.createObjectURL(file);
      const anchor = browserDocument.createElement('a');
      anchor.href = objectUrl;
      anchor.download = file.name;
      anchor.hidden = true;
      browserDocument.body.append(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => urlApi.revokeObjectURL(objectUrl), 0);
    }
  };
}
