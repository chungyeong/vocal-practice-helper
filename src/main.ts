import './styles.css';
import type { AdIds } from './ads/admob-ids';
import { createNativeAds, type NativeAds } from './ads/native-ads';
import { deriveAppLaunchState } from './app-settings';
import { createAppShell } from './app-shell';
import { createStartPracticeHandler, LocalPracticeSession } from './app-runtime';
import { LocalAudioEngine, type PlayRequest } from './audio/engine';
import { LivePitchMonitor } from './audio/live-pitch-monitor';
import { NextLivePitchMonitor } from './audio/next-live-pitch-monitor';
import { browserSupportsAudioWorklet, FallbackPitchMonitor } from './audio/pitch-monitor-fallback';
import type { DetectedPitch } from './audio/pitch';
import { WarmupAudioEngine } from './audio/warmup-engine';
import { parseMrCatalog, type MrCatalog } from './catalog/mr-catalog';
import { assessRecordingStorage, startLocalRecording, type ActiveLocalRecording } from './media/recording';
import { createWebExportPort, exportLocalRecording } from './media/export';
import { drawPitchOverlay } from './media/pitch-overlay';
import { handlePracticeRuntimeFailure, installBackgroundPause } from './practice/lifecycle';
import { createPracticeProgressPresenter, type PracticeProgressPresenter } from './practice/practice-progress-presenter';
import { createPracticeWiring } from './practice/practice-wiring';
import { createRecoveryWiring } from './practice/recovery-wiring';
import { createWakeLockController } from './practice/wake-lock';
import {
  attachRecordingOrCleanup,
  createRecordingOperationCoordinator,
  stopRecordingBeforePracticeTeardown,
  type RecordingOperationToken
} from './practice/recording-lifecycle';
import { isNativeApp, markLaunchGateSeen, nativePlatform } from './privacy';
import { createSettingsWiring } from './settings/settings-wiring';
import { isDeleteDatabaseBlockedError, isYouTubeTemplate, LocalPracticeStore, type LocalRecording, type PracticeTemplate } from './storage/local-store';
import { renderApp, type AppPlatform, type LocalPracticeApp, type NativeClipboard, type RenderAppOptions } from './ui/app';
import { renderBootstrapFailure } from './ui/bootstrap-error';
import { registerPwa } from './pwa';
import { CatalogCopyError, practiceRuntimeMessage, recordingRecoveryMessage, resolveAppLocale, uiFeedbackMessage } from './i18n/catalog';
import { createRuntimeLocale } from './i18n/runtime-locale';
import { selectPitchPipeline } from './pitch-pipeline-preview';
import { youtubeOEmbedUrl } from './youtube/link';
import { createYouTubePlayer, type YouTubeApiWindow, type YouTubePlayer } from './youtube/player';

const root = document.querySelector<HTMLElement>('#app');
if (!root) {
  throw new Error('앱 루트를 찾을 수 없습니다.');
}

// The AdMob IDs vite.config.ts bundles for the build mode: the config file's in android-release, Google's test IDs otherwise.
declare const __ADMOB_IDS__: AdIds;
// Whether vite.config.ts found a popular-song MR list to bundle (redesign §7 R2-3): the add-song sheet has its entry.
declare const __MR_CATALOG_AVAILABLE__: boolean;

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

/** The popular-song MR list the build bundles, read from the app's own origin: the web app's and the Android app's alike. */
const MR_CATALOG_URL = '/catalog/mr-catalog.json';

/**
 * The popular-song MR list (redesign §7 R2-3, 읽기): null when it could not be read (offline, a response that is not OK,
 * text that is not JSON) or does not pass the list check as a whole.
 */
