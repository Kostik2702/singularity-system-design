import { defineConfig } from '@playwright/test';

// Absolute time limits of the contracts view are measured on a production build: dev React is about 10x
// slower. One worker: parallel series spoil each other's numbers. See docs/code/project-setup.md.
// 1420 belongs to the dev server of the main config; NFR_PROD_PORT is for a private copy.
const DEFAULT_PORT = 1489;
const PORT = Number(process.env.NFR_PROD_PORT ?? DEFAULT_PORT);
// Not dist/: another `vite build` would wipe the files under a running preview.
const DIST = process.env.NFR_PROD_DIST ?? 'test-results/nfr-prod-dist';

export default defineConfig({
  testDir: 'tests/e2e/contracts',
  testMatch: /nfr-time-(entry|edge200|prod)\.spec\.ts$/,
  outputDir: 'test-results/nfr-prod',
  timeout: 900_000,
  workers: 1,
  // in CI a forgotten `test.only` is an error, not a green run of one test
  forbidOnly: Boolean(process.env.CI),
  // a page reload in the middle of a series fails fast instead of waiting for the test timeout
  use: { baseURL: `http://localhost:${PORT}`, actionTimeout: 30_000, navigationTimeout: 30_000 },
  webServer: {
    command: `npx vite build --outDir "${DIST}" --emptyOutDir && npx vite preview --outDir "${DIST}" --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    timeout: 300_000,
  },
  projects: [{ name: 'nfr-prod', use: { browserName: 'chromium' } }],
});
