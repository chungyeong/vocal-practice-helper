import { registerPwa } from '../../src/pwa';
import { readFile } from 'node:fs/promises';

describe('PWA registration', () => {
  it('leaves the app usable when service workers are unavailable', async () => {
    await expect(registerPwa(undefined)).resolves.toBe(false);
  });

  it('registers the local service worker when supported', async () => {
    const register = vi.fn(async () => ({} as ServiceWorkerRegistration));

    await expect(registerPwa({ register })).resolves.toBe(true);
    expect(register).toHaveBeenCalledWith('/sw.js', { scope: '/' });
  });

  it('caches only same-origin app shell assets after a successful network load, never user media', async () => {
    const worker = await readFile(new URL('../../public/sw.js', import.meta.url), 'utf8');

    expect(worker).toContain("requestUrl.pathname.startsWith('/assets/')");
    expect(worker).toContain('cache.put(request, response.clone())');
    expect(worker).not.toContain('audio/');
    expect(worker).not.toContain('video/');
  });

  it('declares a local install icon for the standalone PWA', async () => {
    const manifest = JSON.parse(await readFile(new URL('../../public/manifest.webmanifest', import.meta.url), 'utf8')) as {
      icons?: Array<{ src: string; purpose?: string }>;
    };

    expect(manifest.icons).toEqual(expect.arrayContaining([
      expect.objectContaining({ src: '/icon.svg', purpose: 'any maskable' })
    ]));
  });

  it('shows a static local preparation state before asynchronous app bootstrap replaces it', async () => {
    const index = await readFile(new URL('../../index.html', import.meta.url), 'utf8');

    expect(index).toContain('data-boot-screen');
    expect(index).toContain('연습을 준비하고 있어요.');
  });
});
