// @vitest-environment jsdom

import { APP_LOCALES, historyCopy, takeCompareCopy } from '../../src/i18n/catalog';
import type { ReviewTake } from '../../src/practice/take-review';
import { recordingFor, TakeRig, type RigOptions } from '../practice/fixtures/take-review-rig';
import { createTakeCompareController, type TakeCompareModel } from '../../src/ui/take-compare-controller';
import { takeCompareLayerMarkup } from '../../src/ui/take-compare-screen';

// redesign-2026-11.md §6 R3-3, S6: what the layer writes — the cards, the picker rows, the change lines and the buttons.
const A = 10;

/** A take sung as [from, to, deviation] stretches after A, on a reference of C4 for the whole section. */
function stretches(parts: ReadonlyArray<readonly [number, number, number]>, options: RigOptions = {}): ReviewTake {
  const rig = new TakeRig(options);
  for (const [from, to, deviation] of parts) {
    rig.sing(A + from, A + to, 60, deviation).mark(A + to);
  }
  return rig.sing(A + 8, A + 9.2, 60, 0).mark(A + 9.2).take();
}

function modelOf(options: { now: ReviewTake; songTakes: ReviewTake[]; sections?: Array<{ id: string; name: string; startSec: number; endSec: number; memo: string }> }): TakeCompareModel {
  const controller = createTakeCompareController({
    createAudio: () => {
      throw new Error('no audio here');
    },
    createObjectUrl: () => null,
    revokeObjectUrl: () => undefined,
    requestFrame: () => 1,
    cancelFrame: () => undefined,
    onChange: () => undefined,
    onPlayhead: () => undefined,
    readTakeAudio: async () => null
  });
  expect(controller.open({ recording: recordingFor(options.now), songTakes: options.songTakes, songName: 'My song', sections: options.sections ?? [] })).toBe(true);
  const model = controller.model('ko', 'both');
  if (!model) {
    throw new Error('the comparison did not open');
  }
  return model;
}

function render(model: TakeCompareModel, failed = ''): HTMLElement {
  const host = document.createElement('div');
  host.innerHTML = takeCompareLayerMarkup(model, failed);
  return host;
}

const text = (root: ParentNode, selector: string) => root.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? null;

