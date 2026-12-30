import { describe, expect, it, vi } from 'vitest';
import type { PersistableStore } from '@/common/types/editor/persistable-store';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { blankSchema } from '@/model/fixtures';
import { createEditorStore } from '@/editor/core/store';
import { createWriter } from './writer';
import { WriteFailure } from './fixtures-failure';

// the editor store has no contracts document loaded here: this part is never written
function noContracts() {
  return Promise.resolve();
}

function base(): SchemaFile {
  return blankSchema({
    name: 'v0',
    nodes: [{ id: 'a', type: 'client', name: 'A' }],
    layout: { nodes: { a: { x: 1, y: 2 } }, edges: {} },
  });
}

function setup(save: (schema: SchemaFile) => Promise<unknown> = () => Promise.resolve()) {
  const store = createEditorStore(base());
  const saveSpy = vi.fn(save);
  const writer = createWriter({ store, saveSchema: saveSpy, saveContracts: noContracts });
  const afterWrite = vi.fn();

  return { store, writer, saveSpy, afterWrite };
}

function rename(store: ReturnType<typeof setup>['store'], name: string) {
  return store.getState().dispatch({ type: 'renameSchema', name });
}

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
    expect(writer.isDiskStale).toBe(false);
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
    let shouldFail = true;
    const { store, writer, afterWrite } = setup(() =>
      shouldFail ? Promise.reject(new Error('x')) : Promise.resolve(),
    );

    rename(store, 'v1');
    writer.start(afterWrite);
    await writer.inFlight;
    expect(writer.lastError).not.toBeNull();

    shouldFail = false;
    writer.start(afterWrite);
    await writer.inFlight;
    expect(writer.lastError).toBeNull();
  });

  it('an edit during the write: no markSaved, the disk is stale', async () => {
    let finish!: () => void;
    const { store, writer, afterWrite } = setup(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );

    rename(store, 'v1');
    writer.start(afterWrite);
    rename(store, 'v2');
    finish();
    await writer.inFlight;

    expect(writer.isDiskStale).toBe(true);
    expect(store.getState().isDirty).toBe(true);
  });

  it('an undo to the state before the written one leaves the disk stale although the store is clean', async () => {
    let finish!: () => void;
    const { store, writer, afterWrite } = setup(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );

    rename(store, 'v1');
    writer.start(afterWrite);
    store.getState().undo();
    expect(store.getState().isDirty).toBe(false);
    finish();
    await writer.inFlight;

    expect(writer.isDiskStale).toBe(true);
  });

  it('a replaced schema during the write: the old write does not make the loaded one unsaved', async () => {
    let finish!: () => void;
    const { store, writer, afterWrite } = setup(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );

    rename(store, 'v1');
    writer.start(afterWrite);
    store.getState().replaceSchema(blankSchema({ name: 'loaded' }));
    finish();
    await writer.inFlight;

    expect(writer.isDiskStale).toBe(false);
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
    const stale = setup(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );

    rename(stale.store, 'v1');
    stale.writer.start(stale.afterWrite);
    rename(stale.store, 'v2');
    finish();
    await stale.writer.inFlight;
    expect(stale.writer.isDiskStale).toBe(true);
    stale.writer.forgetStale();
    expect(stale.writer.isDiskStale).toBe(false);
  });

  it('linkedUnsaved over contracts that are not loaded: the schema is written (nothing of the contracts is a part)', async () => {
    const { store, saveSpy, afterWrite } = setup();

    rename(store, 'v1');
    const saveContracts = vi.fn(noContracts);
    const linked: PersistableStore = {
      getState: () => ({ ...store.getState(), hasUnsavedLink: true }),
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

// `saveSchema` rejected after the schema file was written: only the stamp in `project.json` failed
function stampFailed() {
  return new WriteFailure('stamp', { isSchemaWritten: true });
}

describe('writer: the schema file is written and the save rejects (SSD-828)', () => {
  it('the part stays unsaved through an undo, and the next cycle writes it', async () => {
    let shouldFail = true;
    const { store, writer, saveSpy, afterWrite } = setup(() =>
      shouldFail ? Promise.reject(stampFailed()) : Promise.resolve(),
    );

    rename(store, 'v1');
    writer.start(afterWrite);
    await expect(writer.inFlight).resolves.toBe(false);
    store.getState().undo();

    // the disk holds 'v1' and the editor 'v0': this must not look saved
    expect(store.getState().hasUnsavedSchema).toBe(true);
    expect(writer.hasUnsavedChanges).toBe(true);

    shouldFail = false;
    writer.start(afterWrite);
    await expect(writer.inFlight).resolves.toBe(true);
    expect(saveSpy.mock.calls.at(-1)?.[0].name).toBe('v0');
    expect(writer.hasUnsavedChanges).toBe(false);
  });

  it('a rejection without the flag: the undo makes the part clean again', async () => {
    const { store, writer, afterWrite } = setup(() =>
      Promise.reject(new WriteFailure('file', { isSchemaWritten: false })),
    );

    rename(store, 'v1');
    writer.start(afterWrite);
    await writer.inFlight;
    store.getState().undo();

    expect(store.getState().hasUnsavedSchema).toBe(false);
    expect(writer.hasUnsavedChanges).toBe(false);
  });

  it('the recorded steps are those applied when the write began', async () => {
    let reject!: (error: Error) => void;
    const store = createEditorStore(base());
    let applied: ReadonlySet<number> = new Set([1]);
    const markLinkedWritten = vi.fn();
    const linked: PersistableStore = {
      getState: () => ({ ...store.getState(), linkedMark: () => applied, markLinkedWritten }),
      subscribe: store.subscribe,
    };
    const writer = createWriter({
      store: linked,
      saveSchema: () =>
        new Promise<void>((_, no) => {
          reject = no;
        }),
      saveContracts: noContracts,
    });

    rename(store, 'v1');
    writer.start(() => {});
    applied = new Set([2]);
    reject(stampFailed());
    await writer.inFlight;

    expect(markLinkedWritten.mock.calls).toEqual([['schema', new Set([1]), true]]);
  });

  it('a schema replaced during the write is not made unsaved', async () => {
    let reject!: (error: Error) => void;
    const { store, writer, afterWrite } = setup(
      () =>
        new Promise<void>((_, no) => {
          reject = no;
        }),
    );

    rename(store, 'v1');
    writer.start(afterWrite);
    store.getState().replaceSchema(blankSchema({ name: 'loaded' }));
    reject(stampFailed());
    await writer.inFlight;

    expect(store.getState().hasUnsavedSchema).toBe(false);
    expect(writer.hasUnsavedChanges).toBe(false);
  });

  const fileMoved = () => Object.assign(stampFailed(), { hasSchemaMoved: true });

  it('project.json names another file: the reversal steps are not recorded as written', async () => {
    const store = createEditorStore(base());
    const markLinkedWritten = vi.fn();
    const linked: PersistableStore = {
      getState: () => ({ ...store.getState(), linkedMark: () => new Set([1]), markLinkedWritten }),
      subscribe: store.subscribe,
    };
    const writer = createWriter({
      store: linked,
      saveSchema: () => Promise.reject(fileMoved()),
      saveContracts: noContracts,
    });

    rename(store, 'v1');
    writer.start(() => {});
    await writer.inFlight;

    expect(markLinkedWritten).not.toHaveBeenCalled();
  });

  it('project.json names another file: the part stays unsaved through an undo', async () => {
    let shouldFail = true;
    const { store, writer, saveSpy, afterWrite } = setup(() =>
      shouldFail ? Promise.reject(fileMoved()) : Promise.resolve(),
    );

    rename(store, 'v1');
    writer.start(afterWrite);
    await expect(writer.inFlight).resolves.toBe(false);
    store.getState().undo();

    expect(writer.hasUnsavedChanges).toBe(true);
    expect(writer.isDiskStale).toBe(true);

    shouldFail = false;
    writer.start(afterWrite);
    await expect(writer.inFlight).resolves.toBe(true);
    expect(saveSpy.mock.calls.at(-1)?.[0].name).toBe('v0');
    expect(writer.hasUnsavedChanges).toBe(false);
  });

  it('project.json names another file, the schema was replaced during the write: not unsaved', async () => {
    let reject!: (error: Error) => void;
    const { store, writer, afterWrite } = setup(
      () =>
        new Promise<void>((_, no) => {
          reject = no;
        }),
    );

    rename(store, 'v1');
    writer.start(afterWrite);
    store.getState().replaceSchema(blankSchema({ name: 'loaded' }));
    reject(fileMoved());
    await writer.inFlight;

    expect(writer.isDiskStale).toBe(false);
    expect(writer.hasUnsavedChanges).toBe(false);
  });
});
