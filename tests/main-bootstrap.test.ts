// @vitest-environment jsdom

import { Blob as NodeBlob } from 'node:buffer';
import { GOOGLE_TEST_IDS } from '../src/ads/admob-ids';
import type { NativeAds, NativeAdsDeps } from '../src/ads/native-ads';
import type { DetectedPitch } from '../src/audio/pitch';
import { MR_CATALOG_URL } from '../src/catalog/mr-catalog';
import { mrCatalogCopy, playbackFailureMessage, practiceRuntimeMessage, recordingRecoveryMessage, takeShareCopy, uiFeedbackMessage, youtubeVideoName } from '../src/i18n/catalog';
import type { ActiveLocalRecording, StartRecordingOptions } from '../src/media/recording';
import { isYouTubeTemplate, type AppSettings, type LocalPracticeStore, type LocalRecording, type PracticeTemplate } from '../src/storage/local-store';
import type { YouTubeApiWindow, YTPlayerOptions } from '../src/youtube/player';
import type { ReferencePitchEvent } from '../src/practice/reference-pitch';
import type { RenderAppOptions } from '../src/ui/app';
import { PLAY_STORE_URL, type ShareOutcome, type ShareRequest } from '../src/share/share-port';
import type { TakeVideoInput, TakeVideoResult } from '../src/share/take-video';

// The bootstrap wiring of src/main.ts, imported for real with the browser
// media, audio and service-worker ports replaced (Failure visibility 1, 2
// and 4, Localized interface contract 2): what the student sees through the
// real app, the real wiring factories and a real local store.

const INTERNAL_ERROR_TEXT = 'IndexedDB internal detail';

interface FakePitchMonitor {
  /** The pitch pipeline this monitor stands for. */
  pipeline: 'worklet' | 'yin';
  /** Every tuning offset this monitor was given, starting with the one it was created with. */
  offsets: number[];
  starts: number;
  stops: number;
  /** The frame callback main.ts started this monitor with. */
  onPitch: ((pitch: DetectedPitch) => void) | null;
  /** The runtime failure callback main.ts started this monitor with; calling it fails the microphone. */
  onFailure: ((error: unknown) => void) | null;
}

const harness = vi.hoisted(() => ({
  stored: null as AppSettings | null,
  templates: [] as PracticeTemplate[],
  drafts: [] as string[],
  /** Finalized recordings the store holds, listed in Settings. */
  finals: [] as string[],
  /** Each recovery-list load takes the next outcome; once empty, it loads. */
  recoverableListOutcomes: [] as Array<'fail' | 'load'>,
  /** Recovery-list loads that settled (loaded or failed), counted once the read is done. */
  recoverableListLoads: 0,
  /** While set, a recovery-list load waits for it before it reads the store. */
  recoverableListGate: null as Promise<void> | null,
  failSettingsSaves: false,
  /** While set, an app settings save waits for it before it reaches the store. */
  settingsSaveGate: null as Promise<void> | null,
  monitors: [] as FakePitchMonitor[],
  /** While set, the worklet monitor's start fails: its worklet is unavailable, or the microphone is denied. */
  workletStartFailure: null as 'unavailable' | 'denied' | null,
  recordingStarts: [] as StartRecordingOptions[],
  stopRecording: null as (() => Promise<LocalRecording>) | null,
  /** While set, a recorder writes a draft and its chunk, saves with the take it is asked for at its stop and deletes the draft on a discard. */
  realisticRecording: false,
  /** Whether the recorder the fake gives holds video; false is the fall back to sound only of a camera that cannot be used. */
  recordingHasVideo: false,
  /** Every recorder main.ts got (prepared or started), with how often it was stopped (saved), discarded and cancelled. */
  takeRecordings: [] as Array<{ options: StartRecordingOptions; stops: number; discards: number; cancels: number; started: boolean }>,
  /** The options of every recording main.ts prepared before it was started (a take that waits for its pass). */
  recordingPrepares: [] as StartRecordingOptions[],
  /** While set, getting a recorder ready waits for it (the microphone permission prompt is open). */
  recordingStartGate: null as Promise<void> | null,
  /** While set, getting a recorder ready fails with it (the microphone is refused). */
  recordingStartFailure: null as unknown,
  /** While set, a prepared recorder reports that it runs only when this settles. */
  recorderStartedGate: null as Promise<void> | null,
  /** While set, a prepared recorder reports an error instead of running. */
  recorderStartFailure: null as unknown,
  /** While set, a song pass waits for it before it reports it started (a key render takes its time). */
  playGate: null as Promise<void> | null,
  /** While set, deleting a take's recording fails after it was counted. */
  failRecordingDiscard: false,
  /** While set, the storage write of the last piece fails when a recording is stopped: the recorder reports it, then stop() rejects. */
  failRecordingFinalWrite: false,
  /** While set, saving a recording fails without the recorder reporting a fatal write (the final write is refused). */
  failRecordingFinalSave: false,
  /** How often a frame target was resolved. */
  frameTargetCalls: 0,
  /** Song audio engines main.ts created; a test moves their playback position. */
  audioEngines: [] as Array<{ playbackPositionSec: number | null }>,
  /** The range of every song pass main.ts asked the audio engine to play. */
  playedSegments: [] as unknown[],
  playedStartSecs: [] as Array<number | undefined>,
  /** The key and tempo of every song pass main.ts asked the audio engine to play. */
  playedKeys: [] as Array<{ semitoneShift: number; tempoRate: number }>,
  failSegmentSaves: false,
  /** While set, a practice range save waits for it before it reaches the store. */
  segmentSaveGate: null as Promise<void> | null,
  /** How often main.ts stopped the warm-up engine, and stopped it for the background. */
  warmupStops: 0,
  warmupBackgroundStops: 0,
  /** The sounds the warm-up program asked the engine to load ahead, and every call of it played. */
  programPreloads: [] as number[][],
  programPlays: [] as Array<{ notes: Array<{ midi: number; startSec: number; durationSec: number }>; onProgress: (event: { type: string }) => void }>,
  /** Every settings object main.ts saved. */
  settingsSaves: [] as AppSettings[],
  /** While set, a background stop of the warm-up throws. */
  failWarmupBackgroundStop: false,
  /** How often main.ts stopped the song audio engine. */
  songStops: 0,
  /** The pass-end callback of every song pass played; calling one ends that pass. */
  songPassEnds: [] as Array<() => void>,
  /** The listeners main.ts gave the song audio engine for a system interruption; calling them interrupts it. */
  songInterruptions: [] as Array<() => void>,
  /** While set, pausing the song audio engine throws. */
  failSongPause: false,
  /** How often main.ts paused the song audio engine. */
  songPauses: 0,
  /** Whether the song audio engine is asked to sound: a play or a resume asked for it, a pause or a stop took it back. */
  songSounding: false,
  /** While set, deleting the database fails with an error other than a blocked deletion. */
  failDeleteDatabase: false,
  /** While set, deleting the database fails as blocked by another open connection. */
  blockDeleteDatabase: false,
  /** How often main.ts asked the store to delete the database. */
  deleteDatabaseCalls: 0,
  /** The last practice song stored before the app boots (redesign §5-5 R1-3). */
  lastPractice: null as string | null,
  /** While set, reading the last practice song at startup fails. */
  failLastPracticeRead: false,
  /** While set, storing the last practice song fails. */
  failLastPracticeWrite: false,
  /** While set, a key or tempo save fails. */
  failPlaybackSaves: false,
  /** The real store under the one main.ts opened, for a test to read back what was saved. */
  realStore: null as LocalPracticeStore | null,
  /** Every reference analysis main.ts started on the song audio engine: the app analyses no song, so a test expects none. */
  analyses: [] as Array<{
    signal: AbortSignal | undefined;
    onProgress: ((progress: { completedFrames: number; totalFrames: number; ratio: number }) => void) | undefined;
    resolve(events: ReferencePitchEvent[]): void;
    reject(error: unknown): void;
  }>,
  /** While set, saving the recent practice time of a template fails. */
  failLastPracticedWrites: false,
  /** While set, listing the templates fails. */
  failTemplateLists: false,
  /** While set, saving the repeat count and rest of a template fails. */
  failRepeatSaves: false,
  /** The options main.ts rendered the app with, for a handler no view calls yet (redesign §4 R1-4). */
  appOptions: null as RenderAppOptions | null
}));

// The Android ads controller main.ts creates (Native app ads); its own behaviour is tested in tests/ads.
const adsHarness = vi.hoisted(() => ({
  created: [] as NativeAdsDeps[],
  /** Every controller call, in order, as "method:argument". */
  calls: [] as string[],
  /** While set, dispose() waits for it. */
  disposeGate: null as Promise<void> | null,
  /** While set, dispose() calls it first. */
  onDispose: null as (() => void) | null,
  /** While set, clearStoredData() waits for it. */
  clearGate: null as Promise<void> | null,
  /** How often the AdMob plugin module was imported in this test. */
  pluginImports: 0,
  /** While set, main.ts gets the real controller, driving the fake plugin below. */
  realController: false
}));

vi.mock('../src/ads/native-ads', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/ads/native-ads')>();
  return {
    createNativeAds: (deps: NativeAdsDeps): NativeAds => {
      adsHarness.created.push(deps);
      if (adsHarness.realController) {
        return original.createNativeAds(deps);
      }
      const record = (call: string) => {
        adsHarness.calls.push(call);
      };
      return {
        setConsent: async (consent) => record(`consent:${consent}`),
        beforeViewChange: (next) => record(`before:${next}`),
        afterViewChange: (view) => record(`after:${view}`),
        setOverlayOpen: (open) => record(`overlay:${open}`),
        setHomeYouTubeTitleShown: (shown) => record(`youtube-title:${shown}`),
        openPrivacyOptions: async () => record('privacy-options'),
        clearStoredData: async () => {
          record('clear');
          if (adsHarness.clearGate) {
            await adsHarness.clearGate;
          }
          record('cleared');
        },
        dispose: async () => {
          adsHarness.onDispose?.();
          record('dispose');
          if (adsHarness.disposeGate) {
            await adsHarness.disposeGate;
          }
          record('disposed');
        }
      };
    }
  };
});

vi.mock('../src/styles.css', () => ({}));
vi.mock('../src/practice/target-pitch', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/practice/target-pitch')>();
  return {
    ...original,
    resolveFrameTarget: (...args: Parameters<typeof original.resolveFrameTarget>) => {
      harness.frameTargetCalls += 1;
      return original.resolveFrameTarget(...args);
    }
  };
});
vi.mock('../src/pwa', () => ({ registerPwa: async () => undefined }));
vi.mock('../src/audio/engine', () => ({
  LocalAudioEngine: class {
    playbackPositionSec: number | null = 0;
    constructor() {
      harness.audioEngines.push(this);
    }
    getPitchShiftCapability() {
      return { enabled: true, reason: null };
    }
    async load() {
      return undefined;
    }
    unload() {
      return undefined;
    }
    // A started pass keeps playing until the test ends; it never reports its end.
    async play(request: { segment: unknown; startSec?: number; semitoneShift: number; tempoRate: number; onEnded: () => void }) {
      harness.playedSegments.push(request.segment);
      harness.playedStartSecs.push(request.startSec);
      harness.playedKeys.push({ semitoneShift: request.semitoneShift, tempoRate: request.tempoRate });
      harness.songPassEnds.push(request.onEnded);
      harness.songSounding = true;
      if (harness.playGate) {
        await harness.playGate;
      }
      return undefined;
    }
    async pause() {
      harness.songPauses += 1;
      harness.songSounding = false;
      if (harness.failSongPause) {
        throw new Error(INTERNAL_ERROR_TEXT);
      }
    }
    // A resumed pass plays on, as a started one does.
    async resume() {
      harness.songSounding = true;
      return undefined;
    }
    stop() {
      harness.songStops += 1;
      harness.songSounding = false;
    }
    // A system interruption happens only where a test calls these listeners.
    onInterrupted(listener: () => void) {
      harness.songInterruptions.push(listener);
    }
    analyzeReferencePitches(options?: { signal?: AbortSignal; onProgress?: (progress: { completedFrames: number; totalFrames: number; ratio: number }) => void }) {
      return new Promise<ReferencePitchEvent[]>((resolve, reject) => {
        harness.analyses.push({ signal: options?.signal, onProgress: options?.onProgress, resolve, reject });
      });
    }
  }
}));

// The schedule stays real: the practice wiring reads the first note of each pass from it for the rest display.
vi.mock('../src/audio/warmup-engine', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/audio/warmup-engine')>()),
  WarmupAudioEngine: class {
    async play() {
      return undefined;
    }
    async preloadNotes(midis: number[]) {
      harness.programPreloads.push(midis);
    }
    async playNotes(notes: Array<{ midi: number; startSec: number; durationSec: number }>, onProgress: (event: { type: string }) => void) {
      harness.programPlays.push({ notes, onProgress });
      const startsAtMs = performance.now() + 50;
      const last = notes[notes.length - 1];
      return { startsAtMs, endsAtMs: startsAtMs + (last.startSec + last.durationSec) * 1_000 };
    }
    stop() {
      harness.warmupStops += 1;
    }
    stopForBackground() {
      harness.warmupBackgroundStops += 1;
      if (harness.failWarmupBackgroundStop) {
        throw new Error(INTERNAL_ERROR_TEXT);
      }
    }
  }
}));
// The worklet and YIN pitch monitors main.ts creates; the real fallback between them is tested in tests/audio.
const fakePitchMonitors = vi.hoisted(() => ({
  monitorClass(pipeline: 'worklet' | 'yin', startFailure: () => unknown) {
    return class implements FakePitchMonitor {
      pipeline = pipeline;
      offsets: number[];
      starts = 0;
      stops = 0;
      onPitch: ((pitch: DetectedPitch) => void) | null = null;
      onFailure: ((error: unknown) => void) | null = null;
      constructor(options: { tuningOffsetCents: number }) {
        this.offsets = [options.tuningOffsetCents];
        harness.monitors.push(this);
      }
      setTuningOffsetCents(cents: number) {
        this.offsets.push(cents);
      }
      async start(onPitch: (pitch: DetectedPitch) => void, onFailure?: (error: unknown) => void) {
        this.starts += 1;
        const failure = startFailure();
        if (failure) {
          throw failure;
        }
        this.onPitch = onPitch;
        this.onFailure = onFailure ?? null;
      }
      async stop() {
        this.stops += 1;
      }
    };
  }
}));
vi.mock('../src/audio/live-pitch-monitor', () => ({
  LivePitchMonitor: fakePitchMonitors.monitorClass('yin', () => null)
}));
vi.mock('../src/audio/next-live-pitch-monitor', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/audio/next-live-pitch-monitor')>();
  return {
    ...original,
    NextLivePitchMonitor: fakePitchMonitors.monitorClass('worklet', () => {
      if (harness.workletStartFailure === 'unavailable') {
        return new original.PitchWorkletUnavailableError(new Error('AudioWorklet addModule failed'));
      }
      return harness.workletStartFailure === 'denied' ? new DOMException('Permission denied', 'NotAllowedError') : null;
    })
  };
});
vi.mock('../src/media/export', () => ({ createWebExportPort: () => ({}), exportLocalRecording: async () => 'downloaded' }));

// The take video renderer and the share port main.ts creates (redesign share revision, take video): their own behaviour is tested in tests/share.
const takeShareHarness = vi.hoisted(() => ({
  /** Every video main.ts asked the renderer for. */
  renders: [] as Array<{ input: TakeVideoInput; options: { signal: AbortSignal; onProgress: (percent: number) => void } }>,
  /** What the renderer does for the next video; the default makes an MP4. */
  render: null as null | ((call: { input: TakeVideoInput; options: { signal: AbortSignal; onProgress: (percent: number) => void } }) => Promise<TakeVideoResult>),
  /** Every request main.ts handed to the share port. */
  shares: [] as Array<{ request: ShareRequest; signal: AbortSignal | undefined }>,
  shareOutcome: 'shared' as ShareOutcome
}));
vi.mock('../src/share/take-video', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/share/take-video')>();
  return {
    ...original,
    renderTakeVideo: async (input: TakeVideoInput, options: { signal: AbortSignal; onProgress: (percent: number) => void }): Promise<TakeVideoResult> => {
      takeShareHarness.renders.push({ input, options });
      return takeShareHarness.render
        ? takeShareHarness.render({ input, options })
        : { blob: new Blob(['video'], { type: 'video/mp4' }), mimeType: 'video/mp4', extension: 'mp4' };
    }
  };
});
vi.mock('../src/share/share-port', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/share/share-port')>();
  return {
    ...original,
    createSharePort: () => ({
      share: async (request: ShareRequest, signal?: AbortSignal): Promise<ShareOutcome> => {
        takeShareHarness.shares.push({ request, signal });
        return takeShareHarness.shareOutcome;
      }
    })
  };
});
vi.mock('../src/media/recording', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/media/recording')>();
  interface FakeRecord { options: StartRecordingOptions; stops: number; discards: number; cancels: number; started: boolean }
  // A recorder that writes a draft and its piece, saves with the take it is asked for when it is stopped (as the real
  // one does, after its own clean-up has run) and deletes the draft when it is discarded or cancelled.
  const writeDraft = async (options: StartRecordingOptions) => {
    await options.sink.startRecordingDraft({
      id: options.recordingId, templateId: options.templateId, mimeType: 'audio/webm', hasVideo: false,
      width: null, height: null, frameRate: null, audioBitrate: 128_000, durationMs: 0, createdAt: Date.now()
    });
    await options.sink.appendRecordingChunk(options.recordingId, new Blob(['take'], { type: 'audio/webm' }));
  };
  const activeRecording = (record: FakeRecord, startedAt: number): ActiveLocalRecording => {
    const { options } = record;
    if (!harness.realisticRecording) {
      return {
        hasVideo: harness.recordingHasVideo,
        stop: () => {
          if (!harness.stopRecording) {
            throw new Error('the test did not set how the recorder stops');
          }
          return harness.stopRecording();
        },
        discard: async () => undefined,
        elapsedMs: () => 0
      };
    }
    return {
      hasVideo: harness.recordingHasVideo,
      stop: async () => {
        record.stops += 1;
        await new Promise((resolve) => {
          setTimeout(resolve, 0);
        });
        if (harness.failRecordingFinalSave) {
          throw new Error('the recording could not be finalized');
        }
        if (harness.failRecordingFinalWrite) {
          const failure = new Error('the last piece could not be written');
          options.onFatalError?.(failure);
          throw failure;
        }
        return options.sink.finalizeRecording(options.recordingId, 1_000, options.getPitchSamples?.() ?? [], options.getTake?.());
      },
      discard: async () => {
        record.discards += 1;
        if (harness.failRecordingDiscard) {
          throw new Error('the recording could not be deleted');
        }
        await options.sink.discardRecordingDraft(options.recordingId);
      },
      elapsedMs: () => Date.now() - startedAt
    };
  };
  const newRecord = (options: StartRecordingOptions): FakeRecord => {
    const record = { options, stops: 0, discards: 0, cancels: 0, started: false };
    harness.takeRecordings.push(record);
    return record;
  };
  const beforeRecorder = async () => {
    if (harness.recordingStartGate) {
      await harness.recordingStartGate;
    }
    if (harness.recordingStartFailure) {
      throw harness.recordingStartFailure;
    }
  };
  return {
    ...original,
    startLocalRecording: async (options: StartRecordingOptions): Promise<ActiveLocalRecording> => {
      harness.recordingStarts.push(options);
      await beforeRecorder();
      const record = newRecord(options);
      if (harness.realisticRecording) {
        await writeDraft(options);
      }
      record.started = true;
      return activeRecording(record, Date.now());
    },
    prepareLocalRecording: async (options: StartRecordingOptions) => {
      harness.recordingPrepares.push(options);
      await beforeRecorder();
      const record = newRecord(options);
      if (harness.realisticRecording) {
        await writeDraft(options);
      }
      return {
        hasVideo: harness.recordingHasVideo,
        start: async () => {
          harness.recordingStarts.push(options);
          record.started = true;
          const started = harness.recorderStartFailure
            ? Promise.reject(harness.recorderStartFailure)
            : (harness.recorderStartedGate ?? Promise.resolve());
          return { recording: activeRecording(record, Date.now()), started };
        },
        cancel: async () => {
          record.cancels += 1;
          if (harness.realisticRecording) {
            await options.sink.discardRecordingDraft(options.recordingId);
          }
        }
      };
    }
  };
});
vi.mock('../src/storage/local-store', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/storage/local-store')>();
  return {
    ...original,
    LocalPracticeStore: {
      open: async (): Promise<LocalPracticeStore> => {
        const real = await original.LocalPracticeStore.open(`main-bootstrap-${crypto.randomUUID()}`);
        harness.realStore = real;
        if (harness.stored) {
          await real.saveAppSettings(harness.stored);
        }
        for (const template of harness.templates) {
          await real.saveTemplate(template, template.type === 'song' ? new Blob(['song'], { type: 'audio/mpeg' }) : undefined);
        }
        if (harness.lastPractice) {
          await real.setLastPracticeTemplateId(harness.lastPractice);
        }
        for (const id of harness.drafts) {
          await real.startRecordingDraft({ id, templateId: 'w1', mimeType: 'audio/webm', hasVideo: false, width: null, height: null, frameRate: null, audioBitrate: 128_000, durationMs: 1_000, createdAt: 1 });
          await real.appendRecordingChunk(id, new Blob(['take'], { type: 'audio/webm' }));
        }
        for (const id of harness.finals) {
          await real.startRecordingDraft({ id, templateId: 'w1', mimeType: 'audio/webm', hasVideo: false, width: null, height: null, frameRate: null, audioBitrate: 128_000, durationMs: 1_000, createdAt: 1 });
          await real.appendRecordingChunk(id, new Blob([`saved ${id}`], { type: 'audio/webm' }));
          await real.finalizeRecording(id, 1_000);
        }
        // Only the reads and writes a test makes fail are replaced; everything else is the real store.
        return Object.assign(Object.create(real) as LocalPracticeStore, {
          listRecoverableRecordings: async () => {
            const outcome = harness.recoverableListOutcomes.shift();
            if (harness.recoverableListGate) {
              await harness.recoverableListGate;
            }
            if (outcome === 'fail') {
              harness.recoverableListLoads += 1;
              throw new Error(INTERNAL_ERROR_TEXT);
            }
            const recordings = await real.listRecoverableRecordings();
            harness.recoverableListLoads += 1;
            return recordings;
          },
          deleteDatabase: async () => {
            harness.deleteDatabaseCalls += 1;
            if (harness.blockDeleteDatabase) {
              // The name the real store gives a deletion another open connection blocks.
              throw Object.assign(new Error(INTERNAL_ERROR_TEXT), { name: 'DeleteDatabaseBlockedError' });
            }
            if (harness.failDeleteDatabase) {
              throw new Error(INTERNAL_ERROR_TEXT);
            }
            await real.deleteDatabase();
            adsHarness.calls.push('database-deleted');
          },
          saveAppSettings: async (settings: AppSettings) => {
            harness.settingsSaves.push(settings);
            if (harness.settingsSaveGate) {
              await harness.settingsSaveGate;
            }
            if (harness.failSettingsSaves) {
              throw new Error(INTERNAL_ERROR_TEXT);
            }
            return real.saveAppSettings(settings);
          },
          updateTemplateSegment: async (...args: Parameters<LocalPracticeStore['updateTemplateSegment']>) => {
            if (harness.segmentSaveGate) {
              await harness.segmentSaveGate;
            }
            if (harness.failSegmentSaves) {
              throw new Error(INTERNAL_ERROR_TEXT);
            }
            return real.updateTemplateSegment(...args);
          },
          getLastPracticeTemplateId: async () => {
            if (harness.failLastPracticeRead) {
              throw new Error(INTERNAL_ERROR_TEXT);
            }
            return real.getLastPracticeTemplateId();
          },
          setLastPracticeTemplateId: async (templateId: string) => {
            if (harness.failLastPracticeWrite) {
              throw new Error(INTERNAL_ERROR_TEXT);
            }
            return real.setLastPracticeTemplateId(templateId);
          },
          updateTemplatePlayback: async (...args: Parameters<LocalPracticeStore['updateTemplatePlayback']>) => {
            if (harness.failPlaybackSaves) {
              throw new Error(INTERNAL_ERROR_TEXT);
            }
            return real.updateTemplatePlayback(...args);
          },
          updateTemplateLastPracticedAt: async (...args: Parameters<LocalPracticeStore['updateTemplateLastPracticedAt']>) => {
            if (harness.failLastPracticedWrites) {
              throw new Error(INTERNAL_ERROR_TEXT);
            }
            return real.updateTemplateLastPracticedAt(...args);
          },
          updateTemplateRepeatSettings: async (...args: Parameters<LocalPracticeStore['updateTemplateRepeatSettings']>) => {
            if (harness.failRepeatSaves) {
              throw new Error(INTERNAL_ERROR_TEXT);
            }
            return real.updateTemplateRepeatSettings(...args);
          },
          listTemplates: async () => {
            if (harness.failTemplateLists) {
              throw new Error(INTERNAL_ERROR_TEXT);
            }
            return real.listTemplates();
          }
        });
      }
    }
  };
});

// A returning student by default: onboarding was finished before (redesign §4 R1-5); a test of onboarding stores none.
function storedSettings(overrides: Partial<AppSettings> = {}): AppSettings {
  return {
    id: 'app-settings', theme: 'light', language: 'en', adConsent: 'declined', microphoneCalibrationCents: 0, noteNotation: 'both', showReference: true,
    onboardingCompleted: true, practiceVisited: false, rangeTests: [], warmupProgram: { cap: null, history: [] }, ...overrides
  };
}

function warmupTemplate(): PracticeTemplate {
  return {
    id: 'w1',
    name: 'Morning scale',
    type: 'warmup',
    source: { name: 'app-generated-reference', mimeType: 'application/x-vocal-warmup', durationSec: 30, sizeBytes: 0, decodeStatus: 'ready', blobKey: null },
    segment: null,
    semitoneShift: 0,
    loopCount: 2,
    restSeconds: 2,
    warmup: { kind: 'scale', root: 'C3', startNote: 'C3', highestNote: 'G4', stepDegrees: 2, direction: 'up', bpm: 90, passes: 2 },
    createdAt: 10,
    updatedAt: 10
  };
}

function songTemplate(overrides: Partial<PracticeTemplate> = {}): PracticeTemplate {
  return {
    id: 's1',
    name: 'Chorus',
    type: 'song',
    source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 30, sizeBytes: 4, decodeStatus: 'ready', blobKey: 's1:source' },
    segment: null,
    semitoneShift: 0,
    loopCount: 1,
    restSeconds: 0,
    tempoRate: 1,
    referencePitches: [{ timeSec: 0, midi: 69, origin: 'manual' }],
    createdAt: 11,
    updatedAt: 11,
    ...overrides
  };
}

async function settle(rounds = 10): Promise<void> {
  for (let round = 0; round < rounds; round += 1) {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  }
}

function appRoot(): HTMLElement {
  const root = document.querySelector<HTMLElement>('#app');
  if (!root) {
    throw new Error('no #app root');
  }
  return root;
}

function currentView(root: HTMLElement): string | undefined {
  return root.querySelector<HTMLElement>('[data-view]')?.dataset.view;
}

/** A saved section take shows its result as the sheet over Practice, not as a result page (redesign §6 R3-2). */
async function takeSheetShown(root: HTMLElement, options?: { timeout: number }): Promise<void> {
  await vi.waitFor(() => expect(root.querySelector('[data-sheet-layer="take-review"]')?.hasAttribute('hidden')).toBe(false), options);
  expect(currentView(root)).toBe('practice');
}

function click(root: HTMLElement, selector: string): void {
  const element = root.querySelector<HTMLElement>(selector);
  if (!element) {
    throw new Error(`nothing matches ${selector}`);
  }
  element.click();
}

/**
 * Presses the repeat - or + button once per step from the shown count to the wanted one, waiting for the save of each
 * press. A save that fails puts the count back, so the caller checks the count it expects.
 */
async function pickLoopCount(root: HTMLElement, loopCount: number): Promise<void> {
  const shown = Number(/^\d+/.exec(root.querySelector('[data-practice-loop-count]')?.textContent ?? '')?.[0]);
  const action = shown < loopCount ? 'loop-count-up' : 'loop-count-down';
  // The button of the other direction is on again once a save settled, even where this one stands at the end.
  const settledAction = action === 'loop-count-up' ? 'loop-count-down' : 'loop-count-up';
  for (let press = 0; press < Math.abs(loopCount - shown); press += 1) {
    click(root, `[data-action="${action}"]`);
    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>(`[data-action="${settledAction}"]`)?.disabled).toBe(false));
  }
}

function practiceMessage(root: HTMLElement): string | null | undefined {
  return root.querySelector('.practice-message')?.textContent;
}

// A cold import of main.ts boots the whole app against a fresh IndexedDB store, which takes longer than
// vi.waitFor's default second while other test files run in parallel. Polling every 5 ms instead of the
// default 50 ms lets a wait see its condition within a few timer turns of it becoming true.
const COLD_BOOT_WAIT = { timeout: 4_000, interval: 5 };
// A cold boot may use the whole 4 s wait and a test then waits further, so the test budget must cover
// more than one cold boot wait rather than Vitest's 5 s default (the Docker test stage runs every file at once).
vi.setConfig({ testTimeout: 15_000 });

/**
 * Runs src/main.ts against a fresh store and resolves once its first recovery-list load settled and the
 * view the app opens on (Home, or onboarding while it was never finished) is rendered.
 */
async function boot(entryView: 'home' | 'onboarding' = 'home'): Promise<HTMLElement> {
  vi.resetModules();
  document.body.innerHTML = '<div id="app"></div>';
  await import('../src/main');
  const root = appRoot();
  await vi.waitFor(() => expect(harness.recoverableListLoads).toBe(1), COLD_BOOT_WAIT);
  await vi.waitFor(() => expect(currentView(root)).toBe(entryView), COLD_BOOT_WAIT);
  await settle();
  return root;
}

async function openSettings(root: HTMLElement): Promise<void> {
  click(root, '[data-action="open-settings"]');
  await vi.waitFor(() => expect(currentView(root)).toBe('settings'));
}

async function chooseLanguage(root: HTMLElement, language: string): Promise<void> {
  await openSettings(root);
  click(root, `[data-language-option="${language}"]`);
  await settle();
  click(root, '[data-action="open-library"]');
  await vi.waitFor(() => expect(currentView(root)).toBe('home'));
}

// The warm-up w1 is opened from the warm-up group in My songs (redesign §4 R1-4).
async function openPractice(root: HTMLElement): Promise<void> {
  click(root, '[data-action="open-my-songs"]');
  click(root, '[data-warmup-row="w1"] [data-action="open-template"]');
  await vi.waitFor(() => expect(currentView(root)).toBe('practice'));
}

async function startRecording(root: HTMLElement): Promise<void> {
  await openPractice(root);
  click(root, '[data-action="toggle-recording"]');
  click(root, '[data-action="confirm-start-recording"]');
  await vi.waitFor(() => expect(harness.recordingStarts).toHaveLength(1));
  await settle();
}

/** The browser reports less free space than a recording needs. */
function stubLowStorage(): void {
  Object.defineProperty(navigator, 'storage', {
    configurable: true,
    value: { estimate: async () => ({ quota: 1_024, usage: 0 }) }
  });
}

function startedMonitor(): FakePitchMonitor {
  const started = harness.monitors.filter((monitor) => monitor.starts > 0);
  if (started.length !== 1) {
    throw new Error(`expected one started pitch monitor, found ${started.length}`);
  }
  return started[0];
}

function bannerScreen(): string {
  const view = document.querySelector<HTMLElement>('[data-view]')?.dataset.view ?? 'none';
  return document.querySelector('[data-boot-error]') ? 'startup-failure' : view;
}

/**
 * The AdMob plugin the real controller drives: UMP needs no form and allows ads, and every banner show is
 * recorded with the screen it would cover. Every full-screen ad method the plugin has is recorded as
 * "fullscreen:<method>"; the app shows none (Redesign 2026-11 §8).
 */
