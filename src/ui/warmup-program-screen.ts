import { microphoneGateCopy, rangeTestCopy, warmupProgramCopy, type AppLocale, type WarmupProgramCopy, type WarmupVerdictWord } from '../i18n/catalog';
import type { LiveVerdict } from '../practice/live-verdict';
import { octaveSide, type OctaveNotice } from '../practice/target-pitch';
import { formatRemaining } from '../practice/warmup-program';
import { formatNoteName, type NoteNotation } from './note-notation';
import { escapeAttribute, escapeHtml } from './practice-screen';
import { noteParts } from './range-test-screen';
import type { WarmupProgramViewState } from './warmup-program-controller';

// redesign-2026-11.md §6 R4: the warm-up program S9 (full screen): the start screen, the step bar with the pattern
// ladder, the breathing, the gates of the microphone and the sound, the end screen and the question before leaving.

const CLOSE_ICON = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
const PAUSE_ICON = '<svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>';

export interface WarmupProgramScreenState {
  locale: AppLocale;
  notation: NoteNotation;
  program: WarmupProgramViewState;
  /** The end screen offers the way back to the last practice song only when there is one. */
  canPractice: boolean;
}

type StepState = 'done' | 'current' | 'todo' | 'skipped';

const noteLabel = (midi: number, state: WarmupProgramScreenState): string => formatNoteName(midi, { locale: state.locale, notation: state.notation });

function header(state: WarmupProgramScreenState, copy: WarmupProgramCopy): string {
  const remaining = state.program.phase === 'finished'
    ? ''
    : `<span class="warmup-remaining" data-warmup-remaining>${escapeHtml(copy.remaining(formatRemaining(state.program.remainingSec)))}</span>`;
  return `<header class="warmup-header"><button class="button button-quiet icon-button warmup-close" type="button" data-action="close-warmup-program" aria-label="${escapeAttribute(copy.closeLabel)}">${CLOSE_ICON}</button>`
    + `<h1 class="warmup-title" id="warmup-program-title">${escapeHtml(copy.title)}</h1>${remaining}</header>`;
}

function stepStates(program: WarmupProgramViewState): StepState[] {
  return program.planSteps.map((step, index) => {
    if (index === program.stepIndex) {
      return 'current';
    }
    if (index < program.stepIndex) {
      return step.skipped ? 'skipped' : 'done';
    }
    return step.skipped ? 'skipped' : 'todo';
  });
}

function stepBar(state: WarmupProgramScreenState, copy: WarmupProgramCopy): string {
  const states = stepStates(state.program);
  const items = state.program.planSteps.map((step, index) => {
    const current = states[index] === 'current' ? ' aria-current="step"' : '';
    return `<li class="warmup-step" data-state="${states[index]}"${current}><span class="warmup-step-bar" aria-hidden="true"></span><span class="warmup-step-name">${escapeHtml(copy.steps[step.id].name)}</span></li>`;
  });
  return `<ol class="warmup-steps" aria-label="${escapeAttribute(copy.stepsHeading)}">${items.join('')}</ol>`;
}

function startBody(state: WarmupProgramScreenState, copy: WarmupProgramCopy): string {
  const { program } = state;
  const items = program.planSteps.map((step) => {
    const skipped = step.skipped ? `<span class="warmup-plan-skipped">${escapeHtml(copy.skippedStep)}</span>` : '';
    return `<li class="warmup-plan-step" data-skipped="${step.skipped}"><span class="warmup-plan-name">${escapeHtml(copy.steps[step.id].title)}</span>${skipped}</li>`;
  });
  const rangeCopy = rangeTestCopy(state.locale);
  const range = program.measured
    ? copy.rangeLine(rangeCopy.range(noteLabel(program.comfort.low, state), noteLabel(program.comfort.high, state)))
    : copy.rangeNone;
  return `<h2 class="warmup-section-title">${escapeHtml(copy.stepsHeading)}</h2><ol class="warmup-plan">${items.join('')}</ol>`
    + `<div class="warmup-range-row"><p class="warmup-range" data-warmup-range>${escapeHtml(range)}</p>`
    + `<button class="button button-secondary warmup-range-button" type="button" data-action="warmup-find-range">${escapeHtml(copy.findRange)}</button></div>`
    + `<p class="warmup-earphones">${escapeHtml(copy.earphones)}</p>${messageLine(state, copy)}`;
}

