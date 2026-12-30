import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { blankSchema } from '@/model/fixtures';
import { createEditorStore } from '@/editor/core/store';
import { advanceTime } from '@/storage/testing/tasks';
import { createPersistence } from './persistence';

/**
 * Races of a replaced schema (`replaceSchema`, the only place `schemaEpoch` grows) against a
 * running write, with the real store: the guard must hold also after `close()` has dropped the
 * store subscription, and an edit made in the loaded schema must still be written.
 */

function noContracts() {
  return Promise.resolve();
}

function base(): SchemaFile {
  return blankSchema({ name: 'v0' });
}

interface WriteCall {
  schema: SchemaFile;
  resolve(): void;
  reject(error: unknown): void;
}

function saveStub() {
  const calls: WriteCall[] = [];
  const save = vi.fn(
    (schema: SchemaFile) =>
      new Promise<void>((resolve, reject) => {
        calls.push({ schema, resolve, reject });
      }),
  );

  return { save, calls, names: () => calls.map((call) => call.schema.name) };
}

function setup() {
  const store = createEditorStore(base());
  const stub = saveStub();
  const persistence = createPersistence({
    store,
    saveSchema: stub.save,
    saveContracts: noContracts,
    isAutosaveOn: () => true,
  });

  return { store, stub, persistence };
}

function edit(store: EditorStore, name: string) {
  expect(store.getState().dispatch({ type: 'renameSchema', name })).toEqual({ ok: true });
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('a replaced schema against a running write', () => {
  it('close() with a write running, the schema is replaced: the final flush does not write the loaded schema', async () => {
    const { store, stub, persistence } = setup();

    edit(store, 'v1');
    await advanceTime(1000); // write v1 started
    expect(stub.names()).toEqual(['v1']);
    const closing = persistence.close();

    // the subscription is gone now: only the epoch in the store tells the writer about the replacement
    store.getState().replaceSchema({ ...base(), name: 'loaded' });
    stub.calls[0]!.resolve();
    await advanceTime(0);
    // the old write ended; a second write would be the loaded schema going through the closed session
    expect(stub.names()).toEqual(['v1']);
    const result = await closing;

    await advanceTime(10_000);

    expect(result).toEqual({ ok: true });
    expect(stub.names()).toEqual(['v1']);
    expect(persistence.hasUnsavedChanges()).toBe(false);
    expect(persistence.status).toBe('saved');
  });

  it('control: close() with a write running and an edit instead of a replacement writes the edit after it', async () => {
    const { store, stub, persistence } = setup();

    edit(store, 'v1');
    await advanceTime(1000);
    const closing = persistence.close();

    edit(store, 'v2');
    stub.calls[0]!.resolve();
    await advanceTime(0);
    expect(stub.names()).toEqual(['v1', 'v2']);
    stub.calls[1]!.resolve();
    expect(await closing).toEqual({ ok: true });
    expect(persistence.hasUnsavedChanges()).toBe(false);
  });

  it('an edit in the loaded schema while the old write runs: the old write does not mark it saved, the edit is written', async () => {
    const { store, stub, persistence } = setup();

    edit(store, 'v1');
    await advanceTime(1000);
    store.getState().replaceSchema({ ...base(), name: 'loaded' });
    edit(store, 'loaded-edited');
    stub.calls[0]!.resolve();
    await advanceTime(0);
    expect(persistence.hasUnsavedChanges()).toBe(true);
    expect(persistence.status).toBe('dirty');
    await advanceTime(1000);
    expect(stub.names()).toEqual(['v1', 'loaded-edited']);
    stub.calls[1]!.resolve();
    await advanceTime(10_000);
    expect(stub.names()).toEqual(['v1', 'loaded-edited']);
    expect(persistence.status).toBe('saved');
  });

  it('the disk is stale after an undo during a write; a replacement while idle makes the loaded schema saved, nothing is rewritten', async () => {
    const { store, stub, persistence } = setup();

    edit(store, 'v1');
    await advanceTime(1000);
    store.getState().undo(); // the store is clean again (v0), v1 goes to the disk
    stub.calls[0]!.resolve();
    await advanceTime(0);
    expect(persistence.status).toBe('dirty'); // the disk holds v1, the document is v0
    store.getState().replaceSchema({ ...base(), name: 'loaded' });
    expect(persistence.hasUnsavedChanges()).toBe(false);
    expect(persistence.status).toBe('saved');
    await advanceTime(10_000);
    expect(stub.names()).toEqual(['v1']);
  });
});
