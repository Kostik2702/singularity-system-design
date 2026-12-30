import { afterEach, describe, expect, it, vi } from 'vitest';
import { deferred, drain } from '@/features/app-context/test-support';
import { CLOSE_WAIT_LIMIT_MS } from '@/app/close-guard';
import { makeWork, setup } from './testing/guarded-work';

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
