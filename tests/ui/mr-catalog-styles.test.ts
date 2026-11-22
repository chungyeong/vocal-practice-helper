import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Redesign 2026-11 §7 "R2-3 구현 기준" 목록 화면: a row at least 44 px, the title on one line with an ellipsis, and
// only the sheet body scrolling. jsdom lays nothing out, so the rules are read from the style sheet here, and
// work/evidence/playwright-mr-catalog.spec.mjs measures them in a browser.

const css = readFileSync(join(import.meta.dirname, '..', '..', 'src', 'styles.css'), 'utf8');

/**
 * The value a property ends up with for a selector: the last declaration of it in the last rule that names the selector
 * in its list, so a later rule that overrides an earlier one is the one that is seen. Undefined when none sets it.
 */
function declared(source: string, selector: string, property: string): string | undefined {
  const values = Array.from(source.matchAll(/^([^{}\n]+)\{([^}]*)\}/gm))
    .filter((match) => (match[1] ?? '').split(',').some((part) => part.trim() === selector))
    .flatMap((match) => Array.from((match[2] ?? '').matchAll(/([a-z-]+)\s*:\s*([^;]+)(?:;|$)/g))
      .filter((declaration) => declaration[1] === property)
      .map((declaration) => (declaration[2] ?? '').trim()));
  return values.at(-1);
}

describe('the declared helper (the checks below are not blind)', () => {
  it('sees the last declaration of a property across rules and inside one rule', () => {
    const sheet = '.a { color: red; color: blue; }\n.b, .a { color: green; margin: 0; }\n.a { color: black; }\n.a { margin: 1px; }\n';

    expect(declared(sheet, '.a', 'color')).toBe('black');
    expect(declared(sheet, '.b', 'color')).toBe('green');
    expect(declared(sheet, '.a', 'margin')).toBe('1px');
    expect(declared(sheet, '.a', 'padding')).toBeUndefined();
  });
});

describe('the popular-song MR list styles', () => {
  // Redesign §4 "같은 역할 컴포넌트 — 목록 줄" (2026-11-22): an MR row is a screen list row, 64 px at least.
  it('gives a row at least 64 px, the height of every screen list row', () => {
    expect(declared(css, '.mr-catalog-row', 'min-block-size')).toBe('4rem');
    expect(declared(css, '.history-row', 'min-block-size')).toBe('4rem');
  });

  it('cuts the title to one line with an ellipsis, and the artist too', () => {
    for (const selector of ['.mr-catalog-title', '.mr-catalog-artist']) {
      expect(declared(css, selector, 'overflow'), selector).toBe('hidden');
      expect(declared(css, selector, 'text-overflow'), selector).toBe('ellipsis');
      expect(declared(css, selector, 'white-space'), selector).toBe('nowrap');
    }
  });

  it('leaves the scrolling to the sheet body: the list is no scroller of its own', () => {
    expect(declared(css, '.sheet-body', 'overflow-y')).toBe('auto');
    for (const selector of ['.mr-catalog-list', '.mr-catalog-body', '.mr-catalog-row']) {
      expect(declared(css, selector, 'overflow-y'), selector).toBeUndefined();
      expect(declared(css, selector, 'max-block-size'), selector).toBeUndefined();
    }
    expect(declared(css, '.mr-catalog-list', 'overflow')).toBeUndefined();
  });

  it('lays the list screen out as the sheet body\'s own parts and keeps its footer at the bottom edge while the body scrolls', () => {
    expect(declared(css, '.mr-catalog', 'display')).toBe('contents');
    expect(declared(css, '.mr-catalog-footer', 'position')).toBe('sticky');
    expect(declared(css, '.mr-catalog-footer', 'inset-block-end')).toBeDefined();
  });
});
