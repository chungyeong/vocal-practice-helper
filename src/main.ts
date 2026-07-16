import './styles.css';
import { deriveAppLaunchState } from './app-settings';
import { createStartPracticeHandler, inspectLocalSource, LocalPracticeSession, updatePracticeTemplate } from './app-runtime';
import { LocalAudioEngine } from './audio/engine';
import { LivePitchMonitor } from './audio/live-pitch-monitor';
import type { DetectedPitch } from './audio/pitch';
import { WarmupAudioEngine } from './audio/warmup-engine';
import { assessRecordingStorage, startLocalRecording, type ActiveLocalRecording } from './media/recording';
import { createWebExportPort, exportLocalRecording } from './media/export';
import { createWarmupTemplate } from './practice/warmup-template';
import { stopPracticeLifecycle } from './practice/lifecycle';
import { stopRecordingBeforePracticeTeardown } from './practice/recording-lifecycle';
import { markLaunchGateSeen } from './privacy';
import { LocalPracticeStore, type PracticeTemplate } from './storage/local-store';
import { renderApp, type LocalPracticeApp } from './ui/app';
import { renderBootstrapFailure } from './ui/bootstrap-error';
import { advancePitchViewport, createPitchViewport, pitchAxisLabels, projectPitchWindow } from './ui/pitch-chart';
import { registerPwa } from './pwa';
import { practiceRuntimeMessage, recordingRecoveryMessage, resolveAppLocale } from './i18n/catalog';
import { createRuntimeLocale } from './i18n/runtime-locale';

const root = document.querySelector<HTMLElement>('#app');
if (!root) {
  throw new Error('앱 루트를 찾을 수 없습니다.');
}

void bootstrap(root).catch(() => renderBootstrapFailure(root, () => window.location.reload(), resolveAppLocale('system', navigator.languages)));

