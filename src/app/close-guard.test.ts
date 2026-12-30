import { afterEach, describe, expect, it, vi } from 'vitest';
import type { UnsavedWork } from '@/common/types/features/app-context/app-context';
import { deferred, drain } from '@/features/app-context/test-support';
import { nextTask } from '@/storage/testing/tasks';
import { CLOSE_WAIT_LIMIT_MS, createCloseGuard } from './close-guard';

/**
 * Unsaved work whose writes can be made to fail; counts the calls. Like the real one, `flush` writes
 * only while autosave is on (`setup` connects `autosaveOn`).
 */
function makeWork(options: { isDirty?: boolean; shouldFailWrites?: boolean } = {}) {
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

function setup(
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

describe('close guard: window close requests', () => {
  it('closes at once without a question when there is no work or nothing is unsaved', async () => {
    for (const work of [null, makeWork({ isDirty: false })]) {
      const { guard, request } = setup(work, { isAutosaveOn: false });
      const { event, done } = request();

      await done;
      expect(event.preventDefault).not.toHaveBeenCalled();
      expect(guard.getState().open).toBe(false);
    }
  });

  it('autosave on: waits for the flush and closes without a question', async () => {
    const work = makeWork();
    const { guard, request } = setup(work, { isAutosaveOn: true });
    const { event, done } = request();

    await done;
    expect(work.flush).toHaveBeenCalledTimes(1);
    expect(work.save).not.toHaveBeenCalled();
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(guard.getState().open).toBe(false);
  });

  it('autosave on: the window stays open until the flush settles, then closes without a question', async () => {
    const work = makeWork();
    const write = work.flush.getMockImplementation()!;
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    work.flush.mockImplementation(async () => {
      await gate;
      await write();
    });

    const { guard, request } = setup(work, { isAutosaveOn: true });
    const { event, done } = request();
    let isSettled = false;

    void done.then(() => {
      isSettled = true;
    });

    await nextTask();
    // The write has not finished: the close request is undecided and no question is shown
    expect(isSettled).toBe(false);
    expect(guard.getState().open).toBe(false);
    expect(event.preventDefault).not.toHaveBeenCalled();
    release();
    await done;
    expect(isSettled).toBe(true);
    expect(work.flush).toHaveBeenCalledTimes(1);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(guard.getState().open).toBe(false);
  });

  it('autosave on: a failed write keeps the window and shows the error', async () => {
    const work = makeWork({ shouldFailWrites: true });
    const { guard, request } = setup(work, { isAutosaveOn: true });
    const { event, done } = request();

    await nextTask();
    expect(guard.getState()).toMatchObject({ open: true, isBusy: false });
    expect(guard.getState().error?.message).toBe('disk full');
    guard.answer('cancel');
    await done;
    expect(event.preventDefault).toHaveBeenCalled();
  });

  it('autosave off: asks, and "Save" writes and closes', async () => {
    const work = makeWork();
    const { guard, request } = setup(work, { isAutosaveOn: false });
    const { event, done } = request();

    await nextTask();
    expect(guard.getState()).toMatchObject({ open: true, error: null });
    expect(work.written).toBe(0);
    guard.answer('save');
    await done;
    expect(work.save).toHaveBeenCalledTimes(1);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(guard.getState().open).toBe(false);
  });

  it('autosave off: "Don\'t save" closes and writes nothing', async () => {
    const work = makeWork();
    const { guard, request } = setup(work, { isAutosaveOn: false });
    const { event, done } = request();

    await nextTask();
    guard.answer('discard');
    await done;
    expect(work.save).not.toHaveBeenCalled();
    expect(work.written).toBe(0);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(guard.getState().open).toBe(false);
  });

  it('autosave off: "Cancel" keeps the window and writes nothing', async () => {
    const work = makeWork();
    const { guard, request } = setup(work, { isAutosaveOn: false });
    const { event, done } = request();

    await nextTask();
    guard.answer('cancel');
    await done;
    expect(work.save).not.toHaveBeenCalled();
    expect(event.preventDefault).toHaveBeenCalled();
    expect(guard.getState().open).toBe(false);
  });

  it('autosave off: a failed save keeps the question open with the error, and can be retried', async () => {
    const work = makeWork({ shouldFailWrites: true });
    const { guard, request } = setup(work, { isAutosaveOn: false });
    const { event, done } = request();

    await nextTask();
    guard.answer('save');
    await nextTask();
    expect(guard.getState()).toMatchObject({ open: true, isBusy: false });
    expect(guard.getState().error?.message).toBe('disk full');
    expect(event.preventDefault).not.toHaveBeenCalled(); // Still undecided, not closed
    work.fail = false;
    guard.answer('save');
    await done;
    expect(work.save).toHaveBeenCalledTimes(2);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(guard.getState().open).toBe(false);
  });

  it('autosave off: after a failed save the user can still discard or cancel', async () => {
    for (const [answer, isPrevented] of [
      ['discard', false],
      ['cancel', true],
    ] as const) {
      const { guard, request } = setup(makeWork({ shouldFailWrites: true }), {
        isAutosaveOn: false,
      });
      const { event, done } = request();

      await nextTask();
      guard.answer('save');
      await nextTask();
      guard.answer(answer);
      await done;
      expect(event.preventDefault.mock.calls.length > 0).toBe(isPrevented);
    }
  });

  it('ignores answers while the write runs', async () => {
    const work = makeWork();
    let release = () => {};

    work.save.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );

    const { guard, request } = setup(work, { isAutosaveOn: false });
    const { event, done } = request();

    await nextTask();
    guard.answer('save');
    await nextTask();
    expect(guard.getState().isBusy).toBe(true);
    guard.answer('discard');
    release();
    await nextTask();
    // The write "finished" but changes remain: the question is open again, not closed by the stray answer
    expect(guard.getState()).toMatchObject({ open: true, isBusy: false });
    guard.answer('cancel');
    await done;
    expect(event.preventDefault).toHaveBeenCalled();
  });

  it('a second request while the first is decided neither asks again nor closes', async () => {
    const { guard, request } = setup(makeWork(), { isAutosaveOn: false });
    const first = request();

    await nextTask();
    const second = request();

    await second.done;
    expect(second.event.preventDefault).toHaveBeenCalledTimes(1);
    expect(guard.getState().open).toBe(true);
    guard.answer('discard');
    await first.done;
    expect(first.event.preventDefault).not.toHaveBeenCalled();
  });

  it('after "Cancel" the next request works as the first one', async () => {
    const work = makeWork();
    const { guard, request } = setup(work, { isAutosaveOn: false });
    const first = request();

    await nextTask();
    guard.answer('cancel');
    await first.done;
    const second = request();

    await nextTask();
    expect(guard.getState().open).toBe(true);
    guard.answer('save');
    await second.done;
    expect(work.save).toHaveBeenCalledTimes(1);
    expect(second.event.preventDefault).not.toHaveBeenCalled();
  });

  it('reads the autosave setting at the moment of the request', async () => {
    const work = makeWork();
    const { guard, request, autosave } = setup(work, { isAutosaveOn: false });

    autosave.on = true;
    await request().done;
    expect(work.flush).toHaveBeenCalled();
    expect(guard.getState().open).toBe(false);
  });

  describe('an unexpected failure', () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('keeps the window and leaves the guard closed and ready', async () => {
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      const work = makeWork();

      work.flush.mockRejectedValue(new Error('boom'));
      const { guard, request } = setup(work, { isAutosaveOn: true });
      const { event, done } = request();

      await done;
      expect(event.preventDefault).toHaveBeenCalledTimes(1);
      expect(logged).toHaveBeenCalledTimes(1);
      expect(guard.getState()).toEqual({ open: false, isBusy: false, error: null });
      // The failure does not wedge the guard: the next request is decided as the first one
      work.flush.mockResolvedValue(undefined);
      const next = request();

      await nextTask();
      expect(next.event.preventDefault).not.toHaveBeenCalled();
      expect(guard.getState().open).toBe(true); // `flush` wrote nothing: the question is shown
      guard.answer('discard');
      await next.done;
    });
  });
});

