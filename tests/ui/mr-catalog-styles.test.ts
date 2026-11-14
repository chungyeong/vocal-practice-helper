import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Redesign 2026-11 §7 "R2-3 구현 기준" 목록 화면: a row at least 44 px, the title on one line with an ellipsis, and
// only the sheet body scrolling. jsdom lays nothing out, so the rules are read from the style sheet here, and
// work/evidence/playwright-mr-catalog.spec.mjs measures them in a browser.

const css = readFileSync(join(import.meta.dirname, '..', '..', 'src', 'styles.css'), 'utf8');

/** The declarations of the rules whose selector list names the selector. */
function rule(selector: string): string {
  return Array.from(css.matchAll(/^([^{}\n]+)\{([^}]*)\}/gm))
    .filter((match) => (match[1] ?? '').split(',').some((part) => part.trim() === selector))
    .map((match) => match[2])
    .join(' ');
}

describe('the popular-song MR list styles', () => {
  it('gives a row at least 44 px, which the large control height of 3.25rem keeps', () => {
    expect(rule('.mr-catalog-row')).toMatch(/min-block-size:\s*var\(--control-height-lg\)/);
    expect(css).toMatch(/--control-height-lg:\s*3\.25rem/);
  });

  it('cuts the title to one line with an ellipsis', () => {
    const title = rule('.mr-catalog-title');

    expect(title).toMatch(/overflow:\s*hidden/);
    expect(title).toMatch(/text-overflow:\s*ellipsis/);
    expect(title).toMatch(/white-space:\s*nowrap/);
  });

  it('leaves the scrolling to the sheet body: the list is no scroller of its own', () => {
    expect(rule('.sheet-body')).toMatch(/overflow-y:\s*auto/);
    expect(rule('.mr-catalog-list')).not.toMatch(/overflow(-y)?:\s*(auto|scroll)/);
    expect(rule('.mr-catalog-list')).not.toMatch(/max-block-size|block-size:\s*\d/);
    expect(rule('.mr-catalog-body')).not.toMatch(/overflow(-y)?:\s*(auto|scroll)/);
  });

  it('lays the list screen out as the sheet body\'s own parts and keeps its footer at the bottom edge while the body scrolls', () => {
    expect(rule('.mr-catalog')).toMatch(/display:\s*contents/);
    expect(rule('.mr-catalog-footer')).toMatch(/position:\s*sticky/);
    expect(rule('.mr-catalog-footer')).toMatch(/inset-block-end/);
  });
});
