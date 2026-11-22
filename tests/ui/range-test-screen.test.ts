// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { APP_LOCALES, type AppLocale } from '../../src/i18n/catalog';
import type { StageSummary } from '../../src/practice/range-test';
import type { NoteNotation } from '../../src/ui/note-notation';
import type { RangeTestState } from '../../src/ui/range-test-controller';
import {
  heldSeconds,
  ladderCells,
  noteParts,
  rangeDateLabel,
  rangeTestMarkup,
  summaryValues,
  updateRangeTestLive,
  type RangeTestScreenState
} from '../../src/ui/range-test-screen';

// redesign-2026-11.md §6 R3-4: the markup of S10, the ladder, the held seconds, the dates of the measured ranges.
const summary = (overrides: Partial<StageSummary> = {}): StageSummary => ({ sung: [], comfortable: [], lowestComfortable: null, highestComfortable: null, highestSung: null, ...overrides });

function test(overrides: Partial<RangeTestState> = {}): RangeTestState {
  return { open: true, stage: 1, phase: 'listening', current: null, center: 57, summary: summary(), low: null, message: 'none', saved: null, ...overrides };
}

function screen(overrides: Partial<RangeTestState> = {}, rest: Partial<RangeTestScreenState> = {}): RangeTestScreenState {
  return { locale: 'ko', notation: 'both', test: test(overrides), recommendation: null, ...rest };
}

let host: HTMLElement | null = null;

function mount(state: RangeTestScreenState): HTMLElement {
  host = document.createElement('div');
  host.innerHTML = rangeTestMarkup(state);
  document.body.append(host);
  return host;
}

afterEach(() => {
  host?.remove();
  host = null;
});

const text = (root: ParentNode, selector: string) => root.querySelector(selector)?.textContent ?? null;
const cells = (root: ParentNode) => Array.from(root.querySelectorAll<HTMLElement>('[data-range-cell]'));

describe('the frame of the screen', () => {
  it('has a close button with its label, the title and the stage of the test', () => {
    const root = mount(screen());
    expect(root.querySelector('[data-action="close-range-test"]')?.getAttribute('aria-label')).toBe('음역 찾기 닫기');
    expect(text(root, '#range-test-title')).toBe('음역 찾기');
    expect(text(root, '[data-range-stage]')).toBe('1 / 2 낮은 쪽');
    expect(root.querySelector('[data-range-test]')?.getAttribute('aria-labelledby')).toBe('range-test-title');
  });

  it.each([
    [1, '1 / 2 낮은 쪽', '“아—” 하고 천천히 내려가 보세요', '편하게 나는 데까지만요. 억지로 내리지 않아도 돼요.'],
    [2, '2 / 2 높은 쪽', '“아—” 하고 천천히 올라가 보세요', '편하게 나는 데까지만요. 억지로 올리지 않아도 돼요.']
  ] as const)('says the stage %i with its instruction and hint, and both stages keep the two notes under', (stage, label, instruction, hint) => {
    const root = mount(screen({ stage }));
    expect(text(root, '[data-range-stage]')).toBe(label);
    expect(text(root, '[data-range-instruction]')).toBe(instruction);
    expect(text(root, '.range-hint')).toBe(hint);
    expect(text(root, '.range-record-note')).toBe('0.5초 이상 흔들림 없이 낸 음만 기록해요.');
    expect(text(root, '.range-safety')).toBe('목이 조이거나 아프면 바로 멈추세요.');
  });

  it('asks nothing about headphones', () => {
    const root = mount(screen());
    expect(root.querySelector('[data-action="confirm-start-recording"], [data-recording-preflight], [data-sheet]')).toBeNull();
    expect(root.textContent).not.toMatch(/이어폰|헤드폰/);
  });
});

