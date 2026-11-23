// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest';
import { APP_LOCALES, warmupProgramCopy, type AppLocale } from '../../src/i18n/catalog';
import type { NoteNotation } from '../../src/ui/note-notation';
import type { WarmupProgramViewState } from '../../src/ui/warmup-program-controller';
import { patternRows, updateWarmupProgramLive, warmupProgramKey, warmupProgramMarkup, warmupVerdictState, type WarmupProgramScreenState } from '../../src/ui/warmup-program-screen';

// redesign-2026-11.md §6 R4: the markup of S9 — start screen, step bar and pattern ladder, breathing, gates, end, question.
const STEPS = ['breathing', 'lip-trill', 'humming', 'siren', 'five-tone', 'cooldown'] as const;

function program(overrides: Partial<WarmupProgramViewState> = {}): WarmupProgramViewState {
  return {
    open: true, phase: 'call', epoch: 1, planSteps: STEPS.map((id) => ({ id, skipped: false })), comfort: { low: 48, high: 72 }, measured: true,
    stepIndex: 1, keyIndex: 2, keyCount: 11, keyDirection: 'up', keyNext: 'up', nextTonic: 53, keyNotes: [57, 55, 54, 52, 50], noteClock: null,
    remainingSec: 370, breathing: null, judging: false, canStopHere: true, cap: null, message: 'none', finished: null, ...overrides
  };
}

function screen(overrides: Partial<WarmupProgramViewState> = {}, rest: Partial<WarmupProgramScreenState> = {}): WarmupProgramScreenState {
  return { locale: 'ko', notation: 'both', program: program(overrides), canPractice: true, ...rest };
}

let host: HTMLElement | null = null;

function mount(state: WarmupProgramScreenState): HTMLElement {
  host = document.createElement('div');
  host.innerHTML = warmupProgramMarkup(state);
  document.body.append(host);
  return host;
}

afterEach(() => {
  host?.remove();
  host = null;
});

const actions = (root: ParentNode): string[] => [...root.querySelectorAll('[data-action]')].map((element) => element.getAttribute('data-action') ?? '');

/** The word a chip shows: the one of its words named by its state; every word stays in the chip to keep its room. */
const shownWord = (chip: Element | null): string => {
  const state = chip?.getAttribute('data-state') ?? '';
  return state === '' ? '' : chip?.querySelector(`[data-word="${state}"]`)?.textContent ?? '';
};
const words = (chip: Element | null): string[] => [...(chip?.querySelectorAll('[data-word]') ?? [])].map((word) => `${word.getAttribute('data-word')}=${word.textContent}`);

describe('the start screen', () => {
  it('lists the six steps, the range line, the earphones line and the time left, and starts with one button', () => {
    const root = mount(screen({ phase: 'start', stepIndex: 0, remainingSec: 513.75 }));
    expect(root.querySelectorAll('.warmup-plan-step')).toHaveLength(6);
    expect(root.querySelector('[data-warmup-range]')?.textContent).toBe('내 음역 1옥 도 · C3 ~ 3옥 도 · C5');
    expect(root.querySelector('.warmup-earphones')?.textContent).toBe(warmupProgramCopy('ko').earphones);
    expect(root.querySelector('[data-warmup-remaining]')?.textContent).toBe('남은 시간 8:34');
    expect(actions(root)).toEqual(['close-warmup-program', 'warmup-find-range', 'warmup-start']);
  });

  it('says that the range was not found, and marks a step that does not fit', () => {
    const root = mount(screen({ phase: 'start', stepIndex: 0, measured: false, planSteps: STEPS.map((id) => ({ id, skipped: id === 'siren' })) }));
    expect(root.querySelector('[data-warmup-range]')?.textContent).toBe('음역을 찾으면 내 목소리에 맞춰 드려요');
    expect(root.querySelectorAll('.warmup-plan-skipped')).toHaveLength(1);
    expect(root.querySelector('.warmup-plan-skipped')?.textContent).toBe('이 단계는 지금 음역에 맞지 않아 건너뛰었어요');
  });
});

