import { libraryCopy, onboardingCopy, practiceScreenCopy, youtubeCopy, type AppLocale, type OnboardingCopy } from '../i18n/catalog';
import { bottomSheetMarkup } from './bottom-sheet';
import { songFileInputMarkup } from './home-screen';
import { escapeAttribute, escapeHtml } from './practice-screen';

/**
 * Markup of onboarding (S1, redesign §4 R1-5): three full-screen steps, each with the step marker n/3
 * and a skip. ① the value, ② the microphone and earphones with the permission request, ③ how to start, a YouTube link
 * first (§7 R2-2). It has no tab bar and no banner. The earphone guide of ② is shown again from Settings in a sheet
 * without the request.
 */

export type OnboardingStep = 1 | 2 | 3;
export const ONBOARDING_STEPS = 3;

/** The microphone request of ②: none yet, waiting for the answer, given, or refused or unavailable. */
export type OnboardingMicrophone = 'idle' | 'requesting' | 'granted' | 'denied';

export interface OnboardingScreenState {
  locale: AppLocale;
  step: OnboardingStep;
  microphone: OnboardingMicrophone;
  /** A song is being prepared from a file picked on ③: nothing takes a press. */
  busy: boolean;
}

export function onboardingScreenMarkup(state: OnboardingScreenState): string {
  const copy = onboardingCopy(state.locale);
  const disabled = state.busy ? ' disabled' : '';
  const body = state.step === 1 ? valueStepMarkup(copy, disabled) : state.step === 2 ? microphoneStepMarkup(copy, state, disabled) : startStepMarkup(state, copy, disabled);
  return `<section class="onboarding" data-onboarding data-onboarding-step="${state.step}" aria-labelledby="onboarding-title">`
    + `<header class="onboarding-top"><span class="onboarding-progress" data-onboarding-progress aria-label="${escapeAttribute(copy.progressLabel(state.step, ONBOARDING_STEPS))}">${state.step}/${ONBOARDING_STEPS}</span>`
    + `<button class="button button-quiet" type="button" data-action="onboarding-skip"${disabled}>${escapeHtml(copy.skip)}</button></header>`
    + `<div class="onboarding-body">${body}</div>`
    + '<p class="onboarding-message" role="status"></p></section>';
}

/** The microphone reasons and the earphone guide of ②, shared with the Settings sheet. */
function microphoneGuideMarkup(copy: OnboardingCopy): string {
  const reasons = copy.microphoneReasons.map((reason) => `<li>${escapeHtml(reason)}</li>`).join('');
  return `<ul class="onboarding-reasons">${reasons}</ul><p class="onboarding-earphone">${escapeHtml(copy.earphoneGuide)}</p>`;
}

function valueStepMarkup(copy: OnboardingCopy, disabled: string): string {
  const lines = copy.valueLines.map((line) => `<p class="page-copy" data-onboarding-line>${escapeHtml(line)}</p>`).join('');
  return '<p class="kicker">Vocal Drill</p>'
    + `<h1 id="onboarding-title">${escapeHtml(copy.valueTitle)}</h1>${lines}`
    + `<div class="onboarding-actions"><button class="button button-primary button-wide" type="button" data-action="onboarding-next"${disabled}>${escapeHtml(copy.next)}</button></div>`;
}

function microphoneStepMarkup(copy: OnboardingCopy, state: OnboardingScreenState, disabled: string): string {
  const requesting = state.microphone === 'requesting';
  return `<h1 id="onboarding-title">${escapeHtml(copy.microphoneTitle)}</h1>${microphoneGuideMarkup(copy)}`
    + '<div class="onboarding-actions">'
    + `<button class="button button-primary button-wide" type="button" data-action="onboarding-allow-microphone"${requesting ? ' aria-busy="true" disabled' : disabled}>${escapeHtml(copy.allowMicrophone)}</button>`
    + `<button class="button button-quiet button-wide" type="button" data-action="onboarding-later"${disabled}>${escapeHtml(copy.later)}</button></div>`;
}

function startStepMarkup(state: OnboardingScreenState, copy: OnboardingCopy, disabled: string): string {
  const library = libraryCopy(state.locale);
  const option = (action: string, label: string, busy = false, describedBy = '') => `<button class="button button-secondary button-wide" type="button" data-action="${action}"${busy ? ' aria-busy="true"' : ''}${describedBy ? ` aria-describedby="${describedBy}"` : ''}${disabled}>${escapeHtml(label)}</button>`;
  const denied = state.microphone === 'denied'
    ? `<p class="onboarding-denied" data-onboarding-microphone-denied>${escapeHtml(copy.microphoneDenied)}</p>`
    : '';
  return `<h1 id="onboarding-title">${escapeHtml(copy.startTitle)}</h1>${denied}`
    + '<div class="onboarding-options">'
    + option('onboarding-youtube-link', youtubeCopy(state.locale).linkTile, false, 'onboarding-youtube-note')
    + `<p class="onboarding-option-note" id="onboarding-youtube-note" data-onboarding-youtube-note>${escapeHtml(copy.youtubeOptionNote)}</p>`
    + option('pick-song-file', library.fileTile, state.busy)
    + option('start-builtin-warmup', library.warmupTile)
    + option('start-free-sing', library.freeSingTile)
    + option('onboarding-home', copy.homeOption)
    + `</div>${songFileInputMarkup()}`
    + `<p class="onboarding-earphone" data-onboarding-earphone>${escapeHtml(copy.earphoneGuide)}</p>`;
}

/** The Settings sheet that shows the microphone and earphone guide of ② again, without a permission request. */
export function earphoneSheetMarkup(locale: AppLocale): string {
  const copy = onboardingCopy(locale);
  return bottomSheetMarkup({
    id: 'earphone',
    title: escapeHtml(copy.microphoneTitle),
    closeLabel: escapeAttribute(practiceScreenCopy(locale).closeSheet),
    body: microphoneGuideMarkup(copy)
  });
}
