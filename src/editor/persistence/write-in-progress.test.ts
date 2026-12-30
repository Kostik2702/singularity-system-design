import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { advanceTime } from '@/storage/testing/tasks';
import { AUTOSAVE_DELAY_MS } from './persistence';
import { setup, edit, track } from './testing/autosave-room';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('an edit during a write', () => {
  it('causes exactly one repeated write, with the latest state, after the first one finishes', async () => {
    const { store, persistence, stub } = setup();

    edit(store, 'v1');
    await advanceTime(1000);
    expect(stub.names()).toEqual(['v1']);

    // The write is running; a series of edits
    await advanceTime(100);
    edit(store, 'v2');
    await advanceTime(100);
    edit(store, 'v3');
    expect(persistence.status).toBe('saving');
    await advanceTime(5000);
    // The timer fired during the write, but a second write must not start next to the first
    expect(stub.save).toHaveBeenCalledTimes(1);

    stub.calls[0]!.resolve();
    await advanceTime(0);
    expect(stub.names()).toEqual(['v1', 'v3']);
    expect(persistence.status).toBe('saving');
    // The first write was not enough to call the store saved
    expect(store.getState().isDirty).toBe(true);

    stub.calls[1]!.resolve();
    await advanceTime(0);
    expect(persistence.status).toBe('saved');
    expect(store.getState().isDirty).toBe(false);
    await advanceTime(10_000);
    expect(stub.save).toHaveBeenCalledTimes(2);
    expect(stub.maxActive()).toBe(1);
  });

  it('if the write ends before the timer, the repeat waits for the timer (1000 ms after the last edit)', async () => {
    const { store, stub } = setup();

    edit(store, 'v1');
    await advanceTime(1000);
    await advanceTime(100);
    edit(store, 'v2'); // At 1100; the timer is due at 2100
    await advanceTime(100);
    stub.calls[0]!.resolve(); // At 1200
    await advanceTime(800);
    expect(stub.save).toHaveBeenCalledTimes(1); // 2000
    await advanceTime(100); // 2100
    expect(stub.names()).toEqual(['v1', 'v2']);
  });

  it('then fails: error status, the edit is kept, the timer of that edit retries it', async () => {
    const { store, persistence, stub } = setup();

    edit(store, 'v1');
    await advanceTime(1000);
    await advanceTime(100);
    edit(store, 'v2'); // Timer due at 2100
    stub.calls[0]!.reject(new Error('disk full')); // At 1100
    await advanceTime(0);
    expect(persistence.status).toBe('error');
    expect(persistence.lastError?.message).toBe('disk full');
    expect(persistence.hasUnsavedChanges()).toBe(true);
    expect(store.getState().schema.name).toBe('v2');

    await advanceTime(1000);
    expect(stub.names()).toEqual(['v1', 'v2']);
    stub.calls[1]!.resolve();
    await advanceTime(0);
    expect(persistence.status).toBe('saved');
    expect(persistence.lastError).toBeNull();
  });

  it('then fails after the timer already fired: no automatic retry; save() writes the latest', async () => {
    const { store, persistence, stub } = setup();

    edit(store, 'v1');
    await advanceTime(1000);
    await advanceTime(100);
    edit(store, 'v2');
    await advanceTime(2000); // The timer fired during the write
    stub.calls[0]!.reject(new Error('disk full'));
    await advanceTime(0);
    expect(persistence.status).toBe('error');
    await advanceTime(60_000);
    expect(stub.save).toHaveBeenCalledTimes(1);

    const done = track(persistence.save());

    expect(stub.names()).toEqual(['v1', 'v2']);
    stub.calls[1]!.resolve();
    await advanceTime(0);
    expect(done.done).toBe(true);
    expect(persistence.status).toBe('saved');
  });

  it('with autosave off, a failed write is not retried by itself; the edit stays unsaved', async () => {
    const { store, persistence, stub } = setup(false);

    edit(store, 'v1');
    void persistence.save();
    await advanceTime(0);
    edit(store, 'v2');
    await advanceTime(0);
    // `save()` chases the edit made after it was called, so end it with the failure of the first write
    stub.calls[0]!.reject(new Error('EIO'));
    await advanceTime(60_000);
    expect(stub.save).toHaveBeenCalledTimes(1);
    expect(persistence.status).toBe('error');
    expect(persistence.hasUnsavedChanges()).toBe(true);
  });

  // Pins the CURRENT behaviour with autosave off (what it should be is an open question to the owner).
  it('with autosave off, a successful save() catches up an edit made during the write, and only save() does', async () => {
    const { store, persistence, stub } = setup(false);

    edit(store, 'v1');
    const done = track(persistence.save());

    await advanceTime(0);
    edit(store, 'v2');
    await advanceTime(10_000); // The timer does not write with autosave off
    expect(stub.save).toHaveBeenCalledTimes(1);
    stub.calls[0]!.resolve();
    await advanceTime(0);
    expect(stub.names()).toEqual(['v1', 'v2']);
    expect(done.done).toBe(false);
    stub.calls[1]!.resolve();
    await advanceTime(0);
    expect(done.done).toBe(true);
    expect(stub.calls[1]!.schema.name).toBe('v2');
    expect(persistence.status).toBe('saved');
    expect(persistence.hasUnsavedChanges()).toBe(false);
    await advanceTime(60_000);
    expect(stub.save).toHaveBeenCalledTimes(2);
  });

  it('the setting is switched off after the timer fired during the write: no repeat, the edit stays unsaved', async () => {
    const { store, flag, persistence, stub } = setup();

    edit(store, 'v1');
    await advanceTime(1000);
    await advanceTime(100);
    edit(store, 'v2');
    await advanceTime(1000); // The timer fires while the write runs, with autosave still on: a repeat is armed
    expect(stub.save).toHaveBeenCalledTimes(1);
    flag.autosave = false;
    stub.calls[0]!.resolve();
    await advanceTime(60_000);
    expect(stub.save).toHaveBeenCalledTimes(1);
    expect(persistence.hasUnsavedChanges()).toBe(true);
    expect(persistence.status).toBe('dirty');
  });
});

