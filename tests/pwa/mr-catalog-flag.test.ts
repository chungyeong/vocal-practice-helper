import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { parseMrCatalog } from '../../src/catalog/mr-catalog';
import viteConfig, { createViteConfig, MR_CATALOG_PATH } from '../../vite.config';

// Redesign 2026-11 §7 "R2-3 구현 기준" 진입: the build decides whether the popular-song entry shows, from the list file
// it bundles; a file the app would not read whole stops the build, so a hand edit cannot ship a build without the entry.

const FIXTURE_PATH = join(import.meta.dirname, '..', 'fixtures', 'mr-catalog.json');
const ADMOB_PATH = join(import.meta.dirname, '..', '..', 'admob.config.json');
const REPO_PATH = join(import.meta.dirname, '..', '..');
const PUBLIC_PATH = join(REPO_PATH, 'public');
const BUILD = { command: 'build', mode: 'production' };
const GOOD_SONG = { title: 'A', artist: 'B' };

let directory = '';

async function fixture(name: string, content: unknown): Promise<string> {
  const path = join(directory, name);
  await writeFile(path, typeof content === 'string' ? content : JSON.stringify(content));
  return path;
}

/** Whether the list file of the repository is there with a song in it, as the owner's first commit of it will make true. */
function repositoryHasList(): boolean {
  return existsSync(MR_CATALOG_PATH) && (parseMrCatalog(JSON.parse(readFileSync(MR_CATALOG_PATH, 'utf8')))?.items.length ?? 0) > 0;
}

const titlesOf = (file: string): string => {
  try {
    return JSON.stringify(parseMrCatalog(JSON.parse(readFileSync(file, 'utf8')))?.items.map((item) => item.title));
  } catch {
    return '';
  }
};
/** Whether a JSON file holds the songs of the test list, whatever its layout. */
const holdsFixtureSongs = (file: string): boolean => titlesOf(file) === titlesOf(FIXTURE_PATH);
const jsonFiles = (folder: string): string[] => (existsSync(folder)
  ? readdirSync(folder, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? jsonFiles(join(folder, entry.name)) : entry.name.endsWith('.json') ? [join(folder, entry.name)] : []))
  : []);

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

    expect(flag(configure())).toBe(String(repositoryHasList()));
    process.env.VOCAL_DRILL_MR_CATALOG = FIXTURE_PATH;
    expect(flag(configure())).toBe('true');
    process.env.VOCAL_DRILL_MR_CATALOG = join(directory, 'absent-by-env.json');
    expect(flag(configure())).toBe('false');
    process.env.VOCAL_DRILL_MR_CATALOG = await fixture('bad-by-env.json', 'nope');
    expect(() => configure()).toThrow('bad-by-env.json');
  });

  it('looks for the list at public/catalog/mr-catalog.json when no path is given, where the script writes it', () => {
    expect(MR_CATALOG_PATH).toBe(join(PUBLIC_PATH, 'catalog', 'mr-catalog.json'));
    expect(flagOf(MR_CATALOG_PATH)).toBe(String(repositoryHasList()));
  });

  it.each([
    ['CP949 (an Excel text file)', Uint8Array.from([0x7b, 0x22, 0xc7, 0xd1, 0x22, 0x7d])],
    ['UTF-16 with a BOM', Buffer.from('\uFEFF{"version": 1}', 'utf16le')]
  ])('stops the build for a list file in %s, naming the encoding', async (_name, bytes) => {
    const path = join(directory, `encoded-${bytes.length}.json`);
    await writeFile(path, bytes);

    expect(() => flagOf(path)).toThrow(/UTF-8/);
    expect(() => flagOf(path)).toThrow(path);
  });

  it('reads a list saved as UTF-8 with a BOM', async () => {
    const text = JSON.stringify({ version: 1, updated: '2026-11-14', items: [{ title: '한', artist: '' }] });

    expect(flagOf(await fixture('bom.json', `\uFEFF${text}`))).toBe('true');
  });

  it('keeps the test list out of public/ and dist/, whose files the build ships: no JSON there holds its songs, however it is laid out', () => {
    expect([...jsonFiles(PUBLIC_PATH), ...jsonFiles(join(REPO_PATH, 'dist'))].filter(holdsFixtureSongs)).toEqual([]);
  });

  it('recognises the test list in a copy that is laid out differently (the check above is not blind)', async () => {
    const compact = await fixture('compact-copy.json', JSON.stringify(JSON.parse(readFileSync(FIXTURE_PATH, 'utf8'))));

    expect(readFileSync(compact, 'utf8')).not.toBe(readFileSync(FIXTURE_PATH, 'utf8'));
    expect(holdsFixtureSongs(compact)).toBe(true);
    expect(holdsFixtureSongs(await fixture('other.json', { version: 1, updated: '2026-11-14', items: [{ title: 'Other', artist: '' }] }))).toBe(false);
  });
});
