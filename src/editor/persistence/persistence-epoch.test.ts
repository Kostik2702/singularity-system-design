import { describe, expect, it, vi } from 'vitest';
import type { PersistableState, PersistableStore } from '@/common/types/editor/persistable-store';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { blankSchema } from '@/model/fixtures';
import { createPersistence } from './persistence';

/**
 * The stale-write guard follows `schemaEpoch` and nothing else: these stores replace the schema
 * in shapes the real store never produces (history kept), so a guard that read the shape of the
 * state would decide differently.
 */
function fakeStore(initial: SchemaFile) {
  let state: PersistableState = {
    schema: initial,
    contracts: { kind: 'unloaded' },
    hasUnsavedSchema: false,
    hasUnsavedContracts: false,
    schemaEpoch: 0,
    schemaRevision: 0,
    contractsRevision: 0,
    hasUnsavedLink: false,
    hasHalfSavedLink: false,
    markSaved: () => set({ hasUnsavedSchema: false }),
  };
  const listeners = new Set<(state: PersistableState, previous: PersistableState) => void>();
  // The schema is immutable: another reference is another revision
  const set = (patch: Partial<PersistableState>) => {
    const previous = state;
    const schemaRevision =
      patch.schema === undefined ? previous.schemaRevision : previous.schemaRevision + 1;

    state = { ...state, schemaRevision, ...patch };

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

async function settleMicrotasks() {
  for (let i = 0; i < 10; i += 1) {
    await Promise.resolve();
  }
}

function noContracts() {
  return Promise.resolve();
}

function setup() {
  const first = blankSchema({ name: 'v0' });
  const { store, set } = fakeStore(first);
  let finish!: () => void;
  const save = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const persistence = createPersistence({
    store,
    saveSchema: save,
    saveContracts: noContracts,
    isAutosaveOn: () => true,
  });

  return { store, set, persistence, save, finish: () => finish() };
}

describe('persistence follows schemaEpoch', () => {
  it('a replacement (epoch grew) during a write: the loaded schema is not unsaved, whatever the shape', async () => {
    const { set, persistence, finish } = setup();

    set({ schema: blankSchema({ name: 'v1' }), hasUnsavedSchema: true });
    const done = persistence.save();

    // The replacement keeps "history" in this fake: not the shape the real store produces
    set({ schema: blankSchema({ name: 'loaded' }), hasUnsavedSchema: false, schemaEpoch: 1 });
    finish();
    await done;

    expect(persistence.hasUnsavedChanges()).toBe(false);
    expect(persistence.status).toBe('saved');
  });

  it('the same state without an epoch change: the disk is stale and the document stays unsaved', async () => {
    const { set, persistence, finish } = setup();

    set({ schema: blankSchema({ name: 'v1' }), hasUnsavedSchema: true });
    const done = persistence.save();

    set({ schema: blankSchema({ name: 'v2' }), hasUnsavedSchema: false });
    finish();
    // The loop of `save` has started the repeat write for the stale disk
    await settleMicrotasks();
    expect(persistence.hasUnsavedChanges()).toBe(true);
    finish();
    await done;
  });

  it('a replacement while idle clears a stale disk state', async () => {
    const { set, persistence, finish } = setup();

    set({ schema: blankSchema({ name: 'v1' }), hasUnsavedSchema: true });
    const done = persistence.save();

    set({ schema: blankSchema({ name: 'v2' }), hasUnsavedSchema: false });
    finish();
    await settleMicrotasks();
    expect(persistence.hasUnsavedChanges()).toBe(true);

    set({ schema: blankSchema({ name: 'loaded' }), hasUnsavedSchema: false, schemaEpoch: 1 });
    expect(persistence.hasUnsavedChanges()).toBe(false);
    finish();
    await done;
    expect(persistence.status).toBe('saved');
  });
});
