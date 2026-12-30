import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocPart } from '@/common/types/editor/doc-part';
import type { PersistableState, PersistableStore } from '@/common/types/editor/persistable-store';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { emptyContractsFile } from '@/model/contracts';
import { blankSchema } from '@/model/fixtures';
import { advanceTime } from '@/storage/testing/tasks';
import { AUTOSAVE_DELAY_MS, createPersistence } from './persistence';
import { createWriter } from './writer';
import { WriteFailure } from './fixtures-failure';

/**
 * A store with two parts and nothing of the editor core: the test says what moved. A part is saved
 * by `markSaved(part)`, as the core store will do it; edits bump the revision of the part, a
 * "sweep" (an index reconciliation, an orphan clean-up) replaces the reference and keeps the revision.
 */
function partsStore(phase: PersistableState['contracts']['kind'] = 'ready') {
  const first = blankSchema({ name: 'v0' });
  const firstDoc = emptyContractsFile('s');
  let state: PersistableState = {
    schema: first,
    contracts: phase === 'ready' ? { kind: 'ready', doc: firstDoc } : { kind: phase },
    hasUnsavedSchema: false,
    hasUnsavedContracts: false,
    schemaEpoch: 0,
    schemaRevision: 0,
    contractsRevision: 0,
    hasUnsavedLink: false,
    hasHalfSavedLink: false,
    markSaved: (part) => {
      if (part === 'schema') {
        set({ hasUnsavedSchema: false });
      } else {
        set({ hasUnsavedContracts: false });
      }

      marked.push(part);
    },
  };
  const marked: DocPart[] = [];
  const listeners = new Set<(state: PersistableState, previous: PersistableState) => void>();
  const set = (patch: Partial<PersistableState>) => {
    const previous = state;

    state = { ...state, ...patch };

    for (const listener of [...listeners]) {
      listener(state, previous);
    }
  };

  const store: PersistableStore = {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
  };
  const createDoc = (): ContractsFile => {
    if (state.contracts.kind !== 'ready') {
      throw new Error('not ready');
    }

    return state.contracts.doc;
  };

  return {
    store,
    marked,
    set,
    get: () => state,
    editSchema: (name = `v${state.schemaRevision + 1}`) =>
      set({
        schema: { ...state.schema, name },
        hasUnsavedSchema: true,
        schemaRevision: state.schemaRevision + 1,
      }),
    sweepSchema: () => set({ schema: { ...state.schema } }),
    editContracts: () =>
      set({
        contracts: { kind: 'ready', doc: { ...createDoc() } },
        hasUnsavedContracts: true,
        contractsRevision: state.contractsRevision + 1,
      }),
    sweepContracts: () => set({ contracts: { kind: 'ready', doc: { ...createDoc() } } }),
    setPhase: (kind: 'unloaded' | 'loading' | 'blocked') => set({ contracts: { kind } }),
  };
}

interface Call {
  part: DocPart;
  arg: SchemaFile | ContractsFile;
  resolve(): void;
  reject(error: unknown): void;
}

const done = new WeakSet<Call>();

function saves() {
  const calls: Call[] = [];
  const log: DocPart[] = [];
  let active = 0;
  let maxActive = 0;
  const make = <DocumentFile extends SchemaFile | ContractsFile>(part: DocPart) =>
    vi.fn(
      (arg: DocumentFile) =>
        new Promise<void>((resolve, reject) => {
          log.push(part);
          active += 1;
          maxActive = Math.max(maxActive, active);

          calls.push({
            part,
            arg,
            resolve: () => {
              active -= 1;
              resolve();
            },
            reject: (error) => {
              active -= 1;
              reject(error);
            },
          });
        }),
    );

  return {
    saveSchema: make<SchemaFile>('schema'),
    saveContracts: make<ContractsFile>('contracts'),
    calls,
    log,
    maxActive: () => maxActive,
    next: () => calls.find((loggedCall) => !done.has(loggedCall))!,
    finish: (call?: Call) => {
      const target = call ?? calls.find((loggedCall) => !done.has(loggedCall))!;

      done.add(target);
      target.resolve();
    },
    fail: (message: string | Error, call?: Call) => {
      const target = call ?? calls.find((loggedCall) => !done.has(loggedCall))!;

      done.add(target);
      target.reject(typeof message === 'string' ? new Error(message) : message);
    },
  };
}

