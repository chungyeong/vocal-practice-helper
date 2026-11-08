export type PitchPipelineSelection = 'default' | 'yin';

// Exactly one lowercase `pitchPipeline=yin` forces YIN for diagnosis (Redesign 2026-11 §9.4).
export function selectPitchPipeline(search: string): PitchPipelineSelection {
  const requested = new URLSearchParams(search).getAll('pitchPipeline');
  return requested.length === 1 && requested[0] === 'yin' ? 'yin' : 'default';
}
