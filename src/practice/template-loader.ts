import type { PracticeStartInput } from '../app-runtime';
import type { LocalAudioEngine } from '../audio/engine';
import type { PitchShiftCapability } from '../audio/pitch-shift';
import { CatalogCopyError, uiFeedbackMessage, type AppLocale } from '../i18n/catalog';
import { isYouTubeTemplate, type PracticeTemplate } from '../storage/local-store';

export interface TemplateLoaderDependencies {
  store: {
    getTemplate(templateId: string): Promise<PracticeTemplate | null>;
    getSourceBlob(templateId: string): Promise<Blob | null>;
    /** Returns the stored template with this id, creating it from the given one when none is stored. */
    ensureTemplate(template: PracticeTemplate): Promise<PracticeTemplate>;
    /** Returns the stored YouTube song of the template's video, creating it from the given one when none is stored. */
    ensureYouTubeTemplate(template: PracticeTemplate): Promise<{ template: PracticeTemplate; created: boolean }>;
  };
  audio: Pick<LocalAudioEngine, 'load' | 'unload' | 'getPitchShiftCapability'> & Partial<Pick<LocalAudioEngine, 'getWaveformPeaks'>>;
  /**
   * Saves the waveform of a decoded song whose stored waveform differs from it (redesign §5-5 파형, 2026-11-28), such
   * as the peak waveform stored before the loudness waveform. A failed save is the saver's to report.
   */
  saveWaveformPeaks?(template: PracticeTemplate, peaks: number[]): void;
  /** Decodes, validates and saves a new song template (createStartPracticeHandler). */
  startPractice(input: PracticeStartInput): Promise<PracticeTemplate>;
  /** Makes a song template current: its decoded source and key/tempo capability are already loaded. */
  activateSong(template: PracticeTemplate, capability: PitchShiftCapability): void;
  activateWarmup(template: PracticeTemplate): void;
  /**
   * Makes a YouTube song current (redesign §7 R2-1): it has no file to decode and no key capability to read. `created`
   * tells that this very open stored the song (a link, share or popular MR of a video not stored before).
   */
  activateYouTubeSong(template: PracticeTemplate, created: boolean): void;
  /** The current interface locale; a failure message is worded in it. */
  locale(): AppLocale;
}

export interface TemplateLoadOptions {
  /**
   * Settles before the template is read, such as its pending range saves
   * (Practice range fine-tune 4). The operation is the latest one from the
   * call on, so a newer operation meanwhile still wins. A rejection fails an
   * open with its error, such as a range save it must not open without
   * (redesign §4 R1-4 내 곡); the pending saves of a template never reject.
   */
  awaitBefore?: Promise<unknown>;
}

export interface TemplateLoader {
  openTemplate(templateId: string, options?: TemplateLoadOptions): Promise<PracticeTemplate | null>;
  startPractice(input: PracticeStartInput): Promise<PracticeTemplate | null>;
  /**
   * Opens the YouTube song of a video (redesign §7 R2-1 진입), adding it from the given template when no song of that
   * video is stored; a stored one is opened as stored.
   */
  addYouTubeSong(template: PracticeTemplate): Promise<PracticeTemplate | null>;
  /**
   * Supersedes the pending operation without starting a new one, when the
   * student begins another view change. With a template id (the template is
   * being deleted), only an open of that template is superseded.
   */
  cancelPending(templateId?: string): void;
}

/**
 * Owns every operation that changes the decoded audio target. Each operation
 * starts a new generation synchronously when it is called; an operation
 * superseded by a later one never activates its template and its result and
 * failure are ignored: the operation resolves null.
 */
