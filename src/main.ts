import './styles.css';
import type { AdIds } from './ads/admob-ids';
import { createNativeAds, type NativeAds } from './ads/native-ads';
import { deriveAppLaunchState } from './app-settings';
import { createAppShell } from './app-shell';
import { createStartPracticeHandler, LocalPracticeSession, type PracticeProgressEvent } from './app-runtime';
import { LocalAudioEngine, type PlayRequest } from './audio/engine';
import { LivePitchMonitor } from './audio/live-pitch-monitor';
import { NextLivePitchMonitor } from './audio/next-live-pitch-monitor';
import { browserSupportsAudioWorklet, FallbackPitchMonitor } from './audio/pitch-monitor-fallback';
import type { DetectedPitch } from './audio/pitch';
import { WarmupAudioEngine } from './audio/warmup-engine';
import { isMrCatalogFresh, MR_CATALOG_URL, parseMrCatalog, type MrCatalog } from './catalog/mr-catalog';
import type { Segment } from './domain/models';
import { assessRecordingStorage, prepareLocalRecording, startLocalRecording, type ActiveLocalRecording, type PreparedLocalRecording, type StartRecordingOptions } from './media/recording';
import { createWebExportPort, exportLocalRecording } from './media/export';
import { drawPitchOverlay } from './media/pitch-overlay';
import { handlePracticeRuntimeFailure, installBackgroundPause } from './practice/lifecycle';
import { createPracticeProgressPresenter, type PracticeProgressPresenter } from './practice/practice-progress-presenter';
import { createPracticeWiring } from './practice/practice-wiring';
import { createRecoveryWiring } from './practice/recovery-wiring';
import { referenceEventsForSection } from './practice/reference-pitch';
import type { ReviewTake } from './practice/take-review';
import { createTakeRecorder, type TakeRecorder } from './practice/take-recorder';
import { createWakeLockController } from './practice/wake-lock';
import {
  attachRecordingOrCleanup,
  createRecordingOperationCoordinator,
  stopRecordingBeforePracticeTeardown,
  type RecordingOperationToken,
  type RecordingStopIntent
} from './practice/recording-lifecycle';
import { isNativeApp, markLaunchGateSeen, nativePlatform } from './privacy';
import { createSettingsWiring } from './settings/settings-wiring';
import { FREE_TAKE, isDeleteDatabaseBlockedError, isYouTubeTemplate, LocalPracticeStore, takeOf, type LocalRecording, type PracticeTemplate, type TakeInfo, type TakeSource } from './storage/local-store';
import { renderApp, type AppPlatform, type LocalPracticeApp, type NativeClipboard, type RenderAppOptions } from './ui/app';
import { renderBootstrapFailure } from './ui/bootstrap-error';
import { registerPwa } from './pwa';
import { CatalogCopyError, practiceRuntimeMessage, recordingRecoveryMessage, recordingShareTitle, resolveAppLocale, uiFeedbackMessage } from './i18n/catalog';
import { createRuntimeLocale } from './i18n/runtime-locale';
import { selectPitchPipeline } from './pitch-pipeline-preview';
import { rangeCardFileName, rangeShareText, renderRangeCard } from './share/range-card';
import { clearShareCache, createSharePort } from './share/share-port';
import { renderTakeVideo } from './share/take-video';
import { takeShareText, takeVideoFileName } from './share/take-video-layout';
import { youtubeOEmbedUrl } from './youtube/link';
import { createYouTubePlayer, type YouTubeApiWindow, type YouTubePlayer } from './youtube/player';

const root = document.querySelector<HTMLElement>('#app');
if (!root) {
  throw new Error('앱 루트를 찾을 수 없습니다.');
}

// The AdMob IDs vite.config.ts bundles for the build mode: the config file's in android-release, Google's test IDs otherwise.
declare const __ADMOB_IDS__: AdIds;

// The Android app's ads controller (Native app ads); null in the web and iOS builds.
let nativeAds: NativeAds | null = null;
// One disposal of the ads controller, which a later reload waits for.
let nativeAdsDisposal: Promise<void> | null = null;
// The Android app's AppShell plugin (Redesign 2026-11 §9.1, §9.2); its calls do nothing in the web and iOS builds.
const appShell = createAppShell(window.Capacitor);

// The startup failure screen shows no ad, so the controller is disposed before it renders (Native app ads 2).
void bootstrap(root).catch(() => {
  void disposeNativeAds();
  renderBootstrapFailure(root, () => void reloadApp(), resolveAppLocale('system', navigator.languages));
});

const MAX_RECORDING_DURATION_MS = 10 * 60 * 1_000;
const DELETE_ALL_FAILURE_RELOAD_DELAY_MS = 5_000;

type RecordingMode = Parameters<NonNullable<RenderAppOptions['onToggleRecording']>>[0];

/** The recording being made: what is known of how it is sung, and when its pass started in its audio (redesign §6 R3-1). */
interface ActiveTake {
  token: RecordingOperationToken;
  /** The take information, read when the recording stops; a take that waits for its pass has none yet. */
  readInfo: (() => TakeInfo) | null;
  recording: ActiveLocalRecording | null;
  /** When the pass started playing, until the recording exists to measure it against. */
  passStartedAt: number | null;
  passStartAudioMs: number | null;
  /** The key and tempo of the pass that was heard (the YouTube rate the player applied), once it started. */
  played: PlayedPass | null;
  /** The id of the recording's draft, once its options were made. */
  recordingId: string | null;
}

interface PlayedPass {
  semitones: number;
  tempoRate: number;
}

/** How long the recorder of a take may take to run before the take is given up (redesign §6 R3-1). */
const RECORDER_START_LIMIT_MS = 2_000;

/** What a take of a song is sung at, taken when the take starts. */
interface TakeStart {
  template: PracticeTemplate;
  semitones: number;
  tempoRate: number;
  source: Exclude<TakeSource, null>;
}

/** The tempo the YouTube player plays at when asked for a rate: that rate when it offers it, otherwise 1. */
function appliedYouTubeRate(rate: number, offered: readonly number[]): number {
  return offered.some((candidate) => Math.abs(candidate - rate) < 1e-6) ? rate : 1;
}

/** The A-B seconds a take of a song covers: the pass range, or the whole source; null while a YouTube video's length is unknown. */
function takeSection(template: PracticeTemplate, passSegment: Segment | null, reportedLengthSec: number): { startSec: number; endSec: number } | null {
  if (passSegment) {
    return { startSec: passSegment.startSec, endSec: passSegment.endSec };
  }
  const lengthSec = template.source.durationSec > 0 ? template.source.durationSec : reportedLengthSec;
  return lengthSec > 0 ? { startSec: 0, endSec: lengthSec } : null;
}

function sectionTakeInfo(start: TakeStart, section: { startSec: number; endSec: number }): TakeInfo {
  return {
    mode: 'section',
    section,
    semitones: start.semitones,
    tempoRate: start.tempoRate,
    source: start.source,
    reference: referenceEventsForSection(start.template.referencePitches ?? [], section),
    passStartAudioMs: null
  };
}

