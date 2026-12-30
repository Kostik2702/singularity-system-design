import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@/editor/core/contract-commands';
import { emptySchema } from '@/model';
import { createEditorStore } from '@/editor/core/store';
import { createPersistence } from './persistence';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function stage(gone: boolean) {
  const store = createEditorStore(emptySchema({ id: 's', name: 'A', kind: 'architecture' }));
  const saveSchema = vi.fn<(...args: unknown[]) => Promise<unknown>>(() => Promise.resolve());
  const persistence = createPersistence({
    store,
    saveSchema,
    saveContracts: () => Promise.resolve(),
    isAutosaveOn: () => false,
    isGone: () => gone,
  });

  return { store, saveSchema, persistence };
}

describe('the save of a schema that is gone (SSD-835, FR-20)', () => {
  it('writes it though nothing is edited, and tells the write so', async () => {
    const s = stage(true);

    await s.persistence.save();
    expect(s.saveSchema.mock.calls).toEqual([[s.store.getState().schema, true]]);
    expect(s.persistence.status).toBe('saved');
  });

  it('writes nothing when the schema is not gone', async () => {
    const s = stage(false);

    await s.persistence.save();
    expect(s.saveSchema).not.toHaveBeenCalled();
  });

  it('saves an edited one as usual', async () => {
    const s = stage(true);

    s.store.getState().dispatch({ type: 'renameSchema', name: 'B' });
    await s.persistence.save();
    expect(s.saveSchema.mock.calls).toEqual([[s.store.getState().schema]]);
  });

  it('keeps a refused one unsaved, and the next save asks the same', async () => {
    const s = stage(true);

    s.saveSchema.mockRejectedValueOnce(new Error('disk'));
    await s.persistence.save();
    expect(s.persistence.status).toBe('error');
    await s.persistence.save();
    expect(s.saveSchema.mock.calls.at(-1)).toEqual([s.store.getState().schema, true]);
    expect(s.persistence.status).toBe('saved');
  });

  it('once it passed, the next write of the contracts is not the one of that press', async () => {
    const store = createEditorStore(emptySchema({ id: 's', name: 'A', kind: 'architecture' }));
    const saveContracts = vi.fn<(...args: unknown[]) => Promise<unknown>>(() => Promise.resolve());
    const persistence = createPersistence({
      store,
      saveSchema: () => Promise.resolve({ isSheetKept: true }),
      saveContracts,
      isAutosaveOn: () => false,
      isGone: () => true,
    });

    // saved while the contracts are not loaded
    await persistence.save();
    store.getState().settleContractsLoad(store.getState().beginContractsLoad(), {
      kind: 'absent',
      path: 's.contracts.json',
    });
    await persistence.bringContracts();
    expect(saveContracts.mock.calls.map((call) => call.slice(1))).toEqual([[true]]);
  });

  it('a second press while it is written adds nothing', async () => {
    const s = stage(true);

    await Promise.all([s.persistence.save(), s.persistence.save()]);
    expect(s.saveSchema).toHaveBeenCalledTimes(1);
  });
});
