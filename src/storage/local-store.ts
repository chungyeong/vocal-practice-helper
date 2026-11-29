import type { Segment } from '../domain/models';
import { normalizeSavedSections, type SavedSection } from '../domain/sections';
import type { DetectedPitch } from '../audio/pitch';
import type { WarmupDirection, WarmupKind } from '../domain/music';
import {
  removeOriginInSection,
  replaceReferenceInSection,
  type ReferenceOrigin,
  type ReferencePitchEvent
} from '../practice/reference-pitch';
import { MAX_RANGE_TESTS, type RangeTest } from '../practice/range-test';
import { normalizeWarmupProgramState, type WarmupProgramState } from '../practice/warmup-program';
import type { ReviewTake } from '../practice/take-review';
import { normalizeLanguagePreference, YOUTUBE_VIDEO_NAMES, type LanguagePreference } from '../i18n/catalog';
import { youtubeSongName } from '../youtube/link';
import { isNoteNotation, type NoteNotation } from '../ui/note-notation';

const DATABASE_VERSION = 3;
const TEMPLATE_STORE = 'templates';
const BLOB_STORE = 'blobs';
const RECORDING_STORE = 'recordings';
const RECORDING_CHUNK_STORE = 'recordingChunks';
const RECORDING_BY_TEMPLATE_INDEX = 'byTemplateId';
const ACTIVE_RECORDING_STORE = 'activeRecordings';
const APP_SETTINGS_STORE = 'appSettings';
const APP_SETTINGS_ID = 'app-settings';
// The last practice song is its own row so an app settings save never overwrites it.
const LAST_PRACTICE_ID = 'last-practice';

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
  /** Onboarding (S1) was finished or skipped, so it is not shown again (redesign §4 R1-5). */
  onboardingCompleted: boolean;
  /** The student has left Practice once: the Android ad choice sheet (S12) asks on the next Home (redesign §4 R1-5). */
  practiceVisited: boolean;
  /** The measured vocal ranges, newest first by measuredAt, at most 20 (redesign §6 R3-4); the first is the current one. */
  rangeTests: readonly RangeTest[];
  /** The safety cap and the records of the warm-up program, in one field so a write keeps them together (redesign §6 R4). */
  warmupProgram: WarmupProgramState;
}

function isMidiInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 127;
}

/**
 * The stored range tests that this version can read: an entry whose comfortable range is not two MIDI integers in order
 * or whose time is not a number is dropped, a strain note that is not above the comfortable range reads as none; newest
 * first by time (of equal times the stored order), at most 20.
 */
function normalizeRangeTests(value: unknown): RangeTest[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const tests: RangeTest[] = [];
  for (const entry of value as Array<Partial<RangeTest> | null>) {
    if (!entry || !isMidiInteger(entry.comfortLow) || !isMidiInteger(entry.comfortHigh) || entry.comfortHigh < entry.comfortLow
      || typeof entry.measuredAt !== 'number' || !Number.isFinite(entry.measuredAt)) {
      continue;
    }
    const strainHigh = isMidiInteger(entry.strainHigh) && entry.strainHigh > entry.comfortHigh ? entry.strainHigh : null;
    tests.push({ comfortLow: entry.comfortLow, comfortHigh: entry.comfortHigh, strainHigh, measuredAt: entry.measuredAt });
  }
  return tests.sort((left, right) => right.measuredAt - left.measuredAt).slice(0, MAX_RANGE_TESTS);
}

/**
 * The source of a song added from a file, or of a warm-up the app generates. Records saved before YouTube songs
 * (redesign §7 R2-1) have no kind and read as file sources as they were stored.
 */
export interface FileTemplateSource {
  kind?: 'file';
  name: string;
  mimeType: string;
  durationSec: number;
  sizeBytes: number;
  decodeStatus: DecodeStatus;
  blobKey: string | null;
  waveformPeaks?: number[];
}

/**
 * The source of a song added from a YouTube link (redesign §7 R2-1): the video id, the oEmbed title ('' until one
 * was read) and the length the player told (0 until it played once). No file, thumbnail or audio is kept. `unplayable`
 * is why the player last could not play the video (removed, or blocked in other apps); a song stored without it is playable.
 */
