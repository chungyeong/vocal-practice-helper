import './styles.css';
import { deriveAppLaunchState } from './app-settings';
import { createStartPracticeHandler, inspectLocalSource, LocalPracticeSession, updatePracticeTemplate } from './app-runtime';
import { LocalAudioEngine } from './audio/engine';
import { LivePitchMonitor } from './audio/live-pitch-monitor';
import { NextLivePitchMonitor } from './audio/next-live-pitch-monitor';
import type { DetectedPitch } from './audio/pitch';
import { WarmupAudioEngine } from './audio/warmup-engine';
import { assessRecordingStorage, startLocalRecording, type ActiveLocalRecording } from './media/recording';
import { createWebExportPort, exportLocalRecording } from './media/export';
import { createWarmupTemplate } from './practice/warmup-template';
import { handlePracticeRuntimeFailure, stopPracticeLifecycle } from './practice/lifecycle';
import {
  attachRecordingOrCleanup,
  createRecordingOperationCoordinator,
  stopRecordingBeforePracticeTeardown,
  type RecordingOperationToken
} from './practice/recording-lifecycle';
import { markLaunchGateSeen } from './privacy';
import { isDeleteDatabaseBlockedError, LocalPracticeStore, type LocalRecording, type PracticeTemplate } from './storage/local-store';
import { renderApp, type LocalPracticeApp, type RenderAppOptions } from './ui/app';
import { renderBootstrapFailure } from './ui/bootstrap-error';
import { drawPitchSegments } from './ui/pitch-canvas';
import { advancePitchViewport, createPitchViewport, pitchAxisLabels, projectPitchWindow } from './ui/pitch-chart';
import { registerPwa } from './pwa';
import { practiceRuntimeMessage, recordingOverlayCopy, recordingRecoveryMessage, resolveAppLocale, uiFeedbackMessage, type AppLocale } from './i18n/catalog';
import { createRuntimeLocale } from './i18n/runtime-locale';
import { selectPitchPipeline } from './pitch-pipeline-preview';

const root = document.querySelector<HTMLElement>('#app');
if (!root) {
  throw new Error('앱 루트를 찾을 수 없습니다.');
}

void bootstrap(root).catch(() => renderBootstrapFailure(root, () => window.location.reload(), resolveAppLocale('system', navigator.languages)));

const MAX_RECORDING_DURATION_MS = 10 * 60 * 1_000;
const DELETE_ALL_FAILURE_RELOAD_DELAY_MS = 5_000;

