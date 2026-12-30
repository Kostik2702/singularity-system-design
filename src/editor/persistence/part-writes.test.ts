import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { blankSchema } from '@/model/fixtures';
import { advanceTime } from '@/storage/testing/tasks';
import { AUTOSAVE_DELAY_MS, createPersistence } from './persistence';
import { partsStore, setup } from './testing/parts-store';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('autosave writes only the dirty parts, the schema first', () => {
  it('a dirty schema only: saveSchema only', async () => {
    const { editSchema, mocks, persistence } = setup();

    editSchema();
    await advanceTime(AUTOSAVE_DELAY_MS);
    expect(mocks.log).toEqual(['schema']);
    mocks.finish();
    await advanceTime(0);
    expect(mocks.saveContracts).not.toHaveBeenCalled();
    expect(persistence.status).toBe('saved');
  });

  it('dirty contracts only: saveContracts only, with the loaded document', async () => {
    const { editContracts, get, mocks, persistence } = setup();

    editContracts();
    await advanceTime(AUTOSAVE_DELAY_MS);
    expect(mocks.log).toEqual(['contracts']);
    expect(mocks.calls[0]!.arg).toBe((get().contracts as { doc: ContractsFile }).doc);
    mocks.finish();
    await advanceTime(0);
    expect(mocks.saveSchema).not.toHaveBeenCalled();
    expect(persistence.status).toBe('saved');
  });

  it('both dirty: saveSchema, then saveContracts only after the schema write ended', async () => {
    const { editSchema, editContracts, mocks, persistence } = setup();

    editSchema();
    editContracts();
    await advanceTime(AUTOSAVE_DELAY_MS);
    expect(mocks.log).toEqual(['schema']);
    await advanceTime(5000);
    expect(mocks.log).toEqual(['schema']);
    mocks.finish();
    await advanceTime(0);
    expect(mocks.log).toEqual(['schema', 'contracts']);
    expect(persistence.status).toBe('saving');
    mocks.finish();
    await advanceTime(0);
    expect(mocks.maxActive()).toBe(1);
    expect(persistence.status).toBe('saved');
    expect(mocks.log).toEqual(['schema', 'contracts']);
  });

  it('contracts edited while the schema is written go in the same cycle', async () => {
    const { editSchema, editContracts, mocks } = setup();

    editSchema();
    await advanceTime(AUTOSAVE_DELAY_MS);
    editContracts();
    mocks.finish();
    await advanceTime(0);
    expect(mocks.log).toEqual(['schema', 'contracts']);
    mocks.finish();
    await advanceTime(0);
    expect(mocks.log).toEqual(['schema', 'contracts']);
  });

  it('an edit of either part restarts the quiet period', async () => {
    const { editSchema, editContracts, mocks } = setup();

    editSchema();
    await advanceTime(600);
    editContracts();
    await advanceTime(AUTOSAVE_DELAY_MS - 1);
    expect(mocks.log).toEqual([]);
    await advanceTime(1);
    expect(mocks.log).toEqual(['schema']);
  });

  it('a clean start writes nothing', async () => {
    const { mocks, persistence } = setup();

    await advanceTime(10_000);
    expect(mocks.log).toEqual([]);
    expect(persistence.status).toBe('saved');
    expect(persistence.hasUnsavedChanges()).toBe(false);
  });
});

