import type { Segment } from '../domain/models';
import type { DetectedPitch } from '../audio/pitch';
import type { WarmupDirection, WarmupKind } from '../domain/music';
import type { ReferencePitchEvent } from '../practice/reference-pitch';
import { normalizeLanguagePreference, type LanguagePreference } from '../i18n/catalog';
import { isNoteNotation, type NoteNotation } from '../ui/note-notation';

const DATABASE_VERSION = 2;
const TEMPLATE_STORE = 'templates';
const BLOB_STORE = 'blobs';
const RECORDING_STORE = 'recordings';
const RECORDING_CHUNK_STORE = 'recordingChunks';
const ACTIVE_RECORDING_STORE = 'activeRecordings';
const APP_SETTINGS_STORE = 'appSettings';
const APP_SETTINGS_ID = 'app-settings';

export type TemplateKind = 'song' | 'warmup';
export type DecodeStatus = 'ready' | 'needs-selection';
export type ThemePreference = 'system' | 'light' | 'dark';
export type AdConsent = 'unknown' | 'accepted' | 'declined';

export interface AppSettings {
  id: typeof APP_SETTINGS_ID;
  theme: ThemePreference;
  language: LanguagePreference;
  adConsent: AdConsent;
  microphoneCalibrationCents: number;
  /** How note names are written on a Korean screen (redesign §5-2). */
  noteNotation: NoteNotation;
  /** Whether Practice shows the reference notes (redesign §5-1 S4a). */
  showReference: boolean;
}

export interface TemplateSource {
  name: string;
  mimeType: string;
  durationSec: number;
  sizeBytes: number;
  decodeStatus: DecodeStatus;
  blobKey: string | null;
  waveformPeaks?: number[];
}

export interface PracticeTemplate {
  id: string;
  name: string;
  type: TemplateKind;
  source: TemplateSource;
  segment: Segment | null;
  semitoneShift: number;
  loopCount: number;
  restSeconds: number;
  tempoRate?: number;
  referencePitches?: ReferencePitchEvent[];
  warmup?: {
    kind: WarmupKind;
    root: string;
    bpm: number;
    passes: number;
    startNote?: string;
    highestNote?: string;
    stepDegrees?: number;
    direction?: WarmupDirection;
  };
  createdAt: number;
  updatedAt: number;
}

export interface RecordingDraft {
  id: string;
  templateId: string;
  mimeType: string;
  hasVideo: boolean;
  width: number | null;
  height: number | null;
  frameRate: number | null;
  audioBitrate: number;
  durationMs: number;
  createdAt: number;
}

export interface LocalRecording extends RecordingDraft {
  blob: Blob;
  isFinal: boolean;
  pitchSamples: DetectedPitch[];
}

export interface RecordingSummary {
  id: string;
  templateId: string;
  templateName: string | null;
  hasVideo: boolean;
  durationMs: number;
  sizeBytes: number;
  createdAt: number;
}

interface BlobEntry {
  key: string;
  blob?: Blob;
  bytes?: ArrayBuffer;
  mimeType?: string;
}

interface RecordingChunk {
  id: string;
  recordingId: string;
  index: number;
  blob: Blob;
}

interface ActiveRecording {
  id: string;
  draft: RecordingDraft;
  nextChunkIndex: number;
}

const DELETE_DATABASE_BLOCKED_ERROR_NAME = 'DeleteDatabaseBlockedError';
const TEMPLATE_NOT_FOUND_ERROR_NAME = 'TemplateNotFoundError';
const RECORDING_NOT_FOUND_ERROR_NAME = 'RecordingNotFoundError';

export function isRecordingNotFoundError(error: unknown): boolean {
  return error instanceof Error && error.name === RECORDING_NOT_FOUND_ERROR_NAME;
}

function createRecordingNotFoundError(): Error {
  const error = new Error('삭제할 녹음을 찾을 수 없습니다. 녹음 목록을 다시 확인해 주세요.');
  error.name = RECORDING_NOT_FOUND_ERROR_NAME;
  return error;
}

export function isTemplateNotFoundError(error: unknown): boolean {
  return error instanceof Error && error.name === TEMPLATE_NOT_FOUND_ERROR_NAME;
}

