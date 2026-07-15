import { registerPwa } from '../../src/pwa';
import { access, readFile } from 'node:fs/promises';

describe('PWA registration', () => {
  it('leaves the app usable when service workers are unavailable', async () => {
    await expect(registerPwa(undefined)).resolves.toBe(false);
  });

  it('registers the local service worker when supported', async () => {
    const register = vi.fn(async () => ({} as ServiceWorkerRegistration));

    await expect(registerPwa({ register })).resolves.toBe(true);
    expect(register).toHaveBeenCalledWith('/sw.js', { scope: '/' });
  });

  it('caches only same-origin app shell assets and the fixed piano bank, never user media', async () => {
    const worker = await readFile(new URL('../../public/sw.js', import.meta.url), 'utf8');

    expect(worker).toContain("requestUrl.pathname.startsWith('/assets/')");
    expect(worker).toContain("requestUrl.pathname.startsWith('/audio/piano/')");
    expect(worker).toContain('cache.put(request, response.clone())');
    expect(worker).not.toContain("requestUrl.pathname.startsWith('/audio/')");
    expect(worker).not.toContain('video/');
  });

  it('declares a local install icon for the standalone PWA', async () => {
    const manifest = JSON.parse(await readFile(new URL('../../public/manifest.webmanifest', import.meta.url), 'utf8')) as {
      name?: string;
      short_name?: string;
      icons?: Array<{ src: string; purpose?: string }>;
    };

    expect(manifest.name).toBe('Vocal Drill');
    expect(manifest.short_name).toBe('Vocal Drill');
    expect(manifest.icons).toEqual(expect.arrayContaining([
      expect.objectContaining({ src: '/icon.svg', purpose: 'any maskable' })
    ]));
  });

  it('shows a static local preparation state before asynchronous app bootstrap replaces it', async () => {
    const index = await readFile(new URL('../../index.html', import.meta.url), 'utf8');

    expect(index).toContain('data-boot-screen');
    expect(index).toContain('<title>Vocal Drill</title>');
    expect(index).toContain('<p class="boot-wordmark">Vocal Drill</p>');
    expect(index).toContain('연습을 준비하고 있어요.');
  });

  it('ships a documented CC0 Kawai piano bank without a runtime remote-audio dependency', async () => {
    const pianoRoot = new URL('../../public/audio/piano/', import.meta.url);
    const notice = await readFile(new URL('NOTICE.md', pianoRoot), 'utf8');
    const license = await readFile(new URL('LICENSE-CC0-1.0.txt', pianoRoot), 'utf8');
    const engine = await readFile(new URL('../../src/audio/warmup-engine.ts', import.meta.url), 'utf8');

    expect(notice).toContain('CC0-1.0');
    expect(notice).toContain('dfcf4a4918771eee884b96ad4493de82ef84daf6');
    expect(license).toContain('CC0 1.0 Universal');
    expect(engine).toContain("'./audio/piano/kawai-c3.mp3'");
    expect(engine).not.toContain('http://');
    expect(engine).not.toContain('https://');
    await Promise.all(['c2', 'fs2', 'c3', 'fs3', 'c4', 'fs4', 'c5', 'fs5', 'c6'].map(
      (note) => expect(access(new URL(`kawai-${note}.mp3`, pianoRoot))).resolves.toBeUndefined()
    ));
  });
});