describe('save() while a write is running', () => {
  it('without new edits: no second write, resolves when the running one ends', async () => {
    const { store, persistence, stub } = setup(false);

    edit(store, 'v1');
    void persistence.save();
    const second = track(persistence.save());

    await advanceTime(0);
    expect(stub.save).toHaveBeenCalledTimes(1);
    expect(second.done).toBe(false);
    stub.calls[0]!.resolve();
    await advanceTime(0);
    expect(second.done).toBe(true);
    expect(stub.save).toHaveBeenCalledTimes(1);
    expect(persistence.status).toBe('saved');
  });

  it('with a new edit: one more write with the latest state; resolves after that write', async () => {
    const { store, persistence, stub } = setup(false);

    edit(store, 'v1');
    void persistence.save();
    edit(store, 'v2');
    const second = track(persistence.save());

    stub.calls[0]!.resolve();
    await advanceTime(0);
    expect(stub.names()).toEqual(['v1', 'v2']);
    expect(second.done).toBe(false);
    stub.calls[1]!.resolve();
    await advanceTime(0);
    expect(second.done).toBe(true);
    expect(stub.maxActive()).toBe(1);
  });

  it('when the running write fails, save() ends with the error and does not loop', async () => {
    const { store, persistence, stub } = setup(false);

    edit(store, 'v1');
    void persistence.save();
    const second = track(persistence.save());

    stub.calls[0]!.reject(new Error('EIO'));
    await advanceTime(0);
    expect(second.done).toBe(true);
    expect(stub.save).toHaveBeenCalledTimes(1);
    expect(persistence.status).toBe('error');
  });

  it('with autosave on, save() writes at once and the timer does not write a second time', async () => {
    const { store, persistence, stub } = setup();

    edit(store, 'v1');
    await advanceTime(300);
    void persistence.save();
    expect(stub.names()).toEqual(['v1']);
    stub.calls[0]!.resolve();
    await advanceTime(10_000);
    expect(stub.save).toHaveBeenCalledTimes(1);
    expect(persistence.status).toBe('saved');
  });
});

