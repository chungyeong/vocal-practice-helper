import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkMrCatalogStrict, parseMrCatalog } from '../../src/catalog/mr-catalog';

// Redesign 2026-11 §7 "R2-3 구현 기준" 스크립트: scripts/build-mr-catalog.mjs <chart> [output] run as the owner runs it,
// in a child process, always with an output path in a temp folder; it writes nothing when a line is bad, takes today's
// local date and uses no network.

const SCRIPT = fileURLToPath(new URL('../../scripts/build-mr-catalog.mjs', import.meta.url));
const REPO = fileURLToPath(new URL('../../', import.meta.url));
const CATALOG_DIR = join(REPO, 'public', 'catalog');
const ID = 'dQw4w9WgXcQ';

const catalogDirBefore = existsSync(CATALOG_DIR) ? readdirSync(CATALOG_DIR).map((name) => [name, statSync(join(CATALOG_DIR, name)).mtimeMs]) : null;
let dir = '';

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mr-catalog-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

afterAll(() => {
  // No test of the script may leave a catalog in the repository: the entry would show in the next build.
  const after = existsSync(CATALOG_DIR) ? readdirSync(CATALOG_DIR).map((name) => [name, statSync(join(CATALOG_DIR, name)).mtimeMs]) : null;
  expect(after).toEqual(catalogDirBefore);
});

function run(args: string[], options: { nodeArgs?: string[]; env?: Record<string, string> } = {}) {
  const result = spawnSync(process.execPath, [...(options.nodeArgs ?? []), SCRIPT, ...args], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, ...options.env },
    timeout: 30_000
  });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

function chart(text: string): string {
  const path = join(dir, 'chart.txt');
  writeFileSync(path, text);
  return path;
}

const outputPath = () => join(dir, 'out', 'mr-catalog.json');
const readOutput = (): unknown => JSON.parse(readFileSync(outputPath(), 'utf8'));
/** Today's local date by the calendar fields, as the test sees it. */
function localToday(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

describe('build-mr-catalog.mjs: a good chart', () => {
  it('writes the catalog the app reads, creating the output folder, and says so on stdout', () => {
    const input = chart(`# chart\n밤편지 - 아이유 | https://youtu.be/${ID}\nDynamite\tBTS\n`);

    const result = run([input, outputPath()]);

    expect(result.code).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toContain(outputPath());
    const written = readOutput();
    expect(written).toEqual({ version: 1, updated: localToday(), items: [{ title: '밤편지', artist: '아이유', videoId: ID }, { title: 'Dynamite', artist: 'BTS' }] });
    expect(parseMrCatalog(written)).toEqual(written);
    expect(checkMrCatalogStrict(written)).toEqual([]);
  });

  it('ends the file with a newline and leaves the written songs readable', () => {
    run([chart('A - B'), outputPath()]);

    expect(readFileSync(outputPath(), 'utf8').endsWith('}\n')).toBe(true);
  });

  it('reads a chart saved with a BOM and CRLF line ends', () => {
    const result = run([chart('\uFEFF# note\r\nA - B\r\nC\tD\r\n'), outputPath()]);

    expect(result.code).toBe(0);
    expect(readOutput()).toMatchObject({ items: [{ title: 'A', artist: 'B' }, { title: 'C', artist: 'D' }] });
  });

  it('overwrites an earlier output when the chart is good', () => {
    mkdirSync(join(dir, 'out'));
    writeFileSync(outputPath(), '{"old": true}');

    expect(run([chart('A - B'), outputPath()]).code).toBe(0);
    expect(readOutput()).toMatchObject({ items: [{ title: 'A', artist: 'B' }] });
  });

  it('drops the second of two songs with the same title and artist', () => {
    run([chart('A - B\na - b\n'), outputPath()]);

    expect(readOutput()).toMatchObject({ items: [{ title: 'A', artist: 'B' }] });
  });
});

describe('build-mr-catalog.mjs: a chart with a bad line', () => {
  const GOOD = '{"version":1,"updated":"2026-01-01","items":[{"title":"Keep","artist":"Me"}]}';

  function withEarlierOutput(): void {
    mkdirSync(join(dir, 'out'));
    writeFileSync(outputPath(), GOOD);
  }

  it('writes no file, lists every bad line with its number on stderr and exits non-zero', () => {
    const result = run([chart(`A - B\nC - D | https://example.com/x\n\n# note\nE - F\n${'가'.repeat(81)} - G\n`), outputPath()]);

    expect(result.code).toBe(1);
    expect(existsSync(outputPath())).toBe(false);
    expect(result.stderr).toContain(':2:');
    expect(result.stderr).toContain(':6:');
    expect(result.stderr).not.toContain(':1:');
    expect(result.stderr).not.toContain(':5:');
    expect(result.stdout).toBe('');
  });

  it('leaves an earlier good output byte for byte as it was', () => {
    withEarlierOutput();

    const result = run([chart('A - B\nbroken | nope\n'), outputPath()]);

    expect(result.code).not.toBe(0);
    expect(readFileSync(outputPath(), 'utf8')).toBe(GOOD);
  });

  it('refuses more than 500 songs without writing', () => {
    withEarlierOutput();
    const lines = Array.from({ length: 501 }, (_, index) => `Song ${index} - Artist`).join('\n');

    const result = run([chart(lines), outputPath()]);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain(':501:');
    expect(readFileSync(outputPath(), 'utf8')).toBe(GOOD);
  });

  it('accepts exactly 500 songs', () => {
    const lines = Array.from({ length: 500 }, (_, index) => `Song ${index} - Artist`).join('\n');

    expect(run([chart(lines), outputPath()]).code).toBe(0);
    expect((readOutput() as { items: unknown[] }).items).toHaveLength(500);
  });
});

describe('build-mr-catalog.mjs: how it is called', () => {
  it.each([[[]], [['a', 'b', 'c']]])('says how to call it on stderr and exits with 2 for the arguments %j', (args) => {
    const result = run(args);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain('Usage');
    expect(result.stdout).toBe('');
  });

  it('names a chart file that cannot be read, writes nothing and exits non-zero', () => {
    const missing = join(dir, 'no-such-chart.txt');

    const result = run([missing, outputPath()]);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain(missing);
    expect(existsSync(outputPath())).toBe(false);
  });

  it('names an output it cannot write and exits non-zero', () => {
    writeFileSync(join(dir, 'blocker'), 'a file where a folder is needed');
    const output = join(dir, 'blocker', 'mr-catalog.json');

    const result = run([chart('A - B'), output]);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain(output);
  });

  it('puts the default output at public/catalog/mr-catalog.json of the repository, whatever the working folder is', () => {
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', `const script = await import(${JSON.stringify(pathToFileURL(SCRIPT).href)}); console.log(script.DEFAULT_OUTPUT);`], { cwd: dir, encoding: 'utf8', timeout: 30_000 });

    expect(result.stderr).toBe('');
    expect(result.stdout.trim()).toBe(join(REPO, 'public', 'catalog', 'mr-catalog.json'));
  });
});

describe('build-mr-catalog.mjs: today\'s local date', () => {
  const dateIn = (timeZone: string, instant: string) => {
    const script = `const { localDate } = await import(${JSON.stringify(pathToFileURL(SCRIPT).href)}); console.log(localDate(new Date(${JSON.stringify(instant)})));`;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: dir, encoding: 'utf8', env: { ...process.env, TZ: timeZone }, timeout: 30_000 });
    expect(result.stderr).toBe('');
    return result.stdout.trim();
  };

  it('is the date of the PC, not the UTC date, east of Greenwich', () => {
    expect(dateIn('Asia/Seoul', '2026-11-13T16:30:00Z')).toBe('2026-11-14');
  });

  it('is the date of the PC, not the UTC date, west of Greenwich', () => {
    expect(dateIn('America/Los_Angeles', '2026-11-14T03:00:00Z')).toBe('2026-11-13');
  });

  it('pads the month and the day to two digits', () => {
    expect(dateIn('Asia/Seoul', '2026-01-04T10:00:00Z')).toBe('2026-01-04');
  });
});

