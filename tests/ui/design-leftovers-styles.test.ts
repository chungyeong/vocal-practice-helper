import { readFile } from 'node:fs/promises';

// DESIGN.md leftovers (2026-11-29): the One Blue Rule, the Pitch Green Rule and the Fixed Stage Rule read from the style sheet.

async function sheet(): Promise<string> {
  return (await readFile(new URL('../../src/styles.css', import.meta.url), 'utf8')).replace(/\/\*[\s\S]*?\*\//g, '');
}

/** The declarations of the rules whose selector list holds `selector` exactly, the last one of a property winning. */
function declarations(css: string, selector: string): Record<string, string> {
  const found: Record<string, string> = {};
  for (const rule of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!rule[1].split(',').some((part) => part.trim() === selector)) {
      continue;
    }
    for (const declaration of rule[2].split(';')) {
      const split = declaration.indexOf(':');
      if (split > 0) {
        found[declaration.slice(0, split).trim()] = declaration.slice(split + 1).trim();
      }
    }
  }
  return found;
}

describe('the empty-state card', () => {
  it('draws its icon in the tertiary ink, never in the action blue', async () => {
    expect(declarations(await sheet(), '.empty-state > svg').color).toBe('var(--color-ink-tertiary)');
  });

  it('is a raised plane on the page, and the page grey where it sits on a white plane or sheet', async () => {
    const css = await sheet();

    expect(declarations(css, '.empty-state').background).toBe('var(--color-surface-raised)');
    for (const container of ['.bottom-sheet', '.history-ranges', '.settings-group']) {
      expect(declarations(css, `${container} .empty-state`).background, container).toBe('var(--color-icon-well)');
    }
  });
});

describe('the onboarding earphone card', () => {
  it('draws its icon in the tertiary ink, never in the action blue', async () => {
    expect(declarations(await sheet(), '.onboarding-earphone-card svg').color).toBe('var(--color-ink-tertiary)');
  });
});

describe('the warm-up step bar', () => {
  it('draws a finished step in a stage neutral, not in the green of pitch', async () => {
    const done = declarations(await sheet(), '.warmup-step[data-state="done"] .warmup-step-bar');

    expect(done.background).toBe('var(--color-focus-muted)');
  });
});

describe('the chosen section chip of the Practice stage', () => {
  it('takes its ground from a stage token with one value in every app theme, not a literal', async () => {
    const css = await sheet();
    const chip = declarations(css, '.app-shell[data-view="practice"] .section-chip[aria-pressed="true"]');

    expect(chip.background).toBe('var(--color-focus-chosen)');
    expect(css.match(/--color-focus-chosen:\s*([^;]+);/g)).toEqual(['--color-focus-chosen: #22304a;']);
    expect(css.match(/#22304a/gi)).toHaveLength(1);
  });
});
