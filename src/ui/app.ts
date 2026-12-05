import type { PlaybackFailureReason } from '../app-runtime';
import { isNativeApp, privacyPolicyHref, type IsolatedAdFrame } from '../privacy';
import { moveSegmentEdge, practiceRange, segmentForStorage, type Segment, type SegmentEdge } from '../domain/models';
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
import { MAX_SONG_NAME_LENGTH } from '../domain/library';
import { BUILTIN_WARMUP_ID } from '../practice/warmup-template';
import { EMPTY_WARMUP_PROGRAM_STATE, localDateKey, type WarmupProgramState } from '../practice/warmup-program';
import type { SettingsField } from '../settings/settings-persistence';
import { isDeleteDatabaseBlockedError, isRecordingNotFoundError, isYouTubeTemplate, takeOf, type AdConsent, type HistoryRecord, type LocalRecording, type PracticeTemplate, type RecordingSummary, type StoredTake, type ThemePreference } from '../storage/local-store';
import type { DetectedPitch, PitchTarget } from '../audio/pitch';
import type { PitchShiftCapability, PitchShiftFailureReason } from '../audio/pitch-shift';
import { hasReferenceNoteInSection, heldReferenceMidiAt, type ReferencePitchEvent } from '../practice/reference-pitch';
import { createLiveVerdictTracker, LIVE_CURVE_ON_CENTS, type LiveVerdict, type LiveVerdictTracker } from '../practice/live-verdict';
import { createSteadyValue } from '../practice/steady-value';
import { LiveNoteHold } from '../practice/live-note-hold';
import type { RecordingButtonState } from '../practice/take-recorder';
import { appendRangeTest, currentRangeTest, recommendKey, referenceExtent, searchKeyOf, type RangeTest } from '../practice/range-test';
import { formatReviewTime, sameSection, shownSeconds, type ReviewTake } from '../practice/take-review';
import { temporarySegment } from '../practice/take-review-playback';
import { createOctaveNoticeTracker, summarizeTake, targetDeviationCents, targetPitchStatus, type OctaveNotice, type OctaveNoticeTracker, type TakeSection, type TakeSummary } from '../practice/target-pitch';
import {
  advancePitchViewport,
  createFixedPitchViewport,
  createPitchViewport,
  fitPitchViewportToMidi,
  LANE_PAST_MS,
  laneNowX,
  midiToNote,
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
import { bottomSheetMarkup, sheetFocusables, trapSheetFocus } from './bottom-sheet';
import { applyViewEntrance, carryEntrances, nextViewEntrance, watchOverlayEntrances, type ViewEntrance } from './entrance-motion';
import {
  DEFAULT_LANE_SIZE,
  escapeAttribute,
  escapeHtml,
  keyRowMarkup,
  updateKeyChip,
  type GuideReleasePhase,
  type KeyChipState,
  type YouTubeKeyChip,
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
  updateLaneReference,
  updatePracticeMedia,
  updatePracticeTemporary,
  recordButtonDisabled,
  isRecordingRunning,
  updateRecordingControls,
  updateTransportPlayback,
  warmupMediaMarkup,
  updateGuideReleaseRow,
  updateYouTubeKeyRow,
  youtubeKeyHintRowMarkup,
  guideReleaseRowMarkup,
  youtubeMediaMarkup,
  youtubeTempoRowMarkup,
  updateYouTubeTempo,
  type LaneSize,
  type PlaybackState,
  type PracticeKind,
  type PracticeMicrophoneState,
  type PracticeSheet,
  type SectionPanelState,
  BACK_ICON,
  LANE_NO_NOTE
} from './practice-screen';
import { isShownThumbnail, requestThumbnails } from './song-artwork';
import { adChoiceSheetMarkup, homeScreenMarkup, homeShowsYouTubeTitle, resumePitchLineMarkup, resumeSongOf, resumeTakeOf, tabBarMarkup, type ResumeTake, type TabView } from './home-screen';
import { earphoneSheetMarkup, onboardingScreenMarkup, type OnboardingMicrophone, type OnboardingScreenState, type OnboardingStep } from './onboarding-screen';
import { createWebBackHistory } from './web-back-history';
import { createTakeReviewController, type ReviewAudio } from './take-review-controller';
import { patchTakeShare, takeReviewScreenMarkup, takeReviewSheetMarkup, takeShareMarkup, type TakeShareView } from './take-review-sheet';
import { takeCompareLayerMarkup } from './take-compare-screen';
import { historyScreenMarkup, type HistoryEntry, type HistoryScreenState } from './history-screen';
import { historyRowOf, historySummaryOf, visibleRows, type HistorySummary } from '../practice/history-list';
import { createTakeCompareController } from './take-compare-controller';
import { createTakeGuideController, type GuideSurface } from './take-guide-controller';
import { createRangeTestController } from './range-test-controller';
import { rangeTestMarkup, updateRangeTestLive, type RangeShareView, type RangeTestScreenState } from './range-test-screen';
import type { RangeCardInput } from '../share/range-card';
import type { ShareOutcome, ShareRequest } from '../share/share-port';
import type { TakeVideoInput } from '../share/take-video';
import { TAKE_VIDEO_MAX_MS } from '../share/take-video-layout';
import { createWarmupProgramController, type ProgramFrame } from './warmup-program-controller';
import { setWarmupVerdict, updateWarmupProgramLive, warmupProgramMarkup, warmupVerdictState, type WarmupProgramScreenState, type WarmupVerdictState } from './warmup-program-screen';
import { addSongSheetMarkup, copiedLinkButtonMarkup, mrCatalogBodyMarkup, mySongsScreenMarkup, type CatalogSheetState, type CopiedLink, type SongTakes } from './my-songs-screen';
import { mrSearchUrl, parseYouTubeLink } from '../youtube/link';
import { isMrCatalogFresh, type MrCatalog } from '../catalog/mr-catalog';
import type { YouTubePlayerStatus } from '../youtube/player';
import { formatPracticeTime } from './time';
import { emptyStateMarkup } from './empty-state';
import {
  appSourceCopy,
  builtinWarmupName,
  CatalogCopyError,
  libraryCopy,
  nativeAdCopy,
  localizedDocumentTitle,
  localizeAppCopy,
  mrSearchKeyWord,
  noteNotationCopy,
  playbackFailureMessage,
  practicePassLabel,
  practiceRestLabel,
  practiceRuntimeMessage,
  practiceScreenCopy,
  rangeTestCopy,
  practiceTargetStatus,
  resolveAppLocale,
  sectionCopy,
  settingsDataCopy,
  settingsGroupCopy,
  takeCompareCopy,
  takeShareCopy,
  takeSummaryCopy,
  uiFeedbackMessage,
  youtubeCopy,
  type SettingsDataCopy,
  type UiFeedbackMessageKey,
  type AppLocale,
  type LanguagePreference
} from '../i18n/catalog';

type View = 'launch' | 'onboarding' | 'home' | 'my-songs' | 'history' | 'practice' | 'result-audio' | 'result-video' | 'take-review' | 'settings' | 'range-test' | 'warmup-program';
export type AppViewName = View;
/** 'android' is the Capacitor Android app, which shows Google AdMob ads (Native app ads); every other build is 'web'. */
export type AppPlatform = 'web' | 'android';
type PracticeViewTemplate = Pick<PracticeTemplate, 'name' | 'semitoneShift' | 'tempoRate' | 'loopCount' | 'restSeconds' | 'referencePitches'> & {
  /** A song, a warm-up, or free sing without a song (redesign §4 R1-4). */
  type: PracticeKind;
  id?: string;
  segment?: PracticeTemplate['segment'];
  /** The decoded source length a song's range moves within (Practice range fine-tune 2). */
  sourceDurationSec?: number;
  /** The stored waveform of a song, drawn in the practice media area (redesign §5-1 R1-1). */
  waveformPeaks?: readonly number[];
  /** The video of a YouTube song and its source title, '' when it was not read (redesign §7 R2-1). */
  youtube?: { videoId: string; title: string };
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

/** The song a range test was opened from Practice for: what its recommended key is calculated from (redesign §6 R3-4). */
/** The share of one result of the range test: its card, the state of the button and the last message. */
interface RangeShareSession {
  test: RangeTest;
  abort: AbortController;
  phase: RangeShareView['phase'];
  status: RangeShareView['status'];
  card: 'pending' | 'ready' | 'failed';
  request: ShareRequest | null;
  /** The card being made, or null once it failed. */
  made: Promise<ShareRequest | null>;
}

/** The video of one take being made or handed to the share sheet (redesign share revision, take video). */
interface TakeShareSession {
  recordingId: string;
  abort: AbortController;
  phase: 'making' | 'sharing';
  percent: number;
}

/** The surface on screen a take can be shared from: the take, and the two lines the video writes on its card background. */
interface TakeShareTarget {
  recording: LocalRecording;
  title: string;
  subtitle: string | null;
}

interface RangeTestSong {
  /** A YouTube song has no key: its result says the key and offers no button to practise at it (redesign §6 R3-5). */
  youtube: boolean;
  references: readonly ReferencePitchEvent[];
  /** The saved range of the song (a temporary one ended with the visit), or null for the whole song. */
  section: { startSec: number; endSec: number } | null;
}

/** Where the range test was opened from, and so where it goes back to. */
type RangeTestOrigin =
  | { kind: 'settings' }
  | { kind: 'history' }
  | { kind: 'warmup' }
  | { kind: 'practice'; templateId: string; song: RangeTestSong | null };
// The check of a result's local Blob with its media element (truthfulness 3).
type ResultMediaState = 'verifying' | 'playable' | 'error';

const PRACTICE_VIEWPORT_HIGHEST_MIDIS = [48, 50, 52, 53, 55, 57, 59, 60, 62, 64, 65, 67, 69, 71, 72, 74, 76, 77, 79, 81, 83, 84] as const;
// The result review chart's plotting area inside its 400 x 180 view box.
const RESULT_PITCH_CHART_FRAME: LaneFrame = { width: 342, height: 150, left: 48, top: 14 };
// Redesign §5-3 R1-2: the Practice lane curve by class, its line width and the radius of a
// single-frame dot (the untargeted ones keep the current 4 px line and 3.5 px dot).
const LIVE_CURVE_STROKE: Readonly<Record<LiveCurveClass, { width: string; radius: string }>> = {
  on: { width: '5', radius: '4' },
  off: { width: '3', radius: '3' },
  untargeted: { width: '4', radius: '3.5' }
};
/** How long a new state of the warm-up verdict chip has to last before it shows (redesign §6 R4, owner feedback 6). */
const WARMUP_VERDICT_HOLD_MS = 500;
/** The box a tab screen or a full screen result scrolls in, as the page does not (redesign §4 screen height amendment). */
const SCROLL_BOX = '[data-tab-scroll], [data-result-scroll]';
const TEMPO_PERCENT_MIN = 50;
const TEMPO_PERCENT_MAX = 100;
const TEMPO_PERCENT_STEP = 5;
// The S4a repeats and the rest before a repeat (redesign 2026-11 practice sheet stepper amendment, owner feedback 10).
const LOOP_COUNT_MIN = 1;
const LOOP_COUNT_MAX = 20;
const REST_SECONDS_MIN = 0;
const REST_SECONDS_MAX = 10;
const REST_SECONDS_STEP = 0.5;
/** The step a keyboard focus moves to when the step it was on turns off. */
const STEPPER_OTHER_STEP: Record<string, string> = {
  'loop-count-down': 'loop-count-up',
  'loop-count-up': 'loop-count-down',
  'rest-down': 'rest-up',
  'rest-up': 'rest-down',
  'viewport-highest-down': 'viewport-highest-up',
  'viewport-highest-up': 'viewport-highest-down',
  'viewport-highest-auto': 'viewport-highest-up'
};
// How long the delete button of a saved section asks to confirm (redesign §5-5 R1-3).
const SECTION_DELETE_CONFIRM_MS = 3_000;
// A shared text is cut to this many code points before it fills the link row (redesign §7 R2-2).
const MAX_SHARED_TEXT_LENGTH = 2_000;

/**
 * A shared or copied text as one line for the link row: a text input drops line breaks without a space in their
 * place, so the text checked as the sheet opens, the one in the field and the one Open reads stay the same (redesign §7
 * R2-2).
 */
function singleLineText(text: string): string {
  return text.replace(/[\r\n]+/g, ' ');
}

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
  onboarding: '.onboarding-message',
  home: '.home-message',
  'my-songs': '.my-songs-message',
  history: '.history-message',
  practice: '.practice-message',
  'result-audio': '[data-result-message]',
  'result-video': '[data-result-message]',
  'take-review': '[data-result-message]',
  settings: '.settings-message',
  'warmup-program': '[data-warmup-message]'
};
const SETTINGS_SAVE_FAILURE_KEYS: Record<SettingsField, UiFeedbackMessageKey> = {
  theme: 'settings-theme-save-failed',
  language: 'settings-language-save-failed',
  adConsent: 'settings-ad-consent-save-failed',
  microphoneCalibrationCents: 'settings-calibration-save-failed',
  noteNotation: 'settings-notation-save-failed',
  showReference: 'settings-reference-display-save-failed',
  rangeTests: 'settings-save-failed',
  warmupProgram: 'settings-save-failed',
  onboardingCompleted: 'settings-save-failed',
  practiceVisited: 'settings-save-failed'
};

export interface LocalPracticeApp {
  navigate(view: Exclude<View, 'launch' | 'onboarding' | 'settings'>): void;
  /**
   * Presses the practice's play button as the student would (redesign §7 R2-1: the video's own play button with no
   * run going): nothing happens where that press would do nothing (no such button, disabled, or a sheet over it).
   */
  pressPlayButton(): void;
  setPlaybackState(state: PlaybackState): void;
  /** Says on the status line that the range just moved applies from the next pass: the move waits, as a take is being recorded. */
  showQueuedRangeNote(): void;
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
   * Tells whether the recorder that is ready or recording holds video: false when the camera mode fell back to sound
   * only. The record button and the lines about what is recorded speak of video only for video; the words go back to the chosen
   * recording mode once the recorder is idle again.
   */
  setRecordingVideo(video: boolean): void;
  /**
   * What the record button shows (redesign §6 R3-1 record mode amendment): 'on' is a song's record mode, which records each
   * pass and is not itself a recording, and the recording mode is locked unless it is 'idle'. setRecordingActive(true)
   * is 'recording' and (false) ends a running recording, leaving the record mode alone.
   */
  setRecordingState(state: RecordingButtonState): void;
  /** The recording is starting or ending, so the record button takes no press. */
  setRecordingBusy(busy: boolean): void;
  /** A recording could not start: says why on the status line, as a failed press of the record button does. */
  showRecordingStartFailure(error: unknown): void;
  /**
   * A warm-up run started (its first pass began) or ended. The warm-up engine's run events decide it, not the transport;
   * a stop of practice and a failed play, which the engine reports no event for, end it too.
   */
  setWarmupRunActive(isActive: boolean): void;
  showRecording(recording: LocalRecording): void;
  /** A take was stored, shown or not (also one saved in a rest and never opened): Home's resume card reads its takes again. */
  takesChanged(): void;
  /**
   * The result of a saved section take (redesign §6 R3-2): the S5 sheet over Practice, which is paused, with the takes
   * of the song (this one included or not; null when they could not be read) for its number and its comparison. A sheet
   * or dialog open at the time takes it after it is closed; a Practice that was left shows nothing.
   */
  showTakeReview(input: { recording: LocalRecording; songTakes: readonly ReviewTake[] | null }): void;
  /** The recovery list could not be loaded: Home shows that instead of the stale list until a list is set. */
  setRecoverableRecordingsUnavailable(): void;
  // Settings applied from outside the Settings controls (a reverted save).
  setTheme(theme: ThemePreference): void;
  setLanguagePreference(language: LanguagePreference): void;
  setAdConsent(consent: AdConsent): void;
  setCalibrationCents(cents: number): void;
  setNoteNotation(notation: NoteNotation): void;
  setShowReference(show: boolean): void;
  /** The stored range tests when a save was reverted (redesign §6 R3-4). */
  setRangeTests(tests: readonly RangeTest[]): void;
  /** The stored cap and records of the warm-up program when a save was reverted (redesign §6 R4). */
  setWarmupProgram(state: WarmupProgramState): void;
  /** Says a settings change was not saved, on the status line of the current view. */
  showSettingsSaveFailure(field: SettingsField): void;
  /** Whether Settings offers Google's ad privacy options form (Android only, Native app ads 5). */
  setAdPrivacyOptionsAvailable(available: boolean): void;
  /** The last practice song was stored (or cleared): Home's resume row opens it (redesign §5-5 R1-3). */
  setLastPracticeTemplateId(id: string | null): void;
  /** The song just opened in Practice was not stored as the last practice song; Practice says so on its failure line. */
  showLastPracticeSaveFailure(): void;
  /** The song in Practice uses this reference from now on: its lane and rest note (redesign §6 R3-5, a take as the guide). */
  setPracticeReference(templateId: string, pitches: readonly ReferencePitchEvent[]): void;
  /** A save of the Practice visit failed; the visit says so on its failure line (redesign §4 R1-4). */
  showPracticeVisitFailure(failure: PracticeVisitFailure): void;
  /**
   * The YouTube player of the song in Practice changed its status, with the playback rates from 0.5 to 1 it offers
   * once ready (redesign §7 R2-1): a video that cannot play shows why in the media area, and S4a offers those rates.
   */
  setYouTubePlayerStatus(status: YouTubePlayerStatus, playbackRates: readonly number[]): void;
  /** The length or the title of a YouTube song was saved: Practice and the lists show the stored song (redesign §7 R2-1). */
  updatePracticeSong(template: PracticeTemplate): void;
  /**
   * The app's back action (Redesign 2026-11 §4, §9.1): closes an open dialog
   * like its cancel control, or does what the view's back control does.
   * 'exit' means the app has nothing left to go back to (Home, the ad choice
   * sheet, the first onboarding step, the launch gate) and should go to the
   * background; the view stays.
   */
  handleBack(): 'handled' | 'exit';
  /**
   * A text shared to the Android app (redesign §7 R2-2): Home's add-song sheet opens with it in the link row, at once
   * where the app is free, or once the onboarding, the ad choice, a recording, a song being prepared, a result or an
   * open in flight is over. Only the latest share waits; a blank one is ignored.
   */
  receiveSharedText(text: string): void;
  /**
   * An audio or video file shared to the Android app (redesign §7 R2-2b): added as a song from Home, as a picked file
   * is, at once where the app is free or once it is (the same waits as a shared text). 'too-large' says on Home that
   * the file is past the size limit. audioOnly says, once its Practice opens, that only the sound of a video past the
   * limit was taken. Only the latest share of either kind waits.
   */
  receiveSharedFile(file: File | 'too-large', audioOnly?: boolean): void;
  destroy(): void;
}

/** The Android app's clipboard (redesign §7 R2-2): whether it holds text, asked without reading it, and its text. */
export interface NativeClipboard {
  hasText(): Promise<boolean>;
  readText(): Promise<string | null>;
}

/** A deletion or discard that succeeded but whose list could not be reloaded. */
export type ListRefreshResult = 'list-refresh-failed';

/** A failure of a Practice visit's own work: its recent practice time. */
export type PracticeVisitFailure = Extract<UiFeedbackMessageKey, 'last-practiced-save-failed'>;

/** A saved edit whose list could not be reloaded. */
export interface SavedWithStaleList {
  template: PracticeTemplate;
  listRefresh: ListRefreshResult;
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
  /** Default false. Onboarding (S1) was never finished: it opens first, after the web launch gate (redesign §4 R1-5). */
  showOnboarding?: boolean;
  /**
   * Default false. The student left Practice before: the Android ad choice sheet asks on Home while the choice is
   * unknown (redesign §4 R1-5 S12).
   */
  practiceVisited?: boolean;
  /**
   * Default false. The web build keeps one browser history entry while a sheet, a dialog or Practice is up, so the
   * browser back runs the app's back action (redesign §4 R1-5); the native apps leave the history alone.
   */
  webBackHistory?: boolean;
  /**
   * Asks for the microphone on onboarding ② and closes what it got at once (redesign §4 R1-5); settles with whether
   * it was given.
   */
  onRequestMicrophone?: () => Promise<boolean> | boolean;
  onThemeChange?: (theme: ThemePreference) => Promise<void> | void;
  locale?: AppLocale;
  languagePreference?: LanguagePreference;
  onLanguageChange?: (language: LanguagePreference) => Promise<void> | void;
  onCalibrationChange?: (cents: number) => Promise<void> | void;
  onAdConsentChange?: (consent: AdConsent) => Promise<void> | void;
  /**
   * The choice made in the Android ad choice sheet (redesign §4 R1-5 S12), saved before the ads hear of it; settles
   * with whether it was saved.
   */
  onAdChoice?: (consent: Exclude<AdConsent, 'unknown'>) => Promise<boolean> | boolean;
  /** Onboarding was finished or skipped (redesign §4 R1-5): it is saved so it is not shown again. */
  onOnboardingCompleted?: () => Promise<void> | void;
  /** The student left Practice for the first time (redesign §4 R1-5): saved, so the ad choice sheet asks after a restart. */
  onPracticeVisited?: () => Promise<void> | void;
  /** Default 'both'. How note names are written on a Korean screen (redesign §5-2). */
  noteNotation?: NoteNotation;
  onNoteNotationChange?: (notation: NoteNotation) => Promise<void> | void;
  /** Default true. Whether Practice shows the reference notes (redesign §5-1 S4a). */
  showReference?: boolean;
  onShowReferenceChange?: (show: boolean) => Promise<void> | void;
  /** The measured vocal ranges, newest first (redesign §6 R3-4). */
  rangeTests?: readonly RangeTest[];
  /** Saves the list of range tests; resolves whether it was stored (a failed save is reverted and not rejected). */
  onRangeTestsSave?: (tests: readonly RangeTest[]) => Promise<boolean>;
  /** Makes the card of a range result; called once when the result opens, with the locale and the note notation of the app. */
  onPrepareRangeShare?: (input: RangeCardInput) => Promise<ShareRequest>;
  /** Shares the card; the result of the range test has no share button without it. An aborted signal means the student left. */
  onShareRange?: (request: ShareRequest, signal: AbortSignal) => Promise<ShareOutcome>;
  /**
   * Makes the share video of a take in real time; the app builds its title and subtitle. It reports its percent as it goes and rejects
   * with an AbortError when the signal aborts (also when the page goes to the background).
   */
  onPrepareTakeShare?: (input: TakeVideoInput, options: { signal: AbortSignal; onProgress: (percent: number) => void }) => Promise<ShareRequest>;
  /** Shares the video; a take has no share button without it. An aborted signal means the student left. */
  onShareTake?: (request: ShareRequest, signal: AbortSignal) => Promise<ShareOutcome>;
  /** True from the start of a video until it is made or stopped (main.ts keeps the screen on meanwhile). */
  onTakeShareMaking?: (making: boolean) => void;
  /** The stored safety cap and records of the warm-up program (redesign §6 R4). */
  warmupProgram?: WarmupProgramState;
  /** Saves the cap and the records; resolves whether they were stored (a failed save is reverted and not rejected). */
  onWarmupProgramSave?: (state: WarmupProgramState) => Promise<boolean>;
  /** Starts the microphone for the warm-up program; every live pitch frame goes to `onPitch`. */
  onStartProgramMonitor?: (onPitch: (pitch: DetectedPitch) => void, onFailure: (error: unknown) => void) => Promise<void> | void;
  /** Stops that microphone; it reports a failure of its own and does not reject. */
  onStopProgramMonitor?: () => Promise<void> | void;
  /** Loads the piano sounds of the program's notes ahead; rejects when they cannot be loaded. */
  onPreloadProgramNotes?: (midis: number[]) => Promise<void>;
  /**
   * Plays the call of a key. Answers when its first note is heard and its last note ends (`performance.now()` ms), or
   * null when it was stopped first; `onInterrupted` reports that the sound stopped by itself.
   */
  onPlayProgramNotes?: (
    notes: Array<{ midi: number; startSec: number; durationSec: number }>,
    onInterrupted: () => void
  ) => Promise<{ startsAtMs: number; endsAtMs: number } | null>;
  /** Stops the call at once. */
  onStopProgramNotes?: () => void;
  /** Starts the microphone for the range test; every live pitch frame goes to `onPitch` (redesign §6 R3-4). */
  onStartRangeMonitor?: (onPitch: (pitch: DetectedPitch) => void, onFailure: (error: unknown) => void) => Promise<void> | void;
  /** Stops that microphone; it reports a failure of its own and does not reject. */
  onStopRangeMonitor?: () => Promise<void> | void;
  // A pending template open or start no longer applies: the student began another view change.
  // With a template id (that template is being deleted), only an open of that template is dropped.
  onCancelPendingTemplateLoad?: (templateId?: string) => void;
  onDeleteTemplate?: (templateId: string) => Promise<ListRefreshResult | void> | ListRefreshResult | void;
  onRecoverRecording?: (recordingId: string) => Promise<LocalRecording | null> | LocalRecording | null;
  onDiscardRecoverableRecording?: (recordingId: string) => Promise<ListRefreshResult | void> | ListRefreshResult | void;
  /** Reloads the recovery list after it could not be loaded; the result arrives through setRecoverableRecordings. */
  onRetryRecoverableRecordings?: () => void;
  onTogglePlayback?: () => Promise<PlaybackState | void> | PlaybackState | void;
  /**
   * Saves the repeat count and rest of the template in Practice; a stale list result means it was saved but the list
   * could not be reloaded (redesign §4 R1-6). A rejection means it was not saved.
   */
  onPracticeRepeatSettingsChange?: (settings: Pick<PracticeTemplate, 'loopCount' | 'restSeconds'>) => Promise<PracticeTemplate | SavedWithStaleList> | PracticeTemplate | SavedWithStaleList;
  // A moved practice range of the song in Practice; a rejection means it was not saved and the range went back to the stored one.
  onPracticeRangeChange?: (templateId: string, segment: Segment | null) => Promise<PracticeSaveResult> | PracticeSaveResult;
  /**
   * The range of the song in Practice is a temporary one, never saved (redesign §6 R3-2); null ends it and `restore` is
   * the range that plays again. The song plays from there at once (redesign §5-5, a move plays right there), unless `playsNow` is
   * false: a song just opened with its range hung does not start by itself.
   */
  onTemporaryRangeChange?: (templateId: string, segment: Segment | null, restore: Segment | null, playsNow?: boolean) => void;
  /** The whole saved-section list of the song in Practice (redesign §5-5 R1-3); a rejection means it was not saved. */
  onPracticeSectionsChange?: (templateId: string, sections: SavedSection[]) => Promise<PracticeSaveResult> | PracticeSaveResult;
  /**
   * Puts the notes of a take into the reference of the section it was sung on (redesign §6 R3-5), one write after the
   * song's other saves. Unless `confirmed`, a section that already holds a note is left as it is and 'needs-confirm'
   * answers; a rejection means nothing was written.
   */
  onSaveTakeGuide?: (templateId: string, section: { startSec: number; endSec: number }, guide: ReferencePitchEvent[], confirmed: boolean) => Promise<'saved' | 'needs-confirm'>;
  /** Removes the reference events that came from a take inside a section (redesign §6 R3-5, release); a rejection means nothing was removed. */
  onReleaseTakeGuide?: (templateId: string, section: { startSec: number; endSec: number }) => Promise<void>;
  /** The engine's play position in source seconds; null while nothing sounds, a render wait included (redesign §5-5 A/B). */
  playbackSourceSec?: () => number | null;
  /**
   * Practice now shows a song opened from the list, the resume row or a new start (redesign §5-5 R1-3 last practice);
   * a warm-up, a failed open and a superseded one report nothing.
   */
  onPracticeSongOpened?: (templateId: string) => void;
  /**
   * Practice now shows this template, a song or a warm-up, from any entry (redesign §4 R1-4): its visit starts, with
   * the recent practice time. A failed or superseded open reports nothing.
   */
  onPracticeTemplateOpened?: (templateId: string) => void;
  /** The student left Practice, by any path; the visit ends (redesign §4 R1-4). */
  onPracticeVisitEnded?: () => void;
  /**
   * Adds a song from a picked file and makes it current (redesign §4 R1-4, adding a song); null means a newer open
   * superseded it, a stale list result that the song was saved but the list could not be reloaded. A rejection means
   * nothing was saved.
   */
  onAddSongFile?: (file: File) => Promise<PracticeTemplate | SavedWithStaleList | null>;
  /**
   * Opens the song of a YouTube video, adding it when none is stored for the video (redesign §7 R2-1, entry), and makes it
   * current; null means a newer open superseded it. A rejection means nothing was saved.
   */
  onAddYouTubeSong?: (videoId: string) => Promise<PracticeTemplate | SavedWithStaleList | null>;
  /**
   * The text on the clipboard where the app may read it without the browser asking, or null (redesign §7 R2-1, entry);
   * the add-song sheet asks once each time it opens.
   */
  onReadClipboardText?: () => Promise<string | null>;
  /**
   * The Android app's clipboard (redesign §7 R2-2): the add-song sheet asks whether it holds text as it opens and reads
   * it only on the tap of its copied link open; with it, onReadClipboardText is not used.
   */
  nativeClipboard?: NativeClipboard;
  /**
   * Reads the popular-song MR list, once when the list screen first opens in a run of the app and again after a failure or
   * once the list read has aged past 30 days (redesign §7 R2-3d); null means it could not be read or did not pass the check.
   * The add-song sheet always offers its entry; an app with no loader says the list could not be loaded.
   */
  loadMrCatalog?: () => Promise<MrCatalog | null>;
  /**
   * Reads the open-source notices file the app carries (redesign §4 S11 about group), once in a run of the app and again after a
   * failure; null means it could not be read.
   */
  loadThirdPartyNotices?: () => Promise<string | null>;
  /** Shows the video of the YouTube song in Practice in the host, which the app keeps across renders (redesign §7 R2-1). */
  onYouTubePlayerMount?: (host: HTMLElement, videoId: string, frameTitle: string) => void;
  /** The YouTube song left Practice: its player goes. */
  onYouTubePlayerUnmount?: () => void;
  /** The student asked to connect to YouTube again after it could not be reached. */
  onRetryYouTubePlayer?: () => void;
  /** Home shows the title of a YouTube song (true) or none any more (false): that Home has no banner (redesign §8). */
  onHomeYouTubeTitleChange?: (shown: boolean) => void;
  /** Saves a song name typed in My songs (redesign §4 R1-4, renaming); a rejection means it was not saved. */
  onRenameTemplate?: (templateId: string, name: string) => Promise<PracticeTemplate | SavedWithStaleList>;
  /** Practice without a song or reference (redesign §4 R1-4, free sing); no template is current any more. */
  onStartFreeSing?: () => void;
  /**
   * Saves a range (null: the whole song) as the song's current range and then opens the song (redesign §4 R1-4, My songs);
   * a rejection means the range was not saved and nothing opened, null that a newer open superseded it.
   */
  onOpenTemplateWithRange?: (templateId: string, segment: Segment | null) => Promise<PracticeTemplate | null>;
  /** The last practice song stored on the device; Home's resume row opens it (redesign §5-5 R1-3). */
  lastPracticeTemplateId?: string | null;
  /** The last practice song could not be read at startup: Home says so in place of the resume row. */
  lastPracticeReadFailed?: boolean;
  // A key or tempo chosen in Practice, saved to the song (redesign §5-5 R1-3); a rejection means it was not saved and the
  // session went back to the stored one.
  onSemitoneChange?: (delta: -1 | 1) => Promise<PracticeSaveResult> | PracticeSaveResult | void;
  onResetSemitone?: () => Promise<PracticeSaveResult> | PracticeSaveResult | void;
  /** Sets the key to a value (the recommended key of the range test), saved like a key chosen with the buttons. */
  onSemitoneSet?: (semitoneShift: number) => Promise<PracticeSaveResult> | PracticeSaveResult | void;
  onTempoRateChange?: (tempoRate: number) => Promise<PracticeSaveResult> | PracticeSaveResult | void;
  onStartPitchMonitor?: (onFailure: (error: unknown) => void) => Promise<void> | void;
  /**
   * The record button was pressed (after the question when none was running). It answers what the button shows now; a
   * boolean is the old answer: true is a running recording, false none.
   */
  onToggleRecording?: (mode: RecordingMode) => Promise<RecordingButtonState | boolean> | RecordingButtonState | boolean;
  onExportRecording?: (recording: LocalRecording) => Promise<'shared' | 'downloaded'> | 'shared' | 'downloaded';
  onDeleteRecording?: (recordingId: string) => Promise<void> | void;
  onOpenTemplate?: (templateId: string) => Promise<PracticeTemplate | null> | PracticeTemplate | null;
  onLeavePractice?: () => Promise<boolean> | boolean;
  onListRecordings?: () => Promise<readonly RecordingSummary[]> | readonly RecordingSummary[];
  /**
   * Every saved recording for the History tab (redesign §6 R3-3), newest first, with its take, samples and song but not
   * its audio. A rejection says so on the tab.
   */
  onListHistory?: () => Promise<readonly HistoryRecord[]> | readonly HistoryRecord[];
  /** The takes of one song with their pitch samples, for Home's resume card (redesign §12-7); the card keeps only one. */
  onListTemplateTakes?: (templateId: string) => Promise<readonly StoredTake[]> | readonly StoredTake[];
  // Reads a saved recording from local storage for its result view; null means it is missing.
  onOpenSavedRecording?: (recordingId: string) => Promise<LocalRecording | null> | LocalRecording | null;
  /**
   * The section takes of a song, read for the number and the comparison of a past take opened full screen (redesign §6
   * R3-2); a rejection opens the take without them.
   */
  onReadSongTakes?: (templateId: string) => Promise<readonly ReviewTake[]> | readonly ReviewTake[];
  /**
   * The saved sections and the length of the song of a past take, for the name of its section and the buttons that open
   * the song; null when the song is gone (the buttons are not shown), and so for a rejection.
   */
  onReadTakeContext?: (templateId: string) => Promise<TakeContext | null> | TakeContext | null;
  /** Resolves once everything was deleted and the page reload into the initial state was asked for. */
  onDeleteAllData?: () => Promise<void> | void;
  /** Default 'web'. 'android' asks for the ad choice in a sheet after the first practice and labels it for AdMob. */
  platform?: AppPlatform;
  /** A navigation is about to render another view (Native app ads 2). */
  onBeforeViewChange?: (next: AppViewName) => void;
  /** The initial view, and every view a navigation changed to, has been rendered. */
  onViewChange?: (view: AppViewName) => void;
  /** A sheet or a confirmation dialog opened over the view (true), or the last one closed (false) (redesign §4 R1-5). */
  onOverlayOpenChange?: (open: boolean) => void;
  /** The student asked for Google's ad privacy options form in Settings. */
  onOpenAdPrivacyOptions?: () => void;
  /** A back action found nothing left to go back to: the app should go to the background (§9.1). */
  onExitRequested?: () => void;
  /**
   * Song playback is playing, a recording runs or a warm-up run is in progress
   * (true), or none of them is any more (false); reported on change (§9.2).
   */
  onPracticeActivityChange?: (active: boolean) => void;
  /** The audio element that plays a take from a spot in the result; default `new Audio(url)`. */
  createReviewAudio?: (url: string) => ReviewAudio;
}

/** The native ads state a view renders. */
interface NativeAdsViewState {
  platform: AppPlatform;
  privacyOptionsAvailable: boolean;
  /** The ad choice sheet over Home (S12): null while it does not ask. */
  adChoice: { saving: boolean; message: string } | null;
}

/** What Settings renders beyond the settings renderView already takes (redesign §4 R1-5 S11). */
/** The sheets Settings opens over itself (redesign §4 R1-5 S11, §12-8): the earphone guide, the open-source notices and the language choice. */
const SETTINGS_SHEETS = ['earphone', 'notices', 'language'] as const;
type SettingsSheet = typeof SETTINGS_SHEETS[number];

interface SettingsViewState {
  rangeTests: readonly RangeTest[];
  settingsSheet: SettingsSheet | null;
  /** The open-source notices: the text once read, and whether a read runs or failed. */
  notices: { text: string | null; reading: 'loading' | 'failed' | null };
  /** The saved recordings could not be listed: their count is not shown as 0. */
  savedRecordingsFailed: boolean;
}

/** The song of a past take as the full screen result and the comparison need it: its name, saved sections and length. */
export interface TakeContext {
  name: string;
  sections: readonly SavedSection[];
  durationSec: number;
}

/** What a past section take is shown with full screen: the takes of its song, the song's sections and its length (null: the song is gone). */
interface PastTakeReview {
  songTakes: readonly ReviewTake[] | null;
  sections: readonly SavedSection[];
  songSec: number | null;
  songName: string;
}

/** A past section take whose song is opened in Practice: its section, the spot to practise (null: sing again) and which button. */
interface TakeToPractice {
  section: { startSec: number; endSec: number };
  spotSec: number | null;
  singAgain: boolean;
}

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
  /** The status of the YouTube player and the playback rates it offers from 0.5 to 1 (redesign §7 R2-1). */
  youtubeStatus: YouTubePlayerStatus;
  youtubeRates: readonly number[];
  recordingState: RecordingButtonState;
  recordingBusy: boolean;
  /** The record button and its lines speak of video (redesign §6, the video wording amendment). */
  recordingVideo: boolean;
  /** The S5 sheet of the take just saved (redesign §6 R3-2); empty when none is open. */
  takeReviewSheet: string;
  /** A temporary range hangs: its label and the button that ends it show (redesign §6 R3-2). */
  temporaryRange: boolean;
  /** The result of the past section take shown full screen (redesign §6 R3-2); empty in any other view. */
  takeReviewScreen: string;
  /** The share block of a result page (redesign share revision, take video); empty in any other view. */
  takeShare: string;
  /** The comparison layer (redesign §6 R3-3, S6) over Practice or the full screen result; empty when closed. */
  takeCompare: string;
  /** The range test S10 (redesign §6 R3-4); empty in any other view. */
  rangeTest: string;
  /** The warm-up program S9 (redesign §6 R4); empty in any other view. */
  warmupProgram: string;
  /** The chip next to the key in S4a (redesign §6 R3-4). */
  keyChip: KeyChipState;
  /** The key row of a YouTube song in S4a, and the row that releases the take its reference is made from (redesign §6 R3-5). */
  youtubeKeyChip: YouTubeKeyChip;
  guideRelease: GuideReleasePhase | null;
  /** The key words the MR search of a blocked YouTube video adds, or '' (redesign §6 R3-5). */
  searchKeyWord: string;
}

