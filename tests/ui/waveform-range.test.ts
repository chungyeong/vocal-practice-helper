// @vitest-environment jsdom
import { songMediaMarkup, updatePracticeMedia } from '../../src/ui/practice-screen';

// Redesign §5-5 파형(2026-11-28): the bars of the waveform outside A–B are dimmed, so the range shows on the waveform.
function mount(peaks: number[], range: { startSec: number; endSec: number; sourceDurationSec: number }): HTMLElement {
  const root = document.createElement('div');
  root.innerHTML = songMediaMarkup('ko', peaks, range);
  updatePracticeMedia(root, range, null);
  return root;
}

const outside = (root: HTMLElement) => [...root.querySelectorAll('[data-waveform-peak]')].map((bar) => bar.hasAttribute('data-outside'));

describe('the waveform bars outside the range', () => {
  it('dims each bar whose time lies before A or after B', () => {
    const root = mount([1, 1, 1, 1, 1, 1, 1, 1, 1, 1], { startSec: 20, endSec: 60, sourceDurationSec: 100 });
    // Bar i spans 10i–10(i+1) s; its middle decides.
    expect(outside(root)).toEqual([true, true, false, false, false, false, true, true, true, true]);
  });

  it('dims nothing for the whole song and follows a moved range', () => {
    const root = mount([1, 1, 1, 1], { startSec: 0, endSec: 100, sourceDurationSec: 100 });
    expect(outside(root)).toEqual([false, false, false, false]);
    updatePracticeMedia(root, { startSec: 50, endSec: 100, sourceDurationSec: 100 }, 70);
    expect(outside(root)).toEqual([true, true, false, false]);
  });
});
