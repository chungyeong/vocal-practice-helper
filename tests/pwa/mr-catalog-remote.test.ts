import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as viteModule from '../../vite.config';
import { createViteConfig } from '../../vite.config';
import { MR_CATALOG_URL } from '../../src/catalog/mr-catalog';

// Redesign 2026-11 §7 "R2-3d" 목록 위치, 진입, 앱 읽기: the popular-song list is read from its own Cloudflare Pages
// project, so the build bundles no list, has no flag for one, and every place that writes the CSP lets the app connect there.

const REPO = join(import.meta.dirname, '..', '..');
const ADMOB_PATH = join(REPO, 'admob.config.json');
const CATALOG_ORIGIN = 'https://vocal-drill-catalog.pages.dev';

describe('the build has no popular-song list of its own', () => {
  it.each([
    ['a web build', { command: 'build', mode: 'production' }],
    ['the dev server', { command: 'serve', mode: 'development' }],
    ['the unit tests', { command: 'serve', mode: 'test' }]
  ])('defines no flag for the entry in %s, and the entry needs none', (_name, env) => {
    const define = createViteConfig(env, ADMOB_PATH).define ?? {};

    expect(Object.keys(define)).not.toContain('__MR_CATALOG_AVAILABLE__');
  });

  it('exports nothing that reads a list file, and the repository keeps no list file for the build', () => {
    expect(Object.keys(viteModule).filter((name) => /catalog/i.test(name))).toEqual([]);
    expect(existsSync(join(REPO, 'public', 'catalog'))).toBe(false);
  });

  it('names the list by the address of its Pages project, which is the origin the CSP lets the app connect to', () => {
    expect(new URL(MR_CATALOG_URL).origin).toBe(CATALOG_ORIGIN);
  });
});

describe('every CSP of the app lets it connect to the list project, and only there beyond YouTube', () => {
  const EXPECTED = `connect-src 'self' https://www.youtube.com ${CATALOG_ORIGIN};`;

  it.each(['vite.config.ts', 'public/_headers', 'docker/nginx.conf'])('has the same connect-src in %s everywhere it writes one', (file) => {
    const directives = [...readFileSync(join(REPO, file), 'utf8').matchAll(/connect-src[^;]*;/g)].map((match) => match[0]);

    expect(directives.length).toBeGreaterThan(0);
    expect(new Set(directives)).toEqual(new Set([EXPECTED]));
  });
});
