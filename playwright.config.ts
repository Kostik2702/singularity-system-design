import { defineConfig } from '@playwright/test';

const PORT = 1420;

// Measurements are a project of their own: CI runs them with one worker, on a machine without other tests.
// `chromium` is also a part of the snapshot file names. See docs/code/project-setup.md.
const MEASURE = /[\\/](nfr-[^\\/]*|performance)\.spec\.ts$/;

export default defineConfig({
  testDir: 'tests/e2e',
  // In CI a forgotten `test.only` is an error, not a green run of one test.
  forbidOnly: Boolean(process.env.CI),
  use: { baseURL: `http://localhost:${PORT}` },
  webServer: {
    command: 'npm run dev:web',
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
  },
  projects: [
    { name: 'chromium', testIgnore: MEASURE, use: { browserName: 'chromium' } },
    { name: 'measure', testMatch: MEASURE, use: { browserName: 'chromium' } },
  ],
});