function breathingBody(state: WarmupProgramScreenState, copy: WarmupProgramCopy): string {
  const breathing = state.program.breathing;
  const word = breathing === null || breathing.inhale ? copy.breathIn : copy.breathOut;
  const count = breathing === null ? '' : copy.breathCount(breathing.cycle, breathing.cycles);
  return `<div class="warmup-breath" data-inhale="${breathing?.inhale ?? true}"><p class="warmup-breath-word" data-warmup-breath-word>${escapeHtml(word)}</p><p class="warmup-breath-count" data-warmup-breath-count>${escapeHtml(count)}</p></div>`;
}

/** The distinct notes of the pattern from the highest, and where each note of the pattern sits in them. */
export function patternRows(notes: readonly number[]): Array<{ midi: number; columns: number[] }> {
  const distinct = [...new Set(notes)].sort((a, b) => b - a);
  return distinct.map((midi) => ({ midi, columns: notes.flatMap((note, index) => (note === midi ? [index + 1] : [])) }));
}

function ladderMarkup(state: WarmupProgramScreenState, copy: WarmupProgramCopy): string {
  const notes = state.program.keyNotes;
  const current = state.program.noteClock?.index ?? null;
  const rows = patternRows(notes).map((row) => {
    const label = noteParts(row.midi, state.locale, state.notation).primary;
    const bars = row.columns.map((column) => `<span class="warmup-bar" data-col="${column}" data-index="${column - 1}"${current === column - 1 ? ' data-current' : ''}></span>`).join('');
    return `<div class="warmup-row"><span class="warmup-row-label">${escapeHtml(label)}</span><div class="warmup-track" data-cols="${notes.length}">${bars}</div></div>`;
  });
  return `<div class="warmup-ladder" data-warmup-ladder role="img" aria-label="${escapeAttribute(copy.ladderLabel)}">${rows.join('')}<span class="warmup-playhead" data-warmup-playhead aria-hidden="true"></span></div>`;
}

/** The state of the warm-up verdict chip; '' shows no word. */
export type WarmupVerdictState = WarmupVerdictWord | '';

const VERDICT_WORDS: readonly WarmupVerdictWord[] = ['on', 'high', 'low', 'octave-above', 'octave-below'];

/**
 * The short verdict of a judged frame (redesign §6 R4 "화면 높이·자리 개정", owner feedback 6): on, or only the
 * direction for a near, a semitone or another note; an octave off before the verdict, read from the 0.2 s average
 * at once (each note of a key starts the verdict and the octave count again, so the notice of Practice would come
 * too late to last the chip's hold); nothing for a frame with no voice or no target. A voiced frame on a target whose
 * verdict is not out yet brings no news: null.
 */
export function warmupVerdictState(judged: { voiced: boolean; targeted: boolean; verdict: LiveVerdict | null; octaveNotice: OctaveNotice | null; deviationCents: number | null }): WarmupVerdictState | null {
  if (!judged.voiced || !judged.targeted) {
    return '';
  }
  const octave = judged.octaveNotice ?? octaveSide(judged.deviationCents);
  if (octave !== null) {
    return octave;
  }
  if (judged.verdict === null) {
    return null;
  }
  if (judged.verdict.step === 'on') {
    return 'on';
  }
  return judged.verdict.direction ?? '';
}

/** Shows the state on the verdict chip of the shown screen, if it has one. */
export function setWarmupVerdict(root: ParentNode, state: WarmupVerdictState): void {
  const chip = root.querySelector<HTMLElement>('[data-warmup-verdict]');
  if (chip && chip.dataset.state !== state) {
    chip.dataset.state = state;
  }
}

/**
 * A chip that holds every word it can show in one place and shows the one its state names, so it always takes the
 * room of its longest word and nothing beside it moves when the word changes (owner feedback 1).
 */