export interface YouTubeTemplateSource {
  kind: 'youtube';
  videoId: string;
  title: string;
  durationSec: number;
  blobKey: null;
  unplayable?: YouTubeUnplayableReason;
}

export type YouTubeUnplayableReason = 'removed' | 'blocked';

export type TemplateSource = FileTemplateSource | YouTubeTemplateSource;

export type YouTubePracticeTemplate = PracticeTemplate & { source: YouTubeTemplateSource };

/** Whether a template is a song added from a YouTube link. */
export function isYouTubeTemplate(template: PracticeTemplate): template is YouTubePracticeTemplate {
  return template.source.kind === 'youtube';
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
  /** Named ranges of a song (redesign §5-5); absent on songs that never saved one. */
  sections?: SavedSection[];
  /** When the template last opened in Practice (redesign §4 R1-4 최근 연습 시각); absent when never. */
  lastPracticedAt?: number;
  createdAt: number;
  updatedAt: number;
}

export interface RecordingDraft {
  id: string;
  /** Null for a take sung without a song (redesign §4 R1-4 그냥 불러 보기). */
  templateId: string | null;
  mimeType: string;
  hasVideo: boolean;
  width: number | null;
  height: number | null;
  frameRate: number | null;
  audioBitrate: number;
  durationMs: number;
  createdAt: number;
}

export type TakeMode = 'section' | 'whole' | 'free';
export type TakeSource = 'file' | 'youtube' | null;

/**
 * What a recording knows about how it was sung (redesign §6 R3-1 테이크 모델), so a result or a comparison can
 * line it up with the song. Only 'section' takes carry a section and the pass start in the audio.
 */
export interface TakeInfo {
  mode: TakeMode;
  /** The A–B seconds of the repeat that was recorded; null for every other mode. */
  section: { startSec: number; endSec: number } | null;
  semitones: number;
  tempoRate: number;
  source: TakeSource;
  /** A copy of the reference events over the section at the start of the take, at the original pitch. */
  reference: ReferencePitchEvent[];
  /** Milliseconds from the start of the recorded audio to the start of the pass; null when not a section take. */
  passStartAudioMs: number | null;
}

/** The take of a recording sung without a song, and what a recording without valid take information reads as. */
export const FREE_TAKE: TakeInfo = {
  mode: 'free',
  section: null,
  semitones: 0,
  tempoRate: 1,
  source: null,
  reference: [],
  passStartAudioMs: null
};

export interface LocalRecording extends RecordingDraft {
  blob: Blob;
  isFinal: boolean;
  pitchSamples: DetectedPitch[];
  /** Absent only on a recording read as stored before the take model; every read fills it (see takeOf). */
  take?: TakeInfo;
}

export interface RecordingSummary {
  id: string;
  /** Null for a take sung without a song; a deleted song keeps its id with a null name. */
  templateId: string | null;
  templateName: string | null;
  hasVideo: boolean;
  durationMs: number;
  sizeBytes: number;
  createdAt: number;
}

/** A saved recording as the history lists it (redesign §6 R3-3): its take and pitch samples, never its audio. */
export interface HistoryRecord {
  id: string;
  templateId: string | null;
  createdAt: number;
  durationMs: number;
  hasVideo: boolean;
  take: TakeInfo;
  pitchSamples: DetectedPitch[];
  /** The song or warm-up the recording belongs to; null when it has none or it was deleted. */
  template: { name: string; kind: TemplateKind; sections: SavedSection[] } | null;
}

/** What Home's resume card reads of a stored take: when it was sung, how, and its pitch samples; never the audio. */
export type StoredTake = Pick<HistoryRecord, 'id' | 'templateId' | 'createdAt' | 'take' | 'pitchSamples'>;

interface BlobEntry {
  key: string;
  blob?: Blob;
  bytes?: ArrayBuffer;
  mimeType?: string;
}

