import { spawnSync } from 'node:child_process';
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkMrCatalogStrict, parseMrCatalog } from '../../src/catalog/mr-catalog';
import { MR_CATALOG_PATH } from '../../vite.config';

// Redesign 2026-11 §7 "R2-3 구현 기준" 스크립트: scripts/build-mr-catalog.mjs <chart> [output] run as the owner runs it,
// in a child process, always with an output path in a temp folder; it writes nothing when a line is bad, takes today's
// local date and uses no network.

const SCRIPT = fileURLToPath(new URL('../../scripts/build-mr-catalog.mjs', import.meta.url));
const REPO = fileURLToPath(new URL('../../', import.meta.url));
const CATALOG_DIR = join(REPO, 'public', 'catalog');
const ID = 'dQw4w9WgXcQ';

const catalogDirBefore = existsSync(CATALOG_DIR) ? readdirSync(CATALOG_DIR).map((name) => [name, statSync(join(CATALOG_DIR, name)).mtimeMs]) : null;
let dir = '';

/** Whether the temporary folder's file system names one file by two spellings (a case or a Unicode normalization form). */
function probeSpellings(): { caseInsensitive: boolean; normalizing: boolean } {
  const probe = mkdtempSync(join(tmpdir(), 'mr-catalog-fs-'));
  try {
    writeFileSync(join(probe, 'Ab'), '');
    writeFileSync(join(probe, '차'.normalize('NFD')), '');
    return { caseInsensitive: existsSync(join(probe, 'aB')), normalizing: existsSync(join(probe, '차'.normalize('NFC'))) };
  } finally {
    rmSync(probe, { recursive: true, force: true });
  }
}
const SPELLINGS = probeSpellings();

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

