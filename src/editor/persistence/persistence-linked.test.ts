import { promises as fsp } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEditorStore } from '../core/store';
import { contractsSchema, readyStore } from '../core/test-support';
import { AUTOSAVE_DELAY_MS, createPersistence } from './persistence';
import { createWriter } from './writer';

type Store = ReturnType<typeof createEditorStore>;

const reverse = (store: Store) => {
  expect(store.getState().dispatch({ type: 'reverseEdge', id: 'in' })).toEqual({ ok: true });
};
const renameSchema = (store: Store, name: string) =>
  store.getState().dispatch({ type: 'renameSchema', name });
const editContracts = (store: Store, title: string) =>
  store.getState().dispatch({
    type: 'setContractValue',
    edgeId: 'web',
    contractId: 'h1',
    path: ['title'],
    value: title,
  });

interface Call {
  part: 'schema' | 'contracts';
  resolve(): void;
  reject(error: Error): void;
}

/** Both save functions, finished by hand; `log` is the order of the calls. */
function saves() {
  const calls: Call[] = [];
  const log: Call['part'][] = [];
  const make = (part: Call['part']) =>
    vi.fn(
      () =>
        new Promise<void>((resolve, reject) => {
          log.push(part);
          calls.push({ part, resolve, reject });
        }),
    );
  const last = () => calls[calls.length - 1]!;
  return {
    saveSchema: make('schema'),
    saveContracts: make('contracts'),
    log,
    calls,
    finish: () => last().resolve(),
    fail: (message: string) => last().reject(new Error(message)),
  };
}

const flushMicrotasks = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function setup() {
  const { store } = readyStore();
  const fn = saves();
  const writer = createWriter({
    store,
    saveSchema: fn.saveSchema,
    saveContracts: fn.saveContracts,
  });
  const afterWrite = vi.fn();
  return { store, fn, writer, afterWrite };
}