describe('the ladder', () => {
  it('has seven semitone cells from the high one down, the centre note in the middle', () => {
    const root = mount(screen({ center: 69 }));
    expect(cells(root).map((cell) => cell.dataset.rangeCell)).toEqual(['72', '71', '70', '69', '68', '67', '66']);
    expect(cells(root)[3].dataset.rangeCell).toBe('69');
  });

  it('marks the comfortable notes, the sung ones and the note being held', () => {
    const root = mount(screen({ center: 60, summary: summary({ sung: [58, 60, 61], comfortable: [60] }), current: { midi: 61, heldMs: 300 } }));
    const marks = Object.fromEntries(cells(root).map((cell) => [cell.dataset.rangeCell, cell.dataset.mark]));
    expect(marks).toEqual({ 63: 'none', 62: 'none', 61: 'sung', 60: 'comfortable', 59: 'none', 58: 'sung', 57: 'none' });
    expect(cells(root).filter((cell) => cell.hasAttribute('data-current')).map((cell) => cell.dataset.rangeCell)).toEqual(['61']);
  });

  it('stays inside the MIDI range at both ends', () => {
    expect(ladderCells(0, summary(), null).map((cell) => cell.midi)).toEqual([6, 5, 4, 3, 2, 1, 0]);
    expect(ladderCells(127, summary(), null).map((cell) => cell.midi)).toEqual([127, 126, 125, 124, 123, 122, 121]);
    expect(ladderCells(124, summary(), null).map((cell) => cell.midi)[0]).toBe(127);
  });

  it.each([
    ['ko', 'both', ['3옥 도', '2옥 시', '2옥 라♯', '2옥 라', '2옥 솔♯', '2옥 솔', '2옥 파♯']],
    ['ko', 'korean', ['3옥 도', '2옥 시', '2옥 라♯', '2옥 라', '2옥 솔♯', '2옥 솔', '2옥 파♯']],
    ['ko', 'scientific', ['C5', 'B4', 'A♯4', 'A4', 'G♯4', 'G4', 'F♯4']],
    ['en', 'both', ['C5', 'B4', 'A♯4', 'A4', 'G♯4', 'G4', 'F♯4']],
    ['es', 'korean', ['C5', 'B4', 'A♯4', 'A4', 'G♯4', 'G4', 'F♯4']]
  ] as const)('names the cells in %s with notation %s', (locale, notation, expected) => {
    const root = mount(screen({ center: 69 }, { locale: locale as AppLocale, notation: notation as NoteNotation }));
    expect(cells(root).map((cell) => cell.querySelector('.range-cell-label')?.textContent)).toEqual(expected);
  });
});

describe('the note being sung', () => {
  it('shows a dash and no hold line without a voice', () => {
    const root = mount(screen());
    expect(text(root, '[data-range-now-note]')).toBe('—');
    expect(text(root, '[data-range-now-hold]')).toBe('');
    expect(text(root, '.range-now-label')).toBe('지금 내는 음');
  });

  it.each([
    ['ko', 'both', '2옥 라', 'A4 · 0.8초 유지'],
    ['ko', 'korean', '2옥 라', '0.8초 유지'],
    ['ko', 'scientific', 'A4', '0.8초 유지'],
    ['en', 'both', 'A4', 'held 0.8 s'],
    ['es', 'both', 'A4', '0,8 s sostenida'],
    ['ja', 'both', 'A4', '0.8秒キープ']
  ] as const)('writes the big note and the hold line in %s with notation %s', (locale, notation, big, hold) => {
    const root = mount(screen({ current: { midi: 69, heldMs: 830 } }, { locale: locale as AppLocale, notation: notation as NoteNotation }));
    expect(text(root, '[data-range-now-note]')).toBe(big);
    expect(text(root, '[data-range-now-hold]')).toBe(hold);
  });

  it.each([
    [0, '0.0'],
    [99, '0.0'],
    [100, '0.1'],
    [960, '0.9'],
    [999, '0.9'],
    [1_000, '1.0'],
    [12_340, '12.3']
  ])('cuts %i ms to %s s, so 1.0 is shown from 1.0 s only', (heldMs, shown) => {
    expect(heldSeconds(heldMs, 'en')).toBe(shown);
  });

  it('splits a note into the big name and the small one', () => {
    expect(noteParts(69, 'ko', 'both')).toEqual({ primary: '2옥 라', secondary: 'A4' });
    expect(noteParts(69, 'ko', 'korean')).toEqual({ primary: '2옥 라', secondary: null });
    expect(noteParts(69, 'ko', 'scientific')).toEqual({ primary: 'A4', secondary: null });
    expect(noteParts(61, 'en', 'both')).toEqual({ primary: 'C♯4', secondary: null });
  });
});

