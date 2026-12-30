// SSD-733 E: transferred from the SSD-742c acceptance copy (tests/editor/ssd742c-writer-f5f6.test.ts) without changing the oracles.
// SSD-742c unit level with the real store and history: F5/F6 of SSD-729 (return 2).
// Oracles: architecture.md С-27 / 7.6 (half = saved C after a linked step, saved S before it); lead decision Q2:
// the dirtiness of C follows the disk. A store whose epoch changed or whose contracts are not ready gets no mark.
import { describe, expect, it, vi } from 'vitest';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { contractsSchema, readyStore } from '@/editor/core/test-support';
import { createWriter } from '@/editor/persistence/writer';

function createGate() {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((fulfil, refuse) => {
    resolve = fulfil;
    reject = refuse;
  });

  return { promise, resolve, reject };
}

function setup() {
  const { store } = readyStore();
  const calls: string[] = [];
  let contractsGate: ReturnType<typeof createGate> | null = null;
  let schemaHook: (() => void) | null = null;
  let schemaFailure: Error | null = null;
  let contractsFailure: unknown = null;
  const writer = createWriter({
    store,
    saveSchema: vi.fn(async () => {
      calls.push('schema');

      if (schemaHook) {
        const hook = schemaHook;

        schemaHook = null;
        hook();
      }

      if (schemaFailure) {
        throw schemaFailure;
      }
    }),
    saveContracts: vi.fn(async () => {
      calls.push('contracts');

      if (contractsGate) {
        await contractsGate.promise;
      }

      if (contractsFailure) {
        throw contractsFailure;
      }
    }),
  });
  const flags = () => {
    const state = store.getState();

    return {
      half: state.hasHalfSavedLink,
      linked: state.hasUnsavedLink,
      s: state.hasUnsavedSchema,
      hasUnsavedContracts: state.hasUnsavedContracts,
    };
  };

  const cycle = async () => {
    writer.start(() => {});

    return writer.inFlight;
  };

  return {
    store,
    writer,
    calls,
    flags,
    cycle,
    holdContracts: () => {
      contractsGate = createGate();

      return contractsGate;
    },
    onS: (hook: () => void) => {
      schemaHook = hook;

      return schemaHook;
    },
    failS: (error: Error | null) => {
      schemaFailure = error;

      return schemaFailure;
    },
    failContracts: (error: unknown) => {
      contractsFailure = error;

      return contractsFailure;
    },
    reverse: () =>
      expect(store.getState().dispatch({ type: 'reverseEdge', id: 'in' })).toEqual({ ok: true }),
  };
}

function stamp() {
  return Object.assign(new Error('stamp'), { hasWrittenContracts: true });
}