interface LastPracticeEntry {
  id: typeof LAST_PRACTICE_ID;
  templateId: string;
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
        // Version 3: find a song's recordings without reading them all. Existing recordings stay as they are.
        const recordings = request.transaction?.objectStore(RECORDING_STORE);
        if (recordings && !recordings.indexNames.contains(RECORDING_BY_TEMPLATE_INDEX)) {
          recordings.createIndex(RECORDING_BY_TEMPLATE_INDEX, 'templateId');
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
    const templateStore = transaction.objectStore(TEMPLATE_STORE);
    const stored = (await requestAsPromise(templateStore.get(template.id))) as PracticeTemplate | undefined;
    // Always persist the tempoRate key (structured clone keeps an explicit
    // undefined) so only records saved before the slow-practice feature lack
    // it and fall back to the original tempo on load.
    templateStore.put(withStoredOwnFields({ ...template, tempoRate: template.tempoRate }, stored));
    if (sourceEntry) {
      transaction.objectStore(BLOB_STORE).put(sourceEntry);
    }
    await transactionAsPromise(transaction);
  }

  /**
   * Returns the stored template with this id, creating it from `template` in
   * the same transaction when none is stored; a stored one is never overwritten.
   */
  async ensureTemplate(template: PracticeTemplate): Promise<PracticeTemplate> {
    const transaction = this.database.transaction(TEMPLATE_STORE, 'readwrite');
    const templateStore = transaction.objectStore(TEMPLATE_STORE);
    const stored = (await requestAsPromise(templateStore.get(template.id))) as PracticeTemplate | undefined;
    const record = stored ?? withStoredOwnFields({ ...template, tempoRate: template.tempoRate }, undefined);
    if (!stored) {
      templateStore.put(record);
    }
    await transactionAsPromise(transaction);
    return normalizeTemplate(record);
  }

  /**
   * Returns the YouTube song of the template's video when one is stored, or stores the template as a new song, in
   * one transaction, so adding the same video twice makes one song (redesign §7 R2-1 진입).
   */
  async ensureYouTubeTemplate(template: PracticeTemplate): Promise<{ template: PracticeTemplate; created: boolean }> {
    if (!isYouTubeTemplate(template)) {
      throw new Error('YouTube 곡이 아닙니다.');
    }
    const transaction = this.database.transaction(TEMPLATE_STORE, 'readwrite');
    const templateStore = transaction.objectStore(TEMPLATE_STORE);
    const stored = (await requestAsPromise(templateStore.getAll())) as PracticeTemplate[];
    const existing = stored.find((candidate) => isYouTubeTemplate(candidate) && candidate.source.videoId === template.source.videoId);
    const record = existing ?? withStoredOwnFields({ ...template, tempoRate: template.tempoRate }, undefined);
    if (!existing) {
      templateStore.put(record);
    }
    await transactionAsPromise(transaction);
    return { template: normalizeTemplate(record), created: !existing };
  }

  /**
   * Fills in what the player and oEmbed tell of a stored YouTube song (redesign §7 R2-1), writing only these
   * fields: the first length above 0, the first non-empty title, and the name made from that title while the song
   * is still named "YouTube video" in one of the six languages. A missing song or a file song is rejected
   * (TemplateNotFoundError).
   */
  async updateYouTubeSource(templateId: string, update: { durationSec?: number; title?: string }): Promise<PracticeTemplate> {
    const transaction = this.database.transaction(TEMPLATE_STORE, 'readwrite');
    const templateStore = transaction.objectStore(TEMPLATE_STORE);
    const template = (await requestAsPromise(templateStore.get(templateId))) as PracticeTemplate | undefined;
    if (!template || !isYouTubeTemplate(template)) {
      transaction.abort();
      throw createTemplateNotFoundError();
    }
    const source = { ...template.source };
    let name = template.name;
    if (update.durationSec !== undefined && Number.isFinite(update.durationSec) && update.durationSec > 0 && source.durationSec <= 0) {
      source.durationSec = update.durationSec;
    }
    const title = update.title?.trim() ?? '';
    if (title !== '' && source.title === '') {
      source.title = title;
      if (YOUTUBE_VIDEO_NAMES.includes(name)) {
        name = youtubeSongName(title, name);
      }
    }
    const updatedTemplate: PracticeTemplate = { ...template, name, source };
    templateStore.put(updatedTemplate);
    await transactionAsPromise(transaction);
    return normalizeTemplate(updatedTemplate);
  }

