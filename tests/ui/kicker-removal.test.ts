import { readdir, readFile } from 'node:fs/promises';

// Redesign 2026-11 §12-6 (H5a): no screen draws a kicker line (a small heading over a title); where the line named a
// region, the region keeps that name as an aria-label (the range test and warm-up gates are read in their e2e specs).

describe('no kicker line (redesign §12-6)', () => {
  it('has no kicker element in any UI source and no kicker rule in the stylesheet', async () => {
    const folder = new URL('../../src/ui/', import.meta.url);
    const files = (await readdir(folder)).filter((name) => name.endsWith('.ts'));
    expect(files.length).toBeGreaterThan(10);
    for (const name of files) {
      expect(await readFile(new URL(name, folder), 'utf8'), name).not.toMatch(/class="kicker"/);
    }
    expect(await readFile(new URL('../../src/styles.css', import.meta.url), 'utf8')).not.toContain('.kicker');
  });
});
