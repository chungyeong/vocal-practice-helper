// @vitest-environment jsdom

import { readFile } from 'node:fs/promises';
import { URL as NodeURL } from 'node:url';
import { createTranslator, nativeAdCopy, onboardingCopy, settingsDataCopy, settingsGroupCopy, uiFeedbackMessage, type AppLocale, type UiFeedbackMessageKey } from '../../src/i18n/catalog';
import { renderApp as renderProductionApp } from '../../src/ui/app';
import { LocalPracticeStore, type LocalRecording, type RecordingSummary } from '../../src/storage/local-store';

// Node's URL: jsdom's URL is no file URL for readFile, and tests here stub the URL global.
const STYLES_URL = new NodeURL('../../src/styles.css', import.meta.url);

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

function createRecording(overrides: Partial<LocalRecording> = {}): LocalRecording {
  return {
    id: 'recording-1',
    templateId: 'template-1',
    mimeType: 'audio/webm;codecs=opus',
    hasVideo: false,
    width: null,
    height: null,
    frameRate: null,
    audioBitrate: 128_000,
    durationMs: 65_000,
    createdAt: Date.UTC(2026, 6, 1, 12, 0, 0),
    isFinal: true,
    blob: new Blob(['saved take'], { type: 'audio/webm;codecs=opus' }),
    pitchSamples: [],
    ...overrides
  };
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
}

function createDeferred<T>(): Deferred<T> {
  const handlers: { resolve: (value: T) => void; reject: (error: unknown) => void } = {
    resolve: () => undefined,
    reject: () => undefined
  };
  const promise = new Promise<T>((resolve, reject) => {
    handlers.resolve = resolve;
    handlers.reject = reject;
  });
  return { promise, resolve: (value) => handlers.resolve(value), reject: (error) => handlers.reject(error) };
}

