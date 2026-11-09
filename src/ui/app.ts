import type { PlaybackFailureReason, PracticeStartInput, PracticeTemplateUpdateInput } from '../app-runtime';
import { isNativeApp, privacyPolicyHref, type IsolatedAdFrame } from '../privacy';
import { isRangeLongEnough, moveSegmentEdge, practiceRange, segmentForStorage, type Segment, type SegmentEdge } from '../domain/models';
import {
  commitRangeEdge,
  dragRangeEdge,
  findMatchingSection,
  MAX_SAVED_SECTIONS,
  MAX_SECTION_MEMO_LENGTH,
  MAX_SECTION_NAME_LENGTH,
  nextSectionNumber,
  pickNearerHandle,
  tapRangeEdge,
  truncateCodePoints,
  type SavedSection
} from '../domain/sections';
import { MAX_WARMUP_PASSES } from '../domain/music';
import { MAX_SONG_NAME_LENGTH } from '../domain/library';
import { BUILTIN_WARMUP_ID, warmupEditorValues, type WarmupTemplateInput } from '../practice/warmup-template';
import type { SettingsField } from '../settings/settings-persistence';
import { isDeleteDatabaseBlockedError, isRecordingNotFoundError, isTemplateNotFoundError, type AdConsent, type LocalRecording, type PracticeTemplate, type RecordingSummary, type ThemePreference } from '../storage/local-store';
import type { PitchTarget } from '../audio/pitch';
import type { PitchShiftCapability, PitchShiftFailureReason } from '../audio/pitch-shift';
import { dropShortReferenceExcursions, heldReferenceMidiAt, normalizeReferencePitchEvents, type ReferencePitchEvent } from '../practice/reference-pitch';
import { createLiveVerdictTracker, type LiveVerdict, type LiveVerdictTracker } from '../practice/live-verdict';
import { createOctaveNoticeTracker, summarizeTake, targetDeviationCents, targetPitchStatus, type OctaveNotice, type OctaveNoticeTracker, type TakeSection, type TakeSummary } from '../practice/target-pitch';
import {
  advancePitchViewport,
  createFixedPitchViewport,
  createPitchViewport,
  fitPitchViewportToMidi,
  LANE_PAST_MS,
  laneNowX,
  midiToNote,
  pitchAxisLabels,
  projectReferencePitchLine,
  projectPitchWindow,
  projectUpcomingReferenceBlocks,
  replayPitchViewports,
  summarizePitchRange,
  type LaneFrame,
  type PitchRangeSummary,
  type PitchViewport
} from './pitch-chart';
import { formatNoteName, isNoteNotation, type NoteNotation } from './note-notation';
import { sheetFocusables, trapSheetFocus } from './bottom-sheet';
import {
  DEFAULT_LANE_SIZE,
  escapeAttribute,
  escapeHtml,
  keyRowMarkup,
  laneFrameOf,
  pitchAxisMarkup,
  practiceHeaderMarkup,
  practiceLaneMarkup,
  practiceSettingsSheetMarkup,
  practiceFailureLineMarkup,
  practiceTransportMarkup,
  rangeSheetMarkup,
  rangeText,
  sectionCardMarkup,
  sectionChipsMarkup,
  sectionSaveRowMarkup,
  sheetRowMarkup,
  songMediaMarkup,
  updateAbButtons,
  updateKeyPending,
  updatePracticeMedia,
  updateRecordingControls,
  updateTransportPlayback,
  warmupMediaMarkup,
  updateReferenceRerun,
  type LaneSize,
  type PlaybackState,
  type PracticeKind,
  type PracticeMicrophoneState,
  type PracticeSheet,
  type SectionPanelState
} from './practice-screen';
import { homeScreenMarkup, tabBarMarkup, type TabView } from './home-screen';
import { addSongSheetMarkup, mySongsScreenMarkup, type SongTakes } from './my-songs-screen';
import { formatPracticeTime, parsePracticeTime } from './time';
import {
  appSourceCopy,
  builtinWarmupName,
  CatalogCopyError,
  libraryCopy,
  nativeAdCopy,
  localizedDocumentTitle,
  localizeAppCopy,
  noteNotationCopy,
  playbackFailureMessage,
  practicePassLabel,
  practiceRestLabel,
  practiceScreenCopy,
  practiceTargetStatus,
  resolveAppLocale,
  sectionCopy,
  settingsDataCopy,
  takeSummaryCopy,
  uiFeedbackMessage,
  warmupDefaultName,
  warmupIntervalLabel,
  type SettingsDataCopy,
  type UiFeedbackMessageKey,
  type AppLocale,
  type LanguagePreference
} from '../i18n/catalog';
import {
  createSongEditorDraft,
  updateSongEditorDraft,
  type SongEditorDraft
} from './editor-draft';

type View = 'launch' | 'ad-choice' | 'home' | 'my-songs' | 'editor' | 'warmup-editor' | 'practice' | 'result-audio' | 'result-video' | 'settings';
export type AppViewName = View;
/** 'android' is the Capacitor Android app, which shows Google AdMob ads (Native app ads); every other build is 'web'. */
export type AppPlatform = 'web' | 'android';
type PracticeViewTemplate = Pick<PracticeTemplate, 'name' | 'semitoneShift' | 'tempoRate' | 'loopCount' | 'restSeconds' | 'referencePitches'> & {
  /** A song, a warm-up, or free sing without a song (redesign §4 R1-4). */
  type: PracticeKind;
  /**
   * The stored references with short excursions dropped, read by the Practice
   * lane and viewport fit only (redesign §9.6); a save writes `referencePitches`.
   */
  practiceReferencePitches?: ReferencePitchEvent[];
  id?: string;
  segment?: PracticeTemplate['segment'];
  /** The decoded source length a song's range moves within (Practice range fine-tune 2). */
  sourceDurationSec?: number;
  /** The stored waveform of a song, drawn in the practice media area (redesign §5-1 R1-1). */
  waveformPeaks?: readonly number[];
};
/**
 * The outcome of a practice save of the range, the saved sections, the key or the tempo; 'superseded' means a newer
 * change of the same kind saves the latest value instead.
 */
type PracticeSaveResult = PracticeTemplate | SavedWithStaleList | 'superseded';
type RecordingMode = 'audio' | 'camera';
// The page a result view returns to (redesign §4 R1-4): the tab Practice was opened from after a recording, Home after
// a recovery, My songs for a take opened there (each the last tab shown), Settings for a saved recording opened there.
type ResultOrigin = 'tab' | 'settings';
// The check of a result's local Blob with its media element (truthfulness 3).
type ResultMediaState = 'verifying' | 'playable' | 'error';

const PRACTICE_VIEWPORT_HIGHEST_MIDIS = [48, 50, 52, 53, 55, 57, 59, 60, 62, 64, 65, 67, 69, 71, 72, 74, 76, 77, 79, 81, 83, 84] as const;
// The result review chart's plotting area inside its 400 x 180 view box.
const RESULT_PITCH_CHART_FRAME: LaneFrame = { width: 342, height: 150, left: 48, top: 14 };
// Redesign §5-3 R1-2: the Practice lane curve by class, its line width and the radius of a
// single-frame dot (the untargeted ones keep the current 4 px line and 3.5 px dot).
const LIVE_CURVE_ON_CENTS = 30;
const LIVE_CURVE_STROKE: Readonly<Record<LiveCurveClass, { width: string; radius: string }>> = {
  on: { width: '5', radius: '4' },
  off: { width: '3', radius: '3' },
  untargeted: { width: '4', radius: '3.5' }
};
const TEMPO_PERCENT_MIN = 50;
const TEMPO_PERCENT_MAX = 100;
const TEMPO_PERCENT_STEP = 5;
// How long the delete button of a saved section asks to confirm (redesign §5-5 R1-3).
const SECTION_DELETE_CONFIRM_MS = 3_000;
const PRACTICE_RANGE_MOVES = new Map<string, { edge: SegmentEdge; direction: -1 | 1 }>([
  ['range-start-earlier', { edge: 'start', direction: -1 }],
  ['range-start-later', { edge: 'start', direction: 1 }],
  ['range-end-earlier', { edge: 'end', direction: -1 }],
  ['range-end-later', { edge: 'end', direction: 1 }]
]);
// Short alias for the Korean source copy referenced throughout the render templates.
const S = appSourceCopy;
// The status line each view renders; a view without one shows no status message.
// The media check has its own line on the result view, so action messages never replace it.
const RESULT_MEDIA_STATUS: Record<ResultMediaState, string> = {
  verifying: S.verifyingResultMessage,
  playable: S.resultPlayable,
  error: S.resultPreviewUnavailable
};
const STATUS_LINE_SELECTORS: Partial<Record<View, string>> = {
  home: '.home-message',
  'my-songs': '.my-songs-message',
  editor: '.form-message',
  'warmup-editor': '.form-message',
  practice: '.practice-message',
  'result-audio': '[data-result-message]',
  'result-video': '[data-result-message]',
  settings: '.settings-message'
};
const SETTINGS_SAVE_FAILURE_KEYS: Record<SettingsField, UiFeedbackMessageKey> = {
  theme: 'settings-theme-save-failed',
  language: 'settings-language-save-failed',
  adConsent: 'settings-ad-consent-save-failed',
  microphoneCalibrationCents: 'settings-calibration-save-failed',
  noteNotation: 'settings-notation-save-failed',
  showReference: 'settings-reference-display-save-failed'
};

export interface LocalPracticeApp {
  navigate(view: Exclude<View, 'launch' | 'ad-choice' | 'settings'>): void;
  setPlaybackState(state: PlaybackState): void;
  setPracticePass(pass: number, totalPasses?: number): void;
  setPlaybackFailure(reason: PlaybackFailureReason): void;
  setLivePitch(pitch: LivePitchView): void;
  /**
   * The key the song pass that starts now plays at, and its tempo (source seconds per second; unchanged when
   * absent): the lane draws the upcoming reference with them, not with a queued change (redesign §5-1 R1-1).
   */
  setReferenceSemitoneShift(semitoneShift: number, tempoRate?: number): void;
  /**
   * A waiting or progress notice (progressNotice: playing pass, rest, render wait, pause, background or interruption)
   * is withdrawn from the status line when playback stops (redesign §5-1 S4a); any other message stays.
   */
  setPracticeMessage(message: string, progressNotice?: boolean): void;
  setRestCountdown(countdown: RestCountdownView | null): void;
  setTemplates(templates: readonly PracticeTemplate[]): void;
  setRecoverableRecordings(recordings: readonly LocalRecording[]): void;
  setWarmupTargetNote(note: string | null): void;
  setPitchShiftCapability(capability: PitchShiftCapability): void;
  setRecordingActive(isActive: boolean): void;
  /**
   * A warm-up run started (its first pass began) or ended. The warm-up engine's run events decide it, not the transport;
   * a stop of practice and a failed play, which the engine reports no event for, end it too.
   */
  setWarmupRunActive(isActive: boolean): void;
  showRecording(recording: LocalRecording): void;
  /** The recovery list could not be loaded: Home shows that instead of the stale list until a list is set. */
  setRecoverableRecordingsUnavailable(): void;
  // Settings applied from outside the Settings controls (a reverted save).
  setTheme(theme: ThemePreference): void;
  setLanguagePreference(language: LanguagePreference): void;
  setAdConsent(consent: AdConsent): void;
  setCalibrationCents(cents: number): void;
  setNoteNotation(notation: NoteNotation): void;
  setShowReference(show: boolean): void;
  /** Says a settings change was not saved, on the status line of the current view. */
  showSettingsSaveFailure(field: SettingsField): void;
  /** Whether Settings offers Google's ad privacy options form (Android only, Native app ads 5). */
  setAdPrivacyOptionsAvailable(available: boolean): void;
  /** The last practice song was stored (or cleared): Home's resume row opens it (redesign §5-5 R1-3). */
  setLastPracticeTemplateId(id: string | null): void;
  /** The song just opened in Practice was not stored as the last practice song; Practice says so on its failure line. */
  showLastPracticeSaveFailure(): void;
  /**
   * The whole percent of the automatic reference analysis of the song in Practice, or null when none runs (redesign
   * §4 R1-4). The status line shows it only while it shows no other message; a running analysis disables the rerun.
   */
  setReferenceAnalysisProgress(percent: number | null): void;
  /** The song in Practice uses this reference from now on: its lane, estimate badge and rest note (redesign §4 R1-4). */
  setPracticeReference(templateId: string, pitches: readonly ReferencePitchEvent[]): void;
  /** A save or the analysis of the Practice visit failed; the visit says so on its failure line (redesign §4 R1-4). */
  showPracticeVisitFailure(failure: PracticeVisitFailure): void;
  /**
   * The app's back action (Redesign 2026-11 §4, §9.1): closes an open dialog
   * like its cancel control, or does what the view's back control does.
   * 'exit' means the app has nothing left to go back to (Home, the ad choice,
   * the launch gate) and should go to the background; the view stays.
   */
  handleBack(): 'handled' | 'exit';
  destroy(): void;
}

/** A deletion or discard that succeeded but whose list could not be reloaded. */
export type ListRefreshResult = 'list-refresh-failed';

/** A failure of a Practice visit's own work: its recent practice time, its reference save or its analysis. */
export type PracticeVisitFailure = Extract<UiFeedbackMessageKey, 'last-practiced-save-failed' | 'reference-save-failed' | 'reference-analysis-failed'>;

/** A saved edit whose list could not be reloaded. */
export interface SavedWithStaleList {
  template: PracticeTemplate;
  listRefresh: ListRefreshResult;
}

interface WarmupEditorDraft {
  startNote: string;
  highestNote: string;
  stepDegrees: number;
  direction: NonNullable<WarmupTemplateInput['direction']>;
  bpm: number;
  passes: number;
  restSeconds: number;
  name: string;
}

export interface RestCountdownView {
  nextPass: number;
  remainingMs: number;
  totalMs: number;
  /**
   * The first target note of the next warm-up pass (redesign §5-1 R1-1). A song rest leaves it out: the app
   * shows the reference note held at the section start.
   */
  firstNote?: string | null;
}

export interface LivePitchView {
  timestampMs?: number;
  sourceTimeSec?: number | null;
  note: string;
  cents: number;
  confidence: number;
  voiced: boolean;
  inputLevel?: number;
  /** The frame's target note (Target-note feedback 1); none when null or absent. */
  target?: PitchTarget | null;
}

type TimestampedLivePitchView = LivePitchView & Required<Pick<LivePitchView, 'timestampMs'>>;

/**
 * How the Practice lane draws a frame (redesign §5-3 R1-2): a targeted frame whose 0.2 s average is
 * within ±30 cents is 'on' (green, 5 px), any other targeted frame 'off' (amber, 3 px); a frame without a target
 * keeps the current line ('untargeted', 4 px).
 */
type LiveCurveClass = 'on' | 'off' | 'untargeted';

type LaneSample = TimestampedLivePitchView & { curveClass: LiveCurveClass };

export interface RenderAppOptions {
  theme?: ThemePreference;
  calibrationCents?: number;
  adConsent?: AdConsent;
  pitchShiftEnabled?: boolean;
  pitchShiftReason?: PitchShiftFailureReason | null;
  showLaunchGate?: boolean;
  launchAdFrame?: IsolatedAdFrame | null;
  onDismissLaunchGate?: () => Promise<void> | void;
  onThemeChange?: (theme: ThemePreference) => Promise<void> | void;
  locale?: AppLocale;
  languagePreference?: LanguagePreference;
  onLanguageChange?: (language: LanguagePreference) => Promise<void> | void;
  onCalibrationChange?: (cents: number) => Promise<void> | void;
  onAdConsentChange?: (consent: AdConsent) => Promise<void> | void;
  /** Default 'both'. How note names are written on a Korean screen (redesign §5-2). */
  noteNotation?: NoteNotation;
  onNoteNotationChange?: (notation: NoteNotation) => Promise<void> | void;
  /** Default true. Whether Practice shows the reference notes (redesign §5-1 S4a). */
  showReference?: boolean;
  onShowReferenceChange?: (show: boolean) => Promise<void> | void;
  // A null result means the start was superseded by a later template; the view stays put.
  onStartPractice?: (input: PracticeStartInput) => Promise<PracticeTemplate | null | void> | PracticeTemplate | null | void;
  onInspectSource?: (source: File) => Promise<SourcePreview | null> | SourcePreview | null;
  onAnalyzeReferencePitches?: (
    onProgress: (ratio: number) => void,
    signal: AbortSignal,
    range: ReferenceAnalysisRange
  ) => Promise<readonly ReferencePitchEvent[]> | readonly ReferencePitchEvent[];
  // 'superseded' means a later template action replaced this edit; the view stays put.
  // null means the template (onEditTemplate) or its saved source (onLoadTemplateSource) is missing.
  onEditTemplate?: (templateId: string) => Promise<PracticeTemplate | null | 'superseded'> | PracticeTemplate | null | 'superseded';
  onLoadTemplateSource?: (templateId: string) => Promise<File | null | 'superseded'> | File | null | 'superseded';
  // A pending template open, edit or start no longer applies: the student began another view change.
  // With a template id (that template is being deleted), only an open or edit of that template is dropped.
  onCancelPendingTemplateLoad?: (templateId?: string) => void;
  onSaveTemplateEdit?: (templateId: string, input: PracticeTemplateUpdateInput) => Promise<PracticeTemplate> | PracticeTemplate;
  onSaveWarmupEdit?: (
    templateId: string,
    input: WarmupTemplateInput
  ) => Promise<PracticeTemplate | SavedWithStaleList> | PracticeTemplate | SavedWithStaleList;
  onDeleteTemplate?: (templateId: string) => Promise<ListRefreshResult | void> | ListRefreshResult | void;
  onRecoverRecording?: (recordingId: string) => Promise<LocalRecording | null> | LocalRecording | null;
  onDiscardRecoverableRecording?: (recordingId: string) => Promise<ListRefreshResult | void> | ListRefreshResult | void;
  /** Reloads the recovery list after it could not be loaded; the result arrives through setRecoverableRecordings. */
  onRetryRecoverableRecordings?: () => void;
  onTogglePlayback?: () => Promise<PlaybackState | void> | PlaybackState | void;
  onPracticeRepeatSettingsChange?: (settings: Pick<PracticeTemplate, 'loopCount' | 'restSeconds'>) => Promise<PracticeTemplate> | PracticeTemplate;
  // A moved practice range of the song in Practice; a rejection means it was not saved and the range went back to the stored one.
  onPracticeRangeChange?: (templateId: string, segment: Segment | null) => Promise<PracticeSaveResult> | PracticeSaveResult;
  /** The whole saved-section list of the song in Practice (redesign §5-5 R1-3); a rejection means it was not saved. */
  onPracticeSectionsChange?: (templateId: string, sections: SavedSection[]) => Promise<PracticeSaveResult> | PracticeSaveResult;
  /** The engine's play position in source seconds; null while nothing sounds, a render wait included (redesign §5-5 A/B). */
  playbackSourceSec?: () => number | null;
  /**
   * Practice now shows a song opened from the list, the resume row or a new start (redesign §5-5 R1-3 last practice);
   * a warm-up, a failed open and a superseded one report nothing.
   */
  onPracticeSongOpened?: (templateId: string) => void;
  /**
   * Practice now shows this template, a song or a warm-up, from any entry (redesign §4 R1-4): its visit starts, with
   * the recent practice time and the automatic reference. A failed or superseded open reports nothing.
   */
  onPracticeTemplateOpened?: (templateId: string) => void;
  /** The student left Practice, by any path; the visit's analysis stops and saves nothing (redesign §4 R1-4). */
  onPracticeVisitEnded?: () => void;
  /**
   * Adds a song from a picked file and makes it current (redesign §4 R1-4, adding a song); null means a newer open
   * superseded it, a stale list result that the song was saved but the list could not be reloaded. A rejection means
   * nothing was saved.
   */
  onAddSongFile?: (file: File) => Promise<PracticeTemplate | SavedWithStaleList | null>;
  /** Saves a song name typed in My songs (redesign §4 R1-4, renaming); a rejection means it was not saved. */
  onRenameTemplate?: (templateId: string, name: string) => Promise<PracticeTemplate | SavedWithStaleList>;
  /** Practice without a song or reference (redesign §4 R1-4, free sing); no template is current any more. */
  onStartFreeSing?: () => void;
  /** Opens the built-in warm-up, creating it once (redesign §4 R1-4, the built-in warm-up); null means superseded. */
  onStartBuiltinWarmup?: () => Promise<PracticeTemplate | null>;
  /**
   * Saves a range (null: the whole song) as the song's current range and then opens the song (redesign §4 R1-4, My songs);
   * a rejection means the range was not saved and nothing opened, null that a newer open superseded it.
   */
  onOpenTemplateWithRange?: (templateId: string, segment: Segment | null) => Promise<PracticeTemplate | null>;
  /** Makes the reference of the song in Practice again (S4a, make the reference again); ignored while an analysis runs. */
  onRerunReferenceAnalysis?: () => void;
  /** The last practice song stored on the device; Home's resume row opens it (redesign §5-5 R1-3). */
  lastPracticeTemplateId?: string | null;
  /** The last practice song could not be read at startup: Home says so in place of the resume row. */
  lastPracticeReadFailed?: boolean;
  onStartWarmup?: (input: WarmupTemplateInput) => Promise<PracticeTemplate | null | void> | PracticeTemplate | null | void;
  // A key or tempo chosen in Practice, saved to the song (redesign §5-5 R1-3); a rejection means it was not saved and the
  // session went back to the stored one.
  onSemitoneChange?: (delta: -1 | 1) => Promise<PracticeSaveResult> | PracticeSaveResult | void;
  onResetSemitone?: () => Promise<PracticeSaveResult> | PracticeSaveResult | void;
  onTempoRateChange?: (tempoRate: number) => Promise<PracticeSaveResult> | PracticeSaveResult | void;
  onStartPitchMonitor?: (onFailure: (error: unknown) => void) => Promise<void> | void;
  onToggleRecording?: (mode: RecordingMode) => Promise<boolean> | boolean;
  onExportRecording?: (recording: LocalRecording) => Promise<'shared' | 'downloaded'> | 'shared' | 'downloaded';
  onDeleteRecording?: (recordingId: string) => Promise<void> | void;
  onOpenTemplate?: (templateId: string) => Promise<PracticeTemplate | null> | PracticeTemplate | null;
  onLeavePractice?: () => Promise<boolean> | boolean;
  onListRecordings?: () => Promise<readonly RecordingSummary[]> | readonly RecordingSummary[];
  // Reads a saved recording from local storage for its result view; null means it is missing.
  onOpenSavedRecording?: (recordingId: string) => Promise<LocalRecording | null> | LocalRecording | null;
  onDeleteAllData?: () => Promise<void> | void;
  /** Default 'web'. 'android' opens on the ad choice while the choice is unknown and labels it for AdMob. */
  platform?: AppPlatform;
  /** A navigation is about to render another view (Native app ads 2). */
  onBeforeViewChange?: (next: AppViewName) => void;
  /** The initial view, and every view a navigation changed to, has been rendered. */
  onViewChange?: (view: AppViewName) => void;
  /** A confirmation dialog on My songs or Settings opened (true) or the open one closed (false). */
  onDialogOpenChange?: (open: boolean) => void;
  /** The student asked for Google's ad privacy options form in Settings. */
  onOpenAdPrivacyOptions?: () => void;
  /** A back action found nothing left to go back to: the app should go to the background (§9.1). */
  onExitRequested?: () => void;
  /**
   * Song playback is playing, a recording runs or a warm-up run is in progress
   * (true), or none of them is any more (false); reported on change (§9.2).
   */
  onPracticeActivityChange?: (active: boolean) => void;
}

/** The native ads state a view renders. */
interface NativeAdsViewState {
  platform: AppPlatform;
  privacyOptionsAvailable: boolean;
}

export interface SourcePreview {
  durationSec: number;
  waveformPeaks: readonly number[];
}

export type ReferenceAnalysisRange =
  | { kind: 'full' }
  | { kind: 'segment'; startSec: number; endSec: number };

interface RecordingViewState {
  id: string;
  localRecording: LocalRecording;
  hasVideo: boolean;
  isFinal: boolean;
  objectUrl: string;
  pitchSamples: LivePitchView[];
  /** Computed once when the recording is shown (Target-note feedback 5). */
  takeSummary: TakeSummary;
  mediaState: ResultMediaState;
}

interface SavedRecordingControls {
  // The row whose open is the student's latest view intent; it shows a busy state.
  openingId: string | null;
  // Ids whose deletion is running; their rows cannot be opened.
  deletingIds: ReadonlySet<string>;
  // The id awaiting deletion confirmation in the open dialog; its row cannot be opened either.
  pendingDeletionId: string | null;
}

interface PracticePitchRange {
  lowMidi: number | null;
  highMidi: number | null;
}

/** What the practice screen renders beyond the practice state renderView already takes (redesign §5-1 R1-1). */
interface PracticeDisplayState {
  notation: NoteNotation;
  showReference: boolean;
  laneSize: LaneSize;
  /** The progress text of the running automatic reference analysis, or null when none runs (redesign §4 R1-4). */
  referenceProgress: string | null;
}

/** What Home, My songs and the add-song sheet render beyond the lists renderView already takes (redesign §4 R1-4). */
interface LibraryViewState {
  /** The tab shown last: Practice, Settings and a result go back to it, and their back control is named after it. */
  lastTab: TabView;
  addingSong: boolean;
  addSongSheetOpen: boolean;
  addSongMessage: string;
  expandedTemplateId: string | null;
  renaming: { templateId: string; draft: string } | null;
  songTakes: SongTakes;
}

