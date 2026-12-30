import { afterEach, describe, expect, it, vi } from 'vitest';
import { deferred } from '@/features/app-context/test-support';
import { nextTask } from '@/storage/testing/tasks';
import { CLOSE_WAIT_LIMIT_MS, createCloseGuard } from '@/app/close-guard';
import { makeWork, setup } from './testing/guarded-work';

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
