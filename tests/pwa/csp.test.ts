import { readFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

describe('static production security boundary', () => {
  // The 30 s timeout covers a full production build (tsc --noEmit + vite build) on a CPU-contended runner.
  it('ships a self-only CSP and disables frames until an approved ad host is configured in production headers', async () => {
    const sourceHtml = await readFile(new URL('../../index.html', import.meta.url), 'utf8');
    await promisify(execFile)('npm', ['run', 'build'], { cwd: fileURLToPath(new URL('../../', import.meta.url)) });
    const html = await readFile(new URL('../../dist/index.html', import.meta.url), 'utf8');

    expect(sourceHtml).not.toContain('http-equiv="Content-Security-Policy"');
    expect(html).toContain('http-equiv="Content-Security-Policy"');
    expect(html).toContain("default-src 'self'");
    expect(html).toContain("connect-src 'self'");
    expect(html).toContain("media-src 'self' blob:");
    expect(html).toContain("script-src 'self' blob:");
    expect(html).toContain("worker-src 'self' blob:");
    expect(html).toContain("frame-src 'none'");
    expect(html).toContain("object-src 'none'");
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
