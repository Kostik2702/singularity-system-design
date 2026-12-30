import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PersistableState, PersistableStore } from '@/common/types/editor/persistable-store';
import { advanceTime } from '@/storage/testing/tasks';
import { createPersistence } from './persistence';
import { createBaseSchema } from './test-support';
import { noContracts, saveStub, setup, edit } from './testing/autosave-room';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

/** A store the test drives by hand: the schema reference stays, only the revision moves. */
function handDrivenStore() {
  let state: PersistableState = {
    schema: createBaseSchema(),
    contracts: { kind: 'unloaded' },
    hasUnsavedSchema: false,
    hasUnsavedContracts: false,
    schemaEpoch: 0,
    schemaRevision: 0,
    contractsRevision: 0,
    hasUnsavedLink: false,
    hasHalfSavedLink: false,
    markSaved: () => {},
  };
  const listeners = new Set<(state: PersistableState, previous: PersistableState) => void>();
  const set = (patch: Partial<PersistableState>) => {
    const previous = state;

    state = { ...state, ...patch };

    for (const listener of [...listeners]) {
      listener(state, previous);
    }
  };

  const store: PersistableStore = {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
  };

  return { store, set };
}

describe('undo to the saved state', () => {
  it('is saved again at once, the timer writes nothing', async () => {
    const { store, persistence, stub } = setup();

    edit(store, 'v1');
    await advanceTime(1000);
    stub.calls[0]!.resolve();
    await advanceTime(0);
    expect(persistence.status).toBe('saved');

    edit(store, 'v2');
    expect(persistence.status).toBe('dirty');
    store.getState().undo();
    expect(store.getState().schema.name).toBe('v1');
    expect(persistence.status).toBe('saved');
    expect(persistence.hasUnsavedChanges()).toBe(false);
    await advanceTime(10_000);
    expect(stub.save).toHaveBeenCalledTimes(1);
  });

  it('redo after that is an edit again', async () => {
    const { store, persistence, stub } = setup();

    edit(store, 'v1');
    await advanceTime(1000);
    stub.calls[0]!.resolve();
    await advanceTime(0);
    edit(store, 'v2');
    store.getState().undo();
    store.getState().redo();
    expect(persistence.status).toBe('dirty');
    await advanceTime(1000);
    expect(stub.names()).toEqual(['v1', 'v2']);
  });

  it('undo past the saved state is unsaved, and is written', async () => {
    const { store, persistence, stub } = setup();

    edit(store, 'v1');
    await advanceTime(1000);
    stub.calls[0]!.resolve();
    await advanceTime(0);
    store.getState().undo();
    expect(store.getState().schema.name).toBe('v0');
    expect(persistence.status).toBe('dirty');
    await advanceTime(1000);
    expect(stub.names()).toEqual(['v1', 'v0']);
  });

  it('undo during a write, the timer fires meanwhile: the disk is rewritten without a new edit', async () => {
    const { store, persistence, stub } = setup();

    edit(store, 'v1');
    await advanceTime(1000);
    expect(stub.names()).toEqual(['v1']);
    store.getState().undo(); // `v0`, the store looks clean
    expect(persistence.status).toBe('saving');
    await advanceTime(1000); // The timer fires during the write: a repeat is due
    expect(stub.save).toHaveBeenCalledTimes(1);
    stub.calls[0]!.resolve();
    await advanceTime(0);
    expect(stub.names()).toEqual(['v1', 'v0']);
    expect(persistence.status).toBe('saving');
    stub.calls[1]!.resolve();
    await advanceTime(0);
    expect(persistence.status).toBe('saved');
    expect(persistence.hasUnsavedChanges()).toBe(false);
    await advanceTime(10_000);
    expect(stub.save).toHaveBeenCalledTimes(2);
  });

  it('the same with autosave turned off before the timer fires: no write, dirty', async () => {
    const { store, flag, persistence, stub } = setup();

    edit(store, 'v1');
    await advanceTime(1000);
    store.getState().undo();
    flag.autosave = false;
    await advanceTime(1000);
    stub.calls[0]!.resolve();
    await advanceTime(10_000);
    expect(stub.save).toHaveBeenCalledTimes(1);
    expect(persistence.hasUnsavedChanges()).toBe(true);
    expect(persistence.status).toBe('dirty');
  });

  it('edit and undo to the written state during a write: the end state is saved', async () => {
    const { store, persistence, stub } = setup();

    edit(store, 'v1');
    await advanceTime(1000);
    await advanceTime(1001); // Not merged into the history entry of v1
    edit(store, 'v2');
    store.getState().undo();
    expect(store.getState().schema.name).toBe('v1');
    stub.calls[0]!.resolve();
    await advanceTime(0);
    // The undo returned the revision of the written state: the disk already holds it
    expect(persistence.hasUnsavedChanges()).toBe(false);
    await advanceTime(10_000);
    // The requirement: the disk holds the document and the state is "saved"
    expect(stub.calls.at(-1)!.schema.name).toBe('v1');
    // The written document equals the current one (another reference: the undo made a new object)
    expect(stub.calls.at(-1)!.schema).toEqual(store.getState().schema);
    expect(persistence.status).toBe('saved');
    expect(persistence.hasUnsavedChanges()).toBe(false);
    // The real store tells the two equal states apart by revision: no extra write
    expect(stub.names()).toEqual(['v1']);
  });

  it('a new revision of the same schema reference restarts the quiet period', async () => {
    const { store, set } = handDrivenStore();
    const stub = saveStub();

    createPersistence({
      store,
      saveSchema: stub.save,
      saveContracts: noContracts,
      isAutosaveOn: () => true,
    });
    set({
      schema: { ...store.getState().schema, name: 'v1' },
      schemaRevision: 1,
      hasUnsavedSchema: true,
    });
    await advanceTime(600);
    // The same reference, the next revision: the quiet period starts over at 600 ms
    set({ schemaRevision: 2 });
    await advanceTime(399);
    expect(stub.save).not.toHaveBeenCalled();
    await advanceTime(600); // 999 ms after the revision: still quiet
    expect(stub.save).not.toHaveBeenCalled();
    await advanceTime(1);
    expect(stub.names()).toEqual(['v1']);
  });

  it('undo during a write to the state BEFORE the one being written: the disk is not left behind', async () => {
    const { store, persistence, stub } = setup();

    edit(store, 'v1');
    await advanceTime(1000);
    // The store is clean again (v0 is its saved state), but v1 is going to the disk
    store.getState().undo();
    expect(store.getState().isDirty).toBe(false);
    expect(store.getState().schema.name).toBe('v0');
    stub.calls[0]!.resolve();
    await advanceTime(0);
    expect(persistence.hasUnsavedChanges()).toBe(true);
    expect(persistence.status).toBe('dirty');
    await advanceTime(1000);
    expect(stub.names()).toEqual(['v1', 'v0']);
    stub.calls[1]!.resolve();
    await advanceTime(0);
    expect(persistence.status).toBe('saved');
    expect(persistence.hasUnsavedChanges()).toBe(false);
    await advanceTime(10_000);
    expect(stub.save).toHaveBeenCalledTimes(2);
  });
});