describe('SSD-742c writer F5/F6', () => {
  it('U1 (F6 epoch only): the epoch changes during a C write that fails with contractsWritten:true, contracts stay ready -> no mark', async () => {
    const stage = setup();

    stage.reverse();
    const gate = stage.holdContracts();

    stage.failContracts(stamp());
    const run = stage.cycle();

    await Promise.resolve();
    stage.store.setState({ schemaEpoch: stage.store.getState().schemaEpoch + 1 });
    expect(stage.store.getState().contracts.kind).toBe('ready');
    gate.resolve();
    await run;
    expect(stage.flags()).toMatchObject({ half: false });
  });

  it('U2 (F6 ready only): contracts leave ready during the C write, same epoch -> no mark', async () => {
    const stage = setup();

    stage.reverse();
    const gate = stage.holdContracts();

    stage.failContracts(stamp());
    const run = stage.cycle();

    await Promise.resolve();
    stage.store.setState({ contracts: { kind: 'unloaded' } });
    gate.resolve();
    await run;
    expect(stage.flags()).toMatchObject({ half: false });
  });

  it('U3 (F6 control): same epoch, contracts ready -> the mark applies (half on, C dirty)', async () => {
    const stage = setup();

    stage.reverse();
    const gate = stage.holdContracts();

    stage.failContracts(stamp());
    const run = stage.cycle();

    await Promise.resolve();
    gate.resolve();
    await run;
    expect(stage.flags()).toEqual({ half: true, linked: true, s: true, hasUnsavedContracts: true });
  });

  it('U4 (F5 unrecorded holds): F1 without undo -> C dirty, isDirty; markSaved clears it after a good cycle', async () => {
    const stage = setup();

    stage.reverse();
    stage.failContracts(stamp());
    await stage.cycle();
    expect({
      hasUnsavedContracts: stage.flags().hasUnsavedContracts,
      dirty: stage.store.getState().isDirty,
    }).toEqual({
      hasUnsavedContracts: true,
      dirty: true,
    });
    stage.failContracts(null);
    await expect(stage.cycle()).resolves.toBe(true);
    expect(stage.calls).toEqual(['contracts', 'contracts', 'schema']);
    expect({ ...stage.flags(), dirty: stage.store.getState().isDirty }).toEqual({
      half: false,
      linked: false,
      s: false,
      hasUnsavedContracts: false,
      dirty: false,
    });
  });

  it('U5 (F5): F1 -> undo -> C dirty, S clean; the next cycle writes only C and everything is clean', async () => {
    const stage = setup();

    stage.reverse();
    stage.failContracts(stamp());
    await stage.cycle();
    stage.store.getState().undo();
    expect(stage.flags()).toEqual({
      half: true,
      linked: true,
      s: false,
      hasUnsavedContracts: true,
    });
    stage.failContracts(null);
    await expect(stage.cycle()).resolves.toBe(true);
    expect(stage.calls).toEqual(['contracts', 'contracts']);
    expect({ ...stage.flags(), dirty: stage.store.getState().isDirty }).toEqual({
      half: false,
      linked: false,
      s: false,
      hasUnsavedContracts: false,
      dirty: false,
    });
  });

  it('U6 (F5, undo DURING the C write, stamp fails): the written state is the pre-undo one -> C dirty, next cycle writes C back', async () => {
    const stage = setup();

    stage.reverse();
    const gate = stage.holdContracts();

    stage.failContracts(stamp());
    const run = stage.cycle();

    await Promise.resolve();
    stage.store.getState().undo();
    gate.resolve();
    await run;
    expect(stage.flags()).toEqual({
      half: true,
      linked: true,
      s: false,
      hasUnsavedContracts: true,
    });
    stage.failContracts(null);
    await expect(stage.cycle()).resolves.toBe(true);
    expect({ ...stage.flags(), dirty: stage.store.getState().isDirty }).toEqual({
      half: false,
      linked: false,
      s: false,
      hasUnsavedContracts: false,
      dirty: false,
    });
  });

  it('U7 (negative, no written): the part changed during a GOOD C write (no throw) -> dirty positions do not move to the written state', async () => {
    const stage = setup();

    stage.reverse();
    const gate = stage.holdContracts();
    const run = stage.cycle();

    await Promise.resolve();
    stage.store.getState().undo();
    gate.resolve();
    await run;
    // after the undo the current C equals the saved C of before the cycle; with no `isWritten` it stays clean by stamp
    expect(stage.flags()).toMatchObject({ half: true, hasUnsavedContracts: false });
  });
  it('U8 (reset): F1 leaves C unrecorded, then the schema is replaced -> the new schema is clean (no phantom dirty)', async () => {
    const stage = setup();

    stage.reverse();
    stage.failContracts(stamp());
    await stage.cycle();
    expect(stage.flags().hasUnsavedContracts).toBe(true);
    stage.store.getState().replaceSchema({ ...contractsSchema(), name: 'Other' } as SchemaFile);
    expect({ ...stage.flags(), dirty: stage.store.getState().isDirty }).toEqual({
      half: false,
      linked: false,
      s: false,
      hasUnsavedContracts: false,
      dirty: false,
    });
  });
});