/**
 * The take of one repeat. Its section and reference are decided now; a YouTube video whose length is still unknown
 * takes the whole video once it is told, and a take that never gets a length is a take without a song.
 */
function sectionTakeReader(start: TakeStart, passSegment: Segment | null, reportedLengthSec: () => number): () => TakeInfo {
  const begun = takeSection(start.template, passSegment, reportedLengthSec());
  const early = begun ? sectionTakeInfo(start, begun) : null;
  return () => {
    if (early) {
      return early;
    }
    const late = takeSection(start.template, null, reportedLengthSec());
    return late ? sectionTakeInfo(start, late) : { ...FREE_TAKE, reference: [] };
  };
}

/** The take of a recording that is not one repeat: free singing and the warm-ups (redesign §6 R3-1). */
function plainTakeInfo(): TakeInfo {
  return { ...FREE_TAKE, reference: [] };
}

function disposeNativeAds(): Promise<void> {
  nativeAdsDisposal ??= nativeAds?.dispose() ?? Promise.resolve();
  return nativeAdsDisposal;
}

// Reported like an ads controller warning: a failed shell call leaves the app as it is.
function warnAppShellFailure(action: string, error: unknown): void {
  console.warn(`Vocal Drill app shell: ${action} failed`, error);
}

// Native BACK goes to the background again and the screen may turn off: the reloaded page sets both anew.
function releaseAppShell(): Promise<void> {
  return Promise.all([
    appShell.setBackHandlerReady(false).catch((error: unknown) => warnAppShellFailure('withdrawing the back handler', error)),
    appShell.setKeepScreenOn(false).catch((error: unknown) => warnAppShellFailure('letting the screen turn off', error))
  ]).then(() => undefined);
}

// The banner is removed before a full page reload (Native app ads 3).
async function reloadApp(): Promise<void> {
  await Promise.all([disposeNativeAds(), releaseAppShell()]);
  window.location.reload();
}

// The page keeps the banner's reported height free; the bottom system-bar inset is added only while it is above 0.
function setNativeAdInset(px: number): void {
  document.documentElement.style.setProperty('--native-ad-inset', `${px}px`);
  document.documentElement.toggleAttribute('data-native-ad-visible', px > 0);
}

/**
 * Creates the Android ads controller. It loads the AdMob plugin with a dynamic import only when it
 * first needs it, so the web entry chunk never contains the plugin (Native app ads 1, 10).
 */
function createAppNativeAds(view: () => LocalPracticeApp): NativeAds {
  return createNativeAds({
    loadPlugin: () => import('@capacitor-community/admob'),
    ids: __ADMOB_IDS__,
    setInset: setNativeAdInset,
    onPrivacyOptionsRequired: (required) => view().setAdPrivacyOptionsAvailable(required),
    warn: (message, error) => {
      if (error === undefined) {
        console.warn(message);
      } else {
        console.warn(message, error);
      }
    }
  });
}

/** The RenderAppOptions that connect the app to the Android ads controller. */
function nativeAdsAppOptions(ads: NativeAds): Pick<RenderAppOptions, 'onBeforeViewChange' | 'onViewChange' | 'onOverlayOpenChange' | 'onOpenAdPrivacyOptions' | 'onHomeYouTubeTitleChange'> {
  return {
    onBeforeViewChange: (next) => ads.beforeViewChange(next),
    onViewChange: (view) => ads.afterViewChange(view),
    // Every sheet and dialog the app opens hides the banner while it is open (redesign §4 R1-5).
    onOverlayOpenChange: (open) => ads.setOverlayOpen(open),
    // A Home that shows a YouTube song's title has no banner (redesign §8).
    onHomeYouTubeTitleChange: (shown) => ads.setHomeYouTubeTitleShown(shown),
    onOpenAdPrivacyOptions: () => void ads.openPrivacyOptions()
  };
}

/**
 * The title of a YouTube video from YouTube's oEmbed (redesign §7 R2-1 제목), or null when it could not be read; the
 * song keeps its placeholder name then.
 */
async function fetchYouTubeTitle(videoId: string): Promise<string | null> {
  try {
    const response = await fetch(youtubeOEmbedUrl(videoId), { credentials: 'omit' });
    if (!response.ok) {
      console.warn(`Vocal Drill: the YouTube title could not be read (HTTP ${response.status})`);
      return null;
    }
    const body: unknown = await response.json();
    const title = typeof body === 'object' && body !== null && 'title' in body ? body.title : null;
    return typeof title === 'string' ? title : null;
  } catch (error) {
    console.warn('Vocal Drill: the YouTube title could not be read', error);
    return null;
  }
}

/**
 * The popular-song MR list (redesign §7 R2-3d, 앱 읽기), read from its own Cloudflare Pages project, the web app's and the
 * Android app's alike, with no cookie or credential: null when it could not be read (offline, a response that is not OK,
 * text that is not JSON), does not pass the list check as a whole, or has video ids checked more than 30 days ago.
 */
async function loadMrCatalog(): Promise<MrCatalog | null> {
  try {
    const response = await fetch(MR_CATALOG_URL, { credentials: 'omit' });
    const catalog = response.ok ? parseMrCatalog(await response.json()) : null;
    return catalog !== null && isMrCatalogFresh(catalog, new Date()) ? catalog : null;
  } catch (error) {
    console.warn('Vocal Drill: the popular-song list could not be read', error);
    return null;
  }
}

const THIRD_PARTY_NOTICES_URL = '/THIRD_PARTY_NOTICES.txt';

/** The open-source notices the app carries (redesign §4 S11 정보): null when they could not be read. */
async function loadThirdPartyNotices(): Promise<string | null> {
  try {
    const response = await fetch(THIRD_PARTY_NOTICES_URL, { credentials: 'omit' });
    return response.ok ? await response.text() : null;
  } catch (error) {
    console.warn('Vocal Drill: the open-source notices could not be read', error);
    return null;
  }
}

/**
 * The clipboard text, only where the browser already lets the page read it without asking (redesign §7 R2-1 진입):
 * a permission that is not granted, or a browser without the query or the clipboard, reads nothing.
 */
async function readGrantedClipboardText(): Promise<string | null> {
  try {
    const permission = await navigator.permissions.query({ name: 'clipboard-read' as PermissionName });
    if (permission.state !== 'granted') {
      return null;
    }
    return await navigator.clipboard.readText();
  } catch (error) {
    console.warn('Vocal Drill: the clipboard could not be read', error);
    return null;
  }
}

/**
 * The Android app's clipboard through the AppShell plugin (redesign §7 R2-2): the add-song sheet asks whether it holds
 * text without reading it, and reads it only on the tap. A failed call is reported and answers as an empty clipboard.
 */
