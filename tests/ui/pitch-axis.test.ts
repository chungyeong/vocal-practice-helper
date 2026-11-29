// @vitest-environment jsdom

import { pitchAxisMarkup } from '../../src/ui/practice-screen';

// Redesign 2026-11 §12-6 (H5a): where one semitone of a chart is shorter than a line of axis text, the axis names only the
// C, E and G of each octave, so the names never overlap; otherwise it names every natural note as before.

/** The axis names of a chart that spans C4–C5 (12 semitones) in a plot of the given height. */
function axisNotes(plotHeight: number): string[] {
  const markup = pitchAxisMarkup({ lowMidi: 60, highMidi: 72 }, { left: 30, top: 12, width: 280, height: plotHeight }, (midi) => `n${midi}`);
  const root = document.createElement('div');
  root.innerHTML = `<svg>${markup}</svg>`;
  return Array.from(root.querySelectorAll('[data-pitch-octave-label]'), (label) => label.getAttribute('data-pitch-octave-label') ?? '');
}

describe('the pitch axis names (redesign §12-6)', () => {
  it('names every natural note while a semitone is at least a line of axis text tall', () => {
    expect(axisNotes(240)).toEqual(['C4', 'D4', 'E4', 'F4', 'G4', 'A4', 'B4', 'C5']);
    // 12 px per semitone is exactly one 12 px line: still no overlap, so no thinning.
    expect(axisNotes(144)).toEqual(['C4', 'D4', 'E4', 'F4', 'G4', 'A4', 'B4', 'C5']);
  });

  it('names only the C, E and G once a semitone is shorter than that line', () => {
    expect(axisNotes(143)).toEqual(['C4', 'E4', 'G4', 'C5']);
    expect(axisNotes(60)).toEqual(['C4', 'E4', 'G4', 'C5']);
  });

  // Adversarial review C1: one step of thinning was not enough on a shorter plot; E–G is 3 semitones apart.
  it('thins further to C and G, then to C alone, so no two names come closer than a line', () => {
    expect(axisNotes(48)).toEqual(['C4', 'E4', 'G4', 'C5']);
    expect(axisNotes(47)).toEqual(['C4', 'G4', 'C5']);
    expect(axisNotes(28.8)).toEqual(['C4', 'G4', 'C5']);
    expect(axisNotes(28)).toEqual(['C4', 'C5']);
    expect(axisNotes(12)).toEqual(['C4', 'C5']);
  });

  it('keeps every semitone line and places each name at its own note', () => {
    const markup = pitchAxisMarkup({ lowMidi: 60, highMidi: 72 }, { left: 30, top: 12, width: 280, height: 60 }, (midi) => `n${midi}`);
    const root = document.createElement('div');
    root.innerHTML = `<svg>${markup}</svg>`;
    expect(root.querySelectorAll('[data-pitch-semitone-tick]')).toHaveLength(13);
    const names = Array.from(root.querySelectorAll('[data-pitch-octave-label]'), (label) => label.textContent);
    expect(names).toEqual(['n60', 'n64', 'n67', 'n72']);
  });
});