export function renderApp(root: HTMLElement, options: RenderAppOptions = {}): LocalPracticeApp {
  const platform: AppPlatform = options.platform ?? 'web';
  let view: View = initialView(platform, options);
  let theme: ThemePreference = options.theme ?? 'system';
  let locale: AppLocale = options.locale ?? 'ko';
  let languagePreference: LanguagePreference = options.languagePreference ?? locale;
  let calibrationCents = options.calibrationCents ?? 0;
  let adConsent: AdConsent = options.adConsent ?? 'unknown';
  let noteNotation: NoteNotation = options.noteNotation ?? 'both';
  let showReference = options.showReference ?? true;
  let pitchShiftEnabled = options.pitchShiftEnabled ?? true;
  let pitchShiftReason = options.pitchShiftReason ?? null;
  let selectedSource: File | null = null;
  let sourcePreview: SourcePreview | null = null;
  let sourcePreviewObjectUrl: string | null = null;
  let rangePreviewActive = false;
  let practiceTemplate: PracticeViewTemplate = {
    name: localizeAppCopy(locale, S.newSongPracticeName),
    type: 'song',
    semitoneShift: 0,
    loopCount: 3,
    restSeconds: 2
  };
  // The range last stored for the song in Practice; a failed range save shows it again.
  let practiceRangeStored: Segment | null = null;
  // The save failure of this Practice visit (range, sections, key, tempo, last practice song) or the A/B notice, on the
  // practice failure line apart from the status line and mirrored in the sheets (redesign §5-5 R1-3).
  let practiceFailureMessage = '';
  // The saved sections of the song in Practice as shown, and as last stored; a failed save shows the stored ones again.
  let practiceSections: SavedSection[] = [];
  let practiceSectionsStored: SavedSection[] = [];
  // The key and tempo last stored for the song in Practice; a failed save shows them again.
  let practiceKeyStored = 0;
  let practiceTempoStored = 1;
  // The name and memo typed in the current section card for the section they belong to, and the name typed in the
  // save row: a redraw keeps them, and only the end of an input saves them.
  let sectionDrafts: { sectionId: string; name: string | null; memo: string | null } | null = null;
  let newSectionNameDraft = '';
  // The section whose delete button asks to confirm, until another press in the sheet or 3 s.
  let sectionDeleteConfirm: { sectionId: string; timer: ReturnType<typeof setTimeout> } | null = null;
  // A range handle being dragged, and the range it shows meanwhile; nothing is saved until it is released.
  let rangeDrag: { pointerId: number; edge: SegmentEdge; startClientX: number; startSec: number; secondsPerPixel: number } | null = null;
  let rangeDragPreview: Segment | null = null;
  let lastPracticeTemplateId: string | null = options.lastPracticeTemplateId ?? null;
  let lastPracticeReadFailed = options.lastPracticeReadFailed ?? false;
  // The Practice visit that last reported its song as opened; only that visit says the song was not stored.
  let lastPracticeOpenedPage: number | null = null;
  // The Practice visit that last reported its template, a song or a warm-up, as opened; only that visit shows the
  // failures of its own work (redesign §4 R1-4).
  let practiceVisitPage: number | null = null;
  // The whole percent of the automatic reference analysis of the song in Practice, null when none runs, and every
  // progress text written for one: the status line shows the progress only where it shows no other message.
  let referenceAnalysisPercent: number | null = null;
  const referenceProgressTexts = new Set<string>();
  let activeReferenceSemitoneShift = 0;
  // The tempo the song plays at now (source seconds per second), told at each pass start.
  let activeReferenceTempoRate = 1;
  // The range end of the song pass that plays now, taken at its start; null before a pass of this visit started.
  let activeRangeEndSec: number | null = null;
  let practiceTempoPercent = TEMPO_PERCENT_MAX;
  // The practice sheet open over Practice, kept across re-renders (redesign §5-1 R1-1).
  let openSheet: PracticeSheet | null = null;
  // The tab shown last, a song being prepared from a picked file, the add-song sheet and its line, the open row of
  // My songs, the name being typed in it and the takes of every song (redesign §4 R1-4).
  let lastTab: TabView = 'home';
  let addingSong = false;
  let addSongSheetOpen = false;
  let addSongMessage = '';
  let expandedTemplateId: string | null = null;
  let renaming: { templateId: string; draft: string } | null = null;
  // The latest rename of each song, with the saved name a failure of it lists again; an earlier rename that settles
  // after it changes neither the name nor the line.
  const latestRenames = new Map<string, { revertTo: string }>();
  let songTakes: SongTakes = null;
  // The source position the media area's playhead shows; a frame without one leaves it.
  let playheadSourceSec: number | null = null;
  // The measured lane chart box; the lane is drawn in its pixels.
  let laneSize: LaneSize = DEFAULT_LANE_SIZE;
  // A render replaces the page: a blur of a control it removes is no edit of the student.
  let replacingPage = false;
  const pitchHistory: LaneSample[] = [];
  // The latest microphone frame, restored after a re-render of Practice.
  let latestPitch: LivePitchView | null = null;
  // The octave notice of the latest frame (Target-note feedback 2), counted from the frames since the pitch display was cleared.
  const octaveNotices = createOctaveNoticeTracker();
  let latestOctaveNotice: OctaveNotice | null = null;
  // The held verdict of the latest frame (redesign §5-3 R1-2), judged from the frames since the pitch display was cleared.
  const liveVerdicts = createLiveVerdictTracker();
  let latestVerdict: LiveVerdict | null = null;
  let practicePitchRange: PracticePitchRange = { lowMidi: null, highMidi: null };
  let pitchViewport: PitchViewport = createPitchViewport();
  let fixedPitchHighestMidi: number | null = null;
  let recording: RecordingViewState | null = null;
  let resultOrigin: ResultOrigin = 'tab';
  // The saved recording being read for its result view, owned by the open's view intent.
  let savedRecordingOpening: { recordingId: string; isLatest: () => boolean } | null = null;
  let recordingActive = false;
  let recordingMode: RecordingMode = 'audio';
  let recordingPreflightVisible = false;
  let templates: PracticeTemplate[] = [];
  let editingTemplate: PracticeTemplate | null = null;
  let editorDraft = createSongEditorDraft();
  let editingReferencePitches: ReferencePitchEvent[] = [];
  let referenceAnalysisGeneration = 0;
  let referenceAnalysisInProgress = false;
  let referenceAnalysisAbortController: AbortController | null = null;
  let pendingTemplateDeletion: PracticeTemplate | null = null;
  // The failure of the deletion the open dialog confirmed; shown inside the dialog.
  let templateDeletionFailure: string | null = null;
  let recoverableRecordings: LocalRecording[] = [];
  let recoveryListUnavailable = false;
  // The saved warm-up the warm-up editor edits; null while it creates one.
  let editingWarmup: PracticeTemplate | null = null;
  let warmupDraft = defaultWarmupDraft(locale);
  // A name the student typed is kept; an untouched or emptied one follows the scale.
  let warmupNameEdited = false;
  // The message on the status line of the view it was shown on. It survives
  // re-renders of that view until the student navigates or starts another action;
  // a stale recovery list notice also ends when the list loads.
  let statusMessage: { view: View; text: string; recoveryListStale: boolean } | null = null;
  // The practice status line text a queued key notice replaced; an empty text is a line that was blank.
  let queuedKeyReplacedText: string | null = null;
  // The texts written to the practice status line as waiting or progress notices since playback last stopped, and
  // the queued key notice written last: a stop withdraws the line by what was written, not by a text rebuilt from
  // the pass or key shown now.
  const practiceNoticeTexts = new Set<string>();
  let queuedKeyNoticeText: string | null = null;
  // Counts navigations, so a late result of an action that did not change the
  // view applies only to the page it was started on (Failure visibility 5).
  let viewGeneration = 0;
  let pendingRecordingDeletion: RecordingViewState | null = null;
  let savedRecordings: RecordingSummary[] = [];
  let pendingSavedRecordingDeletion: RecordingSummary | null = null;
  // Ids whose deletion has not finished yet; the store rejects deleting an id twice.
  const recordingDeletionsInFlight = new Set<string>();
  let allDataDeletionPending = false;
  let warmupTargetNote: string | null = null;
  let practiceMicrophoneState: PracticeMicrophoneState = 'idle';
  let microphoneAttempt = 0;
  let playbackState: PlaybackState = 'idle';
  // A toggle result applies only while it answers the latest transport command
  // and no playback-state event (failure, interruption, completion) arrived since.
  let transportCommand = 0;
  let playbackStateEvents = 0;
  // The student's latest view intent. Every action that changes the view, at
  // once or when its async work settles, begins an intent when it starts; its
  // completion navigates or reports a failure only while that intent is still
  // the latest, so an older action never overrides a newer one.
  let viewIntent = 0;
  // End practice was tapped and its teardown is still running: nothing on the
  // Practice page may start playback, a recording or the microphone again.
  let practiceLeavePending = false;
  let currentPracticePass = 1;
  let activePracticeTotalPasses: number | null = null;
  let hasStartedPracticeRun = false;
  let restCountdown: RestCountdownView | null = null;
  let adPrivacyOptionsAvailable = false;
  // The last state reported through onDialogOpenChange.
  let dialogOpenReported = false;
  // Set from the warm-up engine's run events, and cleared by a stop of practice or a failed play, which the engine
  // reports no event for: the warm-up transport stays idle while a run plays.
  let warmupRunActive = false;
  // The last state reported through onPracticeActivityChange.
  let practiceActivityReported = false;

  // A superseded open shows no busy row; only the latest view intent is loading for the student.
  const openingSavedRecordingId = () => (savedRecordingOpening?.isLatest() ? savedRecordingOpening.recordingId : null);

  // Reports a confirmation dialog on My songs or Settings opening or closing, before the page shows the change.
  const reportDialogOpen = () => {
    const open = (view === 'my-songs' && pendingTemplateDeletion !== null)
      || (view === 'settings' && (pendingSavedRecordingDeletion !== null || allDataDeletionPending));
    if (open !== dialogOpenReported) {
      dialogOpenReported = open;
      options.onDialogOpenChange?.(open);
    }
  };

  // Reports song playback, a recording or a warm-up run starting while none ran, or the last of them stopping.
  const reportPracticeActivity = () => {
    const active = playbackState === 'playing' || recordingActive || warmupRunActive;
    if (active !== practiceActivityReported) {
      practiceActivityReported = active;
      options.onPracticeActivityChange?.(active);
    }
  };

  const practiceDisplay = (): PracticeDisplayState => ({
    notation: noteNotation,
    showReference,
    laneSize,
    referenceProgress: referenceProgressText() || null
  });

  const libraryView = (): LibraryViewState => ({ lastTab, addingSong, addSongSheetOpen, addSongMessage, expandedTemplateId, renaming, songTakes });

  const render = () => {
    reportDialogOpen();
    reportPracticeActivity();
    document.documentElement.lang = locale;
    document.title = localizedDocumentTitle(locale);
    const focusedSheetControl = openSheet ? focusedSheetControlOf(root) : null;
    const focusedSelection = openSheet ? focusedTextSelectionOf(root) : null;
    replacingPage = true;
    showView(renderView(view, locale, theme, languagePreference, calibrationCents, adConsent, pitchShiftEnabled, pitchShiftReason, practiceMicrophoneState, playbackState, practiceTempoPercent, practiceTemplate, pitchViewport, fixedPitchHighestMidi, warmupTargetNote, recording, recordingActive, recordingMode, recordingPreflightVisible, templates, editingTemplate, editorDraft, editingReferencePitches, pendingTemplateDeletion, pendingRecordingDeletion, recoverableRecordings, savedRecordings, pendingSavedRecordingDeletion, allDataDeletionPending, selectedSource, sourcePreview, sourcePreviewObjectUrl, options.launchAdFrame ?? null, templateDeletionFailure, recoveryListUnavailable, { draft: warmupDraft, editing: editingWarmup !== null }, resultOrigin === 'settings', {
      openingId: openingSavedRecordingId(),
      deletingIds: recordingDeletionsInFlight,
      pendingDeletionId: pendingSavedRecordingDeletion?.id ?? null
    }, { platform, privacyOptionsAvailable: adPrivacyOptionsAvailable }, practiceDisplay(), { lastPracticeTemplateId, lastPracticeReadFailed }, libraryView()));
    replacingPage = false;
    localizeRenderedCopy(root, locale);
    if (statusMessage?.view === view) {
      writeStatusLine(root, view, statusMessage.text);
    }
    if (isTabView(view)) {
      applyTabScreenState();
    }
    if (view === 'practice') {
      observeLane();
      measureLane();
      const visibleTotalPasses = activePracticeTotalPasses ?? practiceTemplate.loopCount;
      currentPracticePass = normalizePracticePass(currentPracticePass, visibleTotalPasses);
      updatePracticeStage(root, visibleTotalPasses, currentPracticePass, locale);
      updateRestDisplay();
      recaptureRangeDrag();
      refreshPracticeRange();
      writePracticeFailure(root, practiceFailureMessage);
      refreshAbButtons();
      updatePracticeKeyPending();
      applySheetState(focusedSheetControl, focusedSelection);
    }
    updateLivePitchChart();
    if (latestPitch) {
      updateLivePitch(root, latestPitch, locale, { verdict: latestVerdict, octaveNotice: latestOctaveNotice }, noteNotation);
    }
    updatePitchRangeSummary(root, practicePitchRangeSummary(practicePitchRange, locale, noteNotation));
  };

  /**
   * Shows a rendered view. A redraw of My songs changes the page in place, so the open row and a name being typed keep
   * their field, focus, caret and composition (redesign §4 R1-4); any other render replaces the page.
   */
  const showView = (next: HTMLElement) => {
    const current = root.firstElementChild;
    if (view === 'my-songs' && root.childElementCount === 1 && current instanceof HTMLElement && current.dataset.view === 'my-songs') {
      patchNode(current, next);
      return;
    }
    root.replaceChildren(next);
  };

  /**
   * The add-song sheet shows over an inert My songs and tab bar; while a song is being prepared no control of the tab
   * screen, the tab bar or the sheet takes a press (redesign §4 R1-4, adding a song).
   */
  const applyTabScreenState = () => {
    const layer = root.querySelector<HTMLElement>('[data-sheet-layer="add-song"]');
    if (layer) {
      layer.hidden = !addSongSheetOpen;
    }
    for (const behind of root.querySelectorAll('[data-my-songs-screen], [data-tab-bar]')) {
      behind.toggleAttribute('inert', addSongSheetOpen);
    }
    if (addingSong) {
      root.querySelectorAll<HTMLButtonElement>('[data-tab-screen] button, [data-tab-bar] button, [data-sheet-layer] button').forEach((button) => {
        button.disabled = true;
      });
    }
  };

  /** The status line text of the running reference analysis, or '' when none runs (redesign §4 R1-4). */
  const referenceProgressText = (): string => {
    if (referenceAnalysisPercent === null) {
      return '';
    }
    const text = uiFeedbackMessage(locale, 'reference-analysis-progress', { percent: referenceAnalysisPercent });
    referenceProgressTexts.add(text);
    return text;
  };
  /** Shows a message on the status line of the current view when it is one of the given views. */
  const showViewMessage = (views: readonly View[] | null, message: string, recoveryListStale = false) => {
    if ((views && !views.includes(view)) || !STATUS_LINE_SELECTORS[view]) {
      return;
    }
    // A practice line left without a message shows the progress of a running reference analysis.
    const text = message || (view === 'practice' ? referenceProgressText() : '');
    statusMessage = text ? { view, text, recoveryListStale } : null;
    writeStatusLine(root, view, text);
  };
  const setMessage = (message: string) => showViewMessage(['home', 'my-songs', 'editor', 'warmup-editor'], message);
  const setPracticeMessage = (message: string, notice = false) => {
    if (notice && message) {
      practiceNoticeTexts.add(message);
    }
    // An earlier progress text given back by a withdrawn notice is the progress now.
    showViewMessage(['practice'], referenceProgressTexts.has(message) ? '' : message);
  };
  const setSettingsMessage = (message: string) => showViewMessage(['settings'], message);
  // A saved recording opens from Settings or, as a take, from My songs; its failure is said where it was opened.
  const setRecordingListMessage = (message: string) => showViewMessage(['settings', 'my-songs'], message);
  const setResultMessage = (message: string) => showViewMessage(['result-audio', 'result-video'], localizeAppCopy(locale, message));
  const showCurrentViewMessage = (message: string) => showViewMessage(null, message);
  // A discard succeeded but the recovery list did not reload; a later successful load clears this.
  const showRecoveryListStale = () => showViewMessage(['home'], uiFeedbackMessage(locale, 'recording-discard-list-stale'), true);
  // The student starts another action: the message of the previous one no longer applies.
  const clearViewMessage = () => showViewMessage(null, '');

  // The store has no locale, so a recording it no longer holds is told apart by the error's kind.
  const recordingDeletionFailureMessage = (error: unknown) => (isRecordingNotFoundError(error)
    ? uiFeedbackMessage(locale, 'recording-delete-missing')
    : messageFromError(error, settingsDataCopy(locale).recordingDeleteFailed, locale));

  const showSettingsSaveFailure = (field: SettingsField) => {
    showCurrentViewMessage(uiFeedbackMessage(locale, SETTINGS_SAVE_FAILURE_KEYS[field]));
  };

  /**
   * Hands an applied settings change to its handler. The handler reverts and
   * reports a failed save itself; a handler that throws or rejects is still
   * reported here instead of failing unhandled.
   */
  const persistSetting = (field: SettingsField, save: () => Promise<void> | void) => {
    let saving: Promise<void> | void;
    try {
      saving = save();
    } catch {
      showSettingsSaveFailure(field);
      return;
    }
    void Promise.resolve(saving).catch(() => showSettingsSaveFailure(field));
  };

  const updateLivePitchChart = () => {
    updatePitchCurve(root, pitchHistory, {
      viewport: pitchViewport,
      frame: laneFrameOf(laneSize, locale, noteNotation),
      locale,
      notation: noteNotation,
      referencePitches: showReference ? practiceTemplate.practiceReferencePitches ?? [] : [],
      referenceSemitoneShift: activeReferenceSemitoneShift,
      referenceTempoRate: activeReferenceTempoRate,
      rangeEndSec: activeRangeEndSec ?? practiceRangeOf(practiceTemplate)?.endSec ?? Number.POSITIVE_INFINITY,
      warmupTargetNote: showReference ? warmupTargetNote : null
    });
  };

  // Follows the size of the lane chart box: the lane is drawn in its own pixels, so its text keeps its shape.
  const laneObserver = typeof ResizeObserver === 'function'
    ? new ResizeObserver(() => {
      if (view === 'practice') {
        measureLane();
      }
    })
    : null;
  const observeLane = () => {
    laneObserver?.disconnect();
    const box = root.querySelector<HTMLElement>('[data-lane-chart-box]');
    if (box) {
      laneObserver?.observe(box);
    }
  };
  const measureLane = () => {
    const box = root.querySelector<HTMLElement>('[data-lane-chart-box]');
    const chart = root.querySelector<SVGSVGElement>('[data-lane-chart]');
    if (!box || !chart || box.clientWidth <= 0 || box.clientHeight <= 0) {
      return;
    }
    if (box.clientWidth === laneSize.width && box.clientHeight === laneSize.height) {
      return;
    }
    laneSize = { width: box.clientWidth, height: box.clientHeight };
    chart.setAttribute('viewBox', `0 0 ${laneSize.width} ${laneSize.height}`);
    updateLivePitchChart();
  };

  // The key a song will change to at the next repetition, shown in S4a while it still plays at another one.
  const updatePracticeKeyPending = () => {
    const pending = practiceTemplate.type === 'song' && playbackState !== 'idle' && practiceTemplate.semitoneShift !== activeReferenceSemitoneShift;
    updateKeyPending(root, pending ? practiceScreenCopy(locale).keyPending(formatLocalizedSemitone(practiceTemplate.semitoneShift, locale)) : null);
  };

  /**
   * While a song plays, the status line says a key waits for the next pass only when it differs from the key the
   * playing pass plays at. The notice stands in for the line it replaced (a rest, a render wait, a pending tempo),
   * so a key back at the playing pass's key waits for nothing and shows that line again, unless a newer message
   * already replaced the notice.
   */
  const updateQueuedKeyMessage = (previousShift: number) => {
    if (playbackState !== 'playing') {
      return;
    }
    const showsQueuedKey = statusMessage?.view === 'practice'
      && statusMessage.text === uiFeedbackMessage(locale, 'queued-key', { semitoneShift: previousShift });
    if (practiceTemplate.semitoneShift !== activeReferenceSemitoneShift) {
      if (!showsQueuedKey) {
        queuedKeyReplacedText = statusMessage?.view === 'practice' ? statusMessage.text : '';
      }
      queuedKeyNoticeText = uiFeedbackMessage(locale, 'queued-key', { semitoneShift: practiceTemplate.semitoneShift });
      setPracticeMessage(queuedKeyNoticeText, true);
      return;
    }
    if (showsQueuedKey && queuedKeyReplacedText !== null) {
      setPracticeMessage(queuedKeyReplacedText);
    }
    queuedKeyReplacedText = null;
  };

  /**
   * A stopped song waits for no next pass and neither plays, rests nor pauses: the replay starts with the waiting key,
   * tempo and range, so the status line drops a waiting key, tempo or range notice, the next-pass preparing notice,
   * the playing pass, rest and pause notices (redesign §5-1 S4a); other messages, such as a failure, stay. A queued key
   * notice gives back the line it replaced when that line is no such notice.
   */
  const withdrawWaitingAndProgressNotices = () => {
    if (statusMessage?.view === 'practice' && practiceNoticeTexts.has(statusMessage.text)) {
      const replacedText = statusMessage.text === queuedKeyNoticeText ? queuedKeyReplacedText : null;
      setPracticeMessage(replacedText !== null && !practiceNoticeTexts.has(replacedText) ? replacedText : '');
    }
    practiceNoticeTexts.clear();
    queuedKeyNoticeText = null;
    queuedKeyReplacedText = null;
  };

  // The rest display in the lane centre: the next repetition, the whole seconds left and its first note.
  const updateRestDisplay = () => {
    const panel = root.querySelector<HTMLElement>('[data-rest-countdown]');
    if (!panel) {
      return;
    }
    panel.hidden = restCountdown === null;
    if (!restCountdown) {
      return;
    }
    const totalPasses = activePracticeTotalPasses ?? practiceTemplate.loopCount;
    const label = panel.querySelector<HTMLElement>('[data-rest-label]');
    if (label) {
      label.textContent = practiceRestLabel(locale, restCountdown.nextPass, totalPasses, Math.ceil(Math.max(0, restCountdown.remainingMs) / 1_000));
    }
    const note = panel.querySelector<HTMLElement>('[data-rest-first-note]');
    if (note) {
      const firstMidi = restFirstMidi(restCountdown);
      note.hidden = firstMidi === null;
      note.textContent = firstMidi === null ? '' : formatNoteName(firstMidi, { locale, notation: noteNotation });
    }
  };

  /**
   * The first note of the pass after a rest (redesign §5-1 R1-1): the warm-up names it; for a song it is the first
   * reference note from the range start of the next pass, at the key that pass plays at (a key queued now applies
   * then), unless that range has none or the reference is hidden.
   */
  const restFirstMidi = (countdown: RestCountdownView): number | null => {
    if (countdown.firstNote) {
      return noteToMidi(normalizeNoteLabel(countdown.firstNote));
    }
    if (practiceTemplate.type !== 'song' || !showReference) {
      return null;
    }
    const range = practiceRangeOf(practiceTemplate);
    const startSec = range?.startSec ?? practiceTemplate.segment?.startSec ?? 0;
    const endSec = range?.endSec ?? practiceTemplate.segment?.endSec ?? Number.POSITIVE_INFINITY;
    return firstReferenceMidiFrom(practiceTemplate.practiceReferencePitches ?? [], startSec, endSec, practiceTemplate.semitoneShift);
  };

  /**
   * Shows the open practice sheet, if any, and hides the others; the screen behind an open sheet is inert.
   * After a re-render the control that had focus in the sheet gets it back, a text field with its caret.
   */
  const applySheetState = (focusedControl: string | null = null, selection: TextSelection | null = null) => {
    for (const layer of root.querySelectorAll<HTMLElement>('[data-sheet-layer]')) {
      layer.hidden = layer.dataset.sheetLayer !== openSheet;
    }
    root.querySelector('[data-practice-screen]')?.toggleAttribute('inert', openSheet !== null);
    if (!openSheet || !focusedControl) {
      return;
    }
    const control = root.querySelector<HTMLElement>(`[data-sheet="${openSheet}"] [data-sheet-control="${focusedControl}"]`);
    control?.focus();
    if (selection && control instanceof HTMLInputElement) {
      control.setSelectionRange(selection.start, selection.end, selection.direction);
    }
  };

  const openPracticeSheet = (sheet: PracticeSheet) => {
    if (view !== 'practice' || openSheet !== null) {
      return;
    }
    openSheet = sheet;
    applySheetState();
    const opened = root.querySelector<HTMLElement>(`[data-sheet="${sheet}"]`);
    if (opened) {
      sheetFocusables(opened)[0]?.focus();
    }
  };

  /**
   * Closes the open practice sheet and returns focus to its opener; the song name typed in S4a is saved as
   * its field loses focus. Returns whether one was open.
   */
  const closePracticeSheet = (): boolean => {
    const closing = openSheet;
    if (closing === null) {
      return false;
    }
    // Closing the range sheet ends the input of a section name or memo typed in it.
    if (closing === 'range') {
      commitSectionDrafts();
    }
    openSheet = null;
    applySheetState();
    root.querySelector<HTMLElement>(`[data-action="${closing === 'range' ? 'open-range-sheet' : 'open-practice-settings'}"]`)?.focus();
    return true;
  };

  // Clears the live curve and latest note so the empty state shows until the
  // next frame. Entering Practice, a replay and a microphone retry clear it, so
  // the octave notice and the verdict restart whenever the pitch monitor starts again.
  const clearLivePitch = () => {
    pitchHistory.splice(0);
    latestPitch = null;
    octaveNotices.reset();
    latestOctaveNotice = null;
    liveVerdicts.reset();
    latestVerdict = null;
  };

  const resetPracticePitchState = () => {
    clearLivePitch();
    practicePitchRange = { lowMidi: null, highMidi: null };
    pitchViewport = createPitchViewport();
    fixedPitchHighestMidi = null;
  };

  const applyPlaybackState = (state: PlaybackState) => {
    const startsNewRun = state === 'playing' && playbackState === 'idle';
    playbackState = state;
    if (state === 'idle') {
      withdrawWaitingAndProgressNotices();
    }
    if (startsNewRun) {
      if (hasStartedPracticeRun) {
        resetPracticePitchState();
        render();
      }
      hasStartedPracticeRun = true;
    }
    updateTransportPlayback(root, playbackState, locale);
    updatePracticeKeyPending();
    refreshAbButtons();
    reportPracticeActivity();
  };

  const stopSourcePreview = () => {
    const preview = root.querySelector<HTMLAudioElement>('[data-source-preview]');
    preview?.pause();
    rangePreviewActive = false;
  };

  const cancelReferenceAnalysis = () => {
    referenceAnalysisAbortController?.abort();
    referenceAnalysisAbortController = null;
    referenceAnalysisGeneration += 1;
    referenceAnalysisInProgress = false;
  };

  const settlePracticeMicrophone = (
    attempt: number,
    state: Exclude<PracticeMicrophoneState, 'idle' | 'requesting'>
  ) => {
    if (attempt !== microphoneAttempt || view !== 'practice') {
      return;
    }
    practiceMicrophoneState = state;
    // A recording starts only with the microphone ready, so the headphones check before it closes otherwise.
    if (state !== 'ready') {
      recordingPreflightVisible = false;
    }
    render();
  };

  const runPracticeMicrophoneAttempt = () => {
    if (view !== 'practice' || practiceMicrophoneState === 'requesting') {
      return;
    }
    practiceMicrophoneState = 'requesting';
    const attempt = ++microphoneAttempt;
    render();
    if (!options.onStartPitchMonitor) {
      settlePracticeMicrophone(attempt, 'failed');
      return;
    }
    let started: Promise<void> | void;
    try {
      started = options.onStartPitchMonitor((error) => {
        settlePracticeMicrophone(attempt, isMicrophonePermissionError(error) ? 'denied' : 'failed');
      });
    } catch (error) {
      settlePracticeMicrophone(attempt, isMicrophonePermissionError(error) ? 'denied' : 'failed');
      return;
    }
    if (!started || typeof (started as Promise<void>).then !== 'function') {
      settlePracticeMicrophone(attempt, 'ready');
      return;
    }
    void started
      .then(() => settlePracticeMicrophone(attempt, 'ready'))
      .catch((error: unknown) => {
        settlePracticeMicrophone(attempt, isMicrophonePermissionError(error) ? 'denied' : 'failed');
      });
  };

  const refreshSavedRecordings = () => {
    if (!options.onListRecordings) {
      return;
    }
    void Promise.resolve(options.onListRecordings())
      .then((recordings) => {
        savedRecordings = [...recordings];
        if (view === 'settings') {
          render();
        }
      })
      .catch((error: unknown) => {
        if (view === 'settings') {
          setSettingsMessage(messageFromError(error, settingsDataCopy(locale).recordingsLoadFailed, locale));
        }
      });
  };

  /**
   * Begins a view intent for a template open, edit or start; the loader
   * operation it calls in the same tick supersedes any pending one itself.
   * Returns whether the intent is still the latest.
   */
  const beginTemplateLoadIntent = (): (() => boolean) => {
    viewIntent += 1;
    const intent = viewIntent;
    return () => intent === viewIntent;
  };

  /** Begins any other view intent; the student leaves a pending template open, edit or start behind. */
  const beginViewIntent = (): (() => boolean) => {
    options.onCancelPendingTemplateLoad?.();
    return beginTemplateLoadIntent();
  };

  const navigate = (nextView: View) => {
    const changesView = nextView !== view;
    const leavesPractice = view === 'practice' && nextView !== 'practice';
    if (changesView) {
      options.onBeforeViewChange?.(nextView);
    }
    // A practice sheet belongs to the Practice page it was opened on; a section name or memo typed in it is still saved.
    if (openSheet !== null && view === 'practice') {
      commitSectionDrafts();
    }
    openSheet = null;
    // The add-song sheet belongs to the My songs page it was opened on; a song name typed there is still saved.
    addSongSheetOpen = false;
    addSongMessage = '';
    const leftRename = view === 'my-songs' && nextView !== 'my-songs' ? renaming : null;
    renaming = null;
    stopSourcePreview();
    practiceLeavePending = false;
    statusMessage = null;
    practiceFailureMessage = '';
    endSectionDeleteConfirm();
    sectionDrafts = null;
    newSectionNameDraft = '';
    rangeDrag = null;
    rangeDragPreview = null;
    viewGeneration += 1;
    // A template deletion dialog belongs to the My songs it was opened on.
    pendingTemplateDeletion = null;
    templateDeletionFailure = null;
    // A deletion dialog belongs to the result page it was opened on.
    pendingRecordingDeletion = null;
    // The headphones check belongs to the Practice page it was opened on.
    recordingPreflightVisible = false;
    if (view === 'editor' && nextView !== 'editor') {
      cancelReferenceAnalysis();
    }
    if (isResultView(view) && !isResultView(nextView)) {
      // Leaving a result view releases its recording (truthfulness 6).
      releaseRecording();
    }
    if (nextView === 'practice' && view !== 'practice') {
      resetPracticePitchState();
      currentPracticePass = 1;
      activePracticeTotalPasses = null;
      hasStartedPracticeRun = false;
      practiceMicrophoneState = 'idle';
      practiceTempoPercent = clampTempoPercent(Math.round((practiceTemplate.tempoRate ?? 1) * 100));
      activeReferenceTempoRate = practiceTempoPercent / 100;
      activeRangeEndSec = null;
      playheadSourceSec = null;
    }
    if (nextView !== 'practice') {
      microphoneAttempt += 1;
      practiceMicrophoneState = 'idle';
      transportCommand += 1;
      playbackState = 'idle';
      restCountdown = null;
    }
    view = nextView;
    if (isTabView(nextView)) {
      lastTab = nextView;
    }
    if (leavesPractice) {
      // Every way out of Practice ends its visit: End practice, back, a recording's result (redesign §4 R1-4).
      options.onPracticeVisitEnded?.();
    }
    if (leftRename) {
      commitRename(leftRename, leftRename.draft);
    }
    render();
    if (changesView) {
      options.onViewChange?.(view);
    }
    if (nextView === 'my-songs' && changesView) {
      // Entering My songs reads the takes again, so a take recorded meanwhile is listed (redesign §4 R1-4).
      refreshSongTakes();
    }
    if (nextView === 'practice' && practiceMicrophoneState === 'idle') {
      runPracticeMicrophoneAttempt();
    }
    if (nextView === 'home' && recoveryListUnavailable) {
      // Entering Home retries the recovery list once (Failure visibility 4).
      options.onRetryRecoverableRecordings?.();
    }
  };

  // Releases the object URL of the shown recording once and drops the recording from the app.
  const releaseRecording = () => {
    if (!recording) {
      return;
    }
    URL.revokeObjectURL(recording.objectUrl);
    recording = null;
    resultOrigin = 'tab';
  };

  /** Shows a recording whose object URL was already created, so a failed creation keeps the current one. */
  const showRecording = (localRecording: LocalRecording, objectUrl: string, origin: ResultOrigin) => {
    releaseRecording();
    recording = {
      id: localRecording.id,
      localRecording,
      hasVideo: localRecording.hasVideo,
      isFinal: localRecording.isFinal,
      objectUrl,
      pitchSamples: localRecording.pitchSamples,
      takeSummary: summarizeTake(localRecording.pitchSamples),
      mediaState: 'verifying'
    };
    resultOrigin = origin;
    recordingActive = false;
    navigate(recording.hasVideo ? 'result-video' : 'result-audio');
  };

  // A settled deletion closes its own dialog, not one the student opened meanwhile for another row.
  const closeSavedRecordingDeletionDialog = (recordingId: string) => {
    if (pendingSavedRecordingDeletion?.id === recordingId) {
      pendingSavedRecordingDeletion = null;
    }
  };

  // Settings opens with a freshly loaded list and without the dialogs of an earlier visit.
  const enterSettings = () => {
    pendingSavedRecordingDeletion = null;
    allDataDeletionPending = false;
    navigate('settings');
    refreshSavedRecordings();
  };

  /**
   * Reads a saved recording and shows its result view (truthfulness 6), from Settings or as a take in My songs, which
   * the result goes back to. Only the latest view intent applies: an open the student left, replaced by another open
   * or by deleting all local data shows nothing.
   */
  const openSavedRecording = (recordingId: string, origin: ResultOrigin) => {
    clearViewMessage();
    const isLatestIntent = beginViewIntent();
    savedRecordingOpening = { recordingId, isLatest: isLatestIntent };
    render();
    void new Promise<LocalRecording | null>((resolve) => {
      if (!options.onOpenSavedRecording) {
        throw new Error('No reader for saved recordings.');
      }
      // A handler that throws rejects this promise and is reported like a failed read.
      resolve(options.onOpenSavedRecording(recordingId));
    })
      .then((saved) => {
        if (!isLatestIntent()) {
          return;
        }
        savedRecordingOpening = null;
        if (!saved) {
          // Deleted meanwhile (for example in another tab): it leaves the list.
          savedRecordings = savedRecordings.filter((listed) => listed.id !== recordingId);
          if (Array.isArray(songTakes)) {
            songTakes = songTakes.filter((listed) => listed.id !== recordingId);
          }
          render();
          setRecordingListMessage(uiFeedbackMessage(locale, 'recording-open-missing'));
          return;
        }
        const objectUrl = playableObjectUrl(saved.blob);
        if (!objectUrl) {
          render();
          setRecordingListMessage(uiFeedbackMessage(locale, 'recording-open-unreadable'));
          return;
        }
        showRecording(saved, objectUrl, origin);
      })
      .catch((error: unknown) => {
        if (!isLatestIntent()) {
          return;
        }
        savedRecordingOpening = null;
        render();
        setRecordingListMessage(messageFromError(error, uiFeedbackMessage(locale, 'recording-open-failed'), locale));
      });
  };

  const runRecordingToggle = () => {
    const button = root.querySelector<HTMLButtonElement>('[data-action="toggle-recording"]');
    if (button) {
      button.disabled = true;
    }
    void Promise.resolve(options.onToggleRecording?.(recordingMode))
      .then((active) => {
        recordingActive = active ?? false;
        updateRecordingControls(root, recordingActive, locale);
        reportPracticeActivity();
      })
      .catch((error: unknown) => {
        recordingActive = false;
        updateRecordingControls(root, recordingActive, locale);
        reportPracticeActivity();
        if (isMicrophonePermissionError(error)) {
          setPracticeMessage(uiFeedbackMessage(locale, 'microphone-recording'));
          return;
        }
        setPracticeMessage(messageFromError(error, uiFeedbackMessage(locale, 'recording-generic'), locale));
      })
      .finally(() => {
        // A new recording waits for the microphone, which may have failed while the toggle settled; a running one can always be saved.
        const current = root.querySelector<HTMLButtonElement>('[data-action="toggle-recording"]');
        if (current) {
          current.disabled = !recordingActive && practiceMicrophoneState !== 'ready';
        }
      });
  };

  const runReferenceAnalysis = () => {
    if (!sourcePreview || !options.onAnalyzeReferencePitches || referenceAnalysisInProgress) {
      if (!referenceAnalysisInProgress) {
        setMessage(uiFeedbackMessage(locale, 'source-analyze-failed'));
      }
      return;
    }
    const analysisRange = resolveReferenceAnalysisRange(root, sourcePreview.durationSec);
    if (!analysisRange) {
      setMessage(uiFeedbackMessage(locale, 'invalid-range'));
      return;
    }
    const generation = referenceAnalysisGeneration;
    const analysisController = new AbortController();
    referenceAnalysisAbortController = analysisController;
    referenceAnalysisInProgress = true;
    const button = root.querySelector<HTMLButtonElement>('[data-action="analyze-reference-pitches"]');
    if (button) {
      button.disabled = true;
      button.setAttribute('aria-busy', 'true');
      button.dataset.analysisBusy = 'true';
      button.textContent = localizeAppCopy(locale, S.analyzing);
    }
    root.querySelectorAll<HTMLButtonElement>('[data-action="start-practice"], [data-action="save-template-edit"]')
      .forEach((saveAction) => { saveAction.disabled = true; });
    updateReferenceAnalysisProgress(root, 0, locale);
    let callbackThrewSynchronously = false;
    void waitForBrowserRender()
      .then(() => {
        if (generation !== referenceAnalysisGeneration || !sourcePreview) {
          return null;
        }
        try {
          return options.onAnalyzeReferencePitches!((ratio) => {
            if (generation !== referenceAnalysisGeneration) {
              return;
            }
            updateReferenceAnalysisProgress(root, ratio, locale);
          }, analysisController.signal, analysisRange);
        } catch (error) {
          callbackThrewSynchronously = true;
          throw error;
        }
      })
      .then((events) => {
        if (!events || generation !== referenceAnalysisGeneration || !sourcePreview) {
          return;
        }
        editingReferencePitches = normalizeReferencePitchEvents([
          ...editingReferencePitches.filter((event) => event.origin !== 'analysis'),
          ...events
        ], sourcePreview.durationSec);
        referenceAnalysisInProgress = false;
        // Update only the lane and the analysis section so the entered name,
        // range and settings and the playing source preview stay untouched.
        updateSourceReferenceLane(root, editingReferencePitches, sourcePreview.durationSec, locale);
        updateReferenceAnalysisSection(root, editingReferencePitches, locale);
        setMessage('');
      })
      .catch((error: unknown) => {
        if (generation !== referenceAnalysisGeneration) {
          return;
        }
        const fallback = uiFeedbackMessage(locale, 'source-analyze-failed');
        setMessage(callbackThrewSynchronously ? fallback : messageFromError(error, fallback, locale));
      })
      .finally(() => {
        if (generation !== referenceAnalysisGeneration) {
          return;
        }
        referenceAnalysisInProgress = false;
        if (referenceAnalysisAbortController === analysisController) {
          referenceAnalysisAbortController = null;
        }
        const current = root.querySelector<HTMLButtonElement>('[data-action="analyze-reference-pitches"]');
        if (current) {
          current.disabled = false;
          current.removeAttribute('aria-busy');
          delete current.dataset.analysisBusy;
          current.textContent = localizeAppCopy(locale, current.dataset.referenceAnalysisLabel ?? S.analyzeReferenceAction);
        }
        root.querySelectorAll<HTMLButtonElement>('[data-action="start-practice"], [data-action="save-template-edit"]')
          .forEach((saveAction) => { saveAction.disabled = false; });
      });
  };

  const saveWarmupEdit = (input: WarmupTemplateInput) => {
    if (!editingWarmup) {
      return;
    }
    const isLatestIntent = beginViewIntent();
    void Promise.resolve(options.onSaveWarmupEdit?.(editingWarmup.id, input))
      .then((saved) => {
        if (!saved) {
          return;
        }
        const staleList = 'listRefresh' in saved;
        const template = staleList ? saved.template : saved;
        // The app lists the saved revision itself, also when the list could not be reloaded.
        templates = templates.map((listed) => (listed.id === template.id ? template : listed));
        if (!isLatestIntent()) {
          // The student already went on; Home lists the revision without a message (Failure visibility 5).
          if (view === 'home') {
            render();
          }
          return;
        }
        editingWarmup = null;
        navigate('home');
        if (staleList) {
          setMessage(uiFeedbackMessage(locale, 'warmup-save-list-stale'));
        }
      })
      .catch((error: unknown) => {
        if (!isLatestIntent()) {
          return;
        }
        setMessage(isTemplateNotFoundError(error)
          ? uiFeedbackMessage(locale, 'warmup-missing')
          : messageFromError(error, uiFeedbackMessage(locale, 'warmup-save-failed'), locale));
      });
  };

  // Failure visibility 1 exception: the launch gate's "seen" flag is a
  // convenience, so failing to store it lets the student proceed unreported.
  const rememberLaunchGateDismissal = () => {
    let remembering: Promise<void> | void;
    try {
      remembering = options.onDismissLaunchGate?.();
    } catch {
      return;
    }
    void Promise.resolve(remembering).catch(() => undefined);
  };

  // The cancel controls of the dialogs, shared with the back action.
  const cancelTemplateDeletion = () => {
    pendingTemplateDeletion = null;
    templateDeletionFailure = null;
    render();
  };
  const cancelSavedRecordingDeletion = () => {
    pendingSavedRecordingDeletion = null;
    render();
  };
  const cancelAllDataDeletion = () => {
    allDataDeletionPending = false;
    render();
  };
  const cancelRecordingPreflight = () => {
    recordingPreflightVisible = false;
    render();
  };
  const cancelRecordingDeletion = () => {
    pendingRecordingDeletion = null;
    render();
  };

  const openSettings = () => {
    beginViewIntent();
    enterSettings();
  };

  /**
   * Goes back to the tab shown last (redesign §4 R1-4); leaving Practice first waits for its teardown, which may show a
   * stopped recording's result instead.
   */
  const openLibrary = () => {
    const isLatestIntent = beginViewIntent();
    if (view !== 'practice') {
      navigate(lastTab);
      return;
    }
    practiceLeavePending = true;
    void Promise.resolve(options.onLeavePractice?.())
      .then((shouldNavigate) => {
        if (!isLatestIntent()) {
          return;
        }
        if (shouldNavigate ?? true) {
          navigate(lastTab);
        } else {
          practiceLeavePending = false;
        }
      })
      .catch((error: unknown) => {
        if (isLatestIntent()) {
          practiceLeavePending = false;
          setPracticeMessage(messageFromError(error, uiFeedbackMessage(locale, 'leave-recording-failed'), locale));
        }
      });
  };

  /** Closes the dialog open on the current view like its cancel control; the topmost one first. Returns whether one was open. */
  const closeOpenDialog = (): boolean => {
    if (view === 'practice' && closePracticeSheet()) {
      return true;
    }
    if (view === 'my-songs' && pendingTemplateDeletion) {
      cancelTemplateDeletion();
      return true;
    }
    if (view === 'my-songs' && addSongSheetOpen) {
      closeAddSongSheet();
      return true;
    }
    if (view === 'practice' && recordingPreflightVisible) {
      cancelRecordingPreflight();
      return true;
    }
    if (isResultView(view) && pendingRecordingDeletion) {
      cancelRecordingDeletion();
      return true;
    }
    if (view === 'settings' && allDataDeletionPending) {
      cancelAllDataDeletion();
      return true;
    }
    if (view === 'settings' && pendingSavedRecordingDeletion) {
      cancelSavedRecordingDeletion();
      return true;
    }
    return false;
  };

  /** Shows a tab from its top (redesign §4 R1-4); each tab's scroll position is not kept. */
  const goToTab = (tab: TabView) => {
    beginViewIntent();
    navigate(tab);
    window.scrollTo(0, 0);
  };

  /** Reads the takes of every song for My songs; a failure says so on its line and leaves their counts unknown. */
  const refreshSongTakes = () => {
    if (!options.onListRecordings) {
      return;
    }
    const page = viewGeneration;
    const listRecordings = options.onListRecordings;
    void new Promise<readonly RecordingSummary[]>((resolve) => {
      resolve(listRecordings());
    })
      .then((recordings) => {
        songTakes = [...recordings];
        if (view === 'my-songs') {
          render();
        }
      })
      .catch(() => {
        songTakes = 'failed';
        if (view === 'my-songs') {
          render();
        }
        if (page === viewGeneration) {
          setMessage(uiFeedbackMessage(locale, 'take-list-failed'));
        }
      });
  };

  // Every open of a stored template ends here: Practice shows it and its visit starts (redesign §4 R1-4).
  const openInPractice = (template: PracticeTemplate) => {
    setPracticeTemplate(template);
    activeReferenceSemitoneShift = template.semitoneShift;
    navigate('practice');
    reportPracticeOpened(template);
  };

  /**
   * Adds a song from a file picked on Home or in the add-song sheet (redesign §4 R1-4, adding a song): while it is prepared
   * no other press, and no back, is taken; once saved its Practice opens without playing. A failure is said where the
   * file was picked, and the same file can be picked again.
   */
  const addSongFromFile = (file: File, from: 'home' | 'sheet') => {
    clearViewMessage();
    const isLatestIntent = beginTemplateLoadIntent();
    const preparing = uiFeedbackMessage(locale, 'song-preparing');
    addingSong = true;
    addSongMessage = from === 'sheet' ? preparing : '';
    render();
    if (from === 'home') {
      setMessage(preparing);
    }
    void new Promise<PracticeTemplate | SavedWithStaleList | null>((resolve) => {
      if (!options.onAddSongFile) {
        throw new Error('No song can be added.');
      }
      resolve(options.onAddSongFile(file));
    })
      .then((added) => {
        if (!added || !isLatestIntent()) {
          endAddSongBusy();
          return;
        }
        addingSong = false;
        addSongMessage = '';
        const staleList = 'listRefresh' in added;
        const template = staleList ? added.template : added;
        // The app lists the saved song itself, also when the list could not be reloaded.
        templates = [...templates.filter((listed) => listed.id !== template.id), template];
        openInPractice(template);
        if (staleList) {
          showPracticeFailure(uiFeedbackMessage(locale, 'song-add-list-stale'));
        }
      })
      .catch((error: unknown) => {
        if (!isLatestIntent()) {
          endAddSongBusy();
          return;
        }
        const message = messageFromError(error, uiFeedbackMessage(locale, 'source-open-failed'), locale);
        addingSong = false;
        addSongMessage = from === 'sheet' ? message : '';
        render();
        setMessage(from === 'home' ? message : '');
      });
  };

  // An add that ends without opening its song, and without a failure to say, takes presses again and drops its busy line.
  const endAddSongBusy = () => {
    addingSong = false;
    addSongMessage = '';
    if (statusMessage?.text === uiFeedbackMessage(locale, 'song-preparing')) {
      statusMessage = null;
    }
    if (isTabView(view)) {
      render();
    }
  };

  /** Opens the built-in warm-up, made once on its first start (redesign §4 R1-4, the built-in warm-up). */
  const startBuiltinWarmup = () => {
    clearViewMessage();
    const isLatestIntent = beginTemplateLoadIntent();
    void new Promise<PracticeTemplate | null>((resolve) => {
      if (!options.onStartBuiltinWarmup) {
        throw new Error('No built-in warm-up.');
      }
      resolve(options.onStartBuiltinWarmup());
    })
      .then((template) => {
        if (template && isLatestIntent()) {
          openInPractice(template);
        }
      })
      .catch((error: unknown) => {
        if (isLatestIntent()) {
          setMessage(messageFromError(error, uiFeedbackMessage(locale, 'warmup-open-failed'), locale));
        }
      });
  };

  /**
   * Practice without a song (redesign §4 R1-4, free sing): no media, no reference and no target, only recording and
   * the settings; the song shown before is not current any more and its visit ends.
   */
  const startFreeSing = () => {
    clearViewMessage();
    beginViewIntent();
    options.onStartFreeSing?.();
    practiceTemplate = { name: '', type: 'free', semitoneShift: 0, loopCount: 1, restSeconds: 0 };
    practiceRangeStored = null;
    practiceSections = [];
    practiceSectionsStored = [];
    practiceKeyStored = 0;
    practiceTempoStored = 1;
    sectionDrafts = null;
    newSectionNameDraft = '';
    endSectionDeleteConfirm();
    activeReferenceSemitoneShift = 0;
    navigate('practice');
  };

  /**
   * Opens a song of My songs at a saved section, or whole for null (redesign §4 R1-4, My songs): the range is saved as the
   * song's current one first, and a failed save opens nothing and says why on My songs.
   */
  const openTemplateWithRange = (templateId: string, segment: Segment | null) => {
    clearViewMessage();
    const isLatestIntent = beginTemplateLoadIntent();
    void new Promise<PracticeTemplate | null>((resolve) => {
      if (!options.onOpenTemplateWithRange) {
        throw new Error('No song can be opened with a range.');
      }
      resolve(options.onOpenTemplateWithRange(templateId, segment));
    })
      .then((template) => {
        if (template && isLatestIntent()) {
          templates = templates.map((listed) => (listed.id === template.id ? { ...listed, segment: template.segment } : listed));
          openInPractice(template);
        }
      })
      .catch((error: unknown) => {
        if (isLatestIntent()) {
          setMessage(messageFromError(error, uiFeedbackMessage(locale, 'template-open-failed'), locale));
        }
      });
  };

  const openAddSongSheet = () => {
    addSongSheetOpen = true;
    addSongMessage = '';
    render();
    const sheet = root.querySelector<HTMLElement>('[data-sheet="add-song"]');
    if (sheet) {
      sheetFocusables(sheet)[0]?.focus();
    }
  };

  const closeAddSongSheet = () => {
    addSongSheetOpen = false;
    addSongMessage = '';
    render();
    root.querySelector<HTMLElement>('[data-action="open-add-song-sheet"]')?.focus();
  };

  /**
   * Ends the input of a song name in My songs (redesign §4 R1-4, renaming): a changed name, trimmed and cut to 80 code
   * points, is saved; an empty or unchanged one is not, and the row shows the name again. The caller redraws.
   */
  const commitRename = (editing: { templateId: string; draft: string }, value: string) => {
    if (renaming === editing) {
      renaming = null;
    }
    const template = templates.find((listed) => listed.id === editing.templateId);
    const name = truncateCodePoints(value.trim(), MAX_SONG_NAME_LENGTH);
    if (template && name !== '' && name !== template.name) {
      renameTemplate(template, name);
    }
  };

  /**
   * Lists the new name at once and saves it; a failure lists the old name again and says so on My songs. Only the
   * latest rename of the song settles into the list.
   */
  const renameTemplate = (template: PracticeTemplate, name: string) => {
    const page = viewGeneration;
    const rename = { revertTo: latestRenames.get(template.id)?.revertTo ?? template.name };
    latestRenames.set(template.id, rename);
    const listName = (nextName: string) => {
      templates = templates.map((listed) => (listed.id === template.id ? { ...listed, name: nextName } : listed));
    };
    listName(name);
    void new Promise<PracticeTemplate | SavedWithStaleList>((resolve) => {
      if (!options.onRenameTemplate) {
        throw new Error('No song can be renamed.');
      }
      resolve(options.onRenameTemplate(template.id, name));
    })
      .then((saved) => {
        const savedName = ('listRefresh' in saved ? saved.template : saved).name;
        const latest = latestRenames.get(template.id);
        if (latest !== rename) {
          if (latest) {
            latest.revertTo = savedName;
          }
          return;
        }
        latestRenames.delete(template.id);
        const staleList = 'listRefresh' in saved;
        listName(savedName);
        if (isTabView(view)) {
          render();
        }
        if (staleList && page === viewGeneration) {
          setMessage(uiFeedbackMessage(locale, 'song-rename-list-stale'));
        }
      })
      .catch(() => {
        if (latestRenames.get(template.id) !== rename) {
          return;
        }
        latestRenames.delete(template.id);
        listName(rename.revertTo);
        if (isTabView(view)) {
          render();
        }
        if (page === viewGeneration) {
          setMessage(uiFeedbackMessage(locale, 'song-rename-failed'));
        }
      });
  };

  const handleBack = (): 'handled' | 'exit' => {
    // While a song is being prepared, back is ignored too: the student stays where the song opens (redesign §4 R1-4).
    if (addingSong) {
      return 'handled';
    }
    if (closeOpenDialog()) {
      return 'handled';
    }
    switch (view) {
      case 'my-songs':
        goToTab('home');
        return 'handled';
      case 'practice':
        // A back while End practice is still tearing down is ignored, so Practice is left once.
        if (!practiceLeavePending) {
          openLibrary();
        }
        return 'handled';
      case 'editor':
      case 'warmup-editor':
      case 'settings':
        openLibrary();
        return 'handled';
      case 'result-audio':
      case 'result-video':
        if (resultOrigin === 'settings') {
          openSettings();
        } else {
          openLibrary();
        }
        return 'handled';
      case 'home':
      case 'ad-choice':
      case 'launch':
        // The app goes to the background: a template load still pending must not navigate there.
        // The ad choice stays unknown, so it is asked again.
        beginViewIntent();
        return 'exit';
    }
  };

  // The native back button and the e2e tests dispatch this event; a failure keeps the view and is reported, never thrown.
  const onBackEvent = () => {
    try {
      if (handleBack() === 'exit') {
        options.onExitRequested?.();
      }
    } catch (error) {
      console.warn('Vocal Drill back action failed', error);
    }
  };

  /** The presses of the tabs, Home's new starts and My songs (redesign §4 R1-4); returns whether it took the press. */
  const libraryAction = (action: string, target: HTMLElement): boolean => {
    switch (action) {
      case 'open-home':
        goToTab('home');
        return true;
      case 'open-my-songs':
        goToTab('my-songs');
        return true;
      case 'pick-song-file':
        // The system file picker opens at once from the tile or the sheet's file row; a picked file arrives as a change.
        root.querySelector<HTMLInputElement>('input[data-song-file-input]')?.click();
        return true;
      case 'start-builtin-warmup':
        startBuiltinWarmup();
        return true;
      case 'start-free-sing':
        startFreeSing();
        return true;
      case 'open-add-song-sheet':
        openAddSongSheet();
        return true;
      default:
        return songRowAction(action, target);
    }
  };

  /** The presses inside a song row of My songs: open it, open a section, the whole song or a take, rename it. */
  const songRowAction = (action: string, target: HTMLElement): boolean => {
    const templateId = target.closest<HTMLElement>('[data-template-id]')?.dataset.templateId;
    switch (action) {
      case 'toggle-song-row': {
        const rowId = target.closest<HTMLElement>('[data-song-row]')?.dataset.songRow ?? null;
        expandedTemplateId = expandedTemplateId === rowId ? null : rowId;
        render();
        return true;
      }
      case 'open-section': {
        const song = templates.find((listed) => listed.id === templateId);
        const section = song?.sections?.find((saved) => saved.id === target.closest<HTMLElement>('[data-section-id]')?.dataset.sectionId);
        if (song && section) {
          openTemplateWithRange(song.id, segmentForStorage({ startSec: section.startSec, endSec: section.endSec, sourceDurationSec: song.source.durationSec }));
        }
        return true;
      }
      case 'open-whole-song':
        if (templateId) {
          openTemplateWithRange(templateId, null);
        }
        return true;
      case 'open-take': {
        const recordingId = target.closest<HTMLElement>('[data-recording-id]')?.dataset.recordingId;
        if (recordingId) {
          openSavedRecording(recordingId, 'tab');
        }
        return true;
      }
      case 'rename-song': {
        const song = templates.find((listed) => listed.id === templateId);
        if (song) {
          renaming = { templateId: song.id, draft: song.name };
          render();
          root.querySelector<HTMLInputElement>('input[name="song-name"]')?.focus();
        }
        return true;
      }
      default:
        return false;
    }
  };

  const onClick = (event: Event) => {
    const target = event.target as HTMLElement;
    // Any other press takes the delete question of a saved section back; the press itself works as usual.
    if (sectionDeleteConfirm !== null && !target.closest('[data-action="delete-section"]')) {
      endSectionDeleteConfirm();
      updateSectionPanel();
    }
    const action = target.closest<HTMLElement>('[data-action]')?.dataset.action;
    if (!action) {
      return;
    }
    // While a song is being prepared, Home and My songs take no press at all (redesign §4 R1-4, adding a song).
    if (addingSong && isTabView(view)) {
      return;
    }
    if (libraryAction(action, target)) {
      return;
    }
    if (practiceLeavePending && (action === 'toggle-playback' || action === 'retry-microphone' || action === 'toggle-recording' || action === 'confirm-start-recording')) {
      return;
    }
    // The screen behind an open practice sheet takes no taps, also where the browser has no inert support.
    if (openSheet !== null && target.closest('[data-practice-screen]')) {
      return;
    }
    if (action === 'open-practice-settings') {
      openPracticeSheet('practice-settings');
      return;
    }
    if (action === 'open-range-sheet') {
      openPracticeSheet('range');
      return;
    }
    if (action === 'close-sheet') {
      if (view === 'my-songs') {
        closeAddSongSheet();
        return;
      }
      closePracticeSheet();
      return;
    }
    if (action === 'rerun-reference-analysis') {
      // A running analysis keeps its button off; a synthetic press while it runs does nothing (redesign §4 R1-4).
      if (referenceAnalysisPercent === null) {
        options.onRerunReferenceAnalysis?.();
      }
      return;
    }
    if (action === 'toggle-reference-display') {
      showReference = !showReference;
      const selected = showReference;
      persistSetting('showReference', () => options.onShowReferenceChange?.(selected));
      render();
      return;
    }
    if (action === 'set-note-notation') {
      const chosen = target.closest<HTMLElement>('[data-note-notation]')?.dataset.noteNotation;
      if (isNoteNotation(chosen)) {
        noteNotation = chosen;
        clearViewMessage();
        persistSetting('noteNotation', () => options.onNoteNotationChange?.(chosen));
        render();
      }
      return;
    }

    if (action === 'dismiss-launch-gate') {
      rememberLaunchGateDismissal();
      beginViewIntent();
      navigate('home');
      return;
    }
    if (action === 'choose-ad-consent') {
      const chosen = target.closest<HTMLElement>('[data-ad-consent]')?.dataset.adConsent;
      if (view === 'ad-choice' && (chosen === 'accepted' || chosen === 'declined')) {
        adConsent = chosen;
        persistSetting('adConsent', () => options.onAdConsentChange?.(chosen));
        beginViewIntent();
        navigate('home');
      }
      return;
    }
    if (action === 'open-ad-privacy-options') {
      options.onOpenAdPrivacyOptions?.();
      return;
    }
    if (action === 'open-settings') {
      openSettings();
      return;
    }
    if (action === 'open-saved-recording') {
      const recordingId = target.closest<HTMLElement>('[data-recording-id]')?.dataset.recordingId;
      // A row that is already opening, or whose deletion runs or awaits confirmation, is not opened.
      if (
        recordingId
        && recordingId !== openingSavedRecordingId()
        && !recordingDeletionsInFlight.has(recordingId)
        && pendingSavedRecordingDeletion?.id !== recordingId
      ) {
        openSavedRecording(recordingId, 'settings');
      }
      return;
    }
    if (action === 'request-delete-saved-recording') {
      const recordingId = target.closest<HTMLElement>('[data-recording-id]')?.dataset.recordingId;
      // A recording that is opening cannot be deleted until its open settles.
      if (recordingId === openingSavedRecordingId()) {
        return;
      }
      pendingSavedRecordingDeletion = savedRecordings.find((saved) => saved.id === recordingId) ?? null;
      if (pendingSavedRecordingDeletion) {
        render();
      }
      return;
    }
    if (action === 'cancel-delete-saved-recording') {
      cancelSavedRecordingDeletion();
      return;
    }
    if (action === 'confirm-delete-saved-recording' && pendingSavedRecordingDeletion) {
      const deleting = pendingSavedRecordingDeletion;
      // A repeated tap while this recording is still being deleted is ignored.
      if (recordingDeletionsInFlight.has(deleting.id)) {
        return;
      }
      recordingDeletionsInFlight.add(deleting.id);
      // Deleting a row is no view intent, so a pending open still applies (truthfulness 6);
      // the intent current at confirmation tells whether the student started another action since.
      const intentAtConfirm = viewIntent;
      void Promise.resolve(options.onDeleteRecording?.(deleting.id))
        .then(() => {
          // Settled before rendering, so the row's Open is enabled again (truthfulness 6).
          recordingDeletionsInFlight.delete(deleting.id);
          savedRecordings = savedRecordings.filter((saved) => saved.id !== deleting.id);
          closeSavedRecordingDeletionDialog(deleting.id);
          if (view === 'settings') {
            render();
          }
        })
        .catch(async (error: unknown) => {
          // Resync from storage before rendering: the id may already be gone
          // there (deleted from another tab), and a later refresh would wipe
          // the failure message below. A resync failure keeps the stale list
          // because the deletion error is the more useful one to surface.
          const recordings = options.onListRecordings
            ? await Promise.resolve(options.onListRecordings()).catch(() => null)
            : null;
          if (recordings) {
            savedRecordings = [...recordings];
          }
          recordingDeletionsInFlight.delete(deleting.id);
          closeSavedRecordingDeletionDialog(deleting.id);
          if (view === 'settings') {
            render();
          }
          // Shown on Settings, or on the result a pending open showed meanwhile; a failure
          // after the student started another action is not shown (Failure visibility 1 and 5).
          if (intentAtConfirm === viewIntent) {
            showCurrentViewMessage(recordingDeletionFailureMessage(error));
          }
        })
        .finally(() => {
          // Also settles a deletion whose resync above threw before it was cleared.
          recordingDeletionsInFlight.delete(deleting.id);
        });
      return;
    }
    if (action === 'request-delete-all-data') {
      allDataDeletionPending = true;
      render();
      return;
    }
    if (action === 'cancel-delete-all-data') {
      cancelAllDataDeletion();
      return;
    }
    if (action === 'confirm-delete-all-data') {
      // Deleting everything supersedes a pending saved-recording open (truthfulness 6).
      beginViewIntent();
      void Promise.resolve(options.onDeleteAllData?.())
        .then(() => {
          allDataDeletionPending = false;
          savedRecordings = [];
          render();
        })
        .catch((error: unknown) => {
          allDataDeletionPending = false;
          render();
          const copy = settingsDataCopy(locale);
          const fallback = isDeleteDatabaseBlockedError(error) ? copy.deleteAllBlocked : copy.deleteAllFailed;
          setSettingsMessage(messageFromError(error, fallback, locale));
        });
      return;
    }
    if (action === 'set-theme') {
      const nextTheme = target.closest<HTMLElement>('[data-theme-option]')?.dataset.themeOption as ThemePreference | undefined;
      if (nextTheme && isThemePreference(nextTheme)) {
        theme = nextTheme;
        clearViewMessage();
        const selected = theme;
        persistSetting('theme', () => options.onThemeChange?.(selected));
        render();
      }
      return;
    }
    if (action === 'set-language') {
      const nextLanguage = target.closest<HTMLElement>('[data-language-option]')?.dataset.languageOption;
      if (nextLanguage === 'system' || ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'].includes(nextLanguage ?? '')) {
        languagePreference = nextLanguage as LanguagePreference;
        locale = resolveAppLocale(languagePreference, navigator.languages);
        clearViewMessage();
        const selected = languagePreference;
        persistSetting('language', () => options.onLanguageChange?.(selected));
        render();
      }
      return;
    }
    if (action === 'set-ad-consent') {
      const nextConsent = target.closest<HTMLElement>('[data-ad-consent]')?.dataset.adConsent;
      if (isAdConsent(nextConsent)) {
        adConsent = nextConsent;
        clearViewMessage();
        const selected = adConsent;
        persistSetting('adConsent', () => options.onAdConsentChange?.(selected));
        render();
      }
      return;
    }
    if (action === 'new-template') {
      editingTemplate = null;
      editorDraft = createSongEditorDraft();
      editingReferencePitches = [];
      cancelReferenceAnalysis();
      selectedSource = null;
      sourcePreview = null;
      rangePreviewActive = false;
      revokeSourcePreviewObjectUrl(sourcePreviewObjectUrl);
      sourcePreviewObjectUrl = null;
      beginViewIntent();
      navigate('editor');
      return;
    }
    if (action === 'editor-shift-down' || action === 'editor-shift-up' || action === 'editor-reset-key') {
      const input = root.querySelector<HTMLInputElement>('[name="semitone"]');
      if (!input) {
        return;
      }
      const current = Number(input.value);
      const next = action === 'editor-reset-key'
        ? 0
        : Math.max(-12, Math.min(12, current + (action === 'editor-shift-down' ? -1 : 1)));
      editorDraft = updateSongEditorDraft(editorDraft, { semitoneShift: next });
      input.value = String(next);
      updateEditorKey(root, next, locale);
      return;
    }
    if (action === 'editor-tempo-down' || action === 'editor-tempo-up' || action === 'editor-reset-tempo') {
      const input = root.querySelector<HTMLInputElement>('[name="tempo-rate"]');
      if (!input) {
        return;
      }
      const currentPercent = clampTempoPercent(Math.round(Number(input.value) * 100));
      const nextPercent = action === 'editor-reset-tempo'
        ? TEMPO_PERCENT_MAX
        : clampTempoPercent(currentPercent + (action === 'editor-tempo-down' ? -TEMPO_PERCENT_STEP : TEMPO_PERCENT_STEP));
      editorDraft = updateSongEditorDraft(editorDraft, { tempoRate: nextPercent / 100 });
      input.value = String(nextPercent / 100);
      updateEditorTempo(root, nextPercent);
      return;
    }
    if (action === 'analyze-reference-pitches' && sourcePreview) {
      runReferenceAnalysis();
      return;
    }
    if (action === 'new-warmup') {
      editingWarmup = null;
      warmupDraft = defaultWarmupDraft(locale);
      warmupNameEdited = false;
      beginViewIntent();
      navigate('warmup-editor');
      return;
    }
    if (action === 'open-template') {
      const templateId = target.closest<HTMLElement>('[data-template-id]')?.dataset.templateId;
      if (templateId) {
        openTemplateInPractice(templateId);
      }
      return;
    }
    // The resume row opens the last practice song exactly as its row in the list does (redesign §5-5 R1-3).
    if (action === 'resume-practice') {
      const templateId = target.closest<HTMLElement>('[data-resume-template-id]')?.dataset.resumeTemplateId;
      if (templateId) {
        openTemplateInPractice(templateId);
      }
      return;
    }
    if (action === 'edit-template') {
      const templateId = target.closest<HTMLElement>('[data-template-id]')?.dataset.templateId;
      const fallback = templates.find((template) => template.id === templateId) ?? null;
      if (templateId) {
        clearViewMessage();
        const isLatestIntent = beginTemplateLoadIntent();
        void Promise.resolve(options.onEditTemplate?.(templateId) ?? fallback)
          .then((template) => {
            if (template === 'superseded' || !isLatestIntent()) {
              return;
            }
            if (!template) {
              throw new CatalogCopyError(localizeAppCopy(locale, S.templateNotFound));
            }
            if (template.type === 'warmup') {
              // A warm-up has no song source: the warm-up editor edits it (Piano scale warm-up contract 8).
              warmupDraft = warmupDraftFromTemplate(template);
              warmupNameEdited = true;
              editingWarmup = template;
              navigate('warmup-editor');
              return;
            }
            const openEditor = (retainedSource: File | null) => {
              editingTemplate = template;
              editorDraft = createSongEditorDraft(template);
              editingReferencePitches = normalizeReferencePitchEvents(template.referencePitches ?? [], template.source.durationSec);
              cancelReferenceAnalysis();
              selectedSource = retainedSource;
              revokeSourcePreviewObjectUrl(sourcePreviewObjectUrl);
              sourcePreviewObjectUrl = selectedSource ? createSourcePreviewObjectUrl(selectedSource) : null;
              sourcePreview = { durationSec: template.source.durationSec, waveformPeaks: template.source.waveformPeaks ?? [] };
              navigate('editor');
            };
            if (!options.onLoadTemplateSource) {
              openEditor(null);
              return;
            }
            return Promise.resolve(options.onLoadTemplateSource(template.id)).then((source) => {
              if (source !== 'superseded' && isLatestIntent()) {
                openEditor(source);
              }
            });
          })
          .catch((error: unknown) => {
            if (isLatestIntent()) {
              setMessage(messageFromError(error, uiFeedbackMessage(locale, 'template-open-failed'), locale));
            }
          });
      }
      return;
    }
    if (action === 'save-template-edit' && editingTemplate) {
      const input = readTemplateUpdateInput(root, editorDraft, editingReferencePitches);
      if (!input.name) {
        setMessage(uiFeedbackMessage(locale, 'template-name-required'));
        return;
      }
      clearViewMessage();
      const isLatestIntent = beginViewIntent();
      void Promise.resolve(options.onSaveTemplateEdit?.(editingTemplate.id, input))
        .then((template) => {
          if (!template) {
            return;
          }
          templates = templates.map((saved) => (saved.id === template.id ? template : saved));
          if (!isLatestIntent()) {
            return;
          }
          editingTemplate = template;
          setPracticeTemplate(template);
          navigate('home');
        })
        .catch((error: unknown) => {
          if (isLatestIntent()) {
            setMessage(messageFromError(error, uiFeedbackMessage(locale, 'template-save-failed'), locale));
          }
        });
      return;
    }
    if (action === 'request-delete-template') {
      const templateId = target.closest<HTMLElement>('[data-template-id]')?.dataset.templateId;
      pendingTemplateDeletion = templates.find((template) => template.id === templateId) ?? null;
      templateDeletionFailure = null;
      if (pendingTemplateDeletion) {
        clearViewMessage();
        render();
      }
      return;
    }
    if (action === 'cancel-delete-template') {
      cancelTemplateDeletion();
      return;
    }
    if (action === 'confirm-delete-template' && pendingTemplateDeletion) {
      const deleting = pendingTemplateDeletion;
      const page = viewGeneration;
      // Deleting does not change the view, so it is no view intent: only a
      // pending open or edit of the deleted template is dropped, and it stays
      // dropped even if the deletion fails.
      options.onCancelPendingTemplateLoad?.(deleting.id);
      clearViewMessage();
      if (templateDeletionFailure) {
        templateDeletionFailure = null;
        render();
      }
      void Promise.resolve(options.onDeleteTemplate?.(deleting.id))
        .then((result) => {
          templates = templates.filter((template) => template.id !== deleting.id);
          if (editingTemplate?.id === deleting.id) {
            editingTemplate = null;
          }
          // The store clears the last practice song with its deletion.
          if (lastPracticeTemplateId === deleting.id) {
            lastPracticeTemplateId = null;
          }
          if (expandedTemplateId === deleting.id) {
            expandedTemplateId = null;
          }
          if (pendingTemplateDeletion === deleting) {
            pendingTemplateDeletion = null;
            templateDeletionFailure = null;
          }
          if (isTabView(view)) {
            render();
          }
          if (result === 'list-refresh-failed' && page === viewGeneration) {
            setMessage(uiFeedbackMessage(locale, 'template-delete-list-stale'));
          }
        })
        .catch(() => {
          // The failure belongs to the dialog that confirmed this deletion
          // (Failure visibility 3); a closed dialog or a later page shows nothing.
          if (page !== viewGeneration || pendingTemplateDeletion !== deleting) {
            return;
          }
          templateDeletionFailure = uiFeedbackMessage(locale, 'template-delete-failed');
          render();
        });
      return;
    }
    if (action === 'recover-recording') {
      const recordingId = target.closest<HTMLElement>('[data-recording-id]')?.dataset.recordingId;
      if (recordingId) {
        // The result page replaces Home once the recording is read. A template
        // opened before that is superseded and stays so even when no recording
        // is found; one opened after it is the newer intent and keeps Practice.
        clearViewMessage();
        const isLatestIntent = beginViewIntent();
        void Promise.resolve(options.onRecoverRecording?.(recordingId))
          .then((partial) => {
            if (partial && isLatestIntent()) {
              showRecording(partial, URL.createObjectURL(partial.blob), 'tab');
            }
          })
          .catch((error: unknown) => {
            if (isLatestIntent()) {
              setMessage(messageFromError(error, uiFeedbackMessage(locale, 'recording-recover-failed'), locale));
            }
          });
      }
      return;
    }
    if (action === 'discard-recoverable-recording') {
      const recordingId = target.closest<HTMLElement>('[data-recording-id]')?.dataset.recordingId;
      if (recordingId) {
        // Discarding from a result page leaves it for Home; from Home it only updates the list.
        const isLatestIntent = view === 'result-audio' || view === 'result-video' ? beginViewIntent() : null;
        const page = viewGeneration;
        clearViewMessage();
        void Promise.resolve(options.onDiscardRecoverableRecording?.(recordingId))
          .then((result) => {
            recoverableRecordings = recoverableRecordings.filter((partial) => partial.id !== recordingId);
            const staleList = result === 'list-refresh-failed';
            if (!isLatestIntent) {
              if (view === 'home') {
                render();
              }
              if (staleList && page === viewGeneration) {
                showRecoveryListStale();
              }
            } else if (isLatestIntent()) {
              navigate('home');
              if (staleList) {
                showRecoveryListStale();
              }
            }
          })
          .catch((error: unknown) => {
            const reportable = isLatestIntent ? isLatestIntent() : page === viewGeneration;
            if (reportable) {
              // Home or the result page the discard was started on.
              showCurrentViewMessage(messageFromError(error, uiFeedbackMessage(locale, 'recording-discard-failed'), locale));
            }
          });
      }
      return;
    }
    if (action === 'open-library') {
      openLibrary();
      return;
    }
    if (action === 'seek-source-preview' && sourcePreview) {
      const waveform = target.closest<SVGSVGElement>('[data-waveform]');
      const preview = root.querySelector<HTMLAudioElement>('[data-source-preview]');
      if (!waveform || !preview || !(event instanceof MouseEvent)) {
        return;
      }
      const bounds = waveform.getBoundingClientRect();
      if (bounds.width <= 0) {
        return;
      }
      const ratio = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width));
      preview.currentTime = sourcePreview.durationSec * ratio;
      updateSourcePreviewPosition(root, preview.currentTime, sourcePreview.durationSec);
      return;
    }
    if ((action === 'set-segment-start' || action === 'set-segment-end') && sourcePreview) {
      const preview = root.querySelector<HTMLAudioElement>('[data-source-preview]');
      if (!preview) {
        setMessage(uiFeedbackMessage(locale, 'source-preview-unavailable'));
        return;
      }
      setSegmentBoundary(root, action === 'set-segment-start' ? 'start' : 'end', preview.currentTime, sourcePreview.durationSec);
      updateSourceReferenceLane(root, editingReferencePitches, sourcePreview.durationSec, locale);
      return;
    }
    if (action === 'preview-segment' && sourcePreview) {
      const preview = root.querySelector<HTMLAudioElement>('[data-source-preview]');
      const start = practiceTimeOrNull(root.querySelector<HTMLInputElement>('[name="segment-start"]')?.value ?? '');
      const end = practiceTimeOrNull(root.querySelector<HTMLInputElement>('[name="segment-end"]')?.value ?? '');
      if (!preview || start === null || end === null || !isRangeLongEnough(start, end)) {
        setMessage(uiFeedbackMessage(locale, 'invalid-range'));
        return;
      }
      preview.currentTime = start;
      rangePreviewActive = true;
      void preview.play().catch(() => setMessage(uiFeedbackMessage(locale, 'source-preview-play-failed')));
      updateSourcePreviewPosition(root, start, sourcePreview.durationSec);
      return;
    }
    if (action === 'start-practice') {
      if (!selectedSource) {
        setMessage(uiFeedbackMessage(locale, 'source-required'));
        return;
      }
      const input = readPracticeStartInput(root, selectedSource, editorDraft, editingReferencePitches);
      const saveButton = root.querySelector<HTMLButtonElement>('[data-action="start-practice"]');
      if (saveButton) {
        saveButton.disabled = true;
      }
      setMessage(uiFeedbackMessage(locale, 'source-preparing'));
      const isLatestIntent = beginTemplateLoadIntent();
      void Promise.resolve(options.onStartPractice?.(input))
        .then((template) => {
          if (template === null || !isLatestIntent()) {
            return;
          }
          if (template) {
            setPracticeTemplate(template);
            activeReferenceSemitoneShift = template.semitoneShift;
          }
          navigate('practice');
          if (template) {
            reportPracticeOpened(template);
          }
        })
        .catch((error: unknown) => {
          if (isLatestIntent()) {
            setMessage(messageFromError(error, uiFeedbackMessage(locale, 'source-open-failed'), locale));
          }
        })
        .finally(() => {
          // A newer start may be pending behind the button of a newer editor.
          const current = root.querySelector<HTMLButtonElement>('[data-action="start-practice"]');
          if (current && isLatestIntent()) {
            current.disabled = false;
          }
        });
      return;
    }
    if (action === 'start-warmup' || action === 'save-warmup-edit') {
      const input = readWarmupStartInput(root, locale, warmupNameEdited);
      if (!isWarmupRangeValid(input)) {
        setMessage(uiFeedbackMessage(locale, 'warmup-range-invalid'));
        return;
      }
      clearViewMessage();
      if (action === 'save-warmup-edit') {
        saveWarmupEdit(input);
        return;
      }
      const isLatestIntent = beginTemplateLoadIntent();
      void Promise.resolve(options.onStartWarmup?.(input))
        .then((template) => {
          if (template === null || !isLatestIntent()) {
            return;
          }
          if (template) {
            setPracticeTemplate(template);
          }
          navigate('practice');
          if (template) {
            reportPracticeOpened(template);
          }
        })
        .catch((error: unknown) => {
          if (isLatestIntent()) {
            setMessage(messageFromError(error, uiFeedbackMessage(locale, 'warmup-create-failed'), locale));
          }
        });
      return;
    }
    if (action === 'toggle-playback') {
      const command = ++transportCommand;
      const eventsAtCommand = playbackStateEvents;
      const isLatestCommand = () => command === transportCommand && eventsAtCommand === playbackStateEvents;
      void Promise.resolve(options.onTogglePlayback?.())
        .then((nextState) => {
          if (isLatestCommand() && isPlaybackState(nextState)) {
            applyPlaybackState(nextState);
          }
        })
        .catch(() => {
          if (isLatestCommand()) {
            setPracticeMessage(playbackFailureMessage(locale, 'unknown'));
          }
        });
      return;
    }
    const rangeMove = action ? PRACTICE_RANGE_MOVES.get(action) : undefined;
    if (rangeMove) {
      movePracticeRange(rangeMove.edge, rangeMove.direction);
      return;
    }
    if (action === 'tap-range-start' || action === 'tap-range-end') {
      tapPracticeRange(action === 'tap-range-start' ? 'start' : 'end');
      return;
    }
    if (action === 'select-section') {
      const section = practiceSections.find((saved) => saved.id === target.closest<HTMLElement>('[data-section-id]')?.dataset.sectionId);
      const range = practiceRangeOf(practiceTemplate);
      if (section && range) {
        changePracticeRange(segmentForStorage({ startSec: section.startSec, endSec: section.endSec, sourceDurationSec: range.sourceDurationSec }));
      }
      return;
    }
    if (action === 'save-section') {
      saveCurrentRangeAsSection();
      return;
    }
    if (action === 'delete-section') {
      const matched = currentSection();
      if (!matched) {
        return;
      }
      if (sectionDeleteConfirm?.sectionId !== matched.id) {
        askSectionDeleteConfirm(matched.id);
        return;
      }
      endSectionDeleteConfirm();
      // Deleting a saved section leaves the current range as it is.
      savePracticeSections(practiceSections.filter((saved) => saved.id !== matched.id));
      return;
    }
    if (action === 'shift-down' || action === 'shift-up' || action === 'reset-key') {
      const semitoneShift = action === 'reset-key'
        ? 0
        : Math.max(-12, Math.min(12, practiceTemplate.semitoneShift + (action === 'shift-down' ? -1 : 1)));
      const previousShift = practiceTemplate.semitoneShift;
      practiceTemplate = { ...practiceTemplate, semitoneShift };
      updatePracticeKey(root, practiceTemplate.semitoneShift, locale);
      updatePracticeKeyPending();
      updateRestDisplay();
      updateQueuedKeyMessage(previousShift);
      savePracticePlayback('key', action === 'reset-key' ? options.onResetSemitone?.() : options.onSemitoneChange?.(action === 'shift-down' ? -1 : 1));
      return;
    }
    if (action === 'tempo-down' || action === 'tempo-up' || action === 'reset-tempo') {
      if (!pitchShiftEnabled) {
        return;
      }
      const nextPercent = action === 'reset-tempo'
        ? TEMPO_PERCENT_MAX
        : clampTempoPercent(practiceTempoPercent + (action === 'tempo-down' ? -TEMPO_PERCENT_STEP : TEMPO_PERCENT_STEP));
      if (nextPercent === practiceTempoPercent) {
        return;
      }
      practiceTempoPercent = nextPercent;
      updatePracticeTempo(root, practiceTempoPercent, pitchShiftEnabled);
      if (playbackState === 'playing') {
        setPracticeMessage(uiFeedbackMessage(locale, 'queued-tempo', { tempoPercent: practiceTempoPercent }), true);
      }
      savePracticePlayback('tempo', options.onTempoRateChange?.(practiceTempoPercent / 100));
      return;
    }
    if (action === 'retry-microphone') {
      clearLivePitch();
      runPracticeMicrophoneAttempt();
      return;
    }
    if (action === 'confirm-start-recording') {
      recordingPreflightVisible = false;
      render();
      if (practiceMicrophoneState === 'ready') {
        runRecordingToggle();
      }
      return;
    }
    if (action === 'cancel-recording-preflight') {
      cancelRecordingPreflight();
      return;
    }
    if (action === 'toggle-recording') {
      if (!recordingActive) {
        recordingPreflightVisible = true;
        render();
        return;
      }
      runRecordingToggle();
      return;
    }
    if (action === 'set-recording-mode' && !recordingActive) {
      const requestedMode = target.closest<HTMLElement>('[data-recording-mode]')?.dataset.recordingMode;
      if (requestedMode === 'audio' || requestedMode === 'camera') {
        recordingMode = requestedMode;
        render();
      }
      return;
    }
    if (action === 'request-delete-recording' && recording?.isFinal) {
      pendingRecordingDeletion = recording;
      render();
      return;
    }
    if (action === 'cancel-delete-recording') {
      cancelRecordingDeletion();
      return;
    }
    if (action === 'confirm-delete-recording' && pendingRecordingDeletion) {
      const deleting = pendingRecordingDeletion;
      // A repeated tap while this recording is still being deleted is ignored;
      // it must not supersede the deletion that returns to the result's origin (Settings or the last tab).
      if (recordingDeletionsInFlight.has(deleting.id)) {
        return;
      }
      recordingDeletionsInFlight.add(deleting.id);
      const isLatestIntent = beginViewIntent();
      const returnTo = resultOrigin;
      void Promise.resolve(options.onDeleteRecording?.(deleting.id))
        .then(() => {
          recordingDeletionsInFlight.delete(deleting.id);
          savedRecordings = savedRecordings.filter((saved) => saved.id !== deleting.id);
          // Leaving the result or showing another recording already released this one.
          if (recording === deleting) {
            releaseRecording();
          }
          if (isLatestIntent()) {
            if (returnTo === 'settings') {
              enterSettings();
            } else {
              navigate(lastTab);
            }
          } else if (view === 'settings') {
            // The student went Back to Settings meanwhile: the deleted row leaves the list there.
            render();
          }
        })
        .catch((error: unknown) => {
          recordingDeletionsInFlight.delete(deleting.id);
          if (!isLatestIntent()) {
            // A Settings shown meanwhile enables the row's Open again, without the failure (Failure visibility 5).
            if (view === 'settings') {
              render();
            }
            return;
          }
          pendingRecordingDeletion = null;
          render();
          setResultMessage(recordingDeletionFailureMessage(error));
        });
      return;
    }
    if (action === 'export-recording' && recording) {
      if (!options.onExportRecording) {
        setResultMessage(S.exportUnavailable);
        return;
      }
      const button = target.closest<HTMLButtonElement>('[data-action="export-recording"]');
      if (button) {
        button.disabled = true;
      }
      void Promise.resolve(options.onExportRecording?.(recording.localRecording))
        .then((result) => {
          setResultMessage(result === 'shared' ? S.exportShared : S.exportDownloadStarted);
        })
        .catch(() => setResultMessage(S.exportUnavailable))
        .finally(() => {
          const current = root.querySelector<HTMLButtonElement>('[data-action="export-recording"]');
          if (current) {
            current.disabled = false;
          }
        });
      return;
    }
  };

  // Every template Practice may show; the stored range, sections, key and tempo are the ones a failed save goes back to.
  const setPracticeTemplate = (template: PracticeTemplate) => {
    practiceTemplate = toPracticeViewTemplate(template);
    practiceRangeStored = template.segment;
    practiceSections = template.sections ?? [];
    practiceSectionsStored = practiceSections;
    practiceKeyStored = template.semitoneShift;
    practiceTempoStored = template.tempoRate ?? 1;
    sectionDrafts = null;
    newSectionNameDraft = '';
    endSectionDeleteConfirm();
  };

  /**
   * Opens a saved template in Practice, from its row in the list or from the resume row; a newer view intent
   * supersedes it.
   */
  const openTemplateInPractice = (templateId: string) => {
    clearViewMessage();
    const isLatestIntent = beginTemplateLoadIntent();
    void Promise.resolve(options.onOpenTemplate?.(templateId))
      .then((template) => {
        if (!template || !isLatestIntent()) {
          return;
        }
        setPracticeTemplate(template);
        activeReferenceSemitoneShift = template.semitoneShift;
        navigate('practice');
        reportPracticeOpened(template);
      })
      .catch((error: unknown) => {
        if (isLatestIntent()) {
          setMessage(messageFromError(error, uiFeedbackMessage(locale, 'template-open-failed'), locale));
        }
      });
  };

  // Tells the wiring that this Practice visit shows the template, so its visit starts; a song is also stored as the
  // last practice song.
  const reportPracticeOpened = (template: PracticeTemplate) => {
    practiceVisitPage = viewGeneration;
    options.onPracticeTemplateOpened?.(template.id);
    if (template.type === 'song') {
      lastPracticeOpenedPage = viewGeneration;
      options.onPracticeSongOpened?.(template.id);
    }
  };

  // The practice failure line (redesign §5-5 R1-3): a save failure or the A/B notice, until the next range change or visit.
  const showPracticeFailure = (message: string) => {
    practiceFailureMessage = message;
    writePracticeFailure(root, practiceFailureMessage);
  };

  /** Shows the current range everywhere Practice shows it: the media area (or a drag preview), the sheet and the transport. */
  const refreshPracticeRange = () => {
    updatePracticeRange(root, practiceTemplate);
    updatePracticeMedia(root, rangeDragPreview ?? practiceRangeOf(practiceTemplate), playheadSourceSec);
    updateSectionPanel();
  };

  /** The play position an A/B tap uses: only while the song sounds, not resting, paused, stopped or waiting for a render. */
  const soundingPositionSec = (): number | null => {
    if (view !== 'practice' || playbackState !== 'playing' || restCountdown !== null) {
      return null;
    }
    const positionSec = options.playbackSourceSec?.() ?? null;
    return positionSec !== null && Number.isFinite(positionSec) ? positionSec : null;
  };
  const refreshAbButtons = () => updateAbButtons(root, soundingPositionSec() !== null);

  /**
   * Saves a moved range for this Practice visit. A result that settles after
   * the student left the visit only lists the saved range (Failure visibility
   * 5); a failure shows the stored range again and says it was not saved.
   */
  const savePracticeRange = (templateId: string, segment: Segment | null) => {
    const page = viewGeneration;
    void new Promise<PracticeSaveResult | undefined>((resolve) => {
      resolve(options.onPracticeRangeChange?.(templateId, segment));
    })
      .then((saved) => {
        if (!saved || saved === 'superseded') {
          return;
        }
        const staleList = 'listRefresh' in saved;
        const template = staleList ? saved.template : saved;
        templates = templates.map((listed) => (listed.id === template.id ? template : listed));
        if (page !== viewGeneration) {
          if (isTabView(view)) {
            render();
          }
          return;
        }
        // A newer move may be pending: the shown range stays the latest move.
        practiceRangeStored = template.segment;
        if (staleList) {
          showPracticeFailure(uiFeedbackMessage(locale, 'practice-range-list-stale'));
        }
      })
      .catch((error: unknown) => {
        if (page !== viewGeneration) {
          return;
        }
        practiceTemplate = { ...practiceTemplate, segment: practiceRangeStored };
        updateRestDisplay();
        refreshPracticeRange();
        // The reverted move no longer applies from the next pass, also when a queued key notice hides it and would
        // show it again; a newer playback status stays.
        const queuedRange = uiFeedbackMessage(locale, 'queued-range');
        if (statusMessage?.view === 'practice' && statusMessage.text === queuedRange) {
          setPracticeMessage('');
        }
        if (queuedKeyReplacedText === queuedRange) {
          queuedKeyReplacedText = '';
        }
        showPracticeFailure(messageFromError(error, uiFeedbackMessage(locale, 'practice-range-save-failed'), locale));
      });
  };

  /**
   * Makes a range the current one: a nudge, an A/B tap, a handle release and a chosen section all take this path,
   * so the session plays it from the next pass and it is saved to the song (Practice range fine-tune 2-4, redesign
   * §5-5 R1-3). A range equal to the current one changes and saves nothing.
   */
  const changePracticeRange = (segment: Segment | null) => {
    const templateId = practiceTemplate.id;
    const range = practiceRangeOf(practiceTemplate);
    if (!templateId || !range || sameRange(range, practiceRange(segment, range.sourceDurationSec))) {
      refreshPracticeRange();
      return;
    }
    practiceTemplate = { ...practiceTemplate, segment };
    updateRestDisplay();
    showPracticeFailure('');
    refreshPracticeRange();
    if (playbackState !== 'idle') {
      setPracticeMessage(uiFeedbackMessage(locale, 'queued-range'), true);
    }
    savePracticeRange(templateId, segment);
  };

  /** Moves a range edge 0.1 s; the session plays it from the next pass (Practice range fine-tune 2, 3). */
  const movePracticeRange = (edge: SegmentEdge, direction: -1 | 1) => {
    const range = practiceRangeOf(practiceTemplate);
    const moved = range ? moveSegmentEdge(range, edge, direction) : null;
    if (moved) {
      changePracticeRange(segmentForStorage(moved));
    }
  };

  /**
   * Sets an edge at the play position the engine reports now (redesign §5-5 R1-3, A/B taps); a tap while nothing
   * sounds does nothing, and one that would leave less than 0.5 s says so on the failure line.
   */
  const tapPracticeRange = (edge: SegmentEdge) => {
    const positionSec = soundingPositionSec();
    const range = practiceRangeOf(practiceTemplate);
    if (positionSec === null || !range) {
      refreshAbButtons();
      return;
    }
    const tapped = tapRangeEdge(range, edge, positionSec);
    if (!tapped.ok) {
      showPracticeFailure(uiFeedbackMessage(locale, 'section-too-short'));
      return;
    }
    changePracticeRange(tapped.segment);
  };

  // A drag that lost its handle or a release the page never saw goes back to the range it started from, as a cancel
  // does, so no later press saves its edge.
  const abandonRangeDrag = () => {
    rangeDrag = null;
    rangeDragPreview = null;
    refreshPracticeRange();
  };

  /**
   * A redraw of Practice replaced the handle being dragged: the new one takes the pointer, so the drag goes on while
   * playing or not and its release still saves once. The drag ends without saving when its handle is gone or the
   * browser no longer has its pointer; the caller draws the range after this.
   */
  const recaptureRangeDrag = () => {
    if (rangeDrag === null) {
      return;
    }
    const handle = root.querySelector<HTMLElement>(`[data-range-handle="${rangeDrag.edge}"]`);
    if (!handle) {
      rangeDrag = null;
      rangeDragPreview = null;
      return;
    }
    // jsdom and old WebViews lack capture; there the drag goes on as it started.
    if (typeof handle.setPointerCapture !== 'function') {
      return;
    }
    try {
      handle.setPointerCapture(rangeDrag.pointerId);
    } catch (error) {
      if (!(error instanceof DOMException)) {
        throw error;
      }
      rangeDrag = null;
      rangeDragPreview = null;
    }
  };

  /** Starts dragging the handle pressed, or the nearer one when the press is in both hit areas (redesign §5-5 R1-3). */
  const onPointerDown = (event: PointerEvent) => {
    // A pointer pressed again while it drags was released where the page could not see it.
    if (rangeDrag !== null && event.pointerId === rangeDrag.pointerId) {
      abandonRangeDrag();
    }
    const pressed = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-range-handle]') : null;
    const track = root.querySelector<HTMLElement>('[data-practice-range-track]');
    const range = practiceRangeOf(practiceTemplate);
    if (!pressed || !track || !range || rangeDrag !== null || openSheet !== null || event.button !== 0) {
      return;
    }
    const trackBox = track.getBoundingClientRect();
    if (trackBox.width <= 0) {
      return;
    }
    const secondsPerPixel = range.sourceDurationSec / trackBox.width;
    const pressedSec = Math.max(0, Math.min(range.sourceDurationSec, (event.clientX - trackBox.left) * secondsPerPixel));
    const inBoth = Array.from(root.querySelectorAll<HTMLElement>('[data-range-handle]')).every((handle) => {
      const box = handle.getBoundingClientRect();
      return event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
    });
    const edge: SegmentEdge = inBoth ? pickNearerHandle(range, pressedSec) : pressed.dataset.rangeHandle === 'end' ? 'end' : 'start';
    event.preventDefault();
    // A captured pointer keeps reaching the handle when the finger leaves it; jsdom and old WebViews lack capture.
    if (typeof pressed.setPointerCapture === 'function') {
      pressed.setPointerCapture(event.pointerId);
    }
    rangeDrag = { pointerId: event.pointerId, edge, startClientX: event.clientX, startSec: edge === 'start' ? range.startSec : range.endSec, secondsPerPixel };
  };

  // The edge a drag points at now, before it is limited; a failed save that reverts the range meanwhile limits it anew.
  const draggedSec = (event: PointerEvent): number | null => (rangeDrag && event.pointerId === rangeDrag.pointerId
    ? rangeDrag.startSec + (event.clientX - rangeDrag.startClientX) * rangeDrag.secondsPerPixel
    : null);

  const onPointerMove = (event: PointerEvent) => {
    const valueSec = draggedSec(event);
    const range = practiceRangeOf(practiceTemplate);
    if (valueSec === null || !rangeDrag || !range) {
      return;
    }
    // A mouse that moves with its main button up was released outside the page.
    if (event.pointerType === 'mouse' && (event.buttons & 1) === 0) {
      abandonRangeDrag();
      return;
    }
    event.preventDefault();
    rangeDragPreview = dragRangeEdge(range, rangeDrag.edge, valueSec);
    updatePracticeMedia(root, rangeDragPreview, playheadSourceSec);
  };

  // A release saves the dragged edge once, rounded to 0.1 s; a cancel goes back to the range the drag started from.
  const onPointerEnd = (event: PointerEvent) => {
    const valueSec = draggedSec(event);
    const drag = rangeDrag;
    if (valueSec === null || !drag) {
      return;
    }
    rangeDrag = null;
    rangeDragPreview = null;
    const range = practiceRangeOf(practiceTemplate);
    if (event.type === 'pointercancel' || !range) {
      refreshPracticeRange();
      return;
    }
    changePracticeRange(commitRangeEdge(range, drag.edge, valueSec));
  };

  // A browser takes the capture back after a release (the drag has ended then) or when it loses the pointer.
  const onLostPointerCapture = (event: PointerEvent) => {
    if (rangeDrag !== null && event.pointerId === rangeDrag.pointerId) {
      abandonRangeDrag();
    }
  };

  // The first saved section equal to the current range, at millisecond precision; none for a warm-up.
  const currentSection = (): SavedSection | null => {
    const range = practiceRangeOf(practiceTemplate);
    return range ? findMatchingSection(practiceSections, practiceTemplate.segment ?? null, range.sourceDurationSec) : null;
  };

  /**
   * Shows the saved sections in the range sheet: the chips, the current section card and the save row. Controls that
   * stay are changed in place: a field input ends when a press or Tab moves the focus, before that press clicks or the
   * focus lands, so a replaced control would lose both. The typed values come from the drafts, and a focused control
   * that went away gives its focus to the one that took its place.
   */
  const updateSectionPanel = () => {
    const range = practiceRangeOf(practiceTemplate);
    const chipsBox = root.querySelector<HTMLElement>('[data-section-chips]');
    const card = root.querySelector<HTMLElement>('[data-section-card]');
    const saveRow = root.querySelector<HTMLElement>('[data-section-save]');
    if (!range || !chipsBox || !card || !saveRow) {
      return;
    }
    const matched = currentSection();
    const drafts = matched && sectionDrafts?.sectionId === matched.id ? sectionDrafts : null;
    const copy = sectionCopy(locale);
    const state: SectionPanelState = {
      locale,
      sections: practiceSections,
      range,
      matched,
      nameDraft: drafts?.name ?? null,
      memoDraft: drafts?.memo ?? null,
      newNameDraft: newSectionNameDraft,
      defaultName: copy.defaultName(nextSectionNumber(practiceSections, copy.defaultName)),
      confirmingDelete: matched !== null && sectionDeleteConfirm?.sectionId === matched.id
    };
    const focusedControl = focusedSheetControlOf(root);
    const selection = focusedTextSelectionOf(root);
    const focused = root.ownerDocument.activeElement;
    const panelHadFocus = [chipsBox, card, saveRow].some((box) => box.contains(focused));
    replacingPage = true;
    patchChildren(chipsBox, parseMarkup(sectionChipsMarkup(state)));
    chipsBox.hidden = practiceSections.length === 0;
    patchChildren(card, parseMarkup(sectionCardMarkup(state)));
    patchChildren(saveRow, parseMarkup(sectionSaveRowMarkup(state)));
    saveRow.hidden = matched !== null;
    replacingPage = false;
    if (!panelHadFocus || !focusedControl || focused?.isConnected) {
      return;
    }
    const sheet = root.querySelector<HTMLElement>('[data-sheet="range"]');
    const control = sheet?.querySelector<HTMLElement>(`[data-sheet-control="${focusedControl}"]`) ?? (sheet ? sheetFocusables(sheet)[0] : undefined);
    control?.focus();
    if (selection && control instanceof HTMLInputElement) {
      control.setSelectionRange(selection.start, selection.end, selection.direction);
    }
  };

  /**
   * Saves the whole saved-section list of the song in Practice in the background; the sheet shows it at once. A
   * result that settles after the student left only lists it (Failure visibility 5); a failure shows the stored list
   * again and says it was not saved.
   */
  const savePracticeSections = (sections: SavedSection[]) => {
    const templateId = practiceTemplate.id;
    if (!templateId) {
      return;
    }
    practiceSections = sections;
    updateSectionPanel();
    const page = viewGeneration;
    void new Promise<PracticeSaveResult | undefined>((resolve) => {
      resolve(options.onPracticeSectionsChange?.(templateId, sections));
    })
      .then((saved) => {
        if (!saved || saved === 'superseded') {
          return;
        }
        const template = 'listRefresh' in saved ? saved.template : saved;
        const storedSections = template.sections ?? [];
        // The list takes only the stored sections, so it never goes back to an older range, key or tempo.
        templates = templates.map((listed) => (listed.id === template.id ? { ...listed, sections: storedSections } : listed));
        if (page !== viewGeneration) {
          if (isTabView(view)) {
            render();
          }
          return;
        }
        practiceSectionsStored = storedSections;
      })
      .catch(() => {
        if (page !== viewGeneration) {
          return;
        }
        practiceSections = practiceSectionsStored;
        updateSectionPanel();
        showPracticeFailure(uiFeedbackMessage(locale, 'section-save-failed'));
      });
  };

  /** Saves the current range as a new section, under the typed name or the next default one (redesign §5-5 R1-3). */
  const saveCurrentRangeAsSection = () => {
    const range = practiceRangeOf(practiceTemplate);
    if (!range || practiceSections.length >= MAX_SAVED_SECTIONS || currentSection()) {
      return;
    }
    const copy = sectionCopy(locale);
    const typed = truncateCodePoints((root.querySelector<HTMLInputElement>('[name="section-new-name"]')?.value ?? newSectionNameDraft).trim(), MAX_SECTION_NAME_LENGTH);
    const name = typed || copy.defaultName(nextSectionNumber(practiceSections, copy.defaultName));
    newSectionNameDraft = '';
    savePracticeSections([...practiceSections, { id: crypto.randomUUID(), name, startSec: range.startSec, endSec: range.endSec, memo: '' }]);
  };

  /**
   * Ends the input of the current section's name or memo: a changed value is saved, cut to its length in code
   * points; an empty name is not saved and the name shown again.
   */
  const commitSectionField = (field: 'name' | 'memo', value: string) => {
    const matched = currentSection();
    if (!matched) {
      return;
    }
    if (sectionDrafts?.sectionId === matched.id) {
      sectionDrafts = { ...sectionDrafts, [field]: null };
    }
    const committed = truncateCodePoints(value.trim(), field === 'name' ? MAX_SECTION_NAME_LENGTH : MAX_SECTION_MEMO_LENGTH);
    if ((field === 'name' && committed === '') || committed === matched[field]) {
      updateSectionPanel();
      return;
    }
    savePracticeSections(practiceSections.map((saved) => (saved.id === matched.id ? { ...saved, [field]: committed } : saved)));
  };

  // Closing the range sheet, or leaving Practice with it open, ends the input of a typed section name or memo.
  const commitSectionDrafts = () => {
    const drafts = sectionDrafts;
    sectionDrafts = null;
    if (!drafts || currentSection()?.id !== drafts.sectionId) {
      return;
    }
    if (drafts.name !== null) {
      commitSectionField('name', drafts.name);
    }
    if (drafts.memo !== null) {
      commitSectionField('memo', drafts.memo);
    }
  };

  const askSectionDeleteConfirm = (sectionId: string) => {
    endSectionDeleteConfirm();
    sectionDeleteConfirm = {
      sectionId,
      timer: setTimeout(() => {
        sectionDeleteConfirm = null;
        updateSectionPanel();
      }, SECTION_DELETE_CONFIRM_MS)
    };
    updateSectionPanel();
  };

  const endSectionDeleteConfirm = () => {
    if (sectionDeleteConfirm) {
      clearTimeout(sectionDeleteConfirm.timer);
      sectionDeleteConfirm = null;
    }
  };

  /**
   * Follows the save of a key or tempo chosen in Practice (redesign §5-5 R1-3, key and tempo saves). A result that settles
   * after the student left only lists it; a failure shows the stored value again and says it was not saved.
   */
  const savePracticePlayback = (kind: 'key' | 'tempo', saving: Promise<PracticeSaveResult> | PracticeSaveResult | void) => {
    if (saving === undefined) {
      return;
    }
    const page = viewGeneration;
    void Promise.resolve(saving)
      .then((saved) => {
        if (saved === 'superseded') {
          return;
        }
        const template = 'listRefresh' in saved ? saved.template : saved;
        templates = templates.map((listed) => (listed.id !== template.id
          ? listed
          : kind === 'key' ? { ...listed, semitoneShift: template.semitoneShift } : { ...listed, tempoRate: template.tempoRate }));
        if (page !== viewGeneration) {
          if (isTabView(view)) {
            render();
          }
          return;
        }
        if (kind === 'key') {
          practiceKeyStored = template.semitoneShift;
        } else {
          practiceTempoStored = template.tempoRate ?? 1;
        }
      })
      .catch(() => {
        if (page !== viewGeneration) {
          return;
        }
        if (kind === 'key') {
          const previousShift = practiceTemplate.semitoneShift;
          practiceTemplate = { ...practiceTemplate, semitoneShift: practiceKeyStored };
          updatePracticeKey(root, practiceTemplate.semitoneShift, locale);
          updatePracticeKeyPending();
          updateRestDisplay();
          updateQueuedKeyMessage(previousShift);
        } else {
          // The failed tempo no longer waits for the next pass.
          const failedNotice = uiFeedbackMessage(locale, 'queued-tempo', { tempoPercent: practiceTempoPercent });
          if (statusMessage?.view === 'practice' && statusMessage.text === failedNotice) {
            setPracticeMessage('');
          }
          practiceTempoPercent = clampTempoPercent(Math.round(practiceTempoStored * 100));
          updatePracticeTempo(root, practiceTempoPercent, pitchShiftEnabled);
        }
        showPracticeFailure(uiFeedbackMessage(locale, kind === 'key' ? 'key-save-failed' : 'tempo-save-failed'));
      });
  };

  const onChange = (event: Event) => {
    const input = event.target as HTMLInputElement;
    if (input.matches('[data-song-file-input]')) {
      // Emptied at once, so picking the same file again after a failure is a change again (redesign §4 R1-4).
      const file = input.files?.[0] ?? null;
      input.value = '';
      if (file && !addingSong) {
        addSongFromFile(file, view === 'my-songs' ? 'sheet' : 'home');
      }
      return;
    }
    if (input.type === 'file') {
      stopSourcePreview();
      revokeSourcePreviewObjectUrl(sourcePreviewObjectUrl);
      sourcePreviewObjectUrl = null;
      selectedSource = input.files?.[0] ?? null;
      sourcePreview = null;
      editingReferencePitches = [];
      cancelReferenceAnalysis();
      rangePreviewActive = false;
      const source = selectedSource;
      render();
      if (!source) {
        setMessage('');
        return;
      }
      sourcePreviewObjectUrl = createSourcePreviewObjectUrl(source);
      void Promise.resolve(options.onInspectSource?.(source))
        .then((preview) => {
          if (source !== selectedSource || !preview) {
            return;
          }
          sourcePreview = preview;
          render();
          setMessage(uiFeedbackMessage(locale, 'source-selected', { sourceName: source.name }));
        })
        .catch((error: unknown) => setMessage(messageFromError(error, uiFeedbackMessage(locale, 'source-analyze-failed'), locale)));
      return;
    }
    if (WARMUP_SETTING_FIELDS.includes(input.name)) {
      warmupDraft = readWarmupDraft(root, warmupDraft.name);
      if (!warmupNameEdited) {
        // An untouched name follows the scale settings in the current locale (Piano scale warm-up contract 9).
        warmupDraft = { ...warmupDraft, name: warmupDraftName(locale, warmupDraft) };
        const nameInput = root.querySelector<HTMLInputElement>('[name="warmup-name"]');
        if (nameInput) {
          nameInput.value = warmupDraft.name;
        }
      }
      return;
    }
    if (input.name === 'warmup-name') {
      if (!input.value.trim()) {
        warmupNameEdited = false;
        input.value = warmupDraftName(locale, readWarmupDraft(root, ''));
      }
      warmupDraft = { ...warmupDraft, name: input.value };
      return;
    }
    if (input.name === 'loops') {
      editorDraft = updateSongEditorDraft(editorDraft, { loopCount: Number(input.value) });
      return;
    }
    if (input.name === 'rest') {
      editorDraft = updateSongEditorDraft(editorDraft, { restSeconds: Number(input.value) });
      return;
    }
    if (input.name === 'microphone-calibration') {
      calibrationCents = Math.max(-100, Math.min(100, Math.round(Number(input.value))));
      clearViewMessage();
      const selected = calibrationCents;
      persistSetting('microphoneCalibrationCents', () => options.onCalibrationChange?.(selected));
      updateCalibrationValue(root, calibrationCents);
      return;
    }
    if (input.name === 'pitch-viewport-highest') {
      const requestedMidi = Number(input.value);
      fixedPitchHighestMidi = isPracticeViewportHighestMidi(requestedMidi) ? requestedMidi : null;
      pitchViewport = fixedPitchHighestMidi === null ? createPitchViewport() : createFixedPitchViewport(fixedPitchHighestMidi);
      render();
      return;
    }
    if (input.name === 'section-name' || input.name === 'section-memo') {
      if (!replacingPage) {
        commitSectionField(input.name === 'section-name' ? 'name' : 'memo', input.value);
      }
      return;
    }
    if (input.name === 'practice-loop-count' || input.name === 'practice-rest') {
      const previousTemplate = practiceTemplate;
      const loopCount = Number(root.querySelector<HTMLSelectElement>('[name="practice-loop-count"]')?.value);
      const restSeconds = Number(root.querySelector<HTMLSelectElement>('[name="practice-rest"]')?.value);
      if (!Number.isInteger(loopCount) || loopCount < 1 || !Number.isFinite(restSeconds) || restSeconds < 0) {
        return;
      }
      const controls = root.querySelectorAll<HTMLSelectElement>('[name="practice-loop-count"], [name="practice-rest"]');
      controls.forEach((control) => { control.disabled = true; });
      const persist = options.onPracticeRepeatSettingsChange
        ? options.onPracticeRepeatSettingsChange({ loopCount, restSeconds })
        : { ...previousTemplate, loopCount, restSeconds } as PracticeTemplate;
      void Promise.resolve(persist)
        .then((updatedTemplate) => {
          practiceTemplate = {
            ...practiceTemplate,
            loopCount: updatedTemplate.loopCount,
            restSeconds: updatedTemplate.restSeconds
          };
          const visibleTotalPasses = activePracticeTotalPasses ?? practiceTemplate.loopCount;
          currentPracticePass = normalizePracticePass(currentPracticePass, visibleTotalPasses);
          updatePracticeStage(root, visibleTotalPasses, currentPracticePass, locale);
        })
        .catch((error: unknown) => {
          const currentLoopCount = root.querySelector<HTMLSelectElement>('[name="practice-loop-count"]');
          const currentRest = root.querySelector<HTMLSelectElement>('[name="practice-rest"]');
          if (currentLoopCount) currentLoopCount.value = String(previousTemplate.loopCount);
          if (currentRest) currentRest.value = String(previousTemplate.restSeconds);
          setPracticeMessage(messageFromError(error, uiFeedbackMessage(locale, 'repeat-settings-save-failed'), locale));
        })
        .finally(() => {
          root.querySelectorAll<HTMLSelectElement>('[name="practice-loop-count"], [name="practice-rest"]')
            .forEach((control) => { control.disabled = false; });
        });
    }
  };

  const onInput = (event: Event) => {
    const input = event.target as HTMLInputElement;
    if (input.name === 'song-name') {
      if (renaming) {
        renaming = { ...renaming, draft: input.value };
      }
      return;
    }
    if (input.name === 'section-name' || input.name === 'section-memo') {
      const matched = currentSection();
      if (matched) {
        const drafts = sectionDrafts?.sectionId === matched.id ? sectionDrafts : { sectionId: matched.id, name: null, memo: null };
        sectionDrafts = input.name === 'section-name' ? { ...drafts, name: input.value } : { ...drafts, memo: input.value };
      }
      return;
    }
    if (input.name === 'section-new-name') {
      newSectionNameDraft = input.value;
      return;
    }
    if (input.name === 'template-name') {
      editorDraft = updateSongEditorDraft(editorDraft, { name: input.value });
      return;
    }
    if (input.name === 'warmup-name') {
      warmupNameEdited = input.value.trim() !== '';
      warmupDraft = { ...warmupDraft, name: input.value };
      return;
    }
    if ((input.name === 'segment-start' || input.name === 'segment-end') && sourcePreview) {
      updateSourceReferenceLane(root, editingReferencePitches, sourcePreview.durationSec, locale);
      return;
    }
    const boundary = input.dataset.waveformBoundary;
    if (!boundary || !sourcePreview) {
      return;
    }
    const duration = sourcePreview.durationSec;
    const startInput = root.querySelector<HTMLInputElement>('[data-waveform-boundary="start"]');
    const endInput = root.querySelector<HTMLInputElement>('[data-waveform-boundary="end"]');
    const startValue = Number(startInput?.value ?? 0);
    const endValue = Number(endInput?.value ?? duration);
    const next = boundary === 'start'
      ? Math.min(Math.max(0, Number(input.value)), endValue - 0.5)
      : Math.max(Math.min(duration, Number(input.value)), startValue + 0.5);
    input.value = String(next);
    const numberInput = root.querySelector<HTMLInputElement>(`[name="segment-${boundary}"]`);
    if (numberInput) {
      numberInput.value = formatPracticeTime(next);
    }
    updateSourceReferenceLane(root, editingReferencePitches, duration, locale);
  };

  const onKeydown = (event: KeyboardEvent) => {
    const openedSheet = openSheet ?? (view === 'my-songs' && addSongSheetOpen ? 'add-song' : null);
    const sheet = openedSheet ? root.querySelector<HTMLElement>(`[data-sheet="${openedSheet}"]`) : null;
    if (sheet && trapSheetFocus(event, sheet)) {
      return;
    }
    const input = event.target as HTMLInputElement;
    if (event.key !== 'Enter') {
      return;
    }
    if (input.name === 'section-name' || input.name === 'section-memo') {
      // An Enter that picks a Korean composition's syllable is no end of the input (keyCode 229 on WebKit).
      if (event.isComposing || event.keyCode === 229) {
        return;
      }
      event.preventDefault();
      commitSectionField(input.name === 'section-name' ? 'name' : 'memo', input.value);
      return;
    }
    if (input.name === 'song-name' && renaming) {
      // An Enter that picks a composition's syllable is no end of the input either.
      if (event.isComposing || event.keyCode === 229) {
        return;
      }
      event.preventDefault();
      commitRename(renaming, input.value);
      render();
    }
  };

  const onBlur = (event: FocusEvent) => {
    const input = event.target as HTMLInputElement;
    // The focus moving away ends a song name input in My songs (redesign §4 R1-4, renaming).
    if (input.name === 'song-name' && renaming && !replacingPage) {
      commitRename(renaming, input.value);
      render();
    }
    // The focus moving away ends a section name or memo input; after an Enter save a browser reports no change for a
    // value typed back to the one the field had when it took the focus.
    if ((input.name === 'section-name' || input.name === 'section-memo') && !replacingPage) {
      commitSectionField(input.name === 'section-name' ? 'name' : 'memo', input.value);
    }
  };

  const onResultMediaEvent = (event: Event) => {
    const media = event.target;
    if (!(media instanceof HTMLMediaElement) || !media.matches('[data-local-media]')) {
      return;
    }
    const result = media.closest<HTMLElement>('[data-result-state]');
    if (!result) {
      return;
    }
    const mediaState: ResultMediaState = event.type === 'loadedmetadata' ? 'playable' : 'error';
    // Kept with the recording, so a re-render shows the same check result (Failure visibility 1).
    if (recording) {
      recording.mediaState = mediaState;
    }
    media.controls = mediaState === 'playable';
    result.dataset.resultState = mediaState;
    const status = result.querySelector<HTMLElement>('[data-result-media-status]');
    if (status) {
      status.textContent = localizeAppCopy(locale, RESULT_MEDIA_STATUS[mediaState]);
    }
  };

  const onSourcePreviewTimeUpdate = (event: Event) => {
    const preview = event.target;
    if (!(preview instanceof HTMLAudioElement) || !preview.matches('[data-source-preview]') || !sourcePreview) {
      return;
    }
    if (rangePreviewActive) {
      const start = practiceTimeOrNull(root.querySelector<HTMLInputElement>('[name="segment-start"]')?.value ?? '');
      const end = practiceTimeOrNull(root.querySelector<HTMLInputElement>('[name="segment-end"]')?.value ?? '');
      if (start !== null && end !== null && preview.currentTime >= end) {
        preview.currentTime = start;
        void preview.play().catch(() => setMessage(uiFeedbackMessage(locale, 'source-preview-resume-failed')));
      }
    }
    updateSourcePreviewPosition(root, preview.currentTime, sourcePreview.durationSec);
  };

  root.addEventListener('click', onClick);
  root.addEventListener('change', onChange);
  root.addEventListener('input', onInput);
  root.addEventListener('keydown', onKeydown);
  root.addEventListener('blur', onBlur, true);
  root.addEventListener('loadedmetadata', onResultMediaEvent, true);
  root.addEventListener('error', onResultMediaEvent, true);
  root.addEventListener('timeupdate', onSourcePreviewTimeUpdate, true);
  root.addEventListener('pointerdown', onPointerDown);
  root.addEventListener('pointermove', onPointerMove);
  root.addEventListener('pointerup', onPointerEnd);
  root.addEventListener('pointercancel', onPointerEnd);
  root.addEventListener('lostpointercapture', onLostPointerCapture);
  window.addEventListener('vocaldrill:back', onBackEvent);
  render();
  options.onViewChange?.(view);
  return {
    // Runtime navigations (e.g. a stopped recording's result) are the latest intent too.
    navigate: (nextView) => {
      beginViewIntent();
      navigate(nextView);
    },
    setLivePitch: (pitch) => {
      const timestampedPitch: TimestampedLivePitchView = { ...pitch, timestampMs: pitch.timestampMs ?? performance.now() };
      const judgement = judgeLiveFrame(liveVerdicts, octaveNotices, timestampedPitch, latestOctaveNotice);
      latestPitch = pitch;
      latestVerdict = judgement.verdict;
      latestOctaveNotice = judgement.octaveNotice;
      pitchHistory.push({ ...timestampedPitch, curveClass: judgement.curveClass });
      practicePitchRange = extendPracticePitchRange(practicePitchRange, timestampedPitch);
      // The media playhead follows the source position; a frame without one (a rest) leaves it in place.
      if (typeof pitch.sourceTimeSec === 'number' && Number.isFinite(pitch.sourceTimeSec)) {
        playheadSourceSec = pitch.sourceTimeSec;
        updatePracticeMedia(root, rangeDragPreview ?? practiceRangeOf(practiceTemplate), playheadSourceSec);
      }
      // A frame follows the engine into and out of a render wait, which no other event reports.
      refreshAbButtons();
      const windowStart = timestampedPitch.timestampMs - LANE_PAST_MS;
      while (pitchHistory.length > 0 && pitchHistory[0].timestampMs < windowStart) {
        pitchHistory.shift();
      }
      if (fixedPitchHighestMidi === null) {
        pitchViewport = advancePitchViewport(pitchViewport, pitchHistory);
        pitchViewport = fitPitchViewportToActiveReference(pitchViewport, pitchHistory, practiceTemplate.practiceReferencePitches ?? [], activeReferenceSemitoneShift);
      }
      updateLivePitch(root, pitch, locale, judgement, noteNotation);
      updateLivePitchChart();
      updatePitchRangeSummary(root, practicePitchRangeSummary(practicePitchRange, locale, noteNotation));
    },
    setReferenceSemitoneShift: (semitoneShift, tempoRate) => {
      activeReferenceSemitoneShift = semitoneShift;
      // A pass starts now and plays the range the session holds now; a range moved during it applies from the next one.
      activeRangeEndSec = practiceRangeOf(practiceTemplate)?.endSec ?? null;
      if (tempoRate !== undefined && Number.isFinite(tempoRate) && tempoRate > 0) {
        activeReferenceTempoRate = tempoRate;
      }
      if (fixedPitchHighestMidi === null) {
        pitchViewport = fitPitchViewportToActiveReference(pitchViewport, pitchHistory, practiceTemplate.practiceReferencePitches ?? [], activeReferenceSemitoneShift);
      }
      updatePracticeKeyPending();
      updateLivePitchChart();
      refreshAbButtons();
    },
    setPlaybackState: (state) => {
      playbackStateEvents += 1;
      applyPlaybackState(state);
    },
    setPracticePass: (pass, totalPasses) => {
      activePracticeTotalPasses = totalPasses === undefined ? null : normalizePracticeTotalPasses(totalPasses);
      const visibleTotalPasses = activePracticeTotalPasses ?? practiceTemplate.loopCount;
      currentPracticePass = normalizePracticePass(pass, visibleTotalPasses);
      updatePracticeStage(root, visibleTotalPasses, currentPracticePass, locale);
    },
    setPlaybackFailure: (reason) => setPracticeMessage(playbackFailureMessage(locale, reason)),
    setPracticeMessage: (message, progressNotice) => setPracticeMessage(message, progressNotice),
    setRestCountdown: (countdown) => {
      restCountdown = countdown;
      updateRestDisplay();
      refreshAbButtons();
    },
    setTemplates: (nextTemplates) => {
      templates = [...nextTemplates];
      if (expandedTemplateId !== null && !templates.some((listed) => listed.id === expandedTemplateId)) {
        expandedTemplateId = null;
      }
      if (isTabView(view)) {
        render();
      }
    },
    setRecoverableRecordings: (nextRecoverableRecordings) => {
      recoverableRecordings = [...nextRecoverableRecordings];
      recoveryListUnavailable = false;
      if (statusMessage?.recoveryListStale) {
        statusMessage = null;
      }
      if (view === 'home') {
        render();
      }
    },
    setRecoverableRecordingsUnavailable: () => {
      recoveryListUnavailable = true;
      if (view === 'home') {
        render();
      }
    },
    setTheme: (nextTheme) => {
      theme = nextTheme;
      if (view === 'settings') {
        render();
        return;
      }
      const page = root.querySelector<HTMLElement>('[data-view]');
      if (page) {
        // Other pages only carry the theme; re-rendering them would drop what the student entered.
        page.dataset.theme = theme;
      }
    },
    setLanguagePreference: (language) => {
      languagePreference = language;
      locale = resolveAppLocale(languagePreference, navigator.languages);
      render();
    },
    setAdConsent: (consent) => {
      adConsent = consent;
      if (view === 'settings') {
        render();
      }
    },
    setCalibrationCents: (cents) => {
      calibrationCents = cents;
      if (view === 'settings') {
        render();
      }
    },
    setNoteNotation: (notation) => {
      noteNotation = notation;
      // A result keeps its playing media; it writes the notation from its next render.
      if (view === 'settings' || view === 'practice') {
        render();
      }
    },
    setShowReference: (show) => {
      showReference = show;
      if (view === 'practice') {
        render();
      }
    },
    showSettingsSaveFailure,
    handleBack,
    setAdPrivacyOptionsAvailable: (available) => {
      adPrivacyOptionsAvailable = available;
      if (view === 'settings') {
        render();
      }
    },
    setLastPracticeTemplateId: (id) => {
      lastPracticeTemplateId = id;
      lastPracticeReadFailed = false;
      if (view === 'home') {
        render();
      }
    },
    showLastPracticeSaveFailure: () => {
      // Only the Practice visit the song was opened in says so (Failure visibility 5).
      if (view === 'practice' && viewGeneration === lastPracticeOpenedPage) {
        showPracticeFailure(uiFeedbackMessage(locale, 'last-practice-save-failed'));
      }
    },
    setReferenceAnalysisProgress: (percent) => {
      if (percent === referenceAnalysisPercent) {
        return;
      }
      referenceAnalysisPercent = percent;
      // Any other practice message wins: the progress replaces only no message or an earlier progress.
      const shown = statusMessage?.view === 'practice' ? statusMessage.text : '';
      if (view === 'practice' && (shown === '' || referenceProgressTexts.has(shown))) {
        setPracticeMessage('');
      }
      // S4a's rerun button is off with the progress beside it while an analysis runs.
      updateReferenceRerun(root, referenceProgressText() || null);
    },
    setPracticeReference: (templateId, pitches) => {
      if (practiceTemplate.id !== templateId) {
        return;
      }
      practiceTemplate = { ...practiceTemplate, referencePitches: [...pitches], practiceReferencePitches: dropShortReferenceExcursions(pitches) };
      if (view === 'practice') {
        render();
      }
    },
    showPracticeVisitFailure: (failure) => {
      // Only the Practice visit whose work failed says so (Failure visibility 5).
      if (view === 'practice' && viewGeneration === practiceVisitPage) {
        showPracticeFailure(uiFeedbackMessage(locale, failure));
      }
    },
    setWarmupTargetNote: (note) => {
      warmupTargetNote = note;
      updateWarmupTarget(root, note, locale, noteNotation);
      updateLivePitchChart();
    },
    setPitchShiftCapability: (capability) => {
      pitchShiftEnabled = capability.enabled;
      pitchShiftReason = capability.reason;
      if (!capability.enabled) {
        playbackState = 'idle';
        // B8: render failures demote playback to the original tempo, so the
        // disabled control must show 100% again.
        practiceTempoPercent = TEMPO_PERCENT_MAX;
        activeReferenceTempoRate = 1;
      }
      if (view === 'practice') {
        render();
      } else {
        reportPracticeActivity();
      }
    },
    setRecordingActive: (isActive) => {
      recordingActive = isActive;
      updateRecordingControls(root, recordingActive, locale);
      // A recording that ended while the microphone was not ready leaves no new one to start.
      const record = root.querySelector<HTMLButtonElement>('[data-action="toggle-recording"]');
      if (record && !recordingActive && practiceMicrophoneState !== 'ready') {
        record.disabled = true;
      }
      reportPracticeActivity();
    },
    setWarmupRunActive: (isActive) => {
      warmupRunActive = isActive;
      reportPracticeActivity();
    },
    showRecording: (localRecording) => {
      beginViewIntent();
      showRecording(localRecording, URL.createObjectURL(localRecording.blob), 'tab');
    },
    destroy: () => {
      root.removeEventListener('click', onClick);
      root.removeEventListener('change', onChange);
      root.removeEventListener('input', onInput);
      root.removeEventListener('keydown', onKeydown);
      root.removeEventListener('blur', onBlur, true);
      root.removeEventListener('loadedmetadata', onResultMediaEvent, true);
      root.removeEventListener('error', onResultMediaEvent, true);
      root.removeEventListener('timeupdate', onSourcePreviewTimeUpdate, true);
      root.removeEventListener('pointerdown', onPointerDown);
      root.removeEventListener('pointermove', onPointerMove);
      root.removeEventListener('pointerup', onPointerEnd);
      root.removeEventListener('pointercancel', onPointerEnd);
      root.removeEventListener('lostpointercapture', onLostPointerCapture);
      window.removeEventListener('vocaldrill:back', onBackEvent);
      endSectionDeleteConfirm();
      laneObserver?.disconnect();
      cancelReferenceAnalysis();
      stopSourcePreview();
      revokeSourcePreviewObjectUrl(sourcePreviewObjectUrl);
      releaseRecording();
    }
  };
}

