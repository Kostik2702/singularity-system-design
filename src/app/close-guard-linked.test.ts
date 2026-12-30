import { afterEach, describe, expect, it, vi } from 'vitest';
import type { UnsavedWork } from '@/common/types/features/app-context/app-context';
import { nextTask } from '@/storage/testing/tasks';
import { CLOSE_WAIT_LIMIT_MS, createCloseGuard } from './close-guard';

/**
 * Half of a linked step is on disk, so the flag stays until a write works.
 * `flush` writes only with autosave on, like the real one.
 */
function makeWork(
  options: { isHalfSaved?: boolean; shouldFailWrites?: boolean; autosave?: boolean } = {},
) {
  let isDirty = true;
  let isHalfSaved = options.isHalfSaved ?? true;
  let error: Error | null = null;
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
    isHalfSaved = false;
  };

  const work = {
    fail: options.shouldFailWrites ?? false,
    gate: null as Promise<void> | null,
    flush: vi.fn(async () => {
      await work.gate;

      if (options.autosave) {
        await write();
      }
    }),
    save: vi.fn(write),
    hasUnsavedChanges: () => isDirty,
    lastError: () => error,
    hasHalfSavedLink: () => isHalfSaved,
    freeze: vi.fn(),
    unfreeze: vi.fn(),
  };

  return work satisfies UnsavedWork;
}

function setup(
  work: ReturnType<typeof makeWork>,
  { isAutosaveOn = false }: { isAutosaveOn?: boolean } = {},
) {
  const guard = createCloseGuard({ getWork: () => work, isAutosaveOn: () => isAutosaveOn });
  const event = { preventDefault: vi.fn() };
  const done = guard.onCloseRequest(event);

  return { guard, event, done };
}

afterEach(() => vi.useRealTimers());

describe('close guard with half of a linked step on disk', () => {
  it('autosave off: asks with the flag; "discard" is ignored and the window stays asked', async () => {
    const work = makeWork();
    const { guard, event, done } = setup(work);

    await nextTask();
    expect(guard.getState()).toEqual({
      open: true,
      isBusy: false,
      error: null,
      hasHalfSavedLink: true,
    });

    guard.answer('discard');
    await nextTask();
    expect(guard.getState().open).toBe(true);
    expect(work.freeze).not.toHaveBeenCalled();

    guard.answer('cancel');
    await done;
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    expect(work.freeze).not.toHaveBeenCalled();
    expect(work.save).not.toHaveBeenCalled();
  });

  it('"save" that works closes the window', async () => {
    const work = makeWork();
    const { guard, event, done } = setup(work);

    await nextTask();
    guard.answer('save');
    await done;
    expect(work.save).toHaveBeenCalledTimes(1);
    expect(work.freeze).toHaveBeenCalledTimes(1);
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it('"save" that fails: the same question again with the error and the flag, also while it writes', async () => {
    const work = makeWork({ shouldFailWrites: true });
    let release = () => {};

    work.save.mockImplementation(async () => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    });

    const { guard, event, done } = setup(work);

    await nextTask();
    guard.answer('save');
    await nextTask();
    expect(guard.getState()).toEqual({
      open: true,
      isBusy: true,
      error: null,
      hasHalfSavedLink: true,
    });

    work.save.mockImplementation(async () => {});
    release();
    await nextTask();
    // the write did not clear the work: asked again, still with the flag
    expect(guard.getState()).toMatchObject({ open: true, isBusy: false, hasHalfSavedLink: true });
    guard.answer('discard');
    await nextTask();
    expect(work.freeze).not.toHaveBeenCalled();

    guard.answer('cancel');
    await done;
    expect(event.preventDefault).toHaveBeenCalled();
  });

  it('a failed write shows its error inside the question that keeps the flag', async () => {
    const work = makeWork({ shouldFailWrites: true });
    const { guard, done } = setup(work);

    await nextTask();
    guard.answer('save');
    await nextTask();
    const state = guard.getState();

    expect(state.hasHalfSavedLink).toBe(true);
    expect(state.error?.message).toBe('disk full');
    guard.answer('cancel');
    await done;
  });

  it('autosave on: writes quietly first, and when the schema refused asks with the flag', async () => {
    const work = makeWork({ shouldFailWrites: true, autosave: true });
    const { guard, done } = setup(work, { isAutosaveOn: true });

    await nextTask();
    expect(work.flush).toHaveBeenCalledTimes(1);
    const state = guard.getState();

    expect(state).toMatchObject({ open: true, hasHalfSavedLink: true });
    expect(state.error?.message).toBe('disk full');
    guard.answer('discard');
    await nextTask();
    expect(work.freeze).not.toHaveBeenCalled();
    guard.answer('cancel');
    await done;
  });

  it('autosave on, the write works: no question', async () => {
    const work = makeWork({ autosave: true });
    const { guard, event, done } = setup(work, { isAutosaveOn: true });

    await done;
    expect(guard.getState().open).toBe(false);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(work.freeze).toHaveBeenCalledTimes(1);
  });

  it('the long wait for a write is not this question: no flag, and "close anyway" still closes', async () => {
    vi.useFakeTimers();
    const work = makeWork();

    work.gate = new Promise<void>(() => {});
    const { guard, event, done } = setup(work);

    await vi.advanceTimersByTimeAsync(CLOSE_WAIT_LIMIT_MS + 1);
    expect(guard.getState()).toEqual({ open: true, isBusy: false, error: null, kind: 'slow' });

    guard.answer('discard');
    await done;
    expect(work.freeze).toHaveBeenCalledTimes(1);
    expect(event.preventDefault).not.toHaveBeenCalled();
  });
});

describe('close guard without the flag', () => {
  it('asks the usual question: no field in the state, "discard" closes', async () => {
    const work = makeWork({ isHalfSaved: false });
    const { guard, done } = setup(work);

    await nextTask();
    expect(guard.getState()).toEqual({ open: true, isBusy: false, error: null });

    guard.answer('discard');
    await done;
    expect(work.freeze).toHaveBeenCalledTimes(1);
  });

  it('work that does not declare the flag: the usual question', async () => {
    const work = makeWork();
    const plain: UnsavedWork = {
      hasUnsavedChanges: work.hasUnsavedChanges,
      lastError: work.lastError,
      flush: work.flush,
      save: work.save,
      freeze: work.freeze,
      unfreeze: work.unfreeze,
    };
    const guard = createCloseGuard({ getWork: () => plain, isAutosaveOn: () => false });
    const done = guard.onCloseRequest({ preventDefault: vi.fn() });

    await nextTask();
    expect(guard.getState()).toEqual({ open: true, isBusy: false, error: null });
    guard.answer('discard');
    await done;
    expect(work.freeze).toHaveBeenCalledTimes(1);
  });
});