  /**
   * Stores why the player could not play a YouTube song's video, or clears the mark with null (redesign §7 R2-1
   * unplayable songs), writing only this field. A missing song or a file song is rejected (TemplateNotFoundError).
   */
  async updateYouTubeUnplayable(templateId: string, unplayable: YouTubeUnplayableReason | null): Promise<PracticeTemplate> {
    const transaction = this.database.transaction(TEMPLATE_STORE, 'readwrite');
    const templateStore = transaction.objectStore(TEMPLATE_STORE);
    const template = (await requestAsPromise(templateStore.get(templateId))) as PracticeTemplate | undefined;
    if (!template || !isYouTubeTemplate(template)) {
      transaction.abort();
      throw createTemplateNotFoundError();
    }
    const source = { ...template.source };
    delete source.unplayable;
    if (unplayable !== null) {
      source.unplayable = unplayable;
    }
    const updatedTemplate: PracticeTemplate = { ...template, source };
    templateStore.put(updatedTemplate);
    await transactionAsPromise(transaction);
    return normalizeTemplate(updatedTemplate);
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
    return normalizeTemplate(updatedTemplate);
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
    return normalizeTemplate(updatedTemplate);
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
    return normalizeTemplate(updatedTemplate);
  }

  /**
   * Replaces the saved sections of a stored song in one transaction, keeping
   * every other field; the list is normalized against the song's source as on
   * read. A missing song or a warm-up is rejected (TemplateNotFoundError).
   */
  async updateTemplateSections(templateId: string, sections: SavedSection[], updatedAt: number): Promise<PracticeTemplate> {
    const transaction = this.database.transaction(TEMPLATE_STORE, 'readwrite');
    const templateStore = transaction.objectStore(TEMPLATE_STORE);
    const template = (await requestAsPromise(templateStore.get(templateId))) as PracticeTemplate | undefined;
    if (template?.type !== 'song') {
      transaction.abort();
      throw createTemplateNotFoundError();
    }
    const updatedTemplate = { ...template, sections: normalizeSavedSections(sections, template.source.durationSec), updatedAt };
    templateStore.put(updatedTemplate);
    await transactionAsPromise(transaction);
    return normalizeTemplate(updatedTemplate);
  }

  /**
   * Saves the key, the tempo, or both of a stored template in one transaction,
   * writing only the fields given so a key save never writes an old tempo back
   * (and the reverse). A missing template is rejected (TemplateNotFoundError).
   */
  async updateTemplatePlayback(
    templateId: string,
    playback: { semitoneShift?: number; tempoRate?: number },
    updatedAt: number
  ): Promise<PracticeTemplate> {
    const changes: Partial<Pick<PracticeTemplate, 'semitoneShift' | 'tempoRate'>> = {};
    if (playback.semitoneShift !== undefined) {
      changes.semitoneShift = playback.semitoneShift;
    }
    if (playback.tempoRate !== undefined) {
      changes.tempoRate = playback.tempoRate;
    }
    if (Object.keys(changes).length === 0) {
      throw new Error('저장할 키나 속도가 없습니다.');
    }
    const transaction = this.database.transaction(TEMPLATE_STORE, 'readwrite');
    const templateStore = transaction.objectStore(TEMPLATE_STORE);
    const template = (await requestAsPromise(templateStore.get(templateId))) as PracticeTemplate | undefined;
    if (!template) {
      transaction.abort();
      throw createTemplateNotFoundError();
    }
    const updatedTemplate = { ...template, ...changes, updatedAt };
    templateStore.put(updatedTemplate);
    await transactionAsPromise(transaction);
    return normalizeTemplate(updatedTemplate);
  }