function appShellClipboard(): NativeClipboard {
  return {
    hasText: () => appShell.hasClipboardText().catch((error: unknown) => {
      warnAppShellFailure('checking the clipboard', error);
      return false;
    }),
    readText: () => appShell.readClipboardText().catch((error: unknown) => {
      warnAppShellFailure('reading the clipboard', error);
      return null;
    })
  };
}

/**
 * Hands every text and audio or video file shared to the Android app to the booted app (redesign §7 R2-2, R2-2b): the listener is added before the
 * plugin hears the app is ready, and each announcement, and the ready answer, takes the one share the plugin keeps, so a
 * share kept before is taken once.
 */
function receiveShares(app: LocalPracticeApp): void {
  const takeShare = () => {
    void appShell.takeSharedText()
      .then((text) => {
        if (text !== null) {
          app.receiveSharedText(text);
        }
      })
      .catch((error: unknown) => warnAppShellFailure('taking the shared text', error));
    // A shared audio or video file (redesign §7 R2-2b): its copy is read from the app's storage and added as a picked file.
    void appShell.takeSharedFile()
      .then(async (shared) => {
        if (shared === 'too-large') {
          app.receiveSharedFile('too-large');
          return;
        }
        if (shared !== null) {
          const response = await fetch(shared.url);
          if (!response.ok) {
            throw new Error(`the shared file copy answered ${response.status}`);
          }
          const blob = await response.blob();
          app.receiveSharedFile(new File([blob], shared.name, { type: shared.type || blob.type }), shared.audioOnly);
        }
      })
      .catch((error: unknown) => warnAppShellFailure('taking the shared file', error));
  };
  window.addEventListener('vocaldrill:share', takeShare);
  void appShell.setShareHandlerReady(true)
    .then(takeShare, (error: unknown) => warnAppShellFailure('reporting the share handler ready', error));
}

/**
 * The song session's playback (redesign §7 R2-1): a YouTube song plays in its player, any other song in the audio
 * engine. A stop stops both, so a song left for another never keeps sounding. A system interruption of the audio
 * engine pauses the run as a whole (Playback lifecycle): with a YouTube song the video is paused with it, as for the
 * background, so the run and the video agree and Resume plays it again.
 */
function createSongPlayback(
  audio: LocalAudioEngine,
  youtube: YouTubePlayer,
  youtubeSongCurrent: () => boolean,
  holdPlayback: () => Promise<void> | null
) {
  const startSong = (request: PlayRequest & { tempoRate: number }) => (youtubeSongCurrent()
    ? youtube.play({ segment: request.segment, startSec: request.startSec, tempoRate: request.tempoRate, onEnded: request.onEnded })
    : audio.play(request));
  const pauseSong = () => (youtubeSongCurrent() ? youtube.pause() : audio.pause());
  // The pass of a take waits for its recorder (redesign §6 R3-1). While it waits this object is the one owner of what the
  // student last asked for (paused by a pause or a system interruption, play again by a resume, cancelled by a stop):
  // the pass starts as that says, and once it started the engine and the player take every later pause and resume.
  let held: { cancelled: boolean; paused: boolean } | null = null;
  return {
    play: async (request: PlayRequest & { tempoRate: number }) => {
      const hold = holdPlayback();
      if (!hold) {
        return startSong(request);
      }
      const waiting = { cancelled: false, paused: false };
      held = waiting;
      await hold;
      if (held === waiting) {
        held = null;
      }
      if (waiting.cancelled) {
        return 'cancelled' as const;
      }
      const starting = startSong(request);
      if (waiting.paused) {
        await pauseSong();
      }
      return starting;
    },
    stop: () => {
      if (held) {
        held.cancelled = true;
      }
      youtube.stop();
      audio.stop();
    },
    pause: () => {
      if (held) {
        held.paused = true;
      }
      return pauseSong();
    },
    resume: () => {
      if (held) {
        held.paused = false;
        return Promise.resolve();
      }
      return youtubeSongCurrent() ? youtube.resume() : audio.resume();
    },
    onInterrupted: (listener: () => void) => audio.onInterrupted(() => {
      if (held) {
        held.paused = true;
      }
      if (youtubeSongCurrent()) {
        youtube.pause();
      }
      listener();
    })
  };
}

/**
 * Onboarding ② asks for the microphone once and closes what it got at once (redesign §4 R1-5): Practice asks for it
 * again when it starts listening. A refusal, and a browser without a microphone, settle with false; onboarding says
 * then that it can be allowed in Practice.
 */
async function requestMicrophonePermission(): Promise<boolean> {
  const mediaDevices = navigator.mediaDevices as MediaDevices | undefined;
  if (typeof mediaDevices?.getUserMedia !== 'function') {
    return false;
  }
  let stream: MediaStream;
  try {
    stream = await mediaDevices.getUserMedia({ audio: true });
  } catch (error) {
    console.warn('Vocal Drill: the microphone was not given during onboarding', error);
    return false;
  }
  for (const track of stream.getTracks()) {
    track.stop();
  }
  return true;
}

