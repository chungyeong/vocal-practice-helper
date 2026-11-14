import { readFileSync, readdirSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import viteConfig, { createViteConfig } from '../../vite.config';

// Redesign 2026-11 §7 "R2-3 구현 기준" 진입: the build decides whether the popular-song entry shows, from the list file
// it bundles; a file the app would not read whole stops the build, so a hand edit cannot ship a build without the entry.

const FIXTURE_PATH = join(import.meta.dirname, '..', 'fixtures', 'mr-catalog.json');
const ADMOB_PATH = join(import.meta.dirname, '..', '..', 'admob.config.json');
const PUBLIC_PATH = join(import.meta.dirname, '..', '..', 'public');
const BUILD = { command: 'build', mode: 'production' };
const GOOD_SONG = { title: 'A', artist: 'B' };

let directory = '';

async function fixture(name: string, content: unknown): Promise<string> {
  const path = join(directory, name);
  await writeFile(path, typeof content === 'string' ? content : JSON.stringify(content));
  return path;
}

const flagOf = (path: string, env: { command: string; mode: string } = BUILD) => createViteConfig(env, ADMOB_PATH, path).define?.__MR_CATALOG_AVAILABLE__;

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'vocal-drill-mr-catalog-'));
});

afterAll(async () => {
  await rm(directory, { recursive: true, force: true });
});

afterEach(() => {
  delete process.env.VOCAL_DRILL_MR_CATALOG;
});

describe('the popular-song entry flag of the build', () => {
  it('is true for a file with songs', async () => {
    expect(flagOf(await fixture('one.json', { version: 1, updated: '2026-11-14', items: [GOOD_SONG] }))).toBe('true');
    expect(flagOf(FIXTURE_PATH)).toBe('true');
  });

  it('is false when the file is absent', () => {
    expect(flagOf(join(directory, 'not-there.json'))).toBe('false');
  });

  it('is false for a file with no songs', async () => {
    expect(flagOf(await fixture('empty.json', { version: 1, updated: '2026-11-14', items: [] }))).toBe('false');
  });

  it('is false in the test mode, whatever the file says, so a committed list changes no test', () => {
    expect(flagOf(FIXTURE_PATH, { command: 'serve', mode: 'test' })).toBe('false');
  });

  it.each([
    ['text that is not JSON', '{ "version": 1, '],
    ['another version', { version: 2, updated: '2026-11-14', items: [GOOD_SONG] }],
    ['a date that is not a date', { version: 1, updated: '2026-02-30', items: [GOOD_SONG] }],
    ['items that are no array', { version: 1, updated: '2026-11-14', items: 'x' }],
    ['a song the app would drop', { version: 1, updated: '2026-11-14', items: [GOOD_SONG, { title: '', artist: '' }] }],
    ['a video id the app would drop', { version: 1, updated: '2026-11-14', items: [{ ...GOOD_SONG, videoId: 'short' }] }],
    ['more than 500 songs', { version: 1, updated: '2026-11-14', items: Array.from({ length: 501 }, (_, index) => ({ title: `S${index}`, artist: '' })) }],
    ['a value that is no object', '[]']
  ])('stops the build for a file with %s, naming the file', async (name, content) => {
    const path = await fixture(`bad-${name.replaceAll(' ', '-')}.json`, content);

    expect(() => flagOf(path)).toThrow(path);
  });

  it('stops the serve command too, so the dev server does not hide a broken file', async () => {
    const path = await fixture('bad-serve.json', { version: 2, updated: '2026-11-14', items: [GOOD_SONG] });

    expect(() => flagOf(path, { command: 'serve', mode: 'development' })).toThrow(path);
  });

  it('stops the build when the path is not a file it can read', () => {
    expect(() => flagOf(directory)).toThrow(directory);
  });

  it('reads the path of VOCAL_DRILL_MR_CATALOG in the configuration the build uses', async () => {
    expect(typeof viteConfig).toBe('function');
    if (typeof viteConfig !== 'function') {
      return;
    }
    const configure = (): unknown => viteConfig({ command: 'build', mode: 'production', isSsrBuild: false, isPreview: false });
    const flag = (config: unknown) => (config as { define?: Record<string, string> }).define?.__MR_CATALOG_AVAILABLE__;

    expect(flag(configure())).toBe('false');
    process.env.VOCAL_DRILL_MR_CATALOG = FIXTURE_PATH;
    expect(flag(configure())).toBe('true');
    process.env.VOCAL_DRILL_MR_CATALOG = join(directory, 'absent-by-env.json');
    expect(flag(configure())).toBe('false');
    process.env.VOCAL_DRILL_MR_CATALOG = await fixture('bad-by-env.json', 'nope');
    expect(() => configure()).toThrow('bad-by-env.json');
  });

  it('keeps the test list out of public/, whose files the build ships', () => {
    const fixtureText = readFileSync(FIXTURE_PATH, 'utf8');
    const shipped = (folder: string): string[] => readdirSync(folder, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory()
      ? shipped(join(folder, entry.name))
      : [join(folder, entry.name)]));

    expect(shipped(PUBLIC_PATH).filter((file) => readFileSync(file, 'utf8') === fixtureText)).toEqual([]);
  });
});