describe('a linked step: the contracts first, the schema only after them', () => {
  it('writes the contracts, then the schema, and marks both saved', async () => {
    const { store, fn, writer, afterWrite } = setup();
    reverse(store);
    expect(store.getState().linkedUnsaved).toBe(true);

    writer.start(afterWrite);
    expect(fn.log).toEqual(['contracts']);
    expect(fn.saveSchema).not.toHaveBeenCalled();
    fn.finish();
    await flushMicrotasks();
    expect(fn.log).toEqual(['contracts', 'schema']);
    expect(store.getState().linkedHalfSaved).toBe(true);
    fn.finish();

    await expect(writer.inFlight).resolves.toBe(true);
    expect(store.getState()).toMatchObject({
      isDirty: false,
      linkedUnsaved: false,
      linkedHalfSaved: false,
    });
    expect(writer.lastError).toBeNull();
  });

  it('a refused contracts write: the schema is not called, stays dirty, the error is that of the contracts', async () => {
    const { store, fn, writer, afterWrite } = setup();
    reverse(store);

    writer.start(afterWrite);
    fn.fail('disk full');
    await expect(writer.inFlight).resolves.toBe(false);

    expect(fn.saveSchema).not.toHaveBeenCalled();
    expect(afterWrite).toHaveBeenCalledWith(false);
    expect(writer.lastError?.message).toBe('disk full');
    expect(store.getState()).toMatchObject({
      schemaDirty: true,
      contractsDirty: true,
      linkedUnsaved: true,
      linkedHalfSaved: false,
    });
  });

  it('the repeat goes the contracts, then the schema again', async () => {
    const { store, fn, writer, afterWrite } = setup();
    reverse(store);
    writer.start(afterWrite);
    fn.fail('disk full');
    await writer.inFlight;

    writer.start(afterWrite);
    expect(fn.log).toEqual(['contracts', 'contracts']);
    fn.finish();
    await flushMicrotasks();
    expect(fn.log).toEqual(['contracts', 'contracts', 'schema']);
    fn.finish();
    await expect(writer.inFlight).resolves.toBe(true);
    expect(writer.lastError).toBeNull();
    expect(store.getState().isDirty).toBe(false);
  });

  it('a manifest that cannot be read refuses the contracts: not a byte of either part', async () => {
    const { store, fn, writer, afterWrite } = setup();
    reverse(store);

    writer.start(afterWrite);
    fn.fail('manifest_unreadable');
    await expect(writer.inFlight).resolves.toBe(false);

    expect(fn.log).toEqual(['contracts']);
    expect(writer.lastError?.message).toBe('manifest_unreadable');
    expect(store.getState().isDirty).toBe(true);
  });

  it('contracts written, schema refused: the contracts are saved, the schema is not, half is saved until the schema is written', async () => {
    const { store, fn, writer, afterWrite } = setup();
    reverse(store);

    writer.start(afterWrite);
    fn.finish();
    await flushMicrotasks();
    fn.fail('no space');
    await expect(writer.inFlight).resolves.toBe(false);

    expect(writer.lastError?.message).toBe('no space');
    expect(store.getState()).toMatchObject({
      contractsDirty: false,
      schemaDirty: true,
      linkedUnsaved: true,
      linkedHalfSaved: true,
    });

    // the repeat has nothing of the contracts to write: only the schema
    writer.start(afterWrite);
    expect(fn.log).toEqual(['contracts', 'schema', 'schema']);
    fn.finish();
    await expect(writer.inFlight).resolves.toBe(true);
    expect(writer.lastError).toBeNull();
    expect(store.getState()).toMatchObject({
      isDirty: false,
      linkedUnsaved: false,
      linkedHalfSaved: false,
    });
  });

  it('the schema edits made after the reversal wait for it and are written with it', async () => {
    const { store, fn, writer, afterWrite } = setup();
    reverse(store);
    renameSchema(store, 'R2');
    const schema = store.getState().schema;

    writer.start(afterWrite);
    fn.fail('disk full');
    await writer.inFlight;
    expect(fn.saveSchema).not.toHaveBeenCalled();
    expect(store.getState().schema).toBe(schema);
    expect(store.getState().schemaDirty).toBe(true);
  });

  it('a contracts edit during the contracts write: the schema waits for the next cycle, which writes the contracts first', async () => {
    const { store, fn, writer, afterWrite } = setup();
    reverse(store);

    writer.start(afterWrite);
    editContracts(store, 'Edited');
    fn.finish();
    await expect(writer.inFlight).resolves.toBe(true);
    expect(fn.log).toEqual(['contracts']);
    expect(writer.diskStale).toBe(true);
    expect(store.getState()).toMatchObject({ contractsDirty: true, schemaDirty: true });

    writer.start(afterWrite);
    expect(fn.log).toEqual(['contracts', 'contracts']);
    fn.finish();
    await flushMicrotasks();
    expect(fn.log).toEqual(['contracts', 'contracts', 'schema']);
    fn.finish();
    await expect(writer.inFlight).resolves.toBe(true);
    expect(store.getState().isDirty).toBe(false);
  });

  it('a schema edit during the schema write: the schema is not marked saved, the disk is stale', async () => {
    const { store, fn, writer, afterWrite } = setup();
    reverse(store);

    writer.start(afterWrite);
    fn.finish();
    await flushMicrotasks();
    renameSchema(store, 'R2');
    fn.finish();
    await writer.inFlight;

    expect(writer.diskStale).toBe(true);
    expect(store.getState().schemaDirty).toBe(true);
    expect(store.getState().contractsDirty).toBe(false);
  });
});