function renderView(
  view: View,
  locale: AppLocale,
  theme: ThemePreference,
  languagePreference: LanguagePreference,
  calibrationCents: number,
  adConsent: AdConsent,
  pitchShiftEnabled: boolean,
  pitchShiftReason: PitchShiftFailureReason | null,
  practiceMicrophoneState: PracticeMicrophoneState,
  playbackState: PlaybackState,
  practiceTempoPercent: number,
  practiceTemplate: PracticeViewTemplate,
  pitchViewport: PitchViewport,
  fixedPitchHighestMidi: number | null,
  warmupTargetNote: string | null,
  recording: RecordingViewState | null,
  recordingActive: boolean,
  recordingMode: RecordingMode,
  recordingPreflightVisible: boolean,
  templates: readonly PracticeTemplate[],
  editingTemplate: PracticeTemplate | null,
  editorDraft: SongEditorDraft,
  editingReferencePitches: readonly ReferencePitchEvent[],
  pendingTemplateDeletion: PracticeTemplate | null,
  pendingRecordingDeletion: RecordingViewState | null,
  recoverableRecordings: readonly LocalRecording[],
  savedRecordings: readonly RecordingSummary[],
  pendingSavedRecordingDeletion: RecordingSummary | null,
  allDataDeletionPending: boolean,
  selectedSource: File | null,
  sourcePreview: SourcePreview | null,
  sourcePreviewObjectUrl: string | null,
  launchAdFrame: IsolatedAdFrame | null,
  templateDeletionFailure: string | null,
  recoveryListUnavailable: boolean,
  warmupEditor: { draft: WarmupEditorDraft; editing: boolean },
  resultBackToSettings: boolean,
  savedRecordingControls: SavedRecordingControls,
  nativeAds: NativeAdsViewState,
  practiceDisplay: PracticeDisplayState,
  lastPractice: { lastPracticeTemplateId: string | null; lastPracticeReadFailed: boolean },
  library: LibraryViewState
): HTMLElement {
  const container = document.createElement('main');
  container.className = 'app-shell';
  container.dataset.theme = theme;
  container.dataset.view = view;
  if (library.addingSong) {
    container.dataset.addSongBusy = '';
  }
  const tabLabel = library.lastTab === 'home' ? libraryCopy(locale).homeTab : libraryCopy(locale).mySongsTab;

  if (view === 'launch' && launchAdFrame) {
    container.innerHTML = `
      <section class="launch-gate" aria-labelledby="launch-title">
        <p class="kicker">${S.launchKicker}</p>
        <h1 id="launch-title">${S.launchTitle}</h1>
        <p class="page-copy">${S.launchPrivacy}</p>
        <div class="launch-ad-frame"><p class="frame-label">${S.adFrameLabel}</p><iframe data-launch-ad-frame src="${escapeAttribute(launchAdFrame.src)}" sandbox="${launchAdFrame.sandbox}" referrerpolicy="no-referrer" title="${launchAdFrame.title}"></iframe></div>
        <button class="button button-primary button-wide" type="button" data-action="dismiss-launch-gate">${S.startPracticeAction}</button>
      </section>
    `;
  }

  if (view === 'ad-choice') {
    container.innerHTML = adChoiceScreen(locale);
  }

  if (view === 'home') {
    const recovery = recoveryListUnavailable ? recoveryUnavailableSection(locale) : recoverableRecordings.length > 0 ? recoverySection(recoverableRecordings, locale) : '';
    container.innerHTML = homeScreenMarkup({ locale, templates, lastPractice, recovery, addingSong: library.addingSong }) + tabBarMarkup(locale, 'home');
  }

  if (view === 'my-songs') {
    const deletion = pendingTemplateDeletion
      ? `<div class="dialog-backdrop" data-dialog-backdrop data-action="cancel-delete-template" aria-hidden="true"></div>${templateDeletionDialog(pendingTemplateDeletion, templateDeletionFailure)}`
      : '';
    container.innerHTML = mySongsScreenMarkup({ locale, templates, takes: library.songTakes, expandedTemplateId: library.expandedTemplateId, renaming: library.renaming, now: Date.now() })
      + tabBarMarkup(locale, 'my-songs') + addSongSheetMarkup(locale, library.addSongMessage) + deletion;
  }

  if (view === 'editor') {
    const isEditing = editingTemplate !== null;
    const segment = editingTemplate?.segment ?? null;
    const sourceControl = isEditing
      ? `<div class="file-summary"><strong>${S.sourceFile}</strong><span data-user-copy>${escapeHtml(editingTemplate.source.name)}</span><small>${S.sourceFileKept}</small></div>`
      : selectedSource
        ? `<div class="file-summary"><strong>${S.selectedSong}</strong><span data-user-copy>${escapeHtml(selectedSource.name)}</span><small>${sourcePreview ? `${formatPracticeTime(sourcePreview.durationSec)} · ` : ''}${localizeAppCopy(locale, S.playsOnlyOnThisDevice)}</small><label class="file-replace">${S.chooseDifferentFile}<input type="file" accept="audio/mpeg,audio/mp4,audio/wav"></label></div>`
        : `<label class="file-picker"><input type="file" accept="audio/mpeg,audio/mp4,audio/wav"><span class="file-picker-action" aria-hidden="true">${S.chooseFileAction}</span><strong>${S.chooseSongToPractice}</strong><span>${S.filePickerFormats}</span></label>`;
    container.innerHTML = `
      ${subpageHeader(isEditing ? S.editPracticeHeader : S.newPracticeTemplateHeader)}
      <section class="editor-page" aria-labelledby="editor-title"><p class="kicker">${isEditing ? S.savedSettingsKicker : S.startWithFileKicker}</p><h1 id="editor-title">${isEditing ? S.editSongPracticeTitle : S.createSongPracticeTitle}</h1><p class="page-copy">${S.editorPrivacy}</p><div class="form-stack"><label>${S.templateNameLabel}<input name="template-name" value="${escapeAttribute(editorDraft.name)}" maxlength="60"></label>${sourceControl}<div class="setting-grid">${editorKeyStepper(locale, editorDraft.semitoneShift)}${editorTempoStepper(editorDraft.tempoRate ?? 1)}</div><div class="setting-grid"><label>${S.repeatLabel}<select name="loops">${loopOptions(editorDraft.loopCount)}</select></label></div><label>${S.restBeforeRepeatLabel}<select name="rest">${restOptions(editorDraft.restSeconds)}</select></label><fieldset class="segment-settings"><legend>${S.playbackRangeLegend}</legend><p>${S.playbackRangeHint}</p>${sourcePreview ? waveformRangeControls(sourcePreview, segment, sourcePreviewObjectUrl, editingReferencePitches) : ''}<div class="setting-grid"><label>${S.startTimeLabel}<input name="segment-start" type="text" inputmode="decimal" placeholder="00:00.0" value="${segment ? formatPracticeTime(segment.startSec) : ''}"></label><label>${S.endTimeLabel}<input name="segment-end" type="text" inputmode="decimal" placeholder="00:00.0" value="${segment ? formatPracticeTime(segment.endSec) : ''}"></label></div></fieldset>${sourcePreview && sourcePreviewObjectUrl ? referencePitchGuideMarkup(editingReferencePitches) : ''}<button class="button button-primary button-wide" type="button" data-action="${isEditing ? 'save-template-edit' : 'start-practice'}">${isEditing ? S.saveChangesAction : S.saveAndStartPracticeAction}</button><p class="form-message" role="status"></p></div></section>
    `;
  }

  if (view === 'warmup-editor') {
    const { draft, editing } = warmupEditor;
    const saveAction = editing
      ? `<button class="button button-primary button-wide" type="button" data-action="save-warmup-edit">${S.saveChangesAction}</button>`
      : `<button class="button button-primary button-wide" type="button" data-action="start-warmup">${S.saveAndStartScaleAction}</button>`;
    container.innerHTML = `
      ${subpageHeader(S.scaleHeader)}
      <section class="editor-page" aria-labelledby="warmup-editor-title"><p class="kicker">${S.pianoReference}</p><h1 id="warmup-editor-title">${editing ? S.editScaleTitle : S.createScaleAction}</h1><p class="page-copy">${S.warmupIntro}</p><div class="form-stack"><label>${S.templateNameLabel}<input name="warmup-name" value="${escapeAttribute(draft.name)}" maxlength="60"></label><fieldset class="scale-settings"><legend>${S.scalePathLegend}</legend><div class="setting-grid"><label>${S.startNoteLabel}<select name="warmup-start">${warmupNoteOptions(draft.startNote)}</select></label><label>${S.highestNoteLabel}<select name="warmup-highest">${warmupNoteOptions(draft.highestNote)}</select></label></div><div class="setting-grid"><label>${S.intervalLabel}<select name="warmup-interval">${warmupIntervalOptions(locale, draft.stepDegrees)}</select></label><label>${S.directionLabel}<select name="warmup-direction">${warmupDirectionOptions(draft.direction)}</select></label></div><p>${S.intervalHint}</p></fieldset><div class="setting-grid"><label>${S.tempoLabel}<select name="warmup-bpm">${warmupBpmOptions(draft.bpm)}</select></label><label>${S.repeatLabel}<select name="warmup-passes">${warmupPassOptions(draft.passes)}</select></label></div><label>${S.restBeforeRepeatLabel}<select name="warmup-rest">${restOptions(draft.restSeconds)}</select></label>${saveAction}<p class="form-message" role="status"></p></div></section>
    `;
  }

  if (view === 'practice') {
    container.innerHTML = practiceViewMarkup({
      locale,
      template: practiceTemplate,
      display: practiceDisplay,
      microphone: practiceMicrophoneState,
      playbackState,
      tempoPercent: practiceTempoPercent,
      pitchShiftEnabled,
      pitchShiftReason,
      viewport: pitchViewport,
      fixedHighestMidi: fixedPitchHighestMidi,
      warmupTargetNote,
      recordingActive,
      recordingMode
    }) + (recordingPreflightVisible ? recordingPreflightDialog() : '');
  }

  if (view === 'result-audio' || view === 'result-video') {
    const hasVideo = recording?.hasVideo ?? view === 'result-video';
    const mediaState = recording?.mediaState ?? 'verifying';
    const controls = mediaState === 'playable' ? ' controls' : '';
    const media = hasVideo
      ? `<video data-local-media playsinline${controls} src="${recording?.objectUrl ?? ''}" aria-label="${S.localVideoRecordingAria}"></video>`
      : `<audio data-local-media${controls} src="${recording?.objectUrl ?? ''}" aria-label="${S.localAudioRecordingAria}"></audio>`;
    const resultDeleteAction = recording?.isFinal === false
      ? `<button class="button button-quiet" type="button" data-action="discard-recoverable-recording" data-recording-id="${escapeAttribute(recording.id)}">${S.deleteRecoveredOriginalAction}</button>`
      : `<button class="button button-danger" type="button" data-action="request-delete-recording">${S.deleteAction}</button>`;
    const pitchReview = recordedPitchReviewMarkup(recording?.pitchSamples ?? [], locale, practiceDisplay.notation);
    const takeSummary = recording ? takeSummaryMarkup(recording.takeSummary, locale) : '';
    container.innerHTML = `
      ${resultBackToSettings ? subpageHeader(S.practiceResultHeader, 'open-settings', S.settings) : subpageHeader(S.practiceResultHeader, 'open-library', tabLabel)}
      <section class="result-page" data-result-state="${mediaState}" aria-labelledby="result-title"><p class="kicker">${hasVideo ? S.cameraPitchResultKicker : S.audioOnlyResultKicker}</p><h1 id="result-title">${S.resultTitle}</h1><p class="page-copy">${hasVideo ? S.resultVideoIntro : S.resultAudioIntro}</p>${media}${pitchReview}${takeSummary}<div class="result-actions"><button class="button button-secondary" type="button" data-action="export-recording">${S.exportAsFileAction}</button>${resultDeleteAction}</div><p data-result-media-status class="result-message" role="status">${RESULT_MEDIA_STATUS[mediaState]}</p><p data-result-message class="result-message" role="status"></p></section>${pendingRecordingDeletion ? recordingDeletionDialog() : ''}
    `;
  }

  if (view === 'settings') {
    container.innerHTML = `
      ${subpageHeader(S.settings, 'open-library', tabLabel)}
      <section class="settings-page" aria-labelledby="settings-title"><p class="kicker">${S.browserOnlyKicker}</p><h1 id="settings-title">${S.displayModeTitle}</h1><p class="page-copy">${S.displayModeHint}</p><fieldset class="language-settings"><legend>${S.languageLegend}</legend><div class="theme-options" role="group" aria-label="${S.languageLegend}">${languageOption('system', S.deviceLanguageOption, languagePreference)}${languageOption('ko', S.koreanLanguageName, languagePreference)}${languageOption('en', 'English', languagePreference)}${languageOption('ja', '日本語', languagePreference)}${languageOption('zh-CN', '简体中文', languagePreference)}${languageOption('zh-TW', '繁體中文', languagePreference)}${languageOption('es', 'Español', languagePreference)}</div></fieldset>${noteNotationSettings(practiceDisplay.notation, locale)}<fieldset class="theme-settings"><legend>${S.themeLegend}</legend><div class="theme-options" role="group" aria-label="${S.themeLegend}"><button class="theme-option" type="button" data-action="set-theme" data-theme-option="system" aria-pressed="${theme === 'system'}">${S.themeSystem}</button><button class="theme-option" type="button" data-action="set-theme" data-theme-option="light" aria-pressed="${theme === 'light'}">${S.themeLight}</button><button class="theme-option" type="button" data-action="set-theme" data-theme-option="dark" aria-pressed="${theme === 'dark'}">${S.themeDark}</button></div></fieldset><fieldset class="calibration-settings"><legend>${S.microphoneCalibrationLegend}</legend><p>${S.microphoneCalibrationHint}</p><label>${S.calibrationValueLabel} <output data-calibration-value>${formatCalibration(calibrationCents)}</output><input name="microphone-calibration" type="range" min="-100" max="100" step="1" value="${calibrationCents}" aria-label="${S.microphoneCalibrationAria}"></label></fieldset>${adConsentSettings(adConsent, nativeAds, locale)}<section class="privacy-note" aria-labelledby="privacy-title"><h2 id="privacy-title">${S.localProcessingTitle}</h2><p>${S.localProcessingHint}</p></section>${settingsDataSections(savedRecordings, locale, savedRecordingControls)}</section>${pendingSavedRecordingDeletion ? savedRecordingDeletionDialog(pendingSavedRecordingDeletion, settingsDataCopy(locale), locale) : ''}${allDataDeletionPending ? allDataDeletionDialog(settingsDataCopy(locale)) : ''}
    `;
  }

  return container;
}