describe('the summary', () => {
  it('says what is comfortable so far in stage 1: the lowest comfortable note, the high side not yet', () => {
    const root = mount(screen({ summary: summary({ sung: [52, 55], comfortable: [55], lowestComfortable: 55, highestComfortable: 55, highestSung: 55 }) }));
    expect(text(root, '[data-range-comfort]')).toBe('1옥 솔 · G3 ~ —');
    expect(root.querySelector('[data-range-strain]')).toBeNull();
    expect(text(root, '.range-summary-label')).toBe('편하게 낸 음');
  });

  it('takes the low side from stage 1 and the high side from stage 2, and the strain only above the comfortable note', () => {
    const low = summary({ lowestComfortable: 55 });
    const plain = mount(screen({ stage: 2, low, summary: summary({ highestComfortable: 67, highestSung: 67 }) }));
    expect(text(plain, '[data-range-comfort]')).toBe('1옥 솔 · G3 ~ 2옥 솔 · G4');
    expect(plain.querySelector('[data-range-strain]')).toBeNull();
    plain.remove();
    const strained = mount(screen({ stage: 2, low, summary: summary({ highestComfortable: 67, highestSung: 69 }) }));
    expect(text(strained, '[data-range-strain]')).toBe('~ 2옥 라 · A4');
    expect(strained.querySelectorAll('.range-summary-label')[1].textContent).toBe('힘주면 나는 음');
  });

  it('has no strain line in stage 2 before a comfortable note, and none in stage 1', () => {
    expect(summaryValues(test({ stage: 2, low: summary({ lowestComfortable: 55 }), summary: summary({ sung: [70], highestSung: 70 }) }))).toEqual({ low: 55, high: null, strain: null });
    expect(summaryValues(test({ stage: 1, summary: summary({ highestComfortable: 60, highestSung: 66, lowestComfortable: 50 }) }))).toEqual({ low: 50, high: null, strain: null });
  });

  it('writes the notes as the notation says', () => {
    const root = mount(screen({ stage: 2, low: summary({ lowestComfortable: 55 }), summary: summary({ highestComfortable: 67 }) }, { notation: 'scientific' }));
    expect(text(root, '[data-range-comfort]')).toBe('G3 ~ G4');
  });
});

describe('the messages and the buttons', () => {
  it.each([
    ['no-notes', '아직 기록한 음이 없어요. 한 음을 1초쯤 길게 내 보세요'],
    ['inverted', '높은 쪽을 다시 해 볼까요?'],
    ['save-failed', '저장하지 못했어요. 다시 눌러 주세요'],
    ['none', '']
  ] as const)('says %s in the message line, and the button to go on is there and pressable', (message, line) => {
    const root = mount(screen({ message }));
    expect(text(root, '[data-range-message]')).toBe(line);
    expect(root.querySelector<HTMLButtonElement>('[data-action="range-done"]')?.disabled).toBe(false);
    expect(text(root, '[data-action="range-done"]')).toBe('여기까지가 편해요');
  });

  it('shows the connecting line and cannot go on while the microphone is being asked', () => {
    const root = mount(screen({ phase: 'requesting' }));
    expect(text(root, '[data-range-message]')).toBe('마이크를 연결하고 있어요');
    expect(root.querySelector<HTMLButtonElement>('[data-action="range-done"]')?.disabled).toBe(true);
  });

  it('shows the pause, the button to go on and no button to finish while paused', () => {
    const root = mount(screen({ phase: 'paused', center: 55, summary: summary({ sung: [55] }) }));
    expect(text(root, '[data-range-message]')).toBe('측정을 멈췄어요. 기록한 음은 그대로 있어요.');
    expect(text(root, '[data-action="range-resume"]')).toBe('이어서 하기');
    expect(root.querySelector('[data-action="range-done"]')).toBeNull();
    expect(root.querySelector('[data-range-cell="55"]')?.getAttribute('data-mark')).toBe('sung');
  });

  it('keeps the button disabled while the save is under way', () => {
    const root = mount(screen({ phase: 'saving' }));
    expect(root.querySelector<HTMLButtonElement>('[data-action="range-done"]')?.disabled).toBe(true);
  });

  it.each([['denied', '마이크 권한이 필요합니다'], ['failed', '마이크를 시작하지 못했습니다']] as const)('shows the %s microphone with the retry button and nothing to measure', (phase, title) => {
    const root = mount(screen({ phase }));
    expect(text(root, '[data-range-gate] h2')).toBe(title);
    expect(text(root, '[data-action="range-retry-microphone"]')).toBe('마이크 다시 연결');
    expect(root.querySelector('[data-range-ladder], [data-action="range-done"]')).toBeNull();
    expect(root.querySelector('[data-action="close-range-test"]')).not.toBeNull();
  });
});

