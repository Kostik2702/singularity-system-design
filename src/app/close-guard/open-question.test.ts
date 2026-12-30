import { afterEach, describe, expect, it, vi } from 'vitest';
import { deferred, drain } from '@/features/app-context/test-support';
import { nextTask } from '@/storage/testing/tasks';
import { CLOSE_WAIT_LIMIT_MS } from '@/app/close-guard';
import { makeWork, setup } from './testing/guarded-work';

describe('close guard: the draft of a field while the question is open', () => {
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

describe('close guard: a write under the open question', () => {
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