function chipMarkup(className: string, attribute: string, state: string, words: ReadonlyArray<readonly [string, string]>): string {
  const spans = words.map(([key, word]) => `<span class="warmup-chip-word" data-word="${key}">${escapeHtml(word)}</span>`).join('');
  return `<span class="${className}" ${attribute} data-state="${state}">${spans}</span>`;
}

function targetParts(state: WarmupProgramScreenState): { primary: string; secondary: string } {
  const notes = state.program.keyNotes;
  const midi = notes[state.program.noteClock?.index ?? 0];
  if (midi === undefined) {
    return { primary: '', secondary: '' };
  }
  const parts = noteParts(midi, state.locale, state.notation);
  return { primary: parts.primary, secondary: parts.secondary ?? '' };
}

function patternBody(state: WarmupProgramScreenState, copy: WarmupProgramCopy): string {
  const { phase } = state.program;
  const target = targetParts(state);
  const rangeCopy = rangeTestCopy(state.locale);
  // The rest between keys names nothing (owner feedback 5); the chip keeps its room.
  const phaseChip = chipMarkup('warmup-phase-chip', 'data-warmup-phase-chip', phase === 'call' || phase === 'response' ? phase : '', [['call', copy.callLabel], ['response', copy.responseLabel]]);
  const verdictChip = chipMarkup('status-pill warmup-verdict', 'data-warmup-verdict', '', VERDICT_WORDS.map((word) => [word, copy.verdict[word]] as const));
  return `<section class="warmup-card" data-warmup-card><div class="warmup-card-head"><div class="warmup-target"><p class="warmup-target-label">${escapeHtml(copy.targetLabel)}</p>`
    + `<p class="warmup-target-note"><span data-warmup-target-note>${escapeHtml(target.primary)}</span> <small data-warmup-target-alt>${escapeHtml(target.secondary)}</small></p></div>`
    + `<div class="warmup-card-status">${phaseChip}${verdictChip}</div></div>`
    + `<p class="warmup-sung"><span class="warmup-sung-label">${escapeHtml(rangeCopy.nowLabel)}</span> <strong data-live-note>${escapeHtml(rangeCopy.none)}</strong></p>`
    + `${ladderMarkup(state, copy)}</section>`;
}

function gateBody(state: WarmupProgramScreenState, copy: WarmupProgramCopy): string {
  const { phase } = state.program;
  if (phase === 'audio-failed') {
    return `<div class="warmup-gate" role="alert"><h2>${escapeHtml(copy.audioFailed)}</h2><button class="button button-primary" type="button" data-action="warmup-retry">${escapeHtml(copy.audioRetry)}</button></div>`;
  }
  const gate = microphoneGateCopy(state.locale, phase === 'mic-denied' ? 'denied' : 'failed');
  const line = phase === 'mic-denied' ? copy.micDeniedLine : copy.micFailedLine;
  return `<div class="warmup-gate" data-warmup-gate role="alert"><p class="kicker">${escapeHtml(gate.kicker)}</p><h2>${escapeHtml(gate.title)}</h2><p>${escapeHtml(line)}</p>`
    + `<button class="button button-primary" type="button" data-action="warmup-retry">${escapeHtml(gate.retry)}</button></div>`;
}

function messageText(state: WarmupProgramScreenState, copy: WarmupProgramCopy): string {
  const { phase, message } = state.program;
  return message === 'save-failed' ? copy.saveFailed
    : phase === 'paused' ? copy.pausedLine
    : phase === 'loading' ? copy.loading
    : message === 'skipped-step' ? copy.skippedStep
    : '';
}

function messageLine(state: WarmupProgramScreenState, copy: WarmupProgramCopy): string {
  return `<p class="warmup-message" data-warmup-message role="status">${escapeHtml(messageText(state, copy))}</p>`;
}

