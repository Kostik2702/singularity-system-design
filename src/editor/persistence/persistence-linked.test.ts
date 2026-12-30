import { promises as fsp } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEditorStore } from '@/editor/core/store';
import { contractsSchema, readyStore } from '@/editor/core/test-support';
import { AUTOSAVE_DELAY_MS, createPersistence } from './persistence';
import { createWriter } from './writer';
import { WriteFailure } from './fixtures-failure';

type Store = ReturnType<typeof createEditorStore>;

function reverse(store: Store) {
  expect(store.getState().dispatch({ type: 'reverseEdge', id: 'in' })).toEqual({ ok: true });
}

function renameSchema(store: Store, name: string) {
  return store.getState().dispatch({ type: 'renameSchema', name });
}

function editContracts(store: Store, title: string) {
  return store.getState().dispatch({
    type: 'setContractValue',
    edgeId: 'web',
    contractId: 'h1',
    path: ['title'],
    value: title,
  });
}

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

function flushMicrotasks() {
  return new Promise<void>((resolve) => setTimeout(resolve, 0));
}

function setup() {
  const { store } = readyStore();
  const mocks = saves();
  const writer = createWriter({
    store,
    saveSchema: mocks.saveSchema,
    saveContracts: mocks.saveContracts,
  });
  const afterWrite = vi.fn();

  return { store, mocks, writer, afterWrite };
}

describe('a linked step: the contracts first, the schema only after them', () => {
  it('writes the contracts, then the schema, and marks both saved', async () => {
    const { store, mocks, writer, afterWrite } = setup();

    reverse(store);
    expect(store.getState().hasUnsavedLink).toBe(true);

    writer.start(afterWrite);
    expect(mocks.log).toEqual(['contracts']);
    expect(mocks.saveSchema).not.toHaveBeenCalled();
    mocks.finish();
    await flushMicrotasks();
    expect(mocks.log).toEqual(['contracts', 'schema']);
    expect(store.getState().hasHalfSavedLink).toBe(true);
    mocks.finish();

    await expect(writer.inFlight).resolves.toBe(true);
    expect(store.getState()).toMatchObject({
      isDirty: false,
      hasUnsavedLink: false,
      hasHalfSavedLink: false,
    });
    expect(writer.lastError).toBeNull();
  });

  it('a refused contracts write: the schema is not called, stays dirty, the error is that of the contracts', async () => {
    const { store, mocks, writer, afterWrite } = setup();

    reverse(store);

    writer.start(afterWrite);
    mocks.fail('disk full');
    await expect(writer.inFlight).resolves.toBe(false);

    expect(mocks.saveSchema).not.toHaveBeenCalled();
    expect(afterWrite).toHaveBeenCalledWith(false);
    expect(writer.lastError?.message).toBe('disk full');
    expect(store.getState()).toMatchObject({
      hasUnsavedSchema: true,
      hasUnsavedContracts: true,
      hasUnsavedLink: true,
      hasHalfSavedLink: false,
    });
  });

  it('the repeat goes the contracts, then the schema again', async () => {
    const { store, mocks, writer, afterWrite } = setup();

    reverse(store);
    writer.start(afterWrite);
    mocks.fail('disk full');
    await writer.inFlight;

    writer.start(afterWrite);
    expect(mocks.log).toEqual(['contracts', 'contracts']);
    mocks.finish();
    await flushMicrotasks();
    expect(mocks.log).toEqual(['contracts', 'contracts', 'schema']);
    mocks.finish();
    await expect(writer.inFlight).resolves.toBe(true);
    expect(writer.lastError).toBeNull();
    expect(store.getState().isDirty).toBe(false);
  });

  it('a manifest that cannot be read refuses the contracts: not a byte of either part', async () => {
    const { store, mocks, writer, afterWrite } = setup();

    reverse(store);

    writer.start(afterWrite);
    mocks.fail('manifest_unreadable');
    await expect(writer.inFlight).resolves.toBe(false);

    expect(mocks.log).toEqual(['contracts']);
    expect(writer.lastError?.message).toBe('manifest_unreadable');
    expect(store.getState().isDirty).toBe(true);
  });

  it('contracts written, schema refused: the contracts are saved, the schema is not, half is saved until the schema is written', async () => {
    const { store, mocks, writer, afterWrite } = setup();

    reverse(store);

    writer.start(afterWrite);
    mocks.finish();
    await flushMicrotasks();
    mocks.fail('no space');
    await expect(writer.inFlight).resolves.toBe(false);

    expect(writer.lastError?.message).toBe('no space');
    expect(store.getState()).toMatchObject({
      hasUnsavedContracts: false,
      hasUnsavedSchema: true,
      hasUnsavedLink: true,
      hasHalfSavedLink: true,
    });

    // the repeat has nothing of the contracts to write: only the schema
    writer.start(afterWrite);
    expect(mocks.log).toEqual(['contracts', 'schema', 'schema']);
    mocks.finish();
    await expect(writer.inFlight).resolves.toBe(true);
    expect(writer.lastError).toBeNull();
    expect(store.getState()).toMatchObject({
      isDirty: false,
      hasUnsavedLink: false,
      hasHalfSavedLink: false,
    });
  });

  it('the schema edits made after the reversal wait for it and are written with it', async () => {
    const { store, mocks, writer, afterWrite } = setup();

    reverse(store);
    renameSchema(store, 'R2');
    const schema = store.getState().schema;

    writer.start(afterWrite);
    mocks.fail('disk full');
    await writer.inFlight;
    expect(mocks.saveSchema).not.toHaveBeenCalled();
    expect(store.getState().schema).toBe(schema);
    expect(store.getState().hasUnsavedSchema).toBe(true);
  });

  it('a contracts edit during the contracts write: the schema waits for the next cycle, which writes the contracts first', async () => {
    const { store, mocks, writer, afterWrite } = setup();

    reverse(store);

    writer.start(afterWrite);
    editContracts(store, 'Edited');
    mocks.finish();
    await expect(writer.inFlight).resolves.toBe(true);
    expect(mocks.log).toEqual(['contracts']);
    expect(writer.isDiskStale).toBe(true);
    expect(store.getState()).toMatchObject({ hasUnsavedContracts: true, hasUnsavedSchema: true });

    writer.start(afterWrite);
    expect(mocks.log).toEqual(['contracts', 'contracts']);
    mocks.finish();
    await flushMicrotasks();
    expect(mocks.log).toEqual(['contracts', 'contracts', 'schema']);
    mocks.finish();
    await expect(writer.inFlight).resolves.toBe(true);
    expect(store.getState().isDirty).toBe(false);
  });

  it('a schema edit during the schema write: the schema is not marked saved, the disk is stale', async () => {
    const { store, mocks, writer, afterWrite } = setup();

    reverse(store);

    writer.start(afterWrite);
    mocks.finish();
    await flushMicrotasks();
    renameSchema(store, 'R2');
    mocks.finish();
    await writer.inFlight;

    expect(writer.isDiskStale).toBe(true);
    expect(store.getState().hasUnsavedSchema).toBe(true);
    expect(store.getState().hasUnsavedContracts).toBe(false);
  });
});