async function bootstrap(rootElement: HTMLElement): Promise<void> {
  void registerPwa();
  const store = await LocalPracticeStore.open();
  const appSettings = await store.getAppSettings();
  // The resume row's song (redesign §5-5 R1-3): the app opens without it when it cannot be read, and says so on Home.
  let lastPracticeTemplateId: string | null = null;
  let lastPracticeReadFailed = false;
  try {
    lastPracticeTemplateId = await store.getLastPracticeTemplateId();
  } catch (error) {
    lastPracticeReadFailed = true;
    console.warn('Vocal Drill: the last practice song could not be read', error);
  }
  const initialLocale = resolveAppLocale(appSettings.language, navigator.languages);
  const runtimeLocale = createRuntimeLocale(appSettings.language, navigator.languages);
  const launchState = deriveAppLaunchState(
    appSettings,
    window.sessionStorage,
    typeof import.meta.env.VITE_LAUNCH_AD_FRAME_URL === 'string' ? import.meta.env.VITE_LAUNCH_AD_FRAME_URL : null,
    window.location.origin
  );
  const audio = new LocalAudioEngine();
  const pitchShiftCapability = audio.getPitchShiftCapability();
  let app: LocalPracticeApp;
  // Only the Capacitor Android app shows ads.
  const platform: AppPlatform = nativePlatform() === 'android' ? 'android' : 'web';
  const ads = platform === 'android' ? createAppNativeAds(() => app) : null;
  nativeAds = ads;
  let progressPresenter: PracticeProgressPresenter;
  let takeRecorder: TakeRecorder<RecordingMode>;
  // Whether the recorder that is ready or recording holds video: the camera as the recording mode, until the recorder says it
  // fell back to sound only. The lines about what is recorded say "recording" as a video one only for video.
  let recordingHoldsVideo = false;
  const setRecordingHoldsVideo = (video: boolean) => {
    recordingHoldsVideo = video;
    app.setRecordingVideo(video);
  };
  // The practice's progress goes to the Practice view and to the record mode, which records each repeat (redesign §6
  // "R3-1 개정: 녹음 모드").
  const onSessionEvent = (event: PracticeProgressEvent) => {
    progressPresenter.handleSessionEvent(event);
    takeRecorder.handleSessionEvent(event).catch(() => {
      // A take that could not be saved or deleted was reported by stopActiveRecording, with the recovery guidance.
    });
  };
  // The length the YouTube player told for the video on show; 0 until it does (a take of a video of unknown length).
  let latestYoutubeDurationSec = 0;
  // While the take of a pass waits for the take before to be saved and for its recorder, the pass is held back
  // (redesign §6 "R3-1 개정: 녹음 모드").
  let playbackHold: Promise<void> | null = null;
  // The YouTube song in Practice plays in its player; its position is the song's position (redesign §7 R2-1).
  const youtubeSongCurrent = () => {
    const current = practice.currentTemplate();
    return current !== null && isYouTubeTemplate(current);
  };
  const playbackPositionSec = () => (youtubeSongCurrent() ? youtube.playbackPositionSec : audio.playbackPositionSec);
  const youtube = createYouTubePlayer({
    window: window as Window & YouTubeApiWindow,
    document,
    origin: window.location.origin,
    onStatus: (status) => {
      // A video that stops playing ends the run; the media area says why.
      if (status !== 'loading' && status !== 'ready' && youtubeSongCurrent() && session.playbackState !== 'idle') {
        session.stop();
        onSessionEvent({ type: 'playback-failed', reason: 'unknown' });
      }
      practice.youtubeStatus(status);
      app.setYouTubePlayerStatus(status, youtube.playbackRates);
    },
    onPlaying: () => practice.youtubePlaying(),
    onDuration: (durationSec) => {
      latestYoutubeDurationSec = durationSec;
      practice.youtubeDurationKnown(durationSec);
    },
    // The student's own tap on the video pauses or resumes the practice with it.
    onStudentPause: () => {
      if (session.playbackState === 'playing') {
        void session.pause().then(() => app.setPlaybackState(session.playbackState));
      }
    },
    // In the background the practice stays paused, and the video is paused again.
    onStudentPlay: () => {
      if (session.playbackState !== 'paused' || document.visibilityState === 'hidden') {
        return false;
      }
      void session.resume().catch(() => app.setPlaybackFailure('unknown'));
      app.setPlaybackState(session.playbackState);
      return true;
    },
    // The video's own play button with no run going starts the practice as the play button under it does; in the
    // background nothing starts (the player has already paused the video).
    onStudentStart: () => {
      if (session.playbackState === 'idle' && document.visibilityState !== 'hidden') {
        app.pressPlayButton();
      }
    }
  });
  const session = new LocalPracticeSession(
    createSongPlayback(audio, youtube, youtubeSongCurrent, () => playbackHold),
    (reason) => {
      app.setPitchShiftCapability(audio.getPitchShiftCapability());
      app.setPlaybackFailure(reason);
    },
    onSessionEvent
  );
  // The AudioWorklet pipeline by default, YIN when it is missing or fails to start (Redesign 2026-11 §9.4).
  const pitchMonitor = new FallbackPitchMonitor({
    selection: selectPitchPipeline(window.location.search),
    audioWorkletSupported: browserSupportsAudioWorklet(window),
    worklet: new NextLivePitchMonitor({ tuningOffsetCents: appSettings.microphoneCalibrationCents }),
    yin: new LivePitchMonitor({ tuningOffsetCents: appSettings.microphoneCalibrationCents }),
    onStarted: (pipeline) => {
      document.documentElement.dataset.pitchPipeline = pipeline;
    }
  });
  const warmupAudio = new WarmupAudioEngine();
  const exportPort = createWebExportPort(navigator, document, URL, () => recordingShareTitle(runtimeLocale.current()));
  const sharePort = createSharePort();
  // The screen stays on while a song plays, a take records or a warm-up runs (Redesign 2026-11 §9.2).
  const screenOn = createWakeLockController({
    keepScreenOn: appShell.available ? (on) => appShell.setKeepScreenOn(on) : undefined,
    wakeLock: 'wakeLock' in navigator ? navigator.wakeLock : undefined,
    documentRef: document,
    reportError: (error) => warnAppShellFailure('keeping the screen on', error)
  });
  // The screen stays on while practice is active or a take video is made: the two states are joined by OR, in either order.
  let practiceActive = false;
  let takeVideoMaking = false;
  const syncScreenOn = () => screenOn.setActive(practiceActive || takeVideoMaking);
  let currentRecordingToken: RecordingOperationToken | null = null;
  const practice = createPracticeWiring({
    store,
    audio,
    session,
    warmup: warmupAudio,
    pitchMonitor,
    startPractice: createStartPracticeHandler({ store, audio }),
    // A take whose pass is held for its recorder or being recorded is not cut off by a moved range.
    takeInProgress: () => takeRecorder.state === 'starting' || takeRecorder.state === 'recording',
    // A prepared take (the record mode on) holds a recording draft of the song, and a whole-song recording holds a token.
    recordingOpen: () => takeRecorder.state !== 'idle' || currentRecordingToken !== null,
    stopRecordingIfActive: async () => {
      // Leaving the screen turns the record mode off and ends a take that records without saving it, and no result opens
      // over the screen left (redesign §6 "R3-1 개정: 녹음 모드").
      unshownTake = null;
      if (takeRecorder.state !== 'idle') {
        try {
          await takeRecorder.abort('left');
        } catch {
          // A take that could not be deleted was reported by stopActiveRecording; the student still leaves.
        }
        unshownTake = null;
        return false;
      }
      if (!currentRecordingToken) {
        return false;
      }
      await stopActiveRecording(currentRecordingToken);
      return true;
    },
    afterTemplateDeleted: () => void recovery.refresh(),
    runtimeLocale,
    view: () => app,
    progress: () => progressPresenter,
    activeSemitoneShift: () => session.activeSemitoneShift,
    fetchYouTubeTitle
  });
  let recordingLimitTimer: { token: RecordingOperationToken; timerId: number } | null = null;
  let activeTake: ActiveTake | null = null;
  let latestPitch: DetectedPitch | null = null;
  let recordingPitchSamples: DetectedPitch[] = [];
  const stopPractice = practice.stopPractice;
  // A saved recording ends the practice before its result opens; a discarded one leaves the practice as it is. A section
  // take leaves the practice going: its result opens when the student stops (redesign §6 "R3-1 개정: 녹음 모드").
  const recordingCoordinator = createRecordingOperationCoordinator<ActiveLocalRecording, LocalRecording | null>(
    (recording, intent) => {
      if (intent !== 'save') {
        return recording.discard().then(() => null);
      }
      return takeRecorder.state === 'idle' ? stopRecordingBeforePracticeTeardown(recording, stopPractice) : recording.stop();
    }
  );
  const fatalRecordingTokens = new WeakSet<RecordingOperationToken>();
  const recordingStopPromises = new WeakMap<RecordingOperationToken, Promise<'write-failed' | void>>();
  const clearRecordingLimitTimer = (token: RecordingOperationToken) => {
    if (recordingLimitTimer?.token !== token) {
      return;
    }
    window.clearTimeout(recordingLimitTimer.timerId);
    recordingLimitTimer = null;
  };
  const settings = createSettingsWiring({
    store,
    stored: appSettings,
    view: () => app,
    runtimeLocale,
    pitchMonitor,
    ...(ads ? { ads: { setConsent: (consent) => void ads.setConsent(consent) } } : {})
  });
  const recovery = createRecoveryWiring({ store, runtimeLocale, view: () => app });
  // Each frame's target is decided once and shown in Practice, on the
  // recording overlay and in the stored recording alike (Target-note feedback 1).
  const reportLivePitch = (pitch: DetectedPitch) => {
    const sourceTimeSec = playbackPositionSec();
    const targeted: DetectedPitch = { ...pitch, target: practice.frameTarget(sourceTimeSec), sourceTimeSec };
    latestPitch = targeted;
    if (currentRecordingToken && recordingCoordinator.isActive(currentRecordingToken)) {
      recordingPitchSamples.push(targeted);
    }
    app.setLivePitch(targeted);
  };
  // The one place that decides a section take's save that did not succeed, whatever failed (a fatal write report, the
  // final write, the delete of its pieces): the take is lost, its pieces are deleted where possible (a draft that stays
  // is in the recovery list) and the recorder shows the take line. Whole and free recordings never come here.
  const loseSectionTake = async (token: RecordingOperationToken, intent: RecordingStopIntent): Promise<boolean> => {
    const lost = activeTake;
    if (intent !== 'save' || takeRecorder.state !== 'ending' || lost?.token !== token || lost.recordingId === null) {
      return false;
    }
    try {
      await store.discardRecordingDraft(lost.recordingId);
    } catch {
      // The pieces stay as a recoverable draft, which the list refresh below shows; the student is told the take is lost.
    }
    await recovery.refresh();
    return true;
  };
  // The last take of the record mode saved since a result last opened: it opens when the student stops or the repeats end.
  let unshownTake: LocalRecording | null = null;
  // A take of the record mode waits for its result to open until the student stops (redesign §6 "R3-1 개정: 녹음
  // 모드"); a free singing or warm-up recording opens the result page at once.
  const showSavedRecording = (finished: LocalRecording, recordModeTake: boolean): void => {
    if (recordModeTake) {
      unshownTake = finished;
      return;
    }
    app.showRecording(finished);
  };
  // A section take opens as the result sheet over Practice, with the takes of its song for the number and the comparison
  // (null when they cannot be read, and the sheet opens without them).
  const showTakeResult = async (finished: LocalRecording, templateId: string): Promise<void> => {
    let songTakes: ReviewTake[] | null = null;
    try {
      songTakes = await store.listSectionTakes(templateId);
    } catch {
      // The sheet opens without the number and the comparison; the take itself is saved.
    }
    app.showTakeReview({ recording: finished, songTakes });
  };
  const stopActiveRecording = (token: RecordingOperationToken, intent: RecordingStopIntent = 'save'): Promise<'write-failed' | void> => {
    const cached = recordingStopPromises.get(token);
    if (cached) {
      return cached;
    }
    // A recording the record mode ends is one of its takes; a free singing or warm-up one ends with the mode off.
    const recordModeTake = takeRecorder.state !== 'idle';
    const stopping = recordingCoordinator.stop(token, intent);
    if (!stopping) {
      return Promise.resolve();
    }
    clearRecordingLimitTimer(token);
    const stopPromise = stopping
      .then((finished) => {
        if (finished !== null) {
          // Stored, shown or not: Home's resume card reads its takes again (redesign §12-7).
          app.takesChanged();
        }
        if (finished !== null && currentRecordingToken === token && !fatalRecordingTokens.has(token)) {
          return showSavedRecording(finished, recordModeTake);
        }
        return undefined;
      })
      .catch(async (error: unknown) => {
        if (await loseSectionTake(token, intent)) {
          return 'write-failed' as const;
        }
        return recovery.failRecordingStop(error, {
          fatal: () => fatalRecordingTokens.has(token),
          current: () => currentRecordingToken === token
        });
      })
      .finally(() => {
        if (currentRecordingToken === token) {
          currentRecordingToken = null;
          activeTake = null;
          app.setRecordingActive(false);
        }
        recordingStopPromises.delete(token);
      });
    recordingStopPromises.set(token, stopPromise);
    return stopPromise;
  };
  const takeStart = (template: PracticeTemplate): TakeStart => {
    const youtubeSong = isYouTubeTemplate(template);
    return {
      template,
      semitones: youtubeSong ? 0 : session.activeSemitoneShift,
      tempoRate: youtubeSong ? appliedYouTubeRate(session.activeTempoRate, youtube.playbackRates) : session.activeTempoRate,
      source: youtubeSong ? 'youtube' : 'file'
    };
  };
  // The key and tempo of the pass that sounds now; YouTube has no key, and its rate is the one the player applied.
  const playedPass = (): PlayedPass => {
    const youtubeSong = youtubeSongCurrent();
    return {
      semitones: youtubeSong ? 0 : session.activeSemitoneShift,
      tempoRate: youtubeSong ? appliedYouTubeRate(session.activeTempoRate, youtube.playbackRates) : session.activeTempoRate
    };
  };
  // The pass started playing, after the recorder ran: its start in the audio is how long the recorder has run.
  const markTakePassStart = () => {
    const take = activeTake;
    if (take?.recording) {
      take.passStartedAt = Date.now();
      take.passStartAudioMs = take.recording.elapsedMs();
      take.played = playedPass();
    }
  };
  // The take as the store keeps it: the pass and the key and tempo that were heard, and where the pass began in the audio.
  const takeToSave = (take: ActiveTake): TakeInfo => {
    const info = take.readInfo ? take.readInfo() : { ...FREE_TAKE, reference: [] };
    if (info.mode === 'section') {
      return { ...info, ...take.played, passStartAudioMs: take.passStartAudioMs };
    }
    return info;
  };
  // The recording of a take ends at the limit without being saved, any other recording is saved as it is (redesign §6 R3-1).
  const endRecordingAtLimit = (token: RecordingOperationToken) => {
    if (currentRecordingToken !== token || !recordingCoordinator.isActive(token)) {
      return;
    }
    if (takeRecorder.state !== 'idle') {
      takeRecorder.abort('limit').catch(() => {
        // stopActiveRecording reports the localized recovery error for this token.
      });
      return;
    }
    app.setPracticeMessage(practiceRuntimeMessage(runtimeLocale.current(), 'recording-limit', { video: recordingHoldsVideo }));
    void stopActiveRecording(token).catch(() => {
      // stopActiveRecording reports the localized recovery error for this token.
    });
  };
  const failRecordingWrite = (token: RecordingOperationToken) => {
    if (!recordingCoordinator.markFatal(token) || currentRecordingToken !== token) {
      return;
    }
    fatalRecordingTokens.add(token);
    clearRecordingLimitTimer(token);
    // A take is deleted with its pieces and says so; a whole-song or free recording keeps what was saved.
    if (takeRecorder.state !== 'idle') {
      takeRecorder.abort('write-failed')
        .catch(() => {
          // The localized write failure remains actionable after cleanup failure.
        })
        .finally(recovery.refresh);
      return;
    }
    app.setRecordingActive(false);
    app.setPracticeMessage(uiFeedbackMessage(runtimeLocale.current(), 'recording-write-failed'));
    stopActiveRecording(token)
      .catch(() => {
        // The localized write failure remains actionable after cleanup failure.
      })
      .finally(recovery.refresh);
  };
  // The options both kinds of recording start with: the recording of a take and the toggle recording.
  const recordingOptions = (mode: RecordingMode, templateId: string | null, token: RecordingOperationToken, take: ActiveTake): StartRecordingOptions => ({
    recordingId: (take.recordingId = crypto.randomUUID()),
    templateId,
    sink: store,
    drawPitchOverlay: (context, width, height) => drawPitchOverlay(context, width, height, latestPitch, recordingPitchSamples, runtimeLocale.current()),
    getPitchSamples: () => recordingPitchSamples,
    getTake: () => takeToSave(take),
    includeCamera: mode === 'camera',
    onFallback: (reason) => {
      if (currentRecordingToken !== token) {
        return;
      }
      const feedbackKey = {
        'video-unsupported': 'recording-video-unsupported',
        'camera-denied': 'recording-camera-denied',
        'camera-unavailable': 'recording-camera-unavailable'
      } as const;
      app.setPracticeMessage(uiFeedbackMessage(runtimeLocale.current(), feedbackKey[reason]));
    },
    onFatalError: () => failRecordingWrite(token)
  });
  const assertStorageForRecording = async () => {
    const storage = 'storage' in navigator ? navigator.storage : undefined;
    const storageAssessment = await assessRecordingStorage(storage);
    if (!storageAssessment.allowed) {
      throw new CatalogCopyError(uiFeedbackMessage(runtimeLocale.current(), 'recording-storage-low'));
    }
  };
  const armLimitTimer = (token: RecordingOperationToken) => {
    const timerId = window.setTimeout(() => endRecordingAtLimit(token), MAX_RECORDING_DURATION_MS);
    recordingLimitTimer = { token, timerId };
  };
  // Starts the recording of free singing or a warm-up; it ends with stopActiveRecording.
  const startPlainRecording = async (mode: RecordingMode, templateId: string | null, readTake: () => TakeInfo): Promise<boolean> => {
    const token = recordingCoordinator.begin();
    if (!token) {
      return false;
    }
    currentRecordingToken = token;
    const take: ActiveTake = { token, readInfo: readTake, recording: null, passStartedAt: null, passStartAudioMs: null, played: null, recordingId: null };
    activeTake = take;
    try {
      await assertStorageForRecording();
      recordingPitchSamples = [];
      const startedRecording = await startLocalRecording(recordingOptions(mode, templateId, token, take));
      const attached = await attachRecordingOrCleanup(recordingCoordinator, token, startedRecording, onUnattachedCleanupError(token));
      if (!attached) {
        if (currentRecordingToken === token) {
          currentRecordingToken = null;
          activeTake = null;
        }
        return false;
      }
      take.recording = startedRecording;
      setRecordingHoldsVideo(startedRecording.hasVideo);
      if (!recordingCoordinator.isActive(token)) {
        return false;
      }
      armLimitTimer(token);
      return recordingCoordinator.isActive(token);
    } catch (error) {
      clearRecordingLimitTimer(token);
      const completed = recordingCoordinator.complete(token);
      if (completed && currentRecordingToken === token) {
        currentRecordingToken = null;
        activeTake = null;
      }
      throw error;
    }
  };
  const onUnattachedCleanupError = (token: RecordingOperationToken) => () => {
    void recovery.refresh();
    if (currentRecordingToken === token && !fatalRecordingTokens.has(token)) {
      app.setPracticeMessage(recordingRecoveryMessage(runtimeLocale.current()));
    }
  };
  // The take that waits for its pass: its microphone, camera and draft are ready, its recorder is not started.
  let preparedTake: { token: RecordingOperationToken; prepared: PreparedLocalRecording; take: ActiveTake } | null = null;
  const prepareTake = async (mode: RecordingMode): Promise<void> => {
    const template = practice.currentTemplate();
    const token = recordingCoordinator.begin();
    if (template?.type !== 'song' || !token) {
      throw new Error('A take needs a song and no other recording in progress.');
    }
    currentRecordingToken = token;
    const take: ActiveTake = { token, readInfo: null, recording: null, passStartedAt: null, passStartAudioMs: null, played: null, recordingId: null };
    activeTake = take;
    try {
      await assertStorageForRecording();
      const prepared = await prepareLocalRecording(recordingOptions(mode, template.id, token, take));
      preparedTake = { token, prepared, take };
      // Only a take that is still wanted says what it holds: one made ready after the record mode went off, or after
      // Practice was left, is released and must not set the words of whatever is recorded next.
      if (takeRecorder.isOn && currentRecordingToken === token) {
        setRecordingHoldsVideo(prepared.hasVideo);
      }
    } catch (error) {
      recordingCoordinator.complete(token);
      if (currentRecordingToken === token) {
        currentRecordingToken = null;
        activeTake = null;
      }
      throw error;
    }
  };
  const releasePreparedTake = async (): Promise<void> => {
    const pending = preparedTake;
    if (!pending) {
      return;
    }
    preparedTake = null;
    try {
      await pending.prepared.cancel();
    } catch (error) {
      void recovery.refresh();
      throw error;
    } finally {
      recordingCoordinator.complete(pending.token);
      if (currentRecordingToken === pending.token) {
        currentRecordingToken = null;
        activeTake = null;
      }
    }
  };
  // The recorder of a take runs before the pass it records sounds; one that does not run in time is given up.
  const waitForRecorder = async (started: Promise<void>): Promise<boolean> => {
    let timerId = 0;
    const tooSlow = new Promise<false>((resolve) => {
      timerId = window.setTimeout(() => resolve(false), RECORDER_START_LIMIT_MS);
    });
    try {
      return await Promise.race([started.then(() => true as const), tooSlow]);
    } finally {
      window.clearTimeout(timerId);
    }
  };
  const beginTake = async (): Promise<'started' | 'too-slow' | boolean> => {
    const template = practice.currentTemplate();
    const pending = preparedTake;
    if (!pending || template?.type !== 'song') {
      await releasePreparedTake();
      return false;
    }
    preparedTake = null;
    const { token, prepared, take } = pending;
    try {
      take.readInfo = sectionTakeReader(takeStart(template), session.activePassSegment, () => latestYoutubeDurationSec);
      recordingPitchSamples = [];
      const { recording, started } = await prepared.start({ afterWait: true });
      const attached = await attachRecordingOrCleanup(recordingCoordinator, token, recording, onUnattachedCleanupError(token), 'discard');
      if (!attached) {
        if (currentRecordingToken === token) {
          currentRecordingToken = null;
          activeTake = null;
        }
        return false;
      }
      take.recording = recording;
      armLimitTimer(token);
      try {
        return (await waitForRecorder(started)) ? 'started' : 'too-slow';
      } catch (error) {
        await stopActiveRecording(token, 'discard').catch(() => undefined);
        throw error;
      } finally {
        // A recorder that failed after it was given up on goes with its discarded take.
        started.catch(() => undefined);
      }
    } catch (error) {
      clearRecordingLimitTimer(token);
      if (recordingCoordinator.complete(token) && currentRecordingToken === token) {
        currentRecordingToken = null;
        activeTake = null;
      }
      throw error;
    }
  };
  // The pass being decided waits until the returned function lets it go (redesign §6 "R3-1 개정: 녹음 모드").
  const holdPass = (): (() => void) => {
    let release: () => void = () => undefined;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    playbackHold = hold;
    return () => {
      if (playbackHold === hold) {
        playbackHold = null;
      }
      release();
    };
  };
  takeRecorder = createTakeRecorder<RecordingMode>({
    prepare: prepareTake,
    release: releasePreparedTake,
    holdPass,
    begin: beginTake,
    end: (intent) => (currentRecordingToken ? stopActiveRecording(currentRecordingToken, intent) : Promise.resolve()),
    passStarted: markTakePassStart,
    // The mode turned on in the middle of a pass plays that pass again from A, so its take is whole (redesign §6
    // "R3-1 개정: 녹음 모드"); the transport shows it playing.
    restartPassIfPlaying: () => {
      if (session.playbackState === 'playing' && session.restartPass()) {
        app.setPlaybackState(session.playbackState);
      }
    },
    showResult: () => {
      // A Play that came while the take of the stop was still being deleted or saved has started the practice again:
      // the result waits for the next stop (redesign §6 "R3-1 개정: 녹음 모드", the result sheet).
      if (session.playbackState === 'playing') {
        return;
      }
      const finished = unshownTake;
      unshownTake = null;
      if (!finished) {
        return;
      }
      // A take of a section opens as the sheet over Practice; a take whose section was never known opens the result page.
      if (takeOf(finished).mode === 'section' && finished.templateId !== null) {
        void showTakeResult(finished, finished.templateId);
      } else {
        app.showRecording(finished);
      }
    },
    notSavedMessage: (reason) => practiceRuntimeMessage(
      runtimeLocale.current(),
      reason === 'write-failed' ? 'take-write-failed' : reason === 'start-too-slow' ? 'take-start-too-slow' : 'take-not-saved',
      { video: recordingHoldsVideo }
    ),
    view: {
      setRecordingState: (state) => app.setRecordingState(state),
      setRecordingBusy: (busy) => app.setRecordingBusy(busy),
      setPracticeMessage: (message) => app.setPracticeMessage(message),
      showRecordingStartFailure: (error) => app.showRecordingStartFailure(error)
    }
  });
  // With the record mode on, a pass paused in its middle is played again from A (redesign §6 "R3-1 개정: 녹음 모드").
  session.setResumeRestartsPass(() => takeRecorder.isOn);
  const appOptions: RenderAppOptions = {
    theme: launchState.theme,
    locale: initialLocale,
    languagePreference: appSettings.language,
    calibrationCents: appSettings.microphoneCalibrationCents,
    adConsent: appSettings.adConsent,
    noteNotation: appSettings.noteNotation,
    showReference: appSettings.showReference,
    rangeTests: appSettings.rangeTests,
    warmupProgram: appSettings.warmupProgram,
    pitchShiftEnabled: pitchShiftCapability.enabled,
    pitchShiftReason: pitchShiftCapability.reason,
    lastPracticeTemplateId,
    lastPracticeReadFailed,
    playbackSourceSec: playbackPositionSec,
    // The Android app reads its clipboard only through the plugin, never through the web clipboard (redesign §7 R2-2).
    ...(platform === 'android' ? { nativeClipboard: appShellClipboard() } : { onReadClipboardText: readGrantedClipboardText }),
    loadMrCatalog,
    loadThirdPartyNotices,
    onYouTubePlayerMount: (host, videoId, frameTitle) => {
      latestYoutubeDurationSec = 0;
      return youtube.mount(host, videoId, frameTitle);
    },
    onYouTubePlayerUnmount: () => youtube.unmount(),
    onRetryYouTubePlayer: () => youtube.retry(),
    showLaunchGate: launchState.showLaunchGate,
    launchAdFrame: launchState.launchAdFrame,
    onDismissLaunchGate: () => markLaunchGateSeen(window.sessionStorage),
    showOnboarding: !appSettings.onboardingCompleted,
    practiceVisited: appSettings.practiceVisited,
    // Only the web build keeps a browser history entry; no Capacitor native platform does (redesign §4 R1-5, §9.1).
    webBackHistory: !isNativeApp() && nativePlatform() === null,
    onRequestMicrophone: requestMicrophonePermission,
    platform,
    onExitRequested: () => {
      void appShell.moveToBackground().catch((error: unknown) => warnAppShellFailure('moving the app to the background', error));
    },
    onPracticeActivityChange: (active) => {
      practiceActive = active;
      syncScreenOn();
    },
    onTakeShareMaking: (making) => {
      takeVideoMaking = making;
      syncScreenOn();
    },
    ...(ads ? nativeAdsAppOptions(ads) : {}),
    ...settings.handlers,
    ...practice.handlers,
    ...recovery.handlers,
    // A past section take opened full screen: the takes of its song, and its song's sections and length (redesign §6 R3-2).
    // The History tab lists every stored take with its samples and song, never its audio (redesign §6 R3-3).
    onListHistory: () => store.listHistory(),
    onListTemplateTakes: (templateId) => store.listTemplateTakes(templateId),
    onReadSongTakes: (templateId) => store.listSectionTakes(templateId),
    onReadTakeContext: async (templateId) => {
      const template = await store.getTemplate(templateId);
      return template?.type === 'song' ? { name: template.name, sections: template.sections ?? [], durationSec: template.source.durationSec } : null;
    },
    // A name typed in My songs writes only the name (redesign §4 R1-4, renaming); a list that could not be reloaded
    // is no rename failure.
    onRenameTemplate: async (templateId, name) => {
      const updated = await store.updateTemplateTitle(templateId, name, Date.now());
      practice.updateCurrentTemplate(updated);
      let templates: PracticeTemplate[];
      try {
        templates = await store.listTemplates();
      } catch {
        return { template: updated, listRefresh: 'list-refresh-failed' };
      }
      app.setTemplates(templates);
      return updated;
    },
    onPracticeRepeatSettingsChange: async ({ loopCount, restSeconds }) => {
      const currentTemplate = practice.currentTemplate();
      if (!currentTemplate) {
        throw new Error('연습 템플릿을 먼저 열어주세요.');
      }
      const updated = await store.updateTemplateRepeatSettings(
        currentTemplate.id,
        { loopCount, restSeconds },
        Date.now()
      );
      if (practice.updateCurrentTemplate(updated) && updated.type === 'song') {
        session.updateRepeatSettings({ loopCount: updated.loopCount, restSeconds: updated.restSeconds });
      }
      // A list that could not be reloaded is no save failure: the saved value stays (redesign §4 R1-6).
      let templates: PracticeTemplate[];
      try {
        templates = await store.listTemplates();
      } catch {
        return { template: updated, listRefresh: 'list-refresh-failed' };
      }
      app.setTemplates(templates);
      return updated;
    },
    // The range test (redesign §6 R3-4) reads the live pitch with a sink of its own and stops the microphone when it ends.
    onStartRangeMonitor: (onPitch, onFailure) => pitchMonitor.start(onPitch, onFailure),
    onStopRangeMonitor: () => pitchMonitor.stop().catch((error: unknown) => warnAppShellFailure('stopping the range test microphone', error)),
    // The share of the range result (redesign share revision S1): the card is made when the result opens, the share port sends it.
    onPrepareRangeShare: async (input) => ({
      file: await renderRangeCard(input),
      fileName: rangeCardFileName(input.test.measuredAt),
      mimeType: 'image/png',
      text: rangeShareText(input),
      title: 'Vocal Drill'
    }),
    onShareRange: (request, signal) => sharePort.share(request, signal),
    // The share of a take (redesign share revision, take video): the video is made in real time, the share port sends it.
    onPrepareTakeShare: async (input, { signal, onProgress }) => {
      const result = await renderTakeVideo(input, { signal, onProgress });
      return {
        file: result.blob,
        fileName: takeVideoFileName(input.recording.createdAt, result.extension),
        mimeType: result.mimeType,
        text: takeShareText(input.locale),
        title: 'Vocal Drill'
      };
    },
    onShareTake: (request, signal) => sharePort.share(request, signal),
    // The warm-up program (redesign §6 R4): its call plays through the warm-up engine, which answers when the audio
    // really starts and ends, and its microphone has a sink of its own that stops when the program ends.
    onStartProgramMonitor: (onPitch, onFailure) => pitchMonitor.start(onPitch, onFailure),
    onStopProgramMonitor: () => pitchMonitor.stop().catch((error: unknown) => warnAppShellFailure('stopping the warm-up program microphone', error)),
    onPreloadProgramNotes: (midis) => warmupAudio.preloadNotes(midis),
    onPlayProgramNotes: (notes, onInterrupted) => warmupAudio.playNotes(notes, (event) => {
      if (event.type === 'interrupted' || event.type === 'backgrounded') {
        onInterrupted();
      }
    }),
    onStopProgramNotes: () => warmupAudio.stop(),
    onStartPitchMonitor: (onFailure) => {
      return pitchMonitor.start(reportLivePitch, (error) => {
        const recordingToken = currentRecordingToken;
        // A take that waits or records is dropped without saving, and the practice stops with it.
        const stopActiveWork = takeRecorder.state !== 'idle'
          ? () => takeRecorder.abort('microphone-failed').finally(stopPractice)
          : recordingToken
            ? async () => {
              await stopActiveRecording(recordingToken);
            }
            : stopPractice;
        void handlePracticeRuntimeFailure(stopActiveWork, onFailure, error).catch(() => {
          // The retry gate is reported from the helper even if cleanup also fails.
        });
      });
    },
    onToggleRecording: async (mode) => {
      // The recording mode only changes while the recorder is idle: until the recorder says what it holds, the chosen
      // mode is what the lines below speak of.
      recordingHoldsVideo = mode === 'camera';
      if (takeRecorder.state !== 'idle') {
        return takeRecorder.press(mode);
      }
      if (currentRecordingToken) {
        await stopActiveRecording(currentRecordingToken);
        return false;
      }
      // A song's record button turns the record mode on (redesign §6 "R3-1 개정: 녹음 모드"); free sing and the
      // warm-ups record at once, and free sing has no current template (redesign §4 R1-4, free sing).
      const template = practice.currentTemplate();
      if (template?.type === 'song') {
        return takeRecorder.press(mode);
      }
      return startPlainRecording(mode, template?.id ?? null, plainTakeInfo);
    },
    onExportRecording: (recording) => exportLocalRecording(recording, exportPort),
    onDeleteRecording: (recordingId) => store.deleteRecording(recordingId),
    onListRecordings: () => store.listRecordings(),
    onDeleteAllData: async () => {
      await stopPractice();
      try {
        await store.deleteDatabase();
      } catch (error) {
        // deleteDatabase() already closed the store connection. On a blocked
        // deletion the app stays up so the user can close the other tab and
        // retry (a retry issues a fresh delete request). On any other failure
        // restart shortly after the failure message renders instead of keeping
        // the app running against the closed connection.
        if (!isDeleteDatabaseBlockedError(error)) {
          window.setTimeout(() => void reloadApp(), DELETE_ALL_FAILURE_RELOAD_DELAY_MS);
        }
        throw error;
      }
      // The cached range card holds the range and its date. A failure to remove it is reported but does not stop the reload: the database is already gone.
      await clearShareCache().catch((error: unknown) => console.warn('Vocal Drill share: removing the cached share card failed', error));
      // Only a completed deletion removes the ad data, so the next launch asks for the choice again (Native app ads 11).
      await ads?.clearStoredData();
      await reloadApp();
    }
  };
  app = renderApp(rootElement, appOptions);
  if (ads) {
    // After the first render, so every controller report finds the app (Native app ads 5).
    void ads.setConsent(appSettings.adConsent);
  }
  progressPresenter = createPracticeProgressPresenter({
    view: app,
    locale: () => runtimeLocale.current(),
    activeSemitoneShift: () => session.activeSemitoneShift,
    activeTempoRate: () => session.activeTempoRate,
    templateLoopCount: () => practice.currentTemplate()?.loopCount ?? null
  });
  // A pause that fails in the background stops the song and the warm-up so nothing keeps sounding (Playback lifecycle 13).
  installBackgroundPause(document, practice.pauseForBackground, () => {
    session.stop();
    warmupAudio.stop();
    onSessionEvent({ type: 'playback-failed', reason: 'unknown' });
    app.setPlaybackFailure('unknown');
  });
  app.setTemplates(await store.listTemplates());
  // A failed first load rejects, so the startup failure screen replaces Home (Failure visibility 4).
  await recovery.loadInitial();
  // Only a booted app takes native BACK; before this, and on the startup failure screen, BACK goes to the background.
  void appShell.setBackHandlerReady(true).catch((error: unknown) => warnAppShellFailure('reporting the back handler ready', error));
  // A booted app showing its first screen takes shares; the web and iOS builds receive none (redesign §7 R2-2).
  if (appShell.available) {
    receiveShares(app);
  }
}