async function bootstrap(rootElement: HTMLElement): Promise<void> {
  void registerPwa();
  const store = await LocalPracticeStore.open();
  let appSettings = await store.getAppSettings();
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
  let currentTemplate: PracticeTemplate | null = null;
  let activeSongTotalPasses: number | null = null;
  let app: LocalPracticeApp;
  const session = new LocalPracticeSession(
    audio,
    (reason) => {
      app.setPitchShiftCapability(audio.getPitchShiftCapability());
      app.setPlaybackFailure(reason);
    },
    (event) => {
      if (event.type === 'play') {
        app.setRestCountdown(null);
        app.setReferenceSemitoneShift(session.activeSemitoneShift);
        app.setPracticePass(event.pass, activeSongTotalPasses ?? currentTemplate?.loopCount ?? event.pass);
        app.setPracticeMessage(practiceRuntimeMessage(runtimeLocale.current(), 'playing', { pass: event.pass }));
      }
      if (event.type === 'preparing-shift' && event.semitoneShift !== 0) {
        // Tempo-only renders also emit this event with a zero shift; the
        // catalog message describes a key change, so keep the play message.
        app.setPracticeMessage(practiceRuntimeMessage(runtimeLocale.current(), 'preparing-shift', { semitoneShift: event.semitoneShift }));
      }
      if (event.type === 'playback-started') {
        app.setPracticeMessage(practiceRuntimeMessage(runtimeLocale.current(), 'playing', { pass: event.pass }));
      }
      if (event.type === 'playback-failed') {
        app.setRestCountdown(null);
        app.setPlaybackState('idle');
        activeSongTotalPasses = null;
        app.setPracticePass(1);
      }
      if (event.type === 'rest') {
        app.setRestCountdown({ nextPass: event.nextPass, remainingMs: event.durationMs, totalMs: event.durationMs });
        app.setPracticeMessage(practiceRuntimeMessage(runtimeLocale.current(), 'rest', { nextPass: event.nextPass }));
      }
      if (event.type === 'rest-progress') {
        app.setRestCountdown({ nextPass: event.nextPass, remainingMs: event.remainingMs, totalMs: event.totalMs });
      }
      if (event.type === 'paused') {
        app.setPracticeMessage(practiceRuntimeMessage(runtimeLocale.current(), 'paused'));
      }
      if (event.type === 'complete') {
        app.setRestCountdown(null);
        app.setPlaybackState('idle');
        app.setPracticeMessage(practiceRuntimeMessage(runtimeLocale.current(), 'complete'));
        activeSongTotalPasses = null;
        app.setPracticePass(1);
      }
    }
  );
  const pitchPipeline = selectPitchPipeline(window.location.search);
  document.documentElement.dataset.pitchPipeline = pitchPipeline;
  const pitchMonitor = pitchPipeline === 'next'
    ? new NextLivePitchMonitor({ tuningOffsetCents: appSettings.microphoneCalibrationCents })
    : new LivePitchMonitor({ tuningOffsetCents: appSettings.microphoneCalibrationCents });
  const warmupAudio = new WarmupAudioEngine();
  const exportPort = createWebExportPort();
  const startPractice = createStartPracticeHandler({ store, audio });
  let requestedSemitone = 0;
  let currentRecordingToken: RecordingOperationToken | null = null;
  let recordingLimitTimer: { token: RecordingOperationToken; timerId: number } | null = null;
  let latestPitch: DetectedPitch | null = null;
  let recordingPitchSamples: DetectedPitch[] = [];
  const stopPractice = () => stopPracticeLifecycle({ session, warmup: warmupAudio, pitchMonitor });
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
  const refreshRecoverableRecordings = async (): Promise<void> => {
    try {
      app.setRecoverableRecordings(await store.listRecoverableRecordings());
    } catch {
      // The recording failure remains the actionable error if the recovery list cannot refresh.
    }
  };
  const reportLivePitch = (pitch: DetectedPitch) => {
    latestPitch = pitch;
    if (currentRecordingToken && recordingCoordinator.isActive(currentRecordingToken)) {
      recordingPitchSamples.push(pitch);
    }
    app.setLivePitch({ ...pitch, sourceTimeSec: audio.playbackPositionSec });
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
      .catch(async (error: unknown) => {
        await refreshRecoverableRecordings();
        if (fatalRecordingTokens.has(token)) {
          return;
        }
        const message = recordingRecoveryMessage(runtimeLocale.current());
        if (currentRecordingToken === token) {
          app.setPracticeMessage(message);
        }
        throw new Error(message, { cause: error });
      })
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
    pitchShiftEnabled: pitchShiftCapability.enabled,
    pitchShiftReason: pitchShiftCapability.reason,
    showLaunchGate: launchState.showLaunchGate,
    launchAdFrame: launchState.launchAdFrame,
    onDismissLaunchGate: () => markLaunchGateSeen(window.sessionStorage),
    onThemeChange: async (theme) => {
      appSettings = { ...appSettings, theme };
      await store.saveAppSettings(appSettings);
    },
    onLanguageChange: async (language) => {
      appSettings = { ...appSettings, language };
      runtimeLocale.update(language);
      await store.saveAppSettings(appSettings);
    },
    onCalibrationChange: async (microphoneCalibrationCents) => {
      appSettings = { ...appSettings, microphoneCalibrationCents };
      pitchMonitor.setTuningOffsetCents(microphoneCalibrationCents);
      await store.saveAppSettings(appSettings);
    },
    onAdConsentChange: async (adConsent) => {
      appSettings = { ...appSettings, adConsent };
      await store.saveAppSettings(appSettings);
    },
    onInspectSource: (source) => inspectLocalSource(source, audio),
    onAnalyzeReferencePitches: (onProgress, signal, range) => audio.analyzeReferencePitches({
      onProgress: ({ ratio }) => onProgress(ratio),
      signal,
      ...(range.kind === 'segment' ? {
        startSec: range.startSec,
        endSec: range.endSec
      } : {})
    }),
    onStartPractice: async (input) => {
      const template = await startPractice(input);
      app.setPitchShiftCapability(await audio.preflightPitchShift());
      requestedSemitone = template.semitoneShift;
      currentTemplate = template;
      session.setTemplate(template);
      app.setTemplates(await store.listTemplates());
      return template;
    },
    onOpenTemplate: async (templateId) => {
      const template = await store.getTemplate(templateId);
      if (!template) {
        throw new Error('저장된 템플릿을 찾을 수 없습니다.');
      }
      if (template.type === 'warmup') {
        currentTemplate = template;
        return template;
      }
      const source = await store.getSourceBlob(templateId);
      if (!source) {
        throw new Error('저장된 원곡 파일을 찾을 수 없습니다. 새 파일로 템플릿을 다시 만드세요.');
      }
      await audio.load(source);
      app.setPitchShiftCapability(await audio.preflightPitchShift());
      requestedSemitone = template.semitoneShift;
      currentTemplate = template;
      session.setTemplate(template);
      return template;
    },
    onEditTemplate: (templateId) => store.getTemplate(templateId),
    onLoadTemplateSource: async (templateId) => {
      const template = await store.getTemplate(templateId);
      const source = await store.getSourceBlob(templateId);
      if (!template || !source) {
        return null;
      }
      await audio.load(source);
      return new File([source], template.source.name, { type: template.source.mimeType });
    },
    onSaveTemplateEdit: async (templateId, input) => {
      const existing = await store.getTemplate(templateId);
      if (!existing) {
        throw new Error('저장된 템플릿을 찾을 수 없습니다.');
      }
      const updated = updatePracticeTemplate(existing, input, Date.now());
      await store.saveTemplate(updated);
      if (currentTemplate?.id === updated.id) {
        currentTemplate = updated;
      }
      app.setTemplates(await store.listTemplates());
      return updated;
    },
    onPracticeTitleChange: async (templateId, name) => {
      const updated = await store.updateTemplateTitle(templateId, name, Date.now());
      if (currentTemplate?.id === updated.id) {
        currentTemplate = updated;
      }
      app.setTemplates(await store.listTemplates());
      return updated;
    },
    onDeleteTemplate: async (templateId) => {
      await store.deleteTemplate(templateId);
      app.setTemplates(await store.listTemplates());
    },
    onRecoverRecording: (recordingId) => store.recoverRecording(recordingId),
    onDiscardRecoverableRecording: async (recordingId) => {
      await store.discardRecordingDraft(recordingId);
      app.setRecoverableRecordings(await store.listRecoverableRecordings());
    },
    onTogglePlayback: async () => {
      if (currentTemplate?.type === 'warmup') {
        const warmup = currentTemplate.warmup;
        if (warmup) {
          const totalPasses = currentTemplate.loopCount;
          app.setPracticePass(1, totalPasses);
          await warmupAudio.play(
            { ...warmup, passes: totalPasses, restSeconds: currentTemplate.restSeconds },
            (note) => app.setWarmupTargetNote(note),
            (event) => {
              if (event.type === 'pass-start') {
                app.setPracticePass(event.pass, event.totalPasses);
                return;
              }
              app.setWarmupTargetNote(null);
              app.setPracticePass(1);
            }
          );
        }
        return 'idle' as const;
      }
      if (session.playbackState === 'playing') {
        await session.pause();
        return 'paused' as const;
      }
      if (session.playbackState === 'paused') {
        await session.resume();
        return 'playing' as const;
      }
      activeSongTotalPasses = currentTemplate?.loopCount ?? 1;
      app.setPracticePass(1, activeSongTotalPasses);
      await session.start();
      return 'playing' as const;
    },
    onStartWarmup: async (input) => {
      const template = createWarmupTemplate(input);
      await store.saveTemplate(template);
      currentTemplate = template;
      app.setTemplates(await store.listTemplates());
      return template;
    },
    onPracticeRepeatSettingsChange: async ({ loopCount, restSeconds }) => {
      if (!currentTemplate) {
        throw new Error('연습 템플릿을 먼저 열어주세요.');
      }
      const updated = await store.updateTemplateRepeatSettings(
        currentTemplate.id,
        { loopCount, restSeconds },
        Date.now()
      );
      if (currentTemplate?.id === updated.id) {
        currentTemplate = updated;
        if (updated.type === 'song') {
          session.updateRepeatSettings({ loopCount: updated.loopCount, restSeconds: updated.restSeconds });
        }
      }
      app.setTemplates(await store.listTemplates());
      return updated;
    },
    onSemitoneChange: (delta) => {
      requestedSemitone = Math.max(-12, Math.min(12, requestedSemitone + delta));
      session.changeSemitone(requestedSemitone);
    },
    onResetSemitone: () => {
      requestedSemitone = 0;
      session.changeSemitone(requestedSemitone);
    },
    onTempoRateChange: (tempoRate) => {
      session.changeTempo(Math.max(0.5, Math.min(1, tempoRate)));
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
      if (!currentTemplate) {
        throw new Error('먼저 원곡 파일을 선택해 연습 템플릿을 만드세요.');
      }
      const token = recordingCoordinator.begin();
      if (!token) {
        return false;
      }
      currentRecordingToken = token;
      try {
        const storage = 'storage' in navigator ? navigator.storage : undefined;
        const storageAssessment = await assessRecordingStorage(storage);
        if (!storageAssessment.allowed) {
          const storageMessage = runtimeLocale.current() === 'ko'
            ? storageAssessment.reason ?? '이 브라우저의 저장 공간을 확인하세요.'
            : uiFeedbackMessage(runtimeLocale.current(), 'recording-generic');
          throw new Error(storageMessage);
        }
        recordingPitchSamples = [];
        const startedRecording = await startLocalRecording({
          recordingId: crypto.randomUUID(),
          templateId: currentTemplate.id,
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
              .finally(refreshRecoverableRecordings);
          }
        });
        const attached = await attachRecordingOrCleanup(
          recordingCoordinator,
          token,
          startedRecording,
          () => {
            void refreshRecoverableRecordings();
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
    onLeavePractice: async () => {
      if (currentRecordingToken) {
        await stopActiveRecording(currentRecordingToken);
        return false;
      }
      await stopPractice();
      activeSongTotalPasses = null;
      return true;
    },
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
          window.setTimeout(() => window.location.reload(), DELETE_ALL_FAILURE_RELOAD_DELAY_MS);
        }
        throw error;
      }
      window.location.reload();
    }
  };
  app = renderApp(rootElement, appOptions);
  app.setTemplates(await store.listTemplates());
  app.setRecoverableRecordings(await store.listRecoverableRecordings());
}