describe('what the disk holds is known to the store (С-27)', () => {
  it('F2: the reversal undone during the contracts write: the disk holds it, linkedHalfSaved is set until the next cycle', async () => {
    const { store, mocks, writer, afterWrite } = setup();

    reverse(store);

    writer.start(afterWrite);
    store.getState().undo();
    mocks.finish();
    await expect(writer.inFlight).resolves.toBe(true);

    expect(mocks.log).toEqual(['contracts']);
    expect(store.getState()).toMatchObject({ hasHalfSavedLink: true, hasUnsavedLink: true });
    expect(writer.isDiskStale).toBe(true);

    // the next cycle writes the contracts without the reversal and the pair agrees again
    writer.start(afterWrite);
    mocks.finish();
    await expect(writer.inFlight).resolves.toBe(true);
    expect(mocks.log).toEqual(['contracts', 'contracts']);
    expect(store.getState()).toMatchObject({
      hasHalfSavedLink: false,
      hasUnsavedLink: false,
      isDirty: false,
    });
    expect(writer.isDiskStale).toBe(false);
  });

  it('F2: a contracts edit during the contracts write also leaves linkedHalfSaved set', async () => {
    const { store, mocks, writer, afterWrite } = setup();

    reverse(store);
    writer.start(afterWrite);
    editContracts(store, 'Edited');
    mocks.finish();
    await writer.inFlight;
    expect(store.getState()).toMatchObject({ hasHalfSavedLink: true, hasUnsavedContracts: true });
  });

  it('F2: without a reversal nothing is half saved after an edit during the write', async () => {
    const { store, mocks, writer, afterWrite } = setup();

    editContracts(store, 'One');
    writer.start(afterWrite);
    editContracts(store, 'Two');
    mocks.finish();
    await writer.inFlight;
    expect(store.getState()).toMatchObject({ hasHalfSavedLink: false, hasUnsavedLink: false });
  });

  it('F1: the contracts file written and only the stamp failed: half saved, the schema not written, the stamp repeated by the next cycle', async () => {
    const { store, mocks, writer, afterWrite } = setup();

    reverse(store);

    writer.start(afterWrite);
    mocks.calls[0]!.reject(new WriteFailure('stamp', { hasWrittenContracts: true }));
    await expect(writer.inFlight).resolves.toBe(false);

    expect(mocks.saveSchema).not.toHaveBeenCalled();
    expect(writer.lastError?.message).toBe('stamp');
    expect(store.getState()).toMatchObject({
      hasHalfSavedLink: true,
      hasUnsavedLink: true,
      hasUnsavedContracts: true,
      hasUnsavedSchema: true,
    });

    writer.start(afterWrite);
    expect(mocks.log).toEqual(['contracts', 'contracts']);
    mocks.finish();
    await flushMicrotasks();
    expect(mocks.log).toEqual(['contracts', 'contracts', 'schema']);
    mocks.finish();
    await expect(writer.inFlight).resolves.toBe(true);
    expect(store.getState()).toMatchObject({
      hasHalfSavedLink: false,
      hasUnsavedLink: false,
      isDirty: false,
    });
  });

  it('F1: a refusal that wrote nothing (no contractsWritten) leaves linkedHalfSaved unset', async () => {
    const { store, mocks, writer, afterWrite } = setup();

    reverse(store);
    writer.start(afterWrite);
    mocks.calls[0]!.reject(new WriteFailure('refused', { hasWrittenContracts: false }));
    await writer.inFlight;
    expect(store.getState().hasHalfSavedLink).toBe(false);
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
    const { store, mocks, writer, afterWrite } = setup();

    renameSchema(store, 'R1');
    editContracts(store, 'Edited');
    expect(store.getState().hasUnsavedLink).toBe(false);

    writer.start(afterWrite);
    expect(mocks.log).toEqual(['schema']);
    reverse(store);
    mocks.finish();
    await expect(writer.inFlight).resolves.toBe(true);
    expect(mocks.log).toEqual(['schema']);
    expect(mocks.saveContracts).not.toHaveBeenCalled();
    expect(store.getState()).toMatchObject({
      hasUnsavedContracts: true,
      hasUnsavedSchema: true,
      hasUnsavedLink: true,
    });

    writer.start(afterWrite);
    expect(mocks.log).toEqual(['schema', 'contracts']);
    mocks.finish();
    await flushMicrotasks();
    expect(mocks.log).toEqual(['schema', 'contracts', 'schema']);
    mocks.finish();
    await expect(writer.inFlight).resolves.toBe(true);
    expect(store.getState()).toMatchObject({
      isDirty: false,
      hasUnsavedLink: false,
      hasHalfSavedLink: false,
    });
  });

  it('with no reversal the old order stays: the schema, then the contracts of the same cycle', async () => {
    const { store, mocks, writer, afterWrite } = setup();

    renameSchema(store, 'R1');
    writer.start(afterWrite);
    editContracts(store, 'Edited');
    mocks.finish();
    await flushMicrotasks();
    expect(mocks.log).toEqual(['schema', 'contracts']);
    mocks.finish();
    await expect(writer.inFlight).resolves.toBe(true);
  });

  it('a failed schema does not stop the contracts when nothing is linked', async () => {
    const { store, mocks, writer, afterWrite } = setup();

    renameSchema(store, 'R1');
    editContracts(store, 'Edited');

    writer.start(afterWrite);
    mocks.fail('no space');
    await flushMicrotasks();
    expect(mocks.log).toEqual(['schema', 'contracts']);
    mocks.finish();
    await expect(writer.inFlight).resolves.toBe(false);
    expect(writer.lastError?.message).toBe('no space');
    expect(store.getState()).toMatchObject({ hasUnsavedSchema: true, hasUnsavedContracts: false });
  });
});