function createFakeAdMob() {
  const record = (call: string) => {
    adsHarness.calls.push(call);
  };
  const fullScreen = (method: string) => async () => {
    record(`fullscreen:${method}`);
    return { value: true };
  };
  const consentInfo = { status: 'NOT_REQUIRED', canRequestAds: true, privacyOptionsRequirementStatus: 'NOT_REQUIRED' };
  return {
    initialize: async () => record('initialize'),
    requestConsentInfo: async () => consentInfo,
    showConsentForm: async () => consentInfo,
    showPrivacyOptionsForm: async () => undefined,
    showBanner: async () => record(`showBanner:${bannerScreen()}`),
    hideBanner: async () => record('hideBanner'),
    resumeBanner: async () => record(`resumeBanner:${bannerScreen()}`),
    removeBanner: async () => record('removeBanner'),
    loadAppOpen: fullScreen('loadAppOpen'),
    isAppOpenLoaded: fullScreen('isAppOpenLoaded'),
    showAppOpen: fullScreen('showAppOpen'),
    prepareInterstitial: fullScreen('prepareInterstitial'),
    showInterstitial: fullScreen('showInterstitial'),
    prepareRewardVideoAd: fullScreen('prepareRewardVideoAd'),
    showRewardVideoAd: fullScreen('showRewardVideoAd'),
    prepareRewardInterstitialAd: fullScreen('prepareRewardInterstitialAd'),
    showRewardInterstitialAd: fullScreen('showRewardInterstitialAd'),
    addListener: async () => ({ remove: async () => undefined })
  };
}

let fakeAdMob: ReturnType<typeof createFakeAdMob> | null = null;

let visibilityListeners: EventListenerOrEventListenerObject[] = [];
let addDocumentListener: { mockRestore(): void } | null = null;
let backListeners: EventListenerOrEventListenerObject[] = [];
let popStateListeners: EventListenerOrEventListenerObject[] = [];
let addWindowListener: { mockRestore(): void } | null = null;

beforeEach(() => {
  // Registered per test, so each import main.ts makes in this test is counted.
  adsHarness.pluginImports = 0;
  fakeAdMob = null;
  vi.doMock('@capacitor-community/admob', async (importOriginal) => {
    adsHarness.pluginImports += 1;
    fakeAdMob = createFakeAdMob();
    return { ...(await importOriginal<typeof import('@capacitor-community/admob')>()), AdMob: fakeAdMob };
  });
  harness.stored = storedSettings();
  harness.templates = [warmupTemplate()];
  harness.drafts = [];
  harness.finals = [];
  harness.recoverableListOutcomes = [];
  harness.recoverableListLoads = 0;
  harness.recoverableListGate = null;
  harness.failSettingsSaves = false;
  harness.settingsSaveGate = null;
  harness.monitors = [];
  harness.workletStartFailure = null;
  harness.recordingStarts = [];
  harness.stopRecording = null;
  harness.realisticRecording = false;
  harness.recordingHasVideo = false;
  harness.takeRecordings = [];
  harness.recordingPrepares = [];
  harness.recordingStartGate = null;
  harness.recordingStartFailure = null;
  harness.recorderStartedGate = null;
  harness.recorderStartFailure = null;
  harness.playGate = null;
  harness.failRecordingDiscard = false;
  harness.failRecordingFinalWrite = false;
  harness.failRecordingFinalSave = false;
  harness.frameTargetCalls = 0;
  harness.audioEngines = [];
  harness.playedSegments = [];
  harness.playedStartSecs = [];
  harness.playedKeys = [];
  harness.failSegmentSaves = false;
  harness.segmentSaveGate = null;
  harness.warmupStops = 0;
  harness.warmupBackgroundStops = 0;
  harness.programPreloads = [];
  harness.programPlays = [];
  harness.settingsSaves = [];
  harness.failWarmupBackgroundStop = false;
  harness.songStops = 0;
  takeShareHarness.renders = [];
  takeShareHarness.render = null;
  takeShareHarness.shares = [];
  takeShareHarness.shareOutcome = 'shared';
  harness.songPassEnds = [];
  harness.songInterruptions = [];
  harness.failSongPause = false;
  harness.songPauses = 0;
  harness.songSounding = false;
  harness.failDeleteDatabase = false;
  harness.blockDeleteDatabase = false;
  harness.deleteDatabaseCalls = 0;
  harness.lastPractice = null;
  harness.failLastPracticeRead = false;
  harness.failLastPracticeWrite = false;
  harness.failPlaybackSaves = false;
  harness.realStore = null;
  harness.analyses = [];
  harness.failLastPracticedWrites = false;
  harness.failTemplateLists = false;
  harness.failRepeatSaves = false;
  harness.appOptions = null;
  // Registered per test like the AdMob plugin, so the app module main.ts renders shares its module graph.
  vi.doMock('../src/ui/app', async (importOriginal) => {
    const original = await importOriginal<typeof import('../src/ui/app')>();
    return {
      ...original,
      renderApp: (root: HTMLElement, options: RenderAppOptions) => {
        harness.appOptions = options;
        return original.renderApp(root, options);
      }
    };
  });
  document.documentElement.removeAttribute('lang');
  document.documentElement.removeAttribute('data-pitch-pipeline');
  visibilityListeners = [];
  addDocumentListener = vi.spyOn(document, 'addEventListener').mockImplementation(function record(this: Document, ...args: Parameters<Document['addEventListener']>) {
    if (args[0] === 'visibilitychange') {
      visibilityListeners.push(args[1]);
    }
    EventTarget.prototype.addEventListener.apply(this, args);
  });
  backListeners = [];
  popStateListeners = [];
  window.history.replaceState(null, '');
  const addToWindow = window.addEventListener;
  addWindowListener = vi.spyOn(window, 'addEventListener').mockImplementation((...args: Parameters<Window['addEventListener']>) => {
    if (args[0] === 'vocaldrill:back') {
      backListeners.push(args[1]);
    }
    if (args[0] === 'popstate') {
      popStateListeners.push(args[1]);
    }
    Reflect.apply(addToWindow, window, args);
  });
});

afterEach(() => {
  Reflect.deleteProperty(navigator, 'storage');
  // The booted app lives on after its test (nothing disposes it) and shares the harness with the next one. A practice the
  // test left playing, in a rest, would play its next pass into that test when the rest ends: a pass it never started,
  // a take it never armed. Pausing ends the rest timer, so the old app stays quiet.
  document.querySelector<HTMLElement>('[data-action="toggle-playback"][data-playback-state="playing"]')?.click();
  document.body.innerHTML = '';
  // Each boot installs main.ts's background listener on the shared jsdom document; a later test never hears an earlier app.
  addDocumentListener?.mockRestore();
  for (const listener of visibilityListeners) {
    document.removeEventListener('visibilitychange', listener);
  }
  // Each booted app listens for the native back event on the shared jsdom window; a later test never hears an earlier app.
  addWindowListener?.mockRestore();
  for (const listener of backListeners) {
    window.removeEventListener('vocaldrill:back', listener);
  }
  // The web build's back history listens on the shared jsdom window too (redesign §4 R1-5).
  for (const listener of popStateListeners) {
    window.removeEventListener('popstate', listener);
  }
  Reflect.deleteProperty(document, 'visibilityState');
});

describe('main.ts: the first recovery-list load (Failure visibility 4)', () => {
  it('shows the startup failure screen instead of Home when the first load fails', async () => {
    harness.recoverableListOutcomes = ['fail'];
    vi.resetModules();
    document.body.innerHTML = '<div id="app"></div>';
    await import('../src/main');
    const root = appRoot();

    await vi.waitFor(() => expect(root.querySelector('[data-boot-error]')).not.toBeNull(), COLD_BOOT_WAIT);

    expect(root.querySelector('[data-view]')).toBeNull();
    expect(root.querySelector('[data-action="retry-bootstrap"]')).not.toBeNull();
    expect(root.textContent).not.toContain(INTERNAL_ERROR_TEXT);
  });

  it('does not hand over the booted app before its first recovery-list load settled', async () => {
    harness.drafts = ['r1'];
    let release = (): void => undefined;
    harness.recoverableListGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let booted = false;
    const booting = boot().then((root) => {
      booted = true;
      return root;
    });

    await vi.waitFor(() => expect(document.querySelector('[data-view]')).not.toBeNull(), COLD_BOOT_WAIT);
    // Ten poll intervals and then more timer turns than boot() settles for: a boot() that waited for the view
    // alone has seen it and resolved by now, while the list load is still held.
    await new Promise((resolve) => {
      setTimeout(resolve, 10 * COLD_BOOT_WAIT.interval);
    });
    await settle(30);
    expect(booted).toBe(false);
    expect(document.querySelector('[data-recording-id="r1"]')).toBeNull();

    release();
    const root = await booting;

    expect(harness.recoverableListLoads).toBe(1);
    expect(root.querySelector('[data-action="recover-recording"][data-recording-id="r1"]')).not.toBeNull();
  });

  it('shows Home with the loaded list when the first load succeeds', async () => {
    harness.drafts = ['r1'];

    const root = await boot();

    expect(currentView(root)).toBe('home');
    expect(root.querySelector('[data-boot-error]')).toBeNull();
    expect(root.querySelector('[data-action="recover-recording"][data-recording-id="r1"]')).not.toBeNull();
    expect(root.querySelector('[data-recovery-unavailable]')).toBeNull();
  });
});

describe('main.ts: the recovery handlers on Home (Failure visibility 4)', () => {
  it('says the list is stale after a discard whose refresh fails, and entering Home again reloads it', async () => {
    harness.drafts = ['r1', 'r2'];
    const root = await boot();
    harness.recoverableListOutcomes = ['fail'];

    click(root, '[data-action="discard-recoverable-recording"][data-recording-id="r1"]');
    await vi.waitFor(() => expect(root.querySelector('.home-message')?.textContent).toBe(uiFeedbackMessage('en', 'recording-discard-list-stale')));
    expect(root.querySelector('[data-recovery-unavailable]')?.textContent).toContain(uiFeedbackMessage('en', 'recovery-list-failed'));
    expect(harness.recoverableListLoads).toBe(2);

    await openSettings(root);
    click(root, '[data-action="open-library"]');
    await vi.waitFor(() => expect(harness.recoverableListLoads).toBe(3));
    await settle();

    expect(currentView(root)).toBe('home');
    expect(root.querySelector('[data-recovery-unavailable]')).toBeNull();
    expect(root.querySelector('.home-message')?.textContent).toBe('');
    expect(root.querySelector('[data-recording-id="r1"]')).toBeNull();
    expect(root.querySelector('[data-action="recover-recording"][data-recording-id="r2"]')).not.toBeNull();
    expect(root.textContent).not.toContain(INTERNAL_ERROR_TEXT);
  });
});

describe('main.ts: a recording whose stop fails (Failure visibility 1)', () => {
  it('shows the English recovery guidance on Practice and reloads the recovery list', async () => {
    const root = await boot();
    await startRecording(root);
    harness.stopRecording = async () => {
      throw new Error(INTERNAL_ERROR_TEXT);
    };

    click(root, '[data-action="toggle-recording"]');
    await vi.waitFor(() => expect(harness.recoverableListLoads).toBe(2));
    await settle();

    expect(currentView(root)).toBe('practice');
    expect(practiceMessage(root)).toBe(recordingRecoveryMessage('en'));
    expect(root.textContent).not.toContain(INTERNAL_ERROR_TEXT);
  });

  it('shows the recovery guidance in the language the student switched to', async () => {
    const root = await boot();
    await chooseLanguage(root, 'es');
    await startRecording(root);
    harness.stopRecording = async () => {
      throw new Error(INTERNAL_ERROR_TEXT);
    };

    click(root, '[data-action="toggle-recording"]');
    await vi.waitFor(() => expect(harness.recoverableListLoads).toBe(2));
    await settle();

    expect(practiceMessage(root)).toBe(recordingRecoveryMessage('es'));
  });

  it('keeps the write failure of a recording that already failed fatally', async () => {
    const root = await boot();
    await startRecording(root);
    harness.stopRecording = async () => {
      throw new Error(INTERNAL_ERROR_TEXT);
    };

    harness.recordingStarts[0].onFatalError?.(new Error(INTERNAL_ERROR_TEXT));
    // The failed stop reloads the list, then the write-failure cleanup reloads it again.
    await vi.waitFor(() => expect(harness.recoverableListLoads).toBe(3));
    await settle();

    expect(currentView(root)).toBe('practice');
    expect(practiceMessage(root)).toBe(uiFeedbackMessage('en', 'recording-write-failed'));
  });
});

describe('main.ts: a recording that cannot start for lack of storage (Failure visibility 1)', () => {
  it('shows the English storage copy on Practice and starts no recorder', async () => {
    stubLowStorage();
    const root = await boot();
    await openPractice(root);

    click(root, '[data-action="toggle-recording"]');
    click(root, '[data-action="confirm-start-recording"]');
    await vi.waitFor(() => expect(practiceMessage(root)).toBe(uiFeedbackMessage('en', 'recording-storage-low')));

    expect(harness.recordingStarts).toHaveLength(0);
  });

  it('uses the language the student switched to', async () => {
    stubLowStorage();
    const root = await boot();
    await chooseLanguage(root, 'es');
    await openPractice(root);

    click(root, '[data-action="toggle-recording"]');
    click(root, '[data-action="confirm-start-recording"]');

    await vi.waitFor(() => expect(practiceMessage(root)).toBe(uiFeedbackMessage('es', 'recording-storage-low')));
  });
});

describe('main.ts: the Settings wiring (Failure visibility 2, Localized interface contract 2)', () => {
  it('reverts the theme of the page when its save fails', async () => {
    const root = await boot();
    await openSettings(root);
    harness.failSettingsSaves = true;

    click(root, '[data-theme-option="dark"]');
    await vi.waitFor(() => expect(root.querySelector('.settings-message')?.textContent).toBe(uiFeedbackMessage('en', 'settings-theme-save-failed')));

    expect(root.querySelector<HTMLElement>('[data-view]')?.dataset.theme).toBe('light');
    expect(root.querySelector('[data-theme-option="light"]')?.getAttribute('aria-pressed')).toBe('true');
  });

  it('reverts the document language and the runtime copy language when the language save fails', async () => {
    stubLowStorage();
    const root = await boot();
    await openSettings(root);
    harness.failSettingsSaves = true;

    click(root, '[data-language-option="es"]');
    await vi.waitFor(() => expect(root.querySelector('.settings-message')?.textContent).toBe(uiFeedbackMessage('en', 'settings-language-save-failed')));
    expect(document.documentElement.lang).toBe('en');

    click(root, '[data-action="open-library"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('home'));
    await openPractice(root);
    click(root, '[data-action="toggle-recording"]');
    click(root, '[data-action="confirm-start-recording"]');

    await vi.waitFor(() => expect(practiceMessage(root)).toBe(uiFeedbackMessage('en', 'recording-storage-low')));
  });

  it('gives a saved calibration to the pitch monitor Practice listens with', async () => {
    harness.stored = storedSettings({ microphoneCalibrationCents: 5 });
    const root = await boot();
    await openSettings(root);

    const slider = root.querySelector<HTMLInputElement>('input[name="microphone-calibration"]');
    if (!slider) {
      throw new Error('no calibration slider');
    }
    slider.value = '-30';
    slider.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    click(root, '[data-action="open-library"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('home'));
    await openPractice(root);
    await vi.waitFor(() => expect(harness.monitors.some((monitor) => monitor.starts > 0)).toBe(true));

    expect(startedMonitor().offsets).toEqual([5, -30]);
  });

  // Redesign §5-2 and §5-1 R1-1: the note notation and the reference display are app settings kept across launches.
  it('opens with the stored note notation and reference display', async () => {
    harness.stored = storedSettings({ language: 'ko', noteNotation: 'korean', showReference: false });
    const root = await boot();
    await openSettings(root);

    expect(root.querySelector('[data-note-notation="korean"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(root.querySelector('[data-note-notation="both"]')?.getAttribute('aria-pressed')).toBe('false');

    click(root, '[data-action="open-library"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('home'));
    await openPractice(root);
    expect(root.querySelector('[data-action="toggle-reference-display"]')?.getAttribute('aria-checked')).toBe('false');
  });
});

describe('main.ts: the pitch pipeline Practice listens with (Redesign 2026-11 §9.4)', () => {
  /** The browser has AudioWorklet: an AudioWorkletNode and an audioWorklet on every AudioContext. */
  function stubAudioWorklet(): void {
    class AudioContextWithWorklet {}
    Object.defineProperty(AudioContextWithWorklet.prototype, 'audioWorklet', { configurable: true, get: () => ({}) });
    vi.stubGlobal('AudioWorkletNode', class {});
    vi.stubGlobal('AudioContext', AudioContextWithWorklet);
  }

  function startedPipelines(): string[] {
    return harness.monitors.filter((monitor) => monitor.starts > 0).map((monitor) => monitor.pipeline);
  }

  function microphoneGateTitle(root: HTMLElement): string | null | undefined {
    return root.querySelector('[data-microphone-gate]')?.querySelector('h2')?.textContent;
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    window.history.replaceState(null, '', '/');
  });

  it('starts the worklet pipeline by default and marks it on the page only once it runs', async () => {
    stubAudioWorklet();
    const root = await boot();
    expect(document.documentElement.dataset.pitchPipeline).toBeUndefined();

    await openPractice(root);

    await vi.waitFor(() => expect(document.documentElement.dataset.pitchPipeline).toBe('worklet'));
    expect(startedPipelines()).toEqual(['worklet']);
    expect(root.querySelector('[data-microphone-gate]')).toBeNull();
  });

  it('starts YIN and marks it when the browser has no AudioWorklet', async () => {
    const root = await boot();

    await openPractice(root);

    await vi.waitFor(() => expect(document.documentElement.dataset.pitchPipeline).toBe('yin'));
    expect(startedPipelines()).toEqual(['yin']);
    expect(root.querySelector('[data-microphone-gate]')).toBeNull();
  });

  it('starts YIN for ?pitchPipeline=yin even with AudioWorklet', async () => {
    stubAudioWorklet();
    window.history.replaceState(null, '', '/?pitchPipeline=yin');
    const root = await boot();

    await openPractice(root);

    await vi.waitFor(() => expect(document.documentElement.dataset.pitchPipeline).toBe('yin'));
    expect(startedPipelines()).toEqual(['yin']);
  });

  it.each(['?pitchPipeline=YIN', '?pitchPipeline=yin&pitchPipeline=yin', '?pitchPipeline=next'])(
    'keeps the worklet default for %s',
    async (search) => {
      stubAudioWorklet();
      window.history.replaceState(null, '', `/${search}`);
      const root = await boot();

      await openPractice(root);

      await vi.waitFor(() => expect(document.documentElement.dataset.pitchPipeline).toBe('worklet'));
      expect(startedPipelines()).toEqual(['worklet']);
    }
  );

  it('falls back to YIN without a microphone failure when the worklet cannot start', async () => {
    stubAudioWorklet();
    harness.workletStartFailure = 'unavailable';
    const root = await boot();

    await openPractice(root);

    await vi.waitFor(() => expect(document.documentElement.dataset.pitchPipeline).toBe('yin'));
    expect(startedPipelines()).toEqual(['worklet', 'yin']);
    await settle();
    expect(root.querySelector('[data-microphone-gate]')).toBeNull();
  });

  it('shows the microphone permission failure without a fallback when access is denied', async () => {
    stubAudioWorklet();
    harness.workletStartFailure = 'denied';
    const root = await boot();

    await openPractice(root);

    await vi.waitFor(() => expect(microphoneGateTitle(root)).toBe('Microphone access is required'));
    expect(startedPipelines()).toEqual(['worklet']);
    expect(document.documentElement.dataset.pitchPipeline).toBeUndefined();
  });

  it('gives a saved and a changed calibration to the YIN monitor a fallback starts', async () => {
    stubAudioWorklet();
    harness.workletStartFailure = 'unavailable';
    harness.stored = storedSettings({ microphoneCalibrationCents: 5 });
    const root = await boot();
    await openSettings(root);
    const slider = root.querySelector<HTMLInputElement>('input[name="microphone-calibration"]');
    if (!slider) {
      throw new Error('no calibration slider');
    }
    slider.value = '-30';
    slider.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    click(root, '[data-action="open-library"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('home'));

    await openPractice(root);

    await vi.waitFor(() => expect(document.documentElement.dataset.pitchPipeline).toBe('yin'));
    const yin = harness.monitors.find((monitor) => monitor.pipeline === 'yin');
    expect(yin?.offsets).toEqual([5, -30]);
  });
});

describe('main.ts: a saved recording opened from Settings (truthfulness 6)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('shows the tapped recording in its result view through the wiring main.ts passes to the app', async () => {
    // jsdom's Blob does not survive fake-indexeddb's structured clone; Node's does.
    vi.stubGlobal('Blob', NodeBlob);
    const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:bootstrap-saved');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    harness.finals = ['saved-1'];
    const root = await boot();
    await openSettings(root);
    await vi.waitFor(() => expect(root.querySelector('[data-action="open-saved-recording"][data-recording-id="saved-1"]')).not.toBeNull());

    click(root, '[data-action="open-saved-recording"][data-recording-id="saved-1"]');

    await vi.waitFor(() => expect(currentView(root)).toBe('result-audio'));
    expect(root.querySelector('[data-local-media]')?.getAttribute('src')).toBe('blob:bootstrap-saved');
    await expect((createObjectURL.mock.calls[0][0] as Blob).text()).resolves.toBe('saved saved-1');
  });
});

describe('main.ts: one target per frame for Practice, the overlay and the stored take (Target-note feedback 1, 2)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('judges a song frame against its reference note in Practice, on the overlay and in the stored recording', async () => {
    // jsdom's Blob does not survive fake-indexeddb's structured clone; Node's does.
    vi.stubGlobal('Blob', NodeBlob);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:bootstrap-take');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    harness.realisticRecording = true;
    harness.templates = [warmupTemplate(), songTemplate()];
    const root = await boot();
    click(root, '[data-action="open-template"][data-template-id="s1"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('practice'));
    await vi.waitFor(() => expect(startedMonitor().onPitch).not.toBeNull());
    // The record mode is on and the song plays: its pass is a take (redesign §6 "R3-1 개정: 녹음 모드").
    click(root, '[data-action="toggle-recording"]');
    click(root, '[data-action="confirm-start-recording"]');
    await vi.waitFor(() => expect(root.querySelector<HTMLElement>('[data-action="toggle-recording"]')?.dataset.recordingState).toBe('on'));
    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.disabled).toBe(false));
    click(root, '[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(root.querySelector<HTMLElement>('[data-action="toggle-recording"]')?.dataset.recordingState).toBe('take-recording'));
    await settle();
    const recordingOptions = harness.recordingStarts[0];
    const report = startedMonitor().onPitch;
    const resolvedBefore = harness.frameTargetCalls;

    report?.({ timestampMs: 1_000, frequencyHz: 452.4, note: 'A4', cents: 48, confidence: 0.9, voiced: true });

    expect(harness.frameTargetCalls - resolvedBefore).toBe(1);
    // Practice names the same target at once and gives its verdict after a stable 0.25 s (redesign §5-3
    // R1-2); the overlay keeps judging each frame.
    expect(root.querySelector('[data-live-status]')?.textContent).toBe('Target A4');
    const overlayTexts: string[] = [];
    const context = {
      fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: 'left',
      fillRect: () => undefined, beginPath: () => undefined, moveTo: () => undefined, lineTo: () => undefined,
      stroke: () => undefined, arc: () => undefined, fill: () => undefined,
      fillText: (text: string) => {
        overlayTexts.push(text);
      }
    };
    recordingOptions.drawPitchOverlay?.(context as unknown as CanvasRenderingContext2D, 640, 360);
    expect(overlayTexts).toContain('Target A4 · high');

    harness.songPassEnds.at(-1)?.();
    await takeSheetShown(root);

    const stored = await (recordingOptions.sink as LocalPracticeStore).getRecording(recordingOptions.recordingId);
    expect(stored?.pitchSamples).toEqual([expect.objectContaining({ note: 'A4', cents: 48, target: { midi: 69, kind: 'manual' } })]);
  });

  function songAudio() {
    if (harness.audioEngines.length !== 1) {
      throw new Error(`expected one song audio engine, found ${harness.audioEngines.length}`);
    }
    return harness.audioEngines[0];
  }

  function voicedFrame(timestampMs: number, note: string): DetectedPitch {
    return { timestampMs, frequencyHz: 440, note, cents: 0, confidence: 0.9, voiced: true };
  }

  /** Reports a note every 50 ms for 0.25 s, so Practice has a stable verdict (redesign §5-3 R1-2). */
  function reportHeld(report: (pitch: DetectedPitch) => void, fromMs: number, note: string): void {
    for (let offsetMs = 0; offsetMs <= 250; offsetMs += 50) {
      report(voicedFrame(fromMs + offsetMs, note));
    }
  }

  async function openSong(root: HTMLElement): Promise<(pitch: DetectedPitch) => void> {
    click(root, '[data-action="open-template"][data-template-id="s1"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('practice'));
    await vi.waitFor(() => expect(startedMonitor().onPitch).not.toBeNull());
    const report = startedMonitor().onPitch;
    if (!report) {
      throw new Error('the pitch monitor was started without a frame callback');
    }
    return report;
  }

  it('follows the song source position from one reference note to the next', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate({
      referencePitches: [{ timeSec: 0, midi: 69, origin: 'manual' }, { timeSec: 1, midi: 71, origin: 'manual' }]
    })];
    const root = await boot();
    const report = await openSong(root);

    songAudio().playbackPositionSec = 0.2;
    reportHeld(report, 5_000, 'A4');
    expect(root.querySelector('[data-live-status]')?.textContent).toBe('Target A4 · on pitch');

    songAudio().playbackPositionSec = 1.5;
    report(voicedFrame(5_300, 'A4'));
    // A new target clears the verdict at once.
    expect(root.querySelector('[data-live-status]')?.textContent).toBe('Target B4');
    reportHeld(report, 5_350, 'A4');
    expect(root.querySelector('[data-live-status]')?.textContent).toBe('Target B4 · other note');

    songAudio().playbackPositionSec = null;
    report(voicedFrame(5_650, 'A4'));
    // Without a target Practice shows the note and no status.
    expect(root.querySelector('[data-live-note]')?.textContent).toBe('A4');
    expect(root.querySelector('[data-live-status]')?.textContent).toBe('');
  });

  // Redesign §5-1 R1-1: the upcoming reference blocks move at the tempo the session plays at, told at each pass start.
  it('draws the upcoming reference at the tempo the song session plays at', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate({
      tempoRate: 0.5,
      referencePitches: [{ timeSec: 0, midi: 69, origin: 'manual' }, { timeSec: 1, midi: 71, origin: 'manual' }]
    })];
    const root = await boot();
    const report = await openSong(root);
    click(root, '[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(root.querySelector('[data-action="toggle-playback"]')?.getAttribute('data-playback-state')).toBe('playing'));

    songAudio().playbackPositionSec = 0.2;
    report(voicedFrame(6_000, 'A4'));

    const now = Number(root.querySelector('[data-lane-now]')?.getAttribute('x1'));
    const plotRight = Number(root.querySelector('[data-pitch-axis] [data-pitch-semitone-tick]')?.getAttribute('x2'));
    const first = root.querySelector('[data-reference-blocks] [data-reference-block]');
    expect(first?.getAttribute('data-midi')).toBe('69');
    // A4 holds 0.8 s of source after the now line; the lane shows 3 s, which is 1.5 s of source at half speed.
    expect(Number(first?.getAttribute('width'))).toBeCloseTo((plotRight - now) * 0.8 / 1.5, 1);
  });

  it('judges against the key the song plays now while a different key is queued for the next pass', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate({ semitoneShift: 2 })];
    const root = await boot();
    const report = await openSong(root);
    click(root, '[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(root.querySelector('[data-action="toggle-playback"]')?.getAttribute('data-playback-state')).toBe('playing'));
    click(root, '[data-action="shift-up"]');
    await settle();

    songAudio().playbackPositionSec = 0.2;
    reportHeld(report, 6_000, 'B4');

    // Active +2 on A4 is B4; the queued +3 (C5) applies only from the next pass.
    expect(root.querySelector('[data-live-status]')?.textContent).toBe('Target B4 · on pitch');
  });
});