/** One room of two lines under the card: the message when there is one, else the stop hint on a key going up. */
function notesMarkup(state: WarmupProgramScreenState, copy: WarmupProgramCopy): string {
  const stopHint = messageText(state, copy) === '' && state.program.canStopHere ? `<p class="warmup-stop-hint">${escapeHtml(copy.stopHint)}</p>` : '';
  return `<div class="warmup-notes">${messageLine(state, copy)}${stopHint}</div>`;
}

function runningBody(state: WarmupProgramScreenState, copy: WarmupProgramCopy): string {
  const { phase, stepIndex, keyIndex, keyCount } = state.program;
  const step = state.program.planSteps[stepIndex];
  const text = step === undefined ? null : copy.steps[step.id];
  // The count of the key sits on the title line of a pattern step (owner feedback 4); the breathing has no keys.
  const count = stepIndex > 0 && keyCount > 0 ? `<span class="warmup-key-count" data-warmup-key-count>${escapeHtml(copy.keyCount(keyIndex + 1, keyCount))}</span>` : '';
  const heading = text === null ? '' : `<div class="warmup-title-row"><h2 class="warmup-step-title">${escapeHtml(text.title)}</h2>${count}</div><p class="warmup-step-hint">${escapeHtml(text.hint)}</p>`;
  const gate = phase === 'mic-denied' || phase === 'mic-failed' || phase === 'audio-failed';
  const body = gate ? gateBody(state, copy) : stepIndex === 0 ? breathingBody(state, copy) : patternBody(state, copy);
  return `${stepBar(state, copy)}${heading}${body}${notesMarkup(state, copy)}`;
}

function finishedBody(state: WarmupProgramScreenState, copy: WarmupProgramCopy): string {
  const finished = state.program.finished;
  const highest = finished?.highestMidi == null ? '' : `<p class="warmup-result" data-warmup-highest>${escapeHtml(copy.highestLine(noteLabel(finished.highestMidi, state)))}</p>`;
  const change = finished?.capChange == null ? '' : `<p class="warmup-result" data-warmup-cap-change>${escapeHtml(copy.capChange(noteLabel(finished.capChange.from, state), noteLabel(finished.capChange.to, state)))}</p>`;
  return `<h2 class="warmup-finished-title" data-warmup-finished>${escapeHtml(copy.finishedTitle)}</h2>${highest}${change}${messageLine(state, copy)}`;
}

function footer(state: WarmupProgramScreenState, copy: WarmupProgramCopy): string {
  const { phase, canStopHere } = state.program;
  if (phase === 'start') {
    return `<button class="button button-primary button-wide" type="button" data-action="warmup-start">${escapeHtml(copy.startButton)}</button>`;
  }
  if (phase === 'finished') {
    const practice = state.canPractice ? `<button class="button button-primary button-wide" type="button" data-action="warmup-practice">${escapeHtml(copy.practiceButton)}</button>` : '';
    return `${practice}<button class="button button-secondary button-wide" type="button" data-action="warmup-home">${escapeHtml(copy.homeButton)}</button>`;
  }
  if (phase === 'paused') {
    return `<button class="button button-primary button-wide" type="button" data-action="warmup-resume">${escapeHtml(copy.resume)}</button>`;
  }
  if (phase === 'mic-denied' || phase === 'mic-failed' || phase === 'audio-failed') {
    return `<button class="button button-secondary button-wide" type="button" data-action="warmup-skip">${escapeHtml(copy.skip)}</button>`;
  }
  const locked = phase === 'confirm-quit' ? ' disabled' : '';
  const stop = canStopHere ? `<button class="button button-quiet warmup-stop" type="button" data-action="warmup-stop-here"${locked}>${escapeHtml(copy.stopHere)}</button>` : '<span></span>';
  return `<div class="warmup-controls"><button class="button button-quiet warmup-skip" type="button" data-action="warmup-skip"${locked}>${escapeHtml(copy.skip)}</button>`
    + `<button class="warmup-pause" type="button" data-action="warmup-pause" aria-label="${escapeAttribute(copy.pause)}"${locked}>${PAUSE_ICON}</button>${stop}</div>`;
}

