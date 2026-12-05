import { defineConfig } from '@playwright/test';

const port = Number(process.env.PLAYWRIGHT_PORT ?? 4175);
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: './work/evidence',
  testMatch: 'playwright-*.spec.mjs',
  timeout: 30_000,
  // The shared CI runner ran six workers and timing-sensitive specs failed at random under that load (owner decision
  // 2026-11-28): CI runs three. Local runs keep Playwright's default.
  workers: process.env.CI ? 3 : undefined,
  expect: {
    timeout: 10_000
  },
  use: {
    baseURL,
    trace: 'retain-on-failure',
    launchOptions: {
      args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream']
    }
  },
  webServer: {
    // Built into its own folder: the delivery workflow uploads dist/ after this run as the verified web bundle. The build
    // holds no popular-song list: the spec that reads it answers the list's address by a route (redesign §7 R2-3d).
    command: `npm run build -- --outDir dist-e2e && npm exec vite preview -- --outDir dist-e2e --host 127.0.0.1 --port ${port}`,
    url: baseURL,
    reuseExistingServer: false
  }
});