describe('main.ts: the practice range fine-tune (Practice range fine-tune 3, 4, 5)', () => {
  const RANGE = { startSec: 10, endSec: 20, sourceDurationSec: 30 };

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function openSongPractice(root: HTMLElement): Promise<void> {
    click(root, '[data-action="open-template"][data-template-id="s1"]');
    await vi.waitFor(() => expect(root.querySelector('[data-action="range-end-earlier"]')).not.toBeNull());
  }

  async function goHome(root: HTMLElement): Promise<void> {
    click(root, '[data-action="open-library"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('home'));
  }

  function shownRange(root: HTMLElement): [string | null | undefined, string | null | undefined] {
    return [root.querySelector('[data-practice-range-start]')?.textContent, root.querySelector('[data-practice-range-end]')?.textContent];
  }

  it('saves a moved range to the local store, shows it on the Home resume card and again in Practice', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate({ segment: RANGE })];
    const root = await boot();
    await openSongPractice(root);

    click(root, '[data-action="range-end-earlier"]');
    await settle();
    await goHome(root);

    expect(root.querySelector('[data-resume-card] [data-resume-range]')?.textContent).toBe('0:10.0–0:19.9');
    expect((await harness.realStore?.getTemplate('s1'))?.segment).toEqual({ startSec: 10, endSec: 19.9, sourceDurationSec: 30 });
    await openSongPractice(root);
    expect(shownRange(root)).toEqual(['00:10.0', '00:19.9']);
  });

  it('starts a stopped song on the moved range right away, even before its save finished', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate({ segment: RANGE })];
    let release: () => void = () => undefined;
    harness.segmentSaveGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const root = await boot();
    await openSongPractice(root);

    click(root, '[data-action="range-start-later"]');

    await vi.waitFor(() => expect(harness.playedSegments).toHaveLength(1));
    expect(harness.playedSegments[0]).toEqual({ startSec: 10.1, endSec: 20, sourceDurationSec: 30 });
    expect(harness.playedStartSecs).toEqual([10.1]);
    await vi.waitFor(() => expect(root.querySelector<HTMLElement>('[data-action="toggle-playback"]')?.dataset.playbackState).toBe('playing'));
    release();
  });

  it('plays a moved end from five seconds before it, and the next pass from A', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate({ segment: RANGE, loopCount: 2 })];
    const root = await boot();
    await openSongPractice(root);

    click(root, '[data-action="range-end-earlier"]');

    await vi.waitFor(() => expect(harness.playedSegments).toHaveLength(1));
    expect(harness.playedStartSecs[0]).toBeCloseTo(14.9, 6);
    harness.songPassEnds.at(-1)?.();
    await vi.waitFor(() => expect(harness.playedSegments).toHaveLength(2));
    expect(harness.playedStartSecs[1]).toBeUndefined();
    expect(harness.playedSegments[1]).toEqual({ startSec: 10, endSec: 19.9, sourceDurationSec: 30 });
  });

  it('reverts the shown range and says the range was not saved when the store rejects it, without moving the playing pass back', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate({ segment: RANGE, loopCount: 2 })];
    harness.failSegmentSaves = true;
    const root = await boot();
    await openSongPractice(root);

    click(root, '[data-action="range-end-earlier"]');

    await vi.waitFor(() => expect(root.querySelector('[data-practice-range-message]')?.textContent).toBe(uiFeedbackMessage('en', 'practice-range-save-failed')));
    expect(shownRange(root)).toEqual(['00:10.0', '00:20.0']);
    expect(root.textContent).not.toContain(INTERNAL_ERROR_TEXT);
    // The pass the move started goes on; the revert does not play it again, and the next pass takes the stored range.
    expect(harness.playedSegments).toEqual([{ startSec: 10, endSec: 19.9, sourceDurationSec: 30 }]);
    harness.songPassEnds.at(-1)?.();
    await vi.waitFor(() => expect(harness.playedSegments).toHaveLength(2));
    expect(harness.playedSegments[1]).toEqual(RANGE);
  });

  it('opens Practice again on the moved range when the student opens the song from Home while the save is pending', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate({ segment: RANGE })];
    let release: () => void = () => undefined;
    harness.segmentSaveGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const root = await boot();
    await openSongPractice(root);
    click(root, '[data-action="range-end-earlier"]');
    await goHome(root);

    click(root, '[data-action="open-template"][data-template-id="s1"]');
    await settle();
    expect(currentView(root)).toBe('home');
    release();

    await vi.waitFor(() => expect(root.querySelector('[data-action="range-end-earlier"]')).not.toBeNull());
    expect(shownRange(root)).toEqual(['00:10.0', '00:19.9']);
  });

  it('keeps the moved range through two repeat saves while its range save is pending', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate({ segment: RANGE })];
    let release: () => void = () => undefined;
    harness.segmentSaveGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const root = await boot();
    await openSongPractice(root);
    click(root, '[data-action="range-end-earlier"]');

    await pickLoopCount(root, 2);
    await settle();
    await pickLoopCount(root, 3);
    await settle();

    await vi.waitFor(() => expect(harness.playedSegments).toHaveLength(1));
    expect(harness.playedSegments[0]).toEqual({ startSec: 10, endSec: 19.9, sourceDurationSec: 30 });
    harness.songPassEnds.at(-1)?.();
    await vi.waitFor(() => expect(harness.playedSegments).toHaveLength(2));
    expect(harness.playedSegments[1]).toEqual({ startSec: 10, endSec: 19.9, sourceDurationSec: 30 });
    expect(shownRange(root)).toEqual(['00:10.0', '00:19.9']);
    release();
  });

  it('reopens on the stored range, without an open failure, when the range save the open waits for fails', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate({ segment: RANGE })];
    harness.failSegmentSaves = true;
    let release: () => void = () => undefined;
    harness.segmentSaveGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const root = await boot();
    await openSongPractice(root);
    click(root, '[data-action="range-end-earlier"]');
    await goHome(root);

    click(root, '[data-action="open-template"][data-template-id="s1"]');
    await settle();
    expect(currentView(root)).toBe('home');
    release();

    await vi.waitFor(() => expect(root.querySelector('[data-action="range-end-earlier"]')).not.toBeNull());
    expect(shownRange(root)).toEqual(['00:10.0', '00:20.0']);
    expect(root.querySelector('[data-practice-range-message]')?.textContent).toBe('');
    expect(root.textContent).not.toContain(uiFeedbackMessage('en', 'template-open-failed'));
  });

  it('judges frames just before and just after a reference event at its absolute time after a start move', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate({
      segment: { startSec: 0.5, endSec: 3, sourceDurationSec: 30 },
      referencePitches: [{ timeSec: 0, midi: 69, origin: 'manual' }, { timeSec: 1, midi: 71, origin: 'manual' }]
    })];
    const root = await boot();
    await openSongPractice(root);
    await vi.waitFor(() => expect(startedMonitor().onPitch).not.toBeNull());
    click(root, '[data-action="range-start-later"]');
    await settle();
    const report = startedMonitor().onPitch;

    // Each position is held for 0.25 s of frames, so Practice has a verdict (redesign §5-3 R1-2).
    const reportHeld = (fromMs: number, frequencyHz: number, note: string) => {
      for (let offsetMs = 0; offsetMs <= 250; offsetMs += 50) {
        report?.({ timestampMs: fromMs + offsetMs, frequencyHz, note, cents: 0, confidence: 0.9, voiced: true });
      }
    };

    harness.audioEngines[0].playbackPositionSec = 1.05;
    reportHeld(9_000, 494, 'B4');
    expect(root.querySelector('[data-live-status]')?.textContent).toBe('Target B4 · on pitch');
    harness.audioEngines[0].playbackPositionSec = 0.95;
    reportHeld(9_300, 440, 'A4');
    expect(root.querySelector('[data-live-status]')?.textContent).toBe('Target A4 · on pitch');
  });

  it('keeps reference notes at their absolute source times after a move', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate({
      segment: { startSec: 0.5, endSec: 3, sourceDurationSec: 30 },
      referencePitches: [{ timeSec: 0, midi: 69, origin: 'manual' }, { timeSec: 1, midi: 71, origin: 'manual' }]
    })];
    const root = await boot();
    await openSongPractice(root);
    await vi.waitFor(() => expect(startedMonitor().onPitch).not.toBeNull());
    const report = startedMonitor().onPitch;

    click(root, '[data-action="range-start-later"]');
    await settle();
    // Each position is held for 0.25 s of frames, so Practice has a verdict (redesign §5-3 R1-2).
    const reportHeld = (onPitch: typeof report, fromMs: number, frequencyHz: number, note: string) => {
      for (let offsetMs = 0; offsetMs <= 250; offsetMs += 50) {
        onPitch?.({ timestampMs: fromMs + offsetMs, frequencyHz, note, cents: 0, confidence: 0.9, voiced: true });
      }
    };
    harness.audioEngines[0].playbackPositionSec = 1.5;
    reportHeld(report, 7_000, 494, 'B4');

    expect(root.querySelector('[data-live-status]')?.textContent).toBe('Target B4 · on pitch');
    await goHome(root);
    await openSongPractice(root);
    await vi.waitFor(() => expect(startedMonitor().onPitch).not.toBeNull());
    harness.audioEngines[0].playbackPositionSec = 0.7;
    reportHeld(startedMonitor().onPitch, 8_000, 440, 'A4');
    expect(root.querySelector('[data-live-status]')?.textContent).toBe('Target A4 · on pitch');
  });
});

// Redesign 2026-11 §5-5 "R1-3 구현 기준": main.ts reads the last practice song at startup for the resume row on
// Home, the wiring stores every song opened in Practice as it, a deletion clears it with the song, and the key
// and tempo chosen in Practice are saved to the song.
describe('main.ts: the last practice song and the key and tempo saved to the song (redesign §5-5 R1-3)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function openSong(root: HTMLElement): Promise<void> {
    click(root, '[data-action="open-template"][data-template-id="s1"]');
    await vi.waitFor(() => expect(root.querySelector('[data-action="range-end-earlier"]')).not.toBeNull());
  }

  // Practice goes back to the tab it was opened from; a warm-up opened in My songs then goes on to Home.
  async function goHome(root: HTMLElement): Promise<void> {
    click(root, '[data-action="open-library"]');
    await vi.waitFor(() => expect(['home', 'my-songs']).toContain(currentView(root)));
    if (currentView(root) === 'my-songs') {
      click(root, '[data-action="open-home"]');
    }
    await vi.waitFor(() => expect(currentView(root)).toBe('home'));
  }

  /** The text of the element the selector names; a missing element fails the test. */
  function textOf(root: HTMLElement, selector: string): string {
    const element = root.querySelector(selector);
    if (!element) {
      throw new Error(`nothing matches ${selector}`);
    }
    return element.textContent ?? '';
  }

  function storedLastPractice(): Promise<string | null> {
    if (!harness.realStore) {
      throw new Error('main.ts opened no store');
    }
    return harness.realStore.getLastPracticeTemplateId();
  }

  it('stores a song opened in Practice as the last practice song and shows it on the resume row on Home', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate()];
    const root = await boot();
    expect(root.querySelector('[data-action="resume-practice"]')).toBeNull();

    await openSong(root);
    await vi.waitFor(async () => expect(await storedLastPractice()).toBe('s1'));
    await goHome(root);

    const resume = root.querySelector<HTMLElement>('[data-action="resume-practice"]');
    expect(resume?.dataset.resumeTemplateId).toBe('s1');
    expect(root.querySelector('[data-resume-card] [data-resume-name]')?.textContent).toBe('Chorus');
  });

  it('stores no warm-up as the last practice song', async () => {
    const root = await boot();

    await openPractice(root);
    await settle();

    expect(await storedLastPractice()).toBeNull();
    await goHome(root);
    expect(root.querySelector('[data-action="resume-practice"]')).toBeNull();
  });

  it('opens the stored last practice song from the resume row after a restart, with its saved key', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate({ semitoneShift: -2 })];
    harness.lastPractice = 's1';
    const root = await boot();

    click(root, '[data-action="resume-practice"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('practice'));
    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.disabled).toBe(false));
    click(root, '[data-action="toggle-playback"]');

    await vi.waitFor(() => expect(harness.playedKeys).toHaveLength(1));
    expect(harness.playedKeys[0]).toMatchObject({ semitoneShift: -2 });
  });

  it('clears the last practice song with its deletion, on Home and in the store', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate()];
    harness.lastPractice = 's1';
    const root = await boot();
    expect(root.querySelector('[data-action="resume-practice"]')).not.toBeNull();

    click(root, '[data-action="open-my-songs"]');
    click(root, '[data-song-row="s1"] [data-action="toggle-song-row"]');
    click(root, '[data-action="request-delete-template"][data-template-id="s1"]');
    click(root, '[data-action="confirm-delete-template"]');

    await vi.waitFor(() => expect(root.querySelector('[data-song-row="s1"]')).toBeNull());
    await vi.waitFor(async () => expect(await storedLastPractice()).toBeNull());
    click(root, '[data-action="open-home"]');
    expect(root.querySelector('[data-action="resume-practice"]')).toBeNull();
    expect(root.querySelector('[data-template-id="s1"]')).toBeNull();
  });

  it('opens Home with the read failure in place of the resume row when the last practice song cannot be read (w8)', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate()];
    harness.failLastPracticeRead = true;
    const root = await boot();

    expect(currentView(root)).toBe('home');
    expect(textOf(root, '[data-resume-read-failure]')).toBe(uiFeedbackMessage('en', 'last-practice-read-failed'));
    expect(root.querySelector('[data-action="resume-practice"]')).toBeNull();
    expect(root.textContent).not.toContain(INTERNAL_ERROR_TEXT);
    expect(root.querySelector('[data-template-id="s1"]')).not.toBeNull();
  });

  it('says on the practice failure line that the last practice song was not stored', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate()];
    harness.failLastPracticeWrite = true;
    const root = await boot();

    await openSong(root);

    await vi.waitFor(() => expect(textOf(root, '[data-practice-failure]')).toBe(uiFeedbackMessage('en', 'last-practice-save-failed')));
    expect(root.textContent).not.toContain(INTERNAL_ERROR_TEXT);
  });

  it('saves the key and tempo chosen in Practice to the song and starts the reopened song with them', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate({ semitoneShift: 0, tempoRate: 1 })];
    const root = await boot();
    await openSong(root);

    click(root, '[data-action="shift-up"]');
    click(root, '[data-action="tempo-down"]');
    await settle();
    await goHome(root);
    expect(await harness.realStore?.getTemplate('s1')).toMatchObject({ semitoneShift: 1, tempoRate: 0.95 });
    await openSong(root);
    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.disabled).toBe(false));
    click(root, '[data-action="toggle-playback"]');

    await vi.waitFor(() => expect(harness.playedKeys).toHaveLength(1));
    expect(harness.playedKeys[0]).toEqual({ semitoneShift: 1, tempoRate: 0.95 });
  });

  it('reverts a key whose save fails and says so on the practice failure line', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate({ semitoneShift: 0 })];
    harness.failPlaybackSaves = true;
    const root = await boot();
    await openSong(root);

    click(root, '[data-action="shift-up"]');

    await vi.waitFor(() => expect(textOf(root, '[data-practice-failure]')).toBe(uiFeedbackMessage('en', 'key-save-failed')));
    expect(root.querySelector('[data-practice-key]')?.textContent).toBe('Original key');
    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.disabled).toBe(false));
    click(root, '[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(harness.playedKeys).toHaveLength(1));
    expect(harness.playedKeys[0]).toMatchObject({ semitoneShift: 0 });
  });

  // Redesign §4 R1-6 남은 결함: the repeat save succeeded, only the list reload after it failed — the value stays, the
  // session plays it, and no save failure is said (the key and tempo already follow this rule).
  it('keeps a saved repeat count whose list reload failed and plays it, with a stale-list notice instead of a save failure', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate({ loopCount: 2, restSeconds: 0 })];
    const root = await boot();
    await openSong(root);
    harness.failTemplateLists = true;

    await pickLoopCount(root, 1);

    expect(root.querySelector('[data-practice-loop-count]')?.textContent).toBe('1 repetition');
    expect(textOf(root, '.practice-stage')).toBe('Rep 1/1');
    expect(textOf(root, '[data-practice-failure]')).toBe(uiFeedbackMessage('en', 'repeat-settings-list-stale'));
    expect(root.textContent).not.toContain(uiFeedbackMessage('en', 'repeat-settings-save-failed'));
    expect(root.textContent).not.toContain(INTERNAL_ERROR_TEXT);
    expect(await harness.realStore?.getTemplate('s1')).toMatchObject({ loopCount: 1, restSeconds: 0 });
    // The session plays the saved count: one pass, then the run completes.
    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.disabled).toBe(false));
    click(root, '[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(harness.songPassEnds).toHaveLength(1));
    harness.songPassEnds[0]();
    await vi.waitFor(() => expect(practiceMessage(root)).toBe(practiceRuntimeMessage('en', 'complete')));
    expect(harness.songPassEnds).toHaveLength(1);
  });

  it('reverts a repeat count whose save itself failed and says it was not saved', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate({ loopCount: 2, restSeconds: 0 })];
    const root = await boot();
    await openSong(root);
    harness.failRepeatSaves = true;

    await pickLoopCount(root, 1);

    expect(root.querySelector('[data-practice-loop-count]')?.textContent).toBe('2 repetitions');
    expect(textOf(root, '.practice-stage')).toBe('Rep 1/2');
    expect(practiceMessage(root)).toBe(uiFeedbackMessage('en', 'repeat-settings-save-failed'));
    expect(textOf(root, '[data-practice-failure]')).toBe('');
    expect(root.textContent).not.toContain(INTERNAL_ERROR_TEXT);
    expect(await harness.realStore?.getTemplate('s1')).toMatchObject({ loopCount: 2 });
  });

  // Redesign §4 R1-6 이어서 연습 복원: the resume card opens the song with its stored range, key and tempo.
  it('starts a song resumed from the Home card after a restart with its saved range, key and tempo', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate({ semitoneShift: 0, tempoRate: 1 })];
    const root = await boot();
    await openSong(root);
    click(root, '[data-action="shift-up"]');
    click(root, '[data-action="shift-up"]');
    click(root, '[data-action="tempo-down"]');
    click(root, '[data-action="range-end-earlier"]');
    click(root, '[data-action="tempo-down"]');
    await settle();
    await goHome(root);
    await vi.waitFor(async () => expect(await harness.realStore?.getTemplate('s1')).toMatchObject({ semitoneShift: 2, tempoRate: 0.9 }));

    // A restart: a new boot over the same stored song and last practice song.
    const stored = await harness.realStore?.getTemplate('s1');
    if (!stored) {
      throw new Error('the song was not stored');
    }
    harness.templates = [warmupTemplate(), stored];
    harness.lastPractice = 's1';
    harness.playedKeys = [];
    harness.playedSegments = [];
    const restarted = await boot();
    click(restarted, '[data-action="resume-practice"]');
    await vi.waitFor(() => expect(currentView(restarted)).toBe('practice'));
    expect(textOf(restarted, '[data-practice-key]')).toBe('+2 semitones');
    expect(textOf(restarted, '[data-practice-tempo]')).toBe('90%');
    await vi.waitFor(() => expect(restarted.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.disabled).toBe(false));
    click(restarted, '[data-action="toggle-playback"]');

    await vi.waitFor(() => expect(harness.playedKeys).toHaveLength(1));
    expect(harness.playedKeys[0]).toEqual({ semitoneShift: 2, tempoRate: 0.9 });
    expect(harness.playedSegments[0]).toEqual(stored.segment);
    expect(stored.segment).toMatchObject({ startSec: 0, endSec: 29.9 });
  });

  it('sets the range start with A at the play position the song engine reports and saves it to the song', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate()];
    const root = await boot();
    await openSong(root);
    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.disabled).toBe(false));
    click(root, '[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.dataset.playbackState).toBe('playing'));

    harness.audioEngines[0].playbackPositionSec = 4.26;
    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="tap-range-start"]')?.disabled).toBe(false));
    click(root, '[data-action="tap-range-start"]');

    await vi.waitFor(async () => expect((await harness.realStore?.getTemplate('s1'))?.segment).toEqual({ startSec: 4.3, endSec: 30, sourceDurationSec: 30 }));
    expect(textOf(root, '[data-action="tap-range-start"]')).toBe('A 0:04.3');
  });
});

describe('main.ts: Practice playback in the background (Playback lifecycle 13)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function setVisibility(state: DocumentVisibilityState): void {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
    document.dispatchEvent(new Event('visibilitychange'));
  }

  function transportState(root: HTMLElement): string | undefined {
    return root.querySelector<HTMLElement>('[data-action="toggle-playback"]')?.dataset.playbackState;
  }

  async function playSong(root: HTMLElement): Promise<void> {
    click(root, '[data-action="open-template"][data-template-id="s1"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('practice'));
    click(root, '[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(transportState(root)).toBe('playing'));
    await settle();
  }

  it('pauses a playing song with the background message and stays paused when the app returns', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate({ loopCount: 3, restSeconds: 2 })];
    const root = await boot();
    await playSong(root);

    setVisibility('hidden');
    await settle();

    expect(transportState(root)).toBe('paused');
    expect(practiceMessage(root)).toBe(practiceRuntimeMessage('en', 'backgrounded'));
    setVisibility('visible');
    await settle();
    expect(transportState(root)).toBe('paused');
    expect(practiceMessage(root)).toBe(practiceRuntimeMessage('en', 'backgrounded'));
    expect(harness.playedSegments).toHaveLength(1);
    expect(harness.warmupBackgroundStops).toBe(0);
  });

  it('writes the background message in the language the student switched to after start', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate({ loopCount: 3, restSeconds: 2 })];
    const root = await boot();
    await chooseLanguage(root, 'ja');
    await playSong(root);

    setVisibility('hidden');
    await settle();

    expect(practiceMessage(root)).toBe(practiceRuntimeMessage('ja', 'backgrounded'));
  });

  it('stops the current warm-up for the background', async () => {
    const root = await boot();
    await openPractice(root);
    click(root, '[data-action="toggle-playback"]');
    await settle();

    setVisibility('hidden');
    await settle();

    expect(harness.warmupBackgroundStops).toBe(1);
    expect(practiceMessage(root)).not.toBe(playbackFailureMessage('en', 'unknown'));
  });

  it('stops the song and the warm-up and shows the playback failure message when the background pause fails', async () => {
    harness.failWarmupBackgroundStop = true;
    const root = await boot();
    await openPractice(root);
    click(root, '[data-action="toggle-playback"]');
    await settle();
    const stopsBeforeHidden = harness.warmupStops;

    setVisibility('hidden');
    await settle();

    expect(harness.warmupBackgroundStops).toBe(1);
    expect(harness.warmupStops).toBe(stopsBeforeHidden + 1);
    expect(practiceMessage(root)).toBe(playbackFailureMessage('en', 'unknown'));
    expect(root.querySelector('[data-action="toggle-playback"]')?.textContent).toBe('Play reference');
    expect(practiceMessage(root)).not.toContain(INTERNAL_ERROR_TEXT);
  });

  it('stops a song whose background pause fails, returns it to Play at the first pass with the failure message, and keeps the pitch monitor', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate({ loopCount: 3, restSeconds: 0 })];
    harness.failSongPause = true;
    const root = await boot();
    await playSong(root);
    await vi.waitFor(() => expect(startedMonitor().onPitch).not.toBeNull());
    harness.songPassEnds.at(-1)?.();
    await vi.waitFor(() => expect(root.querySelector('.practice-stage')?.textContent).toBe('Rep 2/3'));
    const songStopsBeforeHidden = harness.songStops;
    const monitorStopsBeforeHidden = startedMonitor().stops;

    setVisibility('hidden');
    await settle();

    expect(harness.songStops).toBe(songStopsBeforeHidden + 1);
    expect(transportState(root)).toBe('idle');
    expect(root.querySelector('[data-action="toggle-playback"]')?.textContent).toBe('Play');
    expect(root.querySelector('.practice-stage')?.textContent).toBe('Rep 1/3');
    expect(practiceMessage(root)).toBe(playbackFailureMessage('en', 'unknown'));
    expect(startedMonitor().stops).toBe(monitorStopsBeforeHidden);
  });

  // Redesign §5-1 S4a (amended 2026-11-09): the stop stays in Practice, so the replay plays the waiting key and tempo.
  it('replays the key and tempo waiting for the next pass after a failed background pause stopped the song', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate({ loopCount: 3, restSeconds: 0 })];
    harness.failSongPause = true;
    const root = await boot();
    await playSong(root);
    click(root, '[data-action="open-practice-settings"]');
    click(root, '[data-action="shift-up"]');
    click(root, '[data-action="tempo-down"]');
    click(root, '[data-sheet-layer="practice-settings"] .sheet-backdrop');

    setVisibility('hidden');
    await settle();
    expect(transportState(root)).toBe('idle');
    expect(practiceMessage(root)).toBe(playbackFailureMessage('en', 'unknown'));

    setVisibility('visible');
    click(root, '[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(harness.playedKeys).toHaveLength(2));
    expect(harness.playedKeys[0]).toEqual({ semitoneShift: 0, tempoRate: 1 });
    expect(harness.playedKeys[1]).toEqual({ semitoneShift: 1, tempoRate: 0.95 });
  });

  // Redesign §5-1 S4a (amended 2026-11-09): while stopped the status line keeps no progress notice and the lane no rest.
  it('clears the rest message and the rest display when a microphone failure stops the song during its rest', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate({ loopCount: 3, restSeconds: 2 })];
    const root = await boot();
    await playSong(root);
    await vi.waitFor(() => expect(startedMonitor().onFailure).not.toBeNull());
    harness.songPassEnds.at(-1)?.();
    await vi.waitFor(() => expect(practiceMessage(root)).toBe(practiceRuntimeMessage('en', 'rest', { nextPass: 2 })));
    expect(root.querySelector<HTMLElement>('[data-rest-countdown]')?.hidden).toBe(false);

    startedMonitor().onFailure?.(new Error('track ended'));
    await settle();

    expect(transportState(root)).toBe('idle');
    expect(root.querySelector('[data-microphone-gate]')).not.toBeNull();
    expect(practiceMessage(root)).toBe('');
    expect(root.querySelector<HTMLElement>('[data-rest-countdown]')?.hidden).toBe(true);
  });

  // Redesign §4 R1-6 남은 결함: a song a microphone failure stopped in Practice shows a repeat change at once, never
  // below the pass it reached; the next Play starts a new run at the first pass.
  it('shows a repeat count changed after a microphone failure stopped the song at once, at the pass it reached', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate({ loopCount: 3, restSeconds: 0 })];
    const root = await boot();
    await playSong(root);
    await vi.waitFor(() => expect(startedMonitor().onFailure).not.toBeNull());
    harness.songPassEnds.at(-1)?.();
    await vi.waitFor(() => expect(root.querySelector('.practice-stage')?.textContent).toBe('Rep 2/3'));

    startedMonitor().onFailure?.(new Error('track ended'));
    await settle();
    expect(transportState(root)).toBe('idle');
    await pickLoopCount(root, 1);
    await vi.waitFor(() => expect(root.querySelector('.practice-stage')?.textContent).toBe('Rep 2/2'));
    await settle();
    await pickLoopCount(root, 5);
    await vi.waitFor(() => expect(root.querySelector('.practice-stage')?.textContent).toBe('Rep 2/5'));
  });

  it('shows a repeat count changed while the song is paused at once', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate({ loopCount: 3, restSeconds: 0 })];
    const root = await boot();
    await playSong(root);
    harness.songPassEnds.at(-1)?.();
    await vi.waitFor(() => expect(root.querySelector('.practice-stage')?.textContent).toBe('Rep 2/3'));
    click(root, '[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(transportState(root)).toBe('paused'));

    await pickLoopCount(root, 6);

    await vi.waitFor(() => expect(root.querySelector('.practice-stage')?.textContent).toBe('Rep 2/6'));
  });

  it('clears the paused message when a microphone failure stops a paused song', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate({ loopCount: 3, restSeconds: 0 })];
    const root = await boot();
    await playSong(root);
    await vi.waitFor(() => expect(startedMonitor().onFailure).not.toBeNull());
    click(root, '[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(transportState(root)).toBe('paused'));
    expect(practiceMessage(root)).toBe(practiceRuntimeMessage('en', 'paused'));

    startedMonitor().onFailure?.(new Error('track ended'));
    await settle();

    expect(transportState(root)).toBe('idle');
    expect(root.querySelector('[data-microphone-gate]')).not.toBeNull();
    expect(practiceMessage(root)).toBe('');
  });

  it('changes nothing on Home before any template is opened', async () => {
    const root = await boot();

    setVisibility('hidden');
    await settle();

    expect(currentView(root)).toBe('home');
    expect(harness.warmupBackgroundStops).toBe(0);
    expect(harness.warmupStops).toBe(0);
    expect(root.querySelector('.practice-message')).toBeNull();
  });
});

