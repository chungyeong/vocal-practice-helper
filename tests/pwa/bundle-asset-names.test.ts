import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { describe, expect, it } from 'vitest';
import { chunkFileName } from '../../vite.config';

// Pattern of docker/nginx.conf and public/sw.js, which this test additionally restricts to names without a leading dot;
// public/_headers assumes it for /assets/* except the pinned worker.
const CONTENT_HASHED_ASSET = /^[^/.][^/]*-[A-Za-z0-9_-]{8}\.[A-Za-z0-9]+$/;
const PINNED_WORKER = 'pitch-detector.worker.js';

describe('production bundle file names', () => {
  it('names chunks without leading dots while keeping the content hash', () => {
    expect(chunkFileName({ name: '.dist' })).toBe('assets/dist-[hash].js');
    expect(chunkFileName({ name: '..x' })).toBe('assets/x-[hash].js');
    expect(chunkFileName({ name: '.' })).toBe('assets/chunk-[hash].js');
    expect(chunkFileName({ name: '...' })).toBe('assets/chunk-[hash].js');
    expect(chunkFileName({ name: 'index' })).toBe('assets/index-[hash].js');
  });

  // Android asset packaging drops dot-named files and directories, so the app would 404 on them.
  it('emits no dot-named path and keeps the key and tempo processing chunk reachable', async () => {
    const outDir = await mkdtemp(join(tmpdir(), 'vocal-drill-bundle-'));
    try {
      await build({
        root: fileURLToPath(new URL('../../', import.meta.url)),
        configFile: fileURLToPath(new URL('../../vite.config.ts', import.meta.url)),
        logLevel: 'silent',
        build: { outDir, emptyOutDir: true }
      });

      const emitted = (await readdir(outDir, { recursive: true })).map((path) => path.split(sep).join('/'));
      expect(emitted).toContain('index.html');
      for (const path of emitted) {
        expect(path.split('/').filter((segment) => segment.startsWith('.')), path).toEqual([]);
      }

      const assets = emitted.filter((path) => path.startsWith('assets/')).map((path) => path.slice('assets/'.length));
      for (const asset of assets.filter((name) => name !== PINNED_WORKER)) {
        expect(asset).toMatch(CONTENT_HASHED_ASSET);
      }

      const html = await readFile(join(outDir, 'index.html'), 'utf8');
      const entry = /<script type="module"[^>]*\ssrc="\/assets\/([^"]+)"/.exec(html)?.[1];
      expect(entry).toBeDefined();
      const entrySource = await readFile(join(outDir, 'assets', entry ?? ''), 'utf8');
      const dynamicImports = Array.from(
        entrySource.matchAll(/import\(\s*[`'"]\.\/([^`'"]+)[`'"]\s*\)/g),
        (match) => match[1]
      );
      expect(dynamicImports.length).toBeGreaterThan(0);

      const processingChunks: string[] = [];
      const referencedAssets = new Set<string>();
      for (const name of dynamicImports) {
        expect(assets).toContain(name);
        expect(name.startsWith('.'), name).toBe(false);
        const source = await readFile(join(outDir, 'assets', name), 'utf8');
        if (source.includes('soundtouch-processor') && source.includes('AudioWorkletNode')) {
          processingChunks.push(name);
        }
        for (const match of source.matchAll(/[`'"]\/assets\/([^`'"]+)[`'"]/g)) {
          referencedAssets.add(match[1]);
        }
      }
      expect(processingChunks.length).toBeGreaterThan(0);

      // The processing modules load the AudioWorklet processor by URL, so that file must be emitted too.
      const worklets = [...referencedAssets].filter((name) => name.startsWith('soundtouch-processor-'));
      expect(worklets.length, [...referencedAssets].join()).toBeGreaterThan(0);
      for (const name of referencedAssets) {
        expect(assets, name).toContain(name);
      }
    } finally {
      await rm(outDir, { recursive: true, force: true });
    }
  }, 60_000);

  // Native app ads 1 and 10: the web build never requests the AdMob plugin; only the Android path imports it.
  it('keeps the AdMob plugin and @capacitor/core out of the web entry chunk behind a dynamic import', async () => {
    const PLUGIN_MARKER = 'AdMob native ad bridge is not configured';
    const CORE_MARKER = 'plugin is not implemented on';
    const WEB_FALLBACK_MARKER = 'async requestTrackingAuthorization(){console.log(';
    const outDir = await mkdtemp(join(tmpdir(), 'vocal-drill-bundle-'));
    try {
      await build({
        root: fileURLToPath(new URL('../../', import.meta.url)),
        configFile: fileURLToPath(new URL('../../vite.config.ts', import.meta.url)),
        logLevel: 'silent',
        build: { outDir, emptyOutDir: true }
      });
      const html = await readFile(join(outDir, 'index.html'), 'utf8');
      const entry = /<script type="module"[^>]*\ssrc="\/assets\/([^"]+)"/.exec(html)?.[1] ?? '';
      const entrySource = await readFile(join(outDir, 'assets', entry), 'utf8');
      const chunks = (await readdir(join(outDir, 'assets'))).filter((name) => name.endsWith('.js'));
      const sources = new Map(await Promise.all(chunks.map(async (name) => [name, await readFile(join(outDir, 'assets', name), 'utf8')] as const)));
      const pluginChunks = chunks.filter((name) => sources.get(name)?.includes(PLUGIN_MARKER));
      const staticImports = Array.from(entrySource.matchAll(/(?:\bfrom\s*|\bimport\s*)[`'"]\.\/([^`'"]+)[`'"]/g), (match) => match[1]);
      const dynamicImports = Array.from(entrySource.matchAll(/import\(\s*[`'"]\.\/([^`'"]+)[`'"]\s*\)/g), (match) => match[1]);

      expect(entry).not.toBe('');
      expect(entrySource).not.toContain(PLUGIN_MARKER);
      expect(entrySource).not.toContain(CORE_MARKER);
      expect(pluginChunks).toHaveLength(1);
      expect(dynamicImports).toContain(pluginChunks[0]);
      expect(staticImports).not.toContain(pluginChunks[0]);
      expect(html).not.toContain(pluginChunks[0]);
      // The lazy chunks THIRD_PARTY_NOTICES.md names: the plugin, @capacitor/core with the shared enums, the web fallback.
      expect(pluginChunks).toEqual([expect.stringMatching(/^esm-/)]);
      expect(chunks.filter((name) => sources.get(name)?.includes(CORE_MARKER))).toEqual([expect.stringMatching(/^consent-status\.enum-/)]);
      expect(chunks.filter((name) => sources.get(name)?.includes(WEB_FALLBACK_MARKER))).toEqual([expect.stringMatching(/^web-/)]);
    } finally {
      await rm(outDir, { recursive: true, force: true });
    }
  }, 60_000);
});
