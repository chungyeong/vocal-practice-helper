import type { LocalPracticeSession, PracticeStartInput } from '../app-runtime';
import type { LocalAudioEngine } from '../audio/engine';
import type { PitchTarget } from '../audio/pitch';
import { createWarmupSchedule, type WarmupAudioEngine, type WarmupScheduleNote } from '../audio/warmup-engine';
import { songNameFromFileName } from '../domain/library';
import type { Segment } from '../domain/models';
import type { SavedSection } from '../domain/sections';
import { CatalogCopyError, newSongName, uiFeedbackMessage, youtubeVideoName } from '../i18n/catalog';
import type { RuntimeLocale } from '../i18n/runtime-locale';
import { isYouTubeTemplate, type LocalPracticeStore, type PracticeTemplate } from '../storage/local-store';
import type { LocalPracticeApp, RenderAppOptions, SavedWithStaleList } from '../ui/app';
import { stopPracticeLifecycle } from './lifecycle';
import type { PracticeProgressPresenter } from './practice-progress-presenter';
import { startReferenceAnalysis, withAnalysisEvents, type ReferenceAnalysisRun } from './reference-analysis-controller';
import { dropShortReferenceExcursions, hasReferenceNoteInSection, type ReferencePitchEvent } from './reference-pitch';
import { resolveFrameTarget } from './target-pitch';
import { createTemplateLoader, type TemplateLoaderDependencies } from './template-loader';
import { BUILTIN_WARMUP_ID } from './warmup-template';

export type PracticeWiringView = Pick<
  LocalPracticeApp,
  | 'setPitchShiftCapability' | 'setPlaybackFailure' | 'setPlaybackState' | 'setPracticePass' | 'setRestCountdown' | 'setTemplates' | 'setWarmupTargetNote'
  | 'setWarmupRunActive' | 'setLastPracticeTemplateId' | 'showLastPracticeSaveFailure'
  | 'setReferenceAnalysisProgress' | 'setPracticeReference' | 'showPracticeVisitFailure' | 'updatePracticeSong'
>;

export interface PracticeWiringDependencies {
  store: TemplateLoaderDependencies['store'] & Pick<
    LocalPracticeStore,
    | 'listTemplates' | 'deleteTemplate' | 'updateTemplateSegment' | 'updateTemplateSections' | 'updateTemplatePlayback'
    | 'setLastPracticeTemplateId' | 'updateTemplateLastPracticedAt' | 'updateTemplateReferencePitches' | 'updateYouTubeSource'
    | 'replaceTemplateReferenceInSection' | 'removeTemplateReferenceOrigin'
  >;
  /** The song engine; it also analyses the decoded song for its automatic reference (redesign §4 R1-4). */
  audio: TemplateLoaderDependencies['audio'] & Pick<LocalAudioEngine, 'analyzeReferencePitches'>;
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
  /** The oEmbed title of a YouTube video, or null when it could not be read (redesign §7 R2-1 제목). */
  fetchYouTubeTitle(videoId: string): Promise<string | null>;
  /** Called after a song was deleted with its recordings, so a list of recordings that was read earlier is read again (redesign §6 R3-1). */
  afterTemplateDeleted?: () => void;
}

export type PracticeWiringHandlers = Required<Pick<
  RenderAppOptions,
  | 'onOpenTemplate'
  | 'onCancelPendingTemplateLoad'
  | 'onTogglePlayback'
  | 'onSemitoneChange'
  | 'onResetSemitone'
  | 'onSemitoneSet'
  | 'onTempoRateChange'
  | 'onLeavePractice'
  | 'onDeleteTemplate'
  | 'onPracticeRangeChange'
  | 'onTemporaryRangeChange'
  | 'onPracticeSectionsChange'
  | 'onPracticeSongOpened'
  | 'onAddSongFile'
  | 'onAddYouTubeSong'
  | 'onStartFreeSing'
  | 'onStartBuiltinWarmup'
  | 'onOpenTemplateWithRange'
  | 'onRerunReferenceAnalysis'
  | 'onPracticeTemplateOpened'
  | 'onPracticeVisitEnded'
  | 'onSaveTakeGuide'
  | 'onReleaseTakeGuide'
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
  /**
   * The YouTube player told the length of the current song's video (redesign §7 R2-1): a song whose length is not
   * saved yet saves it, and Practice offers its range controls once it is saved.
   */
  youtubeDurationKnown(durationSec: number): void;
}