describe('the result', () => {
  const saved = { comfortLow: 55, comfortHigh: 67, strainHigh: 69, measuredAt: 1 };

  it('says the range was saved, with the range, the strain note and a close button, and no stage label', () => {
    const root = mount(screen({ phase: 'result', saved }));
    expect(text(root, '[data-range-instruction]')).toBe('편한 음역을 저장했어요');
    expect(text(root, '[data-range-comfort]')).toBe('편한 음역 1옥 솔 · G3 ~ 2옥 솔 · G4');
    expect(text(root, '[data-range-strain]')).toBe('힘주면 나는 음 ~ 2옥 라 · A4');
    expect(text(root, '[data-action="close-range-test"].button-wide')).toBe('닫기');
    expect(root.querySelector('[data-range-stage]')).toBeNull();
    expect(root.querySelector('[data-action="range-apply-key"], [data-range-recommend]')).toBeNull();
  });

  it('has no strain line when none was saved', () => {
    const root = mount(screen({ phase: 'result', saved: { ...saved, strainHigh: null } }));
    expect(root.querySelector('[data-range-strain]')).toBeNull();
  });

  it.each([
    [-2, '이 구간은 −2키가 편해요', '−2키로 연습하기'],
    [0, '이 구간은 원키가 편해요', '원키로 연습하기'],
    [3, '이 구간은 +3키가 편해요', '+3키로 연습하기']
  ])('says the key %i and offers to practise with it', (semitones, line, button) => {
    const root = mount(screen({ phase: 'result', saved }, { recommendation: { semitones, canApply: true } }));
    expect(text(root, '[data-range-recommend]')).toBe(line);
    expect(text(root, '[data-action="range-apply-key"]')).toBe(button);
    expect(root.querySelector('[data-action="close-range-test"].button-wide')).not.toBeNull();
  });

  it('says the key without the button when the key buttons are locked', () => {
    const root = mount(screen({ phase: 'result', saved }, { recommendation: { semitones: -2, canApply: false } }));
    expect(text(root, '[data-range-recommend]')).toBe('이 구간은 −2키가 편해요');
    expect(root.querySelector('[data-action="range-apply-key"]')).toBeNull();
    expect(root.querySelector('[data-action="close-range-test"].button-wide')).not.toBeNull();
  });
});

