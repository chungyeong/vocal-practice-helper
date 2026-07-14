import {
  LocalPracticeStore,
  type AppSettings,
  type LocalRecording,
  type PracticeTemplate,
  type RecordingDraft
} from '../../src/storage/local-store';

function createTemplate(overrides: Partial<PracticeTemplate> = {}): PracticeTemplate {
  return {
    id: 'song-template',
    name: '2절 어려운 구간',
    type: 'song',
    source: {
      name: 'practice.m4a',
      mimeType: 'audio/mp4',
      durationSec: 180,
      sizeBytes: 4_000,
      decodeStatus: 'ready',
      blobKey: 'song-template:source'
    },
    segment: { startSec: 40, endSec: 50, sourceDurationSec: 180 },
    semitoneShift: -2,
    loopCount: 3,
    restSeconds: 2,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  };
}

function createDraft(overrides: Partial<RecordingDraft> = {}): RecordingDraft {
  return {
    id: 'recording-1',
    templateId: 'song-template',
    mimeType: 'audio/webm;codecs=opus',
    hasVideo: false,
    width: null,
    height: null,
    frameRate: null,
    audioBitrate: 128_000,
    durationMs: 0,
    createdAt: 1,
    ...overrides
  };
}

describe('LocalPracticeStore', () => {
  let store: LocalPracticeStore;

  beforeEach(async () => {
    store = await LocalPracticeStore.open(`vocal-practice-test-${crypto.randomUUID()}`);
  });

  afterEach(async () => {
    await store.deleteDatabase();
  });

  it('keeps a source Blob in IndexedDB and reopens its template without network access', async () => {
    const template = createTemplate();
    const sourceBlob = new Blob(['local song bytes'], { type: 'audio/mp4' });

    await store.saveTemplate(template, sourceBlob);

    await expect(store.getTemplate(template.id)).resolves.toEqual(template);
    await expect(store.getSourceBlob(template.id)).resolves.toEqual(sourceBlob);
  });

  it('stores a local source as bytes and reconstructs it for playback', async () => {
    const template = createTemplate();
    const sourceBlob = new Blob(['webkit-safe source'], { type: 'audio/wav' });
    await store.saveTemplate(template, sourceBlob);

    const database = (store as unknown as { database: IDBDatabase }).database;
    const transaction = database.transaction('blobs', 'readonly');
    const entry = await new Promise<{ bytes?: ArrayBuffer; blob?: Blob; mimeType?: string }>((resolve, reject) => {
      const request = transaction.objectStore('blobs').get(template.source.blobKey!);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const restored = await store.getSourceBlob(template.id);

    expect(entry.blob).toBeUndefined();
    expect(entry.bytes).toBeInstanceOf(ArrayBuffer);
    expect(entry.mimeType).toBe('audio/wav');
    await expect(restored?.text()).resolves.toBe('webkit-safe source');
    expect(restored?.type).toBe('audio/wav');
  });

  it('reopens a legacy direct-Blob source entry', async () => {
    const template = createTemplate();
    const legacyBlob = new Blob(['legacy source'], { type: 'audio/mp4' });
    await store.saveTemplate(template);

    const database = (store as unknown as { database: IDBDatabase }).database;
    const transaction = database.transaction('blobs', 'readwrite');
    transaction.objectStore('blobs').put({ key: template.source.blobKey, blob: legacyBlob });
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });

    const restored = await store.getSourceBlob(template.id);

    await expect(restored?.text()).resolves.toBe('legacy source');
    expect(restored?.type).toBe('audio/mp4');
  });

  it('round-trips optional manual reference pitches while leaving legacy templates readable', async () => {
    const withReference = createTemplate({ referencePitches: [{ timeSec: 12.4, midi: 67 }] });
    const legacy = createTemplate({ id: 'legacy-template' });

    await store.saveTemplate(withReference);
    await store.saveTemplate(legacy);

    await expect(store.getTemplate(withReference.id)).resolves.toEqual(withReference);
    await expect(store.getTemplate(legacy.id)).resolves.toEqual(legacy);
  });

  it('keeps a settings-only template but marks playback as unavailable until the source is selected', async () => {
    const template = createTemplate({
      id: 'settings-only',
      source: { ...createTemplate().source, blobKey: null, decodeStatus: 'needs-selection' }
    });

    await store.saveTemplate(template);

    await expect(store.getTemplate(template.id)).resolves.toEqual(template);
    await expect(store.getSourceBlob(template.id)).resolves.toBeNull();
  });

  it('persists the local theme, language, and advertising-consent settings without a network request', async () => {
    const settings: AppSettings = { id: 'app-settings', theme: 'dark', language: 'zh-TW', adConsent: 'accepted', microphoneCalibrationCents: 12 };

    await store.saveAppSettings(settings);

    await expect(store.getAppSettings()).resolves.toEqual(settings);
  });

  it('defaults language and microphone calibration for existing local settings', async () => {
    await expect(store.getAppSettings()).resolves.toEqual({
      id: 'app-settings', theme: 'system', language: 'system', adConsent: 'unknown', microphoneCalibrationCents: 0
    });
  });

  it('lists templates newest first so a student can reopen local practice settings', async () => {
    await store.saveTemplate(createTemplate({ id: 'older', name: '낮은 음 연습', updatedAt: 10 }));
    await store.saveTemplate(createTemplate({ id: 'newer', name: '후렴 반복', updatedAt: 20 }));

    const templates = await store.listTemplates();

    expect(templates.map((template) => template.id)).toEqual(['newer', 'older']);
  });

  it('deletes a confirmed template together with its retained local source Blob', async () => {
    const template = createTemplate();
    const sourceBlob = new Blob(['local-song'], { type: 'audio/mp4' });
    await store.saveTemplate(template, sourceBlob);
    const deleteTemplate = (store as unknown as { deleteTemplate?: (templateId: string) => Promise<void> }).deleteTemplate;

    expect(typeof deleteTemplate).toBe('function');
    if (!deleteTemplate) {
      return;
    }

    await deleteTemplate.call(store, template.id);

    await expect(store.getTemplate(template.id)).resolves.toBeNull();
    await expect(store.getSourceBlob(template.id)).resolves.toBeNull();
  });

  it('persists local recording chunks and finalizes them into one local result', async () => {
    const draft = createDraft();

    await store.startRecordingDraft(draft);
    await store.appendRecordingChunk(draft.id, new Blob(['first-'], { type: 'audio/webm' }));
    await store.appendRecordingChunk(draft.id, new Blob(['second'], { type: 'audio/webm' }));
    const recording = await store.finalizeRecording(draft.id, 2_000);

    await expect(recording.blob.text()).resolves.toBe('first-second');
    expect(recording.isFinal).toBe(true);
    await expect(store.recoverRecording(draft.id)).resolves.toBeNull();
  });

  it('reopens and deletes a finalized local recording without sending it anywhere', async () => {
    const draft = createDraft({ id: 'saved-recording' });
    await store.startRecordingDraft(draft);
    await store.appendRecordingChunk(draft.id, new Blob(['local-result'], { type: 'audio/webm' }));
    await store.finalizeRecording(draft.id, 1_000);

    const reopened = await store.getRecording(draft.id);

    expect(reopened?.isFinal).toBe(true);
    await expect(reopened?.blob.text()).resolves.toBe('local-result');
    await store.deleteRecording(draft.id);
    await expect(store.getRecording(draft.id)).resolves.toBeNull();
  });

  it('recovers a playable partial result after an interrupted local recording', async () => {
    const draft = createDraft({ id: 'interrupted-recording' });

    await store.startRecordingDraft(draft);
    await store.appendRecordingChunk(draft.id, new Blob(['partial'], { type: 'audio/webm' }));

    const partial = await store.recoverRecording(draft.id);

    expect(partial?.isFinal).toBe(false);
    await expect(partial?.blob.text()).resolves.toBe('partial');
  });

  it('lists recoverable local recording drafts and discards them only after an explicit choice', async () => {
    const draft = createDraft({ id: 'recoverable-recording' });
    await store.startRecordingDraft(draft);
    await store.appendRecordingChunk(draft.id, new Blob(['partial'], { type: 'audio/webm' }));
    const recoveryStore = store as unknown as {
      listRecoverableRecordings?: () => Promise<LocalRecording[]>;
      discardRecordingDraft?: (recordingId: string) => Promise<void>;
    };

    expect(typeof recoveryStore.listRecoverableRecordings).toBe('function');
    expect(typeof recoveryStore.discardRecordingDraft).toBe('function');
    if (!recoveryStore.listRecoverableRecordings || !recoveryStore.discardRecordingDraft) {
      return;
    }

    await expect(recoveryStore.listRecoverableRecordings.call(store)).resolves.toEqual([
      expect.objectContaining({ id: draft.id, isFinal: false })
    ]);
    await recoveryStore.discardRecordingDraft.call(store, draft.id);
    await expect(store.recoverRecording(draft.id)).resolves.toBeNull();
  });
});