describe('main.ts: the Android ads wiring (Native app ads 1-11)', () => {
  beforeEach(() => {
    adsHarness.created = [];
    adsHarness.calls = [];
    adsHarness.disposeGate = null;
    adsHarness.onDispose = null;
    adsHarness.clearGate = null;
    adsHarness.realController = false;
    document.documentElement.style.removeProperty('--native-ad-inset');
    document.documentElement.removeAttribute('data-native-ad-visible');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function stubBridge(platform: string): void {
    vi.stubGlobal('Capacitor', { isNativePlatform: () => platform !== 'web', getPlatform: () => platform });
  }

  function controllerDeps(): NativeAdsDeps {
    expect(adsHarness.created).toHaveLength(1);
    return adsHarness.created[0];
  }

  function setVisibility(state: DocumentVisibilityState): void {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
    document.dispatchEvent(new Event('visibilitychange'));
  }

  /** Replaces the page location after boot, so a reload is observed instead of performed. */
  function stubReload(): { reload: ReturnType<typeof vi.fn> } {
    const reload = vi.fn(() => {
      adsHarness.calls.push('reload');
    });
    vi.stubGlobal('location', { ...window.location, origin: window.location.origin, search: '', reload });
    return { reload };
  }

  it.each(['web', 'ios'])('creates no ads controller and never loads the plugin on the %s platform', async (platform) => {
    if (platform !== 'web') {
      stubBridge(platform);
    }
    harness.stored = storedSettings({ adConsent: 'unknown' });

    const root = await boot();

    expect(currentView(root)).toBe('home');
    expect(adsHarness.created).toEqual([]);
    expect(adsHarness.pluginImports).toBe(0);
    expect(document.documentElement.style.getPropertyValue('--native-ad-inset')).toBe('');
  });

  it('creates the controller with the test IDs outside the android-release mode and loads the plugin only when asked', async () => {
    stubBridge('android');

    await boot();
    const deps = controllerDeps();

    expect(deps.ids).toEqual(GOOGLE_TEST_IDS);
    expect(Object.keys(deps).sort()).toEqual(['ids', 'loadPlugin', 'onPrivacyOptionsRequired', 'setInset', 'warn']);
    expect(adsHarness.pluginImports).toBe(0);
    const plugin = await deps.loadPlugin();
    expect(adsHarness.pluginImports).toBe(1);
    expect(plugin.AdMob).toBe(fakeAdMob);
  });

  it('reports the initial Home and then applies the stored choice', async () => {
    stubBridge('android');
    harness.stored = storedSettings({ adConsent: 'accepted' });

    const root = await boot();

    expect(currentView(root)).toBe('home');
    // Before the song list is read Home may show a YouTube title, so no banner is asked for (redesign §8, §7 R2-1).
    expect(adsHarness.calls).toEqual(['youtube-title:true', 'after:home', 'consent:accepted', 'youtube-title:false']);
  });

  // Redesign 2026-11 §4 R1-5 (S12): no startup ad choice; the first Home after Practice was left asks in a sheet. The
  // choice is saved first and handed to the controller only once stored.
  async function leavePracticeToHome(root: HTMLElement): Promise<void> {
    await openPractice(root);
    click(root, '[data-action="open-library"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('my-songs'));
    click(root, '[data-tab-bar] [data-action="open-home"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('home'));
  }

  const adChoiceSheet = (root: HTMLElement) => root.querySelector<HTMLElement>('[data-sheet-layer="ad-choice"]:not([hidden])');

  it('opens on Home with an unknown choice and asks in the sheet on the first Home after a practice visit', async () => {
    stubBridge('android');
    harness.stored = storedSettings({ adConsent: 'unknown' });
    const root = await boot();

    expect(adsHarness.calls).toEqual(['youtube-title:true', 'after:home', 'consent:unknown', 'youtube-title:false']);
    expect(adChoiceSheet(root)).toBeNull();

    await leavePracticeToHome(root);

    expect(adChoiceSheet(root)).not.toBeNull();
    expect(adsHarness.calls.slice(-2)).toEqual(['overlay:true', 'after:home']);
    await vi.waitFor(async () => expect((await harness.realStore?.getAppSettings())?.practiceVisited).toBe(true));
  });

  it.each(['accepted', 'declined'] as const)('saves the %s sheet choice and only then hands it to the controller', async (consent) => {
    stubBridge('android');
    harness.stored = storedSettings({ adConsent: 'unknown', practiceVisited: true });
    const root = await boot();
    expect(adChoiceSheet(root)).not.toBeNull();
    let openGate = () => undefined as void;
    harness.settingsSaveGate = new Promise<void>((resolve) => {
      openGate = resolve;
    });

    click(root, `[data-action="choose-ad-consent"][data-ad-consent="${consent}"]`);
    await settle();
    expect(adsHarness.calls).not.toContain(`consent:${consent}`);
    expect(adChoiceSheet(root)).not.toBeNull();

    openGate();
    await vi.waitFor(() => expect(adsHarness.calls).toContain(`consent:${consent}`));
    expect((await harness.realStore?.getAppSettings())?.adConsent).toBe(consent);
    await vi.waitFor(() => expect(adChoiceSheet(root)).toBeNull());
    expect(adsHarness.calls.slice(-2)).toEqual([`consent:${consent}`, 'overlay:false']);
  });

  it('keeps the sheet with the reason and never hands a choice whose save failed to the controller', async () => {
    stubBridge('android');
    harness.stored = storedSettings({ adConsent: 'unknown', practiceVisited: true });
    const root = await boot();
    harness.failSettingsSaves = true;
    adsHarness.calls = [];

    click(root, '[data-action="choose-ad-consent"][data-ad-consent="accepted"]');
    await vi.waitFor(() => expect(adChoiceSheet(root)?.querySelector('[data-ad-choice-message]')?.textContent).toBe(uiFeedbackMessage('en', 'settings-ad-consent-save-failed')));
    await settle();

    expect(adsHarness.calls.filter((call) => call.startsWith('consent:'))).toEqual([]);
    expect(adChoiceSheet(root)).not.toBeNull();
    expect((await harness.realStore?.getAppSettings())?.adConsent).toBe('unknown');
  });

  // Redesign §4 R1-6 남은 결함: the practice visit save fails as the sheet opens; the sheet says it, not the Home line.
  it('says in the ad choice sheet that the practice visit was not saved when the sheet opens with it', async () => {
    stubBridge('android');
    harness.stored = storedSettings({ adConsent: 'unknown' });
    const root = await boot();
    harness.failSettingsSaves = true;

    // Free sing opens from Home and goes back to Home, so the sheet opens as the visit is saved.
    click(root, '[data-action="start-free-sing"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('practice'));
    click(root, '[data-action="open-library"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('home'));

    await vi.waitFor(() => expect(adChoiceSheet(root)?.querySelector('[data-ad-choice-message]')?.textContent).toBe(uiFeedbackMessage('en', 'settings-save-failed')));
    expect(root.querySelector('.home-message')?.textContent ?? '').toBe('');
    expect(root.textContent).not.toContain(INTERNAL_ERROR_TEXT);
  });

  it('loads no plugin before the sheet choice however the student moves around, and loads it once after', async () => {
    stubBridge('android');
    adsHarness.realController = true;
    harness.stored = storedSettings({ adConsent: 'unknown' });
    const root = await boot();

    await openSettings(root);
    click(root, '[data-action="request-delete-all-data"]');
    click(root, '[data-action="cancel-delete-all-data"]');
    click(root, '[data-action="open-library"]');
    await leavePracticeToHome(root);
    expect(adChoiceSheet(root)).not.toBeNull();
    window.dispatchEvent(new CustomEvent('vocaldrill:back'));
    await settle(30);
    expect(adsHarness.pluginImports).toBe(0);
    expect(adsHarness.calls).toEqual([]);

    click(root, '[data-action="choose-ad-consent"][data-ad-consent="declined"]');
    await vi.waitFor(() => expect(adsHarness.calls).toContain('showBanner:home'), COLD_BOOT_WAIT);

    expect(adsHarness.pluginImports).toBe(1);
    expect(adsHarness.calls.indexOf('initialize')).toBeLessThan(adsHarness.calls.indexOf('showBanner:home'));
  });

  it('asks again on Home after a restart once Practice was left before', async () => {
    stubBridge('android');
    harness.stored = storedSettings({ adConsent: 'unknown', practiceVisited: true });

    const root = await boot();

    expect(adChoiceSheet(root)).not.toBeNull();
    expect(adsHarness.calls).toEqual(['overlay:true', 'youtube-title:true', 'after:home', 'consent:unknown', 'youtube-title:false']);
  });

  it('forwards view changes and the Settings confirmation dialog', async () => {
    stubBridge('android');
    const root = await boot();
    adsHarness.calls = [];

    await openSettings(root);
    click(root, '[data-action="request-delete-all-data"]');
    click(root, '[data-action="cancel-delete-all-data"]');
    click(root, '[data-action="open-library"]');
    await openPractice(root);

    expect(adsHarness.calls).toEqual([
      'before:settings', 'after:settings', 'overlay:true', 'overlay:false',
      'before:home', 'after:home', 'before:my-songs', 'after:my-songs', 'before:practice', 'after:practice'
    ]);
  });

  it('neither loads nor shows a full-screen ad when the app returns from the background (Redesign 2026-11 §8)', async () => {
    stubBridge('android');
    adsHarness.realController = true;
    harness.stored = storedSettings({ adConsent: 'accepted' });

    const root = await boot();
    await vi.waitFor(() => expect(adsHarness.calls).toContain('showBanner:home'), COLD_BOOT_WAIT);
    setVisibility('hidden');
    setVisibility('visible');
    await settle(30);

    expect(currentView(root)).toBe('home');
    expect(adsHarness.pluginImports).toBe(1);
    expect(adsHarness.calls.filter((call) => call.startsWith('fullscreen:'))).toEqual([]);
  });

  it('follows a changed Settings choice and the stored choice after its save fails', async () => {
    stubBridge('android');
    const root = await boot();
    await openSettings(root);
    adsHarness.calls = [];
    harness.failSettingsSaves = true;

    click(root, '[data-action="set-ad-consent"][data-ad-consent="accepted"]');
    await vi.waitFor(() => expect(adsHarness.calls).toEqual(['consent:accepted', 'consent:declined']));

    expect(root.querySelector('[data-ad-consent="declined"]')?.getAttribute('aria-pressed')).toBe('true');
  });

  it('offers the privacy options form in Settings while the controller reports it required', async () => {
    stubBridge('android');
    const root = await boot();
    await openSettings(root);

    controllerDeps().onPrivacyOptionsRequired(true);
    click(root, '[data-action="open-ad-privacy-options"]');
    controllerDeps().onPrivacyOptionsRequired(false);

    expect(adsHarness.calls).toContain('privacy-options');
    expect(root.querySelector('[data-action="open-ad-privacy-options"]')).toBeNull();
  });

  it('reserves the reported banner height on the page and frees it at 0', async () => {
    stubBridge('android');
    await boot();
    const rootElement = document.documentElement;

    controllerDeps().setInset(50);
    expect(rootElement.style.getPropertyValue('--native-ad-inset')).toBe('50px');
    expect(rootElement.hasAttribute('data-native-ad-visible')).toBe(true);

    controllerDeps().setInset(0);
    expect(rootElement.style.getPropertyValue('--native-ad-inset')).toBe('0px');
    expect(rootElement.hasAttribute('data-native-ad-visible')).toBe(false);
  });

  it('logs a controller warning with console.warn', async () => {
    stubBridge('android');
    await boot();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const failure = new Error('banner load failed');

    controllerDeps().warn('AdMob banner: load failed', failure);
    controllerDeps().warn('AdMob consent: form unavailable');

    expect(warn.mock.calls).toEqual([['AdMob banner: load failed', failure], ['AdMob consent: form unavailable']]);
  });

  it('removes the banner before the reload that follows deleting all data', async () => {
    stubBridge('android');
    const root = await boot();
    await openSettings(root);
    let openGate = () => undefined as void;
    adsHarness.disposeGate = new Promise<void>((resolve) => {
      openGate = resolve;
    });
    const { reload } = stubReload();
    adsHarness.calls = [];

    click(root, '[data-action="request-delete-all-data"]');
    click(root, '[data-action="confirm-delete-all-data"]');
    await vi.waitFor(() => expect(adsHarness.calls).toContain('dispose'));
    await settle();
    expect(reload).not.toHaveBeenCalled();

    openGate();
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
    expect(adsHarness.calls.filter((call) => ['dispose', 'disposed', 'reload'].includes(call))).toEqual(['dispose', 'disposed', 'reload']);
  });

  it('removes the banner before the delayed reload that follows a failed deletion of all data', async () => {
    stubBridge('android');
    const root = await boot();
    await openSettings(root);
    harness.failDeleteDatabase = true;
    const timers: Array<{ run: () => void; delay: number | undefined }> = [];
    const setTimer = window.setTimeout.bind(window);
    vi.spyOn(window, 'setTimeout').mockImplementation(((handler: TimerHandler, delay?: number, ...rest: unknown[]) => {
      if (delay === 5_000 && typeof handler === 'function') {
        timers.push({ run: () => handler(), delay });
        return 0;
      }
      return setTimer(handler, delay, ...rest);
    }) as typeof window.setTimeout);
    let openGate = () => undefined as void;
    adsHarness.disposeGate = new Promise<void>((resolve) => {
      openGate = resolve;
    });
    const { reload } = stubReload();
    adsHarness.calls = [];

    click(root, '[data-action="request-delete-all-data"]');
    click(root, '[data-action="confirm-delete-all-data"]');
    await vi.waitFor(() => expect(timers).toHaveLength(1));
    expect(adsHarness.calls).not.toContain('dispose');

    timers[0].run();
    await vi.waitFor(() => expect(adsHarness.calls).toContain('dispose'));
    await settle();
    expect(reload).not.toHaveBeenCalled();

    openGate();
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
    expect(adsHarness.calls.filter((call) => ['dispose', 'disposed', 'reload'].includes(call))).toEqual(['dispose', 'disposed', 'reload']);
  });

  /** Captures the delayed reload a failed deletion of all data schedules, so a test runs it. */
  function captureFailureReloadTimers(): Array<() => void> {
    const timers: Array<() => void> = [];
    const setTimer = window.setTimeout.bind(window);
    vi.spyOn(window, 'setTimeout').mockImplementation(((handler: TimerHandler, delay?: number, ...rest: unknown[]) => {
      if (delay === 5_000 && typeof handler === 'function') {
        timers.push(() => handler());
        return 0;
      }
      return setTimer(handler, delay, ...rest);
    }) as typeof window.setTimeout);
    return timers;
  }

  it('clears the stored ad data after the database is deleted and before the reload (Native app ads 11)', async () => {
    stubBridge('android');
    const root = await boot();
    await openSettings(root);
    let openGate = () => undefined as void;
    adsHarness.clearGate = new Promise<void>((resolve) => {
      openGate = resolve;
    });
    const { reload } = stubReload();
    adsHarness.calls = [];

    click(root, '[data-action="request-delete-all-data"]');
    click(root, '[data-action="confirm-delete-all-data"]');
    await vi.waitFor(() => expect(adsHarness.calls).toContain('clear'));
    await settle();
    expect(reload).not.toHaveBeenCalled();
    expect(adsHarness.calls).not.toContain('dispose');

    openGate();
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
    const order = ['database-deleted', 'clear', 'cleared', 'dispose', 'disposed', 'reload'];
    expect(adsHarness.calls.filter((call) => order.includes(call))).toEqual(order);
  });

  it('keeps the stored ad data when deleting all data is blocked by another open app (Native app ads 11)', async () => {
    stubBridge('android');
    const root = await boot();
    await openSettings(root);
    harness.blockDeleteDatabase = true;
    const timers = captureFailureReloadTimers();
    const { reload } = stubReload();
    adsHarness.calls = [];

    click(root, '[data-action="request-delete-all-data"]');
    click(root, '[data-action="confirm-delete-all-data"]');
    await vi.waitFor(() => expect(harness.deleteDatabaseCalls).toBe(1));
    await settle(30);

    expect(adsHarness.calls).not.toContain('clear');
    expect(adsHarness.calls).not.toContain('dispose');
    expect(timers).toEqual([]);
    expect(reload).not.toHaveBeenCalled();
  });

  it('keeps the stored ad data when deleting all data fails, though the app still reloads (Native app ads 11)', async () => {
    stubBridge('android');
    const root = await boot();
    await openSettings(root);
    harness.failDeleteDatabase = true;
    const timers = captureFailureReloadTimers();
    const { reload } = stubReload();
    adsHarness.calls = [];

    click(root, '[data-action="request-delete-all-data"]');
    click(root, '[data-action="confirm-delete-all-data"]');
    await vi.waitFor(() => expect(timers).toHaveLength(1));
    timers[0]?.();
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());

    expect(adsHarness.calls).not.toContain('clear');
    expect(adsHarness.calls.filter((call) => ['dispose', 'disposed', 'reload'].includes(call))).toEqual(['dispose', 'disposed', 'reload']);
  });

  /** The bridge of the Android app with the Filesystem plugin, recording its calls; `rmdir` answers with `rmdir`. */
  function stubFilesystemBridge(rmdir: () => Promise<unknown>): Array<{ plugin: string; method: string; options: unknown }> {
    const calls: Array<{ plugin: string; method: string; options: unknown }> = [];
    vi.stubGlobal('Capacitor', {
      isNativePlatform: () => true,
      getPlatform: () => 'android',
      isPluginAvailable: (name: string) => name === 'Filesystem',
      nativePromise: async (plugin: string, method: string, options: unknown) => {
        calls.push({ plugin, method, options });
        adsHarness.calls.push(`${plugin}.${method}`);
        return method === 'rmdir' ? rmdir() : undefined;
      }
    });
    return calls;
  }

  it('removes the cached share card after the database is deleted and before the reload (redesign share revision)', async () => {
    const calls = stubFilesystemBridge(async () => undefined);
    const root = await boot();
    await openSettings(root);
    const { reload } = stubReload();
    adsHarness.calls = [];

    click(root, '[data-action="request-delete-all-data"]');
    click(root, '[data-action="confirm-delete-all-data"]');
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());

    expect(calls).toEqual([{ plugin: 'Filesystem', method: 'rmdir', options: { path: 'share', directory: 'CACHE', recursive: true } }]);
    const order = ['database-deleted', 'Filesystem.rmdir', 'reload'];
    expect(adsHarness.calls.filter((call) => order.includes(call))).toEqual(order);
  });

  it('still deletes the database and reloads when the cached share card cannot be removed, and reports it', async () => {
    stubFilesystemBridge(async () => {
      throw new Error('Permission denied');
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const root = await boot();
    await openSettings(root);
    const { reload } = stubReload();
    adsHarness.calls = [];

    click(root, '[data-action="request-delete-all-data"]');
    click(root, '[data-action="confirm-delete-all-data"]');
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());

    expect(harness.deleteDatabaseCalls).toBe(1);
    expect(adsHarness.calls).toContain('clear');
    expect(warn.mock.calls.map((call) => call[0])).toContain('Vocal Drill share: removing the cached share card failed');
  });

  it('does not remove the cached share card when deleting all data is blocked by another open app', async () => {
    const calls = stubFilesystemBridge(async () => undefined);
    const root = await boot();
    await openSettings(root);
    harness.blockDeleteDatabase = true;
    const { reload } = stubReload();

    click(root, '[data-action="request-delete-all-data"]');
    click(root, '[data-action="confirm-delete-all-data"]');
    await vi.waitFor(() => expect(harness.deleteDatabaseCalls).toBe(1));
    await settle(30);

    expect(calls).toEqual([]);
    expect(reload).not.toHaveBeenCalled();
  });

  it('deletes all data and reloads on the web, where no ads controller exists', async () => {
    const root = await boot();
    await openSettings(root);
    const { reload } = stubReload();

    click(root, '[data-action="request-delete-all-data"]');
    click(root, '[data-action="confirm-delete-all-data"]');
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());

    expect(harness.deleteDatabaseCalls).toBe(1);
    expect(adsHarness.created).toEqual([]);
    expect(adsHarness.calls).toEqual(['database-deleted', 'reload']);
  });

  /** Boots main.ts and resolves once the startup failure screen shows its retry. */
  async function bootIntoStartupFailure(): Promise<HTMLElement> {
    harness.recoverableListOutcomes = ['fail'];
    vi.resetModules();
    document.body.innerHTML = '<div id="app"></div>';
    await import('../src/main');
    const root = appRoot();
    await vi.waitFor(() => expect(root.querySelector('[data-action="retry-bootstrap"]')).not.toBeNull(), COLD_BOOT_WAIT);
    return root;
  }

  it('shows no banner and no full-screen ad on the startup failure screen with the real controller', async () => {
    stubBridge('android');
    adsHarness.realController = true;
    harness.stored = storedSettings({ adConsent: 'accepted' });

    await bootIntoStartupFailure();
    await settle(30);
    setVisibility('hidden');
    setVisibility('visible');
    await settle(30);

    expect(adsHarness.pluginImports).toBe(1);
    const shows = adsHarness.calls.filter((call) => /^(showBanner|resumeBanner):/.test(call));
    expect(shows.filter((call) => call.endsWith(':startup-failure'))).toEqual([]);
    expect(adsHarness.calls.filter((call) => call.startsWith('fullscreen:'))).toEqual([]);
    // A banner requested before the failure is removed again.
    const bannerCalls = adsHarness.calls.filter((call) => /^(showBanner|resumeBanner|hideBanner|removeBanner)/.test(call));
    expect(bannerCalls.length === 0 || bannerCalls[bannerCalls.length - 1] === 'removeBanner').toBe(true);
  });

  it('disposes the controller before the startup failure screen renders', async () => {
    stubBridge('android');
    const screensAtDispose: string[] = [];
    adsHarness.onDispose = () => screensAtDispose.push(bannerScreen());

    await bootIntoStartupFailure();

    expect(screensAtDispose).toEqual(['home']);
  });

  it('removes the banner before the reload the startup failure screen retries with', async () => {
    stubBridge('android');
    const root = await bootIntoStartupFailure();
    const { reload } = stubReload();

    click(root, '[data-action="retry-bootstrap"]');

    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
    expect(adsHarness.calls.filter((call) => ['dispose', 'disposed', 'reload'].includes(call))).toEqual(['dispose', 'disposed', 'reload']);
  });
});

describe('main.ts: the Android app shell wiring (Redesign 2026-11 §9.1, §9.2)', () => {
  interface ShellCall {
    call: string;
    /** The view on the page when the call was made; 'none' before the app rendered. */
    screen: string;
  }

  let shellCalls: ShellCall[] = [];
  let shellOutcome: (method: string) => Promise<unknown> = async () => undefined;

  beforeEach(() => {
    shellCalls = [];
    shellOutcome = async () => undefined;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    Reflect.deleteProperty(navigator, 'wakeLock');
  });

  /** The Capacitor bridge of the Android app, with the AppShell plugin compiled in. */
  function stubAndroidShell(): void {
    vi.stubGlobal('Capacitor', {
      isNativePlatform: () => true,
      getPlatform: () => 'android',
      isPluginAvailable: (name: string) => name === 'AppShell',
      nativePromise: (plugin: string, method: string, options?: unknown) => {
        shellCalls.push({ call: `${plugin}.${method}:${JSON.stringify(options)}`, screen: bannerScreen() });
        return shellOutcome(method);
      }
    });
  }

  function shellLog(): string[] {
    return shellCalls.map((entry) => entry.call);
  }

  function readyCalls(): ShellCall[] {
    return shellCalls.filter((entry) => entry.call.startsWith('AppShell.setBackHandlerReady:'));
  }

  function keepScreenOnCalls(): string[] {
    return shellLog().filter((call) => call.startsWith('AppShell.setKeepScreenOn:'));
  }

  function pressBack(): void {
    window.dispatchEvent(new CustomEvent('vocaldrill:back'));
  }

  function transportState(root: HTMLElement): string | undefined {
    return root.querySelector<HTMLElement>('[data-action="toggle-playback"]')?.dataset.playbackState;
  }

  async function playSong(root: HTMLElement): Promise<void> {
    click(root, '[data-action="open-template"][data-template-id="s1"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('practice'));
    click(root, '[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(transportState(root)).toBe('playing'));
    await settle();
  }

  async function pauseSong(root: HTMLElement): Promise<void> {
    click(root, '[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(transportState(root)).toBe('paused'));
    await settle();
  }

  it('reports the back handler ready once, after the booted app shows Home', async () => {
    stubAndroidShell();

    await boot();

    expect(readyCalls()).toEqual([{ call: 'AppShell.setBackHandlerReady:{"ready":true}', screen: 'home' }]);
  });

  it('never reports the back handler ready on the startup failure screen, and withdraws it before the retry reloads', async () => {
    stubAndroidShell();
    harness.recoverableListOutcomes = ['fail'];
    vi.resetModules();
    document.body.innerHTML = '<div id="app"></div>';
    await import('../src/main');
    const root = appRoot();
    await vi.waitFor(() => expect(root.querySelector('[data-action="retry-bootstrap"]')).not.toBeNull(), COLD_BOOT_WAIT);
    await settle(30);
    expect(readyCalls()).toEqual([]);
    const reload = vi.fn(() => {
      shellCalls.push({ call: 'reload', screen: bannerScreen() });
    });
    vi.stubGlobal('location', { ...window.location, origin: window.location.origin, search: '', reload });

    click(root, '[data-action="retry-bootstrap"]');
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());

    expect(shellLog().filter((call) => call.includes('"ready":true'))).toEqual([]);
    expect(shellLog().filter((call) => call.startsWith('AppShell.setBackHandlerReady:') || call === 'reload')).toEqual([
      'AppShell.setBackHandlerReady:{"ready":false}',
      'reload'
    ]);
  });

  it('withdraws the back handler and lets the screen turn off before the reload that follows deleting all data', async () => {
    stubAndroidShell();
    const root = await boot();
    await openSettings(root);
    const reload = vi.fn(() => {
      shellCalls.push({ call: 'reload', screen: bannerScreen() });
    });
    vi.stubGlobal('location', { ...window.location, origin: window.location.origin, search: '', reload });
    shellCalls = [];

    click(root, '[data-action="request-delete-all-data"]');
    click(root, '[data-action="confirm-delete-all-data"]');
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());

    expect(shellLog()).toEqual([
      'AppShell.setBackHandlerReady:{"ready":false}',
      'AppShell.setKeepScreenOn:{"on":false}',
      'reload'
    ]);
  });

  it('reloads only once the native calls withdrawing the back handler and letting the screen turn off have settled', async () => {
    stubAndroidShell();
    const root = await boot();
    await openSettings(root);
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, origin: window.location.origin, search: '', reload });
    const pending = new Map<string, () => void>();
    shellOutcome = (method) => {
      if (method !== 'setBackHandlerReady' && method !== 'setKeepScreenOn') {
        return Promise.resolve(undefined);
      }
      return new Promise((resolve) => {
        pending.set(method, () => resolve(undefined));
      });
    };

    click(root, '[data-action="request-delete-all-data"]');
    click(root, '[data-action="confirm-delete-all-data"]');
    await vi.waitFor(() => expect([...pending.keys()].sort()).toEqual(['setBackHandlerReady', 'setKeepScreenOn']));
    await settle(10);
    expect(reload).not.toHaveBeenCalled();

    pending.get('setBackHandlerReady')?.();
    await settle(10);
    expect(reload).not.toHaveBeenCalled();

    pending.get('setKeepScreenOn')?.();
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
  });

  it('moves the app to the background when back on Home has nothing left to do', async () => {
    stubAndroidShell();
    const root = await boot();
    shellCalls = [];

    pressBack();
    await settle();

    expect(shellLog()).toEqual(['AppShell.moveToBackground:{}']);
    expect(currentView(root)).toBe('home');
  });

  it('goes back inside the app without moving it to the background when back has somewhere to go', async () => {
    stubAndroidShell();
    const root = await boot();
    await openSettings(root);
    shellCalls = [];

    pressBack();
    await vi.waitFor(() => expect(currentView(root)).toBe('home'));
    await settle();

    expect(shellLog()).toEqual([]);
  });

  it('reports a failed move to the background with console.warn and leaves no unhandled rejection', async () => {
    stubAndroidShell();
    const root = await boot();
    const failure = new Error('activity gone');
    shellOutcome = async (method) => {
      if (method === 'moveToBackground') {
        throw failure;
      }
    };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);
    try {
      pressBack();
      await vi.waitFor(() => expect(warn).toHaveBeenCalledOnce());
      await settle();
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }

    expect(warn.mock.calls[0]?.[0]).toBe('Vocal Drill app shell: moving the app to the background failed');
    expect(warn.mock.calls[0]?.[1]).toMatchObject({ message: 'AppShell.moveToBackground failed: activity gone', cause: failure });
    expect(unhandled).toEqual([]);
    expect(currentView(root)).toBe('home');
  });

  it('keeps the screen on while a song plays and lets it turn off when the song pauses', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    stubAndroidShell();
    harness.templates = [warmupTemplate(), songTemplate({ loopCount: 3, restSeconds: 2 })];
    const root = await boot();

    await playSong(root);
    expect(keepScreenOnCalls()).toEqual(['AppShell.setKeepScreenOn:{"on":true}']);

    await pauseSong(root);
    expect(keepScreenOnCalls()).toEqual(['AppShell.setKeepScreenOn:{"on":true}', 'AppShell.setKeepScreenOn:{"on":false}']);
  });

  it('holds a screen wake lock on the web while a song plays and releases it when the song pauses', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    const sentinel = { released: false, release: vi.fn(async () => {
      sentinel.released = true;
    }) };
    const request = vi.fn(async () => sentinel);
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request } });
    harness.templates = [warmupTemplate(), songTemplate({ loopCount: 3, restSeconds: 2 })];
    const root = await boot();

    await playSong(root);
    expect(request.mock.calls).toEqual([['screen']]);
    expect(sentinel.release).not.toHaveBeenCalled();

    await pauseSong(root);
    expect(sentinel.release).toHaveBeenCalledOnce();
    expect(shellCalls).toEqual([]);
  });

  it('reports a failed keep-screen-on call with console.warn and leaves no unhandled rejection', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    stubAndroidShell();
    harness.templates = [warmupTemplate(), songTemplate({ loopCount: 3, restSeconds: 2 })];
    const root = await boot();
    const failure = new Error('window gone');
    shellOutcome = async (method) => {
      if (method === 'setKeepScreenOn') {
        throw failure;
      }
    };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);
    try {
      await playSong(root);
      await vi.waitFor(() => expect(warn).toHaveBeenCalledOnce());
      await settle();
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }

    expect(keepScreenOnCalls()).toEqual(['AppShell.setKeepScreenOn:{"on":true}']);
    expect(warn.mock.calls[0]?.[0]).toBe('Vocal Drill app shell: keeping the screen on failed');
    expect(warn.mock.calls[0]?.[1]).toMatchObject({ message: 'AppShell.setKeepScreenOn failed: window gone', cause: failure });
    expect(unhandled).toEqual([]);
    expect(transportState(root)).toBe('playing');
  });

  it('reports a refused screen wake lock on the web with console.warn', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    const failure = new Error('wake lock refused');
    const request = vi.fn(async () => {
      throw failure;
    });
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request } });
    harness.templates = [warmupTemplate(), songTemplate({ loopCount: 3, restSeconds: 2 })];
    const root = await boot();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    await playSong(root);
    await vi.waitFor(() => expect(warn).toHaveBeenCalledOnce());

    expect(request.mock.calls).toEqual([['screen']]);
    expect(warn.mock.calls).toEqual([['Vocal Drill app shell: keeping the screen on failed', failure]]);
    expect(transportState(root)).toBe('playing');
  });

  // Redesign share revision, take video: the screen stays on while the video is made; practice and making are joined by OR.
  type ScreenOnStep = readonly ['practice' | 'making', boolean];
  const PRACTICE_FIRST: readonly ScreenOnStep[] = [['practice', true], ['making', true], ['practice', false], ['making', false]];
  const MAKING_FIRST: readonly ScreenOnStep[] = [['making', true], ['practice', true], ['making', false], ['practice', false]];
  it.each([
    ['practice first', PRACTICE_FIRST],
    ['making first', MAKING_FIRST]
  ] as const)('keeps the screen on while practice is active or a take video is made, and lets it off after both ended (%s)', async (_name, steps) => {
    vi.stubGlobal('Blob', NodeBlob);
    stubAndroidShell();
    const root = await boot();
    expect(root).toBeTruthy();
    const options = harness.appOptions;
    if (!options?.onPracticeActivityChange || !options.onTakeShareMaking) {
      throw new Error('main.ts rendered the app without the screen-on handlers');
    }
    const on = 'AppShell.setKeepScreenOn:{"on":true}';
    const off = 'AppShell.setKeepScreenOn:{"on":false}';
    const calls: string[][] = [];
    for (const [source, active] of steps) {
      if (source === 'practice') {
        options.onPracticeActivityChange(active);
      } else {
        options.onTakeShareMaking(active);
      }
      await settle();
      calls.push(keepScreenOnCalls());
    }

    expect(calls).toEqual([[on], [on], [on], [on, off]]);
  });
});

// Redesign 2026-11 §4 "R1-4 구현 기준" 자동 기준 분석 제거: through the real store, wiring and app, no song is analysed,
// and a song whose stored events were all automatic ones is a song without a reference.
describe('main.ts: no automatic reference (redesign §4 R1-4)', () => {
  const ANALYSED: ReferencePitchEvent[] = [
    { timeSec: 0, midi: 69, origin: 'analysis', confidence: 0.9 },
    { timeSec: 1, midi: 71, origin: 'analysis', confidence: 0.9 }
  ];

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function openSongOf(referencePitches: ReferencePitchEvent[]): Promise<{ root: HTMLElement; report: (pitch: DetectedPitch) => void }> {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate({ referencePitches })];
    const root = await boot();
    click(root, '[data-action="open-template"][data-template-id="s1"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('practice'));
    await vi.waitFor(() => expect(startedMonitor().onPitch).not.toBeNull());
    const report = startedMonitor().onPitch;
    if (!report) {
      throw new Error('the pitch monitor was started without a frame callback');
    }
    return { root, report };
  }

  function heldFrame(timestampMs: number): DetectedPitch {
    return { timestampMs, frequencyHz: 440, note: 'A4', cents: 0, confidence: 0.9, voiced: true };
  }

  it('starts no analysis and shows no progress for a song without a reference, even once it plays', async () => {
    const { root } = await openSongOf([]);
    await settle();
    expect(practiceMessage(root)).toBe('');
    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.disabled).toBe(false));
    click(root, '[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(root.querySelector<HTMLElement>('[data-action="toggle-playback"]')?.dataset.playbackState).toBe('playing'));
    await settle();

    expect(harness.analyses).toEqual([]);
    expect(practiceMessage(root)).toBe(practiceRuntimeMessage('en', 'playing', { pass: 1 }));
    expect(root.querySelector('[data-practice-failure]')?.textContent ?? '').toBe('');
  });

  it('offers no rerun of an analysis in the practice settings', async () => {
    const { root } = await openSongOf([]);

    click(root, '[data-action="open-practice-settings"]');
    await vi.waitFor(() => expect(root.querySelector('[data-sheet="practice-settings"]')).not.toBeNull());

    expect(root.querySelector('[data-action="rerun-reference-analysis"]')).toBeNull();
    expect(root.querySelector('[data-rerun-progress]')).toBeNull();
  });

  it('treats a song whose stored events were all automatic ones as a song without a reference', async () => {
    const { root, report } = await openSongOf(ANALYSED);
    songAudioOf().playbackPositionSec = 0.2;
    for (let offsetMs = 0; offsetMs <= 250; offsetMs += 50) {
      report(heldFrame(5_000 + offsetMs));
    }

    expect(harness.analyses).toEqual([]);
    expect(root.querySelector('[data-reference-estimate-badge]')).toBeNull();
    expect(root.querySelector('[data-reference-blocks] [data-reference-block]')).toBeNull();
    expect(root.querySelector('[data-live-status]')?.textContent).toBe('');
    click(root, '[data-action="open-practice-settings"]');
    await vi.waitFor(() => expect(root.querySelector('[data-sheet="practice-settings"]')).not.toBeNull());
    expect(root.querySelector('[data-action="rerun-reference-analysis"]')).toBeNull();
    // The stored record is not rewritten.
    expect(await harness.realStore?.getTemplate('s1')).toMatchObject({ referencePitches: [] });
  });

  it('still judges a song against its manual reference', async () => {
    const { root, report } = await openSongOf([{ timeSec: 0, midi: 69, origin: 'manual' }, ...ANALYSED]);
    songAudioOf().playbackPositionSec = 0.2;
    for (let offsetMs = 0; offsetMs <= 250; offsetMs += 50) {
      report(heldFrame(5_000 + offsetMs));
    }

    expect(root.querySelector('[data-live-status]')?.textContent).toBe('Target A4 · on pitch');
    expect(root.querySelector('[data-reference-estimate-badge]')).toBeNull();
  });

  function songAudioOf() {
    if (harness.audioEngines.length !== 1) {
      throw new Error(`expected one song audio engine, found ${harness.audioEngines.length}`);
    }
    return harness.audioEngines[0];
  }
});

