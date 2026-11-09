import { validateRestSeconds } from '../domain/models';
import { buildWarmup, type WarmupDirection, type WarmupKind } from '../domain/music';
import { warmupDefaultName, type AppLocale } from '../i18n/catalog';
import type { PracticeTemplate } from '../storage/local-store';

export interface WarmupTemplateInput {
  kind: WarmupKind;
  root?: string;
  startNote?: string;
  highestNote?: string;
  stepDegrees?: number;
  direction?: WarmupDirection;
  bpm: number;
  passes: number;
  restSeconds: number;
  name?: string;
}

export interface WarmupTemplateDependencies {
  /** The locale a missing name is composed in (Piano scale warm-up contract 9). */
  locale: AppLocale;
  createId?: () => string;
  now?: () => number;
}

/** The values the warm-up editor shows for a saved warm-up. */
export type WarmupEditorValues = Required<Pick<WarmupTemplateInput, 'startNote' | 'highestNote' | 'stepDegrees' | 'direction' | 'name'>>
  & Pick<WarmupTemplateInput, 'bpm' | 'passes' | 'restSeconds'>
  & { kind: 'scale' };

export function createWarmupTemplate(
  input: WarmupTemplateInput,
  dependencies: WarmupTemplateDependencies
): PracticeTemplate {
  const warmup = buildWarmup(input);
  const rest = validateRestSeconds(input.restSeconds);
  if (!rest.ok) {
    throw new Error(rest.message);
  }
  const createId = dependencies.createId ?? crypto.randomUUID.bind(crypto);
  const now = dependencies.now ?? Date.now;
  const timestamp = now();
  const name = input.name?.trim() || warmupDefaultName(dependencies.locale, warmup);
  return {
    id: createId(),
    name,
    type: 'warmup',
    source: {
      name: 'app-generated-reference',
      mimeType: 'application/x-vocal-warmup',
      durationSec: warmup.notes.length * warmup.noteDurationSec * input.passes + Math.max(0, input.passes - 1) * input.restSeconds,
      sizeBytes: 0,
      decodeStatus: 'ready',
      blobKey: null
    },
    segment: null,
    semitoneShift: 0,
    loopCount: input.passes,
    restSeconds: input.restSeconds,
    warmup: {
      kind: 'scale',
      root: warmup.startNote,
      startNote: warmup.startNote,
      highestNote: warmup.highestNote,
      stepDegrees: warmup.stepDegrees,
      direction: warmup.direction,
      bpm: input.bpm,
      passes: input.passes
    },
    createdAt: timestamp,
    updatedAt: timestamp
  };
}

/** The id of the one warm-up the app ships with (redesign §4 R1-4 목 풀기 시작). */
export const BUILTIN_WARMUP_ID = 'builtin-warmup';

/**
 * The built-in warm-up: the warm-up editor default (C3–C4 by 2nds, up and
 * down, 80 BPM, 3 passes, 2 s rest) under the fixed id, named as given.
 */
export function builtinWarmupTemplate(now: number, name: string): PracticeTemplate {
  const template = createWarmupTemplate(
    { kind: 'scale', startNote: 'C3', highestNote: 'C4', stepDegrees: 2, direction: 'up-down', bpm: 80, passes: 3, restSeconds: 2 },
    // The locale only composes a generated name, which the given name replaces.
    { locale: 'en', createId: () => BUILTIN_WARMUP_ID, now: () => now }
  );
  return { ...template, name };
}

/** Rebuilds a saved warm-up from edited input; it keeps its id and creation time. */
export function reviseWarmupTemplate(
  existing: PracticeTemplate,
  input: WarmupTemplateInput,
  dependencies: Omit<WarmupTemplateDependencies, 'createId'>
): PracticeTemplate {
  const revised = createWarmupTemplate(input, { ...dependencies, createId: () => existing.id });
  return { ...revised, createdAt: existing.createdAt };
}

/**
 * Reads the editor values of a saved warm-up: its scale as generated (a legacy
 * lip-trill or major-scale template as its one-octave up-and-down scale), its
 * actual pass count and rest, and its stored name.
 */
export function warmupEditorValues(template: PracticeTemplate): WarmupEditorValues {
  if (!template.warmup) {
    throw new Error('워밍업 설정을 찾을 수 없습니다.');
  }
  const scale = buildWarmup({ ...template.warmup, passes: 1 });
  return {
    kind: 'scale',
    startNote: scale.startNote,
    highestNote: scale.highestNote,
    stepDegrees: scale.stepDegrees,
    direction: scale.direction,
    bpm: template.warmup.bpm,
    passes: template.loopCount,
    restSeconds: template.restSeconds,
    name: template.name
  };
}
