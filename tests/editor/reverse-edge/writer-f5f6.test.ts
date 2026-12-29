// SSD-733 E: transferred from the SSD-742c acceptance copy (tests/editor/ssd742c-writer-f5f6.test.ts) without changing the oracles.
// SSD-742c unit level with the real store and history: F5/F6 of SSD-729 (return 2).
// Oracles: architecture.md С-27 / 7.6 (half = saved C after a linked step, saved S before it); lead decision Q2:
// the dirtiness of C follows the disk. A store whose epoch changed or whose contracts are not ready gets no mark.
import { describe, expect, it, vi } from 'vitest';
import type { SchemaFile } from '../../../src/common/types/model/schema/schema';
import { contractsSchema, readyStore } from '../../../src/editor/core/test-support';
import { createWriter } from '../../../src/editor/persistence/writer';

function gate() {
  let resolve!: () => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });

  return { promise, resolve, reject };
}

function setup() {
  const { store } = readyStore();
  const calls: string[] = [];
  let cGate: ReturnType<typeof gate> | null = null;
  let sHook: (() => void) | null = null;
  let sFail: Error | null = null;
  let cFail: unknown = null;
  const writer = createWriter({
    store,
    saveSchema: vi.fn(async () => {
      calls.push('schema');

      if (sHook) {
        const h = sHook;

        sHook = null;
        h();
      }

      if (sFail) {
        throw sFail;
      }
    }),
    saveContracts: vi.fn(async () => {
      calls.push('contracts');

      if (cGate) {
        await cGate.promise;
      }

      if (cFail) {
        throw cFail;
      }
    }),
  });
  const flags = () => {
    const s = store.getState();

    return {
      half: s.linkedHalfSaved,
      linked: s.linkedUnsaved,
      s: s.schemaDirty,
      c: s.contractsDirty,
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
    holdC: () => (cGate = gate()),
    onS: (h: () => void) => (sHook = h),
    failS: (e: Error | null) => (sFail = e),
    failC: (e: unknown) => (cFail = e),
    reverse: () =>
      expect(store.getState().dispatch({ type: 'reverseEdge', id: 'in' })).toEqual({ ok: true }),
  };
}

const stamp = () => Object.assign(new Error('stamp'), { contractsWritten: true });

describe('SSD-742c writer F5/F6', () => {
  it('U1 (F6 epoch only): the epoch changes during a C write that fails with contractsWritten:true, contracts stay ready -> no mark', async () => {
    const t = setup();

    t.reverse();
    const g = t.holdC();

    t.failC(stamp());
    const run = t.cycle();

    await Promise.resolve();
    t.store.setState({ schemaEpoch: t.store.getState().schemaEpoch + 1 });
    expect(t.store.getState().contracts.kind).toBe('ready');
    g.resolve();
    await run;
    expect(t.flags()).toMatchObject({ half: false });
  });

  it('U2 (F6 ready only): contracts leave ready during the C write, same epoch -> no mark', async () => {
    const t = setup();

    t.reverse();
    const g = t.holdC();

    t.failC(stamp());
    const run = t.cycle();

    await Promise.resolve();
    t.store.setState({ contracts: { kind: 'unloaded' } });
    g.resolve();
    await run;
    expect(t.flags()).toMatchObject({ half: false });
  });

  it('U3 (F6 control): same epoch, contracts ready -> the mark applies (half on, C dirty)', async () => {
    const t = setup();

    t.reverse();
    const g = t.holdC();

    t.failC(stamp());
    const run = t.cycle();

    await Promise.resolve();
    g.resolve();
    await run;
    expect(t.flags()).toEqual({ half: true, linked: true, s: true, c: true });
  });

  it('U4 (F5 unrecorded holds): F1 without undo -> C dirty, isDirty; markSaved clears it after a good cycle', async () => {
    const t = setup();

    t.reverse();
    t.failC(stamp());
    await t.cycle();
    expect({ c: t.flags().c, dirty: t.store.getState().isDirty }).toEqual({ c: true, dirty: true });
    t.failC(null);
    await expect(t.cycle()).resolves.toBe(true);
    expect(t.calls).toEqual(['contracts', 'contracts', 'schema']);
    expect({ ...t.flags(), dirty: t.store.getState().isDirty }).toEqual({
      half: false,
      linked: false,
      s: false,
      c: false,
      dirty: false,
    });
  });

  it('U5 (F5): F1 -> undo -> C dirty, S clean; the next cycle writes only C and everything is clean', async () => {
    const t = setup();

    t.reverse();
    t.failC(stamp());
    await t.cycle();
    t.store.getState().undo();
    expect(t.flags()).toEqual({ half: true, linked: true, s: false, c: true });
    t.failC(null);
    await expect(t.cycle()).resolves.toBe(true);
    expect(t.calls).toEqual(['contracts', 'contracts']);
    expect({ ...t.flags(), dirty: t.store.getState().isDirty }).toEqual({
      half: false,
      linked: false,
      s: false,
      c: false,
      dirty: false,
    });
  });

  it('U6 (F5, undo DURING the C write, stamp fails): the written state is the pre-undo one -> C dirty, next cycle writes C back', async () => {
    const t = setup();

    t.reverse();
    const g = t.holdC();

    t.failC(stamp());
    const run = t.cycle();

    await Promise.resolve();
    t.store.getState().undo();
    g.resolve();
    await run;
    expect(t.flags()).toEqual({ half: true, linked: true, s: false, c: true });
    t.failC(null);
    await expect(t.cycle()).resolves.toBe(true);
    expect({ ...t.flags(), dirty: t.store.getState().isDirty }).toEqual({
      half: false,
      linked: false,
      s: false,
      c: false,
      dirty: false,
    });
  });

  it('U7 (negative, no written): the part changed during a GOOD C write (no throw) -> dirty positions do not move to the written state', async () => {
    const t = setup();

    t.reverse();
    const g = t.holdC();
    const run = t.cycle();

    await Promise.resolve();
    t.store.getState().undo();
    g.resolve();
    await run;
    // after the undo the current C equals the saved C of before the cycle; with no `written` it stays clean by stamp
    expect(t.flags()).toMatchObject({ half: true, c: false });
  });
  it('U8 (reset): F1 leaves C unrecorded, then the schema is replaced -> the new schema is clean (no phantom dirty)', async () => {
    const t = setup();

    t.reverse();
    t.failC(stamp());
    await t.cycle();
    expect(t.flags().c).toBe(true);
    t.store.getState().replaceSchema({ ...contractsSchema(), name: 'Other' } as SchemaFile);
    expect({ ...t.flags(), dirty: t.store.getState().isDirty }).toEqual({
      half: false,
      linked: false,
      s: false,
      c: false,
      dirty: false,
    });
  });
});
