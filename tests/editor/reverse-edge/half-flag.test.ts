// Half-saved flag of a reversal, on the real store, history and writer. It stands while the saved schema and the saved
// contracts differ by any reversal step, in either direction, and clears when both are written in an agreed state.
import { describe, expect, it, vi } from 'vitest';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { contractsSchema, readyStore } from '@/editor/core/test-support';
import { createWriter } from '@/editor/persistence/writer';

function setup() {
  const { store } = readyStore();
  const calls: string[] = [];
  let schemaFailure: Error | null = null;
  let contractsFailure: Error | null = null;
  const writer = createWriter({
    store,
    saveSchema: vi.fn(async () => {
      calls.push('schema');

      if (schemaFailure) {
        throw schemaFailure;
      }
    }),
    saveContracts: vi.fn(async () => {
      calls.push('contracts');

      if (contractsFailure) {
        throw contractsFailure;
      }
    }),
  });
  const half = () => store.getState().hasHalfSavedLink;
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
    failSchema: (isOn: boolean) => {
      schemaFailure = isOn ? new Error('S fails') : null;

      return schemaFailure;
    },
    failContracts: (isOn: boolean) => {
      contractsFailure = isOn ? new Error('C fails') : null;

      return contractsFailure;
    },
  };
}

describe('SSD-749 symmetric linkedHalfSaved', () => {
  it('H1 (crit 1, M5): saved reversal undone, C written back, S fails -> true; next Save writes S only -> false, clean', async () => {
    const stage = setup();

    stage.reverse('in');
    expect(await stage.save()).toEqual(['contracts', 'schema']);
    expect(stage.half()).toBe(false);
    stage.store.getState().undo();
    stage.failSchema(true);
    expect(await stage.save()).toEqual(['contracts', 'schema']);
    expect(stage.half()).toBe(true);
    stage.failSchema(false);
    expect(await stage.save()).toEqual(['schema']);
    expect({
      half: stage.half(),
      dirty: stage.store.getState().isDirty,
      linked: stage.store.getState().hasUnsavedLink,
    }).toEqual({
      half: false,
      dirty: false,
      linked: false,
    });
  });

  it('H2 (no false flag): reverse -> save -> undo -> save, both ok: false at every checkpoint', async () => {
    const stage = setup();
    const seen: boolean[] = [];

    stage.reverse('in');
    seen.push(stage.half());
    await stage.save();
    seen.push(stage.half());
    stage.store.getState().undo();
    seen.push(stage.half());
    await stage.save();
    seen.push(stage.half());
    expect(seen).toEqual([false, false, false, false]);
    expect(stage.store.getState().isDirty).toBe(false);
  });

  it('H3 (no false flag): undo/redo series with a good Save after each step stays false', async () => {
    const stage = setup();
    const seen: boolean[] = [];

    stage.reverse('in');
    await stage.save();
    seen.push(stage.half());

    for (const step of ['undo', 'redo', 'undo', 'redo', 'undo'] as const) {
      stage.store.getState()[step]();
      const wrote = await stage.save();

      expect(wrote).toEqual(['contracts', 'schema']);
      seen.push(stage.half());
    }

    expect(seen).toEqual([false, false, false, false, false, false]);
  });

  it('H4 (no false flag): a reversal of an edge without contracts is a schema step: S fails or C fails, flag false', async () => {
    const stage = setup();

    stage.reverse('plain');
    stage.failSchema(true);
    stage.failContracts(true);
    await stage.save();
    expect(stage.half()).toBe(false);
    stage.failSchema(false);
    stage.failContracts(false);
    await stage.save();
    stage.store.getState().undo();
    stage.failSchema(true);
    await stage.save();
    expect({ half: stage.half(), linked: stage.store.getState().hasUnsavedLink }).toEqual({
      half: false,
      linked: false,
    });
  });

  it('H5 (crit 3): replaceSchema clears a flag of either side', async () => {
    for (const isMirrored of [false, true]) {
      const stage = setup();

      stage.reverse('in');

      if (isMirrored) {
        await stage.save();
        stage.store.getState().undo();
      }

      stage.failSchema(true);
      await stage.save();
      expect(stage.half()).toBe(true);
      const fresh: SchemaFile = { ...contractsSchema(), name: 'Other' };

      stage.store.getState().replaceSchema(fresh);
      expect({ isMirrored, half: stage.half() }).toEqual({ isMirrored, half: false });
    }
  });

  it('H6 (sets of equal size, different elements): C={r2}, S={r1} -> true; good Save -> false', async () => {
    const stage = setup();

    stage.reverse('in');
    await stage.save();
    stage.store.getState().undo();
    stage.reverse('elsewhere');
    stage.failSchema(true);
    expect(await stage.save()).toEqual(['contracts', 'schema']);
    expect(stage.half()).toBe(true);
    stage.failSchema(false);
    await stage.save();
    expect({ half: stage.half(), dirty: stage.store.getState().isDirty }).toEqual({
      half: false,
      dirty: false,
    });
  });

  it('H7 (two edges): halves on both edges; one good Save clears, the flag is not held by one edge', async () => {
    const stage = setup();

    stage.reverse('in');
    stage.failSchema(true);
    await stage.save();
    expect(stage.half()).toBe(true);
    stage.reverse('elsewhere');
    await stage.save();
    expect(stage.half()).toBe(true);
    stage.failSchema(false);
    await stage.save();
    expect(stage.half()).toBe(false);
  });

  it('H8 (both directions by the marks): only S marked -> true; only C marked -> true; both -> false', () => {
    for (const first of ['schema', 'contracts'] as const) {
      const stage = setup();

      stage.reverse('in');
      stage.store.getState().markSaved(first);
      expect({ first, half: stage.half() }).toEqual({ first, half: true });
      stage.store.getState().markSaved(first === 'schema' ? 'contracts' : 'schema');
      expect({ first, half: stage.half() }).toEqual({ first, half: false });
    }
  });
});
