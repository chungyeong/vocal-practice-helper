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
      expect(all.filter((rule) => rule.body.includes('safe-area-inset-bottom')).map((rule) => rule.selectors)).toEqual([[':root[data-native-ad-visible]']]);
    });

    it('keeps the reserved space under the page in every rule that sets the page\'s bottom padding', async () => {
      // The shorthand or the block-end padding; a padding-inline rule leaves the bottom alone.
      const shellPadding = (await rules()).filter((rule) => targets(rule, 'app-shell') && /(^|[;{\s])padding(-block-end|-bottom|-block)?\s*:/.test(rule.body));

      expect(shellPadding.length).toBeGreaterThanOrEqual(2);
      for (const rule of shellPadding) {
        expect(rule.body, `${rule.selectors.join(', ')} ${rule.media ?? ''}`).toContain('var(--native-ad-reserved)');
      }
    });

    it('lifts every fixed confirmation dialog rule above the reserved space', async () => {
      const dialogBottom = (await rules()).filter((rule) => targets(rule, 'confirm-dialog') && /(^|[;{\s])(inset-block-end|bottom|inset)\s*:/.test(rule.body));

      expect(dialogBottom.length).toBeGreaterThanOrEqual(1);
      for (const rule of dialogBottom) {
        expect(rule.body).toMatch(/inset-block-end:\s*calc\(var\(--space-6\) \+ var\(--native-ad-reserved\)\)/);
      }
    });

    it('styles the first-launch ad choice screen', async () => {
      const all = await rules();

      expect(all.some((rule) => rule.selectors.includes('.ad-choice'))).toBe(true);
      expect(all.some((rule) => rule.selectors.includes('.ad-choice-actions'))).toBe(true);
    });
  });
});
