import { expect, it, vi } from 'vitest';
import type { UnsavedWork } from '../common/types/features/app-context/app-context';
import { deferred, drain } from '../features/app-context/test-support';
import { createCloseGuard } from './close-guard';

/** Work with nothing unsaved, whose writes end when `flush` says so. */
function cleanWork(flush: () => Promise<void>, operationError: () => Error | null) {
  const work: UnsavedWork = {
    flush,
    save: async () => {},
    hasUnsavedChanges: () => false,
    lastError: () => null,
    freeze: vi.fn(),
    unfreeze: vi.fn(),
    operationError,
  };

  return work;
}

it('does not ask about an old failed operation of a project opened during the wait', async () => {
  const gate = deferred();
  const asked = cleanWork(
    () => Promise.resolve(),
    () => null,
  );
  const failedEarlier = new Error('rename failed earlier');
  const opened = cleanWork(
    () => Promise.resolve(),
    () => failedEarlier,
  );
  let current = asked;
  const guard = createCloseGuard({
    getWork: () => current,
    getAutosave: () => true,
    whenIdle: () => gate.promise,
  });
  const event = { preventDefault: vi.fn() };

  const done = guard.onCloseRequest(event);

  current = opened;
  gate.release();
  await drain();

  expect(guard.getState().open).toBe(false);
  await done;
  expect(event.preventDefault).not.toHaveBeenCalled();
});