// Redesign 2026-11 §4 "R1-4 구현 기준": through the real app and wiring, the recent practice time is saved for songs and
// warm-ups, and free sing records a take without a song.
describe('main.ts: the recent practice time and free sing (redesign §4 R1-4)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function bootWithFreshSong(): Promise<HTMLElement> {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate({ referencePitches: [] })];
    return boot();
  }

  async function openFreshSong(root: HTMLElement): Promise<void> {
    click(root, '[data-action="open-template"][data-template-id="s1"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('practice'));
  }

  it('saves the recent practice time of an opened warm-up and of an opened song (m)', async () => {
    const root = await bootWithFreshSong();
    vi.spyOn(Date, 'now').mockReturnValue(8_000);

    await openPractice(root);
    await vi.waitFor(async () => expect((await harness.realStore?.getTemplate('w1'))?.lastPracticedAt).toBe(8_000));
    click(root, '[data-action="open-library"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('my-songs'));
    click(root, '[data-action="open-home"]');
    vi.mocked(Date.now).mockReturnValue(9_000);
    await openFreshSong(root);

    await vi.waitFor(async () => expect((await harness.realStore?.getTemplate('s1'))?.lastPracticedAt).toBe(9_000));
    // A song without a reference is not analysed, and it keeps none.
    expect(harness.analyses).toEqual([]);
    expect((await harness.realStore?.getTemplate('s1'))?.referencePitches).toEqual([]);
  });

  it('says on the warm-up\'s failure line that the recent practice time was not saved', async () => {
    const root = await bootWithFreshSong();
    harness.failLastPracticedWrites = true;

    await openPractice(root);

    await vi.waitFor(() => expect(root.querySelector('[data-practice-failure]')?.textContent).toBe(uiFeedbackMessage('en', 'last-practiced-save-failed')));
    expect(root.textContent).not.toContain(INTERNAL_ERROR_TEXT);
  });

  it('records a free sing take after a song without the song\'s id (f)', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate()];
    const root = await boot();
    click(root, '[data-action="open-template"][data-template-id="s1"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('practice'));
    click(root, '[data-action="open-library"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('home'));
    const options = harness.appOptions;
    if (!options?.onStartFreeSing || !options.onToggleRecording) {
      throw new Error('main.ts rendered the app without free sing and recording handlers');
    }

    options.onStartFreeSing();
    await expect(options.onToggleRecording('audio')).resolves.toBe(true);

    expect(harness.recordingStarts.map((started) => started.templateId)).toEqual([null]);
  });
});

describe('My songs through main.ts (redesign §4 R1-4 내 곡)', () => {
  it('renames a song from its row and writes only the name, keeping its range and key', async () => {
    harness.templates = [songTemplate({ segment: { startSec: 1, endSec: 5, sourceDurationSec: 30 }, semitoneShift: -2 })];
    const root = await boot();
    click(root, '[data-action="open-my-songs"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('my-songs'));
    click(root, '[data-song-row="s1"] [data-action="toggle-song-row"]');
    click(root, '[data-song-row="s1"] [data-action="rename-song"]');
    const input = root.querySelector<HTMLInputElement>('[data-song-row="s1"] input[name="song-name"]');
    if (!input) {
      throw new Error('My songs shows no name field');
    }

    input.value = '  Verse  ';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));

    await vi.waitFor(async () => expect((await harness.realStore?.getTemplate('s1'))?.name).toBe('Verse'));
    expect(await harness.realStore?.getTemplate('s1')).toMatchObject({ segment: { startSec: 1, endSec: 5 }, semitoneShift: -2 });
    await vi.waitFor(() => expect(root.querySelector('[data-song-row="s1"] [data-song-name]')?.textContent).toBe('Verse'));
    expect(root.querySelector('.my-songs-message')?.textContent ?? '').toBe('');
  });

  // Redesign §4 R1-4 이름 바꾸기 and Failure visibility 1: a name the store saved stays; only the list refresh failed.
  it('keeps a saved name and says the list was not refreshed when the list reload after the rename fails', async () => {
    harness.templates = [songTemplate()];
    const root = await boot();
    click(root, '[data-action="open-my-songs"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('my-songs'));
    click(root, '[data-song-row="s1"] [data-action="toggle-song-row"]');
    click(root, '[data-song-row="s1"] [data-action="rename-song"]');
    const input = root.querySelector<HTMLInputElement>('[data-song-row="s1"] input[name="song-name"]');
    if (!input) {
      throw new Error('My songs shows no name field');
    }
    harness.failTemplateLists = true;

    input.value = 'Verse';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));

    await vi.waitFor(() => expect(root.querySelector('.my-songs-message')?.textContent).toBe(uiFeedbackMessage('en', 'song-rename-list-stale')));
    expect((await harness.realStore?.getTemplate('s1'))?.name).toBe('Verse');
    expect(root.querySelector('[data-song-row="s1"] [data-song-name]')?.textContent).toBe('Verse');
    expect(root.textContent).not.toContain(INTERNAL_ERROR_TEXT);
  });
});

// Redesign 2026-11 §4 "R1-5 구현 기준": onboarding on the first launch, saved once finished; ② asks for the microphone
// once and closes what it got; the web build keeps its back history, the native apps do not.
describe('main.ts: onboarding and the web back history (redesign §4 R1-5)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(navigator, 'mediaDevices');
  });

  function stubMicrophone(getUserMedia: (constraints: MediaStreamConstraints) => Promise<MediaStream>): void {
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
  }

  function fakeStream(): { stream: MediaStream; stops: ReturnType<typeof vi.fn>[] } {
    const stops = [vi.fn(), vi.fn()];
    const tracks = stops.map((stop) => ({ stop }));
    return { stream: { getTracks: () => tracks } as unknown as MediaStream, stops };
  }

  async function toMicrophoneStep(): Promise<HTMLElement> {
    harness.stored = storedSettings({ onboardingCompleted: false });
    const root = await boot('onboarding');
    click(root, '[data-action="onboarding-next"]');
    return root;
  }

  it('opens a new profile on onboarding and, once skipped, saves it and opens Home', async () => {
    harness.stored = null;
    const root = await boot('onboarding');

    click(root, '[data-action="onboarding-skip"]');

    expect(currentView(root)).toBe('home');
    await vi.waitFor(async () => expect((await harness.realStore?.getAppSettings())?.onboardingCompleted).toBe(true));
  });

  it('shows onboarding once to an existing student whose settings never stored it', async () => {
    harness.stored = storedSettings({ onboardingCompleted: false });

    const root = await boot('onboarding');

    expect(root.querySelector('[data-onboarding-step="1"]')).not.toBeNull();
  });

  it('opens Home and says the settings were not saved when saving the finished onboarding fails', async () => {
    harness.stored = storedSettings({ onboardingCompleted: false });
    const root = await boot('onboarding');
    harness.failSettingsSaves = true;

    click(root, '[data-action="onboarding-skip"]');

    await vi.waitFor(() => expect(root.querySelector('.home-message')?.textContent).toBe(uiFeedbackMessage('en', 'settings-save-failed')));
    expect(currentView(root)).toBe('home');
  });

  it('asks for the microphone once on allow and stops every track it got at once', async () => {
    const { stream, stops } = fakeStream();
    const getUserMedia = vi.fn(async () => stream);
    stubMicrophone(getUserMedia);
    const root = await toMicrophoneStep();
    expect(getUserMedia).not.toHaveBeenCalled();

    click(root, '[data-action="onboarding-allow-microphone"]');
    await vi.waitFor(() => expect(root.querySelector('[data-onboarding-step="3"]')).not.toBeNull());

    expect(getUserMedia).toHaveBeenCalledExactlyOnceWith({ audio: true });
    for (const stop of stops) {
      expect(stop).toHaveBeenCalledOnce();
    }
    expect(root.querySelector('[data-onboarding-microphone-denied]')).toBeNull();
    // Practice starts its own pitch monitor later; onboarding started none.
    expect(harness.monitors.every((monitor) => monitor.starts === 0)).toBe(true);
  });

  it('stops the tracks of a microphone given after the student already skipped', async () => {
    const { stream, stops } = fakeStream();
    let grant = () => undefined as void;
    stubMicrophone(() => new Promise<MediaStream>((resolve) => {
      grant = () => resolve(stream);
    }));
    const root = await toMicrophoneStep();
    click(root, '[data-action="onboarding-allow-microphone"]');
    click(root, '[data-action="onboarding-skip"]');

    grant();
    await settle();

    expect(currentView(root)).toBe('home');
    for (const stop of stops) {
      expect(stop).toHaveBeenCalledOnce();
    }
  });

  it.each([
    ['refused', () => stubMicrophone(async () => {
      throw new DOMException('Permission denied', 'NotAllowedError');
    })],
    ['missing', () => Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: undefined })]
  ] as const)('says on step 3 that it can be allowed in Practice when the microphone is %s', async (_case, stub) => {
    stub();
    const root = await toMicrophoneStep();

    click(root, '[data-action="onboarding-allow-microphone"]');

    await vi.waitFor(() => expect(root.querySelector('[data-onboarding-microphone-denied]')).not.toBeNull());
    expect(root.querySelector('[data-onboarding-step="3"]')).not.toBeNull();
  });

  it('keeps the back history in the web build', async () => {
    await boot();
    expect(harness.appOptions?.webBackHistory).toBe(true);
  });

  it.each(['android', 'ios'])('keeps no back history in the %s app', async (platform) => {
    vi.stubGlobal('Capacitor', { isNativePlatform: () => true, getPlatform: () => platform });
    await boot();
    expect(harness.appOptions?.webBackHistory).toBe(false);
  });

  it('adds the app entry for Practice in the web build and never in the Android app', async () => {
    const pushState = vi.spyOn(window.history, 'pushState');
    const root = await boot();
    await openPractice(root);
    expect(pushState).toHaveBeenCalledOnce();

    pushState.mockClear();
    vi.stubGlobal('Capacitor', { isNativePlatform: () => true, getPlatform: () => 'android' });
    const android = await boot();
    await openPractice(android);
    expect(pushState).not.toHaveBeenCalled();
    pushState.mockRestore();
  });
});

// Redesign 2026-11 §7 "R2-1 구현 기준": main.ts reads the clipboard only where the browser lets it without asking,
// names a song from its oEmbed title, and plays a YouTube song in the YouTube player with its position as the song's.
describe('main.ts: YouTube songs (redesign §7 R2-1)', () => {
  const VIDEO = 'dQw4w9WgXcQ';

  /**
   * A fake IFrame API player: it is ready, plays and pauses a moment after the app asks, and is 200 s long once it
   * played. As on the real player, its methods (all but destroy) cannot be called before onReady.
   */
  class FakeMainPlayer {
    static created: FakeMainPlayer[] = [];
    /** Whether a new player becomes ready by itself. */
    static becomesReady = true;
    state = -1;
    timeSec = 0;
    /** How often the app read the time since the last seek. */
    timeReadsSinceSeek = 0;
    isReady = false;
    readonly calls: string[] = [];

    constructor(readonly iframe: HTMLIFrameElement, readonly options: YTPlayerOptions) {
      FakeMainPlayer.created.push(this);
      if (FakeMainPlayer.becomesReady) {
        setTimeout(() => {
          this.isReady = true;
          options.events.onReady({ target: this });
        }, 0);
      }
    }

    private api(name: string): void {
      if (!this.isReady) {
        throw new TypeError(`player.${name} is not a function`);
      }
    }

    /** The student taps the video: it changes its state itself. */
    tap(state: number): void {
      this.state = state;
      this.options.events.onStateChange({ target: this, data: state });
    }

    private later(state: number): void {
      setTimeout(() => this.tap(state), 0);
    }

    playVideo(): void {
      this.api('playVideo');
      this.calls.push('play');
      this.later(1);
    }

    pauseVideo(): void {
      this.api('pauseVideo');
      this.calls.push('pause');
      this.later(2);
    }

    seekTo(seconds: number): void {
      this.api('seekTo');
      this.calls.push(`seek:${seconds}`);
      this.timeSec = seconds;
      this.timeReadsSinceSeek = 0;
    }

    cueVideoById(): void {
      this.api('cueVideoById');
      this.calls.push('cue');
    }

    getCurrentTime(): number {
      this.api('getCurrentTime');
      this.timeReadsSinceSeek += 1;
      return this.timeSec;
    }

    getDuration(): number {
      this.api('getDuration');
      return this.state === 1 ? 200 : 0;
    }

    getPlayerState(): number {
      this.api('getPlayerState');
      return this.state;
    }

    getVideoUrl(): string {
      this.api('getVideoUrl');
      return `https://www.youtube.com/watch?v=${VIDEO}`;
    }

    setPlaybackRate(rate: number): void {
      this.api('setPlaybackRate');
      this.calls.push(`rate:${rate}`);
    }

    getAvailablePlaybackRates(): number[] {
      this.api('getAvailablePlaybackRates');
      return [0.25, 0.5, 0.75, 1, 1.5, 2];
    }

    destroy(): void {
      this.calls.push('destroy');
    }

    error(code: number): void {
      this.options.events.onError({ target: this, data: code });
    }
  }

  beforeEach(() => {
    FakeMainPlayer.created = [];
    FakeMainPlayer.becomesReady = true;
    (window as Window & YouTubeApiWindow).YT = { Player: FakeMainPlayer };
  });

  afterEach(() => {
    Reflect.deleteProperty(window, 'YT');
    Reflect.deleteProperty(document, 'visibilityState');
    Reflect.deleteProperty(navigator, 'permissions');
    Reflect.deleteProperty(navigator, 'clipboard');
    vi.unstubAllGlobals();
  });

  function player(): FakeMainPlayer {
    const [created] = FakeMainPlayer.created;
    if (FakeMainPlayer.created.length !== 1 || !created) {
      throw new Error(`expected one YouTube player, found ${FakeMainPlayer.created.length}`);
    }
    return created;
  }

  /**
   * Waits for the app's first read of the video's time since the last seek (its 50 ms poll, src/youtube/player.ts).
   * Only from then on does the app take the player's time as the position of the pass, and ENDED as its end: just
   * after a seek the player may still tell the old position.
   */
  async function positionRead(target = player()): Promise<void> {
    await vi.waitFor(() => expect(target.timeReadsSinceSeek).toBeGreaterThan(0));
  }

  /** The video plays to its end; a real video ends long after the app read its new time, so the fake waits for that read. */
  async function videoEnds(target = player()): Promise<void> {
    await positionRead(target);
    target.tap(0);
  }

  function stubClipboard(permission: () => Promise<{ state: string }>, text = `https://youtu.be/${VIDEO}`) {
    const query = vi.fn(permission);
    const readText = vi.fn(async () => text);
    Object.defineProperty(navigator, 'permissions', { configurable: true, value: { query } });
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { readText } });
    return { query, readText };
  }

  async function readClipboard(): Promise<string | null> {
    const read = harness.appOptions?.onReadClipboardText;
    if (!read) {
      throw new Error('main.ts gave the app no clipboard read');
    }
    return read();
  }

  it('reads the clipboard only when its permission is already granted', async () => {
    await boot();

    const granted = stubClipboard(async () => ({ state: 'granted' }));
    await expect(readClipboard()).resolves.toBe(`https://youtu.be/${VIDEO}`);
    expect(granted.query).toHaveBeenCalledWith({ name: 'clipboard-read' });
    for (const state of ['prompt', 'denied']) {
      const asked = stubClipboard(async () => ({ state }));
      await expect(readClipboard()).resolves.toBeNull();
      expect(asked.readText).not.toHaveBeenCalled();
    }
    const failing = stubClipboard(async () => {
      throw new TypeError('clipboard-read is not a valid permission name');
    });
    await expect(readClipboard()).resolves.toBeNull();
    expect(failing.readText).not.toHaveBeenCalled();
    Reflect.deleteProperty(navigator, 'permissions');
    await expect(readClipboard()).resolves.toBeNull();
  });

  async function addFromLink(root: HTMLElement, videoId = VIDEO): Promise<PracticeTemplate> {
    click(root, '[data-action="open-youtube-link-sheet"]');
    const input = root.querySelector<HTMLInputElement>('input[name="youtube-link"]');
    if (!input) {
      throw new Error('no link field');
    }
    input.value = `Watch: https://www.youtube.com/watch?v=${videoId}&t=30s`;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    click(root, '[data-action="open-youtube-link"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('practice'), COLD_BOOT_WAIT);
    const song = (await harness.realStore?.listTemplates())?.find((template) => isYouTubeTemplate(template) && template.source.videoId === videoId);
    if (!song) {
      throw new Error('no YouTube song was stored');
    }
    return song;
  }

  it('adds a song from a link named by its oEmbed title, and plays it in the YouTube player with its position as the song position', async () => {
    const fetchTitle = vi.fn(async () => new Response(JSON.stringify({ title: 'Real Song (Official Video)' }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchTitle);
    const root = await boot();

    const song = await addFromLink(root);

    await vi.waitFor(() => expect(root.querySelector('[data-practice-title]')?.textContent).toBe('Real Song (Official Video)'));
    expect(fetchTitle).toHaveBeenCalledExactlyOnceWith(`https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${VIDEO}`)}&format=json`, { credentials: 'omit' });
    expect(await harness.realStore?.getTemplate(song.id)).toMatchObject({ name: 'Real Song (Official Video)', source: { kind: 'youtube', videoId: VIDEO, title: 'Real Song (Official Video)' } });
    await vi.waitFor(() => expect(player().iframe.src).toContain(`https://www.youtube.com/embed/${VIDEO}?`));
    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.disabled).toBe(false));

    click(root, '[data-action="toggle-playback"]');

    await vi.waitFor(() => expect(player().calls).toContain('play'));
    expect(harness.playedSegments).toEqual([]);
    // The length the player told after it played is saved, and the range bar follows the player's time.
    await vi.waitFor(async () => expect((await harness.realStore?.getTemplate(song.id))?.source.durationSec).toBe(200));
    await vi.waitFor(() => expect(root.querySelector('[data-practice-playhead]')).not.toBeNull());
    await positionRead();
    player().timeSec = 50;
    startedMonitor().onPitch?.({ timestampMs: 9_000, frequencyHz: 440, note: 'A4', cents: 0, confidence: 0.9, voiced: true });
    expect(root.querySelector<HTMLElement>('[data-practice-playhead]')?.style.left).toBe('25%');
  });

  it('pauses and resumes the practice with the student\'s own taps on the video, and ends the run when the video fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
    const root = await boot();
    await addFromLink(root);
    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.disabled).toBe(false));
    const transport = () => root.querySelector<HTMLElement>('[data-action="toggle-playback"]')?.dataset.playbackState;
    click(root, '[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(player().state).toBe(1));
    await settle();

    player().tap(2);
    await vi.waitFor(() => expect(transport()).toBe('paused'));
    player().tap(1);
    await vi.waitFor(() => expect(transport()).toBe('playing'));
    const songStopsBeforeError = harness.songStops;
    player().error(150);

    await vi.waitFor(() => expect(transport()).toBe('idle'));
    // The run itself ended, not only its transport: the session's stop reached the playback.
    expect(harness.songStops).toBeGreaterThan(songStopsBeforeError);
    expect(root.querySelector('[data-youtube-panel="blocked"]')).not.toBeNull();
    expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.disabled).toBe(true);
    // Without a title the panel asks for the link again instead of an MR search.
    expect(root.querySelector('[data-youtube-search]')).toBeNull();
    expect(root.querySelector('[data-youtube-repaste-hint]')).not.toBeNull();
  });

  // Redesign §7 R2-1 (2026-11-21): the video's own play button, pressed before the practice runs, starts it as the play
  // button under it does: the transport shows playing and the pass plays from its start.
  it('starts the practice from the start of the pass when the student plays the video itself before any play', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
    const root = await boot();
    await addFromLink(root);
    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.disabled).toBe(false));
    const transport = () => root.querySelector<HTMLElement>('[data-action="toggle-playback"]')?.dataset.playbackState;
    expect(transport()).toBe('idle');
    const callsBeforeTap = player().calls.length;

    player().tap(3);
    player().tap(1);

    await vi.waitFor(() => expect(transport()).toBe('playing'));
    await vi.waitFor(() => expect(player().state).toBe(1));
    const calls = player().calls.slice(callsBeforeTap);
    // The student's play is paused at once; then the app's start seeks to the pass start and plays.
    expect(calls[0]).toBe('pause');
    const seek = calls.indexOf('seek:0');
    expect(seek).toBeGreaterThan(0);
    expect(calls.indexOf('play', seek)).toBeGreaterThan(seek);
  });

  it('starts nothing for a play on the video itself while the app is in the background, and pauses the video', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
    const root = await boot();
    await addFromLink(root);
    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.disabled).toBe(false));
    const transport = () => root.querySelector<HTMLElement>('[data-action="toggle-playback"]')?.dataset.playbackState;
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    const callsBeforeTap = player().calls.length;

    player().tap(1);
    await settle();

    expect(transport()).toBe('idle');
    expect(player().calls.slice(callsBeforeTap)).toEqual(['pause']);
  });

  it('leaves Practice while the video still loads: the page changes, the microphone closes, and no failure is said', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
    FakeMainPlayer.becomesReady = false;
    const root = await boot();
    await addFromLink(root);
    await vi.waitFor(() => expect(FakeMainPlayer.created).toHaveLength(1));
    await vi.waitFor(() => expect(startedMonitor().onPitch).not.toBeNull());
    const monitorStops = startedMonitor().stops;

    click(root, '[data-action="open-library"]');

    await vi.waitFor(() => expect(currentView(root)).not.toBe('practice'));
    expect(startedMonitor().stops).toBe(monitorStops + 1);
    expect(root.textContent).not.toContain(uiFeedbackMessage('en', 'leave-recording-failed'));
    // Never ready: the app only removed it.
    expect(player().calls).toEqual(['destroy']);
  });

  it('pauses the YouTube video when the practice stops while it plays, before the player goes', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
    const root = await boot();
    await addFromLink(root);
    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.disabled).toBe(false));
    click(root, '[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(player().state).toBe(1));
    await settle();
    const callsWhilePlaying = player().calls.length;

    click(root, '[data-action="open-library"]');

    await vi.waitFor(() => expect(player().calls).toContain('destroy'));
    const afterStop = player().calls.slice(callsWhilePlaying);
    expect(afterStop.indexOf('pause')).toBeGreaterThanOrEqual(0);
    expect(afterStop.indexOf('pause')).toBeLessThan(afterStop.indexOf('destroy'));
  });

  it('keeps the practice paused when the student plays the video while the app is in the background, and pauses it again', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
    const root = await boot();
    await addFromLink(root);
    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.disabled).toBe(false));
    const transport = () => root.querySelector<HTMLElement>('[data-action="toggle-playback"]')?.dataset.playbackState;
    click(root, '[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(player().state).toBe(1));
    await settle();
    player().tap(2);
    await vi.waitFor(() => expect(transport()).toBe('paused'));
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    await settle();
    const callsWhileHidden = player().calls.length;

    // The student's play lands while the app is hidden.
    player().tap(1);
    await settle();

    expect(transport()).toBe('paused');
    expect(player().calls.slice(callsWhileHidden)).toContain('pause');
    await vi.waitFor(() => expect(player().state).toBe(2));
  });

  it('pauses the YouTube video when the audio engine is interrupted during a pass, and the run goes on after Resume', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
    const root = await boot();
    await addFromLink(root);
    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.disabled).toBe(false));
    const transport = () => root.querySelector<HTMLElement>('[data-action="toggle-playback"]')?.dataset.playbackState;
    click(root, '[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(player().state).toBe(1));
    await settle();
    const callsBeforeInterruption = player().calls.length;

    for (const interrupt of harness.songInterruptions) {
      interrupt();
    }
    await settle();

    expect(transport()).toBe('paused');
    expect(player().calls.slice(callsBeforeInterruption)).toContain('pause');
    await vi.waitFor(() => expect(player().state).toBe(2));
    click(root, '[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(player().state).toBe(1));
    await vi.waitFor(() => expect(transport()).toBe('playing'));
    // The video's end ends the pass: the run goes on to its next pass.
    await videoEnds();
    await vi.waitFor(() => expect(root.querySelector('.practice-stage')?.textContent).toMatch(/2\/3/), { timeout: 6_000 });
  });

  it('saves a take of a YouTube song under the song', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new TypeError('offline');
    }));
    const root = await boot();
    const song = await addFromLink(root);
    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-recording"]')?.disabled).toBe(false));

    // The record mode is on and the song plays, so its pass is recorded (redesign §6 "R3-1 개정: 녹음 모드").
    click(root, '[data-action="toggle-recording"]');
    click(root, '[data-action="confirm-start-recording"]');
    await vi.waitFor(() => expect(root.querySelector<HTMLElement>('[data-action="toggle-recording"]')?.dataset.recordingState).toBe('on'));
    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.disabled).toBe(false));
    click(root, '[data-action="toggle-playback"]');

    await vi.waitFor(() => expect(harness.recordingStarts).toHaveLength(1));
    expect(harness.recordingStarts[0]?.templateId).toBe(song.id);
  });

  // Redesign 2026-11 §6 "R3-1 구현 기준": a take of a YouTube song knows the player's time, key 0 and the rate the player used.
  describe('the take of one repeat of a YouTube song (redesign §6 R3-1)', () => {
    beforeEach(() => {
      vi.stubGlobal('Blob', NodeBlob);
      vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
      vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:bootstrap-take');
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
      harness.realisticRecording = true;
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    const buttonState = (root: HTMLElement) => root.querySelector<HTMLElement>('[data-action="toggle-recording"]')?.dataset.recordingState;

    /** Opens a new YouTube song, arms the record button and plays until the take records. */
    async function recordYouTubeTake(root: HTMLElement, tempoRate = 1, beforeRecording?: (song: PracticeTemplate) => Promise<void>): Promise<void> {
      const song = await addFromLink(root);
      await beforeRecording?.(song);
      await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.disabled).toBe(false));
      harness.appOptions?.onTempoRateChange?.(tempoRate);
      click(root, '[data-action="toggle-recording"]');
      click(root, '[data-action="confirm-start-recording"]');
      await vi.waitFor(() => expect(buttonState(root)).toBe('on'));
      click(root, '[data-action="toggle-playback"]');
      await vi.waitFor(() => expect(buttonState(root)).toBe('take-recording'));
      await vi.waitFor(() => expect(player().state).toBe(1));
      await settle();
    }

    /** Waits until the take is saved, then pauses in the rest after it, so the next pass records no other take. */
    async function takeSaved(root: HTMLElement) {
      await vi.waitFor(async () => expect(await harness.realStore?.listRecordings()).toHaveLength(1), { timeout: 6_000 });
      click(root, '[data-action="toggle-playback"]');
      // A take without a section opens the result page at the pause; a section take leaves Practice paused under its sheet.
      await vi.waitFor(() => expect(currentView(root) !== 'practice'
        || root.querySelector<HTMLElement>('[data-action="toggle-playback"]')?.dataset.playbackState === 'paused').toBe(true));
    }

    async function savedTake() {
      await vi.waitFor(async () => expect(await harness.realStore?.listRecordings()).toHaveLength(1));
      const recording = await harness.realStore?.getRecording(harness.takeRecordings[0].options.recordingId);
      if (!recording) {
        throw new Error('the take was not saved');
      }
      return recording;
    }

    it('saves the whole video at key 0 and the rate the player offers, with the time of the player on its samples', async () => {
      const root = await boot();
      await recordYouTubeTake(root, 0.75);
      await positionRead();
      player().timeSec = 50;
      startedMonitor().onPitch?.({ timestampMs: 9_000, frequencyHz: 440, note: 'A4', cents: 0, confidence: 0.9, voiced: true });

      await videoEnds();
      // The song repeats, so the take is saved at the end of its pass without a result (redesign §6 "R3-1 개정: 녹음 모드").
      await takeSaved(root);

      const take = await savedTake();
      expect(player().calls).toContain('rate:0.75');
      expect(take.take).toMatchObject({ mode: 'section', section: { startSec: 0, endSec: 200 }, semitones: 0, tempoRate: 0.75, source: 'youtube', reference: [] });
      expect(take.pitchSamples).toEqual([expect.objectContaining({ sourceTimeSec: 50 })]);
    });

    it('copies the guide reference made from an earlier take into the reference of the new take, through the real take path', async () => {
      const root = await boot();
      await recordYouTubeTake(root, 1, async (song) => {
        const onSaveTakeGuide = harness.appOptions?.onSaveTakeGuide;
        if (!onSaveTakeGuide) {
          throw new Error('the app has no guide writer');
        }
        const section = { startSec: 0, endSec: 200 };
        const guide = [{ timeSec: 20, midi: 62, origin: 'take' as const }, { timeSec: 24, midi: null, origin: 'take' as const }];
        await expect(onSaveTakeGuide(song.id, section, guide, true)).resolves.toBe('saved');
      });
      player().timeSec = 50;
      startedMonitor().onPitch?.({ timestampMs: 9_000, frequencyHz: 440, note: 'A4', cents: 0, confidence: 0.9, voiced: true });

      await videoEnds();
      // The song repeats, so the take is saved at the end of its pass without a result (redesign §6 "R3-1 개정: 녹음 모드").
      await takeSaved(root);

      const take = await savedTake();
      expect(take.take?.reference).toEqual([{ timeSec: 20, midi: 62, origin: 'take' }, { timeSec: 24, midi: null, origin: 'take' }]);
    });

    it('saves the rate 1 when the player cannot play the rate that was asked for', async () => {
      const root = await boot();
      await addFromLink(root);
      await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.disabled).toBe(false));
      // The song plays at 0.9, which the player does not offer: it plays at 1.
      harness.appOptions?.onTempoRateChange?.(0.9);
      click(root, '[data-action="toggle-recording"]');
      click(root, '[data-action="confirm-start-recording"]');
      await vi.waitFor(() => expect(buttonState(root)).toBe('on'));
      click(root, '[data-action="toggle-playback"]');
      await vi.waitFor(() => expect(buttonState(root)).toBe('take-recording'));
      await vi.waitFor(() => expect(player().state).toBe(1));
      await settle();

      await videoEnds();
      // The song repeats, so the take is saved at the end of its pass without a result (redesign §6 "R3-1 개정: 녹음 모드").
      await takeSaved(root);

      expect(player().calls).toContain('rate:1');
      expect((await savedTake()).take?.tempoRate).toBe(1);
    });

    it('saves a take of a video whose length was never told as a take without a section', async () => {
      const root = await boot();
      await addFromLink(root);
      await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.disabled).toBe(false));
      player().getDuration = () => 0;
      click(root, '[data-action="toggle-recording"]');
      click(root, '[data-action="confirm-start-recording"]');
      await vi.waitFor(() => expect(buttonState(root)).toBe('on'));
      click(root, '[data-action="toggle-playback"]');
      await vi.waitFor(() => expect(buttonState(root)).toBe('take-recording'));
      await vi.waitFor(() => expect(player().state).toBe(1));
      await settle();

      await videoEnds();
      await takeSaved(root);

      expect((await savedTake()).take).toMatchObject({ mode: 'free', section: null, source: null, passStartAudioMs: null });
    });

    // Redesign 2026-11 §6 R3-1 (ADV-F1): the rate saved is the one the player applied when the pass began to play.
    it('saves the rate the player applied when it was still loading at Play, once it is ready', async () => {
      FakeMainPlayer.becomesReady = false;
      const root = await boot();
      await addFromLink(root);
      await vi.waitFor(() => expect(FakeMainPlayer.created).toHaveLength(1));
      await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.disabled).toBe(false));
      harness.appOptions?.onTempoRateChange?.(0.75);
      click(root, '[data-action="toggle-recording"]');
      click(root, '[data-action="confirm-start-recording"]');
      await vi.waitFor(() => expect(buttonState(root)).toBe('on'));
      click(root, '[data-action="toggle-playback"]');
      await vi.waitFor(() => expect(harness.recordingStarts).toHaveLength(1));
      await settle();

      player().isReady = true;
      player().options.events.onReady({ target: player() });
      await vi.waitFor(() => expect(buttonState(root)).toBe('take-recording'));
      await vi.waitFor(() => expect(player().state).toBe(1));
      await settle();
      await videoEnds();
      // The song repeats, so the take is saved at the end of its pass without a result (redesign §6 "R3-1 개정: 녹음 모드").
      await takeSaved(root);

      expect(player().calls).toContain('rate:0.75');
      expect((await savedTake()).take?.tempoRate).toBe(0.75);
    });

    // The length of the video that was shown before must not be taken for the length of the next one.
    it('does not give a take of a video of unknown length the length told for the video before it', async () => {
      const root = await boot();
      const first = await addFromLink(root);
      await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.disabled).toBe(false));
      // The first video tells its length (200 s) once it plays.
      click(root, '[data-action="toggle-playback"]');
      await vi.waitFor(async () => expect((await harness.realStore?.getTemplate(first.id))?.source.durationSec).toBe(200));
      click(root, '[data-action="toggle-playback"]');
      await vi.waitFor(() => expect(player().state).toBe(2));

      // A second video, whose length is never told.
      click(root, '[data-action="open-library"]');
      await vi.waitFor(() => expect(currentView(root)).toBe('home'));
      await addFromLink(root, 'abcdefghijk');
      await vi.waitFor(() => expect(FakeMainPlayer.created).toHaveLength(2));
      const second = FakeMainPlayer.created[1];
      second.getDuration = () => 0;
      second.getVideoUrl = () => 'https://www.youtube.com/watch?v=abcdefghijk';
      await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.disabled).toBe(false));
      click(root, '[data-action="toggle-recording"]');
      click(root, '[data-action="confirm-start-recording"]');
      await vi.waitFor(() => expect(buttonState(root)).toBe('on'));
      click(root, '[data-action="toggle-playback"]');
      await vi.waitFor(() => expect(buttonState(root)).toBe('take-recording'));
      await vi.waitFor(() => expect(second.state).toBe(1));
      await settle();
      await videoEnds(second);
      await takeSaved(root);

      expect((await savedTake()).take).toMatchObject({ mode: 'free', section: null });
      // The result of a take whose section was never known opens as the result page when the student stops.
      await vi.waitFor(() => expect(currentView(root)).toBe('result-audio'), { timeout: 6_000 });
    });

    it('deletes the take and says so when the video fails during it', async () => {
      const root = await boot();
      await recordYouTubeTake(root);

      player().error(150);
      // The run ends; the record mode stays on (redesign §6 "R3-1 개정: 녹음 모드").
      await vi.waitFor(() => expect(buttonState(root)).toBe('on'));
      await settle();

      expect(harness.takeRecordings[0]).toMatchObject({ stops: 0, discards: 1 });
      expect(await harness.realStore?.listRecordings()).toEqual([]);
      expect(root.querySelector('.practice-message')?.textContent).toBe(practiceRuntimeMessage('en', 'take-not-saved'));
    });
  });
});