describe('a pattern step', () => {
  it('shows the step bar, the heading with the key count, the target, the ladder and the verdict chip', () => {
    const root = mount(screen());
    expect([...root.querySelectorAll('.warmup-step')].map((step) => step.getAttribute('data-state'))).toEqual(['done', 'current', 'todo', 'todo', 'todo', 'todo']);
    expect(root.querySelector('[aria-current="step"] .warmup-step-name')?.textContent).toBe('립트릴');
    expect(root.querySelector('.warmup-step-title')?.textContent).toBe('립트릴 내려오기');
    expect(root.querySelector('[data-warmup-target-note]')?.textContent).toBe('1옥 라');
    expect(root.querySelector('[data-warmup-target-alt]')?.textContent).toBe('A3');
    // Owner feedback 4: the key count sits on the title line, and the card of the next key is gone.
    expect(root.querySelector('.warmup-title-row > .warmup-step-title + [data-warmup-key-count]')?.textContent).toBe('키 3/11');
    expect(root.querySelector('[data-warmup-keyline]')).toBeNull();
    expect(root.querySelector('[data-warmup-next]')).toBeNull();
    expect(root.textContent).not.toContain('끝나면 반음');
    expect(root.textContent).not.toContain('다음:');
    expect(root.querySelectorAll('.warmup-row')).toHaveLength(5);
    expect(root.querySelector('[data-live-note]')).not.toBeNull();
    expect(root.querySelector('[data-warmup-verdict]')).not.toBeNull();
    // The sentence of the Practice verdict is not on this screen (owner feedback 6).
    expect(root.querySelector('[data-live-status]')).toBeNull();
    expect(actions(root)).toEqual(['close-warmup-program', 'warmup-skip', 'warmup-pause', 'warmup-stop-here']);
    expect(root.querySelector('.warmup-notes .warmup-stop-hint')?.textContent).toBe(warmupProgramCopy('ko').stopHint);
  });

  it('has no stop here on a key that comes down, and counts the key the same way', () => {
    const root = mount(screen({ keyDirection: 'down', keyNext: 'down', canStopHere: false }));
    expect(actions(root)).not.toContain('warmup-stop-here');
    expect(root.querySelector('.warmup-stop-hint')).toBeNull();
    expect(root.querySelector('.warmup-notes')).not.toBeNull();
    expect(root.querySelector('[data-warmup-key-count]')?.textContent).toBe('키 3/11');
  });

  it('counts the last key of a step as n/n, from the plan of the step', () => {
    const root = mount(screen({ keyIndex: 10, keyCount: 11, keyNext: 'step-end', canStopHere: false }));
    expect(root.querySelector('[data-warmup-key-count]')?.textContent).toBe('키 11/11');
  });

  it('keeps one room of two lines for the message and the stop hint, and gives it to the message when there is one', () => {
    const copy = warmupProgramCopy('ko');
    const notes = (state: WarmupProgramScreenState) => [...(mount(state).querySelector('.warmup-notes')?.children ?? [])].map((child) => child.className);
    expect(notes(screen())).toEqual(['warmup-message', 'warmup-stop-hint']);
    host?.remove();
    expect(notes(screen({ message: 'save-failed' }))).toEqual(['warmup-message']);
    expect(host?.querySelector('.warmup-notes [data-warmup-message]')?.textContent).toBe(copy.saveFailed);
    host?.remove();
    expect(notes(screen({ phase: 'paused', canStopHere: false }))).toEqual(['warmup-message']);
    expect(host?.querySelector('.warmup-notes [data-warmup-message]')?.textContent).toBe(copy.pausedLine);
  });

  it('puts a note that comes twice in the pattern on one row of the ladder, in its two columns', () => {
    expect(patternRows([50, 54, 57, 54, 50])).toEqual([{ midi: 57, columns: [3] }, { midi: 54, columns: [2, 4] }, { midi: 50, columns: [1, 5] }]);
    const root = mount(screen({ keyNotes: [50, 52, 54, 55, 57, 55, 54, 52, 50] }));
    expect(root.querySelectorAll('.warmup-track[data-cols="9"]')).toHaveLength(5);
    expect(root.querySelectorAll('.warmup-bar')).toHaveLength(9);
  });

  it('marks the bar of the note being heard or sung, and only that one', () => {
    const root = mount(screen({ phase: 'response', keyNotes: [50, 52, 54, 55, 57], noteClock: { index: 2, progress: 0.5 } }));
    const current = [...root.querySelectorAll('.warmup-bar[data-current]')];
    expect(current).toHaveLength(1);
    expect(current[0].getAttribute('data-index')).toBe('2');
    expect(current[0].getAttribute('data-col')).toBe('3');
  });

  it('names the call and the response, says nothing in the rest (owner feedback 5), and keeps both words in the chip', () => {
    const copy = warmupProgramCopy('ko');
    const chip = (phase: WarmupProgramViewState['phase']) => {
      host?.remove();
      return mount(screen({ phase })).querySelector('[data-warmup-phase-chip]');
    };
    expect(shownWord(chip('call'))).toBe(copy.callLabel);
    expect(shownWord(chip('response'))).toBe(copy.responseLabel);
    expect(shownWord(chip('rest'))).toBe('');
    expect(host?.textContent).not.toContain('잠깐 쉬어요');
    for (const phase of ['call', 'response', 'rest', 'paused'] as const) {
      expect(words(chip(phase))).toEqual([`call=${copy.callLabel}`, `response=${copy.responseLabel}`]);
    }
  });

  it('leaves the verdict chip empty and the note unset until a frame of the response says otherwise, with every verdict word kept for its room', () => {
    const copy = warmupProgramCopy('ko');
    const root = mount(screen({ phase: 'response' }));
    const chip = root.querySelector('[data-warmup-verdict]');
    expect(shownWord(chip)).toBe('');
    expect(words(chip)).toEqual([
      `on=${copy.verdict.on}`, `high=${copy.verdict.high}`, `low=${copy.verdict.low}`,
      `octave-above=${copy.verdict['octave-above']}`, `octave-below=${copy.verdict['octave-below']}`
    ]);
    expect(root.querySelector('[data-live-note]')?.textContent).toBe('—');
  });

  it('turns a judged frame into a short state: on, a direction, an octave, or nothing', () => {
    const judged = (overrides: Partial<Parameters<typeof warmupVerdictState>[0]>) => warmupVerdictState({ voiced: true, targeted: true, verdict: null, octaveNotice: null, deviationCents: null, ...overrides });
    expect(judged({ verdict: { step: 'on', direction: null } })).toBe('on');
    for (const step of ['slightly', 'semitone', 'other'] as const) {
      expect(judged({ verdict: { step, direction: 'high' } })).toBe('high');
      expect(judged({ verdict: { step, direction: 'low' } })).toBe('low');
    }
    expect(judged({ verdict: { step: 'other', direction: 'high' }, octaveNotice: 'octave-above' })).toBe('octave-above');
    expect(judged({ verdict: { step: 'on', direction: null }, octaveNotice: 'octave-below' })).toBe('octave-below');
    // A note whose verdict is not out yet brings no news.
    expect(judged({ verdict: null })).toBeNull();
    expect(judged({ voiced: false, verdict: { step: 'on', direction: null } })).toBe('');
    expect(judged({ targeted: false, verdict: { step: 'on', direction: null } })).toBe('');
  });

  it('reads an average an octave off as that octave at once, before any verdict or octave notice', () => {
    const judged = (deviationCents: number, verdict: Parameters<typeof warmupVerdictState>[0]['verdict'] = null) =>
      warmupVerdictState({ voiced: true, targeted: true, verdict, octaveNotice: null, deviationCents });
    expect(judged(1_200)).toBe('octave-above');
    expect(judged(1_150, { step: 'other', direction: 'high' })).toBe('octave-above');
    expect(judged(1_250)).toBe('octave-above');
    expect(judged(-1_200)).toBe('octave-below');
    expect(judged(-1_249, { step: 'other', direction: 'low' })).toBe('octave-below');
    // Outside the 50-cent band of an octave the verdict decides.
    expect(judged(1_100, { step: 'other', direction: 'high' })).toBe('high');
    expect(judged(1_300, { step: 'other', direction: 'high' })).toBe('high');
    expect(judged(1_100)).toBeNull();
  });
});

