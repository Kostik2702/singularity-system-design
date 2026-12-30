import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import { emptyContractsFile } from '@/model/contracts';
import { contractsDoc, http, readyStore } from '@/editor/core/test-support';
import { AUTOSAVE_DELAY_MS, createPersistence } from './persistence';
import { createWriter } from './writer';

// SSD-931: contracts that did not go beside the returned record of the schema stay unsaved until a write of them

type Store = ReturnType<typeof readyStore>['store'];
/** One answer of a save: resolves with `ok`, or rejects with an error that carries `fail`. */
type Step = { ok?: object; fail?: object; during?: () => void };

const editContracts = (store: Store) =>
  store.getState().dispatch({
    type: 'setContractValue',
    edgeId: 'web',
    contractId: 'h1',
    path: ['title'],
    value: 'Edited',
  });
const editSheet = (store: Store) =>
  store.getState().dispatch({ type: 'renameSchema', name: 'Edited' });

function setup({ doc = contractsDoc() as ContractsFile, autosave = false } = {}) {
  const { store } = readyStore(doc);
  const log: string[] = [];
  const schema: Step[] = [];
  const contracts: Step[] = [];
  let gone = false;
  const answer = (entry: string, steps: Step[]) => {
    log.push(entry);
    const step = steps.shift() ?? {};

    step.during?.();

    if (step.fail) {
      throw Object.assign(new Error(entry), step.fail);
    }

    return step.ok;
  };

  const contractsWrite = (untouched?: boolean, keep?: boolean) => {
    if (keep) {
      return 'contracts keep';
    }

    if (untouched) {
      return 'contracts untouched';
    }

    return 'contracts';
  };

  const persistence = createPersistence({
    store,
    saveSchema: async (_schema, onlyGone) =>
      answer(onlyGone ? 'schema onlyGone' : 'schema', schema),
    saveContracts: async (_doc, untouched, keep) =>
      answer(contractsWrite(untouched, keep), contracts),
    isAutosaveOn: () => autosave,
    isGone: () => gone,
  });
  const save = async () => {
    log.length = 0;
    await persistence.save();

    return [...log];
  };

  return {
    store,
    persistence,
    log,
    schema,
    contracts,
    save,
    setGone: () => (gone = true),
    state: () => store.getState(),
  };
}

/** An edit of the contracts, the record of the schema comes back by another action, "Undo". */
async function held(options?: Parameters<typeof setup>[0]) {
  const s = setup(options);

  editContracts(s.store);
  await s.persistence.bringContracts();
  s.state().undo();

  return s;
}

afterEach(() => {
  vi.useRealTimers();
});