describe('build-mr-catalog.mjs: no network', () => {
  /** A preload that records every fetch, socket and name lookup the process tries, in a file. */
  function recorder(): string {
    const log = join(dir, 'network.log');
    const preload = join(dir, 'record-network.mjs');
    writeFileSync(preload, `
      import { appendFileSync } from 'node:fs';
      import net from 'node:net';
      import dns from 'node:dns';
      const note = (what) => appendFileSync(${JSON.stringify(log)}, what + '\\n');
      globalThis.fetch = () => { note('fetch'); throw new Error('network is not allowed'); };
      const connect = net.Socket.prototype.connect;
      net.Socket.prototype.connect = function (...args) { note('connect'); return connect.apply(this, args); };
      const lookup = dns.lookup;
      dns.lookup = function (...args) { note('lookup'); return lookup.apply(this, args); };
    `);
    return preload;
  }
  const attempts = () => (existsSync(join(dir, 'network.log')) ? readFileSync(join(dir, 'network.log'), 'utf8').trim().split('\n') : []);

  it('makes no request while it builds a catalog with links', () => {
    const preload = recorder();

    const result = run([chart(`A - B | https://youtu.be/${ID}\nC - D\n`), outputPath()], { nodeArgs: ['--import', pathToFileURL(preload).href] });

    expect(result.code).toBe(0);
    expect(result.stderr).toBe('');
    expect(attempts()).toEqual([]);
  });

  it('would record a fetch if the script made one (the recorder is not blind)', () => {
    const preload = recorder();
    const probe = join(dir, 'probe.mjs');
    writeFileSync(probe, 'try { await fetch("https://example.com/"); } catch {}');

    spawnSync(process.execPath, ['--import', pathToFileURL(preload).href, probe], { cwd: dir, encoding: 'utf8', timeout: 30_000 });

    expect(attempts()).toEqual(['fetch']);
  });

  it('names no network module in its source', () => {
    const source = readFileSync(SCRIPT, 'utf8');

    expect(source).not.toMatch(/fetch\s*\(|node:https?|node:net|node:dns|XMLHttpRequest|WebSocket/);
  });
});