function initialView(platform: AppPlatform, options: RenderAppOptions): View {
  if (platform === 'android') {
    // The Android app asks for the ad choice before anything else and never shows the web launch gate (Native app ads 5).
    return (options.adConsent ?? 'unknown') === 'unknown' ? 'ad-choice' : 'home';
  }
  return options.showLaunchGate && options.launchAdFrame ? 'launch' : 'home';
}

function adChoiceScreen(locale: AppLocale): string {
  const copy = nativeAdCopy(locale);
  const choice = (consent: AdConsent, label: string) => `<button class="button button-secondary button-wide" type="button" data-action="choose-ad-consent" data-ad-consent="${consent}">${label}</button>`;
  return `<section class="ad-choice" aria-labelledby="ad-choice-title"><p class="kicker">Vocal Drill</p><h1 id="ad-choice-title">${copy.choiceTitle}</h1><p class="page-copy">${copy.choiceBody}</p>${privacyPolicyLink(settingsDataCopy(locale))}<div class="ad-choice-actions" role="group" aria-label="${copy.choiceGroupLabel}">${choice('accepted', copy.personalisedOption)}${choice('declined', copy.nonPersonalisedOption)}</div></section>`;
}

// The web build asks about its launch-gate ad; the Android app labels the same stored choice for AdMob (Native app ads 5).
function adConsentSettings(adConsent: AdConsent, nativeAds: NativeAdsViewState, locale: AppLocale): string {
  const option = (consent: AdConsent, label: string) => `<button class="theme-option" type="button" data-action="set-ad-consent" data-ad-consent="${consent}" aria-pressed="${adConsent === consent}">${label}</button>`;
  if (nativeAds.platform === 'web') {
    return `<fieldset class="ad-consent-settings"><legend>${S.launchAdLegend}</legend><p>${S.launchAdHint}</p><div class="theme-options" role="group" aria-label="${S.launchAdChoiceAria}">${option('accepted', S.allowOption)}${option('declined', S.declineOption)}</div></fieldset>`;
  }
  const copy = nativeAdCopy(locale);
  const privacyOptions = nativeAds.privacyOptionsAvailable
    ? `<button class="button button-secondary" type="button" data-action="open-ad-privacy-options">${copy.privacyOptionsAction}</button>`
    : '';
  return `<fieldset class="ad-consent-settings"><legend>${copy.settingsLegend}</legend><p>${copy.settingsHint}</p><div class="theme-options" role="group" aria-label="${copy.choiceGroupLabel}">${option('accepted', copy.personalisedOption)}${option('declined', copy.nonPersonalisedOption)}</div>${privacyOptions}</fieldset>`;
}

