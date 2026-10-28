// @vitest-environment jsdom

import { renderApp as renderProductionApp } from '../../src/ui/app';
import { LocalPracticeStore, type RecordingSummary } from '../../src/storage/local-store';

function createSummary(overrides: Partial<RecordingSummary> = {}): RecordingSummary {
  return {
    id: 'recording-1',
    templateId: 'template-1',
    templateName: '후렴 고음 반복',
    hasVideo: false,
    durationMs: 65_000,
    sizeBytes: 2_400_000,
    createdAt: Date.UTC(2026, 6, 1, 12, 0, 0),
    ...overrides
  };
}

function renderApp(
  root: HTMLElement,
  options: Parameters<typeof renderProductionApp>[1] = {}
) {
  return renderProductionApp(root, {
    onStartPitchMonitor: () => undefined,
    ...options
  });
}

function openSettings(root: HTMLElement): void {
  root.querySelector<HTMLButtonElement>('[data-action="open-settings"]')?.click();
}

describe('settings saved recordings and local data controls', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.append(root);
  });

  afterEach(() => {
    root.remove();
    vi.unstubAllGlobals();
  });

  it('loads the saved recordings on opening settings and shows an empty state without any', async () => {
    const onListRecordings = vi.fn(async (): Promise<RecordingSummary[]> => []);
    renderApp(root, { onListRecordings });

    openSettings(root);

    await vi.waitFor(() => expect(onListRecordings).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(root.querySelector('[data-saved-recordings-empty]')).not.toBeNull());
    expect(root.querySelector('[data-saved-recordings]')?.textContent).toContain('저장된 녹음이 없습니다.');
  });

  it('lists a saved recording with its practice name, kind, and size', async () => {
    const onListRecordings = vi.fn(async () => [createSummary()]);
    renderApp(root, { onListRecordings });

    openSettings(root);

    await vi.waitFor(() => expect(root.querySelector('[data-saved-recording-id="recording-1"]')).not.toBeNull());
    const row = root.querySelector('[data-saved-recording-id="recording-1"]');
    expect(row?.textContent).toContain('후렴 고음 반복');
    expect(row?.textContent).toContain('오디오 녹음');
    expect(row?.textContent).toContain('2.3 MB');
    expect(row?.textContent).toContain('1:05');
  });

  it('uses a fallback name for a recording whose practice template was deleted', async () => {
    const onListRecordings = vi.fn(async () => [createSummary({ templateName: null, hasVideo: true })]);
    renderApp(root, { onListRecordings });

    openSettings(root);

    await vi.waitFor(() => expect(root.querySelector('[data-saved-recording-id="recording-1"]')).not.toBeNull());
    const row = root.querySelector('[data-saved-recording-id="recording-1"]');
    expect(row?.textContent).toContain('삭제된 연습의 녹음');
    expect(row?.textContent).toContain('영상 녹음');
  });

  it('deletes a saved recording only after the confirmation dialog is accepted', async () => {
    const onListRecordings = vi.fn(async () => [createSummary()]);
    const onDeleteRecording = vi.fn(async () => undefined);
    renderApp(root, { onListRecordings, onDeleteRecording });

    openSettings(root);
    await vi.waitFor(() => expect(root.querySelector('[data-saved-recording-id="recording-1"]')).not.toBeNull());
    root.querySelector<HTMLButtonElement>('[data-action="request-delete-saved-recording"]')?.click();

    expect(root.textContent).toContain('이 녹음을 삭제할까요?');
    expect(onDeleteRecording).not.toHaveBeenCalled();

    root.querySelector<HTMLButtonElement>('[data-action="confirm-delete-saved-recording"]')?.click();

    await vi.waitFor(() => expect(onDeleteRecording).toHaveBeenCalledWith('recording-1'));
    await vi.waitFor(() => expect(root.querySelector('[data-saved-recording-id="recording-1"]')).toBeNull());
    expect(root.querySelector('[data-saved-recordings-empty]')).not.toBeNull();
  });

  it('keeps the recording when the deletion dialog is cancelled', async () => {
    const onListRecordings = vi.fn(async () => [createSummary()]);
    const onDeleteRecording = vi.fn(async () => undefined);
    renderApp(root, { onListRecordings, onDeleteRecording });

    openSettings(root);
    await vi.waitFor(() => expect(root.querySelector('[data-saved-recording-id="recording-1"]')).not.toBeNull());
    root.querySelector<HTMLButtonElement>('[data-action="request-delete-saved-recording"]')?.click();
    root.querySelector<HTMLButtonElement>('[data-action="cancel-delete-saved-recording"]')?.click();

    expect(onDeleteRecording).not.toHaveBeenCalled();
    expect(root.querySelector('[data-action="confirm-delete-saved-recording"]')).toBeNull();
    expect(root.querySelector('[data-saved-recording-id="recording-1"]')).not.toBeNull();
  });

  it('shows a visible message instead of swallowing a saved-recording deletion failure', async () => {
    const onListRecordings = vi.fn(async () => [createSummary()]);
    const onDeleteRecording = vi.fn(async () => {
      throw new Error('저장 공간 접근이 거부되었습니다.');
    });
    renderApp(root, { onListRecordings, onDeleteRecording });

    openSettings(root);
    await vi.waitFor(() => expect(root.querySelector('[data-saved-recording-id="recording-1"]')).not.toBeNull());
    root.querySelector<HTMLButtonElement>('[data-action="request-delete-saved-recording"]')?.click();
    root.querySelector<HTMLButtonElement>('[data-action="confirm-delete-saved-recording"]')?.click();

    // Failure visibility 1: a raw storage error shows the action's catalog copy, never its text.
    await vi.waitFor(() => expect(root.querySelector('.settings-message')?.textContent).toBe('녹음을 삭제하지 못했습니다. 다시 시도하세요.'));
    expect(root.textContent).not.toContain('저장 공간 접근이 거부되었습니다.');
    expect(root.querySelector('[data-saved-recording-id="recording-1"]')).not.toBeNull();
  });

  it('resyncs the saved-recording list from storage when deleting an already-missing recording fails', async () => {
    const onListRecordings = vi.fn(async (): Promise<RecordingSummary[]> => [])
      .mockResolvedValueOnce([createSummary()])
      .mockResolvedValue([]);
    // The production store rejects deleting a recording it no longer holds.
    const store = await LocalPracticeStore.open(`settings-data-${crypto.randomUUID()}`);
    const onDeleteRecording = vi.fn((recordingId: string) => store.deleteRecording(recordingId));
    renderApp(root, { onListRecordings, onDeleteRecording });

    openSettings(root);
    await vi.waitFor(() => expect(root.querySelector('[data-saved-recording-id="recording-1"]')).not.toBeNull());
    root.querySelector<HTMLButtonElement>('[data-action="request-delete-saved-recording"]')?.click();
    root.querySelector<HTMLButtonElement>('[data-action="confirm-delete-saved-recording"]')?.click();

    await vi.waitFor(() => expect(root.querySelector('.settings-message')?.textContent)
      .toBe('삭제할 녹음을 찾을 수 없습니다. 녹음 목록을 다시 확인해 주세요.'));
    expect(root.querySelector('[data-saved-recording-id="recording-1"]')).toBeNull();
    expect(root.querySelector('[data-saved-recordings-empty]')).not.toBeNull();
  });

  it('shows the English guidance when deleting a recording the store no longer holds', async () => {
    const onListRecordings = vi.fn(async (): Promise<RecordingSummary[]> => [])
      .mockResolvedValueOnce([createSummary()])
      .mockResolvedValue([]);
    const store = await LocalPracticeStore.open(`settings-data-${crypto.randomUUID()}`);
    renderApp(root, { locale: 'en', languagePreference: 'en', onListRecordings, onDeleteRecording: (recordingId) => store.deleteRecording(recordingId) });

    openSettings(root);
    await vi.waitFor(() => expect(root.querySelector('[data-saved-recording-id="recording-1"]')).not.toBeNull());
    root.querySelector<HTMLButtonElement>('[data-action="request-delete-saved-recording"]')?.click();
    root.querySelector<HTMLButtonElement>('[data-action="confirm-delete-saved-recording"]')?.click();

    await vi.waitFor(() => expect(root.querySelector('.settings-message')?.textContent)
      .toBe('The recording to delete could not be found. Check the recording list again.'));
    expect(root.querySelector('[data-saved-recordings-empty]')).not.toBeNull();
  });

  it('shows a visible message when the saved-recording list cannot be loaded', async () => {
    const onListRecordings = vi.fn(async (): Promise<RecordingSummary[]> => {
      throw new Error('IndexedDB를 열 수 없습니다.');
    });
    renderApp(root, { onListRecordings });

    openSettings(root);

    await vi.waitFor(() => expect(root.querySelector('.settings-message')?.textContent).toBe('저장된 녹음 목록을 불러오지 못했습니다.'));
    expect(root.textContent).not.toContain('IndexedDB를 열 수 없습니다.');
  });

  it('deletes all local data only after an explicit destructive confirmation', async () => {
    const onDeleteAllData = vi.fn(async () => undefined);
    renderApp(root, { onDeleteAllData, onListRecordings: async () => [] });

    openSettings(root);
    root.querySelector<HTMLButtonElement>('[data-action="request-delete-all-data"]')?.click();

    expect(root.textContent).toContain('모든 로컬 데이터를 삭제할까요?');
    expect(root.textContent).toContain('되돌릴 수 없습니다');
    expect(onDeleteAllData).not.toHaveBeenCalled();

    root.querySelector<HTMLButtonElement>('[data-action="confirm-delete-all-data"]')?.click();

    await vi.waitFor(() => expect(onDeleteAllData).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(root.querySelector('[data-action="confirm-delete-all-data"]')).toBeNull());
  });

  it('cancels the all-data dialog without deleting anything', () => {
    const onDeleteAllData = vi.fn(async () => undefined);
    renderApp(root, { onDeleteAllData });

    openSettings(root);
    root.querySelector<HTMLButtonElement>('[data-action="request-delete-all-data"]')?.click();
    root.querySelector<HTMLButtonElement>('[data-action="cancel-delete-all-data"]')?.click();

    expect(onDeleteAllData).not.toHaveBeenCalled();
    expect(root.querySelector('[data-action="confirm-delete-all-data"]')).toBeNull();
  });

  it('shows a visible message when deleting all local data fails', async () => {
    const onDeleteAllData = vi.fn(async () => {
      throw new Error('로컬 데이터 삭제에 실패했습니다.');
    });
    renderApp(root, { onDeleteAllData });

    openSettings(root);
    root.querySelector<HTMLButtonElement>('[data-action="request-delete-all-data"]')?.click();
    root.querySelector<HTMLButtonElement>('[data-action="confirm-delete-all-data"]')?.click();

    await vi.waitFor(() => expect(root.querySelector('.settings-message')?.textContent).toBe('로컬 데이터를 삭제하지 못했습니다. 다시 시도하세요.'));
    expect(root.textContent).not.toContain('로컬 데이터 삭제에 실패했습니다.');
  });

  it('shows localized tab-closing guidance when the all-data deletion is blocked by another tab', async () => {
    const onDeleteAllData = vi.fn(async () => {
      const error = new Error('다른 탭에서 이 앱을 닫은 뒤 다시 시도해 주세요.');
      error.name = 'DeleteDatabaseBlockedError';
      throw error;
    });
    renderApp(root, {
      onDeleteAllData,
      locale: 'en',
      languagePreference: 'en'
    } as Parameters<typeof renderApp>[1]);

    openSettings(root);
    root.querySelector<HTMLButtonElement>('[data-action="request-delete-all-data"]')?.click();
    root.querySelector<HTMLButtonElement>('[data-action="confirm-delete-all-data"]')?.click();

    await vi.waitFor(() => expect(root.querySelector('.settings-message')?.textContent)
      .toBe('Close this app in your other tabs, then try deleting again.'));
    expect(root.querySelector('[data-action="confirm-delete-all-data"]')).toBeNull();
  });

  it('links the third-party notices file and the email feedback channel from settings', () => {
    renderApp(root);

    openSettings(root);

    const notices = root.querySelector<HTMLAnchorElement>('[data-third-party-notices]');
    expect(notices?.getAttribute('href')).toBe('/THIRD_PARTY_NOTICES.txt');
    expect(notices?.getAttribute('target')).toBe('_blank');
    expect(notices?.getAttribute('rel')).toContain('noopener');
    expect(notices?.textContent).toBe('오픈소스 라이선스 고지');

    const contact = root.querySelector<HTMLAnchorElement>('[data-contact-link]');
    expect(contact?.getAttribute('href')).toContain('mailto:owner@example.com');
    expect(contact?.getAttribute('href')).toContain(`subject=${encodeURIComponent('[Vocal Drill] Feedback')}`);
  });

  it.each([
    ['en', 'Saved recordings', 'Delete all local data', 'Contact / bug reports'],
    ['ja', '保存した録音', 'すべてのローカルデータを削除', 'お問い合わせ / バグ報告'],
    ['zh-CN', '已保存的录音', '删除所有本地数据', '联系 / 错误报告'],
    ['zh-TW', '已儲存的錄音', '刪除所有本機資料', '聯絡 / 錯誤回報'],
    ['es', 'Grabaciones guardadas', 'Eliminar todos los datos locales', 'Contacto / informes de errores']
  ] as const)('localizes the new settings sections for %s', async (locale, recordingsTitle, deleteAllTitle, contactTitle) => {
    renderApp(root, { locale, languagePreference: locale, onListRecordings: async () => [] } as Parameters<typeof renderApp>[1]);

    openSettings(root);

    await vi.waitFor(() => expect(root.querySelector('[data-saved-recordings-empty]')).not.toBeNull());
    expect(root.querySelector('[data-saved-recordings]')?.textContent).toContain(recordingsTitle);
    expect(root.querySelector('[data-local-data-controls]')?.textContent).toContain(deleteAllTitle);
    expect(root.querySelector('[data-contact-section]')?.textContent).toContain(contactTitle);
    expect(root.querySelector('[data-saved-recordings]')?.textContent).not.toMatch(/[ㄱ-ㅎㅏ-ㅣ가-힣]/);
  });
});
