import type { LocalPracticeSession } from '../app-runtime';
import type { PitchTarget } from '../audio/pitch';
import { createWarmupSchedule, type WarmupAudioEngine, type WarmupScheduleNote } from '../audio/warmup-engine';
import type { Segment } from '../domain/models';
import type { SavedSection } from '../domain/sections';
import type { RuntimeLocale } from '../i18n/runtime-locale';
import type { LocalPracticeStore, PracticeTemplate } from '../storage/local-store';
import type { LocalPracticeApp, RenderAppOptions, SavedWithStaleList } from '../ui/app';
import { stopPracticeLifecycle } from './lifecycle';
import type { PracticeProgressPresenter } from './practice-progress-presenter';
import { dropShortReferenceExcursions, type ReferencePitchEvent } from './reference-pitch';
import { resolveFrameTarget } from './target-pitch';
import { createTemplateLoader, type TemplateLoaderDependencies } from './template-loader';
import { reviseWarmupTemplate } from './warmup-template';

export type PracticeWiringView = Pick<
  LocalPracticeApp,
  | 'setPitchShiftCapability' | 'setPlaybackFailure' | 'setPlaybackState' | 'setPracticePass' | 'setRestCountdown' | 'setTemplates' | 'setWarmupTargetNote'
  | 'setWarmupRunActive' | 'setLastPracticeTemplateId' | 'showLastPracticeSaveFailure'
>;