describe('a failed part does not stop the other', () => {
  it('saveContracts fails after saveSchema: the schema is saved, the contracts stay dirty, the error is that of the contracts', async () => {
    const { editSchema, editContracts, get, mocks, persistence } = setup();

    editSchema();
    editContracts();
    await advanceTime(AUTOSAVE_DELAY_MS);
    mocks.finish();
    await advanceTime(0);
    mocks.fail('disk full: C');
    await advanceTime(0);

    expect(get().hasUnsavedSchema).toBe(false);
    expect(get().hasUnsavedContracts).toBe(true);
    expect(persistence.status).toBe('error');
    expect(persistence.lastError?.message).toBe('disk full: C');
    expect(persistence.hasUnsavedChanges()).toBe(true);
    expect(persistence.hasSettledContracts()).toBe(false);

    // The next cycle writes the contracts only
    const pending = persistence.save();

    await advanceTime(0);
    expect(mocks.log).toEqual(['schema', 'contracts', 'contracts']);
    mocks.finish();
    await pending;
    expect(persistence.status).toBe('saved');
    expect(persistence.lastError).toBeNull();
    expect(mocks.saveSchema).toHaveBeenCalledTimes(1);
  });

  it('saveSchema fails: the contracts are written anyway, the error is that of the schema, the next cycle writes only it', async () => {
    const { editSchema, editContracts, get, mocks, persistence } = setup();

    editSchema();
    editContracts();
    await advanceTime(AUTOSAVE_DELAY_MS);
    mocks.fail('disk full: S');
    await advanceTime(0);
    expect(mocks.log).toEqual(['schema', 'contracts']);
    mocks.finish();
    await advanceTime(0);

    expect(get().hasUnsavedSchema).toBe(true);
    expect(get().hasUnsavedContracts).toBe(false);
    expect(persistence.status).toBe('error');
    expect(persistence.lastError?.message).toBe('disk full: S');
    expect(persistence.hasSettledContracts()).toBe(true);

    const pending = persistence.save();

    await advanceTime(0);
    expect(mocks.log).toEqual(['schema', 'contracts', 'schema']);
    mocks.finish();
    await pending;
    expect(persistence.status).toBe('saved');
    expect(persistence.lastError).toBeNull();
    expect(mocks.saveContracts).toHaveBeenCalledTimes(1);
  });

  it('both fail: both stay dirty and the last failure is reported', async () => {
    const { editSchema, editContracts, mocks, persistence } = setup();

    editSchema();
    editContracts();
    await advanceTime(AUTOSAVE_DELAY_MS);
    mocks.fail('S');
    await advanceTime(0);
    mocks.fail('C');
    await advanceTime(0);
    expect(persistence.status).toBe('error');
    expect(persistence.lastError?.message).toBe('C');
    expect(persistence.hasUnsavedChanges()).toBe(true);
  });

  it('a synchronous throw of saveContracts is a failure of the part, not a crash', async () => {
    const store = partsStore();
    const saveSchema = vi.fn(() => Promise.resolve());
    const saveContracts = vi.fn((): Promise<unknown> => {
      throw new Error('sync contracts');
    });
    const persistence = createPersistence({
      store: store.store,
      saveSchema,
      saveContracts,
      isAutosaveOn: () => true,
    });

    store.editContracts();
    await advanceTime(AUTOSAVE_DELAY_MS);
    expect(persistence.status).toBe('error');
    expect(persistence.lastError?.message).toBe('sync contracts');
    expect(store.get().hasUnsavedContracts).toBe(true);
  });
});

describe('the part is saved by revision, not by reference', () => {
  it('the schema reference changes during its write, the revision does not: saved, no new write', async () => {
    const { editSchema, sweepSchema, marked, get, mocks, persistence } = setup();

    editSchema();
    await advanceTime(AUTOSAVE_DELAY_MS);
    sweepSchema();
    mocks.finish();
    await advanceTime(0);
    expect(marked).toEqual(['schema']);
    expect(get().hasUnsavedSchema).toBe(false);
    expect(persistence.status).toBe('saved');
    expect(persistence.hasUnsavedChanges()).toBe(false);
    await advanceTime(10 * AUTOSAVE_DELAY_MS);
    expect(mocks.log).toEqual(['schema']);
  });

  it('the same for the contracts document', async () => {
    const { editContracts, sweepContracts, marked, mocks, persistence } = setup();

    editContracts();
    await advanceTime(AUTOSAVE_DELAY_MS);
    sweepContracts();
    mocks.finish();
    await advanceTime(0);
    expect(marked).toEqual(['contracts']);
    expect(persistence.status).toBe('saved');
    expect(persistence.hasSettledContracts()).toBe(true);
    await advanceTime(10 * AUTOSAVE_DELAY_MS);
    expect(mocks.log).toEqual(['contracts']);
  });

  it('a sweep of a clean part restarts the quiet period but writes nothing', async () => {
    const { sweepSchema, sweepContracts, mocks, persistence } = setup();

    sweepSchema();
    sweepContracts();
    await advanceTime(10 * AUTOSAVE_DELAY_MS);
    expect(mocks.log).toEqual([]);
    expect(persistence.status).toBe('saved');
  });
});