interface SetupOptions {
  isAutosaveOn?: boolean;
  phase?: PersistableState['contracts']['kind'];
}

function setup({ isAutosaveOn: autosave = true, phase = 'ready' }: SetupOptions = {}) {
  const store = partsStore(phase);
  const mocks = saves();
  const flag = { autosave };
  const persistence = createPersistence({
    store: store.store,
    saveSchema: mocks.saveSchema,
    saveContracts: mocks.saveContracts,
    isAutosaveOn: () => flag.autosave,
  });

  return { ...store, mocks, flag, persistence };
}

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

describe('a failed part does not stop the other (С-04, С-05)', () => {
  it('saveContracts fails after saveSchema: the schema is saved, the contracts stay dirty, the error is C', async () => {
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

    // the next cycle writes the contracts only
    const pending = persistence.save();

    await advanceTime(0);
    expect(mocks.log).toEqual(['schema', 'contracts', 'contracts']);
    mocks.finish();
    await pending;
    expect(persistence.status).toBe('saved');
    expect(persistence.lastError).toBeNull();
    expect(mocks.saveSchema).toHaveBeenCalledTimes(1);
  });

  it('saveSchema fails: the contracts are written anyway, the error is S, the next cycle writes S only', async () => {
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
      throw new Error('sync C');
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
    expect(persistence.lastError?.message).toBe('sync C');
    expect(store.get().hasUnsavedContracts).toBe(true);
  });
});

