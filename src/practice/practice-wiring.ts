import type { LocalPracticeSession } from '../app-runtime';
import type { PitchTarget } from '../audio/pitch';
import type { WarmupAudioEngine } from '../audio/warmup-engine';
import type { RuntimeLocale } from '../i18n/runtime-locale';
import type { LocalPracticeStore, PracticeTemplate } from '../storage/local-store';
import type { LocalPracticeApp, RenderAppOptions } from '../ui/app';
import { stopPracticeLifecycle } from './lifecycle';
import type { PracticeProgressPresenter } from './practice-progress-presenter';
import { resolveFrameTarget } from './target-pitch';
import { createTemplateLoader, type TemplateLoaderDependencies } from './template-loader';
import { reviseWarmupTemplate } from './warmup-template';

export type PracticeWiringView = Pick<
  LocalPracticeApp,
  'setPitchShiftCapability' | 'setPlaybackFailure' | 'setPracticePass' | 'setTemplates' | 'setWarmupTargetNote'
>;

export interface PracticeWiringDependencies {
  store: TemplateLoaderDependencies['store'] & Pick<LocalPracticeStore, 'listTemplates' | 'deleteTemplate' | 'updateWarmupTemplate'>;
  audio: TemplateLoaderDependencies['audio'];
  session: Pick<LocalPracticeSession, 'playbackState' | 'setTemplate' | 'start' | 'pause' | 'resume' | 'stop' | 'changeSemitone'>;
  warmup: Pick<WarmupAudioEngine, 'play' | 'stop'>;
  pitchMonitor: { stop(): Promise<void> };
  startPractice: TemplateLoaderDependencies['startPractice'];
  /** Stops the active recording, if any; resolves whether one was active. */
  stopRecordingIfActive(): Promise<boolean>;
  /** The current interface locale (warm-up default names). */
  runtimeLocale: Pick<RuntimeLocale, 'current'>;
  // The app view and the progress presenter are created after the handlers they
  // receive, so they are resolved when a handler runs.
  view(): PracticeWiringView;
  progress(): Pick<PracticeProgressPresenter, 'beginSongRun' | 'endSongRun' | 'handleWarmupEvent'>;
  /**
   * The key shift the song session plays at now (not a queued one), for song
   * reference targets. Without it no song frame gets a reference target.
   */
  activeSemitoneShift?: () => number;
}

export type PracticeWiringHandlers = Required<Pick<
  RenderAppOptions,
  | 'onInspectSource'
  | 'onStartPractice'
  | 'onOpenTemplate'
  | 'onEditTemplate'
  | 'onLoadTemplateSource'
  | 'onCancelPendingTemplateLoad'
  | 'onTogglePlayback'
  | 'onStartWarmup'
  | 'onSemitoneChange'
  | 'onResetSemitone'
  | 'onLeavePractice'
  | 'onSaveWarmupEdit'
  | 'onDeleteTemplate'
>>;

export interface PracticeWiring {
  handlers: PracticeWiringHandlers;
  currentTemplate(): PracticeTemplate | null;
  /** Replaces the current template with a saved revision of it; returns false when another template is current. */
  updateCurrentTemplate(template: PracticeTemplate): boolean;
  /** Stops the song, the warm-up and pitch monitoring. */
  stopPractice(): Promise<void>;
  /**
   * The target of a pitch frame reported now, at the song's current source
   * position (Target-note feedback 1).
   */
  frameTarget(sourceTimeSec: number | null): PitchTarget | null;
}

/**
 * Connects the Practice handlers of the app to the template loader, the song
 * session and the warm-up engine, and owns the current template, the
 * requested key and the warm-up note scheduled now.
 */
