import { afterEach, describe, expect, it, vi } from 'vitest';
import { nextTask } from '@/storage/testing/tasks';
import { makeWork, setup } from './testing/guarded-work';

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