function createTemplateNotFoundError(): Error {
  const error = new Error('연습 설정을 찾을 수 없습니다.');
  error.name = TEMPLATE_NOT_FOUND_ERROR_NAME;
  return error;
}

export function isDeleteDatabaseBlockedError(error: unknown): boolean {
  return error instanceof Error && error.name === DELETE_DATABASE_BLOCKED_ERROR_NAME;
}

function createDeleteDatabaseBlockedError(): Error {
  const error = new Error('다른 탭에서 이 앱을 닫은 뒤 다시 시도해 주세요.');
  error.name = DELETE_DATABASE_BLOCKED_ERROR_NAME;
  return error;
}

function requestAsPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.addEventListener('success', () => resolve(request.result), { once: true });
    request.addEventListener('error', () => reject(request.error ?? new Error('IndexedDB 요청에 실패했습니다.')), {
      once: true
    });
  });
}

function transactionAsPromise(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.addEventListener('complete', () => resolve(), { once: true });
    transaction.addEventListener('abort', () => reject(transaction.error ?? new Error('IndexedDB 저장에 실패했습니다.')), {
      once: true
    });
    transaction.addEventListener('error', () => reject(transaction.error ?? new Error('IndexedDB 저장에 실패했습니다.')), {
      once: true
    });
  });
}

function openDatabase(name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, DATABASE_VERSION);
    let settled = false;
    request.addEventListener(
      'upgradeneeded',
      () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(TEMPLATE_STORE)) {
          database.createObjectStore(TEMPLATE_STORE, { keyPath: 'id' });
        }
        if (!database.objectStoreNames.contains(BLOB_STORE)) {
          database.createObjectStore(BLOB_STORE, { keyPath: 'key' });
        }
        if (!database.objectStoreNames.contains(RECORDING_STORE)) {
          database.createObjectStore(RECORDING_STORE, { keyPath: 'id' });
        }
        if (!database.objectStoreNames.contains(RECORDING_CHUNK_STORE)) {
          const chunks = database.createObjectStore(RECORDING_CHUNK_STORE, { keyPath: 'id' });
          chunks.createIndex('byRecordingId', 'recordingId');
        }
        if (!database.objectStoreNames.contains(ACTIVE_RECORDING_STORE)) {
          database.createObjectStore(ACTIVE_RECORDING_STORE, { keyPath: 'id' });
        }
        if (!database.objectStoreNames.contains(APP_SETTINGS_STORE)) {
          database.createObjectStore(APP_SETTINGS_STORE, { keyPath: 'id' });
        }
      },
      { once: true }
    );
    request.addEventListener('success', () => {
      const database = request.result;
      database.addEventListener('versionchange', () => database.close());
      if (settled) {
        database.close();
        return;
      }
      settled = true;
      resolve(database);
    }, { once: true });
    request.addEventListener('blocked', () => {
      if (settled) {
        return;
      }
      settled = true;
      reject(new Error('다른 탭에서 이 앱을 닫은 뒤 다시 시도해 주세요.'));
    }, { once: true });
    request.addEventListener('error', () => {
      if (settled) {
        return;
      }
      settled = true;
      reject(request.error ?? new Error('IndexedDB를 열 수 없습니다.'));
    }, {
      once: true
    });
  });
}

export class LocalPracticeStore {
  private constructor(
    private readonly databaseName: string,
    private readonly database: IDBDatabase
  ) {}

  static async open(databaseName = 'vocal-practice-helper'): Promise<LocalPracticeStore> {
    return new LocalPracticeStore(databaseName, await openDatabase(databaseName));
  }

  async saveTemplate(template: PracticeTemplate, sourceBlob?: Blob): Promise<void> {
    const sourceEntry: BlobEntry | null = sourceBlob && template.source.blobKey
      ? {
          key: template.source.blobKey,
          bytes: await sourceBlob.arrayBuffer(),
          mimeType: sourceBlob.type
        }
      : null;
    const transaction = this.database.transaction([TEMPLATE_STORE, BLOB_STORE], 'readwrite');
    // Always persist the tempoRate key (structured clone keeps an explicit
    // undefined) so only records saved before the slow-practice feature lack
    // it and fall back to the original tempo on load.
    transaction.objectStore(TEMPLATE_STORE).put({ ...template, tempoRate: template.tempoRate });
    if (sourceEntry) {
      transaction.objectStore(BLOB_STORE).put(sourceEntry);
    }
    await transactionAsPromise(transaction);
  }

