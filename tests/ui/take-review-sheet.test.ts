// @vitest-environment jsdom

import { APP_LOCALES, takeCompareCopy, takeReviewCopy, takeSummaryCopy } from '../../src/i18n/catalog';
import { compareTakes, reviewTake, type TakeReview } from '../../src/practice/take-review';
import { takeReviewBodyMarkup, takeReviewSheetMarkup, type TakeReviewModel } from '../../src/ui/take-review-sheet';
import { TakeRig } from '../practice/fixtures/take-review-rig';

// redesign-2026-11.md §6 R3-2 시트 구성: title, headline and comparison line, graph, spots, long notes, buttons, details.
const A = 10;

/** 1.2 s on target at the end, with the given off-target stretches (offset, midi sung against the 60 target). */
function reviewOf(spots: readonly { fromSec: number; deviation: number }[], options: ConstructorParameters<typeof TakeRig>[0] = {}): TakeReview {
  const rig = new TakeRig(options);
  for (const spot of spots) {
    rig.sing(A + spot.fromSec, A + spot.fromSec + 1, 60, spot.deviation).mark(A + spot.fromSec + 1);
  }
  return reviewTake(rig.sing(A + 8, A + 9.2, 60, 0).mark(A + 9.2).take());
}

function modelOf(review: TakeReview, overrides: Partial<TakeReviewModel> = {}): TakeReviewModel {
  return {
    locale: 'ko',
    notation: 'both',
    review,
    section: { startSec: 40, endSec: 50 },
    sectionName: '후렴',
    ordinal: 3,
    comparison: null,
    selectedSpot: 0,
    playingSpot: null,
    playheadSec: null,
    canPlay: true,
    actions: true,
    canCompare: false,
    detailsOpen: false,
    ...overrides
  };
}

function render(model: TakeReviewModel): HTMLElement {
  const host = document.createElement('div');
  host.innerHTML = takeReviewBodyMarkup(model);
  return host;
}

const text = (root: ParentNode, selector: string) => root.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? null;

const THREE = [{ fromSec: 0, deviation: -90 }, { fromSec: 2, deviation: 100 }, { fromSec: 4, deviation: -200 }];

describe('the take review headline and comparison', () => {
  it('says how many spots there were, with no comparison line when there is no last take', () => {
    const root = render(modelOf(reviewOf(THREE)));
    expect(text(root, '[data-review-headline]')).toBe('벗어난 곳 3곳');
    expect(root.querySelector('[data-review-compare]')).toBeNull();
  });

  it('shows the change since the last take as "5 → 2" and the words fewer, more or same', () => {
    const current = reviewOf([{ fromSec: 0, deviation: 90 }, { fromSec: 2, deviation: 90 }]);
    const previous = reviewOf(Array.from({ length: 5 }, (_, index) => ({ fromSec: index * 1.6, deviation: 90 })));
    const comparison = compareTakes(current, previous);
    expect(comparison).toEqual({ previousSpotCount: 5, delta: -3 });
    const fewer = render(modelOf(current, { comparison }));
    expect(text(fewer, '[data-review-headline]')).toBe('벗어난 곳 5 → 2곳');
    expect(text(fewer, '[data-review-compare]')).toBe('지난번보다 3곳 줄었어요');
    expect(text(render(modelOf(current, { comparison: { previousSpotCount: 1, delta: 1 } })), '[data-review-compare]')).toBe('지난번보다 1곳 늘었어요');
    expect(text(render(modelOf(current, { comparison: { previousSpotCount: 2, delta: 0 } })), '[data-review-compare]')).toBe('지난번과 같아요');
    expect(text(render(modelOf(current, { comparison: { previousSpotCount: 2, delta: 0 } })), '[data-review-headline]')).toBe('벗어난 곳 2 → 2곳');
  });

  it('puts the section name and the take number in the title, the section times when it has no name, and no number when unread', () => {
    const review = reviewOf([]);
    expect(takeReviewSheetMarkup(modelOf(review))).toContain('후렴 · 3번째로 부른 것');
    expect(takeReviewSheetMarkup(modelOf(review, { sectionName: null }))).toContain('0:40–0:50 · 3번째로 부른 것');
    const noNumber = takeReviewSheetMarkup(modelOf(review, { ordinal: null }));
    expect(noNumber).toContain('>후렴<');
    expect(noNumber).not.toContain('번째');
  });

  it('escapes the section name', () => {
    const markup = takeReviewSheetMarkup(modelOf(reviewOf([]), { sectionName: '<img src=x onerror=alert(1)>' }));
    expect(markup).not.toContain('<img');
    expect(markup).toContain('&lt;img');
  });
});