describe('what the disk holds is known to the store (С-27)', () => {
  it('F2: the reversal undone during the contracts write: the disk holds it, linkedHalfSaved is set until the next cycle', async () => {
    const { store, fn, writer, afterWrite } = setup();
    reverse(store);

    writer.start(afterWrite);
    store.getState().undo();
    fn.finish();
    await expect(writer.inFlight).resolves.toBe(true);

    expect(fn.log).toEqual(['contracts']);
    expect(store.getState()).toMatchObject({ linkedHalfSaved: true, linkedUnsaved: true });
    expect(writer.diskStale).toBe(true);

    // the next cycle writes the contracts without the reversal and the pair agrees again
    writer.start(afterWrite);
    fn.finish();
    await expect(writer.inFlight).resolves.toBe(true);
    expect(fn.log).toEqual(['contracts', 'contracts']);
    expect(store.getState()).toMatchObject({
      linkedHalfSaved: false,
      linkedUnsaved: false,
      isDirty: false,
    });
    expect(writer.diskStale).toBe(false);
  });

  it('F2: a contracts edit during the contracts write also leaves linkedHalfSaved set', async () => {
    const { store, fn, writer, afterWrite } = setup();
    reverse(store);
    writer.start(afterWrite);
    editContracts(store, 'Edited');
    fn.finish();
    await writer.inFlight;
    expect(store.getState()).toMatchObject({ linkedHalfSaved: true, contractsDirty: true });
  });

  it('F2: without a reversal nothing is half saved after an edit during the write', async () => {
    const { store, fn, writer, afterWrite } = setup();
    editContracts(store, 'One');
    writer.start(afterWrite);
    editContracts(store, 'Two');
    fn.finish();
    await writer.inFlight;
    expect(store.getState()).toMatchObject({ linkedHalfSaved: false, linkedUnsaved: false });
  });

  it('F1: the contracts file written and only the stamp failed: half saved, the schema not written, the stamp repeated by the next cycle', async () => {
    const { store, fn, writer, afterWrite } = setup();
    reverse(store);

    writer.start(afterWrite);
    fn.calls[0]!.reject(Object.assign(new Error('stamp'), { contractsWritten: true }));
    await expect(writer.inFlight).resolves.toBe(false);

    expect(fn.saveSchema).not.toHaveBeenCalled();
    expect(writer.lastError?.message).toBe('stamp');
    expect(store.getState()).toMatchObject({
      linkedHalfSaved: true,
      linkedUnsaved: true,
      contractsDirty: true,
      schemaDirty: true,
    });

    writer.start(afterWrite);
    expect(fn.log).toEqual(['contracts', 'contracts']);
    fn.finish();
    await flushMicrotasks();
    expect(fn.log).toEqual(['contracts', 'contracts', 'schema']);
    fn.finish();
    await expect(writer.inFlight).resolves.toBe(true);
    expect(store.getState()).toMatchObject({
      linkedHalfSaved: false,
      linkedUnsaved: false,
      isDirty: false,
    });
  });

  it('F1: a refusal that wrote nothing (no contractsWritten) leaves linkedHalfSaved unset', async () => {
    const { store, fn, writer, afterWrite } = setup();
    reverse(store);
    writer.start(afterWrite);
    fn.calls[0]!.reject(Object.assign(new Error('refused'), { contractsWritten: false }));
    await writer.inFlight;
    expect(store.getState().linkedHalfSaved).toBe(false);
  });

  it('F3: a refused manifest writes no byte of either part to the disk', async () => {
    const { store } = readyStore();
    const disk = { schema: 'S0', contracts: 'C0' };
    const writer = createWriter({
      store,
      // the stand-in of the real order: the manifest is read before the bytes of C are written
      saveContracts: async () => {
        throw new Error('manifest_unreadable');
      },
      saveSchema: async () => {
        disk.schema = 'S1';
      },
    });
    reverse(store);

    writer.start(vi.fn());
    await expect(writer.inFlight).resolves.toBe(false);

    expect(disk).toEqual({ schema: 'S0', contracts: 'C0' });
    expect(store.getState().isDirty).toBe(true);
  });
});