async function settle(rounds = 5): Promise<void> {
  for (let round = 0; round < rounds; round += 1) {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  }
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
    expect(root.querySelector('[data-saved-recordings]')?.textContent).toContain('저장된 녹음·녹화가 없습니다.');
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
    expect(row?.textContent).toContain('삭제된 곡');
    expect(row?.textContent).toContain('영상 녹화');
  });

  // Redesign 2026-11 §4 R1-4: a take sung without a song shows as free sing, a take of a deleted song as the deleted
  // song, and a take of the built-in warm-up under the current language's name of it.
  describe.each([
    ['ko', '그냥 불러 보기', '삭제된 곡', '기본 목 풀기'],
    ['en', 'Just sing', 'Deleted song', 'Basic warm-up'],
    ['ja', '自由に歌う', '削除した曲', '基本のウォームアップ'],
    ['zh-CN', '自由演唱', '已删除的歌曲', '基础热身'],
    ['zh-TW', '自由演唱', '已刪除的歌曲', '基礎暖身'],
    ['es', 'Canto libre', 'Canción eliminada', 'Calentamiento básico']
  ] as const)('the row names in %s', (locale, freeSing, deletedSong, builtinWarmup) => {
    async function rowName(summary: RecordingSummary): Promise<string | null | undefined> {
      renderApp(root, { locale, languagePreference: locale, onListRecordings: async () => [summary] });
      openSettings(root);
      await vi.waitFor(() => expect(root.querySelector('[data-saved-recording-id="recording-1"]')).not.toBeNull());
      return root.querySelector('[data-saved-recording-id="recording-1"] strong')?.textContent;
    }

    it('names a take sung without a song as free sing', async () => {
      expect(await rowName(createSummary({ templateId: null, templateName: null }))).toBe(freeSing);
    });

    it('names a take of a deleted song as a deleted song', async () => {
      expect(await rowName(createSummary({ templateName: null }))).toBe(deletedSong);
    });

    it('names a take of the built-in warm-up by its name in the language, not the stored one', async () => {
      expect(await rowName(createSummary({ templateId: 'builtin-warmup', templateName: 'stored name' }))).toBe(builtinWarmup);
    });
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
      .toBe('삭제할 녹음·녹화를 찾을 수 없습니다. 녹음·녹화 목록을 다시 확인해 주세요.'));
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

    await vi.waitFor(() => expect(root.querySelector('.settings-message')?.textContent).toBe('저장된 녹음·녹화 목록을 불러오지 못했습니다.'));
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
    // The notices open in a sheet in the app (redesign §4 S11 정보, 2026-11-22): no new window or tab.
    expect(notices?.hasAttribute('target')).toBe(false);
    expect(notices?.textContent).toBe('오픈소스 라이선스 고지');

    const contact = root.querySelector<HTMLAnchorElement>('[data-contact-link]');
    expect(contact?.getAttribute('href')).toContain('mailto:owner@example.com');
    expect(contact?.getAttribute('href')).toContain(`subject=${encodeURIComponent('[Vocal Drill] Feedback')}`);
  });

  // Privacy policy page: the web build links the same-origin page. Redesign 2026-11 §4 R1-5 moves it to the ads and
  // privacy group and the notices link to the about group.
  it('links the same-origin privacy policy page in the ads and privacy group and the notices in the about group in the web build', () => {
    renderApp(root);

    openSettings(root);

    const notices = root.querySelector<HTMLAnchorElement>('[data-third-party-notices]');
    const privacy = root.querySelector<HTMLAnchorElement>('[data-privacy-policy]');
    expect(privacy).not.toBeNull();
    expect(root.querySelectorAll('[data-privacy-policy]')).toHaveLength(1);
    expect(privacy?.closest('[data-settings-group="privacy"]')).not.toBeNull();
    expect(notices?.closest('[data-settings-group="about"]')).not.toBeNull();
    expect(privacy?.getAttribute('href')).toBe('/privacy/');
    expect(privacy?.getAttribute('target')).toBe('_blank');
    expect(privacy?.getAttribute('rel')).toContain('noopener');
    expect(privacy?.textContent).toBe('개인정보처리방침');
  });

  // Privacy policy page: the native WebView answers /privacy/ with the app shell, so the native app
  // opens the public page, and a plain top-level link is what the bridge hands to the system browser.
  it('links the public privacy policy page without a new-window target in the native app', () => {
    vi.stubGlobal('Capacitor', { isNativePlatform: () => true });
    renderApp(root, { locale: 'en', languagePreference: 'en' } as Parameters<typeof renderApp>[1]);

    openSettings(root);

    const privacy = root.querySelector<HTMLAnchorElement>('[data-privacy-policy]');
    expect(privacy?.getAttribute('href')).toBe('https://vocal-drill.pages.dev/privacy/');
    expect(privacy?.hasAttribute('target')).toBe(false);
    expect(privacy?.textContent).toBe('Privacy policy');
  });

  it('keeps the same-origin privacy policy link when a Capacitor global reports the web platform', () => {
    vi.stubGlobal('Capacitor', { isNativePlatform: () => false });
    renderApp(root);

    openSettings(root);

    const privacy = root.querySelector<HTMLAnchorElement>('[data-privacy-policy]');
    expect(privacy?.getAttribute('href')).toBe('/privacy/');
    expect(privacy?.getAttribute('target')).toBe('_blank');
  });

  it.each(['en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const)('labels the privacy policy link without Hangul in %s', (locale) => {
    renderApp(root, { locale, languagePreference: locale } as Parameters<typeof renderApp>[1]);

    openSettings(root);

    const privacy = root.querySelector<HTMLAnchorElement>('[data-privacy-policy]');
    expect(privacy?.textContent).toBe(settingsDataCopy(locale).privacyPolicyLinkLabel);
    expect(privacy?.textContent).not.toMatch(/[ㄱ-ㅎㅏ-ㅣ가-힣]/);
  });

  it.each([
    ['en', 'Saved recordings', 'Delete all local data', 'Contact / bug reports'],
    ['ja', '保存した録音', 'すべてのローカルデータを削除', 'お問い合わせ / バグ報告'],
    ['zh-CN', '已保存的录音', '删除所有本地数据', '联系 / 错误报告'],
    ['zh-TW', '已儲存的錄音', '刪除所有本機資料', '聯絡 / 錯誤回報'],
    ['es', 'Grabaciones guardadas', 'Borrar todos los datos', 'Contacto / errores']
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

describe('opening a saved recording from its Settings row (truthfulness 6)', () => {
  const KOREAN = /[ㄱ-ㅎㅏ-ㅣ가-힣]/;
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.append(root);
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:saved-recording'), revokeObjectURL: vi.fn() });
  });

  afterEach(() => {
    root.remove();
    vi.unstubAllGlobals();
  });

  function openButton(recordingId = 'recording-1'): HTMLButtonElement | null {
    return root.querySelector<HTMLButtonElement>(`[data-action="open-saved-recording"][data-recording-id="${recordingId}"]`);
  }

  function deleteButton(recordingId = 'recording-1'): HTMLButtonElement | null {
    return root.querySelector<HTMLButtonElement>(`[data-action="request-delete-saved-recording"][data-recording-id="${recordingId}"]`);
  }

  function currentView(): string | undefined {
    return root.querySelector<HTMLElement>('[data-view]')?.dataset.view;
  }

  function expectNoKoreanIn(element: Element | null): void {
    expect(element?.textContent ?? '').not.toMatch(KOREAN);
    for (const labelled of element?.querySelectorAll('[aria-label], [title]') ?? []) {
      expect(labelled.getAttribute('aria-label') ?? '').not.toMatch(KOREAN);
      expect(labelled.getAttribute('title') ?? '').not.toMatch(KOREAN);
    }
  }

  async function settingsWithRows(options: Parameters<typeof renderApp>[1] = {}, summaries = [createSummary()]) {
    const app = renderApp(root, { locale: 'en', languagePreference: 'en', onListRecordings: async () => summaries, ...options });
    openSettings(root);
    await vi.waitFor(() => expect(openButton(summaries[0].id)).not.toBeNull());
    return app;
  }

  it('offers Open as a native button before Delete on every saved recording row', async () => {
    renderApp(root, { onListRecordings: async () => [createSummary(), createSummary({ id: 'recording-2' })] });
    openSettings(root);
    await vi.waitFor(() => expect(openButton('recording-2')).not.toBeNull());

    for (const recordingId of ['recording-1', 'recording-2']) {
      const open = openButton(recordingId);
      expect(open?.tagName).toBe('BUTTON');
      expect(open?.type).toBe('button');
      expect(open?.classList.contains('button')).toBe(true);
      expect(open?.textContent).toBe('열기');
      expect(open?.disabled).toBe(false);
      const actions = [...(open?.parentElement?.querySelectorAll('[data-action]') ?? [])].map((action) => action.getAttribute('data-action'));
      expect(actions).toEqual(['open-saved-recording', 'request-delete-saved-recording']);
    }
  });

  // Redesign 2026-11 §9.3: every touch target is at least 44 px, the Home recovery rows included.
  it('gives the saved-recording and the Home recovery row buttons the 44 px control height', async () => {
    const css = (await readFile(STYLES_URL, 'utf8')).replace(/\/\*[\s\S]*?\*\//g, '');
    const rules = Array.from(css.matchAll(/([^{}]*\.recovery-row \.button)\s*\{([^}]*)\}/g), (match) => ({ selector: match[1].trim(), body: match[2] }));

    expect(rules.map((rule) => rule.selector)).toContain('.recovery-row .button');
    for (const rule of rules) {
      expect(rule.body, rule.selector).toMatch(/min-block-size:\s*var\(--control-height\)/);
    }
  });

  it('shows a busy Open row that survives the Settings list reload and a language change, then opens the recording', async () => {
    const opening = createDeferred<LocalRecording | null>();
    const onOpenSavedRecording = vi.fn(() => opening.promise);
    const reload = createDeferred<RecordingSummary[]>();
    let listCalls = 0;
    // A user-authored name is never translated, so the row is named in English for the Hangul check.
    const englishSummary = createSummary({ templateName: 'Chorus take' });
    const onListRecordings = vi.fn(async () => {
      listCalls += 1;
      return listCalls === 1 ? [englishSummary] : reload.promise;
    });
    await settingsWithRows({ onListRecordings, onOpenSavedRecording });
    root.querySelector<HTMLButtonElement>('[data-action="open-library"]')?.click();
    openSettings(root);

    openButton()?.click();
    expect(openButton()?.disabled).toBe(true);
    expect(openButton()?.getAttribute('aria-busy')).toBe('true');
    expect(openButton()?.textContent).toBe(settingsDataCopy('en').recordingOpening);

    reload.resolve([englishSummary]);
    await settle();
    expect(openButton()?.getAttribute('aria-busy')).toBe('true');
    expect(openButton()?.textContent).toBe(settingsDataCopy('en').recordingOpening);

    root.querySelector<HTMLButtonElement>('[data-language-option="ja"]')?.click();
    expect(openButton()?.getAttribute('aria-busy')).toBe('true');
    expect(openButton()?.textContent).toBe(settingsDataCopy('ja').recordingOpening);
    expectNoKoreanIn(root.querySelector('[data-saved-recordings]'));

    opening.resolve(createRecording());
    await settle();
    expect(currentView()).toBe('result-audio');
    expect(onOpenSavedRecording).toHaveBeenCalledOnce();
  });

  it('starts one load when Open is tapped twice', async () => {
    const onOpenSavedRecording = vi.fn(() => createDeferred<LocalRecording | null>().promise);
    await settingsWithRows({ onOpenSavedRecording });

    openButton()?.click();
    openButton()?.click();

    expect(onOpenSavedRecording).toHaveBeenCalledOnce();
    expect(onOpenSavedRecording).toHaveBeenCalledWith('recording-1');
  });

  it('starts no second load for a busy row even when its button is enabled again', async () => {
    const onOpenSavedRecording = vi.fn(() => createDeferred<LocalRecording | null>().promise);
    await settingsWithRows({ onOpenSavedRecording });

    openButton()?.click();
    openButton()?.removeAttribute('disabled');
    openButton()?.click();

    expect(onOpenSavedRecording).toHaveBeenCalledOnce();
  });

  it('cannot open a recording whose deletion is in progress', async () => {
    const onOpenSavedRecording = vi.fn(async () => createRecording());
    const deletion = createDeferred<void>();
    await settingsWithRows({ onOpenSavedRecording, onDeleteRecording: () => deletion.promise });
    deleteButton()?.click();
    root.querySelector<HTMLButtonElement>('[data-action="confirm-delete-saved-recording"]')?.click();
    root.querySelector<HTMLButtonElement>('[data-action="cancel-delete-saved-recording"]')?.click();

    expect(openButton()?.disabled).toBe(true);
    openButton()?.removeAttribute('disabled');
    openButton()?.click();
    await settle();

    expect(onOpenSavedRecording).not.toHaveBeenCalled();
    expect(currentView()).toBe('settings');
  });

  it('cannot open a recording while its deletion dialog is open', async () => {
    const onOpenSavedRecording = vi.fn(async () => createRecording());
    await settingsWithRows({ onOpenSavedRecording });
    deleteButton()?.click();

    expect(openButton()?.disabled).toBe(true);
    openButton()?.removeAttribute('disabled');
    openButton()?.click();
    await settle();

    expect(onOpenSavedRecording).not.toHaveBeenCalled();
    expect(currentView()).toBe('settings');
  });

  it('cannot delete a recording while it opens', async () => {
    const onOpenSavedRecording = vi.fn(() => createDeferred<LocalRecording | null>().promise);
    await settingsWithRows({ onOpenSavedRecording });
    openButton()?.click();

    expect(deleteButton()?.disabled).toBe(true);
    deleteButton()?.removeAttribute('disabled');
    deleteButton()?.click();

    expect(root.querySelector('[data-action="confirm-delete-saved-recording"]')).toBeNull();
  });

  it('enables Open again as soon as a deletion of that row fails', async () => {
    const onOpenSavedRecording = vi.fn(async () => createRecording());
    await settingsWithRows({ onOpenSavedRecording, onDeleteRecording: async () => {
      throw new Error('IndexedDB internal detail');
    } });
    deleteButton()?.click();
    root.querySelector<HTMLButtonElement>('[data-action="confirm-delete-saved-recording"]')?.click();

    await vi.waitFor(() => expect(root.querySelector('.settings-message')?.textContent).toBe(settingsDataCopy('en').recordingDeleteFailed));
    expect(openButton()?.disabled).toBe(false);
    openButton()?.click();
    await vi.waitFor(() => expect(currentView()).toBe('result-audio'));
  });

  it('keeps Open of another row enabled while one row is deleted', async () => {
    const deletion = createDeferred<void>();
    await settingsWithRows({ onDeleteRecording: () => deletion.promise }, [createSummary(), createSummary({ id: 'recording-2' })]);
    deleteButton('recording-2')?.click();
    root.querySelector<HTMLButtonElement>('[data-action="confirm-delete-saved-recording"]')?.click();

    expect(openButton('recording-1')?.disabled).toBe(false);
    expect(openButton('recording-2')?.disabled).toBe(true);
    deletion.resolve();
    await settle();
    expect(openButton('recording-2')).toBeNull();
    expect(openButton('recording-1')?.disabled).toBe(false);
  });

  it.each(['succeeds', 'fails'] as const)('keeps the deletion dialog of another row open when a deletion %s', async (outcome) => {
    const deletion = createDeferred<void>();
    const onDeleteRecording = (recordingId: string) => (recordingId === 'recording-2' ? deletion.promise : Promise.resolve());
    await settingsWithRows({ onDeleteRecording }, [createSummary(), createSummary({ id: 'recording-2' }), createSummary({ id: 'recording-3' })]);
    deleteButton('recording-2')?.click();
    root.querySelector<HTMLButtonElement>('[data-action="confirm-delete-saved-recording"]')?.click();
    deleteButton('recording-3')?.click();

    if (outcome === 'succeeds') {
      deletion.resolve();
    } else {
      deletion.reject(new Error('IndexedDB internal detail'));
    }
    await settle();

    const dialog = root.querySelector('[aria-labelledby="delete-saved-recording-title"]');
    expect(dialog).not.toBeNull();
    expect(openButton('recording-3')?.disabled).toBe(true);
    root.querySelector<HTMLButtonElement>('[data-action="confirm-delete-saved-recording"]')?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-saved-recording-id="recording-3"]')).toBeNull());
  });

  it.each<[string, () => Promise<LocalRecording | null>, UiFeedbackMessageKey]>([
    ['a recording the store no longer holds', async () => null, 'recording-open-missing'],
    ['a recording whose stored media is not a Blob', async () => createRecording({ blob: {} as Blob }), 'recording-open-unreadable'],
    ['a recording whose stored Blob is empty', async () => createRecording({ blob: new Blob([], { type: 'audio/webm' }) }), 'recording-open-unreadable'],
    ['a failed store read', async () => {
      throw new Error('IndexedDB internal detail');
    }, 'recording-open-failed']
  ])('stays in Settings and says why for %s', async (_name, onOpenSavedRecording, key) => {
    await settingsWithRows({ onOpenSavedRecording });

    openButton()?.click();
    await settle();

    expect(currentView()).toBe('settings');
    expect(root.querySelector('.settings-message')?.textContent).toBe(uiFeedbackMessage('en', key));
    expect(root.textContent).not.toContain('IndexedDB internal detail');
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    expect(root.querySelector('[data-local-media]')).toBeNull();
  });

  it('gives Open back after a failed read so the student can retry', async () => {
    const onOpenSavedRecording = vi.fn(async (): Promise<LocalRecording | null> => createRecording())
      .mockRejectedValueOnce(new Error('IndexedDB internal detail'));
    await settingsWithRows({ onOpenSavedRecording });

    openButton()?.click();
    await settle();
    expect(openButton()?.disabled).toBe(false);
    expect(openButton()?.hasAttribute('aria-busy')).toBe(false);
    openButton()?.click();

    await vi.waitFor(() => expect(currentView()).toBe('result-audio'));
    expect(onOpenSavedRecording).toHaveBeenCalledTimes(2);
  });

  it('removes a missing recording from the list and keeps its message through a later Settings render', async () => {
    const app = await settingsWithRows({ onOpenSavedRecording: async () => null }, [createSummary(), createSummary({ id: 'recording-2' })]);

    openButton()?.click();
    await settle();
    app.setAdConsent('accepted');

    expect(root.querySelector('[data-saved-recording-id="recording-1"]')).toBeNull();
    expect(root.querySelector('[data-saved-recording-id="recording-2"]')).not.toBeNull();
    expect(root.querySelector('.settings-message')?.textContent).toBe(uiFeedbackMessage('en', 'recording-open-missing'));
  });

  it('keeps the row of a recording that cannot be played so the student can delete it', async () => {
    await settingsWithRows({ onOpenSavedRecording: async () => createRecording({ blob: new Blob([]) }) });

    openButton()?.click();
    await settle();

    expect(root.querySelector('[data-saved-recording-id="recording-1"]')).not.toBeNull();
    expect(deleteButton()?.disabled).toBe(false);
  });
});

