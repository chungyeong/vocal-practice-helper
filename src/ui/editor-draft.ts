export interface SongEditorDraft {
  name: string;
  semitoneShift: number;
  loopCount: number;
  restSeconds: number;
  // Undefined means the tempo was never chosen for this draft; consumers
  // fall back to 1.0 (original tempo), matching legacy templates.
  tempoRate?: number;
}

export function createSongEditorDraft(seed: Partial<SongEditorDraft> = {}): SongEditorDraft {
  return {
    name: seed.name ?? '새 노래 연습',
    semitoneShift: seed.semitoneShift ?? 0,
    loopCount: seed.loopCount ?? 3,
    restSeconds: seed.restSeconds ?? 2,
    tempoRate: seed.tempoRate
  };
}

export function updateSongEditorDraft(
  current: SongEditorDraft,
  patch: Partial<SongEditorDraft>
): SongEditorDraft {
  return { ...current, ...patch };
}