interface PracticeViewOptions {
  locale: AppLocale;
  template: PracticeViewTemplate;
  display: PracticeDisplayState;
  microphone: PracticeMicrophoneState;
  playbackState: PlaybackState;
  tempoPercent: number;
  pitchShiftEnabled: boolean;
  pitchShiftReason: PitchShiftFailureReason | null;
  viewport: PitchViewport;
  fixedHighestMidi: number | null;
  warmupTargetNote: string | null;
  recordingActive: boolean;
  recordingMode: RecordingMode;
}

/**
 * The practice screen (redesign §5-1 R1-1): the top line, the media area, the lane, one status line and the
 * transport, then S4a and, for a song, the range sheet. Free sing has no media area and no reference (redesign §4
 * R1-4). The values that change while practising are filled in after rendering.
 */
function practiceViewMarkup(options: PracticeViewOptions): string {
  const { locale, template, display } = options;
  const isSong = template.type === 'song';
  const isWarmup = template.type === 'warmup';
  const range = practiceRangeOf(template);
  // Gaps alone hold no note: such a song shows no reference and no badge (redesign §4 R1-4, automatic reference).
  const hasReference = template.referencePitches?.some((event) => event.midi !== null) ?? false;
  const hasAnalysisReference = hasReference && (template.referencePitches?.some((event) => event.origin === 'analysis') ?? false);
  const frame = laneFrameOf(display.laneSize, locale, display.notation);
  const noteName = (midi: number) => formatNoteName(midi, { locale, notation: display.notation });
  const lane = practiceLaneMarkup({
    locale,
    laneSize: display.laneSize,
    frame,
    axis: pitchAxisMarkup(options.viewport, frame, noteName),
    axisKey: laneAxisKey(options.viewport, frame, display.notation),
    targetLane: isWarmup ? `<g data-target-lane-slot>${display.showReference ? warmupTargetLaneMarkup(options.warmupTargetNote, options.viewport, frame) : ''}</g>` : '',
    drawsReference: hasReference && display.showReference,
    estimateBadge: hasAnalysisReference && display.showReference,
    microphone: options.microphone
  });
  const media = isSong ? songMediaMarkup(locale, template.waveformPeaks ?? [], range) : isWarmup ? warmupMediaMarkup(locale) : '';
  const screen = `<div class="practice-screen" data-practice-screen data-practice-kind="${template.type}">${practiceHeaderMarkup(practiceTitleOf(template, locale))}${media}${lane}<p class="practice-message" role="status"></p>${practiceFailureLineMarkup('screen')}${practiceTransportMarkup({
    locale,
    kind: template.type,
    range,
    playbackState: options.playbackState,
    microphone: options.microphone,
    recordingActive: options.recordingActive
  })}</div>`;
  const settingsSheet = practiceSettingsSheetMarkup({
    locale,
    kind: template.type,
    songRows: isSong ? songSettingsRows(options) : '',
    showReference: display.showReference,
    graphRange: `${pitchViewportControlsMarkup(options.fixedHighestMidi, options.viewport, noteName)}<div class="pitch-range-summary" aria-label="${S.fullPracticeRange}"><span>${S.fullPracticeRange}</span><strong data-pitch-low>—</strong><span>${S.rangeConnector}</span><strong data-pitch-high>—</strong></div>`,
    recordingMode: options.recordingMode,
    recordingActive: options.recordingActive,
    referenceProgress: display.referenceProgress
  });
  const rangeSheet = isSong && range ? rangeSheetMarkup(locale, practiceRangeControlsMarkup(template)) : '';
  return `${screen}${settingsSheet}${rangeSheet}`;
}