  async getTemplate(id: string): Promise<PracticeTemplate | null> {
    const transaction = this.database.transaction(TEMPLATE_STORE, 'readonly');
    const result = await requestAsPromise(transaction.objectStore(TEMPLATE_STORE).get(id));
    await transactionAsPromise(transaction);
    const template = result as PracticeTemplate | undefined;
    return template ? normalizeTemplate(template) : null;
  }

  async listTemplates(): Promise<PracticeTemplate[]> {
    const transaction = this.database.transaction(TEMPLATE_STORE, 'readonly');
    const templates = await requestAsPromise(transaction.objectStore(TEMPLATE_STORE).getAll());
    await transactionAsPromise(transaction);
    return (templates as PracticeTemplate[])
      .map(normalizeTemplate)
      .sort((left, right) => right.updatedAt - left.updatedAt);
  }

  async updateTemplateTitle(id: string, name: string, updatedAt: number): Promise<PracticeTemplate> {
    const transaction = this.database.transaction(TEMPLATE_STORE, 'readwrite');
    const templateStore = transaction.objectStore(TEMPLATE_STORE);
    const template = (await requestAsPromise(templateStore.get(id))) as PracticeTemplate | undefined;
    if (!template) {
      transaction.abort();
      throw new Error('연습 설정을 찾을 수 없습니다.');
    }
    const updatedTemplate = { ...template, name, updatedAt };
    templateStore.put(updatedTemplate);
    await transactionAsPromise(transaction);
    return withReferencePitchesInTimeOrder(updatedTemplate);
  }

  async updateTemplateRepeatSettings(
    id: string,
    settings: { loopCount: number; restSeconds: number },
    updatedAt: number
  ): Promise<PracticeTemplate> {
    const transaction = this.database.transaction(TEMPLATE_STORE, 'readwrite');
    const templateStore = transaction.objectStore(TEMPLATE_STORE);
    const template = (await requestAsPromise(templateStore.get(id))) as PracticeTemplate | undefined;
    if (!template) {
      transaction.abort();
      throw new Error('연습 설정을 찾을 수 없습니다.');
    }
    const updatedTemplate = { ...template, ...settings, updatedAt };
    templateStore.put(updatedTemplate);
    await transactionAsPromise(transaction);
    return withReferencePitchesInTimeOrder(updatedTemplate);
  }

  /**
   * Replaces the practice range of a stored song in one transaction, keeping
   * its id and creation time; a song deleted meanwhile is rejected
   * (TemplateNotFoundError) instead of recreated.
   */
  async updateTemplateSegment(id: string, segment: Segment | null, updatedAt: number): Promise<PracticeTemplate> {
    const transaction = this.database.transaction(TEMPLATE_STORE, 'readwrite');
    const templateStore = transaction.objectStore(TEMPLATE_STORE);
    const template = (await requestAsPromise(templateStore.get(id))) as PracticeTemplate | undefined;
    if (template?.type !== 'song') {
      transaction.abort();
      throw createTemplateNotFoundError();
    }
    const updatedTemplate = { ...template, segment, updatedAt };
    templateStore.put(updatedTemplate);
    await transactionAsPromise(transaction);
    return withReferencePitchesInTimeOrder(updatedTemplate);
  }