describe('the breathing', () => {
  it('shows in or out and the count, with no ladder and no stop here', () => {
    const root = mount(screen({ phase: 'breathing', stepIndex: 0, keyNotes: [], keyNext: null, keyDirection: null, nextTonic: null, canStopHere: false, breathing: { cycle: 2, cycles: 5, inhale: false } }));
    expect(root.querySelector('[data-warmup-breath-word]')?.textContent).toBe('내쉬기');
    expect(root.querySelector('[data-warmup-breath-count]')?.textContent).toBe('2 / 5회');
    expect(root.querySelector('[data-warmup-ladder]')).toBeNull();
    expect(root.querySelector('[data-warmup-key-count]')).toBeNull();
    expect(actions(root)).toEqual(['close-warmup-program', 'warmup-skip', 'warmup-pause']);
  });
});

describe('the states that need the student', () => {
  it('asks to resume when paused, with nothing else to press', () => {
    const root = mount(screen({ phase: 'paused' }));
    expect(actions(root)).toEqual(['close-warmup-program', 'warmup-resume']);
    expect(root.querySelector('[data-warmup-message]')?.textContent).toBe(warmupProgramCopy('ko').pausedLine);
  });

  it('shows the denied and the failed microphone, with retry, and still lets the student skip', () => {
    for (const phase of ['mic-denied', 'mic-failed'] as const) {
      const root = mount(screen({ phase }));
      expect(root.querySelector('[data-warmup-gate]')).not.toBeNull();
      expect(actions(root)).toEqual(['close-warmup-program', 'warmup-retry', 'warmup-skip']);
      host?.remove();
    }
  });

  it('shows a sound that could not be loaded, with retry', () => {
    const root = mount(screen({ phase: 'audio-failed' }));
    expect(root.querySelector('.warmup-gate h2')?.textContent).toBe(warmupProgramCopy('ko').audioFailed);
    expect(actions(root)).toContain('warmup-retry');
  });

  it('shows the question over a locked screen, "no" before "yes", and says a record could not be saved', () => {
    const root = mount(screen({ phase: 'confirm-quit' }));
    const dialog = root.querySelector('[data-warmup-quit]');
    expect(dialog?.getAttribute('role')).toBe('alertdialog');
    expect(dialog?.querySelector('h2')?.textContent).toBe('목 풀기를 그만할까요?');
    expect([...(dialog?.querySelectorAll('button') ?? [])].map((button) => button.dataset.action)).toEqual(['warmup-quit-no', 'warmup-quit-yes']);
    expect(root.querySelector<HTMLButtonElement>('[data-action="warmup-pause"]')?.disabled).toBe(true);
    host?.remove();
    expect(mount(screen({ message: 'save-failed' })).querySelector('[data-warmup-message]')?.textContent).toBe(warmupProgramCopy('ko').saveFailed);
  });

  it('names the step that was left out while the next one runs', () => {
    expect(mount(screen({ message: 'skipped-step' })).querySelector('[data-warmup-message]')?.textContent).toBe('이 단계는 지금 음역에 맞지 않아 건너뛰었어요');
  });
});