/** The name Practice shows: free sing and the built-in warm-up by their name in the language (redesign §4 R1-4). */
function practiceTitleOf(template: PracticeViewTemplate, locale: AppLocale): string {
  if (template.type === 'free') {
    return libraryCopy(locale).freeSingTitle;
  }
  return template.id === BUILTIN_WARMUP_ID ? builtinWarmupName(locale) : template.name;
}

/** The S4a rows only a song has: the key, the tempo and the repeats with their rest. */
function songSettingsRows(options: PracticeViewOptions): string {
  const { template, pitchShiftEnabled, tempoPercent } = options;
  const key = keyRowMarkup({
    locale: options.locale,
    semitoneText: formatLocalizedSemitone(template.semitoneShift, options.locale),
    pitchShiftEnabled,
    pitchShiftReason: options.pitchShiftReason
  });
  const tempo = sheetRowMarkup('tempo', S.tempoLabel, `<div class="practice-tempo-stepper" role="group" aria-label="${S.playbackTempoControls}"><button class="button button-secondary key-stepper-button" type="button" data-action="tempo-down" data-sheet-control="tempo-down" aria-label="${S.slowerTempoAction}"${pitchShiftEnabled && tempoPercent > TEMPO_PERCENT_MIN ? '' : ' disabled'}>−</button><output data-practice-tempo>${tempoPercent}%</output><button class="button button-secondary key-stepper-button" type="button" data-action="tempo-up" data-sheet-control="tempo-up" aria-label="${S.fasterTempoAction}"${pitchShiftEnabled && tempoPercent < TEMPO_PERCENT_MAX ? '' : ' disabled'}>+</button><button class="button button-quiet key-reset" type="button" data-action="reset-tempo" data-sheet-control="tempo-reset"${pitchShiftEnabled ? '' : ' disabled'}>${S.originalTempo}</button></div>`);
  const repeats = sheetRowMarkup('repeat', S.repeatSettingsLegend, `<div class="sheet-row-pair"><label>${S.repeatLabel}<select name="practice-loop-count" data-sheet-control="loop-count">${loopOptions(template.loopCount)}</select></label><label>${S.restBeforeRepeatLabel}<select name="practice-rest" data-sheet-control="rest">${restOptions(template.restSeconds)}</select></label></div><p class="sheet-hint">${S.repeatSettingsHint}</p>`);
  return `${key}${tempo}${repeats}`;
}

/** The Settings choice of the note notation, shown only on a Korean screen (redesign §5-2). */
function noteNotationSettings(notation: NoteNotation, locale: AppLocale): string {
  if (locale !== 'ko') {
    return '';
  }
  const copy = noteNotationCopy(locale);
  const option = (value: NoteNotation, label: string) => `<button class="theme-option" type="button" data-action="set-note-notation" data-note-notation="${value}" aria-pressed="${notation === value}">${escapeHtml(label)}</button>`;
  return `<fieldset class="theme-settings notation-settings"><legend>${escapeHtml(copy.legend)}</legend><p>${escapeHtml(copy.hint)}</p><div class="theme-options notation-options" role="group" aria-label="${escapeAttribute(copy.legend)}">${option('both', copy.both)}${option('korean', copy.korean)}${option('scientific', copy.scientific)}</div></fieldset>`;
}

function subpageHeader(label: string, backAction = 'open-library', backLabel: string = S.practiceNotes): string {
  return `<header class="notebook-header"><button class="button button-quiet" type="button" data-action="${backAction}">${backLabel}</button><span class="page-label">${label}</span></header>`;
}

function languageOption(language: LanguagePreference, label: string, currentLanguage: LanguagePreference): string {
  return `<button class="theme-option" type="button" data-action="set-language" data-language-option="${language}" aria-pressed="${language === currentLanguage}">${label}</button>`;
}