  /**
   * Writes the waveform of a stored file song (redesign §5-5 파형, 2026-11-28), keeping every other field and the update
   * time. A missing template, a warm-up or a YouTube song is rejected (TemplateNotFoundError).
   */
  async updateTemplateWaveformPeaks(templateId: string, peaks: number[]): Promise<PracticeTemplate> {
    const transaction = this.database.transaction(TEMPLATE_STORE, 'readwrite');
    const templateStore = transaction.objectStore(TEMPLATE_STORE);
    const template = (await requestAsPromise(templateStore.get(templateId))) as PracticeTemplate | undefined;
    if (template?.type !== 'song' || template.source.kind === 'youtube') {
      transaction.abort();
      throw createTemplateNotFoundError();
    }
    const updatedTemplate: PracticeTemplate = { ...template, source: { ...template.source, waveformPeaks: peaks } };
    templateStore.put(updatedTemplate);
    await transactionAsPromise(transaction);
    return normalizeTemplate(updatedTemplate);
  }

  /**
   * Saves when a song or warm-up last opened in Practice, writing only that
   * field (not the update time). A missing template is rejected
   * (TemplateNotFoundError) instead of created.
   */
  async updateTemplateLastPracticedAt(templateId: string, at: number): Promise<PracticeTemplate> {
    const transaction = this.database.transaction(TEMPLATE_STORE, 'readwrite');
    const templateStore = transaction.objectStore(TEMPLATE_STORE);
    const template = (await requestAsPromise(templateStore.get(templateId))) as PracticeTemplate | undefined;
    if (!template) {
      transaction.abort();
      throw createTemplateNotFoundError();
    }
    const updatedTemplate = { ...template, lastPracticedAt: at };
    templateStore.put(updatedTemplate);
    await transactionAsPromise(transaction);
    return normalizeTemplate(updatedTemplate);
  }

  /**
   * Replaces the reference events from A up to (not including) B of a stored song with the guide events of a take,
   * keeping every event outside, in one transaction (the events are read, changed and written together, so a save
   * of another section cannot be lost). A missing song or a warm-up is rejected (TemplateNotFoundError).
   */
  async replaceTemplateReferenceInSection(
    templateId: string,
    section: { startSec: number; endSec: number },
    guide: readonly ReferencePitchEvent[],
    updatedAt: number
  ): Promise<PracticeTemplate> {
    return this.rewriteTemplateReference(templateId, updatedAt, (events) => replaceReferenceInSection(events, section, guide));
  }

  /**
   * Removes the reference events of one origin from A up to (not including) B of a stored song in one transaction.
   * A missing song or a warm-up is rejected (TemplateNotFoundError).
   */
  async removeTemplateReferenceOrigin(
    templateId: string,
    section: { startSec: number; endSec: number },
    origin: ReferenceOrigin,
    updatedAt: number
  ): Promise<PracticeTemplate> {
    return this.rewriteTemplateReference(templateId, updatedAt, (events) => removeOriginInSection(events, section, origin));
  }

  private async rewriteTemplateReference(
    templateId: string,
    updatedAt: number,
    change: (events: readonly ReferencePitchEvent[]) => ReferencePitchEvent[]
  ): Promise<PracticeTemplate> {
    const transaction = this.database.transaction(TEMPLATE_STORE, 'readwrite');
    const templateStore = transaction.objectStore(TEMPLATE_STORE);
    const template = (await requestAsPromise(templateStore.get(templateId))) as PracticeTemplate | undefined;
    if (template?.type !== 'song') {
      transaction.abort();
      throw createTemplateNotFoundError();
    }
    const updatedTemplate = { ...template, referencePitches: change(template.referencePitches ?? []), updatedAt };
    templateStore.put(updatedTemplate);
    await transactionAsPromise(transaction);
    return normalizeTemplate(updatedTemplate);
  }