describe('the off-target spots list', () => {
  it('lists each spot with its time, the target note in the notation, the step in the past tense and a symbol besides the colour', () => {
    const root = render(modelOf(reviewOf(THREE)));
    const rows = Array.from(root.querySelectorAll('[data-review-spot]'));
    expect(rows).toHaveLength(3);
    expect(text(rows[0], '[data-spot-time]')).toBe('0:00');
    expect(text(rows[0], '[data-spot-name]')).toBe('2옥 도 · C4');
    expect(text(rows[0], '[data-spot-word]')).toBe('반음쯤 낮았어요');
    expect(rows[0].getAttribute('data-spot-direction')).toBe('low');
    expect(rows[0].querySelector('[data-spot-symbol] svg')).not.toBeNull();
    expect(text(rows[1], '[data-spot-word]')).toBe('반음쯤 높았어요');
    expect(rows[1].querySelector('[data-spot-symbol] svg')).not.toBeNull();
    expect(rows[0].querySelector('[data-spot-symbol] svg')?.innerHTML).not.toBe(rows[1].querySelector('[data-spot-symbol] svg')?.innerHTML);
    expect(rows[1].getAttribute('data-spot-direction')).toBe('high');
    expect(text(rows[1], '[data-spot-time]')).toBe('0:02');
    expect(text(rows[2], '[data-spot-word]')).toBe('다른 음이었어요');
    expect(rows[2].getAttribute('data-spot-direction')).toBe('low');
  });

  // DESIGN.md: no Unicode glyph is an icon. The symbols are drawn SVG, hidden from assistive technology; a spot button's
  // accessible name is its own label or its words, never a triangle.
  it('draws the spot symbols as hidden SVG icons and writes none of the characters ▲ ▼ in the sheet', () => {
    const root = render(modelOf(reviewOf(THREE)));

    expect(root.innerHTML).not.toMatch(/[▲▼]/u);
    const symbols = Array.from(root.querySelectorAll('[data-spot-symbol]'));
    expect(symbols).toHaveLength(3);
    for (const symbol of symbols) {
      expect(symbol.getAttribute('aria-hidden')).toBe('true');
      expect(symbol.textContent).toBe('');
      const icon = symbol.querySelector('svg');
      expect(icon?.getAttribute('aria-hidden')).toBe('true');
      expect(icon?.getAttribute('stroke')).toBe('currentColor');
    }
    expect(root.querySelector('[data-review-spot]')?.textContent).toBe('0:002옥 도 · C4 — 반음쯤 낮았어요');
  });

  it('names the note as the screen notation says, and by letter outside Korean', () => {
    const review = reviewOf([{ fromSec: 0, deviation: 100 }]);
    expect(text(render(modelOf(review, { notation: 'korean' })), '[data-spot-name]')).toBe('2옥 도');
    expect(text(render(modelOf(review, { notation: 'scientific' })), '[data-spot-name]')).toBe('C4');
    expect(text(render(modelOf(review, { locale: 'en' })), '[data-spot-name]')).toBe('C4');
  });

  it('marks the selected spot and names it in the practice button, the first one by default', () => {
    const first = render(modelOf(reviewOf(THREE)));
    expect(first.querySelectorAll('[data-review-spot][aria-current="true"]')).toHaveLength(1);
    expect(first.querySelector('[data-review-spot]')?.getAttribute('aria-current')).toBe('true');
    expect(text(first, '[data-action="review-practice-spot"]')).toBe('0:00 부분만 연습');
    const second = render(modelOf(reviewOf(THREE), { selectedSpot: 1 }));
    expect(second.querySelectorAll('[data-review-spot]')[1].getAttribute('aria-current')).toBe('true');
    expect(text(second, '[data-action="review-practice-spot"]')).toBe('0:02 부분만 연습');
  });

  it('shows the stop state of the row being played and the play state of the others', () => {
    const root = render(modelOf(reviewOf(THREE), { playingSpot: 1 }));
    const rows = Array.from(root.querySelectorAll('[data-review-spot]'));
    expect(rows.map((row) => row.getAttribute('data-spot-playing'))).toEqual(['false', 'true', 'false']);
    expect(rows[1].getAttribute('aria-label')).toBe(takeReviewCopy('ko').stopPlaying);
    expect(rows[0].getAttribute('aria-label')).toBe(takeReviewCopy('ko').playFrom('0:00'));
    expect(rows[1].querySelector('[data-spot-play]')?.getAttribute('data-icon')).toBe('stop');
    expect(rows[0].querySelector('[data-spot-play]')?.getAttribute('data-icon')).toBe('play');
  });

  it('has no play mark when the take cannot tell where the pass began', () => {
    const root = render(modelOf(reviewOf(THREE), { canPlay: false }));
    expect(root.querySelectorAll('[data-review-spot]')).toHaveLength(3);
    expect(root.querySelector('[data-spot-play]')).toBeNull();
    expect(root.querySelector('[data-review-spot]')?.getAttribute('aria-label')).toBeNull();
  });

  it('says nothing strayed and offers no spot practice when there are no spots', () => {
    const root = render(modelOf(reviewOf([])));
    expect(text(root, '[data-review-headline]')).toBe('벗어난 곳 0곳');
    expect(text(root, '[data-review-no-spots]')).toBe('반음 넘게 벗어난 곳은 없었어요');
    expect(root.querySelector('[data-review-spots]')).toBeNull();
    expect(root.querySelector('[data-action="review-practice-spot"]')).toBeNull();
    expect(root.querySelector('[data-action="review-sing-again"]')).not.toBeNull();
  });

  it('lists at most three spots while the headline counts them all', () => {
    const review = reviewOf([0, 1.5, 3, 4.5, 6].map((fromSec) => ({ fromSec, deviation: 90 })));
    const root = render(modelOf(review));
    expect(root.querySelectorAll('[data-review-spot]')).toHaveLength(3);
    expect(text(root, '[data-review-headline]')).toBe('벗어난 곳 5곳');
  });
});