// Redesign 2026-11 §7 "R2-2 구현 기준": main.ts listens for the AppShell plugin's share announcement before it reports
// the share handler ready on the booted first screen, takes the one kept share on each announcement and on the ready
// answer, and hands it to the app; on Android the add-song sheet asks the plugin's clipboard, never the web clipboard.
describe('main.ts: the Android share and clipboard (redesign §7 R2-2)', () => {
  const LINK = 'https://youtu.be/dQw4w9WgXcQ';
  let shellCalls: Array<{ call: string; screen: string }> = [];
  // The share the fake plugin keeps, and the clipboard it answers for.
  let kept: string | null = null;
  let clipboard: { has: boolean; text: string | null } = { has: false, text: null };
  let failTake = false;
  let nativePromise = vi.fn();

  beforeEach(() => {
    shellCalls = [];
    kept = null;
    clipboard = { has: false, text: null };
    failTake = false;
  });

  afterEach(() => {
    // Each booted app listens for the share announcement on the shared jsdom window; a later test never hears it.
    for (const [type, listener] of vi.mocked(window.addEventListener).mock.calls) {
      if (type === 'vocaldrill:share' && listener) {
        window.removeEventListener(type, listener);
      }
    }
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    Reflect.deleteProperty(navigator, 'permissions');
    Reflect.deleteProperty(navigator, 'clipboard');
  });

  /** The Android bridge with the AppShell plugin, which keeps one share and announces it once the app is ready, as native does. */
  function stubAndroidShell(): void {
    let shareReady = false;
    const announce = () => {
      if (shareReady && kept !== null) {
        window.dispatchEvent(new Event('vocaldrill:share'));
      }
    };
    nativePromise = vi.fn(async (plugin: string, method: string, options?: { ready?: boolean }) => {
      shellCalls.push({ call: `${plugin}.${method}:${JSON.stringify(options)}`, screen: bannerScreen() });
      switch (method) {
        case 'setShareHandlerReady':
          shareReady = options?.ready === true;
          announce();
          return undefined;
        case 'takeSharedText': {
          if (failTake) {
            throw new Error('plugin gone');
          }
          const text = kept;
          kept = null;
          return text === null ? {} : { text };
        }
        case 'hasClipboardText':
          return { value: clipboard.has };
        case 'readClipboardText':
          return clipboard.text === null ? {} : { text: clipboard.text };
        default:
          return undefined;
      }
    });
    vi.stubGlobal('Capacitor', {
      isNativePlatform: () => true,
      getPlatform: () => 'android',
      isPluginAvailable: (name: string) => name === 'AppShell',
      nativePromise
    });
    shareNow = (text) => {
      kept = text;
      announce();
    };
  }

  // A share arriving while the app runs, announced as native announces it.
  let shareNow: (text: string) => void = () => undefined;
  function share(text: string): void {
    shareNow(text);
  }

  const callsOf = (method: string) => shellCalls.filter((entry) => entry.call.startsWith(`AppShell.${method}:`));
  const linkField = (root: HTMLElement) => root.querySelector<HTMLInputElement>('[data-sheet="add-song"] input[name="youtube-link"]');
  const sheetShown = (root: HTMLElement) => root.querySelector<HTMLElement>('[data-sheet-layer="add-song"]')?.hidden === false;

  it('listens first, reports the share handler ready once on the booted Home, and opens a share kept before it on Home\'s sheet', async () => {
    stubAndroidShell();
    kept = LINK;

    const root = await boot();
    await vi.waitFor(() => expect(sheetShown(root)).toBe(true));

    expect(callsOf('setShareHandlerReady')).toEqual([{ call: 'AppShell.setShareHandlerReady:{"ready":true}', screen: 'home' }]);
    const listening = vi.mocked(window.addEventListener).mock.calls.findIndex(([type]) => type === 'vocaldrill:share');
    const ready = nativePromise.mock.calls.findIndex(([, method]) => method === 'setShareHandlerReady');
    expect(vi.mocked(window.addEventListener).mock.invocationCallOrder[listening]).toBeLessThan(nativePromise.mock.invocationCallOrder[ready]);
    expect(currentView(root)).toBe('home');
    expect(linkField(root)?.value).toBe(LINK);
    // The announcement and the ready answer each took once; only one of them found the share.
    await settle();
    expect(callsOf('takeSharedText')).toHaveLength(2);
    expect(callsOf('hasClipboardText')).toHaveLength(1);
  });

  it('opens a share announced later, and an announcement whose share was already taken changes nothing', async () => {
    stubAndroidShell();
    const root = await boot();
    expect(sheetShown(root)).toBe(false);

    share(`Watch ${LINK}`);
    await vi.waitFor(() => expect(linkField(root)?.value).toBe(`Watch ${LINK}`));
    const field = linkField(root);
    if (!field) {
      throw new Error('no link field');
    }
    field.value = 'typed by the student';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    window.dispatchEvent(new Event('vocaldrill:share'));
    await settle();

    expect(linkField(root)?.value).toBe('typed by the student');
    expect(callsOf('hasClipboardText')).toHaveLength(1);
  });

  it('says a failed take and opens nothing', async () => {
    stubAndroidShell();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const root = await boot();
    failTake = true;

    share(LINK);
    await settle();

    expect(sheetShown(root)).toBe(false);
    expect(warn).toHaveBeenCalledWith('Vocal Drill app shell: taking the shared text failed', expect.objectContaining({ message: 'AppShell.takeSharedText failed: plugin gone' }));
  });

  it('never listens for a share in the web build', async () => {
    const root = await boot();

    expect(vi.mocked(window.addEventListener).mock.calls.some(([type]) => type === 'vocaldrill:share')).toBe(false);
    window.dispatchEvent(new Event('vocaldrill:share'));
    await settle();
    expect(sheetShown(root)).toBe(false);
  });

  it('asks only the plugin clipboard on Android: whether it holds text as the sheet opens, its text on the tap', async () => {
    stubAndroidShell();
    clipboard = { has: true, text: 'https://example.com/' };
    const query = vi.fn(async () => {
      throw new Error('navigator.permissions must not be asked');
    });
    const readText = vi.fn(async () => {
      throw new Error('navigator.clipboard must not be read');
    });
    Object.defineProperty(navigator, 'permissions', { configurable: true, value: { query } });
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { readText } });
    const root = await boot();
    expect(harness.appOptions?.onReadClipboardText).toBeUndefined();

    click(root, '[data-action="open-youtube-link-sheet"]');
    await vi.waitFor(() => expect(root.querySelector('[data-action="open-copied-text"]')).not.toBeNull());
    expect(callsOf('hasClipboardText')).toEqual([{ call: 'AppShell.hasClipboardText:{}', screen: 'home' }]);
    expect(callsOf('readClipboardText')).toEqual([]);
    click(root, '[data-action="open-copied-text"]');
    await vi.waitFor(() => expect(linkField(root)?.value).toBe('https://example.com/'));

    expect(callsOf('readClipboardText')).toHaveLength(1);
    expect(root.querySelector('[data-youtube-link-message]')?.textContent).not.toBe('');
    expect(query).not.toHaveBeenCalled();
    expect(readText).not.toHaveBeenCalled();
  });

  it('gives the web build the web clipboard read and no app clipboard', async () => {
    await boot();

    expect(harness.appOptions?.onReadClipboardText).toBeTypeOf('function');
    expect(harness.appOptions?.nativeClipboard).toBeUndefined();
  });
});