const MAX_RECORDING_DURATION_MS = 10 * 60 * 1_000;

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
  let app: LocalPracticeApp;
  const session = new LocalPracticeSession(
    audio,
    (message) => {
      app.setPracticeMessage(message);
      app.setPitchShiftCapability(audio.getPitchShiftCapability());
    },
    (event) => {
      if (event.type === 'play') {
        app.setRestCountdown(null);
        app.setReferenceSemitoneShift(session.activeSemitoneShift);
        app.setPracticeMessage(practiceRuntimeMessage(runtimeLocale.current(), 'playing', { pass: event.pass }));
      }
      if (event.type === 'preparing-shift') {
        app.setPracticeMessage(practiceRuntimeMessage(runtimeLocale.current(), 'preparing-shift', { semitoneShift: event.semitoneShift }));
      }
      if (event.type === 'playback-started') {
        app.setPracticeMessage(practiceRuntimeMessage(runtimeLocale.current(), 'playing', { pass: event.pass }));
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
        app.setPracticeMessage(practiceRuntimeMessage(runtimeLocale.current(), 'complete'));
      }
    }
  );
  const pitchMonitor = new LivePitchMonitor({ tuningOffsetCents: appSettings.microphoneCalibrationCents });
  const warmupAudio = new WarmupAudioEngine();
  const exportPort = createWebExportPort();
  const startPractice = createStartPracticeHandler({ store, audio });
  let requestedSemitone = 0;
  let activeRecording: ActiveLocalRecording | null = null;
  let recordingLimitTimer: number | null = null;
  let currentTemplate: PracticeTemplate | null = null;
  let latestPitch: DetectedPitch | null = null;
  let recordingPitchSamples: DetectedPitch[] = [];
  const reportLivePitch = (pitch: DetectedPitch) => {
    latestPitch = pitch;
    if (activeRecording) {
      recordingPitchSamples.push(pitch);
    }
    app.setLivePitch({ ...pitch, sourceTimeSec: audio.playbackPositionSec });
  };
  const stopPractice = () => stopPracticeLifecycle({ session, warmup: warmupAudio, pitchMonitor });
  const stopActiveRecording = async (): Promise<void> => {
    const active = activeRecording;
    if (!active) {
      return;
    }
    activeRecording = null;
    if (recordingLimitTimer !== null) {
      window.clearTimeout(recordingLimitTimer);
      recordingLimitTimer = null;
    }
    try {
      const finished = await stopRecordingBeforePracticeTeardown(active, stopPractice);
      app.showRecording(finished);
    } catch (error) {
      try {
        app.setRecoverableRecordings(await store.listRecoverableRecordings());
      } catch {
        // The original recording failure remains the actionable error if the recovery list cannot refresh.
      }
      throw new Error(recordingRecoveryMessage(runtimeLocale.current()), {
        cause: error
      });
    }
  };
  app = renderApp(rootElement, {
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
    onAnalyzeReferencePitches: (onProgress) => audio.analyzeReferencePitches({
      onProgress: ({ ratio }) => onProgress(ratio)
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
          await warmupAudio.play({ ...warmup, restSeconds: currentTemplate.restSeconds }, (note) => app.setWarmupTargetNote(note));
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
      const updated = updatePracticeTemplate(currentTemplate, {
        name: currentTemplate.name,
        semitoneShift: currentTemplate.semitoneShift,
        loopCount,
        restSeconds,
        segmentStartSec: currentTemplate.segment?.startSec ?? null,
        segmentEndSec: currentTemplate.segment?.endSec ?? null
      }, Date.now());
      await store.saveTemplate(updated);
      currentTemplate = updated;
      if (updated.type === 'song') {
        session.updateRepeatSettings({ loopCount: updated.loopCount, restSeconds: updated.restSeconds });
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
    onStartPitchMonitor: () => {
      return pitchMonitor.start(reportLivePitch);
    },
    onToggleRecording: async () => {
      if (activeRecording) {
        await stopActiveRecording();
        return false;
      }
      if (!currentTemplate) {
        throw new Error('먼저 원곡 파일을 선택해 연습 템플릿을 만드세요.');
      }
      const storage = 'storage' in navigator ? navigator.storage : undefined;
      const storageAssessment = await assessRecordingStorage(storage);
      if (!storageAssessment.allowed) {
        throw new Error(storageAssessment.reason ?? '이 브라우저의 저장 공간을 확인하세요.');
      }
      recordingPitchSamples = [];
      activeRecording = await startLocalRecording({
        recordingId: crypto.randomUUID(),
        templateId: currentTemplate.id,
        sink: store,
        drawPitchOverlay: (context, width, height) => drawPitchOverlay(context, width, height, latestPitch, recordingPitchSamples),
        getPitchSamples: () => recordingPitchSamples
      });
      recordingLimitTimer = window.setTimeout(() => {
        app.setPracticeMessage(practiceRuntimeMessage(runtimeLocale.current(), 'recording-limit'));
        void stopActiveRecording()
          .catch((error: unknown) => {
            app.setPracticeMessage(error instanceof Error ? error.message : recordingRecoveryMessage(runtimeLocale.current()));
          })
          .finally(() => app.setRecordingActive(false));
      }, MAX_RECORDING_DURATION_MS);
      try {
        await pitchMonitor.start(reportLivePitch);
      } catch {
        // The microphone recording can still continue when a separate live-pitch analyser is unavailable.
      }
      return true;
    },
    onExportRecording: (recording) => exportLocalRecording(recording, exportPort),
    onLeavePractice: async () => {
      if (activeRecording) {
        await stopActiveRecording();
        return false;
      }
      await stopPractice();
      return true;
    },
    onDeleteRecording: (recordingId) => store.deleteRecording(recordingId)
  });
  app.setTemplates(await store.listTemplates());
  app.setRecoverableRecordings(await store.listRecoverableRecordings());
}

function drawPitchOverlay(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  latestPitch: DetectedPitch | null,
  samples: readonly DetectedPitch[]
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
  const status = !latestPitch?.voiced
    ? '입력 대기'
    : Math.abs(latestPitch.cents) <= 10
      ? '거의 맞음'
      : latestPitch.cents > 0 ? '조금 높음' : '조금 낮음';

  // ds-allow-hardcode:start Canvas frames are recorded pixels and cannot resolve the CSS theme token values.
  context.fillStyle = 'rgba(12, 20, 32, 0.78)';
  context.fillRect(panelX, panelY, panelWidth, panelHeight);
  context.fillStyle = '#edf4ff';
  context.font = '700 21px system-ui';
  context.fillText(latestPitch?.voiced ? latestPitch.note : '감지 전', panelX + 16, panelY + 30);
  context.font = '600 13px system-ui';
  context.fillStyle = '#c5d5ec';
  context.fillText(status, panelX + 16, panelY + 51);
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
  context.lineWidth = 3;
  projection.segments.forEach((segment) => {
    if (segment.points.length === 0) {
      return;
    }
    context.beginPath();
    segment.points.forEach((point, index) => {
      if (index === 0) {
        context.moveTo(point.x, point.y);
      } else {
        context.lineTo(point.x, point.y);
      }
    });
    context.stroke();
  });
  // ds-allow-hardcode:end
}