export interface PracticeWiringDependencies {
  store: TemplateLoaderDependencies['store'] & Pick<
    LocalPracticeStore,
    'listTemplates' | 'deleteTemplate' | 'updateWarmupTemplate' | 'updateTemplateSegment' | 'updateTemplateSections' | 'updateTemplatePlayback' | 'setLastPracticeTemplateId'
  >;
  audio: TemplateLoaderDependencies['audio'];
  session: Pick<
    LocalPracticeSession,
    'playbackState' | 'setTemplate' | 'start' | 'pause' | 'resume' | 'pauseForBackground' | 'stop' | 'changeSemitone' | 'changeTempo' | 'updateSegment'
  >;
  warmup: Pick<WarmupAudioEngine, 'play' | 'stop' | 'stopForBackground'>;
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
  | 'onTempoRateChange'
  | 'onLeavePractice'
  | 'onSaveWarmupEdit'
  | 'onDeleteTemplate'
  | 'onPracticeRangeChange'
  | 'onPracticeSectionsChange'
  | 'onPracticeSongOpened'
>>;

export interface PracticeWiring {
  handlers: PracticeWiringHandlers;
  currentTemplate(): PracticeTemplate | null;
  /** Replaces the current template with a saved revision of it; returns false when another template is current. */
  updateCurrentTemplate(template: PracticeTemplate): boolean;
  /** Stops the song, the warm-up and pitch monitoring. */
  stopPractice(): Promise<void>;
  /**
   * Pauses the song or stops the warm-up of the current template because the
   * document became hidden (Playback lifecycle 13); idle playback is unchanged.
   */
  pauseForBackground(): Promise<void>;
  /**
   * The target of a pitch frame reported now, at the song's current source
   * position (Target-note feedback 1).
   */
  frameTarget(sourceTimeSec: number | null): PitchTarget | null;
}

/** What a change saves to its song: the range, the saved sections, the key or the tempo (redesign §5-5 R1-3). */
type SaveKind = 'range' | 'sections' | 'key' | 'tempo';

type SaveResult = PracticeTemplate | SavedWithStaleList | 'superseded';

/**
 * The saves of one song template (Practice range fine-tune 4, redesign §5-5 R1-3). They run one after another
 * in the order they were asked for; each kind writes only its own field, so no kind supersedes another.
 */
interface TemplateSaves {
  /** The range, key and tempo last stored; a failed save with no newer change of its kind pending reverts the session to it. */
  storedSegment: Segment | null;
  storedSemitoneShift: number;
  storedTempoRate: number;
  /** Counts the changes of each kind; a queued save that is no longer the latest of its kind is skipped. */
  latest: Record<SaveKind, number>;
  /** Saves that have not settled yet. */
  pending: number;
  /** Settles once every save requested so far has settled; it never rejects. */
  settled: Promise<void>;
}

function templateSavesOf(template: PracticeTemplate): TemplateSaves {
  return {
    storedSegment: template.segment,
    storedSemitoneShift: template.semitoneShift,
    storedTempoRate: template.tempoRate ?? 1,
    latest: { range: 0, sections: 0, key: 0, tempo: 0 },
    pending: 0,
    settled: Promise.resolve()
  };
}

/**
 * Connects the Practice handlers of the app to the template loader, the song
 * session and the warm-up engine, and owns the current template, the
 * requested key, the warm-up note scheduled now, the range, section, key and
 * tempo saves of each song and the last practice song. The warm-up note is
 * judged and shown from this one place.
 */
export function createPracticeWiring(dependencies: PracticeWiringDependencies): PracticeWiring {
  const { store, session, warmup, view, progress } = dependencies;
  let currentTemplate: PracticeTemplate | null = null;
  // The current template's references with short excursions dropped, for
  // judging; the template itself keeps the stored events (redesign §9.6).
  let judgedReferences: ReferencePitchEvent[] = [];
  let requestedSemitone = 0;
  // The warm-up note from its start until the next note, the pass rest, the
  // end or a stop of the warm-up, a replay or another template.
  let warmupTargetNote: string | null = null;
  // The view shows the note judged now: every change of it is told to the view in the same call (redesign §9.5).
  const setWarmupTarget = (note: string | null) => {
    warmupTargetNote = note;
    view().setWarmupTargetNote(note);
  };
  const makeCurrent = (template: PracticeTemplate) => {
    currentTemplate = template;
    judgedReferences = dropShortReferenceExcursions(template.referencePitches ?? []);
  };
  // Counts the warm-up plays; a failure of a play a newer one superseded leaves the newer run alone.
  let warmupPlays = 0;
  // The countdown of the rest between warm-up passes, shown in the lane like a song rest (redesign §5-1).
  let warmupRestTimer: ReturnType<typeof setInterval> | null = null;
  const endWarmupRest = () => {
    if (warmupRestTimer === null) {
      return;
    }
    clearInterval(warmupRestTimer);
    warmupRestTimer = null;
    view().setRestCountdown(null);
  };
  const beginWarmupRest = (nextPass: number, totalMs: number, firstNote: string | null) => {
    endWarmupRest();
    const deadline = Date.now() + totalMs;
    const show = () => view().setRestCountdown({ nextPass, remainingMs: Math.max(0, deadline - Date.now()), totalMs, firstNote });
    show();
    warmupRestTimer = setInterval(show, 100);
  };
  const templateSaves = new Map<string, TemplateSaves>();
  // An open or edit of a template waits for its pending saves, so it reads the saved range, sections, key and tempo.
  const pendingSaves = (templateId: string) => {
    const saves = templateSaves.get(templateId);
    return saves && saves.pending > 0 ? { awaitBefore: saves.settled } : undefined;
  };
  const loader = createTemplateLoader({
    store,
    audio: dependencies.audio,
    startPractice: dependencies.startPractice,
    locale: () => dependencies.runtimeLocale.current(),
    activateSong: (template, capability) => {
      view().setPitchShiftCapability(capability);
      requestedSemitone = template.semitoneShift;
      makeCurrent(template);
      setWarmupTarget(null);
      session.setTemplate(template);
      // Opens wait for pending saves, so the activated template holds the stored range, key and tempo.
      if (!templateSaves.get(template.id)?.pending) {
        templateSaves.set(template.id, templateSavesOf(template));
      }
    },
    activateWarmup: (template) => {
      makeCurrent(template);
      setWarmupTarget(null);
    }
  });
  const stopPractice = () => {
    setWarmupTarget(null);
    endWarmupRest();
    const stopping = stopPracticeLifecycle({ session, warmup, pitchMonitor: dependencies.pitchMonitor });
    // The song session and the warm-up engine report no event for a stop they were asked for, so both runs end here,
    // even when the microphone stop still fails; a song stopped during its rest shows no rest (redesign §5-1 S4a).
    view().setPlaybackState('idle');
    view().setWarmupRunActive(false);
    view().setRestCountdown(null);
    return stopping;
  };
  const playWarmup = async (template: PracticeTemplate): Promise<void> => {
    if (!template.warmup) {
      return;
    }
    const play = ++warmupPlays;
    const totalPasses = template.loopCount;
    const options = { ...template.warmup, passes: totalPasses, restSeconds: template.restSeconds };
    // The first target note of each pass, for the rest display before it. It is read at the first rest, once the
    // engine has stopped any earlier run and accepted the options; options it rejects fail the play below.
    let firstNotes: Map<number, string> | null = null;
    const firstNoteOf = (pass: number): string | null => {
      firstNotes ??= firstTargetNotes(createWarmupSchedule(options));
      return firstNotes.get(pass) ?? null;
    };
    let currentPass = 1;
    setWarmupTarget(null);
    endWarmupRest();
    view().setPracticePass(1, totalPasses);
    try {
      await warmup.play(
        options,
        setWarmupTarget,
        (event) => {
          // Every warm-up event ends a rest; every one but a pass start ends the run and its target.
          endWarmupRest();
          if (event.type === 'pass-start') {
            currentPass = event.pass;
          } else {
            setWarmupTarget(null);
          }
          progress().handleWarmupEvent(event);
        },
        () => {
          setWarmupTarget(null);
          if (play === warmupPlays) {
            beginWarmupRest(currentPass + 1, template.restSeconds * 1_000, firstNoteOf(currentPass + 1));
          }
        }
      );
    } catch (error) {
      // A play first stops any earlier run without an event, and a failed one starts none.
      if (play === warmupPlays) {
        view().setWarmupRunActive(false);
      }
      throw error;
    }
  };

  const refreshListAfterSave = async (template: PracticeTemplate): Promise<PracticeTemplate | SavedWithStaleList> => {
    let templates: PracticeTemplate[];
    try {
      templates = await store.listTemplates();
    } catch {
      // The save is done; the app lists it and says the list could not be refreshed.
      return { template, listRefresh: 'list-refresh-failed' };
    }
    view().setTemplates(templates);
    return template;
  };
  /**
   * Queues one change of a template's field once the earlier saves of the template settled. A change a newer one
   * of its kind superseded saves nothing; a failure with no newer change of its kind pending reverts the session of
   * that template, if it is current, to the last stored value and rejects.
   */
  const queueSave = (
    templateId: string,
    saves: TemplateSaves,
    kind: SaveKind,
    write: () => Promise<PracticeTemplate>,
    keepStored: (updated: PracticeTemplate) => void,
    revertSession: () => void
  ): Promise<SaveResult> => {
    // With no save pending this one starts at once; otherwise it waits for the earlier ones.
    const waitsForEarlierSaves = saves.pending > 0;
    saves.latest[kind] += 1;
    saves.pending += 1;
    const change = saves.latest[kind];
    const save = async (): Promise<SaveResult> => {
      try {
        if (change !== saves.latest[kind]) {
          return 'superseded';
        }
        let updated: PracticeTemplate;
        try {
          updated = await write();
        } catch (error) {
          if (change !== saves.latest[kind]) {
            return 'superseded';
          }
          if (currentTemplate?.id === templateId) {
            revertSession();
          }
          throw error;
        }
        keepStored(updated);
        return await refreshListAfterSave(updated);
      } finally {
        saves.pending -= 1;
      }
    };
    const saving = waitsForEarlierSaves ? saves.settled.then(save) : save();
    saves.settled = saving.then(() => undefined, () => undefined);
    return saving;
  };

  /**
   * Saves the key or the tempo chosen for the current song (redesign §5-5 R1-3 키·속도 저장); the session already
   * plays it from the next pass. A warm-up or no open template saves nothing.
   */
  const savePlayback = (kind: 'key' | 'tempo', playback: { semitoneShift: number } | { tempoRate: number }): Promise<SaveResult> | undefined => {
    const template = currentTemplate;
    const saves = template?.type === 'song' ? templateSaves.get(template.id) : undefined;
    if (!template || !saves) {
      return undefined;
    }
    return queueSave(
      template.id,
      saves,
      kind,
      () => store.updateTemplatePlayback(template.id, playback, Date.now()),
      (updated) => {
        if (kind === 'key') {
          saves.storedSemitoneShift = updated.semitoneShift;
        } else {
          saves.storedTempoRate = updated.tempoRate ?? 1;
        }
      },
      () => {
        if (kind === 'key') {
          requestedSemitone = saves.storedSemitoneShift;
          session.changeSemitone(requestedSemitone);
        } else {
          session.changeTempo(saves.storedTempoRate);
        }
      }
    );
  };

  const changeKey = (semitoneShift: number) => {
    const changed = semitoneShift !== requestedSemitone;
    requestedSemitone = semitoneShift;
    session.changeSemitone(requestedSemitone);
    return changed ? savePlayback('key', { semitoneShift }) : undefined;
  };

  // Counts the last practice writes; only the latest one is reported, so an older failure never hides a newer song.
  let lastPracticeWrites = 0;
  /** Stores a song opened in Practice as the last practice song (redesign §5-5 R1-3 마지막 연습) and tells the app. */
  const rememberLastPractice = (templateId: string) => {
    const write = ++lastPracticeWrites;
    void store.setLastPracticeTemplateId(templateId).then(
      () => {
        if (write === lastPracticeWrites) {
          view().setLastPracticeTemplateId(templateId);
        }
      },
      () => {
        if (write === lastPracticeWrites) {
          view().showLastPracticeSaveFailure();
        }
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
    onOpenTemplate: (templateId) => loader.openTemplate(templateId, pendingSaves(templateId)),
    onEditTemplate: (templateId) => loader.editTemplate(templateId, pendingSaves(templateId)),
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
        makeCurrent(updated);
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
    onPracticeRangeChange: (templateId, segment) => {
      const saves = templateSaves.get(templateId);
      if (!saves) {
        return Promise.reject(new Error('연습 템플릿을 먼저 열어주세요.'));
      }
      // The moved range governs the next pass boundary even before its save finished.
      if (currentTemplate?.id === templateId) {
        session.updateSegment(segment);
      }
      return queueSave(
        templateId,
        saves,
        'range',
        () => store.updateTemplateSegment(templateId, segment, Date.now()),
        (updated) => {
          saves.storedSegment = updated.segment;
        },
        () => session.updateSegment(saves.storedSegment)
      );
    },
    onPracticeSectionsChange: (templateId, sections: SavedSection[]) => {
      const saves = templateSaves.get(templateId);
      if (!saves) {
        return Promise.reject(new Error('연습 템플릿을 먼저 열어주세요.'));
      }
      // Each save writes the whole list; the app shows the stored list again when one fails.
      return queueSave(templateId, saves, 'sections', () => store.updateTemplateSections(templateId, sections, Date.now()), () => undefined, () => undefined);
    },
    // Practice shows a song opened from the list, the resume row or a new start; a warm-up or a template that is not
    // current (a failed or superseded open) is no last practice song.
    onPracticeSongOpened: (templateId) => {
      if (currentTemplate?.id === templateId && currentTemplate.type === 'song') {
        rememberLastPractice(templateId);
      }
    },
    onSemitoneChange: (delta) => changeKey(Math.max(-12, Math.min(12, requestedSemitone + delta))),
    onResetSemitone: () => changeKey(0),
    onTempoRateChange: (tempoRate) => {
      const clamped = Math.max(0.5, Math.min(1, tempoRate));
      session.changeTempo(clamped);
      return savePlayback('tempo', { tempoRate: clamped });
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
      makeCurrent(template);
      return true;
    },
    stopPractice,
    pauseForBackground: async () => {
      if (currentTemplate?.type === 'warmup') {
        warmup.stopForBackground();
        return;
      }
      if (currentTemplate) {
        await session.pauseForBackground();
      }
    },
    frameTarget: (sourceTimeSec) => {
      const activeShift = dependencies.activeSemitoneShift;
      const songWithKnownKey = currentTemplate?.type === 'song' && activeShift !== undefined;
      return resolveFrameTarget({
        warmupTargetNote,
        referencePitches: songWithKnownKey ? judgedReferences : [],
        sourceTimeSec,
        semitoneShift: songWithKnownKey ? activeShift() : 0
      });
    }
  };
}

/** The first target note of each pass of a warm-up schedule. */
function firstTargetNotes(schedule: readonly WarmupScheduleNote[]): Map<number, string> {
  const firstNotes = new Map<number, string>();
  for (const note of schedule) {
    if (!firstNotes.has(note.pass)) {
      firstNotes.set(note.pass, note.targetNote);
    }
  }
  return firstNotes;
}
