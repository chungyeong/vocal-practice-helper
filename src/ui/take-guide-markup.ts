import { guideCopy, type AppLocale } from '../i18n/catalog';
import type { GuideView } from './take-guide-controller';
import { escapeHtml } from './practice-screen';

/**
 * The area of a take's result that makes it the guide reference of its section (redesign §6 R3-5): the button, the
 * question before it replaces notes, the line that it was saved or not, or the one line that no note could be used.
 * The comparison words the button for the current take only (the "this time" card).
 */
export function guideMarkup(locale: AppLocale, view: GuideView | null, surface: 'review' | 'compare'): string {
  if (view === null) {
    return '';
  }
  const copy = guideCopy(locale);
  if (view.offer === 'no-notes') {
    return `<p class="take-guide-none" data-guide-none>${escapeHtml(copy.noNotes)}</p>`;
  }
  if (view.phase === 'saved') {
    return `<p class="take-guide-saved" data-guide-saved role="status" tabindex="-1">${escapeHtml(copy.saved)}</p>`;
  }
  const failed = view.phase === 'failed' ? escapeHtml(copy.saveFailed) : '';
  const disabled = view.phase === 'saving' ? ' disabled' : '';
  const dialog = view.phase === 'confirm' ? replaceDialogMarkup(locale) : '';
  return `<div class="take-guide" data-guide><button class="button button-secondary" type="button" data-action="review-use-as-guide" data-guide-button${disabled}>${escapeHtml(surface === 'compare' ? copy.useCurrentAsGuide : copy.useAsGuide)}</button>`
    + `<p class="take-guide-message" data-guide-message role="status">${failed}</p>${dialog}</div>`;
}

function replaceDialogMarkup(locale: AppLocale): string {
  const copy = guideCopy(locale);
  return `<section class="confirm-dialog guide-dialog" role="alertdialog" aria-modal="true" aria-labelledby="guide-replace-title" data-guide-dialog><h2 id="guide-replace-title">${escapeHtml(copy.replaceQuestion)}</h2>`
    + `<div class="dialog-actions"><button class="button button-secondary" type="button" data-action="cancel-guide-replace">${escapeHtml(copy.replaceNo)}</button>`
    + `<button class="button button-primary" type="button" data-action="confirm-guide-replace">${escapeHtml(copy.replaceYes)}</button></div></section>`;
}