describe('the graph, the long notes and the details', () => {
  const stable = () => reviewOf([{ fromSec: 0, deviation: 90 }]);

  it('draws the reference bars, the curve, a circle at each spot and the playhead line', () => {
    const root = render(modelOf(reviewOf(THREE), { playheadSec: 41.5 }));
    const graph = root.querySelector('[data-review-graph]');
    expect(graph?.getAttribute('role')).toBe('img');
    expect(graph?.getAttribute('aria-label')).toBe(takeReviewCopy('ko').graphLabel);
    expect(graph?.querySelectorAll('[data-review-reference-bar]').length).toBeGreaterThan(0);
    expect(graph?.querySelectorAll('[data-review-curve] path').length).toBeGreaterThan(0);
    expect(Array.from(graph?.querySelectorAll('[data-review-spot-mark]') ?? []).map((mark) => mark.getAttribute('data-spot-direction'))).toEqual(['low', 'high', 'low']);
    const playhead = graph?.querySelector('[data-review-playhead]');
    expect(playhead?.hasAttribute('hidden')).toBe(false);
    expect(Number(playhead?.getAttribute('x1'))).toBeGreaterThan(0);
    expect(root.querySelector('[data-review-graph]')?.getAttribute('data-graph-start-sec')).toBe('40');
    expect(root.querySelector('[data-review-graph]')?.getAttribute('data-graph-end-sec')).toBe('50');
  });

  it('hides the playhead line while nothing plays', () => {
    const root = render(modelOf(stable()));
    expect(root.querySelector('[data-review-playhead]')?.hasAttribute('hidden')).toBe(true);
  });

  it('draws only the curve for a take without a reference, and says so', () => {
    const review = reviewTake(new TakeRig({ reference: [] }).sing(A, A + 2, 60, 0).mark(A + 2).take());
    const root = render(modelOf(review));
    expect(text(root, '[data-review-no-reference]')).toBe('기준선이 없는 곡이라 음 높이는 비교하지 않았어요');
    expect(root.querySelector('[data-review-headline]')).toBeNull();
    expect(root.querySelector('[data-review-reference-bar]')).toBeNull();
    expect(root.querySelectorAll('[data-review-curve] path').length).toBeGreaterThan(0);
    expect(root.querySelector('[data-review-spots]')).toBeNull();
    // Nothing was compared, so it cannot say that nothing strayed.
    expect(root.querySelector('[data-review-no-spots]')).toBeNull();
    expect(root.querySelector('[data-review-details]')).toBeNull();
    expect(root.querySelector('[data-action="review-practice-spot"]')).toBeNull();
    expect(root.querySelector('[data-action="review-sing-again"]')).not.toBeNull();
    // Its steady sung stretch is a long note.
    expect(text(root, '[data-review-long-notes]')).toBe('긴 음 1개 중 1개 안정적이었어요');
  });

  it('writes the long-note line and the earliest sagging note', () => {
    const rig = new TakeRig({ reference: [{ timeSec: A, midi: 60 }, { timeSec: A + 2.1, midi: 62 }, { timeSec: A + 4.2, midi: 64 }] });
    [0, 0, 0, 0, 0, 0, 0, 0, 0, -40].forEach((dev, index) => rig.frame(A + index * 0.21, 60, dev));
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0].forEach((dev, index) => rig.frame(A + 2.1 + index * 0.21, 62, dev));
    rig.mark(A + 4.2);
    const root = render(modelOf(reviewTake(rig.take())));
    expect(text(root, '[data-review-long-notes]')).toBe('긴 음 2개 중 1개 안정적이었어요');
    expect(text(root, '[data-review-droop]')).toBe('0:00 끝에서 처졌어요');
    expect(root.querySelector('[data-note-mark="droop"] svg')).not.toBeNull();
    expect(root.querySelector('[data-note-mark="droop"]')?.textContent).toBe('');
    expect(root.innerHTML).not.toMatch(/[▲▼]/u);
  });

  // Redesign §12-6: the long-note marks are drawn icons, never the characters ✓ and •.
  it('marks the long-note line with a drawn icon, a check when every long note held and a dot when not', () => {
    const rig = new TakeRig({ reference: [{ timeSec: A, midi: 60 }, { timeSec: A + 2.1, midi: 62 }, { timeSec: A + 4.2, midi: 64 }] });
    [0, 0, 0, 0, 0, 0, 0, 0, 0, -40].forEach((dev, index) => rig.frame(A + index * 0.21, 60, dev));
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0].forEach((dev, index) => rig.frame(A + 2.1 + index * 0.21, 62, dev));
    rig.mark(A + 4.2);
    const mixed = render(modelOf(reviewTake(rig.take())));
    const dot = mixed.querySelector('[data-note-mark="mixed"]');
    expect(dot?.querySelector('svg')).not.toBeNull();
    expect(dot?.textContent).toBe('');
    expect(mixed.textContent).not.toMatch(/[✓•]/u);

    const steady = render(modelOf(reviewTake(new TakeRig({ reference: [] }).sing(A, A + 2, 60, 0).mark(A + 2).take())));
    const check = steady.querySelector('[data-note-mark="steady"]');
    expect(check?.querySelector('svg')).not.toBeNull();
    expect(check?.textContent).toBe('');
    expect(steady.textContent).not.toMatch(/[✓•]/u);
    // The icons are decoration: the line's own text carries the meaning.
    expect(check?.getAttribute('aria-hidden')).toBe('true');
  });

  it('has no long-note line when no long note was sung', () => {
    expect(render(modelOf(reviewOf([]))).querySelector('[data-review-long-notes]')).toBeNull();
    expect(render(modelOf(reviewOf([], { reference: [{ timeSec: A, midi: 60 }, { timeSec: A + 0.5, midi: 62 }, { timeSec: A + 1, midi: 60 }, { timeSec: A + 1.5, midi: 62 }] }))).querySelector('[data-review-long-notes]')).toBeNull();
  });

  it('puts the share within 25 cents and the mean in the details, with no line about an automatic estimate', () => {
    const manual = render(modelOf(stable()));
    const details = manual.querySelector('[data-review-details]');
    expect(details).not.toBeNull();
    expect(details?.hasAttribute('open')).toBe(false);
    expect(text(details as Element, 'summary')).toBe('자세히 보기');
    expect(text(details as Element, '[data-take-summary-on-target]')).toBe(takeSummaryCopy('ko').onTarget(Math.floor(stable().detail?.onTargetPercent ?? 0)));
    expect(text(details as Element, '[data-take-summary-mean]')).toBe(takeSummaryCopy('ko').meanDeviation(stable().detail?.meanDeviationCents ?? 0));
    expect(manual.querySelector('[data-review-estimate]')).toBeNull();
    // A take whose reference copy still holds automatic events says nothing about an estimate either.
    const analysed = reviewOf([], { reference: [{ timeSec: A, midi: 60, origin: 'analysis' }] });
    expect(render(modelOf(analysed)).querySelector('[data-review-estimate]')).toBeNull();
    expect(render(modelOf(analysed)).textContent).not.toContain('자동 분석');
    expect(render(modelOf(stable(), { detailsOpen: true })).querySelector('[data-review-details]')?.hasAttribute('open')).toBe(true);
  });

  it('writes no score, grade, praise or percentage outside the details', () => {
    const root = render(modelOf(reviewOf(THREE)));
    root.querySelector('[data-review-details]')?.remove();
    expect(root.textContent).not.toMatch(/%|점수|등급|잘했|훌륭/);
  });
});

