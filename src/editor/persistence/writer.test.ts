import { describe, expect, it, vi } from 'vitest';
import type { SchemaFile } from '../../model';
import { blankSchema } from '../../model/fixtures';
import { createEditorStore } from '../core/store';
import type { PersistableStore } from './persistable-store';
import { createWriter } from './writer';

// the editor store has no contracts document loaded here: this part is never written
const noContracts = () => Promise.resolve();

const base = (): SchemaFile =>
  blankSchema({
    name: 'v0',
    nodes: [{ id: 'a', type: 'client', name: 'A' }],
    layout: { nodes: { a: { x: 1, y: 2 } }, edges: {} },
  });

function setup(save: (schema: SchemaFile) => Promise<unknown> = () => Promise.resolve()) {
  const store = createEditorStore(base());
  const saveSpy = vi.fn(save);
  const writer = createWriter({ store, saveSchema: saveSpy, saveContracts: noContracts });
  const afterWrite = vi.fn();
  return { store, writer, saveSpy, afterWrite };
}

const rename = (store: ReturnType<typeof setup>['store'], name: string) =>
  store.getState().dispatch({ type: 'renameSchema', name });

describe('writer', () => {
  it('writes the current schema, marks the store clean and reports success', async () => {
    const { store, writer, saveSpy, afterWrite } = setup();
    rename(store, 'v1');
    const schema = store.getState().schema;

    expect(writer.inFlight).toBeNull();
    writer.start(afterWrite);
    expect(writer.inFlight).not.toBeNull();
    expect(saveSpy).toHaveBeenCalledWith(schema);
    await expect(writer.inFlight).resolves.toBe(true);

    expect(afterWrite).toHaveBeenCalledWith(true);
    expect(writer.inFlight).toBeNull();
    expect(writer.lastError).toBeNull();
    expect(writer.diskStale).toBe(false);
    expect(store.getState().isDirty).toBe(false);
  });

  it('records a failed write and leaves the store dirty', async () => {
    const { store, writer, afterWrite } = setup(() => Promise.reject(new Error('disk full')));
    rename(store, 'v1');

    writer.start(afterWrite);
    await expect(writer.inFlight).resolves.toBe(false);

    expect(afterWrite).toHaveBeenCalledWith(false);
    expect(writer.lastError?.message).toBe('disk full');
    expect(store.getState().isDirty).toBe(true);
  });

  it('wraps a non-Error rejection and a synchronous throw of save', async () => {
    const first = setup(() => Promise.reject('plain'));
    first.writer.start(first.afterWrite);
    await first.writer.inFlight;
    expect(first.writer.lastError).toBeInstanceOf(Error);
    expect(first.writer.lastError?.message).toBe('plain');

    const second = setup(() => {
      throw new Error('sync');
    });
    second.writer.start(second.afterWrite);
    await expect(second.writer.inFlight).resolves.toBe(false);
    expect(second.writer.lastError?.message).toBe('sync');
  });

  it('clears the error after a later successful write', async () => {
    let fail = true;
    const { store, writer, afterWrite } = setup(() =>
      fail ? Promise.reject(new Error('x')) : Promise.resolve(),
    );
    rename(store, 'v1');
    writer.start(afterWrite);
    await writer.inFlight;
    expect(writer.lastError).not.toBeNull();

    fail = false;
    writer.start(afterWrite);
    await writer.inFlight;
    expect(writer.lastError).toBeNull();
  });

  it('an edit during the write: no markSaved, the disk is stale', async () => {
    let finish!: () => void;
    const { store, writer, afterWrite } = setup(
      () => new Promise<void>((resolve) => (finish = resolve)),
    );
    rename(store, 'v1');
    writer.start(afterWrite);
    rename(store, 'v2');
    finish();
    await writer.inFlight;

    expect(writer.diskStale).toBe(true);
    expect(store.getState().isDirty).toBe(true);
  });

  it('an undo to the state before the written one leaves the disk stale although the store is clean', async () => {
    let finish!: () => void;
    const { store, writer, afterWrite } = setup(
      () => new Promise<void>((resolve) => (finish = resolve)),
    );
    rename(store, 'v1');
    writer.start(afterWrite);
    store.getState().undo();
    expect(store.getState().isDirty).toBe(false);
    finish();
    await writer.inFlight;

    expect(writer.diskStale).toBe(true);
  });

  it('a replaced schema during the write: the old write does not make the loaded one unsaved', async () => {
    let finish!: () => void;
    const { store, writer, afterWrite } = setup(
      () => new Promise<void>((resolve) => (finish = resolve)),
    );
    rename(store, 'v1');
    writer.start(afterWrite);
    store.getState().replaceSchema(blankSchema({ name: 'loaded' }));
    finish();
    await writer.inFlight;

    expect(writer.diskStale).toBe(false);
    expect(store.getState().isDirty).toBe(false);
  });

  it('forgetStale and clearError reset the recorded state', async () => {
    const { store, writer, afterWrite } = setup(() => Promise.reject(new Error('x')));
    rename(store, 'v1');
    writer.start(afterWrite);
    await writer.inFlight;
    writer.clearError();
    expect(writer.lastError).toBeNull();

    let finish!: () => void;
    const stale = setup(() => new Promise<void>((resolve) => (finish = resolve)));
    rename(stale.store, 'v1');
    stale.writer.start(stale.afterWrite);
    rename(stale.store, 'v2');
    finish();
    await stale.writer.inFlight;
    expect(stale.writer.diskStale).toBe(true);
    stale.writer.forgetStale();
    expect(stale.writer.diskStale).toBe(false);
  });

  it('linkedUnsaved over contracts that are not loaded: the schema is written (nothing of the contracts is a part)', async () => {
    const { store, saveSpy, afterWrite } = setup();
    rename(store, 'v1');
    const saveContracts = vi.fn(noContracts);
    const linked: PersistableStore = {
      getState: () => ({ ...store.getState(), linkedUnsaved: true }),
      subscribe: store.subscribe,
    };
    const writer = createWriter({ store: linked, saveSchema: saveSpy, saveContracts });

    writer.start(afterWrite);
    await expect(writer.inFlight).resolves.toBe(true);

    expect(saveSpy).toHaveBeenCalledTimes(1);
    expect(saveContracts).not.toHaveBeenCalled();
    expect(store.getState().isDirty).toBe(false);
  });
});
