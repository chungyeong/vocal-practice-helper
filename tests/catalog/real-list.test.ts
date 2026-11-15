import { readFileSync } from 'node:fs';
import { checkMrCatalogStrict, parseMrCatalog } from '../../src/catalog/mr-catalog';
import { MR_CATALOG_PATH } from '../../vite.config';

// Redesign 2026-11 §7 "R2-3 구현 기준": the bundled list is the file scripts/build-mr-catalog.mjs wrote, and it passes the
// check the build and the app apply to it.

const text = readFileSync(MR_CATALOG_PATH, 'utf8');

describe('the bundled popular-song list', () => {
  it('passes the strict check the build applies, with songs in it', () => {
    const catalog: unknown = JSON.parse(text);

    expect(checkMrCatalogStrict(catalog)).toEqual([]);
    expect(parseMrCatalog(catalog)?.items.length).toBeGreaterThan(0);
  });

  it('is the script\'s output as it writes it: two-space JSON with a final newline', () => {
    expect(text).toBe(`${JSON.stringify(JSON.parse(text), null, 2)}\n`);
  });

  it('holds no title or artist with a leading or trailing space, which the chart reading trims', () => {
    const items = (JSON.parse(text) as { items: { title: string; artist: string }[] }).items;

    for (const item of items) {
      expect(item.title, item.title).toBe(item.title.trim());
      expect(item.artist, item.title).toBe(item.artist.trim());
    }
  });
});
