import { readFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

describe('static production security boundary', () => {
  // The 30 s timeout covers a full production build (tsc --noEmit + vite build) on a CPU-contended runner.
  // Redesign 2026-11 §7 R2-1 CSP: beyond the app itself only the YouTube player is allowed — its IFrame API scripts,
  // its embed frames and the oEmbed title read — and no other origin. §12-3 adds the thumbnail host to img-src only.
  it('ships a CSP that allows the app itself and only the YouTube player and thumbnail hosts beyond it', async () => {
    const sourceHtml = await readFile(new URL('../../index.html', import.meta.url), 'utf8');
    await promisify(execFile)('npm', ['run', 'build'], { cwd: fileURLToPath(new URL('../../', import.meta.url)) });
    const html = await readFile(new URL('../../dist/index.html', import.meta.url), 'utf8');

    expect(sourceHtml).not.toContain('http-equiv="Content-Security-Policy"');
    expect(html).toContain('http-equiv="Content-Security-Policy"');
    const policy = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)?.[1] ?? '';
    const directives = new Map(policy.split(';').map((directive) => directive.trim().split(/\s+/)).filter((parts) => parts[0]).map(([name = '', ...values]) => [name, values]));
    expect(directives.get('default-src')).toEqual(["'self'"]);
    expect(directives.get('script-src')).toEqual(["'self'", 'blob:', 'https://www.youtube.com', 'https://s.ytimg.com']);
    // Redesign 2026-11 §12-3 (H2b): YouTube thumbnails come from i.ytimg.com, and only img-src names it.
    expect(directives.get('img-src')).toEqual(["'self'", 'data:', 'blob:', 'https://i.ytimg.com']);
    expect(directives.get('frame-src')).toEqual(['https://www.youtube.com', 'https://www.youtube-nocookie.com']);
    expect(directives.get('connect-src')).toEqual(["'self'", 'https://www.youtube.com']);
    expect(directives.get('media-src')).toEqual(["'self'", 'blob:']);
    expect(directives.get('worker-src')).toEqual(["'self'", 'blob:']);
    expect(directives.get('object-src')).toEqual(["'none'"]);
    // No directive names any other origin.
    const origins = [...directives.values()].flat().filter((value) => /^https?:/.test(value));
    expect(new Set(origins)).toEqual(new Set(['https://www.youtube.com', 'https://s.ytimg.com', 'https://www.youtube-nocookie.com', 'https://i.ytimg.com']));
    const thumbnailHostDirectives = [...directives].filter(([, values]) => values.includes('https://i.ytimg.com')).map(([name]) => name);
    expect(thumbnailHostDirectives).toEqual(['img-src']);
    const charsetPosition = html.indexOf('<meta charset=');
    const cspPosition = html.indexOf('http-equiv="Content-Security-Policy"');
    const firstAssetPosition = Math.min(
      html.indexOf('<script type="module"'),
      html.indexOf('<link rel="stylesheet"')
    );
    expect(charsetPosition).toBeGreaterThanOrEqual(0);
    expect(cspPosition).toBeGreaterThan(charsetPosition);
    expect(firstAssetPosition).toBeGreaterThan(cspPosition);
  }, 30_000);
});