describe('main.ts: the popular-song MR list (redesign §7 R2-3, R2-3d)', () => {
  const CATALOG_URL = MR_CATALOG_URL;
  const VIDEO = 'dQw4w9WgXcQ';
  /** The device's calendar date `days` from today as YYYY-MM-DD: a test list is never dated by a fixed date. */
  const dateInDays = (days: number): string => {
    const now = new Date();
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, 12);
    return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
  };
  // Inline, since this file may read no file: the Docker build runs it without the folders its context leaves out.
  const listText = (checked: unknown = dateInDays(0), items: unknown = [{ title: 'Song A', artist: 'Artist A', videoId: VIDEO }, { title: 'Song B', artist: 'Artist B' }, { title: 'Song C', artist: '' }]): string => JSON.stringify({ version: 1, updated: '2026-11-14', checked, items });
  const FIXTURE_TEXT = listText();
  // Only the song with a video is listed (owner feedback 2026-11-22); the two without stay in the file.
  const FIXTURE_LISTED = 1;

  /** A fetch that serves the list at its address and refuses anything else, as the YouTube title read is refused. */
  function serveCatalog(respond: () => Response | Promise<Response> = () => new Response(FIXTURE_TEXT, { status: 200 })) {
    const fetchSpy = vi.fn(async (input: string | URL | Request) => (String(input) === CATALOG_URL ? respond() : new Response('{}', { status: 404 })));
    vi.stubGlobal('fetch', fetchSpy);
    return fetchSpy;
  }
  const catalogFetches = (fetchSpy: ReturnType<typeof serveCatalog>) => fetchSpy.mock.calls.filter(([input]) => String(input) === CATALOG_URL);
  const entry = (root: HTMLElement) => root.querySelector('[data-sheet="add-song"] [data-action="open-mr-catalog"]');
  const rows = (root: HTMLElement) => root.querySelectorAll('[data-sheet="add-song"] [data-mr-catalog-row]');
  const loader = (): (() => Promise<unknown>) => {
    const load = harness.appOptions?.loadMrCatalog;
    if (!load) {
      throw new Error('main.ts gave the app no list loader');
    }
    return load;
  };

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('always has the entry, with no build flag, and reads the list of the catalog Pages project once for the whole run', async () => {
    const fetchSpy = serveCatalog();

    const root = await boot();
    click(root, '[data-action="open-youtube-link-sheet"]');
    expect(entry(root)).not.toBeNull();
    expect(harness.appOptions).not.toHaveProperty('mrCatalogAvailable');
    expect(catalogFetches(fetchSpy)).toEqual([]);
    click(root, '[data-action="open-mr-catalog"]');
    await vi.waitFor(() => expect(rows(root)).toHaveLength(FIXTURE_LISTED), COLD_BOOT_WAIT);
    click(root, '[data-action="close-mr-catalog"]');
    click(root, '[data-action="open-mr-catalog"]');
    await settle();

    expect(rows(root)).toHaveLength(FIXTURE_LISTED);
    expect(catalogFetches(fetchSpy)).toEqual([[CATALOG_URL, { credentials: 'omit' }]]);
  });

  it('reads the list from the catalog Pages project on the Android app too, never from another address', async () => {
    vi.stubGlobal('Capacitor', { isNativePlatform: () => true, getPlatform: () => 'android', isPluginAvailable: () => false });
    const fetchSpy = serveCatalog();
    await boot();

    await loader()();

    expect(fetchSpy.mock.calls.map(([input]) => String(input))).toEqual([CATALOG_URL]);
  });

  it('gives the list the check the app reads it with: bad songs and bad ids are dropped, the rest stays', async () => {
    serveCatalog(() => new Response(listText(dateInDays(0), [{ title: 'A', artist: 'B', videoId: 'short' }, { title: '', artist: '' }, { title: 'C', artist: '' }])));
    await boot();

    await expect(loader()()).resolves.toEqual({ version: 1, updated: '2026-11-14', checked: dateInDays(0), items: [{ title: 'A', artist: 'B' }, { title: 'C', artist: '' }] });
  });

  it.each([
    ['30 days ago, the last day it is used', -30],
    ['today', 0],
    ['tomorrow, a date still to come', 1]
  ])('uses a list checked %s', async (_name, days) => {
    serveCatalog(() => new Response(listText(dateInDays(days))));
    await boot();

    await expect(loader()()).resolves.toMatchObject({ checked: dateInDays(days), items: [{ title: 'Song A' }, { title: 'Song B' }, { title: 'Song C' }] });
  });

  it.each([
    ['a network failure', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['a response that is not OK', () => new Response('{}', { status: 404 })],
    ['a server error', () => new Response('oops', { status: 500 })],
    ['a response that is not OK though its body is a good list', () => new Response(FIXTURE_TEXT, { status: 404 })],
    ['a body that is not JSON', () => new Response('<!doctype html><title>app</title>', { status: 200 })],
    ['a list with another version', () => new Response(JSON.stringify({ version: 2, updated: '2026-11-14', checked: dateInDays(0), items: [{ title: 'A', artist: '' }] }))],
    ['a list with no items array', () => new Response(listText(dateInDays(0), {}))],
    ['a list with no checked date', () => new Response(JSON.stringify({ version: 1, updated: '2026-11-14', items: [{ title: 'Song A', artist: '', videoId: VIDEO }] }))],
    ['a list whose checked is not a date', () => new Response(listText('2026-02-30'))],
    ['a list checked 31 days ago', () => new Response(listText(dateInDays(-31)))],
    ['JSON that is no list', () => new Response('null')]
  ])('reads as a list that could not be read for %s, and the list screen says so with its retry', async (_name, respond) => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    serveCatalog(respond);
    const root = await boot();

    await expect(loader()()).resolves.toBeNull();
    click(root, '[data-action="open-youtube-link-sheet"]');
    click(root, '[data-action="open-mr-catalog"]');

    await vi.waitFor(() => expect(root.querySelector('[data-mr-catalog-status]')?.textContent).toBe(mrCatalogCopy('en').loadFailed), COLD_BOOT_WAIT);
    expect(root.querySelector('[data-action="retry-mr-catalog"]')).not.toBeNull();
  });

  it.each([
    ['a network failure', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['a body that is not JSON', () => new Response('<!doctype html>', { status: 200 })]
  ])('reports %s on the console, which is no message for the student', async (_name, respond) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    serveCatalog(respond);
    await boot();
    warn.mockClear();

    await expect(loader()()).resolves.toBeNull();

    expect(warn).toHaveBeenCalledExactlyOnceWith('Vocal Drill: the popular-song list could not be read', expect.any(Error));
  });

  it('adds the song of a row with a video to the store, and the same row finds that song again instead of adding another', async () => {
    serveCatalog();
    const root = await boot();
    click(root, '[data-action="open-youtube-link-sheet"]');
    click(root, '[data-action="open-mr-catalog"]');
    await vi.waitFor(() => expect(rows(root)).toHaveLength(FIXTURE_LISTED), COLD_BOOT_WAIT);

    click(root, '[data-mr-catalog-row="0"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('practice'), COLD_BOOT_WAIT);
    const stored = (await harness.realStore?.listTemplates())?.filter(isYouTubeTemplate) ?? [];
    expect(stored.map((song) => song.source.videoId)).toEqual([VIDEO]);

    click(root, '[data-action="open-library"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('home'), COLD_BOOT_WAIT);
    click(root, '[data-action="open-youtube-link-sheet"]');
    click(root, '[data-action="open-mr-catalog"]');
    await vi.waitFor(() => expect(rows(root)).toHaveLength(FIXTURE_LISTED), COLD_BOOT_WAIT);
    click(root, '[data-mr-catalog-row="0"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('practice'), COLD_BOOT_WAIT);

    const again = (await harness.realStore?.listTemplates())?.filter(isYouTubeTemplate) ?? [];
    expect(again.map((song) => song.id)).toEqual(stored.map((song) => song.id));
  });
});

// Redesign 2026-11 §6 "R3-1 구현 기준": the record button of a song waits for the next repeat and saves that one repeat as a
// take with how it was sung; a take that cannot reach the end of its pass is deleted. The recorder is a fake that writes a
// draft, saves with the take it is asked for at its stop and deletes the draft on a discard.
describe('main.ts: the take of one repeat (redesign §6 R3-1)', () => {
  const SECTION = { startSec: 5, endSec: 12, sourceDurationSec: 30 };
  const REFERENCE: ReferencePitchEvent[] = [
    { timeSec: 0, midi: 60, origin: 'manual' },
    { timeSec: 6, midi: 62, origin: 'manual' },
    { timeSec: 9, midi: 64, origin: 'manual' },
    { timeSec: 15, midi: 65, origin: 'manual' }
  ];
  const NOT_SAVED = practiceRuntimeMessage('en', 'take-not-saved');
  const ON_IDLE = practiceRuntimeMessage('en', 'record-on-idle');

  beforeEach(() => {
    vi.stubGlobal('Blob', NodeBlob);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:bootstrap-take');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    harness.realisticRecording = true;
    harness.templates = [warmupTemplate(), songTemplate({ segment: SECTION, referencePitches: REFERENCE })];
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(navigator, 'wakeLock');
  });

  function recordButton(root: HTMLElement): HTMLButtonElement {
    const button = root.querySelector<HTMLButtonElement>('[data-action="toggle-recording"]');
    if (!button) {
      throw new Error('the Practice screen has no record button');
    }
    return button;
  }

  /** Holds back the timers of the given delays, so a test fires them itself; every other timer runs as it is. */
  function captureTimers(...delays: number[]): Map<number, Array<() => void>> {
    const captured = new Map<number, Array<() => void>>(delays.map((delay) => [delay, []]));
    const realSetTimeout = window.setTimeout.bind(window);
    vi.spyOn(window, 'setTimeout').mockImplementation(((handler: TimerHandler, timeout?: number, ...args: unknown[]) => {
      const held = timeout === undefined ? undefined : captured.get(timeout);
      if (held && typeof handler === 'function') {
        held.push(handler as () => void);
        return 0;
      }
      return realSetTimeout(handler, timeout, ...args);
    }) as typeof window.setTimeout);
    return captured;
  }

  /** Records whether the text was ever put on the screen, also when it was gone again before a test looked. */
  function watchForText(root: HTMLElement, text: string): { appeared: () => boolean; stop: () => void } {
    let seen = false;
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        const added = Array.from(mutation.addedNodes).some((node) => node.textContent?.includes(text));
        if (added || (mutation.type === 'characterData' && mutation.target.textContent?.includes(text))) {
          seen = true;
        }
      }
    });
    observer.observe(root, { childList: true, subtree: true, characterData: true });
    return {
      appeared: () => {
        for (const mutation of observer.takeRecords()) {
          if (Array.from(mutation.addedNodes).some((node) => node.textContent?.includes(text))) {
            seen = true;
          }
        }
        return seen || (root.textContent ?? '').includes(text);
      },
      stop: () => observer.disconnect()
    };
  }

  /** A promise a test settles itself. */
  function gate(): { promise: Promise<void>; open: () => void } {
    let open: () => void = () => undefined;
    const promise = new Promise<void>((resolve) => {
      open = resolve;
    });
    return { promise, open };
  }

  const buttonState = (root: HTMLElement) => recordButton(root).dataset.recordingState;

  async function openSong(root: HTMLElement): Promise<void> {
    click(root, '[data-action="open-template"][data-template-id="s1"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('practice'));
    await vi.waitFor(() => expect(startedMonitor().onPitch).not.toBeNull());
    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.disabled).toBe(false));
  }

  /** The first press on an idle record button asks for the preflight confirmation. */
  async function pressRecord(root: HTMLElement): Promise<void> {
    click(root, '[data-action="toggle-recording"]');
    click(root, '[data-action="confirm-start-recording"]');
    await settle();
  }

  /** Turns the record mode on (redesign §6 "R3-1 개정: 녹음 모드"). */
  async function armTake(root: HTMLElement): Promise<void> {
    await pressRecord(root);
    await vi.waitFor(() => expect(buttonState(root)).toBe('on'));
  }

  const transport = (root: HTMLElement) => root.querySelector<HTMLElement>('[data-action="toggle-playback"]')?.dataset.playbackState;

  async function playSong(root: HTMLElement): Promise<void> {
    click(root, '[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(transport(root)).toBe('playing'));
    await settle();
  }

  /** Arms, plays and waits until the take records. */
  async function recordTake(root: HTMLElement): Promise<void> {
    await openSong(root);
    await armTake(root);
    await playSong(root);
    await vi.waitFor(() => expect(buttonState(root)).toBe('take-recording'));
  }

  const endPass = () => {
    const end = harness.songPassEnds.at(-1);
    if (!end) {
      throw new Error('no song pass is playing');
    }
    end();
  };

  const savedRecordings = async () => (await harness.realStore?.listRecordings()) ?? [];
  const leftDrafts = async () => (await harness.realStore?.listRecoverableRecordings()) ?? [];

  async function savedTake() {
    await vi.waitFor(async () => expect(await savedRecordings()).toHaveLength(1));
    const recording = await harness.realStore?.getRecording(harness.takeRecordings[0].options.recordingId);
    if (!recording) {
      throw new Error('the take was not saved');
    }
    return recording;
  }

  function sung(timestampMs: number): DetectedPitch {
    return { timestampMs, frequencyHz: 440, note: 'A4', cents: 0, confidence: 0.9, voiced: true };
  }

  it('turns the record mode on without recording, and a second press turns it off so a later play records nothing', async () => {
    const root = await boot();
    await openSong(root);

    await armTake(root);
    expect(practiceMessage(root)).toBe(ON_IDLE);
    expect(harness.recordingStarts).toHaveLength(0);
    click(root, '[data-action="toggle-recording"]');
    await vi.waitFor(() => expect(buttonState(root)).toBe('idle'));
    await playSong(root);

    expect(harness.recordingStarts).toHaveLength(0);
    expect(await savedRecordings()).toEqual([]);
    expect(root.textContent).not.toContain(ON_IDLE);
  });

  it('records the pass that starts next and saves it as a take of the section at the key and tempo it was sung', async () => {
    harness.templates = [warmupTemplate(), songTemplate({ segment: SECTION, referencePitches: REFERENCE, semitoneShift: 3, tempoRate: 0.8 })];
    const root = await boot();
    await openSong(root);
    await armTake(root);
    await playSong(root);
    await vi.waitFor(() => expect(buttonState(root)).toBe('take-recording'));
    harness.audioEngines[0].playbackPositionSec = 7.5;
    startedMonitor().onPitch?.(sung(1_000));

    endPass();
    await takeSheetShown(root);

    const take = await savedTake();
    expect(take.take).toMatchObject({
      mode: 'section',
      section: { startSec: 5, endSec: 12 },
      semitones: 3,
      tempoRate: 0.8,
      source: 'file',
      reference: [expect.objectContaining({ timeSec: 0 }), expect.objectContaining({ timeSec: 6 }), expect.objectContaining({ timeSec: 9 })]
    });
    // The source time is the song's own, whatever the key and tempo it was sung at.
    expect(take.pitchSamples).toEqual([expect.objectContaining({ sourceTimeSec: 7.5 })]);
    expect(await leftDrafts()).toEqual([]);
  });

  // Owner decision 2026-11-28: a moved range plays right there, but a take being recorded is not cut off.
  it('keeps the take recording when the range moves meanwhile, and the next pass plays the moved range', async () => {
    harness.templates = [warmupTemplate(), songTemplate({ segment: SECTION, referencePitches: REFERENCE, loopCount: 2, restSeconds: 0 })];
    const root = await boot();
    await recordTake(root);
    const played = harness.playedSegments.length;

    click(root, '[data-action="range-end-earlier"]');
    await settle();

    expect(harness.playedSegments).toHaveLength(played);
    expect(buttonState(root)).toBe('take-recording');
    expect(harness.recordingStarts).toHaveLength(1);
    // The note wins over the record line while it lasts (no record mode state change reveals it).
    expect(practiceMessage(root)).toBe(uiFeedbackMessage('en', 'queued-range'));
    endPass();
    await vi.waitFor(() => expect(harness.playedSegments).toHaveLength(played + 1));
    // The next take starts and the record line comes back over the note.
    await vi.waitFor(() => expect(harness.recordingStarts).toHaveLength(2));
    await vi.waitFor(() => expect(practiceMessage(root)).toBe(practiceRuntimeMessage('en', 'take-recording', { video: false })));
    expect(harness.playedSegments.at(-1)).toEqual({ startSec: 5, endSec: 11.9, sourceDurationSec: 30 });
    await vi.waitFor(async () => expect(await savedRecordings()).toHaveLength(1));
    expect(harness.playedStartSecs.at(-1)).toBeUndefined();
  });

  it('plays the moved range at once when the record mode is on but no take is recording, and records that pass', async () => {
    harness.templates = [warmupTemplate(), songTemplate({ segment: SECTION, referencePitches: REFERENCE, loopCount: 2 })];
    const root = await boot();
    await openSong(root);
    await armTake(root);
    expect(harness.playedSegments).toHaveLength(0);

    click(root, '[data-action="range-start-later"]');

    await vi.waitFor(() => expect(harness.playedSegments).toHaveLength(1));
    expect(harness.playedStartSecs[0]).toBeCloseTo(5.1, 6);
    await vi.waitFor(() => expect(buttonState(root)).toBe('take-recording'));
  });

  it('plays a moved end from A, not from five seconds before it, when the record mode is on, and saves the pass as a take of the moved section', async () => {
    harness.templates = [warmupTemplate(), songTemplate({ segment: { startSec: 5, endSec: 20, sourceDurationSec: 30 }, referencePitches: REFERENCE, loopCount: 2 })];
    const root = await boot();
    await openSong(root);
    await armTake(root);

    click(root, '[data-action="range-end-earlier"]');

    await vi.waitFor(() => expect(harness.playedSegments).toHaveLength(1));
    expect(harness.playedStartSecs).toEqual([5]);
    await vi.waitFor(() => expect(buttonState(root)).toBe('take-recording'));
    endPass();
    expect((await savedTake()).take?.section).toMatchObject({ startSec: 5, endSec: 19.9 });
  });

  it('plays the pass again from A and records it when the mode is turned on in the middle of a pass', async () => {
    harness.templates = [warmupTemplate(), songTemplate({ segment: SECTION, referencePitches: REFERENCE, loopCount: 2 })];
    const root = await boot();
    await openSong(root);
    await playSong(root);
    expect(harness.playedKeys).toHaveLength(1);

    await pressRecord(root);
    await vi.waitFor(() => expect(harness.recordingStarts).toHaveLength(1));
    await vi.waitFor(() => expect(buttonState(root)).toBe('take-recording'));
    await vi.waitFor(() => expect(harness.playedKeys).toHaveLength(2));
    expect(root.querySelector('.practice-stage')?.textContent).toMatch(/1\/2/);
    expect(transport(root)).toBe('playing');
    endPass();

    await vi.waitFor(async () => expect(await savedRecordings()).toHaveLength(1));
    expect((await savedTake()).take?.mode).toBe('section');
  });

  it('records the pass that is playing from A, keeping its number, when the mode is turned on in pass 2', async () => {
    harness.templates = [warmupTemplate(), songTemplate({ segment: SECTION, referencePitches: REFERENCE, loopCount: 3, restSeconds: 0 })];
    const root = await boot();
    await openSong(root);
    await playSong(root);
    endPass();
    await vi.waitFor(() => expect(harness.playedKeys).toHaveLength(2));
    await vi.waitFor(() => expect(root.querySelector('.practice-stage')?.textContent).toMatch(/2\/3/));

    await pressRecord(root);

    await vi.waitFor(() => expect(buttonState(root)).toBe('take-recording'));
    await vi.waitFor(() => expect(harness.playedKeys).toHaveLength(3));
    expect(root.querySelector('.practice-stage')?.textContent).toMatch(/2\/3/);
  });

  it('starts nothing when the mode is turned on while the practice is paused, and records from A at Play', async () => {
    const root = await boot();
    await openSong(root);
    await playSong(root);
    click(root, '[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(transport(root)).toBe('paused'));

    await armTake(root);
    await settle();

    expect(transport(root)).toBe('paused');
    expect(harness.recordingStarts).toHaveLength(0);
    expect(harness.playedKeys).toHaveLength(1);
    expect(practiceMessage(root)).toBe(ON_IDLE);
    click(root, '[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(buttonState(root)).toBe('take-recording'));
    expect(harness.playedKeys).toHaveLength(2);
  });

  it('resumes where the practice was paused when the mode is off', async () => {
    const root = await boot();
    await openSong(root);
    await playSong(root);
    click(root, '[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(transport(root)).toBe('paused'));

    click(root, '[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(transport(root)).toBe('playing'));
    await settle();

    expect(harness.playedKeys).toHaveLength(1);
    expect(harness.songSounding).toBe(true);
  });

  it('takes the key, tempo and range changed during the pass before it, not the ones that were playing', async () => {
    harness.templates = [warmupTemplate(), songTemplate({ segment: SECTION, referencePitches: REFERENCE, loopCount: 2 })];
    const root = await boot();
    await openSong(root);
    await playSong(root);

    harness.appOptions?.onSemitoneChange?.(1);
    harness.appOptions?.onSemitoneChange?.(1);
    harness.appOptions?.onTempoRateChange?.(0.75);
    await harness.appOptions?.onPracticeRangeChange?.('s1', { startSec: 6.5, endSec: 11, sourceDurationSec: 30 });
    // Turned on in the middle of the pass, the mode plays it again from A with what waited for the next pass.
    await pressRecord(root);
    await vi.waitFor(() => expect(buttonState(root)).toBe('take-recording'));
    endPass();
    await vi.waitFor(async () => expect(await savedRecordings()).toHaveLength(1));

    expect((await savedTake()).take).toMatchObject({
      section: { startSec: 6.5, endSec: 11 },
      semitones: 2,
      tempoRate: 0.75,
      reference: [expect.objectContaining({ timeSec: 6 }), expect.objectContaining({ timeSec: 9 })]
    });
  });

  it('measures where the pass started in the audio from the start of the recording', async () => {
    let nowMs = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => nowMs);
    let release: () => void = () => undefined;
    harness.playGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const root = await boot();
    await openSong(root);
    await armTake(root);
    click(root, '[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(buttonState(root)).toBe('take-recording'));

    // The recording runs while the pass is still being prepared: nothing of the song sounds yet, so a frame has no source time.
    harness.audioEngines[0].playbackPositionSec = null;
    startedMonitor().onPitch?.(sung(500));
    nowMs = 1_000_400;
    release();
    await settle();
    harness.audioEngines[0].playbackPositionSec = 6;
    startedMonitor().onPitch?.(sung(900));
    endPass();
    await takeSheetShown(root);

    const take = await savedTake();
    expect(take.take?.passStartAudioMs).toBe(400);
    expect(take.pitchSamples?.map((sample) => sample.sourceTimeSec)).toEqual([null, 6]);
  });

  // Redesign 2026-11 §6 R3-1 (ADV-F2): the recording of a take is prepared when the button is pressed, and the pass is
  // played only after the recorder runs, so the first sound is never missed and the pass starts at 0 ms or later.
  it('prepares the recording when the button is pressed and starts the recorder when the pass is decided', async () => {
    const root = await boot();
    await openSong(root);

    await armTake(root);

    expect(harness.recordingPrepares).toHaveLength(1);
    expect(harness.recordingStarts).toHaveLength(0);
    expect(harness.takeRecordings[0]).toMatchObject({ started: false, cancels: 0 });
    await playSong(root);
    await vi.waitFor(() => expect(harness.recordingStarts).toHaveLength(1));
    expect(harness.takeRecordings[0].started).toBe(true);
  });

  it('plays the pass only after the recorder reports that it runs, and saves the pass start as 0 ms or later', async () => {
    let nowMs = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => nowMs);
    const running = gate();
    harness.recorderStartedGate = running.promise;
    const root = await boot();
    await openSong(root);
    await armTake(root);
    click(root, '[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(harness.recordingStarts).toHaveLength(1));
    await settle();

    // The recorder was started but does not run yet: nothing of the song sounds.
    expect(harness.playedKeys).toEqual([]);
    expect(buttonState(root)).not.toBe('take-recording');
    nowMs = 1_000_300;
    running.open();
    await vi.waitFor(() => expect(buttonState(root)).toBe('take-recording'));
    await vi.waitFor(() => expect(harness.playedKeys).toHaveLength(1));
    endPass();
    await takeSheetShown(root);

    expect((await savedTake()).take?.passStartAudioMs).toBe(300);
  });

  it('gives up a take whose recorder does not run within two seconds, says so, plays the pass and saves nothing', async () => {
    const timers = captureTimers(2_000);
    harness.recorderStartedGate = new Promise<void>(() => undefined);
    const root = await boot();
    await openSong(root);
    await armTake(root);
    click(root, '[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(timers.get(2_000)).toHaveLength(1));
    await settle();
    expect(harness.playedKeys).toEqual([]);

    timers.get(2_000)?.[0]();
    await vi.waitFor(() => expect(harness.playedKeys).toHaveLength(1));
    await vi.waitFor(() => expect(harness.takeRecordings[0]?.discards).toBe(1));
    await settle();

    // The mode stays on: the next pass is recorded again (redesign §6 "R3-1 개정: 녹음 모드").
    expect(buttonState(root)).toBe('on');
    expect(practiceMessage(root)).toBe(practiceRuntimeMessage('en', 'take-start-too-slow'));
    expect(harness.takeRecordings[0]).toMatchObject({ stops: 0, discards: 1 });
    expect(transport(root)).toBe('playing');
    expect(await savedRecordings()).toEqual([]);
    expect(await leftDrafts()).toEqual([]);
  });

  it('shows the start failure and ends the take, and plays the pass, when the recorder reports an error', async () => {
    harness.recorderStartFailure = new Error('the recorder could not start');
    const root = await boot();
    await openSong(root);
    await armTake(root);

    click(root, '[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(buttonState(root)).toBe('idle'));
    await vi.waitFor(() => expect(harness.playedKeys).toHaveLength(1));
    await settle();

    expect(harness.takeRecordings[0]).toMatchObject({ stops: 0, discards: 1 });
    expect(await savedRecordings()).toEqual([]);
    expect(await leftDrafts()).toEqual([]);
  });

  it('releases what was prepared when the mode is turned off before any take, and starts nothing', async () => {
    const root = await boot();
    await openSong(root);
    await armTake(root);

    click(root, '[data-action="toggle-recording"]');
    await vi.waitFor(() => expect(buttonState(root)).toBe('idle'));
    await settle();
    await playSong(root);

    expect(harness.takeRecordings[0]).toMatchObject({ cancels: 1, started: false });
    expect(harness.recordingStarts).toHaveLength(0);
    expect(await leftDrafts()).toEqual([]);
  });

  it('releases what was prepared when the student leaves with the mode on', async () => {
    const root = await boot();
    await openSong(root);
    await armTake(root);

    click(root, '[data-action="open-library"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('home'));
    await settle();

    expect(harness.takeRecordings[0].cancels).toBe(1);
    expect(await leftDrafts()).toEqual([]);
  });

  it('releases the prepared recording and turns the mode off when the microphone fails with no take', async () => {
    const root = await boot();
    await openSong(root);
    await armTake(root);

    startedMonitor().onFailure?.(new Error(INTERNAL_ERROR_TEXT));
    await vi.waitFor(() => expect(buttonState(root)).toBe('idle'));
    await settle();

    expect(harness.takeRecordings[0].cancels).toBe(1);
    expect(await leftDrafts()).toEqual([]);
  });

  it('does not turn the mode on when the microphone is refused while the recording is prepared, and shows why', async () => {
    harness.recordingStartFailure = new DOMException('Permission denied', 'NotAllowedError');
    const root = await boot();
    await openSong(root);

    await pressRecord(root);
    await settle();

    expect(buttonState(root)).toBe('idle');
    expect(practiceMessage(root)).toBe(uiFeedbackMessage('en', 'microphone-recording'));
    expect(root.textContent).not.toContain(ON_IDLE);
    await playSong(root);
    expect(harness.recordingStarts).toHaveLength(0);
  });

  it('holds the record button while the recording is prepared', async () => {
    const prompt = gate();
    harness.recordingStartGate = prompt.promise;
    const root = await boot();
    await openSong(root);

    click(root, '[data-action="toggle-recording"]');
    click(root, '[data-action="confirm-start-recording"]');
    await settle();
    expect(recordButton(root).disabled).toBe(true);
    expect(buttonState(root)).toBe('idle');
    prompt.open();

    await vi.waitFor(() => expect(buttonState(root)).toBe('on'));
    expect(recordButton(root).disabled).toBe(false);
  });

  it('saves a recording sung without a song as a free take', async () => {
    const root = await boot();
    click(root, '[data-action="open-my-songs"]');
    click(root, '[data-warmup-row="w1"] [data-action="open-template"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('practice'));

    await pressRecord(root);
    await vi.waitFor(() => expect(buttonState(root)).toBe('recording'));
    click(root, '[data-action="toggle-recording"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('result-audio'));

    expect((await savedTake()).take).toMatchObject({ mode: 'free', section: null, source: null, reference: [], passStartAudioMs: null });
  });

  it('deletes the take and says so when the record button is pressed while it records', async () => {
    const root = await boot();
    await recordTake(root);

    click(root, '[data-action="toggle-recording"]');
    await vi.waitFor(() => expect(buttonState(root)).toBe('idle'));
    await settle();

    expect(harness.takeRecordings[0]).toMatchObject({ stops: 0, discards: 1 });
    expect(await savedRecordings()).toEqual([]);
    expect(await leftDrafts()).toEqual([]);
    expect(currentView(root)).toBe('practice');
    expect(practiceMessage(root)).toBe(NOT_SAVED);
    expect(root.querySelector('[data-sheet="take-review"]')).toBeNull();
    expect(transport(root)).toBe('playing');
  });

  it('deletes the take and says so when the practice is paused during it, and keeps the mode on', async () => {
    const root = await boot();
    await recordTake(root);

    click(root, '[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(transport(root)).toBe('paused'));
    await vi.waitFor(() => expect(harness.takeRecordings[0]?.discards).toBe(1));
    await vi.waitFor(() => expect(buttonState(root)).toBe('on'));

    expect(harness.takeRecordings[0]).toMatchObject({ stops: 0, discards: 1 });
    expect(await savedRecordings()).toEqual([]);
    expect(await leftDrafts()).toEqual([]);
    expect(practiceMessage(root)).toBe(NOT_SAVED);
    expect(root.querySelector('[data-sheet="take-review"]')).toBeNull();
  });

  it('deletes the take when the app goes to the background during it', async () => {
    const root = await boot();
    await recordTake(root);

    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(harness.takeRecordings[0]?.discards).toBe(1));
    await vi.waitFor(() => expect(buttonState(root)).toBe('on'));

    expect(harness.takeRecordings[0]).toMatchObject({ stops: 0, discards: 1 });
    expect(await savedRecordings()).toEqual([]);
    expect(await leftDrafts()).toEqual([]);
    expect(practiceMessage(root)).toBe(NOT_SAVED);
    expect(root.querySelector('[data-sheet="take-review"]')).toBeNull();
  });

  it('deletes the take when the system interrupts the song during it', async () => {
    const root = await boot();
    await recordTake(root);

    for (const interrupt of harness.songInterruptions) {
      interrupt();
    }
    await vi.waitFor(() => expect(harness.takeRecordings[0]?.discards).toBe(1));
    await vi.waitFor(() => expect(buttonState(root)).toBe('on'));

    expect(harness.takeRecordings[0]).toMatchObject({ stops: 0, discards: 1 });
    expect(await savedRecordings()).toEqual([]);
    expect(practiceMessage(root)).toBe(NOT_SAVED);
    expect(root.querySelector('[data-sheet="take-review"]')).toBeNull();
  });

  it('deletes the take without a notice when the student ends the practice during it', async () => {
    const root = await boot();
    await recordTake(root);
    const notice = watchForText(root, NOT_SAVED);

    click(root, '[data-action="open-library"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('home'));
    await vi.waitFor(() => expect(harness.takeRecordings[0].discards).toBe(1));
    await settle();

    expect(harness.takeRecordings[0].stops).toBe(0);
    expect(await savedRecordings()).toEqual([]);
    expect(await leftDrafts()).toEqual([]);
    // Not shown even for a moment: there is no screen for it.
    expect(notice.appeared()).toBe(false);
    notice.stop();
  });

  it('turns the mode off without a notice when the student ends the practice, and a later practice starts with it off', async () => {
    const root = await boot();
    await openSong(root);
    await armTake(root);
    const notice = watchForText(root, NOT_SAVED);

    click(root, '[data-action="open-library"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('home'));
    await openSong(root);
    await playSong(root);

    expect(buttonState(root)).toBe('idle');
    expect(harness.recordingStarts).toHaveLength(0);
    expect(notice.appeared()).toBe(false);
    notice.stop();
  });

  it('deletes the take when the microphone fails during it, and turns the mode off', async () => {
    const root = await boot();
    await recordTake(root);

    startedMonitor().onFailure?.(new Error(INTERNAL_ERROR_TEXT));
    await vi.waitFor(() => expect(buttonState(root)).toBe('idle'));
    await settle();

    expect(harness.takeRecordings[0]).toMatchObject({ stops: 0, discards: 1 });
    expect(await savedRecordings()).toEqual([]);
    expect(await leftDrafts()).toEqual([]);
    expect(transport(root)).toBe('idle');
    // The student stays on the Practice screen, so the take that was dropped is said so (the microphone notice is the retry gate).
    expect(root.textContent).toContain(NOT_SAVED);
  });

  it('turns the mode off with only the microphone notice when the microphone fails with no take', async () => {
    const root = await boot();
    await openSong(root);
    await armTake(root);

    startedMonitor().onFailure?.(new Error(INTERNAL_ERROR_TEXT));
    await vi.waitFor(() => expect(buttonState(root)).toBe('idle'));
    await settle();

    expect(harness.recordingStarts).toHaveLength(0);
    expect(root.textContent).not.toContain(NOT_SAVED);
    expect(root.textContent).not.toContain(ON_IDLE);
  });

  it('deletes a take that is still starting when its repeat is paused, and saves nothing', async () => {
    const running = gate();
    harness.recorderStartedGate = running.promise;
    const root = await boot();
    await openSong(root);
    await armTake(root);
    click(root, '[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(harness.recordingStarts).toHaveLength(1));

    // Paused while the recorder starts: the pass starts once the recorder runs and is paused at once.
    click(root, '[data-action="toggle-playback"]');
    await settle();
    running.open();
    await vi.waitFor(() => expect(harness.takeRecordings[0]?.discards).toBe(1));
    await vi.waitFor(() => expect(buttonState(root)).toBe('on'));

    // The recorder of a take that was cut off while it started is deleted, never finalized.
    expect(harness.takeRecordings[0].stops).toBe(0);
    expect(harness.songPauses).toBeGreaterThan(0);
    expect(transport(root)).toBe('paused');
    expect(await savedRecordings()).toEqual([]);
    expect(await leftDrafts()).toEqual([]);
  });

  it('deletes a take that is still starting when the student ends the practice, and plays no pass', async () => {
    const running = gate();
    harness.recorderStartedGate = running.promise;
    const root = await boot();
    await openSong(root);
    await armTake(root);
    click(root, '[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(harness.recordingStarts).toHaveLength(1));

    click(root, '[data-action="open-library"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('home'));
    running.open();
    await vi.waitFor(() => expect(harness.takeRecordings[0]?.discards).toBe(1));
    await settle();

    expect(harness.takeRecordings[0].stops).toBe(0);
    expect(harness.playedKeys).toEqual([]);
    expect(await savedRecordings()).toEqual([]);
    expect(await leftDrafts()).toEqual([]);
  });

  // Redesign 2026-11 §6 R3-1 (delta review D2): the hold of a pass for its recorder never overrides a later pause, resume or interruption.
  it('plays the pass when the student resumes it while it is still starting after a pause during the hold', async () => {
    const running = gate();
    const rendering = gate();
    harness.recorderStartedGate = running.promise;
    harness.playGate = rendering.promise;
    const root = await boot();
    await openSong(root);
    await armTake(root);
    click(root, '[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(harness.recordingStarts).toHaveLength(1));
    click(root, '[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(transport(root)).toBe('paused'));

    running.open();
    await vi.waitFor(() => expect(harness.playedKeys).toHaveLength(1));
    click(root, '[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(transport(root)).toBe('playing'));
    rendering.open();
    await settle();

    expect(transport(root)).toBe('playing');
    expect(harness.songSounding).toBe(true);
  });

  it('keeps the pass paused when the student pauses during the hold, and plays it when the student resumes after it started', async () => {
    const running = gate();
    harness.recorderStartedGate = running.promise;
    const root = await boot();
    await openSong(root);
    await armTake(root);
    click(root, '[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(harness.recordingStarts).toHaveLength(1));
    click(root, '[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(transport(root)).toBe('paused'));

    running.open();
    await vi.waitFor(() => expect(harness.playedKeys).toHaveLength(1));
    await settle();

    expect(transport(root)).toBe('paused');
    expect(harness.songSounding).toBe(false);
    click(root, '[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(transport(root)).toBe('playing'));
    await settle();
    expect(harness.songSounding).toBe(true);
  });

  it('plays the pass when the student pauses and resumes during the hold', async () => {
    const running = gate();
    harness.recorderStartedGate = running.promise;
    const root = await boot();
    await openSong(root);
    await armTake(root);
    click(root, '[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(harness.recordingStarts).toHaveLength(1));
    click(root, '[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(transport(root)).toBe('paused'));
    click(root, '[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(transport(root)).toBe('playing'));

    running.open();
    await vi.waitFor(() => expect(harness.playedKeys).toHaveLength(1));
    await settle();

    expect(transport(root)).toBe('playing');
    expect(harness.songSounding).toBe(true);
  });

  it('keeps the pass silent when the system interrupts the song during the hold, and plays it after the student resumes', async () => {
    const running = gate();
    harness.recorderStartedGate = running.promise;
    const root = await boot();
    await openSong(root);
    await armTake(root);
    click(root, '[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(harness.recordingStarts).toHaveLength(1));

    for (const interrupt of harness.songInterruptions) {
      interrupt();
    }
    await vi.waitFor(() => expect(transport(root)).toBe('paused'));
    running.open();
    await vi.waitFor(() => expect(harness.playedKeys).toHaveLength(1));
    await settle();

    expect(transport(root)).toBe('paused');
    expect(harness.songSounding).toBe(false);
    click(root, '[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(transport(root)).toBe('playing'));
    await settle();
    expect(harness.songSounding).toBe(true);
  });

  it('does not take the record button while the recorder starts', async () => {
    const running = gate();
    harness.recorderStartedGate = running.promise;
    const root = await boot();
    await openSong(root);
    await armTake(root);
    click(root, '[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(harness.recordingStarts).toHaveLength(1));
    await settle();

    expect(recordButton(root).disabled).toBe(true);
    running.open();
    await vi.waitFor(() => expect(buttonState(root)).toBe('take-recording'));
    expect(recordButton(root).disabled).toBe(false);
  });

  it('ends a take at the ten minute limit without saving it, and says so', async () => {
    const limits: Array<() => void> = [];
    const realSetTimeout = window.setTimeout.bind(window);
    vi.spyOn(window, 'setTimeout').mockImplementation(((handler: TimerHandler, timeout?: number, ...args: unknown[]) => {
      if (timeout === 10 * 60 * 1_000 && typeof handler === 'function') {
        limits.push(handler as () => void);
        return 0;
      }
      return realSetTimeout(handler, timeout, ...args);
    }) as typeof window.setTimeout);
    harness.templates = [warmupTemplate(), songTemplate({ segment: SECTION, referencePitches: REFERENCE, tempoRate: 0.5 })];
    const root = await boot();
    await recordTake(root);
    expect(limits).toHaveLength(1);

    limits[0]();
    await vi.waitFor(() => expect(buttonState(root)).toBe('idle'));

    expect(harness.takeRecordings[0]).toMatchObject({ stops: 0, discards: 1 });
    expect(await savedRecordings()).toEqual([]);
    expect(practiceMessage(root)).toBe(NOT_SAVED);
    expect(root.querySelector('[data-sheet="take-review"]')).toBeNull();
  });

  it('ends a warm-up recording at the ten minute limit and saves it', async () => {
    const limits: Array<() => void> = [];
    const realSetTimeout = window.setTimeout.bind(window);
    vi.spyOn(window, 'setTimeout').mockImplementation(((handler: TimerHandler, timeout?: number, ...args: unknown[]) => {
      if (timeout === 10 * 60 * 1_000 && typeof handler === 'function') {
        limits.push(handler as () => void);
        return 0;
      }
      return realSetTimeout(handler, timeout, ...args);
    }) as typeof window.setTimeout);
    const root = await boot();
    click(root, '[data-action="open-my-songs"]');
    click(root, '[data-warmup-row="w1"] [data-action="open-template"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('practice'));
    await pressRecord(root);
    await vi.waitFor(() => expect(buttonState(root)).toBe('recording'));

    limits[0]();
    await vi.waitFor(() => expect(currentView(root)).toBe('result-audio'));

    expect((await savedTake()).take?.mode).toBe('free');
  });

  it('shows the storage notice and does not turn the mode on when the take cannot be prepared for lack of storage', async () => {
    stubLowStorage();
    const root = await boot();
    await openSong(root);

    await pressRecord(root);
    await vi.waitFor(() => expect(practiceMessage(root)).toBe(uiFeedbackMessage('en', 'recording-storage-low')));

    expect(buttonState(root)).toBe('idle');
    expect(harness.recordingPrepares).toHaveLength(0);
    expect(harness.recordingStarts).toHaveLength(0);
    await playSong(root);
    expect(harness.recordingStarts).toHaveLength(0);
  });

  it('says the take was not saved when the recording cannot write during a take, with no other notice', async () => {
    const root = await boot();
    await recordTake(root);

    harness.takeRecordings[0].options.onFatalError?.(new Error(INTERNAL_ERROR_TEXT));
    await vi.waitFor(() => expect(buttonState(root)).toBe('idle'));
    await settle();

    expect(practiceMessage(root)).toBe(practiceRuntimeMessage('en', 'take-write-failed'));
    expect(practiceMessage(root)).not.toBe(uiFeedbackMessage('en', 'recording-write-failed'));
    expect(harness.takeRecordings[0].stops).toBe(0);
    expect(await savedRecordings()).toEqual([]);
  });

  /** Moves the key by that many semitones, a step at a time as the key buttons do. */
  function shiftKey(semitones: number): void {
    for (let step = 0; step < Math.abs(semitones); step += 1) {
      harness.appOptions?.onSemitoneChange?.(semitones > 0 ? 1 : -1);
    }
  }

  // Redesign 2026-11 §6 R3-1 (ADV-F3): a microphone failure always stops the practice, also when the take cannot be deleted.
  it('stops the practice when the microphone fails during a take, though the take could not be deleted', async () => {
    const root = await boot();
    await recordTake(root);
    harness.failRecordingDiscard = true;
    const songStops = harness.songStops;

    startedMonitor().onFailure?.(new Error(INTERNAL_ERROR_TEXT));
    await vi.waitFor(() => expect(harness.takeRecordings[0].discards).toBe(1));
    await vi.waitFor(() => expect(transport(root)).toBe('idle'));

    expect(harness.songStops).toBe(songStops + 1);
    expect(buttonState(root)).toBe('idle');
    // A take that could not be deleted is not "lost by a failed save": the recovery line is the one that tells it.
    expect(practiceMessage(root)).not.toBe(practiceRuntimeMessage('en', 'take-write-failed'));
    expect(practiceMessage(root)).toContain('Practice notes');
  });

  // Redesign 2026-11 §6 R3-1: a take is the pass as it was sung; changes made during it belong to the passes after it.
  it('saves the key, tempo and range of the pass that was sung, not the ones changed during it, with no rest between repeats', async () => {
    harness.templates = [warmupTemplate(), songTemplate({ segment: SECTION, referencePitches: REFERENCE, loopCount: 2, restSeconds: 0, semitoneShift: 1, tempoRate: 0.8 })];
    const root = await boot();
    await recordTake(root);

    shiftKey(3);
    harness.appOptions?.onTempoRateChange?.(0.5);
    await harness.appOptions?.onPracticeRangeChange?.('s1', { startSec: 8, endSec: 10, sourceDurationSec: 30 });
    // With the mode on the next pass is a take of its own, at what was changed (redesign §6 "R3-1 개정: 녹음 모드");
    // with no rest its pass waits until its recorder runs.
    const running = gate();
    harness.recorderStartedGate = running.promise;
    endPass();
    await vi.waitFor(() => expect(harness.recordingStarts).toHaveLength(2));
    await settle();
    expect(harness.playedKeys).toHaveLength(1);
    running.open();
    await vi.waitFor(() => expect(buttonState(root)).toBe('take-recording'));
    await vi.waitFor(() => expect(harness.playedKeys).toHaveLength(2));
    endPass();
    await takeSheetShown(root);

    const first = await harness.realStore?.getRecording(harness.takeRecordings[0].options.recordingId);
    expect(first?.take).toMatchObject({
      mode: 'section',
      section: { startSec: 5, endSec: 12 },
      semitones: 1,
      tempoRate: 0.8,
      reference: [expect.objectContaining({ timeSec: 0 }), expect.objectContaining({ timeSec: 6 }), expect.objectContaining({ timeSec: 9 })]
    });
    const second = await harness.realStore?.getRecording(harness.takeRecordings[1].options.recordingId);
    expect(second?.take).toMatchObject({ mode: 'section', section: { startSec: 8, endSec: 10 }, tempoRate: 0.5 });
  });

  // Redesign 2026-11 §6 R3-1 (NEW-1): only a section take is dropped when the write fails; a free recording keeps what was saved.
  it('keeps the saved part and says so when the write of a free recording fails', async () => {
    const root = await boot();
    click(root, '[data-action="open-my-songs"]');
    click(root, '[data-warmup-row="w1"] [data-action="open-template"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('practice'));
    await pressRecord(root);
    await vi.waitFor(() => expect(buttonState(root)).toBe('recording'));

    harness.takeRecordings[0].options.onFatalError?.(new Error(INTERNAL_ERROR_TEXT));
    await vi.waitFor(() => expect(buttonState(root)).toBe('idle'));
    await settle();

    expect(practiceMessage(root)).toBe(uiFeedbackMessage('en', 'recording-write-failed'));
    expect(practiceMessage(root)).not.toBe(practiceRuntimeMessage('en', 'take-write-failed'));
    expect(harness.takeRecordings[0].discards).toBe(0);
  });

  // Redesign 2026-11 §6 R3-1: a pause that fails in the background stops the song, and the take with it.
  it('deletes the take and says so when the pause in the background fails and the song is stopped', async () => {
    harness.failSongPause = true;
    const root = await boot();
    await recordTake(root);

    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(harness.takeRecordings[0]?.discards).toBe(1));
    await settle();

    // The run ended; the mode stays on (redesign §6 "R3-1 개정: 녹음 모드").
    expect(buttonState(root)).toBe('on');
    expect(harness.takeRecordings[0]).toMatchObject({ stops: 0, discards: 1 });
    expect(await savedRecordings()).toEqual([]);
    expect(await leftDrafts()).toEqual([]);
    expect(transport(root)).toBe('idle');
  });

  // Redesign 2026-11 §6 "R3-1 개정: 녹음 모드": a playback failure leaves the mode on, so the next Play records again.
  it('records the next run again after the pause in the background failed and stopped the song', async () => {
    harness.failSongPause = true;
    const root = await boot();
    await recordTake(root);
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(harness.takeRecordings[0]?.discards).toBe(1));
    await vi.waitFor(() => expect(transport(root)).toBe('idle'));
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));

    await playSong(root);

    await vi.waitFor(() => expect(buttonState(root)).toBe('take-recording'));
    expect(harness.recordingStarts).toHaveLength(2);
  });

  // Redesign 2026-11 §6 R3-1 (delta review D1): a write that fails while the take is being saved at its pass end loses the take.
  it('deletes the pieces and says the take was not saved when the storage write fails while the take is saved at its pass end', async () => {
    const root = await boot();
    await recordTake(root);
    harness.failRecordingFinalWrite = true;

    endPass();
    await vi.waitFor(() => expect(harness.takeRecordings[0].stops).toBe(1));
    await vi.waitFor(() => expect(practiceMessage(root)).toBe(practiceRuntimeMessage('en', 'take-write-failed')));
    await settle();

    expect(currentView(root)).toBe('practice');
    expect(buttonState(root)).toBe('idle');
    expect(await savedRecordings()).toEqual([]);
    expect(root.querySelector('[data-sheet="take-review"]')).toBeNull();
    expect(await leftDrafts()).toEqual([]);
  });

  // Redesign 2026-11 §6 R3-1 (delta review 2, E1 and E2): whatever fails while a section take is saved, the take is not
  // saved, its pieces are deleted where possible, and the one line the student reads is the take line.
  it('says the take was not saved when the save fails without a fatal write report, and deletes its pieces', async () => {
    const root = await boot();
    await recordTake(root);
    harness.failRecordingFinalSave = true;

    endPass();
    await vi.waitFor(() => expect(practiceMessage(root)).toBe(practiceRuntimeMessage('en', 'take-write-failed')));
    await settle();

    expect(currentView(root)).toBe('practice');
    expect(buttonState(root)).toBe('idle');
    expect(await savedRecordings()).toEqual([]);
    expect(await leftDrafts()).toEqual([]);
  });

  it.each([
    ['a fatal write report', 'failRecordingFinalWrite'],
    ['a refused final save', 'failRecordingFinalSave']
  ] as const)('says the take was not saved when %s is followed by a failed delete of its pieces, and leaves the draft to the recovery list', async (_case, failure) => {
    const root = await boot();
    await recordTake(root);
    harness[failure] = true;
    const store = harness.realStore;
    if (!store) {
      throw new Error('the store is not open');
    }
    vi.spyOn(store, 'discardRecordingDraft').mockRejectedValue(new Error('the pieces could not be deleted'));
    const loadsBefore = harness.recoverableListLoads;

    endPass();
    await vi.waitFor(() => expect(practiceMessage(root)).toBe(practiceRuntimeMessage('en', 'take-write-failed')));
    await settle();

    expect(currentView(root)).toBe('practice');
    expect(buttonState(root)).toBe('idle');
    expect(await savedRecordings()).toEqual([]);
    expect(await leftDrafts()).toHaveLength(1);
    // The draft that stayed is in the recovery list the student can open.
    expect(harness.recoverableListLoads).toBeGreaterThan(loadsBefore);
  });

  it('keeps the recovery line for a free recording whose save fails', async () => {
    const root = await boot();
    click(root, '[data-action="open-my-songs"]');
    click(root, '[data-warmup-row="w1"] [data-action="open-template"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('practice'));
    await pressRecord(root);
    await vi.waitFor(() => expect(buttonState(root)).toBe('recording'));
    harness.failRecordingFinalSave = true;

    click(root, '[data-action="toggle-recording"]');
    await vi.waitFor(() => expect(practiceMessage(root)).not.toBeFalsy());
    await settle();

    expect(practiceMessage(root)).not.toBe(practiceRuntimeMessage('en', 'take-write-failed'));
    expect(practiceMessage(root)).toContain('Practice notes');
  });

  it('reads the recovery list again after a song was deleted with its recordings', async () => {
    const root = await boot();
    const loadsBefore = harness.recoverableListLoads;

    click(root, '[data-action="open-my-songs"]');
    click(root, '[data-song-row="s1"] [data-action="toggle-song-row"]');
    click(root, '[data-action="request-delete-template"][data-template-id="s1"]');
    click(root, '[data-action="confirm-delete-template"]');

    await vi.waitFor(() => expect(harness.recoverableListLoads).toBe(loadsBefore + 1));
  });

  it('does not keep the screen awake while the mode is on with no take recording', async () => {
    const sentinel = { released: false, release: vi.fn(async () => undefined) };
    const request = vi.fn(async () => sentinel);
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request } });
    const root = await boot();
    await openSong(root);

    await armTake(root);

    expect(request).not.toHaveBeenCalled();
  });

  // Redesign 2026-11 §6 R3-2: the result of a section take is the sheet over Practice, shown when the student stops or the repeats end.
  describe('the result of a saved take (redesign §6 R3-2)', () => {
    const sheet = (root: HTMLElement) => root.querySelector('[data-sheet-layer="take-review"]');
    const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const closeSheet = (root: HTMLElement) => click(root, '[data-sheet="take-review"] [data-action="close-sheet"]');

    // Redesign 2026-11 §6 "R3-1 개정: 녹음 모드": the sheet waits for the student to stop, and shows the last saved take once.
    it('shows no sheet while the repeats go on, and shows the last saved take once when the student pauses', async () => {
      harness.templates = [warmupTemplate(), songTemplate({ segment: SECTION, referencePitches: REFERENCE, loopCount: 3, restSeconds: 0 })];
      const root = await boot();
      await recordTake(root);

      endPass();
      await vi.waitFor(async () => expect(await savedRecordings()).toHaveLength(1));
      await vi.waitFor(() => expect(harness.recordingStarts).toHaveLength(2));
      await vi.waitFor(() => expect(buttonState(root)).toBe('take-recording'));
      await pause(300);
      expect(sheet(root)).toBeNull();
      expect(transport(root)).toBe('playing');

      click(root, '[data-action="toggle-playback"]');
      await takeSheetShown(root);
      // The pass cut off by the pause is not a take; the sheet is of the one saved before it.
      expect(harness.takeRecordings[1]).toMatchObject({ stops: 0, discards: 1 });
      expect(await savedRecordings()).toHaveLength(1);
      expect(transport(root)).toBe('paused');
      closeSheet(root);
      expect(sheet(root)).toBeNull();

      // Play records the cut-off pass again from A; a pause with no new take shows no sheet.
      const playedBefore = harness.playedKeys.length;
      click(root, '[data-action="toggle-playback"]');
      await vi.waitFor(() => expect(buttonState(root)).toBe('take-recording'));
      expect(harness.playedKeys).toHaveLength(playedBefore + 1);
      expect(root.querySelector('.practice-stage')?.textContent).toMatch(/2\/3/);
      click(root, '[data-action="toggle-playback"]');
      await vi.waitFor(() => expect(harness.takeRecordings[2]?.discards).toBe(1));
      await pause(300);
      expect(sheet(root)).toBeNull();
    });

    const sheetTitle = (root: HTMLElement) => root.querySelector('[data-sheet="take-review"] .sheet-title, [data-sheet="take-review"] h2')?.textContent?.trim() ?? '';

    /** Records pass 1 of three with no rest and lets it end, so its take is saved and pass 2 records. */
    async function savedFirstOfThree(root: HTMLElement): Promise<void> {
      await recordTake(root);
      endPass();
      await vi.waitFor(async () => expect(await savedRecordings()).toHaveLength(1));
      await vi.waitFor(() => expect(harness.recordingStarts).toHaveLength(2));
      await vi.waitFor(() => expect(buttonState(root)).toBe('take-recording'));
    }

    it('keeps the end of the repeats on the line under the sheet of the last take', async () => {
      const root = await boot();
      await recordTake(root);

      endPass();
      await takeSheetShown(root);
      await settle();

      expect(practiceMessage(root)).toBe(practiceRuntimeMessage('en', 'complete'));
      expect(buttonState(root)).toBe('on');
    });

    // Redesign share revision, take video: the share button of the sheet through the real app, the wiring and its handlers.
    describe('sharing the take as a video', () => {
      const shareButton = (root: HTMLElement) => root.querySelector<HTMLButtonElement>('[data-sheet="take-review"] [data-action="take-share"]');

      async function sheetOfATake(): Promise<HTMLElement> {
        const root = await boot();
        await recordTake(root);
        endPass();
        await takeSheetShown(root);
        await settle();
        return root;
      }

      it.each([
        ['video/mp4', 'mp4'],
        ['video/webm', 'webm']
      ] as const)('hands the share port a %s file with the extension %s, the text with the link once and the title Vocal Drill', async (mimeType, extension) => {
        takeShareHarness.render = async () => ({ blob: new Blob(['video'], { type: mimeType }), mimeType, extension });
        const root = await sheetOfATake();

        shareButton(root)?.click();
        await vi.waitFor(() => expect(takeShareHarness.shares).toHaveLength(1));

        const { request } = takeShareHarness.shares[0];
        expect(request.mimeType).toBe(mimeType);
        expect(request.fileName).toMatch(new RegExp(`^vocal-drill-take-\\d{8}-\\d{4}\\.${extension}$`));
        expect(request.title).toBe('Vocal Drill');
        expect(request.text).toBe(`${takeShareCopy('en').takeShareText} ${PLAY_STORE_URL}`);
        expect(request.text.split(PLAY_STORE_URL)).toHaveLength(2);
        expect(request.file.size).toBeGreaterThan(0);
      });

      it('passes one signal to the renderer and to the share port, and the progress of the renderer to the sheet', async () => {
        takeShareHarness.render = async ({ options }) => {
          options.onProgress(42);
          await vi.waitFor(() => expect(root.querySelector('[data-take-share-progress]')?.textContent).toBe(takeShareCopy('en').making(42)));
          return { blob: new Blob(['video']), mimeType: 'video/mp4', extension: 'mp4' };
        };
        const root = await sheetOfATake();

        shareButton(root)?.click();
        await vi.waitFor(() => expect(takeShareHarness.shares).toHaveLength(1));

        expect(takeShareHarness.renders).toHaveLength(1);
        expect(takeShareHarness.shares[0].signal).toBe(takeShareHarness.renders[0].options.signal);
        expect(takeShareHarness.renders[0].input).toMatchObject({ locale: 'en', title: 'Chorus' });
      });

      it.each(['success', 'abort', 'error'] as const)('holds the screen on while the video is made and lets it off after a %s', async (ending) => {
        let acquired = 0;
        let released = 0;
        const request = vi.fn(async () => {
          acquired += 1;
          return { released: false, release: async () => { released += 1; } };
        });
        Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request } });
        const finish = gate();
        takeShareHarness.render = async ({ options }) => {
          options.signal.addEventListener('abort', finish.open);
          await finish.promise;
          if (ending === 'abort') {
            throw new DOMException('stopped', 'AbortError');
          }
          if (ending === 'error') {
            throw new Error('no format');
          }
          return { blob: new Blob(['video']), mimeType: 'video/mp4', extension: 'mp4' };
        };
        const root = await sheetOfATake();
        await vi.waitFor(() => expect(released).toBe(acquired));
        const before = { acquired, released };

        shareButton(root)?.click();
        await vi.waitFor(() => expect(acquired).toBe(before.acquired + 1));
        await settle();
        expect(released).toBe(before.released);

        if (ending === 'abort') {
          click(root, '[data-sheet="take-review"] [data-action="take-share-cancel"]');
        } else {
          finish.open();
        }
        await vi.waitFor(() => expect(released).toBe(before.released + 1));
        expect(acquired).toBe(before.acquired + 1);
      });
    });

    it('shows the last of the saved takes, not the first', async () => {
      harness.templates = [warmupTemplate(), songTemplate({ segment: SECTION, referencePitches: REFERENCE, loopCount: 3, restSeconds: 0 })];
      const root = await boot();
      await savedFirstOfThree(root);
      endPass();
      await vi.waitFor(async () => expect(await savedRecordings()).toHaveLength(2));
      await vi.waitFor(() => expect(buttonState(root)).toBe('take-recording'));

      click(root, '[data-action="toggle-playback"]');
      await takeSheetShown(root);

      expect(sheetTitle(root)).toMatch(/take 2$/);
    });

    it('shows no sheet for a take saved before the student left Practice', async () => {
      harness.templates = [warmupTemplate(), songTemplate({ segment: SECTION, referencePitches: REFERENCE, loopCount: 3, restSeconds: 0 })];
      const root = await boot();
      await savedFirstOfThree(root);

      click(root, '[data-action="open-library"]');
      await vi.waitFor(() => expect(currentView(root)).toBe('home'));
      await openSong(root);
      await playSong(root);
      click(root, '[data-action="toggle-playback"]');
      await vi.waitFor(() => expect(transport(root)).toBe('paused'));
      await pause(300);

      expect(sheet(root)).toBeNull();
    });

    it('waits for the next pause of the student after the app went to the background during a take', async () => {
      harness.templates = [warmupTemplate(), songTemplate({ segment: SECTION, referencePitches: REFERENCE, loopCount: 3, restSeconds: 0 })];
      const root = await boot();
      await savedFirstOfThree(root);

      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.waitFor(() => expect(harness.takeRecordings[1]?.discards).toBe(1));
      await pause(300);
      expect(sheet(root)).toBeNull();
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
      document.dispatchEvent(new Event('visibilitychange'));
      click(root, '[data-action="toggle-playback"]');
      await vi.waitFor(() => expect(buttonState(root)).toBe('take-recording'));
      click(root, '[data-action="toggle-playback"]');

      await takeSheetShown(root);
      expect(sheetTitle(root)).toMatch(/take 1$/);
    });

    it('shows no sheet when Play comes again before the pause has deleted the take, and shows it at the next pause', async () => {
      harness.templates = [warmupTemplate(), songTemplate({ segment: SECTION, referencePitches: REFERENCE, loopCount: 3, restSeconds: 0 })];
      const root = await boot();
      await savedFirstOfThree(root);
      const store = harness.realStore;
      if (!store) {
        throw new Error('the store is not open');
      }
      const deleting = gate();
      const discard = store.discardRecordingDraft.bind(store);
      vi.spyOn(store, 'discardRecordingDraft').mockImplementation(async (id: string) => {
        await deleting.promise;
        return discard(id);
      });

      click(root, '[data-action="toggle-playback"]');
      await vi.waitFor(() => expect(transport(root)).toBe('paused'));
      click(root, '[data-action="toggle-playback"]');
      await vi.waitFor(() => expect(transport(root)).toBe('playing'));
      deleting.open();
      await vi.waitFor(() => expect(buttonState(root)).toBe('take-recording'));
      await pause(300);
      expect(sheet(root)).toBeNull();

      click(root, '[data-action="toggle-playback"]');
      await takeSheetShown(root);
      expect(sheetTitle(root)).toMatch(/take 1$/);
    });

    it('goes on through a rest after a saved take without a sheet, and records the pass after it', async () => {
      harness.templates = [warmupTemplate(), songTemplate({ segment: SECTION, referencePitches: REFERENCE, loopCount: 3, restSeconds: 1 })];
      const root = await boot();
      await recordTake(root);

      endPass();
      await vi.waitFor(async () => expect(await savedRecordings()).toHaveLength(1));
      expect(sheet(root)).toBeNull();
      await vi.waitFor(() => expect(buttonState(root)).toBe('take-recording'), { timeout: 4_000 });

      expect(harness.recordingStarts).toHaveLength(2);
      expect(sheet(root)).toBeNull();
      expect(transport(root)).toBe('playing');
    });

    it('shows the sheet when the student pauses during a rest, and Play goes on with the rest and records the next pass', async () => {
      harness.templates = [warmupTemplate(), songTemplate({ segment: SECTION, referencePitches: REFERENCE, loopCount: 3, restSeconds: 2 })];
      const root = await boot();
      await recordTake(root);

      endPass();
      await vi.waitFor(async () => expect(await savedRecordings()).toHaveLength(1));
      click(root, '[data-action="toggle-playback"]');
      await takeSheetShown(root);
      expect(transport(root)).toBe('paused');
      closeSheet(root);

      const playedBefore = harness.playedKeys.length;
      click(root, '[data-action="toggle-playback"]');
      await vi.waitFor(() => expect(buttonState(root)).toBe('take-recording'), { timeout: 5_000 });
      expect(harness.playedKeys).toHaveLength(playedBefore + 1);
      expect(root.querySelector('.practice-stage')?.textContent).toMatch(/2\/3/);
    });

    it('leaves a finished practice finished after the last pass, so Play starts from the first pass', async () => {
      harness.templates = [warmupTemplate(), songTemplate({ segment: SECTION, referencePitches: REFERENCE, loopCount: 1, restSeconds: 0 })];
      const root = await boot();
      await recordTake(root);
      const passesBefore = harness.songPassEnds.length;

      endPass();
      await takeSheetShown(root);
      closeSheet(root);

      expect(transport(root)).toBe('idle');
      click(root, '[data-action="toggle-playback"]');
      await vi.waitFor(() => expect(transport(root)).toBe('playing'));
      await vi.waitFor(() => expect(harness.songPassEnds).toHaveLength(passesBefore + 1));
    });

    it('shows the result of the take just saved as a sheet that has no export or delete', async () => {
      const root = await boot();
      await recordTake(root);

      endPass();
      await takeSheetShown(root);

      expect(root.querySelector('[data-sheet="take-review"] [data-take-review]')).not.toBeNull();
      expect(root.querySelector('[data-sheet-layer="take-review"] [data-action="export-recording"]')).toBeNull();
    });

    it('says the take was not saved when the write fails, turns the mode off, goes on playing, and shows no sheet at the pause', async () => {
      harness.templates = [warmupTemplate(), songTemplate({ segment: SECTION, referencePitches: REFERENCE, loopCount: 3, restSeconds: 1 })];
      const root = await boot();
      await recordTake(root);
      harness.failRecordingFinalWrite = true;

      endPass();
      await vi.waitFor(() => expect(practiceMessage(root)).toBe(practiceRuntimeMessage('en', 'take-write-failed')));
      await settle();
      expect(sheet(root)).toBeNull();
      expect(buttonState(root)).toBe('idle');
      expect(transport(root)).toBe('playing');

      click(root, '[data-action="toggle-playback"]');
      await vi.waitFor(() => expect(transport(root)).toBe('paused'));
      await pause(300);
      expect(sheet(root)).toBeNull();
    });

    it('does not stop the practice when the take is saved, so closing the sheet leaves a practice to resume', async () => {
      const root = await boot();
      await recordTake(root);
      const stopsBefore = harness.songStops;

      endPass();
      await takeSheetShown(root);

      expect(harness.songStops).toBe(stopsBefore);
    });
  });

  // Redesign 2026-11 §6 "녹음·녹화 문구 개정": the words follow what is recorded. With the camera as the recording mode the
  // lines say 녹화, unless the start fell back to sound only, which they say as 녹음.
  describe('the words follow what is recorded, not the chosen mode', () => {
    beforeEach(() => {
      harness.stored = storedSettings({ language: 'ko' });
    });

    const label = (root: HTMLElement) => recordButton(root).querySelector('.transport-label')?.textContent;
    const spoken = (root: HTMLElement) => recordButton(root).getAttribute('aria-label');

    async function openWithCamera(): Promise<HTMLElement> {
      const root = await boot();
      await openSong(root);
      click(root, '[data-action="open-practice-settings"]');
      click(root, '[data-recording-mode="camera"]');
      click(root, '[data-sheet="practice-settings"] [data-sheet-control="close"]');
      return root;
    }

    it('says 녹음 when the camera fell back to sound only: the button, its name and the status lines', async () => {
      harness.recordingHasVideo = false;
      const root = await openWithCamera();
      expect(label(root)).toBe('녹화');

      await armTake(root);

      expect(label(root)).toBe('녹음 켬');
      expect(spoken(root)).toBe('녹음 끄기');
      expect(practiceMessage(root)).toBe('재생하면 A부터 녹음해요');
      await playSong(root);
      await vi.waitFor(() => expect(buttonState(root)).toBe('take-recording'));
      expect(label(root)).toBe('녹음 중');
      expect(spoken(root)).toBe('녹음 끄기');
      expect(practiceMessage(root)).toBe('녹음 중');
    });

    it('says 녹화 when the camera is recording: the button, its name and the status lines', async () => {
      harness.recordingHasVideo = true;
      const root = await openWithCamera();

      await armTake(root);

      expect(label(root)).toBe('녹화 켬');
      expect(spoken(root)).toBe('녹화 끄기');
      expect(practiceMessage(root)).toBe('재생하면 A부터 녹화해요');
      await playSong(root);
      await vi.waitFor(() => expect(buttonState(root)).toBe('take-recording'));
      expect(label(root)).toBe('녹화 중');
      expect(practiceMessage(root)).toBe('녹화 중');
    });

    it('goes back to the wording of the chosen mode once the record mode is off', async () => {
      harness.recordingHasVideo = false;
      const root = await openWithCamera();
      await armTake(root);
      expect(label(root)).toBe('녹음 켬');

      click(root, '[data-action="toggle-recording"]');
      await vi.waitFor(() => expect(buttonState(root)).toBe('idle'));

      expect(label(root)).toBe('녹화');
      expect(spoken(root)).toBe('녹화 켜기');
    });

    // A take that is saved makes main prepare the next one during the rest; one that is ready only after the record mode
    // went off must not tell the idle app what it holds.
    async function prepareNextTakeHeld(root: HTMLElement) {
      await armTake(root);
      await playSong(root);
      await vi.waitFor(() => expect(buttonState(root)).toBe('take-recording'));
      const prompt = gate();
      harness.recordingStartGate = prompt.promise;
      endPass();
      await vi.waitFor(() => expect(harness.recordingPrepares.length).toBeGreaterThan(1));
      return prompt;
    }

    /** A song of two repeats with a rest between them, so the next take is made ready during the rest. */
    const withRest = () => {
      harness.templates = [warmupTemplate(), songTemplate({ segment: SECTION, referencePitches: REFERENCE, loopCount: 2, restSeconds: 2 })];
    };

    const chooseMode = (root: HTMLElement, mode: 'audio' | 'camera') => {
      click(root, '[data-action="open-practice-settings"]');
      click(root, `[data-recording-mode="${mode}"]`);
      click(root, '[data-sheet="practice-settings"] [data-sheet-control="close"]');
    };

    it('does not keep what a late prepared take holds after the record mode went off: sound only reads 녹음 again', async () => {
      harness.recordingHasVideo = true;
      withRest();
      const root = await openWithCamera();
      const prompt = await prepareNextTakeHeld(root);
      click(root, '[data-action="toggle-recording"]');
      await vi.waitFor(() => expect(buttonState(root)).toBe('idle'));

      prompt.open();
      await settle();
      chooseMode(root, 'audio');

      expect(label(root)).toBe('녹음');
      expect(spoken(root)).toBe('녹음 켜기');
      click(root, '[data-action="toggle-recording"]');
      expect(root.querySelector('[data-action="confirm-start-recording"]')?.textContent).toBe('녹음 시작');
    });

    it('does not keep a fall back either: the camera reads 녹화 again once the mode went off', async () => {
      harness.recordingHasVideo = false;
      withRest();
      const root = await openWithCamera();
      const prompt = await prepareNextTakeHeld(root);
      click(root, '[data-action="toggle-recording"]');
      await vi.waitFor(() => expect(buttonState(root)).toBe('idle'));

      prompt.open();
      await settle();

      expect(label(root)).toBe('녹화');
      expect(spoken(root)).toBe('녹화 켜기');
    });

    it('does not carry a late prepared take of the left Practice into free singing', async () => {
      harness.recordingHasVideo = true;
      withRest();
      const root = await openWithCamera();
      const prompt = await prepareNextTakeHeld(root);
      click(root, '[data-action="open-library"]');
      await vi.waitFor(() => expect(currentView(root)).toBe('home'));
      click(root, '[data-action="start-free-sing"]');
      await vi.waitFor(() => expect(currentView(root)).toBe('practice'));

      prompt.open();
      await settle();
      chooseMode(root, 'audio');

      expect(label(root)).toBe('녹음');
      expect(spoken(root)).toBe('녹음 시작');
      click(root, '[data-action="toggle-recording"]');
      expect(root.querySelector('[data-action="confirm-start-recording"]')?.textContent).toBe('녹음 시작');
    });

    it.each([
      [false, '녹음을 저장하지 못했어요'],
      [true, '녹화를 저장하지 못했어요']
    ] as const)('says a take that could not be stored by what it recorded (video %s)', async (video, expected) => {
      harness.recordingHasVideo = video;
      const root = await openWithCamera();
      await armTake(root);
      await playSong(root);
      await vi.waitFor(() => expect(buttonState(root)).toBe('take-recording'));
      harness.failRecordingFinalWrite = true;

      endPass();

      // The failed save deletes the pieces in the store first: about 0.25 s here, past the default 1 s wait on a loaded CI runner.
      await vi.waitFor(() => expect(practiceMessage(root)).toBe(expected), { timeout: 5_000 });
    });
  });

  // Redesign §12-7 (H5b): Home's resume card draws the line of the newest take of what it resumes, through the real take
  // path, whatever way the take was stored and whenever the student comes back to Home.
  describe('the pitch line of the resume card after a take', () => {
    const resumeLine = (root: HTMLElement) => root.querySelector('[data-resume-card] [data-resume-pitch-line]');
    const sing = () => {
      const monitor = startedMonitor();
      monitor.onPitch?.({ timestampMs: 1_000, frequencyHz: 440, note: 'A4', cents: 0, confidence: 0.9, voiced: true });
      monitor.onPitch?.({ timestampMs: 1_100, frequencyHz: 494, note: 'B4', cents: 0, confidence: 0.9, voiced: true });
    };

    /** Home has read the takes of the resume song and found none, then the song opens in Practice and a take is sung. */
    async function singTakeFromHome(): Promise<HTMLElement> {
      harness.lastPractice = 's1';
      const root = await boot();
      // Home reads once the first paint is done: the resume card is there, its line is not, and the read is over.
      expect(root.querySelector('[data-resume-card]')).not.toBeNull();
      await settle(30);
      expect(resumeLine(root)).toBeNull();
      await recordTake(root);
      sing();
      return root;
    }

    it('draws the take of a song with no range, which is stored over the whole song', async () => {
      harness.templates = [warmupTemplate(), songTemplate({ segment: null, referencePitches: REFERENCE })];
      const root = await singTakeFromHome();

      endPass();
      const saved = await savedTake();
      expect(saved.take?.section).toEqual({ startSec: 0, endSec: 30 });
      await takeSheetShown(root);
      click(root, '[data-sheet="take-review"] [data-action="close-sheet"]');
      click(root, '[data-action="open-library"]');
      await vi.waitFor(() => expect(currentView(root)).toBe('home'));

      await vi.waitFor(() => expect(resumeLine(root)).not.toBeNull());
      expect(resumeLine(root)?.getAttribute('data-resume-pitch-line')).toBe(saved.id);
    });

    it('draws the take that was saved in a rest and never opened, after Practice was left in the middle of the run', async () => {
      harness.templates = [warmupTemplate(), songTemplate({ segment: SECTION, referencePitches: REFERENCE, loopCount: 2, restSeconds: 2 })];
      const root = await singTakeFromHome();

      // Pass 1 ends: its take is saved in the rest and waits for a result that is never opened, because Practice is left.
      endPass();
      const saved = await savedTake();
      click(root, '[data-action="open-library"]');
      await vi.waitFor(() => expect(currentView(root)).toBe('home'));

      await vi.waitFor(() => expect(resumeLine(root)?.getAttribute('data-resume-pitch-line')).toBe(saved.id));
    });
  });

  // Nothing disposes a booted app, so one that a test left in a rest would play its next pass into the test after it,
  // and that test would see a pass, a take and a prepared recording it never made. The two tests run one after the other.
  describe('an app left in a rest by the test before', () => {
    it('is left in a rest of a song of two repeats', async () => {
      harness.templates = [warmupTemplate(), songTemplate({ segment: SECTION, referencePitches: REFERENCE, loopCount: 2, restSeconds: 1 })];
      const root = await boot();
      await openSong(root);
      await playSong(root);
      endPass();
      await settle();
      expect(transport(root)).toBe('playing');
    });

    it('does not play its next pass into the next test when the rest ends', async () => {
      await boot();
      // Longer than the rest of the test before, so its timer has fired by now if it still runs.
      await new Promise((resolve) => {
        setTimeout(resolve, 1_300);
      });

      expect(harness.songPassEnds).toHaveLength(0);
      expect(harness.recordingPrepares).toHaveLength(0);
    });
  });
});

describe('main.ts: the range test (redesign §6 R3-4)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function frame(timestampMs: number, note: string): DetectedPitch {
    return { timestampMs, frequencyHz: 200, note, cents: 0, confidence: 0.9, voiced: true };
  }

  function sing(monitor: FakePitchMonitor, note: string, from: number, to: number): void {
    for (let at = from; at <= to; at += 10) {
      monitor.onPitch?.(frame(at, note));
    }
  }

  it('reads the live pitch with its own sink, stops the microphone when it ends, and writes the range with the other settings', async () => {
    harness.stored = storedSettings({ language: 'en' });
    const root = await boot();
    await openSettings(root);
    expect(root.querySelector('[data-range-summary-text]')).toBeNull();

    click(root, '[data-action="open-range-test"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('range-test'));
    await vi.waitFor(() => expect(root.querySelector('[data-range-test]')?.getAttribute('data-range-phase')).toBe('listening'));
    const monitor = startedMonitor();
    expect(monitor.starts).toBe(1);
    sing(monitor, 'G3', 0, 1_100);
    expect(root.querySelector('[data-range-cell="55"]')?.getAttribute('data-mark')).toBe('comfortable');
    click(root, '[data-action="range-done"]');
    sing(monitor, 'G4', 5_000, 6_100);
    click(root, '[data-action="range-done"]');
    await vi.waitFor(() => expect(root.querySelector('[data-range-test]')?.getAttribute('data-range-phase')).toBe('result'));
    expect(monitor.stops).toBeGreaterThan(0);

    click(root, '[data-action="close-range-test"].button-wide');
    await vi.waitFor(() => expect(currentView(root)).toBe('settings'));
    expect(root.querySelector('[data-range-summary-text]')?.textContent).toBe('Comfortable range G3 ~ G4');

    const stored = await harness.realStore?.getAppSettings();
    expect(stored?.rangeTests).toMatchObject([{ comfortLow: 55, comfortHigh: 67, strainHigh: null }]);
    expect(stored?.theme).toBe('light');
  });

  it('shows the microphone failure of the practice when the microphone ends during the test, and listens again after the retry', async () => {
    harness.stored = storedSettings({ language: 'en' });
    const root = await boot();
    await openSettings(root);
    click(root, '[data-action="open-range-test"]');
    await vi.waitFor(() => expect(root.querySelector('[data-range-test]')?.getAttribute('data-range-phase')).toBe('listening'));
    const monitor = startedMonitor();

    monitor.onFailure?.(new Error('Microphone track ended.'));

    await vi.waitFor(() => expect(root.querySelector('[data-range-test]')?.getAttribute('data-range-phase')).toBe('failed'));
    expect(root.querySelector('[data-range-gate]')).not.toBeNull();
    click(root, '[data-action="range-retry-microphone"]');
    await vi.waitFor(() => expect(root.querySelector('[data-range-test]')?.getAttribute('data-range-phase')).toBe('listening'));
  });

  it('reports a microphone that did not stop, and goes on', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    harness.stored = storedSettings({ language: 'en' });
    const root = await boot();
    await openSettings(root);
    click(root, '[data-action="open-range-test"]');
    await vi.waitFor(() => expect(root.querySelector('[data-range-test]')?.getAttribute('data-range-phase')).toBe('listening'));
    const monitor = startedMonitor();
    (monitor as unknown as { stop: () => Promise<void> }).stop = async () => {
      throw new Error('stop failed');
    };

    click(root, '[data-action="close-range-test"]');

    await vi.waitFor(() => expect(currentView(root)).toBe('settings'));
    await vi.waitFor(() => expect(warn).toHaveBeenCalledWith(expect.stringContaining('stopping the range test microphone'), expect.any(Error)));
    warn.mockRestore();
  });

  it('says the save failed on stage 2 and shows no range when the settings cannot be written', async () => {
    harness.stored = storedSettings({ language: 'en' });
    harness.failSettingsSaves = true;
    const root = await boot();
    await openSettings(root);
    click(root, '[data-action="open-range-test"]');
    await vi.waitFor(() => expect(root.querySelector('[data-range-test]')?.getAttribute('data-range-phase')).toBe('listening'));
    const monitor = startedMonitor();
    sing(monitor, 'G3', 0, 1_100);
    click(root, '[data-action="range-done"]');
    sing(monitor, 'G4', 5_000, 6_100);
    click(root, '[data-action="range-done"]');

    await vi.waitFor(() => expect(root.querySelector('[data-range-message]')?.textContent).toBe('Could not save. Press again.'));
    click(root, '[data-action="close-range-test"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('settings'));
    expect(root.querySelector('[data-range-summary-text]')).toBeNull();
    harness.failSettingsSaves = false;
    expect((await harness.realStore?.getAppSettings())?.rangeTests).toEqual([]);
  });
});

// redesign-2026-11.md §6 R4: the warm-up program through the wiring main.ts passes to the app: its call plays through
// the warm-up engine, its microphone is the pitch monitor, and its cap and records are saved with the settings.
describe('main.ts: the warm-up program (Redesign 2026-11 §6 R4)', () => {
  async function intoFirstKey(root: HTMLElement): Promise<void> {
    click(root, '[data-action="open-warmup-program"]');
    click(root, '[data-action="warmup-start"]');
    await vi.waitFor(() => expect(harness.programPreloads).toHaveLength(1));
    click(root, '[data-action="warmup-skip"]');
    await vi.waitFor(() => expect(harness.programPlays).toHaveLength(1));
  }

  afterEach(() => {
    // A program left running keeps rescheduling its tick on the jsdom timers, and a tick that fires after this file's
    // environment is torn down throws "window is not defined" (main CI, 2026-11-28). Leave it the way the student does.
    const app = document.querySelector<HTMLElement>('#app');
    if (app?.querySelector('[data-warmup-program]')) {
      click(app, '[data-action="close-warmup-program"]');
      if (app.querySelector('[data-action="warmup-quit-yes"]')) {
        click(app, '[data-action="warmup-quit-yes"]');
      }
    }
    window.history.replaceState(null, '', '/');
  });

  it('loads the sounds at the start, keeps the microphone off in the breathing and plays the call through the warm-up engine once the pattern starts', async () => {
    const root = await boot();
    click(root, '[data-action="open-warmup-program"]');
    click(root, '[data-action="warmup-start"]');
    await vi.waitFor(() => expect(harness.programPreloads).toHaveLength(1));
    expect(harness.programPreloads[0].length).toBeGreaterThan(10);
    expect(harness.monitors.every((monitor) => monitor.starts === 0)).toBe(true);

    click(root, '[data-action="warmup-skip"]');
    await vi.waitFor(() => expect(harness.programPlays).toHaveLength(1));

    expect(harness.monitors.filter((monitor) => monitor.starts > 0)).toHaveLength(1);
    expect(harness.programPlays[0].notes.map((note) => note.startSec)).toEqual([0, 0.75, 1.5, 2.25, 3]);
  });

  it('pauses when the engine reports the background or a system interruption, and stops the microphone', async () => {
    const root = await boot();
    await intoFirstKey(root);
    const monitor = harness.monitors.find((candidate) => candidate.starts > 0);

    harness.programPlays[0].onProgress({ type: 'interrupted' });

    expect(root.querySelector('[data-warmup-program]')?.getAttribute('data-warmup-phase')).toBe('paused');
    expect(monitor?.stops).toBe(1);
  });

  it('stops the sound and the microphone when "yes" leaves the program', async () => {
    const root = await boot();
    await intoFirstKey(root);
    const monitor = harness.monitors.find((candidate) => candidate.starts > 0);
    const stopsBefore = harness.warmupStops;

    click(root, '[data-action="close-warmup-program"]');
    expect(monitor?.stops).toBe(1);
    expect(harness.warmupStops).toBeGreaterThan(stopsBefore);
    click(root, '[data-action="warmup-quit-yes"]');

    await vi.waitFor(() => expect(currentView(root)).toBe('home'));
  });

  it('saves the cap with the other settings when stop here is pressed', async () => {
    const root = await boot();
    await intoFirstKey(root);

    click(root, '[data-action="warmup-stop-here"]');

    await vi.waitFor(() => expect(harness.settingsSaves.some((saved) => saved.warmupProgram.cap !== null)).toBe(true));
    const saved = harness.settingsSaves.find((candidate) => candidate.warmupProgram.cap !== null);
    expect(saved?.warmupProgram.cap?.midi).toBe(57);
    expect(saved?.language).toBe('en');
  });

  it('opens the program with the stored cap and says in the plan which step it leaves out', async () => {
    harness.stored = storedSettings({ warmupProgram: { cap: { midi: 57, changedOn: '2026-11-01' }, history: [] }, rangeTests: [{ comfortLow: 48, comfortHigh: 72, strainHigh: null, measuredAt: 1 }] });
    const root = await boot();

    click(root, '[data-action="open-warmup-program"]');

    expect([...root.querySelectorAll('.warmup-plan-step')].map((step) => step.getAttribute('data-skipped'))).toEqual(['false', 'false', 'false', 'true', 'false', 'false']);
  });

  it('hands the microphone to Practice when "연습하러 가기" opens the last song: its frames reach Practice', async () => {
    harness.templates = [warmupTemplate(), songTemplate()];
    harness.lastPractice = 's1';
    const root = await boot();
    await intoFirstKey(root);
    const monitor = harness.monitors.find((candidate) => candidate.starts > 0);
    if (!monitor) {
      throw new Error('the program started no microphone');
    }
    for (let step = 0; step < 5; step += 1) {
      click(root, '[data-action="warmup-skip"]');
      await settle();
    }
    await vi.waitFor(() => expect(root.querySelector('[data-warmup-program]')?.getAttribute('data-warmup-phase')).toBe('finished'));
    expect(monitor.stops).toBeGreaterThan(0);
    const startsBefore = monitor.starts;

    click(root, '[data-action="warmup-practice"]');

    await vi.waitFor(() => expect(currentView(root)).toBe('practice'));
    await vi.waitFor(() => expect(monitor.starts).toBeGreaterThan(startsBefore));
    monitor.onPitch?.({ timestampMs: 1_000, frequencyHz: 440, note: 'A4', cents: 0, confidence: 0.9, voiced: true });
    expect(root.querySelector('[data-live-note]')?.textContent).toBe('A4');
  });
});

describe('main.ts: one runtime locale for the settings and the practice wiring', () => {
  it('names a video added after Settings picked another language in that language', async () => {
    const root = await boot();
    await chooseLanguage(root, 'es');
    const add = harness.appOptions?.onAddYouTubeSong;
    if (!add) {
      throw new Error('main.ts rendered the app without the add-a-video handler');
    }

    const added = await add('dQw4w9WgXcQ');

    expect(added && 'name' in added ? added.name : null).toBe(youtubeVideoName('es'));
    expect(youtubeVideoName('es')).not.toBe(youtubeVideoName('en'));
  });
});
