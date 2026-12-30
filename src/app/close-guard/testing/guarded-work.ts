import { vi } from 'vitest';
import type { UnsavedWork } from '@/common/types/features/app-context/app-context';
import { createCloseGuard } from '@/app/close-guard';

/**
 * Unsaved work whose writes can be made to fail; counts the calls. Like the real one, `flush` writes
 * only while autosave is on (`setup` connects `autosaveOn`).
 */
export function makeWork(options: { isDirty?: boolean; shouldFailWrites?: boolean } = {}) {
  let isDirty = options.isDirty ?? true;
  let error: Error | null = null;
  const work = {
    fail: options.shouldFailWrites ?? false,
    autosaveOn: () => false,
    written: 0,
    flush: vi.fn(async () => {
      if (work.autosaveOn()) {
        await write();
      }
    }),
    save: vi.fn(async () => {
      await write();
    }),
    hasUnsavedChanges: () => isDirty,
    lastError: () => error,
    freeze: vi.fn(),
    unfreeze: vi.fn(),
  };
  const write = async () => {
    if (!isDirty) {
      return;
    }

    if (work.fail) {
      error = new Error('disk full');

      return;
    }

    error = null;
    isDirty = false;
    work.written += 1;
  };

  return work satisfies UnsavedWork;
}

interface SetupOptions {
  isAutosaveOn?: boolean;
  whenIdle?: (() => Promise<void>) | undefined;
}

export function setup(
  work: ReturnType<typeof makeWork> | null,
  { isAutosaveOn = false, whenIdle }: SetupOptions = {},
) {
  const autosave = { on: isAutosaveOn };

  if (work !== null) {
    work.autosaveOn = () => autosave.on;
  }

  const guard = createCloseGuard({
    getWork: () => work,
    isAutosaveOn: () => autosave.on,
    whenIdle,
  });
  const request = () => {
    const event = { preventDefault: vi.fn() };
    const done = guard.onCloseRequest(event);

    return { event, done };
  };

  return { guard, request, autosave };
}