  /**
   * Replaces a stored warm-up with its revision in one transaction: the
   * revision is built from the record read there, and a warm-up deleted
   * meanwhile is rejected (TemplateNotFoundError) instead of recreated.
   */
  async updateWarmupTemplate(id: string, revise: (existing: PracticeTemplate) => PracticeTemplate): Promise<PracticeTemplate> {
    const transaction = this.database.transaction(TEMPLATE_STORE, 'readwrite');
    const templateStore = transaction.objectStore(TEMPLATE_STORE);
    const template = (await requestAsPromise(templateStore.get(id))) as PracticeTemplate | undefined;
    if (template?.type !== 'warmup') {
      transaction.abort();
      throw createTemplateNotFoundError();
    }
    let revised: PracticeTemplate;
    try {
      // Keep the tempoRate key like saveTemplate, so the record does not read back as a legacy one.
      const revision = revise(template);
      revised = { ...revision, id, tempoRate: revision.tempoRate };
    } catch (error) {
      transaction.abort();
      throw error;
    }
    templateStore.put(revised);
    await transactionAsPromise(transaction);
    return withReferencePitchesInTimeOrder(revised);
  }

  async deleteTemplate(templateId: string): Promise<void> {
    const transaction = this.database.transaction([TEMPLATE_STORE, BLOB_STORE], 'readwrite');
    const templateStore = transaction.objectStore(TEMPLATE_STORE);
    const template = (await requestAsPromise(templateStore.get(templateId))) as PracticeTemplate | undefined;
    if (template?.source.blobKey) {
      transaction.objectStore(BLOB_STORE).delete(template.source.blobKey);
    }
    templateStore.delete(templateId);
    await transactionAsPromise(transaction);
  }

  async getAppSettings(): Promise<AppSettings> {
    const transaction = this.database.transaction(APP_SETTINGS_STORE, 'readonly');
    const settings = await requestAsPromise(transaction.objectStore(APP_SETTINGS_STORE).get(APP_SETTINGS_ID));
    await transactionAsPromise(transaction);
    const saved = settings as Partial<AppSettings> | undefined;
    return {
      id: APP_SETTINGS_ID,
      theme: saved?.theme ?? 'system',
      language: normalizeLanguagePreference(saved?.language),
      adConsent: saved?.adConsent ?? 'unknown',
      microphoneCalibrationCents: normalizeCalibration(saved?.microphoneCalibrationCents),
      // Settings stored before these fields, or holding a value this version does not know, read as the defaults.
      noteNotation: isNoteNotation(saved?.noteNotation) ? saved.noteNotation : 'both',
      showReference: typeof saved?.showReference === 'boolean' ? saved.showReference : true
    };
  }

  async saveAppSettings(settings: AppSettings): Promise<void> {
    const transaction = this.database.transaction(APP_SETTINGS_STORE, 'readwrite');
    transaction.objectStore(APP_SETTINGS_STORE).put(settings);
    await transactionAsPromise(transaction);
  }

  async getSourceBlob(templateId: string): Promise<Blob | null> {
    const template = await this.getTemplate(templateId);
    if (!template?.source.blobKey) {
      return null;
    }

    const transaction = this.database.transaction(BLOB_STORE, 'readonly');
    const entry = await requestAsPromise(transaction.objectStore(BLOB_STORE).get(template.source.blobKey));
    await transactionAsPromise(transaction);
    const source = entry as BlobEntry | undefined;
    if (source?.blob) {
      return source.blob;
    }
    if (source?.bytes) {
      return new Blob([source.bytes], { type: source.mimeType ?? template.source.mimeType });
    }
    return null;
  }

  async startRecordingDraft(draft: RecordingDraft): Promise<void> {
    const transaction = this.database.transaction(ACTIVE_RECORDING_STORE, 'readwrite');
    const active: ActiveRecording = { id: draft.id, draft, nextChunkIndex: 0 };
    transaction.objectStore(ACTIVE_RECORDING_STORE).put(active);
    await transactionAsPromise(transaction);
  }

  async appendRecordingChunk(recordingId: string, blob: Blob): Promise<void> {
    const transaction = this.database.transaction([ACTIVE_RECORDING_STORE, RECORDING_CHUNK_STORE], 'readwrite');
    const activeStore = transaction.objectStore(ACTIVE_RECORDING_STORE);
    const active = (await requestAsPromise(activeStore.get(recordingId))) as ActiveRecording | undefined;
    if (!active) {
      transaction.abort();
      throw new Error('진행 중인 녹음을 찾을 수 없습니다.');
    }

    const chunk: RecordingChunk = {
      id: `${recordingId}:${active.nextChunkIndex}`,
      recordingId,
      index: active.nextChunkIndex,
      blob
    };
    transaction.objectStore(RECORDING_CHUNK_STORE).put(chunk);
    activeStore.put({ ...active, nextChunkIndex: active.nextChunkIndex + 1 });
    await transactionAsPromise(transaction);
  }