/** What Home, My songs and the add-song sheet render beyond the lists renderView already takes (redesign §4 R1-4). */
interface LibraryViewState {
  /** The tab shown last: Practice, Settings and a result go back to it, and their back control is named after it. */
  lastTab: TabView;
  addingSong: boolean;
  addSongSheetOpen: boolean;
  addSongMessage: string;
  youtubeLinkDraft: string;
  youtubeLinkMessage: string;
  copiedLink: CopiedLink | null;
  copiedLinkReading: boolean;
  catalog: CatalogSheetState | null;
  expandedTemplateId: string | null;
  renaming: { templateId: string; draft: string } | null;
  songTakes: SongTakes;
  history: HistoryScreenState | null;
  /** The take Home's resume card draws its pitch line from (none in the list when it has none); null until read. */
  homeTakes: readonly ResumeTake[] | null;
}

/** A read of the popular-song list that takes longer counts as a failure (redesign §7 R2-3, read). */
const CATALOG_READ_LIMIT_MS = 10_000;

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
  let rangeTests: readonly RangeTest[] = options.rangeTests ?? [];
  let rangeOrigin: RangeTestOrigin = { kind: 'settings' };
  let rangeShare: RangeShareSession | null = null;
  // The stored cap and records of the warm-up program, and what the screen last showed of its verdict (redesign §6 R4).
  let warmupProgramState: WarmupProgramState = options.warmupProgram ?? EMPTY_WARMUP_PROGRAM_STATE;
  let programEpoch = -1;
  let programPillShown = false;
  // The warm-up verdict chip changes only after a new state has lasted half a second (redesign §6 R4, owner feedback 6).
  const programVerdict = createSteadyValue<WarmupVerdictState>('', WARMUP_VERDICT_HOLD_MS);
  // When the voice last stopped, while it stays stopped: the chip empties once the silence has lasted the hold.
  let programSilentSinceMs: number | null = null;
  let pitchShiftEnabled = options.pitchShiftEnabled ?? true;
  let pitchShiftReason = options.pitchShiftReason ?? null;
  let practiceTemplate: PracticeViewTemplate = {
    name: localizeAppCopy(locale, S.newSongPracticeName),
    type: 'song',
    semitoneShift: 0,
    loopCount: 3,
    restSeconds: 2
  };
  // The range last stored for the song in Practice; a failed range save shows it again.
  let practiceRangeStored: Segment | null = null;
  // A temporary range (redesign §6 R3-2) shows in the template while it hangs; the range it replaced is what ending it
  // goes back to. It is never stored.
  let temporaryRange = false;
  let rangeBeforeTemporary: Segment | null = null;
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
  // The link typed in the add-song sheet and why it opens no video, and the video of a YouTube link the clipboard held
  // when the sheet opened (redesign §7 R2-1, entry); each open of the sheet reads the clipboard once.
  let youtubeLinkDraft = '';
  let youtubeLinkMessage = '';
  let copiedVideoId: string | null = null;
  let addSongSheetOpening = 0;
  // The popular-song MR list of the add-song sheet (redesign §7 R2-3): the screen the sheet shows, the words typed in the
  // search field, and the list as read once in this run of the app, or the read in flight. The list read is kept with the
  // date its ids were checked, which is looked at again every time the list screen opens (redesign §7 R2-3d).
  let catalogScreen: 'link' | 'list' = 'link';
  let catalogQuery = '';
  let catalogLoaded: MrCatalog | null = null;
  let catalogReading: Promise<void> | null = null;
  // The Android clipboard holds text for this open of the add-song sheet, and is being read for its tap; the focus
  // listener that asks it again for a sheet opened without the window focus (redesign §7 R2-2).
  let copiedTextAvailable = false;
  let copiedTextReading = false;
  let stopClipboardFocusCheck: (() => void) | null = null;
  // The text shared to the Android app that waits until the app is free, and whether a check for it is queued
  // (redesign §7 R2-2).
  let pendingShare: string | null = null;
  // The file shared to the Android app that waits the same way (redesign §7 R2-2b); a share of either kind replaces both.
  let pendingShareFile: { file: File | 'too-large'; audioOnly: boolean } | null = null;
  let shareCheckQueued = false;
  // How often a share started End practice on this Practice page: one that failed or kept Practice is tried once more,
  // then the share waits for the next page.
  let shareLeaveAttempts = 0;
  // All data was deleted, or could not be, and the page reloads: a share waits for the reload, which drops it.
  let pageReloading = false;
  // Onboarding ③'s YouTube item opens Home's add-song sheet once the ad choice it found due was saved (redesign §7
  // R2-2).
  let linkSheetAfterAdChoice = false;
  // The player of the YouTube song in Practice (redesign §7 R2-1, player): its host lies beside the page, over the
  // media area, so a render never reloads the video; its status and the rates it offers.
  let youtubeHost: { element: HTMLElement; templateId: string; videoId: string } | null = null;
  let youtubePlayerStatus: YouTubePlayerStatus = 'loading';
  let youtubePlaybackRates: readonly number[] = [];
  // Whether the song list was set, and what was last reported of Home showing a YouTube title (redesign §8).
  let templatesListed = false;
  let homeYouTubeTitleReported: boolean | null = null;
  let expandedTemplateId: string | null = null;
  let renaming: { templateId: string; draft: string } | null = null;
  // The latest rename of each song, with the saved name a failure of it lists again; an earlier rename that settles
  // after it changes neither the name nor the line.
  const latestRenames = new Map<string, { revertTo: string }>();
  let songTakes: SongTakes = null;
  // The History tab (redesign §6 R3-3): the stored takes as last read, the pages shown, and the number of spots of the
  // takes shown, kept by take id so a take is read for it once.
  let historyRecords: readonly HistoryRecord[] | 'failed' | null = null;
  let historyPages = 1;
  const historySummaries = new Map<string, HistorySummary>();
  // Home's resume card (redesign §12-7): the one take its pitch line is drawn from, read from the takes of the resume
  // song when Home first needs it and again after a take is stored or deleted or the card resumes another range. Only
  // that take is kept, under the key of the song and range it was chosen for. A failed read keeps the card without a
  // line and says nothing.
  let homeTakes: { key: string; takes: readonly ResumeTake[] } | null = null;
  let homeTakesGeneration = 0;
  let homeTakesReading = false;
  let homeTakesTimer: ReturnType<typeof setTimeout> | null = null;
  // The source position the media area's playhead shows; a frame without one leaves it.
  let playheadSourceSec: number | null = null;
  // The measured lane chart box; the lane is drawn in its pixels.
  let laneSize: LaneSize = DEFAULT_LANE_SIZE;
  // A render replaces the page: a blur of a control it removes is no edit of the student.
  let replacingPage = false;
  const pitchHistory: LaneSample[] = [];
  // The octave notice of the latest frame (Target-note feedback 2), counted from the frames since the pitch display was cleared.
  const octaveNotices = createOctaveNoticeTracker();
  let latestOctaveNotice: OctaveNotice | null = null;
  // The held verdict of the latest frame (redesign §5-3 R1-2), judged from the frames since the pitch display was cleared.
  const liveVerdicts = createLiveVerdictTracker();
  // The big note and status line as a student reads them (redesign §5-3, the held big note): the held note, and the
  // frame and judgement they were written from, so a redraw writes them again; the last voiced ones fill a short gap.
  const liveNotes = new LiveNoteHold();
  let liveDisplay: LiveDisplay | null = null;
  let lastVoicedDisplay: Omit<LiveDisplay, 'note'> | null = null;
  let practicePitchRange: PracticePitchRange = { lowMidi: null, highMidi: null };
  let pitchViewport: PitchViewport = createPitchViewport();
  let fixedPitchHighestMidi: number | null = null;
  // A repeat or rest step being saved: its song shows the new values with every repeat button off until the save ends,
  // through any redraw meanwhile (redesign 2026-11 practice sheet stepper amendment, owner feedback 10).
  let repeatSaving: { token: number; templateId: string | undefined; loopCount: number; restSeconds: number } | null = null;
  let repeatSaveToken = 0;
  let recording: RecordingViewState | null = null;
  let resultOrigin: ResultOrigin = 'tab';
  // The saved recording being read for its result view, owned by the open's view intent.
  let savedRecordingOpening: { recordingId: string; isLatest: () => boolean } | null = null;
  // What the record button shows. The record mode ('on') is not a recording: recordingActive is true only while one runs.
  let recordingState: RecordingButtonState = 'idle';
  // Counts the record states the recorder reported; a toggle's answer older than one of them is not shown.
  let recordingStateEvents = 0;
  let recordingActive = false;
  // The take recorder is starting or ending its recording: the record button takes no press.
  let recordingBusy = false;
  // The latest progress notice kept off the status line while the record mode is on; it shows when the mode ends and playback goes on.
  let heldProgressNotice: string | null = null;
  // A recording start or stop is being handled; recordingActive tells only once it settled.
  let recordingToggling = false;
  let recordingMode: RecordingMode = 'audio';
  // What the recorder actually holds once it is ready: false when the camera fell back to sound only. Without it
  // (null: no recorder is ready yet) the chosen mode decides the words (redesign §6, the video wording amendment).
  let recordingHoldsVideo: boolean | null = null;
  const recordsVideo = (): boolean => recordingHoldsVideo ?? recordingMode === 'camera';
  let recordingPreflightVisible = false;
  let templates: PracticeTemplate[] = [];
  let pendingTemplateDeletion: PracticeTemplate | null = null;
  // The failure of the deletion the open dialog confirmed; shown inside the dialog.
  let templateDeletionFailure: string | null = null;
  let recoverableRecordings: LocalRecording[] = [];
  let recoveryListUnavailable = false;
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
  // The view intent of an open in flight (a song, a saved warm-up, a saved or recovered recording, a delete-all and
  // its reload) while it is the latest: a share waits for it (redesign §7 R2-2).
  let viewOpening: (() => boolean) | null = null;
  // End practice was tapped and its teardown is still running: nothing on the
  // Practice page may start playback, a recording or the microphone again.
  let practiceLeavePending = false;
  let currentPracticePass = 1;
  let activePracticeTotalPasses: number | null = null;
  let hasStartedPracticeRun = false;
  let restCountdown: RestCountdownView | null = null;
  let adPrivacyOptionsAvailable = false;
  // The last state reported through onOverlayOpenChange.
  let overlayOpenReported = false;
  // Onboarding (redesign §4 R1-5 S1): whether it still opens after the launch gate, its step and its microphone
  // request; a request answered after the student moved on is told apart by its attempt.
  let onboardingPending = options.showOnboarding ?? false;
  let onboardingStep: OnboardingStep = 1;
  let onboardingMicrophone: OnboardingMicrophone = 'idle';
  let onboardingAttempt = 0;
  // The Android ad choice sheet (S12): whether Practice was left once, and a choice being saved or not saved.
  let practiceVisited = options.practiceVisited ?? false;
  let adChoiceSaving = false;
  // The failure the sheet says: its choice or the practice visit was not saved (redesign §4 R1-5, R1-6).
  let adChoiceFailure: UiFeedbackMessageKey | null = null;
  // Settings (S11): the open sheet (the earphone guide or the open-source notices), and whether the saved recordings
  // could not be listed.
  let settingsSheet: SettingsSheet | null = null;
  // The open-source notices (redesign §4 S11 about group): the text once read, kept for the run, and whether a read runs or failed.
  let noticesText: string | null = null;
  let noticesReading: 'loading' | 'failed' | null = null;
  let savedRecordingsFailed = false;
  // The web build's browser history entry (redesign §4 R1-5); the native apps leave the history alone.
  const backHistory = createWebBackHistory({ win: window, enabled: options.webBackHistory ?? false, onBack: () => onBackEvent() });
  // Set from the warm-up engine's run events, and cleared by a stop of practice or a failed play, which the engine
  // reports no event for: the warm-up transport stays idle while a run plays.
  let warmupRunActive = false;
  // The last state reported through onPracticeActivityChange.
  let practiceActivityReported = false;

  // A superseded open shows no busy row; only the latest view intent is loading for the student.
  const openingSavedRecordingId = () => (savedRecordingOpening?.isLatest() ? savedRecordingOpening.recordingId : null);

  /** The Android ad choice sheet asks on Home while the choice is unknown once Practice was left (redesign §4 R1-5 S12). */
  const adChoiceShown = () => platform === 'android' && view === 'home' && adConsent === 'unknown' && practiceVisited;

  // Every sheet and confirmation dialog the app shows over a view (redesign §4 R1-5): the banner hides meanwhile.
  const overlayOpen = () => takeCompare.isOpen
    || takeGuide.dialogSurface() !== null
    || (view === 'practice' && (openSheet !== null || recordingPreflightVisible))
    || (isTabView(view) && addSongSheetOpen)
    || (view === 'my-songs' && pendingTemplateDeletion !== null)
    || (view === 'warmup-program' && warmupProgram.state().phase === 'confirm-quit')
    || adChoiceShown()
    || (isResultView(view) && pendingRecordingDeletion !== null)
    || (view === 'settings' && (settingsSheet !== null || pendingSavedRecordingDeletion !== null || allDataDeletionPending));

  /**
   * Reports a sheet or dialog opening or the last one closing, before the page shows the change, and keeps the web
   * history entry while an overlay or Practice is up.
   */
  const reportOverlayState = () => {
    const open = overlayOpen();
    if (open !== overlayOpenReported) {
      overlayOpenReported = open;
      options.onOverlayOpenChange?.(open);
    }
    backHistory.sync(open || view === 'practice' || view === 'range-test' || view === 'warmup-program');
    reportHomeYouTubeTitle();
  };

  /** Reports Home starting or ending to show a YouTube song's title; before the list was read it may show one (redesign §8). */
  const reportHomeYouTubeTitle = () => {
    const shown = homeShowsYouTubeTitle(templatesListed ? templates : null, { lastPracticeTemplateId, lastPracticeReadFailed });
    if (shown !== homeYouTubeTitleReported) {
      homeYouTubeTitleReported = shown;
      options.onHomeYouTubeTitleChange?.(shown);
    }
  };

  // Reports song playback, a recording or a warm-up run starting while none ran, or the last of them stopping.
  const reportPracticeActivity = () => {
    const active = playbackState === 'playing' || recordingActive || warmupRunActive || warmupProgram.isRunning();
    if (active !== practiceActivityReported) {
      practiceActivityReported = active;
      options.onPracticeActivityChange?.(active);
    }
  };

  const practiceDisplay = (): PracticeDisplayState => ({
    notation: noteNotation,
    showReference,
    laneSize,
    youtubeStatus: youtubePlayerStatus,
    youtubeRates: youtubePlaybackRates,
    recordingState,
    recordingBusy,
    recordingVideo: recordsVideo(),
    takeReviewSheet: takeReviewSheetNow(),
    temporaryRange,
    takeReviewScreen: takeReviewScreenNow(),
    takeShare: takeSharePageNow(),
    takeCompare: takeCompareNow(),
    rangeTest: view === 'range-test' ? rangeTestMarkup(rangeScreenState()) : '',
    warmupProgram: view === 'warmup-program' ? warmupProgramMarkup(warmupScreenState()) : '',
    keyChip: keyChipNow(),
    youtubeKeyChip: youtubeKeyChipNow(),
    guideRelease: guideReleaseNow(),
    searchKeyWord: searchKeyWordNow()
  });

  /** What the History tab shows now: the first pages of the takes, and the summary of those rows only. */
  const historyState = (): HistoryScreenState => {
    const records = Array.isArray(historyRecords) ? historyRecords : [];
    const { shown, hasMore } = visibleRows(records, historyPages);
    const entries = shown.map((record): HistoryEntry => {
      const row = historyRowOf(record);
      if (row.mode !== 'section') {
        return { row, summary: null };
      }
      let summary = historySummaries.get(record.id);
      if (!summary) {
        summary = historySummaryOf(record);
        historySummaries.set(record.id, summary);
      }
      return { row, summary };
    });
    const load = historyRecords === null ? 'loading' : historyRecords === 'failed' ? 'failed' : 'ready';
    return { locale, now: Date.now(), notation: noteNotation, ranges: rangeTests, load, total: records.length, shown: entries, hasMore };
  };

  const libraryView = (): LibraryViewState => ({
    lastTab,
    addingSong,
    addSongSheetOpen,
    addSongMessage,
    youtubeLinkDraft,
    youtubeLinkMessage,
    copiedLink: copiedVideoId !== null ? 'video' : copiedTextAvailable ? 'text' : null,
    copiedLinkReading: copiedTextReading,
    catalog: catalogSheetState(),
    expandedTemplateId,
    renaming,
    songTakes,
    history: view === 'history' ? historyState() : null,
    homeTakes: homeTakes?.takes ?? null
  });

  /** What the add-song sheet shows of the popular-song MR list. */
  const catalogSheetState = (): CatalogSheetState => ({
    screen: catalogScreen,
    query: catalogQuery,
    load: catalogLoaded !== null ? 'ready' : catalogReading !== null ? 'loading' : 'failed',
    items: catalogLoaded?.items ?? [],
    busy: addingSong,
    hint: platform === 'android' ? 'android' : 'web'
  });

  const render = () => {
    reportOverlayState();
    reportPracticeActivity();
    document.documentElement.lang = locale;
    document.title = localizedDocumentTitle(locale);
    const sheetShown = openSheet !== null || (isTabView(view) && addSongSheetOpen);
    const focusedSheetControl = sheetShown ? focusedSheetControlOf(root) : null;
    const focusedSelection = sheetShown ? focusedTextSelectionOf(root) : null;
    const focusedSettingsControl = view === 'settings' && settingsSheet !== null ? focusedSheetControlOf(root) : null;
    releaseYouTubePlayer();
    replacingPage = true;
    const keptScroll = showView(renderView(view, locale, theme, languagePreference, calibrationCents, adConsent, pitchShiftEnabled, pitchShiftReason, practiceMicrophoneState, playbackState, practiceTempoPercent, practiceTemplate, pitchViewport, fixedPitchHighestMidi, warmupTargetNote, recording, recordingActive, recordingMode, recordingPreflightVisible, templates, pendingTemplateDeletion, pendingRecordingDeletion, recoverableRecordings, savedRecordings, pendingSavedRecordingDeletion, allDataDeletionPending, options.launchAdFrame ?? null, templateDeletionFailure, recoveryListUnavailable, resultOrigin === 'settings', {
      openingId: openingSavedRecordingId(),
      deletingIds: recordingDeletionsInFlight,
      pendingDeletionId: pendingSavedRecordingDeletion?.id ?? null
    }, {
      platform,
      privacyOptionsAvailable: adPrivacyOptionsAvailable,
      adChoice: adChoiceShown() ? { saving: adChoiceSaving, message: adChoiceFailure ? uiFeedbackMessage(locale, adChoiceFailure) : '' } : null
    }, practiceDisplay(), { lastPracticeTemplateId, lastPracticeReadFailed }, libraryView(), {
      locale,
      step: onboardingStep,
      microphone: onboardingMicrophone,
      busy: addingSong
    }, { settingsSheet, notices: { text: noticesText, reading: noticesReading }, savedRecordingsFailed, rangeTests }));
    replacingPage = false;
    localizeRenderedCopy(root, locale);
    if (repeatSaving && repeatSaving.templateId === practiceTemplate.id) {
      updateRepeatSteppers(root, locale, repeatSaving.loopCount, repeatSaving.restSeconds, true);
    }
    if (statusMessage?.view === view) {
      writeStatusLine(root, view, statusMessage.text);
    } else if (view === 'practice' && recordModeOn()) {
      writeStatusLine(root, view, recordModeLine());
    }
    markRecordingLine();
    // Put back once the page holds its final words: a box still in the source language may be too short to scroll to it.
    restoreBoxScroll(keptScroll);
    if (isTabView(view)) {
      applyTabScreenState(focusedSheetControl, focusedSelection);
    }
    if (view === 'settings') {
      applySettingsSheetState(focusedSettingsControl);
    }
    if (view === 'practice') {
      observeLane();
      measureLane();
      observeRangeSheetFooter();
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
      if (addingSong) {
        disableAddSongControls();
      }
    }
    applyCompareState();
    mountYouTubePlayer();
    updateLivePitchChart();
    if (liveDisplay && view !== 'warmup-program') {
      updateLivePitch(root, liveDisplay.pitch, locale, liveDisplay.judgement, noteNotation, liveDisplay.note);
    }
    updatePitchRangeSummary(root, practicePitchRangeSummary(practicePitchRange, locale, noteNotation));
    // Only the tabs list songs; a result page with thousands of nodes is not searched for wells.
    if (isTabView(view)) {
      requestThumbnails(root);
    }
    loadHomeTakes();
  };

  const restoreBoxScroll = (scrollTop: number) => {
    // Only a scrolled box is looked for: a screen that has none, such as Practice, is not searched.
    if (scrollTop <= 0) {
      return;
    }
    const box = root.querySelector<HTMLElement>(SCROLL_BOX);
    if (box) {
      box.scrollTop = scrollTop;
    }
  };

  /** The screen the page shows (none before the first render) and its running entrance (redesign §9-10). */
  let shownView: View | undefined;
  let viewEntrance: ViewEntrance | null = null;

  /**
   * Shows a rendered view. A redraw of My songs changes the page in place, so the open row and a name being typed keep
   * their field, focus, caret and composition (redesign §4 R1-4); any other render replaces the page. A new screen comes
   * in, and a redraw while it comes in goes on with its entrance (redesign §9-10). Returns where the box of a redrawn
   * tab or full screen result was scrolled, for the render to put back (0 when there is nothing to put back).
   */
  const showView = (next: HTMLElement): number => {
    const current = root.firstElementChild;
    const now = performance.now();
    // A redraw of the same tab or full screen result keeps where its box was scrolled (redesign §4 screen height amendment).
    const keptScroll = current instanceof HTMLElement && current.dataset.view === view && (isTabView(view) || isResultView(view))
      ? current.querySelector<HTMLElement>(SCROLL_BOX)?.scrollTop ?? 0
      : 0;
    viewEntrance = nextViewEntrance(viewEntrance, shownView, view, isTabView, now);
    shownView = view;
    if (view === 'my-songs' && root.childElementCount === 1 && current instanceof HTMLElement && current.dataset.view === 'my-songs') {
      carryEntrances(current, next);
      patchNode(current, next);
      return 0;
    }
    applyViewEntrance(next, viewEntrance, now);
    const host = youtubeHost?.element;
    if (!host) {
      root.replaceChildren(next);
      return keptScroll;
    }
    // The YouTube player's host stays where it is: moving its iframe would load the video again (redesign §7 R2-1).
    for (const child of Array.from(root.children)) {
      if (child !== host) {
        child.remove();
      }
    }
    root.insertBefore(next, host);
    return keptScroll;
  };

  /** The YouTube song Practice shows now, if any. */
  const practiceYouTubeSong = (): { templateId: string; videoId: string } | null => (view === 'practice' && practiceTemplate.youtube && practiceTemplate.id
    ? { templateId: practiceTemplate.id, videoId: practiceTemplate.youtube.videoId }
    : null);

  /**
   * Before a render: the player of a YouTube song that is no longer in Practice goes, so the next song's media area
   * starts loading its own (redesign §7 R2-1); a late report of the old player changes nothing.
   */
  const releaseYouTubePlayer = () => {
    const song = practiceYouTubeSong();
    if (!youtubeHost || (song && song.templateId === youtubeHost.templateId && song.videoId === youtubeHost.videoId)) {
      return;
    }
    options.onYouTubePlayerUnmount?.();
    youtubeHost.element.remove();
    youtubeHost = null;
    youtubePlayerStatus = 'loading';
    youtubePlaybackRates = [];
  };

  /** After a render: a YouTube song in Practice gets its player once, laid over its media area. */
  const mountYouTubePlayer = () => {
    const song = practiceYouTubeSong();
    if (song && !youtubeHost) {
      const element = document.createElement('div');
      element.className = 'youtube-player-host';
      element.dataset.youtubePlayerHost = '';
      root.append(element);
      youtubeHost = { element, ...song };
      youtubePlayerStatus = 'loading';
      youtubePlaybackRates = [];
      options.onYouTubePlayerMount?.(element, song.videoId, youtubeCopy(locale).playerTitle);
    }
    placeYouTubePlayer();
    observeYouTubeSlot();
  };

  /**
   * Lays the player over the media area's place for it and keeps the sheets below it (redesign §7 R2-1): it shows
   * while the video loads or plays, and takes no press while a sheet or a dialog is open over Practice.
   */
  const placeYouTubePlayer = () => {
    const host = youtubeHost?.element;
    const slot = root.querySelector<HTMLElement>('[data-youtube-slot]');
    const shell = root.querySelector<HTMLElement>('.app-shell[data-view="practice"]');
    if (!host || !slot || !shell) {
      return;
    }
    const box = slot.getBoundingClientRect();
    host.style.setProperty('inset-block-start', `${box.top}px`);
    host.style.setProperty('inset-inline-start', `${box.left}px`);
    host.style.setProperty('inline-size', `${box.width}px`);
    host.style.setProperty('block-size', `${box.height}px`);
    host.hidden = youtubePlayerStatus !== 'loading' && youtubePlayerStatus !== 'ready';
    host.toggleAttribute('inert', openSheet !== null || recordingPreflightVisible || takeCompare.isOpen);
    shell.style.setProperty('--practice-media-bottom', `${Math.max(0, box.bottom)}px`);
  };
  // The media area moves with the page's size, the viewport and the lane's own scrolling.
  const youtubeSlotObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(() => placeYouTubePlayer()) : null;
  const observeYouTubeSlot = () => {
    youtubeSlotObserver?.disconnect();
    const slot = root.querySelector<HTMLElement>('[data-youtube-slot]');
    const shell = root.querySelector<HTMLElement>('.app-shell[data-view="practice"]');
    if (slot && shell && youtubeHost) {
      youtubeSlotObserver?.observe(slot);
      youtubeSlotObserver?.observe(shell);
    }
  };
  const onViewportChange = () => {
    if (youtubeHost) {
      placeYouTubePlayer();
    }
  };

  /**
   * The add-song sheet shows over an inert My songs and tab bar; while a song is being prepared no control of the tab
   * screen, the tab bar or the sheet takes a press (redesign §4 R1-4, adding a song).
   */
  const applyTabScreenState = (focusedControl: string | null = null, selection: TextSelection | null = null) => {
    const layer = root.querySelector<HTMLElement>('[data-sheet-layer="add-song"]');
    if (layer) {
      layer.hidden = !addSongSheetOpen;
    }
    // A redraw of Home behind the open add-song sheet gives the focus back to the control that had it, a link being
    // typed with its caret; My songs keeps its page in place.
    const control = addSongSheetOpen && focusedControl ? layer?.querySelector<HTMLElement>(`[data-sheet-control="${focusedControl}"]`) : null;
    if (control && control !== root.ownerDocument.activeElement) {
      control.focus();
      if (selection && control instanceof HTMLInputElement) {
        control.setSelectionRange(selection.start, selection.end, selection.direction);
      }
    }
    // The ad choice sheet is rendered only while it asks; Home and the tab bar wait behind it (S12).
    const adChoice = root.querySelector<HTMLElement>('[data-sheet-layer="ad-choice"]');
    if (adChoice) {
      adChoice.hidden = false;
    }
    for (const behind of root.querySelectorAll('[data-my-songs-screen], [data-home-screen], [data-tab-bar]')) {
      behind.toggleAttribute('inert', addSongSheetOpen || adChoice !== null);
    }
    const adChoiceSheet = adChoice?.querySelector<HTMLElement>('[data-sheet="ad-choice"]');
    if (adChoiceSheet && !adChoiceSheet.contains(root.ownerDocument.activeElement)) {
      sheetFocusables(adChoiceSheet)[0]?.focus();
    }
    if (addingSong) {
      // A row of the popular-song list stays focusable, so the focus stays where it was pressed; the press itself is ignored.
      root.querySelectorAll<HTMLButtonElement>('[data-tab-screen] button, [data-tab-bar] button, [data-sheet-layer] button:not([data-mr-catalog-row])').forEach((button) => {
        button.disabled = true;
      });
    }
  };

  /** The earphone guide and the notices sheets show over an inert Settings (redesign §4 R1-5 S11). */
  const applySettingsSheetState = (focusedControl: string | null = null) => {
    for (const sheet of SETTINGS_SHEETS) {
      const layer = root.querySelector<HTMLElement>(`[data-sheet-layer="${sheet}"]`);
      if (layer) {
        layer.hidden = settingsSheet !== sheet;
      }
    }
    for (const behind of root.querySelectorAll('.notebook-header, .settings-page')) {
      behind.toggleAttribute('inert', settingsSheet !== null);
    }
    // A redraw replaces the open sheet's controls: focus stays in the sheet, on the control that had it where it can.
    const opened = settingsSheet ? root.querySelector<HTMLElement>(`[data-sheet="${settingsSheet}"]`) : null;
    if (opened && !opened.contains(root.ownerDocument.activeElement)) {
      const control = focusedControl ? opened.querySelector<HTMLElement>(`[data-sheet-control="${focusedControl}"]`) : null;
      (control ?? sheetFocusables(opened)[0])?.focus();
    }
  };

  const openSettingsSheet = (sheet: SettingsSheet) => {
    settingsSheet = sheet;
    render();
    const opened = root.querySelector<HTMLElement>(`[data-sheet="${sheet}"]`);
    if (opened) {
      sheetFocusables(opened)[0]?.focus();
    }
  };

  /** Closes the open Settings sheet and gives focus back to the control that opened it. */
  const closeSettingsSheet = () => {
    const closed = settingsSheet;
    settingsSheet = null;
    render();
    const opener = closed === 'notices' ? '[data-third-party-notices]' : closed === 'language' ? '[data-action="open-language-sheet"]' : '[data-action="open-earphone-guide"]';
    root.querySelector<HTMLElement>(opener)?.focus();
  };

  /** Reads the notices file unless it was read in this run or a read runs; the sheet shows each step. */
  const readThirdPartyNotices = () => {
    if (noticesText !== null || noticesReading === 'loading') {
      return;
    }
    noticesReading = 'loading';
    const read = options.loadThirdPartyNotices ? options.loadThirdPartyNotices() : Promise.resolve(null);
    void read.catch((error: unknown) => {
      console.warn('Vocal Drill: the open-source notices could not be read', error);
      return null;
    }).then((text) => {
      noticesText = text;
      noticesReading = text === null ? 'failed' : null;
      if (view === 'settings') {
        render();
      }
    });
  };

  /** Whether a song's record mode is on (redesign §6 R3-1 record mode amendment). */
  const recordModeOn = () => recordingState === 'on' || recordingState === 'take-recording';
  /**
   * The status line of the record mode, or '' while it is off (redesign §6 R3-1 record mode amendment): "recording" while a
   * take records, "the next repeat is recorded" while the practice plays without one, and "play records from A" while
   * it stands still.
   */
  const recordModeLine = (): string => {
    if (recordingState === 'take-recording') {
      return practiceRuntimeMessage(locale, 'take-recording', { video: recordsVideo() });
    }
    if (recordingState !== 'on') {
      return '';
    }
    return practiceRuntimeMessage(locale, playbackState === 'playing' ? 'take-armed' : 'record-on-idle', { video: recordsVideo() });
  };
  /** The "recording" line wears the blinking record dot; any other text on the practice status line does not. */
  const markRecordingLine = () => {
    const line = root.querySelector<HTMLElement>(STATUS_LINE_SELECTORS.practice ?? '');
    if (!line) {
      return;
    }
    const recordingLine = view === 'practice' && statusMessage === null && recordingState === 'take-recording'
      && line.textContent === recordModeLine();
    line.toggleAttribute('data-recording-line', recordingLine);
  };
  /** Shows a message on the status line of the current view when it is one of the given views. */
  const showViewMessage = (views: readonly View[] | null, message: string, recoveryListStale = false) => {
    if ((views && !views.includes(view)) || !STATUS_LINE_SELECTORS[view]) {
      return;
    }
    // A practice line left without a message says what the record mode does. The record line is kept out of
    // statusMessage: it follows the mode, in the language shown.
    const recordLine = message === '' && view === 'practice' ? recordModeLine() : '';
    const text = message || recordLine;
    statusMessage = text && recordLine === '' ? { view, text, recoveryListStale } : null;
    writeStatusLine(root, view, text);
    markRecordingLine();
  };
  // Home, My songs and onboarding ③, where a song is added and the warm-up started (redesign §4 R1-4, R1-5).
  const setMessage = (message: string) => showViewMessage(['home', 'my-songs', 'history', 'onboarding'], message);
  const setPracticeMessage = (message: string, notice = false) => {
    if (notice && message && recordModeOn()) {
      heldProgressNotice = message;
      return;
    }
    if (notice && message) {
      practiceNoticeTexts.add(message);
    }
    showViewMessage(['practice'], message);
  };
  const setSettingsMessage = (message: string) => showViewMessage(['settings'], message);
  // A saved recording opens from Settings or, as a take, from My songs; its failure is said where it was opened.
  const setRecordingListMessage = (message: string) => showViewMessage(['settings', 'my-songs', 'history'], message);
  const setResultMessage = (message: string) => showViewMessage(['result-audio', 'result-video', 'take-review'], localizeAppCopy(locale, message));
  const showCurrentViewMessage = (message: string) => showViewMessage(null, message);
  // A discard succeeded but the recovery list did not reload; a later successful load clears this.
  const showRecoveryListStale = () => showViewMessage(['home'], uiFeedbackMessage(locale, 'recording-discard-list-stale'), true);
  // The student starts another action: the message of the previous one no longer applies.
  const clearViewMessage = () => showViewMessage(null, '');

  // The store has no locale, so a recording it no longer holds is told apart by the error's kind.
  const recordingDeletionFailureMessage = (error: unknown, hasVideo: boolean) => (isRecordingNotFoundError(error)
    ? uiFeedbackMessage(locale, 'recording-delete-missing')
    : messageFromError(error, hasVideo ? settingsDataCopy(locale).recordingVideoDeleteFailed : settingsDataCopy(locale).recordingDeleteFailed, locale));

  /**
   * Says in the ad choice sheet that its choice was not saved, and the sheet keeps asking (redesign §4 R1-5 S12), or
   * that the practice visit saved as the sheet opened was not; the Home line behind the sheet would be hidden (R1-6).
   */
  const showAdChoiceFailure = (failure: UiFeedbackMessageKey) => {
    adChoiceFailure = failure;
    const line = root.querySelector<HTMLElement>('[data-ad-choice-message]');
    if (line) {
      line.textContent = uiFeedbackMessage(locale, failure);
    }
  };

  const showSettingsSaveFailure = (field: SettingsField) => {
    if ((field === 'adConsent' || field === 'practiceVisited') && adChoiceShown()) {
      showAdChoiceFailure(SETTINGS_SAVE_FAILURE_KEYS[field]);
      return;
    }
    const message = uiFeedbackMessage(locale, SETTINGS_SAVE_FAILURE_KEYS[field]);
    // The message line of Settings is behind an open sheet, inert: the sheet closes so the message can be read.
    if (view === 'settings' && settingsSheet !== null) {
      closeSettingsSheet();
    }
    // The finished onboarding may have opened Practice: Practice says it on its failure line (redesign §4 R1-5).
    if (view === 'practice' && (field === 'onboardingCompleted' || field === 'practiceVisited')) {
      showPracticeFailure(message);
      return;
    }
    showCurrentViewMessage(message);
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
      referencePitches: showReference ? practiceTemplate.referencePitches ?? [] : [],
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
  // The range sheet's footer stays over the end of its body (redesign §4 R1-6): the body's end scroll padding follows
  // its height, so a control the keyboard or the app focuses is scrolled above the footer, not under it. It is measured
  // before the app gives a control the focus and again whenever the footer changes size; a footer that appeared or grew
  // over the control that has the focus scrolls that control back above it.
  const fitRangeSheetScrollPadding = () => {
    const footer = root.querySelector<HTMLElement>('[data-range-sheet-footer]');
    const body = footer?.parentElement;
    if (!footer || !body) {
      return;
    }
    const footerBox = footer.getBoundingClientRect();
    body.style.setProperty('--range-sheet-footer-size', `${footerBox.height}px`);
    const focused = root.ownerDocument.activeElement;
    if (footerBox.height > 0 && focused instanceof HTMLElement && body.contains(focused) && !footer.contains(focused)
      && focused.getBoundingClientRect().bottom > footerBox.top) {
      focused.scrollIntoView({ block: 'nearest' });
    }
  };
  const rangeSheetFooterObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(fitRangeSheetScrollPadding) : null;
  const observeRangeSheetFooter = () => {
    rangeSheetFooterObserver?.disconnect();
    const footer = root.querySelector<HTMLElement>('[data-range-sheet-footer]');
    if (footer) {
      rangeSheetFooterObserver?.observe(footer);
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
    return firstReferenceMidiFrom(practiceTemplate.referencePitches ?? [], startSec, endSec, practiceTemplate.semitoneShift);
  };

  // The take result (redesign §6 R3-2): the S5 sheet over Practice, with the audio of the take and the spot it plays from.
  // The button that makes a take the guide reference of its section (redesign §6 R3-5), in the result and in the comparison.
  const takeGuide = createTakeGuideController({
    save: (templateId, section, guide, confirmed) => new Promise((resolve) => {
      if (!options.onSaveTakeGuide) {
        throw new Error('No writer for the guide reference of a take.');
      }
      resolve(options.onSaveTakeGuide(templateId, section, guide, confirmed));
    }),
    onChange: (surface) => drawGuide(surface)
  });
  const takeReview = createTakeReviewController({
    createAudio: (url) => (options.createReviewAudio ? options.createReviewAudio(url) : new Audio(url)),
    createObjectUrl: playableObjectUrl,
    revokeObjectUrl: (url) => URL.revokeObjectURL(url),
    requestFrame: (callback) => window.requestAnimationFrame(callback),
    cancelFrame: (id) => window.cancelAnimationFrame(id),
    onChange: () => drawTakeReviewSheet(),
    onPlayhead: (sourceSec) => moveReviewPlayhead(sourceSec),
    onClosed: () => {
      takeGuide.end('review');
      endTakeShare();
    }
  });
  // The comparison of two takes of one section (redesign §6 R3-3, S6): a full-screen layer over Practice or over the
  // full screen result of a past take, with the audio of each take read only when it is played.
  const takeCompare = createTakeCompareController({
    createAudio: (url) => (options.createReviewAudio ? options.createReviewAudio(url) : new Audio(url)),
    createObjectUrl: playableObjectUrl,
    revokeObjectUrl: (url) => URL.revokeObjectURL(url),
    requestFrame: (callback) => window.requestAnimationFrame(callback),
    cancelFrame: (id) => window.cancelAnimationFrame(id),
    onChange: () => drawTakeCompare(),
    onPlayhead: (sourceSec) => moveComparePlayhead(sourceSec),
    onClosed: () => takeGuide.end('compare'),
    readTakeAudio: (recordingId) => new Promise<LocalRecording | null>((resolve) => {
      if (!options.onOpenSavedRecording) {
        throw new Error('No reader for saved recordings.');
      }
      resolve(options.onOpenSavedRecording(recordingId));
    })
  });

  const takeCompareNow = (): string => {
    const model = takeCompare.isOpen ? takeCompare.model(locale, noteNotation) : null;
    return model ? takeCompareLayerMarkup({ ...model, guide: takeGuide.view('compare') }, localizeAppCopy(locale, S.resultPreviewUnavailable)) : '';
  };

  /** Draws the layer again from the state as it is now, keeping its scroll position and the focused control. */
  const drawTakeCompare = () => {
    const layer = root.querySelector<HTMLElement>('[data-compare-layer]');
    const markup = takeCompareNow();
    if (!layer || markup === '') {
      return;
    }
    const scrollTop = layer.querySelector('.compare-body')?.scrollTop ?? 0;
    const focused = layer.querySelector<HTMLElement>(':focus');
    const focusSelector = focused?.dataset.action
      ? `[data-action="${focused.dataset.action}"]${focused.dataset.listen ? `[data-listen="${focused.dataset.listen}"]` : ''}${focused.dataset.takeId ? `[data-take-id="${focused.dataset.takeId}"]` : ''}`
      : null;
    layer.insertAdjacentHTML('beforebegin', markup);
    layer.remove();
    const body = root.querySelector('[data-compare-layer] .compare-body');
    if (body) {
      body.scrollTop = scrollTop;
    }
    if (focusSelector) {
      root.querySelector<HTMLElement>(`[data-compare-layer] ${focusSelector}`)?.focus();
    }
  };

  /** Moves the play position line and its time label without drawing the layer again. */
  const moveComparePlayhead = (sourceSec: number) => {
    const graph = root.querySelector<SVGElement>('[data-compare-graph]');
    const line = graph?.querySelector('[data-compare-playhead]');
    const label = root.querySelector('[data-compare-position]');
    if (!graph || !line) {
      return;
    }
    const { graphStartSec, graphEndSec, graphLeft, graphWidth } = graph.dataset;
    const fraction = (sourceSec - Number(graphStartSec)) / Math.max(1e-9, Number(graphEndSec) - Number(graphStartSec));
    const x = (Number(graphLeft) + Math.min(1, Math.max(0, fraction)) * Number(graphWidth)).toFixed(1);
    line.setAttribute('x1', x);
    line.setAttribute('x2', x);
    if (label) {
      label.textContent = takeCompareCopy(locale).position(formatReviewTime(Math.max(0, sourceSec - Number(graphStartSec))));
    }
  };

  /** The screen under the layer takes no press and no focus while the layer is open. */
  let compareInertApplied = false;
  const applyCompareState = () => {
    // A render with the comparison closed and nothing marked has nothing to undo (and a long take's page is large).
    if (!takeCompare.isOpen && !compareInertApplied) {
      return;
    }
    compareInertApplied = takeCompare.isOpen;
    const shell = root.querySelector<HTMLElement>('.app-shell');
    if (!shell) {
      return;
    }
    for (let child = shell.firstElementChild; child; child = child.nextElementSibling) {
      if (!(child instanceof HTMLElement) || child.hasAttribute('data-compare-layer')) {
        continue;
      }
      if (takeCompare.isOpen) {
        child.setAttribute('inert', '');
        child.dataset.compareInert = '';
      } else if (child.dataset.compareInert !== undefined) {
        child.removeAttribute('inert');
        delete child.dataset.compareInert;
      }
    }
    if (youtubeHost) {
      placeYouTubePlayer();
    }
  };

  /**
   * Opens the comparison from the sheet over Practice or from the full screen result: the sheet closes without opening
   * a waiting result, practice pauses as if the pause button was pressed, and the audio of the take stops.
   */
  const openTakeCompare = () => {
    const reviewed = takeReview.current;
    if (!reviewed || reviewed.songTakes === null || takeCompare.isOpen || (view !== 'practice' && view !== 'take-review')) {
      return;
    }
    const songName = view === 'practice' ? practiceTemplate.name : reviewScreen?.songName ?? '';
    const songThereForCompare = view === 'practice' || reviewScreen?.actions === true;
    if (!takeCompare.open({ recording: reviewed.recording, songTakes: reviewed.songTakes, songName, sections: reviewed.sections })) {
      return;
    }
    // A video being made leaves with the surface it was started on, without a word.
    cancelTakeShare();
    // A question over the result is closed, not answered, by the comparison that opens over it (redesign §6 R3-5).
    takeGuide.cancel('review');
    takeGuide.begin('compare', songThereForCompare ? reviewed.input : null, reviewed.review);
    takeReview.stop();
    if (view === 'practice') {
      openSheet = null;
      takeReview.close();
      root.querySelector('[data-sheet-layer="take-review"]')?.remove();
      if (playbackState === 'playing') {
        pressTransportPlay();
      }
    }
    root.querySelector('.app-shell')?.insertAdjacentHTML('beforeend', takeCompareNow());
    reportOverlayState();
    applySheetState();
    applyCompareState();
    root.querySelector<HTMLElement>('[data-compare-layer] [data-action="close-compare"]')?.focus();
  };

  /** Closes the comparison: Practice or the full screen result shows as it was left, and a result that waited comes up. */
  const closeTakeCompare = () => {
    if (!takeCompare.isOpen) {
      return;
    }
    takeCompare.close();
    root.querySelector('[data-compare-layer]')?.remove();
    reportOverlayState();
    applySheetState();
    applyCompareState();
    root.querySelector<HTMLElement>('[data-action="toggle-playback"], [data-action="review-compare"]')?.focus();
    flushPendingTakeReview();
  };

  /** The presses inside the comparison layer; a press outside it is ignored while it is open, also without inert support. */
  const takeCompareAction = (action: string, target: HTMLElement): boolean => {
    if (action === 'review-compare') {
      openTakeCompare();
      return true;
    }
    if (!takeCompare.isOpen) {
      return false;
    }
    if (!target.closest('[data-compare-layer]')) {
      return true;
    }
    switch (action) {
      case 'close-compare':
        closeTakeCompare();
        return true;
      case 'compare-pick-then':
        takeCompare.setPicking(!takeCompare.model(locale, noteNotation)?.picking);
        return true;
      case 'compare-choose':
        takeCompare.pickThen(target.closest<HTMLElement>('[data-take-id]')?.dataset.takeId ?? '');
        return true;
      case 'compare-listen': {
        const listen = target.closest<HTMLElement>('[data-listen]')?.dataset.listen;
        if (listen === 'now' || listen === 'then' || listen === 'alternate') {
          takeCompare.setListen(listen);
        }
        return true;
      }
      case 'compare-restart':
        takeCompare.restart();
        return true;
      case 'compare-toggle-play':
        takeCompare.togglePlay();
        return true;
      case 'compare-toggle-repeat':
        takeCompare.toggleRepeat();
        return true;
      case 'review-use-as-guide':
        takeGuide.press('compare');
        return true;
      case 'confirm-guide-replace':
        takeGuide.confirm('compare');
        return true;
      case 'cancel-guide-replace':
        takeGuide.cancel('compare');
        return true;
      default:
        return false;
    }
  };

  /** A tap on the graph moves the play position to the song time under the finger. */
  const seekCompareGraph = (event: Event): boolean => {
    const graph = (event.target as Element).closest<SVGSVGElement>('[data-compare-graph]');
    if (!graph || !takeCompare.isOpen) {
      return false;
    }
    const { graphStartSec, graphEndSec, graphLeft, graphWidth } = graph.dataset;
    const box = graph.getBoundingClientRect();
    const viewWidth = graph.viewBox.baseVal.width || box.width;
    const x = box.width > 0 ? ((event as MouseEvent).clientX - box.left) / box.width * viewWidth : 0;
    const fraction = Math.min(1, Math.max(0, (x - Number(graphLeft)) / Math.max(1e-9, Number(graphWidth))));
    takeCompare.seek(Number(graphStartSec) + fraction * (Number(graphEndSec) - Number(graphStartSec)));
    return true;
  };

  // A result that came while a sheet or dialog was open: shown once they are closed, only the latest.
  let pendingTakeReview: { recording: LocalRecording; songTakes: readonly ReviewTake[] | null } | null = null;

  // The past take shown full screen: the song it was sung on, when that song is still there, for the buttons that open it.
  let reviewScreen: { songSec: number | null; actions: boolean; songName: string } | null = null;
  // Sing again from the full screen: the first-recording question comes once the song's Practice has its microphone,
  // and after it is answered the record mode is turned on and the practice played (redesign §6 R3-1 record mode amendment).
  let singAgainStage: 'waiting-for-microphone' | 'asked' | null = null;

  // The share of a take as a video (redesign share revision, take video). One video is made at a time, in the whole app.
  let takeShare: TakeShareSession | null = null;
  // True from a press until its video is made, failed or stopped: the renderer of a stopped video may still be winding down.
  let takeMaking = false;
  let takeShareStatus: { recordingId: string; status: 'saved' | 'failed' } | null = null;

  /** What the sheet and the result show now, with the state of their guide and share buttons (redesign §6 R3-5). */
  const reviewModel = (actions: boolean) => {
    const model = takeReview.model(locale, noteNotation, actions);
    return model ? { ...model, guide: takeGuide.view('review'), share: takeShareViewNow() } : null;
  };

  const takeReviewScreenNow = (): string => {
    const model = view === 'take-review' ? reviewModel(reviewScreen?.actions ?? false) : null;
    return model ? takeReviewScreenMarkup(model) : '';
  };

  const takeReviewSheetNow = (): string => {
    const model = view === 'practice' ? reviewModel(true) : null;
    return model ? takeReviewSheetMarkup(model) : '';
  };

  /**
   * The two lines of a section take's card background: the song's name, and the section's name or its A–B times as the result
   * shows them. A deleted song gives no lines, and a section that is the whole song gives no second line.
   */
  const sectionTakeLines = (songName: string, songSec: number | null, section: { startSec: number; endSec: number }, sectionName: string | null) => {
    if (songName === '') {
      return { title: '', subtitle: null };
    }
    const wholeSong = songSec !== null && songSec > 0 && section.startSec <= 0.05 && section.endSec >= songSec - 0.5;
    const subtitle = wholeSong ? null : sectionName ?? `${formatReviewTime(section.startSec)}–${formatReviewTime(section.endSec)}`;
    return { title: songName, subtitle };
  };

  /** The title of a take on a result page: the name of its song or warm-up when it is known, else the free-singing title. */
  const resultTakeTitle = (taken: LocalRecording): string => {
    const free = takeShareCopy(locale).freeSingingTitle;
    if (taken.templateId === null) {
      return free;
    }
    if (taken.templateId === BUILTIN_WARMUP_ID) {
      return builtinWarmupName(locale);
    }
    const name = templates.find((listed) => listed.id === taken.templateId)?.name ?? (practiceTemplate.id === taken.templateId ? practiceTemplate.name : '');
    return name === '' ? free : name;
  };

  /** The take the surface on screen can share, or null where there is no share button: unfinished and recovered takes have none. */
  const takeShareTarget = (): TakeShareTarget | null => {
    if (!options.onShareTake) {
      return null;
    }
    const reviewed = takeReview.current;
    const sectionName = () => takeReview.model(locale, noteNotation, false)?.sectionName ?? null;
    if (view === 'practice' && openSheet === 'take-review' && reviewed?.recording.isFinal) {
      return { recording: reviewed.recording, ...sectionTakeLines(practiceTitleOf(practiceTemplate, locale), practiceTemplate.sourceDurationSec ?? null, reviewed.section, sectionName()) };
    }
    if (!recording?.isFinal) {
      return null;
    }
    if (view === 'take-review' && reviewed) {
      return { recording: reviewed.recording, ...sectionTakeLines(reviewScreen?.songName ?? '', reviewScreen?.songSec ?? null, reviewed.section, sectionName()) };
    }
    if (view === 'result-audio' || view === 'result-video') {
      return { recording: recording.localRecording, title: resultTakeTitle(recording.localRecording), subtitle: null };
    }
    return null;
  };

  const takeShareViewOf = (target: TakeShareTarget): TakeShareView => {
    const id = target.recording.id;
    const session = takeShare?.recordingId === id ? takeShare : null;
    return {
      phase: session?.phase ?? 'idle',
      percent: session?.percent ?? 0,
      status: takeShareStatus?.recordingId === id ? takeShareStatus.status : 'none',
      firstMinuteOnly: target.recording.durationMs > TAKE_VIDEO_MAX_MS
    };
  };

  const takeShareViewNow = (): TakeShareView | null => {
    const target = takeShareTarget();
    return target ? takeShareViewOf(target) : null;
  };

  /** The share block of a result page; the sheet and the past take screen have theirs in their own markup. */
  const takeSharePageNow = (): string => {
    const shown = view === 'result-audio' || view === 'result-video' ? takeShareViewNow() : null;
    return shown ? takeShareMarkup(locale, shown) : '';
  };

  /** Moves the share block on screen to the state in place: a result page's video is never drawn again for a percent. */
  const patchTakeShareNow = () => {
    const shown = takeShareViewNow();
    if (shown) {
      patchTakeShare(root, locale, shown);
    }
  };

  /** Stops the video being made or shared and forgets its line, without a word. The renderer's abort ends its work. */
  const endTakeShare = () => {
    const session = takeShare;
    takeShare = null;
    takeShareStatus = null;
    session?.abort.abort();
  };

  const releaseTakeMaking = () => {
    if (takeMaking) {
      takeMaking = false;
      options.onTakeShareMaking?.(false);
    }
  };

  const isAbortError = (error: unknown): boolean => typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'AbortError';

  /** A share that ended: its line (none after a cancel, an abort or a share), and the button back to idle. Nothing for a share that was left. */
  const settleTakeShare = (session: TakeShareSession, status: 'none' | 'saved' | 'failed') => {
    if (takeShare !== session) {
      return;
    }
    takeShare = null;
    takeShareStatus = status === 'none' ? null : { recordingId: session.recordingId, status };
    patchTakeShareNow();
  };

  const handTakeToShare = (session: TakeShareSession, request: ShareRequest) => {
    session.phase = 'sharing';
    patchTakeShareNow();
    const sharing = new Promise<ShareOutcome>((resolve) => {
      if (!options.onShareTake) {
        throw new Error('No share for a take.');
      }
      resolve(options.onShareTake(request, session.abort.signal));
    });
    sharing.then(
      (outcome) => settleTakeShare(session, outcome === 'downloaded' ? 'saved' : 'none'),
      (error: unknown) => settleTakeShare(session, isAbortError(error) ? 'none' : 'failed')
    );
  };

  /** The press of the share button of a take: makes its video, then hands it to the share port. A press while one is made does nothing. */
  const pressTakeShare = () => {
    if (takeShare !== null || takeMaking) {
      return;
    }
    const target = takeShareTarget();
    if (target === null) {
      return;
    }
    const session: TakeShareSession = { recordingId: target.recording.id, abort: new AbortController(), phase: 'making', percent: 0 };
    takeShare = session;
    takeShareStatus = null;
    takeMaking = true;
    options.onTakeShareMaking?.(true);
    // The take of this surface stops sounding: the video is made from its recording, in real time.
    takeReview.stop();
    for (const media of root.querySelectorAll<HTMLMediaElement>('[data-local-media]')) {
      if (!media.paused) {
        media.pause();
      }
    }
    patchTakeShareNow();
    const made = new Promise<ShareRequest>((resolve) => {
      if (!options.onPrepareTakeShare) {
        throw new Error('No maker for the video of a take.');
      }
      resolve(options.onPrepareTakeShare(
        { recording: target.recording, title: target.title, subtitle: target.subtitle, locale },
        {
          signal: session.abort.signal,
          onProgress: (percent) => {
            if (takeShare === session && session.phase === 'making') {
              session.percent = percent;
              patchTakeShareNow();
            }
          }
        }
      ));
    });
    made.then(
      (request) => {
        releaseTakeMaking();
        if (takeShare === session) {
          handTakeToShare(session, request);
        }
      },
      (error: unknown) => {
        releaseTakeMaking();
        settleTakeShare(session, isAbortError(error) ? 'none' : 'failed');
      }
    );
  };

  const cancelTakeShare = () => {
    endTakeShare();
    patchTakeShareNow();
  };

  /** Draws the sheet again from the state as it is now, keeping its scroll position and the focused control. */
  const drawTakeReviewSheet = () => {
    if (view === 'take-review') {
      drawTakeReviewScreen();
      return;
    }
    const layer = root.querySelector<HTMLElement>('[data-sheet-layer="take-review"]');
    const sheet = view === 'practice' ? reviewModel(true) : null;
    if (!layer || !sheet) {
      return;
    }
    const scrollTop = layer.querySelector('.sheet-body')?.scrollTop ?? 0;
    const focused = layer.querySelector<HTMLElement>(':focus');
    const focusSelector = focused?.dataset.spotIndex !== undefined
      ? `[data-review-spot][data-spot-index="${focused.dataset.spotIndex}"]`
      : focused?.dataset.action ? `[data-action="${focused.dataset.action}"]` : focused?.matches('summary') ? 'summary' : null;
    layer.insertAdjacentHTML('beforebegin', takeReviewSheetMarkup(sheet));
    layer.remove();
    applySheetState();
    const body = root.querySelector('[data-sheet="take-review"] .sheet-body');
    if (body) {
      body.scrollTop = scrollTop;
    }
    if (focusSelector) {
      root.querySelector<HTMLElement>(`[data-sheet="take-review"] ${focusSelector}`)?.focus();
    }
  };

  /** Draws the full screen result again, keeping the focused control. */
  const drawTakeReviewScreen = () => {
    const holder = root.querySelector<HTMLElement>('[data-take-review-screen]');
    const markup = takeReviewScreenNow();
    if (!holder || markup === '') {
      return;
    }
    const focused = holder.querySelector<HTMLElement>(':focus');
    const focusSelector = focused?.dataset.spotIndex !== undefined
      ? `[data-review-spot][data-spot-index="${focused.dataset.spotIndex}"]`
      : focused?.dataset.action ? `[data-action="${focused.dataset.action}"]` : focused?.matches('summary') ? 'summary' : null;
    holder.innerHTML = markup;
    if (focusSelector) {
      holder.querySelector<HTMLElement>(focusSelector)?.focus();
    }
  };

  /** Moves the playhead line of the graph to a song time, or hides it (null), without drawing the sheet again. */
  const moveReviewPlayhead = (sourceSec: number | null) => {
    const graph = root.querySelector<SVGElement>('[data-review-graph]');
    const line = graph?.querySelector('[data-review-playhead]');
    if (!graph || !line) {
      return;
    }
    if (sourceSec === null) {
      line.setAttribute('hidden', '');
      return;
    }
    const { graphStartSec, graphEndSec, graphLeft, graphWidth } = graph.dataset;
    const fraction = (sourceSec - Number(graphStartSec)) / Math.max(1e-9, Number(graphEndSec) - Number(graphStartSec));
    const x = (Number(graphLeft) + Math.min(1, Math.max(0, fraction)) * Number(graphWidth)).toFixed(1);
    line.setAttribute('x1', x);
    line.setAttribute('x2', x);
    line.removeAttribute('hidden');
  };

  /**
   * Draws the surface of a guide button again after its state changed, and puts the focus where the student is: on the
   * question while it asks, on the button after it closed, on the saved line in place of the button.
   */
  const drawGuide = (surface: GuideSurface) => {
    const phase = takeGuide.view(surface)?.phase;
    if (surface === 'compare') {
      drawTakeCompare();
    } else {
      drawTakeReviewSheet();
    }
    const scope = surface === 'compare' ? '[data-compare-layer]' : view === 'take-review' ? '[data-take-review-screen]' : '[data-sheet="take-review"]';
    const focusSelector = phase === 'confirm' ? '[data-action="cancel-guide-replace"]' : phase === 'saved' ? '[data-guide-saved]' : '[data-guide-button]';
    if (phase !== 'saving') {
      root.querySelector<HTMLElement>(`${scope} ${focusSelector}`)?.focus();
    }
    reportOverlayState();
  };

  /** Starts the guide button of the result that was just opened; it shows only while the song of the take is there. */
  const beginReviewGuide = (songThere: boolean) => {
    const reviewed = takeReview.current;
    takeGuide.begin('review', songThere ? reviewed?.input ?? null : null, reviewed?.review ?? null);
  };

  const openTakeReviewSheet = (input: { recording: LocalRecording; songTakes: readonly ReviewTake[] | null }) => {
    if (!takeReview.open({ ...input, sections: practiceSections })) {
      return;
    }
    beginReviewGuide(true);
    openSheet = 'take-review';
    render();
    const sheet = root.querySelector<HTMLElement>('[data-sheet="take-review"]');
    if (sheet) {
      sheetFocusables(sheet)[0]?.focus();
    }
  };

  /** Opens the result that waited for a sheet or dialog, when none is open any more and Practice is still shown. */
  const flushPendingTakeReview = () => {
    const pending = pendingTakeReview;
    if (!pending || view !== 'practice' || openSheet !== null || recordingPreflightVisible || takeCompare.isOpen) {
      return;
    }
    pendingTakeReview = null;
    openTakeReviewSheet(pending);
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
    // A YouTube song's player is out of reach under the sheet too.
    placeYouTubePlayer();
    if (!openSheet || !focusedControl) {
      return;
    }
    const control = root.querySelector<HTMLElement>(`[data-sheet="${openSheet}"] [data-sheet-control="${focusedControl}"]`);
    // A re-render made a new range sheet body: it takes the footer's height before the focus scrolls in it.
    fitRangeSheetScrollPadding();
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
    reportOverlayState();
    refreshKeyChip();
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
    guideRelease = 'idle';
    if (closing === 'take-review') {
      takeReview.close();
    }
    const leavesList = closing === 'add-song' && catalogScreen === 'list';
    if (closing === 'add-song') {
      catalogScreen = 'link';
      catalogQuery = '';
    }
    if (leavesList) {
      drawPracticeAddSongSheet();
    }
    if (closing === 'take-review') {
      root.querySelector('[data-sheet-layer="take-review"]')?.remove();
    }
    reportOverlayState();
    applySheetState();
    const opener = closing === 'range' ? 'open-range-sheet' : closing === 'add-song' ? 'open-add-song-sheet' : closing === 'take-review' ? 'toggle-playback' : 'open-practice-settings';
    root.querySelector<HTMLElement>(`[data-action="${opener}"]`)?.focus();
    flushPendingTakeReview();
    return true;
  };

  // Clears the live curve and latest note so the empty state shows until the
  // next frame. Entering Practice, a replay and a microphone retry clear it, so
  // the octave notice and the verdict restart whenever the pitch monitor starts again.
  const clearLivePitch = () => {
    pitchHistory.splice(0);
    octaveNotices.reset();
    latestOctaveNotice = null;
    liveVerdicts.reset();
    liveNotes.reset();
    liveDisplay = null;
    lastVoicedDisplay = null;
  };

  /** Writes a judged frame through the note hold: an unvoiced frame in a short gap shows the last voiced one. */
  const showLiveFrame = (pitch: TimestampedLivePitchView, judgement: LiveDisplay['judgement']) => {
    const held = liveNotes.observe(pitch.timestampMs, pitch.voiced ? pitch.note : null);
    if (pitch.voiced) {
      lastVoicedDisplay = { pitch, judgement };
    }
    liveDisplay = held.holding && lastVoicedDisplay ? { ...lastVoicedDisplay, note: held.note } : { pitch, judgement, note: held.note };
    updateLivePitch(root, liveDisplay.pitch, locale, liveDisplay.judgement, noteNotation, liveDisplay.note);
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
    // Practice that starts to play under the comparison does not play over its audio (redesign §6 R3-3, detail decision 3).
    if (state === 'playing') {
      takeCompare.stop();
    }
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
    // The record line says what a press of play does now; a message on the line stays until it is replaced.
    if (view === 'practice' && recordModeOn() && statusMessage === null) {
      showViewMessage(['practice'], '');
    }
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
    if (singAgainStage === 'waiting-for-microphone') {
      recordingPreflightVisible = state === 'ready';
      singAgainStage = state === 'ready' ? 'asked' : null;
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
        savedRecordingsFailed = false;
        if (view === 'settings') {
          render();
        }
      })
      .catch((error: unknown) => {
        savedRecordingsFailed = true;
        if (view === 'settings') {
          render();
          setSettingsMessage(messageFromError(error, settingsDataCopy(locale).recordingsLoadFailed, locale));
        }
      });
  };

  /**
   * Begins a view intent for a template open or start; the loader
   * operation it calls in the same tick supersedes any pending one itself.
   * Returns whether the intent is still the latest.
   */
  const beginTemplateLoadIntent = (): (() => boolean) => {
    viewIntent += 1;
    const intent = viewIntent;
    return () => intent === viewIntent;
  };

  /** Begins any other view intent; the student leaves a pending template open or start behind. */
  const beginViewIntent = (): (() => boolean) => {
    options.onCancelPendingTemplateLoad?.();
    return beginTemplateLoadIntent();
  };

  /** An open in flight is over: a share that waited for it is handled once the app is free (redesign §7 R2-2). */
  const endViewOpening = (isLatest: () => boolean) => {
    if (viewOpening === isLatest) {
      viewOpening = null;
    }
    scheduleShareProcessing();
  };

  /** A share waits while the open of a view runs for the latest view intent (redesign §7 R2-2). */
  const trackViewOpening = (isLatest: () => boolean, opening: Promise<unknown>) => {
    viewOpening = isLatest;
    void opening.finally(() => endViewOpening(isLatest));
  };

  /** The run state of the template entering Practice: no pass, pitch, rest or playhead of an earlier run. */
  const resetPracticeRun = () => {
    resetPracticePitchState();
    currentPracticePass = 1;
    activePracticeTotalPasses = null;
    hasStartedPracticeRun = false;
    practiceTempoPercent = clampTempoPercent(Math.round((practiceTemplate.tempoRate ?? 1) * 100));
    activeReferenceTempoRate = practiceTempoPercent / 100;
    activeRangeEndSec = null;
    playheadSourceSec = null;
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
    // The question before a release belongs to the sheet it was asked in (redesign §6 R3-5).
    guideRelease = 'idle';
    // A result sheet and the result waiting behind a sheet belong to the Practice page they came to; its audio stops.
    // The full screen result of a past take opens its take before it is shown.
    takeCompare.close();
    // The video of a take belongs to the surface it was started on.
    endTakeShare();
    if (nextView !== 'range-test') {
      rangeTest.close();
    }
    // The program stops its sound and its microphone before any other view shows (redesign §6 R4).
    if (nextView !== 'warmup-program') {
      warmupProgram.close();
    }
    if (nextView !== 'take-review') {
      takeReview.close();
    }
    if (nextView !== 'practice') {
      singAgainStage = null;
    }
    pendingTakeReview = null;
    // The add-song sheet belongs to the page it was opened on; a song name typed in My songs is still saved.
    addSongSheetOpen = false;
    addSongSheetOpening += 1;
    addSongMessage = '';
    youtubeLinkDraft = '';
    youtubeLinkMessage = '';
    copiedVideoId = null;
    copiedTextAvailable = false;
    copiedTextReading = false;
    catalogScreen = 'link';
    catalogQuery = '';
    // The earphone guide and the notices sheets belong to the Settings page they were opened on.
    settingsSheet = null;
    const leftRename = view === 'my-songs' && nextView !== 'my-songs' ? renaming : null;
    renaming = null;
    practiceLeavePending = false;
    shareLeaveAttempts = 0;
    linkSheetAfterAdChoice = false;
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
    if (isResultView(view) && !isResultView(nextView)) {
      // Leaving a result view releases its recording (truthfulness 6).
      releaseRecording();
    }
    if (nextView === 'practice' && view !== 'practice') {
      resetPracticeRun();
      practiceMicrophoneState = 'idle';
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
    // The first time Practice is left the Android ad choice sheet may ask on Home, also after a restart (S12).
    const firstPracticeLeave = leavesPractice && platform === 'android' && !practiceVisited;
    if (firstPracticeLeave) {
      practiceVisited = true;
    }
    if (leftRename) {
      commitRename(leftRename, leftRename.draft);
    }
    if (nextView === 'history' && changesView) {
      // The list of an earlier visit is not shown while the new read runs (redesign §6 R3-3, detail decision 4).
      historyRecords = null;
      historyPages = 1;
    }
    render();
    if (firstPracticeLeave) {
      persistSetting('practiceVisited', () => options.onPracticeVisited?.());
    }
    if (changesView) {
      options.onViewChange?.(view);
    }
    if (nextView === 'my-songs' && changesView) {
      // Entering My songs reads the takes again, so a take recorded meanwhile is listed (redesign §4 R1-4).
      refreshSongTakes();
    }
    if (nextView === 'history' && changesView) {
      refreshHistory();
    }
    if (nextView === 'practice' && practiceMicrophoneState === 'idle') {
      runPracticeMicrophoneAttempt();
    }
    if (nextView === 'home' && recoveryListUnavailable) {
      // Entering Home retries the recovery list once (Failure visibility 4).
      options.onRetryRecoverableRecordings?.();
    }
    scheduleShareProcessing();
  };

  // Releases the object URL of the shown recording once and drops the recording from the app.
  const releaseRecording = () => {
    endTakeShare();
    if (!recording) {
      return;
    }
    URL.revokeObjectURL(recording.objectUrl);
    recording = null;
    reviewScreen = null;
    resultOrigin = 'tab';
  };

  /** Shows a recording whose object URL was already created, so a failed creation keeps the current one. */
  const showRecording = (localRecording: LocalRecording, objectUrl: string, origin: ResultOrigin, review?: PastTakeReview) => {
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
    recordingState = 'idle';
    recordingActive = false;
    heldProgressNotice = null;
    // A section take read from the store opens the take review in the place of the result page (redesign §6 R3-2).
    if (review && takeReview.open({ recording: localRecording, songTakes: review.songTakes, sections: review.sections })) {
      reviewScreen = { songSec: review.songSec, actions: review.songSec !== null, songName: review.songName };
      beginReviewGuide(reviewScreen.actions);
      navigate('take-review');
      return;
    }
    navigate(recording.hasVideo ? 'result-video' : 'result-audio');
  };

  /**
   * What the full screen result of a saved section take needs besides the take: the takes of its song and the song's
   * sections and length. A read that fails leaves its part out (no number or comparison, no names, no buttons).
   */
  const readPastTakeReview = async (saved: LocalRecording): Promise<PastTakeReview | undefined> => {
    const templateId = saved.templateId;
    if (takeOf(saved).mode !== 'section' || templateId === null) {
      return undefined;
    }
    const read = <T>(reader: ((id: string) => Promise<T> | T) | undefined): Promise<T | null> => new Promise<T>((resolve) => {
      if (!reader) {
        throw new Error('No reader for the song of a take.');
      }
      resolve(reader(templateId));
    }).catch(() => null);
    const [songTakes, context] = await Promise.all([read(options.onReadSongTakes), read(options.onReadTakeContext)]);
    return { songTakes, sections: context?.sections ?? [], songSec: context?.durationSec ?? null, songName: context?.name ?? '' };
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
    // What the message of a failed open calls it: a recording with video is a video recording (redesign §6, the video
    // wording amendment). The lists the row was opened from know it; a recording they do not list is called a sound one.
    const listedVideo = [
      savedRecordings,
      Array.isArray(songTakes) ? songTakes : [],
      Array.isArray(historyRecords) ? historyRecords : []
    ].flat().find((listed) => listed.id === recordingId)?.hasVideo ?? false;
    clearViewMessage();
    const isLatestIntent = beginViewIntent();
    savedRecordingOpening = { recordingId, isLatest: isLatestIntent };
    render();
    trackViewOpening(isLatestIntent, new Promise<LocalRecording | null>((resolve) => {
      if (!options.onOpenSavedRecording) {
        throw new Error('No reader for saved recordings.');
      }
      // A handler that throws rejects this promise and is reported like a failed read.
      resolve(options.onOpenSavedRecording(recordingId));
    })
      .then(async (saved) => ({ saved, review: saved ? await readPastTakeReview(saved) : undefined }))
      .then(({ saved, review }) => {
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
          if (Array.isArray(historyRecords)) {
            historyRecords = historyRecords.filter((listed) => listed.id !== recordingId);
          }
          render();
          setRecordingListMessage(uiFeedbackMessage(locale, 'recording-open-missing', { video: listedVideo }));
          return;
        }
        const objectUrl = playableObjectUrl(saved.blob);
        if (!objectUrl) {
          render();
          setRecordingListMessage(uiFeedbackMessage(locale, 'recording-open-unreadable', { video: saved.hasVideo }));
          return;
        }
        showRecording(saved, objectUrl, origin, review);
      })
      .catch((error: unknown) => {
        if (!isLatestIntent()) {
          return;
        }
        savedRecordingOpening = null;
        render();
        setRecordingListMessage(messageFromError(error, uiFeedbackMessage(locale, 'recording-open-failed', { video: listedVideo }), locale));
      }));
  };

  /** Says why a recording could not start or be saved, on the status line of Practice. */
  const showRecordingFailure = (error: unknown) => {
    if (isMicrophonePermissionError(error)) {
      setPracticeMessage(uiFeedbackMessage(locale, 'microphone-recording'));
      return;
    }
    setPracticeMessage(messageFromError(error, uiFeedbackMessage(locale, 'recording-generic'), locale));
  };

  /** Whether the record button takes no press now, as its markup says (redesign §6 R3-1 detail rules). */
  const refreshRecordButton = () => {
    const button = root.querySelector<HTMLButtonElement>('[data-action="toggle-recording"]');
    if (button) {
      button.disabled = recordButtonDisabled(recordingState, recordingBusy, practiceMicrophoneState);
    }
    // The chip that opens the range test is off while a take waits or any recording runs (redesign §6 R3-4).
    refreshKeyChip();
  };

  /**
   * Shows what the record button is now. While a song's record mode is on its line takes the status line and keeps the
   * progress notices off it (redesign §6 R3-1 record mode amendment); a new record line replaces what the line said, and
   * the mode's end brings back the pass that plays.
   */
  const applyRecordingState = (next: RecordingButtonState) => {
    const previousLine = recordModeLine();
    recordingState = next;
    recordingActive = isRecordingRunning(next);
    if (next === 'idle') {
      // Nothing is made ready any more: the chosen mode decides the words again.
      recordingHoldsVideo = null;
    }
    updateRecordingControls(root, next, locale, recordsVideo());
    refreshRecordButton();
    const line = recordModeLine();
    if (line !== '' && line !== previousLine) {
      if (previousLine === '') {
        heldProgressNotice = null;
      }
      // Turning the mode on and a take that starts recording write their line over what was there; any other change
      // keeps another message before the line (redesign §6 R3-1 record mode amendment, its display rule).
      const otherMessage = statusMessage?.view === 'practice';
      if (previousLine === '' || next === 'take-recording' || !otherMessage) {
        clearViewMessage();
      }
    }
    if (previousLine !== '' && line === '') {
      const held = heldProgressNotice;
      heldProgressNotice = null;
      const shown = statusMessage?.view === 'practice' ? statusMessage.text : '';
      if (held !== null && playbackState !== 'idle' && shown === '') {
        setPracticeMessage(held, true);
      } else if (shown === '') {
        clearViewMessage();
      }
    }
    reportPracticeActivity();
    scheduleShareProcessing();
  };

  /**
   * The buttons of the take result sheet (redesign §6 R3-2): a spot row selects the spot and plays the take from it or
   * stops, and sing again closes the sheet, turns the record mode on and then plays (redesign §6 R3-1 record mode amendment).
   */
  const takeReviewAction = (action: string | undefined, target: HTMLElement): boolean => {
    if (action === 'review-spot') {
      const index = Number(target.closest<HTMLElement>('[data-spot-index]')?.dataset.spotIndex);
      takeReview.selectSpot(index);
      if (takeReview.model(locale, noteNotation, true)?.canPlay) {
        takeReview.togglePlay(index);
      } else {
        drawTakeReviewSheet();
      }
      return true;
    }
    if ((action === 'review-practice-spot' || action === 'review-sing-again') && view === 'take-review') {
      openSongOfPastTake(action === 'review-sing-again');
      return true;
    }
    if (action === 'review-use-as-guide') {
      takeGuide.press('review');
      return true;
    }
    if (action === 'confirm-guide-replace') {
      takeGuide.confirm('review');
      return true;
    }
    if (action === 'cancel-guide-replace') {
      takeGuide.cancel('review');
      return true;
    }
    if (action === 'review-practice-spot') {
      const reviewed = takeReview.current;
      const spot = reviewed?.spots[reviewed.selectedSpot];
      const songSec = practiceRangeOf(practiceTemplate)?.sourceDurationSec ?? null;
      if (reviewed && spot) {
        closePracticeSheet();
        beginTemporaryRange(temporarySegment(spot.startSec, reviewed.section, songSec));
      }
      return true;
    }
    if (action === 'review-sing-again') {
      closePracticeSheet();
      if (recordModeOn()) {
        playUnlessPlaying();
      } else if (practiceMicrophoneState === 'ready' && recordingState === 'idle' && !recordingBusy) {
        runRecordingToggle(playUnlessPlaying);
      }
      return true;
    }
    return false;
  };

  /** The buttons of the full screen result open the song of the take in Practice; the song may be gone by now (no buttons then). */
  const openSongOfPastTake = (singAgain: boolean) => {
    const reviewed = takeReview.current;
    const templateId = reviewed?.recording.templateId;
    if (!reviewed || !templateId || !reviewScreen?.actions) {
      return;
    }
    const spot = reviewed.spots[reviewed.selectedSpot];
    if (!singAgain && !spot) {
      return;
    }
    openTemplateInPractice(templateId, { section: reviewed.section, spotSec: singAgain ? null : spot.startSec, singAgain });
  };

  /** The press of the play and pause button of the transport. */
  const pressTransportPlay = () => {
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

  };

  /**
   * Sing again plays only a practice that is not playing: a practice that already plays (a press of play while the
   * sheet was being made) only gets the record mode, which plays the pass again from A (redesign §6 R3-1 record mode amendment).
   */
  const playUnlessPlaying = () => {
    if (playbackState !== 'playing') {
      pressTransportPlay();
    }
  };

  /** `onTurnedOn` runs once the press turned a song's record mode on (sing again plays then). */
  const runRecordingToggle = (onTurnedOn?: () => void) => {
    const button = root.querySelector<HTMLButtonElement>('[data-action="toggle-recording"]');
    if (button) {
      button.disabled = true;
    }
    recordingToggling = true;
    refreshKeyChip();
    const eventsAtPress = recordingStateEvents;
    void Promise.resolve(options.onToggleRecording?.(recordingMode))
      .then((result) => {
        // The recorder tells its states as they come; its answer to the press is shown only when it told none since.
        if (recordingStateEvents === eventsAtPress) {
          applyRecordingState(result === true ? 'recording' : result === false || result === undefined ? 'idle' : result);
        }
        // The record mode is ready: only now may sing again play (redesign §6 R3-1 record mode amendment).
        if (result === 'on' || result === 'take-recording') {
          onTurnedOn?.();
        }
      })
      .catch((error: unknown) => {
        applyRecordingState('idle');
        showRecordingFailure(error);
      })
      .finally(() => {
        recordingToggling = false;
        // A new recording waits for the microphone, which may have failed while the toggle settled; a waiting or running one can always be cancelled or saved.
        refreshRecordButton();
        scheduleShareProcessing();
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
    singAgainStage = null;
    recordingPreflightVisible = false;
    render();
    flushPendingTakeReview();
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
   * Goes back to the tab shown last (redesign §4 R1-4), or to the given tab; leaving Practice first waits for its
   * teardown, which may show a stopped recording's result instead.
   */
  const openLibrary = (tab?: TabView) => {
    const isLatestIntent = beginViewIntent();
    if (view !== 'practice') {
      navigate(tab ?? lastTab);
      return;
    }
    practiceLeavePending = true;
    void Promise.resolve(options.onLeavePractice?.())
      .then((shouldNavigate) => {
        if (!isLatestIntent()) {
          return;
        }
        if (shouldNavigate ?? true) {
          navigate(tab ?? lastTab);
        } else {
          practiceLeavePending = false;
          scheduleShareProcessing();
        }
      })
      .catch((error: unknown) => {
        if (isLatestIntent()) {
          practiceLeavePending = false;
          setPracticeMessage(messageFromError(error, uiFeedbackMessage(locale, 'leave-recording-failed'), locale));
          scheduleShareProcessing();
        }
      });
  };

  /** Closes the dialog open on the current view like its cancel control; the topmost one first. Returns whether one was open. */
  const closeOpenDialog = (): boolean => {
    // The question before a take replaces the notes of a section closes first, over the layer that asks it (redesign §6 R3-5).
    if (takeGuide.closeDialog()) {
      return true;
    }
    if (view === 'practice' && guideRelease === 'confirm') {
      setGuideRelease('idle');
      return true;
    }
    // The question before the warm-up program is left: back closes it like "no" (redesign §6 R4).
    if (view === 'warmup-program' && warmupProgram.state().phase === 'confirm-quit') {
      warmupProgram.cancelQuit();
      return true;
    }
    // The comparison is the topmost layer: its "then" list closes first, then the comparison (redesign §6 R3-3).
    if (takeCompare.isOpen) {
      if (takeCompare.model(locale, noteNotation)?.picking) {
        takeCompare.setPicking(false);
      } else {
        closeTakeCompare();
      }
      return true;
    }
    // The popular-song list screen goes back to the link screen first, one step (redesign §7 R2-3, entry).
    if (addSongSheetShown() && catalogScreen === 'list') {
      showCatalogScreen('link');
      return true;
    }
    if (view === 'practice' && closePracticeSheet()) {
      return true;
    }
    if (view === 'my-songs' && pendingTemplateDeletion) {
      cancelTemplateDeletion();
      return true;
    }
    if (isTabView(view) && addSongSheetOpen) {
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
    if (view === 'settings' && settingsSheet !== null) {
      closeSettingsSheet();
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
    // The content box of the tab scrolls, not the page (redesign §4 screen height amendment).
    const box = root.querySelector<HTMLElement>('[data-tab-scroll]');
    if (box) {
      box.scrollTop = 0;
    }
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

  /** Reads every stored take for the History tab; a failure says so on the tab's line (redesign §6 R3-3). */
  const refreshHistory = () => {
    const listHistory = options.onListHistory;
    historyPages = 1;
    if (!listHistory) {
      historyRecords = [];
      return;
    }
    const page = viewGeneration;
    historyRecords = null;
    void new Promise<readonly HistoryRecord[]>((resolve) => {
      resolve(listHistory());
    })
      .then((records) => {
        historyRecords = records;
        if (view === 'history') {
          render();
        }
      })
      .catch(() => {
        historyRecords = 'failed';
        if (view === 'history') {
          render();
        }
        if (page === viewGeneration) {
          setMessage(uiFeedbackMessage(locale, 'take-list-failed'));
        }
      });
  };

  /** Puts the pitch line of the take the resume card draws into the card in place, or takes it out; no page render. */
  const syncResumePitchLine = () => {
    const card = view === 'home' ? root.querySelector<HTMLElement>('[data-resume-card]') : null;
    if (!card) {
      return;
    }
    const song = resumeSongOf(templates, { lastPracticeTemplateId, lastPracticeReadFailed });
    const markup = song ? resumePitchLineMarkup(song, homeTakes?.takes ?? null) : '';
    const shown = card.querySelector('[data-resume-pitch-line]');
    if (markup === '') {
      shown?.remove();
    } else if (shown) {
      shown.outerHTML = markup;
    } else {
      card.querySelector('.resume-meta')?.insertAdjacentHTML('afterend', markup);
    }
  };

  /** The song and range a resume card line is chosen for: a line read for another one is not this card's. */
  const resumeLineKey = (song: PracticeTemplate) => [song.id, song.segment?.startSec ?? '', song.segment?.endSec ?? '', song.source.durationSec].join('|');

  /**
   * Reads the takes of the resume song for the card's pitch line when Home shows a resume card that has none read for
   * its song and range. The read starts after the render, so the card is painted first, and the line is added in place
   * when the take arrives. Only the newest take of the card's section is kept.
   */
  const loadHomeTakes = () => {
    const listTemplateTakes = options.onListTemplateTakes;
    const song = view === 'home' ? resumeSongOf(templates, { lastPracticeTemplateId, lastPracticeReadFailed }) : null;
    if (!listTemplateTakes || !song || homeTakesReading || homeTakes?.key === resumeLineKey(song)) {
      return;
    }
    const generation = homeTakesGeneration;
    const key = resumeLineKey(song);
    homeTakesReading = true;
    const settleRead = (records: readonly StoredTake[]) => {
      if (generation === homeTakesGeneration) {
        const newest = resumeTakeOf(song, records);
        homeTakes = { key, takes: newest ? [newest] : [] };
        homeTakesReading = false;
        syncResumePitchLine();
        // The card may resume another range by now.
        loadHomeTakes();
      }
    };
    homeTakesTimer = setTimeout(() => {
      homeTakesTimer = null;
      if (view !== 'home') {
        // Not on Home any more: the next visit reads.
        homeTakesReading = false;
        return;
      }
      void new Promise<readonly StoredTake[]>((resolve) => {
        resolve(listTemplateTakes(song.id));
      }).then(settleRead, () => settleRead([]));
    }, 0);
  };

  /** A take was saved or deleted: the takes of the resume card are read again the next time Home shows (or now, on Home). */
  const invalidateHomeTakes = () => {
    homeTakesGeneration += 1;
    homeTakes = null;
    homeTakesReading = false;
    if (homeTakesTimer !== null) {
      clearTimeout(homeTakesTimer);
      homeTakesTimer = null;
    }
    syncResumePitchLine();
    loadHomeTakes();
  };

  // Every open of a stored template ends here: Practice shows it and its visit starts (redesign §4 R1-4).
  const openInPractice = (template: PracticeTemplate) => {
    const fromOnboarding = view === 'onboarding';
    // A song added from Practice (a YouTube song's panel) starts a run of its own, as entering Practice does.
    if (view === 'practice') {
      transportCommand += 1;
      playbackState = 'idle';
      restCountdown = null;
    }
    setPracticeTemplate(template);
    if (view === 'practice') {
      resetPracticeRun();
    }
    activeReferenceSemitoneShift = template.semitoneShift;
    navigate('practice');
    reportPracticeOpened(template);
    if (fromOnboarding) {
      completeOnboarding();
    }
  };

  /**
   * Onboarding is over for this launch and is saved as finished (redesign §4 R1-5); a failed save is said on the
   * view it opened, and onboarding may show again on the next launch.
   */
  const completeOnboarding = () => {
    onboardingPending = false;
    onboardingAttempt += 1;
    persistSetting('onboardingCompleted', () => options.onOnboardingCompleted?.());
  };

  /** Skip and Home end onboarding on Home. */
  const leaveOnboardingToHome = () => {
    beginViewIntent();
    navigate('home');
    completeOnboarding();
  };

  /** Shows an onboarding step; a microphone answer or a warm-up open started on another step no longer applies. */
  const showOnboardingStep = (step: OnboardingStep) => {
    beginViewIntent();
    onboardingAttempt += 1;
    onboardingStep = step;
    if (step === 2) {
      onboardingMicrophone = 'idle';
    }
    statusMessage = null;
    render();
  };

  /**
   * Onboarding ②: asks for the microphone once, the handler closing what it got, and goes to ③; a refusal or a device
   * without a microphone says on ③ that it can be allowed in Practice. An answer after the student moved on is dropped.
   */
  const requestOnboardingMicrophone = () => {
    if (onboardingStep !== 2 || onboardingMicrophone === 'requesting') {
      return;
    }
    const attempt = ++onboardingAttempt;
    onboardingMicrophone = 'requesting';
    render();
    void new Promise<boolean>((resolve) => {
      resolve(options.onRequestMicrophone ? options.onRequestMicrophone() : false);
    })
      .catch(() => false)
      .then((granted) => {
        if (attempt !== onboardingAttempt || view !== 'onboarding') {
          return;
        }
        onboardingMicrophone = granted ? 'granted' : 'denied';
        onboardingStep = 3;
        render();
      });
  };

  /**
   * The choice of the ad choice sheet (S12): saved first; the sheet closes only once it was saved, and a choice that
   * was not saved is said in the sheet, which asks again.
   */
  const chooseAdConsent = (chosen: Exclude<AdConsent, 'unknown'>) => {
    if (!adChoiceShown() || adChoiceSaving) {
      return;
    }
    adChoiceSaving = true;
    adChoiceFailure = null;
    render();
    void new Promise<boolean>((resolve) => {
      resolve(options.onAdChoice ? options.onAdChoice(chosen) : true);
    })
      .catch(() => false)
      .then((saved) => {
        adChoiceSaving = false;
        if (saved) {
          adConsent = chosen;
        } else {
          adChoiceFailure = 'settings-ad-consent-save-failed';
        }
        if (view === 'home') {
          render();
        }
        if (linkSheetAfterAdChoice && !adChoiceShown()) {
          linkSheetAfterAdChoice = false;
          openAddSongSheet('link');
        }
        scheduleShareProcessing();
      });
  };

  /**
   * Adds a song from a file picked on Home or in the add-song sheet (redesign §4 R1-4, adding a song): while it is prepared
   * no other press, and no back, is taken; once saved its Practice opens without playing. A failure is said where the
   * file was picked, and the same file can be picked again.
   */
  // notice: said in the Practice the song opens in (a shared video whose sound alone was taken, redesign §7 R2-2b).
  const addSongFromFile = (file: File, from: 'home' | 'sheet' | 'onboarding' | 'practice', notice = '') => {
    clearViewMessage();
    const isLatestIntent = beginTemplateLoadIntent();
    const preparing = uiFeedbackMessage(locale, 'song-preparing');
    addingSong = true;
    addSongMessage = from === 'sheet' ? preparing : '';
    render();
    if (from === 'practice') {
      setPracticeMessage(preparing);
    } else if (from !== 'sheet') {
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
        openAddedSong(added);
        if (notice) {
          setPracticeMessage(notice, true);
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
        // Practice, where the file was picked from a YouTube song's panel, says it on its failure line.
        if (from === 'practice') {
          showPracticeFailure(message);
        } else {
          setMessage(from === 'sheet' ? '' : message);
        }
        scheduleShareProcessing();
      });
  };

  // An add that ends without opening its song, and without a failure to say, takes presses again and drops its busy line.
  const endAddSongBusy = () => {
    addingSong = false;
    addSongMessage = '';
    if (statusMessage?.text === uiFeedbackMessage(locale, 'song-preparing')) {
      statusMessage = null;
    }
    if (isTabView(view) || view === 'onboarding' || view === 'practice') {
      render();
    }
    scheduleShareProcessing();
  };

  /**
   * Practice without a song (redesign §4 R1-4, free sing): no media, no reference and no target, only recording and
   * the settings; the song shown before is not current any more and its visit ends.
   */
  const startFreeSing = () => {
    const fromOnboarding = view === 'onboarding';
    clearViewMessage();
    beginViewIntent();
    options.onStartFreeSing?.();
    forgetTemporaryRange();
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
    if (fromOnboarding) {
      completeOnboarding();
    }
  };

  /**
   * Opens a song of My songs at a saved section, or whole for null (redesign §4 R1-4, My songs): the range is saved as the
   * song's current one first, and a failed save opens nothing and says why on My songs.
   */
  const openTemplateWithRange = (templateId: string, segment: Segment | null) => {
    clearViewMessage();
    const isLatestIntent = beginTemplateLoadIntent();
    trackViewOpening(isLatestIntent, new Promise<PracticeTemplate | null>((resolve) => {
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
      }));
  };

  /**
   * Opens the add-song sheet over Home, My songs or a YouTube song's Practice (redesign §7 R2-1, entry), with the focus on
   * its first control or, from Home's YouTube tile, on the link field; the clipboard is looked at once for this open.
   */
  const openAddSongSheet = (focus: 'first' | 'link' = 'first', linkText = '') => {
    addSongMessage = '';
    // A shared text fills the link row, checked at once: a text that opens no video says why (redesign §7 R2-2).
    youtubeLinkDraft = singleLineText(linkText);
    youtubeLinkMessage = linkText === '' ? '' : youtubeLinkRejection(youtubeLinkDraft);
    copiedVideoId = null;
    copiedTextAvailable = false;
    copiedTextReading = false;
    catalogScreen = 'link';
    catalogQuery = '';
    const opening = ++addSongSheetOpening;
    if (view === 'practice') {
      // Practice keeps its sheets in the page: the add-song sheet is drawn again, so nothing of an earlier open shows.
      const layer = root.querySelector<HTMLElement>('[data-sheet-layer="add-song"]');
      layer?.insertAdjacentHTML('beforebegin', addSongSheetMarkup(addSongSheetState(locale, libraryView(), true)));
      layer?.remove();
      openPracticeSheet('add-song');
    } else {
      addSongSheetOpen = true;
      render();
    }
    const sheet = root.querySelector<HTMLElement>('[data-sheet="add-song"]');
    const control = focus === 'link' ? sheet?.querySelector<HTMLElement>('input[name="youtube-link"]') : sheet ? sheetFocusables(sheet)[0] : null;
    control?.focus();
    readCopiedLink(opening);
  };

  const closeAddSongSheet = () => {
    addSongSheetOpening += 1;
    addSongSheetOpen = false;
    addSongMessage = '';
    catalogScreen = 'link';
    catalogQuery = '';
    render();
    root.querySelector<HTMLElement>('[data-action="open-add-song-sheet"]')?.focus();
  };

  /** The add-song sheet is open on the current view. */
  const addSongSheetShown = () => (isTabView(view) && addSongSheetOpen) || (view === 'practice' && openSheet === 'add-song');

  /**
   * Reads the popular-song MR list unless it is read or being read, so a list left and opened again during the read waits
   * for that one (redesign §7 R2-3, read). A failure is not kept: the next open or retry reads again. A read that ends
   * after the list screen was left keeps the list for the next open and draws nothing. A list read earlier is used only
   * while its ids were checked at most 30 days before today's date: an older one is dropped and read again (R2-3d).
   */
  const startCatalogRead = () => {
    if (catalogLoaded !== null && !isMrCatalogFresh(catalogLoaded, new Date())) {
      catalogLoaded = null;
    }
    if (catalogLoaded !== null || catalogReading !== null) {
      return;
    }
    // A loader that throws or rejects reads as a list that could not be read, which the list screen says with its retry; so
    // does one that is not done in 10 seconds, whose late answer then counts for nothing.
    let limit: ReturnType<typeof setTimeout> | undefined;
    const read = new Promise<MrCatalog | null>((resolve) => {
      resolve(options.loadMrCatalog ? options.loadMrCatalog() : null);
    }).catch(() => null);
    const tooLong = new Promise<null>((resolve) => {
      limit = setTimeout(() => resolve(null), CATALOG_READ_LIMIT_MS);
    });
    catalogReading = Promise.race([read, tooLong])
      .then((catalog) => {
        clearTimeout(limit);
        catalogReading = null;
        catalogLoaded = catalog !== null && isMrCatalogFresh(catalog, new Date()) ? catalog : null;
        if (catalogScreen === 'list' && addSongSheetShown()) {
          redrawCatalogBody();
        }
      });
  };

  /**
   * Drops a list kept past 30 days of its check date and starts the next read, for what happens on a list screen that
   * stays open: a row tapped or the search field typed in after the app ran on (redesign §7 R2-3d). A list that is not
   * read, or was read and is fresh, stays as it is, so a failed read is not retried by typing. Tells whether the list
   * was dropped.
   */
  const renewStaleCatalog = (): boolean => {
    if (catalogLoaded === null || isMrCatalogFresh(catalogLoaded, new Date())) {
      return false;
    }
    startCatalogRead();
    return true;
  };

  /** Draws the part of the list screen under its search field again; the field itself stays as it is. */
  const redrawCatalogBody = () => {
    const body = root.querySelector<HTMLElement>('[data-sheet="add-song"] [data-mr-catalog-body]');
    if (body) {
      body.innerHTML = mrCatalogBodyMarkup(locale, catalogSheetState());
    }
  };

  /** Practice keeps its sheets in the page: its add-song sheet is drawn again alone, from the state as it is now. */
  const drawPracticeAddSongSheet = () => {
    const layer = root.querySelector<HTMLElement>('[data-sheet-layer="add-song"]');
    layer?.insertAdjacentHTML('beforebegin', addSongSheetMarkup(addSongSheetState(locale, libraryView(), true)));
    layer?.remove();
  };

  /**
   * Shows the link screen or the list screen of the add-song sheet and gives the focus to the control that leads back
   * (redesign §7 R2-3, entry).
   */
  const showCatalogScreen = (screen: 'link' | 'list') => {
    catalogScreen = screen;
    if (!addingSong) {
      addSongMessage = '';
    }
    if (screen === 'list') {
      startCatalogRead();
    }
    if (view === 'practice') {
      drawPracticeAddSongSheet();
      applySheetState();
    } else {
      render();
    }
    root.querySelector<HTMLElement>(`[data-sheet="add-song"] [data-sheet-control="${screen === 'list' ? 'mr-back' : 'mr-entry'}"]`)?.focus();
  };

  /** Opens the song of a row of the list that has a video, as S3's Open does. */
  const openCatalogSong = (target: HTMLElement) => {
    const row = target.closest<HTMLElement>('[data-mr-catalog-row]');
    if (renewStaleCatalog()) {
      redrawCatalogBody();
      // The tapped row went with the old list; keep the focus in the sheet, on the search field, as a retry does.
      root.querySelector<HTMLInputElement>('[data-sheet="add-song"] input[name="mr-search"]')?.focus();
      return;
    }
    const videoId = catalogLoaded?.items[Number(row?.dataset.mrCatalogRow)]?.videoId;
    if (videoId !== undefined) {
      addYouTubeSong(videoId);
    }
  };

  /**
   * Looks at the clipboard for this open of the add-song sheet. On the web it is read (redesign §7 R2-1, entry): a
   * YouTube video link on it gets the one-tap open, shown in place so the field being typed keeps its focus, and a read
   * that settles after the sheet closed, or for an earlier open, shows nothing. The Android app only asks whether it
   * holds text (redesign §7 R2-2).
   */
  const readCopiedLink = (opening: number) => {
    if (options.nativeClipboard) {
      checkCopiedText(opening, options.nativeClipboard);
      return;
    }
    const readClipboard = options.onReadClipboardText;
    if (!readClipboard) {
      return;
    }
    void new Promise<string | null>((resolve) => {
      resolve(readClipboard());
    })
      .catch(() => null)
      .then((text) => {
        const parsed = text === null ? null : parseYouTubeLink(text);
        if (opening !== addSongSheetOpening || !addSongSheetShown() || !parsed?.ok || addingSong) {
          return;
        }
        copiedVideoId = parsed.videoId;
        root.querySelector('[data-sheet="add-song"] [data-youtube-link-row]')?.insertAdjacentHTML('beforebegin', copiedLinkButtonMarkup(locale, 'video'));
      });
  };

  /**
   * Asks the Android clipboard for this open of the add-song sheet whether it holds text, without reading it, so no
   * paste notice shows (redesign §7 R2-2): text gets the one-tap open of the copied link. Android 10 and later answer
   * only a focused window, so a sheet opened without the focus, or while the page is hidden, asks once more when the
   * window gets the focus.
   */
  const checkCopiedText = (opening: number, clipboard: NativeClipboard) => {
    stopClipboardFocusCheck?.();
    stopClipboardFocusCheck = null;
    const ask = () => {
      // The wiring reports a failed call; it offers nothing here.
      void new Promise<boolean>((resolve) => {
        resolve(clipboard.hasText());
      })
        .catch(() => false)
        .then((hasText) => {
          if (!hasText || copiedTextAvailable || opening !== addSongSheetOpening || !addSongSheetShown() || addingSong) {
            return;
          }
          copiedTextAvailable = true;
          root.querySelector('[data-sheet="add-song"] [data-youtube-link-row]')?.insertAdjacentHTML('beforebegin', copiedLinkButtonMarkup(locale, 'text', copiedTextReading));
        });
    };
    ask();
    const documentRef = root.ownerDocument;
    if (documentRef.hasFocus() && documentRef.visibilityState !== 'hidden') {
      return;
    }
    const askOnFocus = () => {
      stopClipboardFocusCheck?.();
      stopClipboardFocusCheck = null;
      if (opening === addSongSheetOpening && addSongSheetShown()) {
        ask();
      }
    };
    window.addEventListener('focus', askOnFocus);
    stopClipboardFocusCheck = () => window.removeEventListener('focus', askOnFocus);
  };

  /** The open of the copied link takes no tap while the Android clipboard is read for it. */
  const showCopiedTextReading = (reading: boolean) => {
    const button = root.querySelector<HTMLButtonElement>('[data-sheet="add-song"] [data-action="open-copied-text"]');
    if (button) {
      button.disabled = reading;
      button.toggleAttribute('aria-busy', reading);
    }
  };

  /**
   * Reads the Android clipboard on the tap of its copied link open (redesign §7 R2-2), once however often it is
   * tapped: its text fills the link row and opens as Open does, or says why not; an empty clipboard, and a read that
   * failed, say no link was copied. A read that ends after its sheet closed changes nothing.
   */
  const openCopiedText = () => {
    const clipboard = options.nativeClipboard;
    if (!clipboard || copiedTextReading || addingSong) {
      return;
    }
    const opening = addSongSheetOpening;
    copiedTextReading = true;
    showCopiedTextReading(true);
    // The wiring reports a failed read; it says no link was copied here.
    void new Promise<string | null>((resolve) => {
      resolve(clipboard.readText());
    })
      .catch(() => null)
      .then((text) => {
        if (opening !== addSongSheetOpening || !addSongSheetShown()) {
          return;
        }
        copiedTextReading = false;
        showCopiedTextReading(false);
        if (text === null || text === '') {
          showYouTubeLinkMessage(youtubeCopy(locale).noCopiedText);
          return;
        }
        youtubeLinkDraft = singleLineText(text);
        const input = root.querySelector<HTMLInputElement>('[data-sheet="add-song"] input[name="youtube-link"]');
        if (input) {
          input.value = youtubeLinkDraft;
        }
        openYouTubeLink(youtubeLinkDraft);
      });
  };

  /** Why a link opens no video, or '' when it opens one. */
  const youtubeLinkRejection = (text: string): string => {
    const parsed = parseYouTubeLink(text);
    return parsed.ok ? '' : youtubeCopy(locale).rejection[parsed.reason];
  };

  /** Says under the link row of the add-song sheet why it opens no video, or that no link was copied. */
  const showYouTubeLinkMessage = (message: string) => {
    youtubeLinkMessage = message;
    const line = root.querySelector<HTMLElement>('[data-youtube-link-message]');
    if (line) {
      line.textContent = youtubeLinkMessage;
    }
  };

  /** Opens the video of a link typed or pasted in the add-song sheet; a link that opens none says why under it. */
  const openYouTubeLink = (text: string) => {
    const parsed = parseYouTubeLink(text);
    if (!parsed.ok) {
      showYouTubeLinkMessage(youtubeCopy(locale).rejection[parsed.reason]);
      return;
    }
    addYouTubeSong(parsed.videoId);
  };

  /**
   * The app is busy with something a share must not cut short (redesign §7 R2-2, when a share is handled): onboarding
   * or the launch gate, the ad choice, a recording or its start and stop, a song being prepared, a result, End practice
   * tearing down, an open in flight, or the reload after all data was deleted.
   */
  const shareWaits = () => view === 'launch' || view === 'onboarding' || view === 'range-test' || view === 'warmup-program' || isResultView(view) || adChoiceShown()
    || recordingActive || recordingToggling || addingSong || practiceLeavePending || viewOpening?.() === true
    || pageReloading;

  /**
   * Handles the waiting share once the app is free (redesign §7 R2-2): Practice ends as End practice does and goes Home;
   * any other screen closes its sheets and dialogs and goes Home; the ad choice asks first when it is due; then Home's
   * add-song sheet opens with the shared text in its link row.
   */
  const processPendingShare = () => {
    const text = pendingShare;
    const file = pendingShareFile;
    if ((text === null && file === null) || shareWaits()) {
      return;
    }
    if (view === 'practice') {
      // The share is handled on the Home the teardown ends on.
      if (shareLeaveAttempts >= 2) {
        return;
      }
      shareLeaveAttempts += 1;
      openLibrary('home');
      return;
    }
    beginViewIntent();
    navigate('home');
    if (adChoiceShown()) {
      return;
    }
    pendingShare = null;
    pendingShareFile = null;
    if (file?.file === 'too-large') {
      setMessage(messageFromError(CatalogCopyError.keyed('source-too-large'), uiFeedbackMessage(locale, 'source-open-failed'), locale));
    } else if (file) {
      addSongFromFile(file.file, 'home', file.audioOnly ? uiFeedbackMessage(locale, 'shared-video-audio-only') : '');
    } else if (text !== null) {
      openAddSongSheet('first', text);
    }
  };

  /** Checks for a waiting share once the action that just changed the app's state has finished. */
  const scheduleShareProcessing = () => {
    if ((pendingShare === null && pendingShareFile === null) || shareCheckQueued) {
      return;
    }
    shareCheckQueued = true;
    queueMicrotask(() => {
      shareCheckQueued = false;
      processPendingShare();
    });
  };

  /**
   * Adds the song of a YouTube video, or finds the one stored for it, and opens its Practice (redesign §7 R2-1, entry):
   * while it is prepared the sheet takes no press, so a second tap adds nothing; a failure is said in the sheet.
   */
  const addYouTubeSong = (videoId: string) => {
    if (addingSong) {
      return;
    }
    clearViewMessage();
    const isLatestIntent = beginTemplateLoadIntent();
    addingSong = true;
    youtubeLinkMessage = '';
    addSongMessage = uiFeedbackMessage(locale, 'song-preparing');
    render();
    void new Promise<PracticeTemplate | SavedWithStaleList | null>((resolve) => {
      if (!options.onAddYouTubeSong) {
        throw new Error('No YouTube song can be added.');
      }
      resolve(options.onAddYouTubeSong(videoId));
    })
      .then((added) => {
        if (!added || !isLatestIntent()) {
          endAddSongBusy();
          return;
        }
        addingSong = false;
        addSongMessage = '';
        openAddedSong(added);
      })
      .catch((error: unknown) => {
        if (!isLatestIntent()) {
          endAddSongBusy();
          return;
        }
        addingSong = false;
        addSongMessage = messageFromError(error, youtubeCopy(locale).addFailed, locale);
        render();
        scheduleShareProcessing();
      });
  };

  /** A song just added or found is listed by the app itself, also when the list could not be reloaded, and opens. */
  const openAddedSong = (added: PracticeTemplate | SavedWithStaleList) => {
    const staleList = 'listRefresh' in added;
    const template = staleList ? added.template : added;
    templates = [...templates.filter((listed) => listed.id !== template.id), template];
    openInPractice(template);
    if (staleList) {
      showPracticeFailure(uiFeedbackMessage(locale, 'song-add-list-stale'));
    }
  };

  // While a song is being prepared in Practice, its add-song sheet takes no press (redesign §4 R1-4, adding a song).
  const disableAddSongControls = () => {
    root.querySelectorAll<HTMLButtonElement | HTMLInputElement>('[data-sheet-layer="add-song"] button:not([data-mr-catalog-row]), [data-sheet-layer="add-song"] input').forEach((control) => {
      control.disabled = true;
    });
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

  // ---- The range test S10 and the recommended key (redesign §6 R3-4) ----

  /** A new range makes the cap of the program, set in the earlier range, void (redesign §6 R4, detail decision 3). */
  const clearWarmupCap = async (): Promise<void> => {
    if (warmupProgramState.cap === null) {
      return;
    }
    const cleared: WarmupProgramState = { cap: null, history: warmupProgramState.history };
    if (options.onWarmupProgramSave ? await options.onWarmupProgramSave(cleared) : true) {
      warmupProgramState = cleared;
    }
  };

  const rangeTest = createRangeTestController({
    now: () => Date.now(),
    startMonitor: (onPitch, onFailure) => {
      if (!options.onStartRangeMonitor) {
        return Promise.reject(new Error('The microphone cannot be started here.'));
      }
      return options.onStartRangeMonitor(onPitch, onFailure);
    },
    stopMonitor: () => options.onStopRangeMonitor?.(),
    // The list is kept only once it was stored: a failed save leaves the list as it was.
    save: async (test) => {
      const next = appendRangeTest(rangeTests, test);
      const stored = options.onRangeTestsSave ? await options.onRangeTestsSave(next) : true;
      if (stored) {
        rangeTests = next;
        await clearWarmupCap();
      }
      return stored;
    },
    isPermissionError: isMicrophonePermissionError,
    onChange: () => applyRangeTest()
  });

  // ---- The warm-up program S9 (redesign §6 R4) ----

  const warmupProgram = createWarmupProgramController({
    // The audio clock of the call and the frames of the microphone are in `performance.now()` milliseconds.
    now: () => performance.now(),
    setTimer: (callback, delayMs) => window.setTimeout(callback, delayMs),
    clearTimer: (id) => window.clearTimeout(id),
    preloadNotes: (midis) => (options.onPreloadProgramNotes ? options.onPreloadProgramNotes(midis) : Promise.reject(new Error('The program sounds cannot be loaded here.'))),
    playNotes: (notes, onInterrupted) => (options.onPlayProgramNotes ? options.onPlayProgramNotes(notes, onInterrupted) : Promise.reject(new Error('The program sounds cannot be played here.'))),
    stopNotes: () => options.onStopProgramNotes?.(),
    startMonitor: (onPitch, onFailure) => {
      if (!options.onStartProgramMonitor) {
        return Promise.reject(new Error('The microphone cannot be started here.'));
      }
      return options.onStartProgramMonitor(onPitch, onFailure);
    },
    stopMonitor: () => options.onStopProgramMonitor?.(),
    // The state is kept only once it was stored: a failed save leaves it as it was.
    save: async (state) => {
      const stored = options.onWarmupProgramSave ? await options.onWarmupProgramSave(state) : true;
      if (stored) {
        warmupProgramState = state;
      }
      return stored;
    },
    isPermissionError: isMicrophonePermissionError,
    today: () => localDateKey(Date.now()),
    onFrame: (frame) => showProgramFrame(frame),
    onChange: () => applyWarmupProgram()
  });

  /** The last practice song, when Home's resume row would open it: the end screen's way back to it. */
  const lastPracticeSong = () => (templatesListed ? resumeSongOf(templates, { lastPracticeTemplateId, lastPracticeReadFailed }) : null);

  const warmupScreenState = (): WarmupProgramScreenState => ({ locale, notation: noteNotation, program: warmupProgram.state(), canPractice: lastPracticeSong() !== null });

  /** A frame of the response is judged like a Practice frame; outside the response the note and the verdict are empty. */
  const showProgramFrame = (frame: ProgramFrame | null) => {
    if (view !== 'warmup-program') {
      return;
    }
    if (frame === null) {
      if (programPillShown) {
        clearLivePitch();
        programPillShown = false;
        const note = root.querySelector<HTMLElement>('[data-live-note]');
        if (note) {
          note.textContent = rangeTestCopy(locale).none;
        }
      }
      // Outside the response the chip is empty at once, not after the hold.
      programVerdict.reset('');
      programSilentSinceMs = null;
      setWarmupVerdict(root, '');
      return;
    }
    const judgement = judgeLiveFrame(liveVerdicts, octaveNotices, frame, latestOctaveNotice);
    latestOctaveNotice = judgement.octaveNotice;
    programPillShown = true;
    showLiveFrame(frame, judgement);
    // The chip reads the frame itself, not the note hold. A silence is no news until it has lasted the hold, so a note
    // sung apart from the next keeps the state the chip shows or waits for; a longer one empties the chip at once.
    if (!frame.voiced) {
      programSilentSinceMs ??= frame.timestampMs;
      if (frame.timestampMs - programSilentSinceMs >= WARMUP_VERDICT_HOLD_MS - 1e-6) {
        programVerdict.reset('');
      }
      setWarmupVerdict(root, programVerdict.shown);
      return;
    }
    programSilentSinceMs = null;
    const next = warmupVerdictState({ voiced: true, targeted: judgedTarget(frame) !== null, verdict: judgement.verdict, octaveNotice: judgement.octaveNotice, deviationCents: judgement.smoothedCents });
    // A note whose verdict is not out yet brings no news: the chip and the state it waits for stay as they are.
    setWarmupVerdict(root, next === null ? programVerdict.shown : programVerdict.push(next, frame.timestampMs));
  };

  /** Shows what the program changed: the live parts in place, or the screen again when its build changed. */
  const applyWarmupProgram = () => {
    reportPracticeActivity();
    if (view !== 'warmup-program' || !warmupProgram.isOpen) {
      return;
    }
    const state = warmupScreenState();
    // A new phase starts without the verdict and the octave notice of the one before (redesign §6 R4, detail decision 2).
    if (state.program.epoch !== programEpoch) {
      programEpoch = state.program.epoch;
      programPillShown = false;
      clearLivePitch();
      programVerdict.reset('');
      programSilentSinceMs = null;
    }
    if (!updateWarmupProgramLive(root, state)) {
      const focused = root.querySelector<HTMLElement>(':focus')?.dataset.action;
      render();
      if (focused) {
        root.querySelector<HTMLElement>(`[data-action="${focused}"]`)?.focus();
      }
    }
  };

  const openWarmupProgram = () => {
    const fromOnboarding = view === 'onboarding';
    clearViewMessage();
    beginViewIntent();
    warmupProgram.open({ tests: rangeTests, stored: warmupProgramState });
    programEpoch = -1;
    navigate('warmup-program');
    // A full screen opens from its top: the scroll of the screen it was opened from would hide its header.
    window.scrollTo(0, 0);
    if (fromOnboarding) {
      completeOnboarding();
    }
  };

  /** Leaves the program for Home: its sound and microphone are already stopped. */
  const leaveWarmupProgram = () => {
    warmupProgram.close();
    goToTab('home');
  };

  const requestWarmupProgramQuit = () => {
    if (view === 'warmup-program' && warmupProgram.requestQuit() === 'leave') {
      leaveWarmupProgram();
    }
  };

  const warmupProgramAction = (action: string): boolean => {
    switch (action) {
      case 'open-warmup-program':
        openWarmupProgram();
        return true;
      case 'close-warmup-program':
        requestWarmupProgramQuit();
        return true;
      case 'warmup-start':
        warmupProgram.start();
        return true;
      case 'warmup-skip':
        warmupProgram.skip();
        return true;
      case 'warmup-pause':
        warmupProgram.pause();
        return true;
      case 'warmup-resume':
        warmupProgram.resume();
        return true;
      case 'warmup-stop-here':
        warmupProgram.stopHere();
        return true;
      case 'warmup-retry':
        warmupProgram.retry();
        return true;
      case 'warmup-quit-no':
        warmupProgram.cancelQuit();
        return true;
      case 'warmup-quit-yes':
        if (view === 'warmup-program') {
          warmupProgram.confirmQuit();
          leaveWarmupProgram();
        }
        return true;
      case 'warmup-find-range':
        if (view === 'warmup-program') {
          openRangeTest('warmup');
        }
        return true;
      case 'warmup-home':
        if (view === 'warmup-program') {
          leaveWarmupProgram();
        }
        return true;
      case 'warmup-practice': {
        const song = lastPracticeSong();
        if (view === 'warmup-program' && song !== null) {
          warmupProgram.close();
          openTemplateInPractice(song.id);
        }
        return true;
      }
      default:
        return false;
    }
  };

  /** A take waits or is recorded, whichever kind: the range test cannot be opened from Practice meanwhile. */
  const recordingInProgress = () => recordingState !== 'idle' || recordingActive || recordingBusy || recordingToggling;

  /** The key the range of the current Practice recommends, or null without a reference or a measured range. */
  const keyChipNow = (): KeyChipState => {
    const template = practiceTemplate;
    if (view !== 'practice' || template.type !== 'song' || template.youtube || !template.id) {
      return { kind: 'none' };
    }
    const range = practiceRangeOf(template);
    const extent = referenceExtent(template.referencePitches ?? [], range ? { startSec: range.startSec, endSec: range.endSec } : null);
    if (extent === null) {
      return { kind: 'none' };
    }
    const current = currentRangeTest(rangeTests);
    if (current === null) {
      return { kind: 'find', disabled: recordingInProgress() };
    }
    const semitones = recommendKey(extent, current);
    if (semitones === null) {
      return { kind: 'none' };
    }
    const pressed = semitones === template.semitoneShift;
    return { kind: 'recommend', semitones, pressed, disabled: pressed || !pitchShiftEnabled };
  };

  /** The key row of a YouTube song: the recommended key of the range its reference holds, or where to find the range (redesign §6 R3-5). */
  const youtubeKeyChipNow = (): YouTubeKeyChip => {
    const template = practiceTemplate;
    if (view !== 'practice' || template.type !== 'song' || !template.youtube || !template.id) {
      return { kind: 'sentence' };
    }
    const range = practiceRangeOf(template);
    const extent = referenceExtent(template.referencePitches ?? [], range ? { startSec: range.startSec, endSec: range.endSec } : null);
    if (extent === null) {
      return { kind: 'sentence' };
    }
    const current = currentRangeTest(rangeTests);
    if (current === null) {
      return { kind: 'find', disabled: recordingInProgress() };
    }
    const semitones = recommendKey(extent, current);
    return semitones === null || semitones === 0 ? { kind: 'sentence' } : { kind: 'recommend', semitones };
  };

  /** The key the blocked video of a YouTube song is searched at: the recommended key of its first saved section with a note, else of the song. */
  const searchKeyWordNow = (): string => {
    const template = practiceTemplate;
    if (view !== 'practice' || template.type !== 'song' || !template.youtube) {
      return '';
    }
    return mrSearchKeyWord(searchKeyOf(template.referencePitches ?? [], practiceSections, currentRangeTest(rangeTests)));
  };

  // The release of the take the reference of a YouTube song's range is made from (redesign §6 R3-5): asking, writing, failed.
  let guideRelease: GuideReleasePhase = 'idle';
  let releaseAttempt = 0;

  /** The range whose take notes a release removes: the current range, or the whole song while no range is chosen. */
  const guideSectionNow = (): { startSec: number; endSec: number } => {
    const range = practiceRangeOf(practiceTemplate);
    return range ? { startSec: range.startSec, endSec: range.endSec } : { startSec: 0, endSec: Number.POSITIVE_INFINITY };
  };

  /** The state of the release row, or null while the current range holds no note made from a take. */
  const guideReleaseNow = (): GuideReleasePhase | null => {
    const template = practiceTemplate;
    if (view !== 'practice' || template.type !== 'song' || !template.youtube || !template.id) {
      return null;
    }
    return hasReferenceNoteInSection(template.referencePitches ?? [], guideSectionNow(), 'take') ? guideRelease : null;
  };

  const refreshKeyChip = () => {
    if (practiceTemplate.youtube) {
      updateYouTubeKeyRow(root, locale, youtubeKeyChipNow());
      updateGuideReleaseRow(root, locale, guideReleaseNow());
      return;
    }
    updateKeyChip(root, locale, keyChipNow());
  };

  /**
   * The chip follows what it is made from (the reference, the range, the key, the stored range) while S4a
   * is open; a closed S4a is made again when it opens, and a redraw makes it anyway.
   */
  const refreshKeyChipInSheet = () => {
    if (openSheet !== null) {
      refreshKeyChip();
    }
  };

  /** The key the result of the test suggests for the song Practice was opened from, with whether it can be applied. */
  const rangeRecommendation = (): { semitones: number; canApply: boolean } | null => {
    const saved = rangeTest.state().saved;
    if (rangeOrigin.kind !== 'practice' || rangeOrigin.song === null || saved === null) {
      return null;
    }
    const semitones = recommendKey(referenceExtent(rangeOrigin.song.references, rangeOrigin.song.section), saved);
    return semitones === null ? null : { semitones, canApply: pitchShiftEnabled && !rangeOrigin.song.youtube };
  };

  const rangeScreenState = (): RangeTestScreenState => ({
    locale,
    notation: noteNotation,
    test: rangeTest.state(),
    recommendation: rangeRecommendation(),
    share: options.onShareRange ? { phase: rangeShare?.phase ?? 'idle', status: rangeShare?.status ?? 'none' } : undefined
  });

  /** Makes the card of the result of this session; a card that fails to be made is made again at the next press. */
  const prepareRangeCard = (session: RangeShareSession) => {
    session.card = 'pending';
    session.request = null;
    const made = new Promise<ShareRequest>((resolve) => {
      if (!options.onPrepareRangeShare) {
        throw new Error('No maker for the card of a range result.');
      }
      resolve(options.onPrepareRangeShare({ test: session.test, locale, notation: noteNotation }));
    });
    session.made = made.then(
      (request) => {
        session.card = 'ready';
        session.request = request;
        return request;
      },
      () => {
        session.card = 'failed';
        return null;
      }
    );
  };

  const endRangeShare = () => {
    rangeShare?.abort.abort();
    rangeShare = null;
  };

  /** The share of the result on screen: begun when a result opens, ended when it is left or replaced by another one. */
  const syncRangeShare = () => {
    const state = rangeTest.state();
    const test = rangeTest.isOpen && state.phase === 'result' ? state.saved : null;
    if ((rangeShare?.test ?? null) === test) {
      return;
    }
    endRangeShare();
    if (test !== null && options.onShareRange) {
      const session: RangeShareSession = { test, abort: new AbortController(), phase: 'idle', status: 'none', card: 'pending', request: null, made: Promise.resolve(null) };
      rangeShare = session;
      prepareRangeCard(session);
    }
  };

  /** Hands the card to the share port in the call of the press, so that the web keeps its user activation. */
  const startRangeShare = (session: RangeShareSession, request: ShareRequest) => {
    session.phase = 'sharing';
    const sharing = new Promise<ShareOutcome>((resolve) => {
      if (!options.onShareRange) {
        throw new Error('No share for a range result.');
      }
      resolve(options.onShareRange(request, session.abort.signal));
    });
    applyRangeTest();
    const settle = (status: RangeShareSession['status']) => {
      // A share of a result that was left ends without a word.
      if (rangeShare !== session) {
        return;
      }
      session.phase = 'idle';
      session.status = status;
      applyRangeTest();
    };
    sharing.then(
      (outcome) => settle(outcome === 'downloaded' ? 'saved' : 'none'),
      () => settle('failed')
    );
  };

  const shareRange = () => {
    const session = rangeShare;
    if (view !== 'range-test' || session === null || session.phase !== 'idle') {
      return;
    }
    session.status = 'none';
    if (session.card === 'ready' && session.request !== null) {
      startRangeShare(session, session.request);
      return;
    }
    session.phase = 'preparing';
    // A card that already failed is made again by this press; one that fails while this press waits for it gets the same one more try.
    const remade = session.card === 'failed';
    if (remade) {
      prepareRangeCard(session);
    }
    applyRangeTest();
    shareWhenMade(session, remade);
  };

  const shareWhenMade = (session: RangeShareSession, remade: boolean) => {
    void session.made.then((request) => {
      if (rangeShare !== session) {
        return;
      }
      if (request === null && !remade) {
        prepareRangeCard(session);
        shareWhenMade(session, true);
        return;
      }
      if (request === null) {
        session.phase = 'idle';
        session.status = 'failed';
        applyRangeTest();
        return;
      }
      startRangeShare(session, request);
    });
  };

  /** Shows what the test changed: the live parts in place, or the screen again when its build changed. */
  const applyRangeTest = () => {
    syncRangeShare();
    if (view !== 'range-test' || !rangeTest.isOpen) {
      return;
    }
    if (!updateRangeTestLive(root, rangeScreenState())) {
      const focused = root.querySelector<HTMLElement>(':focus')?.dataset.action;
      render();
      if (focused) {
        root.querySelector<HTMLElement>(`[data-action="${focused}"]`)?.focus();
      }
    }
  };

  const showRangeTest = (origin: RangeTestOrigin) => {
    rangeOrigin = origin;
    // Opened while the app is in the background (Practice was still ending), the microphone waits for the return.
    rangeTest.open(currentRangeTest(rangeTests), root.ownerDocument.visibilityState === 'hidden');
    navigate('range-test');
    // A full screen opens from its top: the scroll of the screen it was opened from would hide its header.
    window.scrollTo(0, 0);
  };

  /**
   * Opens the range test. From Practice it first waits for Practice to end as End practice does (the song's sound and
   * the microphone stop), so the test never opens the microphone before that ended; it does not open while a take
   * waits or any recording runs, nor when a recording's result opened instead.
   */
  const openRangeTest = (kind: RangeTestOrigin['kind']) => {
    if (kind !== 'practice') {
      beginViewIntent();
      showRangeTest({ kind });
      return;
    }
    const template = practiceTemplate;
    if (view !== 'practice' || !template.id || recordingInProgress() || practiceLeavePending) {
      return;
    }
    const origin: RangeTestOrigin = {
      kind: 'practice',
      templateId: template.id,
      song: template.type === 'song'
        ? { youtube: template.youtube !== undefined, references: template.referencePitches ?? [], section: practiceRangeStored ? { startSec: practiceRangeStored.startSec, endSec: practiceRangeStored.endSec } : null }
        : null
    };
    const isLatestIntent = beginViewIntent();
    practiceLeavePending = true;
    void Promise.resolve(options.onLeavePractice?.())
      .then((shouldNavigate) => {
        if (!isLatestIntent()) {
          return;
        }
        if (shouldNavigate ?? true) {
          showRangeTest(origin);
        } else {
          practiceLeavePending = false;
          scheduleShareProcessing();
        }
      })
      .catch((error: unknown) => {
        if (isLatestIntent()) {
          practiceLeavePending = false;
          setPracticeMessage(messageFromError(error, uiFeedbackMessage(locale, 'leave-recording-failed'), locale));
          scheduleShareProcessing();
        }
      });
  };

  /** Goes back to where the test was opened from; Practice opens again with the song's saved range, key and tempo. */
  const closeRangeTest = (semitoneShift?: number) => {
    if (view !== 'range-test') {
      return;
    }
    const origin = rangeOrigin;
    rangeTest.close();
    if (origin.kind === 'settings') {
      openSettings();
    } else if (origin.kind === 'history') {
      openLibrary('history');
    } else if (origin.kind === 'warmup') {
      openWarmupProgram();
    } else {
      openTemplateInPractice(origin.templateId, undefined, { semitoneShift, onFailure: () => openLibrary() });
    }
    scheduleShareProcessing();
  };

  /** Moves the release row to a phase and puts the focus on what the student acts on next. */
  const setGuideRelease = (next: GuideReleasePhase) => {
    guideRelease = next;
    updateGuideReleaseRow(root, locale, guideReleaseNow());
    const target = next === 'confirm' ? '[data-action="cancel-guide-release"]' : '[data-action="release-guide"]';
    if (next !== 'saving') {
      root.querySelector<HTMLElement>(target)?.focus();
    }
  };

  /** Removes the notes made from a take from the current range once the student agreed; a failure keeps the row and says so. */
  const confirmGuideRelease = () => {
    const templateId = practiceTemplate.id;
    if (guideRelease !== 'confirm' || view !== 'practice' || !templateId) {
      return;
    }
    const section = guideSectionNow();
    const attempt = (releaseAttempt += 1);
    setGuideRelease('saving');
    // An answer of an earlier visit (S4a was closed and opened again, or left) must not touch a newer question.
    const current = () => releaseAttempt === attempt && guideRelease === 'saving';
    new Promise<void>((resolve) => {
      if (!options.onReleaseTakeGuide) {
        throw new Error('No writer for the guide reference of a take.');
      }
      resolve(options.onReleaseTakeGuide(templateId, section));
    }).then(
      () => {
        if (current()) {
          setGuideRelease('idle');
        }
      },
      () => {
        if (current()) {
          setGuideRelease('failed');
        }
      }
    );
  };

  /** The presses of the range test, the chip of S4a and the entries that open it. */
  const rangeTestAction = (action: string, target: HTMLElement): boolean => {
    switch (action) {
      case 'open-range-test': {
        const kind = target.closest<HTMLElement>('[data-range-origin]')?.dataset.rangeOrigin;
        if (kind === 'settings' || kind === 'history' || kind === 'practice') {
          openRangeTest(kind);
        }
        return true;
      }
      case 'apply-recommended-key': {
        const chip = keyChipNow();
        if (view === 'practice' && chip.kind === 'recommend' && !chip.disabled) {
          changePracticeKey(chip.semitones, options.onSemitoneSet?.(chip.semitones));
        }
        return true;
      }
      case 'close-range-test':
        closeRangeTest();
        return true;
      case 'release-guide':
        if (view === 'practice' && guideReleaseNow() !== null && guideRelease !== 'saving') {
          setGuideRelease('confirm');
        }
        return true;
      case 'cancel-guide-release':
        setGuideRelease('idle');
        return true;
      case 'confirm-guide-release':
        confirmGuideRelease();
        return true;
      case 'range-done':
        rangeTest.next();
        return true;
      case 'range-resume':
        rangeTest.resume();
        return true;
      case 'range-retry-microphone':
        rangeTest.retryMicrophone();
        return true;
      case 'range-share':
        shareRange();
        return true;
      case 'range-apply-key': {
        const recommendation = rangeRecommendation();
        if (view === 'range-test' && recommendation !== null && recommendation.canApply) {
          closeRangeTest(recommendation.semitones);
        }
        return true;
      }
      default:
        return false;
    }
  };

  const handleBack = (): 'handled' | 'exit' => {
    // While a song is being prepared, back is ignored too: the student stays where the song opens (redesign §4 R1-4).
    if (addingSong) {
      return 'handled';
    }
    // The ad choice is not skipped: the app goes to the background and the sheet stays to ask again (S12).
    if (adChoiceShown()) {
      beginViewIntent();
      return 'exit';
    }
    if (closeOpenDialog()) {
      return 'handled';
    }
    switch (view) {
      case 'onboarding':
        // ② and ③ go back a step; ① has nothing before it (redesign §4 R1-5).
        if (onboardingStep === 1) {
          beginViewIntent();
          return 'exit';
        }
        showOnboardingStep(onboardingStep === 3 ? 2 : 1);
        return 'handled';
      case 'my-songs':
      case 'history':
        goToTab('home');
        return 'handled';
      case 'practice':
        // A back while End practice is still tearing down is ignored, so Practice is left once.
        if (!practiceLeavePending) {
          openLibrary();
        }
        return 'handled';
      case 'settings':
        openLibrary();
        return 'handled';
      case 'range-test':
        closeRangeTest();
        return 'handled';
      case 'warmup-program':
        requestWarmupProgramQuit();
        return 'handled';
      case 'result-audio':
      case 'result-video':
      case 'take-review':
        if (resultOrigin === 'settings') {
          openSettings();
        } else {
          openLibrary();
        }
        return 'handled';
      case 'home':
      case 'launch':
        // The app goes to the background: a template load still pending must not navigate there.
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

  /** The presses of the onboarding steps (redesign §4 R1-5); ③'s starts are Home's. Returns whether it took the press. */
  const onboardingAction = (action: string): boolean => {
    switch (action) {
      case 'onboarding-next':
        showOnboardingStep(2);
        return true;
      case 'onboarding-later':
        showOnboardingStep(3);
        return true;
      case 'onboarding-allow-microphone':
        requestOnboardingMicrophone();
        return true;
      case 'onboarding-skip':
      case 'onboarding-home':
        leaveOnboardingToHome();
        return true;
      case 'onboarding-youtube-link':
        // As Home's YouTube tile does: the add-song sheet on Home, on its link field; a due ad choice asks first
        // (redesign §7 R2-2).
        leaveOnboardingToHome();
        if (adChoiceShown()) {
          linkSheetAfterAdChoice = true;
        } else {
          openAddSongSheet('link');
        }
        return true;
      default:
        return false;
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
      case 'open-history':
        goToTab('history');
        return true;
      case 'history-more':
        historyPages += 1;
        render();
        return true;
      case 'pick-song-file':
        // The system file picker opens at once from the tile or the sheet's file row; a picked file arrives as a change.
        root.querySelector<HTMLInputElement>('input[data-song-file-input]')?.click();
        return true;
      case 'start-free-sing':
        startFreeSing();
        return true;
      case 'open-add-song-sheet':
        openAddSongSheet();
        return true;
      case 'open-youtube-link-sheet':
        openAddSongSheet('link');
        return true;
      case 'open-youtube-link':
        openYouTubeLink(root.querySelector<HTMLInputElement>('[data-sheet="add-song"] input[name="youtube-link"]')?.value ?? '');
        return true;
      case 'open-copied-youtube-link':
        if (copiedVideoId !== null) {
          addYouTubeSong(copiedVideoId);
        }
        return true;
      case 'open-copied-text':
        openCopiedText();
        return true;
      case 'open-mr-catalog':
      case 'close-mr-catalog':
      case 'retry-mr-catalog':
      case 'open-mr-song':
        return catalogAction(action, target);
      default:
        return songRowAction(action, target);
    }
  };

  /** The presses of the popular-song MR list of the add-song sheet (redesign §7 R2-3); none does anything while the sheet is not open. */
  const catalogAction = (action: string, target: HTMLElement): boolean => {
    if (!addSongSheetShown()) {
      return true;
    }
    switch (action) {
      case 'open-mr-catalog':
        showCatalogScreen('list');
        return true;
      case 'close-mr-catalog':
        showCatalogScreen('link');
        return true;
      case 'retry-mr-catalog':
        startCatalogRead();
        redrawCatalogBody();
        // The retry button is gone with the failure line: the focus goes to the field of the list that is drawn.
        root.querySelector<HTMLElement>('[data-sheet="add-song"] input[name="mr-search"]')?.focus();
        return true;
      default:
        openCatalogSong(target);
        return true;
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

  /** The presses of a YouTube song's Practice (redesign §7 R2-1): its panel's retry and its S4a tempo choices. */
  const youtubeAction = (action: string, target: HTMLElement): boolean => {
    switch (action) {
      case 'retry-youtube-player':
        options.onRetryYouTubePlayer?.();
        return true;
      case 'set-tempo-rate': {
        const percent = Number(target.closest<HTMLElement>('[data-tempo-percent]')?.dataset.tempoPercent);
        if (!youtubePlaybackRates.some((rate) => Math.round(rate * 100) === percent) || percent === practiceTempoPercent) {
          return true;
        }
        practiceTempoPercent = percent;
        updatePracticeTempo(root, practiceTempoPercent, pitchShiftEnabled);
        if (playbackState === 'playing') {
          setPracticeMessage(uiFeedbackMessage(locale, 'queued-tempo', { tempoPercent: practiceTempoPercent }), true);
        }
        savePracticePlayback('tempo', options.onTempoRateChange?.(practiceTempoPercent / 100));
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
    if (seekCompareGraph(event)) {
      return;
    }
    const action = target.closest<HTMLElement>('[data-action]')?.dataset.action;
    if (!action) {
      return;
    }
    // While a song is being prepared, Home, My songs, onboarding and Practice (where a YouTube song's panel adds one)
    // take no press at all (redesign §4 R1-4, R1-5, §7 R2-1).
    if (addingSong && (isTabView(view) || view === 'onboarding' || view === 'practice')) {
      return;
    }
    // Only the ad choice sheet takes a press while it asks, and only an open Settings sheet while it is open, also
    // where the browser has no inert support.
    if (adChoiceShown() && !target.closest('[data-sheet="ad-choice"]')) {
      return;
    }
    if (view === 'settings' && settingsSheet !== null && !target.closest(`[data-sheet-layer="${settingsSheet}"]`)) {
      return;
    }
    if (view === 'onboarding' && onboardingAction(action)) {
      return;
    }
    // The screen behind an open practice sheet takes no taps, also where the browser has no inert support; nor does a
    // YouTube song's panel, whose buttons open the add-song sheet and the file picker.
    if (openSheet !== null && target.closest('[data-practice-screen]')) {
      return;
    }
    if (takeCompareAction(action, target)) {
      return;
    }
    if (rangeTestAction(action, target)) {
      return;
    }
    if (warmupProgramAction(action)) {
      return;
    }
    if (action === 'take-share') {
      pressTakeShare();
      return;
    }
    if (action === 'take-share-cancel') {
      cancelTakeShare();
      return;
    }
    if (takeReviewAction(action, target)) {
      return;
    }
    if (libraryAction(action, target)) {
      return;
    }
    if (practiceLeavePending && (action === 'toggle-playback' || action === 'retry-microphone' || action === 'toggle-recording' || action === 'confirm-start-recording')) {
      return;
    }
    if (youtubeAction(action, target)) {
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
      if (isTabView(view)) {
        closeAddSongSheet();
        return;
      }
      if (view === 'settings') {
        closeSettingsSheet();
        return;
      }
      closePracticeSheet();
      return;
    }
    if (action === 'open-earphone-guide') {
      openSettingsSheet('earphone');
      return;
    }
    if (action === 'open-language-sheet') {
      openSettingsSheet('language');
      return;
    }
    if (action === 'open-third-party-notices') {
      // The link names the file; the app shows it in a sheet and never leaves the page (redesign §4 S11 about group).
      event.preventDefault();
      readThirdPartyNotices();
      openSettingsSheet('notices');
      return;
    }
    if (action === 'retry-third-party-notices') {
      readThirdPartyNotices();
      render();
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
      // Onboarding follows the launch gate on a first launch (redesign §4 R1-5).
      navigate(onboardingPending ? 'onboarding' : 'home');
      return;
    }
    if (action === 'choose-ad-consent') {
      const chosen = target.closest<HTMLElement>('[data-ad-consent]')?.dataset.adConsent;
      if (chosen === 'accepted' || chosen === 'declined') {
        chooseAdConsent(chosen);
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
          invalidateHomeTakes();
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
            showCurrentViewMessage(recordingDeletionFailureMessage(error, deleting.hasVideo));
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
      // Deleting everything supersedes a pending saved-recording open (truthfulness 6). A share waits through the
      // reload that follows a deletion or a failed one, and is lost with the page (redesign §7 R2-2); a blocked
      // deletion keeps the page, and the share is handled then.
      const isLatestIntent = beginViewIntent();
      viewOpening = isLatestIntent;
      void Promise.resolve(options.onDeleteAllData?.())
        .then(() => {
          // The page is reloading into its initial state (launch readiness LR-6). A history traversal from here would
          // cancel that reload in the browser, so the web history entry stays for the next load to tidy.
          backHistory.dispose();
          pageReloading = true;
          allDataDeletionPending = false;
          savedRecordings = [];
          render();
        })
        .catch((error: unknown) => {
          if (isDeleteDatabaseBlockedError(error)) {
            endViewOpening(isLatestIntent);
          } else {
            pageReloading = true;
          }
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
        // A choice made in the language sheet closes it and hands focus back to the row that opened it.
        const fromSheet = settingsSheet === 'language';
        settingsSheet = null;
        render();
        if (fromSheet) {
          root.querySelector<HTMLElement>('[data-action="open-language-sheet"]')?.focus();
        }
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
      // pending open of the deleted template is dropped, and it stays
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
        trackViewOpening(isLatestIntent, Promise.resolve(options.onRecoverRecording?.(recordingId))
          .then((partial) => {
            if (partial) {
              invalidateHomeTakes();
            }
            if (partial && isLatestIntent()) {
              showRecording(partial, URL.createObjectURL(partial.blob), 'tab');
            }
          })
          .catch((error: unknown) => {
            if (isLatestIntent()) {
              setMessage(messageFromError(error, uiFeedbackMessage(locale, 'recording-recover-failed'), locale));
            }
          }));
      }
      return;
    }
    if (action === 'discard-recoverable-recording') {
      const recordingId = target.closest<HTMLElement>('[data-recording-id]')?.dataset.recordingId;
      if (recordingId) {
        // Discarding from a result page leaves it for Home; from Home it only updates the list.
        const isLatestIntent = isResultView(view) ? beginViewIntent() : null;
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
    if (action === 'toggle-playback') {
      pressTransportPlay();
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
        const picked = segmentForStorage({ startSec: section.startSec, endSec: section.endSec, sourceDurationSec: range.sourceDurationSec });
        if (temporaryRange) {
          endTemporaryRange({ becomes: picked });
        } else {
          changePracticeRange(picked);
        }
      }
      return;
    }
    if (action === 'end-temporary-range') {
      endTemporaryRange();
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
      changePracticeKey(semitoneShift, action === 'reset-key' ? options.onResetSemitone?.() : options.onSemitoneChange?.(action === 'shift-down' ? -1 : 1));
      return;
    }
    if (action === 'loop-count-down' || action === 'loop-count-up' || action === 'rest-down' || action === 'rest-up') {
      const loopStep = action === 'loop-count-down' ? -1 : action === 'loop-count-up' ? 1 : 0;
      const restStep = action === 'rest-down' ? -REST_SECONDS_STEP : action === 'rest-up' ? REST_SECONDS_STEP : 0;
      const loopCount = Math.max(LOOP_COUNT_MIN, Math.min(LOOP_COUNT_MAX, practiceTemplate.loopCount + loopStep));
      const restSeconds = Math.max(REST_SECONDS_MIN, Math.min(REST_SECONDS_MAX, practiceTemplate.restSeconds + restStep));
      // A step being saved holds every repeat button until it ends, through a redraw too.
      if (repeatSaving && repeatSaving.templateId === practiceTemplate.id) {
        return;
      }
      if (loopCount !== practiceTemplate.loopCount || restSeconds !== practiceTemplate.restSeconds) {
        saveRepeatSettings(loopCount, restSeconds, action);
      }
      return;
    }
    if (action === 'viewport-highest-down' || action === 'viewport-highest-up' || action === 'viewport-highest-auto') {
      applyViewportHighest(action === 'viewport-highest-auto'
        ? null
        : steppedViewportHighest(fixedPitchHighestMidi, pitchViewport.highMidi, action === 'viewport-highest-down' ? -1 : 1), action);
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
      const singsAgain = singAgainStage === 'asked';
      singAgainStage = null;
      recordingPreflightVisible = false;
      render();
      if (practiceMicrophoneState === 'ready') {
        if (singsAgain) {
          runRecordingToggle(playUnlessPlaying);
        } else {
          runRecordingToggle();
        }
      }
      flushPendingTakeReview();
      return;
    }
    if (action === 'cancel-recording-preflight') {
      cancelRecordingPreflight();
      return;
    }
    if (action === 'toggle-recording') {
      if (recordingBusy) {
        return;
      }
      // The question of a new recording comes only from idle; a press while the record mode is on turns it off, and a
      // press while a free recording runs saves it.
      if (recordingState === 'idle') {
        recordingPreflightVisible = true;
        render();
        return;
      }
      runRecordingToggle();
      return;
    }
    if (action === 'set-recording-mode' && recordingState === 'idle') {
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
          invalidateHomeTakes();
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
          setResultMessage(recordingDeletionFailureMessage(error, deleting.hasVideo));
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
    forgetTemporaryRange();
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
  const openTemplateInPractice = (templateId: string, fromTake?: TakeToPractice, after?: { semitoneShift?: number; onFailure?: () => void }) => {
    clearViewMessage();
    const isLatestIntent = beginTemplateLoadIntent();
    trackViewOpening(isLatestIntent, Promise.resolve(options.onOpenTemplate?.(templateId))
      .then((template) => {
        if (!isLatestIntent()) {
          return;
        }
        if (!template) {
          after?.onFailure?.();
          return;
        }
        setPracticeTemplate(template);
        activeReferenceSemitoneShift = template.semitoneShift;
        singAgainStage = fromTake?.singAgain ? 'waiting-for-microphone' : null;
        navigate('practice');
        reportPracticeOpened(template);
        if (fromTake) {
          hangTakeRange(fromTake);
        }
        if (after?.semitoneShift !== undefined && after.semitoneShift !== practiceTemplate.semitoneShift) {
          // The recommended key of the range test (redesign §6 R3-4): set as the chip of S4a sets it.
          changePracticeKey(after.semitoneShift, options.onSemitoneSet?.(after.semitoneShift));
        }
      })
      .catch((error: unknown) => {
        if (isLatestIntent()) {
          after?.onFailure?.();
          setMessage(messageFromError(error, uiFeedbackMessage(locale, 'template-open-failed'), locale));
        }
      }));
  };

  /**
   * The range a past take is practised on in the Practice just opened for it (redesign §6 R3-2): one second either side
   * of its spot, or its section when that differs from the song's current range (0.05 s); the song keeps its own key and tempo.
   */
  const hangTakeRange = (fromTake: TakeToPractice) => {
    const range = practiceRangeOf(practiceTemplate);
    if (!range) {
      return;
    }
    if (fromTake.spotSec !== null) {
      beginTemporaryRange(temporarySegment(fromTake.spotSec, fromTake.section, range.sourceDurationSec), false);
    } else if (!sameSection(range, fromTake.section)) {
      beginTemporaryRange({ startSec: fromTake.section.startSec, endSec: fromTake.section.endSec, sourceDurationSec: range.sourceDurationSec }, false);
    }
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
    updatePracticeTemporary(root, temporaryRange);
    updateSectionPanel();
    refreshKeyChipInSheet();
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
        // A temporary range stays; ending it goes back to the stored one.
        if (temporaryRange) {
          rangeBeforeTemporary = practiceRangeStored;
        } else {
          practiceTemplate = { ...practiceTemplate, segment: practiceRangeStored };
        }
        updateRestDisplay();
        refreshPracticeRange();
        // The reverted move no longer waits for the next pass, also when a queued key notice hides it and would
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
   * so the session plays it right there and it is saved to the song (Practice range fine-tune 2-4, redesign §5-5 R1-3,
   * a move plays right there). A range equal to the current one changes and saves nothing.
   */
  const changePracticeRange = (segment: Segment | null) => {
    const templateId = practiceTemplate.id;
    const range = practiceRangeOf(practiceTemplate);
    if (!templateId || !range || sameRange(range, practiceRange(segment, range.sourceDurationSec))) {
      refreshPracticeRange();
      return;
    }
    if (temporaryRange) {
      showTemporaryRange(templateId, practiceRange(segment, range.sourceDurationSec));
      return;
    }
    practiceTemplate = { ...practiceTemplate, segment };
    updateRestDisplay();
    showPracticeFailure('');
    refreshPracticeRange();
    savePracticeRange(templateId, segment);
  };

  /** Plays a temporary range right there and shows it; nothing is stored (redesign §6 R3-2). */
  const showTemporaryRange = (templateId: string, segment: Segment, playsNow = true) => {
    practiceTemplate = { ...practiceTemplate, segment };
    updateRestDisplay();
    showPracticeFailure('');
    refreshPracticeRange();
    options.onTemporaryRangeChange?.(templateId, segment, rangeBeforeTemporary, playsNow);
  };

  /**
   * Hangs a temporary range over the current one; another one hanging is replaced and the original range is kept. A
   * range hung on a song just opened for a past take (`playsNow` false) waits for the student's play.
   */
  const beginTemporaryRange = (segment: Segment, playsNow = true) => {
    const templateId = practiceTemplate.id;
    if (!templateId || !practiceRangeOf(practiceTemplate)) {
      return;
    }
    if (!temporaryRange) {
      temporaryRange = true;
      rangeBeforeTemporary = practiceTemplate.segment ?? null;
    }
    showTemporaryRange(templateId, segment, playsNow);
  };

  /**
   * Ends the temporary range: the range it replaced plays right there again. With `becomes` the range that goes on is
   * that one instead (a section picked, the range saved as a section): one move from the range shown, which is stored
   * unless it already is the stored one.
   */
  const endTemporaryRange = (settlesOn?: { becomes: Segment | null }) => {
    const templateId = practiceTemplate.id;
    if (!temporaryRange || !templateId) {
      return;
    }
    const stored = rangeBeforeTemporary;
    const next = settlesOn ? settlesOn.becomes : stored;
    temporaryRange = false;
    practiceTemplate = { ...practiceTemplate, segment: next };
    options.onTemporaryRangeChange?.(templateId, null, next);
    if (settlesOn) {
      showPracticeFailure('');
    }
    updateRestDisplay();
    refreshPracticeRange();
    const range = practiceRangeOf(practiceTemplate);
    if (settlesOn && range && !sameRange(practiceRange(stored, range.sourceDurationSec), practiceRange(next, range.sourceDurationSec))) {
      savePracticeRange(templateId, next);
    }
  };

  /** Forgets a temporary range with the visit that had it; the wiring drops its own with the visit. */
  const forgetTemporaryRange = () => {
    if (temporaryRange) {
      practiceTemplate = { ...practiceTemplate, segment: rangeBeforeTemporary };
    }
    temporaryRange = false;
    rangeBeforeTemporary = null;
  };

  /** Moves a range edge 0.1 s; the session plays it right there (Practice range fine-tune 2, 3). */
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
    fitRangeSheetScrollPadding();
    control?.focus();
    if (selection && control instanceof HTMLInputElement) {
      control.setSelectionRange(selection.start, selection.end, selection.direction);
    }
  };

  /**
   * Saves the whole saved-section list of the song in Practice in the background; the sheet shows it at once. A
   * result that settles after the student left only lists it (Failure visibility 5); a failure shows the stored list
   * again and says it was not saved. `onSaved` runs only when the list was stored and the student is still in the visit.
   */
  const savePracticeSections = (sections: SavedSection[], onSaved?: () => void) => {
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
        onSaved?.();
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
    // The temporary range becomes the range of the new section once the section is stored (redesign §6 R3-2); a section
    // that is not stored leaves the temporary range hanging and nothing of it written.
    const becomesRange = temporaryRange
      ? () => endTemporaryRange({ becomes: segmentForStorage(range) })
      : undefined;
    savePracticeSections([...practiceSections, { id: crypto.randomUUID(), name, startSec: range.startSec, endSec: range.endSec, memo: '' }], becomesRange);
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
  /**
   * Saves a step of the repeats or the rest (redesign 2026-11 practice sheet stepper amendment, owner feedback 10). The stepper
   * shows the new value at once and every repeat button is off until the save ends; a failed save puts the saved
   * values back and says so. While playing, the new count waits for the next pass boundary (redesign §4 R1-6).
   */
  const saveRepeatSettings = (loopCount: number, restSeconds: number, action: string) => {
    const previousTemplate = practiceTemplate;
    const templateId = practiceTemplate.id;
    const token = ++repeatSaveToken;
    const pressed = root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`);
    const hadFocus = pressed !== null && document.activeElement === pressed;
    repeatSaving = { token, templateId, loopCount, restSeconds };
    updateRepeatSteppers(root, locale, loopCount, restSeconds, true);
    const page = viewGeneration;
    const persist = options.onPracticeRepeatSettingsChange
      ? options.onPracticeRepeatSettingsChange({ loopCount, restSeconds })
      : { ...previousTemplate, loopCount, restSeconds } as PracticeTemplate;
    void Promise.resolve(persist)
      .then((saved) => {
        // Saved but not listed again: the value stays and the app lists it itself (redesign §4 R1-6).
        const staleList = 'listRefresh' in saved;
        const updatedTemplate = staleList ? saved.template : saved;
        if (staleList) {
          templates = templates.map((listed) => (listed.id === updatedTemplate.id
            ? { ...listed, loopCount: updatedTemplate.loopCount, restSeconds: updatedTemplate.restSeconds }
            : listed));
        }
        // A save that ends after another song was opened changes only the list, never the song open now.
        if (practiceTemplate.id !== templateId) {
          return;
        }
        practiceTemplate = {
          ...practiceTemplate,
          loopCount: updatedTemplate.loopCount,
          restSeconds: updatedTemplate.restSeconds
        };
        // Not playing (paused, or stopped in Practice), the run shows the new count at once, never below the pass
        // shown or the pass a paused rest leads to; while playing it waits for the next pass boundary (redesign §4 R1-6).
        if (playbackState !== 'playing' && activePracticeTotalPasses !== null) {
          activePracticeTotalPasses = Math.max(restCountdown?.nextPass ?? currentPracticePass, practiceTemplate.loopCount);
        }
        const visibleTotalPasses = activePracticeTotalPasses ?? practiceTemplate.loopCount;
        currentPracticePass = normalizePracticePass(currentPracticePass, visibleTotalPasses);
        updatePracticeStage(root, visibleTotalPasses, currentPracticePass, locale);
        updateRestDisplay();
        if (page !== viewGeneration) {
          return;
        }
        const staleNotice = uiFeedbackMessage(locale, 'repeat-settings-list-stale');
        if (staleList) {
          showPracticeFailure(staleNotice);
        } else if (practiceFailureMessage === staleNotice) {
          // The list was read again after this save, so its stale notice no longer applies (redesign §4 R1-6).
          showPracticeFailure('');
        }
      })
      .catch((error: unknown) => {
        setPracticeMessage(messageFromError(error, uiFeedbackMessage(locale, 'repeat-settings-save-failed'), locale));
      })
      .finally(() => {
        if (repeatSaving?.token === token) {
          repeatSaving = null;
        }
        if (practiceTemplate.id !== templateId) {
          return;
        }
        // The steppers show what is saved: the new values, or the ones before a failed save.
        updateRepeatSteppers(root, locale, practiceTemplate.loopCount, practiceTemplate.restSeconds, false);
        // The buttons went off while saving, which took the keyboard focus from the one pressed: it goes back to it,
        // or, at the end of its range, to the other step of the same value.
        const active = document.activeElement;
        if (hadFocus && openSheet === 'practice-settings' && (active === null || active === document.body)) {
          const again = root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`);
          (again && !again.disabled ? again : root.querySelector<HTMLButtonElement>(`[data-action="${STEPPER_OTHER_STEP[action]}"]`))?.focus();
        }
      });
  };

  /**
   * Fixes the practice high note, or goes back to automatic, in place: the chart, the value, the step buttons and the
   * status change without a redraw of the sheet, so the value stays the one read out and the focus stays on the sheet.
   */
  const applyViewportHighest = (fixed: number | null, action: string) => {
    const pressed = root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`);
    const hadFocus = pressed !== null && document.activeElement === pressed;
    fixedPitchHighestMidi = fixed;
    pitchViewport = fixed === null ? createPitchViewport() : createFixedPitchViewport(fixed);
    updateLivePitchChart();
    updateViewportHighestControls(root, locale, fixed, pitchViewport, (midi) => formatNoteName(midi, { locale, notation: noteNotation }));
    // A step that turned itself off (an end of the list, or automatic again) hands the focus to the other step.
    if (hadFocus && pressed.disabled) {
      root.querySelector<HTMLButtonElement>(`[data-action="${STEPPER_OTHER_STEP[action]}"]`)?.focus();
    }
  };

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
          refreshKeyChip();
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

  /**
   * Sets the key of the song in Practice (the key buttons, the reset and the recommended key chip): it shows at once,
   * plays from the next repetition and is saved like any key chosen in S4a.
   */
  const changePracticeKey = (semitoneShift: number, saving: Promise<PracticeSaveResult> | PracticeSaveResult | void) => {
    const previousShift = practiceTemplate.semitoneShift;
    practiceTemplate = { ...practiceTemplate, semitoneShift };
    updatePracticeKey(root, practiceTemplate.semitoneShift, locale);
    updatePracticeKeyPending();
    updateRestDisplay();
    updateQueuedKeyMessage(previousShift);
    refreshKeyChip();
    savePracticePlayback('key', saving);
  };

  const onChange = (event: Event) => {
    const input = event.target as HTMLInputElement;
    if (input.matches('[data-song-file-input]')) {
      // Emptied at once, so picking the same file again after a failure is a change again (redesign §4 R1-4).
      const file = input.files?.[0] ?? null;
      input.value = '';
      if (file && !addingSong) {
        addSongFromFile(file, addSongSheetShown() ? 'sheet' : view === 'onboarding' ? 'onboarding' : view === 'practice' ? 'practice' : 'home');
      }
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
    if (input.name === 'section-name' || input.name === 'section-memo') {
      if (!replacingPage) {
        commitSectionField(input.name === 'section-name' ? 'name' : 'memo', input.value);
      }
      return;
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
    if (input.name === 'youtube-link') {
      youtubeLinkDraft = input.value;
      return;
    }
    if (input.name === 'mr-search') {
      // Only the list under the field is drawn again, so the field keeps its focus and a Korean composition.
      catalogQuery = input.value;
      renewStaleCatalog();
      redrawCatalogBody();
    }
  };

  const onKeydown = (event: KeyboardEvent) => {
    const openedSheet = openSheet
      ?? (isTabView(view) && addSongSheetOpen ? 'add-song' : null)
      ?? (adChoiceShown() ? 'ad-choice' : null)
      ?? (view === 'settings' ? settingsSheet : null);
    const sheet = takeCompare.isOpen
      ? root.querySelector<HTMLElement>('[data-compare-layer]')
      : openedSheet ? root.querySelector<HTMLElement>(`[data-sheet="${openedSheet}"]`) : null;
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
    if (input.name === 'youtube-link') {
      if (event.isComposing || event.keyCode === 229 || addingSong) {
        return;
      }
      event.preventDefault();
      openYouTubeLink(input.value);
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


  // The details of the take result open and close without a bubbling event; a redraw keeps the choice (redesign §6 R3-2).
  const onDetailsToggle = (event: Event) => {
    const details = event.target;
    if (details instanceof HTMLDetailsElement && details.matches('[data-review-details]')) {
      takeReview.setDetailsOpen(details.open);
    }
  };

  root.addEventListener('click', onClick);
  const overlayEntrances = watchOverlayEntrances(root);
  root.addEventListener('toggle', onDetailsToggle, true);
  root.addEventListener('change', onChange);
  root.addEventListener('input', onInput);
  root.addEventListener('keydown', onKeydown);
  root.addEventListener('blur', onBlur, true);
  root.addEventListener('loadedmetadata', onResultMediaEvent, true);
  root.addEventListener('error', onResultMediaEvent, true);
  root.addEventListener('pointerdown', onPointerDown);
  root.addEventListener('pointermove', onPointerMove);
  root.addEventListener('pointerup', onPointerEnd);
  root.addEventListener('pointercancel', onPointerEnd);
  root.addEventListener('lostpointercapture', onLostPointerCapture);
  // The app in the background stops the audio of a take in the sheet or on the full screen (redesign §6 R3-2, detail decision 3).
  const onVisibilityChange = () => {
    if (root.ownerDocument.visibilityState === 'hidden') {
      takeReview.stop();
      takeCompare.stop();
      rangeTest.backgrounded();
      warmupProgram.backgrounded();
    }
  };
  root.ownerDocument.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('vocaldrill:back', onBackEvent);
  window.addEventListener('resize', onViewportChange);
  root.addEventListener('scroll', onViewportChange, true);
  render();
  options.onViewChange?.(view);
  return {
    // Runtime navigations (e.g. a stopped recording's result) are the latest intent too.
    navigate: (nextView) => {
      beginViewIntent();
      navigate(nextView);
    },
    // The button's own click, so every rule of a press on it applies (a disabled button takes none).
    pressPlayButton: () => {
      root.querySelector<HTMLButtonElement>('[data-practice-screen] [data-action="toggle-playback"]')?.click();
    },
    setLivePitch: (pitch) => {
      const timestampedPitch: TimestampedLivePitchView = { ...pitch, timestampMs: pitch.timestampMs ?? performance.now() };
      const judgement = judgeLiveFrame(liveVerdicts, octaveNotices, timestampedPitch, latestOctaveNotice);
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
        pitchViewport = fitPitchViewportToActiveReference(pitchViewport, pitchHistory, practiceTemplate.referencePitches ?? [], activeReferenceSemitoneShift);
      }
      showLiveFrame(timestampedPitch, judgement);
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
        pitchViewport = fitPitchViewportToActiveReference(pitchViewport, pitchHistory, practiceTemplate.referencePitches ?? [], activeReferenceSemitoneShift);
      }
      updatePracticeKeyPending();
      updateLivePitchChart();
      refreshAbButtons();
    },
    setPlaybackState: (state) => {
      playbackStateEvents += 1;
      applyPlaybackState(state);
    },
    // A regular message, not a held notice: while the record mode is on it wins over the record line until the next take
    // starts (redesign §6 R3-1 record mode amendment, its display rule). It is a waiting notice all the same, so a stop withdraws it.
    showQueuedRangeNote: () => {
      const note = uiFeedbackMessage(locale, 'queued-range');
      practiceNoticeTexts.add(note);
      showViewMessage(['practice'], note);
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
    setYouTubePlayerStatus: (status, playbackRates) => {
      const sameRates = playbackRates.length === youtubePlaybackRates.length && playbackRates.every((rate, index) => rate === youtubePlaybackRates[index]);
      if (status === youtubePlayerStatus && sameRates) {
        return;
      }
      youtubePlayerStatus = status;
      youtubePlaybackRates = [...playbackRates];
      if (practiceYouTubeSong()) {
        render();
      }
    },
    updatePracticeSong: (template) => {
      // Only what was saved here changes: the name, the length and the title of its source.
      templates = templates.map((listed) => (listed.id === template.id ? { ...listed, name: template.name, source: template.source } : listed));
      if (isTabView(view)) {
        render();
      }
      if (view !== 'practice' || practiceTemplate.id !== template.id) {
        return;
      }
      const lengthKnown = !(practiceTemplate.sourceDurationSec !== undefined && practiceTemplate.sourceDurationSec > 0) && template.source.durationSec > 0;
      const titleRead = practiceTemplate.youtube?.title === '' && isYouTubeTemplate(template) && template.source.title !== '';
      practiceTemplate = {
        ...practiceTemplate,
        name: template.name,
        sourceDurationSec: template.source.durationSec,
        youtube: isYouTubeTemplate(template) ? { videoId: template.source.videoId, title: template.source.title } : practiceTemplate.youtube
      };
      // The length lets the range be chosen and the title the MR search; the name shows in place otherwise.
      if (lengthKnown || titleRead) {
        render();
        return;
      }
      const title = root.querySelector<HTMLElement>('.practice-title');
      if (title) {
        title.textContent = practiceTitleOf(practiceTemplate, locale);
      }
    },
    setTemplates: (nextTemplates) => {
      templates = [...nextTemplates];
      templatesListed = true;
      reportHomeYouTubeTitle();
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
    setRangeTests: (tests) => {
      rangeTests = tests;
      if (view === 'settings' || view === 'history' || view === 'practice') {
        render();
      }
    },
    setWarmupProgram: (state) => {
      warmupProgramState = state;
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
    setPracticeReference: (templateId, pitches) => {
      if (practiceTemplate.id !== templateId) {
        return;
      }
      practiceTemplate = { ...practiceTemplate, referencePitches: [...pitches] };
      if (view === 'practice') {
        // In place: a redraw would replace an open sheet's fields and break a name being typed (redesign §5-5 R1-3).
        updateLaneReference(root, laneHasReference(practiceTemplate) && showReference);
        updateLivePitchChart();
        updateRestDisplay();
        refreshKeyChipInSheet();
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
        if (capability.reason === 'render-failed' && practiceTemplate.type === 'song') {
          // The session demotes the key with the tempo; the key stored with the song is left as it is.
          practiceTemplate = { ...practiceTemplate, semitoneShift: 0 };
          activeReferenceSemitoneShift = 0;
          if (fixedPitchHighestMidi === null) {
            pitchViewport = fitPitchViewportToActiveReference(pitchViewport, pitchHistory, practiceTemplate.referencePitches ?? [], 0);
          }
        }
      }
      if (view === 'practice') {
        render();
      } else {
        reportPracticeActivity();
      }
    },
    showTakeReview: (input) => {
      invalidateHomeTakes();
      if (view !== 'practice') {
        return;
      }
      if (openSheet !== null || recordingPreflightVisible || takeCompare.isOpen) {
        pendingTakeReview = input;
        return;
      }
      openTakeReviewSheet(input);
    },
    setRecordingActive: (isActive) => {
      // The end of a recording leaves the record mode as it is: that is no recording that ended. The take recorder
      // tells what follows the end of its take itself, so a saved take does not pass through "off" on the line.
      if (!isActive && recordingState === 'take-recording') {
        return;
      }
      if (isActive || recordingActive) {
        applyRecordingState(isActive ? 'recording' : 'idle');
      }
    },
    setRecordingVideo: (video) => {
      // An idle recorder holds nothing: a late answer of one that was made ready before it went idle is not kept. The
      // answer of a recorder that is being made ready by this press comes while the button still reads idle.
      if ((recordingState === 'idle' && !recordingToggling) || recordingHoldsVideo === video) {
        return;
      }
      recordingHoldsVideo = video;
      updateRecordingControls(root, recordingState, locale, recordsVideo());
      // A record line already on the status line is written again in the new words; another message is left as it is.
      if (view === 'practice' && statusMessage === null && recordModeOn()) {
        showViewMessage(['practice'], '');
      }
    },
    setRecordingState: (state) => {
      recordingStateEvents += 1;
      applyRecordingState(state);
    },
    setRecordingBusy: (busy) => {
      recordingBusy = busy;
      refreshRecordButton();
    },
    showRecordingStartFailure: (error) => showRecordingFailure(error),
    setWarmupRunActive: (isActive) => {
      warmupRunActive = isActive;
      reportPracticeActivity();
    },
    takesChanged: () => invalidateHomeTakes(),
    showRecording: (localRecording) => {
      invalidateHomeTakes();
      beginViewIntent();
      showRecording(localRecording, URL.createObjectURL(localRecording.blob), 'tab');
    },
    receiveSharedText: (text) => {
      const shared = truncateCodePoints(text.trim(), MAX_SHARED_TEXT_LENGTH);
      if (shared === '') {
        return;
      }
      pendingShare = shared;
      pendingShareFile = null;
      processPendingShare();
    },
    receiveSharedFile: (file, audioOnly = false) => {
      pendingShareFile = { file, audioOnly };
      pendingShare = null;
      processPendingShare();
    },
    destroy: () => {
      overlayEntrances.disconnect();
      pendingShare = null;
      pendingShareFile = null;
      stopClipboardFocusCheck?.();
      root.removeEventListener('click', onClick);
      root.removeEventListener('toggle', onDetailsToggle, true);
      root.removeEventListener('change', onChange);
      root.removeEventListener('input', onInput);
      root.removeEventListener('keydown', onKeydown);
      root.removeEventListener('blur', onBlur, true);
      root.removeEventListener('loadedmetadata', onResultMediaEvent, true);
      root.removeEventListener('error', onResultMediaEvent, true);
      root.removeEventListener('pointerdown', onPointerDown);
      root.removeEventListener('pointermove', onPointerMove);
      root.removeEventListener('pointerup', onPointerEnd);
      root.removeEventListener('pointercancel', onPointerEnd);
      root.removeEventListener('lostpointercapture', onLostPointerCapture);
      root.ownerDocument.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('vocaldrill:back', onBackEvent);
      window.removeEventListener('resize', onViewportChange);
      root.removeEventListener('scroll', onViewportChange, true);
      youtubeSlotObserver?.disconnect();
      if (youtubeHost) {
        options.onYouTubePlayerUnmount?.();
        youtubeHost.element.remove();
        youtubeHost = null;
      }
      backHistory.dispose();
      endSectionDeleteConfirm();
      if (homeTakesTimer !== null) {
        clearTimeout(homeTakesTimer);
      }
      laneObserver?.disconnect();
      rangeSheetFooterObserver?.disconnect();
      releaseRecording();
      takeReview.close();
      takeCompare.close();
      rangeTest.close();
      warmupProgram.close();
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
  pendingTemplateDeletion: PracticeTemplate | null,
  pendingRecordingDeletion: RecordingViewState | null,
  recoverableRecordings: readonly LocalRecording[],
  savedRecordings: readonly RecordingSummary[],
  pendingSavedRecordingDeletion: RecordingSummary | null,
  allDataDeletionPending: boolean,
  launchAdFrame: IsolatedAdFrame | null,
  templateDeletionFailure: string | null,
  recoveryListUnavailable: boolean,
  resultBackToSettings: boolean,
  savedRecordingControls: SavedRecordingControls,
  nativeAds: NativeAdsViewState,
  practiceDisplay: PracticeDisplayState,
  lastPractice: { lastPracticeTemplateId: string | null; lastPracticeReadFailed: boolean },
  library: LibraryViewState,
  onboarding: OnboardingScreenState,
  settingsView: SettingsViewState
): HTMLElement {
  const container = document.createElement('main');
  container.className = 'app-shell';
  container.dataset.theme = theme;
  container.dataset.view = view;
  if (library.addingSong) {
    container.dataset.addSongBusy = '';
  }
  const tabLabel = tabLabelOf(library.lastTab, locale);

  if (view === 'launch' && launchAdFrame) {
    container.innerHTML = `
      <section class="launch-gate" aria-labelledby="launch-title">
        <h1 id="launch-title">${S.launchTitle}</h1>
        <p class="page-copy">${S.launchPrivacy}</p>
        <div class="launch-ad-frame"><p class="frame-label">${S.adFrameLabel}</p><iframe data-launch-ad-frame src="${escapeAttribute(launchAdFrame.src)}" sandbox="${launchAdFrame.sandbox}" referrerpolicy="no-referrer" title="${launchAdFrame.title}"></iframe></div>
        <button class="button button-primary button-wide" type="button" data-action="dismiss-launch-gate">${S.startPracticeAction}</button>
      </section>
    `;
  }

  if (view === 'onboarding') {
    container.innerHTML = onboardingScreenMarkup(onboarding);
  }

  if (view === 'home') {
    const recovery = recoveryListUnavailable ? recoveryUnavailableSection(locale) : recoverableRecordings.length > 0 ? recoverySection(recoverableRecordings, locale) : '';
    const adChoice = nativeAds.adChoice
      ? adChoiceSheetMarkup({ locale, saving: nativeAds.adChoice.saving, message: nativeAds.adChoice.message, privacyLink: privacyPolicyLink(settingsDataCopy(locale)) })
      : '';
    container.innerHTML = homeScreenMarkup({ locale, templates, lastPractice, recovery, addingSong: library.addingSong, takes: library.homeTakes }) + tabBarMarkup(locale, 'home')
      // Home renders the add-song sheet only while it is open, as its ad choice sheet; its file tile keeps its own input.
      + (library.addSongSheetOpen ? addSongSheetMarkup(addSongSheetState(locale, library, false)) : '') + adChoice;
  }

  if (view === 'my-songs') {
    const deletion = pendingTemplateDeletion
      ? `<div class="dialog-backdrop" data-dialog-backdrop data-action="cancel-delete-template" aria-hidden="true"></div>${templateDeletionDialog(pendingTemplateDeletion, templateDeletionFailure)}`
      : '';
    container.innerHTML = mySongsScreenMarkup({ locale, templates, takes: library.songTakes, expandedTemplateId: library.expandedTemplateId, renaming: library.renaming, now: Date.now() })
      + tabBarMarkup(locale, 'my-songs') + addSongSheetMarkup(addSongSheetState(locale, library, true)) + deletion;
  }



  if (view === 'history' && library.history) {
    container.innerHTML = historyScreenMarkup(library.history) + tabBarMarkup(locale, 'history');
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
    }) + (practiceTemplate.youtube ? addSongSheetMarkup(addSongSheetState(locale, library, true)) : '')
      + (recordingPreflightVisible ? recordingPreflightDialog(practiceDisplay.recordingVideo) : '');
    if (practiceTemplate.youtube) {
      // The sheets and dialogs of a YouTube song start below its player (redesign §7 R2-1, player).
      container.dataset.youtubePlayer = '';
    }
  }

  if (view === 'result-audio' || view === 'result-video' || view === 'take-review') {
    const hasVideo = recording?.hasVideo ?? view === 'result-video';
    const mediaState = recording?.mediaState ?? 'verifying';
    const controls = mediaState === 'playable' ? ' controls' : '';
    const media = hasVideo
      ? `<video data-local-media playsinline${videoSizeAttributes(recording?.localRecording ?? null)}${controls} src="${recording?.objectUrl ?? ''}" aria-label="${S.localVideoRecordingAria}"></video>`
      : `<audio data-local-media${controls} src="${recording?.objectUrl ?? ''}" aria-label="${S.localAudioRecordingAria}"></audio>`;
    const resultDeleteAction = recording?.isFinal === false
      ? `<button class="button button-quiet" type="button" data-action="discard-recoverable-recording" data-recording-id="${escapeAttribute(recording.id)}">${S.deleteRecoveredOriginalAction}</button>`
      : `<button class="button button-danger" type="button" data-action="request-delete-recording">${S.deleteAction}</button>`;
    const actions = `<div class="result-actions"><button class="button button-secondary" type="button" data-action="export-recording">${S.exportAsFileAction}</button>${resultDeleteAction}</div><p data-result-media-status class="result-message" role="status">${RESULT_MEDIA_STATUS[mediaState]}</p><p data-result-message class="result-message" role="status"></p>`;
    const header = resultBackToSettings ? subpageHeader(S.practiceResultHeader, 'open-settings', S.settings) : subpageHeader(S.practiceResultHeader, 'open-library', tabLabel);
    const page = view === 'take-review'
      ? `<section class="result-page take-review-page" data-result-scroll data-result-state="${mediaState}" aria-labelledby="result-title"><div data-take-review-screen>${practiceDisplay.takeReviewScreen}</div>${media}${actions}</section>`
      : `<section class="result-page" data-result-scroll data-result-state="${mediaState}" aria-labelledby="result-title"><h1 id="result-title">${S.resultTitle}</h1><p class="page-copy">${hasVideo ? S.resultVideoIntro : S.resultAudioIntro}</p>${media}${recordedPitchReviewMarkup(recording?.pitchSamples ?? [], locale, practiceDisplay.notation)}${recording ? takeSummaryMarkup(recording.takeSummary, locale) : ''}${practiceDisplay.takeShare}${actions}</section>`;
    container.innerHTML = `
      ${header}
      ${page}${pendingRecordingDeletion ? recordingDeletionDialog(pendingRecordingDeletion.hasVideo) : ''}${view === 'take-review' ? practiceDisplay.takeCompare : ''}
    `;
  }

  if (view === 'range-test') {
    container.innerHTML = practiceDisplay.rangeTest;
  }

  if (view === 'warmup-program') {
    container.innerHTML = practiceDisplay.warmupProgram;
  }

  if (view === 'settings') {
    container.innerHTML = `
      ${subpageHeader(S.settings, 'open-library', tabLabel)}
      <section class="settings-page" aria-labelledby="settings-title"><h1 class="visually-hidden" id="settings-title">${S.settings}</h1>${settingsGroupsMarkup({ locale, theme, languagePreference, calibrationCents, adConsent, nativeAds, notation: practiceDisplay.notation, savedRecordings, savedRecordingControls, savedRecordingsFailed: settingsView.savedRecordingsFailed, rangeTests: settingsView.rangeTests })}<p class="settings-message" role="status"></p></section>${pendingSavedRecordingDeletion ? savedRecordingDeletionDialog(pendingSavedRecordingDeletion, settingsDataCopy(locale), locale) : ''}${allDataDeletionPending ? allDataDeletionDialog(settingsDataCopy(locale)) : ''}${earphoneSheetMarkup(locale)}${noticesSheetMarkup(locale, settingsView.notices)}${languageSheetMarkup(languagePreference, locale)}
    `;
  }

  return container;
}

/** The add-song sheet as a page renders it; only one of a page's file inputs is in the sheet (Home has its own). */
function addSongSheetState(locale: AppLocale, library: LibraryViewState, fileInput: boolean) {
  return {
    locale,
    message: library.addSongMessage,
    linkDraft: library.youtubeLinkDraft,
    linkMessage: library.youtubeLinkMessage,
    copiedLink: library.copiedLink,
    copiedLinkReading: library.copiedLinkReading,
    fileInput,
    catalog: library.catalog
  };
}

function initialView(platform: AppPlatform, options: RenderAppOptions): View {
  // The Android app never shows the web launch gate (Native app ads 5); onboarding opens after it (redesign §4 R1-5).
  if (platform === 'web' && options.showLaunchGate && options.launchAdFrame) {
    return 'launch';
  }
  return options.showOnboarding ? 'onboarding' : 'home';
}

interface SettingsGroupsState {
  locale: AppLocale;
  theme: ThemePreference;
  languagePreference: LanguagePreference;
  calibrationCents: number;
  adConsent: AdConsent;
  nativeAds: NativeAdsViewState;
  notation: NoteNotation;
  savedRecordings: readonly RecordingSummary[];
  savedRecordingControls: SavedRecordingControls;
  savedRecordingsFailed: boolean;
  rangeTests: readonly RangeTest[];
}

/**
 * The open-source notices sheet over Settings (redesign §4 S11 about group): the notices file as plain text, scrolling inside the
 * sheet; while it is read a loading line, and when it could not be read the reason and a retry.
 */
function noticesSheetMarkup(locale: AppLocale, notices: SettingsViewState['notices']): string {
  const copy = settingsDataCopy(locale);
  let body: string;
  if (notices.text !== null) {
    body = `<pre class="notices-text" data-notices-text tabindex="0">${escapeHtml(notices.text)}</pre>`;
  } else if (notices.reading === 'failed') {
    body = `<p class="sheet-hint" data-notices-status role="status">${escapeHtml(copy.noticesLoadFailed)}</p>`
      + `<button class="button button-secondary" type="button" data-action="retry-third-party-notices">${escapeHtml(copy.noticesRetryAction)}</button>`;
  } else {
    body = `<p class="sheet-hint" data-notices-status role="status">${escapeHtml(copy.noticesLoading)}</p>`;
  }
  return bottomSheetMarkup({
    id: 'notices',
    title: escapeHtml(copy.noticesSheetTitle),
    closeLabel: escapeAttribute(practiceScreenCopy(locale).closeSheet),
    body
  });
}

/**
 * The five Settings groups from the top (redesign §4 R1-5 S11): general, audio, ads and privacy, data, about. The
 * settings that were there keep their controls and saving; only their place changed.
 */
function settingsGroupsMarkup(state: SettingsGroupsState): string {
  const { locale } = state;
  const copy = settingsGroupCopy(locale);
  const data = settingsDataCopy(locale);
  const group = (name: string, title: string, rows: string) => `<section class="settings-group" data-settings-group="${name}" aria-labelledby="settings-group-${name}"><h2 class="settings-group-title" id="settings-group-${name}">${escapeHtml(title)}</h2>${rows}</section>`;
  const language = languageRowMarkup(state.languagePreference, locale);
  const theme = `<fieldset class="theme-settings"><legend>${S.themeLegend}</legend><div class="theme-options" role="group" aria-label="${S.themeLegend}"><button class="theme-option" type="button" data-action="set-theme" data-theme-option="system" aria-pressed="${state.theme === 'system'}">${S.themeSystem}</button><button class="theme-option" type="button" data-action="set-theme" data-theme-option="light" aria-pressed="${state.theme === 'light'}">${S.themeLight}</button><button class="theme-option" type="button" data-action="set-theme" data-theme-option="dark" aria-pressed="${state.theme === 'dark'}">${S.themeDark}</button></div></fieldset>`;
  const calibration = `<fieldset class="calibration-settings"><legend>${S.microphoneCalibrationLegend}</legend><p>${S.microphoneCalibrationHint}</p><label>${S.calibrationValueLabel} <output data-calibration-value>${formatCalibration(state.calibrationCents)}</output><input name="microphone-calibration" type="range" min="-100" max="100" step="1" value="${state.calibrationCents}" aria-label="${S.microphoneCalibrationAria}"></label></fieldset>`;
  const earphone = `<div class="settings-row"><button class="button button-secondary" type="button" data-action="open-earphone-guide">${escapeHtml(copy.earphoneGuideAction)}</button></div>`;
  const privacy = `${adConsentSettings(state.adConsent, state.nativeAds, locale)}<section class="privacy-note" aria-labelledby="privacy-title"><h3 id="privacy-title">${S.localProcessingTitle}</h3><p>${S.localProcessingHint}</p>${privacyPolicyLink(data)}</section>`;
  const about = `<section class="privacy-note" data-about-links><p><a data-third-party-notices data-action="open-third-party-notices" href="/THIRD_PARTY_NOTICES.txt">${data.noticesLinkLabel}</a></p></section>`
    + `<section class="privacy-note" data-contact-section aria-labelledby="contact-title"><h3 id="contact-title">${data.contactTitle}</h3><p>${data.contactDescription}</p><a class="button button-secondary" data-contact-link href="${CONTACT_MAILTO_HREF}">${data.contactAction}</a></section>`;
  return group('general', copy.general, `${language}${theme}${noteNotationSettings(state.notation, locale)}`)
    + group('audio', copy.audio, `${calibration}${rangeSettingsRow(state)}${earphone}`)
    + group('privacy', copy.privacy, privacy)
    + group('data', copy.data, settingsDataSections(state))
    + group('about', copy.about, about);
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

/** Whether a template's reference draws in the lane: gaps alone hold no note, so such a song shows no reference. */
function laneHasReference(template: Pick<PracticeViewTemplate, 'referencePitches'>): boolean {
  return template.referencePitches?.some((event) => event.midi !== null) ?? false;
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
  const hasReference = laneHasReference(template);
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
    microphone: options.microphone
  });
  const youtube = isSong ? template.youtube : undefined;
  const media = youtube
    ? youtubeMediaMarkup({ locale, range, status: display.youtubeStatus, searchUrl: mrSearchUrl(youtube.title, display.searchKeyWord), temporary: display.temporaryRange })
    : isSong ? songMediaMarkup(locale, template.waveformPeaks ?? [], range, display.temporaryRange) : isWarmup ? warmupMediaMarkup(locale) : '';
  // Below a YouTube song's player only the lane scrolls on a short screen; the player and the transport stay.
  const laneArea = youtube ? `<div class="practice-lane-scroll" data-practice-lane-scroll>${lane}</div>` : lane;
  const screen = `<div class="practice-screen" data-practice-screen data-practice-kind="${template.type}">${practiceHeaderMarkup(practiceTitleOf(template, locale))}${media}${laneArea}<p class="practice-message" role="status"></p>${practiceFailureLineMarkup('screen')}${practiceTransportMarkup({
    locale,
    kind: template.type,
    range,
    playbackState: options.playbackState,
    microphone: options.microphone,
    recordingActive: options.recordingActive,
    recordingState: display.recordingState,
    recordingBusy: display.recordingBusy,
    songUnplayable: youtube !== undefined && display.youtubeStatus !== 'loading' && display.youtubeStatus !== 'ready',
    video: display.recordingVideo
  })}</div>`;
  const settingsSheet = practiceSettingsSheetMarkup({
    locale,
    kind: template.type,
    songRows: isSong ? songSettingsRows(options) : '',
    showReference: display.showReference,
    graphRange: `${pitchViewportControlsMarkup(options.fixedHighestMidi, options.viewport, noteName)}<div class="pitch-range-summary" aria-label="${S.fullPracticeRange}"><span>${S.fullPracticeRange}</span><strong data-pitch-low>—</strong><span>${S.rangeConnector}</span><strong data-pitch-high>—</strong></div>`,
    recordingMode: options.recordingMode,
    recordingActive: options.recordingActive,
    recordingLocked: display.recordingState !== 'idle'
  });
  const rangeSheet = isSong && range ? rangeSheetMarkup(locale, practiceRangeControlsMarkup(template)) : '';
  return `${screen}${settingsSheet}${rangeSheet}${display.takeReviewSheet}${display.takeCompare}`;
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
  const repeats = sheetRowMarkup('repeat', S.repeatSettingsLegend, `${repeatSteppersMarkup(template.loopCount, template.restSeconds)}<p class="sheet-hint">${S.repeatSettingsHint}</p>`);
  // A YouTube song has no key, and only the tempos its player offers (redesign §7 R2-1, key and tempo).
  if (template.youtube) {
    return `${youtubeKeyHintRowMarkup(options.locale, options.display.youtubeKeyChip)}<div data-guide-release-slot>${guideReleaseRowMarkup(options.locale, options.display.guideRelease)}</div>${youtubeTempoRowMarkup(options.locale, options.display.youtubeRates, tempoPercent)}${repeats}`;
  }
  const key = keyRowMarkup({
    locale: options.locale,
    semitoneText: formatLocalizedSemitone(template.semitoneShift, options.locale),
    pitchShiftEnabled,
    pitchShiftReason: options.pitchShiftReason,
    chip: options.display.keyChip
  });
  const tempo = sheetRowMarkup('tempo', S.tempoLabel, `<div class="practice-tempo-stepper" role="group" aria-label="${S.playbackTempoControls}"><button class="button button-secondary key-stepper-button" type="button" data-action="tempo-down" data-sheet-control="tempo-down" aria-label="${S.slowerTempoAction}"${pitchShiftEnabled && tempoPercent > TEMPO_PERCENT_MIN ? '' : ' disabled'}>−</button><output data-practice-tempo>${tempoPercent}%</output><button class="button button-secondary key-stepper-button" type="button" data-action="tempo-up" data-sheet-control="tempo-up" aria-label="${S.fasterTempoAction}"${pitchShiftEnabled && tempoPercent < TEMPO_PERCENT_MAX ? '' : ' disabled'}>+</button><button class="button button-quiet key-reset" type="button" data-action="reset-tempo" data-sheet-control="tempo-reset"${pitchShiftEnabled ? '' : ' disabled'}>${S.originalTempo}</button></div>`);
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
  // Redesign 2026-11 §4 S11 mockup: a chevron goes back and the page name follows it; where it goes back to is the button's name.
  return `<header class="notebook-header"><button class="button button-quiet icon-button" type="button" data-action="${backAction}"><span class="visually-hidden">${backLabel}</span>${BACK_ICON}</button><span class="page-label">${label}</span></header>`;
}

/** The Settings row of the measured range (redesign §6 R3-4): its summary, two lines at most, and the button that measures. */
function rangeSettingsRow(state: SettingsGroupsState): string {
  const copy = rangeTestCopy(state.locale);
  const current = currentRangeTest(state.rangeTests);
  const name = (midi: number) => formatNoteName(midi, { locale: state.locale, notation: state.notation });
  const summary = current === null
    ? ''
    : `<p class="range-settings-summary" data-range-summary-text>${escapeHtml(copy.settingsSummary(copy.range(name(current.comfortLow), name(current.comfortHigh))))}</p>`;
  return `<fieldset class="range-settings" data-range-settings><legend>${escapeHtml(copy.groupTitle)}</legend>${summary}<button class="button button-secondary" type="button" data-action="open-range-test" data-range-origin="settings">${escapeHtml(current === null ? copy.find : copy.again)}</button></fieldset>`;
}

const LANGUAGE_OPTIONS: readonly LanguagePreference[] = ['system', 'ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'];
const LANGUAGE_ROW_CHEVRON = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';
const LANGUAGE_CHECK_ICON = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

/** A language's own name, the same in every interface language. */
function languageOwnName(language: AppLocale): string {
  switch (language) {
    case 'ko': return S.koreanLanguageName;
    case 'en': return 'English';
    case 'ja': return '日本語';
    case 'zh-CN': return '简体中文';
    case 'zh-TW': return '繁體中文';
    case 'es': return 'Español';
  }
}

/**
 * The language row of Settings (redesign §12-8): its name and the current value, one line that opens the language
 * sheet. The device-language option reads with the language it resolves to ("Device language · English" in English).
 */
function languageRowMarkup(preference: LanguagePreference, locale: AppLocale): string {
  const value = preference === 'system'
    ? `<span>${S.deviceLanguageOption}</span> · <span>${languageOwnName(locale)}</span>`
    : `<span>${languageOwnName(preference)}</span>`;
  return `<button class="language-settings" type="button" data-action="open-language-sheet" aria-haspopup="dialog"><span class="language-settings-text"><span class="language-settings-label" data-language-label>${S.languageLegend}</span> <span class="language-settings-value" data-language-value>${value}</span></span><span class="language-settings-chevron" aria-hidden="true">${LANGUAGE_ROW_CHEVRON}</span></button>`;
}

/** The language sheet over Settings (redesign §12-8): the seven choices one per row, the current one checked. */
function languageSheetMarkup(preference: LanguagePreference, locale: AppLocale): string {
  const choice = (language: LanguagePreference) => {
    const current = language === preference;
    const label = language === 'system' ? S.deviceLanguageOption : languageOwnName(language);
    return `<button class="language-choice" type="button" data-action="set-language" data-language-option="${language}" data-sheet-control="language-${language}" aria-pressed="${current}"><span class="language-choice-label">${label}</span>${current ? `<span class="language-choice-check" aria-hidden="true">${LANGUAGE_CHECK_ICON}</span>` : ''}</button>`;
  };
  return bottomSheetMarkup({
    id: 'language',
    title: S.languageLegend,
    closeLabel: escapeAttribute(practiceScreenCopy(locale).closeSheet),
    body: `<div class="language-choices" role="group" aria-label="${S.languageLegend}">${LANGUAGE_OPTIONS.map(choice).join('')}</div>`
  });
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

function templateDeletionDialog(template: PracticeTemplate, failure: string | null): string {
  const failureLine = failure ? `<p class="dialog-message" role="alert">${escapeHtml(failure)}</p>` : '';
  return `<section class="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="delete-template-title" aria-describedby="delete-template-copy"><h2 id="delete-template-title">${S.deleteTemplateTitle}</h2><p id="delete-template-copy"><span data-user-copy>${escapeHtml(template.name)}</span> ${S.deleteTemplateBody}</p>${failureLine}<div class="dialog-actions"><button class="button button-secondary" type="button" data-action="cancel-delete-template">${S.cancelAction}</button><button class="button button-danger" type="button" data-action="confirm-delete-template">${S.deleteAction}</button></div></section>`;
}

/** The window that asks before one recording is deleted; it uses the video wording for a recording that has video (redesign §6, the video wording amendment). */
function recordingDeletionDialog(hasVideo: boolean): string {
  const title = hasVideo ? S.deleteVideoRecordingTitle : S.deleteRecordingTitle;
  const body = hasVideo ? S.deleteVideoRecordingBody : S.deleteRecordingBody;
  return `<section class="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="delete-recording-title" aria-describedby="delete-recording-copy"><h2 id="delete-recording-title">${title}</h2><p id="delete-recording-copy">${body}</p><div class="dialog-actions"><button class="button button-secondary" type="button" data-action="cancel-delete-recording">${S.cancelAction}</button><button class="button button-danger" type="button" data-action="confirm-delete-recording">${S.deleteAction}</button></div></section>`;
}

function recoverySection(recordings: readonly LocalRecording[], locale: AppLocale): string {
  return `<section class="recovery-section" aria-labelledby="recovery-title"><div><h2 id="recovery-title">${S.interruptedRecordings}</h2><p>${S.recoveryIntro}</p></div>${recordings.map((recording) => `<div class="recovery-row" data-recording-id="${escapeAttribute(recording.id)}"><span>${formatDuration(recording.durationMs / 1_000 || 0)} · ${localizeAppCopy(locale, recording.hasVideo ? S.videoLabel : S.audioLabel)}</span><div><button class="button button-secondary" type="button" data-action="recover-recording" data-recording-id="${escapeAttribute(recording.id)}">${S.recoverAction}</button><button class="button button-quiet" type="button" data-action="discard-recoverable-recording" data-recording-id="${escapeAttribute(recording.id)}">${S.deleteAction}</button></div></div>`).join('')}</section>`;
}

// Shown instead of the recovery rows while the recovery list cannot be loaded (Failure visibility 4).
function recoveryUnavailableSection(locale: AppLocale): string {
  return `<section class="recovery-section" data-recovery-unavailable aria-labelledby="recovery-title"><div><h2 id="recovery-title">${S.interruptedRecordings}</h2><p role="status">${escapeHtml(uiFeedbackMessage(locale, 'recovery-list-failed'))}</p></div></section>`;
}

const CONTACT_MAILTO_HREF = `mailto:owner@example.com?subject=${encodeURIComponent('[Vocal Drill] Feedback')}`;

/** The data group: the saved recordings with their count and list, and deleting all local data. */
function settingsDataSections(state: Pick<SettingsGroupsState, 'locale' | 'savedRecordings' | 'savedRecordingControls' | 'savedRecordingsFailed'>): string {
  const { locale, savedRecordings: recordings } = state;
  const copy = settingsDataCopy(locale);
  const groups = settingsGroupCopy(locale);
  const count = state.savedRecordingsFailed ? groups.recordingCountUnknown : groups.recordingCount(recordings.length);
  const rows = recordings.length > 0
    ? recordings.map((recording) => savedRecordingRow(recording, copy, locale, state.savedRecordingControls)).join('')
    : emptyStateMarkup('data-saved-recordings-empty', 'music', [copy.recordingsEmpty]);
  return `<section class="privacy-note" data-saved-recordings aria-labelledby="saved-recordings-title"><h3 id="saved-recordings-title">${copy.recordingsTitle}</h3><p class="settings-count" data-saved-recordings-count>${escapeHtml(count)}</p><p>${copy.recordingsDescription}</p>${rows}</section>`
    + `<section class="privacy-note" data-local-data-controls aria-labelledby="local-data-title"><h3 id="local-data-title">${copy.deleteAllTitle}</h3><p>${copy.deleteAllDescription}</p><button class="button button-danger" type="button" data-action="request-delete-all-data">${copy.deleteAllAction}</button></section>`;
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

function tabLabelOf(tab: TabView, locale: AppLocale): string {
  const copy = libraryCopy(locale);
  return tab === 'home' ? copy.homeTab : tab === 'my-songs' ? copy.mySongsTab : copy.historyTab;
}

/**
 * The stored size of a video take as attributes, so its box has its height before the video loads and a redraw of
 * the result does not shorten the page it scrolls in (redesign §4 screen height amendment, results and comparison).
 */
function videoSizeAttributes(recording: LocalRecording | null): string {
  const width = recording?.width ?? null;
  const height = recording?.height ?? null;
  return width !== null && height !== null && width > 0 && height > 0 ? ` width="${width}" height="${height}"` : '';
}

function isTabView(view: View): view is TabView {
  return view === 'home' || view === 'my-songs' || view === 'history';
}

function isResultView(view: View): boolean {
  return view === 'result-audio' || view === 'result-video' || view === 'take-review';
}

function savedRecordingDeletionDialog(recording: RecordingSummary, copy: SettingsDataCopy, locale: AppLocale): string {
  const name = savedRecordingName(recording, copy, locale);
  return `<section class="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="delete-saved-recording-title" aria-describedby="delete-saved-recording-copy"><h2 id="delete-saved-recording-title">${recording.hasVideo ? copy.recordingVideoDeleteDialogTitle : copy.recordingDeleteDialogTitle}</h2><p id="delete-saved-recording-copy"><span data-user-copy>${escapeHtml(name)}</span> · ${recording.hasVideo ? copy.recordingVideoDeleteDialogBody : copy.recordingDeleteDialogBody}</p><div class="dialog-actions"><button class="button button-secondary" type="button" data-action="cancel-delete-saved-recording">${copy.cancelAction}</button><button class="button button-danger" type="button" data-action="confirm-delete-saved-recording">${copy.confirmDeleteAction}</button></div></section>`;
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

function recordingPreflightDialog(video: boolean): string {
  return `<section class="confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="recording-notice-title" aria-describedby="recording-notice-copy"><h2 id="recording-notice-title">${S.headphonesQuestion}</h2><p id="recording-notice-copy">${S.headphonesBody}</p><div class="dialog-actions"><button class="button button-secondary" type="button" data-action="cancel-recording-preflight">${S.cancelAction}</button><button class="button button-record" type="button" data-action="confirm-start-recording">${video ? S.startRecordingVideoAction : S.startRecordingAction}</button></div></section>`;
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
  // A thumbnail shown in a kept well is not in the markup and stays where it is (redesign §12-3).
  previous.filter((node) => !kept.has(node) && !isShownThumbnail(current, node)).forEach((node) => node.remove());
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

interface LiveJudgement {
  verdict: LiveVerdict | null;
  octaveNotice: OctaveNotice | null;
  curveClass: LiveCurveClass;
  /** The 0.2 s average of the deviation from the target, or null for a frame without one. */
  smoothedCents: number | null;
}

/** What the big note and the status line were last written from: a frame, its judgement and the held note. */
interface LiveDisplay {
  pitch: LivePitchView;
  judgement: Pick<LiveJudgement, 'verdict' | 'octaveNotice'>;
  /** The held note (redesign §5-3, the held big note); null shows none. */
  note: string | null;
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
  return { verdict: state.verdict, octaveNotice, curveClass, smoothedCents: state.smoothedCents };
}

/**
 * Writes the note and the verdict pill (redesign §5-3 R1-2): the waiting or analysing state for an
 * unvoiced frame; with a target, the target and the held verdict or octave notice; without one, no status.
 * The note is the held one (§5-3, the held big note), not the frame's own.
 */
function updateLivePitch(
  root: HTMLElement,
  pitch: LivePitchView,
  locale: AppLocale,
  judgement: Pick<LiveJudgement, 'verdict' | 'octaveNotice'>,
  notation: NoteNotation,
  shownNote: string | null
): void {
  const note = root.querySelector<HTMLElement>('[data-live-note]');
  // The warm-up has no status line: its verdict chip is written apart (redesign §6 R4, owner feedback 6).
  const status = root.querySelector<HTMLElement>('[data-live-status]');
  if (!note) {
    return;
  }
  if (!pitch.voiced) {
    showLaneNote(note, null, locale);
    if (status) {
      status.textContent = localizeAppCopy(locale, (pitch.inputLevel ?? 0) >= 0.01 ? S.analysingPitch : S.singToSeePitch);
    }
    return;
  }
  showLaneNote(note, shownNote === null ? null : noteLabelInNotation(shownNote, locale, notation), locale);
  if (!status) {
    return;
  }
  const target = judgedTarget(pitch);
  status.textContent = target === null ? '' : practiceTargetStatus(locale, {
    targetName: formatNoteName(target.midi, { locale, notation }),
    verdict: judgement.verdict,
    octave: judgement.octaveNotice
  });
}

/**
 * Writes the note's name, or none: the Practice lane shows the muted dash (redesign §12-4 H3), any other note place
 * (the warm-up program) still shows the catalog's not-detected word.
 */
function showLaneNote(note: HTMLElement, label: string | null, locale: AppLocale): void {
  const lane = note.classList.contains('lane-note');
  note.textContent = label ?? (lane ? LANE_NO_NOTE : localizeAppCopy(locale, S.notDetected));
  note.toggleAttribute('data-live-note-empty', lane && label === null);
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

function clampTempoPercent(percent: number): number {
  if (!Number.isFinite(percent)) {
    return TEMPO_PERCENT_MAX;
  }
  return Math.max(TEMPO_PERCENT_MIN, Math.min(TEMPO_PERCENT_MAX, percent));
}

/** A −/+ stepper of S4a with its name above it (redesign 2026-11 practice sheet stepper amendment, owner feedback 10). */
function sheetStepperMarkup(step: { name: string; control: string; output: string; value: string; down: string; up: string; downOff: boolean; upOff: boolean; extra?: string }): string {
  const stepButton = (direction: 'down' | 'up', label: string, off: boolean) => `<button class="button button-secondary key-stepper-button" type="button" data-action="${step.control}-${direction}" data-sheet-control="${step.control}-${direction}" aria-label="${label}"${off ? ' disabled' : ''}>${direction === 'down' ? '−' : '+'}</button>`;
  return `<div class="sheet-stepper-field"><span class="sheet-stepper-name">${step.name}</span><div class="sheet-stepper" role="group" aria-label="${step.name}">${stepButton('down', step.down, step.downOff)}<output ${step.output} aria-live="polite">${step.value}</output>${stepButton('up', step.up, step.upOff)}${step.extra ?? ''}</div></div>`;
}

/** The S4a repeats and the rest before a repeat, each a stepper at its ends off. */
function repeatSteppersMarkup(loopCount: number, restSeconds: number): string {
  return sheetStepperMarkup({ name: S.repeatLabel, control: 'loop-count', output: 'data-practice-loop-count', value: `${loopCount}${S.unitRepeats}`, down: S.fewerRepeatsAction, up: S.moreRepeatsAction, downOff: loopCount <= LOOP_COUNT_MIN, upOff: loopCount >= LOOP_COUNT_MAX })
    + sheetStepperMarkup({ name: S.restBeforeRepeatLabel, control: 'rest', output: 'data-practice-rest', value: `${restSeconds}${S.unitSeconds}`, down: S.shorterRestAction, up: S.longerRestAction, downOff: restSeconds <= REST_SECONDS_MIN, upOff: restSeconds >= REST_SECONDS_MAX });
}

/** The repeats and the rest shown in the steppers, with their buttons off at the ends or while a step saves. */
function updateRepeatSteppers(root: HTMLElement, locale: AppLocale, loopCount: number, restSeconds: number, saving: boolean): void {
  const loopOutput = root.querySelector<HTMLOutputElement>('[data-practice-loop-count]');
  if (loopOutput) {
    loopOutput.textContent = localizeAppCopy(locale, `${loopCount}${S.unitRepeats}`);
  }
  const restOutput = root.querySelector<HTMLOutputElement>('[data-practice-rest]');
  if (restOutput) {
    restOutput.textContent = localizeAppCopy(locale, `${restSeconds}${S.unitSeconds}`);
  }
  const off: Record<string, boolean> = {
    'loop-count-down': loopCount <= LOOP_COUNT_MIN,
    'loop-count-up': loopCount >= LOOP_COUNT_MAX,
    'rest-down': restSeconds <= REST_SECONDS_MIN,
    'rest-up': restSeconds >= REST_SECONDS_MAX
  };
  for (const [action, atEnd] of Object.entries(off)) {
    const button = root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`);
    if (button) {
      button.disabled = saving || atEnd;
    }
  }
}

/**
 * The practice high note a step of the graph range stepper fixes: one white key below or above the fixed note, or,
 * from automatic, below or above the white key nearest the chart's top now. At either end of the list it stays there.
 */
function steppedViewportHighest(fixedHighestMidi: number | null, chartTopMidi: number, direction: -1 | 1): number {
  const notes: readonly number[] = PRACTICE_VIEWPORT_HIGHEST_MIDIS;
  const from = fixedHighestMidi !== null && notes.includes(fixedHighestMidi)
    ? notes.indexOf(fixedHighestMidi)
    : notes.reduce((nearest, midi, index) => (Math.abs(midi - chartTopMidi) < Math.abs(notes[nearest] - chartTopMidi) ? index : nearest), 0);
  return notes[Math.max(0, Math.min(notes.length - 1, from + direction))];
}

/** The S4a graph range: automatic, or a fixed highest note named in the notation of the screen. */
/** What the graph range status says: automatic, or the fixed top of the chart. */
function pitchViewportStatusContent(fixedHighestMidi: number | null, viewport: PitchViewport, noteName: (midi: number) => string): string {
  return fixedHighestMidi === null
    ? S.viewportAutoStatus
    : `<span>${S.chartTopLabel}</span> <strong>${escapeHtml(noteName(viewport.highMidi))}</strong><span>${S.chartTopLockedSuffix}</span>`;
}

/** Which steps of the practice high note are off: from automatic none, a fixed note at an end of the list that way. */
function viewportHighestStepsOff(fixedHighestMidi: number | null): { down: boolean; up: boolean } {
  const notes: readonly number[] = PRACTICE_VIEWPORT_HIGHEST_MIDIS;
  const index = fixedHighestMidi === null ? -1 : notes.indexOf(fixedHighestMidi);
  return { down: fixedHighestMidi !== null && index <= 0, up: fixedHighestMidi !== null && index >= notes.length - 1 };
}

/** The practice high note changed in place: its value, its step buttons and the status under it. */
function updateViewportHighestControls(root: HTMLElement, locale: AppLocale, fixedHighestMidi: number | null, viewport: PitchViewport, noteName: (midi: number) => string): void {
  const output = root.querySelector<HTMLOutputElement>('[data-pitch-viewport-highest]');
  if (output) {
    output.textContent = fixedHighestMidi === null ? localizeAppCopy(locale, S.autoValue) : noteName(fixedHighestMidi);
  }
  const off = viewportHighestStepsOff(fixedHighestMidi);
  const states: Record<string, boolean> = { 'viewport-highest-down': off.down, 'viewport-highest-up': off.up, 'viewport-highest-auto': fixedHighestMidi === null };
  for (const [action, disabled] of Object.entries(states)) {
    const button = root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`);
    if (button) {
      button.disabled = disabled;
    }
  }
  const status = root.querySelector<HTMLElement>('[data-pitch-viewport-status]');
  if (status) {
    status.innerHTML = pitchViewportStatusContent(fixedHighestMidi, viewport, noteName);
    localizeRenderedCopy(status, locale);
  }
}

function pitchViewportControlsMarkup(fixedHighestMidi: number | null, viewport: PitchViewport, noteName: (midi: number) => string): string {
  const status = `<p data-pitch-viewport-status>${pitchViewportStatusContent(fixedHighestMidi, viewport, noteName)}</p>`;
  const off = viewportHighestStepsOff(fixedHighestMidi);
  const automatic = `<button class="button button-quiet key-reset" type="button" data-action="viewport-highest-auto" data-sheet-control="viewport-highest-auto"${fixedHighestMidi === null ? ' disabled' : ''}>${S.autoAdjustOption}</button>`;
  // From automatic both steps fix a note; a fixed note at either end of the list turns that step off.
  const stepper = sheetStepperMarkup({
    name: S.practiceHighNoteSelectLabel,
    control: 'viewport-highest',
    output: 'data-pitch-viewport-highest',
    value: fixedHighestMidi === null ? S.autoValue : escapeHtml(noteName(fixedHighestMidi)),
    down: S.lowerHighNoteAction,
    up: S.higherHighNoteAction,
    downOff: off.down,
    upOff: off.up,
    extra: automatic
  });
  return `<div class="pitch-viewport-controls">${stepper}${status}</div>`;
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
  return `<section class="recorded-pitch-review" aria-labelledby="recorded-pitch-title"><div><h2 id="recorded-pitch-title">${S.pitchOverTime}</h2></div><svg class="result-pitch-curve" viewBox="0 0 400 180" role="img" aria-label="${S.recordedPitchAria}"><g data-result-pitch-axis>${pitchAxisMarkup(viewport, RESULT_PITCH_CHART_FRAME, noteName)}</g><g data-result-pitch-curve>${curveMarkup}</g></svg><p class="pitch-range-summary"><span>${S.detectedRange}</span><strong data-result-pitch-low>${low}</strong><span>${S.rangeConnector}</span><strong data-result-pitch-high>${high}</strong></p></section>`;
}

// The take summary of a result (Target-note feedback 3-4), in the current locale.
function takeSummaryMarkup(summary: TakeSummary, locale: AppLocale): string {
  const copy = takeSummaryCopy(locale);
  const heading = `<h2 id="take-summary-title">${escapeHtml(copy.title)}</h2>`;
  if (summary.kind === 'not-enough') {
    const text = summary.reason === 'no-reference' ? copy.noReference : summary.reason === 'short-voice' ? copy.shortVoice(shownSeconds(summary.seconds)) : copy.shortTargetedVoice(shownSeconds(summary.seconds));
    return `<section class="take-summary" data-take-summary="not-enough" aria-labelledby="take-summary-title">${heading}<p data-take-summary-not-enough data-take-summary-reason="${summary.reason}">${escapeHtml(text)}</p></section>`;
  }
  const sections = summary.sections.length > 0
    ? `<h3>${escapeHtml(copy.sectionsTitle)}</h3><ol data-take-summary-sections>${summary.sections.map((section) => (
      `<li data-take-section="${section.side}">${escapeHtml(copy.section(section.side, ...takeSectionTimes(section)))}</li>`
    )).join('')}</ol>`
    : `<p data-take-summary-no-sections>${escapeHtml(copy.noSections)}</p>`;
  return `<section class="take-summary" data-take-summary="summary" aria-labelledby="take-summary-title">${heading}<p data-take-summary-on-target>${escapeHtml(copy.onTarget(summary.onTargetPercent))}</p><p data-take-summary-mean>${escapeHtml(copy.meanDeviation(summary.meanDeviationCents))}</p>${sections}</section>`;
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

function toPracticeViewTemplate(template: PracticeTemplate): PracticeViewTemplate {
  return {
    ...template,
    sourceDurationSec: template.source.durationSec,
    waveformPeaks: template.source.kind === 'youtube' ? [] : template.source.waveformPeaks ?? [],
    youtube: template.source.kind === 'youtube' ? { videoId: template.source.videoId, title: template.source.title } : undefined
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
  // A YouTube song's range is chosen once its player told its length (redesign §7 R2-1); until then it plays whole.
  if (template.youtube && !(template.sourceDurationSec > 0)) {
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
  return `<fieldset class="practice-range-controls" data-practice-range><legend class="visually-hidden">${S.practiceRangeLegend}</legend><div>${practiceRangeEdgeMarkup(range, 'start')}${practiceRangeEdgeMarkup(range, 'end')}</div></fieldset>`;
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
  updateYouTubeTempo(root, percent);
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