function localizeRenderedCopy(root: HTMLElement, locale: AppLocale): void {
  if (locale === 'ko') {
    return;
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const textNodes: Text[] = [];
  let current: Node | null;
  while ((current = walker.nextNode())) {
    if (current.parentElement?.closest('[data-user-copy]')) {
      continue;
    }
    textNodes.push(current as Text);
  }
  for (const textNode of textNodes) {
    const source = textNode.textContent ?? '';
    const leadingWhitespace = /^\s*/.exec(source)?.[0] ?? '';
    const trailingWhitespace = /\s*$/.exec(source)?.[0] ?? '';
    const translated = localizeAppCopy(locale, source.trim());
    if (translated !== source.trim()) {
      textNode.textContent = `${leadingWhitespace}${translated}${trailingWhitespace}`;
    }
  }
  for (const element of root.querySelectorAll<HTMLElement>('[aria-label], [placeholder], [title]')) {
    for (const attribute of ['aria-label', 'placeholder', 'title']) {
      const source = element.getAttribute(attribute);
      if (source) {
        element.setAttribute(attribute, localizeAppCopy(locale, source));
      }
    }
  }
}

function waveformRangeControls(
  preview: SourcePreview,
  segment: PracticeTemplate['segment'] = null,
  sourcePreviewObjectUrl: string | null = null,
  referencePitches: readonly ReferencePitchEvent[] = []
): string {
  const duration = Math.max(0.5, preview.durationSec);
  const peaks = preview.waveformPeaks.length > 0 ? preview.waveformPeaks : [0];
  const points = peaks
    .map((peak, index) => {
      const x = (index / Math.max(peaks.length - 1, 1)) * 320;
      const y = 44 - Math.max(0, Math.min(1, peak)) * 38;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const durationText = String(Number(duration.toFixed(1)));
  const start = segment?.startSec ?? 0;
  const end = segment?.endSec ?? duration;
  const localPreview = sourcePreviewObjectUrl
    ? `<audio data-source-preview controls preload="metadata" src="${escapeAttribute(sourcePreviewObjectUrl)}" aria-label="${S.sourcePreviewLabel}"></audio>`
    : '';
  return `<div class="waveform-editor">${localPreview}<div class="waveform-heading"><strong>${S.pickRangeOnWaveform}</strong><span><output data-waveform-current>00:00.0</output> / ${formatPracticeTime(duration)}</span></div><svg data-action="seek-source-preview" data-waveform viewBox="0 0 320 88" role="img" aria-label="${S.waveformAria}"><line x1="0" x2="320" y1="44" y2="44" stroke="currentColor" opacity=".25"/><polyline points="${points}" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><line data-waveform-playhead x1="0" x2="0" y1="6" y2="82" stroke="currentColor" stroke-width="2"/></svg><div data-source-reference-lane-slot>${referencePitches.length > 0 ? sourceReferenceLaneMarkup(referencePitches, duration, end) : ''}</div><div class="waveform-actions"><button class="button button-secondary" type="button" data-action="set-segment-start">${S.setSegmentStartAction}</button><button class="button button-secondary" type="button" data-action="set-segment-end">${S.setSegmentEndAction}</button><button class="button button-primary" type="button" data-action="preview-segment">${S.previewSegmentAction}</button></div><div class="waveform-ranges"><label>${S.dragStartLabel}<input data-waveform-boundary="start" type="range" min="0" max="${durationText}" step="0.1" value="${start}" aria-label="${S.segmentStartAria}"></label><label>${S.dragEndLabel}<input data-waveform-boundary="end" type="range" min="0" max="${durationText}" step="0.1" value="${end}" aria-label="${S.segmentEndAria}"></label></div></div>`;
}

function sourceReferenceLaneMarkup(events: readonly ReferencePitchEvent[], durationSec: number, rangeEndSec: number): string {
  // Manual reference entry is removed, but legacy templates can still hold
  // origin:'manual' events. Label the lane by what the data actually is so the
  // editor stays consistent with the practice screen (which branches the same
  // way on hasAutomaticReference).
  const automatic = events.some((event) => event.origin === 'analysis');
  const viewport = sourceReferenceLaneViewport(events);
  const title = automatic ? S.automaticReferenceTitle : S.manualReferenceTitle;
  const description = automatic ? S.automaticReferenceLaneDescription : S.manualReferenceLaneDescription;
  const aria = automatic ? S.automaticReferenceLaneAria : S.manualReferenceLaneAria;
  return `<section class="source-reference-lane" data-source-reference-lane aria-labelledby="source-reference-title"><div class="source-reference-heading"><strong id="source-reference-title">${title}</strong><span>${description}</span></div><svg class="source-reference-chart" data-source-reference-chart viewBox="0 0 400 132" role="img" aria-label="${aria}"><g data-source-reference-axis>${sourceReferenceAxisMarkup(viewport)}</g><g data-source-reference-curve>${sourceReferencePathMarkup(events, durationSec, rangeEndSec, viewport)}</g></svg></section>`;
}

// Redraws the reference lane for the range currently entered in the editor: the
// last hold ends at the entered range end, or at the source end when no valid
// range is entered.
function updateSourceReferenceLane(
  root: HTMLElement,
  events: readonly ReferencePitchEvent[],
  sourceDurationSec: number,
  locale: AppLocale
): void {
  const slot = root.querySelector<HTMLElement>('[data-source-reference-lane-slot]');
  if (!slot) {
    return;
  }
  const laneDurationSec = Math.max(0.5, sourceDurationSec);
  const range = resolveReferenceAnalysisRange(root, sourceDurationSec);
  const rangeEndSec = range?.kind === 'segment' ? range.endSec : laneDurationSec;
  slot.innerHTML = events.length > 0 ? sourceReferenceLaneMarkup(events, laneDurationSec, rangeEndSec) : '';
  localizeRenderedCopy(slot, locale);
}

// The lane floor is the natural note at or below (median - 6), so every note
// within five semitones of the upper median of all voiced events keeps its true
// height inside the one-octave lane. C4 is the median when nothing is voiced.
function sourceReferenceLaneViewport(events: readonly ReferencePitchEvent[]): PitchViewport {
  const voicedMidis = events.flatMap((event) => event.midi === null ? [] : [event.midi]).sort((left, right) => left - right);
  const medianMidi = voicedMidis[Math.floor(voicedMidis.length / 2)] ?? 60;
  return createPitchViewport(medianMidi - 6);
}

function sourceReferenceAxisMarkup(viewport: PitchViewport): string {
  const top = 10;
  const height = 112;
  return pitchAxisLabels(viewport).map((label) => {
    const y = top + height - (height * (label.midi - viewport.lowMidi)) / 12;
    return `<line x1="54" x2="394" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}" stroke="currentColor" opacity="${label.note.startsWith('C') ? '.34' : '.14'}"/><text x="0" y="${(y + 4).toFixed(1)}" fill="currentColor"><tspan font-weight="700">${label.text}</tspan><tspan dx="4" opacity=".72">${label.note}</tspan></text>`;
  }).join('');
}

function sourceReferencePathMarkup(
  events: readonly ReferencePitchEvent[],
  durationSec: number,
  rangeEndSec: number,
  viewport: PitchViewport
): string {
  if (events.length === 0 || durationSec <= 0) {
    return '';
  }
  const left = 54;
  const width = 340;
  const top = 10;
  const height = 112;
  const xAt = (timeSec: number) => left + (Math.max(0, Math.min(durationSec, timeSec)) / durationSec) * width;
  const yAt = (midi: number) => Math.max(top, Math.min(top + height, top + height - (height * (midi - viewport.lowMidi)) / 12));
  // Each voiced event holds until the next event (or the source end): a
  // horizontal run at its height, then a vertical move to the next note. A hold
  // that would cross the entered range end is cut there. A gap or a cut ends the
  // run, and the next voiced event starts a new sub-path.
  let drawing = false;
  const commands = events.flatMap((event, index) => {
    if (event.midi === null) {
      drawing = false;
      return [];
    }
    const nextSec = events[index + 1]?.timeSec ?? durationSec;
    const holdEndSec = event.timeSec < rangeEndSec ? Math.min(nextSec, rangeEndSec) : nextSec;
    const startX = xAt(event.timeSec).toFixed(1);
    const y = yAt(event.midi).toFixed(1);
    const endX = xAt(holdEndSec).toFixed(1);
    const step = drawing ? [`V ${y}`, `H ${endX}`] : [`M ${startX} ${y}`, `H ${endX}`];
    drawing = holdEndSec === nextSec;
    return step;
  });
  if (commands.length === 0) {
    return '';
  }
  return `<path d="${commands.join(' ')}" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`;
}

function analysedReferenceNoteCount(events: readonly ReferencePitchEvent[]): number {
  return events.filter((event) => event.origin === 'analysis' && event.midi !== null).length;
}

function referencePitchGuideMarkup(events: readonly ReferencePitchEvent[]): string {
  const analysisCount = analysedReferenceNoteCount(events);
  const analysisAction = analysisCount > 0 ? S.analyzeAgainAction : S.analyzeReferenceAction;
  return `<section class="reference-analysis" aria-labelledby="reference-analysis-title"><div><strong id="reference-analysis-title">${S.automaticReferenceTitle}</strong><p>${S.automaticReferenceIntro}</p></div><button class="button button-secondary" type="button" data-action="analyze-reference-pitches" data-reference-analysis-label="${analysisAction}">${analysisAction}</button><p data-reference-analysis-status role="status">${analysisCount > 0 ? S.analysisSaveHint : ''}</p></section>`;
}

// Brings the analysis action label and save hint up to date after analysis
// finishes, without re-rendering the editor.
function updateReferenceAnalysisSection(root: HTMLElement, events: readonly ReferencePitchEvent[], locale: AppLocale): void {
  const analysisCount = analysedReferenceNoteCount(events);
  const button = root.querySelector<HTMLButtonElement>('[data-action="analyze-reference-pitches"]');
  if (button) {
    button.dataset.referenceAnalysisLabel = analysisCount > 0 ? S.analyzeAgainAction : S.analyzeReferenceAction;
  }
  const status = root.querySelector<HTMLElement>('[data-reference-analysis-status]');
  if (status) {
    status.textContent = analysisCount > 0 ? localizeAppCopy(locale, S.analysisSaveHint) : '';
  }
}

function updateReferenceAnalysisProgress(root: HTMLElement, ratio: number, locale: AppLocale): void {
  const status = root.querySelector<HTMLElement>('[data-reference-analysis-status]');
  if (status) {
    status.textContent = `${localizeAppCopy(locale, S.analyzing)} ${Math.round(Math.max(0, Math.min(1, ratio)) * 100)}%`;
  }
}

function waitForBrowserRender(): Promise<void> {
  return new Promise((resolve) => {
    const resolveAfterPaint = () => {
      globalThis.setTimeout(resolve, 0);
    };
    if (typeof globalThis.requestAnimationFrame === 'function') {
      globalThis.requestAnimationFrame(resolveAfterPaint);
      return;
    }
    resolveAfterPaint();
  });
}

function templateDeletionDialog(template: PracticeTemplate, failure: string | null): string {
  const failureLine = failure ? `<p class="dialog-message" role="alert">${escapeHtml(failure)}</p>` : '';
  return `<section class="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="delete-template-title" aria-describedby="delete-template-copy"><p class="kicker">${S.deleteLocalFileKicker}</p><h2 id="delete-template-title">${S.deleteTemplateTitle}</h2><p id="delete-template-copy"><span data-user-copy>${escapeHtml(template.name)}</span> ${S.deleteTemplateBody}</p>${failureLine}<div class="dialog-actions"><button class="button button-secondary" type="button" data-action="cancel-delete-template">${S.cancelAction}</button><button class="button button-danger" type="button" data-action="confirm-delete-template">${S.deleteAction}</button></div></section>`;
}

function recordingDeletionDialog(): string {
  return `<section class="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="delete-recording-title" aria-describedby="delete-recording-copy"><p class="kicker">${S.deleteLocalRecordingKicker}</p><h2 id="delete-recording-title">${S.deleteRecordingTitle}</h2><p id="delete-recording-copy">${S.deleteRecordingBody}</p><div class="dialog-actions"><button class="button button-secondary" type="button" data-action="cancel-delete-recording">${S.cancelAction}</button><button class="button button-danger" type="button" data-action="confirm-delete-recording">${S.deleteAction}</button></div></section>`;
}

function recoverySection(recordings: readonly LocalRecording[], locale: AppLocale): string {
  return `<section class="recovery-section" aria-labelledby="recovery-title"><div><p class="kicker">${S.safeRecoveryKicker}</p><h2 id="recovery-title">${S.interruptedRecordings}</h2><p>${S.recoveryIntro}</p></div>${recordings.map((recording) => `<div class="recovery-row" data-recording-id="${escapeAttribute(recording.id)}"><span>${formatDuration(recording.durationMs / 1_000 || 0)} · ${localizeAppCopy(locale, recording.hasVideo ? S.videoLabel : S.audioLabel)}</span><div><button class="button button-secondary" type="button" data-action="recover-recording" data-recording-id="${escapeAttribute(recording.id)}">${S.recoverAction}</button><button class="button button-quiet" type="button" data-action="discard-recoverable-recording" data-recording-id="${escapeAttribute(recording.id)}">${S.deleteAction}</button></div></div>`).join('')}</section>`;
}

// Shown instead of the recovery rows while the recovery list cannot be loaded (Failure visibility 4).
function recoveryUnavailableSection(locale: AppLocale): string {
  return `<section class="recovery-section" data-recovery-unavailable aria-labelledby="recovery-title"><div><p class="kicker">${S.safeRecoveryKicker}</p><h2 id="recovery-title">${S.interruptedRecordings}</h2><p role="status">${escapeHtml(uiFeedbackMessage(locale, 'recovery-list-failed'))}</p></div></section>`;
}

const CONTACT_MAILTO_HREF = `mailto:owner@example.com?subject=${encodeURIComponent('[Vocal Drill] Feedback')}`;

function settingsDataSections(recordings: readonly RecordingSummary[], locale: AppLocale, controls: SavedRecordingControls): string {
  const copy = settingsDataCopy(locale);
  const rows = recordings.length > 0
    ? recordings.map((recording) => savedRecordingRow(recording, copy, locale, controls)).join('')
    : `<p class="empty-state" data-saved-recordings-empty>${copy.recordingsEmpty}</p>`;
  return `<section class="privacy-note" data-saved-recordings aria-labelledby="saved-recordings-title"><h2 id="saved-recordings-title">${copy.recordingsTitle}</h2><p>${copy.recordingsDescription}</p>${rows}</section>`
    + `<section class="privacy-note" data-local-data-controls aria-labelledby="local-data-title"><h2 id="local-data-title">${copy.deleteAllTitle}</h2><p>${copy.deleteAllDescription}</p><button class="button button-danger" type="button" data-action="request-delete-all-data">${copy.deleteAllAction}</button><p><a data-third-party-notices href="/THIRD_PARTY_NOTICES.txt" target="_blank" rel="noopener noreferrer">${copy.noticesLinkLabel}</a></p>${privacyPolicyLink(copy)}</section>`
    + `<section class="privacy-note" data-contact-section aria-labelledby="contact-title"><h2 id="contact-title">${copy.contactTitle}</h2><p>${copy.contactDescription}</p><a class="button button-secondary" data-contact-link href="${CONTACT_MAILTO_HREF}">${copy.contactAction}</a></section>`
    + '<p class="settings-message" role="status"></p>';
}

// Privacy policy page: the web build opens the same-origin page in a new window; the native app links the
// public page without a target, because the Capacitor bridge hands a top-level navigation to another host
// to the system browser.
function privacyPolicyLink(copy: SettingsDataCopy): string {
  const isNative = isNativeApp();
  const target = isNative ? '' : ' target="_blank"';
  return `<p><a data-privacy-policy href="${privacyPolicyHref(isNative)}"${target} rel="noopener noreferrer">${copy.privacyPolicyLinkLabel}</a></p>`;
}

/**
 * The name a saved recording is listed under (redesign §4 R1-4): free sing for a take without a song, the built-in
 * warm-up by its name in the language, a deleted song as one.
 */
function savedRecordingName(recording: RecordingSummary, copy: SettingsDataCopy, locale: AppLocale): string {
  if (recording.templateId === null) {
    return copy.recordingFreeSingName;
  }
  if (recording.templateId === BUILTIN_WARMUP_ID) {
    return builtinWarmupName(locale);
  }
  return recording.templateName ?? copy.recordingNameFallback;
}

function savedRecordingRow(recording: RecordingSummary, copy: SettingsDataCopy, locale: AppLocale, controls: SavedRecordingControls): string {
  const name = savedRecordingName(recording, copy, locale);
  const kind = recording.hasVideo ? copy.recordingVideoLabel : copy.recordingAudioLabel;
  const id = escapeAttribute(recording.id);
  const opening = controls.openingId === recording.id;
  const deleting = controls.deletingIds.has(recording.id) || controls.pendingDeletionId === recording.id;
  const openAction = `<button class="button button-secondary" type="button" data-action="open-saved-recording" data-recording-id="${id}"${opening ? ' aria-busy="true"' : ''}${opening || deleting ? ' disabled' : ''}>${opening ? copy.recordingOpening : copy.recordingOpenAction}</button>`;
  const deleteAction = `<button class="button button-quiet" type="button" data-action="request-delete-saved-recording" data-recording-id="${id}"${opening ? ' disabled' : ''}>${copy.recordingDeleteAction}</button>`;
  return `<div class="recovery-row" data-saved-recording-id="${id}"><span class="row-main"><strong data-user-copy>${escapeHtml(name)}</strong><small>${kind} · ${formatRecordingDate(recording.createdAt, locale)} · ${formatDuration(recording.durationMs / 1_000)} · ${formatRecordingSize(recording.sizeBytes)}</small></span><div>${openAction}${deleteAction}</div></div>`;
}

// A stored recording plays only as a non-empty Blob an object URL can be made for (truthfulness 6).
function playableObjectUrl(blob: unknown): string | null {
  if (!(blob instanceof Blob) || blob.size === 0) {
    return null;
  }
  try {
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}

function isTabView(view: View): view is TabView {
  return view === 'home' || view === 'my-songs';
}

function isResultView(view: View): boolean {
  return view === 'result-audio' || view === 'result-video';
}

function savedRecordingDeletionDialog(recording: RecordingSummary, copy: SettingsDataCopy, locale: AppLocale): string {
  const name = savedRecordingName(recording, copy, locale);
  return `<section class="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="delete-saved-recording-title" aria-describedby="delete-saved-recording-copy"><h2 id="delete-saved-recording-title">${copy.recordingDeleteDialogTitle}</h2><p id="delete-saved-recording-copy"><span data-user-copy>${escapeHtml(name)}</span> · ${copy.recordingDeleteDialogBody}</p><div class="dialog-actions"><button class="button button-secondary" type="button" data-action="cancel-delete-saved-recording">${copy.cancelAction}</button><button class="button button-danger" type="button" data-action="confirm-delete-saved-recording">${copy.confirmDeleteAction}</button></div></section>`;
}

function allDataDeletionDialog(copy: SettingsDataCopy): string {
  return `<section class="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="delete-all-data-title" aria-describedby="delete-all-data-copy"><h2 id="delete-all-data-title">${copy.deleteAllDialogTitle}</h2><p id="delete-all-data-copy">${copy.deleteAllDialogBody}</p><div class="dialog-actions"><button class="button button-secondary" type="button" data-action="cancel-delete-all-data">${copy.cancelAction}</button><button class="button button-danger" type="button" data-action="confirm-delete-all-data">${copy.confirmDeleteAction}</button></div></section>`;
}

function formatRecordingSize(sizeBytes: number): string {
  const bounded = Math.max(0, sizeBytes);
  if (bounded >= 1_048_576) {
    return `${(bounded / 1_048_576).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bounded / 1_024))} KB`;
}

function formatRecordingDate(createdAt: number, locale: AppLocale): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(createdAt));
}

function recordingPreflightDialog(): string {
  return `<section class="confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="recording-notice-title" aria-describedby="recording-notice-copy"><p class="kicker">${S.recordingNoticeKicker}</p><h2 id="recording-notice-title">${S.headphonesQuestion}</h2><p id="recording-notice-copy">${S.headphonesBody}</p><div class="dialog-actions"><button class="button button-secondary" type="button" data-action="cancel-recording-preflight">${S.cancelAction}</button><button class="button button-record" type="button" data-action="confirm-start-recording">${S.startRecordingAction}</button></div></section>`;
}

/** The caret or selection of a focused text field, kept across a re-render of its sheet. */
interface TextSelection {
  start: number;
  end: number;
  direction: 'forward' | 'backward' | 'none';
}

function focusedTextSelectionOf(root: HTMLElement): TextSelection | null {
  const active = root.ownerDocument.activeElement;
  if (!(active instanceof HTMLInputElement) || !root.contains(active) || active.selectionStart === null || active.selectionEnd === null) {
    return null;
  }
  return { start: active.selectionStart, end: active.selectionEnd, direction: active.selectionDirection ?? 'none' };
}

function parseMarkup(markup: string): DocumentFragment {
  const template = document.createElement('template');
  template.innerHTML = markup;
  return template.content;
}

/**
 * Makes the children of `current` those of `next`, keeping each node that stays (an element with the same tag and the
 * same patch key, section id or field name, or a text node) and changing only its attributes, typed value and text,
 * so a control being pressed or getting the focus stays in the page.
 */
function patchChildren(current: Element, next: DocumentFragment | Element): void {
  const previous = Array.from(current.childNodes);
  const kept = new Set<ChildNode>();
  Array.from(next.childNodes).forEach((wanted, index) => {
    const reused = previous.find((node) => !kept.has(node) && patchKey(node) === patchKey(wanted));
    if (reused) {
      kept.add(reused);
      patchNode(reused, wanted);
    }
    const node = reused ?? wanted;
    if (current.childNodes[index] !== node) {
      current.insertBefore(node, current.childNodes[index] ?? null);
    }
  });
  previous.filter((node) => !kept.has(node)).forEach((node) => node.remove());
}

function patchKey(node: ChildNode): string {
  if (!(node instanceof Element)) {
    return `#${node.nodeType}`;
  }
  return `${node.tagName}|${node.getAttribute('data-patch-key') ?? node.getAttribute('data-section-id') ?? node.getAttribute('name') ?? ''}`;
}

function patchNode(node: ChildNode, wanted: ChildNode): void {
  if (!(node instanceof Element) || !(wanted instanceof Element)) {
    if (node.nodeValue !== wanted.nodeValue) {
      node.nodeValue = wanted.nodeValue;
    }
    return;
  }
  Array.from(node.attributes)
    .filter((attribute) => !wanted.hasAttribute(attribute.name))
    .forEach((attribute) => node.removeAttribute(attribute.name));
  Array.from(wanted.attributes)
    .filter((attribute) => node.getAttribute(attribute.name) !== attribute.value)
    .forEach((attribute) => node.setAttribute(attribute.name, attribute.value));
  // A field shows the markup's value, the draft or the saved one; a draft being typed already equals it, so its caret stays.
  if (node instanceof HTMLInputElement && wanted instanceof HTMLInputElement && node.value !== wanted.value) {
    node.value = wanted.value;
  }
  patchChildren(node, wanted);
}

/** The `data-sheet-control` name of the focused control inside an open practice sheet, if any. */
function focusedSheetControlOf(root: HTMLElement): string | null {
  const active = root.ownerDocument.activeElement;
  if (!(active instanceof HTMLElement) || !root.contains(active)) {
    return null;
  }
  return active.closest<HTMLElement>('[data-sheet] [data-sheet-control]')?.dataset.sheetControl ?? null;
}

function writeStatusLine(root: HTMLElement, view: View, message: string): void {
  const selector = STATUS_LINE_SELECTORS[view];
  const target = selector ? root.querySelector<HTMLElement>(selector) : null;
  if (target) {
    target.textContent = message;
  }
}

function setSegmentBoundary(root: HTMLElement, boundary: 'start' | 'end', currentTime: number, durationSec: number): void {
  const startInput = root.querySelector<HTMLInputElement>('[data-waveform-boundary="start"]');
  const endInput = root.querySelector<HTMLInputElement>('[data-waveform-boundary="end"]');
  const start = Number(startInput?.value ?? 0);
  const end = Number(endInput?.value ?? durationSec);
  const value = boundary === 'start'
    ? Math.min(Math.max(0, currentTime), end - 0.5)
    : Math.max(Math.min(durationSec, currentTime), start + 0.5);
  const rangeInput = boundary === 'start' ? startInput : endInput;
  const numberInput = root.querySelector<HTMLInputElement>(`[name="segment-${boundary}"]`);
  if (rangeInput) {
    rangeInput.value = String(value);
  }
  if (numberInput) {
    numberInput.value = formatPracticeTime(value);
  }
}

function updateSourcePreviewPosition(root: HTMLElement, currentTime: number, durationSec: number): void {
  const boundedTime = Math.max(0, Math.min(durationSec, currentTime));
  const playhead = root.querySelector<SVGLineElement>('[data-waveform-playhead]');
  const output = root.querySelector<HTMLOutputElement>('[data-waveform-current]');
  const x = (320 * boundedTime) / Math.max(durationSec, 0.1);
  if (playhead) {
    playhead.setAttribute('x1', x.toFixed(2));
    playhead.setAttribute('x2', x.toFixed(2));
  }
  if (output) {
    output.textContent = formatPracticeTime(boundedTime);
  }
}

function createSourcePreviewObjectUrl(source: File): string | null {
  return typeof URL.createObjectURL === 'function' ? URL.createObjectURL(source) : null;
}

function revokeSourcePreviewObjectUrl(objectUrl: string | null): void {
  if (objectUrl && typeof URL.revokeObjectURL === 'function') {
    URL.revokeObjectURL(objectUrl);
  }
}

interface LiveJudgement {
  verdict: LiveVerdict | null;
  octaveNotice: OctaveNotice | null;
  curveClass: LiveCurveClass;
}

/** The voiced frame's valid target when its sung note can be read; null otherwise. */
function judgedTarget(pitch: LivePitchView): PitchTarget | null {
  return targetPitchStatus(pitch) !== null && pitch.target ? pitch.target : null;
}

// Judges a Practice live frame (redesign §5-3 R1-2): the verdict tracker averages the deviation over
// 0.2 s, and the octave notice and the curve class read that average.
function judgeLiveFrame(
  verdicts: LiveVerdictTracker,
  octaves: OctaveNoticeTracker,
  pitch: TimestampedLivePitchView,
  previousOctaveNotice: OctaveNotice | null
): LiveJudgement {
  const target = judgedTarget(pitch);
  const deviationCents = target ? targetDeviationCents(pitch, target.midi) : null;
  const state = verdicts.push({
    timeMs: pitch.timestampMs,
    voiced: pitch.voiced,
    deviationCents,
    targetKey: target ? `${target.kind}:${target.midi}` : null
  });
  // A targeted frame without an average is one the verdict left out (its time is not after the previous
  // frame's), so it leaves the octave notice as it was.
  const leftOut = deviationCents !== null && state.smoothedCents === null;
  const octaveNotice = leftOut ? previousOctaveNotice : octaves.observe(pitch, state.smoothedCents);
  const curveClass: LiveCurveClass = target === null || state.smoothedCents === null
    ? 'untargeted'
    : Math.abs(state.smoothedCents) <= LIVE_CURVE_ON_CENTS ? 'on' : 'off';
  return { verdict: state.verdict, octaveNotice, curveClass };
}

/**
 * Writes the note and the verdict pill (redesign §5-3 R1-2): the waiting or analysing state for an
 * unvoiced frame; with a target, the target and the held verdict or octave notice; without one, no status.
 */
function updateLivePitch(
  root: HTMLElement,
  pitch: LivePitchView,
  locale: AppLocale,
  judgement: Pick<LiveJudgement, 'verdict' | 'octaveNotice'>,
  notation: NoteNotation
): void {
  const note = root.querySelector<HTMLElement>('[data-live-note]');
  const status = root.querySelector<HTMLElement>('[data-live-status]');
  if (!note || !status) {
    return;
  }
  if (!pitch.voiced) {
    note.textContent = localizeAppCopy(locale, S.notDetected);
    status.textContent = localizeAppCopy(locale, (pitch.inputLevel ?? 0) >= 0.01 ? S.analysingPitch : S.waitingForInput);
    return;
  }
  note.textContent = noteLabelInNotation(pitch.note, locale, notation);
  const target = judgedTarget(pitch);
  status.textContent = target === null ? '' : practiceTargetStatus(locale, {
    targetName: formatNoteName(target.midi, { locale, notation }),
    estimate: target.kind === 'estimate',
    verdict: judgement.verdict,
    octave: judgement.octaveNotice
  });
}

// The target note is projected like a live sample at the chart's current
// time, so the lane shares the curve's height and window rule: a target
// outside the viewport becomes a directional edge marker.
function warmupTargetLaneMarkup(note: string | null, viewport: PitchViewport, frame: LaneFrame): string {
  if (note === null) {
    return '';
  }
  const projection = projectPitchWindow(
    [{ timestampMs: 0, note: normalizeNoteLabel(note), cents: 0, voiced: true }],
    { viewport, nowMs: 0, windowMs: 1, ...frame }
  );
  const point = projection.segments[0]?.points[0];
  if (!point) {
    return '';
  }
  if (point.edge) {
    return `<polygon data-target-lane data-target-edge="${point.edge}" points="${edgeMarkerPoints(point.x, point.y, point.edge)}" fill="currentColor" opacity=".8"/>`;
  }
  return `<path data-target-lane d="M ${frame.left.toFixed(1)} ${point.y.toFixed(1)} H ${(frame.left + frame.width).toFixed(1)}" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="6 6" opacity=".8"/>`;
}

/** Writes the warm-up target now in the media area, in the notation of the screen. */
function updateWarmupTarget(root: HTMLElement, note: string | null, locale: AppLocale, notation: NoteNotation): void {
  const targetNote = root.querySelector<HTMLElement>('[data-target-note]');
  if (!targetNote) {
    return;
  }
  targetNote.textContent = note === null ? localizeAppCopy(locale, S.waiting) : noteLabelInNotation(note, locale, notation);
}

function updateCalibrationValue(root: HTMLElement, cents: number): void {
  const value = root.querySelector<HTMLOutputElement>('[data-calibration-value]');
  if (value) {
    value.textContent = formatCalibration(cents);
  }
}

function readPracticeStartInput(
  root: HTMLElement,
  source: File,
  draft: SongEditorDraft,
  referencePitches: readonly ReferencePitchEvent[]
): PracticeStartInput {
  const value = (name: string): string => root.querySelector<HTMLInputElement | HTMLSelectElement>(`[name="${name}"]`)?.value ?? '';
  return {
    source,
    name: draft.name.trim(),
    semitoneShift: draft.semitoneShift,
    ...(draft.tempoRate === undefined ? {} : { tempoRate: draft.tempoRate }),
    loopCount: draft.loopCount,
    restSeconds: draft.restSeconds,
    segmentStartSec: practiceTimeOrNull(value('segment-start')),
    segmentEndSec: practiceTimeOrNull(value('segment-end')),
    referencePitches: [...referencePitches]
  };
}

function readTemplateUpdateInput(
  root: HTMLElement,
  draft: SongEditorDraft,
  referencePitches: readonly ReferencePitchEvent[]
): PracticeTemplateUpdateInput {
  const value = (name: string): string => root.querySelector<HTMLInputElement | HTMLSelectElement>(`[name="${name}"]`)?.value ?? '';
  return {
    name: draft.name.trim(),
    semitoneShift: draft.semitoneShift,
    ...(draft.tempoRate === undefined ? {} : { tempoRate: draft.tempoRate }),
    loopCount: draft.loopCount,
    restSeconds: draft.restSeconds,
    segmentStartSec: practiceTimeOrNull(value('segment-start')),
    segmentEndSec: practiceTimeOrNull(value('segment-end')),
    referencePitches: [...referencePitches]
  };
}

const WARMUP_SETTING_FIELDS: readonly string[] = ['warmup-start', 'warmup-highest', 'warmup-interval', 'warmup-direction', 'warmup-bpm', 'warmup-passes', 'warmup-rest'];

function defaultWarmupDraft(locale: AppLocale): WarmupEditorDraft {
  const draft: WarmupEditorDraft = { startNote: 'C3', highestNote: 'C4', stepDegrees: 2, direction: 'up-down', bpm: 80, passes: 3, restSeconds: 2, name: '' };
  return { ...draft, name: warmupDraftName(locale, draft) };
}

function warmupDraftFromTemplate(template: PracticeTemplate): WarmupEditorDraft {
  const values = warmupEditorValues(template);
  return {
    startNote: normalizeNoteLabel(values.startNote),
    highestNote: normalizeNoteLabel(values.highestNote),
    stepDegrees: values.stepDegrees,
    direction: values.direction,
    bpm: values.bpm,
    passes: values.passes,
    restSeconds: values.restSeconds,
    name: values.name
  };
}

// The editor options spell sharps with '#'; generated names use the sign the scale itself uses.
function warmupDraftName(locale: AppLocale, draft: Pick<WarmupEditorDraft, 'startNote' | 'highestNote' | 'stepDegrees' | 'direction'>): string {
  const sharpSign = String.fromCodePoint(0x266f);
  return warmupDefaultName(locale, {
    startNote: draft.startNote.replaceAll('#', sharpSign),
    highestNote: draft.highestNote.replaceAll('#', sharpSign),
    stepDegrees: draft.stepDegrees,
    direction: draft.direction
  });
}

function readWarmupDraft(root: HTMLElement, name: string): WarmupEditorDraft {
  const value = (field: string): string => root.querySelector<HTMLSelectElement>(`[name="${field}"]`)?.value ?? '';
  return {
    startNote: value('warmup-start'),
    highestNote: value('warmup-highest'),
    stepDegrees: Number(value('warmup-interval')),
    direction: value('warmup-direction') as WarmupEditorDraft['direction'],
    bpm: Number(value('warmup-bpm')),
    passes: Number(value('warmup-passes')),
    restSeconds: Number(value('warmup-rest')),
    name
  };
}

/** Reads the warm-up editor; an untouched or emptied name is the generated one for the current scale. */
function readWarmupStartInput(root: HTMLElement, locale: AppLocale, nameEdited: boolean): WarmupTemplateInput {
  const typedName = root.querySelector<HTMLInputElement>('[name="warmup-name"]')?.value.trim() ?? '';
  const draft = readWarmupDraft(root, typedName);
  return {
    kind: 'scale',
    startNote: draft.startNote,
    highestNote: draft.highestNote,
    stepDegrees: draft.stepDegrees,
    direction: draft.direction,
    bpm: draft.bpm,
    passes: draft.passes,
    restSeconds: draft.restSeconds,
    name: nameEdited && typedName ? typedName : warmupDraftName(locale, draft)
  };
}

// A maximum note at or below the start note cannot save (Piano scale warm-up contract 2).
function isWarmupRangeValid(input: WarmupTemplateInput): boolean {
  const startMidi = noteToMidi(input.startNote ?? '');
  const highestMidi = noteToMidi(input.highestNote ?? '');
  return startMidi === null || highestMidi === null || highestMidi > startMidi;
}

function practiceTimeOrNull(value: string): number | null {
  return value.trim() === '' ? null : parsePracticeTime(value);
}

function resolveReferenceAnalysisRange(root: HTMLElement, sourceDurationSec: number): ReferenceAnalysisRange | null {
  const rawStart = root.querySelector<HTMLInputElement>('[name="segment-start"]')?.value ?? '';
  const rawEnd = root.querySelector<HTMLInputElement>('[name="segment-end"]')?.value ?? '';
  if (rawStart === '' && rawEnd === '') {
    return { kind: 'full' };
  }
  if (rawStart === '' || rawEnd === '') {
    return null;
  }
  const startSec = parsePracticeTime(rawStart);
  const endSec = parsePracticeTime(rawEnd);
  if (
    startSec === null
    || endSec === null
    || !Number.isFinite(startSec)
    || !Number.isFinite(endSec)
    || startSec < 0
    || endSec > sourceDurationSec
    || !isRangeLongEnough(startSec, endSec)
  ) {
    return null;
  }
  return { kind: 'segment', startSec, endSec };
}

function editorKeyStepper(locale: AppLocale, selected = 0): string {
  const bounded = Math.max(-12, Math.min(12, selected));
  return `<fieldset class="key-stepper"><legend>${S.keyControlLabel}</legend><div class="key-stepper-controls" role="group" aria-label="${S.keyControlLabel}"><button class="button button-secondary key-stepper-button" type="button" data-action="editor-shift-down" aria-label="${S.lowerKeyAction}">−</button><output data-editor-key>${formatLocalizedSemitone(bounded, locale)}</output><button class="button button-secondary key-stepper-button" type="button" data-action="editor-shift-up" aria-label="${S.raiseKeyAction}">+</button><button class="button button-quiet key-reset" type="button" data-action="editor-reset-key">${S.originalKey}</button></div><input name="semitone" type="hidden" value="${bounded}"></fieldset>`;
}

function editorTempoStepper(selectedRate = 1): string {
  const percent = clampTempoPercent(Math.round(selectedRate * 100));
  return `<fieldset class="tempo-stepper"><legend>${S.tempoControlLabel}</legend><div class="key-stepper-controls" role="group" aria-label="${S.tempoControlLabel}"><button class="button button-secondary key-stepper-button" type="button" data-action="editor-tempo-down" aria-label="${S.slowerTempoAction}">−</button><output data-editor-tempo>${percent}%</output><button class="button button-secondary key-stepper-button" type="button" data-action="editor-tempo-up" aria-label="${S.fasterTempoAction}">+</button><button class="button button-quiet key-reset" type="button" data-action="editor-reset-tempo">${S.originalTempo}</button></div><input name="tempo-rate" type="hidden" value="${percent / 100}"></fieldset>`;
}

function clampTempoPercent(percent: number): number {
  if (!Number.isFinite(percent)) {
    return TEMPO_PERCENT_MAX;
  }
  return Math.max(TEMPO_PERCENT_MIN, Math.min(TEMPO_PERCENT_MAX, percent));
}

function loopOptions(selected = 3): string {
  return Array.from({ length: 20 }, (_, index) => index + 1)
    .map((value) => `<option value="${value}"${value === selected ? ' selected' : ''}>${value}${S.unitRepeats}</option>`)
    .join('');
}

function restOptions(selected = 2): string {
  return Array.from({ length: 21 }, (_, index) => index / 2)
    .map((value) => `<option value="${value}"${value === selected ? ' selected' : ''}>${value}${S.unitSeconds}</option>`)
    .join('');
}

/** The S4a graph range: automatic, or a fixed highest note named in the notation of the screen. */
function pitchViewportControlsMarkup(fixedHighestMidi: number | null, viewport: PitchViewport, noteName: (midi: number) => string): string {
  const status = fixedHighestMidi === null
    ? `<p data-pitch-viewport-status>${S.viewportAutoStatus}</p>`
    : `<p data-pitch-viewport-status><span>${S.chartTopLabel}</span> <strong>${escapeHtml(noteName(viewport.highMidi))}</strong><span>${S.chartTopLockedSuffix}</span></p>`;
  return `<div class="pitch-viewport-controls"><label>${S.practiceHighNoteSelectLabel}<select name="pitch-viewport-highest" data-sheet-control="viewport-highest">${pitchViewportHighestOptions(fixedHighestMidi, noteName)}</select></label>${status}</div>`;
}

function pitchViewportHighestOptions(selectedMidi: number | null, noteName: (midi: number) => string): string {
  const automatic = `<option value=""${selectedMidi === null ? ' selected' : ''}>${S.autoAdjustOption}</option>`;
  return automatic + PRACTICE_VIEWPORT_HIGHEST_MIDIS
    .map((midi) => `<option value="${midi}"${midi === selectedMidi ? ' selected' : ''}>${escapeHtml(noteName(midi))}</option>`)
    .join('');
}

function isPracticeViewportHighestMidi(midi: number): midi is typeof PRACTICE_VIEWPORT_HIGHEST_MIDIS[number] {
  return (PRACTICE_VIEWPORT_HIGHEST_MIDIS as readonly number[]).includes(midi);
}

function warmupNoteOptions(selected: string): string {
  const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  return Array.from({ length: 49 }, (_, index) => {
    const midi = 36 + index;
    return `${names[midi % 12]}${Math.floor(midi / 12) - 1}`;
  })
    .map((note) => `<option value="${note}"${note === selected ? ' selected' : ''}>${note}</option>`)
    .join('');
}

function warmupIntervalOptions(locale: AppLocale, selected = 2): string {
  return [2, 3, 4, 5, 8]
    .map((interval) => `<option value="${interval}"${interval === selected ? ' selected' : ''}>${warmupIntervalLabel(locale, interval)}</option>`)
    .join('');
}

function warmupDirectionOptions(selected: NonNullable<WarmupTemplateInput['direction']> = 'up-down'): string {
  const labels: Record<NonNullable<WarmupTemplateInput['direction']>, string> = {
    up: S.ascending,
    down: S.descending,
    'up-down': S.ascendThenDescend
  };
  return (Object.entries(labels) as [NonNullable<WarmupTemplateInput['direction']>, string][])
    .map(([direction, label]) => `<option value="${direction}"${direction === selected ? ' selected' : ''}>${label}</option>`)
    .join('');
}

function warmupBpmOptions(selected = 80): string {
  return Array.from({ length: 13 }, (_, index) => 60 + index * 5)
    .map((bpm) => `<option value="${bpm}"${bpm === selected ? ' selected' : ''}>${bpm} BPM</option>`)
    .join('');
}

function warmupPassOptions(selected = 3): string {
  return Array.from({ length: MAX_WARMUP_PASSES }, (_, index) => index + 1)
    .map((passes) => `<option value="${passes}"${passes === selected ? ' selected' : ''}>${passes}${S.unitRepeats}</option>`)
    .join('');
}

function formatCalibration(value: number): string {
  return `${value > 0 ? '+' : ''}${value} cents`;
}

function formatDuration(durationSec: number): string {
  const wholeSeconds = Math.round(durationSec);
  return `${Math.floor(wholeSeconds / 60)}:${String(wholeSeconds % 60).padStart(2, '0')}`;
}

// Only a failure that carries catalog copy shows it, a keyed one in the current
// locale; any other error text is an internal detail, so the action's copy is
// shown (Failure visibility 1).
function messageFromError(error: unknown, fallback: string, locale: AppLocale): string {
  if (!(error instanceof CatalogCopyError)) {
    return fallback;
  }
  return error.key ? uiFeedbackMessage(locale, error.key) : error.message;
}

// Identifies the axis a lane was drawn with, so it is rebuilt only when its viewport, size or notation changes.
function laneAxisKey(viewport: PitchViewport, frame: LaneFrame, notation: NoteNotation): string {
  return `${viewport.lowMidi} ${viewport.highMidi} ${frame.left} ${frame.width} ${frame.height} ${notation}`;
}

interface LaneDrawing {
  viewport: PitchViewport;
  frame: LaneFrame;
  locale: AppLocale;
  notation: NoteNotation;
  /** The references to draw; empty while the reference display is off. */
  referencePitches: readonly ReferencePitchEvent[];
  referenceSemitoneShift: number;
  referenceTempoRate: number;
  rangeEndSec: number;
  /** The warm-up target to draw; null while there is none or the reference display is off. */
  warmupTargetNote: string | null;
}

/**
 * Draws the lane (redesign §5-1 R1-1): left of the now line the voice and the reference it was sung against
 * over the last LANE_PAST_MS, right of it the reference notes of the next seconds as blocks, at the key and
 * tempo the song plays at now.
 */
function updatePitchCurve(root: HTMLElement, pitches: readonly LaneSample[], drawing: LaneDrawing): void {
  const curve = root.querySelector<SVGGElement>('[data-live-curve]');
  const referenceCurve = root.querySelector<SVGGElement>('[data-reference-curve]');
  const referenceBlocks = root.querySelector<SVGGElement>('[data-reference-blocks]');
  const axis = root.querySelector<SVGGElement>('[data-pitch-axis]');
  if (!curve || !axis) {
    return;
  }
  const { viewport, frame } = drawing;
  const axisKey = laneAxisKey(viewport, frame, drawing.notation);
  if (axis.getAttribute('data-axis-viewport') !== axisKey) {
    axis.innerHTML = pitchAxisMarkup(viewport, frame, (midi) => formatNoteName(midi, { locale: drawing.locale, notation: drawing.notation }));
    axis.setAttribute('data-axis-viewport', axisKey);
    const nowLine = root.querySelector<SVGLineElement>('[data-lane-now]');
    const nowX = laneNowX(frame).toFixed(2);
    nowLine?.setAttribute('x1', nowX);
    nowLine?.setAttribute('x2', nowX);
    nowLine?.setAttribute('y1', String(frame.top));
    nowLine?.setAttribute('y2', String(frame.top + frame.height));
  }
  const targetSlot = root.querySelector<SVGGElement>('[data-target-lane-slot]');
  if (targetSlot) {
    targetSlot.innerHTML = warmupTargetLaneMarkup(drawing.warmupTargetNote, viewport, frame);
  }
  if (pitches.length === 0) {
    curve.replaceChildren();
    referenceCurve?.replaceChildren();
    referenceBlocks?.replaceChildren();
    return;
  }
  const latest = pitches.at(-1);
  const nowMs = latest?.timestampMs ?? 0;
  const past = { viewport, nowMs, windowMs: LANE_PAST_MS, left: frame.left, top: frame.top, width: laneNowX(frame) - frame.left, height: frame.height };
  curve.innerHTML = livePitchPathMarkup(projectPitchWindow(pitches, past).segments, pitches);
  if (referenceCurve) {
    const sourceTimedPitches = pitches.map((pitch) => ({ ...pitch, sourceTimeSec: pitch.sourceTimeSec ?? null }));
    referenceCurve.innerHTML = steppedPitchPathMarkup(projectReferencePitchLine(sourceTimedPitches, drawing.referencePitches, drawing.referenceSemitoneShift, past).segments);
  }
  if (referenceBlocks) {
    const sourceTimeSec = latest?.sourceTimeSec;
    const blocks = typeof sourceTimeSec === 'number'
      ? projectUpcomingReferenceBlocks(drawing.referencePitches, {
        sourceTimeSec,
        rangeEndSec: drawing.rangeEndSec,
        semitoneShift: drawing.referenceSemitoneShift,
        tempoRate: drawing.referenceTempoRate,
        viewport,
        frame
      })
      : [];
    referenceBlocks.innerHTML = blocks.map((block) => `<rect data-reference-block data-midi="${block.midi}"${block.edge ? ` data-reference-edge="${block.edge}"` : ''} x="${block.x.toFixed(2)}" y="${(block.y - 5).toFixed(2)}" width="${block.width.toFixed(2)}" height="10" rx="4"/>`).join('');
  }
}

function fitPitchViewportToActiveReference(
  viewport: PitchViewport,
  pitches: readonly TimestampedLivePitchView[],
  referencePitches: readonly ReferencePitchEvent[],
  referenceSemitoneShift: number
): PitchViewport {
  const sourceTimeSec = pitches.at(-1)?.sourceTimeSec ?? null;
  const referenceMidi = heldReferenceMidiAt(referencePitches, sourceTimeSec, referenceSemitoneShift);
  return referenceMidi === null ? viewport : fitPitchViewportToMidi(viewport, referenceMidi);
}

function updatePitchRangeSummary(root: HTMLElement, summary: { lowNote: string | null; highNote: string | null }): void {
  const low = root.querySelector<HTMLElement>('[data-pitch-low]');
  const high = root.querySelector<HTMLElement>('[data-pitch-high]');
  if (low) {
    low.textContent = summary.lowNote ?? '—';
  }
  if (high) {
    high.textContent = summary.highNote ?? '—';
  }
}

function extendPracticePitchRange(range: PracticePitchRange, pitch: TimestampedLivePitchView): PracticePitchRange {
  if (!pitch.voiced) {
    return range;
  }
  const midi = noteToMidi(pitch.note);
  if (midi === null) {
    return range;
  }
  return {
    lowMidi: range.lowMidi === null ? midi : Math.min(range.lowMidi, midi),
    highMidi: range.highMidi === null ? midi : Math.max(range.highMidi, midi)
  };
}

function practicePitchRangeSummary(range: PracticePitchRange, locale: AppLocale, notation: NoteNotation): { lowNote: string | null; highNote: string | null } {
  return {
    lowNote: range.lowMidi === null ? null : noteNameOrLabel(range.lowMidi, midiToNote(range.lowMidi), locale, notation),
    highNote: range.highMidi === null ? null : noteNameOrLabel(range.highMidi, midiToNote(range.highMidi), locale, notation)
  };
}

/** A MIDI note in the notation of the screen, or the given label when it is no note from 0 to 127. */
function noteNameOrLabel(midi: number, label: string, locale: AppLocale, notation: NoteNotation): string {
  return Number.isFinite(midi) && Math.round(midi) >= 0 && Math.round(midi) <= 127 ? formatNoteName(midi, { locale, notation }) : label;
}

/** A note label ("C♯4") written in the notation of the screen; a label that names no note stays as it is. */
function noteLabelInNotation(label: string, locale: AppLocale, notation: NoteNotation): string {
  const midi = noteToMidi(normalizeNoteLabel(label));
  return midi === null ? label : noteNameOrLabel(midi, label, locale, notation);
}

export interface RecordedPitchReview {
  /** The automatic viewport after each recorded sample; the last one frames the review. */
  viewports: readonly PitchViewport[];
  curveMarkup: string;
  summary: PitchRangeSummary;
}

/** Builds the result-page review chart in time linear in the number of recorded samples. */
export function recordedPitchReview(pitches: readonly LivePitchView[]): RecordedPitchReview {
  const timestamped = pitches.map((pitch, index) => ({ ...pitch, timestampMs: pitch.timestampMs ?? index * 100 }));
  const viewports = replayPitchViewports(timestamped);
  const viewport = viewports.at(-1) ?? createPitchViewport();
  const firstTimestamp = timestamped[0]?.timestampMs ?? 0;
  const lastTimestamp = timestamped.at(-1)?.timestampMs ?? firstTimestamp;
  const projection = projectPitchWindow(timestamped, {
    viewport,
    nowMs: lastTimestamp,
    windowMs: Math.max(1_000, lastTimestamp - firstTimestamp),
    ...RESULT_PITCH_CHART_FRAME
  });
  return { viewports, curveMarkup: pitchPathMarkup(projection.segments), summary: summarizePitchRange(timestamped) };
}

function recordedPitchReviewMarkup(pitches: readonly LivePitchView[], locale: AppLocale, notation: NoteNotation): string {
  const { viewports, curveMarkup, summary } = recordedPitchReview(pitches);
  const viewport = viewports.at(-1) ?? createPitchViewport();
  const noteName = (midi: number) => formatNoteName(midi, { locale, notation });
  const low = summary.lowNote === null ? '—' : escapeHtml(noteLabelInNotation(summary.lowNote, locale, notation));
  const high = summary.highNote === null ? '—' : escapeHtml(noteLabelInNotation(summary.highNote, locale, notation));
  return `<section class="recorded-pitch-review" aria-labelledby="recorded-pitch-title"><div><p class="kicker">${S.myPitchHistory}</p><h2 id="recorded-pitch-title">${S.pitchOverTime}</h2></div><svg class="result-pitch-curve" viewBox="0 0 400 180" role="img" aria-label="${S.recordedPitchAria}"><g data-result-pitch-axis>${pitchAxisMarkup(viewport, RESULT_PITCH_CHART_FRAME, noteName)}</g><g data-result-pitch-curve>${curveMarkup}</g></svg><p class="pitch-range-summary"><span>${S.detectedRange}</span><strong data-result-pitch-low>${low}</strong><span>${S.rangeConnector}</span><strong data-result-pitch-high>${high}</strong></p></section>`;
}

// The take summary of a result (Target-note feedback 3-4), in the current locale.
function takeSummaryMarkup(summary: TakeSummary, locale: AppLocale): string {
  const copy = takeSummaryCopy(locale);
  const heading = `<h2 id="take-summary-title">${escapeHtml(copy.title)}</h2>`;
  if (summary.kind === 'not-enough') {
    return `<section class="take-summary" data-take-summary="not-enough" aria-labelledby="take-summary-title">${heading}<p data-take-summary-not-enough>${escapeHtml(copy.notEnough)}</p></section>`;
  }
  const sections = summary.sections.length > 0
    ? `<h3>${escapeHtml(copy.sectionsTitle)}</h3><ol data-take-summary-sections>${summary.sections.map((section) => (
      `<li data-take-section="${section.side}">${escapeHtml(copy.section(section.side, ...takeSectionTimes(section)))}</li>`
    )).join('')}</ol>`
    : `<p data-take-summary-no-sections>${escapeHtml(copy.noSections)}</p>`;
  const estimate = summary.againstEstimate ? `<p data-take-summary-estimate>${escapeHtml(copy.estimateNote)}</p>` : '';
  return `<section class="take-summary" data-take-summary="summary" aria-labelledby="take-summary-title">${heading}<p data-take-summary-on-target>${escapeHtml(copy.onTarget(summary.onTargetPercent))}</p><p data-take-summary-mean>${escapeHtml(copy.meanDeviation(summary.meanDeviationCents))}</p>${sections}${estimate}</section>`;
}

// A section's start rounded down and end rounded up to whole seconds, as m:ss
// from the take's first pitch frame.
function takeSectionTimes(section: TakeSection): [string, string] {
  const minutesAndSeconds = (totalSeconds: number) => `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, '0')}`;
  return [
    minutesAndSeconds(Math.floor(section.startMs / 1_000)),
    minutesAndSeconds(Math.ceil(section.endMs / 1_000))
  ];
}

function pitchPathMarkup(
  segments: readonly {
    points: readonly { x: number; y: number; edge?: 'above' | 'below' }[];
  }[]
): string {
  return segments.map((segment) => {
    if (segment.points.length === 1) {
      const point = segment.points[0];
      if (point.edge) {
        return `<polygon data-pitch-edge="${point.edge}" points="${edgeMarkerPoints(point.x, point.y, point.edge)}" fill="currentColor"/>`;
      }
      return `<circle cx="${point.x.toFixed(1)}" cy="${point.y.toFixed(1)}" r="3.5" fill="currentColor"/>`;
    }
    const path = segment.points
      .map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x.toFixed(1)} ${point.y.toFixed(1)}`)
      .join(' ');
    return `<path d="${path}" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>`;
  }).join('');
}

/**
 * The Practice lane curve (redesign §5-3 R1-2): each projected segment is split into runs of one
 * curve class, a run after the first starting at the last point of the run before it so the line has no gap.
 * A lone point is a dot of its class; an out-of-window triangle keeps the current colour.
 */
function livePitchPathMarkup(
  segments: readonly { points: readonly { x: number; y: number; timestampMs: number; edge?: 'above' | 'below' }[] }[],
  samples: readonly LaneSample[]
): string {
  // A frame repeated at one time is drawn at the first one's class.
  const classAt = new Map<number, LiveCurveClass>();
  for (const sample of samples) {
    if (!classAt.has(sample.timestampMs)) {
      classAt.set(sample.timestampMs, sample.curveClass);
    }
  }
  return segments.map((segment) => {
    const [first] = segment.points;
    if (first?.edge) {
      return `<polygon data-pitch-edge="${first.edge}" points="${edgeMarkerPoints(first.x, first.y, first.edge)}" fill="currentColor"/>`;
    }
    const runs: { curveClass: LiveCurveClass; points: { x: number; y: number }[] }[] = [];
    for (const point of segment.points) {
      const curveClass = classAt.get(point.timestampMs) ?? 'untargeted';
      const run = runs.at(-1);
      if (run?.curveClass === curveClass) {
        run.points.push(point);
      } else {
        runs.push({ curveClass, points: run ? [run.points[run.points.length - 1], point] : [point] });
      }
    }
    return runs.map(liveCurveRunMarkup).join('');
  }).join('');
}

function liveCurveRunMarkup(run: { curveClass: LiveCurveClass; points: readonly { x: number; y: number }[] }): string {
  const stroke = LIVE_CURVE_STROKE[run.curveClass];
  if (run.points.length === 1) {
    const [point] = run.points;
    return `<circle data-curve-class="${run.curveClass}" cx="${point.x.toFixed(1)}" cy="${point.y.toFixed(1)}" r="${stroke.radius}" fill="currentColor"/>`;
  }
  const path = run.points.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(' ');
  return `<path data-curve-class="${run.curveClass}" d="${path}" fill="none" stroke="currentColor" stroke-width="${stroke.width}" stroke-linecap="round" stroke-linejoin="round"/>`;
}

// A small triangle pointing out of the chart at an out-of-window note.
function edgeMarkerPoints(x: number, y: number, edge: 'above' | 'below'): string {
  const direction = edge === 'above' ? 1 : -1;
  const tip = `${x.toFixed(1)},${y.toFixed(1)}`;
  const left = `${(x - 4).toFixed(1)},${(y + 6 * direction).toFixed(1)}`;
  const right = `${(x + 4).toFixed(1)},${(y + 6 * direction).toFixed(1)}`;
  return `${tip} ${left} ${right}`;
}

function steppedPitchPathMarkup(segments: readonly { points: readonly { x: number; y: number }[] }[]): string {
  return segments
    .filter((segment) => segment.points.length > 0)
    .map((segment) => segment.points.reduce((path, point, index) => (
      index === 0
        ? `M ${point.x.toFixed(1)} ${point.y.toFixed(1)}`
        : `${path} H ${point.x.toFixed(1)} V ${point.y.toFixed(1)}`
    ), ''))
    .map((path) => `<path d="${path}" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>`)
    .join('');
}

/** Shows the repetition n/N on the section button of a song, or in the media area of a warm-up. */
function updatePracticeStage(root: HTMLElement, totalPasses: number, currentPass: number, locale: AppLocale): void {
  const stage = root.querySelector<HTMLElement>('.practice-stage');
  if (stage) {
    stage.textContent = practicePassLabel(locale, normalizePracticePass(currentPass, totalPasses), totalPasses);
  }
}

function normalizePracticePass(pass: number, totalPasses: number): number {
  const normalizedTotal = normalizePracticeTotalPasses(totalPasses);
  const normalizedPass = Number.isFinite(pass) ? Math.trunc(pass) : 1;
  return Math.min(normalizedTotal, Math.max(1, normalizedPass));
}

function normalizePracticeTotalPasses(totalPasses: number): number {
  return Number.isFinite(totalPasses) ? Math.max(1, Math.trunc(totalPasses)) : 1;
}

function updatePracticeKey(root: HTMLElement, semitoneShift: number, locale: AppLocale): void {
  const key = root.querySelector<HTMLOutputElement>('[data-practice-key]');
  if (key) {
    key.textContent = formatLocalizedSemitone(semitoneShift, locale);
  }
}

function updateEditorKey(root: HTMLElement, semitoneShift: number, locale: AppLocale): void {
  const key = root.querySelector<HTMLOutputElement>('[data-editor-key]');
  if (key) {
    key.textContent = formatLocalizedSemitone(semitoneShift, locale);
  }
}

function toPracticeViewTemplate(template: PracticeTemplate): PracticeViewTemplate {
  return {
    ...template,
    practiceReferencePitches: dropShortReferenceExcursions(template.referencePitches ?? []),
    sourceDurationSec: template.source.durationSec,
    waveformPeaks: template.source.waveformPeaks ?? []
  };
}

/**
 * The first reference note a pass of a range plays, moved by the shift: the note held at the range start, or else
 * the first note that starts before the range end; null when the range holds none. Events are in time order with
 * any non-finite times after the finite ones.
 */
function firstReferenceMidiFrom(events: readonly ReferencePitchEvent[], startSec: number, endSec: number, semitoneShift: number): number | null {
  const held = heldReferenceMidiAt(events, startSec, semitoneShift);
  if (held !== null) {
    return held;
  }
  const next = events.find((event) => Number.isFinite(event.timeSec) && event.timeSec > startSec && event.timeSec < endSec && event.midi !== null);
  return next && next.midi !== null ? next.midi + semitoneShift : null;
}

/** The range a saved song moves in Practice; null for a warm-up or a template Practice cannot move. */
function practiceRangeOf(template: PracticeViewTemplate): Segment | null {
  if (template.type !== 'song' || !template.id || template.sourceDurationSec === undefined) {
    return null;
  }
  return practiceRange(template.segment ?? null, template.sourceDurationSec);
}

const PRACTICE_RANGE_EDGE_COPY: Record<SegmentEdge, { label: string; earlier: string; later: string }> = {
  start: { label: S.practiceRangeStartLabel, earlier: S.rangeStartEarlierAction, later: S.rangeStartLaterAction },
  end: { label: S.practiceRangeEndLabel, earlier: S.rangeEndEarlierAction, later: S.rangeEndLaterAction }
};

function practiceRangeControlsMarkup(template: PracticeViewTemplate): string {
  const range = practiceRangeOf(template);
  if (!range) {
    return '';
  }
  return `<fieldset class="practice-range-controls" data-practice-range><legend class="visually-hidden">${S.practiceRangeLegend}</legend><div>${practiceRangeEdgeMarkup(range, 'start')}${practiceRangeEdgeMarkup(range, 'end')}</div><p class="practice-range-message" data-practice-range-message data-failure-line role="status" hidden></p></fieldset>`;
}

function practiceRangeEdgeMarkup(range: Segment, edge: SegmentEdge): string {
  const copy = PRACTICE_RANGE_EDGE_COPY[edge];
  const disabled = (direction: -1 | 1) => (moveSegmentEdge(range, edge, direction) ? '' : ' disabled');
  const value = formatPracticeTime(edge === 'start' ? range.startSec : range.endSec);
  return `<div class="practice-range-edge" role="group" aria-label="${copy.label}"><span>${copy.label}</span><button class="button button-secondary practice-range-button" type="button" data-action="range-${edge}-earlier" data-sheet-control="range-${edge}-earlier" aria-label="${copy.earlier}"${disabled(-1)}>${S.rangeEarlierStep}</button><output data-practice-range-${edge} aria-live="polite">${value}</output><button class="button button-secondary practice-range-button" type="button" data-action="range-${edge}-later" data-sheet-control="range-${edge}-later" aria-label="${copy.later}"${disabled(1)}>${S.rangeLaterStep}</button></div>`;
}

/**
 * Shows the range and the moves it allows. A focused button that becomes
 * disabled at a limit hands focus to the other button of its pair (Practice
 * range fine-tune 1).
 */
function updatePracticeRange(root: HTMLElement, template: PracticeViewTemplate): void {
  const range = practiceRangeOf(template);
  if (!range || !root.querySelector('[data-practice-range]')) {
    return;
  }
  const transportRange = root.querySelector<HTMLElement>('[data-transport-range]');
  if (transportRange) {
    transportRange.textContent = rangeText(range);
  }
  for (const edge of ['start', 'end'] as const) {
    const output = root.querySelector<HTMLOutputElement>(`[data-practice-range-${edge}]`);
    if (output) {
      output.textContent = formatPracticeTime(edge === 'start' ? range.startSec : range.endSec);
    }
    const earlier = root.querySelector<HTMLButtonElement>(`[data-action="range-${edge}-earlier"]`);
    const later = root.querySelector<HTMLButtonElement>(`[data-action="range-${edge}-later"]`);
    if (!earlier || !later) {
      continue;
    }
    // Read before disabling: a browser may move focus off a button once it is disabled.
    const focused = [earlier, later].find((button) => button === root.ownerDocument.activeElement);
    earlier.disabled = moveSegmentEdge(range, edge, -1) === null;
    later.disabled = moveSegmentEdge(range, edge, 1) === null;
    const other = focused === earlier ? later : earlier;
    if (focused?.disabled && !other.disabled) {
      other.focus();
    }
  }
}

/** Writes the practice failure on its line on the screen and in the sheets; an empty line is hidden. */
function writePracticeFailure(root: HTMLElement, message: string): void {
  for (const line of root.querySelectorAll<HTMLElement>('[data-failure-line]')) {
    line.textContent = message;
    line.hidden = message === '';
  }
}

/** Whether two ranges are the same at millisecond precision (redesign §5-5 R1-3). */
function sameRange(left: Segment, right: Segment): boolean {
  const toMs = (seconds: number) => Math.round(seconds * 1000);
  return toMs(left.startSec) === toMs(right.startSec) && toMs(left.endSec) === toMs(right.endSec);
}

function updatePracticeTempo(root: HTMLElement, percent: number, enabled: boolean): void {
  const output = root.querySelector<HTMLOutputElement>('[data-practice-tempo]');
  if (output) {
    output.textContent = `${percent}%`;
  }
  const down = root.querySelector<HTMLButtonElement>('[data-action="tempo-down"]');
  if (down) {
    down.disabled = !enabled || percent <= TEMPO_PERCENT_MIN;
  }
  const up = root.querySelector<HTMLButtonElement>('[data-action="tempo-up"]');
  if (up) {
    up.disabled = !enabled || percent >= TEMPO_PERCENT_MAX;
  }
  const reset = root.querySelector<HTMLButtonElement>('[data-action="reset-tempo"]');
  if (reset) {
    reset.disabled = !enabled;
  }
}

function updateEditorTempo(root: HTMLElement, percent: number): void {
  const tempo = root.querySelector<HTMLOutputElement>('[data-editor-tempo]');
  if (tempo) {
    tempo.textContent = `${percent}%`;
  }
}

function formatLocalizedSemitone(value: number, locale: AppLocale): string {
  if (value === 0) {
    return localizeAppCopy(locale, S.originalKey);
  }
  return `${value > 0 ? '+' : '-'}${Math.abs(value)} ${localizeAppCopy(locale, S.semitoneUnit)}`;
}

function noteToMidi(note: string): number | null {
  const matched = /^([A-G])([#b]?)(-?\d+)$/.exec(note);
  if (!matched) {
    return null;
  }
  const base: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const accidental = matched[2] === '#' ? 1 : matched[2] === 'b' ? -1 : 0;
  return (Number(matched[3]) + 1) * 12 + base[matched[1]] + accidental;
}

function normalizeNoteLabel(note: string): string {
  return note.replaceAll(String.fromCodePoint(0x266f), '#').replaceAll(String.fromCodePoint(0x266d), 'b');
}

function isThemePreference(value: string): value is ThemePreference {
  return value === 'system' || value === 'light' || value === 'dark';
}

function isPlaybackState(value: unknown): value is PlaybackState {
  return value === 'idle' || value === 'playing' || value === 'paused';
}

function isAdConsent(value: string | undefined): value is AdConsent {
  return value === 'unknown' || value === 'accepted' || value === 'declined';
}

function isMicrophonePermissionError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'NotAllowedError';
}
