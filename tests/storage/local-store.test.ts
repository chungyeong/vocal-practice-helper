import {
  FREE_TAKE,
  isDeleteDatabaseBlockedError,
  isRecordingNotFoundError,
  LocalPracticeStore,
  takeOf,
  type AppSettings,
  type LocalRecording,
  type PracticeTemplate,
  type RecordingDraft,
  type TakeInfo
} from '../../src/storage/local-store';
import type { ReferencePitchEvent } from '../../src/practice/reference-pitch';
import type { DetectedPitch } from '../../src/audio/pitch';
import type { SavedSection } from '../../src/domain/sections';
import { youtubeVideoName } from '../../src/i18n/catalog';
import { isYouTubeTemplate } from '../../src/storage/local-store';

// The store rejects an update of a missing template with an error of this name.
const isTemplateNotFoundError = (error: unknown): boolean => error instanceof Error && error.name === 'TemplateNotFoundError';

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

function openDatabaseWithin(databaseName: string, version: number, timeoutMs = 100): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, version);
    let settled = false;
    const timer = setTimeout(() => {
      settled = true;
      reject(new Error(`IndexedDB v${version} open timed out`));
    }, timeoutMs);

    request.addEventListener('success', () => {
      if (settled) {
        request.result.close();
        return;
      }
      settled = true;
      clearTimeout(timer);
      resolve(request.result);
    }, { once: true });
    request.addEventListener('error', () => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      reject(request.error ?? new Error(`IndexedDB v${version} open failed`));
    }, { once: true });
  });
}

function withTimeout<T>(promise: Promise<T>, message: string, timeoutMs = 100): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

async function deleteDatabaseWithin(databaseName: string, timeoutMs = 100): Promise<void> {
  const deletion = new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(databaseName);
    request.addEventListener('success', () => resolve(), { once: true });
    request.addEventListener('error', () => reject(request.error ?? new Error('IndexedDB cleanup failed')), {
      once: true
    });
  });
  await withTimeout(deletion, 'IndexedDB cleanup timed out', timeoutMs);
}

