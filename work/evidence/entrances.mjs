/**
 * Redesign 2026-11 §9-10: a screen, sheet, comparison or dialog that opens comes in over 220–260 ms. A test that measures
 * the opened layout waits for every entrance running in the page to end first, so it measures where things settle,
 * not where they pass through. An ended entrance leaves no animation behind. A redraw during an entrance cancels the
 * animation of the element it replaces and goes on in the new one, so the page is looked at again until none runs.
 */
export function entrancesEnded(page) {
  return page.evaluate(async () => {
    for (;;) {
      const running = document.getAnimations()
        .filter((animation) => animation instanceof CSSAnimation && animation.animationName.startsWith('enter-') && animation.playState !== 'finished');
      if (running.length === 0) {
        return;
      }
      await Promise.allSettled(running.map((animation) => animation.finished));
    }
  });
}