describe('a cycle begun before the reversal', () => {
  it('a reversal during the schema write: the contracts are not written in this cycle, the next goes contracts first', async () => {
    const { store, fn, writer, afterWrite } = setup();
    renameSchema(store, 'R1');
    editContracts(store, 'Edited');
    expect(store.getState().linkedUnsaved).toBe(false);

    writer.start(afterWrite);
    expect(fn.log).toEqual(['schema']);
    reverse(store);
    fn.finish();
    await expect(writer.inFlight).resolves.toBe(true);
    expect(fn.log).toEqual(['schema']);
    expect(fn.saveContracts).not.toHaveBeenCalled();
    expect(store.getState()).toMatchObject({
      contractsDirty: true,
      schemaDirty: true,
      linkedUnsaved: true,
    });

    writer.start(afterWrite);
    expect(fn.log).toEqual(['schema', 'contracts']);
    fn.finish();
    await flushMicrotasks();
    expect(fn.log).toEqual(['schema', 'contracts', 'schema']);
    fn.finish();
    await expect(writer.inFlight).resolves.toBe(true);
    expect(store.getState()).toMatchObject({
      isDirty: false,
      linkedUnsaved: false,
      linkedHalfSaved: false,
    });
  });

  it('with no reversal the old order stays: the schema, then the contracts of the same cycle', async () => {
    const { store, fn, writer, afterWrite } = setup();
    renameSchema(store, 'R1');
    writer.start(afterWrite);
    editContracts(store, 'Edited');
    fn.finish();
    await flushMicrotasks();
    expect(fn.log).toEqual(['schema', 'contracts']);
    fn.finish();
    await expect(writer.inFlight).resolves.toBe(true);
  });

  it('a failed schema does not stop the contracts when nothing is linked', async () => {
    const { store, fn, writer, afterWrite } = setup();
    renameSchema(store, 'R1');
    editContracts(store, 'Edited');

    writer.start(afterWrite);
    fn.fail('no space');
    await flushMicrotasks();
    expect(fn.log).toEqual(['schema', 'contracts']);
    fn.finish();
    await expect(writer.inFlight).resolves.toBe(false);
    expect(writer.lastError?.message).toBe('no space');
    expect(store.getState()).toMatchObject({ schemaDirty: true, contractsDirty: false });
  });
});

describe('a store state without the linked flags reads as nothing linked', () => {
  it('the order is the schema, then the contracts', async () => {
    const { store } = readyStore();
    renameSchema(store, 'R1');
    editContracts(store, 'Edited');
    const fn = saves();
    const writer = createWriter({
      store: {
        getState: () => ({
          ...store.getState(),
          linkedUnsaved: undefined,
          linkedHalfSaved: undefined,
        }),
        subscribe: store.subscribe,
      },
      saveSchema: fn.saveSchema,
      saveContracts: fn.saveContracts,
    });
    writer.start(vi.fn());
    fn.finish();
    await flushMicrotasks();
    expect(fn.log).toEqual(['schema', 'contracts']);
    fn.finish();
    await expect(writer.inFlight).resolves.toBe(true);
  });
});