describe('a take with too little voice', () => {
  const short = () => reviewTake(new TakeRig().sing(A, A + 0.6, 60, 0).mark(A + 0.6).take());

  it('says why and what to do in place of the headline, and offers only to sing again', () => {
    const root = render(modelOf(short()));
    expect(text(root, '[data-review-short-voice]')).toBe('목소리가 잡힌 시간이 짧았어요(0.6초). 이어폰을 끼고 마이크에 가까이 다시 해 볼까요?');
    for (const selector of ['[data-review-headline]', '[data-review-graph]', '[data-review-spots]', '[data-review-no-spots]', '[data-review-long-notes]', '[data-review-details]', '[data-action="review-practice-spot"]']) {
      expect(root.querySelector(selector), selector).toBeNull();
    }
    expect(root.querySelectorAll('button')).toHaveLength(1);
    expect(root.querySelector('[data-action="review-sing-again"]')?.textContent).toBe('다시 부르기');
  });

  it('shows the seconds rounded down: 0.96 s says 0.9', () => {
    const review = reviewTake(new TakeRig().sing(A, A + 0.86, 60, 0, 0.1).frame(A + 0.9, 60, 0).mark(A + 0.96).take());
    expect(review.voicedSec).toBeCloseTo(0.96, 9);
    expect(text(render(modelOf(review)), '[data-review-short-voice]')).toContain('(0.9초)');
  });
});

