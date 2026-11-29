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

const STROKE = 'viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
const LINK_ICON = `<svg ${STROKE}><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg>`;
const NOTE_ICON = `<svg ${STROKE}><path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/></svg>`;
const WAVE_ICON = `<svg ${STROKE}><path d="M3 12c2-4 4-4 6 0s4 4 6 0 4-4 6 0"/></svg>`;
const CHEVRON_ICON = `<svg ${STROKE}><path d="M9 6l6 6-6 6"/></svg>`;
const MICROPHONE_ICON = `<svg ${STROKE}><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>`;
const LOCK_ICON = `<svg ${STROKE}><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>`;
const HEADPHONES_ICON = `<svg ${STROKE}><path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3" y="14" width="4" height="6" rx="1.5"/><rect x="17" y="14" width="4" height="6" rx="1.5"/></svg>`;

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
  // Redesign §12-6: each reason is a row with a line icon (the microphone, then the lock), in one white plane.
  const icons = [MICROPHONE_ICON, LOCK_ICON];
  const reasons = copy.microphoneReasons.map((reason, index) => `<li>${icons[index]}<span>${escapeHtml(reason)}</span></li>`).join('');
  return `<ul class="onboarding-reasons">${reasons}</ul><p class="onboarding-earphone">${escapeHtml(copy.earphoneGuide)}</p>`;
}

function valueStepMarkup(copy: OnboardingCopy, disabled: string): string {
  const lines = copy.valueLines.map((line) => `<p class="page-copy" data-onboarding-line>${escapeHtml(line)}</p>`).join('');
  return `<h1 id="onboarding-title">${escapeHtml(copy.valueTitle)}</h1>${lines}`
    + `<div class="onboarding-actions"><button class="button button-primary button-wide" type="button" data-action="onboarding-next"${disabled}>${escapeHtml(copy.next)}</button></div>`;
}

function microphoneStepMarkup(copy: OnboardingCopy, state: OnboardingScreenState, disabled: string): string {
  const requesting = state.microphone === 'requesting';
  return `<h1 id="onboarding-title">${escapeHtml(copy.microphoneTitle)}</h1>${microphoneGuideMarkup(copy)}`
    + '<div class="onboarding-actions">'
    + `<button class="button button-primary button-wide" type="button" data-action="onboarding-allow-microphone"${requesting ? ' aria-busy="true" disabled' : disabled}>${escapeHtml(copy.allowMicrophone)}</button>`
    + `<button class="button button-quiet button-wide" type="button" data-action="onboarding-later"${disabled}>${escapeHtml(copy.later)}</button></div>`;
}

/**
 * ③ as the S1 mockup sets it: the three ways to start as white cards with an icon and a line under the name (the
 * YouTube link first and outlined), then free sing and Home as rows with a chevron. The button holds only the name, so
 * it keeps the name the Home tile gives it; the line under it describes it, and the whole card takes the press.
 */
function startStepMarkup(state: OnboardingScreenState, copy: OnboardingCopy, disabled: string): string {
  const library = libraryCopy(state.locale);
  const button = (action: string, label: string, noteId: string | null, busy = false) => `<button class="onboarding-option-button" type="button" data-action="${action}"${busy ? ' aria-busy="true"' : ''}${noteId ? ` aria-describedby="${noteId}"` : ''}${disabled}>${escapeHtml(label)}</button>`;
  const card = (key: string, icon: string, action: string, label: string, note: string, busy = false) => {
    const noteId = `onboarding-${key}-note`;
    const marker = key === 'youtube' ? ' data-onboarding-youtube-note' : '';
    return `<div class="onboarding-option" data-option="${key}"><span class="onboarding-option-icon" aria-hidden="true">${icon}</span>`
      + `<div class="onboarding-option-text">${button(action, label, noteId, busy)}<p class="onboarding-option-note" id="${noteId}"${marker}>${escapeHtml(note)}</p></div></div>`;
  };
  const row = (key: string, action: string, label: string, note: string | null) => {
    const noteId = note === null ? null : `onboarding-${key}-note`;
    const line = note === null ? '' : `<p class="onboarding-option-note" id="${noteId}">${escapeHtml(note)}</p>`;
    return `<div class="onboarding-option onboarding-option-row" data-option="${key}"><div class="onboarding-option-text">${button(action, label, noteId)}${line}</div><span class="onboarding-option-chevron" aria-hidden="true">${CHEVRON_ICON}</span></div>`;
  };
  const denied = state.microphone === 'denied'
    ? `<p class="onboarding-denied" data-onboarding-microphone-denied>${escapeHtml(copy.microphoneDenied)}</p>`
    : '';
  return `<h1 id="onboarding-title">${escapeHtml(copy.startTitle)}</h1>${denied}`
    + '<div class="onboarding-options">'
    + card('youtube', LINK_ICON, 'onboarding-youtube-link', youtubeCopy(state.locale).linkTile, copy.youtubeOptionNote)
    + card('file', NOTE_ICON, 'pick-song-file', library.fileTile, copy.fileOptionNote, state.busy)
    + card('warmup', WAVE_ICON, 'open-warmup-program', library.warmupTile, copy.warmupOptionNote)
    + row('free-sing', 'start-free-sing', library.freeSingTile, copy.freeSingOptionNote)
    + row('home', 'onboarding-home', copy.homeOption, null)
    + `</div>${songFileInputMarkup()}`
    + `<p class="onboarding-earphone onboarding-earphone-card" data-onboarding-earphone>${HEADPHONES_ICON}<span>${escapeHtml(copy.earphoneGuide)}</span></p>`;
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
