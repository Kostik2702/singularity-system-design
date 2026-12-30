import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PersistenceStatus } from '@/common/types/editor/persistence-status';
import { createEditorStore } from '@/editor/core/store';
import { advanceTime } from '@/storage/testing/tasks';
import { createPersistence } from './persistence';
import { createBaseSchema } from './test-support';
import { noContracts, saveStub, setup, edit, track } from './testing/autosave-room';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('flush()', () => {
  it('autosave on: writes the pending edit at once and resolves only after the write', async () => {
    const { store, persistence, stub } = setup();

    edit(store, 'v1');
    const done = track(persistence.flush());

    expect(stub.names()).toEqual(['v1']); // No wait for the 1000 ms
    await advanceTime(0);
    expect(done.done).toBe(false);
    stub.calls[0]!.resolve();
    await advanceTime(0);
    expect(done.done).toBe(true);
    expect(persistence.status).toBe('saved');
    await advanceTime(10_000);
    expect(stub.save).toHaveBeenCalledTimes(1);
  });

  it('waits for the running write AND the repeated one', async () => {
    const { store, persistence, stub } = setup();

    edit(store, 'v1');
    await advanceTime(1000);
    edit(store, 'v2');
    const done = track(persistence.flush());

    stub.calls[0]!.resolve();
    await advanceTime(0);
    expect(done.done).toBe(false);
    expect(stub.names()).toEqual(['v1', 'v2']);
    stub.calls[1]!.resolve();
    await advanceTime(0);
    expect(done.done).toBe(true);
    expect(stub.save).toHaveBeenCalledTimes(2);
    expect(persistence.hasUnsavedChanges()).toBe(false);
  });

  it('nothing to write: resolves at once, save is not called', async () => {
    const { persistence, stub } = setup();

    await persistence.flush();
    expect(stub.save).not.toHaveBeenCalled();
    expect(persistence.status).toBe('saved');
  });

  it('autosave off with unsaved edits: writes nothing, resolves, the edits stay reported', async () => {
    const { store, persistence, stub } = setup(false);

    edit(store, 'v1');
    await persistence.flush();
    expect(stub.save).not.toHaveBeenCalled();
    expect(persistence.status).toBe('dirty');
    expect(persistence.hasUnsavedChanges()).toBe(true);
  });

  it('autosave off with a running write: waits for it, starts no new one', async () => {
    const { store, persistence, stub } = setup(false);

    edit(store, 'v1');
    void persistence.save();
    const done = track(persistence.flush());

    await advanceTime(0);
    expect(done.done).toBe(false);
    stub.calls[0]!.resolve();
    await advanceTime(0);
    expect(done.done).toBe(true);
    expect(stub.save).toHaveBeenCalledTimes(1);
    expect(persistence.status).toBe('saved');
  });

  it('a failed write: resolves (does not reject, does not loop); the error is in status', async () => {
    const { store, persistence, stub } = setup();

    edit(store, 'v1');
    const done = track(persistence.flush());

    stub.calls[0]!.reject(new Error('EIO'));
    await advanceTime(0);
    expect(done.done).toBe(true);
    expect(stub.save).toHaveBeenCalledTimes(1);
    expect(persistence.status).toBe('error');
    expect(persistence.hasUnsavedChanges()).toBe(true);
  });
});

