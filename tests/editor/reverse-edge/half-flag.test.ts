// SSD-733 E: transferred from the SSD-749 acceptance copy (tests/editor/ssd749-half-flag.test.ts) without changing the oracles.
// SSD-749 (T-full check of SSD-743): the symmetric half flag, unit level with the real store, history and writer.
// Oracle (lead's decision in the SSD-743 brief, architecture.md С-27): linkedHalfSaved = the saved states of C and S
// lie on different sides of at least one reversal step, in EITHER direction (symmetric difference of the saved
// applied reversals is non-empty); cleared when both parts are written in an agreed state. Never from the code.
import { describe, expect, it, vi } from 'vitest';
import type { SchemaFile } from '../../../src/common/types/model/schema/schema';
import { contractsSchema, readyStore } from '../../../src/editor/core/test-support';
import { createWriter } from '../../../src/editor/persistence/writer';

function setup() {
  const { store } = readyStore();
  const calls: string[] = [];
  let sFail: Error | null = null;
  let cFail: Error | null = null;
  const writer = createWriter({
    store,
    saveSchema: vi.fn(async () => {
      calls.push('schema');

      if (sFail) {
        throw sFail;
      }
    }),
    saveContracts: vi.fn(async () => {
      calls.push('contracts');

      if (cFail) {
        throw cFail;
      }
    }),
  });
  const half = () => store.getState().linkedHalfSaved;
  const save = async () => {
    calls.length = 0;
    writer.start(() => {});
    await writer.inFlight;

    return [...calls];
  };

  const reverse = (id: string) =>
    expect(store.getState().dispatch({ type: 'reverseEdge', id })).toEqual({ ok: true });

  return {
    store,
    half,
    save,
    reverse,
    failS: (on: boolean) => (sFail = on ? new Error('S fails') : null),
    failC: (on: boolean) => (cFail = on ? new Error('C fails') : null),
  };
}

describe('SSD-749 symmetric linkedHalfSaved', () => {
  it('H1 (crit 1, M5): saved reversal undone, C written back, S fails -> true; next Save writes S only -> false, clean', async () => {
    const t = setup();

    t.reverse('in');
    expect(await t.save()).toEqual(['contracts', 'schema']);
    expect(t.half()).toBe(false);
    t.store.getState().undo();
    t.failS(true);
    expect(await t.save()).toEqual(['contracts', 'schema']);
    expect(t.half()).toBe(true);
    t.failS(false);
    expect(await t.save()).toEqual(['schema']);
    expect({
      half: t.half(),
      dirty: t.store.getState().isDirty,
      linked: t.store.getState().linkedUnsaved,
    }).toEqual({
      half: false,
      dirty: false,
      linked: false,
    });
  });

  it('H2 (no false flag): reverse -> save -> undo -> save, both ok: false at every checkpoint', async () => {
    const t = setup();
    const seen: boolean[] = [];

    t.reverse('in');
    seen.push(t.half());
    await t.save();
    seen.push(t.half());
    t.store.getState().undo();
    seen.push(t.half());
    await t.save();
    seen.push(t.half());
    expect(seen).toEqual([false, false, false, false]);
    expect(t.store.getState().isDirty).toBe(false);
  });

  it('H3 (no false flag): undo/redo series with a good Save after each step stays false', async () => {
    const t = setup();
    const seen: boolean[] = [];

    t.reverse('in');
    await t.save();
    seen.push(t.half());

    for (const step of ['undo', 'redo', 'undo', 'redo', 'undo'] as const) {
      t.store.getState()[step]();
      const wrote = await t.save();

      expect(wrote).toEqual(['contracts', 'schema']);
      seen.push(t.half());
    }

    expect(seen).toEqual([false, false, false, false, false, false]);
  });

  it('H4 (no false flag): a reversal of an edge without contracts is a schema step: S fails or C fails, flag false', async () => {
    const t = setup();

    t.reverse('plain');
    t.failS(true);
    t.failC(true);
    await t.save();
    expect(t.half()).toBe(false);
    t.failS(false);
    t.failC(false);
    await t.save();
    t.store.getState().undo();
    t.failS(true);
    await t.save();
    expect({ half: t.half(), linked: t.store.getState().linkedUnsaved }).toEqual({
      half: false,
      linked: false,
    });
  });

  it('H5 (crit 3): replaceSchema clears a flag of either side', async () => {
    for (const mirror of [false, true]) {
      const t = setup();

      t.reverse('in');

      if (mirror) {
        await t.save();
        t.store.getState().undo();
      }

      t.failS(true);
      await t.save();
      expect(t.half()).toBe(true);
      const fresh: SchemaFile = { ...contractsSchema(), name: 'Other' };

      t.store.getState().replaceSchema(fresh);
      expect({ mirror, half: t.half() }).toEqual({ mirror, half: false });
    }
  });

  it('H6 (sets of equal size, different elements): C={r2}, S={r1} -> true; good Save -> false', async () => {
    const t = setup();

    t.reverse('in');
    await t.save();
    t.store.getState().undo();
    t.reverse('elsewhere');
    t.failS(true);
    expect(await t.save()).toEqual(['contracts', 'schema']);
    expect(t.half()).toBe(true);
    t.failS(false);
    await t.save();
    expect({ half: t.half(), dirty: t.store.getState().isDirty }).toEqual({
      half: false,
      dirty: false,
    });
  });

  it('H7 (two edges): halves on both edges; one good Save clears, the flag is not held by one edge', async () => {
    const t = setup();

    t.reverse('in');
    t.failS(true);
    await t.save();
    expect(t.half()).toBe(true);
    t.reverse('elsewhere');
    await t.save();
    expect(t.half()).toBe(true);
    t.failS(false);
    await t.save();
    expect(t.half()).toBe(false);
  });

  it('H8 (both directions by the marks): only S marked -> true; only C marked -> true; both -> false', () => {
    for (const first of ['schema', 'contracts'] as const) {
      const t = setup();

      t.reverse('in');
      t.store.getState().markSaved(first);
      expect({ first, half: t.half() }).toEqual({ first, half: true });
      t.store.getState().markSaved(first === 'schema' ? 'contracts' : 'schema');
      expect({ first, half: t.half() }).toEqual({ first, half: false });
    }
  });
});
