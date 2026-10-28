import { CatalogCopyError, recordingRecoveryMessage } from '../i18n/catalog';
import type { RuntimeLocale } from '../i18n/runtime-locale';
import type { LocalPracticeStore, LocalRecording } from '../storage/local-store';
import type { LocalPracticeApp, RenderAppOptions } from '../ui/app';

export type RecoveryWiringView = Pick<LocalPracticeApp, 'setRecoverableRecordings' | 'setRecoverableRecordingsUnavailable' | 'setPracticeMessage'>;

export interface RecoveryWiringDependencies {
  store: Pick<LocalPracticeStore, 'listRecoverableRecordings' | 'recoverRecording' | 'discardRecordingDraft' | 'getRecording'>;
  runtimeLocale: Pick<RuntimeLocale, 'current'>;
  // The app is created after the handlers it receives, so it is resolved when a handler runs.
  view(): RecoveryWiringView;
}

export type RecoveryWiringHandlers = Required<Pick<
  RenderAppOptions,
  'onRecoverRecording' | 'onDiscardRecoverableRecording' | 'onRetryRecoverableRecordings' | 'onOpenSavedRecording'
>>;

export interface RecoveryWiring {
  handlers: RecoveryWiringHandlers;
  /** Shows the list loaded at app start; a failure rejects, so the app shows the startup failure screen. */
  loadInitial(): Promise<void>;
  /** Reloads the list and resolves whether it loaded; when it did not, Home says the list is unavailable. */
  refresh(): Promise<boolean>;
  /**
   * Handles a recording that could not be finished: reloads the list, then,
   * unless the recording already failed fatally (its write failure stays the
   * message), says on Practice to recover the kept part from Home when it is
   * the current recording and rejects with that guidance as catalog copy.
   */
  failRecordingStop(cause: unknown, recording: { fatal(): boolean; current(): boolean }): Promise<void>;
}

/**
 * Connects the interrupted-recording list of Home to the store (Failure
 * visibility 4): a list that cannot be loaded is reported instead of the stale
 * one, and entering Home retries it. It also reads a saved recording for the
 * result view Settings opens (truthfulness 6), from local storage only.
 */
export function createRecoveryWiring(dependencies: RecoveryWiringDependencies): RecoveryWiring {
  const { store, view } = dependencies;
  const refresh = async (): Promise<boolean> => {
    let recordings: LocalRecording[];
    try {
      recordings = await store.listRecoverableRecordings();
    } catch {
      view().setRecoverableRecordingsUnavailable();
      return false;
    }
    view().setRecoverableRecordings(recordings);
    return true;
  };

  return {
    handlers: {
      onRecoverRecording: (recordingId) => store.recoverRecording(recordingId),
      onDiscardRecoverableRecording: async (recordingId) => {
        await store.discardRecordingDraft(recordingId);
        // The draft is discarded; the app says the list could not be refreshed.
        return await refresh() ? undefined : 'list-refresh-failed';
      },
      onRetryRecoverableRecordings: () => {
        void refresh();
      },
      onOpenSavedRecording: (recordingId) => store.getRecording(recordingId)
    },
    loadInitial: async () => {
      view().setRecoverableRecordings(await store.listRecoverableRecordings());
    },
    refresh,
    failRecordingStop: async (cause, recording) => {
      await refresh();
      if (recording.fatal()) {
        return;
      }
      const failure = new CatalogCopyError(recordingRecoveryMessage(dependencies.runtimeLocale.current()), { cause });
      if (recording.current()) {
        view().setPracticeMessage(failure.message);
      }
      throw failure;
    }
  };
}