export function createPracticeWiring(dependencies: PracticeWiringDependencies): PracticeWiring {
  const { store, session, warmup, view, progress } = dependencies;
  let currentTemplate: PracticeTemplate | null = null;
  let requestedSemitone = 0;
  // The warm-up note from its start until the next note, the pass rest, the
  // end or a stop of the warm-up, a replay or another template.
  let warmupTargetNote: string | null = null;
  const loader = createTemplateLoader({
    store,
    audio: dependencies.audio,
    startPractice: dependencies.startPractice,
    locale: () => dependencies.runtimeLocale.current(),
    activateSong: (template, capability) => {
      view().setPitchShiftCapability(capability);
      requestedSemitone = template.semitoneShift;
      currentTemplate = template;
      warmupTargetNote = null;
      session.setTemplate(template);
    },
    activateWarmup: (template) => {
      currentTemplate = template;
      warmupTargetNote = null;
    }
  });
  const stopPractice = () => {
    warmupTargetNote = null;
    return stopPracticeLifecycle({ session, warmup, pitchMonitor: dependencies.pitchMonitor });
  };
  const playWarmup = async (template: PracticeTemplate): Promise<void> => {
    if (!template.warmup) {
      return;
    }
    const totalPasses = template.loopCount;
    warmupTargetNote = null;
    view().setPracticePass(1, totalPasses);
    await warmup.play(
      { ...template.warmup, passes: totalPasses, restSeconds: template.restSeconds },
      (note) => {
        warmupTargetNote = note;
        view().setWarmupTargetNote(note);
      },
      (event) => {
        if (event.type !== 'pass-start') {
          warmupTargetNote = null;
        }
        progress().handleWarmupEvent(event);
      },
      () => {
        warmupTargetNote = null;
        view().setWarmupTargetNote(null);
      }
    );
  };

  const handlers: PracticeWiringHandlers = {
    onInspectSource: (source) => loader.inspectSource(source),
    onStartPractice: async (input) => {
      const template = await loader.startPractice(input);
      view().setTemplates(await store.listTemplates());
      return template;
    },
    onOpenTemplate: (templateId) => loader.openTemplate(templateId),
    onEditTemplate: (templateId) => loader.editTemplate(templateId),
    onLoadTemplateSource: (templateId) => loader.loadSourceForEditing(templateId),
    onCancelPendingTemplateLoad: (templateId) => loader.cancelPending(templateId),
    onTogglePlayback: async () => {
      if (currentTemplate?.type === 'warmup') {
        await playWarmup(currentTemplate);
        return 'idle';
      }
      // Each branch resolves the session's real state at settle time, never an assumed one.
      if (session.playbackState === 'playing') {
        await session.pause();
        return session.playbackState;
      }
      if (session.playbackState === 'paused') {
        // The session accepts Resume at once; starting the audio may still wait
        // for the context or a shared render, and its failure arrives as
        // playback-failed, so the transport does not wait for it.
        void session.resume().catch(() => view().setPlaybackFailure('unknown'));
        return session.playbackState;
      }
      progress().beginSongRun(currentTemplate?.loopCount ?? 1);
      await session.start();
      return session.playbackState;
    },
    onStartWarmup: async (input) => {
      const template = await loader.startWarmup(input);
      view().setTemplates(await store.listTemplates());
      return template;
    },
    onSaveWarmupEdit: async (templateId, input) => {
      const updated = await store.updateWarmupTemplate(
        templateId,
        (existing) => reviseWarmupTemplate(existing, input, { locale: dependencies.runtimeLocale.current() })
      );
      if (currentTemplate?.id === updated.id) {
        currentTemplate = updated;
      }
      let templates: PracticeTemplate[];
      try {
        templates = await store.listTemplates();
      } catch {
        // The edit is saved; the app lists it and says the list could not be refreshed.
        return { template: updated, listRefresh: 'list-refresh-failed' };
      }
      view().setTemplates(templates);
      return updated;
    },
    onDeleteTemplate: async (templateId) => {
      await store.deleteTemplate(templateId);
      let templates: PracticeTemplate[];
      try {
        templates = await store.listTemplates();
      } catch {
        // The deletion is done; the app says the list could not be refreshed (Failure visibility 3).
        return 'list-refresh-failed';
      }
      view().setTemplates(templates);
      return undefined;
    },
    onSemitoneChange: (delta) => {
      requestedSemitone = Math.max(-12, Math.min(12, requestedSemitone + delta));
      session.changeSemitone(requestedSemitone);
    },
    onResetSemitone: () => {
      requestedSemitone = 0;
      session.changeSemitone(requestedSemitone);
    },
    onLeavePractice: async () => {
      if (await dependencies.stopRecordingIfActive()) {
        return false;
      }
      await stopPractice();
      progress().endSongRun();
      return true;
    }
  };

  return {
    handlers,
    currentTemplate: () => currentTemplate,
    updateCurrentTemplate: (template) => {
      if (currentTemplate?.id !== template.id) {
        return false;
      }
      currentTemplate = template;
      return true;
    },
    stopPractice,
    frameTarget: (sourceTimeSec) => {
      const activeShift = dependencies.activeSemitoneShift;
      const songWithKnownKey = currentTemplate?.type === 'song' && activeShift !== undefined;
      return resolveFrameTarget({
        warmupTargetNote,
        referencePitches: songWithKnownKey ? currentTemplate?.referencePitches ?? [] : [],
        sourceTimeSec,
        semitoneShift: songWithKnownKey ? activeShift() : 0
      });
    }
  };
}