describe('dispose()', () => {
  it('before the timer: no write ever', async () => {
    const { store, persistence, stub } = setup();

    edit(store, 'v1');
    persistence.dispose();
    await advanceTime(10_000);
    expect(stub.save).not.toHaveBeenCalled();
  });

  it('after it, edits, save() and flush() write nothing', async () => {
    const { store, persistence, stub } = setup();

    persistence.dispose();
    edit(store, 'v1');
    await advanceTime(10_000);
    await persistence.save();
    await persistence.flush();
    expect(stub.save).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('during a write, with a repeat already due: the repeat is dropped', async () => {
    const { store, persistence, stub } = setup();

    edit(store, 'v1');
    await advanceTime(1000);
    edit(store, 'v2');
    await advanceTime(1000); // The timer fired during the write: a repeat is due
    persistence.dispose();
    stub.calls[0]!.resolve();
    await advanceTime(10_000);
    expect(stub.names()).toEqual(['v1']);
  });

  it('during a write: the write is not cancelled, but no repeat follows; waiters are released', async () => {
    const { store, persistence, stub } = setup();

    edit(store, 'v1');
    await advanceTime(1000);
    edit(store, 'v2');
    const waiter = track(persistence.flush());

    persistence.dispose();
    await advanceTime(10_000);
    expect(waiter.done).toBe(false);
    stub.calls[0]!.resolve();
    await advanceTime(10_000);
    expect(waiter.done).toBe(true);
    expect(stub.save).toHaveBeenCalledTimes(1);
  });

  it('during a write that fails: no error escapes, no retry', async () => {
    const { store, persistence, stub } = setup();

    edit(store, 'v1');
    await advanceTime(1000);
    persistence.dispose();
    stub.calls[0]!.reject(new Error('EIO'));
    await advanceTime(10_000);
    expect(stub.save).toHaveBeenCalledTimes(1);
  });

  it('is idempotent, and silences the listeners', async () => {
    const { store, persistence } = setup();
    const listener = vi.fn();

    persistence.subscribe(listener);
    persistence.dispose();
    persistence.dispose();
    edit(store, 'v1');
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('close()', () => {
  it('edit A, write A running, edit B, close: the disk ends with A and B', async () => {
    const { store, persistence, stub } = setup();

    edit(store, 'A');
    await advanceTime(1000); // Write A started
    edit(store, 'B');
    const closed = track(persistence.close().then(() => undefined));

    stub.calls[0]!.resolve();
    await advanceTime(0);
    expect(stub.names()).toEqual(['A', 'B']);
    expect(closed.done).toBe(false);
    stub.calls[1]!.resolve();
    await advanceTime(0);
    expect(closed.done).toBe(true);
    // The last write is the latest state, and the store knows it is saved
    expect(stub.calls.at(-1)!.schema).toBe(store.getState().schema);
    expect(persistence.hasUnsavedChanges()).toBe(false);
    expect(persistence.status).toBe('saved');
    expect(stub.maxActive()).toBe(1);
  });

  it('the timer of the edit fired during the write: still one repeated write, not two', async () => {
    const { store, persistence, stub } = setup();

    edit(store, 'A');
    await advanceTime(1000);
    edit(store, 'B');
    await advanceTime(1000); // The timer fired during the write: a repeat is due
    const result = persistence.close();

    stub.calls[0]!.resolve();
    await advanceTime(0);
    stub.calls[1]!.resolve();
    await expect(result).resolves.toEqual({ ok: true });
    await advanceTime(10_000);
    expect(stub.names()).toEqual(['A', 'B']);
  });

  it('a pending edit with no write running: written at once, close resolves after the write', async () => {
    const { store, persistence, stub } = setup();

    edit(store, 'A');
    const closed = track(persistence.close().then(() => undefined));

    expect(stub.names()).toEqual(['A']);
    expect(closed.done).toBe(false);
    stub.calls[0]!.resolve();
    await advanceTime(0);
    expect(closed.done).toBe(true);
  });

  it('nothing unsaved: resolves ok, no write', async () => {
    const { persistence, stub } = setup();

    await expect(persistence.close()).resolves.toEqual({ ok: true });
    expect(stub.save).not.toHaveBeenCalled();
  });

  it('after it, the timer starts no write and the store subscription is gone', async () => {
    const { store, persistence, stub } = setup();

    edit(store, 'A');
    await advanceTime(1000);
    edit(store, 'B');
    const result = persistence.close();

    stub.calls[0]!.resolve();
    await advanceTime(0);
    stub.calls[1]!.resolve();
    await result;
    expect(vi.getTimerCount()).toBe(0);
    const listener = vi.fn();

    persistence.subscribe(listener);
    edit(store, 'late'); // The screen is gone: this should not happen, and must not write
    expect(vi.getTimerCount()).toBe(0); // A live store subscription would arm the autosave timer
    await advanceTime(10_000);
    await persistence.flush();
    expect(stub.names()).toEqual(['A', 'B']);
    expect(listener).not.toHaveBeenCalled();
  });

  it('from the first call, whatever autosave says: the timer is cleared, a late edit arms none', async () => {
    const { store, persistence } = setup(false); // No final write starts here, so only close() can clear the timer

    edit(store, 'A');
    expect(vi.getTimerCount()).toBe(1);
    const closed = persistence.close();

    expect(vi.getTimerCount()).toBe(0);
    await closed;
    edit(store, 'late');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('from the first call: the store subscription is dropped, once', async () => {
    const store = createEditorStore(createBaseSchema());
    const subscribe = store.subscribe.bind(store);
    let dropped = 0;

    store.subscribe = (listener) => {
      const off = subscribe(listener);

      return () => {
        dropped += 1;
        off();
      };
    };

    const stub = saveStub();
    const persistence = createPersistence({
      store,
      saveSchema: stub.save,
      saveContracts: noContracts,
      isAutosaveOn: () => true,
    });

    edit(store, 'A');
    void persistence.close();
    expect(dropped).toBe(1);
    stub.calls[0]!.resolve();
    await advanceTime(0);
    expect(dropped).toBe(1);
  });

  it('the final write fails: the result has the error, the status shows it, no retry', async () => {
    const { store, persistence, stub } = setup();

    edit(store, 'A');
    const result = persistence.close();

    stub.calls[0]!.reject(new Error('EIO'));
    const closed = await result;

    expect(closed).toEqual({ ok: false, error: expect.objectContaining({ message: 'EIO' }) });
    expect(persistence.status).toBe('error');
    expect(persistence.lastError).toBe(closed.ok ? null : closed.error);
    expect(persistence.hasUnsavedChanges()).toBe(true);
    await advanceTime(10_000);
    expect(stub.save).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('the running write fails, an edit is waiting: the error is returned, the edit is not written', async () => {
    const { store, persistence, stub } = setup();

    edit(store, 'A');
    await advanceTime(1000);
    edit(store, 'B');
    const result = persistence.close();

    stub.calls[0]!.reject(new Error('EIO'));
    await expect(result).resolves.toEqual({ ok: false, error: expect.any(Error) });
    await advanceTime(10_000);
    expect(stub.names()).toEqual(['A']);
    expect(persistence.status).toBe('error');
  });

  it('the first write of the final flush ends, the repeat fails: the error is the last one', async () => {
    const { store, persistence, stub } = setup();

    edit(store, 'A');
    await advanceTime(1000);
    edit(store, 'B');
    const result = persistence.close();

    stub.calls[0]!.resolve();
    await advanceTime(0);
    stub.calls[1]!.reject(new Error('second'));
    await expect(result).resolves.toEqual({
      ok: false,
      error: expect.objectContaining({ message: 'second' }),
    });
  });

  it('autosave off: no write is started, unsaved edits are not an error', async () => {
    const { store, persistence, stub } = setup(false);

    edit(store, 'A');
    await expect(persistence.close()).resolves.toEqual({ ok: true });
    await advanceTime(10_000);
    expect(stub.save).not.toHaveBeenCalled();
    expect(persistence.hasUnsavedChanges()).toBe(true);
  });

  it('autosave off with a running write: waits for it, starts no repeat', async () => {
    const { store, persistence, stub } = setup(false);

    edit(store, 'A');
    void persistence.save();
    edit(store, 'B');
    const closed = track(persistence.close().then(() => undefined));

    await advanceTime(0);
    expect(closed.done).toBe(false);
    stub.calls[0]!.resolve();
    await advanceTime(10_000);
    expect(closed.done).toBe(true);
    expect(stub.names()).toEqual(['A']);
  });

  it('the listeners hear the whole final flush, and none after it', async () => {
    const { store, persistence, stub } = setup();
    const seen: PersistenceStatus[] = [];

    persistence.subscribe(() => seen.push(persistence.status));
    edit(store, 'A');
    const result = persistence.close();

    stub.calls[0]!.resolve();
    await result;
    expect(seen).toEqual(['dirty', 'saving', 'saved']);
    edit(store, 'late');
    expect(seen).toHaveLength(3);
  });

  it('is idempotent; after dispose() it writes nothing', async () => {
    const first = setup();

    edit(first.store, 'A');
    const one = first.persistence.close();

    expect(first.persistence.close()).toBe(one);
    first.stub.calls[0]!.resolve();
    await one;
    expect(first.stub.save).toHaveBeenCalledTimes(1);

    const second = setup();

    edit(second.store, 'A');
    second.persistence.dispose();
    await expect(second.persistence.close()).resolves.toEqual({ ok: true });
    expect(second.stub.save).not.toHaveBeenCalled();
  });
});
