import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PersistableState, PersistableStore } from '@/common/types/editor/persistable-store';
import type { PersistenceStatus } from '@/common/types/editor/persistence-status';
import type { EditorStore } from '@/common/types/editor/store';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { blankSchema } from '@/model/fixtures';
import { createEditorStore } from '@/editor/core/store';
import { AUTOSAVE_DELAY_MS, createPersistence } from './persistence';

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

interface WriteCall {
  schema: SchemaFile;
  resolve(): void;
  reject(error: unknown): void;
}

/** A `save` the test finishes by hand, so that "while a write is running" can be observed. */
function saveStub() {
  const calls: WriteCall[] = [];
  let active = 0;
  let maxActive = 0;
  const save = vi.fn(
    (schema: SchemaFile) =>
      new Promise<void>((resolve, reject) => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        calls.push({
          schema,
          resolve: () => {
            active -= 1;
            resolve();
          },
          reject: (error) => {
            active -= 1;
            reject(error);
          },
        });
      }),
  );

  return {
    save,
    calls,
    names: () => calls.map((call) => call.schema.name),
    maxActive: () => maxActive,
  };
}

function setup(autosave = true) {
  const store = createEditorStore(base());
  const flag = { autosave };
  const stub = saveStub();
  const persistence = createPersistence({
    store,
    saveSchema: stub.save,
    saveContracts: noContracts,
    isAutosaveOn: () => flag.autosave,
  });

  return { store, flag, stub, p: persistence };
}

function edit(store: EditorStore, name: string) {
  expect(store.getState().dispatch({ type: 'renameSchema', name })).toEqual({ ok: true });
}

function tick(ms: number) {
  return vi.advanceTimersByTimeAsync(ms);
}

