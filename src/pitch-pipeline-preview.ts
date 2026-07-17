export type PitchPipelineSelection = 'production' | 'next';

export function selectPitchPipeline(search: string): PitchPipelineSelection {
  const requested = new URLSearchParams(search).getAll('pitchPipeline');
  return requested.length === 1 && requested[0] === 'next' ? 'next' : 'production';
}