function quitDialog(state: WarmupProgramScreenState, copy: WarmupProgramCopy): string {
  if (state.program.phase !== 'confirm-quit') {
    return '';
  }
  return `<section class="confirm-dialog warmup-quit" role="alertdialog" aria-modal="true" aria-labelledby="warmup-quit-title" data-warmup-quit><h2 id="warmup-quit-title">${escapeHtml(copy.quitQuestion)}</h2>`
    + `<div class="dialog-actions"><button class="button button-secondary" type="button" data-action="warmup-quit-no">${escapeHtml(copy.quitNo)}</button>`
    + `<button class="button button-primary" type="button" data-action="warmup-quit-yes">${escapeHtml(copy.quitYes)}</button></div></section>`;
}

/**
 * What decides how the screen is built; a frame that leaves it as it was only changes the live parts (the time left,
 * the breathing, the note of the pattern), so a button is not replaced under a press.
 */
export function warmupProgramKey(state: WarmupProgramScreenState): string {
  const { program } = state;
  const finished = program.finished === null ? '' : `${program.finished.highestMidi}/${program.finished.capChange?.from}/${program.finished.capChange?.to}`;
  return [
    program.phase, program.stepIndex, program.keyIndex, program.keyNotes.join(','), program.keyNext, program.nextTonic, program.canStopHere, program.message,
    program.measured, program.comfort.low, program.comfort.high, program.planSteps.map((step) => (step.skipped ? 1 : 0)).join(''), finished, state.canPractice, state.locale, state.notation
  ].join('|');
}

/** The whole screen of S9: a page of its own with no tab bar and no banner. */
export function warmupProgramMarkup(state: WarmupProgramScreenState): string {
  const copy = warmupProgramCopy(state.locale);
  const { phase } = state.program;
  const body = phase === 'start' ? startBody(state, copy) : phase === 'finished' ? finishedBody(state, copy) : runningBody(state, copy);
  return `<section class="warmup-program" data-warmup-program data-warmup-key="${escapeAttribute(warmupProgramKey(state))}" data-warmup-phase="${phase}" aria-labelledby="warmup-program-title">`
    + `${header(state, copy)}<div class="warmup-body">${body}</div><div class="warmup-footer">${footer(state, copy)}</div>${quitDialog(state, copy)}</section>`;
}

function setText(element: Element | null, text: string): void {
  if (element && element.textContent !== text) {
    element.textContent = text;
  }
}

/**
 * Patches the live parts of the shown screen to the state. Returns false when the screen has to be built again (its
 * key changed, or it is not there), and then changes nothing.
 */
export function updateWarmupProgramLive(root: ParentNode, state: WarmupProgramScreenState): boolean {
  const section = root.querySelector<HTMLElement>('[data-warmup-program]');
  if (!section || section.dataset.warmupKey !== warmupProgramKey(state)) {
    return false;
  }
  const copy = warmupProgramCopy(state.locale);
  const { program } = state;
  setText(section.querySelector('[data-warmup-remaining]'), copy.remaining(formatRemaining(program.remainingSec)));
  const breathing = program.breathing;
  if (breathing !== null) {
    setText(section.querySelector('[data-warmup-breath-word]'), breathing.inhale ? copy.breathIn : copy.breathOut);
    setText(section.querySelector('[data-warmup-breath-count]'), copy.breathCount(breathing.cycle, breathing.cycles));
    section.querySelector<HTMLElement>('.warmup-breath')?.setAttribute('data-inhale', String(breathing.inhale));
  }
  const target = targetParts(state);
  setText(section.querySelector('[data-warmup-target-note]'), target.primary);
  setText(section.querySelector('[data-warmup-target-alt]'), target.secondary);
  const index = program.noteClock?.index ?? null;
  section.querySelectorAll<HTMLElement>('.warmup-bar').forEach((bar) => {
    bar.toggleAttribute('data-current', index !== null && Number(bar.dataset.index) === index);
  });
  section.querySelector<HTMLElement>('[data-warmup-playhead]')?.style.setProperty('--warmup-progress', String(program.noteClock?.progress ?? 0));
  return true;
}
