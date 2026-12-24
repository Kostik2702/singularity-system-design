import { defineConfig } from '@playwright/test';

const PORT = 1420;

// Measurements (time, heap, bundle size) are a project of their own: in CI they run in a separate job with one worker,
// on a machine without other tests (SSD-781). The set is chosen by the file name: `nfr-*.spec.ts` in any folder and
// `performance.spec.ts`. The other project ignores the same pattern, so every spec belongs to exactly one of the two,
// and `npm run test:e2e` without `--project` runs both. `chromium` is also a part of the snapshot file names.
const MEASURE = /[\\/](nfr-[^\\/]*|performance)\.spec\.ts$/;

export default defineConfig({
  testDir: 'tests/e2e',
  // In CI a forgotten `test.only` is an error, not a green run of one test (SSD-826).
  forbidOnly: !!process.env.CI,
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