/** A real disk that holds the pair as the store does, and a writer whose stamp can be made to fail. */
async function openLinkedDisk(dir: string, stampFailure: () => Error) {
  const schemaFile = path.join(dir, 'schema.json');
  const contractsFile = path.join(dir, 'schema.contracts.json');
  const stamp = { isFailing: false };
  const calls: string[] = [];
  const { store } = readyStore();
  const writer = createWriter({
    store,
    saveSchema: async (schema) => {
      calls.push('schema');
      await fsp.writeFile(schemaFile, JSON.stringify(schema));
    },
    saveContracts: async (doc) => {
      calls.push('contracts');
      await fsp.writeFile(contractsFile, JSON.stringify(doc));

      if (stamp.isFailing) {
        throw stampFailure();
      }
    },
  });
  // the disk before the reversal: the pair as the store holds it
  const state0 = store.getState();

  await fsp.writeFile(schemaFile, JSON.stringify(state0.schema));
  await fsp.writeFile(contractsFile, JSON.stringify((state0.contracts as { doc: unknown }).doc));
  const schemaBefore = await fsp.readFile(schemaFile, 'utf8');
  const contractsBefore = await fsp.readFile(contractsFile, 'utf8');
  const direction = async () => {
    const schema = JSON.parse(await fsp.readFile(schemaFile, 'utf8')) as {
      edges: { id: string; from: { node: string } }[];
    };
    const contracts = JSON.parse(await fsp.readFile(contractsFile, 'utf8')) as {
      edges: Record<string, { direction?: string }[]>;
    };

    return {
      from: schema.edges.find((edge) => edge.id === 'in')!.from.node,
      dir: contracts.edges.in![0]!.direction,
    };
  };

  return {
    schemaFile,
    contractsFile,
    store,
    writer,
    calls,
    stamp,
    direction,
    schemaBefore,
    contractsBefore,
  };
}

