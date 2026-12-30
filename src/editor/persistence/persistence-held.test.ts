import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import { emptyContractsFile } from '@/model/contracts';
import { contractsDoc, http, readyStore } from '@/editor/core/test-support';
import { AUTOSAVE_DELAY_MS, createPersistence } from './persistence';
import { createWriter } from './writer';
import { type FailureMarks, WriteFailure } from './fixtures-failure';

// Contracts that did not go beside the returned record of the schema stay unsaved until a write of them.

type Store = ReturnType<typeof readyStore>['store'];
/** One answer of a save: resolves with `ok`, or rejects with an error that carries `fail`. */
interface Step {
  ok?: object;
  fail?: FailureMarks;
  during?: () => void;
}

function editContracts(store: Store) {
  return store.getState().dispatch({
    type: 'setContractValue',
    edgeId: 'web',
    contractId: 'h1',
    path: ['title'],
    value: 'Edited',
  });
}

function editSheet(store: Store) {
  return store.getState().dispatch({ type: 'renameSchema', name: 'Edited' });
}

function setup({ doc = contractsDoc() as ContractsFile, autosave = false } = {}) {
  const { store } = readyStore(doc);
  const log: string[] = [];
  const schema: Step[] = [];
  const contracts: Step[] = [];
  let isGone = false;
  const answer = (entry: string, steps: Step[]) => {
    log.push(entry);
    const step = steps.shift() ?? {};

    step.during?.();

    if (step.fail) {
      throw new WriteFailure(entry, step.fail);
    }

    return step.ok;
  };

  const contractsWrite = (isUntouched?: boolean, shouldKeep?: boolean) => {
    if (shouldKeep) {
      return 'contracts keep';
    }

    if (isUntouched) {
      return 'contracts untouched';
    }

    return 'contracts';
  };

  const persistence = createPersistence({
    store,
    saveSchema: async (_schema, isOnlyGone) =>
      answer(isOnlyGone ? 'schema onlyGone' : 'schema', schema),
    saveContracts: async (_doc, isUntouched, shouldKeep) =>
      answer(contractsWrite(isUntouched, shouldKeep), contracts),
    isAutosaveOn: () => autosave,
    isGone: () => isGone,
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
    setGone: () => {
      isGone = true;

      return isGone;
    },
    state: () => store.getState(),
  };
}

/** An edit of the contracts, the record of the schema comes back by another action, "Undo". */
async function held(options?: Parameters<typeof setup>[0]) {
  const stage = setup(options);

  editContracts(stage.store);
  await stage.persistence.bringContracts();
  stage.state().undo();

  return stage;
}

afterEach(() => {
  vi.useRealTimers();
});

describe('contracts that did not go beside the returned record', () => {
  it('the call writes nothing, and "Undo" does not make them saved', async () => {
    const stage = await held();

    expect(stage.log).toEqual([]);
    expect(stage.persistence.hasUnsavedChanges()).toBe(true);
    expect(stage.persistence.hasSettledContracts()).toBe(false);
    expect(stage.persistence.status).toBe('dirty');
  });

  it('nor do "Redo" and "Undo" again', async () => {
    const stage = await held();

    stage.state().redo();
    stage.state().undo();
    expect(stage.persistence.status).toBe('dirty');
    expect(await stage.save()).toEqual(['contracts untouched']);
  });

  it('with the edit undone they are written as unedited, and then nothing is left', async () => {
    const stage = await held();

    expect(await stage.save()).toEqual(['contracts untouched']);
    expect(stage.persistence.status).toBe('saved');
    expect(await stage.save()).toEqual([]);
    editContracts(stage.store);
    expect(await stage.save()).toEqual(['contracts']);
    stage.state().undo();
    expect(await stage.save()).toEqual(['contracts']);
  });

  it('with the edit standing they are written as edited, and the hold ends with that write', async () => {
    const stage = setup();

    editContracts(stage.store);
    await stage.persistence.bringContracts();
    expect(await stage.save()).toEqual(['contracts']);
    expect(stage.persistence.status).toBe('saved');
    stage.state().undo();
    expect(await stage.save()).toEqual(['contracts']);
  });

  it('an edit undone during their edited write: the old state is written back as edited', async () => {
    const stage = setup();

    editContracts(stage.store);
    await stage.persistence.bringContracts();
    stage.contracts.push({ during: () => stage.state().undo() });
    expect(await stage.save()).toEqual(['contracts', 'contracts']);
    expect(stage.persistence.status).toBe('saved');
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
    const stage = await held();

    stage.contracts.push({ fail }, { fail });
    expect(await stage.save()).toEqual(['contracts untouched']);
    expect(stage.persistence.status).toBe('error');
    expect(await stage.save()).toEqual(['contracts untouched']);
    expect(await stage.save()).toEqual(['contracts untouched']);
    expect(stage.persistence.status).toBe('saved');
  });

  it('the edit is refused, then undone: the repeat is unedited', async () => {
    const stage = setup();

    editContracts(stage.store);
    await stage.persistence.bringContracts();
    stage.contracts.push({ fail: {} });
    expect(await stage.save()).toEqual(['contracts']);
    stage.state().undo();
    expect(await stage.save()).toEqual(['contracts untouched']);
    expect(stage.persistence.status).toBe('saved');
  });

  it('G-8: the record is lost again and the save of an edited sheet brings it back', async () => {
    const stage = await held();

    editSheet(stage.store);
    stage.schema.push({ ok: { hasSchemaReturned: true } });
    expect(await stage.save()).toEqual(['schema', 'contracts untouched']);
    expect(stage.persistence.status).toBe('saved');
  });

  it('G-8: the record is lost again and "Save the schema" brings it back', async () => {
    const stage = await held();

    stage.setGone();
    stage.schema.push({ ok: { hasSchemaReturned: true } });
    expect(await stage.save()).toEqual(['schema onlyGone', 'contracts untouched']);
    expect(stage.persistence.status).toBe('saved');
  });

  it('"Save the schema" beside a sheet left as it lay keeps the contracts (G-53)', async () => {
    const stage = await held();

    stage.setGone();
    stage.schema.push({ ok: { isSheetKept: true } });
    expect(await stage.save()).toEqual(['schema onlyGone', 'contracts keep']);
  });

  it('G-8: the contracts are refused after the second return, then the edit is undone', async () => {
    const stage = setup();

    editSheet(stage.store);
    editContracts(stage.store);
    await stage.persistence.bringContracts();
    stage.schema.push({ ok: { hasSchemaReturned: true } });
    stage.contracts.push({ fail: {} });
    expect(await stage.save()).toEqual(['schema', 'contracts']);
    stage.state().undo();
    expect(await stage.save()).toEqual(['contracts untouched']);
  });

  it('autosave writes them after "Undo", once', async () => {
    vi.useFakeTimers();
    const stage = setup({ autosave: true });

    editContracts(stage.store);
    await stage.persistence.bringContracts();
    stage.state().undo();
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    expect(stage.log).toEqual(['contracts untouched']);
    expect(stage.persistence.status).toBe('saved');
    await vi.advanceTimersByTimeAsync(2 * AUTOSAVE_DELAY_MS);
    expect(stage.log).toEqual(['contracts untouched']);
  });

  it('a document empty after "Undo" is unsaved until its unedited write', async () => {
    const stage = setup({ doc: emptyContractsFile('sch_1') });

    stage.state().dispatch({ type: 'addContract', edgeId: 'web', contract: http('new') });
    await stage.persistence.bringContracts();
    stage.state().undo();
    expect(stage.persistence.status).toBe('dirty');
    expect(await stage.save()).toEqual(['contracts untouched']);
    expect(stage.persistence.status).toBe('saved');
  });

  it('a reversal keeps its order and is no half of one', async () => {
    const stage = setup();

    stage.state().dispatch({ type: 'reverseEdge', id: 'in' });
    await stage.persistence.bringContracts();
    expect(stage.state()).toMatchObject({ hasUnsavedLink: true, hasHalfSavedLink: false });
    expect(await stage.save()).toEqual(['contracts', 'schema']);
  });

  it('nothing was edited at the call: nothing stays unsaved after a later edit is undone', async () => {
    const stage = setup();

    await stage.persistence.bringContracts();
    expect(stage.log).toEqual(['contracts untouched']);
    editContracts(stage.store);
    stage.state().undo();
    expect(stage.persistence.status).toBe('saved');
  });
});