/**
 * What a change saves to its template: the range, the saved sections, the key or the tempo (redesign §5-5 R1-3), the
 * recent practice time or the reference (redesign §4 R1-4).
 */
type SaveKind = 'range' | 'sections' | 'key' | 'tempo' | 'last-practiced' | 'reference' | 'duration' | 'title';

type SaveResult = PracticeTemplate | SavedWithStaleList | 'superseded';

/**
 * The saves of one template (Practice range fine-tune 4, redesign §5-5 R1-3, §4 R1-4). They run one after another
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

/**
 * A Practice visit of a template, from the moment Practice shows it until the student leaves Practice or opens
 * another template or free sing (redesign §4 R1-4). Its failures are shown only while it lasts (Failure visibility 5).
 */
interface PracticeVisit {
  templateId: string;
  /** The automatic reference analysis running in this visit, aborted when the visit ends. */
  analysis: ReferenceAnalysisRun | null;
  /** The reference this visit's analysis applied; a save of another field of the song never drops it. */
  reference: ReferencePitchEvent[] | null;
}

function templateSavesOf(template: PracticeTemplate): TemplateSaves {
  return {
    storedSegment: template.segment,
    storedSemitoneShift: template.semitoneShift,
    storedTempoRate: template.tempoRate ?? 1,
    latest: { range: 0, sections: 0, key: 0, tempo: 0, 'last-practiced': 0, reference: 0, duration: 0, title: 0 },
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
  // An open of a template waits for its pending saves, so it reads the saved range, sections, key and tempo.
  const pendingSaves = (templateId: string) => {
    const saves = templateSaves.get(templateId);
    return saves && saves.pending > 0 ? { awaitBefore: saves.settled } : undefined;
  };
  // The saves of a template, created on demand for a song never opened since start and for a warm-up.
  const savesOf = (template: PracticeTemplate): TemplateSaves => {
    const existing = templateSaves.get(template.id);
    if (existing) {
      return existing;
    }
    const created = templateSavesOf(template);
    templateSaves.set(template.id, created);
    return created;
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
    },
    activateYouTubeSong: (template) => {
      requestedSemitone = template.semitoneShift;
      makeCurrent(template);
      setWarmupTarget(null);
      session.setTemplate(template);
      if (!templateSaves.get(template.id)?.pending) {
        templateSaves.set(template.id, templateSavesOf(template));
      }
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
   * Runs a write of a template's reference after the saves already asked for, and before the ones asked for later.
   * Unlike queueSave no write supersedes another: each one changes a different part of the reference, so none is skipped.
   */
  const queueReferenceWrite = <T>(saves: TemplateSaves, write: () => Promise<T>): Promise<T> => {
    const waitsForEarlierSaves = saves.pending > 0;
    saves.pending += 1;
    const run = async (): Promise<T> => {
      try {
        return await write();
      } finally {
        saves.pending -= 1;
      }
    };
    const running = waitsForEarlierSaves ? saves.settled.then(run) : run();
    saves.settled = running.then(() => undefined, () => undefined);
    return running;
  };
  /** The saved song of a take's reference: the current one, or a song not in Practice read from the store. */
  const songOfGuide = async (templateId: string): Promise<PracticeTemplate> => {
    const song = currentTemplate?.id === templateId ? currentTemplate : await store.getTemplate(templateId);
    if (song?.type !== 'song') {
      throw new Error(`Cannot change the reference of song ${templateId}: it is not a saved song.`);
    }
    return song;
  };
  /** Takes a saved revision into the visit and the lane when its song is the current one, and lists it again. */
  const useSavedReference = async (updated: PracticeTemplate): Promise<void> => {
    if (updateCurrentTemplate(updated)) {
      view().setPracticeReference(updated.id, updated.referencePitches ?? []);
    }
    await refreshListAfterSave(updated);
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

  let visit: PracticeVisit | null = null;
  /** The range played from the next pass instead of the stored one; it lives in this visit and is never saved (redesign §6 R3-2). */
  let temporary: { templateId: string; segment: Segment } | null = null;
  /** Moves the session to the temporary range of the template, else to its stored range. */
  const applySegment = (templateId: string, stored: Segment | null) => {
    session.updateSegment(temporary?.templateId === templateId ? temporary.segment : stored);
  };
  /** Replaces the current template with a saved revision of it; false when another template is current. */
  const updateCurrentTemplate = (template: PracticeTemplate): boolean => {
    if (currentTemplate?.id !== template.id) {
      return false;
    }
    // A save of another field returns the stored song: the reference this visit applied stays (redesign §4 R1-4).
    const applied = visit?.templateId === template.id ? visit.reference : null;
    makeCurrent(applied ? { ...template, referencePitches: applied } : template);
    return true;
  };
  /** Ends the current Practice visit, if any: its analysis stops at its next batch boundary and saves nothing. */
  const endVisit = () => {
    const ended = visit;
    visit = null;
    temporary = null;
    if (ended?.analysis) {
      ended.analysis.abort();
      ended.analysis = null;
      view().setReferenceAnalysisProgress(null);
    }
  };
  /** Saves when the template of a visit was opened, writing only that field (redesign §4 R1-4 최근 연습 시각). */
  const saveLastPracticedAt = (template: PracticeTemplate, opened: PracticeVisit) => {
    const at = Date.now();
    void queueSave(template.id, savesOf(template), 'last-practiced', () => store.updateTemplateLastPracticedAt(template.id, at), () => undefined, () => undefined)
      .catch(() => {
        if (visit === opened) {
          view().showPracticeVisitFailure('last-practiced-save-failed');
        }
      });
  };
  /**
   * Uses an analysis result in the visit at once, for the lane, the badge and the targets of the pass playing now,
   * and saves it through the song's saves; a failed save keeps it in the visit and says so (redesign §4 R1-4).
   */
  const applyReference = (song: PracticeTemplate, target: PracticeVisit, reference: ReferencePitchEvent[]) => {
    target.reference = reference;
    makeCurrent({ ...song, referencePitches: reference });
    view().setPracticeReference(song.id, reference);
    void queueSave(song.id, savesOf(song), 'reference', () => store.updateTemplateReferencePitches(song.id, reference, Date.now()), () => undefined, () => undefined)
      .catch(() => {
        if (visit === target) {
          view().showPracticeVisitFailure('reference-save-failed');
        }
      });
  };
  /**
   * Analyses the song of a visit on the device (redesign §4 R1-4 자동 기준 분석). Its result replaces the analysis
   * events of the reference the visit uses and keeps the manual ones; a result without events changes nothing. A
   * visit that ended meanwhile gets nothing; a failure is said once and not retried in the visit.
   */
  const analyse = (target: PracticeVisit) => {
    const run = startReferenceAnalysis(
      (options) => dependencies.audio.analyzeReferencePitches(options),
      (percent) => view().setReferenceAnalysisProgress(percent)
    );
    target.analysis = run;
    const settle = () => {
      target.analysis = null;
      view().setReferenceAnalysisProgress(null);
    };
    void run.result.then(
      (events) => {
        if (events === null || visit !== target) {
          return;
        }
        settle();
        const song = currentTemplate;
        if (events.length === 0 || song?.id !== target.templateId) {
          return;
        }
        applyReference(song, target, withAnalysisEvents(song.referencePitches ?? [], events, song.source.durationSec));
      },
      () => {
        if (visit !== target) {
          return;
        }
        settle();
        view().showPracticeVisitFailure('reference-analysis-failed');
      }
    );
  };
  /**
   * Saves a field the YouTube player or oEmbed told of a song through its saves (redesign §7 R2-1), and shows the
   * stored song in Practice when it is still there; the list takes it also after Practice was left.
   */
  const saveYouTubeSource = (song: PracticeTemplate, kind: 'duration' | 'title', update: { durationSec?: number; title?: string }) => {
    void queueSave(song.id, savesOf(song), kind, () => store.updateYouTubeSource(song.id, update), (updated) => {
      if (updateCurrentTemplate(updated)) {
        view().updatePracticeSong(updated);
      }
    }, () => undefined).catch((error: unknown) => {
      console.warn(`Vocal Drill: the YouTube ${kind} of a song could not be saved`, error);
    });
  };
  /** Reads the title of a YouTube song opened without one, once for this open; a late title goes to that song only. */
  const fetchMissingTitle = (song: PracticeTemplate) => {
    if (!isYouTubeTemplate(song) || song.source.title !== '') {
      return;
    }
    void dependencies.fetchYouTubeTitle(song.source.videoId).then((title) => {
      if (title !== null && title.trim() !== '') {
        saveYouTubeSource(song, 'title', { title });
      }
    });
  };
  /** The song a file adds (redesign §4 R1-4 곡 추가): named after the file, at the original key and tempo, whole, without a reference. */
  const addedSongInput = (file: File): PracticeStartInput => ({
    source: file,
    name: songNameFromFileName(file.name, newSongName(dependencies.runtimeLocale.current())),
    semitoneShift: 0,
    tempoRate: 1,
    loopCount: 3,
    restSeconds: 2,
    segmentStartSec: null,
    segmentEndSec: null,
    referencePitches: []
  });
  const storedTemplate = async (templateId: string): Promise<PracticeTemplate> => {
    const template = await store.getTemplate(templateId);
    if (!template) {
      throw new Error('저장된 템플릿을 찾을 수 없습니다.');
    }
    return template;
  };

  const handlers: PracticeWiringHandlers = {
    onOpenTemplate: (templateId) => {
      endVisit();
      return loader.openTemplate(templateId, pendingSaves(templateId));
    },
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
    onDeleteTemplate: async (templateId) => {
      await store.deleteTemplate(templateId);
      dependencies.afterTemplateDeleted?.();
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
        applySegment(templateId, segment);
      }
      return queueSave(
        templateId,
        saves,
        'range',
        () => store.updateTemplateSegment(templateId, segment, Date.now()),
        (updated) => {
          saves.storedSegment = updated.segment;
        },
        () => applySegment(templateId, saves.storedSegment)
      );
    },
    // A temporary range moves the session only; ending it (null) puts the given range back (redesign §6 R3-2).
    onTemporaryRangeChange: (templateId, segment, restore) => {
      if (currentTemplate?.id !== templateId) {
        return;
      }
      temporary = segment ? { templateId, segment } : null;
      session.updateSegment(segment ?? restore);
    },
    onSaveTakeGuide: async (templateId, section, guide, confirmed) => {
      const saves = savesOf(await songOfGuide(templateId));
      return queueReferenceWrite(saves, async () => {
        if (!confirmed) {
          const stored = await store.getTemplate(templateId);
          if (stored && hasReferenceNoteInSection(stored.referencePitches ?? [], section)) {
            return 'needs-confirm';
          }
        }
        await useSavedReference(await store.replaceTemplateReferenceInSection(templateId, section, guide, Date.now()));
        return 'saved';
      });
    },
    onReleaseTakeGuide: async (templateId, section) => {
      const saves = savesOf(await songOfGuide(templateId));
      await queueReferenceWrite(saves, async () => {
        await useSavedReference(await store.removeTemplateReferenceOrigin(templateId, section, 'take', Date.now()));
      });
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
    // A saved song opens even when the list could not be reloaded; the app then lists it itself (redesign §4 R1-4, adding a song).
    onAddSongFile: async (file) => {
      endVisit();
      const template = await loader.startPractice(addedSongInput(file));
      if (!template) {
        // A newer open superseded the add; the saved song is listed all the same.
        view().setTemplates(await store.listTemplates());
        return null;
      }
      return refreshListAfterSave(template);
    },
    // A link opens the song of its video, a new one named "YouTube video" in the language until its title is read
    // (redesign §7 R2-1 진입, 제목); a song already stored for the video opens as stored.
    onAddYouTubeSong: async (videoId) => {
      endVisit();
      const createdAt = Date.now();
      const template = await loader.addYouTubeSong({
        id: crypto.randomUUID(),
        name: youtubeVideoName(dependencies.runtimeLocale.current()),
        type: 'song',
        source: { kind: 'youtube', videoId, title: '', durationSec: 0, blobKey: null },
        segment: null,
        semitoneShift: 0,
        tempoRate: 1,
        loopCount: 3,
        restSeconds: 2,
        referencePitches: [],
        createdAt,
        updatedAt: createdAt
      });
      if (!template) {
        view().setTemplates(await store.listTemplates());
        return null;
      }
      return refreshListAfterSave(template);
    },
    // Free sing has no song (redesign §4 R1-4 그냥 불러 보기): no frame gets a target and a take is saved without a song.
    onStartFreeSing: () => {
      endVisit();
      loader.cancelPending();
      currentTemplate = null;
      judgedReferences = [];
      setWarmupTarget(null);
    },
    onStartBuiltinWarmup: () => {
      endVisit();
      return loader.startBuiltinWarmup(pendingSaves(BUILTIN_WARMUP_ID));
    },
    // A section or the whole song picked in 내 곡 is saved as the current range first; the open waits for it and for
    // the song's other pending saves, and a failed save opens nothing (redesign §4 R1-4 내 곡).
    onOpenTemplateWithRange: (templateId, segment) => {
      endVisit();
      const rangeSaved = (async () => {
        const saves = templateSaves.get(templateId) ?? savesOf(await storedTemplate(templateId));
        try {
          await queueSave(
            templateId,
            saves,
            'range',
            () => store.updateTemplateSegment(templateId, segment, Date.now()),
            (updated) => {
              saves.storedSegment = updated.segment;
            },
            () => applySegment(templateId, saves.storedSegment)
          );
        } catch (error) {
          // My songs says the section was not saved, so nothing opened.
          throw new CatalogCopyError(uiFeedbackMessage('ko', 'range-open-save-failed'), { key: 'range-open-save-failed', cause: error });
        }
        await saves.settled;
      })();
      return loader.openTemplate(templateId, { awaitBefore: rangeSaved });
    },
    onRerunReferenceAnalysis: () => {
      const song = currentTemplate;
      if (visit && !visit.analysis && song?.type === 'song' && !isYouTubeTemplate(song) && song.id === visit.templateId) {
        analyse(visit);
      }
    },
    // Practice shows the template now: a visit starts with its recent practice time and, for a song without any
    // reference event, its automatic reference (redesign §4 R1-4). A template that is not current is no visit.
    onPracticeTemplateOpened: (templateId) => {
      const template = currentTemplate;
      if (template?.id !== templateId) {
        return;
      }
      endVisit();
      const opened: PracticeVisit = { templateId, analysis: null, reference: null };
      visit = opened;
      saveLastPracticedAt(template, opened);
      // A YouTube song is never analysed, nor is the file song decoded before it (redesign §7 R2-1 기준선).
      if (isYouTubeTemplate(template)) {
        fetchMissingTitle(template);
      } else if (template.type === 'song' && (template.referencePitches?.length ?? 0) === 0) {
        analyse(opened);
      }
    },
    onPracticeVisitEnded: endVisit,
    onSemitoneChange: (delta) => changeKey(Math.max(-12, Math.min(12, requestedSemitone + delta))),
    onResetSemitone: () => changeKey(0),
    onSemitoneSet: (semitoneShift) => changeKey(Math.max(-12, Math.min(12, Math.round(semitoneShift)))),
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
    updateCurrentTemplate,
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
    youtubeDurationKnown: (durationSec) => {
      const song = currentTemplate;
      if (song && isYouTubeTemplate(song) && song.source.durationSec <= 0) {
        saveYouTubeSource(song, 'duration', { durationSec });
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