describe('the part follows the disk after a write whose stamp failed (F5, F6)', () => {
  const stampFailure = () => new WriteFailure('stamp', { hasWrittenContracts: true });

  it('F5: a reversal written, the stamp failed, the reversal undone: the next save writes the contracts back', async () => {
    const dir = await fsp.mkdtemp(path.join(tmpdir(), 'ssd729-f5-'));

    try {
      const disk = await openLinkedDisk(dir, stampFailure);
      const { schemaFile, contractsFile, store, writer, calls, stamp, direction } = disk;
      const { schemaBefore, contractsBefore } = disk;

      const before = await direction();

      reverse(store);
      stamp.isFailing = true;
      writer.start(vi.fn());
      await expect(writer.inFlight).resolves.toBe(false);
      expect(store.getState()).toMatchObject({ hasHalfSavedLink: true, hasUnsavedLink: true });
      expect(await direction()).not.toEqual(before);

      stamp.isFailing = false;
      store.getState().undo();
      // the contracts on the disk are the reversed ones: the part is dirty although the state is the saved one
      expect(store.getState()).toMatchObject({
        isDirty: true,
        hasUnsavedContracts: true,
        hasUnsavedSchema: false,
      });

      calls.length = 0;
      writer.start(vi.fn());
      await expect(writer.inFlight).resolves.toBe(true);

      expect(calls).toEqual(['contracts']);
      expect(await direction()).toEqual(before);
      expect(await fsp.readFile(schemaFile, 'utf8')).toBe(schemaBefore);
      expect(await fsp.readFile(contractsFile, 'utf8')).toBe(contractsBefore);
      expect(store.getState()).toMatchObject({
        isDirty: false,
        hasUnsavedSchema: false,
        hasUnsavedContracts: false,
        hasUnsavedLink: false,
        hasHalfSavedLink: false,
      });
    } finally {
      await fsp.rm(dir, { recursive: true, force: true });
    }
  });

  it('F5: the reversal undone during the write whose stamp then failed: the part is dirty, the next cycle writes it back', async () => {
    const { store, mocks, writer, afterWrite } = setup();

    reverse(store);
    writer.start(afterWrite);
    store.getState().undo();
    expect(store.getState().hasUnsavedContracts).toBe(false);
    mocks.calls[0]!.reject(stampFailure());
    await expect(writer.inFlight).resolves.toBe(false);

    expect(store.getState()).toMatchObject({ hasUnsavedContracts: true, isDirty: true });

    writer.start(afterWrite);
    expect(mocks.log).toEqual(['contracts', 'contracts']);
    mocks.finish();
    await expect(writer.inFlight).resolves.toBe(true);
    expect(mocks.saveSchema).not.toHaveBeenCalled();
    expect(store.getState()).toMatchObject({
      isDirty: false,
      hasHalfSavedLink: false,
      hasUnsavedLink: false,
    });
  });

  it('after the stamp failed and no undo the part stays dirty: the next save repeats the contracts and then writes the schema', async () => {
    const { store, mocks, writer, afterWrite } = setup();

    reverse(store);
    writer.start(afterWrite);
    mocks.calls[0]!.reject(stampFailure());
    await writer.inFlight;
    expect(store.getState()).toMatchObject({ hasUnsavedContracts: true, hasHalfSavedLink: true });

    writer.start(afterWrite);
    mocks.finish();
    await flushMicrotasks();
    mocks.finish();
    await expect(writer.inFlight).resolves.toBe(true);
    expect(mocks.log).toEqual(['contracts', 'contracts', 'schema']);
    expect(store.getState()).toMatchObject({ isDirty: false, hasHalfSavedLink: false });
  });

  it('a refusal that wrote nothing does not move the saved position: an undo leaves the part clean', async () => {
    const { store, mocks, writer, afterWrite } = setup();

    reverse(store);
    writer.start(afterWrite);
    mocks.calls[0]!.reject(new WriteFailure('refused', { hasWrittenContracts: false }));
    await writer.inFlight;
    store.getState().undo();
    expect(store.getState()).toMatchObject({ isDirty: false, hasUnsavedContracts: false });
  });

  it('F6: the schema replaced during the contracts write that then failed after the file: the new schema has no linked flags', async () => {
    const { store, mocks, writer, afterWrite } = setup();

    reverse(store);
    writer.start(afterWrite);
    store.getState().replaceSchema({ ...contractsSchema(), name: 'Other' });
    mocks.calls[0]!.reject(stampFailure());
    await writer.inFlight;

    expect(store.getState()).toMatchObject({
      hasHalfSavedLink: false,
      hasUnsavedLink: false,
      isDirty: false,
    });
  });
});

