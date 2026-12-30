import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PersistenceStatus } from '@/common/types/editor/persistence-status';
import { createEditorStore } from '@/editor/core/store';
import { advanceTime } from '@/storage/testing/tasks';
import { AUTOSAVE_DELAY_MS, createPersistence } from './persistence';
import { createBaseSchema } from './test-support';
import { noContracts, saveStub, setup, edit, track } from './testing/autosave-room';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('autosave on', () => {
  it('starts saved, with no error and nothing unsaved', () => {
    const { persistence, stub } = setup();

    expect(persistence.status).toBe('saved');
    expect(persistence.lastError).toBeNull();
    expect(persistence.hasUnsavedChanges()).toBe(false);
    expect(stub.save).not.toHaveBeenCalled();
  });

  it('writes once, 1000 ms after the LAST edit of a series', async () => {
    const { store, persistence, stub } = setup();

    edit(store, 'v1');
    expect(persistence.status).toBe('dirty');
    await advanceTime(400);
    edit(store, 'v2');
    await advanceTime(400);
    edit(store, 'v3');
    // 1799 ms after the first edit, 999 ms after the last
    await advanceTime(999);
    expect(stub.save).not.toHaveBeenCalled();
    await advanceTime(1);
    expect(stub.names()).toEqual(['v3']);
    expect(persistence.status).toBe('saving');
    stub.calls[0]!.resolve();
    await advanceTime(0);
    expect(persistence.status).toBe('saved');
    expect(store.getState().isDirty).toBe(false);
    await advanceTime(10_000);
    expect(stub.save).toHaveBeenCalledTimes(1);
  });

  it('a selection change is not an edit: stays saved and does not move the timer', async () => {
    const { store, persistence, stub } = setup();

    store.getState().select({ nodes: ['a'], edges: [] });
    expect(persistence.status).toBe('saved');
    await advanceTime(5000);
    expect(stub.save).not.toHaveBeenCalled();

    edit(store, 'v1');
    await advanceTime(900);
    store.getState().select({ nodes: [], edges: [] });
    await advanceTime(99);
    expect(stub.save).not.toHaveBeenCalled();
    await advanceTime(1);
    expect(stub.save).toHaveBeenCalledTimes(1);
  });

  it('a store that is already dirty at creation is written by the timer', async () => {
    const store = createEditorStore(createBaseSchema());

    edit(store, 'early');
    const stub = saveStub();
    const persistence = createPersistence({
      store,
      saveSchema: stub.save,
      saveContracts: noContracts,
      isAutosaveOn: () => true,
    });

    expect(persistence.status).toBe('dirty');
    await advanceTime(AUTOSAVE_DELAY_MS);
    expect(stub.names()).toEqual(['early']);
  });
});

describe('autosave off', () => {
  it('does not write by itself; only save() writes', async () => {
    const { store, persistence, stub } = setup(false);

    edit(store, 'v1');
    await advanceTime(60_000);
    expect(stub.save).not.toHaveBeenCalled();
    expect(persistence.status).toBe('dirty');
    expect(persistence.hasUnsavedChanges()).toBe(true);

    const done = track(persistence.save());

    expect(stub.names()).toEqual(['v1']);
    expect(persistence.status).toBe('saving');
    stub.calls[0]!.resolve();
    await advanceTime(0);
    expect(done.done).toBe(true);
    expect(persistence.status).toBe('saved');
    expect(persistence.hasUnsavedChanges()).toBe(false);
  });

  it('save() with nothing unsaved writes nothing and resolves', async () => {
    const { persistence, stub } = setup(false);

    await persistence.save();
    expect(stub.save).not.toHaveBeenCalled();
    expect(persistence.status).toBe('saved');
  });
});

describe('autosave switched at run time', () => {
  it('on -> off with the timer running: the timer fires and does not write', async () => {
    const { store, flag, persistence, stub } = setup();

    edit(store, 'v1');
    await advanceTime(500);
    flag.autosave = false;
    await advanceTime(10_000);
    expect(stub.save).not.toHaveBeenCalled();
    expect(persistence.status).toBe('dirty');
  });

  it('off -> on with the timer running: the timer writes', async () => {
    const { store, flag, stub } = setup(false);

    edit(store, 'v1');
    await advanceTime(500);
    flag.autosave = true;
    await advanceTime(499);
    expect(stub.save).not.toHaveBeenCalled();
    await advanceTime(1);
    expect(stub.names()).toEqual(['v1']);
  });

  it('on -> off -> edit -> on: the write is 1000 ms after the LAST edit, not after the first', async () => {
    const { store, flag, stub } = setup();

    edit(store, 'v1');
    await advanceTime(500);
    flag.autosave = false;
    await advanceTime(100);
    edit(store, 'v2'); // At 600
    await advanceTime(100);
    flag.autosave = true; // At 700
    await advanceTime(500); // 1200: the first edit's 1000 ms are over
    expect(stub.save).not.toHaveBeenCalled();
    await advanceTime(399); // 1599
    expect(stub.save).not.toHaveBeenCalled();
    await advanceTime(1); // 1600
    expect(stub.names()).toEqual(['v2']);
  });

  it('flush() follows the current setting: writes after autosave was turned on', async () => {
    const { store, flag, persistence, stub } = setup(false);

    edit(store, 'v1');
    await advanceTime(5000);
    flag.autosave = true;
    void persistence.flush();
    expect(stub.names()).toEqual(['v1']);
  });
});

describe('replaceSchema', () => {
  it('a loaded schema is not unsaved and the old pending write is dropped', async () => {
    const { store, persistence, stub } = setup();

    edit(store, 'v1');
    store.getState().replaceSchema({ ...createBaseSchema(), name: 'other' });
    expect(persistence.status).toBe('saved');
    await advanceTime(10_000);
    expect(stub.save).not.toHaveBeenCalled();
  });

  it('during a write: the loaded schema is not written after it', async () => {
    const { store, persistence, stub } = setup();

    edit(store, 'v1');
    await advanceTime(1000);
    store.getState().replaceSchema({ ...createBaseSchema(), name: 'other' });
    stub.calls[0]!.resolve();
    await advanceTime(10_000);
    expect(stub.names()).toEqual(['v1']);
    expect(persistence.status).toBe('saved');
    expect(persistence.hasUnsavedChanges()).toBe(false);
  });
});

describe('subscribe()', () => {
  it('reports every status change, in order, and stops after unsubscribe', async () => {
    const { store, persistence, stub } = setup();
    const seen: PersistenceStatus[] = [];
    const unsubscribe = persistence.subscribe(() => seen.push(persistence.status));

    edit(store, 'v1');
    edit(store, 'v1b'); // No change of status: no call
    await advanceTime(1000);
    stub.calls[0]!.reject(new Error('EIO'));
    await advanceTime(0);
    void persistence.save();
    stub.calls[1]!.resolve();
    await advanceTime(0);
    expect(seen).toEqual(['dirty', 'saving', 'error', 'saving', 'saved']);

    unsubscribe();
    edit(store, 'v2');
    expect(seen).toHaveLength(5);
  });
});
