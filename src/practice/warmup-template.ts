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

/** The id of the built-in warm-up older versions made: it stays stored but is not listed (redesign §6 R4). */
export const BUILTIN_WARMUP_ID = 'builtin-warmup';