describe('the saved halves of a linked step on a real disk, in either direction (С-27)', () => {
  interface Pair {
    from: string;
    dir: string | undefined;
  }

  async function createHarness(prefix: string) {
    const dir = await fsp.mkdtemp(path.join(tmpdir(), prefix));
    const schemaFile = path.join(dir, 'schema.json');
    const contractsFile = path.join(dir, 'schema.contracts.json');
    const fail = { schema: false };
    const calls: string[] = [];
    const { store } = readyStore();
    const writer = createWriter({
      store,
      saveSchema: async (schema) => {
        calls.push('schema');

        if (fail.schema) {
          throw new Error('schema refused');
        }

        await fsp.writeFile(schemaFile, JSON.stringify(schema));
      },
      saveContracts: async (doc) => {
        calls.push('contracts');
        await fsp.writeFile(contractsFile, JSON.stringify(doc));
      },
    });
    const state0 = store.getState();

    await fsp.writeFile(schemaFile, JSON.stringify(state0.schema));
    await fsp.writeFile(contractsFile, JSON.stringify((state0.contracts as { doc: unknown }).doc));
    const pair = async (): Promise<Pair> => {
      const schema = JSON.parse(await fsp.readFile(schemaFile, 'utf8')) as {
        edges: { id: string; from: { node: string } }[];
      };
      const contracts = JSON.parse(await fsp.readFile(contractsFile, 'utf8')) as {
        edges: Record<string, { direction?: string }[]>;
      };

      return {
        from: schema.edges.find((edge) => edge.id === 'in')!.from.node,
        dir: contracts.edges.in![0]!.direction,
      };
    };

    const save = async () => {
      writer.start(vi.fn());

      return writer.inFlight;
    };

    return { dir, store, fail, calls, pair, save };
  }

  async function expectReversalSaved(harness: Awaited<ReturnType<typeof createHarness>>) {
    const forward = await harness.pair();

    reverse(harness.store);
    await expect(harness.save()).resolves.toBe(true);
    const reversed = await harness.pair();

    expect(reversed).not.toEqual(forward);
    expect(harness.store.getState().hasHalfSavedLink).toBe(false);

    return { forward, reversed };
  }

  it('a saved reversal undone, the contracts written back, the schema refused: half saved, the leave is not offered; the next save writes the schema', async () => {
    const harness = await createHarness('ssd743-m5-');

    try {
      const { forward, reversed } = await expectReversalSaved(harness);

      harness.store.getState().undo();
      harness.fail.schema = true;
      harness.calls.length = 0;
      await expect(harness.save()).resolves.toBe(false);
      expect(harness.calls).toEqual(['contracts', 'schema']);
      const split = await harness.pair();

      expect(split).toEqual({ dir: forward.dir, from: reversed.from });
      expect(harness.store.getState()).toMatchObject({
        hasHalfSavedLink: true,
        hasUnsavedLink: true,
      });

      harness.fail.schema = false;
      harness.calls.length = 0;
      await expect(harness.save()).resolves.toBe(true);
      expect(harness.calls).toEqual(['schema']);
      expect(await harness.pair()).toEqual(forward);
      expect(harness.store.getState()).toMatchObject({
        isDirty: false,
        hasHalfSavedLink: false,
        hasUnsavedLink: false,
      });
    } finally {
      await fsp.rm(harness.dir, { recursive: true, force: true });
    }
  });

  it('a reversal, a save, an undo, a save (both succeed): never half saved', async () => {
    const harness = await createHarness('ssd743-clean-');

    try {
      reverse(harness.store);
      await expect(harness.save()).resolves.toBe(true);
      expect(harness.store.getState().hasHalfSavedLink).toBe(false);
      harness.store.getState().undo();
      expect(harness.store.getState().hasHalfSavedLink).toBe(false);
      await expect(harness.save()).resolves.toBe(true);
      expect(harness.store.getState()).toMatchObject({ isDirty: false, hasHalfSavedLink: false });
    } finally {
      await fsp.rm(harness.dir, { recursive: true, force: true });
    }
  });

  it('a step of the schema alone never sets it, and replacing the schema clears it', async () => {
    const harness = await createHarness('ssd743-reset-');

    try {
      renameSchema(harness.store, 'Renamed');
      await expect(harness.save()).resolves.toBe(true);
      harness.store.getState().undo();
      harness.fail.schema = true;
      await expect(harness.save()).resolves.toBe(false);
      expect(harness.store.getState().hasHalfSavedLink).toBe(false);

      harness.fail.schema = false;
      reverse(harness.store);
      await expect(harness.save()).resolves.toBe(true);
      harness.store.getState().undo();
      harness.fail.schema = true;
      await expect(harness.save()).resolves.toBe(false);
      expect(harness.store.getState().hasHalfSavedLink).toBe(true);
      harness.store.getState().replaceSchema({ ...contractsSchema(), name: 'Other' });
      expect(harness.store.getState()).toMatchObject({
        hasHalfSavedLink: false,
        hasUnsavedLink: false,
      });
    } finally {
      await fsp.rm(harness.dir, { recursive: true, force: true });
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
    const mocks = saves();
    const persistence = createPersistence({
      store,
      saveSchema: mocks.saveSchema,
      saveContracts: mocks.saveContracts,
      isAutosaveOn: () => true,
    });

    reverse(store);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    expect(mocks.log).toEqual(['contracts']);
    mocks.fail('disk full');
    await vi.advanceTimersByTimeAsync(0);
    expect(persistence.status).toBe('error');
    expect(persistence.lastError?.message).toBe('disk full');
    expect(mocks.saveSchema).not.toHaveBeenCalled();

    const saving = persistence.save();

    expect(mocks.log).toEqual(['contracts', 'contracts']);
    mocks.finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.log).toEqual(['contracts', 'contracts', 'schema']);
    mocks.finish();
    await saving;
    expect(persistence.status).toBe('saved');
    expect(persistence.lastError).toBeNull();
    expect(store.getState().isDirty).toBe(false);
    persistence.dispose();
  });

  it('a reversal during the schema write of the autosave: the next cycle starts after the quiet period and goes contracts first', async () => {
    const { store } = readyStore();
    const mocks = saves();
    const persistence = createPersistence({
      store,
      saveSchema: mocks.saveSchema,
      saveContracts: mocks.saveContracts,
      isAutosaveOn: () => true,
    });

    renameSchema(store, 'R1');
    editContracts(store, 'Edited');
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    expect(mocks.log).toEqual(['schema']);
    reverse(store);
    mocks.finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.log).toEqual(['schema']);
    expect(persistence.hasUnsavedChanges()).toBe(true);

    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    expect(mocks.log).toEqual(['schema', 'contracts']);
    mocks.finish();
    await vi.advanceTimersByTimeAsync(0);
    mocks.finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.log).toEqual(['schema', 'contracts', 'schema']);
    expect(persistence.status).toBe('saved');
    expect(store.getState().isDirty).toBe(false);
    persistence.dispose();
  });
});
