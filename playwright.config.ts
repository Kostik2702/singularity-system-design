import { defineConfig } from '@playwright/test';

const PORT = 1420;

export default defineConfig({
  testDir: 'tests/e2e',
  use: { baseURL: `http://localhost:${PORT}` },
  webServer: {
    command: 'npm run dev:web',
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
});