describe('the part follows the disk after a write whose stamp failed (F5, F6)', () => {
  const stampFailure = () => Object.assign(new Error('stamp'), { contractsWritten: true });

  it('F5: a reversal written, the stamp failed, the reversal undone: the next save writes the contracts back', async () => {
    const dir = await fsp.mkdtemp(path.join(tmpdir(), 'ssd729-f5-'));
    try {
      const sFile = path.join(dir, 'schema.json');
      const cFile = path.join(dir, 'schema.contracts.json');
      let failStamp = false;
      const calls: string[] = [];
      const { store } = readyStore();
      const writer = createWriter({
        store,
        saveSchema: async (schema) => {
          calls.push('schema');
          await fsp.writeFile(sFile, JSON.stringify(schema));
        },
        saveContracts: async (doc) => {
          calls.push('contracts');
          await fsp.writeFile(cFile, JSON.stringify(doc));
          if (failStamp) throw stampFailure();
        },
      });
      // the disk before the reversal: the pair as the store holds it
      const state0 = store.getState();
      await fsp.writeFile(sFile, JSON.stringify(state0.schema));
      await fsp.writeFile(cFile, JSON.stringify((state0.contracts as { doc: unknown }).doc));
      const s0 = await fsp.readFile(sFile, 'utf8');
      const c0 = await fsp.readFile(cFile, 'utf8');
      const direction = async () => {
        const s = JSON.parse(await fsp.readFile(sFile, 'utf8')) as {
          edges: { id: string; from: { node: string } }[];
        };
        const c = JSON.parse(await fsp.readFile(cFile, 'utf8')) as {
          edges: Record<string, { direction?: string }[]>;
        };
        return {
          from: s.edges.find((e) => e.id === 'in')!.from.node,
          dir: c.edges.in![0]!.direction,
        };
      };
      const before = await direction();

      reverse(store);
      failStamp = true;
      writer.start(vi.fn());
      await expect(writer.inFlight).resolves.toBe(false);
      expect(store.getState()).toMatchObject({ linkedHalfSaved: true, linkedUnsaved: true });
      expect(await direction()).not.toEqual(before);

      failStamp = false;
      store.getState().undo();
      // the contracts on the disk are the reversed ones: the part is dirty although the state is the saved one
      expect(store.getState()).toMatchObject({
        isDirty: true,
        contractsDirty: true,
        schemaDirty: false,
      });

      calls.length = 0;
      writer.start(vi.fn());
      await expect(writer.inFlight).resolves.toBe(true);

      expect(calls).toEqual(['contracts']);
      expect(await direction()).toEqual(before);
      expect(await fsp.readFile(sFile, 'utf8')).toBe(s0);
      expect(await fsp.readFile(cFile, 'utf8')).toBe(c0);
      expect(store.getState()).toMatchObject({
        isDirty: false,
        schemaDirty: false,
        contractsDirty: false,
        linkedUnsaved: false,
        linkedHalfSaved: false,
      });
    } finally {
      await fsp.rm(dir, { recursive: true, force: true });
    }
  });

  it('F5: the reversal undone during the write whose stamp then failed: the part is dirty, the next cycle writes it back', async () => {
    const { store, fn, writer, afterWrite } = setup();
    reverse(store);
    writer.start(afterWrite);
    store.getState().undo();
    expect(store.getState().contractsDirty).toBe(false);
    fn.calls[0]!.reject(stampFailure());
    await expect(writer.inFlight).resolves.toBe(false);

    expect(store.getState()).toMatchObject({ contractsDirty: true, isDirty: true });

    writer.start(afterWrite);
    expect(fn.log).toEqual(['contracts', 'contracts']);
    fn.finish();
    await expect(writer.inFlight).resolves.toBe(true);
    expect(fn.saveSchema).not.toHaveBeenCalled();
    expect(store.getState()).toMatchObject({
      isDirty: false,
      linkedHalfSaved: false,
      linkedUnsaved: false,
    });
  });

  it('after the stamp failed and no undo the part stays dirty: the next save repeats the contracts and then writes the schema', async () => {
    const { store, fn, writer, afterWrite } = setup();
    reverse(store);
    writer.start(afterWrite);
    fn.calls[0]!.reject(stampFailure());
    await writer.inFlight;
    expect(store.getState()).toMatchObject({ contractsDirty: true, linkedHalfSaved: true });

    writer.start(afterWrite);
    fn.finish();
    await flushMicrotasks();
    fn.finish();
    await expect(writer.inFlight).resolves.toBe(true);
    expect(fn.log).toEqual(['contracts', 'contracts', 'schema']);
    expect(store.getState()).toMatchObject({ isDirty: false, linkedHalfSaved: false });
  });

  it('a refusal that wrote nothing does not move the saved position: an undo leaves the part clean', async () => {
    const { store, fn, writer, afterWrite } = setup();
    reverse(store);
    writer.start(afterWrite);
    fn.calls[0]!.reject(Object.assign(new Error('refused'), { contractsWritten: false }));
    await writer.inFlight;
    store.getState().undo();
    expect(store.getState()).toMatchObject({ isDirty: false, contractsDirty: false });
  });

  it('F6: the schema replaced during the contracts write that then failed after the file: the new schema has no linked flags', async () => {
    const { store, fn, writer, afterWrite } = setup();
    reverse(store);
    writer.start(afterWrite);
    store.getState().replaceSchema({ ...contractsSchema(), name: 'Other' });
    fn.calls[0]!.reject(stampFailure());
    await writer.inFlight;

    expect(store.getState()).toMatchObject({
      linkedHalfSaved: false,
      linkedUnsaved: false,
      isDirty: false,
    });
  });
});