describe('the saving under way, its end and the hold', () => {
  it('nothing runs: underWay is null and no write is started', () => {
    const { store, stub, persistence } = setup(false);

    edit(store, 'v1');
    expect(persistence.underWay()).toBeNull();
    expect(stub.calls).toHaveLength(0);
  });

  it('underWay ends only with the last cycle of the save, and the end is told once', async () => {
    const { store, stub, persistence } = setup(false);
    const ended = vi.fn();

    persistence.onSaveEnd(ended);
    edit(store, 'v1');
    void persistence.save();
    const underWay = track(persistence.underWay()!);

    edit(store, 'v2');
    stub.calls[0]!.resolve();
    await advanceTime(0);
    expect(stub.names()).toEqual(['v1', 'v2']);
    expect(underWay.done).toBe(false);
    expect(ended).not.toHaveBeenCalled();
    stub.calls[1]!.resolve();
    await advanceTime(0);
    expect(underWay.done).toBe(true);
    expect(ended).toHaveBeenCalledTimes(1);
    expect(persistence.underWay()).toBeNull();
  });

  it('underWay takes the repeat of a timer write, and writes nothing by itself after a failure', async () => {
    const { store, stub, persistence } = setup();

    edit(store, 'v1');
    await advanceTime(AUTOSAVE_DELAY_MS);
    const underWay = track(persistence.underWay()!);

    edit(store, 'v2');
    await advanceTime(AUTOSAVE_DELAY_MS);
    stub.calls[0]!.resolve();
    await advanceTime(0);
    expect(underWay.done).toBe(false);
    stub.calls[1]!.reject(new Error('disk'));
    await advanceTime(AUTOSAVE_DELAY_MS * 2);
    expect(underWay.done).toBe(true);
    expect(stub.calls).toHaveLength(2);
    expect(persistence.hasUnsavedChanges()).toBe(true);
  });

  it('held: neither the timer nor save, flush or close starts a write; released: save writes', async () => {
    const { store, stub, persistence } = setup();
    const release = persistence.hold();

    edit(store, 'v1');
    await advanceTime(AUTOSAVE_DELAY_MS * 2);
    await persistence.save();
    await persistence.flush();
    expect(stub.calls).toHaveLength(0);
    release();
    release();
    const second = persistence.hold();

    await advanceTime(0);
    await persistence.save();
    expect(stub.calls).toHaveLength(0);
    second();
    void persistence.save();
    expect(stub.names()).toEqual(['v1']);
  });

  it('held during a save: its next cycle still goes, the pending timer repeat does not', async () => {
    const saving = setup(false);

    edit(saving.store, 'v1');
    void saving.persistence.save();
    saving.persistence.hold();
    edit(saving.store, 'v2');
    saving.stub.calls[0]!.resolve();
    await advanceTime(0);
    expect(saving.stub.names()).toEqual(['v1', 'v2']);

    const timed = setup();

    edit(timed.store, 'v1');
    await advanceTime(AUTOSAVE_DELAY_MS);
    edit(timed.store, 'v2');
    await advanceTime(AUTOSAVE_DELAY_MS);
    timed.persistence.hold();
    timed.stub.calls[0]!.resolve();
    await advanceTime(AUTOSAVE_DELAY_MS);
    expect(timed.stub.names()).toEqual(['v1']);
  });

  it('held: close writes nothing although autosave is on', async () => {
    const { store, stub, persistence } = setup();

    edit(store, 'v1');
    persistence.hold();
    await persistence.close();
    expect(stub.calls).toHaveLength(0);
  });
});
