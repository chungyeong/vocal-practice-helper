/**
 * Bottom sheets (redesign §5-1): a sheet slides up over its screen, which stays visible and inert behind it,
 * and closes by a tap on the backdrop, its close button or Android back. Every sheet is rendered with its
 * screen and only shown while open, so a re-render keeps an open sheet and its controls in place. A sheet that
 * asks for a choice before anything else (the ad choice, redesign §4 R1-5 S12) has no close button and its
 * backdrop closes nothing.
 */

export interface BottomSheetContent {
  /** Names the sheet in `data-sheet` and `data-sheet-layer`. */
  id: string;
  title: string;
  closeLabel: string;
  /** The sheet body; each control carries a `data-sheet-control` name unique in the sheet. */
  body: string;
  /** Default true. False: no close button, and a tap on the backdrop closes nothing. */
  dismissible?: boolean;
}

const CLOSE_ICON = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';

/** A closed sheet: its layer is hidden until the app shows it. The title and labels must already be escaped. */
export function bottomSheetMarkup(sheet: BottomSheetContent): string {
  const titleId = `sheet-title-${sheet.id}`;
  const dismissible = sheet.dismissible ?? true;
  const close = dismissible
    ? `<button class="button button-quiet icon-button sheet-close" type="button" data-action="close-sheet" data-sheet-control="close" aria-label="${sheet.closeLabel}">${CLOSE_ICON}</button>`
    : '';
  return `<div class="sheet-layer" data-sheet-layer="${sheet.id}" hidden>`
    + `<div class="sheet-backdrop"${dismissible ? ' data-action="close-sheet"' : ''} aria-hidden="true"></div>`
    + `<section class="bottom-sheet" data-sheet="${sheet.id}" role="dialog" aria-modal="true" aria-labelledby="${titleId}">`
    + `<header class="sheet-header"><h2 id="${titleId}">${sheet.title}</h2>${close}</header>`
    + `<div class="sheet-body">${sheet.body}</div></section></div>`;
}

const FOCUSABLE = 'button:not([disabled]), select:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])';

/** The controls of a sheet that take keyboard focus, in tab order. */
export function sheetFocusables(sheet: Element): HTMLElement[] {
  return Array.from(sheet.querySelectorAll<HTMLElement>(FOCUSABLE));
}

/**
 * Keeps Tab and Shift+Tab inside an open sheet: past its last control focus goes to its first one and back,
 * and focus outside the sheet comes back into it. Returns whether the key was handled.
 */
export function trapSheetFocus(event: KeyboardEvent, sheet: HTMLElement): boolean {
  if (event.key !== 'Tab') {
    return false;
  }
  const focusables = sheetFocusables(sheet);
  const first = focusables[0];
  const last = focusables.at(-1);
  if (!first || !last) {
    return false;
  }
  const active = sheet.ownerDocument.activeElement;
  const outside = !(active instanceof HTMLElement) || !sheet.contains(active);
  if (outside || (event.shiftKey ? active === first : active === last)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
    return true;
  }
  return false;
}
