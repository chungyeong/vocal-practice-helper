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

  it('styles the manual reference piano with token-based controls that remain usable on narrow screens', async () => {
    const css = await readFile(new URL('../../src/styles.css', import.meta.url), 'utf8');

    expect(css).toContain('.reference-editor');
    expect(css).toContain('.reference-piano');
    expect(css).toContain('min-block-size: var(--control-height);');
    expect(css).toContain('background: var(--color-surface-raised);');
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
});