  async finalizeRecording(
    recordingId: string,
    durationMs: number,
    pitchSamples: readonly DetectedPitch[] = []
  ): Promise<LocalRecording> {
    const active = await this.getActiveRecording(recordingId);
    if (!active) {
      throw new Error('진행 중인 녹음을 찾을 수 없습니다.');
    }

    const chunks = await this.getChunks(recordingId);
    const recording: LocalRecording = {
      ...active.draft,
      durationMs,
      blob: new Blob(chunks.map((chunk) => chunk.blob), { type: active.draft.mimeType }),
      isFinal: true,
      pitchSamples: [...pitchSamples]
    };

    const transaction = this.database.transaction(
      [RECORDING_STORE, ACTIVE_RECORDING_STORE, RECORDING_CHUNK_STORE],
      'readwrite'
    );
    transaction.objectStore(RECORDING_STORE).put(recording);
    transaction.objectStore(ACTIVE_RECORDING_STORE).delete(recordingId);
    for (const chunk of chunks) {
      transaction.objectStore(RECORDING_CHUNK_STORE).delete(chunk.id);
    }
    await transactionAsPromise(transaction);
    return recording;
  }

  async getRecording(recordingId: string): Promise<LocalRecording | null> {
    const transaction = this.database.transaction(RECORDING_STORE, 'readonly');
    const recording = await requestAsPromise(transaction.objectStore(RECORDING_STORE).get(recordingId));
    await transactionAsPromise(transaction);
    return recording ? normalizeRecording(recording as LocalRecording) : null;
  }

  async listRecordings(): Promise<RecordingSummary[]> {
    const transaction = this.database.transaction([RECORDING_STORE, TEMPLATE_STORE], 'readonly');
    const recordings = (await requestAsPromise(transaction.objectStore(RECORDING_STORE).getAll())) as LocalRecording[];
    const templates = (await requestAsPromise(transaction.objectStore(TEMPLATE_STORE).getAll())) as PracticeTemplate[];
    await transactionAsPromise(transaction);
    const templateNames = new Map(templates.map((template) => [template.id, template.name]));
    return recordings
      .map((recording) => ({
        id: recording.id,
        templateId: recording.templateId,
        templateName: templateNames.get(recording.templateId) ?? null,
        hasVideo: recording.hasVideo,
        durationMs: recording.durationMs,
        sizeBytes: recording.blob instanceof Blob ? recording.blob.size : 0,
        createdAt: recording.createdAt
      }))
      .sort((left, right) => right.createdAt - left.createdAt);
  }

  async deleteRecording(recordingId: string): Promise<void> {
    const transaction = this.database.transaction(RECORDING_STORE, 'readwrite');
    const recordingStore = transaction.objectStore(RECORDING_STORE);
    const existing = (await requestAsPromise(recordingStore.get(recordingId))) as LocalRecording | undefined;
    if (!existing) {
      transaction.abort();
      throw createRecordingNotFoundError();
    }
    recordingStore.delete(recordingId);
    await transactionAsPromise(transaction);
  }

  async recoverRecording(recordingId: string): Promise<LocalRecording | null> {
    const active = await this.getActiveRecording(recordingId);
    if (!active) {
      return null;
    }
    const chunks = await this.getChunks(recordingId);
    if (chunks.length === 0) {
      return null;
    }

    return {
      ...active.draft,
      blob: new Blob(chunks.map((chunk) => chunk.blob), { type: active.draft.mimeType }),
      isFinal: false,
      pitchSamples: []
    };
  }