export function createTemplateLoader(dependencies: TemplateLoaderDependencies): TemplateLoader {
  let generation = 0;
  // The saved template the latest open opens; null for a song start.
  let generationTemplateId: string | null = null;
  const runLatest = async <T>(
    templateId: string | null,
    task: (isCurrent: () => boolean) => Promise<T | null>
  ): Promise<T | null> => {
    generation += 1;
    generationTemplateId = templateId;
    const own = generation;
    const isCurrent = () => own === generation;
    try {
      const result = await task(isCurrent);
      return isCurrent() ? result : null;
    } catch (error: unknown) {
      if (!isCurrent()) {
        return null;
      }
      throw error;
    }
  };
  const activateWarmup = (template: PracticeTemplate) => {
    // A song source still decoding must not become the engine source under a warm-up.
    dependencies.audio.unload();
    dependencies.activateWarmup(template);
  };
  const activateYouTubeSong = (template: PracticeTemplate, created: boolean) => {
    // A file song decoded before must not stay the engine source, nor be analysed for this song (redesign §7 R2-1).
    dependencies.audio.unload();
    dependencies.activateYouTubeSong(template, created);
  };
  // A decoded song opens at once with the static capability of the device; a render failing later disables key and tempo then.
  const activateDecodedSong = (template: PracticeTemplate, isCurrent: () => boolean, checkWaveform: boolean): PracticeTemplate | null => {
    if (!isCurrent()) {
      return null;
    }
    const peaks = checkWaveform ? changedWaveform(template) : null;
    const shown = peaks ? withWaveform(template, peaks) : template;
    dependencies.activateSong(shown, dependencies.audio.getPitchShiftCapability());
    // Saved after the activation, which starts the song's saves from what is stored.
    if (peaks) {
      dependencies.saveWaveformPeaks?.(template, peaks);
    }
    return shown;
  };
  // The waveform of a saved file song's decode when the stored one differs, such as the old peak waveform; else null.
  const changedWaveform = (template: PracticeTemplate): number[] | null => {
    const source = template.source;
    const peaks = dependencies.audio.getWaveformPeaks?.();
    return !peaks || source.kind === 'youtube' || samePeaks(source.waveformPeaks, peaks) ? null : peaks;
  };

  return {
    openTemplate: (templateId, options) => runLatest(templateId, async (isCurrent) => {
      if (options?.awaitBefore) {
        await options.awaitBefore;
        if (!isCurrent()) {
          return null;
        }
      }
      const template = await dependencies.store.getTemplate(templateId);
      if (!isCurrent()) {
        return null;
      }
      if (!template) {
        throw new Error('저장된 템플릿을 찾을 수 없습니다.');
      }
      if (template.type === 'warmup') {
        activateWarmup(template);
        return template;
      }
      if (isYouTubeTemplate(template)) {
        activateYouTubeSong(template, false);
        return template;
      }
      const source = await dependencies.store.getSourceBlob(templateId);
      if (!isCurrent()) {
        return null;
      }
      if (!source) {
        throw new CatalogCopyError(uiFeedbackMessage(dependencies.locale(), 'template-source-missing'));
      }
      await dependencies.audio.load(source);
      if (!isCurrent()) {
        return null;
      }
      return activateDecodedSong(template, isCurrent, true);
    }),
    startPractice: (input) => runLatest(null, async (isCurrent) => {
      const template = await dependencies.startPractice(input);
      if (!isCurrent()) {
        return null;
      }
      return activateDecodedSong(template, isCurrent, false);
    }),
    addYouTubeSong: (song) => runLatest(null, async (isCurrent) => {
      const { template, created } = await dependencies.store.ensureYouTubeTemplate(song);
      if (!isCurrent()) {
        return null;
      }
      activateYouTubeSong(template, created);
      return template;
    }),
    cancelPending: (templateId) => {
      // Cancelling for another template leaves the pending operation and its target untouched.
      if (templateId === undefined || templateId === generationTemplateId) {
        generation += 1;
        generationTemplateId = null;
      }
    }
  };
}

function samePeaks(stored: readonly number[] | undefined, decoded: readonly number[]): boolean {
  return stored !== undefined && stored.length === decoded.length && stored.every((peak, index) => peak === decoded[index]);
}

function withWaveform(template: PracticeTemplate, peaks: number[]): PracticeTemplate {
  const source = template.source;
  return source.kind === 'youtube' ? template : { ...template, source: { ...source, waveformPeaks: peaks } };
}