function drawPitchOverlay(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  latestPitch: DetectedPitch | null,
  samples: readonly DetectedPitch[],
  locale: AppLocale
): void {
  const panelX = 24;
  const panelY = 24;
  const panelWidth = Math.min(320, Math.max(220, width - 48));
  const panelHeight = Math.min(184, Math.max(142, height - 48));
  const chartLeft = panelX + 50;
  const chartTop = panelY + 76;
  const chartWidth = panelWidth - 64;
  const chartHeight = panelHeight - 92;
  const recent = samples.slice(-120);
  let viewport = createPitchViewport();
  for (let index = 0; index < recent.length; index += 1) {
    viewport = advancePitchViewport(viewport, recent.slice(0, index + 1));
  }
  const nowMs = latestPitch?.timestampMs ?? recent.at(-1)?.timestampMs ?? 0;
  const projection = projectPitchWindow(recent, {
    viewport,
    nowMs,
    windowMs: 10_000,
    width: chartWidth,
    height: chartHeight,
    left: chartLeft,
    top: chartTop
  });
  const overlayCopy = recordingOverlayCopy(locale, latestPitch);

  // ds-allow-hardcode:start Canvas frames are recorded pixels and cannot resolve the CSS theme token values.
  context.fillStyle = 'rgba(12, 20, 32, 0.78)';
  context.fillRect(panelX, panelY, panelWidth, panelHeight);
  context.fillStyle = '#edf4ff';
  context.font = '700 21px system-ui';
  context.fillText(overlayCopy.note, panelX + 16, panelY + 30);
  context.font = '600 13px system-ui';
  context.fillStyle = '#c5d5ec';
  context.fillText(overlayCopy.status, panelX + 16, panelY + 51);
  if (latestPitch?.voiced) {
    context.textAlign = 'right';
    context.fillText(`${latestPitch.cents > 0 ? '+' : ''}${latestPitch.cents} cents`, panelX + panelWidth - 16, panelY + 30);
    context.textAlign = 'left';
  }

  context.font = '600 10px system-ui';
  pitchAxisLabels(viewport).forEach((label) => {
    const y = chartTop + chartHeight - ((label.midi - viewport.lowMidi) / 12) * chartHeight;
    context.strokeStyle = 'rgba(197, 213, 236, 0.28)';
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(chartLeft, y);
    context.lineTo(chartLeft + chartWidth, y);
    context.stroke();
    context.fillStyle = '#c5d5ec';
    context.fillText(`${label.text} ${label.note}`, panelX + 10, y + 3);
  });

  context.strokeStyle = '#91b8ff';
  context.fillStyle = '#91b8ff';
  context.lineWidth = 3;
  drawPitchSegments(context, projection.segments);
  // ds-allow-hardcode:end
}