function chart(text: string | Uint8Array): string {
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

  it('overwrites an earlier list when the chart is good', () => {
    mkdirSync(join(dir, 'out'));
    writeFileSync(outputPath(), '{"version":1,"updated":"2026-01-01","items":[{"title":"Old","artist":"Song"}]}');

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

describe('build-mr-catalog.mjs: input it refuses', () => {
  const GOOD = '{"version":1,"updated":"2026-01-01","items":[{"title":"Keep","artist":"Me"}]}';

  function withEarlierOutput(): void {
    mkdirSync(join(dir, 'out'));
    writeFileSync(outputPath(), GOOD);
  }

  it.each([
    ['an empty file', ''],
    ['only comments and blank lines', '# only a note\n\n   \n\t\n'],
    ['only a BOM', '﻿']
  ])('refuses a chart of %s with 0 songs: nothing is written and the earlier list stays', (_name, text) => {
    withEarlierOutput();

    const result = run([chart(text), outputPath()]);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('no songs');
    expect(readFileSync(outputPath(), 'utf8')).toBe(GOOD);
  });

  it('refuses a chart of 0 songs without an earlier output as well, and writes no file', () => {
    expect(run([chart('\n'), outputPath()]).code).toBe(1);
    expect(existsSync(outputPath())).toBe(false);
  });

  it.each([
    ['a list file given as the chart', '{\n  "version": 1,\n  "items": []\n}\n'],
    ['a JSON array', '[{"title": "A"}]'],
    ['a list after a BOM and blank lines', '﻿\n  \n{"version": 1}'],
    ['a bracket title on the first line', '[MV] Title - Artist\nOther - Song']
  ])('refuses %s, which starts with { or [, and tells why', (_name, text) => {
    withEarlierOutput();

    const result = run([chart(text), outputPath()]);

    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(/starts with \{ or \[/);
    expect(readFileSync(outputPath(), 'utf8')).toBe(GOOD);
  });

  it('takes a { or [ after the first line as an ordinary title', () => {
    expect(run([chart('# first\n[MV] Title - Artist\n{x} - Y'), outputPath()]).code).toBe(0);
    expect(readOutput()).toMatchObject({ items: [{ title: '[MV] Title', artist: 'Artist' }, { title: '{x}', artist: 'Y' }] });
  });

  it('refuses an output that is the chart file, whichever way it is spelled, and leaves the chart as it was', () => {
    const input = chart('A - B\n');
    symlinkSync(input, join(dir, 'link.txt'));

    for (const output of [input, join(dir, '.', 'chart.txt'), join(dir, 'link.txt'), 'chart.txt']) {
      const result = run([input, output]);

      expect(result.code, output).toBe(1);
      expect(result.stderr, output).toContain('same file');
      expect(readFileSync(input, 'utf8'), output).toBe('A - B\n');
    }
  });

  it('refuses an output that is a hard link of the chart, a second name of the same file', () => {
    const input = chart('A - B\n');
    const link = join(dir, 'hard.txt');
    linkSync(input, link);

    const result = run([input, link]);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('same file');
    expect(readFileSync(input, 'utf8')).toBe('A - B\n');
  });

  // The file system, not the spelling, tells whether two paths are one file: on a case-insensitive or normalizing one (the
  // owner's macOS) a path keeps the spelling it was typed in, so the paths differ as strings and are one file.
  it.skipIf(!SPELLINGS.caseInsensitive)('refuses an output that differs from the chart only in case (runs on a case-insensitive file system; skipped on a case-sensitive one)', () => {
    writeFileSync(join(dir, 'Chart.txt'), 'A - B\n');

    const result = run([join(dir, 'Chart.txt'), join(dir, 'chart.txt')]);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('same file');
    expect(readFileSync(join(dir, 'Chart.txt'), 'utf8')).toBe('A - B\n');
  });

  it.skipIf(!SPELLINGS.caseInsensitive)('refuses an output whose folder differs from the chart\'s only in case (runs on a case-insensitive file system; skipped on a case-sensitive one)', () => {
    mkdirSync(join(dir, 'Charts'));
    writeFileSync(join(dir, 'Charts', 'c.txt'), 'A - B\n');

    const result = run([join(dir, 'Charts', 'c.txt'), join(dir, 'charts', 'c.txt')]);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('same file');
    expect(readFileSync(join(dir, 'Charts', 'c.txt'), 'utf8')).toBe('A - B\n');
  });

  it.skipIf(!SPELLINGS.normalizing)('refuses an output named in NFC when the chart is stored in NFD (runs on a normalizing file system; skipped on one that is not)', () => {
    const stored = join(dir, '차트.txt'.normalize('NFD'));
    writeFileSync(stored, 'A - B\n');

    const result = run([stored, join(dir, '차트.txt'.normalize('NFC'))]);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('same file');
    expect(readFileSync(stored, 'utf8')).toBe('A - B\n');
  });

  it('writes to a different file that does not exist yet, though it sits beside the chart', () => {
    const input = chart('A - B\n');

    expect(run([input, join(dir, 'chart.json')]).code).toBe(0);
    expect(readFileSync(input, 'utf8')).toBe('A - B\n');
  });

  it.each([
    ['CP949 (an Excel text file)', Uint8Array.from([0x54, 0x20, 0x2d, 0x20, 0xc7, 0xd1, 0xb1, 0xdb, 0x0a])],
    ['UTF-16 with a BOM', Buffer.from('﻿A - B\n', 'utf16le')],
    ['UTF-16 big endian', Uint8Array.from([0xfe, 0xff, 0x00, 0x41, 0x00, 0x0a])],
    ['a truncated UTF-8 character', Uint8Array.from([0x41, 0x20, 0x2d, 0x20, 0xed, 0x95])]
  ])('refuses a chart in %s and names the encoding, writing nothing', (_name, bytes) => {
    withEarlierOutput();
    const input = chart(bytes);

    const result = run([input, outputPath()]);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('UTF-8');
    expect(result.stderr).toContain(input);
    expect(readFileSync(outputPath(), 'utf8')).toBe(GOOD);
  });

  it('reads UTF-8 with and without a BOM, and plain ASCII', () => {
    for (const bytes of [Buffer.from('﻿한 - 가\n'), Buffer.from('한 - 가\n'), Buffer.from('A - B\n')]) {
      expect(run([chart(bytes), outputPath()]).code).toBe(0);
    }
    expect(readOutput()).toMatchObject({ items: [{ title: 'A', artist: 'B' }] });
  });

  it('refuses a chart in CR-only lines no more: it reads each line as a song', () => {
    expect(run([chart('Hype Boy\tNewJeans\rLove Dive\tIVE\rDitto\tNewJeans\r'), outputPath()]).code).toBe(0);
    expect((readOutput() as { items: unknown[] }).items).toHaveLength(3);
  });

  it('reports a line with a link mixed into the words, with its number', () => {
    const result = run([chart('A - B\nHype Boy - NewJeans |https://youtu.be/dQw4w9WgXcQ\n'), outputPath()]);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain(':2:');
  });
});

describe('build-mr-catalog.mjs: the write', () => {
  const GOOD = '{"version":1,"updated":"2026-01-01","items":[{"title":"Keep","artist":"Me"}]}';

  /** A preload that makes every file write stop half way, as a full disk or a killed process would. */
  function failingWrites(): string {
    const preload = join(dir, 'fail-writes.mjs');
    writeFileSync(preload, `
      import fs from 'node:fs';
      import { syncBuiltinESMExports } from 'node:module';
      const write = fs.writeFileSync;
      fs.writeFileSync = (path, data, ...rest) => {
        write(path, String(data).slice(0, 10), ...rest);
        throw new Error('disk full');
      };
      syncBuiltinESMExports();
    `);
    return preload;
  }

  it('keeps the earlier list whole when the write fails half way, and leaves no half-written file beside it', () => {
    mkdirSync(join(dir, 'out'));
    writeFileSync(outputPath(), GOOD);

    const result = run([chart('A - B'), outputPath()], { nodeArgs: ['--import', pathToFileURL(failingWrites()).href] });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('disk full');
    expect(readFileSync(outputPath(), 'utf8')).toBe(GOOD);
    expect(readdirSync(join(dir, 'out'))).toEqual(['mr-catalog.json']);
  });

  it('leaves only the list in its folder after a good write, whose temporary file is gone', () => {
    expect(run([chart('A - B'), outputPath()]).code).toBe(0);

    expect(readdirSync(join(dir, 'out'))).toEqual(['mr-catalog.json']);
  });

  it('would catch a write that goes straight to the output (the failing preload is not blind)', () => {
    const probe = join(dir, 'probe.mjs');
    writeFileSync(probe, `import { writeFileSync } from 'node:fs'; try { writeFileSync(${JSON.stringify(join(dir, 'direct.json'))}, '0123456789abcdef'); } catch {}`);

    spawnSync(process.execPath, ['--import', pathToFileURL(failingWrites()).href, probe], { cwd: dir, encoding: 'utf8', timeout: 30_000 });

    expect(readFileSync(join(dir, 'direct.json'), 'utf8')).toBe('0123456789');
  });
});

describe('build-mr-catalog.mjs: where the build looks for the list', () => {
  it('writes by default exactly where the build reads the list from', () => {
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', `const script = await import(${JSON.stringify(pathToFileURL(SCRIPT).href)}); console.log(script.DEFAULT_OUTPUT);`], { cwd: dir, encoding: 'utf8', timeout: 30_000 });

    expect(result.stdout.trim()).toBe(MR_CATALOG_PATH);
    expect(MR_CATALOG_PATH).toBe(join(REPO, 'public', 'catalog', 'mr-catalog.json'));
  });
});

describe('build-mr-catalog.mjs: updated is the local date of the PC when the whole script runs', () => {
  /** The calendar date in a zone, as the PC there would show it. */
  const dateIn = (timeZone: string, at: Date) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);

  it.each(['Pacific/Kiritimati', 'Etc/GMT+12', 'Asia/Seoul', 'America/Los_Angeles'])('writes the date of %s', (timeZone) => {
    const before = new Date();
    run([chart('A - B'), outputPath()], { env: { TZ: timeZone } });
    const after = new Date();

    const written = (readOutput() as { updated: string }).updated;
    expect([dateIn(timeZone, before), dateIn(timeZone, after)]).toContain(written);
  });

  it('differs from the UTC date in at least one of the two zones at the far ends of the clock', () => {
    const now = new Date();

    expect(new Set([dateIn('Pacific/Kiritimati', now), dateIn('Etc/GMT+12', now), dateIn('UTC', now)]).size).toBeGreaterThan(1);
  });
});

describe('build-mr-catalog.mjs: no network', () => {
  const LOG = () => join(dir, 'network.log');
  /** A preload that notes every way a process can reach the network or start another program, and still does it. */
  function recorder(): string {
    const preload = join(dir, 'record-network.mjs');
    writeFileSync(preload, `
      import { appendFileSync } from 'node:fs';
      import { createRequire, syncBuiltinESMExports } from 'node:module';
      const require = createRequire(import.meta.url);
      const note = (what) => appendFileSync(${JSON.stringify(LOG())}, what + '\\n');
      const wrap = (owner, name, label) => {
        const original = owner[name];
        owner[name] = function (...args) { note(label); return original.apply(this, args); };
      };
      globalThis.fetch = () => { note('fetch'); throw new Error('network is not allowed'); };
      globalThis.WebSocket = class { constructor() { note('websocket'); throw new Error('network is not allowed'); } };
      wrap(require('node:net').Socket.prototype, 'connect', 'net');
      const dns = require('node:dns');
      for (const name of ['lookup', 'resolve', 'resolve4', 'resolve6', 'resolveAny', 'reverse']) { wrap(dns, name, 'dns.' + name); wrap(dns.promises, name === 'lookup' ? 'lookup' : name, 'dns.promises.' + name); }
      wrap(require('node:http'), 'request', 'http');
      wrap(require('node:http'), 'get', 'http');
      wrap(require('node:https'), 'request', 'https');
      wrap(require('node:https'), 'get', 'https');
      wrap(require('node:dgram').Socket.prototype, 'send', 'dgram');
      wrap(require('node:dgram').Socket.prototype, 'connect', 'dgram');
      const child = require('node:child_process');
      for (const name of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) { wrap(child, name, 'child_process.' + name); }
      syncBuiltinESMExports();
    `);
    return preload;
  }
  const attempts = () => (existsSync(LOG()) ? readFileSync(LOG(), 'utf8').trim().split('\n') : []);
  const withRecorder = () => ({ nodeArgs: ['--import', pathToFileURL(recorder()).href] });

  it('makes no request, lookup, socket or child process while it builds a catalog with links', () => {
    const result = run([chart(`A - B | https://youtu.be/${ID}\nC - D\n`), outputPath()], withRecorder());

    expect(result.code).toBe(0);
    expect(result.stderr).toBe('');
    expect(attempts()).toEqual([]);
  });

  it('makes none either when the chart is refused', () => {
    const result = run([chart('bad | nope\n'), outputPath()], withRecorder());

    expect(result.code).toBe(1);
    expect(attempts()).toEqual([]);
  });

  // Each channel is tried from a probe, so a recorder that is blind to one of them shows here.
  it.each([
    ['fetch', 'try { await fetch("https://example.com/"); } catch {}', 'fetch'],
    ['websocket', 'try { new WebSocket("wss://example.com/"); } catch {}', 'websocket'],
    ['net', 'import net from "node:net"; const s = net.connect(9, "127.0.0.1"); s.on("error", () => {}); s.destroy();', 'net'],
    ['dns.lookup', 'import dns from "node:dns"; dns.lookup("localhost", () => {});', 'dns.lookup'],
    ['dns.promises.lookup', 'import dns from "node:dns"; await dns.promises.lookup("localhost").catch(() => {});', 'dns.promises.lookup'],
    ['dns.resolve4', 'import dns from "node:dns"; dns.resolve4("localhost", () => {});', 'dns.resolve4'],
    ['dns.promises.resolve4', 'import dns from "node:dns"; await dns.promises.resolve4("localhost").catch(() => {});', 'dns.promises.resolve4'],
    ['http', 'import http from "node:http"; http.get("http://127.0.0.1:9/", () => {}).on("error", () => {}).destroy();', 'http'],
    ['https', 'import https from "node:https"; https.get("https://127.0.0.1:9/", () => {}).on("error", () => {}).destroy();', 'https'],
    ['dgram', 'import dgram from "node:dgram"; const u = dgram.createSocket("udp4"); u.on("error", () => {}); u.send("x", 9, "127.0.0.1", () => u.close()); setTimeout(() => u.close(), 50);', 'dgram'],
    ['child_process', 'import cp from "node:child_process"; cp.spawnSync("true");', 'child_process.spawnSync']
  ])('would record %s if the script used it (the recorder is not blind)', (_name, source, label) => {
    const probe = join(dir, 'probe.mjs');
    writeFileSync(probe, source);

    spawnSync(process.execPath, ['--import', pathToFileURL(recorder()).href, probe], { cwd: dir, encoding: 'utf8', timeout: 30_000 });

    expect(attempts()).toContain(label);
  });

  it('names no network module in its source', () => {
    const source = readFileSync(SCRIPT, 'utf8');

    expect(source).not.toMatch(/fetch\s*\(|node:https?|node:net|node:dns|node:dgram|node:child_process|XMLHttpRequest|WebSocket/);
  });
});

// Redesign 2026-11 §7 "R2-3 구현 기준" 스크립트: a song of the new list that the output file already holds (same title and
// artist, NFC, trimmed, letter case ignored) keeps that file's video id, a chart link wins over it, and an earlier file
// the script cannot read stops it before anything is written.
describe('build-mr-catalog.mjs: the video ids of the earlier list', () => {
  const ID2 = 'abcdefghijk';
  const earlier = (items: unknown[], extra = ''): void => {
    mkdirSync(join(dir, 'out'), { recursive: true });
    writeFileSync(outputPath(), `${extra}${JSON.stringify({ version: 1, updated: '2026-01-01', items })}`);
  };

  it('gives a song the video id the earlier list holds for it, and says how many it carried', () => {
    earlier([{ title: '밤편지', artist: '아이유', videoId: ID }, { title: 'Gone', artist: 'Song', videoId: ID2 }]);

    const result = run([chart('밤편지\t아이유\nNew\tSong\n'), outputPath()]);

    expect(result.code).toBe(0);
    expect(readOutput()).toMatchObject({ items: [{ title: '밤편지', artist: '아이유', videoId: ID }, { title: 'New', artist: 'Song' }] });
    expect(JSON.stringify(readOutput())).not.toContain(ID2);
    expect(result.stdout).toMatch(/1 carried/);
  });

  it('finds the song through the NFC form, the letter case and the white space, and the new spelling is the one written', () => {
    earlier([{ title: '밤편지'.normalize('NFD'), artist: ' IU ', videoId: ID }]);

    expect(run([chart('  밤편지\tiu \n'), outputPath()]).code).toBe(0);

    expect(readOutput()).toMatchObject({ items: [{ title: '밤편지', artist: 'iu', videoId: ID }] });
  });

  it('keeps the video id of a chart link over the earlier one', () => {
    earlier([{ title: 'A', artist: 'B', videoId: ID }]);

    expect(run([chart(`A - B | https://youtu.be/${ID2}\n`), outputPath()]).code).toBe(0);

    expect(readOutput()).toMatchObject({ items: [{ title: 'A', artist: 'B', videoId: ID2 }] });
  });

  it('carries the ids again on the next run, so a list made twice from one chart is the same', () => {
    earlier([{ title: 'A', artist: 'B', videoId: ID }]);
    const input = chart('A - B\nC - D\n');

    run([input, outputPath()]);
    const first = readOutput();
    run([input, outputPath()]);

    expect(readOutput()).toEqual(first);
    expect(first).toMatchObject({ items: [{ videoId: ID }, { title: 'C' }] });
  });

  it('reads an earlier list that was saved with a BOM', () => {
    earlier([{ title: 'A', artist: 'B', videoId: ID }], '\uFEFF');

    expect(run([chart('A - B\n'), outputPath()]).code).toBe(0);

    expect(readOutput()).toMatchObject({ items: [{ videoId: ID }] });
  });

  it('carries nothing and writes the list when there is no earlier file', () => {
    const result = run([chart('A - B\n'), outputPath()]);

    expect(result.code).toBe(0);
    expect(result.stdout).toMatch(/0 carried/);
  });

  it.each([
    ['text that is no JSON', Buffer.from('not json')],
    ['an empty file', Buffer.from('')],
    ['a file in CP949', Uint8Array.from([0x7b, 0x22, 0xc7, 0xd1, 0xb1, 0xdb])],
    ['a list of another version', Buffer.from('{"version":2,"updated":"2026-01-01","items":[]}')],
    ['a list with a song the check refuses', Buffer.from('{"version":1,"updated":"2026-01-01","items":[{"title":"","artist":"x"}]}')],
    ['a list with a video id that is no id', Buffer.from('{"version":1,"updated":"2026-01-01","items":[{"title":"A","artist":"B","videoId":"x"}]}')],
    ['a JSON array', Buffer.from('[]')]
  ])('stops without writing when the earlier output is %s, and names that file', (_name, bytes) => {
    mkdirSync(join(dir, 'out'));
    writeFileSync(outputPath(), bytes);

    const result = run([chart('A - B\n'), outputPath()]);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('earlier list');
    expect(result.stderr).toContain(outputPath());
    expect(readFileSync(outputPath())).toEqual(Buffer.from(bytes));
    expect(readdirSync(join(dir, 'out'))).toEqual(['mr-catalog.json']);
  });

  it('stops without writing when the output path is a folder', () => {
    mkdirSync(outputPath(), { recursive: true });

    const result = run([chart('A - B\n'), outputPath()]);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('earlier list');
    expect(readdirSync(outputPath())).toEqual([]);
  });
});