async function loadMrCatalog(): Promise<MrCatalog | null> {
  try {
    const response = await fetch(MR_CATALOG_URL, { credentials: 'omit' });
    return response.ok ? parseMrCatalog(await response.json()) : null;
  } catch (error) {
    console.warn('Vocal Drill: the popular-song list could not be read', error);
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
 * Hands every text shared to the Android app to the booted app (redesign §7 R2-2): the listener is added before the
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
function createSongPlayback(audio: LocalAudioEngine, youtube: YouTubePlayer, youtubeSongCurrent: () => boolean) {
  return {
    play: (request: PlayRequest & { tempoRate: number }) => (youtubeSongCurrent()
      ? youtube.play({ segment: request.segment, tempoRate: request.tempoRate, onEnded: request.onEnded })
      : audio.play(request)),
    stop: () => {
      youtube.stop();
      audio.stop();
    },
    pause: () => (youtubeSongCurrent() ? youtube.pause() : audio.pause()),
    resume: () => (youtubeSongCurrent() ? youtube.resume() : audio.resume()),
    onInterrupted: (listener: () => void) => audio.onInterrupted(() => {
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
        progressPresenter.handleSessionEvent({ type: 'playback-failed', reason: 'unknown' });
      }
      app.setYouTubePlayerStatus(status, youtube.playbackRates);
    },
    onDuration: (durationSec) => practice.youtubeDurationKnown(durationSec),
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
    }
  });
  const session = new LocalPracticeSession(
    createSongPlayback(audio, youtube, youtubeSongCurrent),
    (reason) => {
      app.setPitchShiftCapability(audio.getPitchShiftCapability());
      app.setPlaybackFailure(reason);
    },
    (event) => progressPresenter.handleSessionEvent(event)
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
  const exportPort = createWebExportPort();
  // The screen stays on while a song plays, a take records or a warm-up runs (Redesign 2026-11 §9.2).
  const screenOn = createWakeLockController({
    keepScreenOn: appShell.available ? (on) => appShell.setKeepScreenOn(on) : undefined,
    wakeLock: 'wakeLock' in navigator ? navigator.wakeLock : undefined,
    documentRef: document,
    reportError: (error) => warnAppShellFailure('keeping the screen on', error)
  });
  let currentRecordingToken: RecordingOperationToken | null = null;
  const practice = createPracticeWiring({
    store,
    audio,
    session,
    warmup: warmupAudio,
    pitchMonitor,
    startPractice: createStartPracticeHandler({ store, audio }),
    stopRecordingIfActive: async () => {
      if (!currentRecordingToken) {
        return false;
      }
      await stopActiveRecording(currentRecordingToken);
      return true;
    },
    runtimeLocale,
    view: () => app,
    progress: () => progressPresenter,
    activeSemitoneShift: () => session.activeSemitoneShift,
    fetchYouTubeTitle
  });
  let recordingLimitTimer: { token: RecordingOperationToken; timerId: number } | null = null;
  let latestPitch: DetectedPitch | null = null;
  let recordingPitchSamples: DetectedPitch[] = [];
  const stopPractice = practice.stopPractice;
  const recordingCoordinator = createRecordingOperationCoordinator<ActiveLocalRecording, LocalRecording>(
    (recording) => stopRecordingBeforePracticeTeardown(recording, stopPractice)
  );
  const fatalRecordingTokens = new WeakSet<RecordingOperationToken>();
  const recordingStopPromises = new WeakMap<RecordingOperationToken, Promise<void>>();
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
    const targeted: DetectedPitch = { ...pitch, target: practice.frameTarget(sourceTimeSec) };
    latestPitch = targeted;
    if (currentRecordingToken && recordingCoordinator.isActive(currentRecordingToken)) {
      recordingPitchSamples.push(targeted);
    }
    app.setLivePitch({ ...targeted, sourceTimeSec });
  };
  const stopActiveRecording = (token: RecordingOperationToken): Promise<void> => {
    const cached = recordingStopPromises.get(token);
    if (cached) {
      return cached;
    }
    const stopping = recordingCoordinator.stop(token);
    if (!stopping) {
      return Promise.resolve();
    }
    clearRecordingLimitTimer(token);
    const stopPromise = stopping
      .then((finished) => {
        if (currentRecordingToken === token && !fatalRecordingTokens.has(token)) {
          app.showRecording(finished);
        }
      })
      .catch((error: unknown) => recovery.failRecordingStop(error, {
        fatal: () => fatalRecordingTokens.has(token),
        current: () => currentRecordingToken === token
      }))
      .finally(() => {
        if (currentRecordingToken === token) {
          currentRecordingToken = null;
          app.setRecordingActive(false);
        }
        recordingStopPromises.delete(token);
      });
    recordingStopPromises.set(token, stopPromise);
    return stopPromise;
  };
  const appOptions: RenderAppOptions = {
    theme: launchState.theme,
    locale: initialLocale,
    languagePreference: appSettings.language,
    calibrationCents: appSettings.microphoneCalibrationCents,
    adConsent: appSettings.adConsent,
    noteNotation: appSettings.noteNotation,
    showReference: appSettings.showReference,
    pitchShiftEnabled: pitchShiftCapability.enabled,
    pitchShiftReason: pitchShiftCapability.reason,
    lastPracticeTemplateId,
    lastPracticeReadFailed,
    playbackSourceSec: playbackPositionSec,
    // The Android app reads its clipboard only through the plugin, never through the web clipboard (redesign §7 R2-2).
    ...(platform === 'android' ? { nativeClipboard: appShellClipboard() } : { onReadClipboardText: readGrantedClipboardText }),
    mrCatalogAvailable: __MR_CATALOG_AVAILABLE__,
    loadMrCatalog,
    onYouTubePlayerMount: (host, videoId, frameTitle) => youtube.mount(host, videoId, frameTitle),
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
    onPracticeActivityChange: (active) => screenOn.setActive(active),
    ...(ads ? nativeAdsAppOptions(ads) : {}),
    ...settings.handlers,
    ...practice.handlers,
    ...recovery.handlers,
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
    onStartPitchMonitor: (onFailure) => {
      return pitchMonitor.start(reportLivePitch, (error) => {
        const recordingToken = currentRecordingToken;
        const stopActiveWork = recordingToken
          ? () => stopActiveRecording(recordingToken)
          : stopPractice;
        void handlePracticeRuntimeFailure(stopActiveWork, onFailure, error).catch(() => {
          // The retry gate is reported from the helper even if cleanup also fails.
        });
      });
    },
    onToggleRecording: async (mode) => {
      if (currentRecordingToken) {
        await stopActiveRecording(currentRecordingToken);
        return false;
      }
      // Free sing has no current template: its take is saved without a song (redesign §4 R1-4, free sing).
      const templateId = practice.currentTemplate()?.id ?? null;
      const token = recordingCoordinator.begin();
      if (!token) {
        return false;
      }
      currentRecordingToken = token;
      try {
        const storage = 'storage' in navigator ? navigator.storage : undefined;
        const storageAssessment = await assessRecordingStorage(storage);
        if (!storageAssessment.allowed) {
          throw new CatalogCopyError(uiFeedbackMessage(runtimeLocale.current(), 'recording-storage-low'));
        }
        recordingPitchSamples = [];
        const startedRecording = await startLocalRecording({
          recordingId: crypto.randomUUID(),
          templateId,
          sink: store,
          drawPitchOverlay: (context, width, height) => drawPitchOverlay(context, width, height, latestPitch, recordingPitchSamples, runtimeLocale.current()),
          getPitchSamples: () => recordingPitchSamples,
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
          onFatalError: () => {
            if (!recordingCoordinator.markFatal(token) || currentRecordingToken !== token) {
              return;
            }
            fatalRecordingTokens.add(token);
            clearRecordingLimitTimer(token);
            app.setRecordingActive(false);
            app.setPracticeMessage(uiFeedbackMessage(runtimeLocale.current(), 'recording-write-failed'));
            void stopActiveRecording(token)
              .catch(() => {
                // The localized write failure remains actionable after cleanup failure.
              })
              .finally(recovery.refresh);
          }
        });
        const attached = await attachRecordingOrCleanup(
          recordingCoordinator,
          token,
          startedRecording,
          () => {
            void recovery.refresh();
            if (currentRecordingToken === token && !fatalRecordingTokens.has(token)) {
              app.setPracticeMessage(recordingRecoveryMessage(runtimeLocale.current()));
            }
          }
        );
        if (!attached) {
          if (currentRecordingToken === token) {
            currentRecordingToken = null;
          }
          return false;
        }
        if (!recordingCoordinator.isActive(token)) {
          return false;
        }
        const timerId = window.setTimeout(() => {
          if (currentRecordingToken !== token || !recordingCoordinator.isActive(token)) {
            return;
          }
          app.setPracticeMessage(practiceRuntimeMessage(runtimeLocale.current(), 'recording-limit'));
          void stopActiveRecording(token).catch(() => {
            // stopActiveRecording reports the localized recovery error for this token.
          });
        }, MAX_RECORDING_DURATION_MS);
        recordingLimitTimer = { token, timerId };
        return recordingCoordinator.isActive(token);
      } catch (error) {
        clearRecordingLimitTimer(token);
        const completed = recordingCoordinator.complete(token);
        if (completed && currentRecordingToken === token) {
          currentRecordingToken = null;
        }
        throw error;
      }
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
    progressPresenter.handleSessionEvent({ type: 'playback-failed', reason: 'unknown' });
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