// Redesign 2026-11 §4 "R1-5 구현 기준", 설정 (S11): five groups from the top, each a title and its rows; the settings
// that were there are only moved. The audio group shows the earphone guide of onboarding ② again in a sheet without
// any permission request, and the data group says how many recordings are saved.
describe('the Settings groups (S11)', () => {
  const LOCALES: readonly AppLocale[] = ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'];
  const GROUPS = ['general', 'audio', 'privacy', 'data', 'about'] as const;
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.append(root);
  });

  afterEach(() => {
    root.remove();
    vi.unstubAllGlobals();
  });

  const group = (name: string) => root.querySelector<HTMLElement>(`[data-settings-group="${name}"]`);

  it.each(LOCALES)('shows the five groups in order with their titles in %s', (locale) => {
    renderApp(root, { locale, languagePreference: locale });
    openSettings(root);
    const copy = settingsGroupCopy(locale);

    const groups = Array.from(root.querySelectorAll<HTMLElement>('[data-settings-group]'));
    expect(groups.map((element) => element.dataset.settingsGroup)).toEqual([...GROUPS]);
    expect(groups.map((element) => element.querySelector('.settings-group-title')?.textContent)).toEqual([
      copy.general, copy.audio, copy.privacy, copy.data, copy.about
    ]);
    for (const element of groups) {
      const title = element.querySelector('.settings-group-title');
      expect(title?.id).not.toBe('');
      expect(element.getAttribute('aria-labelledby')).toBe(title?.id);
    }
  });

  it.each(LOCALES)('starts with the first group under a heading of the Settings title alone in %s', (locale) => {
    renderApp(root, { locale, languagePreference: locale });
    openSettings(root);
    const page = root.querySelector<HTMLElement>('.settings-page');
    const heading = page?.querySelector<HTMLElement>(':scope > h1');
    const title = createTranslator(locale).t('navigation.settings');

    expect(page?.getAttribute('aria-labelledby')).toBe('settings-title');
    expect(heading?.id).toBe('settings-title');
    expect(heading?.textContent).toBe(title);
    expect(root.querySelector('.page-label')?.textContent).toBe(title);
    // The header already shows the title, so the page heading is for assistive technology only.
    expect(heading?.classList.contains('visually-hidden')).toBe(true);
    const shown = Array.from(page?.children ?? []).filter((child) => child !== heading);
    expect((shown[0] as HTMLElement | undefined)?.dataset.settingsGroup).toBe('general');
    expect(page?.querySelector(':scope > .kicker, :scope > .page-copy')).toBeNull();
  });

  it('places every existing setting in its group', () => {
    renderApp(root, { locale: 'ko', languagePreference: 'ko' });
    openSettings(root);

    expect(group('general')?.querySelector('button.language-settings[data-action="open-language-sheet"]')).not.toBeNull();
    expect(group('general')?.querySelector('.theme-settings [data-theme-option="dark"]')).not.toBeNull();
    expect(group('general')?.querySelector('.notation-settings')).not.toBeNull();
    expect(group('audio')?.querySelector('.calibration-settings input[name="microphone-calibration"]')).not.toBeNull();
    expect(group('audio')?.querySelector('[data-action="open-earphone-guide"]')).not.toBeNull();
    expect(group('privacy')?.querySelector('.ad-consent-settings')).not.toBeNull();
    expect(group('privacy')?.querySelector('#privacy-title')).not.toBeNull();
    expect(group('privacy')?.querySelector('[data-privacy-policy]')).not.toBeNull();
    expect(group('data')?.querySelector('[data-saved-recordings]')).not.toBeNull();
    expect(group('data')?.querySelector('[data-action="request-delete-all-data"]')).not.toBeNull();
    expect(group('about')?.querySelector('[data-third-party-notices]')).not.toBeNull();
    expect(group('about')?.querySelector('[data-contact-link]')).not.toBeNull();
    // The language row (redesign §12-8), then the theme and the notation, come first, in this order.
    const general = Array.from(group('general')?.children ?? [], (part) => part.className).filter((name) => !name.includes('settings-group-title'));
    expect(general).toEqual(['language-settings', 'theme-settings', 'theme-settings notation-settings']);
  });

  it('says on Android that the banner is only at the bottom of Home', () => {
    for (const locale of LOCALES) {
      expect(nativeAdCopy(locale).settingsHint, locale).not.toMatch(/설정|Settings|設定|设置|Configuración/);
    }
    expect(nativeAdCopy('ko').settingsHint).toContain('홈 화면 하단에만');
    expect(nativeAdCopy('en').settingsHint).toContain('only at the bottom of Home');
  });

  describe('the earphone guide sheet', () => {
    const layer = () => root.querySelector<HTMLElement>('[data-sheet-layer="earphone"]');

    it.each(LOCALES)('shows the microphone and earphone guide of onboarding without a permission request in %s', (locale) => {
      const onRequestMicrophone = vi.fn(async () => true);
      renderApp(root, { locale, languagePreference: locale, onRequestMicrophone });
      openSettings(root);
      expect(layer()?.hidden).toBe(true);

      root.querySelector<HTMLButtonElement>('[data-action="open-earphone-guide"]')?.click();

      const copy = onboardingCopy(locale);
      expect(layer()?.hidden).toBe(false);
      expect(root.querySelector('[data-action="open-earphone-guide"]')?.textContent).toBe(settingsGroupCopy(locale).earphoneGuideAction);
      expect(layer()?.querySelector('h2')?.textContent).toBe(copy.microphoneTitle);
      for (const line of [...copy.microphoneReasons, copy.earphoneGuide]) {
        expect(layer()?.textContent).toContain(line);
      }
      expect(layer()?.querySelector('[data-action="onboarding-allow-microphone"]')).toBeNull();
      expect(layer()?.textContent).not.toContain(copy.allowMicrophone);
      for (const button of layer()?.querySelectorAll<HTMLButtonElement>('button') ?? []) {
        button.click();
      }
      expect(onRequestMicrophone).not.toHaveBeenCalled();
    });

    it('closes by its close button, an outside tap and back, and keeps Settings inert while open', () => {
      const app = renderApp(root);
      openSettings(root);
      const open = () => root.querySelector<HTMLButtonElement>('[data-action="open-earphone-guide"]')?.click();

      open();
      expect(root.querySelector('.settings-page')?.hasAttribute('inert')).toBe(true);
      expect(layer()?.contains(document.activeElement)).toBe(true);
      layer()?.querySelector<HTMLElement>('[data-sheet="earphone"] [data-action="close-sheet"]')?.click();
      expect(layer()?.hidden).toBe(true);
      expect(root.querySelector('.settings-page')?.hasAttribute('inert')).toBe(false);
      expect(document.activeElement?.getAttribute('data-action')).toBe('open-earphone-guide');

      open();
      layer()?.querySelector<HTMLElement>('.sheet-backdrop')?.click();
      expect(layer()?.hidden).toBe(true);

      open();
      expect(app.handleBack()).toBe('handled');
      expect(layer()?.hidden).toBe(true);
      expect(root.querySelector<HTMLElement>('[data-view]')?.dataset.view).toBe('settings');
    });

    it('is closed when Settings opens again, and Settings takes no press behind it', () => {
      const app = renderApp(root);
      openSettings(root);
      root.querySelector<HTMLButtonElement>('[data-action="open-earphone-guide"]')?.click();
      root.querySelector<HTMLButtonElement>('[data-theme-option="dark"]')?.click();
      expect(root.querySelector('[data-theme-option="dark"]')?.getAttribute('aria-pressed')).toBe('false');

      app.navigate('home');
      openSettings(root);

      expect(layer()?.hidden).toBe(true);
    });
  });

  // Redesign §4 S11 정보 (2026-11-22): the open-source notices open in a sheet over Settings instead of leaving the
  // page, so the Android back button comes back to Settings.
  describe('the open-source notices sheet', () => {
    const layer = () => root.querySelector<HTMLElement>('[data-sheet-layer="notices"]');
    const link = () => root.querySelector<HTMLAnchorElement>('[data-third-party-notices]');
    /** Taps the notices link as a user would and returns whether the page was kept from following it. */
    const tapLink = (): boolean => {
      const tap = new MouseEvent('click', { bubbles: true, cancelable: true });
      link()?.dispatchEvent(tap);
      return tap.defaultPrevented;
    };

    it.each(LOCALES)('shows the notices file in a sheet without leaving the page in %s', async (locale) => {
      let finish: (text: string) => void = () => undefined;
      const loadThirdPartyNotices = vi.fn(() => new Promise<string | null>((resolve) => { finish = resolve; }));
      renderApp(root, { locale, languagePreference: locale, loadThirdPartyNotices });
      openSettings(root);
      expect(layer()?.hidden).toBe(true);

      expect(tapLink()).toBe(true);

      const copy = settingsDataCopy(locale);
      expect(layer()?.hidden).toBe(false);
      expect(layer()?.querySelector('h2')?.textContent).toBe(copy.noticesSheetTitle);
      expect(layer()?.querySelector('[data-notices-status]')?.textContent).toBe(copy.noticesLoading);
      finish('Vocal Drill third-party notices\n\nMIT License');
      await vi.waitFor(() => expect(layer()?.querySelector('[data-notices-text]')?.textContent)
        .toBe('Vocal Drill third-party notices\n\nMIT License'));
      expect(layer()?.querySelector('[data-notices-status]')).toBeNull();
      expect(loadThirdPartyNotices).toHaveBeenCalledTimes(1);
      expect(root.querySelector<HTMLElement>('[data-view]')?.dataset.view).toBe('settings');
    });

    it('shows the file as text, never as markup', async () => {
      renderApp(root, { loadThirdPartyNotices: async () => '<b data-injected>bold</b> & <script>x</script>' });
      openSettings(root);
      tapLink();

      await vi.waitFor(() => expect(layer()?.querySelector('[data-notices-text]')?.textContent)
        .toBe('<b data-injected>bold</b> & <script>x</script>'));
      expect(layer()?.querySelector('[data-injected]')).toBeNull();
      expect(layer()?.querySelector('script')).toBeNull();
    });

    it('closes by its close button, an outside tap and back, staying in Settings, which is inert while it is open', async () => {
      const app = renderApp(root, { loadThirdPartyNotices: async () => 'notices' });
      openSettings(root);

      tapLink();
      expect(root.querySelector('.settings-page')?.hasAttribute('inert')).toBe(true);
      expect(layer()?.contains(document.activeElement)).toBe(true);
      layer()?.querySelector<HTMLElement>('[data-sheet="notices"] [data-action="close-sheet"]')?.click();
      expect(layer()?.hidden).toBe(true);
      expect(root.querySelector('.settings-page')?.hasAttribute('inert')).toBe(false);
      expect(document.activeElement).toBe(link());

      tapLink();
      layer()?.querySelector<HTMLElement>('.sheet-backdrop')?.click();
      expect(layer()?.hidden).toBe(true);

      tapLink();
      expect(app.handleBack()).toBe('handled');
      expect(layer()?.hidden).toBe(true);
      expect(root.querySelector<HTMLElement>('[data-view]')?.dataset.view).toBe('settings');
      // With nothing open, back leaves Settings as before.
      expect(app.handleBack()).toBe('handled');
      expect(root.querySelector<HTMLElement>('[data-view]')?.dataset.view).not.toBe('settings');
    });

    it('says why when the file cannot be read and reads it again on retry, then keeps it for the run', async () => {
      const loadThirdPartyNotices = vi.fn<() => Promise<string | null>>()
        .mockResolvedValueOnce(null)
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValueOnce('notices text');
      renderApp(root, { locale: 'en', languagePreference: 'en', loadThirdPartyNotices });
      openSettings(root);
      const copy = settingsDataCopy('en');
      const retry = () => layer()?.querySelector<HTMLButtonElement>('[data-action="retry-third-party-notices"]');

      tapLink();
      await vi.waitFor(() => expect(layer()?.querySelector('[data-notices-status]')?.textContent).toBe(copy.noticesLoadFailed));
      expect(retry()?.textContent).toBe(copy.noticesRetryAction);
      expect(layer()?.querySelector('[data-notices-text]')).toBeNull();

      retry()?.click();
      await vi.waitFor(() => expect(loadThirdPartyNotices).toHaveBeenCalledTimes(2));
      await vi.waitFor(() => expect(retry()).not.toBeNull());

      retry()?.click();
      await vi.waitFor(() => expect(layer()?.querySelector('[data-notices-text]')?.textContent).toBe('notices text'));
      expect(retry()).toBeNull();

      layer()?.querySelector<HTMLElement>('[data-action="close-sheet"]')?.click();
      tapLink();
      expect(layer()?.querySelector('[data-notices-text]')?.textContent).toBe('notices text');
      expect(loadThirdPartyNotices).toHaveBeenCalledTimes(3);
    });

    it('is closed when Settings opens again, and Settings takes no press behind it', () => {
      const app = renderApp(root, { loadThirdPartyNotices: async () => 'notices' });
      openSettings(root);
      tapLink();
      root.querySelector<HTMLButtonElement>('[data-theme-option="dark"]')?.click();
      expect(root.querySelector('[data-theme-option="dark"]')?.getAttribute('aria-pressed')).toBe('false');

      app.navigate('home');
      openSettings(root);

      expect(layer()?.hidden).toBe(true);
    });
  });

  describe('the saved recordings count', () => {
    const count = () => root.querySelector('[data-saved-recordings-count]')?.textContent;

    it.each([
      ['en', 0, '0 recordings'],
      ['en', 1, '1 recording'],
      ['en', 2, '2 recordings'],
      ['es', 1, '1 grabación'],
      ['es', 3, '3 grabaciones'],
      ['ko', 2, '녹음·녹화 2개'],
      ['ja', 2, '録音・録画 2件'],
      ['zh-CN', 2, '2 条录音/录像'],
      ['zh-TW', 2, '2 筆錄音/錄影']
    ] as const)('counts the saved recordings in %s: %s', async (locale, total, expected) => {
      const recordings = Array.from({ length: total }, (_, index) => createSummary({ id: `recording-${index}` }));
      renderApp(root, { locale, languagePreference: locale, onListRecordings: async () => recordings });
      openSettings(root);

      await vi.waitFor(() => expect(count()).toBe(expected));
      expect(settingsGroupCopy(locale).recordingCount(total)).toBe(expected);
      expect(root.querySelectorAll('[data-saved-recording-id]')).toHaveLength(total);
    });

    it('shows no count of 0 when the list cannot be loaded, and the count once it loads again', async () => {
      const onListRecordings = vi.fn()
        .mockRejectedValueOnce(new Error('IndexedDB internal detail'))
        .mockResolvedValueOnce([createSummary()]);
      renderApp(root, { locale: 'en', languagePreference: 'en', onListRecordings });
      openSettings(root);

      await vi.waitFor(() => expect(root.querySelector('.settings-message')?.textContent).toBe(settingsDataCopy('en').recordingsLoadFailed));
      expect(count()).toBe(settingsGroupCopy('en').recordingCountUnknown);
      expect(count()).not.toContain('0');

      root.querySelector<HTMLButtonElement>('[data-action="open-library"]')?.click();
      openSettings(root);
      await vi.waitFor(() => expect(count()).toBe('1 recording'));
    });
  });
});