describe('the end screen', () => {
  it('shows the finish, the highest note, the change of the limit and both buttons', () => {
    const root = mount(screen({ phase: 'finished', finished: { highestMidi: 64, capChange: { from: 65, to: 66 } } }));
    expect(root.querySelector('[data-warmup-finished]')?.textContent).toBe('오늘 목 풀기를 마쳤어요');
    expect(root.querySelector('[data-warmup-highest]')?.textContent).toBe('가장 높이 부른 음 2옥 미 · E4');
    expect(root.querySelector('[data-warmup-cap-change]')?.textContent).toBe('내 상한 2옥 파 · F4 → 2옥 파♯ · F♯4');
    expect(actions(root)).toEqual(['close-warmup-program', 'warmup-practice', 'warmup-home']);
    expect(root.querySelector('[data-warmup-remaining]')).toBeNull();
  });

  it('leaves out the highest note when nothing was sung, the change when none, and the practice button when there is no song', () => {
    const root = mount(screen({ phase: 'finished', finished: { highestMidi: null, capChange: null } }, { canPractice: false }));
    expect(root.querySelector('[data-warmup-highest]')).toBeNull();
    expect(root.querySelector('[data-warmup-cap-change]')).toBeNull();
    expect(actions(root)).toEqual(['close-warmup-program', 'warmup-home']);
  });
});

