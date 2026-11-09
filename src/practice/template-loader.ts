import { inspectLocalSource, type PracticeStartInput } from '../app-runtime';
import type { LocalAudioEngine } from '../audio/engine';
import type { PitchShiftCapability } from '../audio/pitch-shift';
import { builtinWarmupName, CatalogCopyError, uiFeedbackMessage, type AppLocale } from '../i18n/catalog';
import type { PracticeTemplate } from '../storage/local-store';
import { BUILTIN_WARMUP_ID, builtinWarmupTemplate, createWarmupTemplate, type WarmupTemplateInput } from './warmup-template';

export interface TemplateLoaderDependencies {
  store: {
    getTemplate(templateId: string): Promise<PracticeTemplate | null>;
    getSourceBlob(templateId: string): Promise<Blob | null>;
    saveTemplate(template: PracticeTemplate): Promise<void>;
    /** Returns the stored template with this id, creating it from the given one when none is stored. */
    ensureTemplate(template: PracticeTemplate): Promise<PracticeTemplate>;
  };
  audio: Pick<LocalAudioEngine, 'load' | 'unload' | 'getWaveformPeaks' | 'preflightPitchShift'>;
  /** Decodes, validates and saves a new song template (createStartPracticeHandler). */
  startPractice(input: PracticeStartInput): Promise<PracticeTemplate>;
  /** Makes a song template current: its decoded source and key/tempo capability are already loaded. */
  activateSong(template: PracticeTemplate, capability: PitchShiftCapability): void;
  activateWarmup(template: PracticeTemplate): void;
  /** The current interface locale; a warm-up started without a name and a new built-in warm-up get their name in it. */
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
  startWarmup(input: WarmupTemplateInput): Promise<PracticeTemplate | null>;
  /**
   * Opens the built-in warm-up (redesign §4 R1-4 목 풀기 시작), creating it under its fixed id the first time;
   * a stored one is opened as stored.
   */
  startBuiltinWarmup(options?: TemplateLoadOptions): Promise<PracticeTemplate | null>;
  inspectSource(source: File): Promise<{ durationSec: number; waveformPeaks: number[] } | null>;
  /** Reads the template to edit; null when it is missing. */
  editTemplate(templateId: string, options?: TemplateLoadOptions): Promise<PracticeTemplate | null | 'superseded'>;
  /** Loads the source of the template being edited; null when the template or its saved source is missing. */
  loadSourceForEditing(templateId: string): Promise<File | null | 'superseded'>;
  /**
   * Supersedes the pending operation without starting a new one, when the
   * student begins another view change. With a template id (the template is
   * being deleted), only an open or edit of that template is superseded.
   */
  cancelPending(templateId?: string): void;
}

/**
 * Owns every operation that changes the decoded audio target. Each operation
 * starts a new generation synchronously when it is called; an operation
 * superseded by a later one never activates its template and its result and
 * failure are ignored. Open and start operations then resolve null; edit
 * operations resolve 'superseded' because their null means a missing template
 * or source.
 */
export function createTemplateLoader(dependencies: TemplateLoaderDependencies): TemplateLoader {
  let generation = 0;
  // The saved template the latest operation opens or edits; null for a start, a warm-up or a source inspection.
  let generationTemplateId: string | null = null;
  const runLatest = async <T, S extends null | 'superseded'>(
    superseded: S,
    templateId: string | null,
    task: (isCurrent: () => boolean) => Promise<T | S>
  ): Promise<T | S> => {
    generation += 1;
    generationTemplateId = templateId;
    const own = generation;
    const isCurrent = () => own === generation;
    try {
      const result = await task(isCurrent);
      return isCurrent() ? result : superseded;
    } catch (error: unknown) {
      if (!isCurrent()) {
        return superseded;
      }
      throw error;
    }
  };
  const activateWarmup = (template: PracticeTemplate) => {
    // A song source still decoding must not become the engine source under a warm-up.
    dependencies.audio.unload();
    dependencies.activateWarmup(template);
  };
  const preflightAndActivate = async (template: PracticeTemplate, isCurrent: () => boolean): Promise<PracticeTemplate | null> => {
    const capability = await dependencies.audio.preflightPitchShift();
    if (!isCurrent()) {
      return null;
    }
    dependencies.activateSong(template, capability);
    return template;
  };

  return {
    openTemplate: (templateId, options) => runLatest(null, templateId, async (isCurrent) => {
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
      return preflightAndActivate(template, isCurrent);
    }),
    startPractice: (input) => runLatest(null, null, async (isCurrent) => {
      const template = await dependencies.startPractice(input);
      if (!isCurrent()) {
        return null;
      }
      return preflightAndActivate(template, isCurrent);
    }),
    startWarmup: (input) => runLatest(null, null, async (isCurrent) => {
      const template = createWarmupTemplate(input, { locale: dependencies.locale() });
      await dependencies.store.saveTemplate(template);
      if (!isCurrent()) {
        return null;
      }
      activateWarmup(template);
      return template;
    }),
    startBuiltinWarmup: (options) => runLatest(null, BUILTIN_WARMUP_ID, async (isCurrent) => {
      if (options?.awaitBefore) {
        await options.awaitBefore;
        if (!isCurrent()) {
          return null;
        }
      }
      const template = await dependencies.store.ensureTemplate(builtinWarmupTemplate(Date.now(), builtinWarmupName(dependencies.locale())));
      if (!isCurrent()) {
        return null;
      }
      activateWarmup(template);
      return template;
    }),
    inspectSource: (source) => runLatest(null, null, () => inspectLocalSource(source, dependencies.audio)),
    editTemplate: (templateId, options) => runLatest('superseded', templateId, async (isCurrent) => {
      if (options?.awaitBefore) {
        await options.awaitBefore;
        if (!isCurrent()) {
          return 'superseded';
        }
      }
      return dependencies.store.getTemplate(templateId);
    }),
    loadSourceForEditing: (templateId) => runLatest('superseded', templateId, async (isCurrent) => {
      const template = await dependencies.store.getTemplate(templateId);
      if (!isCurrent()) {
        return 'superseded';
      }
      const source = await dependencies.store.getSourceBlob(templateId);
      if (!isCurrent()) {
        return 'superseded';
      }
      if (!template || !source) {
        return null;
      }
      await dependencies.audio.load(source);
      return new File([source], template.source.name, { type: template.source.mimeType });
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