  async listRecoverableRecordings(): Promise<LocalRecording[]> {
    const transaction = this.database.transaction(ACTIVE_RECORDING_STORE, 'readonly');
    const active = (await requestAsPromise(transaction.objectStore(ACTIVE_RECORDING_STORE).getAll())) as ActiveRecording[];
    await transactionAsPromise(transaction);
    const recoverable = await Promise.all(active.map((recording) => this.recoverRecording(recording.id)));
    return recoverable
      .filter((recording): recording is LocalRecording => recording !== null)
      .sort((left, right) => right.createdAt - left.createdAt);
  }

  async discardRecordingDraft(recordingId: string): Promise<void> {
    const transaction = this.database.transaction([ACTIVE_RECORDING_STORE, RECORDING_CHUNK_STORE], 'readwrite');
    const chunkStore = transaction.objectStore(RECORDING_CHUNK_STORE);
    const chunks = (await requestAsPromise(chunkStore.index('byRecordingId').getAll(recordingId))) as RecordingChunk[];
    transaction.objectStore(ACTIVE_RECORDING_STORE).delete(recordingId);
    for (const chunk of chunks) {
      chunkStore.delete(chunk.id);
    }
    await transactionAsPromise(transaction);
  }

  async deleteDatabase(): Promise<void> {
    this.database.close();
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase(this.databaseName);
      let settled = false;
      request.addEventListener('success', () => {
        if (settled) {
          return;
        }
        settled = true;
        resolve();
      }, { once: true });
      // A connection that cannot process versionchange (for example a frozen
      // background tab) blocks the deletion indefinitely. Reject with the same
      // guidance as a blocked open instead of leaving the promise pending.
      request.addEventListener('blocked', () => {
        if (settled) {
          return;
        }
        settled = true;
        reject(createDeleteDatabaseBlockedError());
      }, { once: true });
      request.addEventListener('error', () => {
        if (settled) {
          return;
        }
        settled = true;
        reject(request.error ?? new Error('로컬 데이터를 지울 수 없습니다.'));
      }, {
        once: true
      });
    });
  }

  private async getActiveRecording(recordingId: string): Promise<ActiveRecording | null> {
    const transaction = this.database.transaction(ACTIVE_RECORDING_STORE, 'readonly');
    const active = await requestAsPromise(transaction.objectStore(ACTIVE_RECORDING_STORE).get(recordingId));
    await transactionAsPromise(transaction);
    return (active as ActiveRecording | undefined) ?? null;
  }

  private async getChunks(recordingId: string): Promise<RecordingChunk[]> {
    const transaction = this.database.transaction(RECORDING_CHUNK_STORE, 'readonly');
    const index = transaction.objectStore(RECORDING_CHUNK_STORE).index('byRecordingId');
    const chunks = (await requestAsPromise(index.getAll(recordingId))) as RecordingChunk[];
    await transactionAsPromise(transaction);
    return chunks.sort((left, right) => left.index - right.index);
  }
}

function normalizeRecording(recording: LocalRecording): LocalRecording {
  return { ...recording, pitchSamples: recording.pitchSamples ?? [] };
}

function normalizeTemplate(template: PracticeTemplate): PracticeTemplate {
  const sorted = withReferencePitchesInTimeOrder(template);
  if ('tempoRate' in sorted) {
    return sorted;
  }
  // Records saved before the slow-practice feature lack the tempoRate key
  // entirely and must keep playing at the original tempo.
  return { ...sorted, tempoRate: 1 };
}

// Reference lookups rely on time order, so every returned template lists its
// reference events by time (stable; non-finite times last). Only the returned
// object changes: the stored record keeps its events as saved, unfiltered.
function withReferencePitchesInTimeOrder(template: PracticeTemplate): PracticeTemplate {
  if (!template.referencePitches) {
    return template;
  }
  const referencePitches = [...template.referencePitches].sort((left, right) => {
    const leftFinite = Number.isFinite(left.timeSec);
    const rightFinite = Number.isFinite(right.timeSec);
    if (leftFinite && rightFinite) {
      return left.timeSec - right.timeSec;
    }
    return leftFinite === rightFinite ? 0 : leftFinite ? -1 : 1;
  });
  return { ...template, referencePitches };
}

function normalizeCalibration(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) {
    return 0;
  }
  return Math.max(-100, Math.min(100, Math.round(value)));
}
