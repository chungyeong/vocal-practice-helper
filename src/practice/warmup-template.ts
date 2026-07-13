import { validateRestSeconds } from '../domain/models';
import { buildWarmup, type WarmupKind } from '../domain/music';
import type { PracticeTemplate } from '../storage/local-store';

export interface WarmupTemplateInput {
  kind: WarmupKind;
  root: string;
  bpm: number;
  passes: number;
  restSeconds: number;
  name?: string;
}

export interface WarmupTemplateDependencies {
  createId?: () => string;
  now?: () => number;
}

export function createWarmupTemplate(
  input: WarmupTemplateInput,
  dependencies: WarmupTemplateDependencies = {}
): PracticeTemplate {
  const warmup = buildWarmup(input);
  const rest = validateRestSeconds(input.restSeconds);
  if (!rest.ok) {
    throw new Error(rest.message);
  }
  const createId = dependencies.createId ?? crypto.randomUUID.bind(crypto);
  const now = dependencies.now ?? Date.now;
  const timestamp = now();
  const name = input.name?.trim() || `${input.kind === 'lip-trill' ? '립트릴' : '메이저 스케일'} · ${input.root}`;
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
    warmup: { kind: input.kind, root: input.root, bpm: input.bpm, passes: input.passes },
    createdAt: timestamp,
    updatedAt: timestamp
  };
}