describe('close guard: waits for the queued writes', () => {
  it('nothing queued and nothing unsaved: closes at once, no question, no write', async () => {
    const work = makeWork({ isDirty: false });
    const whenIdle = vi.fn(async () => {});
    const { guard, request } = setup(work, { isAutosaveOn: true, whenIdle });
    const { event, done } = request();

    await done;
    expect(whenIdle).toHaveBeenCalledTimes(1);
    expect(work.written).toBe(0);
    expect(work.save).not.toHaveBeenCalled();
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(guard.getState()).toEqual({ open: false, isBusy: false, error: null });
  });

  it('a write of the app is queued (no screen with work): the window stays until it is done', async () => {
    const gate = deferred();
    const { guard, request } = setup(null, { isAutosaveOn: false, whenIdle: () => gate.promise });
    const { event, done } = request();
    let isSettled = false;

    void done.then(() => {
      isSettled = true;
    });

    await drain();
    expect(isSettled).toBe(false);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(guard.getState().open).toBe(false);
    gate.release();
    await done;
    expect(isSettled).toBe(true);
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it('an operation of the screen is running, nothing unsaved, autosave off: the window waits for it', async () => {
    const operation = deferred();
    const work = makeWork({ isDirty: false });

    work.flush.mockImplementation(() => operation.promise);
    const { guard, request } = setup(work, { isAutosaveOn: false });
    const { event, done } = request();
    let isSettled = false;

    void done.then(() => {
      isSettled = true;
    });

    await drain();
    expect(work.flush).toHaveBeenCalledTimes(1);
    expect(isSettled).toBe(false);
    operation.release();
    await done;
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(guard.getState().open).toBe(false);
  });

  it('the screen is asked only after the queued writes of the app are done', async () => {
    const gate = deferred();
    const work = makeWork({ isDirty: false });
    const { guard, request } = setup(work, { isAutosaveOn: false, whenIdle: () => gate.promise });
    const { event, done } = request();

    await drain();
    expect(work.flush).not.toHaveBeenCalled(); // The settings write comes first
    gate.release();
    await drain();
    expect(work.flush).toHaveBeenCalledTimes(1);
    expect(guard.getState().open).toBe(false);
    expect(event.preventDefault).not.toHaveBeenCalled();
    await done;
  });

  it('the question appears only after the wait, and "Cancel" still keeps the window', async () => {
    const gate = deferred();
    const { guard, request } = setup(makeWork(), {
      isAutosaveOn: false,
      whenIdle: () => gate.promise,
    });
    const { event, done } = request();

    await drain();
    expect(guard.getState().open).toBe(false);
    gate.release();
    await drain();
    expect(guard.getState().open).toBe(true);
    guard.answer('cancel');
    await done;
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
  });

  it('a failed wait keeps the window, is logged, and does not wedge the guard', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { guard, request } = setup(makeWork({ isDirty: false }), {
      isAutosaveOn: false,
      whenIdle: async () => {
        throw new Error('queue broke');
      },
    });
    const { event, done } = request();

    await done;
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    expect(logged).toHaveBeenCalledTimes(1);
    expect(guard.getState()).toEqual({ open: false, isBusy: false, error: null });
    logged.mockRestore();
  });
});

describe('close guard: page unload (browser)', () => {
  const unload = (guard: ReturnType<typeof setup>['guard']) => {
    const event = { preventDefault: vi.fn(), returnValue: undefined as unknown };

    guard.onBeforeUnload(event as unknown as BeforeUnloadEvent);

    return event;
  };

  it('warns while changes are unsaved', () => {
    const { guard } = setup(makeWork(), { isAutosaveOn: false });
    const event = unload(guard);

    expect(event.preventDefault).toHaveBeenCalled();
    expect(event.returnValue).toBe('');
  });

  it('does not warn without work or without unsaved changes', () => {
    for (const work of [null, makeWork({ isDirty: false })]) {
      const event = unload(setup(work, { isAutosaveOn: false }).guard);

      expect(event.preventDefault).not.toHaveBeenCalled();
      expect(event.returnValue).toBeUndefined();
    }
  });

  it('autosave on: starts the flush and warns while changes remain', () => {
    const work = makeWork();

    work.flush.mockImplementation(async () => {}); // The write has not landed yet
    const { guard } = setup(work, { isAutosaveOn: true });
    const event = unload(guard);

    expect(work.flush).toHaveBeenCalledTimes(1);
    expect(event.preventDefault).toHaveBeenCalled();
  });

  it('autosave off: does not write', () => {
    const work = makeWork();

    unload(setup(work, { isAutosaveOn: false }).guard);
    expect(work.flush).not.toHaveBeenCalled();
    expect(work.save).not.toHaveBeenCalled();
  });
});

describe('close guard: the wait for the writes has a limit', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Fake timers, and a flush that never settles until the test lets it. */
  function hung(options: { isDirty?: boolean } = {}) {
    vi.useFakeTimers();
    const work = makeWork({ isDirty: options.isDirty ?? false });
    const gate = deferred();

    work.flush.mockImplementation(() => gate.promise);

    return { work, gate };
  }

  const settled = (done: Promise<void>) => {
    let isResolved = false;

    void done.then(() => {
      isResolved = true;
    });

    return () => isResolved;
  };

  it('asks only after the limit, not before', async () => {
    const { work } = hung();
    const { guard, request } = setup(work, { isAutosaveOn: true });
    const { done } = request();

    void done;
    await vi.advanceTimersByTimeAsync(CLOSE_WAIT_LIMIT_MS - 1);
    expect(guard.getState().open).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(guard.getState()).toMatchObject({
      open: true,
      isBusy: false,
      kind: 'slow',
      error: null,
    });
  });

  it('the limit is five seconds: no question at 4999 ms, the question at 5000 ms', async () => {
    expect(CLOSE_WAIT_LIMIT_MS).toBe(5000);
    const { work } = hung();
    const { guard, request } = setup(work, { isAutosaveOn: true });
    const { done } = request();

    void done;
    await vi.advanceTimersByTimeAsync(4999);
    expect(guard.getState().open).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(guard.getState()).toMatchObject({ open: true, kind: 'slow' });
  });

  it('"close anyway" closes the window without waiting and without a write', async () => {
    const { work } = hung({ isDirty: true });
    const { guard, request } = setup(work, { isAutosaveOn: true });
    const { event, done } = request();
    const isDone = settled(done);

    await vi.advanceTimersByTimeAsync(CLOSE_WAIT_LIMIT_MS);
    expect(isDone()).toBe(false);
    guard.answer('discard');
    await done;
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(work.save).not.toHaveBeenCalled();
    expect(guard.getState().open).toBe(false);
  });

  it('"keep waiting" closes the question and asks again after the next limit; the window closes when the write ends', async () => {
    const { work, gate } = hung();
    const { guard, request } = setup(work, { isAutosaveOn: true });
    const { event, done } = request();
    const isDone = settled(done);

    await vi.advanceTimersByTimeAsync(CLOSE_WAIT_LIMIT_MS);
    guard.answer('wait');
    await vi.advanceTimersByTimeAsync(0);
    expect(guard.getState().open).toBe(false);
    expect(isDone()).toBe(false);
    await vi.advanceTimersByTimeAsync(CLOSE_WAIT_LIMIT_MS);
    expect(guard.getState()).toMatchObject({ open: true, kind: 'slow' });
    guard.answer('wait');
    gate.release();
    await done;
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(guard.getState()).toEqual({ open: false, isBusy: false, error: null });
  });

  it('the write ends while the question is open: the question goes away and the window closes', async () => {
    const { work, gate } = hung();
    const { guard, request } = setup(work, { isAutosaveOn: true });
    const { event, done } = request();

    await vi.advanceTimersByTimeAsync(CLOSE_WAIT_LIMIT_MS);
    expect(guard.getState().open).toBe(true);
    gate.release();
    await done;
    expect(guard.getState().open).toBe(false);
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it('the write ends in time: no question, and no timer is left running', async () => {
    const { work, gate } = hung();
    const { guard, request } = setup(work, { isAutosaveOn: true });
    const { done } = request();

    await vi.advanceTimersByTimeAsync(CLOSE_WAIT_LIMIT_MS - 1);
    gate.release();
    await done;
    expect(guard.getState().open).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a hung queue of the app itself (`whenIdle`) is limited the same way', async () => {
    vi.useFakeTimers();
    const { guard, request } = setup(makeWork({ isDirty: false }), {
      isAutosaveOn: true,
      whenIdle: () => new Promise(() => {}),
    });
    const { done } = request();

    await vi.advanceTimersByTimeAsync(CLOSE_WAIT_LIMIT_MS);
    expect(guard.getState()).toMatchObject({ open: true, kind: 'slow' });
    guard.answer('discard');
    await done;
  });

  it('the question ignores the answers that are not its own', async () => {
    const { work } = hung();
    const { guard, request } = setup(work, { isAutosaveOn: true });
    const { event, done } = request();
    const isDone = settled(done);

    await vi.advanceTimersByTimeAsync(CLOSE_WAIT_LIMIT_MS);
    guard.answer('save');
    guard.answer('cancel');
    await vi.advanceTimersByTimeAsync(0);
    expect(guard.getState()).toMatchObject({ open: true, kind: 'slow' });
    expect(isDone()).toBe(false);
    expect(event.preventDefault).not.toHaveBeenCalled();
    guard.answer('discard');
    await done;
  });

  it('a "Save" that hangs is limited too: the dialog is not locked for ever', async () => {
    vi.useFakeTimers();
    const work = makeWork();

    work.save.mockImplementation(() => new Promise(() => {}));
    const { guard, request } = setup(work, { isAutosaveOn: false });
    const { event, done } = request();

    await vi.advanceTimersByTimeAsync(0);
    guard.answer('save');
    await vi.advanceTimersByTimeAsync(0);
    expect(guard.getState()).toMatchObject({ open: true, isBusy: true });
    await vi.advanceTimersByTimeAsync(CLOSE_WAIT_LIMIT_MS);
    expect(guard.getState()).toMatchObject({ open: true, isBusy: false, kind: 'slow' });
    guard.answer('wait');
    await vi.advanceTimersByTimeAsync(0);
    expect(guard.getState()).toMatchObject({ open: true, isBusy: true });
    await vi.advanceTimersByTimeAsync(CLOSE_WAIT_LIMIT_MS);
    guard.answer('discard');
    await done;
    expect(event.preventDefault).not.toHaveBeenCalled();
  });
});

describe('close guard: an operation that failed after the request', () => {
  /** Work that also reports operation failures; `fail()` makes a new one. */
  function withOperations(options: { isDirty?: boolean } = {}) {
    const work = Object.assign(makeWork({ isDirty: options.isDirty ?? false }), {
      failure: null as Error | null,
      operationError: () => work.failure,
    });

    return work;
  }

  it('an error that appears while the window waits is asked about; "Cancel" keeps the window', async () => {
    const work = withOperations();
    const gate = deferred();

    work.flush.mockImplementation(async () => {
      await gate.promise;
    });

    const { guard, request } = setup(work, { isAutosaveOn: true });
    const { event, done } = request();

    await drain();
    work.failure = new Error('rename failed');
    gate.release();
    await drain();
    expect(guard.getState()).toMatchObject({ open: true, kind: 'operation' });
    expect(guard.getState().error?.message).toBe('rename failed');
    guard.answer('cancel');
    await done;
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
  });

  it('"Close anyway" closes the window when nothing is unsaved', async () => {
    const work = withOperations();

    work.flush.mockImplementation(async () => {
      work.failure = new Error('rename failed');
    });

    const { guard, request } = setup(work, { isAutosaveOn: true });
    const { event, done } = request();

    await drain();
    expect(guard.getState().kind).toBe('operation');
    guard.answer('discard');
    await done;
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(guard.getState().open).toBe(false);
  });

  it('the usual question about unsaved changes still follows', async () => {
    const work = withOperations({ isDirty: true });

    work.flush.mockImplementation(async () => {
      work.failure = new Error('rename failed');
    });

    const { guard, request } = setup(work, { isAutosaveOn: false });
    const { done } = request();

    await drain();
    guard.answer('discard');
    await drain();
    expect(guard.getState().open).toBe(true);
    expect(guard.getState().kind).toBeUndefined();
    guard.answer('cancel');
    await done;
  });

  it('an error that was there before the request was already shown: closes without a question', async () => {
    const work = withOperations();

    work.failure = new Error('rename failed earlier');
    const { guard, request } = setup(work, { isAutosaveOn: true });
    const { event, done } = request();

    await done;
    expect(guard.getState().open).toBe(false);
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it('no failure: closes without a question', async () => {
    const work = withOperations();
    const { guard, request } = setup(work, { isAutosaveOn: true });
    const { done } = request();

    await done;
    expect(guard.getState().open).toBe(false);
  });
});

// The work hears of the close on every way out that does not keep the window, and only there:
// the screen stays mounted until the window is gone, so it must take no edit.
describe('close guard: the work is frozen when the close is decided', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Work that logs `freeze` with the writes around it, so the order is visible. */
  function freezable(options: { isDirty?: boolean } = {}) {
    const calls: string[] = [];
    const work = makeWork(options);
    const flush = work.flush.getMockImplementation()!;
    const save = work.save.getMockImplementation()!;

    work.flush.mockImplementation(async () => {
      await flush();
      calls.push('flush');
    });

    work.save.mockImplementation(async () => {
      await save();
      calls.push('save');
    });

    return Object.assign(work, {
      calls,
      freeze: vi.fn(() => {
        calls.push('freeze');
      }),
      unfreeze: vi.fn(() => {
        calls.push('unfreeze');
      }),
    });
  }

  it('nothing unsaved: frozen after the flush, before the request settles', async () => {
    const work = freezable({ isDirty: false });
    const { event, done } = setup(work, { isAutosaveOn: false }).request();

    await done;
    expect(work.calls).toEqual(['flush', 'freeze']);
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it('autosave on: frozen after the flush has written', async () => {
    const work = freezable();
    const { event, done } = setup(work, { isAutosaveOn: true }).request();

    await done;
    expect(work.calls).toEqual(['flush', 'freeze']);
    expect(work.written).toBe(1);
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it('"Save": frozen after the save has written, once', async () => {
    const work = freezable();
    const { guard, request } = setup(work, { isAutosaveOn: false });
    const { done } = request();

    await nextTask();
    expect(work.freeze).not.toHaveBeenCalled();
    guard.answer('save');
    await done;
    expect(work.calls).toEqual(['flush', 'save', 'freeze']);
  });

  it('"Save" that fails and is retried: frozen only after the write that succeeded', async () => {
    const work = freezable();

    work.fail = true;
    const { guard, request } = setup(work, { isAutosaveOn: false });
    const { done } = request();

    await nextTask();
    guard.answer('save');
    await nextTask();
    expect(work.freeze).not.toHaveBeenCalled();
    work.fail = false;
    guard.answer('save');
    await done;
    expect(work.calls.filter((call) => call === 'freeze')).toHaveLength(1);
    expect(work.calls.at(-1)).toBe('freeze');
    expect(work.written).toBe(1);
  });

  it('"Don\'t save": frozen, nothing written', async () => {
    const work = freezable();
    const { guard, request } = setup(work, { isAutosaveOn: false });
    const { event, done } = request();

    await nextTask();
    guard.answer('discard');
    await done;
    expect(work.freeze).toHaveBeenCalledTimes(1);
    expect(work.written).toBe(0);
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it('"Cancel": not frozen, the next request works as the first one', async () => {
    const work = freezable();
    const { guard, request } = setup(work, { isAutosaveOn: false });
    const first = request();

    await nextTask();
    guard.answer('cancel');
    await first.done;
    expect(first.event.preventDefault).toHaveBeenCalled();
    expect(work.freeze).not.toHaveBeenCalled();
    const second = request();

    await nextTask();
    guard.answer('discard');
    await second.done;
    expect(work.freeze).toHaveBeenCalledTimes(1);
  });

  it('a failed write of the autosave shown to the user, then "Cancel": not frozen', async () => {
    const work = freezable();

    work.fail = true;
    const { guard, request } = setup(work, { isAutosaveOn: true });
    const { event, done } = request();

    await nextTask();
    guard.answer('cancel');
    await done;
    expect(event.preventDefault).toHaveBeenCalled();
    expect(work.freeze).not.toHaveBeenCalled();
  });

  it('a failed operation: "Cancel" does not freeze, "Close anyway" does', async () => {
    const work = Object.assign(freezable({ isDirty: false }), {
      failure: null as Error | null,
      operationError: () => work.failure,
    });

    work.flush.mockImplementation(async () => {
      work.failure = new Error('rename failed');
    });

    const { guard, request } = setup(work, { isAutosaveOn: true });
    const first = request();

    await nextTask();
    guard.answer('cancel');
    await first.done;
    expect(work.freeze).not.toHaveBeenCalled();
    work.failure = null;
    const second = request();

    await nextTask();
    guard.answer('discard');
    await second.done;
    expect(second.event.preventDefault).not.toHaveBeenCalled();
    expect(work.freeze).toHaveBeenCalledTimes(1);
  });

  it('"close anyway" in the long wait: frozen; "keep waiting": not', async () => {
    vi.useFakeTimers();
    const work = freezable({ isDirty: false });
    const gate = deferred();

    work.flush.mockImplementation(() => gate.promise);
    const { guard, request } = setup(work, { isAutosaveOn: true });
    const { done } = request();

    await vi.advanceTimersByTimeAsync(CLOSE_WAIT_LIMIT_MS);
    guard.answer('wait');
    await vi.advanceTimersByTimeAsync(0);
    expect(work.freeze).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(CLOSE_WAIT_LIMIT_MS);
    guard.answer('discard');
    await done;
    expect(work.freeze).toHaveBeenCalledTimes(1);
  });

  // A long `save` has its own "close anyway": the `!isDone` half of the condition after it.
  it('"close anyway" in a long save: frozen, the window is not kept', async () => {
    vi.useFakeTimers();
    const work = freezable();
    const gate = deferred();

    work.save.mockImplementation(() => gate.promise);
    const { guard, request } = setup(work, { isAutosaveOn: false });
    const { event, done } = request();

    await vi.advanceTimersByTimeAsync(0);
    guard.answer('save');
    await vi.advanceTimersByTimeAsync(CLOSE_WAIT_LIMIT_MS);
    expect(work.freeze).not.toHaveBeenCalled();
    guard.answer('discard');
    await done;
    expect(work.freeze).toHaveBeenCalledTimes(1);
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it('a request refused because another is being decided does not freeze', async () => {
    const work = freezable();
    const { guard, request } = setup(work, { isAutosaveOn: false });
    const first = request();

    await nextTask();
    const second = request();

    await second.done;
    expect(second.event.preventDefault).toHaveBeenCalled();
    expect(work.freeze).not.toHaveBeenCalled();
    guard.answer('cancel');
    await first.done;
  });

  it('no work at all closes as before', async () => {
    const { event, done } = setup(null, { isAutosaveOn: false }).request();

    await done;
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it('a page unload (browser) does not freeze: it is a warning, not a decision', () => {
    const work = freezable();
    const { guard } = setup(work, { isAutosaveOn: true });

    guard.onBeforeUnload({
      preventDefault: vi.fn(),
      returnValue: undefined,
    } as unknown as BeforeUnloadEvent);
    expect(work.freeze).not.toHaveBeenCalled();
  });
});

// `destroy` was refused after the decision: the screen lives on, so the freeze must not stay.
describe('close guard: the window did not close after the decision', () => {
  const freezable = () => makeWork({ isDirty: false });

  it('nothing unsaved: the freeze is taken back, once', async () => {
    const work = freezable();
    const { guard, request } = setup(work, { isAutosaveOn: false });

    await request().done;
    expect(work.freeze).toHaveBeenCalledTimes(1);
    expect(work.unfreeze).not.toHaveBeenCalled();

    guard.onCloseFailed();
    guard.onCloseFailed();

    expect(work.unfreeze).toHaveBeenCalledTimes(1);
  });

  it('"Save" and "Don\'t save": the freeze is taken back after each', async () => {
    for (const answer of ['save', 'discard'] as const) {
      const work = makeWork();
      const { guard, request } = setup(work, { isAutosaveOn: false });
      const { done } = request();

      await nextTask();
      guard.answer(answer);
      await done;
      expect(work.unfreeze).not.toHaveBeenCalled();

      guard.onCloseFailed();

      expect(work.unfreeze).toHaveBeenCalledTimes(1);
    }
  });

  it('"Cancel": nothing was frozen, so nothing is taken back', async () => {
    const work = makeWork();
    const { guard, request } = setup(work, { isAutosaveOn: false });
    const { done } = request();

    await nextTask();
    guard.answer('cancel');
    await done;

    guard.onCloseFailed();

    expect(work.freeze).not.toHaveBeenCalled();
    expect(work.unfreeze).not.toHaveBeenCalled();
  });

  it('a close that failed leaves the guard able to freeze and take back again', async () => {
    const work = freezable();
    const { guard, request } = setup(work, { isAutosaveOn: false });

    await request().done;
    guard.onCloseFailed();
    await request().done;
    expect(work.freeze).toHaveBeenCalledTimes(2);
    guard.onCloseFailed();
    expect(work.unfreeze).toHaveBeenCalledTimes(2);
  });

  it('no decision to close, or no work: nothing happens', async () => {
    const work = freezable();
    const { guard } = setup(work, { isAutosaveOn: false });

    expect(() => guard.onCloseFailed()).not.toThrow();
    expect(work.unfreeze).not.toHaveBeenCalled();
    const none = setup(null, { isAutosaveOn: false });

    await none.request().done;
    expect(() => none.guard.onCloseFailed()).not.toThrow();
  });
});

// The close was decided, the window is still there and is asked to close again.
describe('close guard: a request after the decision to close', () => {
  it.each(['save', 'discard'] as const)(
    'after "%s" the work of the decision passes at once, without a question or a wait',
    async (answer) => {
      const work = Object.assign(makeWork(), { holdDrafts: vi.fn(), releaseDrafts: vi.fn() });
      const whenIdle = vi.fn(async () => {});
      const { guard, request } = setup(work, { isAutosaveOn: false, whenIdle });
      const first = request();

      await nextTask();
      guard.answer(answer);
      await first.done;

      const second = request();

      await nextTask();

      expect(guard.getState()).toEqual({ open: false, isBusy: false, error: null });
      await second.done;
      expect(second.event.preventDefault).not.toHaveBeenCalled();
      expect(whenIdle).toHaveBeenCalledTimes(1);
      expect(work.flush).toHaveBeenCalledTimes(1);
      expect(work.holdDrafts).toHaveBeenCalledTimes(1);
      expect(work.releaseDrafts).not.toHaveBeenCalled();
      expect(work.freeze).toHaveBeenCalledTimes(1);
    },
  );

  it('the close failed: the same work is asked about again', async () => {
    const work = makeWork();
    const { guard, request } = setup(work, { isAutosaveOn: false });
    const first = request();

    await nextTask();
    guard.answer('discard');
    await first.done;
    guard.onCloseFailed();

    const second = request();

    await nextTask();

    expect(guard.getState().open).toBe(true);
    guard.answer('cancel');
    await second.done;
    expect(second.event.preventDefault).toHaveBeenCalled();
  });

  it('the work of another screen, opened since the decision, is asked about', async () => {
    let current = makeWork();
    const guard = createCloseGuard({ getWork: () => current, isAutosaveOn: () => false });
    const first = guard.onCloseRequest({ preventDefault: vi.fn() });

    await nextTask();
    guard.answer('discard');
    await first;
    current = makeWork();

    const event = { preventDefault: vi.fn() };
    const second = guard.onCloseRequest(event);

    await nextTask();

    expect(guard.getState().open).toBe(true);
    guard.answer('cancel');
    await second;
    expect(event.preventDefault).toHaveBeenCalled();
  });
});

describe('close guard: the draft of a field while the question is open (FR-98, SSD-587)', () => {
  /** The work of the session: it keeps the order of the calls that concern the draft. */
  function makeDraftWork(options: { isDirty?: boolean } = {}) {
    const work = makeWork(options);
    const calls: string[] = [];

    return Object.assign(work, {
      calls,
      holdDrafts: vi.fn(() => {
        calls.push('hold');
      }),
      releaseDrafts: vi.fn(() => {
        calls.push('release');
      }),
      flush: vi.fn(async () => {
        calls.push('flush');
      }),
    });
  }

  it('holds the drafts before the first flush, and "Cancel" lets them go: the text stays in the field', async () => {
    const work = makeDraftWork();
    const { guard, request } = setup(work, { isAutosaveOn: false });
    const { event, done } = request();

    await nextTask();
    expect(guard.getState().open).toBe(true);
    expect(work.calls).toEqual(['hold', 'flush']);
    guard.answer('cancel');
    await done;
    expect(event.preventDefault).toHaveBeenCalled();
    expect(work.calls).toEqual(['hold', 'flush', 'release']);
  });

  it('a confirmed close ("Close without saving", "Save") keeps the hold: the draft goes with the window', async () => {
    for (const answer of ['discard', 'save'] as const) {
      const work = makeDraftWork();
      const { guard, request } = setup(work, { isAutosaveOn: false });
      const { event, done } = request();

      await nextTask();
      guard.answer(answer);
      await done;
      expect(event.preventDefault).not.toHaveBeenCalled();
      expect(work.releaseDrafts).not.toHaveBeenCalled();
      expect(work.freeze).toHaveBeenCalledTimes(1);
    }
  });

  it('nothing else unsaved: the window closes without a question and without letting the draft go', async () => {
    const work = makeDraftWork({ isDirty: false });
    const { guard, request } = setup(work, { isAutosaveOn: false });
    const { event, done } = request();

    await done;
    expect(guard.getState().open).toBe(false);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(work.calls).toEqual(['hold', 'flush']);
  });

  it('the platform could not close the window: the drafts are let go with the freeze', async () => {
    const work = makeDraftWork({ isDirty: false });
    const { guard, request } = setup(work, { isAutosaveOn: false });

    await request().done;
    guard.onCloseFailed();
    expect(work.unfreeze).toHaveBeenCalledTimes(1);
    expect(work.calls).toEqual(['hold', 'flush', 'release']);
  });

  it('work without the draft hooks (any other screen) is asked as before', async () => {
    const work = makeWork();
    const { guard, request } = setup(work, { isAutosaveOn: false });
    const { done } = request();

    await nextTask();
    guard.answer('cancel');
    await done;
    expect(guard.getState().open).toBe(false);
  });
});

describe('close guard: a write under the open question (SSD-801)', () => {
  afterEach(() => vi.useRealTimers());

  /** Unsaved work with a write under way that the test ends by hand. */
  function saving() {
    const write = deferred();
    const ended = new Set<() => void>();
    const release = vi.fn();
    const disk = { half: false, error: null as Error | null, running: true };
    const base = makeWork();
    const work = Object.assign(base, {
      lastError: () => disk.error,
      hasHalfSavedLink: () => disk.half,
      holdWrites: vi.fn(() => ({ done: disk.running ? write.promise : null, release })),
      onWritesEnd: (listener: () => void) => {
        ended.add(listener);

        return () => {
          ended.delete(listener);
        };
      },
    });
    const end = async (result: { isHalfSaved?: boolean; error?: Error } = {}) => {
      disk.half = result.isHalfSaved ?? false;
      disk.error = result.error ?? null;
      disk.running = false;
      write.release();

      for (const listener of [...ended]) {
        listener();
      }

      await drain();
    };

    return { work, release, disk, end, ended };
  }

  it('"Don\'t save" waits for the write and closes only after it', async () => {
    const { work, release, end } = saving();
    const { guard, request } = setup(work, { isAutosaveOn: false });
    const { event, done } = request();

    await drain();
    guard.answer('discard');
    await drain();
    expect(guard.getState()).toEqual({ open: true, isBusy: true, error: null });
    expect(work.freeze).not.toHaveBeenCalled();
    await end();
    await done;
    expect(work.freeze).toHaveBeenCalledTimes(1);
    expect(release).not.toHaveBeenCalled();
    expect(event.preventDefault).not.toHaveBeenCalled();
    guard.onCloseFailed();
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('"Don\'t save" over a write that leaves half: the window stays, the same question without the button', async () => {
    const { work, release, end } = saving();
    const { guard, request } = setup(work, { isAutosaveOn: false });
    const { event, done } = request();

    await drain();
    guard.answer('discard');
    const failure = new Error('schema');

    await end({ isHalfSaved: true, error: failure });
    expect(guard.getState()).toEqual({
      open: true,
      isBusy: false,
      error: failure,
      hasHalfSavedLink: true,
    });
    expect(release).toHaveBeenCalledTimes(1);
    expect(work.freeze).not.toHaveBeenCalled();
    guard.answer('cancel');
    await done;
    expect(event.preventDefault).toHaveBeenCalled();
  });

  it('the open question follows the end of a write: the button goes, then comes back', async () => {
    const { work, end, ended } = saving();
    const { guard, request } = setup(work, { isAutosaveOn: false });
    const { done } = request();

    await drain();
    const failure = new Error('schema');

    await end({ isHalfSaved: true, error: failure });
    expect(guard.getState()).toEqual({
      open: true,
      isBusy: false,
      error: failure,
      hasHalfSavedLink: true,
    });
    await end();
    expect(guard.getState()).toEqual({ open: true, isBusy: false, error: null });
    guard.answer('cancel');
    await done;
    expect(ended.size).toBe(0);
  });

  it('a write that does not end: after "Don\'t save" the window asks at 5 s and can be closed anyway', async () => {
    vi.useFakeTimers();
    const { work } = saving();
    const { guard, request } = setup(work, { isAutosaveOn: false });
    const { event, done } = request();

    await vi.advanceTimersByTimeAsync(0);
    guard.answer('discard');
    await vi.advanceTimersByTimeAsync(CLOSE_WAIT_LIMIT_MS - 1);
    expect(guard.getState()).toMatchObject({ open: true, isBusy: true });
    await vi.advanceTimersByTimeAsync(1);
    expect(guard.getState().kind).toBe('slow');
    guard.answer('discard');
    await done;
    expect(work.freeze).toHaveBeenCalledTimes(1);
    expect(event.preventDefault).not.toHaveBeenCalled();
  });
});