describe('an edit during the write of a part (diskStale)', () => {
  it('schema: the part stays dirty and the next cycle starts', async () => {
    const { editSchema, get, mocks, persistence } = setup();

    editSchema('first');
    await advanceTime(AUTOSAVE_DELAY_MS);
    editSchema('second');
    mocks.finish();
    await advanceTime(0);
    expect(get().hasUnsavedSchema).toBe(true);
    expect(persistence.hasUnsavedChanges()).toBe(true);
    await advanceTime(AUTOSAVE_DELAY_MS);
    expect(mocks.log).toEqual(['schema', 'schema']);
    expect((mocks.calls[1]!.arg as SchemaFile).name).toBe('second');
    mocks.finish();
    await advanceTime(0);
    expect(persistence.status).toBe('saved');
  });

  it('contracts: the part stays dirty and the next cycle starts', async () => {
    const { editContracts, get, mocks, persistence } = setup();

    editContracts();
    await advanceTime(AUTOSAVE_DELAY_MS);
    editContracts();
    mocks.finish();
    await advanceTime(0);
    expect(get().hasUnsavedContracts).toBe(true);
    expect(persistence.hasSettledContracts()).toBe(false);
    await advanceTime(AUTOSAVE_DELAY_MS);
    expect(mocks.log).toEqual(['contracts', 'contracts']);
    mocks.finish();
    await advanceTime(0);
    expect(persistence.status).toBe('saved');
    expect(persistence.hasSettledContracts()).toBe(true);
  });

  it('an undo to the state before the written one: the store looks clean, the disk is stale and is written', async () => {
    const { editContracts, set, mocks, persistence } = setup();

    editContracts();
    await advanceTime(AUTOSAVE_DELAY_MS);
    // The history position is back at the saved one: clean, with an older revision
    set({ hasUnsavedContracts: false, contractsRevision: 0 });
    mocks.finish();
    await advanceTime(0);
    expect(persistence.hasUnsavedChanges()).toBe(true);
    expect(persistence.hasSettledContracts()).toBe(false);
    await advanceTime(AUTOSAVE_DELAY_MS);
    expect(mocks.log).toEqual(['contracts', 'contracts']);
  });

  it('the stale schema does not hide behind a successful write of the contracts', async () => {
    const { editSchema, editContracts, mocks, persistence } = setup();

    editSchema();
    editContracts();
    await advanceTime(AUTOSAVE_DELAY_MS);
    editSchema();
    mocks.finish();
    await advanceTime(0);
    mocks.finish();
    await advanceTime(0);
    expect(persistence.hasUnsavedChanges()).toBe(true);
    await advanceTime(AUTOSAVE_DELAY_MS);
    expect(mocks.log).toEqual(['schema', 'contracts', 'schema']);
  });

  it('a replaced schema (epoch) during the write: the loaded one is not unsaved', async () => {
    const { editSchema, set, mocks, persistence } = setup();

    editSchema();
    await advanceTime(AUTOSAVE_DELAY_MS);
    set({
      schema: blankSchema({ name: 'loaded' }),
      hasUnsavedSchema: false,
      schemaRevision: 0,
      schemaEpoch: 1,
    });
    mocks.finish();
    await advanceTime(0);
    expect(persistence.hasUnsavedChanges()).toBe(false);
    expect(persistence.status).toBe('saved');
  });
});
