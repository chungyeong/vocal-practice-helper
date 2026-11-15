import { defineConfig } from '@playwright/test';

// The e2e of the build of the real popular-song list (redesign 2026-11 §7 R2-3): public/catalog/mr-catalog.json as the
// repository holds it, not the test list of playwright.config.ts. It builds into dist-e2e-real, so the dist/ the delivery
// workflow uploads as the verified bundle is never written, and serves on the port after the other config's.
const port = Number(process.env.PLAYWRIGHT_PORT ?? 4175) + 1;
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: './work/evidence',
  testMatch: 'playwright-real-catalog.spec.mjs',
  timeout: 30_000,
  expect: {
    timeout: 10_000
  },
  use: {
    baseURL,
    trace: 'retain-on-failure'
  },
  webServer: {
    command: `npm run build -- --outDir dist-e2e-real && npm exec vite preview -- --outDir dist-e2e-real --host 127.0.0.1 --port ${port}`,
    // A list path exported in the shell would turn the build into one of another list.
    env: { VOCAL_DRILL_MR_CATALOG: '' },
    url: baseURL,
    reuseExistingServer: false
  }
});