  /**
   * Deletes a template with its source Blob, its recordings (finished ones, unfinished drafts and their chunks), and
   * the last practice song when it is this one, all in one transaction: a failure part-way changes nothing.
   */
  async deleteTemplate(templateId: string): Promise<void> {
    const transaction = this.database.transaction(
      [TEMPLATE_STORE, BLOB_STORE, APP_SETTINGS_STORE, RECORDING_STORE, ACTIVE_RECORDING_STORE, RECORDING_CHUNK_STORE],
      'readwrite'
    );
    try {
      const templateStore = transaction.objectStore(TEMPLATE_STORE);
      const settingsStore = transaction.objectStore(APP_SETTINGS_STORE);
      const template = (await requestAsPromise(templateStore.get(templateId))) as PracticeTemplate | undefined;
      if (template?.source.blobKey) {
        transaction.objectStore(BLOB_STORE).delete(template.source.blobKey);
      }
      templateStore.delete(templateId);
      const lastPractice = (await requestAsPromise(settingsStore.get(LAST_PRACTICE_ID))) as Partial<LastPracticeEntry> | undefined;
      if (lastPractice?.templateId === templateId) {
        settingsStore.delete(LAST_PRACTICE_ID);
      }
      await this.deleteRecordingsOfTemplate(transaction, templateId);
    } catch (error) {
      transaction.abort();
      throw error;
    }
    await transactionAsPromise(transaction);
  }