describe('the change lines of the layer', () => {
  // The earlier take misses 1.0–2.0 (low) and 3.0–4.0 (high); this take fixed the first and still misses the second;
  // its long notes: none counted on either, so no long-note line.
  const earlier = stretches([[1, 2, -90], [3, 4, 100]], { id: 'then', createdAt: 100 });
  const now = stretches([[1, 2, 0], [3, 4, 100]], { id: 'now', createdAt: 200 });

  it('writes a fixed spot, then a spot that stays, each with its mark, its time from the start of the section and its note', () => {
    const root = render(modelOf({ now, songTakes: [earlier, now] }));

    expect(Array.from(root.querySelectorAll('[data-compare-change]')).map((item) => [item.getAttribute('data-compare-change'), item.getAttribute('data-change-mark'), text(item, '.compare-change-mark'), text(item, '.compare-change-text')])).toEqual([
      ['spot-fixed', 'check', '', '0:01 2옥 도 · C4 — 반음쯤 낮았던 곳이 맞았어요'],
      ['spot-still', 'up', '', '0:03 2옥 도 · C4 — 아직 반음쯤 높았어요']
    ]);
  });

  // DESIGN.md: no Unicode glyph is an icon. The marks are drawn SVG, hidden from assistive technology, so every line's
  // accessible text is the sentence alone.
  it('draws the marks as hidden SVG icons and writes none of the characters ✓ ▲ ▼ anywhere in the layer', () => {
    const root = render(modelOf({ now, songTakes: [earlier, now] }));

    expect(root.innerHTML).not.toMatch(/[✓▲▼]/u);
    const marks = Array.from(root.querySelectorAll('.compare-change-mark'));
    expect(marks).toHaveLength(2);
    for (const mark of marks) {
      expect(mark.getAttribute('aria-hidden')).toBe('true');
      const icon = mark.querySelector('svg');
      expect(icon?.getAttribute('aria-hidden')).toBe('true');
      expect(icon?.getAttribute('stroke')).toBe('currentColor');
      expect(icon?.getAttribute('viewBox')).toBe('0 0 24 24');
    }
    expect(marks[0].querySelector('svg')?.innerHTML).not.toBe(marks[1].querySelector('svg')?.innerHTML);
    expect(Array.from(root.querySelectorAll('[data-compare-change]'), (item) => item.textContent?.trim())).toEqual([
      '0:01 2옥 도 · C4 — 반음쯤 낮았던 곳이 맞았어요',
      '0:03 2옥 도 · C4 — 아직 반음쯤 높았어요'
    ]);
  });

  it('writes the long-note lines with their marks: a gain is a check and a loss an arrow up', () => {
    const reference = [{ timeSec: A, midi: 60 }, { timeSec: A + 2, midi: 62 }, { timeSec: A + 4, midi: 64 }, { timeSec: A + 6, midi: 66 }, { timeSec: A + 8, midi: null }];
    const notes = (id: string, createdAt: number, kinds: readonly ('ok' | 'low')[]) => {
      const rig = new TakeRig({ id, createdAt, reference, endSec: A + 8 });
      kinds.forEach((kind, index) => {
        const start = A + index * 2;
        rig.sing(start, start + 0.6, 60 + index * 2, kind === 'ok' ? 0 : -90).sing(start + 0.6, start + 2, 60 + index * 2, 0).mark(start + 2);
      });
      return rig.take();
    };
    const lows = notes('then', 100, ['low', 'low', 'ok', 'ok']);
    const oks = notes('now', 300, ['ok', 'ok', 'ok', 'ok']);
    const gain = render(modelOf({ now: oks, songTakes: [lows, oks] }));
    expect(Array.from(gain.querySelectorAll('[data-compare-change="long-notes"]')).map((item) => item.getAttribute('data-change-mark'))).toEqual(['check']);
    expect(gain.querySelector('[data-compare-change="long-notes"] .compare-change-mark svg')).not.toBeNull();
    expect(text(gain, '[data-compare-change="long-notes"] .compare-change-text')).toBe('긴 음 안정 2개 → 4개');
    const worse = notes('now', 300, ['low', 'low', 'low', 'low']);
    const loss = render(modelOf({ now: worse, songTakes: [oks.id === 'now' ? { ...oks, id: 'then', createdAt: 100 } : oks, worse] }));
    expect(loss.querySelector('[data-compare-change="long-notes"]')?.getAttribute('data-change-mark')).toBe('up');
    expect(loss.querySelector('[data-compare-change="long-notes"] .compare-change-mark svg')).not.toBeNull();
    expect(text(loss, '[data-compare-change="long-notes"] .compare-change-text')).toBe('긴 음 안정 4개 → 0개');
  });

  it('writes no list when nothing changed', () => {
    const same = stretches([[1, 2, 100]], { id: 'then', createdAt: 100 });
    const alsoNow = stretches([[1, 2, 100]], { id: 'now', createdAt: 200 });
    // The one spot stays: one line. A take with no spot on both writes none.
    expect(render(modelOf({ now: alsoNow, songTakes: [same, alsoNow] })).querySelectorAll('[data-compare-change]')).toHaveLength(1);
    const clean = stretches([], { id: 'now', createdAt: 200 });
    const cleanThen = stretches([], { id: 'then', createdAt: 100 });
    expect(render(modelOf({ now: clean, songTakes: [cleanThen, clean] })).querySelector('[data-compare-changes]')).toBeNull();
  });
});

describe('the cards and the picker rows', () => {
  const noReferenceThen = stretches([[1, 2, 90]], { id: 'then', createdAt: Date.UTC(2026, 10, 5, 12), reference: [] });
  const olderThen = stretches([[1, 2, 90], [3, 4, 90]], { id: 'older', createdAt: Date.UTC(2026, 10, 3, 12) });
  const now = stretches([[1, 2, 90]], { id: 'now', createdAt: Date.UTC(2026, 10, 8, 12) });

  it('gives each card its own date, number and spots, and "no reference" for a take without a reference', () => {
    const model = modelOf({ now, songTakes: [olderThen, noReferenceThen, now] });
    const root = render(model);
    const date = (at: number) => `${new Date(at).getMonth() + 1}/${new Date(at).getDate()}`;

    expect(text(root, '[data-compare-card="now"] [data-compare-card-line]')).toBe(`${date(now.createdAt)}·#3`);
    expect(text(root, '[data-compare-card="now"] [data-compare-card-spots]')).toBe(historyCopy('ko').spots(1));
    expect(text(root, '[data-compare-card="then"] [data-compare-card-line]')).toBe(`${date(noReferenceThen.createdAt)}·#2`);
    expect(text(root, '[data-compare-card="then"] [data-compare-card-spots]')).toBe('기준선 없음');
  });

  it('writes the picker rows as date, number and spots (no reference for such a take) and marks the take that is chosen', () => {
    const model = modelOf({ now, songTakes: [olderThen, noReferenceThen, now] });
    const root = render({ ...model, picking: true });
    const date = (at: number) => `${new Date(at).getMonth() + 1}/${new Date(at).getDate()}`;

    expect(Array.from(root.querySelectorAll('[data-action="compare-choose"]')).map((row) => [row.getAttribute('data-take-id'), row.textContent, row.getAttribute('aria-current')])).toEqual([
      ['then', `${date(noReferenceThen.createdAt)}·#2 · 기준선 없음`, 'true'],
      ['older', `${date(olderThen.createdAt)}·#1 · ${historyCopy('ko').spots(2)}`, 'false']
    ]);
  });
});

