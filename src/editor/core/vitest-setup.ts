import { beforeAll } from 'vitest';

// In the app the chunk of the contracts registers the contract commands of the store (NFR-07); the tests
// that dispatch them without that chunk get the same registration here. A dynamic import in a hook, not a
// static one: a static import would put the model into the module cache before the test file's own
// `vi.mock` calls take effect. The test of the empty registry loads a fresh module graph and is not affected.
beforeAll(async () => {
  await import('./contract-commands');
});
