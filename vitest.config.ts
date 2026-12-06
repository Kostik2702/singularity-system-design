import { defineConfig } from 'vitest/config';

// Scope is chosen by the scripts: `npm test` -> --dir src, `npm run test:integration` -> --dir tests.
export default defineConfig({
  test: {
    environment: 'jsdom',
    include: ['**/*.test.{ts,tsx}'],
  },
});
