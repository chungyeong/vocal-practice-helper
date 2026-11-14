import { defineConfig } from '@playwright/test';

const port = Number(process.env.PLAYWRIGHT_PORT ?? 4175);
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: './work/evidence',
  testMatch: 'playwright-*.spec.mjs',
  timeout: 30_000,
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
    // The test list of the popular-song entry is built in; its file is served by the spec that reads it, never by dist.
    command: `VOCAL_DRILL_MR_CATALOG=tests/fixtures/mr-catalog.json npm run build && npm exec vite preview -- --host 127.0.0.1 --port ${port}`,
    url: baseURL,
    reuseExistingServer: false
  }
});