describe('six languages', () => {
  it.each(APP_LOCALES)('builds every phase in %s with its own words and no Korean outside Korean', (locale) => {
    const saved = { comfortLow: 55, comfortHigh: 67, strainHigh: 69, measuredAt: 1 };
    const states = [
      screen({ current: { midi: 69, heldMs: 700 }, summary: summary({ comfortable: [55], sung: [55], lowestComfortable: 55, highestComfortable: 55, highestSung: 55 }) }, { locale }),
      screen({ stage: 2, low: summary({ lowestComfortable: 55 }), summary: summary({ highestComfortable: 67, highestSung: 69 }), message: 'inverted' }, { locale }),
      screen({ phase: 'paused' }, { locale }),
      screen({ phase: 'denied' }, { locale }),
      screen({ phase: 'result', saved }, { locale, recommendation: { semitones: -2, canApply: true } })
    ];
    for (const state of states) {
      const root = mount(state);
      expect(root.textContent).not.toMatch(/undefined|NaN|\[object/);
      expect(HANGUL_TEST(root.textContent ?? ''), `${locale} ${state.test.phase}`).toBe(locale === 'ko');
      root.remove();
      host = null;
    }
  });
});

const HANGUL_TEST = (value: string) => /[ㄱ-ㅎㅏ-ㅣ가-힣]/.test(value);

describe('the date of a measured range', () => {
  const now = new Date(2026, 10, 16, 12, 0).getTime();

  it('is the month and the day for a date this year, also for today and yesterday', () => {
    expect(rangeDateLabel(new Date(2026, 10, 16, 9).getTime(), now, 'ko')).toBe('11월 16일');
    expect(rangeDateLabel(new Date(2026, 10, 15, 9).getTime(), now, 'ko')).toBe('11월 15일');
    expect(rangeDateLabel(new Date(2026, 0, 2, 9).getTime(), now, 'ko')).toBe('1월 2일');
    expect(rangeDateLabel(new Date(2026, 10, 16, 9).getTime(), now, 'en')).toBe('Nov 16');
  });

  it('adds the year for another year', () => {
    expect(rangeDateLabel(new Date(2025, 10, 16, 9).getTime(), now, 'ko')).toBe('2025년 11월 16일');
    expect(rangeDateLabel(new Date(2025, 10, 16, 9).getTime(), now, 'en')).toBe('Nov 16, 2025');
    expect(rangeDateLabel(new Date(2027, 0, 5, 9).getTime(), now, 'en')).toBe('Jan 5, 2027');
  });

  it('decides the year on the calendar of the device at the turn of the year', () => {
    const newYear = new Date(2027, 0, 1, 0, 0).getTime();
    expect(rangeDateLabel(new Date(2026, 11, 31, 23, 59, 59, 999).getTime(), newYear, 'ko')).toBe('2026년 12월 31일');
    expect(rangeDateLabel(newYear, newYear, 'ko')).toBe('1월 1일');
  });

  describe.each(['Pacific/Kiritimati', 'Pacific/Pago_Pago', 'Asia/Seoul', 'America/Los_Angeles'])('on the calendar of a device in %s', (zone) => {
    const previous = process.env.TZ;

    beforeEach(() => {
      process.env.TZ = zone;
    });

    afterEach(() => {
      if (previous === undefined) {
        delete process.env.TZ;
      } else {
        process.env.TZ = previous;
      }
    });

    it('counts the new year from the local midnight, not from the one of UTC', () => {
      const newYear = new Date(2027, 0, 1, 0, 0).getTime();
      expect(rangeDateLabel(new Date(2026, 11, 31, 23, 59, 59, 999).getTime(), newYear, 'ko')).toBe('2026년 12월 31일');
      expect(rangeDateLabel(newYear, newYear, 'ko')).toBe('1월 1일');
      expect(rangeDateLabel(new Date(2027, 0, 1, 0, 0, 0, 1).getTime(), new Date(2026, 11, 31, 23, 59, 59, 999).getTime(), 'ko')).toBe('2027년 1월 1일');
      const lateNight = new Date(2026, 5, 30, 23, 30).getTime();
      expect(rangeDateLabel(lateNight, new Date(2026, 6, 1, 0, 30).getTime(), 'en')).toBe('Jun 30');
    });
  });

  it('never says today or yesterday', () => {
    for (const locale of APP_LOCALES) {
      expect(rangeDateLabel(now, now, locale)).not.toMatch(/오늘|어제|today|yesterday|今日|昨日|今天|昨天|hoy|ayer/i);
    }
  });
});

describe('updating the live parts', () => {
  it('moves the ladder, the note and the summary without replacing the buttons', () => {
    const first = screen({ current: { midi: 60, heldMs: 200 }, center: 60 });
    const root = mount(first);
    const button = root.querySelector('[data-action="range-done"]');
    const close = root.querySelector('[data-action="close-range-test"]');
    const second = screen({ current: { midi: 62, heldMs: 400 }, center: 62, summary: summary({ sung: [62], comfortable: [], lowestComfortable: null }) });

    expect(updateRangeTestLive(root, second)).toBe(true);

    expect(cells(root).map((cell) => cell.dataset.rangeCell)).toEqual(['65', '64', '63', '62', '61', '60', '59']);
    expect(root.querySelector('[data-range-cell="62"]')?.getAttribute('data-mark')).toBe('sung');
    expect(text(root, '[data-range-now-note]')).toBe('2옥 레');
    expect(text(root, '[data-range-now-hold]')).toBe('D4 · 0.4초 유지');
    expect(root.querySelector('[data-action="range-done"]')).toBe(button);
    expect(root.querySelector('[data-action="close-range-test"]')).toBe(close);
  });

  it('updates the summary values as notes are recorded', () => {
    const root = mount(screen());
    const next = screen({ summary: summary({ comfortable: [55], sung: [55], lowestComfortable: 55 }) });
    expect(updateRangeTestLive(root, next)).toBe(true);
    expect(text(root, '[data-range-comfort]')).toBe('1옥 솔 · G3 ~ —');
  });

  it('asks for a new build and changes nothing when the stage, the phase, the message or the strain line changed', () => {
    const root = mount(screen());
    const before = root.innerHTML;
    for (const changed of [
      screen({ stage: 2 }),
      screen({ phase: 'paused' }),
      screen({ message: 'no-notes' }),
      screen({ stage: 2, low: summary({ lowestComfortable: 50 }), summary: summary({ highestComfortable: 60, highestSung: 64 }) }),
      screen({}, { locale: 'en' }),
      screen({}, { notation: 'scientific' }),
      screen({ phase: 'result' }, { recommendation: { semitones: 1, canApply: true } })
    ]) {
      expect(updateRangeTestLive(root, changed)).toBe(false);
    }
    expect(root.innerHTML).toBe(before);
  });

  it('asks for a build when the screen is not there, and leaves a result and a gate as they are', () => {
    const empty = document.createElement('div');
    expect(updateRangeTestLive(empty, screen())).toBe(false);
    const result = mount(screen({ phase: 'result', saved: { comfortLow: 50, comfortHigh: 60, strainHigh: null, measuredAt: 1 } }));
    const html = result.innerHTML;
    expect(updateRangeTestLive(result, screen({ phase: 'result', saved: { comfortLow: 50, comfortHigh: 60, strainHigh: null, measuredAt: 1 } }))).toBe(true);
    expect(result.innerHTML).toBe(html);
  });
});