describe('the saved halves of a linked step on a real disk, in either direction (С-27)', () => {
  type Pair = { from: string; dir: string | undefined };

  async function harness(prefix: string) {
    const dir = await fsp.mkdtemp(path.join(tmpdir(), prefix));
    const sFile = path.join(dir, 'schema.json');
    const cFile = path.join(dir, 'schema.contracts.json');
    const fail = { schema: false };
    const calls: string[] = [];
    const { store } = readyStore();
    const writer = createWriter({
      store,
      saveSchema: async (schema) => {
        calls.push('schema');
        if (fail.schema) throw new Error('schema refused');
        await fsp.writeFile(sFile, JSON.stringify(schema));
      },
      saveContracts: async (doc) => {
        calls.push('contracts');
        await fsp.writeFile(cFile, JSON.stringify(doc));
      },
    });
    const state0 = store.getState();
    await fsp.writeFile(sFile, JSON.stringify(state0.schema));
    await fsp.writeFile(cFile, JSON.stringify((state0.contracts as { doc: unknown }).doc));
    const pair = async (): Promise<Pair> => {
      const s = JSON.parse(await fsp.readFile(sFile, 'utf8')) as {
        edges: { id: string; from: { node: string } }[];
      };
      const c = JSON.parse(await fsp.readFile(cFile, 'utf8')) as {
        edges: Record<string, { direction?: string }[]>;
      };
      return {
        from: s.edges.find((e) => e.id === 'in')!.from.node,
        dir: c.edges.in![0]!.direction,
      };
    };
    const save = async () => {
      writer.start(vi.fn());
      return writer.inFlight;
    };
    return { dir, store, fail, calls, pair, save };
  }

  it('a saved reversal undone, the contracts written back, the schema refused: half saved, the leave is not offered; the next save writes the schema', async () => {
    const h = await harness('ssd743-m5-');
    try {
      const forward = await h.pair();
      reverse(h.store);
      await expect(h.save()).resolves.toBe(true);
      const reversed = await h.pair();
      expect(reversed).not.toEqual(forward);
      expect(h.store.getState().linkedHalfSaved).toBe(false);

      h.store.getState().undo();
      h.fail.schema = true;
      h.calls.length = 0;
      await expect(h.save()).resolves.toBe(false);
      expect(h.calls).toEqual(['contracts', 'schema']);
      const split = await h.pair();
      expect(split.dir).toBe(forward.dir);
      expect(split.from).toBe(reversed.from);
      expect(h.store.getState()).toMatchObject({ linkedHalfSaved: true, linkedUnsaved: true });

      h.fail.schema = false;
      h.calls.length = 0;
      await expect(h.save()).resolves.toBe(true);
      expect(h.calls).toEqual(['schema']);
      expect(await h.pair()).toEqual(forward);
      expect(h.store.getState()).toMatchObject({
        isDirty: false,
        linkedHalfSaved: false,
        linkedUnsaved: false,
      });
    } finally {
      await fsp.rm(h.dir, { recursive: true, force: true });
    }
  });

  it('a reversal, a save, an undo, a save (both succeed): never half saved', async () => {
    const h = await harness('ssd743-clean-');
    try {
      reverse(h.store);
      await expect(h.save()).resolves.toBe(true);
      expect(h.store.getState().linkedHalfSaved).toBe(false);
      h.store.getState().undo();
      expect(h.store.getState().linkedHalfSaved).toBe(false);
      await expect(h.save()).resolves.toBe(true);
      expect(h.store.getState()).toMatchObject({ isDirty: false, linkedHalfSaved: false });
    } finally {
      await fsp.rm(h.dir, { recursive: true, force: true });
    }
  });

  it('a step of the schema alone never sets it, and replacing the schema clears it', async () => {
    const h = await harness('ssd743-reset-');
    try {
      renameSchema(h.store, 'Renamed');
      await expect(h.save()).resolves.toBe(true);
      h.store.getState().undo();
      h.fail.schema = true;
      await expect(h.save()).resolves.toBe(false);
      expect(h.store.getState().linkedHalfSaved).toBe(false);

      h.fail.schema = false;
      reverse(h.store);
      await expect(h.save()).resolves.toBe(true);
      h.store.getState().undo();
      h.fail.schema = true;
      await expect(h.save()).resolves.toBe(false);
      expect(h.store.getState().linkedHalfSaved).toBe(true);
      h.store.getState().replaceSchema({ ...contractsSchema(), name: 'Other' });
      expect(h.store.getState()).toMatchObject({ linkedHalfSaved: false, linkedUnsaved: false });
    } finally {
      await fsp.rm(h.dir, { recursive: true, force: true });
    }
  });
});

