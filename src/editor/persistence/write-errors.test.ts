import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEditorStore } from '@/editor/core/store';
import { advanceTime } from '@/storage/testing/tasks';
import { createPersistence } from './persistence';
import { createBaseSchema } from './test-support';
import { noContracts, setup, edit, track } from './testing/autosave-room';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('write errors', () => {
  it('error status, lastError set, the editor data untouched, the edits not counted as saved', async () => {
    const { store, persistence, stub } = setup();

    edit(store, 'v1');
    const schemaBefore = store.getState().schema;

    await advanceTime(1000);
    stub.calls[0]!.reject(new Error('EACCES'));
    await advanceTime(0);
    expect(persistence.status).toBe('error');
    expect(persistence.lastError).toBeInstanceOf(Error);
    expect(persistence.lastError?.message).toBe('EACCES');
    expect(store.getState().schema).toBe(schemaBefore);
    expect(store.getState().isDirty).toBe(true);
    expect(persistence.hasUnsavedChanges()).toBe(true);
  });

  it('a repeated save() succeeds and clears the error', async () => {
    const { store, persistence, stub } = setup();

    edit(store, 'v1');
    await advanceTime(1000);
    stub.calls[0]!.reject(new Error('EACCES'));
    await advanceTime(0);

    const done = track(persistence.save());

    expect(persistence.status).toBe('saving');
    expect(stub.names()).toEqual(['v1', 'v1']);
    stub.calls[1]!.resolve();
    await advanceTime(0);
    expect(done.done).toBe(true);
    expect(persistence.status).toBe('saved');
    expect(persistence.lastError).toBeNull();
    expect(store.getState().isDirty).toBe(false);
  });

  it('the next edit retries (autosave on); the status stays error until that write starts', async () => {
    const { store, persistence, stub } = setup();

    edit(store, 'v1');
    await advanceTime(1000);
    stub.calls[0]!.reject(new Error('EACCES'));
    await advanceTime(0);
    await advanceTime(60_000);
    expect(stub.save).toHaveBeenCalledTimes(1);

    edit(store, 'v2');
    expect(persistence.status).toBe('error');
    await advanceTime(1000);
    expect(stub.names()).toEqual(['v1', 'v2']);
    expect(persistence.status).toBe('saving');
    stub.calls[1]!.resolve();
    await advanceTime(0);
    expect(persistence.status).toBe('saved');
  });

  it('a failed retry stays an error with the new error', async () => {
    const { store, persistence, stub } = setup();

    edit(store, 'v1');
    await advanceTime(1000);
    stub.calls[0]!.reject(new Error('first'));
    await advanceTime(0);
    void persistence.save();
    stub.calls[1]!.reject(new Error('second'));
    await advanceTime(0);
    expect(persistence.status).toBe('error');
    expect(persistence.lastError?.message).toBe('second');
  });

  it('a non-Error rejection becomes an Error; a synchronous throw does not hang the state', async () => {
    const store = createEditorStore(createBaseSchema());
    const save = vi.fn((): Promise<void> => {
      throw 'plain string';
    });
    const persistence = createPersistence({
      store,
      saveSchema: save,
      saveContracts: noContracts,
      isAutosaveOn: () => false,
    });

    edit(store, 'v1');
    await persistence.save();
    expect(persistence.status).toBe('error');
    expect(persistence.lastError?.message).toBe('plain string');
    expect(persistence.hasUnsavedChanges()).toBe(true);
    // Not stuck in "saving": a new attempt really calls save again
    await persistence.save();
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('undo back to the saved state after an error: nothing is unsaved, the error is dropped', async () => {
    const { store, persistence, stub } = setup();

    edit(store, 'v1');
    await advanceTime(1000);
    stub.calls[0]!.reject(new Error('EACCES'));
    await advanceTime(0);
    expect(persistence.status).toBe('error');
    store.getState().undo();
    expect(persistence.status).toBe('saved');
    expect(persistence.lastError).toBeNull();
  });
});