describe('the comparison button', () => {
  it('is the last button, after sing again and the practice button, only when an earlier take can be compared with', () => {
    const on = render(modelOf(reviewOf(THREE), { canCompare: true }));
    expect(Array.from(on.querySelectorAll('[data-review-actions] button')).map((button) => button.getAttribute('data-action'))).toEqual(['review-sing-again', 'review-practice-spot', 'review-compare']);
    expect(on.querySelector('[data-action="review-compare"]')?.textContent).toBe('지난번과 비교');
    const off = render(modelOf(reviewOf(THREE), { canCompare: false }));
    expect(off.querySelector('[data-action="review-compare"]')).toBeNull();
  });

  it('is not shown without the actions (the song is gone), nor for a take with too little voice', () => {
    expect(render(modelOf(reviewOf(THREE), { canCompare: true, actions: false })).querySelector('[data-action="review-compare"]')).toBeNull();
    const short = reviewTake(new TakeRig().sing(A, A + 0.6, 60, 0).mark(A + 0.6).take());
    expect(render(modelOf(short, { canCompare: true })).querySelector('[data-action="review-compare"]')).toBeNull();
  });

  it('says it in every language', () => {
    for (const locale of APP_LOCALES) {
      const root = render(modelOf(reviewOf(THREE), { locale, canCompare: true }));
      expect(root.querySelector('[data-action="review-compare"]')?.textContent, locale).toBe(takeCompareCopy(locale).openButton);
    }
  });
});