describe('the live update', () => {
  it('changes only the live parts: the time left, the breathing, the note of the pattern and the playhead', () => {
    const state = screen({ phase: 'response', noteClock: { index: 0, progress: 0 } });
    const root = mount(state);
    const skip = root.querySelector('[data-action="warmup-skip"]');
    const next = screen({ phase: 'response', remainingSec: 300, noteClock: { index: 2, progress: 0.5 } });
    expect(warmupProgramKey(next)).toBe(warmupProgramKey(state));
    expect(updateWarmupProgramLive(root, next)).toBe(true);
    expect(root.querySelector('[data-warmup-remaining]')?.textContent).toBe('남은 시간 5:00');
    expect(root.querySelector('[data-warmup-target-note]')?.textContent).toBe('1옥 파♯');
    expect(root.querySelector('[data-index="2"]')?.hasAttribute('data-current')).toBe(true);
    expect(root.querySelector('[data-index="0"]')?.hasAttribute('data-current')).toBe(false);
    expect((root.querySelector('[data-warmup-playhead]') as HTMLElement).style.getPropertyValue('--warmup-progress')).toBe('0.5');
    expect(root.querySelector('[data-action="warmup-skip"]')).toBe(skip);
  });

  it('asks for a new build when the phase, the key or the language changed, and changes nothing then', () => {
    const root = mount(screen());
    const before = root.innerHTML;
    for (const changed of [screen({ phase: 'response' }), screen({ keyIndex: 3 }), screen({}, { locale: 'en' }), screen({ canStopHere: false })]) {
      expect(updateWarmupProgramLive(root, changed)).toBe(false);
    }
    expect(root.innerHTML).toBe(before);
    expect(updateWarmupProgramLive(document.createElement('div'), screen())).toBe(false);
  });
});

describe('the six languages', () => {
  it.each(APP_LOCALES)('builds every screen in %s without a hole', (locale: AppLocale) => {
    for (const notation of ['both', 'korean', 'scientific'] as NoteNotation[]) {
      for (const phase of ['start', 'breathing', 'call', 'response', 'paused', 'mic-denied', 'audio-failed', 'confirm-quit', 'finished'] as const) {
        const root = mount(screen({ phase, stepIndex: phase === 'breathing' ? 0 : 1, breathing: phase === 'breathing' ? { cycle: 1, cycles: 5, inhale: true } : null, finished: phase === 'finished' ? { highestMidi: 64, capChange: { from: 65, to: 66 } } : null }, { locale, notation }));
        expect(root.textContent).not.toMatch(/undefined|NaN|\[object/);
        expect(root.querySelector('.warmup-title')?.textContent).toBe(warmupProgramCopy(locale).title);
        host?.remove();
      }
    }
  });
});
