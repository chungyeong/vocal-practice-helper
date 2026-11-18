/**
 * Entrances (redesign §9-10 "글자와 움직임"): a screen that opens fades in, a tab's content rises in under a still tab
 * bar, and a sheet, the comparison or a dialog that opens comes in. The app draws a whole page again on most state
 * changes, so an entrance belongs to the screen or overlay, not to an element: a redraw moves nothing that is already
 * shown, and a redraw while something still comes in gives the new element the time already run, so the entrance goes
 * on instead of starting over or stopping. The CSS animations read that time from `--entrance-delay`.
 */

export const VIEW_ENTRANCE_MS = 220;
export const OVERLAY_ENTRANCE_MS = 260;

const VIEW_CLASS = 'view-entering';
const TAB_CLASS = 'tab-entering';
const OVERLAY_CLASS = 'is-entering';
const DELAY_PROPERTY = '--entrance-delay';

/** The entrance of the screen shown now: which screen, whether it came from another tab, and when it started. */
export interface ViewEntrance {
  readonly view: string;
  readonly tabs: boolean;
  readonly startedAt: number;
}

/**
 * The entrance after a render shows `nextView` where `previousView` was (undefined: nothing was shown yet, the first
 * screen does not move). A new screen starts one; a redraw of the same screen keeps the running one until its time is up.
 */
export function nextViewEntrance<V extends string>(
  entrance: ViewEntrance | null,
  previousView: V | undefined,
  nextView: V,
  isTab: (view: V) => boolean,
  now: number
): ViewEntrance | null {
  if (previousView === undefined) {
    return null;
  }
  if (previousView !== nextView) {
    return { view: nextView, tabs: isTab(previousView) && isTab(nextView), startedAt: now };
  }
  return entrance !== null && entrance.view === nextView && now - entrance.startedAt < VIEW_ENTRANCE_MS ? entrance : null;
}

/** Marks a freshly drawn page with its running entrance, if any, already `now - startedAt` into it. */
export function applyViewEntrance(shell: HTMLElement, entrance: ViewEntrance | null, now: number): void {
  if (entrance === null) {
    return;
  }
  markEntering(shell, entrance.tabs ? TAB_CLASS : VIEW_CLASS, now - entrance.startedAt);
}

/**
 * Before a page is patched in place from `wanted`: the entrance marks of the page that stays, and of each overlay in it,
 * go onto `wanted`, so the patch leaves every running animation as it is.
 */
export function carryEntrances(current: HTMLElement, wanted: HTMLElement): void {
  copyMarks(current, wanted, [VIEW_CLASS, TAB_CLASS]);
  const wantedOverlays = new Map<string, HTMLElement>();
  for (const overlay of wanted.querySelectorAll<HTMLElement>(OVERLAYS)) {
    wantedOverlays.set(overlayKey(overlay), overlay);
  }
  for (const overlay of current.querySelectorAll<HTMLElement>(OVERLAYS)) {
    const counterpart = wantedOverlays.get(overlayKey(overlay));
    if (counterpart) {
      copyMarks(overlay, counterpart, [OVERLAY_CLASS]);
    }
  }
}

function copyMarks(from: HTMLElement, to: HTMLElement, classNames: readonly string[]): void {
  for (const className of classNames) {
    to.classList.toggle(className, from.classList.contains(className));
  }
  const delay = from.style.getPropertyValue(DELAY_PROPERTY);
  if (delay !== '') {
    to.style.setProperty(DELAY_PROPERTY, delay);
  }
}

const OVERLAYS = '[data-sheet-layer], [data-compare-layer], .confirm-dialog, .dialog-backdrop';

/** Names an overlay the same across redraws: a sheet by its id, a dialog by its title, a backdrop by what it does. */
function overlayKey(overlay: HTMLElement): string {
  if (overlay.dataset.sheetLayer !== undefined) {
    return `sheet:${overlay.dataset.sheetLayer}`;
  }
  if (overlay.hasAttribute('data-compare-layer')) {
    return 'compare';
  }
  if (overlay.classList.contains('dialog-backdrop')) {
    return `backdrop:${overlay.dataset.action ?? ''}`;
  }
  return `dialog:${overlay.getAttribute('aria-labelledby') ?? ''}`;
}

/**
 * Watches `root` for overlays that become shown, by a render, a redraw of the overlay alone or its `hidden` attribute,
 * and marks each one entering while its entrance runs. A hidden overlay is forgotten, so it comes in again when shown.
 */
export function watchOverlayEntrances(root: HTMLElement, now: () => number = () => performance.now()): { disconnect(): void } {
  let shownSince = new Map<string, number>();
  const update = () => {
    const time = now();
    const next = new Map<string, number>();
    for (const overlay of root.querySelectorAll<HTMLElement>(OVERLAYS)) {
      if (overlay.hidden) {
        overlay.classList.remove(OVERLAY_CLASS);
        continue;
      }
      const key = overlayKey(overlay);
      const startedAt = next.get(key) ?? shownSince.get(key) ?? time;
      next.set(key, startedAt);
      if (!overlay.classList.contains(OVERLAY_CLASS) && time - startedAt < OVERLAY_ENTRANCE_MS) {
        markEntering(overlay, OVERLAY_CLASS, time - startedAt);
      }
    }
    shownSince = next;
  };
  const observer = new MutationObserver(update);
  observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
  update();
  return { disconnect: () => observer.disconnect() };
}

function markEntering(element: HTMLElement, className: string, elapsedMs: number): void {
  element.classList.add(className);
  element.style.setProperty(DELAY_PROPERTY, `${-Math.round(elapsedMs)}ms`);
}
