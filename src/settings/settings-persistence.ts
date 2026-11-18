import type { AppSettings, LocalPracticeStore } from '../storage/local-store';

export type SettingsField =
  | 'theme'
  | 'language'
  | 'adConsent'
  | 'microphoneCalibrationCents'
  | 'noteNotation'
  | 'showReference'
  | 'wholeSongRecording'
  | 'rangeTests'
  | 'warmupProgram'
  | 'onboardingCompleted'
  | 'practiceVisited';

export interface SettingsPersistenceDependencies {
  store: Pick<LocalPracticeStore, 'saveAppSettings'>;
  /** The settings stored when the app started. */
  stored: AppSettings;
  /** Applies the stored value of a field whose save failed to the app and the runtime. */
  revert(field: SettingsField, stored: AppSettings): void;
  /** Says the change of a field was not saved, on the view the student is on. */
  reportFailure(field: SettingsField): void;
}

export interface SettingsPersistence {
  /**
   * Saves a change the app already applied. Settles once the save attempt is
   * over with whether it was stored; a failure is reverted and reported, never
   * rejected.
   */
  change<K extends SettingsField>(field: K, value: AppSettings[K]): Promise<boolean>;
}

/**
 * Saves settings changes one at a time (Failure visibility 2). Each save
 * writes the last stored settings plus its own field, built when it runs, so
 * a failed field never reaches the store through a later save. A change of a
 * field whose save is still queued replaces the queued value, so rapid
 * changes save only the latest one. A failed save reverts its field to the
 * last stored value unless a newer change of that field is queued.
 */
export function createSettingsPersistence(dependencies: SettingsPersistenceDependencies): SettingsPersistence {
  let lastStored: AppSettings = { ...dependencies.stored };
  const requested: Partial<Pick<AppSettings, SettingsField>> = {};
  // Changes whose save has not started yet, by field.
  const queued = new Map<SettingsField, Promise<boolean>>();
  let queue: Promise<void> = Promise.resolve();
  let unsettledSaves = 0;

  const save = async (field: SettingsField): Promise<boolean> => {
    queued.delete(field);
    const payload: AppSettings = { ...lastStored, [field]: requested[field] };
    try {
      await dependencies.store.saveAppSettings(payload);
    } catch {
      if (!queued.has(field)) {
        dependencies.revert(field, lastStored);
        dependencies.reportFailure(field);
      }
      return false;
    }
    lastStored = payload;
    return true;
  };

  return {
    change: (field, value) => {
      requested[field] = value;
      const pending = queued.get(field);
      if (pending) {
        return pending;
      }
      let job: Promise<boolean>;
      if (unsettledSaves === 0) {
        job = save(field);
      } else {
        job = queue.then(() => save(field));
        queued.set(field, job);
      }
      unsettledSaves += 1;
      const settled = () => {
        unsettledSaves -= 1;
      };
      // The caller receives the job and its outcome; the queue only waits for it to settle.
      queue = job.then(settled, settled);
      return job;
    }
  };
}