describe('contracts that did not go beside the returned record', () => {
  it('the call writes nothing, and "Undo" does not make them saved', async () => {
    const s = await held();

    expect(s.log).toEqual([]);
    expect(s.persistence.hasUnsavedChanges()).toBe(true);
    expect(s.persistence.hasSettledContracts()).toBe(false);
    expect(s.persistence.status).toBe('dirty');
  });

  it('nor do "Redo" and "Undo" again', async () => {
    const s = await held();

    s.state().redo();
    s.state().undo();
    expect(s.persistence.status).toBe('dirty');
    expect(await s.save()).toEqual(['contracts untouched']);
  });

  it('with the edit undone they are written as unedited, and then nothing is left', async () => {
    const s = await held();

    expect(await s.save()).toEqual(['contracts untouched']);
    expect(s.persistence.status).toBe('saved');
    expect(await s.save()).toEqual([]);
    editContracts(s.store);
    expect(await s.save()).toEqual(['contracts']);
    s.state().undo();
    expect(await s.save()).toEqual(['contracts']);
  });

  it('with the edit standing they are written as edited, and the hold ends with that write', async () => {
    const s = setup();

    editContracts(s.store);
    await s.persistence.bringContracts();
    expect(await s.save()).toEqual(['contracts']);
    expect(s.persistence.status).toBe('saved');
    s.state().undo();
    expect(await s.save()).toEqual(['contracts']);
  });

  it('an edit undone during their edited write: the old state is written back as edited', async () => {
    const s = setup();

    editContracts(s.store);
    await s.persistence.bringContracts();
    s.contracts.push({ during: () => s.state().undo() });
    expect(await s.save()).toEqual(['contracts', 'contracts']);
    expect(s.persistence.status).toBe('saved');
  });

  it('forgetStale of the contracts drops the hold', () => {
    const { store } = readyStore();
    const writer = createWriter({ store, saveSchema: vi.fn(), saveContracts: vi.fn() });

    writer.holdContracts();
    expect(writer).toMatchObject({
      hasUnsavedChanges: true,
      isDiskStale: true,
      hasSettledContracts: false,
    });
    writer.forgetStale('contracts');
    expect(writer).toMatchObject({
      hasUnsavedChanges: false,
      isDiskStale: false,
      hasSettledContracts: true,
    });
  });

  it.each([
    ['a refusal', {}],
    ['a refused stamp of a written file', { hasWrittenContracts: true }],
  ])('%s: every repeat of the unedited write is the same', async (_name, fail) => {
    const s = await held();

    s.contracts.push({ fail }, { fail });
    expect(await s.save()).toEqual(['contracts untouched']);
    expect(s.persistence.status).toBe('error');
    expect(await s.save()).toEqual(['contracts untouched']);
    expect(await s.save()).toEqual(['contracts untouched']);
    expect(s.persistence.status).toBe('saved');
  });

  it('the edit is refused, then undone: the repeat is unedited', async () => {
    const s = setup();

    editContracts(s.store);
    await s.persistence.bringContracts();
    s.contracts.push({ fail: {} });
    expect(await s.save()).toEqual(['contracts']);
    s.state().undo();
    expect(await s.save()).toEqual(['contracts untouched']);
    expect(s.persistence.status).toBe('saved');
  });

  it('G-8: the record is lost again and the save of an edited sheet brings it back', async () => {
    const s = await held();

    editSheet(s.store);
    s.schema.push({ ok: { hasSchemaReturned: true } });
    expect(await s.save()).toEqual(['schema', 'contracts untouched']);
    expect(s.persistence.status).toBe('saved');
  });

  it('G-8: the record is lost again and "Save the schema" brings it back', async () => {
    const s = await held();

    s.setGone();
    s.schema.push({ ok: { hasSchemaReturned: true } });
    expect(await s.save()).toEqual(['schema onlyGone', 'contracts untouched']);
    expect(s.persistence.status).toBe('saved');
  });

  it('"Save the schema" beside a sheet left as it lay keeps the contracts (G-53)', async () => {
    const s = await held();

    s.setGone();
    s.schema.push({ ok: { isSheetKept: true } });
    expect(await s.save()).toEqual(['schema onlyGone', 'contracts keep']);
  });

  it('G-8: the contracts are refused after the second return, then the edit is undone', async () => {
    const s = setup();

    editSheet(s.store);
    editContracts(s.store);
    await s.persistence.bringContracts();
    s.schema.push({ ok: { hasSchemaReturned: true } });
    s.contracts.push({ fail: {} });
    expect(await s.save()).toEqual(['schema', 'contracts']);
    s.state().undo();
    expect(await s.save()).toEqual(['contracts untouched']);
  });

  it('autosave writes them after "Undo", once', async () => {
    vi.useFakeTimers();
    const s = setup({ autosave: true });

    editContracts(s.store);
    await s.persistence.bringContracts();
    s.state().undo();
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    expect(s.log).toEqual(['contracts untouched']);
    expect(s.persistence.status).toBe('saved');
    await vi.advanceTimersByTimeAsync(2 * AUTOSAVE_DELAY_MS);
    expect(s.log).toEqual(['contracts untouched']);
  });

  it('a document empty after "Undo" is unsaved until its unedited write', async () => {
    const s = setup({ doc: emptyContractsFile('sch_1') });

    s.state().dispatch({ type: 'addContract', edgeId: 'web', contract: http('new') });
    await s.persistence.bringContracts();
    s.state().undo();
    expect(s.persistence.status).toBe('dirty');
    expect(await s.save()).toEqual(['contracts untouched']);
    expect(s.persistence.status).toBe('saved');
  });

  it('a reversal keeps its order and is no half of one', async () => {
    const s = setup();

    s.state().dispatch({ type: 'reverseEdge', id: 'in' });
    await s.persistence.bringContracts();
    expect(s.state()).toMatchObject({ hasUnsavedLink: true, hasHalfSavedLink: false });
    expect(await s.save()).toEqual(['contracts', 'schema']);
  });

  it('nothing was edited at the call: nothing stays unsaved after a later edit is undone', async () => {
    const s = setup();

    await s.persistence.bringContracts();
    expect(s.log).toEqual(['contracts untouched']);
    editContracts(s.store);
    s.state().undo();
    expect(s.persistence.status).toBe('saved');
  });
});
