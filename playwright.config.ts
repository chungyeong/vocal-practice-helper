import { defineConfig } from '@playwright/test';

const port = Number(process.env.PLAYWRIGHT_PORT ?? 4175);
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: './work/evidence',
  testMatch: 'playwright-*.spec.mjs',
  // The build of the real list has its own config and server: npm run test:e2e:real.
  testIgnore: 'playwright-real-catalog.spec.mjs',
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
    // The test list of the popular-song entry is built in, into its own folder: the delivery workflow uploads dist/ after
    // this run as the verified web bundle, and that is the build of the real list. The list's file is served by the spec
    // that reads it, never by a build.
    command: `VOCAL_DRILL_MR_CATALOG=tests/fixtures/mr-catalog.json npm run build -- --outDir dist-e2e && npm exec vite preview -- --outDir dist-e2e --host 127.0.0.1 --port ${port}`,
    url: baseURL,
    reuseExistingServer: false
  }
});