/** Resolves a promise-returning call into a flag the test can read without awaiting. */
function track(promise: Promise<void>) {
  const state = { done: false };

  void promise.then(() => {
    state.done = true;
  });

  return state;
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('autosave on', () => {
  it('starts saved, with no error and nothing unsaved', () => {
    const { p, stub } = setup();

    expect(p.status).toBe('saved');
    expect(p.lastError).toBeNull();
    expect(p.hasUnsavedChanges()).toBe(false);
    expect(stub.save).not.toHaveBeenCalled();
  });

  it('writes once, 1000 ms after the LAST edit of a series', async () => {
    const { store, p, stub } = setup();

    edit(store, 'v1');
    expect(p.status).toBe('dirty');
    await tick(400);
    edit(store, 'v2');
    await tick(400);
    edit(store, 'v3');
    // 1799 ms after the first edit, 999 ms after the last
    await tick(999);
    expect(stub.save).not.toHaveBeenCalled();
    await tick(1);
    expect(stub.names()).toEqual(['v3']);
    expect(p.status).toBe('saving');
    stub.calls[0]!.resolve();
    await tick(0);
    expect(p.status).toBe('saved');
    expect(store.getState().isDirty).toBe(false);
    await tick(10_000);
    expect(stub.save).toHaveBeenCalledTimes(1);
  });

  it('a selection change is not an edit: stays saved and does not move the timer', async () => {
    const { store, p, stub } = setup();

    store.getState().select({ nodes: ['a'], edges: [] });
    expect(p.status).toBe('saved');
    await tick(5000);
    expect(stub.save).not.toHaveBeenCalled();

    edit(store, 'v1');
    await tick(900);
    store.getState().select({ nodes: [], edges: [] });
    await tick(99);
    expect(stub.save).not.toHaveBeenCalled();
    await tick(1);
    expect(stub.save).toHaveBeenCalledTimes(1);
  });

  it('a store that is already dirty at creation is written by the timer', async () => {
    const store = createEditorStore(base());

    edit(store, 'early');
    const stub = saveStub();
    const persistence = createPersistence({
      store,
      saveSchema: stub.save,
      saveContracts: noContracts,
      isAutosaveOn: () => true,
    });

    expect(persistence.status).toBe('dirty');
    await tick(AUTOSAVE_DELAY_MS);
    expect(stub.names()).toEqual(['early']);
  });
});

describe('autosave off', () => {
  it('does not write by itself; only save() writes', async () => {
    const { store, p, stub } = setup(false);

    edit(store, 'v1');
    await tick(60_000);
    expect(stub.save).not.toHaveBeenCalled();
    expect(p.status).toBe('dirty');
    expect(p.hasUnsavedChanges()).toBe(true);

    const done = track(p.save());

    expect(stub.names()).toEqual(['v1']);
    expect(p.status).toBe('saving');
    stub.calls[0]!.resolve();
    await tick(0);
    expect(done.done).toBe(true);
    expect(p.status).toBe('saved');
    expect(p.hasUnsavedChanges()).toBe(false);
  });

  it('save() with nothing unsaved writes nothing and resolves', async () => {
    const { p, stub } = setup(false);

    await p.save();
    expect(stub.save).not.toHaveBeenCalled();
    expect(p.status).toBe('saved');
  });
});

describe('an edit during a write', () => {
  it('causes exactly one repeated write, with the latest state, after the first one finishes', async () => {
    const { store, p, stub } = setup();

    edit(store, 'v1');
    await tick(1000);
    expect(stub.names()).toEqual(['v1']);

    // the write is running; a series of edits
    await tick(100);
    edit(store, 'v2');
    await tick(100);
    edit(store, 'v3');
    expect(p.status).toBe('saving');
    await tick(5000);
    // the timer fired during the write, but a second write must not start next to the first
    expect(stub.save).toHaveBeenCalledTimes(1);

    stub.calls[0]!.resolve();
    await tick(0);
    expect(stub.names()).toEqual(['v1', 'v3']);
    expect(p.status).toBe('saving');
    // the first write was not enough to call the store saved
    expect(store.getState().isDirty).toBe(true);

    stub.calls[1]!.resolve();
    await tick(0);
    expect(p.status).toBe('saved');
    expect(store.getState().isDirty).toBe(false);
    await tick(10_000);
    expect(stub.save).toHaveBeenCalledTimes(2);
    expect(stub.maxActive()).toBe(1);
  });

  it('if the write ends before the timer, the repeat waits for the timer (1000 ms after the last edit)', async () => {
    const { store, stub } = setup();

    edit(store, 'v1');
    await tick(1000);
    await tick(100);
    edit(store, 'v2'); // at 1100; the timer is due at 2100
    await tick(100);
    stub.calls[0]!.resolve(); // at 1200
    await tick(800);
    expect(stub.save).toHaveBeenCalledTimes(1); // 2000
    await tick(100); // 2100
    expect(stub.names()).toEqual(['v1', 'v2']);
  });

  it('then fails: error status, the edit is kept, the timer of that edit retries it', async () => {
    const { store, p, stub } = setup();

    edit(store, 'v1');
    await tick(1000);
    await tick(100);
    edit(store, 'v2'); // timer due at 2100
    stub.calls[0]!.reject(new Error('disk full')); // at 1100
    await tick(0);
    expect(p.status).toBe('error');
    expect(p.lastError?.message).toBe('disk full');
    expect(p.hasUnsavedChanges()).toBe(true);
    expect(store.getState().schema.name).toBe('v2');

    await tick(1000);
    expect(stub.names()).toEqual(['v1', 'v2']);
    stub.calls[1]!.resolve();
    await tick(0);
    expect(p.status).toBe('saved');
    expect(p.lastError).toBeNull();
  });

  it('then fails after the timer already fired: no automatic retry; save() writes the latest', async () => {
    const { store, p, stub } = setup();

    edit(store, 'v1');
    await tick(1000);
    await tick(100);
    edit(store, 'v2');
    await tick(2000); // the timer fired during the write
    stub.calls[0]!.reject(new Error('disk full'));
    await tick(0);
    expect(p.status).toBe('error');
    await tick(60_000);
    expect(stub.save).toHaveBeenCalledTimes(1);

    const done = track(p.save());

    expect(stub.names()).toEqual(['v1', 'v2']);
    stub.calls[1]!.resolve();
    await tick(0);
    expect(done.done).toBe(true);
    expect(p.status).toBe('saved');
  });

  it('with autosave off, a failed write is not retried by itself; the edit stays unsaved', async () => {
    const { store, p, stub } = setup(false);

    edit(store, 'v1');
    void p.save();
    await tick(0);
    edit(store, 'v2');
    await tick(0);
    // save() chases the edit made after it was called, so end it with the failure of the first write
    stub.calls[0]!.reject(new Error('EIO'));
    await tick(60_000);
    expect(stub.save).toHaveBeenCalledTimes(1);
    expect(p.status).toBe('error');
    expect(p.hasUnsavedChanges()).toBe(true);
  });

  // Pins the CURRENT behaviour with autosave off (what it should be is an open question to the owner).
  it('with autosave off, a successful save() catches up an edit made during the write, and only save() does', async () => {
    const { store, p, stub } = setup(false);

    edit(store, 'v1');
    const done = track(p.save());

    await tick(0);
    edit(store, 'v2');
    await tick(10_000); // the timer does not write with autosave off
    expect(stub.save).toHaveBeenCalledTimes(1);
    stub.calls[0]!.resolve();
    await tick(0);
    expect(stub.names()).toEqual(['v1', 'v2']);
    expect(done.done).toBe(false);
    stub.calls[1]!.resolve();
    await tick(0);
    expect(done.done).toBe(true);
    expect(stub.calls[1]!.schema.name).toBe('v2');
    expect(p.status).toBe('saved');
    expect(p.hasUnsavedChanges()).toBe(false);
    await tick(60_000);
    expect(stub.save).toHaveBeenCalledTimes(2);
  });

  it('the setting is switched off after the timer fired during the write: no repeat, the edit stays unsaved', async () => {
    const { store, flag, p, stub } = setup();

    edit(store, 'v1');
    await tick(1000);
    await tick(100);
    edit(store, 'v2');
    await tick(1000); // the timer fires while the write runs, with autosave still on: a repeat is armed
    expect(stub.save).toHaveBeenCalledTimes(1);
    flag.autosave = false;
    stub.calls[0]!.resolve();
    await tick(60_000);
    expect(stub.save).toHaveBeenCalledTimes(1);
    expect(p.hasUnsavedChanges()).toBe(true);
    expect(p.status).toBe('dirty');
  });
});

describe('write errors', () => {
  it('error status, lastError set, the editor data untouched, the edits not counted as saved', async () => {
    const { store, p, stub } = setup();

    edit(store, 'v1');
    const schemaBefore = store.getState().schema;

    await tick(1000);
    stub.calls[0]!.reject(new Error('EACCES'));
    await tick(0);
    expect(p.status).toBe('error');
    expect(p.lastError).toBeInstanceOf(Error);
    expect(p.lastError?.message).toBe('EACCES');
    expect(store.getState().schema).toBe(schemaBefore);
    expect(store.getState().isDirty).toBe(true);
    expect(p.hasUnsavedChanges()).toBe(true);
  });

  it('a repeated save() succeeds and clears the error', async () => {
    const { store, p, stub } = setup();

    edit(store, 'v1');
    await tick(1000);
    stub.calls[0]!.reject(new Error('EACCES'));
    await tick(0);

    const done = track(p.save());

    expect(p.status).toBe('saving');
    expect(stub.names()).toEqual(['v1', 'v1']);
    stub.calls[1]!.resolve();
    await tick(0);
    expect(done.done).toBe(true);
    expect(p.status).toBe('saved');
    expect(p.lastError).toBeNull();
    expect(store.getState().isDirty).toBe(false);
  });

  it('the next edit retries (autosave on); the status stays error until that write starts', async () => {
    const { store, p, stub } = setup();

    edit(store, 'v1');
    await tick(1000);
    stub.calls[0]!.reject(new Error('EACCES'));
    await tick(0);
    await tick(60_000);
    expect(stub.save).toHaveBeenCalledTimes(1);

    edit(store, 'v2');
    expect(p.status).toBe('error');
    await tick(1000);
    expect(stub.names()).toEqual(['v1', 'v2']);
    expect(p.status).toBe('saving');
    stub.calls[1]!.resolve();
    await tick(0);
    expect(p.status).toBe('saved');
  });

  it('a failed retry stays an error with the new error', async () => {
    const { store, p, stub } = setup();

    edit(store, 'v1');
    await tick(1000);
    stub.calls[0]!.reject(new Error('first'));
    await tick(0);
    void p.save();
    stub.calls[1]!.reject(new Error('second'));
    await tick(0);
    expect(p.status).toBe('error');
    expect(p.lastError?.message).toBe('second');
  });

  it('a non-Error rejection becomes an Error; a synchronous throw does not hang the state', async () => {
    const store = createEditorStore(base());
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
    // not stuck in "saving": a new attempt really calls save again
    await persistence.save();
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('undo back to the saved state after an error: nothing is unsaved, the error is dropped', async () => {
    const { store, p, stub } = setup();

    edit(store, 'v1');
    await tick(1000);
    stub.calls[0]!.reject(new Error('EACCES'));
    await tick(0);
    expect(p.status).toBe('error');
    store.getState().undo();
    expect(p.status).toBe('saved');
    expect(p.lastError).toBeNull();
  });
});

describe('save() while a write is running', () => {
  it('without new edits: no second write, resolves when the running one ends', async () => {
    const { store, p, stub } = setup(false);

    edit(store, 'v1');
    void p.save();
    const second = track(p.save());

    await tick(0);
    expect(stub.save).toHaveBeenCalledTimes(1);
    expect(second.done).toBe(false);
    stub.calls[0]!.resolve();
    await tick(0);
    expect(second.done).toBe(true);
    expect(stub.save).toHaveBeenCalledTimes(1);
    expect(p.status).toBe('saved');
  });

  it('with a new edit: one more write with the latest state; resolves after that write', async () => {
    const { store, p, stub } = setup(false);

    edit(store, 'v1');
    void p.save();
    edit(store, 'v2');
    const second = track(p.save());

    stub.calls[0]!.resolve();
    await tick(0);
    expect(stub.names()).toEqual(['v1', 'v2']);
    expect(second.done).toBe(false);
    stub.calls[1]!.resolve();
    await tick(0);
    expect(second.done).toBe(true);
    expect(stub.maxActive()).toBe(1);
  });

  it('when the running write fails, save() ends with the error and does not loop', async () => {
    const { store, p, stub } = setup(false);

    edit(store, 'v1');
    void p.save();
    const second = track(p.save());

    stub.calls[0]!.reject(new Error('EIO'));
    await tick(0);
    expect(second.done).toBe(true);
    expect(stub.save).toHaveBeenCalledTimes(1);
    expect(p.status).toBe('error');
  });

  it('with autosave on, save() writes at once and the timer does not write a second time', async () => {
    const { store, p, stub } = setup();

    edit(store, 'v1');
    await tick(300);
    void p.save();
    expect(stub.names()).toEqual(['v1']);
    stub.calls[0]!.resolve();
    await tick(10_000);
    expect(stub.save).toHaveBeenCalledTimes(1);
    expect(p.status).toBe('saved');
  });
});

describe('flush()', () => {
  it('autosave on: writes the pending edit at once and resolves only after the write', async () => {
    const { store, p, stub } = setup();

    edit(store, 'v1');
    const done = track(p.flush());

    expect(stub.names()).toEqual(['v1']); // no wait for the 1000 ms
    await tick(0);
    expect(done.done).toBe(false);
    stub.calls[0]!.resolve();
    await tick(0);
    expect(done.done).toBe(true);
    expect(p.status).toBe('saved');
    await tick(10_000);
    expect(stub.save).toHaveBeenCalledTimes(1);
  });

  it('waits for the running write AND the repeated one', async () => {
    const { store, p, stub } = setup();

    edit(store, 'v1');
    await tick(1000);
    edit(store, 'v2');
    const done = track(p.flush());

    stub.calls[0]!.resolve();
    await tick(0);
    expect(done.done).toBe(false);
    expect(stub.names()).toEqual(['v1', 'v2']);
    stub.calls[1]!.resolve();
    await tick(0);
    expect(done.done).toBe(true);
    expect(stub.save).toHaveBeenCalledTimes(2);
    expect(p.hasUnsavedChanges()).toBe(false);
  });

  it('nothing to write: resolves at once, save is not called', async () => {
    const { p, stub } = setup();

    await p.flush();
    expect(stub.save).not.toHaveBeenCalled();
    expect(p.status).toBe('saved');
  });

  it('autosave off with unsaved edits: writes nothing, resolves, the edits stay reported', async () => {
    const { store, p, stub } = setup(false);

    edit(store, 'v1');
    await p.flush();
    expect(stub.save).not.toHaveBeenCalled();
    expect(p.status).toBe('dirty');
    expect(p.hasUnsavedChanges()).toBe(true);
  });

  it('autosave off with a running write: waits for it, starts no new one', async () => {
    const { store, p, stub } = setup(false);

    edit(store, 'v1');
    void p.save();
    const done = track(p.flush());

    await tick(0);
    expect(done.done).toBe(false);
    stub.calls[0]!.resolve();
    await tick(0);
    expect(done.done).toBe(true);
    expect(stub.save).toHaveBeenCalledTimes(1);
    expect(p.status).toBe('saved');
  });

  it('a failed write: resolves (does not reject, does not loop); the error is in status', async () => {
    const { store, p, stub } = setup();

    edit(store, 'v1');
    const done = track(p.flush());

    stub.calls[0]!.reject(new Error('EIO'));
    await tick(0);
    expect(done.done).toBe(true);
    expect(stub.save).toHaveBeenCalledTimes(1);
    expect(p.status).toBe('error');
    expect(p.hasUnsavedChanges()).toBe(true);
  });
});

describe('autosave switched at run time', () => {
  it('on -> off with the timer running: the timer fires and does not write', async () => {
    const { store, flag, p, stub } = setup();

    edit(store, 'v1');
    await tick(500);
    flag.autosave = false;
    await tick(10_000);
    expect(stub.save).not.toHaveBeenCalled();
    expect(p.status).toBe('dirty');
  });

  it('off -> on with the timer running: the timer writes', async () => {
    const { store, flag, stub } = setup(false);

    edit(store, 'v1');
    await tick(500);
    flag.autosave = true;
    await tick(499);
    expect(stub.save).not.toHaveBeenCalled();
    await tick(1);
    expect(stub.names()).toEqual(['v1']);
  });

  it('on -> off -> edit -> on: the write is 1000 ms after the LAST edit, not after the first', async () => {
    const { store, flag, stub } = setup();

    edit(store, 'v1');
    await tick(500);
    flag.autosave = false;
    await tick(100);
    edit(store, 'v2'); // at 600
    await tick(100);
    flag.autosave = true; // at 700
    await tick(500); // 1200: the first edit's 1000 ms are over
    expect(stub.save).not.toHaveBeenCalled();
    await tick(399); // 1599
    expect(stub.save).not.toHaveBeenCalled();
    await tick(1); // 1600
    expect(stub.names()).toEqual(['v2']);
  });

  it('flush() follows the current setting: writes after autosave was turned on', async () => {
    const { store, flag, p, stub } = setup(false);

    edit(store, 'v1');
    await tick(5000);
    flag.autosave = true;
    void p.flush();
    expect(stub.names()).toEqual(['v1']);
  });
});

describe('undo to the saved state', () => {
  it('is saved again at once, the timer writes nothing', async () => {
    const { store, p, stub } = setup();

    edit(store, 'v1');
    await tick(1000);
    stub.calls[0]!.resolve();
    await tick(0);
    expect(p.status).toBe('saved');

    edit(store, 'v2');
    expect(p.status).toBe('dirty');
    store.getState().undo();
    expect(store.getState().schema.name).toBe('v1');
    expect(p.status).toBe('saved');
    expect(p.hasUnsavedChanges()).toBe(false);
    await tick(10_000);
    expect(stub.save).toHaveBeenCalledTimes(1);
  });

  it('redo after that is an edit again', async () => {
    const { store, p, stub } = setup();

    edit(store, 'v1');
    await tick(1000);
    stub.calls[0]!.resolve();
    await tick(0);
    edit(store, 'v2');
    store.getState().undo();
    store.getState().redo();
    expect(p.status).toBe('dirty');
    await tick(1000);
    expect(stub.names()).toEqual(['v1', 'v2']);
  });

  it('undo past the saved state is unsaved, and is written', async () => {
    const { store, p, stub } = setup();

    edit(store, 'v1');
    await tick(1000);
    stub.calls[0]!.resolve();
    await tick(0);
    store.getState().undo();
    expect(store.getState().schema.name).toBe('v0');
    expect(p.status).toBe('dirty');
    await tick(1000);
    expect(stub.names()).toEqual(['v1', 'v0']);
  });

  it('undo during a write, the timer fires meanwhile: the disk is rewritten without a new edit', async () => {
    const { store, p, stub } = setup();

    edit(store, 'v1');
    await tick(1000);
    expect(stub.names()).toEqual(['v1']);
    store.getState().undo(); // v0, the store looks clean
    expect(p.status).toBe('saving');
    await tick(1000); // the timer fires during the write: a repeat is due
    expect(stub.save).toHaveBeenCalledTimes(1);
    stub.calls[0]!.resolve();
    await tick(0);
    expect(stub.names()).toEqual(['v1', 'v0']);
    expect(p.status).toBe('saving');
    stub.calls[1]!.resolve();
    await tick(0);
    expect(p.status).toBe('saved');
    expect(p.hasUnsavedChanges()).toBe(false);
    await tick(10_000);
    expect(stub.save).toHaveBeenCalledTimes(2);
  });

  it('the same with autosave turned off before the timer fires: no write, dirty', async () => {
    const { store, flag, p, stub } = setup();

    edit(store, 'v1');
    await tick(1000);
    store.getState().undo();
    flag.autosave = false;
    await tick(1000);
    stub.calls[0]!.resolve();
    await tick(10_000);
    expect(stub.save).toHaveBeenCalledTimes(1);
    expect(p.hasUnsavedChanges()).toBe(true);
    expect(p.status).toBe('dirty');
  });

  it('edit and undo to the written state during a write: the end state is saved', async () => {
    const { store, p, stub } = setup();

    edit(store, 'v1');
    await tick(1000);
    await tick(1001); // not merged into the history entry of v1
    edit(store, 'v2');
    store.getState().undo();
    expect(store.getState().schema.name).toBe('v1');
    stub.calls[0]!.resolve();
    await tick(0);
    // the undo returned the revision of the written state: the disk already holds it
    expect(p.hasUnsavedChanges()).toBe(false);
    await tick(10_000);
    // the requirement: the disk holds the document and the state is "saved"
    expect(stub.calls.at(-1)!.schema.name).toBe('v1');
    // the written document equals the current one (another reference: the undo made a new object)
    expect(stub.calls.at(-1)!.schema).toEqual(store.getState().schema);
    expect(p.status).toBe('saved');
    expect(p.hasUnsavedChanges()).toBe(false);
    // the real store tells the two equal states apart by revision: no extra write
    expect(stub.names()).toEqual(['v1']);
  });

  it('a new revision of the same schema reference restarts the quiet period', async () => {
    // a store the test drives by hand: the schema reference stays, only the revision moves
    let state: PersistableState = {
      schema: base(),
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
    const listeners = new Set<(state: PersistableState, prev: PersistableState) => void>();
    const set = (patch: Partial<PersistableState>) => {
      const prev = state;

      state = { ...state, ...patch };

      for (const listener of [...listeners]) {
        listener(state, prev);
      }
    };

    const store: PersistableStore = {
      getState: () => state,
      subscribe: (listener) => {
        listeners.add(listener);

        return () => listeners.delete(listener);
      },
    };
    const stub = saveStub();

    createPersistence({
      store,
      saveSchema: stub.save,
      saveContracts: noContracts,
      isAutosaveOn: () => true,
    });
    set({ schema: { ...state.schema, name: 'v1' }, schemaRevision: 1, hasUnsavedSchema: true });
    await tick(600);
    // the same reference, the next revision: the quiet period starts over at 600 ms
    set({ schemaRevision: 2 });
    await tick(399);
    expect(stub.save).not.toHaveBeenCalled();
    await tick(600); // 999 ms after the revision: still quiet
    expect(stub.save).not.toHaveBeenCalled();
    await tick(1);
    expect(stub.names()).toEqual(['v1']);
  });

  it('undo during a write to the state BEFORE the one being written: the disk is not left behind', async () => {
    const { store, p, stub } = setup();

    edit(store, 'v1');
    await tick(1000);
    // the store is clean again (v0 is its saved state), but v1 is going to the disk
    store.getState().undo();
    expect(store.getState().isDirty).toBe(false);
    expect(store.getState().schema.name).toBe('v0');
    stub.calls[0]!.resolve();
    await tick(0);
    expect(p.hasUnsavedChanges()).toBe(true);
    expect(p.status).toBe('dirty');
    await tick(1000);
    expect(stub.names()).toEqual(['v1', 'v0']);
    stub.calls[1]!.resolve();
    await tick(0);
    expect(p.status).toBe('saved');
    expect(p.hasUnsavedChanges()).toBe(false);
    await tick(10_000);
    expect(stub.save).toHaveBeenCalledTimes(2);
  });
});

describe('replaceSchema', () => {
  it('a loaded schema is not unsaved and the old pending write is dropped', async () => {
    const { store, p, stub } = setup();

    edit(store, 'v1');
    store.getState().replaceSchema({ ...base(), name: 'other' });
    expect(p.status).toBe('saved');
    await tick(10_000);
    expect(stub.save).not.toHaveBeenCalled();
  });

  it('during a write: the loaded schema is not written after it', async () => {
    const { store, p, stub } = setup();

    edit(store, 'v1');
    await tick(1000);
    store.getState().replaceSchema({ ...base(), name: 'other' });
    stub.calls[0]!.resolve();
    await tick(10_000);
    expect(stub.names()).toEqual(['v1']);
    expect(p.status).toBe('saved');
    expect(p.hasUnsavedChanges()).toBe(false);
  });
});

describe('dispose()', () => {
  it('before the timer: no write ever', async () => {
    const { store, p, stub } = setup();

    edit(store, 'v1');
    p.dispose();
    await tick(10_000);
    expect(stub.save).not.toHaveBeenCalled();
  });

  it('after it, edits, save() and flush() write nothing', async () => {
    const { store, p, stub } = setup();

    p.dispose();
    edit(store, 'v1');
    await tick(10_000);
    await p.save();
    await p.flush();
    expect(stub.save).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('during a write, with a repeat already due: the repeat is dropped', async () => {
    const { store, p, stub } = setup();

    edit(store, 'v1');
    await tick(1000);
    edit(store, 'v2');
    await tick(1000); // the timer fired during the write: a repeat is due
    p.dispose();
    stub.calls[0]!.resolve();
    await tick(10_000);
    expect(stub.names()).toEqual(['v1']);
  });

  it('during a write: the write is not cancelled, but no repeat follows; waiters are released', async () => {
    const { store, p, stub } = setup();

    edit(store, 'v1');
    await tick(1000);
    edit(store, 'v2');
    const waiter = track(p.flush());

    p.dispose();
    await tick(10_000);
    expect(waiter.done).toBe(false);
    stub.calls[0]!.resolve();
    await tick(10_000);
    expect(waiter.done).toBe(true);
    expect(stub.save).toHaveBeenCalledTimes(1);
  });

  it('during a write that fails: no error escapes, no retry', async () => {
    const { store, p, stub } = setup();

    edit(store, 'v1');
    await tick(1000);
    p.dispose();
    stub.calls[0]!.reject(new Error('EIO'));
    await tick(10_000);
    expect(stub.save).toHaveBeenCalledTimes(1);
  });

  it('is idempotent, and silences the listeners', async () => {
    const { store, p } = setup();
    const listener = vi.fn();

    p.subscribe(listener);
    p.dispose();
    p.dispose();
    edit(store, 'v1');
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('close()', () => {
  it('edit A, write A running, edit B, close: the disk ends with A and B', async () => {
    const { store, p, stub } = setup();

    edit(store, 'A');
    await tick(1000); // write A started
    edit(store, 'B');
    const closed = track(p.close().then(() => undefined));

    stub.calls[0]!.resolve();
    await tick(0);
    expect(stub.names()).toEqual(['A', 'B']);
    expect(closed.done).toBe(false);
    stub.calls[1]!.resolve();
    await tick(0);
    expect(closed.done).toBe(true);
    // the last write is the latest state, and the store knows it is saved
    expect(stub.calls.at(-1)!.schema).toBe(store.getState().schema);
    expect(p.hasUnsavedChanges()).toBe(false);
    expect(p.status).toBe('saved');
    expect(stub.maxActive()).toBe(1);
  });

  it('the timer of the edit fired during the write: still one repeated write, not two', async () => {
    const { store, p, stub } = setup();

    edit(store, 'A');
    await tick(1000);
    edit(store, 'B');
    await tick(1000); // the timer fired during the write: a repeat is due
    const result = p.close();

    stub.calls[0]!.resolve();
    await tick(0);
    stub.calls[1]!.resolve();
    await expect(result).resolves.toEqual({ ok: true });
    await tick(10_000);
    expect(stub.names()).toEqual(['A', 'B']);
  });

  it('a pending edit with no write running: written at once, close resolves after the write', async () => {
    const { store, p, stub } = setup();

    edit(store, 'A');
    const closed = track(p.close().then(() => undefined));

    expect(stub.names()).toEqual(['A']);
    expect(closed.done).toBe(false);
    stub.calls[0]!.resolve();
    await tick(0);
    expect(closed.done).toBe(true);
  });

  it('nothing unsaved: resolves ok, no write', async () => {
    const { p, stub } = setup();

    await expect(p.close()).resolves.toEqual({ ok: true });
    expect(stub.save).not.toHaveBeenCalled();
  });

  it('after it, the timer starts no write and the store subscription is gone', async () => {
    const { store, p, stub } = setup();

    edit(store, 'A');
    await tick(1000);
    edit(store, 'B');
    const result = p.close();

    stub.calls[0]!.resolve();
    await tick(0);
    stub.calls[1]!.resolve();
    await result;
    expect(vi.getTimerCount()).toBe(0);
    const listener = vi.fn();

    p.subscribe(listener);
    edit(store, 'late'); // the screen is gone: this should not happen, and must not write
    expect(vi.getTimerCount()).toBe(0); // a live store subscription would arm the autosave timer
    await tick(10_000);
    await p.flush();
    expect(stub.names()).toEqual(['A', 'B']);
    expect(listener).not.toHaveBeenCalled();
  });

  it('from the first call, whatever autosave says: the timer is cleared, a late edit arms none', async () => {
    const { store, p } = setup(false); // no final write starts here, so only close() can clear the timer

    edit(store, 'A');
    expect(vi.getTimerCount()).toBe(1);
    const closed = p.close();

    expect(vi.getTimerCount()).toBe(0);
    await closed;
    edit(store, 'late');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('from the first call: the store subscription is dropped, once', async () => {
    const store = createEditorStore(base());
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
    await tick(0);
    expect(dropped).toBe(1);
  });

  it('the final write fails: the result has the error, the status shows it, no retry', async () => {
    const { store, p, stub } = setup();

    edit(store, 'A');
    const result = p.close();

    stub.calls[0]!.reject(new Error('EIO'));
    const closed = await result;

    expect(closed).toEqual({ ok: false, error: expect.objectContaining({ message: 'EIO' }) });
    expect(p.status).toBe('error');
    expect(p.lastError).toBe(closed.ok ? null : closed.error);
    expect(p.hasUnsavedChanges()).toBe(true);
    await tick(10_000);
    expect(stub.save).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('the running write fails, an edit is waiting: the error is returned, the edit is not written', async () => {
    const { store, p, stub } = setup();

    edit(store, 'A');
    await tick(1000);
    edit(store, 'B');
    const result = p.close();

    stub.calls[0]!.reject(new Error('EIO'));
    await expect(result).resolves.toEqual({ ok: false, error: expect.any(Error) });
    await tick(10_000);
    expect(stub.names()).toEqual(['A']);
    expect(p.status).toBe('error');
  });

  it('the first write of the final flush ends, the repeat fails: the error is the last one', async () => {
    const { store, p, stub } = setup();

    edit(store, 'A');
    await tick(1000);
    edit(store, 'B');
    const result = p.close();

    stub.calls[0]!.resolve();
    await tick(0);
    stub.calls[1]!.reject(new Error('second'));
    await expect(result).resolves.toEqual({
      ok: false,
      error: expect.objectContaining({ message: 'second' }),
    });
  });

  it('autosave off: no write is started, unsaved edits are not an error', async () => {
    const { store, p, stub } = setup(false);

    edit(store, 'A');
    await expect(p.close()).resolves.toEqual({ ok: true });
    await tick(10_000);
    expect(stub.save).not.toHaveBeenCalled();
    expect(p.hasUnsavedChanges()).toBe(true);
  });

  it('autosave off with a running write: waits for it, starts no repeat', async () => {
    const { store, p, stub } = setup(false);

    edit(store, 'A');
    void p.save();
    edit(store, 'B');
    const closed = track(p.close().then(() => undefined));

    await tick(0);
    expect(closed.done).toBe(false);
    stub.calls[0]!.resolve();
    await tick(10_000);
    expect(closed.done).toBe(true);
    expect(stub.names()).toEqual(['A']);
  });

  it('the listeners hear the whole final flush, and none after it', async () => {
    const { store, p, stub } = setup();
    const seen: PersistenceStatus[] = [];

    p.subscribe(() => seen.push(p.status));
    edit(store, 'A');
    const result = p.close();

    stub.calls[0]!.resolve();
    await result;
    expect(seen).toEqual(['dirty', 'saving', 'saved']);
    edit(store, 'late');
    expect(seen).toHaveLength(3);
  });

  it('is idempotent; after dispose() it writes nothing', async () => {
    const first = setup();

    edit(first.store, 'A');
    const one = first.p.close();

    expect(first.p.close()).toBe(one);
    first.stub.calls[0]!.resolve();
    await one;
    expect(first.stub.save).toHaveBeenCalledTimes(1);

    const second = setup();

    edit(second.store, 'A');
    second.p.dispose();
    await expect(second.p.close()).resolves.toEqual({ ok: true });
    expect(second.stub.save).not.toHaveBeenCalled();
  });
});

describe('subscribe()', () => {
  it('reports every status change, in order, and stops after unsubscribe', async () => {
    const { store, p, stub } = setup();
    const seen: PersistenceStatus[] = [];
    const unsubscribe = p.subscribe(() => seen.push(p.status));

    edit(store, 'v1');
    edit(store, 'v1b'); // no change of status: no call
    await tick(1000);
    stub.calls[0]!.reject(new Error('EIO'));
    await tick(0);
    void p.save();
    stub.calls[1]!.resolve();
    await tick(0);
    expect(seen).toEqual(['dirty', 'saving', 'error', 'saving', 'saved']);

    unsubscribe();
    edit(store, 'v2');
    expect(seen).toHaveLength(5);
  });
});

describe('the saving under way, its end and the hold (SSD-801)', () => {
  it('nothing runs: underWay is null and no write is started', () => {
    const { store, stub, p } = setup(false);

    edit(store, 'v1');
    expect(p.underWay()).toBeNull();
    expect(stub.calls).toHaveLength(0);
  });

  it('underWay ends only with the last cycle of the save, and the end is told once', async () => {
    const { store, stub, p } = setup(false);
    const ended = vi.fn();

    p.onSaveEnd(ended);
    edit(store, 'v1');
    void p.save();
    const underWay = track(p.underWay()!);

    edit(store, 'v2');
    stub.calls[0]!.resolve();
    await tick(0);
    expect(stub.names()).toEqual(['v1', 'v2']);
    expect(underWay.done).toBe(false);
    expect(ended).not.toHaveBeenCalled();
    stub.calls[1]!.resolve();
    await tick(0);
    expect(underWay.done).toBe(true);
    expect(ended).toHaveBeenCalledTimes(1);
    expect(p.underWay()).toBeNull();
  });

  it('underWay takes the repeat of a timer write, and writes nothing by itself after a failure', async () => {
    const { store, stub, p } = setup();

    edit(store, 'v1');
    await tick(AUTOSAVE_DELAY_MS);
    const underWay = track(p.underWay()!);

    edit(store, 'v2');
    await tick(AUTOSAVE_DELAY_MS);
    stub.calls[0]!.resolve();
    await tick(0);
    expect(underWay.done).toBe(false);
    stub.calls[1]!.reject(new Error('disk'));
    await tick(AUTOSAVE_DELAY_MS * 2);
    expect(underWay.done).toBe(true);
    expect(stub.calls).toHaveLength(2);
    expect(p.hasUnsavedChanges()).toBe(true);
  });

  it('held: neither the timer nor save, flush or close starts a write; released: save writes', async () => {
    const { store, stub, p } = setup();
    const release = p.hold();

    edit(store, 'v1');
    await tick(AUTOSAVE_DELAY_MS * 2);
    await p.save();
    await p.flush();
    expect(stub.calls).toHaveLength(0);
    release();
    release();
    const second = p.hold();

    await tick(0);
    await p.save();
    expect(stub.calls).toHaveLength(0);
    second();
    void p.save();
    expect(stub.names()).toEqual(['v1']);
  });

  it('held during a save: its next cycle still goes, the pending timer repeat does not', async () => {
    const saving = setup(false);

    edit(saving.store, 'v1');
    void saving.p.save();
    saving.p.hold();
    edit(saving.store, 'v2');
    saving.stub.calls[0]!.resolve();
    await tick(0);
    expect(saving.stub.names()).toEqual(['v1', 'v2']);

    const timed = setup();

    edit(timed.store, 'v1');
    await tick(AUTOSAVE_DELAY_MS);
    edit(timed.store, 'v2');
    await tick(AUTOSAVE_DELAY_MS);
    timed.p.hold();
    timed.stub.calls[0]!.resolve();
    await tick(AUTOSAVE_DELAY_MS);
    expect(timed.stub.names()).toEqual(['v1']);
  });

  it('held: close writes nothing although autosave is on', async () => {
    const { store, stub, p } = setup();

    edit(store, 'v1');
    p.hold();
    await p.close();
    expect(stub.calls).toHaveLength(0);
  });
});