  private async deleteRecordingsOfTemplate(transaction: IDBTransaction, templateId: string): Promise<void> {
    const recordingStore = transaction.objectStore(RECORDING_STORE);
    const activeStore = transaction.objectStore(ACTIVE_RECORDING_STORE);
    const chunkStore = transaction.objectStore(RECORDING_CHUNK_STORE);
    const finished = (await requestAsPromise(
      recordingStore.index(RECORDING_BY_TEMPLATE_INDEX).getAllKeys(templateId)
    )) as string[];
    const drafts = (await requestAsPromise(activeStore.getAll())) as ActiveRecording[];
    const recordingIds = [...finished, ...drafts.filter((active) => active.draft.templateId === templateId).map((active) => active.id)];
    for (const recordingId of recordingIds) {
      const chunkKeys = (await requestAsPromise(chunkStore.index('byRecordingId').getAllKeys(recordingId))) as string[];
      for (const chunkKey of chunkKeys) {
        chunkStore.delete(chunkKey);
      }
      recordingStore.delete(recordingId);
      activeStore.delete(recordingId);
    }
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
      showReference: typeof saved?.showReference === 'boolean' ? saved.showReference : true,
      onboardingCompleted: saved?.onboardingCompleted === true,
      practiceVisited: saved?.practiceVisited === true,
      rangeTests: normalizeRangeTests(saved?.rangeTests),
      warmupProgram: normalizeWarmupProgramState(saved?.warmupProgram)
    };
  }

  async saveAppSettings(settings: AppSettings): Promise<void> {
    const transaction = this.database.transaction(APP_SETTINGS_STORE, 'readwrite');
    transaction.objectStore(APP_SETTINGS_STORE).put(settings);
    await transactionAsPromise(transaction);
  }

  /** The id of the last song opened in Practice (redesign §5-5 이어서 연습), or null when none or unreadable is stored. */
  async getLastPracticeTemplateId(): Promise<string | null> {
    const transaction = this.database.transaction(APP_SETTINGS_STORE, 'readonly');
    const entry = await requestAsPromise(transaction.objectStore(APP_SETTINGS_STORE).get(LAST_PRACTICE_ID));
    await transactionAsPromise(transaction);
    const templateId = (entry as Partial<LastPracticeEntry> | undefined)?.templateId;
    return typeof templateId === 'string' ? templateId : null;
  }

  async setLastPracticeTemplateId(templateId: string): Promise<void> {
    const transaction = this.database.transaction(APP_SETTINGS_STORE, 'readwrite');
    const entry: LastPracticeEntry = { id: LAST_PRACTICE_ID, templateId };
    transaction.objectStore(APP_SETTINGS_STORE).put(entry);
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
      const storedType = isYouTubeTemplate(template) ? '' : template.source.mimeType;
      return new Blob([source.bytes], { type: source.mimeType ?? storedType });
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
    pitchSamples: readonly DetectedPitch[] = [],
    take: TakeInfo = FREE_TAKE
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
      pitchSamples: [...pitchSamples],
      take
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

  /**
   * The section takes recorded on a song (redesign §6 R3-2), oldest first, with their pitch samples and take but
   * without the audio. Whole and free recordings and recordings stored before the take model are not takes to review.
   */
  async listSectionTakes(templateId: string): Promise<ReviewTake[]> {
    const transaction = this.database.transaction(RECORDING_STORE, 'readonly');
    const recordings = (await requestAsPromise(
      transaction.objectStore(RECORDING_STORE).index(RECORDING_BY_TEMPLATE_INDEX).getAll(templateId)
    )) as LocalRecording[];
    await transactionAsPromise(transaction);
    return recordings
      .map(normalizeRecording)
      .filter((recording) => recording.take?.mode === 'section')
      .map((recording) => ({
        id: recording.id,
        createdAt: recording.createdAt,
        templateId,
        take: takeOf(recording),
        pitchSamples: recording.pitchSamples
      }))
      .sort((left, right) => left.createdAt - right.createdAt);
  }

  /**
   * Every recording of one song, newest first, with its take and pitch samples but without the audio (redesign §12-7,
   * Home's resume card): whole, free and legacy recordings are listed with their take as it reads. Read through the
   * templateId index, so the takes of other songs are never loaded.
   */
  async listTemplateTakes(templateId: string): Promise<StoredTake[]> {
    const transaction = this.database.transaction(RECORDING_STORE, 'readonly');
    const recordings = (await requestAsPromise(
      transaction.objectStore(RECORDING_STORE).index(RECORDING_BY_TEMPLATE_INDEX).getAll(templateId)
    )) as LocalRecording[];
    await transactionAsPromise(transaction);
    return recordings
      .map(normalizeRecording)
      .map((recording) => ({
        id: recording.id,
        templateId,
        createdAt: recording.createdAt,
        take: takeOf(recording),
        pitchSamples: recording.pitchSamples
      }))
      .sort((left, right) => right.createdAt - left.createdAt);
  }

  /**
   * Every saved recording, newest first, with its take and pitch samples and the song it belongs to. The audio is
   * never read: IndexedDB hands out a record whole, so the samples come with it, but the blob stays a handle.
   */
  async listHistory(): Promise<HistoryRecord[]> {
    const transaction = this.database.transaction([RECORDING_STORE, TEMPLATE_STORE], 'readonly');
    const recordings = (await requestAsPromise(transaction.objectStore(RECORDING_STORE).getAll())) as LocalRecording[];
    const templates = (await requestAsPromise(transaction.objectStore(TEMPLATE_STORE).getAll())) as PracticeTemplate[];
    await transactionAsPromise(transaction);
    const known = new Map(templates.map((template) => [template.id, template]));
    return recordings
      .map(normalizeRecording)
      .map((recording) => {
        const template = recording.templateId === null ? undefined : known.get(recording.templateId);
        return {
          id: recording.id,
          templateId: recording.templateId,
          createdAt: recording.createdAt,
          durationMs: recording.durationMs,
          hasVideo: recording.hasVideo,
          take: takeOf(recording),
          pitchSamples: recording.pitchSamples,
          template: template ? { name: template.name, kind: template.type, sections: template.sections ?? [] } : null
        };
      })
      .sort((left, right) => right.createdAt - left.createdAt);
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
        templateName: recording.templateId === null ? null : templateNames.get(recording.templateId) ?? null,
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

    // A draft left by a crash carries no take information and reads as a free take (redesign §6 R3-1).
    return normalizeRecording({
      ...active.draft,
      blob: new Blob(chunks.map((chunk) => chunk.blob), { type: active.draft.mimeType }),
      isFinal: false,
      pitchSamples: []
    });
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
  const pitchSamples = (recording.pitchSamples ?? []).map((sample) => ({
    ...sample,
    sourceTimeSec: isFiniteNumber(sample.sourceTimeSec) ? sample.sourceTimeSec : null
  }));
  return { ...recording, pitchSamples, take: takeOf(recording) };
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isValidSection(section: unknown): section is { startSec: number; endSec: number } {
  const candidate = section as { startSec?: unknown; endSec?: unknown } | null;
  return (
    typeof candidate === 'object' &&
    candidate !== null &&
    isFiniteNumber(candidate.startSec) &&
    isFiniteNumber(candidate.endSec) &&
    candidate.endSec > candidate.startSec
  );
}

/**
 * The take information of a recording: its own when valid, a free take for a recording stored before the take
 * model or holding information this version cannot read (a section take without a usable section included).
 * The start of the pass in the audio reads as null when not finite; a whole or free take has neither it nor a section.
 * The reference copy reads without the `analysis` events of an earlier version, like a song's reference.
 */
export function takeOf(recording: Pick<LocalRecording, 'take'>): TakeInfo {
  const stored: unknown = recording.take;
  if (typeof stored !== 'object' || stored === null) {
    return { ...FREE_TAKE, reference: [] };
  }
  const { mode, section, semitones, tempoRate, source, reference, passStartAudioMs } = stored as Partial<Record<keyof TakeInfo, unknown>>;
  const isSection = mode === 'section';
  if (
    !(isSection || mode === 'whole' || mode === 'free') ||
    (isSection && !isValidSection(section)) ||
    !isFiniteNumber(semitones) ||
    !isFiniteNumber(tempoRate) ||
    tempoRate <= 0 ||
    !(source === 'file' || source === 'youtube' || source === null) ||
    !Array.isArray(reference)
  ) {
    return { ...FREE_TAKE, reference: [] };
  }
  return {
    mode,
    section: isSection && isValidSection(section) ? { startSec: section.startSec, endSec: section.endSec } : null,
    semitones,
    tempoRate,
    source,
    reference: withoutAnalysisEvents(reference as ReferencePitchEvent[]),
    passStartAudioMs: isSection && isFiniteNumber(passStartAudioMs) ? passStartAudioMs : null
  };
}

function normalizeTemplate(template: PracticeTemplate): PracticeTemplate {
  const sorted = withReferencePitchesInTimeOrder(template);
  // Records saved before sections lack the key and keep lacking it (readers use `?? []`).
  const withSections = sorted.sections === undefined
    ? sorted
    : { ...sorted, sections: normalizeSavedSections(sorted.sections, sorted.source.durationSec) };
  if ('tempoRate' in withSections) {
    return withSections;
  }
  // Records saved before the slow-practice feature lack the tempoRate key
  // entirely and must keep playing at the original tempo.
  return { ...withSections, tempoRate: 1 };
}

// A save of the other fields never changes the stored sections or recent
// practice time, which have their own writes: the record keeps the ones
// already stored, and a new template starts without any.
function withStoredOwnFields(template: PracticeTemplate, stored: PracticeTemplate | undefined): PracticeTemplate {
  const record = { ...template };
  delete record.sections;
  const withSections = stored?.sections === undefined ? record : { ...record, sections: stored.sections };
  return withStoredLastPracticedAt(withSections, stored);
}

function withStoredLastPracticedAt(template: PracticeTemplate, stored: PracticeTemplate | undefined): PracticeTemplate {
  const record = { ...template };
  delete record.lastPracticedAt;
  return stored?.lastPracticedAt === undefined ? record : { ...record, lastPracticedAt: stored.lastPracticedAt };
}

// Reference lookups rely on time order, so every returned template lists its
// reference events by time (stable; non-finite times last). The app no longer
// analyses songs (redesign §4 R1-4 자동 기준 분석 제거), so the `analysis` events
// an earlier version stored are left out: a song that only had them reads as a
// song without a reference. Only the returned object changes: the stored
// record keeps its events as saved, unfiltered.
function withReferencePitchesInTimeOrder(template: PracticeTemplate): PracticeTemplate {
  if (!template.referencePitches) {
    return template;
  }
  const referencePitches = withoutAnalysisEvents(template.referencePitches).sort((left, right) => {
    const leftFinite = Number.isFinite(left.timeSec);
    const rightFinite = Number.isFinite(right.timeSec);
    if (leftFinite && rightFinite) {
      return left.timeSec - right.timeSec;
    }
    return leftFinite === rightFinite ? 0 : leftFinite ? -1 : 1;
  });
  return { ...template, referencePitches };
}

function withoutAnalysisEvents(events: readonly ReferencePitchEvent[]): ReferencePitchEvent[] {
  return events.filter((event) => event.origin !== 'analysis');
}

function normalizeCalibration(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) {
    return 0;
  }
  return Math.max(-100, Math.min(100, Math.round(value)));
}
