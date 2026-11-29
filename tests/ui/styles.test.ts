import { readFile } from 'node:fs/promises';

/** The views whose screen keeps the safe areas itself, so the app shell gives them no inset padding. */
const FULL_SCREEN_VIEWS = ['practice', 'warmup-program', 'range-test'];

describe('responsive style contract', () => {
  it('does not force the document body wider than a narrow mobile viewport', async () => {
    const css = await readFile(new URL('../../src/styles.css', import.meta.url), 'utf8');
    const bodyRule = /body\s*\{([\s\S]*?)\}/.exec(css)?.[1] ?? '';

    expect(bodyRule).not.toContain('min-inline-size');
  });

  it('uses a self-hosted Pretendard Variable hierarchy without a serif display fallback (redesign §12-1)', async () => {
    const css = await readFile(new URL('../../src/styles.css', import.meta.url), 'utf8');

    expect(css).toContain('@font-face');
    expect(css).toContain('font-family: "Pretendard Variable";');
    expect(css).toContain('url("/fonts/PretendardVariable.woff2") format("woff2")');
    expect(css).toContain('--font-sans: "Pretendard Variable"');
    expect(css).not.toContain('NanumSquare');
    expect(css).toContain('--font-display: var(--font-sans);');
    expect(css).not.toContain('ui-serif');
    expect(css).not.toContain('Noto Serif KR');
  });

  // Redesign 2026-11 §12-6 (H5a): the tertiary ink, the stage ground and a stage that no app theme changes.
  describe('the tertiary ink and the stage (redesign §12-6)', () => {
    const read = async () => (await readFile(new URL('../../src/styles.css', import.meta.url), 'utf8')).replace(/\/\*[\s\S]*?\*\//g, '');
    const value = (body: string, token: string) => new RegExp(`${token}:\\s*([^;]+);`).exec(body)?.[1]?.trim();
    const blocks = (css: string) => ({
      light: /(?:^|\})\s*:root\s*\{([^}]*--color-focus-surface[^}]*)\}/.exec(css)?.[1] ?? '',
      dark: /\.app-shell\[data-theme="dark"\]\s*\{([^}]*)\}/.exec(css)?.[1] ?? '',
      'system-dark': /@media\s*\(prefers-color-scheme:\s*dark\)\s*\{\s*\.app-shell\[data-theme="system"\]\s*\{([^}]*)\}/.exec(css)?.[1] ?? '',
      stage: /\.app-shell\[data-view="practice"\],\s*\.app-shell\[data-view="warmup-program"\]\s*\{([^}]*)\}/.exec(css)?.[1] ?? ''
    });

    it('defines the tertiary ink as #8B95A1 in the light theme and #8B8B96 in both dark blocks', async () => {
      const found = blocks(await read());
      expect(value(found.light, '--color-ink-tertiary')).toBe('#8b95a1');
      expect(value(found.dark, '--color-ink-tertiary')).toBe('#8b8b96');
      expect(value(found['system-dark'], '--color-ink-tertiary')).toBe('#8b8b96');
    });

    it('sets the stage ground #0E1116 in every block that defines it', async () => {
      const found = blocks(await read());
      for (const theme of ['light', 'dark', 'system-dark'] as const) {
        expect(value(found[theme], '--color-focus-surface'), theme).toBe('#0e1116');
      }
    });

    it('uses no weight but 400, 600 and 700', async () => {
      const weights = Array.from((await read()).replace(/@font-face\s*\{[^}]*\}/, '').matchAll(/font-weight:\s*([^;}]+)[;}]/g), (match) => match[1].trim());
      expect(weights.length).toBeGreaterThan(20);
      expect(weights.filter((weight) => !['400', '600', '700'].includes(weight))).toEqual([]);
    });

    it('makes the stage button the play blue with the stage ground as its text, both of them tokens no theme block tunes', async () => {
      const found = blocks(await read());
      expect(value(found.stage, '--color-primary')).toBe('var(--color-focus-play)');
      expect(value(found.stage, '--color-on-primary')).toBe('var(--color-focus-surface)');
      // The play blue is defined once, in the root, and the stage ground is one value in every block, so no app theme moves them.
      expect(value(found.light, '--color-focus-play')).toBe('#5b84f0');
      expect(value(found.dark, '--color-focus-play')).toBeUndefined();
      expect(value(found['system-dark'], '--color-focus-play')).toBeUndefined();
    });
  });

  // Redesign §4 R1-4: the song editor's analysis panel went with the editor and the automatic analysis went with S4a's rerun row.
  it('carries no styles for the removed manual reference-note editor and the song editor analysis panel', async () => {
    const css = await readFile(new URL('../../src/styles.css', import.meta.url), 'utf8');

    for (const selector of ['.reference-guide', '.reference-editor', '.reference-octave', '.reference-piano', '.reference-events', '.reference-empty', '.reference-event-list', '.reference-clear', '.reference-analysis', 'data-analysis-busy', 'data-reference-analysis-status', 'reference-analysis-spin']) {
      expect(css, selector).not.toContain(selector);
    }
  });

  // Redesign 2026-11 §5-3 "R1-2 구현 기준": the Practice lane draws a targeted frame within ±30 cents green and
  // any other targeted frame amber, both at least 3:1 against the lane in the light and both dark themes, and
  // the reference line in a grey dashed line that the curve colours are not mistaken for.
  describe('the Practice lane curve and reference colours', () => {
    const TOKENS = ['--color-focus-curve-on', '--color-focus-curve-off', '--color-focus-reference', '--color-focus-surface', '--color-focus-graph'] as const;
    type Token = (typeof TOKENS)[number];

    /** The tokens of the light (:root), the dark and the system-dark theme blocks. */
    async function themeTokens(): Promise<Record<'light' | 'dark' | 'system-dark', Record<Token, string>>> {
      const css = (await readFile(new URL('../../src/styles.css', import.meta.url), 'utf8')).replace(/\/\*[\s\S]*?\*\//g, '');
      const bodies = {
        light: /(?:^|\})\s*:root\s*\{([^}]*--color-focus-surface[^}]*)\}/.exec(css)?.[1] ?? '',
        dark: /\.app-shell\[data-theme="dark"\]\s*\{([^}]*)\}/.exec(css)?.[1] ?? '',
        'system-dark': /@media\s*\(prefers-color-scheme:\s*dark\)\s*\{\s*\.app-shell\[data-theme="system"\]\s*\{([^}]*)\}/.exec(css)?.[1] ?? ''
      };
      const read = (body: string) => Object.fromEntries(TOKENS.map((token) => [token, new RegExp(`${token}:\\s*(#[0-9a-f]{6});`).exec(body)?.[1] ?? ''])) as Record<Token, string>;
      return { light: read(bodies.light), dark: read(bodies.dark), 'system-dark': read(bodies['system-dark']) };
    }

    function channels(hex: string): [number, number, number] {
      return [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16)) as [number, number, number];
    }

    // WCAG 2 relative luminance and contrast ratio.
    function contrast(left: string, right: string): number {
      const luminance = (hex: string) => {
        const [red, green, blue] = channels(hex).map((value) => {
          const channel = value / 255;
          return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
      };
      const [lighter, darker] = [luminance(left), luminance(right)].sort((a, b) => b - a);
      return (lighter + 0.05) / (darker + 0.05);
    }

    it('checks the contrast ratio the WCAG way', () => {
      expect(contrast('#ffffff', '#000000')).toBeCloseTo(21, 5);
      expect(contrast('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
    });

    it('defines every curve and reference token in all three theme blocks', async () => {
      for (const [theme, tokens] of Object.entries(await themeTokens())) {
        for (const token of TOKENS) {
          expect(tokens[token], `${theme} ${token}`).toMatch(/^#[0-9a-f]{6}$/);
        }
      }
    });

    it('keeps the green and the amber curve at least 3:1 against the lane in every theme', async () => {
      for (const [theme, tokens] of Object.entries(await themeTokens())) {
        expect(contrast(tokens['--color-focus-curve-on'], tokens['--color-focus-surface']), `${theme} on`).toBeGreaterThanOrEqual(3);
        expect(contrast(tokens['--color-focus-curve-off'], tokens['--color-focus-surface']), `${theme} off`).toBeGreaterThanOrEqual(3);
      }
    });

    it('makes the on curve green, the off curve amber and the reference grey, each distinct from the others', async () => {
      for (const [theme, tokens] of Object.entries(await themeTokens())) {
        const [onRed, onGreen, onBlue] = channels(tokens['--color-focus-curve-on']);
        const [offRed, offGreen, offBlue] = channels(tokens['--color-focus-curve-off']);
        const reference = channels(tokens['--color-focus-reference']);
        expect(onGreen > onRed && onGreen > onBlue, `${theme} on is green`).toBe(true);
        expect(offRed > offGreen && offGreen > offBlue, `${theme} off is amber`).toBe(true);
        expect(Math.max(...reference) - Math.min(...reference), `${theme} reference is grey`).toBeLessThanOrEqual(32);
        const colours = [tokens['--color-focus-curve-on'], tokens['--color-focus-curve-off'], tokens['--color-focus-reference'], tokens['--color-focus-graph']];
        expect(new Set(colours).size, `${theme} colours`).toBe(4);
      }
    });

    it('colours the curve classes from the tokens and draws the reference lines grey and dashed', async () => {
      const css = (await readFile(new URL('../../src/styles.css', import.meta.url), 'utf8')).replace(/\/\*[\s\S]*?\*\//g, '');

      expect(css).toMatch(/\.live-pitch-chart \[data-curve-class="on"\]\s*\{\s*color:\s*var\(--color-focus-curve-on\);\s*\}/);
      expect(css).toMatch(/\.live-pitch-chart \[data-curve-class="off"\]\s*\{\s*color:\s*var\(--color-focus-curve-off\);\s*\}/);
      // No rule sets the stroke or fill of the live curve, which would cover the class colours.
      expect(css).not.toMatch(/\[data-live-curve\][^{]*\{[^}]*\b(stroke|fill)\s*:/);
      expect(css).toMatch(/\.live-pitch-chart \[data-reference-curve\] path\s*\{[^}]*stroke:\s*var\(--color-focus-reference\);[^}]*stroke-dasharray:/);
      expect(css).toMatch(/\.live-pitch-chart \[data-target-lane\]\s*\{\s*color:\s*var\(--color-focus-reference\);\s*\}/);
    });

    it('keeps the height of an empty lane status pill and hides it', async () => {
      const css = (await readFile(new URL('../../src/styles.css', import.meta.url), 'utf8')).replace(/\/\*[\s\S]*?\*\//g, '');

      expect(/\.lane-heading \.status-pill\s*\{([^}]*)\}/.exec(css)?.[1]).toMatch(/min-block-size:\s*calc\(1\.4em \+ 2 \* var\(--space-2\)\);/);
      expect(css).toMatch(/\.lane-heading \.status-pill:empty\s*\{\s*visibility:\s*hidden;\s*\}/);
    });

    it('keeps the note row at the full-size note line height and carries no estimate badge styles', async () => {
      const css = (await readFile(new URL('../../src/styles.css', import.meta.url), 'utf8')).replace(/\/\*[\s\S]*?\*\//g, '');

      expect(/^\.lane-note\s*\{([^}]*)\}/m.exec(css)?.[1]).toMatch(/font-size:\s*var\(--lane-note-size\);[^}]*line-height:\s*1\.1;/);
      expect(/^\.lane-note-row\s*\{([^}]*)\}/m.exec(css)?.[1]).toMatch(/min-block-size:\s*calc\(1\.1 \* var\(--lane-note-size\)\);/);
      expect(css).not.toContain('.lane-badge');
      expect(css).not.toContain('data-take-summary-estimate');
    });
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
      expect(reserving[1]?.body).toMatch(/--native-ad-reserved:\s*calc\(var\(--native-ad-inset, 0px\) \+ var\(--safe-bottom\)\);/);
    });

    // Redesign 2026-11 §5-1 하단 여백 개정 (owner feedback 17): the bottom system bar is read once, so every rule that
    // clears it follows the same value; a bottom control keeps 12 px above what is under it, and only what is there.
    it('reads the bottom system bar in one place and keeps a 12 px gap above the bar or the banner, none with nothing under', async () => {
      const css = await readFile(new URL('../../src/styles.css', import.meta.url), 'utf8');
      const all = await rules();
      const root = all.find((rule) => rule.selectors.length === 1 && rule.selectors[0] === ':root' && rule.body.includes('--safe-bottom:'))?.body ?? '';
      const visible = all.find((rule) => rule.selectors.includes(':root[data-native-ad-visible]'))?.body ?? '';

      expect(css.match(/env\(safe-area-inset-bottom/g)).toHaveLength(1);
      expect(root).toMatch(/--safe-bottom:\s*env\(safe-area-inset-bottom, 0px\);/);
      expect(root).toMatch(/--below-controls:\s*var\(--safe-bottom\);/);
      expect(root).toMatch(/--bottom-gap:\s*min\(max\(var\(--native-ad-reserved\), var\(--safe-bottom\)\), 0\.75rem\);/);
      expect(visible).toMatch(/--below-controls:\s*0px;/);
    });

    // Redesign 2026-11 §5-1 R1-1: the page draws under the system bars, so the practice header keeps the top inset
    // and the transport the bottom one. An inset is a floor under the padding (max), never a cap on it (min).
    it('lets the page cover the screen and keeps the practice header and transport inside the safe area', async () => {
      const html = await readFile(new URL('../../index.html', import.meta.url), 'utf8');
      const all = await rules();

      expect(html).toMatch(/<meta name="viewport" content="[^"]*viewport-fit=cover[^"]*"/);
      expect(all.find((rule) => rule.selectors.includes('.practice-transport') && rule.media === null)?.body).toMatch(/padding-block-end:\s*max\(var\(--space-2\), calc\(var\(--below-controls\) \+ var\(--bottom-gap\)\)\)/);
      expect(all.find((rule) => rule.selectors.includes('.practice-header') && rule.media === null && rule.body.includes('safe-area-inset-top'))?.body).toMatch(/padding-block-start:\s*max\(var\(--space-2\), env\(safe-area-inset-top, 0px\)\)/);
    });

    // Redesign 2026-11 §5-1 R1-1: a bottom sheet rises from the screen edge, so its last row stays above the bottom inset.
    it('keeps the last row of every bottom sheet above the bottom inset', async () => {
      const sheetRules = (await rules()).filter((rule) => targets(rule, 'bottom-sheet') && rule.body.includes('padding'));

      expect(sheetRules.map((rule) => rule.media)).toEqual([null]);
      expect(sheetRules[0]?.body).toMatch(/padding-block-end:\s*calc\(var\(--safe-bottom\) \+ var\(--bottom-gap\)\);/);
      expect(sheetRules[0]?.body).not.toMatch(/min\([^;]*safe-area-inset/);
    });

    // Redesign 2026-11 §5-1 R1-1 (amended 2026-11-09): every screen, not only Practice, keeps its first and last
    // rows and its sides inside the safe area.
    it('keeps every page padding rule of the app shell and the boot screen at least as large as each safe-area inset', async () => {
      const paddingRules = (await rules()).filter((rule) => (targets(rule, 'app-shell') || targets(rule, 'boot-screen'))
        && !rule.selectors.some((selector) => FULL_SCREEN_VIEWS.some((view) => selector.includes(`[data-view="${view}"]`)))
        && /(^|[;{\s])padding(-inline|-block)?\s*:/.test(rule.body));
      const sides = (rule: Rule) => {
        const inline = /(^|[;{\s])padding-inline\s*:/.test(rule.body) && !/(^|[;{\s])padding\s*:/.test(rule.body);
        return inline ? ['left', 'right'] : ['top', 'right', 'bottom', 'left'];
      };

      expect(paddingRules.length).toBeGreaterThanOrEqual(4);
      for (const rule of paddingRules) {
        for (const side of sides(rule)) {
          // The bottom system bar is read through --safe-bottom (§5-1 하단 여백 개정).
          const inset = side === 'bottom' ? 'var\\(--safe-bottom\\)' : `env\\(safe-area-inset-${side}, 0px\\)`;
          expect(rule.body, `${rule.selectors.join(', ')} ${rule.media ?? ''} ${side}`).toMatch(new RegExp(`max\\([^;]*${inset}\\)`));
        }
        expect(rule.body).not.toMatch(/min\([^;]*safe-area-inset/);
      }
    });

    it('pads the full screens the shell leaves to them by the top inset, and their footers by the bottom inset', async () => {
      const all = await rules();
      const body = (selector: string) => all.filter((rule) => rule.selectors.includes(selector)).map((rule) => rule.body).join(' ');

      // The screen keeps the bars and the bottom gap in its own padding, so its content box is the height left that its
      // short-screen rules measure; its footer adds what is missing to the 16 px it keeps with nothing under it.
      for (const selector of ['.warmup-program', '.range-test']) {
        expect(body(selector), selector).toMatch(/padding-block:\s*env\(safe-area-inset-top, 0px\) calc\(var\(--below-controls\) \+ var\(--bottom-gap\)\)/);
        expect(body(selector), selector).toMatch(/container:\s*[a-z-]+ \/ size/);
      }
      for (const selector of ['.warmup-footer', '.range-footer']) {
        expect(body(selector), selector).toMatch(/max\(0px, calc\(var\(--space-4\) - var\(--below-controls\) - var\(--bottom-gap\)\)\)/);
      }
    });

    it('lifts every fixed confirmation dialog rule above the bottom inset when no banner holds it', async () => {
      const dialogBottom = (await rules()).filter((rule) => targets(rule, 'confirm-dialog') && /(^|[;{\s])(inset-block-end|bottom|inset)\s*:/.test(rule.body));

      expect(dialogBottom.length).toBeGreaterThanOrEqual(1);
      for (const rule of dialogBottom) {
        expect(rule.body).toMatch(/inset-block-end:\s*calc\(var\(--space-6\) \+ max\(var\(--native-ad-reserved\), var\(--safe-bottom\)\)\)/);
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

    // Redesign 2026-11 §4 R1-5: the ad choice sheet (S12), onboarding (S1) and the Settings groups (S11).
    it('styles the ad choice sheet, onboarding and the Settings groups', async () => {
      const all = await rules();

      for (const selector of ['.ad-choice-actions', '.onboarding', '.onboarding-options', '.settings-group', '.settings-group-title']) {
        expect(all.some((rule) => rule.selectors.includes(selector)), selector).toBe(true);
      }
      expect(all.some((rule) => rule.selectors.includes('.ad-choice'))).toBe(false);
    });
  });
});