describe('LocalPracticeStore', () => {
  let store: LocalPracticeStore;
  let databaseName: string;

  beforeEach(async () => {
    databaseName = `vocal-practice-test-${crypto.randomUUID()}`;
    store = await LocalPracticeStore.open(databaseName);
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

  it('round-trips the slow-practice tempo rate with a saved template', async () => {
    const template = { ...createTemplate({ id: 'tempo-template' }), tempoRate: 0.75 };

    await store.saveTemplate(template);

    const loaded = await store.getTemplate(template.id);
    expect(loaded).toEqual(template);
    expect(loaded?.tempoRate).toBe(0.75);
  });

  it('loads a legacy template saved without tempoRate at the original tempo', async () => {
    // A raw record persisted before the tempoRate field existed. Written
    // directly so a future createTemplate default cannot mask the legacy shape.
    const legacyRecord = {
      id: 'legacy-tempo-template',
      name: '느린 연습 이전 템플릿',
      type: 'song',
      source: {
        name: 'practice.m4a',
        mimeType: 'audio/mp4',
        durationSec: 180,
        sizeBytes: 4_000,
        decodeStatus: 'ready',
        blobKey: null
      },
      segment: { startSec: 40, endSec: 50, sourceDurationSec: 180 },
      semitoneShift: -2,
      loopCount: 3,
      restSeconds: 2,
      createdAt: 1,
      updatedAt: 1
    };
    const database = (store as unknown as { database: IDBDatabase }).database;
    const transaction = database.transaction('templates', 'readwrite');
    transaction.objectStore('templates').put(legacyRecord);
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });

    const loaded = await store.getTemplate(legacyRecord.id);
    const listed = await store.listTemplates();

    expect(loaded?.tempoRate).toBe(1);
    expect(listed.find((template) => template.id === legacyRecord.id)?.tempoRate).toBe(1);
  });

  it('keeps a settings-only template but marks playback as unavailable until the source is selected', async () => {
    const template = createTemplate({
      id: 'settings-only',
      source: { name: 'practice.m4a', mimeType: 'audio/mp4', durationSec: 180, sizeBytes: 4_000, blobKey: null, decodeStatus: 'needs-selection' }
    });

    await store.saveTemplate(template);

    await expect(store.getTemplate(template.id)).resolves.toEqual(template);
    await expect(store.getSourceBlob(template.id)).resolves.toBeNull();
  });

  it('persists the local theme, language, and advertising-consent settings without a network request', async () => {
    const settings: AppSettings = { id: 'app-settings', theme: 'dark', language: 'zh-TW', adConsent: 'accepted', microphoneCalibrationCents: 12, noteNotation: 'korean', showReference: false, onboardingCompleted: true, practiceVisited: true, rangeTests: [{ comfortLow: 55, comfortHigh: 67, strainHigh: 69, measuredAt: 9 }], warmupProgram: { cap: { midi: 58, changedOn: '2026-11-18' }, history: [{ date: '2026-11-18', highestMidi: 60, finished: true }] } };

    await store.saveAppSettings(settings);

    await expect(store.getAppSettings()).resolves.toEqual(settings);
  });

  it('defaults language, microphone calibration, note notation, the reference display, onboarding and the practice visit for existing local settings', async () => {
    await expect(store.getAppSettings()).resolves.toEqual({
      id: 'app-settings', theme: 'system', language: 'system', adConsent: 'unknown', microphoneCalibrationCents: 0, noteNotation: 'both', showReference: true,
      onboardingCompleted: false, practiceVisited: false, rangeTests: [], warmupProgram: { cap: null, history: [] }
    });
  });

  // Redesign 2026-11 §6 R4: the safety cap and the records of the warm-up program are one field of the stored settings.
  it('reads the warm-up program as no cap and no records from settings stored before it, or holding garbage, and keeps what is valid', async () => {
    await store.saveAppSettings({ id: 'app-settings', theme: 'dark' } as unknown as AppSettings);
    await expect(store.getAppSettings()).resolves.toMatchObject({ warmupProgram: { cap: null, history: [] } });

    await store.saveAppSettings({ id: 'app-settings', warmupProgram: { cap: { midi: 'x' }, history: 7 } } as unknown as AppSettings);
    await expect(store.getAppSettings()).resolves.toMatchObject({ warmupProgram: { cap: null, history: [] } });

    const history = Array.from({ length: 35 }, (_, index) => ({ date: '2026-11-18', highestMidi: index, finished: true }));
    await store.saveAppSettings({ id: 'app-settings', warmupProgram: { cap: { midi: 58, changedOn: '2026-11-18' }, history: [...history, { date: 'bad' }] } } as unknown as AppSettings);
    const read = (await store.getAppSettings()).warmupProgram;
    expect(read.cap).toEqual({ midi: 58, changedOn: '2026-11-18' });
    expect(read.history).toHaveLength(30);
  });

  it('loses the cap and the records with all the local data', async () => {
    await store.saveAppSettings({ ...(await store.getAppSettings()), warmupProgram: { cap: { midi: 58, changedOn: '2026-11-18' }, history: [{ date: '2026-11-18', highestMidi: 60, finished: false }] } });
    await store.deleteDatabase();

    const reopened = await LocalPracticeStore.open(databaseName);
    await expect(reopened.getAppSettings()).resolves.toMatchObject({ warmupProgram: { cap: null, history: [] } });
    store = reopened;
  });

  // Redesign 2026-11 §4 R1-5: "onboarding finished" and "left Practice once" are app settings. An existing user's
  // settings stored before them read as not finished and not visited, so they see onboarding once.
  it('reads onboarding as not finished and Practice as not visited from settings stored before these fields', async () => {
    await store.saveAppSettings({
      id: 'app-settings', theme: 'dark', language: 'ko', adConsent: 'accepted', microphoneCalibrationCents: 0, noteNotation: 'both', showReference: true
    } as unknown as AppSettings);

    await expect(store.getAppSettings()).resolves.toMatchObject({ theme: 'dark', adConsent: 'accepted', onboardingCompleted: false, practiceVisited: false });
  });

  it('reads a non-boolean stored onboarding or practice visit as not finished and not visited', async () => {
    for (const stored of ['yes', 1, null, 'true'] as const) {
      await store.saveAppSettings({
        id: 'app-settings', theme: 'system', language: 'ko', adConsent: 'unknown', microphoneCalibrationCents: 0, noteNotation: 'both', showReference: true,
        onboardingCompleted: stored, practiceVisited: stored
      } as unknown as AppSettings);

      await expect(store.getAppSettings(), String(stored)).resolves.toMatchObject({ onboardingCompleted: false, practiceVisited: false });
    }
  });

  it('keeps a finished onboarding and a visited Practice apart', async () => {
    const base = { id: 'app-settings', theme: 'system', language: 'ko', adConsent: 'unknown', microphoneCalibrationCents: 0, noteNotation: 'both', showReference: true } as const;
    await store.saveAppSettings({ ...base, onboardingCompleted: true, practiceVisited: false, rangeTests: [], warmupProgram: { cap: null, history: [] } });
    await expect(store.getAppSettings()).resolves.toMatchObject({ onboardingCompleted: true, practiceVisited: false });

    await store.saveAppSettings({ ...base, onboardingCompleted: false, practiceVisited: true, rangeTests: [], warmupProgram: { cap: null, history: [] } });
    await expect(store.getAppSettings()).resolves.toMatchObject({ onboardingCompleted: false, practiceVisited: true });
  });

  // Redesign 2026-11 §5-2 and §5-1 (S4a): the notation and the reference display are app settings; settings
  // stored before them, or holding a value the app does not know, read as the defaults.
  it('reads an unknown stored note notation as both and a non-boolean reference display as shown', async () => {
    await store.saveAppSettings({
      id: 'app-settings', theme: 'dark', language: 'ko', adConsent: 'declined', microphoneCalibrationCents: 0,
      noteNotation: 'solfege', showReference: 'no'
    } as unknown as AppSettings);

    await expect(store.getAppSettings()).resolves.toMatchObject({ theme: 'dark', noteNotation: 'both', showReference: true });
  });

  it('keeps each stored note notation and a hidden reference display', async () => {
    for (const noteNotation of ['both', 'korean', 'scientific'] as const) {
      await store.saveAppSettings({
        id: 'app-settings', theme: 'system', language: 'ko', adConsent: 'unknown', microphoneCalibrationCents: 0, noteNotation, showReference: false,
        onboardingCompleted: true, practiceVisited: false, rangeTests: [], warmupProgram: { cap: null, history: [] }
      });

      await expect(store.getAppSettings()).resolves.toMatchObject({ noteNotation, showReference: false });
    }
  });

  it('lists templates newest first so a student can reopen local practice settings', async () => {
    await store.saveTemplate(createTemplate({ id: 'older', name: '낮은 음 연습', updatedAt: 10 }));
    await store.saveTemplate(createTemplate({ id: 'newer', name: '후렴 반복', updatedAt: 20 }));

    const templates = await store.listTemplates();

    expect(templates.map((template) => template.id)).toEqual(['newer', 'older']);
  });

  it('closes an open connection on versionchange so a higher database version can open', async () => {
    const upgradedDatabase = await openDatabaseWithin(databaseName, 4);

    expect(upgradedDatabase.version).toBe(4);
    upgradedDatabase.close();
  });

  it('rejects a blocked upgrade with actionable guidance and closes a late successful connection', async () => {
    const blockedDatabaseName = `vocal-practice-blocked-${crypto.randomUUID()}`;
    const blocker = await openDatabaseWithin(blockedDatabaseName, 1);
    const blockedOpen = LocalPracticeStore.open(blockedDatabaseName);

    try {
      await expect(withTimeout(
        blockedOpen,
        'blocked IndexedDB open remained pending'
      )).rejects.toThrow(/다른 탭.*(닫|종료).*다시 시도/);

      blocker.close();
      const nextUpgrade = await openDatabaseWithin(blockedDatabaseName, 4);
      expect(nextUpgrade.version).toBe(4);
      nextUpgrade.close();
    } finally {
      blocker.close();
      try {
        const unexpectedlyOpenedStore = await withTimeout(
          blockedOpen,
          'late blocked IndexedDB open did not settle'
        );
        await unexpectedlyOpenedStore.deleteDatabase();
      } catch {
        await deleteDatabaseWithin(blockedDatabaseName).catch(() => undefined);
      }
    }
  });

  it('rejects a blocked whole-database deletion with tab-closing guidance instead of waiting forever', async () => {
    const blockedDatabaseName = `vocal-practice-delete-blocked-${crypto.randomUUID()}`;
    const blockedStore = await LocalPracticeStore.open(blockedDatabaseName);
    // A raw connection without a versionchange auto-close handler simulates a
    // frozen background tab that cannot release the database.
    const blocker = await openDatabaseWithin(blockedDatabaseName, 3);

    try {
      const error: unknown = await withTimeout(
        blockedStore.deleteDatabase(),
        'blocked deleteDatabase remained pending'
      ).then(() => null, (reason: unknown) => reason);

      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toMatch(/다른 탭.*(닫|종료).*다시 시도/);
      expect(isDeleteDatabaseBlockedError(error)).toBe(true);
    } finally {
      blocker.close();
      await deleteDatabaseWithin(blockedDatabaseName).catch(() => undefined);
    }
  });

  it('serializes concurrent title and repeat updates without losing either field', async () => {
    const original = createTemplate();
    await store.saveTemplate(original);
    const fieldStore = store as unknown as {
      updateTemplateTitle: (id: string, name: string, updatedAt: number) => Promise<PracticeTemplate>;
      updateTemplateRepeatSettings: (
        id: string,
        settings: { loopCount: number; restSeconds: number },
        updatedAt: number
      ) => Promise<PracticeTemplate>;
    };

    expect(typeof fieldStore.updateTemplateTitle).toBe('function');
    expect(typeof fieldStore.updateTemplateRepeatSettings).toBe('function');

    const [titleResult, repeatResult] = await Promise.all([
      fieldStore.updateTemplateTitle(original.id, '새 제목', 2),
      fieldStore.updateTemplateRepeatSettings(original.id, { loopCount: 5, restSeconds: 4 }, 3)
    ]);

    expect(titleResult).toEqual({ ...original, name: '새 제목', updatedAt: 2 });
    expect(repeatResult).toEqual({
      ...original,
      name: '새 제목',
      loopCount: 5,
      restSeconds: 4,
      updatedAt: 3
    });
    await expect(store.getTemplate(original.id)).resolves.toEqual(repeatResult);
  });


  describe('practice range update in place (Practice range fine-tune 4)', () => {
    it('replaces only the range and update time in one transaction, keeping the id and creation time', async () => {
      await store.saveTemplate(createTemplate({ createdAt: 5, updatedAt: 5 }));

      const updated = await store.updateTemplateSegment('song-template', { startSec: 40.1, endSec: 49.9, sourceDurationSec: 180 }, 9);

      expect(updated).toEqual(createTemplate({ segment: { startSec: 40.1, endSec: 49.9, sourceDurationSec: 180 }, createdAt: 5, updatedAt: 9 }));
      await expect(store.getTemplate('song-template')).resolves.toEqual(updated);
      await expect(store.listTemplates()).resolves.toHaveLength(1);
    });

    it('stores no range for a move back to the whole source', async () => {
      await store.saveTemplate(createTemplate());

      const updated = await store.updateTemplateSegment('song-template', null, 2);

      expect(updated.segment).toBeNull();
      await expect(store.getTemplate('song-template')).resolves.toMatchObject({ segment: null, updatedAt: 2 });
    });

    it('sees a title saved just before it instead of overwriting it', async () => {
      await store.saveTemplate(createTemplate());

      const [, updated] = await Promise.all([
        store.updateTemplateTitle('song-template', 'Renamed elsewhere', 8),
        store.updateTemplateSegment('song-template', { startSec: 41, endSec: 50, sourceDurationSec: 180 }, 9)
      ]);

      expect(updated).toMatchObject({ name: 'Renamed elsewhere', segment: { startSec: 41, endSec: 50 } });
    });

    it('keeps a title saved in the same tick just after the range update started', async () => {
      await store.saveTemplate(createTemplate());

      const updating = store.updateTemplateSegment('song-template', { startSec: 41, endSec: 50, sourceDurationSec: 180 }, 9);
      const renaming = store.updateTemplateTitle('song-template', 'Renamed meanwhile', 10);
      await Promise.all([updating, renaming]);

      await expect(store.getTemplate('song-template')).resolves.toMatchObject({ name: 'Renamed meanwhile', segment: { startSec: 41, endSec: 50 } });
    });

    it('does not recreate a template deleted in the same tick just after the range update started', async () => {
      await store.saveTemplate(createTemplate());

      const updating = store.updateTemplateSegment('song-template', { startSec: 41, endSec: 50, sourceDurationSec: 180 }, 9);
      const deleting = store.deleteTemplate('song-template');
      await Promise.allSettled([updating, deleting]);

      await expect(store.getTemplate('song-template')).resolves.toBeNull();
      await expect(store.listTemplates()).resolves.toEqual([]);
    });

    it('rejects a range update of a template deleted just before it and does not recreate it', async () => {
      await store.saveTemplate(createTemplate());

      const [, update] = await Promise.allSettled([
        store.deleteTemplate('song-template'),
        store.updateTemplateSegment('song-template', { startSec: 41, endSec: 50, sourceDurationSec: 180 }, 9)
      ]);

      expect(update.status).toBe('rejected');
      expect(isTemplateNotFoundError(update.status === 'rejected' ? update.reason : null)).toBe(true);
      await expect(store.getTemplate('song-template')).resolves.toBeNull();
    });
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

  it('reopens a finalized recording with the pitch samples recorded for its review', async () => {
    const draft = createDraft({ id: 'reviewed-recording' });
    const samples = [
      { timestampMs: 0, frequencyHz: 261.63, note: 'C4', cents: 0, confidence: 0.9, voiced: true },
      { timestampMs: 100, frequencyHz: 0, note: '—', cents: 0, confidence: 0, voiced: false }
    ];
    await store.startRecordingDraft(draft);
    await store.appendRecordingChunk(draft.id, new Blob(['reviewed'], { type: 'audio/webm' }));
    await store.finalizeRecording(draft.id, 1_000, samples);

    const reopened = await store.getRecording(draft.id);

    expect(reopened?.pitchSamples).toEqual(samples.map((sample) => ({ ...sample, sourceTimeSec: null })));
    expect(reopened?.blob).toBeInstanceOf(Blob);
    expect(reopened?.blob.size).toBe('reviewed'.length);
  });

  it('reopens a finalized recording with each frame target unchanged, malformed ones included (Target-note feedback 1, 5)', async () => {
    const draft = createDraft({ id: 'targeted-recording' });
    const samples = [
      { timestampMs: 0, frequencyHz: 440, note: 'A4', cents: 3, confidence: 0.9, voiced: true, target: { midi: 69, kind: 'warmup' as const } },
      { timestampMs: 100, frequencyHz: 440, note: 'A4', cents: 3, confidence: 0.9, voiced: true, target: { midi: 71, kind: 'manual' as const } },
      { timestampMs: 200, frequencyHz: 440, note: 'A4', cents: 3, confidence: 0.9, voiced: true, target: null },
      { timestampMs: 300, frequencyHz: 440, note: 'A4', cents: 3, confidence: 0.9, voiced: true, target: { midi: Number.NaN, kind: 'warmup' as const } }
    ];
    await store.startRecordingDraft(draft);
    await store.appendRecordingChunk(draft.id, new Blob(['targeted'], { type: 'audio/webm' }));
    await store.finalizeRecording(draft.id, 1_000, samples);

    const reopened = await store.getRecording(draft.id);

    expect(reopened?.pitchSamples).toEqual(samples.map((sample) => ({ ...sample, sourceTimeSec: null })));
    expect(reopened?.pitchSamples[3].target?.midi).toBeNaN();
  });

  it('recovers a partial recording without pitch frames, so it has no targets to summarize (Target-note feedback 4)', async () => {
    const draft = createDraft({ id: 'partial-targeted' });
    await store.startRecordingDraft(draft);
    await store.appendRecordingChunk(draft.id, new Blob(['partial'], { type: 'audio/webm' }));

    const recovered = await store.recoverRecording(draft.id);

    expect(recovered?.isFinal).toBe(false);
    expect(recovered?.pitchSamples).toEqual([]);
  });

  it('reads no recording for an id it never held', async () => {
    await expect(store.getRecording('never-recorded')).resolves.toBeNull();
  });

  it('rejects deleting a recording id that does not exist instead of silently succeeding', async () => {
    await expect(store.deleteRecording('missing-recording')).rejects.toThrow(
      '삭제할 녹음을 찾을 수 없습니다'
    );
  });

  it('rejects deleting a missing recording with an error the app can tell apart from other failures', async () => {
    await expect(store.deleteRecording('missing-recording')).rejects.toSatisfy(isRecordingNotFoundError);
    expect(isRecordingNotFoundError(new Error('삭제할 녹음을 찾을 수 없습니다. 녹음 목록을 다시 확인해 주세요.'))).toBe(false);
  });

  it('recovers a playable partial result after an interrupted local recording', async () => {
    const draft = createDraft({ id: 'interrupted-recording' });

    await store.startRecordingDraft(draft);
    await store.appendRecordingChunk(draft.id, new Blob(['partial'], { type: 'audio/webm' }));

    const partial = await store.recoverRecording(draft.id);

    expect(partial?.isFinal).toBe(false);
    await expect(partial?.blob.text()).resolves.toBe('partial');
  });

  it('returns an empty saved-recording list before any recording is finalized', async () => {
    await expect(store.listRecordings()).resolves.toEqual([]);
  });

  it('lists finalized recording metadata newest first with template names and sizes, without blobs', async () => {
    await store.saveTemplate(createTemplate());
    const first = createDraft({ id: 'first-recording', createdAt: 10 });
    const second = createDraft({ id: 'second-recording', createdAt: 20, templateId: 'missing-template', hasVideo: true });
    await store.startRecordingDraft(first);
    await store.appendRecordingChunk(first.id, new Blob(['12345'], { type: 'audio/webm' }));
    await store.finalizeRecording(first.id, 1_000);
    await store.startRecordingDraft(second);
    await store.appendRecordingChunk(second.id, new Blob(['1234567890'], { type: 'video/webm' }));
    await store.finalizeRecording(second.id, 2_000);

    const summaries = await store.listRecordings();

    expect(summaries).toEqual([
      {
        id: 'second-recording',
        templateId: 'missing-template',
        templateName: null,
        hasVideo: true,
        durationMs: 2_000,
        sizeBytes: 10,
        createdAt: 20
      },
      {
        id: 'first-recording',
        templateId: 'song-template',
        templateName: '2절 어려운 구간',
        hasVideo: false,
        durationMs: 1_000,
        sizeBytes: 5,
        createdAt: 10
      }
    ]);
    expect(summaries.every((summary) => !('blob' in summary))).toBe(true);
  });

  it('excludes interrupted drafts from the saved-recording list and updates after a deletion', async () => {
    const finalized = createDraft({ id: 'finalized-recording', createdAt: 5 });
    const interrupted = createDraft({ id: 'interrupted-only', createdAt: 6 });
    await store.startRecordingDraft(finalized);
    await store.appendRecordingChunk(finalized.id, new Blob(['done'], { type: 'audio/webm' }));
    await store.finalizeRecording(finalized.id, 500);
    await store.startRecordingDraft(interrupted);
    await store.appendRecordingChunk(interrupted.id, new Blob(['partial'], { type: 'audio/webm' }));

    await expect(store.listRecordings()).resolves.toEqual([
      expect.objectContaining({ id: 'finalized-recording' })
    ]);

    await store.deleteRecording(finalized.id);

    await expect(store.listRecordings()).resolves.toEqual([]);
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

  describe('returned reference pitch order', () => {
    // Unsorted as stored: duplicate times, a gap, and non-finite times
    // (NaN and a negative infinity) that must stay after every finite time.
    const storedEvents: NonNullable<PracticeTemplate['referencePitches']> = [
      { timeSec: 5, midi: 64, origin: 'manual', confidence: 0.8 },
      { timeSec: Number.NaN, midi: 61 },
      { timeSec: 1, midi: 60 },
      { timeSec: Number.NEGATIVE_INFINITY, midi: 62 },
      { timeSec: 3, midi: null, origin: 'take' },
      { timeSec: 1, midi: 67 },
      { timeSec: 0.25, midi: 59 }
    ];
    const sortedEvents: NonNullable<PracticeTemplate['referencePitches']> = [
      { timeSec: 0.25, midi: 59 },
      { timeSec: 1, midi: 60 },
      { timeSec: 1, midi: 67 },
      { timeSec: 3, midi: null, origin: 'take' },
      { timeSec: 5, midi: 64, origin: 'manual', confidence: 0.8 },
      { timeSec: Number.NaN, midi: 61 },
      { timeSec: Number.NEGATIVE_INFINITY, midi: 62 }
    ];

    async function readStoredRecord(id: string): Promise<PracticeTemplate | undefined> {
      const database = (store as unknown as { database: IDBDatabase }).database;
      const transaction = database.transaction('templates', 'readonly');
      return new Promise((resolve, reject) => {
        const request = transaction.objectStore('templates').get(id);
        request.onsuccess = () => resolve(request.result as PracticeTemplate | undefined);
        request.onerror = () => reject(request.error);
      });
    }

    beforeEach(async () => {
      await store.saveTemplate(createTemplate({ id: 'unsorted-reference', referencePitches: storedEvents }));
    });

    it('returns reference events sorted by time from getTemplate without changing the stored record', async () => {
      const loaded = await store.getTemplate('unsorted-reference');

      expect(loaded?.referencePitches).toEqual(sortedEvents);
      expect((await readStoredRecord('unsorted-reference'))?.referencePitches).toEqual(storedEvents);
    });

    it('returns reference events sorted by time from listTemplates', async () => {
      const listed = await store.listTemplates();

      expect(listed.find((template) => template.id === 'unsorted-reference')?.referencePitches).toEqual(sortedEvents);
      expect((await readStoredRecord('unsorted-reference'))?.referencePitches).toEqual(storedEvents);
    });

    it('returns reference events sorted by time from updateTemplateTitle and keeps the stored order', async () => {
      const updated = await store.updateTemplateTitle('unsorted-reference', '새 제목', 2);

      expect(updated.referencePitches).toEqual(sortedEvents);
      expect(updated.name).toBe('새 제목');
      const stored = await readStoredRecord('unsorted-reference');
      expect(stored?.name).toBe('새 제목');
      expect(stored?.referencePitches).toEqual(storedEvents);
    });

    it('returns reference events sorted by time from updateTemplateRepeatSettings and keeps the stored order', async () => {
      const updated = await store.updateTemplateRepeatSettings('unsorted-reference', { loopCount: 6, restSeconds: 3 }, 2);

      expect(updated.referencePitches).toEqual(sortedEvents);
      expect(updated.loopCount).toBe(6);
      const stored = await readStoredRecord('unsorted-reference');
      expect(stored?.loopCount).toBe(6);
      expect(stored?.referencePitches).toEqual(storedEvents);
    });
  });

  // Redesign 2026-11 §4 "R1-4 구현 기준" 자동 기준 분석 제거: a stored `analysis` event is left out of every returned template,
  // while the stored record keeps it.
  describe('stored analysis reference events are not read', () => {
    const analysisAndManual: NonNullable<PracticeTemplate['referencePitches']> = [
      { timeSec: 4, midi: 64, origin: 'analysis', confidence: 0.8 },
      { timeSec: 1, midi: 60, origin: 'manual' },
      { timeSec: 3, midi: null, origin: 'analysis' },
      { timeSec: 6, midi: 67, origin: 'take' },
      { timeSec: 2, midi: 62, origin: 'manual' }
    ];
    const readable: NonNullable<PracticeTemplate['referencePitches']> = [
      { timeSec: 1, midi: 60, origin: 'manual' },
      { timeSec: 2, midi: 62, origin: 'manual' },
      { timeSec: 6, midi: 67, origin: 'take' }
    ];

    async function readStoredRecord(id: string): Promise<PracticeTemplate | undefined> {
      const database = (store as unknown as { database: IDBDatabase }).database;
      const transaction = database.transaction('templates', 'readonly');
      return new Promise((resolve, reject) => {
        const request = transaction.objectStore('templates').get(id);
        request.onsuccess = () => resolve(request.result as PracticeTemplate | undefined);
        request.onerror = () => reject(request.error);
      });
    }

    beforeEach(async () => {
      await store.saveTemplate(createTemplate({ id: 'mixed-reference', referencePitches: analysisAndManual }));
      await store.saveTemplate(createTemplate({
        id: 'analysis-only',
        referencePitches: [{ timeSec: 1, midi: 60, origin: 'analysis' }, { timeSec: 2, midi: null, origin: 'analysis' }]
      }));
    });

    it('returns only the manual and take events from getTemplate and keeps the analysis ones in the stored record', async () => {
      const loaded = await store.getTemplate('mixed-reference');

      expect(loaded?.referencePitches).toEqual(readable);
      expect((await readStoredRecord('mixed-reference'))?.referencePitches).toEqual(analysisAndManual);
    });

    it('returns only the manual and take events from listTemplates and keeps the analysis ones in the stored record', async () => {
      const listed = await store.listTemplates();

      expect(listed.find((template) => template.id === 'mixed-reference')?.referencePitches).toEqual(readable);
      expect((await readStoredRecord('mixed-reference'))?.referencePitches).toEqual(analysisAndManual);
    });

    it('returns a song that only had analysis events with no reference event, as a song without a reference', async () => {
      await expect(store.getTemplate('analysis-only')).resolves.toMatchObject({ referencePitches: [] });
      expect((await store.listTemplates()).find((template) => template.id === 'analysis-only')?.referencePitches).toEqual([]);
      expect((await readStoredRecord('analysis-only'))?.referencePitches).toHaveLength(2);
    });

    it('leaves them out of what a field save returns, without rewriting the stored events', async () => {
      const updated = await store.updateTemplateTitle('mixed-reference', '새 제목', 2);

      expect(updated.referencePitches).toEqual(readable);
      expect((await readStoredRecord('mixed-reference'))?.referencePitches).toEqual(analysisAndManual);
    });

    it('leaves them out of a saved take reference when the take is read', async () => {
      const draft = createDraft({ id: 'old-take' });
      await store.startRecordingDraft(draft);
      await store.appendRecordingChunk(draft.id, new Blob(['take'], { type: 'audio/webm' }));
      const take: TakeInfo = {
        mode: 'section',
        section: { startSec: 40, endSec: 50 },
        semitones: 0,
        tempoRate: 1,
        source: 'file',
        reference: [{ timeSec: 39, midi: 60, origin: 'analysis' }, { timeSec: 42, midi: 62, origin: 'manual' }],
        passStartAudioMs: null
      };
      await store.finalizeRecording(draft.id, 1_000, [], take);

      expect(takeOf({ take }).reference).toEqual([{ timeSec: 42, midi: 62, origin: 'manual' }]);
      await expect(store.getRecording('old-take')).resolves.toMatchObject({ take: { reference: [{ timeSec: 42, midi: 62, origin: 'manual' }] } });
    });
  });

  // Redesign 2026-11 §5-5 "R1-3 구현 기준" (저장된 구간) and local-vocal-practice-pwa.md "Local data model".
  describe('saved sections', () => {
    const chorus: SavedSection = { id: 'chorus', name: '후렴', startSec: 40, endSec: 50, memo: '−2키로 부르기' };
    const verse: SavedSection = { id: 'verse', name: '1절', startSec: 10, endSec: 20.5, memo: '' };

    async function putRawTemplate(record: Record<string, unknown>): Promise<void> {
      const database = (store as unknown as { database: IDBDatabase }).database;
      const transaction = database.transaction('templates', 'readwrite');
      transaction.objectStore('templates').put(record);
      await new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error);
      });
    }

    async function readStoredRecord(id: string): Promise<Record<string, unknown> | undefined> {
      const database = (store as unknown as { database: IDBDatabase }).database;
      const transaction = database.transaction('templates', 'readonly');
      return new Promise((resolve, reject) => {
        const request = transaction.objectStore('templates').get(id);
        request.onsuccess = () => resolve(request.result as Record<string, unknown> | undefined);
        request.onerror = () => reject(request.error);
      });
    }

    // A record saved before sections and before tempoRate, written directly so no default can mask its shape.
    function legacyRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
      return {
        id: 'legacy-song',
        name: '구간 이전 곡',
        type: 'song',
        source: { name: 'practice.m4a', mimeType: 'audio/mp4', durationSec: 180, sizeBytes: 4_000, decodeStatus: 'ready', blobKey: null },
        segment: { startSec: 40, endSec: 50, sourceDurationSec: 180 },
        semitoneShift: -2,
        loopCount: 3,
        restSeconds: 2,
        createdAt: 1,
        updatedAt: 1,
        ...overrides
      };
    }

    const twentyOne = Array.from({ length: 21 }, (_, index) => ({ ...chorus, id: `s${index + 1}`, name: `구간 ${index + 1}` }));

    it('round-trips a section list saved to a song, keeping its other fields, id and creation time', async () => {
      await store.saveTemplate(createTemplate({ createdAt: 5, updatedAt: 5 }));

      const updated = await store.updateTemplateSections('song-template', [chorus, verse], 9);

      expect(updated).toEqual({ ...createTemplate({ createdAt: 5 }), sections: [chorus, verse], updatedAt: 9 });
      await expect(store.getTemplate('song-template')).resolves.toEqual(updated);
      await expect(store.listTemplates()).resolves.toEqual([updated]);
    });

    it('replaces the whole list on each save, so an emptied list reads back empty', async () => {
      await store.saveTemplate(createTemplate());
      await store.updateTemplateSections('song-template', [chorus, verse], 2);

      await store.updateTemplateSections('song-template', [verse], 3);
      await expect(store.getTemplate('song-template')).resolves.toMatchObject({ sections: [verse], updatedAt: 3 });

      await store.updateTemplateSections('song-template', [], 4);
      await expect(store.getTemplate('song-template')).resolves.toMatchObject({ sections: [], updatedAt: 4 });
    });

    it('reads a song saved before sections as one without sections', async () => {
      await putRawTemplate(legacyRecord());

      const loaded = await store.getTemplate('legacy-song');

      expect(loaded?.sections ?? []).toEqual([]);
      expect(loaded).toEqual({ ...legacyRecord(), tempoRate: 1 });
    });

    it('drops malformed, duplicate and rule-breaking stored sections on read and clamps an end past the source', async () => {
      await putRawTemplate(legacyRecord({
        source: { name: 'practice.m4a', mimeType: 'audio/mp4', durationSec: 60.03, sizeBytes: 4_000, decodeStatus: 'ready', blobKey: null },
        sections: [
          chorus,
          { id: 'broken', name: '고음' },
          { ...verse, id: 'chorus', name: '중복' },
          { ...verse, id: 'past-end', startSec: 59, endSec: 61 },
          { ...verse, id: 'short-after-clamp', startSec: 59.6, endSec: 70 },
          verse
        ]
      }));

      const expected = [chorus, { ...verse, id: 'past-end', startSec: 59, endSec: 60.03 }, verse];
      await expect(store.getTemplate('legacy-song')).resolves.toMatchObject({ sections: expected });
      expect((await store.listTemplates())[0].sections).toEqual(expected);
    });

    it('reads a stored sections value that is not a list as no sections', async () => {
      await putRawTemplate(legacyRecord({ sections: { chorus } }));

      await expect(store.getTemplate('legacy-song')).resolves.toMatchObject({ sections: [] });
    });

    it('keeps only the first 20 sections, on read and on save', async () => {
      await putRawTemplate(legacyRecord({ sections: twentyOne }));

      const loaded = await store.getTemplate('legacy-song');
      expect(loaded?.sections).toHaveLength(20);
      expect(loaded?.sections?.[19].id).toBe('s20');

      const saved = await store.updateTemplateSections('legacy-song', twentyOne, 2);
      expect(saved.sections?.map((entry) => entry.id)).toEqual(twentyOne.slice(0, 20).map((entry) => entry.id));
      expect((await readStoredRecord('legacy-song'))?.sections).toHaveLength(20);
    });

    it('keeps exactly 20 sections', async () => {
      await store.saveTemplate(createTemplate());

      const saved = await store.updateTemplateSections('song-template', twentyOne.slice(0, 20), 2);

      expect(saved.sections).toEqual(twentyOne.slice(0, 20));
    });

    it('returns normalized sections and the original tempo from every update of a legacy record', async () => {
      await putRawTemplate(legacyRecord({ sections: [{ id: 'broken' }, ...twentyOne] }));
      const first20 = twentyOne.slice(0, 20);

      const results = [
        await store.updateTemplateTitle('legacy-song', '새 제목', 2),
        await store.updateTemplateRepeatSettings('legacy-song', { loopCount: 4, restSeconds: 1 }, 3),
        await store.updateTemplateSegment('legacy-song', { startSec: 41, endSec: 50, sourceDurationSec: 180 }, 4),
        await store.updateTemplatePlayback('legacy-song', { semitoneShift: 1 }, 5),
        await store.updateTemplateSections('legacy-song', [{ ...chorus, name: '  후렴  ' }], 6)
      ];

      for (const result of results.slice(0, 4)) {
        expect(result.sections).toEqual(first20);
        expect(result.tempoRate).toBe(1);
      }
      expect(results[4].sections).toEqual([chorus]);
      expect(results[4].tempoRate).toBe(1);
    });

    it('keeps the stored sections when the editor saves the song object without them', async () => {
      await store.saveTemplate(createTemplate());
      await store.updateTemplateSections('song-template', [chorus], 2);

      await store.saveTemplate(createTemplate({ name: '편집한 이름', segment: null, updatedAt: 3 }));

      await expect(store.getTemplate('song-template')).resolves.toEqual({
        ...createTemplate({ name: '편집한 이름', segment: null, updatedAt: 3 }),
        sections: [chorus]
      });
    });

    it('never changes the stored sections through a song save, even one carrying a different list', async () => {
      await store.saveTemplate(createTemplate());
      await store.updateTemplateSections('song-template', [chorus], 2);

      await store.saveTemplate(createTemplate({ sections: [verse], updatedAt: 3 }));

      await expect(store.getTemplate('song-template')).resolves.toMatchObject({ sections: [chorus], updatedAt: 3 });
    });

    it('stores a new song without sections', async () => {
      await store.saveTemplate(createTemplate({ sections: [chorus] }));

      expect((await store.getTemplate('song-template'))?.sections ?? []).toEqual([]);
      expect(await readStoredRecord('song-template')).not.toHaveProperty('sections');
    });

    it('keeps every field when range, section, key and tempo saves of one song interleave', async () => {
      await store.saveTemplate({ ...createTemplate(), tempoRate: 1 });

      const results = await Promise.all([
        store.updateTemplateSections('song-template', [chorus], 2),
        store.updateTemplateSegment('song-template', { startSec: 41, endSec: 50, sourceDurationSec: 180 }, 3),
        store.updateTemplatePlayback('song-template', { tempoRate: 0.75 }, 4),
        store.updateTemplateSections('song-template', [chorus, verse], 5),
        store.updateTemplatePlayback('song-template', { semitoneShift: 3 }, 6),
        store.updateTemplateTitle('song-template', '겹친 저장', 7)
      ]);

      const expected = {
        ...createTemplate(),
        name: '겹친 저장',
        segment: { startSec: 41, endSec: 50, sourceDurationSec: 180 },
        semitoneShift: 3,
        tempoRate: 0.75,
        sections: [chorus, verse],
        updatedAt: 7
      };
      expect(results[5]).toEqual(expected);
      await expect(store.getTemplate('song-template')).resolves.toEqual(expected);
    });

    it('writes only the section list and update time', async () => {
      await store.saveTemplate({ ...createTemplate({ createdAt: 5, updatedAt: 5 }), tempoRate: 0.8 });

      await store.updateTemplateSections('song-template', [chorus], 9);

      expect(await readStoredRecord('song-template')).toEqual({
        ...createTemplate({ createdAt: 5 }),
        tempoRate: 0.8,
        sections: [chorus],
        updatedAt: 9
      });
    });

    it('rejects a section save for a missing song without creating it', async () => {
      await expect(store.updateTemplateSections('missing-song', [chorus], 2)).rejects.toSatisfy(isTemplateNotFoundError);
      await expect(store.getTemplate('missing-song')).resolves.toBeNull();
    });

    it('rejects a section save for a song deleted just before it', async () => {
      await store.saveTemplate(createTemplate());

      const [, update] = await Promise.allSettled([
        store.deleteTemplate('song-template'),
        store.updateTemplateSections('song-template', [chorus], 2)
      ]);

      expect(update.status).toBe('rejected');
      await expect(store.getTemplate('song-template')).resolves.toBeNull();
    });

    it('rejects a section save for a warm-up and leaves it unchanged', async () => {
      const warmup = createTemplate({ id: 'warmup-template', type: 'warmup', segment: null });
      await store.saveTemplate(warmup);

      await expect(store.updateTemplateSections('warmup-template', [chorus], 2)).rejects.toThrow();
      await expect(store.getTemplate('warmup-template')).resolves.toEqual(warmup);
    });

    it('deletes the sections with their song', async () => {
      await store.saveTemplate(createTemplate());
      await store.updateTemplateSections('song-template', [chorus], 2);

      await store.deleteTemplate('song-template');

      expect(await readStoredRecord('song-template')).toBeUndefined();
    });
  });

  // Redesign 2026-11 §5-5 "R1-3 구현 기준" (키·속도 저장): key and tempo are saved apart.
  describe('playback update in place', () => {
    it('writes only the key, leaving the stored tempo and update time as given', async () => {
      await store.saveTemplate({ ...createTemplate({ createdAt: 5, updatedAt: 5 }), tempoRate: 0.75 });

      const updated = await store.updateTemplatePlayback('song-template', { semitoneShift: 4 }, 9);

      expect(updated).toEqual({ ...createTemplate({ createdAt: 5 }), tempoRate: 0.75, semitoneShift: 4, updatedAt: 9 });
      await expect(store.getTemplate('song-template')).resolves.toEqual(updated);
    });

    it('writes only the tempo, leaving the stored key', async () => {
      await store.saveTemplate({ ...createTemplate(), tempoRate: 1 });

      const updated = await store.updateTemplatePlayback('song-template', { tempoRate: 0.6 }, 2);

      expect(updated).toMatchObject({ semitoneShift: -2, tempoRate: 0.6, updatedAt: 2 });
    });

    it('treats an explicitly undefined field as not given', async () => {
      await store.saveTemplate({ ...createTemplate(), tempoRate: 0.9 });

      await store.updateTemplatePlayback('song-template', { semitoneShift: 1, tempoRate: undefined }, 2);

      await expect(store.getTemplate('song-template')).resolves.toMatchObject({ semitoneShift: 1, tempoRate: 0.9 });
    });

    it('writes both when both are given', async () => {
      await store.saveTemplate({ ...createTemplate(), tempoRate: 1 });

      await store.updateTemplatePlayback('song-template', { semitoneShift: 0, tempoRate: 0.5 }, 2);

      await expect(store.getTemplate('song-template')).resolves.toMatchObject({ semitoneShift: 0, tempoRate: 0.5 });
    });

    it('rejects a save that names neither the key nor the tempo, leaving the song unchanged', async () => {
      await store.saveTemplate(createTemplate());

      await expect(store.updateTemplatePlayback('song-template', {}, 2)).rejects.toThrow();
      await expect(store.getTemplate('song-template')).resolves.toEqual(createTemplate());
    });

    it('rejects a save for a missing song without creating it', async () => {
      await expect(store.updateTemplatePlayback('missing-song', { semitoneShift: 1 }, 2)).rejects.toSatisfy(isTemplateNotFoundError);
      await expect(store.getTemplate('missing-song')).resolves.toBeNull();
    });
  });

  // Redesign 2026-11 §5-5 "R1-3 구현 기준" (마지막 연습) and local-vocal-practice-pwa.md "Local data model".
  describe('last practice', () => {
    const defaultSettings: AppSettings = {
      id: 'app-settings', theme: 'system', language: 'system', adConsent: 'unknown', microphoneCalibrationCents: 0, noteNotation: 'both', showReference: true,
      onboardingCompleted: false, practiceVisited: false, rangeTests: [], warmupProgram: { cap: null, history: [] }
    };

    it('reads no last practice song before one is stored', async () => {
      await expect(store.getLastPracticeTemplateId()).resolves.toBeNull();
    });

    it('round-trips the last practice song and replaces it with the next one', async () => {
      await store.setLastPracticeTemplateId('song-a');
      await expect(store.getLastPracticeTemplateId()).resolves.toBe('song-a');

      await store.setLastPracticeTemplateId('song-b');
      await expect(store.getLastPracticeTemplateId()).resolves.toBe('song-b');
    });

    it('survives an app settings save', async () => {
      await store.setLastPracticeTemplateId('song-a');

      await store.saveAppSettings({ ...defaultSettings, theme: 'dark' });

      await expect(store.getLastPracticeTemplateId()).resolves.toBe('song-a');
    });

    it('does not show up in or change the app settings', async () => {
      const settings: AppSettings = { ...defaultSettings, theme: 'light', language: 'ko' };
      await store.saveAppSettings(settings);

      await store.setLastPracticeTemplateId('song-a');

      await expect(store.getAppSettings()).resolves.toEqual(settings);
    });

    it('reads a stored value that is not a song id as none', async () => {
      const database = (store as unknown as { database: IDBDatabase }).database;
      const transaction = database.transaction('appSettings', 'readwrite');
      transaction.objectStore('appSettings').put({ id: 'last-practice', templateId: 42 });
      await new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
      });

      await expect(store.getLastPracticeTemplateId()).resolves.toBeNull();
    });

    it('is cleared in the same transaction that deletes that song', async () => {
      await store.saveTemplate(createTemplate());
      await store.setLastPracticeTemplateId('song-template');

      // A read issued in the same tick runs after the deletion only if both live in one transaction.
      const deleting = store.deleteTemplate('song-template');
      const reading = store.getLastPracticeTemplateId();
      await deleting;

      await expect(reading).resolves.toBeNull();
      await expect(store.getLastPracticeTemplateId()).resolves.toBeNull();
      await expect(store.getTemplate('song-template')).resolves.toBeNull();
    });

    it('is kept when another song is deleted', async () => {
      await store.saveTemplate(createTemplate());
      await store.saveTemplate(createTemplate({ id: 'other-song' }));
      await store.setLastPracticeTemplateId('song-template');

      await store.deleteTemplate('other-song');

      await expect(store.getLastPracticeTemplateId()).resolves.toBe('song-template');
      await expect(store.getTemplate('other-song')).resolves.toBeNull();
    });
  });

  // Redesign 2026-11 §4 "R1-4 구현 기준" (최근 연습 시각, 자동 기준 분석, 목 풀기 시작, 그냥 불러 보기)
  // and local-vocal-practice-pwa.md "Local data model".
  describe('R1-4 field-only writes', () => {
    const chorus: SavedSection = { id: 'chorus', name: '후렴', startSec: 40, endSec: 50, memo: '' };
    const sortedEvents: NonNullable<PracticeTemplate['referencePitches']> = [
      { timeSec: 1, midi: 60, origin: 'manual' },
      { timeSec: 3, midi: null, origin: 'take' },
      { timeSec: 5, midi: 64, origin: 'manual', confidence: 0.8 }
    ];

    function createWarmup(overrides: Partial<PracticeTemplate> = {}): PracticeTemplate {
      return createTemplate({
        id: 'warmup-template',
        name: 'Scale',
        type: 'warmup',
        source: { name: 'app-generated-reference', mimeType: 'application/x-vocal-warmup', durationSec: 10, sizeBytes: 0, decodeStatus: 'ready', blobKey: null },
        segment: null,
        semitoneShift: 0,
        warmup: { kind: 'scale', root: 'C3', startNote: 'C3', highestNote: 'C4', stepDegrees: 2, direction: 'up-down', bpm: 80, passes: 3 },
        createdAt: 7,
        updatedAt: 7,
        ...overrides
      });
    }

    async function readStoredRecord(id: string): Promise<Record<string, unknown> | undefined> {
      const database = (store as unknown as { database: IDBDatabase }).database;
      const transaction = database.transaction('templates', 'readonly');
      return new Promise((resolve, reject) => {
        const request = transaction.objectStore('templates').get(id);
        request.onsuccess = () => resolve(request.result as Record<string, unknown> | undefined);
        request.onerror = () => reject(request.error);
      });
    }

    describe('waveform (redesign §5-5 파형, 2026-11-28)', () => {
      it('writes only the waveform of a file song, not the update time or any other field', async () => {
        await store.saveTemplate({ ...createTemplate({ createdAt: 5, updatedAt: 5, referencePitches: sortedEvents }), tempoRate: 0.8 });
        await store.updateTemplateLastPracticedAt('song-template', 50);

        const updated = await store.updateTemplateWaveformPeaks('song-template', [0.1, 1, 0.4]);

        const base = createTemplate({ createdAt: 5, updatedAt: 5, referencePitches: sortedEvents });
        const expected = { ...base, tempoRate: 0.8, lastPracticedAt: 50, source: { ...base.source, waveformPeaks: [0.1, 1, 0.4] } };
        expect(updated).toEqual(expected);
        expect(await readStoredRecord('song-template')).toEqual(expected);
      });

      it('rejects a missing template and a warm-up without writing', async () => {
        await expect(store.updateTemplateWaveformPeaks('missing-song', [1])).rejects.toSatisfy(isTemplateNotFoundError);
        await expect(store.getTemplate('missing-song')).resolves.toBeNull();
        await store.saveTemplate(createWarmup());
        await expect(store.updateTemplateWaveformPeaks('warmup-template', [1])).rejects.toSatisfy(isTemplateNotFoundError);
        expect(await readStoredRecord('warmup-template')).toEqual(createWarmup());
      });
    });

    describe('recent practice time', () => {
      it('writes only the recent practice time, not the update time or any other field', async () => {
        await store.saveTemplate({ ...createTemplate({ createdAt: 5, updatedAt: 5, referencePitches: sortedEvents }), tempoRate: 0.8 });
        await store.updateTemplateSections('song-template', [chorus], 6);

        const updated = await store.updateTemplateLastPracticedAt('song-template', 50);

        const expected = { ...createTemplate({ createdAt: 5, referencePitches: sortedEvents }), tempoRate: 0.8, sections: [chorus], updatedAt: 6, lastPracticedAt: 50 };
        expect(updated).toEqual(expected);
        expect(await readStoredRecord('song-template')).toEqual(expected);
      });

      it('replaces the time written before', async () => {
        await store.saveTemplate(createTemplate());
        await store.updateTemplateLastPracticedAt('song-template', 50);

        await store.updateTemplateLastPracticedAt('song-template', 80);

        await expect(store.getTemplate('song-template')).resolves.toMatchObject({ lastPracticedAt: 80, updatedAt: 1 });
      });

      it('writes the time of a warm-up too', async () => {
        await store.saveTemplate(createWarmup());

        await expect(store.updateTemplateLastPracticedAt('warmup-template', 50)).resolves.toEqual({ ...createWarmup(), lastPracticedAt: 50 });
        await expect(store.getTemplate('warmup-template')).resolves.toEqual({ ...createWarmup(), lastPracticedAt: 50 });
      });

      it('rejects a missing template without creating it', async () => {
        await expect(store.updateTemplateLastPracticedAt('missing-song', 50)).rejects.toSatisfy(isTemplateNotFoundError);
        await expect(store.getTemplate('missing-song')).resolves.toBeNull();
      });

      it('rejects a template deleted just before it without recreating it', async () => {
        await store.saveTemplate(createTemplate());

        const [, update] = await Promise.allSettled([
          store.deleteTemplate('song-template'),
          store.updateTemplateLastPracticedAt('song-template', 50)
        ]);

        expect(update.status === 'rejected' && isTemplateNotFoundError(update.reason)).toBe(true);
        await expect(store.getTemplate('song-template')).resolves.toBeNull();
      });

      it('is kept by a song save that carries no time or a different one', async () => {
        await store.saveTemplate(createTemplate());
        await store.updateTemplateLastPracticedAt('song-template', 50);

        await store.saveTemplate(createTemplate({ name: '편집한 이름', updatedAt: 3 }));
        await expect(store.getTemplate('song-template')).resolves.toEqual({ ...createTemplate({ name: '편집한 이름', updatedAt: 3 }), lastPracticedAt: 50 });

        await store.saveTemplate(createTemplate({ lastPracticedAt: 10, updatedAt: 4 }));
        await expect(store.getTemplate('song-template')).resolves.toMatchObject({ lastPracticedAt: 50, updatedAt: 4 });
      });

      it('is not written by the save that creates a template', async () => {
        await store.saveTemplate(createTemplate({ lastPracticedAt: 10 }));

        expect(await readStoredRecord('song-template')).not.toHaveProperty('lastPracticedAt');
      });

    });

    describe('guide reference of a take in a section (redesign §6 R3-5)', () => {
      const section = { startSec: 10, endSec: 20 };
      const guide: ReferencePitchEvent[] = [
        { timeSec: 10, midi: null, origin: 'take' },
        { timeSec: 11, midi: 60, origin: 'take' },
        { timeSec: 12, midi: null, origin: 'take' }
      ];
      const manualBefore: ReferencePitchEvent = { timeSec: 5, midi: 70, origin: 'manual' };
      const atB: ReferencePitchEvent = { timeSec: 20, midi: 64, origin: 'manual' };
      const farAfter: ReferencePitchEvent = { timeSec: 300, midi: 66, origin: 'analysis' };

      it('replaces the events from A to before B and keeps the others as stored, whatever the stored length of the song', async () => {
        await store.saveTemplate(createTemplate({
          referencePitches: [manualBefore, { timeSec: 10, midi: 61, origin: 'manual' }, { timeSec: 15, midi: 62, origin: 'analysis' }, atB, farAfter]
        }));

        const updated = await store.replaceTemplateReferenceInSection('song-template', section, guide, 9);

        // The record keeps the automatic event outside the section; what the store returns leaves it out.
        expect(updated).toMatchObject({ referencePitches: [manualBefore, ...guide, atB], updatedAt: 9 });
        expect(await readStoredRecord('song-template')).toMatchObject({ referencePitches: [manualBefore, ...guide, atB, farAfter], updatedAt: 9 });
      });

      it('writes nothing at B when the reference there did not change, keeps every other field and works for a song with no reference yet', async () => {
        await store.saveTemplate({ ...createTemplate({ createdAt: 5, updatedAt: 5 }), tempoRate: 0.8 });

        const updated = await store.replaceTemplateReferenceInSection('song-template', section, guide, 9);

        expect(updated.referencePitches).toEqual(guide);
        expect(updated).toMatchObject({ ...createTemplate({ createdAt: 5 }), tempoRate: 0.8, updatedAt: 9 });
      });

      it('keeps the reference of the song when a take of it is deleted, and removes it with the song', async () => {
        await store.saveTemplate(createTemplate());
        await store.replaceTemplateReferenceInSection('song-template', section, guide, 9);
        const draft = createDraft({ id: 'take-of-song' });
        await store.startRecordingDraft(draft);
        await store.appendRecordingChunk(draft.id, new Blob(['take'], { type: 'audio/webm' }));
        await store.finalizeRecording(draft.id, 1_000);

        await store.deleteRecording(draft.id);

        expect((await store.getTemplate('song-template'))?.referencePitches).toEqual(guide);
        await store.deleteTemplate('song-template');
        await expect(store.getTemplate('song-template')).resolves.toBeNull();
        expect(await readStoredRecord('song-template')).toBeUndefined();
      });

      it('rejects a missing song and a warm-up without creating or changing anything', async () => {
        await expect(store.replaceTemplateReferenceInSection('missing-song', section, guide, 2)).rejects.toSatisfy(isTemplateNotFoundError);
        await expect(store.getTemplate('missing-song')).resolves.toBeNull();
        await store.saveTemplate(createWarmup());
        await expect(store.replaceTemplateReferenceInSection('warmup-template', section, guide, 2)).rejects.toSatisfy(isTemplateNotFoundError);
        await expect(store.removeTemplateReferenceOrigin('warmup-template', section, 'take', 2)).rejects.toSatisfy(isTemplateNotFoundError);
        await expect(store.getTemplate('warmup-template')).resolves.toEqual(createWarmup());
      });

      it('loses nothing when two sections are saved at once with a section list save in between', async () => {
        await store.saveTemplate(createTemplate({ referencePitches: [manualBefore] }));
        const other = { startSec: 30, endSec: 40 };
        const otherGuide: ReferencePitchEvent[] = [{ timeSec: 31, midi: 62, origin: 'take' }, { timeSec: 33, midi: null, origin: 'take' }];

        await Promise.all([
          store.replaceTemplateReferenceInSection('song-template', section, guide, 3),
          store.updateTemplateSections('song-template', [chorus], 4),
          store.replaceTemplateReferenceInSection('song-template', other, otherGuide, 5)
        ]);

        const stored = await readStoredRecord('song-template');
        expect(stored).toMatchObject({ sections: [chorus], updatedAt: 5 });
        expect((stored as { referencePitches: ReferencePitchEvent[] }).referencePitches.map((event) => event.timeSec)).toEqual([5, 10, 11, 12, 20, 31, 33, 40]);
      });

      it('removes only the events of one origin from A to before B', async () => {
        await store.saveTemplate(createTemplate({
          referencePitches: [{ timeSec: 9, midi: 60, origin: 'take' }, ...guide, { timeSec: 14, midi: 63, origin: 'manual' }, { timeSec: 16, midi: 64, origin: 'analysis' }, { timeSec: 20, midi: 65, origin: 'take' }]
        }));

        const updated = await store.removeTemplateReferenceOrigin('song-template', section, 'take', 8);

        expect(updated.referencePitches).toEqual([
          { timeSec: 9, midi: 60, origin: 'take' }, { timeSec: 10, midi: null, origin: 'take' }, { timeSec: 14, midi: 63, origin: 'manual' }, { timeSec: 20, midi: 65, origin: 'take' }
        ]);
        expect((await readStoredRecord('song-template'))?.referencePitches).toContainEqual({ timeSec: 16, midi: 64, origin: 'analysis' });
        expect(updated.updatedAt).toBe(8);
      });
    });

    it('keeps every field when the recent practice time saves interleave with range, section, key, repeat and title saves', async () => {
      await store.saveTemplate({ ...createTemplate({ referencePitches: sortedEvents }), tempoRate: 1 });

      const results = await Promise.all([
        store.updateTemplateLastPracticedAt('song-template', 100),
        store.updateTemplateSegment('song-template', { startSec: 41, endSec: 50, sourceDurationSec: 180 }, 2),
        store.updateTemplateSections('song-template', [chorus], 4),
        store.updateTemplatePlayback('song-template', { semitoneShift: 3 }, 5),
        store.updateTemplateRepeatSettings('song-template', { loopCount: 5, restSeconds: 1 }, 6),
        store.updateTemplateLastPracticedAt('song-template', 200),
        store.updateTemplateTitle('song-template', '겹친 저장', 7)
      ]);

      const expected = {
        ...createTemplate(),
        name: '겹친 저장',
        segment: { startSec: 41, endSec: 50, sourceDurationSec: 180 },
        semitoneShift: 3,
        tempoRate: 1,
        loopCount: 5,
        restSeconds: 1,
        sections: [chorus],
        referencePitches: sortedEvents,
        lastPracticedAt: 200,
        updatedAt: 7
      };
      expect(results[6]).toEqual(expected);
      await expect(store.getTemplate('song-template')).resolves.toEqual(expected);
    });

    describe('ensure a template exists', () => {
      it('creates a missing template and returns the stored record', async () => {
        const warmup = createWarmup();

        const ensured = await store.ensureTemplate(warmup);

        expect(ensured).toEqual(warmup);
        await expect(store.getTemplate('warmup-template')).resolves.toEqual(ensured);
      });

      it('returns the stored record of an existing template and never overwrites it', async () => {
        await store.saveTemplate(createWarmup({ name: 'Stored', loopCount: 5 }));
        await store.updateTemplateLastPracticedAt('warmup-template', 50);
        const before = await readStoredRecord('warmup-template');

        const ensured = await store.ensureTemplate(createWarmup({ name: 'Given', loopCount: 3, updatedAt: 99 }));

        expect(ensured).toEqual({ ...createWarmup({ name: 'Stored', loopCount: 5 }), lastPracticedAt: 50 });
        expect(await readStoredRecord('warmup-template')).toEqual(before);
      });

      it('creates one record when called twice at once, and the second call keeps a time written in between', async () => {
        const warmup = createWarmup();

        const [first, written, second] = await Promise.all([
          store.ensureTemplate(warmup),
          store.updateTemplateLastPracticedAt('warmup-template', 50),
          store.ensureTemplate({ ...warmup, name: 'Second' })
        ]);

        expect(first).toEqual(warmup);
        expect(written).toEqual({ ...warmup, lastPracticedAt: 50 });
        expect(second).toEqual({ ...warmup, lastPracticedAt: 50 });
        await expect(store.listTemplates()).resolves.toEqual([{ ...warmup, lastPracticedAt: 50 }]);
      });
    });

    describe('recordings without a song', () => {
      it('round-trips a take without a song through recovery, saving, listing and deletion', async () => {
        const draft = createDraft({ id: 'free-sing', templateId: null });
        await store.startRecordingDraft(draft);
        await store.appendRecordingChunk(draft.id, new Blob(['free'], { type: 'audio/webm' }));

        await expect(store.recoverRecording(draft.id)).resolves.toMatchObject({ templateId: null, isFinal: false });
        await store.finalizeRecording(draft.id, 1_000);

        await expect(store.getRecording(draft.id)).resolves.toMatchObject({ templateId: null, isFinal: true });
        await expect(store.listRecordings()).resolves.toEqual([
          { id: 'free-sing', templateId: null, templateName: null, hasVideo: false, durationMs: 1_000, sizeBytes: 4, createdAt: 1 }
        ]);

        await store.deleteRecording(draft.id);
        await expect(store.listRecordings()).resolves.toEqual([]);
      });

      it('tells a take without a song from a take of a deleted song in the summaries', async () => {
        await store.saveTemplate(createTemplate());
        const drafts = [
          createDraft({ id: 'of-song', templateId: 'song-template', createdAt: 30 }),
          createDraft({ id: 'of-deleted-song', templateId: 'deleted-song', createdAt: 20 }),
          createDraft({ id: 'without-song', templateId: null, createdAt: 10 })
        ];
        for (const draft of drafts) {
          await store.startRecordingDraft(draft);
          await store.appendRecordingChunk(draft.id, new Blob(['take'], { type: 'audio/webm' }));
          await store.finalizeRecording(draft.id, 500);
        }

        const summaries = await store.listRecordings();

        expect(summaries.map(({ id, templateId, templateName }) => ({ id, templateId, templateName }))).toEqual([
          { id: 'of-song', templateId: 'song-template', templateName: '2절 어려운 구간' },
          { id: 'of-deleted-song', templateId: 'deleted-song', templateName: null },
          { id: 'without-song', templateId: null, templateName: null }
        ]);
      });
    });
  });
  describe('YouTube songs (redesign §7 R2-1)', () => {
    const VIDEO_ID = 'dQw4w9WgXcQ';

    function createYouTubeSong(overrides: Partial<PracticeTemplate> = {}): PracticeTemplate {
      return createTemplate({
        id: 'youtube-song',
        name: youtubeVideoName('ko'),
        source: { kind: 'youtube', videoId: VIDEO_ID, title: '', durationSec: 0, blobKey: null },
        segment: null,
        semitoneShift: 0,
        tempoRate: 1,
        createdAt: 3,
        updatedAt: 3,
        ...overrides
      });
    }

    it('keeps a YouTube song with only its video id, title and length, and no source Blob', async () => {
      const song = createYouTubeSong({ source: { kind: 'youtube', videoId: VIDEO_ID, title: 'A title', durationSec: 212.5, blobKey: null } });

      await store.saveTemplate(song);

      await expect(store.getTemplate(song.id)).resolves.toEqual(song);
      await expect(store.listTemplates()).resolves.toEqual([song]);
      await expect(store.getSourceBlob(song.id)).resolves.toBeNull();
      expect(isYouTubeTemplate(song)).toBe(true);
    });

    it('reads a song saved before YouTube songs as a file song, as it was stored', async () => {
      const legacy = createTemplate();
      expect('kind' in legacy.source).toBe(false);
      await store.saveTemplate(legacy, new Blob(['bytes'], { type: 'audio/mp4' }));

      const read = await store.getTemplate(legacy.id);

      expect(read).toEqual(legacy);
      expect(read && isYouTubeTemplate(read)).toBe(false);
    });

    it('deletes a YouTube song, which has no Blob, and clears it as the last practice song', async () => {
      await store.saveTemplate(createYouTubeSong());
      await store.setLastPracticeTemplateId('youtube-song');

      await store.deleteTemplate('youtube-song');

      await expect(store.getTemplate('youtube-song')).resolves.toBeNull();
      await expect(store.getLastPracticeTemplateId()).resolves.toBeNull();
    });

    describe('adding a song for a video', () => {
      it('creates the song once and opens the existing one for the same video id', async () => {
        const first = await store.ensureYouTubeTemplate(createYouTubeSong({ id: 'first' }));
        const again = await store.ensureYouTubeTemplate(createYouTubeSong({ id: 'second', name: 'other' }));

        expect(first).toEqual({ template: createYouTubeSong({ id: 'first' }), created: true });
        expect(again).toEqual({ template: createYouTubeSong({ id: 'first' }), created: false });
        await expect(store.listTemplates()).resolves.toHaveLength(1);
      });

      it('makes one song of two adds of the same video asked at once', async () => {
        const [left, right] = await Promise.all([
          store.ensureYouTubeTemplate(createYouTubeSong({ id: 'left' })),
          store.ensureYouTubeTemplate(createYouTubeSong({ id: 'right' }))
        ]);

        expect([left.created, right.created].filter(Boolean)).toHaveLength(1);
        expect(left.template.id).toBe(right.template.id);
        await expect(store.listTemplates()).resolves.toHaveLength(1);
      });

      it('makes a new song for another video, and is not fooled by a file song', async () => {
        await store.saveTemplate(createTemplate({ id: 'file-song' }), new Blob(['bytes']));
        await store.ensureYouTubeTemplate(createYouTubeSong({ id: 'a' }));

        const other = await store.ensureYouTubeTemplate(createYouTubeSong({ id: 'b', source: { kind: 'youtube', videoId: 'AAAAAAAAAAA', title: '', durationSec: 0, blobKey: null } }));

        expect(other.created).toBe(true);
        await expect(store.listTemplates()).resolves.toHaveLength(3);
      });

      it('refuses a template that is no YouTube song', async () => {
        await expect(store.ensureYouTubeTemplate(createTemplate())).rejects.toThrow();
        await expect(store.listTemplates()).resolves.toEqual([]);
      });
    });

    describe('the length and title the player and oEmbed tell', () => {
      it('saves the first length above 0 and nothing else of the song', async () => {
        await store.saveTemplate(createYouTubeSong({ semitoneShift: 0, tempoRate: 0.75, loopCount: 5, updatedAt: 9 }));

        const updated = await store.updateYouTubeSource('youtube-song', { durationSec: 201.3 });

        expect(updated).toEqual(createYouTubeSong({
          tempoRate: 0.75,
          loopCount: 5,
          updatedAt: 9,
          source: { kind: 'youtube', videoId: VIDEO_ID, title: '', durationSec: 201.3, blobKey: null }
        }));
        await expect(store.getTemplate('youtube-song')).resolves.toEqual(updated);
      });

      it('keeps a length already saved, and ignores a length of 0 or one that is not finite', async () => {
        await store.saveTemplate(createYouTubeSong());
        await store.updateYouTubeSource('youtube-song', { durationSec: 0 });
        await store.updateYouTubeSource('youtube-song', { durationSec: Number.NaN });
        await expect(store.getTemplate('youtube-song')).resolves.toMatchObject({ source: { durationSec: 0 } });

        await store.updateYouTubeSource('youtube-song', { durationSec: 180 });
        await store.updateYouTubeSource('youtube-song', { durationSec: 181 });

        await expect(store.getTemplate('youtube-song')).resolves.toMatchObject({ source: { durationSec: 180 } });
      });

      it('saves a title once, and names a song still called "YouTube video" in any language after it', async () => {
        for (const locale of ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const) {
          await store.saveTemplate(createYouTubeSong({ name: youtubeVideoName(locale) }));

          await store.updateYouTubeSource('youtube-song', { title: '  아이유 - 좋은 날  ' });

          await expect(store.getTemplate('youtube-song'), locale).resolves.toMatchObject({ name: '아이유 - 좋은 날', source: { title: '아이유 - 좋은 날' } });
        }
        await store.updateYouTubeSource('youtube-song', { title: 'Another title' });
        await expect(store.getTemplate('youtube-song')).resolves.toMatchObject({ name: '아이유 - 좋은 날', source: { title: '아이유 - 좋은 날' } });
      });

      it('never overwrites a name the student gave, and cuts a name from a long title to 80 code points', async () => {
        await store.saveTemplate(createYouTubeSong({ name: 'My own name' }));
        await store.updateYouTubeSource('youtube-song', { title: 'Title' });
        await expect(store.getTemplate('youtube-song')).resolves.toMatchObject({ name: 'My own name', source: { title: 'Title' } });

        const long = 'x'.repeat(90);
        await store.saveTemplate(createYouTubeSong({ id: 'long', source: { kind: 'youtube', videoId: 'AAAAAAAAAAA', title: '', durationSec: 0, blobKey: null } }));
        await store.updateYouTubeSource('long', { title: long });
        await expect(store.getTemplate('long')).resolves.toMatchObject({ name: 'x'.repeat(80), source: { title: long } });
      });

      it('ignores an empty title', async () => {
        await store.saveTemplate(createYouTubeSong());
        await store.updateYouTubeSource('youtube-song', { title: '   ' });
        await expect(store.getTemplate('youtube-song')).resolves.toEqual(createYouTubeSong());
      });

      it('refuses a missing song and a file song', async () => {
        await store.saveTemplate(createTemplate());
        await expect(store.updateYouTubeSource('missing', { durationSec: 3 })).rejects.toSatisfy(isTemplateNotFoundError);
        await expect(store.updateYouTubeSource('song-template', { durationSec: 3 })).rejects.toSatisfy(isTemplateNotFoundError);
        await expect(store.getTemplate('song-template')).resolves.toEqual(createTemplate());
      });

      // Redesign §7 R2-1 (2026-11-28): a video the player cannot play is marked on its song; the mark is its own field.
      describe('the unplayable mark', () => {
        it.each(['removed', 'blocked'] as const)('stores %s on the song and nothing else of it', async (reason) => {
          await store.saveTemplate(createYouTubeSong({ tempoRate: 0.75, loopCount: 5, updatedAt: 9 }));

          const updated = await store.updateYouTubeUnplayable('youtube-song', reason);

          expect(updated).toEqual(createYouTubeSong({
            tempoRate: 0.75,
            loopCount: 5,
            updatedAt: 9,
            source: { kind: 'youtube', videoId: VIDEO_ID, title: '', durationSec: 0, blobKey: null, unplayable: reason }
          }));
          await expect(store.getTemplate('youtube-song')).resolves.toEqual(updated);
        });

        it('clears the mark with null, leaving the song as it was before the mark', async () => {
          await store.saveTemplate(createYouTubeSong());
          await store.updateYouTubeUnplayable('youtube-song', 'blocked');

          const cleared = await store.updateYouTubeUnplayable('youtube-song', null);

          expect(cleared).toEqual(createYouTubeSong());
          expect('unplayable' in cleared.source).toBe(false);
          await expect(store.getTemplate('youtube-song')).resolves.toEqual(createYouTubeSong());
        });

        it('reads a song stored without the field as playable and keeps the other fields of the source when marking', async () => {
          await store.saveTemplate(createYouTubeSong({ source: { kind: 'youtube', videoId: VIDEO_ID, title: 'Title', durationSec: 200, blobKey: null } }));

          await store.updateYouTubeUnplayable('youtube-song', 'removed');

          await expect(store.getTemplate('youtube-song')).resolves.toMatchObject({ source: { title: 'Title', durationSec: 200, unplayable: 'removed' } });
        });

        it('keeps a section, tempo and name save racing the mark, whichever comes first', async () => {
          await store.saveTemplate(createYouTubeSong());

          await Promise.all([
            store.updateTemplatePlayback('youtube-song', { tempoRate: 0.5 }, 11),
            store.updateYouTubeUnplayable('youtube-song', 'blocked'),
            store.updateTemplateTitle('youtube-song', 'Renamed', 12)
          ]);

          await expect(store.getTemplate('youtube-song')).resolves.toMatchObject({ name: 'Renamed', tempoRate: 0.5, source: { unplayable: 'blocked' } });
        });

        it('refuses a missing song and a song that is no YouTube song, and changes nothing', async () => {
          await store.saveTemplate(createTemplate());
          await expect(store.updateYouTubeUnplayable('missing', 'blocked')).rejects.toSatisfy(isTemplateNotFoundError);
          await expect(store.updateYouTubeUnplayable('song-template', 'blocked')).rejects.toSatisfy(isTemplateNotFoundError);
          await expect(store.getTemplate('song-template')).resolves.toEqual(createTemplate());
          await expect(store.listTemplates()).resolves.toHaveLength(1);
        });
      });

      // Redesign §7 R2-1: the length is a partial save; a section, tempo or name save racing it keeps both.
      it.each(['length first', 'other save first'] as const)('keeps a section, tempo and name save racing the length save (%s)', async (order) => {
        await store.saveTemplate(createYouTubeSong({ source: { kind: 'youtube', videoId: VIDEO_ID, title: '', durationSec: 0, blobKey: null } }));
        const lengthSave = () => store.updateYouTubeSource('youtube-song', { durationSec: 200 });
        const otherSaves = () => [
          store.updateTemplatePlayback('youtube-song', { tempoRate: 0.5 }, 11),
          store.updateTemplateTitle('youtube-song', 'Renamed', 12),
          store.updateTemplateSegment('youtube-song', { startSec: 10, endSec: 20, sourceDurationSec: 200 }, 13)
        ];

        await Promise.all(order === 'length first' ? [lengthSave(), ...otherSaves()] : [...otherSaves(), lengthSave()]);
        await store.updateTemplateSections('youtube-song', [{ id: 's', name: 'Verse', startSec: 10, endSec: 20, memo: '' }], 14);

        await expect(store.getTemplate('youtube-song')).resolves.toMatchObject({
          name: 'Renamed',
          tempoRate: 0.5,
          segment: { startSec: 10, endSec: 20 },
          sections: [{ id: 's', name: 'Verse', startSec: 10, endSec: 20, memo: '' }],
          source: { kind: 'youtube', videoId: VIDEO_ID, durationSec: 200 }
        });
      });
    });
  });

  describe('take model (R3-1)', () => {
    const SECTION_TAKE: TakeInfo = {
      mode: 'section',
      section: { startSec: 40, endSec: 50 },
      semitones: 3,
      tempoRate: 0.8,
      source: 'file',
      reference: [{ timeSec: 39, midi: 60 }, { timeSec: 42, midi: 62, origin: 'manual', confidence: 0.9 }],
      passStartAudioMs: 1_200
    };

    function sample(timestampMs: number, extra: Partial<DetectedPitch> = {}): DetectedPitch {
      return { timestampMs, frequencyHz: 440, note: 'A4', cents: 0, confidence: 0.9, voiced: true, ...extra };
    }

    async function saveTake(
      target: LocalPracticeStore,
      id: string,
      templateId: string | null,
      take?: TakeInfo,
      samples: DetectedPitch[] = []
    ): Promise<void> {
      await target.startRecordingDraft(createDraft({ id, templateId }));
      await target.appendRecordingChunk(id, new Blob([id], { type: 'audio/webm' }));
      await target.finalizeRecording(id, 1_000, samples, take);
    }

    async function rawRows(name: string, storeName: string): Promise<{ id?: string }[]> {
      const database = await openDatabaseWithin(name, 3);
      try {
        const rows = await new Promise<{ id?: string }[]>((resolve, reject) => {
          const request = database.transaction(storeName, 'readonly').objectStore(storeName).getAll();
          request.addEventListener('success', () => resolve(request.result as { id?: string }[]), { once: true });
          request.addEventListener('error', () => reject(request.error), { once: true });
        });
        return rows;
      } finally {
        database.close();
      }
    }

    async function rawPut(name: string, storeName: string, value: unknown): Promise<void> {
      const database = await openDatabaseWithin(name, 3);
      try {
        await new Promise<void>((resolve, reject) => {
          const transaction = database.transaction(storeName, 'readwrite');
          transaction.objectStore(storeName).put(value);
          transaction.addEventListener('complete', () => resolve(), { once: true });
          transaction.addEventListener('error', () => reject(transaction.error), { once: true });
        });
      } finally {
        database.close();
      }
    }

    // The schema the app shipped at database version 2, before the take model.
    function createVersion2Database(name: string, seed: (database: IDBDatabase) => Promise<void>): Promise<void> {
      return new Promise((resolve, reject) => {
        const request = indexedDB.open(name, 2);
        request.addEventListener('upgradeneeded', () => {
          const database = request.result;
          database.createObjectStore('templates', { keyPath: 'id' });
          database.createObjectStore('blobs', { keyPath: 'key' });
          database.createObjectStore('recordings', { keyPath: 'id' });
          database.createObjectStore('recordingChunks', { keyPath: 'id' }).createIndex('byRecordingId', 'recordingId');
          database.createObjectStore('activeRecordings', { keyPath: 'id' });
          database.createObjectStore('appSettings', { keyPath: 'id' });
        }, { once: true });
        request.addEventListener('success', () => {
          seed(request.result).then(() => {
            request.result.close();
            resolve();
          }, reject);
        }, { once: true });
        request.addEventListener('error', () => reject(request.error), { once: true });
      });
    }

    function putAll(database: IDBDatabase, rows: Record<string, unknown[]>): Promise<void> {
      return new Promise((resolve, reject) => {
        const transaction = database.transaction(Object.keys(rows), 'readwrite');
        for (const [storeName, values] of Object.entries(rows)) {
          for (const value of values) {
            transaction.objectStore(storeName).put(value);
          }
        }
        transaction.addEventListener('complete', () => resolve(), { once: true });
        transaction.addEventListener('error', () => reject(transaction.error), { once: true });
      });
    }

    describe('stored take information', () => {
      it('keeps the take of a finalized recording as saved, with the sample source times', async () => {
        await saveTake(store, 'section-take', 'song-template', SECTION_TAKE, [sample(0, { sourceTimeSec: 41.25 }), sample(100, { sourceTimeSec: null })]);

        const reopened = await store.getRecording('section-take');

        expect(reopened?.take).toEqual(SECTION_TAKE);
        expect(takeOf(reopened ?? {})).toEqual(SECTION_TAKE);
        expect(reopened?.pitchSamples.map((entry) => entry.sourceTimeSec)).toEqual([41.25, null]);
      });

      it('saves a recording finalized without take information as a free take', async () => {
        await saveTake(store, 'no-take', null);

        const reopened = await store.getRecording('no-take');

        expect(reopened?.take).toEqual(FREE_TAKE);
        expect(FREE_TAKE).toEqual({ mode: 'free', section: null, semitones: 0, tempoRate: 1, source: null, reference: [], passStartAudioMs: null });
      });

      it('keeps a whole-song take with no section and a free take with no source', async () => {
        const whole: TakeInfo = { ...FREE_TAKE, mode: 'whole', source: 'youtube' };
        await saveTake(store, 'whole-take', 'song-template', whole);

        await expect(store.getRecording('whole-take')).resolves.toMatchObject({ take: whole });
      });

      it('reads a non-finite or missing sample source time as null and keeps a finite one', async () => {
        const samples = [
          sample(0, { sourceTimeSec: 12.5 }),
          sample(100, { sourceTimeSec: Number.NaN }),
          sample(200, { sourceTimeSec: Number.POSITIVE_INFINITY }),
          sample(300)
        ];
        await saveTake(store, 'samples', null, FREE_TAKE, samples);

        const reopened = await store.getRecording('samples');

        expect(reopened?.pitchSamples.map((entry) => entry.sourceTimeSec)).toEqual([12.5, null, null, null]);
      });

      it('changing the reference of the song after a take leaves the take reference unchanged', async () => {
        await store.saveTemplate(createTemplate({ referencePitches: [{ timeSec: 39, midi: 60 }] }));
        await saveTake(store, 'rebuilt', 'song-template', SECTION_TAKE);

        await store.replaceTemplateReferenceInSection('song-template', { startSec: 40, endSec: 50 }, [{ timeSec: 45, midi: 70, origin: 'take' }], 9);

        await expect(store.getRecording('rebuilt')).resolves.toMatchObject({ take: { reference: SECTION_TAKE.reference } });
      });

      it('reads a recovered section-take draft as a free take that is not comparable', async () => {
        await store.startRecordingDraft(createDraft({ id: 'crashed-section-take', templateId: 'song-template' }));
        await store.appendRecordingChunk('crashed-section-take', new Blob(['partial'], { type: 'audio/webm' }));

        const recovered = await store.recoverRecording('crashed-section-take');
        const listed = await store.listRecoverableRecordings();

        const freeTake = { mode: 'free', section: null, semitones: 0, tempoRate: 1, source: null, reference: [], passStartAudioMs: null };
        expect(recovered?.take).toEqual(freeTake);
        // The list is read as it is, not through the reader that fills a missing take.
        expect(listed.map((entry) => entry.take)).toEqual([freeTake]);
      });
    });

    describe('reading take information', () => {
      it('reads a missing take as a free take and hands out a copy that cannot change the free take', () => {
        const read = takeOf({});

        expect(read).toEqual(FREE_TAKE);
        read.reference.push({ timeSec: 1, midi: 60 });
        expect(takeOf({})).toEqual(FREE_TAKE);
        expect(FREE_TAKE.reference).toEqual([]);
      });

      it.each([
        ['an unknown mode', { ...SECTION_TAKE, mode: 'loop' }],
        ['a section take without a section', { ...SECTION_TAKE, section: null }],
        ['a section take with a non-finite start', { ...SECTION_TAKE, section: { startSec: Number.NaN, endSec: 50 } }],
        ['a section take with a non-finite end', { ...SECTION_TAKE, section: { startSec: 40, endSec: Number.POSITIVE_INFINITY } }],
        ['a section take of zero length', { ...SECTION_TAKE, section: { startSec: 40, endSec: 40 } }],
        ['a section take that ends before it starts', { ...SECTION_TAKE, section: { startSec: 50, endSec: 40 } }],
        ['a non-finite key', { ...SECTION_TAKE, semitones: Number.NaN }],
        ['a tempo of zero', { ...SECTION_TAKE, tempoRate: 0 }],
        ['a non-finite tempo', { ...SECTION_TAKE, tempoRate: Number.NaN }],
        ['an unknown source', { ...SECTION_TAKE, source: 'tape' }],
        ['a reference that is not a list', { ...SECTION_TAKE, reference: 'none' }],
        ['a take that is not an object', 'section']
      ])('reads %s as a free take', async (_name, stored) => {
        await rawPut(databaseName, 'recordings', {
          ...createDraft({ id: 'broken-take' }),
          blob: new Blob(['x']),
          isFinal: true,
          pitchSamples: [],
          take: stored
        });

        const reopened = await store.getRecording('broken-take');

        expect(reopened?.take).toEqual(FREE_TAKE);
        expect(takeOf({ take: stored as TakeInfo })).toEqual(FREE_TAKE);
      });

      it('reads a non-finite start of the pass in the audio as unknown and keeps the rest of the take', () => {
        expect(takeOf({ take: { ...SECTION_TAKE, passStartAudioMs: Number.NaN } })).toEqual({ ...SECTION_TAKE, passStartAudioMs: null });
        expect(takeOf({ take: { ...SECTION_TAKE, passStartAudioMs: undefined as unknown as null } })).toEqual({ ...SECTION_TAKE, passStartAudioMs: null });
      });

      it('gives a whole or free take no section and no pass start even when one was stored', () => {
        const stored = { ...SECTION_TAKE, mode: 'whole' as const };

        expect(takeOf({ take: stored })).toEqual({ ...SECTION_TAKE, mode: 'whole', section: null, passStartAudioMs: null });
      });
    });

    describe('database version 3', () => {
      it('creates the byTemplateId index of the recordings on a fresh database', async () => {
        const database = await openDatabaseWithin(databaseName, 3);
        try {
          expect(database.version).toBe(3);
          const recordings = database.transaction('recordings', 'readonly').objectStore('recordings');
          expect([...recordings.indexNames]).toEqual(['byTemplateId']);
          expect(recordings.index('byTemplateId').keyPath).toBe('templateId');
        } finally {
          database.close();
        }
      });

      it('upgrades version 2 keeping every recording, draft, chunk and song, and indexes the recordings by song', async () => {
        const legacyName = `vocal-practice-v2-${crypto.randomUUID()}`;
        const oldRecording = {
          ...createDraft({ id: 'old-recording', templateId: 'song-template' }),
          blob: new Blob(['old'], { type: 'audio/webm' }),
          isFinal: true,
          pitchSamples: [sample(0), sample(100, { sourceTimeSec: Number.NaN })]
        };
        await createVersion2Database(legacyName, (database) => putAll(database, {
          templates: [createTemplate()],
          recordings: [oldRecording],
          activeRecordings: [{ id: 'old-draft', draft: createDraft({ id: 'old-draft', templateId: 'song-template' }), nextChunkIndex: 1 }],
          recordingChunks: [{ id: 'old-draft:0', recordingId: 'old-draft', index: 0, blob: new Blob(['partial'], { type: 'audio/webm' }) }]
        }));

        const upgraded = await LocalPracticeStore.open(legacyName);
        try {
          await expect(upgraded.getTemplate('song-template')).resolves.toMatchObject({ id: 'song-template' });
          await expect(upgraded.listRecordings()).resolves.toEqual([expect.objectContaining({ id: 'old-recording', templateId: 'song-template' })]);
          await expect(upgraded.recoverRecording('old-draft')).resolves.toMatchObject({ id: 'old-draft', isFinal: false });
          const old = await upgraded.getRecording('old-recording');
          expect(old?.take).toEqual(FREE_TAKE);
          expect(old?.pitchSamples.map((entry) => entry.sourceTimeSec)).toEqual([null, null]);
          await expect(old?.blob.text()).resolves.toBe('old');

          const database = await openDatabaseWithin(legacyName, 3);
          try {
            const recordings = database.transaction('recordings', 'readonly').objectStore('recordings');
            expect(database.version).toBe(3);
            expect(recordings.index('byTemplateId').keyPath).toBe('templateId');
          } finally {
            database.close();
          }
          await upgraded.deleteTemplate('song-template');
          await expect(upgraded.listRecordings()).resolves.toEqual([]);
        } finally {
          await upgraded.deleteDatabase();
        }
      });

      it('lets an open version 2 connection close on versionchange so the upgrade goes through', async () => {
        const tabName = `vocal-practice-tab-${crypto.randomUUID()}`;
        let versionChange: { oldVersion: number; newVersion: number | null } | null = null;
        await createVersion2Database(tabName, () => Promise.resolve());
        const otherTab = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open(tabName, 2);
          request.addEventListener('success', () => resolve(request.result), { once: true });
          request.addEventListener('error', () => reject(request.error), { once: true });
        });
        otherTab.addEventListener('versionchange', (event) => {
          versionChange = { oldVersion: event.oldVersion, newVersion: event.newVersion };
          otherTab.close();
        });

        const upgraded = await withTimeout(LocalPracticeStore.open(tabName), 'upgrade with an old tab open hung', 500);

        expect(versionChange).toEqual({ oldVersion: 2, newVersion: 3 });
        await upgraded.deleteDatabase();
      });

      it('reports a blocked upgrade from version 2 instead of hanging while an old tab stays open', async () => {
        const tabName = `vocal-practice-stuck-tab-${crypto.randomUUID()}`;
        await createVersion2Database(tabName, () => Promise.resolve());
        const stuckTab = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open(tabName, 2);
          request.addEventListener('success', () => resolve(request.result), { once: true });
          request.addEventListener('error', () => reject(request.error), { once: true });
        });
        const blockedOpen = LocalPracticeStore.open(tabName);

        try {
          await expect(withTimeout(blockedOpen, 'blocked upgrade remained pending', 500)).rejects.toThrow(/다른 탭.*(닫|종료).*다시 시도/);
        } finally {
          stuckTab.close();
          await blockedOpen.then((lateStore) => lateStore.deleteDatabase(), () => deleteDatabaseWithin(tabName).catch(() => undefined));
        }
      });
    });

    describe('deleting a song deletes its recordings', () => {
      async function seedTwoSongsAndAFreeTake(): Promise<void> {
        for (const id of ['song-a', 'song-b']) {
          const source = { name: `${id}.m4a`, mimeType: 'audio/mp4', durationSec: 180, sizeBytes: 1, decodeStatus: 'ready' as const, blobKey: `${id}:source` };
          await store.saveTemplate(createTemplate({ id, source }), new Blob([id], { type: 'audio/mp4' }));
        }
        await saveTake(store, 'a-section', 'song-a', SECTION_TAKE);
        await saveTake(store, 'a-whole', 'song-a', { ...FREE_TAKE, mode: 'whole', source: 'file' });
        await saveTake(store, 'b-section', 'song-b', SECTION_TAKE);
        await saveTake(store, 'free-sing', null, FREE_TAKE);
        for (const [id, templateId] of [['a-draft', 'song-a'], ['b-draft', 'song-b'], ['free-draft', null]] as const) {
          await store.startRecordingDraft(createDraft({ id, templateId }));
          await store.appendRecordingChunk(id, new Blob([id], { type: 'audio/webm' }));
        }
      }

      it('deletes the finished recordings, the unfinished drafts and the pieces of that song and nothing else', async () => {
        await seedTwoSongsAndAFreeTake();
        // A piece left behind next to a finished recording is part of that recording.
        await rawPut(databaseName, 'recordingChunks', { id: 'a-section:9', recordingId: 'a-section', index: 9, blob: new Blob(['stale']) });

        await store.deleteTemplate('song-a');

        await expect(store.getTemplate('song-a')).resolves.toBeNull();
        await expect(store.getSourceBlob('song-a')).resolves.toBeNull();
        await expect(store.getRecording('a-section')).resolves.toBeNull();
        await expect(store.getRecording('a-whole')).resolves.toBeNull();
        await expect(store.recoverRecording('a-draft')).resolves.toBeNull();
        expect((await rawRows(databaseName, 'activeRecordings')).map((row) => row.id).sort()).toEqual(['b-draft', 'free-draft']);
        expect((await rawRows(databaseName, 'recordingChunks')).map((row) => row.id).sort()).toEqual(['b-draft:0', 'free-draft:0']);
        expect((await store.listRecordings()).map((entry) => entry.id).sort()).toEqual(['b-section', 'free-sing']);
        await expect(store.getTemplate('song-b')).resolves.toMatchObject({ id: 'song-b' });
        await expect(store.getSourceBlob('song-b')).resolves.toBeInstanceOf(Blob);
        await expect(store.getRecording('b-section')).resolves.toMatchObject({ take: SECTION_TAKE });
        await expect(store.getRecording('free-sing')).resolves.toMatchObject({ templateId: null });
        await expect(store.recoverRecording('b-draft')).resolves.toMatchObject({ id: 'b-draft' });
        await expect(store.recoverRecording('free-draft')).resolves.toMatchObject({ id: 'free-draft' });
      });

      it('keeps the recordings of a song that was already gone when a different song is deleted', async () => {
        await seedTwoSongsAndAFreeTake();

        await store.deleteTemplate('song-b');
        await store.deleteTemplate('song-b');

        expect((await store.listRecordings()).map((entry) => entry.id).sort()).toEqual(['a-section', 'a-whole', 'free-sing']);
        await expect(store.recoverRecording('a-draft')).resolves.toMatchObject({ id: 'a-draft' });
      });

      it('still clears the last practice song in the same delete', async () => {
        await seedTwoSongsAndAFreeTake();
        await store.setLastPracticeTemplateId('song-a');

        await store.deleteTemplate('song-a');

        await expect(store.getLastPracticeTemplateId()).resolves.toBeNull();
      });

      it('leaves the song, its source, its recordings and its drafts when the delete fails part-way', async () => {
        await seedTwoSongsAndAFreeTake();
        const realDelete = IDBObjectStore.prototype.delete;
        let calls = 0;
        const spy = vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(function (this: IDBObjectStore, key: IDBValidKey | IDBKeyRange) {
          calls += 1;
          if (calls === 4) {
            throw new DOMException('disk is full', 'QuotaExceededError');
          }
          return realDelete.call(this, key);
        });

        try {
          await expect(store.deleteTemplate('song-a')).rejects.toThrow('disk is full');
        } finally {
          spy.mockRestore();
        }

        expect(calls).toBeGreaterThanOrEqual(4);
        await expect(store.getTemplate('song-a')).resolves.toMatchObject({ id: 'song-a' });
        await expect(store.getSourceBlob('song-a')).resolves.toBeInstanceOf(Blob);
        expect((await store.listRecordings()).map((entry) => entry.id).sort()).toEqual(['a-section', 'a-whole', 'b-section', 'free-sing']);
        expect((await rawRows(databaseName, 'activeRecordings')).map((row) => row.id).sort()).toEqual(['a-draft', 'b-draft', 'free-draft']);
        expect((await rawRows(databaseName, 'recordingChunks')).map((row) => row.id).sort()).toEqual(['a-draft:0', 'b-draft:0', 'free-draft:0']);
      });
    });

    // Redesign 2026-11 §6 "R3-1 개정: 녹음 모드": the whole-song switch is gone; a value stored by an earlier version is not read.
    it('does not read the whole-song recording switch an earlier version stored', async () => {
      await rawPut(databaseName, 'appSettings', { id: 'app-settings', theme: 'dark', wholeSongRecording: true });

      const settings = await store.getAppSettings();

      expect(settings.theme).toBe('dark');
      expect(Object.keys(settings)).not.toContain('wholeSongRecording');
    });

    describe('range tests setting (R3-4)', () => {
      const test = (measuredAt: number, extra: Record<string, unknown> = {}) => ({ comfortLow: 50, comfortHigh: 62, strainHigh: null, measuredAt, ...extra });
      const baseSettings: AppSettings = {
        id: 'app-settings', theme: 'system', language: 'system', adConsent: 'unknown', microphoneCalibrationCents: 0, noteNotation: 'both',
        showReference: true, onboardingCompleted: false, practiceVisited: false, rangeTests: [], warmupProgram: { cap: null, history: [] }
      };

      it('is empty for settings stored before it, or stored as something that is not a list', async () => {
        await rawPut(databaseName, 'appSettings', { id: 'app-settings', theme: 'dark' });
        await expect(store.getAppSettings()).resolves.toMatchObject({ theme: 'dark', rangeTests: [] });
        await rawPut(databaseName, 'appSettings', { ...baseSettings, rangeTests: 'many' });
        await expect(store.getAppSettings()).resolves.toMatchObject({ rangeTests: [] });
      });

      it('keeps what was saved, newest first, and a test with a strain note', async () => {
        await store.saveAppSettings({ ...baseSettings, rangeTests: [test(300, { strainHigh: 66 }), test(200), test(100)] });
        const read = (await store.getAppSettings()).rangeTests;
        expect(read.map((entry) => entry.measuredAt)).toEqual([300, 200, 100]);
        expect(read[0]).toEqual({ comfortLow: 50, comfortHigh: 62, strainHigh: 66, measuredAt: 300 });
      });

      it('drops entries that cannot be read and keeps the others', async () => {
        await rawPut(databaseName, 'appSettings', {
          ...baseSettings,
          rangeTests: [
            test(10), null, 'x', test(11, { comfortLow: 50.5 }), test(12, { comfortLow: -1 }), test(13, { comfortHigh: 128 }),
            test(14, { comfortLow: 70, comfortHigh: 60 }), test(15, { measuredAt: Number.NaN }), test(16, { measuredAt: '16' }), test(17, { comfortLow: undefined }),
            test(18, { comfortLow: 63 }), test(19, { comfortLow: 62 })
          ]
        });
        await expect(store.getAppSettings()).resolves.toMatchObject({ rangeTests: [test(19, { comfortLow: 62 }), test(10)] });
      });

      it('reads a strain note that is not above the comfortable range, or not a note, as none', async () => {
        await rawPut(databaseName, 'appSettings', { ...baseSettings, rangeTests: [test(3, { strainHigh: 62 }), test(2, { strainHigh: 61 }), test(1, { strainHigh: 63.5 })] });
        expect((await store.getAppSettings()).rangeTests.map((entry) => entry.strainHigh)).toEqual([null, null, null]);
      });

      it('is gone with the database when all data is deleted, and a store opened again reads none', async () => {
        const name = `vocal-practice-range-${crypto.randomUUID()}`;
        const first = await LocalPracticeStore.open(name);
        await first.saveAppSettings({ ...baseSettings, rangeTests: [test(1)] });
        await expect(first.getAppSettings()).resolves.toMatchObject({ rangeTests: [test(1)] });
        await first.deleteDatabase();
        const second = await LocalPracticeStore.open(name);
        try {
          await expect(second.getAppSettings()).resolves.toMatchObject({ rangeTests: [] });
        } finally {
          await second.deleteDatabase();
        }
      });

      it('sorts by the time measured, keeping the stored order for equal times, and keeps at most 20', async () => {
        const many = Array.from({ length: 25 }, (_, index) => test(index + 1, { comfortLow: 30 + index }));
        await rawPut(databaseName, 'appSettings', { ...baseSettings, rangeTests: many });
        const read = (await store.getAppSettings()).rangeTests;
        expect(read).toHaveLength(20);
        expect(read[0].measuredAt).toBe(25);
        expect(read.at(-1)?.measuredAt).toBe(6);
        await rawPut(databaseName, 'appSettings', { ...baseSettings, rangeTests: [test(5, { comfortLow: 41 }), test(5, { comfortLow: 40 }), test(9, { comfortLow: 42 })] });
        expect((await store.getAppSettings()).rangeTests.map((entry) => entry.comfortLow)).toEqual([42, 41, 40]);
      });
    });

    describe('section takes of a song (R3-2)', () => {
      const secondSection = { ...SECTION_TAKE, section: { startSec: 60, endSec: 70 } };

      it('lists the section takes of that song with their samples, take and creation time, without the audio', async () => {
        await store.saveTemplate(createTemplate());
        await store.startRecordingDraft(createDraft({ id: 'take-a', createdAt: 100 }));
        await store.appendRecordingChunk('take-a', new Blob(['audio'], { type: 'audio/webm' }));
        await store.finalizeRecording('take-a', 1_000, [sample(10, { sourceTimeSec: 41 })], SECTION_TAKE);

        const takes = await store.listSectionTakes('song-template');

        expect(takes).toEqual([{
          id: 'take-a',
          createdAt: 100,
          templateId: 'song-template',
          take: SECTION_TAKE,
          pitchSamples: [expect.objectContaining({ timestampMs: 10, sourceTimeSec: 41 })]
        }]);
        expect(Object.keys(takes[0])).not.toContain('blob');
      });

      it('leaves out other songs, whole, free and legacy recordings and takes with an unreadable take', async () => {
        await store.saveTemplate(createTemplate());
        await store.saveTemplate(createTemplate({ id: 'other-song' }));
        await saveTake(store, 'section-1', 'song-template', SECTION_TAKE);
        await saveTake(store, 'section-other', 'other-song', SECTION_TAKE);
        await saveTake(store, 'whole', 'song-template', { ...SECTION_TAKE, mode: 'whole', section: null, passStartAudioMs: null });
        await saveTake(store, 'free', null, FREE_TAKE);
        await saveTake(store, 'legacy', 'song-template');
        await saveTake(store, 'broken', 'song-template', { ...SECTION_TAKE, section: { startSec: 5, endSec: 5 } });

        const takes = await store.listSectionTakes('song-template');

        expect(takes.map((take) => take.id)).toEqual(['section-1']);
      });

      it('lists the takes oldest first and gives none for a song without takes or a deleted song', async () => {
        await store.saveTemplate(createTemplate());
        await store.startRecordingDraft(createDraft({ id: 'late', createdAt: 300 }));
        await store.finalizeRecording('late', 1_000, [], SECTION_TAKE);
        await store.startRecordingDraft(createDraft({ id: 'early', createdAt: 200 }));
        await store.finalizeRecording('early', 1_000, [], secondSection);

        expect((await store.listSectionTakes('song-template')).map((take) => take.id)).toEqual(['early', 'late']);
        await expect(store.listSectionTakes('no-such-song')).resolves.toEqual([]);
        await store.deleteTemplate('song-template');
        await expect(store.listSectionTakes('song-template')).resolves.toEqual([]);
      });

      it('reads through the templateId index', async () => {
        await store.saveTemplate(createTemplate());
        await saveTake(store, 'take-a', 'song-template', SECTION_TAKE);
        const used: string[] = [];
        const original = IDBObjectStore.prototype.index;
        IDBObjectStore.prototype.index = function indexSpy(this: IDBObjectStore, name: string) {
          used.push(name);
          return original.call(this, name);
        };
        try {
          await store.listSectionTakes('song-template');
        } finally {
          IDBObjectStore.prototype.index = original;
        }
        expect(used).toEqual(['byTemplateId']);
      });
    });

    describe('takes of one song for the resume card (redesign §12-7)', () => {
      it('lists every recording of that song, newest first, with its take and samples, without the audio', async () => {
        await store.saveTemplate(createTemplate());
        await store.saveTemplate(createTemplate({ id: 'other-song' }));
        await store.startRecordingDraft(createDraft({ id: 'early', createdAt: 100 }));
        await store.finalizeRecording('early', 1_000, [sample(10, { sourceTimeSec: 41 })], SECTION_TAKE);
        await store.startRecordingDraft(createDraft({ id: 'late', createdAt: 300 }));
        await store.finalizeRecording('late', 1_000, [], { ...SECTION_TAKE, mode: 'whole', section: null, passStartAudioMs: null });
        await saveTake(store, 'legacy', 'song-template');
        await saveTake(store, 'other', 'other-song', SECTION_TAKE);
        await saveTake(store, 'free', null, FREE_TAKE);

        const takes = await store.listTemplateTakes('song-template');

        expect(takes.map((take) => take.id)).toEqual(expect.arrayContaining(['early', 'late', 'legacy']));
        expect(takes).toHaveLength(3);
        expect(takes.find((take) => take.id === 'late')).toBeDefined();
        const early = takes.find((take) => take.id === 'early');
        expect(early).toEqual({ id: 'early', createdAt: 100, templateId: 'song-template', take: SECTION_TAKE, pitchSamples: [expect.objectContaining({ timestampMs: 10, sourceTimeSec: 41 })] });
        expect(takes.find((take) => take.id === 'legacy')?.take).toEqual(FREE_TAKE);
        for (const take of takes) {
          expect(Object.keys(take)).not.toContain('blob');
        }
        const times = takes.map((take) => take.createdAt);
        expect(times).toEqual([...times].sort((a, b) => b - a));
      });

      it('gives none for a song without takes or a deleted song', async () => {
        await store.saveTemplate(createTemplate());
        await expect(store.listTemplateTakes('song-template')).resolves.toEqual([]);
        await expect(store.listTemplateTakes('no-such-song')).resolves.toEqual([]);
      });

      it('reads through the templateId index and never reads the audio', async () => {
        await store.saveTemplate(createTemplate());
        await saveTake(store, 'take-a', 'song-template', SECTION_TAKE);
        await saveTake(store, 'take-b', 'other-song', SECTION_TAKE);
        const used: string[] = [];
        const original = IDBObjectStore.prototype.index;
        IDBObjectStore.prototype.index = function indexSpy(this: IDBObjectStore, name: string) {
          used.push(name);
          return original.call(this, name);
        };
        const reads: string[] = [];
        const spies = (['arrayBuffer', 'text', 'stream', 'slice'] as const).map((name) => {
          const originalRead = Blob.prototype[name] as (...args: unknown[]) => unknown;
          Blob.prototype[name] = function spied(this: Blob, ...args: unknown[]) {
            reads.push(name);
            return originalRead.apply(this, args);
          } as never;
          return () => {
            Blob.prototype[name] = originalRead as never;
          };
        });
        try {
          await store.listTemplateTakes('song-template');
        } finally {
          IDBObjectStore.prototype.index = original;
          spies.forEach((restore) => restore());
        }
        expect(used).toEqual(['byTemplateId']);
        expect(reads).toEqual([]);
      });
    });

    describe('history of all recordings (R3-3)', () => {
      it('lists every recording newest first with its take, samples and song, and never reads the audio', async () => {
        await store.saveTemplate(createTemplate());
        await store.updateTemplateSections('song-template', [{ id: 's1', name: '후렴', startSec: 40, endSec: 50, memo: '' }], 5);
        await store.saveTemplate(createTemplate({ id: 'warm', name: 'Warm-up', type: 'warmup' }));
        await store.startRecordingDraft(createDraft({ id: 'early', createdAt: 100 }));
        await store.finalizeRecording('early', 1_000, [sample(10, { sourceTimeSec: 41 })], SECTION_TAKE);
        await store.startRecordingDraft(createDraft({ id: 'late', createdAt: 300, templateId: 'warm' }));
        await store.finalizeRecording('late', 1_000, [], FREE_TAKE);
        await store.startRecordingDraft(createDraft({ id: 'orphan', createdAt: 200, templateId: 'gone' }));
        await store.finalizeRecording('orphan', 1_000, [], { ...SECTION_TAKE, mode: 'whole', section: null, passStartAudioMs: null });
        const reads: string[] = [];
        const spies = (['arrayBuffer', 'text', 'stream', 'slice'] as const).map((name) => {
          const original = Blob.prototype[name] as (...args: unknown[]) => unknown;
          Blob.prototype[name] = function spied(this: Blob, ...args: unknown[]) {
            reads.push(name);
            return original.apply(this, args);
          } as never;
          return () => {
            Blob.prototype[name] = original as never;
          };
        });
        const createUrl = vi.spyOn(URL, 'createObjectURL');
        let history: Awaited<ReturnType<LocalPracticeStore['listHistory']>>;
        try {
          history = await store.listHistory();
        } finally {
          spies.forEach((restore) => restore());
        }

        expect(history.map((entry) => entry.id)).toEqual(['late', 'orphan', 'early']);
        expect(history[0]).toMatchObject({ templateId: 'warm', template: { name: 'Warm-up', kind: 'warmup', sections: [] }, take: FREE_TAKE });
        expect(history[1]).toMatchObject({ templateId: 'gone', template: null, take: { mode: 'whole' } });
        expect(history[2]).toMatchObject({ template: { kind: 'song', sections: [expect.objectContaining({ name: '후렴' })] }, take: SECTION_TAKE, pitchSamples: [expect.objectContaining({ sourceTimeSec: 41 })] });
        expect(Object.keys(history[2])).not.toContain('blob');
        expect(reads).toEqual([]);
        expect(createUrl).not.toHaveBeenCalled();
        createUrl.mockRestore();
      });

      it('reads a recording stored before the take model as a free take, and a recording without a song as having none', async () => {
        await saveTake(store, 'legacy', null);
        const [entry] = await store.listHistory();
        expect(entry).toMatchObject({ id: 'legacy', templateId: null, template: null, take: FREE_TAKE });
      });

      it('gives nothing for an empty store', async () => {
        await expect(store.listHistory()).resolves.toEqual([]);
      });
    });
  });
});