describe('the title, the buttons and the notice', () => {
  const earlier = stretches([[1, 2, -90]], { id: 'then', createdAt: 100 });
  const now = stretches([[1, 2, 0]], { id: 'now', createdAt: 200 });

  it('writes the range as A–B in the subtitle when no saved section has it, and the key of the take', () => {
    const bare = render(modelOf({ now, songTakes: [earlier, now] }));
    expect(text(bare, '[data-compare-subtitle]')).toBe('My song — 0:10–0:20 · 원키');
    const named = render(modelOf({ now, songTakes: [earlier, now], sections: [{ id: 's', name: '후렴', startSec: A, endSec: 20, memo: '' }] }));
    expect(text(named, '[data-compare-subtitle]')).toBe('My song — 후렴 · 원키');
    const shifted = render(modelOf({ now: stretches([[1, 2, 0]], { id: 'now', createdAt: 200, semitones: -2 }), songTakes: [stretches([[1, 2, -90]], { id: 'then', createdAt: 100, semitones: -2 }), stretches([[1, 2, 0]], { id: 'now', createdAt: 200, semitones: -2 })] }));
    expect(text(shifted, '[data-compare-subtitle]')).toBe('My song — 0:10–0:20 · −2키');
  });

  it('shows the repeat button as pressed only when repeat is on, and the play button as playing only when it plays', () => {
    const model = modelOf({ now, songTakes: [earlier, now] });
    const off = render(model);
    expect(off.querySelector('[data-action="compare-toggle-repeat"]')?.getAttribute('aria-pressed')).toBe('false');
    expect(off.querySelector('[data-action="compare-toggle-play"]')?.getAttribute('data-playing')).toBe('false');
    const on = render({ ...model, repeat: true, playing: true });
    expect(on.querySelector('[data-action="compare-toggle-repeat"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(on.querySelector('[data-action="compare-toggle-play"]')?.getAttribute('data-playing')).toBe('true');
    expect(on.querySelector('[data-action="compare-toggle-play"]')?.getAttribute('aria-label')).toBe(takeCompareCopy('ko').pause);
  });

  it('checks the chosen listening mode and no other', () => {
    const model = modelOf({ now, songTakes: [earlier, now] });
    for (const listen of ['now', 'then', 'alternate'] as const) {
      const root = render({ ...model, listen });
      expect(Array.from(root.querySelectorAll('[data-action="compare-listen"]')).filter((option) => option.getAttribute('aria-checked') === 'true').map((option) => option.getAttribute('data-listen'))).toEqual([listen]);
    }
  });

  it('writes the failure notice in its own element only when playback failed, and nothing otherwise', () => {
    const model = modelOf({ now, songTakes: [earlier, now] });
    expect(text(render({ ...model, failed: true }, 'The notice'), '[data-compare-message]')).toBe('The notice');
    expect(render({ ...model, failed: false }, 'The notice').querySelector('[data-compare-message]')?.textContent).toBe('');
  });

  it.each(APP_LOCALES)('writes the title in %s', (locale) => {
    const model = modelOf({ now, songTakes: [earlier, now] });
    const host = document.createElement('div');
    host.innerHTML = takeCompareLayerMarkup({ ...model, locale }, '');
    expect(text(host, '[data-compare-title]')).toBe(takeCompareCopy(locale).title);
  });
});

describe('the graph of the layer', () => {
  it('draws each take in its own group, the earlier one dashed by its class, and the reference bars of this take', () => {
    const now = stretches([[1, 2, 0]], { id: 'now', createdAt: 200 });
    const earlier = stretches([[3, 4, 0], [5, 6, 0]], { id: 'then', createdAt: 100 });
    const root = render(modelOf({ now, songTakes: [earlier, now] }));
    const runs = (which: string) => root.querySelectorAll(`[data-compare-curve="${which}"] path, [data-compare-curve="${which}"] circle`).length;

    expect(runs('now')).toBeGreaterThan(0);
    expect(runs('then')).toBeGreaterThan(runs('now'));
    expect(root.querySelector('[data-compare-curve="then"]')?.classList.contains('compare-curve-then')).toBe(true);
    expect(root.querySelector('[data-compare-curve="now"]')?.classList.contains('compare-curve-now')).toBe(true);
    expect(root.querySelectorAll('[data-compare-reference-bar]').length).toBe(modelOf({ now, songTakes: [earlier, now] }).graph.referenceNotes.length);
  });
});
