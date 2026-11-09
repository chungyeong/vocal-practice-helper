import { selectPitchPipeline } from '../src/pitch-pipeline-preview';

// Redesign 2026-11 §9.4: exactly one lowercase `pitchPipeline=yin` forces YIN; anything else is the default.
describe('pitch pipeline selection', () => {
  it('forces YIN only for exactly one lowercase pitchPipeline=yin', () => {
    expect(selectPitchPipeline('?pitchPipeline=yin')).toBe('yin');
    expect(selectPitchPipeline('?lang=ko&pitchPipeline=yin')).toBe('yin');
  });

  it('keeps the default selection without the parameter', () => {
    expect(selectPitchPipeline('')).toBe('default');
    expect(selectPitchPipeline('?other=yin')).toBe('default');
  });

  it.each([
    '?pitchPipeline=YIN',
    '?pitchPipeline=Yin',
    '?pitchPipeline=yin&pitchPipeline=yin',
    '?pitchPipeline=yin&pitchPipeline=next',
    '?pitchPipeline=next',
    '?pitchPipeline=production',
    '?pitchPipeline=worklet',
    '?pitchPipeline=',
    '?pitchPipeline=yin%20'
  ])('keeps the default selection for %s', (search) => {
    expect(selectPitchPipeline(search)).toBe('default');
  });
});
