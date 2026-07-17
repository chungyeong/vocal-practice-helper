import { selectPitchPipeline } from '../src/pitch-pipeline-preview';

describe('pitch pipeline preview selection', () => {
  it('selects the next pipeline only for the explicit non-persistent URL parameter', () => {
    expect(selectPitchPipeline('?pitchPipeline=next')).toBe('next');
    expect(selectPitchPipeline('?pitchPipeline=NEXT')).toBe('production');
    expect(selectPitchPipeline('?pitchPipeline=next&pitchPipeline=production')).toBe('production');
    expect(selectPitchPipeline('?other=next')).toBe('production');
    expect(selectPitchPipeline('')).toBe('production');
  });
});