describe('the buttons', () => {
  it('has the primary sing again button first and the practice button for the selected spot', () => {
    const root = render(modelOf(reviewOf(THREE)));
    const buttons = Array.from(root.querySelectorAll('[data-review-actions] button'));
    expect(buttons.map((button) => button.getAttribute('data-action'))).toEqual(['review-sing-again', 'review-practice-spot']);
    expect(buttons[0].classList.contains('button-primary')).toBe(true);
  });

  it('has neither button when the song is gone, and no compare button yet', () => {
    const root = render(modelOf(reviewOf(THREE), { actions: false }));
    expect(root.querySelector('[data-review-actions]')).toBeNull();
    expect(root.querySelector('[data-action="review-compare"]')).toBeNull();
    expect(render(modelOf(reviewOf(THREE))).querySelector('[data-action="review-compare"]')).toBeNull();
  });
});

describe('the sheet', () => {
  it('is a dialog named by its title, with a close button, and has no ad', () => {
    const host = document.createElement('div');
    host.innerHTML = takeReviewSheetMarkup(modelOf(reviewOf(THREE)));
    const sheet = host.querySelector('[data-sheet="take-review"]');
    expect(sheet?.getAttribute('role')).toBe('dialog');
    expect(host.querySelector('[data-sheet-layer="take-review"]')?.hasAttribute('hidden')).toBe(true);
    expect(host.querySelector('[data-action="close-sheet"]')).not.toBeNull();
    expect(host.querySelector('#sheet-title-take-review')?.textContent).toBe('후렴 · 3번째로 부른 것');
    expect(host.querySelector('[data-native-ad], [data-ad-slot], .ad-banner')).toBeNull();
  });
});

describe.each(APP_LOCALES)('the sheet in %s', (locale) => {
  it('is written in the language with every part present', () => {
    const copy = takeReviewCopy(locale);
    const root = render(modelOf(reviewOf(THREE), { locale, sectionName: null, comparison: { previousSpotCount: 5, delta: -2 } }));
    expect(text(root, '[data-review-headline]')).toBe(copy.headline(5, 3).join(''));
    expect(text(root, '[data-review-compare]')).toBe(copy.compareLine(-2));
    expect(text(root, '[data-review-spot] [data-spot-word]')).toBe(copy.spotWord('semitone', 'low'));
    expect(text(root, '[data-action="review-sing-again"]')).toBe(copy.singAgain);
    expect(text(root, '[data-action="review-practice-spot"]')).toBe(copy.practiceSpot('0:00'));
    expect(text(root, '[data-review-details] summary')).toBe(copy.detailsToggle);
    expect(root.querySelector('[data-review-graph]')?.getAttribute('aria-label')).toBe(copy.graphLabel);
  });
});