describe('the persistence over a linked step', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('the autosave writes the contracts, then the schema; a refused contracts write is repeated in the same order', async () => {
    const { store } = readyStore();
    const fn = saves();
    const p = createPersistence({
      store,
      saveSchema: fn.saveSchema,
      saveContracts: fn.saveContracts,
      getAutosave: () => true,
    });
    reverse(store);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    expect(fn.log).toEqual(['contracts']);
    fn.fail('disk full');
    await vi.advanceTimersByTimeAsync(0);
    expect(p.status).toBe('error');
    expect(p.lastError?.message).toBe('disk full');
    expect(fn.saveSchema).not.toHaveBeenCalled();

    const saving = p.save();
    expect(fn.log).toEqual(['contracts', 'contracts']);
    fn.finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(fn.log).toEqual(['contracts', 'contracts', 'schema']);
    fn.finish();
    await saving;
    expect(p.status).toBe('saved');
    expect(p.lastError).toBeNull();
    expect(store.getState().isDirty).toBe(false);
    p.dispose();
  });

  it('a reversal during the schema write of the autosave: the next cycle starts after the quiet period and goes contracts first', async () => {
    const { store } = readyStore();
    const fn = saves();
    const p = createPersistence({
      store,
      saveSchema: fn.saveSchema,
      saveContracts: fn.saveContracts,
      getAutosave: () => true,
    });
    renameSchema(store, 'R1');
    editContracts(store, 'Edited');
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    expect(fn.log).toEqual(['schema']);
    reverse(store);
    fn.finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(fn.log).toEqual(['schema']);
    expect(p.hasUnsavedChanges()).toBe(true);

    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    expect(fn.log).toEqual(['schema', 'contracts']);
    fn.finish();
    await vi.advanceTimersByTimeAsync(0);
    fn.finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(fn.log).toEqual(['schema', 'contracts', 'schema']);
    expect(p.status).toBe('saved');
    expect(store.getState().isDirty).toBe(false);
    p.dispose();
  });
});