describe('the part is saved by revision, not by reference (К-08)', () => {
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
    // the history position is back at the saved one: clean, with an older revision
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

describe('a document that is not ready is never written', () => {
  it.each(['unloaded', 'loading', 'blocked'] as const)(
    'phase %s with a dirty flag: no saveContracts from autosave, save, flush, saveAll, close',
    async (kind) => {
      const { set, mocks, persistence } = setup({ isAutosaveOn: true, phase: kind });

      set({ hasUnsavedContracts: true, contractsRevision: 1 });
      await advanceTime(10 * AUTOSAVE_DELAY_MS);
      await persistence.save();
      await persistence.flush();
      expect(await persistence.saveAll()).toBe(true);
      expect((await persistence.close()).ok).toBe(true);
      expect(mocks.saveContracts).not.toHaveBeenCalled();
      expect(mocks.saveSchema).not.toHaveBeenCalled();
      expect(persistence.hasUnsavedChanges()).toBe(false);
      expect(persistence.hasSettledContracts()).toBe(true);
    },
  );

  it('the schema is still written when the contracts are not ready', async () => {
    const { editSchema, set, mocks } = setup({ isAutosaveOn: true, phase: 'loading' });

    set({ hasUnsavedContracts: true });
    editSchema();
    await advanceTime(AUTOSAVE_DELAY_MS);
    expect(mocks.log).toEqual(['schema']);
    mocks.finish();
    await advanceTime(0);
    expect(mocks.log).toEqual(['schema']);
  });

  it('the phase leaves ready during the schema write: the contracts of the cycle are skipped', async () => {
    const { editSchema, editContracts, setPhase, mocks, persistence } = setup();

    editSchema();
    editContracts();
    await advanceTime(AUTOSAVE_DELAY_MS);
    setPhase('blocked');
    mocks.finish();
    await advanceTime(0);
    expect(mocks.log).toEqual(['schema']);
    expect(persistence.status).toBe('saved');
  });

  it('the phase leaves ready during the contracts write: not marked saved, not stale', async () => {
    const { editContracts, setPhase, marked, mocks, persistence } = setup();

    editContracts();
    await advanceTime(AUTOSAVE_DELAY_MS);
    setPhase('unloaded');
    mocks.finish();
    await advanceTime(0);
    expect(marked).toEqual([]);
    expect(persistence.hasUnsavedChanges()).toBe(false);
    await advanceTime(10 * AUTOSAVE_DELAY_MS);
    expect(mocks.log).toEqual(['contracts']);
  });
});

describe('contractsSettled', () => {
  it('is true on a clean start, false while dirty, false while writing, true after a successful write', async () => {
    const { editContracts, mocks, persistence } = setup();

    expect(persistence.hasSettledContracts()).toBe(true);
    editContracts();
    expect(persistence.hasSettledContracts()).toBe(false);
    await advanceTime(AUTOSAVE_DELAY_MS);
    expect(persistence.status).toBe('saving');
    expect(persistence.hasSettledContracts()).toBe(false);
    mocks.finish();
    await advanceTime(0);
    expect(persistence.hasSettledContracts()).toBe(true);
  });

  it('stays false while the contracts are written even when the store looks clean (an undo to the saved state)', async () => {
    const { editContracts, set, mocks, persistence } = setup();

    editContracts();
    await advanceTime(AUTOSAVE_DELAY_MS);
    set({ hasUnsavedContracts: false, contractsRevision: 0 });
    expect(persistence.hasSettledContracts()).toBe(false);
    mocks.finish();
    await advanceTime(0);
    // the written document is not the one the store holds now: written again, settled after that
    expect(persistence.hasSettledContracts()).toBe(false);
    await advanceTime(AUTOSAVE_DELAY_MS);
    mocks.finish();
    await advanceTime(0);
    expect(persistence.hasSettledContracts()).toBe(true);
  });

  it('a dirty schema does not unsettle the contracts', async () => {
    const { editSchema, persistence } = setup();

    editSchema();
    expect(persistence.hasSettledContracts()).toBe(true);
  });

  it('is false while the schema is written and the contracts wait for their turn', async () => {
    const { editSchema, editContracts, mocks, persistence } = setup();

    editSchema();
    editContracts();
    await advanceTime(AUTOSAVE_DELAY_MS);
    expect(mocks.log).toEqual(['schema']);
    expect(persistence.hasSettledContracts()).toBe(false);
  });

  it('is false after a failed write of the contracts', async () => {
    const { editContracts, mocks, persistence } = setup();

    editContracts();
    await advanceTime(AUTOSAVE_DELAY_MS);
    mocks.fail('x');
    await advanceTime(0);
    expect(persistence.hasSettledContracts()).toBe(false);
  });
});

describe('save, flush, saveAll and close cover both parts', () => {
  it('save writes both parts with autosave off', async () => {
    const { editSchema, editContracts, mocks, persistence } = setup({ isAutosaveOn: false });

    editSchema();
    editContracts();
    await advanceTime(10 * AUTOSAVE_DELAY_MS);
    expect(mocks.log).toEqual([]);
    expect(persistence.status).toBe('dirty');
    const pending = persistence.save();

    await advanceTime(0);
    mocks.finish();
    await advanceTime(0);
    mocks.finish();
    await pending;
    expect(mocks.log).toEqual(['schema', 'contracts']);
    expect(persistence.status).toBe('saved');
  });

  it('save with only the contracts dirty writes only the contracts', async () => {
    const { editContracts, mocks, persistence } = setup({ isAutosaveOn: false });

    editContracts();
    const pending = persistence.save();

    await advanceTime(0);
    mocks.finish();
    await pending;
    expect(mocks.log).toEqual(['contracts']);
  });

  it('flush with autosave on waits for both parts', async () => {
    const { editSchema, editContracts, mocks, persistence } = setup({ isAutosaveOn: true });

    editSchema();
    editContracts();
    let isFlushed = false;

    void persistence.flush().then(() => {
      isFlushed = true;
    });

    await advanceTime(0);
    mocks.finish();
    await advanceTime(0);
    expect(isFlushed).toBe(false);
    mocks.finish();
    await advanceTime(0);
    expect(isFlushed).toBe(true);
    expect(mocks.log).toEqual(['schema', 'contracts']);
  });

  it('flush with autosave off starts nothing', async () => {
    const { editSchema, editContracts, mocks, persistence } = setup({ isAutosaveOn: false });

    editSchema();
    editContracts();
    await persistence.flush();
    expect(mocks.log).toEqual([]);
  });

  it('saveAll writes both parts and reports whether nothing is left', async () => {
    const { editSchema, editContracts, mocks, persistence } = setup({ isAutosaveOn: false });

    editSchema();
    editContracts();
    const pending = persistence.saveAll();

    await advanceTime(0);
    mocks.finish();
    await advanceTime(0);
    mocks.finish();
    await expect(pending).resolves.toBe(true);
    expect(mocks.log).toEqual(['schema', 'contracts']);
  });

  it('saveAll is false when the contracts failed, and the schema was still written', async () => {
    const { editSchema, editContracts, mocks, persistence } = setup({ isAutosaveOn: false });

    editSchema();
    editContracts();
    const pending = persistence.saveAll();

    await advanceTime(0);
    mocks.finish();
    await advanceTime(0);
    mocks.fail('C');
    await expect(pending).resolves.toBe(false);
    expect(persistence.lastError?.message).toBe('C');
  });

  it('close writes both parts and returns ok', async () => {
    const { editSchema, editContracts, mocks, persistence } = setup({ isAutosaveOn: true });

    editSchema();
    editContracts();
    const closing = persistence.close();

    await advanceTime(0);
    mocks.finish();
    await advanceTime(0);
    mocks.finish();
    await expect(closing).resolves.toEqual({ ok: true });
    expect(mocks.log).toEqual(['schema', 'contracts']);
  });

  it('close returns the error of the contracts, after the schema was written', async () => {
    const { editSchema, editContracts, mocks, persistence } = setup({ isAutosaveOn: true });

    editSchema();
    editContracts();
    const closing = persistence.close();

    await advanceTime(0);
    mocks.finish();
    await advanceTime(0);
    mocks.fail('C failed');
    const result = await closing;

    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.message).toBe('C failed');
    expect(mocks.log).toEqual(['schema', 'contracts']);
  });

  it('close writes the contracts although the schema failed', async () => {
    const { editSchema, editContracts, mocks, persistence } = setup({ isAutosaveOn: true });

    editSchema();
    editContracts();
    const closing = persistence.close();

    await advanceTime(0);
    mocks.fail('S failed');
    await advanceTime(0);
    mocks.finish();
    const result = await closing;

    expect(!result.ok && result.error.message).toBe('S failed');
    expect(mocks.log).toEqual(['schema', 'contracts']);
  });

  it('after close nothing starts from a late edit of the contracts', async () => {
    const { editContracts, mocks, persistence } = setup({ isAutosaveOn: true });

    await persistence.close();
    editContracts();
    await advanceTime(10 * AUTOSAVE_DELAY_MS);
    expect(mocks.log).toEqual([]);
  });
});

describe('writer cycle', () => {
  it('start with nothing unsaved still writes the schema (the caller insists), never the contracts', async () => {
    const store = partsStore();
    const mocks = saves();
    const writer = createWriter({
      store: store.store,
      saveSchema: mocks.saveSchema,
      saveContracts: mocks.saveContracts,
    });

    writer.start(() => undefined);
    mocks.finish();
    await writer.inFlight;
    expect(mocks.log).toEqual(['schema']);
  });

  it('one afterWrite per cycle, with ok false when a part failed', async () => {
    const store = partsStore();
    const mocks = saves();
    const afterWrite = vi.fn();
    const writer = createWriter({
      store: store.store,
      saveSchema: mocks.saveSchema,
      saveContracts: mocks.saveContracts,
    });

    store.editSchema();
    store.editContracts();
    writer.start(afterWrite);
    mocks.finish();
    await advanceTime(0);
    mocks.fail('C');
    await expect(writer.inFlight).resolves.toBe(false);
    expect(afterWrite).toHaveBeenCalledTimes(1);
    expect(afterWrite).toHaveBeenCalledWith(false);
    expect(writer.hasUnsavedChanges).toBe(true);
  });

  it('forgetStale takes one part or both', async () => {
    const store = partsStore();
    const mocks = saves();
    const writer = createWriter({
      store: store.store,
      saveSchema: mocks.saveSchema,
      saveContracts: mocks.saveContracts,
    });

    store.editSchema();
    store.editContracts();
    writer.start(() => undefined);
    store.editSchema();
    mocks.finish();
    await advanceTime(0);
    store.editContracts();
    mocks.finish();
    await writer.inFlight;
    expect(writer.isDiskStale).toBe(true);
    writer.forgetStale('schema');
    expect(writer.isDiskStale).toBe(true);
    writer.forgetStale('contracts');
    expect(writer.isDiskStale).toBe(false);
  });
});

interface AloneOptions {
  isSaved: boolean;
  during?: () => void;
}

describe('which write the standing error speaks of (SSD-938)', () => {
  type Setup = ReturnType<typeof setup>;

  /** Saves and refuses every write the save asks for. */
  async function saveRefused({ persistence, mocks }: Setup) {
    const saving = persistence.save();

    for (;;) {
      await advanceTime(0);

      if (!mocks.next()) {
        return saving;
      }

      mocks.fail('no space');
    }
  }

  /** The contracts alone, as after the record of the schema came back; `during` runs while they are written. */
  async function alone({ persistence, mocks }: Setup, { isSaved: ok, during }: AloneOptions) {
    const bringing = persistence.bringContracts();

    await advanceTime(0);
    expect(mocks.next().part).toBe('contracts');
    during?.();

    if (ok) {
      mocks.finish();
    } else {
      mocks.fail('no space');
    }

    await advanceTime(0);
    await bringing;
  }

  /** A reversal not saved yet, refused: the contracts went first, the sheet was not written. */
  async function reversalRefused() {
    const stage = setup({ isAutosaveOn: false });

    stage.set({ hasUnsavedLink: true });
    stage.editSchema();
    stage.editContracts();
    await saveRefused(stage);
    expect(stage.mocks.log).toEqual(['contracts']);

    return stage;
  }

  const undoSchema = (stage: Setup) => stage.set({ hasUnsavedSchema: false });
  const undoContracts = (stage: Setup) => stage.set({ hasUnsavedContracts: false });

  it('a reversal whose contracts were refused: the contracts', async () => {
    const stage = await reversalRefused();

    expect(stage.persistence.hasRefusedContracts).toBe(true);
  });

  it('contracts unsaved although their edit is undone: the contracts', async () => {
    const stage = setup({ isAutosaveOn: false });

    stage.editContracts();
    await stage.persistence.bringContracts();
    undoContracts(stage);
    await saveRefused(stage);
    expect(stage.persistence.status).toBe('error');
    expect(stage.persistence.hasRefusedContracts).toBe(true);
  });

  it('nothing failed: not the contracts', () => {
    expect(setup().persistence.hasRefusedContracts).toBe(false);
  });

  it('the sheet refused, alone or with the contracts: the sheet, whatever is edited after', async () => {
    const stage = setup({ isAutosaveOn: false });

    stage.editSchema();
    stage.editContracts();
    await saveRefused(stage);
    expect(stage.persistence.hasRefusedContracts).toBe(false);
    undoSchema(stage);
    expect(stage.persistence.hasRefusedContracts).toBe(false);
  });

  it('the sheet refused without an edit of it: the sheet', async () => {
    const store = partsStore();
    const mocks = saves();
    const persistence = createPersistence({
      store: store.store,
      saveSchema: mocks.saveSchema,
      saveContracts: mocks.saveContracts,
      isAutosaveOn: () => false,
      isGone: () => true,
    });

    await saveRefused({ ...store, mocks, flag: { autosave: false }, persistence });
    expect(mocks.log).toEqual(['schema']);
    expect(persistence.status).toBe('error');
    expect(persistence.hasRefusedContracts).toBe(false);
  });

  it('a sheet edited after the contracts were refused: still the contracts', async () => {
    const stage = setup({ isAutosaveOn: false });

    stage.editContracts();
    await saveRefused(stage);
    stage.editSchema();
    expect(stage.persistence.hasRefusedContracts).toBe(true);
  });

  it('the sheet refused and still unsaved, then the contracts alone refused: the sheet', async () => {
    const stage = setup({ isAutosaveOn: false });

    stage.editSchema();
    await saveRefused(stage);
    await alone(stage, { isSaved: false });
    expect(stage.persistence.status).toBe('error');
    expect(stage.persistence.hasRefusedContracts).toBe(false);
  });

  it('both refused, the sheet edit undone, the contracts refused again: the contracts', async () => {
    const stage = setup({ isAutosaveOn: false });

    stage.editSchema();
    stage.editContracts();
    await saveRefused(stage);
    undoSchema(stage);
    await saveRefused(stage);
    expect(stage.persistence.hasRefusedContracts).toBe(true);
  });

  it('the bar left with the undone sheet edit: a later refusal of the contracts is theirs', async () => {
    const stage = setup({ isAutosaveOn: false });

    stage.editSchema();
    await saveRefused(stage);
    undoSchema(stage);
    expect(stage.persistence.lastError).toBeNull();
    stage.editSchema();
    await alone(stage, { isSaved: false });
    expect(stage.persistence.hasRefusedContracts).toBe(true);
  });

  it('an edit of the sheet during the write does not revive its earlier refusal', async () => {
    const stage = setup({ isAutosaveOn: false });

    stage.editSchema();
    stage.editContracts();
    await saveRefused(stage);
    undoSchema(stage);
    undoContracts(stage);
    stage.editContracts();
    const saving = stage.persistence.save();

    await advanceTime(0);
    stage.editSchema();
    stage.mocks.fail('no space');
    await saving;
    expect(stage.persistence.hasRefusedContracts).toBe(true);
  });

  it('a retry that passes ends it; the next refusal is judged anew', async () => {
    const stage = setup({ isAutosaveOn: false });

    stage.editContracts();
    await saveRefused(stage);
    const saving = stage.persistence.save();

    await advanceTime(0);
    stage.mocks.finish();
    await saving;
    expect(stage.persistence.lastError).toBeNull();
    expect(stage.persistence.hasRefusedContracts).toBe(false);
    stage.editSchema();
    await saveRefused(stage);
    expect(stage.persistence.hasRefusedContracts).toBe(false);
  });

  it('the contracts alone written: their refusal is gone although the sheet is unsaved', async () => {
    const stage = await reversalRefused();

    undoContracts(stage);
    await alone(stage, { isSaved: true });
    expect(stage.persistence.lastError).toBeNull();
    expect(stage.persistence.status).toBe('dirty');
  });

  it('the contracts alone written: the refusal of the unsaved sheet stays', async () => {
    const stage = setup({ isAutosaveOn: false });

    stage.editSchema();
    await saveRefused(stage);
    await alone(stage, { isSaved: true });
    expect(stage.persistence.status).toBe('error');
    expect(stage.persistence.lastError?.message).toBe('no space');
    expect(stage.persistence.hasRefusedContracts).toBe(false);
  });

  // What the leave and close windows and the bar say, as one value.
  const elsewhere = () => new WriteFailure('other project', { isForeignProject: true });

  /** Saves and refuses the sheet with the first error, the contracts with the second. */
  async function bothRefused(
    { persistence, mocks }: Setup,
    sheet: string | Error,
    contracts: string | Error,
  ) {
    const saving = persistence.save();

    await advanceTime(0);
    mocks.fail(sheet);
    await advanceTime(0);
    mocks.fail(contracts);
    await saving;
  }

  const said = ({ persistence }: Setup) => [
    persistence.failure?.error.message,
    persistence.failure?.isContractsOnly,
  ];

  it('both refused: the error of the sheet, the same object until it changes', async () => {
    const stage = setup({ isAutosaveOn: false });

    expect(stage.persistence.failure).toBeNull();
    stage.editSchema();
    stage.editContracts();
    await bothRefused(stage, 'sheet', 'contracts');
    expect(stage.persistence.lastError?.message).toBe('contracts');
    expect(said(stage)).toEqual(['sheet', false]);
    expect(stage.persistence.failure).toBe(stage.persistence.failure);
  });

  it('the contracts alone refused: theirs', async () => {
    const stage = setup({ isAutosaveOn: false });

    stage.editContracts();
    await saveRefused(stage);
    expect(said(stage)).toEqual(['no space', true]);
    expect(stage.persistence.failure?.error).toBe(stage.persistence.lastError);
  });

  it('the sheet refused and still unsaved: its error after the contracts alone, refused or written', async () => {
    const stage = setup({ isAutosaveOn: false });

    stage.editSchema();
    const saving = stage.persistence.save();

    await advanceTime(0);
    stage.mocks.fail('sheet');
    await saving;
    await alone(stage, { isSaved: false });
    expect(said(stage)).toEqual(['sheet', false]);
    await alone(stage, { isSaved: true });
    expect(said(stage)).toEqual(['sheet', false]);
  });

  it('another project is told only while the last refusal says so', async () => {
    const stage = setup({ isAutosaveOn: false });

    stage.editSchema();
    stage.editContracts();
    await bothRefused(stage, 'sheet', elsewhere());
    expect(said(stage)).toEqual(['other project', false]);
    await bothRefused(stage, elsewhere(), 'contracts');
    expect(said(stage)).toEqual(['contracts', false]);
  });

  it('a retry that passes: nothing to say', async () => {
    const stage = setup({ isAutosaveOn: false });

    stage.editSchema();
    await saveRefused(stage);
    const saving = stage.persistence.save();

    await advanceTime(0);
    stage.mocks.finish();
    await saving;
    expect(stage.persistence.failure).toBeNull();
  });
});
