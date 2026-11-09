import { readFile } from 'node:fs/promises';

describe('responsive style contract', () => {
  it('does not force the document body wider than a narrow mobile viewport', async () => {
    const css = await readFile(new URL('../../src/styles.css', import.meta.url), 'utf8');
    const bodyRule = /body\s*\{([\s\S]*?)\}/.exec(css)?.[1] ?? '';

    expect(bodyRule).not.toContain('min-inline-size');
  });

  it('uses a self-hosted NanumSquare Neo hierarchy without a serif display fallback', async () => {
    const css = await readFile(new URL('../../src/styles.css', import.meta.url), 'utf8');

    expect(css).toContain('@font-face');
    expect(css).toContain('font-family: "NanumSquareNeo";');
    expect(css).toContain('url("/fonts/NanumSquareNeo-Variable.woff2") format("woff2")');
    expect(css).toContain('--font-sans: "NanumSquareNeo"');
    expect(css).toContain('--font-display: var(--font-sans);');
    expect(css).not.toContain('ui-serif');
    expect(css).not.toContain('Noto Serif KR');
  });

  it('carries no styles for the removed manual reference-note editor', async () => {
    const css = await readFile(new URL('../../src/styles.css', import.meta.url), 'utf8');

    for (const selector of ['.reference-guide', '.reference-editor', '.reference-octave', '.reference-piano', '.reference-events', '.reference-empty', '.reference-event-list', '.reference-clear']) {
      expect(css, selector).not.toContain(selector);
    }
  });

  it('gives local automatic reference analysis its own compact, token-based action panel', async () => {
    const css = await readFile(new URL('../../src/styles.css', import.meta.url), 'utf8');

    expect(css).toContain('.reference-analysis');
    expect(css).toContain('border: var(--border-hairline) solid var(--color-line);');
    expect(css).toContain('background: var(--color-surface-raised);');
  });

  it('shows a motion-safe spinner while local reference analysis is busy', async () => {
    const css = await readFile(new URL('../../src/styles.css', import.meta.url), 'utf8');

    expect(css).toContain('[data-analysis-busy="true"]::before');
    expect(css).toContain('@keyframes reference-analysis-spin');
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce[\s\S]*data-analysis-busy="true"[\s\S]*animation:\s*none/);
  });

  // Redesign 2026-11 §9.3: a touch screen has no pointer to move away, so a hover style left on a tapped
  // control stays painted until the next touch. Every :hover rule applies only where the device can hover.
  describe('hover styles on touch screens', () => {
    // One query that requires hover: a `not`, an `or` or a query list (comma) would also match a touch screen.
    const HOVER_MEDIA = /^@media\b(?!.*(?:\bnot\b|\bor\b|,)).*\(\s*hover\s*:\s*hover\s*\)/;

    /** Lists the selectors of every :hover rule that is not nested in an `@media (hover: hover)` block. */
    function hoverRulesOutsideHoverMedia(source: string): string[] {
      const css = source.replace(/\/\*[\s\S]*?\*\//g, '');
      const open: string[] = [];
      const outside: string[] = [];
      let start = 0;
      for (let index = 0; index < css.length; index += 1) {
        const char = css[index];
        if (char === '{') {
          const prelude = css.slice(start, index).trim().replace(/\s+/g, ' ');
          if (!prelude.startsWith('@') && prelude.includes(':hover') && !open.some((block) => HOVER_MEDIA.test(block))) {
            outside.push(prelude);
          }
          open.push(prelude);
          start = index + 1;
        } else if (char === '}') {
          open.pop();
          start = index + 1;
        } else if (char === ';') {
          start = index + 1;
        }
      }
      return outside;
    }

    it('finds a :hover rule outside, or after, an `@media (hover: hover)` block', () => {
      const css = '@media (hover: hover) { .a:hover { color: red; } }\n.b:hover { color: blue; }\n'
        + '@media not (hover: hover) { .c:hover { color: green; } }\n@media (min-width: 44rem) { .d:hover { color: black; } }';

      expect(hoverRulesOutsideHoverMedia(css)).toEqual(['.b:hover', '.c:hover', '.d:hover']);
    });

    it('finds a :hover rule in a media query list or `or` condition that a touch screen also matches', () => {
      const css = '@media (hover: hover), (pointer: coarse) { .e:hover { color: red; } }\n'
        + '@media (hover: hover) or (pointer: coarse) { .f:hover { color: red; } }\n'
        + '@media (hover: hover) and (min-width: 44rem) { .g:hover { color: red; } }';

      expect(hoverRulesOutsideHoverMedia(css)).toEqual(['.e:hover', '.f:hover']);
    });

    it('applies every :hover rule only inside an `@media (hover: hover)` block', async () => {
      const css = await readFile(new URL('../../src/styles.css', import.meta.url), 'utf8');

      expect(css).toContain(':hover');
      expect(hoverRulesOutsideHoverMedia(css)).toEqual([]);
    });
  });

  // Native app ads 3: the page reserves the reported banner height, plus the bottom system-bar inset only
  // while a banner is reported, below every control and fixed dialog.
  describe('the space reserved for the Android banner', () => {
    interface Rule { selectors: string[]; body: string; media: string | null }

    // Rules with their selector lists split and whitespace-normalised, so `main.app-shell, .x` counts for `.app-shell`.
    async function rules(): Promise<Rule[]> {
      const css = (await readFile(new URL('../../src/styles.css', import.meta.url), 'utf8')).replace(/\/\*[\s\S]*?\*\//g, '');
      const found: Rule[] = [];
      const mediaPattern = /@media([^{]+)\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g;
      const rulePattern = /([^{}]+)\{([^{}]*)\}/g;
      const toRule = (selector: string, body: string, media: string | null): Rule => ({
        selectors: selector.split(',').map((part) => part.trim().replace(/\s+/g, ' ')).filter((part) => part !== ''),
        body,
        media
      });
      const topLevel = css.replace(mediaPattern, (_match, query: string, body: string) => {
        for (const rule of body.matchAll(rulePattern)) {
          found.push(toRule(rule[1], rule[2], query.trim()));
        }
        return '';
      });
      for (const rule of topLevel.matchAll(rulePattern)) {
        found.push(toRule(rule[1], rule[2], null));
      }
      return found;
    }

    // The selector styles an element with the class itself, not a descendant of it.
    function targets(rule: Rule, className: string): boolean {
      return rule.selectors.some((selector) => new RegExp(`\\.${className}(?![\\w-])`).test(selector.split(/\s*[ >+~]\s*/).pop() ?? ''));
    }

    it('starts at 0 and adds the bottom system-bar inset only while a banner is reported', async () => {
      const all = await rules();
      const reserving = all.filter((rule) => rule.body.includes('--native-ad-reserved:'));

      expect(reserving.map((rule) => rule.selectors)).toEqual([[':root'], [':root[data-native-ad-visible]']]);
      expect(reserving[0]?.body).toMatch(/--native-ad-reserved:\s*0px;/);
      expect(reserving[1]?.body).toMatch(/--native-ad-reserved:\s*calc\(var\(--native-ad-inset, 0px\) \+ env\(safe-area-inset-bottom, 0px\)\);/);
    });

    // Redesign 2026-11 §5-1 R1-1: the page draws under the system bars, so the practice header keeps the top inset
    // and the transport the bottom one. An inset is a floor under the padding (max), never a cap on it (min).
    it('lets the page cover the screen and keeps the practice header and transport inside the safe area', async () => {
      const html = await readFile(new URL('../../index.html', import.meta.url), 'utf8');
      const all = await rules();

      expect(html).toMatch(/<meta name="viewport" content="[^"]*viewport-fit=cover[^"]*"/);
      expect(all.find((rule) => rule.selectors.includes('.practice-transport') && rule.media === null)?.body).toMatch(/padding-block-end:\s*max\(var\(--space-2\), env\(safe-area-inset-bottom, 0px\)\)/);
      expect(all.find((rule) => rule.selectors.includes('.practice-header') && rule.media === null && rule.body.includes('safe-area-inset-top'))?.body).toMatch(/padding-block-start:\s*max\(var\(--space-2\), env\(safe-area-inset-top, 0px\)\)/);
    });

    // Redesign 2026-11 §5-1 R1-1: a bottom sheet rises from the screen edge, so its last row stays above the bottom inset.
    it('keeps the last row of every bottom sheet above the bottom inset', async () => {
      const sheetRules = (await rules()).filter((rule) => targets(rule, 'bottom-sheet') && rule.body.includes('padding'));

      expect(sheetRules.map((rule) => rule.media)).toEqual([null]);
      expect(sheetRules[0]?.body).toMatch(/padding-block-end:\s*env\(safe-area-inset-bottom, 0px\);/);
      expect(sheetRules[0]?.body).not.toMatch(/min\([^;]*safe-area-inset/);
    });

    // Redesign 2026-11 §5-1 R1-1 (amended 2026-11-09): every screen, not only Practice, keeps its first and last
    // rows and its sides inside the safe area.
    it('keeps every page padding rule of the app shell and the boot screen at least as large as each safe-area inset', async () => {
      const paddingRules = (await rules()).filter((rule) => (targets(rule, 'app-shell') || targets(rule, 'boot-screen'))
        && !rule.selectors.some((selector) => selector.includes('[data-view="practice"]'))
        && /(^|[;{\s])padding(-inline|-block)?\s*:/.test(rule.body));
      const sides = (rule: Rule) => {
        const inline = /(^|[;{\s])padding-inline\s*:/.test(rule.body) && !/(^|[;{\s])padding\s*:/.test(rule.body);
        return inline ? ['left', 'right'] : ['top', 'right', 'bottom', 'left'];
      };

      expect(paddingRules.length).toBeGreaterThanOrEqual(4);
      for (const rule of paddingRules) {
        for (const side of sides(rule)) {
          expect(rule.body, `${rule.selectors.join(', ')} ${rule.media ?? ''} ${side}`).toMatch(new RegExp(`max\\([^;]*env\\(safe-area-inset-${side}, 0px\\)\\)`));
        }
        expect(rule.body).not.toMatch(/min\([^;]*safe-area-inset/);
      }
    });

    it('lifts every fixed confirmation dialog rule above the bottom inset when no banner holds it', async () => {
      const dialogBottom = (await rules()).filter((rule) => targets(rule, 'confirm-dialog') && /(^|[;{\s])(inset-block-end|bottom|inset)\s*:/.test(rule.body));

      expect(dialogBottom.length).toBeGreaterThanOrEqual(1);
      for (const rule of dialogBottom) {
        expect(rule.body).toMatch(/inset-block-end:\s*calc\(var\(--space-6\) \+ max\(var\(--native-ad-reserved\), env\(safe-area-inset-bottom, 0px\)\)\)/);
      }
    });

    it('keeps the reserved space under the page in every rule that sets the page\'s bottom padding', async () => {
      // The shorthand or the block-end padding; a padding-inline rule leaves the bottom alone.
      const shellPadding = (await rules()).filter((rule) => targets(rule, 'app-shell') && /(^|[;{\s])padding(-block-end|-bottom|-block)?\s*:/.test(rule.body));

      expect(shellPadding.length).toBeGreaterThanOrEqual(2);
      for (const rule of shellPadding) {
        expect(rule.body, `${rule.selectors.join(', ')} ${rule.media ?? ''}`).toContain('var(--native-ad-reserved)');
      }
    });

    it('styles the first-launch ad choice screen', async () => {
      const all = await rules();

      expect(all.some((rule) => rule.selectors.includes('.ad-choice'))).toBe(true);
      expect(all.some((rule) => rule.selectors.includes('.ad-choice-actions'))).toBe(true);
    });
  });
});
